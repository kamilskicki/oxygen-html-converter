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
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;

/**
 * Main plugin coordinator for HTML Importer for Oxygen.
 */
final class Plugin
{
    private static ?self $instance = null;

    private OxygenRuntimeInterface $runtime;
    private ImportService $importService;
    private ImportController $ajaxController;
    private ToolPage $toolPage;
    private ImportAbilities $abilities;
    private LegacyStyleEmitter $legacyEmitter;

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
        $this->runtime = $runtime ?? new OxygenRuntime();
        $resolvedJournal = $journal ?? new ImportJournal();
        $this->importService = $importService ?? new ImportService($this->runtime, null, $resolvedJournal);
        $this->legacyEmitter = $legacyEmitter ?? new LegacyStyleEmitter();
        $this->ajaxController = new ImportController($this->runtime, $this->importService, $resolvedJournal);
        $this->toolPage = new ToolPage($this->runtime, $this->legacyEmitter);
        $this->abilities = new ImportAbilities($this->runtime, $this->importService);

        $this->init();
    }

    private function init(): void
    {
        ImportService::registerHooks();
        $this->legacyEmitter->registerHooks();
        $this->toolPage->register();
        $this->ajaxController->register();
        $this->abilities->register();

        // Defer runtime & Pro compatibility checks until admin_notices (after `init`
        // and textdomain loading, and only for authorized admin users).
        add_action('admin_notices', [$this, 'renderUnsupportedRuntimeNotice']);
        add_action('admin_notices', [$this, 'renderIncompatibleProNotice']);
    }

    public function renderUnsupportedRuntimeNotice(): void
    {
        $capability = (string) apply_filters('oxy_html_converter_required_capability', 'manage_options');
        if (!current_user_can($capability !== '' ? $capability : 'manage_options')) {
            return;
        }

        $reason = $this->runtime->unsupportedReason();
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
        $capability = (string) apply_filters('oxy_html_converter_required_capability', 'manage_options');
        if (!current_user_can($capability !== '' ? $capability : 'manage_options')) {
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
}
