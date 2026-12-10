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
use RuntimeException;

require_once __DIR__ . '/stubs.php';

final class DeleteCleanupTest extends TestCase
{
    private FakeOxygenRuntime $runtime;
    private ImportJournal $journal;
    private ImportService $service;
    private int $selSeq = 0;

    protected function setUp(): void
    {
        parent::setUp();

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

        $this->selSeq = 0;
        $this->runtime = new FakeOxygenRuntime();
        $this->configureRealisticImporter($this->runtime);
        $this->journal = new ImportJournal();
        $this->service = new ImportService($this->runtime, new DialectSanitizer(), $this->journal);
        new Plugin($this->runtime, $this->journal, $this->service, new LegacyStyleEmitter(static fn (): int => 0));
    }

    protected function tearDown(): void
    {
        ImportJournal::resetDeleteQueue();
        Plugin::resetInstance();
        remove_all_filters();
        parent::tearDown();
    }

    public function testPermanentDeleteRemovesUnreferencedUneditedSelectorsAndVariablesAndUpdatesRegistries(): void
    {
        $this->runtime->nextVariablesToCreate = [
            ['id' => 'var-brand', 'cssVariableName' => 'ohc-brand', 'type' => 'color', 'value' => '#1d4ed8'],
        ];

        $res = $this->service->import(
            new DialectPayload(
                '<div class="ohc-hero ohc-title">Hi</div>',
                ".ohc-hero { padding: 24px; color: var(--ohc-brand); }\n.ohc-title { font-size: 32px; }"
            ),
            ImportTarget::createDraft('Landing', 'page')
        );
        $this->assertTrue($res->success);
        $postId = (int) $res->postId;

        $this->assertSame(['ohc-hero', 'ohc-title'], array_column($this->runtime->designStore['selectors'], 'name'));
        $this->assertSame(['ohc-brand'], array_column($this->runtime->designStore['variables'], 'cssVariableName'));
        $this->assertCount(2, $this->journal->readSelectorRegistry());
        $this->assertCount(1, $this->journal->readVariableRegistry());

        $this->permanentlyDeletePost($postId);

        $this->assertSame([], $this->runtime->designStore['selectors']);
        $this->assertSame([], $this->runtime->designStore['variables']);
        $this->assertSame([], $this->runtime->designStore['selectorCollections']);
        $this->assertSame([], $this->runtime->designStore['variableCollections']);
        $this->assertSame([], $this->journal->readSelectorRegistry());
        $this->assertSame([], $this->journal->readVariableRegistry());
        $this->assertNull($this->journal->read($postId));
        $this->assertSame([0], $this->runtime->regeneratedPostIds);
    }

    public function testKeepsSelectorsUsedByAnotherPostsTreeOrJournalAndKeepsHumanEditedOnes(): void
    {
        $this->runtime->nextVariablesToCreate = [
            ['id' => 'var-used-by-tree-sel', 'cssVariableName' => 'ohc-tree-var', 'type' => 'color', 'value' => '#111'],
            ['id' => 'var-orphan', 'cssVariableName' => 'ohc-orphan-var', 'type' => 'color', 'value' => '#222'],
        ];

        $res = $this->service->import(
            new DialectPayload(
                '<div class="ohc-tree-shared ohc-edited ohc-orphan">Hi</div>',
                ".ohc-tree-shared { color: var(--ohc-tree-var); }\n.ohc-edited { padding: 8px; }\n.ohc-orphan { margin: 4px; color: var(--ohc-orphan-var); }"
            ),
            ImportTarget::createDraft('Origin Page', 'page')
        );
        $this->assertTrue($res->success);
        $postId = (int) $res->postId;

        // Hand-built page (no import journal) references ohc-tree-shared in its Oxygen tree.
        $otherPostId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Manual Page']);
        $this->runtime->trees[$otherPostId] = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [[
                    'id' => 2,
                    'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => ['ohc-tree-shared']]]],
                    'children' => [],
                ]],
            ],
            '_nextNodeId' => 3,
        ];

        // Human edits ohc-edited after import.
        foreach ($this->runtime->designStore['selectors'] as $idx => $sel) {
            if (($sel['name'] ?? '') === 'ohc-edited') {
                $this->runtime->designStore['selectors'][$idx]['properties']['breakpoint_base']['custom_css']['custom_css'] = 'padding: 99px;';
            }
        }

        $this->permanentlyDeletePost($postId);

        // ohc-orphan and var-orphan removed; ohc-tree-shared, var-used-by-tree-sel, and human-edited ohc-edited kept.
        $this->assertSame(['ohc-tree-shared', 'ohc-edited'], array_column($this->runtime->designStore['selectors'], 'name'));
        $this->assertSame(['ohc-tree-var'], array_column($this->runtime->designStore['variables'], 'cssVariableName'));
        $this->assertArrayNotHasKey('ohc-orphan', $this->journal->readSelectorRegistry());
        $this->assertArrayHasKey('ohc-tree-shared', $this->journal->readSelectorRegistry());
        $this->assertArrayHasKey('ohc-edited', $this->journal->readSelectorRegistry());
        $this->assertArrayNotHasKey('ohc-orphan-var', $this->journal->readVariableRegistry());
        $this->assertArrayHasKey('ohc-tree-var', $this->journal->readVariableRegistry());
    }

    public function testDeleteNeverRestoresPreImportValuesOfOverwrittenSelectorsOrVariables(): void
    {
        $postId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Overwritten']);
        $currentSel = [
            'id' => 'sel-ov-1',
            'name' => 'ohc-ov',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'color: blue;']]],
            'children' => [],
        ];
        $previousSel = [
            'id' => 'sel-ov-1',
            'name' => 'ohc-ov',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'color: red;']]],
            'children' => [],
        ];
        $createdSel = [
            'id' => 'sel-new-1',
            'name' => 'ohc-only-mine',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'display: block;']]],
            'children' => [],
        ];
        $currentVar = ['id' => 'var-ov-1', 'cssVariableName' => 'ohc-v-ov', 'type' => 'color', 'value' => '#00f', 'collection' => 'Imported HTML'];
        $previousVar = ['id' => 'var-ov-1', 'cssVariableName' => 'ohc-v-ov', 'type' => 'color', 'value' => '#f00', 'collection' => 'Imported HTML'];

        $this->runtime->designStore = [
            'selectors' => [$currentSel, $createdSel],
            'selectorCollections' => ['Imported HTML'],
            'variables' => [$currentVar],
            'variableCollections' => ['Imported HTML'],
        ];

        $this->journal->saveCompleted($postId, [
            'importId' => 'imp-ov-1',
            'createdSelectors' => [
                ['id' => 'sel-new-1', 'name' => 'ohc-only-mine', 'hash' => ImportJournal::hashValue($createdSel)],
            ],
            'overwrittenSelectors' => [
                ['id' => 'sel-ov-1', 'name' => 'ohc-ov', 'previous' => $previousSel, 'afterHash' => ImportJournal::hashValue($currentSel)],
            ],
            'createdSelectorCollections' => [],
            'createdVariables' => [],
            'overwrittenVariables' => [
                ['id' => 'var-ov-1', 'name' => 'ohc-v-ov', 'previous' => $previousVar, 'afterHash' => ImportJournal::hashValue($currentVar)],
            ],
            'createdVariableCollections' => [],
        ]);

        $this->permanentlyDeletePost($postId);

        // Created selector removed, but overwritten selector and variable MUST keep their current values (NOT reverted to red/#f00).
        $this->assertSame([$currentSel], $this->runtime->designStore['selectors']);
        $this->assertSame([$currentVar], $this->runtime->designStore['variables']);
    }

    public function testPreservesExactRelativeOrderOfInterleavedHumanAndPluginSelectors(): void
    {
        $humanBefore = $this->makeHumanSelector('human-1', 'site-before');
        $humanMid = $this->makeHumanSelector('human-2', 'site-middle');
        $humanAfter = $this->makeHumanSelector('human-3', 'site-after');

        $this->runtime->designStore['selectors'] = [$humanBefore];
        $this->runtime->designStore['selectorCollections'] = ['Site'];

        $p1 = $this->service->import(
            new DialectPayload('<div class="ohc-p1-a ohc-p1-b">1</div>', ".ohc-p1-a { display: flex; }\n.ohc-p1-b { gap: 8px; }"),
            ImportTarget::createDraft('Page 1', 'page')
        );
        $this->assertTrue($p1->success);

        // Interleave a human selector between Page 1 and Page 2.
        $this->runtime->designStore['selectors'][] = $humanMid;

        $p2 = $this->service->import(
            new DialectPayload('<div class="ohc-p2-a ohc-p2-b">2</div>', ".ohc-p2-a { padding: 12px; }\n.ohc-p2-b { margin: 4px; }"),
            ImportTarget::createDraft('Page 2', 'page')
        );
        $this->assertTrue($p2->success);

        // Append a human selector AFTER all imports.
        $this->runtime->designStore['selectors'][] = $humanAfter;

        $this->assertSame(
            ['site-before', 'ohc-p1-a', 'ohc-p1-b', 'site-middle', 'ohc-p2-a', 'ohc-p2-b', 'site-after'],
            array_column($this->runtime->designStore['selectors'], 'name')
        );

        // Delete Page 1 -> only Page 1's classes vanish; every surviving selector keeps its exact relative order.
        $this->permanentlyDeletePost((int) $p1->postId);

        $this->assertSame(
            ['site-before', 'site-middle', 'ohc-p2-a', 'ohc-p2-b', 'site-after'],
            array_column($this->runtime->designStore['selectors'], 'name')
        );

        // Delete Page 2 -> all three human selectors stay in exact original order.
        $this->permanentlyDeletePost((int) $p2->postId);

        $this->assertSame(
            ['site-before', 'site-middle', 'site-after'],
            array_column($this->runtime->designStore['selectors'], 'name')
        );
    }

    public function testBusyLockThrowingRuntimeAndUnsupportedRuntimeLeaveStoreUntouchedDropJournalAndNeverThrow(): void
    {
        // 1. Busy design lock
        $res1 = $this->service->import(
            new DialectPayload('<div class="ohc-busy">Busy</div>', '.ohc-busy { color: red; }'),
            ImportTarget::createDraft('Busy Page', 'page')
        );
        $this->assertTrue($res1->success);
        $post1 = (int) $res1->postId;

        $storeBefore = $this->runtime->readDesignStore();
        $this->runtime->lockBusy = true;
        $this->permanentlyDeletePost($post1);
        $this->runtime->lockBusy = false;

        $this->assertSame($storeBefore, $this->runtime->readDesignStore());
        $this->assertNull($this->journal->read($post1));
        $this->assertArrayHasKey('ohc-busy', $this->journal->readSelectorRegistry());

        // Manual scan can still recover the orphaned class.
        $scan = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($scan['success']);
        $this->assertSame(['ohc-busy'], array_column($scan['items'], 'name'));

        // 2. Runtime throws mid-save (saveVariables fails after saveSelectors succeeded) -> rolled back, store untouched.
        $this->runtime->nextVariablesToCreate = [
            ['id' => 'var-boom', 'cssVariableName' => 'ohc-boom-var', 'type' => 'color', 'value' => '#333'],
        ];
        $res2 = $this->service->import(
            new DialectPayload('<div class="ohc-boom">Boom</div>', '.ohc-boom { color: var(--ohc-boom-var); }'),
            ImportTarget::createDraft('Boom Page', 'page')
        );
        $this->assertTrue($res2->success);
        $post2 = (int) $res2->postId;

        $storeBeforeBoom = $this->runtime->readDesignStore();
        $this->runtime->onSaveVariables = static function (): void {
            throw new RuntimeException('Simulated DB error while saving variables');
        };
        $this->permanentlyDeletePost($post2);
        $this->runtime->onSaveVariables = null;

        $this->assertSame($storeBeforeBoom, $this->runtime->readDesignStore());
        $this->assertNull($this->journal->read($post2));
        $this->assertArrayHasKey('ohc-boom', $this->journal->readSelectorRegistry());
        $this->assertArrayHasKey('ohc-boom-var', $this->journal->readVariableRegistry());

        // 3. Unsupported runtime -> drops journal only, leaves store untouched.
        $res3 = $this->service->import(
            new DialectPayload('<div class="ohc-unsup">Unsup</div>', '.ohc-unsup { padding: 4px; }'),
            ImportTarget::createDraft('Unsup Page', 'page')
        );
        $this->assertTrue($res3->success);
        $post3 = (int) $res3->postId;

        $storeBeforeUnsup = $this->runtime->readDesignStore();
        $this->runtime->supported = false;
        $this->permanentlyDeletePost($post3);
        $this->runtime->supported = true;

        $this->assertSame($storeBeforeUnsup, $this->runtime->readDesignStore());
        $this->assertNull($this->journal->read($post3));
    }

    public function testPostWithoutJournalAndRevisionsAndAutoDraftsTouchNothing(): void
    {
        $plainPost = (int) wp_insert_post(['post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Plain Blog Post']);
        $revisionPost = (int) wp_insert_post(['post_type' => 'revision', 'post_status' => 'inherit', 'post_title' => 'Revision']);
        $autoDraftPost = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'auto-draft', 'post_title' => 'Auto Draft']);

        // Even if a stray completed journal existed on a revision or auto-draft, delete hook must skip it.
        $sel = [
            'id' => 'sel-keep',
            'name' => 'ohc-keep',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'color: green;']]],
            'children' => [],
        ];
        $this->runtime->designStore['selectors'] = [$sel];
        $this->journal->saveCompleted($revisionPost, [
            'importId' => 'rev-imp',
            'createdSelectors' => [['id' => 'sel-keep', 'name' => 'ohc-keep', 'hash' => ImportJournal::hashValue($sel)]],
        ]);
        $this->journal->saveCompleted($autoDraftPost, [
            'importId' => 'ad-imp',
            'createdSelectors' => [['id' => 'sel-keep', 'name' => 'ohc-keep', 'hash' => ImportJournal::hashValue($sel)]],
        ]);

        $locksBefore = $this->runtime->lockAcquisitions;
        $savesBefore = $this->runtime->saveSelectorsCallCount;
        $regensBefore = count($this->runtime->regeneratedPostIds);
        $optionsBefore = $GLOBALS['__wp_options'];

        do_action('before_delete_post', $plainPost);
        do_action('before_delete_post', $revisionPost);
        do_action('before_delete_post', $autoDraftPost);
        $this->assertArrayNotHasKey('shutdown', $GLOBALS['__test_wp_filters']);
        $this->flushShutdown();

        $this->assertSame($locksBefore, $this->runtime->lockAcquisitions);
        $this->assertSame($savesBefore, $this->runtime->saveSelectorsCallCount);
        $this->assertSame($regensBefore, count($this->runtime->regeneratedPostIds));
        $this->assertSame($optionsBefore, $GLOBALS['__wp_options']);
        $this->assertSame([$sel], $this->runtime->designStore['selectors']);
    }

    public function testCopiedJournalFromDuplicatedPostDoesNotDeleteOriginSelectors(): void
    {
        $origin = $this->service->import(
            new DialectPayload('<div class="ohc-orig">Origin</div>', '.ohc-orig { display: grid; }'),
            ImportTarget::createDraft('Origin', 'page')
        );
        $this->assertTrue($origin->success);
        $originId = (int) $origin->postId;

        // Simulate a duplicate-post plugin copying both _oxygen_data and _ohc_import_journal verbatim.
        $dupId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Duplicate']);
        $this->runtime->trees[$dupId] = $this->runtime->readTree($originId) ?? [];
        $GLOBALS['__wp_post_meta'][$dupId][ImportJournal::META_KEY] = $GLOBALS['__wp_post_meta'][$originId][ImportJournal::META_KEY];

        $locksBefore = $this->runtime->lockAcquisitions;
        $this->permanentlyDeletePost($dupId);

        // Copied journal (postId === originId !== dupId) must be dropped without acquiring the design lock or touching selectors.
        $this->assertSame($locksBefore, $this->runtime->lockAcquisitions);
        $this->assertNull($this->journal->read($dupId));
        $this->assertSame(['ohc-orig'], array_column($this->runtime->designStore['selectors'], 'name'));
    }

    public function testTrashedPostThenPermanentlyDeletedIsCleanedAndTrashedOtherPostProtectsSharedClass(): void
    {
        $p1 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-p1">P1</div>', ".ohc-shared { display: flex; }\n.ohc-p1 { padding: 8px; }"),
            ImportTarget::createDraft('Page 1', 'page')
        );
        $p2 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-p2">P2</div>', ".ohc-shared { display: flex; }\n.ohc-p2 { margin: 8px; }"),
            ImportTarget::createDraft('Page 2', 'page')
        );
        $this->assertTrue($p1->success);
        $this->assertTrue($p2->success);
        $post1 = (int) $p1->postId;
        $post2 = (int) $p2->postId;

        // Move Page 2 to Trash: nothing is removed on trash.
        wp_update_post(['ID' => $post2, 'post_status' => 'trash']);
        $this->assertSame(['ohc-shared', 'ohc-p1', 'ohc-p2'], array_column($this->runtime->designStore['selectors'], 'name'));

        // Permanently delete live Page 1 while Page 2 is in Trash -> ohc-shared MUST survive for trashed Page 2!
        $this->permanentlyDeletePost($post1);
        $this->assertSame(['ohc-shared', 'ohc-p2'], array_column($this->runtime->designStore['selectors'], 'name'));

        // Now permanently delete trashed Page 2 -> both ohc-shared (handed over) and ohc-p2 MUST be removed!
        $this->permanentlyDeletePost($post2);
        $this->assertSame([], $this->runtime->designStore['selectors']);
        $this->assertSame([], $this->journal->readSelectorRegistry());
    }

    public function testSharedClassAndVariableOwnershipHandOverAcrossThreePages(): void
    {
        $this->runtime->nextVariablesToCreate = [
            ['id' => 'var-shared', 'cssVariableName' => 'ohc-accent', 'type' => 'color', 'value' => '#059669'],
        ];
        $p1 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-one">1</div>', ".ohc-shared { color: var(--ohc-accent); }\n.ohc-one { padding: 4px; }"),
            ImportTarget::createDraft('Creator', 'page')
        );
        $p2 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-two">2</div>', ".ohc-shared { color: var(--ohc-accent); }\n.ohc-two { padding: 8px; }"),
            ImportTarget::createDraft('Reuser 1', 'page')
        );
        $p3 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-three">3</div>', ".ohc-shared { color: var(--ohc-accent); }\n.ohc-three { padding: 12px; }"),
            ImportTarget::createDraft('Reuser 2', 'page')
        );
        $this->assertTrue($p1->success && $p2->success && $p3->success);

        // Delete creator P1 -> ohc-one gone; ohc-shared & ohc-accent kept and handed over to P2.
        $this->permanentlyDeletePost((int) $p1->postId);
        $this->assertSame(['ohc-shared', 'ohc-two', 'ohc-three'], array_column($this->runtime->designStore['selectors'], 'name'));
        $this->assertSame(['ohc-accent'], array_column($this->runtime->designStore['variables'], 'cssVariableName'));

        // Delete P2 -> ohc-two gone; ohc-shared & ohc-accent handed over to P3.
        $this->permanentlyDeletePost((int) $p2->postId);
        $this->assertSame(['ohc-shared', 'ohc-three'], array_column($this->runtime->designStore['selectors'], 'name'));
        $this->assertSame(['ohc-accent'], array_column($this->runtime->designStore['variables'], 'cssVariableName'));

        // Delete P3 -> everything cleaned up cleanly!
        $this->permanentlyDeletePost((int) $p3->postId);
        $this->assertSame([], $this->runtime->designStore['selectors']);
        $this->assertSame([], $this->runtime->designStore['variables']);
        $this->assertSame([], $this->journal->readSelectorRegistry());
        $this->assertSame([], $this->journal->readVariableRegistry());
    }

    public function testHumanEditProtectionSurvivesOwnershipHandOver(): void
    {
        $p1 = $this->service->import(
            new DialectPayload('<div class="ohc-shared">1</div>', '.ohc-shared { padding: 10px; }'),
            ImportTarget::createDraft('Creator', 'page')
        );
        $p2 = $this->service->import(
            new DialectPayload('<div class="ohc-shared">2</div>', '.ohc-shared { padding: 10px; }'),
            ImportTarget::createDraft('Reuser', 'page')
        );
        $this->assertTrue($p1->success && $p2->success);

        // Human edits ohc-shared before either page is deleted.
        $this->runtime->designStore['selectors'][0]['properties']['breakpoint_base']['custom_css']['custom_css'] = 'padding: 42px;';
        $editedSnapshot = $this->runtime->designStore['selectors'][0];

        // Delete creator P1, then delete reuser P2 -> edited selector must survive untouched.
        $this->permanentlyDeletePost((int) $p1->postId);
        $this->permanentlyDeletePost((int) $p2->postId);

        $this->assertSame([$editedSnapshot], $this->runtime->designStore['selectors']);
    }

    public function testBeforeDeletePostHookCanBeRemovedWithRemoveAction(): void
    {
        $res = $this->service->import(
            new DialectPayload('<div class="ohc-unhooked">Keep</div>', '.ohc-unhooked { color: navy; }'),
            ImportTarget::createDraft('Unhooked', 'page')
        );
        $this->assertTrue($res->success);
        $postId = (int) $res->postId;

        $removed = remove_action('before_delete_post', [ImportJournal::class, 'handleBeforeDeletePost']);
        $this->assertTrue($removed);

        $this->permanentlyDeletePost($postId);

        $this->assertSame(['ohc-unhooked'], array_column($this->runtime->designStore['selectors'], 'name'));
    }

    public function testBulkDeleteOfThreePostsSharingClassRunsSinglePassAndRemovesSharedClass(): void
    {
        $this->runtime->nextVariablesToCreate = [
            ['id' => 'var-batch-shared', 'cssVariableName' => 'ohc-batch-var', 'type' => 'color', 'value' => '#2563eb'],
        ];
        $p1 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-b1">1</div>', ".ohc-shared { color: var(--ohc-batch-var); }\n.ohc-b1 { padding: 4px; }"),
            ImportTarget::createDraft('Batch 1', 'page')
        );
        $p2 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-b2">2</div>', ".ohc-shared { color: var(--ohc-batch-var); }\n.ohc-b2 { padding: 8px; }"),
            ImportTarget::createDraft('Batch 2', 'page')
        );
        $p3 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-b3">3</div>', ".ohc-shared { color: var(--ohc-batch-var); }\n.ohc-b3 { padding: 12px; }"),
            ImportTarget::createDraft('Batch 3', 'page')
        );
        $this->assertTrue($p1->success && $p2->success && $p3->success);

        $locksBefore = $this->runtime->lockAcquisitions;
        $scansBefore = $this->runtime->treeScanCallCount;
        $selSavesBefore = $this->runtime->saveSelectorsCallCount;
        $varSavesBefore = $this->runtime->saveVariablesCallCount;
        $regensBefore = count($this->runtime->regeneratedPostIds);

        // Delete all 3 posts in the same request before shutdown fires.
        $this->deletePostWithoutShutdown((int) $p1->postId);
        $this->deletePostWithoutShutdown((int) $p2->postId);
        $this->deletePostWithoutShutdown((int) $p3->postId);

        // Capture phase performs zero design locks, zero scans, zero saves, zero regenerations, and registers shutdown once.
        $this->assertSame($locksBefore, $this->runtime->lockAcquisitions);
        $this->assertSame($scansBefore, $this->runtime->treeScanCallCount);
        $this->assertSame($selSavesBefore, $this->runtime->saveSelectorsCallCount);
        $this->assertSame($varSavesBefore, $this->runtime->saveVariablesCallCount);
        $this->assertSame($regensBefore, count($this->runtime->regeneratedPostIds));
        $this->assertCount(1, $GLOBALS['__test_wp_filters']['shutdown'][10] ?? []);

        // Shutdown runs ONE pass and removes the shared class, shared variable, unique classes, and collections.
        $this->flushShutdown();

        $this->assertSame($locksBefore + 1, $this->runtime->lockAcquisitions);
        $this->assertSame($scansBefore + 1, $this->runtime->treeScanCallCount);
        $this->assertSame($selSavesBefore + 1, $this->runtime->saveSelectorsCallCount);
        $this->assertSame($varSavesBefore + 1, $this->runtime->saveVariablesCallCount);
        $this->assertSame([0], array_slice($this->runtime->regeneratedPostIds, $regensBefore));
        $this->assertSame([], $this->runtime->designStore['selectors']);
        $this->assertSame([], $this->runtime->designStore['variables']);
        $this->assertSame([], $this->runtime->designStore['selectorCollections']);
        $this->assertSame([], $this->runtime->designStore['variableCollections']);
        $this->assertSame([], $this->journal->readSelectorRegistry());
        $this->assertSame([], $this->journal->readVariableRegistry());
    }

    public function testQueuedPostStillExistingAtFlushIsSkippedAndKeepsClasses(): void
    {
        $p1 = $this->service->import(
            new DialectPayload('<div class="ohc-doomed ohc-shared">1</div>', ".ohc-doomed { margin: 4px; }\n.ohc-shared { display: flex; }"),
            ImportTarget::createDraft('Deleted Page', 'page')
        );
        $p2 = $this->service->import(
            new DialectPayload('<div class="ohc-aborted ohc-shared">2</div>', ".ohc-aborted { padding: 8px; }\n.ohc-shared { display: flex; }"),
            ImportTarget::createDraft('Aborted Page', 'page')
        );
        $this->assertTrue($p1->success && $p2->success);
        $post1 = (int) $p1->postId;
        $post2 = (int) $p2->postId;

        // First: pure aborted delete of P2 alone -> nothing locked, saved, or removed.
        $locksBefore = $this->runtime->lockAcquisitions;
        $savesBefore = $this->runtime->saveSelectorsCallCount;
        $regensBefore = count($this->runtime->regeneratedPostIds);

        do_action('before_delete_post', $post2);
        $this->flushShutdown();

        $this->assertSame($locksBefore, $this->runtime->lockAcquisitions);
        $this->assertSame($savesBefore, $this->runtime->saveSelectorsCallCount);
        $this->assertSame($regensBefore, count($this->runtime->regeneratedPostIds));
        $this->assertNotNull($this->journal->read($post2));
        $this->assertSame(['ohc-doomed', 'ohc-shared', 'ohc-aborted'], array_column($this->runtime->designStore['selectors'], 'name'));

        // Mixed batch: P1 truly deleted, P2 queued via before_delete_post but still alive at shutdown.
        $this->deletePostWithoutShutdown($post1);
        do_action('before_delete_post', $post2);
        $this->flushShutdown();

        // P1's unique class is removed; P2 keeps both its own class and the shared class (with ownership handed over).
        $this->assertSame(['ohc-shared', 'ohc-aborted'], array_column($this->runtime->designStore['selectors'], 'name'));
        $p2Journal = $this->journal->read($post2);
        $this->assertNotNull($p2Journal);
        $this->assertContains('ohc-shared', array_column($p2Journal['createdSelectors'] ?? [], 'name'));
    }

    public function testBatchDeleteKeepsClassUsedBySurvivingPageAndHandsOverOwnership(): void
    {
        $p1 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-p1">1</div>', ".ohc-shared { display: flex; }\n.ohc-p1 { padding: 4px; }"),
            ImportTarget::createDraft('Creator', 'page')
        );
        $p2 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-p2">2</div>', ".ohc-shared { display: flex; }\n.ohc-p2 { padding: 8px; }"),
            ImportTarget::createDraft('Batch Reuser', 'page')
        );
        $p3 = $this->service->import(
            new DialectPayload('<div class="ohc-shared ohc-p3">3</div>', ".ohc-shared { display: flex; }\n.ohc-p3 { padding: 12px; }"),
            ImportTarget::createDraft('Surviving Reuser', 'page')
        );
        $this->assertTrue($p1->success && $p2->success && $p3->success);
        $post3 = (int) $p3->postId;

        $locksBefore = $this->runtime->lockAcquisitions;
        $savesBefore = $this->runtime->saveSelectorsCallCount;
        $regensBefore = count($this->runtime->regeneratedPostIds);

        // Delete P1 and P2 in one request while P3 survives.
        $this->deletePostWithoutShutdown((int) $p1->postId);
        $this->deletePostWithoutShutdown((int) $p2->postId);
        $this->flushShutdown();

        $this->assertSame($locksBefore + 1, $this->runtime->lockAcquisitions);
        $this->assertSame($savesBefore + 1, $this->runtime->saveSelectorsCallCount);
        $this->assertSame([0], array_slice($this->runtime->regeneratedPostIds, $regensBefore));
        $this->assertSame(['ohc-shared', 'ohc-p3'], array_column($this->runtime->designStore['selectors'], 'name'));

        // Ownership of ohc-shared was handed over to surviving P3's journal.
        $p3Journal = $this->journal->read($post3);
        $this->assertNotNull($p3Journal);
        $this->assertContains('ohc-shared', array_column($p3Journal['createdSelectors'] ?? [], 'name'));

        // Later deleting P3 frees both ohc-shared and ohc-p3 cleanly.
        $this->permanentlyDeletePost($post3);
        $this->assertSame([], $this->runtime->designStore['selectors']);
        $this->assertSame([], $this->journal->readSelectorRegistry());
    }

    public function testBusyLockDuringBatchShutdownLeavesStoreUntouchedAndNeverThrows(): void
    {
        $p1 = $this->service->import(
            new DialectPayload('<div class="ohc-lock-1">1</div>', '.ohc-lock-1 { color: red; }'),
            ImportTarget::createDraft('Locked 1', 'page')
        );
        $p2 = $this->service->import(
            new DialectPayload('<div class="ohc-lock-2">2</div>', '.ohc-lock-2 { color: blue; }'),
            ImportTarget::createDraft('Locked 2', 'page')
        );
        $this->assertTrue($p1->success && $p2->success);

        $storeBefore = $this->runtime->readDesignStore();
        $regBefore = $this->journal->readSelectorRegistry();
        $regensBefore = count($this->runtime->regeneratedPostIds);

        $this->deletePostWithoutShutdown((int) $p1->postId);
        $this->deletePostWithoutShutdown((int) $p2->postId);
        $this->runtime->lockBusy = true;
        $this->flushShutdown();
        $this->runtime->lockBusy = false;

        $this->assertSame($storeBefore, $this->runtime->readDesignStore());
        $this->assertSame($regBefore, $this->journal->readSelectorRegistry());
        $this->assertSame($regensBefore, count($this->runtime->regeneratedPostIds));

        // Manual unused-class scan can still recover both orphaned selectors.
        $scan = $this->service->findUnusedImportedSelectors();
        $this->assertTrue($scan['success']);
        $this->assertSame(['ohc-lock-1', 'ohc-lock-2'], array_column($scan['items'], 'name'));
    }

    public function testNonImportedPostDeleteDoesNotLoadImportServiceOrRegisterShutdown(): void
    {
        $nonImported = $this->runIsolatedDeleteScript(<<<'PHP'
            $optionLookups = [];
            $GLOBALS['__wp_on_get_option'] = static function (string $key) use (&$optionLookups): void {
                $optionLookups[] = $key;
            };

            require $pluginRoot . '/oxygen-html-converter.php';
            do_action('plugins_loaded');
            do_action('init');

            $hooks = $GLOBALS['__test_wp_filters']['before_delete_post'][10] ?? [];
            $callback = $hooks[0]['callback'] ?? null;

            $optionLookups = [];
            do_action('before_delete_post', 404);
            $shutdownRegistered = !empty($GLOBALS['__test_wp_filters']['shutdown']);
            do_action('shutdown');

            echo json_encode([
                'isStaticCallable' => $callback === [\OxyHtmlConverter\Import\ImportJournal::class, 'handleBeforeDeletePost'],
                'shutdownRegistered' => $shutdownRegistered,
                'optionLookups' => $optionLookups,
                'files' => $relativePluginFiles(),
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $this->assertTrue($nonImported['isStaticCallable']);
        $this->assertFalse($nonImported['shutdownRegistered']);
        $this->assertSame([], $nonImported['optionLookups']);
        $this->assertContains('src/Import/ImportJournal.php', $nonImported['files']);
        $this->assertNotContains('src/Import/ImportService.php', $nonImported['files']);
        $this->assertNotContains('src/Import/OxygenRuntime.php', $nonImported['files']);
        $this->assertNotContains('src/Import/DialectSanitizer.php', $nonImported['files']);

        // Also confirm an imported post captures during before_delete_post without loading ImportService,
        // and if the post still exists at shutdown (aborted delete), ImportService still stays unloaded.
        $abortedImported = $this->runIsolatedDeleteScript(<<<'PHP'
            $GLOBALS['__wp_posts'][505] = new WP_Post(['ID' => 505, 'post_type' => 'page', 'post_status' => 'publish']);
            $GLOBALS['__wp_post_meta'][505]['_ohc_import_journal'] = wp_json_encode([
                'version' => 2,
                'status' => 'completed',
                'postId' => 505,
                'importId' => 'iso-505',
                'createdSelectors' => [['id' => 's1', 'name' => 'ohc-iso', 'hash' => 'h1']],
            ]);

            require $pluginRoot . '/oxygen-html-converter.php';
            do_action('plugins_loaded');
            do_action('init');

            do_action('before_delete_post', 505);
            $filesAfterCapture = $relativePluginFiles();
            $shutdownCount = count($GLOBALS['__test_wp_filters']['shutdown'][10] ?? []);

            // Post 505 still exists at shutdown -> skipped without loading ImportService.
            do_action('shutdown');
            $filesAfterAbortedShutdown = $relativePluginFiles();

            echo json_encode([
                'shutdownCount' => $shutdownCount,
                'filesAfterCapture' => $filesAfterCapture,
                'filesAfterAbortedShutdown' => $filesAfterAbortedShutdown,
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $this->assertSame(1, $abortedImported['shutdownCount']);
        $this->assertNotContains('src/Import/ImportService.php', $abortedImported['filesAfterCapture']);
        $this->assertNotContains('src/Import/ImportService.php', $abortedImported['filesAfterAbortedShutdown']);
    }

    public function testQueueFlushesAt200EntryThresholdAndPreservesCrossBatchOwnershipHandover(): void
    {
        $threshold = ImportJournal::DELETE_QUEUE_FLUSH_THRESHOLD;
        $totalPosts = $threshold + 1;

        $sharedSel = [
            'id' => 'sel-cross-batch',
            'name' => 'ohc-cross-batch',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'display: block;']]],
            'children' => [],
        ];
        $sharedHash = ImportJournal::hashValue($sharedSel);
        $this->runtime->designStore['selectors'] = [$sharedSel];
        $this->runtime->designStore['selectorCollections'] = ['Imported HTML'];

        $regEntries = [
            'ohc-cross-batch' => ['id' => 'sel-cross-batch', 'hash' => $sharedHash, 'cssHash' => ''],
        ];
        $postIds = [];

        for ($i = 1; $i <= $totalPosts; $i++) {
            $pid = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Bulk ' . $i]);
            $postIds[] = $pid;

            $selName = 'ohc-bulk-' . $i;
            $selId = 'sel-bulk-' . $i;
            $sel = [
                'id' => $selId,
                'name' => $selName,
                'type' => 'class',
                'collection' => 'Imported HTML',
                'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'padding: ' . $i . 'px;']]],
                'children' => [],
            ];
            $selHash = ImportJournal::hashValue($sel);
            $this->runtime->designStore['selectors'][] = $sel;
            $regEntries[$selName] = ['id' => $selId, 'hash' => $selHash, 'cssHash' => ''];

            $created = [['id' => $selId, 'name' => $selName, 'hash' => $selHash]];
            $used = [['id' => $selId, 'name' => $selName]];
            $treeClasses = [$selName];
            if ($i === 1) {
                $created[] = ['id' => 'sel-cross-batch', 'name' => 'ohc-cross-batch', 'hash' => $sharedHash];
                $used[] = ['id' => 'sel-cross-batch', 'name' => 'ohc-cross-batch'];
                $treeClasses[] = 'ohc-cross-batch';
            } elseif ($i === $totalPosts) {
                // Post #201 reuses the class created by post #1 across the 200-entry flush boundary.
                $used[] = ['id' => 'sel-cross-batch', 'name' => 'ohc-cross-batch'];
                $treeClasses[] = 'ohc-cross-batch';
            }

            $this->runtime->trees[$pid] = [
                'root' => [
                    'id' => 1,
                    'data' => ['type' => 'root', 'properties' => []],
                    'children' => [[
                        'id' => 2,
                        'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => $treeClasses]]],
                        'children' => [],
                    ]],
                ],
                '_nextNodeId' => 3,
            ];
            $this->journal->saveCompleted($pid, [
                'importId' => 'bulk-' . $i,
                'createdSelectors' => $created,
                'usedSelectors' => $used,
                'createdSelectorCollections' => ['Imported HTML'],
            ]);
        }
        $this->journal->recordSelectorsInRegistry($regEntries);

        $locksBefore = $this->runtime->lockAcquisitions;

        // First 200 deletes stay queued without flushing yet.
        for ($i = 0; $i < $threshold; $i++) {
            $this->deletePostWithoutShutdown($postIds[$i]);
        }
        $this->assertSame($locksBefore, $this->runtime->lockAcquisitions);

        // The 201st delete flushes the first 200 entries before queueing #201 (handing ohc-cross-batch to #201).
        $this->deletePostWithoutShutdown($postIds[$threshold]);
        $this->assertSame($locksBefore + 1, $this->runtime->lockAcquisitions);
        $this->assertSame(
            ['ohc-cross-batch', 'ohc-bulk-' . $totalPosts],
            array_column($this->runtime->designStore['selectors'], 'name')
        );

        // Final shutdown flushes #201, removing both its own selector and the adopted cross-batch selector.
        $this->flushShutdown();
        $this->assertSame($locksBefore + 2, $this->runtime->lockAcquisitions);
        $this->assertSame([], $this->runtime->designStore['selectors']);
        $this->assertSame([], $this->runtime->designStore['selectorCollections']);
        $this->assertSame([], $this->journal->readSelectorRegistry());
    }

    private function deletePostWithoutShutdown(int $postId): void
    {
        do_action('before_delete_post', $postId);
        wp_delete_post($postId, true);
        unset($this->runtime->trees[$postId]);
    }

    private function flushShutdown(): void
    {
        ob_start();
        do_action('shutdown');
        $output = (string) ob_get_clean();
        $this->assertSame('', $output, 'Shutdown delete-GC callback must never emit output.');
    }

    private function permanentlyDeletePost(int $postId): void
    {
        $this->deletePostWithoutShutdown($postId);
        $this->flushShutdown();
    }

    /**
     * Run a PHP snippet in a clean subprocess without Composer's autoloader so
     * `get_included_files()` reflects exact production plugin autoloading.
     *
     * @return array<string, mixed>
     */
    private function runIsolatedDeleteScript(string $body): array
    {
        $pluginRoot = dirname(__DIR__, 3);
        $exportedRoot = var_export($pluginRoot, true);

        $script = <<<PHP
<?php
declare(strict_types=1);

\$pluginRoot = {$exportedRoot};

define('ABSPATH', '/tmp/wp-stub/');

class WP_Post {
    public int \$ID = 0;
    public string \$post_type = 'page';
    public string \$post_status = 'publish';
    public function __construct(array \$data = []) {
        foreach (\$data as \$k => \$v) {
            if (property_exists(\$this, \$k)) {
                \$this->{\$k} = \$v;
            }
        }
    }
}

\$GLOBALS['__test_wp_filters'] = [];
\$GLOBALS['__wp_is_admin'] = true;
\$GLOBALS['__wp_posts'] = [];
\$GLOBALS['__wp_post_meta'] = [];
\$GLOBALS['__wp_options'] = [];
\$GLOBALS['__wp_options_autoload'] = [];
\$GLOBALS['__wp_on_get_option'] = null;

function plugin_dir_path(string \$file): string { return rtrim(dirname(\$file), '/') . '/'; }
function plugin_dir_url(string \$file): string { return 'http://example.test/wp-content/plugins/oxygen-html-converter/'; }
function plugin_basename(string \$file): string { return 'oxygen-html-converter/oxygen-html-converter.php'; }
function load_plugin_textdomain(string \$domain, \$deprecated = false, string \$path = ''): bool { return true; }
function add_filter(string \$tag, mixed \$cb, int \$priority = 10, int \$accepted_args = 1): bool {
    \$GLOBALS['__test_wp_filters'][\$tag][\$priority][] = ['callback' => \$cb, 'accepted_args' => \$accepted_args];
    return true;
}
function add_action(string \$tag, mixed \$cb, int \$priority = 10, int \$accepted_args = 1): bool {
    return add_filter(\$tag, \$cb, \$priority, \$accepted_args);
}
function has_action(string \$tag, mixed \$cb = false): bool|int {
    if (empty(\$GLOBALS['__test_wp_filters'][\$tag])) { return false; }
    if (\$cb === false) { return true; }
    foreach (\$GLOBALS['__test_wp_filters'][\$tag] as \$p => \$items) {
        foreach (\$items as \$item) { if (\$item['callback'] === \$cb) { return (int) \$p; } }
    }
    return false;
}
function do_action(string \$tag, mixed ...\$args): void {
    if (empty(\$GLOBALS['__test_wp_filters'][\$tag])) { return; }
    ksort(\$GLOBALS['__test_wp_filters'][\$tag]);
    foreach (\$GLOBALS['__test_wp_filters'][\$tag] as \$callbacks) {
        foreach (\$callbacks as \$item) {
            \$params = array_slice(\$args, 0, max(0, (int) \$item['accepted_args']));
            (\$item['callback'])(...\$params);
        }
    }
}
function is_admin(): bool { return !empty(\$GLOBALS['__wp_is_admin']); }
function get_post(mixed \$post = null): ?WP_Post {
    if (\$post instanceof WP_Post) { return \$post; }
    \$id = (int) \$post;
    return (\$id > 0 && (\$GLOBALS['__wp_posts'][\$id] ?? null) instanceof WP_Post) ? \$GLOBALS['__wp_posts'][\$id] : null;
}
function wp_load_alloptions(): array { return []; }
function get_option(string \$key, mixed \$default = false): mixed {
    if (is_callable(\$GLOBALS['__wp_on_get_option'])) { (\$GLOBALS['__wp_on_get_option'])(\$key); }
    return \$GLOBALS['__wp_options'][\$key] ?? \$default;
}
function delete_option(string \$key): bool { unset(\$GLOBALS['__wp_options'][\$key]); return true; }
function get_post_meta(int \$postId, string \$key = '', bool \$single = false): mixed {
    \$meta = \$GLOBALS['__wp_post_meta'][\$postId] ?? [];
    if (\$key === '') { return \$meta; }
    if (!array_key_exists(\$key, \$meta)) { return \$single ? '' : []; }
    return \$single ? \$meta[\$key] : [\$meta[\$key]];
}
function delete_post_meta(int \$postId, string \$key): bool { unset(\$GLOBALS['__wp_post_meta'][\$postId][\$key]); return true; }
function wp_json_encode(mixed \$value, int \$flags = 0, int \$depth = 512): string|false { return json_encode(\$value, \$flags, \$depth); }

\$relativePluginFiles = static function () use (\$pluginRoot): array {
    \$prefix = rtrim(str_replace('\\\\', '/', \$pluginRoot), '/') . '/';
    \$out = [];
    foreach (get_included_files() as \$file) {
        \$norm = str_replace('\\\\', '/', \$file);
        if (str_starts_with(\$norm, \$prefix)) {
            \$out[] = substr(\$norm, strlen(\$prefix));
        }
    }
    return \$out;
};

{$body}
PHP;

        $descriptors = [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']];
        $proc = proc_open([PHP_BINARY], $descriptors, $pipes, $pluginRoot);
        $this->assertIsResource($proc, 'Failed to spawn isolated PHP process.');

        fwrite($pipes[0], $script);
        fclose($pipes[0]);
        $stdout = (string) stream_get_contents($pipes[1]);
        fclose($pipes[1]);
        $stderr = (string) stream_get_contents($pipes[2]);
        fclose($pipes[2]);
        $exitCode = proc_close($proc);

        $this->assertSame(0, $exitCode, 'Isolated PHP process failed: ' . $stderr . "\nSTDOUT: " . $stdout);
        $decoded = json_decode($stdout, true);
        $this->assertIsArray($decoded, 'Invalid JSON from isolated PHP process: ' . $stdout . "\nSTDERR: " . $stderr);
        return $decoded;
    }

    /**
     * @return array<string, mixed>
     */
    private function makeHumanSelector(string $id, string $name): array
    {
        return [
            'id' => $id,
            'name' => $name,
            'type' => 'class',
            'collection' => 'Site',
            'properties' => ['breakpoint_base' => ['custom_css' => ['custom_css' => 'display: block;']]],
            'children' => [],
        ];
    }

    private function configureRealisticImporter(FakeOxygenRuntime $rt): void
    {
        $rt->htmlToPageHandler = function (int $postId, string $html, array $args, FakeOxygenRuntime $rt): array {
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

            $classRules = [];
            if (preg_match_all('/(?:^|\n)\s*\.([A-Za-z0-9_-]+)\s*\{([^}]*)\}/', $styleCss, $rm, PREG_SET_ORDER)) {
                foreach ($rm as $r) {
                    $classRules[$r[1]] = trim($r[2]);
                }
            }

            $created = 0;
            foreach ($classNames as $cn) {
                if (!isset($byName[$cn])) {
                    $id = 'sel-' . (++$this->selSeq) . '-' . $cn;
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
                    $created++;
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
    }
}
