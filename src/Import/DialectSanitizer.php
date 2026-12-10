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
 * CSS `src()`, CSS `image-set()`/`-webkit-image-set()`, CSS `@import`, and SVG `style` attributes):
 * - Protocol-relative URLs (`//host/...`) are normalised to `https://host/...`
 *   before all checks and emitted with explicit `https://`.
 * - Allowed: `https:` (with host), root-relative `/...` and relative paths
 *   (no scheme before `/`, `?`, `#`), `#fragment`, `mailto:`, `tel:`, and `data:`
 *   strictly for raster images or fonts (`image/png|jpeg|gif|webp|avif`, `font/*`,
 *   `application/font-*`, never `+xml`/`svg`/`html`).
 * - CSS `@import` is allowed ONLY over `https:` for an allowlist of web-font
 *   stylesheet hosts (`fonts.googleapis.com`, `fonts.bunny.net`, `use.typekit.net`,
 *   `rsms.me/inter`; filterable via `oxy_html_converter_allowed_import_hosts`).
 *   Any other `@import` is stripped with a `stripped_disallowed_import` finding.
 * - `data:image/svg+xml` (UTF-8 or base64) is allowed ONLY inside CSS `url()` or
 *   `image-set()` of image-valued properties (`background`, `background-image`,
 *   `mask`, `mask-image`, `list-style-image`, `border-image`, `content`, `cursor`,
 *   and vendor mask equivalents) and on HTML `<img src>` attributes after decoding
 *   and verifying the SVG contains no `<script>`, `on*=` handlers, `javascript:`,
 *   `<foreignObject>`, DTD/ENTITY/CDATA, `<?xml-stylesheet`, dangerous SMIL,
 *   nested `data:` URIs, or external `href`/`xlink:href`/CSS `url()` references.
 *   It remains rejected on all other HTML attributes (e.g. `<a href>`, `<iframe src>`,
 *   `<source src>`, `srcset`), non-image CSS properties, and SVG `style` attributes.
 * - Stripping or neutralising a disallowed `<img src>` always emits a
 *   `removed_image_src` finding so the import report surfaces the removed source.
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

    /** @var list<string> */
    public const DEFAULT_ALLOWED_IMPORT_HOSTS = [
        'fonts.googleapis.com',
        'fonts.bunny.net',
        'use.typekit.net',
        'rsms.me/inter',
    ];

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

    /** @var array<string, true> First bytes of UNSAFE_CSS_IDENTS (case-insensitive) for fast bailout. */
    private const UNSAFE_IDENT_FIRST_CHARS = [
        'e' => true, 'E' => true,
        'u' => true, 'U' => true,
        'b' => true, 'B' => true,
        '-' => true,
        'j' => true, 'J' => true,
        'v' => true, 'V' => true,
    ];

    /** @var array<string, true> Delimiters that can fuse without an intervening comment. */
    private const ALWAYS_FUSING_DELIMS = [
        '/' => true,
        '*' => true,
        '@' => true,
        '-' => true,
        '\\' => true,
    ];
    /** @var array<string, true> CSS functions whose bare string / var() arguments are image URLs. */
    private const URL_IMAGE_FUNCTIONS = [
        'image-set' => true,
        '-webkit-image-set' => true,
        'image' => true,
        'cross-fade' => true,
        'element' => true,
    ];

    /** @var array<string, true> Nested group at-rules that inherit enclosing style rule selector context in CSS Nesting. */
    private const NESTING_INHERITING_AT_RULES = [
        'media' => true,
        'supports' => true,
        'container' => true,
        'layer' => true,
        'starting-style' => true,
    ];

    private const MAX_EXPANDED_SELECTOR_TOKENS = 4096;
    private const MAX_SELECTOR_RECURSION_DEPTH = 16;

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
    /** @var array<string, true> */
    private array $runCustomPropFailed = [];
    /** @var array<string, true> */
    private array $runCustomPropExternal = [];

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
        $this->runCustomPropFailed = [];
        $this->runCustomPropExternal = [];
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

            $this->indexCustomPropertiesInPayload($payload->css, $payload->leftoverCss);

            [$dialectRules, $movedImports, $movedOther] = $this->sanitizeCssInput($payload->css, true);
            [, $leftoverImports, $leftoverOther] = $this->sanitizeCssInput($payload->leftoverCss, false);

            if ($this->runRequiredPrefix !== null && $this->prefixOffenders !== []) {
                $this->throwPrefixViolation($this->runRequiredPrefix);
            }

            $sanitizedDialectCss = $this->finalizeCssOutput(implode("\n", $dialectRules));
            $leftoverRules = array_merge($leftoverImports, $movedImports, $leftoverOther, $movedOther);
            $sanitizedLeftoverCss = $this->finalizeCssOutput(implode("\n", $leftoverRules));

            [$sanitizedDialectCss, $sanitizedLeftoverCss] = $this->verifyCssRoundTrip(
                $sanitizedDialectCss,
                $sanitizedLeftoverCss,
                $dialectRules,
                $leftoverRules
            );

            return new SanitizerResult($sanitizedHtml, $sanitizedDialectCss, $sanitizedLeftoverCss, $this->buildFindings());
        } finally {
            $this->findings = [];
            $this->prefixOffenders = [];
            $this->runCustomPropFailed = [];
            $this->runCustomPropExternal = [];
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
            $normalizedIframeSrc = $iframeSrc !== null ? $this->normalizeProtocolRelativeUrl($iframeSrc) : null;
            if (!$allowIframes || $normalizedIframeSrc === null || !$this->isStrictHttpsUrl($normalizedIframeSrc)) {
                $this->recordFinding('removed_iframe', $iframeSrc !== null ? '<iframe src="' . $iframeSrc . '">' : '<iframe>');
                $parent->removeChild($node);
                return;
            }
            if ($normalizedIframeSrc !== $iframeSrc) {
                $node->setAttribute('src', $normalizedIframeSrc);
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
                $normalized = $this->normalizeProtocolRelativeUrl($value);
                if (trim($value) !== '' && !$this->isAllowedUrl($normalized, false)) {
                    $element->removeAttribute($rawName);
                    $this->recordFinding('removed_attribute', 'formaction=' . $value);
                } elseif ($normalized !== $value) {
                    $element->setAttribute($rawName, $normalized);
                }
            } elseif ($name === 'style') {
                if (!$inSvg) {
                    $element->removeAttribute($rawName);
                    $this->recordFinding('removed_style_attribute', $value);
                } else {
                    $sanitizedStyle = $this->sanitizeSvgStyle($value);
                    if ($sanitizedStyle === null) {
                        $element->removeAttribute($rawName);
                        $this->recordFinding('removed_svg_style_attribute', $value);
                    } elseif ($sanitizedStyle !== $value) {
                        $element->setAttribute($rawName, $sanitizedStyle);
                    }
                }
            } elseif ($name === 'srcset') {
                [$clean, $removedCount, $badSample, $changed] = $this->sanitizeSrcset($value);
                if ($removedCount > 0) {
                    $this->recordFinding('neutralized_url', 'srcset=' . $badSample, $removedCount);
                }
                if ($removedCount > 0 || $changed) {
                    if ($clean === '') {
                        $element->removeAttribute($rawName);
                    } else {
                        $element->setAttribute($rawName, $clean);
                    }
                }
            } elseif (isset(self::URL_ATTRIBUTES[$name]) || $local === 'href' || $local === 'src') {
                $allowHttp = (!$inSvg && $tag === 'a' && $name === 'href');
                $isImgSrc = (!$inSvg && $tag === 'img' && $name === 'src');
                $normalized = $this->normalizeProtocolRelativeUrl($value);
                if (trim($value) !== '' && !$this->isAllowedUrl($normalized, $allowHttp, $isImgSrc)) {
                    if ($isImgSrc) {
                        $this->recordFinding('removed_image_src', 'src=' . $value);
                    } else {
                        $this->recordFinding('neutralized_url', $name . '=' . $value);
                    }
                    if ($allowHttp) {
                        $element->setAttribute($rawName, '#');
                    } else {
                        $element->removeAttribute($rawName);
                    }
                } else {
                    if ($normalized !== $value) {
                        $element->setAttribute($rawName, $normalized);
                    }
                    if ($tag === 'form' && $name === 'action' && $this->isExternalOriginUrl($normalized)) {
                        $this->recordFinding('external_form_action', $normalized);
                    }
                }
            }
        }
    }

    /**
     * @return array{0: string, 1: int, 2: string, 3: bool}
     */
    private function sanitizeSrcset(string $srcset): array
    {
        $kept = [];
        $removed = 0;
        $firstBad = '';
        $changed = false;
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
            $normalizedUrl = $this->normalizeProtocolRelativeUrl($urlToken);
            if (!$this->isAllowedUrl($normalizedUrl, false)) {
                $removed++;
                $firstBad = $firstBad === '' ? $urlToken : $firstBad;
                continue;
            }
            if ($normalizedUrl !== $urlToken) {
                $changed = true;
            }
            $kept[] = $desc !== '' ? $normalizedUrl . ' ' . $desc : $normalizedUrl;
        }

        return [implode(', ', $kept), $removed, $firstBad, $changed];
    }

    private function normalizeProtocolRelativeUrl(string $rawUrl): string
    {
        $trimmed = trim($rawUrl);
        if (str_starts_with($trimmed, '//')) {
            return 'https:' . $trimmed;
        }
        return $rawUrl;
    }

    private function isAllowedUrl(
        string $rawUrl,
        bool $allowHttp,
        bool $allowSafeSvgDataUrl = false,
        bool $decodeHtmlEntities = true
    ): bool {
        $normalized = $this->normalizeProtocolRelativeUrl($rawUrl);
        $decoded = $decodeHtmlEntities ? $this->decodeHtmlEntitiesDeep($normalized) : $normalized;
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
        if (str_starts_with($trimmed, '/')) {
            return !str_starts_with($trimmed, '//') && !str_starts_with($trimmed, '/\\');
        }

        if (preg_match('/^([a-z][a-z0-9+.-]*):/i', $lowerCompact, $m) === 1) {
            return match ($m[1]) {
                'https' => $this->hasSchemeWithHost($trimmed, 'https'),
                'http' => $allowHttp && $this->hasSchemeWithHost($trimmed, 'http'),
                'mailto', 'tel' => str_starts_with(strtolower($trimmed), $m[1] . ':'),
                'data' => $this->isAllowedDataUrl($lowerCompact)
                    || ($allowSafeSvgDataUrl && $this->isAllowedSvgDataUrl($decodeHtmlEntities ? trim($normalized) : $trimmed)),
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
        if (preg_match('/[\x00-\x1F\x7F]/', $url) === 1) {
            return false;
        }
        $parts = parse_url($url);
        if (!is_array($parts) || strtolower((string) ($parts['scheme'] ?? '')) !== $scheme) {
            return false;
        }
        $host = trim((string) ($parts['host'] ?? ''));
        if ($host === '' || preg_match('/[\s\\\\"\'<>]/', $host) === 1) {
            return false;
        }
        return preg_match('/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i', $host) === 1
            || preg_match('/^\[[0-9a-f:]+\]$/i', $host) === 1;
    }

    /**
     * @return list<string>
     */
    private function getAllowedImportHosts(): array
    {
        $hosts = self::DEFAULT_ALLOWED_IMPORT_HOSTS;
        if (function_exists('apply_filters')) {
            $filtered = apply_filters('oxy_html_converter_allowed_import_hosts', $hosts);
            if (is_array($filtered)) {
                $hosts = $filtered;
            }
        }

        $out = [];
        foreach ($hosts as $entry) {
            if (!is_string($entry)) {
                continue;
            }
            $clean = strtolower(trim($entry));
            $clean = preg_replace('#^(?:https?://|//)#', '', $clean) ?? $clean;
            $clean = rtrim($clean, '/');
            if ($clean !== '') {
                $out[] = $clean;
            }
        }
        return array_values(array_unique($out));
    }

    private function isAllowedImportUrl(string $rawUrl): bool
    {
        $normalized = trim($this->normalizeProtocolRelativeUrl($rawUrl));
        if (!$this->isStrictHttpsUrl($normalized, false)) {
            return false;
        }
        $parts = parse_url($normalized);
        if (!is_array($parts) || isset($parts['user']) || isset($parts['pass'])) {
            return false;
        }
        if (isset($parts['port']) && (int) $parts['port'] !== 443) {
            return false;
        }
        $host = strtolower(trim((string) ($parts['host'] ?? '')));
        if ($host === '') {
            return false;
        }
        $normalizedPath = $this->normalizeAndValidateImportPath((string) ($parts['path'] ?? ''));
        if ($normalizedPath === null) {
            return false;
        }
        $lowerPath = strtolower($normalizedPath);

        foreach ($this->getAllowedImportHosts() as $allowed) {
            $slashPos = strpos($allowed, '/');
            if ($slashPos === false) {
                if ($host === $allowed) {
                    return true;
                }
                continue;
            }
            $allowedHost = substr($allowed, 0, $slashPos);
            $allowedPath = substr($allowed, $slashPos);
            if ($host === $allowedHost && ($lowerPath === $allowedPath || str_starts_with($lowerPath, $allowedPath . '/'))) {
                return true;
            }
        }
        return false;
    }

    /**
     * Validate and normalise an `@import` URL path before matching against the host/path allowlist.
     * Rejects literal and percent-encoded backslashes, encoded slashes, control bytes, and `.`/`..`
     * dot segments (including multi-encoded forms such as `%2e%2e` or `%252e%252e`).
     */
    private function normalizeAndValidateImportPath(string $rawPath): ?string
    {
        $current = $rawPath;
        for ($round = 0; $round < 3; $round++) {
            if (
                str_contains($current, '\\')
                || preg_match('/[\x00-\x1F\x7F]/', $current) === 1
                || preg_match('/%(?:2f|5c|00)/i', $current) === 1
                || preg_match('#(?:^|/)\.\.?(?:/|$)#', $current) === 1
            ) {
                return null;
            }
            $decoded = rawurldecode($current);
            if ($decoded === $current) {
                break;
            }
            $current = $decoded;
        }
        if (
            str_contains($current, '\\')
            || preg_match('/[\x00-\x1F\x7F]/', $current) === 1
            || preg_match('#(?:^|/)\.\.?(?:/|$)#', $current) === 1
        ) {
            return null;
        }

        $collapsed = preg_replace('#/+#', '/', $current);
        return is_string($collapsed) ? $collapsed : null;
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
     * Validate a `data:image/svg+xml` URI strictly for CSS image-valued properties
     * and HTML `<img src>` attributes.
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
        $fnStack = [];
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
                $fn = strtolower($tok['value']);
                if ($fn === 'var' && $this->isInsideUrlImageFunction($fnStack)) {
                    return false;
                }
                $fnStack[] = $fn;
                if ($fn === 'expression') {
                    return false;
                }
                if ($fn === 'url' || $fn === 'src') {
                    $url = $this->extractFunctionUrlArg($tokens, $i);
                    if ($url === null || !$this->isSvgFragmentReference($url)) {
                        return false;
                    }
                }
            } elseif ($type === CssTokenizer::T_LPAREN) {
                $fnStack[] = '';
            } elseif ($type === CssTokenizer::T_RPAREN) {
                array_pop($fnStack);
            } elseif ($type === CssTokenizer::T_STRING) {
                if ($this->isInsideUrlImageFunction($fnStack)) {
                    if (!$this->isSvgFragmentReference($tok['value'])) {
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

    private function isStrictHttpsUrl(string $rawUrl, bool $decodeHtmlEntities = true): bool
    {
        $trimmed = trim($decodeHtmlEntities ? $this->decodeHtmlEntitiesDeep($rawUrl) : $rawUrl);
        return $trimmed !== '' && preg_match('/[\x00-\x20\x7F]/', $trimmed) !== 1 && $this->hasSchemeWithHost($trimmed, 'https');
    }

    private function isSvgFragmentReference(string $rawHref): bool
    {
        $decoded = trim($this->decodeHtmlEntitiesDeep($rawHref));
        return $decoded !== '' && preg_match('/[\x00-\x20\x7F]/', $decoded) !== 1 && preg_match('/^#[^\s#]+$/', $decoded) === 1;
    }

    private function isExternalOriginUrl(string $rawUrl, bool $decodeHtmlEntities = true): bool
    {
        $lower = strtolower(trim($decodeHtmlEntities ? $this->decodeHtmlEntitiesDeep($rawUrl) : $rawUrl));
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

    private function sanitizeSvgStyle(string $style): ?string
    {
        if (stripos($style, '<![CDATA[') !== false || str_contains($style, ']]>')) {
            return null;
        }
        $tokens = CssTokenizer::tokenizeAll(str_replace("\0", '', $style));
        foreach ($tokens as $tok) {
            if ($tok['type'] === CssTokenizer::T_AT) {
                return null;
            }
        }

        $out = '';
        $declTokens = [];
        $paren = 0;
        $bracket = 0;
        $brace = 0;

        $flushDecl = function (array $seg) use (&$out): bool {
            if ($seg === []) {
                return true;
            }
            $firstIdx = 0;
            $segCount = count($seg);
            while ($firstIdx < $segCount && $seg[$firstIdx]['type'] === CssTokenizer::T_WS) {
                $firstIdx++;
            }
            $isCustomProp = false;
            $valStart = 0;
            if ($firstIdx < $segCount && $seg[$firstIdx]['type'] === CssTokenizer::T_IDENT && str_starts_with($seg[$firstIdx]['value'], '--')) {
                $nextIdx = $firstIdx + 1;
                while ($nextIdx < $segCount && $seg[$nextIdx]['type'] === CssTokenizer::T_WS) {
                    $nextIdx++;
                }
                if ($nextIdx < $segCount && $seg[$nextIdx]['type'] === CssTokenizer::T_COLON) {
                    $isCustomProp = true;
                    $valStart = $nextIdx + 1;
                }
            }

            $normalized = '';
            $unusedExt = null;
            if ($isCustomProp) {
                if (!CssTokenizer::isValidCssIdentToken($seg[$firstIdx]) || $this->tokensContainUnsafeCss($seg, true, false, $unusedExt, $valStart, $normalized, true)) {
                    return false;
                }
                $declOut = CssTokenizer::serializeTokens($seg, 0, $valStart) . $normalized;
                if (CssTokenizer::containsCommentDelimiterOutsideStrings($declOut)) {
                    return false;
                }
                $out .= $declOut;
                return true;
            }
            if ($this->tokensContainUnsafeCss($seg, true, false, $unusedExt, 0, $normalized)) {
                return false;
            }
            if (CssTokenizer::containsCommentDelimiterOutsideStrings($normalized)) {
                return false;
            }
            $out .= $normalized;
            return true;
        };

        foreach ($tokens as $tok) {
            $type = $tok['type'];
            if ($paren === 0 && $bracket === 0 && $brace === 0 && $type === CssTokenizer::T_SEMI) {
                if (!$flushDecl($declTokens)) {
                    return null;
                }
                $declTokens = [];
                $out .= $tok['raw'];
                continue;
            }
            if ($type === CssTokenizer::T_LBRACE) {
                $brace++;
            } elseif ($type === CssTokenizer::T_RBRACE && $brace > 0) {
                $brace--;
            } else {
                $this->trackDelimiters($type, $paren, $bracket);
            }
            $declTokens[] = $tok;
        }
        if (!$flushDecl($declTokens)) {
            return null;
        }
        if (CssTokenizer::containsCommentDelimiterOutsideStrings($out)) {
            return null;
        }
        return $out;
    }

    /**
     * Pre-scan all CSS custom property definitions (`--*`) and `@property` `initial-value`
     * descriptors across both dialect and leftover CSS so `var(--name)` inside `image-set()`,
     * `-webkit-image-set()`, `image()`, `cross-fade()`, and `element()` can be validated
     * regardless of declaration order across blocks or stylesheets.
     */
    private function indexCustomPropertiesInPayload(string $css, string $leftoverCss): void
    {
        // Fast bailout: pre-scan is only needed when the payload can both define a custom property
        // (`--`, comment, or escaped ident) and invoke `var(` (or escaped/comment-split function name).
        $hasVarCandidate = stripos($css, 'var(') !== false
            || stripos($leftoverCss, 'var(') !== false
            || str_contains($css, '\\')
            || str_contains($leftoverCss, '\\')
            || str_contains($css, '/*')
            || str_contains($leftoverCss, '/*');
        if (!$hasVarCandidate) {
            return;
        }
        $hasCustomPropCandidate = str_contains($css, '--')
            || str_contains($leftoverCss, '--')
            || str_contains($css, '\\')
            || str_contains($leftoverCss, '\\')
            || str_contains($css, '/*')
            || str_contains($leftoverCss, '/*');
        if (!$hasCustomPropCandidate) {
            return;
        }

        /** @var array<string, array<string, true>> $deps */
        $deps = [];

        foreach ([$css, $leftoverCss] as $rawCss) {
            if ($rawCss === '' || stripos($rawCss, '<![CDATA[') !== false || str_contains($rawCss, ']]>')) {
                continue;
            }
            if (!str_contains($rawCss, '--') && !str_contains($rawCss, '\\')) {
                continue;
            }
            $cleanCss = str_contains($rawCss, "\0") ? str_replace("\0", '', $rawCss) : $rawCss;
            if (trim($cleanCss) === '') {
                continue;
            }

            $tokenizer = new CssTokenizer($cleanCss);
            /** @var list<string|null> $propertyBlockStack null for non-@property blocks, prop name for @property */
            $propertyBlockStack = [];
            $paren = 0;
            $bracket = 0;
            $atStatementStart = true;

            while (($tok = $tokenizer->next()) !== null) {
                $type = $tok['type'];

                if ($type === CssTokenizer::T_WS) {
                    continue;
                }

                if ($paren === 0 && $bracket === 0) {
                    if ($type === CssTokenizer::T_AT && $tok['value'] === 'property') {
                        $regPropName = '';
                        while (($pTok = $tokenizer->next()) !== null) {
                            $pt = $pTok['type'];
                            if ($pt === CssTokenizer::T_LBRACE) {
                                $propertyBlockStack[] = $regPropName !== '' ? $regPropName : null;
                                $atStatementStart = true;
                                break;
                            }
                            if ($pt === CssTokenizer::T_SEMI) {
                                $atStatementStart = true;
                                break;
                            }
                            if ($regPropName === '' && ($pt === CssTokenizer::T_IDENT || $pt === CssTokenizer::T_STRING)) {
                                $regPropName = $pTok['value'];
                            }
                        }
                        continue;
                    }

                    if ($type === CssTokenizer::T_LBRACE) {
                        $propertyBlockStack[] = null;
                        $atStatementStart = true;
                        continue;
                    }
                    if ($type === CssTokenizer::T_RBRACE) {
                        array_pop($propertyBlockStack);
                        $atStatementStart = true;
                        continue;
                    }
                    if ($type === CssTokenizer::T_SEMI) {
                        $atStatementStart = true;
                        continue;
                    }

                    if ($atStatementStart && $type === CssTokenizer::T_IDENT) {
                        $identVal = $tok['value'];
                        $currentRegProp = $propertyBlockStack !== [] ? $propertyBlockStack[count($propertyBlockStack) - 1] : null;
                        $isCustomDecl = str_starts_with($identVal, '--');
                        $isPropertyInitial = $currentRegProp !== null && strtolower($identVal) === 'initial-value';

                        if ($isCustomDecl || $isPropertyInitial) {
                            while (($ws = $tokenizer->peek()) !== null && $ws['type'] === CssTokenizer::T_WS) {
                                $tokenizer->next();
                            }
                            $nextTok = $tokenizer->peek();
                            if ($nextTok !== null && $nextTok['type'] === CssTokenizer::T_COLON) {
                                $tokenizer->next();
                                $valTokens = [];
                                $vBrace = 0;
                                $vParen = 0;
                                $vBracket = 0;
                                while (($vTok = $tokenizer->peek()) !== null) {
                                    $vt = $vTok['type'];
                                    if ($vBrace === 0 && $vParen === 0 && $vBracket === 0) {
                                        if ($vt === CssTokenizer::T_SEMI) {
                                            $tokenizer->next();
                                            break;
                                        }
                                        if ($vt === CssTokenizer::T_RBRACE) {
                                            break;
                                        }
                                    }
                                    $tokenizer->next();
                                    if ($vt === CssTokenizer::T_LBRACE) {
                                        $vBrace++;
                                    } elseif ($vt === CssTokenizer::T_RBRACE && $vBrace > 0) {
                                        $vBrace--;
                                    } else {
                                        $this->trackDelimiters($vt, $vParen, $vBracket);
                                    }
                                    $valTokens[] = $vTok;
                                }

                                $targetPropName = $isCustomDecl ? $identVal : (string) $currentRegProp;
                                $propHasExt = false;
                                $unusedRaw = null;
                                if ($this->tokensContainUnsafeCss($valTokens, true, false, $propHasExt, 0, $unusedRaw, true, false)) {
                                    $this->runCustomPropFailed[$targetPropName] = true;
                                }
                                if ($propHasExt) {
                                    $this->runCustomPropExternal[$targetPropName] = true;
                                }
                                foreach ($this->extractVarReferences($valTokens) as $depName) {
                                    $deps[$targetPropName][$depName] = true;
                                }

                                $atStatementStart = true;
                                continue;
                            }
                        }
                    }

                    $atStatementStart = false;
                }

                $this->trackDelimiters($type, $paren, $bracket);
            }
        }

        // Propagate failure and external-URL flags transitively across `var(--other)` chains.
        $changed = true;
        while ($changed) {
            $changed = false;
            foreach ($deps as $propName => $depMap) {
                foreach ($depMap as $depName => $_) {
                    if (isset($this->runCustomPropFailed[$depName]) && !isset($this->runCustomPropFailed[$propName])) {
                        $this->runCustomPropFailed[$propName] = true;
                        $changed = true;
                    }
                    if (isset($this->runCustomPropExternal[$depName]) && !isset($this->runCustomPropExternal[$propName])) {
                        $this->runCustomPropExternal[$propName] = true;
                        $changed = true;
                    }
                }
            }
        }
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     * @return list<string>
     */
    private function extractVarReferences(array $tokens): array
    {
        $refs = [];
        for ($i = 0, $count = count($tokens); $i < $count; $i++) {
            if ($tokens[$i]['type'] === CssTokenizer::T_FUNCTION && strtolower($tokens[$i]['value']) === 'var') {
                $name = $this->extractVarFunctionPropName($tokens, $i);
                if ($name !== null) {
                    $refs[] = $name;
                }
            }
        }
        return $refs;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function extractVarFunctionPropName(array $tokens, int $funcIdx): ?string
    {
        $next = $this->nextNonWsToken($tokens, $funcIdx + 1);
        if ($next === null || $next['type'] !== CssTokenizer::T_IDENT || !str_starts_with($next['value'], '--')) {
            return null;
        }
        return $next['value'];
    }

    /**
     * @param list<string> $fnStack
     */
    private function isInsideUrlImageFunction(array $fnStack): bool
    {
        if ($fnStack === []) {
            return false;
        }
        $top = $fnStack[count($fnStack) - 1];
        if ($top === 'type') {
            return false;
        }
        foreach ($fnStack as $fn) {
            if (isset(self::URL_IMAGE_FUNCTIONS[$fn])) {
                return true;
            }
        }
        return false;
    }

    private function stringLooksLikeUrlWithSchemeOrProtoRel(string $raw): bool
    {
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return false;
        }
        if (
            str_starts_with($trimmed, '//')
            || str_starts_with($trimmed, '/\\')
            || str_starts_with($trimmed, '\\\\')
            || str_starts_with($trimmed, '\\/')
        ) {
            return true;
        }
        $compact = preg_replace('/[\x00-\x20\x7F]+/', '', $raw);
        if (!is_string($compact) || $compact === '') {
            return false;
        }
        if (
            str_starts_with($compact, '//')
            || str_starts_with($compact, '/\\')
            || str_starts_with($compact, '\\\\')
            || str_starts_with($compact, '\\/')
        ) {
            return true;
        }
        return preg_match('/^[a-z][a-z0-9+.-]*:/i', $compact) === 1;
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
            $this->parseStatement($tokenizer, $isDialect, 0, $dialectOut, $importsOut, $leftoverOut, null);
        }

        return [$dialectOut, $importsOut, $leftoverOut];
    }

    /**
     * @param list<string>                                                 $dialectOut
     * @param list<string>                                                 $importsOut
     * @param list<string>                                                 $leftoverOut
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}>|null   $parentSelectorTokens
     */
    private function parseStatement(
        CssTokenizer $tokenizer,
        bool $isDialect,
        int $depth,
        array &$dialectOut,
        array &$importsOut,
        array &$leftoverOut,
        ?array $parentSelectorTokens = null
    ): void {
        $this->incrementRuleCount();
        $first = $tokenizer->peek();
        if ($first === null) {
            return;
        }
        if ($first['type'] === CssTokenizer::T_AT) {
            $this->parseAtRule($tokenizer, $isDialect, $depth, $dialectOut, $importsOut, $leftoverOut, $parentSelectorTokens);
            return;
        }

        if (
            $parentSelectorTokens === null
            && $first['type'] === CssTokenizer::T_DELIM
            && $first['raw'] === '.'
            && $this->tryConsumeSimpleClassRule($tokenizer, $isDialect, $dialectOut, $leftoverOut)
        ) {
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
        $selectorText = trim(CssTokenizer::serializeTokens($selectorTokens));
        $selectorUnsafe = $selectorText === '' || $this->isUnsafeSelectorTokens($selectorTokens, $selectorText);
        $resolvedParent = null;
        if (!$selectorUnsafe && $this->runRequiredPrefix !== null) {
            $resolvedParent = $this->validateSelectorListPrefix($selectorTokens, $this->runRequiredPrefix, $parentSelectorTokens);
        }
        [$items, $hasNested, $hadDecls, $keptDecls, $hasExtUrl] = $this->parseRuleBody($tokenizer, $depth, $resolvedParent);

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
     * Strict ASCII-only fast path for plain single-class flat rules (`.ohc-foo { prop: val; }`).
     * Falls back immediately to the full streaming tokenizer on any non-trivial syntax, unprefixed
     * class, custom property, or potentially unsafe property name.
     *
     * @param list<string> $dialectOut
     * @param list<string> $leftoverOut
     */
    private function tryConsumeSimpleClassRule(
        CssTokenizer $tokenizer,
        bool $isDialect,
        array &$dialectOut,
        array &$leftoverOut
    ): bool {
        $saved = $tokenizer->saveState();
        $matched = $tokenizer->consumeSimpleAsciiClassRule();
        if ($matched === null) {
            return false;
        }

        [$className, $rawBody] = $matched;
        if ($this->runRequiredPrefix !== null && !str_starts_with($className, $this->runRequiredPrefix)) {
            $tokenizer->restoreState($saved);
            return false;
        }

        $items = [];
        foreach (explode(';', $rawBody) as $rawDecl) {
            $trimmed = trim($rawDecl, " \t\n\r\f");
            if ($trimmed === '') {
                continue;
            }
            $colonPos = strpos($trimmed, ':');
            if ($colonPos === false || strpos($trimmed, ':', $colonPos + 1) !== false) {
                $tokenizer->restoreState($saved);
                return false;
            }
            $propRaw = trim(substr($trimmed, 0, $colonPos), " \t\n\r\f");
            if (preg_match('/^(?:[a-zA-Z]|-[a-zA-Z])[a-zA-Z0-9-]*$/', $propRaw) !== 1) {
                $tokenizer->restoreState($saved);
                return false;
            }
            $propLower = strtolower($propRaw);
            if ($propLower === 'behavior' || $propLower === '-moz-binding') {
                $tokenizer->restoreState($saved);
                return false;
            }
            $valRaw = trim(substr($trimmed, $colonPos + 1), " \t\n\r\f");
            if ($valRaw === '') {
                $tokenizer->restoreState($saved);
                return false;
            }
            $items[] = $propRaw . ': ' . $valRaw . ';';
        }

        if ($items === []) {
            $tokenizer->restoreState($saved);
            return false;
        }

        $formatted = '.' . $className . ' { ' . implode(' ', $items) . ' }';
        if ($isDialect) {
            $dialectOut[] = $formatted;
        } else {
            $leftoverOut[] = $formatted;
        }
        return true;
    }

    /**
     * @param list<string>                                                 $dialectOut
     * @param list<string>                                                 $importsOut
     * @param list<string>                                                 $leftoverOut
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}>|null   $parentSelectorTokens
     */
    private function parseAtRule(
        CssTokenizer $tokenizer,
        bool $isDialect,
        int $depth,
        array &$dialectOut,
        array &$importsOut,
        array &$leftoverOut,
        ?array $parentSelectorTokens = null
    ): void {
        $atToken = $tokenizer->next();
        if ($atToken === null) {
            return;
        }
        $atName = $atToken['value'];
        $validAtName = preg_match('/^-*[a-z][a-z0-9_-]*$/', $atName) === 1;
        [$preludeTokens, $delim] = $this->readPreludeTokens($tokenizer);
        $preludeText = trim(CssTokenizer::serializeTokens($preludeTokens));
        $label = '@' . $atName . ($preludeText !== '' ? ' ' . $preludeText : '');

        if ($delim !== CssTokenizer::T_LBRACE) {
            if ($delim === CssTokenizer::T_SEMI) {
                $tokenizer->next();
            }
            if (!$validAtName || CssTokenizer::containsCommentDelimiterOutsideStrings($label)) {
                $this->recordFinding('stripped_unsafe_css', $label);
                return;
            }
            if ($atName === 'import') {
                $url = $depth === 0 ? $this->extractImportUrlFromTokens($preludeTokens) : null;
                $preludeRawBuf = '';
                $unusedExt = null;
                $preludeUnsafe = $this->tokensContainUnsafeCss($preludeTokens, false, false, $unusedExt, 0, $preludeRawBuf);
                if ($url === null || $preludeUnsafe) {
                    $this->recordFinding('stripped_unsafe_css', $label);
                    return;
                }
                $normalizedUrl = $this->normalizeProtocolRelativeUrl($url);
                if (!$this->isAllowedUrl($normalizedUrl, false, false, false)) {
                    $this->recordFinding('stripped_unsafe_css', $label);
                    return;
                }
                if (!$this->isAllowedImportUrl($normalizedUrl)) {
                    $this->recordFinding('stripped_disallowed_import', $label);
                    return;
                }
                $normalizedPrelude = $this->normalizeImportPrelude($preludeTokens, $preludeRawBuf);
                $normalizedLabel = '@' . $atName . ($normalizedPrelude !== '' ? ' ' . $normalizedPrelude : '');
                if (CssTokenizer::containsCommentDelimiterOutsideStrings($normalizedLabel)) {
                    $this->recordFinding('stripped_unsafe_css', $label);
                    return;
                }
                if ($isDialect) {
                    $this->recordFinding('moved_to_leftover', $normalizedLabel);
                }
                $importsOut[] = $normalizedLabel . ';';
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
        $headerUnsafe = !$validAtName
            || $atName === 'import'
            || $this->tokensContainUnsafeCss($preludeTokens, false)
            || CssTokenizer::containsCommentDelimiterOutsideStrings($label);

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
            [$items, , , $keptDecls] = $this->parseRuleBody($tokenizer, $depth + 1, null, $atName === 'property');
            if ($headerUnsafe) {
                $this->recordFinding('stripped_unsafe_css', $label);
                return;
            }
            if ($this->runRequiredPrefix !== null) {
                if ($atName === 'property') {
                    $propName = $this->extractKeyframeNameFromTokens($preludeTokens);
                    if ($propName === '' || !str_starts_with($propName, '--' . $this->runRequiredPrefix)) {
                        $this->prefixOffenders['@property ' . ($propName !== '' ? $propName : $preludeText)] = true;
                    }
                } elseif ($atName === 'counter-style') {
                    $csName = $this->extractKeyframeNameFromTokens($preludeTokens);
                    if ($csName === '' || !str_starts_with($csName, $this->runRequiredPrefix)) {
                        $this->prefixOffenders['@counter-style ' . ($csName !== '' ? $csName : $preludeText)] = true;
                    }
                }
            }
            if ($keptDecls > 0) {
                if ($atName === 'font-face') {
                    $fontSample = $this->extractFontFamilyFromDeclarations($items);
                    $this->recordFinding('declared_font_face', $fontSample !== '' ? $fontSample : $label);
                }
                if ($isDialect) {
                    $this->recordFinding('moved_to_leftover', $label);
                }
                $leftoverOut[] = $label . ' { ' . implode(' ', $items) . ' }';
            }
            return;
        }

        if ($atName === 'scope' && $this->runRequiredPrefix !== null) {
            $this->collectUnprefixedClassesInTokens($preludeTokens, $this->runRequiredPrefix);
        }

        $matchedBp = ($isDialect && $depth === 0 && $atName === 'media' && !$headerUnsafe) ? $this->matchAllowedMediaBreakpoint($preludeText) : null;
        $childParentTokens = ($parentSelectorTokens !== null && isset(self::NESTING_INHERITING_AT_RULES[$atName]))
            ? $parentSelectorTokens
            : null;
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
            $this->parseStatement($tokenizer, $matchedBp !== null, $depth + 1, $innerDialect, $innerImports, $innerLeftover, $childParentTokens);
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
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}>|null $parentSelectorTokens
     * @return array{0: list<string>, 1: bool, 2: bool, 3: int, 4: bool}
     */
    private function parseRuleBody(
        CssTokenizer $tokenizer,
        int $depth,
        ?array $parentSelectorTokens = null,
        bool $isPropertyAtRule = false
    ): array {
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
            if ($tokType === CssTokenizer::T_SEMI || $tokType === CssTokenizer::T_CDO || $tokType === CssTokenizer::T_CDC) {
                $this->consumeTrivia($tokenizer);
                continue;
            }
            if ($tokType === CssTokenizer::T_AT) {
                $hasNested = true;
                $uD = [];
                $uI = [];
                $nestedOut = [];
                $this->parseStatement($tokenizer, false, $depth, $uD, $uI, $nestedOut, $parentSelectorTokens);
                array_push($items, ...$nestedOut);
                continue;
            }

            $prefix = [];
            if ($tokType === CssTokenizer::T_IDENT && $tok['value'] !== '' && $tok['value'][0] === '-' && str_starts_with($tok['value'], '--')) {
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
                    $propHasExtUrl = false;
                    $valRawBuf = '';
                    $valUnsafe = $this->tokensContainUnsafeCss($valTokens, true, false, $propHasExtUrl, 0, $valRawBuf, true);
                    $declLine = $propName . ': ' . trim($valRawBuf) . ';';
                    if ($valUnsafe || CssTokenizer::containsCommentDelimiterOutsideStrings($declLine)) {
                        $valText = trim($this->joinTokenField($valTokens, 'raw'));
                        $this->recordFinding('stripped_unsafe_css', $propName . ': ' . $valText);
                        continue;
                    }
                    if ($propHasExtUrl) {
                        $hasExtUrl = true;
                    }
                    $items[] = $declLine;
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

                $nestedSel = trim(CssTokenizer::serializeTokens($allTokens));
                $nestedUnsafe = $nestedSel === '' || $this->isUnsafeSelectorTokens($allTokens, $nestedSel);
                $childParentTokens = null;
                if (!$nestedUnsafe && $this->runRequiredPrefix !== null) {
                    $childParentTokens = $this->validateSelectorListPrefix($allTokens, $this->runRequiredPrefix, $parentSelectorTokens);
                }
                [$nItems, $nNested, $nHad, $nKept, $nExt] = $this->parseRuleBody($tokenizer, $depth + 1, $childParentTokens);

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
            $decl = $this->scrubDeclarationTokens($allTokens, $hadDecls, $hasExtUrl, $isPropertyAtRule);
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
            [$items, $hasNested, $hadDecls, $keptDecls] = $this->parseRuleBody($tokenizer, $depth, null);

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
     * @return list<array{type: string, raw: string, value: string, commentBefore?: bool}>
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
     * @return array{0: list<array{type: string, raw: string, value: string, commentBefore?: bool}>, 1: string}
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
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function scrubDeclarationTokens(
        array $tokens,
        bool &$hadDecls,
        bool &$hasExtUrl,
        bool $isPropertyAtRule = false
    ): ?string {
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
        if ($colonIdx === 1 && CssTokenizer::isValidCssIdentToken($tokens[0])) {
            $propRaw = $tokens[0]['raw'];
            $propDecoded = strtolower($tokens[0]['value']);
        } else {
            $propTokens = $this->trimWsTokens(array_slice($tokens, 0, $colonIdx));
            if ($propTokens === []) {
                return null;
            }
            if (count($propTokens) !== 1 || !CssTokenizer::isValidCssIdentToken($propTokens[0])) {
                $hadDecls = true;
                $this->recordFinding('stripped_unsafe_css', trim(CssTokenizer::serializeTokens($tokens)));
                return null;
            }
            $propRaw = $propTokens[0]['raw'];
            $propDecoded = strtolower($propTokens[0]['value']);
            $propUnsafe = $this->tokensContainUnsafeCss($propTokens, false);
        }
        if ($propRaw === '') {
            return null;
        }

        $hadDecls = true;
        $valStart = $colonIdx + 1;
        $allowSafeSvgDataUrl = isset(self::SVG_DATA_URL_IMAGE_PROPERTIES[$propDecoded]);
        $isCustomPropValue = str_starts_with($propDecoded, '--')
            || ($isPropertyAtRule && $propDecoded === 'initial-value');
        $valHasExtUrl = false;
        $valRawBuf = '';

        if (
            $propDecoded === 'behavior'
            || $propDecoded === '-moz-binding'
            || $propUnsafe
            || $this->tokensContainUnsafeCss($tokens, true, $allowSafeSvgDataUrl, $valHasExtUrl, $valStart, $valRawBuf, $isCustomPropValue)
        ) {
            $valRaw = trim($this->joinTokenSliceField($tokens, $valStart, $count, 'raw'));
            $this->recordFinding('stripped_unsafe_css', $propRaw . ': ' . $valRaw);
            return null;
        }
        $valRaw = trim($valRawBuf);
        $declOut = $propRaw . ': ' . $valRaw . ';';
        if ((str_contains($declOut, '/*') || str_contains($declOut, '*/')) && CssTokenizer::containsCommentDelimiterOutsideStrings($declOut)) {
            $this->recordFinding('stripped_unsafe_css', $declOut);
            return null;
        }
        if ($valHasExtUrl) {
            $hasExtUrl = true;
        }
        return $declOut;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function tokensContainUnsafeCss(
        array $tokens,
        bool $isDeclValue,
        bool $allowSafeSvgDataUrl = false,
        ?bool &$hasExternalUrl = null,
        int $startIdx = 0,
        ?string &$rawOut = null,
        bool $isCustomPropValue = false,
        bool $checkVarRefs = true
    ): bool {
        $collectRaw = $rawOut !== null;
        $buf = '';
        $prevEmittedTok = null;
        $prevEmittedType = '';
        /** @var list<string> $fnStack */
        $fnStack = [];
        for ($i = $startIdx, $count = count($tokens); $i < $count; $i++) {
            $tok = $tokens[$i];
            $type = $tok['type'];
            if ($type === CssTokenizer::T_WS) {
                if ($collectRaw) {
                    if ($prevEmittedTok !== null && !empty($tok['commentBefore']) && $prevEmittedType !== CssTokenizer::T_WS) {
                        $sep = CssTokenizer::separatorBetween($prevEmittedTok, $tok);
                        if ($sep !== '') {
                            $buf .= $sep;
                        }
                    }
                    $buf .= $tok['raw'];
                    $prevEmittedTok = $tok;
                    $prevEmittedType = $type;
                }
                continue;
            }
            $emittedRaw = $tok['raw'];

            if ($type === CssTokenizer::T_IDENT) {
                $v = $tok['value'];
                if ($v !== '' && isset(self::UNSAFE_IDENT_FIRST_CHARS[$v[0]])) {
                    $kind = self::UNSAFE_CSS_IDENTS[$v] ?? self::UNSAFE_CSS_IDENTS[strtolower($v)] ?? 0;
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
                }
                if ($collectRaw) {
                    if (
                        $prevEmittedTok !== null
                        && $prevEmittedType !== CssTokenizer::T_WS
                        && (
                            !empty($tok['commentBefore'])
                            || $prevEmittedType === CssTokenizer::T_IDENT
                            || $prevEmittedType === CssTokenizer::T_AT
                            || ($prevEmittedType === CssTokenizer::T_DELIM && isset(self::ALWAYS_FUSING_DELIMS[$prevEmittedTok['raw']]))
                        )
                    ) {
                        $sep = CssTokenizer::separatorBetween($prevEmittedTok, $tok);
                        if ($sep !== '') {
                            $buf .= $sep;
                        }
                    }
                    $buf .= $emittedRaw;
                    $prevEmittedTok = $tok;
                    $prevEmittedType = $type;
                }
                continue;
            }
            if ($type === CssTokenizer::T_BAD_URL || $type === CssTokenizer::T_BAD_STRING) {
                return true;
            }
            if ($type === CssTokenizer::T_URL) {
                $norm = $this->normalizeProtocolRelativeUrl($tok['value']);
                if (
                    str_contains($norm, '/*')
                    || str_contains($norm, '*/')
                    || str_contains($tok['raw'], '/*')
                    || str_contains($tok['raw'], '*/')
                    || !$this->isAllowedUrl($norm, false, $allowSafeSvgDataUrl, false)
                ) {
                    return true;
                }
                if ($hasExternalUrl !== null && !$hasExternalUrl && $this->isExternalOriginUrl($norm, false)) {
                    $hasExternalUrl = true;
                }
                if ($collectRaw && $norm !== $tok['value']) {
                    $emittedRaw = $this->formatNormalizedCssUrlToken($norm);
                }
            } elseif ($type === CssTokenizer::T_FUNCTION) {
                $fnName = strtolower($tok['value']);
                if ($fnName === 'var' && $checkVarRefs && $this->isInsideUrlImageFunction($fnStack)) {
                    $varName = $this->extractVarFunctionPropName($tokens, $i);
                    if ($varName === null || isset($this->runCustomPropFailed[$varName])) {
                        return true;
                    }
                    if ($hasExternalUrl !== null && !$hasExternalUrl && isset($this->runCustomPropExternal[$varName])) {
                        $hasExternalUrl = true;
                    }
                }
                $fnStack[] = $fnName;
                if ($fnName === 'expression') {
                    return true;
                }
                if ($fnName === 'url' || $fnName === 'src') {
                    $url = $this->extractFunctionUrlArg($tokens, $i);
                    if ($url === null) {
                        return true;
                    }
                    $norm = $this->normalizeProtocolRelativeUrl($url);
                    if (str_contains($norm, '/*') || !$this->isAllowedUrl($norm, false, $allowSafeSvgDataUrl, false)) {
                        return true;
                    }
                    if ($hasExternalUrl !== null && !$hasExternalUrl && $this->isExternalOriginUrl($norm, false)) {
                        $hasExternalUrl = true;
                    }
                }
            } elseif ($type === CssTokenizer::T_LPAREN) {
                $fnStack[] = '';
            } elseif ($type === CssTokenizer::T_RPAREN) {
                array_pop($fnStack);
            } elseif ($type === CssTokenizer::T_STRING) {
                $currentFn = $fnStack !== [] ? $fnStack[count($fnStack) - 1] : '';
                if ($currentFn === 'url' || $currentFn === 'src') {
                    $norm = $this->normalizeProtocolRelativeUrl($tok['value']);
                    if ($collectRaw && $norm !== $tok['value']) {
                        $emittedRaw = $this->formatNormalizedCssStringToken($norm, $tok['raw']);
                    }
                } elseif ($this->isInsideUrlImageFunction($fnStack)) {
                    $norm = $this->normalizeProtocolRelativeUrl($tok['value']);
                    if (str_contains($norm, '/*') || !$this->isAllowedUrl($norm, false, $allowSafeSvgDataUrl, false)) {
                        return true;
                    }
                    if ($hasExternalUrl !== null && !$hasExternalUrl && $this->isExternalOriginUrl($norm, false)) {
                        $hasExternalUrl = true;
                    }
                    if ($collectRaw && $norm !== $tok['value']) {
                        $emittedRaw = $this->formatNormalizedCssStringToken($norm, $tok['raw']);
                    }
                } elseif ($isCustomPropValue && $this->stringLooksLikeUrlWithSchemeOrProtoRel($tok['value'])) {
                    $norm = $this->normalizeProtocolRelativeUrl($tok['value']);
                    if (str_contains($norm, '/*') || !$this->isAllowedUrl($norm, false, false, false)) {
                        return true;
                    }
                    if ($hasExternalUrl !== null && !$hasExternalUrl && $this->isExternalOriginUrl($norm, false)) {
                        $hasExternalUrl = true;
                    }
                    if ($collectRaw && $norm !== $tok['value']) {
                        $emittedRaw = $this->formatNormalizedCssStringToken($norm, $tok['raw']);
                    }
                }
            }

            if ($collectRaw) {
                if ($type === CssTokenizer::T_WS) {
                    $buf .= $emittedRaw;
                    $prevEmittedTok = $tok;
                    $prevEmittedType = $type;
                    continue;
                }
                $emittedTok = $emittedRaw === $tok['raw']
                    ? $tok
                    : ['type' => $type, 'raw' => $emittedRaw, 'value' => $tok['value'], 'commentBefore' => !empty($tok['commentBefore'])];
                if (
                    $prevEmittedTok !== null
                    && $prevEmittedType !== CssTokenizer::T_WS
                    && (
                        !empty($emittedTok['commentBefore'])
                        || $prevEmittedType === CssTokenizer::T_IDENT
                        || $prevEmittedType === CssTokenizer::T_AT
                        || ($prevEmittedType === CssTokenizer::T_DELIM && isset(self::ALWAYS_FUSING_DELIMS[$prevEmittedTok['raw']]))
                    )
                ) {
                    $sep = CssTokenizer::separatorBetween($prevEmittedTok, $emittedTok);
                    if ($sep !== '') {
                        $buf .= $sep;
                    }
                }
                $buf .= $emittedRaw;
                $prevEmittedTok = $emittedTok;
                $prevEmittedType = $type;
            }
        }
        if ($collectRaw) {
            if ((str_contains($buf, '/*') || str_contains($buf, '*/')) && CssTokenizer::containsCommentDelimiterOutsideStrings($buf)) {
                return true;
            }
            $rawOut = $buf;
        }
        return false;
    }

    private function formatNormalizedCssUrlToken(string $normalizedUrl): string
    {
        if (preg_match('/[\s"\'()\\\\]/', $normalizedUrl) === 1) {
            return 'url("' . str_replace(['\\', '"'], ['\\\\', '\\"'], $normalizedUrl) . '")';
        }
        return 'url(' . $normalizedUrl . ')';
    }

    private function formatNormalizedCssStringToken(string $normalizedUrl, string $originalRaw): string
    {
        $quote = ($originalRaw !== '' && ($originalRaw[0] === "'" || $originalRaw[0] === '"')) ? $originalRaw[0] : '"';
        return $quote . str_replace(['\\', $quote], ['\\\\', '\\' . $quote], $normalizedUrl) . $quote;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $preludeTokens
     */
    private function normalizeImportPrelude(array $preludeTokens, string $alreadyNormalizedRaw): string
    {
        // `tokensContainUnsafeCss` already normalised `url(...)`, so handle bare `@import "//..."` strings too.
        $out = '';
        $handledFirst = false;
        $prev = null;
        foreach ($preludeTokens as $tok) {
            $emittedRaw = $tok['raw'];
            if (!$handledFirst && $tok['type'] !== CssTokenizer::T_WS) {
                $handledFirst = true;
                if ($tok['type'] === CssTokenizer::T_STRING) {
                    $norm = $this->normalizeProtocolRelativeUrl($tok['value']);
                    if ($norm !== $tok['value']) {
                        $emittedRaw = $this->formatNormalizedCssStringToken($norm, $tok['raw']);
                    } else {
                        return trim($alreadyNormalizedRaw);
                    }
                } else {
                    return trim($alreadyNormalizedRaw);
                }
            }
            $emittedTok = $emittedRaw === $tok['raw']
                ? $tok
                : ['type' => $tok['type'], 'raw' => $emittedRaw, 'value' => $tok['value'], 'commentBefore' => !empty($tok['commentBefore'])];
            if ($prev !== null) {
                $sep = CssTokenizer::separatorBetween($prev, $emittedTok);
                if ($sep !== '') {
                    $out .= $sep;
                }
            }
            $out .= $emittedRaw;
            $prev = $emittedTok;
        }
        return trim($out !== '' ? $out : $alreadyNormalizedRaw);
    }

    /**
     * @param list<string> $declarations
     */
    private function extractFontFamilyFromDeclarations(array $declarations): string
    {
        foreach ($declarations as $decl) {
            if (preg_match('/^font-family\s*:\s*(.+?);?$/i', trim($decl), $m) === 1) {
                return 'font-family: ' . trim($m[1]);
            }
        }
        return '';
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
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
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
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
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function isUnsafeSelectorTokens(array $tokens, ?string $serializedText = null): bool
    {
        // Fast path for plain `.class` selectors (two tokens: `.` + valid CSS ident).
        if (
            count($tokens) === 2
            && $tokens[0]['type'] === CssTokenizer::T_DELIM
            && $tokens[0]['raw'] === '.'
            && $tokens[1]['type'] === CssTokenizer::T_IDENT
            && !str_contains($tokens[1]['raw'], '/*')
            && !str_contains($tokens[1]['raw'], '*/')
        ) {
            return false;
        }
        if ($this->tokensContainUnsafeCss($tokens, false)) {
            return true;
        }
        foreach ($tokens as $tok) {
            $type = $tok['type'];
            if (
                $type === CssTokenizer::T_BAD_STRING
                || $type === CssTokenizer::T_BAD_URL
                || $type === CssTokenizer::T_CDO
                || $type === CssTokenizer::T_CDC
                || $type === CssTokenizer::T_AT
                || ($type === CssTokenizer::T_DELIM && $tok['raw'] === '<')
            ) {
                return true;
            }
        }
        $text = $serializedText ?? CssTokenizer::serializeTokens($tokens);
        return CssTokenizer::containsCommentDelimiterOutsideStrings($text);
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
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
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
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
     * Defence-in-depth round-trip verification of the emitted CSS:
     * - Verifies emitted output contains no `/*` or `*\/` outside quoted strings and no bad tokens.
     * - Re-tokenises the emitted CSS and re-runs full sanitisation + scoping/prefix validation on it,
     *   asserting it is accepted with zero security/malformed findings and is byte-for-byte stable.
     * - If the combined stylesheet fails round-trip, falls back to filtering individual rules,
     *   rejecting every failing or unstable rule with a `stripped_unsafe_css` finding, and fails
     *   closed on any sheet that still cannot round-trip cleanly.
     *
     * @param list<string> $dialectRules
     * @param list<string> $leftoverRules
     * @return array{0: string, 1: string}
     */
    private function verifyCssRoundTrip(
        string $sanitizedDialectCss,
        string $sanitizedLeftoverCss,
        array $dialectRules,
        array $leftoverRules
    ): array {
        if ($sanitizedDialectCss === '' && $sanitizedLeftoverCss === '') {
            return ['', ''];
        }

        if ($this->isCssPairRoundTripStable($sanitizedDialectCss, $sanitizedLeftoverCss)) {
            return [$sanitizedDialectCss, $sanitizedLeftoverCss];
        }

        $keptDialect = [];
        foreach ($dialectRules as $rule) {
            $candidate = str_replace('</', '\\3c /', trim($rule));
            if ($candidate === '') {
                continue;
            }
            if ($this->isCssPairRoundTripStable($candidate, '')) {
                $keptDialect[] = $candidate;
            } else {
                $this->recordFinding('stripped_unsafe_css', $rule);
            }
        }

        $keptLeftover = [];
        foreach ($leftoverRules as $rule) {
            $candidate = str_replace('</', '\\3c /', trim($rule));
            if ($candidate === '') {
                continue;
            }
            if ($this->isCssPairRoundTripStable('', $candidate)) {
                $keptLeftover[] = $candidate;
            } else {
                $this->recordFinding('stripped_unsafe_css', $rule);
            }
        }

        $finalDialect = trim(implode("\n", $keptDialect));
        $finalLeftover = trim(implode("\n", $keptLeftover));

        if ($this->isCssPairRoundTripStable($finalDialect, $finalLeftover)) {
            return [$finalDialect, $finalLeftover];
        }

        // Fail closed per stylesheet if cross-rule interaction still prevents clean round-trip.
        if ($finalDialect !== '' && !$this->isCssPairRoundTripStable($finalDialect, '')) {
            $this->recordFinding('stripped_unsafe_css', $finalDialect);
            $finalDialect = '';
        }
        if ($finalLeftover !== '' && !$this->isCssPairRoundTripStable('', $finalLeftover)) {
            $this->recordFinding('stripped_unsafe_css', $finalLeftover);
            $finalLeftover = '';
        }
        if ($finalDialect !== '' && $finalLeftover !== '' && !$this->isCssPairRoundTripStable($finalDialect, $finalLeftover)) {
            $this->recordFinding('stripped_unsafe_css', $finalLeftover);
            $finalLeftover = '';
        }

        return [$finalDialect, $finalLeftover];
    }

    /**
     * Re-tokenise and re-sanitise an emitted `(dialectCss, leftoverCss)` pair in an isolated pass.
     * Returns true ONLY when output has no `/*` or `*\/` outside strings, no bad tokens, passes
     * prefix/scoping validation with zero non-informational findings, and re-emits identically.
     */
    private function isCssPairRoundTripStable(string $dialectCss, string $leftoverCss): bool
    {
        if (
            CssTokenizer::containsCommentDelimiterOutsideStrings($dialectCss)
            || CssTokenizer::containsCommentDelimiterOutsideStrings($leftoverCss)
        ) {
            return false;
        }

        $savedFindings = $this->findings;
        $savedPrefixOffenders = $this->prefixOffenders;
        $savedRuleCount = $this->runRuleCount;
        $savedCustomPropFailed = $this->runCustomPropFailed;
        $savedCustomPropExternal = $this->runCustomPropExternal;

        $this->findings = [];
        $this->prefixOffenders = [];
        $this->runRuleCount = 0;
        $this->runCustomPropFailed = [];
        $this->runCustomPropExternal = [];

        try {
            $this->indexCustomPropertiesInPayload($dialectCss, $leftoverCss);
            [$rtDialectRules, $rtMovedImports, $rtMovedOther] = $this->sanitizeCssInput($dialectCss, true);
            [, $rtLeftoverImports, $rtLeftoverOther] = $this->sanitizeCssInput($leftoverCss, false);

            if ($this->prefixOffenders !== [] || $rtMovedImports !== [] || $rtMovedOther !== []) {
                return false;
            }

            $rtDialect = $this->finalizeCssOutput(implode("\n", $rtDialectRules));
            $rtLeftover = $this->finalizeCssOutput(implode("\n", array_merge($rtLeftoverImports, $rtLeftoverOther)));

            foreach (array_keys($this->findings) as $findingType) {
                if ($findingType !== 'declared_font_face' && $findingType !== 'css_attr_selector_external_url') {
                    return false;
                }
            }

            return $rtDialect === $dialectCss && $rtLeftover === $leftoverCss;
        } catch (InvalidArgumentException) {
            return false;
        } finally {
            $this->findings = $savedFindings;
            $this->prefixOffenders = $savedPrefixOffenders;
            $this->runRuleCount = $savedRuleCount;
            $this->runCustomPropFailed = $savedCustomPropFailed;
            $this->runCustomPropExternal = $savedCustomPropExternal;
        }
    }

    /**
     * Validate that every class in a CSS selector list starts with `$prefix`, resolve CSS nesting
     * (`&`, implicit descendant nesting, and leading-combinator relative selectors) into flat
     * absolute selectors, and apply ONE recursive scoping predicate to every flat complex selector
     * and selector-list branch. Fails closed on any construct the resolver cannot fully parse.
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}>      $tokens
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}>|null $parentSelectorTokens
     * @return list<array{type: string, raw: string, value: string, commentBefore?: bool}>|null Flat resolved selector list for nested children, or null if invalid.
     */
    private function validateSelectorListPrefix(array $tokens, string $prefix, ?array $parentSelectorTokens): ?array
    {
        $count = count($tokens);
        if ($count === 0) {
            return null;
        }

        // Fast path for top-level single class selector `.ohc-...` (with optional surrounding whitespace).
        $start = 0;
        $end = $count - 1;
        while ($start <= $end && $tokens[$start]['type'] === CssTokenizer::T_WS) {
            $start++;
        }
        while ($end >= $start && $tokens[$end]['type'] === CssTokenizer::T_WS) {
            $end--;
        }
        if (
            $parentSelectorTokens === null
            && ($end - $start) === 1
            && $tokens[$start]['type'] === CssTokenizer::T_DELIM
            && $tokens[$start]['raw'] === '.'
            && $tokens[$end]['type'] === CssTokenizer::T_IDENT
            && str_starts_with($tokens[$end]['value'], $prefix)
        ) {
            return [$tokens[$start], $tokens[$end]];
        }

        // Check unbalanced delimiters across the whole selector list first.
        if ($this->hasUnbalancedDelimiters($tokens)) {
            $this->collectUnprefixedClassesInTokens($tokens, $prefix);
            $rawSel = trim($this->joinTokenField($tokens, 'raw'));
            if ($rawSel !== '') {
                $this->prefixOffenders['CSS selector "' . $rawSel . '"'] = true;
            }
            return null;
        }

        $rawBranches = $this->splitTopLevelComma($tokens);
        $resolved = $this->resolveNestedSelectorList($rawBranches, $parentSelectorTokens);
        if ($resolved === null) {
            $hasBadClass = $this->collectUnprefixedClassesInTokens($tokens, $prefix);
            if (!$hasBadClass) {
                $rawSel = trim($this->joinTokenField($tokens, 'raw'));
                if ($rawSel !== '') {
                    $this->prefixOffenders['CSS selector "' . $rawSel . '"'] = true;
                }
            }
            return null;
        }

        $allScoped = true;
        foreach ($resolved['branches'] as $idx => $flatBranch) {
            $origPart = $rawBranches[$idx];
            $rawPart = trim($this->joinTokenField($origPart, 'raw'));
            $hasBadClass = $this->collectUnprefixedClassesInTokens($origPart, $prefix);
            if ($hasBadClass) {
                $allScoped = false;
                continue;
            }
            if (!$this->isFlatComplexSelectorScoped($flatBranch, $prefix, 0)) {
                $allScoped = false;
                if ($rawPart !== '') {
                    $this->prefixOffenders['CSS selector "' . $rawPart . '"'] = true;
                }
            }
        }

        return $allScoped ? $resolved['combinedTokens'] : null;
    }

    /**
     * Resolve a top-level or nested selector list into flat absolute complex selectors
     * (no `&`, no implicit relative nesting). Returns null on any malformed or unbounded input.
     *
     * @param list<list<array{type: string, raw: string, value: string, commentBefore?: bool}>> $rawBranches
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}>|null  $parentSelectorTokens
     * @return array{
     *     branches: list<list<array{type: string, raw: string, value: string, commentBefore?: bool}>>,
     *     combinedTokens: list<array{type: string, raw: string, value: string, commentBefore?: bool}>
     * }|null
     */
    private function resolveNestedSelectorList(array $rawBranches, ?array $parentSelectorTokens): ?array
    {
        if ($rawBranches === []) {
            return null;
        }

        $parentWrapped = $parentSelectorTokens !== null ? $this->wrapParentSelectorAsIs($parentSelectorTokens) : null;
        $flatBranches = [];
        $combinedTokens = [];
        $totalTokens = 0;

        foreach ($rawBranches as $branch) {
            $trimmed = $this->trimWsTokens($branch);
            if ($trimmed === []) {
                return null;
            }

            $hasAmp = $this->selectorContainsNestingAmp($trimmed);
            $firstTok = $trimmed[0];
            $startsWithComb = $firstTok['type'] === CssTokenizer::T_DELIM
                && ($firstTok['raw'] === '>' || $firstTok['raw'] === '+' || $firstTok['raw'] === '~');

            if ($parentWrapped === null) {
                if ($hasAmp || $startsWithComb) {
                    return null;
                }
                $flatBranch = $trimmed;
            } elseif ($hasAmp) {
                $substituted = $this->substituteNestingAmp($trimmed, $parentWrapped);
                if ($substituted === null) {
                    return null;
                }
                $flatBranch = $startsWithComb ? array_merge($parentWrapped, $substituted) : $substituted;
            } elseif ($startsWithComb) {
                $flatBranch = array_merge($parentWrapped, $trimmed);
            } else {
                $flatBranch = array_merge(
                    $parentWrapped,
                    [['type' => CssTokenizer::T_WS, 'raw' => ' ', 'value' => ' ']],
                    $trimmed
                );
            }

            $totalTokens += count($flatBranch);
            if ($totalTokens > self::MAX_EXPANDED_SELECTOR_TOKENS) {
                return null;
            }

            $flatBranches[] = $flatBranch;
            if ($combinedTokens !== []) {
                $combinedTokens[] = ['type' => CssTokenizer::T_COMMA, 'raw' => ',', 'value' => ','];
            }
            array_push($combinedTokens, ...$flatBranch);
        }

        return [
            'branches' => $flatBranches,
            'combinedTokens' => $combinedTokens,
        ];
    }

    /**
     * Wrap a flat parent selector list in `:is(...)` unless it is already a single `:is(...)` wrapper.
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $parentTokens
     * @return list<array{type: string, raw: string, value: string, commentBefore?: bool}>
     */
    private function wrapParentSelectorAsIs(array $parentTokens): array
    {
        $count = count($parentTokens);
        if (
            $count >= 3
            && $parentTokens[0]['type'] === CssTokenizer::T_COLON
            && $parentTokens[1]['type'] === CssTokenizer::T_FUNCTION
            && strtolower($parentTokens[1]['value']) === 'is'
            && $parentTokens[$count - 1]['type'] === CssTokenizer::T_RPAREN
        ) {
            $inner = $this->extractFunctionInnerTokens($parentTokens, 1);
            if ($inner !== null && count($inner) === $count - 3) {
                return $parentTokens;
            }
        }

        return array_merge(
            [
                ['type' => CssTokenizer::T_COLON, 'raw' => ':', 'value' => ':'],
                ['type' => CssTokenizer::T_FUNCTION, 'raw' => 'is(', 'value' => 'is'],
            ],
            $parentTokens,
            [['type' => CssTokenizer::T_RPAREN, 'raw' => ')', 'value' => ')']]
        );
    }

    /**
     * Replace every CSS nesting `&` delimiter token outside `[...]` with `$replacement`.
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $replacement
     * @return list<array{type: string, raw: string, value: string, commentBefore?: bool}>|null
     */
    private function substituteNestingAmp(array $tokens, array $replacement): ?array
    {
        $out = [];
        $bracket = 0;
        $repLen = count($replacement);
        $outCount = 0;

        foreach ($tokens as $tok) {
            $type = $tok['type'];
            if ($type === CssTokenizer::T_LBRACKET) {
                $bracket++;
            } elseif ($type === CssTokenizer::T_RBRACKET && $bracket > 0) {
                $bracket--;
            } elseif ($bracket === 0 && $type === CssTokenizer::T_DELIM && $tok['raw'] === '&') {
                $outCount += $repLen;
                if ($outCount > self::MAX_EXPANDED_SELECTOR_TOKENS) {
                    return null;
                }
                array_push($out, ...$replacement);
                continue;
            }

            if (++$outCount > self::MAX_EXPANDED_SELECTOR_TOKENS) {
                return null;
            }
            $out[] = $tok;
        }

        return $out;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     * @return list<array{type: string, raw: string, value: string, commentBefore?: bool}>
     */
    private function trimWsTokens(array $tokens): array
    {
        $start = 0;
        $end = count($tokens) - 1;
        while ($start <= $end && $tokens[$start]['type'] === CssTokenizer::T_WS) {
            $start++;
        }
        while ($end >= $start && $tokens[$end]['type'] === CssTokenizer::T_WS) {
            $end--;
        }
        return $start > $end ? [] : array_slice($tokens, $start, $end - $start + 1);
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function hasUnbalancedDelimiters(array $tokens): bool
    {
        $paren = 0;
        $bracket = 0;
        foreach ($tokens as $tok) {
            $type = $tok['type'];
            if ($type === CssTokenizer::T_LPAREN || $type === CssTokenizer::T_FUNCTION) {
                $paren++;
            } elseif ($type === CssTokenizer::T_RPAREN) {
                if ($paren === 0) {
                    return true;
                }
                $paren--;
            } elseif ($type === CssTokenizer::T_LBRACKET) {
                $bracket++;
            } elseif ($type === CssTokenizer::T_RBRACKET) {
                if ($bracket === 0) {
                    return true;
                }
                $bracket--;
            }
        }
        return $paren !== 0 || $bracket !== 0;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function collectUnprefixedClassesInTokens(array $tokens, string $prefix): bool
    {
        $foundBad = false;
        $bracket = 0;
        $count = count($tokens);
        for ($i = 0; $i < $count; $i++) {
            $tok = $tokens[$i];
            $type = $tok['type'];
            if ($type === CssTokenizer::T_LBRACKET) {
                $bracket++;
            } elseif ($type === CssTokenizer::T_RBRACKET && $bracket > 0) {
                $bracket--;
            } elseif (
                $bracket === 0
                && $type === CssTokenizer::T_DELIM
                && $tok['raw'] === '.'
                && $i + 1 < $count
                && $tokens[$i + 1]['type'] === CssTokenizer::T_IDENT
            ) {
                $className = $tokens[$i + 1]['value'];
                if (!str_starts_with($className, $prefix)) {
                    $foundBad = true;
                    $this->prefixOffenders['CSS class ".' . $className . '"'] = true;
                }
            }
        }
        return $foundBad;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     * @return list<list<array{type: string, raw: string, value: string, commentBefore?: bool}>>
     */
    private function splitTopLevelComma(array $tokens): array
    {
        $parts = [];
        $cur = [];
        $paren = 0;
        $bracket = 0;
        foreach ($tokens as $tok) {
            $type = $tok['type'];
            if ($paren === 0 && $bracket === 0 && $type === CssTokenizer::T_COMMA) {
                $parts[] = $cur;
                $cur = [];
                continue;
            }
            $this->trackDelimiters($type, $paren, $bracket);
            $cur[] = $tok;
        }
        $parts[] = $cur;
        return $parts;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function selectorContainsNestingAmp(array $tokens): bool
    {
        $bracket = 0;
        foreach ($tokens as $tok) {
            $type = $tok['type'];
            if ($type === CssTokenizer::T_LBRACKET) {
                $bracket++;
            } elseif ($type === CssTokenizer::T_RBRACKET && $bracket > 0) {
                $bracket--;
            } elseif ($bracket === 0 && $type === CssTokenizer::T_DELIM && $tok['raw'] === '&') {
                return true;
            }
        }
        return false;
    }

    /**
     * ONE flat scoping predicate applied to every resolved complex selector and recursively
     * to every branch of `:is()` / `:where()`. Fails closed on any unrecognized syntax,
     * unexpanded `&`, empty branch, unbalanced delimiters, or depth overflow.
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function isFlatComplexSelectorScoped(array $tokens, string $prefix, int $recursionDepth): bool
    {
        if ($recursionDepth > self::MAX_SELECTOR_RECURSION_DEPTH || $tokens === [] || $this->hasUnbalancedDelimiters($tokens)) {
            return false;
        }
        if ($this->selectorContainsNestingAmp($tokens)) {
            return false;
        }

        $segments = $this->parseComplexSelectorSegments($tokens, false, $recursionDepth);
        if ($segments === null || $segments === []) {
            return false;
        }

        $scoped = false;
        $lastCompScoped = false;
        $lastCompTokens = [];

        foreach ($segments as $idx => $seg) {
            $comb = $seg['combinator'];
            $compTokens = $seg['tokens'];
            $compScoped = $this->isFlatCompoundSelectorScoped($compTokens, $prefix, $recursionDepth);

            if ($idx === 0) {
                if ($comb !== null) {
                    return false;
                }
                $scoped = $compScoped;
            } elseif ($comb === '+' || $comb === '~') {
                // Sibling combinators can escape the import root; subject MUST be explicitly scoped.
                $scoped = $compScoped;
            } else {
                // Descendant (` `) or child (`>`) combinator stays inside an already-scoped ancestor.
                $scoped = $scoped || $compScoped;
            }

            $lastCompScoped = $compScoped;
            $lastCompTokens = $compTokens;
        }

        // Document root elements (`html`, `body`, `:root`) can never be scoped descendants of an import class.
        if (!$lastCompScoped && $this->compoundTargetsDocumentRoot($lastCompTokens, $prefix, $recursionDepth)) {
            return false;
        }

        return $scoped;
    }

    /**
     * Parse a single complex selector into validated compound segments and combinators.
     * Returns null (fail closed) on empty input, stray commas, consecutive/trailing combinators,
     * disallowed leading combinators, forbidden tokens, or invalid compound syntax.
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     * @return list<array{combinator: ?string, tokens: list<array{type: string, raw: string, value: string, commentBefore?: bool}>}>|null
     */
    private function parseComplexSelectorSegments(array $tokens, bool $allowLeadingCombinator, int $recursionDepth): ?array
    {
        if ($recursionDepth > self::MAX_SELECTOR_RECURSION_DEPTH || $tokens === [] || $this->hasUnbalancedDelimiters($tokens)) {
            return null;
        }

        /** @var list<array{combinator: ?string, tokens: list<array{type: string, raw: string, value: string, commentBefore?: bool}>}> $segments */
        $segments = [];
        $curTokens = [];
        $curComb = null;
        $nextComb = null;
        $paren = 0;
        $bracket = 0;

        foreach ($tokens as $tok) {
            $type = $tok['type'];
            if (
                $type === CssTokenizer::T_BAD_STRING
                || $type === CssTokenizer::T_BAD_URL
                || $type === CssTokenizer::T_CDO
                || $type === CssTokenizer::T_CDC
                || $type === CssTokenizer::T_AT
                || $type === CssTokenizer::T_LBRACE
                || $type === CssTokenizer::T_RBRACE
                || $type === CssTokenizer::T_SEMI
            ) {
                return null;
            }

            if ($paren === 0 && $bracket === 0) {
                if ($type === CssTokenizer::T_COMMA) {
                    return null;
                }
                if ($type === CssTokenizer::T_WS) {
                    if ($curTokens !== [] && $nextComb === null) {
                        $nextComb = ' ';
                    }
                    continue;
                }
                if ($type === CssTokenizer::T_DELIM && ($tok['raw'] === '>' || $tok['raw'] === '+' || $tok['raw'] === '~')) {
                    if ($curTokens === []) {
                        if ($segments === [] && $nextComb === null && $allowLeadingCombinator) {
                            $nextComb = $tok['raw'];
                            continue;
                        }
                        return null;
                    }
                    $segments[] = ['combinator' => $curComb, 'tokens' => $curTokens];
                    $curTokens = [];
                    $curComb = null;
                    $nextComb = $tok['raw'];
                    continue;
                }
                if ($nextComb !== null) {
                    if ($curTokens !== []) {
                        $segments[] = ['combinator' => $curComb, 'tokens' => $curTokens];
                        $curTokens = [];
                    }
                    $curComb = $nextComb;
                    $nextComb = null;
                }
            }

            $this->trackDelimiters($type, $paren, $bracket);
            $curTokens[] = $tok;
        }

        if ($curTokens !== []) {
            $segments[] = ['combinator' => $curComb, 'tokens' => $curTokens];
        } elseif ($nextComb === '>' || $nextComb === '+' || $nextComb === '~') {
            return null;
        }

        if ($segments === []) {
            return null;
        }

        foreach ($segments as $seg) {
            if (!$this->isValidCompoundTokens($seg['tokens'], $recursionDepth)) {
                return null;
            }
        }

        return $segments;
    }

    /**
     * Validate compound selector token grammar (fail closed on unknown/forgiving-list garbage).
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function isValidCompoundTokens(array $tokens, int $recursionDepth): bool
    {
        if ($recursionDepth > self::MAX_SELECTOR_RECURSION_DEPTH) {
            return false;
        }
        $count = count($tokens);
        if ($count === 0) {
            return false;
        }

        $i = 0;

        // Optional leading type / universal selector (with optional CSS namespace prefix `ns|tag` / `*|*` / `|tag`).
        $t0 = $tokens[0];
        if (
            CssTokenizer::isValidCssIdentToken($t0)
            || ($t0['type'] === CssTokenizer::T_DELIM && $t0['raw'] === '*')
        ) {
            $i = 1;
            if ($i < $count && $tokens[$i]['type'] === CssTokenizer::T_DELIM && $tokens[$i]['raw'] === '|') {
                if (
                    !empty($tokens[$i]['commentBefore'])
                    || $i + 1 >= $count
                    || !empty($tokens[$i + 1]['commentBefore'])
                    || (
                        !CssTokenizer::isValidCssIdentToken($tokens[$i + 1])
                        && !($tokens[$i + 1]['type'] === CssTokenizer::T_DELIM && $tokens[$i + 1]['raw'] === '*')
                    )
                ) {
                    return false;
                }
                $i += 2;
            }
        } elseif ($t0['type'] === CssTokenizer::T_DELIM && $t0['raw'] === '|') {
            if (
                $count < 2
                || !empty($tokens[1]['commentBefore'])
                || (
                    !CssTokenizer::isValidCssIdentToken($tokens[1])
                    && !($tokens[1]['type'] === CssTokenizer::T_DELIM && $tokens[1]['raw'] === '*')
                )
            ) {
                return false;
            }
            $i = 2;
        }

        while ($i < $count) {
            $tok = $tokens[$i];
            $type = $tok['type'];

            if ($type === CssTokenizer::T_DELIM && ($tok['raw'] === '.' || $tok['raw'] === '#')) {
                if ($i + 1 >= $count || !CssTokenizer::isValidCssIdentToken($tokens[$i + 1])) {
                    return false;
                }
                if ($tok['raw'] === '#' && !empty($tokens[$i + 1]['commentBefore'])) {
                    return false;
                }
                $i += 2;
                continue;
            }

            if ($type === CssTokenizer::T_LBRACKET) {
                $i++;
                $attrInner = [];
                $closed = false;
                while ($i < $count) {
                    $at = $tokens[$i]['type'];
                    if ($at === CssTokenizer::T_RBRACKET) {
                        $closed = true;
                        $i++;
                        break;
                    }
                    if ($at === CssTokenizer::T_LBRACKET || $at === CssTokenizer::T_BAD_STRING || $at === CssTokenizer::T_BAD_URL) {
                        return false;
                    }
                    $attrInner[] = $tokens[$i];
                    $i++;
                }
                if (!$closed || !$this->isValidAttributeSelectorTokens($attrInner)) {
                    return false;
                }
                continue;
            }

            if ($type === CssTokenizer::T_COLON) {
                $isDoubleColon = ($i + 1 < $count && $tokens[$i + 1]['type'] === CssTokenizer::T_COLON);
                if ($isDoubleColon && !empty($tokens[$i + 1]['commentBefore'])) {
                    return false;
                }
                $nextIdx = $isDoubleColon ? $i + 2 : $i + 1;
                if ($nextIdx >= $count) {
                    return false;
                }
                $nextTok = $tokens[$nextIdx];
                if (CssTokenizer::isValidCssIdentToken($nextTok)) {
                    $i = $nextIdx + 1;
                    continue;
                }
                if ($nextTok['type'] === CssTokenizer::T_FUNCTION) {
                    $inner = $this->extractFunctionInnerTokens($tokens, $nextIdx);
                    if ($inner === null) {
                        return false;
                    }
                    foreach ($inner as $innerTok) {
                        $it = $innerTok['type'];
                        if (
                            $it === CssTokenizer::T_BAD_STRING
                            || $it === CssTokenizer::T_BAD_URL
                            || $it === CssTokenizer::T_AT
                            || $it === CssTokenizer::T_LBRACE
                            || $it === CssTokenizer::T_RBRACE
                            || $it === CssTokenizer::T_SEMI
                            || $it === CssTokenizer::T_CDO
                            || $it === CssTokenizer::T_CDC
                        ) {
                            return false;
                        }
                    }
                    if (CssTokenizer::containsCommentDelimiterOutsideStrings(CssTokenizer::serializeTokens($inner))) {
                        return false;
                    }
                    if (!$isDoubleColon) {
                        $fn = strtolower($nextTok['value']);
                        if (in_array($fn, ['is', 'where', 'not', 'has', 'matches', '-webkit-any', '-moz-any'], true)) {
                            $branches = $this->splitTopLevelComma($inner);
                            if ($branches === []) {
                                return false;
                            }
                            $allowLeadComb = ($fn === 'has');
                            foreach ($branches as $branch) {
                                $bTrimmed = $this->trimWsTokens($branch);
                                if ($bTrimmed === []) {
                                    return false;
                                }
                                if ($this->parseComplexSelectorSegments($bTrimmed, $allowLeadComb, $recursionDepth + 1) === null) {
                                    return false;
                                }
                            }
                        } elseif ($fn === 'nth-child' || $fn === 'nth-last-child') {
                            if (!$this->isValidNthSelectorArgs($inner, true, $recursionDepth)) {
                                return false;
                            }
                        } elseif ($fn === 'nth-of-type' || $fn === 'nth-last-of-type') {
                            if (!$this->isValidNthSelectorArgs($inner, false, $recursionDepth)) {
                                return false;
                            }
                        } elseif ($fn === 'lang') {
                            if (!$this->isValidLangArgs($inner)) {
                                return false;
                            }
                        } elseif ($fn === 'dir') {
                            $dirTrimmed = $this->trimWsTokens($inner);
                            if (count($dirTrimmed) !== 1 || !CssTokenizer::isValidCssIdentToken($dirTrimmed[0])) {
                                return false;
                            }
                        }
                    }
                    $i = $nextIdx + count($inner) + 2;
                    continue;
                }
                return false;
            }

            return false;
        }

        return true;
    }

    /**
     * Validate CSS Selectors Level 4 `<attribute-selector>` inner tokens:
     * `[ <wq-name> ]` or `[ <wq-name> <attr-matcher> [ <string> | <ident> ] <attr-modifier>? ]`,
     * where `<wq-name> = [ <ident> | '*' ]? '|' <ident> | <ident>`, `<attr-matcher> = [~|^$*]?=`,
     * and `<attr-modifier> = i | s` (ASCII case-insensitive).
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function isValidAttributeSelectorTokens(array $tokens): bool
    {
        $n = count($tokens);
        $i = 0;

        while ($i < $n && $tokens[$i]['type'] === CssTokenizer::T_WS) {
            $i++;
        }
        if ($i >= $n) {
            return false;
        }

        // Parse <wq-name> with optional <ns-prefix>.
        $t = $tokens[$i];
        if ($t['type'] === CssTokenizer::T_DELIM && $t['raw'] === '|') {
            $i++;
            if ($i >= $n || !empty($tokens[$i]['commentBefore']) || !CssTokenizer::isValidCssIdentToken($tokens[$i])) {
                return false;
            }
            $i++;
        } elseif ($t['type'] === CssTokenizer::T_DELIM && $t['raw'] === '*') {
            if (
                $i + 2 >= $n
                || !empty($tokens[$i + 1]['commentBefore'])
                || $tokens[$i + 1]['type'] !== CssTokenizer::T_DELIM
                || $tokens[$i + 1]['raw'] !== '|'
                || !empty($tokens[$i + 2]['commentBefore'])
                || !CssTokenizer::isValidCssIdentToken($tokens[$i + 2])
            ) {
                return false;
            }
            $i += 3;
        } elseif (CssTokenizer::isValidCssIdentToken($t)) {
            $i++;
            // Distinguish `ns|attr` namespace prefix from `attr|="val"` operator.
            if (
                $i + 1 < $n
                && empty($tokens[$i]['commentBefore'])
                && $tokens[$i]['type'] === CssTokenizer::T_DELIM
                && $tokens[$i]['raw'] === '|'
                && empty($tokens[$i + 1]['commentBefore'])
                && CssTokenizer::isValidCssIdentToken($tokens[$i + 1])
            ) {
                $i += 2;
            }
        } else {
            return false;
        }

        while ($i < $n && $tokens[$i]['type'] === CssTokenizer::T_WS) {
            $i++;
        }
        if ($i >= $n) {
            return true;
        }

        // Parse <attr-matcher>: `=`, `~=`, `|=`, `^=`, `$=`, `*=`.
        $op = $tokens[$i];
        if ($op['type'] === CssTokenizer::T_DELIM && $op['raw'] === '=') {
            $i++;
        } elseif (
            $op['type'] === CssTokenizer::T_DELIM
            && in_array($op['raw'], ['~', '|', '^', '$', '*'], true)
            && $i + 1 < $n
            && empty($tokens[$i + 1]['commentBefore'])
            && $tokens[$i + 1]['type'] === CssTokenizer::T_DELIM
            && $tokens[$i + 1]['raw'] === '='
        ) {
            $i += 2;
        } else {
            return false;
        }

        while ($i < $n && $tokens[$i]['type'] === CssTokenizer::T_WS) {
            $i++;
        }
        if ($i >= $n) {
            return false;
        }

        // Parse attribute value: <string-token> | <ident-token>.
        $val = $tokens[$i];
        if ($val['type'] === CssTokenizer::T_STRING) {
            $i++;
        } elseif (CssTokenizer::isValidCssIdentToken($val)) {
            $i++;
        } else {
            return false;
        }

        while ($i < $n && $tokens[$i]['type'] === CssTokenizer::T_WS) {
            $i++;
        }
        if ($i >= $n) {
            return true;
        }

        // Optional case-sensitivity flag: `i` or `s` (ASCII case-insensitive).
        $mod = $tokens[$i];
        if (
            !CssTokenizer::isValidCssIdentToken($mod)
            || !in_array(strtolower($mod['value']), ['i', 's'], true)
        ) {
            return false;
        }
        $i++;

        while ($i < $n && $tokens[$i]['type'] === CssTokenizer::T_WS) {
            $i++;
        }
        return $i === $n;
    }

    /**
     * Validate `:nth-child()` / `:nth-last-child()` / `:nth-of-type()` / `:nth-last-of-type()` arguments.
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $inner
     */
    private function isValidNthSelectorArgs(array $inner, bool $allowOf, int $recursionDepth): bool
    {
        $ofIdx = null;
        $paren = 0;
        $bracket = 0;
        foreach ($inner as $idx => $tok) {
            $type = $tok['type'];
            if (
                $paren === 0
                && $bracket === 0
                && $type === CssTokenizer::T_IDENT
                && strtolower($tok['value']) === 'of'
            ) {
                $ofIdx = $idx;
                break;
            }
            $this->trackDelimiters($type, $paren, $bracket);
        }

        if ($ofIdx !== null) {
            if (!$allowOf) {
                return false;
            }
            $anbTokens = array_slice($inner, 0, $ofIdx);
            $ofTokens = array_slice($inner, $ofIdx + 1);
            $branches = $this->splitTopLevelComma($ofTokens);
            if ($branches === []) {
                return false;
            }
            foreach ($branches as $branch) {
                $bTrimmed = $this->trimWsTokens($branch);
                if ($bTrimmed === []) {
                    return false;
                }
                if ($this->parseComplexSelectorSegments($bTrimmed, false, $recursionDepth + 1) === null) {
                    return false;
                }
            }
        } else {
            $anbTokens = $inner;
        }

        foreach ($anbTokens as $tok) {
            $type = $tok['type'];
            if (
                $type !== CssTokenizer::T_WS
                && $type !== CssTokenizer::T_IDENT
                && !($type === CssTokenizer::T_DELIM && ($tok['raw'] === '+' || $tok['raw'] === '-'))
            ) {
                return false;
            }
        }

        $anbText = strtolower(trim(CssTokenizer::serializeTokens($anbTokens)));
        return $anbText !== '' && preg_match('/^(?:odd|even|[+-]?\d+|[+-]?\d*n(?:\s*[+-]\s*\d+)?)$/', $anbText) === 1;
    }

    /**
     * Validate `:lang(...)` arguments (comma-separated `<ident> | <string>` or wildcard `*-...`).
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $inner
     */
    private function isValidLangArgs(array $inner): bool
    {
        $branches = $this->splitTopLevelComma($inner);
        if ($branches === []) {
            return false;
        }
        foreach ($branches as $branch) {
            $trimmed = $this->trimWsTokens($branch);
            $cnt = count($trimmed);
            if ($cnt === 1) {
                $t0 = $trimmed[0];
                if (
                    $t0['type'] === CssTokenizer::T_STRING
                    || CssTokenizer::isValidCssIdentToken($t0)
                    || ($t0['type'] === CssTokenizer::T_DELIM && $t0['raw'] === '*')
                ) {
                    continue;
                }
                return false;
            }
            if (
                $cnt === 2
                && $trimmed[0]['type'] === CssTokenizer::T_DELIM
                && $trimmed[0]['raw'] === '*'
                && empty($trimmed[1]['commentBefore'])
                && $trimmed[1]['type'] === CssTokenizer::T_IDENT
                && str_starts_with($trimmed[1]['raw'], '-')
            ) {
                continue;
            }
            return false;
        }
        return true;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function isFlatCompoundSelectorScoped(array $tokens, string $prefix, int $recursionDepth): bool
    {
        if ($recursionDepth > self::MAX_SELECTOR_RECURSION_DEPTH) {
            return false;
        }
        $count = count($tokens);
        $paren = 0;
        $bracket = 0;

        for ($i = 0; $i < $count; $i++) {
            $tok = $tokens[$i];
            $type = $tok['type'];

            if ($paren === 0 && $bracket === 0) {
                if ($type === CssTokenizer::T_DELIM && $tok['raw'] === '.' && $i + 1 < $count && $tokens[$i + 1]['type'] === CssTokenizer::T_IDENT) {
                    if (str_starts_with($tokens[$i + 1]['value'], $prefix)) {
                        return true;
                    }
                }
                if (
                    $type === CssTokenizer::T_COLON
                    && ($i === 0 || $tokens[$i - 1]['type'] !== CssTokenizer::T_COLON)
                    && $i + 1 < $count
                    && $tokens[$i + 1]['type'] === CssTokenizer::T_FUNCTION
                ) {
                    $fn = strtolower($tokens[$i + 1]['value']);
                    if ($fn === 'is' || $fn === 'where') {
                        $inner = $this->extractFunctionInnerTokens($tokens, $i + 1);
                        if ($inner !== null && $inner !== []) {
                            $branches = $this->splitTopLevelComma($inner);
                            $allScoped = true;
                            $nonEmptyBranches = 0;
                            foreach ($branches as $branch) {
                                $bTrimmed = $this->trimWsTokens($branch);
                                if ($bTrimmed === []) {
                                    $allScoped = false;
                                    break;
                                }
                                $nonEmptyBranches++;
                                if (!$this->isFlatComplexSelectorScoped($bTrimmed, $prefix, $recursionDepth + 1)) {
                                    $allScoped = false;
                                    break;
                                }
                            }
                            if ($nonEmptyBranches > 0 && $allScoped) {
                                return true;
                            }
                        }
                    }
                }
            }

            $this->trackDelimiters($type, $paren, $bracket);
        }

        return false;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     * @return list<array{type: string, raw: string, value: string, commentBefore?: bool}>|null
     */
    private function extractFunctionInnerTokens(array $tokens, int $funcIdx): ?array
    {
        $count = count($tokens);
        $depth = 1;
        $inner = [];
        for ($i = $funcIdx + 1; $i < $count; $i++) {
            $type = $tokens[$i]['type'];
            if ($type === CssTokenizer::T_LPAREN || $type === CssTokenizer::T_FUNCTION) {
                $depth++;
            } elseif ($type === CssTokenizer::T_RPAREN) {
                $depth--;
                if ($depth === 0) {
                    return $inner;
                }
            }
            $inner[] = $tokens[$i];
        }
        return null;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function compoundTargetsDocumentRoot(array $tokens, string $prefix, int $recursionDepth): bool
    {
        if ($recursionDepth > self::MAX_SELECTOR_RECURSION_DEPTH) {
            return true;
        }
        $count = count($tokens);
        $paren = 0;
        $bracket = 0;
        for ($i = 0; $i < $count; $i++) {
            $tok = $tokens[$i];
            $type = $tok['type'];
            if ($paren === 0 && $bracket === 0) {
                if ($type === CssTokenizer::T_IDENT) {
                    $prev = $i > 0 ? $tokens[$i - 1] : null;
                    $isTypeSelector = $prev === null
                        || ($prev['type'] === CssTokenizer::T_DELIM && $prev['raw'] === '|')
                        || ($prev['type'] !== CssTokenizer::T_COLON && !($prev['type'] === CssTokenizer::T_DELIM && ($prev['raw'] === '.' || $prev['raw'] === '#')));
                    if ($isTypeSelector) {
                        $lower = strtolower($tok['value']);
                        if ($lower === 'html' || $lower === 'body') {
                            return true;
                        }
                    }
                } elseif ($type === CssTokenizer::T_COLON && $i + 1 < $count && $tokens[$i + 1]['type'] === CssTokenizer::T_IDENT) {
                    if (strtolower($tokens[$i + 1]['value']) === 'root') {
                        return true;
                    }
                } elseif (
                    $type === CssTokenizer::T_COLON
                    && ($i === 0 || $tokens[$i - 1]['type'] !== CssTokenizer::T_COLON)
                    && $i + 1 < $count
                    && $tokens[$i + 1]['type'] === CssTokenizer::T_FUNCTION
                ) {
                    $fn = strtolower($tokens[$i + 1]['value']);
                    if (in_array($fn, ['is', 'where', 'matches', '-webkit-any', '-moz-any'], true)) {
                        $inner = $this->extractFunctionInnerTokens($tokens, $i + 1);
                        if ($inner !== null) {
                            foreach ($this->splitTopLevelComma($inner) as $branch) {
                                $bTrimmed = $this->trimWsTokens($branch);
                                if ($bTrimmed === []) {
                                    continue;
                                }
                                $bSegs = $this->parseComplexSelectorSegments($bTrimmed, false, $recursionDepth + 1);
                                if ($bSegs === null || $bSegs === []) {
                                    return true;
                                }
                                $bLast = $bSegs[count($bSegs) - 1]['tokens'];
                                if (
                                    !$this->isFlatCompoundSelectorScoped($bLast, $prefix, $recursionDepth + 1)
                                    && $this->compoundTargetsDocumentRoot($bLast, $prefix, $recursionDepth + 1)
                                ) {
                                    return true;
                                }
                            }
                        }
                    }
                }
            }
            $this->trackDelimiters($type, $paren, $bracket);
        }
        return false;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function extractKeyframeNameFromTokens(array $tokens): string
    {
        $trimmed = $this->trimWsTokens($tokens);
        if (count($trimmed) !== 1) {
            return '';
        }
        $tok = $trimmed[0];
        if ($tok['type'] === CssTokenizer::T_STRING || CssTokenizer::isValidCssIdentToken($tok)) {
            return $tok['value'];
        }
        return '';
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function joinTokenField(array $tokens, string $field): string
    {
        if ($field === 'raw') {
            return CssTokenizer::serializeTokens($tokens);
        }
        $out = '';
        foreach ($tokens as $tok) {
            $out .= $tok[$field];
        }
        return $out;
    }

    /**
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    private function joinTokenSliceField(array $tokens, int $start, int $endExclusive, string $field): string
    {
        if ($field === 'raw') {
            return CssTokenizer::serializeTokens($tokens, $start, $endExclusive);
        }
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
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     * @return array{type: string, raw: string, value: string, commentBefore?: bool}|null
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
