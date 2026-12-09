<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Legacy;

use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use PHPUnit\Framework\TestCase;

final class LegacyStyleEmitterTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        remove_all_filters();
        $_GET = [];
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_post_meta'] = [];
        $GLOBALS['__wp_enqueued_styles'] = [];
        $GLOBALS['__wp_registered_styles'] = [];
        $GLOBALS['__wp_inline_styles'] = [];
        $GLOBALS['__wp_current_user_can'] = true;
    }

    protected function tearDown(): void
    {
        $_GET = [];
        remove_all_filters();
        parent::tearDown();
    }

    public function testDoesNotEmitStylesOrNoticeWhenNoLegacyDataExists(): void
    {
        $emitter = new LegacyStyleEmitter();

        $this->assertFalse($emitter->hasLegacyData());
        $this->assertSame(0, $emitter->countLegacyPages());

        $emitter->enqueueGlobalStyles();
        $this->assertSame([], $GLOBALS['__wp_enqueued_styles']);

        $_GET['post'] = '12';
        ob_start();
        $emitter->printPageScopedStyles();
        $this->assertSame('', (string) ob_get_clean());

        ob_start();
        $emitter->renderAdminNotice();
        $this->assertSame('', (string) ob_get_clean());
    }

    public function testEmitsGlobalStylesInCascadeOrderWithClosingStyleNeutralized(): void
    {
        $GLOBALS['__wp_options'][LegacyStyleEmitter::GLOBAL_OPTION_NAME] = wp_json_encode([
            'version' => 1,
            'styles' => [
                ['cascadeOrder' => 200, 'css' => '.second { color: blue; }</style><script>alert(1)</script>'],
                ['cascadeOrder' => 100, 'css' => '.first { color: red; }'],
            ],
        ]);

        $emitter = new LegacyStyleEmitter();
        $this->assertTrue($emitter->hasGlobalStyles());

        $emitter->enqueueGlobalStyles();

        $this->assertArrayHasKey('oxy-html-converter-global-styles', $GLOBALS['__wp_enqueued_styles']);
        $inline = implode("\n", $GLOBALS['__wp_inline_styles']['oxy-html-converter-global-styles'] ?? []);
        $this->assertStringContainsString('.first { color: red; }', $inline);
        $this->assertLessThan(strpos($inline, '.second'), strpos($inline, '.first'));
        $this->assertStringNotContainsString('</style>', $inline);
        $this->assertStringContainsString('<\/style>', $inline);
    }

    public function testPrintsPageScopedStylesAndAdminNoticeForLegacyPages(): void
    {
        $GLOBALS['__wp_post_meta'][42][LegacyStyleEmitter::PAGE_META_KEY] = wp_slash(
            (string) wp_json_encode(['css' => '.legacy-box { padding: 12px; }</style>'])
        );

        $emitter = new LegacyStyleEmitter();
        $this->assertTrue($emitter->hasLegacyData());
        $this->assertSame(1, $emitter->countLegacyPages());

        $_GET['post_id'] = '42';
        ob_start();
        $emitter->printPageScopedStyles();
        $printed = (string) ob_get_clean();

        $this->assertStringContainsString('id="oxy-html-converter-page-styles-inline-css"', $printed);
        $this->assertStringContainsString('.legacy-box { padding: 12px; }<\/style>', $printed);

        ob_start();
        $emitter->renderAdminNotice();
        $notice = (string) ob_get_clean();

        $this->assertStringContainsString('notice-info', $notice);
        $this->assertStringContainsString('1 page', $notice);
        $this->assertStringContainsString('Keep this plugin active', $notice);
    }

    public function testRegisterHooksSkipsGlobalEnqueueWhenNoGlobalOptionExists(): void
    {
        $emitter = new LegacyStyleEmitter();
        $emitter->registerHooks();

        $this->assertArrayNotHasKey('wp_enqueue_scripts', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_footer', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('admin_notices', $GLOBALS['__test_wp_filters']);
    }
}
