<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use DOMComment;
use DOMDocument;
use DOMElement;
use DOMNode;
use DOMProcessingInstruction;
use InvalidArgumentException;

/**
 * Server-side HTML, SVG, and CSS defence for Oxygen dialect import payloads.
 *
 * - Applies the vendor importer's HTML pre-transform (CDATA marker stripping),
 *   drops all comments, CDATA sections, processing instructions, banned tags,
 *   event handlers, and vendor `bd-*` markers, and re-runs until a fixpoint is
 *   reached (max 5 rounds, rejecting non-converging payloads).
 * - Sanitises SVG subtrees including dangerous SMIL `<animate>`/`<set>`/
 *   `<animateTransform>`/`<animateMotion>` elements, `<foreignObject>`,
 *   `<script>`, external `<use>`, and SVG `style` attributes while keeping
 *   harmless SMIL animations and SVG `<title>`.
 * - Uses one single-pass streaming {@see CssTokenizer} across all CSS checks
 *   (dialect CSS, leftover CSS, and SVG `style`), capping nesting depth (default 8)
 *   and total rule count (default 50,000), rejecting CDATA markers, and neutralising
 *   closing-tag sequences (`</`) as `\3c /` so `<style>` elements cannot be closed
 *   while preserving valid `<` descriptors such as `@property { syntax: "<angle>" }`.
 * - Enforces import class/keyframe prefix and selector scoping (default `ohc-`),
 *   rejecting unprefixed HTML/CSS classes, unprefixed `@keyframes`, and unscoped
 *   CSS selectors with a clear list of offenders.
 *
 * Unified URL Policy (enforced consistently across HTML attributes, CSS `url()`,
 * CSS `@import`, and SVG `style` attributes):
 * - Allowed: `https:` (with host), protocol-relative `//host/...`,
 *   root-relative `/...` and relative paths (no scheme before `/`, `?`, `#`),
 *   `#fragment`, `mailto:`, `tel:`, and `data:` strictly for raster images or
 *   fonts (`image/png|jpeg|gif|webp|avif`, `font/*`, `application/font-*`,
 *   never `+xml`/`svg`/`html`).
 * - `data:image/svg+xml` (UTF-8 or base64) is allowed ONLY inside CSS `url()` of
 *   image-valued properties (`background`, `background-image`, `mask`, `mask-image`,
 *   `list-style-image`, `border-image`, `content`, `cursor`, and vendor mask
 *   equivalents) after decoding and verifying the SVG contains no `<script>`,
 *   `on*=` handlers, `javascript:`, `<foreignObject>`, nested `data:` URIs, or
 *   external `href`/`xlink:href` references. It remains rejected in HTML attributes
 *   and SVG `style` attributes.
 * - `http:` (with host) is allowed ONLY for `href` on HTML `<a>` elements.
 * - Tighter element-specific rules: `<iframe src>` (when `allowIframes` is true)
 *   requires strict `https:`; SVG `<use href|xlink:href>` allows `#fragment` only.
 * - Everything else (including `javascript:`, `vbscript:`, `data:text/html`,
 *   unsafe `data:image/svg+xml`, `file:`, `blob:`, entity/control-char obfuscation)
 *   is neutralised or stripped.
 */
final class DialectSanitizer
{
    public const DEFAULT_REQUIRED_PREFIX = 'ohc-';

    /** @var list<int> */
    public const DEFAULT_ALLOWED_BREAKPOINTS = [1119, 1023, 767, 479];

    public const DEFAULT_MAX_FIXPOINT_ROUNDS = 5;
    public const DEFAULT_MAX_CSS_NESTING_DEPTH = 8;
    public const DEFAULT_MAX_CSS_RULES = 50000;

    private const MAX_SAMPLE_LENGTH = 120;
    private const MAX_SVG_DATA_BYTES = 262144;
    private const MAX_REPORTED_OFFENDERS = 20;

    /** @var array<string, true> */
    private const SVG_DATA_URL_IMAGE_PROPERTIES = [
        'background' => true,
        'background-image' => true,
        'mask' => true,
        'mask-image' => true,
        '-webkit-mask' => true,
        '-webkit-mask-image' => true,
        'list-style-image' => true,
        'border-image' => true,
        'border-image-source' => true,
        'content' => true,
        'cursor' => true,
    ];

    /** @var array<string, int> 1 = ident(...), 2 = ident:, 3 = decl-value ident: */
    private const UNSAFE_CSS_IDENTS = [
        'expression' => 1,
        'url' => 1,
        'behavior' => 2,
        '-moz-binding' => 2,
        'javascript' => 3,
        'vbscript' => 3,
    ];

    /** @var array<string, true> */
    private const SVG_DATA_BANNED_ELEMENTS = [
        'script' => true, 'foreignobject' => true, 'iframe' => true,
        'object' => true, 'embed' => true, 'applet' => true,
        'meta' => true, 'base' => true, 'link' => true,
        'handler' => true, 'listener' => true,
    ];

    /** @var array<string, true> */
    private const BANNED_ELEMENTS = [
        'script' => true, 'style' => true, 'link' => true, 'meta' => true,
        'base' => true, 'title' => true, 'noscript' => true, 'template' => true,
        'object' => true, 'embed' => true, 'applet' => true, 'frame' => true,
        'frameset' => true, 'plaintext' => true, 'xmp' => true,
        'noembed' => true, 'noframes' => true,
    ];

    /** @var array<string, true> */
    private const SVG_SMIL_ELEMENTS = [
        'animate' => true, 'set' => true, 'animatetransform' => true,
        'animatemotion' => true, 'animatecolor' => true,
    ];

    /** @var array<string, true> */
    private const URL_ATTRIBUTES = [
        'href' => true, 'xlink:href' => true, 'src' => true, 'action' => true,
        'poster' => true, 'background' => true, 'data' => true, 'cite' => true,
        'longdesc' => true, 'codebase' => true, 'profile' => true,
        'dynsrc' => true, 'lowsrc' => true,
    ];

    /** @var array<string, true> */
    private const DECLARATION_AT_RULES = [
        'font-face' => true, 'property' => true, 'page' => true,
        'counter-style' => true, 'font-palette-values' => true,
    ];

    /** @var list<int> */
    private array $allowedBreakpoints;
    private int $maxCssNestingDepth;
    private int $maxCssRules;

    /** @var array<string, array{count: int, sample: string}> */
    private array $findings = [];
    /** @var list<int> */
    private array $runBreakpoints = [];
    private int $runMaxDepth = self::DEFAULT_MAX_CSS_NESTING_DEPTH;
    private int $runMaxRules = self::DEFAULT_MAX_CSS_RULES;
    private int $runRuleCount = 0;
    private ?string $runRequiredPrefix = self::DEFAULT_REQUIRED_PREFIX;
    /** @var array<string, true> */
    private array $prefixOffenders = [];

    /**
     * @param array<int, int>|null $allowedBreakpointMaxWidths
     */
    public function __construct(
        ?array $allowedBreakpointMaxWidths = null,
        int $maxCssNestingDepth = self::DEFAULT_MAX_CSS_NESTING_DEPTH,
        int $maxCssRules = self::DEFAULT_MAX_CSS_RULES,
    ) {
        $this->allowedBreakpoints = $this->normalizeBreakpoints($allowedBreakpointMaxWidths ?? self::DEFAULT_ALLOWED_BREAKPOINTS);
        $this->maxCssNestingDepth = max(1, $maxCssNestingDepth);
        $this->maxCssRules = max(1, $maxCssRules);
    }

    /**
     * Sanitise a DialectPayload (HTML fragment, dialect CSS, and leftover CSS).
     *
     * @param array<string, mixed> $options allowIframes, allowedBreakpoints, maxCssNestingDepth,
     *                                      maxCssRules, maxFixpointRounds, requiredPrefix (string|null, default 'ohc-').
     *
     * @throws InvalidArgumentException When HTML fails fixpoint convergence, prefix/scoping rules fail, or CSS violates limits.
     */
    public function sanitize(DialectPayload $payload, array $options = []): SanitizerResult
    {
        $this->findings = [];
        $this->prefixOffenders = [];
        $this->runBreakpoints = isset($options['allowedBreakpoints']) && is_array($options['allowedBreakpoints'])
            ? $this->normalizeBreakpoints($options['allowedBreakpoints'])
            : $this->allowedBreakpoints;
        $this->runMaxDepth = is_int($options['maxCssNestingDepth'] ?? null) && $options['maxCssNestingDepth'] > 0
            ? $options['maxCssNestingDepth']
            : $this->maxCssNestingDepth;
        $this->runMaxRules = is_int($options['maxCssRules'] ?? null) && $options['maxCssRules'] > 0
            ? $options['maxCssRules']
            : $this->maxCssRules;
        $this->runRuleCount = 0;
        $this->runRequiredPrefix = $this->resolveRequiredPrefix($options);

        $allowIframes = !empty($options['allowIframes']);
        $maxRounds = is_int($options['maxFixpointRounds'] ?? null) && $options['maxFixpointRounds'] > 0
            ? $options['maxFixpointRounds']
            : self::DEFAULT_MAX_FIXPOINT_ROUNDS;

        try {
            $sanitizedHtml = $this->sanitizeHtmlToFixpoint($payload->html, $allowIframes, $maxRounds);
            if ($this->runRequiredPrefix !== null && $sanitizedHtml !== '') {
                $this->collectHtmlClassPrefixOffenders($sanitizedHtml, $this->runRequiredPrefix);
            }

            [$dialectRules, $movedImports, $movedOther] = $this->sanitizeCssInput($payload->css, true);
            [, $leftoverImports, $leftoverOther] = $this->sanitizeCssInput($payload->leftoverCss, false);

            if ($this->runRequiredPrefix !== null && $this->prefixOffenders !== []) {
                $this->throwPrefixViolation($this->runRequiredPrefix);
            }

            $sanitizedDialectCss = $this->finalizeCssOutput(implode("\n", $dialectRules));
            $sanitizedLeftoverCss = $this->finalizeCssOutput(
                implode("\n", array_merge($leftoverImports, $movedImports, $leftoverOther, $movedOther))
            );

            return new SanitizerResult($sanitizedHtml, $sanitizedDialectCss, $sanitizedLeftoverCss, $this->buildFindings());
        } finally {
            $this->findings = [];
            $this->prefixOffenders = [];
            $this->runRuleCount = 0;
            $this->runRequiredPrefix = self::DEFAULT_REQUIRED_PREFIX;
        }
    }

    public static function isValidImportPrefix(string $prefix): bool
    {
        return preg_match('/^[A-Za-z][A-Za-z0-9_-]{0,30}-$/', $prefix) === 1;
    }

    /**
     * @param array<string, mixed> $options
     */
    private function resolveRequiredPrefix(array $options): ?string
    {
        if (!array_key_exists('requiredPrefix', $options)) {
            return self::DEFAULT_REQUIRED_PREFIX;
        }
        if ($options['requiredPrefix'] === null) {
            return null;
        }
        if (!is_string($options['requiredPrefix'])) {
            throw new InvalidArgumentException(
                esc_html__('Class prefix must be a non-empty string ending with a hyphen (for example "ohc-").', 'oxygen-html-converter')
            );
        }
        $prefix = trim($options['requiredPrefix']);
        if (!self::isValidImportPrefix($prefix)) {
            throw new InvalidArgumentException(
                esc_html(
                    sprintf(
                        /* translators: %s: invalid class prefix string. */
                        __('Invalid import class prefix "%s". Prefix must start with a letter and end with a hyphen (for example "ohc-").', 'oxygen-html-converter'),
                        $prefix
                    )
                )
            );
        }

        return $prefix;
    }

    private function collectHtmlClassPrefixOffenders(string $html, string $prefix): void
    {
        if (!str_contains(strtolower($html), 'class')) {
            return;
        }

        $doc = new DOMDocument('1.0', 'UTF-8');
        $doc->substituteEntities = false;
        $doc->preserveWhiteSpace = true;
        $doc->formatOutput = false;

        $prev = libxml_use_internal_errors(true);
        try {
            $doc->loadHTML(
                '<?xml encoding="UTF-8"?><!DOCTYPE html><html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"></head><body>' . $html . '</body></html>',
                LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING
            );
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
        }

        $body = $doc->getElementsByTagName('body')->item(0);
        if (!$body instanceof DOMElement) {
            return;
        }

        foreach ($body->getElementsByTagName('*') as $el) {
            if (!$el->hasAttribute('class')) {
                continue;
            }
            $rawClass = trim($el->getAttribute('class'));
            if ($rawClass === '') {
                continue;
            }
            foreach (preg_split('/\s+/', $rawClass) ?: [] as $cls) {
                if ($cls !== '' && !str_starts_with($cls, $prefix)) {
                    $this->prefixOffenders['HTML class "' . $cls . '"'] = true;
                }
            }
        }
    }

    private function throwPrefixViolation(string $prefix): never
    {
        $offenders = array_keys($this->prefixOffenders);
        $total = count($offenders);
        $shown = array_slice($offenders, 0, self::MAX_REPORTED_OFFENDERS);
        $list = implode(', ', $shown);
        if ($total > self::MAX_REPORTED_OFFENDERS) {
            $list .= sprintf(' (+%d more)', $total - self::MAX_REPORTED_OFFENDERS);
        }

        throw new InvalidArgumentException(
            esc_html(
                sprintf(
                    /* translators: 1: required class prefix, 2: list of offending classes or selectors. */
                    __('Import rejected: all HTML classes, CSS classes, keyframes, and CSS selectors must be scoped to prefix "%1$s". Offenders: %2$s', 'oxygen-html-converter'),
                    $prefix,
                    $list
                )
            )
        );
    }

    /**
     * @return list<SanitizerFinding>
     */
    private function buildFindings(): array
    {
        $out = [];
        foreach ($this->findings as $type => $entry) {
            $out[] = new SanitizerFinding($type, $entry['count'], $entry['sample']);
        }
        return $out;
    }

    private function sanitizeHtmlToFixpoint(string $html, bool $allowIframes, int $maxRounds): string
    {
        if (str_contains($html, "\0")) {
            $this->recordFinding('stripped_null_bytes', '\0', substr_count($html, "\0"));
            $html = str_replace("\0", '', $html);
        }

        $current = $this->stripCdataMarkers($html);
        if (trim($current) === '') {
            return '';
        }

        for ($round = 0; $round < $maxRounds; $round++) {
            $next = $this->sanitizeHtmlPass($current, $allowIframes);
            $nextTransformed = $this->stripCdataMarkers($next);
            if ($nextTransformed === $current) {
                return $next;
            }
            $current = $nextTransformed;
        }

        throw new InvalidArgumentException(esc_html__('HTML payload failed to reach a sanitisation fixpoint.', 'oxygen-html-converter'));
    }

    private function stripCdataMarkers(string $html): string
    {
        if (!str_contains($html, '<![CDATA[') && !str_contains($html, ']]>')) {
            return $html;
        }
        $count = 0;
        $transformed = str_replace(['<![CDATA[', ']]>'], '', $html, $count);
        if ($count > 0) {
            $this->recordFinding('stripped_cdata_marker', '<![CDATA[', $count);
        }
        return $transformed;
    }

    private function sanitizeHtmlPass(string $html, bool $allowIframes): string
    {
        if (trim($html) === '') {
            return '';
        }

        $doc = new DOMDocument('1.0', 'UTF-8');
        $doc->substituteEntities = false;
        $doc->preserveWhiteSpace = true;
        $doc->formatOutput = false;

        $prev = libxml_use_internal_errors(true);
        try {
            $doc->loadHTML(
                '<?xml encoding="UTF-8"?><!DOCTYPE html><html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8" data-ohc-internal="1"></head><body>' . $html . '</body></html>',
                LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING
            );
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
        }

        $head = $doc->getElementsByTagName('head')->item(0);
        if ($head instanceof DOMElement) {
            foreach (iterator_to_array($head->childNodes, false) as $hc) {
                if ($hc instanceof DOMElement && $hc->getAttribute('data-ohc-internal') === '1') {
                    continue;
                }
                if ($hc instanceof DOMElement) {
                    $tag = strtolower($hc->nodeName);
                    $this->recordFinding(isset(self::BANNED_ELEMENTS[$tag]) ? 'removed_element' : 'removed_head_element', '<' . $tag . '>');
                } elseif ($hc instanceof DOMComment) {
                    $this->recordFinding('removed_comment', '<!--...-->');
                }
                $head->removeChild($hc);
            }
        }

        $body = $doc->getElementsByTagName('body')->item(0);
        if (!$body instanceof DOMElement) {
            return '';
        }

        foreach (iterator_to_array($body->childNodes, false) as $child) {
            $this->sanitizeNode($body, $child, false, $allowIframes);
        }

        $output = '';
        foreach ($body->childNodes as $child) {
            $serialized = $doc->saveHTML($child);
            if (is_string($serialized)) {
                $output .= $serialized;
            }
        }

        return $output;
    }

    private function sanitizeNode(DOMNode $parent, DOMNode $node, bool $inSvg, bool $allowIframes): void
    {
        if ($node->parentNode !== $parent || $node->nodeType === XML_TEXT_NODE) {
            return;
        }
        if ($node->nodeType === XML_COMMENT_NODE) {
            $this->recordFinding('removed_comment', '<!--' . $node->nodeValue . '-->');
            $parent->removeChild($node);
            return;
        }
        if ($node->nodeType === XML_CDATA_SECTION_NODE) {
            $this->recordFinding('removed_cdata', '<![CDATA[');
            $parent->removeChild($node);
            return;
        }
        if ($node instanceof DOMProcessingInstruction || $node->nodeType === XML_PI_NODE) {
            $this->recordFinding('removed_processing_instruction', '<?' . ($node instanceof DOMProcessingInstruction ? $node->target : 'pi') . '?>');
            $parent->removeChild($node);
            return;
        }
        if (!$node instanceof DOMElement) {
            $parent->removeChild($node);
            return;
        }

        $tag = strtolower($node->nodeName);

        if (isset(self::BANNED_ELEMENTS[$tag]) && !($inSvg && $tag === 'title')) {
            if ($tag === 'embed' && $node->hasChildNodes()) {
                $lifted = iterator_to_array($node->childNodes, false);
                foreach ($lifted as $liftedNode) {
                    $parent->insertBefore($liftedNode, $node);
                }
                $this->recordFinding('removed_element', '<embed>');
                $parent->removeChild($node);
                foreach ($lifted as $liftedNode) {
                    $this->sanitizeNode($parent, $liftedNode, $inSvg, $allowIframes);
                }
                return;
            }
            $this->recordFinding('removed_element', '<' . $tag . '>');
            $parent->removeChild($node);
            return;
        }

        if ($tag === 'foreignobject') {
            $this->recordFinding('removed_svg_foreign_object', '<foreignObject>');
            $parent->removeChild($node);
            return;
        }

        if ($tag === 'iframe') {
            $iframeSrc = $this->getAttributeCaseInsensitive($node, 'src');
            if (!$allowIframes || $iframeSrc === null || !$this->isStrictHttpsUrl($iframeSrc)) {
                $this->recordFinding('removed_iframe', $iframeSrc !== null ? '<iframe src="' . $iframeSrc . '">' : '<iframe>');
                $parent->removeChild($node);
                return;
            }
        }

        $nowInSvg = $inSvg || $tag === 'svg';

        if ($nowInSvg && $tag === 'use') {
            $href = $this->getAttributeCaseInsensitive($node, 'href');
            $xlinkHref = $this->getAttributeCaseInsensitive($node, 'xlink:href');
            if (($href !== null && !$this->isSvgFragmentReference($href)) || ($xlinkHref !== null && !$this->isSvgFragmentReference($xlinkHref))) {
                $bad = ($href !== null && !$this->isSvgFragmentReference($href)) ? $href : (string) $xlinkHref;
                $this->recordFinding('removed_svg_external_use', '<use href="' . $bad . '">');
                $parent->removeChild($node);
                return;
            }
        }

        if ($nowInSvg && isset(self::SVG_SMIL_ELEMENTS[$tag]) && $this->isDangerousSvgSmil($node)) {
            $attrName = $this->getAttributeCaseInsensitive($node, 'attributename') ?? '';
            $this->recordFinding('removed_unsafe_svg_smil', '<' . $tag . ' attributeName="' . $attrName . '">');
            $parent->removeChild($node);
            return;
        }

        $this->sanitizeElementAttributes($node, $tag, $nowInSvg);
        foreach (iterator_to_array($node->childNodes, false) as $child) {
            $this->sanitizeNode($node, $child, $nowInSvg, $allowIframes);
        }
    }

    private function isDangerousSvgSmil(DOMElement $element): bool
    {
        $attrName = $this->getAttributeCaseInsensitive($element, 'attributename');
        if ($attrName !== null) {
            $norm = $this->compactDecoded($attrName);
            $local = str_contains($norm, ':') ? substr($norm, (int) strrpos($norm, ':') + 1) : $norm;
            if ($norm === 'href' || $norm === 'xlink:href' || $local === 'href' || str_starts_with($norm, 'on') || str_starts_with($local, 'on')) {
                return true;
            }
        }
        foreach (['to', 'from', 'by', 'values'] as $attr) {
            $raw = $this->getAttributeCaseInsensitive($element, $attr);
            if ($raw === null || trim($raw) === '') {
                continue;
            }
            foreach (explode(';', $raw) as $item) {
                if ($this->containsScriptSchemeUrl($item)) {
                    return true;
                }
            }
        }
        return false;
    }

    private function sanitizeElementAttributes(DOMElement $element, string $tag, bool $inSvg): void
    {
        if (!$element->hasAttributes()) {
            return;
        }

        $attrs = [];
        foreach ($element->attributes as $attr) {
            $attrs[] = [$attr->nodeName, $attr->value];
        }

        foreach ($attrs as [$rawName, $value]) {
            $name = strtolower($rawName);
            $local = str_contains($name, ':') ? substr($name, (int) strrpos($name, ':') + 1) : $name;

            if (str_starts_with($name, 'on') || str_starts_with($local, 'on')) {
                $element->removeAttribute($rawName);
                $this->recordFinding('removed_attribute', $name);
            } elseif (str_starts_with($name, 'bd-') || str_starts_with($local, 'bd-')) {
                $element->removeAttribute($rawName);
                $this->recordFinding('removed_vendor_marker', $name);
            } elseif ($name === 'srcdoc' || $name === 'ping' || $name === 'xml:base' || $name === ImportService::IMPORT_MARKER_ATTRIBUTE) {
                $element->removeAttribute($rawName);
                $this->recordFinding('removed_attribute', $name);
            } elseif ($name === 'formaction') {
                if (trim($value) !== '' && !$this->isAllowedUrl($value, false)) {
                    $element->removeAttribute($rawName);
                    $this->recordFinding('removed_attribute', 'formaction=' . $value);
                }
            } elseif ($name === 'style') {
                if (!$inSvg) {
                    $element->removeAttribute($rawName);
                    $this->recordFinding('removed_style_attribute', $value);
                } elseif ($this->isUnsafeSvgStyle($value)) {
                    $element->removeAttribute($rawName);
                    $this->recordFinding('removed_svg_style_attribute', $value);
                }
            } elseif ($name === 'srcset') {
                [$clean, $removedCount, $badSample] = $this->sanitizeSrcset($value);
                if ($removedCount > 0) {
                    $this->recordFinding('neutralized_url', 'srcset=' . $badSample, $removedCount);
                    if ($clean === '') {
                        $element->removeAttribute($rawName);
                    } else {
                        $element->setAttribute($rawName, $clean);
                    }
                }
            } elseif (isset(self::URL_ATTRIBUTES[$name]) || $local === 'href' || $local === 'src') {
                $allowHttp = (!$inSvg && $tag === 'a' && $name === 'href');
                if (trim($value) !== '' && !$this->isAllowedUrl($value, $allowHttp)) {
                    $this->recordFinding('neutralized_url', $name . '=' . $value);
                    if ($allowHttp) {
                        $element->setAttribute($rawName, '#');
                    } else {
                        $element->removeAttribute($rawName);
                    }
                } elseif ($tag === 'form' && $name === 'action' && $this->isExternalOriginUrl($value)) {
                    $this->recordFinding('external_form_action', $value);
                }
            }
        }
    }

    /**
     * @return array{0: string, 1: int, 2: string}
     */
    private function sanitizeSrcset(string $srcset): array
    {
        $kept = [];
        $removed = 0;
        $firstBad = '';
        $len = strlen($srcset);
        $i = 0;

        while ($i < $len) {
            while ($i < $len && (ctype_space($srcset[$i]) || $srcset[$i] === ',')) {
                $i++;
            }
            if ($i >= $len) {
                break;
            }
            $start = $i;
            while ($i < $len && !ctype_space($srcset[$i])) {
                $i++;
            }
            $urlToken = substr($srcset, $start, $i - $start);
            $desc = '';

            if (str_ends_with($urlToken, ',')) {
                $urlToken = rtrim($urlToken, ',');
            } else {
                $descStart = $i;
                $paren = 0;
                while ($i < $len) {
                    $ch = $srcset[$i];
                    if ($ch === '(') {
                        $paren++;
                    } elseif ($ch === ')' && $paren > 0) {
                        $paren--;
                    } elseif ($ch === ',' && $paren === 0) {
                        break;
                    }
                    $i++;
                }
                $desc = trim(substr($srcset, $descStart, $i - $descStart));
                if ($i < $len && $srcset[$i] === ',') {
                    $i++;
                }
            }

            if ($urlToken === '') {
                continue;
            }
            if (!$this->isAllowedUrl($urlToken, false)) {
                $removed++;
                $firstBad = $firstBad === '' ? $urlToken : $firstBad;
                continue;
            }
            $kept[] = $desc !== '' ? $urlToken . ' ' . $desc : $urlToken;
        }

        return [implode(', ', $kept), $removed, $firstBad];
    }

    private function isAllowedUrl(string $rawUrl, bool $allowHttp, bool $allowSafeSvgDataUrl = false): bool
    {
        $decoded = $this->decodeHtmlEntitiesDeep($rawUrl);
        $trimmed = trim($decoded);
        if ($trimmed === '' || preg_match('/[\x00-\x1F\x7F]/', $trimmed) === 1) {
            return false;
        }

        $compact = preg_replace('/[\x00-\x20\x7F]+/', '', $decoded);
        if (!is_string($compact) || $compact === '') {
            return false;
        }
        $lowerCompact = strtolower($compact);

        if (str_starts_with($trimmed, '#')) {
            return true;
        }
        if (str_starts_with($trimmed, '//')) {
            return preg_match('#^//[a-z0-9][a-z0-9.-]*(?::\d+)?(?:/|\?|\#|$)#i', $trimmed) === 1;
        }
        if (str_starts_with($trimmed, '/')) {
            return !str_starts_with($trimmed, '/\\');
        }

        if (preg_match('/^([a-z][a-z0-9+.-]*):/i', $lowerCompact, $m) === 1) {
            return match ($m[1]) {
                'https' => $this->hasSchemeWithHost($trimmed, 'https'),
                'http' => $allowHttp && $this->hasSchemeWithHost($trimmed, 'http'),
                'mailto', 'tel' => str_starts_with(strtolower($trimmed), $m[1] . ':'),
                'data' => $this->isAllowedDataUrl($lowerCompact)
                    || ($allowSafeSvgDataUrl && $this->isAllowedSvgDataUrl($trimmed)),
                default => false,
            };
        }

        return !str_starts_with($trimmed, '\\') && !str_contains(substr($lowerCompact, 0, strcspn($lowerCompact, '/?#')), ':');
    }

    private function hasSchemeWithHost(string $url, string $scheme): bool
    {
        if (!str_starts_with(strtolower($url), $scheme . '://')) {
            return false;
        }
        $parts = parse_url($url);
        return is_array($parts) && strtolower((string) ($parts['scheme'] ?? '')) === $scheme && trim((string) ($parts['host'] ?? '')) !== '';
    }

    private function isAllowedDataUrl(string $lowerCompact): bool
    {
        $comma = strpos($lowerCompact, ',');
        if ($comma === false) {
            return false;
        }
        $mime = explode(';', substr($lowerCompact, 5, $comma - 5), 2)[0];
        if (in_array($mime, ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'], true)) {
            return true;
        }
        return preg_match('/^(?:font\/|application\/font-)[a-z0-9._-]+$/', $mime) === 1
            && !str_contains($mime, 'svg') && !str_contains($mime, 'xml') && !str_contains($mime, 'html');
    }

    /**
     * Validate a `data:image/svg+xml` URI strictly for CSS image-valued properties.
     * Supports UTF-8 (percent-encoded or raw) and base64 payloads; rejects scripts,
     * `on*=` handlers, `javascript:`, `<foreignObject>`, nested `data:` URIs, DTD/CDATA,
     * and any external `href`/`xlink:href`/CSS `url()` references.
     */
    private function isAllowedSvgDataUrl(string $trimmedDataUrl): bool
    {
        if (!str_starts_with(strtolower($trimmedDataUrl), 'data:')) {
            return false;
        }
        $comma = strpos($trimmedDataUrl, ',');
        if ($comma === false) {
            return false;
        }

        $header = substr($trimmedDataUrl, 5, $comma - 5);
        $payload = substr($trimmedDataUrl, $comma + 1);
        $parts = array_map(static fn (string $p): string => strtolower(trim($p)), explode(';', $header));
        if ($parts[0] !== 'image/svg+xml') {
            return false;
        }

        $isBase64 = false;
        $extra = array_slice($parts, 1);
        $extraCount = count($extra);
        foreach ($extra as $idx => $param) {
            if ($param === '') {
                return false;
            }
            if ($param === 'base64') {
                if ($idx !== $extraCount - 1) {
                    return false;
                }
                $isBase64 = true;
                continue;
            }
            if (!in_array($param, ['utf8', 'utf-8', 'charset=utf-8', 'charset=utf8'], true)) {
                return false;
            }
        }

        if ($isBase64) {
            $urlDecoded = rawurldecode($payload);
            $cleanB64 = preg_replace('/[ \t\r\n]+/', '', $urlDecoded);
            if (!is_string($cleanB64) || $cleanB64 === '') {
                return false;
            }
            $svg = base64_decode($cleanB64, true);
            if (!is_string($svg) || trim($svg) === '') {
                return false;
            }
        } else {
            $svg = rawurldecode($payload);
            if (trim($svg) === '') {
                return false;
            }
        }

        if (strlen($svg) > self::MAX_SVG_DATA_BYTES) {
            return false;
        }
        if (preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', $svg) === 1) {
            return false;
        }
        if (preg_match('/<!\s*(?:DOCTYPE|ENTITY|\[CDATA\[)/i', $svg) === 1) {
            return false;
        }

        $withoutXmlDecl = preg_replace(
            '/\A\s*<\?xml\s+version\s*=\s*(?:"1\.[01]"|\'1\.[01]\')(?:\s+encoding\s*=\s*(?:"[^"<>]*"|\'[^\'<>]*\'))?(?:\s+standalone\s*=\s*(?:"(?:yes|no)"|\'(?:yes|no)\'))?\s*\?>/i',
            '',
            $svg,
            1
        );
        if (!is_string($withoutXmlDecl) || str_contains($withoutXmlDecl, '<?')) {
            return false;
        }

        $entityDecoded = $this->decodeHtmlEntitiesDeep($svg);
        foreach ([$svg, $entityDecoded] as $candidate) {
            if (preg_match('/<\s*(?:[a-z0-9_-]+:)?(?:script|foreignobject|iframe|object|embed|applet|handler|listener)\b/i', $candidate) === 1) {
                return false;
            }
            if (preg_match('/(?:^|[\s\/"\'>])(?:[a-z0-9_-]+:)?on[a-z0-9_-]+\s*=/i', $candidate) === 1) {
                return false;
            }
            $compact = preg_replace('/[\x00-\x20\x7F]+/', '', $candidate);
            if (!is_string($compact) || preg_match('/(?:javascript|vbscript|livescript|mocha|data):/i', $compact) === 1) {
                return false;
            }
        }

        $doc = new DOMDocument('1.0', 'UTF-8');
        $doc->substituteEntities = false;
        $doc->resolveExternals = false;

        $prev = libxml_use_internal_errors(true);
        try {
            $loaded = $doc->loadXML($svg, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
        }

        if (!$loaded || !$doc->documentElement instanceof DOMElement) {
            return false;
        }

        $rootLocal = strtolower($doc->documentElement->localName ?: $doc->documentElement->nodeName);
        if ($rootLocal !== 'svg') {
            return false;
        }

        return $this->isSafeSvgDataNode($doc->documentElement);
    }

    private function isSafeSvgDataNode(DOMNode $node): bool
    {
        if ($node->nodeType === XML_TEXT_NODE || $node->nodeType === XML_COMMENT_NODE) {
            return true;
        }
        if (!$node instanceof DOMElement) {
            return false;
        }

        $lowerName = strtolower($node->nodeName);
        $localName = strtolower($node->localName ?: $lowerName);
        if (str_contains($localName, ':')) {
            $localName = substr($localName, (int) strrpos($localName, ':') + 1);
        }

        if (isset(self::SVG_DATA_BANNED_ELEMENTS[$localName]) || isset(self::SVG_DATA_BANNED_ELEMENTS[$lowerName])) {
            return false;
        }
        if ($localName === 'style' && !$this->isSafeSvgDataCss($node->textContent)) {
            return false;
        }
        if (isset(self::SVG_SMIL_ELEMENTS[$localName]) && $this->isDangerousSvgSmil($node)) {
            return false;
        }

        if ($node->hasAttributes()) {
            foreach ($node->attributes as $attr) {
                $rawName = strtolower($attr->nodeName);
                $attrLocal = str_contains($rawName, ':') ? substr($rawName, (int) strrpos($rawName, ':') + 1) : $rawName;
                $val = $attr->value;

                if (str_starts_with($rawName, 'on') || str_starts_with($attrLocal, 'on')) {
                    return false;
                }

                $decodedVal = $this->decodeHtmlEntitiesDeep($val);
                $compactVal = preg_replace('/[\x00-\x20\x7F]+/', '', $decodedVal);
                if (!is_string($compactVal) || preg_match('/(?:javascript|vbscript|livescript|mocha|data):/i', $compactVal) === 1) {
                    return false;
                }

                if (
                    $rawName === 'href'
                    || $rawName === 'xlink:href'
                    || $attrLocal === 'href'
                    || $rawName === 'src'
                    || $attrLocal === 'src'
                    || $rawName === 'xml:base'
                    || $rawName === 'action'
                    || $rawName === 'formaction'
                ) {
                    if (!$this->isSvgFragmentReference($val)) {
                        return false;
                    }
                } elseif ($rawName === 'style') {
                    if (!$this->isSafeSvgDataCss($val)) {
                        return false;
                    }
                } elseif (stripos($decodedVal, 'url(') !== false) {
                    if (!$this->isSafeSvgDataCss($val)) {
                        return false;
                    }
                }
            }
        }

        foreach ($node->childNodes as $child) {
            if (!$this->isSafeSvgDataNode($child)) {
                return false;
            }
        }

        return true;
    }

    private function isSafeSvgDataCss(string $css): bool
    {
        if (stripos($css, '<![CDATA[') !== false || str_contains($css, ']]>')) {
            return false;
        }
        $tokens = CssTokenizer::tokenizeAll(str_replace("\0", '', $css));
        for ($i = 0, $count = count($tokens); $i < $count; $i++) {
            $tok = $tokens[$i];
            $type = $tok['type'];
            if ($type === CssTokenizer::T_BAD_URL || $type === CssTokenizer::T_BAD_STRING) {
                return false;
            }
            if ($type === CssTokenizer::T_AT && $tok['value'] === 'import') {
                return false;
            }
            if ($type === CssTokenizer::T_URL) {
                if (!$this->isSvgFragmentReference($tok['value'])) {
                    return false;
                }
            } elseif ($type === CssTokenizer::T_FUNCTION) {
                if ($tok['value'] === 'expression') {
                    return false;
                }
                if ($tok['value'] === 'url') {
                    $url = $this->extractFunctionUrlArg($tokens, $i);
                    if ($url === null || !$this->isSvgFragmentReference($url)) {
                        return false;
                    }
                }
            } elseif ($type === CssTokenizer::T_IDENT) {
                $lower = strtolower($tok['value']);
                $next = $this->nextNonWsToken($tokens, $i + 1);
                if (($lower === 'expression' || $lower === 'url') && ($next['type'] ?? null) === CssTokenizer::T_LPAREN) {
                    return false;
                }
                if (($lower === 'behavior' || $lower === '-moz-binding') && ($next['type'] ?? null) === CssTokenizer::T_COLON) {
                    return false;
                }
                if (($lower === 'javascript' || $lower === 'vbscript' || $lower === 'data') && ($next['type'] ?? null) === CssTokenizer::T_COLON) {
                    return false;
                }
            }
        }

        return true;
    }

    private function isStrictHttpsUrl(string $rawUrl): bool
    {
        $trimmed = trim($this->decodeHtmlEntitiesDeep($rawUrl));
        return $trimmed !== '' && preg_match('/[\x00-\x20\x7F]/', $trimmed) !== 1 && $this->hasSchemeWithHost($trimmed, 'https');
    }

    private function isSvgFragmentReference(string $rawHref): bool
    {
        $decoded = trim($this->decodeHtmlEntitiesDeep($rawHref));
        return $decoded !== '' && preg_match('/[\x00-\x20\x7F]/', $decoded) !== 1 && preg_match('/^#[^\s#]+$/', $decoded) === 1;
    }

    private function isExternalOriginUrl(string $rawUrl): bool
    {
        $lower = strtolower(trim($this->decodeHtmlEntitiesDeep($rawUrl)));
        return str_starts_with($lower, 'https://') || str_starts_with($lower, 'http://') || str_starts_with($lower, '//');
    }

    private function containsScriptSchemeUrl(string $value): bool
    {
        $compact = $this->compactDecoded($value);
        if ($compact === '') {
            return false;
        }
        if (preg_match('/(?:javascript|vbscript|livescript|mocha):/i', $compact) === 1) {
            return true;
        }
        if (preg_match('/data:([^,\s]*),/i', $compact, $m) === 1) {
            return !$this->isAllowedDataUrl('data:' . $m[1] . ',');
        }
        return str_starts_with($compact, 'data:');
    }

    private function compactDecoded(string $value): string
    {
        $compact = preg_replace('/[\x00-\x20\x7F]+/', '', $this->decodeHtmlEntitiesDeep($value));
        return is_string($compact) ? strtolower($compact) : '';
    }

    private function decodeHtmlEntitiesDeep(string $value): string
    {
        $current = $value;
        for ($round = 0; $round < 3; $round++) {
            $next = preg_replace_callback(
                '/&#(?:[xX]0*([0-9a-fA-F]{1,6})|0*([0-9]{1,7}));?/',
                static function (array $m): string {
                    $cp = $m[1] !== '' ? (int) hexdec($m[1]) : (int) $m[2];
                    return ($cp <= 0 || $cp > 0x10FFFF || ($cp >= 0xD800 && $cp <= 0xDFFF)) ? '' : (string) mb_chr($cp, 'UTF-8');
                },
                $current
            );
            $next = html_entity_decode(is_string($next) ? $next : $current, ENT_QUOTES | ENT_HTML5, 'UTF-8');
            if ($next === $current) {
                break;
            }
            $current = $next;
        }
        return $current;
    }

    private function isUnsafeSvgStyle(string $style): bool
    {
        if (stripos($style, '<![CDATA[') !== false || str_contains($style, ']]>')) {
            return true;
        }
        $tokens = CssTokenizer::tokenizeAll(str_replace("\0", '', $style));
        if ($this->tokensContainUnsafeCss($tokens, true)) {
            return true;
        }
        foreach ($tokens as $tok) {
            if ($tok['type'] === CssTokenizer::T_AT) {
                return true;
            }
        }
        return false;
    }

    /**
     * @return array{0: list<string>, 1: list<string>, 2: list<string>}
     */
    private function sanitizeCssInput(string $css, bool $isDialect): array
    {
        if (stripos($css, '<![CDATA[') !== false || str_contains($css, ']]>')) {
            throw new InvalidArgumentException(esc_html__('CSS payload contains forbidden CDATA markers.', 'oxygen-html-converter'));
        }
        if (str_contains($css, "\0")) {
            $this->recordFinding('stripped_null_bytes', '\0', substr_count($css, "\0"));
            $css = str_replace("\0", '', $css);
        }
        if (trim($css) === '') {
            return [[], [], []];
        }

        $tokenizer = new CssTokenizer($css);
        $dialectOut = [];
        $importsOut = [];
        $leftoverOut = [];

        while (($tok = $tokenizer->peek()) !== null) {
            if ($this->consumeTrivia($tokenizer)) {
                continue;
            }
            if ($tok['type'] === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                $this->recordFinding('stripped_malformed_css', '}');
                continue;
            }
            $this->parseStatement($tokenizer, $isDialect, 0, $dialectOut, $importsOut, $leftoverOut, false);
        }

        return [$dialectOut, $importsOut, $leftoverOut];
    }

    /**
     * @param list<string> $dialectOut
     * @param list<string> $importsOut
     * @param list<string> $leftoverOut
     */
    private function parseStatement(
        CssTokenizer $tokenizer,
        bool $isDialect,
        int $depth,
        array &$dialectOut,
        array &$importsOut,
        array &$leftoverOut,
        bool $insideScopedRule = false
    ): void {
        $this->incrementRuleCount();
        $first = $tokenizer->peek();
        if ($first === null) {
            return;
        }
        if ($first['type'] === CssTokenizer::T_AT) {
            $this->parseAtRule($tokenizer, $isDialect, $depth, $dialectOut, $importsOut, $leftoverOut, $insideScopedRule);
            return;
        }

        [$selectorTokens, $delim] = $this->readPreludeTokens($tokenizer);
        if ($delim !== CssTokenizer::T_LBRACE) {
            if ($delim === CssTokenizer::T_SEMI) {
                $tokenizer->next();
            }
            $raw = trim($this->joinTokenField($selectorTokens, 'raw'));
            if ($raw !== '') {
                $this->recordFinding('stripped_malformed_css', $raw);
            }
            return;
        }

        $tokenizer->next();
        $selectorText = trim($this->joinTokenField($selectorTokens, 'raw'));
        $selectorUnsafe = $selectorText === '' || $this->isUnsafeSelectorTokens($selectorTokens);
        if (!$selectorUnsafe && $this->runRequiredPrefix !== null) {
            $this->validateSelectorListPrefix($selectorTokens, $this->runRequiredPrefix, $insideScopedRule);
        }
        [$items, $hasNested, $hadDecls, $keptDecls, $hasExtUrl] = $this->parseRuleBody($tokenizer, $depth, true);

        if ($selectorUnsafe) {
            if ($selectorText !== '') {
                $this->recordFinding('stripped_unsafe_css', $selectorText);
            }
            return;
        }
        if ($items === [] && $hadDecls && $keptDecls === 0) {
            return;
        }
        if ($hasExtUrl && $this->selectorHasAttributeValueMatcher($selectorTokens)) {
            $this->recordFinding('css_attr_selector_external_url', $selectorText);
        }

        $formatted = $hasNested
            ? $selectorText . " {\n" . implode("\n", $items) . "\n}"
            : $selectorText . ' { ' . implode(' ', $items) . ' }';

        if ($isDialect && !$hasNested && $this->isValidDialectSelectorTokens($selectorTokens)) {
            $dialectOut[] = $formatted;
            return;
        }
        if ($isDialect) {
            $this->recordFinding('moved_to_leftover', $selectorText);
        }
        $leftoverOut[] = $formatted;
    }

    /**
     * @param list<string> $dialectOut
     * @param list<string> $importsOut
     * @param list<string> $leftoverOut
     */
    private function parseAtRule(
        CssTokenizer $tokenizer,
        bool $isDialect,
        int $depth,
        array &$dialectOut,
        array &$importsOut,
        array &$leftoverOut,
        bool $insideScopedRule = false
    ): void {
        $atToken = $tokenizer->next();
        if ($atToken === null) {
            return;
        }
        $atName = $atToken['value'];
        [$preludeTokens, $delim] = $this->readPreludeTokens($tokenizer);
        $preludeText = trim($this->joinTokenField($preludeTokens, 'raw'));
        $label = '@' . $atName . ($preludeText !== '' ? ' ' . $preludeText : '');

        if ($delim !== CssTokenizer::T_LBRACE) {
            if ($delim === CssTokenizer::T_SEMI) {
                $tokenizer->next();
            }
            if ($atName === 'import') {
                $url = $depth === 0 ? $this->extractImportUrlFromTokens($preludeTokens) : null;
                if ($url === null || !$this->isAllowedUrl($url, false) || $this->tokensContainUnsafeCss($preludeTokens, false)) {
                    $this->recordFinding('stripped_unsafe_css', $label);
                    return;
                }
                if ($isDialect) {
                    $this->recordFinding('moved_to_leftover', $label);
                }
                $importsOut[] = $label . ';';
                return;
            }
            if ($this->tokensContainUnsafeCss($preludeTokens, false)) {
                $this->recordFinding('stripped_unsafe_css', $label);
                return;
            }
            if ($isDialect) {
                $this->recordFinding('moved_to_leftover', $label);
            }
            $leftoverOut[] = $label . ';';
            return;
        }

        $tokenizer->next();
        $this->assertNestingDepth($depth + 1);
        $headerUnsafe = $atName === 'import' || $this->tokensContainUnsafeCss($preludeTokens, false);

        if ($atName === 'keyframes' || str_ends_with($atName, '-keyframes')) {
            $steps = $this->parseKeyframesBlock($tokenizer, $depth + 1);
            if ($headerUnsafe || $preludeText === '' || $steps === []) {
                if ($headerUnsafe || $preludeText === '') {
                    $this->recordFinding('stripped_unsafe_css', $label);
                }
                return;
            }
            if ($this->runRequiredPrefix !== null) {
                $kfName = $this->extractKeyframeNameFromTokens($preludeTokens);
                if ($kfName === '' || !str_starts_with($kfName, $this->runRequiredPrefix)) {
                    $this->prefixOffenders['@keyframes ' . ($kfName !== '' ? $kfName : $preludeText)] = true;
                }
            }
            $blockCss = $label . " {\n" . implode("\n", $steps) . "\n}";
            if ($isDialect && $depth === 0 && ($atName === 'keyframes' || $atName === '-webkit-keyframes')) {
                $dialectOut[] = $blockCss;
            } else {
                if ($isDialect) {
                    $this->recordFinding('moved_to_leftover', $label);
                }
                $leftoverOut[] = $blockCss;
            }
            return;
        }

        if (isset(self::DECLARATION_AT_RULES[$atName])) {
            [$items, , , $keptDecls] = $this->parseRuleBody($tokenizer, $depth + 1, false);
            if ($headerUnsafe) {
                $this->recordFinding('stripped_unsafe_css', $label);
                return;
            }
            if ($keptDecls > 0) {
                if ($isDialect) {
                    $this->recordFinding('moved_to_leftover', $label);
                }
                $leftoverOut[] = $label . ' { ' . implode(' ', $items) . ' }';
            }
            return;
        }

        $matchedBp = ($isDialect && $depth === 0 && $atName === 'media' && !$headerUnsafe) ? $this->matchAllowedMediaBreakpoint($preludeText) : null;
        $innerDialect = [];
        $innerImports = [];
        $innerLeftover = [];

        while (($tok = $tokenizer->peek()) !== null) {
            if ($tok['type'] === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                break;
            }
            if ($this->consumeTrivia($tokenizer)) {
                continue;
            }
            $this->parseStatement($tokenizer, $matchedBp !== null, $depth + 1, $innerDialect, $innerImports, $innerLeftover, $insideScopedRule);
        }

        if ($headerUnsafe) {
            $this->recordFinding('stripped_unsafe_css', $label);
            return;
        }
        if ($matchedBp !== null) {
            $canonical = '@media (max-width: ' . $matchedBp . 'px)';
            if ($innerDialect !== []) {
                $dialectOut[] = $canonical . " {\n" . implode("\n", $innerDialect) . "\n}";
            }
            if ($innerLeftover !== []) {
                $leftoverOut[] = $canonical . " {\n" . implode("\n", $innerLeftover) . "\n}";
            }
            return;
        }
        if ($innerLeftover !== []) {
            if ($isDialect) {
                $this->recordFinding('moved_to_leftover', $label);
            }
            $leftoverOut[] = $label . " {\n" . implode("\n", $innerLeftover) . "\n}";
        }
    }

    /**
     * @return array{0: list<string>, 1: bool, 2: bool, 3: int, 4: bool}
     */
    private function parseRuleBody(CssTokenizer $tokenizer, int $depth, bool $insideScopedRule = false): array
    {
        $items = [];
        $hasNested = false;
        $hadDecls = false;
        $keptDecls = 0;
        $hasExtUrl = false;

        while (($tok = $tokenizer->peek()) !== null) {
            $tokType = $tok['type'];
            if ($tokType === CssTokenizer::T_WS) {
                $tokenizer->next();
                continue;
            }
            if ($tokType === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                break;
            }
            if ($this->consumeTrivia($tokenizer)) {
                continue;
            }
            if ($tokType === CssTokenizer::T_AT) {
                $hasNested = true;
                $uD = [];
                $uI = [];
                $nestedOut = [];
                $this->parseStatement($tokenizer, false, $depth, $uD, $uI, $nestedOut, $insideScopedRule);
                array_push($items, ...$nestedOut);
                continue;
            }

            $prefix = [];
            if ($tok['type'] === CssTokenizer::T_IDENT && str_starts_with($tok['value'], '--')) {
                $propToken = $tokenizer->next();
                $wsAfter = [];
                while (($p = $tokenizer->peek()) !== null && $p['type'] === CssTokenizer::T_WS) {
                    $wsAfter[] = $tokenizer->next();
                }
                $nextTok = $tokenizer->peek();
                if ($nextTok !== null && $nextTok['type'] === CssTokenizer::T_COLON) {
                    $tokenizer->next();
                    $valTokens = $this->readCustomPropertyValue($tokenizer, $depth);
                    $hadDecls = true;
                    $propName = trim($propToken['raw']);
                    $valText = trim($this->joinTokenField($valTokens, 'raw'));
                    if ($this->tokensContainUnsafeCss($valTokens, true)) {
                        $this->recordFinding('stripped_unsafe_css', $propName . ': ' . $valText);
                        continue;
                    }
                    if ($this->tokensContainExternalUrl($valTokens)) {
                        $hasExtUrl = true;
                    }
                    $items[] = $propName . ': ' . $valText . ';';
                    $keptDecls++;
                    continue;
                }
                $prefix = array_merge([$propToken], $wsAfter);
            }

            [$stmtTokens, $delim] = $this->readPreludeTokens($tokenizer);
            $allTokens = $prefix === [] ? $stmtTokens : array_merge($prefix, $stmtTokens);

            if ($delim === CssTokenizer::T_LBRACE) {
                $tokenizer->next();
                $hasNested = true;
                $this->incrementRuleCount();
                $this->assertNestingDepth($depth + 1);

                $nestedSel = trim($this->joinTokenField($allTokens, 'raw'));
                $nestedUnsafe = $nestedSel === '' || $this->isUnsafeSelectorTokens($allTokens);
                if (!$nestedUnsafe && $this->runRequiredPrefix !== null) {
                    $this->validateSelectorListPrefix($allTokens, $this->runRequiredPrefix, $insideScopedRule);
                }
                [$nItems, $nNested, $nHad, $nKept, $nExt] = $this->parseRuleBody($tokenizer, $depth + 1, $insideScopedRule);

                if ($nestedUnsafe) {
                    if ($nestedSel !== '') {
                        $this->recordFinding('stripped_unsafe_css', $nestedSel);
                    }
                } elseif (!($nHad && $nKept === 0) && $nItems !== []) {
                    if ($nExt && $this->selectorHasAttributeValueMatcher($allTokens)) {
                        $this->recordFinding('css_attr_selector_external_url', $nestedSel);
                    }
                    $items[] = $nNested ? $nestedSel . " {\n" . implode("\n", $nItems) . "\n}" : $nestedSel . ' { ' . implode(' ', $nItems) . ' }';
                }
                continue;
            }

            if ($delim === CssTokenizer::T_SEMI) {
                $tokenizer->next();
            }
            $decl = $this->scrubDeclarationTokens($allTokens, $hadDecls, $hasExtUrl);
            if ($decl !== null) {
                $items[] = $decl;
                $keptDecls++;
            }
            if ($delim === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                break;
            }
        }

        return [$items, $hasNested, $hadDecls, $keptDecls, $hasExtUrl];
    }

    /**
     * @return list<string>
     */
    private function parseKeyframesBlock(CssTokenizer $tokenizer, int $depth): array
    {
        $steps = [];
        while (($tok = $tokenizer->peek()) !== null) {
            if ($tok['type'] === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                break;
            }
            if ($this->consumeTrivia($tokenizer)) {
                continue;
            }
            $this->incrementRuleCount();
            [$stepTokens, $delim] = $this->readPreludeTokens($tokenizer);
            if ($delim !== CssTokenizer::T_LBRACE) {
                if ($delim === CssTokenizer::T_SEMI) {
                    $tokenizer->next();
                }
                continue;
            }
            $tokenizer->next();
            $stepSelector = trim($this->joinTokenField($stepTokens, 'raw'));
            [$items, $hasNested, $hadDecls, $keptDecls] = $this->parseRuleBody($tokenizer, $depth, true);

            if ($hasNested || !$this->isValidKeyframeSelector($stepSelector)) {
                $this->recordFinding('stripped_malformed_css', $stepSelector);
                continue;
            }
            if (!($hadDecls && $keptDecls === 0)) {
                $steps[] = $stepSelector . ' { ' . implode(' ', $items) . ' }';
            }
        }
        return $steps;
    }

    private function isValidKeyframeSelector(string $selector): bool
    {
        if ($selector === '') {
            return false;
        }
        foreach (explode(',', $selector) as $part) {
            if (preg_match('/^(?:from|to|(?:\d+(?:\.\d+)?|\.\d+)%)$/i', trim($part)) !== 1) {
                return false;
            }
        }
        return true;
    }

    private function consumeTrivia(CssTokenizer $tokenizer): bool
    {
        $tok = $tokenizer->peek();
        if ($tok === null) {
            return false;
        }
        $type = $tok['type'];
        if ($type === CssTokenizer::T_WS || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_CDC) {
            $tokenizer->next();
            return true;
        }
        if ($type === CssTokenizer::T_CDO) {
            $tokenizer->next();
            $this->recordFinding('stripped_html_comment_opener', '<!--');
            return true;
        }
        return false;
    }

    /**
     * @return list<array{type: string, raw: string, value: string}>
     */
    private function readCustomPropertyValue(CssTokenizer $tokenizer, int $baseDepth): array
    {
        $tokens = [];
        $brace = 0;
        $paren = 0;
        $bracket = 0;

        while (($tok = $tokenizer->peek()) !== null) {
            $type = $tok['type'];
            if ($brace === 0 && $paren === 0 && $bracket === 0) {
                if ($type === CssTokenizer::T_SEMI) {
                    $tokenizer->next();
                    break;
                }
                if ($type === CssTokenizer::T_RBRACE) {
                    break;
                }
            }
            $tokenizer->next();
            if ($type === CssTokenizer::T_LBRACE) {
                $brace++;
                $this->assertNestingDepth($baseDepth + $brace);
            } elseif ($type === CssTokenizer::T_RBRACE && $brace > 0) {
                $brace--;
            } else {
                $this->trackDelimiters($type, $paren, $bracket);
            }
            $tokens[] = $tok;
        }
        return $tokens;
    }

    /**
     * @return array{0: list<array{type: string, raw: string, value: string}>, 1: string}
     */
    private function readPreludeTokens(CssTokenizer $tokenizer): array
    {
        $tokens = [];
        $paren = 0;
        $bracket = 0;

        while (($tok = $tokenizer->next()) !== null) {
            $type = $tok['type'];
            if ($paren === 0 && $bracket === 0 && ($type === CssTokenizer::T_LBRACE || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_RBRACE)) {
                $tokenizer->unread($tok);
                return [$tokens, $type];
            }
            if ($type === CssTokenizer::T_LPAREN || $type === CssTokenizer::T_FUNCTION) {
                $paren++;
            } elseif ($type === CssTokenizer::T_RPAREN && $paren > 0) {
                $paren--;
            } elseif ($type === CssTokenizer::T_LBRACKET) {
                $bracket++;
            } elseif ($type === CssTokenizer::T_RBRACKET && $bracket > 0) {
                $bracket--;
            }
            $tokens[] = $tok;
        }
        return [$tokens, ''];
    }

    private function trackDelimiters(string $type, int &$paren, int &$bracket): void
    {
        if ($type === CssTokenizer::T_LPAREN || $type === CssTokenizer::T_FUNCTION) {
            $paren++;
        } elseif ($type === CssTokenizer::T_RPAREN && $paren > 0) {
            $paren--;
        } elseif ($type === CssTokenizer::T_LBRACKET) {
            $bracket++;
        } elseif ($type === CssTokenizer::T_RBRACKET && $bracket > 0) {
            $bracket--;
        }
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function scrubDeclarationTokens(array $tokens, bool &$hadDecls, bool &$hasExtUrl): ?string
    {
        $colonIdx = null;
        $count = count($tokens);
        // Fast path: standard `prop: value` declaration (99%+ of CSS declarations).
        if ($count >= 2 && $tokens[0]['type'] === CssTokenizer::T_IDENT && $tokens[1]['type'] === CssTokenizer::T_COLON) {
            $colonIdx = 1;
        } else {
            $paren = 0;
            $bracket = 0;
            for ($idx = 0; $idx < $count; $idx++) {
                $type = $tokens[$idx]['type'];
                if ($type === CssTokenizer::T_COLON && $paren === 0 && $bracket === 0) {
                    $colonIdx = $idx;
                    break;
                }
                if ($type === CssTokenizer::T_LPAREN || $type === CssTokenizer::T_FUNCTION) {
                    $paren++;
                } elseif ($type === CssTokenizer::T_RPAREN && $paren > 0) {
                    $paren--;
                } elseif ($type === CssTokenizer::T_LBRACKET) {
                    $bracket++;
                } elseif ($type === CssTokenizer::T_RBRACKET && $bracket > 0) {
                    $bracket--;
                }
            }
        }
        if ($colonIdx === null) {
            return null;
        }

        $propRaw = '';
        $propDecoded = '';
        $propUnsafe = false;
        if ($colonIdx === 1 && $tokens[0]['type'] === CssTokenizer::T_IDENT) {
            $propRaw = $tokens[0]['raw'];
            $propDecoded = strtolower($tokens[0]['value']);
        } else {
            $propTokens = array_slice($tokens, 0, $colonIdx);
            $propRaw = trim($this->joinTokenField($propTokens, 'raw'));
            if ($propRaw === '') {
                return null;
            }
            $propDecoded = strtolower(trim($this->joinTokenField($propTokens, 'value')));
            $propUnsafe = $this->tokensContainUnsafeCss($propTokens, false);
        }
        if ($propRaw === '') {
            return null;
        }

        $hadDecls = true;
        $valStart = $colonIdx + 1;
        $allowSafeSvgDataUrl = isset(self::SVG_DATA_URL_IMAGE_PROPERTIES[$propDecoded]);
        $valHasExtUrl = false;
        $valRawBuf = '';

        if (
            $propDecoded === 'behavior'
            || $propDecoded === '-moz-binding'
            || $propUnsafe
            || $this->tokensContainUnsafeCss($tokens, true, $allowSafeSvgDataUrl, $valHasExtUrl, $valStart, $valRawBuf)
        ) {
            $valRaw = trim($this->joinTokenSliceField($tokens, $valStart, $count, 'raw'));
            $this->recordFinding('stripped_unsafe_css', $propRaw . ': ' . $valRaw);
            return null;
        }
        $valRaw = trim($valRawBuf);
        if ($valHasExtUrl) {
            $hasExtUrl = true;
        }
        return $propRaw . ': ' . $valRaw . ';';
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function tokensContainUnsafeCss(
        array $tokens,
        bool $isDeclValue,
        bool $allowSafeSvgDataUrl = false,
        ?bool &$hasExternalUrl = null,
        int $startIdx = 0,
        ?string &$rawOut = null
    ): bool {
        $collectRaw = $rawOut !== null;
        $buf = '';
        for ($i = $startIdx, $count = count($tokens); $i < $count; $i++) {
            $tok = $tokens[$i];
            if ($collectRaw) {
                $buf .= $tok['raw'];
            }
            $type = $tok['type'];
            if ($type === CssTokenizer::T_IDENT) {
                $lower = strtolower($tok['value']);
                $kind = self::UNSAFE_CSS_IDENTS[$lower] ?? 0;
                if ($kind !== 0) {
                    $next = $this->nextNonWsToken($tokens, $i + 1);
                    if ($kind === 1 && ($next['type'] ?? null) === CssTokenizer::T_LPAREN) {
                        return true;
                    }
                    if ($kind === 2 && ($next['type'] ?? null) === CssTokenizer::T_COLON) {
                        return true;
                    }
                    if ($kind === 3 && $isDeclValue && ($next['type'] ?? null) === CssTokenizer::T_COLON) {
                        return true;
                    }
                }
                continue;
            }
            if ($type === CssTokenizer::T_BAD_URL || $type === CssTokenizer::T_BAD_STRING) {
                return true;
            }
            if ($type === CssTokenizer::T_URL) {
                if (str_contains($tok['value'], '/*') || !$this->isAllowedUrl($tok['value'], false, $allowSafeSvgDataUrl)) {
                    return true;
                }
                if ($hasExternalUrl !== null && !$hasExternalUrl && $this->isExternalOriginUrl($tok['value'])) {
                    $hasExternalUrl = true;
                }
            } elseif ($type === CssTokenizer::T_FUNCTION) {
                if ($tok['value'] === 'expression') {
                    return true;
                }
                if ($tok['value'] === 'url') {
                    $url = $this->extractFunctionUrlArg($tokens, $i);
                    if ($url === null || str_contains($url, '/*') || !$this->isAllowedUrl($url, false, $allowSafeSvgDataUrl)) {
                        return true;
                    }
                    if ($hasExternalUrl !== null && !$hasExternalUrl && $this->isExternalOriginUrl($url)) {
                        $hasExternalUrl = true;
                    }
                }
            }
        }
        if ($collectRaw) {
            $rawOut = $buf;
        }
        return false;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function extractFunctionUrlArg(array $tokens, int $funcIdx): ?string
    {
        $count = count($tokens);
        $i = $funcIdx + 1;
        while ($i < $count && $tokens[$i]['type'] === CssTokenizer::T_WS) {
            $i++;
        }
        if ($i >= $count || $tokens[$i]['type'] !== CssTokenizer::T_STRING) {
            return null;
        }
        $url = $tokens[$i]['value'];
        for ($i++; $i < $count; $i++) {
            if ($tokens[$i]['type'] === CssTokenizer::T_RPAREN) {
                return $url;
            }
            if ($tokens[$i]['type'] === CssTokenizer::T_BAD_STRING || $tokens[$i]['type'] === CssTokenizer::T_BAD_URL) {
                return null;
            }
        }
        return null;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function extractImportUrlFromTokens(array $tokens): ?string
    {
        foreach ($tokens as $idx => $tok) {
            if ($tok['type'] === CssTokenizer::T_WS) {
                continue;
            }
            if ($tok['type'] === CssTokenizer::T_STRING || $tok['type'] === CssTokenizer::T_URL) {
                return $tok['value'];
            }
            return ($tok['type'] === CssTokenizer::T_FUNCTION && $tok['value'] === 'url')
                ? $this->extractFunctionUrlArg($tokens, $idx)
                : null;
        }
        return null;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function isUnsafeSelectorTokens(array $tokens): bool
    {
        if ($this->tokensContainUnsafeCss($tokens, false)) {
            return true;
        }
        foreach ($tokens as $tok) {
            if ($tok['type'] === CssTokenizer::T_DELIM && $tok['raw'] === '<') {
                return true;
            }
        }
        return false;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function isValidDialectSelectorTokens(array $tokens): bool
    {
        $start = 0;
        $end = count($tokens) - 1;
        while ($start <= $end && $tokens[$start]['type'] === CssTokenizer::T_WS) {
            $start++;
        }
        while ($end >= $start && $tokens[$end]['type'] === CssTokenizer::T_WS) {
            $end--;
        }
        $trimmed = $start > $end ? [] : array_slice($tokens, $start, $end - $start + 1);
        $count = count($trimmed);
        if ($count < 2 || $trimmed[0]['raw'] !== '.' || $trimmed[1]['type'] !== CssTokenizer::T_IDENT || $trimmed[1]['raw'] === '') {
            return false;
        }

        $paren = 0;
        $bracket = 0;
        foreach ($trimmed as $tok) {
            if ($tok['type'] === CssTokenizer::T_COMMA && $paren === 0 && $bracket === 0) {
                return false;
            }
            $this->trackDelimiters($tok['type'], $paren, $bracket);
        }

        if ($count === 2) {
            return true;
        }
        $nextCh = $trimmed[2]['raw'] !== '' ? $trimmed[2]['raw'][0] : '';
        return $trimmed[2]['type'] === CssTokenizer::T_WS || str_contains(':. [>+~', $nextCh);
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function selectorHasAttributeValueMatcher(array $tokens): bool
    {
        $inBracket = 0;
        foreach ($tokens as $tok) {
            if ($tok['type'] === CssTokenizer::T_LBRACKET) {
                $inBracket++;
            } elseif ($tok['type'] === CssTokenizer::T_RBRACKET && $inBracket > 0) {
                $inBracket--;
            } elseif ($inBracket > 0 && $tok['type'] === CssTokenizer::T_DELIM && $tok['raw'] === '=') {
                return true;
            }
        }
        return false;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function tokensContainExternalUrl(array $tokens): bool
    {
        foreach ($tokens as $idx => $tok) {
            if ($tok['type'] === CssTokenizer::T_URL && $this->isExternalOriginUrl($tok['value'])) {
                return true;
            }
            if ($tok['type'] === CssTokenizer::T_FUNCTION && $tok['value'] === 'url') {
                $url = $this->extractFunctionUrlArg($tokens, $idx);
                if ($url !== null && $this->isExternalOriginUrl($url)) {
                    return true;
                }
            }
        }
        return false;
    }

    private function matchAllowedMediaBreakpoint(string $prelude): ?int
    {
        $q = preg_replace('/\s+/', ' ', strtolower(trim($prelude))) ?? '';
        $q = preg_replace('/^only\s+/', '', $q) ?? '';
        $q = preg_replace('/^(?:screen|all)\s+and\s+/', '', $q) ?? '';

        $min = null;
        $max = null;
        $rest = preg_replace_callback('/\(\s*min-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)/', static function (array $m) use (&$min): string {
            $min = (int) round((float) $m[1]);
            return '';
        }, $q, 1) ?? '';
        $rest = preg_replace_callback('/\(\s*max-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)/', static function (array $m) use (&$max): string {
            $max = (int) round((float) $m[1]);
            return '';
        }, $rest, 1) ?? '';

        $rest = trim((string) preg_replace('/\band\b/', '', $rest));
        return ($rest === '' && $min === null && $max !== null && in_array($max, $this->runBreakpoints, true)) ? $max : null;
    }

    private function finalizeCssOutput(string $css): string
    {
        $css = trim($css);
        if ($css === '') {
            return '';
        }
        if (stripos($css, '<![CDATA[') !== false || str_contains($css, ']]>')) {
            throw new InvalidArgumentException(esc_html__('CSS output contained forbidden CDATA markers.', 'oxygen-html-converter'));
        }
        if (str_contains($css, '</')) {
            $this->recordFinding('escaped_css_style_close', '</', substr_count($css, '</'));
            $css = str_replace('</', '\\3c /', $css);
        }
        return $css;
    }

    /**
     * Validate that every class in a CSS selector list starts with `$prefix`, and
     * that every top-level complex selector is scoped to a prefixed class (unless
     * nested inside an already-scoped style rule).
     *
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function validateSelectorListPrefix(array $tokens, string $prefix, bool $insideScopedRule): void
    {
        $count = count($tokens);
        if ($count === 0) {
            return;
        }

        // Fast path for single class selector `.ohc-...` (with optional surrounding whitespace).
        $start = 0;
        $end = $count - 1;
        while ($start <= $end && $tokens[$start]['type'] === CssTokenizer::T_WS) {
            $start++;
        }
        while ($end >= $start && $tokens[$end]['type'] === CssTokenizer::T_WS) {
            $end--;
        }
        if (
            !$insideScopedRule
            && ($end - $start) === 1
            && $tokens[$start]['type'] === CssTokenizer::T_DELIM
            && $tokens[$start]['raw'] === '.'
            && $tokens[$end]['type'] === CssTokenizer::T_IDENT
            && str_starts_with($tokens[$end]['value'], $prefix)
        ) {
            return;
        }

        $paren = 0;
        $bracket = 0;
        $partStart = 0;
        $partHasPrefixedClass = false;
        $partHasBadClass = false;

        for ($i = 0; $i <= $count; $i++) {
            $isBoundary = ($i === $count)
                || ($paren === 0 && $bracket === 0 && $tokens[$i]['type'] === CssTokenizer::T_COMMA);

            if ($isBoundary) {
                if (!$insideScopedRule && !$partHasPrefixedClass && !$partHasBadClass && $i > $partStart) {
                    $rawPart = trim($this->joinTokenSliceField($tokens, $partStart, $i, 'raw'));
                    if ($rawPart !== '') {
                        $this->prefixOffenders['CSS selector "' . $rawPart . '"'] = true;
                    }
                }
                $partStart = $i + 1;
                $partHasPrefixedClass = false;
                $partHasBadClass = false;
                continue;
            }

            $tok = $tokens[$i];
            $type = $tok['type'];
            $this->trackDelimiters($type, $paren, $bracket);

            if ($bracket === 0 && $type === CssTokenizer::T_DELIM && $tok['raw'] === '.' && $i + 1 < $count && $tokens[$i + 1]['type'] === CssTokenizer::T_IDENT) {
                $className = $tokens[$i + 1]['value'];
                if (str_starts_with($className, $prefix)) {
                    if ($paren === 0) {
                        $partHasPrefixedClass = true;
                    }
                } else {
                    $partHasBadClass = true;
                    $this->prefixOffenders['CSS class ".' . $className . '"'] = true;
                }
            }
        }
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function extractKeyframeNameFromTokens(array $tokens): string
    {
        foreach ($tokens as $tok) {
            if ($tok['type'] === CssTokenizer::T_WS) {
                continue;
            }
            if ($tok['type'] === CssTokenizer::T_IDENT || $tok['type'] === CssTokenizer::T_STRING) {
                return $tok['value'];
            }
            break;
        }
        return '';
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function joinTokenField(array $tokens, string $field): string
    {
        $out = '';
        foreach ($tokens as $tok) {
            $out .= $tok[$field];
        }
        return $out;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function joinTokenSliceField(array $tokens, int $start, int $endExclusive, string $field): string
    {
        $out = '';
        for ($i = $start; $i < $endExclusive; $i++) {
            $out .= $tokens[$i][$field];
        }
        return $out;
    }

    private function incrementRuleCount(): void
    {
        if (++$this->runRuleCount > $this->runMaxRules) {
            throw new InvalidArgumentException(
                esc_html(
                    sprintf(
                        /* translators: %d: maximum allowed CSS rule count. */
                        __('CSS rule count exceeds maximum allowed limit (%d).', 'oxygen-html-converter'),
                        $this->runMaxRules
                    )
                )
            );
        }
    }

    private function assertNestingDepth(int $depth): void
    {
        if ($depth > $this->runMaxDepth) {
            throw new InvalidArgumentException(
                esc_html(
                    sprintf(
                        /* translators: %d: maximum allowed CSS nesting depth. */
                        __('CSS nesting depth exceeds maximum allowed depth (%d).', 'oxygen-html-converter'),
                        $this->runMaxDepth
                    )
                )
            );
        }
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     * @return array{type: string, raw: string, value: string}|null
     */
    private function nextNonWsToken(array $tokens, int $startIdx): ?array
    {
        for ($i = $startIdx, $count = count($tokens); $i < $count; $i++) {
            if ($tokens[$i]['type'] !== CssTokenizer::T_WS) {
                return $tokens[$i];
            }
        }
        return null;
    }

    private function getAttributeCaseInsensitive(DOMElement $element, string $targetLowerName): ?string
    {
        if (!$element->hasAttributes()) {
            return null;
        }
        foreach ($element->attributes as $attr) {
            if (strtolower($attr->nodeName) === $targetLowerName) {
                return $attr->value;
            }
        }
        return null;
    }

    /**
     * @param array<int, mixed> $widths
     * @return list<int>
     */
    private function normalizeBreakpoints(array $widths): array
    {
        $normalized = [];
        foreach ($widths as $w) {
            if (is_int($w) && $w > 0) {
                $normalized[$w] = $w;
            }
        }
        if ($normalized === []) {
            return self::DEFAULT_ALLOWED_BREAKPOINTS;
        }
        $values = array_values($normalized);
        rsort($values, SORT_NUMERIC);
        return $values;
    }

    private function recordFinding(string $type, string $sample, int $increment = 1): void
    {
        if (!isset($this->findings[$type])) {
            $clean = preg_replace('/\s+/', ' ', trim(str_replace("\0", '', $sample)));
            $clean = is_string($clean) ? $clean : '';
            if (strlen($clean) > self::MAX_SAMPLE_LENGTH) {
                $clean = substr($clean, 0, self::MAX_SAMPLE_LENGTH - 3) . '...';
            }
            $this->findings[$type] = ['count' => 0, 'sample' => $clean];
        }
        $this->findings[$type]['count'] += $increment;
    }
}
