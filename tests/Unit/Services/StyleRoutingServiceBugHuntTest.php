<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\StyleRoutingService;
use PHPUnit\Framework\TestCase;

class StyleRoutingServiceBugHuntTest extends TestCase
{
    public function testFontAssetPartitionPreservesNestedPageRulesAndTheirOrder(): void
    {
        $nested = '@media (max-width: 767px) { .card { padding: 0; } .card:hover { opacity: 0; } }';
        $after = '.after { color: #123456; }';
        $routing = (new StyleRoutingService())->route('@font-face { font-family: Demo; src: url(demo.woff2); } ' . $nested . ' ' . $after);

        self::assertStringContainsString($nested, $routing['pageCss']);
        self::assertStringContainsString($after, $routing['pageCss']);
        self::assertLessThan(strpos($routing['pageCss'], $after), strpos($routing['pageCss'], $nested));
        self::assertStringNotContainsString('.card', $routing['globalCss']);
    }

    public function testQuotedBracesAndSemicolonsDoNotSplitPageRules(): void
    {
        $rule = '.card::before { content: "}; @font-face {"; background-image: url("data:image/svg+xml;utf8,<svg>{}</svg>"); }';
        $routing = (new StyleRoutingService())->route('@import "https://fonts.googleapis.com/css2?family=Inter"; ' . $rule);

        self::assertStringContainsString($rule, $routing['pageCss']);
        self::assertStringNotContainsString('.card', $routing['globalCss']);
    }

    public function testConditionalAssetGroupStaysPageOwnedWithoutLeakingPageRules(): void
    {
        $group = '@supports (display: grid) { @font-face { font-family: Demo; src: url(demo.woff2); } .card { display: grid; } }';
        $routing = (new StyleRoutingService())->route($group);

        self::assertSame($group, $routing['pageCss']);
        self::assertSame('', $routing['globalCss']);
    }
}
