<?php
/**
 * Uninstall cleanup for HTML Importer for Oxygen.
 *
 * Removes ALL plugin-owned options, post meta, user meta, and transients from
 * both 0.9.x and 1.0+ as enumerated in `OxyHtmlConverter\PluginStorage`.
 *
 * Imported Oxygen pages, trees (`_oxygen_data`), selectors, variables, and
 * templates are user content owned by Oxygen Builder and are NEVER touched.
 *
 * @package OxygenHtmlConverter
 */

if (!defined('WP_UNINSTALL_PLUGIN')) {
    exit;
}

require_once __DIR__ . '/src/PluginStorage.php';
require_once __DIR__ . '/src/Css/LocalCssSplitter.php';

$oxy_html_converter_delete_owned_data = static function (): void {
    if (function_exists('wp_upload_dir')) {
        $oxy_html_converter_uploads = wp_upload_dir();
        if (is_array($oxy_html_converter_uploads) && is_string($oxy_html_converter_uploads['basedir'] ?? null) && $oxy_html_converter_uploads['basedir'] !== '') {
            \OxyHtmlConverter\Css\LocalCssSplitter::purgeSplitBundles(
                rtrim($oxy_html_converter_uploads['basedir'], '/\\') . '/oxygen/css'
            );
        }
    }
    foreach (\OxyHtmlConverter\PluginStorage::POST_META_KEYS as $oxy_html_converter_meta_key) {
        if (function_exists('delete_post_meta_by_key')) {
            delete_post_meta_by_key($oxy_html_converter_meta_key);
        } elseif (function_exists('delete_metadata')) {
            delete_metadata('post', 0, $oxy_html_converter_meta_key, '', true);
        }
    }

    foreach (\OxyHtmlConverter\PluginStorage::USER_META_KEYS as $oxy_html_converter_user_meta_key) {
        if (function_exists('delete_metadata')) {
            delete_metadata('user', 0, $oxy_html_converter_user_meta_key, '', true);
        }
    }

    foreach (\OxyHtmlConverter\PluginStorage::OPTIONS as $oxy_html_converter_option) {
        delete_option($oxy_html_converter_option);
    }

    foreach (\OxyHtmlConverter\PluginStorage::TRANSIENTS as $oxy_html_converter_transient) {
        if (function_exists('delete_transient')) {
            delete_transient($oxy_html_converter_transient);
        }
    }

    global $wpdb;
    if (is_object($wpdb) && isset($wpdb->options) && method_exists($wpdb, 'prepare') && method_exists($wpdb, 'query')) {
        $oxy_html_converter_like_prefixes = \OxyHtmlConverter\PluginStorage::OPTION_PREFIXES;
        foreach (\OxyHtmlConverter\PluginStorage::TRANSIENT_PREFIXES as $oxy_html_converter_tprefix) {
            $oxy_html_converter_like_prefixes[] = '_transient_' . $oxy_html_converter_tprefix;
            $oxy_html_converter_like_prefixes[] = '_transient_timeout_' . $oxy_html_converter_tprefix;
        }

        foreach ($oxy_html_converter_like_prefixes as $oxy_html_converter_prefix) {
            $oxy_html_converter_like = method_exists($wpdb, 'esc_like')
                ? $wpdb->esc_like($oxy_html_converter_prefix) . '%'
                : $oxy_html_converter_prefix . '%';
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Uninstall cleanup of plugin-owned prefixed options and transients.
            $wpdb->query(
                $wpdb->prepare(
                    "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s",
                    $oxy_html_converter_like
                )
            );
        }
    }
};

if (is_multisite() && function_exists('get_sites') && function_exists('switch_to_blog') && function_exists('restore_current_blog')) {
    $oxy_html_converter_site_ids = get_sites([
        'fields' => 'ids',
        'number' => 0,
    ]);

    foreach ($oxy_html_converter_site_ids as $oxy_html_converter_site_id) {
        switch_to_blog((int) $oxy_html_converter_site_id);
        $oxy_html_converter_delete_owned_data();
        restore_current_blog();
    }
} else {
    $oxy_html_converter_delete_owned_data();
}
