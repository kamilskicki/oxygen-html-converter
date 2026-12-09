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
 * Main plugin coordinator for Oxygen HTML Converter.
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

        if (!$this->runtime->isSupported()) {
            add_action('admin_notices', [$this, 'renderUnsupportedRuntimeNotice']);
        }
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
            . esc_html__('Oxygen HTML Converter:', 'oxygen-html-converter')
            . '</strong> '
            . esc_html($reason)
            . '</p></div>';
    }
}
