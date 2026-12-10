#!/usr/bin/env php
<?php

declare(strict_types=1);

require_once __DIR__ . '/../bootstrap.php';

use OxyHtmlConverter\Import\CssTokenizer;
use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\DialectSanitizer;
use OxyHtmlConverter\Import\ImportJournal;

$pairsDir = null;
$prefix = 'ohc-';
$only = null;

for ($i = 1; $i < $argc; $i++) {
    $arg = $argv[$i];
    if ($arg === '--pairs' && isset($argv[$i + 1])) {
        $pairsDir = $argv[++$i];
    } elseif (str_starts_with($arg, '--pairs=')) {
        $pairsDir = substr($arg, 8);
    } elseif ($arg === '--prefix' && isset($argv[$i + 1])) {
        $prefix = $argv[++$i];
    } elseif (str_starts_with($arg, '--prefix=')) {
        $prefix = substr($arg, 9);
    } elseif ($arg === '--only' && isset($argv[$i + 1])) {
        $only = $argv[++$i];
    } elseif (str_starts_with($arg, '--only=')) {
        $only = substr($arg, 7);
    } elseif ($arg === '-h' || $arg === '--help') {
        echo "Usage: php tests/live/local-sanitize.php --pairs <dir> [--prefix ohc-] [--only <substr>]\n";
        exit(0);
    } else {
        fwrite(STDERR, "Unknown argument: {$arg}\n");
        exit(2);
    }
}

if ($pairsDir === null || !is_dir($pairsDir)) {
    fwrite(STDERR, "Error: --pairs <dir> must point to an existing batch pairs directory.\n");
    exit(2);
}

// Findings that are purely informational and never strip/modify rendered output.
const BENIGN_NON_RENDERING_FINDINGS = [
    'external_form_action' => true,
    'declared_font_face' => true,
];

/**
 * Split `<style>...</style>` + body fragment identically to `run-oxygen-live-gate.cjs`.
 *
 * @return array{css: string, html: string}
 */
function split_dialect_html(string $dialectHtml): array
{
    if (preg_match('/^\s*<style[^>]*>([\s\S]*?)<\/style>\s*/i', $dialectHtml, $m) === 1) {
        return [
            'css' => trim($m[1]),
            'html' => trim(substr($dialectHtml, strlen($m[0]))),
        ];
    }
    return ['css' => '', 'html' => trim($dialectHtml)];
}

/**
 * Extract per-selector canonical CSS rule hashes mirroring ImportService::extractSelectorCssHashes().
 *
 * @return array<string, string>
 */
function extract_selector_hashes(string $dialectCss): array
{
    if (trim($dialectCss) === '') {
        return [];
    }
    $rulesByName = [];
    $tokenizer = new CssTokenizer($dialectCss);
    collect_selector_rules($tokenizer, '', $rulesByName);
    $out = [];
    foreach ($rulesByName as $name => $rules) {
        $out[$name] = ImportJournal::hashValue($rules);
    }
    return $out;
}

/**
 * @param array<string, list<string>> $rulesByName
 */
function collect_selector_rules(CssTokenizer $tokenizer, string $mediaScope, array &$rulesByName): void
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
            $atName = $atTok !== null ? $atTok['value'] : '';
            [$preludeTokens, $delim] = read_until_block_or_semi($tokenizer);
            if ($delim !== CssTokenizer::T_LBRACE) {
                if ($delim === CssTokenizer::T_SEMI) {
                    $tokenizer->next();
                }
                continue;
            }
            $tokenizer->next();
            $preludeCanonical = canon_tokens($preludeTokens);
            if ($atName === 'keyframes' || str_ends_with($atName, '-keyframes')) {
                $body = read_block_body_canon($tokenizer);
                $kfName = '';
                foreach ($preludeTokens as $pt) {
                    if ($pt['type'] === CssTokenizer::T_IDENT || $pt['type'] === CssTokenizer::T_STRING) {
                        $kfName = $pt['value'];
                        break;
                    }
                }
                if ($kfName !== '') {
                    $canonical = '@keyframes ' . $kfName . '{' . $body . '}';
                    $rulesByName[$kfName][] = $canonical;
                }
            } elseif ($atName === 'media') {
                collect_selector_rules($tokenizer, $preludeCanonical, $rulesByName);
            } else {
                read_block_body_canon($tokenizer);
            }
            continue;
        }

        [$selTokens, $delim] = read_until_block_or_semi($tokenizer);
        if ($delim !== CssTokenizer::T_LBRACE) {
            if ($delim === CssTokenizer::T_SEMI) {
                $tokenizer->next();
            }
            continue;
        }
        $tokenizer->next();
        $bodyCanonical = read_block_body_canon($tokenizer);
        $selCanonical = canon_tokens($selTokens);

        $rootClass = null;
        for ($i = 0, $cnt = count($selTokens); $i < $cnt; $i++) {
            if ($selTokens[$i]['type'] === CssTokenizer::T_WS) {
                continue;
            }
            if ($selTokens[$i]['type'] === CssTokenizer::T_DELIM && $selTokens[$i]['raw'] === '.' && $i + 1 < $cnt && $selTokens[$i + 1]['type'] === CssTokenizer::T_IDENT) {
                $rootClass = $selTokens[$i + 1]['value'];
            }
            break;
        }
        if ($rootClass !== null && $rootClass !== '') {
            $rulesByName[$rootClass][] = $mediaScope . '|' . $selCanonical . '{' . $bodyCanonical . '}';
        }
    }
}

/**
 * @return array{0: list<array{type: string, raw: string, value: string}>, 1: string}
 */
function read_until_block_or_semi(CssTokenizer $tokenizer): array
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

function read_block_body_canon(CssTokenizer $tokenizer): string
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
    return canon_tokens($tokens);
}

/**
 * @param list<array{type: string, raw: string, value: string}> $tokens
 */
function canon_tokens(array $tokens): string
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

$entries = scandir($pairsDir);
if ($entries === false) {
    fwrite(STDERR, "Failed to scan directory: {$pairsDir}\n");
    exit(2);
}

$cases = [];
foreach ($entries as $name) {
    if ($name === '.' || $name === '..') {
        continue;
    }
    $caseDir = rtrim($pairsDir, '/') . '/' . $name;
    $dialectPath = $caseDir . '/dialect.html';
    if (!is_dir($caseDir) || !is_file($dialectPath)) {
        continue;
    }
    if ($only !== null && stripos($name, $only) === false) {
        continue;
    }
    $cases[] = ['name' => $name, 'dir' => $caseDir, 'dialectPath' => $dialectPath];
}
usort($cases, static fn (array $a, array $b): int => strcmp($a['name'], $b['name']));

if ($cases === []) {
    fwrite(STDERR, "No cases found in {$pairsDir}\n");
    exit(2);
}

$sanitizer = new DialectSanitizer();
$passed = 0;
$failed = 0;
$globalSelectorOwners = []; // selectorName => ['hash' => string, 'case' => string]
$crossPageConflicts = [];
$sharedSelectorReuses = 0;

foreach ($cases as $c) {
    $dialectRaw = (string) file_get_contents($c['dialectPath']);
    $leftoverPath = $c['dir'] . '/leftover.css';
    $leftoverCss = is_file($leftoverPath) ? (string) file_get_contents($leftoverPath) : '';
    $split = split_dialect_html($dialectRaw);

    try {
        $payload = DialectPayload::fromArray([
            'html' => $split['html'],
            'css' => $split['css'],
            'leftoverCss' => $leftoverCss,
            'report' => [],
        ]);
        $res = $sanitizer->sanitize($payload, ['requiredPrefix' => $prefix]);
    } catch (Throwable $e) {
        $failed++;
        echo sprintf("FAIL %s :: REJECTED: %s\n", $c['name'], $e->getMessage());
        continue;
    }

    $badFindings = [];
    $benignFindings = [];
    foreach ($res->findings as $f) {
        if (isset(BENIGN_NON_RENDERING_FINDINGS[$f->type])) {
            $benignFindings[] = "{$f->type}({$f->count})";
        } else {
            $badFindings[] = "{$f->type}({$f->count}: {$f->sample})";
        }
    }

    // Check cross-page selector conflicts using ImportService's exact selector rule hash
    $hashes = extract_selector_hashes($res->css);
    $caseConflicts = [];
    foreach ($hashes as $selName => $hash) {
        if (!isset($globalSelectorOwners[$selName])) {
            $globalSelectorOwners[$selName] = ['hash' => $hash, 'case' => $c['name']];
        } elseif ($globalSelectorOwners[$selName]['hash'] === $hash) {
            $sharedSelectorReuses++;
        } else {
            $msg = "{$selName} ({$globalSelectorOwners[$selName]['case']} vs {$c['name']})";
            $caseConflicts[] = $msg;
            $crossPageConflicts[] = $msg;
        }
    }

    if ($badFindings !== [] || $caseConflicts !== []) {
        $failed++;
        $parts = [];
        if ($badFindings !== []) {
            $parts[] = 'findings=[' . implode('; ', $badFindings) . ']';
        }
        if ($caseConflicts !== []) {
            $parts[] = 'conflicts=[' . implode('; ', array_slice($caseConflicts, 0, 5)) . ']';
        }
        echo sprintf("FAIL %s :: %s\n", $c['name'], implode(' ', $parts));
    } else {
        $passed++;
        $note = $benignFindings !== [] ? ' (benign: ' . implode(', ', $benignFindings) . ')' : '';
        echo sprintf("PASS %s (%d selectors)%s\n", $c['name'], count($hashes), $note);
    }
}

echo sprintf(
    "\nLocal Sanitizer Gate: %d/%d PASS, %d FAIL, %d unique selectors, %d cross-page reuses, %d conflicts\n",
    $passed,
    count($cases),
    $failed,
    count($globalSelectorOwners),
    $sharedSelectorReuses,
    count($crossPageConflicts)
);

exit($failed > 0 ? 1 : 0);
