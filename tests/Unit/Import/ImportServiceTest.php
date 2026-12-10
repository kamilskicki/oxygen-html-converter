<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use InvalidArgumentException;
use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use PHPUnit\Framework\TestCase;
use RuntimeException;
use WP_Error;

require_once __DIR__ . '/stubs.php';

final class ImportServiceTest extends TestCase
{
    private FakeOxygenRuntime $runtime;
    private ImportJournal $journal;
    private ImportService $service;

    protected function setUp(): void
    {
        parent::setUp();

        remove_all_filters();
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_transients'] = [];
        $GLOBALS['__wp_current_user_id'] = 1;
        $GLOBALS['__wp_next_post_id'] = 10;
        $GLOBALS['__wp_post_type_objects'] = [];

        $this->runtime = new FakeOxygenRuntime();
        $this->journal = new ImportJournal();
        $this->service = new ImportService($this->runtime, new DialectSanitizer(), $this->journal);
    }

    public function testHappyPathCreatesDraftStampsMarkerAcquiresDesignLockAndRecordsDiffJournal(): void
    {
        $this->runtime->nextWarnings = ['Converted <button> to a TextLink without a href'];
        $this->runtime->nextCreatedSelectors = 3;
        $this->runtime->nextCreatedVariables = 1;

        $payload = new DialectPayload(
            html: '<div class="ohc-root"><script>evil()</script><h1 class="ohc-title">Hello</h1></div>',
            css: '.ohc-root { display: flex; } .ohc-title { font-size: 32px; }',
        );

        $result = $this->service->import($payload, ImportTarget::createDraft('Landing Hero', 'page'));

        $this->assertTrue($result->success);
        $this->assertSame(10, $result->postId);
        $this->assertNotNull($result->importId);
        $this->assertSame(12, strlen($result->importId));
        $this->assertSame('http://example.test/?oxygen=builder&id=10', $result->editUrl);
        $this->assertSame('http://example.test/?page_id=10', $result->viewUrl);
        $this->assertSame([100], $result->insertedElementIds);
        $this->assertNull($result->cssCodeElementId);
        $this->assertSame(['Converted <button> to a TextLink without a href'], $result->vendorWarnings);
        $this->assertNotEmpty($result->sanitizerFindings);

        // Design lock held across entire import sequence (nested inside htmlToPage, 0 unlocked calls).
        $this->assertSame(1, $this->runtime->lockAcquisitions);
        $this->assertSame(1, $this->runtime->nestedLockCalls);
        $this->assertSame(0, $this->runtime->htmlToPageCallsOutsideLock);
        $this->assertSame(0, $this->runtime->lockDepth);

        // Marker attribute stamped directly on single root wrapper before passing to vendor.
        $call = $this->runtime->htmlToPageCalls[0];
        $this->assertStringContainsString('data-ohc-import="' . $result->importId . '"', $call['html']);
        $this->assertStringNotContainsString('<script>', $call['html']);

        // Diff journal finalised (no pending entries left).
        $record = $this->journal->read(10);
        $this->assertNotNull($record);
        $this->assertSame(ImportJournal::STATUS_COMPLETED, $record['status']);
        $this->assertSame($result->importId, $record['importId']);
        $this->assertNotEmpty($record['subtreeHash']);
        $this->assertCount(1, $record['createdSelectors']);
        $this->assertSame([], $this->journal->readPendingEntries());
    }

    public function testReimportAppendsByDefaultAndReplacesOnlyWhenReplaceOptionIsTrue(): void
    {
        $postId = $this->createExistingPostWithUserSections();

        $first = $this->service->import(
            new DialectPayload('<div class="ohc-v1"><p>Version 1</p></div>', '.ohc-v1 { color: red; }', '@media print { .ohc-v1 { color: black; } }'),
            ImportTarget::existingPost($postId),
            ['position' => 1]
        );
        $this->assertTrue($first->success);
        $this->assertSame([10, 100, 20], array_column($this->runtime->trees[$postId]['root']['children'], 'id'));

        // Default replace=false appends without removing previous import.
        $appended = $this->service->import(
            new DialectPayload('<div class="ohc-v2"><p>Version 2</p></div>', '.ohc-v2 { color: green; }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($appended->success);
        $this->assertSame(0, $appended->counts['removedPreviousElements']);
        $this->assertCount(4, $this->runtime->trees[$postId]['root']['children']);

        // Re-import with replace=true removes ONLY the latest marked import (appended), leaving user nodes & v1 untouched.
        $replaced = $this->service->import(
            new DialectPayload('<div class="ohc-v3"><p>Version 3</p></div>', '.ohc-v3 { color: blue; }'),
            ImportTarget::existingPost($postId),
            ['replace' => true]
        );
        $this->assertTrue($replaced->success);
        $this->assertSame(1, $replaced->counts['removedPreviousElements']);
        $this->assertCount(4, $this->runtime->trees[$postId]['root']['children']);
        $ids = array_column($this->runtime->trees[$postId]['root']['children'], 'id');
        $this->assertSame(10, $ids[0]);
        $this->assertSame(100, $ids[1]);
        $this->assertSame(20, $ids[2]);
        $this->assertNotContains($appended->insertedElementIds[0], $ids);
    }

    public function testMarkerIdentityPreventsDeletingUserElementOnNumericIdReuse(): void
    {
        $postId = $this->createExistingPostWithUserSections();

        // First import gets numeric ID 100 with marker M1.
        $first = $this->service->import(
            new DialectPayload('<div class="ohc-v1"><p>V1</p></div>'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($first->success);
        $this->assertSame([100], $first->insertedElementIds);

        // Simulate stale browser tab / revision restore: user deleted our node and created
        // a brand-new user element that reused numeric ID 100 (without our data-ohc-import marker!).
        $this->runtime->trees[$postId]['root']['children'][2] = [
            'id' => 100,
            'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['label' => 'User Reused ID 100']]],
            'children' => [],
        ];

        $second = $this->service->import(
            new DialectPayload('<div class="ohc-v2"><p>V2</p></div>'),
            ImportTarget::existingPost($postId),
            ['replace' => true]
        );
        $this->assertTrue($second->success);
        $this->assertSame(0, $second->counts['removedPreviousElements']);

        // User element with reused numeric ID 100 MUST still exist!
        $remainingLabels = array_map(
            static fn (array $n): string => (string) ($n['data']['properties']['meta']['label'] ?? ''),
            $this->runtime->trees[$postId]['root']['children']
        );
        $this->assertContains('User Reused ID 100', $remainingLabels);
    }

    public function testReplaceRefusesWhenSubtreeWasEditedUnlessForceReplaceIsTrue(): void
    {
        $postId = $this->createExistingPostWithUserSections();

        $first = $this->service->import(
            new DialectPayload('<div class="ohc-v1"><p>Original</p></div>'),
            ImportTarget::existingPost($postId),
            ['position' => 1]
        );
        $this->assertTrue($first->success);

        // User edits text inside our imported subtree.
        $this->runtime->trees[$postId]['root']['children'][1]['children'][0]['data']['properties']['content']['content']['text'] = 'User edited copy';

        $refused = $this->service->import(
            new DialectPayload('<div class="ohc-v2"><p>Overwrite</p></div>'),
            ImportTarget::existingPost($postId),
            ['replace' => true]
        );
        $this->assertFalse($refused->success);
        $this->assertSame('reimport_conflict', $refused->errorCode);
        $this->assertStringContainsString('edited', strtolower((string) $refused->error));
        $this->assertSame('User edited copy', $this->runtime->trees[$postId]['root']['children'][1]['children'][0]['data']['properties']['content']['content']['text']);

        // Passing force_replace=true overrides the guard and replaces at index 1.
        $forced = $this->service->import(
            new DialectPayload('<div class="ohc-v2"><p>Forced</p></div>'),
            ImportTarget::existingPost($postId),
            ['replace' => true, 'force_replace' => true]
        );
        $this->assertTrue($forced->success);
        $this->assertSame(1, $forced->counts['removedPreviousElements']);
        $this->assertSame($forced->insertedElementIds[0], $this->runtime->trees[$postId]['root']['children'][1]['id']);
    }

    public function testReimportPreservesNestedParentAndPositionWhenMovedByUser(): void
    {
        $postId = $this->createExistingPostWithUserSections();

        // First import inserted inside User Header container (ID 10) at index 0.
        $this->runtime->trees[$postId]['root']['children'][0]['children'] = [
            ['id' => 11, 'data' => ['type' => 'OxygenElements\\Text', 'properties' => []], 'children' => []],
            ['id' => 12, 'data' => ['type' => 'OxygenElements\\Text', 'properties' => []], 'children' => []],
        ];

        $first = $this->service->import(
            new DialectPayload('<div class="ohc-nested"><p>Nested v1</p></div>'),
            ImportTarget::existingPost($postId),
            ['parentId' => 10, 'position' => 1]
        );
        $this->assertTrue($first->success);
        $this->assertSame([11, 100, 12], array_column($this->runtime->trees[$postId]['root']['children'][0]['children'], 'id'));

        // Re-import with replace=true (without specifying parentId/position) preserves parentId=10 and index=1!
        $second = $this->service->import(
            new DialectPayload('<div class="ohc-nested"><p>Nested v2</p></div>'),
            ImportTarget::existingPost($postId),
            ['replace' => true]
        );
        $this->assertTrue($second->success);
        $nestedIds = array_column($this->runtime->trees[$postId]['root']['children'][0]['children'], 'id');
        $this->assertCount(3, $nestedIds);
        $this->assertSame(11, $nestedIds[0]);
        $this->assertSame($second->insertedElementIds[0], $nestedIds[1]);
        $this->assertSame(12, $nestedIds[2]);
    }

    public function testPopupPostPlacesLeftoverCssCodeInsideOurInsertedWrapperNeverPageRoot(): void
    {
        $postId = (int) wp_insert_post(['post_type' => 'breakdance_popup', 'post_status' => 'draft', 'post_title' => 'Promo Popup']);
        $this->runtime->isPopupPost = true;
        $this->runtime->trees[$postId] = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [[
                    'id' => 2,
                    'data' => ['type' => 'EssentialElements\\Popup', 'properties' => []],
                    'children' => [],
                ]],
            ],
            '_nextNodeId' => 100,
            'status' => 'exported',
        ];

        $result = $this->service->import(
            new DialectPayload(
                html: '<div class="ohc-a">A</div><p class="ohc-b">B</p>',
                css: '.ohc-a { display: flex; }',
                leftoverCss: '@media (prefers-reduced-motion: reduce) { .ohc-a { animation: none; } }'
            ),
            ImportTarget::existingPost($postId)
        );

        $this->assertTrue($result->success);
        $this->assertNotNull($result->cssCodeElementId);

        $tree = $this->runtime->readTree($postId);
        $this->assertNotNull($tree);

        // Page root still holds ONLY the Popup element (never a CssCode child!).
        $this->assertCount(1, $tree['root']['children']);
        $this->assertSame('EssentialElements\\Popup', $tree['root']['children'][0]['data']['type']);

        // Inside the Popup sits our single marked wrapper, whose LAST child is CssCode.
        $popupChildren = $tree['root']['children'][0]['children'];
        $this->assertCount(1, $popupChildren);
        $wrapper = $popupChildren[0];
        $lastChild = end($wrapper['children']);
        $this->assertIsArray($lastChild);
        $this->assertSame('OxygenElements\\CssCode', $lastChild['data']['type']);
        $this->assertSame($result->cssCodeElementId, $lastChild['id']);
    }

    public function testLeftoverCssRefusesPageRootFallbackAndRollsBackWhenMarkedRootIsNotContainer(): void
    {
        $this->runtime->insertedRootType = 'OxygenElements\\Text';

        $result = $this->service->import(
            new DialectPayload('<div class="ohc-root"><p>Body</p></div>', '.ohc-root { color: red; }', '@media print { .ohc-root { color: black; } }'),
            ImportTarget::createDraft('Non-Container Runtime')
        );

        $this->assertFalse($result->success);
        $this->assertTrue($result->rolledBack);
        $this->assertStringContainsString('not a container', strtolower((string) $result->error));
        $this->assertSame([], $GLOBALS['__wp_posts']);
    }

    public function testTargetedUndoPreservesConcurrentStoreWritesOuterTreeEditsAndEditedCreatedSelectors(): void
    {
        $postId = $this->createExistingPostWithUserSections();

        $existingSel = ['id' => 'existing-1', 'name' => 'site-btn', 'type' => 'class', 'collection' => 'Default', 'properties' => ['color' => 'blue']];
        $existingVar = ['id' => 'var-existing', 'cssVariableName' => 'brand', 'type' => 'color', 'value' => '#111', 'collection' => 'Default'];
        $this->runtime->designStore = [
            'selectors' => [$existingSel],
            'selectorCollections' => ['Default'],
            'variables' => [$existingVar],
            'variableCollections' => ['Default'],
        ];
        $this->runtime->nextVariablesToCreate = [
            ['id' => 'var-imp-1', 'cssVariableName' => 'imp-a', 'type' => 'color', 'value' => '#aaa'],
            ['id' => 'var-imp-2', 'cssVariableName' => 'imp-b', 'type' => 'color', 'value' => '#bbb'],
        ];

        $importResult = $this->service->import(
            new DialectPayload('<div class="ohc-block"><p>Imported</p></div>', '.ohc-block { display: flex; }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($importResult->success);

        // After import, user:
        // 1. Adds a new section OUTSIDE our imported subtree.
        $this->runtime->trees[$postId]['root']['children'][] = [
            'id' => 500,
            'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['label' => 'Tuesday User Section']]],
            'children' => [],
        ];
        // 2. Adds a brand-new unrelated selector and variable for another page.
        $this->runtime->designStore['selectors'][] = ['id' => 'tuesday-sel', 'name' => 'tuesday-card', 'type' => 'class', 'collection' => 'Default'];
        $this->runtime->designStore['variables'][] = ['id' => 'tuesday-var', 'cssVariableName' => 'tuesday-color', 'type' => 'color', 'value' => '#222', 'collection' => 'Default'];
        // 3. Edits one of the variables created by our import (`var-imp-2`).
        foreach ($this->runtime->designStore['variables'] as $idx => $v) {
            if ($v['id'] === 'var-imp-2') {
                $this->runtime->designStore['variables'][$idx]['value'] = '#user-tweaked';
            }
        }

        $undoResult = $this->service->undo($postId);
        $this->assertTrue($undoResult->success);
        $this->assertSame(1, $undoResult->counts['removedSubtree']);
        $this->assertSame(1, $undoResult->counts['removedSelectors']);
        $this->assertSame(1, $undoResult->counts['removedVariables']);
        $this->assertSame(1, $undoResult->counts['keptEditedVariables']);
        $this->assertContains('kept edited variable imp-b', $undoResult->notices);

        // Tree: ONLY our marked subtree was removed; user sections 10, 20, and Tuesday section 500 ALL survive!
        $remainingTreeIds = array_column($this->runtime->trees[$postId]['root']['children'], 'id');
        $this->assertSame([10, 20, 500], $remainingTreeIds);

        // Selectors: our unedited created selector was removed; existing-1 and tuesday-sel BOTH survive!
        $remainingSelIds = array_column($this->runtime->designStore['selectors'], 'id');
        $this->assertSame(['existing-1', 'tuesday-sel'], $remainingSelIds);

        // Variables: unedited var-imp-1 was removed; existing, tuesday-var, and user-edited var-imp-2 ALL survive!
        $remainingVarIds = array_column($this->runtime->designStore['variables'], 'id');
        $this->assertSame(['var-existing', 'var-imp-2', 'tuesday-var'], $remainingVarIds);

        // Second undo returns journal_empty.
        $this->assertSame('journal_empty', $this->service->undo($postId)->errorCode);
    }

    public function testUnownedExistingSelectorConflictFailsBeforeWritingAndIdenticalContentReuses(): void
    {
        $postId = $this->createExistingPostWithUserSections();
        $originalSelector = [
            'id' => 'sel-existing-btn',
            'name' => 'ohc-btn',
            'type' => 'class',
            'collection' => 'Default',
            'properties' => ['breakpoint_base' => ['typography' => ['color' => '#0000ff']]],
            'children' => [],
        ];
        $this->runtime->designStore = [
            'selectors' => [$originalSelector],
            'selectorCollections' => ['Default'],
            'variables' => [],
            'variableCollections' => [],
        ];

        // 1. Existing site selector not owned by this post fails BEFORE writing anything (0 htmlToPage calls, 0 draft created).
        $conflict = $this->service->import(
            new DialectPayload('<div class="ohc-btn"><p>Hi</p></div>', '.ohc-btn { color: red; }'),
            ImportTarget::createDraft('Conflict Draft')
        );
        $this->assertFalse($conflict->success);
        $this->assertSame('selector_conflict', $conflict->errorCode);
        $this->assertStringContainsString('ohc-btn', (string) $conflict->error);
        $this->assertSame([], $this->runtime->htmlToPageCalls);
        $this->assertSame([$originalSelector], $this->runtime->designStore['selectors']);
        $this->assertArrayNotHasKey(11, $GLOBALS['__wp_posts']);

        // 2. Unprefixed site selector (.btn) is rejected at DialectSanitizer before touching store.
        $unprefixed = $this->service->import(
            new DialectPayload('<div class="btn"><p>Hi</p></div>', '.btn { color: red; }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertFalse($unprefixed->success);
        $this->assertSame('payload_rejected', $unprefixed->errorCode);
        $this->assertSame([], $this->runtime->htmlToPageCalls);

        // 3. Identical content for a plugin-created selector is reused cleanly and recorded in usedSelectors;
        //    different CSS for that same selector on another post fails BEFORE writing anything.
        $this->runtime->designStore = [
            'selectors' => [],
            'selectorCollections' => [],
            'variables' => [],
            'variableCollections' => [],
        ];
        $n = 0;
        $this->runtime->htmlToPageHandler = function (int $pid, string $html, array $args, FakeOxygenRuntime $r) use (&$n): array {
            unset($args);
            $n++;
            $nodeId = 200 + $n * 10;
            preg_match('/data-ohc-import="([^"]+)"/', $html, $m);
            $t = $r->trees[$pid];
            $t['root']['children'][] = [
                'id' => $nodeId,
                'data' => [
                    'type' => 'OxygenElements\\Container',
                    'properties' => ['settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => $m[1] ?? '']]]]],
                ],
                'children' => [],
            ];
            $r->trees[$pid] = $t;
            preg_match_all('/class="([^"]+)"/', $html, $cm);
            foreach ($cm[1] as $c) {
                foreach (preg_split('/\s+/', trim($c)) ?: [] as $name) {
                    if ($name === '') {
                        continue;
                    }
                    $found = false;
                    foreach ($r->designStore['selectors'] as $s) {
                        if (($s['name'] ?? '') === $name) {
                            $found = true;
                            break;
                        }
                    }
                    if (!$found) {
                        $r->designStore['selectors'][] = [
                            'id' => 'id-' . $name,
                            'name' => $name,
                            'type' => 'class',
                            'collection' => 'Imported HTML',
                            'properties' => ['breakpoint_base' => ['typography' => ['color' => '#123']]],
                        ];
                    }
                }
            }
            return ['success' => true, 'inserted_element_ids' => [$nodeId], 'created_selectors' => 1, 'created_variables' => 0, 'created_blocks' => [], 'warnings' => []];
        };

        $p1 = $postId;
        $p2 = $this->createExistingPostWithUserSections();

        $r1 = $this->service->import(
            new DialectPayload('<div class="ohc-card-a">A</div>', '.ohc-card-a { color: #123; }'),
            ImportTarget::existingPost($p1)
        );
        $this->assertTrue($r1->success);

        // Identical CSS on P2 reuses without error and records as used.
        $r2 = $this->service->import(
            new DialectPayload('<div class="ohc-card-a">B</div>', '.ohc-card-a { color: #123; }'),
            ImportTarget::existingPost($p2)
        );
        $this->assertTrue($r2->success);
        $p2Journal = $this->journal->read($p2);
        $this->assertNotNull($p2Journal);
        $this->assertSame([], $p2Journal['createdSelectors']);
        $this->assertContains('ohc-card-a', array_column($p2Journal['usedSelectors'], 'name'));

        // Different CSS for ohc-card-a on P3 fails BEFORE writing anything.
        $p3 = $this->createExistingPostWithUserSections();
        $callsBefore = count($this->runtime->htmlToPageCalls);
        $r3 = $this->service->import(
            new DialectPayload('<div class="ohc-card-a">C</div>', '.ohc-card-a { color: #999; }'),
            ImportTarget::existingPost($p3)
        );
        $this->assertFalse($r3->success);
        $this->assertSame('selector_conflict', $r3->errorCode);
        $this->assertCount($callsBefore, $this->runtime->htmlToPageCalls);
    }

    public function testUndoRefusesEditedSubtreeUnlessForceIsTrueAndDeletesEmptyTreeOnPlainPost(): void
    {
        $postId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Plain WP Page']);
        $this->assertNull($this->runtime->readTree($postId));

        $importResult = $this->service->import(
            new DialectPayload('<div class="ohc-first"><p>First</p></div>'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($importResult->success);

        // User edits inside our subtree.
        $this->runtime->trees[$postId]['root']['children'][0]['children'][0]['data']['properties']['content']['content']['text'] = 'Edited';

        $refused = $this->service->undo($postId);
        $this->assertFalse($refused->success);
        $this->assertSame('stale_subtree', $refused->errorCode);
        $this->assertNotNull($this->journal->read($postId));

        // Force undo removes subtree and deletes empty Oxygen tree (since post had no tree before).
        $forced = $this->service->undo($postId, ['force' => true]);
        $this->assertTrue($forced->success);
        $this->assertNull($this->runtime->readTree($postId));
        $this->assertContains($postId, $this->runtime->deletedTreePostIds);
    }

    public function testRollbackOnWpErrorAndExceptionRevertsOnlyOurDiffAndPreservesConcurrentWrites(): void
    {
        $originalSel = ['id' => 'existing-1', 'name' => 'site-btn', 'type' => 'class', 'collection' => 'Default'];
        $this->runtime->designStore = [
            'selectors' => [$originalSel],
            'selectorCollections' => ['Default'],
            'variables' => [],
            'variableCollections' => [],
        ];

        // 1. WP_Error after partial mutation of design store -> created draft deleted, leaked selector removed, existing kept.
        $this->runtime->htmlToPageHandler = static function (int $postId, string $html, array $args, FakeOxygenRuntime $rt): WP_Error {
            unset($postId, $html, $args);
            $rt->designStore['selectors'][] = ['id' => 'leaked-by-failed-run', 'name' => 'ohc-leaked', 'collection' => 'Imported HTML'];
            return new WP_Error('Simulated Oxygen importer WP_Error.');
        };

        $res1 = $this->service->import(
            new DialectPayload('<div class="ohc-a"><p>Hello</p></div>', '.ohc-a { color: red; }'),
            ImportTarget::createDraft('Doomed Draft')
        );
        $this->assertFalse($res1->success);
        $this->assertTrue($res1->rolledBack);
        $this->assertSame([], $GLOBALS['__wp_posts']);
        $this->assertSame([$originalSel], $this->runtime->designStore['selectors']);
        $this->assertContains(0, $this->runtime->regeneratedPostIds);

        // 2. Throwing vendor after mutating store on existing post -> selective rollback keeps unrelated concurrent selector.
        $postId = $this->createExistingPostWithUserSections();
        $this->runtime->htmlToPageHandler = null;
        $this->runtime->onSaveTree = static function (array $tree, int $pid, int $callNumber): void {
            unset($tree, $pid);
            if ($callNumber === 1) {
                throw new RuntimeException('Disk full writing CssCode node.');
            }
        };

        $res2 = $this->service->import(
            new DialectPayload('<div class="ohc-b"><p>Fail on CssCode</p></div>', '.ohc-b { color: blue; }', '@media print { .ohc-b { color: black; } }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertFalse($res2->success);
        $this->assertTrue($res2->rolledBack);
        $this->assertSame([10, 20], array_column($this->runtime->trees[$postId]['root']['children'], 'id'));
        $this->assertSame([$originalSel], $this->runtime->designStore['selectors']);
        $this->assertNull($this->journal->read($postId));
    }

    public function testFailedReplaceRestoresPreviousMarkedSubtreeJournalAndConcurrentStoreWrites(): void
    {
        $postId = $this->createExistingPostWithUserSections();
        $first = $this->service->import(
            new DialectPayload('<div class="ohc-v1"><p>Version 1</p></div>', '.ohc-v1 { color: red; }'),
            ImportTarget::existingPost($postId),
            ['position' => 1]
        );
        $this->assertTrue($first->success);
        $v1Tree = $this->runtime->readTree($postId);

        // Concurrent selector written before the second import acquires the design lock.
        $this->runtime->designStore['selectors'][] = [
            'id' => 'concurrent-sel',
            'name' => 'other-agent-card',
            'type' => 'class',
            'collection' => 'Default',
        ];

        // Vendor throws during replace AFTER old marked subtree was removed.
        $this->runtime->nextThrowMessage = 'Vendor crashed mid-replace.';

        $failedReplace = $this->service->import(
            new DialectPayload('<div class="ohc-v2"><p>Version 2</p></div>', '.ohc-v2 { color: blue; }'),
            ImportTarget::existingPost($postId),
            ['replace' => true]
        );

        $this->assertFalse($failedReplace->success);
        $this->assertTrue($failedReplace->rolledBack);
        $this->assertStringContainsString('Vendor crashed mid-replace.', (string) $failedReplace->error);

        // Previous marked subtree restored at index 1, previous journal intact, concurrent selector preserved!
        $this->assertSame($v1Tree, $this->runtime->readTree($postId));
        $restoredJournal = $this->journal->read($postId);
        $this->assertNotNull($restoredJournal);
        $this->assertSame(ImportJournal::STATUS_COMPLETED, $restoredJournal['status']);
        $this->assertSame($first->importId, $restoredJournal['importId']);
        $this->assertContains('concurrent-sel', array_column($this->runtime->designStore['selectors'], 'id'));

        // Also test WP_Error shortcut property on FakeOxygenRuntime.
        $this->runtime->nextWpError = new WP_Error('Direct WP_Error from vendor.');
        $wpErrRes = $this->service->import(
            new DialectPayload('<div class="ohc-v3"><p>V3</p></div>'),
            ImportTarget::createDraft('WP Error Draft')
        );
        $this->assertFalse($wpErrRes->success);
        $this->assertTrue($wpErrRes->rolledBack);
        $this->assertStringContainsString('Direct WP_Error from vendor.', (string) $wpErrRes->error);
    }

    public function testCrashRecoveryDetectsPendingExistingPostAndOrphanedDraftEntries(): void
    {
        $postId = $this->createExistingPostWithUserSections();

        // Simulate a prior completed import (#1) followed by a fatal crash mid-import (#2) that left
        // a partial node carrying crash-marker `crashed11111` on $postId AND an orphaned draft #77.
        $prevCompleted = [
            'importId' => 'good11111111',
            'hadTreeBefore' => true,
            'subtreeHash' => 'h-good',
            'createdSelectors' => [],
            'overwrittenSelectors' => [],
            'createdSelectorCollections' => [],
            'createdVariables' => [],
            'overwrittenVariables' => [],
            'createdVariableCollections' => [],
        ];
        $this->runtime->trees[$postId]['root']['children'][] = [
            'id' => 999,
            'data' => [
                'type' => 'OxygenElements\\Container',
                'properties' => ['settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => 'crashed11111']]]]],
            ],
            'children' => [],
        ];
        $this->journal->savePending($postId, 'crashed11111', null, true, $prevCompleted);

        $orphanDraftId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Crashed Draft']);
        $this->runtime->trees[$orphanDraftId] = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [[
                    'id' => 100,
                    'data' => [
                        'type' => 'OxygenElements\\Container',
                        'properties' => ['settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => 'crashed22222']]]]],
                    ],
                    'children' => [],
                ]],
            ],
            '_nextNodeId' => 101,
        ];
        $this->journal->savePending($orphanDraftId, 'crashed22222', $orphanDraftId, false, null);

        $result = $this->service->import(
            new DialectPayload('<div class="ohc-fresh"><p>Recovered run</p></div>'),
            ImportTarget::existingPost($postId)
        );

        $this->assertTrue($result->success);
        $this->assertSame(2, $result->counts['recoveredPendingImports']);
        $this->assertNotContains(999, array_column($this->runtime->trees[$postId]['root']['children'], 'id'));
        $this->assertArrayNotHasKey($orphanDraftId, $GLOBALS['__wp_posts']);
        $this->assertSame([], $this->journal->readPendingEntries());
        $this->assertNotEmpty(array_filter(
            $result->notices,
            static fn (string $n): bool => str_contains($n, 'crashed11111')
        ));
        $this->assertNotEmpty(array_filter(
            $result->notices,
            static fn (string $n): bool => str_contains($n, 'crashed22222')
        ));
    }

    public function testMultisiteUnfilteredHtmlCapabilityIsRequiredByDefaultAndFilterable(): void
    {
        $postId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'MS Page']);

        // Site admin on multisite: has manage_options, edit_pages, edit_post — lacks unfiltered_html.
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'unfiltered_html';

        $denied = $this->service->import(
            new DialectPayload('<div>Hi</div>'),
            ImportTarget::existingPost($postId)
        );
        $this->assertFalse($denied->success);
        $this->assertSame('capability_denied', $denied->errorCode);
        $this->assertStringContainsString('unfiltered_html', (string) $denied->error);

        // Opting out via filter allows the import.
        add_filter('oxy_html_converter_import_requires_unfiltered_html', static fn (): bool => false);
        $allowed = $this->service->import(
            new DialectPayload('<div>Hi</div>'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($allowed->success);
    }

    public function testCapabilityDenialBlocksImportAndHonorsRequiredCapabilityFilter(): void
    {
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'manage_options';

        $deniedDefault = $this->service->import(new DialectPayload('<div>Hi</div>'), ImportTarget::createDraft('Denied'));
        $this->assertFalse($deniedDefault->success);
        $this->assertSame('capability_denied', $deniedDefault->errorCode);
        $this->assertSame([], $GLOBALS['__wp_posts']);

        add_filter('oxy_html_converter_required_capability', static fn (): string => 'oxy_custom_import');
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => in_array($cap, ['oxy_custom_import', 'unfiltered_html', 'edit_pages', 'edit_post'], true);

        $allowed = $this->service->import(new DialectPayload('<div>Hi</div>'), ImportTarget::createDraft('Allowed'));
        $this->assertTrue($allowed->success);

        remove_all_filters();
        $postId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Locked']);
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'edit_post';

        $deniedPost = $this->service->import(new DialectPayload('<div>Hi</div>'), ImportTarget::existingPost($postId));
        $this->assertFalse($deniedPost->success);
        $this->assertSame('capability_denied', $deniedPost->errorCode);
    }

    public function testUndoChecksCapabilitiesPerCapabilityIncludingEditPost(): void
    {
        $postId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Undo Cap']);
        $import = $this->service->import(new DialectPayload('<div>Undoable</div>'), ImportTarget::existingPost($postId));
        $this->assertTrue($import->success);

        // 1. Has manage_options and unfiltered_html, but LACKS per-post edit_post -> MUST be denied!
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'edit_post';
        $deniedEditPost = $this->service->undo($postId);
        $this->assertFalse($deniedEditPost->success);
        $this->assertSame('capability_denied', $deniedEditPost->errorCode);

        // 2. Has edit_post and unfiltered_html, but LACKS manage_options -> MUST be denied!
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'manage_options';
        $deniedManage = $this->service->undo($postId);
        $this->assertFalse($deniedManage->success);
        $this->assertSame('capability_denied', $deniedManage->errorCode);

        // 3. Has manage_options and edit_post, but LACKS unfiltered_html -> MUST be denied!
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'unfiltered_html';
        $deniedUnfiltered = $this->service->undo($postId);
        $this->assertFalse($deniedUnfiltered->success);
        $this->assertSame('capability_denied', $deniedUnfiltered->errorCode);

        // 4. All three granted -> succeeds.
        $GLOBALS['__wp_current_user_can'] = true;
        $this->assertTrue($this->service->undo($postId)->success);
    }

    public function testUnsupportedRuntimeEmptyHtmlRejectedPayloadAndMissingPost(): void
    {
        $this->runtime->supported = false;
        $this->runtime->unsupportedReason = 'Oxygen\'s "Agents & MCP" access is disabled.';
        $unsupported = $this->service->import(new DialectPayload('<div>Hi</div>'), ImportTarget::createDraft('No'));
        $this->assertSame('runtime_unsupported', $unsupported->errorCode);
        $this->assertSame([], $GLOBALS['__wp_posts']);

        $this->runtime->supported = true;

        $empty = $this->service->import(new DialectPayload('<script>alert(1)</script>'), ImportTarget::createDraft('Empty'));
        $this->assertSame('empty_html', $empty->errorCode);
        $this->assertSame([], $GLOBALS['__wp_posts']);

        $rejectedCss = $this->service->import(
            new DialectPayload('<p>x</p>', '.a { content: "<![CDATA["; }'),
            ImportTarget::createDraft('Bad CSS')
        );
        $this->assertSame('payload_rejected', $rejectedCss->errorCode);
        $this->assertSame([], $GLOBALS['__wp_posts']);

        $missing = $this->service->import(new DialectPayload('<div>Hi</div>'), ImportTarget::existingPost(9999));
        $this->assertSame('post_not_found', $missing->errorCode);
    }

    public function testImportTargetRejectsInvalidPostIdAndPostType(): void
    {
        try {
            ImportTarget::existingPost(0);
            $this->fail('Expected InvalidArgumentException for non-positive post ID.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('positive integer', $e->getMessage());
        }

        try {
            ImportTarget::createDraft('Title', '!!!');
            $this->fail('Expected InvalidArgumentException for invalid post type.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('post type', $e->getMessage());
        }
    }

    public function testReplaceCarriesForwardOwnedRecordsPrunesUnreferencedUnmodifiedAndUndoCleansUpAll(): void
    {
        $postId = $this->createExistingPostWithUserSections();
        $this->runtime->designStore = [
            'selectors' => [
                ['id' => 'site-pre', 'name' => 'site-nav', 'type' => 'class', 'collection' => 'Default', 'properties' => ['breakpoint_base' => ['typography' => ['color' => '#111']]]],
            ],
            'selectorCollections' => ['Default'],
            'variables' => [
                ['id' => 'site-var', 'cssVariableName' => 'site-accent', 'type' => 'color', 'value' => '#222', 'collection' => 'Default'],
            ],
            'variableCollections' => ['Default'],
        ];

        $callNum = 0;
        $this->runtime->htmlToPageHandler = function (int $pid, string $html, array $args, FakeOxygenRuntime $rt) use (&$callNum): array {
            $callNum++;
            $marker = preg_match('/\bdata-ohc-import="([^"]+)"/', $html, $m) === 1 ? $m[1] : '';
            $nodeId = 100 + ($callNum * 10);
            $tree = $rt->trees[$pid];
            $children = $tree['root']['children'];
            $pos = isset($args['position']) ? (int) $args['position'] : count($children);
            array_splice($children, max(0, min($pos, count($children))), 0, [[
                'id' => $nodeId,
                'data' => [
                    'type' => 'OxygenElements\\Container',
                    'properties' => [
                        'settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => $marker]]]],
                    ],
                ],
                'children' => [],
            ]]);
            $tree['root']['children'] = $children;
            $rt->trees[$pid] = $tree;

            $col = (string) ($args['collection'] ?? 'Imported HTML');
            if (!in_array($col, $rt->designStore['selectorCollections'], true)) {
                $rt->designStore['selectorCollections'][] = $col;
            }
            if (!in_array($col, $rt->designStore['variableCollections'], true)) {
                $rt->designStore['variableCollections'][] = $col;
            }

            if ($callNum === 1) {
                // Import 1 creates shared, updated, unused-clean, unused-edited selectors + shared, unused-clean, unused-edited vars.
                $rt->designStore['selectors'][] = ['id' => 'sel-shared', 'name' => 'ohc-shared', 'type' => 'class', 'collection' => $col, 'properties' => ['breakpoint_base' => ['layout' => ['display' => 'flex']]]];
                $rt->designStore['selectors'][] = ['id' => 'sel-updated', 'name' => 'ohc-updated', 'type' => 'class', 'collection' => $col, 'properties' => ['breakpoint_base' => ['typography' => ['color' => '#111']]]];
                $rt->designStore['selectors'][] = ['id' => 'sel-drop', 'name' => 'ohc-drop', 'type' => 'class', 'collection' => $col, 'properties' => ['breakpoint_base' => ['layout' => ['display' => 'block']]]];
                $rt->designStore['selectors'][] = ['id' => 'sel-edited-drop', 'name' => 'ohc-edited-drop', 'type' => 'class', 'collection' => $col, 'properties' => ['breakpoint_base' => ['layout' => ['display' => 'grid']]]];
                $rt->designStore['variables'][] = ['id' => 'var-shared', 'cssVariableName' => 'ohc-brand', 'type' => 'color', 'value' => '#333', 'collection' => $col];
                $rt->designStore['variables'][] = ['id' => 'var-drop', 'cssVariableName' => 'ohc-old-var', 'type' => 'color', 'value' => '#444', 'collection' => $col];
                $rt->designStore['variables'][] = ['id' => 'var-edited-drop', 'cssVariableName' => 'ohc-edited-var', 'type' => 'color', 'value' => '#555', 'collection' => $col];
                return ['success' => true, 'inserted_element_ids' => [$nodeId], 'created_selectors' => 4, 'created_variables' => 3, 'created_blocks' => [], 'warnings' => []];
            }

            // Import 2 (replace): reuses sel-shared unchanged, updates sel-updated in-place, creates sel-v2; reuses var-shared, creates var-v2.
            foreach ($rt->designStore['selectors'] as $idx => $s) {
                if (($s['id'] ?? '') === 'sel-updated') {
                    $rt->designStore['selectors'][$idx]['properties']['breakpoint_base']['typography']['color'] = '#999';
                }
            }
            $rt->designStore['selectors'][] = ['id' => 'sel-v2', 'name' => 'ohc-v2', 'type' => 'class', 'collection' => $col, 'properties' => ['breakpoint_base' => ['layout' => ['display' => 'inline-flex']]]];
            $rt->designStore['variables'][] = ['id' => 'var-v2', 'cssVariableName' => 'ohc-v2-var', 'type' => 'color', 'value' => '#666', 'collection' => $col];

            return ['success' => true, 'inserted_element_ids' => [$nodeId], 'created_selectors' => 1, 'created_variables' => 1, 'created_blocks' => [], 'warnings' => []];
        };

        $first = $this->service->import(
            new DialectPayload(
                '<div class="ohc-shared ohc-updated ohc-drop ohc-edited-drop">V1</div>',
                '.ohc-shared { display: flex; color: var(--ohc-brand); } .ohc-updated { color: #111; } .ohc-drop { display: block; color: var(--ohc-old-var); } .ohc-edited-drop { color: var(--ohc-edited-var); }'
            ),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($first->success);

        // User edits one selector and one variable that will NOT be referenced by Import 2.
        foreach ($this->runtime->designStore['selectors'] as $idx => $s) {
            if (($s['id'] ?? '') === 'sel-edited-drop') {
                $this->runtime->designStore['selectors'][$idx]['properties']['breakpoint_base']['layout']['gap'] = '20px';
            }
        }
        foreach ($this->runtime->designStore['variables'] as $idx => $v) {
            if (($v['id'] ?? '') === 'var-edited-drop') {
                $this->runtime->designStore['variables'][$idx]['value'] = '#user-custom';
            }
        }

        // Import 2 with replace=true drops ohc-drop/ohc-edited-drop and ohc-old-var/ohc-edited-var.
        $second = $this->service->import(
            new DialectPayload(
                '<div class="ohc-shared ohc-updated ohc-v2">V2</div>',
                '.ohc-shared { display: flex; color: var(--ohc-brand); } .ohc-updated { color: #999; } .ohc-v2 { color: var(--ohc-v2-var); }'
            ),
            ImportTarget::existingPost($postId),
            ['replace' => true]
        );
        $this->assertTrue($second->success);
        $this->assertSame(1, $second->counts['prunedPreviousSelectors']);
        $this->assertSame(1, $second->counts['prunedPreviousVariables']);
        $this->assertContains('kept edited selector ohc-edited-drop', $second->notices);
        $this->assertContains('kept edited variable ohc-edited-var', $second->notices);
        // sel-updated was originally created by Import 1, so it must NOT emit an "overwritten existing selector" notice.
        $this->assertNotContains('overwritten existing selector ohc-updated', $second->notices);

        $selIdsAfterReplace = array_column($this->runtime->designStore['selectors'], 'id');
        $varIdsAfterReplace = array_column($this->runtime->designStore['variables'], 'id');

        // Unreferenced unmodified records were pruned at replace time; edited ones & referenced ones stayed.
        $this->assertNotContains('sel-drop', $selIdsAfterReplace);
        $this->assertContains('sel-edited-drop', $selIdsAfterReplace);
        $this->assertContains('sel-shared', $selIdsAfterReplace);
        $this->assertContains('sel-updated', $selIdsAfterReplace);
        $this->assertContains('sel-v2', $selIdsAfterReplace);

        $this->assertNotContains('var-drop', $varIdsAfterReplace);
        $this->assertContains('var-edited-drop', $varIdsAfterReplace);
        $this->assertContains('var-shared', $varIdsAfterReplace);
        $this->assertContains('var-v2', $varIdsAfterReplace);

        // Journal owns the union of carried-forward (with updated hash) + new records.
        $record = $this->journal->read($postId);
        $this->assertNotNull($record);
        $ownedSelIds = array_column($record['createdSelectors'], 'id');
        sort($ownedSelIds);
        $this->assertSame(['sel-shared', 'sel-updated', 'sel-v2'], $ownedSelIds);
        $this->assertSame([], $record['overwrittenSelectors']);
        $ownedVarIds = array_column($record['createdVariables'], 'id');
        sort($ownedVarIds);
        $this->assertSame(['var-shared', 'var-v2'], $ownedVarIds);

        // Undo after replace MUST remove ALL owned selectors & variables (including those from Import 1)!
        $undo = $this->service->undo($postId);
        $this->assertTrue($undo->success);
        $this->assertSame(3, $undo->counts['removedSelectors']);
        $this->assertSame(2, $undo->counts['removedVariables']);

        $selIdsAfterUndo = array_column($this->runtime->designStore['selectors'], 'id');
        $varIdsAfterUndo = array_column($this->runtime->designStore['variables'], 'id');
        $this->assertSame(['site-pre', 'sel-edited-drop'], $selIdsAfterUndo);
        $this->assertSame(['site-var', 'var-edited-drop'], $varIdsAfterUndo);
    }

    public function testReplaceRestoresPrunedRecordsAtOriginalIndexIfPostPruneStepFails(): void
    {
        $postId = $this->createExistingPostWithUserSections();
        $this->runtime->designStore = [
            'selectors' => [
                ['id' => 'site-before', 'name' => 'site-before', 'type' => 'class', 'collection' => 'Default'],
            ],
            'selectorCollections' => ['Default'],
            'variables' => [],
            'variableCollections' => [],
        ];
        $this->runtime->nextVariablesToCreate = [
            ['id' => 'var-drop-1', 'cssVariableName' => 'ohc-drop-var', 'type' => 'color', 'value' => '#123'],
        ];
        $first = $this->service->import(
            new DialectPayload('<div class="ohc-a">A</div>', '.ohc-a { color: var(--ohc-drop-var); }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($first->success);
        $firstSelId = $this->runtime->designStore['selectors'][1]['id'];
        // Append another site selector AFTER our imported selector so our selector sits at index 1.
        $this->runtime->designStore['selectors'][] = ['id' => 'site-after', 'name' => 'site-after', 'type' => 'class', 'collection' => 'Default'];

        // During replace, saveSelectors prunes $firstSelId at index 1, then saveVariables throws on first call.
        // Rollback must restore $firstSelId AT ITS ORIGINAL INDEX 1 (preserving CSS cascade order, L4).
        $this->runtime->onSaveVariables = static function (array $vars, array $cols, int $callCount): void {
            unset($vars, $cols);
            if ($callCount === 1) {
                throw new RuntimeException('Simulated variable store write failure after selector prune.');
            }
        };

        $failed = $this->service->import(
            new DialectPayload('<div class="ohc-b">B</div>', '.ohc-b { color: blue; }'),
            ImportTarget::existingPost($postId),
            ['replace' => true]
        );
        $this->assertFalse($failed->success);
        $this->assertTrue($failed->rolledBack);
        $this->assertSame(['site-before', $firstSelId, 'site-after'], array_column($this->runtime->designStore['selectors'], 'id'));
        $this->assertContains('var-drop-1', array_column($this->runtime->designStore['variables'], 'id'));
    }

    /**
     * Regression for C5 H2 PoC (`PruneCrossPostPocTest`):
     * Two pages share a deterministic class (`ohc-heading-1u2i9`).
     * - Undoing or replacing page 1 keeps `ohc-heading-1u2i9` styled for page 2
     *   and transfers ownership to page 2.
     * - Undoing BOTH pages removes `ohc-heading-1u2i9` cleanly with zero orphans.
     */
    public function testSharedDeterministicSelectorSurvivesUndoAndReplaceAcrossPagesAndRemovedWhenAllUndone(): void
    {
        foreach (['undo', 'replace'] as $mode) {
            $GLOBALS['__wp_posts'] = [];
            $GLOBALS['__wp_post_meta'] = [];
            $GLOBALS['__wp_options'] = [];
            $GLOBALS['__wp_next_post_id'] = 10;
            $this->runtime->trees = [];
            $this->runtime->designStore = [
                'selectors' => [],
                'selectorCollections' => [],
                'variables' => [],
                'variableCollections' => [],
            ];

            $n = 0;
            $this->runtime->htmlToPageHandler = function (int $pid, string $html, array $args, FakeOxygenRuntime $r) use (&$n): array {
                unset($args);
                $n++;
                $nodeId = 100 + $n * 10;
                preg_match('/data-ohc-import="([^"]+)"/', $html, $m);
                $t = $r->trees[$pid];
                $t['root']['children'][] = [
                    'id' => $nodeId,
                    'data' => [
                        'type' => 'OxygenElements\\Container',
                        'properties' => ['settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => $m[1] ?? '']]]]],
                    ],
                    'children' => [],
                ];
                $r->trees[$pid] = $t;
                preg_match_all('/class="([^"]+)"/', $html, $cm);
                $names = [];
                foreach ($cm[1] as $c) {
                    foreach (preg_split('/\s+/', trim($c)) ?: [] as $x) {
                        if ($x !== '') {
                            $names[$x] = true;
                        }
                    }
                }
                if (!in_array('Imported HTML', $r->designStore['selectorCollections'], true)) {
                    $r->designStore['selectorCollections'][] = 'Imported HTML';
                }
                foreach (array_keys($names) as $name) {
                    $exists = false;
                    foreach ($r->designStore['selectors'] as $s) {
                        if (($s['name'] ?? '') === $name) {
                            $exists = true;
                            break;
                        }
                    }
                    if (!$exists) {
                        $r->designStore['selectors'][] = [
                            'id' => 'id-' . $name,
                            'name' => $name,
                            'type' => 'class',
                            'collection' => 'Imported HTML',
                            'properties' => ['breakpoint_base' => ['typography' => ['color' => '#123']]],
                        ];
                    }
                }
                return ['success' => true, 'inserted_element_ids' => [$nodeId], 'created_selectors' => 1, 'created_variables' => 0, 'created_blocks' => [], 'warnings' => []];
            };

            $p1 = $this->createExistingPostWithUserSections();
            $p2 = $this->createExistingPostWithUserSections();

            $this->assertTrue($this->service->import(
                new DialectPayload('<h1 class="ohc-heading-1u2i9">A</h1>', '.ohc-heading-1u2i9 { color: #123; }'),
                ImportTarget::existingPost($p1)
            )->success);
            $this->assertTrue($this->service->import(
                new DialectPayload('<h1 class="ohc-heading-1u2i9">B</h1>', '.ohc-heading-1u2i9 { color: #123; }'),
                ImportTarget::existingPost($p2)
            )->success);

            if ($mode === 'replace') {
                $r = $this->service->import(
                    new DialectPayload('<h1 class="ohc-heading-zzzzz">A2</h1>', '.ohc-heading-zzzzz { color: #456; }'),
                    ImportTarget::existingPost($p1),
                    ['replace' => true]
                );
                $this->assertTrue($r->success, "[$mode] replace on P1 failed");
                $namesAfterP1 = array_column($this->runtime->designStore['selectors'], 'name');
                $this->assertContains('ohc-heading-1u2i9', $namesAfterP1, "[$mode] P2's shared selector must survive P1 replace");
                $this->assertContains('ohc-heading-zzzzz', $namesAfterP1);

                // Undo P2 -> shared selector is now unreferenced everywhere and MUST be removed!
                $this->assertTrue($this->service->undo($p2)->success);
                $this->assertSame(['ohc-heading-zzzzz'], array_column($this->runtime->designStore['selectors'], 'name'));

                // Undo P1 -> P1's new selector is also removed cleanly!
                $this->assertTrue($this->service->undo($p1)->success);
                $this->assertSame([], $this->runtime->designStore['selectors']);
            } else {
                $r = $this->service->undo($p1);
                $this->assertTrue($r->success, "[$mode] undo on P1 failed");
                $namesAfterP1 = array_column($this->runtime->designStore['selectors'], 'name');
                $this->assertContains('ohc-heading-1u2i9', $namesAfterP1, "[$mode] P2's shared selector must survive P1 undo");

                // Undo P2 -> ownership transferred to P2 now removes it cleanly!
                $this->assertTrue($this->service->undo($p2)->success);
                $this->assertSame([], $this->runtime->designStore['selectors']);
            }
        }
    }

    public function testUndoAndReplaceKeepSelectorsManuallyReferencedInAnotherPostsOxygenTree(): void
    {
        $p1 = $this->createExistingPostWithUserSections();
        $p2 = $this->createExistingPostWithUserSections();

        $r1 = $this->service->import(
            new DialectPayload('<div class="ohc-block">Hi</div>', '.ohc-block { display: flex; }'),
            ImportTarget::existingPost($p1)
        );
        $this->assertTrue($r1->success);
        $createdSelName = (string) $this->runtime->designStore['selectors'][0]['name'];

        // User manually applies P1's imported class to an element in P2 (P2 has NO import journal!).
        $this->runtime->trees[$p2]['root']['children'][0]['data']['properties'] = [
            'meta' => ['classes' => [$createdSelName]],
        ];

        $undoP1 = $this->service->undo($p1);
        $this->assertTrue($undoP1->success);
        $this->assertSame(0, $undoP1->counts['removedSelectors']);
        $this->assertContains($createdSelName, array_column($this->runtime->designStore['selectors'], 'name'));
    }

    /**
     * Explicit verification of Item D:
     * Import A -> Import B with replace -> Undo => selectors created by A that B no longer
     * uses are pruned at replace time, and undo leaves zero orphaned selectors.
     */
    public function testImportAThenReplaceBThenUndoLeavesZeroOrphanedSelectors(): void
    {
        $postId = $this->createExistingPostWithUserSections();
        $callNum = 0;
        $this->runtime->htmlToPageHandler = function (int $pid, string $html, array $args, FakeOxygenRuntime $r) use (&$callNum): array {
            $callNum++;
            $nodeId = 300 + $callNum * 10;
            preg_match('/data-ohc-import="([^"]+)"/', $html, $m);
            $t = $r->trees[$pid];
            $children = $t['root']['children'];
            $pos = isset($args['position']) ? (int) $args['position'] : count($children);
            array_splice($children, max(0, min($pos, count($children))), 0, [[
                'id' => $nodeId,
                'data' => [
                    'type' => 'OxygenElements\\Container',
                    'properties' => ['settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => $m[1] ?? '']]]]],
                ],
                'children' => [],
            ]]);
            $t['root']['children'] = $children;
            $r->trees[$pid] = $t;

            if (!in_array('Imported HTML', $r->designStore['selectorCollections'], true)) {
                $r->designStore['selectorCollections'][] = 'Imported HTML';
            }
            if ($callNum === 1) {
                $r->designStore['selectors'][] = ['id' => 'id-a1', 'name' => 'ohc-a1', 'type' => 'class', 'collection' => 'Imported HTML', 'properties' => ['color' => '#111']];
                $r->designStore['selectors'][] = ['id' => 'id-a2', 'name' => 'ohc-a2', 'type' => 'class', 'collection' => 'Imported HTML', 'properties' => ['color' => '#222']];
                return ['success' => true, 'inserted_element_ids' => [$nodeId], 'created_selectors' => 2, 'created_variables' => 0, 'created_blocks' => [], 'warnings' => []];
            }
            $r->designStore['selectors'][] = ['id' => 'id-b1', 'name' => 'ohc-b1', 'type' => 'class', 'collection' => 'Imported HTML', 'properties' => ['color' => '#333']];
            return ['success' => true, 'inserted_element_ids' => [$nodeId], 'created_selectors' => 1, 'created_variables' => 0, 'created_blocks' => [], 'warnings' => []];
        };

        // Import A creates ohc-a1 and ohc-a2.
        $resA = $this->service->import(
            new DialectPayload('<div class="ohc-a1 ohc-a2">A</div>', '.ohc-a1 { color: #111; } .ohc-a2 { color: #222; }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($resA->success);
        $this->assertSame(['ohc-a1', 'ohc-a2'], array_column($this->runtime->designStore['selectors'], 'name'));

        // Import B with replace=true keeps ohc-a1, adds ohc-b1, and drops ohc-a2.
        $resB = $this->service->import(
            new DialectPayload('<div class="ohc-a1 ohc-b1">B</div>', '.ohc-a1 { color: #111; } .ohc-b1 { color: #333; }'),
            ImportTarget::existingPost($postId),
            ['replace' => true]
        );
        $this->assertTrue($resB->success);
        $this->assertSame(1, $resB->counts['prunedPreviousSelectors']);
        $this->assertSame(['ohc-a1', 'ohc-b1'], array_column($this->runtime->designStore['selectors'], 'name'));

        // Undo removes both ohc-a1 (from A) and ohc-b1 (from B), leaving ZERO orphaned selectors or collections.
        $undo = $this->service->undo($postId);
        $this->assertTrue($undo->success);
        $this->assertSame(2, $undo->counts['removedSelectors']);
        $this->assertSame([], $this->runtime->designStore['selectors']);
        $this->assertSame([], $this->runtime->designStore['selectorCollections']);
    }

    /**
     * Regression for C5 M2:
     * Importing into a post with 0.9.x legacy CSS meta moves it into the journal snapshot
     * and stops emitting it for that post; replace carries the snapshot forward; undo restores it.
     */
    public function testImportRetiresLegacyPageStylesIntoJournalAndUndoRestoresIt(): void
    {
        $postId = $this->createExistingPostWithUserSections();
        $legacyPayload = (string) wp_json_encode(['css' => '.legacy-hero { color: crimson; }']);
        update_post_meta($postId, LegacyStyleEmitter::PAGE_META_KEY, $legacyPayload);

        $emitter = new LegacyStyleEmitter();
        $this->assertSame('.legacy-hero { color: crimson; }', $emitter->getPageCss($postId));

        $first = $this->service->import(
            new DialectPayload('<div class="ohc-v1">V1</div>', '.ohc-v1 { display: flex; }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($first->success);
        $this->assertSame(1, $first->counts['retiredLegacyPageStyles']);
        $this->assertSame('', $emitter->getPageCss($postId));
        $this->assertSame(0, $emitter->countLegacyPages());
        $this->assertNotEmpty(array_filter($first->notices, static fn (string $n): bool => str_contains($n, 'legacy 0.9.x')));

        $record = $this->journal->read($postId);
        $this->assertNotNull($record);
        $this->assertSame($legacyPayload, $record['legacyPageStylesSnapshot']);

        // Replace preserves the legacy snapshot even though the post meta is already retired.
        $second = $this->service->import(
            new DialectPayload('<div class="ohc-v2">V2</div>', '.ohc-v2 { display: block; }'),
            ImportTarget::existingPost($postId),
            ['replace' => true]
        );
        $this->assertTrue($second->success);
        $this->assertSame('', $emitter->getPageCss($postId));
        $recordAfterReplace = $this->journal->read($postId);
        $this->assertNotNull($recordAfterReplace);
        $this->assertSame($legacyPayload, $recordAfterReplace['legacyPageStylesSnapshot']);

        // Undo restores the 0.9.x legacy CSS meta so the page renders as before.
        $undo = $this->service->undo($postId);
        $this->assertTrue($undo->success);
        $this->assertSame(1, $undo->counts['restoredLegacyPageStyles']);
        $this->assertSame('.legacy-hero { color: crimson; }', $emitter->getPageCss($postId));
        $this->assertNotEmpty(array_filter($undo->notices, static fn (string $n): bool => str_contains($n, 'Restored legacy 0.9.x')));
    }

    /**
     * Regression for C5 M4:
     * Server strictly enforces the runtime allowed target post-type allowlist for both
     * draft creation and existing posts, while accepting real Oxygen template/header/footer/part/popup types.
     */
    public function testEnforcesAllowedTargetPostTypeAllowlistForDraftsAndExistingPosts(): void
    {
        foreach (['foo_does_not_exist', 'attachment', 'revision', 'wp_navigation'] as $disallowed) {
            $draftRes = $this->service->import(
                new DialectPayload('<div class="ohc-a">Hi</div>', '.ohc-a { color: red; }'),
                ImportTarget::createDraft('Bad Draft', $disallowed)
            );
            $this->assertFalse($draftRes->success, 'Draft must fail for disallowed type ' . $disallowed);
            $this->assertSame('disallowed_post_type', $draftRes->errorCode);
            $this->assertSame([], $GLOBALS['__wp_posts']);

            $existingId = (int) wp_insert_post([
                'post_type' => $disallowed,
                'post_status' => 'publish',
                'post_title' => 'Disallowed Existing',
            ]);
            $existingRes = $this->service->import(
                new DialectPayload('<div class="ohc-a">Hi</div>', '.ohc-a { color: red; }'),
                ImportTarget::existingPost($existingId)
            );
            $this->assertFalse($existingRes->success, 'Existing post must fail for disallowed type ' . $disallowed);
            $this->assertSame('disallowed_post_type', $existingRes->errorCode);
            $GLOBALS['__wp_posts'] = [];
        }

        foreach (['oxygen_header', 'oxygen_footer', 'oxygen_part', 'breakdance_popup'] as $allowedType) {
            $res = $this->service->import(
                new DialectPayload('<div class="ohc-ok">Ok</div>', '.ohc-ok { display: block; }'),
                ImportTarget::createDraft('Allowed ' . $allowedType, $allowedType)
            );
            $this->assertTrue($res->success, 'Expected allowed post type ' . $allowedType . ' to succeed: ' . (string) $res->error);
            $post = get_post($res->postId);
            $this->assertNotNull($post);
            $this->assertSame($allowedType, $post->post_type);
        }
    }

    /**
     * Regression for C5 M5:
     * Re-submitting the same idempotencyKey for the same user returns the cached result
     * without creating a duplicate draft or invoking Oxygen again; failed runs do not poison keys.
     */
    public function testIdempotencyKeyPreventsDuplicateDraftsOnDoubleSubmit(): void
    {
        $GLOBALS['__wp_current_user_id'] = 7;
        $key = 'run_2026_double_submit_key_001';

        $first = $this->service->import(
            new DialectPayload('<div class="ohc-hero">Hello</div>', '.ohc-hero { display: flex; }'),
            ImportTarget::createDraft('Unique Draft', 'page'),
            ['idempotencyKey' => $key]
        );
        $this->assertTrue($first->success);
        $this->assertCount(1, $GLOBALS['__wp_posts']);
        $this->assertCount(1, $this->runtime->htmlToPageCalls);

        // Second submission with same key returns same postId and does NOT create a second draft.
        $replay = $this->service->import(
            new DialectPayload('<div class="ohc-hero">Hello</div>', '.ohc-hero { display: flex; }'),
            ImportTarget::createDraft('Unique Draft', 'page'),
            ['idempotencyKey' => $key]
        );
        $this->assertTrue($replay->success);
        $this->assertSame($first->postId, $replay->postId);
        $this->assertSame(1, $replay->counts['idempotentReplay'] ?? 0);
        $this->assertCount(1, $GLOBALS['__wp_posts']);
        $this->assertCount(1, $this->runtime->htmlToPageCalls);

        // Different user with the same key is isolated and creates their own draft.
        $GLOBALS['__wp_current_user_id'] = 8;
        $otherUser = $this->service->import(
            new DialectPayload('<div class="ohc-hero">Hello</div>', '.ohc-hero { display: flex; }'),
            ImportTarget::createDraft('Unique Draft', 'page'),
            ['idempotencyKey' => $key]
        );
        $this->assertTrue($otherUser->success);
        $this->assertNotSame($first->postId, $otherUser->postId);
        $this->assertCount(2, $GLOBALS['__wp_posts']);

        // Failed import must not cache/poison the idempotency key.
        $GLOBALS['__wp_current_user_id'] = 7;
        $retryKey = 'run_2026_retry_after_failure';
        $this->runtime->nextThrowMessage = 'Transient failure';
        $failed = $this->service->import(
            new DialectPayload('<div class="ohc-retry">Retry</div>', '.ohc-retry { color: blue; }'),
            ImportTarget::createDraft('Retry Draft', 'page'),
            ['idempotencyKey' => $retryKey]
        );
        $this->assertFalse($failed->success);

        $this->runtime->nextThrowMessage = null;
        $retried = $this->service->import(
            new DialectPayload('<div class="ohc-retry">Retry</div>', '.ohc-retry { color: blue; }'),
            ImportTarget::createDraft('Retry Draft', 'page'),
            ['idempotencyKey' => $retryKey]
        );
        $this->assertTrue($retried->success);
        $this->assertArrayNotHasKey('idempotentReplay', $retried->counts);
    }

    /**
     * Regression for C6 M1 (all three policy cases + ThreePageOwnershipPocTest):
     * 1. Plugin-created selector edited in Oxygen + later import with SAME creation signature
     *    => reuses the site's current edited version untouched and reports reusedEditedSelectors + notice
     *       (even if earlier creating posts were undone, via ohc_selector_registry).
     * 2. Same selector name + DIFFERENT creation signature without exclusive ownership
     *    => aborts with selector_conflict (real collision).
     * 3. Pre-existing selector NOT created by this plugin
     *    => aborts with selector_conflict.
     */
    public function testM1EditedSharedClassReuseConflictAndNonPluginRejection(): void
    {
        $this->runtime->htmlToPageHandler = function (int $pid, string $html, array $args, FakeOxygenRuntime $rt): array {
            $marker = preg_match('/\bdata-ohc-import="([^"]+)"/', $html, $m) === 1 ? $m[1] : '';
            $nodeId = 300 + count($rt->htmlToPageCalls);
            $tree = $rt->trees[$pid] ?? ['root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => []], '_nextNodeId' => 200, 'status' => 'exported'];
            $tree['root']['children'][] = [
                'id' => $nodeId,
                'data' => [
                    'type' => 'OxygenElements\\Container',
                    'properties' => [
                        'settings' => ['advanced' => ['attributes' => [['name' => 'data-ohc-import', 'value' => $marker]]]],
                    ],
                ],
                'children' => [],
            ];
            $rt->trees[$pid] = $tree;

            $col = (string) ($args['collection'] ?? 'Imported HTML');
            if (!in_array($col, $rt->designStore['selectorCollections'], true)) {
                $rt->designStore['selectorCollections'][] = $col;
            }

            $created = 0;
            if (preg_match_all('/\.([a-zA-Z0-9_-]+)\s*\{([^}]*)\}/', $html, $matches, PREG_SET_ORDER)) {
                foreach ($matches as $rule) {
                    $name = $rule[1];
                    $body = trim($rule[2]);
                    $found = false;
                    foreach ($rt->designStore['selectors'] as $idx => $s) {
                        if (($s['name'] ?? '') === $name) {
                            // Oxygen overwrites existing selector if CSS rule is passed!
                            $rt->designStore['selectors'][$idx]['properties']['breakpoint_base']['custom_css'] = $body;
                            $found = true;
                            break;
                        }
                    }
                    if (!$found) {
                        $rt->designStore['selectors'][] = [
                            'id' => 'sel-' . $name . '-' . count($rt->designStore['selectors']),
                            'name' => $name,
                            'type' => 'class',
                            'collection' => $col,
                            'properties' => ['breakpoint_base' => ['custom_css' => $body]],
                        ];
                        $created++;
                    }
                }
            }

            return [
                'success' => true,
                'inserted_element_ids' => [$nodeId],
                'created_selectors' => $created,
                'created_variables' => 0,
                'created_blocks' => [],
                'warnings' => [],
            ];
        };

        $sharedPayload = new DialectPayload(
            '<div class="ohc-card-1a2b3">Card</div>',
            '.ohc-card-1a2b3 { color: #111; padding: 12px; }'
        );

        // Import Page A and Page B sharing ohc-card-1a2b3
        $resA = $this->service->import($sharedPayload, ImportTarget::createDraft('Page A', 'page'));
        $resB = $this->service->import($sharedPayload, ImportTarget::createDraft('Page B', 'page'));
        $this->assertTrue($resA->success);
        $this->assertTrue($resB->success);

        // User edits ohc-card-1a2b3 in Oxygen to #ff0000
        foreach ($this->runtime->designStore['selectors'] as $idx => $s) {
            if (($s['name'] ?? '') === 'ohc-card-1a2b3') {
                $this->runtime->designStore['selectors'][$idx]['properties']['breakpoint_base']['custom_css'] = 'color: #ff0000; padding: 24px;';
            }
        }

        // Undo Page A -> edited class MUST survive
        $undoA = $this->service->undo($resA->postId);
        $this->assertTrue($undoA->success);

        // Case 1a: Import Page C with SAME payload signature -> REUSES edited site version untouched!
        $resC = $this->service->import($sharedPayload, ImportTarget::createDraft('Page C', 'page'));
        $this->assertTrue($resC->success, 'Same design re-import after edit must reuse edited class: ' . (string) $resC->error);
        $this->assertSame(1, $resC->counts['reusedEditedSelectors'] ?? 0);
        $this->assertNotEmpty(array_filter(
            $resC->notices,
            static fn (string $n): bool => str_contains($n, 'ohc-card-1a2b3') && str_contains($n, 'edited on this site')
        ));
        // User edit MUST remain intact (rule was stripped from <style> sent to Oxygen)
        $storedCard = array_values(array_filter(
            $this->runtime->designStore['selectors'],
            static fn (array $s): bool => ($s['name'] ?? '') === 'ohc-card-1a2b3'
        ));
        $this->assertCount(1, $storedCard);
        $this->assertSame('color: #ff0000; padding: 24px;', $storedCard[0]['properties']['breakpoint_base']['custom_css']);

        // Case 2: Same selector name with DIFFERENT payload CSS -> real collision -> selector_conflict!
        $collidingPayload = new DialectPayload(
            '<div class="ohc-card-1a2b3">Different</div>',
            '.ohc-card-1a2b3 { color: #0000ff; background: yellow; }'
        );
        $collision = $this->service->import($collidingPayload, ImportTarget::createDraft('Page D', 'page'));
        $this->assertFalse($collision->success);
        $this->assertSame('selector_conflict', $collision->errorCode);

        // Undo Page B and Page C -> edited selector STILL kept in designStore AND ohc_selector_registry
        $this->assertTrue($this->service->undo($resB->postId)->success);
        $this->assertTrue($this->service->undo($resC->postId)->success);
        $storedAfterAllUndos = array_values(array_filter(
            $this->runtime->designStore['selectors'],
            static fn (array $s): bool => ($s['name'] ?? '') === 'ohc-card-1a2b3'
        ));
        $this->assertCount(1, $storedAfterAllUndos);
        $this->assertSame('color: #ff0000; padding: 24px;', $storedAfterAllUndos[0]['properties']['breakpoint_base']['custom_css']);

        // Case 1b: Even after ALL earlier posts were undone, importing the same design STILL reuses edited class via registry!
        $resE = $this->service->import($sharedPayload, ImportTarget::createDraft('Page E', 'page'));
        $this->assertTrue($resE->success, 'Registry must still recognize plugin-created edited class after all prior posts undone');
        $this->assertSame(1, $resE->counts['reusedEditedSelectors'] ?? 0);

        // Case 3: Pre-existing selector NOT created by this plugin -> ALWAYS rejected with selector_conflict!
        $this->runtime->designStore['selectors'][] = [
            'id' => 'user-manual-1',
            'name' => 'ohc-manual-class',
            'type' => 'class',
            'collection' => 'Default',
            'properties' => ['breakpoint_base' => ['custom_css' => 'color: green;']],
        ];
        $foreignConflict = $this->service->import(
            new DialectPayload('<div class="ohc-manual-class">X</div>', '.ohc-manual-class { color: green; }'),
            ImportTarget::createDraft('Page F', 'page')
        );
        $this->assertFalse($foreignConflict->success);
        $this->assertSame('selector_conflict', $foreignConflict->errorCode);
    }

    /**
     * Regression for C7 mutant M9:
     * When a failure happens AFTER registry updates have been written, both selector and variable
     * registries MUST be rolled back to their exact pre-import snapshots.
     */
    public function testC7M9FailedImportAfterRegistryWriteRollsBackSelectorAndVariableRegistries(): void
    {
        // Pre-seed a live selector + registry entry that MUST survive the failed import.
        $this->runtime->designStore['selectors'][] = [
            'id' => 'sel-pre',
            'name' => 'ohc-pre-existing',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['typography' => ['color' => '#111']]],
        ];
        $this->journal->recordSelectorsInRegistry([
            'ohc-pre-existing' => ['id' => 'sel-pre', 'hash' => 'h-pre', 'cssHash' => 'ch-pre', 'createdByPostId' => 1],
        ]);
        $expectedBeforeSelReg = $this->journal->readSelectorRegistry();

        // Journal byte cap large enough for savePending (~240B) but too small for saveCompleted (~700B),
        // so recordSelectorsInRegistry / recordVariablesInRegistry run and then saveCompleted throws.
        $tightJournal = new ImportJournal(maxJournalBytes: 340);
        $service = new ImportService($this->runtime, new DialectSanitizer(), $tightJournal);

        $this->runtime->nextVariablesToCreate = [[
            'id' => 'var-new-fail',
            'cssVariableName' => 'ohc-fail-var',
            'type' => 'color',
            'value' => '#abc',
        ]];

        $res = $service->import(
            new DialectPayload('<div class="ohc-will-fail">Fail</div>', '.ohc-will-fail { color: red; }'),
            ImportTarget::createDraft('Should Roll Back', 'page')
        );

        $this->assertFalse($res->success);
        $this->assertTrue($res->rolledBack);
        $this->assertCount(1, $this->runtime->htmlToPageCalls, 'htmlToPage and registry writes must have run before saveCompleted threw.');
        $this->assertSame($expectedBeforeSelReg, $tightJournal->readSelectorRegistry());
        $this->assertSame([], $tightJournal->readVariableRegistry());
    }

    /**
     * Regression for C7 mutant M10 + LOW-6:
     * Undo removes undone selectors/variables from registries, and both import and undo prune
     * dangling registry entries whose IDs were deleted outside the plugin (preventing stale-name reuse).
     */
    public function testC7M10AndLow6UndoCleansRegistriesAndImportUndoPruneDanglingEntries(): void
    {
        $this->runtime->nextVariablesToCreate = [[
            'id' => 'var-undo-1',
            'cssVariableName' => 'ohc-undo-var',
            'type' => 'color',
            'value' => '#333',
        ]];

        $res = $this->service->import(
            new DialectPayload('<div class="ohc-live">Hi</div>', '.ohc-live { color: red; }'),
            ImportTarget::createDraft('Undo Registry Test', 'page')
        );
        $this->assertTrue($res->success);
        $this->assertCount(1, $this->journal->readSelectorRegistry());
        $this->assertArrayHasKey('ohc-undo-var', $this->journal->readVariableRegistry());

        // Plant dangling registry entries (IDs absent from designStore) before undo.
        $this->journal->recordSelectorsInRegistry([
            'ohc-ghost-sel' => ['id' => 'sel-deleted-in-builder', 'hash' => 'hg', 'cssHash' => 'chg'],
        ]);
        $this->journal->recordVariablesInRegistry([
            'ohc-ghost-var' => ['id' => 'var-deleted-in-builder', 'hash' => 'hvg'],
        ]);

        $undo = $this->service->undo((int) $res->postId);
        $this->assertTrue($undo->success);
        $this->assertSame([], $this->journal->readSelectorRegistry(), 'Undo must clean undone and dangling selector registry entries.');
        $this->assertSame([], $this->journal->readVariableRegistry(), 'Undo must clean undone and dangling variable registry entries.');

        // Plant a stale registry entry for ohc-recreated (old ID deleted in builder), then a user
        // creates a brand-new manual selector with the same name and a different ID.
        // Import must prune the stale entry first and reject the foreign selector as selector_conflict.
        $this->journal->recordSelectorsInRegistry([
            'ohc-recreated' => [
                'id' => 'sel-old-deleted',
                'hash' => 'old-hash',
                'cssHash' => hash('sha256', '.ohc-recreated { color: green; }'),
            ],
        ]);
        $this->runtime->designStore['selectors'][] = [
            'id' => 'sel-user-new',
            'name' => 'ohc-recreated',
            'type' => 'class',
            'collection' => 'Default',
            'properties' => ['breakpoint_base' => ['custom_css' => 'color: blue;']],
        ];

        $conflict = $this->service->import(
            new DialectPayload('<div class="ohc-recreated">X</div>', '.ohc-recreated { color: green; }'),
            ImportTarget::createDraft('Stale Name Check', 'page')
        );
        $this->assertFalse($conflict->success);
        $this->assertSame('selector_conflict', $conflict->errorCode);
        $this->assertArrayNotHasKey('ohc-recreated', $this->journal->readSelectorRegistry());
    }

    public function testSurfacesRegistryCapEvictionNoticesOnImport(): void
    {
        $cappedJournal = new ImportJournal(maxRegistryEntries: 2);
        $cappedService = new ImportService($this->runtime, new DialectSanitizer(), $cappedJournal);

        // Seed 2 existing live selectors & variables so the registries are already at cap (2).
        $this->runtime->designStore['selectors'] = [
            ['id' => 'sel-seed-1', 'name' => 'ohc-seed-1', 'type' => 'class', 'collection' => 'Imported HTML', 'properties' => []],
            ['id' => 'sel-seed-2', 'name' => 'ohc-seed-2', 'type' => 'class', 'collection' => 'Imported HTML', 'properties' => []],
        ];
        $this->runtime->designStore['variables'] = [
            ['id' => 'var-seed-1', 'cssVariableName' => 'ohc-v1', 'type' => 'color', 'value' => '#111', 'collection' => 'Imported HTML'],
            ['id' => 'var-seed-2', 'cssVariableName' => 'ohc-v2', 'type' => 'color', 'value' => '#222', 'collection' => 'Imported HTML'],
        ];
        $cappedJournal->recordSelectorsInRegistry([
            'ohc-seed-1' => ['id' => 'sel-seed-1', 'hash' => 'h1', 'cssHash' => 'ch1'],
            'ohc-seed-2' => ['id' => 'sel-seed-2', 'hash' => 'h2', 'cssHash' => 'ch2'],
        ]);
        $cappedJournal->recordVariablesInRegistry([
            'ohc-v1' => ['id' => 'var-seed-1', 'hash' => 'hv1'],
            'ohc-v2' => ['id' => 'var-seed-2', 'hash' => 'hv2'],
        ]);

        // Next import creates 1 new selector and 1 new variable, evicting 1 oldest entry from each registry.
        $this->runtime->nextVariablesToCreate = [
            ['id' => 'var-new-3', 'cssVariableName' => 'ohc-v3', 'type' => 'color', 'value' => '#333'],
        ];
        $res = $cappedService->import(
            new DialectPayload('<div class="ohc-new-3">Hi</div>', '.ohc-new-3 { color: #333; }'),
            ImportTarget::createDraft('Cap Eviction Notice Test', 'page')
        );

        $this->assertTrue($res->success);
        $this->assertNotEmpty(array_filter(
            $res->notices,
            static fn (string $n): bool => str_contains($n, 'Class tracking registry') && str_contains($n, '2-entry limit') && str_contains($n, '1 oldest entry')
        ));
        $this->assertNotEmpty(array_filter(
            $res->notices,
            static fn (string $n): bool => str_contains($n, 'Variable tracking registry') && str_contains($n, '2-entry limit') && str_contains($n, '1 oldest entry')
        ));
    }

    private function createExistingPostWithUserSections(): int
    {
        $postId = (int) wp_insert_post([
            'post_type' => 'page',
            'post_status' => 'publish',
            'post_title' => 'Existing Page',
        ]);

        $this->runtime->trees[$postId] = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [
                    [
                        'id' => 10,
                        'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['label' => 'User Header']]],
                        'children' => [],
                    ],
                    [
                        'id' => 20,
                        'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['label' => 'User Footer']]],
                        'children' => [],
                    ],
                ],
            ],
            '_nextNodeId' => 100,
            'status' => 'exported',
        ];

        return $postId;
    }
}
