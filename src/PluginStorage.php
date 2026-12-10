<?php

declare(strict_types=1);

namespace OxyHtmlConverter;

/**
 * Single authoritative inventory of every WordPress option, post meta key,
 * user meta key, and transient owned by HTML Importer for Oxygen (0.9.x and 1.0+).
 *
 * Used by uninstall.php to remove all plugin-owned storage cleanly while NEVER
 * touching Oxygen Builder user content (trees, selectors, variables, templates).
 */
final class PluginStorage
{
    /**
     * Exact wp_options keys owned by this plugin (0.9.x and 1.0+).
     *
     * @var list<string>
     */
    public const OPTIONS = [
        // 1.0+
        'ohc_import_pending',
        'ohc_selector_registry',
        'ohc_variable_registry',
        'ohc_col_registry',
        'ohc_lifecycle_lock',
        'ohc_cleanup_snapshot',
        // 0.9.x legacy
        'oxy_html_converter_class_mode',
        'oxy_html_converter_element_mapping_mode',
        'oxy_html_converter_heuristics',
        'oxy_html_converter_brand_library',
        'oxy_html_converter_global_styles',
        'oxy_html_converter_cache_refresh_notice',
        'oxy_html_converter_site_kit_manifests',
    ];

    /**
     * Dynamic wp_options name prefixes owned by this plugin.
     *
     * @var list<string>
     */
    public const OPTION_PREFIXES = [
        'ohc_import_snapshot_',
        'ohc_sel_reg_',
        'ohc_var_reg_',
    ];

    /**
     * Post meta keys owned by this plugin (0.9.x and 1.0+).
     *
     * @var list<string>
     */
    public const POST_META_KEYS = [
        // 1.0+
        '_ohc_import_journal',
        '_ohc_post_style_refs',
        '_ohc_trashed_styles',
        '_ohc_revision_archive',
        // 0.9.x legacy
        '_oxy_html_converter_page_styles',
        '_oxy_html_converter_import_manifest',
        '_oxy_html_converter_previous_oxygen_data',
    ];

    /**
     * User meta keys owned by this plugin.
     *
     * @var list<string>
     */
    public const USER_META_KEYS = [
        '_ohc_dismissed_legacy_notice',
    ];

    /**
     * Exact transient names owned by this plugin (without `_transient_` prefix).
     *
     * @var list<string>
     */
    public const TRANSIENTS = [];

    /**
     * Dynamic transient name prefixes owned by this plugin (without `_transient_` prefix).
     *
     * @var list<string>
     */
    public const TRANSIENT_PREFIXES = [
        'ohc_import_idem_',
    ];
}
