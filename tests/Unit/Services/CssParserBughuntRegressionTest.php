<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\CssParser;
use PHPUnit\Framework\TestCase;

final class CssParserBughuntRegressionTest extends TestCase
{
    public function testUnquotedUrlBracesDoNotTerminateRulesOrDeclarations(): void
    {
        $parser = new CssParser();
        foreach (['{', '}', '[', ']'] as $brace) {
            $url = 'url(data:image/svg+xml,%3Csvg%3E' . $brace . '%3C/svg%3E)';
            $rules = $parser->parse('.card { background-image: ' . $url . '; color: red; } .after { opacity: 0; }');

            self::assertSame(['.card', '.after'], array_column($rules, 'selector'));
            self::assertSame(['background-image' => $url, 'color' => 'red'], $rules[0]['declarations']);
            self::assertSame(['opacity' => '0'], $rules[1]['declarations']);
            self::assertSame(['background-image' => $url, 'color' => 'red'], $parser->parseDeclarations('background-image: ' . $url . '; color: red;'));
        }
    }

    public function testEscapedDelimitersRemainInCustomPropertyValues(): void
    {
        $parser = new CssParser();
        $css = '.card { --label: semi\\;colon; --brace: \\}; --bang: wow\\!important; --escaped\\:name: 0; color: red !important; }';
        $rules = $parser->parse($css);

        self::assertCount(1, $rules);
        self::assertSame([
            '--label' => 'semi\\;colon',
            '--brace' => '\\}',
            '--bang' => 'wow\\!important',
            '--escaped\\:name' => '0',
            'color' => 'red',
        ], $rules[0]['declarations']);
        self::assertSame(['color' => true], $rules[0]['importantDeclarations']);
        self::assertSame([['property' => '--bang', 'value' => 'wow\\!important', 'important' => false]], $parser->parseDeclarationList('--bang: wow\\!important;'));
    }

    public function testSkippedNestedRuleDoesNotLeakDeclarationsAfterUrlBrace(): void
    {
        $declarations = (new CssParser())->parseDeclarations('color: red; & .child { background: url(data:image/svg+xml,%3Csvg%3E}%3C/svg%3E); color: blue; } opacity: 0;');

        self::assertSame(['color' => 'red', 'opacity' => '0'], $declarations);
    }
}
