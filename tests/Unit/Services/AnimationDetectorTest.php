<?php

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\AnimationDetector;
use OxyHtmlConverter\Tests\TestCase;
use DOMDocument;

class AnimationDetectorTest extends TestCase
{
    private AnimationDetector $detector;

    protected function setUp(): void
    {
        parent::setUp();
        $this->detector = new AnimationDetector();
    }

    public function test_detects_scroll_reveal_slideUp(): void
    {
        $cssRules = [
            ['selector' => '.animate-on-scroll', 'declarations' => [
                'opacity' => '0',
                'transform' => 'translateY(30px)',
                'transition' => 'opacity 0.6s ease, transform 0.6s ease',
            ]],
            ['selector' => '.animate-on-scroll.visible', 'declarations' => [
                'opacity' => '1',
                'transform' => 'translateY(0)',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, '');

        $doc = new DOMDocument();
        $doc->loadHTML('<div class="animate-on-scroll">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);

        $result = $this->detector->detectAnimations($node, ['animate-on-scroll'], []);

        $this->assertNotNull($result);
        $this->assertEquals('slideUp', $result['animation_type']);
        $this->assertEquals(600, $result['duration']['number']);
        $this->assertEquals(0, $result['delay']['number']);
        $this->assertEquals('power1.out', $result['advanced']['ease']);
        $this->assertEquals(30, $result['advanced']['distance']['number']);
        $this->assertTrue($result['advanced']['once']);
    }

    public function test_detects_stagger_delay(): void
    {
        $cssRules = [
            ['selector' => '.animate-on-scroll', 'declarations' => [
                'opacity' => '0',
                'transform' => 'translateY(30px)',
                'transition' => 'opacity 0.6s ease, transform 0.6s ease',
            ]],
            ['selector' => '.stagger-3', 'declarations' => [
                'transition-delay' => '0.3s',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, '');

        $doc = new DOMDocument();
        $doc->loadHTML('<div class="animate-on-scroll stagger-3">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);

        $result = $this->detector->detectAnimations($node, ['animate-on-scroll', 'stagger-3'], []);

        $this->assertNotNull($result);
        $this->assertEquals(300, $result['delay']['number']);
        $this->assertContains('stagger-3', $this->detector->getConsumedClasses());
        $this->assertContains('animate-on-scroll', $this->detector->getConsumedClasses());
        $this->assertSame(['stagger-3', 'animate-on-scroll'], $this->detector->getRemovableConsumedClasses());
    }

    public function test_detects_reveal_delay_class_from_css_transition_delay(): void
    {
        $cssRules = [
            ['selector' => '.reveal', 'declarations' => [
                'opacity' => '0',
                'transform' => 'translateY(30px)',
                'transition' => 'opacity 0.6s ease, transform 0.6s ease',
            ]],
            ['selector' => '.reveal-delay-2', 'declarations' => [
                'transition-delay' => '0.24s',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, '');

        $doc = new DOMDocument();
        $doc->loadHTML('<div class="reveal reveal-delay-2">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);

        $result = $this->detector->detectAnimations($node, ['reveal', 'reveal-delay-2'], []);

        $this->assertNotNull($result);
        $this->assertEquals(240, $result['delay']['number']);
        $this->assertSame(['reveal-delay-2', 'reveal'], $this->detector->getRemovableConsumedClasses());
    }

    public function test_ignores_reveal_class_without_hidden_state_css(): void
    {
        $cssRules = [
            ['selector' => '.reveal', 'declarations' => [
                'color' => 'red',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, '');

        $doc = new DOMDocument();
        $doc->loadHTML('<div class="reveal">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);

        $this->assertNull($this->detector->detectAnimations($node, ['reveal'], []));
        $this->assertSame([], $this->detector->getRemovableConsumedClasses());
    }

    public function test_detects_keyframe_fadeInUp(): void
    {
        $cssRules = [
            ['selector' => '.hero-badge', 'declarations' => [
                'animation' => 'fadeInUp 0.8s ease forwards',
                'animation-delay' => '0.2s',
                'opacity' => '0',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, '');

        $doc = new DOMDocument();
        $doc->loadHTML('<div class="hero-badge">Badge</div>');
        $node = $doc->getElementsByTagName('div')->item(0);

        $result = $this->detector->detectAnimations($node, ['hero-badge'], []);

        $this->assertNotNull($result);
        $this->assertEquals('slideUp', $result['animation_type']);
        $this->assertEquals(800, $result['duration']['number']);
        $this->assertEquals(200, $result['delay']['number']);
        $this->assertEquals('power1.out', $result['advanced']['ease']);
        $this->assertEquals(40, $result['advanced']['distance']['number']);
    }

    public function test_detects_hero_headline_delay(): void
    {
        $cssRules = [
            ['selector' => '.hero-headline', 'declarations' => [
                'animation' => 'fadeInUp 0.8s ease forwards',
                'animation-delay' => '0.4s',
                'opacity' => '0',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, '');

        $doc = new DOMDocument();
        $doc->loadHTML('<h1 class="hero-headline">Title</h1>');
        $node = $doc->getElementsByTagName('h1')->item(0);

        $result = $this->detector->detectAnimations($node, ['hero-headline'], []);

        $this->assertNotNull($result);
        $this->assertEquals(400, $result['delay']['number']);
    }

    public function test_returns_null_for_non_animated_element(): void
    {
        $this->detector->analyzeCssRules([], '');

        $doc = new DOMDocument();
        $doc->loadHTML('<div class="container">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);

        $result = $this->detector->detectAnimations($node, ['container'], []);
        $this->assertNull($result);
    }

    public function test_detects_fade_only(): void
    {
        $cssRules = [
            ['selector' => '.fade-in', 'declarations' => [
                'opacity' => '0',
                'transition' => 'opacity 0.5s ease',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, '');

        $doc = new DOMDocument();
        $doc->loadHTML('<div class="fade-in">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);

        $result = $this->detector->detectAnimations($node, ['fade-in'], []);

        $this->assertNotNull($result);
        $this->assertEquals('fade', $result['animation_type']);
        $this->assertEquals(500, $result['duration']['number']);
        $this->assertEquals(0, $result['advanced']['distance']['number']);
    }

    public function test_detects_scale_zoomIn(): void
    {
        $cssRules = [
            ['selector' => '.reveal', 'declarations' => [
                'opacity' => '0',
                'transform' => 'scale(0.8)',
                'transition' => 'opacity 0.4s ease, transform 0.4s ease',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, '');

        $doc = new DOMDocument();
        $doc->loadHTML('<div class="reveal">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);

        $result = $this->detector->detectAnimations($node, ['reveal'], []);

        $this->assertNotNull($result);
        $this->assertEquals('zoomIn', $result['animation_type']);
    }

    public function test_cleanup_removes_consumed_css(): void
    {
        $css = <<<CSS
.animate-on-scroll {
    opacity: 0;
    transform: translateY(30px);
    transition: opacity 0.6s ease, transform 0.6s ease;
}

.animate-on-scroll.visible {
    opacity: 1;
    transform: translateY(0);
}

.animate-on-scroll.is-visible {
    opacity: 1;
    transform: translateY(0);
}

.stagger-1 { transition-delay: 0.1s; }
.stagger-2 { transition-delay: 0.2s; }

.other-class { color: red; }
CSS;

        $cssRules = [
            ['selector' => '.animate-on-scroll', 'declarations' => [
                'opacity' => '0',
                'transform' => 'translateY(30px)',
                'transition' => 'opacity 0.6s ease, transform 0.6s ease',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, $css);

        // Trigger detection to mark selectors as consumed
        $doc = new DOMDocument();
        $doc->loadHTML('<div class="animate-on-scroll stagger-1">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);
        $this->detector->detectAnimations($node, ['animate-on-scroll', 'stagger-1'], []);

        $doc->loadHTML('<div class="animate-on-scroll stagger-2">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);
        $this->detector->detectAnimations($node, ['animate-on-scroll', 'stagger-2'], []);

        $cleaned = $this->detector->cleanupConvertedCss($css);

        $this->assertStringNotContainsString('.animate-on-scroll', $cleaned);
        $this->assertStringNotContainsString('.animate-on-scroll.is-visible', $cleaned);
        $this->assertStringNotContainsString('.stagger-1', $cleaned);
        $this->assertStringNotContainsString('.stagger-2', $cleaned);
        $this->assertStringContainsString('.other-class', $cleaned);
    }

    public function test_consumed_selectors_tracked(): void
    {
        $cssRules = [
            ['selector' => '.animate-on-scroll', 'declarations' => [
                'opacity' => '0',
                'transform' => 'translateY(30px)',
                'transition' => 'opacity 0.6s ease',
            ]],
        ];

        $this->detector->analyzeCssRules($cssRules, '');

        $doc = new DOMDocument();
        $doc->loadHTML('<div class="animate-on-scroll stagger-2">Content</div>');
        $node = $doc->getElementsByTagName('div')->item(0);
        $this->detector->detectAnimations($node, ['animate-on-scroll', 'stagger-2'], []);

        $selectors = $this->detector->getConsumedCssSelectors();
        $this->assertContains('.animate-on-scroll', $selectors);
        $this->assertContains('.animate-on-scroll.visible', $selectors);
        $this->assertContains('.stagger-2', $selectors);
    }
}
