<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use InvalidArgumentException;
use OxyHtmlConverter\Import\DialectPayload;
use PHPUnit\Framework\TestCase;

final class DialectPayloadTest extends TestCase
{
    public function testFromArrayValidatesAndBuildsImmutablePayload(): void
    {
        $payload = DialectPayload::fromArray([
            'html' => '<div class="ohc-root"><p>Hello</p></div>',
            'css' => '.ohc-root { display: flex; }',
            'leftoverCss' => '@import url("https://fonts.googleapis.com/css2?family=Inter");',
            'report' => ['classes' => 1],
        ]);

        $this->assertSame('<div class="ohc-root"><p>Hello</p></div>', $payload->html);
        $this->assertSame('.ohc-root { display: flex; }', $payload->css);
        $this->assertSame('@import url("https://fonts.googleapis.com/css2?family=Inter");', $payload->leftoverCss);
        $this->assertSame(['classes' => 1], $payload->report);
        $this->assertSame([
            'html' => $payload->html,
            'css' => $payload->css,
            'leftoverCss' => $payload->leftoverCss,
            'report' => $payload->report,
        ], $payload->toArray());
    }

    public function testFromArrayDefaultsOptionalFields(): void
    {
        $payload = DialectPayload::fromArray(['html' => '<p>Minimal</p>']);

        $this->assertSame('<p>Minimal</p>', $payload->html);
        $this->assertSame('', $payload->css);
        $this->assertSame('', $payload->leftoverCss);
        $this->assertSame([], $payload->report);
    }

    public function testFromArrayRejectsMissingOrNonStringHtml(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('"html" must be a string');

        DialectPayload::fromArray(['html' => ['not', 'a', 'string']]);
    }

    public function testFromArrayRejectsNonStringCss(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('"css" must be a string');

        DialectPayload::fromArray(['html' => '<div></div>', 'css' => 42]);
    }

    public function testFromArrayRejectsNonStringLeftoverCss(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('"leftoverCss" must be a string');

        DialectPayload::fromArray(['html' => '<div></div>', 'leftoverCss' => false]);
    }

    public function testFromArrayRejectsNonArrayReport(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('"report" must be an array');

        DialectPayload::fromArray(['html' => '<div></div>', 'report' => 'bad']);
    }

    public function testFromArrayEnforcesDefaultHtmlSizeLimit(): void
    {
        $oversized = str_repeat('a', DialectPayload::DEFAULT_MAX_HTML_BYTES + 1);

        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Import HTML payload');

        DialectPayload::fromArray(['html' => $oversized]);
    }

    public function testFromArrayEnforcesConfigurableLimits(): void
    {
        $payload = DialectPayload::fromArray(
            ['html' => '12345', 'css' => '1234', 'leftoverCss' => '123'],
            ['maxHtmlBytes' => 5, 'maxCssBytes' => 4, 'maxLeftoverCssBytes' => 3]
        );
        $this->assertSame('12345', $payload->html);

        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Import CSS payload');

        DialectPayload::fromArray(
            ['html' => '12345', 'css' => '12345'],
            ['maxHtmlBytes' => 5, 'maxCssBytes' => 4]
        );
    }

    public function testFromArrayEnforcesLeftoverCssLimit(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Import leftover CSS payload');

        DialectPayload::fromArray(
            ['html' => '<div></div>', 'leftoverCss' => str_repeat('x', 11)],
            ['maxLeftoverCssBytes' => 10]
        );
    }

    public function testFromArrayRejectsNonPositiveLimit(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('must be a positive integer');

        DialectPayload::fromArray(['html' => '<div></div>'], ['maxHtmlBytes' => 0]);
    }
}
