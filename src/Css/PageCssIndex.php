<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Css;

/**
 * Managed-selector index and pure per-post selector resolver (never built on front-end views).
 *
 * @phpstan-type PageIndex array{v: int, rev: string, managed: list<string>, classes: array<string, string>, custom: array<string, string>, keyframes: array<string, string>}
 */
final class PageCssIndex
{
    public const SCHEMA_VERSION = 1;
    public const INDEX_OPTION_KEY = 'ohc_page_css_index';
    public const REV_OPTION_KEY = 'ohc_page_css_rev';
    /** Stored rev meaning "built, nothing managed": tells an upgraded site apart from one never indexed. */
    public const REV_NONE = 'none';
    public const SELECTOR_REGISTRY_OPTION_KEY = 'ohc_selector_registry';
    public const OXYGEN_SELECTORS_OPTION_KEY = 'oxygen_oxy_selectors_json_string';

    /**
     * Build the managed-selector index from Oxygen's store and `ohc_selector_registry`.
     * Only selectors an import created (registry entry with `createdByPostId`) are managed; a
     * pre-existing selector an import overwrote stays unmanaged and ships on every view.
     * A custom selector is managed only when every comma-separated part names a managed class
     * and it has no `:not(`; anything else could match without the class, so it always ships.
     *
     * @param list<mixed>          $storeSelectors
     * @param array<string, mixed> $registry
     * @return PageIndex
     */
    public static function build(array $storeSelectors, array $registry): array
    {
        $classes = $candidateCustom = $keyframes = $custom = [];
        foreach ($storeSelectors as $sel) {
            if (!is_array($sel)) {
                continue;
            }
            $id = is_string($sel['id'] ?? null) ? $sel['id'] : '';
            $name = is_string($sel['name'] ?? null) ? $sel['name'] : '';
            $type = is_string($sel['type'] ?? null) ? $sel['type'] : '';
            $owner = is_array($registry[$name] ?? null) ? ($registry[$name]['createdByPostId'] ?? 0) : 0;
            if ($id === '' || $name === '' || !is_numeric($owner) || (int) $owner <= 0) {
                continue;
            }
            if ($type === 'class') {
                $classes[$name] = $id;
            } elseif ($type === 'custom') {
                $kf = self::extractKeyframeName($name);
                $kf !== null ? $keyframes[$kf] = $id : $candidateCustom[$id] = $name;
            }
        }
        foreach ($candidateCustom as $id => $text) {
            $attributable = stripos($text, ':not(') === false;
            foreach ($attributable ? explode(',', $text) : [] as $part) {
                if (array_intersect_key(array_flip(self::extractDotClassTokens($part)), $classes) === []) {
                    $attributable = false;
                    break;
                }
            }
            if ($attributable) {
                $custom[$id] = $text;
            }
        }
        $managed = array_values(array_unique([...array_values($classes), ...array_map('strval', array_keys($custom)), ...array_values($keyframes)]));
        sort($managed, SORT_STRING);
        ksort($classes, SORT_STRING);
        ksort($custom, SORT_STRING);
        ksort($keyframes, SORT_STRING);

        $index = ['v' => self::SCHEMA_VERSION, 'rev' => '', 'managed' => $managed, 'classes' => $classes, 'custom' => $custom, 'keyframes' => $keyframes];
        if ($managed !== []) {
            $index['rev'] = substr(md5((string) json_encode($index, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)), 0, 12);
        }
        return $index;
    }

    /**
     * Resolve managed selector IDs needed by one post from the index and `oxy-selectors.json`.
     *
     * @param array<string, mixed>|null  $tree
     * @param array<string, mixed>|null  $journal
     * @param PageIndex                  $index
     * @param list<array<string, mixed>> $cacheStore
     * @return array<string, true>
     */
    public static function resolvePostNeededIds(?array $tree, ?array $journal, array $index, array $cacheStore = []): array
    {
        $managedSet = array_fill_keys($index['managed'], true);
        ['classes' => $classes, 'custom' => $custom, 'keyframes' => $keyframes] = $index;
        $classNameById = array_flip($classes);
        /** @var array<string, true> $neededIds */
        $neededIds = [];
        /** @var array<string, true> $refClasses */
        $refClasses = [];
        $postCssCode = '';

        $addClass = static function (string $name) use ($classes, &$neededIds, &$refClasses): void {
            if (isset($classes[$name])) {
                $neededIds[$classes[$name]] = $refClasses[$name] = true;
            }
        };
        $markId = static function (string $id) use ($classes, $classNameById, $custom, &$neededIds, &$refClasses): void {
            $neededIds[$id] = true;
            if (isset($classNameById[$id])) {
                $refClasses[$classNameById[$id]] = true;
            } elseif (isset($custom[$id])) {
                foreach (self::extractDotClassTokens($custom[$id]) as $tok) {
                    if (isset($classes[$tok])) {
                        $refClasses[$tok] = true;
                    }
                }
            }
        };

        if (is_array($tree['root'] ?? null)) {
            self::collectTreeRefs($tree['root'], $managedSet, $markId, $addClass, $postCssCode);
        }

        foreach (['createdSelectors', 'usedSelectors', 'overwrittenSelectors'] as $field) {
            foreach (is_array($journal[$field] ?? null) ? $journal[$field] : [] as $entry) {
                $id = is_array($entry) && is_string($entry['id'] ?? null) ? $entry['id'] : '';
                $name = is_array($entry) && is_string($entry['name'] ?? null) ? $entry['name'] : '';
                if ($id !== '' && isset($managedSet[$id])) {
                    $markId($id);
                } elseif ($name !== '' && isset($classes[$name])) {
                    $addClass($name);
                } elseif ($name !== '' && ($kf = self::extractKeyframeName($name)) !== null && isset($keyframes[$kf])) {
                    $neededIds[$keyframes[$kf]] = true;
                }
            }
        }

        for ($pass = 0; $pass < 3 && $custom !== [] && $refClasses !== []; $pass++) {
            $added = false;
            foreach ($custom as $customId => $text) {
                if (isset($neededIds[$customId])) {
                    continue;
                }
                $tokens = self::extractDotClassTokens($text);
                if (array_intersect_key(array_flip($tokens), $refClasses) === []) {
                    continue;
                }
                $neededIds[$customId] = $added = true;
                foreach ($tokens as $tok) {
                    if (isset($classes[$tok])) {
                        $refClasses[$tok] = true;
                    }
                }
            }
            if (!$added) {
                break;
            }
        }

        if ($keyframes !== []) {
            $cssParts = $postCssCode !== '' ? [$postCssCode] : [];
            foreach ($cacheStore as $entry) {
                $id = is_string($entry['id'] ?? null) ? $entry['id'] : '';
                if ($id !== '' && (isset($neededIds[$id]) || !isset($managedSet[$id])) && is_string($entry['css'] ?? null) && $entry['css'] !== '') {
                    $cssParts[] = $entry['css'];
                }
            }
            $animValues = self::extractAnimationValues(implode("\n", $cssParts));
            foreach ($animValues !== '' ? $keyframes : [] as $kfName => $kfId) {
                if (!isset($neededIds[$kfId]) && preg_match('/(?<![A-Za-z0-9_-])' . preg_quote($kfName, '/') . '(?![A-Za-z0-9_-])/', $animValues) === 1) {
                    $neededIds[$kfId] = true;
                }
            }
        }
        return $neededIds;
    }

    /**
     * Exact-order subsequence of `oxy-selectors.json`: all unmanaged + needed managed selectors.
     *
     * @param list<array<string, mixed>> $cacheStore
     * @param array<string, true>        $managedSet
     * @param array<string, true>        $neededManagedIds
     */
    public static function buildScopedCss(array $cacheStore, array $managedSet, array $neededManagedIds): string
    {
        $chunks = [];
        foreach ($cacheStore as $entry) {
            $id = is_string($entry['id'] ?? null) ? $entry['id'] : '';
            $css = is_string($entry['css'] ?? null) ? $entry['css'] : '';
            if ($id !== '' && $css !== '' && (!isset($managedSet[$id]) || isset($neededManagedIds[$id]))) {
                $chunks[] = $css;
            }
        }
        return implode('', $chunks);
    }

    /** @return list<string> */
    public static function extractDotClassTokens(string $text): array
    {
        return (str_contains($text, '.') && preg_match_all('/\.([A-Za-z_-][A-Za-z0-9_-]*)/', $text, $m) !== false && $m[1] !== [])
            ? array_values(array_unique($m[1]))
            : [];
    }

    public static function extractAnimationValues(string $css): string
    {
        return ($css !== '' && stripos($css, 'animation') !== false && preg_match_all('/(?:^|[;{\s])(?:-[a-z]+-)?animation(?:-name)?\s*:\s*([^;}]+)/i', $css, $m) !== false)
            ? implode("\n", $m[1])
            : '';
    }

    /** @return array<mixed>|null */
    public static function decodeJsonArray(mixed $raw): ?array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (!is_string($raw) || trim($raw) === '') {
            return null;
        }
        $decoded = json_decode($raw, true);
        return is_array($decoded) ? $decoded : (is_array($u = json_decode(stripslashes($raw), true)) ? $u : null);
    }

    /**
     * @param list<mixed>               $storeSelectors
     * @param array<string, mixed>|null $registry
     * @return PageIndex|null
     */
    public static function rebuildFromSelectors(array $storeSelectors, ?array $registry = null): ?array
    {
        $reg = $registry ?? (function_exists('get_option') ? (self::decodeJsonArray(get_option(self::SELECTOR_REGISTRY_OPTION_KEY, null)) ?? []) : []);
        $index = self::build($storeSelectors, $reg);
        if ($index['managed'] === []) {
            self::markNothingManaged();
            return $index;
        }
        $encoded = function_exists('wp_json_encode') ? wp_json_encode($index, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : json_encode($index, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (!is_string($encoded) || $encoded === '') {
            self::markNothingManaged();
            return null;
        }
        if (function_exists('update_option')) {
            update_option(self::INDEX_OPTION_KEY, $encoded, false);
            update_option(self::REV_OPTION_KEY, $index['rev'], true);
            if (function_exists('wp_set_option_autoload')) {
                wp_set_option_autoload(self::INDEX_OPTION_KEY, false);
                wp_set_option_autoload(self::REV_OPTION_KEY, true);
            }
        }
        return $index;
    }

    public static function handleSelectorsOptionSaved(mixed $ignoredFirst, mixed $newValue): void
    {
        unset($ignoredFirst);
        self::rebuildFromOptionValue($newValue);
    }

    /** @return PageIndex|null */
    public static function rebuildFromOptionValue(mixed $rawSelectors): ?array
    {
        try {
            $decoded = self::decodeJsonArray($rawSelectors);
            if ($decoded === null) {
                self::markNothingManaged();
                return null;
            }
            return self::rebuildFromSelectors(array_values($decoded));
        } catch (\Throwable) {
            self::markNothingManaged();
            return null;
        }
    }

    /** @return PageIndex|null */
    public static function rebuildFromWordPress(): ?array
    {
        $raw = function_exists('get_option') ? get_option(self::OXYGEN_SELECTORS_OPTION_KEY, null) : null;
        if (self::decodeJsonArray($raw) === null && function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectors')) {
            $raw = \Breakdance\BreakdanceOxygen\Selectors\getOxySelectors();
        }
        return self::rebuildFromOptionValue($raw);
    }

    public static function readRevision(): ?string
    {
        $rev = self::storedRevision();
        return $rev !== null && $rev !== self::REV_NONE ? $rev : null;
    }

    /** Raw autoloaded rev: null when the index has never been built on this site. */
    public static function storedRevision(): ?string
    {
        $rev = function_exists('wp_load_alloptions')
            ? (wp_load_alloptions()[self::REV_OPTION_KEY] ?? null)
            : (function_exists('get_option') ? get_option(self::REV_OPTION_KEY, '') : null);
        return is_string($rev) && $rev !== '' ? $rev : null;
    }

    /** @return PageIndex|null */
    public static function readIndex(): ?array
    {
        $d = function_exists('get_option') ? self::decodeJsonArray(get_option(self::INDEX_OPTION_KEY, null)) : null;
        if ($d === null || ($d['v'] ?? 0) !== self::SCHEMA_VERSION || !is_string($d['rev'] ?? null) || $d['rev'] === '' || !is_array($d['managed'] ?? null) || !is_array($d['classes'] ?? null) || !is_array($d['custom'] ?? null) || !is_array($d['keyframes'] ?? null)) {
            return null;
        }
        /** @var PageIndex $d */
        return $d;
    }

    private static function markNothingManaged(): void
    {
        if (function_exists('delete_option') && function_exists('update_option')) {
            delete_option(self::INDEX_OPTION_KEY);
            update_option(self::REV_OPTION_KEY, self::REV_NONE, true);
        }
    }

    public static function deleteOptions(): void
    {
        if (function_exists('delete_option')) {
            delete_option(self::INDEX_OPTION_KEY);
            delete_option(self::REV_OPTION_KEY);
        }
    }

    private static function extractKeyframeName(string $name): ?string
    {
        return preg_match('/^@(?:-[a-z]+-)?keyframes\s+([A-Za-z0-9_-]+)\s*$/i', trim($name), $m) === 1 ? $m[1] : null;
    }

    /**
     * @param array<string, mixed>  $node
     * @param array<string, true>   $managedSet
     * @param callable(string):void $markId
     * @param callable(string):void $addClass
     */
    private static function collectTreeRefs(array $node, array $managedSet, callable $markId, callable $addClass, string &$postCssCode): void
    {
        $data = is_array($node['data'] ?? null) ? $node['data'] : [];
        $props = is_array($data['properties'] ?? null) ? $data['properties'] : [];
        foreach (is_array($props['meta']['classes'] ?? null) ? $props['meta']['classes'] : [] as $selId) {
            if (is_string($selId) && isset($managedSet[$selId])) {
                $markId($selId);
            }
        }
        foreach (is_array($props['settings']['advanced']['classes'] ?? null) ? $props['settings']['advanced']['classes'] : [] as $cls) {
            if (is_string($cls)) {
                $addClass($cls);
            }
        }
        foreach (is_array($props['settings']['advanced']['attributes'] ?? null) ? $props['settings']['advanced']['attributes'] : [] as $attr) {
            if (is_array($attr) && strtolower((string) ($attr['name'] ?? '')) === 'class' && is_string($attr['value'] ?? null)) {
                array_map($addClass, preg_split('/\s+/', trim($attr['value'])) ?: []);
            }
        }
        $content = is_array($props['content']['content'] ?? null) ? $props['content']['content'] : [];
        if (($data['type'] ?? '') === 'OxygenElements\\CssCode' && is_string($content['css_code'] ?? null) && $content['css_code'] !== '') {
            $postCssCode .= "\n" . $content['css_code'];
            array_map($addClass, self::extractDotClassTokens($content['css_code']));
        }
        foreach ([$content['text'] ?? null, $content['html_code'] ?? null, $content['icon']['svgCode'] ?? null] as $html) {
            if (is_string($html) && stripos($html, 'class') !== false && preg_match_all('/\bclass\s*=\s*(?:"([^"]*)"|\'([^\']*)\')/i', $html, $m) !== false) {
                foreach ($m[0] as $i => $_) {
                    array_map($addClass, preg_split('/\s+/', trim($m[1][$i] !== '' ? $m[1][$i] : $m[2][$i])) ?: []);
                }
            }
        }
        foreach (is_array($node['children'] ?? null) ? $node['children'] : [] as $child) {
            if (is_array($child)) {
                self::collectTreeRefs($child, $managedSet, $markId, $addClass, $postCssCode);
            }
        }
    }
}
