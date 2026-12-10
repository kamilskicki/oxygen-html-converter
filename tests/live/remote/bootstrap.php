<?php

declare(strict_types=1);

use OxyHtmlConverter\Import\ImportService;
use OxyHtmlConverter\Import\OxygenRuntime;

if (!defined('OHC_LIVE_BOOTSTRAPPED')) {
    define('OHC_LIVE_BOOTSTRAPPED', true);

    spl_autoload_register(static function (string $class): void {
        $map = [
            'OxyHtmlConverter\\Import\\' => getenv('OHC_IMPORT_DIR') ?: '/tmp/ohc-import',
            'OxyHtmlConverter\\Css\\' => getenv('OHC_CSS_DIR') ?: '/tmp/ohc-css',
        ];
        foreach ($map as $prefix => $baseDir) {
            if (strpos($class, $prefix) !== 0) {
                continue;
            }
            $relative = substr($class, strlen($prefix));
            $file = rtrim($baseDir, '/') . '/' . str_replace('\\', '/', $relative) . '.php';
            if (is_file($file)) {
                require_once $file;
            }
            return;
        }
    }, true, true);
}

/**
 * @return array{runtime: OxygenRuntime, service: ImportService}
 */
function ohc_live_create_service(): array
{
    // Guard against silently testing the plugin copy installed on the site
    // instead of the freshly synced code.
    $baseDir = rtrim((string) (getenv('OHC_IMPORT_DIR') ?: '/tmp/ohc-import'), '/') . '/';
    foreach ([ImportService::class, OxygenRuntime::class, \OxyHtmlConverter\Import\DialectSanitizer::class] as $class) {
        $file = (string) (new ReflectionClass($class))->getFileName();
        if (strpos($file, $baseDir) !== 0) {
            throw new RuntimeException("Live gate loaded {$class} from {$file}, expected {$baseDir}");
        }
    }

    $runtime = new OxygenRuntime();
    $service = new ImportService($runtime);
    return ['runtime' => $runtime, 'service' => $service];
}

/**
 * Check whether any node in an Oxygen tree contains the data-ohc-import marker.
 *
 * @param array<string, mixed>|null $tree
 */
function ohc_live_tree_has_marker(?array $tree, ?string $importId = null): bool
{
    if (!is_array($tree) || !is_array($tree['root'] ?? null)) {
        return false;
    }
    return ohc_live_node_has_marker($tree['root'], $importId);
}

/**
 * @param array<string, mixed> $node
 */
function ohc_live_node_has_marker(array $node, ?string $importId = null): bool
{
    $attrs = $node['data']['properties']['settings']['advanced']['attributes'] ?? null;
    if (is_array($attrs)) {
        foreach ($attrs as $attr) {
            if (!is_array($attr)) {
                continue;
            }
            $name = strtolower((string) ($attr['name'] ?? ''));
            if ($name === ImportService::IMPORT_MARKER_ATTRIBUTE) {
                if ($importId === null || (string) ($attr['value'] ?? '') === $importId) {
                    return true;
                }
            }
        }
    }

    $children = $node['children'] ?? null;
    if (is_array($children)) {
        foreach ($children as $child) {
            if (is_array($child) && ohc_live_node_has_marker($child, $importId)) {
                return true;
            }
        }
    }

    return false;
}

/**
 * @return array{
 *   total: int,
 *   matchingCount: int,
 *   matchingNames: list<string>,
 *   totalVariables: int,
 *   matchingVariablesCount: int,
 *   matchingVariableNames: list<string>
 * }
 */
function ohc_live_selector_matches_prefix(array $rec, string $prefix): bool
{
    if ($prefix === '') {
        return false;
    }
    $name = trim((string) ($rec['name'] ?? ''));
    $normalized = ltrim($name, '.');
    if (strpos($normalized, $prefix) === 0) {
        return true;
    }
    if (preg_match('/^@keyframes\s+' . preg_quote($prefix, '/') . '/i', $name) === 1) {
        return true;
    }
    $css = trim((string) ($rec['css'] ?? ''));
    if ($css !== '' && (strpos($css, '.' . $prefix) === 0 || preg_match('/^@keyframes\s+' . preg_quote($prefix, '/') . '/i', $css) === 1)) {
        return true;
    }
    return false;
}

function ohc_live_inspect_selectors(OxygenRuntime $runtime, string $prefix = 'ohc-'): array
{
    $store = $runtime->readDesignStore();
    $selectors = is_array($store['selectors'] ?? null) ? $store['selectors'] : [];
    $variables = is_array($store['variables'] ?? null) ? $store['variables'] : [];
    $matching = [];
    $matchingVars = [];

    foreach ($selectors as $rec) {
        if (!is_array($rec)) {
            continue;
        }
        $name = (string) ($rec['name'] ?? '');
        if (ohc_live_selector_matches_prefix($rec, $prefix)) {
            $matching[] = $name !== '' ? $name : substr(trim((string) ($rec['css'] ?? '')), 0, 48);
        }
    }

    foreach ($variables as $rec) {
        if (!is_array($rec)) {
            continue;
        }
        $cssName = (string) ($rec['cssVariableName'] ?? ($rec['name'] ?? ''));
        $normalized = ltrim($cssName, '-');
        if ($prefix !== '' && strpos($normalized, $prefix) === 0) {
            $matchingVars[] = $cssName;
        }
    }

    return [
        'total' => count($selectors),
        'matchingCount' => count($matching),
        'matchingNames' => $matching,
        'totalVariables' => count($variables),
        'matchingVariablesCount' => count($matchingVars),
        'matchingVariableNames' => $matchingVars,
    ];
}

/**
 * @return array{postCssBytes: int|null, postDefaultsCssBytes: int|null, selectorsCssBytes: int|null}
 */
function ohc_live_post_css_metrics(int $postId): array
{
    $upload = wp_upload_dir();
    $cssDir = rtrim((string) ($upload['basedir'] ?? ''), '/') . '/oxygen/css';

    $postCss = $cssDir . '/post-' . $postId . '.css';
    $defaultsCss = $cssDir . '/post-' . $postId . '-defaults.css';
    $selectorsCss = $cssDir . '/selectors.css';

    return [
        'postCssBytes' => is_file($postCss) ? (int) filesize($postCss) : null,
        'postDefaultsCssBytes' => is_file($defaultsCss) ? (int) filesize($defaultsCss) : null,
        'selectorsCssBytes' => is_file($selectorsCss) ? (int) filesize($selectorsCss) : null,
    ];
}

/**
 * @param array<string, mixed> $payload
 */
function ohc_live_emit_json(array $payload): void
{
    echo wp_json_encode($payload, JSON_UNESCAPED_SLASHES) . "\n";
}
