#!/usr/bin/env php
<?php

declare(strict_types=1);

/**
 * Batch CLI runner for DialectSanitizer used by the Chromium Playwright scoping fuzzer
 * (`tests/sanitizer/run.cjs`). Reads a JSON payload from STDIN (or `--input <path>`) and
 * prints a single JSON response with the sanitised output for every case, keeping podman
 * startup overhead to one PHP invocation per run.
 *
 * Supports `--src-dir <dir>` to override `src/Import` (for pre-fix regression verification).
 */

$inputPath = null;
$srcDir = null;

for ($i = 1; $i < $argc; $i++) {
    $arg = $argv[$i];
    if ($arg === '--input' && isset($argv[$i + 1])) {
        $inputPath = $argv[++$i];
    } elseif (str_starts_with($arg, '--input=')) {
        $inputPath = substr($arg, 8);
    } elseif ($arg === '--src-dir' && isset($argv[$i + 1])) {
        $srcDir = $argv[++$i];
    } elseif (str_starts_with($arg, '--src-dir=')) {
        $srcDir = substr($arg, 10);
    } else {
        fwrite(STDERR, "Unknown argument: {$arg}\n");
        exit(2);
    }
}

$repoRoot = dirname(__DIR__, 2);
$repoImportDir = $repoRoot . '/src/Import';
$effectiveSrcDir = $srcDir !== null ? rtrim($srcDir, '/\\') : $repoImportDir;

// Minimal WordPress function stubs so this CLI works both with and without Composer vendor/.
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

$importFiles = [
    'CssTokenizer.php',
    'SanitizerFinding.php',
    'SanitizerResult.php',
    'DialectPayload.php',
    'ImportJournal.php',
    'ImportResult.php',
    'ImportTarget.php',
    'OxygenRuntimeInterface.php',
    'ImportService.php',
    'DialectSanitizer.php',
];

foreach ($importFiles as $file) {
    $candidate = $effectiveSrcDir . '/' . $file;
    if (!is_file($candidate)) {
        $candidate = $repoImportDir . '/' . $file;
    }
    require_once $candidate;
}

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;

$rawJson = $inputPath !== null
    ? file_get_contents($inputPath)
    : stream_get_contents(STDIN);

if (!is_string($rawJson) || trim($rawJson) === '') {
    fwrite(STDERR, "Empty JSON input.\n");
    exit(2);
}

$request = json_decode($rawJson, true);
if (!is_array($request) || !is_array($request['cases'] ?? null)) {
    fwrite(STDERR, "Invalid JSON input: expected {\"cases\": [...]}.\n");
    exit(2);
}

$prefix = array_key_exists('prefix', $request) ? $request['prefix'] : 'ohc-';
$defaultHtml = is_string($request['html'] ?? null)
    ? $request['html']
    : '<section class="ohc-a"><div class="ohc-b"><p class="ohc-c"><span>Inside</span></p></div></section>';

$sanitizer = new DialectSanitizer();
$results = [];

foreach ($request['cases'] as $idx => $case) {
    if (!is_array($case)) {
        continue;
    }
    $id = is_string($case['id'] ?? null) ? $case['id'] : ('case-' . $idx);
    $seed = isset($case['seed']) && is_numeric($case['seed']) ? (int) $case['seed'] : null;
    $html = is_string($case['html'] ?? null) ? $case['html'] : $defaultHtml;
    $css = is_string($case['css'] ?? null) ? $case['css'] : '';
    $leftoverCss = is_string($case['leftoverCss'] ?? null) ? $case['leftoverCss'] : '';
    $casePrefix = array_key_exists('prefix', $case) ? $case['prefix'] : $prefix;

    try {
        $res = $sanitizer->sanitize(
            new DialectPayload($html, $css, $leftoverCss),
            ['requiredPrefix' => $casePrefix]
        );
        $results[] = [
            'id' => $id,
            'seed' => $seed,
            'accepted' => true,
            'css' => $res->css,
            'leftoverCss' => $res->leftoverCss,
            'findings' => array_map(
                static fn ($f): array => $f->toArray(),
                $res->findings
            ),
            'error' => null,
        ];
    } catch (Throwable $e) {
        $results[] = [
            'id' => $id,
            'seed' => $seed,
            'accepted' => false,
            'css' => '',
            'leftoverCss' => '',
            'findings' => [],
            'error' => $e->getMessage(),
        ];
    }
}

$encoded = json_encode(['results' => $results], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
if (!is_string($encoded)) {
    fwrite(STDERR, "Failed to encode JSON output.\n");
    exit(1);
}
echo $encoded . "\n";
