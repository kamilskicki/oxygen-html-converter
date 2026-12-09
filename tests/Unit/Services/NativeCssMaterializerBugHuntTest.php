<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use DOMDocument;
use OxyHtmlConverter\ElementTypes;
use OxyHtmlConverter\Services\CssParser;
use OxyHtmlConverter\Services\EnvironmentService;
use OxyHtmlConverter\Services\NativeCssMaterializer;
use OxyHtmlConverter\Services\OxygenSelectorImporter;
use OxyHtmlConverter\Services\SelectorMatcher;
use OxyHtmlConverter\StyleExtractor;
use PHPUnit\Framework\TestCase;

class NativeCssMaterializerBugHuntTest extends TestCase
{
    public function testBorderShorthandAcceptsColorBeforeWidth(): void
    {
        $element = $this->materialize('.card { border: #123456 solid 2px; }');
        $border = $element['data']['properties']['design']['borders']['borders']['top'];

        self::assertSame('2px', $border['width']['style'] ?? null);
        self::assertSame('solid', $border['style'] ?? null);
        self::assertSame('#123456FF', $border['color'] ?? null);
    }

    public function testBorderShorthandPreservesFunctionalColorWithSpaces(): void
    {
        $element = $this->materialize('.card { border: 2px solid rgba(255, 0, 0, .5); }');
        $border = $element['data']['properties']['design']['borders']['borders']['top'];

        self::assertSame('2px', $border['width']['style']);
        self::assertSame('rgba(255,0,0,.5)', $border['color'] ?? null);
    }

    public function testImportantBorderShorthandWinsAgainstLaterSideLonghand(): void
    {
        $element = $this->materialize('.card { border: 2px solid #123456 !important; } .card { border-top-width: 0; }');
        $border = $element['data']['properties']['design']['borders']['borders']['top'];

        self::assertSame('2px', $border['width']['style']);
    }

    public function testAttributeValueDoesNotAddIdSpecificity(): void
    {
        $element = $this->materialize('#target { opacity: 0; } [data-label="#fake#id"].card { opacity: 1; }');

        self::assertSame(0, $element['data']['properties']['design']['effects']['opacity']);
    }

    public function testRepeatedSelectorRetainsUnsupportedDeclarations(): void
    {
        $css = '.card { color: #123456; } .card { clip-path: circle(50%); }';
        $materializer = $this->createMaterializer();
        $this->materialize($css, $materializer);

        self::assertStringContainsString('clip-path: circle(50%)', $materializer->cleanupConsumedCssRules($css));
        self::assertStringNotContainsString('color:', $materializer->cleanupConsumedCssRules($css));
    }

    public function testPartialConsumptionRetainsUnsupportedValueOfSameProperty(): void
    {
        $css = '.card { width: 20px; clip-path: circle(50%); } .card { width: fit-content; }';
        $materializer = $this->createMaterializer();
        $this->materialize($css, $materializer);

        self::assertStringContainsString('width: fit-content', $materializer->cleanupConsumedCssRules($css));
        self::assertStringNotContainsString('20px', $materializer->cleanupConsumedCssRules($css));
    }

    public function testNestedMediaIsNotConsumedAsIndependentInnerMedia(): void
    {
        $css = '@media (max-width: 767px) { .card { color: #123456; } }'
            . '@media print { @media (max-width: 767px) { .card { color: #abcdef; } } }';
        $materializer = $this->createMaterializer();
        $materializer->markImportableSelectorCssRulesConsumed((new CssParser())->parse($css), ['card']);

        $remaining = $materializer->cleanupConsumedCssRules($css);
        self::assertStringContainsString('@media print', $remaining);
        self::assertStringContainsString('#abcdef', $remaining);
        self::assertStringNotContainsString('#123456', $remaining);
    }

    public function testZeroSpacingRetainsOxygenMeasurementShape(): void
    {
        $element = $this->materialize('.card { padding: 0; font-weight: 700; }');
        $design = $element['data']['properties']['design'];

        self::assertSame(['number' => 0, 'unit' => 'px', 'style' => '0px'], $design['spacing']['spacing']['padding']['top']);
        self::assertSame(700, $design['typography']['font_weight']);
    }

    private function createMaterializer(): NativeCssMaterializer
    {
        $environment = $this->createMock(EnvironmentService::class);
        $environment->method('shouldUseWindPressMode')->willReturn(false);

        return new NativeCssMaterializer(new StyleExtractor(), new CssParser(), new SelectorMatcher(), new OxygenSelectorImporter(), $environment);
    }

    private function materialize(string $css, ?NativeCssMaterializer $materializer = null): array
    {
        $document = new DOMDocument();
        $document->loadHTML('<div id="target" class="card" data-label="#fake#id">Card</div>');
        $node = $document->getElementsByTagName('div')->item(0);
        $element = [
            'id' => 1,
            'data' => [
                'type' => ElementTypes::CONTAINER,
                'properties' => ['settings' => ['advanced' => ['id' => 'target', 'classes' => ['card'], 'tag' => 'div']]],
            ],
            'children' => [],
        ];
        ($materializer ?? $this->createMaterializer())->applyCssRules($element, (new CssParser())->parse($css), $node);

        return $element;
    }
}
