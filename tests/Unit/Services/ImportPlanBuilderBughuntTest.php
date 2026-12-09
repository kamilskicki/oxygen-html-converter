<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\ElementTypes;
use OxyHtmlConverter\Services\ImportPlanBuilder;
use PHPUnit\Framework\TestCase;

final class ImportPlanBuilderBughuntTest extends TestCase
{
    public function testSerializedComponentTreesCannotBypassStrictNativeFormDetection(): void
    {
        $tree = ['root' => [
            'id' => 0,
            'data' => ['type' => 'root', 'properties' => []],
            'children' => [[
                'id' => 1,
                'data' => [
                    'type' => ElementTypes::CONTAINER,
                    'properties' => ['settings' => ['advanced' => ['tag' => 'form']]],
                ],
                'children' => [],
            ]],
        ], '_nextNodeId' => 2];
        $envelope = ['tree_json_string' => json_encode($tree, JSON_THROW_ON_ERROR)];
        foreach ([
            ['documentTree' => $tree],
            ['_oxygen_data' => $envelope],
            ['blockSpec' => ['_oxygen_data' => $envelope]],
        ] as $treeFields) {
            $candidate = array_merge([
                'suggestedName' => 'Signup',
                'occurrences' => 3,
                'editablePropertyCount' => 1,
            ], $treeFields);
            $plan = (new ImportPlanBuilder())->build([], ['componentCandidates' => [$candidate]], ['strictNative' => true]);

            self::assertFalse($plan['canImport'], 'All supported component tree envelopes must be inspected.');
            self::assertSame('skipped', $plan['components'][0]['status']);
            self::assertContains('forms', array_column($plan['advancedComponentScope']['detected'], 'key'));
        }
    }
}
