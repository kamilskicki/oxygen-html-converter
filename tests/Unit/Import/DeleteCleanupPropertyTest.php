<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use OxyHtmlConverter\Plugin;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/stubs.php';

/**
 * Seeded property test verifying design-store and registry invariants across random
 * sequences of import, replace, undo, trash/untrash, permanent delete, human selector
 * additions (before and after imports), and human edits of plugin selectors.
 */
final class DeleteCleanupPropertyTest extends TestCase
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
        ImportJournal::resetDeleteQueue();
        Plugin::resetInstance();
        remove_all_filters();
        parent::tearDown();
    }

    public function testSeeded300OperationSequencesPreserveAllLifecycleInvariants(): void
    {
        foreach ([20261210, 424242, 998877] as $seed) {
            $opCounts = $this->runSeededSequence($seed, 300);

            foreach ([
                'import',
                'replace',
                'undo',
                'trash',
                'untrash',
                'delete',
                'batch_delete',
                'human_add_selector',
                'human_edit_plugin_selector',
            ] as $opName) {
                $this->assertGreaterThan(
                    0,
                    $opCounts[$opName] ?? 0,
                    sprintf('Seed %d failed to exercise operation "%s"', $seed, $opName)
                );
            }
        }
    }

    /**
     * @return array<string, int>
     */
    private function runSeededSequence(int $seed, int $opCount): array
    {
        $orderSeq = 0;
        /** @var array<string, int> $selectorOrder */
        $selectorOrder = [];

        [$rt, $journal, $service] = $this->bootFreshEnv($orderSeq, $selectorOrder);

        /** @var array<string, string> $humanCreatedSelectors Map of selector ID => canonical hash */
        $humanCreatedSelectors = [];
        /** @var array<string, string> $humanEditedSelectors Map of selector ID => canonical edited hash */
        $humanEditedSelectors = [];
        /** @var array<string, string> $humanCreatedVariables Map of variable ID => canonical hash */
        $humanCreatedVariables = [];

        // Seed initial human-created selectors and variable BEFORE any imports.
        $initialHumanSelectors = [
            [
                'id' => 'human-sel-1',
                'name' => 'site-header',
                'type' => 'class',
                'collection' => 'Site Design',
                'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'position: sticky; top: 0;']]],
                'children' => [],
            ],
            [
                'id' => 'human-sel-2',
                'name' => 'ohc-manual-brand',
                'type' => 'class',
                'collection' => 'Site Design',
                'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'letter-spacing: 0.08em;']]],
                'children' => [],
            ],
        ];
        foreach ($initialHumanSelectors as $hs) {
            $rt->designStore['selectors'][] = $hs;
            $selectorOrder[$hs['id']] = ++$orderSeq;
            $humanCreatedSelectors[$hs['id']] = ImportJournal::hashValue($hs);
        }
        $rt->designStore['selectorCollections'] = ['Site Design'];

        $humanVar1 = [
            'id' => 'human-var-1',
            'cssVariableName' => 'site-primary',
            'type' => 'color',
            'value' => '#000000',
            'collection' => 'Site Design',
        ];
        $rt->designStore['variables'] = [$humanVar1];
        $rt->designStore['variableCollections'] = ['Site Design'];
        $humanCreatedVariables[$humanVar1['id']] = ImportJournal::hashValue($humanVar1);

        // Deterministic LCG for reproducibility across PHP versions.
        $rngState = $seed;
        $randInt = static function (int $min, int $max) use (&$rngState): int {
            $rngState = (int) (($rngState * 1103515245 + 12345) & 0x7fffffff);
            return $min + ($rngState % ($max - $min + 1));
        };

        $catalogKeys = array_keys(self::PAGE_CATALOG);
        /** @var array<int, array{status: string}> $survivingPosts Map of post ID => status ('active'|'trash') */
        $survivingPosts = [];
        $humanSeq = 2;
        $editSeq = 0;

        $opCounts = [
            'import' => 0,
            'replace' => 0,
            'undo' => 0,
            'trash' => 0,
            'untrash' => 0,
            'delete' => 0,
            'batch_delete' => 0,
            'human_add_selector' => 0,
            'human_edit_plugin_selector' => 0,
        ];

        for ($step = 0; $step < $opCount; $step++) {
            $activePosts = [];
            $trashedPosts = [];
            foreach ($survivingPosts as $pid => $meta) {
                if ($meta['status'] === 'active') {
                    $activePosts[] = $pid;
                } elseif ($meta['status'] === 'trash') {
                    $trashedPosts[] = $pid;
                }
            }

            // Pick a weighted operation.
            $roll = $randInt(1, 100);
            $allDeletable = array_merge($activePosts, $trashedPosts);
            if ($step < 4 || count($activePosts) < 2) {
                $op = 'import';
            } elseif ($roll <= 28) {
                $op = 'import';
            } elseif ($roll <= 44 && $activePosts !== []) {
                $op = 'replace';
            } elseif ($roll <= 55 && $activePosts !== []) {
                $op = 'undo';
            } elseif ($roll <= 65 && $activePosts !== []) {
                $op = 'trash';
            } elseif ($roll <= 73 && $trashedPosts !== []) {
                $op = 'untrash';
            } elseif ($roll <= 82 && $allDeletable !== []) {
                $op = 'delete';
            } elseif ($roll <= 88 && count($allDeletable) >= 2) {
                $op = 'batch_delete';
            } elseif ($roll <= 94) {
                $op = 'human_add_selector';
            } else {
                $op = 'human_edit_plugin_selector';
            }

            switch ($op) {
                case 'import': {
                    $pageKey = $catalogKeys[$randInt(0, count($catalogKeys) - 1)];
                    $payload = $this->buildPayloadForCatalog($pageKey);
                    $this->queueVariablesForCatalog($rt, $pageKey);
                    $res = $service->import($payload, ImportTarget::createDraft('Page ' . $pageKey . ' #' . $step, 'page'));
                    $this->assertTrue($res->success, sprintf('Seed %d step %d import failed: %s', $seed, $step, (string) $res->error));
                    $survivingPosts[(int) $res->postId] = ['status' => 'active'];
                    $opCounts['import']++;
                    break;
                }

                case 'replace': {
                    $pid = $activePosts[$randInt(0, count($activePosts) - 1)];
                    $newKey = $catalogKeys[$randInt(0, count($catalogKeys) - 1)];
                    $payload = $this->buildPayloadForCatalog($newKey);
                    $this->queueVariablesForCatalog($rt, $newKey);
                    $res = $service->import($payload, ImportTarget::existingPost($pid), ['replace' => true, 'force_replace' => true]);
                    $this->assertTrue($res->success, sprintf('Seed %d step %d replace failed: %s', $seed, $step, (string) $res->error));
                    $opCounts['replace']++;
                    break;
                }

                case 'undo': {
                    $pid = $activePosts[$randInt(0, count($activePosts) - 1)];
                    $res = $service->undo($pid, ['force' => true]);
                    $this->assertTrue($res->success, sprintf('Seed %d step %d undo failed: %s', $seed, $step, (string) $res->error));
                    unset($survivingPosts[$pid]);
                    $opCounts['undo']++;
                    break;
                }

                case 'trash': {
                    $pid = $activePosts[$randInt(0, count($activePosts) - 1)];
                    wp_update_post(['ID' => $pid, 'post_status' => 'trash']);
                    $survivingPosts[$pid]['status'] = 'trash';
                    $opCounts['trash']++;
                    break;
                }

                case 'untrash': {
                    $pid = $trashedPosts[$randInt(0, count($trashedPosts) - 1)];
                    wp_update_post(['ID' => $pid, 'post_status' => 'publish']);
                    $survivingPosts[$pid]['status'] = 'active';
                    $opCounts['untrash']++;
                    break;
                }

                case 'delete': {
                    $pid = $allDeletable[$randInt(0, count($allDeletable) - 1)];
                    do_action('before_delete_post', $pid);
                    wp_delete_post($pid, true);
                    unset($rt->trees[$pid], $survivingPosts[$pid]);
                    do_action('shutdown');
                    $opCounts['delete']++;
                    break;
                }

                case 'batch_delete': {
                    $batchSize = min(count($allDeletable), $randInt(2, 3));
                    $pool = $allDeletable;
                    $locksBefore = $rt->lockAcquisitions;
                    for ($bi = 0; $bi < $batchSize; $bi++) {
                        $pickIdx = $randInt(0, count($pool) - 1);
                        $pid = $pool[$pickIdx];
                        array_splice($pool, $pickIdx, 1);
                        do_action('before_delete_post', $pid);
                        wp_delete_post($pid, true);
                        unset($rt->trees[$pid], $survivingPosts[$pid]);
                    }
                    $this->assertSame($locksBefore, $rt->lockAcquisitions, sprintf('Seed %d step %d batch_delete locked before shutdown', $seed, $step));
                    do_action('shutdown');
                    $this->assertLessThanOrEqual($locksBefore + 1, $rt->lockAcquisitions, sprintf('Seed %d step %d batch_delete acquired lock more than once', $seed, $step));
                    $opCounts['batch_delete']++;
                    break;
                }

                case 'human_add_selector': {
                    $humanSeq++;
                    $newHuman = [
                        'id' => 'human-sel-' . $humanSeq,
                        'name' => 'site-custom-' . $humanSeq,
                        'type' => 'class',
                        'collection' => 'Site Design',
                        'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'z-index: ' . $humanSeq . ';']]],
                        'children' => [],
                    ];
                    $rt->designStore['selectors'][] = $newHuman;
                    $selectorOrder[$newHuman['id']] = ++$orderSeq;
                    $humanCreatedSelectors[$newHuman['id']] = ImportJournal::hashValue($newHuman);
                    $opCounts['human_add_selector']++;
                    break;
                }

                case 'human_edit_plugin_selector': {
                    $editableIndices = [];
                    foreach ($rt->designStore['selectors'] as $idx => $s) {
                        $sid = (string) ($s['id'] ?? '');
                        if (
                            $sid !== ''
                            && ($s['type'] ?? '') === 'class'
                            && !isset($humanCreatedSelectors[$sid])
                            && !isset($humanEditedSelectors[$sid])
                        ) {
                            $editableIndices[] = $idx;
                        }
                    }
                    if ($editableIndices !== []) {
                        $chosenIdx = $editableIndices[$randInt(0, count($editableIndices) - 1)];
                        $editSeq++;
                        $rt->designStore['selectors'][$chosenIdx]['properties']['breakpoint_base']['custom_css']['custom_css'] =
                            'padding: ' . (50 + $editSeq) . 'px; /* human edit #' . $editSeq . ' */';
                        $edited = $rt->designStore['selectors'][$chosenIdx];
                        $humanEditedSelectors[(string) $edited['id']] = ImportJournal::hashValue($edited);
                        $opCounts['human_edit_plugin_selector']++;
                    }
                    break;
                }
            }

            $this->assertInvariants(
                $seed,
                'step ' . $step . ' (' . $op . ')',
                $rt,
                $journal,
                $survivingPosts,
                $humanCreatedSelectors,
                $humanEditedSelectors,
                $humanCreatedVariables,
                $selectorOrder
            );
        }

        // Drain all surviving imported pages (mix of permanent delete and undo) to verify invariant (d).
        $drainIndex = 0;
        foreach (array_keys($survivingPosts) as $pid) {
            $status = $survivingPosts[$pid]['status'];
            if ($status === 'trash' || ($drainIndex % 2 === 0)) {
                do_action('before_delete_post', $pid);
                wp_delete_post($pid, true);
                unset($rt->trees[$pid], $survivingPosts[$pid]);
                do_action('shutdown');
            } else {
                $res = $service->undo($pid, ['force' => true]);
                $this->assertTrue($res->success, sprintf('Seed %d drain undo failed for post %d: %s', $seed, $pid, (string) $res->error));
                unset($survivingPosts[$pid]);
            }
            $drainIndex++;

            $this->assertInvariants(
                $seed,
                'drain post ' . $pid,
                $rt,
                $journal,
                $survivingPosts,
                $humanCreatedSelectors,
                $humanEditedSelectors,
                $humanCreatedVariables,
                $selectorOrder
            );
        }

        // Invariant (d): after all imported pages are deleted or undone, NO unedited plugin-created selector remains.
        foreach ($rt->designStore['selectors'] as $sel) {
            $sid = (string) ($sel['id'] ?? '');
            $isProtected = isset($humanCreatedSelectors[$sid]) || isset($humanEditedSelectors[$sid]);
            $this->assertTrue(
                $isProtected,
                sprintf('Seed %d: unedited plugin selector "%s" (%s) remained after all imported pages were deleted/undone', $seed, (string) ($sel['name'] ?? ''), $sid)
            );
        }
        foreach ($rt->designStore['variables'] as $var) {
            $vid = (string) ($var['id'] ?? '');
            $this->assertArrayHasKey(
                $vid,
                $humanCreatedVariables,
                sprintf('Seed %d: unedited plugin variable "%s" (%s) remained after all imported pages were deleted/undone', $seed, (string) ($var['cssVariableName'] ?? ''), $vid)
            );
        }

        $unusedScan = $service->findUnusedImportedSelectors();
        $this->assertTrue($unusedScan['success']);
        foreach ($unusedScan['items'] ?? [] as $item) {
            $this->assertTrue(
                !empty($item['edited']),
                sprintf('Seed %d: manual unused scan found unedited orphan "%s" after full drain', $seed, (string) ($item['name'] ?? ''))
            );
        }

        return $opCounts;
    }

    /**
     * @param array<int, array{status: string}> $survivingPosts
     * @param array<string, string>             $humanCreatedSelectors
     * @param array<string, string>             $humanEditedSelectors
     * @param array<string, string>             $humanCreatedVariables
     * @param array<string, int>                $selectorOrder
     */
    private function assertInvariants(
        int $seed,
        string $context,
        FakeOxygenRuntime $rt,
        ImportJournal $journal,
        array $survivingPosts,
        array $humanCreatedSelectors,
        array $humanEditedSelectors,
        array $humanCreatedVariables,
        array $selectorOrder
    ): void {
        $store = $rt->readDesignStore();

        $liveSelById = [];
        $liveSelNames = [];
        $prevOrder = -1;
        foreach ($store['selectors'] as $sel) {
            $sid = (string) ($sel['id'] ?? '');
            $sName = (string) ($sel['name'] ?? '');
            $liveSelById[$sid] = $sel;
            if ($sName !== '') {
                $liveSelNames[$sName] = true;
            }

            // (c) Relative order of surviving selectors never changes.
            $this->assertArrayHasKey($sid, $selectorOrder, sprintf('Seed %d %s: unknown selector ID %s', $seed, $context, $sid));
            $this->assertGreaterThan(
                $prevOrder,
                $selectorOrder[$sid],
                sprintf('Seed %d %s: selector order changed around "%s" (%s)', $seed, $context, $sName, $sid)
            );
            $prevOrder = $selectorOrder[$sid];
        }

        $liveVarById = [];
        foreach ($store['variables'] as $var) {
            $vid = (string) ($var['id'] ?? '');
            if ($vid !== '') {
                $liveVarById[$vid] = $var;
            }
        }

        // (a) No selector referenced by any surviving page's tree (active or trashed) is missing.
        foreach (array_keys($survivingPosts) as $pid) {
            $tree = $rt->readTree($pid);
            if (!is_array($tree)) {
                continue;
            }
            foreach ($this->extractClassesFromTree($tree) as $cls) {
                $exists = isset($liveSelNames[$cls]) || isset($liveSelById[$cls]);
                $this->assertTrue(
                    $exists,
                    sprintf('Seed %d %s: surviving post %d references missing class "%s"', $seed, $context, $pid, $cls)
                );
            }
        }

        // (b) No human-created or human-edited selector (or human variable) was removed or changed.
        foreach ($humanCreatedSelectors as $hid => $expectedHash) {
            $this->assertArrayHasKey($hid, $liveSelById, sprintf('Seed %d %s: human selector %s was removed', $seed, $context, $hid));
            $this->assertSame(
                $expectedHash,
                ImportJournal::hashValue($liveSelById[$hid]),
                sprintf('Seed %d %s: human selector %s was modified', $seed, $context, $hid)
            );
        }
        foreach ($humanEditedSelectors as $eid => $expectedHash) {
            $this->assertArrayHasKey($eid, $liveSelById, sprintf('Seed %d %s: human-edited selector %s was removed', $seed, $context, $eid));
            $this->assertSame(
                $expectedHash,
                ImportJournal::hashValue($liveSelById[$eid]),
                sprintf('Seed %d %s: human-edited selector %s was modified', $seed, $context, $eid)
            );
        }
        foreach ($humanCreatedVariables as $hvid => $expectedHash) {
            $this->assertArrayHasKey($hvid, $liveVarById, sprintf('Seed %d %s: human variable %s was removed', $seed, $context, $hvid));
            $this->assertSame(
                $expectedHash,
                ImportJournal::hashValue($liveVarById[$hvid]),
                sprintf('Seed %d %s: human variable %s was modified', $seed, $context, $hvid)
            );
        }

        // (e) Registry entries always correspond to existing store selectors and variables.
        foreach ($journal->readSelectorRegistry() as $regName => $entry) {
            $this->assertArrayHasKey(
                $entry['id'],
                $liveSelById,
                sprintf('Seed %d %s: selector registry entry "%s" (%s) points to missing store selector', $seed, $context, $regName, $entry['id'])
            );
        }
        foreach ($journal->readVariableRegistry() as $regName => $entry) {
            $this->assertArrayHasKey(
                $entry['id'],
                $liveVarById,
                sprintf('Seed %d %s: variable registry entry "%s" (%s) points to missing store variable', $seed, $context, $regName, $entry['id'])
            );
        }
    }

    /**
     * @param array<string, int> $selectorOrder
     * @return array{0: FakeOxygenRuntime, 1: ImportJournal, 2: ImportService, 3: Plugin}
     */
    private function bootFreshEnv(int &$orderSeq, array &$selectorOrder): array
    {
        remove_all_filters();
        ImportJournal::resetDeleteQueue();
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

        $rt->htmlToPageHandler = static function (int $postId, string $html, array $args, FakeOxygenRuntime $rt) use (&$idCounter, &$orderSeq, &$selectorOrder): array {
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
            $classRules = [];
            if (preg_match_all('/(?:^|\n)\s*\.([A-Za-z0-9_-]+)\s*\{([^}]*)\}/', $styleCss, $rm, PREG_SET_ORDER)) {
                foreach ($rm as $r) {
                    $classRules[$r[1]] = trim($r[2]);
                }
            }
            foreach ($classNames as $cn) {
                if (!isset($byName[$cn])) {
                    $id = 'sel-' . (++$idCounter) . '-' . $cn;
                    $rt->designStore['selectors'][] = [
                        'id' => $id,
                        'name' => $cn,
                        'type' => 'class',
                        'collection' => $col,
                        'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => $classRules[$cn] ?? '']]],
                        'children' => [],
                    ];
                    $selectorOrder[$id] = ++$orderSeq;
                    if (!in_array($col, $rt->designStore['selectorCollections'], true)) {
                        $rt->designStore['selectorCollections'][] = $col;
                    }
                    $byName[$cn] = count($rt->designStore['selectors']) - 1;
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
                        $selectorOrder[$id] = ++$orderSeq;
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
                        $selectorOrder[$id] = ++$orderSeq;
                        if (!in_array($col, $rt->designStore['selectorCollections'], true)) {
                            $rt->designStore['selectorCollections'][] = $col;
                        }
                        $byName[$kfName] = count($rt->designStore['selectors']) - 1;
                        $created++;
                    }
                }
            }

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
                        'meta' => ['classes' => $classNames],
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

    private function buildPayloadForCatalog(string $pageKey): DialectPayload
    {
        $spec = self::PAGE_CATALOG[$pageKey];
        $classes = [];
        $cssParts = [];
        foreach ($spec['classes'] as $name => $decl) {
            $classes[] = $name;
            $cssParts[] = '.' . $name . ' { ' . $decl . ' }';
        }
        foreach ($spec['custom'] ?? [] as $sel => $decl) {
            $cssParts[] = $sel . ' { ' . $decl . ' }';
        }
        foreach ($spec['keyframes'] ?? [] as $kfRule) {
            $cssParts[] = $kfRule;
        }

        return new DialectPayload(
            '<div class="' . implode(' ', $classes) . '">Page ' . $pageKey . '</div>',
            implode("\n", $cssParts)
        );
    }

    private function queueVariablesForCatalog(FakeOxygenRuntime $rt, string $pageKey): void
    {
        $spec = self::PAGE_CATALOG[$pageKey];
        $vars = [];
        foreach ($spec['vars'] ?? [] as $vName => $vVal) {
            $vars[] = [
                'id' => 'var-' . $vName,
                'cssVariableName' => $vName,
                'type' => 'color',
                'value' => $vVal,
            ];
        }
        $rt->nextVariablesToCreate = $vars;
    }

    /**
     * @param array<string, mixed> $tree
     * @return list<string>
     */
    private function extractClassesFromTree(array $tree): array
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
}
