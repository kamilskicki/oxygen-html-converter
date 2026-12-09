<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\BrandLibraryRepository;
use OxyHtmlConverter\Services\GlobalStyleRepository;
use OxyHtmlConverter\Services\OxygenGlobalSettingsInferenceService;
use OxyHtmlConverter\Services\OxygenGlobalSettingsRepository;
use OxyHtmlConverter\Services\PageStyleRepository;
use PHPUnit\Framework\TestCase;

class GlobalSettingsStylesRegressionTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        $GLOBALS['__wp_options'] = [];
        $GLOBALS['__wp_post_meta'] = [];
    }

    public function testPaletteMergePreservesCaseSensitiveColorAndGradientNames(): void
    {
        $repository = new OxygenGlobalSettingsRepository();
        $current = ['settings' => ['colors' => ['palette' => [
            'colors' => [['label' => 'Brand', 'cssVariableName' => 'Brand_primary', 'value' => '#123456']],
            'gradients' => [['label' => 'Hero', 'cssVariableName' => 'Hero_Gradient', 'value' => [
                'value' => 'linear-gradient(#123456, #ffffff)',
                'svgValue' => '<symbol id="%%GRADIENTID%%"></symbol>',
            ]]],
        ]]]];
        $incoming = ['settings' => ['colors' => ['palette' => [
            'colors' => [
                ['label' => 'Changed', 'cssVariableName' => 'Brand_primary', 'value' => '#abcdef'],
                ['label' => 'Other', 'cssVariableName' => 'brand_primary', 'value' => '#ffffff'],
            ],
            'gradients' => $current['settings']['colors']['palette']['gradients'],
        ]]]];

        $merged = $repository->mergeGlobalSettings($current, $incoming, false)['settings'];
        $palette = $merged['settings']['colors']['palette'];
        $this->assertSame(['Brand_primary', 'brand_primary'], array_column($palette['colors'], 'cssVariableName'));
        $this->assertSame($current['settings']['colors']['palette']['colors'][0], $palette['colors'][0]);
        $this->assertSame($current['settings']['colors']['palette']['gradients'], $palette['gradients']);

        $updated = $repository->mergeGlobalSettings($current, $incoming, true)['settings'];
        $this->assertSame('#abcdef', $updated['settings']['colors']['palette']['colors'][0]['value']);

        $normalized = $repository->mergeGlobalSettings([], ['colors' => ['palette' => ['colors' => [
            ['label' => 'Prefix', 'cssVariableName' => '--Brand_secondary', 'value' => '#ffffff'],
            ['label' => 'Invalid', 'cssVariableName' => 'invalid;{}', 'value' => '#ffffff'],
        ]]]])['settings']['settings']['colors']['palette']['colors'];
        $this->assertSame('Brand_secondary', $normalized[0]['cssVariableName']);
        $this->assertDoesNotMatchRegularExpression('/[;{}]/', $normalized[1]['cssVariableName']);
    }

    public function testMalformedIncomingPaletteDoesNotCrashOrReplaceExistingPalette(): void
    {
        $current = ['settings' => ['colors' => ['palette' => ['colors' => [
            ['label' => 'Brand', 'cssVariableName' => 'brand', 'value' => '#123456'],
        ]]]]];
        $result = (new OxygenGlobalSettingsRepository())->mergeGlobalSettings(
            $current,
            ['settings' => ['colors' => ['palette' => 'invalid', 'brand' => '#abcdef']]],
            true
        );

        $this->assertSame($current['settings']['colors']['palette'], $result['settings']['settings']['colors']['palette']);
        $this->assertSame('#abcdef', $result['settings']['settings']['colors']['brand']);
        $this->assertSame(1, $result['paletteColors']);
    }

    public function testTypographyPresetIdsAreCaseSensitiveWhenMerging(): void
    {
        $current = ['settings' => ['typography' => ['global_typography' => ['typography_presets' => [[
            'preset' => ['id' => 'Body', 'label' => 'Existing'],
            'custom' => ['customTypography' => ['fontWeight' => '400']],
        ]]]]]];
        $incoming = ['settings' => ['typography' => ['global_typography' => ['typography_presets' => [[
            'preset' => ['id' => 'body', 'label' => 'Imported'],
            'custom' => ['customTypography' => ['fontWeight' => '700']],
        ]]]]]];
        $repository = new OxygenGlobalSettingsRepository();

        foreach ([false, true] as $overwrite) {
            $result = $repository->mergeGlobalSettings($current, $incoming, $overwrite);
            $presets = $result['settings']['settings']['typography']['global_typography']['typography_presets'];
            $this->assertSame(['Body', 'body'], array_column(array_column($presets, 'preset'), 'id'));
            $this->assertSame('400', $presets[0]['custom']['customTypography']['fontWeight']);
        }
    }

    public function testMalformedStoredPaletteCountDoesNotPreventUnrelatedMerge(): void
    {
        $current = ['settings' => ['colors' => ['palette' => ['colors' => 'invalid']]]];
        $result = (new OxygenGlobalSettingsRepository())->mergeGlobalSettings(
            $current,
            ['settings' => ['typography' => ['body_font' => 'Inter']]],
            false
        );

        $this->assertSame(0, $result['paletteColors']);
        $this->assertSame('Inter', $result['settings']['settings']['typography']['body_font']);
    }

    public function testBrandLibraryMergesNativeListsByIdentityInsteadOfArrayPosition(): void
    {
        $repository = new BrandLibraryRepository();
        foreach (['first', 'second', 'first'] as $name) {
            $repository->saveFromPayload(['oxygenGlobalSettings' => ['settings' => [
                'colors' => ['palette' => ['colors' => [[
                    'label' => $name, 'cssVariableName' => $name, 'value' => '#123456',
                ]]]],
                'typography' => ['global_typography' => ['typography_presets' => [[
                    'preset' => ['id' => $name, 'label' => $name],
                    'custom' => ['customTypography' => ['fontWeight' => '700']],
                ]]]],
                'code' => ['stylesheets' => [['name' => $name, 'code' => '.' . $name . ' { color: red; }']]],
            ]]]);
        }

        $settings = $repository->getLibrary()['globalSettings']['settings'];
        $this->assertSame(['first', 'second'], array_column($settings['colors']['palette']['colors'], 'cssVariableName'));
        $this->assertSame(['first', 'second'], array_column($settings['code']['stylesheets'], 'name'));
        $this->assertSame(['first', 'second'], array_column(array_column($settings['typography']['global_typography']['typography_presets'], 'preset'), 'id'));
    }

    public function testFunctionalColorsRetainRequiredWhitespace(): void
    {
        $values = ['rgb(10 20 30 / 50%)', 'hsl(120 50% 25%)', 'rgba(10, 20, 30, 0.5)'];
        $tokens = [];
        foreach ($values as $index => $value) {
            $tokens[] = ['suggestedName' => 'color-' . $index, 'value' => $value];
        }
        $result = (new OxygenGlobalSettingsInferenceService())->infer(['colors' => $tokens]);

        $this->assertSame($values, array_column($result['settings']['colors']['palette']['colors'], 'value'));
    }

    public function testFontSizeFunctionIsStoredAsACompleteMeasurement(): void
    {
        $result = (new OxygenGlobalSettingsInferenceService())->infer([], 'body { font-size: clamp(16px, 2vw + 1rem, 32px); }');

        $this->assertSame([
            'number' => null, 'unit' => 'custom', 'style' => 'clamp(16px, 2vw + 1rem, 32px)',
        ], $result['settings']['typography']['base_size']);
    }

    public function testGradientSpritesHaveUniquePaintServerIdsAfterOxygenSubstitution(): void
    {
        $result = (new OxygenGlobalSettingsInferenceService())->infer(['colors' => [
            ['suggestedName' => 'linear', 'value' => 'linear-gradient(#123456, #ffffff)'],
            ['suggestedName' => 'radial', 'value' => 'radial-gradient(#abcdef, #000000)'],
        ]]);
        $ids = [];
        foreach ($result['settings']['colors']['palette']['gradients'] as $gradient) {
            // Match the substitution performed by Oxygen global-styles/colors/base.php.
            $symbol = str_replace('%%GRADIENTID%%', $gradient['cssVariableName'], $gradient['value']['svgValue']);
            $document = new \DOMDocument();
            $this->assertTrue($document->loadXML($symbol));
            foreach ($document->getElementsByTagName('*') as $element) {
                if ($element->hasAttribute('id')) {
                    $ids[] = $element->getAttribute('id');
                }
            }
            $rect = $document->getElementsByTagName('rect')->item(0);
            $paint = $document->getElementsByTagName('linearGradient')->item(0)
                ?? $document->getElementsByTagName('radialGradient')->item(0);
            $this->assertSame('url(#' . $paint->getAttribute('id') . ')', $rect->getAttribute('fill'));
        }
        $this->assertSame($ids, array_values(array_unique($ids)));
    }

    public function testMediaRulesAreNotPromotedToUnconditionalGlobalSettings(): void
    {
        $css = '@media (max-width: 767px) { body { font-size: 12px; font-family: Mobile; } }'
            . 'body { font-size: 18px; font-family: Desktop; }'
            . ':root { --Theme: red; } @media (prefers-color-scheme: dark) { :root { --Theme: blue; } }';
        $result = (new OxygenGlobalSettingsInferenceService())->infer([], $css);

        $this->assertSame('Desktop', $result['settings']['typography']['body_font']);
        $this->assertSame('18px', $result['settings']['typography']['base_size']['style']);
        $this->assertSame(':root { --Theme: red; }', $result['settings']['code']['stylesheets'][0]['code']);
    }

    public function testGlobalCssPreservesSourceOrderWhenCascadeOrderTies(): void
    {
        update_option(GlobalStyleRepository::OPTION_NAME, wp_json_encode(['styles' => [
            ['id' => 'z', 'cascadeOrder' => 100, 'css' => '.hero { color: red; }'],
            ['id' => 'a', 'cascadeOrder' => 100, 'css' => '.hero { color: blue; }'],
        ]]));

        $this->assertSame('.hero { color: red; }' . "\n\n" . '.hero { color: blue; }', (new GlobalStyleRepository())->getCombinedCss());
    }

    public function testMalformedRoutedCssIsNotStringifiedIntoStyles(): void
    {
        $global = (new GlobalStyleRepository())->saveFromPayload(['styleRouting' => ['globalCss' => ['invalid']]]);
        $page = (new PageStyleRepository())->saveForPost(123, [
            'styleRouting' => ['pageCss' => ['invalid'], 'pageScopedCss' => ['invalid']],
        ]);

        $this->assertFalse($global['saved']);
        $this->assertFalse($page['saved']);
        $this->assertSame('', (new GlobalStyleRepository())->getCombinedCss());
        $this->assertSame('', (new PageStyleRepository())->getCssForPost(123));
    }
}
