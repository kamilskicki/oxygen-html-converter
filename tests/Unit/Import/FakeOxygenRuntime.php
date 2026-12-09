<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\OxygenRuntimeInterface;
use RuntimeException;
use WP_Error;

/**
 * In-memory fake Oxygen runtime for deterministic ImportService unit tests.
 */
final class FakeOxygenRuntime implements OxygenRuntimeInterface
{
    public ?string $version = '6.2.3';
    public bool $supported = true;
    public ?string $unsupportedReason = null;

    /** @var list<int> */
    public array $breakpoints = [1119, 1023, 767, 479];

    public ?string $prefix = 'ohc-';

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

    /** @var callable(int, string, array<string, mixed>, self): (array<string, mixed>|WP_Error)|null */
    public $htmlToPageHandler = null;

    /** @var callable(array<string, mixed>, int, int): void|null */
    public $onSaveTree = null;

    /** @var list<string> */
    public array $nextWarnings = [];

    public int $nextCreatedSelectors = 2;
    public int $nextCreatedVariables = 0;
    public bool $insertMultipleRoots = false;
    public string $insertedRootType = 'OxygenElements\\Container';

    public function version(): ?string
    {
        return $this->version;
    }

    public function isSupported(): bool
    {
        return $this->supported;
    }

    public function unsupportedReason(): ?string
    {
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

    public function readTree(int $postId): ?array
    {
        if (!isset($this->trees[$postId])) {
            return null;
        }

        // Deep-copy via JSON round-trip to mirror database reads accurately.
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
        $this->htmlToPageCalls[] = [
            'postId' => $postId,
            'html' => $html,
            'args' => $args,
        ];

        if (is_callable($this->htmlToPageHandler)) {
            return ($this->htmlToPageHandler)($postId, $html, $args, $this);
        }

        $tree = $this->trees[$postId] ?? [
            'root' => [
                'id' => 1,
                'data' => [
                    'type' => 'root',
                    'properties' => [],
                ],
                'children' => [],
            ],
            '_nextNodeId' => 100,
            'status' => 'exported',
        ];

        $nextId = (int) ($tree['_nextNodeId'] ?? 100);
        $newNodes = [];
        $insertedIds = [];

        if ($this->insertMultipleRoots) {
            $firstId = $nextId++;
            $secondId = $nextId++;
            $newNodes[] = [
                'id' => $firstId,
                'data' => ['type' => $this->insertedRootType, 'properties' => ['meta' => ['label' => 'First']]],
                'children' => [],
            ];
            $newNodes[] = [
                'id' => $secondId,
                'data' => ['type' => 'OxygenElements\\Text', 'properties' => ['content' => ['content' => ['text' => 'Second']]]],
                'children' => [],
            ];
            $insertedIds = [$firstId, $secondId];
        } else {
            $rootId = $nextId++;
            $childId = $nextId++;
            $rootNode = [
                'id' => $rootId,
                'data' => [
                    'type' => $this->insertedRootType,
                    'properties' => [
                        'meta' => ['importedHtmlLength' => strlen($html)],
                    ],
                ],
                'children' => $this->insertedRootType === 'OxygenElements\\Container'
                    ? [
                        [
                            'id' => $childId,
                            'data' => [
                                'type' => 'OxygenElements\\Text',
                                'properties' => ['content' => ['content' => ['text' => 'Imported']]],
                            ],
                            'children' => [],
                        ],
                    ]
                    : [],
            ];
            $newNodes[] = $rootNode;
            $insertedIds = [$rootId];
        }

        $tree['_nextNodeId'] = $nextId;

        $children = $tree['root']['children'] ?? [];
        $position = isset($args['position']) && is_int($args['position'])
            ? max(0, min($args['position'], count($children)))
            : count($children);
        array_splice($children, $position, 0, $newNodes);
        $tree['root']['children'] = $children;
        $this->trees[$postId] = $tree;

        $collection = isset($args['collection']) && is_string($args['collection']) ? $args['collection'] : 'Default';
        $this->designStore['selectors'][] = [
            'id' => 'sel-' . count($this->designStore['selectors']) . '-' . $postId,
            'name' => 'ohc-imported-' . $postId,
            'type' => 'class',
            'collection' => $collection,
            'properties' => null,
            'children' => [],
        ];
        if (!in_array($collection, $this->designStore['selectorCollections'], true)) {
            $this->designStore['selectorCollections'][] = $collection;
        }

        return [
            'success' => true,
            'inserted_element_ids' => $insertedIds,
            'created_selectors' => $this->nextCreatedSelectors,
            'created_variables' => $this->nextCreatedVariables,
            'created_blocks' => [],
            'warnings' => $this->nextWarnings,
        ];
    }

    public function snapshotDesignStore(): array
    {
        /**
         * @var array{
         *     selectors: list<array<string, mixed>>,
         *     selectorCollections: list<string>,
         *     variables: list<array<string, mixed>>,
         *     variableCollections: list<string>
         * } $copy
         */
        $copy = json_decode((string) json_encode($this->designStore), true);

        return $copy;
    }

    public function restoreDesignStore(array $snapshot): void
    {
        if (!isset($snapshot['selectors']) || !is_array($snapshot['selectors'])) {
            throw new RuntimeException('Invalid design store snapshot.');
        }

        /**
         * @var array{
         *     selectors: list<array<string, mixed>>,
         *     selectorCollections: list<string>,
         *     variables: list<array<string, mixed>>,
         *     variableCollections: list<string>
         * } $copy
         */
        $copy = json_decode((string) json_encode([
            'selectors' => array_values($snapshot['selectors']),
            'selectorCollections' => array_values((array) ($snapshot['selectorCollections'] ?? [])),
            'variables' => array_values((array) ($snapshot['variables'] ?? [])),
            'variableCollections' => array_values((array) ($snapshot['variableCollections'] ?? [])),
        ]), true);

        $this->designStore = $copy;
    }

    public function regenerateCss(int $postId): void
    {
        $this->regeneratedPostIds[] = $postId;
    }

    public function builderEditUrl(int $postId): string
    {
        return 'http://example.test/?oxygen=builder&id=' . $postId;
    }
}
