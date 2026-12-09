<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Admin;

use OxyHtmlConverter\Admin\ToolPage;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use OxyHtmlConverter\Tests\Unit\Import\FakeOxygenRuntime;
use PHPUnit\Framework\TestCase;
use RuntimeException;

require_once dirname(__DIR__) . '/Import/stubs.php';

final class ToolPageTest extends TestCase
{
    private FakeOxygenRuntime $runtime;

    protected function setUp(): void
    {
        parent::setUp();

        remove_all_filters();
        $GLOBALS['__wp_admin_pages'] = [];
        $GLOBALS['__wp_enqueued_scripts'] = [];
        $GLOBALS['__wp_enqueued_styles'] = [];
        $GLOBALS['__wp_localized_scripts'] = [];
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['menu'] = [];

        $this->runtime = new FakeOxygenRuntime();
    }

    protected function tearDown(): void
    {
        $GLOBALS['menu'] = [];
        remove_all_filters();
        parent::tearDown();
    }

    public function testAddsToolsPageAndConditionalOxygenSubmenu(): void
    {
        $page = new ToolPage($this->runtime, new LegacyStyleEmitter(static fn (): int => 0));
        $page->addMenuPages();

        $this->assertCount(1, $GLOBALS['__wp_admin_pages']);
        $this->assertArrayNotHasKey('parent_slug', $GLOBALS['__wp_admin_pages'][0]);
        $this->assertSame(ToolPage::MENU_SLUG, $GLOBALS['__wp_admin_pages'][0]['menu_slug']);

        // When Oxygen top-level menu exists, add submenu under oxygen as well.
        $GLOBALS['__wp_admin_pages'] = [];
        $GLOBALS['menu'] = [['Oxygen', 'manage_options', 'oxygen']];
        $page->addMenuPages();

        $this->assertCount(2, $GLOBALS['__wp_admin_pages']);
        $this->assertSame('oxygen', $GLOBALS['__wp_admin_pages'][1]['parent_slug']);
        $this->assertSame(ToolPage::OXYGEN_SUBMENU_SLUG, $GLOBALS['__wp_admin_pages'][1]['menu_slug']);
    }

    public function testEnqueuesVanillaAssetsWithoutJqueryOnlyOnToolPages(): void
    {
        $page = new ToolPage($this->runtime, new LegacyStyleEmitter(static fn (): int => 0));

        $page->enqueueAssets('edit.php');
        $this->assertSame([], $GLOBALS['__wp_enqueued_scripts']);
        $this->assertSame([], $GLOBALS['__wp_enqueued_styles']);

        $page->enqueueAssets('tools_page_' . ToolPage::MENU_SLUG);
        $this->assertArrayHasKey('oxy-html-converter-admin', $GLOBALS['__wp_enqueued_styles']);
        $this->assertArrayHasKey('oxy-html-converter-sandbox', $GLOBALS['__wp_enqueued_scripts']);
        $this->assertArrayHasKey('oxy-html-converter-report', $GLOBALS['__wp_enqueued_scripts']);
        $this->assertArrayHasKey('oxy-html-converter-admin', $GLOBALS['__wp_enqueued_scripts']);

        foreach ($GLOBALS['__wp_enqueued_scripts'] as $script) {
            $this->assertNotContains('jquery', $script['deps'] ?? []);
        }

        $localized = $GLOBALS['__wp_localized_scripts']['oxy-html-converter-admin'] ?? null;
        $this->assertIsArray($localized);
        $this->assertSame('ohcAdminConfig', $localized['object_name']);
        $this->assertStringEndsWith('compiler/ohc-compiler.js', $localized['l10n']['compilerUrl']);
        $this->assertSame('modern', $localized['l10n']['siteInfo']['hostReset']);
    }

    public function testRenderPageShowsRuntimeNoticeAndLegacyStylesSectionWhenApplicable(): void
    {
        $this->runtime->supported = false;
        $this->runtime->unsupportedReason = 'Enable Agents & MCP in Oxygen settings.';

        $page = new ToolPage($this->runtime, new LegacyStyleEmitter(static fn (): int => 3));

        ob_start();
        $page->renderPage();
        $html = (string) ob_get_clean();

        $this->assertStringContainsString('HTML to Oxygen', $html);
        $this->assertStringContainsString('Enable Agents &amp; MCP in Oxygen settings.', $html);
        $this->assertStringContainsString('Legacy styles (0.9.x compatibility)', $html);
        $this->assertStringContainsString('3 pages still rely on runtime CSS', $html);
        $this->assertStringContainsString('sandbox=""', $html);
        $this->assertStringContainsString('data-width="390"', $html);
    }

    public function testRenderPageDeniesUnauthorizedUsers(): void
    {
        $GLOBALS['__wp_current_user_can'] = false;
        $page = new ToolPage($this->runtime, new LegacyStyleEmitter(static fn (): int => 0));

        $this->expectException(RuntimeException::class);
        $page->renderPage();
    }
}
