<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\OxygenValueNormalizer;
use PHPUnit\Framework\TestCase;

class OxygenValueNormalizerBughuntTest extends TestCase
{
    public function testExpandsShortHexWithAlpha(): void
    {
        self::assertSame('#FF008888', (new OxygenValueNormalizer())->normalizeColor('#f088'));
    }

    public function testNormalizesPercentageOpacityWithoutTreatingOnePercentAsOneHundred(): void
    {
        $normalizer = new OxygenValueNormalizer();
        foreach (['0%' => 0, '1%' => 1, '50%' => 50, '100%' => 100, '0' => 0, '0.5' => 50, '1' => 100] as $value => $expected) {
            self::assertSame($expected, $normalizer->normalizeOpacity((string) $value));
        }
        self::assertNull($normalizer->normalizeOpacity('101%'));
    }

    public function testRejectsNonScalarPathValuesWithoutWarningsOrErrors(): void
    {
        $normalizer = new OxygenValueNormalizer();
        foreach ([[], new \stdClass()] as $value) {
            foreach ([['size', 'width'], ['typography', 'line_height'], ['typography', 'color'], ['effects', 'opacity']] as $path) {
                self::assertNull($normalizer->normalizeForPath($path, $value));
            }
        }
    }

    public function testRejectsNonFiniteMeasurementsAndRawNumbers(): void
    {
        $normalizer = new OxygenValueNormalizer();
        self::assertNull($normalizer->normalizeMeasurement(str_repeat('9', 400) . 'px'));
        self::assertNull($normalizer->normalizeForPath(['typography', 'line_height'], str_repeat('9', 400)));
        self::assertNull($normalizer->normalizeForPath(['typography', 'font_family'], INF));
        self::assertNull($normalizer->normalizeForPath(['typography', 'font_family'], NAN));
    }
}
