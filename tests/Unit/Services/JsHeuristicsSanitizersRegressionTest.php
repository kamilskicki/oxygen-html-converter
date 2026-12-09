<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use DOMDocument;
use DOMElement;
use OxyHtmlConverter\Services\AnimationDetector;
use OxyHtmlConverter\Services\ClassStrategyService;
use OxyHtmlConverter\Services\ExecutableMarkupGuard;
use OxyHtmlConverter\Services\GridDetector;
use OxyHtmlConverter\Services\HeuristicsService;
use OxyHtmlConverter\Services\HtmlCodeSanitizer;
use OxyHtmlConverter\Services\IconDetector;
use OxyHtmlConverter\Services\InteractionDetector;
use OxyHtmlConverter\Services\JavaScriptTransformer;
use PHPUnit\Framework\TestCase;

final class JsHeuristicsSanitizersRegressionTest extends TestCase
{
    private function node(string $html): DOMElement
    {
        $doc = new DOMDocument();
        $doc->loadHTML($html, LIBXML_NOERROR | LIBXML_NOWARNING);
        return $doc->getElementsByTagName('body')->item(0)->firstElementChild;
    }

    public function testFunctionTextInStringsAndCommentsIsNotExported(): void
    {
        $js = <<<'JS'
const example = "function fake() { return 1; }";
// function commented() { return 2; }
/* const alsoFake = () => { return 3; }; */
console.log(example);
JS;
        self::assertSame($js, (new JavaScriptTransformer())->transformJavaScriptForOxygen($js));
    }

    public function testEvenBackslashesDoNotHideTheClosingStringQuote(): void
    {
        $js = <<<'JS'
function path() { const slash = "\\"; return slash; }
console.log(path());
JS;
        $output = (new JavaScriptTransformer())->transformJavaScriptForOxygen($js);
        self::assertStringContainsString('window.path = function', $output);
        self::assertStringContainsString('const slash = "\\\\"; return slash;', $output);
        self::assertStringContainsString('console.log(path());', $output);
    }

    public function testNamedFunctionExpressionIsNotTornOutOfItsAssignment(): void
    {
        $js = 'const callback = function named() { return 1; }; callback();';
        self::assertSame($js, (new JavaScriptTransformer())->transformJavaScriptForOxygen($js));
    }

    public function testComplexParametersAreNotRenderedAsInvalidVarDeclarations(): void
    {
        $js = 'function greet(name = "friend") { return name; }';
        $output = (new JavaScriptTransformer())->transformJavaScriptForOxygen($js);
        self::assertStringNotContainsString('var name = "friend" =', $output);
        self::assertStringContainsString('function greet(name = "friend")', $output);
    }

    public function testReadyWrapperUnwrappingPreservesTrailingStatements(): void
    {
        $js = "document.addEventListener('DOMContentLoaded', function() { ready(); }); after();";
        self::assertSame('ready();' . "\n" . 'after();', (new JavaScriptTransformer())->transformJavaScriptForOxygen($js));
    }

    public function testReadyArrowWrapperIsUnwrapped(): void
    {
        $js = "document.addEventListener('DOMContentLoaded', () => { ready(); }); after();";
        self::assertSame('ready();' . "\n" . 'after();', (new JavaScriptTransformer())->transformJavaScriptForOxygen($js));
    }

    public function testObserverRemovalConsumesWholeNestedStatements(): void
    {
        $js = <<<'JS'
keep();
const observerOptions = { nested: { threshold: 0.1 } };
const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('visible'); } });
}, observerOptions);
document.querySelectorAll('.animate-on-scroll').forEach(el => { observer.observe(el); });
after();
JS;
        self::assertSame("keep();\n\nafter();", (new JavaScriptTransformer())->stripConvertedPatterns($js, true));
    }

    public function testArrowListenerRemovalKeepsOtherCodeOnTheSameLine(): void
    {
        $js = <<<'JS'
const toggle = document.getElementById('toggle');
keep(); toggle.addEventListener('click', () => { /* } */ run(); }); after();
JS;
        $output = (new JavaScriptTransformer())->stripConvertedPatterns($js, false, false, ['toggle']);
        self::assertStringNotContainsString('addEventListener', $output);
        self::assertStringContainsString('keep();', $output);
        self::assertStringContainsString('after();', $output);
    }

    public function testRemovingToggleIdsDoesNotConsumeUnrelatedForEachListeners(): void
    {
        $js = "buttons.forEach(button => { button.addEventListener('click', () => { save(); }); });";
        self::assertSame($js, (new JavaScriptTransformer())->stripConvertedPatterns($js, false, false, ['toggle']));
    }

    public function testRegularAttributesDoNotOverwriteGeneratedInteractionArguments(): void
    {
        $element = [];
        (new InteractionDetector())->processCustomAttributes($this->node('<button onclick="selectItem(3)" title="Select">Go</button>'), $element);
        $attrs = array_column($element['data']['properties']['settings']['advanced']['attributes'], 'value', 'name');
        self::assertSame('3', $attrs['data-arg-selectitem'] ?? null);
        self::assertSame('Select', $attrs['title']);
        self::assertSame('javascript_function', $element['data']['properties']['settings']['interactions']['interactions'][0]['actions'][0]['name']);
    }

    public function testComplexHandlerSurvivesAlongsideOrdinaryAttributes(): void
    {
        $element = [];
        (new InteractionDetector())->processCustomAttributes($this->node('<button onclick="alert(&quot;hello&quot;)" title="Hi">Go</button>'), $element);
        $attrs = array_column($element['data']['properties']['settings']['advanced']['attributes'], 'value', 'name');
        self::assertSame('alert("hello")', $attrs['onclick'] ?? null);
    }

    public function testPartiallyConvertibleHandlerIsPreservedIntact(): void
    {
        $element = [];
        $handler = 'save(); counter++; return false;';
        self::assertNull((new InteractionDetector())->createInteractionFromHandler('click', $handler, $element));
        self::assertSame($handler, $element['data']['properties']['settings']['advanced']['attributes'][0]['value']);
    }

    public function testToggleDetectionHandlesHyphenatedIdsAndCommentBraces(): void
    {
        $js = <<<'JS'
const button = document.getElementById('nav-toggle');
const menu = document.getElementById('mobile-menu');
button.addEventListener('click', () => { /* } */ menu.classList.toggle('open'); });
JS;
        $result = (new InteractionDetector())->detectTogglePatterns($js);
        self::assertSame('open', $result['nav-toggle']['interaction']['actions'][0]['css_class'] ?? null);
        self::assertSame('custom', $result['nav-toggle']['interaction']['actions'][0]['target']);
        self::assertSame('#mobile-menu', $result['nav-toggle']['interaction']['actions'][0]['css_selector']);
    }

    public function testAnimationUsesInstalledOxygenEntranceContract(): void
    {
        $detector = new AnimationDetector();
        $detector->analyzeCssRules([['selector' => '.reveal', 'declarations' => ['opacity' => '0', 'transition' => 'opacity 250ms ease-in-out']]], '');
        $result = $detector->detectAnimations($this->node('<div></div>'), ['reveal'], []);
        self::assertSame('fade', $result['animation_type'] ?? null);
        self::assertSame(['number' => 250, 'unit' => 'ms', 'style' => '250ms'], $result['duration']);
        self::assertSame('power1.inOut', $result['advanced']['ease']);
        self::assertTrue($result['advanced']['once']);
    }

    public function testKeyframeMillisecondsAndZeroDelayArePreserved(): void
    {
        $detector = new AnimationDetector();
        $detector->analyzeCssRules([['selector' => '.hero', 'declarations' => ['opacity' => '0', 'animation' => 'fadeInUp 250ms ease-out forwards', 'animation-delay' => '75ms']]], '');
        $result = $detector->detectAnimations($this->node('<div></div>'), ['hero'], []);
        self::assertSame(250, $result['duration']['number']);
        self::assertSame(75, $result['delay']['number']);
        self::assertSame('power1.out', $result['advanced']['ease']);
        $detector->analyzeCssRules([
            ['selector' => '.reveal', 'declarations' => ['opacity' => '0']],
            ['selector' => '.stagger-2', 'declarations' => ['transition-delay' => '0s']],
        ], '');
        $result = $detector->detectAnimations($this->node('<div></div>'), ['reveal', 'stagger-2'], []);
        self::assertSame(0, $result['delay']['number']);
    }

    public function testAnimationCleanupDoesNotDeleteSuffixOfCompoundSelector(): void
    {
        $detector = new AnimationDetector();
        $detector->analyzeCssRules([['selector' => '.reveal', 'declarations' => ['opacity' => '0']]], '');
        $detector->detectAnimations($this->node('<div></div>'), ['reveal'], []);
        $cleaned = $detector->cleanupConvertedCss('/* extracted */ .reveal { opacity: 0; } .other.reveal { color: red; }');
        self::assertStringContainsString('.other.reveal { color: red; }', $cleaned);
        self::assertStringNotContainsString('opacity: 0', $cleaned);
        self::assertStringContainsString('/* extracted */', $cleaned);
    }

    public function testLocalFileBasenamesAreValidatedAfterNormalization(): void
    {
        $sanitizer = new HtmlCodeSanitizer();
        foreach (['file:///javascript:alert(1)', 'file:///java&#10;script:alert(1)', 'file:///vbscript:msgbox(1)'] as $url) {
            self::assertSame('#', $sanitizer->sanitizeUrl($url), $url);
        }
        self::assertSame('photo.png', $sanitizer->sanitizeUrl('file:///C:/images/photo.png'));
        self::assertStringContainsString('href="#"', $sanitizer->sanitizeFragment('<a href="file:///javascript:alert(1)">Click</a>'));
    }

    public function testGuardRecognizesSemicolonlessNumericHtmlEntities(): void
    {
        $guard = new ExecutableMarkupGuard();
        foreach (['<a href="&#106avascript:alert(1)">X</a>', '<a href="java&#9script:alert(1)">X</a>', '<a href="&#x6a avascript:alert(1)">X</a>'] as $html) {
            self::assertTrue($guard->containsExecutableMarkup($html), $html);
        }
        self::assertFalse($guard->containsExecutableMarkup('<a href="/docs">Documentation</a>'));
    }

    public function testGuardFailsClosedWhenRegexMatchingFails(): void
    {
        $limit = ini_set('pcre.backtrack_limit', '1');
        try {
            self::assertTrue((new ExecutableMarkupGuard())->containsExecutableMarkup('<script>alert(1)</script>'));
        } finally {
            ini_set('pcre.backtrack_limit', $limit);
        }
    }

    public function testGridClassTokensAcceptHtmlWhitespace(): void
    {
        $grid = new GridDetector();
        self::assertSame($grid->getGridProperties('grid grid-cols-3 gap-4'), $grid->getGridProperties("grid\ngrid-cols-3\tgap-4"));
    }

    public function testRoundedFullHeuristicDoesNotMatchClassSubstrings(): void
    {
        $heuristics = new HeuristicsService();
        $heuristics->enableHeuristic('rounded_full_centering');
        $element = [];
        self::assertFalse($heuristics->applyRoundedFullCentering($this->node('<span class="not-rounded-full"></span>'), $element));
        self::assertTrue($heuristics->applyRoundedFullCentering($this->node('<span class="icon rounded-full"></span>'), $element));
    }

    public function testSemanticDedupePreservesCaseSensitiveCssValues(): void
    {
        $rules = [
            ['selector' => '.card-a', 'declarations' => ['background-image' => 'url("/Hero.png")']],
            ['selector' => '.card-b', 'declarations' => ['background-image' => 'url("/hero.png")']],
        ];
        $profile = ClassStrategyService::buildSemanticClassProfile($rules, ['card-a', 'card-b']);
        self::assertSame([], $profile['aliases']);
    }

    public function testJavascriptCleanupPreservesInputOnRegexFailure(): void
    {
        $limit = ini_set('pcre.backtrack_limit', '1');
        try {
            self::assertSame('const kept = 1;', (new JavaScriptTransformer())->transformJavaScriptForOxygen('const kept = 1;'));
        } finally {
            ini_set('pcre.backtrack_limit', $limit);
        }
    }

    public function testSafeAttributesRejectExecutableDataUrlsAndUnknownHandlers(): void
    {
        $detector = new InteractionDetector();
        $detector->setStripEventHandlers(true);
        $node = $this->node('<img onerror="evil()" data-src="data:text/html;base64,PHNjcmlwdD4=" aria-label="Photo">');
        $element = [];
        $detector->processCustomAttributes($node, $element);
        self::assertFalse($node->hasAttribute('onerror'));
        $attrs = array_column($element['data']['properties']['settings']['advanced']['attributes'], 'value', 'name');
        self::assertArrayNotHasKey('data-src', $attrs);
        self::assertSame('Photo', $attrs['aria-label']);
    }

    public function testIconLibrariesDoNotMatchInsideUnrelatedClassNames(): void
    {
        $doc = new DOMDocument();
        $doc->loadHTML('<div class="sofa-chair wasabi-green not-material-icons"></div>');
        self::assertSame([], (new IconDetector())->detectIconLibraries($doc));
    }

    public function testStandaloneFontAwesomeClassIsRecognized(): void
    {
        $doc = new DOMDocument();
        $doc->loadHTML('<i class="fas"></i>');
        self::assertArrayHasKey('fontawesome', (new IconDetector())->detectIconLibraries($doc));
    }
}
