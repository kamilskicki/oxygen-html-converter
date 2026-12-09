<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\OxygenTokenBindingService;
use OxyHtmlConverter\Tests\TestCase;

class OxygenTokenBindingServiceRegressionTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_options'] = [];
    }

    public function testFontFallbackDoesNotReplaceAnEntireVariableExpression(): void
    {
        $binder = new OxygenTokenBindingService();
        $references = $binder->buildReferences($this->payload('fonts', 'Inter'));
        $value = 'var(--BrandFont, var(--FallbackFont, Inter))';

        $bound = $binder->bindControlValue(['typography', 'font_family'], $value, 'font-family', $references, 'element');

        $this->assertSame($value, $bound['value']);
        $this->assertNull($bound['reference']);
    }

    public function testImageFallbackDoesNotReplaceAnEntireVariableExpression(): void
    {
        $binder = new OxygenTokenBindingService();
        $references = $binder->buildReferences($this->payload('images', 'https://example.test/Hero.png'));
        $value = 'var(--Hero, url("https://example.test/Hero.png"))';

        $bound = $binder->bindControlValue([], $value, 'background-image', $references, 'element');

        $this->assertSame($value, $bound['value']);
        $this->assertNull($bound['reference']);
    }

    public function testCaseDistinctImagePathsDoNotBindToTheSameVariable(): void
    {
        $binder = new OxygenTokenBindingService();
        $payload = $this->payload('images', 'https://example.test/Hero.png');
        $value = 'https://example.test/hero.png';
        $bound = $binder->bindControlValue([], $value, 'background-image', $binder->buildReferences($payload), 'element');
        $this->assertSame($value, $bound['value']);
        $this->assertNull($bound['reference']);

        $css = '.hero { background-image: url("https://example.test/hero.png"); }';
        $result = $binder->applyToConversionResult(['extractedCss' => $css], $payload);
        $this->assertSame($css, $result['extractedCss']);
        $this->assertSame(0, $result['tokenUsage']['bindingRequired']);
    }

    public function testMatchingImageFallbackBindsWithoutLosingOuterVariableOrFunctionCase(): void
    {
        $binder = new OxygenTokenBindingService();
        $css = '.hero { background-image: var(--Hero, URL("https://example.test/Hero.png")); }';
        $result = $binder->applyToConversionResult(['extractedCss' => $css], $this->payload('images', 'https://example.test/Hero.png'));

        $this->assertSame('.hero { background-image: var(--Hero, var(--ohc-brand)); }', $result['extractedCss']);
    }

    public function testMeasurementVariableNamesAreMatchedCaseSensitively(): void
    {
        $binder = new OxygenTokenBindingService();
        $payload = $this->payload('spacing', 'var(--Space, var(--Fallback, 2rem))');
        $value = 'var(--space, var(--Fallback, 2rem))';
        $bound = $binder->bindControlValue([], $value, 'padding', $binder->buildReferences($payload), 'element');
        $this->assertSame($value, $bound['value']);
        $this->assertNull($bound['reference']);

        $css = '.card { padding: ' . $value . '; }';
        $result = $binder->applyToConversionResult(['extractedCss' => $css], $payload);
        $this->assertSame($css, $result['extractedCss']);
    }

    public function testNonElementNodesDoNotAcquireSyntheticProperties(): void
    {
        $node = ['id' => 0, 'children' => []];
        $result = (new OxygenTokenBindingService())->applyToConversionResult(['element' => $node], $this->payload('colors', '#123456'));

        $this->assertSame($node, $result['element']);
    }

    public function testMalformedParentDataStillAllowsBindingValidChildren(): void
    {
        $node = ['id' => 0, 'data' => 'invalid', 'children' => [[
            'id' => 1, 'data' => ['properties' => ['design' => ['typography' => ['color' => '#123456']]]],
        ]]];
        $result = (new OxygenTokenBindingService())->applyToConversionResult(['element' => $node], $this->payload('colors', '#123456'));

        $this->assertSame('invalid', $result['element']['data']);
        $this->assertSame('var(--ohc-brand)', $result['element']['children'][0]['data']['properties']['design']['typography']['color']);
    }

    public function testMalformedChildrenAreIgnoredByOccurrenceScan(): void
    {
        $node = ['id' => 1, 'children' => false];
        $result = (new OxygenTokenBindingService())->applyToConversionResult(['element' => $node], $this->payload('colors', '#123456'));

        $this->assertSame($node, $result['element']);
        $this->assertSame(1, $result['tokenUsage']['sourceOnlyCount']);
    }

    private function payload(string $group, string $value): array
    {
        return ['designDocument' => ['tokens' => [$group => [['suggestedName' => 'brand', 'value' => $value]]]]];
    }
}
