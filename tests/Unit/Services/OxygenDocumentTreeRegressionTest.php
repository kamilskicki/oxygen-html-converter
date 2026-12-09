<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\ElementTypes;
use OxyHtmlConverter\Services\OxygenDocumentTree;
use PHPUnit\Framework\TestCase;

final class OxygenDocumentTreeRegressionTest extends TestCase
{
    public function testBareTextIsPlacedInTheRenderableDocumentChildren(): void
    {
        $element = $this->textNode(12);
        $tree = (new OxygenDocumentTree())->build($element);

        self::assertSame('root', $tree['root']['data']['type']);
        self::assertSame(0, $tree['root']['id']);
        self::assertSame([$element], $tree['root']['children']);
        self::assertSame(13, $tree['_nextNodeId']);
    }

    public function testElementAtDocumentRootIsPreservedAsARenderableChild(): void
    {
        $element = [
            'id' => 4,
            'data' => [
                'type' => ElementTypes::CONTAINER,
                'properties' => ['settings' => ['advanced' => ['id' => 'hero', 'tag' => 'section']]],
            ],
            'children' => [$this->textNode(8), $this->textNode(9)],
        ];
        $tree = (new OxygenDocumentTree())->build(['root' => $element, '_nextNodeId' => 50]);

        self::assertSame('root', $tree['root']['data']['type']);
        self::assertSame([$element], $tree['root']['children']);
        self::assertSame(50, $tree['_nextNodeId']);
        self::assertSame($tree, (new OxygenDocumentTree())->build($tree));
    }

    public function testExistingNativeRootIsNotWrappedAgain(): void
    {
        $root = ['id' => 0, 'data' => ['type' => 'root', 'properties' => []], 'children' => [$this->textNode(1)]];
        $tree = (new OxygenDocumentTree())->build(['root' => $root]);

        self::assertSame($root, $tree['root']);
        self::assertSame(2, $tree['_nextNodeId']);
    }

    public function testAddedDocumentRootDoesNotDuplicateAnExistingZeroId(): void
    {
        $element = $this->textNode(0);
        $tree = (new OxygenDocumentTree())->build($element);

        self::assertSame('root', $tree['root']['data']['type']);
        self::assertSame([$element], $tree['root']['children']);
        self::assertNotSame(0, $tree['root']['id']);
        self::assertGreaterThan($tree['root']['id'], $tree['_nextNodeId']);
    }

    public function testInvalidRootIdIsLeftAtItsOriginalValidationPath(): void
    {
        $element = $this->textNode(1);
        $element['id'] = 'invalid';
        $tree = (new OxygenDocumentTree())->build(['root' => $element]);

        self::assertSame($element, $tree['root']);
    }

    /** @return array<string, mixed> */
    private function textNode(int $id): array
    {
        return [
            'id' => $id,
            'data' => ['type' => ElementTypes::TEXT, 'properties' => ['content' => ['content' => ['text' => 'Visible']]]],
            'children' => [],
        ];
    }
}
