<?php

namespace OxyHtmlConverter\Tests\Unit;

use DOMElement;
use OxyHtmlConverter\HtmlParser;
use PHPUnit\Framework\TestCase;

class HtmlParserBughuntRegressionTest extends TestCase
{
    public function testAtAttributeNormalizationDoesNotRewriteTextOrAttributeValues(): void
    {
        $parser = new HtmlParser();
        $body = $parser->parse('<p title="Use @click=value">Use @click=value</p>');
        $paragraph = $body->getElementsByTagName('p')->item(0);

        $this->assertSame('Use @click=value', $paragraph->textContent);
        $this->assertSame('Use @click=value', $paragraph->getAttribute('title'));
    }

    public function testRawTextAndCommentsAreNotRewrittenAsAttributes(): void
    {
        $parser = new HtmlParser();
        $parser->parse('<script>const html = \'<button @click="go()">\';</script>'
            . '<style>p::after { content: " @click=value"; }</style>'
            . '<textarea>&lt;button @click="go()"&gt;</textarea>'
            . '<!-- <button @click="go()"> --><p>Visible</p>');

        $this->assertSame('const html = \'<button @click="go()">\';', $parser->getDom()->getElementsByTagName('script')->item(0)->textContent);
        $this->assertSame('p::after { content: " @click=value"; }', $parser->getDom()->getElementsByTagName('style')->item(0)->textContent);
        $this->assertSame('<button @click="go()">', $parser->getDom()->getElementsByTagName('textarea')->item(0)->textContent);
        $this->assertStringContainsString('<!-- <button @click="go()"> -->', $parser->getDom()->saveHTML());
    }

    public function testAtAttributesAllowWhitespaceBeforeEqualsAndQuotedGreaterThan(): void
    {
        $parser = new HtmlParser();
        $body = $parser->parse('<button title="a > b @fake=value" @click.prevent = "save()">Save</button>');
        $button = $body->getElementsByTagName('button')->item(0);

        $this->assertSame('save()', $button->getAttribute('data-oxy-at-click.prevent'));
        $this->assertSame('a > b @fake=value', $button->getAttribute('title'));
    }

    public function testDocumentMarkersInAttributesAndCommentsDoNotDiscardFragmentSiblings(): void
    {
        foreach (['<div data-example="<html>">One</div><p>Two</p>', '<!-- <!DOCTYPE html> --><div>One</div><p>Two</p>'] as $html) {
            $parser = new HtmlParser();
            $body = $parser->parse($html);

            $this->assertInstanceOf(DOMElement::class, $body);
            $this->assertSame('body', $body->tagName);
            $this->assertCount(2, $parser->extractBodyContent($body));
            $this->assertSame('OneTwo', $body->textContent);
        }
    }

    public function testUtf8InputOverridesLegacyCharsetMetadata(): void
    {
        $text = "Za\u{017C}\u{00F3}\u{0142}\u{0107} \u{1F642}";
        foreach ([
            '<html><head><meta charset="iso-8859-1"></head><body>',
            '<!DOCTYPE html><html><head data-theme="light"><meta http-equiv="Content-Type" content="text/html; charset=windows-1252"></head><body>',
            '<html><meta charset="iso-8859-1"><body>',
        ] as $prefix) {
            $parser = new HtmlParser();
            $body = $parser->parse($prefix . '<p>' . $text . '</p></body></html>');

            $this->assertSame($text, $body->textContent);
            $this->assertStringNotContainsString('<?xml', $parser->getDom()->saveHTML());
        }
    }
}
