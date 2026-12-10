<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use Throwable;

/**
 * Exact lifecycle manager and automatic garbage collector for plugin-imported Oxygen
 * selectors, CSS variables, and collections.
 *
 * Maintains exact per-post reference sets in O(delta) via StyleRegistryStore and ensures
 * the live Oxygen selector store and regenerated `selectors.css` stay a pure function of
 * `(human/edited styles, surviving active pages)` across:
 * - import, replace, undo
 * - trash, untrash, permanent delete
 * - revision restore (WordPress native and Oxygen builder)
 * - duplicate post
 * - manual Oxygen edits (removing/renaming classes on elements, or editing selector CSS)
 * - external/skill builds and cleanups (never touching non-plugin-owned selectors)
 */
final class StyleLifecycleManager
{
    public const POST_REFS_META_KEY = '_ohc_post_style_refs';
    public const TRASH_STASH_META_KEY = '_ohc_trashed_styles';
    public const REVISION_ARCHIVE_META_KEY = '_ohc_revision_archive';
    public const META_SCHEMA_VERSION = 1;

    private StyleRegistryStore $store;
    private ImportJournal $journal;
    private int $managedDepth = 0;

    /** @var array<int, true> */
    private array $deferredMetaPosts = [];

    public function __construct(
        private readonly OxygenRuntimeInterface $runtime,
        ?StyleRegistryStore $store = null,
        ?ImportJournal $journal = null,
    ) {
        $this->store = $store ?? new StyleRegistryStore();
        $this->journal = $journal ?? new ImportJournal();
    }

    public function registryStore(): StyleRegistryStore
    {
        return $this->store;
    }

    /**
     * Run a managed plugin operation (such as ImportService::import/undo) while suppressing
     * intermediate post-meta/save hook reconciliations so reconciliation runs once atomically.
     *
     * @template T
     * @param callable(): T $callback
     * @return T
     */
    public function runManaged(callable $callback): mixed
    {
        $this->managedDepth++;
        try {
            return $callback();
        } finally {
            $this->managedDepth--;
        }
    }

    public function isInManagedOperation(): bool
    {
        return $this->managedDepth > 0;
    }

    /**
     * Reconcile a post immediately after a successful import or replace (called inside
     * Oxygen's design lock by ImportService).
     *
     * @param array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * } $storeAfter
     * @param array{
     *     createdSelectors: list<array{id: string, name: string, hash: string, cssHash?: string}>,
     *     overwrittenSelectors: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdSelectorCollections: list<string>,
     *     createdVariables: list<array{id: string, name: string, hash: string}>,
     *     overwrittenVariables: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdVariableCollections: list<string>
     * } $diff
     * @param array<string, mixed>|null $treeAfter
     * @param array<string, string>     $incomingCssHashes
     * @param list<array{id: string, name: string}> $usedSelectors
     * @param list<array{id: string, name: string}> $usedVariables
     * @return array<string, mixed>
     */
    public function reconcileAfterImportLocked(
        int $postId,
        array $storeAfter,
        array $diff,
        ?array $treeAfter,
        array $incomingCssHashes,
        array $usedSelectors,
        array $usedVariables,
        bool $wasReplace = false
    ): array {
        $this->store->recordPluginCollections(StyleRegistryStore::KIND_SELECTOR, $diff['createdSelectorCollections']);
        $this->store->recordPluginCollections(StyleRegistryStore::KIND_VARIABLE, $diff['createdVariableCollections']);

        $createdSelMeta = [];
        foreach ($diff['createdSelectors'] as $entry) {
            if ($entry['name'] !== '') {
                $createdSelMeta[$entry['name']] = [
                    'id' => $entry['id'],
                    'name' => $entry['name'],
                    'hash' => $entry['hash'],
                    'cssHash' => is_string($entry['cssHash'] ?? null) ? $entry['cssHash'] : ($incomingCssHashes[$entry['name']] ?? ''),
                    'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                    'createdByPostId' => $postId,
                ];
            }
        }
        foreach ($diff['overwrittenSelectors'] as $ov) {
            if ($ov['name'] !== '' && isset($incomingCssHashes[$ov['name']])) {
                $createdSelMeta[$ov['name']] = [
                    'id' => $ov['id'],
                    'name' => $ov['name'],
                    'hash' => $ov['afterHash'],
                    'cssHash' => $incomingCssHashes[$ov['name']],
                    'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                    'createdByPostId' => $postId,
                ];
            }
        }

        $createdVarMeta = [];
        foreach ($diff['createdVariables'] as $entry) {
            $key = $entry['name'] !== '' ? $entry['name'] : $entry['id'];
            if ($key !== '') {
                $createdVarMeta[$key] = [
                    'id' => $entry['id'],
                    'name' => $key,
                    'hash' => $entry['hash'],
                    'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                    'createdByPostId' => $postId,
                ];
            }
        }
        foreach ($diff['overwrittenVariables'] as $ov) {
            $key = $ov['name'] !== '' ? $ov['name'] : $ov['id'];
            if ($key !== '') {
                $createdVarMeta[$key] = [
                    'id' => $ov['id'],
                    'name' => $key,
                    'hash' => $ov['afterHash'],
                    'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                    'createdByPostId' => $postId,
                ];
            }
        }

        // Fill collection names from storeAfter so stashes/archives/pruning know exact collections.
        $selColById = [];
        foreach ($storeAfter['selectors'] as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $col = is_string($rec['collection'] ?? null) ? $rec['collection'] : '';
            if ($id !== '' && $col !== '') {
                $selColById[$id] = $col;
            }
        }
        foreach ($createdSelMeta as $k => $m) {
            if (isset($selColById[$m['id']])) {
                $createdSelMeta[$k]['collection'] = $selColById[$m['id']];
            }
        }

        $varColById = [];
        foreach ($storeAfter['variables'] as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $col = is_string($rec['collection'] ?? null) ? $rec['collection'] : '';
            if ($id !== '' && $col !== '') {
                $varColById[$id] = $col;
            }
        }
        foreach ($createdVarMeta as $k => $m) {
            if (isset($varColById[$m['id']])) {
                $createdVarMeta[$k]['collection'] = $varColById[$m['id']];
            }
        }

        return $this->reconcilePostLocked($postId, 'active', [
            'store' => $storeAfter,
            'tree' => $treeAfter,
            'createdSelectorsMeta' => $createdSelMeta,
            'createdVariablesMeta' => $createdVarMeta,
            'forceUsedSelectors' => $usedSelectors,
            'forceUsedVariables' => $usedVariables,
            'archiveRemoved' => $wasReplace,
            'canonicalize' => true,
            'skipResurrect' => true,
        ]);
    }

    /**
     * Reconcile a post immediately after undo (called inside Oxygen's design lock by ImportService).
     *
     * @param array<string, mixed>|null $remainingTree
     * @param array<string, mixed>      $undoneJournal
     * @return array<string, mixed>
     */
    public function reconcileAfterUndoLocked(
        int $postId,
        ?array $remainingTree,
        array $undoneJournal
    ): array {
        $extraOldSel = [];
        $extraOldVar = [];
        foreach (['createdSelectors', 'usedSelectors'] as $field) {
            foreach (is_array($undoneJournal[$field] ?? null) ? $undoneJournal[$field] : [] as $item) {
                if (is_array($item)) {
                    $name = is_string($item['name'] ?? null) ? $item['name'] : '';
                    $id = is_string($item['id'] ?? null) ? $item['id'] : '';
                    if ($name !== '' || $id !== '') {
                        $extraOldSel[] = ['id' => $id, 'name' => $name];
                    }
                }
            }
        }
        foreach (['createdVariables', 'usedVariables'] as $field) {
            foreach (is_array($undoneJournal[$field] ?? null) ? $undoneJournal[$field] : [] as $item) {
                if (is_array($item)) {
                    $name = is_string($item['name'] ?? null) ? $item['name'] : '';
                    $id = is_string($item['id'] ?? null) ? $item['id'] : '';
                    if ($name !== '' || $id !== '') {
                        $extraOldVar[] = ['id' => $id, 'name' => $name];
                    }
                }
            }
        }

        return $this->reconcilePostLocked($postId, 'active', [
            'tree' => $remainingTree,
            'extraOldSelectors' => $extraOldSel,
            'extraOldVariables' => $extraOldVar,
            'archiveRemoved' => true,
            'canonicalize' => true,
            'skipResurrect' => true,
        ]);
    }

    /**
     * Handle a post transitioning into Trash (`transition_post_status` -> `'trash'`).
     * Stashes unique unmodified plugin-owned styles so active `selectors.css` drops them
     * while preserving lossless restoration on untrash.
     *
     * @return array<string, mixed>
     */
    public function handlePostTrashed(int $postId): array
    {
        if ($postId < 1 || $this->isRevisionOrAutoDraft($postId) || !$this->runtime->isSupported()) {
            return $this->emptyReport();
        }

        return $this->withLocks(fn (): array => $this->reconcilePostLocked($postId, 'trash', [
            'canonicalize' => true,
        ]));
    }

    /**
     * Handle a post transitioning out of Trash (`transition_post_status` `'trash'` -> active).
     * Restores stashed styles (or remaps IDs if another import already created the same class)
     * and regenerates `selectors.css`.
     *
     * @return array<string, mixed>
     */
    public function handlePostUntrashed(int $postId): array
    {
        if ($postId < 1 || $this->isRevisionOrAutoDraft($postId) || !$this->runtime->isSupported()) {
            return $this->emptyReport();
        }

        return $this->withLocks(fn (): array => $this->reconcilePostLocked($postId, 'active', [
            'canonicalize' => true,
            'forceRegenerateCssOnRestore' => true,
        ]));
    }

    /**
     * Handle permanent post deletion (`before_delete_post`).
     * Always cleans up plugin metadata; when Oxygen runtime is available, decrements
     * reference counts and immediately GCs zero-reference unmodified plugin styles.
     *
     * @return array<string, mixed>
     */
    public function handleBeforeDeletePost(int $postId): array
    {
        if ($postId < 1) {
            return $this->emptyReport();
        }

        if ($this->isRevisionPost($postId)) {
            return $this->emptyReport();
        }

        if (!$this->runtime->isSupported()) {
            $this->journal->delete($postId);
            $this->deletePostLifecycleMeta($postId);
            return $this->emptyReport();
        }

        return $this->withLocks(function () use ($postId): array {
            $report = $this->reconcilePostLocked($postId, 'delete', [
                'canonicalize' => true,
            ]);
            $this->journal->delete($postId);
            $this->deletePostLifecycleMeta($postId);
            return $report;
        });
    }

    /**
     * Handle post status transitions (`transition_post_status`).
     */
    public function handleTransitionPostStatus(string $newStatus, string $oldStatus, mixed $post): void
    {
        if ($this->isInManagedOperation() || !is_object($post) || !isset($post->ID)) {
            return;
        }
        $postId = (int) $post->ID;
        if ($postId < 1 || $this->isRevisionPost($postId)) {
            return;
        }

        if ($newStatus === 'trash' && $oldStatus !== 'trash') {
            $this->handlePostTrashed($postId);
            return;
        }

        if ($oldStatus === 'trash' && $newStatus !== 'trash' && $newStatus !== 'auto-draft') {
            $this->handlePostUntrashed($postId);
            return;
        }

        if ($oldStatus === 'auto-draft' && $newStatus !== 'auto-draft' && $newStatus !== 'trash') {
            $this->handlePostTreeSaved($postId);
        }
    }

    /**
     * Handle Oxygen Builder document save (`breakdance_after_save_document`) or manual tree edit.
     *
     * @return array<string, mixed>
     */
    public function handlePostTreeSaved(int $postId): array
    {
        if ($postId < 1 || $this->isInManagedOperation() || $this->isRevisionOrAutoDraft($postId)) {
            return $this->emptyReport();
        }

        unset($this->deferredMetaPosts[$postId]);

        if ($this->isPostTrashed($postId) || !$this->runtime->isSupported()) {
            return $this->emptyReport();
        }

        return $this->withLocks(fn (): array => $this->reconcilePostLocked($postId, 'active', [
            'archiveRemoved' => true,
            'canonicalize' => true,
        ]));
    }

    /**
     * Handle direct `_oxygen_data` post-meta additions/updates/deletions (covers duplicate post
     * plugins, MCP element edits, programmatic tree updates, and direct meta writes).
     */
    public function handleOxygenMetaChanged(int $postId, string $metaKey): void
    {
        if ($postId < 1 || $this->isInManagedOperation() || !$this->isOxygenTreeMetaKey($metaKey)) {
            return;
        }
        if ($this->isRevisionOrAutoDraft($postId) || $this->isPostTrashed($postId)) {
            return;
        }

        // Inside Oxygen's `breakdance_save` AJAX request, `_oxygen_data` is saved BEFORE
        // `saveSelectors($oxySelectors)`, so defer until `breakdance_after_save_document`
        // so human CSS edits to selectors are visible before hash-checking for GC.
        if (function_exists('doing_action') && doing_action('wp_ajax_breakdance_save')) {
            $this->deferredMetaPosts[$postId] = true;
            return;
        }

        // If a duplicate-post plugin blindly copied `_ohc_import_journal` from another post,
        // clear the stale foreign journal so the duplicate doesn't claim the original's identity.
        $existingJournal = $this->journal->read($postId);
        if (is_array($existingJournal) && isset($existingJournal['postId']) && (int) $existingJournal['postId'] !== $postId) {
            $this->journal->delete($postId);
        }

        $this->handlePostTreeSaved($postId);
    }

    /**
     * Handle WordPress native revision restoration (`wp_restore_post_revision`).
     * Copies the revision's `_oxygen_data` back onto `$postId` when present, resurrects any
     * previously GC'd styles from `_ohc_revision_archive`, and GCs styles dropped by the restore.
     *
     * @return array<string, mixed>
     */
    public function handleRevisionRestored(int $postId, int $revisionId): array
    {
        if ($postId < 1 || $revisionId < 1 || $this->isInManagedOperation() || !$this->runtime->isSupported()) {
            return $this->emptyReport();
        }

        return $this->withLocks(function () use ($postId, $revisionId): array {
            $this->runManaged(function () use ($postId, $revisionId): void {
                $revTree = $this->runtime->readTree($revisionId);
                if (is_array($revTree) && is_array($revTree['root'] ?? null)) {
                    $this->runtime->saveTree($revTree, $postId);
                } elseif (function_exists('get_post_meta') && function_exists('update_post_meta')) {
                    $metaKey = $this->oxygenTreeMetaKey();
                    $rawRevMeta = get_post_meta($revisionId, $metaKey, true);
                    if ($rawRevMeta !== '' && $rawRevMeta !== null && $rawRevMeta !== false) {
                        $valueToStore = is_string($rawRevMeta) ? wp_slash($rawRevMeta) : $rawRevMeta;
                        update_post_meta($postId, $metaKey, $valueToStore);
                    }
                }
            });

            return $this->reconcilePostLocked($postId, 'active', [
                'archiveRemoved' => true,
                'canonicalize' => true,
                'forceRegenerateCssOnRestore' => true,
            ]);
        });
    }

    /**
     * Handle explicit post duplication when called by duplicate-post integrations.
     *
     * @return array<string, mixed>
     */
    public function handlePostDuplicated(int $newPostId, ?int $sourcePostId = null): array
    {
        if ($newPostId < 1 || !$this->runtime->isSupported()) {
            return $this->emptyReport();
        }

        // Clean any blindly copied foreign journal or ref metadata on the new duplicate.
        $existingJournal = $this->journal->read($newPostId);
        if (is_array($existingJournal) && isset($existingJournal['postId']) && (int) $existingJournal['postId'] !== $newPostId) {
            $this->journal->delete($newPostId);
        }
        if (function_exists('delete_post_meta')) {
            delete_post_meta($newPostId, self::POST_REFS_META_KEY);
            delete_post_meta($newPostId, self::TRASH_STASH_META_KEY);
            delete_post_meta($newPostId, self::REVISION_ARCHIVE_META_KEY);
        }

        // Copy revision archive from source post if available? No — duplicate starts fresh with its own tree.
        unset($sourcePostId);

        if ($this->isPostTrashed($newPostId)) {
            return $this->handlePostTrashed($newPostId);
        }

        return $this->handlePostTreeSaved($newPostId);
    }

    /**
     * Flush any posts deferred during `breakdance_save` (called on `breakdance_after_save_document`).
     */
    public function flushDeferredPost(int $postId): array
    {
        return $this->handlePostTreeSaved($postId);
    }

    /**
     * Archive already-pruned selector/variable records into `$postId`'s revision archive so
     * restoring an earlier WordPress/Oxygen revision can resurrect them losslessly.
     *
     * @param list<array{record: array<string, mixed>, registryEntry?: array<string, mixed>|null}> $selectors
     * @param list<array{record: array<string, mixed>, registryEntry?: array<string, mixed>|null}> $variables
     */
    public function archiveRecordsForRevision(int $postId, array $selectors, array $variables): void
    {
        if ($postId < 1 || ($selectors === [] && $variables === [])) {
            return;
        }
        $selMap = [];
        foreach ($selectors as $item) {
            $rec = $item['record'];
            $k = is_string($rec['name'] ?? null) && $rec['name'] !== '' ? $rec['name'] : (string) ($rec['id'] ?? '');
            if ($k !== '') {
                $selMap[$k] = [
                    'record' => $rec,
                    'registryEntry' => is_array($item['registryEntry'] ?? null) ? $item['registryEntry'] : [],
                ];
            }
        }
        $varMap = [];
        foreach ($variables as $item) {
            $rec = $item['record'];
            $k = is_string($rec['cssVariableName'] ?? null) && $rec['cssVariableName'] !== '' ? $rec['cssVariableName'] : (string) ($rec['id'] ?? '');
            if ($k !== '') {
                $varMap[$k] = [
                    'record' => $rec,
                    'registryEntry' => is_array($item['registryEntry'] ?? null) ? $item['registryEntry'] : [],
                ];
            }
        }
        $this->appendRevisionArchive($postId, $selMap, $varMap);
    }

    /**
     * Read tracked per-post style references (`_ohc_post_style_refs`).
     *
     * @return array{selectors: list<array{id: string, name: string}>, variables: list<array{id: string, name: string}>}
     */
    public function readPostStyleRefs(int $postId): array
    {
        $empty = ['selectors' => [], 'variables' => []];
        if ($postId < 1 || !function_exists('get_post_meta')) {
            return $empty;
        }
        $raw = get_post_meta($postId, self::POST_REFS_META_KEY, true);
        $decoded = $this->decodeJsonMeta($raw);
        if ($decoded === null) {
            return $empty;
        }

        return [
            'selectors' => $this->normalizeRefList($decoded['selectors'] ?? []),
            'variables' => $this->normalizeRefList($decoded['variables'] ?? []),
        ];
    }

    /**
     * Read stashed styles saved when a post was moved to Trash.
     *
     * @return array{
     *     selectors: list<array{record: array<string, mixed>, registryEntry: array<string, mixed>}>,
     *     variables: list<array{record: array<string, mixed>, registryEntry: array<string, mixed>}>,
     *     selectorCollections: list<string>,
     *     variableCollections: list<string>
     * }
     */
    public function readTrashStash(int $postId): array
    {
        return $this->readStashLikeMeta($postId, self::TRASH_STASH_META_KEY);
    }

    /**
     * Read archived styles saved when a post's styles were GC'd (for revision restore).
     *
     * @return array{
     *     selectors: list<array{record: array<string, mixed>, registryEntry: array<string, mixed>}>,
     *     variables: list<array{record: array<string, mixed>, registryEntry: array<string, mixed>}>,
     *     selectorCollections: list<string>,
     *     variableCollections: list<string>
     * }
     */
    public function readRevisionArchive(int $postId): array
    {
        return $this->readStashLikeMeta($postId, self::REVISION_ARCHIVE_META_KEY);
    }

    /**
     * Core universal reconciler executed while holding Oxygen's design lock.
     *
     * @param array<string, mixed> $context
     * @return array<string, mixed>
     */
    private function reconcilePostLocked(int $postId, string $mode, array $context = []): array
    {
        $store = is_array($context['store'] ?? null) ? $context['store'] : $this->runtime->readDesignStore();
        $tree = array_key_exists('tree', $context)
            ? (is_array($context['tree']) ? $context['tree'] : null)
            : $this->runtime->readTree($postId);

        $createdSelMeta = is_array($context['createdSelectorsMeta'] ?? null) ? $context['createdSelectorsMeta'] : [];
        $createdVarMeta = is_array($context['createdVariablesMeta'] ?? null) ? $context['createdVariablesMeta'] : [];

        // 1. In active mode, resurrect any archived/stashed styles referenced by the post's tree
        // (handles untrash and revision restore losslessly, including ID remapping if another
        // page re-created the same selector name in the meantime).
        $restoredSelEntries = [];
        $restoredVarEntries = [];
        $storeMutatedByRestore = false;
        if ($mode === 'active' && $tree !== null && empty($context['skipResurrect'])) {
            $storeMutatedByRestore = $this->resurrectMissingTokensLocked(
                $postId,
                $tree,
                $store,
                $restoredSelEntries,
                $restoredVarEntries
            );
        }

        // Index live Oxygen store by id and name.
        [$liveSelById, $liveSelByName, $liveVarById, $liveVarByName] = $this->indexDesignStore($store);

        // 2. Collect old tracked references for this post (union of _ohc_post_style_refs,
        // journal, trash stash, and for delete/trash also the post's current tree).
        $oldRefs = $this->readPostStyleRefs($postId);
        $oldSelMap = $this->refsToKeyMap($oldRefs['selectors'], $liveSelById, 'name');
        $oldVarMap = $this->refsToKeyMap($oldRefs['variables'], $liveVarById, 'cssVariableName');

        foreach (is_array($context['extraOldSelectors'] ?? null) ? $context['extraOldSelectors'] : [] as $item) {
            $k = $this->resolveTokenKey($item, $liveSelById, 'name');
            if ($k !== '') {
                $oldSelMap[$k] = ['id' => (string) ($item['id'] ?? ''), 'name' => $k];
            }
        }
        foreach (is_array($context['extraOldVariables'] ?? null) ? $context['extraOldVariables'] : [] as $item) {
            $k = $this->resolveTokenKey($item, $liveVarById, 'cssVariableName');
            if ($k !== '') {
                $oldVarMap[$k] = ['id' => (string) ($item['id'] ?? ''), 'name' => $k];
            }
        }

        $trashStash = $this->readTrashStash($postId);
        foreach ($trashStash['selectors'] as $stashed) {
            $rec = $stashed['record'];
            $k = is_string($rec['name'] ?? null) && $rec['name'] !== '' ? $rec['name'] : (string) ($rec['id'] ?? '');
            if ($k !== '') {
                $oldSelMap[$k] = ['id' => (string) ($rec['id'] ?? ''), 'name' => $k];
            }
        }
        foreach ($trashStash['variables'] as $stashed) {
            $rec = $stashed['record'];
            $k = is_string($rec['cssVariableName'] ?? null) && $rec['cssVariableName'] !== '' ? $rec['cssVariableName'] : (string) ($rec['id'] ?? '');
            if ($k !== '') {
                $oldVarMap[$k] = ['id' => (string) ($rec['id'] ?? ''), 'name' => $k];
            }
        }

        // For trash or permanent delete, also inspect the post's current tree + journal in case
        // the post was imported before `_ohc_post_style_refs` existed.
        $currentTreeTokens = ['selectors' => [], 'variables' => []];
        if ($tree !== null) {
            $currentTreeTokens = $this->extractPostTokensFromTree($tree, $store);
        }
        if ($mode === 'delete' || $mode === 'trash') {
            foreach ($currentTreeTokens['selectors'] as $k => $ref) {
                $oldSelMap[$k] = $ref;
            }
            foreach ($currentTreeTokens['variables'] as $k => $ref) {
                $oldVarMap[$k] = $ref;
            }
            $journalRec = $this->journal->read($postId);
            if (is_array($journalRec)) {
                foreach (['createdSelectors', 'usedSelectors'] as $field) {
                    foreach (is_array($journalRec[$field] ?? null) ? $journalRec[$field] : [] as $item) {
                        if (is_array($item)) {
                            $k = $this->resolveTokenKey($item, $liveSelById, 'name');
                            if ($k !== '') {
                                $oldSelMap[$k] = ['id' => (string) ($item['id'] ?? ''), 'name' => $k];
                            }
                        }
                    }
                }
                foreach (['createdVariables', 'usedVariables'] as $field) {
                    foreach (is_array($journalRec[$field] ?? null) ? $journalRec[$field] : [] as $item) {
                        if (is_array($item)) {
                            $k = $this->resolveTokenKey($item, $liveVarById, 'cssVariableName');
                            if ($k !== '') {
                                $oldVarMap[$k] = ['id' => (string) ($item['id'] ?? ''), 'name' => $k];
                            }
                        }
                    }
                }
            }
        }

        // 3. Determine new active references for `$postId`.
        $newActiveSelMap = [];
        $newActiveVarMap = [];
        if ($mode === 'active') {
            $newActiveSelMap = $currentTreeTokens['selectors'];
            $newActiveVarMap = $currentTreeTokens['variables'];

            foreach (is_array($context['forceUsedSelectors'] ?? null) ? $context['forceUsedSelectors'] : [] as $item) {
                if (is_array($item)) {
                    $k = $this->resolveTokenKey($item, $liveSelById, 'name');
                    if ($k !== '' && isset($liveSelByName[$k])) {
                        $newActiveSelMap[$k] = ['id' => (string) ($liveSelByName[$k]['id'] ?? $item['id'] ?? ''), 'name' => $k];
                    }
                }
            }
            foreach (is_array($context['forceUsedVariables'] ?? null) ? $context['forceUsedVariables'] : [] as $item) {
                if (is_array($item)) {
                    $k = $this->resolveTokenKey($item, $liveVarById, 'cssVariableName');
                    if ($k !== '' && isset($liveVarByName[$k])) {
                        $newActiveVarMap[$k] = ['id' => (string) ($liveVarByName[$k]['id'] ?? $item['id'] ?? ''), 'name' => $k];
                    }
                }
            }
            foreach ($createdSelMeta as $k => $m) {
                if (isset($liveSelByName[$k])) {
                    $newActiveSelMap[$k] = ['id' => $m['id'], 'name' => $k];
                }
            }
            foreach ($createdVarMeta as $k => $m) {
                if (isset($liveVarByName[$k])) {
                    $newActiveVarMap[$k] = ['id' => $m['id'], 'name' => $k];
                }
            }
        }

        // 4. Compute exact touched keys (O(delta + page_size)).
        $touchedSelKeys = array_values(array_unique(array_merge(
            array_keys($oldSelMap),
            array_keys($newActiveSelMap),
            array_keys($createdSelMeta),
            array_keys($restoredSelEntries)
        )));
        $touchedVarKeys = array_values(array_unique(array_merge(
            array_keys($oldVarMap),
            array_keys($newActiveVarMap),
            array_keys($createdVarMeta),
            array_keys($restoredVarEntries)
        )));

        // 5. Mutate StyleRegistryStore shards via CAS for touched keys and build placement deltas.
        $selDeltas = [];
        $selMutation = $this->updateRegistryForPost(
            StyleRegistryStore::KIND_SELECTOR,
            $postId,
            $mode,
            $touchedSelKeys,
            $newActiveSelMap,
            $oldSelMap,
            $createdSelMeta,
            $restoredSelEntries,
            $liveSelByName,
            !empty($context['archiveRemoved']),
            $selDeltas
        );

        $varDeltas = [];
        $varMutation = $this->updateRegistryForPost(
            StyleRegistryStore::KIND_VARIABLE,
            $postId,
            $mode,
            $touchedVarKeys,
            $newActiveVarMap,
            $oldVarMap,
            $createdVarMeta,
            $restoredVarEntries,
            $liveVarByName,
            !empty($context['archiveRemoved']),
            $varDeltas
        );

        // 6. Plan transitions via pure PlacementTransitionPlanner.
        $selPlan = PlacementTransitionPlanner::planTransitions($selDeltas);
        $varPlan = PlacementTransitionPlanner::planTransitions($varDeltas);

        // 7. Execute GC removals & trash stashes (checking transitive dependencies from
        // surviving selectors/variables so an active or human selector's keyframes/vars survive).
        $selRemoveKeys = [];
        $selStashKeys = [];
        foreach ($selPlan['removals'] as $item) {
            $selRemoveKeys[(string) $item['key']] = $item;
        }
        foreach ($selPlan['stashes'] as $item) {
            $selStashKeys[(string) $item['key']] = $item;
        }

        $varRemoveKeys = [];
        $varStashKeys = [];
        foreach ($varPlan['removals'] as $item) {
            $varRemoveKeys[(string) $item['key']] = $item;
        }
        foreach ($varPlan['stashes'] as $item) {
            $varStashKeys[(string) $item['key']] = $item;
        }

        // Protect any candidate selector/variable still referenced in another post's Oxygen tree
        // (defence-in-depth for untracked manual tree writes, raw DB duplicates, or legacy posts).
        if ($selRemoveKeys !== [] || $varRemoveKeys !== []) {
            $selNeedles = [];
            foreach ($selRemoveKeys as $key => $item) {
                $keyStr = (string) $key;
                if ($keyStr !== '') {
                    $selNeedles[] = $keyStr;
                }
                $cid = is_string($item['id'] ?? null) ? $item['id'] : '';
                if ($cid !== '') {
                    $selNeedles[] = $cid;
                }
            }
            $varNeedles = [];
            foreach ($varRemoveKeys as $key => $item) {
                $keyStr = (string) $key;
                if ($keyStr !== '') {
                    $varNeedles[] = $keyStr;
                }
                $cid = is_string($item['id'] ?? null) ? $item['id'] : '';
                if ($cid !== '') {
                    $varNeedles[] = $cid;
                }
            }
            $crossTreeRefs = $this->runtime->findReferencedDesignTokensInOtherTrees(
                $postId,
                array_values(array_unique($selNeedles)),
                array_values(array_unique($varNeedles))
            );
            foreach ($selRemoveKeys as $key => $item) {
                $cid = is_string($item['id'] ?? null) ? $item['id'] : '';
                if (isset($crossTreeRefs['selectors'][$key]) || ($cid !== '' && isset($crossTreeRefs['selectors'][$cid]))) {
                    unset($selRemoveKeys[$key]);
                }
            }
            foreach ($varRemoveKeys as $key => $item) {
                $cid = is_string($item['id'] ?? null) ? $item['id'] : '';
                if (isset($crossTreeRefs['variables'][$key]) || ($cid !== '' && isset($crossTreeRefs['variables'][$cid]))) {
                    unset($varRemoveKeys[$key]);
                }
            }
        }

        // Protect any candidate selector referenced by surviving selectors (transitive fixed-point).
        $candidateDropSelKeys = array_merge($selRemoveKeys, $selStashKeys);
        if ($candidateDropSelKeys !== []) {
            $protectedBySurvivingSel = $this->findSelectorsProtectedBySurvivingSelectors($store['selectors'], $candidateDropSelKeys);
            foreach (array_keys($protectedBySurvivingSel) as $keepKey) {
                unset($selRemoveKeys[$keepKey], $selStashKeys[$keepKey]);
            }
        }

        // Compute surviving selectors after removals & stashes.
        $removedSelRecords = [];
        $stashedSelRecords = [];
        $dropSelKeySet = array_fill_keys(array_merge(array_keys($selRemoveKeys), array_keys($selStashKeys)), true);
        $nextSelectors = [];
        $selectorsChanged = $storeMutatedByRestore;

        foreach ($store['selectors'] as $rec) {
            $name = is_string($rec['name'] ?? null) ? $rec['name'] : '';
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $key = $name !== '' ? $name : $id;

            if ($key !== '' && isset($dropSelKeySet[$key])) {
                $regEntry = $selMutation['after'][$key] ?? ($selMutation['before'][$key] ?? null);
                // Final defence-in-depth human check before removing any record from Oxygen.
                if (PlacementTransitionPlanner::isHumanProtected($rec, is_array($regEntry) ? $regEntry : null)) {
                    $nextSelectors[] = $rec;
                    unset($selRemoveKeys[$key], $selStashKeys[$key]);
                    continue;
                }

                $selectorsChanged = true;
                if (isset($selStashKeys[$key])) {
                    $stashedSelRecords[$key] = [
                        'record' => $rec,
                        'registryEntry' => $regEntry,
                        'trashedPosts' => $selStashKeys[$key]['afterTrashedPosts'],
                    ];
                } else {
                    $removedSelRecords[$key] = [
                        'record' => $rec,
                        'registryEntry' => $regEntry,
                    ];
                }
                continue;
            }
            $nextSelectors[] = $rec;
        }

        // Protect any candidate variable referenced by surviving selectors or surviving variables.
        $candidateDropVarKeys = array_merge($varRemoveKeys, $varStashKeys);
        if ($candidateDropVarKeys !== []) {
            $protectedBySurvivingVar = $this->findVariablesProtectedBySurvivingStore($nextSelectors, $store['variables'], $candidateDropVarKeys);
            foreach (array_keys($protectedBySurvivingVar) as $keepKey) {
                unset($varRemoveKeys[$keepKey], $varStashKeys[$keepKey]);
            }
        }

        $removedVarRecords = [];
        $stashedVarRecords = [];
        $dropVarKeySet = array_fill_keys(array_merge(array_keys($varRemoveKeys), array_keys($varStashKeys)), true);
        $nextVariables = [];
        $variablesChanged = $storeMutatedByRestore;

        foreach ($store['variables'] as $rec) {
            $name = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $key = $name !== '' ? $name : $id;

            if ($key !== '' && isset($dropVarKeySet[$key])) {
                $regEntry = $varMutation['after'][$key] ?? ($varMutation['before'][$key] ?? null);
                if (PlacementTransitionPlanner::isHumanProtected($rec, is_array($regEntry) ? $regEntry : null)) {
                    $nextVariables[] = $rec;
                    unset($varRemoveKeys[$key], $varStashKeys[$key]);
                    continue;
                }

                $variablesChanged = true;
                if (isset($varStashKeys[$key])) {
                    $stashedVarRecords[$key] = [
                        'record' => $rec,
                        'registryEntry' => $regEntry,
                        'trashedPosts' => $varStashKeys[$key]['afterTrashedPosts'],
                    ];
                } else {
                    $removedVarRecords[$key] = [
                        'record' => $rec,
                        'registryEntry' => $regEntry,
                    ];
                }
                continue;
            }
            $nextVariables[] = $rec;
        }

        // 8. Delete removed entries from StyleRegistryStore (never delete stashed or human-edited entries!).
        if ($selRemoveKeys !== []) {
            $removeSelKeyList = array_keys($selRemoveKeys);
            $this->store->mutateEntries(StyleRegistryStore::KIND_SELECTOR, $removeSelKeyList, static function (array &$entries, array $keys): void {
                foreach ($keys as $k) {
                    if (isset($entries[$k]) && empty($entries[$k]['posts']) && empty($entries[$k]['trashedPosts']) && empty($entries[$k]['humanEdited'])) {
                        unset($entries[$k]);
                    }
                }
            });
        }
        if ($varRemoveKeys !== []) {
            $removeVarKeyList = array_keys($varRemoveKeys);
            $this->store->mutateEntries(StyleRegistryStore::KIND_VARIABLE, $removeVarKeyList, static function (array &$entries, array $keys): void {
                foreach ($keys as $k) {
                    if (isset($entries[$k]) && empty($entries[$k]['posts']) && empty($entries[$k]['trashedPosts']) && empty($entries[$k]['humanEdited'])) {
                        unset($entries[$k]);
                    }
                }
            });
        }

        // 9. Persist revision archive (if post survives) and trash stash (if transitioning to trash).
        // Archive EVERY plugin-owned token dropped by this post (even if another post still keeps
        // it alive in designStore), so restoring an earlier revision of this post works even if
        // that other post is later permanently deleted.
        if (!empty($context['archiveRemoved']) && $mode === 'active') {
            $archiveSel = $removedSelRecords;
            foreach (array_keys($oldSelMap) as $oldKey) {
                if (isset($newActiveSelMap[$oldKey]) || isset($archiveSel[$oldKey])) {
                    continue;
                }
                if (isset($liveSelByName[$oldKey])) {
                    $reg = $selMutation['after'][$oldKey] ?? ($selMutation['before'][$oldKey] ?? null);
                    if (is_array($reg) && ($reg['origin'] ?? PlacementTransitionPlanner::ORIGIN_PLUGIN) === PlacementTransitionPlanner::ORIGIN_PLUGIN) {
                        $archiveSel[$oldKey] = [
                            'record' => $liveSelByName[$oldKey],
                            'registryEntry' => $reg,
                        ];
                    }
                }
            }
            $archiveVar = $removedVarRecords;
            foreach (array_keys($oldVarMap) as $oldKey) {
                if (isset($newActiveVarMap[$oldKey]) || isset($archiveVar[$oldKey])) {
                    continue;
                }
                if (isset($liveVarByName[$oldKey])) {
                    $reg = $varMutation['after'][$oldKey] ?? ($varMutation['before'][$oldKey] ?? null);
                    if (is_array($reg) && ($reg['origin'] ?? PlacementTransitionPlanner::ORIGIN_PLUGIN) === PlacementTransitionPlanner::ORIGIN_PLUGIN) {
                        $archiveVar[$oldKey] = [
                            'record' => $liveVarByName[$oldKey],
                            'registryEntry' => $reg,
                        ];
                    }
                }
            }
            if ($archiveSel !== [] || $archiveVar !== []) {
                $this->appendRevisionArchive($postId, $archiveSel, $archiveVar);
            }
        }

        if ($stashedSelRecords !== [] || $stashedVarRecords !== []) {
            $this->writeTrashStashesForPosts($stashedSelRecords, $stashedVarRecords);
        }

        // 10. Canonicalize selector/variable/collection ordering when requested so the design
        // store and regenerated selectors.css are a pure function of surviving content.
        $nextSelCols = $store['selectorCollections'];
        $nextVarCols = $store['variableCollections'];
        $selColsChanged = false;
        $varColsChanged = false;

        if (!empty($context['canonicalize'])) {
            $pluginSelCols = $this->store->readPluginCollections(StyleRegistryStore::KIND_SELECTOR);
            $pluginVarCols = $this->store->readPluginCollections(StyleRegistryStore::KIND_VARIABLE);

            $unmodifiedPluginSelIds = $this->findUnmodifiedPluginIds(StyleRegistryStore::KIND_SELECTOR, $nextSelectors, 'name');
            $canonicalSelectors = PlacementTransitionPlanner::canonicalizeSelectors($nextSelectors, $unmodifiedPluginSelIds);
            if ($canonicalSelectors !== $nextSelectors) {
                $nextSelectors = $canonicalSelectors;
                $selectorsChanged = true;
            }

            $canonicalSelCols = PlacementTransitionPlanner::canonicalizeCollections($store['selectorCollections'], $pluginSelCols, $nextSelectors);
            if ($canonicalSelCols !== $store['selectorCollections']) {
                $nextSelCols = $canonicalSelCols;
                $selColsChanged = true;
            }

            $unmodifiedPluginVarIds = $this->findUnmodifiedPluginIds(StyleRegistryStore::KIND_VARIABLE, $nextVariables, 'cssVariableName');
            $canonicalVariables = PlacementTransitionPlanner::canonicalizeVariables($nextVariables, $unmodifiedPluginVarIds);
            if ($canonicalVariables !== $nextVariables) {
                $nextVariables = $canonicalVariables;
                $variablesChanged = true;
            }

            $canonicalVarCols = PlacementTransitionPlanner::canonicalizeCollections($store['variableCollections'], $pluginVarCols, $nextVariables);
            if ($canonicalVarCols !== $store['variableCollections']) {
                $nextVarCols = $canonicalVarCols;
                $varColsChanged = true;
            }
        }

        // 11. Save updated Oxygen design store and regenerate CSS once if anything changed.
        if ($selectorsChanged || $selColsChanged) {
            $this->runtime->saveSelectors($nextSelectors, $nextSelCols);
            $this->store->syncPluginCollections(StyleRegistryStore::KIND_SELECTOR, $nextSelCols);
        }
        if ($variablesChanged || $varColsChanged) {
            $this->runtime->saveVariables($nextVariables, $nextVarCols);
            $this->store->syncPluginCollections(StyleRegistryStore::KIND_VARIABLE, $nextVarCols);
        }
        if (
            $selectorsChanged
            || $selColsChanged
            || $variablesChanged
            || $varColsChanged
            || ($storeMutatedByRestore && !empty($context['forceRegenerateCssOnRestore']))
        ) {
            $this->runtime->regenerateCss($mode === 'active' ? $postId : 0);
        }

        // 12. Update per-post reference tracking metadata.
        if ($mode === 'active') {
            $this->writePostStyleRefs($postId, array_values($newActiveSelMap), array_values($newActiveVarMap));
            if (function_exists('delete_post_meta')) {
                delete_post_meta($postId, self::TRASH_STASH_META_KEY);
            }
            if (empty($context['skipResurrect'])) {
                $this->pruneDroppedTokensFromPostJournal($postId, $newActiveSelMap, $newActiveVarMap);
            }
        } elseif ($mode === 'trash') {
            $this->writePostStyleRefs($postId, [], []);
        }

        $combinedPlan = [
            'selectors' => $selPlan,
            'variables' => $varPlan,
        ];
        if (function_exists('do_action')) {
            do_action('ohc_style_placement_transitions', $combinedPlan, $postId, $mode);
        }

        return [
            'removedSelectors' => array_keys($removedSelRecords),
            'removedVariables' => array_keys($removedVarRecords),
            'stashedSelectors' => array_keys($stashedSelRecords),
            'stashedVariables' => array_keys($stashedVarRecords),
            'restoredSelectors' => array_keys($restoredSelEntries),
            'restoredVariables' => array_keys($restoredVarEntries),
            'protectedHumanSelectors' => array_column($selPlan['protectedHuman'], 'name'),
            'protectedHumanVariables' => array_column($varPlan['protectedHuman'], 'name'),
            'transitions' => $combinedPlan,
            'store' => [
                'selectors' => $nextSelectors,
                'selectorCollections' => $nextSelCols,
                'variables' => $nextVariables,
                'variableCollections' => $nextVarCols,
            ],
        ];
    }

    /**
     * Update registry shards for one token kind via CAS and populate placement deltas.
     *
     * @param list<string>                                 $touchedKeys
     * @param array<string, array{id: string, name: string}> $newActiveMap
     * @param array<string, array{id: string, name: string}> $oldMap
     * @param array<string, array<string, mixed>>          $createdMeta
     * @param array<string, array<string, mixed>>          $restoredMeta
     * @param array<string, array<string, mixed>>          $liveByName
     * @param array<string, array<string, mixed>>          $deltasOut
     * @return array{before: array<string, array<string, mixed>>, after: array<string, array<string, mixed>>, shardsTouched: int, casRetries: int}
     */
    private function updateRegistryForPost(
        string $kind,
        int $postId,
        string $mode,
        array $touchedKeys,
        array $newActiveMap,
        array $oldMap,
        array $createdMeta,
        array $restoredMeta,
        array $liveByName,
        bool $hasRevisions,
        array &$deltasOut
    ): array {
        if ($touchedKeys === []) {
            return ['before' => [], 'after' => [], 'shardsTouched' => 0, 'casRetries' => 0];
        }

        $kindName = $kind === StyleRegistryStore::KIND_VARIABLE ? 'variable' : 'selector';

        $mutation = $this->store->mutateEntries($kind, $touchedKeys, function (array &$entries, array $shardKeys) use (
            $kind,
            $postId,
            $mode,
            $newActiveMap,
            $oldMap,
            $createdMeta,
            $restoredMeta,
            $liveByName
        ): void {
            foreach ($shardKeys as $key) {
                $existing = $entries[$key] ?? null;
                $liveRec = $liveByName[$key] ?? null;

                // Seed newly created or resurrected plugin-owned records.
                if (isset($createdMeta[$key])) {
                    $meta = $createdMeta[$key];
                    $prevPosts = is_array($existing['posts'] ?? null) ? $existing['posts'] : [];
                    $prevTrashed = is_array($existing['trashedPosts'] ?? null) ? $existing['trashedPosts'] : [];
                    $existing = array_merge($existing ?? [], $meta, [
                        'posts' => $prevPosts,
                        'trashedPosts' => $prevTrashed,
                    ]);
                } elseif ($existing === null && isset($restoredMeta[$key])) {
                    $existing = $restoredMeta[$key];
                }

                // If the record is NOT in our plugin registry, it is human/external — NEVER claim ownership.
                if (!is_array($existing)) {
                    continue;
                }

                // If a live record exists with a DIFFERENT ID than what the plugin created, the
                // plugin record was deleted externally and replaced by a human selector -> prune stale entry.
                if (is_array($liveRec) && is_string($liveRec['id'] ?? null) && $liveRec['id'] !== '' && ($existing['id'] ?? '') !== $liveRec['id']) {
                    if (!isset($createdMeta[$key]) && !isset($restoredMeta[$key])) {
                        unset($entries[$key]);
                        continue;
                    }
                }

                $posts = is_array($existing['posts'] ?? null) ? $existing['posts'] : [];
                $trashed = is_array($existing['trashedPosts'] ?? null) ? $existing['trashedPosts'] : [];

                if ($mode === 'active') {
                    $trashed = array_values(array_filter($trashed, static fn (mixed $p): bool => (int) $p !== $postId));
                    if (isset($newActiveMap[$key])) {
                        $posts[] = $postId;
                    } else {
                        $posts = array_values(array_filter($posts, static fn (mixed $p): bool => (int) $p !== $postId));
                    }
                } elseif ($mode === 'trash') {
                    $posts = array_values(array_filter($posts, static fn (mixed $p): bool => (int) $p !== $postId));
                    if (isset($oldMap[$key])) {
                        $trashed[] = $postId;
                    }
                } elseif ($mode === 'delete') {
                    $posts = array_values(array_filter($posts, static fn (mixed $p): bool => (int) $p !== $postId));
                    $trashed = array_values(array_filter($trashed, static fn (mixed $p): bool => (int) $p !== $postId));
                }

                $existing['posts'] = $posts;
                $existing['trashedPosts'] = $trashed;

                // Detect post-import human edits by comparing live record hash against creation hash.
                if (is_array($liveRec) && is_string($existing['hash'] ?? null) && $existing['hash'] !== '') {
                    if (ImportJournal::hashValue($liveRec) !== $existing['hash']) {
                        $existing['humanEdited'] = true;
                    }
                }

                $entries[$key] = $this->store->normalizeEntry($kind, $key, $existing);
            }
        });

        // Build pure placement deltas from before/after shard states.
        foreach ($touchedKeys as $key) {
            $before = $mutation['before'][$key] ?? null;
            $after = $mutation['after'][$key] ?? null;
            if (!is_array($after)) {
                continue;
            }
            $liveRec = $liveByName[$key] ?? null;
            $humanEdited = !empty($after['humanEdited'])
                || (is_array($liveRec) && PlacementTransitionPlanner::isHumanProtected($liveRec, $after));

            $beforePosts = is_array($before['posts'] ?? null) ? $before['posts'] : [];
            $beforeTrashed = is_array($before['trashedPosts'] ?? null) ? $before['trashedPosts'] : [];
            $afterPosts = is_array($after['posts'] ?? null) ? $after['posts'] : [];
            $afterTrashed = is_array($after['trashedPosts'] ?? null) ? $after['trashedPosts'] : [];

            $deltasOut[$key] = [
                'id' => (string) ($after['id'] ?? ''),
                'name' => (string) ($after['name'] ?? $key),
                'kind' => $kindName,
                'cssHash' => is_string($after['cssHash'] ?? null) ? $after['cssHash'] : '',
                'origin' => is_string($after['origin'] ?? null) ? $after['origin'] : PlacementTransitionPlanner::ORIGIN_PLUGIN,
                'humanEdited' => $humanEdited,
                'beforePosts' => $beforePosts,
                'afterPosts' => $afterPosts,
                'beforeTrashedPosts' => $beforeTrashed,
                'afterTrashedPosts' => $afterTrashed,
                'hasRevisions' => $hasRevisions,
            ];
        }

        return $mutation;
    }

    /**
     * Resurrect missing selectors/variables referenced by `$tree` from `$postId`'s trash stash
     * and revision archive, remapping IDs in `$tree` if another page already created a live
     * selector with the same name.
     *
     * @param array<string, mixed>                $tree
     * @param array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * } $store
     * @param array<string, array<string, mixed>> $restoredSelEntriesOut
     * @param array<string, array<string, mixed>> $restoredVarEntriesOut
     */
    private function resurrectMissingTokensLocked(
        int $postId,
        array &$tree,
        array &$store,
        array &$restoredSelEntriesOut,
        array &$restoredVarEntriesOut
    ): bool {
        $trashStash = $this->readTrashStash($postId);
        $revArchive = $this->readRevisionArchive($postId);

        $archivedSel = array_merge($trashStash['selectors'], $revArchive['selectors']);
        $archivedVar = array_merge($trashStash['variables'], $revArchive['variables']);
        if ($archivedSel === [] && $archivedVar === []) {
            return false;
        }

        $archSelById = [];
        $archSelByName = [];
        foreach ($archivedSel as $item) {
            $rec = $item['record'];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['name'] ?? null) ? $rec['name'] : '';
            if ($id !== '' && !isset($archSelById[$id])) {
                $archSelById[$id] = $item;
            }
            if ($name !== '' && !isset($archSelByName[$name])) {
                $archSelByName[$name] = $item;
            }
        }

        $archVarById = [];
        $archVarByName = [];
        foreach ($archivedVar as $item) {
            $rec = $item['record'];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            if ($id !== '' && !isset($archVarById[$id])) {
                $archVarById[$id] = $item;
            }
            if ($name !== '' && !isset($archVarByName[$name])) {
                $archVarByName[$name] = $item;
            }
        }

        $directRefs = $this->extractDirectTreeTokens($tree);
        [$liveSelById, $liveSelByName, $liveVarById, $liveVarByName] = $this->indexDesignStore($store);

        $selIdRemap = [];
        $varIdRemap = [];
        $storeMutated = false;

        // BFS over direct missing selector tokens + transitive archived selector dependencies.
        $selQueue = [];
        foreach (array_keys($directRefs['selectors']) as $tok) {
            if (!isset($liveSelById[$tok]) && !isset($liveSelByName[$tok])) {
                $selQueue[] = $tok;
            }
        }
        $seenSelArchIds = [];
        $qHead = 0;
        while ($qHead < count($selQueue)) {
            $tok = $selQueue[$qHead++];
            $item = $archSelById[$tok] ?? ($archSelByName[$tok] ?? null);
            if ($item === null) {
                continue;
            }
            $rec = $item['record'];
            $archId = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $archName = is_string($rec['name'] ?? null) ? $rec['name'] : '';
            if ($archId === '' || isset($seenSelArchIds[$archId])) {
                continue;
            }
            $seenSelArchIds[$archId] = true;

            if (isset($liveSelById[$archId])) {
                continue;
            }

            if ($archName !== '' && isset($liveSelByName[$archName])) {
                $liveId = (string) ($liveSelByName[$archName]['id'] ?? '');
                if ($liveId !== '' && $liveId !== $archId) {
                    $selIdRemap[$archId] = $liveId;
                }
            } else {
                $store['selectors'][] = $rec;
                $liveSelById[$archId] = $rec;
                if ($archName !== '') {
                    $liveSelByName[$archName] = $rec;
                }
                $col = is_string($rec['collection'] ?? null) ? $rec['collection'] : '';
                if ($col !== '' && !in_array($col, $store['selectorCollections'], true)) {
                    $store['selectorCollections'][] = $col;
                }
                $key = $archName !== '' ? $archName : $archId;
                $regEntry = $item['registryEntry'];
                $regEntry['id'] = $archId;
                $regEntry['name'] = $key;
                if (empty($regEntry['hash'])) {
                    $regEntry['hash'] = ImportJournal::hashValue($rec);
                }
                $restoredSelEntriesOut[$key] = $regEntry;
                $storeMutated = true;
            }

            // Enqueue any archived selectors referenced by this restored selector (keyframes, child classes, compound selectors).
            $recJson = wp_json_encode($rec);
            $recJsonStr = is_string($recJson) ? $recJson : '';
            foreach ($archSelById as $candId => $candItem) {
                if (isset($seenSelArchIds[$candId])) {
                    continue;
                }
                $candRec = $candItem['record'];
                $candName = is_string($candRec['name'] ?? null) ? $candRec['name'] : '';
                if (
                    $this->jsonMentionsToken($recJsonStr, $candId)
                    || ($candName !== '' && $this->jsonMentionsToken($recJsonStr, $candName))
                    || ($archName !== '' && $candName !== '' && $this->selectorNameMentionsClass($candName, $archName))
                ) {
                    $selQueue[] = $candId;
                }
            }
        }

        // Resurrect missing variables referenced directly by `$tree` or by restored/live selectors.
        $allNeededVarTokens = array_keys($directRefs['variables']);
        $restoredJson = wp_json_encode($store['selectors']);
        $restoredJsonStr = is_string($restoredJson) ? $restoredJson : '';
        foreach ($archVarById as $candId => $candItem) {
            $candRec = $candItem['record'];
            $candName = is_string($candRec['cssVariableName'] ?? null) ? $candRec['cssVariableName'] : '';
            if ($this->textReferencesVariable($restoredJsonStr, $candId, $candName)) {
                $allNeededVarTokens[] = $candId;
            }
        }

        $varQueue = array_values(array_unique($allNeededVarTokens));
        $seenVarArchIds = [];
        $vqHead = 0;
        while ($vqHead < count($varQueue)) {
            $tok = $varQueue[$vqHead++];
            $item = $archVarById[$tok] ?? ($archVarByName[$tok] ?? null);
            if ($item === null) {
                continue;
            }
            $rec = $item['record'];
            $archId = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $archName = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            if ($archId === '' || isset($seenVarArchIds[$archId])) {
                continue;
            }
            $seenVarArchIds[$archId] = true;

            if (isset($liveVarById[$archId])) {
                continue;
            }

            if ($archName !== '' && isset($liveVarByName[$archName])) {
                $liveId = (string) ($liveVarByName[$archName]['id'] ?? '');
                if ($liveId !== '' && $liveId !== $archId) {
                    $varIdRemap[$archId] = $liveId;
                }
            } else {
                $store['variables'][] = $rec;
                $liveVarById[$archId] = $rec;
                if ($archName !== '') {
                    $liveVarByName[$archName] = $rec;
                }
                $col = is_string($rec['collection'] ?? null) ? $rec['collection'] : '';
                if ($col !== '' && !in_array($col, $store['variableCollections'], true)) {
                    $store['variableCollections'][] = $col;
                }
                $key = $archName !== '' ? $archName : $archId;
                $regEntry = $item['registryEntry'];
                $regEntry['id'] = $archId;
                $regEntry['name'] = $key;
                if (empty($regEntry['hash'])) {
                    $regEntry['hash'] = ImportJournal::hashValue($rec);
                }
                $restoredVarEntriesOut[$key] = $regEntry;
                $storeMutated = true;
            }

            // Transitive variable references.
            $vJson = wp_json_encode($rec);
            $vJsonStr = is_string($vJson) ? $vJson : '';
            foreach ($archVarById as $candId => $candItem) {
                if (isset($seenVarArchIds[$candId])) {
                    continue;
                }
                $candRec = $candItem['record'];
                $candName = is_string($candRec['cssVariableName'] ?? null) ? $candRec['cssVariableName'] : '';
                if ($this->textReferencesVariable($vJsonStr, $candId, $candName)) {
                    $varQueue[] = $candId;
                }
            }
        }

        if ($selIdRemap !== [] || $varIdRemap !== []) {
            $remapped = $this->remapIdsInTree($tree, $selIdRemap, $varIdRemap);
            if ($remapped) {
                $this->runManaged(function () use ($tree, $postId): void {
                    $this->runtime->saveTree($tree, $postId);
                });
            }
        }

        return $storeMutated;
    }

    /**
     * Extract all selector and variable keys referenced directly or transitively by `$tree`
     * against Oxygen's live design store.
     *
     * @param array<string, mixed> $tree
     * @param array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * } $store
     * @return array{
     *     selectors: array<string, array{id: string, name: string}>,
     *     variables: array<string, array{id: string, name: string}>
     * }
     */
    public function extractPostTokensFromTree(array $tree, array $store): array
    {
        $direct = $this->extractDirectTreeTokens($tree);
        $cssCodeBlob = $direct['cssCode'];

        $activeSelIndices = [];
        $selQueue = [];

        foreach ($store['selectors'] as $idx => $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['name'] ?? null) ? $rec['name'] : '';

            $matched = ($id !== '' && isset($direct['selectors'][$id]))
                || ($name !== '' && isset($direct['selectors'][$name]))
                || ($name !== '' && $cssCodeBlob !== '' && $this->cssReferencesSelector($cssCodeBlob, $name));

            if (!$matched && $name !== '') {
                if (str_starts_with($name, '@keyframes ')) {
                    $kf = trim(substr($name, strlen('@keyframes ')));
                    if ($kf !== '' && (isset($direct['selectors'][$kf]) || ($cssCodeBlob !== '' && $this->cssReferencesSelector($cssCodeBlob, $name)))) {
                        $matched = true;
                    }
                } else {
                    foreach ($this->extractClassTokensFromSelectorName($name) as $clsTok) {
                        if (isset($direct['selectors'][$clsTok])) {
                            $matched = true;
                            break;
                        }
                    }
                }
            }

            if ($matched) {
                $activeSelIndices[$idx] = true;
                $selQueue[] = $idx;
            }
        }

        // Transitive expansion across selectors (e.g., active class -> @keyframes, child class, or compound selector).
        $qHead = 0;
        while ($qHead < count($selQueue)) {
            $activeIdx = $selQueue[$qHead++];
            $activeRec = $store['selectors'][$activeIdx];
            $activeName = is_string($activeRec['name'] ?? null) ? $activeRec['name'] : '';
            $activeJson = wp_json_encode($activeRec);
            $activeJsonStr = is_string($activeJson) ? $activeJson : '';

            foreach ($store['selectors'] as $candIdx => $candRec) {
                if (isset($activeSelIndices[$candIdx])) {
                    continue;
                }
                $candId = is_string($candRec['id'] ?? null) ? $candRec['id'] : '';
                $candName = is_string($candRec['name'] ?? null) ? $candRec['name'] : '';

                $dep = ($candId !== '' && $this->jsonMentionsToken($activeJsonStr, $candId))
                    || ($candName !== '' && $this->jsonMentionsToken($activeJsonStr, $candName))
                    || ($activeName !== '' && $candName !== '' && $this->selectorNameMentionsClass($candName, $activeName));

                if ($dep) {
                    $activeSelIndices[$candIdx] = true;
                    $selQueue[] = $candIdx;
                }
            }
        }

        $activeSelectors = [];
        $activeSelRecords = [];
        foreach (array_keys($activeSelIndices) as $idx) {
            $rec = $store['selectors'][$idx];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['name'] ?? null) ? $rec['name'] : '';
            $key = $name !== '' ? $name : $id;
            if ($key !== '') {
                $activeSelectors[$key] = ['id' => $id, 'name' => $key];
                $activeSelRecords[] = $rec;
            }
        }

        $activeSelJson = wp_json_encode($activeSelRecords);
        $varSearchBlob = $cssCodeBlob . "\n" . (is_string($activeSelJson) ? $activeSelJson : '');

        $activeVarIndices = [];
        $varQueue = [];
        foreach ($store['variables'] as $idx => $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            $matched = ($id !== '' && isset($direct['variables'][$id]))
                || ($name !== '' && isset($direct['variables'][$name]))
                || $this->textReferencesVariable($varSearchBlob, $id, $name);
            if ($matched) {
                $activeVarIndices[$idx] = true;
                $varQueue[] = $idx;
            }
        }

        $vqHead = 0;
        while ($vqHead < count($varQueue)) {
            $activeIdx = $varQueue[$vqHead++];
            $vJson = wp_json_encode($store['variables'][$activeIdx]);
            $vJsonStr = is_string($vJson) ? $vJson : '';
            foreach ($store['variables'] as $candIdx => $candRec) {
                if (isset($activeVarIndices[$candIdx])) {
                    continue;
                }
                $candId = is_string($candRec['id'] ?? null) ? $candRec['id'] : '';
                $candName = is_string($candRec['cssVariableName'] ?? null) ? $candRec['cssVariableName'] : '';
                if ($this->textReferencesVariable($vJsonStr, $candId, $candName)) {
                    $activeVarIndices[$candIdx] = true;
                    $varQueue[] = $candIdx;
                }
            }
        }

        $activeVariables = [];
        foreach (array_keys($activeVarIndices) as $idx) {
            $rec = $store['variables'][$idx];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            $key = $name !== '' ? $name : $id;
            if ($key !== '') {
                $activeVariables[$key] = ['id' => $id, 'name' => $key];
            }
        }

        return [
            'selectors' => $activeSelectors,
            'variables' => $activeVariables,
        ];
    }

    /**
     * @param array<string, mixed> $tree
     * @return array{selectors: array<string, true>, variables: array<string, true>, cssCode: string}
     */
    private function extractDirectTreeTokens(array $tree): array
    {
        $refs = ['selectors' => [], 'variables' => [], 'cssCode' => ''];
        if (is_array($tree['root'] ?? null)) {
            $this->walkTreeForDirectTokens($tree['root'], $refs);
        }
        return $refs;
    }

    /**
     * @param array<string, mixed>                                                        $node
     * @param array{selectors: array<string, true>, variables: array<string, true>, cssCode: string} $refs
     */
    private function walkTreeForDirectTokens(array $node, array &$refs): void
    {
        $props = $node['data']['properties'] ?? null;
        if (is_array($props)) {
            $metaClasses = $props['meta']['classes'] ?? null;
            if (is_array($metaClasses)) {
                foreach ($metaClasses as $cls) {
                    if (is_string($cls) && $cls !== '') {
                        $refs['selectors'][$cls] = true;
                    }
                }
            }

            $cssCode = $props['content']['content']['css_code'] ?? null;
            if (is_string($cssCode) && $cssCode !== '') {
                $refs['cssCode'] .= "\n" . $cssCode;
            }

            $json = wp_json_encode($props);
            if (is_string($json)) {
                if (preg_match_all('/\{var-([^}]+)\}/', $json, $varMatches)) {
                    foreach ($varMatches[1] as $varId) {
                        $refs['variables'][$varId] = true;
                    }
                }
                if (preg_match_all('/var\(\s*--([A-Za-z0-9_-]+)/', $json, $cssVarMatches)) {
                    foreach ($cssVarMatches[1] as $varName) {
                        $refs['variables'][$varName] = true;
                    }
                }
            }
        }

        foreach (is_array($node['children'] ?? null) ? $node['children'] : [] as $child) {
            if (is_array($child)) {
                $this->walkTreeForDirectTokens($child, $refs);
            }
        }
    }

    /**
     * @param list<array<string, mixed>>          $allSelectors
     * @param array<string, array<string, mixed>> $dropCandidates
     * @return array<string, true>
     */
    private function findSelectorsProtectedBySurvivingSelectors(array $allSelectors, array $dropCandidates): array
    {
        $surviving = [];
        $candidates = [];
        foreach ($allSelectors as $idx => $rec) {
            $name = is_string($rec['name'] ?? null) ? $rec['name'] : '';
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $key = $name !== '' ? $name : $id;
            if ($key !== '' && isset($dropCandidates[$key])) {
                $candidates[$key] = $rec;
            } else {
                $surviving[] = $rec;
            }
        }

        if ($surviving === [] || $candidates === []) {
            return [];
        }

        $protected = [];
        $queue = $surviving;
        $qHead = 0;
        while ($qHead < count($queue)) {
            $active = $queue[$qHead++];
            $activeName = is_string($active['name'] ?? null) ? $active['name'] : '';
            $activeJson = wp_json_encode($active);
            $activeJsonStr = is_string($activeJson) ? $activeJson : '';

            foreach ($candidates as $candKey => $candRec) {
                if (isset($protected[$candKey])) {
                    continue;
                }
                $candId = is_string($candRec['id'] ?? null) ? $candRec['id'] : '';
                $candName = is_string($candRec['name'] ?? null) ? $candRec['name'] : '';
                $dep = ($candId !== '' && $this->jsonMentionsToken($activeJsonStr, $candId))
                    || ($candName !== '' && $this->jsonMentionsToken($activeJsonStr, $candName))
                    || ($activeName !== '' && $candName !== '' && $this->selectorNameMentionsClass($candName, $activeName));
                if ($dep) {
                    $protected[$candKey] = true;
                    $queue[] = $candRec;
                }
            }
        }

        return $protected;
    }

    /**
     * @param list<array<string, mixed>>          $survivingSelectors
     * @param list<array<string, mixed>>          $allVariables
     * @param array<string, array<string, mixed>> $dropCandidates
     * @return array<string, true>
     */
    private function findVariablesProtectedBySurvivingStore(
        array $survivingSelectors,
        array $allVariables,
        array $dropCandidates
    ): array {
        $survivingVars = [];
        $candidates = [];
        foreach ($allVariables as $rec) {
            $name = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $key = $name !== '' ? $name : $id;
            if ($key !== '' && isset($dropCandidates[$key])) {
                $candidates[$key] = $rec;
            } else {
                $survivingVars[] = $rec;
            }
        }

        if ($candidates === []) {
            return [];
        }

        $selJson = wp_json_encode($survivingSelectors);
        $selJsonStr = is_string($selJson) ? $selJson : '';

        $protected = [];
        $queue = $survivingVars;

        foreach ($candidates as $candKey => $candRec) {
            $candId = is_string($candRec['id'] ?? null) ? $candRec['id'] : '';
            $candName = is_string($candRec['cssVariableName'] ?? null) ? $candRec['cssVariableName'] : '';
            if ($this->textReferencesVariable($selJsonStr, $candId, $candName)) {
                $protected[$candKey] = true;
                $queue[] = $candRec;
            }
        }

        $qHead = 0;
        while ($qHead < count($queue)) {
            $active = $queue[$qHead++];
            $vJson = wp_json_encode($active);
            $vJsonStr = is_string($vJson) ? $vJson : '';
            foreach ($candidates as $candKey => $candRec) {
                if (isset($protected[$candKey])) {
                    continue;
                }
                $candId = is_string($candRec['id'] ?? null) ? $candRec['id'] : '';
                $candName = is_string($candRec['cssVariableName'] ?? null) ? $candRec['cssVariableName'] : '';
                if ($this->textReferencesVariable($vJsonStr, $candId, $candName)) {
                    $protected[$candKey] = true;
                    $queue[] = $candRec;
                }
            }
        }

        return $protected;
    }

    /**
     * Identify unmodified plugin-owned record IDs among `$records` in O(count($records)) shard reads.
     *
     * @param list<array<string, mixed>> $records
     * @return array<string, true>
     */
    private function findUnmodifiedPluginIds(string $kind, array $records, string $nameField): array
    {
        $keys = [];
        foreach ($records as $rec) {
            $name = is_string($rec[$nameField] ?? null) ? $rec[$nameField] : '';
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $key = $name !== '' ? $name : $id;
            if ($key !== '') {
                $keys[] = $key;
            }
        }
        if ($keys === []) {
            return [];
        }

        $entries = $this->store->getEntries($kind, $keys);
        $unmodifiedIds = [];
        foreach ($records as $rec) {
            $name = is_string($rec[$nameField] ?? null) ? $rec[$nameField] : '';
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $key = $name !== '' ? $name : $id;
            if ($id === '' || $key === '' || !isset($entries[$key])) {
                continue;
            }
            $entry = $entries[$key];
            if (($entry['id'] ?? '') !== $id) {
                continue;
            }
            if (!PlacementTransitionPlanner::isHumanProtected($rec, $entry)) {
                $unmodifiedIds[$id] = true;
            }
        }

        return $unmodifiedIds;
    }

    /**
     * @param array<string, mixed>  $tree
     * @param array<string, string> $selIdRemap
     * @param array<string, string> $varIdRemap
     */
    private function remapIdsInTree(array &$tree, array $selIdRemap, array $varIdRemap): bool
    {
        if (!is_array($tree['root'] ?? null)) {
            return false;
        }
        $changed = false;
        $this->remapIdsInNode($tree['root'], $selIdRemap, $varIdRemap, $changed);
        return $changed;
    }

    /**
     * @param array<string, mixed>  $node
     * @param array<string, string> $selIdRemap
     * @param array<string, string> $varIdRemap
     */
    private function remapIdsInNode(array &$node, array $selIdRemap, array $varIdRemap, bool &$changed): void
    {
        if (isset($node['data']['properties']['meta']['classes']) && is_array($node['data']['properties']['meta']['classes'])) {
            foreach ($node['data']['properties']['meta']['classes'] as $i => $cls) {
                if (is_string($cls) && isset($selIdRemap[$cls])) {
                    $node['data']['properties']['meta']['classes'][$i] = $selIdRemap[$cls];
                    $changed = true;
                }
            }
        }

        if ($varIdRemap !== [] && isset($node['data']['properties']) && is_array($node['data']['properties'])) {
            $this->remapVarPlaceholdersRecursive($node['data']['properties'], $varIdRemap, $changed);
        }

        if (isset($node['children']) && is_array($node['children'])) {
            foreach ($node['children'] as &$child) {
                if (is_array($child)) {
                    $this->remapIdsInNode($child, $selIdRemap, $varIdRemap, $changed);
                }
            }
            unset($child);
        }
    }

    /**
     * @param array<mixed>          $arr
     * @param array<string, string> $varIdRemap
     */
    private function remapVarPlaceholdersRecursive(array &$arr, array $varIdRemap, bool &$changed): void
    {
        foreach ($arr as $k => &$v) {
            if (is_array($v)) {
                $this->remapVarPlaceholdersRecursive($v, $varIdRemap, $changed);
            } elseif (is_string($v) && str_contains($v, '{var-')) {
                $next = $v;
                foreach ($varIdRemap as $oldId => $newId) {
                    $next = str_replace('{var-' . $oldId . '}', '{var-' . $newId . '}', $next);
                }
                if ($next !== $v) {
                    $v = $next;
                    $changed = true;
                }
            }
        }
        unset($v);
    }

    /**
     * @param array<string, array{record: array<string, mixed>, registryEntry: mixed}> $removedSelRecords
     * @param array<string, array{record: array<string, mixed>, registryEntry: mixed}> $removedVarRecords
     */
    private function appendRevisionArchive(int $postId, array $removedSelRecords, array $removedVarRecords): void
    {
        if ($postId < 1 || !function_exists('update_post_meta')) {
            return;
        }
        $archive = $this->readRevisionArchive($postId);
        $selById = [];
        foreach ($archive['selectors'] as $item) {
            $id = is_string($item['record']['id'] ?? null) ? $item['record']['id'] : '';
            if ($id !== '') {
                $selById[$id] = $item;
            }
        }
        foreach ($removedSelRecords as $item) {
            $id = is_string($item['record']['id'] ?? null) ? $item['record']['id'] : '';
            if ($id !== '') {
                $selById[$id] = [
                    'record' => $item['record'],
                    'registryEntry' => is_array($item['registryEntry'] ?? null) ? $item['registryEntry'] : [],
                ];
            }
        }

        $varById = [];
        foreach ($archive['variables'] as $item) {
            $id = is_string($item['record']['id'] ?? null) ? $item['record']['id'] : '';
            if ($id !== '') {
                $varById[$id] = $item;
            }
        }
        foreach ($removedVarRecords as $item) {
            $id = is_string($item['record']['id'] ?? null) ? $item['record']['id'] : '';
            if ($id !== '') {
                $varById[$id] = [
                    'record' => $item['record'],
                    'registryEntry' => is_array($item['registryEntry'] ?? null) ? $item['registryEntry'] : [],
                ];
            }
        }

        $payload = [
            'version' => self::META_SCHEMA_VERSION,
            'selectors' => array_values($selById),
            'variables' => array_values($varById),
            'selectorCollections' => $archive['selectorCollections'],
            'variableCollections' => $archive['variableCollections'],
        ];
        $encoded = wp_json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (is_string($encoded)) {
            update_post_meta($postId, self::REVISION_ARCHIVE_META_KEY, wp_slash($encoded));
        }
    }

    /**
     * Stash zero-active-ref records onto every trashed post that still needs them so any
     * trashed post can untrash losslessly even if sibling trashed posts are permanently deleted.
     *
     * @param array<string, array{record: array<string, mixed>, registryEntry: mixed, trashedPosts: list<int>}> $stashedSelRecords
     * @param array<string, array{record: array<string, mixed>, registryEntry: mixed, trashedPosts: list<int>}> $stashedVarRecords
     */
    private function writeTrashStashesForPosts(array $stashedSelRecords, array $stashedVarRecords): void
    {
        if (!function_exists('update_post_meta')) {
            return;
        }

        $byPost = [];
        foreach ($stashedSelRecords as $item) {
            foreach ($item['trashedPosts'] as $pid) {
                $byPost[$pid]['selectors'][] = [
                    'record' => $item['record'],
                    'registryEntry' => is_array($item['registryEntry'] ?? null) ? $item['registryEntry'] : [],
                ];
            }
        }
        foreach ($stashedVarRecords as $item) {
            foreach ($item['trashedPosts'] as $pid) {
                $byPost[$pid]['variables'][] = [
                    'record' => $item['record'],
                    'registryEntry' => is_array($item['registryEntry'] ?? null) ? $item['registryEntry'] : [],
                ];
            }
        }

        foreach ($byPost as $pid => $additions) {
            $existing = $this->readTrashStash($pid);
            $selById = [];
            foreach ($existing['selectors'] as $s) {
                $id = is_string($s['record']['id'] ?? null) ? $s['record']['id'] : '';
                if ($id !== '') {
                    $selById[$id] = $s;
                }
            }
            foreach ($additions['selectors'] ?? [] as $s) {
                $id = is_string($s['record']['id'] ?? null) ? $s['record']['id'] : '';
                if ($id !== '') {
                    $selById[$id] = $s;
                }
            }

            $varById = [];
            foreach ($existing['variables'] as $v) {
                $id = is_string($v['record']['id'] ?? null) ? $v['record']['id'] : '';
                if ($id !== '') {
                    $varById[$id] = $v;
                }
            }
            foreach ($additions['variables'] ?? [] as $v) {
                $id = is_string($v['record']['id'] ?? null) ? $v['record']['id'] : '';
                if ($id !== '') {
                    $varById[$id] = $v;
                }
            }

            $payload = [
                'version' => self::META_SCHEMA_VERSION,
                'selectors' => array_values($selById),
                'variables' => array_values($varById),
                'selectorCollections' => $existing['selectorCollections'],
                'variableCollections' => $existing['variableCollections'],
            ];
            $encoded = wp_json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            if (is_string($encoded)) {
                update_post_meta($pid, self::TRASH_STASH_META_KEY, wp_slash($encoded));
            }
        }
    }

    /**
     * When a post is manually edited or revision-restored outside ImportService, keep its
     * existing completed journal's `usedSelectors`/`usedVariables` aligned with what the post
     * actually references so stale journal entries never block future GC.
     *
     * @param array<string, array{id: string, name: string}> $activeSelMap
     * @param array<string, array{id: string, name: string}> $activeVarMap
     */
    private function pruneDroppedTokensFromPostJournal(int $postId, array $activeSelMap, array $activeVarMap): void
    {
        $journalRec = $this->journal->read($postId);
        if (!is_array($journalRec) || ($journalRec['status'] ?? '') !== ImportJournal::STATUS_COMPLETED) {
            return;
        }

        $activeSelIds = [];
        foreach ($activeSelMap as $k => $ref) {
            if ($ref['id'] !== '') {
                $activeSelIds[$ref['id']] = true;
            }
            if ($k !== '') {
                $activeSelIds[$k] = true;
            }
        }
        $activeVarIds = [];
        foreach ($activeVarMap as $k => $ref) {
            if ($ref['id'] !== '') {
                $activeVarIds[$ref['id']] = true;
            }
            if ($k !== '') {
                $activeVarIds[$k] = true;
            }
        }

        $filterList = static function (mixed $items, array $activeSet): array {
            if (!is_array($items)) {
                return [];
            }
            $out = [];
            foreach ($items as $item) {
                if (!is_array($item)) {
                    continue;
                }
                $id = is_string($item['id'] ?? null) ? $item['id'] : '';
                $name = is_string($item['name'] ?? null) ? $item['name'] : '';
                if (($id !== '' && isset($activeSet[$id])) || ($name !== '' && isset($activeSet[$name]))) {
                    $out[] = $item;
                }
            }
            return $out;
        };

        $nextUsedSel = $filterList($journalRec['usedSelectors'] ?? [], $activeSelIds);
        $nextUsedVar = $filterList($journalRec['usedVariables'] ?? [], $activeVarIds);
        if ($nextUsedSel !== ($journalRec['usedSelectors'] ?? []) || $nextUsedVar !== ($journalRec['usedVariables'] ?? [])) {
            $journalRec['usedSelectors'] = $nextUsedSel;
            $journalRec['usedVariables'] = $nextUsedVar;
            try {
                $this->journal->saveCompleted($postId, $journalRec);
            } catch (Throwable) {
                // Best-effort alignment; StyleRegistryStore remains authoritative.
            }
        }
    }

    /**
     * @param list<array{id: string, name: string}> $selectors
     * @param list<array{id: string, name: string}> $variables
     */
    private function writePostStyleRefs(int $postId, array $selectors, array $variables): void
    {
        if ($postId < 1) {
            return;
        }
        if ($selectors === [] && $variables === []) {
            if (function_exists('delete_post_meta')) {
                delete_post_meta($postId, self::POST_REFS_META_KEY);
            }
            return;
        }
        if (!function_exists('update_post_meta')) {
            return;
        }
        $encoded = wp_json_encode([
            'version' => self::META_SCHEMA_VERSION,
            'selectors' => $this->normalizeRefList($selectors),
            'variables' => $this->normalizeRefList($variables),
        ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (is_string($encoded)) {
            update_post_meta($postId, self::POST_REFS_META_KEY, wp_slash($encoded));
        }
    }

    private function deletePostLifecycleMeta(int $postId): void
    {
        if ($postId < 1 || !function_exists('delete_post_meta')) {
            return;
        }
        delete_post_meta($postId, self::POST_REFS_META_KEY);
        delete_post_meta($postId, self::TRASH_STASH_META_KEY);
        delete_post_meta($postId, self::REVISION_ARCHIVE_META_KEY);
    }

    /**
     * @return array{
     *     selectors: list<array{record: array<string, mixed>, registryEntry: array<string, mixed>}>,
     *     variables: list<array{record: array<string, mixed>, registryEntry: array<string, mixed>}>,
     *     selectorCollections: list<string>,
     *     variableCollections: list<string>
     * }
     */
    private function readStashLikeMeta(int $postId, string $metaKey): array
    {
        $empty = [
            'selectors' => [],
            'variables' => [],
            'selectorCollections' => [],
            'variableCollections' => [],
        ];
        if ($postId < 1 || !function_exists('get_post_meta')) {
            return $empty;
        }
        $raw = get_post_meta($postId, $metaKey, true);
        $decoded = $this->decodeJsonMeta($raw);
        if ($decoded === null) {
            return $empty;
        }

        $normalizeItems = static function (mixed $items): array {
            if (!is_array($items)) {
                return [];
            }
            $out = [];
            foreach ($items as $item) {
                if (is_array($item) && is_array($item['record'] ?? null)) {
                    $out[] = [
                        'record' => $item['record'],
                        'registryEntry' => is_array($item['registryEntry'] ?? null) ? $item['registryEntry'] : [],
                    ];
                }
            }
            return $out;
        };

        return [
            'selectors' => $normalizeItems($decoded['selectors'] ?? []),
            'variables' => $normalizeItems($decoded['variables'] ?? []),
            'selectorCollections' => array_values(array_filter(
                is_array($decoded['selectorCollections'] ?? null) ? $decoded['selectorCollections'] : [],
                static fn (mixed $c): bool => is_string($c) && $c !== ''
            )),
            'variableCollections' => array_values(array_filter(
                is_array($decoded['variableCollections'] ?? null) ? $decoded['variableCollections'] : [],
                static fn (mixed $c): bool => is_string($c) && $c !== ''
            )),
        ];
    }

    /**
     * Decode a JSON post-meta value safely whether already decoded, raw JSON, or wp_slash()'d.
     *
     * @return array<string, mixed>|null
     */
    private function decodeJsonMeta(mixed $raw): ?array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (!is_string($raw) || trim($raw) === '') {
            return null;
        }
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            return $decoded;
        }
        $unslashed = json_decode(stripslashes($raw), true);
        return is_array($unslashed) ? $unslashed : null;
    }

    /**
     * @template T
     * @param callable(): T $callback
     * @return T
     */
    private function withLocks(callable $callback): mixed
    {
        return $this->runtime->withDesignLock(
            fn (): mixed => $this->store->withLifecycleLock($callback)
        );
    }

    /**
     * @param array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * } $store
     * @return array{
     *     0: array<string, array<string, mixed>>,
     *     1: array<string, array<string, mixed>>,
     *     2: array<string, array<string, mixed>>,
     *     3: array<string, array<string, mixed>>
     * }
     */
    private function indexDesignStore(array $store): array
    {
        $selById = [];
        $selByName = [];
        foreach ($store['selectors'] as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['name'] ?? null) ? $rec['name'] : '';
            if ($id !== '') {
                $selById[$id] = $rec;
            }
            if ($name !== '') {
                $selByName[$name] = $rec;
            } elseif ($id !== '') {
                $selByName[$id] = $rec;
            }
        }

        $varById = [];
        $varByName = [];
        foreach ($store['variables'] as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            if ($id !== '') {
                $varById[$id] = $rec;
            }
            if ($name !== '') {
                $varByName[$name] = $rec;
            } elseif ($id !== '') {
                $varByName[$id] = $rec;
            }
        }

        return [$selById, $selByName, $varById, $varByName];
    }

    /**
     * @param list<array{id: string, name: string}> $refs
     * @param array<string, array<string, mixed>>   $liveById
     * @return array<string, array{id: string, name: string}>
     */
    private function refsToKeyMap(array $refs, array $liveById, string $nameField): array
    {
        $map = [];
        foreach ($refs as $ref) {
            $key = $this->resolveTokenKey($ref, $liveById, $nameField);
            if ($key !== '') {
                $map[$key] = ['id' => $ref['id'], 'name' => $key];
            }
        }
        return $map;
    }

    /**
     * @param array<string, mixed>                $ref
     * @param array<string, array<string, mixed>> $liveById
     */
    private function resolveTokenKey(array $ref, array $liveById, string $nameField): string
    {
        $id = is_string($ref['id'] ?? null) ? $ref['id'] : '';
            if ($id !== '' && isset($liveById[$id])) {
                $liveName = $liveById[$id][$nameField] ?? null;
                if (is_string($liveName) && $liveName !== '') {
                    return $liveName;
                }
            }
        $name = is_string($ref['name'] ?? null) ? $ref['name'] : '';
        return $name !== '' ? $name : $id;
    }

    /**
     * @return list<array{id: string, name: string}>
     */
    private function normalizeRefList(mixed $items): array
    {
        if (!is_array($items)) {
            return [];
        }
        $out = [];
        $seen = [];
        foreach ($items as $item) {
            if (!is_array($item)) {
                continue;
            }
            $id = is_string($item['id'] ?? null) ? $item['id'] : '';
            $name = is_string($item['name'] ?? null) ? $item['name'] : '';
            if ($id === '' && $name === '') {
                continue;
            }
            $dedup = $id . "\0" . $name;
            if (isset($seen[$dedup])) {
                continue;
            }
            $seen[$dedup] = true;
            $out[] = ['id' => $id, 'name' => $name];
        }
        return $out;
    }

    /**
     * @return list<string>
     */
    private function extractClassTokensFromSelectorName(string $name): array
    {
        if ($name === '' || !str_contains($name, '.')) {
            return [];
        }
        if (preg_match_all('/\.([A-Za-z_-][A-Za-z0-9_-]*)/', $name, $matches)) {
            return array_values(array_unique($matches[1]));
        }
        return [];
    }

    private function selectorNameMentionsClass(string $compoundName, string $className): bool
    {
        if ($compoundName === '' || $className === '' || $compoundName === $className) {
            return false;
        }
        if (!str_contains($compoundName, '.' . $className)) {
            return false;
        }
        return preg_match('/\.' . preg_quote($className, '/') . '(?![A-Za-z0-9_-])/', $compoundName) === 1;
    }

    private function cssReferencesSelector(string $css, string $name): bool
    {
        if ($css === '' || $name === '') {
            return false;
        }
        if (str_starts_with($name, '@keyframes ')) {
            $kfName = trim(substr($name, strlen('@keyframes ')));
            if ($kfName === '') {
                return false;
            }
            return preg_match('/(?:@keyframes\s+|animation(?:-name)?\s*:[^;]*\b)' . preg_quote($kfName, '/') . '(?![A-Za-z0-9_-])/', $css) === 1;
        }
        if (preg_match('/^[A-Za-z_-][A-Za-z0-9_-]*$/', $name) === 1) {
            return preg_match('/(?:\.|@keyframes\s+)' . preg_quote($name, '/') . '(?![A-Za-z0-9_-])/', $css) === 1;
        }
        return str_contains($css, $name);
    }

    private function jsonMentionsToken(string $json, string $token): bool
    {
        if ($json === '' || $token === '') {
            return false;
        }
        $candidates = [$token];
        if (str_starts_with($token, '@keyframes ')) {
            $kf = trim(substr($token, strlen('@keyframes ')));
            if ($kf !== '') {
                $candidates[] = $kf;
            }
        }
        foreach ($candidates as $needle) {
            if (!str_contains($json, $needle)) {
                continue;
            }
            if (preg_match('/^[A-Za-z0-9_-]+$/', $needle) === 1) {
                if (preg_match('/(?<![A-Za-z0-9_-])' . preg_quote($needle, '/') . '(?![A-Za-z0-9_-])/', $json) === 1) {
                    return true;
                }
                continue;
            }
            return true;
        }
        return false;
    }

    private function textReferencesVariable(string $text, string $varId, string $varName): bool
    {
        if ($text === '') {
            return false;
        }
        if ($varId !== '' && (str_contains($text, '{var-' . $varId . '}') || str_contains($text, '"' . $varId . '"'))) {
            return true;
        }
        if ($varName !== '') {
            $cssVar = str_starts_with($varName, '--') ? $varName : '--' . $varName;
            if (str_contains($text, $cssVar) && preg_match('/' . preg_quote($cssVar, '/') . '(?![A-Za-z0-9_-])/', $text) === 1) {
                return true;
            }
        }
        return false;
    }

    private function isOxygenTreeMetaKey(string $metaKey): bool
    {
        return $metaKey === $this->oxygenTreeMetaKey() || $metaKey === '_oxygen_data' || $metaKey === '_breakdance_data';
    }

    private function oxygenTreeMetaKey(): string
    {
        if (function_exists('\Breakdance\BreakdanceOxygen\Strings\__bdox')) {
            $prefix = \Breakdance\BreakdanceOxygen\Strings\__bdox('_meta_prefix');
            if (is_string($prefix) && $prefix !== '') {
                return $prefix . 'data';
            }
        }
        return '_oxygen_data';
    }

    private function isRevisionPost(int $postId): bool
    {
        if (function_exists('wp_is_post_revision') && wp_is_post_revision($postId)) {
            return true;
        }
        if (function_exists('get_post')) {
            $post = get_post($postId);
            if (is_object($post) && ($post->post_type ?? '') === 'revision') {
                return true;
            }
        }
        return false;
    }

    private function isRevisionOrAutoDraft(int $postId): bool
    {
        if ($this->isRevisionPost($postId)) {
            return true;
        }
        if (function_exists('get_post')) {
            $post = get_post($postId);
            if (is_object($post) && ($post->post_status ?? '') === 'auto-draft') {
                return true;
            }
        }
        return false;
    }

    private function isPostTrashed(int $postId): bool
    {
        if (function_exists('get_post')) {
            $post = get_post($postId);
            if (is_object($post) && ($post->post_status ?? '') === 'trash') {
                return true;
            }
        }
        return false;
    }

    /**
     * @return array<string, mixed>
     */
    private function emptyReport(): array
    {
        return [
            'removedSelectors' => [],
            'removedVariables' => [],
            'stashedSelectors' => [],
            'stashedVariables' => [],
            'restoredSelectors' => [],
            'restoredVariables' => [],
            'protectedHumanSelectors' => [],
            'protectedHumanVariables' => [],
            'transitions' => ['selectors' => [], 'variables' => []],
        ];
    }
}
