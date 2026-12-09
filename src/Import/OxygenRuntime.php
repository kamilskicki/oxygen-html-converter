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
    public const MIN_OXYGEN_VERSION = '6.2.0';
    public const CSS_CODE_ELEMENT_TYPE = 'OxygenElements\\CssCode';

    /** @var list<int> */
    public const BUILTIN_BREAKPOINT_MAX_WIDTHS = [1119, 1023, 767, 479];

    /** @var array<string, true> */
    private const CONTAINER_ELEMENT_TYPES = [
        'OxygenElements\\Container' => true,
        'OxygenElements\\ContainerLink' => true,
    ];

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
        $hasPlugin = defined('__BREAKDANCE_PLUGIN_FILE__') || defined('__BREAKDANCE_VERSION') || defined('BREAKDANCE_VERSION');
        if (!$hasPlugin || !defined('BREAKDANCE_MODE')) {
            return __('Oxygen Builder is not active.', 'oxygen-html-converter');
        }
        if (BREAKDANCE_MODE !== 'oxygen') {
            return __('Oxygen Builder must be running in Oxygen mode (Breakdance mode is not supported).', 'oxygen-html-converter');
        }

        $version = $this->version();
        if ($version === null || version_compare($version, self::MIN_OXYGEN_VERSION, '<')) {
            return sprintf(
                /* translators: 1: minimum required Oxygen version, 2: detected Oxygen version. */
                __('Oxygen Builder %1$s or newer is required (detected %2$s).', 'oxygen-html-converter'),
                self::MIN_OXYGEN_VERSION,
                $version ?? __('unknown', 'oxygen-html-converter')
            );
        }

        if (!class_exists(DOMDocument::class) || !extension_loaded('libxml')) {
            return __('The PHP "dom" and "libxml" extensions are required to import HTML.', 'oxygen-html-converter');
        }

        if (function_exists('\Breakdance\Admin\SettingsPage\AgentsAndMcpTab\isMcpEnabled') && !\Breakdance\Admin\SettingsPage\AgentsAndMcpTab\isMcpEnabled()) {
            return __('Oxygen\'s "Agents & MCP" access is disabled. Enable it in Oxygen → Settings → Agents & MCP to use the importer.', 'oxygen-html-converter');
        }

        if (!function_exists('breakdance_mcp_with_design_lock')) {
            return __('Oxygen\'s design-store lock API is unavailable. Ensure "Agents & MCP" access is enabled in Oxygen settings.', 'oxygen-html-converter');
        }

        if (!$this->hasAbilityEntryPoint() && !$this->hasLockedFunctionEntryPoint()) {
            return __('Oxygen\'s first-party html-to-page importer is unavailable. Ensure "Agents & MCP" access is enabled in Oxygen settings.', 'oxygen-html-converter');
        }

        if (
            !function_exists('\Breakdance\Data\get_tree')
            || (!function_exists('breakdance_mcp_save_tree') && !function_exists('\Breakdance\Data\save_document'))
            || !function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectors')
            || !function_exists('\Breakdance\BreakdanceOxygen\Selectors\saveSelectors')
            || !function_exists('\Breakdance\Variables\getVariables')
            || !function_exists('\Breakdance\Variables\saveVariables')
        ) {
            return __('Required Oxygen Builder tree or design-store APIs are unavailable.', 'oxygen-html-converter');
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
        if (is_object($wpdb) && isset($wpdb->postmeta) && method_exists($wpdb, 'prepare') && method_exists($wpdb, 'get_results')) {
            $chunkSize = 100;
            $lastMetaId = 0;

            while ($remainingSelectors !== [] || $remainingVariables !== []) {
                // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Single-pass chunked scan of Oxygen trees for cross-post selector/variable references.
                $rows = $wpdb->get_results(
                    $wpdb->prepare(
                        "SELECT meta_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s AND post_id != %d AND meta_id > %d ORDER BY meta_id ASC LIMIT %d",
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
                if (!is_numeric($rawPostId) || (int) $rawPostId === $excludePostId || !is_array($meta)) {
                    continue;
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
