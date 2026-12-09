<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit;

use DOMDocument;
use OxyHtmlConverter\StyleExtractor;
use PHPUnit\Framework\TestCase;

final class StyleExtractorBughuntRegressionTest extends TestCase
{
    public function testZeroClassAndHtmlWhitespaceArePreserved(): void
    {
        $document = new DOMDocument();
        $node = $document->createElement('div');
        $extractor = new StyleExtractor();
        $node->setAttribute('class', '0');

        self::assertSame(['0'], $extractor->getOriginalClasses($extractor->extract($node)));

        $node->setAttribute('class', "card\t0\nactive");
        self::assertSame(['card', '0', 'active'], $extractor->getOriginalClasses($extractor->extract($node)));
    }
}
