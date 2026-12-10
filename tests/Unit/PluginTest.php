<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit;

use OxyHtmlConverter\Admin\ToolPage;
use OxyHtmlConverter\Css\PageCssIndex;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use OxyHtmlConverter\Plugin;
use OxyHtmlConverter\Tests\Unit\Import\FakeOxygenRuntime;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;
use ReflectionClass;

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
        $this->assertArrayHasKey('wp_ajax_oxy_html_unused_selectors_preview', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_unused_selectors_remove', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_ajax_oxy_html_unused_selectors_restore', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_abilities_api_categories_init', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('wp_abilities_api_init', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('breakdance_oxy_selectors_css', $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('update_option_' . PageCssIndex::OXYGEN_SELECTORS_OPTION_KEY, $GLOBALS['__test_wp_filters']);
        $this->assertArrayHasKey('add_option_' . PageCssIndex::OXYGEN_SELECTORS_OPTION_KEY, $GLOBALS['__test_wp_filters']);
        $this->assertArrayNotHasKey('added_post_meta', $GLOBALS['__test_wp_filters']);
        $this->assertArrayNotHasKey('updated_post_meta', $GLOBALS['__test_wp_filters']);
        $this->assertArrayNotHasKey('deleted_post_meta', $GLOBALS['__test_wp_filters']);
        $this->assertArrayNotHasKey('ohc_style_placement_transitions', $GLOBALS['__test_wp_filters']);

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
        $this->assertStringContainsString('HTML Importer for Oxygen:', $notices);
        $this->assertStringContainsString('Oxygen Builder 6.2.0 or newer is required (detected 6.1.3).', $notices);
        $this->assertStringContainsString('WordPress 6.9+', $notices);
        $this->assertStringContainsString('PHP 8.2+', $notices);
        $this->assertStringContainsString('Agents & MCP', $notices);
        $this->assertStringContainsString('0.9.x', $notices);
        $this->assertStringContainsString('Chromium-based browser', $notices);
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

    public function testDefersRuntimeUnsupportedCheckUntilAdminNoticesNotDuringBootstrap(): void
    {
        $runtime = new FakeOxygenRuntime();
        $runtime->supported = false;
        $runtime->unsupportedReason = 'Too early if called in plugins_loaded.';

        // Constructing Plugin during plugins_loaded MUST NOT evaluate unsupportedReason() (L2).
        new Plugin($runtime, null, null, new LegacyStyleEmitter(static fn (): int => 0));
        $this->assertSame(0, $runtime->unsupportedCheckCount);

        // Evaluated lazily only when admin_notices fires.
        ob_start();
        do_action('admin_notices');
        $notices = (string) ob_get_clean();
        $this->assertSame(1, $runtime->unsupportedCheckCount);
        $this->assertStringContainsString('Too early if called in plugins_loaded.', $notices);
    }

    public function testDetectsIncompatible09xProVersionAndAllows10Pro(): void
    {
        $plugin = new Plugin(new FakeOxygenRuntime(), null, null, new LegacyStyleEmitter(static fn (): int => 0));

        $this->assertFalse($plugin->isIncompatibleProActive(null, false));
        $this->assertTrue($plugin->isIncompatibleProActive('0.9.5', false));
        $this->assertTrue($plugin->isIncompatibleProActive(null, true));
        $this->assertFalse($plugin->isIncompatibleProActive('1.0.0', true));
        $this->assertFalse($plugin->isIncompatibleProActive('1.0.0-beta.1', true));
    }

    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testRendersWarningNoticeWhenLegacy09xProConstantIsDefined(): void
    {
        define('OXY_HTML_CONVERTER_PRO_VERSION', '0.9.4');

        $runtime = new FakeOxygenRuntime();
        $runtime->supported = true;
        new Plugin($runtime, null, null, new LegacyStyleEmitter(static fn (): int => 0));

        ob_start();
        do_action('admin_notices');
        $notices = (string) ob_get_clean();

        $this->assertStringContainsString('notice-warning', $notices);
        $this->assertStringContainsString('HTML Importer for Oxygen:', $notices);
        $this->assertStringContainsString('0.9.x version of the legacy Pro add-on', $notices);

        // Hidden for unauthorized users.
        $GLOBALS['__wp_current_user_can'] = false;
        ob_start();
        do_action('admin_notices');
        $this->assertSame('', (string) ob_get_clean());
    }

    public function testMirroredLazyGateConstantsMatchServiceConstants(): void
    {
        $pluginRef = new ReflectionClass(Plugin::class);

        $this->assertSame(LegacyStyleEmitter::PAGE_META_KEY, $pluginRef->getConstant('LEGACY_PAGE_META_KEY'));
        $this->assertSame(LegacyStyleEmitter::GLOBAL_OPTION_NAME, $pluginRef->getConstant('LEGACY_GLOBAL_OPTION_NAME'));
        $this->assertSame(LegacyStyleEmitter::DISMISSED_NOTICE_USER_META, $pluginRef->getConstant('LEGACY_DISMISSED_NOTICE_USER_META'));
        $this->assertSame(LegacyStyleEmitter::DISMISS_QUERY_ARG, $pluginRef->getConstant('LEGACY_DISMISS_QUERY_ARG'));
        $this->assertSame(LegacyStyleEmitter::DISMISS_AJAX_ACTION, $pluginRef->getConstant('LEGACY_DISMISS_AJAX_ACTION'));
        $this->assertSame(ToolPage::MENU_SLUG, $pluginRef->getConstant('TOOL_MENU_SLUG'));
        $this->assertSame(ToolPage::OXYGEN_SUBMENU_SLUG, $pluginRef->getConstant('TOOL_OXYGEN_SUBMENU_SLUG'));
        $this->assertSame(ToolPage::LEGACY_MENU_SLUG, $pluginRef->getConstant('TOOL_LEGACY_MENU_SLUG'));
        $this->assertSame(PageCssIndex::OXYGEN_SELECTORS_OPTION_KEY, $pluginRef->getConstant('OXYGEN_SELECTORS_OPTION_KEY'));
    }

    public function testBeforeDeletePostHookCleansUpJournalThroughPlugin(): void
    {
        $journal = new ImportJournal();
        $journal->savePending(99, 'deadbeef1234', 99, false);
        $GLOBALS['__wp_options'][ImportJournal::legacySnapshotOptionKey(99)] = '{"legacy":true}';

        new Plugin(new FakeOxygenRuntime(), $journal, null, new LegacyStyleEmitter(static fn (): int => 0));

        do_action('before_delete_post', 99);

        $this->assertNull($journal->read(99));
        $this->assertArrayNotHasKey(99, $journal->readPendingEntries());
        $this->assertArrayNotHasKey(ImportJournal::PENDING_OPTION_KEY, $GLOBALS['__wp_options']);
        $this->assertArrayNotHasKey(ImportJournal::legacySnapshotOptionKey(99), $GLOBALS['__wp_options']);
    }

    public function testBeforeDeletePostIsStaticCallableAndNoJournalPostDoesNotLoadImportService(): void
    {
        $result = $this->runIsolatedPluginScript(<<<'PHP'
            $GLOBALS['__wp_is_admin'] = true;
            $optionLookups = [];
            $GLOBALS['__wp_on_get_option'] = static function (string $key) use (&$optionLookups): void {
                $optionLookups[] = $key;
            };

            require $pluginRoot . '/oxygen-html-converter.php';
            do_action('plugins_loaded');
            do_action('init');

            $hooks = $GLOBALS['__test_wp_filters']['before_delete_post'][10] ?? [];
            $callback = $hooks[0]['callback'] ?? null;

            $optionLookups = [];
            do_action('before_delete_post', 404);

            echo json_encode([
                'isStaticCallable' => $callback === [\OxyHtmlConverter\Import\ImportJournal::class, 'handleBeforeDeletePost'],
                'optionLookups' => $optionLookups,
                'files' => $relativePluginFiles(),
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $this->assertTrue($result['isStaticCallable']);
        $this->assertSame([], $result['optionLookups'], 'Deleting a post without a journal must not read any wp_options.');
        $this->assertContains('src/Import/ImportJournal.php', $result['files']);
        $this->assertNotContains('src/Import/ImportService.php', $result['files']);
        $this->assertNotContains('src/Import/OxygenRuntime.php', $result['files']);
        $this->assertNotContains('src/Import/DialectSanitizer.php', $result['files']);
    }

    public function testFrontendBootEnqueuesLegacyGlobalStylesWhenOptionIsNotAutoloaded(): void
    {
        // 0.9.x saved this option without an autoload flag; WordPress 6.6+ stores large
        // values as "auto-off", so it is absent from wp_load_alloptions().
        $result = $this->runIsolatedPluginScript(<<<'PHP'
            $GLOBALS['__wp_is_admin'] = false;
            $GLOBALS['__wp_queried_object_id'] = 0;
            $GLOBALS['__wp_options']['oxy_html_converter_global_styles'] = wp_json_encode([
                'version' => 1,
                'styles' => [
                    ['cascadeOrder' => 10, 'css' => '.legacy-global { display: block; }'],
                ],
            ]);
            $GLOBALS['__wp_options_autoload']['oxy_html_converter_global_styles'] = false;

            require $pluginRoot . '/oxygen-html-converter.php';
            do_action('plugins_loaded');
            do_action('init');
            do_action('wp');
            do_action('wp_enqueue_scripts');

            echo json_encode([
                'inAllOptions' => array_key_exists('oxy_html_converter_global_styles', wp_load_alloptions()),
                'enqueuedStyles' => array_keys($GLOBALS['__wp_enqueued_styles']),
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $this->assertFalse($result['inAllOptions']);
        $this->assertContains('oxy-html-converter-global-styles', $result['enqueuedStyles']);
    }

    public function testFrontendBootDoesNotLoadImportAdminAjaxAbilitiesOrLegacyFiles(): void
    {
        $result = $this->runIsolatedPluginScript(<<<'PHP'
            $GLOBALS['__wp_is_admin'] = false;
            $GLOBALS['__wp_queried_object_id'] = 42;
            $optionLookups = [];
            $GLOBALS['__wp_on_get_option'] = static function (string $key) use (&$optionLookups): void {
                $optionLookups[] = $key;
            };

            require $pluginRoot . '/oxygen-html-converter.php';

            do_action('plugins_loaded');
            do_action('init');
            do_action('wp');
            do_action('wp_enqueue_scripts');
            ob_start();
            do_action('wp_head');
            do_action('wp_footer');
            $output = (string) ob_get_clean();

            echo json_encode([
                'files' => $relativePluginFiles(),
                'optionLookups' => $optionLookups,
                'output' => $output,
                'enqueuedStyles' => array_keys($GLOBALS['__wp_enqueued_styles']),
                'enqueuedScripts' => array_keys($GLOBALS['__wp_enqueued_scripts']),
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $files = $result['files'];
        $this->assertContains('oxygen-html-converter.php', $files);
        $this->assertContains('src/Plugin.php', $files);

        foreach ($files as $file) {
            $this->assertDoesNotMatchRegularExpression(
                '#^src/(Import|Admin|Ajax|Abilities|Legacy)/#',
                $file,
                'Front-end request must not load heavy/unused plugin class: ' . $file
            );
        }

        $this->assertSame(
            ['oxy_html_converter_global_styles'],
            array_values(array_unique($result['optionLookups'])),
            'Front-end boot may look up only the legacy global-styles option (it can be non-autoloaded).'
        );
        $this->assertSame('', $result['output']);
        $this->assertSame([], $result['enqueuedStyles']);
        $this->assertSame([], $result['enqueuedScripts']);
    }

    public function testFrontendBootAndPageCssFilterHitAndMissDoNotLoadImportAdminAjaxAbilitiesOrLegacyFiles(): void
    {
        $result = $this->runIsolatedPluginScript(<<<'PHP'
            $tmpUploads = sys_get_temp_dir() . '/ohc-boot-css-' . bin2hex(random_bytes(4));
            $cssBucket = $tmpUploads . '/oxygen/css';
            mkdir($cssBucket, 0775, true);
            $GLOBALS['__wp_upload_basedir'] = $tmpUploads;

            $index = [
                'v' => 1,
                'rev' => 'abcdef123456',
                'managed' => ['m-head', 'm-hero', 'm-other'],
                'classes' => ['ohc-head' => 'm-head', 'ohc-hero' => 'm-hero', 'ohc-other' => 'm-other'],
                'custom' => [],
                'keyframes' => [],
            ];
            $GLOBALS['__wp_options']['ohc_page_css_index'] = wp_json_encode($index);
            $GLOBALS['__wp_options_autoload']['ohc_page_css_index'] = false;
            $GLOBALS['__wp_options']['ohc_page_css_rev'] = 'abcdef123456';
            $GLOBALS['__wp_options_autoload']['ohc_page_css_rev'] = true;

            file_put_contents($cssBucket . '/oxy-selectors.json', (string) json_encode([
                ['id' => 'u-site', 'css' => '.site-nav{display:flex;}'],
                ['id' => 'm-hero', 'css' => '.ohc-hero{padding:24px;}'],
                ['id' => 'm-other', 'css' => '.ohc-other{margin:40px;}'],
                ['id' => 'm-head', 'css' => '.ohc-head{top:0;}'],
            ]));

            $tree42 = [
                'root' => [
                    'id' => 1,
                    'data' => ['type' => 'root', 'properties' => []],
                    'children' => [[
                        'id' => 2,
                        'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => ['m-hero']]]],
                        'children' => [],
                    ]],
                ],
            ];
            $GLOBALS['__wp_post_meta'][42]['_oxygen_data'] = (string) json_encode(['tree_json_string' => (string) json_encode($tree42)]);
            $GLOBALS['__wp_post_meta'][42]['_ohc_import_journal'] = (string) json_encode([
                'version' => 2,
                'status' => 'completed',
                'usedSelectors' => [['id' => 'm-hero', 'name' => 'ohc-hero']],
            ]);

            // Header post 7 is built only from classes, so Oxygen never lists it as rendered
            // (no generated post CSS); the plugin must still see that its tree was read.
            $tree7 = $tree42;
            $tree7['root']['children'][0]['data']['properties']['meta']['classes'] = ['m-head'];
            $GLOBALS['__wp_post_meta'][7]['_oxygen_data'] = (string) json_encode(['tree_json_string' => (string) json_encode($tree7)]);

            $GLOBALS['__wp_is_admin'] = false;
            $GLOBALS['__wp_is_singular'] = true;
            $GLOBALS['__wp_queried_object_id'] = 42;

            require $pluginRoot . '/oxygen-html-converter.php';
            do_action('plugins_loaded');
            do_action('init');
            do_action('wp');
            do_action('wp_enqueue_scripts');
            ob_start();
            do_action('wp_head');
            do_action('wp_footer');
            ob_end_clean();
            // What WordPress core does inside get_post_meta() when Oxygen loads the header and page trees.
            apply_filters('get_post_metadata', null, 7, '_oxygen_data', true);
            apply_filters('get_post_metadata', null, 42, '_oxygen_data', true);
            apply_filters('get_post_metadata', null, 99, '_thumbnail_id', true);
            $filesAfterBoot = $relativePluginFiles();

            $origTag = '<link rel="stylesheet" href="http://example.test/wp-content/uploads/oxygen/css/selectors.css?v=111122223333" />';

            $missOptionLookups = [];
            $GLOBALS['__wp_on_get_option'] = static function (string $key) use (&$missOptionLookups): void {
                $missOptionLookups[] = $key;
            };
            $missTag = apply_filters('breakdance_oxy_selectors_css', $origTag);
            $filesAfterMiss = $relativePluginFiles();
            $bundleCss = is_file($cssBucket . '/ohc-posts-7-42.css') ? (string) file_get_contents($cssBucket . '/ohc-posts-7-42.css') : '';

            $hitOptionLookups = [];
            $GLOBALS['__wp_on_get_option'] = static function (string $key) use (&$hitOptionLookups): void {
                $hitOptionLookups[] = $key;
            };
            @json_decode('{sentinel-invalid');
            $hitTag = apply_filters('breakdance_oxy_selectors_css', $origTag);
            $hitJsonErr = json_last_error();
            $filesAfterHit = $relativePluginFiles();

            foreach (glob($cssBucket . '/*') ?: [] as $f) {
                @unlink($f);
            }
            @rmdir($cssBucket);
            @rmdir($tmpUploads . '/oxygen');
            @rmdir($tmpUploads);

            echo json_encode([
                'filesAfterBoot' => $filesAfterBoot,
                'filesAfterMiss' => $filesAfterMiss,
                'filesAfterHit' => $filesAfterHit,
                'missOptionLookups' => $missOptionLookups,
                'hitOptionLookups' => $hitOptionLookups,
                'hitJsonErr' => $hitJsonErr,
                'missTag' => $missTag,
                'hitTag' => $hitTag,
                'bundleCss' => $bundleCss,
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $this->assertNotContains('src/Css/PageCssDelivery.php', $result['filesAfterBoot'], 'Delivery class must stay lazy until Oxygen calls the filter.');
        $this->assertStringContainsString('/ohc-posts-7-42.css?v=', $result['missTag']);
        $this->assertSame($result['missTag'], $result['hitTag']);
        $this->assertStringEndsWith('.site-nav{display:flex;}.ohc-hero{padding:24px;}.ohc-head{top:0;}', $result['bundleCss'], 'A header Oxygen does not list as rendered still gets its classes.');
        $this->assertStringNotContainsString('.ohc-other', $result['bundleCss']);

        $this->assertSame(['ohc_page_css_index'], $result['missOptionLookups'], 'Miss may read only ohc_page_css_index.');
        $this->assertSame([], $result['hitOptionLookups'], 'Hit must perform zero get_option() calls.');
        $this->assertSame(JSON_ERROR_SYNTAX, $result['hitJsonErr'], 'Hit must perform zero json_decode() calls.');

        foreach (['filesAfterBoot', 'filesAfterMiss', 'filesAfterHit'] as $stage) {
            foreach ($result[$stage] as $file) {
                $this->assertDoesNotMatchRegularExpression(
                    '#^src/(Import|Admin|Ajax|Abilities|Legacy)/#',
                    $file,
                    "Front-end {$stage} must not load heavy plugin class: {$file}"
                );
            }
        }
    }

    public function testFrontendBootLoadsLegacyEmitterOnlyWhenLegacyPageOrGlobalStylesExist(): void
    {
        $pageResult = $this->runIsolatedPluginScript(<<<'PHP'
            $GLOBALS['__wp_is_admin'] = false;
            $GLOBALS['__wp_queried_object_id'] = 42;
            $GLOBALS['__wp_post_meta'][42]['_oxy_html_converter_page_styles'] = wp_json_encode([
                'css' => '.legacy-hero { color: navy; }',
            ]);

            require $pluginRoot . '/oxygen-html-converter.php';
            do_action('plugins_loaded');
            do_action('init');
            do_action('wp');
            do_action('wp_enqueue_scripts');
            ob_start();
            do_action('wp_head');
            do_action('wp_footer');
            $output = (string) ob_get_clean();

            echo json_encode([
                'files' => $relativePluginFiles(),
                'output' => $output,
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $this->assertStringContainsString('oxy-html-converter-page-styles-inline-css', $pageResult['output']);
        $this->assertStringContainsString('.legacy-hero { color: navy; }', $pageResult['output']);
        $this->assertContains('src/Legacy/LegacyStyleEmitter.php', $pageResult['files']);
        foreach ($pageResult['files'] as $file) {
            $this->assertDoesNotMatchRegularExpression('#^src/(Import|Admin|Ajax|Abilities)/#', $file);
        }

        $globalResult = $this->runIsolatedPluginScript(<<<'PHP'
            $GLOBALS['__wp_is_admin'] = false;
            $GLOBALS['__wp_queried_object_id'] = 0;
            $GLOBALS['__wp_options']['oxy_html_converter_global_styles'] = wp_json_encode([
                'version' => 1,
                'styles' => [
                    ['cascadeOrder' => 10, 'css' => '.legacy-global { display: block; }'],
                ],
            ]);

            require $pluginRoot . '/oxygen-html-converter.php';
            do_action('plugins_loaded');
            do_action('init');
            do_action('wp');
            do_action('wp_enqueue_scripts');
            ob_start();
            do_action('wp_head');
            do_action('wp_footer');
            ob_end_clean();

            echo json_encode([
                'files' => $relativePluginFiles(),
                'enqueuedStyles' => array_keys($GLOBALS['__wp_enqueued_styles']),
                'inlineStyles' => $GLOBALS['__wp_inline_styles'],
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $this->assertContains('src/Legacy/LegacyStyleEmitter.php', $globalResult['files']);
        $this->assertContains('oxy-html-converter-global-styles', $globalResult['enqueuedStyles']);
        $this->assertStringContainsString(
            '.legacy-global { display: block; }',
            implode("\n", $globalResult['inlineStyles']['oxy-html-converter-global-styles'] ?? [])
        );
        foreach ($globalResult['files'] as $file) {
            $this->assertDoesNotMatchRegularExpression('#^src/(Import|Admin|Ajax|Abilities)/#', $file);
        }
    }

    public function testAdminAndAjaxContextsLoadOnlyNeededServicesOnDemand(): void
    {
        $result = $this->runIsolatedPluginScript(<<<'PHP'
            $GLOBALS['__wp_is_admin'] = true;
            $GLOBALS['__wp_current_user_can'] = true;
            $GLOBALS['__wp_check_ajax_referer'] = true;

            require $pluginRoot . '/oxygen-html-converter.php';
            do_action('plugins_loaded');
            do_action('init');
            do_action('admin_menu');
            do_action('admin_init');
            do_action('admin_enqueue_scripts', 'edit.php');

            $filesAfterNonToolAdmin = $relativePluginFiles();
            $menuSlugs = array_map(static fn (array $p): string => (string) ($p['menu_slug'] ?? ''), $GLOBALS['__wp_admin_pages']);

            do_action('admin_enqueue_scripts', 'tools_page_oxy-html-converter');
            $filesAfterToolAssets = $relativePluginFiles();
            $toolScripts = array_keys($GLOBALS['__wp_enqueued_scripts']);
            $toolStyles = array_keys($GLOBALS['__wp_enqueued_styles']);

            $toolPageEntry = $GLOBALS['__wp_admin_pages'][0] ?? null;
            ob_start();
            if (is_array($toolPageEntry) && is_callable($toolPageEntry['callback'] ?? null)) {
                ($toolPageEntry['callback'])();
            }
            $toolPageHtml = (string) ob_get_clean();
            $filesAfterToolRender = $relativePluginFiles();

            do_action('wp_ajax_oxy_html_site_info');
            $siteInfoResponse = $GLOBALS['__wp_send_json_last'];
            $filesAfterSiteInfoAjax = $relativePluginFiles();

            $GLOBALS['__wp_post_meta'][88]['_ohc_import_journal'] = wp_json_encode([
                'version' => 2,
                'status' => 'completed',
                'importId' => 'abc123',
            ]);
            do_action('before_delete_post', 88);
            $journalRemaining = $GLOBALS['__wp_post_meta'][88]['_ohc_import_journal'] ?? null;
            $filesAfterDeletePost = $relativePluginFiles();

            echo json_encode([
                'menuSlugs' => $menuSlugs,
                'filesAfterNonToolAdmin' => $filesAfterNonToolAdmin,
                'filesAfterToolAssets' => $filesAfterToolAssets,
                'toolScripts' => $toolScripts,
                'toolStyles' => $toolStyles,
                'toolPageHasAppRoot' => str_contains($toolPageHtml, 'id="ohc-app"'),
                'filesAfterToolRender' => $filesAfterToolRender,
                'siteInfoSuccess' => $siteInfoResponse['success'] ?? false,
                'siteInfoKeys' => array_keys($siteInfoResponse['data'] ?? []),
                'filesAfterSiteInfoAjax' => $filesAfterSiteInfoAjax,
                'journalRemaining' => $journalRemaining,
                'filesAfterDeletePost' => $filesAfterDeletePost,
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $this->assertContains(ToolPage::MENU_SLUG, $result['menuSlugs']);
        $this->assertNotContains('src/Admin/ToolPage.php', $result['filesAfterNonToolAdmin']);
        $this->assertNotContains('src/Import/ImportService.php', $result['filesAfterNonToolAdmin']);
        $this->assertNotContains('src/Import/DialectSanitizer.php', $result['filesAfterNonToolAdmin']);
        $this->assertNotContains('src/Ajax/ImportController.php', $result['filesAfterNonToolAdmin']);
        $this->assertNotContains('src/Abilities/ImportAbilities.php', $result['filesAfterNonToolAdmin']);

        $this->assertContains('src/Admin/ToolPage.php', $result['filesAfterToolAssets']);
        $this->assertContains('oxy-html-converter-admin', $result['toolStyles']);
        $this->assertContains('oxy-html-converter-admin', $result['toolScripts']);
        $this->assertContains('oxy-html-converter-sandbox', $result['toolScripts']);
        $this->assertContains('oxy-html-converter-report', $result['toolScripts']);
        $this->assertNotContains('src/Import/ImportService.php', $result['filesAfterToolAssets']);
        $this->assertNotContains('src/Import/DialectSanitizer.php', $result['filesAfterToolAssets']);

        $this->assertTrue($result['toolPageHasAppRoot']);
        $this->assertNotContains('src/Import/ImportService.php', $result['filesAfterToolRender']);
        $this->assertNotContains('src/Import/DialectSanitizer.php', $result['filesAfterToolRender']);

        $this->assertTrue($result['siteInfoSuccess']);
        $this->assertContains('breakpoints', $result['siteInfoKeys']);
        $this->assertContains('cssPrefix', $result['siteInfoKeys']);
        $this->assertContains('src/Ajax/ImportController.php', $result['filesAfterSiteInfoAjax']);
        $this->assertContains('src/Import/OxygenRuntime.php', $result['filesAfterSiteInfoAjax']);
        $this->assertNotContains('src/Import/ImportService.php', $result['filesAfterSiteInfoAjax']);
        $this->assertNotContains('src/Import/DialectSanitizer.php', $result['filesAfterSiteInfoAjax']);

        $this->assertNull($result['journalRemaining']);
        $this->assertContains('src/Import/ImportJournal.php', $result['filesAfterDeletePost']);
        $this->assertNotContains('src/Import/ImportService.php', $result['filesAfterDeletePost']);
        $this->assertNotContains('src/Import/DialectSanitizer.php', $result['filesAfterDeletePost']);
    }

    public function testAbilitiesRegisterOnApiInitAndBuildImportServiceOnceOnExecution(): void
    {
        $result = $this->runIsolatedPluginScript(<<<'PHP'
            $GLOBALS['__wp_is_admin'] = false;
            $GLOBALS['__wp_current_user_can'] = true;
            require_once $pluginRoot . '/tests/Unit/Abilities/ability-stubs.php';

            require $pluginRoot . '/oxygen-html-converter.php';
            do_action('plugins_loaded');
            do_action('init');
            $filesAfterBoot = $relativePluginFiles();

            do_action('wp_abilities_api_categories_init');
            do_action('wp_abilities_api_init');
            $filesAfterAbilitiesInit = $relativePluginFiles();

            $plugin = \OxyHtmlConverter\Plugin::getInstance();
            $pluginServiceProp = new ReflectionProperty($plugin, 'importService');
            $serviceBeforeExec = $pluginServiceProp->getValue($plugin);

            $listDef = $GLOBALS['__wp_registered_abilities']['oxygen-html-converter/list-unused-classes'] ?? null;
            $exec1 = is_array($listDef) ? ($listDef['execute_callback'])([]) : null;
            $serviceAfterFirstExec = $pluginServiceProp->getValue($plugin);
            $firstObjectId = is_object($serviceAfterFirstExec) ? spl_object_id($serviceAfterFirstExec) : null;

            $exec2 = is_array($listDef) ? ($listDef['execute_callback'])([]) : null;
            $serviceAfterSecondExec = $pluginServiceProp->getValue($plugin);
            $secondObjectId = is_object($serviceAfterSecondExec) ? spl_object_id($serviceAfterSecondExec) : null;

            $abilitiesProp = new ReflectionProperty($plugin, 'abilities');
            $abilitiesInstance = $abilitiesProp->getValue($plugin);
            $abilitiesServiceProp = new ReflectionProperty($abilitiesInstance, 'importService');
            $abilitiesServiceObjectId = is_object($abilitiesServiceProp->getValue($abilitiesInstance))
                ? spl_object_id($abilitiesServiceProp->getValue($abilitiesInstance))
                : null;

            echo json_encode([
                'filesAfterBoot' => $filesAfterBoot,
                'filesAfterAbilitiesInit' => $filesAfterAbilitiesInit,
                'filesAfterExec' => $relativePluginFiles(),
                'categories' => array_keys($GLOBALS['__wp_registered_ability_categories'] ?? []),
                'abilities' => array_keys($GLOBALS['__wp_registered_abilities'] ?? []),
                'serviceBeforeExecIsNull' => $serviceBeforeExec === null,
                'firstObjectId' => $firstObjectId,
                'secondObjectId' => $secondObjectId,
                'abilitiesServiceObjectId' => $abilitiesServiceObjectId,
                'exec1IsWpError' => $exec1 instanceof WP_Error,
                'exec2IsWpError' => $exec2 instanceof WP_Error,
            ], JSON_UNESCAPED_SLASHES);
        PHP);

        $this->assertNotContains('src/Abilities/ImportAbilities.php', $result['filesAfterBoot']);
        $this->assertNotContains('src/Import/ImportService.php', $result['filesAfterBoot']);

        $this->assertContains('oxygen-html-converter', $result['categories']);
        $this->assertContains('oxygen-html-converter/import-compiled', $result['abilities']);
        $this->assertContains('oxygen-html-converter/undo-import', $result['abilities']);
        $this->assertContains('oxygen-html-converter/list-unused-classes', $result['abilities']);
        $this->assertContains('oxygen-html-converter/remove-unused-classes', $result['abilities']);

        // Registering abilities loads ImportAbilities, NOT ImportService or DialectSanitizer.
        $this->assertContains('src/Abilities/ImportAbilities.php', $result['filesAfterAbilitiesInit']);
        $this->assertNotContains('src/Import/ImportService.php', $result['filesAfterAbilitiesInit']);
        $this->assertNotContains('src/Import/DialectSanitizer.php', $result['filesAfterAbilitiesInit']);
        $this->assertTrue($result['serviceBeforeExecIsNull']);

        // Executing an ability builds ImportService once and reuses the exact same instance.
        $this->assertContains('src/Import/ImportService.php', $result['filesAfterExec']);
        $this->assertContains('src/Import/DialectSanitizer.php', $result['filesAfterExec']);
        $this->assertIsInt($result['firstObjectId']);
        $this->assertSame($result['firstObjectId'], $result['secondObjectId']);
        $this->assertSame($result['firstObjectId'], $result['abilitiesServiceObjectId']);
        // Runtime is unsupported in the bare stub environment, so executeListUnusedClasses returns WP_Error cleanly.
        $this->assertTrue($result['exec1IsWpError']);
        $this->assertTrue($result['exec2IsWpError']);
    }

    /**
     * Run a PHP snippet in a clean subprocess without Composer's autoloader so
     * `get_included_files()` reflects exact production plugin autoloading.
     *
     * @return array<string, mixed>
     */
    private function runIsolatedPluginScript(string $body): array
    {
        $pluginRoot = dirname(__DIR__, 2);
        $exportedRoot = var_export($pluginRoot, true);

        $script = <<<PHP
<?php
declare(strict_types=1);

\$pluginRoot = {$exportedRoot};

define('ABSPATH', '/tmp/wp-stub/');
define('OBJECT', 'OBJECT');

class WP_Post {
    public int \$ID = 0;
    public string \$post_type = 'page';
    public string \$post_status = 'publish';
    public string \$post_title = '';
}
class WP_Error {
    public function __construct(private readonly string \$message = '') {}
    public function get_error_message(): string { return \$this->message; }
}

\$GLOBALS['__test_wp_filters'] = [];
\$GLOBALS['__wp_is_admin'] = false;
\$GLOBALS['__wp_current_user_can'] = true;
\$GLOBALS['__wp_current_user_id'] = 1;
\$GLOBALS['__wp_queried_object_id'] = 0;
\$GLOBALS['__wp_options'] = [];
\$GLOBALS['__wp_options_autoload'] = [];
\$GLOBALS['__wp_post_meta'] = [];
\$GLOBALS['__wp_user_meta'] = [];
\$GLOBALS['__wp_admin_pages'] = [];
\$GLOBALS['__wp_enqueued_styles'] = [];
\$GLOBALS['__wp_registered_styles'] = [];
\$GLOBALS['__wp_inline_styles'] = [];
\$GLOBALS['__wp_enqueued_scripts'] = [];
\$GLOBALS['__wp_localized_scripts'] = [];
\$GLOBALS['__wp_check_ajax_referer'] = true;
\$GLOBALS['__wp_send_json_last'] = null;
\$GLOBALS['__wp_on_get_option'] = null;

function plugin_dir_path(string \$file): string { return rtrim(dirname(\$file), '/') . '/'; }
function plugin_dir_url(string \$file): string { return 'http://example.test/wp-content/plugins/oxygen-html-converter/'; }
function plugin_basename(string \$file): string { return 'oxygen-html-converter/oxygen-html-converter.php'; }
function load_plugin_textdomain(string \$domain, \$deprecated = false, string \$path = ''): bool { return true; }
// Untyped callback like real WordPress: a `callable` type hint would autoload the class of a static callable at registration time.
function add_filter(string \$tag, mixed \$cb, int \$priority = 10, int \$accepted_args = 1): bool {
    \$GLOBALS['__test_wp_filters'][\$tag][\$priority][] = ['callback' => \$cb, 'accepted_args' => \$accepted_args];
    return true;
}
function add_action(string \$tag, mixed \$cb, int \$priority = 10, int \$accepted_args = 1): bool {
    return add_filter(\$tag, \$cb, \$priority, \$accepted_args);
}
function has_filter(string \$tag, mixed \$callback = false): bool {
    return !empty(\$GLOBALS['__test_wp_filters'][\$tag]);
}
function do_action(string \$tag, mixed ...\$args): void {
    if (empty(\$GLOBALS['__test_wp_filters'][\$tag])) {
        return;
    }
    ksort(\$GLOBALS['__test_wp_filters'][\$tag]);
    foreach (\$GLOBALS['__test_wp_filters'][\$tag] as \$callbacks) {
        foreach (\$callbacks as \$item) {
            \$params = array_slice(\$args, 0, max(0, (int) \$item['accepted_args']));
            (\$item['callback'])(...\$params);
        }
    }
}
function apply_filters(string \$tag, mixed \$value, mixed ...\$args): mixed {
    if (empty(\$GLOBALS['__test_wp_filters'][\$tag])) {
        return \$value;
    }
    ksort(\$GLOBALS['__test_wp_filters'][\$tag]);
    foreach (\$GLOBALS['__test_wp_filters'][\$tag] as \$callbacks) {
        foreach (\$callbacks as \$item) {
            \$params = array_slice(array_merge([\$value], \$args), 0, max(1, (int) \$item['accepted_args']));
            \$value = (\$item['callback'])(...\$params);
        }
    }
    return \$value;
}
function is_admin(): bool { return !empty(\$GLOBALS['__wp_is_admin']); }
function is_singular(): bool { return !empty(\$GLOBALS['__wp_is_singular']); }
function wp_upload_dir(): array { return ['basedir' => (string) (\$GLOBALS['__wp_upload_basedir'] ?? '')]; }
function current_user_can(string \$cap, mixed ...\$args): bool { return (bool) \$GLOBALS['__wp_current_user_can']; }
function get_current_user_id(): int { return (int) \$GLOBALS['__wp_current_user_id']; }
function get_queried_object_id(): int { return (int) \$GLOBALS['__wp_queried_object_id']; }
function wp_load_alloptions(): array {
    \$all = [];
    foreach (\$GLOBALS['__wp_options'] as \$k => \$v) {
        if (!isset(\$GLOBALS['__wp_options_autoload'][\$k]) || \$GLOBALS['__wp_options_autoload'][\$k] === true) {
            \$all[\$k] = \$v;
        }
    }
    return \$all;
}
function get_option(string \$key, mixed \$default = false): mixed {
    if (is_callable(\$GLOBALS['__wp_on_get_option'])) {
        (\$GLOBALS['__wp_on_get_option'])(\$key);
    }
    return \$GLOBALS['__wp_options'][\$key] ?? \$default;
}
function delete_option(string \$key): bool {
    unset(\$GLOBALS['__wp_options'][\$key], \$GLOBALS['__wp_options_autoload'][\$key]);
    return true;
}
function get_post_meta(int \$postId, string \$key = '', bool \$single = false): mixed {
    \$meta = \$GLOBALS['__wp_post_meta'][\$postId] ?? [];
    if (\$key === '') { return \$meta; }
    if (!array_key_exists(\$key, \$meta)) { return \$single ? '' : []; }
    return \$single ? \$meta[\$key] : [\$meta[\$key]];
}
function delete_post_meta(int \$postId, string \$key): bool {
    unset(\$GLOBALS['__wp_post_meta'][\$postId][\$key]);
    return true;
}
function get_user_meta(int \$userId, string \$key = '', bool \$single = false): mixed {
    \$meta = \$GLOBALS['__wp_user_meta'][\$userId] ?? [];
    if (\$key === '') { return \$meta; }
    if (!array_key_exists(\$key, \$meta)) { return \$single ? '' : []; }
    return \$single ? \$meta[\$key] : [\$meta[\$key]];
}
function __(string \$text, ?string \$domain = null): string { return \$text; }
function _n(string \$single, string \$plural, int \$number, ?string \$domain = null): string { return \$number === 1 ? \$single : \$plural; }
function esc_html(string \$text): string { return htmlspecialchars(\$text, ENT_QUOTES, 'UTF-8'); }
function esc_html__(string \$text, ?string \$domain = null): string { return esc_html(\$text); }
function esc_attr__(string \$text, ?string \$domain = null): string { return esc_attr(\$text); }
function esc_attr(string \$text): string { return htmlspecialchars(\$text, ENT_QUOTES, 'UTF-8'); }
function esc_url(string \$url): string { return \$url; }
function sanitize_text_field(mixed \$str): string { return is_string(\$str) ? trim(\$str) : ''; }
function sanitize_key(string \$key): string { return (string) preg_replace('/[^a-z0-9_\-]/', '', strtolower(\$key)); }
function wp_unslash(mixed \$val): mixed { return is_string(\$val) ? stripslashes(\$val) : \$val; }
function wp_json_encode(mixed \$value, int \$flags = 0, int \$depth = 512): string|false { return json_encode(\$value, \$flags, \$depth); }
function absint(mixed \$val): int { return abs((int) \$val); }
function admin_url(string \$path = ''): string { return 'http://example.test/wp-admin/' . ltrim(\$path, '/'); }
function wp_create_nonce(string|int \$action = -1): string { return 'test-nonce'; }
function add_management_page(string \$page_title, string \$menu_title, string \$capability, string \$menu_slug, mixed \$callback = ''): string {
    \$GLOBALS['__wp_admin_pages'][] = compact('page_title', 'menu_title', 'capability', 'menu_slug', 'callback');
    return 'tools_page_' . \$menu_slug;
}
function add_submenu_page(string \$parent_slug, string \$page_title, string \$menu_title, string \$capability, string \$menu_slug, mixed \$callback = ''): string {
    \$GLOBALS['__wp_admin_pages'][] = compact('parent_slug', 'page_title', 'menu_title', 'capability', 'menu_slug', 'callback');
    return \$parent_slug . '_page_' . \$menu_slug;
}
function wp_register_style(string \$handle, string|false \$src = '', array \$deps = [], mixed \$ver = false): bool {
    \$GLOBALS['__wp_registered_styles'][\$handle] = compact('src', 'deps', 'ver');
    return true;
}
function wp_enqueue_style(string \$handle, string|false \$src = '', array \$deps = [], mixed \$ver = false): void {
    \$GLOBALS['__wp_enqueued_styles'][\$handle] = compact('src', 'deps', 'ver');
}
function wp_add_inline_style(string \$handle, string \$data): bool {
    \$GLOBALS['__wp_inline_styles'][\$handle][] = \$data;
    return true;
}
function wp_enqueue_script(string \$handle, string \$src = '', array \$deps = [], mixed \$ver = false, bool \$in_footer = false): void {
    \$GLOBALS['__wp_enqueued_scripts'][\$handle] = compact('src', 'deps', 'ver', 'in_footer');
}
function wp_localize_script(string \$handle, string \$object_name, array \$l10n): bool {
    \$GLOBALS['__wp_localized_scripts'][\$handle] = compact('object_name', 'l10n');
    return true;
}
function check_ajax_referer(string|int \$action = -1, string|false \$query_arg = false, bool \$stop = true): bool {
    return (bool) \$GLOBALS['__wp_check_ajax_referer'];
}
function wp_send_json_success(mixed \$data = null, ?int \$status_code = null): void {
    \$GLOBALS['__wp_send_json_last'] = ['success' => true, 'data' => \$data, 'status_code' => \$status_code];
}
function wp_send_json_error(mixed \$data = null, ?int \$status_code = null): void {
    \$GLOBALS['__wp_send_json_last'] = ['success' => false, 'data' => \$data, 'status_code' => \$status_code];
}

\$relativePluginFiles = static function () use (\$pluginRoot): array {
    \$prefix = rtrim(str_replace('\\\\', '/', \$pluginRoot), '/') . '/';
    \$out = [];
    foreach (get_included_files() as \$file) {
        \$norm = str_replace('\\\\', '/', \$file);
        if (str_starts_with(\$norm, \$prefix)) {
            \$out[] = substr(\$norm, strlen(\$prefix));
        }
    }
    return \$out;
};

{$body}
PHP;

        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];

        $proc = proc_open([PHP_BINARY], $descriptors, $pipes, $pluginRoot);
        $this->assertIsResource($proc, 'Failed to spawn isolated PHP process.');

        fwrite($pipes[0], $script);
        fclose($pipes[0]);

        $stdout = (string) stream_get_contents($pipes[1]);
        fclose($pipes[1]);
        $stderr = (string) stream_get_contents($pipes[2]);
        fclose($pipes[2]);

        $exitCode = proc_close($proc);

        $this->assertSame(0, $exitCode, 'Isolated PHP process failed: ' . $stderr . "\nSTDOUT: " . $stdout);
        $decoded = json_decode($stdout, true);
        $this->assertIsArray($decoded, 'Invalid JSON from isolated PHP process: ' . $stdout . "\nSTDERR: " . $stderr);

        return $decoded;
    }
}
