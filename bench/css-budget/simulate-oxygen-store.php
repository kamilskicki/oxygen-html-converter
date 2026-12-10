#!/usr/bin/env php
<?php

declare(strict_types=1);

/**
 * Simulated Oxygen CSS store & site-wide CSS budget evaluator.
 *
 * Loads the target checkout's real PHP DialectSanitizer + CssTokenizer and,
 * when a read-only Oxygen plugin directory is provided (OHC_OXYGEN_DIR or
 * --oxygen-dir), loads Oxygen's own CSS minifier/formatter (`formatCss` via
 * `plugin/lib/base.php` and `plugin/render/format-css.php`). Falls back to a
 * deterministic pure-PHP minifier in clean CI environments without Oxygen.
 */

$repoDir = dirname(__DIR__, 2);
$manifestPath = null;
$outDir = null;
$oxygenDir = getenv('OHC_OXYGEN_DIR') ?: null;
$prefix = 'ohc-';
$calibrationFactor = 1.0;

for ($i = 1; $i < $argc; $i++) {
    $arg = $argv[$i];
    if ($arg === '--repo' && isset($argv[$i + 1])) {
        $repoDir = $argv[++$i];
    } elseif (str_starts_with($arg, '--repo=')) {
        $repoDir = substr($arg, 7);
    } elseif ($arg === '--manifest' && isset($argv[$i + 1])) {
        $manifestPath = $argv[++$i];
    } elseif (str_starts_with($arg, '--manifest=')) {
        $manifestPath = substr($arg, 11);
    } elseif ($arg === '--out-dir' && isset($argv[$i + 1])) {
        $outDir = $argv[++$i];
    } elseif (str_starts_with($arg, '--out-dir=')) {
        $outDir = substr($arg, 10);
    } elseif ($arg === '--oxygen-dir' && isset($argv[$i + 1])) {
        $oxygenDir = $argv[++$i];
    } elseif (str_starts_with($arg, '--oxygen-dir=')) {
        $oxygenDir = substr($arg, 13);
    } elseif ($arg === '--prefix' && isset($argv[$i + 1])) {
        $prefix = $argv[++$i];
    } elseif (str_starts_with($arg, '--prefix=')) {
        $prefix = substr($arg, 9);
    } elseif ($arg === '--calibration-factor' && isset($argv[$i + 1])) {
        $calibrationFactor = (float) $argv[++$i];
    } elseif (str_starts_with($arg, '--calibration-factor=')) {
        $calibrationFactor = (float) substr($arg, 21);
    } elseif ($arg === '-h' || $arg === '--help') {
        echo "Usage: php simulate-oxygen-store.php --manifest <json> --out-dir <dir> [--repo <dir>] [--oxygen-dir <dir>] [--prefix ohc-]\n";
        exit(0);
    } else {
        fwrite(STDERR, "Unknown argument: {$arg}\n");
        exit(2);
    }
}

if ($manifestPath === null || !is_file($manifestPath)) {
    fwrite(STDERR, "Error: --manifest must point to an existing JSON file.\n");
    exit(2);
}
if ($outDir === null || trim($outDir) === '') {
    fwrite(STDERR, "Error: --out-dir is required.\n");
    exit(2);
}

$repoDir = rtrim((string) realpath($repoDir) ?: $repoDir, '/');
$bootstrap = $repoDir . '/tests/bootstrap.php';
$vendorAutoload = $repoDir . '/vendor/autoload.php';
if (is_file($bootstrap) && is_file($vendorAutoload)) {
    require_once $bootstrap;
} else {
    // Minimal WordPress function stubs so this CLI works both with and without Composer vendor/
    // (mirrors tests/sanitizer/sanitize-batch.php for GitHub Actions compiler-tests job).
    if (!function_exists('__')) {
        function __(string $text, ?string $domain = null): string
        {
            unset($domain);
            return $text;
        }
    }
    if (!function_exists('_n')) {
        function _n(string $single, string $plural, int $number, ?string $domain = null): string
        {
            unset($domain);
            return $number === 1 ? $single : $plural;
        }
    }
    if (!function_exists('esc_html')) {
        function esc_html(string $text): string
        {
            return htmlspecialchars($text, ENT_QUOTES, 'UTF-8');
        }
    }
    if (!function_exists('esc_html__')) {
        function esc_html__(string $text, ?string $domain = null): string
        {
            unset($domain);
            return htmlspecialchars($text, ENT_QUOTES, 'UTF-8');
        }
    }
    if (!function_exists('apply_filters')) {
        function apply_filters(string $tag, mixed $value, mixed ...$args): mixed
        {
            unset($tag, $args);
            return $value;
        }
    }
    if (!function_exists('wp_json_encode')) {
        function wp_json_encode(mixed $value, int $flags = 0, int $depth = 512): string|false
        {
            return json_encode($value, $flags, $depth);
        }
    }
    spl_autoload_register(static function (string $class) use ($repoDir): void {
        $ns = 'OxyHtmlConverter\\';
        if (!str_starts_with($class, $ns)) {
            return;
        }
        $rel = str_replace('\\', '/', substr($class, strlen($ns)));
        $file = $repoDir . '/src/' . $rel . '.php';
        if (is_file($file)) {
            require_once $file;
        }
    });
}

use OxyHtmlConverter\Import\CssTokenizer;
use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;

$hasPageCssDelivery = class_exists(\OxyHtmlConverter\Css\PageCssIndex::class)
    && class_exists(\OxyHtmlConverter\Css\PageCssDelivery::class);

// Optionally load Oxygen's own CSS generation/minification code read-only.
$oxygenCssEngine = 'standalone-minifier';
$oxygenLoadedFiles = [];
if (is_string($oxygenDir) && $oxygenDir !== '' && is_dir($oxygenDir)) {
    $libBase = rtrim($oxygenDir, '/') . '/plugin/lib/base.php';
    $formatCssFile = rtrim($oxygenDir, '/') . '/plugin/render/format-css.php';
    if (is_file($libBase) && is_file($formatCssFile)) {
        require_once $libBase;
        require_once $formatCssFile;
        if (function_exists('\\Breakdance\\Render\\formatCss')) {
            $oxygenCssEngine = 'oxygen-formatCss';
            $oxygenLoadedFiles = [$libBase, $formatCssFile];
        }
    }
}

/**
 * Minify CSS using Oxygen's own formatCss() when available, or a deterministic
 * standalone equivalent closely matching MatthiasMullie\Minify\CSS.
 */
function sim_format_css(string $css, string $engine): string
{
    $css = trim($css);
    if ($css === '') {
        return '';
    }
    if ($engine === 'oxygen-formatCss' && function_exists('\\Breakdance\\Render\\formatCss')) {
        return (string) \Breakdance\Render\formatCss($css);
    }
    // Standalone deterministic minifier matching Oxygen's formatCss output closely
    $out = preg_replace('!/\*[^*]*\*+([^/][^*]*\*+)*/!', '', $css) ?? $css;
    $out = preg_replace('/\s+/', ' ', $out) ?? $out;
    $out = preg_replace('/\s*([{}:;,>+~])\s*/', '$1', $out) ?? $out;
    $out = str_replace(';}', '}', $out);
    // Keep required space after @media / @supports / and
    $out = preg_replace('/@media\(/i', '@media (', $out) ?? $out;
    $out = preg_replace('/\band\(/i', 'and (', $out) ?? $out;
    return trim($out);
}

/**
 * Split `<style>...</style>` (dialect CSS, optional local CSS) and HTML body fragment.
 *
 * @return array{css: string, localCss: string, html: string}
 */
function sim_split_dialect_html(string $dialectHtml): array
{
    $cssParts = [];
    $localParts = [];
    $html = preg_replace_callback(
        '/<style([^>]*)>([\s\S]*?)<\/style>/i',
        static function (array $m) use (&$cssParts, &$localParts): string {
            $attrs = strtolower((string) $m[1]);
            $body = trim((string) $m[2]);
            if ($body === '') {
                return '';
            }
            if (
                str_contains($attrs, 'data-ohc-local')
                || str_contains($attrs, 'data-ohc-page')
                || str_contains($attrs, 'data-ohc-post')
            ) {
                $localParts[] = $body;
            } else {
                $cssParts[] = $body;
            }
            return '';
        },
        $dialectHtml
    );

    return [
        'css' => trim(implode("\n", $cssParts)),
        'localCss' => trim(implode("\n", $localParts)),
        'html' => trim((string) ($html ?? $dialectHtml)),
    ];
}

/**
 * Extract inline style="" rules from HTML if a strategy emits element-level styles.
 */
function sim_extract_inline_styles_as_css(string $html): array
{
    $count = 0;
    $rawBytes = 0;
    $rules = [];
    if (preg_match_all('/\bstyle\s*=\s*(?:"([^"]*)"|\'([^\']*)\')/i', $html, $matches, PREG_SET_ORDER)) {
        foreach ($matches as $idx => $m) {
            $decl = trim((string) ($m[1] !== '' ? $m[1] : ($m[2] ?? '')));
            if ($decl === '') {
                continue;
            }
            $count++;
            $rawBytes += strlen($decl);
            $rules[] = '.ohc-el-' . $idx . '{' . $decl . '}';
        }
    }
    return [
        'count' => $count,
        'rawBytes' => $rawBytes,
        'css' => implode('', $rules),
    ];
}

/**
 * @return array{0: list<array{type: string, raw: string, value: string}>, 1: string}
 */
function sim_read_until_block_or_semi(CssTokenizer $tokenizer): array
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

function sim_read_block_body_raw(CssTokenizer $tokenizer): string
{
    $tokens = [];
    $depth = 1;
    while (($tok = $tokenizer->next()) !== null) {
        if ($tok['type'] === CssTokenizer::T_LBRACE) {
            $depth++;
        } elseif ($tok['type'] === CssTokenizer::T_RBRACE) {
            $depth--;
            if ($depth === 0) {
                break;
            }
        }
        $tokens[] = $tok;
    }
    return sim_canon_tokens($tokens);
}

/**
 * @param list<array{type: string, raw: string, value: string}> $tokens
 */
function sim_canon_tokens(array $tokens): string
{
    $out = '';
    $prevWs = false;
    foreach ($tokens as $tok) {
        if ($tok['type'] === CssTokenizer::T_WS) {
            if ($out !== '' && !$prevWs) {
                $out .= ' ';
                $prevWs = true;
            }
            continue;
        }
        $out .= $tok['raw'];
        $prevWs = false;
    }
    return trim($out);
}

/**
 * Normalize declaration block for canonical content hashing (independent of
 * selector name and declaration ordering), so we can quantify cross-page
 * duplication even when class names differ.
 */
function sim_canonicalize_decl_block(string $body): string
{
    $decls = [];
    $len = strlen($body);
    $buf = '';
    $paren = 0;
    $quote = '';
    for ($i = 0; $i < $len; $i++) {
        $ch = $body[$i];
        if ($quote !== '') {
            $buf .= $ch;
            if ($ch === '\\' && $i + 1 < $len) {
                $buf .= $body[++$i];
            } elseif ($ch === $quote) {
                $quote = '';
            }
            continue;
        }
        if ($ch === '"' || $ch === "'") {
            $quote = $ch;
            $buf .= $ch;
            continue;
        }
        if ($ch === '(') {
            $paren++;
            $buf .= $ch;
            continue;
        }
        if ($ch === ')' && $paren > 0) {
            $paren--;
            $buf .= $ch;
            continue;
        }
        if ($ch === ';' && $paren === 0) {
            $item = trim($buf);
            if ($item !== '') {
                $decls[] = preg_replace('/\s*:\s*/', ':', strtolower($item)) ?? $item;
            }
            $buf = '';
            continue;
        }
        $buf .= $ch;
    }
    $tail = trim($buf);
    if ($tail !== '') {
        $decls[] = preg_replace('/\s*:\s*/', ':', strtolower($tail)) ?? $tail;
    }
    sort($decls, SORT_STRING);
    return implode(';', $decls);
}

/**
 * Parse sanitized dialect CSS into Oxygen top-level selector records mirroring
 * Oxygen_Css_Importer + selectors.twig (base rules + nested pseudo/combinator
 * children + per-selector @media breakpoint wrappers + @keyframes + :root vars).
 *
 * @return array{
 *   selectors: array<string, array{
 *     name: string,
 *     type: 'class'|'custom',
 *     nodes: int,
 *     rules: list<array{media: string, selector: string, body: string}>
 *   }>,
 *   variables: array<string, string>
 * }
 */
function sim_parse_dialect_selectors(string $css): array
{
    $selectors = [];
    $variables = [];
    if (trim($css) === '') {
        return ['selectors' => $selectors, 'variables' => $variables];
    }
    $tokenizer = new CssTokenizer($css);
    sim_collect_rules($tokenizer, '', $selectors, $variables);
    return ['selectors' => $selectors, 'variables' => $variables];
}

/**
 * @param array<string, array{name: string, type: 'class'|'custom', nodes: int, rules: list<array{media: string, selector: string, body: string}>}> $selectors
 * @param array<string, string> $variables
 */
function sim_collect_rules(CssTokenizer $tokenizer, string $mediaScope, array &$selectors, array &$variables): void
{
    while (($tok = $tokenizer->peek()) !== null) {
        $type = $tok['type'];
        if ($type === CssTokenizer::T_RBRACE) {
            $tokenizer->next();
            return;
        }
        if ($type === CssTokenizer::T_WS || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_CDO || $type === CssTokenizer::T_CDC) {
            $tokenizer->next();
            continue;
        }
        if ($type === CssTokenizer::T_AT) {
            $atTok = $tokenizer->next();
            $atName = strtolower($atTok !== null ? $atTok['value'] : '');
            [$preludeTokens, $delim] = sim_read_until_block_or_semi($tokenizer);
            if ($delim !== CssTokenizer::T_LBRACE) {
                if ($delim === CssTokenizer::T_SEMI) {
                    $tokenizer->next();
                }
                continue;
            }
            $tokenizer->next();
            $preludeCanonical = sim_canon_tokens($preludeTokens);
            if ($atName === 'keyframes' || str_ends_with($atName, '-keyframes')) {
                $body = sim_read_block_body_raw($tokenizer);
                $kfName = '';
                foreach ($preludeTokens as $pt) {
                    if ($pt['type'] === CssTokenizer::T_IDENT || $pt['type'] === CssTokenizer::T_STRING) {
                        $kfName = $pt['value'];
                        break;
                    }
                }
                $key = '@keyframes ' . ($kfName !== '' ? $kfName : substr(md5($body), 0, 8));
                if (!isset($selectors[$key])) {
                    $selectors[$key] = [
                        'name' => $key,
                        'type' => 'custom',
                        'nodes' => 1,
                        'rules' => [],
                    ];
                }
                $selectors[$key]['rules'][] = [
                    'media' => '',
                    'selector' => $key,
                    'body' => $body,
                ];
            } elseif ($atName === 'media') {
                sim_collect_rules($tokenizer, $preludeCanonical, $selectors, $variables);
            } else {
                sim_read_block_body_raw($tokenizer);
            }
            continue;
        }

        [$selTokens, $delim] = sim_read_until_block_or_semi($tokenizer);
        if ($delim !== CssTokenizer::T_LBRACE) {
            if ($delim === CssTokenizer::T_SEMI) {
                $tokenizer->next();
            }
            continue;
        }
        $tokenizer->next();
        $body = sim_read_block_body_raw($tokenizer);
        $selCanonical = sim_canon_tokens($selTokens);
        if ($selCanonical === '' || $body === '') {
            continue;
        }

        if ($selCanonical === ':root') {
            if (preg_match_all('/(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+)/', $body, $vm, PREG_SET_ORDER)) {
                foreach ($vm as $pair) {
                    $variables[$pair[1]] = trim($pair[2]);
                }
            }
            continue;
        }

        $rootClass = null;
        for ($i = 0, $cnt = count($selTokens); $i < $cnt; $i++) {
            if ($selTokens[$i]['type'] === CssTokenizer::T_WS) {
                continue;
            }
            if (
                $selTokens[$i]['type'] === CssTokenizer::T_DELIM
                && $selTokens[$i]['raw'] === '.'
                && $i + 1 < $cnt
                && $selTokens[$i + 1]['type'] === CssTokenizer::T_IDENT
            ) {
                $rootClass = $selTokens[$i + 1]['value'];
            }
            break;
        }

        if ($rootClass !== null && $rootClass !== '') {
            $key = $rootClass;
            if (!isset($selectors[$key])) {
                $selectors[$key] = [
                    'name' => $rootClass,
                    'type' => 'class',
                    'nodes' => 1,
                    'rules' => [],
                ];
            }
            if ($selCanonical !== '.' . $rootClass) {
                $selectors[$key]['nodes']++;
            }
            $selectors[$key]['rules'][] = [
                'media' => $mediaScope,
                'selector' => $selCanonical,
                'body' => $body,
            ];
        } else {
            $key = 'custom:' . $selCanonical;
            if (!isset($selectors[$key])) {
                $selectors[$key] = [
                    'name' => $selCanonical,
                    'type' => 'custom',
                    'nodes' => 1,
                    'rules' => [],
                ];
            }
            $selectors[$key]['rules'][] = [
                'media' => $mediaScope,
                'selector' => $selCanonical,
                'body' => $body,
            ];
        }
    }
}

/**
 * Render one Oxygen selector to minified CSS matching Oxygen's per-selector
 * breakpoint emission (`getCss()` + `selectors.twig` + `formatCss()`).
 *
 * @param array{name: string, type: 'class'|'custom', nodes: int, rules: list<array{media: string, selector: string, body: string}>} $sel
 * @return array{css: string, canonicalHash: string}
 */
function sim_render_oxygen_selector(array $sel, string $engine): array
{
    $byMedia = [];
    $canonParts = [];
    $rootPrefix = $sel['type'] === 'class' ? '.' . $sel['name'] : $sel['name'];

    foreach ($sel['rules'] as $rule) {
        $media = $rule['media'];
        $selectorText = $rule['selector'];
        $body = $rule['body'];

        if (str_starts_with($selectorText, '@keyframes ')) {
            $byMedia[''][] = $selectorText . '{' . $body . '}';
            $canonParts[] = '@keyframes|' . strtolower(preg_replace('/\s+/', ' ', $body) ?? $body);
            continue;
        }

        $byMedia[$media][] = $selectorText . '{' . $body . '}';

        // Canonical signature replaces the class name with a placeholder `&`
        // so identical declaration sets under different `.ohc-*` names hash equally.
        $relSel = $sel['type'] === 'class'
            ? str_replace($rootPrefix, '&', $selectorText)
            : $selectorText;
        $canonParts[] = $media . '|' . $relSel . '{' . sim_canonicalize_decl_block($body) . '}';
    }

    // Emit base first, then Oxygen breakpoints in descending max-width order
    $mediaKeys = array_keys($byMedia);
    usort($mediaKeys, static function (string $a, string $b): int {
        if ($a === '' && $b === '') {
            return 0;
        }
        if ($a === '') {
            return -1;
        }
        if ($b === '') {
            return 1;
        }
        $wa = preg_match('/max-width\s*:\s*(\d+)/i', $a, $ma) ? (int) $ma[1] : 0;
        $wb = preg_match('/max-width\s*:\s*(\d+)/i', $b, $mb) ? (int) $mb[1] : 0;
        return $wb <=> $wa ?: strcmp($a, $b);
    });

    $rawCss = '';
    foreach ($mediaKeys as $mk) {
        $inner = implode('', $byMedia[$mk]);
        if ($mk === '') {
            $rawCss .= $inner;
        } else {
            $rawCss .= '@media ' . $mk . '{' . $inner . '}';
        }
    }

    sort($canonParts, SORT_STRING);
    return [
        'css' => sim_format_css($rawCss, $engine),
        'canonicalHash' => hash('sha256', implode("\n", $canonParts)),
    ];
}

function sim_gzip_bytes(string $data): int
{
    if ($data === '') {
        return 0;
    }
    $gz = gzencode($data, 6);
    return is_string($gz) ? strlen($gz) : strlen($data);
}

$manifest = json_decode((string) file_get_contents($manifestPath), true);
if (!is_array($manifest) || !isset($manifest['pages']) || !is_array($manifest['pages'])) {
    fwrite(STDERR, "Invalid manifest JSON.\n");
    exit(2);
}

$pages = $manifest['pages'];
$checkpointsRaw = is_array($manifest['checkpoints'] ?? null) ? $manifest['checkpoints'] : [count($pages)];
$checkpointSet = [];
foreach ($checkpointsRaw as $cp) {
    $n = (int) $cp;
    if ($n > 0 && $n <= count($pages)) {
        $checkpointSet[$n] = true;
    }
}
$checkpointSet[count($pages)] = true;

if (!is_dir($outDir)) {
    mkdir($outDir, 0775, true);
}
$pagesOutDir = rtrim($outDir, '/') . '/pages';
$cpOutDir = rtrim($outDir, '/') . '/checkpoints';
if (!is_dir($pagesOutDir)) {
    mkdir($pagesOutDir, 0775, true);
}
if (!is_dir($cpOutDir)) {
    mkdir($cpOutDir, 0775, true);
}

$sanitizer = new DialectSanitizer();

// Simulated Oxygen global selector store
/** @var array<string, array{id: string, name: string, type: 'class'|'custom', nodes: int, css: string, bytes: int, canonicalHash: string, pages: array<string, true>}> */
$selectorStore = [];
/** @var array<string, array{id: string}> */
$simulatedRegistry = [];
$nextSelectorId = 1;
/** @var array<string, string> */
$variableStore = [];
/** @var array<string, array{bytes: int, pages: array<string, true>, selectorKeys: array<string, true>}> */
$canonicalIndex = [];

$pageResults = [];
$checkpoints = [];
$totalSanitizerErrors = 0;
$totalSanitizerMs = 0.0;
$totalClassRefs = 0;
$totalCrossPageReuses = 0;

foreach ($pages as $idx => $entry) {
    $pageNum = $idx + 1;
    $id = (string) ($entry['id'] ?? ('page_' . $pageNum));
    $dialectPath = (string) ($entry['dialectHtmlPath'] ?? '');
    $leftoverPath = (string) ($entry['leftoverCssPath'] ?? '');
    $localCssPath = (string) ($entry['localCssPath'] ?? '');

    $dialectHtml = is_file($dialectPath) ? (string) file_get_contents($dialectPath) : '';
    $leftoverCss = ($leftoverPath !== '' && is_file($leftoverPath)) ? (string) file_get_contents($leftoverPath) : '';
    $externalLocalCss = ($localCssPath !== '' && is_file($localCssPath)) ? (string) file_get_contents($localCssPath) : '';

    $parts = sim_split_dialect_html($dialectHtml);
    $inlineInfo = sim_extract_inline_styles_as_css($parts['html']);

    $t0 = hrtime(true);
    $sanitizedOk = true;
    $sanitizedError = null;
    $sanitizedCss = $parts['css'];
    $sanitizedHtml = $parts['html'];
    $sanitizedLeftover = $leftoverCss;
    $findingsCount = 0;

    try {
        $payload = DialectPayload::fromArray([
            'html' => $parts['html'],
            'css' => $parts['css'],
            'leftoverCss' => $leftoverCss,
            'report' => [],
        ]);
        $sanRes = $sanitizer->sanitize($payload, [
            'allowIframes' => false,
            'allowedBreakpoints' => [1119, 1023, 767, 479],
            'requiredPrefix' => $prefix,
        ]);
        $sanitizedCss = $sanRes->css;
        $sanitizedHtml = $sanRes->html;
        $sanitizedLeftover = $sanRes->leftoverCss;
        $findingsCount = count($sanRes->findings);
    } catch (Throwable $e) {
        $sanitizedOk = false;
        $sanitizedError = $e->getMessage();
        $totalSanitizerErrors++;
    }
    $sanitizeMs = (hrtime(true) - $t0) / 1e6;
    $totalSanitizerMs += $sanitizeMs;

    $parsed = sim_parse_dialect_selectors($sanitizedCss);
    $pageSelectors = $parsed['selectors'];
    foreach ($parsed['variables'] as $varName => $varVal) {
        $variableStore[$varName] = $varVal;
    }

    $pageNewSelectors = 0;
    $pageReusedSelectors = 0;
    $pageNewBytes = 0;
    $pageCanonicalHashes = [];
    $pageClassCount = 0;
    $pageSelectorCssBytes = 0;
    $pageCreatedEntries = [];

    foreach ($pageSelectors as $key => $sel) {
        $rendered = sim_render_oxygen_selector($sel, $oxygenCssEngine);
        $cssBytes = strlen($rendered['css']);
        $pageSelectorCssBytes += $cssBytes;
        $canonHash = $rendered['canonicalHash'];
        $pageCanonicalHashes[$canonHash] = $cssBytes;

        if ($sel['type'] === 'class') {
            $pageClassCount++;
            $totalClassRefs++;
        }

        if (isset($selectorStore[$key])) {
            $selectorStore[$key]['pages'][$id] = true;
            $pageReusedSelectors++;
            if ($sel['type'] === 'class') {
                $totalCrossPageReuses++;
            }
        } else {
            $selId = 'sel-' . $nextSelectorId++;
            $selectorStore[$key] = [
                'id' => $selId,
                'name' => $sel['name'],
                'type' => $sel['type'],
                'nodes' => $sel['nodes'],
                'css' => $rendered['css'],
                'bytes' => $cssBytes,
                'canonicalHash' => $canonHash,
                'pages' => [$id => true],
            ];
            $simulatedRegistry[$sel['name']] = ['id' => $selId, 'createdByPostId' => $pageNum];
            $pageCreatedEntries[] = ['id' => $selId, 'name' => $sel['name']];
            $pageNewSelectors++;
            $pageNewBytes += $cssBytes;
        }

        if (!isset($canonicalIndex[$canonHash])) {
            $canonicalIndex[$canonHash] = [
                'bytes' => $cssBytes,
                'pages' => [$id => true],
                'selectorKeys' => [$key => true],
            ];
        } else {
            $canonicalIndex[$canonHash]['pages'][$id] = true;
            $canonicalIndex[$canonHash]['selectorKeys'][$key] = true;
            if ($cssBytes > 0 && $cssBytes < $canonicalIndex[$canonHash]['bytes']) {
                $canonicalIndex[$canonHash]['bytes'] = $cssBytes;
            }
        }
    }

    // Per-page CSS written to post-<id>.css: leftover CssCode + any local/element CSS
    $combinedPostRaw = trim(implode("\n", array_filter([
        $sanitizedLeftover,
        $parts['localCss'],
        $externalLocalCss,
        $inlineInfo['css'],
    ], static fn (string $s): bool => trim($s) !== '')));
    $postCss = sim_format_css($combinedPostRaw, $oxygenCssEngine);
    $postCssBytes = strlen($postCss);
    $postCssGzipBytes = sim_gzip_bytes($postCss);

    $pageDir = $pagesOutDir . '/' . $id;
    if (!is_dir($pageDir)) {
        mkdir($pageDir, 0775, true);
    }
    file_put_contents($pageDir . '/post.css', $postCss);
    file_put_contents($pageDir . '/body.html', $sanitizedHtml);

    // Extract HTML class tokens for real PageCssIndex::resolvePostNeededIds simulation.
    $htmlClassMap = [];
    if (preg_match_all('/\bclass\s*=\s*(?:"([^"]*)"|\'([^\']*)\')/i', $sanitizedHtml, $cm) !== false) {
        foreach ($cm[0] as $ci => $_) {
            $rawCls = $cm[1][$ci] !== '' ? $cm[1][$ci] : $cm[2][$ci];
            foreach (preg_split('/\s+/', trim($rawCls)) ?: [] as $tok) {
                if ($tok !== '') {
                    $htmlClassMap[$tok] = true;
                }
            }
        }
    }

    $pageResults[] = [
        'pageNum' => $pageNum,
        'id' => $id,
        'group' => (string) ($entry['group'] ?? 'unknown'),
        'archetype' => (string) ($entry['archetype'] ?? 'real'),
        'sanitizedOk' => $sanitizedOk,
        'sanitizedError' => $sanitizedError,
        'sanitizeMs' => round($sanitizeMs, 3),
        'findingsCount' => $findingsCount,
        'sourceCssBytes' => (int) ($entry['sourceCssBytes'] ?? 0),
        'sourceCssGzipBytes' => (int) ($entry['sourceCssGzipBytes'] ?? 0),
        'dialectCssBytes' => strlen($sanitizedCss),
        'pageSelectorCssBytes' => $pageSelectorCssBytes,
        'localCssBytes' => strlen($parts['localCss']) + strlen($externalLocalCss) + $inlineInfo['rawBytes'],
        'leftoverCssBytes' => strlen($sanitizedLeftover),
        'postCssBytes' => $postCssBytes,
        'postCssGzipBytes' => $postCssGzipBytes,
        'classCount' => $pageClassCount,
        'topLevelSelectors' => count($pageSelectors),
        'newSelectors' => $pageNewSelectors,
        'reusedSelectors' => $pageReusedSelectors,
        'newSelectorBytes' => $pageNewBytes,
        'canonicalHashes' => array_keys($pageCanonicalHashes),
        'canonicalBytesMap' => $pageCanonicalHashes,
        'htmlClasses' => array_keys($htmlClassMap),
        'leftoverCssRaw' => $sanitizedLeftover,
        'createdSelectorEntries' => $pageCreatedEntries,
    ];

    if (isset($checkpointSet[$pageNum])) {
        $selectorsCssBuf = '';
        $classSelCount = 0;
        $customSelCount = 0;
        $selectorNodeCount = 0;
        $ref1SelCount = 0;
        $ref1SelBytes = 0;
        $ref2SelCount = 0;
        $ref2SelBytes = 0;

        foreach ($selectorStore as $rec) {
            $selectorsCssBuf .= $rec['css'];
            if ($rec['type'] === 'class') {
                $classSelCount++;
            } else {
                $customSelCount++;
            }
            $selectorNodeCount += $rec['nodes'];
            if (count($rec['pages']) <= 1) {
                $ref1SelCount++;
                $ref1SelBytes += $rec['bytes'];
            } else {
                $ref2SelCount++;
                $ref2SelBytes += $rec['bytes'];
            }
        }

        $variablesCssBuf = '';
        if ($variableStore !== []) {
            $varDecls = [];
            foreach ($variableStore as $vn => $vv) {
                $varDecls[] = $vn . ':' . $vv;
            }
            $variablesCssBuf = ':root{' . implode(';', $varDecls) . '}';
        }

        $selectorsCssBytes = strlen($selectorsCssBuf);
        $selectorsCssGzipBytes = sim_gzip_bytes($selectorsCssBuf);
        $variablesCssBytes = strlen($variablesCssBuf);

        // Canonical dedup & placement-contract exact metrics at this checkpoint
        $canonUniqueCount = count($canonicalIndex);
        $canonAllBytes = 0;
        $canonRef1Count = 0;
        $canonRef1Bytes = 0;
        $canonRef2Count = 0;
        $canonRef2Bytes = 0;
        $duplicateSelCount = 0;
        $duplicateSelBytes = 0;

        foreach ($canonicalIndex as $cRec) {
            $canonAllBytes += $cRec['bytes'];
            $kCount = count($cRec['selectorKeys']);
            if ($kCount > 1) {
                $duplicateSelCount += ($kCount - 1);
                $duplicateSelBytes += ($kCount - 1) * $cRec['bytes'];
            }
            if (count($cRec['pages']) <= 1) {
                $canonRef1Count++;
                $canonRef1Bytes += $cRec['bytes'];
            } else {
                $canonRef2Count++;
                $canonRef2Bytes += $cRec['bytes'];
            }
        }

        // Per-page summary across pages 1..$pageNum
        $postSum = 0;
        $postGzipSum = 0;
        $postMax = 0;
        $srcSum = 0;
        $srcGzipSum = 0;
        $localOnlyPerPageSum = 0;
        $placementLocalPerPageSum = 0;

        for ($p = 0; $p < $pageNum; $p++) {
            $pr = $pageResults[$p];
            $postSum += $pr['postCssBytes'];
            $postGzipSum += $pr['postCssGzipBytes'];
            if ($pr['postCssBytes'] > $postMax) {
                $postMax = $pr['postCssBytes'];
            }
            $srcSum += $pr['sourceCssBytes'];
            $srcGzipSum += $pr['sourceCssGzipBytes'];
            $localOnlyPerPageSum += ($pr['pageSelectorCssBytes'] + $pr['postCssBytes']);

            // Under placement contract: rules with canonical refcount == 1 live in post-<id>.css
            $pLocalBytes = $pr['postCssBytes'];
            foreach ($pr['canonicalBytesMap'] as $cHash => $cBytes) {
                if (count($canonicalIndex[$cHash]['pages']) <= 1) {
                    $pLocalBytes += $cBytes;
                }
            }
            $placementLocalPerPageSum += $pLocalBytes;
        }

        $meanPostBytes = $pageNum > 0 ? $postSum / $pageNum : 0.0;
        $meanPostGzipBytes = $pageNum > 0 ? $postGzipSum / $pageNum : 0.0;
        $meanSourceCssBytes = $pageNum > 0 ? $srcSum / $pageNum : 0.0;
        $meanSourceCssGzipBytes = $pageNum > 0 ? $srcGzipSum / $pageNum : 0.0;
        $meanTotalPerView = $selectorsCssBytes + $variablesCssBytes + $meanPostBytes;
        $meanTotalGzipPerView = $selectorsCssGzipBytes + sim_gzip_bytes($variablesCssBuf) + $meanPostGzipBytes;

        $cpDir = $cpOutDir . '/N-' . $pageNum;
        if (!is_dir($cpDir)) {
            mkdir($cpDir, 0775, true);
        }
        file_put_contents($cpDir . '/selectors.css', $selectorsCssBuf);
        file_put_contents($cpDir . '/variables.css', $variablesCssBuf);

        // When src/Css PageCssIndex is present in the target checkout, model real per-view
        // delivery by running PageCssIndex::build(), resolvePostNeededIds(), and buildScopedCss().
        $pageBundleMeanBytes = null;
        $pageBundleMeanGzipBytes = null;
        $pageBundleMaxBytes = null;
        $managedSelectorsCount = 0;

        if ($hasPageCssDelivery) {
            $storeList = [];
            $cacheStoreList = [];
            foreach ($selectorStore as $rec) {
                $storeList[] = ['id' => $rec['id'], 'name' => $rec['name'], 'type' => $rec['type']];
                $cacheStoreList[] = ['id' => $rec['id'], 'css' => $rec['css']];
            }
            $pageCssIndex = \OxyHtmlConverter\Css\PageCssIndex::build($storeList, $simulatedRegistry);
            $managedSet = array_fill_keys($pageCssIndex['managed'], true);
            $managedSelectorsCount = count($pageCssIndex['managed']);
            $sourceHash = md5($selectorsCssBuf);

            $bundlesDir = $cpDir . '/bundles';
            if (!is_dir($bundlesDir)) {
                mkdir($bundlesDir, 0775, true);
            }

            $bundleSum = 0;
            $bundleGzipSum = 0;
            $bundleMax = 0;

            for ($p = 0; $p < $pageNum; $p++) {
                $pr = $pageResults[$p];
                $metaClasses = [];
                foreach ($pr['htmlClasses'] as $clsName) {
                    if (isset($pageCssIndex['classes'][$clsName])) {
                        $metaClasses[] = $pageCssIndex['classes'][$clsName];
                    }
                }
                $children = [[
                    'id' => 2,
                    'data' => ['type' => 'OxygenElements\\Container', 'properties' => ['meta' => ['classes' => $metaClasses]]],
                    'children' => [],
                ]];
                if ($pr['leftoverCssRaw'] !== '') {
                    $children[] = [
                        'id' => 3,
                        'data' => ['type' => 'OxygenElements\\CssCode', 'properties' => ['content' => ['content' => ['css_code' => $pr['leftoverCssRaw']]]]],
                        'children' => [],
                    ];
                }
                $simTree = ['root' => ['id' => 1, 'data' => ['type' => 'root', 'properties' => []], 'children' => $children]];
                $simJournal = ['createdSelectors' => $pr['createdSelectorEntries']];

                $neededIds = \OxyHtmlConverter\Css\PageCssIndex::resolvePostNeededIds($simTree, $simJournal, $pageCssIndex, $cacheStoreList);
                $scopedCss = \OxyHtmlConverter\Css\PageCssIndex::buildScopedCss($cacheStoreList, $managedSet, $neededIds);

                $bundleContent = '';
                if (trim($scopedCss) !== '') {
                    $bKey = \OxyHtmlConverter\Css\PageCssDelivery::computeCacheKey($sourceHash, $pageCssIndex['rev'], [
                        $p + 1 => ['tree' => (string) json_encode($simTree), 'journal' => (string) json_encode($simJournal)],
                    ]);
                    $bundleContent = \OxyHtmlConverter\Css\PageCssDelivery::formatBundleContent($bKey, $scopedCss);
                }
                file_put_contents($bundlesDir . '/' . $pr['id'] . '.css', $bundleContent);

                $bBytes = strlen($bundleContent);
                $bundleSum += $bBytes;
                $bundleGzipSum += sim_gzip_bytes($bundleContent);
                if ($bBytes > $bundleMax) {
                    $bundleMax = $bBytes;
                }
            }

            $pageBundleMeanBytes = $pageNum > 0 ? $bundleSum / $pageNum : 0.0;
            $pageBundleMeanGzipBytes = $pageNum > 0 ? $bundleGzipSum / $pageNum : 0.0;
            $pageBundleMaxBytes = $bundleMax;
            $meanTotalPerView = $pageBundleMeanBytes + $variablesCssBytes + $meanPostBytes;
            $meanTotalGzipPerView = $pageBundleMeanGzipBytes + sim_gzip_bytes($variablesCssBuf) + $meanPostGzipBytes;
        }

        $checkpoints[(string) $pageNum] = [
            'pageCount' => $pageNum,
            'selectorsCssBytes' => $selectorsCssBytes,
            'selectorsCssCalibratedBytes' => (int) round($selectorsCssBytes * $calibrationFactor),
            'selectorsCssGzipBytes' => $selectorsCssGzipBytes,
            'pageCssDeliveryActive' => $hasPageCssDelivery,
            'pageBundleMeanBytes' => $pageBundleMeanBytes !== null ? round($pageBundleMeanBytes, 1) : null,
            'pageBundleMeanGzipBytes' => $pageBundleMeanGzipBytes !== null ? round($pageBundleMeanGzipBytes, 1) : null,
            'pageBundleMaxBytes' => $pageBundleMaxBytes,
            'managedSelectorsCount' => $managedSelectorsCount,
            'variablesCssBytes' => $variablesCssBytes,
            'postCssTotalBytes' => $postSum,
            'postCssMeanBytes' => round($meanPostBytes, 1),
            'postCssMaxBytes' => $postMax,
            'postCssMeanGzipBytes' => round($meanPostGzipBytes, 1),
            'totalCssPerViewMeanBytes' => round($meanTotalPerView, 1),
            'totalCssPerViewMeanGzipBytes' => round($meanTotalGzipPerView, 1),
            'sourceCssMeanBytes' => round($meanSourceCssBytes, 1),
            'sourceCssMeanGzipBytes' => round($meanSourceCssGzipBytes, 1),
            'ratioToSourceCss' => $meanSourceCssBytes > 0 ? round($meanTotalPerView / $meanSourceCssBytes, 3) : null,
            'ratioToSourceCssGzip' => $meanSourceCssGzipBytes > 0 ? round($meanTotalGzipPerView / $meanSourceCssGzipBytes, 3) : null,
            'totalGlobalSelectors' => count($selectorStore),
            'classSelectors' => $classSelCount,
            'customSelectors' => $customSelCount,
            'selectorNodes' => $selectorNodeCount,
            'variablesCount' => count($variableStore),
            'totalClassRefs' => $totalClassRefs,
            'crossPageReuses' => $totalCrossPageReuses,
            'refCount1Selectors' => $ref1SelCount,
            'refCount1Bytes' => $ref1SelBytes,
            'refCount2PlusSelectors' => $ref2SelCount,
            'refCount2PlusBytes' => $ref2SelBytes,
            'canonicalUniqueSignatures' => $canonUniqueCount,
            'canonicalAllDedupBytes' => $canonAllBytes,
            'duplicateSelectorCount' => $duplicateSelCount,
            'duplicateSelectorBytes' => $duplicateSelBytes,
            'counterfactual' => [
                'sharedDedupSelectorsBytes' => $canonAllBytes,
                'sharedDedupPerViewMeanBytes' => round($canonAllBytes + $variablesCssBytes + $meanPostBytes, 1),
                'pureLocalPerViewMeanBytes' => round($localOnlyPerPageSum / $pageNum, 1),
                'placementSharedSelectorsBytes' => $canonRef2Bytes,
                'placementSharedCount' => $canonRef2Count,
                'placementLocalCount' => $canonRef1Count,
                'placementLocalMeanBytes' => round($placementLocalPerPageSum / $pageNum, 1),
                'placementTotalPerViewMeanBytes' => round($canonRef2Bytes + $variablesCssBytes + ($placementLocalPerPageSum / $pageNum), 1),
            ],
            'selectorsCssPath' => $cpDir . '/selectors.css',
            'variablesCssPath' => $cpDir . '/variables.css',
        ];
    }
}

// Strip heavy canonical maps from final JSON to keep report compact
$compactPages = array_map(static function (array $p): array {
    unset($p['canonicalHashes'], $p['canonicalBytesMap'], $p['htmlClasses'], $p['leftoverCssRaw'], $p['createdSelectorEntries']);
    return $p;
}, $pageResults);

$output = [
    'engine' => [
        'phpVersion' => PHP_VERSION,
        'oxygenCssEngine' => $oxygenCssEngine,
        'oxygenDir' => $oxygenDir,
        'oxygenLoadedFiles' => $oxygenLoadedFiles,
        'calibrationFactor' => $calibrationFactor,
        'repoDir' => $repoDir,
        'prefix' => $prefix,
    ],
    'totals' => [
        'pages' => count($pages),
        'sanitizerErrors' => $totalSanitizerErrors,
        'sanitizerTotalMs' => round($totalSanitizerMs, 2),
        'sanitizerMeanMs' => count($pages) > 0 ? round($totalSanitizerMs / count($pages), 2) : 0.0,
    ],
    'checkpoints' => $checkpoints,
    'pages' => $compactPages,
];

$outFile = rtrim($outDir, '/') . '/simulation.json';
file_put_contents($outFile, json_encode($output, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n");
echo json_encode([
    'ok' => $totalSanitizerErrors === 0,
    'oxygenCssEngine' => $oxygenCssEngine,
    'pages' => count($pages),
    'sanitizerErrors' => $totalSanitizerErrors,
    'outFile' => $outFile,
], JSON_UNESCAPED_SLASHES) . "\n";
exit($totalSanitizerErrors === 0 ? 0 : 1);
