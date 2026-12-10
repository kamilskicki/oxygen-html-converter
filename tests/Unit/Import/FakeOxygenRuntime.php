<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\OxygenRuntime;
use OxyHtmlConverter\Import\OxygenRuntimeInterface;
use RuntimeException;
use WP_Error;

/**
 * In-memory fake Oxygen runtime for deterministic ImportService unit tests.
 *
 * Supports simulating re-entrant design locking, marker attribute parsing,
 * nested `parent_id` and Popup insertion, numeric ID reuse, concurrent design
 * store/tree writes, vendor same-name selector overwrites, exceptions, and WP_Error.
 */
final class FakeOxygenRuntime implements OxygenRuntimeInterface
{
    public ?string $version = '6.2.3';
    public bool $supported = true;
    public ?string $unsupportedReason = null;

    /** @var list<int> */
    public array $breakpoints = [1119, 1023, 767, 479];

    public ?string $prefix = 'ohc-';
    public string $hostReset = 'modern';
    public ?string $hostResetUrl = 'http://example.test/wp-content/plugins/oxygen/plugin/themeless/modern-normalize.min.css?ver=6.2.3';

    /** @var list<string>|null */
    public ?array $allowedPostTypes = null;

    /** Optional override for Oxygen design-store capability check; null falls back to manage_options. */
    public ?bool $canManageDesignStore = null;

    /** @var array<int, array<string, mixed>> */
    public array $trees = [];

    /**
     * @var array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * }
     */
    public array $designStore = [
        'selectors' => [],
        'selectorCollections' => [],
        'variables' => [],
        'variableCollections' => [],
    ];

    /** @var list<array{postId: int, html: string, args: array<string, mixed>}> */
    public array $htmlToPageCalls = [];

    /** @var list<int> */
    public array $regeneratedPostIds = [];

    /** @var list<int> */
    public array $deletedTreePostIds = [];

    public int $saveTreeCallCount = 0;
    public int $saveSelectorsCallCount = 0;
    public int $saveVariablesCallCount = 0;
    public int $treeScanCallCount = 0;
    public int $unsupportedCheckCount = 0;

    // Design-lock instrumentation.
    public int $lockDepth = 0;
    public int $lockAcquisitions = 0;
    public int $nestedLockCalls = 0;
    public int $htmlToPageCallsOutsideLock = 0;
    public bool $lockBusy = false;

    /** @var callable(int, string, array<string, mixed>, self): (array<string, mixed>|WP_Error)|null */
    public $htmlToPageHandler = null;

    /** @var callable(array<string, mixed>, int, int): void|null */
    public $onSaveTree = null;

    /** @var callable(list<array<string, mixed>>, list<string>, int): void|null */
    public $onSaveVariables = null;

    /** @var callable(self): void|null */
    public $onBeforeLockRelease = null;

    /** @var list<string> */
    public array $nextWarnings = [];

    public int $nextCreatedSelectors = 1;
    public int $nextCreatedVariables = 0;
    public string $insertedRootType = 'OxygenElements\\Container';
    public bool $isPopupPost = false;

    /** When non-null, simulates vendor modifying an existing selector with this name in-place. */
    public ?string $overwriteExistingSelectorName = null;

    /** @var list<array<string, mixed>> Extra variables created during htmlToPage. */
    public array $nextVariablesToCreate = [];

    /** When set, htmlToPage returns this WP_Error (optionally mutating store first via handler). */
    public ?WP_Error $nextWpError = null;

    /** When set, htmlToPage throws this message. */
    public ?string $nextThrowMessage = null;

    /** When set, overrides the allocated node ID (simulates numeric ID reuse). */
    public ?int $forceNextAllocatedNodeId = null;

    public function version(): ?string
    {
        return $this->version;
    }

    public function isSupported(): bool
    {
        $this->unsupportedCheckCount++;
        return $this->supported;
    }

    public function unsupportedReason(): ?string
    {
        $this->unsupportedCheckCount++;
        return $this->supported ? null : ($this->unsupportedReason ?? 'Oxygen runtime is not supported.');
    }

    public function breakpointMaxWidths(): array
    {
        return $this->breakpoints;
    }

    public function cssPrefix(): ?string
    {
        return $this->prefix;
    }

    public function hostResetKind(): string
    {
        return $this->hostReset;
    }

    public function hostResetUrl(): ?string
    {
        return $this->hostResetUrl;
    }

    public function allowedTargetPostTypes(): array
    {
        if ($this->allowedPostTypes !== null) {
            return $this->allowedPostTypes;
        }

        $defaults = [
            'page',
            'post',
            'oxygen_template',
            'oxygen_header',
            'oxygen_footer',
            'oxygen_block',
            'oxygen_part',
            'breakdance_popup',
            'breakdance_acf_block',
        ];
        if (!function_exists('post_type_exists')) {
            return $defaults;
        }
        $filtered = array_values(array_filter($defaults, static fn (string $t): bool => post_type_exists($t)));
        return $filtered !== [] ? $filtered : ['page', 'post'];
    }

    public function canManageDesignStore(): bool
    {
        if ($this->canManageDesignStore !== null) {
            return $this->canManageDesignStore;
        }
        return function_exists('current_user_can') && current_user_can('manage_options');
    }

    public function withDesignLock(callable $callback): mixed
    {
        if ($this->lockDepth > 0) {
            $this->nestedLockCalls++;
            return $callback();
        }

        if ($this->lockBusy) {
            throw new RuntimeException('Another request is still saving the site\'s selectors, variables or global settings.');
        }

        $this->lockAcquisitions++;
        $this->lockDepth++;
        try {
            return $callback();
        } finally {
            if (is_callable($this->onBeforeLockRelease)) {
                ($this->onBeforeLockRelease)($this);
            }
            $this->lockDepth--;
        }
    }

    public function readTree(int $postId): ?array
    {
        if (!isset($this->trees[$postId])) {
            return null;
        }
        /** @var array<string, mixed> $copy */
        $copy = json_decode((string) json_encode($this->trees[$postId]), true);
        return $copy;
    }

    public function saveTree(array $tree, int $postId): void
    {
        $this->saveTreeCallCount++;
        if (is_callable($this->onSaveTree)) {
            ($this->onSaveTree)($tree, $postId, $this->saveTreeCallCount);
        }
        /** @var array<string, mixed> $copy */
        $copy = json_decode((string) json_encode($tree), true);
        $this->trees[$postId] = $copy;
    }

    public function deleteTree(int $postId): void
    {
        unset($this->trees[$postId]);
        $this->deletedTreePostIds[] = $postId;
    }

    public function htmlToPage(int $postId, string $html, array $args = []): array|WP_Error
    {
        if ($this->lockDepth === 0) {
            $this->htmlToPageCallsOutsideLock++;
        }

        $this->htmlToPageCalls[] = ['postId' => $postId, 'html' => $html, 'args' => $args];

        return $this->withDesignLock(function () use ($postId, $html, $args): array|WP_Error {
            if (is_callable($this->htmlToPageHandler)) {
                return ($this->htmlToPageHandler)($postId, $html, $args, $this);
            }

            if ($this->nextThrowMessage !== null) {
                $msg = $this->nextThrowMessage;
                $this->nextThrowMessage = null;
                throw new RuntimeException($msg);
            }

            if ($this->nextWpError !== null) {
                $err = $this->nextWpError;
                $this->nextWpError = null;
                return $err;
            }

            $tree = $this->trees[$postId] ?? [
                'root' => [
                    'id' => 1,
                    'data' => ['type' => 'root', 'properties' => []],
                    'children' => [],
                ],
                '_nextNodeId' => 100,
                'status' => 'exported',
            ];

            $nextId = $this->forceNextAllocatedNodeId ?? (int) ($tree['_nextNodeId'] ?? 100);
            $this->forceNextAllocatedNodeId = null;

            $rootId = $nextId++;
            $childId = $nextId++;

            $attributes = [];
            if (preg_match('/\bdata-ohc-import="([^"]+)"/', $html, $m) === 1) {
                $attributes[] = ['name' => 'data-ohc-import', 'value' => $m[1]];
            }

            $properties = ['meta' => ['importedHtmlLength' => strlen($html)]];
            if ($attributes !== []) {
                $properties['settings'] = ['advanced' => ['attributes' => $attributes]];
            }

            $rootNode = [
                'id' => $rootId,
                'data' => ['type' => $this->insertedRootType, 'properties' => $properties],
                'children' => $this->isContainerElementType($this->insertedRootType)
                    ? [[
                        'id' => $childId,
                        'data' => ['type' => 'OxygenElements\\Text', 'properties' => ['content' => ['content' => ['text' => 'Imported']]]],
                        'children' => [],
                    ]]
                    : [],
            ];

            $tree['_nextNodeId'] = max((int) ($tree['_nextNodeId'] ?? 100), $nextId);

            // Determine insertion parent: explicit parent_id, popup child redirect, or root.
            $targetParentId = isset($args['parent_id']) && is_int($args['parent_id']) ? $args['parent_id'] : null;
            if ($targetParentId === null && $this->isPopupPost) {
                foreach ($tree['root']['children'] ?? [] as $child) {
                    if (is_array($child) && (($child['data']['type'] ?? '') === 'EssentialElements\\Popup')) {
                        $targetParentId = (int) $child['id'];
                        break;
                    }
                }
            }

            $position = isset($args['position']) && is_int($args['position']) ? $args['position'] : null;
            if ($targetParentId !== null && $targetParentId !== (int) ($tree['root']['id'] ?? 1)) {
                $inserted = $this->insertUnderParent($tree['root'], $targetParentId, $position, $rootNode);
                if (!$inserted) {
                    return new WP_Error(sprintf('parent_id "%d" not found.', $targetParentId));
                }
            } else {
                $children = $tree['root']['children'] ?? [];
                $idx = $position === null ? count($children) : max(0, min($position, count($children)));
                array_splice($children, $idx, 0, [$rootNode]);
                $tree['root']['children'] = $children;
            }

            $this->trees[$postId] = $tree;

            $collection = isset($args['collection']) && is_string($args['collection']) ? $args['collection'] : 'Default';
            $overwrote = false;
            if ($this->overwriteExistingSelectorName !== null) {
                foreach ($this->designStore['selectors'] as $i => $sel) {
                    if (($sel['name'] ?? '') === $this->overwriteExistingSelectorName) {
                        $this->designStore['selectors'][$i]['properties'] = [
                            'breakpoint_base' => ['typography' => ['color' => '#ff0000']],
                        ];
                        $overwrote = true;
                        break;
                    }
                }
                $this->overwriteExistingSelectorName = null;
            }

            if (!$overwrote) {
                $selId = 'sel-' . (count($this->designStore['selectors']) + 1) . '-' . $postId . '-' . count($this->htmlToPageCalls);
                $this->designStore['selectors'][] = [
                    'id' => $selId,
                    'name' => 'ohc-imported-' . $postId . '-' . count($this->htmlToPageCalls),
                    'type' => 'class',
                    'collection' => $collection,
                    'properties' => ['breakpoint_base' => ['layout' => ['display' => 'flex']]],
                    'children' => [],
                ];
                if (!in_array($collection, $this->designStore['selectorCollections'], true)) {
                    $this->designStore['selectorCollections'][] = $collection;
                }
            }

            $varCollection = isset($args['variables_collection']) && is_string($args['variables_collection']) ? $args['variables_collection'] : $collection;
            if ($this->nextVariablesToCreate !== []) {
                foreach ($this->nextVariablesToCreate as $var) {
                    $var['collection'] = $var['collection'] ?? $varCollection;
                    $this->designStore['variables'][] = $var;
                    if (!in_array($var['collection'], $this->designStore['variableCollections'], true)) {
                        $this->designStore['variableCollections'][] = $var['collection'];
                    }
                }
                $this->nextVariablesToCreate = [];
            }

            return [
                'success' => true,
                'inserted_element_ids' => [$rootId],
                'created_selectors' => $this->nextCreatedSelectors,
                'created_variables' => $this->nextCreatedVariables,
                'created_blocks' => [],
                'warnings' => $this->nextWarnings,
            ];
        });
    }

    public function readDesignStore(): array
    {
        /** @var array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $copy */
        $copy = json_decode((string) json_encode($this->designStore), true);
        return $copy;
    }

    public function saveSelectors(array $selectors, array $collections): void
    {
        $this->saveSelectorsCallCount++;
        $this->withDesignLock(function () use ($selectors, $collections): void {
            /** @var list<array<string, mixed>> $s */
            $s = json_decode((string) json_encode(array_values($selectors)), true);
            /** @var list<string> $c */
            $c = json_decode((string) json_encode(array_values(array_unique($collections))), true);
            $this->designStore['selectors'] = $s;
            $this->designStore['selectorCollections'] = $c;
        });
    }

    public function saveVariables(array $variables, array $collections): void
    {
        $this->saveVariablesCallCount++;
        if (is_callable($this->onSaveVariables)) {
            ($this->onSaveVariables)($variables, $collections, $this->saveVariablesCallCount);
        }
        $this->withDesignLock(function () use ($variables, $collections): void {
            /** @var list<array<string, mixed>> $v */
            $v = json_decode((string) json_encode(array_values($variables)), true);
            /** @var list<string> $c */
            $c = json_decode((string) json_encode(array_values(array_unique($collections))), true);
            $this->designStore['variables'] = $v;
            $this->designStore['variableCollections'] = $c;
        });
    }

    public function regenerateCss(int $postId): void
    {
        $this->regeneratedPostIds[] = $postId;
    }

    public function builderEditUrl(int $postId): string
    {
        return 'http://example.test/?oxygen=builder&id=' . $postId;
    }

    public function isContainerElementType(string $type): bool
    {
        return $type === 'OxygenElements\\Container' || $type === 'OxygenElements\\ContainerLink';
    }

    public function makeCssCodeNode(int $id, string $cssCode, string $label): array
    {
        return [
            'id' => $id,
            'data' => [
                'type' => OxygenRuntime::CSS_CODE_ELEMENT_TYPE,
                'properties' => [
                    'content' => [
                        'content' => ['css_code' => $cssCode, 'builder_label' => $label],
                    ],
                ],
            ],
            'children' => [],
        ];
    }

    public function findReferencedDesignTokensInOtherTrees(
        int $excludePostId,
        array $selectorNeedles,
        array $variableNeedles
    ): array {
        $this->treeScanCallCount++;
        $remainingSelectors = [];
        foreach ($selectorNeedles as $needle) {
            if ($needle !== '') {
                $remainingSelectors[$needle] = true;
            }
        }
        $remainingVariables = [];
        foreach ($variableNeedles as $needle) {
            if ($needle !== '') {
                $remainingVariables[$needle] = true;
            }
        }

        $foundSelectors = [];
        $foundVariables = [];
        if ($remainingSelectors === [] && $remainingVariables === []) {
            return ['selectors' => [], 'variables' => []];
        }

        foreach ($this->trees as $pid => $tree) {
            if ($pid === $excludePostId) {
                continue;
            }
            if (isset($GLOBALS['__wp_posts'][$pid]) && is_object($GLOBALS['__wp_posts'][$pid])) {
                $postObj = $GLOBALS['__wp_posts'][$pid];
                $postType = is_string($postObj->post_type ?? null) ? $postObj->post_type : '';
                $postStatus = is_string($postObj->post_status ?? null) ? $postObj->post_status : '';
                if ($postType === 'revision' || $postStatus === 'auto-draft') {
                    continue;
                }
            }
            $rawTree = wp_json_encode($tree);
            if (!is_string($rawTree) || $rawTree === '') {
                continue;
            }
            OxygenRuntime::scanRawTreeForDesignTokens($rawTree, $remainingSelectors, $remainingVariables, $foundSelectors, $foundVariables);
            if ($remainingSelectors === [] && $remainingVariables === []) {
                break;
            }
        }

        return ['selectors' => $foundSelectors, 'variables' => $foundVariables];
    }

    /**
     * @param array<string, mixed> $node
     * @param array<string, mixed> $childToInsert
     */
    private function insertUnderParent(array &$node, int $targetParentId, ?int $position, array $childToInsert): bool
    {
        if ((int) ($node['id'] ?? 0) === $targetParentId) {
            $children = is_array($node['children'] ?? null) ? array_values($node['children']) : [];
            $idx = $position === null ? count($children) : max(0, min($position, count($children)));
            array_splice($children, $idx, 0, [$childToInsert]);
            $node['children'] = $children;
            return true;
        }
        if (!is_array($node['children'] ?? null)) {
            return false;
        }
        foreach ($node['children'] as &$child) {
            if (is_array($child) && $this->insertUnderParent($child, $targetParentId, $position, $childToInsert)) {
                return true;
            }
        }
        unset($child);
        return false;
    }
}
