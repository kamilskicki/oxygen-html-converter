<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Abilities;

use InvalidArgumentException;
use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\ImportTarget;
use OxyHtmlConverter\Import\OxygenRuntime;
use OxyHtmlConverter\Import\OxygenRuntimeInterface;
use Throwable;
use WP_Error;

/**
 * Registers WordPress Abilities (WP 6.9+ / MCP) for importing compiled Oxygen dialect
 * HTML and undoing previous imports.
 */
final class ImportAbilities
{
    public const CATEGORY = 'oxygen-html-converter';
    public const ABILITY_IMPORT_COMPILED = 'oxygen-html-converter/import-compiled';
    public const ABILITY_UNDO_IMPORT = 'oxygen-html-converter/undo-import';
    public const ABILITY_LIST_UNUSED_CLASSES = 'oxygen-html-converter/list-unused-classes';
    public const ABILITY_REMOVE_UNUSED_CLASSES = 'oxygen-html-converter/remove-unused-classes';

    private ?OxygenRuntimeInterface $runtime;
    private ?ImportService $importService;

    /** @var (callable(): OxygenRuntimeInterface)|null */
    private $runtimeFactory;

    /** @var (callable(): ImportService)|null */
    private $importServiceFactory;

    /**
     * @param (callable(): OxygenRuntimeInterface)|null $runtimeFactory
     * @param (callable(): ImportService)|null          $importServiceFactory
     */
    public function __construct(
        ?OxygenRuntimeInterface $runtime = null,
        ?ImportService $importService = null,
        ?callable $runtimeFactory = null,
        ?callable $importServiceFactory = null,
    ) {
        $this->runtime = $runtime;
        $this->importService = $importService;
        $this->runtimeFactory = $runtimeFactory;
        $this->importServiceFactory = $importServiceFactory;
    }

    public function register(): void
    {
        add_action('wp_abilities_api_categories_init', [$this, 'registerCategory']);
        add_action('wp_abilities_api_init', [$this, 'registerAbilities']);
    }

    public function registerCategory(): void
    {
        if (!function_exists('wp_register_ability_category')) {
            return;
        }

        wp_register_ability_category(
            self::CATEGORY,
            [
                'label' => __('HTML Importer for Oxygen', 'oxygen-html-converter'),
                'description' => __(
                    'Import compiled Oxygen dialect HTML into pages and undo previous imports.',
                    'oxygen-html-converter'
                ),
            ]
        );
    }

    public function registerAbilities(): void
    {
        if (!function_exists('wp_register_ability')) {
            return;
        }

        $mcpMeta = [
            'mcp' => [
                'public' => true,
            ],
            'annotations' => [
                'destructive' => true,
            ],
            'show_in_rest' => true,
        ];

        wp_register_ability(
            self::ABILITY_IMPORT_COMPILED,
            [
                'label' => __('Import Compiled HTML', 'oxygen-html-converter'),
                'description' => __(
                    'Imports HTML and CSS that were compiled by the OHC compiler (via the admin tool or source-repository CLI `node bin/ohc-compile.cjs`, excluded from release ZIPs) or already written in Oxygen\'s dialect. Sanitises HTML and CSS on the server, imports through Oxygen\'s native html-to-page importer, stores leftover CSS (web fonts, verbatim media queries) in a native Oxygen CSS Code element inside the imported wrapper, and records a diff journal for selective replace or undo.',
                    'oxygen-html-converter'
                ),
                'category' => self::CATEGORY,
                'input_schema' => [
                    'type' => 'object',
                    'additionalProperties' => false,
                    'properties' => [
                        'html' => [
                            'type' => 'string',
                            'description' => __('Oxygen dialect HTML body fragment.', 'oxygen-html-converter'),
                        ],
                        'css' => [
                            'type' => 'string',
                            'default' => '',
                            'description' => __('Oxygen dialect CSS stylesheet (class selectors, exact breakpoint @media blocks, @keyframes).', 'oxygen-html-converter'),
                        ],
                        'leftoverCss' => [
                            'type' => 'string',
                            'default' => '',
                            'description' => __('Optional leftover CSS (@import web fonts, @font-face, verbatim @media blocks) stored in a single CSS Code element.', 'oxygen-html-converter'),
                        ],
                        'report' => [
                            'type' => 'object',
                            'description' => __('Optional compiler metadata report.', 'oxygen-html-converter'),
                        ],
                        'target' => [
                            'type' => 'object',
                            'additionalProperties' => false,
                            'properties' => [
                                'mode' => [
                                    'type' => 'string',
                                    'enum' => ['draft', 'existing'],
                                    'default' => 'draft',
                                ],
                                'title' => [
                                    'type' => 'string',
                                    'description' => __('Draft page title when mode is "draft".', 'oxygen-html-converter'),
                                ],
                                'postType' => [
                                    'type' => 'string',
                                    'default' => 'page',
                                    'description' => __('Post type when creating a draft.', 'oxygen-html-converter'),
                                ],
                                'postId' => [
                                    'type' => 'integer',
                                    'minimum' => 1,
                                    'description' => __('Target post ID when mode is "existing".', 'oxygen-html-converter'),
                                ],
                            ],
                        ],
                        'options' => [
                            'type' => 'object',
                            'additionalProperties' => false,
                            'properties' => [
                                'replace' => [
                                    'type' => 'boolean',
                                    'default' => false,
                                    'description' => __('Replace the previous import recorded in this post\'s journal.', 'oxygen-html-converter'),
                                ],
                                'force_replace' => [
                                    'type' => 'boolean',
                                    'default' => false,
                                    'description' => __('Overwrite a previously imported subtree even if it was edited in Oxygen.', 'oxygen-html-converter'),
                                ],
                                'allowIframes' => [
                                    'type' => 'boolean',
                                    'default' => false,
                                    'description' => __('Allow strict https:// <iframe> elements during server-side sanitisation.', 'oxygen-html-converter'),
                                ],
                                'collection' => [
                                    'type' => 'string',
                                    'description' => __('Oxygen selector collection name (defaults to "Imported HTML").', 'oxygen-html-converter'),
                                ],
                                'variablesCollection' => [
                                    'type' => 'string',
                                    'description' => __('Oxygen variable collection name.', 'oxygen-html-converter'),
                                ],
                                'prefix' => [
                                    'type' => 'string',
                                    'description' => __('Required import class/keyframe prefix (defaults to site prefix or "ohc-").', 'oxygen-html-converter'),
                                ],
                                'idempotencyKey' => [
                                    'type' => 'string',
                                    'description' => __('Optional idempotency key preventing duplicate imports for the same analysis run.', 'oxygen-html-converter'),
                                ],
                            ],
                        ],
                    ],
                    'required' => ['html'],
                ],
                'output_schema' => $this->resultOutputSchema(),
                'execute_callback' => [$this, 'executeImportCompiled'],
                'permission_callback' => [$this, 'canExecute'],
                'meta' => $mcpMeta,
            ]
        );

        wp_register_ability(
            self::ABILITY_UNDO_IMPORT,
            [
                'label' => __('Undo Imported HTML', 'oxygen-html-converter'),
                'description' => __(
                    'Reverts the last HTML Importer for Oxygen import on a post by removing its marked element subtree and selectively deleting unmodified selectors and variables created by the import.',
                    'oxygen-html-converter'
                ),
                'category' => self::CATEGORY,
                'input_schema' => [
                    'type' => 'object',
                    'additionalProperties' => false,
                    'properties' => [
                        'postId' => [
                            'type' => 'integer',
                            'minimum' => 1,
                            'description' => __('WordPress post ID whose last import should be undone.', 'oxygen-html-converter'),
                        ],
                        'force' => [
                            'type' => 'boolean',
                            'default' => false,
                            'description' => __('Remove the imported subtree even if it was modified after import.', 'oxygen-html-converter'),
                        ],
                    ],
                    'required' => ['postId'],
                ],
                'output_schema' => $this->resultOutputSchema(),
                'execute_callback' => [$this, 'executeUndoImport'],
                'permission_callback' => [$this, 'canExecute'],
                'meta' => $mcpMeta,
            ]
        );

        $readOnlyMcpMeta = [
            'mcp' => [
                'public' => true,
            ],
            'annotations' => [
                'readonly' => true,
                'destructive' => false,
                'idempotent' => true,
            ],
            'show_in_rest' => true,
        ];

        wp_register_ability(
            self::ABILITY_LIST_UNUSED_CLASSES,
            [
                'label' => __('List Unused Imported Classes', 'oxygen-html-converter'),
                'description' => __(
                    'Lists plugin-created Oxygen classes and variables that still exist in Oxygen\'s design store but are not referenced by any import journal, non-revision/non-auto-draft post tree (including trashed posts), or active selector rule. Read-only inspection; removes nothing from Oxygen.',
                    'oxygen-html-converter'
                ),
                'category' => self::CATEGORY,
                'input_schema' => [
                    'type' => 'object',
                    'additionalProperties' => false,
                    'properties' => [],
                ],
                'output_schema' => [
                    'type' => 'object',
                    'properties' => [
                        'success' => ['type' => 'boolean'],
                        'dryRun' => ['type' => 'boolean'],
                        'items' => [
                            'type' => 'array',
                            'items' => [
                                'type' => 'object',
                                'properties' => [
                                    'id' => ['type' => 'string'],
                                    'name' => ['type' => 'string'],
                                    'kind' => ['type' => 'string'],
                                    'collection' => ['type' => 'string'],
                                    'createdByPostId' => ['type' => ['integer', 'null']],
                                    'createdByPostTitle' => ['type' => ['string', 'null']],
                                    'createdByPostExists' => ['type' => 'boolean'],
                                    'edited' => ['type' => 'boolean'],
                                    'selectedByDefault' => ['type' => 'boolean'],
                                ],
                            ],
                        ],
                        'count' => ['type' => 'integer'],
                        'selectorCount' => ['type' => 'integer'],
                        'variableCount' => ['type' => 'integer'],
                        'editedCount' => ['type' => 'integer'],
                        'prunedRegistryCount' => ['type' => 'integer'],
                        'hasUndoSnapshot' => ['type' => 'boolean'],
                    ],
                ],
                'execute_callback' => [$this, 'executeListUnusedClasses'],
                'permission_callback' => [$this, 'canExecuteCleanup'],
                'meta' => $readOnlyMcpMeta,
            ]
        );

        wp_register_ability(
            self::ABILITY_REMOVE_UNUSED_CLASSES,
            [
                'label' => __('Remove Unused Imported Classes', 'oxygen-html-converter'),
                'description' => __(
                    'Removes explicitly specified unused plugin-created Oxygen classes and variables after re-verifying under Oxygen\'s design lock that each ID is still unused. Stores a one-level restore snapshot in ohc_cleanup_snapshot.',
                    'oxygen-html-converter'
                ),
                'category' => self::CATEGORY,
                'input_schema' => [
                    'type' => 'object',
                    'additionalProperties' => false,
                    'properties' => [
                        'ids' => [
                            'type' => 'array',
                            'minItems' => 1,
                            'items' => [
                                'type' => 'string',
                                'minLength' => 1,
                            ],
                            'description' => __('Explicit list of unused selector or variable IDs to remove (obtained from list-unused-classes).', 'oxygen-html-converter'),
                        ],
                        'dryRun' => [
                            'type' => 'boolean',
                            'default' => false,
                            'description' => __('Preview which IDs would be removed or skipped without modifying Oxygen\'s design store.', 'oxygen-html-converter'),
                        ],
                    ],
                    'required' => ['ids'],
                ],
                'output_schema' => [
                    'type' => 'object',
                    'properties' => [
                        'success' => ['type' => 'boolean'],
                        'dryRun' => ['type' => 'boolean'],
                        'removed' => ['type' => 'array'],
                        'removedCount' => ['type' => 'integer'],
                        'removedSelectors' => ['type' => 'integer'],
                        'removedVariables' => ['type' => 'integer'],
                        'skippedIds' => [
                            'type' => 'array',
                            'items' => ['type' => 'string'],
                        ],
                        'skippedCount' => ['type' => 'integer'],
                        'canRestore' => ['type' => 'boolean'],
                        'notices' => [
                            'type' => 'array',
                            'items' => ['type' => 'string'],
                        ],
                    ],
                ],
                'execute_callback' => [$this, 'executeRemoveUnusedClasses'],
                'permission_callback' => [$this, 'canExecuteCleanup'],
                'meta' => $mcpMeta,
            ]
        );
    }

    public function canExecute(mixed $input = null): bool
    {
        if (!current_user_can($this->requiredCapability())) {
            return false;
        }

        if ($this->requiresUnfilteredHtml() && !current_user_can('unfiltered_html')) {
            return false;
        }

        if (is_array($input)) {
            $postId = 0;
            $draftPostType = null;
            if (isset($input['postId']) && is_numeric($input['postId'])) {
                $postId = (int) $input['postId'];
            } elseif (is_array($input['target'] ?? null)) {
                $targetInput = $input['target'];
                if (isset($targetInput['postId']) && is_numeric($targetInput['postId'])) {
                    $postId = (int) $targetInput['postId'];
                } elseif (is_string($targetInput['postType'] ?? null) && trim($targetInput['postType']) !== '') {
                    $draftPostType = sanitize_text_field($targetInput['postType']);
                }
            }
            if ($postId > 0) {
                if (!current_user_can('edit_post', $postId)) {
                    return false;
                }
                if (function_exists('get_post')) {
                    $post = get_post($postId);
                    if ($post !== null && is_string($post->post_type ?? null) && $post->post_type !== '') {
                        if (!in_array($post->post_type, $this->runtime()->allowedTargetPostTypes(), true)) {
                            return false;
                        }
                    }
                }
            } elseif ($draftPostType !== null) {
                if (!in_array($draftPostType, $this->runtime()->allowedTargetPostTypes(), true)) {
                    return false;
                }
            }
        }

        return true;
    }

    public function canExecuteCleanup(mixed $input = null): bool
    {
        unset($input);

        if (!current_user_can($this->requiredCapability())) {
            return false;
        }

        if ($this->requiresUnfilteredHtml() && !current_user_can('unfiltered_html')) {
            return false;
        }

        return $this->runtime()->canManageDesignStore();
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>|WP_Error
     */
    public function executeImportCompiled(array $input): array|WP_Error
    {
        try {
            $payload = DialectPayload::fromArray([
                'html' => $input['html'] ?? null,
                'css' => $input['css'] ?? '',
                'leftoverCss' => $input['leftoverCss'] ?? '',
                'report' => is_array($input['report'] ?? null) ? $input['report'] : [],
            ]);

            $targetData = is_array($input['target'] ?? null) ? $input['target'] : [];
            $mode = is_string($targetData['mode'] ?? null) ? strtolower(trim($targetData['mode'])) : '';
            $postId = isset($targetData['postId']) && is_numeric($targetData['postId']) ? (int) $targetData['postId'] : 0;

            if ($mode === 'existing' || ($mode === '' && $postId > 0)) {
                $target = ImportTarget::existingPost($postId);
            } else {
                $title = is_string($targetData['title'] ?? null) ? sanitize_text_field($targetData['title']) : '';
                $postType = is_string($targetData['postType'] ?? null) && trim($targetData['postType']) !== ''
                    ? sanitize_text_field($targetData['postType'])
                    : 'page';
                $target = ImportTarget::createDraft($title, $postType);
            }

            $rawOpts = is_array($input['options'] ?? null) ? $input['options'] : [];
            $options = [
                'replace' => !empty($rawOpts['replace']),
                'force_replace' => !empty($rawOpts['force_replace']),
                'allowIframes' => !empty($rawOpts['allowIframes']),
            ];
            if (is_string($rawOpts['collection'] ?? null) && trim($rawOpts['collection']) !== '') {
                $options['collection'] = sanitize_text_field($rawOpts['collection']);
            }
            if (is_string($rawOpts['variablesCollection'] ?? null) && trim($rawOpts['variablesCollection']) !== '') {
                $options['variablesCollection'] = sanitize_text_field($rawOpts['variablesCollection']);
            }
            if (is_string($rawOpts['prefix'] ?? null) && trim($rawOpts['prefix']) !== '') {
                $options['prefix'] = sanitize_text_field($rawOpts['prefix']);
            }
            if (is_string($rawOpts['idempotencyKey'] ?? null) && trim($rawOpts['idempotencyKey']) !== '') {
                $options['idempotencyKey'] = sanitize_text_field($rawOpts['idempotencyKey']);
            }
        } catch (InvalidArgumentException $e) {
            return $this->makeWpError('invalid_request', $e->getMessage());
        }

        try {
            $result = $this->importService()->import($payload, $target, $options);
        } catch (Throwable $e) {
            $msg = (defined('WP_DEBUG') && WP_DEBUG && trim($e->getMessage()) !== '')
                ? $e->getMessage()
                : __('An unexpected error occurred while importing.', 'oxygen-html-converter');
            return $this->makeWpError('import_exception', $msg);
        }

        if (!$result->success) {
            return $this->makeWpError(
                $result->errorCode ?? 'import_failed',
                $result->error ?? __('Import failed.', 'oxygen-html-converter'),
                $result->toArray()
            );
        }

        return $result->toArray();
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>|WP_Error
     */
    public function executeUndoImport(array $input): array|WP_Error
    {
        $postId = isset($input['postId']) && is_numeric($input['postId']) ? (int) $input['postId'] : 0;
        if ($postId < 1) {
            return $this->makeWpError(
                'invalid_post_id',
                __('Target post ID must be a positive integer.', 'oxygen-html-converter')
            );
        }

        try {
            $result = $this->importService()->undo($postId, ['force' => !empty($input['force'])]);
        } catch (Throwable $e) {
            $msg = (defined('WP_DEBUG') && WP_DEBUG && trim($e->getMessage()) !== '')
                ? $e->getMessage()
                : __('An unexpected error occurred while undoing the import.', 'oxygen-html-converter');
            return $this->makeWpError('undo_exception', $msg);
        }

        if (!$result->success) {
            return $this->makeWpError(
                $result->errorCode ?? 'undo_failed',
                $result->error ?? __('Undo failed.', 'oxygen-html-converter'),
                $result->toArray()
            );
        }

        return $result->toArray();
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>|WP_Error
     */
    public function executeListUnusedClasses(array $input = []): array|WP_Error
    {
        unset($input);

        try {
            $result = $this->importService()->findUnusedImportedSelectors();
        } catch (Throwable $e) {
            $msg = (defined('WP_DEBUG') && WP_DEBUG && trim($e->getMessage()) !== '')
                ? $e->getMessage()
                : __('An unexpected error occurred while listing unused classes.', 'oxygen-html-converter');
            return $this->makeWpError('list_unused_exception', $msg);
        }

        if (empty($result['success'])) {
            return $this->makeWpError(
                is_string($result['errorCode'] ?? null) ? $result['errorCode'] : 'list_unused_failed',
                is_string($result['error'] ?? null) ? $result['error'] : __('Could not list unused classes.', 'oxygen-html-converter'),
                $result
            );
        }

        return $result;
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>|WP_Error
     */
    public function executeRemoveUnusedClasses(array $input): array|WP_Error
    {
        $rawIds = $input['ids'] ?? null;
        if (!is_array($rawIds) || $rawIds === []) {
            return $this->makeWpError(
                'empty_ids',
                __('An explicit non-empty list of unused class IDs is required.', 'oxygen-html-converter')
            );
        }

        try {
            $result = $this->importService()->removeUnusedImportedSelectors(array_values($rawIds), [
                'dryRun' => !empty($input['dryRun']),
            ]);
        } catch (Throwable $e) {
            $msg = (defined('WP_DEBUG') && WP_DEBUG && trim($e->getMessage()) !== '')
                ? $e->getMessage()
                : __('An unexpected error occurred while removing unused classes.', 'oxygen-html-converter');
            return $this->makeWpError('remove_unused_exception', $msg);
        }

        if (empty($result['success'])) {
            return $this->makeWpError(
                is_string($result['errorCode'] ?? null) ? $result['errorCode'] : 'remove_unused_failed',
                is_string($result['error'] ?? null) ? $result['error'] : __('Could not remove unused classes.', 'oxygen-html-converter'),
                $result
            );
        }

        return $result;
    }

    /**
     * @return array<string, mixed>
     */
    private function resultOutputSchema(): array
    {
        return [
            'type' => 'object',
            'properties' => [
                'success' => ['type' => 'boolean'],
                'postId' => ['type' => ['integer', 'null']],
                'importId' => ['type' => ['string', 'null']],
                'editUrl' => ['type' => 'string'],
                'viewUrl' => ['type' => 'string'],
                'insertedElementIds' => [
                    'type' => 'array',
                    'items' => ['type' => 'integer'],
                ],
                'cssCodeElementId' => ['type' => ['integer', 'null']],
                'counts' => ['type' => 'object'],
                'vendorWarnings' => [
                    'type' => 'array',
                    'items' => ['type' => 'string'],
                ],
                'notices' => [
                    'type' => 'array',
                    'items' => ['type' => 'string'],
                ],
                'sanitizerFindings' => ['type' => 'array'],
                'durationMs' => ['type' => 'number'],
                'error' => ['type' => ['string', 'null']],
                'errorCode' => ['type' => ['string', 'null']],
                'rolledBack' => ['type' => 'boolean'],
            ],
        ];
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

    private function importService(): ImportService
    {
        if ($this->importService === null) {
            $this->importService = $this->importServiceFactory !== null
                ? ($this->importServiceFactory)()
                : new ImportService($this->runtime());
        }

        return $this->importService;
    }

    private function requiredCapability(): string
    {
        $capability = 'manage_options';
        $filtered = (string) apply_filters('oxy_html_converter_required_capability', $capability);
        return trim($filtered) !== '' ? trim($filtered) : $capability;
    }

    private function requiresUnfilteredHtml(): bool
    {
        return (bool) apply_filters('oxy_html_converter_import_requires_unfiltered_html', true);
    }

    /**
     * @param array<string, mixed> $data
     */
    private function makeWpError(string $code, string $message, array $data = []): WP_Error
    {
        $error = new WP_Error();
        if ($this->invokeOptionalMethod($error, 'add', $code, $message, $data)) {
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
