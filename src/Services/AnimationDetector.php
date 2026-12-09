<?php

namespace OxyHtmlConverter\Services;

use DOMElement;

/**
 * Detects CSS animation patterns and converts them to native Oxygen 6 entrance animations.
 *
 * Handles:
 * - Scroll-reveal patterns (.animate-on-scroll, .reveal, .fade-in, etc.)
 * - CSS @keyframes fadeInUp patterns (hero-badge, hero-headline, etc.)
 * - Stagger delay classes (.stagger-1 through .stagger-4)
 */
class AnimationDetector
{
    /** Classes that indicate scroll-reveal animation */
    private const SCROLL_REVEAL_CLASSES = [
        'animate-on-scroll', 'reveal', 'scroll-reveal',
        'fade-in', 'slide-up', 'slide-in',
        'aos-animate', 'wow',
    ];

    /** Stagger class prefix → delay multiplier (ms) */
    private const STAGGER_DELAY_MS = 100;

    /** CSS rules indexed by selector */
    private array $cssRulesBySelector = [];

    /** Classes consumed by the last detectAnimations() call */
    private array $lastConsumedClasses = [];

    /** All CSS selectors that have been converted to native animations */
    private array $consumedCssSelectors = [];

    /**
     * Pre-analyze CSS rules for animation patterns.
     * Call this once before processing elements.
     */
    public function analyzeCssRules(array $cssRules, string $rawCss): void
    {
        $this->cssRulesBySelector = [];
        $this->consumedCssSelectors = [];

        foreach ($cssRules as $rule) {
            $sel = $rule['selector'];
            $this->cssRulesBySelector[$sel] = $rule['declarations'];
        }
    }

    /**
     * Detect entrance animation for an element based on its classes and CSS rules.
     *
     * @param DOMElement $node  The DOM node being converted
     * @param array $classes    Class names on this element
     * @param array $cssRules   Parsed CSS rules (unused here, kept for interface compat)
     * @return array|null       Entrance animation settings or null
     */
    public function detectAnimations(DOMElement $node, array $classes, array $cssRules): ?array
    {
        $this->lastConsumedClasses = [];

        // Strategy A: scroll-reveal class pattern
        $result = $this->detectScrollReveal($classes);
        if ($result) {
            return $this->toEntranceSettings($result);
        }

        // Strategy B: @keyframes fadeInUp pattern (hero elements)
        $result = $this->detectKeyframeAnimation($classes);
        if ($result) {
            return $this->toEntranceSettings($result);
        }

        return null;
    }

    /** Convert detection metadata to Oxygen's entrance control/runtime schema. */
    private function toEntranceSettings(array $animation): array
    {
        $measurement = static fn (int $number, string $unit): array => [
            'number' => $number, 'unit' => $unit, 'style' => $number . $unit,
        ];
        $easings = [
            'ease' => 'power1.out', 'ease-in' => 'power1.in',
            'ease-out' => 'power1.out', 'ease-in-out' => 'power1.inOut', 'linear' => 'linear',
        ];

        return [
            'animation_type' => $animation['type'],
            'duration' => $measurement($animation['duration'], 'ms'),
            'delay' => $measurement($animation['delay'], 'ms'),
            'advanced' => [
                'distance' => $measurement($animation['distance'], 'px'),
                'ease' => $easings[$animation['easing']] ?? 'power1.out',
                'once' => $animation['once'],
            ],
        ];
    }

    /**
     * Get classes consumed by the last detectAnimations() call.
     */
    public function getConsumedClasses(): array
    {
        return $this->lastConsumedClasses;
    }

    /**
     * Get consumed classes that are safe to remove from the element.
     *
     * Scroll-reveal classes are removed because Core safe mode strips the
     * source JavaScript that would otherwise flip them into the visible state.
     */
    public function getRemovableConsumedClasses(): array
    {
        return array_values(array_unique($this->lastConsumedClasses));
    }

    /**
     * Get all CSS selectors that were converted to native animations.
     */
    public function getConsumedCssSelectors(): array
    {
        return $this->consumedCssSelectors;
    }

    /**
     * Remove converted CSS rules from the raw CSS string.
     */
    public function cleanupConvertedCss(string $css): string
    {
        if (empty($this->consumedCssSelectors)) {
            return $css;
        }

        // Remove scroll-reveal override block added by neutralizeScrollRevealCss
        $css = preg_replace(
            '/\/\*\s*Override:\s*JS-dependent scroll-reveal.*?\*\/\s*[^{]+\{[^}]+\}\s*/s',
            '',
            $css
        ) ?? $css;

        // Remove each consumed selector's rule block
        foreach ($this->consumedCssSelectors as $selector) {
            $escaped = preg_quote($selector, '/');
            // Match: selector { ... }  (handling multiline)
            $css = preg_replace(
                '/(^|[{}])(\s*(?:\/\*.*?\*\/\s*)*)' . $escaped . '\s*\{[^{}]*\}\s*/s',
                '$1$2' . "\n",
                $css
            ) ?? $css;
        }

        // Remove @keyframes fadeInUp if all hero classes were consumed
        $heroClasses = ['.hero-badge', '.hero-headline', '.hero-subheadline', '.hero-cta-group'];
        $allHeroConsumed = !array_diff($heroClasses, $this->consumedCssSelectors);
        if ($allHeroConsumed) {
            $css = preg_replace(
                '/@keyframes\s+fadeInUp\s*\{[^}]*\{[^}]*\}[^}]*\{[^}]*\}\s*\}\s*/s',
                '',
                $css
            ) ?? $css;
        }

        // Clean up excessive blank lines
        $css = preg_replace('/\n{3,}/', "\n\n", $css) ?? $css;

        return trim($css) . "\n";
    }

    // ─── Private detection strategies ────────────────────────────────

    /**
     * Strategy A: Scroll-reveal classes (.animate-on-scroll, etc.)
     */
    private function detectScrollReveal(array $classes): ?array
    {
        $matchedClass = null;
        foreach ($classes as $cls) {
            if (in_array($cls, self::SCROLL_REVEAL_CLASSES, true)) {
                $matchedClass = $cls;
                break;
            }
        }

        if (!$matchedClass) {
            return null;
        }

        // Look up CSS declarations for this class. Class names alone are too
        // broad; require the hidden-state CSS that makes this a reveal pattern.
        $declarations = $this->cssRulesBySelector['.' . $matchedClass] ?? [];
        if (!$this->hasScrollRevealEvidence($matchedClass, $declarations)) {
            return null;
        }

        // Determine animation type and distance from transform
        $type = 'fade';
        $distance = 0;
        if (isset($declarations['transform'])) {
            $parsed = $this->parseTransform($declarations['transform']);
            $type = $parsed['type'];
            $distance = $parsed['distance'];
        }

        // Duration from transition
        $duration = 600; // default ms
        if (isset($declarations['transition'])) {
            $durationParsed = $this->parseTransitionDuration($declarations['transition']);
            if ($durationParsed > 0) {
                $duration = $durationParsed;
            }
        }

        // Easing from transition
        $easing = 'ease';
        if (isset($declarations['transition'])) {
            $easingParsed = $this->parseTransitionEasing($declarations['transition']);
            if ($easingParsed) {
                $easing = $easingParsed;
            }
        }

        // Delay from stagger/reveal-delay classes
        $delay = 0;
        foreach ($classes as $cls) {
            if (preg_match('/^(?:stagger|reveal-delay|delay)-(\d+)$/', $cls, $m)) {
                $delay = $this->parseDelayForClass($cls, (int) $m[1]);
                $this->lastConsumedClasses[] = $cls;
                $this->consumedCssSelectors[] = '.' . $cls;
            }
        }

        // Mark consumed
        $this->lastConsumedClasses[] = $matchedClass;
        $this->consumedCssSelectors[] = '.' . $matchedClass;
        // Also consume common JS-visible state variants.
        foreach (['visible', 'is-visible', 'in-view', 'active', 'show', 'shown'] as $stateClass) {
            $this->consumedCssSelectors[] = '.' . $matchedClass . '.' . $stateClass;
        }

        return [
            'type' => $type,
            'duration' => $duration,
            'delay' => $delay,
            'easing' => $easing,
            'distance' => $distance,
            'once' => true,
        ];
    }

    /**
     * @param array<string, string> $declarations
     */
    private function hasScrollRevealEvidence(string $matchedClass, array $declarations): bool
    {
        if (isset($declarations['opacity']) && trim((string) $declarations['opacity']) === '0') {
            return true;
        }

        if (isset($declarations['visibility']) && strtolower(trim((string) $declarations['visibility'])) === 'hidden') {
            return true;
        }

        foreach (['visible', 'is-visible', 'in-view', 'active', 'show', 'shown'] as $stateClass) {
            if (isset($this->cssRulesBySelector['.' . $matchedClass . '.' . $stateClass])) {
                return true;
            }
        }

        return false;
    }

    private function parseDelayForClass(string $className, int $index): int
    {
        $declarations = $this->cssRulesBySelector['.' . $className] ?? [];
        $transitionDelay = $declarations['transition-delay'] ?? null;
        if (is_string($transitionDelay)) {
            $parsed = $this->parseTransitionDuration($transitionDelay);
            if (preg_match('/^\s*0*(?:\.0+)?(?:ms|s)\s*$/', $transitionDelay) === 1 || $parsed > 0) {
                return $parsed;
            }
        }

        return $index * self::STAGGER_DELAY_MS;
    }

    /**
     * Strategy B: @keyframes fadeInUp pattern on specific classes (hero elements)
     */
    private function detectKeyframeAnimation(array $classes): ?array
    {
        foreach ($classes as $cls) {
            $declarations = $this->cssRulesBySelector['.' . $cls] ?? [];

            // Must have animation property referencing fadeInUp and opacity: 0
            if (!isset($declarations['animation']) || !isset($declarations['opacity'])) {
                continue;
            }

            if (strpos($declarations['animation'], 'fadeInUp') === false) {
                continue;
            }

            if ($declarations['opacity'] !== '0') {
                continue;
            }

            // Parse animation shorthand: fadeInUp 0.8s ease forwards
            $duration = 800; // default ms
            if (preg_match('/([\d.]+)(ms|s)\b/', $declarations['animation'], $m)) {
                $duration = $this->parseTransitionDuration($m[0]);
            }

            $easing = 'ease';
            if (preg_match('/\b(ease-in-out|ease-in|ease-out|ease|linear)\b/', $declarations['animation'], $m)) {
                $easing = $m[1];
            }

            // Parse animation-delay
            $delay = 0;
            if (isset($declarations['animation-delay'])) {
                $delay = $this->parseTransitionDuration($declarations['animation-delay']);
            }

            // Distance from @keyframes fadeInUp: translateY(40px)
            $distance = 40; // default based on typical fadeInUp

            // Keep the original class on element: keyframe classes often carry
            // non-animation styling (layout/typography/button visuals).
            $this->consumedCssSelectors[] = '.' . $cls;

            return [
                'type' => 'slideUp',
                'duration' => $duration,
                'delay' => $delay,
                'easing' => $easing,
                'distance' => $distance,
                'once' => true,
            ];
        }

        return null;
    }

    // ─── CSS value parsers ───────────────────────────────────────────

    /**
     * Parse transform value and determine animation type + distance.
     */
    private function parseTransform(string $transform): array
    {
        // translateY(30px)
        if (preg_match('/translateY\(\s*([-\d.]+)/', $transform, $m)) {
            $val = (float) $m[1];
            return [
                'type' => $val > 0 ? 'slideUp' : 'slideDown',
                'distance' => abs((int) $val),
            ];
        }

        // translateX(30px)
        if (preg_match('/translateX\(\s*([-\d.]+)/', $transform, $m)) {
            $val = (float) $m[1];
            return [
                'type' => $val > 0 ? 'slideLeft' : 'slideRight',
                'distance' => abs((int) $val),
            ];
        }

        // scale(0.x)
        if (preg_match('/scale\(\s*([\d.]+)/', $transform, $m)) {
            $val = (float) $m[1];
            if ($val < 1) {
                return [
                    'type' => 'zoomIn',
                    'distance' => 0,
                ];
            }
        }

        return ['type' => 'fade', 'distance' => 0];
    }

    /**
     * Extract duration (ms) from transition shorthand.
     */
    private function parseTransitionDuration(string $transition): int
    {
        // Match first time value: 0.6s or 600ms
        if (preg_match('/([\d.]+)(ms|s)\b/', $transition, $m)) {
            $val = (float) $m[1];
            return $m[2] === 's' ? (int) round($val * 1000) : (int) $val;
        }
        return 0;
    }

    /**
     * Extract easing function from transition shorthand.
     */
    private function parseTransitionEasing(string $transition): ?string
    {
        if (preg_match('/\b(ease-in-out|ease-in|ease-out|ease|linear)\b/', $transition, $m)) {
            return $m[1];
        }
        return null;
    }
}
