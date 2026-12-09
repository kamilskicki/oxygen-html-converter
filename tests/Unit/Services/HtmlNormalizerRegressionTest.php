<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use DOMElement;
use OxyHtmlConverter\HtmlParser;
use OxyHtmlConverter\Services\CssParser;
use OxyHtmlConverter\Services\DocumentCssExtractor;
use OxyHtmlConverter\Services\HeuristicsService;
use OxyHtmlConverter\Services\HtmlNormalizer;
use OxyHtmlConverter\Services\TailwindCssFallbackGenerator;
use OxyHtmlConverter\Services\TailwindDetector;
use OxyHtmlConverter\Services\TailwindPropertyMapper;
use PHPUnit\Framework\TestCase;

final class HtmlNormalizerRegressionTest extends TestCase
{
    public function testStyledGeneratedWrapperIsRetainedAfterRemovingAnUnstyledOuterWrapper(): void
    {
        $normalizer = new HtmlNormalizer(
            new HtmlParser(),
            new DocumentCssExtractor(
                new HeuristicsService(),
                new TailwindDetector(),
                new TailwindPropertyMapper(),
                new TailwindCssFallbackGenerator()
            ),
            new CssParser()
        );
        $normalized = $normalizer->normalize(
            '<div class="ai-page"><div id="root" style="background:red;padding:24px"><p>Copy</p></div></div>'
        );

        $wrapper = $normalized->document()->getElementById('root');
        self::assertInstanceOf(DOMElement::class, $wrapper);
        self::assertSame('background:red;padding:24px', $wrapper->getAttribute('style'));
        self::assertSame([$wrapper], $normalized->bodyNodes());
        self::assertSame('Copy', $wrapper->textContent);
        self::assertCount(1, array_filter(
            $normalized->decisions(),
            static fn (array $decision): bool => ($decision['type'] ?? '') === 'duplicate_root_wrapper'
        ));
    }
}
