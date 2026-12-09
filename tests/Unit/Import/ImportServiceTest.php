<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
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
        $GLOBALS['__wp_next_post_id'] = 10;
        $GLOBALS['__wp_post_type_objects'] = [];

        $this->runtime = new FakeOxygenRuntime();
        $this->journal = new ImportJournal();
        $this->service = new ImportService($this->runtime, new DialectSanitizer(), $this->journal);
    }

    public function testHappyPathCreatesDraftSanitizesAndImportsViaFirstPartyRuntime(): void
    {
        $this->runtime->nextWarnings = ['Converted <button> to a TextLink without a href'];
        $this->runtime->nextCreatedSelectors = 3;
        $this->runtime->nextCreatedVariables = 1;

        $payload = new DialectPayload(
            html: '<div class="ohc-root"><script>evil()</script><h1 class="ohc-title">Hello</h1></div>',
            css: '.ohc-root { display: flex; } .ohc-title { font-size: 32px; }',
            leftoverCss: '',
            report: ['classes' => 2],
        );

        $result = $this->service->import($payload, ImportTarget::createDraft('Landing Hero', 'page'));

        $this->assertTrue($result->success);
        $this->assertSame(10, $result->postId);
        $this->assertSame('http://example.test/?oxygen=builder&id=10', $result->editUrl);
        $this->assertSame('http://example.test/?page_id=10', $result->viewUrl);
        $this->assertSame([100], $result->insertedElementIds);
        $this->assertNull($result->cssCodeElementId);
        $this->assertSame(3, $result->counts['createdSelectors']);
        $this->assertSame(1, $result->counts['createdVariables']);
        $this->assertSame(0, $result->counts['hasCssCodeElement']);
        $this->assertSame(['Converted <button> to a TextLink without a href'], $result->vendorWarnings);
        $this->assertNotEmpty($result->sanitizerFindings);
        $this->assertGreaterThanOrEqual(0.0, $result->durationMs);

        // Draft created with expected fields.
        $this->assertArrayHasKey(10, $GLOBALS['__wp_posts']);
        $this->assertSame('draft', $GLOBALS['__wp_posts'][10]->post_status);
        $this->assertSame('Landing Hero', $GLOBALS['__wp_posts'][10]->post_title);

        // Runtime called with sanitized <style>...</style>{html} and default collection.
        $this->assertCount(1, $this->runtime->htmlToPageCalls);
        $call = $this->runtime->htmlToPageCalls[0];
        $this->assertSame(10, $call['postId']);
        $this->assertSame(ImportService::DEFAULT_COLLECTION, $call['args']['collection']);
        $this->assertStringContainsString('<style>', $call['html']);
        $this->assertStringContainsString('.ohc-root { display: flex; }', $call['html']);
        $this->assertStringNotContainsString('<script>', $call['html']);

        // Journal recorded inserted element IDs.
        $this->assertSame([100], $this->journal->previousInsertedElementIds(10));
    }

    public function testReplaceOnReimportRemovesOnlyPreviouslyInsertedElementsAndPreservesUserElements(): void
    {
        $postId = (int) wp_insert_post([
            'post_type' => 'page',
            'post_status' => 'publish',
            'post_title' => 'Existing Page',
        ]);

        // Existing page already has two user-authored sections (IDs 10 and 20).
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

        // First import inserted at position 1 (between Header and Footer).
        $first = $this->service->import(
            new DialectPayload('<div class="ohc-v1"><p>Version 1</p></div>', '.ohc-v1 { color: red; }', '@media print { .ohc-v1 { color: black; } }'),
            ImportTarget::existingPost($postId),
            ['position' => 1]
        );
        $this->assertTrue($first->success);
        $this->assertSame([100], $first->insertedElementIds);
        $this->assertNotNull($first->cssCodeElementId);

        $rootChildIdsAfterFirst = array_column($this->runtime->trees[$postId]['root']['children'], 'id');
        $this->assertSame([10, 100, 20], $rootChildIdsAfterFirst);

        // Second import must replace ONLY ID 100 (and its CssCode child) without touching IDs 10 and 20.
        $second = $this->service->import(
            new DialectPayload('<div class="ohc-v2"><p>Version 2</p></div>', '.ohc-v2 { color: blue; }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($second->success);
        $this->assertSame(1, $second->counts['removedPreviousElements']);

        $rootChildrenAfterSecond = $this->runtime->trees[$postId]['root']['children'];
        $rootChildIdsAfterSecond = array_column($rootChildrenAfterSecond, 'id');

        // User header (10) and user footer (20) are untouched; old import (100) is gone; new import sits in index 1!
        $this->assertCount(3, $rootChildIdsAfterSecond);
        $this->assertSame(10, $rootChildIdsAfterSecond[0]);
        $this->assertNotSame(100, $rootChildIdsAfterSecond[1]);
        $this->assertSame(20, $rootChildIdsAfterSecond[2]);
        $this->assertNotContains(100, $rootChildIdsAfterSecond);
    }

    public function testLeftoverCssAppendsCssCodeAsLastChildOfInsertedContainerRoot(): void
    {
        $payload = new DialectPayload(
            html: '<div class="ohc-root"><p>Body</p></div>',
            css: '.ohc-root { display: block; } h1 { font-size: 2rem; }',
            leftoverCss: '@import url("https://fonts.googleapis.com/css2?family=Inter");',
        );

        $result = $this->service->import($payload, ImportTarget::createDraft('With Leftover'));

        $this->assertTrue($result->success);
        $this->assertNotNull($result->postId);
        $this->assertNotNull($result->cssCodeElementId);
        $this->assertSame(1, $result->counts['hasCssCodeElement']);
        $this->assertGreaterThan(0, $result->counts['leftoverCssBytes']);

        $tree = $this->runtime->readTree($result->postId);
        $this->assertNotNull($tree);

        // Inserted container root is child 0 of page root; CssCode is its LAST child.
        $insertedRoot = $tree['root']['children'][0];
        $this->assertSame($result->insertedElementIds[0], $insertedRoot['id']);

        $lastChild = end($insertedRoot['children']);
        $this->assertIsArray($lastChild);
        $this->assertSame($result->cssCodeElementId, $lastChild['id']);
        $this->assertSame('OxygenElements\\CssCode', $lastChild['data']['type']);
        $this->assertSame([], $lastChild['children']);

        $cssCodeText = $lastChild['data']['properties']['content']['content']['css_code'] ?? '';
        $this->assertStringContainsString('@import url("https://fonts.googleapis.com/css2?family=Inter");', $cssCodeText);
        // Non-dialect `h1` rule moved from dialect CSS into leftover CssCode too.
        $this->assertStringContainsString('h1 { font-size: 2rem; }', $cssCodeText);
        $this->assertSame($lastChild['id'] + 1, $tree['_nextNodeId']);
    }

    public function testLeftoverCssFallsBackToPageRootWhenMultipleRootsAreInserted(): void
    {
        $this->runtime->insertMultipleRoots = true;

        $payload = new DialectPayload(
            html: '<div class="ohc-a">A</div><p class="ohc-b">B</p>',
            css: '.ohc-a { display: block; }',
            leftoverCss: '@media (prefers-reduced-motion: reduce) { .ohc-a { animation: none; } }',
        );

        $result = $this->service->import($payload, ImportTarget::createDraft('Multi Root'));

        $this->assertTrue($result->success);
        $this->assertNotNull($result->postId);
        $this->assertNotNull($result->cssCodeElementId);
        $this->assertContains($result->cssCodeElementId, $result->insertedElementIds);

        $tree = $this->runtime->readTree($result->postId);
        $this->assertNotNull($tree);

        $lastRootChild = end($tree['root']['children']);
        $this->assertIsArray($lastRootChild);
        $this->assertSame('OxygenElements\\CssCode', $lastRootChild['data']['type']);
        $this->assertSame($result->cssCodeElementId, $lastRootChild['id']);
    }

    public function testFailureAfterSnapshotRollsBackDesignStoreAndDeletesCreatedDraft(): void
    {
        $originalStore = [
            'selectors' => [[
                'id' => 'existing-1',
                'name' => 'site-btn',
                'type' => 'class',
                'collection' => 'Default',
                'properties' => null,
                'children' => [],
            ]],
            'selectorCollections' => ['Default'],
            'variables' => [[
                'id' => 'var-1',
                'cssVariableName' => 'brand',
                'label' => 'Brand',
                'type' => 'color',
                'collection' => 'Default',
                'value' => '#112233',
            ]],
            'variableCollections' => ['Default'],
        ];
        $this->runtime->designStore = $originalStore;

        // Simulate partial mutation of design store before failing with WP_Error.
        $this->runtime->htmlToPageHandler = static function (int $postId, string $html, array $args, FakeOxygenRuntime $rt): WP_Error {
            unset($postId, $html, $args);
            $rt->designStore['selectors'][] = ['id' => 'polluted', 'name' => 'ohc-leaked'];
            return new WP_Error('Simulated Oxygen importer failure.');
        };

        $result = $this->service->import(
            new DialectPayload('<div class="ohc-a">Hello</div>', '.ohc-a { color: red; }'),
            ImportTarget::createDraft('Doomed Draft')
        );

        $this->assertFalse($result->success);
        $this->assertTrue($result->rolledBack);
        $this->assertSame('importer_failed', $result->errorCode);
        $this->assertStringContainsString('Simulated Oxygen importer failure.', (string) $result->error);
        $this->assertNull($result->postId);

        // Created draft must be deleted.
        $this->assertSame([], $GLOBALS['__wp_posts']);

        // Design store must be completely restored to pre-import snapshot.
        $this->assertSame($originalStore, $this->runtime->designStore);

        // Global CSS cache regenerated after restore.
        $this->assertContains(0, $this->runtime->regeneratedPostIds);
    }

    public function testFailureDuringCssCodeSaveRollsBackExistingPostTreeAndDesignStore(): void
    {
        $postId = (int) wp_insert_post([
            'post_type' => 'page',
            'post_status' => 'publish',
            'post_title' => 'Live Page',
        ]);

        $originalTree = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [[
                    'id' => 50,
                    'data' => ['type' => 'OxygenElements\\Text', 'properties' => ['content' => ['content' => ['text' => 'Original']]]],
                    'children' => [],
                ]],
            ],
            '_nextNodeId' => 51,
            'status' => 'exported',
        ];
        $this->runtime->trees[$postId] = $originalTree;
        $this->runtime->designStore = [
            'selectors' => [['id' => 'orig', 'name' => 'orig-cls']],
            'selectorCollections' => ['Default'],
            'variables' => [],
            'variableCollections' => [],
        ];

        // Fail ONLY on the first saveTree call (attaching CssCode); allow rollback saveTree to succeed!
        $this->runtime->onSaveTree = static function (array $tree, int $pid, int $callNumber): void {
            unset($tree, $pid);
            if ($callNumber === 1) {
                throw new RuntimeException('Disk full writing CssCode node.');
            }
        };

        $result = $this->service->import(
            new DialectPayload('<div class="ohc-a">New</div>', '.ohc-a { color: red; }', '@media print { .ohc-a { color: black; } }'),
            ImportTarget::existingPost($postId)
        );

        $this->assertFalse($result->success);
        $this->assertTrue($result->rolledBack);
        $this->assertSame($postId, $result->postId);
        $this->assertStringContainsString('Disk full writing CssCode node.', (string) $result->error);

        // Existing post tree and design store fully restored.
        $this->assertSame($originalTree, $this->runtime->trees[$postId]);
        $this->assertSame([['id' => 'orig', 'name' => 'orig-cls']], $this->runtime->designStore['selectors']);
        $this->assertContains($postId, $this->runtime->regeneratedPostIds);
        $this->assertNull($this->journal->read($postId));
    }

    public function testUnsupportedRuntimeFailsBeforeCreatingDraftOrTouchingStore(): void
    {
        $this->runtime->supported = false;
        $this->runtime->unsupportedReason = 'Oxygen\'s "Agents & MCP" access is disabled.';

        $result = $this->service->import(
            new DialectPayload('<div class="ohc-a">Hello</div>'),
            ImportTarget::createDraft('Should Not Exist')
        );

        $this->assertFalse($result->success);
        $this->assertSame('runtime_unsupported', $result->errorCode);
        $this->assertSame('Oxygen\'s "Agents & MCP" access is disabled.', $result->error);
        $this->assertSame([], $GLOBALS['__wp_posts']);
        $this->assertSame([], $this->runtime->htmlToPageCalls);
    }

    public function testCapabilityDenialBlocksImportAndHonorsCapabilityFilter(): void
    {
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'manage_options';

        $deniedDefault = $this->service->import(
            new DialectPayload('<div>Hi</div>'),
            ImportTarget::createDraft('Denied')
        );
        $this->assertFalse($deniedDefault->success);
        $this->assertSame('capability_denied', $deniedDefault->errorCode);
        $this->assertSame([], $GLOBALS['__wp_posts']);

        // Lower required capability via filter: now succeeds when user has custom cap + edit_pages + edit_post.
        add_filter('oxy_html_converter_required_capability', static fn (): string => 'oxy_custom_import');
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => in_array($cap, ['oxy_custom_import', 'edit_pages', 'edit_post'], true);

        $allowed = $this->service->import(
            new DialectPayload('<div>Hi</div>'),
            ImportTarget::createDraft('Allowed')
        );
        $this->assertTrue($allowed->success);

        // Existing post denied when edit_post fails even if manage_options passes.
        remove_all_filters();
        $postId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Locked']);
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'edit_post';

        $deniedPost = $this->service->import(
            new DialectPayload('<div>Hi</div>'),
            ImportTarget::existingPost($postId)
        );
        $this->assertFalse($deniedPost->success);
        $this->assertSame('capability_denied', $deniedPost->errorCode);
    }

    public function testEmptySanitizedHtmlFailsWithoutCreatingDraft(): void
    {
        $result = $this->service->import(
            new DialectPayload('<script>alert(1)</script><style>body{}</style>'),
            ImportTarget::createDraft('Empty After Sanitize')
        );

        $this->assertFalse($result->success);
        $this->assertSame('empty_html', $result->errorCode);
        $this->assertSame([], $GLOBALS['__wp_posts']);
        $this->assertNotEmpty($result->sanitizerFindings);
    }

    public function testUndoRestoresPreviousTreeDesignStoreAndConsumesJournal(): void
    {
        $postId = (int) wp_insert_post([
            'post_type' => 'page',
            'post_status' => 'publish',
            'post_title' => 'Undo Target',
        ]);

        $beforeTree = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [[
                    'id' => 7,
                    'data' => ['type' => 'OxygenElements\\Text', 'properties' => ['content' => ['content' => ['text' => 'Before']]]],
                    'children' => [],
                ]],
            ],
            '_nextNodeId' => 8,
            'status' => 'exported',
        ];
        $beforeStore = [
            'selectors' => [['id' => 'before-sel', 'name' => 'before']],
            'selectorCollections' => ['Default'],
            'variables' => [],
            'variableCollections' => [],
        ];

        $this->runtime->trees[$postId] = $beforeTree;
        $this->runtime->designStore = $beforeStore;

        $importResult = $this->service->import(
            new DialectPayload('<div class="ohc-new">New</div>', '.ohc-new { color: green; }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($importResult->success);
        $this->assertNotSame($beforeTree, $this->runtime->trees[$postId]);
        $this->assertNotSame($beforeStore, $this->runtime->designStore);

        $undoResult = $this->service->undo($postId);
        $this->assertTrue($undoResult->success);
        $this->assertSame($postId, $undoResult->postId);
        $this->assertSame(1, $undoResult->counts['restoredFromSnapshot']);
        $this->assertSame($beforeTree, $this->runtime->trees[$postId]);
        $this->assertSame($beforeStore, $this->runtime->designStore);
        $this->assertContains($postId, $this->runtime->regeneratedPostIds);

        // One-level journal is consumed: second undo returns journal_empty.
        $secondUndo = $this->service->undo($postId);
        $this->assertFalse($secondUndo->success);
        $this->assertSame('journal_empty', $secondUndo->errorCode);
    }

    public function testUndoDeletesTreeWhenPostOriginallyHadNoOxygenData(): void
    {
        $postId = (int) wp_insert_post([
            'post_type' => 'page',
            'post_status' => 'draft',
            'post_title' => 'Plain WP Page',
        ]);

        // No pre-existing Oxygen tree for this post.
        $this->assertNull($this->runtime->readTree($postId));

        $importResult = $this->service->import(
            new DialectPayload('<div class="ohc-first">First</div>', '.ohc-first { padding: 8px; }'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($importResult->success);
        $this->assertNotNull($this->runtime->readTree($postId));

        $undoResult = $this->service->undo($postId);
        $this->assertTrue($undoResult->success);
        $this->assertNull($this->runtime->readTree($postId));
        $this->assertContains($postId, $this->runtime->deletedTreePostIds);
    }

    public function testUndoAbortsSafelyWhenOffloadedDesignStoreSnapshotIsMissing(): void
    {
        $journal = new ImportJournal(inlineSnapshotCapBytes: 32);
        $service = new ImportService($this->runtime, new DialectSanitizer(), $journal);

        $postId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Offloaded']);
        $this->runtime->designStore = [
            'selectors' => [['id' => 'big', 'name' => str_repeat('a', 128)]],
            'selectorCollections' => ['Default'],
            'variables' => [],
            'variableCollections' => [],
        ];

        $importResult = $service->import(
            new DialectPayload('<div class="ohc-x">Hi</div>'),
            ImportTarget::existingPost($postId)
        );
        $this->assertTrue($importResult->success);

        // Simulate missing offloaded option.
        unset($GLOBALS['__wp_options'][ImportJournal::snapshotOptionKey($postId)]);

        $undoResult = $service->undo($postId);
        $this->assertFalse($undoResult->success);
        $this->assertSame('snapshot_missing', $undoResult->errorCode);
        // Live site design store was NOT wiped.
        $this->assertNotEmpty($this->runtime->designStore['selectors']);
    }

    public function testFailureByExceptionFromHtmlToPageRollsBackAndDeletesDraft(): void
    {
        $originalStore = [
            'selectors' => [['id' => 'keep-1', 'name' => 'keep']],
            'selectorCollections' => ['Default'],
            'variables' => [],
            'variableCollections' => [],
        ];
        $this->runtime->designStore = $originalStore;
        $this->runtime->htmlToPageHandler = static function (int $postId, string $html, array $args, FakeOxygenRuntime $rt): array {
            unset($postId, $html, $args);
            $rt->designStore['selectors'][] = ['id' => 'leaked', 'name' => 'leaked'];
            throw new RuntimeException('Unexpected importer crash.');
        };

        $result = $this->service->import(
            new DialectPayload('<div class="ohc-a">Crash</div>', '.ohc-a { color: red; }'),
            ImportTarget::createDraft('Crash Draft')
        );

        $this->assertFalse($result->success);
        $this->assertTrue($result->rolledBack);
        $this->assertStringContainsString('Unexpected importer crash.', (string) $result->error);
        $this->assertSame([], $GLOBALS['__wp_posts']);
        $this->assertSame($originalStore, $this->runtime->designStore);
    }

    public function testExistingMissingPostFailsWithPostNotFound(): void
    {
        $result = $this->service->import(
            new DialectPayload('<div class="ohc-a">Hi</div>'),
            ImportTarget::existingPost(9999)
        );

        $this->assertFalse($result->success);
        $this->assertSame('post_not_found', $result->errorCode);
        $this->assertSame([], $this->runtime->htmlToPageCalls);
    }

    public function testLeftoverCssFallsBackToPageRootWhenSingleInsertedRootIsNonContainer(): void
    {
        $this->runtime->insertedRootType = 'OxygenElements\\Text';

        $result = $this->service->import(
            new DialectPayload('<p class="ohc-p">Solo text</p>', '.ohc-p { color: red; }', '@media print { .ohc-p { color: black; } }'),
            ImportTarget::createDraft('Solo Text'),
            ['collection' => 'Landing Pages']
        );

        $this->assertTrue($result->success);
        $this->assertSame('Landing Pages', $this->runtime->htmlToPageCalls[0]['args']['collection']);
        $this->assertNotNull($result->postId);
        $this->assertNotNull($result->cssCodeElementId);
        $this->assertContains($result->cssCodeElementId, $result->insertedElementIds);

        $tree = $this->runtime->readTree($result->postId);
        $this->assertNotNull($tree);
        $this->assertCount(2, $tree['root']['children']);
        $this->assertSame('OxygenElements\\Text', $tree['root']['children'][0]['data']['type']);
        $this->assertSame('OxygenElements\\CssCode', $tree['root']['children'][1]['data']['type']);

        $serialized = $result->toArray();
        $this->assertTrue($serialized['success']);
        $this->assertSame($result->postId, $serialized['postId']);
        $this->assertSame($result->cssCodeElementId, $serialized['cssCodeElementId']);
    }

    public function testUndoChecksCapabilities(): void
    {
        $postId = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Undo Cap']);
        $GLOBALS['__wp_current_user_can'] = false;

        $result = $this->service->undo($postId);

        $this->assertFalse($result->success);
        $this->assertSame('capability_denied', $result->errorCode);
    }

    public function testImportTargetRejectsInvalidPostIdAndPostType(): void
    {
        try {
            ImportTarget::existingPost(0);
            $this->fail('Expected InvalidArgumentException for non-positive post ID.');
        } catch (\InvalidArgumentException $e) {
            $this->assertStringContainsString('positive integer', $e->getMessage());
        }

        try {
            ImportTarget::createDraft('Title', '!!!');
            $this->fail('Expected InvalidArgumentException for invalid post type.');
        } catch (\InvalidArgumentException $e) {
            $this->assertStringContainsString('post type', $e->getMessage());
        }
    }
}
