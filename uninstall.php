<?php
/**
 * Uninstall cleanup for Oxygen HTML Converter.
 *
 * Removes plugin-owned options and import journal metadata:
 * - New 1.0+ journal storage: `_ohc_import_journal` post meta, `ohc_import_pending`
 *   option, and any legacy `ohc_import_snapshot_*` options.
 * - Legacy 0.9.x plugin options under `oxy_html_converter_*`.
 *
 * Imported Oxygen pages, selectors, variables, and `_oxygen_data` are user content
 * owned by Oxygen Builder and are NEVER deleted on uninstall. Legacy 0.9.x per-page
 * CSS in `_oxy_html_converter_page_styles` is also retained (matching previous
 * uninstall behaviour), though pages relying on it need the plugin active until
 * re-imported.
 *
 * @package OxygenHtmlConverter
 */

if (!defined('WP_UNINSTALL_PLUGIN')) {
    exit;
}

$oxy_html_converter_delete_owned_data = static function (): void {
    // Remove 1.0+ import journal metadata & options.
    if (function_exists('delete_post_meta_by_key')) {
        delete_post_meta_by_key('_ohc_import_journal');
    }

    delete_option('ohc_import_pending');

    global $wpdb;
    if (is_object($wpdb) && isset($wpdb->options) && method_exists($wpdb, 'prepare') && method_exists($wpdb, 'query')) {
        $like = method_exists($wpdb, 'esc_like')
            ? $wpdb->esc_like('ohc_import_snapshot_') . '%'
            : 'ohc_import_snapshot_%';
        // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Uninstall cleanup of prefixed options.
        $wpdb->query(
            $wpdb->prepare(
                "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s",
                $like
            )
        );
    }

    // Retain previous uninstall behaviour for legacy 0.9.x options.
    $oxy_html_converter_legacy_options = [
        'oxy_html_converter_class_mode',
        'oxy_html_converter_element_mapping_mode',
        'oxy_html_converter_heuristics',
        'oxy_html_converter_brand_library',
        'oxy_html_converter_global_styles',
        'oxy_html_converter_cache_refresh_notice',
    ];

    foreach ($oxy_html_converter_legacy_options as $oxy_html_converter_option) {
        delete_option($oxy_html_converter_option);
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
