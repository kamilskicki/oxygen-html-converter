<?php

declare(strict_types=1);

/**
 * Namespaced Oxygen 6.2+ vendor API stubs loaded ONLY in isolated separate-process
 * tests inside OxygenRuntimeTest to verify production call shapes.
 */

namespace Breakdance\Admin\SettingsPage\AgentsAndMcpTab {
    function isMcpEnabled(): bool
    {
        return (bool) ($GLOBALS['__vendor_mcp_enabled'] ?? true);
    }
}

namespace Breakdance\Themeless {
    function modernNormalizeEnabled(): bool
    {
        return (bool) ($GLOBALS['__vendor_modern_normalize'] ?? false);
    }

    function getNormalizeCssUrl(): string
    {
        return modernNormalizeEnabled()
            ? 'https://site.test/wp-content/plugins/oxygen/plugin/themeless/modern-normalize.min.css'
            : 'https://site.test/wp-content/plugins/oxygen/plugin/themeless/normalize.min.css';
    }
}

namespace Breakdance\Settings {
    /** @return list<string> */
    function get_allowed_post_types(bool $includeInternal = false): array
    {
        unset($includeInternal);
        return $GLOBALS['__vendor_allowed_post_types'] ?? [
            'page',
            'post',
            'oxygen_template',
            'oxygen_header',
            'oxygen_footer',
            'oxygen_block',
            'oxygen_part',
        ];
    }
}

namespace Breakdance\Config\Breakpoints {
    /** @return list<array<string, mixed>> */
    function get_breakpoints(): array
    {
        return $GLOBALS['__vendor_breakpoints'] ?? [
            ['id' => 'breakpoint_tablet_landscape', 'maxWidth' => 1119],
            ['id' => 'breakpoint_tablet_portrait', 'maxWidth' => 1023],
            ['id' => 'breakpoint_phone_landscape', 'maxWidth' => 767],
            ['id' => 'breakpoint_phone_portrait', 'maxWidth' => 479],
            ['id' => 'breakpoint_band', 'minWidth' => 640, 'maxWidth' => 900],
        ];
    }
}

namespace Breakdance\Data {
    /** @return array<string, mixed>|false */
    function get_tree(int $postId): array|false
    {
        $GLOBALS['__vendor_calls'][] = ['fn' => 'get_tree', 'postId' => $postId];
        return $GLOBALS['__vendor_trees'][$postId] ?? false;
    }

    function save_document(
        string $treeJson,
        string $a,
        string $b,
        string $c,
        string $d,
        string $e,
        string $f,
        string $g,
        string $h,
        int $postId
    ): void {
        unset($a, $b, $c, $d, $e, $f, $g, $h);
        $GLOBALS['__vendor_calls'][] = ['fn' => 'save_document', 'postId' => $postId, 'treeJson' => $treeJson];
        $decoded = json_decode($treeJson, true);
        if (is_array($decoded)) {
            $GLOBALS['__vendor_trees'][$postId] = $decoded;
        }
    }

    function regenerate_global_settings_cache(): void
    {
        $GLOBALS['__vendor_calls'][] = ['fn' => 'regenerate_global_settings_cache'];
    }
}

namespace Breakdance\Render {
    function generateCacheForPost(int $postId): void
    {
        $GLOBALS['__vendor_calls'][] = ['fn' => 'generateCacheForPost', 'postId' => $postId];
    }
}

namespace Breakdance\BreakdanceOxygen\Selectors {
    /** @return list<array<string, mixed>> */
    function getOxySelectors(bool $refresh = false): array
    {
        $GLOBALS['__vendor_calls'][] = ['fn' => 'getOxySelectors', 'refresh' => $refresh];
        return $GLOBALS['__vendor_selectors'] ?? [];
    }

    /** @return list<string> */
    function getOxySelectorsCollections(): array
    {
        return $GLOBALS['__vendor_selector_collections'] ?? [];
    }

    function saveSelectors(string $json): void
    {
        $GLOBALS['__vendor_calls'][] = ['fn' => 'saveSelectors', 'json' => $json];
        $decoded = json_decode($json, true);
        if (is_array($decoded)) {
            $GLOBALS['__vendor_selectors'] = $decoded['selectors'] ?? [];
            $GLOBALS['__vendor_selector_collections'] = $decoded['collections'] ?? [];
        }
    }
}

namespace Breakdance\Variables {
    /** @return list<array<string, mixed>> */
    function getVariables(): array
    {
        $GLOBALS['__vendor_calls'][] = ['fn' => 'getVariables'];
        return $GLOBALS['__vendor_variables'] ?? [];
    }

    /** @return list<string> */
    function getVariablesCollections(): array
    {
        return $GLOBALS['__vendor_variable_collections'] ?? [];
    }

    function saveVariables(string $json): void
    {
        $GLOBALS['__vendor_calls'][] = ['fn' => 'saveVariables', 'json' => $json];
        $decoded = json_decode($json, true);
        if (is_array($decoded)) {
            $GLOBALS['__vendor_variables'] = $decoded['variables'] ?? [];
            $GLOBALS['__vendor_variable_collections'] = $decoded['collections'] ?? [];
        }
    }
}

namespace Breakdance\Admin {
    function get_builder_loader_url(int $postId): string
    {
        return 'https://site.test/?oxygen=builder&id=' . $postId . '&via=vendor';
    }
}

namespace {
    if (!defined('__BREAKDANCE_VERSION')) {
        define('__BREAKDANCE_VERSION', '6.2.3');
    }
    if (!defined('__BREAKDANCE_PLUGIN_FILE__')) {
        define('__BREAKDANCE_PLUGIN_FILE__', '/var/www/wordpress/wp-content/plugins/oxygen/plugin.php');
    }
    if (!defined('BREAKDANCE_MODE')) {
        define('BREAKDANCE_MODE', 'oxygen');
    }
    if (!defined('BREAKDANCE_ALL_EDITABLE_POST_TYPES')) {
        define('BREAKDANCE_ALL_EDITABLE_POST_TYPES', ['oxygen_template', 'oxygen_header', 'oxygen_footer', 'oxygen_block', 'oxygen_part']);
    }
    if (!defined('BREAKDANCE_POPUP_POST_TYPE')) {
        define('BREAKDANCE_POPUP_POST_TYPE', 'breakdance_popup');
    }
    if (!defined('BREAKDANCE_BANNED_POST_TYPES')) {
        define('BREAKDANCE_BANNED_POST_TYPES', ['attachment']);
    }

    function breakdance_mcp_with_design_lock(callable $callback): mixed
    {
        static $depth = 0;

        if ($depth > 0) {
            $GLOBALS['__vendor_lock_reentries'] = (int) ($GLOBALS['__vendor_lock_reentries'] ?? 0) + 1;
            return $callback();
        }

        if (!empty($GLOBALS['__vendor_lock_busy'])) {
            return new \WP_Error('Design store is locked by another request.');
        }

        $GLOBALS['__vendor_lock_acquisitions'] = (int) ($GLOBALS['__vendor_lock_acquisitions'] ?? 0) + 1;
        $depth++;
        try {
            return $callback();
        } finally {
            $depth--;
        }
    }

    /**
     * @param array<string, mixed> $tree
     */
    function breakdance_mcp_save_tree(array $tree, int $postId): void
    {
        $GLOBALS['__vendor_calls'][] = ['fn' => 'breakdance_mcp_save_tree', 'postId' => $postId];
        $GLOBALS['__vendor_trees'][$postId] = $tree;
    }

    function breakdance_mcp_css_prefix(): string
    {
        return 'oxy-site-';
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>|\WP_Error
     */
    function breakdance_ability_html_to_page(array $input): array|\WP_Error
    {
        $GLOBALS['__vendor_calls'][] = ['fn' => 'breakdance_ability_html_to_page', 'input' => $input];
        return [
            'success' => true,
            'inserted_element_ids' => [200],
            'created_selectors' => 1,
            'created_variables' => 0,
            'created_blocks' => [],
            'warnings' => [],
        ];
    }

    function wp_get_ability(string $name): ?object
    {
        if (empty($GLOBALS['__vendor_ability_enabled'])) {
            return null;
        }
        $GLOBALS['__vendor_calls'][] = ['fn' => 'wp_get_ability', 'name' => $name];
        return new class () {
            /**
             * @param array<string, mixed> $input
             * @return array<string, mixed>
             */
            public function execute(array $input): array
            {
                $GLOBALS['__vendor_calls'][] = ['fn' => 'ability.execute', 'input' => $input];
                return breakdance_mcp_with_design_lock(static fn () => [
                    'success' => true,
                    'inserted_element_ids' => [100],
                    'created_selectors' => 2,
                    'created_variables' => 1,
                    'created_blocks' => [],
                    'warnings' => [],
                ]);
            }
        };
    }
}
