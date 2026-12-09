<?php

namespace OxyHtmlConverter\Tests\Unit;

use OxyHtmlConverter\InlineStyleTreeBuilder;
use OxyHtmlConverter\TreeBuilder;
use PHPUnit\Framework\TestCase;

class TreeBuilderBughuntRegressionTest extends TestCase
{
    public function testConfiguredStartingIdIsUsedForTreeAndAuxiliaryElementsOnEveryConversion(): void
    {
        foreach ([new TreeBuilder(), new InlineStyleTreeBuilder()] as $builder) {
            $builder->setStartingNodeId(100);
            $builder->setSafeMode(false);
            $builder->setAllowExecutableCode(true);
            $html = '<html><head><style>@supports (display: grid) { .card { color: red; } }</style><link rel="stylesheet" href="/theme.css">'
                . '<script src="/app.js"></script></head><body><p class="card">Card</p><button>Next</button></body></html>';

            foreach ([1, 2] as $conversion) {
                $result = $builder->convert($html);
                $this->assertTrue($result['success']);
                $ids = [];
                $this->collectIds($result['element'], $ids);
                $this->assertNotNull($result['cssElement']);
                $this->collectIds($result['cssElement'], $ids);
                foreach (['headLinkElements', 'headScriptElements', 'iconScriptElements'] as $key) {
                    foreach ($result[$key] as $node) {
                        $this->collectIds($node, $ids);
                    }
                }

                $this->assertGreaterThanOrEqual(7, count($ids));
                $this->assertSame(100, min($ids), 'Conversion ' . $conversion);
                $this->assertCount(count($ids), array_unique($ids));
            }
        }
    }

    public function testDefaultStartingIdRemainsDeterministicWhenBuilderIsReused(): void
    {
        $builder = new TreeBuilder();
        $this->assertSame(1, $builder->convert('<p>First</p>')['element']['id']);
        $this->assertSame(1, $builder->convert('<p>Second</p>')['element']['id']);
    }

    public function testSafeModeDoesNotTurnEscapedButtonTextIntoExecutableHtml(): void
    {
        $result = (new TreeBuilder())->convert('<button>&lt;img src=x onerror=alert(1)&gt;</button>');
        $text = $result['element']['children'][0]['data']['properties']['content']['content']['text'];

        $this->assertStringNotContainsString('<img', $text);
        $this->assertStringContainsString('&lt;img', $text);
    }

    public function testSafeModeRetainsTableStructure(): void
    {
        $result = (new TreeBuilder())->convert('<table><tr><td>One</td><td>Two</td></tr></table>');
        $text = $result['element']['data']['properties']['content']['content']['text'];

        $this->assertStringStartsWith('<table>', $text);
        $this->assertStringEndsWith('</table>', $text);
    }

    private function collectIds(array $node, array &$ids): void
    {
        $this->assertIsInt($node['id']);
        $ids[] = $node['id'];
        foreach ($node['children'] as $child) {
            $this->collectIds($child, $ids);
        }
    }
}
