<?php

declare(strict_types=1);

namespace OxyHtmlConverter;

use OxyHtmlConverter\Abilities\ImportAbilities;
use OxyHtmlConverter\Admin\ToolPage;
use OxyHtmlConverter\Ajax\ImportController;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\OxygenRuntime;
use OxyHtmlConverter\Import\OxygenRuntimeInterface;
use OxyHtmlConverter\Import\StyleLifecycleManager;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;

/**
 * Main plugin coordinator for HTML Importer for Oxygen.
 */
final class Plugin
{
    private const LEGACY_PAGE_META_KEY = '_oxy_html_converter_page_styles';
    private const LEGACY_GLOBAL_OPTION_NAME = 'oxy_html_converter_global_styles';
    private const LEGACY_DISMISSED_NOTICE_USER_META = '_ohc_dismissed_legacy_notice';
    private const LEGACY_DISMISS_QUERY_ARG = 'ohc_dismiss_legacy_notice';
    private const LEGACY_DISMISS_AJAX_ACTION = 'oxy_html_dismiss_legacy_notice';

    private const TOOL_MENU_SLUG = 'oxy-html-converter';
    private const TOOL_OXYGEN_SUBMENU_SLUG = 'oxy-html-converter-oxygen';
    private const TOOL_LEGACY_MENU_SLUG = 'oxy-html-converter-tool';

    /** @var list<string> */
    private const LEGACY_NOTICE_SCREEN_IDS = [
        'plugins',
        'plugins-network',
        'tools_page_oxy-html-converter',
        'oxygen_page_oxy-html-converter-oxygen',
        'oxygen_admin_page_oxy-html-converter-oxygen',
    ];

    private static ?self $instance = null;

    private ?OxygenRuntimeInterface $runtime = null;
    private ?ImportJournal $journal = null;
    private ?ImportService $importService = null;
    private ?StyleLifecycleManager $lifecycleManager = null;
    private ?ImportController $ajaxController = null;
    private ?ToolPage $toolPage = null;
    private ?ImportAbilities $abilities = null;
    private ?LegacyStyleEmitter $legacyEmitter = null;

    public static function getInstance(): self
    {
        if (self::$instance === null) {
            self::$instance = new self();
        }

        return self::$instance;
    }

    public static function resetInstance(): void
    {
        self::$instance = null;
    }

    public function __construct(
        ?OxygenRuntimeInterface $runtime = null,
        ?ImportJournal $journal = null,
        ?ImportService $importService = null,
        ?LegacyStyleEmitter $legacyEmitter = null,
    ) {
        $this->runtime = $runtime;
        $this->journal = $journal;
        $this->importService = $importService;
        $this->legacyEmitter = $legacyEmitter;

        $this->init();
    }

    private function init(): void
    {
        // Exact style lifecycle & automatic garbage collection hooks (all lazy — zero front-end class loads).
        add_action('before_delete_post', function (mixed $postId): void {
            if (is_numeric($postId) && (int) $postId > 0) {
                $this->lifecycleManager()->handleBeforeDeletePost((int) $postId);
            }
        });
        add_action('transition_post_status', function (mixed $newStatus, mixed $oldStatus, mixed $post): void {
            if (is_string($newStatus) && is_string($oldStatus) && $newStatus !== $oldStatus) {
                if ($newStatus === 'trash' || $oldStatus === 'trash' || $oldStatus === 'auto-draft') {
                    $this->lifecycleManager()->handleTransitionPostStatus($newStatus, $oldStatus, $post);
                }
            }
        }, 10, 3);
        add_action('wp_restore_post_revision', function (mixed $postId, mixed $revisionId): void {
            if (is_numeric($postId) && is_numeric($revisionId) && (int) $postId > 0 && (int) $revisionId > 0) {
                $this->lifecycleManager()->handleRevisionRestored((int) $postId, (int) $revisionId);
            }
        }, 10, 2);
        add_action('breakdance_after_save_document', function (mixed $postId): void {
            if (is_numeric($postId) && (int) $postId > 0) {
                $this->lifecycleManager()->flushDeferredPost((int) $postId);
            }
        });
        $metaChangedHandler = function (mixed $metaId, mixed $postId, mixed $metaKey): void {
            unset($metaId);
            if (
                is_numeric($postId)
                && (int) $postId > 0
                && is_string($metaKey)
                && ($metaKey === '_oxygen_data' || $metaKey === '_breakdance_data')
            ) {
                $this->lifecycleManager()->handleOxygenMetaChanged((int) $postId, $metaKey);
            }
        };
        add_action('added_post_meta', $metaChangedHandler, 10, 3);
        add_action('updated_post_meta', $metaChangedHandler, 10, 3);
        add_action('deleted_post_meta', $metaChangedHandler, 10, 3);

        // Read-only 0.9.x legacy style emission & dismissible admin notice (loaded only when needed).
        if ($this->hasPotentialLegacyGlobalStyles()) {
            add_action('wp_enqueue_scripts', function (mixed $hook = ''): void {
                $this->legacyEmitter()->enqueueGlobalStyles(is_string($hook) ? $hook : '');
            }, 20);
            add_action('admin_enqueue_scripts', function (mixed $hook = ''): void {
                if ($this->legacyEmitter !== null || $this->isOxygenBuilderRequest()) {
                    $this->legacyEmitter()->enqueueGlobalStyles(is_string($hook) ? $hook : '');
                }
            }, 20);
        }

        add_action('wp_footer', function (): void {
            $this->maybePrintLegacyPageStyles();
        }, 9999);
        add_action('admin_footer', function (): void {
            $this->maybePrintLegacyPageStyles();
        }, 9999);
        add_action('admin_init', function (): void {
            // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only query arg presence gate; LegacyStyleEmitter verifies the nonce.
            if ($this->legacyEmitter === null && empty($_GET[self::LEGACY_DISMISS_QUERY_ARG])) {
                return;
            }
            $this->legacyEmitter()->handleDismissNoticeRequest();
        });
        add_action('wp_ajax_' . self::LEGACY_DISMISS_AJAX_ACTION, function (): void {
            $this->legacyEmitter()->handleAjaxDismissNotice();
        });
        add_action('admin_notices', function (): void {
            $this->maybeRenderLegacyAdminNotice();
        });

        // Admin tool screen (loaded only when visiting the tool screen or legacy bookmark redirect).
        add_action('admin_menu', function (): void {
            $this->addToolMenuPages();
        }, 99);
        add_action('admin_menu', function (): void {
            // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only admin page slug check before loading ToolPage.
            $page = isset($_GET['page']) && is_scalar($_GET['page']) ? sanitize_key((string) wp_unslash($_GET['page'])) : '';
            if ($page !== self::TOOL_LEGACY_MENU_SLUG) {
                return;
            }
            $this->toolPage()->maybeRedirectLegacySlug();
        }, 100);
        add_action('admin_enqueue_scripts', function (mixed $hook = ''): void {
            $hookName = is_string($hook) ? $hook : '';
            if (!$this->isToolPageHook($hookName)) {
                return;
            }
            $this->toolPage()->enqueueAssets($hookName);
        });

        // AJAX endpoints (loaded only when the specific AJAX action runs).
        add_action('wp_ajax_oxy_html_import_compiled', function (): void {
            $this->ajaxController()->handleImportCompiled();
        });
        add_action('wp_ajax_oxy_html_undo_import', function (): void {
            $this->ajaxController()->handleUndoImport();
        });
        add_action('wp_ajax_oxy_html_search_targets', function (): void {
            $this->ajaxController()->handleSearchTargets();
        });
        add_action('wp_ajax_oxy_html_site_info', function (): void {
            $this->ajaxController()->handleSiteInfo();
        });
        add_action('wp_ajax_oxy_html_unused_selectors_preview', function (): void {
            $this->ajaxController()->handleUnusedSelectorsPreview();
        });
        add_action('wp_ajax_oxy_html_unused_selectors_remove', function (): void {
            $this->ajaxController()->handleUnusedSelectorsRemove();
        });
        add_action('wp_ajax_oxy_html_unused_selectors_restore', function (): void {
            $this->ajaxController()->handleUnusedSelectorsRestore();
        });

        // WordPress 6.9+ Abilities API (registered on demand across REST, MCP, WP-CLI, and admin).
        add_action('wp_abilities_api_categories_init', function (): void {
            $this->abilities()->registerCategory();
        });
        add_action('wp_abilities_api_init', function (): void {
            $this->abilities()->registerAbilities();
        });

        // Defer runtime & Pro compatibility checks until admin_notices (after `init`
        // and textdomain loading, and only for authorized admin users).
        add_action('admin_notices', [$this, 'renderUnsupportedRuntimeNotice']);
        add_action('admin_notices', [$this, 'renderIncompatibleProNotice']);
    }

    public function renderUnsupportedRuntimeNotice(): void
    {
        if (!$this->currentUserHasRequiredCapability()) {
            return;
        }

        $reason = $this->runtime()->unsupportedReason();
        if ($reason === null || trim($reason) === '') {
            return;
        }

        echo '<div class="notice notice-error"><p><strong>'
            . esc_html__('HTML Importer for Oxygen:', 'oxygen-html-converter')
            . '</strong> '
            . esc_html($reason)
            . ' '
            . esc_html__(
                'Requirements: WordPress 6.9+, PHP 8.2+, Oxygen Builder 6.2+ with "Agents & MCP" enabled (Oxygen 6.1 and older are not supported — use 0.9.x there), and a Chromium-based browser for the admin screen during the beta.',
                'oxygen-html-converter'
            )
            . '</p></div>';
    }

    public function isIncompatibleProActive(?string $proVersionOverride = null, ?bool $proClassExistsOverride = null): bool
    {
        $version = ($proVersionOverride !== null && trim($proVersionOverride) !== '') ? trim($proVersionOverride) : null;
        if ($version === null && defined('OXY_HTML_CONVERTER_PRO_VERSION') && is_string(OXY_HTML_CONVERTER_PRO_VERSION)) {
            $version = trim(OXY_HTML_CONVERTER_PRO_VERSION);
        }

        if ($version !== null && $version !== '') {
            return version_compare($version, '1.0.0-alpha', '<');
        }

        return $proClassExistsOverride ?? class_exists('\OxyHtmlConverterPro\Plugin');
    }

    public function renderIncompatibleProNotice(): void
    {
        if (!$this->currentUserHasRequiredCapability()) {
            return;
        }

        if (!$this->isIncompatibleProActive()) {
            return;
        }

        echo '<div class="notice notice-warning"><p><strong>'
            . esc_html__('HTML Importer for Oxygen:', 'oxygen-html-converter')
            . '</strong> '
            . esc_html__(
                'An older 0.9.x version of the legacy Pro add-on is active. Version 1.0 removed the legacy 0.9.x conversion hooks, so the legacy Pro add-on has no effect and should be updated or deactivated.',
                'oxygen-html-converter'
            )
            . '</p></div>';
    }

    private function runtime(): OxygenRuntimeInterface
    {
        if ($this->runtime === null) {
            $this->runtime = new OxygenRuntime();
        }

        return $this->runtime;
    }

    private function journal(): ImportJournal
    {
        if ($this->journal === null) {
            $this->journal = new ImportJournal();
        }

        return $this->journal;
    }

    private function importService(): ImportService
    {
        if ($this->importService === null) {
            $this->importService = new ImportService($this->runtime(), null, $this->journal(), $this->lifecycleManager());
        }

        return $this->importService;
    }

    private function lifecycleManager(): StyleLifecycleManager
    {
        if ($this->lifecycleManager === null) {
            $journal = $this->journal();
            $this->lifecycleManager = new StyleLifecycleManager(
                $this->runtime(),
                $journal->registryStore(),
                $journal
            );
        }

        return $this->lifecycleManager;
    }

    private function legacyEmitter(): LegacyStyleEmitter
    {
        if ($this->legacyEmitter === null) {
            $this->legacyEmitter = new LegacyStyleEmitter();
        }

        return $this->legacyEmitter;
    }

    private function ajaxController(): ImportController
    {
        if ($this->ajaxController === null) {
            $this->ajaxController = new ImportController(
                null,
                null,
                null,
                fn (): OxygenRuntimeInterface => $this->runtime(),
                fn (): ImportService => $this->importService(),
                fn (): ImportJournal => $this->journal(),
            );
        }

        return $this->ajaxController;
    }

    private function toolPage(): ToolPage
    {
        if ($this->toolPage === null) {
            $this->toolPage = new ToolPage(
                null,
                null,
                fn (): OxygenRuntimeInterface => $this->runtime(),
                fn (): LegacyStyleEmitter => $this->legacyEmitter(),
            );
        }

        return $this->toolPage;
    }

    private function abilities(): ImportAbilities
    {
        if ($this->abilities === null) {
            $this->abilities = new ImportAbilities(
                null,
                null,
                fn (): OxygenRuntimeInterface => $this->runtime(),
                fn (): ImportService => $this->importService(),
            );
        }

        return $this->abilities;
    }

    private function addToolMenuPages(): void
    {
        $capability = $this->requiredCapability();
        $renderCallback = function (): void {
            $this->toolPage()->renderPage();
        };

        add_management_page(
            __('HTML Importer for Oxygen', 'oxygen-html-converter'),
            __('HTML Importer for Oxygen', 'oxygen-html-converter'),
            $capability,
            self::TOOL_MENU_SLUG,
            $renderCallback
        );

        if ($this->oxygenMenuExists()) {
            add_submenu_page(
                'oxygen',
                __('HTML Importer for Oxygen', 'oxygen-html-converter'),
                __('HTML Importer for Oxygen', 'oxygen-html-converter'),
                $capability,
                self::TOOL_OXYGEN_SUBMENU_SLUG,
                $renderCallback
            );
        }
    }

    private function oxygenMenuExists(): bool
    {
        global $menu;
        if (!is_array($menu)) {
            return false;
        }
        foreach ($menu as $item) {
            if (is_array($item) && ($item[2] ?? null) === 'oxygen') {
                return true;
            }
        }
        return false;
    }

    private function isToolPageHook(string $hook): bool
    {
        return in_array($hook, [
            'tools_page_' . self::TOOL_MENU_SLUG,
            'oxygen_page_' . self::TOOL_OXYGEN_SUBMENU_SLUG,
            'oxygen_admin_page_' . self::TOOL_OXYGEN_SUBMENU_SLUG,
        ], true);
    }

    private function hasPotentialLegacyGlobalStyles(): bool
    {
        if ($this->legacyEmitter !== null) {
            return $this->legacyEmitter->hasGlobalStyles();
        }

        if (function_exists('wp_load_alloptions')) {
            $allOptions = wp_load_alloptions();
            if (array_key_exists(self::LEGACY_GLOBAL_OPTION_NAME, $allOptions)) {
                return $this->isNonEmptyLegacyOptionValue($allOptions[self::LEGACY_GLOBAL_OPTION_NAME]);
            }

            // Not autoloaded does not mean absent: 0.9.x stored this option without an
            // autoload flag, so WordPress 6.6+ marks large values "auto-off". Fall through
            // to get_option(), which costs at most one indexed query per request.
        }

        if (!function_exists('get_option')) {
            return false;
        }

        return $this->isNonEmptyLegacyOptionValue(get_option(self::LEGACY_GLOBAL_OPTION_NAME, ''));
    }

    private function isNonEmptyLegacyOptionValue(mixed $raw): bool
    {
        if (is_string($raw)) {
            return trim($raw) !== '';
        }

        return is_array($raw) && $raw !== [];
    }

    private function maybePrintLegacyPageStyles(): void
    {
        if ($this->legacyEmitter !== null) {
            $this->legacyEmitter->printPageScopedStyles();
            return;
        }

        if (function_exists('is_admin') && is_admin() && !$this->isOxygenBuilderRequest()) {
            return;
        }

        $postId = $this->resolveCurrentPostId();
        if ($postId < 1 || !function_exists('get_post_meta')) {
            return;
        }

        $raw = get_post_meta($postId, self::LEGACY_PAGE_META_KEY, true);
        if (!is_string($raw) || trim($raw) === '') {
            return;
        }

        $this->legacyEmitter()->printPageScopedStyles();
    }

    private function maybeRenderLegacyAdminNotice(): void
    {
        if ($this->legacyEmitter !== null) {
            $this->legacyEmitter->renderAdminNotice();
            return;
        }

        if (!$this->currentUserHasRequiredCapability()) {
            return;
        }

        if (!$this->isRelevantLegacyNoticeScreen()) {
            return;
        }

        if ($this->isLegacyNoticeDismissedForCurrentUser()) {
            return;
        }

        $this->legacyEmitter()->renderAdminNotice();
    }

    private function isRelevantLegacyNoticeScreen(): bool
    {
        if (!function_exists('get_current_screen')) {
            return true;
        }
        $screen = get_current_screen();
        if (!is_object($screen) || !isset($screen->id) || !is_string($screen->id) || $screen->id === '') {
            return true;
        }
        return in_array($screen->id, self::LEGACY_NOTICE_SCREEN_IDS, true);
    }

    private function isLegacyNoticeDismissedForCurrentUser(): bool
    {
        if (!function_exists('get_current_user_id') || !function_exists('get_user_meta')) {
            return false;
        }
        $userId = (int) get_current_user_id();
        if ($userId < 1) {
            return false;
        }
        return !empty(get_user_meta($userId, self::LEGACY_DISMISSED_NOTICE_USER_META, true));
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

    private function requiredCapability(): string
    {
        $capability = 'manage_options';
        $filtered = (string) apply_filters('oxy_html_converter_required_capability', $capability);
        return trim($filtered) !== '' ? trim($filtered) : $capability;
    }

    private function currentUserHasRequiredCapability(): bool
    {
        return current_user_can($this->requiredCapability());
    }
}
