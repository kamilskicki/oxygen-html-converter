<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

/**
 * Provably-equivalent CSS canonicalizer and content-addressed signature builder (CSS-A).
 *
 * All public methods are pure and stateless so other subsystems (local/shared placement,
 * reference counting, and CSS budget gates) can reuse the exact same canonical identity.
 */
final class SelectorCanonicalizer
{
    /** @var array<string, string> */
    private const NAMED_COLORS = [
        'black' => '#000',
        'white' => '#fff',
        'red' => '#f00',
        'lime' => '#0f0',
        'blue' => '#00f',
        'yellow' => '#ff0',
        'cyan' => '#0ff',
        'aqua' => '#0ff',
        'magenta' => '#f0f',
        'fuchsia' => '#f0f',
        'silver' => '#c0c0c0',
        'gray' => '#808080',
        'grey' => '#808080',
        'maroon' => '#800000',
        'olive' => '#808000',
        'green' => '#008000',
        'purple' => '#800080',
        'teal' => '#008080',
        'navy' => '#000080',
        'orange' => '#ffa500',
    ];

    /** @var array<string, true> */
    private const STANDALONE_COLOR_PROPS = [
        'color' => true,
        'background-color' => true,
        'border-top-color' => true,
        'border-right-color' => true,
        'border-bottom-color' => true,
        'border-left-color' => true,
        'border-color' => true,
        'outline-color' => true,
        'text-decoration-color' => true,
        'accent-color' => true,
        'caret-color' => true,
        'fill' => true,
        'stroke' => true,
        'column-rule-color' => true,
        '-webkit-text-fill-color' => true,
        '-webkit-text-stroke-color' => true,
    ];

    /** @var array<string, true> */
    private const SKIP_ZERO_UNIT_PROPS = [
        'content' => true,
        'font-family' => true,
        'flex' => true,
        'flex-basis' => true,
        'animation' => true,
        'animation-name' => true,
        'animation-duration' => true,
        'animation-delay' => true,
        'transition' => true,
        'transition-property' => true,
        'transition-duration' => true,
        'transition-delay' => true,
        'counter-reset' => true,
        'counter-increment' => true,
        'quotes' => true,
        'grid-template-areas' => true,
        'grid-area' => true,
        'will-change' => true,
        'z-index' => true,
        'order' => true,
        'font-weight' => true,
        'line-height' => true,
        'opacity' => true,
        'zoom' => true,
        'scale' => true,
    ];

    /** @var array<string, true> */
    private const TIME_PROPS = [
        'transition' => true,
        'transition-duration' => true,
        'transition-delay' => true,
        'animation' => true,
        'animation-duration' => true,
        'animation-delay' => true,
    ];

    /** @var array<string, string> */
    private const OXYGEN_BREAKPOINT_MEDIA = [
        'breakpoint_base' => '',
        'breakpoint_tablet_landscape' => '(max-width:1119px)',
        'breakpoint_tablet_portrait' => '(max-width:1023px)',
        'breakpoint_phone_landscape' => '(max-width:767px)',
        'breakpoint_phone_portrait' => '(max-width:479px)',
    ];

    /** @var list<string> */
    private const SIDES = ['top', 'right', 'bottom', 'left'];

    /** @var array<string, string> */
    private const KNOWN_OXYGEN_GROUPS = [
        'layout' => 'layout',
        'flex_child' => 'flex_child',
        'grid_child' => 'grid_child',
        'position' => 'position',
        'size' => 'size',
        'typography' => 'typography',
        'spacing' => 'spacing',
        'background' => 'background',
        'borders' => 'borders',
        'effects' => 'effects',
        'custom_css' => 'custom_css',
    ];

    /**
     * Canonicalize color tokens inside a CSS value string (outside strings and url()).
     */
    public function canonicalizeColor(string $value, bool $allowNamed = true): string
    {
        $trimmed = trim($value);
        if ($trimmed === '') {
            return '';
        }

        if ($allowNamed) {
            $lower = strtolower($trimmed);
            if (isset(self::NAMED_COLORS[$lower])) {
                return self::NAMED_COLORS[$lower];
            }
        }

        return $this->replaceOutsideStringsAndUrls($trimmed, function (string $chunk): string {
            // rgb(r, g, b) / rgba(r, g, b, a) comma syntax
            $s = (string) preg_replace_callback(
                '/\brgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*([0-9.]+%?))?\s*\)/i',
                function (array $m): string {
                    $alpha = isset($m[4]) ? $this->normalizeAlpha($m[4]) : '1';
                    if ($alpha === null) {
                        return $m[0];
                    }
                    return $this->formatCanonicalColor((float) $m[1], (float) $m[2], (float) $m[3], $alpha);
                },
                $chunk
            );

            // rgb(r g b) / rgb(r g b / a) CSS Color 4 space syntax
            $s = (string) preg_replace_callback(
                '/\brgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*([0-9.]+%?))?\s*\)/i',
                function (array $m): string {
                    $alpha = isset($m[4]) ? $this->normalizeAlpha($m[4]) : '1';
                    if ($alpha === null) {
                        return $m[0];
                    }
                    return $this->formatCanonicalColor((float) $m[1], (float) $m[2], (float) $m[3], $alpha);
                },
                $s
            );

            // hsl(h, s%, l%) / hsla(h, s%, l%, a)
            $s = (string) preg_replace_callback(
                '/\bhsla?\(\s*(-?\d+(?:\.\d+)?)(?:deg)?\s*,\s*(\d+(?:\.\d+)?)%\s*,\s*(\d+(?:\.\d+)?)%(?:\s*,\s*([0-9.]+%?))?\s*\)/i',
                function (array $m): string {
                    $alpha = isset($m[4]) ? $this->normalizeAlpha($m[4]) : '1';
                    if ($alpha === null) {
                        return $m[0];
                    }
                    [$r, $g, $b] = $this->hslToRgb((float) $m[1], (float) $m[2], (float) $m[3]);
                    return $this->formatCanonicalColor($r, $g, $b, $alpha);
                },
                $s
            );

            // Hex colors #RGB, #RGBA, #RRGGBB, #RRGGBBAA
            $s = (string) preg_replace_callback(
                '/#[0-9a-fA-F]{3,8}\b/',
                function (array $m): string {
                    return $this->canonicalizeHex($m[0]);
                },
                $s
            );

            return $s;
        });
    }

    /**
     * Canonicalize a CSS declaration value in a provably equivalent way.
     */
    public function canonicalizeValue(string $property, string $value): string
    {
        $prop = strtolower(trim($property));
        $trimmed = trim($value);
        if ($trimmed === '' || str_starts_with($prop, '--') || $prop === 'content') {
            return $trimmed;
        }
        if ($prop === 'font-family') {
            return (string) preg_replace('/\s*,\s*/', ', ', (string) preg_replace('/\s+/', ' ', $trimmed));
        }
        if ($prop === 'font-weight') {
            $low = strtolower($trimmed);
            if ($low === 'normal') {
                return '400';
            }
            if ($low === 'bold') {
                return '700';
            }
            return $trimmed;
        }

        $out = $this->canonicalizeColor($trimmed, isset(self::STANDALONE_COLOR_PROPS[$prop]));

        // Strip zero length units outside math functions & skip props
        if (!isset(self::SKIP_ZERO_UNIT_PROPS[$prop]) && !preg_match('/(?:calc|min|max|clamp)\(/i', $out)) {
            $out = $this->replaceOutsideStringsAndUrls($out, static function (string $chunk): string {
                return (string) preg_replace(
                    '/(^|[\s,(])[-+]?0(?:\.0+)?(?:px|rem|em|pt|pc|cm|mm|in|ex|ch|vw|vh|vmin|vmax)(?=$|[\s,)\/])/i',
                    '${1}0',
                    $chunk
                );
            });
        }

        // Normalize times, decimal zeros, and whitespace outside strings/urls
        $isTimeProp = isset(self::TIME_PROPS[$prop]);
        $out = $this->replaceOutsideStringsAndUrls($out, function (string $chunk) use ($isTimeProp): string {
            $s = $chunk;
            if ($isTimeProp) {
                $s = (string) preg_replace_callback(
                    '/\b(\d+(?:\.\d+)?|\.\d+)(ms|s)\b/i',
                    fn (array $m): string => $this->canonicalizeTimeToken($m[0], $m[1], $m[2]),
                    $s
                );
            }
            // 16.0px -> 16px, 0.50 -> 0.5
            $s = (string) preg_replace_callback(
                '/(\d+)\.(\d*?)0+(?=[a-z%]|$|[\s,)\/])/i',
                static fn (array $m): string => $m[2] !== '' ? ($m[1] . '.' . $m[2]) : $m[1],
                $s
            );
            // 0.5rem -> .5rem
            $s = (string) preg_replace('/(^|[\s,(])(-?)0\.(\d+)/', '$1$2.$3', $s);
            if (!preg_match('/(?:calc|min|max|clamp)\(/i', $s)) {
                $s = (string) preg_replace('/\s*,\s*/', ',', $s);
            }
            return trim((string) preg_replace('/\s+/', ' ', $s));
        });

        return $out;
    }

    /**
     * Canonicalize a media query prelude string (whitespace, casing, simple max-width).
     */
    public function canonicalizeMediaQuery(string $media): string
    {
        $s = strtolower(trim($media));
        if ($s === '') {
            return '';
        }
        $s = (string) preg_replace('/\s+/', ' ', $s);
        $s = (string) preg_replace('/\s*:\s*/', ':', $s);
        $s = (string) preg_replace('/\(\s+/', '(', $s);
        $s = (string) preg_replace('/\s+\)/', ')', $s);
        return $s;
    }

    /**
     * Parse, deduplicate overridden properties, fold equivalent shorthands/longhands,
     * canonicalize values, and sort declarations deterministically.
     *
     * @return array<string, string> Sorted map of property => canonical value (with `!important` suffix if important).
     */
    public function canonicalizeDeclarationBlock(string $rawBody): array
    {
        if (trim($rawBody) === '') {
            return [];
        }

        $parsed = $this->parseDeclarations($rawBody);
        return $this->canonicalizeDeclarationMap($parsed);
    }

    /**
     * Canonicalize an ordered list of `[prop, value, important]` declarations.
     *
     * @param list<array{prop: string, value: string, important: bool}> $decls
     * @return array<string, string>
     */
    public function canonicalizeDeclarationMap(array $decls): array
    {
        /** @var array<string, array{value: string, important: bool}> $resolved */
        $resolved = [];

        foreach ($decls as $item) {
            $prop = strtolower(trim($item['prop']));
            $rawVal = trim($item['value']);
            $important = $item['important'];
            if ($prop === '' || $rawVal === '') {
                continue;
            }

            // Expand simple shorthands into longhands so shorthand vs longhand compare identically
            $expanded = $this->expandCanonicalizableShorthand($prop, $rawVal);
            if ($expanded !== null) {
                foreach ($expanded as $lp => $lv) {
                    $this->applyWinner($resolved, $lp, $lv, $important);
                }
                continue;
            }

            if ($prop === 'text-decoration' && strtolower($rawVal) === 'none') {
                $this->applyWinner($resolved, 'text-decoration-line', 'none', $important);
                continue;
            }

            $this->applyWinner($resolved, $prop, $rawVal, $important);
        }

        // Canonicalize every resolved value
        foreach ($resolved as $prop => $entry) {
            $resolved[$prop]['value'] = $this->canonicalizeValue($prop, $entry['value']);
        }

        // Fold canonical 4-side / pair shorthands back deterministically
        $this->foldFourSides($resolved, 'padding-', '', 'padding');
        $this->foldFourSides($resolved, 'margin-', '', 'margin');
        $this->foldBorderRadius($resolved);
        $this->foldInset($resolved);
        $this->foldBorders($resolved);
        $this->foldPair($resolved, 'row-gap', 'column-gap', 'gap');
        if (
            !isset($resolved['overflow'])
            && isset($resolved['overflow-x'], $resolved['overflow-y'])
            && $resolved['overflow-x']['value'] === $resolved['overflow-y']['value']
        ) {
            $this->foldPair($resolved, 'overflow-x', 'overflow-y', 'overflow');
        }

        // Normalize `text-decoration-line: none` when alone without other text-decoration-*
        if (
            isset($resolved['text-decoration-line'])
            && $resolved['text-decoration-line']['value'] === 'none'
            && !isset($resolved['text-decoration-style'], $resolved['text-decoration-color'], $resolved['text-decoration-thickness'])
        ) {
            $resolved['text-decoration-line']['value'] = 'none';
        }

        ksort($resolved, SORT_STRING);

        $out = [];
        foreach ($resolved as $prop => $entry) {
            $out[$prop] = $entry['value'] . ($entry['important'] ? '!important' : '');
        }
        return $out;
    }

    /**
     * Format a canonical declaration map into minimal canonical CSS text.
     *
     * @param array<string, string> $canonicalDecls
     */
    public function formatCanonicalDeclarations(array $canonicalDecls): string
    {
        if ($canonicalDecls === []) {
            return '';
        }
        $parts = [];
        foreach ($canonicalDecls as $prop => $val) {
            $parts[] = $prop . ':' . $val;
        }
        return implode(';', $parts);
    }

    /**
     * Parse dialect CSS into per-selector canonical signatures & hashes (independent of
     * class name, declaration order, color format, zero units, and shorthand/longhand form).
     *
     * @return array<string, array{
     *     name: string,
     *     kind: string,
     *     canonicalSig: string,
     *     canonicalHash: string,
     *     hasCombinator: bool,
     *     rules: list<array{media: string, anonSelector: string, decls: array<string, string>}>
     * }>
     */
    public function extractCanonicalSelectorsFromCss(string $dialectCss): array
    {
        if (trim($dialectCss) === '') {
            return [];
        }

        /** @var array<string, array{kind: string, hasCombinator: bool, rules: list<array{media: string, anonSelector: string, decls: array<string, string>}>}> $byName */
        $byName = [];
        $tokenizer = new CssTokenizer($dialectCss);
        $this->collectCanonicalRules($tokenizer, '', $byName);

        $out = [];
        foreach ($byName as $name => $info) {
            $ruleStrings = [];
            foreach ($info['rules'] as $r) {
                $body = $this->formatCanonicalDeclarations($r['decls']);
                if ($body === '' && $info['kind'] === 'class') {
                    continue;
                }
                $ruleStrings[] = $r['media'] . '|' . $r['anonSelector'] . '{' . $body . '}';
            }
            if ($ruleStrings === []) {
                continue;
            }
            sort($ruleStrings, SORT_STRING);
            $sig = $info['kind'] . "\n" . implode("\n", $ruleStrings);
            $out[$name] = [
                'name' => $name,
                'kind' => $info['kind'],
                'canonicalSig' => $sig,
                'canonicalHash' => $this->hashCanonicalSignature($sig),
                'hasCombinator' => $info['hasCombinator'],
                'rules' => $info['rules'],
            ];
        }

        return $out;
    }

    /**
     * Convert a live Oxygen design-store class selector record into the exact same
     * canonical signature format used for incoming dialect CSS.
     *
     * Strictly fail-closed: returns null if the selector is not a simple class selector
     * or contains any unmodeled Oxygen property/control so we never falsely match a
     * human-created selector with different visual semantics.
     *
     * @param array<string, mixed> $selector
     * @return array{name: string, canonicalSig: string, canonicalHash: string}|null
     */
    public function canonicalizeOxygenSelectorRecord(array $selector): ?array
    {
        if (($selector['type'] ?? '') !== 'class') {
            return null;
        }
        $name = is_string($selector['name'] ?? null) ? trim($selector['name']) : '';
        if ($name === '' || !preg_match('/^[a-zA-Z_-][a-zA-Z0-9_-]*$/', $name)) {
            return null;
        }

        $rules = [];
        $props = is_array($selector['properties'] ?? null) ? $selector['properties'] : [];
        if (!$this->collectOxygenPropertiesAsRules($props, '.X', $rules)) {
            return null;
        }

        $children = is_array($selector['children'] ?? null) ? $selector['children'] : [];
        foreach ($children as $child) {
            if (!is_array($child)) {
                return null;
            }
            $childName = is_string($child['name'] ?? null) ? trim($child['name']) : '';
            if ($childName === '' || !str_starts_with($childName, '&')) {
                return null;
            }
            $suffix = substr($childName, 1);
            // Reject compound/combinator children for human-selector matching safety
            if (preg_match('/[\s>+~]/', $suffix)) {
                return null;
            }
            $anonSel = '.X' . $this->canonicalizeSelectorSuffix($suffix);
            $childProps = is_array($child['properties'] ?? null) ? $child['properties'] : [];
            if (!$this->collectOxygenPropertiesAsRules($childProps, $anonSel, $rules)) {
                return null;
            }
        }

        if ($rules === []) {
            return null;
        }

        sort($rules, SORT_STRING);
        $sig = "class\n" . implode("\n", $rules);
        return [
            'name' => $name,
            'canonicalSig' => $sig,
            'canonicalHash' => $this->hashCanonicalSignature($sig),
        ];
    }

    public function hashCanonicalSignature(string $canonicalSig): string
    {
        return hash('sha256', $canonicalSig);
    }

    /**
     * @param array<string, array{kind: string, hasCombinator: bool, rules: list<array{media: string, anonSelector: string, decls: array<string, string>}>}> $byName
     */
    private function collectCanonicalRules(CssTokenizer $tokenizer, string $mediaScope, array &$byName): void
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
                $atName = $atTok !== null ? strtolower($atTok['value']) : '';
                [$preludeTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
                if ($delim !== CssTokenizer::T_LBRACE) {
                    if ($delim === CssTokenizer::T_SEMI) {
                        $tokenizer->next();
                    }
                    continue;
                }
                $tokenizer->next();
                if ($atName === 'media') {
                    $mCanon = $this->canonicalizeMediaQuery($this->joinTokensCompact($preludeTokens));
                    $combinedMedia = $mediaScope !== '' ? ($mediaScope . ' and ' . $mCanon) : $mCanon;
                    $this->collectCanonicalRules($tokenizer, $combinedMedia, $byName);
                } elseif ($atName === 'keyframes' || str_ends_with($atName, '-keyframes')) {
                    $rawBody = $this->readBlockBodyRaw($tokenizer);
                    $kfName = '';
                    foreach ($preludeTokens as $pt) {
                        if ($pt['type'] === CssTokenizer::T_IDENT || $pt['type'] === CssTokenizer::T_STRING) {
                            $kfName = $pt['value'];
                            break;
                        }
                    }
                    if ($kfName !== '') {
                        $normBody = trim((string) preg_replace('/\s+/', ' ', $rawBody));
                        $byName[$kfName] = [
                            'kind' => 'keyframes',
                            'hasCombinator' => false,
                            'rules' => [[
                                'media' => '',
                                'anonSelector' => '@keyframes',
                                'decls' => ['__body' => $normBody],
                            ]],
                        ];
                    }
                } else {
                    $this->readBlockBodyRaw($tokenizer);
                }
                continue;
            }

            [$selTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
            if ($delim !== CssTokenizer::T_LBRACE) {
                if ($delim === CssTokenizer::T_SEMI) {
                    $tokenizer->next();
                }
                continue;
            }
            $tokenizer->next();
            $rawBody = $this->readBlockBodyRaw($tokenizer);

            $rootClass = $this->extractLeadingClassName($selTokens);
            if ($rootClass === null || $rootClass === '') {
                continue;
            }

            $rawSel = trim($this->joinTokensRaw($selTokens));
            $decls = $this->canonicalizeDeclarationBlock($rawBody);
            if ($decls === []) {
                continue;
            }

            // Determine whether selector references any combinator or other class
            $hasCombinator = (bool) preg_match('/[\s>+~]/', $rawSel);
            $anonSel = $this->anonymizeSelector($rawSel, $rootClass);

            if (!isset($byName[$rootClass])) {
                $byName[$rootClass] = [
                    'kind' => 'class',
                    'hasCombinator' => false,
                    'rules' => [],
                ];
            }
            if ($hasCombinator) {
                $byName[$rootClass]['hasCombinator'] = true;
            }
            $byName[$rootClass]['rules'][] = [
                'media' => $mediaScope,
                'anonSelector' => $anonSel,
                'decls' => $decls,
            ];
        }
    }

    /**
     * @param array<string, mixed> $properties
     * @param list<string>         $outRules
     */
    private function collectOxygenPropertiesAsRules(array $properties, string $anonSel, array &$outRules): bool
    {
        if ($properties === []) {
            return true;
        }

        // Group declarations by Oxygen breakpoint key
        /** @var array<string, list<array{prop: string, value: string, important: bool}>> $declsByBp */
        $declsByBp = [];

        foreach ($properties as $groupKey => $groupVal) {
            if (!isset(self::KNOWN_OXYGEN_GROUPS[$groupKey])) {
                return false;
            }
            if (!is_array($groupVal) || $groupVal === []) {
                continue;
            }
            if (!$this->extractOxygenGroupDecls($groupKey, $groupVal, $declsByBp)) {
                return false;
            }
        }

        foreach ($declsByBp as $bpKey => $declList) {
            if (!isset(self::OXYGEN_BREAKPOINT_MEDIA[$bpKey])) {
                return false;
            }
            $media = self::OXYGEN_BREAKPOINT_MEDIA[$bpKey];
            $canonicalDecls = $this->canonicalizeDeclarationMap($declList);
            $body = $this->formatCanonicalDeclarations($canonicalDecls);
            if ($body !== '') {
                $outRules[] = $media . '|' . $anonSel . '{' . $body . '}';
            }
        }

        return true;
    }

    /**
     * Extract CSS declarations from one Oxygen property group (`layout`, `typography`,
     * `spacing`, `size`, `position`, `background`, `borders`, `effects`, `custom_css`, etc.).
     * Strictly fail-closed: returns false on any unrecognized key/structure.
     *
     * @param array<string, mixed>                                                        $groupVal
     * @param array<string, list<array{prop: string, value: string, important: bool}>> $declsByBp
     */
    private function extractOxygenGroupDecls(string $groupKey, array $groupVal, array &$declsByBp): bool
    {
        if ($groupKey === 'custom_css') {
            foreach ($groupVal as $k => $v) {
                if ($k !== 'custom_css') {
                    return false;
                }
                $byBp = $this->splitBreakpointLeaf($v);
                if ($byBp === null) {
                    return false;
                }
                foreach ($byBp as $bp => $rawCss) {
                    if (!is_string($rawCss) || trim($rawCss) === '') {
                        continue;
                    }
                    // Only simple `:selector { decls }` or bare declarations supported for fail-closed matching
                    $parsed = $this->parseOxygenCustomCssBlock($rawCss);
                    if ($parsed === null) {
                        return false;
                    }
                    foreach ($parsed as $d) {
                        $declsByBp[$bp][] = $d;
                    }
                }
            }
            return true;
        }

        if ($groupKey === 'spacing') {
            foreach ($groupVal as $k => $v) {
                if ($k !== 'spacing' || !is_array($v)) {
                    return false;
                }
                foreach ($v as $boxKey => $boxVal) {
                    if (($boxKey !== 'margin' && $boxKey !== 'padding') || !is_array($boxVal)) {
                        return false;
                    }
                    $byBp = $this->splitBreakpointMap($boxVal);
                    if ($byBp === null) {
                        return false;
                    }
                    foreach ($byBp as $bp => $sidesMap) {
                        if (!is_array($sidesMap)) {
                            return false;
                        }
                        foreach ($sidesMap as $side => $unitVal) {
                            if (!in_array($side, self::SIDES, true)) {
                                return false;
                            }
                            $cssVal = $this->extractOxygenUnitStyle($unitVal);
                            if ($cssVal === null) {
                                return false;
                            }
                            if ($cssVal !== '') {
                                $declsByBp[$bp][] = ['prop' => $boxKey . '-' . $side, 'value' => $cssVal, 'important' => false];
                            }
                        }
                    }
                }
            }
            return true;
        }

        if ($groupKey === 'size') {
            $unitMap = [
                'width' => 'width',
                'height' => 'height',
                'max_width' => 'max-width',
                'max_height' => 'max-height',
                'min_width' => 'min-width',
                'min_height' => 'min-height',
            ];
            $scalarMap = [
                'overflow' => 'overflow',
                'object_fit' => 'object-fit',
                'box_sizing' => 'box-sizing',
            ];
            return $this->extractSimpleGroupFields($groupVal, $unitMap, $scalarMap, $declsByBp);
        }

        if ($groupKey === 'position') {
            $unitMap = [
                'top' => 'top',
                'right' => 'right',
                'bottom' => 'bottom',
                'left' => 'left',
            ];
            $scalarMap = [
                'position' => 'position',
                'z_index' => 'z-index',
            ];
            return $this->extractSimpleGroupFields($groupVal, $unitMap, $scalarMap, $declsByBp);
        }

        if ($groupKey === 'typography') {
            $unitMap = [
                'font_size' => 'font-size',
                'line_height' => 'line-height',
                'letter_spacing' => 'letter-spacing',
                'text_indent' => 'text-indent',
            ];
            $scalarMap = [
                'color' => 'color',
                'font_weight' => 'font-weight',
                'text_align' => 'text-align',
                'text_transform' => 'text-transform',
                'direction' => 'direction',
                'text_overflow' => 'text-overflow',
                'list_style' => 'list-style-type',
                'overflow_wrap' => 'overflow-wrap',
                'text_wrap' => 'text-wrap',
            ];
            foreach ($groupVal as $k => $v) {
                if ($k === 'style' && is_array($v)) {
                    $subMap = ['text_decoration' => 'text-decoration-line', 'font_style' => 'font-style'];
                    if (!$this->extractSimpleGroupFields($v, [], $subMap, $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                if (isset($unitMap[$k])) {
                    if (!$this->extractUnitField($v, $unitMap[$k], $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                if (isset($scalarMap[$k])) {
                    if (!$this->extractScalarField($v, $scalarMap[$k], $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                return false;
            }
            return true;
        }

        if ($groupKey === 'layout') {
            foreach ($groupVal as $k => $v) {
                if ($k === 'display' || $k === 'visibility') {
                    if (!$this->extractScalarField($v, $k, $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                if ($k === 'flex_direction') {
                    if (!$this->extractScalarField($v, 'flex-direction', $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                if ($k === 'flex_align' && is_array($v)) {
                    $sub = ['primary_axis' => 'justify-content', 'cross_axis' => 'align-items'];
                    if (!$this->extractSimpleGroupFields($v, [], $sub, $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                if ($k === 'gap' && is_array($v)) {
                    $sub = ['row' => 'row-gap', 'column' => 'column-gap'];
                    if (!$this->extractSimpleGroupFields($v, $sub, [], $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                return false;
            }
            return true;
        }

        if ($groupKey === 'background') {
            foreach ($groupVal as $k => $v) {
                if ($k === 'background_color') {
                    if (!$this->extractScalarField($v, 'background-color', $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                return false;
            }
            return true;
        }

        if ($groupKey === 'borders') {
            foreach ($groupVal as $k => $v) {
                if ($k === 'border_radius' && is_array($v)) {
                    $byBp = $this->splitBreakpointMap($v);
                    if ($byBp === null) {
                        return false;
                    }
                    foreach ($byBp as $bp => $radMap) {
                        if (!is_array($radMap)) {
                            return false;
                        }
                        $mode = is_string($radMap['editMode'] ?? null) ? $radMap['editMode'] : 'all';
                        if ($mode === 'all' && isset($radMap['all'])) {
                            $style = $this->extractOxygenUnitStyle($radMap['all']);
                            if ($style === null) {
                                return false;
                            }
                            if ($style !== '') {
                                $declsByBp[$bp][] = ['prop' => 'border-radius', 'value' => $style, 'important' => false];
                            }
                        } else {
                            $corners = [
                                'topLeft' => 'border-top-left-radius',
                                'topRight' => 'border-top-right-radius',
                                'bottomRight' => 'border-bottom-right-radius',
                                'bottomLeft' => 'border-bottom-left-radius',
                            ];
                            foreach ($corners as $ck => $cssProp) {
                                if (!isset($radMap[$ck])) {
                                    continue;
                                }
                                $style = $this->extractOxygenUnitStyle($radMap[$ck]);
                                if ($style === null) {
                                    return false;
                                }
                                if ($style !== '') {
                                    $declsByBp[$bp][] = ['prop' => $cssProp, 'value' => $style, 'important' => false];
                                }
                            }
                        }
                    }
                    continue;
                }
                if ($k === 'borders' && is_array($v)) {
                    $byBp = $this->splitBreakpointMap($v);
                    if ($byBp === null) {
                        return false;
                    }
                    foreach ($byBp as $bp => $bMap) {
                        if (!is_array($bMap)) {
                            return false;
                        }
                        foreach ($bMap as $side => $sideDef) {
                            if (!in_array($side, self::SIDES, true) || !is_array($sideDef)) {
                                return false;
                            }
                            $w = isset($sideDef['width']) ? $this->extractOxygenUnitStyle($sideDef['width']) : '';
                            if ($w === null) {
                                return false;
                            }
                            if ($w === '') {
                                continue;
                            }
                            $st = is_string($sideDef['style'] ?? null) && $sideDef['style'] !== '' ? $sideDef['style'] : 'solid';
                            $co = is_string($sideDef['color'] ?? null) ? trim($sideDef['color']) : '';
                            $val = trim($w . ' ' . $st . ($co !== '' ? ' ' . $co : ''));
                            $declsByBp[$bp][] = ['prop' => 'border-' . $side, 'value' => $val, 'important' => false];
                        }
                    }
                    continue;
                }
                return false;
            }
            return true;
        }

        if ($groupKey === 'effects') {
            foreach ($groupVal as $k => $v) {
                if ($k === 'cursor' || $k === 'pointer_events') {
                    $cssProp = $k === 'pointer_events' ? 'pointer-events' : 'cursor';
                    if (!$this->extractScalarField($v, $cssProp, $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                if ($k === 'blend_mode') {
                    if (!$this->extractScalarField($v, 'mix-blend-mode', $declsByBp)) {
                        return false;
                    }
                    continue;
                }
                if ($k === 'opacity') {
                    $byBp = $this->splitBreakpointLeaf($v);
                    if ($byBp === null) {
                        return false;
                    }
                    foreach ($byBp as $bp => $opVal) {
                        if (is_int($opVal) || is_float($opVal) || (is_string($opVal) && preg_match('/^\d+$/', $opVal))) {
                            $declsByBp[$bp][] = ['prop' => 'opacity', 'value' => (string) (((float) $opVal) / 100.0), 'important' => false];
                        } elseif (is_string($opVal) && trim($opVal) !== '') {
                            $declsByBp[$bp][] = ['prop' => 'opacity', 'value' => trim($opVal), 'important' => false];
                        } else {
                            return false;
                        }
                    }
                    continue;
                }
                return false;
            }
            return true;
        }

        if ($groupKey === 'flex_child') {
            $unitMap = ['flex_basis' => 'flex-basis'];
            $scalarMap = ['flex_grow' => 'flex-grow', 'flex_shrink' => 'flex-shrink', 'align_self' => 'align-self'];
            return $this->extractSimpleGroupFields($groupVal, $unitMap, $scalarMap, $declsByBp);
        }

        if ($groupKey === 'grid_child') {
            $scalarMap = [
                'align_self' => 'align-self',
                'justify_self' => 'justify-self',
                'row_start' => 'grid-row-start',
                'row_end' => 'grid-row-end',
                'column_start' => 'grid-column-start',
                'column_end' => 'grid-column-end',
                'area' => 'grid-area',
            ];
            return $this->extractSimpleGroupFields($groupVal, [], $scalarMap, $declsByBp);
        }

        return false;
    }

    /**
     * @param array<string, mixed>                                                        $groupVal
     * @param array<string, string>                                                       $unitMap
     * @param array<string, string>                                                       $scalarMap
     * @param array<string, list<array{prop: string, value: string, important: bool}>> $declsByBp
     */
    private function extractSimpleGroupFields(array $groupVal, array $unitMap, array $scalarMap, array &$declsByBp): bool
    {
        foreach ($groupVal as $k => $v) {
            if (isset($unitMap[$k])) {
                if (!$this->extractUnitField($v, $unitMap[$k], $declsByBp)) {
                    return false;
                }
            } elseif (isset($scalarMap[$k])) {
                if (!$this->extractScalarField($v, $scalarMap[$k], $declsByBp)) {
                    return false;
                }
            } else {
                return false;
            }
        }
        return true;
    }

    /**
     * @param array<string, list<array{prop: string, value: string, important: bool}>> $declsByBp
     */
    private function extractUnitField(mixed $raw, string $cssProp, array &$declsByBp): bool
    {
        $byBp = $this->splitBreakpointLeaf($raw);
        if ($byBp === null) {
            return false;
        }
        foreach ($byBp as $bp => $unitVal) {
            $style = $this->extractOxygenUnitStyle($unitVal);
            if ($style === null) {
                return false;
            }
            if ($style !== '') {
                $declsByBp[$bp][] = ['prop' => $cssProp, 'value' => $style, 'important' => false];
            }
        }
        return true;
    }

    /**
     * @param array<string, list<array{prop: string, value: string, important: bool}>> $declsByBp
     */
    private function extractScalarField(mixed $raw, string $cssProp, array &$declsByBp): bool
    {
        $byBp = $this->splitBreakpointLeaf($raw);
        if ($byBp === null) {
            return false;
        }
        foreach ($byBp as $bp => $val) {
            if (is_int($val) || is_float($val)) {
                $val = (string) $val;
            }
            if (!is_string($val)) {
                return false;
            }
            $trimmed = trim($val);
            if ($trimmed !== '') {
                $declsByBp[$bp][] = ['prop' => $cssProp, 'value' => $trimmed, 'important' => false];
            }
        }
        return true;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function splitBreakpointLeaf(mixed $raw): ?array
    {
        if (!is_array($raw)) {
            return ['breakpoint_base' => $raw];
        }
        if ($raw === []) {
            return [];
        }
        $hasBpKey = false;
        foreach (array_keys($raw) as $k) {
            if (is_string($k) && str_starts_with($k, 'breakpoint_')) {
                $hasBpKey = true;
            } elseif ($hasBpKey) {
                return null;
            }
        }
        if ($hasBpKey) {
            foreach (array_keys($raw) as $k) {
                if (!is_string($k) || !isset(self::OXYGEN_BREAKPOINT_MEDIA[$k])) {
                    return null;
                }
            }
            return $raw;
        }
        // Single Oxygen unit object (e.g. ['number' => 16, 'unit' => 'px', 'style' => '16px'])
        if (array_key_exists('style', $raw)) {
            return ['breakpoint_base' => $raw];
        }
        return null;
    }

    /**
     * @param array<string, mixed> $raw
     * @return array<string, mixed>|null
     */
    private function splitBreakpointMap(array $raw): ?array
    {
        if ($raw === []) {
            return [];
        }
        $bpKeys = 0;
        foreach (array_keys($raw) as $k) {
            if (str_starts_with($k, 'breakpoint_')) {
                if (!isset(self::OXYGEN_BREAKPOINT_MEDIA[$k])) {
                    return null;
                }
                $bpKeys++;
            }
        }
        if ($bpKeys === count($raw)) {
            return $raw;
        }
        if ($bpKeys === 0) {
            return ['breakpoint_base' => $raw];
        }
        return null;
    }

    private function extractOxygenUnitStyle(mixed $unitVal): ?string
    {
        if ($unitVal === null || $unitVal === '') {
            return '';
        }
        if (is_string($unitVal)) {
            return trim($unitVal);
        }
        if (is_array($unitVal) && isset($unitVal['style']) && (is_string($unitVal['style']) || is_numeric($unitVal['style']))) {
            return trim((string) $unitVal['style']);
        }
        return null;
    }

    /**
     * Parse Oxygen's `custom_css.custom_css` string when it contains only a single
     * `:selector { decls }` rule or bare declarations. Returns null on any other rule.
     *
     * @return list<array{prop: string, value: string, important: bool}>|null
     */
    private function parseOxygenCustomCssBlock(string $rawCss): ?array
    {
        $trimmed = trim($rawCss);
        if ($trimmed === '') {
            return [];
        }
        if (preg_match('/^:selector\s*\{([\s\S]*)\}$/', $trimmed, $m) === 1) {
            $inner = $m[1];
            if (str_contains($inner, '{') || str_contains($inner, '}')) {
                return null;
            }
            return $this->parseDeclarations($inner);
        }
        if (!str_contains($trimmed, '{') && !str_contains($trimmed, '}')) {
            return $this->parseDeclarations($trimmed);
        }
        return null;
    }

    /**
     * @return list<array{prop: string, value: string, important: bool}>
     */
    private function parseDeclarations(string $rawBody): array
    {
        $decls = [];
        $tokenizer = new CssTokenizer($rawBody);
        $currentTokens = [];

        while (($tok = $tokenizer->next()) !== null) {
            if ($tok['type'] === CssTokenizer::T_SEMI) {
                $parsed = $this->parseSingleDeclarationTokens($currentTokens);
                if ($parsed !== null) {
                    $decls[] = $parsed;
                }
                $currentTokens = [];
                continue;
            }
            $currentTokens[] = $tok;
        }
        if ($currentTokens !== []) {
            $parsed = $this->parseSingleDeclarationTokens($currentTokens);
            if ($parsed !== null) {
                $decls[] = $parsed;
            }
        }
        return $decls;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     * @return array{prop: string, value: string, important: bool}|null
     */
    private function parseSingleDeclarationTokens(array $tokens): ?array
    {
        $colonIdx = -1;
        $paren = 0;
        for ($i = 0, $n = count($tokens); $i < $n; $i++) {
            $t = $tokens[$i]['type'];
            if ($t === CssTokenizer::T_LPAREN || $t === CssTokenizer::T_FUNCTION) {
                $paren++;
            } elseif ($t === CssTokenizer::T_RPAREN && $paren > 0) {
                $paren--;
            } elseif ($t === CssTokenizer::T_COLON && $paren === 0) {
                $colonIdx = $i;
                break;
            }
        }
        if ($colonIdx < 1) {
            return null;
        }
        $prop = trim($this->joinTokensRaw(array_slice($tokens, 0, $colonIdx)));
        $valRaw = trim($this->joinTokensRaw(array_slice($tokens, $colonIdx + 1)));
        if ($prop === '' || $valRaw === '') {
            return null;
        }

        $important = false;
        if (preg_match('/!\s*important\s*$/i', $valRaw) === 1) {
            $important = true;
            $valRaw = trim((string) preg_replace('/!\s*important\s*$/i', '', $valRaw));
        }
        if ($valRaw === '') {
            return null;
        }

        return [
            'prop' => $prop,
            'value' => $valRaw,
            'important' => $important,
        ];
    }

    /**
     * Expand safe, unambiguous shorthands into longhands so shorthand & longhand
     * inputs produce identical canonical forms.
     *
     * @return array<string, string>|null
     */
    private function expandCanonicalizableShorthand(string $prop, string $val): ?array
    {
        if (str_contains($val, 'var(')) {
            return null;
        }

        if ($prop === 'padding' || $prop === 'margin' || $prop === 'inset') {
            $parts = $this->splitTopLevelSpaces($val);
            $cnt = count($parts);
            if ($cnt < 1 || $cnt > 4) {
                return null;
            }
            [$t, $r, $b, $l] = match ($cnt) {
                1 => [$parts[0], $parts[0], $parts[0], $parts[0]],
                2 => [$parts[0], $parts[1], $parts[0], $parts[1]],
                3 => [$parts[0], $parts[1], $parts[2], $parts[1]],
                default => [$parts[0], $parts[1], $parts[2], $parts[3]],
            };
            if ($prop === 'inset') {
                return ['top' => $t, 'right' => $r, 'bottom' => $b, 'left' => $l];
            }
            return [
                $prop . '-top' => $t,
                $prop . '-right' => $r,
                $prop . '-bottom' => $b,
                $prop . '-left' => $l,
            ];
        }

        if ($prop === 'border-radius' && !str_contains($val, '/')) {
            $parts = $this->splitTopLevelSpaces($val);
            $cnt = count($parts);
            if ($cnt < 1 || $cnt > 4) {
                return null;
            }
            [$tl, $tr, $br, $bl] = match ($cnt) {
                1 => [$parts[0], $parts[0], $parts[0], $parts[0]],
                2 => [$parts[0], $parts[1], $parts[0], $parts[1]],
                3 => [$parts[0], $parts[1], $parts[2], $parts[1]],
                default => [$parts[0], $parts[1], $parts[2], $parts[3]],
            };
            return [
                'border-top-left-radius' => $tl,
                'border-top-right-radius' => $tr,
                'border-bottom-right-radius' => $br,
                'border-bottom-left-radius' => $bl,
            ];
        }

        if ($prop === 'gap') {
            $parts = $this->splitTopLevelSpaces($val);
            if (count($parts) === 1) {
                return ['row-gap' => $parts[0], 'column-gap' => $parts[0]];
            }
            if (count($parts) === 2) {
                return ['row-gap' => $parts[0], 'column-gap' => $parts[1]];
            }
            return null;
        }

        if ($prop === 'overflow') {
            $parts = $this->splitTopLevelSpaces($val);
            if (count($parts) === 1) {
                return ['overflow-x' => $parts[0], 'overflow-y' => $parts[0]];
            }
            if (count($parts) === 2) {
                return ['overflow-x' => $parts[0], 'overflow-y' => $parts[1]];
            }
            return null;
        }

        $bm = [];
        if ($prop === 'border' || preg_match('/^border-(top|right|bottom|left)$/', $prop, $bm) === 1) {
            $parsedBorder = $this->parseSimpleBorderShorthand($val);
            if ($parsedBorder === null) {
                return null;
            }
            $sides = $prop === 'border' ? self::SIDES : [$bm[1]];
            $out = [];
            foreach ($sides as $side) {
                $out['border-' . $side . '-width'] = $parsedBorder['width'];
                $out['border-' . $side . '-style'] = $parsedBorder['style'];
                $out['border-' . $side . '-color'] = $parsedBorder['color'];
            }
            return $out;
        }

        return null;
    }

    /**
     * @return array{width: string, style: string, color: string}|null
     */
    private function parseSimpleBorderShorthand(string $val): ?array
    {
        $parts = $this->splitTopLevelSpaces($val);
        if ($parts === [] || count($parts) > 3) {
            return null;
        }
        $styles = ['none', 'hidden', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset'];
        $width = null;
        $style = null;
        $color = null;

        foreach ($parts as $tok) {
            $low = strtolower($tok);
            if ($style === null && in_array($low, $styles, true)) {
                $style = $low;
            } elseif ($width === null && (preg_match('/^(?:0|[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|pt|cm|mm|in|vw|vh))$/i', $tok) === 1 || in_array($low, ['thin', 'medium', 'thick'], true))) {
                $width = $tok;
            } elseif ($color === null) {
                $color = $tok;
            } else {
                return null;
            }
        }

        if ($width === null && $style === null) {
            return null;
        }
        return [
            'width' => $width ?? 'medium',
            'style' => $style ?? 'none',
            'color' => $color ?? 'currentcolor',
        ];
    }

    /**
     * @param array<string, array{value: string, important: bool}> $resolved
     */
    private function applyWinner(array &$resolved, string $prop, string $val, bool $important): void
    {
        if (isset($resolved[$prop]) && $resolved[$prop]['important'] && !$important) {
            return;
        }
        $resolved[$prop] = ['value' => $val, 'important' => $important];
    }

    /**
     * @param array<string, array{value: string, important: bool}> $resolved
     */
    private function foldFourSides(array &$resolved, string $prefix, string $suffix, string $shorthand): void
    {
        if (isset($resolved[$shorthand])) {
            return;
        }
        $t = $prefix . 'top' . $suffix;
        $r = $prefix . 'right' . $suffix;
        $b = $prefix . 'bottom' . $suffix;
        $l = $prefix . 'left' . $suffix;
        if (!isset($resolved[$t], $resolved[$r], $resolved[$b], $resolved[$l])) {
            return;
        }
        $imp = $resolved[$t]['important'];
        if ($resolved[$r]['important'] !== $imp || $resolved[$b]['important'] !== $imp || $resolved[$l]['important'] !== $imp) {
            return;
        }
        $vt = $resolved[$t]['value'];
        $vr = $resolved[$r]['value'];
        $vb = $resolved[$b]['value'];
        $vl = $resolved[$l]['value'];
        $val = $this->formatFourSides($vt, $vr, $vb, $vl);
        unset($resolved[$t], $resolved[$r], $resolved[$b], $resolved[$l]);
        $resolved[$shorthand] = ['value' => $val, 'important' => $imp];
    }

    /**
     * @param array<string, array{value: string, important: bool}> $resolved
     */
    private function foldBorderRadius(array &$resolved): void
    {
        if (isset($resolved['border-radius'])) {
            return;
        }
        $tl = 'border-top-left-radius';
        $tr = 'border-top-right-radius';
        $br = 'border-bottom-right-radius';
        $bl = 'border-bottom-left-radius';
        if (!isset($resolved[$tl], $resolved[$tr], $resolved[$br], $resolved[$bl])) {
            return;
        }
        $imp = $resolved[$tl]['important'];
        if ($resolved[$tr]['important'] !== $imp || $resolved[$br]['important'] !== $imp || $resolved[$bl]['important'] !== $imp) {
            return;
        }
        $vals = [$resolved[$tl]['value'], $resolved[$tr]['value'], $resolved[$br]['value'], $resolved[$bl]['value']];
        foreach ($vals as $v) {
            if (str_contains($v, '/') || preg_match('/\s/', $v) === 1) {
                return;
            }
        }
        $val = $this->formatFourSides($vals[0], $vals[1], $vals[2], $vals[3]);
        unset($resolved[$tl], $resolved[$tr], $resolved[$br], $resolved[$bl]);
        $resolved['border-radius'] = ['value' => $val, 'important' => $imp];
    }

    /**
     * @param array<string, array{value: string, important: bool}> $resolved
     */
    private function foldInset(array &$resolved): void
    {
        if (isset($resolved['inset'], $resolved['inset-block'], $resolved['inset-inline'])) {
            return;
        }
        if (!isset($resolved['top'], $resolved['right'], $resolved['bottom'], $resolved['left'])) {
            return;
        }
        $imp = $resolved['top']['important'];
        if ($resolved['right']['important'] !== $imp || $resolved['bottom']['important'] !== $imp || $resolved['left']['important'] !== $imp) {
            return;
        }
        $val = $this->formatFourSides(
            $resolved['top']['value'],
            $resolved['right']['value'],
            $resolved['bottom']['value'],
            $resolved['left']['value']
        );
        unset($resolved['top'], $resolved['right'], $resolved['bottom'], $resolved['left']);
        $resolved['inset'] = ['value' => $val, 'important' => $imp];
    }

    /**
     * @param array<string, array{value: string, important: bool}> $resolved
     */
    private function foldBorders(array &$resolved): void
    {
        if (isset($resolved['border']) || isset($resolved['border-width']) || isset($resolved['border-style']) || isset($resolved['border-color'])) {
            return;
        }
        foreach (array_keys($resolved) as $k) {
            if (str_starts_with($k, 'border-image')) {
                return;
            }
        }
        /** @var array<string, array{val: string, important: bool}> $sideEntries */
        $sideEntries = [];
        foreach (self::SIDES as $s) {
            $wp = 'border-' . $s . '-width';
            $sp = 'border-' . $s . '-style';
            $cp = 'border-' . $s . '-color';
            if (!isset($resolved[$wp], $resolved[$sp], $resolved[$cp])) {
                continue;
            }
            $imp = $resolved[$wp]['important'];
            if ($resolved[$sp]['important'] !== $imp || $resolved[$cp]['important'] !== $imp) {
                continue;
            }
            $cVal = strtolower($resolved[$cp]['value']) === 'currentcolor' ? '' : (' ' . $resolved[$cp]['value']);
            $sideEntries[$s] = [
                'val' => $resolved[$wp]['value'] . ' ' . $resolved[$sp]['value'] . $cVal,
                'important' => $imp,
            ];
        }
        if (
            count($sideEntries) === 4
            && $sideEntries['right']['val'] === $sideEntries['top']['val']
            && $sideEntries['bottom']['val'] === $sideEntries['top']['val']
            && $sideEntries['left']['val'] === $sideEntries['top']['val']
            && $sideEntries['right']['important'] === $sideEntries['top']['important']
            && $sideEntries['bottom']['important'] === $sideEntries['top']['important']
            && $sideEntries['left']['important'] === $sideEntries['top']['important']
        ) {
            foreach (self::SIDES as $s) {
                unset($resolved['border-' . $s . '-width'], $resolved['border-' . $s . '-style'], $resolved['border-' . $s . '-color']);
            }
            $resolved['border'] = ['value' => $sideEntries['top']['val'], 'important' => $sideEntries['top']['important']];
            return;
        }
        foreach ($sideEntries as $s => $se) {
            unset($resolved['border-' . $s . '-width'], $resolved['border-' . $s . '-style'], $resolved['border-' . $s . '-color']);
            $resolved['border-' . $s] = ['value' => $se['val'], 'important' => $se['important']];
        }
    }

    /**
     * @param array<string, array{value: string, important: bool}> $resolved
     */
    private function foldPair(array &$resolved, string $propA, string $propB, string $shorthand): void
    {
        if (isset($resolved[$shorthand]) || !isset($resolved[$propA], $resolved[$propB])) {
            return;
        }
        if ($resolved[$propA]['important'] !== $resolved[$propB]['important']) {
            return;
        }
        $va = $resolved[$propA]['value'];
        $vb = $resolved[$propB]['value'];
        $val = $va === $vb ? $va : ($va . ' ' . $vb);
        $imp = $resolved[$propA]['important'];
        unset($resolved[$propA], $resolved[$propB]);
        $resolved[$shorthand] = ['value' => $val, 'important' => $imp];
    }

    private function formatFourSides(string $t, string $r, string $b, string $l): string
    {
        if ($t === $r && $r === $b && $b === $l) {
            return $t;
        }
        if ($t === $b && $r === $l) {
            return $t . ' ' . $r;
        }
        if ($r === $l) {
            return $t . ' ' . $r . ' ' . $b;
        }
        return $t . ' ' . $r . ' ' . $b . ' ' . $l;
    }

    /**
     * @return list<string>
     */
    private function splitTopLevelSpaces(string $val): array
    {
        $parts = [];
        $len = strlen($val);
        $depth = 0;
        $cur = '';
        for ($i = 0; $i < $len; $i++) {
            $ch = $val[$i];
            if ($ch === '"' || $ch === "'") {
                $q = $ch;
                $cur .= $ch;
                $i++;
                while ($i < $len && $val[$i] !== $q) {
                    if ($val[$i] === '\\' && $i + 1 < $len) {
                        $cur .= $val[$i] . $val[$i + 1];
                        $i += 2;
                        continue;
                    }
                    $cur .= $val[$i];
                    $i++;
                }
                if ($i < $len) {
                    $cur .= $val[$i];
                }
                continue;
            }
            if ($ch === '(') {
                $depth++;
                $cur .= $ch;
            } elseif ($ch === ')' && $depth > 0) {
                $depth--;
                $cur .= $ch;
            } elseif ($depth === 0 && ctype_space($ch)) {
                if ($cur !== '') {
                    $parts[] = $cur;
                    $cur = '';
                }
            } else {
                $cur .= $ch;
            }
        }
        if ($cur !== '') {
            $parts[] = $cur;
        }
        return $parts;
    }

    private function formatCanonicalColor(float $r, float $g, float $b, string $alpha): string
    {
        $cr = max(0, min(255, (int) round($r)));
        $cg = max(0, min(255, (int) round($g)));
        $cb = max(0, min(255, (int) round($b)));
        if ($alpha === '1') {
            $hr = str_pad(dechex($cr), 2, '0', STR_PAD_LEFT);
            $hg = str_pad(dechex($cg), 2, '0', STR_PAD_LEFT);
            $hb = str_pad(dechex($cb), 2, '0', STR_PAD_LEFT);
            if ($hr[0] === $hr[1] && $hg[0] === $hg[1] && $hb[0] === $hb[1]) {
                return '#' . $hr[0] . $hg[0] . $hb[0];
            }
            return '#' . $hr . $hg . $hb;
        }
        if ($alpha === '0' && $cr === 0 && $cg === 0 && $cb === 0) {
            return 'transparent';
        }
        return 'rgba(' . $cr . ',' . $cg . ',' . $cb . ',' . $alpha . ')';
    }

    private function canonicalizeHex(string $hex): string
    {
        $raw = strtolower(substr($hex, 1));
        $len = strlen($raw);
        if ($len === 3) {
            return '#' . $raw;
        }
        if ($len === 6) {
            if ($raw[0] === $raw[1] && $raw[2] === $raw[3] && $raw[4] === $raw[5]) {
                return '#' . $raw[0] . $raw[2] . $raw[4];
            }
            return '#' . $raw;
        }
        if ($len === 4) {
            $r = hexdec($raw[0] . $raw[0]);
            $g = hexdec($raw[1] . $raw[1]);
            $b = hexdec($raw[2] . $raw[2]);
            $a = $this->normalizeAlpha((string) (hexdec($raw[3] . $raw[3]) / 255.0));
            return $a !== null ? $this->formatCanonicalColor((float) $r, (float) $g, (float) $b, $a) : strtolower($hex);
        }
        if ($len === 8) {
            $r = hexdec(substr($raw, 0, 2));
            $g = hexdec(substr($raw, 2, 2));
            $b = hexdec(substr($raw, 4, 2));
            $a = $this->normalizeAlpha((string) (hexdec(substr($raw, 6, 2)) / 255.0));
            return $a !== null ? $this->formatCanonicalColor((float) $r, (float) $g, (float) $b, $a) : strtolower($hex);
        }
        return strtolower($hex);
    }

    private function normalizeAlpha(string $rawAlpha): ?string
    {
        $s = trim($rawAlpha);
        if ($s === '') {
            return null;
        }
        if (str_ends_with($s, '%')) {
            $pct = substr($s, 0, -1);
            if (!is_numeric($pct)) {
                return null;
            }
            $num = ((float) $pct) / 100.0;
        } elseif (is_numeric($s)) {
            $num = (float) $s;
        } else {
            return null;
        }
        $num = max(0.0, min(1.0, $num));
        if ($num <= 0.0) {
            return '0';
        }
        if ($num >= 1.0) {
            return '1';
        }
        $formatted = rtrim(rtrim(number_format($num, 4, '.', ''), '0'), '.');
        if (str_starts_with($formatted, '0.')) {
            $formatted = substr($formatted, 1);
        }
        return $formatted === '' ? '0' : $formatted;
    }

    /**
     * @return array{0: float, 1: float, 2: float}
     */
    private function hslToRgb(float $hDeg, float $sPct, float $lPct): array
    {
        $h = fmod(fmod($hDeg, 360.0) + 360.0, 360.0) / 360.0;
        $s = max(0.0, min(100.0, $sPct)) / 100.0;
        $l = max(0.0, min(100.0, $lPct)) / 100.0;
        if ($s === 0.0) {
            $v = round($l * 255.0);
            return [$v, $v, $v];
        }
        $q = $l < 0.5 ? $l * (1.0 + $s) : $l + $s - $l * $s;
        $p = 2.0 * $l - $q;
        $hue2rgb = static function (float $t) use ($p, $q): float {
            if ($t < 0.0) {
                $t += 1.0;
            }
            if ($t > 1.0) {
                $t -= 1.0;
            }
            if ($t < 1.0 / 6.0) {
                return $p + ($q - $p) * 6.0 * $t;
            }
            if ($t < 0.5) {
                return $q;
            }
            if ($t < 2.0 / 3.0) {
                return $p + ($q - $p) * (2.0 / 3.0 - $t) * 6.0;
            }
            return $p;
        };
        return [
            round($hue2rgb($h + 1.0 / 3.0) * 255.0),
            round($hue2rgb($h) * 255.0),
            round($hue2rgb($h - 1.0 / 3.0) * 255.0),
        ];
    }

    private function canonicalizeTimeToken(string $match, string $numStr, string $unit): string
    {
        if (!is_numeric($numStr)) {
            return $match;
        }
        $n = (float) $numStr;
        if ($n === 0.0) {
            return '0s';
        }
        $low = strtolower($unit);
        $ms = $low === 'ms' ? $n : ($n * 1000.0);
        $sec = $low === 's' ? $n : ($n / 1000.0);
        $fmt = static function (float $x): string {
            $s = rtrim(rtrim(number_format($x, 6, '.', ''), '0'), '.');
            if (str_starts_with($s, '0.')) {
                return substr($s, 1);
            }
            return $s === '' ? '0' : $s;
        };
        $asMs = $fmt($ms) . 'ms';
        $asSec = $fmt($sec) . 's';
        return strlen($asSec) <= strlen($asMs) ? $asSec : $asMs;
    }

    /**
     * @param callable(string): string $fn
     */
    private function replaceOutsideStringsAndUrls(string $str, callable $fn): string
    {
        $len = strlen($str);
        $out = '';
        $segStart = 0;
        $i = 0;
        while ($i < $len) {
            $ch = $str[$i];
            if ($ch === '"' || $ch === "'") {
                if ($i > $segStart) {
                    $out .= $fn(substr($str, $segStart, $i - $segStart));
                }
                $q = $ch;
                $start = $i++;
                while ($i < $len && $str[$i] !== $q) {
                    if ($str[$i] === '\\' && $i + 1 < $len) {
                        $i += 2;
                        continue;
                    }
                    $i++;
                }
                if ($i < $len) {
                    $i++;
                }
                $out .= substr($str, $start, $i - $start);
                $segStart = $i;
                continue;
            }
            if (
                ($ch === 'u' || $ch === 'U')
                && $i + 3 < $len
                && strtolower(substr($str, $i, 4)) === 'url('
                && ($i === 0 || preg_match('/[a-zA-Z0-9_-]/', $str[$i - 1]) !== 1)
            ) {
                if ($i > $segStart) {
                    $out .= $fn(substr($str, $segStart, $i - $segStart));
                }
                $start = $i;
                $i += 4;
                $depth = 1;
                while ($i < $len && $depth > 0) {
                    $c = $str[$i];
                    if ($c === '"' || $c === "'") {
                        $q = $c;
                        $i++;
                        while ($i < $len && $str[$i] !== $q) {
                            if ($str[$i] === '\\' && $i + 1 < $len) {
                                $i += 2;
                                continue;
                            }
                            $i++;
                        }
                    } elseif ($c === '(') {
                        $depth++;
                    } elseif ($c === ')') {
                        $depth--;
                    }
                    $i++;
                }
                $out .= substr($str, $start, $i - $start);
                $segStart = $i;
                continue;
            }
            $i++;
        }
        if ($segStart < $len) {
            $out .= $fn(substr($str, $segStart));
        }
        return $out;
    }

    private function anonymizeSelector(string $rawSel, string $rootClass): string
    {
        $pattern = '/\.' . preg_quote($rootClass, '/') . '(?![a-zA-Z0-9_-])/';
        $replaced = (string) preg_replace($pattern, '.X', $rawSel);
        return $this->canonicalizeSelectorSuffix($replaced);
    }

    private function canonicalizeSelectorSuffix(string $sel): string
    {
        $s = trim((string) preg_replace('/\s+/', ' ', $sel));
        $s = (string) preg_replace('/\s*([>+~])\s*/', '$1', $s);
        return $s;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $selTokens
     */
    private function extractLeadingClassName(array $selTokens): ?string
    {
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
                return $selTokens[$i + 1]['value'];
            }
            return null;
        }
        return null;
    }

    /**
     * @return array{0: list<array{type: string, raw: string, value: string}>, 1: string}
     */
    private function readTokensUntilBlockOrSemi(CssTokenizer $tokenizer): array
    {
        $tokens = [];
        $paren = 0;
        $bracket = 0;
        while (($tok = $tokenizer->peek()) !== null) {
            $type = $tok['type'];
            if ($paren === 0 && $bracket === 0 && ($type === CssTokenizer::T_LBRACE || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_RBRACE)) {
                return [$tokens, $type];
            }
            $tokenizer->next();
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

    private function readBlockBodyRaw(CssTokenizer $tokenizer): string
    {
        $depth = 1;
        $raw = '';
        while (($tok = $tokenizer->next()) !== null) {
            if ($tok['type'] === CssTokenizer::T_LBRACE) {
                $depth++;
            } elseif ($tok['type'] === CssTokenizer::T_RBRACE) {
                $depth--;
                if ($depth === 0) {
                    break;
                }
            }
            $raw .= $tok['raw'];
        }
        return $raw;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function joinTokensRaw(array $tokens): string
    {
        $out = '';
        foreach ($tokens as $tok) {
            $out .= $tok['raw'];
        }
        return $out;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     */
    private function joinTokensCompact(array $tokens): string
    {
        $out = '';
        $prevWs = false;
        foreach ($tokens as $tok) {
            if ($tok['type'] === CssTokenizer::T_WS) {
                if (!$prevWs && $out !== '') {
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
}
