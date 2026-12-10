<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

/**
 * Pure, stateless planner for style placement transitions (local <-> shared <-> stashed/removed),
 * human-ownership protection checks, and canonical design-store ordering.
 *
 * Designed as small named functions so the integrator can wire CSS-A (shared), CSS-B (local),
 * CSS-C (lifecycle/GC), and CSS-D (budget gates) without coupling storage internals.
 *
 * Placement contract:
 * - activeRefCount === 0 && trashedRefCount === 0 => 'removed'
 * - activeRefCount === 0 && trashedRefCount > 0   => 'stashed'
 * - activeRefCount === 1                          => 'local'  (CSS-B territory)
 * - activeRefCount >= 2                           => 'shared' (CSS-A territory)
 */
final class PlacementTransitionPlanner
{
    public const PLACEMENT_REMOVED = 'removed';
    public const PLACEMENT_STASHED = 'stashed';
    public const PLACEMENT_LOCAL = 'local';
    public const PLACEMENT_SHARED = 'shared';

    public const ORIGIN_PLUGIN = 'plugin';
    public const ORIGIN_HUMAN = 'human';

    /**
     * Pure placement state derived from active and trashed reference counts.
     */
    public static function placementForRefCount(int $activeRefCount, int $trashedRefCount = 0): string
    {
        if ($activeRefCount >= 2) {
            return self::PLACEMENT_SHARED;
        }
        if ($activeRefCount === 1) {
            return self::PLACEMENT_LOCAL;
        }
        if ($trashedRefCount > 0) {
            return self::PLACEMENT_STASHED;
        }

        return self::PLACEMENT_REMOVED;
    }

    /**
     * Determine whether a live Oxygen selector or variable record must be protected from
     * automatic garbage collection or demotion because it was created or edited by a human.
     *
     * @param array<string, mixed>      $liveRecord    Current record in Oxygen's design store.
     * @param array<string, mixed>|null $registryEntry Plugin ownership record, or null if unknown.
     */
    public static function isHumanProtected(array $liveRecord, ?array $registryEntry): bool
    {
        if ($registryEntry === null) {
            return true;
        }

        $origin = is_string($registryEntry['origin'] ?? null) ? $registryEntry['origin'] : self::ORIGIN_PLUGIN;
        if ($origin !== self::ORIGIN_PLUGIN) {
            return true;
        }

        if (!empty($registryEntry['humanEdited'])) {
            return true;
        }

        $expectedHash = is_string($registryEntry['hash'] ?? null) ? $registryEntry['hash'] : '';
        if ($expectedHash === '') {
            return true;
        }

        return ImportJournal::hashValue($liveRecord) !== $expectedHash;
    }

    /**
     * Pure transition planner for a batch of style signature deltas.
     *
     * Computes exact promotion (`local -> shared`), demotion (`shared -> local`),
     * stash (`active -> stashed`), restoration (`removed|stashed -> local|shared`),
     * removal (`any -> removed`), and human-protected outcomes together with the
     * exact ordered, crash-safe rewrite sequence each transition requires.
     *
     * @param array<string, array{
     *     id: string,
     *     name: string,
     *     kind?: string,
     *     cssHash?: string,
     *     origin?: string,
     *     humanEdited?: bool,
     *     beforePosts?: list<int>,
     *     afterPosts?: list<int>,
     *     beforeTrashedPosts?: list<int>,
     *     afterTrashedPosts?: list<int>,
     *     currentPlacement?: string,
     *     hasRevisions?: bool
     * }> $deltas
     * @return array{
     *     promotions: list<array<string, mixed>>,
     *     demotions: list<array<string, mixed>>,
     *     removals: list<array<string, mixed>>,
     *     stashes: list<array<string, mixed>>,
     *     restorations: list<array<string, mixed>>,
     *     protectedHuman: list<array<string, mixed>>,
     *     noop: list<array<string, mixed>>
     * }
     */
    public static function planTransitions(array $deltas): array
    {
        $plan = [
            'promotions' => [],
            'demotions' => [],
            'removals' => [],
            'stashes' => [],
            'restorations' => [],
            'protectedHuman' => [],
            'noop' => [],
        ];

        $keys = array_keys($deltas);
        sort($keys, SORT_STRING);

        foreach ($keys as $key) {
            $delta = $deltas[$key];
            $id = $delta['id'];
            $name = $delta['name'];
            $kind = is_string($delta['kind'] ?? null) && $delta['kind'] !== '' ? $delta['kind'] : 'selector';
            $cssHash = is_string($delta['cssHash'] ?? null) ? $delta['cssHash'] : '';
            $origin = is_string($delta['origin'] ?? null) && $delta['origin'] !== '' ? $delta['origin'] : self::ORIGIN_PLUGIN;
            $humanEdited = !empty($delta['humanEdited']);
            $protected = $origin !== self::ORIGIN_PLUGIN || $humanEdited;

            $beforePosts = self::normalizePostIdList($delta['beforePosts'] ?? []);
            $afterPosts = self::normalizePostIdList($delta['afterPosts'] ?? []);
            $beforeTrashed = self::normalizePostIdList($delta['beforeTrashedPosts'] ?? []);
            $afterTrashed = self::normalizePostIdList($delta['afterTrashedPosts'] ?? []);

            $fromPlacement = is_string($delta['currentPlacement'] ?? null) && $delta['currentPlacement'] !== ''
                ? $delta['currentPlacement']
                : self::placementForRefCount(count($beforePosts), count($beforeTrashed));
            $toPlacement = self::placementForRefCount(count($afterPosts), count($afterTrashed));

            $addedPosts = array_values(array_diff($afterPosts, $beforePosts));
            $removedPosts = array_values(array_diff($beforePosts, $afterPosts));
            $hasRevisions = !empty($delta['hasRevisions']);

            $base = [
                'key' => $key,
                'id' => $id,
                'name' => $name,
                'kind' => $kind,
                'cssHash' => $cssHash,
                'fromPlacement' => $fromPlacement,
                'toPlacement' => $toPlacement,
                'beforePosts' => $beforePosts,
                'afterPosts' => $afterPosts,
                'beforeTrashedPosts' => $beforeTrashed,
                'afterTrashedPosts' => $afterTrashed,
                'addedPostIds' => $addedPosts,
                'removedPostIds' => $removedPosts,
            ];

            // 1. Removal (0 active, 0 trashed).
            if ($toPlacement === self::PLACEMENT_REMOVED) {
                if ($protected) {
                    $plan['protectedHuman'][] = array_merge($base, [
                        'transition' => 'keep_human_protected',
                        'reason' => $origin !== self::ORIGIN_PLUGIN ? 'human_created' : 'human_edited',
                        'rewrites' => [],
                    ]);
                    continue;
                }

                $rewrites = [];
                if ($hasRevisions && $removedPosts !== []) {
                    $rewrites[] = [
                        'op' => 'archive_for_revisions',
                        'target' => 'post_revision_archive',
                        'postIds' => $removedPosts,
                        'kind' => $kind,
                        'id' => $id,
                        'name' => $name,
                    ];
                }
                if ($fromPlacement === self::PLACEMENT_LOCAL && $beforePosts !== []) {
                    $rewrites[] = [
                        'op' => 'remove_local_rule',
                        'target' => 'post_local_css',
                        'postId' => $beforePosts[0],
                        'kind' => $kind,
                        'id' => $id,
                        'name' => $name,
                    ];
                }
                $rewrites[] = [
                    'op' => 'delete_global_record',
                    'target' => 'design_store',
                    'kind' => $kind,
                    'id' => $id,
                    'name' => $name,
                ];
                $rewrites[] = [
                    'op' => 'delete_registry_entry',
                    'target' => 'style_registry',
                    'kind' => $kind,
                    'key' => $key,
                ];
                $rewrites[] = [
                    'op' => 'regenerate_css',
                    'global' => true,
                    'postIds' => [],
                ];

                $plan['removals'][] = array_merge($base, [
                    'transition' => 'remove',
                    'rewrites' => $rewrites,
                ]);
                continue;
            }

            // 2. Stash on Trash (0 active, >=1 trashed).
            if ($toPlacement === self::PLACEMENT_STASHED) {
                if ($fromPlacement === self::PLACEMENT_STASHED) {
                    $plan['noop'][] = array_merge($base, [
                        'transition' => 'noop',
                        'rewrites' => [],
                    ]);
                    continue;
                }
                if ($protected) {
                    $plan['protectedHuman'][] = array_merge($base, [
                        'transition' => 'keep_human_protected',
                        'reason' => $origin !== self::ORIGIN_PLUGIN ? 'human_created' : 'human_edited',
                        'rewrites' => [],
                    ]);
                    continue;
                }

                $plan['stashes'][] = array_merge($base, [
                    'transition' => 'stash_on_trash',
                    'rewrites' => [
                        [
                            'op' => 'stash_record_on_trashed_posts',
                            'target' => 'post_trash_stash',
                            'postIds' => $afterTrashed,
                            'kind' => $kind,
                            'id' => $id,
                            'name' => $name,
                        ],
                        [
                            'op' => 'delete_global_record',
                            'target' => 'design_store',
                            'kind' => $kind,
                            'id' => $id,
                            'name' => $name,
                        ],
                        [
                            'op' => 'regenerate_css',
                            'global' => true,
                            'postIds' => [],
                        ],
                    ],
                ]);
                continue;
            }

            // 3. Restoration from stashed or removed into local/shared.
            if ($fromPlacement === self::PLACEMENT_STASHED || $fromPlacement === self::PLACEMENT_REMOVED) {
                $plan['restorations'][] = array_merge($base, [
                    'transition' => $toPlacement === self::PLACEMENT_SHARED
                        ? 'restore_to_shared'
                        : 'restore_to_local',
                    'rewrites' => [
                        [
                            'op' => 'restore_or_remap_record',
                            'target' => $toPlacement === self::PLACEMENT_SHARED ? 'design_store' : 'post_local_or_design_store',
                            'targetPlacement' => $toPlacement,
                            'postIds' => $afterPosts,
                            'kind' => $kind,
                            'id' => $id,
                            'name' => $name,
                            'cssHash' => $cssHash,
                        ],
                        [
                            'op' => 'regenerate_css',
                            'global' => true,
                            'postIds' => $afterPosts,
                        ],
                    ],
                ]);
                continue;
            }

            // 4. Promotion: local (1 active post) -> shared (>= 2 active posts).
            if ($fromPlacement === self::PLACEMENT_LOCAL && $toPlacement === self::PLACEMENT_SHARED) {
                $solePreviousPostId = $beforePosts[0] ?? 0;
                $rewrites = [
                    // Step 1: materialize in global store FIRST so no page ever renders unstyled on crash.
                    [
                        'op' => 'upsert_global_record',
                        'target' => 'design_store',
                        'kind' => $kind,
                        'id' => $id,
                        'name' => $name,
                        'cssHash' => $cssHash,
                    ],
                    // Step 2: bind global class/variable reference on all active posts.
                    [
                        'op' => 'attach_global_ref',
                        'target' => 'post_tree',
                        'postIds' => $afterPosts,
                        'kind' => $kind,
                        'id' => $id,
                        'name' => $name,
                    ],
                ];
                if ($solePreviousPostId > 0) {
                    // Step 3: drop redundant per-page local rule from the former sole owner.
                    $rewrites[] = [
                        'op' => 'remove_local_rule',
                        'target' => 'post_local_css',
                        'postId' => $solePreviousPostId,
                        'kind' => $kind,
                        'id' => $id,
                        'name' => $name,
                    ];
                }
                // Step 4: regenerate global selectors.css and affected post caches.
                $rewrites[] = [
                    'op' => 'regenerate_css',
                    'global' => true,
                    'postIds' => $afterPosts,
                ];

                $plan['promotions'][] = array_merge($base, [
                    'transition' => 'promote_local_to_shared',
                    'solePreviousPostId' => $solePreviousPostId,
                    'rewrites' => $rewrites,
                ]);
                continue;
            }

            // 5. Demotion: shared (>= 2 active posts) -> local (1 active post).
            if ($fromPlacement === self::PLACEMENT_SHARED && $toPlacement === self::PLACEMENT_LOCAL) {
                if ($protected) {
                    $plan['protectedHuman'][] = array_merge($base, [
                        'transition' => 'keep_human_protected',
                        'reason' => $origin !== self::ORIGIN_PLUGIN ? 'human_created' : 'human_edited',
                        'rewrites' => [],
                    ]);
                    continue;
                }

                $soleRemainingPostId = $afterPosts[0] ?? 0;
                $rewrites = [
                    // Step 1: materialize rule in the sole remaining page's local store FIRST (crash-safe).
                    [
                        'op' => 'write_local_rule',
                        'target' => 'post_local_css',
                        'postId' => $soleRemainingPostId,
                        'kind' => $kind,
                        'id' => $id,
                        'name' => $name,
                        'cssHash' => $cssHash,
                    ],
                    // Step 2: update sole remaining post tree to reference local binding if CSS-B uses local class/inline binding.
                    [
                        'op' => 'detach_global_ref',
                        'target' => 'post_tree',
                        'postId' => $soleRemainingPostId,
                        'kind' => $kind,
                        'id' => $id,
                        'name' => $name,
                    ],
                    // Step 3: remove from global site-wide selector store so other pages stop loading it.
                    [
                        'op' => 'delete_global_record',
                        'target' => 'design_store',
                        'kind' => $kind,
                        'id' => $id,
                        'name' => $name,
                    ],
                    // Step 4: regenerate smaller global selectors.css and sole post cache.
                    [
                        'op' => 'regenerate_css',
                        'global' => true,
                        'postIds' => $soleRemainingPostId > 0 ? [$soleRemainingPostId] : [],
                    ],
                ];

                $plan['demotions'][] = array_merge($base, [
                    'transition' => 'demote_shared_to_local',
                    'soleRemainingPostId' => $soleRemainingPostId,
                    'rewrites' => $rewrites,
                ]);
                continue;
            }

            $plan['noop'][] = array_merge($base, [
                'transition' => 'noop',
                'rewrites' => [],
            ]);
        }

        return $plan;
    }

    /**
     * Canonicalize selector order so the store and regenerated `selectors.css` are a pure
     * function of `(human/edited selectors, surviving plugin-owned selectors)`:
     * - `:root` always leads (matching Oxygen's `root_first()`).
     * - Human-created and human-edited selectors stay in their exact relative order.
     * - Unmodified plugin-owned selectors are sorted canonically by `(groupRank, name, id)`:
     *   0 = class selectors, 1 = custom/compound selectors, 2 = `@keyframes`.
     *
     * @param list<array<string, mixed>> $selectors
     * @param array<string, true>        $unmodifiedPluginIds Set of unmodified plugin-owned selector IDs.
     * @return list<array<string, mixed>>
     */
    public static function canonicalizeSelectors(array $selectors, array $unmodifiedPluginIds): array
    {
        $root = [];
        $humanOrEdited = [];
        $pluginUnmodified = [];

        foreach ($selectors as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id === ':root') {
                $root[] = $rec;
                continue;
            }
            if ($id !== '' && isset($unmodifiedPluginIds[$id])) {
                $pluginUnmodified[] = $rec;
                continue;
            }
            $humanOrEdited[] = $rec;
        }

        usort($pluginUnmodified, static function (array $a, array $b): int {
            $rankA = self::selectorGroupRank($a);
            $rankB = self::selectorGroupRank($b);
            if ($rankA !== $rankB) {
                return $rankA <=> $rankB;
            }
            $nameA = is_string($a['name'] ?? null) ? $a['name'] : '';
            $nameB = is_string($b['name'] ?? null) ? $b['name'] : '';
            $cmp = strcmp($nameA, $nameB);
            if ($cmp !== 0) {
                return $cmp;
            }
            $idA = is_string($a['id'] ?? null) ? $a['id'] : '';
            $idB = is_string($b['id'] ?? null) ? $b['id'] : '';
            return strcmp($idA, $idB);
        });

        return array_merge($root, $humanOrEdited, $pluginUnmodified);
    }

    /**
     * Canonicalize CSS variable order: human-created and human-edited variables stay in their
     * exact relative order, followed by unmodified plugin-owned variables sorted by name.
     *
     * @param list<array<string, mixed>> $variables
     * @param array<string, true>        $unmodifiedPluginIds
     * @return list<array<string, mixed>>
     */
    public static function canonicalizeVariables(array $variables, array $unmodifiedPluginIds): array
    {
        $humanOrEdited = [];
        $pluginUnmodified = [];

        foreach ($variables as $rec) {
            $id = is_string($rec['id'] ?? null) ? $rec['id'] : '';
            if ($id !== '' && isset($unmodifiedPluginIds[$id])) {
                $pluginUnmodified[] = $rec;
                continue;
            }
            $humanOrEdited[] = $rec;
        }

        usort($pluginUnmodified, static function (array $a, array $b): int {
            $nameA = is_string($a['cssVariableName'] ?? null) ? $a['cssVariableName'] : '';
            $nameB = is_string($b['cssVariableName'] ?? null) ? $b['cssVariableName'] : '';
            $cmp = strcmp($nameA, $nameB);
            if ($cmp !== 0) {
                return $cmp;
            }
            $idA = is_string($a['id'] ?? null) ? $a['id'] : '';
            $idB = is_string($b['id'] ?? null) ? $b['id'] : '';
            return strcmp($idA, $idB);
        });

        return array_merge($humanOrEdited, $pluginUnmodified);
    }

    /**
     * Prune empty plugin-created collections and order surviving plugin collections canonically
     * while preserving all non-plugin collections in their original order.
     *
     * @param list<string>               $liveCollections
     * @param array<string, true>        $pluginOwnedCollections
     * @param list<array<string, mixed>> $remainingRecords
     * @return list<string>
     */
    public static function canonicalizeCollections(
        array $liveCollections,
        array $pluginOwnedCollections,
        array $remainingRecords
    ): array {
        $usedCollections = [];
        foreach ($remainingRecords as $rec) {
            $col = is_string($rec['collection'] ?? null) ? $rec['collection'] : '';
            if ($col !== '') {
                $usedCollections[$col] = true;
            }
        }

        $humanCols = [];
        $pluginCols = [];
        $seen = [];

        foreach ($liveCollections as $col) {
            if ($col === '' || isset($seen[$col])) {
                continue;
            }
            $seen[$col] = true;
            if (isset($pluginOwnedCollections[$col])) {
                if (isset($usedCollections[$col])) {
                    $pluginCols[] = $col;
                }
            } else {
                $humanCols[] = $col;
            }
        }

        foreach (array_keys($usedCollections) as $col) {
            if (isset($seen[$col])) {
                continue;
            }
            $seen[$col] = true;
            if (isset($pluginOwnedCollections[$col])) {
                $pluginCols[] = $col;
            } else {
                $humanCols[] = $col;
            }
        }

        sort($pluginCols, SORT_STRING);

        return array_merge($humanCols, $pluginCols);
    }

    /**
     * @param array<string, mixed> $selector
     */
    private static function selectorGroupRank(array $selector): int
    {
        $name = is_string($selector['name'] ?? null) ? trim($selector['name']) : '';
        if ($name !== '' && preg_match('/^@(?:-(?:webkit|moz|o)-)?keyframes\s+/i', $name) === 1) {
            return 2;
        }
        if (($selector['type'] ?? '') === 'class') {
            return 0;
        }

        return 1;
    }

    /**
     * @param list<int> $postIds
     * @return list<int>
     */
    private static function normalizePostIdList(array $postIds): array
    {
        $set = [];
        foreach ($postIds as $pid) {
            $id = (int) $pid;
            if ($id > 0) {
                $set[$id] = $id;
            }
        }
        $list = array_values($set);
        sort($list, SORT_NUMERIC);
        return $list;
    }
}
