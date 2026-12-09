<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use DOMDocument;
use OxyHtmlConverter\Services\DocumentCssExtractor;
use OxyHtmlConverter\Services\HeuristicsService;
use OxyHtmlConverter\Services\TailwindCssFallbackGenerator;
use OxyHtmlConverter\Services\TailwindDetector;
use OxyHtmlConverter\Services\TailwindPropertyMapper;
use PHPUnit\Framework\TestCase;

final class DocumentCssExtractorBughuntRegressionTest extends TestCase
{
    private function extract(string $html): string
    {
        $document = new DOMDocument();
        $document->loadHTML($html);

        return (new DocumentCssExtractor(new HeuristicsService(), new TailwindDetector(), new TailwindPropertyMapper(), new TailwindCssFallbackGenerator()))->extract($document);
    }

    public function testCssIdentifiersAndLiteralsAreNotRewritten(): void
    {
        $source = '.fontFamily { font-family: "fontFamily"; background-image: url("/fontFamily.png"); --label: "fontFamily"; }';

        self::assertStringContainsString($source, $this->extract('<style>' . $source . '</style>'));
    }
}
