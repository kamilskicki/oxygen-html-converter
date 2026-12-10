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

    private function permanentlyDeletePost(int $postId): void
    {
        do_action('before_delete_post', $postId);
        wp_delete_post($postId, true);
        unset($this->runtime->trees[$postId]);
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
