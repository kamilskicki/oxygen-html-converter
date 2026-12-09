<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\TailwindPropertyMapper;
use PHPUnit\Framework\TestCase;

class TailwindPropertyMapperBughuntTest extends TestCase
{
    public function testMapsDefaultSpacingAndNegativeMargins(): void
    {
        $mapper = new TailwindPropertyMapper();
        self::assertSame('0.125rem', $mapper->mapClass('p-0.5')['spacing']['spacing']['padding']['top']['style'] ?? null);
        self::assertSame('1.75rem', $mapper->mapClass('gap-7')['layout']['gap']['row']['style'] ?? null);
        self::assertSame('24rem', $mapper->mapClass('w-96')['size']['width']['style'] ?? null);
        self::assertSame('1px', $mapper->mapClass('mt-px')['spacing']['spacing']['margin']['top']['style'] ?? null);
        self::assertSame('-0.625rem', $mapper->mapClass('-mt-2.5')['spacing']['spacing']['margin']['top']['style'] ?? null);
        self::assertSame([], $mapper->mapClass('-p-4'));
        self::assertSame([], $mapper->mapClass('-m-auto'));
    }

    public function testNegatesArbitraryExpressionsAndNegativeNumbers(): void
    {
        $mapper = new TailwindPropertyMapper();
        self::assertSame('calc(calc(100% - 2rem) * -1)', $mapper->mapClass('-top-[calc(100%_-_2rem)]')['position']['top']['style'] ?? null);
        self::assertSame('2rem', $mapper->mapClass('-left-[-2rem]')['position']['left']['style'] ?? null);
        self::assertSame('calc(var(--gap) * -1)', $mapper->mapClass('-mx-[var(--gap)]')['spacing']['spacing']['margin']['left']['style'] ?? null);
    }

    public function testPreservesEscapedUnderscoreInArbitraryValue(): void
    {
        $properties = (new TailwindPropertyMapper())->mapClass('w-[var(--column\\_width)]');
        self::assertSame('var(--column_width)', $properties['size']['width']['style'] ?? null);
    }
}
