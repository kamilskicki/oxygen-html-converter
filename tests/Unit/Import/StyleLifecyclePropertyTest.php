<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use OxyHtmlConverter\Import\PlacementTransitionPlanner;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use OxyHtmlConverter\Plugin;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/stubs.php';

/**
 * Property-based lifecycle test proving that after any seeded random sequence of 300
 * operations across all 10 lifecycle categories, the Oxygen selector store and regenerated
 * `selectors.css` are byte-identical to a fresh import of only the surviving active pages
 * (with all human-created and human-edited selectors untouched).
 */
final class StyleLifecyclePropertyTest extends TestCase
{
    /** @var array<string, array{classes: array<string, string>, keyframes?: array<string, string>, custom?: array<string, string>, vars?: array<string, string>}> */
    private const PAGE_CATALOG = [
        'hero' => [
            'classes' => [
                'ohc-shared-wrap' => 'display: flex; flex-direction: column;',
                'ohc-shared-btn' => 'padding: 12px 24px; border-radius: 8px;',
                'ohc-hero-title' => 'font-size: 48px; color: var(--ohc-brand); animation-name: ohc-fadein;',
            ],
            'keyframes' => [
                '@keyframes ohc-fadein' => '@keyframes ohc-fadein { from { opacity: 0; } to { opacity: 1; } }',
            ],
            'vars' => [
                'ohc-brand' => '#1d4ed8',
            ],
        ],
        'pricing' => [
            'classes' => [
                'ohc-shared-wrap' => 'display: flex; flex-direction: column;',
                'ohc-shared-btn' => 'padding: 12px 24px; border-radius: 8px;',
                'ohc-pricing-card' => 'border: 1px solid #e5e7eb; padding: 24px;',
                'ohc-pricing-price' => 'font-size: 36px; font-weight: 700;',
            ],
            'custom' => [
                '.ohc-pricing-card:hover .ohc-pricing-price' => 'color: var(--ohc-accent);',
            ],
            'vars' => [
                'ohc-accent' => '#059669',
            ],
        ],
        'faq' => [
            'classes' => [
                'ohc-shared-wrap' => 'display: flex; flex-direction: column;',
                'ohc-faq-item' => 'border-bottom: 1px solid #d1d5db; padding: 16px 0;',
                'ohc-faq-q' => 'font-weight: 600; color: var(--ohc-brand);',
            ],
            'vars' => [
                'ohc-brand' => '#1d4ed8',
            ],
        ],
        'cta' => [
            'classes' => [
                'ohc-shared-btn' => 'padding: 12px 24px; border-radius: 8px;',
                'ohc-cta-box' => 'background-color: #111827; color: #ffffff; padding: 32px;',
            ],
        ],
        'footer' => [
            'classes' => [
                'ohc-footer-bar' => 'padding: 20px; font-size: 14px; color: #6b7280;',
                'ohc-footer-link' => 'text-decoration: underline;',
            ],
        ],
        'about' => [
            'classes' => [
                'ohc-shared-wrap' => 'display: flex; flex-direction: column;',
                'ohc-about-grid' => 'display: grid; gap: 24px;',
                'ohc-about-bio' => 'line-height: 1.6; color: var(--ohc-muted);',
            ],
            'vars' => [
                'ohc-muted' => '#4b5563',
            ],
        ],
    ];

    protected function tearDown(): void
    {
        Plugin::resetInstance();
        remove_all_filters();
        parent::tearDown();
    }

    public function testSeeded300OperationsAcrossAllTenOperationTypesMatchesFreshImportByteIdentically(): void
    {
        foreach ([20261210, 424242, 998877] as $seed) {
            $summary = $this->runSeededSequence($seed, 300);

            // Every one of the 10 operation categories must actually execute in the 300-op sequence.
            foreach ([
                'import',
                'replace',
                'undo',
                'trash',
                'untrash',
                'delete',
                'revision_restore',
                'duplicate',
                'skill_build',
                'skill_cleanup',
                'manual_edit',
            ] as $opName) {
                $this->assertGreaterThan(
                    0,
                    $summary['opCounts'][$opName] ?? 0,
                    sprintf('Seed %d failed to exercise operation "%s"', $seed, $opName)
                );
            }

            // Byte-identical selectors.css against fresh import of surviving pages!
            $this->assertSame(
                $summary['oracleCss'],
                $summary['actualCss'],
                sprintf('Seed %d: regenerated selectors.css diverged from fresh import of surviving pages', $seed)
            );

            // Byte-identical normalized selector & variable stores!
            $this->assertSame(
                $summary['oracleStoreJson'],
                $summary['actualStoreJson'],
                sprintf('Seed %d: selector/variable store diverged from fresh import of surviving pages', $seed)
            );

            // Zero orphans left behind!
            $this->assertSame(
                0,
                $summary['unmodifiedUnusedCount'],
                sprintf('Seed %d: found %d unmodified orphaned selectors/variables', $seed, $summary['unmodifiedUnusedCount'])
            );

            // Zero lost selector references on every surviving active post!
            $this->assertSame(
                [],
                $summary['danglingActiveRefs'],
                sprintf('Seed %d: surviving active page has broken selector references', $seed)
            );

            // Human-created and human-edited selectors preserved byte-identically!
            $this->assertTrue(
                $summary['humanPreserved'],
                sprintf('Seed %d: human-created or human-edited selector was deleted or altered', $seed)
            );
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function runSeededSequence(int $seed, int $opCount): array
    {
        [$rt, $journal, $service] = $this->bootFreshSimulatedEnv();

        // Seed 2 human-created selectors and 1 human-created variable BEFORE any imports.
        $humanSel1 = [
            'id' => 'human-sel-1',
            'name' => 'site-header',
            'type' => 'class',
            'collection' => 'Site Design',
            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'position: sticky; top: 0;']]],
            'children' => [],
        ];
        $humanSel2 = [
            'id' => 'human-sel-2',
            'name' => 'ohc-manual-brand',
            'type' => 'class',
            'collection' => 'Site Design',
            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'letter-spacing: 0.08em;']]],
            'children' => [],
        ];
        $humanVar1 = [
            'id' => 'human-var-1',
            'cssVariableName' => 'site-primary',
            'type' => 'color',
            'value' => '#000000',
            'collection' => 'Site Design',
        ];
        $rt->designStore['selectors'] = [$humanSel1, $humanSel2];
        $rt->designStore['selectorCollections'] = ['Site Design'];
        $rt->designStore['variables'] = [$humanVar1];
        $rt->designStore['variableCollections'] = ['Site Design'];

        // Seed a deterministic RNG state (LCG) so results are 100% reproducible across PHP versions.
        $rngState = $seed;
        $randInt = static function (int $min, int $max) use (&$rngState): int {
            $rngState = (int) (($rngState * 1103515245 + 12345) & 0x7fffffff);
            return $min + ($rngState % ($max - $min + 1));
        };

        $catalogKeys = array_keys(self::PAGE_CATALOG);
        /** @var array<int, array{status: string, kind: string, pages: list<string>, revisions: list<array{revId: int, pages: list<string>, removedClasses: list<string>}>, removedClasses: list<string>, undoable: bool, skillPrefix?: string, skillCollection?: string, skillSelIds?: list<string>, skillVarIds?: list<string>}> $modelPosts */
        $modelPosts = [];
        $humanEditedSelector = null;
        $humanEditedName = null;
        $skillSeq = 0;

        $opCounts = [
            'import' => 0,
            'replace' => 0,
            'undo' => 0,
            'trash' => 0,
            'untrash' => 0,
            'delete' => 0,
            'revision_restore' => 0,
            'duplicate' => 0,
            'skill_build' => 0,
            'skill_cleanup' => 0,
            'manual_edit' => 0,
        ];

        for ($step = 0; $step < $opCount; $step++) {
            $activePluginPosts = [];
            $trashedPluginPosts = [];
            $undoablePosts = [];
            $restorablePosts = [];
            $activeSkillPosts = [];

            foreach ($modelPosts as $pid => $meta) {
                if ($meta['kind'] === 'skill') {
                    if ($meta['status'] === 'active') {
                        $activeSkillPosts[] = $pid;
                    }
                    continue;
                }
                if ($meta['status'] === 'active') {
                    $activePluginPosts[] = $pid;
                    if ($meta['undoable']) {
                        $undoablePosts[] = $pid;
                    }
                    if ($meta['revisions'] !== []) {
                        $restorablePosts[] = $pid;
                    }
                } elseif ($meta['status'] === 'trash') {
                    $trashedPluginPosts[] = $pid;
                }
            }

            // Force at least one human edit of a plugin-created selector partway through to verify protection.
            if ($step === 40 && $humanEditedSelector === null) {
                foreach ($rt->designStore['selectors'] as $idx => $s) {
                    if (($s['name'] ?? '') === 'ohc-footer-bar') {
                        $rt->designStore['selectors'][$idx]['properties']['breakpoint_base']['custom_css']['custom_css'] = 'padding: 99px; /* human edit */';
                        $humanEditedSelector = $rt->designStore['selectors'][$idx];
                        $humanEditedName = 'ohc-footer-bar';
                        break;
                    }
                }
            }

            // Pick an operation weighted to thoroughly exercise all 10 categories.
            $roll = $randInt(1, 100);
            if ($step < 6 || count($activePluginPosts) < 2) {
                $op = 'import';
            } elseif ($roll <= 22) {
                $op = 'import';
            } elseif ($roll <= 36 && $activePluginPosts !== []) {
                $op = 'replace';
            } elseif ($roll <= 46 && $undoablePosts !== []) {
                $op = 'undo';
            } elseif ($roll <= 56 && $activePluginPosts !== []) {
                $op = 'trash';
            } elseif ($roll <= 66 && $trashedPluginPosts !== []) {
                $op = 'untrash';
            } elseif ($roll <= 75 && ($activePluginPosts !== [] || $trashedPluginPosts !== [])) {
                $op = 'delete';
            } elseif ($roll <= 83 && $restorablePosts !== []) {
                $op = 'revision_restore';
            } elseif ($roll <= 89 && $activePluginPosts !== []) {
                $op = 'duplicate';
            } elseif ($roll <= 94 && $activePluginPosts !== []) {
                $op = 'manual_edit';
            } elseif ($roll <= 97 && count($activeSkillPosts) < 2) {
                $op = 'skill_build';
            } elseif ($activeSkillPosts !== []) {
                $op = 'skill_cleanup';
            } else {
                $op = 'import';
            }

            switch ($op) {
                case 'import': {
                    $pageKey = $step === 5 ? 'footer' : $catalogKeys[$randInt(0, count($catalogKeys) - 1)];
                    $payload = $this->buildPayloadForCatalog($pageKey);
                    $this->queueVariablesForCatalog($rt, $pageKey);
                    $res = $service->import($payload, ImportTarget::createDraft('Page ' . $pageKey . ' #' . $step, 'page'));
                    $this->assertTrue($res->success, 'Import failed at step ' . $step . ': ' . ($res->error ?? ''));
                    $pid = (int) $res->postId;
                    $modelPosts[$pid] = [
                        'status' => 'active',
                        'kind' => 'plugin',
                        'pages' => [$pageKey],
                        'revisions' => [],
                        'removedClasses' => [],
                        'undoable' => true,
                    ];
                    $opCounts['import']++;
                    break;
                }

                case 'replace': {
                    $pid = $activePluginPosts[$randInt(0, count($activePluginPosts) - 1)];
                    // Save a WordPress revision snapshot before replacing (just like Oxygen save_document does).
                    $revId = (int) wp_insert_post([
                        'post_type' => 'revision',
                        'post_status' => 'inherit',
                        'post_parent' => $pid,
                        'post_title' => 'Rev before step ' . $step,
                    ]);
                    $rt->trees[$revId] = $rt->readTree($pid);
                    $modelPosts[$pid]['revisions'][] = [
                        'revId' => $revId,
                        'pages' => $modelPosts[$pid]['pages'],
                        'removedClasses' => $modelPosts[$pid]['removedClasses'],
                    ];

                    $newKey = $catalogKeys[$randInt(0, count($catalogKeys) - 1)];
                    $payload = $this->buildPayloadForCatalog($newKey);
                    $this->queueVariablesForCatalog($rt, $newKey);
                    $res = $service->import($payload, ImportTarget::existingPost($pid), ['replace' => true, 'force_replace' => true]);
                    $this->assertTrue($res->success, 'Replace failed at step ' . $step . ': ' . ($res->error ?? ''));

                    // If previous post had a journal, replace swapped the marked subtree; if duplicated without journal, it appended.
                    if ($modelPosts[$pid]['undoable']) {
                        $modelPosts[$pid]['pages'] = [$newKey];
                        $modelPosts[$pid]['removedClasses'] = [];
                    } else {
                        $modelPosts[$pid]['pages'][] = $newKey;
                    }
                    $modelPosts[$pid]['undoable'] = true;
                    $opCounts['replace']++;
                    break;
                }

                case 'undo': {
                    $pid = $undoablePosts[$randInt(0, count($undoablePosts) - 1)];
                    $res = $service->undo($pid, ['force' => true]);
                    $this->assertTrue($res->success, 'Undo failed at step ' . $step . ': ' . ($res->error ?? ''));
                    if (count($modelPosts[$pid]['pages']) <= 1) {
                        $modelPosts[$pid]['pages'] = [];
                        $modelPosts[$pid]['removedClasses'] = [];
                    } else {
                        array_pop($modelPosts[$pid]['pages']);
                    }
                    $modelPosts[$pid]['undoable'] = false;
                    $opCounts['undo']++;
                    break;
                }

                case 'trash': {
                    $pid = $activePluginPosts[$randInt(0, count($activePluginPosts) - 1)];
                    $oldStatus = (string) (get_post($pid)->post_status ?? 'draft');
                    wp_update_post(['ID' => $pid, 'post_status' => 'trash']);
                    do_action('transition_post_status', 'trash', $oldStatus, get_post($pid));
                    $modelPosts[$pid]['status'] = 'trash';
                    $opCounts['trash']++;
                    break;
                }

                case 'untrash': {
                    $pid = $trashedPluginPosts[$randInt(0, count($trashedPluginPosts) - 1)];
                    wp_update_post(['ID' => $pid, 'post_status' => 'publish']);
                    do_action('transition_post_status', 'publish', 'trash', get_post($pid));
                    $modelPosts[$pid]['status'] = 'active';
                    $opCounts['untrash']++;
                    break;
                }

                case 'delete': {
                    $candidates = array_merge($activePluginPosts, $trashedPluginPosts);
                    $pid = $candidates[$randInt(0, count($candidates) - 1)];
                    do_action('before_delete_post', $pid);
                    wp_delete_post($pid, true);
                    unset($rt->trees[$pid]);
                    foreach ($modelPosts[$pid]['revisions'] as $rev) {
                        wp_delete_post($rev['revId'], true);
                        unset($rt->trees[$rev['revId']]);
                    }
                    unset($modelPosts[$pid]);
                    $opCounts['delete']++;
                    break;
                }

                case 'revision_restore': {
                    $pid = $restorablePosts[$randInt(0, count($restorablePosts) - 1)];
                    $revs = $modelPosts[$pid]['revisions'];
                    $chosen = $revs[$randInt(0, count($revs) - 1)];
                    do_action('wp_restore_post_revision', $pid, $chosen['revId']);
                    $modelPosts[$pid]['pages'] = $chosen['pages'];
                    $modelPosts[$pid]['removedClasses'] = $chosen['removedClasses'];
                    // After revision restore, journal subtree may no longer match; treat as non-undoable or force-undoable.
                    $modelPosts[$pid]['undoable'] = false;
                    $opCounts['revision_restore']++;
                    break;
                }

                case 'duplicate': {
                    $srcId = $activePluginPosts[$randInt(0, count($activePluginPosts) - 1)];
                    $dupId = (int) wp_insert_post([
                        'post_type' => 'page',
                        'post_status' => 'draft',
                        'post_title' => 'Duplicate of ' . $srcId,
                    ]);
                    $srcTree = $rt->readTree($srcId);
                    if (is_array($srcTree)) {
                        $rt->trees[$dupId] = $srcTree;
                        do_action('added_post_meta', $step + 1, $dupId, '_oxygen_data');
                    }
                    $modelPosts[$dupId] = [
                        'status' => 'active',
                        'kind' => 'plugin',
                        'pages' => $modelPosts[$srcId]['pages'],
                        'revisions' => [],
                        'removedClasses' => $modelPosts[$srcId]['removedClasses'],
                        'undoable' => false,
                    ];
                    $opCounts['duplicate']++;
                    break;
                }

                case 'manual_edit': {
                    $pid = $activePluginPosts[$randInt(0, count($activePluginPosts) - 1)];
                    $tree = $rt->readTree($pid);
                    if (is_array($tree) && !empty($tree['root']['children'])) {
                        // Snapshot revision before manual edit too.
                        $revId = (int) wp_insert_post([
                            'post_type' => 'revision',
                            'post_status' => 'inherit',
                            'post_parent' => $pid,
                            'post_title' => 'Rev before manual edit ' . $step,
                        ]);
                        $rt->trees[$revId] = $tree;
                        $modelPosts[$pid]['revisions'][] = [
                            'revId' => $revId,
                            'pages' => $modelPosts[$pid]['pages'],
                            'removedClasses' => $modelPosts[$pid]['removedClasses'],
                        ];

                        // Remove or rename one plugin class on the first imported container to a human class.
                        $classes = $tree['root']['children'][0]['data']['properties']['meta']['classes'] ?? [];
                        if (is_array($classes) && $classes !== []) {
                            $selById = [];
                            foreach ($rt->designStore['selectors'] as $s) {
                                $selById[$s['id']] = $s['name'];
                            }
                            $removedId = array_pop($classes);
                            if (is_string($removedId) && isset($selById[$removedId]) && $selById[$removedId] !== 'site-header') {
                                $modelPosts[$pid]['removedClasses'][] = $selById[$removedId];
                            }
                            // Optionally rename to human class `site-header`.
                            if ($randInt(0, 1) === 1 && !in_array('human-sel-1', $classes, true)) {
                                $classes[] = 'human-sel-1';
                            }
                            $tree['root']['children'][0]['data']['properties']['meta']['classes'] = array_values($classes);
                            $rt->trees[$pid] = $tree;
                            do_action('breakdance_after_save_document', $pid);
                            $opCounts['manual_edit']++;
                        }
                    }
                    break;
                }

                case 'skill_build': {
                    $skillSeq++;
                    $pfx = 'sk' . $skillSeq . '-';
                    $col = 'sk' . $skillSeq;
                    $skillPostId = (int) wp_insert_post([
                        'post_type' => 'page',
                        'post_status' => 'publish',
                        'post_title' => 'Skill Page ' . $skillSeq,
                    ]);
                    $selId = 'skill-sel-' . $skillSeq;
                    $varId = 'skill-var-' . $skillSeq;
                    $rt->designStore['selectors'][] = [
                        'id' => $selId,
                        'name' => $pfx . 'hero',
                        'type' => 'class',
                        'collection' => $col,
                        'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'padding: 40px;']]],
                        'children' => [],
                    ];
                    if (!in_array($col, $rt->designStore['selectorCollections'], true)) {
                        $rt->designStore['selectorCollections'][] = $col;
                    }
                    $rt->designStore['variables'][] = [
                        'id' => $varId,
                        'cssVariableName' => $pfx . 'bg',
                        'type' => 'color',
                        'value' => '#fafafa',
                        'collection' => $col,
                    ];
                    if (!in_array($col, $rt->designStore['variableCollections'], true)) {
                        $rt->designStore['variableCollections'][] = $col;
                    }
                    $rt->trees[$skillPostId] = [
                        'root' => [
                            'id' => 1,
                            'data' => ['type' => 'root', 'properties' => []],
                            'children' => [[
                                'id' => 2,
                                'data' => [
                                    'type' => 'OxygenElements\\Container',
                                    'properties' => [
                                        'meta' => ['classes' => [$selId]],
                                        'settings' => [
                                            'advanced' => [
                                                'attributes' => [
                                                    ['name' => 'data-oxy-skill-prefix', 'value' => $pfx],
                                                    ['name' => 'data-oxy-skill-collection', 'value' => $col],
                                                ],
                                            ],
                                        ],
                                    ],
                                ],
                                'children' => [],
                            ]],
                        ],
                        '_nextNodeId' => 3,
                        'status' => 'exported',
                    ];
                    do_action('added_post_meta', $step + 1, $skillPostId, '_oxygen_data');
                    $modelPosts[$skillPostId] = [
                        'status' => 'active',
                        'kind' => 'skill',
                        'pages' => [],
                        'revisions' => [],
                        'removedClasses' => [],
                        'undoable' => false,
                        'skillPrefix' => $pfx,
                        'skillCollection' => $col,
                        'skillSelIds' => [$selId],
                        'skillVarIds' => [$varId],
                    ];
                    $opCounts['skill_build']++;
                    break;
                }

                case 'skill_cleanup': {
                    $spid = $activeSkillPosts[$randInt(0, count($activeSkillPosts) - 1)];
                    $meta = $modelPosts[$spid];
                    $selIdSet = array_fill_keys($meta['skillSelIds'] ?? [], true);
                    $varIdSet = array_fill_keys($meta['skillVarIds'] ?? [], true);
                    $col = (string) ($meta['skillCollection'] ?? '');

                    // Exact cleanup.cjs sequence: trash post, delete skill selectors, delete skill variables.
                    wp_update_post(['ID' => $spid, 'post_status' => 'trash']);
                    do_action('transition_post_status', 'trash', 'publish', get_post($spid));
                    $rt->designStore['selectors'] = array_values(array_filter(
                        $rt->designStore['selectors'],
                        static fn (array $s): bool => !isset($selIdSet[$s['id'] ?? ''])
                    ));
                    $rt->designStore['selectorCollections'] = array_values(array_filter(
                        $rt->designStore['selectorCollections'],
                        static fn (string $c): bool => $c !== $col
                    ));
                    $rt->designStore['variables'] = array_values(array_filter(
                        $rt->designStore['variables'],
                        static fn (array $v): bool => !isset($varIdSet[$v['id'] ?? ''])
                    ));
                    $rt->designStore['variableCollections'] = array_values(array_filter(
                        $rt->designStore['variableCollections'],
                        static fn (string $c): bool => $c !== $col
                    ));
                    unset($modelPosts[$spid]);
                    $opCounts['skill_cleanup']++;
                    break;
                }
            }
        }

        // Capture actual post-300-op state.
        $actualStore = $rt->readDesignStore();
        $actualCss = $this->renderSelectorsCss($actualStore['selectors'], $actualStore['variables']);
        $actualStoreJson = $this->canonicalizeStoreForComparison($actualStore);

        // Verify ZERO unmodified orphans via manual safety scan.
        $unusedScan = $service->findUnusedImportedSelectors();
        $unmodifiedUnusedCount = 0;
        foreach ($unusedScan['items'] ?? [] as $item) {
            if (empty($item['edited'])) {
                $unmodifiedUnusedCount++;
            }
        }

        // Verify ZERO broken selector references on all surviving active posts.
        $liveSelIds = [];
        foreach ($actualStore['selectors'] as $s) {
            $liveSelIds[$s['id']] = true;
        }
        $danglingActiveRefs = [];
        foreach ($modelPosts as $pid => $meta) {
            if ($meta['status'] !== 'active') {
                continue;
            }
            $tree = $rt->readTree($pid);
            if (!is_array($tree)) {
                continue;
            }
            foreach ($this->extractClassIdsFromTree($tree) as $cid) {
                if (!isset($liveSelIds[$cid])) {
                    $danglingActiveRefs[] = $pid . ':' . $cid;
                }
            }
        }

        // Verify all human-created & human-edited selectors survived byte-identically.
        $actualByName = [];
        foreach ($actualStore['selectors'] as $s) {
            $actualByName[$s['name']] = $s;
        }
        $actualVarsByName = [];
        foreach ($actualStore['variables'] as $v) {
            $actualVarsByName[$v['cssVariableName']] = $v;
        }
        $humanPreserved = isset($actualByName['site-header'])
            && ImportJournal::hashValue($actualByName['site-header']) === ImportJournal::hashValue($humanSel1)
            && isset($actualByName['ohc-manual-brand'])
            && ImportJournal::hashValue($actualByName['ohc-manual-brand']) === ImportJournal::hashValue($humanSel2)
            && isset($actualVarsByName['site-primary'])
            && ImportJournal::hashValue($actualVarsByName['site-primary']) === ImportJournal::hashValue($humanVar1);
        if ($humanEditedSelector !== null && $humanEditedName !== null) {
            $humanPreserved = $humanPreserved
                && isset($actualByName[$humanEditedName])
                && ImportJournal::hashValue($actualByName[$humanEditedName]) === ImportJournal::hashValue($humanEditedSelector);
        }

        // Build ORACLE: fresh environment with ONLY the human/edited selectors, surviving active
        // skill pages, and a fresh import of ONLY the surviving active plugin pages!
        [$oracleRt, , $oracleService] = $this->bootFreshSimulatedEnv();
        $oracleRt->designStore['selectors'] = [$humanSel1, $humanSel2];
        $oracleRt->designStore['selectorCollections'] = ['Site Design'];
        $oracleRt->designStore['variables'] = [$humanVar1];
        $oracleRt->designStore['variableCollections'] = ['Site Design'];

        // Preserve any surviving active skill pages in oracle.
        foreach ($modelPosts as $meta) {
            if ($meta['kind'] !== 'skill' || $meta['status'] !== 'active') {
                continue;
            }
            $pfx = (string) ($meta['skillPrefix'] ?? '');
            $col = (string) ($meta['skillCollection'] ?? '');
            $oracleRt->designStore['selectors'][] = [
                'id' => $meta['skillSelIds'][0],
                'name' => $pfx . 'hero',
                'type' => 'class',
                'collection' => $col,
                'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'padding: 40px;']]],
                'children' => [],
            ];
            if (!in_array($col, $oracleRt->designStore['selectorCollections'], true)) {
                $oracleRt->designStore['selectorCollections'][] = $col;
            }
            $oracleRt->designStore['variables'][] = [
                'id' => $meta['skillVarIds'][0],
                'cssVariableName' => $pfx . 'bg',
                'type' => 'color',
                'value' => '#fafafa',
                'collection' => $col,
            ];
            if (!in_array($col, $oracleRt->designStore['variableCollections'], true)) {
                $oracleRt->designStore['variableCollections'][] = $col;
            }
        }

        // If a human edited `ohc-footer-bar`, seed that human-edited record in oracle BEFORE fresh imports
        // (matching a site that already has that human-edited selector).
        if ($humanEditedSelector !== null && $humanEditedName !== null) {
            $oracleRt->designStore['selectors'][] = $humanEditedSelector;
            if (!in_array('Imported HTML', $oracleRt->designStore['selectorCollections'], true)) {
                $oracleRt->designStore['selectorCollections'][] = 'Imported HTML';
            }
            // Register its original creation cssHash so fresh imports reuse the human-edited selector.
            $origFooterPayload = $this->buildPayloadForCatalog('footer');
            $oracleService->lifecycleManager()->registryStore()->mutateEntries(
                \OxyHtmlConverter\Import\StyleRegistryStore::KIND_SELECTOR,
                [$humanEditedName],
                static function (array &$entries) use ($humanEditedSelector, $humanEditedName, $origFooterPayload): void {
                    $san = (new DialectSanitizer())->sanitize($origFooterPayload);
                    $entries[$humanEditedName] = [
                        'id' => $humanEditedSelector['id'],
                        'name' => $humanEditedName,
                        'hash' => 'original-pre-edit-hash',
                        'cssHash' => self::computeCssHashForSelector($san->css, $humanEditedName),
                        'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                        'humanEdited' => true,
                        'posts' => [],
                        'trashedPosts' => [],
                        'collection' => 'Imported HTML',
                    ];
                }
            );
        }

        // Freshly import ONLY surviving active plugin pages (applying any manual class removals).
        foreach ($modelPosts as $pid => $meta) {
            if ($meta['kind'] !== 'plugin' || $meta['status'] !== 'active' || $meta['pages'] === []) {
                continue;
            }
            $removedSet = array_fill_keys($meta['removedClasses'], true);
            $freshPostId = null;
            foreach ($meta['pages'] as $pageKey) {
                $payload = $this->buildPayloadForCatalog($pageKey, $removedSet);
                if (trim($payload->html) === '<div class="">Page ' . $pageKey . '</div>') {
                    continue;
                }
                $this->queueVariablesForCatalog($oracleRt, $pageKey, $removedSet);
                $target = $freshPostId === null
                    ? ImportTarget::createDraft('Fresh ' . $pid, 'page')
                    : ImportTarget::existingPost($freshPostId);
                $res = $oracleService->import($payload, $target);
                $this->assertTrue($res->success, 'Oracle import failed: ' . ($res->error ?? ''));
                $freshPostId = (int) $res->postId;
            }
        }

        // Canonicalize oracle human/skill collections identically when no plugin selectors exist.
        $oracleStore = $oracleRt->readDesignStore();
        $oracleCss = $this->renderSelectorsCss($oracleStore['selectors'], $oracleStore['variables']);
        $oracleStoreJson = $this->canonicalizeStoreForComparison($oracleStore);

        return [
            'opCounts' => $opCounts,
            'actualCss' => $actualCss,
            'oracleCss' => $oracleCss,
            'actualStoreJson' => $actualStoreJson,
            'oracleStoreJson' => $oracleStoreJson,
            'unmodifiedUnusedCount' => $unmodifiedUnusedCount,
            'danglingActiveRefs' => $danglingActiveRefs,
            'humanPreserved' => $humanPreserved,
        ];
    }

    /**
     * @return array{0: FakeOxygenRuntime, 1: ImportJournal, 2: ImportService, 3: Plugin}
     */
    private function bootFreshSimulatedEnv(): array
    {
        remove_all_filters();
        Plugin::resetInstance();
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_options_autoload'] = [];
        $GLOBALS['__wp_transients'] = [];
        $GLOBALS['__wp_current_user_id'] = 1;
        $GLOBALS['__wp_next_post_id'] = 100;
        $GLOBALS['__wp_post_type_objects'] = [];

        $rt = new FakeOxygenRuntime();
        $idCounter = 0;

        $rt->htmlToPageHandler = static function (int $postId, string $html, array $args, FakeOxygenRuntime $rt) use (&$idCounter): array {
            $marker = '';
            if (preg_match('/\bdata-ohc-import="([^"]+)"/', $html, $m) === 1) {
                $marker = $m[1];
            }
            $classes = [];
            if (preg_match_all('/\bclass="([^"]*)"/', $html, $cm)) {
                foreach ($cm[1] as $raw) {
                    foreach (preg_split('/\s+/', trim($raw)) ?: [] as $tok) {
                        if ($tok !== '') {
                            $classes[$tok] = true;
                        }
                    }
                }
            }
            $classNames = array_keys($classes);

            $styleCss = '';
            if (preg_match('/<style>([\s\S]*?)<\/style>/i', $html, $sm) === 1) {
                $styleCss = $sm[1];
            }

            $col = is_string($args['collection'] ?? null) ? $args['collection'] : 'Imported HTML';
            $varCol = is_string($args['variables_collection'] ?? null) ? $args['variables_collection'] : $col;

            $byName = [];
            foreach ($rt->designStore['selectors'] as $idx => $s) {
                $byName[$s['name']] = $idx;
            }

            $created = 0;
            $selIds = [];

            // Parse single-class rules.
            $classRules = [];
            if (preg_match_all('/(?:^|\n)\s*\.([A-Za-z0-9_-]+)\s*\{([^}]*)\}/', $styleCss, $rm, PREG_SET_ORDER)) {
                foreach ($rm as $r) {
                    $classRules[$r[1]] = trim($r[2]);
                }
            }
            foreach ($classNames as $cn) {
                if (isset($byName[$cn])) {
                    $selIds[] = $rt->designStore['selectors'][$byName[$cn]]['id'];
                } else {
                    $id = 'sel-' . (++$idCounter) . '-' . $cn;
                    $rt->designStore['selectors'][] = [
                        'id' => $id,
                        'name' => $cn,
                        'type' => 'class',
                        'collection' => $col,
                        'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => $classRules[$cn] ?? '']]],
                        'children' => [],
                    ];
                    if (!in_array($col, $rt->designStore['selectorCollections'], true)) {
                        $rt->designStore['selectorCollections'][] = $col;
                    }
                    $byName[$cn] = count($rt->designStore['selectors']) - 1;
                    $selIds[] = $id;
                    $created++;
                }
            }

            // Parse compound custom selectors like `.ohc-pricing-card:hover .ohc-pricing-price { ... }`.
            if (preg_match_all('/(?:^|\n)\s*(\.[A-Za-z0-9_-]+:[A-Za-z0-9_-]+\s+\.[A-Za-z0-9_-]+)\s*\{([^}]*)\}/', $styleCss, $cm2, PREG_SET_ORDER)) {
                foreach ($cm2 as $r) {
                    $cName = trim($r[1]);
                    if (!isset($byName[$cName])) {
                        $id = 'sel-' . (++$idCounter) . '-custom';
                        $rt->designStore['selectors'][] = [
                            'id' => $id,
                            'name' => $cName,
                            'type' => 'custom',
                            'collection' => $col,
                            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => trim($r[2])]]],
                            'children' => [],
                        ];
                        if (!in_array($col, $rt->designStore['selectorCollections'], true)) {
                            $rt->designStore['selectorCollections'][] = $col;
                        }
                        $byName[$cName] = count($rt->designStore['selectors']) - 1;
                        $created++;
                    }
                }
            }

            // Parse @keyframes rules.
            if (preg_match_all('/@keyframes\s+([A-Za-z0-9_-]+)\s*\{([\s\S]*?\}\s*)\}/', $styleCss, $km, PREG_SET_ORDER)) {
                foreach ($km as $k) {
                    $kfName = '@keyframes ' . $k[1];
                    if (!isset($byName[$kfName])) {
                        $id = 'sel-' . (++$idCounter) . '-kf';
                        $rt->designStore['selectors'][] = [
                            'id' => $id,
                            'name' => $kfName,
                            'type' => 'custom',
                            'collection' => $col,
                            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => trim($k[0])]]],
                            'children' => [],
                        ];
                        if (!in_array($col, $rt->designStore['selectorCollections'], true)) {
                            $rt->designStore['selectorCollections'][] = $col;
                        }
                        $byName[$kfName] = count($rt->designStore['selectors']) - 1;
                        $created++;
                    }
                }
            }

            // Create queued variables if not already present.
            $createdVars = 0;
            $existingVarNames = [];
            foreach ($rt->designStore['variables'] as $v) {
                $existingVarNames[$v['cssVariableName']] = true;
            }
            if ($rt->nextVariablesToCreate !== []) {
                foreach ($rt->nextVariablesToCreate as $v) {
                    if (!isset($existingVarNames[$v['cssVariableName']])) {
                        $v['collection'] = $v['collection'] ?? $varCol;
                        $rt->designStore['variables'][] = $v;
                        $existingVarNames[$v['cssVariableName']] = true;
                        if (!in_array($v['collection'], $rt->designStore['variableCollections'], true)) {
                            $rt->designStore['variableCollections'][] = $v['collection'];
                        }
                        $createdVars++;
                    }
                }
                $rt->nextVariablesToCreate = [];
            }

            $tree = $rt->trees[$postId] ?? [
                'root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => []],
                '_nextNodeId' => 100,
                'status' => 'exported',
            ];
            $nodeId = $tree['_nextNodeId']++;
            $tree['root']['children'][] = [
                'id' => $nodeId,
                'data' => [
                    'type' => 'OxygenElements\\Container',
                    'properties' => [
                        'meta' => ['classes' => $selIds],
                        'settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => $marker]]]],
                    ],
                ],
                'children' => [],
            ];
            $rt->trees[$postId] = $tree;

            return [
                'success' => true,
                'inserted_element_ids' => [$nodeId],
                'created_selectors' => $created,
                'created_variables' => $createdVars,
                'created_blocks' => [],
                'warnings' => [],
            ];
        };

        $journal = new ImportJournal();
        $service = new ImportService($rt, new DialectSanitizer(), $journal);
        $plugin = new Plugin($rt, $journal, $service, new LegacyStyleEmitter(static fn (): int => 0));
        return [$rt, $journal, $service, $plugin];
    }

    /**
     * @param array<string, true> $excludeClasses
     */
    private function buildPayloadForCatalog(string $pageKey, array $excludeClasses = []): DialectPayload
    {
        $spec = self::PAGE_CATALOG[$pageKey];
        $classes = [];
        $cssParts = [];
        foreach ($spec['classes'] as $name => $decl) {
            if (isset($excludeClasses[$name])) {
                continue;
            }
            $classes[] = $name;
            $cssParts[] = '.' . $name . ' { ' . $decl . ' }';
        }
        $joinedClassCss = implode("\n", $cssParts);

        foreach ($spec['custom'] ?? [] as $sel => $decl) {
            $keep = false;
            foreach ($classes as $cn) {
                if (str_contains($sel, '.' . $cn)) {
                    $keep = true;
                    break;
                }
            }
            if ($keep) {
                $cssParts[] = $sel . ' { ' . $decl . ' }';
            }
        }
        foreach ($spec['keyframes'] ?? [] as $kfName => $kfRule) {
            $bare = trim(substr($kfName, strlen('@keyframes ')));
            if (str_contains($joinedClassCss, $bare)) {
                $cssParts[] = $kfRule;
            }
        }

        return new DialectPayload(
            '<div class="' . implode(' ', $classes) . '">Page ' . $pageKey . '</div>',
            implode("\n", $cssParts)
        );
    }

    /**
     * @param array<string, true> $excludeClasses
     */
    private function queueVariablesForCatalog(FakeOxygenRuntime $rt, string $pageKey, array $excludeClasses = []): void
    {
        $spec = self::PAGE_CATALOG[$pageKey];
        $payload = $this->buildPayloadForCatalog($pageKey, $excludeClasses);
        $vars = [];
        foreach ($spec['vars'] ?? [] as $vName => $vVal) {
            if (str_contains($payload->css, '--' . $vName)) {
                $vars[] = [
                    'id' => 'var-' . $vName,
                    'cssVariableName' => $vName,
                    'type' => 'color',
                    'value' => $vVal,
                ];
            }
        }
        $rt->nextVariablesToCreate = $vars;
    }

    /**
     * Deterministic simulation of Oxygen's `selectors.twig` / `cssForSelectors()` output.
     *
     * @param list<array<string, mixed>> $selectors
     * @param list<array<string, mixed>> $variables
     */
    private function renderSelectorsCss(array $selectors, array $variables): string
    {
        $chunks = [];
        if ($variables !== []) {
            $varDecls = [];
            foreach ($variables as $v) {
                $vName = (string) ($v['cssVariableName'] ?? '');
                $vVal = (string) ($v['value'] ?? '');
                if ($vName !== '') {
                    $varDecls[] = '--' . $vName . ': ' . $vVal . ';';
                }
            }
            if ($varDecls !== []) {
                $chunks[] = ":root {\n  " . implode("\n  ", $varDecls) . "\n}";
            }
        }
        foreach ($selectors as $sel) {
            $name = (string) ($sel['name'] ?? '');
            $type = (string) ($sel['type'] ?? 'class');
            $customCss = (string) ($sel['properties']['breakpoint_base']['custom_css']['custom_css'] ?? '');
            if (str_starts_with($name, '@keyframes ')) {
                $chunks[] = $customCss;
            } else {
                $header = $type === 'class' ? '.' . $name : $name;
                $chunks[] = $header . ' { ' . $customCss . ' }';
            }
        }
        return implode("\n", $chunks);
    }

    /**
     * Normalize random IDs (Oxygen uses wp_generate_uuid4() per fresh import) while keeping
     * exact record order, names, types, properties, children, and collections byte-exact.
     *
     * @param array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * } $store
     */
    private function canonicalizeStoreForComparison(array $store): string
    {
        $normSel = [];
        foreach ($store['selectors'] as $s) {
            unset($s['id']);
            $normSel[] = $s;
        }
        $normVar = [];
        foreach ($store['variables'] as $v) {
            unset($v['id']);
            $normVar[] = $v;
        }
        return (string) wp_json_encode([
            'selectors' => $normSel,
            'selectorCollections' => $store['selectorCollections'],
            'variables' => $normVar,
            'variableCollections' => $store['variableCollections'],
        ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    }

    /**
     * @param array<string, mixed> $tree
     * @return list<string>
     */
    private function extractClassIdsFromTree(array $tree): array
    {
        $out = [];
        $walk = static function (array $node) use (&$walk, &$out): void {
            $classes = $node['data']['properties']['meta']['classes'] ?? null;
            if (is_array($classes)) {
                foreach ($classes as $c) {
                    if (is_string($c) && $c !== '') {
                        $out[] = $c;
                    }
                }
            }
            foreach (is_array($node['children'] ?? null) ? $node['children'] : [] as $ch) {
                if (is_array($ch)) {
                    $walk($ch);
                }
            }
        };
        if (is_array($tree['root'] ?? null)) {
            $walk($tree['root']);
        }
        return $out;
    }

    private static function computeCssHashForSelector(string $css, string $selectorName): string
    {
        $rt = new FakeOxygenRuntime();
        $svc = new ImportService($rt);
        $ref = new \ReflectionMethod($svc, 'extractSelectorCssHashes');
        /** @var array<string, string> $hashes */
        $hashes = $ref->invoke($svc, $css);
        return $hashes[$selectorName] ?? '';
    }
}
