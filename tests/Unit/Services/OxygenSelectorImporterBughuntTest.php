<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\OxygenSelectorImporter;
use PHPUnit\Framework\TestCase;

final class OxygenSelectorImporterBughuntTest extends TestCase
{
    public function testPseudoSelectorsPreserveCompoundAndDescendantRelationships(): void
    {
        $importer = new OxygenSelectorImporter();
        $selectors = [
            '.card:hover.active' => '&:hover.active',
            '.card:hover:focus' => '&:hover:focus',
            '.card:hover::before' => '&:hover::before',
            '.card:hover .label' => '&:hover .label',
            '.card:hover > .label' => '&:hover > .label',
        ];
        $rules = [];
        foreach ($selectors as $selector => $expected) {
            $rules[] = ['selector' => $selector, 'declarations' => ['color' => 'red']];
        }
        $importer->setCssRules($rules);
        $element = [];
        $importer->syncElementClasses(['card'], $element);

        $children = $importer->buildPayload()['selectors'][0]['children'];
        self::assertSame(array_values($selectors), array_column($children, 'name'));
        self::assertCount(count($selectors), array_unique(array_column($children, 'id')));
    }

    public function testAliasedClassConditionsKeepTheirSelectorUuid(): void
    {
        $importer = new OxygenSelectorImporter();
        $importer->setClassAliases(['source-card' => 'semantic-card']);
        $condition = ['ruleGroups' => [], 'builderPreview' => false];
        $element = ['data' => ['properties' => ['meta' => [
            'classes_conditions' => ['.source-card' => $condition],
        ]]]];

        // ClassStrategyService may have already replaced the source class.
        $importer->syncElementClasses(['semantic-card'], $element);
        $id = $importer->buildPayload()['selectors'][0]['id'];
        self::assertSame([$id => $condition], $element['data']['properties']['meta']['classes_conditions'] ?? []);
        $importer->syncElementClasses(['source-card', 'semantic-card'], $element);
        self::assertSame([$id], $element['data']['properties']['meta']['classes']);
        self::assertSame([$id => $condition], $element['data']['properties']['meta']['classes_conditions']);
    }

    public function testCustomPropertyNamesRemainCaseSensitive(): void
    {
        $importer = new OxygenSelectorImporter();
        $importer->setCssRules([[
            'selector' => '.card',
            'declarations' => ['--Brand' => 'red', '--brand' => 'blue', 'COLOR' => 'var(--Brand)'],
        ]]);
        $element = [];
        $importer->syncElementClasses(['card'], $element);

        $base = $importer->buildPayload()['selectors'][0]['properties']['breakpoint_base'];
        self::assertStringContainsString('--Brand: red;', $base['custom_css']['custom_css']);
        self::assertStringContainsString('--brand: blue;', $base['custom_css']['custom_css']);
        self::assertSame('var(--Brand)', $base['typography']['color']);
    }
}
