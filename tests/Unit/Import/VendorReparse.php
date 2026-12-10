<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Import;

use DOMDocument;
use DOMElement;
use DOMNode;

/**
 * Test oracle replaying Oxygen 6.2.3's `Oxygen_Html_To_Page_Converter::parse_fragment()`
 * pre-transform, DOMDocument re-parse, style extraction, and serialisation.
 */
final class VendorReparse
{
    /** @var array<string, true> */
    private const BANNED_TAGS = [
        'script' => true, 'object' => true, 'embed' => true, 'applet' => true,
        'meta' => true, 'base' => true, 'link' => true, 'frame' => true,
        'frameset' => true, 'plaintext' => true, 'xmp' => true, 'foreignobject' => true,
        'noscript' => true, 'template' => true, 'noembed' => true, 'noframes' => true,
    ];

    /**
     * Combine dialect CSS + HTML exactly as ImportService does, replay the vendor's
     * CDATA strip + DOMDocument::loadHTML inside `<div id="__bdmcp_root__">`, and
     * inspect the resulting DOM and serialised output for security violations.
     *
     * @return array{
     *     serialized: string,
     *     styleCount: int,
     *     styleText: string,
     *     violations: list<string>
     * }
     */
    public static function replayAndInspect(string $html, string $css = '', string $leftoverCss = ''): array
    {
        $fragment = $css !== '' ? "<style>\n" . $css . "\n</style>\n" . $html : $html;

        // Exact vendor pre-transform from Oxygen_Html_To_Page_Converter::parse_fragment().
        $vendorInput = str_replace(['<![CDATA[', ']]>'], '', $fragment);
        $wrapped = '<meta charset="utf-8"><div id="__bdmcp_root__">' . $vendorInput . '</div>';

        $doc = new DOMDocument();
        $doc->preserveWhiteSpace = true;
        $doc->formatOutput = false;

        $prev = libxml_use_internal_errors(true);
        $doc->loadHTML($wrapped, LIBXML_HTML_NODEFDTD);
        libxml_clear_errors();
        libxml_use_internal_errors($prev);

        $root = null;
        foreach ($doc->getElementsByTagName('div') as $div) {
            if ($div->getAttribute('id') === '__bdmcp_root__') {
                $root = $div;
                break;
            }
        }

        $violations = [];
        if (!$root instanceof DOMElement) {
            return [
                'serialized' => '',
                'styleCount' => 0,
                'styleText' => '',
                'violations' => ['Vendor root container __bdmcp_root__ missing after parse.'],
            ];
        }

        $expectedStyles = $css !== '' ? 1 : 0;
        $styleNodes = iterator_to_array($root->getElementsByTagName('style'), false);
        $styleCount = count($styleNodes);
        $styleText = '';

        if ($styleCount !== $expectedStyles) {
            $violations[] = sprintf('Expected %d <style> node(s), found %d.', $expectedStyles, $styleCount);
        }

        foreach ($styleNodes as $styleNode) {
            if ($styleNode instanceof DOMElement) {
                $text = $styleNode->textContent;
                $styleText .= $text;
                if (str_contains($text, '</') || stripos($text, '</style') !== false) {
                    $violations[] = 'Extracted <style> text contains raw "</" or "</style".';
                }
                if ($styleNode->parentNode !== null) {
                    $styleNode->parentNode->removeChild($styleNode);
                }
            }
        }

        if ($leftoverCss !== '') {
            $vendorLeftover = str_replace(['<![CDATA[', ']]>'], '', $leftoverCss);
            if (str_contains($vendorLeftover, '</') || stripos($vendorLeftover, '</style') !== false) {
                $violations[] = 'Leftover CSS contains raw "</" or "</style".';
            }
        }

        $body = $doc->getElementsByTagName('body')->item(0);
        if ($body instanceof DOMElement) {
            foreach ($body->childNodes as $bodyChild) {
                if ($bodyChild !== $root) {
                    self::inspectNode($bodyChild, $violations);
                }
            }
        }

        $serialized = '';
        foreach ($root->childNodes as $child) {
            self::inspectNode($child, $violations);
            $out = $doc->saveHTML($child);
            if (is_string($out)) {
                $serialized .= $out;
            }
        }

        return [
            'serialized' => $serialized,
            'styleCount' => $styleCount,
            'styleText' => $styleText,
            'violations' => $violations,
        ];
    }

    /**
     * @param list<string> $violations
     */
    private static function inspectNode(DOMNode $node, array &$violations): void
    {
        if ($node->nodeType === XML_COMMENT_NODE) {
            $violations[] = 'Found HTML comment node after vendor re-parse.';
            return;
        }
        if ($node->nodeType === XML_CDATA_SECTION_NODE) {
            $violations[] = 'Found CDATA node after vendor re-parse.';
            return;
        }
        if ($node->nodeType === XML_PI_NODE) {
            $violations[] = 'Found processing instruction node after vendor re-parse.';
            return;
        }
        if (!$node instanceof DOMElement) {
            return;
        }

        $tag = strtolower($node->tagName);
        if (isset(self::BANNED_TAGS[$tag])) {
            $violations[] = 'Found banned element <' . $tag . '>.';
        }

        if ($node->hasAttributes()) {
            foreach ($node->attributes as $attr) {
                $name = strtolower($attr->nodeName);
                $local = str_contains($name, ':') ? substr($name, (int) strrpos($name, ':') + 1) : $name;
                $val = $attr->value;

                if (str_starts_with($name, 'on') || str_starts_with($local, 'on')) {
                    $violations[] = 'Found event handler attribute ' . $name . ' on <' . $tag . '>.';
                }
                if ($name === 'srcdoc') {
                    $violations[] = 'Found srcdoc attribute on <' . $tag . '>.';
                }
                if (str_starts_with($name, 'bd-') || str_starts_with($local, 'bd-')) {
                    $violations[] = 'Found vendor marker attribute ' . $name . ' on <' . $tag . '>.';
                }
                if (self::containsScriptScheme($val, $tag, $name)) {
                    $violations[] = 'Found script-scheme URL in ' . $name . '="' . $val . '" on <' . $tag . '>.';
                }
            }
        }

        foreach ($node->childNodes as $child) {
            self::inspectNode($child, $violations);
        }
    }

    private static function containsScriptScheme(string $value, string $tag = '', string $attrName = ''): bool
    {
        $decoded = html_entity_decode($value, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $compact = strtolower((string) preg_replace('/[\x00-\x20\x7F]+/', '', $decoded));

        if (preg_match('/(?:javascript|vbscript|livescript):/', $compact) === 1) {
            return true;
        }

        if ($tag === 'img' && $attrName === 'src' && str_starts_with($compact, 'data:image/svg+xml')) {
            return !self::isSafeSvgDataPayload($value);
        }

        if (preg_match('/data:(?:text\/html|image\/svg\+xml|text\/xml|application\/xhtml\+xml|text\/javascript|application\/javascript|,)/', $compact) === 1) {
            return true;
        }

        return false;
    }

    private static function isSafeSvgDataPayload(string $raw): bool
    {
        $trimmed = trim($raw);
        $comma = strpos($trimmed, ',');
        if ($comma === false) {
            return false;
        }
        $header = strtolower(substr($trimmed, 5, $comma - 5));
        $payload = substr($trimmed, $comma + 1);
        $svg = str_contains($header, ';base64')
            ? base64_decode((string) preg_replace('/\s+/', '', rawurldecode($payload)), true)
            : rawurldecode($payload);
        if (!is_string($svg) || trim($svg) === '') {
            return false;
        }
        if (preg_match('/<\s*(?:[a-z0-9_-]+:)?(?:script|foreignobject|iframe|object|embed|applet)\b/i', $svg) === 1) {
            return false;
        }
        if (preg_match('/(?:^|[\s\/"\'>])on[a-z0-9_-]+\s*=/i', $svg) === 1) {
            return false;
        }
        if (preg_match('/(?:javascript|vbscript|data):/i', (string) preg_replace('/[\x00-\x20\x7F]+/', '', $svg)) === 1) {
            return false;
        }
        if (preg_match('/<!\s*(?:DOCTYPE|ENTITY|\[CDATA\[)/i', $svg) === 1) {
            return false;
        }
        return true;
    }
}
