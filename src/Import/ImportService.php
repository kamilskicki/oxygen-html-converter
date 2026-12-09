<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use RuntimeException;
use Throwable;
use WP_Error;

/**
 * Orchestrates validated, sanitised, reversible HTML dialect imports through
 * Oxygen Builder 6.2+'s first-party html-to-page importer.
 */
final class ImportService
{
    public const DEFAULT_COLLECTION = 'Imported HTML';
    public const CSS_CODE_ELEMENT_TYPE = 'OxygenElements\\CssCode';

    /** @var array<string, true> */
    private const CONTAINER_ELEMENT_TYPES = [
        'OxygenElements\\Container' => true,
        'OxygenElements\\ContainerLink' => true,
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
     * Execute one import against an existing post or a newly created draft.
     *
     * @param DialectPayload       $payload Validated dialect payload.
     * @param ImportTarget         $target  Existing post or new draft target.
     * @param array<string, mixed> $options Optional import settings:
     *                                      - allowIframes (bool, default false)
     *                                      - collection (string, default "Imported HTML")
     *                                      - variablesCollection (string, defaults to collection)
     *                                      - parentId (int, optional parent element ID)
     *                                      - position (int, optional 0-based child index)
     *                                      - allowedBreakpoints (int[], optional override)
     */
    public function import(DialectPayload $payload, ImportTarget $target, array $options = []): ImportResult
    {
        $startNs = hrtime(true);

        // 1. Capability check.
        $capabilityError = $this->checkImportCapabilities($target);
        if ($capabilityError !== null) {
            return ImportResult::failed(
                $capabilityError['message'],
                $capabilityError['code'],
                $target->postId,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }

        // 2. Runtime support check.
        if (!$this->runtime->isSupported()) {
            $reason = $this->runtime->unsupportedReason()
                ?? __('Oxygen Builder 6.2 or newer is required for this importer.', 'oxygen-html-converter');

            return ImportResult::failed(
                $reason,
                'runtime_unsupported',
                $target->postId,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }

        // 3. Server-side sanitisation (never trust client payload).
        $allowedBreakpoints = isset($options['allowedBreakpoints']) && is_array($options['allowedBreakpoints'])
            ? $options['allowedBreakpoints']
            : $this->runtime->breakpointMaxWidths();

        $sanitized = $this->sanitizer->sanitize($payload, [
            'allowIframes' => !empty($options['allowIframes']),
            'allowedBreakpoints' => $allowedBreakpoints,
        ]);

        if (trim($sanitized->html) === '') {
            return ImportResult::failed(
                __('The sanitised HTML fragment is empty; nothing to import.', 'oxygen-html-converter'),
                'empty_html',
                $target->postId,
                $sanitized->findings,
                [],
                $this->elapsedMs($startNs)
            );
        }

        // 4. Create draft if requested.
        $createdDraft = false;
        if ($target->isNewDraft()) {
            $draftTitle = $target->title !== ''
                ? $target->title
                : __('Imported Page', 'oxygen-html-converter');

            $inserted = wp_insert_post([
                'post_type' => $target->postType,
                'post_status' => 'draft',
                'post_title' => $draftTitle,
                'post_content' => '',
            ], true);

            if ($inserted instanceof WP_Error || (int) $inserted < 1) {
                $message = $inserted instanceof WP_Error
                    ? $this->wpErrorMessage($inserted, __('Failed to create draft post.', 'oxygen-html-converter'))
                    : __('Failed to create draft post.', 'oxygen-html-converter');

                return ImportResult::failed(
                    $message,
                    'draft_creation_failed',
                    null,
                    $sanitized->findings,
                    [],
                    $this->elapsedMs($startNs)
                );
            }

            $postId = (int) $inserted;
            $createdDraft = true;

            if (!current_user_can('edit_post', $postId)) {
                wp_delete_post($postId, true);

                return ImportResult::failed(
                    __('You do not have permission to edit the newly created draft post.', 'oxygen-html-converter'),
                    'capability_denied',
                    null,
                    $sanitized->findings,
                    [],
                    $this->elapsedMs($startNs)
                );
            }
        } else {
            $postId = (int) $target->postId;
        }

        // 5. Snapshot pre-import state and persist initial journal record.
        $previousJournal = $this->journal->read($postId);
        try {
            $treeSnapshot = $this->runtime->readTree($postId);
            $designStoreSnapshot = $this->runtime->snapshotDesignStore();
            $snapshotPayload = [
                'tree' => $treeSnapshot,
                'designStore' => $designStoreSnapshot,
                'designStoreOption' => null,
            ];

            $this->journal->save($postId, [
                'insertedElementIds' => [],
                'cssCodeElementId' => null,
                'createdByImport' => $createdDraft,
                'snapshot' => $snapshotPayload,
            ]);
        } catch (Throwable $e) {
            if ($createdDraft) {
                wp_delete_post($postId, true);
                $this->journal->delete($postId);
            }

            return ImportResult::failed(
                sprintf(
                    /* translators: %s: error message from snapshot capture. */
                    __('Failed to capture pre-import snapshot: %s', 'oxygen-html-converter'),
                    $e->getMessage()
                ),
                'snapshot_failed',
                $createdDraft ? null : $postId,
                $sanitized->findings,
                [],
                $this->elapsedMs($startNs)
            );
        }

        $vendorWarnings = [];

        try {
            // 6. REPLACE semantics: remove previously inserted elements only.
            $previousIds = $this->extractTrackedIds($previousJournal);
            $removedPreviousCount = 0;
            $replaceInsertPosition = null;

            if ($previousIds !== [] && is_array($treeSnapshot) && isset($treeSnapshot['root']) && is_array($treeSnapshot['root'])) {
                $workingTree = $treeSnapshot;
                $idLookup = array_fill_keys($previousIds, true);
                $firstRootIndex = null;
                $removedPreviousCount = $this->removeSubtreesByIds(
                    $workingTree['root'],
                    $idLookup,
                    true,
                    $firstRootIndex
                );

                if ($removedPreviousCount > 0) {
                    $this->runtime->saveTree($workingTree, $postId);
                    $replaceInsertPosition = $firstRootIndex;
                }
            }

            // 7. Invoke Oxygen's first-party html-to-page importer.
            $fragment = $sanitized->css !== ''
                ? "<style>\n" . $sanitized->css . "\n</style>\n" . $sanitized->html
                : $sanitized->html;

            $collection = isset($options['collection']) && is_string($options['collection']) && trim($options['collection']) !== ''
                ? trim($options['collection'])
                : self::DEFAULT_COLLECTION;

            $variablesCollection = isset($options['variablesCollection'])
                && is_string($options['variablesCollection'])
                && trim($options['variablesCollection']) !== ''
                ? trim($options['variablesCollection'])
                : $collection;

            $importerArgs = [
                'collection' => $collection,
                'variables_collection' => $variablesCollection,
            ];

            $requestedParentId = isset($options['parentId']) && is_int($options['parentId']) && $options['parentId'] >= 1
                ? $options['parentId']
                : null;
            if ($requestedParentId !== null) {
                $importerArgs['parent_id'] = $requestedParentId;
            }

            $rootNodeId = is_array($treeSnapshot) && isset($treeSnapshot['root']['id'])
                ? (int) $treeSnapshot['root']['id']
                : 1;

            if (isset($options['position']) && is_int($options['position']) && $options['position'] >= 0) {
                $importerArgs['position'] = $options['position'];
            } elseif (
                $replaceInsertPosition !== null
                && ($requestedParentId === null || $requestedParentId === $rootNodeId)
            ) {
                $importerArgs['position'] = $replaceInsertPosition;
            }

            $response = $this->runtime->htmlToPage($postId, $fragment, $importerArgs);
            if ($response instanceof WP_Error) {
                throw new RuntimeException(
                    $this->wpErrorMessage($response, __('Oxygen html-to-page importer returned an error.', 'oxygen-html-converter'))
                );
            }

            if (
                empty($response['success'])
                || !isset($response['inserted_element_ids'])
                || !is_array($response['inserted_element_ids'])
            ) {
                throw new RuntimeException(
                    __('Oxygen html-to-page importer returned an invalid response.', 'oxygen-html-converter')
                );
            }

            $insertedIds = [];
            foreach ($response['inserted_element_ids'] as $id) {
                $intId = (int) $id;
                if ($intId > 0) {
                    $insertedIds[] = $intId;
                }
            }

            if (isset($response['warnings']) && is_array($response['warnings'])) {
                foreach ($response['warnings'] as $warning) {
                    $vendorWarnings[] = (string) $warning;
                }
            }

            $createdSelectors = (int) ($response['created_selectors'] ?? 0);
            $createdVariables = (int) ($response['created_variables'] ?? 0);
            $createdBlocks = isset($response['created_blocks']) && is_array($response['created_blocks'])
                ? count($response['created_blocks'])
                : 0;

            // 8. Append ONE OxygenElements\CssCode element when leftover CSS exists.
            $cssCodeElementId = null;
            $journalTrackedIds = $insertedIds;

            if ($sanitized->leftoverCss !== '') {
                $treeAfterImport = $this->runtime->readTree($postId);
                if ($treeAfterImport === null || !isset($treeAfterImport['root']) || !is_array($treeAfterImport['root'])) {
                    throw new RuntimeException(
                        __('Unable to read Oxygen tree after import to attach leftover CSS.', 'oxygen-html-converter')
                    );
                }

                $cssCodeElementId = $this->allocateNextNodeId($treeAfterImport);
                $cssCodeNode = [
                    'id' => $cssCodeElementId,
                    'data' => [
                        'type' => self::CSS_CODE_ELEMENT_TYPE,
                        'properties' => [
                            'content' => [
                                'content' => [
                                    'css_code' => $sanitized->leftoverCss,
                                    'builder_label' => __('Imported CSS (Leftover)', 'oxygen-html-converter'),
                                ],
                            ],
                        ],
                    ],
                    'children' => [],
                ];

                $attachedInsideInsertedRoot = false;
                if (count($insertedIds) === 1) {
                    $attachedInsideInsertedRoot = $this->appendChildToContainerById(
                        $treeAfterImport['root'],
                        $insertedIds[0],
                        $cssCodeNode
                    );
                }

                if (!$attachedInsideInsertedRoot) {
                    if (!isset($treeAfterImport['root']['children']) || !is_array($treeAfterImport['root']['children'])) {
                        $treeAfterImport['root']['children'] = [];
                    }
                    $treeAfterImport['root']['children'][] = $cssCodeNode;
                    $insertedIds[] = $cssCodeElementId;
                    $journalTrackedIds[] = $cssCodeElementId;
                }

                $this->runtime->saveTree($treeAfterImport, $postId);
            }

            // 9. Finalise journal with inserted IDs and pre-import snapshot.
            $this->journal->save($postId, [
                'insertedElementIds' => $journalTrackedIds,
                'cssCodeElementId' => $cssCodeElementId,
                'createdByImport' => $createdDraft,
                'snapshot' => $snapshotPayload,
            ]);

            $editUrl = $this->runtime->builderEditUrl($postId);
            $viewUrl = function_exists('get_permalink') ? (string) (get_permalink($postId) ?: '') : '';

            return ImportResult::succeeded(
                $postId,
                $editUrl,
                $viewUrl,
                $insertedIds,
                [
                    'insertedElements' => count($insertedIds),
                    'createdSelectors' => $createdSelectors,
                    'createdVariables' => $createdVariables,
                    'createdBlocks' => $createdBlocks,
                    'removedPreviousElements' => $removedPreviousCount,
                    'leftoverCssBytes' => strlen($sanitized->leftoverCss),
                    'hasCssCodeElement' => $cssCodeElementId !== null ? 1 : 0,
                ],
                $vendorWarnings,
                $sanitized->findings,
                $this->elapsedMs($startNs),
                $cssCodeElementId
            );
        } catch (Throwable $e) {
            // 10. Roll back tree, design store, and any newly created draft.
            $rolledBack = $this->rollbackAfterFailure(
                $postId,
                $createdDraft,
                $treeSnapshot,
                $designStoreSnapshot,
                $previousJournal,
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
                $rolledBack
            );
        }
    }

    /**
     * Restore the last snapshotted state for a post from its one-level import journal.
     */
    public function undo(int $postId): ImportResult
    {
        $startNs = hrtime(true);

        if ($postId < 1) {
            return ImportResult::failed(
                __('Target post ID must be a positive integer.', 'oxygen-html-converter'),
                'invalid_post_id',
                null,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }

        $requiredCap = $this->requiredCapability();
        if (!current_user_can($requiredCap) || !current_user_can('edit_post', $postId)) {
            return ImportResult::failed(
                __('You do not have permission to undo an Oxygen import on this post.', 'oxygen-html-converter'),
                'capability_denied',
                $postId,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }

        if (function_exists('get_post') && !get_post($postId)) {
            return ImportResult::failed(
                sprintf(
                    /* translators: %d: WordPress post ID. */
                    __('Post with ID %d was not found.', 'oxygen-html-converter'),
                    $postId
                ),
                'post_not_found',
                $postId,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }

        $record = $this->journal->read($postId);
        if ($record === null || !isset($record['snapshot']) || !is_array($record['snapshot'])) {
            return ImportResult::failed(
                __('No import snapshot is recorded for this post.', 'oxygen-html-converter'),
                'journal_empty',
                $postId,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }

        $snapshot = $record['snapshot'];
        if (!empty($snapshot['designStoreMissing']) || !is_array($snapshot['designStore'] ?? null)) {
            return ImportResult::failed(
                __('The stored design-store snapshot is missing or corrupted; undo was aborted to protect existing site styles.', 'oxygen-html-converter'),
                'snapshot_missing',
                $postId,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }

        try {
            $this->runtime->restoreDesignStore($snapshot['designStore']);

            $snapshotTree = $snapshot['tree'] ?? null;
            if (is_array($snapshotTree)) {
                $this->runtime->saveTree($snapshotTree, $postId);
            } else {
                $this->runtime->deleteTree($postId);
            }

            $this->runtime->regenerateCss($postId);
            $this->journal->delete($postId);
        } catch (Throwable $e) {
            return ImportResult::failed(
                sprintf(
                    /* translators: %s: error message during undo restore. */
                    __('Failed to restore import snapshot: %s', 'oxygen-html-converter'),
                    $e->getMessage()
                ),
                'undo_failed',
                $postId,
                [],
                [],
                $this->elapsedMs($startNs)
            );
        }

        $editUrl = $this->runtime->builderEditUrl($postId);
        $viewUrl = function_exists('get_permalink') ? (string) (get_permalink($postId) ?: '') : '';

        return ImportResult::succeeded(
            $postId,
            $editUrl,
            $viewUrl,
            [],
            ['restoredFromSnapshot' => 1],
            [],
            [],
            $this->elapsedMs($startNs)
        );
    }

    /**
     * @return array{code: string, message: string}|null
     */
    private function checkImportCapabilities(ImportTarget $target): ?array
    {
        $requiredCap = $this->requiredCapability();
        if (!current_user_can($requiredCap)) {
            return [
                'code' => 'capability_denied',
                'message' => __('You do not have permission to import HTML into Oxygen.', 'oxygen-html-converter'),
            ];
        }

        if ($target->isNewDraft()) {
            $createCap = $this->resolveCreatePostCapability($target->postType);
            if (!current_user_can($createCap)) {
                return [
                    'code' => 'capability_denied',
                    'message' => __('You do not have permission to create draft posts of this post type.', 'oxygen-html-converter'),
                ];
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
            return [
                'code' => 'capability_denied',
                'message' => __('You do not have permission to edit the target post.', 'oxygen-html-converter'),
            ];
        }

        return null;
    }

    private function requiredCapability(): string
    {
        $capability = 'manage_options';

        /**
         * Filter required capability for Oxygen HTML Converter import actions.
         *
         * @param string $capability Default capability (`manage_options`).
         */
        $filtered = (string) apply_filters('oxy_html_converter_required_capability', $capability);

        return trim($filtered) !== '' ? trim($filtered) : $capability;
    }

    private function resolveCreatePostCapability(string $postType): string
    {
        if (function_exists('get_post_type_object')) {
            $postTypeObject = get_post_type_object($postType);
            if (is_object($postTypeObject) && isset($postTypeObject->cap) && is_object($postTypeObject->cap)) {
                if (isset($postTypeObject->cap->create_posts) && is_string($postTypeObject->cap->create_posts)) {
                    return $postTypeObject->cap->create_posts;
                }
                if (isset($postTypeObject->cap->edit_posts) && is_string($postTypeObject->cap->edit_posts)) {
                    return $postTypeObject->cap->edit_posts;
                }
            }
        }

        return $postType === 'page' ? 'edit_pages' : 'edit_posts';
    }

    /**
     * @param array<string, mixed>|null $treeSnapshot
     * @param array<string, mixed>      $designStoreSnapshot
     * @param array<string, mixed>|null $previousJournal
     */
    private function rollbackAfterFailure(
        int $postId,
        bool $createdDraft,
        ?array $treeSnapshot,
        array $designStoreSnapshot,
        ?array $previousJournal,
        ?string &$rollbackError
    ): bool {
        $rollbackError = null;
        $errors = [];

        try {
            $this->runtime->restoreDesignStore($designStoreSnapshot);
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
                if ($treeSnapshot !== null) {
                    $this->runtime->saveTree($treeSnapshot, $postId);
                } else {
                    $this->runtime->deleteTree($postId);
                }
                $this->runtime->regenerateCss($postId);
            } catch (Throwable $e) {
                $errors[] = $e->getMessage();
            }

            try {
                if ($previousJournal !== null) {
                    $this->journal->save($postId, $previousJournal);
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
     * @param array<string, mixed>|null $journalRecord
     * @return list<int>
     */
    private function extractTrackedIds(?array $journalRecord): array
    {
        if ($journalRecord === null) {
            return [];
        }

        $ids = [];
        if (isset($journalRecord['insertedElementIds']) && is_array($journalRecord['insertedElementIds'])) {
            foreach ($journalRecord['insertedElementIds'] as $id) {
                $intId = (int) $id;
                if ($intId > 0) {
                    $ids[$intId] = $intId;
                }
            }
        }

        if (
            isset($journalRecord['cssCodeElementId'])
            && is_int($journalRecord['cssCodeElementId'])
            && $journalRecord['cssCodeElementId'] > 0
        ) {
            $ids[$journalRecord['cssCodeElementId']] = $journalRecord['cssCodeElementId'];
        }

        return array_values($ids);
    }

    /**
     * Recursively remove children whose node IDs appear in `$idLookup`.
     * Never removes `$node` itself (root is preserved).
     *
     * @param array<string, mixed> $node
     * @param array<int, true>     $idLookup
     */
    private function removeSubtreesByIds(
        array &$node,
        array $idLookup,
        bool $isRoot,
        ?int &$firstRemovedRootIndex
    ): int {
        if (!isset($node['children']) || !is_array($node['children'])) {
            return 0;
        }

        $removed = 0;
        $kept = [];

        foreach (array_values($node['children']) as $index => $child) {
            if (!is_array($child)) {
                continue;
            }

            $childId = isset($child['id']) ? (int) $child['id'] : 0;
            if ($childId > 0 && isset($idLookup[$childId])) {
                if ($isRoot && $firstRemovedRootIndex === null) {
                    $firstRemovedRootIndex = $index;
                }
                $removed++;
                continue;
            }

            $removed += $this->removeSubtreesByIds($child, $idLookup, false, $firstRemovedRootIndex);
            $kept[] = $child;
        }

        $node['children'] = $kept;

        return $removed;
    }

    /**
     * Append `$childNode` as the last child of the container node matching `$targetId`.
     *
     * @param array<string, mixed> $node
     * @param array<string, mixed> $childNode
     */
    private function appendChildToContainerById(array &$node, int $targetId, array $childNode): bool
    {
        $nodeId = isset($node['id']) ? (int) $node['id'] : 0;
        if ($nodeId === $targetId) {
            $type = isset($node['data']) && is_array($node['data']) && isset($node['data']['type'])
                ? (string) $node['data']['type']
                : '';

            if (!isset(self::CONTAINER_ELEMENT_TYPES[$type])) {
                return false;
            }

            if (!isset($node['children']) || !is_array($node['children'])) {
                $node['children'] = [];
            }
            $node['children'][] = $childNode;

            return true;
        }

        if (!isset($node['children']) || !is_array($node['children'])) {
            return false;
        }

        foreach ($node['children'] as &$child) {
            if (!is_array($child)) {
                continue;
            }

            if ($this->appendChildToContainerById($child, $targetId, $childNode)) {
                return true;
            }
        }
        unset($child);

        return false;
    }

    /**
     * Allocate a unique positive node ID and bump `_nextNodeId` on the tree.
     *
     * @param array<string, mixed> $tree
     */
    private function allocateNextNodeId(array &$tree): int
    {
        $maxExistingId = isset($tree['root']) && is_array($tree['root'])
            ? $this->findMaxNodeId($tree['root'])
            : 0;

        $currentNext = isset($tree['_nextNodeId']) && is_int($tree['_nextNodeId'])
            ? $tree['_nextNodeId']
            : 1;

        $allocated = max($currentNext, $maxExistingId + 1);
        $tree['_nextNodeId'] = $allocated + 1;

        return $allocated;
    }

    /**
     * @param array<string, mixed> $node
     */
    private function findMaxNodeId(array $node): int
    {
        $max = isset($node['id']) ? (int) $node['id'] : 0;

        if (!isset($node['children']) || !is_array($node['children'])) {
            return $max;
        }

        foreach ($node['children'] as $child) {
            if (!is_array($child)) {
                continue;
            }

            $childMax = $this->findMaxNodeId($child);
            if ($childMax > $max) {
                $max = $childMax;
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

        if (method_exists($error, 'get_error_code')) {
            $code = trim((string) $error->get_error_code());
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
