<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\ElementTypes;
use OxyHtmlConverter\TreeBuilder;
use PHPUnit\Framework\TestCase;

final class NativeNodeMapperRegressionTest extends TestCase
{
    public function testLinkedButtonWithInlineChildrenKeepsItsLinkAndChildOrder(): void
    {
        $element = $this->convert('<button onclick="window.open(\'/buy\')"><span>Buy</span><strong> now</strong></button>');

        self::assertSame(ElementTypes::CONTAINER_LINK, $element['data']['type']);
        self::assertSame('/buy', $element['data']['properties']['content']['content']['url']);
        self::assertSame('Buy', $element['children'][0]['data']['properties']['content']['content']['text']);
        self::assertSame('now', $element['children'][1]['data']['properties']['content']['content']['text']);
        self::assertCount(3, array_unique([$element['id'], $element['children'][0]['id'], $element['children'][1]['id']]));
    }

    public function testButtonWithInlineChildrenRemainsAContainer(): void
    {
        $element = $this->convert('<button><span>Open</span></button>');

        self::assertSame(ElementTypes::CONTAINER, $element['data']['type']);
        self::assertSame('Open', $element['children'][0]['data']['properties']['content']['content']['text']);
    }

    public function testEncodedButtonTextRemainsLiteralInEveryMode(): void
    {
        foreach ([true, false] as $safeMode) {
            $element = $this->convert('<button>&lt;img src=x onerror=alert(1)&gt; &amp;lt;b&amp;gt;</button>', $safeMode);

            self::assertSame(
                '&lt;img src=x onerror=alert(1)&gt; &amp;lt;b&amp;gt;',
                $element['children'][0]['data']['properties']['content']['content']['text']
            );
        }
    }

    public function testBareTextEntitiesRemainLiteralWhenSafeModeIsDisabled(): void
    {
        $element = $this->convert('Before &lt;b&gt;literal&lt;/b&gt; &amp;lt;i&amp;gt;<div>After</div>', false);

        self::assertSame(
            'Before &lt;b&gt;literal&lt;/b&gt; &amp;lt;i&amp;gt;',
            $element['children'][0]['data']['properties']['content']['content']['text']
        );
    }

    public function testZeroHtmlIdIsPreservedForFragmentTargets(): void
    {
        $element = $this->convert('<p id="0">Target</p>');

        self::assertSame('0', $element['data']['properties']['settings']['advanced']['id'] ?? null);
    }

    /** @return array<string, mixed> */
    private function convert(string $html, bool $safeMode = true): array
    {
        $builder = new TreeBuilder();
        $builder->setSafeMode($safeMode);
        $result = $builder->convert($html);
        self::assertTrue($result['success']);

        return $result['element'];
    }
}
