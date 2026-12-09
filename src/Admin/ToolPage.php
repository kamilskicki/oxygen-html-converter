<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Admin;

use OxyHtmlConverter\Ajax\ImportController;
use OxyHtmlConverter\Import\OxygenRuntime;
use OxyHtmlConverter\Import\OxygenRuntimeInterface;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;

/**
 * Single-screen admin tool at Tools → HTML to Oxygen (and under Oxygen when present).
 */
final class ToolPage
{
    public const MENU_SLUG = 'oxy-html-converter';
    public const OXYGEN_SUBMENU_SLUG = 'oxy-html-converter-oxygen';

    private OxygenRuntimeInterface $runtime;
    private LegacyStyleEmitter $legacyEmitter;

    public function __construct(
        ?OxygenRuntimeInterface $runtime = null,
        ?LegacyStyleEmitter $legacyEmitter = null,
    ) {
        $this->runtime = $runtime ?? new OxygenRuntime();
        $this->legacyEmitter = $legacyEmitter ?? new LegacyStyleEmitter();
    }

    public function register(): void
    {
        add_action('admin_menu', [$this, 'addMenuPages'], 99);
        add_action('admin_enqueue_scripts', [$this, 'enqueueAssets']);
    }

    public function addMenuPages(): void
    {
        $capability = $this->requiredCapability();

        add_management_page(
            __('HTML to Oxygen', 'oxygen-html-converter'),
            __('HTML to Oxygen', 'oxygen-html-converter'),
            $capability,
            self::MENU_SLUG,
            [$this, 'renderPage']
        );

        if ($this->oxygenMenuExists()) {
            add_submenu_page(
                'oxygen',
                __('HTML to Oxygen', 'oxygen-html-converter'),
                __('HTML to Oxygen', 'oxygen-html-converter'),
                $capability,
                self::OXYGEN_SUBMENU_SLUG,
                [$this, 'renderPage']
            );
        }
    }

    public function enqueueAssets(string $hook): void
    {
        if (!$this->isToolPageHook($hook)) {
            return;
        }

        $version = defined('OXY_HTML_CONVERTER_VERSION') ? (string) OXY_HTML_CONVERTER_VERSION : '1.0.0';
        $baseUrl = defined('OXY_HTML_CONVERTER_URL') ? (string) OXY_HTML_CONVERTER_URL : '';

        wp_enqueue_style(
            'oxy-html-converter-admin',
            $baseUrl . 'assets/css/admin.css',
            [],
            $version
        );

        wp_enqueue_script(
            'oxy-html-converter-sandbox',
            $baseUrl . 'assets/js/admin-sandbox.js',
            [],
            $version,
            true
        );

        wp_enqueue_script(
            'oxy-html-converter-report',
            $baseUrl . 'assets/js/admin-report.js',
            [],
            $version,
            true
        );

        wp_enqueue_script(
            'oxy-html-converter-admin',
            $baseUrl . 'assets/js/admin-app.js',
            ['oxy-html-converter-sandbox', 'oxy-html-converter-report'],
            $version,
            true
        );

        wp_localize_script('oxy-html-converter-admin', 'ohcAdminConfig', $this->buildClientConfig($baseUrl));
    }

    public function renderPage(): void
    {
        if (!current_user_can($this->requiredCapability())) {
            wp_die(esc_html__('You do not have permission to access this page.', 'oxygen-html-converter'));
        }

        $supported = $this->runtime->isSupported();
        $unsupportedReason = $this->runtime->unsupportedReason();
        $defaultPrefix = $this->runtime->cssPrefix() ?? 'ohc-';
        $legacyPageCount = $this->legacyEmitter->countLegacyPages();
        $hasLegacyGlobal = $this->legacyEmitter->hasGlobalStyles();
        $showLegacySection = $legacyPageCount > 0 || $hasLegacyGlobal;
        ?>
        <div class="wrap ohc-wrap" id="ohc-app">
            <h1><?php echo esc_html__('HTML to Oxygen', 'oxygen-html-converter'); ?></h1>
            <p class="description">
                <?php echo esc_html__('Paste or upload an HTML page. Your browser compiles it into Oxygen dialect HTML and CSS, and WordPress sanitises and imports it through Oxygen\'s own importer. Imported pages do not depend on this plugin at runtime.', 'oxygen-html-converter'); ?>
            </p>

            <?php if (!$supported && $unsupportedReason !== null) : ?>
                <div class="notice notice-error ohc-runtime-notice" role="alert">
                    <p><strong><?php echo esc_html__('Importer unavailable:', 'oxygen-html-converter'); ?></strong> <?php echo esc_html($unsupportedReason); ?></p>
                </div>
            <?php endif; ?>

            <div id="ohc-status" class="ohc-status" role="status" aria-live="polite"></div>

            <section class="ohc-card" aria-labelledby="ohc-step-source-heading">
                <h2 id="ohc-step-source-heading"><?php echo esc_html__('1. Source HTML', 'oxygen-html-converter'); ?></h2>

                <div class="ohc-field">
                    <label for="ohc-source-file" class="ohc-label"><?php echo esc_html__('Upload an HTML file (.html / .htm)', 'oxygen-html-converter'); ?></label>
                    <input type="file" id="ohc-source-file" accept=".html,.htm,text/html" />
                </div>

                <div class="ohc-field">
                    <label for="ohc-source-html" class="ohc-label"><?php echo esc_html__('Or paste full HTML document or fragment', 'oxygen-html-converter'); ?></label>
                    <textarea
                        id="ohc-source-html"
                        class="large-text code ohc-textarea"
                        rows="12"
                        spellcheck="false"
                        placeholder="<?php echo esc_attr__('<!doctype html><html>...</html>', 'oxygen-html-converter'); ?>"
                    ></textarea>
                </div>

                <details class="ohc-advanced" id="ohc-advanced-options">
                    <summary><?php echo esc_html__('Advanced options', 'oxygen-html-converter'); ?></summary>
                    <div class="ohc-advanced-grid">
                        <div class="ohc-field">
                            <label for="ohc-opt-prefix" class="ohc-label"><?php echo esc_html__('Class prefix', 'oxygen-html-converter'); ?></label>
                            <input type="text" id="ohc-opt-prefix" class="regular-text" value="<?php echo esc_attr($defaultPrefix); ?>" />
                            <p class="description"><?php echo esc_html__('Prefix applied to synthesised classes and keyframes.', 'oxygen-html-converter'); ?></p>
                        </div>

                        <div class="ohc-field">
                            <label for="ohc-opt-scripts" class="ohc-label"><?php echo esc_html__('Scripts policy during analysis', 'oxygen-html-converter'); ?></label>
                            <select id="ohc-opt-scripts">
                                <option value="tailwind" selected><?php echo esc_html__('Tailwind only (recommended)', 'oxygen-html-converter'); ?></option>
                                <option value="all"><?php echo esc_html__('Run page scripts to capture final state', 'oxygen-html-converter'); ?></option>
                                <option value="none"><?php echo esc_html__('None (block all scripts)', 'oxygen-html-converter'); ?></option>
                            </select>
                            <p class="description"><?php echo esc_html__('Scripts execute only inside a sandboxed iframe during analysis and are always stripped before import.', 'oxygen-html-converter'); ?></p>
                        </div>

                        <div class="ohc-field ohc-checkbox-field">
                            <label for="ohc-opt-strict-bp">
                                <input type="checkbox" id="ohc-opt-strict-bp" />
                                <?php echo esc_html__('Strict breakpoints (disable 1px snapping)', 'oxygen-html-converter'); ?>
                            </label>
                        </div>

                        <div class="ohc-field ohc-checkbox-field">
                            <label for="ohc-opt-keep-classes">
                                <input type="checkbox" id="ohc-opt-keep-classes" />
                                <?php echo esc_html__('Keep authored non-utility class names', 'oxygen-html-converter'); ?>
                            </label>
                        </div>
                    </div>
                </details>

                <div class="ohc-actions">
                    <button type="button" id="ohc-analyze-btn" class="button button-primary">
                        <?php echo esc_html__('Analyze', 'oxygen-html-converter'); ?>
                    </button>
                    <button type="button" id="ohc-clear-btn" class="button button-secondary">
                        <?php echo esc_html__('Clear', 'oxygen-html-converter'); ?>
                    </button>
                </div>
            </section>

            <section class="ohc-card" id="ohc-analysis-section" aria-labelledby="ohc-step-analysis-heading" hidden>
                <h2 id="ohc-step-analysis-heading"><?php echo esc_html__('2. Compiled Preview & Analysis Report', 'oxygen-html-converter'); ?></h2>

                <div class="ohc-analysis-grid">
                    <div class="ohc-preview-pane">
                        <div class="ohc-preview-toolbar" role="group" aria-label="<?php echo esc_attr__('Preview viewport width', 'oxygen-html-converter'); ?>">
                            <span class="ohc-toolbar-label"><?php echo esc_html__('Width:', 'oxygen-html-converter'); ?></span>
                            <?php foreach ([1440, 1100, 900, 600, 390] as $width) : ?>
                                <button
                                    type="button"
                                    class="button button-small ohc-width-btn<?php echo $width === 1440 ? ' is-active' : ''; ?>"
                                    data-width="<?php echo esc_attr((string) $width); ?>"
                                    aria-pressed="<?php echo $width === 1440 ? 'true' : 'false'; ?>"
                                >
                                    <?php echo esc_html($width . 'px'); ?>
                                </button>
                            <?php endforeach; ?>
                        </div>
                        <div class="ohc-preview-stage">
                            <iframe
                                id="ohc-preview-frame"
                                class="ohc-preview-frame"
                                title="<?php echo esc_attr__('Compiled page preview', 'oxygen-html-converter'); ?>"
                                sandbox=""
                            ></iframe>
                        </div>
                    </div>

                    <div class="ohc-report-pane" id="ohc-report-container" aria-live="polite"></div>
                </div>
            </section>

            <section class="ohc-card" id="ohc-target-section" aria-labelledby="ohc-step-target-heading">
                <h2 id="ohc-step-target-heading"><?php echo esc_html__('3. Import Target', 'oxygen-html-converter'); ?></h2>

                <fieldset class="ohc-target-mode">
                    <legend class="screen-reader-text"><?php echo esc_html__('Choose import target', 'oxygen-html-converter'); ?></legend>
                    <label>
                        <input type="radio" name="ohc_target_mode" value="draft" checked />
                        <?php echo esc_html__('New draft page', 'oxygen-html-converter'); ?>
                    </label>
                    <label>
                        <input type="radio" name="ohc_target_mode" value="existing" />
                        <?php echo esc_html__('Existing page or template', 'oxygen-html-converter'); ?>
                    </label>
                </fieldset>

                <div id="ohc-target-draft-panel" class="ohc-target-panel">
                    <div class="ohc-field">
                        <label for="ohc-draft-title" class="ohc-label"><?php echo esc_html__('Page title', 'oxygen-html-converter'); ?></label>
                        <input
                            type="text"
                            id="ohc-draft-title"
                            class="regular-text"
                            placeholder="<?php echo esc_attr__('Imported Page', 'oxygen-html-converter'); ?>"
                        />
                    </div>
                </div>

                <div id="ohc-target-existing-panel" class="ohc-target-panel" hidden>
                    <div class="ohc-field">
                        <label for="ohc-target-search" class="ohc-label"><?php echo esc_html__('Search pages and templates', 'oxygen-html-converter'); ?></label>
                        <input
                            type="search"
                            id="ohc-target-search"
                            class="regular-text"
                            placeholder="<?php echo esc_attr__('Type a title to search…', 'oxygen-html-converter'); ?>"
                            autocomplete="off"
                        />
                    </div>
                    <div class="ohc-field">
                        <label for="ohc-target-select" class="ohc-label"><?php echo esc_html__('Select target', 'oxygen-html-converter'); ?></label>
                        <select id="ohc-target-select" size="5" class="ohc-target-select"></select>
                    </div>
                    <div id="ohc-replace-wrapper" class="ohc-field ohc-checkbox-field" hidden>
                        <label for="ohc-opt-replace">
                            <input type="checkbox" id="ohc-opt-replace" />
                            <?php echo esc_html__('Replace my previous import on this page', 'oxygen-html-converter'); ?>
                        </label>
                    </div>
                </div>

                <div class="ohc-actions">
                    <button
                        type="button"
                        id="ohc-import-btn"
                        class="button button-primary"
                        disabled
                        <?php echo !$supported ? 'data-runtime-unsupported="1"' : ''; ?>
                    >
                        <?php echo esc_html__('Import into Oxygen', 'oxygen-html-converter'); ?>
                    </button>
                </div>
            </section>

            <section class="ohc-card" id="ohc-result-section" aria-labelledby="ohc-step-result-heading" hidden>
                <h2 id="ohc-step-result-heading"><?php echo esc_html__('4. Import Result', 'oxygen-html-converter'); ?></h2>
                <div id="ohc-result-container" aria-live="polite"></div>
            </section>

            <?php if ($showLegacySection) : ?>
                <section class="ohc-card ohc-legacy-section" aria-labelledby="ohc-legacy-heading">
                    <h2 id="ohc-legacy-heading"><?php echo esc_html__('Legacy styles (0.9.x compatibility)', 'oxygen-html-converter'); ?></h2>
                    <p>
                        <?php
                        echo esc_html(
                            sprintf(
                                /* translators: %d: count of pages still relying on 0.9.x runtime styles. */
                                _n(
                                    '%d page still relies on runtime CSS stored by version 0.9.x of this plugin. Keep this plugin active until that page is re-imported through Oxygen 6.2.',
                                    '%d pages still rely on runtime CSS stored by version 0.9.x of this plugin. Keep this plugin active until those pages are re-imported through Oxygen 6.2.',
                                    $legacyPageCount,
                                    'oxygen-html-converter'
                                ),
                                $legacyPageCount
                            )
                        );
                        ?>
                    </p>
                    <?php if ($hasLegacyGlobal) : ?>
                        <p class="description">
                            <?php echo esc_html__('Legacy global runtime CSS (option oxy_html_converter_global_styles) is also present and being emitted for backwards compatibility.', 'oxygen-html-converter'); ?>
                        </p>
                    <?php endif; ?>
                </section>
            <?php endif; ?>
        </div>
        <?php
    }

    /**
     * @return array<string, mixed>
     */
    public function buildClientConfig(string $baseUrl = ''): array
    {
        return [
            'ajaxUrl' => function_exists('admin_url') ? admin_url('admin-ajax.php') : '',
            'nonce' => function_exists('wp_create_nonce') ? wp_create_nonce(ImportController::NONCE_ACTION) : '',
            'compilerUrl' => $baseUrl . 'compiler/ohc-compiler.js',
            'hostResetUrls' => [
                'modern' => $baseUrl . 'compiler/host-modern.css',
                'classic' => $baseUrl . 'compiler/host-normalize.css',
            ],
            'siteInfo' => [
                'supported' => $this->runtime->isSupported(),
                'reason' => $this->runtime->unsupportedReason(),
                'oxygenVersion' => $this->runtime->version(),
                'breakpoints' => $this->runtime->breakpointMaxWidths(),
                'cssPrefix' => $this->runtime->cssPrefix() ?? 'ohc-',
                'hostReset' => $this->runtime->hostResetKind(),
            ],
            'strings' => [
                'emptyHtml' => __('Paste or upload HTML before analyzing.', 'oxygen-html-converter'),
                'loadingCompiler' => __('Loading compiler assets…', 'oxygen-html-converter'),
                'analyzing' => __('Compiling HTML in sandboxed preview…', 'oxygen-html-converter'),
                'analyzeDone' => __('Analysis complete. Review the preview and report before importing.', 'oxygen-html-converter'),
                'analyzeFailed' => __('Analysis failed:', 'oxygen-html-converter'),
                'importing' => __('Sanitising and importing into Oxygen…', 'oxygen-html-converter'),
                'importSuccess' => __('Import completed.', 'oxygen-html-converter'),
                'importFailed' => __('Import failed:', 'oxygen-html-converter'),
                'undoing' => __('Undoing import…', 'oxygen-html-converter'),
                'undoSuccess' => __('Import undone.', 'oxygen-html-converter'),
                'undoFailed' => __('Undo failed:', 'oxygen-html-converter'),
                'selectTargetRequired' => __('Select an existing page or template before importing.', 'oxygen-html-converter'),
                'searchingTargets' => __('Searching…', 'oxygen-html-converter'),
                'noTargetsFound' => __('No matching pages or templates found.', 'oxygen-html-converter'),
                'editInOxygen' => __('Edit in Oxygen', 'oxygen-html-converter'),
                'viewPage' => __('View page', 'oxygen-html-converter'),
                'undoImport' => __('Undo this import', 'oxygen-html-converter'),
                'forceReplace' => __('Force replace edited import', 'oxygen-html-converter'),
                'rolledBackNote' => __('Changes were rolled back.', 'oxygen-html-converter'),
                'notRolledBackNote' => __('Rollback could not complete cleanly; inspect the page in Oxygen.', 'oxygen-html-converter'),
                'vendorWarningsHeading' => __('Oxygen importer warnings', 'oxygen-html-converter'),
                'sanitizerFindingsHeading' => __('Server sanitizer findings', 'oxygen-html-converter'),
                'noticesHeading' => __('Notices', 'oxygen-html-converter'),
                'summaryHeading' => __('Compilation summary', 'oxygen-html-converter'),
                'elementsLabel' => __('Elements', 'oxygen-html-converter'),
                'classesLabel' => __('Classes created', 'oxygen-html-converter'),
                'cssSizeLabel' => __('Dialect CSS size', 'oxygen-html-converter'),
                'leftoverSizeLabel' => __('Custom CSS (leftover)', 'oxygen-html-converter'),
                'approximationsHeading' => __('Approximated breakpoints (snapped by 1px)', 'oxygen-html-converter'),
                'leftoverHeading' => __('Kept as custom CSS (CSS Code element)', 'oxygen-html-converter'),
                'scriptsHeading' => __('Scripts & reveal fixups', 'oxygen-html-converter'),
                'externalAssetsHeading' => __('External assets (kept remote)', 'oxygen-html-converter'),
                'unreadableHeading' => __('Unreadable stylesheets', 'oxygen-html-converter'),
                'warningsHeading' => __('Compiler warnings', 'oxygen-html-converter'),
                'noIssues' => __('None', 'oxygen-html-converter'),
                'runtimeUnsupported' => __('Oxygen Builder 6.2+ with Agents & MCP enabled is required to import.', 'oxygen-html-converter'),
            ],
        ];
    }

    private function requiredCapability(): string
    {
        $capability = 'manage_options';
        $filtered = (string) apply_filters('oxy_html_converter_required_capability', $capability);
        return trim($filtered) !== '' ? trim($filtered) : $capability;
    }

    private function isToolPageHook(string $hook): bool
    {
        return in_array($hook, [
            'tools_page_' . self::MENU_SLUG,
            'oxygen_page_' . self::OXYGEN_SUBMENU_SLUG,
            'oxygen_admin_page_' . self::OXYGEN_SUBMENU_SLUG,
        ], true);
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
}
