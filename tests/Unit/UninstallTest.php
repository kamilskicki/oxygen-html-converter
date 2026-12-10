<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit;

use OxyHtmlConverter\Css\PageCssIndex;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;
use OxyHtmlConverter\PluginStorage;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

final class UninstallTest extends TestCase
{
    public function testPluginStorageInventoryCoversAllOwned10And09xKeys(): void
    {
        // 1.0+ keys.
        $this->assertContains(ImportJournal::PENDING_OPTION_KEY, PluginStorage::OPTIONS);
        $this->assertContains(ImportJournal::SELECTOR_REGISTRY_OPTION_KEY, PluginStorage::OPTIONS);
        $this->assertContains(ImportJournal::VARIABLE_REGISTRY_OPTION_KEY, PluginStorage::OPTIONS);
        $this->assertContains(ImportJournal::CLEANUP_SNAPSHOT_OPTION_KEY, PluginStorage::OPTIONS);
        $this->assertContains(PageCssIndex::INDEX_OPTION_KEY, PluginStorage::OPTIONS);
        $this->assertContains(PageCssIndex::REV_OPTION_KEY, PluginStorage::OPTIONS);
        $this->assertContains(ImportJournal::LEGACY_SNAPSHOT_OPTION_PREFIX, PluginStorage::OPTION_PREFIXES);
        $this->assertContains(ImportJournal::META_KEY, PluginStorage::POST_META_KEYS);
        $this->assertContains(LegacyStyleEmitter::DISMISSED_NOTICE_USER_META, PluginStorage::USER_META_KEYS);
        $this->assertContains(ImportService::IDEMPOTENCY_TRANSIENT_PREFIX, PluginStorage::TRANSIENT_PREFIXES);

        // 0.9.x legacy keys.
        $this->assertContains(LegacyStyleEmitter::GLOBAL_OPTION_NAME, PluginStorage::OPTIONS);
        $this->assertContains('oxy_html_converter_site_kit_manifests', PluginStorage::OPTIONS);
        $this->assertContains('oxy_html_converter_class_mode', PluginStorage::OPTIONS);
        $this->assertContains('oxy_html_converter_element_mapping_mode', PluginStorage::OPTIONS);
        $this->assertContains('oxy_html_converter_heuristics', PluginStorage::OPTIONS);
        $this->assertContains('oxy_html_converter_brand_library', PluginStorage::OPTIONS);
        $this->assertContains('oxy_html_converter_cache_refresh_notice', PluginStorage::OPTIONS);

        $this->assertContains(LegacyStyleEmitter::PAGE_META_KEY, PluginStorage::POST_META_KEYS);
        $this->assertContains('_oxy_html_converter_import_manifest', PluginStorage::POST_META_KEYS);
        $this->assertContains('_oxy_html_converter_previous_oxygen_data', PluginStorage::POST_META_KEYS);

        // Never list Oxygen-owned keys.
        $this->assertNotContains('_oxygen_data', PluginStorage::POST_META_KEYS);
        $this->assertNotContains('breakdance_global_settings_json', PluginStorage::OPTIONS);
    }

    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testUninstallRemovesAllPluginOwnedStorageAndPreservesOxygenContent(): void
    {
        $GLOBALS['__wp_is_multisite'] = false;
        $GLOBALS['__wp_options'] = [
            // Oxygen-owned options (MUST survive).
            'breakdance_global_settings_json' => '{"selectors":[{"id":"s1"}]}',
            'oxygen_selectors_custom' => '{"keep":true}',
            // Prefixed 1.0 snapshot + idempotency transients (MUST be deleted).
            'ohc_import_snapshot_abc123' => '{"tree":{}}',
            '_transient_ohc_import_idem_deadbeef' => ['postId' => 42],
            '_transient_timeout_ohc_import_idem_deadbeef' => 1900000000,
        ];
        foreach (PluginStorage::OPTIONS as $opt) {
            $GLOBALS['__wp_options'][$opt] = 'legacy-or-current-value';
        }

        $GLOBALS['__wp_post_meta'] = [
            42 => [
                '_oxygen_data' => '{"root":{"id":1,"children":[]}}',
                '_edit_lock' => '12345:1',
            ],
        ];
        foreach (PluginStorage::POST_META_KEYS as $metaKey) {
            $GLOBALS['__wp_post_meta'][42][$metaKey] = 'owned-meta-value';
        }

        $GLOBALS['__wp_user_meta'] = [
            1 => [
                'nickname' => 'admin',
            ],
            2 => [
                'nickname' => 'editor',
            ],
        ];
        foreach (PluginStorage::USER_META_KEYS as $uKey) {
            $GLOBALS['__wp_user_meta'][1][$uKey] = '1';
            $GLOBALS['__wp_user_meta'][2][$uKey] = '1';
        }

        // Fake $wpdb supporting LIKE DELETE on wp_options.
        $GLOBALS['wpdb'] = new class () {
            public string $options = 'wp_options';

            public function esc_like(string $text): string
            {
                return addcslashes($text, '_%\\');
            }

            public function prepare(string $query, string ...$args): string
            {
                $i = 0;
                return (string) preg_replace_callback('/%s/', static function () use ($args, &$i): string {
                    return "'" . ($args[$i++] ?? '') . "'";
                }, $query);
            }

            public function query(string $sql): int
            {
                if (preg_match("/LIKE '([^']+)'/", $sql, $m) !== 1) {
                    return 0;
                }
                $pattern = stripslashes(rtrim($m[1], '%'));
                $deleted = 0;
                foreach (array_keys($GLOBALS['__wp_options']) as $name) {
                    if (str_starts_with((string) $name, $pattern)) {
                        unset($GLOBALS['__wp_options'][$name]);
                        $deleted++;
                    }
                }
                return $deleted;
            }
        };

        $tmpUploads = sys_get_temp_dir() . '/ohc-uninstall-css-' . bin2hex(random_bytes(4));
        $cssBucket = $tmpUploads . '/oxygen/css';
        mkdir($cssBucket, 0775, true);
        file_put_contents($cssBucket . '/selectors.css', '.site-keep{color:#000;}');
        file_put_contents($cssBucket . '/oxy-selectors.json', '[{"id":"u1","css":".site-keep{color:#000;}"}]');
        file_put_contents($cssBucket . '/ohc-site.css', '/*ohc:' . str_repeat('a', 32) . '*/.site-keep{color:#000;}');
        file_put_contents($cssBucket . '/ohc-post-42.css', '/*ohc:' . str_repeat('b', 32) . '*/.ohc-x{}');
        file_put_contents($cssBucket . '/ohc-posts-10-42.css', '/*ohc:' . str_repeat('c', 32) . '*/.ohc-x{}');
        $GLOBALS['__wp_upload_basedir'] = $tmpUploads;

        define('WP_UNINSTALL_PLUGIN', true);
        require dirname(__DIR__, 2) . '/uninstall.php';

        // Every plugin-owned option, prefixed option, and transient is gone.
        foreach (PluginStorage::OPTIONS as $opt) {
            $this->assertArrayNotHasKey($opt, $GLOBALS['__wp_options'], 'Option not deleted: ' . $opt);
        }
        $this->assertArrayNotHasKey('ohc_import_snapshot_abc123', $GLOBALS['__wp_options']);
        $this->assertArrayNotHasKey('_transient_ohc_import_idem_deadbeef', $GLOBALS['__wp_options']);
        $this->assertArrayNotHasKey('_transient_timeout_ohc_import_idem_deadbeef', $GLOBALS['__wp_options']);

        // Every plugin-owned post meta and user meta is gone.
        foreach (PluginStorage::POST_META_KEYS as $metaKey) {
            $this->assertArrayNotHasKey($metaKey, $GLOBALS['__wp_post_meta'][42], 'Post meta not deleted: ' . $metaKey);
        }
        foreach (PluginStorage::USER_META_KEYS as $uKey) {
            $this->assertArrayNotHasKey($uKey, $GLOBALS['__wp_user_meta'][1], 'User meta not deleted for user 1: ' . $uKey);
            $this->assertArrayNotHasKey($uKey, $GLOBALS['__wp_user_meta'][2], 'User meta not deleted for user 2: ' . $uKey);
        }

        // Oxygen trees, Oxygen selector options, and unrelated WP meta MUST remain intact.
        $this->assertSame('{"root":{"id":1,"children":[]}}', $GLOBALS['__wp_post_meta'][42]['_oxygen_data']);
        $this->assertSame('12345:1', $GLOBALS['__wp_post_meta'][42]['_edit_lock']);
        $this->assertSame('{"selectors":[{"id":"s1"}]}', $GLOBALS['__wp_options']['breakdance_global_settings_json']);
        $this->assertSame('{"keep":true}', $GLOBALS['__wp_options']['oxygen_selectors_custom']);
        $this->assertSame('admin', $GLOBALS['__wp_user_meta'][1]['nickname']);

        // Plugin-owned CSS bundle files are removed while Oxygen's selectors.css and oxy-selectors.json survive.
        $this->assertFileDoesNotExist($cssBucket . '/ohc-site.css');
        $this->assertFileDoesNotExist($cssBucket . '/ohc-post-42.css');
        $this->assertFileDoesNotExist($cssBucket . '/ohc-posts-10-42.css');
        $this->assertFileExists($cssBucket . '/selectors.css');
        $this->assertFileExists($cssBucket . '/oxy-selectors.json');
        @unlink($cssBucket . '/selectors.css');
        @unlink($cssBucket . '/oxy-selectors.json');
        @rmdir($cssBucket);
        @rmdir($tmpUploads . '/oxygen');
        @rmdir($tmpUploads);
    }
}
