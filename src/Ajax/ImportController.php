<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Ajax;

use InvalidArgumentException;
use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\ImportJournal;
use OxyHtmlConverter\Import\ImportResult;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use OxyHtmlConverter\Import\OxygenRuntime;
use OxyHtmlConverter\Import\OxygenRuntimeInterface;
use Throwable;
use WP_Post;

/**
 * WordPress admin-ajax controller for compiled HTML import, undo, target search, and site info.
 */
final class ImportController
{
    public const NONCE_ACTION = 'oxy_html_converter';
    public const MAX_REQUEST_BYTES = 5242880; // 5 MiB

    private ?OxygenRuntimeInterface $runtime;
    private ?ImportService $importService;
    private ?ImportJournal $journal;

    /** @var (callable(): OxygenRuntimeInterface)|null */
    private $runtimeFactory;

    /** @var (callable(): ImportService)|null */
    private $importServiceFactory;

    /** @var (callable(): ImportJournal)|null */
    private $journalFactory;

    /**
     * @param (callable(): OxygenRuntimeInterface)|null $runtimeFactory
     * @param (callable(): ImportService)|null          $importServiceFactory
     * @param (callable(): ImportJournal)|null          $journalFactory
     */
    public function __construct(
        ?OxygenRuntimeInterface $runtime = null,
        ?ImportService $importService = null,
        ?ImportJournal $journal = null,
        ?callable $runtimeFactory = null,
        ?callable $importServiceFactory = null,
        ?callable $journalFactory = null,
    ) {
        $this->runtime = $runtime;
        $this->journal = $journal;
        $this->importService = $importService;
        $this->runtimeFactory = $runtimeFactory;
        $this->importServiceFactory = $importServiceFactory;
        $this->journalFactory = $journalFactory;
    }

    public function register(): void
    {
        add_action('wp_ajax_oxy_html_import_compiled', [$this, 'handleImportCompiled']);
        add_action('wp_ajax_oxy_html_undo_import', [$this, 'handleUndoImport']);
        add_action('wp_ajax_oxy_html_search_targets', [$this, 'handleSearchTargets']);
        add_action('wp_ajax_oxy_html_site_info', [$this, 'handleSiteInfo']);
        add_action('wp_ajax_oxy_html_unused_selectors_preview', [$this, 'handleUnusedSelectorsPreview']);
        add_action('wp_ajax_oxy_html_unused_selectors_remove', [$this, 'handleUnusedSelectorsRemove']);
        add_action('wp_ajax_oxy_html_unused_selectors_restore', [$this, 'handleUnusedSelectorsRestore']);
    }

    public function handleImportCompiled(): void
    {
        if (!$this->verifyRequest()) {
            return;
        }

        try {
            $body = $this->readRequestBody();
            $payloadData = is_array($body['payload'] ?? null) ? $body['payload'] : [
                'html' => $body['html'] ?? null,
                'css' => $body['css'] ?? '',
                'leftoverCss' => $body['leftoverCss'] ?? '',
                'report' => is_array($body['report'] ?? null) ? $body['report'] : [],
            ];

            $payload = DialectPayload::fromArray($payloadData);
            $target = $this->parseTarget($body);
            $options = $this->parseImportOptions($body);
        } catch (InvalidArgumentException $e) {
            wp_send_json_error([
                'success' => false,
                'error' => $e->getMessage(),
                'errorCode' => 'invalid_request',
            ], 400);
            return;
        } catch (Throwable $e) {
            wp_send_json_error([
                'success' => false,
                'error' => $this->safeExceptionMessage(
                    $e,
                    __('Could not parse the import request.', 'oxygen-html-converter')
                ),
                'errorCode' => 'invalid_request',
            ], 400);
            return;
        }

        try {
            $result = $this->importService()->import($payload, $target, $options);
        } catch (Throwable $e) {
            wp_send_json_error([
                'success' => false,
                'error' => $this->safeExceptionMessage(
                    $e,
                    __('An unexpected error occurred while importing.', 'oxygen-html-converter')
                ),
                'errorCode' => 'import_exception',
            ], 500);
            return;
        }

        $this->sendImportResult($result);
    }

    public function handleUndoImport(): void
    {
        if (!$this->verifyRequest()) {
            return;
        }

        try {
            $body = $this->readRequestBody();
        } catch (InvalidArgumentException $e) {
            wp_send_json_error([
                'success' => false,
                'error' => $e->getMessage(),
                'errorCode' => 'invalid_request',
            ], 400);
            return;
        }

        $postId = isset($body['postId']) && is_numeric($body['postId']) ? (int) $body['postId'] : 0;
        if ($postId < 1) {
            wp_send_json_error([
                'success' => false,
                'error' => __('A valid post ID is required to undo an import.', 'oxygen-html-converter'),
                'errorCode' => 'invalid_post_id',
            ], 400);
            return;
        }

        $force = $this->toBool($body['force'] ?? false);

        try {
            $result = $this->importService()->undo($postId, ['force' => $force]);
        } catch (Throwable $e) {
            wp_send_json_error([
                'success' => false,
                'error' => $this->safeExceptionMessage(
                    $e,
                    __('An unexpected error occurred while undoing the import.', 'oxygen-html-converter')
                ),
                'errorCode' => 'undo_exception',
            ], 500);
            return;
        }

        $this->sendImportResult($result);
    }

    public function handleSearchTargets(): void
    {
        if (!$this->verifyRequest()) {
            return;
        }

        // phpcs:disable WordPress.Security.NonceVerification.Recommended, WordPress.Security.NonceVerification.Missing -- Nonce verified in verifyRequest().
        $rawQuery = isset($_REQUEST['q']) && is_scalar($_REQUEST['q']) ? sanitize_text_field((string) wp_unslash($_REQUEST['q'])) : '';
        if (strlen($rawQuery) > 200) {
            $rawQuery = substr($rawQuery, 0, 200);
        }

        $rawLimit = isset($_REQUEST['limit']) && is_numeric($_REQUEST['limit']) ? (int) $_REQUEST['limit'] : 20;
        // phpcs:enable WordPress.Security.NonceVerification.Recommended, WordPress.Security.NonceVerification.Missing
        $limit = max(1, min(50, $rawLimit));

        $runtime = $this->runtime();
        $journal = $this->journal();
        $postTypes = $runtime->allowedTargetPostTypes();
        $posts = $this->queryTargetPosts($rawQuery, $postTypes, $limit);

        $items = [];
        foreach ($posts as $post) {
            if (!current_user_can('edit_post', $post->ID)) {
                continue;
            }
            $journalRecord = $journal->read($post->ID);
            $hasPrevious = is_array($journalRecord) && ($journalRecord['status'] ?? '') === ImportJournal::STATUS_COMPLETED;

            $items[] = [
                'id' => $post->ID,
                'title' => $post->post_title !== '' ? $post->post_title : sprintf(
                    /* translators: %d: post ID. */
                    __('(no title #%d)', 'oxygen-html-converter'),
                    $post->ID
                ),
                'type' => $post->post_type,
                'status' => $post->post_status,
                'hasPreviousImport' => $hasPrevious,
                'editUrl' => $runtime->builderEditUrl($post->ID),
            ];
        }

        wp_send_json_success(['items' => $items]);
    }

    public function handleSiteInfo(): void
    {
        if (!$this->verifyRequest()) {
            return;
        }

        $runtime = $this->runtime();

        wp_send_json_success([
            'supported' => $runtime->isSupported(),
            'reason' => $runtime->unsupportedReason(),
            'oxygenVersion' => $runtime->version(),
            'breakpoints' => $runtime->breakpointMaxWidths(),
            'cssPrefix' => $runtime->cssPrefix() ?? 'ohc-',
            'hostReset' => $runtime->hostResetKind(),
            'hostResetUrl' => $runtime->hostResetUrl(),
        ]);
    }

    public function handleUnusedSelectorsPreview(): void
    {
        if (!$this->verifyRequest()) {
            return;
        }

        try {
            $result = $this->importService()->findUnusedImportedSelectors();
        } catch (Throwable $e) {
            wp_send_json_error([
                'success' => false,
                'error' => $this->safeExceptionMessage(
                    $e,
                    __('An unexpected error occurred while scanning for unused classes.', 'oxygen-html-converter')
                ),
                'errorCode' => 'preview_exception',
            ], 500);
            return;
        }

        $this->sendMaintenanceResult($result);
    }

    public function handleUnusedSelectorsRemove(): void
    {
        if (!$this->verifyRequest()) {
            return;
        }

        try {
            $body = $this->readRequestBody();
        } catch (InvalidArgumentException $e) {
            wp_send_json_error([
                'success' => false,
                'error' => $e->getMessage(),
                'errorCode' => 'invalid_request',
            ], 400);
            return;
        }

        $rawIds = $body['ids'] ?? null;
        if (!is_array($rawIds)) {
            wp_send_json_error([
                'success' => false,
                'error' => __('An explicit list of unused class IDs is required.', 'oxygen-html-converter'),
                'errorCode' => 'invalid_request',
            ], 400);
            return;
        }

        $dryRun = $this->toBool($body['dryRun'] ?? ($body['dry_run'] ?? false));

        try {
            $result = $this->importService()->removeUnusedImportedSelectors(array_values($rawIds), [
                'dryRun' => $dryRun,
            ]);
        } catch (Throwable $e) {
            wp_send_json_error([
                'success' => false,
                'error' => $this->safeExceptionMessage(
                    $e,
                    __('An unexpected error occurred while removing unused classes.', 'oxygen-html-converter')
                ),
                'errorCode' => 'cleanup_exception',
            ], 500);
            return;
        }

        $this->sendMaintenanceResult($result);
    }

    public function handleUnusedSelectorsRestore(): void
    {
        if (!$this->verifyRequest()) {
            return;
        }

        try {
            $result = $this->importService()->restoreLastCleanup();
        } catch (Throwable $e) {
            wp_send_json_error([
                'success' => false,
                'error' => $this->safeExceptionMessage(
                    $e,
                    __('An unexpected error occurred while restoring removed classes.', 'oxygen-html-converter')
                ),
                'errorCode' => 'restore_exception',
            ], 500);
            return;
        }

        $this->sendMaintenanceResult($result);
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

    private function journal(): ImportJournal
    {
        if ($this->journal === null) {
            $this->journal = $this->journalFactory !== null
                ? ($this->journalFactory)()
                : new ImportJournal();
        }

        return $this->journal;
    }

    private function importService(): ImportService
    {
        if ($this->importService === null) {
            $this->importService = $this->importServiceFactory !== null
                ? ($this->importServiceFactory)()
                : new ImportService($this->runtime(), null, $this->journal());
        }

        return $this->importService;
    }

    private function verifyRequest(): bool
    {
        if (!check_ajax_referer(self::NONCE_ACTION, 'nonce', false)) {
            wp_send_json_error([
                'success' => false,
                'error' => __('Security check failed. Please reload the page and try again.', 'oxygen-html-converter'),
                'errorCode' => 'invalid_nonce',
            ], 403);
            return false;
        }

        if (!current_user_can($this->requiredCapability())) {
            wp_send_json_error([
                'success' => false,
                'error' => __('You do not have permission to perform this action.', 'oxygen-html-converter'),
                'errorCode' => 'capability_denied',
            ], 403);
            return false;
        }

        return true;
    }

    private function requiredCapability(): string
    {
        $capability = 'manage_options';
        $filtered = (string) apply_filters('oxy_html_converter_required_capability', $capability);
        return trim($filtered) !== '' ? trim($filtered) : $capability;
    }

    /**
     * @return array<string, mixed>
     */
    private function readRequestBody(): array
    {
        // phpcs:disable WordPress.Security.NonceVerification.Missing, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- Nonce verified in verifyRequest(); HTML/CSS payload is validated and sanitised by DialectPayload and DialectSanitizer.
        if (isset($_POST['data']) && is_string($_POST['data'])) {
            $raw = (string) wp_unslash($_POST['data']);
            if (strlen($raw) > self::MAX_REQUEST_BYTES) {
                throw new InvalidArgumentException(
                    esc_html__('Import request exceeds the maximum allowed size (5 MiB).', 'oxygen-html-converter')
                );
            }
            $decoded = json_decode($raw, true);
            if (!is_array($decoded)) {
                throw new InvalidArgumentException(
                    esc_html__('Import request JSON is malformed.', 'oxygen-html-converter')
                );
            }
            return $decoded;
        }

        $body = [];
        foreach ($_POST as $key => $value) {
            if (!is_string($key)) {
                continue;
            }
            $unslashed = wp_unslash($value);
            if (is_string($unslashed) && strlen($unslashed) > self::MAX_REQUEST_BYTES) {
                throw new InvalidArgumentException(
                    esc_html__('Import request field exceeds the maximum allowed size (5 MiB).', 'oxygen-html-converter')
                );
            }
            $body[$key] = $unslashed;
        }
        // phpcs:enable WordPress.Security.NonceVerification.Missing, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized

        return $body;
    }

    /**
     * @param array<string, mixed> $body
     */
    private function parseTarget(array $body): ImportTarget
    {
        $targetData = is_array($body['target'] ?? null) ? $body['target'] : $body;
        $mode = is_string($targetData['mode'] ?? null) ? strtolower(trim($targetData['mode'])) : '';
        $postId = isset($targetData['postId']) && is_numeric($targetData['postId']) ? (int) $targetData['postId'] : 0;

        if ($mode === 'existing' || ($mode === '' && $postId > 0)) {
            return ImportTarget::existingPost($postId);
        }

        $title = is_string($targetData['title'] ?? null) ? sanitize_text_field($targetData['title']) : '';
        $postType = is_string($targetData['postType'] ?? null) && trim($targetData['postType']) !== ''
            ? sanitize_text_field($targetData['postType'])
            : 'page';

        return ImportTarget::createDraft($title, $postType);
    }

    /**
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    private function parseImportOptions(array $body): array
    {
        $raw = is_array($body['options'] ?? null) ? $body['options'] : $body;
        $options = [
            'replace' => $this->toBool($raw['replace'] ?? false),
            'force_replace' => $this->toBool($raw['force_replace'] ?? ($raw['forceReplace'] ?? false)),
            'allowIframes' => $this->toBool($raw['allowIframes'] ?? false),
        ];

        if (is_string($raw['collection'] ?? null) && trim($raw['collection']) !== '') {
            $options['collection'] = sanitize_text_field($raw['collection']);
        }
        if (is_string($raw['variablesCollection'] ?? null) && trim($raw['variablesCollection']) !== '') {
            $options['variablesCollection'] = sanitize_text_field($raw['variablesCollection']);
        }
        if (is_string($raw['prefix'] ?? null) && trim($raw['prefix']) !== '') {
            $options['prefix'] = sanitize_text_field($raw['prefix']);
        }
        $rawIdem = $raw['idempotencyKey'] ?? ($body['idempotencyKey'] ?? null);
        if (is_string($rawIdem) && trim($rawIdem) !== '') {
            $options['idempotencyKey'] = sanitize_text_field($rawIdem);
        }

        return $options;
    }

    private function sendImportResult(ImportResult $result): void
    {
        $data = $result->toArray();
        if ($result->success) {
            wp_send_json_success($data);
            return;
        }

        if (!(defined('WP_DEBUG') && WP_DEBUG)) {
            $data['error'] = match ($result->errorCode) {
                'design_lock_failed' => __('Oxygen design store is currently locked by another request. Please try again shortly.', 'oxygen-html-converter'),
                'journal_failed' => __('Could not record the import journal. Enable WP_DEBUG for technical details.', 'oxygen-html-converter'),
                'undo_failed' => __('Failed to undo the import. Enable WP_DEBUG for technical details.', 'oxygen-html-converter'),
                'importer_failed' => $result->rolledBack
                    ? __('Import failed; changes were rolled back. Enable WP_DEBUG for technical details.', 'oxygen-html-converter')
                    : __('Import failed. Enable WP_DEBUG for technical details.', 'oxygen-html-converter'),
                default => $data['error'],
            };
        }

        $status = match ($result->errorCode) {
            'capability_denied' => 403,
            'post_not_found' => 404,
            'reimport_conflict', 'stale_subtree', 'selector_conflict' => 409,
            'payload_rejected', 'empty_html', 'invalid_post_id', 'disallowed_post_type' => 400,
            default => 422,
        };

        wp_send_json_error($data, $status);
    }

    /**
     * @param array<string, mixed> $result
     */
    private function sendMaintenanceResult(array $result): void
    {
        if (!empty($result['success'])) {
            wp_send_json_success($result);
            return;
        }

        $errorCode = is_string($result['errorCode'] ?? null) ? $result['errorCode'] : '';
        if (!(defined('WP_DEBUG') && WP_DEBUG)) {
            $result['error'] = match ($errorCode) {
                'design_lock_failed' => __('Oxygen design store is currently locked by another request. Please try again shortly.', 'oxygen-html-converter'),
                'cleanup_failed' => __('Failed to remove unused classes. Enable WP_DEBUG for technical details.', 'oxygen-html-converter'),
                'restore_failed' => __('Failed to restore removed classes. Enable WP_DEBUG for technical details.', 'oxygen-html-converter'),
                default => $result['error'] ?? __('Request failed.', 'oxygen-html-converter'),
            };
        }

        $status = match ($errorCode) {
            'capability_denied' => 403,
            'empty_ids', 'invalid_request' => 400,
            'no_cleanup_snapshot' => 404,
            default => 422,
        };

        wp_send_json_error($result, $status);
    }

    /**
     * @param list<string> $postTypes
     * @return list<WP_Post>
     */
    private function queryTargetPosts(string $query, array $postTypes, int $limit): array
    {
        if (function_exists('get_posts')) {
            $args = [
                'post_type' => $postTypes,
                'post_status' => ['publish', 'draft', 'pending', 'private', 'future'],
                'posts_per_page' => $limit,
                'orderby' => 'modified',
                'order' => 'DESC',
                'no_found_rows' => true,
            ];
            if ($query !== '') {
                $args['s'] = $query;
            }
            return get_posts($args);
        }

        return [];
    }

    private function toBool(mixed $value): bool
    {
        if (is_bool($value)) {
            return $value;
        }
        if (is_int($value)) {
            return $value !== 0;
        }
        if (is_string($value)) {
            return in_array(strtolower(trim($value)), ['1', 'true', 'yes', 'on'], true);
        }
        return false;
    }

    private function safeExceptionMessage(Throwable $e, string $fallback): string
    {
        if (defined('WP_DEBUG') && WP_DEBUG) {
            $msg = trim($e->getMessage());
            return $msg !== '' ? $msg : $fallback;
        }
        return $fallback;
    }
}
