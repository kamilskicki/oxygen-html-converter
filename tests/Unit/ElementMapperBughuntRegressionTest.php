<?php

namespace OxyHtmlConverter\Tests\Unit;

use DOMElement;
use OxyHtmlConverter\ElementMapper;
use OxyHtmlConverter\HtmlParser;
use PHPUnit\Framework\TestCase;

class ElementMapperBughuntRegressionTest extends TestCase
{
    private function element(string $html, string $tag): DOMElement
    {
        $parser = new HtmlParser();
        $parser->parse($html);
        $element = $parser->getDom()->getElementsByTagName($tag)->item(0);
        $this->assertInstanceOf(DOMElement::class, $element);
        return $element;
    }

    public function testZeroButtonLabelIsNotDiscarded(): void
    {
        $child = (new ElementMapper())->buildChildTextElement($this->element('<button>0</button>', 'button'), 42);

        $this->assertNotNull($child);
        $this->assertSame('0', $child['data']['properties']['content']['content']['text']);
    }

    public function testButtonTextEntitiesRemainTextInTheRenderedHtmlSink(): void
    {
        $button = $this->element('<button>&lt;img src=x onerror=alert(1)&gt; &amp;amp;</button>', 'button');
        $child = (new ElementMapper())->buildChildTextElement($button, 42);
        $rendered = $this->element('<span>' . $child['data']['properties']['content']['content']['text'] . '</span>', 'span');

        $this->assertSame($button->textContent, $rendered->textContent);
        $this->assertCount(0, $rendered->getElementsByTagName('img'));
    }

    public function testTableRichTextRetainsTheTableElement(): void
    {
        $table = $this->element('<table><caption>Sales</caption><tr><th>Month</th><td>10</td></tr></table>', 'table');
        $properties = (new ElementMapper())->buildProperties($table);
        $text = $properties['content']['content']['text'];

        $this->assertStringStartsWith('<table>', $text);
        $this->assertStringEndsWith('</table>', $text);
        $this->assertStringContainsString('<caption>Sales</caption>', $text);
    }

    public function testZeroRelativeLinkTargetsArePreservedForBothLinkTypes(): void
    {
        foreach (['', ' class="btn"'] as $attributes) {
            $link = $this->element('<a href="0"' . $attributes . '>Zero</a>', 'a');
            $properties = (new ElementMapper())->buildProperties($link);
            $this->assertSame('0', $properties['content']['content']['url']);
        }
    }

    public function testZeroImageUrlAndAltTextArePreserved(): void
    {
        $image = $this->element('<img src="0" alt="0">', 'img');
        $properties = (new ElementMapper())->buildProperties($image)['content']['image'];

        $this->assertSame('0', $properties['url']);
        $this->assertSame('custom', $properties['alt_when_from_url']);
        $this->assertSame('0', $properties['custom_alt_when_from_url']);
    }

    public function testExplicitEmptyAltUsesTheOxygenDecorativeImageSetting(): void
    {
        $image = $this->element('<img src="decoration.jpg" alt="">', 'img');
        $properties = (new ElementMapper())->buildProperties($image)['content']['image'];

        $this->assertSame('decorative', $properties['alt_when_from_url'] ?? null);
    }

    public function testEmptyLinkTargetIsNotChangedIntoAnInPageAnchor(): void
    {
        foreach (['', ' class="btn"'] as $attributes) {
            $link = $this->element('<a href=""' . $attributes . '>Reload</a>', 'a');
            $properties = (new ElementMapper())->buildProperties($link);
            $this->assertSame('', $properties['content']['content']['url']);
        }
    }

    public function testExplicitEagerLoadingIsPreserved(): void
    {
        foreach (['eager', 'EAGER'] as $loading) {
            $image = $this->element('<img src="hero.jpg" loading="' . $loading . '">', 'img');
            $properties = (new ElementMapper())->buildProperties($image)['content']['image'];
            $this->assertFalse($properties['lazy_load']);
        }
    }
}
