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
        $_GET = [];
        $GLOBALS['__wp_admin_pages'] = [];
        $GLOBALS['__wp_enqueued_scripts'] = [];
        $GLOBALS['__wp_enqueued_styles'] = [];
        $GLOBALS['__wp_localized_scripts'] = [];
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_last_redirect'] = null;
        $GLOBALS['menu'] = [];

        $this->runtime = new FakeOxygenRuntime();
    }

    protected function tearDown(): void
    {
        $_GET = [];
        $GLOBALS['menu'] = [];
        $GLOBALS['__wp_last_redirect'] = null;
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

    public function testEnqueuesVersionedVanillaAssetsWithoutJqueryOnlyOnToolPages(): void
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

        // M6: Every enqueued style/script version includes plugin version + file mtime + hash.
        $this->assertMatchesRegularExpression('/-\d+-[0-9a-f]{8}$/', (string) $GLOBALS['__wp_enqueued_styles']['oxy-html-converter-admin']['ver']);
        foreach ($GLOBALS['__wp_enqueued_scripts'] as $script) {
            $this->assertNotContains('jquery', $script['deps'] ?? []);
            $this->assertMatchesRegularExpression('/-\d+-[0-9a-f]{8}$/', (string) ($script['ver'] ?? ''));
        }

        $localized = $GLOBALS['__wp_localized_scripts']['oxy-html-converter-admin'] ?? null;
        $this->assertIsArray($localized);
        $this->assertSame('ohcAdminConfig', $localized['object_name']);
        $this->assertMatchesRegularExpression('#compiler/ohc-compiler\.js\?ver=.+-\d+-[0-9a-f]{8}$#', (string) $localized['l10n']['compilerUrl']);
        $this->assertMatchesRegularExpression('#\?ver=.+-\d+-[0-9a-f]{8}$#', (string) $localized['l10n']['hostResetUrls']['modern']);
        $this->assertMatchesRegularExpression('#\?ver=.+-\d+-[0-9a-f]{8}$#', (string) $localized['l10n']['hostResetUrls']['classic']);
        $this->assertSame('modern', $localized['l10n']['siteInfo']['hostReset']);
        $this->assertSame($this->runtime->hostResetUrl, $localized['l10n']['siteInfo']['hostResetUrl']);
        $this->assertTrue($localized['l10n']['siteInfo']['canImport']);
        $this->assertTrue($localized['l10n']['siteInfo']['canManageUnused']);
        $this->assertArrayHasKey('unusedNoneFound', $localized['l10n']['strings']);
        $this->assertArrayHasKey('unusedUndoRemoval', $localized['l10n']['strings']);
        $this->assertIsArray($localized['l10n']['strings']['findingLabels'] ?? null);
        $this->assertArrayHasKey('removed_script', $localized['l10n']['strings']['findingLabels']);
        $this->assertArrayHasKey('removed_image_src', $localized['l10n']['strings']['findingLabels']);
        $this->assertArrayHasKey('neutralized_url', $localized['l10n']['strings']['findingLabels']);
        $this->assertArrayHasKey('escaped_css_style_close', $localized['l10n']['strings']['findingLabels']);
        $this->assertArrayHasKey('stripped_disallowed_import', $localized['l10n']['strings']['findingLabels']);
        $this->assertArrayHasKey('declared_font_face', $localized['l10n']['strings']['findingLabels']);
    }

    public function testRenderPageShowsRuntimeNoticeAndLegacyStylesSectionWhenApplicable(): void
    {
        $this->runtime->supported = false;
        $this->runtime->unsupportedReason = 'Enable Agents & MCP in Oxygen settings.';

        $page = new ToolPage($this->runtime, new LegacyStyleEmitter(static fn (): int => 3));

        ob_start();
        $page->renderPage();
        $html = (string) ob_get_clean();

        $this->assertStringContainsString('HTML Importer for Oxygen', $html);
        $this->assertStringContainsString('Enable Agents &amp; MCP in Oxygen settings.', $html);
        $this->assertStringContainsString('Legacy styles (0.9.x compatibility)', $html);
        $this->assertStringContainsString('3 pages still rely on runtime CSS', $html);
        $this->assertStringContainsString('sandbox=""', $html);
        $this->assertStringContainsString('data-width="390"', $html);
        $this->assertStringNotContainsString('ohc-opt-keep-classes', $html);
        // Scope cut: "all" script policy removed from Admin UI for 1.0 beta.
        $this->assertStringNotContainsString('value="all"', $html);
        $this->assertStringContainsString('id="ohc-browser-notice"', $html);
        $this->assertStringContainsString('id="ohc-failed-resources-gate"', $html);
        $this->assertStringContainsString('id="ohc-continue-failed-resources"', $html);
        $this->assertStringContainsString('id="ohc-maintenance-details"', $html);
        $this->assertStringNotContainsString('<details class="ohc-maintenance" id="ohc-maintenance-details" open', $html);
        $this->assertStringContainsString('Find unused imported classes', $html);
        $this->assertStringContainsString('automatically garbage-collected', $html);
        $this->assertStringContainsString('dry-run safety scan', $html);
    }

    public function testRenderPageAndConfigWarnWhenUserLacksUnfilteredHtmlCapability(): void
    {
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'unfiltered_html';
        $page = new ToolPage($this->runtime, new LegacyStyleEmitter(static fn (): int => 0));

        ob_start();
        $page->renderPage();
        $html = (string) ob_get_clean();

        $this->assertStringContainsString('ohc-capability-notice', $html);
        $this->assertStringContainsString('unfiltered_html', $html);

        $config = $page->buildClientConfig('http://example.test/wp-content/plugins/oxygen-html-converter/');
        $this->assertFalse($config['siteInfo']['canImport']);

        // When site explicitly relaxes unfiltered_html via filter, canImport becomes true.
        add_filter('oxy_html_converter_import_requires_unfiltered_html', static fn (): bool => false);
        $relaxedConfig = $page->buildClientConfig('http://example.test/wp-content/plugins/oxygen-html-converter/');
        $this->assertTrue($relaxedConfig['siteInfo']['canImport']);
    }

    public function testRedirectsLegacy09xAdminSlugForAuthorizedUsers(): void
    {
        $page = new ToolPage($this->runtime, new LegacyStyleEmitter(static fn (): int => 0));

        // Unrelated page slug is ignored.
        $_GET['page'] = 'some-other-page';
        $this->assertFalse($page->maybeRedirectLegacySlug());
        $this->assertNull($GLOBALS['__wp_last_redirect']);

        // Legacy slug redirects authorized users to Tools -> oxy-html-converter.
        $_GET['page'] = ToolPage::LEGACY_MENU_SLUG;
        $this->assertTrue($page->maybeRedirectLegacySlug());
        $this->assertIsArray($GLOBALS['__wp_last_redirect']);
        $this->assertSame('http://example.test/wp-admin/tools.php?page=' . ToolPage::MENU_SLUG, $GLOBALS['__wp_last_redirect']['location']);

        // Unauthorized users are NOT redirected.
        $GLOBALS['__wp_last_redirect'] = null;
        $GLOBALS['__wp_current_user_can'] = false;
        $this->assertFalse($page->maybeRedirectLegacySlug());
        $this->assertNull($GLOBALS['__wp_last_redirect']);
    }

    /**
     * Regression for C5 L11:
     * Keep ToolPage::renderPage() and tests/admin-ui/harness.html in strict DOM parity
     * for all ohc-* element IDs, form control names, preview width buttons, and sandbox="".
     */
    public function testRenderPageMatchesAdminUiHarnessDomContract(): void
    {
        $page = new ToolPage($this->runtime, new LegacyStyleEmitter(static fn (): int => 0));
        ob_start();
        $page->renderPage();
        $renderedHtml = (string) ob_get_clean();

        $harnessPath = dirname(__DIR__, 2) . '/admin-ui/harness.html';
        $this->assertFileExists($harnessPath);
        $harnessHtml = (string) file_get_contents($harnessPath);

        $extract = static function (string $html): array {
            preg_match_all('/\bid="(ohc-[^"]+)"/', $html, $ids);
            preg_match_all('/\bname="(ohc_[^"]+)"/', $html, $names);
            preg_match_all('/\bdata-width="(\d+)"/', $html, $widths);
            $idList = array_values(array_unique($ids[1]));
            sort($idList);
            $nameList = array_values(array_unique($names[1]));
            sort($nameList);
            return [
                'ids' => $idList,
                'names' => $nameList,
                'widths' => $widths[1],
                'hasEmptySandbox' => str_contains($html, 'sandbox=""'),
            ];
        };

        $this->assertSame($extract($renderedHtml), $extract($harnessHtml));
    }

    public function testRenderPageDeniesUnauthorizedUsers(): void
    {
        $GLOBALS['__wp_current_user_can'] = false;
        $page = new ToolPage($this->runtime, new LegacyStyleEmitter(static fn (): int => 0));

        $this->expectException(RuntimeException::class);
        $page->renderPage();
    }
}
