<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\OxygenRuntime;
use PHPUnit\Framework\TestCase;
use WP_Error;

require_once __DIR__ . '/stubs.php';

final class OxygenRuntimeTest extends TestCase
{
    private OxygenRuntime $runtime;

    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_cleaned_post_cache'] = [];
        $this->runtime = new OxygenRuntime();
    }

    public function testReportsUnsupportedWhenOxygenIsNotLoaded(): void
    {
        $this->assertNull($this->runtime->version());
        $this->assertFalse($this->runtime->isSupported());
        $this->assertNotNull($this->runtime->unsupportedReason());
        $this->assertStringContainsString('Oxygen Builder', (string) $this->runtime->unsupportedReason());
    }

    public function testHtmlToPageReturnsWpErrorWhenUnsupported(): void
    {
        $result = $this->runtime->htmlToPage(1, '<div>Hi</div>');

        $this->assertInstanceOf(WP_Error::class, $result);
        $this->assertNotSame('', $result->get_error_message());
    }

    public function testFallsBackToBuiltinBreakpointsAndNullCssPrefixWithoutVendorFunctions(): void
    {
        $this->assertSame([1119, 1023, 767, 479], $this->runtime->breakpointMaxWidths());
        $this->assertNull($this->runtime->cssPrefix());
    }

    public function testBuilderEditUrlFallsBackToOxygenBuilderQueryArgs(): void
    {
        $url = $this->runtime->builderEditUrl(42);

        $this->assertSame('http://example.test/?oxygen=builder&id=42', $url);
        $this->assertSame('', $this->runtime->builderEditUrl(0));
    }

    public function testSaveReadAndDeleteTreeViaFallbackPostMeta(): void
    {
        $this->assertNull($this->runtime->readTree(55));

        $tree = [
            'root' => [
                'id' => 1,
                'data' => ['type' => 'root', 'properties' => []],
                'children' => [[
                    'id' => 100,
                    'data' => ['type' => 'OxygenElements\\Container', 'properties' => []],
                    'children' => [],
                ]],
            ],
            '_nextNodeId' => 101,
            'status' => 'exported',
        ];

        $this->runtime->saveTree($tree, 55);
        $loaded = $this->runtime->readTree(55);

        $this->assertSame($tree, $loaded);

        $this->runtime->deleteTree(55);
        $this->assertNull($this->runtime->readTree(55));
        $this->assertContains(55, $GLOBALS['__wp_cleaned_post_cache']);
    }

    public function testSnapshotAndRestoreDesignStoreViaRawOptionsFallback(): void
    {
        $GLOBALS['__wp_options'][OxygenRuntime::OPTION_SELECTORS] = wp_json_encode([
            ['id' => 's1', 'name' => 'btn', 'type' => 'class', 'collection' => 'Default'],
        ]);
        $GLOBALS['__wp_options'][OxygenRuntime::OPTION_SELECTOR_COLLECTIONS] = wp_json_encode(['Default']);
        $GLOBALS['__wp_options'][OxygenRuntime::OPTION_VARIABLES] = wp_json_encode([
            ['id' => 'v1', 'cssVariableName' => 'brand', 'type' => 'color', 'value' => '#000'],
        ]);
        $GLOBALS['__wp_options'][OxygenRuntime::OPTION_VARIABLE_COLLECTIONS] = wp_json_encode(['Default']);

        $snapshot = $this->runtime->snapshotDesignStore();
        $this->assertCount(1, $snapshot['selectors']);
        $this->assertSame('btn', $snapshot['selectors'][0]['name']);
        $this->assertSame(['Default'], $snapshot['selectorCollections']);
        $this->assertCount(1, $snapshot['variables']);
        $this->assertSame('brand', $snapshot['variables'][0]['cssVariableName']);

        // Mutate raw options then restore.
        $GLOBALS['__wp_options'][OxygenRuntime::OPTION_SELECTORS] = wp_json_encode([]);
        $GLOBALS['__wp_options'][OxygenRuntime::OPTION_VARIABLES] = wp_json_encode([]);

        $this->runtime->restoreDesignStore($snapshot);

        $restored = $this->runtime->snapshotDesignStore();
        $this->assertSame($snapshot, $restored);
    }
}
