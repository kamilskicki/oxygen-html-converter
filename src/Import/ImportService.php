<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use DOMDocument;
use DOMElement;
use DOMText;
use InvalidArgumentException;
use OxyHtmlConverter\Css\PageCssIndex;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use RuntimeException;
use Throwable;
use WP_Error;

/**
 * Orchestrates validated, sanitised, reversible HTML dialect imports through
 * Oxygen Builder 6.2+'s first-party html-to-page importer.
 *
 * Atomicity & revision notes:
 * - Design-store reads, vendor import, leftover CssCode attachment, diff capture,
 *   and selective rollback/undo execute inside Oxygen's re-entrant design lock
 *   (`breakdance_mcp_with_design_lock`).
 * - Tree persistence and global design-store persistence are separate WordPress
 *   writes (post meta vs options), so undo is targeted rather than DB-atomic.
 * - An import replacing a previous subtree with leftover CssCode can invoke
 *   Oxygen's `save_document` up to three times, creating corresponding revisions.
 */
final class ImportService
{
    public const DEFAULT_COLLECTION = 'Imported HTML';
    public const IMPORT_MARKER_ATTRIBUTE = 'data-ohc-import';
    public const IDEMPOTENCY_TRANSIENT_PREFIX = 'ohc_import_idem_';
    private const IDEMPOTENCY_TTL_SECONDS = 600;

    /** @var array<string, true> */
    private const WRAPPER_CONTAINER_TAGS = [
        'div' => true, 'section' => true, 'article' => true, 'main' => true,
        'header' => true, 'footer' => true, 'aside' => true, 'nav' => true,
    ];

    /** @var array<string, true> */
    private const BLOCK_OR_STANDALONE_TAGS = [
        'div' => true, 'section' => true, 'article' => true, 'main' => true,
        'header' => true, 'footer' => true, 'aside' => true, 'nav' => true,
        'p' => true, 'h1' => true, 'h2' => true, 'h3' => true, 'h4' => true,
        'h5' => true, 'h6' => true, 'ul' => true, 'ol' => true, 'dl' => true,
        'table' => true, 'form' => true, 'figure' => true, 'blockquote' => true,
        'pre' => true, 'hr' => true, 'img' => true, 'svg' => true, 'a' => true,
        'button' => true, 'iframe' => true, 'video' => true, 'audio' => true,
    ];

    private DialectSanitizer $sanitizer;
    private ImportJournal $journal;

    public function __construct(
        private readonly OxygenRuntimeInterface $runtime,
        ?DialectSanitizer $sanitizer = null,
        ?ImportJournal $journal = null,
    ) {
        $this->sanitizer = $sanitizer ?? new DialectSanitizer();
        $this->journal = $journal ?? new ImportJournal();
    }

    /**
     * Register WordPress lifecycle hooks (`before_delete_post` journal and style cleanup).
     */
    public static function registerHooks(): void
    {
        ImportJournal::registerHooks();
    }

    /**
     * Remove unreferenced, unmodified selectors and variables created by a batch of
     * confirmed-deleted posts in a single locked pass (one lock, one journal read,
     * one tree scan, one selector/variable save, one CSS regeneration).
     *
     * Never throws: on any error, busy design lock, or unsupported runtime, leaves
     * the design store untouched so manual unused-class cleanup can recover later.
     *
     * @param array<int, array<string, mixed>> $deletedDiffsByPostId Map of confirmed-deleted post ID => created-only diff.
     */
    public function cleanupDeletedPosts(array $deletedDiffsByPostId): void
    {
        if ($deletedDiffsByPostId === []) {
            return;
        }

        try {
            $combinedDiff = $this->mergeDeleteDiffs($deletedDiffsByPostId);
            if (!ImportJournal::hasCreatedDesignRecords($combinedDiff) || !$this->runtime->isSupported()) {
                return;
            }

            $excludePostIds = array_values(array_filter(array_map('intval', array_keys($deletedDiffsByPostId)), static fn (int $id): bool => $id > 0));

            $this->runtime->withDesignLock(function () use ($combinedDiff, $excludePostIds): void {
                $notices = [];
                /** @var list<string> $removedSelectorNames */
                $removedSelectorNames = [];
                /** @var list<string> $removedVariableNames */
                $removedVariableNames = [];
                $storeChanged = false;

                $this->revertDesignStoreDiff(
                    $combinedDiff,
                    $notices,
                    0,
                    null,
                    true,
                    $removedSelectorNames,
                    $removedVariableNames,
                    $storeChanged,
                    $excludePostIds
                );

                if ($removedSelectorNames !== []) {
                    $this->journal->removeSelectorsFromRegistry(array_values(array_unique($removedSelectorNames)));
                }
                if ($removedVariableNames !== []) {
                    $this->journal->removeVariablesFromRegistry(array_values(array_unique($removedVariableNames)));
                }
                if ($storeChanged) {
                    $this->pruneRegistriesAgainstStore($this->runtime->readDesignStore());
                    $this->runtime->regenerateCss(0);
                }
            });
        } catch (Throwable) {
            // Never throw during shutdown; selectors remain for manual unused-class cleanup.
        }
    }

    /**
     * @param array<int, array<string, mixed>> $deletedDiffsByPostId
     * @return array<string, list<mixed>>
     */
    private function mergeDeleteDiffs(array $deletedDiffsByPostId): array
    {
        $merged = [
            'createdSelectors' => [], 'overwrittenSelectors' => [], 'createdSelectorCollections' => [],
            'createdVariables' => [], 'overwrittenVariables' => [], 'createdVariableCollections' => [],
        ];

        foreach ($deletedDiffsByPostId as $diff) {
            foreach (['createdSelectors', 'createdVariables'] as $field) {
                foreach (is_array($diff[$field] ?? null) ? $diff[$field] : [] as $entry) {
                    if (is_array($entry) && is_string($entry['id'] ?? null) && $entry['id'] !== '' && isset($entry['hash'])) {
                        $merged[$field][$entry['id']] = $entry;
                    }
                }
            }
            foreach (['createdSelectorCollections', 'createdVariableCollections'] as $field) {
                foreach (is_array($diff[$field] ?? null) ? $diff[$field] : [] as $col) {
                    if (is_string($col) && $col !== '') {
                        $merged[$field][$col] = $col;
                    }
                }
            }
        }

        return array_map('array_values', $merged);
    }

    /**
     * Execute one import against an existing post or a newly created draft.
     *
     * @param array<string, mixed> $options allowIframes, collection, variablesCollection,
     *                                      parentId, position, allowedBreakpoints,
     *                                      replace (default false), force_replace (default false).
     */
    public function import(DialectPayload $payload, ImportTarget $target, array $options = []): ImportResult
    {
        $startNs = hrtime(true);

        $capabilityError = $this->checkImportCapabilities($target);
        if ($capabilityError !== null) {
            return ImportResult::failed($capabilityError['message'], $capabilityError['code'], $target->postId, [], [], $this->elapsedMs($startNs));
        }

        if (!$this->runtime->isSupported()) {
            $reason = $this->runtime->unsupportedReason() ?? __('Oxygen Builder 6.2 or newer is required for this importer.', 'oxygen-html-converter');
            return ImportResult::failed($reason, 'runtime_unsupported', $target->postId, [], [], $this->elapsedMs($startNs));
        }

        $allowedBreakpoints = isset($options['allowedBreakpoints']) && is_array($options['allowedBreakpoints'])
            ? $options['allowedBreakpoints']
            : $this->runtime->breakpointMaxWidths();

        $requiredPrefix = is_string($options['prefix'] ?? null) && trim($options['prefix']) !== ''
            ? trim($options['prefix'])
            : ($this->runtime->cssPrefix() ?? DialectSanitizer::DEFAULT_REQUIRED_PREFIX);

        try {
            $sanitized = $this->sanitizer->sanitize($payload, [
                'allowIframes' => !empty($options['allowIframes']),
                'allowedBreakpoints' => $allowedBreakpoints,
                'requiredPrefix' => $requiredPrefix,
            ]);
        } catch (InvalidArgumentException $e) {
            return ImportResult::failed($e->getMessage(), 'payload_rejected', $target->postId, [], [], $this->elapsedMs($startNs));
        }

        if (trim($sanitized->html) === '') {
            return ImportResult::failed(__('The sanitised HTML fragment is empty; nothing to import.', 'oxygen-html-converter'), 'empty_html', $target->postId, $sanitized->findings, [], $this->elapsedMs($startNs));
        }

        $importId = bin2hex(random_bytes(6));
        $markedHtml = $this->stampImportMarker($sanitized->html, $importId, $sanitized->leftoverCss !== '');

        try {
            return $this->runtime->withDesignLock(
                fn (): ImportResult => $this->executeImportLocked($target, $importId, $markedHtml, $sanitized, $options, $startNs)
            );
        } catch (Throwable $e) {
            return ImportResult::failed($e->getMessage(), 'design_lock_failed', $target->postId, $sanitized->findings, [], $this->elapsedMs($startNs));
        }
    }

    /**
     * Undo the last import on a post by removing ONLY its marked subtree (when
     * unchanged unless `force` is true) and selectively reverting created/overwritten
     * design-store records whose current content hashes still match.
     *
     * @param array<string, mixed> $options force (bool, default false).
     */
    public function undo(int $postId, array $options = []): ImportResult
    {
        $startNs = hrtime(true);

        if ($postId < 1) {
            return ImportResult::failed(__('Target post ID must be a positive integer.', 'oxygen-html-converter'), 'invalid_post_id', null, [], [], $this->elapsedMs($startNs));
        }

        if (
            !current_user_can($this->requiredCapability())
            || ($this->requiresUnfilteredHtml() && !current_user_can('unfiltered_html'))
            || !current_user_can('edit_post', $postId)
        ) {
            return ImportResult::failed(__('You do not have permission to undo an Oxygen import on this post.', 'oxygen-html-converter'), 'capability_denied', $postId, [], [], $this->elapsedMs($startNs));
        }

        if (function_exists('get_post') && !get_post($postId)) {
            return ImportResult::failed(
                sprintf(/* translators: %d: WordPress post ID. */ __('Post with ID %d was not found.', 'oxygen-html-converter'), $postId),
                'post_not_found',
                $postId,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }

        if (!$this->runtime->isSupported()) {
            $reason = $this->runtime->unsupportedReason() ?? __('Oxygen Builder 6.2 or newer is required for this importer.', 'oxygen-html-converter');
            return ImportResult::failed($reason, 'runtime_unsupported', $postId, [], [], $this->elapsedMs($startNs));
        }

        $record = $this->journal->read($postId);
        if ($record === null) {
            return ImportResult::failed(__('No import journal is recorded for this post.', 'oxygen-html-converter'), 'journal_empty', $postId, [], [], $this->elapsedMs($startNs));
        }

        $force = !empty($options['force']);

        try {
            return $this->runtime->withDesignLock(fn (): ImportResult => $this->executeUndoLocked($postId, $record, $force, $startNs));
        } catch (Throwable $e) {
            return ImportResult::failed(
                sprintf(/* translators: %s: error message during undo. */ __('Failed to undo import: %s', 'oxygen-html-converter'), $e->getMessage()),
                'undo_failed',
                $postId,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }
    }

    /**
     * Find plugin-created selectors and variables that still exist in Oxygen's design
     * store, are not used in any post's import journal, are not referenced in any
     * non-revision, non-auto-draft post's Oxygen tree (including trashed posts), and
     * are not referenced by any in-use selector or variable rules.
     *
     * Dangling registry entries pointing at records already deleted from Oxygen's store
     * are pruned harmlessly under the design lock.
     *
     * @return array<string, mixed>
     */
    public function findUnusedImportedSelectors(): array
    {
        $capabilityError = $this->checkCleanupCapabilities();
        if ($capabilityError !== null) {
            return [
                'success' => false,
                'items' => [],
                'count' => 0,
                'selectorCount' => 0,
                'variableCount' => 0,
                'editedCount' => 0,
                'prunedRegistryCount' => 0,
                'hasUndoSnapshot' => false,
                'error' => $capabilityError['message'],
                'errorCode' => $capabilityError['code'],
            ];
        }

        if (!$this->runtime->isSupported()) {
            $reason = $this->runtime->unsupportedReason() ?? __('Oxygen Builder 6.2 or newer is required for this importer.', 'oxygen-html-converter');
            return [
                'success' => false,
                'items' => [],
                'count' => 0,
                'selectorCount' => 0,
                'variableCount' => 0,
                'editedCount' => 0,
                'prunedRegistryCount' => 0,
                'hasUndoSnapshot' => false,
                'error' => $reason,
                'errorCode' => 'runtime_unsupported',
            ];
        }

        try {
            return $this->runtime->withDesignLock(function (): array {
                $analysis = $this->computeUnusedDesignTokensLocked(true);
                $items = $analysis['items'];
                $selectorCount = 0;
                $variableCount = 0;
                $editedCount = 0;
                foreach ($items as $item) {
                    if ($item['kind'] === 'variable') {
                        $variableCount++;
                    } else {
                        $selectorCount++;
                    }
                    if ($item['edited']) {
                        $editedCount++;
                    }
                }

                return [
                    'success' => true,
                    'dryRun' => true,
                    'items' => $items,
                    'count' => count($items),
                    'selectorCount' => $selectorCount,
                    'variableCount' => $variableCount,
                    'editedCount' => $editedCount,
                    'prunedRegistryCount' => $analysis['prunedRegistryCount'],
                    'hasUndoSnapshot' => $this->journal->readCleanupSnapshot() !== null,
                    'error' => null,
                    'errorCode' => null,
                ];
            });
        } catch (Throwable $e) {
            return [
                'success' => false,
                'items' => [],
                'count' => 0,
                'selectorCount' => 0,
                'variableCount' => 0,
                'editedCount' => 0,
                'prunedRegistryCount' => 0,
                'hasUndoSnapshot' => false,
                'error' => $e->getMessage(),
                'errorCode' => 'design_lock_failed',
            ];
        }
    }

    /**
     * Remove a caller-selected subset of unused plugin-created selectors/variables.
     *
     * Re-computes the live unused set inside Oxygen's design lock and removes ONLY the
     * intersection with `$ids`, so a stale preview can never delete a class that became
     * used. When `$options['dryRun']` is true, returns the exact preview without modifying
     * Oxygen's design store, registries, or cleanup snapshot. Otherwise stores a one-level
     * snapshot in `ohc_cleanup_snapshot` (non-autoloaded), drops removed entries from the
     * registries, and regenerates CSS once.
     *
     * @param list<mixed>          $ids
     * @param array<string, mixed> $options dryRun (bool, default false).
     * @return array<string, mixed>
     */
    public function removeUnusedImportedSelectors(array $ids, array $options = []): array
    {
        $dryRun = !empty($options['dryRun']);

        $capabilityError = $this->checkCleanupCapabilities();
        if ($capabilityError !== null) {
            return [
                'success' => false,
                'dryRun' => $dryRun,
                'removed' => [],
                'removedCount' => 0,
                'removedSelectors' => 0,
                'removedVariables' => 0,
                'skippedIds' => [],
                'skippedCount' => 0,
                'canRestore' => false,
                'notices' => [],
                'error' => $capabilityError['message'],
                'errorCode' => $capabilityError['code'],
            ];
        }

        if (!$this->runtime->isSupported()) {
            $reason = $this->runtime->unsupportedReason() ?? __('Oxygen Builder 6.2 or newer is required for this importer.', 'oxygen-html-converter');
            return [
                'success' => false,
                'dryRun' => $dryRun,
                'removed' => [],
                'removedCount' => 0,
                'removedSelectors' => 0,
                'removedVariables' => 0,
                'skippedIds' => [],
                'skippedCount' => 0,
                'canRestore' => false,
                'notices' => [],
                'error' => $reason,
                'errorCode' => 'runtime_unsupported',
            ];
        }

        $requestedIds = [];
        foreach ($ids as $rawId) {
            if (is_string($rawId)) {
                $trimmed = trim($rawId);
                if ($trimmed !== '') {
                    $requestedIds[] = $trimmed;
                }
            }
        }
        $requestedIds = array_values(array_unique($requestedIds));

        if ($requestedIds === []) {
            return [
                'success' => false,
                'dryRun' => $dryRun,
                'removed' => [],
                'removedCount' => 0,
                'removedSelectors' => 0,
                'removedVariables' => 0,
                'skippedIds' => [],
                'skippedCount' => 0,
                'canRestore' => $this->journal->readCleanupSnapshot() !== null,
                'notices' => [],
                'error' => __('Select at least one unused class or variable to remove.', 'oxygen-html-converter'),
                'errorCode' => 'empty_ids',
            ];
        }

        try {
            return $this->runtime->withDesignLock(function () use ($requestedIds, $dryRun): array {
                $analysis = $this->computeUnusedDesignTokensLocked(!$dryRun);
                $store = $analysis['store'];
                $unusedSelectorsById = $analysis['unusedSelectorsById'];
                $unusedVariablesById = $analysis['unusedVariablesById'];

                $removeSelIds = [];
                $removeVarIds = [];
                $skippedIds = [];
                $removedItems = [];
                $selSnapshots = [];
                $varSnapshots = [];
                $removedSelRegKeys = [];
                $removedVarRegKeys = [];

                foreach ($requestedIds as $reqId) {
                    if (isset($unusedSelectorsById[$reqId])) {
                        $entry = $unusedSelectorsById[$reqId];
                        $removeSelIds[$reqId] = true;
                        $removedItems[] = [
                            'id' => $reqId,
                            'name' => $entry['name'],
                            'kind' => 'selector',
                        ];
                        $selSnapshots[] = [
                            'index' => $entry['index'],
                            'record' => $entry['record'],
                            'registryKey' => $entry['registryKey'],
                            'registryEntry' => $entry['registryEntry'],
                        ];
                        if ($entry['registryKey'] !== '') {
                            $removedSelRegKeys[] = $entry['registryKey'];
                        }
                        if ($entry['name'] !== '' && $entry['name'] !== $entry['registryKey']) {
                            $removedSelRegKeys[] = $entry['name'];
                        }
                    } elseif (isset($unusedVariablesById[$reqId])) {
                        $entry = $unusedVariablesById[$reqId];
                        $removeVarIds[$reqId] = true;
                        $removedItems[] = [
                            'id' => $reqId,
                            'name' => $entry['name'],
                            'kind' => 'variable',
                        ];
                        $varSnapshots[] = [
                            'index' => $entry['index'],
                            'record' => $entry['record'],
                            'registryKey' => $entry['registryKey'],
                            'registryEntry' => $entry['registryEntry'],
                        ];
                        if ($entry['registryKey'] !== '') {
                            $removedVarRegKeys[] = $entry['registryKey'];
                        }
                        if ($entry['name'] !== '' && $entry['name'] !== $entry['registryKey']) {
                            $removedVarRegKeys[] = $entry['name'];
                        }
                    } else {
                        $skippedIds[] = $reqId;
                    }
                }

                $notices = [];
                if ($skippedIds !== []) {
                    $skippedCount = count($skippedIds);
                    $notices[] = sprintf(
                        /* translators: %d: number of skipped selector or variable IDs. */
                        _n(
                            '%d selected item is now in use or no longer removable and was skipped.',
                            '%d selected items are now in use or no longer removable and were skipped.',
                            $skippedCount,
                            'oxygen-html-converter'
                        ),
                        $skippedCount
                    );
                }

                if ($dryRun) {
                    return [
                        'success' => true,
                        'dryRun' => true,
                        'removed' => $removedItems,
                        'removedCount' => count($removedItems),
                        'removedSelectors' => count($removeSelIds),
                        'removedVariables' => count($removeVarIds),
                        'skippedIds' => $skippedIds,
                        'skippedCount' => count($skippedIds),
                        'canRestore' => $this->journal->readCleanupSnapshot() !== null,
                        'notices' => $notices,
                        'error' => null,
                        'errorCode' => null,
                    ];
                }

                if ($removeSelIds === [] && $removeVarIds === []) {
                    return [
                        'success' => true,
                        'dryRun' => false,
                        'removed' => [],
                        'removedCount' => 0,
                        'removedSelectors' => 0,
                        'removedVariables' => 0,
                        'skippedIds' => $skippedIds,
                        'skippedCount' => count($skippedIds),
                        'canRestore' => $this->journal->readCleanupSnapshot() !== null,
                        'notices' => $notices,
                        'error' => null,
                        'errorCode' => null,
                    ];
                }

                $nextSelectors = [];
                foreach ($store['selectors'] as $rec) {
                    $recId = is_string($rec['id'] ?? null) ? $rec['id'] : '';
                    if ($recId !== '' && isset($removeSelIds[$recId])) {
                        continue;
                    }
                    $nextSelectors[] = $rec;
                }

                $nextVariables = [];
                foreach ($store['variables'] as $rec) {
                    $recId = is_string($rec['id'] ?? null) ? $rec['id'] : '';
                    if ($recId !== '' && isset($removeVarIds[$recId])) {
                        continue;
                    }
                    $nextVariables[] = $rec;
                }

                $snapshot = [
                    'version' => 1,
                    'timestamp' => time(),
                    'userId' => function_exists('get_current_user_id') ? (int) get_current_user_id() : 0,
                    'selectors' => $selSnapshots,
                    'variables' => $varSnapshots,
                ];

                $savedSelectors = false;
                $savedVariables = false;
                try {
                    if ($removeSelIds !== []) {
                        $this->runtime->saveSelectors($nextSelectors, $store['selectorCollections']);
                        $savedSelectors = true;
                    }
                    if ($removeVarIds !== []) {
                        $this->runtime->saveVariables($nextVariables, $store['variableCollections']);
                        $savedVariables = true;
                    }

                    $this->journal->saveCleanupSnapshot($snapshot);

                    if ($removedSelRegKeys !== []) {
                        $this->journal->removeSelectorsFromRegistry(array_values(array_unique($removedSelRegKeys)));
                    }
                    if ($removedVarRegKeys !== []) {
                        $this->journal->removeVariablesFromRegistry(array_values(array_unique($removedVarRegKeys)));
                    }

                    $this->runtime->regenerateCss(0);
                    PageCssIndex::rebuildFromSelectors($removeSelIds !== [] ? $nextSelectors : $store['selectors']);
                } catch (Throwable $e) {
                    if ($savedSelectors) {
                        try {
                            $this->runtime->saveSelectors($store['selectors'], $store['selectorCollections']);
                        } catch (Throwable) {
                            // Best-effort rollback.
                        }
                    }
                    if ($savedVariables) {
                        try {
                            $this->runtime->saveVariables($store['variables'], $store['variableCollections']);
                        } catch (Throwable) {
                            // Best-effort rollback.
                        }
                    }
                    throw $e;
                }

                return [
                    'success' => true,
                    'dryRun' => false,
                    'removed' => $removedItems,
                    'removedCount' => count($removedItems),
                    'removedSelectors' => count($removeSelIds),
                    'removedVariables' => count($removeVarIds),
                    'skippedIds' => $skippedIds,
                    'skippedCount' => count($skippedIds),
                    'canRestore' => true,
                    'snapshotTimestamp' => $snapshot['timestamp'],
                    'notices' => $notices,
                    'error' => null,
                    'errorCode' => null,
                ];
            });
        } catch (Throwable $e) {
            return [
                'success' => false,
                'dryRun' => $dryRun,
                'removed' => [],
                'removedCount' => 0,
                'removedSelectors' => 0,
                'removedVariables' => 0,
                'skippedIds' => [],
                'skippedCount' => 0,
                'canRestore' => $this->journal->readCleanupSnapshot() !== null,
                'notices' => [],
                'error' => $e->getMessage(),
                'errorCode' => 'cleanup_failed',
            ];
        }
    }

    /**
     * Restore the selectors and variables removed by the most recent cleanup run
     * (`ohc_cleanup_snapshot`) byte-identically at their original indices, re-record
     * their registry entries, clear the snapshot, and regenerate CSS once.
     *
     * @return array<string, mixed>
     */
    public function restoreLastCleanup(): array
    {
        $capabilityError = $this->checkCleanupCapabilities();
        if ($capabilityError !== null) {
            return [
                'success' => false,
                'restored' => [],
                'restoredCount' => 0,
                'restoredSelectors' => 0,
                'restoredVariables' => 0,
                'skipped' => [],
                'notices' => [],
                'error' => $capabilityError['message'],
                'errorCode' => $capabilityError['code'],
            ];
        }

        if (!$this->runtime->isSupported()) {
            $reason = $this->runtime->unsupportedReason() ?? __('Oxygen Builder 6.2 or newer is required for this importer.', 'oxygen-html-converter');
            return [
                'success' => false,
                'restored' => [],
                'restoredCount' => 0,
                'restoredSelectors' => 0,
                'restoredVariables' => 0,
                'skipped' => [],
                'notices' => [],
                'error' => $reason,
                'errorCode' => 'runtime_unsupported',
            ];
        }

        try {
            return $this->runtime->withDesignLock(function (): array {
                $snapshot = $this->journal->readCleanupSnapshot();
                $selSnapshots = is_array($snapshot['selectors'] ?? null) ? $snapshot['selectors'] : [];
                $varSnapshots = is_array($snapshot['variables'] ?? null) ? $snapshot['variables'] : [];

                if ($snapshot === null || ($selSnapshots === [] && $varSnapshots === [])) {
                    return [
                        'success' => false,
                        'restored' => [],
                        'restoredCount' => 0,
                        'restoredSelectors' => 0,
                        'restoredVariables' => 0,
                        'skipped' => [],
                        'notices' => [],
                        'error' => __('There is no cleanup snapshot available to restore.', 'oxygen-html-converter'),
                        'errorCode' => 'no_cleanup_snapshot',
                    ];
                }

                $liveStore = $this->runtime->readDesignStore();

                [$nextSelectors, $nextSelCols, $restoredSelEntries, $skippedSel] = $this->reinsertCleanupSnapshots(
                    $liveStore['selectors'],
                    $liveStore['selectorCollections'],
                    $selSnapshots,
                    'name'
                );

                [$nextVariables, $nextVarCols, $restoredVarEntries, $skippedVar] = $this->reinsertCleanupSnapshots(
                    $liveStore['variables'],
                    $liveStore['variableCollections'],
                    $varSnapshots,
                    'cssVariableName'
                );

                $savedSelectors = false;
                $savedVariables = false;
                try {
                    if ($restoredSelEntries !== []) {
                        $this->runtime->saveSelectors($nextSelectors, $nextSelCols);
                        $savedSelectors = true;
                    }
                    if ($restoredVarEntries !== []) {
                        $this->runtime->saveVariables($nextVariables, $nextVarCols);
                        $savedVariables = true;
                    }

                    $selRegRestore = [];
                    foreach ($restoredSelEntries as $entry) {
                        $regKey = $entry['registryKey'];
                        $regEntry = $entry['registryEntry'];
                        if ($regKey !== '' && is_array($regEntry) && is_string($regEntry['id'] ?? null) && is_string($regEntry['hash'] ?? null)) {
                            $row = [
                                'id' => $regEntry['id'],
                                'hash' => $regEntry['hash'],
                                'cssHash' => is_string($regEntry['cssHash'] ?? null) ? $regEntry['cssHash'] : '',
                            ];
                            if (isset($regEntry['createdByPostId']) && is_numeric($regEntry['createdByPostId']) && (int) $regEntry['createdByPostId'] > 0) {
                                $row['createdByPostId'] = (int) $regEntry['createdByPostId'];
                            }
                            $selRegRestore[$regKey] = $row;
                        }
                    }
                    if ($selRegRestore !== []) {
                        $this->journal->recordSelectorsInRegistry($selRegRestore);
                    }

                    $varRegRestore = [];
                    foreach ($restoredVarEntries as $entry) {
                        $regKey = $entry['registryKey'];
                        $regEntry = $entry['registryEntry'];
                        if ($regKey !== '' && is_array($regEntry) && is_string($regEntry['id'] ?? null) && is_string($regEntry['hash'] ?? null)) {
                            $row = [
                                'id' => $regEntry['id'],
                                'hash' => $regEntry['hash'],
                            ];
                            if (isset($regEntry['createdByPostId']) && is_numeric($regEntry['createdByPostId']) && (int) $regEntry['createdByPostId'] > 0) {
                                $row['createdByPostId'] = (int) $regEntry['createdByPostId'];
                            }
                            $varRegRestore[$regKey] = $row;
                        }
                    }
                    if ($varRegRestore !== []) {
                        $this->journal->recordVariablesInRegistry($varRegRestore);
                    }

                    $this->journal->deleteCleanupSnapshot();

                    if ($savedSelectors || $savedVariables) {
                        $this->runtime->regenerateCss(0);
                    }
                    if ($savedSelectors) {
                        PageCssIndex::rebuildFromSelectors($nextSelectors);
                    }
                } catch (Throwable $e) {
                    if ($savedSelectors) {
                        try {
                            $this->runtime->saveSelectors($liveStore['selectors'], $liveStore['selectorCollections']);
                        } catch (Throwable) {
                            // Best-effort rollback.
                        }
                    }
                    if ($savedVariables) {
                        try {
                            $this->runtime->saveVariables($liveStore['variables'], $liveStore['variableCollections']);
                        } catch (Throwable) {
                            // Best-effort rollback.
                        }
                    }
                    throw $e;
                }

                $restoredItems = [];
                foreach ($restoredSelEntries as $entry) {
                    $restoredItems[] = [
                        'id' => $entry['id'],
                        'name' => $entry['name'],
                        'kind' => 'selector',
                    ];
                }
                foreach ($restoredVarEntries as $entry) {
                    $restoredItems[] = [
                        'id' => $entry['id'],
                        'name' => $entry['name'],
                        'kind' => 'variable',
                    ];
                }

                $skipped = array_merge($skippedSel, $skippedVar);
                $notices = [];
                if ($skipped !== []) {
                    $notices[] = sprintf(
                        /* translators: %s: comma-separated list of already-present selector or variable names. */
                        __('Skipped restoring items that already exist in Oxygen: %s', 'oxygen-html-converter'),
                        implode(', ', $skipped)
                    );
                }

                return [
                    'success' => true,
                    'restored' => $restoredItems,
                    'restoredCount' => count($restoredItems),
                    'restoredSelectors' => count($restoredSelEntries),
                    'restoredVariables' => count($restoredVarEntries),
                    'skipped' => $skipped,
                    'notices' => $notices,
                    'error' => null,
                    'errorCode' => null,
                ];
            });
        } catch (Throwable $e) {
            return [
                'success' => false,
                'restored' => [],
                'restoredCount' => 0,
                'restoredSelectors' => 0,
                'restoredVariables' => 0,
                'skipped' => [],
                'notices' => [],
                'error' => $e->getMessage(),
                'errorCode' => 'restore_failed',
            ];
        }
    }

    /**
     * @param array<string, mixed> $options
     */
    private function executeImportLocked(
        ImportTarget $target,
        string $importId,
        string $markedHtml,
        SanitizerResult $sanitized,
        array $options,
        int $startNs
    ): ImportResult {
        $idempotencyTransientKey = $this->resolveIdempotencyTransientKey($options['idempotencyKey'] ?? null);
        if ($idempotencyTransientKey !== null) {
            $cached = $this->readCachedIdempotentResult($idempotencyTransientKey, $startNs);
            if ($cached !== null) {
                return $cached;
            }
        }

        $notices = [];
        $targetPostId = $target->isNewDraft() ? 0 : (int) $target->postId;
        $recoveredPending = $this->recoverPendingImports($targetPostId, $notices);

        $previousJournal = $targetPostId > 0 ? $this->journal->read($targetPostId) : null;
        $previousCompleted = is_array($previousJournal) && ($previousJournal['status'] ?? '') === ImportJournal::STATUS_COMPLETED
            ? $previousJournal
            : null;

        $beforeStore = $this->runtime->readDesignStore();
        $this->pruneRegistriesAgainstStore($beforeStore);
        $beforeRegistry = $this->journal->readSelectorRegistry();
        $beforeVarRegistry = $this->journal->readVariableRegistry();
        $allJournals = $this->journal->readAllCompleted();
        $incomingCssHashes = $this->extractSelectorCssHashes($sanitized->css);

        // M1 + H1 server defence in depth:
        // - Same plugin-created selector name + same creation CSS signature => reuse the
        //   site's current version untouched (even if user-edited) and report reused edits.
        // - Same name + different CSS signature not exclusively owned by this post => conflict.
        // - Non-plugin-created selector name => conflict.
        $selectorAnalysis = $this->analyzeExistingSelectors(
            $targetPostId,
            $beforeStore,
            $incomingCssHashes,
            $previousCompleted,
            $allJournals,
            $beforeRegistry
        );
        $conflicts = $selectorAnalysis['conflicts'];
        $reusedSelectorNames = $selectorAnalysis['reusedNames'];
        $reusedEditedSelectorNames = $selectorAnalysis['reusedEditedNames'];

        if ($conflicts !== []) {
            return ImportResult::failed(
                sprintf(
                    /* translators: %s: comma-separated list of conflicting selector names. */
                    __('Import aborted: selector(s) already exist in the site design store with different styles and are not owned by this post: %s', 'oxygen-html-converter'),
                    implode(', ', $conflicts)
                ),
                'selector_conflict',
                $target->postId,
                $sanitized->findings,
                [],
                $this->elapsedMs($startNs),
                false,
                $notices
            );
        }

        $createdDraft = false;
        if ($target->isNewDraft()) {
            $inserted = wp_insert_post([
                'post_type' => $target->postType,
                'post_status' => 'draft',
                'post_title' => $target->title !== '' ? $target->title : __('Imported Page', 'oxygen-html-converter'),
                'post_content' => '',
            ], true);

            if ($inserted instanceof WP_Error || (int) $inserted < 1) {
                $msg = $inserted instanceof WP_Error ? $this->wpErrorMessage($inserted, __('Failed to create draft post.', 'oxygen-html-converter')) : __('Failed to create draft post.', 'oxygen-html-converter');
                return ImportResult::failed($msg, 'draft_creation_failed', null, $sanitized->findings, [], $this->elapsedMs($startNs), false, $notices);
            }

            $postId = (int) $inserted;
            $createdDraft = true;
            if (!current_user_can('edit_post', $postId)) {
                wp_delete_post($postId, true);
                return ImportResult::failed(__('You do not have permission to edit the newly created draft post.', 'oxygen-html-converter'), 'capability_denied', null, $sanitized->findings, [], $this->elapsedMs($startNs), false, $notices);
            }
        } else {
            $postId = $targetPostId;
        }

        $treeBefore = $this->runtime->readTree($postId);
        $hadTreeBefore = $treeBefore !== null;

        /** @var array{node: array<string, mixed>, parentId: int, index: int}|null $replacedSubtreeInfo */
        $replacedSubtreeInfo = null;
        if (!empty($options['replace']) && $previousCompleted !== null && is_array($treeBefore) && is_array($treeBefore['root'] ?? null)) {
            $prevImportId = is_string($previousCompleted['importId'] ?? null) ? $previousCompleted['importId'] : '';
            $found = $prevImportId !== '' ? $this->findMarkedNode($treeBefore['root'], $prevImportId) : null;
            if ($found !== null) {
                $recordedHash = is_string($previousCompleted['subtreeHash'] ?? null) ? $previousCompleted['subtreeHash'] : null;
                if ($recordedHash !== null && ImportJournal::hashValue($found['node']) !== $recordedHash && empty($options['force_replace'])) {
                    return ImportResult::failed(
                        __('Previously imported content was edited since the last import. Pass force_replace to overwrite it.', 'oxygen-html-converter'),
                        'reimport_conflict',
                        $postId,
                        $sanitized->findings,
                        [],
                        $this->elapsedMs($startNs),
                        false,
                        $notices
                    );
                }
                $replacedSubtreeInfo = $found;
            }
        }

        try {
            $this->journal->savePending($postId, $importId, $createdDraft ? $postId : null, $hadTreeBefore, $previousCompleted);
        } catch (Throwable $e) {
            if ($createdDraft) {
                wp_delete_post($postId, true);
                $this->journal->delete($postId);
            }
            return ImportResult::failed(
                sprintf(/* translators: %s: error message. */ __('Failed to record pending import journal: %s', 'oxygen-html-converter'), $e->getMessage()),
                'journal_failed',
                $createdDraft ? null : $postId,
                $sanitized->findings,
                [],
                $this->elapsedMs($startNs),
                false,
                $notices
            );
        }

        $vendorWarnings = [];
        $removedPreviousSubtree = false;
        /** @var array{selectors: list<array{index: int, record: array<string, mixed>}>, selectorCollections: list<string>, variables: list<array{index: int, record: array<string, mixed>}>, variableCollections: list<string>} $prunedDuringReplace */
        $prunedDuringReplace = [
            'selectors' => [],
            'selectorCollections' => [],
            'variables' => [],
            'variableCollections' => [],
        ];
        /** @var array<int, array<string, mixed>> $transferredJournalBackups */
        $transferredJournalBackups = [];
        $failureCode = 'importer_failed';
        $legacyPageStylesSnapshot = null;
        $retiredLegacyPageStyles = false;
        if (!$createdDraft && function_exists('get_post_meta')) {
            $rawLegacyMeta = get_post_meta($postId, LegacyStyleEmitter::PAGE_META_KEY, true);
            if (is_string($rawLegacyMeta) && trim($rawLegacyMeta) !== '') {
                $legacyPageStylesSnapshot = $rawLegacyMeta;
            } elseif (
                !empty($options['replace'])
                && is_array($previousCompleted)
                && is_string($previousCompleted['legacyPageStylesSnapshot'] ?? null)
                && $previousCompleted['legacyPageStylesSnapshot'] !== ''
            ) {
                $legacyPageStylesSnapshot = $previousCompleted['legacyPageStylesSnapshot'];
            }
        }

        try {
            $removedPreviousCount = 0;
            if ($replacedSubtreeInfo !== null && is_array($treeBefore['root'] ?? null)) {
                $workingTree = $treeBefore;
                if ($this->removeMarkedNode($workingTree['root'], (string) ($previousCompleted['importId'] ?? ''))) {
                    $this->runtime->saveTree($workingTree, $postId);
                    $removedPreviousCount = 1;
                    $removedPreviousSubtree = true;
                }
            }

            $vendorCss = $reusedSelectorNames !== []
                ? $this->stripSelectorRulesFromCss($sanitized->css, $reusedSelectorNames)
                : $sanitized->css;
            $fragment = $vendorCss !== '' ? "<style>\n" . $vendorCss . "\n</style>\n" . $markedHtml : $markedHtml;
            $collection = is_string($options['collection'] ?? null) && trim($options['collection']) !== '' ? trim($options['collection']) : self::DEFAULT_COLLECTION;
            $varsCollection = is_string($options['variablesCollection'] ?? null) && trim($options['variablesCollection']) !== '' ? trim($options['variablesCollection']) : $collection;

            $importerArgs = ['collection' => $collection, 'variables_collection' => $varsCollection];
            $rootNodeId = is_array($treeBefore) && isset($treeBefore['root']['id']) ? (int) $treeBefore['root']['id'] : 1;

            if (is_int($options['parentId'] ?? null) && $options['parentId'] >= 1) {
                $importerArgs['parent_id'] = $options['parentId'];
            } elseif ($replacedSubtreeInfo !== null && $replacedSubtreeInfo['parentId'] !== $rootNodeId) {
                $importerArgs['parent_id'] = $replacedSubtreeInfo['parentId'];
            }
            if (is_int($options['position'] ?? null) && $options['position'] >= 0) {
                $importerArgs['position'] = $options['position'];
            } elseif ($replacedSubtreeInfo !== null) {
                $importerArgs['position'] = $replacedSubtreeInfo['index'];
            }

            $response = $this->runtime->htmlToPage($postId, $fragment, $importerArgs);
            if ($response instanceof WP_Error) {
                throw new RuntimeException($this->wpErrorMessage($response, __('Oxygen html-to-page importer returned an error.', 'oxygen-html-converter')));
            }
            if (empty($response['success']) || !is_array($response['inserted_element_ids'] ?? null)) {
                throw new RuntimeException(__('Oxygen html-to-page importer returned an invalid response.', 'oxygen-html-converter'));
            }

            $insertedIds = array_values(array_filter(array_map('intval', $response['inserted_element_ids']), static fn (int $id): bool => $id > 0));
            foreach (is_array($response['warnings'] ?? null) ? $response['warnings'] : [] as $w) {
                $vendorWarnings[] = (string) $w;
            }

            $treeAfter = $this->runtime->readTree($postId);
            $markedLoc = (is_array($treeAfter) && is_array($treeAfter['root'] ?? null))
                ? $this->findMarkedNode($treeAfter['root'], $importId)
                : null;

            $cssCodeElementId = null;
            if ($sanitized->leftoverCss !== '') {
                if (!is_array($treeAfter) || !is_array($treeAfter['root'] ?? null)) {
                    throw new RuntimeException(__('Unable to read Oxygen tree after import to attach leftover CSS.', 'oxygen-html-converter'));
                }
                if ($markedLoc === null) {
                    throw new RuntimeException(__('Unable to locate imported root wrapper to attach leftover CSS.', 'oxygen-html-converter'));
                }
                $markedType = (string) ($markedLoc['node']['data']['type'] ?? '');
                if (!$this->runtime->isContainerElementType($markedType)) {
                    throw new RuntimeException(__('Unable to attach leftover CSS: inserted root wrapper is not a container element.', 'oxygen-html-converter'));
                }

                $cssCodeElementId = $this->allocateNextNodeId($treeAfter);
                $cssNode = $this->runtime->makeCssCodeNode($cssCodeElementId, $sanitized->leftoverCss, __('Imported CSS (Leftover)', 'oxygen-html-converter'));
                if (!$this->appendChildToMarkedNode($treeAfter['root'], $importId, $cssNode)) {
                    throw new RuntimeException(__('Failed to append leftover CSS element inside imported root wrapper.', 'oxygen-html-converter'));
                }
                $this->runtime->saveTree($treeAfter, $postId);
                $markedLoc = $this->findMarkedNode($treeAfter['root'], $importId);
            }

            $afterStore = $this->runtime->readDesignStore();
            $diff = $this->computeDesignStoreDiff($beforeStore, $afterStore, $incomingCssHashes);

            // Post-write defence in depth: if the vendor mutated any selector not exclusively
            // owned by this post, roll back immediately and report selector_conflict.
            $unownedOverwritten = $this->findUnownedOverwrittenSelectors($postId, $diff['overwrittenSelectors'], $previousCompleted, $allJournals);
            if ($unownedOverwritten !== []) {
                $failureCode = 'selector_conflict';
                throw new RuntimeException(
                    sprintf(
                        /* translators: %s: comma-separated list of conflicting selector names. */
                        __('Import aborted: selector(s) already exist in the site design store with different styles and are not owned by this post: %s', 'oxygen-html-converter'),
                        implode(', ', $unownedOverwritten)
                    )
                );
            }

            $prunedPreviousSelectors = 0;
            $prunedPreviousVariables = 0;
            $newlyOverwrittenIds = [];
            foreach ($diff['overwrittenSelectors'] as $ov) {
                $newlyOverwrittenIds[$ov['id']] = true;
            }

            $effectiveStore = $afterStore;
            if (!empty($options['replace']) && $previousCompleted !== null) {
                $reconciled = $this->reconcileReplacedOwnership(
                    $postId,
                    $previousCompleted,
                    $diff,
                    $beforeStore,
                    $afterStore,
                    $sanitized,
                    $markedLoc,
                    $treeAfter,
                    $incomingCssHashes,
                    $allJournals,
                    $notices,
                    $prunedDuringReplace,
                    $transferredJournalBackups
                );
                $diff = $reconciled['diff'];
                $prunedPreviousSelectors = $reconciled['prunedSelectors'];
                $prunedPreviousVariables = $reconciled['prunedVariables'];
                $effectiveStore = $reconciled['store'];
            }

            foreach ($diff['overwrittenSelectors'] as $overwritten) {
                if (isset($newlyOverwrittenIds[$overwritten['id']])) {
                    $notices[] = sprintf('overwritten existing selector %s', $overwritten['name']);
                }
            }

            if ($reusedEditedSelectorNames !== []) {
                $reusedEditedCount = count($reusedEditedSelectorNames);
                $notices[] = sprintf(
                    /* translators: 1: number of reused edited classes, 2: comma-separated list of class names. */
                    _n(
                        '%1$d class reuses a version edited on this site: %2$s',
                        '%1$d classes reuse versions edited on this site: %2$s',
                        $reusedEditedCount,
                        'oxygen-html-converter'
                    ),
                    $reusedEditedCount,
                    implode(', ', $reusedEditedSelectorNames)
                );
            }

            $used = $this->computeUsedDesignTokens($effectiveStore, $diff, $sanitized, $markedLoc);

            // M2: retire 0.9.x legacy per-page CSS meta after successful import, preserving it in the journal for undo.
            if (
                !$createdDraft
                && $legacyPageStylesSnapshot !== null
                && function_exists('get_post_meta')
                && function_exists('delete_post_meta')
            ) {
                $currentLegacy = get_post_meta($postId, LegacyStyleEmitter::PAGE_META_KEY, true);
                if (is_string($currentLegacy) && trim($currentLegacy) !== '') {
                    delete_post_meta($postId, LegacyStyleEmitter::PAGE_META_KEY);
                    $retiredLegacyPageStyles = true;
                    $notices[] = __('Retired legacy 0.9.x runtime CSS for this page (backed up in the import journal for undo).', 'oxygen-html-converter');
                }
            }

            $registryUpdates = [];
            foreach ($diff['createdSelectors'] as $createdEntry) {
                if ($createdEntry['name'] !== '') {
                    $registryUpdates[$createdEntry['name']] = [
                        'id' => $createdEntry['id'],
                        'hash' => $createdEntry['hash'],
                        'cssHash' => is_string($createdEntry['cssHash'] ?? null) ? $createdEntry['cssHash'] : '',
                        'createdByPostId' => $postId,
                    ];
                }
            }
            foreach ($diff['overwrittenSelectors'] as $ovEntry) {
                if ($ovEntry['name'] !== '' && isset($incomingCssHashes[$ovEntry['name']])) {
                    $ovUpdate = [
                        'id' => $ovEntry['id'],
                        'hash' => $ovEntry['afterHash'],
                        'cssHash' => $incomingCssHashes[$ovEntry['name']],
                    ];
                    // A pre-existing selector no import created keeps no owner: it stays a human
                    // selector for per-page CSS delivery and ships on every view.
                    if (isset($beforeRegistry[$ovEntry['name']]['createdByPostId']) && $beforeRegistry[$ovEntry['name']]['createdByPostId'] > 0) {
                        $ovUpdate['createdByPostId'] = $beforeRegistry[$ovEntry['name']]['createdByPostId'];
                    }
                    $registryUpdates[$ovEntry['name']] = $ovUpdate;
                }
            }
            if ($registryUpdates !== []) {
                $this->journal->recordSelectorsInRegistry($registryUpdates);
            }
            if ($prunedDuringReplace['selectors'] !== []) {
                $prunedNames = [];
                foreach ($prunedDuringReplace['selectors'] as $prunedEntry) {
                    $pName = is_string($prunedEntry['record']['name'] ?? null) ? $prunedEntry['record']['name'] : '';
                    if ($pName !== '' && !isset($registryUpdates[$pName])) {
                        $prunedNames[] = $pName;
                    }
                }
                if ($prunedNames !== []) {
                    $this->journal->removeSelectorsFromRegistry($prunedNames);
                }
            }

            $varRegistryUpdates = [];
            foreach ($diff['createdVariables'] as $createdVarEntry) {
                $varRegKey = $createdVarEntry['name'] !== '' ? $createdVarEntry['name'] : $createdVarEntry['id'];
                if ($varRegKey !== '') {
                    $varRegistryUpdates[$varRegKey] = [
                        'id' => $createdVarEntry['id'],
                        'hash' => $createdVarEntry['hash'],
                        'createdByPostId' => $postId,
                    ];
                }
            }
            foreach ($diff['overwrittenVariables'] as $ovVarEntry) {
                $varRegKey = $ovVarEntry['name'] !== '' ? $ovVarEntry['name'] : $ovVarEntry['id'];
                if ($varRegKey !== '' && isset($beforeVarRegistry[$varRegKey])) {
                    $varUpdate = [
                        'id' => $ovVarEntry['id'],
                        'hash' => $ovVarEntry['afterHash'],
                    ];
                    if (isset($beforeVarRegistry[$varRegKey]['createdByPostId']) && $beforeVarRegistry[$varRegKey]['createdByPostId'] > 0) {
                        $varUpdate['createdByPostId'] = $beforeVarRegistry[$varRegKey]['createdByPostId'];
                    }
                    $varRegistryUpdates[$varRegKey] = $varUpdate;
                }
            }
            if ($varRegistryUpdates !== []) {
                $this->journal->recordVariablesInRegistry($varRegistryUpdates);
            }
            if ($prunedDuringReplace['variables'] !== []) {
                $prunedVarNames = [];
                foreach ($prunedDuringReplace['variables'] as $prunedVarEntry) {
                    $pvName = is_string($prunedVarEntry['record']['cssVariableName'] ?? null) && $prunedVarEntry['record']['cssVariableName'] !== ''
                        ? $prunedVarEntry['record']['cssVariableName']
                        : (is_string($prunedVarEntry['record']['id'] ?? null) ? $prunedVarEntry['record']['id'] : '');
                    if ($pvName !== '' && !isset($varRegistryUpdates[$pvName])) {
                        $prunedVarNames[] = $pvName;
                    }
                }
                if ($prunedVarNames !== []) {
                    $this->journal->removeVariablesFromRegistry($prunedVarNames);
                }
            }

            $this->journal->saveCompleted($postId, array_merge([
                'importId' => $importId,
                'createdByImport' => $createdDraft,
                'hadTreeBefore' => $hadTreeBefore,
                'cssCodeElementId' => $cssCodeElementId,
                'subtreeHash' => $markedLoc !== null ? ImportJournal::hashValue($markedLoc['node']) : null,
                'parentId' => $markedLoc['parentId'] ?? null,
                'position' => $markedLoc['index'] ?? null,
                'usedSelectors' => $used['selectors'],
                'usedVariables' => $used['variables'],
                'legacyPageStylesSnapshot' => $legacyPageStylesSnapshot,
            ], $diff));
            PageCssIndex::rebuildFromSelectors($effectiveStore['selectors']);

            $succeededResult = ImportResult::succeeded(
                $postId,
                $this->runtime->builderEditUrl($postId),
                function_exists('get_permalink') ? (string) (get_permalink($postId) ?: '') : '',
                $insertedIds,
                [
                    'insertedElements' => count($insertedIds),
                    'createdSelectors' => (int) ($response['created_selectors'] ?? 0),
                    'createdVariables' => (int) ($response['created_variables'] ?? 0),
                    'createdBlocks' => is_array($response['created_blocks'] ?? null) ? count($response['created_blocks']) : 0,
                    'overwrittenSelectors' => count($diff['overwrittenSelectors']),
                    'reusedEditedSelectors' => count($reusedEditedSelectorNames),
                    'removedPreviousElements' => $removedPreviousCount,
                    'prunedPreviousSelectors' => $prunedPreviousSelectors,
                    'prunedPreviousVariables' => $prunedPreviousVariables,
                    'recoveredPendingImports' => $recoveredPending,
                    'retiredLegacyPageStyles' => $retiredLegacyPageStyles ? 1 : 0,
                    'leftoverCssBytes' => strlen($sanitized->leftoverCss),
                    'hasCssCodeElement' => $cssCodeElementId !== null ? 1 : 0,
                ],
                $vendorWarnings,
                $sanitized->findings,
                $this->elapsedMs($startNs),
                $cssCodeElementId,
                $notices,
                $importId
            );

            if ($idempotencyTransientKey !== null) {
                $this->storeCachedIdempotentResult($idempotencyTransientKey, $succeededResult);
            }

            return $succeededResult;
        } catch (Throwable $e) {
            if ($retiredLegacyPageStyles && $legacyPageStylesSnapshot !== null && function_exists('update_post_meta')) {
                update_post_meta($postId, LegacyStyleEmitter::PAGE_META_KEY, wp_slash($legacyPageStylesSnapshot));
            }
            $this->journal->writeSelectorRegistry($beforeRegistry);
            $this->journal->writeVariableRegistry($beforeVarRegistry);
            $rolledBack = $this->rollbackAfterFailureLocked(
                $postId,
                $createdDraft,
                $importId,
                $hadTreeBefore,
                $beforeStore,
                $removedPreviousSubtree ? $replacedSubtreeInfo : null,
                $previousCompleted,
                $prunedDuringReplace,
                $transferredJournalBackups,
                $notices,
                $rollbackError
            );
            if ($rolledBack) {
                PageCssIndex::rebuildFromSelectors($beforeStore['selectors']);
            }

            $errorMessage = $e->getMessage();
            if (!$rolledBack && $rollbackError !== null) {
                $errorMessage .= ' ' . sprintf(
                    /* translators: %s: rollback failure detail. */
                    __('(Rollback also encountered an error: %s)', 'oxygen-html-converter'),
                    $rollbackError
                );
            }

            return ImportResult::failed(
                $errorMessage,
                $failureCode,
                $createdDraft ? null : $postId,
                $sanitized->findings,
                $vendorWarnings,
                $this->elapsedMs($startNs),
                $rolledBack,
                $notices
            );
        }
    }

    /**
     * @param array<string, mixed> $record
     */
    private function executeUndoLocked(int $postId, array $record, bool $force, int $startNs): ImportResult
    {
        $notices = [];
        $editUrl = $this->runtime->builderEditUrl($postId);
        $viewUrl = function_exists('get_permalink') ? (string) (get_permalink($postId) ?: '') : '';

        if (($record['status'] ?? '') === ImportJournal::STATUS_PENDING) {
            $pendingImportId = is_string($record['importId'] ?? null) ? $record['importId'] : '';
            $removed = $this->cleanupPendingPostByMarker($postId, $pendingImportId, !empty($record['hadTreeBefore']));
            $prev = is_array($record['previousCompleted'] ?? null) ? $record['previousCompleted'] : null;
            if ($prev !== null) {
                $this->journal->saveCompleted($postId, $prev);
            } else {
                $this->journal->delete($postId);
            }
            $this->runtime->regenerateCss($postId);
            $notices[] = sprintf('cleaned up pending import %s', $pendingImportId);

            return ImportResult::succeeded($postId, $editUrl, $viewUrl, [], ['removedSubtree' => $removed ? 1 : 0, 'recoveredPendingImports' => 1], [], [], $this->elapsedMs($startNs), null, $notices);
        }

        $importId = is_string($record['importId'] ?? null) ? $record['importId'] : '';
        $currentTree = $this->runtime->readTree($postId);
        $marked = ($importId !== '' && is_array($currentTree) && is_array($currentTree['root'] ?? null))
            ? $this->findMarkedNode($currentTree['root'], $importId)
            : null;

        if ($marked !== null) {
            $expectedHash = is_string($record['subtreeHash'] ?? null) ? $record['subtreeHash'] : null;
            if ($expectedHash !== null && ImportJournal::hashValue($marked['node']) !== $expectedHash && !$force) {
                return ImportResult::failed(
                    __('Imported content was edited since import. Pass force to remove it anyway.', 'oxygen-html-converter'),
                    'stale_subtree',
                    $postId,
                    [],
                    [],
                    $this->elapsedMs($startNs)
                );
            }
        }

        $removedSubtree = false;
        if ($marked !== null && is_array($currentTree['root'] ?? null) && $this->removeMarkedNode($currentTree['root'], $importId)) {
            $removedSubtree = true;
            $this->persistOrDeleteTree($postId, $currentTree, !empty($record['hadTreeBefore']));
        }

        $remainingPostTree = $this->runtime->readTree($postId);
        /** @var list<string> $removedSelectorNames */
        $removedSelectorNames = [];
        /** @var list<string> $removedVariableNames */
        $removedVariableNames = [];
        $diffStats = $this->revertDesignStoreDiff($record, $notices, $postId, $remainingPostTree, true, $removedSelectorNames, $removedVariableNames);
        if ($removedSelectorNames !== []) {
            $this->journal->removeSelectorsFromRegistry($removedSelectorNames);
        }
        if ($removedVariableNames !== []) {
            $this->journal->removeVariablesFromRegistry($removedVariableNames);
        }
        $afterUndoStore = $this->runtime->readDesignStore();
        $this->pruneRegistriesAgainstStore($afterUndoStore);

        $restoredLegacyPageStyles = 0;
        if (
            is_string($record['legacyPageStylesSnapshot'] ?? null)
            && $record['legacyPageStylesSnapshot'] !== ''
            && function_exists('update_post_meta')
        ) {
            update_post_meta($postId, LegacyStyleEmitter::PAGE_META_KEY, wp_slash($record['legacyPageStylesSnapshot']));
            $restoredLegacyPageStyles = 1;
            $notices[] = __('Restored legacy 0.9.x runtime CSS for this page.', 'oxygen-html-converter');
        }

        $this->runtime->regenerateCss($postId);
        $this->journal->delete($postId);
        PageCssIndex::rebuildFromSelectors($afterUndoStore['selectors']);

        return ImportResult::succeeded(
            $postId,
            $editUrl,
            $viewUrl,
            [],
            array_merge(
                ['removedSubtree' => $removedSubtree ? 1 : 0, 'restoredLegacyPageStyles' => $restoredLegacyPageStyles],
                $diffStats
            ),
            [],
            [],
            $this->elapsedMs($startNs),
            null,
            $notices,
            $importId !== '' ? $importId : null
        );
    }

    /**
     * @param list<string> $notices
     */
    private function recoverPendingImports(int $currentTargetPostId, array &$notices): int
    {
        $pending = $this->journal->readPendingEntries();
        $targetJournal = $this->journal->read($currentTargetPostId);
        if (is_array($targetJournal) && ($targetJournal['status'] ?? '') === ImportJournal::STATUS_PENDING && !isset($pending[$currentTargetPostId])) {
            $pending[$currentTargetPostId] = [
                'importId' => (string) ($targetJournal['importId'] ?? ''),
                'postId' => $currentTargetPostId,
                'createdDraftId' => is_int($targetJournal['createdDraftId'] ?? null) ? $targetJournal['createdDraftId'] : null,
                'hadTreeBefore' => !empty($targetJournal['hadTreeBefore']),
            ];
        }

        $recovered = 0;
        foreach ($pending as $pendingPostId => $entry) {
            $pendingImportId = is_string($entry['importId'] ?? null) ? $entry['importId'] : '';
            $draftId = is_int($entry['createdDraftId'] ?? null) && $entry['createdDraftId'] > 0 ? $entry['createdDraftId'] : null;
            $hadTreeBefore = !empty($entry['hadTreeBefore']);

            $postRecord = $this->journal->read($pendingPostId);
            $prevCompleted = is_array($postRecord)
                && ($postRecord['status'] ?? '') === ImportJournal::STATUS_PENDING
                && is_array($postRecord['previousCompleted'] ?? null)
                ? $postRecord['previousCompleted']
                : null;

            if ($draftId !== null && $draftId !== $currentTargetPostId) {
                $cleaned = $this->cleanupCrashedDraft($draftId, $pendingImportId);
                $this->journal->delete($draftId);
            } else {
                $cleaned = $this->cleanupPendingPostByMarker($pendingPostId, $pendingImportId, $hadTreeBefore);
                if ($prevCompleted !== null) {
                    $this->journal->saveCompleted($pendingPostId, $prevCompleted);
                } else {
                    $this->journal->delete($pendingPostId);
                }
            }

            $this->journal->clearPendingEntry($pendingPostId);
            $notices[] = sprintf(
                'recovered pending import %s on post %d (%s)',
                $pendingImportId !== '' ? $pendingImportId : 'unknown',
                $pendingPostId,
                $cleaned ? 'cleaned up partial content' : 'no partial content found'
            );
            $recovered++;
        }

        return $recovered;
    }

    private function cleanupPendingPostByMarker(int $postId, string $importId, bool $hadTreeBefore): bool
    {
        if ($importId === '' || (function_exists('get_post') && !get_post($postId))) {
            return false;
        }
        $tree = $this->runtime->readTree($postId);
        if (!is_array($tree) || !is_array($tree['root'] ?? null) || !$this->removeMarkedNode($tree['root'], $importId)) {
            return false;
        }
        $this->persistOrDeleteTree($postId, $tree, $hadTreeBefore);
        return true;
    }

    /**
     * @param array<string, mixed> $tree
     */
    private function persistOrDeleteTree(int $postId, array $tree, bool $hadTreeBefore): void
    {
        $remaining = is_array($tree['root']['children'] ?? null) ? $tree['root']['children'] : [];
        if (!$hadTreeBefore && $remaining === []) {
            $this->runtime->deleteTree($postId);
        } else {
            $this->runtime->saveTree($tree, $postId);
        }
    }

    private function cleanupCrashedDraft(int $draftId, string $importId): bool
    {
        if (function_exists('get_post') && !get_post($draftId)) {
            return false;
        }
        $tree = $this->runtime->readTree($draftId);
        if (!is_array($tree) || !is_array($tree['root'] ?? null)) {
            wp_delete_post($draftId, true);
            return true;
        }
        if ($importId !== '') {
            $this->removeMarkedNode($tree['root'], $importId);
        }
        $remaining = is_array($tree['root']['children'] ?? null) ? $tree['root']['children'] : [];
        if ($remaining === []) {
            wp_delete_post($draftId, true);
        } else {
            $this->runtime->saveTree($tree, $draftId);
        }
        return true;
    }

    /**
     * @param array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * } $beforeStore
     * @param array{node: array<string, mixed>, parentId: int, index: int}|null $restorableSubtree
     * @param array<string, mixed>|null                                         $previousCompleted
     * @param array{
     *     selectors: list<array{index: int, record: array<string, mixed>}>,
     *     selectorCollections: list<string>,
     *     variables: list<array{index: int, record: array<string, mixed>}>,
     *     variableCollections: list<string>
     * } $prunedDuringReplace
     * @param array<int, array<string, mixed>>                                  $transferredJournalBackups
     * @param list<string>                                                      $notices
     */
    private function rollbackAfterFailureLocked(
        int $postId,
        bool $createdDraft,
        string $importId,
        bool $hadTreeBefore,
        array $beforeStore,
        ?array $restorableSubtree,
        ?array $previousCompleted,
        array $prunedDuringReplace,
        array $transferredJournalBackups,
        array &$notices,
        ?string &$rollbackError
    ): bool {
        $rollbackError = null;
        $errors = [];

        try {
            $failedDiff = $this->computeDesignStoreDiff($beforeStore, $this->runtime->readDesignStore());
            $this->revertDesignStoreDiff($failedDiff, $notices, $postId, null, false);
            $this->restorePrunedDesignRecords($prunedDuringReplace);
        } catch (Throwable $e) {
            $errors[] = $e->getMessage();
        }

        foreach ($transferredJournalBackups as $otherPostId => $originalOtherRecord) {
            try {
                $this->journal->saveCompleted($otherPostId, $originalOtherRecord);
            } catch (Throwable $e) {
                $errors[] = $e->getMessage();
            }
        }

        if ($createdDraft) {
            try {
                wp_delete_post($postId, true);
                $this->journal->delete($postId);
                $this->runtime->regenerateCss(0);
            } catch (Throwable $e) {
                $errors[] = $e->getMessage();
            }
        } else {
            try {
                $currentTree = $this->runtime->readTree($postId);
                $changed = false;
                if (is_array($currentTree) && is_array($currentTree['root'] ?? null)) {
                    if ($this->removeMarkedNode($currentTree['root'], $importId)) {
                        $changed = true;
                    }
                    if ($restorableSubtree !== null && $this->insertNodeAtParent($currentTree['root'], $restorableSubtree['parentId'], $restorableSubtree['index'], $restorableSubtree['node'])) {
                        $changed = true;
                    }
                    if ($changed) {
                        $this->persistOrDeleteTree($postId, $currentTree, $hadTreeBefore);
                    } elseif (!$hadTreeBefore && empty($currentTree['root']['children'])) {
                        $this->runtime->deleteTree($postId);
                    }
                }
                $this->runtime->regenerateCss($postId);
            } catch (Throwable $e) {
                $errors[] = $e->getMessage();
            }

            try {
                if ($previousCompleted !== null) {
                    $this->journal->saveCompleted($postId, $previousCompleted);
                } else {
                    $this->journal->delete($postId);
                }
            } catch (Throwable $e) {
                $errors[] = $e->getMessage();
            }
        }

        if ($errors !== []) {
            $rollbackError = implode('; ', $errors);
            return false;
        }
        return true;
    }

    /**
     * Reconcile selector/variable ownership across a replace import:
     * - Carry forward previously created records that remain referenced on this post.
     * - If another post's journal lists a previously created record as used, keep it
     *   in the site store and transfer ownership to a remaining user post's journal.
     * - If another post's Oxygen tree (or this post's remaining tree) references a
     *   previously created record, keep it in the site store.
     * - Only remove previously created records that are unreferenced everywhere AND
     *   unmodified since import.
     *
     * @param array<string, mixed> $previousCompleted
     * @param array{
     *     createdSelectors: list<array{id: string, name: string, hash: string, cssHash?: string}>,
     *     overwrittenSelectors: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdSelectorCollections: list<string>,
     *     createdVariables: list<array{id: string, name: string, hash: string}>,
     *     overwrittenVariables: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdVariableCollections: list<string>
     * } $diff
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $beforeStore
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $afterStore
     * @param array{node: array<string, mixed>, parentId: int, index: int}|null $markedLoc
     * @param array<string, mixed>|null $treeAfter
     * @param array<string, string> $incomingCssHashes
     * @param array<int, array<string, mixed>> $allJournals
     * @param list<string> $notices
     * @param array{selectors: list<array{index: int, record: array<string, mixed>}>, selectorCollections: list<string>, variables: list<array{index: int, record: array<string, mixed>}>, variableCollections: list<string>} $prunedDuringReplace
     * @param array<int, array<string, mixed>> $transferredJournalBackups
     * @return array{
     *     diff: array{
     *         createdSelectors: list<array{id: string, name: string, hash: string, cssHash?: string}>,
     *         overwrittenSelectors: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *         createdSelectorCollections: list<string>,
     *         createdVariables: list<array{id: string, name: string, hash: string}>,
     *         overwrittenVariables: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *         createdVariableCollections: list<string>
     *     },
     *     prunedSelectors: int,
     *     prunedVariables: int,
     *     store: array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>}
     * }
     */
    private function reconcileReplacedOwnership(
        int $postId,
        array $previousCompleted,
        array $diff,
        array $beforeStore,
        array $afterStore,
        SanitizerResult $sanitized,
        ?array $markedLoc,
        ?array $treeAfter,
        array $incomingCssHashes,
        array $allJournals,
        array &$notices,
        array &$prunedDuringReplace,
        array &$transferredJournalBackups
    ): array {
        $htmlClasses = $this->extractHtmlClassNames($sanitized->html);
        $treeRefs = $markedLoc !== null
            ? $this->extractTreeSelectorAndVariableRefs($markedLoc['node'])
            : ['selectors' => [], 'variables' => []];
        $postTreeRefs = (is_array($treeAfter) && is_array($treeAfter['root'] ?? null))
            ? $this->extractTreeSelectorAndVariableRefs($treeAfter['root'])
            : ['selectors' => [], 'variables' => []];
        $combinedCss = $sanitized->css . "\n" . $sanitized->leftoverCss;

        $otherUsers = $this->indexOtherPostJournalUsers($postId, $allJournals);

        // Single chunked cross-post Oxygen tree scan for all unreferenced candidates from previousCompleted.
        $prevCreatedSel = is_array($previousCompleted['createdSelectors'] ?? null) ? $previousCompleted['createdSelectors'] : [];
        $prevCreatedVar = is_array($previousCompleted['createdVariables'] ?? null) ? $previousCompleted['createdVariables'] : [];
        $prevSelCols = is_array($previousCompleted['createdSelectorCollections'] ?? null) ? $previousCompleted['createdSelectorCollections'] : [];
        $prevVarCols = is_array($previousCompleted['createdVariableCollections'] ?? null) ? $previousCompleted['createdVariableCollections'] : [];

        $selNeedles = [];
        foreach ($prevCreatedSel as $entry) {
            if (is_array($entry)) {
                if (is_string($entry['id'] ?? null) && $entry['id'] !== '') {
                    $selNeedles[] = $entry['id'];
                }
                if (is_string($entry['name'] ?? null) && $entry['name'] !== '') {
                    $selNeedles[] = $entry['name'];
                }
            }
        }
        $varNeedles = [];
        foreach ($prevCreatedVar as $entry) {
            if (is_array($entry)) {
                if (is_string($entry['id'] ?? null) && $entry['id'] !== '') {
                    $varNeedles[] = $entry['id'];
                }
                if (is_string($entry['name'] ?? null) && $entry['name'] !== '') {
                    $varNeedles[] = $entry['name'];
                }
            }
        }

        $crossTreeRefs = ($selNeedles !== [] || $varNeedles !== [])
            ? $this->runtime->findReferencedDesignTokensInOtherTrees($postId, array_values(array_unique($selNeedles)), array_values(array_unique($varNeedles)))
            : ['selectors' => [], 'variables' => []];

        /** @var array<int, array<string, mixed>> $updatedJournals */
        $updatedJournals = [];

        // Reconcile selectors first so kept selectors are known when checking variable references.
        [$nextSelectors, $nextSelCols, $selChanged, $carriedCreatedSel, $carriedOverwrittenSel, $carriedSelCols, $prunedSelCount]
            = $this->reconcileRecordKind(
                'selector',
                'name',
                $beforeStore['selectors'],
                $afterStore['selectors'],
                $afterStore['selectorCollections'],
                $prevCreatedSel,
                is_array($previousCompleted['overwrittenSelectors'] ?? null) ? $previousCompleted['overwrittenSelectors'] : [],
                $prevSelCols,
                $diff['createdSelectors'],
                $diff['overwrittenSelectors'],
                $diff['createdSelectorCollections'],
                fn (string $id, string $name, bool $overwrittenNow): bool => $overwrittenNow
                    || isset($treeRefs['selectors'][$id])
                    || ($name !== '' && isset($treeRefs['selectors'][$name]))
                    || isset($postTreeRefs['selectors'][$id])
                    || ($name !== '' && isset($postTreeRefs['selectors'][$name]))
                    || ($name !== '' && isset($htmlClasses[$name]))
                    || ($name !== '' && $this->cssReferencesSelector($combinedCss, $name)),
                $incomingCssHashes,
                $otherUsers['selectors'],
                $crossTreeRefs['selectors'],
                $allJournals,
                $updatedJournals,
                $transferredJournalBackups,
                $notices,
                $prunedDuringReplace['selectors'],
                $prunedDuringReplace['selectorCollections']
            );

        if ($selChanged) {
            $this->runtime->saveSelectors($nextSelectors, $nextSelCols);
        }

        $keptSelectorText = wp_json_encode($nextSelectors);
        $varSearchText = $combinedCss . "\n" . $sanitized->html . "\n" . (is_string($keptSelectorText) ? $keptSelectorText : '');

        [$nextVariables, $nextVarCols, $varChanged, $carriedCreatedVar, $carriedOverwrittenVar, $carriedVarCols, $prunedVarCount]
            = $this->reconcileRecordKind(
                'variable',
                'cssVariableName',
                $beforeStore['variables'],
                $afterStore['variables'],
                $afterStore['variableCollections'],
                $prevCreatedVar,
                is_array($previousCompleted['overwrittenVariables'] ?? null) ? $previousCompleted['overwrittenVariables'] : [],
                $prevVarCols,
                $diff['createdVariables'],
                $diff['overwrittenVariables'],
                $diff['createdVariableCollections'],
                fn (string $id, string $name, bool $overwrittenNow): bool => $overwrittenNow
                    || isset($treeRefs['variables'][$id])
                    || isset($postTreeRefs['variables'][$id])
                    || str_contains($varSearchText, '{var-' . $id . '}')
                    || ($name !== '' && $this->textReferencesCssVariable($varSearchText, $name)),
                [],
                $otherUsers['variables'],
                $crossTreeRefs['variables'],
                $allJournals,
                $updatedJournals,
                $transferredJournalBackups,
                $notices,
                $prunedDuringReplace['variables'],
                $prunedDuringReplace['variableCollections']
            );

        foreach ($updatedJournals as $recipientPostId => $recipientRecord) {
            $this->journal->saveCompleted($recipientPostId, $recipientRecord);
        }

        if ($varChanged) {
            $this->runtime->saveVariables($nextVariables, $nextVarCols);
        }

        if ($selChanged || $varChanged) {
            $this->runtime->regenerateCss($postId);
        }

        return [
            'diff' => [
                'createdSelectors' => $carriedCreatedSel,
                'overwrittenSelectors' => $carriedOverwrittenSel,
                'createdSelectorCollections' => $carriedSelCols,
                'createdVariables' => $carriedCreatedVar,
                'overwrittenVariables' => $carriedOverwrittenVar,
                'createdVariableCollections' => $carriedVarCols,
            ],
            'prunedSelectors' => $prunedSelCount,
            'prunedVariables' => $prunedVarCount,
            'store' => [
                'selectors' => $nextSelectors,
                'selectorCollections' => $nextSelCols,
                'variables' => $nextVariables,
                'variableCollections' => $nextVarCols,
            ],
        ];
    }

    /**
     * @param list<array<string, mixed>>                                                                 $beforeRecords
     * @param list<array<string, mixed>>                                                                 $afterRecords
     * @param list<string>                                                                               $afterCollections
     * @param list<mixed>                                                                                $prevCreated
     * @param list<mixed>                                                                                $prevOverwritten
     * @param list<mixed>                                                                                $prevCreatedCols
     * @param list<array{id: string, name: string, hash: string, cssHash?: string}>                      $newCreated
     * @param list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>   $newOverwritten
     * @param list<string>                                                                               $newCreatedCols
     * @param callable(string, string, bool): bool                                                       $isReferencedOnThisPost
     * @param array<string, string>                                                                      $incomingCssHashes
     * @param array<string, list<int>>                                                                   $otherJournalUsers
     * @param array<string, true>                                                                        $otherTreeRefs
     * @param array<int, array<string, mixed>>                                                           $allJournals
     * @param array<int, array<string, mixed>>                                                           $updatedJournals
     * @param array<int, array<string, mixed>>                                                           $transferredBackups
     * @param list<string>                                                                               $notices
     * @param list<array{index: int, record: array<string, mixed>}>                                      $prunedRecordsOut
     * @param list<string>                                                                               $prunedColsOut
     * @return array{
     *     0: list<array<string, mixed>>,
     *     1: list<string>,
     *     2: bool,
     *     3: list<array{id: string, name: string, hash: string, cssHash?: string}>,
     *     4: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     5: list<string>,
     *     6: int
     * }
     */
    private function reconcileRecordKind(
        string $kind,
        string $nameField,
        array $beforeRecords,
        array $afterRecords,
        array $afterCollections,
        array $prevCreated,
        array $prevOverwritten,
        array $prevCreatedCols,
        array $newCreated,
        array $newOverwritten,
        array $newCreatedCols,
        callable $isReferencedOnThisPost,
        array $incomingCssHashes,
        array $otherJournalUsers,
        array $otherTreeRefs,
        array $allJournals,
        array &$updatedJournals,
        array &$transferredBackups,
        array &$notices,
        array &$prunedRecordsOut,
        array &$prunedColsOut
    ): array {
        $beforeById = [];
        foreach ($beforeRecords as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id !== '') {
                $beforeById[$id] = $rec;
            }
        }
        $afterById = [];
        $afterIndexById = [];
        foreach ($afterRecords as $idx => $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id !== '') {
                $afterById[$id] = $rec;
                $afterIndexById[$id] = $idx;
            }
        }

        /** @var array<string, array{id: string, name: string, hash: string, cssHash?: string}> $carriedCreated */
        $carriedCreated = [];
        foreach ($newCreated as $entry) {
            $carriedCreated[$entry['id']] = $entry;
        }
        /** @var array<string, array{id: string, name: string, previous: array<string, mixed>, afterHash: string}> $carriedOverwritten */
        $carriedOverwritten = [];
        foreach ($newOverwritten as $entry) {
            $carriedOverwritten[$entry['id']] = $entry;
        }

        $prevColsList = array_values(array_filter($prevCreatedCols, static fn (mixed $c): bool => is_string($c) && $c !== ''));

        $removeIds = [];
        /** @var array<string, array<string, mixed>> $restoreMap */
        $restoreMap = [];

        foreach ($prevCreated as $prev) {
            if (!is_array($prev) || !is_string($prev['id'] ?? null) || $prev['id'] === '' || !is_string($prev['hash'] ?? null)) {
                continue;
            }
            $id = $prev['id'];
            $prevHash = $prev['hash'];
            $prevName = is_string($prev['name'] ?? null) ? $prev['name'] : '';
            $prevCssHash = is_string($prev['cssHash'] ?? null) && $prev['cssHash'] !== '' ? $prev['cssHash'] : null;

            if (!isset($afterById[$id])) {
                continue;
            }

            $liveRec = $afterById[$id];
            $liveName = is_string($liveRec[$nameField] ?? null) && $liveRec[$nameField] !== '' ? $liveRec[$nameField] : $prevName;
            $liveHash = ImportJournal::hashValue($liveRec);
            $overwrittenNow = isset($carriedOverwritten[$id]);

            if ($isReferencedOnThisPost($id, $liveName, $overwrittenNow)) {
                unset($carriedOverwritten[$id]);
                $unmodifiedBefore = isset($beforeById[$id]) && ImportJournal::hashValue($beforeById[$id]) === $prevHash;
                $recordedHash = ($overwrittenNow || $unmodifiedBefore) ? $liveHash : $prevHash;
                $carried = ['id' => $id, 'name' => $liveName, 'hash' => $recordedHash];
                $nextCssHash = $incomingCssHashes[$liveName] ?? $prevCssHash;
                if ($nextCssHash !== null) {
                    $carried['cssHash'] = $nextCssHash;
                }
                $carriedCreated[$id] = $carried;
                continue;
            }

            // Condition (b): check whether any OTHER post's journal lists this record as used.
            $otherUserPostIds = array_values(array_unique(array_merge(
                $otherJournalUsers[$id] ?? [],
                $liveName !== '' ? ($otherJournalUsers[$liveName] ?? []) : []
            )));
            if ($otherUserPostIds !== []) {
                $transferEntry = ['id' => $id, 'name' => $liveName, 'hash' => $prevHash];
                if ($prevCssHash !== null) {
                    $transferEntry['cssHash'] = $prevCssHash;
                }
                $recCol = is_string($liveRec['collection'] ?? null) && in_array($liveRec['collection'], $prevColsList, true)
                    ? $liveRec['collection']
                    : null;
                $this->transferRecordOwnershipToPost(
                    $kind,
                    $otherUserPostIds,
                    $transferEntry,
                    $recCol,
                    $allJournals,
                    $updatedJournals,
                    $transferredBackups
                );
                continue;
            }

            // Condition (c): check whether any OTHER post's Oxygen tree references this record.
            if (isset($otherTreeRefs[$id]) || ($liveName !== '' && isset($otherTreeRefs[$liveName]))) {
                $notices[] = sprintf('kept %s %s (referenced in another post)', $kind, $liveName !== '' ? $liveName : $id);
                continue;
            }

            // Condition (d): remove ONLY if unmodified since import.
            if ($liveHash === $prevHash) {
                $removeIds[$id] = true;
                $prunedRecordsOut[] = ['index' => $afterIndexById[$id], 'record' => $liveRec];
            } else {
                $notices[] = sprintf('kept edited %s %s', $kind, $liveName !== '' ? $liveName : $id);
            }
        }

        foreach ($prevOverwritten as $prev) {
            if (
                !is_array($prev)
                || !is_string($prev['id'] ?? null) || $prev['id'] === ''
                || !is_array($prev['previous'] ?? null)
                || !is_string($prev['afterHash'] ?? null)
            ) {
                continue;
            }
            $id = $prev['id'];
            $prevName = is_string($prev['name'] ?? null) ? $prev['name'] : '';
            $prevAfterHash = $prev['afterHash'];
            /** @var array<string, mixed> $originalPrevious */
            $originalPrevious = $prev['previous'];

            if (!isset($afterById[$id])) {
                continue;
            }

            $liveRec = $afterById[$id];
            $liveName = is_string($liveRec[$nameField] ?? null) && $liveRec[$nameField] !== '' ? $liveRec[$nameField] : $prevName;
            $liveHash = ImportJournal::hashValue($liveRec);
            $overwrittenNow = isset($carriedOverwritten[$id]);

            if ($overwrittenNow) {
                $carriedOverwritten[$id]['previous'] = $originalPrevious;
                continue;
            }

            if ($isReferencedOnThisPost($id, $liveName, false)) {
                $carriedOverwritten[$id] = [
                    'id' => $id,
                    'name' => $liveName,
                    'previous' => $originalPrevious,
                    'afterHash' => $prevAfterHash,
                ];
                continue;
            }

            if ($liveHash === $prevAfterHash) {
                $restoreMap[$id] = $originalPrevious;
            } else {
                $notices[] = sprintf('kept edited %s %s', $kind, $liveName !== '' ? $liveName : $id);
            }
        }

        $nextRecords = [];
        $recordsChanged = false;
        foreach ($afterRecords as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id !== '' && isset($removeIds[$id])) {
                $recordsChanged = true;
                continue;
            }
            if ($id !== '' && isset($restoreMap[$id])) {
                $recordsChanged = true;
                $nextRecords[] = $restoreMap[$id];
                continue;
            }
            $nextRecords[] = $rec;
        }

        $unionCreatedCols = array_values(array_unique(array_merge($prevColsList, $newCreatedCols)));
        $nextCollections = $afterCollections;
        $colsChanged = false;

        if ($recordsChanged && $unionCreatedCols !== []) {
            [$nextCollections, $colsChanged] = $this->pruneUnusedCollections($afterCollections, $unionCreatedCols, $nextRecords);
            if ($colsChanged) {
                $prunedCols = array_values(array_diff($afterCollections, $nextCollections));
                foreach ($prunedCols as $col) {
                    $prunedColsOut[] = $col;
                }
                $unionCreatedCols = array_values(array_diff($unionCreatedCols, $prunedCols));
            }
        }

        return [
            $nextRecords,
            $nextCollections,
            $recordsChanged || $colsChanged,
            array_values($carriedCreated),
            array_values($carriedOverwritten),
            $unionCreatedCols,
            count($removeIds),
        ];
    }

    /**
     * Restore records pruned during a failed replace at their original indices so
     * Oxygen's CSS cascade order is preserved (L4).
     *
     * @param array{
     *     selectors: list<array{index: int, record: array<string, mixed>}>,
     *     selectorCollections: list<string>,
     *     variables: list<array{index: int, record: array<string, mixed>}>,
     *     variableCollections: list<string>
     * } $prunedDuringReplace
     */
    private function restorePrunedDesignRecords(array $prunedDuringReplace): void
    {
        $hasSel = $prunedDuringReplace['selectors'] !== [] || $prunedDuringReplace['selectorCollections'] !== [];
        $hasVar = $prunedDuringReplace['variables'] !== [] || $prunedDuringReplace['variableCollections'] !== [];
        if (!$hasSel && !$hasVar) {
            return;
        }

        $liveStore = $this->runtime->readDesignStore();

        if ($hasSel) {
            [$nextSel, $changed] = $this->reinsertRecordsAtOriginalIndices($liveStore['selectors'], $prunedDuringReplace['selectors']);
            $nextCols = array_values(array_unique(array_merge($liveStore['selectorCollections'], $prunedDuringReplace['selectorCollections'])));
            if ($changed || count($nextCols) !== count($liveStore['selectorCollections'])) {
                $this->runtime->saveSelectors($nextSel, $nextCols);
            }
        }

        if ($hasVar) {
            [$nextVar, $changed] = $this->reinsertRecordsAtOriginalIndices($liveStore['variables'], $prunedDuringReplace['variables']);
            $nextCols = array_values(array_unique(array_merge($liveStore['variableCollections'], $prunedDuringReplace['variableCollections'])));
            if ($changed || count($nextCols) !== count($liveStore['variableCollections'])) {
                $this->runtime->saveVariables($nextVar, $nextCols);
            }
        }
    }

    /**
     * @param list<array<string, mixed>>                              $liveRecords
     * @param list<array{index: int, record: array<string, mixed>}>   $prunedEntries
     * @return array{0: list<array<string, mixed>>, 1: bool}
     */
    private function reinsertRecordsAtOriginalIndices(array $liveRecords, array $prunedEntries): array
    {
        $existingIds = [];
        foreach ($liveRecords as $rec) {
            if (is_string($rec['id'] ?? null) && $rec['id'] !== '') {
                $existingIds[$rec['id']] = true;
            }
        }

        $sorted = $prunedEntries;
        usort($sorted, static fn (array $a, array $b): int => $a['index'] <=> $b['index']);

        $next = $liveRecords;
        $changed = false;
        foreach ($sorted as $entry) {
            $rec = $entry['record'];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id === '' || isset($existingIds[$id])) {
                continue;
            }
            $insertAt = max(0, min($entry['index'], count($next)));
            array_splice($next, $insertAt, 0, [$rec]);
            $existingIds[$id] = true;
            $changed = true;
        }

        return [$next, $changed];
    }

    /**
     * @return array<string, true>
     */
    private function extractHtmlClassNames(string $html): array
    {
        $classes = [];
        if (preg_match_all('/\bclass\s*=\s*(?:"([^"]*)"|\'([^\']*)\')/i', $html, $matches, PREG_SET_ORDER)) {
            foreach ($matches as $m) {
                $raw = ($m[1] !== '') ? $m[1] : ($m[2] ?? '');
                foreach (preg_split('/\s+/', trim($raw)) ?: [] as $token) {
                    if ($token !== '') {
                        $classes[$token] = true;
                    }
                }
            }
        }
        return $classes;
    }

    /**
     * @param array<string, mixed> $node
     * @return array{selectors: array<string, true>, variables: array<string, true>}
     */
    private function extractTreeSelectorAndVariableRefs(array $node): array
    {
        $refs = ['selectors' => [], 'variables' => []];
        $this->collectTreeRefsRecursive($node, $refs);
        return $refs;
    }

    /**
     * @param array<string, mixed> $node
     * @param array{selectors: array<string, true>, variables: array<string, true>} $refs
     */
    private function collectTreeRefsRecursive(array $node, array &$refs): void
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
            $json = wp_json_encode($props);
            if (is_string($json) && preg_match_all('/\{var-([^}]+)\}/', $json, $varMatches)) {
                foreach ($varMatches[1] as $varId) {
                    $refs['variables'][$varId] = true;
                }
            }
        }
        foreach (is_array($node['children'] ?? null) ? $node['children'] : [] as $child) {
            if (is_array($child)) {
                $this->collectTreeRefsRecursive($child, $refs);
            }
        }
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
            return preg_match('/@keyframes\s+' . preg_quote($kfName, '/') . '(?![A-Za-z0-9_-])/', $css) === 1;
        }
        if (preg_match('/^[A-Za-z_-][A-Za-z0-9_-]*$/', $name) === 1) {
            return preg_match('/(?:\.|@keyframes\s+)' . preg_quote($name, '/') . '(?![A-Za-z0-9_-])/', $css) === 1;
        }
        return str_contains($css, $name);
    }

    private function textReferencesCssVariable(string $text, string $name): bool
    {
        if ($text === '' || $name === '') {
            return false;
        }
        $cssVar = str_starts_with($name, '--') ? $name : '--' . $name;
        return preg_match('/' . preg_quote($cssVar, '/') . '(?![A-Za-z0-9_-])/', $text) === 1;
    }

    /**
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $before
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $after
     * @param array<string, string> $selectorCssHashes
     * @return array{
     *     createdSelectors: list<array{id: string, name: string, hash: string, cssHash?: string}>,
     *     overwrittenSelectors: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdSelectorCollections: list<string>,
     *     createdVariables: list<array{id: string, name: string, hash: string}>,
     *     overwrittenVariables: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdVariableCollections: list<string>
     * }
     */
    private function computeDesignStoreDiff(array $before, array $after, array $selectorCssHashes = []): array
    {
        [$createdSel, $overwrittenSel] = $this->diffRecordLists($before['selectors'], $after['selectors'], 'name');
        if ($selectorCssHashes !== []) {
            foreach ($createdSel as $idx => $entry) {
                if (isset($selectorCssHashes[$entry['name']])) {
                    $createdSel[$idx]['cssHash'] = $selectorCssHashes[$entry['name']];
                }
            }
        }
        [$createdVar, $overwrittenVar] = $this->diffRecordLists($before['variables'], $after['variables'], 'cssVariableName');

        return [
            'createdSelectors' => $createdSel,
            'overwrittenSelectors' => $overwrittenSel,
            'createdSelectorCollections' => array_values(array_diff($after['selectorCollections'], $before['selectorCollections'])),
            'createdVariables' => $createdVar,
            'overwrittenVariables' => $overwrittenVar,
            'createdVariableCollections' => array_values(array_diff($after['variableCollections'], $before['variableCollections'])),
        ];
    }

    /**
     * @param list<array<string, mixed>> $before
     * @param list<array<string, mixed>> $after
     * @return array{0: list<array{id: string, name: string, hash: string}>, 1: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>}
     */
    private function diffRecordLists(array $before, array $after, string $nameField): array
    {
        $beforeById = [];
        $beforeHashes = [];
        foreach ($before as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id !== '') {
                $beforeById[$id] = $rec;
                $beforeHashes[$id] = ImportJournal::hashValue($rec);
            }
        }

        $created = [];
        $overwritten = [];
        foreach ($after as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id === '') {
                continue;
            }
            $name = is_string($rec[$nameField] ?? null) ? $rec[$nameField] : $id;
            $afterHash = ImportJournal::hashValue($rec);

            if (!isset($beforeById[$id])) {
                $created[] = ['id' => $id, 'name' => $name, 'hash' => $afterHash];
            } elseif ($afterHash !== $beforeHashes[$id]) {
                $overwritten[] = ['id' => $id, 'name' => $name, 'previous' => $beforeById[$id], 'afterHash' => $afterHash];
            }
        }

        return [$created, $overwritten];
    }

    /**
     * @param array<string, mixed>      $diff
     * @param list<string>              $notices
     * @param int                       $postId
     * @param array<string, mixed>|null $remainingPostTree
     * @param bool                      $checkCrossPostRefs
     * @param list<string>|null         $removedSelectorNamesOut
     * @param list<string>|null         $removedVariableNamesOut
     * @param bool|null                 $storeChangedOut
     * @param list<int>                 $excludePostIds
     * @return array<string, int>
     */
    private function revertDesignStoreDiff(
        array $diff,
        array &$notices,
        int $postId = 0,
        ?array $remainingPostTree = null,
        bool $checkCrossPostRefs = false,
        ?array &$removedSelectorNamesOut = null,
        ?array &$removedVariableNamesOut = null,
        ?bool &$storeChangedOut = null,
        array $excludePostIds = []
    ): array {
        $createdSel = is_array($diff['createdSelectors'] ?? null) ? $diff['createdSelectors'] : [];
        $overwrittenSel = is_array($diff['overwrittenSelectors'] ?? null) ? $diff['overwrittenSelectors'] : [];
        $createdSelCols = is_array($diff['createdSelectorCollections'] ?? null) ? $diff['createdSelectorCollections'] : [];
        $createdVar = is_array($diff['createdVariables'] ?? null) ? $diff['createdVariables'] : [];
        $overwrittenVar = is_array($diff['overwrittenVariables'] ?? null) ? $diff['overwrittenVariables'] : [];
        $createdVarCols = is_array($diff['createdVariableCollections'] ?? null) ? $diff['createdVariableCollections'] : [];

        $stats = [
            'removedSelectors' => 0, 'restoredSelectors' => 0, 'keptEditedSelectors' => 0,
            'removedVariables' => 0, 'restoredVariables' => 0, 'keptEditedVariables' => 0,
        ];

        $hasSel = $createdSel !== [] || $overwrittenSel !== [] || $createdSelCols !== [];
        $hasVar = $createdVar !== [] || $overwrittenVar !== [] || $createdVarCols !== [];
        if (!$hasSel && !$hasVar) {
            return $stats;
        }

        $liveStore = $this->runtime->readDesignStore();

        $allJournals = [];
        $otherUsers = ['selectors' => [], 'variables' => []];
        $otherTreeRefs = ['selectors' => [], 'variables' => []];
        $samePostRefs = ['selectors' => [], 'variables' => []];
        /** @var array<int, array<string, mixed>> $updatedJournals */
        $updatedJournals = [];
        /** @var array<int, array<string, mixed>> $unusedBackups */
        $unusedBackups = [];

        if ($checkCrossPostRefs) {
            $excludedIds = $excludePostIds !== []
                ? $excludePostIds
                : ($postId > 0 ? [$postId] : []);
            $allJournals = $this->journal->readAllCompleted();
            $otherUsers = $this->indexOtherPostJournalUsers($excludedIds, $allJournals);

            if (is_array($remainingPostTree) && is_array($remainingPostTree['root'] ?? null)) {
                $samePostRefs = $this->extractTreeSelectorAndVariableRefs($remainingPostTree['root']);
            }

            $selNeedles = [];
            foreach ($createdSel as $e) {
                if (is_array($e)) {
                    if (is_string($e['id'] ?? null) && $e['id'] !== '') {
                        $selNeedles[] = $e['id'];
                    }
                    if (is_string($e['name'] ?? null) && $e['name'] !== '') {
                        $selNeedles[] = $e['name'];
                    }
                }
            }
            $varNeedles = [];
            foreach ($createdVar as $e) {
                if (is_array($e)) {
                    if (is_string($e['id'] ?? null) && $e['id'] !== '') {
                        $varNeedles[] = $e['id'];
                    }
                    if (is_string($e['name'] ?? null) && $e['name'] !== '') {
                        $varNeedles[] = $e['name'];
                    }
                }
            }
            if ($selNeedles !== [] || $varNeedles !== []) {
                $treeExcludePostId = count($excludedIds) === 1 ? $excludedIds[0] : $postId;
                $otherTreeRefs = $this->runtime->findReferencedDesignTokensInOtherTrees(
                    $treeExcludePostId,
                    array_values(array_unique($selNeedles)),
                    array_values(array_unique($varNeedles))
                );
            }
        }

        $survivingSelectors = $liveStore['selectors'];
        $savedSelectors = false;
        if ($hasSel) {
            /** @var list<string> $removedSelNames */
            $removedSelNames = [];
            [$nextSel, $changed, $stats['removedSelectors'], $stats['restoredSelectors'], $stats['keptEditedSelectors']]
                = $this->applySelectiveRecordRevert(
                    $liveStore['selectors'],
                    $createdSel,
                    $overwrittenSel,
                    $createdSelCols,
                    'selector',
                    'name',
                    $checkCrossPostRefs,
                    $otherUsers['selectors'],
                    $otherTreeRefs['selectors'],
                    $samePostRefs['selectors'],
                    $allJournals,
                    $updatedJournals,
                    $unusedBackups,
                    $notices,
                    $removedSelNames
                );
            if ($removedSelectorNamesOut !== null && $removedSelNames !== []) {
                foreach ($removedSelNames as $removedSelName) {
                    $removedSelectorNamesOut[] = $removedSelName;
                }
            }
            $survivingSelectors = $nextSel;
            [$nextCols, $colChanged] = $this->pruneUnusedCollections($liveStore['selectorCollections'], $createdSelCols, $nextSel);
            if ($changed || $colChanged) {
                $this->runtime->saveSelectors($nextSel, $nextCols);
                $savedSelectors = true;
                if ($storeChangedOut !== null) {
                    $storeChangedOut = true;
                }
            }
        }

        if ($checkCrossPostRefs && $hasVar && $survivingSelectors !== []) {
            $survivingSelJson = wp_json_encode($survivingSelectors);
            $survivingSelJsonStr = is_string($survivingSelJson) ? $survivingSelJson : '';
            if ($survivingSelJsonStr !== '') {
                foreach ($createdVar as $entry) {
                    if (!is_array($entry)) {
                        continue;
                    }
                    $vId = is_string($entry['id'] ?? null) ? $entry['id'] : '';
                    $vName = is_string($entry['name'] ?? null) ? $entry['name'] : '';
                    if (($vId !== '' || $vName !== '') && $this->variableJsonReferencesVariable($survivingSelJsonStr, $vId, $vName)) {
                        if ($vId !== '') {
                            $otherTreeRefs['variables'][$vId] = true;
                        }
                        if ($vName !== '') {
                            $otherTreeRefs['variables'][$vName] = true;
                        }
                    }
                }
            }
        }

        if ($hasVar) {
            /** @var list<string> $removedVarNames */
            $removedVarNames = [];
            [$nextVar, $changed, $stats['removedVariables'], $stats['restoredVariables'], $stats['keptEditedVariables']]
                = $this->applySelectiveRecordRevert(
                    $liveStore['variables'],
                    $createdVar,
                    $overwrittenVar,
                    $createdVarCols,
                    'variable',
                    'cssVariableName',
                    $checkCrossPostRefs,
                    $otherUsers['variables'],
                    $otherTreeRefs['variables'],
                    $samePostRefs['variables'],
                    $allJournals,
                    $updatedJournals,
                    $unusedBackups,
                    $notices,
                    $removedVarNames
                );
            if ($removedVariableNamesOut !== null && $removedVarNames !== []) {
                foreach ($removedVarNames as $removedVarName) {
                    $removedVariableNamesOut[] = $removedVarName;
                }
            }
            [$nextCols, $colChanged] = $this->pruneUnusedCollections($liveStore['variableCollections'], $createdVarCols, $nextVar);
            if ($changed || $colChanged) {
                try {
                    $this->runtime->saveVariables($nextVar, $nextCols);
                } catch (Throwable $e) {
                    if ($savedSelectors) {
                        try {
                            $this->runtime->saveSelectors($liveStore['selectors'], $liveStore['selectorCollections']);
                        } catch (Throwable) {
                            // Best-effort rollback.
                        }
                    }
                    throw $e;
                }
                if ($storeChangedOut !== null) {
                    $storeChangedOut = true;
                }
            }
        }

        foreach ($updatedJournals as $recipientPostId => $recipientRecord) {
            $this->journal->saveCompleted($recipientPostId, $recipientRecord);
        }

        return $stats;
    }

    /**
     * @param list<array<string, mixed>>       $liveRecords
     * @param list<mixed>                      $created
     * @param list<mixed>                      $overwritten
     * @param list<mixed>                      $createdCols
     * @param array<string, list<int>>         $otherJournalUsers
     * @param array<string, true>              $otherTreeRefs
     * @param array<string, true>              $samePostRefs
     * @param array<int, array<string, mixed>> $allJournals
     * @param array<int, array<string, mixed>> $updatedJournals
     * @param array<int, array<string, mixed>> $transferredBackups
     * @param list<string>                     $notices
     * @param list<string>|null                $removedNamesOut
     * @return array{0: list<array<string, mixed>>, 1: bool, 2: int, 3: int, 4: int}
     */
    private function applySelectiveRecordRevert(
        array $liveRecords,
        array $created,
        array $overwritten,
        array $createdCols,
        string $kind,
        string $nameField,
        bool $checkCrossPostRefs,
        array $otherJournalUsers,
        array $otherTreeRefs,
        array $samePostRefs,
        array $allJournals,
        array &$updatedJournals,
        array &$transferredBackups,
        array &$notices,
        ?array &$removedNamesOut = null
    ): array {
        $createdMap = [];
        foreach ($created as $e) {
            if (is_array($e) && is_string($e['id'] ?? null) && isset($e['hash'])) {
                $createdMap[$e['id']] = $e;
            }
        }
        $overwrittenMap = [];
        foreach ($overwritten as $e) {
            if (is_array($e) && is_string($e['id'] ?? null) && is_array($e['previous'] ?? null) && isset($e['afterHash'])) {
                $overwrittenMap[$e['id']] = $e;
            }
        }

        $createdColsList = array_values(array_filter($createdCols, static fn (mixed $c): bool => is_string($c) && $c !== ''));

        $next = [];
        $changed = false;
        $removed = 0;
        $restored = 0;
        $keptEdited = 0;

        foreach ($liveRecords as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id !== '' && isset($createdMap[$id])) {
                $entry = $createdMap[$id];
                $liveName = is_string($rec[$nameField] ?? null) && $rec[$nameField] !== ''
                    ? $rec[$nameField]
                    : (is_string($entry['name'] ?? null) ? $entry['name'] : '');

                if ($checkCrossPostRefs) {
                    $otherUserPostIds = array_values(array_unique(array_merge(
                        $otherJournalUsers[$id] ?? [],
                        $liveName !== '' ? ($otherJournalUsers[$liveName] ?? []) : []
                    )));
                    if ($otherUserPostIds !== []) {
                        $transferEntry = ['id' => $id, 'name' => $liveName, 'hash' => (string) $entry['hash']];
                        if (is_string($entry['cssHash'] ?? null) && $entry['cssHash'] !== '') {
                            $transferEntry['cssHash'] = $entry['cssHash'];
                        }
                        $recCol = is_string($rec['collection'] ?? null) && in_array($rec['collection'], $createdColsList, true)
                            ? $rec['collection']
                            : null;
                        $this->transferRecordOwnershipToPost(
                            $kind,
                            $otherUserPostIds,
                            $transferEntry,
                            $recCol,
                            $allJournals,
                            $updatedJournals,
                            $transferredBackups
                        );
                        $next[] = $rec;
                        continue;
                    }

                    if (
                        isset($otherTreeRefs[$id])
                        || ($liveName !== '' && isset($otherTreeRefs[$liveName]))
                        || isset($samePostRefs[$id])
                        || ($liveName !== '' && isset($samePostRefs[$liveName]))
                    ) {
                        $notices[] = sprintf('kept %s %s (still referenced)', $kind, $liveName !== '' ? $liveName : $id);
                        $next[] = $rec;
                        continue;
                    }
                }

                if (ImportJournal::hashValue($rec) === (string) $entry['hash']) {
                    $changed = true;
                    $removed++;
                    if ($removedNamesOut !== null && $liveName !== '') {
                        $removedNamesOut[] = $liveName;
                    }
                    continue;
                }
                $keptEdited++;
                $notices[] = sprintf('kept edited %s %s', $kind, $liveName !== '' ? $liveName : $id);
                $next[] = $rec;
                continue;
            }
            if ($id !== '' && isset($overwrittenMap[$id])) {
                $entry = $overwrittenMap[$id];
                if (ImportJournal::hashValue($rec) === (string) $entry['afterHash']) {
                    $changed = true;
                    $restored++;
                    $next[] = $entry['previous'];
                    continue;
                }
                $keptEdited++;
                $notices[] = sprintf('kept edited %s %s', $kind, is_string($entry['name'] ?? null) && $entry['name'] !== '' ? $entry['name'] : $id);
                $next[] = $rec;
                continue;
            }
            $next[] = $rec;
        }

        return [$next, $changed, $removed, $restored, $keptEdited];
    }

    /**
     * Extract canonicalized CSS hashes per selector name (and `@keyframes` name)
     * from sanitized dialect CSS using CssTokenizer so pre-write conflict checks
     * can tell identical reusable selectors from conflicting different ones.
     *
     * @return array<string, string>
     */
    private function extractSelectorCssHashes(string $dialectCss): array
    {
        if (trim($dialectCss) === '') {
            return [];
        }

        $rulesByName = [];
        $tokenizer = new CssTokenizer($dialectCss);
        $this->collectSelectorRulesFromTokenizer($tokenizer, '', $rulesByName);

        $hashes = [];
        foreach ($rulesByName as $name => $rules) {
            $hashes[$name] = ImportJournal::hashValue($rules);
        }

        return $hashes;
    }

    /**
     * @param array<string, list<string>> $rulesByName
     */
    private function collectSelectorRulesFromTokenizer(CssTokenizer $tokenizer, string $mediaScope, array &$rulesByName): void
    {
        while (($tok = $tokenizer->peek()) !== null) {
            $type = $tok['type'];
            if ($type === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                return;
            }
            if ($type === CssTokenizer::T_WS || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_CDO || $type === CssTokenizer::T_CDC) {
                $tokenizer->next();
                continue;
            }
            if ($type === CssTokenizer::T_AT) {
                $atTok = $tokenizer->next();
                $atName = $atTok !== null ? $atTok['value'] : '';
                [$preludeTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
                if ($delim !== CssTokenizer::T_LBRACE) {
                    if ($delim === CssTokenizer::T_SEMI) {
                        $tokenizer->next();
                    }
                    continue;
                }
                $tokenizer->next();
                $preludeCanonical = $this->canonicalizeTokens($preludeTokens);
                if ($atName === 'keyframes' || str_ends_with($atName, '-keyframes')) {
                    $body = $this->readBlockBodyCanonical($tokenizer);
                    $kfName = '';
                    foreach ($preludeTokens as $pt) {
                        if ($pt['type'] === CssTokenizer::T_IDENT || $pt['type'] === CssTokenizer::T_STRING) {
                            $kfName = $pt['value'];
                            break;
                        }
                    }
                    if ($kfName !== '') {
                        $canonical = '@keyframes ' . $kfName . '{' . $body . '}';
                        $rulesByName[$kfName][] = $canonical;
                        $rulesByName['@keyframes ' . $kfName][] = $canonical;
                    }
                } elseif ($atName === 'media') {
                    $this->collectSelectorRulesFromTokenizer($tokenizer, $preludeCanonical, $rulesByName);
                } else {
                    $this->readBlockBodyCanonical($tokenizer);
                }
                continue;
            }

            [$selTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
            if ($delim !== CssTokenizer::T_LBRACE) {
                if ($delim === CssTokenizer::T_SEMI) {
                    $tokenizer->next();
                }
                continue;
            }
            $tokenizer->next();
            $bodyCanonical = $this->readBlockBodyCanonical($tokenizer);
            $selCanonical = $this->canonicalizeTokens($selTokens);

            $rootClass = null;
            for ($i = 0, $cnt = count($selTokens); $i < $cnt; $i++) {
                if ($selTokens[$i]['type'] === CssTokenizer::T_WS) {
                    continue;
                }
                if ($selTokens[$i]['type'] === CssTokenizer::T_DELIM && $selTokens[$i]['raw'] === '.' && $i + 1 < $cnt && $selTokens[$i + 1]['type'] === CssTokenizer::T_IDENT) {
                    $rootClass = $selTokens[$i + 1]['value'];
                }
                break;
            }

            if ($rootClass !== null && $rootClass !== '') {
                $rulesByName[$rootClass][] = $mediaScope . '|' . $selCanonical . '{' . $bodyCanonical . '}';
            }
        }
    }

    /**
     * @return array{0: list<array{type: string, raw: string, value: string}>, 1: string}
     */
    private function readTokensUntilBlockOrSemi(CssTokenizer $tokenizer): array
    {
        $tokens = [];
        $paren = 0;
        $bracket = 0;
        while (($tok = $tokenizer->peek()) !== null) {
            $type = $tok['type'];
            if ($paren === 0 && $bracket === 0 && ($type === CssTokenizer::T_LBRACE || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_RBRACE)) {
                return [$tokens, $type];
            }
            $tokenizer->next();
            if ($type === CssTokenizer::T_LPAREN || $type === CssTokenizer::T_FUNCTION) {
                $paren++;
            } elseif ($type === CssTokenizer::T_RPAREN && $paren > 0) {
                $paren--;
            } elseif ($type === CssTokenizer::T_LBRACKET) {
                $bracket++;
            } elseif ($type === CssTokenizer::T_RBRACKET && $bracket > 0) {
                $bracket--;
            }
            $tokens[] = $tok;
        }
        return [$tokens, ''];
    }

    private function readBlockBodyCanonical(CssTokenizer $tokenizer): string
    {
        $depth = 1;
        $tokens = [];
        while (($tok = $tokenizer->next()) !== null) {
            if ($tok['type'] === CssTokenizer::T_LBRACE) {
                $depth++;
            } elseif ($tok['type'] === CssTokenizer::T_RBRACE) {
                $depth--;
                if ($depth === 0) {
                    break;
                }
            }
            $tokens[] = $tok;
        }
        return $this->canonicalizeTokens($tokens);
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function canonicalizeTokens(array $tokens): string
    {
        $out = '';
        $prevWs = false;
        foreach ($tokens as $tok) {
            if ($tok['type'] === CssTokenizer::T_WS) {
                if (!$prevWs && $out !== '') {
                    $out .= ' ';
                    $prevWs = true;
                }
                continue;
            }
            $out .= $tok['raw'];
            $prevWs = false;
        }
        return trim($out);
    }

    /**
     * Pre-write analysis of existing site selectors matching incoming CSS rules:
     * - Same plugin-created selector name + payload signature equal to the creation
     *   signature => reuse the site's current version untouched (even if edited by the
     *   user) and list edited ones so the caller reports them clearly.
     * - Same name + different payload signature and not exclusively owned by this post
     *   => conflict (real collision).
     * - Names not created by this plugin => conflict.
     *
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $beforeStore
     * @param array<string, string>                                                $incomingCssHashes
     * @param array<string, mixed>|null                                            $previousCompleted
     * @param array<int, array<string, mixed>>                                     $allJournals
     * @param array<string, array{id: string, hash: string, cssHash: string, createdByPostId?: int}> $selectorRegistry
     * @return array{conflicts: list<string>, reusedNames: list<string>, reusedEditedNames: list<string>}
     */
    private function analyzeExistingSelectors(
        int $targetPostId,
        array $beforeStore,
        array $incomingCssHashes,
        ?array $previousCompleted,
        array $allJournals,
        array $selectorRegistry
    ): array {
        if ($incomingCssHashes === [] || $beforeStore['selectors'] === []) {
            return ['conflicts' => [], 'reusedNames' => [], 'reusedEditedNames' => []];
        }

        $thisPostOwnedIds = [];
        if ($targetPostId > 0 && is_array($previousCompleted)) {
            foreach (is_array($previousCompleted['createdSelectors'] ?? null) ? $previousCompleted['createdSelectors'] : [] as $entry) {
                if (is_array($entry) && is_string($entry['id'] ?? null) && $entry['id'] !== '') {
                    $thisPostOwnedIds[$entry['id']] = true;
                }
            }
        }

        $otherUsers = $this->indexOtherPostJournalUsers($targetPostId, $allJournals)['selectors'];

        /** @var array<string, array{hash: string, cssHash: string}> $pluginKnownById */
        $pluginKnownById = [];
        /** @var array<string, array{hash: string, cssHash: string}> $pluginKnownByName */
        $pluginKnownByName = [];

        foreach ($selectorRegistry as $regName => $regEntry) {
            $pluginKnownById[$regEntry['id']] = [
                'hash' => $regEntry['hash'],
                'cssHash' => $regEntry['cssHash'],
            ];
            $pluginKnownByName[$regName] = [
                'hash' => $regEntry['hash'],
                'cssHash' => $regEntry['cssHash'],
            ];
        }

        foreach ($allJournals as $journalRec) {
            foreach (is_array($journalRec['createdSelectors'] ?? null) ? $journalRec['createdSelectors'] : [] as $entry) {
                if (
                    is_array($entry)
                    && is_string($entry['id'] ?? null) && $entry['id'] !== ''
                    && is_string($entry['hash'] ?? null) && $entry['hash'] !== ''
                    && is_string($entry['cssHash'] ?? null) && $entry['cssHash'] !== ''
                ) {
                    $sig = [
                        'hash' => $entry['hash'],
                        'cssHash' => $entry['cssHash'],
                    ];
                    $pluginKnownById[$entry['id']] = $sig;
                    $entryName = is_string($entry['name'] ?? null) ? $entry['name'] : '';
                    if ($entryName !== '') {
                        $pluginKnownByName[$entryName] = $sig;
                    }
                }
            }
        }

        $conflicts = [];
        $reusedNames = [];
        $reusedEditedNames = [];

        foreach ($beforeStore['selectors'] as $sel) {
            $selId = is_string($sel['id'] ?? null) ? $sel['id'] : '';
            $selName = is_string($sel['name'] ?? null) ? $sel['name'] : '';
            if ($selId === '' || $selName === '' || !isset($incomingCssHashes[$selName])) {
                continue;
            }

            $incomingHash = $incomingCssHashes[$selName];
            $known = $pluginKnownById[$selId] ?? ($pluginKnownByName[$selName] ?? null);

            // Same plugin-created selector name + creation CSS signature matches incoming payload
            // => reuse the site's current version untouched so user edits always win.
            if ($known !== null && $known['cssHash'] !== '' && $known['cssHash'] === $incomingHash) {
                $reusedNames[] = $selName;
                if (ImportJournal::hashValue($sel) !== $known['hash']) {
                    $reusedEditedNames[] = $selName;
                }
                continue;
            }

            // Different payload signature: only allowed if exclusively owned by this post.
            $exclusivelyOwned = $targetPostId > 0
                && isset($thisPostOwnedIds[$selId])
                && empty($otherUsers[$selId])
                && empty($otherUsers[$selName]);
            if ($exclusivelyOwned) {
                continue;
            }

            $conflicts[] = $selName;
        }

        return [
            'conflicts' => array_values(array_unique($conflicts)),
            'reusedNames' => array_values(array_unique($reusedNames)),
            'reusedEditedNames' => array_values(array_unique($reusedEditedNames)),
        ];
    }

    /**
     * Strip dialect CSS rules belonging to reused selectors (including inside `@media`
     * blocks and matching `@keyframes`) before passing `<style>` to Oxygen's importer
     * so existing (possibly user-edited) site selectors remain untouched.
     *
     * @param list<string> $reusedNames
     */
    private function stripSelectorRulesFromCss(string $dialectCss, array $reusedNames): string
    {
        if (trim($dialectCss) === '' || $reusedNames === []) {
            return $dialectCss;
        }
        $reusedSet = array_fill_keys($reusedNames, true);
        $tokenizer = new CssTokenizer($dialectCss);
        return trim($this->filterCssStatementsExcludingSelectors($tokenizer, $reusedSet));
    }

    /**
     * @param array<string, true> $excludedNames
     */
    private function filterCssStatementsExcludingSelectors(CssTokenizer $tokenizer, array $excludedNames): string
    {
        $out = [];
        while (($tok = $tokenizer->peek()) !== null) {
            $type = $tok['type'];
            if ($type === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                break;
            }
            if ($type === CssTokenizer::T_WS || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_CDO || $type === CssTokenizer::T_CDC) {
                $tokenizer->next();
                continue;
            }
            if ($type === CssTokenizer::T_AT) {
                $atTok = $tokenizer->next();
                $atRaw = $atTok !== null ? $atTok['raw'] : '';
                $atName = $atTok !== null ? $atTok['value'] : '';
                [$preludeTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
                $preludeRaw = trim($this->joinRawTokens($preludeTokens));
                if ($delim !== CssTokenizer::T_LBRACE) {
                    if ($delim === CssTokenizer::T_SEMI) {
                        $tokenizer->next();
                    }
                    $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . ';';
                    continue;
                }
                $tokenizer->next();
                if ($atName === 'keyframes' || str_ends_with($atName, '-keyframes')) {
                    $bodyRaw = $this->readBlockBodyRaw($tokenizer);
                    $kfName = '';
                    foreach ($preludeTokens as $pt) {
                        if ($pt['type'] === CssTokenizer::T_IDENT || $pt['type'] === CssTokenizer::T_STRING) {
                            $kfName = $pt['value'];
                            break;
                        }
                    }
                    if ($kfName !== '' && (isset($excludedNames[$kfName]) || isset($excludedNames['@keyframes ' . $kfName]))) {
                        continue;
                    }
                    $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . " {\n" . trim($bodyRaw) . "\n}";
                } elseif ($atName === 'media') {
                    $inner = trim($this->filterCssStatementsExcludingSelectors($tokenizer, $excludedNames));
                    if ($inner !== '') {
                        $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . " {\n" . $inner . "\n}";
                    }
                } else {
                    $bodyRaw = $this->readBlockBodyRaw($tokenizer);
                    $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . ' {' . $bodyRaw . '}';
                }
                continue;
            }

            [$selTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
            if ($delim !== CssTokenizer::T_LBRACE) {
                if ($delim === CssTokenizer::T_SEMI) {
                    $tokenizer->next();
                }
                continue;
            }
            $tokenizer->next();
            $bodyRaw = $this->readBlockBodyRaw($tokenizer);

            $rootClass = null;
            for ($i = 0, $cnt = count($selTokens); $i < $cnt; $i++) {
                if ($selTokens[$i]['type'] === CssTokenizer::T_WS) {
                    continue;
                }
                if ($selTokens[$i]['type'] === CssTokenizer::T_DELIM && $selTokens[$i]['raw'] === '.' && $i + 1 < $cnt && $selTokens[$i + 1]['type'] === CssTokenizer::T_IDENT) {
                    $rootClass = $selTokens[$i + 1]['value'];
                }
                break;
            }
            if ($rootClass !== null && isset($excludedNames[$rootClass])) {
                continue;
            }
            $out[] = trim($this->joinRawTokens($selTokens)) . ' {' . $bodyRaw . '}';
        }
        return implode("\n", $out);
    }

    private function readBlockBodyRaw(CssTokenizer $tokenizer): string
    {
        $depth = 1;
        $raw = '';
        while (($tok = $tokenizer->next()) !== null) {
            if ($tok['type'] === CssTokenizer::T_LBRACE) {
                $depth++;
            } elseif ($tok['type'] === CssTokenizer::T_RBRACE) {
                $depth--;
                if ($depth === 0) {
                    break;
                }
            }
            $raw .= $tok['raw'];
        }
        return $raw;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function joinRawTokens(array $tokens): string
    {
        $out = '';
        foreach ($tokens as $tok) {
            $out .= $tok['raw'];
        }
        return $out;
    }

    /**
     * Post-write defence in depth: verify Oxygen's importer did not overwrite any
     * existing selector that this post does not exclusively own.
     *
     * @param list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}> $overwrittenSelectors
     * @param array<string, mixed>|null                                                                $previousCompleted
     * @param array<int, array<string, mixed>>                                                         $allJournals
     * @return list<string>
     */
    private function findUnownedOverwrittenSelectors(
        int $postId,
        array $overwrittenSelectors,
        ?array $previousCompleted,
        array $allJournals
    ): array {
        if ($overwrittenSelectors === []) {
            return [];
        }

        $thisPostOwnedIds = [];
        if (is_array($previousCompleted)) {
            foreach (is_array($previousCompleted['createdSelectors'] ?? null) ? $previousCompleted['createdSelectors'] : [] as $entry) {
                if (is_array($entry) && is_string($entry['id'] ?? null) && $entry['id'] !== '') {
                    $thisPostOwnedIds[$entry['id']] = true;
                }
            }
        }
        $otherUsers = $this->indexOtherPostJournalUsers($postId, $allJournals)['selectors'];

        $offenders = [];
        foreach ($overwrittenSelectors as $ov) {
            $id = $ov['id'];
            $name = $ov['name'];
            $exclusivelyOwned = isset($thisPostOwnedIds[$id])
                && empty($otherUsers[$id])
                && empty($otherUsers[$name]);
            if (!$exclusivelyOwned) {
                $offenders[] = $name !== '' ? $name : $id;
            }
        }

        return array_values(array_unique($offenders));
    }

    /**
     * Compute every selector and variable in the design store USED (created or reused)
     * by the current import so cross-post reference tracking knows all active users.
     *
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $store
     * @param array{
     *     createdSelectors: list<array{id: string, name: string, hash: string, cssHash?: string}>,
     *     overwrittenSelectors: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdSelectorCollections: list<string>,
     *     createdVariables: list<array{id: string, name: string, hash: string}>,
     *     overwrittenVariables: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdVariableCollections: list<string>
     * } $diff
     * @param array{node: array<string, mixed>, parentId: int, index: int}|null $markedLoc
     * @return array{selectors: list<array{id: string, name: string}>, variables: list<array{id: string, name: string}>}
     */
    private function computeUsedDesignTokens(
        array $store,
        array $diff,
        SanitizerResult $sanitized,
        ?array $markedLoc
    ): array {
        $htmlClasses = $this->extractHtmlClassNames($sanitized->html);
        $treeRefs = $markedLoc !== null
            ? $this->extractTreeSelectorAndVariableRefs($markedLoc['node'])
            : ['selectors' => [], 'variables' => []];
        $combinedCss = $sanitized->css . "\n" . $sanitized->leftoverCss;

        $createdSelIds = [];
        foreach ($diff['createdSelectors'] as $entry) {
            $createdSelIds[$entry['id']] = true;
        }
        $usedSelectors = [];
        $usedSelectorRecords = [];
        foreach ($store['selectors'] as $sel) {
            $id = is_string($sel['id'] ?? null) ? $sel['id'] : '';
            $name = is_string($sel['name'] ?? null) ? $sel['name'] : '';
            if ($id === '' && $name === '') {
                continue;
            }
            $isUsed = ($id !== '' && isset($createdSelIds[$id]))
                || ($id !== '' && isset($treeRefs['selectors'][$id]))
                || ($name !== '' && isset($treeRefs['selectors'][$name]))
                || ($name !== '' && isset($htmlClasses[$name]))
                || ($name !== '' && $this->cssReferencesSelector($combinedCss, $name));
            if ($isUsed) {
                $usedSelectors[] = ['id' => $id, 'name' => $name];
                $usedSelectorRecords[] = $sel;
            }
        }

        $createdVarIds = [];
        foreach ($diff['createdVariables'] as $entry) {
            $createdVarIds[$entry['id']] = true;
        }
        $usedSelJson = wp_json_encode($usedSelectorRecords);
        $varSearchText = $combinedCss . "\n" . $sanitized->html . "\n" . (is_string($usedSelJson) ? $usedSelJson : '');

        $usedVariables = [];
        foreach ($store['variables'] as $var) {
            $id = is_string($var['id'] ?? null) ? $var['id'] : '';
            $name = is_string($var['cssVariableName'] ?? null) ? $var['cssVariableName'] : '';
            if ($id === '' && $name === '') {
                continue;
            }
            $isUsed = ($id !== '' && isset($createdVarIds[$id]))
                || ($id !== '' && isset($treeRefs['variables'][$id]))
                || ($id !== '' && str_contains($varSearchText, '{var-' . $id . '}'))
                || ($name !== '' && $this->textReferencesCssVariable($varSearchText, $name));
            if ($isUsed) {
                $usedVariables[] = ['id' => $id, 'name' => $name];
            }
        }

        return ['selectors' => $usedSelectors, 'variables' => $usedVariables];
    }

    /**
     * Index every selector/variable ID and name used or owned by any completed journal
     * other than `$excludePostId` (a single post ID or list of post IDs).
     *
     * @param int|list<int>                    $excludePostId
     * @param array<int, array<string, mixed>> $allJournals
     * @return array{selectors: array<string, list<int>>, variables: array<string, list<int>>}
     */
    private function indexOtherPostJournalUsers(int|array $excludePostId, array $allJournals): array
    {
        $excluded = array_fill_keys(
            array_filter(is_array($excludePostId) ? $excludePostId : [$excludePostId], static fn (int $pid): bool => $pid > 0),
            true
        );

        $selUsers = [];
        $varUsers = [];

        foreach ($allJournals as $otherPostId => $record) {
            if (isset($excluded[$otherPostId])) {
                continue;
            }
            foreach (['createdSelectors', 'usedSelectors'] as $field) {
                foreach (is_array($record[$field] ?? null) ? $record[$field] : [] as $entry) {
                    if (!is_array($entry)) {
                        continue;
                    }
                    $id = is_string($entry['id'] ?? null) ? $entry['id'] : '';
                    $name = is_string($entry['name'] ?? null) ? $entry['name'] : '';
                    if ($id !== '') {
                        $selUsers[$id][] = $otherPostId;
                    }
                    if ($name !== '') {
                        $selUsers[$name][] = $otherPostId;
                    }
                }
            }
            foreach (['createdVariables', 'usedVariables'] as $field) {
                foreach (is_array($record[$field] ?? null) ? $record[$field] : [] as $entry) {
                    if (!is_array($entry)) {
                        continue;
                    }
                    $id = is_string($entry['id'] ?? null) ? $entry['id'] : '';
                    $name = is_string($entry['name'] ?? null) ? $entry['name'] : '';
                    if ($id !== '') {
                        $varUsers[$id][] = $otherPostId;
                    }
                    if ($name !== '') {
                        $varUsers[$name][] = $otherPostId;
                    }
                }
            }
        }

        return ['selectors' => $selUsers, 'variables' => $varUsers];
    }

    /**
     * Transfer ownership of a plugin-created selector or variable to a remaining user
     * post's journal when the creating post is undone or replaced while others still use it.
     *
     * @param list<int>                                                  $candidatePostIds
     * @param array{id: string, name: string, hash: string, cssHash?: string} $recordEntry
     * @param array<int, array<string, mixed>>                           $allJournals
     * @param array<int, array<string, mixed>>                           $updatedJournals
     * @param array<int, array<string, mixed>>                           $transferredBackups
     */
    private function transferRecordOwnershipToPost(
        string $kind,
        array $candidatePostIds,
        array $recordEntry,
        ?string $collectionName,
        array $allJournals,
        array &$updatedJournals,
        array &$transferredBackups
    ): void {
        $createdField = $kind === 'selector' ? 'createdSelectors' : 'createdVariables';
        $colField = $kind === 'selector' ? 'createdSelectorCollections' : 'createdVariableCollections';

        // If another remaining user already owns this ID in its created list, nothing to transfer.
        foreach ($candidatePostIds as $pid) {
            $rec = $updatedJournals[$pid] ?? ($allJournals[$pid] ?? null);
            if (!is_array($rec)) {
                continue;
            }
            foreach (is_array($rec[$createdField] ?? null) ? $rec[$createdField] : [] as $existing) {
                if (is_array($existing) && ($existing['id'] ?? '') === $recordEntry['id']) {
                    return;
                }
            }
        }

        foreach ($candidatePostIds as $recipientPostId) {
            if (!isset($allJournals[$recipientPostId])) {
                continue;
            }
            if (!isset($updatedJournals[$recipientPostId])) {
                $updatedJournals[$recipientPostId] = $allJournals[$recipientPostId];
                $transferredBackups[$recipientPostId] = $allJournals[$recipientPostId];
            }
            $createdList = is_array($updatedJournals[$recipientPostId][$createdField] ?? null)
                ? $updatedJournals[$recipientPostId][$createdField]
                : [];
            $createdList[] = $recordEntry;
            $updatedJournals[$recipientPostId][$createdField] = $createdList;

            if ($collectionName !== null && $collectionName !== '') {
                $cols = is_array($updatedJournals[$recipientPostId][$colField] ?? null)
                    ? $updatedJournals[$recipientPostId][$colField]
                    : [];
                if (!in_array($collectionName, $cols, true)) {
                    $cols[] = $collectionName;
                    $updatedJournals[$recipientPostId][$colField] = $cols;
                }
            }
            return;
        }
    }

    /**
     * @param list<string>               $liveCollections
     * @param list<mixed>                $createdCollections
     * @param list<array<string, mixed>> $remainingRecords
     * @return array{0: list<string>, 1: bool}
     */
    private function pruneUnusedCollections(array $liveCollections, array $createdCollections, array $remainingRecords): array
    {
        if ($createdCollections === []) {
            return [$liveCollections, false];
        }
        $used = [];
        foreach ($remainingRecords as $rec) {
            if (is_string($rec['collection'] ?? null) && $rec['collection'] !== '') {
                $used[$rec['collection']] = true;
            }
        }
        $removable = [];
        foreach ($createdCollections as $col) {
            if (is_string($col) && $col !== '' && !isset($used[$col])) {
                $removable[$col] = true;
            }
        }
        if ($removable === []) {
            return [$liveCollections, false];
        }
        $next = array_values(array_filter($liveCollections, static fn (string $c): bool => !isset($removable[$c])));
        return [$next, count($next) !== count($liveCollections)];
    }

    private function stampImportMarker(string $html, string $importId, bool $needsContainerWrapper): string
    {
        $doc = new DOMDocument('1.0', 'UTF-8');
        $doc->substituteEntities = false;
        $doc->preserveWhiteSpace = true;
        $doc->formatOutput = false;

        $prev = libxml_use_internal_errors(true);
        try {
            $doc->loadHTML(
                '<?xml encoding="UTF-8"?><!DOCTYPE html><html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"></head><body>' . $html . '</body></html>',
                LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING
            );
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
        }

        $bodies = $doc->getElementsByTagName('body');
        if ($bodies->length === 0 || !$bodies->item(0) instanceof DOMElement) {
            return '<div ' . self::IMPORT_MARKER_ATTRIBUTE . '="' . $importId . '">' . $html . '</div>';
        }

        $body = $bodies->item(0);
        $meaningful = [];
        foreach ($body->childNodes as $child) {
            if ($child instanceof DOMText && trim($child->wholeText) === '') {
                continue;
            }
            $meaningful[] = $child;
        }

        if (count($meaningful) === 1 && $meaningful[0] instanceof DOMElement) {
            $rootEl = $meaningful[0];
            $tag = strtolower($rootEl->nodeName);
            $canStamp = $tag !== 'svg' && $tag !== 'iframe'
                && (!$needsContainerWrapper || (isset(self::WRAPPER_CONTAINER_TAGS[$tag]) && $this->elementWillRemainContainer($rootEl)));
            if ($canStamp) {
                $rootEl->setAttribute(self::IMPORT_MARKER_ATTRIBUTE, $importId);
                $serialized = $doc->saveHTML($rootEl);
                return is_string($serialized) ? $serialized : $html;
            }
        }

        $wrapper = $doc->createElement('div');
        $wrapper->setAttribute(self::IMPORT_MARKER_ATTRIBUTE, $importId);
        $children = [];
        foreach ($body->childNodes as $child) {
            $children[] = $child;
        }
        foreach ($children as $child) {
            $wrapper->appendChild($child);
        }
        $serialized = $doc->saveHTML($wrapper);

        return is_string($serialized) ? $serialized : ('<div ' . self::IMPORT_MARKER_ATTRIBUTE . '="' . $importId . '">' . $html . '</div>');
    }

    private function elementWillRemainContainer(DOMElement $element): bool
    {
        $hasText = false;
        $hasElement = false;
        foreach ($element->childNodes as $child) {
            if ($child instanceof DOMText && trim($child->wholeText) !== '') {
                $hasText = true;
            } elseif ($child instanceof DOMElement) {
                $hasElement = true;
                if (isset(self::BLOCK_OR_STANDALONE_TAGS[strtolower($child->nodeName)])) {
                    return true;
                }
            }
        }
        return !$hasText && !$hasElement;
    }

    /**
     * @param array<string, mixed> $parentNode
     * @return array{node: array<string, mixed>, parentId: int, index: int}|null
     */
    private function findMarkedNode(array $parentNode, string $importId): ?array
    {
        if (!is_array($parentNode['children'] ?? null)) {
            return null;
        }
        $parentId = (int) ($parentNode['id'] ?? 1);
        foreach (array_values($parentNode['children']) as $index => $child) {
            if (!is_array($child)) {
                continue;
            }
            if ($this->nodeHasImportMarker($child, $importId)) {
                return ['node' => $child, 'parentId' => $parentId, 'index' => $index];
            }
            $nested = $this->findMarkedNode($child, $importId);
            if ($nested !== null) {
                return $nested;
            }
        }
        return null;
    }

    /**
     * @param array<string, mixed> $parentNode
     */
    private function removeMarkedNode(array &$parentNode, string $importId): bool
    {
        if (!is_array($parentNode['children'] ?? null)) {
            return false;
        }
        $kept = [];
        $removed = false;
        foreach (array_values($parentNode['children']) as $child) {
            if (!is_array($child)) {
                continue;
            }
            if (!$removed && $this->nodeHasImportMarker($child, $importId)) {
                $removed = true;
                continue;
            }
            if (!$removed && $this->removeMarkedNode($child, $importId)) {
                $removed = true;
            }
            $kept[] = $child;
        }
        if ($removed) {
            $parentNode['children'] = $kept;
        }
        return $removed;
    }

    /**
     * @param array<string, mixed> $node
     * @param array<string, mixed> $childNode
     */
    private function appendChildToMarkedNode(array &$node, string $importId, array $childNode): bool
    {
        if ($this->nodeHasImportMarker($node, $importId)) {
            if (!$this->runtime->isContainerElementType((string) ($node['data']['type'] ?? ''))) {
                return false;
            }
            $node['children'] = is_array($node['children'] ?? null) ? $node['children'] : [];
            $node['children'][] = $childNode;
            return true;
        }
        if (!is_array($node['children'] ?? null)) {
            return false;
        }
        foreach ($node['children'] as &$child) {
            if (is_array($child) && $this->appendChildToMarkedNode($child, $importId, $childNode)) {
                return true;
            }
        }
        unset($child);
        return false;
    }

    /**
     * @param array<string, mixed> $node
     * @param array<string, mixed> $childToInsert
     */
    private function insertNodeAtParent(array &$node, int $targetParentId, int $index, array $childToInsert): bool
    {
        if ((int) ($node['id'] ?? 0) === $targetParentId) {
            $children = is_array($node['children'] ?? null) ? array_values($node['children']) : [];
            array_splice($children, max(0, min($index, count($children))), 0, [$childToInsert]);
            $node['children'] = $children;
            return true;
        }
        if (!is_array($node['children'] ?? null)) {
            return false;
        }
        foreach ($node['children'] as &$child) {
            if (is_array($child) && $this->insertNodeAtParent($child, $targetParentId, $index, $childToInsert)) {
                return true;
            }
        }
        unset($child);
        return false;
    }

    /**
     * @param array<string, mixed> $node
     */
    private function nodeHasImportMarker(array $node, string $importId): bool
    {
        $attrs = $node['data']['properties']['settings']['advanced']['attributes'] ?? null;
        if (!is_array($attrs)) {
            return false;
        }
        foreach ($attrs as $attr) {
            if (is_array($attr) && strtolower((string) ($attr['name'] ?? '')) === self::IMPORT_MARKER_ATTRIBUTE && (string) ($attr['value'] ?? '') === $importId) {
                return true;
            }
        }
        return false;
    }

    /**
     * Compute unused plugin-created selectors and variables under Oxygen's design lock.
     *
     * @return array{
     *     store: array{
     *         selectors: list<array<string, mixed>>,
     *         selectorCollections: list<string>,
     *         variables: list<array<string, mixed>>,
     *         variableCollections: list<string>
     *     },
     *     items: list<array{
     *         id: string,
     *         name: string,
     *         kind: string,
     *         collection: string,
     *         createdByPostId: int|null,
     *         createdByPostTitle: string|null,
     *         createdByPostExists: bool,
     *         edited: bool,
     *         selectedByDefault: bool
     *     }>,
     *     unusedSelectorsById: array<string, array{
     *         index: int,
     *         name: string,
     *         record: array<string, mixed>,
     *         registryKey: string,
     *         registryEntry: array<string, mixed>|null
     *     }>,
     *     unusedVariablesById: array<string, array{
     *         index: int,
     *         name: string,
     *         record: array<string, mixed>,
     *         registryKey: string,
     *         registryEntry: array<string, mixed>|null
     *     }>,
     *     prunedRegistryCount: int
     * }
     */
    private function computeUnusedDesignTokensLocked(bool $pruneMissingRegistry): array
    {
        $store = $this->runtime->readDesignStore();
        $selRegistry = $this->journal->readSelectorRegistry();
        $varRegistry = $this->journal->readVariableRegistry();
        $allJournals = $this->journal->readAllCompleted();

        /** @var array<string, int> $liveSelIdxById */
        $liveSelIdxById = [];
        /** @var array<string, int> $liveSelIdxByName */
        $liveSelIdxByName = [];
        foreach ($store['selectors'] as $idx => $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['name'] ?? null) ? $rec['name'] : '';
            if ($id !== '') {
                $liveSelIdxById[$id] = $idx;
            }
            if ($name !== '') {
                $liveSelIdxByName[$name] = $idx;
            }
        }

        /** @var array<string, int> $liveVarIdxById */
        $liveVarIdxById = [];
        /** @var array<string, int> $liveVarIdxByName */
        $liveVarIdxByName = [];
        foreach ($store['variables'] as $idx => $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            if ($id !== '') {
                $liveVarIdxById[$id] = $idx;
            }
            if ($name !== '') {
                $liveVarIdxByName[$name] = $idx;
            }
        }

        // Prune dangling registry entries that point at records no longer in Oxygen's store.
        $prunedRegistryCount = 0;
        if ($pruneMissingRegistry) {
            $danglingSelKeys = [];
            foreach ($selRegistry as $regName => $regEntry) {
                if (!isset($liveSelIdxById[$regEntry['id']])) {
                    $danglingSelKeys[] = $regName;
                }
            }
            if ($danglingSelKeys !== []) {
                $this->journal->removeSelectorsFromRegistry($danglingSelKeys);
                foreach ($danglingSelKeys as $k) {
                    unset($selRegistry[$k]);
                }
                $prunedRegistryCount += count($danglingSelKeys);
            }

            $danglingVarKeys = [];
            foreach ($varRegistry as $regName => $regEntry) {
                if (!isset($liveVarIdxById[$regEntry['id']])) {
                    $danglingVarKeys[] = $regName;
                }
            }
            if ($danglingVarKeys !== []) {
                $this->journal->removeVariablesFromRegistry($danglingVarKeys);
                foreach ($danglingVarKeys as $k) {
                    unset($varRegistry[$k]);
                }
                $prunedRegistryCount += count($danglingVarKeys);
            }
        }

        // Map plugin-owned live selectors: store index => metadata.
        /** @var array<int, array{expectedHash: string, createdByPostId: int|null, registryKey: string, registryEntry: array<string, mixed>|null}> $ownedSelMeta */
        $ownedSelMeta = [];
        foreach ($selRegistry as $regName => $regEntry) {
            $liveIdx = $liveSelIdxById[$regEntry['id']] ?? ($liveSelIdxByName[$regName] ?? null);
            if ($liveIdx === null) {
                continue;
            }
            $ownedSelMeta[$liveIdx] = [
                'expectedHash' => $regEntry['hash'],
                'createdByPostId' => isset($regEntry['createdByPostId']) && $regEntry['createdByPostId'] > 0 ? $regEntry['createdByPostId'] : null,
                'registryKey' => $regName,
                'registryEntry' => $regEntry,
            ];
        }
        foreach ($allJournals as $jPostId => $jRec) {
            foreach (is_array($jRec['createdSelectors'] ?? null) ? $jRec['createdSelectors'] : [] as $entry) {
                if (!is_array($entry) || !is_string($entry['id'] ?? null) || $entry['id'] === '') {
                    continue;
                }
                $eName = is_string($entry['name'] ?? null) ? $entry['name'] : '';
                $liveIdx = $liveSelIdxById[$entry['id']] ?? ($eName !== '' ? ($liveSelIdxByName[$eName] ?? null) : null);
                if ($liveIdx === null) {
                    continue;
                }
                if (!isset($ownedSelMeta[$liveIdx])) {
                    $ownedSelMeta[$liveIdx] = [
                        'expectedHash' => is_string($entry['hash'] ?? null) ? $entry['hash'] : '',
                        'createdByPostId' => $jPostId > 0 ? $jPostId : null,
                        'registryKey' => $eName,
                        'registryEntry' => null,
                    ];
                } elseif ($ownedSelMeta[$liveIdx]['createdByPostId'] === null && $jPostId > 0) {
                    $ownedSelMeta[$liveIdx]['createdByPostId'] = $jPostId;
                }
            }
        }

        // Map plugin-owned live variables: store index => metadata.
        /** @var array<int, array{expectedHash: string, createdByPostId: int|null, registryKey: string, registryEntry: array<string, mixed>|null}> $ownedVarMeta */
        $ownedVarMeta = [];
        foreach ($varRegistry as $regName => $regEntry) {
            $liveIdx = $liveVarIdxById[$regEntry['id']] ?? ($liveVarIdxByName[$regName] ?? null);
            if ($liveIdx === null) {
                continue;
            }
            $ownedVarMeta[$liveIdx] = [
                'expectedHash' => $regEntry['hash'],
                'createdByPostId' => isset($regEntry['createdByPostId']) && $regEntry['createdByPostId'] > 0 ? $regEntry['createdByPostId'] : null,
                'registryKey' => $regName,
                'registryEntry' => $regEntry,
            ];
        }
        foreach ($allJournals as $jPostId => $jRec) {
            foreach (is_array($jRec['createdVariables'] ?? null) ? $jRec['createdVariables'] : [] as $entry) {
                if (!is_array($entry) || !is_string($entry['id'] ?? null) || $entry['id'] === '') {
                    continue;
                }
                $eName = is_string($entry['name'] ?? null) ? $entry['name'] : '';
                $liveIdx = $liveVarIdxById[$entry['id']] ?? ($eName !== '' ? ($liveVarIdxByName[$eName] ?? null) : null);
                if ($liveIdx === null) {
                    continue;
                }
                if (!isset($ownedVarMeta[$liveIdx])) {
                    $ownedVarMeta[$liveIdx] = [
                        'expectedHash' => is_string($entry['hash'] ?? null) ? $entry['hash'] : '',
                        'createdByPostId' => $jPostId > 0 ? $jPostId : null,
                        'registryKey' => $eName !== '' ? $eName : $entry['id'],
                        'registryEntry' => null,
                    ];
                } elseif ($ownedVarMeta[$liveIdx]['createdByPostId'] === null && $jPostId > 0) {
                    $ownedVarMeta[$liveIdx]['createdByPostId'] = $jPostId;
                }
            }
        }

        if ($ownedSelMeta === [] && $ownedVarMeta === []) {
            return [
                'store' => $store,
                'items' => [],
                'unusedSelectorsById' => [],
                'unusedVariablesById' => [],
                'prunedRegistryCount' => $prunedRegistryCount,
            ];
        }

        // Condition (c): tokens listed in ANY post's completed journal.
        $journalUsers = $this->indexOtherPostJournalUsers(0, $allJournals);

        // Condition (d): tokens referenced in ANY non-revision, non-auto-draft post's Oxygen tree
        // (excludePostId = 0 scans all posts including trashed posts).
        $selNeedles = [];
        foreach ($ownedSelMeta as $idx => $meta) {
            $rec = $store['selectors'][$idx];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['name'] ?? null) ? $rec['name'] : '';
            if ($id !== '') {
                $selNeedles[] = $id;
            }
            if ($name !== '') {
                $selNeedles[] = $name;
                if (str_starts_with($name, '@keyframes ')) {
                    $kf = trim(substr($name, strlen('@keyframes ')));
                    if ($kf !== '') {
                        $selNeedles[] = $kf;
                    }
                }
                foreach ($this->extractClassTokensFromSelectorName($name) as $clsTok) {
                    $selNeedles[] = $clsTok;
                }
            }
            if ($meta['registryKey'] !== '' && $meta['registryKey'] !== $name) {
                $selNeedles[] = $meta['registryKey'];
            }
        }

        $varNeedles = [];
        foreach ($ownedVarMeta as $idx => $meta) {
            $rec = $store['variables'][$idx];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            if ($id !== '') {
                $varNeedles[] = $id;
            }
            if ($name !== '') {
                $varNeedles[] = $name;
            }
            if ($meta['registryKey'] !== '' && $meta['registryKey'] !== $name && $meta['registryKey'] !== $id) {
                $varNeedles[] = $meta['registryKey'];
            }
        }

        $treeRefs = $this->runtime->findReferencedDesignTokensInOtherTrees(
            0,
            array_values(array_unique($selNeedles)),
            array_values(array_unique($varNeedles))
        );

        // Initial IN-USE selector set: all non-plugin-owned selectors + journal/tree-referenced selectors.
        /** @var array<int, true> $inUseSelIndices */
        $inUseSelIndices = [];
        /** @var list<int> $selQueue */
        $selQueue = [];

        foreach ($store['selectors'] as $idx => $rec) {
            if (!isset($ownedSelMeta[$idx])) {
                $inUseSelIndices[$idx] = true;
                $selQueue[] = $idx;
                continue;
            }

            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['name'] ?? null) ? $rec['name'] : '';
            $regKey = $ownedSelMeta[$idx]['registryKey'];

            $isReferenced = ($id !== '' && (!empty($journalUsers['selectors'][$id]) || isset($treeRefs['selectors'][$id])))
                || ($name !== '' && (!empty($journalUsers['selectors'][$name]) || isset($treeRefs['selectors'][$name])))
                || ($regKey !== '' && (!empty($journalUsers['selectors'][$regKey]) || isset($treeRefs['selectors'][$regKey])));

            if (!$isReferenced && $name !== '') {
                if (str_starts_with($name, '@keyframes ')) {
                    $kf = trim(substr($name, strlen('@keyframes ')));
                    if ($kf !== '' && (!empty($journalUsers['selectors'][$kf]) || isset($treeRefs['selectors'][$kf]))) {
                        $isReferenced = true;
                    }
                } else {
                    foreach ($this->extractClassTokensFromSelectorName($name) as $clsTok) {
                        if (!empty($journalUsers['selectors'][$clsTok]) || isset($treeRefs['selectors'][$clsTok])) {
                            $isReferenced = true;
                            break;
                        }
                    }
                }
            }

            if ($isReferenced) {
                $inUseSelIndices[$idx] = true;
                $selQueue[] = $idx;
            }
        }

        // Fixed-point expansion: protect any candidate selector referenced by an in-use
        // selector's rules (children/ctx/keyframes) or targeting an in-use class.
        $qHead = 0;
        while ($qHead < count($selQueue)) {
            $activeIdx = $selQueue[$qHead++];
            $activeRec = $store['selectors'][$activeIdx];
            $activeName = is_string($activeRec['name'] ?? null) ? $activeRec['name'] : '';
            $activeJson = wp_json_encode($activeRec);
            $activeJsonStr = is_string($activeJson) ? $activeJson : '';

            foreach (array_keys($ownedSelMeta) as $candIdx) {
                if (isset($inUseSelIndices[$candIdx])) {
                    continue;
                }
                $candRec = $store['selectors'][$candIdx];
                $candId = is_string($candRec['id'] ?? null) ? $candRec['id'] : '';
                $candName = is_string($candRec['name'] ?? null) ? $candRec['name'] : '';

                $referencedByActive = ($candId !== '' && $this->selectorJsonReferencesToken($activeJsonStr, $candId))
                    || ($candName !== '' && $this->selectorJsonReferencesToken($activeJsonStr, $candName))
                    || ($activeName !== '' && $candName !== '' && $this->selectorNameMentionsClass($candName, $activeName));

                if ($referencedByActive) {
                    $inUseSelIndices[$candIdx] = true;
                    $selQueue[] = $candIdx;
                }
            }
        }

        // Collect JSON of all in-use selectors to detect variable references inside active selectors.
        $inUseSelectors = [];
        foreach (array_keys($inUseSelIndices) as $idx) {
            $inUseSelectors[] = $store['selectors'][$idx];
        }
        $inUseSelJson = wp_json_encode($inUseSelectors);
        $inUseSelJsonStr = is_string($inUseSelJson) ? $inUseSelJson : '';

        // Initial IN-USE variable set + fixed-point expansion across variables.
        /** @var array<int, true> $inUseVarIndices */
        $inUseVarIndices = [];
        /** @var list<int> $varQueue */
        $varQueue = [];

        foreach ($store['variables'] as $idx => $rec) {
            if (!isset($ownedVarMeta[$idx])) {
                $inUseVarIndices[$idx] = true;
                $varQueue[] = $idx;
                continue;
            }

            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec['cssVariableName'] ?? null) ? $rec['cssVariableName'] : '';
            $regKey = $ownedVarMeta[$idx]['registryKey'];

            $isReferenced = ($id !== '' && (!empty($journalUsers['variables'][$id]) || isset($treeRefs['variables'][$id])))
                || ($name !== '' && (!empty($journalUsers['variables'][$name]) || isset($treeRefs['variables'][$name])))
                || ($regKey !== '' && (!empty($journalUsers['variables'][$regKey]) || isset($treeRefs['variables'][$regKey])))
                || $this->variableJsonReferencesVariable($inUseSelJsonStr, $id, $name);

            if ($isReferenced) {
                $inUseVarIndices[$idx] = true;
                $varQueue[] = $idx;
            }
        }

        $vqHead = 0;
        while ($vqHead < count($varQueue)) {
            $activeIdx = $varQueue[$vqHead++];
            $activeJson = wp_json_encode($store['variables'][$activeIdx]);
            $activeJsonStr = is_string($activeJson) ? $activeJson : '';

            foreach (array_keys($ownedVarMeta) as $candIdx) {
                if (isset($inUseVarIndices[$candIdx])) {
                    continue;
                }
                $candRec = $store['variables'][$candIdx];
                $candId = is_string($candRec['id'] ?? null) ? $candRec['id'] : '';
                $candName = is_string($candRec['cssVariableName'] ?? null) ? $candRec['cssVariableName'] : '';
                if ($this->variableJsonReferencesVariable($activeJsonStr, $candId, $candName)) {
                    $inUseVarIndices[$candIdx] = true;
                    $varQueue[] = $candIdx;
                }
            }
        }

        $items = [];
        $unusedSelectorsById = [];
        $unusedVariablesById = [];

        foreach ($ownedSelMeta as $idx => $meta) {
            if (isset($inUseSelIndices[$idx])) {
                continue;
            }
            $rec = $store['selectors'][$idx];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id === '') {
                continue;
            }
            $name = is_string($rec['name'] ?? null) && $rec['name'] !== '' ? $rec['name'] : $id;
            $collection = is_string($rec['collection'] ?? null) ? $rec['collection'] : '';
            $edited = $meta['expectedHash'] !== '' && ImportJournal::hashValue($rec) !== $meta['expectedHash'];
            [$postTitle, $postExists] = $this->resolveCreatedByPostInfo($meta['createdByPostId']);

            $items[] = [
                'id' => $id,
                'name' => $name,
                'kind' => 'selector',
                'collection' => $collection,
                'createdByPostId' => $meta['createdByPostId'],
                'createdByPostTitle' => $postTitle,
                'createdByPostExists' => $postExists,
                'edited' => $edited,
                'selectedByDefault' => !$edited,
            ];
            $unusedSelectorsById[$id] = [
                'index' => $idx,
                'name' => $name,
                'record' => $rec,
                'registryKey' => $meta['registryKey'],
                'registryEntry' => $meta['registryEntry'],
            ];
        }

        foreach ($ownedVarMeta as $idx => $meta) {
            if (isset($inUseVarIndices[$idx])) {
                continue;
            }
            $rec = $store['variables'][$idx];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id === '') {
                continue;
            }
            $name = is_string($rec['cssVariableName'] ?? null) && $rec['cssVariableName'] !== '' ? $rec['cssVariableName'] : $id;
            $collection = is_string($rec['collection'] ?? null) ? $rec['collection'] : '';
            $edited = $meta['expectedHash'] !== '' && ImportJournal::hashValue($rec) !== $meta['expectedHash'];
            [$postTitle, $postExists] = $this->resolveCreatedByPostInfo($meta['createdByPostId']);

            $items[] = [
                'id' => $id,
                'name' => $name,
                'kind' => 'variable',
                'collection' => $collection,
                'createdByPostId' => $meta['createdByPostId'],
                'createdByPostTitle' => $postTitle,
                'createdByPostExists' => $postExists,
                'edited' => $edited,
                'selectedByDefault' => !$edited,
            ];
            $unusedVariablesById[$id] = [
                'index' => $idx,
                'name' => $name,
                'record' => $rec,
                'registryKey' => $meta['registryKey'],
                'registryEntry' => $meta['registryEntry'],
            ];
        }

        usort($items, static function (array $a, array $b): int {
            if ($a['kind'] !== $b['kind']) {
                return $a['kind'] === 'selector' ? -1 : 1;
            }
            $nameCmp = strcmp($a['name'], $b['name']);
            return $nameCmp !== 0 ? $nameCmp : strcmp($a['id'], $b['id']);
        });

        return [
            'store' => $store,
            'items' => $items,
            'unusedSelectorsById' => $unusedSelectorsById,
            'unusedVariablesById' => $unusedVariablesById,
            'prunedRegistryCount' => $prunedRegistryCount,
        ];
    }

    /**
     * @return array{0: string|null, 1: bool}
     */
    private function resolveCreatedByPostInfo(?int $postId): array
    {
        if ($postId === null || $postId < 1 || !function_exists('get_post')) {
            return [null, false];
        }
        $post = get_post($postId);
        if (!$post) {
            return [null, false];
        }
        $title = is_string($post->post_title ?? null) && trim($post->post_title) !== '' ? trim($post->post_title) : null;
        return [$title, true];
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

    private function selectorJsonReferencesToken(string $json, string $token): bool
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

    private function variableJsonReferencesVariable(string $json, string $varId, string $varName): bool
    {
        if ($json === '') {
            return false;
        }
        if ($varId !== '' && (str_contains($json, '{var-' . $varId . '}') || str_contains($json, '"' . $varId . '"'))) {
            return true;
        }
        if ($varName !== '') {
            $cssVar = str_starts_with($varName, '--') ? $varName : '--' . $varName;
            if (str_contains($json, $cssVar) && preg_match('/' . preg_quote($cssVar, '/') . '(?![A-Za-z0-9_-])/', $json) === 1) {
                return true;
            }
        }
        return false;
    }

    /**
     * Re-insert removed selector/variable snapshots at their original indices without
     * overwriting or duplicating any record whose ID or name already exists in the live store.
     *
     * @param list<array<string, mixed>> $liveRecords
     * @param list<string>               $liveCollections
     * @param list<mixed>                $snapshots
     * @return array{
     *     0: list<array<string, mixed>>,
     *     1: list<string>,
     *     2: list<array{id: string, name: string, registryKey: string, registryEntry: array<string, mixed>|null}>,
     *     3: list<string>
     * }
     */
    private function reinsertCleanupSnapshots(
        array $liveRecords,
        array $liveCollections,
        array $snapshots,
        string $nameField
    ): array {
        $existingIds = [];
        $existingNames = [];
        foreach ($liveRecords as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec[$nameField] ?? null) ? $rec[$nameField] : '';
            if ($id !== '') {
                $existingIds[$id] = true;
            }
            if ($name !== '') {
                $existingNames[$name] = true;
            }
        }

        /** @var list<array{index: int, record: array<string, mixed>, registryKey: string, registryEntry: array<string, mixed>|null}> $valid */
        $valid = [];
        foreach ($snapshots as $entry) {
            if (is_array($entry) && is_array($entry['record'] ?? null)) {
                $valid[] = [
                    'index' => isset($entry['index']) && is_numeric($entry['index']) ? (int) $entry['index'] : count($liveRecords),
                    'record' => $entry['record'],
                    'registryKey' => is_string($entry['registryKey'] ?? null) ? $entry['registryKey'] : '',
                    'registryEntry' => is_array($entry['registryEntry'] ?? null) ? $entry['registryEntry'] : null,
                ];
            }
        }

        usort($valid, static fn (array $a, array $b): int => $a['index'] <=> $b['index']);

        $nextRecords = $liveRecords;
        $nextCollections = $liveCollections;
        $restoredEntries = [];
        $skipped = [];

        foreach ($valid as $entry) {
            $rec = $entry['record'];
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            $name = is_string($rec[$nameField] ?? null) && $rec[$nameField] !== '' ? $rec[$nameField] : $id;
            if ($id === '') {
                continue;
            }
            if (isset($existingIds[$id]) || ($name !== '' && isset($existingNames[$name]))) {
                $skipped[] = $name;
                continue;
            }
            $insertAt = max(0, min($entry['index'], count($nextRecords)));
            array_splice($nextRecords, $insertAt, 0, [$rec]);
            $existingIds[$id] = true;
            if ($name !== '') {
                $existingNames[$name] = true;
            }
            $col = is_string($rec['collection'] ?? null) ? trim($rec['collection']) : '';
            if ($col !== '' && !in_array($col, $nextCollections, true)) {
                $nextCollections[] = $col;
            }
            $restoredEntries[] = [
                'id' => $id,
                'name' => $name,
                'registryKey' => $entry['registryKey'],
                'registryEntry' => $entry['registryEntry'],
            ];
        }

        return [$nextRecords, $nextCollections, $restoredEntries, $skipped];
    }

    /**
     * Enforce import capabilities (required capability + unfiltered_html policy) plus
     * Oxygen's global design-store capability for unused-class inspection/cleanup/restore.
     *
     * @return array{code: string, message: string}|null
     */
    private function checkCleanupCapabilities(): ?array
    {
        if (!current_user_can($this->requiredCapability())) {
            return ['code' => 'capability_denied', 'message' => __('You do not have permission to manage imported Oxygen classes.', 'oxygen-html-converter')];
        }
        if ($this->requiresUnfilteredHtml() && !current_user_can('unfiltered_html')) {
            return ['code' => 'capability_denied', 'message' => __('You need the "unfiltered_html" capability to manage imported Oxygen classes.', 'oxygen-html-converter')];
        }
        if (!$this->runtime->canManageDesignStore()) {
            return ['code' => 'capability_denied', 'message' => __('You do not have Oxygen design-store permission to manage global classes.', 'oxygen-html-converter')];
        }
        return null;
    }

    /**
     * @return array{code: string, message: string}|null
     */
    private function checkImportCapabilities(ImportTarget $target): ?array
    {
        if (!current_user_can($this->requiredCapability())) {
            return ['code' => 'capability_denied', 'message' => __('You do not have permission to import HTML into Oxygen.', 'oxygen-html-converter')];
        }
        if ($this->requiresUnfilteredHtml() && !current_user_can('unfiltered_html')) {
            return ['code' => 'capability_denied', 'message' => __('You need the "unfiltered_html" capability to import HTML into Oxygen.', 'oxygen-html-converter')];
        }

        $allowedPostTypes = $this->runtime->allowedTargetPostTypes();

        if ($target->isNewDraft()) {
            if (!in_array($target->postType, $allowedPostTypes, true)) {
                return [
                    'code' => 'disallowed_post_type',
                    'message' => sprintf(
                        /* translators: %s: WordPress post type slug. */
                        __('Post type "%s" is not an allowed Oxygen import target.', 'oxygen-html-converter'),
                        $target->postType
                    ),
                ];
            }
            if (!current_user_can($this->resolveCreatePostCapability($target->postType))) {
                return ['code' => 'capability_denied', 'message' => __('You do not have permission to create draft posts of this post type.', 'oxygen-html-converter')];
            }
            return null;
        }

        $postId = (int) $target->postId;
        if (function_exists('get_post')) {
            $post = get_post($postId);
            if (!$post) {
                return [
                    'code' => 'post_not_found',
                    'message' => sprintf(
                        /* translators: %d: WordPress post ID. */
                        __('Target post with ID %d was not found.', 'oxygen-html-converter'),
                        $postId
                    ),
                ];
            }
            $postType = is_string($post->post_type ?? null) ? $post->post_type : '';
            if ($postType !== '' && !in_array($postType, $allowedPostTypes, true)) {
                return [
                    'code' => 'disallowed_post_type',
                    'message' => sprintf(
                        /* translators: 1: post ID, 2: post type slug. */
                        __('Post #%1$d has post type "%2$s", which is not an allowed Oxygen import target.', 'oxygen-html-converter'),
                        $postId,
                        $postType
                    ),
                ];
            }
        }
        if (!current_user_can('edit_post', $postId)) {
            return ['code' => 'capability_denied', 'message' => __('You do not have permission to edit the target post.', 'oxygen-html-converter')];
        }
        return null;
    }

    private function resolveIdempotencyTransientKey(mixed $rawKey): ?string
    {
        if (!is_string($rawKey)) {
            return null;
        }
        $trimmed = trim($rawKey);
        if (preg_match('/^[A-Za-z0-9_-]{8,64}$/', $trimmed) !== 1) {
            return null;
        }
        $userId = function_exists('get_current_user_id') ? (int) get_current_user_id() : 0;
        return self::IDEMPOTENCY_TRANSIENT_PREFIX . substr(hash('sha256', $userId . '|' . $trimmed), 0, 32);
    }

    private function readCachedIdempotentResult(string $transientKey, int $startNs): ?ImportResult
    {
        if (!function_exists('get_transient')) {
            return null;
        }
        $cached = get_transient($transientKey);
        if (!is_array($cached) || empty($cached['success']) || !is_int($cached['postId'] ?? null)) {
            return null;
        }

        $notices = is_array($cached['notices'] ?? null)
            ? array_values(array_filter(array_map('strval', $cached['notices']), static fn (string $s): bool => $s !== ''))
            : [];
        $notices[] = __('Duplicate submission ignored (already imported for this analysis run).', 'oxygen-html-converter');

        $counts = [];
        if (is_array($cached['counts'] ?? null)) {
            foreach ($cached['counts'] as $k => $v) {
                if (is_string($k) && is_numeric($v)) {
                    $counts[$k] = (int) $v;
                }
            }
        }
        $counts['idempotentReplay'] = 1;

        $insertedIds = is_array($cached['insertedElementIds'] ?? null)
            ? array_values(array_map('intval', $cached['insertedElementIds']))
            : [];
        $vendorWarnings = is_array($cached['vendorWarnings'] ?? null)
            ? array_values(array_map('strval', $cached['vendorWarnings']))
            : [];

        return ImportResult::succeeded(
            $cached['postId'],
            is_string($cached['editUrl'] ?? null) ? $cached['editUrl'] : '',
            is_string($cached['viewUrl'] ?? null) ? $cached['viewUrl'] : '',
            $insertedIds,
            $counts,
            $vendorWarnings,
            [],
            $this->elapsedMs($startNs),
            is_int($cached['cssCodeElementId'] ?? null) ? $cached['cssCodeElementId'] : null,
            $notices,
            is_string($cached['importId'] ?? null) ? $cached['importId'] : null
        );
    }

    private function storeCachedIdempotentResult(string $transientKey, ImportResult $result): void
    {
        if (!function_exists('set_transient') || !$result->success || $result->postId === null) {
            return;
        }
        set_transient($transientKey, [
            'success' => true,
            'postId' => $result->postId,
            'importId' => $result->importId,
            'editUrl' => $result->editUrl,
            'viewUrl' => $result->viewUrl,
            'insertedElementIds' => $result->insertedElementIds,
            'cssCodeElementId' => $result->cssCodeElementId,
            'counts' => $result->counts,
            'vendorWarnings' => $result->vendorWarnings,
            'notices' => $result->notices,
        ], self::IDEMPOTENCY_TTL_SECONDS);
    }

    private function requiredCapability(): string
    {
        $capability = 'manage_options';
        $filtered = (string) apply_filters('oxy_html_converter_required_capability', $capability);
        return trim($filtered) !== '' ? trim($filtered) : $capability;
    }

    private function requiresUnfilteredHtml(): bool
    {
        return (bool) apply_filters('oxy_html_converter_import_requires_unfiltered_html', true);
    }

    private function resolveCreatePostCapability(string $postType): string
    {
        if (function_exists('get_post_type_object')) {
            $obj = get_post_type_object($postType);
            if (is_object($obj) && isset($obj->cap) && is_object($obj->cap)) {
                if (is_string($obj->cap->create_posts ?? null)) {
                    return $obj->cap->create_posts;
                }
                if (is_string($obj->cap->edit_posts ?? null)) {
                    return $obj->cap->edit_posts;
                }
            }
        }
        return $postType === 'page' ? 'edit_pages' : 'edit_posts';
    }

    /**
     * @param array<string, mixed> $tree
     */
    private function allocateNextNodeId(array &$tree): int
    {
        $maxExisting = is_array($tree['root'] ?? null) ? $this->findMaxNodeId($tree['root']) : 0;
        $currentNext = is_int($tree['_nextNodeId'] ?? null) ? $tree['_nextNodeId'] : 1;
        $allocated = max($currentNext, $maxExisting + 1);
        $tree['_nextNodeId'] = $allocated + 1;
        return $allocated;
    }

    /**
     * @param array<string, mixed> $node
     */
    private function findMaxNodeId(array $node): int
    {
        $max = (int) ($node['id'] ?? 0);
        foreach (is_array($node['children'] ?? null) ? $node['children'] : [] as $child) {
            if (is_array($child)) {
                $max = max($max, $this->findMaxNodeId($child));
            }
        }
        return $max;
    }

    private function wpErrorMessage(WP_Error $error, string $fallback): string
    {
        $message = trim($error->get_error_message());
        if ($message !== '') {
            return $message;
        }
        $getCode = [$error, 'get_error_code'];
        if (is_callable($getCode)) {
            $code = trim((string) $getCode());
            if ($code !== '') {
                return $code;
            }
        }
        return $fallback;
    }

    /**
     * Prune selector and variable registry entries whose IDs no longer exist in Oxygen's store.
     *
     * @param array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * } $store
     */
    private function pruneRegistriesAgainstStore(array $store): void
    {
        $liveSelIds = [];
        foreach ($store['selectors'] as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id !== '') {
                $liveSelIds[$id] = true;
            }
        }
        $liveVarIds = [];
        foreach ($store['variables'] as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id !== '') {
                $liveVarIds[$id] = true;
            }
        }

        $this->journal->pruneSelectorsMissingIds($liveSelIds);
        $this->journal->pruneVariablesMissingIds($liveVarIds);
    }

    private function elapsedMs(int $startNs): float
    {
        return (hrtime(true) - $startNs) / 1_000_000.0;
    }
}
