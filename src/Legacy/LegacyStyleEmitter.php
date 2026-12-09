<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Legacy;

/**
 * Read-only runtime CSS emitter for pages imported by Oxygen HTML Converter 0.9.x.
 *
 * Emits CSS previously stored in:
 * - Post meta `_oxy_html_converter_page_styles` (per-page scoped fallback CSS)
 * - Option `oxy_html_converter_global_styles` (global fallback CSS library)
 *
 * New 1.0+ imports store all styles natively in Oxygen selectors or a native
 * Oxygen CssCode element and do not write to these legacy stores.
 */
final class LegacyStyleEmitter
{
    public const PAGE_META_KEY = '_oxy_html_converter_page_styles';
    public const GLOBAL_OPTION_NAME = 'oxy_html_converter_global_styles';

    /** @var (callable(): int)|null */
    private $pageCounter;

    /**
     * @param (callable(): int)|null $pageCounter Optional page-count override for unit testing.
     */
    public function __construct(?callable $pageCounter = null)
    {
        $this->pageCounter = $pageCounter;
    }

    public function registerHooks(): void
    {
        if ($this->hasGlobalStyles()) {
            add_action('wp_enqueue_scripts', [$this, 'enqueueGlobalStyles'], 20);
            add_action('admin_enqueue_scripts', [$this, 'enqueueGlobalStyles'], 20);
        }

        add_action('wp_footer', [$this, 'printPageScopedStyles'], 9999);
        add_action('admin_footer', [$this, 'printPageScopedStyles'], 9999);
        add_action('admin_notices', [$this, 'renderAdminNotice']);
    }

    public function hasLegacyData(): bool
    {
        return $this->hasGlobalStyles() || $this->countLegacyPages() > 0;
    }

    public function hasGlobalStyles(): bool
    {
        return $this->getGlobalCss() !== '';
    }

    public function getGlobalCss(): string
    {
        if (!function_exists('get_option')) {
            return '';
        }

        $raw = get_option(self::GLOBAL_OPTION_NAME, []);
        if (is_string($raw)) {
            $decoded = json_decode($raw, true);
            $raw = is_array($decoded) ? $decoded : [];
        }

        if (!is_array($raw)) {
            return '';
        }

        $styles = is_array($raw['styles'] ?? null) ? array_values($raw['styles']) : [];
        if ($styles === []) {
            return '';
        }

        usort($styles, static function (mixed $left, mixed $right): int {
            $leftOrder = is_array($left) ? (int) ($left['cascadeOrder'] ?? 0) : 0;
            $rightOrder = is_array($right) ? (int) ($right['cascadeOrder'] ?? 0) : 0;
            return $leftOrder <=> $rightOrder;
        });

        $css = [];
        foreach ($styles as $style) {
            if (!is_array($style)) {
                continue;
            }
            $value = is_string($style['css'] ?? null) ? trim($style['css']) : '';
            if ($value !== '') {
                $css[] = $value;
            }
        }

        return trim(implode("\n\n", array_values(array_unique($css))));
    }

    public function getPageCss(int $postId): string
    {
        if ($postId < 1 || !function_exists('get_post_meta')) {
            return '';
        }

        $raw = get_post_meta($postId, self::PAGE_META_KEY, true);
        if (!is_string($raw) || $raw === '') {
            return '';
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            $decoded = json_decode(stripslashes($raw), true);
        }

        if (!is_array($decoded)) {
            return '';
        }

        return is_string($decoded['css'] ?? null) ? trim($decoded['css']) : '';
    }

    public function countLegacyPages(): int
    {
        if ($this->pageCounter !== null) {
            return max(0, (int) ($this->pageCounter)());
        }

        global $wpdb;
        if (is_object($wpdb) && isset($wpdb->postmeta) && method_exists($wpdb, 'prepare') && method_exists($wpdb, 'get_var')) {
            $sql = $wpdb->prepare(
                "SELECT COUNT(DISTINCT post_id) FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value != ''",
                self::PAGE_META_KEY
            );
            return max(0, (int) $wpdb->get_var($sql));
        }

        if (isset($GLOBALS['__wp_post_meta']) && is_array($GLOBALS['__wp_post_meta'])) {
            $count = 0;
            foreach ($GLOBALS['__wp_post_meta'] as $postId => $meta) {
                if (is_numeric($postId) && is_array($meta) && $this->getPageCss((int) $postId) !== '') {
                    $count++;
                }
            }
            return $count;
        }

        return 0;
    }

    public function enqueueGlobalStyles(string $hook = ''): void
    {
        unset($hook);

        if (!$this->shouldRenderInCurrentRequest()) {
            return;
        }

        $css = $this->getGlobalCss();
        if ($css === '') {
            return;
        }

        $css = str_ireplace('</style', '<\/style', $css);
        $version = defined('OXY_HTML_CONVERTER_VERSION') ? (string) OXY_HTML_CONVERTER_VERSION : '1.0.0';

        if (function_exists('wp_register_style')) {
            wp_register_style('oxy-html-converter-global-styles', false, [], $version);
        }
        if (function_exists('wp_enqueue_style')) {
            wp_enqueue_style('oxy-html-converter-global-styles', false, [], $version);
        }
        if (function_exists('wp_add_inline_style')) {
            wp_add_inline_style('oxy-html-converter-global-styles', $css);
        }
    }

    public function printPageScopedStyles(): void
    {
        if (!$this->shouldRenderInCurrentRequest()) {
            return;
        }

        $postId = $this->resolveCurrentPostId();
        $css = $postId > 0 ? $this->getPageCss($postId) : '';
        if ($css === '') {
            return;
        }

        $css = str_ireplace('</style', '<\/style', $css);
        // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Raw CSS output; closing style tags are neutralized above.
        echo "\n<style id=\"oxy-html-converter-page-styles-inline-css\">\n" . $css . "\n</style>\n";
    }

    public function renderAdminNotice(): void
    {
        $capability = (string) apply_filters('oxy_html_converter_required_capability', 'manage_options');
        if (!current_user_can($capability !== '' ? $capability : 'manage_options')) {
            return;
        }

        $pageCount = $this->countLegacyPages();
        $hasGlobal = $this->hasGlobalStyles();
        if ($pageCount === 0 && !$hasGlobal) {
            return;
        }

        if ($pageCount > 0 && $hasGlobal) {
            $message = sprintf(
                /* translators: %d: number of WordPress pages using legacy 0.9.x styles. */
                _n(
                    'Oxygen HTML Converter is serving legacy 0.9.x runtime CSS for %d page and global legacy styles. Keep this plugin active until those pages are re-imported with Oxygen 6.2.',
                    'Oxygen HTML Converter is serving legacy 0.9.x runtime CSS for %d pages and global legacy styles. Keep this plugin active until those pages are re-imported with Oxygen 6.2.',
                    $pageCount,
                    'oxygen-html-converter'
                ),
                $pageCount
            );
        } elseif ($pageCount > 0) {
            $message = sprintf(
                /* translators: %d: number of WordPress pages using legacy 0.9.x styles. */
                _n(
                    'Oxygen HTML Converter is serving legacy 0.9.x runtime CSS for %d page. Keep this plugin active until that page is re-imported.',
                    'Oxygen HTML Converter is serving legacy 0.9.x runtime CSS for %d pages. Keep this plugin active until those pages are re-imported.',
                    $pageCount,
                    'oxygen-html-converter'
                ),
                $pageCount
            );
        } else {
            $message = __(
                'Oxygen HTML Converter is serving legacy 0.9.x global runtime CSS. Keep this plugin active until legacy pages are re-imported.',
                'oxygen-html-converter'
            );
        }

        echo '<div class="notice notice-info"><p>' . esc_html($message) . '</p></div>';
    }

    private function shouldRenderInCurrentRequest(): bool
    {
        if (function_exists('is_admin') && is_admin()) {
            return $this->isOxygenBuilderRequest();
        }

        return true;
    }

    private function isOxygenBuilderRequest(): bool
    {
        // phpcs:disable WordPress.Security.NonceVerification.Recommended -- Read-only route detection for legacy CSS emission.
        $oxygenParam = isset($_GET['oxygen']) && is_scalar($_GET['oxygen']) ? sanitize_text_field((string) wp_unslash($_GET['oxygen'])) : '';
        $breakdanceParam = isset($_GET['breakdance']) && is_scalar($_GET['breakdance']) ? sanitize_text_field((string) wp_unslash($_GET['breakdance'])) : '';

        $isBuilderLoader = $oxygenParam === 'builder'
            || $breakdanceParam === 'builder'
            || isset($_GET['ct_builder']);

        $isBuilderIframe = !empty($_GET['breakdance_iframe'])
            || !empty($_GET['oxygen_iframe'])
            || !empty($_GET['breakdance_gutenberg_iframe'])
            || (defined('OXYGEN_IFRAME') && OXYGEN_IFRAME);
        // phpcs:enable WordPress.Security.NonceVerification.Recommended

        return $isBuilderLoader || $isBuilderIframe;
    }

    private function resolveCurrentPostId(): int
    {
        if (function_exists('get_queried_object_id')) {
            $postId = (int) get_queried_object_id();
            if ($postId > 0) {
                return $postId;
            }
        }

        foreach (['post', 'post_id', 'id', 'page_id'] as $key) {
            // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only route detection for legacy CSS emission.
            if (!isset($_GET[$key]) || !is_scalar($_GET[$key])) {
                continue;
            }
            // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only route detection for legacy CSS emission.
            $postId = absint((string) wp_unslash($_GET[$key]));
            if ($postId > 0) {
                return $postId;
            }
        }

        return 0;
    }
}
