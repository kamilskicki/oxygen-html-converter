<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Admin;

use OxyHtmlConverter\Ajax\ImportController;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\OxygenRuntime;
use OxyHtmlConverter\Import\OxygenRuntimeInterface;
use OxyHtmlConverter\Legacy\LegacyStyleEmitter;

/**
 * Single-screen admin tool at Tools → HTML Importer for Oxygen (and under Oxygen when present).
 */
final class ToolPage
{
    public const MENU_SLUG = 'oxy-html-converter';
    public const OXYGEN_SUBMENU_SLUG = 'oxy-html-converter-oxygen';
    public const LEGACY_MENU_SLUG = 'oxy-html-converter-tool';

    private ?OxygenRuntimeInterface $runtime;
    private ?LegacyStyleEmitter $legacyEmitter;

    /** @var (callable(): OxygenRuntimeInterface)|null */
    private $runtimeFactory;

    /** @var (callable(): LegacyStyleEmitter)|null */
    private $legacyEmitterFactory;

    /**
     * @param (callable(): OxygenRuntimeInterface)|null $runtimeFactory
     * @param (callable(): LegacyStyleEmitter)|null     $legacyEmitterFactory
     */
    public function __construct(
        ?OxygenRuntimeInterface $runtime = null,
        ?LegacyStyleEmitter $legacyEmitter = null,
        ?callable $runtimeFactory = null,
        ?callable $legacyEmitterFactory = null,
    ) {
        $this->runtime = $runtime;
        $this->legacyEmitter = $legacyEmitter;
        $this->runtimeFactory = $runtimeFactory;
        $this->legacyEmitterFactory = $legacyEmitterFactory;
    }

    public function register(): void
    {
        add_action('admin_menu', [$this, 'addMenuPages'], 99);
        add_action('admin_menu', [$this, 'maybeRedirectLegacySlug'], 100);
        add_action('admin_enqueue_scripts', [$this, 'enqueueAssets']);
    }

    /**
     * Redirect bookmarked 0.9.x admin slug (`?page=oxy-html-converter-tool`) to the
     * current Tools page for authorized users before WordPress denies access.
     */
    public function maybeRedirectLegacySlug(): bool
    {
        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Read-only admin page slug check for legacy bookmark redirect.
        $page = isset($_GET['page']) && is_scalar($_GET['page']) ? sanitize_key((string) wp_unslash($_GET['page'])) : '';
        if ($page !== self::LEGACY_MENU_SLUG) {
            return false;
        }
        if (!current_user_can($this->requiredCapability())) {
            return false;
        }
        if (function_exists('wp_safe_redirect') && function_exists('admin_url')) {
            wp_safe_redirect(admin_url('tools.php?page=' . self::MENU_SLUG));
            if (!defined('PHPUNIT_COMPOSER_INSTALL') && !defined('__PHPUNIT_PHAR__')) {
                exit;
            }
        }
        return true;
    }

    public function addMenuPages(): void
    {
        $capability = $this->requiredCapability();

        add_management_page(
            __('HTML Importer for Oxygen', 'oxygen-html-converter'),
            __('HTML Importer for Oxygen', 'oxygen-html-converter'),
            $capability,
            self::MENU_SLUG,
            [$this, 'renderPage']
        );

        if ($this->oxygenMenuExists()) {
            add_submenu_page(
                'oxygen',
                __('HTML Importer for Oxygen', 'oxygen-html-converter'),
                __('HTML Importer for Oxygen', 'oxygen-html-converter'),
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

        $baseUrl = defined('OXY_HTML_CONVERTER_URL') ? (string) OXY_HTML_CONVERTER_URL : '';

        wp_enqueue_style(
            'oxy-html-converter-admin',
            $baseUrl . 'assets/css/admin.css',
            [],
            $this->assetVersion('assets/css/admin.css')
        );

        wp_enqueue_script(
            'oxy-html-converter-sandbox',
            $baseUrl . 'assets/js/admin-sandbox.js',
            [],
            $this->assetVersion('assets/js/admin-sandbox.js'),
            true
        );

        wp_enqueue_script(
            'oxy-html-converter-report',
            $baseUrl . 'assets/js/admin-report.js',
            [],
            $this->assetVersion('assets/js/admin-report.js'),
            true
        );

        wp_enqueue_script(
            'oxy-html-converter-admin',
            $baseUrl . 'assets/js/admin-app.js',
            ['oxy-html-converter-sandbox', 'oxy-html-converter-report'],
            $this->assetVersion('assets/js/admin-app.js'),
            true
        );

        wp_localize_script('oxy-html-converter-admin', 'ohcAdminConfig', $this->buildClientConfig($baseUrl));
    }

    public function renderPage(): void
    {
        if (!current_user_can($this->requiredCapability())) {
            wp_die(esc_html__('You do not have permission to access this page.', 'oxygen-html-converter'));
        }

        $runtime = $this->runtime();
        $legacyEmitter = $this->legacyEmitter();
        $supported = $runtime->isSupported();
        $unsupportedReason = $runtime->unsupportedReason();
        $canImport = $this->currentUserCanImport();
        $canManageUnused = $supported && $canImport && $runtime->canManageDesignStore();
        $defaultPrefix = $runtime->cssPrefix() ?? 'ohc-';
        $legacyPageCount = $legacyEmitter->countLegacyPages();
        $hasLegacyGlobal = $legacyEmitter->hasGlobalStyles();
        $showLegacySection = $legacyPageCount > 0 || $hasLegacyGlobal;
        ?>
        <div class="wrap ohc-wrap" id="ohc-app">
            <h1><?php echo esc_html__('HTML Importer for Oxygen', 'oxygen-html-converter'); ?></h1>
            <p class="description">
                <?php echo esc_html__('Paste or upload an HTML page. Your browser compiles it into Oxygen dialect HTML and CSS, and WordPress sanitises and imports it through Oxygen\'s own importer. Imported pages do not depend on this plugin at runtime.', 'oxygen-html-converter'); ?>
            </p>

            <?php if (!$supported && $unsupportedReason !== null) : ?>
                <div class="notice notice-error ohc-runtime-notice" role="alert">
                    <p>
                        <strong><?php echo esc_html__('Importer unavailable:', 'oxygen-html-converter'); ?></strong>
                        <?php echo esc_html($unsupportedReason); ?>
                        <?php echo esc_html__('Requirements: WordPress 6.9+, PHP 8.2+, Oxygen Builder 6.2+ with "Agents & MCP" enabled (Oxygen 6.1 and older are not supported — use 0.9.x there), and a Chromium-based browser for the admin screen during the beta.', 'oxygen-html-converter'); ?>
                    </p>
                </div>
            <?php endif; ?>

            <?php if (!$canImport) : ?>
                <div class="notice notice-warning ohc-capability-notice" role="alert">
                    <p>
                        <strong><?php echo esc_html__('Import restricted:', 'oxygen-html-converter'); ?></strong>
                        <?php echo esc_html__('Your WordPress account does not have the unfiltered_html capability (on WordPress Multisite this is restricted to Super Admins by default). You can preview and analyze pages here, but importing into Oxygen is disabled.', 'oxygen-html-converter'); ?>
                    </p>
                </div>
            <?php endif; ?>

            <div id="ohc-browser-notice" class="notice notice-error ohc-browser-notice" role="alert" hidden></div>
            <div id="ohc-status" class="ohc-status" role="status" aria-live="polite" tabindex="-1"></div>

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
                                <option value="tailwind" selected><?php echo esc_html__('Tailwind + icon libraries (recommended)', 'oxygen-html-converter'); ?></option>
                                <option value="none"><?php echo esc_html__('None (block all scripts)', 'oxygen-html-converter'); ?></option>
                            </select>
                            <p class="description"><?php echo esc_html__('Allowlisted Tailwind and icon CDN scripts execute only inside a separate sandboxed hydration frame during analysis and are always stripped before compilation and import.', 'oxygen-html-converter'); ?></p>
                        </div>

                        <div class="ohc-field ohc-checkbox-field">
                            <label for="ohc-opt-strict-bp">
                                <input type="checkbox" id="ohc-opt-strict-bp" />
                                <?php echo esc_html__('Strict breakpoints (disable 1px snapping)', 'oxygen-html-converter'); ?>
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
                        <div class="ohc-preview-stage" id="ohc-preview-stage">
                            <div class="ohc-preview-scaler" id="ohc-preview-scaler">
                                <iframe
                                    id="ohc-preview-frame"
                                    class="ohc-preview-frame"
                                    title="<?php echo esc_attr__('Compiled page preview', 'oxygen-html-converter'); ?>"
                                    sandbox=""
                                ></iframe>
                            </div>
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

                <div id="ohc-failed-resources-gate" class="ohc-failed-resources-gate" role="alert" hidden>
                    <p id="ohc-failed-resources-summary" class="ohc-failed-resources-title"></p>
                    <ul id="ohc-failed-resources-list" class="ohc-report-list"></ul>
                    <div class="ohc-field ohc-checkbox-field">
                        <label for="ohc-continue-failed-resources">
                            <input type="checkbox" id="ohc-continue-failed-resources" />
                            <?php echo esc_html__('Continue anyway — import despite failed external resources', 'oxygen-html-converter'); ?>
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
                    <span id="ohc-import-inline-status" class="ohc-inline-status" aria-live="polite"></span>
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

            <section class="ohc-card ohc-maintenance-section" aria-labelledby="ohc-maintenance-heading">
                <details class="ohc-maintenance" id="ohc-maintenance-details">
                    <summary id="ohc-maintenance-heading"><?php echo esc_html__('Maintenance', 'oxygen-html-converter'); ?></summary>
                    <div class="ohc-maintenance-body">
                        <p class="description">
                            <?php
                            echo esc_html(
                                sprintf(
                                    /* translators: %s: formatted maximum number of tracked entries per registry (e.g. "5,000"). */
                                    __('Deleting an imported page does not delete its classes. Scan for plugin-created classes and variables that are no longer used by any page, template, trashed post, or active selector rule. Up to %s most recently tracked classes and variables are remembered; older entries beyond that limit may not be detected by this scan.', 'oxygen-html-converter'),
                                    number_format(ImportJournal::DEFAULT_MAX_REGISTRY_ENTRIES)
                                )
                            );
                            ?>
                        </p>

                        <div class="ohc-actions">
                            <button
                                type="button"
                                id="ohc-find-unused-btn"
                                class="button button-secondary"
                                <?php echo !$canManageUnused ? 'disabled' : ''; ?>
                            >
                                <?php echo esc_html__('Find unused imported classes', 'oxygen-html-converter'); ?>
                            </button>
                            <span id="ohc-maintenance-status" class="ohc-inline-status" role="status" aria-live="polite"></span>
                        </div>

                        <div id="ohc-unused-results" class="ohc-unused-results" hidden>
                            <p id="ohc-unused-summary" class="ohc-report-note"></p>
                            <div id="ohc-unused-table-wrap" class="ohc-unused-table-wrap" hidden>
                                <table class="widefat striped ohc-unused-table" id="ohc-unused-table">
                                    <thead>
                                        <tr>
                                            <th class="ohc-col-check">
                                                <input
                                                    type="checkbox"
                                                    id="ohc-unused-select-all"
                                                    aria-label="<?php echo esc_attr__('Select all unused imported items', 'oxygen-html-converter'); ?>"
                                                />
                                            </th>
                                            <th><?php echo esc_html__('Class name', 'oxygen-html-converter'); ?></th>
                                            <th><?php echo esc_html__('Created for page', 'oxygen-html-converter'); ?></th>
                                            <th><?php echo esc_html__('Edited?', 'oxygen-html-converter'); ?></th>
                                        </tr>
                                    </thead>
                                    <tbody id="ohc-unused-tbody"></tbody>
                                </table>

                                <div class="ohc-actions">
                                    <button type="button" id="ohc-remove-unused-btn" class="button button-secondary" disabled>
                                        <?php echo esc_html__('Remove selected', 'oxygen-html-converter'); ?>
                                    </button>
                                </div>

                                <div id="ohc-unused-confirm" class="ohc-inline-confirm" role="alert" hidden>
                                    <p id="ohc-unused-confirm-text" class="ohc-inline-confirm-text"></p>
                                    <div class="ohc-actions">
                                        <button type="button" id="ohc-unused-confirm-yes" class="button button-primary">
                                            <?php echo esc_html__('Confirm removal', 'oxygen-html-converter'); ?>
                                        </button>
                                        <button type="button" id="ohc-unused-confirm-cancel" class="button button-secondary">
                                            <?php echo esc_html__('Cancel', 'oxygen-html-converter'); ?>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div id="ohc-maintenance-result" class="ohc-maintenance-result" aria-live="polite" hidden></div>
                    </div>
                </details>
            </section>
        </div>
        <?php
    }

    /**
     * @return array<string, mixed>
     */
    public function buildClientConfig(string $baseUrl = ''): array
    {
        $modernRel = $this->resolveBundledHostResetPath('modern');
        $classicRel = $this->resolveBundledHostResetPath('classic');
        $runtime = $this->runtime();

        return [
            'ajaxUrl' => function_exists('admin_url') ? admin_url('admin-ajax.php') : '',
            'nonce' => function_exists('wp_create_nonce') ? wp_create_nonce(ImportController::NONCE_ACTION) : '',
            'compilerUrl' => $this->versionedAssetUrl($baseUrl, 'compiler/ohc-compiler.js'),
            'hostResetUrls' => [
                'modern' => $this->versionedAssetUrl($baseUrl, $modernRel),
                'classic' => $this->versionedAssetUrl($baseUrl, $classicRel),
            ],
            'siteInfo' => [
                'supported' => $runtime->isSupported(),
                'canImport' => $this->currentUserCanImport(),
                'canManageUnused' => $runtime->isSupported() && $this->currentUserCanImport() && $runtime->canManageDesignStore(),
                'reason' => $runtime->unsupportedReason(),
                'oxygenVersion' => $runtime->version(),
                'breakpoints' => $runtime->breakpointMaxWidths(),
                'cssPrefix' => $runtime->cssPrefix() ?? 'ohc-',
                'hostReset' => $runtime->hostResetKind(),
                'hostResetUrl' => $runtime->hostResetUrl(),
            ],
            'strings' => [
                'emptyHtml' => __('Paste or upload HTML before analyzing.', 'oxygen-html-converter'),
                'analyzeFirst' => __('Analyze HTML before importing.', 'oxygen-html-converter'),
                'loadingCompiler' => __('Loading compiler assets…', 'oxygen-html-converter'),
                'compilerUrlMissing' => __('Compiler bundle URL is not configured.', 'oxygen-html-converter'),
                'compilerLoadFailed' => __('Failed to load compiler bundle (HTTP {status}).', 'oxygen-html-converter'),
                'nonJsonResponse' => __('Server returned a non-JSON response (HTTP {status}).', 'oxygen-html-converter'),
                'unexpectedResponse' => __('Unexpected server response.', 'oxygen-html-converter'),
                'unknownError' => __('Unknown error', 'oxygen-html-converter'),
                'analyzing' => __('Compiling HTML in sandboxed preview…', 'oxygen-html-converter'),
                'analyzeDone' => __('Analysis complete. Review the preview and report before importing.', 'oxygen-html-converter'),
                'analyzeFailedResources' => __('Analysis completed with {count} failed external resource(s). Output may be unstyled; review the failed URLs and check "Continue anyway" to import.', 'oxygen-html-converter'),
                'analyzeFailed' => __('Analysis failed:', 'oxygen-html-converter'),
                'unsupportedBrowser' => __('Unsupported browser: HTML Importer for Oxygen beta requires a Chromium-based browser (Chrome, Edge, Brave, Opera, or Chromium) for deterministic CSS compilation. Switch to a Chromium-based browser to analyze and import pages.', 'oxygen-html-converter'),
                'failedResourcesHeading' => __('Failed external resources (output may be unstyled)', 'oxygen-html-converter'),
                'failedResourcesGateTitle' => __('{count} external resource(s) failed to load during analysis:', 'oxygen-html-converter'),
                'failedResourcesContinueRequired' => __('Confirm "Continue anyway" to import despite failed external resources.', 'oxygen-html-converter'),
                'relativeUrlsHeading' => __('Relative URLs (will not resolve on the site)', 'oxygen-html-converter'),
                'relativeUrlsSummary' => __('{count} relative URL(s) will not resolve on the site unless rewritten:', 'oxygen-html-converter'),
                'importing' => __('Sanitising and importing into Oxygen…', 'oxygen-html-converter'),
                'importSuccess' => __('Import completed.', 'oxygen-html-converter'),
                'importCompletedDisableNote' => __('Imported. Change the source HTML or target to import again.', 'oxygen-html-converter'),
                'importFailed' => __('Import failed:', 'oxygen-html-converter'),
                'undoing' => __('Undoing import…', 'oxygen-html-converter'),
                'undoSuccess' => __('Import undone.', 'oxygen-html-converter'),
                'undoFailed' => __('Undo failed:', 'oxygen-html-converter'),
                'undoFailedGeneric' => __('Undo failed.', 'oxygen-html-converter'),
                'selectTargetRequired' => __('Select an existing page or template before importing.', 'oxygen-html-converter'),
                'defaultDraftTitle' => __('Imported Page', 'oxygen-html-converter'),
                'searchingTargets' => __('Searching…', 'oxygen-html-converter'),
                'noTargetsFound' => __('No matching pages or templates found.', 'oxygen-html-converter'),
                'hasPreviousImportSuffix' => __(' — has previous import', 'oxygen-html-converter'),
                'fileLoaded' => __('Loaded file: {name}', 'oxygen-html-converter'),
                'fileReadError' => __('Could not read the selected file.', 'oxygen-html-converter'),
                'confirmClear' => __('Clear the source HTML and reset the current analysis?', 'oxygen-html-converter'),
                'postIdSuffix' => __('(Post #{id})', 'oxygen-html-converter'),
                'editInOxygen' => __('Edit in Oxygen', 'oxygen-html-converter'),
                'viewPage' => __('View page', 'oxygen-html-converter'),
                'undoImport' => __('Undo this import', 'oxygen-html-converter'),
                'forceReplace' => __('Force replace edited import', 'oxygen-html-converter'),
                'rolledBackNote' => __('Changes were rolled back.', 'oxygen-html-converter'),
                'notRolledBackNote' => __('Rollback could not complete cleanly; inspect the page in Oxygen.', 'oxygen-html-converter'),
                'vendorWarningsHeading' => __('Oxygen importer warnings', 'oxygen-html-converter'),
                'sanitizerFindingsHeading' => __('Server sanitizer findings', 'oxygen-html-converter'),
                'noticesHeading' => __('Notices', 'oxygen-html-converter'),
                'summaryHeading' => __('Payload summary (verified)', 'oxygen-html-converter'),
                'elementsLabel' => __('Elements', 'oxygen-html-converter'),
                'classesLabel' => __('Classes created', 'oxygen-html-converter'),
                'cssSizeLabel' => __('Dialect CSS size', 'oxygen-html-converter'),
                'leftoverSizeLabel' => __('Custom CSS (leftover)', 'oxygen-html-converter'),
                'linksLabel' => __('Links', 'oxygen-html-converter'),
                'hiddenElementsLabel' => __('Hidden elements', 'oxygen-html-converter'),
                'nonPrefixedHeading' => __('Unprefixed classes (server will reject)', 'oxygen-html-converter'),
                'externalAssetsHeading' => __('External hosts & URLs (kept remote)', 'oxygen-html-converter'),
                'externalHostsSummary' => __('{hosts} ({count} external URL(s))', 'oxygen-html-converter'),
                'externalImagesSummary' => __('{count} external image URL(s) kept remote.', 'oxygen-html-converter'),
                'externalFontsSummary' => __('{count} external font URL(s) kept remote.', 'oxygen-html-converter'),
                'approximationsHeading' => __('Approximated breakpoints (snapped by 1px)', 'oxygen-html-converter'),
                'leftoverHeading' => __('Kept as custom CSS (CSS Code element)', 'oxygen-html-converter'),
                'unmatchedMediaSingular' => __('{count} media query does not match an Oxygen breakpoint: {list}', 'oxygen-html-converter'),
                'unmatchedMediaPlural' => __('{count} media queries do not match an Oxygen breakpoint: {list}', 'oxygen-html-converter'),
                'oxygenFallbackSingular' => __('1 declaration kept as custom CSS because Oxygen\'s importer would alter it', 'oxygen-html-converter'),
                'oxygenFallbackPlural' => __('{count} declarations kept as custom CSS because Oxygen\'s importer would alter them', 'oxygen-html-converter'),
                'oxygenFallbackExactMediaSingular' => __('1 rule in an Oxygen breakpoint kept as custom CSS because Oxygen\'s importer would alter it: {list}', 'oxygen-html-converter'),
                'oxygenFallbackExactMediaPlural' => __('{count} rules in Oxygen breakpoints kept as custom CSS because Oxygen\'s importer would alter them: {list}', 'oxygen-html-converter'),
                'oxygenFallbackReasonLabels' => [
                    'flexGridOnDisplayNone' => __('flex/grid properties on display:none rules', 'oxygen-html-converter'),
                    'incompleteBorder' => __('incomplete border declarations', 'oxygen-html-converter'),
                    'formControlFlexWrapper' => __('form controls inside flex/grid containers', 'oxygen-html-converter'),
                    'formControlSiblingCtx' => __('sibling state rules targeting form controls', 'oxygen-html-converter'),
                    'flexAlignmentKeyword' => __('flex-start/flex-end alignment keywords', 'oxygen-html-converter'),
                    'svgDataUriBackground' => __('unencoded SVG data URI backgrounds', 'oxygen-html-converter'),
                    'emptyVarFallback' => __('CSS var() with empty fallback', 'oxygen-html-converter'),
                    'nestedCalc' => __('nested calc() expressions', 'oxygen-html-converter'),
                    'rtlLogicalInset' => __('RTL logical inset properties', 'oxygen-html-converter'),
                ],
                'fontImportSingular' => __('{count} web font import/rule', 'oxygen-html-converter'),
                'fontImportPlural' => __('{count} web font imports/rules', 'oxygen-html-converter'),
                'scriptsHeading' => __('Scripts & reveal fixups', 'oxygen-html-converter'),
                'scriptsSummary' => __('{removed} script(s) removed; {kept} kept during analysis.', 'oxygen-html-converter'),
                'dependsOnScriptsNote' => __('The page appears to depend on JavaScript (DOM/icon/reveal calls detected).', 'oxygen-html-converter'),
                'revealFixupsNote' => __('{count} scroll-reveal element(s) made visible automatically.', 'oxygen-html-converter'),
                'unreadableHeading' => __('Unreadable stylesheets', 'oxygen-html-converter'),
                'warningsHeading' => __('Compiler warnings (sandbox notes)', 'oxygen-html-converter'),
                'noIssues' => __('None', 'oxygen-html-converter'),
                'runtimeUnsupported' => __('Oxygen Builder 6.2+ with Agents & MCP enabled is required to import.', 'oxygen-html-converter'),
                'unfilteredHtmlRequired' => __('Your WordPress account lacks the unfiltered_html capability required to import HTML.', 'oxygen-html-converter'),
                'payloadHtmlTooLarge' => __('Compiled HTML exceeds the 2 MiB maximum upload limit.', 'oxygen-html-converter'),
                'payloadCssTooLarge' => __('Compiled CSS exceeds the 2 MiB maximum upload limit.', 'oxygen-html-converter'),
                'payloadLeftoverTooLarge' => __('Custom CSS exceeds the 512 KiB maximum upload limit.', 'oxygen-html-converter'),
                'payloadTotalTooLarge' => __('Total import request exceeds the 5 MiB maximum upload limit.', 'oxygen-html-converter'),
                'maintenanceScanning' => __('Scanning for unused imported classes…', 'oxygen-html-converter'),
                'maintenanceScanFailed' => __('Could not scan for unused classes:', 'oxygen-html-converter'),
                'unusedNoneFound' => __('No unused imported classes or variables were found.', 'oxygen-html-converter'),
                'unusedCountSingular' => __('1 unused imported item found.', 'oxygen-html-converter'),
                'unusedCountPlural' => __('{count} unused imported items found.', 'oxygen-html-converter'),
                'unusedEditedNoteSingular' => __('(1 edited since import, unselected by default)', 'oxygen-html-converter'),
                'unusedEditedNotePlural' => __('({count} edited since import, unselected by default)', 'oxygen-html-converter'),
                'unusedVariableBadge' => __('(variable)', 'oxygen-html-converter'),
                'unusedCreatedForPageTitle' => __('{title} (#{id})', 'oxygen-html-converter'),
                'unusedCreatedForPageDeleted' => __('Post #{id} (deleted)', 'oxygen-html-converter'),
                'unusedCreatedForPageIdOnly' => __('Post #{id}', 'oxygen-html-converter'),
                'unusedCreatedForUnknown' => __('Unknown', 'oxygen-html-converter'),
                'unusedEditedYes' => __('Yes', 'oxygen-html-converter'),
                'unusedEditedNo' => __('No', 'oxygen-html-converter'),
                'unusedSelectCheckboxLabel' => __('Select {name}', 'oxygen-html-converter'),
                'unusedConfirmPromptSingular' => __('Remove 1 selected unused item from Oxygen? You can undo the last removal immediately afterward.', 'oxygen-html-converter'),
                'unusedConfirmPromptPlural' => __('Remove {count} selected unused items from Oxygen? You can undo the last removal immediately afterward.', 'oxygen-html-converter'),
                'unusedConfirmIncludesEditedSingular' => __('Includes 1 item edited since import.', 'oxygen-html-converter'),
                'unusedConfirmIncludesEditedPlural' => __('Includes {count} items edited since import.', 'oxygen-html-converter'),
                'unusedRemoving' => __('Removing selected unused classes…', 'oxygen-html-converter'),
                'unusedRemoveFailed' => __('Removal failed:', 'oxygen-html-converter'),
                'unusedRemovedSingular' => __('Removed 1 unused imported item from Oxygen.', 'oxygen-html-converter'),
                'unusedRemovedPlural' => __('Removed {count} unused imported items from Oxygen.', 'oxygen-html-converter'),
                'unusedNoneRemoved' => __('No items were removed because the selected items are now in use or already gone.', 'oxygen-html-converter'),
                'unusedUndoRemoval' => __('Undo removal', 'oxygen-html-converter'),
                'unusedRestoring' => __('Restoring removed classes…', 'oxygen-html-converter'),
                'unusedRestoreFailed' => __('Restore failed:', 'oxygen-html-converter'),
                'unusedRestoredSingular' => __('Restored 1 item from the last cleanup.', 'oxygen-html-converter'),
                'unusedRestoredPlural' => __('Restored {count} items from the last cleanup.', 'oxygen-html-converter'),
                'findingLabels' => [
                    'removed_element' => __('Removed disallowed HTML element', 'oxygen-html-converter'),
                    'removed_head_element' => __('Removed document head element', 'oxygen-html-converter'),
                    'removed_script' => __('Removed script tag', 'oxygen-html-converter'),
                    'removed_comment' => __('Removed HTML comment', 'oxygen-html-converter'),
                    'removed_cdata' => __('Removed CDATA section', 'oxygen-html-converter'),
                    'stripped_cdata_marker' => __('Stripped raw CDATA marker', 'oxygen-html-converter'),
                    'removed_processing_instruction' => __('Removed XML processing instruction', 'oxygen-html-converter'),
                    'removed_iframe' => __('Removed disallowed iframe', 'oxygen-html-converter'),
                    'removed_svg_foreign_object' => __('Removed SVG foreignObject element', 'oxygen-html-converter'),
                    'removed_svg_external_use' => __('Removed external SVG use reference', 'oxygen-html-converter'),
                    'removed_unsafe_svg_smil' => __('Removed unsafe SVG animation', 'oxygen-html-converter'),
                    'removed_attribute' => __('Removed unsafe HTML attribute', 'oxygen-html-converter'),
                    'removed_image_src' => __('Image source removed', 'oxygen-html-converter'),
                    'neutralized_url' => __('Neutralised disallowed URL attribute', 'oxygen-html-converter'),
                    'stripped_unsafe_url' => __('Stripped unsafe URL attribute', 'oxygen-html-converter'),
                    'stripped_unsafe_style' => __('Stripped unsafe inline style', 'oxygen-html-converter'),
                    'stripped_unsafe_css' => __('Stripped unsafe CSS rule or declaration', 'oxygen-html-converter'),
                    'stripped_disallowed_import' => __('Stripped disallowed remote @import stylesheet', 'oxygen-html-converter'),
                    'declared_font_face' => __('Declared @font-face rule in custom CSS', 'oxygen-html-converter'),
                    'stripped_malformed_css' => __('Stripped malformed CSS statement', 'oxygen-html-converter'),
                    'stripped_html_comment_opener' => __('Stripped HTML comment opener in CSS', 'oxygen-html-converter'),
                    'escaped_css_style_close' => __('Neutralised closing tag sequence in CSS', 'oxygen-html-converter'),
                    'moved_to_leftover' => __('Moved complex CSS rule to custom CSS', 'oxygen-html-converter'),
                    'css_attr_selector_external_url' => __('Attribute selector paired with external CSS URL', 'oxygen-html-converter'),
                ],
            ],
        ];
    }

    /**
     * Build a cache-busting version string combining the plugin version with the
     * asset file's modification time and content hash (M6).
     */
    public function assetVersion(string $relativePath): string
    {
        $pluginVersion = defined('OXY_HTML_CONVERTER_VERSION') ? (string) OXY_HTML_CONVERTER_VERSION : '1.0.0';
        $root = defined('OXY_HTML_CONVERTER_PATH') ? rtrim((string) OXY_HTML_CONVERTER_PATH, '/\\') : dirname(__DIR__, 2);
        $absPath = $root . '/' . ltrim($relativePath, '/');

        if (is_file($absPath) && is_readable($absPath)) {
            $mtime = filemtime($absPath);
            $hash = sha1_file($absPath);
            $parts = [$pluginVersion];
            if (is_int($mtime)) {
                $parts[] = (string) $mtime;
            }
            if (is_string($hash)) {
                $parts[] = substr($hash, 0, 8);
            }
            return implode('-', $parts);
        }

        return $pluginVersion;
    }

    public function versionedAssetUrl(string $baseUrl, string $relativePath): string
    {
        $url = $baseUrl . ltrim($relativePath, '/');
        $ver = $this->assetVersion($relativePath);

        if (function_exists('add_query_arg')) {
            return (string) add_query_arg('ver', $ver, $url);
        }

        return $url . (str_contains($url, '?') ? '&' : '?') . 'ver=' . rawurlencode($ver);
    }

    /**
     * Bundled copy of Oxygen's reset, used when the site's own file cannot be fetched.
     */
    public function resolveBundledHostResetPath(string $kind): string
    {
        return $kind === 'modern' ? 'compiler/host/modern.css' : 'compiler/host/classic.css';
    }

    private function runtime(): OxygenRuntimeInterface
    {
        if ($this->runtime === null) {
            $this->runtime = $this->runtimeFactory !== null
                ? ($this->runtimeFactory)()
                : new OxygenRuntime();
        }

        return $this->runtime;
    }

    private function legacyEmitter(): LegacyStyleEmitter
    {
        if ($this->legacyEmitter === null) {
            $this->legacyEmitter = $this->legacyEmitterFactory !== null
                ? ($this->legacyEmitterFactory)()
                : new LegacyStyleEmitter();
        }

        return $this->legacyEmitter;
    }

    private function currentUserCanImport(): bool
    {
        $requiresUnfiltered = (bool) apply_filters('oxy_html_converter_import_requires_unfiltered_html', true);
        return !$requiresUnfiltered || current_user_can('unfiltered_html');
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
