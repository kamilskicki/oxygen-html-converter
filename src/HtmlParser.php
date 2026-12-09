<?php

namespace OxyHtmlConverter;

use DOMDocument;
use DOMNode;
use DOMElement;
use DOMText;

/**
 * Parses HTML string into a traversable DOM structure
 */
class HtmlParser
{
    private DOMDocument $dom;
    private array $errors = [];

    public function __construct()
    {
        $this->dom = new DOMDocument('1.0', 'UTF-8');
    }

    /**
     * Parse HTML string
     */
    public function parse(string $html): ?DOMElement
    {
        // Suppress libxml errors and collect them
        $previousUseErrors = libxml_use_internal_errors(true);

        // Wrap in UTF-8 meta and basic structure if needed
        $html = $this->prepareHtml($html);

        // DOMDocument defaults to a legacy encoding when a full document omits
        // <head> or charset metadata. The converter's input is always UTF-8.
        $success = $this->dom->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD | LIBXML_NOERROR | LIBXML_NOWARNING);
        foreach (iterator_to_array($this->dom->childNodes) as $child) {
            if ($child->nodeType === XML_PI_NODE && $child->nodeName === 'xml') {
                $this->dom->removeChild($child);
            }
        }

        // Collect errors
        $this->errors = array_map(function ($error) {
            return $error->message;
        }, libxml_get_errors());

        libxml_clear_errors();
        libxml_use_internal_errors($previousUseErrors);

        if (!$success) {
            return null;
        }

        // Find the body or root element
        $body = $this->dom->getElementsByTagName('body')->item(0);
        if ($body) {
            return $body;
        }

        // If no body, return the document element
        return $this->dom->documentElement;
    }

    /**
     * Prepare HTML for parsing
     */
    private function prepareHtml(string $html): string
    {
        $html = trim($html);

        $fullDocument = false;
        $encodingInserted = false;

        // Inspect actual opening tags, keeping comments, quoted values and raw text
        // intact. A whole-string replacement corrupts literal " @click=value" text.
        $tagPattern = <<<'REGEX'
~<!--.*?(?:-->|$)
|(?<raw_open><(?<raw_tag>script|style|textarea|title|xmp|iframe|noembed|noframes)(?=[\s/>])(?:[^<>"']++|"[^"]*"|'[^']*')*>)
 (?<raw_content>.*?(?:</\k<raw_tag>\s*>|$))
|<plaintext(?=[\s/>])(?:[^<>"']++|"[^"]*"|'[^']*')*>.*\z
|<!DOCTYPE\b[^>]*>
|<[a-z][a-z0-9:-]*(?:[^<>"']++|"[^"]*"|'[^']*')*>
~isx
REGEX;
        $html = preg_replace_callback($tagPattern, static function (array $match) use (&$fullDocument, &$encodingInserted): string {
            $tag = ($match['raw_open'] ?? '') !== '' ? $match['raw_open'] : $match[0];
            if (str_starts_with($tag, '<!--') || preg_match('/^<plaintext(?=[\s\/>])/i', $tag)) {
                return $match[0];
            }

            if (preg_match('/^<!DOCTYPE\b|^<html(?=[\s\/>])/i', $tag)) {
                $fullDocument = true;
            }

            $tag = preg_replace(
                '~(?:"[^"]*"|\'[^\']*\')(*SKIP)(*F)|(\s)@([a-zA-Z0-9_\-.]+)(?=\s*=)~',
                '$1data-oxy-at-$2',
                $tag
            );

            // libxml honors the first charset meta even over the XML encoding hint.
            // Input is UTF-8, so place that declaration before stale source metadata.
            if ($fullDocument && !$encodingInserted) {
                if (preg_match('/^<head(?=[\s\/>])/i', $tag)) {
                    $tag .= '<meta charset="UTF-8">';
                    $encodingInserted = true;
                } elseif (preg_match('/^<meta(?=[\s\/>])/i', $tag)) {
                    $tag = '<meta charset="UTF-8">' . $tag;
                    $encodingInserted = true;
                }
            }

            return $tag . ($match['raw_content'] ?? '');
        }, $html);

        if ($fullDocument) {
            return $html;
        }

        // Wrap fragment in a basic structure
        return '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>' . $html . '</body></html>';
    }

    /**
     * Get parsing errors
     */
    public function getErrors(): array
    {
        return $this->errors;
    }

    /**
     * Extract content from body, removing scripts and styles
     */
    public function extractBodyContent(DOMElement $body): array
    {
        $children = [];

        foreach ($body->childNodes as $child) {
            if ($this->shouldSkipNode($child)) {
                continue;
            }
            $children[] = $child;
        }

        return $children;
    }

    /**
     * Check if node should be skipped during conversion
     */
    public function shouldSkipNode(DOMNode $node): bool
    {
        // Skip text nodes that are only whitespace
        if ($node instanceof DOMText && trim($node->textContent) === '') {
            return true;
        }

        // Skip comments
        if ($node->nodeType === XML_COMMENT_NODE) {
            return true;
        }

        // Skip script and style tags
        if ($node instanceof DOMElement) {
            $tagName = strtolower($node->tagName);
            if (in_array($tagName, ['meta', 'noscript'], true)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Get all styles from the document (for potential future use)
     */
    public function extractStyles(): array
    {
        $styles = [];

        // Extract inline styles from style tags
        $styleTags = $this->dom->getElementsByTagName('style');
        foreach ($styleTags as $style) {
            $styles[] = [
                'type' => 'inline',
                'content' => $style->textContent,
            ];
        }

        // Extract linked stylesheets
        $links = $this->dom->getElementsByTagName('link');
        foreach ($links as $link) {
            if ($link->getAttribute('rel') === 'stylesheet') {
                $styles[] = [
                    'type' => 'external',
                    'href' => $link->getAttribute('href'),
                ];
            }
        }

        return $styles;
    }

    /**
     * Get the DOMDocument instance
     */
    public function getDom(): DOMDocument
    {
        return $this->dom;
    }
}
