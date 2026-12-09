<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use DOMDocument;
use OxyHtmlConverter\Services\SelectorMatcher;
use PHPUnit\Framework\TestCase;

final class SelectorMatcherBughuntRegressionTest extends TestCase
{
    public function testTypeSelectorMatchesSourceTagWithCanonicalOxygenProperties(): void
    {
        $document = new DOMDocument();
        $node = $document->createElement('section');
        $document->appendChild($node);
        $element = ['data' => [
            'type' => 'OxygenElements\\Container',
            'properties' => ['settings' => ['advanced' => ['tag' => 'section']]],
        ]];
        $matcher = new SelectorMatcher();

        self::assertTrue($matcher->matchesElement('section', [], null, $node, $element));
        self::assertFalse($matcher->matchesElement('div', [], null, $node, $element));
        self::assertTrue($matcher->matchesElement('SECTION', [], null, $node, []));
    }
}
