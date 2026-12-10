<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Ajax;

use OxyHtmlConverter\Ajax\ImportController;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Tests\Unit\Import\FakeOxygenRuntime;
use PHPUnit\Framework\TestCase;
use RuntimeException;

require_once dirname(__DIR__) . '/Import/stubs.php';

final class ImportControllerTest extends TestCase
{
    private FakeOxygenRuntime $runtime;
    private ImportJournal $journal;
    private ImportService $service;
    private ImportController $controller;

    protected function setUp(): void
    {
        parent::setUp();

        remove_all_filters();
        $_POST = [];
        $_REQUEST = [];
        $GLOBALS['__wp_send_json_last'] = null;
        $GLOBALS['__wp_check_ajax_referer'] = true;
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_transients'] = [];
        $GLOBALS['__wp_current_user_id'] = 1;
        $GLOBALS['__wp_next_post_id'] = 50;
        $GLOBALS['__wp_post_types'] = [
            'page',
            'post',
            'oxygen_template',
            'oxygen_header',
            'oxygen_footer',
            'oxygen_block',
            'oxygen_part',
            'breakdance_popup',
        ];

        $this->runtime = new FakeOxygenRuntime();
        $this->journal = new ImportJournal();
        $this->service = new ImportService($this->runtime, new DialectSanitizer(), $this->journal);
        $this->controller = new ImportController($this->runtime, $this->service, $this->journal);
    }

    protected function tearDown(): void
    {
        $_POST = [];
        $_REQUEST = [];
        remove_all_filters();
        parent::tearDown();
    }

    public function testRegistersExpectedAjaxActions(): void
    {
        $this->controller->register();

        $this->assertArrayHasKey('wp_ajax_oxy_html_import_compiled', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_undo_import', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_search_targets', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_site_info', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_unused_selectors_preview', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_unused_selectors_remove', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_unused_selectors_restore', $GLOBALS['__test_wp_filters']);
    }

    public function testRejectsInvalidNonceAndInsufficientCapabilityWith403(): void
    {
        $GLOBALS['__wp_check_ajax_referer'] = false;
        $this->controller->handleSiteInfo();

        $res = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($res['success']);
        $this->assertSame(403, $res['status_code']);
        $this->assertSame('invalid_nonce', $res['data']['errorCode']);

        $GLOBALS['__wp_check_ajax_referer'] = true;
        add_filter('oxy_html_converter_required_capability', static fn (): string => 'edit_pages');
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'edit_pages';

        $this->controller->handleSiteInfo();
        $res = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($res['success']);
        $this->assertSame(403, $res['status_code']);
        $this->assertSame('capability_denied', $res['data']['errorCode']);
    }

    public function testSiteInfoReturnsRuntimeMetadata(): void
    {
        $this->runtime->supported = true;
        $this->runtime->version = '6.2.3';
        $this->runtime->breakpoints = [1119, 1023, 767, 479];
        $this->runtime->prefix = 'site-';
        $this->runtime->hostReset = 'modern';

        $this->controller->handleSiteInfo();
        $res = $GLOBALS['__wp_send_json_last'];

        $this->assertTrue($res['success']);
        $this->assertSame([
            'supported' => true,
            'reason' => null,
            'oxygenVersion' => '6.2.3',
            'breakpoints' => [1119, 1023, 767, 479],
            'cssPrefix' => 'site-',
            'hostReset' => 'modern',
            'hostResetUrl' => 'http://example.test/wp-content/plugins/oxygen/plugin/themeless/modern-normalize.min.css?ver=6.2.3',
        ], $res['data']);
    }

    public function testSearchTargetsFiltersByTitleCapabilityAndReportsPreviousImport(): void
    {
        $p1 = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Landing Hero']);
        $p2 = (int) wp_insert_post(['post_type' => 'oxygen_template', 'post_status' => 'draft', 'post_title' => 'Landing Template']);
        $p3 = (int) wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'About Us']);

        $this->journal->saveCompleted($p1, ['importId' => 'abc123def456']);

        // Deny edit_post on $p2.
        $GLOBALS['__wp_current_user_can'] = static function (string $cap, mixed ...$args) use ($p2): bool {
            if ($cap === 'edit_post' && ($args[0] ?? 0) === $p2) {
                return false;
            }
            return true;
        };

        $_REQUEST['q'] = 'Landing';
        $this->controller->handleSearchTargets();
        $res = $GLOBALS['__wp_send_json_last'];

        $this->assertTrue($res['success']);
        $this->assertCount(1, $res['data']['items']);
        $this->assertSame($p1, $res['data']['items'][0]['id']);
        $this->assertSame('Landing Hero', $res['data']['items'][0]['title']);
        $this->assertSame('page', $res['data']['items'][0]['type']);
        $this->assertSame('publish', $res['data']['items'][0]['status']);
        $this->assertTrue($res['data']['items'][0]['hasPreviousImport']);
        $this->assertNotSame($p3, $res['data']['items'][0]['id']);
    }

    public function testImportCompiledAndUndoFlow(): void
    {
        $_POST['data'] = (string) wp_json_encode([
            'payload' => [
                'html' => '<div class="ohc-hero"><h1>Hello</h1></div>',
                'css' => '.ohc-hero { display: flex; }',
                'leftoverCss' => '',
                'report' => ['input' => ['elements' => 2]],
            ],
            'target' => [
                'mode' => 'draft',
                'title' => 'Imported Hero',
                'postType' => 'page',
            ],
            'options' => [
                'replace' => false,
            ],
        ]);

        $this->controller->handleImportCompiled();
        $importRes = $GLOBALS['__wp_send_json_last'];

        $this->assertTrue($importRes['success']);
        $postId = (int) $importRes['data']['postId'];
        $this->assertGreaterThan(0, $postId);
        $this->assertStringContainsString('oxygen=builder', $importRes['data']['editUrl']);

        // Undo the import.
        $_POST = ['data' => (string) wp_json_encode(['postId' => $postId])];
        $this->controller->handleUndoImport();
        $undoRes = $GLOBALS['__wp_send_json_last'];

        $this->assertTrue($undoRes['success']);
        $this->assertSame($postId, $undoRes['data']['postId']);
        $this->assertSame(1, $undoRes['data']['counts']['removedSubtree']);
    }

    public function testRejectsOversizedOrMalformedRequests(): void
    {
        $_POST['data'] = '{not-valid-json';
        $this->controller->handleImportCompiled();
        $res = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($res['success']);
        $this->assertSame(400, $res['status_code']);
        $this->assertSame('invalid_request', $res['data']['errorCode']);

        $_POST['data'] = str_repeat('a', ImportController::MAX_REQUEST_BYTES + 1);
        $this->controller->handleImportCompiled();
        $res = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($res['success']);
        $this->assertSame(400, $res['status_code']);
    }

    public function testUndoRejectsInvalidPostId(): void
    {
        $_POST = ['data' => (string) wp_json_encode(['postId' => 0])];
        $this->controller->handleUndoImport();
        $res = $GLOBALS['__wp_send_json_last'];

        $this->assertFalse($res['success']);
        $this->assertSame(400, $res['status_code']);
        $this->assertSame('invalid_post_id', $res['data']['errorCode']);
    }

    public function testMasksUnexpectedExceptionDetailsWhenDebugDisabled(): void
    {
        $this->runtime->nextThrowMessage = 'SENSITIVE_SQL_DETAIL_SECRET_123';
        $_POST['data'] = (string) wp_json_encode([
            'payload' => [
                'html' => '<div class="ohc-a">Hi</div>',
                'css' => '.ohc-a { color: red; }',
            ],
            'target' => ['mode' => 'draft', 'title' => 'Fails'],
        ]);

        $this->controller->handleImportCompiled();
        $res = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($res['success']);
        $this->assertSame(422, $res['status_code']);
        $this->assertTrue($res['data']['rolledBack']);
        $this->assertStringNotContainsString('SENSITIVE_SQL_DETAIL_SECRET_123', (string) $res['data']['error']);
        $this->assertStringContainsString('rolled back', strtolower((string) $res['data']['error']));

        // Oversized HTML field is rejected with 400.
        $_POST['data'] = (string) wp_json_encode([
            'payload' => [
                'html' => str_repeat('x', 2097153),
                'css' => '',
            ],
            'target' => ['mode' => 'draft', 'title' => 'Too big'],
        ]);

        $this->controller->handleImportCompiled();
        $res = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($res['success']);
        $this->assertSame(400, $res['status_code']);
        $this->assertStringContainsString('exceeds maximum allowed size', (string) $res['data']['error']);
    }

    public function testSearchTargetsIncludesOxygenHeaderFooterPopupAndRejectsDisallowedDraftPostTypeWith400(): void
    {
        $h = (int) wp_insert_post(['post_type' => 'oxygen_header', 'post_status' => 'publish', 'post_title' => 'Global Header']);
        $f = (int) wp_insert_post(['post_type' => 'oxygen_footer', 'post_status' => 'publish', 'post_title' => 'Global Footer']);
        $p = (int) wp_insert_post(['post_type' => 'breakdance_popup', 'post_status' => 'publish', 'post_title' => 'Global Promo']);
        wp_insert_post(['post_type' => 'attachment', 'post_status' => 'inherit', 'post_title' => 'Global Attachment']);

        $_REQUEST['q'] = 'Global';
        $this->controller->handleSearchTargets();
        $res = $GLOBALS['__wp_send_json_last'];

        $this->assertTrue($res['success']);
        $foundIds = array_column($res['data']['items'], 'id');
        sort($foundIds);
        $expectedIds = [$h, $f, $p];
        sort($expectedIds);
        $this->assertSame($expectedIds, $foundIds);

        // Disallowed postType in import request returns HTTP 400.
        $_POST['data'] = (string) wp_json_encode([
            'payload' => ['html' => '<div class="ohc-x">Hi</div>', 'css' => '.ohc-x { color: red; }'],
            'target' => ['mode' => 'draft', 'title' => 'Bad Type', 'postType' => 'foo_does_not_exist'],
        ]);
        $this->controller->handleImportCompiled();
        $badRes = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($badRes['success']);
        $this->assertSame(400, $badRes['status_code']);
        $this->assertSame('disallowed_post_type', $badRes['data']['errorCode']);
    }

    public function testImportControllerForwardsIdempotencyKeyAndPreventsDoubleDraft(): void
    {
        $_POST['data'] = (string) wp_json_encode([
            'payload' => ['html' => '<div class="ohc-idemp">Hi</div>', 'css' => '.ohc-idemp { color: green; }'],
            'target' => ['mode' => 'draft', 'title' => 'Once Only', 'postType' => 'page'],
            'options' => ['idempotencyKey' => 'ctrl_key_999'],
        ]);

        $this->controller->handleImportCompiled();
        $first = $GLOBALS['__wp_send_json_last'];
        $this->assertTrue($first['success']);

        $this->controller->handleImportCompiled();
        $second = $GLOBALS['__wp_send_json_last'];
        $this->assertTrue($second['success']);
        $this->assertSame($first['data']['postId'], $second['data']['postId']);
        $this->assertCount(1, $GLOBALS['__wp_posts']);
    }

    public function testUnusedSelectorsAjaxPreviewRemoveRestoreAndAuthFailures(): void
    {
        $rec = [
            'id' => 'sel-ajax-1',
            'name' => 'ohc-ajax-orphan',
            'type' => 'class',
            'collection' => 'Imported HTML',
            'properties' => ['breakpoint_base' => ['typography' => ['color' => '#333']]],
            'children' => [],
        ];
        $this->runtime->designStore['selectors'] = [$rec];
        $this->journal->recordSelectorsInRegistry([
            'ohc-ajax-orphan' => ['id' => 'sel-ajax-1', 'hash' => ImportJournal::hashValue($rec), 'cssHash' => '', 'createdByPostId' => 88],
        ]);

        // Nonce failure returns 403 on all 3 maintenance endpoints.
        $GLOBALS['__wp_check_ajax_referer'] = false;
        $this->controller->handleUnusedSelectorsPreview();
        $this->assertFalse($GLOBALS['__wp_send_json_last']['success']);
        $this->assertSame(403, $GLOBALS['__wp_send_json_last']['status_code']);
        $this->assertSame('invalid_nonce', $GLOBALS['__wp_send_json_last']['data']['errorCode']);

        $this->controller->handleUnusedSelectorsRemove();
        $this->assertSame(403, $GLOBALS['__wp_send_json_last']['status_code']);
        $this->assertSame('invalid_nonce', $GLOBALS['__wp_send_json_last']['data']['errorCode']);

        $this->controller->handleUnusedSelectorsRestore();
        $this->assertSame(403, $GLOBALS['__wp_send_json_last']['status_code']);
        $this->assertSame('invalid_nonce', $GLOBALS['__wp_send_json_last']['data']['errorCode']);

        // Missing unfiltered_html returns 403 capability_denied.
        $GLOBALS['__wp_check_ajax_referer'] = true;
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'unfiltered_html';
        $this->controller->handleUnusedSelectorsPreview();
        $this->assertFalse($GLOBALS['__wp_send_json_last']['success']);
        $this->assertSame(403, $GLOBALS['__wp_send_json_last']['status_code']);
        $this->assertSame('capability_denied', $GLOBALS['__wp_send_json_last']['data']['errorCode']);

        // Authorized preview -> remove -> restore round trip.
        $GLOBALS['__wp_current_user_can'] = true;
        $this->controller->handleUnusedSelectorsPreview();
        $preview = $GLOBALS['__wp_send_json_last'];
        $this->assertTrue($preview['success']);
        $this->assertSame(1, $preview['data']['count']);
        $this->assertSame('sel-ajax-1', $preview['data']['items'][0]['id']);

        // Missing ids field rejected with 400.
        $_POST = ['data' => (string) wp_json_encode([])];
        $this->controller->handleUnusedSelectorsRemove();
        $this->assertFalse($GLOBALS['__wp_send_json_last']['success']);
        $this->assertSame(400, $GLOBALS['__wp_send_json_last']['status_code']);

        // Dry-run preview via AJAX does not mutate store or snapshot.
        $_POST = ['data' => (string) wp_json_encode(['ids' => ['sel-ajax-1'], 'dryRun' => true])];
        $this->controller->handleUnusedSelectorsRemove();
        $dryRes = $GLOBALS['__wp_send_json_last'];
        $this->assertTrue($dryRes['success']);
        $this->assertTrue($dryRes['data']['dryRun']);
        $this->assertSame(1, $dryRes['data']['removedCount']);
        $this->assertFalse($dryRes['data']['canRestore']);
        $this->assertSame([$rec], $this->runtime->designStore['selectors']);

        // Explicit remove succeeds.
        $_POST = ['data' => (string) wp_json_encode(['ids' => ['sel-ajax-1']])];
        $this->controller->handleUnusedSelectorsRemove();
        $removed = $GLOBALS['__wp_send_json_last'];
        $this->assertTrue($removed['success']);
        $this->assertFalse($removed['data']['dryRun']);
        $this->assertSame(1, $removed['data']['removedCount']);
        $this->assertTrue($removed['data']['canRestore']);
        $this->assertSame([], $this->runtime->designStore['selectors']);

        // Restore succeeds and brings record back byte-identical.
        $_POST = [];
        $this->controller->handleUnusedSelectorsRestore();
        $restored = $GLOBALS['__wp_send_json_last'];
        $this->assertTrue($restored['success']);
        $this->assertSame(1, $restored['data']['restoredCount']);
        $this->assertSame([$rec], $this->runtime->designStore['selectors']);
    }
}
