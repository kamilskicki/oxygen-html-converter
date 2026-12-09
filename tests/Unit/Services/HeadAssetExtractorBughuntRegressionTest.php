<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use DOMDocument;
use OxyHtmlConverter\Services\HeadAssetExtractor;
use PHPUnit\Framework\TestCase;

final class HeadAssetExtractorBughuntRegressionTest extends TestCase
{
    public function testStylesheetMediaAndRelTokensSurviveExtraction(): void
    {
        $document = new DOMDocument();
        $document->loadHTML('<html><head><link rel="stylesheet" href="/theme.css" media="screen"><link rel="stylesheet" href="/theme.css" media="print"><link rel="stylesheet" href="/theme.css" media="print"><link rel="alternate stylesheet" href="/alternate.css" title="Alternate"></head><body></body></html>');

        $elements = (new HeadAssetExtractor(fn (): int => 1))->extractLinks($document);

        self::assertCount(3, $elements);
        self::assertStringContainsString('media="print"', $elements[1]['data']['properties']['content']['content']['html_code']);
        self::assertStringContainsString('alternate stylesheet', $elements[2]['data']['properties']['content']['content']['html_code']);
    }

    public function testScriptsWithDifferentExecutionAttributesAreNotDeduplicated(): void
    {
        $document = new DOMDocument();
        $document->loadHTML('<html><head><script src="/app.js" type="module"></script><script src="/app.js" nomodule></script><script src="/app.js" nomodule></script></head><body></body></html>');

        $elements = (new HeadAssetExtractor(fn (): int => 1))->extractScripts($document);

        self::assertCount(2, $elements);
        self::assertStringContainsString('nomodule', $elements[1]['data']['properties']['content']['content']['html_code']);
    }

    public function testProtocolRelativeTemporaryAssetsAreDetected(): void
    {
        self::assertTrue(HeadAssetExtractor::isTemporaryExternalUrl('//cdn.example.test/hero.png?Expires=60'));
        self::assertFalse(HeadAssetExtractor::isTemporaryExternalUrl('/uploads/temporary.png'));
    }
}
