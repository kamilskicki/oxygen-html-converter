<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\SanitizerFinding;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class DialectSanitizerTest extends TestCase
{
    private DialectSanitizer $sanitizer;

    protected function setUp(): void
    {
        parent::setUp();
        $this->sanitizer = new DialectSanitizer();
    }

    public function testRemovesAllBannedHtmlElementsAndPreservesSafeUtf8Content(): void
    {
        $html = '<div class="ohc-root">'
            . '<script>alert(1)</script>'
            . '<style>.evil{color:red}</style>'
            . '<link rel="stylesheet" href="https://evil.test/x.css">'
            . '<meta name="viewport" content="x">'
            . '<base href="https://evil.test/">'
            . '<title>Hijacked</title>'
            . '<noscript><img src="x" onerror="alert(1)"></noscript>'
            . '<template><script>boom()</script></template>'
            . '<object data="https://evil.test/a.swf"></object>'
            . '<embed src="https://evil.test/b.swf">'
            . '<applet code="Evil.class"></applet>'
            . '<frameset><frame src="https://evil.test/f"></frameset>'
            . '<p>Zażółć gęślą jaźń 🚀</p>'
            . '</div>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        foreach (['<script', '<style', '<link', '<meta', '<base', '<title', '<noscript', '<template', '<object', '<embed', '<applet', '<frame', '<frameset'] as $banned) {
            $this->assertStringNotContainsString($banned, strtolower($result->html));
        }

        $this->assertStringContainsString('<p>Zażółć gęślą jaźń 🚀</p>', $result->html);

        $finding = $this->findByType($result->findings, 'removed_element');
        $this->assertNotNull($finding);
        $this->assertGreaterThanOrEqual(12, $finding->count);
    }

    public function testIframeRemovedByDefaultAndReplacedWithPlaceholderComment(): void
    {
        $html = '<div class="ohc-wrap"><iframe src="https://example.com/embed"></iframe></div>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringNotContainsString('<iframe', strtolower($result->html));
        $this->assertStringContainsString('<!-- ohc: removed iframe -->', $result->html);

        $finding = $this->findByType($result->findings, 'removed_iframe');
        $this->assertNotNull($finding);
        $this->assertSame(1, $finding->count);
    }

    public function testIframeKeptOnlyWhenAllowedAndStrictHttpsWithoutSrcdocOrHandlers(): void
    {
        $html = '<div class="ohc-wrap">'
            . '<iframe src="https://player.vimeo.com/video/123" srcdoc="<script>alert(1)</script>" onload="evil()" style="border:0"></iframe>'
            . '<iframe src="http://insecure.example/embed"></iframe>'
            . '<iframe src="javascript:alert(1)"></iframe>'
            . '<iframe></iframe>'
            . '</div>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html), ['allowIframes' => true]);

        $this->assertStringContainsString('src="https://player.vimeo.com/video/123"', $result->html);
        $this->assertStringNotContainsString('srcdoc', strtolower($result->html));
        $this->assertStringNotContainsString('onload', strtolower($result->html));
        $this->assertStringNotContainsString('style=', strtolower($result->html));
        $this->assertStringNotContainsString('http://insecure.example', $result->html);
        $this->assertStringNotContainsString('javascript:', strtolower($result->html));
        $this->assertSame(3, substr_count($result->html, '<!-- ohc: removed iframe -->'));

        $iframeFinding = $this->findByType($result->findings, 'removed_iframe');
        $this->assertNotNull($iframeFinding);
        $this->assertSame(3, $iframeFinding->count);
    }

    public function testRemovesEventHandlersSrcdocAndScriptFormaction(): void
    {
        $html = '<form action="https://example.com/submit">'
            . '<button onclick="steal()" onmouseover="x()" formaction="javascript:alert(1)">Bad</button>'
            . '<button formaction="https://example.com/ok">Good</button>'
            . '<div onanimationstart="x()" srcdoc="<p>x</p>">Text</div>'
            . '</form>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringNotContainsString('onclick', strtolower($result->html));
        $this->assertStringNotContainsString('onmouseover', strtolower($result->html));
        $this->assertStringNotContainsString('onanimationstart', strtolower($result->html));
        $this->assertStringNotContainsString('srcdoc', strtolower($result->html));
        $this->assertStringNotContainsString('javascript:', strtolower($result->html));
        $this->assertStringContainsString('formaction="https://example.com/ok"', $result->html);

        $attrFinding = $this->findByType($result->findings, 'removed_attribute');
        $this->assertNotNull($attrFinding);
        $this->assertSame(5, $attrFinding->count);
    }

    #[DataProvider('obfuscatedDangerousUrlProvider')]
    public function testNeutralizesDangerousAndObfuscatedUrlsAcrossAttributes(string $html, string $forbiddenSubstring): void
    {
        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringNotContainsString($forbiddenSubstring, strtolower($result->html));
        $finding = $this->findByType($result->findings, 'neutralized_url');
        $this->assertNotNull($finding, 'Expected neutralized_url finding for: ' . $html);
        $this->assertGreaterThanOrEqual(1, $finding->count);
    }

    /**
     * @return array<string, array{0: string, 1: string}>
     */
    public static function obfuscatedDangerousUrlProvider(): array
    {
        return [
            'plain javascript href' => ['<a href="javascript:alert(1)">Click</a>', 'javascript:'],
            'uppercase javascript href' => ['<a href="JaVaScRiPt:alert(1)">Click</a>', 'javascript:'],
            'tab-obfuscated javascript href' => ["<a href=\"java\tscript:alert(1)\">Click</a>", 'script:alert'],
            'newline-obfuscated javascript href' => ["<a href=\"java\nscript:alert(1)\">Click</a>", 'script:alert'],
            'decimal entity javascript href' => ['<a href="&#106;avascript:alert(1)">Click</a>', 'javascript:'],
            'hex entity javascript href' => ['<a href="&#x6a;&#x61;vascript:alert(1)">Click</a>', 'javascript:'],
            'semicolonless decimal entity javascript' => ['<a href="&#0000106avascript:alert(1)">Click</a>', 'javascript:'],
            'vbscript href' => ['<a href="vbscript:msgbox(1)">Click</a>', 'vbscript:'],
            'data text/html src' => ['<img src="data:text/html,<script>alert(1)</script>" alt="x">', 'data:text/html'],
            'data image/svg+xml src' => ['<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="x">', 'data:image/svg+xml'],
            'action javascript' => ['<form action="  javascript:void(0)"></form>', 'javascript:'],
            'poster data html' => ['<video poster="data:text/html,evil"></video>', 'data:text/html'],
            'background javascript' => ['<table background="javascript:alert(1)"></table>', 'javascript:'],
            'xlink:href javascript' => ['<a xlink:href="javascript:alert(1)">x</a>', 'javascript:'],
            'srcset dangerous candidate' => [
                '<img srcset="https://cdn.example.com/a.png 1x, data:image/svg+xml,<svg/> 2x" alt="x">',
                'data:image/svg+xml',
            ],
        ];
    }

    public function testSrcsetPreservesSafeCandidatesWhileDroppingDangerousOnes(): void
    {
        $html = '<img srcset="https://cdn.example.com/a.png 1x, javascript:alert(1) 2x, https://cdn.example.com/b.png 3x" alt="img">';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringContainsString('https://cdn.example.com/a.png 1x', $result->html);
        $this->assertStringContainsString('https://cdn.example.com/b.png 3x', $result->html);
        $this->assertStringNotContainsString('javascript:', strtolower($result->html));
    }

    public function testRemovesStyleOutsideSvgButKeepsSafeStyleInsideSvg(): void
    {
        $html = '<div style="color:red" class="ohc-box">'
            . '<svg class="ohc-icon" viewBox="0 0 24 24">'
            . '<path style="fill: #fff; filter: url(#glow); stroke-width: 2" d="M0 0"></path>'
            . '<rect style="fill: url(https://evil.test/track.svg#x)" width="10" height="10"></rect>'
            . '<circle style="fill: expression(alert(1))" r="5"></circle>'
            . '<line style="stroke: javascript:alert(1)" x1="0" y1="0" x2="1" y2="1"></line>'
            . '<polygon style="behavior: url(#default#VML)" points="0,0"></polygon>'
            . '<polyline style="@import url(https://evil.test/x.css)" points="0,0"></polyline>'
            . '</svg>'
            . '</div>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringNotContainsString('color:red', $result->html);
        $this->assertStringContainsString('fill: #fff; filter: url(#glow); stroke-width: 2', $result->html);
        $this->assertStringNotContainsString('https://evil.test/track.svg', $result->html);
        $this->assertStringNotContainsString('expression(', $result->html);
        $this->assertStringNotContainsString('javascript:', $result->html);
        $this->assertStringNotContainsString('behavior:', $result->html);
        $this->assertStringNotContainsString('@import', $result->html);

        $outerStyleFinding = $this->findByType($result->findings, 'removed_style_attribute');
        $this->assertNotNull($outerStyleFinding);
        $this->assertSame(1, $outerStyleFinding->count);

        $svgStyleFinding = $this->findByType($result->findings, 'removed_svg_style_attribute');
        $this->assertNotNull($svgStyleFinding);
        $this->assertSame(5, $svgStyleFinding->count);
    }

    public function testSanitizesSvgForeignObjectScriptsHandlersAndExternalUse(): void
    {
        $html = '<svg class="ohc-icon" viewBox="0 0 24 24" onclick="evil()">'
            . '<script>alert(1)</script>'
            . '<foreignObject width="100" height="100"><div>XSS</div></foreignObject>'
            . '<a href="javascript:alert(1)" xlink:href="javascript:alert(2)"><circle r="4"></circle></a>'
            . '<use xlink:href="https://evil.test/sprite.svg#icon"></use>'
            . '<use href="/local/sprite.svg#icon"></use>'
            . '<use href="#safe-local-symbol"></use>'
            . '<use xlink:href="#also-safe"></use>'
            . '</svg>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringNotContainsString('foreignobject', strtolower($result->html));
        $this->assertStringNotContainsString('<script', strtolower($result->html));
        $this->assertStringNotContainsString('onclick', strtolower($result->html));
        $this->assertStringNotContainsString('javascript:', strtolower($result->html));
        $this->assertStringNotContainsString('evil.test/sprite.svg', $result->html);
        $this->assertStringNotContainsString('/local/sprite.svg', $result->html);
        $this->assertStringContainsString('#safe-local-symbol', $result->html);
        $this->assertStringContainsString('#also-safe', $result->html);

        $this->assertNotNull($this->findByType($result->findings, 'removed_svg_foreign_object'));
        $useFinding = $this->findByType($result->findings, 'removed_svg_external_use');
        $this->assertNotNull($useFinding);
        $this->assertSame(2, $useFinding->count);
    }

    public function testStripsUnsafeCssConstructsFromBothDialectAndLeftoverCss(): void
    {
        $dialectCss = ".ohc-a { color: red; width: expression(alert(1)); behavior: url(xss.htc); -moz-binding: url(xbl.xml#xss); background: url(\"javascript:alert(1)\"); }\n"
            . ".ohc-b { background: u\\72 l(j\\61 vascript:alert(2)); opacity: 1; }\n"
            . "<!-- .ohc-c { display: block; } -->\n"
            . "</style><script>alert(3)</script> { color: red; }\n"
            . ".ohc-null { color: blu\0e; }\n"
            . "@import url(\"http://insecure.example/font.css\");\n"
            . "@import \"javascript:alert(4)\";\n"
            . "@import url(\"https://fonts.googleapis.com/css2?family=Inter\");\n";

        $leftoverCss = "@import url('http://evil.test/bad.css');\n"
            . "@import url('https://fonts.googleapis.com/css2?family=Playfair+Display');\n"
            . "@media print { .ohc-a { behavior: url(a.htc); color: black; width: e\\78 pression(1); } }\n"
            . "/* </style> */ .ohc-x { background: url(javascript:void(0)); padding: 4px; }\n";

        $result = $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-a">ok</div>', $dialectCss, $leftoverCss));

        foreach ([$result->css, $result->leftoverCss] as $sheet) {
            $lower = strtolower($sheet);
            $this->assertStringNotContainsString('expression(', $lower);
            $this->assertStringNotContainsString('behavior:', $lower);
            $this->assertStringNotContainsString('-moz-binding', $lower);
            $this->assertStringNotContainsString('javascript:', $lower);
            $this->assertStringNotContainsString('</style', $lower);
            $this->assertStringNotContainsString('<script', $lower);
            $this->assertStringNotContainsString('<!--', $lower);
            $this->assertStringNotContainsString("\0", $sheet);
            $this->assertStringNotContainsString('http://insecure.example', $lower);
            $this->assertStringNotContainsString('http://evil.test', $lower);
        }

        // Safe declarations remain in dialect CSS.
        $this->assertStringContainsString('.ohc-a { color: red; }', $result->css);
        $this->assertStringContainsString('.ohc-b { opacity: 1; }', $result->css);
        $this->assertStringContainsString('.ohc-c { display: block; }', $result->css);
        $this->assertStringContainsString('.ohc-null { color: blue; }', $result->css);

        // Safe https @import from dialect moved to leftover (at the top before rules).
        $this->assertStringNotContainsString('@import', $result->css);
        $this->assertStringContainsString('https://fonts.googleapis.com/css2?family=Inter', $result->leftoverCss);
        $this->assertStringContainsString('https://fonts.googleapis.com/css2?family=Playfair+Display', $result->leftoverCss);
        $this->assertStringContainsString('@media print', $result->leftoverCss);
        $this->assertStringContainsString('color: black;', $result->leftoverCss);
        $this->assertStringContainsString('padding: 4px;', $result->leftoverCss);

        $this->assertNotNull($this->findByType($result->findings, 'stripped_unsafe_css'));
        $this->assertNotNull($this->findByType($result->findings, 'stripped_null_bytes'));
        $this->assertNotNull($this->findByType($result->findings, 'stripped_html_comment_opener'));
    }

    public function testDialectGrammarKeepsValidRulesAndMovesNonDialectRulesToLeftover(): void
    {
        $dialectCss = <<<'CSS'
.ohc-hero { display: flex; gap: 16px; }
.ohc-card:hover .ohc-img { transform: scale(1.05); }
.md\:flex { display: flex; }
.w-1\/2::before { content: "a, b { c }"; }
.ohc-a, .ohc-b { color: navy; }
h1 { font-size: 32px; }
#banner { background: #000; }
:root { --brand: #123456; }
@media (max-width: 1119px) {
  .ohc-hero { gap: 12px; }
  h2 { font-size: 20px; }
}
@media (max-width: 767px) {
  .ohc-hero { flex-direction: column; }
}
@media (max-width: 800px) {
  .ohc-hero { padding: 8px; }
}
@media (min-width: 768px) {
  .ohc-hero { display: grid; }
}
@keyframes ohc-kf-12345 {
  from { opacity: 0; }
  to { opacity: 1; }
}
@font-face {
  font-family: "CustomSans";
  src: url("https://cdn.example.com/font.woff2");
}
@supports (display: grid) {
  .ohc-hero { display: grid; }
}
CSS;

        $result = $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-hero">hi</div>', $dialectCss));

        // Valid dialect rules stay in dialect CSS.
        $this->assertStringContainsString('.ohc-hero { display: flex; gap: 16px; }', $result->css);
        $this->assertStringContainsString('.ohc-card:hover .ohc-img { transform: scale(1.05); }', $result->css);
        $this->assertStringContainsString('.md\\:flex { display: flex; }', $result->css);
        $this->assertStringContainsString('.w-1\\/2::before { content: "a, b { c }"; }', $result->css);
        $this->assertStringContainsString('@media (max-width: 1119px)', $result->css);
        $this->assertStringContainsString('.ohc-hero { gap: 12px; }', $result->css);
        $this->assertStringContainsString('@media (max-width: 767px)', $result->css);
        $this->assertStringContainsString('@keyframes ohc-kf-12345', $result->css);

        // Non-dialect rules must NOT remain in dialect CSS.
        $this->assertStringNotContainsString('.ohc-a, .ohc-b', $result->css);
        $this->assertStringNotContainsString('h1 {', $result->css);
        $this->assertStringNotContainsString('h2 {', $result->css);
        $this->assertStringNotContainsString('#banner', $result->css);
        $this->assertStringNotContainsString(':root', $result->css);
        $this->assertStringNotContainsString('800px', $result->css);
        $this->assertStringNotContainsString('min-width: 768px', $result->css);
        $this->assertStringNotContainsString('@font-face', $result->css);
        $this->assertStringNotContainsString('@supports', $result->css);

        // All safe non-dialect rules moved to leftover CSS.
        $this->assertStringContainsString('.ohc-a, .ohc-b { color: navy; }', $result->leftoverCss);
        $this->assertStringContainsString('h1 { font-size: 32px; }', $result->leftoverCss);
        $this->assertStringContainsString('h2 { font-size: 20px; }', $result->leftoverCss);
        $this->assertStringContainsString('#banner { background: #000; }', $result->leftoverCss);
        $this->assertStringContainsString(':root { --brand: #123456; }', $result->leftoverCss);
        $this->assertStringContainsString('@media (max-width: 800px)', $result->leftoverCss);
        $this->assertStringContainsString('@media (min-width: 768px)', $result->leftoverCss);
        $this->assertStringContainsString('@font-face', $result->leftoverCss);
        $this->assertStringContainsString('@supports (display: grid)', $result->leftoverCss);

        $moved = $this->findByType($result->findings, 'moved_to_leftover');
        $this->assertNotNull($moved);
        $this->assertGreaterThanOrEqual(8, $moved->count);
    }

    public function testCustomAllowedBreakpointsCanBeInjected(): void
    {
        $sanitizer = new DialectSanitizer([1280, 900]);
        $css = "@media (max-width: 1280px) { .ohc-a { width: 100%; } }\n"
            . "@media (max-width: 767px) { .ohc-a { width: 50%; } }";

        $result = $sanitizer->sanitize(new DialectPayload('<div class="ohc-a">x</div>', $css));

        $this->assertStringContainsString('@media (max-width: 1280px)', $result->css);
        $this->assertStringNotContainsString('767px', $result->css);
        $this->assertStringContainsString('@media (max-width: 767px)', $result->leftoverCss);
    }

    public function testRobustAgainstMalformedCssWithUnbalancedBracesStringsAndComments(): void
    {
        $malformedCss = <<<'CSS'
/* comment with } and { and "unclosed quote */
.ohc-valid-1 { content: "string with } and { inside"; color: green; }
}}}
.ohc-unclosed { padding: 10px; margin: 4px
CSS;

        $result = $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-valid-1">ok</div>', $malformedCss));

        $this->assertStringContainsString('.ohc-valid-1 { content: "string with } and { inside"; color: green; }', $result->css);
        $this->assertStringContainsString('.ohc-unclosed { padding: 10px; margin: 4px; }', $result->css);

        $unclosedComment = '.ohc-ok { color: blue; } /* unclosed comment forever';
        $result2 = $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-ok">ok</div>', $unclosedComment));
        $this->assertStringContainsString('.ohc-ok { color: blue; }', $result2->css);
    }

    public function testPreservesSafeDataImageUrlsAndSiblingAfterVoidEmbedAndStrayDiv(): void
    {
        $html = '</div><script>alert(1)</script>'
            . '<embed src="https://evil.test/movie.swf">'
            . '<p>Sibling survives</p>'
            . '<img src="data:image/png;base64,iVBORw0KGgo=" alt="pixel">';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringNotContainsString('<script', strtolower($result->html));
        $this->assertStringNotContainsString('<embed', strtolower($result->html));
        $this->assertStringContainsString('<p>Sibling survives</p>', $result->html);
        $this->assertStringContainsString('src="data:image/png;base64,iVBORw0KGgo="', $result->html);
    }

    public function testSvgStyleHandlesCssEscapeObfuscationAndQuotedFragmentUrls(): void
    {
        $html = '<svg viewBox="0 0 10 10">'
            . '<path style="fill: url(\'#grad1\'); clip-path: url(&quot;#clip-1&quot;)" d="M0 0"></path>'
            . '<rect style="fill: u\\72 l(https://evil.test/x.svg#a)" width="5" height="5"></rect>'
            . '<circle style="width: e\\78 pression(alert(1))" r="2"></circle>'
            . '</svg>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringContainsString("url('#grad1')", $result->html);
        $this->assertStringNotContainsString('evil.test', $result->html);
        $this->assertStringNotContainsString('pression', $result->html);

        $svgStyleFinding = $this->findByType($result->findings, 'removed_svg_style_attribute');
        $this->assertNotNull($svgStyleFinding);
        $this->assertSame(2, $svgStyleFinding->count);
    }

    public function testScrubsUnsafeDeclarationsInsideKeyframesAndAllowsRangeMediaInLeftover(): void
    {
        $dialectCss = "@keyframes ohc-kf-spin {\n"
            . "  from { opacity: 0; width: expression(alert(1)); }\n"
            . "  to { opacity: 1; }\n"
            . "}\n";
        $leftoverCss = '@media (width < 768px) { .ohc-a { display: block; } }';

        $result = $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-a">x</div>', $dialectCss, $leftoverCss));

        $this->assertStringContainsString('@keyframes ohc-kf-spin', $result->css);
        $this->assertStringContainsString('opacity: 0;', $result->css);
        $this->assertStringNotContainsString('expression(', strtolower($result->css));
        $this->assertStringContainsString('@media (width < 768px)', $result->leftoverCss);
        $this->assertStringContainsString('.ohc-a { display: block; }', $result->leftoverCss);
    }

    /**
     * @param list<SanitizerFinding> $findings
     */
    private function findByType(array $findings, string $type): ?SanitizerFinding
    {
        foreach ($findings as $finding) {
            if ($finding->type === $type) {
                return $finding;
            }
        }

        return null;
    }
}
