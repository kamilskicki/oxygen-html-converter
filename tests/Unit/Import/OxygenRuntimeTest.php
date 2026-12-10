<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\OxygenRuntime;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;
use RuntimeException;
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

    public function testUnsupportedReasonNamesMissingWordPressAndPhpRequirements(): void
    {
        $oldWpRuntime = new OxygenRuntime('6.8.2', '8.2.0');
        $reasonWp = (string) $oldWpRuntime->unsupportedReason();
        $this->assertStringContainsString('WordPress 6.9 or newer is required (detected 6.8.2)', $reasonWp);
        $this->assertStringContainsString('Oxygen Builder', $reasonWp);

        $oldPhpRuntime = new OxygenRuntime('6.9', '8.1.29');
        $reasonPhp = (string) $oldPhpRuntime->unsupportedReason();
        $this->assertStringContainsString('PHP 8.2 or newer is required (detected 8.1.29)', $reasonPhp);
        $this->assertStringNotContainsString('WordPress 6.9', $reasonPhp);
    }

    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testUnsupportedReasonNamesOxygen61AndSuggests09x(): void
    {
        define('__BREAKDANCE_VERSION', '6.1.3');
        define('BREAKDANCE_MODE', 'oxygen');

        $runtime = new OxygenRuntime('6.9', '8.3.0');
        $this->assertFalse($runtime->isSupported());
        $reason = (string) $runtime->unsupportedReason();
        $this->assertStringContainsString('Oxygen Builder 6.2.0 or newer is required (detected 6.1.3)', $reason);
        $this->assertStringContainsString('0.9.x', $reason);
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
        $this->assertSame('classic', $this->runtime->hostResetKind());
        $this->assertNull($this->runtime->hostResetUrl());
        $fallbackTypes = $this->runtime->allowedTargetPostTypes();
        $this->assertContains('page', $fallbackTypes);
        $this->assertContains('oxygen_header', $fallbackTypes);
        $this->assertContains('breakdance_popup', $fallbackTypes);
        $this->assertNotContains('attachment', $fallbackTypes);
        $this->assertNotContains('wp_navigation', $fallbackTypes);
        $this->assertSame('http://example.test/?oxygen=builder&id=42', $this->runtime->builderEditUrl(42));
        $this->assertSame('', $this->runtime->builderEditUrl(0));
    }

    public function testTreeAndDesignStoreApisFailClosedWithoutRawOptionFallbacks(): void
    {
        $calls = [
            'withDesignLock' => fn () => $this->runtime->withDesignLock(static fn (): bool => true),
            'readTree' => fn () => $this->runtime->readTree(10),
            'saveTree' => fn () => $this->runtime->saveTree(['root' => []], 10),
            'readDesignStore' => fn () => $this->runtime->readDesignStore(),
            'saveSelectors' => fn () => $this->runtime->saveSelectors([], []),
            'saveVariables' => fn () => $this->runtime->saveVariables([], []),
        ];

        foreach ($calls as $label => $fn) {
            try {
                $fn();
                $this->fail('Expected RuntimeException (fail closed) for ' . $label);
            } catch (RuntimeException $e) {
                $this->assertStringContainsString('unavailable', strtolower($e->getMessage()));
            }
        }
    }

    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testProductionPathsWithVendorApiStubs(): void
    {
        require_once __DIR__ . '/vendor-stubs.php';

        $GLOBALS['__vendor_calls'] = [];
        $GLOBALS['__vendor_mcp_enabled'] = true;
        $GLOBALS['__vendor_ability_enabled'] = true;
        $GLOBALS['__vendor_lock_busy'] = false;
        $GLOBALS['__vendor_lock_acquisitions'] = 0;
        $GLOBALS['__vendor_lock_reentries'] = 0;
        $GLOBALS['__vendor_selectors'] = [['id' => 's1', 'name' => 'btn', 'type' => 'class', 'collection' => 'Default']];
        $GLOBALS['__vendor_selector_collections'] = ['Default'];
        $GLOBALS['__vendor_variables'] = [['id' => 'v1', 'cssVariableName' => 'brand', 'type' => 'color', 'value' => '#000', 'collection' => 'Default']];
        $GLOBALS['__vendor_variable_collections'] = ['Default'];
        $GLOBALS['__vendor_trees'] = [];

        $runtime = new OxygenRuntime();

        // 1. Support & discovery.
        $this->assertSame('6.2.3', $runtime->version());
        $this->assertTrue($runtime->isSupported());
        $this->assertNull($runtime->unsupportedReason());
        $this->assertSame([1119, 1023, 767, 479], $runtime->breakpointMaxWidths());
        $this->assertSame('oxy-site-', $runtime->cssPrefix());
        $this->assertSame('classic', $runtime->hostResetKind());
        $this->assertSame(
            'https://site.test/wp-content/plugins/oxygen/plugin/themeless/normalize.min.css?ver=6.2.3',
            $runtime->hostResetUrl()
        );
        $GLOBALS['__vendor_modern_normalize'] = true;
        $this->assertSame('modern', $runtime->hostResetKind());
        $this->assertSame(
            'https://site.test/wp-content/plugins/oxygen/plugin/themeless/modern-normalize.min.css?ver=6.2.3',
            $runtime->hostResetUrl()
        );
        $GLOBALS['__vendor_modern_normalize'] = false;

        $allowedTypes = $runtime->allowedTargetPostTypes();
        $this->assertContains('page', $allowedTypes);
        $this->assertContains('oxygen_header', $allowedTypes);
        $this->assertContains('oxygen_footer', $allowedTypes);
        $this->assertContains('oxygen_part', $allowedTypes);
        $this->assertContains('breakdance_popup', $allowedTypes);
        $this->assertNotContains('attachment', $allowedTypes);

        $this->assertSame('https://site.test/?oxygen=builder&id=42&via=vendor', $runtime->builderEditUrl(42));

        // MCP disabled gate reports clear reason.
        $GLOBALS['__vendor_mcp_enabled'] = false;
        $this->assertFalse($runtime->isSupported());
        $this->assertStringContainsString('Agents & MCP', (string) $runtime->unsupportedReason());
        $GLOBALS['__vendor_mcp_enabled'] = true;

        // 2. Re-entrant design lock + primary wp_get_ability('oxygen/html-to-page')->execute() path.
        $abilityResult = $runtime->withDesignLock(static function () use ($runtime) {
            return $runtime->htmlToPage(42, '<div data-ohc-import="abc123def456">Hi</div>', [
                'parent_id' => 10,
                'position' => 2,
                'collection' => 'Imported HTML',
                'variables_collection' => 'Imported Vars',
            ]);
        });

        $this->assertIsArray($abilityResult);
        $this->assertSame([100], $abilityResult['inserted_element_ids']);
        $this->assertSame(1, $GLOBALS['__vendor_lock_acquisitions']);
        $this->assertSame(1, $GLOBALS['__vendor_lock_reentries']);

        $abilityExec = array_values(array_filter(
            $GLOBALS['__vendor_calls'],
            static fn (array $c): bool => $c['fn'] === 'ability.execute'
        ));
        $this->assertCount(1, $abilityExec);
        $this->assertSame([
            'post_id' => 42,
            'html' => '<div data-ohc-import="abc123def456">Hi</div>',
            'parent_id' => 10,
            'position' => 2,
            'collection' => 'Imported HTML',
            'variables_collection' => 'Imported Vars',
        ], $abilityExec[0]['input']);

        // 3. Fallback locked function path when Abilities API returns null.
        $GLOBALS['__vendor_ability_enabled'] = false;
        $fallbackResult = $runtime->htmlToPage(42, '<div>Fallback</div>', ['collection' => 'Imported HTML']);
        $this->assertIsArray($fallbackResult);
        $this->assertSame([200], $fallbackResult['inserted_element_ids']);
        $this->assertSame(2, $GLOBALS['__vendor_lock_acquisitions']);

        // 4. Design store read + saveSelectors / saveVariables exact JSON call shapes.
        $store = $runtime->readDesignStore();
        $this->assertCount(1, $store['selectors']);
        $this->assertCount(1, $store['variables']);

        $newSelectors = [['id' => 's2', 'name' => 'hero', 'type' => 'class', 'collection' => 'Custom']];
        $runtime->saveSelectors($newSelectors, ['Custom']);
        $saveSelCalls = array_values(array_filter(
            $GLOBALS['__vendor_calls'],
            static fn (array $c): bool => $c['fn'] === 'saveSelectors'
        ));
        $this->assertCount(1, $saveSelCalls);
        $this->assertSame(
            '{"selectors":[{"id":"s2","name":"hero","type":"class","collection":"Custom"}],"collections":["Custom"]}',
            $saveSelCalls[0]['json']
        );

        $newVars = [['id' => 'v2', 'cssVariableName' => 'accent', 'type' => 'color', 'value' => '#fff', 'collection' => 'Custom']];
        $runtime->saveVariables($newVars, ['Custom']);
        $saveVarCalls = array_values(array_filter(
            $GLOBALS['__vendor_calls'],
            static fn (array $c): bool => $c['fn'] === 'saveVariables'
        ));
        $this->assertCount(1, $saveVarCalls);
        $this->assertSame(
            '{"variables":[{"id":"v2","cssVariableName":"accent","type":"color","value":"#fff","collection":"Custom"}],"collections":["Custom"]}',
            $saveVarCalls[0]['json']
        );

        // 5. Tree read/save and regenerateCss via vendor's regenerate_global_settings_cache.
        $tree = ['root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => []], '_nextNodeId' => 2];
        $runtime->saveTree($tree, 42);
        $this->assertSame($tree, $runtime->readTree(42));

        $runtime->regenerateCss(42);
        $regenFns = array_column($GLOBALS['__vendor_calls'], 'fn');
        $this->assertContains('regenerate_global_settings_cache', $regenFns);
        $this->assertContains('generateCacheForPost', $regenFns);

        // 6. Lock contention throws RuntimeException with vendor's message.
        $GLOBALS['__vendor_lock_busy'] = true;
        try {
            $runtime->withDesignLock(static fn (): bool => true);
            $this->fail('Expected RuntimeException when design lock is busy.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('locked by another request', $e->getMessage());
        }
    }
}
