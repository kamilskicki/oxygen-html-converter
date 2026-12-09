<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use DOMDocument;
use DOMElement;
use DOMText;
use InvalidArgumentException;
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
     * Register WordPress lifecycle hooks (`before_delete_post` journal cleanup).
     */
    public static function registerHooks(): void
    {
        ImportJournal::registerHooks();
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

        try {
            $sanitized = $this->sanitizer->sanitize($payload, [
                'allowIframes' => !empty($options['allowIframes']),
                'allowedBreakpoints' => $allowedBreakpoints,
            ]);
        } catch (InvalidArgumentException $e) {
            return ImportResult::failed($e->getMessage(), 'payload_rejected', $target->postId, [], [], $this->elapsedMs($startNs));
        }

        if (trim($sanitized->html) === '') {
            return ImportResult::failed(__('The sanitised HTML fragment is empty; nothing to import.', 'oxygen-html-converter'), 'empty_html', $target->postId, $sanitized->findings, [], $this->elapsedMs($startNs));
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
                return ImportResult::failed($msg, 'draft_creation_failed', null, $sanitized->findings, [], $this->elapsedMs($startNs));
            }

            $postId = (int) $inserted;
            $createdDraft = true;
            if (!current_user_can('edit_post', $postId)) {
                wp_delete_post($postId, true);
                return ImportResult::failed(__('You do not have permission to edit the newly created draft post.', 'oxygen-html-converter'), 'capability_denied', null, $sanitized->findings, [], $this->elapsedMs($startNs));
            }
        } else {
            $postId = (int) $target->postId;
        }

        $importId = bin2hex(random_bytes(6));
        $markedHtml = $this->stampImportMarker($sanitized->html, $importId, $sanitized->leftoverCss !== '');

        try {
            return $this->runtime->withDesignLock(
                fn (): ImportResult => $this->executeImportLocked($postId, $createdDraft, $importId, $markedHtml, $sanitized, $options, $startNs)
            );
        } catch (Throwable $e) {
            if ($createdDraft) {
                wp_delete_post($postId, true);
                $this->journal->delete($postId);
            }
            return ImportResult::failed($e->getMessage(), 'design_lock_failed', $createdDraft ? null : $postId, $sanitized->findings, [], $this->elapsedMs($startNs));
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
     * @param array<string, mixed> $options
     */
    private function executeImportLocked(
        int $postId,
        bool $createdDraft,
        string $importId,
        string $markedHtml,
        SanitizerResult $sanitized,
        array $options,
        int $startNs
    ): ImportResult {
        $notices = [];
        $recoveredPending = $this->recoverPendingImports($postId, $notices);

        $previousJournal = $this->journal->read($postId);
        $previousCompleted = is_array($previousJournal) && ($previousJournal['status'] ?? '') === ImportJournal::STATUS_COMPLETED
            ? $previousJournal
            : null;

        $beforeStore = $this->runtime->readDesignStore();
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

            $fragment = $sanitized->css !== '' ? "<style>\n" . $sanitized->css . "\n</style>\n" . $markedHtml : $markedHtml;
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
            $diff = $this->computeDesignStoreDiff($beforeStore, $afterStore);
            foreach ($diff['overwrittenSelectors'] as $overwritten) {
                $notices[] = sprintf('overwritten existing selector %s', $overwritten['name']);
            }

            $this->journal->saveCompleted($postId, array_merge([
                'importId' => $importId,
                'createdByImport' => $createdDraft,
                'hadTreeBefore' => $hadTreeBefore,
                'cssCodeElementId' => $cssCodeElementId,
                'subtreeHash' => $markedLoc !== null ? ImportJournal::hashValue($markedLoc['node']) : null,
                'parentId' => $markedLoc['parentId'] ?? null,
                'position' => $markedLoc['index'] ?? null,
            ], $diff));

            return ImportResult::succeeded(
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
                    'removedPreviousElements' => $removedPreviousCount,
                    'recoveredPendingImports' => $recoveredPending,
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
        } catch (Throwable $e) {
            $rolledBack = $this->rollbackAfterFailureLocked(
                $postId,
                $createdDraft,
                $importId,
                $hadTreeBefore,
                $beforeStore,
                $removedPreviousSubtree ? $replacedSubtreeInfo : null,
                $previousCompleted,
                $notices,
                $rollbackError
            );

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
                'importer_failed',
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

        $diffStats = $this->revertDesignStoreDiff($record, $notices);
        $this->runtime->regenerateCss($postId);
        $this->journal->delete($postId);

            return ImportResult::succeeded($postId, $editUrl, $viewUrl, [], array_merge(['removedSubtree' => $removedSubtree ? 1 : 0], $diffStats), [], [], $this->elapsedMs($startNs), null, $notices, $importId !== '' ? $importId : null);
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
        array &$notices,
        ?string &$rollbackError
    ): bool {
        $rollbackError = null;
        $errors = [];

        try {
            $failedDiff = $this->computeDesignStoreDiff($beforeStore, $this->runtime->readDesignStore());
            $this->revertDesignStoreDiff($failedDiff, $notices);
        } catch (Throwable $e) {
            $errors[] = $e->getMessage();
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
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $before
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $after
     * @return array{
     *     createdSelectors: list<array{id: string, name: string, hash: string}>,
     *     overwrittenSelectors: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdSelectorCollections: list<string>,
     *     createdVariables: list<array{id: string, name: string, hash: string}>,
     *     overwrittenVariables: list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>,
     *     createdVariableCollections: list<string>
     * }
     */
    private function computeDesignStoreDiff(array $before, array $after): array
    {
        [$createdSel, $overwrittenSel] = $this->diffRecordLists($before['selectors'], $after['selectors'], 'name');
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
     * @param array<string, mixed> $diff
     * @param list<string>         $notices
     * @return array<string, int>
     */
    private function revertDesignStoreDiff(array $diff, array &$notices): array
    {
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

        if ($hasSel) {
            [$nextSel, $changed, $stats['removedSelectors'], $stats['restoredSelectors'], $stats['keptEditedSelectors']]
                = $this->applySelectiveRecordRevert($liveStore['selectors'], $createdSel, $overwrittenSel, 'selector', $notices);
            [$nextCols, $colChanged] = $this->pruneUnusedCollections($liveStore['selectorCollections'], $createdSelCols, $nextSel);
            if ($changed || $colChanged) {
                $this->runtime->saveSelectors($nextSel, $nextCols);
            }
        }

        if ($hasVar) {
            [$nextVar, $changed, $stats['removedVariables'], $stats['restoredVariables'], $stats['keptEditedVariables']]
                = $this->applySelectiveRecordRevert($liveStore['variables'], $createdVar, $overwrittenVar, 'variable', $notices);
            [$nextCols, $colChanged] = $this->pruneUnusedCollections($liveStore['variableCollections'], $createdVarCols, $nextVar);
            if ($changed || $colChanged) {
                $this->runtime->saveVariables($nextVar, $nextCols);
            }
        }

        return $stats;
    }

    /**
     * @param list<array<string, mixed>> $liveRecords
     * @param list<mixed>                $created
     * @param list<mixed>                $overwritten
     * @param list<string>               $notices
     * @return array{0: list<array<string, mixed>>, 1: bool, 2: int, 3: int, 4: int}
     */
    private function applySelectiveRecordRevert(array $liveRecords, array $created, array $overwritten, string $kind, array &$notices): array
    {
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

        $next = [];
        $changed = false;
        $removed = 0;
        $restored = 0;
        $keptEdited = 0;

        foreach ($liveRecords as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id !== '' && isset($createdMap[$id])) {
                $entry = $createdMap[$id];
                if (ImportJournal::hashValue($rec) === (string) $entry['hash']) {
                    $changed = true;
                    $removed++;
                    continue;
                }
                $keptEdited++;
                $notices[] = sprintf('kept edited %s %s', $kind, is_string($entry['name'] ?? null) && $entry['name'] !== '' ? $entry['name'] : $id);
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
        if ($target->isNewDraft()) {
            if (!current_user_can($this->resolveCreatePostCapability($target->postType))) {
                return ['code' => 'capability_denied', 'message' => __('You do not have permission to create draft posts of this post type.', 'oxygen-html-converter')];
            }
            return null;
        }

        $postId = (int) $target->postId;
        if (function_exists('get_post') && !get_post($postId)) {
            return [
                'code' => 'post_not_found',
                'message' => sprintf(
                    /* translators: %d: WordPress post ID. */
                    __('Target post with ID %d was not found.', 'oxygen-html-converter'),
                    $postId
                ),
            ];
        }
        if (!current_user_can('edit_post', $postId)) {
            return ['code' => 'capability_denied', 'message' => __('You do not have permission to edit the target post.', 'oxygen-html-converter')];
        }
        return null;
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

    private function elapsedMs(int $startNs): float
    {
        return (hrtime(true) - $startNs) / 1_000_000.0;
    }
}
