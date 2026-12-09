<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use DOMDocument;
use RuntimeException;
use WP_Error;

/**
 * Production runtime bridge to Oxygen Builder 6.2+'s first-party PHP APIs.
 */
final class OxygenRuntime implements OxygenRuntimeInterface
{
    public const MIN_OXYGEN_VERSION = '6.2.0';

    /** @var list<int> */
    public const BUILTIN_BREAKPOINT_MAX_WIDTHS = [1119, 1023, 767, 479];

    public const OPTION_SELECTORS = 'oxygen_oxy_selectors_json_string';
    public const OPTION_SELECTOR_COLLECTIONS = 'oxygen_oxy_selectors_collections_json_string';
    public const OPTION_VARIABLES = 'oxygen_variables_json_string';
    public const OPTION_VARIABLE_COLLECTIONS = 'oxygen_variables_collections_json_string';
    public const META_DATA = '_oxygen_data';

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

        if (
            function_exists('\Breakdance\Admin\SettingsPage\AgentsAndMcpTab\isMcpEnabled')
            && !\Breakdance\Admin\SettingsPage\AgentsAndMcpTab\isMcpEnabled()
        ) {
            return __('Oxygen\'s "Agents & MCP" access is disabled. Enable it in Oxygen → Settings → Agents & MCP to use the importer.', 'oxygen-html-converter');
        }

        if (!$this->hasAbilityEntryPoint() && !$this->hasLockedFunctionEntryPoint()) {
            return __('Oxygen\'s first-party html-to-page importer is unavailable. Ensure "Agents & MCP" access is enabled in Oxygen settings.', 'oxygen-html-converter');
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

    public function readTree(int $postId): ?array
    {
        if ($postId < 1) {
            return null;
        }

        if (function_exists('\Breakdance\Data\get_tree')) {
            $tree = \Breakdance\Data\get_tree($postId);

            return is_array($tree) ? $tree : null;
        }

        if (!function_exists('get_post_meta')) {
            return null;
        }

        $raw = get_post_meta($postId, $this->dataMetaKey(), true);
        if (!is_string($raw) || trim($raw) === '') {
            return null;
        }

        $envelope = json_decode($raw, true);
        if (!is_array($envelope)) {
            $envelope = json_decode(stripslashes($raw), true);
        }
        if (!is_array($envelope) || !isset($envelope['tree_json_string']) || !is_string($envelope['tree_json_string'])) {
            return null;
        }

        $tree = json_decode($envelope['tree_json_string'], true);
        if (!is_array($tree) || !isset($tree['root']) || !is_array($tree['root'])) {
            return null;
        }

        return $tree;
    }

    public function saveTree(array $tree, int $postId): void
    {
        if ($postId < 1) {
            throw new RuntimeException(
                esc_html__('Cannot save Oxygen tree for an invalid post ID.', 'oxygen-html-converter')
            );
        }

        if (function_exists('breakdance_mcp_save_tree')) {
            breakdance_mcp_save_tree($tree, $postId);
            return;
        }

        $treeJson = wp_json_encode([
            'root' => $tree['root'] ?? [],
            '_nextNodeId' => (int) ($tree['_nextNodeId'] ?? 100),
            'status' => isset($tree['status']) && is_string($tree['status']) && $tree['status'] !== ''
                ? $tree['status']
                : 'exported',
        ]);

        if (!is_string($treeJson)) {
            throw new RuntimeException(
                esc_html__('Failed to JSON-encode Oxygen tree.', 'oxygen-html-converter')
            );
        }

        if (function_exists('\Breakdance\Data\save_document')) {
            \Breakdance\Data\save_document(
                $treeJson,
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                $postId
            );
            return;
        }

        $envelope = wp_json_encode(['tree_json_string' => $treeJson]);
        if (!is_string($envelope)) {
            throw new RuntimeException(
                esc_html__('Failed to JSON-encode Oxygen document envelope.', 'oxygen-html-converter')
            );
        }

        if (function_exists('update_post_meta')) {
            update_post_meta($postId, $this->dataMetaKey(), wp_slash($envelope));
        }

        if (function_exists('clean_post_cache')) {
            clean_post_cache($postId);
        }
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

    /**
     * Invoke Oxygen's first-party html-to-page importer under the design lock.
     *
     * Entry-point preference:
     * 1. `wp_get_ability('oxygen/html-to-page')->execute($input)` when the WordPress
     *    Abilities API is active (WP 6.9+ or Agent Connector): public contract, runs
     *    JSON Schema validation, vendor permission callback, and the design lock wrapper.
     * 2. `breakdance_mcp_with_design_lock(fn () => breakdance_ability_html_to_page($input))`
     *    on WordPress 6.5–6.8 without Abilities API: acquires the exact same 30 s DB mutex
     *    and refreshes the design store cache before running the importer.
     *
     * Never calls `breakdance_ability_html_to_page()` unlocked and never instantiates
     * `Oxygen_Html_To_Page_Converter` directly.
     */
    public function htmlToPage(int $postId, string $html, array $args = []): array|WP_Error
    {
        $unsupported = $this->unsupportedReason();
        if ($unsupported !== null) {
            return $this->makeWpError('ohc_runtime_unsupported', $unsupported);
        }

        $input = [
            'post_id' => $postId,
            'html' => $html,
        ];

        if (isset($args['parent_id']) && is_int($args['parent_id']) && $args['parent_id'] >= 1) {
            $input['parent_id'] = $args['parent_id'];
        }

        if (isset($args['position']) && is_int($args['position']) && $args['position'] >= 0) {
            $input['position'] = $args['position'];
        }

        if (isset($args['collection']) && is_string($args['collection']) && trim($args['collection']) !== '') {
            $input['collection'] = trim($args['collection']);
        }

        if (
            isset($args['variables_collection'])
            && is_string($args['variables_collection'])
            && trim($args['variables_collection']) !== ''
        ) {
            $input['variables_collection'] = trim($args['variables_collection']);
        }

        if (function_exists('wp_get_ability')) {
            $ability = wp_get_ability('oxygen/html-to-page');
            if (is_object($ability) && method_exists($ability, 'execute')) {
                $result = $ability->execute($input);
                if ($result instanceof WP_Error || is_array($result)) {
                    return $result;
                }

                return $this->makeWpError(
                    'ohc_unexpected_ability_result',
                    __('Oxygen html-to-page ability returned an unexpected response.', 'oxygen-html-converter')
                );
            }
        }

        if (function_exists('breakdance_mcp_with_design_lock') && function_exists('breakdance_ability_html_to_page')) {
            $result = breakdance_mcp_with_design_lock(
                static fn () => breakdance_ability_html_to_page($input)
            );

            if ($result instanceof WP_Error || is_array($result)) {
                return $result;
            }

            return $this->makeWpError(
                'ohc_unexpected_importer_result',
                __('Oxygen html-to-page importer returned an unexpected response.', 'oxygen-html-converter')
            );
        }

        return $this->makeWpError(
            'ohc_importer_unavailable',
            __('Oxygen\'s first-party html-to-page importer is unavailable.', 'oxygen-html-converter')
        );
    }

    public function snapshotDesignStore(): array
    {
        if (function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectors')) {
            $selectors = \Breakdance\BreakdanceOxygen\Selectors\getOxySelectors(true);
        } elseif (function_exists('\Breakdance\Data\get_global_option')) {
            $selectors = \Breakdance\Data\get_global_option('oxy_selectors_json_string');
        } else {
            $selectors = $this->readJsonOption($this->optionPrefix() . 'oxy_selectors_json_string');
        }

        if (function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectorsCollections')) {
            $selectorCollections = \Breakdance\BreakdanceOxygen\Selectors\getOxySelectorsCollections();
        } elseif (function_exists('\Breakdance\Data\get_global_option')) {
            $selectorCollections = \Breakdance\Data\get_global_option('oxy_selectors_collections_json_string');
        } else {
            $selectorCollections = $this->readJsonOption($this->optionPrefix() . 'oxy_selectors_collections_json_string');
        }

        if (function_exists('\Breakdance\Variables\getVariables')) {
            $variables = \Breakdance\Variables\getVariables();
        } elseif (function_exists('\Breakdance\Data\get_global_option')) {
            $variables = \Breakdance\Data\get_global_option('variables_json_string');
        } else {
            $variables = $this->readJsonOption($this->optionPrefix() . 'variables_json_string');
        }

        if (function_exists('\Breakdance\Variables\getVariablesCollections')) {
            $variableCollections = \Breakdance\Variables\getVariablesCollections();
        } elseif (function_exists('\Breakdance\Data\get_global_option')) {
            $variableCollections = \Breakdance\Data\get_global_option('variables_collections_json_string');
        } else {
            $variableCollections = $this->readJsonOption($this->optionPrefix() . 'variables_collections_json_string');
        }

        return [
            'selectors' => $this->normalizeRecordList($selectors),
            'selectorCollections' => $this->normalizeStringList($selectorCollections),
            'variables' => $this->normalizeRecordList($variables),
            'variableCollections' => $this->normalizeStringList($variableCollections),
        ];
    }

    public function restoreDesignStore(array $snapshot): void
    {
        $selectors = $this->normalizeRecordList($snapshot['selectors'] ?? []);
        $selectorCollections = $this->normalizeStringList($snapshot['selectorCollections'] ?? []);
        $variables = $this->normalizeRecordList($snapshot['variables'] ?? []);
        $variableCollections = $this->normalizeStringList($snapshot['variableCollections'] ?? []);

        $restore = function () use ($selectors, $selectorCollections, $variables, $variableCollections): void {
            if (function_exists('\Breakdance\BreakdanceOxygen\Selectors\saveSelectors')) {
                $selectorsJson = wp_json_encode([
                    'selectors' => $selectors,
                    'collections' => $selectorCollections,
                ]);
                if (!is_string($selectorsJson)) {
                    throw new RuntimeException(
                        esc_html__('Failed to encode Oxygen selectors snapshot.', 'oxygen-html-converter')
                    );
                }
                \Breakdance\BreakdanceOxygen\Selectors\saveSelectors($selectorsJson);
            } elseif (function_exists('\Breakdance\Data\set_global_option')) {
                \Breakdance\Data\set_global_option('oxy_selectors_collections_json_string', $selectorCollections);
                \Breakdance\Data\set_global_option('oxy_selectors_json_string', $selectors);
            } elseif (function_exists('update_option')) {
                update_option(
                    $this->optionPrefix() . 'oxy_selectors_collections_json_string',
                    wp_json_encode($selectorCollections),
                    false
                );
                update_option(
                    $this->optionPrefix() . 'oxy_selectors_json_string',
                    wp_json_encode($selectors),
                    false
                );
            }

            if (function_exists('\Breakdance\Variables\saveVariables')) {
                $variablesJson = wp_json_encode([
                    'variables' => $variables,
                    'collections' => $variableCollections,
                ]);
                if (!is_string($variablesJson)) {
                    throw new RuntimeException(
                        esc_html__('Failed to encode Oxygen variables snapshot.', 'oxygen-html-converter')
                    );
                }
                \Breakdance\Variables\saveVariables($variablesJson);
            } elseif (function_exists('\Breakdance\Data\set_global_option')) {
                \Breakdance\Data\set_global_option('variables_collections_json_string', $variableCollections);
                \Breakdance\Data\set_global_option('variables_json_string', $variables);
            } elseif (function_exists('update_option')) {
                update_option(
                    $this->optionPrefix() . 'variables_collections_json_string',
                    wp_json_encode($variableCollections),
                    false
                );
                update_option(
                    $this->optionPrefix() . 'variables_json_string',
                    wp_json_encode($variables),
                    false
                );
            }
        };

        if (function_exists('breakdance_mcp_with_design_lock')) {
            $lockResult = breakdance_mcp_with_design_lock($restore);
            if ($lockResult instanceof WP_Error) {
                $message = trim($lockResult->get_error_message());
                throw new RuntimeException(
                    esc_html(
                        $message !== ''
                            ? $message
                            : __('Could not acquire Oxygen design store lock to restore snapshot.', 'oxygen-html-converter')
                    )
                );
            }

            return;
        }

        $restore();
    }

    public function regenerateCss(int $postId): void
    {
        if (function_exists('\Breakdance\BreakdanceOxygen\Selectors\saveSelectorsCacheStore')) {
            \Breakdance\BreakdanceOxygen\Selectors\saveSelectorsCacheStore([]);
        }

        if (function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectors')) {
            \Breakdance\BreakdanceOxygen\Selectors\getOxySelectors(true);
        }

        if (function_exists('\Breakdance\Render\generateCacheForGlobalSettings')) {
            \Breakdance\Render\generateCacheForGlobalSettings();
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
            return (string) add_query_arg(
                [
                    'oxygen' => 'builder',
                    'id' => $postId,
                ],
                $baseUrl
            );
        }

        $separator = str_contains($baseUrl, '?') ? '&' : '?';

        return $baseUrl . $separator . http_build_query([
            'oxygen' => 'builder',
            'id' => $postId,
        ]);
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
        return function_exists('breakdance_ability_html_to_page')
            && function_exists('breakdance_mcp_with_design_lock');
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

    private function optionPrefix(): string
    {
        if (function_exists('\Breakdance\BreakdanceOxygen\Strings\__bdox')) {
            $prefix = \Breakdance\BreakdanceOxygen\Strings\__bdox('meta_prefix');
            if (is_string($prefix) && $prefix !== '') {
                return $prefix;
            }
        }

        return 'oxygen_';
    }

    private function dataMetaKey(): string
    {
        return $this->metaPrefix() . 'data';
    }

    private function readJsonOption(string $optionName): mixed
    {
        if (!function_exists('get_option')) {
            return [];
        }

        $raw = get_option($optionName, false);
        if (is_array($raw)) {
            return $raw;
        }

        if (!is_string($raw) || trim($raw) === '') {
            return [];
        }

        $decoded = json_decode($raw, true);

        return is_array($decoded) ? $decoded : [];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function normalizeRecordList(mixed $value): array
    {
        if (!is_array($value)) {
            return [];
        }

        $list = [];
        foreach ($value as $item) {
            if (is_array($item)) {
                $list[] = $item;
            }
        }

        return $list;
    }

    /**
     * @return list<string>
     */
    private function normalizeStringList(mixed $value): array
    {
        if (!is_array($value)) {
            return [];
        }

        $list = [];
        foreach ($value as $item) {
            if (is_string($item) && $item !== '') {
                $list[] = $item;
            }
        }

        return array_values(array_unique($list));
    }

    private function makeWpError(string $code, string $message): WP_Error
    {
        $error = new WP_Error();
        $reflection = new \ReflectionClass($error);
        if ($reflection->hasMethod('add')) {
            $reflection->getMethod('add')->invoke($error, $code, $message);
            return $error;
        }

        return new WP_Error($message);
    }
}
