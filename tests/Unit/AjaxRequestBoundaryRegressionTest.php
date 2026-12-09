<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit;

use OxyHtmlConverter\Ajax;
use OxyHtmlConverter\Services\BatchConvertRequestHandler;
use PHPUnit\Framework\TestCase;

class AjaxRequestBoundaryRegressionTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        remove_all_filters();
        $_POST = [];
        $GLOBALS['__wp_send_json_last'] = null;
        $GLOBALS['__wp_check_ajax_referer'] = true;
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_posts'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_next_post_id'] = 1;
        $GLOBALS['__wp_apply_unslash'] = true;
    }

    protected function tearDown(): void
    {
        remove_all_filters();
        $_POST = [];
        $GLOBALS['__wp_apply_unslash'] = false;
        $GLOBALS['__wp_current_user_can'] = true;
        parent::tearDown();
    }

    public function testRollbackRejectsArrayPostIdWithoutRollingBackPostOne(): void
    {
        $postId = wp_insert_post(['post_type' => 'page', 'post_title' => 'Existing'], true);
        update_post_meta($postId, '_oxygen_data', 'current');
        update_post_meta($postId, '_oxy_html_converter_previous_oxygen_data', 'previous');
        $_POST = ['nonce' => 'n', 'postId' => ['42']];

        (new Ajax())->handleRollbackImport();

        $response = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($response['success']);
        $this->assertSame(400, $response['status_code']);
        $this->assertSame('current', get_post_meta($postId, '_oxygen_data', true));
    }

    public function testRollbackRejectsArrayRollbackIdWithoutWarnings(): void
    {
        $_POST = ['nonce' => 'n', 'rollbackId' => ['0123456789abcdef']];

        (new Ajax())->handleRollbackImport();

        $response = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($response['success']);
        $this->assertSame(400, $response['status_code']);
    }

    public function testSelectorSaveRejectsExecutableStylesWithoutUnfilteredHtml(): void
    {
        $GLOBALS['__wp_current_user_can'] = static fn (string $capability): bool => $capability !== 'unfiltered_html';
        $_POST = [
            'nonce' => 'n',
            'safeMode' => 'false',
            'allowExecutableCode' => 'true',
            'selectorPayload' => wp_slash(wp_json_encode($this->executableSelectorPayload())),
        ];

        (new Ajax())->handleSaveSelectors();

        $response = $GLOBALS['__wp_send_json_last'];
        $this->assertFalse($response['success']);
        $this->assertSame(403, $response['status_code']);
        $this->assertArrayNotHasKey('oxygen_oxy_selectors_json_string', $GLOBALS['__wp_options']);
    }

    public function testSelectorSaveRequiresExplicitExecutableOptIn(): void
    {
        $_POST = [
            'nonce' => 'n',
            'selectorPayload' => wp_slash(wp_json_encode($this->executableSelectorPayload())),
        ];

        (new Ajax())->handleSaveSelectors();

        $this->assertFalse($GLOBALS['__wp_send_json_last']['success']);
        $this->assertSame(403, $GLOBALS['__wp_send_json_last']['status_code']);
        $this->assertArrayNotHasKey('oxygen_oxy_selectors_json_string', $GLOBALS['__wp_options']);
    }

    public function testSelectorSaveStillAcceptsAuthorizedExecutableOptIn(): void
    {
        $_POST = [
            'nonce' => 'n',
            'safeMode' => 'false',
            'allowExecutableCode' => 'true',
            'selectorPayload' => wp_slash(wp_json_encode($this->executableSelectorPayload())),
        ];

        (new Ajax())->handleSaveSelectors();

        $this->assertTrue($GLOBALS['__wp_send_json_last']['success']);
        $this->assertSame(1, $GLOBALS['__wp_send_json_last']['data']['saved']);
    }

    public function testBrandSaveRejectsExecutableGlobalSettingsWithoutUnfilteredHtml(): void
    {
        $GLOBALS['__wp_current_user_can'] = static fn (string $capability): bool => $capability !== 'unfiltered_html';
        $_POST = [
            'nonce' => 'n',
            'safeMode' => 'false',
            'allowExecutableCode' => 'true',
            'brandPayload' => wp_slash(wp_json_encode([
                'designDocument' => [
                    'oxygenGlobalSettings' => [
                        'code' => ['scripts' => [['code' => 'alert(1)']]],
                    ],
                ],
            ])),
        ];

        (new Ajax())->handleSaveBrandLibrary();

        $this->assertFalse($GLOBALS['__wp_send_json_last']['success']);
        $this->assertSame(403, $GLOBALS['__wp_send_json_last']['status_code']);
        $this->assertArrayNotHasKey('oxy_html_converter_brand_library', $GLOBALS['__wp_options']);
    }

    public function testBrandSaveRequiresExplicitOptInForExecutableTokens(): void
    {
        $_POST = [
            'nonce' => 'n',
            'brandPayload' => wp_slash(wp_json_encode([
                'designDocument' => [
                    'tokens' => ['images' => [[
                        'suggestedName' => 'unsafe-image',
                        'value' => 'javascript:alert(1)',
                    ]]],
                ],
            ])),
        ];

        (new Ajax())->handleSaveBrandLibrary();

        $this->assertFalse($GLOBALS['__wp_send_json_last']['success']);
        $this->assertSame(403, $GLOBALS['__wp_send_json_last']['status_code']);
        $this->assertArrayNotHasKey('oxy_html_converter_brand_library', $GLOBALS['__wp_options']);
    }

    public function testBatchHonorsHandlerFailureStatus(): void
    {
        $handler = $this->createMock(BatchConvertRequestHandler::class);
        $handler->expects($this->once())->method('handle')->willReturn([
            'success' => false,
            'status' => 422,
            'data' => ['message' => 'Batch rejected'],
        ]);
        $_POST = ['nonce' => 'n', 'batch' => ['<p>Hello</p>']];

        (new Ajax(batchHandler: $handler))->handleBatchConvert();

        $this->assertFalse($GLOBALS['__wp_send_json_last']['success']);
        $this->assertSame(422, $GLOBALS['__wp_send_json_last']['status_code']);
        $this->assertSame('Batch rejected', $GLOBALS['__wp_send_json_last']['data']['message']);
    }

    public function testBatchPreservesHeadStylesheetInReturnedDocument(): void
    {
        $_POST = [
            'nonce' => 'n',
            'safeMode' => 'false',
            'allowExecutableCode' => 'true',
            'batch' => ['<html><head><link rel="stylesheet" href="https://example.test/site.css"></head><body><h1>Hello</h1></body></html>'],
        ];

        (new Ajax())->handleBatchConvert();

        $response = $GLOBALS['__wp_send_json_last'];
        $this->assertTrue($response['success']);
        $item = $response['data']['results'][0];
        $this->assertTrue($item['success']);
        $tree = json_decode(json_decode($item['documentJson'], true)['tree_json_string'], true);
        $this->assertStringContainsString('https://example.test/site.css', json_encode($tree, JSON_UNESCAPED_SLASHES));
        $root = $item['element'];
        $this->assertSame('OxygenElements\\Container', $root['data']['type']);
        $this->assertCount(2, $root['children']);
        $this->assertSame('OxygenElements\\HtmlCode', $root['children'][0]['data']['type']);
        $this->assertSame('OxygenElements\\Text', $root['children'][1]['data']['type']);
        $ids = [$root['id'], ...array_column($root['children'], 'id')];
        $this->assertCount(3, array_unique($ids));
        $this->assertSame(max($ids) + 1, $tree['_nextNodeId']);
    }

    public function testConvertKeepsHeadAssetsBesideLeafContentWhenWrappingIsDisabled(): void
    {
        $_POST = [
            'nonce' => 'n',
            'safeMode' => 'false',
            'allowExecutableCode' => 'true',
            'wrapInContainer' => 'false',
            'html' => '<html><head><link rel="stylesheet" href="https://example.test/site.css"></head><body><h1>Hello</h1></body></html>',
        ];

        (new Ajax())->handleConvert();

        $response = $GLOBALS['__wp_send_json_last'];
        $this->assertTrue($response['success']);
        $root = $response['data']['element'];
        $this->assertSame('OxygenElements\\Container', $root['data']['type']);
        $this->assertCount(2, $root['children']);
        $this->assertSame('OxygenElements\\HtmlCode', $root['children'][0]['data']['type']);
        $this->assertSame('OxygenElements\\Text', $root['children'][1]['data']['type']);
        $this->assertSame([], $root['children'][1]['children']);
    }

    /** @return array<string, mixed> */
    private function executableSelectorPayload(): array
    {
        return [
            'selectors' => [[
                'id' => 'unsafe-selector',
                'name' => 'unsafe-selector',
                'properties' => [
                    'custom_css' => ['custom_css' => '</style><script>alert(1)</script>'],
                ],
            ]],
            'collections' => ['Imported HTML'],
        ];
    }
}
