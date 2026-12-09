<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\TailwindDetector;
use PHPUnit\Framework\TestCase;

class TailwindDetectorBughuntTest extends TestCase
{
    public function testDoesNotMistakeWordsStartingWithUtilityNamesForTailwind(): void
    {
        $detector = new TailwindDetector();
        foreach (['tableau', 'borderline', 'roundedness', 'ringtone', 'outlineable', 'blurred', 'invertible', 'transformer', 'clearfix', 'growth', 'shrinkwrap', 'uppercase-label'] as $class) {
            self::assertFalse($detector->isTailwindClass($class), $class);
        }
        foreach (['table', 'border', 'rounded', 'ring', 'outline', 'blur', 'invert', 'transform', 'grow', 'shrink', 'uppercase', 'table-fixed', 'border-2'] as $class) {
            self::assertTrue($detector->isTailwindClass($class), $class);
        }
    }
}
