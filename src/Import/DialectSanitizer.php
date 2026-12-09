<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use DOMDocument;
use DOMElement;
use DOMNode;
use DOMProcessingInstruction;

/**
 * Server-side HTML and CSS defence for Oxygen dialect import payloads.
 *
 * Never trusts client-compiled markup or stylesheets: strips dangerous elements,
 * attributes, and URL schemes from HTML; strips unsafe CSS constructs from both
 * dialect and leftover CSS; enforces the Oxygen dialect CSS grammar via a
 * tolerant tokenizer and moves non-dialect safe rules to leftover CSS.
 */
final class DialectSanitizer
{
    /** @var list<int> */
    public const DEFAULT_ALLOWED_BREAKPOINTS = [1119, 1023, 767, 479];

    private const MAX_SAMPLE_LENGTH = 120;

    /** @var array<string, true> */
    private const BANNED_ELEMENTS = [
        'script' => true,
        'style' => true,
        'link' => true,
        'meta' => true,
        'base' => true,
        'title' => true,
        'noscript' => true,
        'template' => true,
        'object' => true,
        'embed' => true,
        'applet' => true,
        'frame' => true,
        'frameset' => true,
    ];

    /** @var array<string, true> */
    private const URL_ATTRIBUTES = [
        'href' => true,
        'src' => true,
        'action' => true,
        'xlink:href' => true,
        'poster' => true,
        'background' => true,
    ];

    /** @var list<string> */
    private const DANGEROUS_URL_PREFIXES = [
        'javascript:',
        'vbscript:',
        'data:text/html',
        'data:image/svg+xml',
        'data:application/xhtml+xml',
        'data:text/javascript',
        'data:application/javascript',
    ];

    /** @var list<int> */
    private array $allowedBreakpoints;

    /**
     * @param array<int, int>|null $allowedBreakpointMaxWidths Allowed @media (max-width: Npx) widths for dialect CSS.
     */
    public function __construct(?array $allowedBreakpointMaxWidths = null)
    {
        $this->allowedBreakpoints = $this->normalizeBreakpoints(
            $allowedBreakpointMaxWidths ?? self::DEFAULT_ALLOWED_BREAKPOINTS
        );
    }

    /**
     * Sanitise a DialectPayload (HTML fragment, dialect CSS, and leftover CSS).
     *
     * @param DialectPayload       $payload Untrusted client payload.
     * @param array<string, mixed> $options Options:
     *                                      - allowIframes (bool, default false)
     *                                      - allowedBreakpoints (int[], optional override)
     */
    public function sanitize(DialectPayload $payload, array $options = []): SanitizerResult
    {
        /** @var array<string, array{count: int, sample: string}> $findings */
        $findings = [];

        $allowIframes = !empty($options['allowIframes']);
        $breakpoints = isset($options['allowedBreakpoints']) && is_array($options['allowedBreakpoints'])
            ? $this->normalizeBreakpoints($options['allowedBreakpoints'])
            : $this->allowedBreakpoints;

        $sanitizedHtml = $this->sanitizeHtmlFragment($payload->html, $allowIframes, $findings);

        [$sanitizedDialectCss, $movedImports, $movedOther] = $this->sanitizeDialectCss(
            $payload->css,
            $breakpoints,
            $findings
        );

        [$leftoverImports, $leftoverOther] = $this->sanitizeLeftoverCss(
            $payload->leftoverCss,
            $findings
        );

        $combinedImports = array_merge($leftoverImports, $movedImports);
        $combinedOther = array_merge($leftoverOther, $movedOther);

        $leftoverParts = array_merge($combinedImports, $combinedOther);
        $sanitizedLeftoverCss = $this->finalDefenseCssScrub(
            trim(implode("\n", $leftoverParts)),
            $findings
        );
        $sanitizedDialectCss = $this->finalDefenseCssScrub($sanitizedDialectCss, $findings);

        $findingObjects = [];
        foreach ($findings as $type => $entry) {
            $findingObjects[] = new SanitizerFinding(
                $type,
                $entry['count'],
                $entry['sample']
            );
        }

        return new SanitizerResult(
            $sanitizedHtml,
            $sanitizedDialectCss,
            $sanitizedLeftoverCss,
            $findingObjects
        );
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function sanitizeHtmlFragment(string $html, bool $allowIframes, array &$findings): string
    {
        if (str_contains($html, "\0")) {
            $nullCount = substr_count($html, "\0");
            $html = str_replace("\0", '', $html);
            $this->recordFinding($findings, 'stripped_null_bytes', '\0', $nullCount);
        }

        if (trim($html) === '') {
            return '';
        }

        $doc = new DOMDocument('1.0', 'UTF-8');
        $doc->substituteEntities = false;

        $previousUseErrors = libxml_use_internal_errors(true);
        try {
            $wrapped = '<?xml encoding="UTF-8"?><!DOCTYPE html><html><head>'
                . '<meta http-equiv="Content-Type" content="text/html; charset=utf-8" data-ohc-internal="1">'
                . '</head><body>'
                . $html
                . '</body></html>';

            $doc->loadHTML(
                $wrapped,
                LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING
            );
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previousUseErrors);
        }

        $heads = $doc->getElementsByTagName('head');
        if ($heads->length > 0 && $heads->item(0) instanceof DOMElement) {
            $head = $heads->item(0);
            foreach ($this->childNodesSnapshot($head) as $headChild) {
                if (
                    $headChild instanceof DOMElement
                    && $headChild->getAttribute('data-ohc-internal') === '1'
                ) {
                    continue;
                }

                if ($headChild instanceof DOMElement) {
                    $tag = strtolower($headChild->nodeName);
                    $type = isset(self::BANNED_ELEMENTS[$tag]) ? 'removed_element' : 'removed_head_element';
                    $this->recordFinding($findings, $type, '<' . $tag . '>');
                }

                $head->removeChild($headChild);
            }
        }

        $bodies = $doc->getElementsByTagName('body');
        if ($bodies->length === 0 || !$bodies->item(0) instanceof DOMElement) {
            return '';
        }

        $body = $bodies->item(0);
        $this->sanitizeChildNodes($doc, $body, false, $allowIframes, $findings);

        $output = '';
        foreach ($body->childNodes as $child) {
            $serialized = $doc->saveHTML($child);
            if (is_string($serialized)) {
                $output .= $serialized;
            }
        }

        return $output;
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function sanitizeChildNodes(
        DOMDocument $doc,
        DOMNode $parent,
        bool $inSvg,
        bool $allowIframes,
        array &$findings
    ): void {
        foreach ($this->childNodesSnapshot($parent) as $child) {
            if ($child instanceof DOMProcessingInstruction) {
                $this->recordFinding($findings, 'removed_processing_instruction', '<?' . $child->target . '?>');
                $parent->removeChild($child);
                continue;
            }

            if (!$child instanceof DOMElement) {
                continue;
            }

            $tag = strtolower($child->nodeName);

            if (isset(self::BANNED_ELEMENTS[$tag])) {
                // libxml2's HTML4 parser treats HTML5 void <embed> as a container;
                // lift any parsed children back to siblings before removing <embed>.
                if ($tag === 'embed' && $child->hasChildNodes()) {
                    $lifted = $this->childNodesSnapshot($child);
                    foreach ($lifted as $liftedNode) {
                        $parent->insertBefore($liftedNode, $child);
                    }
                    $this->recordFinding($findings, 'removed_element', '<embed>');
                    $parent->removeChild($child);
                    foreach ($lifted as $liftedNode) {
                        $this->sanitizeSingleNode($doc, $parent, $liftedNode, $inSvg, $allowIframes, $findings);
                    }
                    continue;
                }

                $this->recordFinding($findings, 'removed_element', '<' . $tag . '>');
                $parent->removeChild($child);
                continue;
            }

            if ($tag === 'foreignobject') {
                $this->recordFinding($findings, 'removed_svg_foreign_object', '<foreignObject>');
                $parent->removeChild($child);
                continue;
            }

            if ($tag === 'iframe') {
                $iframeSrc = $this->getAttributeCaseInsensitive($child, 'src');
                if (!$allowIframes || $iframeSrc === null || !$this->isStrictHttpsUrl($iframeSrc)) {
                    $sample = $iframeSrc !== null ? '<iframe src="' . $iframeSrc . '">' : '<iframe>';
                    $this->recordFinding($findings, 'removed_iframe', $sample);
                    $placeholder = $doc->createComment(' ohc: removed iframe ');
                    $parent->replaceChild($placeholder, $child);
                    continue;
                }
            }

            $nowInSvg = $inSvg || $tag === 'svg';

            if ($nowInSvg && $tag === 'use') {
                $href = $this->getAttributeCaseInsensitive($child, 'href');
                $xlinkHref = $this->getAttributeCaseInsensitive($child, 'xlink:href');

                if (
                    ($href !== null && !$this->isSvgFragmentReference($href))
                    || ($xlinkHref !== null && !$this->isSvgFragmentReference($xlinkHref))
                ) {
                    $badTarget = ($href !== null && !$this->isSvgFragmentReference($href)) ? $href : (string) $xlinkHref;
                    $this->recordFinding($findings, 'removed_svg_external_use', '<use href="' . $badTarget . '">');
                    $parent->removeChild($child);
                    continue;
                }
            }

            $this->sanitizeElementAttributes($child, $nowInSvg, $findings);
            $this->sanitizeChildNodes($doc, $child, $nowInSvg, $allowIframes, $findings);
        }
    }

    /**
     * Sanitise a single lifted node in place (used after lifting <embed> children).
     *
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function sanitizeSingleNode(
        DOMDocument $doc,
        DOMNode $parent,
        DOMNode $node,
        bool $inSvg,
        bool $allowIframes,
        array &$findings
    ): void {
        if ($node->parentNode !== $parent) {
            return;
        }

        if ($node instanceof DOMProcessingInstruction) {
            $this->recordFinding($findings, 'removed_processing_instruction', '<?' . $node->target . '?>');
            $parent->removeChild($node);
            return;
        }

        if (!$node instanceof DOMElement) {
            return;
        }

        $tag = strtolower($node->nodeName);
        if (isset(self::BANNED_ELEMENTS[$tag])) {
            $this->recordFinding($findings, 'removed_element', '<' . $tag . '>');
            $parent->removeChild($node);
            return;
        }

        if ($tag === 'foreignobject') {
            $this->recordFinding($findings, 'removed_svg_foreign_object', '<foreignObject>');
            $parent->removeChild($node);
            return;
        }

        if ($tag === 'iframe') {
            $iframeSrc = $this->getAttributeCaseInsensitive($node, 'src');
            if (!$allowIframes || $iframeSrc === null || !$this->isStrictHttpsUrl($iframeSrc)) {
                $sample = $iframeSrc !== null ? '<iframe src="' . $iframeSrc . '">' : '<iframe>';
                $this->recordFinding($findings, 'removed_iframe', $sample);
                $parent->replaceChild($doc->createComment(' ohc: removed iframe '), $node);
                return;
            }
        }

        $nowInSvg = $inSvg || $tag === 'svg';

        if ($nowInSvg && $tag === 'use') {
            $href = $this->getAttributeCaseInsensitive($node, 'href');
            $xlinkHref = $this->getAttributeCaseInsensitive($node, 'xlink:href');
            if (
                ($href !== null && !$this->isSvgFragmentReference($href))
                || ($xlinkHref !== null && !$this->isSvgFragmentReference($xlinkHref))
            ) {
                $badTarget = ($href !== null && !$this->isSvgFragmentReference($href)) ? $href : (string) $xlinkHref;
                $this->recordFinding($findings, 'removed_svg_external_use', '<use href="' . $badTarget . '">');
                $parent->removeChild($node);
                return;
            }
        }

        $this->sanitizeElementAttributes($node, $nowInSvg, $findings);
        $this->sanitizeChildNodes($doc, $node, $nowInSvg, $allowIframes, $findings);
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function sanitizeElementAttributes(DOMElement $element, bool $inSvg, array &$findings): void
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

            if (str_starts_with($name, 'on')) {
                $element->removeAttribute($rawName);
                $this->recordFinding($findings, 'removed_attribute', $name);
                continue;
            }

            if ($name === 'srcdoc') {
                $element->removeAttribute($rawName);
                $this->recordFinding($findings, 'removed_attribute', 'srcdoc');
                continue;
            }

            if ($name === 'formaction') {
                if ($this->isDangerousUrl($value)) {
                    $element->removeAttribute($rawName);
                    $this->recordFinding($findings, 'removed_attribute', 'formaction=' . $value);
                }
                continue;
            }

            if ($name === 'style') {
                if (!$inSvg) {
                    $element->removeAttribute($rawName);
                    $this->recordFinding($findings, 'removed_style_attribute', $value);
                } elseif ($this->isUnsafeSvgStyle($value)) {
                    $element->removeAttribute($rawName);
                    $this->recordFinding($findings, 'removed_svg_style_attribute', $value);
                }
                continue;
            }

            if ($name === 'srcset') {
                [$cleanSrcset, $removedCount, $badSample] = $this->sanitizeSrcset($value);
                if ($removedCount > 0) {
                    $this->recordFinding($findings, 'neutralized_url', 'srcset=' . $badSample, $removedCount);
                    if ($cleanSrcset === '') {
                        $element->removeAttribute($rawName);
                    } else {
                        $element->setAttribute($rawName, $cleanSrcset);
                    }
                }
                continue;
            }

            if (isset(self::URL_ATTRIBUTES[$name])) {
                if ($this->isDangerousUrl($value)) {
                    $this->recordFinding($findings, 'neutralized_url', $name . '=' . $value);
                    if (!$inSvg && $name === 'href') {
                        $element->setAttribute($rawName, '#');
                    } else {
                        $element->removeAttribute($rawName);
                    }
                }
            }
        }
    }

    /**
     * @return array{0: string, 1: int, 2: string} [sanitizedSrcset, removedCandidateCount, firstBadSample]
     */
    private function sanitizeSrcset(string $srcset): array
    {
        $candidates = $this->splitSrcsetCandidates($srcset);
        $kept = [];
        $removed = 0;
        $firstBad = '';

        foreach ($candidates as $candidate) {
            $trimmed = trim($candidate);
            if ($trimmed === '') {
                continue;
            }

            $parts = preg_split('/\s+/', $trimmed, 2);
            $url = is_array($parts) ? $parts[0] : '';

            if ($this->isDangerousUrl($url)) {
                $removed++;
                if ($firstBad === '') {
                    $firstBad = $url;
                }
                continue;
            }

            $kept[] = $trimmed;
        }

        return [implode(', ', $kept), $removed, $firstBad];
    }

    /**
     * Split a srcset attribute value into candidate strings without splitting
     * commas inside data: URLs.
     *
     * @return list<string>
     */
    private function splitSrcsetCandidates(string $srcset): array
    {
        $candidates = [];
        $len = strlen($srcset);
        $i = 0;

        while ($i < $len) {
            // Skip leading whitespace and commas.
            while ($i < $len && (ctype_space($srcset[$i]) || $srcset[$i] === ',')) {
                $i++;
            }
            if ($i >= $len) {
                break;
            }

            // Read URL token up to whitespace.
            $start = $i;
            while ($i < $len && !ctype_space($srcset[$i])) {
                $i++;
            }
            $urlToken = substr($srcset, $start, $i - $start);

            // A URL ending in a comma ends this candidate with no descriptor
            // (unless it's a bare data: scheme with no payload, still handled).
            if (str_ends_with($urlToken, ',')) {
                $urlToken = rtrim($urlToken, ',');
                if ($urlToken !== '') {
                    $candidates[] = $urlToken;
                }
                continue;
            }

            // Read optional descriptor up to the next top-level comma.
            $descStart = $i;
            $parenDepth = 0;
            while ($i < $len) {
                $ch = $srcset[$i];
                if ($ch === '(') {
                    $parenDepth++;
                } elseif ($ch === ')' && $parenDepth > 0) {
                    $parenDepth--;
                } elseif ($ch === ',' && $parenDepth === 0) {
                    break;
                }
                $i++;
            }

            $descriptor = trim(substr($srcset, $descStart, $i - $descStart));
            $candidates[] = $descriptor !== '' ? $urlToken . ' ' . $descriptor : $urlToken;

            if ($i < $len && $srcset[$i] === ',') {
                $i++;
            }
        }

        return $candidates;
    }

    private function isDangerousUrl(string $rawUrl): bool
    {
        $decoded = $this->decodeHtmlEntitiesDeep($rawUrl);
        $compact = preg_replace('/[\x00-\x20\x7F]+/', '', $decoded);
        if (!is_string($compact)) {
            return true;
        }

        $lower = strtolower($compact);

        foreach (self::DANGEROUS_URL_PREFIXES as $prefix) {
            if (str_starts_with($lower, $prefix)) {
                return true;
            }
        }

        return false;
    }

    private function decodeHtmlEntitiesDeep(string $value): string
    {
        $current = $value;

        for ($round = 0; $round < 3; $round++) {
            $next = preg_replace_callback(
                '/&#(?:[xX]0*([0-9a-fA-F]{1,6})|0*([0-9]{1,7}));?/',
                static function (array $matches): string {
                    $codePoint = $matches[1] !== ''
                        ? (int) hexdec($matches[1])
                        : (int) $matches[2];

                    if ($codePoint <= 0 || $codePoint > 0x10FFFF || ($codePoint >= 0xD800 && $codePoint <= 0xDFFF)) {
                        return '';
                    }

                    return (string) mb_chr($codePoint, 'UTF-8');
                },
                $current
            );

            $next = is_string($next) ? $next : $current;
            $next = html_entity_decode($next, ENT_QUOTES | ENT_HTML5, 'UTF-8');

            if ($next === $current) {
                break;
            }

            $current = $next;
        }

        return $current;
    }

    private function isStrictHttpsUrl(string $rawUrl): bool
    {
        if ($this->isDangerousUrl($rawUrl)) {
            return false;
        }

        $trimmed = trim($rawUrl);
        if ($trimmed === '' || preg_match('/[\x00-\x20\x7F]/', $trimmed) === 1) {
            return false;
        }

        $parts = parse_url($trimmed);
        if (!is_array($parts)) {
            return false;
        }

        $scheme = isset($parts['scheme']) ? strtolower((string) $parts['scheme']) : '';
        $host = isset($parts['host']) ? trim((string) $parts['host']) : '';

        return $scheme === 'https' && $host !== '';
    }

    private function isSvgFragmentReference(string $rawHref): bool
    {
        if ($this->isDangerousUrl($rawHref)) {
            return false;
        }

        $decoded = trim($this->decodeHtmlEntitiesDeep($rawHref));
        if ($decoded === '') {
            return false;
        }

        if (preg_match('/[\x00-\x20\x7F]/', $decoded) === 1) {
            return false;
        }

        return preg_match('/^#[^\s#]+$/', $decoded) === 1;
    }

    private function isUnsafeSvgStyle(string $style): bool
    {
        $normalized = $this->normalizeCssForSecurityCheck($style);

        if (
            preg_match('/expression\s*\(/i', $normalized) === 1
            || preg_match('/javascript\s*:/i', $normalized) === 1
            || preg_match('/vbscript\s*:/i', $normalized) === 1
            || preg_match('/@import(?![a-z0-9_-])/i', $normalized) === 1
            || preg_match('/behavior\s*:/i', $normalized) === 1
            || preg_match('/-moz-binding\s*:/i', $normalized) === 1
        ) {
            return true;
        }

        // Inside <svg> style attributes, every url(...) MUST target a local #fragment.
        $urls = $this->extractCssUrlTargets($normalized);
        foreach ($urls as $urlTarget) {
            if ($urlTarget === null) {
                return true;
            }

            $trimmed = trim($urlTarget);
            if ($trimmed === '' || preg_match('/^#[^\s#()\'"]+$/', $trimmed) !== 1) {
                return true;
            }
        }

        return false;
    }

    /**
     * @param list<int>                                        $allowedBreakpoints
     * @param array<string, array{count: int, sample: string}> $findings
     * @return array{0: string, 1: list<string>, 2: list<string>} [dialectCss, movedImports, movedOther]
     */
    private function sanitizeDialectCss(string $css, array $allowedBreakpoints, array &$findings): array
    {
        $css = $this->preScrubCss($css, $findings);
        if (trim($css) === '') {
            return ['', [], []];
        }

        $nodes = $this->parseCssNodes($css);
        $dialectOut = [];
        $movedImports = [];
        $movedOther = [];

        foreach ($nodes as $node) {
            $kind = $node['kind'];

            if ($kind === 'malformed') {
                if (trim($node['raw']) !== '') {
                    $this->recordFinding($findings, 'stripped_malformed_css', $node['raw']);
                }
                continue;
            }

            if ($kind === 'rule') {
                $selector = trim($this->stripCssComments($node['selector']));
                if ($selector === '' || $this->containsUnsafeCssInSelector($selector, $findings)) {
                    continue;
                }

                // A qualified rule whose body contains an unquoted nested `{` is not
                // flat dialect CSS (e.g. CSS nesting or malformed brace nesting).
                if ($this->bodyContainsNestedBlock($node['body'])) {
                    $scrubbed = $this->scrubLeftoverNode($node, $findings);
                    if ($scrubbed !== null) {
                        $this->recordFinding($findings, 'moved_to_leftover', $selector);
                        $movedOther[] = $scrubbed['css'];
                    }
                    continue;
                }

                $declResult = $this->scrubDeclarations($node['body'], $findings);
                if ($declResult['hadDeclarations'] && $declResult['keptDeclarations'] === 0) {
                    continue;
                }

                $formattedRule = $selector . ' { ' . $declResult['css'] . ' }';

                if ($this->isValidDialectSelector($selector)) {
                    $dialectOut[] = $formattedRule;
                } else {
                    $this->recordFinding($findings, 'moved_to_leftover', $selector);
                    $movedOther[] = $formattedRule;
                }
                continue;
            }

            if ($kind === 'at-block') {
                $name = $node['name'];
                $prelude = trim($this->stripCssComments($node['prelude']));

                if ($name === 'media') {
                    if ($this->containsUnsafeCssInHeader($prelude, $findings)) {
                        continue;
                    }

                    $matchedBreakpoint = $this->matchAllowedMediaBreakpoint($prelude, $allowedBreakpoints);
                    if ($matchedBreakpoint !== null) {
                        $innerNodes = $this->parseCssNodes($node['body']);
                        $validInnerRules = [];
                        $movedInnerCss = [];

                        foreach ($innerNodes as $innerNode) {
                            if ($innerNode['kind'] === 'rule' && !$this->bodyContainsNestedBlock($innerNode['body'])) {
                                $innerSel = trim($this->stripCssComments($innerNode['selector']));
                                if ($innerSel === '' || $this->containsUnsafeCssInSelector($innerSel, $findings)) {
                                    continue;
                                }

                                $declResult = $this->scrubDeclarations($innerNode['body'], $findings);
                                if ($declResult['hadDeclarations'] && $declResult['keptDeclarations'] === 0) {
                                    continue;
                                }

                                $formattedInner = $innerSel . ' { ' . $declResult['css'] . ' }';
                                if ($this->isValidDialectSelector($innerSel)) {
                                    $validInnerRules[] = $formattedInner;
                                } else {
                                    $this->recordFinding($findings, 'moved_to_leftover', '@media ' . $prelude . ' ' . $innerSel);
                                    $movedInnerCss[] = $formattedInner;
                                }
                                continue;
                            }

                            if ($innerNode['kind'] === 'malformed') {
                                if (trim($innerNode['raw']) !== '') {
                                    $this->recordFinding($findings, 'stripped_malformed_css', $innerNode['raw']);
                                }
                                continue;
                            }

                            $scrubbedInner = $this->scrubLeftoverNode($innerNode, $findings, false);
                            if ($scrubbedInner !== null) {
                                $sample = '@' . ($innerNode['name'] ?? 'rule');
                                $this->recordFinding($findings, 'moved_to_leftover', '@media ' . $prelude . ' ' . $sample);
                                $movedInnerCss[] = $scrubbedInner['css'];
                            }
                        }

                        $canonicalHeader = '@media (max-width: ' . $matchedBreakpoint . 'px)';
                        if ($validInnerRules !== []) {
                            $dialectOut[] = $canonicalHeader . " {\n" . implode("\n", $validInnerRules) . "\n}";
                        }
                        if ($movedInnerCss !== []) {
                            $movedOther[] = $canonicalHeader . " {\n" . implode("\n", $movedInnerCss) . "\n}";
                        }
                        continue;
                    }

                    // Non-allowed @media query -> scrub and move to leftover.
                    $scrubbedMedia = $this->scrubLeftoverNode($node, $findings);
                    if ($scrubbedMedia !== null) {
                        $this->recordFinding($findings, 'moved_to_leftover', '@media ' . $prelude);
                        $movedOther[] = $scrubbedMedia['css'];
                    }
                    continue;
                }

                if ($name === 'keyframes' || $name === '-webkit-keyframes') {
                    if ($prelude === '' || $this->containsUnsafeCssInHeader($prelude, $findings)) {
                        $this->recordFinding($findings, 'stripped_malformed_css', '@' . $name);
                        continue;
                    }

                    $keyframesBody = $this->scrubKeyframesBody($node['body'], $findings);
                    if ($keyframesBody !== '') {
                        $dialectOut[] = '@' . $name . ' ' . $prelude . " {\n" . $keyframesBody . "\n}";
                    }
                    continue;
                }

                // Any other at-block (@font-face, @supports, @layer, @container, @property, etc.).
                $scrubbedBlock = $this->scrubLeftoverNode($node, $findings);
                if ($scrubbedBlock !== null) {
                    $label = '@' . $name . ($prelude !== '' ? ' ' . $prelude : '');
                    $this->recordFinding($findings, 'moved_to_leftover', $label);
                    $movedOther[] = $scrubbedBlock['css'];
                }
                continue;
            }

            if ($kind === 'at-statement') {
                $scrubbedStmt = $this->scrubLeftoverNode($node, $findings);
                if ($scrubbedStmt !== null) {
                    $label = '@' . $node['name'] . ($node['prelude'] !== '' ? ' ' . trim($node['prelude']) : '');
                    $this->recordFinding($findings, 'moved_to_leftover', $label);
                    if ($scrubbedStmt['isImport']) {
                        $movedImports[] = $scrubbedStmt['css'];
                    } else {
                        $movedOther[] = $scrubbedStmt['css'];
                    }
                }
            }
        }

        return [trim(implode("\n", $dialectOut)), $movedImports, $movedOther];
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     * @return array{0: list<string>, 1: list<string>} [imports, otherRules]
     */
    private function sanitizeLeftoverCss(string $css, array &$findings): array
    {
        $css = $this->preScrubCss($css, $findings);
        if (trim($css) === '') {
            return [[], []];
        }

        $nodes = $this->parseCssNodes($css);
        $imports = [];
        $other = [];

        foreach ($nodes as $node) {
            if ($node['kind'] === 'malformed') {
                if (trim($node['raw']) !== '') {
                    $this->recordFinding($findings, 'stripped_malformed_css', $node['raw']);
                }
                continue;
            }

            $scrubbed = $this->scrubLeftoverNode($node, $findings);
            if ($scrubbed === null) {
                continue;
            }

            if ($scrubbed['isImport']) {
                $imports[] = $scrubbed['css'];
            } else {
                $other[] = $scrubbed['css'];
            }
        }

        return [$imports, $other];
    }

    /**
     * @param array<string, mixed>                             $node
     * @param array<string, array{count: int, sample: string}> $findings
     * @return array{isImport: bool, css: string}|null
     */
    private function scrubLeftoverNode(array $node, array &$findings, bool $allowImport = true): ?array
    {
        $kind = (string) ($node['kind'] ?? '');

        if ($kind === 'at-statement') {
            $name = (string) ($node['name'] ?? '');
            $prelude = trim($this->stripCssComments((string) ($node['prelude'] ?? '')));

            if ($name === 'import') {
                if (!$allowImport) {
                    $this->recordFinding($findings, 'stripped_unsafe_css', '@import ' . $prelude);
                    return null;
                }

                $importUrl = $this->extractImportUrl($prelude);
                if (
                    $importUrl === null
                    || !$this->isStrictHttpsUrl($importUrl)
                    || $this->containsUnsafeCssInHeader($prelude, $findings)
                ) {
                    $this->recordFinding($findings, 'stripped_unsafe_css', '@import ' . $prelude);
                    return null;
                }

                return [
                    'isImport' => true,
                    'css' => '@import ' . $prelude . ';',
                ];
            }

            if ($this->containsUnsafeCssInHeader($prelude, $findings)) {
                return null;
            }

            return [
                'isImport' => false,
                'css' => '@' . $name . ($prelude !== '' ? ' ' . $prelude : '') . ';',
            ];
        }

        if ($kind === 'rule') {
            $selector = trim($this->stripCssComments((string) ($node['selector'] ?? '')));
            if ($selector === '' || $this->containsUnsafeCssInSelector($selector, $findings)) {
                return null;
            }

            $body = (string) ($node['body'] ?? '');
            if ($this->bodyContainsNestedBlock($body)) {
                $nestedCss = $this->scrubMixedNestedBody($body, $findings);
                if ($nestedCss === '') {
                    return null;
                }

                return [
                    'isImport' => false,
                    'css' => $selector . " {\n" . $nestedCss . "\n}",
                ];
            }

            $declResult = $this->scrubDeclarations($body, $findings);
            if ($declResult['hadDeclarations'] && $declResult['keptDeclarations'] === 0) {
                return null;
            }

            return [
                'isImport' => false,
                'css' => $selector . ' { ' . $declResult['css'] . ' }',
            ];
        }

        if ($kind === 'at-block') {
            $name = (string) ($node['name'] ?? '');
            $prelude = trim($this->stripCssComments((string) ($node['prelude'] ?? '')));
            $body = (string) ($node['body'] ?? '');

            if ($name === 'import') {
                $this->recordFinding($findings, 'stripped_unsafe_css', '@import ' . $prelude);
                return null;
            }

            if ($this->containsUnsafeCssInHeader($prelude, $findings)) {
                return null;
            }

            if ($name === 'keyframes' || str_ends_with($name, '-keyframes')) {
                $kfBody = $this->scrubKeyframesBody($body, $findings);
                if ($kfBody === '') {
                    return null;
                }

                return [
                    'isImport' => false,
                    'css' => '@' . $name . ($prelude !== '' ? ' ' . $prelude : '') . " {\n" . $kfBody . "\n}",
                ];
            }

            if (in_array($name, ['font-face', 'property', 'page', 'counter-style', 'font-palette-values'], true)) {
                $declResult = $this->scrubDeclarations($body, $findings);
                if ($declResult['keptDeclarations'] === 0) {
                    return null;
                }

                return [
                    'isImport' => false,
                    'css' => '@' . $name . ($prelude !== '' ? ' ' . $prelude : '') . ' { ' . $declResult['css'] . ' }',
                ];
            }

            // Recursive block at-rules (@media, @supports, @layer, @container, @scope).
            $innerNodes = $this->parseCssNodes($body);
            $innerOut = [];
            foreach ($innerNodes as $innerNode) {
                if ($innerNode['kind'] === 'malformed') {
                    if (trim($innerNode['raw']) !== '') {
                        $this->recordFinding($findings, 'stripped_malformed_css', $innerNode['raw']);
                    }
                    continue;
                }

                $scrubbedInner = $this->scrubLeftoverNode($innerNode, $findings, false);
                if ($scrubbedInner !== null) {
                    $innerOut[] = $scrubbedInner['css'];
                }
            }

            if ($innerOut === []) {
                return null;
            }

            return [
                'isImport' => false,
                'css' => '@' . $name . ($prelude !== '' ? ' ' . $prelude : '') . " {\n" . implode("\n", $innerOut) . "\n}",
            ];
        }

        return null;
    }

    /**
     * Scrub a rule body that contains nested CSS blocks (e.g. CSS nesting in leftover CSS).
     *
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function scrubMixedNestedBody(string $body, array &$findings): string
    {
        $parts = [];
        $len = strlen($body);
        $pos = 0;

        while ($pos < $len) {
            $pos = $this->skipWhitespaceAndComments($body, $pos, $len);
            if ($pos >= $len) {
                break;
            }

            if ($body[$pos] === '}' || $body[$pos] === ';') {
                $pos++;
                continue;
            }

            $segmentStart = $pos;
            $delim = '';
            $pos = $this->scanUntilDelimiter($body, $pos, $len, [';', '{', '}'], $delim);
            $segment = substr($body, $segmentStart, $pos - $segmentStart);

            if ($delim === '{') {
                [$innerBody, $nextPos] = $this->readBalancedBlock($body, $pos, $len);
                $pos = $nextPos;
                $trimmedHeader = trim($this->stripCssComments($segment));

                if (str_starts_with($trimmedHeader, '@')) {
                    [$atName, $atPrelude] = $this->splitAtRuleHeader($trimmedHeader);
                    $scrubbed = $this->scrubLeftoverNode([
                        'kind' => 'at-block',
                        'name' => $atName,
                        'prelude' => $atPrelude,
                        'body' => $innerBody,
                        'raw' => '',
                        'unbalanced' => false,
                    ], $findings, false);
                } else {
                    $scrubbed = $this->scrubLeftoverNode([
                        'kind' => 'rule',
                        'selector' => $trimmedHeader,
                        'body' => $innerBody,
                        'raw' => '',
                        'unbalanced' => false,
                    ], $findings, false);
                }

                if ($scrubbed !== null) {
                    $parts[] = $scrubbed['css'];
                }
            } else {
                if ($delim === ';') {
                    $pos++;
                }
                $declResult = $this->scrubDeclarations($segment, $findings);
                if ($declResult['keptDeclarations'] > 0) {
                    $parts[] = $declResult['css'];
                }
            }
        }

        return implode("\n", $parts);
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function scrubKeyframesBody(string $body, array &$findings): string
    {
        $steps = $this->parseCssNodes($body);
        $keptSteps = [];

        foreach ($steps as $step) {
            if ($step['kind'] !== 'rule') {
                continue;
            }

            $stepSelector = trim($this->stripCssComments($step['selector']));
            if ($stepSelector === '' || $this->containsUnsafeCssInHeader($stepSelector, $findings)) {
                continue;
            }

            $declResult = $this->scrubDeclarations($step['body'], $findings);
            if ($declResult['hadDeclarations'] && $declResult['keptDeclarations'] === 0) {
                continue;
            }

            $keptSteps[] = $stepSelector . ' { ' . $declResult['css'] . ' }';
        }

        return implode("\n", $keptSteps);
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     * @return array{css: string, hadDeclarations: bool, keptDeclarations: int}
     */
    private function scrubDeclarations(string $body, array &$findings): array
    {
        $rawDeclarations = $this->splitDeclarations($body);
        $kept = [];
        $hadDeclarations = false;

        foreach ($rawDeclarations as $rawDeclaration) {
            $trimmed = trim($rawDeclaration);
            if ($trimmed === '') {
                continue;
            }

            $colonPos = $this->findTopLevelColon($trimmed);
            if ($colonPos === null) {
                continue;
            }

            $hadDeclarations = true;
            $prop = trim(substr($trimmed, 0, $colonPos));
            $value = trim(substr($trimmed, $colonPos + 1));

            if ($prop === '') {
                continue;
            }

            $propNorm = strtolower(trim($this->normalizeCssForSecurityCheck($prop)));
            $valueNorm = $this->normalizeCssForSecurityCheck($value);

            if (
                $propNorm === 'behavior'
                || $propNorm === '-moz-binding'
                || preg_match('/expression\s*\(/i', $valueNorm) === 1
                || preg_match('/behavior\s*:/i', $valueNorm) === 1
                || preg_match('/-moz-binding\s*:/i', $valueNorm) === 1
                || $this->containsUnsafeCssUrl($valueNorm)
            ) {
                $this->recordFinding($findings, 'stripped_unsafe_css', $prop . ': ' . $value);
                continue;
            }

            $kept[] = $prop . ': ' . $value . ';';
        }

        return [
            'css' => implode(' ', $kept),
            'hadDeclarations' => $hadDeclarations,
            'keptDeclarations' => count($kept),
        ];
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function preScrubCss(string $css, array &$findings): string
    {
        if (str_contains($css, "\0")) {
            $nullCount = substr_count($css, "\0");
            $css = str_replace("\0", '', $css);
            $this->recordFinding($findings, 'stripped_null_bytes', '\0', $nullCount);
        }

        $styleCount = 0;
        $cleaned = preg_replace('/<\/style\b[^>]*>?|<\/style/i', '', $css, -1, $styleCount);
        if (is_string($cleaned) && $styleCount > 0) {
            $css = $cleaned;
            $this->recordFinding($findings, 'stripped_unsafe_css', '</style>', $styleCount);
        }

        $commentOpenCount = 0;
        $cleaned = preg_replace('/<!--/', '', $css, -1, $commentOpenCount);
        if (is_string($cleaned) && $commentOpenCount > 0) {
            $css = $cleaned;
            $this->recordFinding($findings, 'stripped_html_comment_opener', '<!--', $commentOpenCount);
        }

        $cleaned = preg_replace('/-->/', '', $css);
        if (is_string($cleaned)) {
            $css = $cleaned;
        }

        return $css;
    }

    /**
     * Final pass ensuring re-assembled CSS cannot contain </style, <!--, or null bytes.
     *
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function finalDefenseCssScrub(string $css, array &$findings): string
    {
        if ($css === '') {
            return '';
        }

        return trim($this->preScrubCss($css, $findings));
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function containsUnsafeCssInSelector(string $selector, array &$findings): bool
    {
        if ($this->containsUnsafeCssInHeader($selector, $findings)) {
            return true;
        }

        if ($this->hasUnquotedChar($selector, '<')) {
            $this->recordFinding($findings, 'stripped_unsafe_css', $selector);
            return true;
        }

        return false;
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function containsUnsafeCssInHeader(string $header, array &$findings): bool
    {
        $normalized = $this->normalizeCssForSecurityCheck($header);

        if (
            preg_match('/expression\s*\(/i', $normalized) === 1
            || preg_match('/behavior\s*:/i', $normalized) === 1
            || preg_match('/-moz-binding\s*:/i', $normalized) === 1
            || preg_match('/<\/?(?:script|style)\b/i', $normalized) === 1
            || $this->containsUnsafeCssUrl($normalized)
        ) {
            $this->recordFinding($findings, 'stripped_unsafe_css', $header);
            return true;
        }

        return false;
    }

    private function containsUnsafeCssUrl(string $normalizedCss): bool
    {
        $targets = $this->extractCssUrlTargets($normalizedCss);
        foreach ($targets as $target) {
            if ($target === null) {
                continue;
            }

            $compact = preg_replace('/[\x00-\x20\x7F]+/', '', $target);
            if (!is_string($compact)) {
                return true;
            }

            $lower = strtolower($compact);
            if (
                str_starts_with($lower, 'javascript:')
                || str_starts_with($lower, 'vbscript:')
                || str_starts_with($lower, 'data:text/html')
            ) {
                return true;
            }
        }

        return false;
    }

    /**
     * Extract the unquoted target string of every `url(...)` call in normalized CSS.
     * A `null` entry signals an unclosed/malformed `url(`.
     *
     * @return list<string|null>
     */
    private function extractCssUrlTargets(string $css): array
    {
        $targets = [];
        $len = strlen($css);
        $offset = 0;

        while ($offset < $len) {
            if (preg_match('/\burl\s*\(/i', $css, $match, PREG_OFFSET_CAPTURE, $offset) !== 1) {
                break;
            }

            $startPos = (int) $match[0][1] + strlen($match[0][0]);
            $i = $startPos;

            while ($i < $len && ctype_space($css[$i])) {
                $i++;
            }

            if ($i >= $len) {
                $targets[] = null;
                break;
            }

            $quote = $css[$i];
            if ($quote === '"' || $quote === "'") {
                $i++;
                $buf = '';
                $closedQuote = false;
                while ($i < $len) {
                    $ch = $css[$i];
                    if ($ch === '\\' && $i + 1 < $len) {
                        $buf .= $css[$i + 1];
                        $i += 2;
                        continue;
                    }
                    if ($ch === $quote) {
                        $closedQuote = true;
                        $i++;
                        break;
                    }
                    $buf .= $ch;
                    $i++;
                }

                while ($i < $len && $css[$i] !== ')') {
                    $i++;
                }

                $targets[] = ($closedQuote && $i < $len && $css[$i] === ')') ? $buf : null;
                $offset = min($len, $i + 1);
            } else {
                $buf = '';
                $closed = false;
                while ($i < $len) {
                    $ch = $css[$i];
                    if ($ch === '\\' && $i + 1 < $len) {
                        $buf .= $css[$i + 1];
                        $i += 2;
                        continue;
                    }
                    if ($ch === ')') {
                        $closed = true;
                        $i++;
                        break;
                    }
                    $buf .= $ch;
                    $i++;
                }

                $targets[] = $closed ? trim($buf) : null;
                $offset = $i;
            }
        }

        return $targets;
    }

    /**
     * Extract the URL argument from an `@import` prelude (supports string or url(...) forms).
     */
    private function extractImportUrl(string $prelude): ?string
    {
        $normalized = trim($this->stripCssComments($prelude));
        if ($normalized === '') {
            return null;
        }

        $first = $normalized[0];
        if ($first === '"' || $first === "'") {
            $len = strlen($normalized);
            $buf = '';
            for ($i = 1; $i < $len; $i++) {
                $ch = $normalized[$i];
                if ($ch === '\\' && $i + 1 < $len) {
                    $buf .= $normalized[$i + 1];
                    $i++;
                    continue;
                }
                if ($ch === $first) {
                    return $this->decodeCssEscapes($buf);
                }
                $buf .= $ch;
            }

            return null;
        }

        if (preg_match('/^url\s*\(/i', $normalized) === 1) {
            $targets = $this->extractCssUrlTargets($this->decodeCssEscapes($normalized));
            if ($targets === [] || $targets[0] === null) {
                return null;
            }

            return $targets[0];
        }

        return null;
    }

    /**
     * Verify whether a selector satisfies the Oxygen dialect rule:
     * starts with a CSS class selector (including escaped class characters like `.md\:flex`)
     * and contains no comma (outside quoted attribute values or escapes).
     */
    private function isValidDialectSelector(string $selector): bool
    {
        $clean = trim($this->stripCssComments($selector));
        if ($clean === '' || $clean[0] !== '.') {
            return false;
        }

        if ($this->hasUnquotedComma($clean)) {
            return false;
        }

        // Match leading `.className` allowing CSS backslash escapes and hex escapes.
        $classIdentPattern = '(?:\\\\[0-9A-Fa-f]{1,6}[ \t\n\r\f]?|\\\\[^\r\n\f]|[^\x00-\x20\\\\.:#\\[\\]>+~,()\'\"\/@;{}!])+';
        if (preg_match('/^\.(' . $classIdentPattern . ')(.*)$/su', $clean, $matches) !== 1) {
            return false;
        }

        $remainder = $matches[2];
        if ($remainder === '') {
            return true;
        }

        $nextChar = $remainder[0];
        if (!in_array($nextChar, [':', '.', '[', '>', '+', '~', ' ', "\t", "\n", "\r"], true)) {
            return false;
        }

        return true;
    }

    private function hasUnquotedComma(string $selector): bool
    {
        return $this->hasUnquotedChar($selector, ',');
    }

    private function hasUnquotedChar(string $text, string $targetChar): bool
    {
        $len = strlen($text);
        $inQuote = null;

        for ($i = 0; $i < $len; $i++) {
            $ch = $text[$i];

            if ($ch === '\\' && $i + 1 < $len) {
                $i++;
                continue;
            }

            if ($inQuote !== null) {
                if ($ch === $inQuote) {
                    $inQuote = null;
                }
                continue;
            }

            if ($ch === '"' || $ch === "'") {
                $inQuote = $ch;
                continue;
            }

            if ($ch === $targetChar) {
                return true;
            }
        }

        return false;
    }

    /**
     * Match `@media (max-width: Npx)` against the allowed breakpoint list.
     *
     * @param list<int> $allowedBreakpoints
     */
    private function matchAllowedMediaBreakpoint(string $prelude, array $allowedBreakpoints): ?int
    {
        $clean = trim($this->stripCssComments($prelude));
        if (preg_match('/^\(\s*max-width\s*:\s*(\d+)px\s*\)$/i', $clean, $matches) !== 1) {
            return null;
        }

        $width = (int) $matches[1];

        return in_array($width, $allowedBreakpoints, true) ? $width : null;
    }

    /**
     * Tolerant top-level CSS tokenizer that handles strings containing braces,
     * comments, escapes, and unbalanced braces without throwing or hanging.
     *
     * @return list<array{kind: string, name?: string, prelude?: string, selector?: string, body?: string, raw: string, unbalanced?: bool}>
     */
    private function parseCssNodes(string $css): array
    {
        $nodes = [];
        $len = strlen($css);
        $pos = 0;

        while ($pos < $len) {
            $pos = $this->skipWhitespaceAndComments($css, $pos, $len);
            if ($pos >= $len) {
                break;
            }

            if ($css[$pos] === '}') {
                $nodes[] = [
                    'kind' => 'malformed',
                    'raw' => '}',
                ];
                $pos++;
                continue;
            }

            if ($css[$pos] === ';') {
                $pos++;
                continue;
            }

            $nodeStart = $pos;

            if ($css[$pos] === '@') {
                $delim = '';
                $pos = $this->scanUntilDelimiter($css, $pos, $len, [';', '{', '}'], $delim);
                $header = substr($css, $nodeStart, $pos - $nodeStart);
                [$atName, $atPrelude] = $this->splitAtRuleHeader($header);

                if ($delim === '{') {
                    [$body, $nextPos, $unbalanced] = $this->readBalancedBlock($css, $pos, $len);
                    $nodes[] = [
                        'kind' => 'at-block',
                        'name' => $atName,
                        'prelude' => $atPrelude,
                        'body' => $body,
                        'raw' => substr($css, $nodeStart, $nextPos - $nodeStart),
                        'unbalanced' => $unbalanced,
                    ];
                    $pos = $nextPos;
                } elseif ($delim === ';') {
                    $pos++;
                    $nodes[] = [
                        'kind' => 'at-statement',
                        'name' => $atName,
                        'prelude' => $atPrelude,
                        'raw' => substr($css, $nodeStart, $pos - $nodeStart),
                    ];
                } else {
                    if ($atName !== '') {
                        $nodes[] = [
                            'kind' => 'at-statement',
                            'name' => $atName,
                            'prelude' => $atPrelude,
                            'raw' => $header,
                        ];
                    } else {
                        $nodes[] = [
                            'kind' => 'malformed',
                            'raw' => $header,
                        ];
                    }
                    if ($delim === '}') {
                        $pos++;
                    }
                }

                continue;
            }

            $delim = '';
            $pos = $this->scanUntilDelimiter($css, $pos, $len, ['{', ';', '}'], $delim);
            $selector = substr($css, $nodeStart, $pos - $nodeStart);

            if ($delim === '{') {
                [$body, $nextPos, $unbalanced] = $this->readBalancedBlock($css, $pos, $len);
                $nodes[] = [
                    'kind' => 'rule',
                    'selector' => $selector,
                    'body' => $body,
                    'raw' => substr($css, $nodeStart, $nextPos - $nodeStart),
                    'unbalanced' => $unbalanced,
                ];
                $pos = $nextPos;
            } else {
                if ($delim === ';' || $delim === '}') {
                    $pos++;
                }
                $nodes[] = [
                    'kind' => 'malformed',
                    'raw' => $selector . $delim,
                ];
            }
        }

        return $nodes;
    }

    /**
     * @return array{0: string, 1: string} [lowercaseAtName, prelude]
     */
    private function splitAtRuleHeader(string $header): array
    {
        $clean = ltrim($this->stripCssComments($header));
        if (!str_starts_with($clean, '@')) {
            return ['', ''];
        }

        if (preg_match('/^@([a-zA-Z0-9_-]+)\s*(.*)$/s', $clean, $matches) !== 1) {
            return ['', ''];
        }

        return [strtolower($matches[1]), trim($matches[2])];
    }

    /**
     * Advance past whitespace and CSS block comments.
     */
    private function skipWhitespaceAndComments(string $css, int $pos, int $len): int
    {
        while ($pos < $len) {
            if (ctype_space($css[$pos])) {
                $pos++;
                continue;
            }

            if ($css[$pos] === '/' && $pos + 1 < $len && $css[$pos + 1] === '*') {
                $close = strpos($css, '*/', $pos + 2);
                if ($close === false) {
                    return $len;
                }
                $pos = $close + 2;
                continue;
            }

            break;
        }

        return $pos;
    }

    /**
     * Scan until one of `$stopChars` is hit at nesting depth 0 (outside strings,
     * comments, escapes, parentheses, and square brackets).
     *
     * @param list<string> $stopChars
     */
    private function scanUntilDelimiter(
        string $css,
        int $pos,
        int $len,
        array $stopChars,
        string &$foundDelimiter
    ): int {
        $foundDelimiter = '';
        $parenDepth = 0;
        $bracketDepth = 0;
        $inQuote = null;

        while ($pos < $len) {
            $ch = $css[$pos];

            if ($inQuote !== null) {
                if ($ch === '\\' && $pos + 1 < $len) {
                    $pos += 2;
                    continue;
                }
                if ($ch === $inQuote || $ch === "\n" || $ch === "\r") {
                    $inQuote = null;
                }
                $pos++;
                continue;
            }

            if ($ch === '\\' && $pos + 1 < $len) {
                $pos += 2;
                continue;
            }

            if ($ch === '/' && $pos + 1 < $len && $css[$pos + 1] === '*') {
                $close = strpos($css, '*/', $pos + 2);
                if ($close === false) {
                    return $len;
                }
                $pos = $close + 2;
                continue;
            }

            if ($ch === '"' || $ch === "'") {
                $inQuote = $ch;
                $pos++;
                continue;
            }

            if ($ch === '(') {
                $parenDepth++;
                $pos++;
                continue;
            }

            if ($ch === ')' && $parenDepth > 0) {
                $parenDepth--;
                $pos++;
                continue;
            }

            if ($ch === '[') {
                $bracketDepth++;
                $pos++;
                continue;
            }

            if ($ch === ']' && $bracketDepth > 0) {
                $bracketDepth--;
                $pos++;
                continue;
            }

            if ($parenDepth === 0 && $bracketDepth === 0 && in_array($ch, $stopChars, true)) {
                $foundDelimiter = $ch;
                return $pos;
            }

            $pos++;
        }

        return $len;
    }

    /**
     * Read from an opening `{` at `$openBracePos` to its matching closing `}`.
     *
     * @return array{0: string, 1: int, 2: bool} [innerBody, nextPosAfterClosingBrace, wasUnbalanced]
     */
    private function readBalancedBlock(string $css, int $openBracePos, int $len): array
    {
        $pos = $openBracePos + 1;
        $bodyStart = $pos;
        $depth = 1;
        $inQuote = null;

        while ($pos < $len) {
            $ch = $css[$pos];

            if ($inQuote !== null) {
                if ($ch === '\\' && $pos + 1 < $len) {
                    $pos += 2;
                    continue;
                }
                if ($ch === $inQuote || $ch === "\n" || $ch === "\r") {
                    $inQuote = null;
                }
                $pos++;
                continue;
            }

            if ($ch === '\\' && $pos + 1 < $len) {
                $pos += 2;
                continue;
            }

            if ($ch === '/' && $pos + 1 < $len && $css[$pos + 1] === '*') {
                $close = strpos($css, '*/', $pos + 2);
                if ($close === false) {
                    return [substr($css, $bodyStart, $len - $bodyStart), $len, true];
                }
                $pos = $close + 2;
                continue;
            }

            if ($ch === '"' || $ch === "'") {
                $inQuote = $ch;
                $pos++;
                continue;
            }

            if ($ch === '{') {
                $depth++;
            } elseif ($ch === '}') {
                $depth--;
                if ($depth === 0) {
                    return [substr($css, $bodyStart, $pos - $bodyStart), $pos + 1, false];
                }
            }

            $pos++;
        }

        return [substr($css, $bodyStart, $len - $bodyStart), $len, true];
    }

    /**
     * Check whether a rule body contains an unquoted, uncommented `{`.
     */
    private function bodyContainsNestedBlock(string $body): bool
    {
        $len = strlen($body);
        $inQuote = null;

        for ($i = 0; $i < $len; $i++) {
            $ch = $body[$i];

            if ($inQuote !== null) {
                if ($ch === '\\' && $i + 1 < $len) {
                    $i++;
                    continue;
                }
                if ($ch === $inQuote || $ch === "\n" || $ch === "\r") {
                    $inQuote = null;
                }
                continue;
            }

            if ($ch === '\\' && $i + 1 < $len) {
                $i++;
                continue;
            }

            if ($ch === '/' && $i + 1 < $len && $body[$i + 1] === '*') {
                $close = strpos($body, '*/', $i + 2);
                if ($close === false) {
                    return false;
                }
                $i = $close + 1;
                continue;
            }

            if ($ch === '"' || $ch === "'") {
                $inQuote = $ch;
                continue;
            }

            if ($ch === '{') {
                return true;
            }
        }

        return false;
    }

    /**
     * Split a flat CSS declaration list on top-level semicolons.
     *
     * @return list<string>
     */
    private function splitDeclarations(string $body): array
    {
        $parts = [];
        $len = strlen($body);
        $start = 0;
        $parenDepth = 0;
        $bracketDepth = 0;
        $braceDepth = 0;
        $inQuote = null;

        for ($i = 0; $i < $len; $i++) {
            $ch = $body[$i];

            if ($inQuote !== null) {
                if ($ch === '\\' && $i + 1 < $len) {
                    $i++;
                    continue;
                }
                if ($ch === $inQuote || $ch === "\n" || $ch === "\r") {
                    $inQuote = null;
                }
                continue;
            }

            if ($ch === '\\' && $i + 1 < $len) {
                $i++;
                continue;
            }

            if ($ch === '/' && $i + 1 < $len && $body[$i + 1] === '*') {
                $close = strpos($body, '*/', $i + 2);
                if ($close === false) {
                    break;
                }
                $i = $close + 1;
                continue;
            }

            if ($ch === '"' || $ch === "'") {
                $inQuote = $ch;
                continue;
            }

            if ($ch === '(') {
                $parenDepth++;
            } elseif ($ch === ')' && $parenDepth > 0) {
                $parenDepth--;
            } elseif ($ch === '[') {
                $bracketDepth++;
            } elseif ($ch === ']' && $bracketDepth > 0) {
                $bracketDepth--;
            } elseif ($ch === '{') {
                $braceDepth++;
            } elseif ($ch === '}' && $braceDepth > 0) {
                $braceDepth--;
            } elseif ($ch === ';' && $parenDepth === 0 && $bracketDepth === 0 && $braceDepth === 0) {
                $parts[] = substr($body, $start, $i - $start);
                $start = $i + 1;
            }
        }

        if ($start < $len) {
            $parts[] = substr($body, $start);
        }

        return $parts;
    }

    private function findTopLevelColon(string $declaration): ?int
    {
        $len = strlen($declaration);
        $inQuote = null;

        for ($i = 0; $i < $len; $i++) {
            $ch = $declaration[$i];

            if ($inQuote !== null) {
                if ($ch === '\\' && $i + 1 < $len) {
                    $i++;
                    continue;
                }
                if ($ch === $inQuote) {
                    $inQuote = null;
                }
                continue;
            }

            if ($ch === '\\' && $i + 1 < $len) {
                $i++;
                continue;
            }

            if ($ch === '/' && $i + 1 < $len && $declaration[$i + 1] === '*') {
                $close = strpos($declaration, '*/', $i + 2);
                if ($close === false) {
                    return null;
                }
                $i = $close + 1;
                continue;
            }

            if ($ch === '"' || $ch === "'") {
                $inQuote = $ch;
                continue;
            }

            if ($ch === ':') {
                return $i;
            }
        }

        return null;
    }

    private function normalizeCssForSecurityCheck(string $css): string
    {
        $stripped = $this->stripCssComments($css);
        $decoded = $this->decodeCssEscapes($stripped);
        $cleaned = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/', '', $decoded);

        return is_string($cleaned) ? $cleaned : $decoded;
    }

    private function stripCssComments(string $css): string
    {
        $len = strlen($css);
        $out = '';
        $inQuote = null;

        for ($i = 0; $i < $len; $i++) {
            $ch = $css[$i];

            if ($inQuote !== null) {
                $out .= $ch;
                if ($ch === '\\' && $i + 1 < $len) {
                    $out .= $css[$i + 1];
                    $i++;
                    continue;
                }
                if ($ch === $inQuote || $ch === "\n" || $ch === "\r") {
                    $inQuote = null;
                }
                continue;
            }

            if ($ch === '\\' && $i + 1 < $len) {
                $out .= $ch . $css[$i + 1];
                $i++;
                continue;
            }

            if ($ch === '"' || $ch === "'") {
                $inQuote = $ch;
                $out .= $ch;
                continue;
            }

            if ($ch === '/' && $i + 1 < $len && $css[$i + 1] === '*') {
                $close = strpos($css, '*/', $i + 2);
                if ($close === false) {
                    break;
                }
                $i = $close + 1;
                continue;
            }

            $out .= $ch;
        }

        return $out;
    }

    private function decodeCssEscapes(string $css): string
    {
        if (!str_contains($css, '\\')) {
            return $css;
        }

        $decoded = preg_replace_callback(
            '/\\\\(?:([0-9a-fA-F]{1,6})[ \t\n\r\f]?|([^\r\n\f]))/u',
            static function (array $matches): string {
                if ($matches[1] !== '') {
                    $codePoint = (int) hexdec($matches[1]);
                    if ($codePoint <= 0 || $codePoint > 0x10FFFF || ($codePoint >= 0xD800 && $codePoint <= 0xDFFF)) {
                        return '';
                    }

                    return (string) mb_chr($codePoint, 'UTF-8');
                }

                return $matches[2];
            },
            $css
        );

        return is_string($decoded) ? $decoded : $css;
    }

    /**
     * @return list<DOMNode>
     */
    private function childNodesSnapshot(DOMNode $parent): array
    {
        $nodes = [];
        foreach ($parent->childNodes as $child) {
            $nodes[] = $child;
        }

        return $nodes;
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
        foreach ($widths as $width) {
            if (is_int($width) && $width > 0) {
                $normalized[$width] = $width;
            }
        }

        if ($normalized === []) {
            return self::DEFAULT_ALLOWED_BREAKPOINTS;
        }

        $values = array_values($normalized);
        rsort($values, SORT_NUMERIC);

        return $values;
    }

    /**
     * @param array<string, array{count: int, sample: string}> $findings
     */
    private function recordFinding(array &$findings, string $type, string $sample, int $increment = 1): void
    {
        if (!isset($findings[$type])) {
            $findings[$type] = [
                'count' => 0,
                'sample' => $this->truncateSample($sample),
            ];
        }

        $findings[$type]['count'] += $increment;
    }

    private function truncateSample(string $sample): string
    {
        $clean = str_replace("\0", '', $sample);
        $clean = preg_replace('/\s+/', ' ', trim($clean));
        $clean = is_string($clean) ? $clean : '';

        if (strlen($clean) <= self::MAX_SAMPLE_LENGTH) {
            return $clean;
        }

        return substr($clean, 0, self::MAX_SAMPLE_LENGTH - 3) . '...';
    }
}
