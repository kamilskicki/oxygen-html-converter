<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\TailwindCssFallbackGenerator;
use PHPUnit\Framework\TestCase;

class TailwindCssFallbackGeneratorBughuntTest extends TestCase
{
    public function testEscapesLeadingDigitInResponsiveSelector(): void
    {
        $css = (new TailwindCssFallbackGenerator())->generate(['2xl:w-1/2']);
        self::assertStringContainsString('@media (min-width: 1536px)', $css);
        self::assertStringContainsString('.\\32 xl\\:w-1\\/2 { width: 50% !important; }', $css);
    }

    public function testKeepsAllStackedVariantConditions(): void
    {
        $css = (new TailwindCssFallbackGenerator())->generate([
            'md:dark:hover:text-white', 'group-hover:focus:opacity-50', 'hover:focus:text-black',
        ]);
        self::assertStringContainsString('.dark .md\\:dark\\:hover\\:text-white:hover {', $css);
        self::assertStringContainsString('.group:hover .group-hover\\:focus\\:opacity-50:focus {', $css);
        self::assertStringContainsString('.hover\\:focus\\:text-black:hover:focus {', $css);
    }

    public function testMapsDefaultSpacingAndNegativeMargins(): void
    {
        $css = (new TailwindCssFallbackGenerator())->generate(['p-0.5', 'gap-7', 'w-96', 'mt-px', '-mt-2.5']);
        self::assertStringContainsString('.p-0\\.5 { padding: 0.125rem !important; }', $css);
        self::assertStringContainsString('.gap-7 { gap: 1.75rem !important; }', $css);
        self::assertStringContainsString('.w-96 { width: 24rem !important; }', $css);
        self::assertStringContainsString('.mt-px { margin-top: 1px !important; }', $css);
        self::assertStringContainsString('.-mt-2\\.5 { margin-top: -0.625rem !important; }', $css);
    }

    public function testNegatesArbitraryExpressionsAndNegativeNumbers(): void
    {
        $css = (new TailwindCssFallbackGenerator())->generate(['-top-[calc(100%_-_2rem)]', '-left-[-2rem]', '-translate-x-[var(--offset)]']);
        self::assertStringContainsString('top: calc(calc(100% - 2rem) * -1) !important;', $css);
        self::assertStringContainsString('left: 2rem !important;', $css);
        self::assertStringContainsString('--tw-translate-x: calc(var(--offset) * -1) !important;', $css);
        self::assertStringNotContainsString(': -calc(', $css);
        self::assertStringNotContainsString(': -var(', $css);
    }

    public function testPreservesEscapedUnderscoreInArbitraryValue(): void
    {
        $css = (new TailwindCssFallbackGenerator())->generate(['w-[var(--column\\_width)]']);
        self::assertStringContainsString('width: var(--column_width) !important;', $css);
    }

    public function testUsesBackgroundPaletteForBackgroundOnlyTokens(): void
    {
        $css = (new TailwindCssFallbackGenerator())->generate(['bg-paper-soft', 'bg-stone-50', 'bg-surface-variant']);
        self::assertStringContainsString('background-color: #E8DED0 !important;', $css);
        self::assertStringContainsString('background-color: #fafaf9 !important;', $css);
        self::assertStringContainsString('background-color: #ece0db !important;', $css);
    }
}
