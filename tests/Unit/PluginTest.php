<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit;

use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use OxyHtmlConverter\Plugin;
use OxyHtmlConverter\Tests\Unit\Import\FakeOxygenRuntime;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/Import/stubs.php';

final class PluginTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        remove_all_filters();
        Plugin::resetInstance();
        $GLOBALS['__wp_current_user_can'] = true;
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_post_meta'] = [];
    }

    protected function tearDown(): void
    {
        Plugin::resetInstance();
        remove_all_filters();
        parent::tearDown();
    }

    public function testRegistersCoreHooksWithoutRuntimeErrorWhenSupported(): void
    {
        $runtime = new FakeOxygenRuntime();
        $runtime->supported = true;

        new Plugin($runtime, null, null, new LegacyStyleEmitter(static fn (): int => 0));

        $this->assertArrayHasKey('before_delete_post', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('admin_menu', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('admin_enqueue_scripts', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_import_compiled', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_undo_import', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_search_targets', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_site_info', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_abilities_api_categories_init', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_abilities_api_init', $GLOBALS['__test_wp_filters']);

        // Only LegacyStyleEmitter registers an admin_notices callback; no unsupported-runtime notice emitted.
        ob_start();
        do_action('admin_notices');
        $notices = (string) ob_get_clean();
        $this->assertSame('', $notices);
    }

    public function testDisplaysClearAdminNoticeWhenRuntimeIsUnsupported(): void
    {
        $runtime = new FakeOxygenRuntime();
        $runtime->supported = false;
        $runtime->unsupportedReason = 'Oxygen Builder 6.2.0 or newer is required (detected 6.1.3).';

        new Plugin($runtime, null, null, new LegacyStyleEmitter(static fn (): int => 0));

        ob_start();
        do_action('admin_notices');
        $notices = (string) ob_get_clean();

        $this->assertStringContainsString('notice-error', $notices);
        $this->assertStringContainsString('Oxygen Builder 6.2.0 or newer is required (detected 6.1.3).', $notices);
    }

    public function testHidesUnsupportedNoticeFromUsersWithoutRequiredCapability(): void
    {
        $runtime = new FakeOxygenRuntime();
        $runtime->supported = false;
        $runtime->unsupportedReason = 'Agents & MCP disabled.';

        add_filter('oxy_html_converter_required_capability', static fn (): string => 'edit_pages');
        $GLOBALS['__wp_current_user_can'] = static fn (string $cap): bool => $cap !== 'edit_pages';

        new Plugin($runtime, null, null, new LegacyStyleEmitter(static fn (): int => 0));

        ob_start();
        do_action('admin_notices');
        $notices = (string) ob_get_clean();

        $this->assertSame('', $notices);
    }
}
