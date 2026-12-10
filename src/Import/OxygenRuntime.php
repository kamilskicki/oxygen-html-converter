<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use DOMDocument;
use RuntimeException;
use stdClass;
use WP_Error;

/**
 * Production runtime bridge to Oxygen Builder 6.2+'s first-party PHP APIs.
 *
 * Fails closed whenever required Oxygen vendor functions are absent; never writes
 * raw Oxygen post meta or options directly, preserving Oxygen's revisions, caches,
 * and slashing conventions.
 */
final class OxygenRuntime implements OxygenRuntimeInterface
{
    public const MIN_WP_VERSION = '6.9';
    public const MIN_PHP_VERSION = '8.2.0';
    public const MIN_OXYGEN_VERSION = '6.2.0';
    public const CSS_CODE_ELEMENT_TYPE = 'OxygenElements\\CssCode';

    /** @var list<int> */
    public const BUILTIN_BREAKPOINT_MAX_WIDTHS = [1119, 1023, 767, 479];

    /** @var list<string> Real Oxygen 6.2.3 template/header/footer/block/popup/part post types. */
    public const FALLBACK_OXYGEN_POST_TYPES = [
        'oxygen_template',
        'oxygen_header',
        'oxygen_footer',
        'oxygen_block',
        'oxygen_part',
        'breakdance_popup',
        'breakdance_acf_block',
    ];

    /** @var array<string, true> System/non-editable post types never allowed as import targets. */
    private const BANNED_TARGET_POST_TYPES = [
        'attachment' => true,
        'revision' => true,
        'nav_menu_item' => true,
        'wp_navigation' => true,
        'wp_block' => true,
        'wp_template' => true,
        'wp_template_part' => true,
        'wp_global_styles' => true,
        'wp_font_family' => true,
        'wp_font_face' => true,
        'custom_css' => true,
        'customize_changeset' => true,
        'oembed_cache' => true,
        'user_request' => true,
    ];

    /** @var array<string, true> */
    private const CONTAINER_ELEMENT_TYPES = [
        'OxygenElements\\Container' => true,
        'OxygenElements\\ContainerLink' => true,
    ];

    public function __construct(
        private readonly ?string $wpVersionOverride = null,
        private readonly ?string $phpVersionOverride = null,
    ) {
    }

    public function version(): ?string
    {
        if (defined('__BREAKDANCE_VERSION') && is_string(__BREAKDANCE_VERSION) && trim(__BREAKDANCE_VERSION) !== '') {
            return trim(__BREAKDANCE_VERSION);
        }
        if (defined('BREAKDANCE_VERSION') && is_string(BREAKDANCE_VERSION) && trim(BREAKDANCE_VERSION) !== '') {
            return trim(BREAKDANCE_VERSION);
        }
        return null;
    }

    public function isSupported(): bool
    {
        return $this->unsupportedReason() === null;
    }

    public function unsupportedReason(): ?string
    {
        $missing = [];

        $wpVersion = $this->wpVersionOverride;
        if ($wpVersion === null && isset($GLOBALS['wp_version']) && is_string($GLOBALS['wp_version']) && trim($GLOBALS['wp_version']) !== '') {
            $wpVersion = trim($GLOBALS['wp_version']);
        }
        if ($wpVersion !== null && version_compare($wpVersion, self::MIN_WP_VERSION, '<')) {
            $missing[] = sprintf(
                /* translators: 1: minimum required WordPress version, 2: detected WordPress version. */
                __('WordPress %1$s or newer is required (detected %2$s).', 'oxygen-html-converter'),
                self::MIN_WP_VERSION,
                $wpVersion
            );
        }

        $phpVersion = $this->phpVersionOverride ?? PHP_VERSION;
        if (version_compare($phpVersion, self::MIN_PHP_VERSION, '<')) {
            $missing[] = sprintf(
                /* translators: 1: minimum required PHP version, 2: detected PHP version. */
                __('PHP %1$s or newer is required (detected %2$s).', 'oxygen-html-converter'),
                '8.2',
                $phpVersion
            );
        }

        if (!class_exists(DOMDocument::class) || !extension_loaded('libxml')) {
            $missing[] = __('The PHP "dom" and "libxml" extensions are required to import HTML.', 'oxygen-html-converter');
        }

        $hasPlugin = defined('__BREAKDANCE_PLUGIN_FILE__') || defined('__BREAKDANCE_VERSION') || defined('BREAKDANCE_VERSION');
        if (!$hasPlugin || !defined('BREAKDANCE_MODE')) {
            $missing[] = __('Oxygen Builder 6.2 or newer is not active.', 'oxygen-html-converter');
        } elseif (BREAKDANCE_MODE !== 'oxygen') {
            $missing[] = __('Oxygen Builder must be running in Oxygen mode (Breakdance mode is not supported).', 'oxygen-html-converter');
        } else {
            $version = $this->version();
            if ($version === null || version_compare($version, self::MIN_OXYGEN_VERSION, '<')) {
                $missing[] = sprintf(
                    /* translators: 1: minimum required Oxygen version, 2: detected Oxygen version. */
                    __('Oxygen Builder %1$s or newer is required (detected %2$s). Oxygen 6.1 and older are not supported (use 0.9.x there).', 'oxygen-html-converter'),
                    self::MIN_OXYGEN_VERSION,
                    $version ?? __('unknown', 'oxygen-html-converter')
                );
            } elseif (function_exists('\Breakdance\Admin\SettingsPage\AgentsAndMcpTab\isMcpEnabled') && !\Breakdance\Admin\SettingsPage\AgentsAndMcpTab\isMcpEnabled()) {
                $missing[] = __('Oxygen\'s "Agents & MCP" setting is disabled. Enable it in Oxygen → Settings → Agents & MCP to use the importer.', 'oxygen-html-converter');
            } elseif (!function_exists('breakdance_mcp_with_design_lock')) {
                $missing[] = __('Oxygen\'s design-store lock API is unavailable. Enable "Agents & MCP" in Oxygen → Settings → Agents & MCP.', 'oxygen-html-converter');
            } elseif (!$this->hasAbilityEntryPoint() && !$this->hasLockedFunctionEntryPoint()) {
                $missing[] = __('Oxygen\'s first-party html-to-page importer is unavailable. Enable "Agents & MCP" in Oxygen → Settings → Agents & MCP.', 'oxygen-html-converter');
            } elseif (
                !function_exists('\Breakdance\Data\get_tree')
                || (!function_exists('breakdance_mcp_save_tree') && !function_exists('\Breakdance\Data\save_document'))
                || !function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectors')
                || !function_exists('\Breakdance\BreakdanceOxygen\Selectors\saveSelectors')
                || !function_exists('\Breakdance\Variables\getVariables')
                || !function_exists('\Breakdance\Variables\saveVariables')
            ) {
                $missing[] = __('Required Oxygen Builder tree or design-store APIs are unavailable.', 'oxygen-html-converter');
            }
        }

        if ($missing !== []) {
            return implode(' ', $missing);
        }

        return null;
    }

    public function breakpointMaxWidths(): array
    {
        if (!function_exists('\Breakdance\Config\Breakpoints\get_breakpoints')) {
            return self::BUILTIN_BREAKPOINT_MAX_WIDTHS;
        }
        $breakpoints = \Breakdance\Config\Breakpoints\get_breakpoints();
        if (!is_array($breakpoints)) {
            return self::BUILTIN_BREAKPOINT_MAX_WIDTHS;
        }

        $widths = [];
        foreach ($breakpoints as $bp) {
            if (!is_array($bp)) {
                continue;
            }
            $minWidth = $bp['minWidth'] ?? null;
            $maxWidth = $bp['maxWidth'] ?? null;
            if ($minWidth !== null && $minWidth !== false && $minWidth !== '') {
                continue;
            }
            if (is_numeric($maxWidth)) {
                $intWidth = (int) round((float) $maxWidth);
                if ($intWidth > 0) {
                    $widths[$intWidth] = $intWidth;
                }
            }
        }

        if ($widths === []) {
            return self::BUILTIN_BREAKPOINT_MAX_WIDTHS;
        }

        $result = array_values($widths);
        rsort($result, SORT_NUMERIC);
        return $result;
    }

    public function cssPrefix(): ?string
    {
        if (!function_exists('breakdance_mcp_css_prefix')) {
            return null;
        }
        $prefix = breakdance_mcp_css_prefix();
        return is_string($prefix) && trim($prefix) !== '' ? trim($prefix) : null;
    }

    public function hostResetKind(): string
    {
        if (function_exists('\Breakdance\Themeless\modernNormalizeEnabled')) {
            return \Breakdance\Themeless\modernNormalizeEnabled() ? 'modern' : 'classic';
        }
        if (function_exists('\Breakdance\Settings\get_bool_setting')) {
            return \Breakdance\Settings\get_bool_setting('modern_normalize_enabled') ? 'modern' : 'classic';
        }
        return 'classic';
    }

    public function hostResetUrl(): ?string
    {
        $rel = $this->hostResetKind() === 'modern'
            ? 'plugin/themeless/modern-normalize.min.css'
            : 'plugin/themeless/normalize.min.css';

        $url = null;
        if (function_exists('\Breakdance\Themeless\getNormalizeCssUrl')) {
            $candidate = (string) \Breakdance\Themeless\getNormalizeCssUrl();
            if (trim($candidate) !== '') {
                $url = trim($candidate);
            }
        }
        if ($url === null && defined('BREAKDANCE_PLUGIN_URL') && is_string(BREAKDANCE_PLUGIN_URL) && trim(BREAKDANCE_PLUGIN_URL) !== '') {
            $url = rtrim(trim(BREAKDANCE_PLUGIN_URL), '/') . '/' . $rel;
        }
        if ($url === null && defined('__BREAKDANCE_PLUGIN_FILE__') && is_string(__BREAKDANCE_PLUGIN_FILE__) && function_exists('plugins_url')) {
            $url = (string) plugins_url($rel, __BREAKDANCE_PLUGIN_FILE__);
        }
        if ($url === null || $url === '') {
            return null;
        }

        $verParts = [];
        $oxyVer = $this->version();
        if ($oxyVer !== null && $oxyVer !== '') {
            $verParts[] = $oxyVer;
        }
        if (defined('__BREAKDANCE_PLUGIN_FILE__') && is_string(__BREAKDANCE_PLUGIN_FILE__)) {
            $absPath = dirname(__BREAKDANCE_PLUGIN_FILE__) . '/' . $rel;
            if (is_file($absPath) && is_readable($absPath)) {
                $mtime = filemtime($absPath);
                $hash = sha1_file($absPath);
                if (is_int($mtime)) {
                    $verParts[] = (string) $mtime;
                }
                if (is_string($hash)) {
                    $verParts[] = substr($hash, 0, 8);
                }
            }
        }
        $ver = $verParts !== [] ? implode('-', $verParts) : (defined('OXY_HTML_CONVERTER_VERSION') ? (string) OXY_HTML_CONVERTER_VERSION : '1.0.0');

        if (function_exists('add_query_arg')) {
            return (string) add_query_arg('ver', $ver, $url);
        }

        return $url . (str_contains($url, '?') ? '&' : '?') . 'ver=' . rawurlencode($ver);
    }

    public function allowedTargetPostTypes(): array
    {
        $candidates = [];

        if (function_exists('\Breakdance\Settings\get_allowed_post_types')) {
            $vendorTypes = \Breakdance\Settings\get_allowed_post_types(true);
            if (is_array($vendorTypes)) {
                foreach ($vendorTypes as $type) {
                    if (is_string($type) && $type !== '') {
                        $candidates[] = $type;
                    }
                }
            }
        }

        if (defined('BREAKDANCE_ALL_EDITABLE_POST_TYPES') && is_array(BREAKDANCE_ALL_EDITABLE_POST_TYPES)) {
            foreach (BREAKDANCE_ALL_EDITABLE_POST_TYPES as $type) {
                if (is_string($type) && $type !== '') {
                    $candidates[] = $type;
                }
            }
        }

        if (defined('BREAKDANCE_POPUP_POST_TYPE') && is_string(BREAKDANCE_POPUP_POST_TYPE) && BREAKDANCE_POPUP_POST_TYPE !== '') {
            $candidates[] = BREAKDANCE_POPUP_POST_TYPE;
        }

        if ($candidates === []) {
            if (function_exists('get_post_types')) {
                $publicTypes = get_post_types(['public' => true], 'names');
                foreach ($publicTypes as $type) {
                    if ($type !== '') {
                        $candidates[] = $type;
                    }
                }
            }
            if ($candidates === []) {
                $candidates = ['page', 'post'];
            }
            $candidates = array_merge($candidates, self::FALLBACK_OXYGEN_POST_TYPES);
        }

        $banned = self::BANNED_TARGET_POST_TYPES;
        if (defined('BREAKDANCE_BANNED_POST_TYPES') && is_array(BREAKDANCE_BANNED_POST_TYPES)) {
            foreach (BREAKDANCE_BANNED_POST_TYPES as $b) {
                if (is_string($b) && $b !== '') {
                    $banned[$b] = true;
                }
            }
        }

        $allowed = [];
        foreach (array_values(array_unique($candidates)) as $type) {
            if (isset($banned[$type])) {
                continue;
            }
            if (function_exists('post_type_exists') && !post_type_exists($type)) {
                continue;
            }
            $allowed[] = $type;
        }

        return $allowed !== [] ? $allowed : ['page', 'post'];
    }

    public function canManageDesignStore(): bool
    {
        if (function_exists('\Breakdance\Permissions\hasMinimumPermission')) {
            return (bool) \Breakdance\Permissions\hasMinimumPermission('full');
        }
        if (function_exists('current_user_can')) {
            return current_user_can('manage_options');
        }
        return false;
    }

    /**
     * Acquire Oxygen's re-entrant design lock (`breakdance_mcp_with_design_lock`,
     * verified re-entrant via static `$depth` in `plugin/mcp/design/design-lock.php:49-73`).
     */
    public function withDesignLock(callable $callback): mixed
    {
        if (!function_exists('breakdance_mcp_with_design_lock')) {
            throw new RuntimeException(esc_html__('Oxygen design-store lock API is unavailable.', 'oxygen-html-converter'));
        }

        $boxed = breakdance_mcp_with_design_lock(static function () use ($callback): stdClass {
            $box = new stdClass();
            $box->value = $callback();
            return $box;
        });

        if ($boxed instanceof WP_Error) {
            $message = trim($boxed->get_error_message());
            throw new RuntimeException(
                esc_html($message !== '' ? $message : __('Could not acquire Oxygen design store lock.', 'oxygen-html-converter'))
            );
        }

        return ($boxed instanceof stdClass && property_exists($boxed, 'value')) ? $boxed->value : $boxed;
    }

    public function readTree(int $postId): ?array
    {
        if ($postId < 1) {
            return null;
        }
        if (!function_exists('\Breakdance\Data\get_tree')) {
            throw new RuntimeException(esc_html__('Oxygen tree reader API is unavailable.', 'oxygen-html-converter'));
        }
        $tree = \Breakdance\Data\get_tree($postId);
        return is_array($tree) ? $tree : null;
    }

    public function saveTree(array $tree, int $postId): void
    {
        if ($postId < 1) {
            throw new RuntimeException(esc_html__('Cannot save Oxygen tree for an invalid post ID.', 'oxygen-html-converter'));
        }
        if (function_exists('breakdance_mcp_save_tree')) {
            breakdance_mcp_save_tree($tree, $postId);
            return;
        }
        if (!function_exists('\Breakdance\Data\save_document')) {
            throw new RuntimeException(esc_html__('Oxygen tree persistence API is unavailable.', 'oxygen-html-converter'));
        }

        $treeJson = wp_json_encode([
            'root' => $tree['root'] ?? [],
            '_nextNodeId' => (int) ($tree['_nextNodeId'] ?? 100),
            'status' => isset($tree['status']) && is_string($tree['status']) && $tree['status'] !== '' ? $tree['status'] : 'exported',
        ]);
        if (!is_string($treeJson)) {
            throw new RuntimeException(esc_html__('Failed to JSON-encode Oxygen tree.', 'oxygen-html-converter'));
        }

        \Breakdance\Data\save_document($treeJson, '', '', '', '', '', '', '', '', $postId);
    }

    public function deleteTree(int $postId): void
    {
        if ($postId < 1) {
            return;
        }
        $prefix = $this->metaPrefix();
        if (function_exists('delete_post_meta')) {
            delete_post_meta($postId, $prefix . 'data');
            delete_post_meta($postId, $prefix . 'dependency_cache');
            delete_post_meta($postId, $prefix . 'css_file_paths_cache');
        }
        if (function_exists('clean_post_cache')) {
            clean_post_cache($postId);
        }
    }

    public function htmlToPage(int $postId, string $html, array $args = []): array|WP_Error
    {
        $unsupported = $this->unsupportedReason();
        if ($unsupported !== null) {
            return $this->makeWpError('ohc_runtime_unsupported', $unsupported);
        }

        $input = ['post_id' => $postId, 'html' => $html];
        if (isset($args['parent_id']) && is_int($args['parent_id']) && $args['parent_id'] >= 1) {
            $input['parent_id'] = $args['parent_id'];
        }
        if (isset($args['position']) && is_int($args['position']) && $args['position'] >= 0) {
            $input['position'] = $args['position'];
        }
        if (isset($args['collection']) && is_string($args['collection']) && trim($args['collection']) !== '') {
            $input['collection'] = trim($args['collection']);
        }
        if (isset($args['variables_collection']) && is_string($args['variables_collection']) && trim($args['variables_collection']) !== '') {
            $input['variables_collection'] = trim($args['variables_collection']);
        }

        if (function_exists('wp_get_ability')) {
            $ability = wp_get_ability('oxygen/html-to-page');
            if (is_object($ability) && method_exists($ability, 'execute')) {
                $result = $ability->execute($input);
                if ($result instanceof WP_Error || is_array($result)) {
                    return $result;
                }
                return $this->makeWpError('ohc_unexpected_ability_result', __('Oxygen html-to-page ability returned an unexpected response.', 'oxygen-html-converter'));
            }
        }

        if (function_exists('breakdance_mcp_with_design_lock') && function_exists('breakdance_ability_html_to_page')) {
            $result = breakdance_mcp_with_design_lock(static fn () => breakdance_ability_html_to_page($input));
            if ($result instanceof WP_Error || is_array($result)) {
                return $result;
            }
            return $this->makeWpError('ohc_unexpected_importer_result', __('Oxygen html-to-page importer returned an unexpected response.', 'oxygen-html-converter'));
        }

        return $this->makeWpError('ohc_importer_unavailable', __('Oxygen\'s first-party html-to-page importer is unavailable.', 'oxygen-html-converter'));
    }

    public function readDesignStore(): array
    {
        if (!function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectors') || !function_exists('\Breakdance\Variables\getVariables')) {
            throw new RuntimeException(esc_html__('Oxygen design-store reader APIs are unavailable.', 'oxygen-html-converter'));
        }

        return [
            'selectors' => $this->normalizeRecordList(\Breakdance\BreakdanceOxygen\Selectors\getOxySelectors(true)),
            'selectorCollections' => $this->normalizeStringList(
                function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectorsCollections')
                    ? \Breakdance\BreakdanceOxygen\Selectors\getOxySelectorsCollections()
                    : []
            ),
            'variables' => $this->normalizeRecordList(\Breakdance\Variables\getVariables()),
            'variableCollections' => $this->normalizeStringList(
                function_exists('\Breakdance\Variables\getVariablesCollections')
                    ? \Breakdance\Variables\getVariablesCollections()
                    : []
            ),
        ];
    }

    public function saveSelectors(array $selectors, array $collections): void
    {
        if (!function_exists('\Breakdance\BreakdanceOxygen\Selectors\saveSelectors')) {
            throw new RuntimeException(esc_html__('Oxygen selectors persistence API is unavailable.', 'oxygen-html-converter'));
        }
        $json = wp_json_encode(['selectors' => $selectors, 'collections' => $this->normalizeStringList($collections)]);
        if (!is_string($json)) {
            throw new RuntimeException(esc_html__('Failed to encode Oxygen selectors payload.', 'oxygen-html-converter'));
        }
        $this->withDesignLock(static function () use ($json): void {
            \Breakdance\BreakdanceOxygen\Selectors\saveSelectors($json);
        });
    }

    public function saveVariables(array $variables, array $collections): void
    {
        if (!function_exists('\Breakdance\Variables\saveVariables')) {
            throw new RuntimeException(esc_html__('Oxygen variables persistence API is unavailable.', 'oxygen-html-converter'));
        }
        $json = wp_json_encode(['variables' => $variables, 'collections' => $this->normalizeStringList($collections)]);
        if (!is_string($json)) {
            throw new RuntimeException(esc_html__('Failed to encode Oxygen variables payload.', 'oxygen-html-converter'));
        }
        $this->withDesignLock(static function () use ($json): void {
            \Breakdance\Variables\saveVariables($json);
        });
    }

    public function regenerateCss(int $postId): void
    {
        if (function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectors')) {
            \Breakdance\BreakdanceOxygen\Selectors\getOxySelectors(true);
        }
        if (function_exists('\Breakdance\Data\regenerate_global_settings_cache')) {
            \Breakdance\Data\regenerate_global_settings_cache();
        }
        if ($postId > 0 && function_exists('\Breakdance\Render\generateCacheForPost')) {
            \Breakdance\Render\generateCacheForPost($postId);
        }
    }

    public function builderEditUrl(int $postId): string
    {
        if ($postId < 1) {
            return '';
        }
        if (function_exists('\Breakdance\Admin\get_builder_loader_url')) {
            return (string) \Breakdance\Admin\get_builder_loader_url($postId);
        }
        $baseUrl = function_exists('home_url') ? (string) home_url('/') : '/';
        if (function_exists('add_query_arg')) {
            return (string) add_query_arg(['oxygen' => 'builder', 'id' => $postId], $baseUrl);
        }
        return $baseUrl . (str_contains($baseUrl, '?') ? '&' : '?') . http_build_query(['oxygen' => 'builder', 'id' => $postId]);
    }

    public function isContainerElementType(string $type): bool
    {
        return isset(self::CONTAINER_ELEMENT_TYPES[$type]);
    }

    public function makeCssCodeNode(int $id, string $cssCode, string $label): array
    {
        return [
            'id' => $id,
            'data' => [
                'type' => self::CSS_CODE_ELEMENT_TYPE,
                'properties' => [
                    'content' => [
                        'content' => ['css_code' => $cssCode, 'builder_label' => $label],
                    ],
                ],
            ],
            'children' => [],
        ];
    }

    /**
     * Scan all other posts' Oxygen trees for references to candidate selector/variable tokens.
     *
     * Policy: only revisions (including autosaves, which have `post_type = 'revision'`) and
     * `auto-draft` posts are ignored for any post, because revisions are not rendered. Trashed
     * posts and all other post types (`page`, `post`, templates, headers, footers, popups, CPTs)
     * remain counted so restoring from Trash keeps styles intact.
     *
     * @param list<string> $selectorNeedles
     * @param list<string> $variableNeedles
     * @return array{selectors: array<string, true>, variables: array<string, true>}
     */
    public function findReferencedDesignTokensInOtherTrees(
        int $excludePostId,
        array $selectorNeedles,
        array $variableNeedles
    ): array {
        $remainingSelectors = [];
        foreach ($selectorNeedles as $needle) {
            if ($needle !== '') {
                $remainingSelectors[$needle] = true;
            }
        }
        $remainingVariables = [];
        foreach ($variableNeedles as $needle) {
            if ($needle !== '') {
                $remainingVariables[$needle] = true;
            }
        }

        $foundSelectors = [];
        $foundVariables = [];

        if ($remainingSelectors === [] && $remainingVariables === []) {
            return ['selectors' => [], 'variables' => []];
        }

        $metaKey = $this->metaPrefix() . 'data';

        global $wpdb;
        if (is_object($wpdb) && isset($wpdb->postmeta) && isset($wpdb->posts) && method_exists($wpdb, 'prepare') && method_exists($wpdb, 'get_results')) {
            $chunkSize = 100;
            $lastMetaId = 0;

            while ($remainingSelectors !== [] || $remainingVariables !== []) {
                // Revisions and auto-drafts are skipped: WordPress copies the tree meta to every revision, so a page's own history would otherwise count as another page still using its selectors.
                // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Single-pass chunked scan of Oxygen trees for cross-post selector/variable references.
                $rows = $wpdb->get_results(
                    $wpdb->prepare(
                        "SELECT pm.meta_id, pm.meta_value FROM {$wpdb->postmeta} pm INNER JOIN {$wpdb->posts} p ON p.ID = pm.post_id WHERE pm.meta_key = %s AND pm.post_id != %d AND p.post_type != 'revision' AND p.post_status != 'auto-draft' AND pm.meta_id > %d ORDER BY pm.meta_id ASC LIMIT %d",
                        $metaKey,
                        $excludePostId,
                        $lastMetaId,
                        $chunkSize
                    ),
                    'ARRAY_A'
                );

                if (!is_array($rows) || $rows === []) {
                    break;
                }

                foreach ($rows as $row) {
                    if (!is_array($row)) {
                        continue;
                    }
                    $metaId = isset($row['meta_id']) ? (int) $row['meta_id'] : 0;
                    if ($metaId > $lastMetaId) {
                        $lastMetaId = $metaId;
                    }
                    $rawTree = is_string($row['meta_value'] ?? null) ? $row['meta_value'] : '';
                    if ($rawTree === '') {
                        continue;
                    }
                    self::scanRawTreeForDesignTokens($rawTree, $remainingSelectors, $remainingVariables, $foundSelectors, $foundVariables);
                    if ($remainingSelectors === [] && $remainingVariables === []) {
                        break 2;
                    }
                }

                if (count($rows) < $chunkSize) {
                    break;
                }
            }

            return ['selectors' => $foundSelectors, 'variables' => $foundVariables];
        }

        if (isset($GLOBALS['__wp_post_meta']) && is_array($GLOBALS['__wp_post_meta'])) {
            foreach ($GLOBALS['__wp_post_meta'] as $rawPostId => $meta) {
                $pid = is_numeric($rawPostId) ? (int) $rawPostId : 0;
                if ($pid < 1 || $pid === $excludePostId || !is_array($meta)) {
                    continue;
                }
                if (isset($GLOBALS['__wp_posts'][$pid])) {
                    $postRec = $GLOBALS['__wp_posts'][$pid];
                    $postType = is_object($postRec)
                        ? (is_string($postRec->post_type ?? null) ? $postRec->post_type : '')
                        : (is_array($postRec) && is_string($postRec['post_type'] ?? null) ? $postRec['post_type'] : '');
                    $postStatus = is_object($postRec)
                        ? (is_string($postRec->post_status ?? null) ? $postRec->post_status : '')
                        : (is_array($postRec) && is_string($postRec['post_status'] ?? null) ? $postRec['post_status'] : '');
                    if ($postType === 'revision' || $postStatus === 'auto-draft') {
                        continue;
                    }
                }
                $rawTree = $meta[$metaKey] ?? null;
                if (is_array($rawTree)) {
                    $encoded = wp_json_encode($rawTree);
                    $rawTree = is_string($encoded) ? $encoded : '';
                }
                if (!is_string($rawTree) || $rawTree === '') {
                    continue;
                }
                self::scanRawTreeForDesignTokens($rawTree, $remainingSelectors, $remainingVariables, $foundSelectors, $foundVariables);
                if ($remainingSelectors === [] && $remainingVariables === []) {
                    break;
                }
            }
        }

        return ['selectors' => $foundSelectors, 'variables' => $foundVariables];
    }

    /**
     * Scan a single serialised Oxygen tree blob against remaining candidate selector and
     * variable needles, moving any matches from `$remaining*` into `$found*`.
     *
     * @param array<string, true> $remainingSelectors
     * @param array<string, true> $remainingVariables
     * @param array<string, true> $foundSelectors
     * @param array<string, true> $foundVariables
     */
    public static function scanRawTreeForDesignTokens(
        string $rawTree,
        array &$remainingSelectors,
        array &$remainingVariables,
        array &$foundSelectors,
        array &$foundVariables
    ): void {
        foreach (array_keys($remainingSelectors) as $needle) {
            if (!str_contains($rawTree, $needle)) {
                continue;
            }
            if (preg_match('/^[A-Za-z0-9_-]+$/', $needle) === 1) {
                if (preg_match('/(?<![A-Za-z0-9_-])' . preg_quote($needle, '/') . '(?![A-Za-z0-9_-])/', $rawTree) !== 1) {
                    continue;
                }
            }
            $foundSelectors[$needle] = true;
            unset($remainingSelectors[$needle]);
        }

        foreach (array_keys($remainingVariables) as $needle) {
            $cssVar = str_starts_with($needle, '--') ? $needle : '--' . $needle;
            $matched = str_contains($rawTree, '{var-' . $needle . '}');
            if (!$matched && str_contains($rawTree, $cssVar)) {
                $matched = preg_match('/' . preg_quote($cssVar, '/') . '(?![A-Za-z0-9_-])/', $rawTree) === 1;
            }
            if (!$matched && str_contains($rawTree, '"' . $needle . '"')) {
                $matched = true;
            }
            if ($matched) {
                $foundVariables[$needle] = true;
                unset($remainingVariables[$needle]);
            }
        }
    }

    private function hasAbilityEntryPoint(): bool
    {
        if (!function_exists('wp_get_ability')) {
            return false;
        }
        $ability = wp_get_ability('oxygen/html-to-page');
        return is_object($ability) && method_exists($ability, 'execute');
    }

    private function hasLockedFunctionEntryPoint(): bool
    {
        return function_exists('breakdance_ability_html_to_page') && function_exists('breakdance_mcp_with_design_lock');
    }

    private function metaPrefix(): string
    {
        if (function_exists('\Breakdance\BreakdanceOxygen\Strings\__bdox')) {
            $prefix = \Breakdance\BreakdanceOxygen\Strings\__bdox('_meta_prefix');
            if (is_string($prefix) && $prefix !== '') {
                return $prefix;
            }
        }
        return '_oxygen_';
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function normalizeRecordList(mixed $value): array
    {
        if (!is_array($value)) {
            return [];
        }
        return array_values(array_filter($value, 'is_array'));
    }

    /**
     * @return list<string>
     */
    private function normalizeStringList(mixed $value): array
    {
        if (!is_array($value)) {
            return [];
        }
        return array_values(array_unique(array_filter($value, static fn (mixed $v): bool => is_string($v) && $v !== '')));
    }

    private function makeWpError(string $code, string $message): WP_Error
    {
        $error = new WP_Error();
        if ($this->invokeOptionalMethod($error, 'add', $code, $message)) {
            return $error;
        }
        return new WP_Error($message);
    }

    private function invokeOptionalMethod(object $target, string $method, mixed ...$args): bool
    {
        if (!method_exists($target, $method)) {
            return false;
        }
        $target->{$method}(...$args);
        return true;
    }
}
