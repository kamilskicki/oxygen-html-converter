<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Css;

/**
 * Pure placement classifier and per-post selector resolver for CSS-B ("Local").
 *
 * Implements the four-worker placement contract:
 * - A plugin-managed selector used by exactly one post is `local`.
 * - A plugin-managed selector used by two or more posts is `shared`.
 * - Any selector not created/managed by this plugin is `unmanaged` and is
 *   always preserved globally in its exact cascade position.
 *
 * All methods are pure functions with no WordPress/filesystem side effects so
 * CSS-A (shared identity), CSS-C (lifecycle/GC), and CSS-D (budget gates) can
 * compose with them directly.
 */
final class LocalCssPlacement
{
    public const STATE_LOCAL = 'local';
    public const STATE_SHARED = 'shared';
    public const STATE_UNMANAGED = 'unmanaged';
    public const MANIFEST_OPTION_KEY = 'ohc_local_css_manifest';
    public const DEFAULT_PROMOTION_MIN_PAGES = 5;
    public const DEFAULT_PROMOTION_SHARE_RATIO = 0.25;

    /**
     * Compute the prevalence threshold (minimum distinct imported pages) required
     * before a plugin-managed selector is promoted from per-page local delivery into
     * the site-wide shared stylesheet (`ohc-site-selectors.css`).
     *
     * Default policy: `max(5, ceil(25% of imported pages))`, preventing site-wide
     * shared CSS from growing to hundreds of KB at N=500 when 2-page coincidental
     * matches are promoted eagerly.
     */
    public static function promotionThreshold(
        int $totalImportedPages,
        int $minPages = self::DEFAULT_PROMOTION_MIN_PAGES,
        float $shareRatio = self::DEFAULT_PROMOTION_SHARE_RATIO
    ): int {
        $minPages = max(2, $minPages);
        $ratio = max(0.0, min(1.0, $shareRatio));
        $pages = max(0, $totalImportedPages);
        $proportional = (int) ceil($pages * $ratio);

        return max($minPages, $proportional);
    }

    /**
     * Resolve the effective promotion threshold, allowing site/integrator overrides
     * via the `oxy_html_converter_shared_promotion_threshold` filter.
     */
    public static function resolvePromotionThreshold(
        int $totalImportedPages,
        int $minPages = self::DEFAULT_PROMOTION_MIN_PAGES,
        float $shareRatio = self::DEFAULT_PROMOTION_SHARE_RATIO
    ): int {
        $default = self::promotionThreshold($totalImportedPages, $minPages, $shareRatio);
        if (function_exists('apply_filters')) {
            $filtered = apply_filters(
                'oxy_html_converter_shared_promotion_threshold',
                $default,
                $totalImportedPages,
                $minPages,
                $shareRatio
            );
            if (is_numeric($filtered) && (int) $filtered >= 2) {
                return (int) $filtered;
            }
        }

        return $default;
    }

    /**
     * Pure predicate: whether a style signature referenced by `$refCount` distinct
     * imported pages out of `$totalImportedPages` should be promoted to `shared`.
     */
    public static function shouldPromoteToShared(
        int $refCount,
        int $totalImportedPages,
        int $minPages = self::DEFAULT_PROMOTION_MIN_PAGES,
        float $shareRatio = self::DEFAULT_PROMOTION_SHARE_RATIO
    ): bool {
        if ($refCount < 2) {
            return false;
        }

        return $refCount >= self::promotionThreshold($totalImportedPages, $minPages, $shareRatio);
    }

    /**
     * Classify every selector in Oxygen's store into `local` (1 post), `shared` (2+ posts),
     * or `unmanaged` (user/site-owned selector never created by this plugin).
     *
     * @param array<string, array{id: string, hash: string, cssHash: string, createdByPostId?: int}> $registry
     * @param array<int, array<string, mixed>>                                                       $journals           Completed per-post journals keyed by post ID.
     * @param list<array<string, mixed>>                                                             $storeSelectors     Live Oxygen selectors (`oxy_selectors_json_string`).
     * @param int|null                                                                               $promotionThreshold Optional explicit promotion threshold (null uses prevalence policy `max(5, 25% of imported pages)`).
     * @return array{
     *     states: array<string, string>,
     *     localOwners: array<string, int>,
     *     localPosts: array<string, list<int>>,
     *     sharedPosts: array<string, list<int>>,
     *     managedIds: array<string, true>,
     *     unmanagedIds: array<string, true>,
     *     postLocalIds: array<int, list<string>>,
     *     promotionThreshold: int,
     *     counts: array{local: int, shared: int, unmanaged: int}
     * }
     */
    public static function classifySelectorPlacement(
        array $registry,
        array $journals,
        array $storeSelectors,
        ?int $promotionThreshold = null
    ): array {
        $idByName = [];
        $nameById = [];
        $storeIds = [];
        foreach ($storeSelectors as $selector) {
            $id = is_string($selector['id'] ?? null) ? $selector['id'] : '';
            $name = is_string($selector['name'] ?? null) ? $selector['name'] : '';
            if ($id === '') {
                continue;
            }
            $storeIds[$id] = true;
            $nameById[$id] = $name;
            if ($name !== '' && !isset($idByName[$name])) {
                $idByName[$name] = $id;
            }
        }

        // Collect all plugin-managed selector IDs and the distinct post IDs referencing each.
        /** @var array<string, true> $managedIds */
        $managedIds = [];
        /** @var array<string, array<int, true>> $postsBySelectorId */
        $postsBySelectorId = [];

        foreach ($registry as $regName => $entry) {
            $selId = $entry['id'];
            if ($selId === '' || !isset($storeIds[$selId])) {
                $selId = $idByName[(string) $regName] ?? '';
            }
            if ($selId === '' || !isset($storeIds[$selId])) {
                continue;
            }
            $managedIds[$selId] = true;
            $createdBy = isset($entry['createdByPostId']) ? (int) $entry['createdByPostId'] : 0;
            if ($createdBy > 0) {
                $postsBySelectorId[$selId][$createdBy] = true;
            }
        }

        foreach ($journals as $rawPostId => $record) {
            $postId = (int) $rawPostId;
            if ($postId < 1) {
                continue;
            }

            foreach (['createdSelectors', 'usedSelectors', 'overwrittenSelectors'] as $field) {
                $entries = $record[$field] ?? null;
                if (!is_array($entries)) {
                    continue;
                }
                foreach ($entries as $entry) {
                    if (!is_array($entry)) {
                        continue;
                    }
                    $selId = is_string($entry['id'] ?? null) ? $entry['id'] : '';
                    $selName = is_string($entry['name'] ?? null) ? $entry['name'] : '';
                    if ($selId === '' || !isset($storeIds[$selId])) {
                        $selId = ($selName !== '' && isset($idByName[$selName])) ? $idByName[$selName] : '';
                    }
                    if ($selId === '' || !isset($storeIds[$selId])) {
                        continue;
                    }
                    if ($field === 'createdSelectors' || isset($managedIds[$selId])) {
                        $managedIds[$selId] = true;
                    }
                    // Even if registry evicted an old entry (>5000 cap), a usedSelector
                    // whose name matches a created entry or registry is still tracked.
                    if ($field === 'usedSelectors' && !isset($managedIds[$selId])) {
                        $managedIds[$selId] = true;
                    }
                    $postsBySelectorId[$selId][$postId] = true;
                }
            }
        }

        $states = [];
        $localOwners = [];
        $localPosts = [];
        $sharedPosts = [];
        $unmanagedIds = [];
        $postLocalIds = [];
        $counts = [
            'local' => 0,
            'shared' => 0,
            'unmanaged' => 0,
        ];

        $totalImportedPages = count($journals);
        $threshold = $promotionThreshold !== null
            ? max(2, $promotionThreshold)
            : self::resolvePromotionThreshold($totalImportedPages);

        foreach ($storeSelectors as $selector) {
            $id = is_string($selector['id'] ?? null) ? $selector['id'] : '';
            if ($id === '') {
                continue;
            }

            if (!isset($managedIds[$id])) {
                $states[$id] = self::STATE_UNMANAGED;
                $unmanagedIds[$id] = true;
                $counts['unmanaged']++;
                continue;
            }

            $postList = array_keys($postsBySelectorId[$id] ?? []);
            sort($postList, SORT_NUMERIC);
            $refCount = count($postList);

            if ($refCount >= 1 && $refCount < $threshold) {
                $states[$id] = self::STATE_LOCAL;
                $localPosts[$id] = $postList;
                if ($refCount === 1) {
                    $localOwners[$id] = $postList[0];
                }
                foreach ($postList as $ownerPostId) {
                    $postLocalIds[$ownerPostId][] = $id;
                }
                $counts['local']++;
            } else {
                // refCount >= promotionThreshold => shared. 0 recorded posts (e.g., journal
                // deleted while selector remains in store) fails safe as shared so nothing breaks.
                $states[$id] = self::STATE_SHARED;
                $sharedPosts[$id] = $postList;
                $counts['shared']++;
            }
        }

        return [
            'states' => $states,
            'localOwners' => $localOwners,
            'localPosts' => $localPosts,
            'sharedPosts' => $sharedPosts,
            'managedIds' => $managedIds,
            'unmanagedIds' => $unmanagedIds,
            'postLocalIds' => $postLocalIds,
            'promotionThreshold' => $threshold,
            'counts' => $counts,
        ];
    }

    /**
     * Pure state-transition helper (for CSS-C / integrator): promote a `local`
     * selector to `shared` across the given post IDs.
     *
     * @param array{
     *     states: array<string, string>,
     *     localOwners: array<string, int>,
     *     localPosts?: array<string, list<int>>,
     *     sharedPosts: array<string, list<int>>,
     *     managedIds: array<string, true>,
     *     unmanagedIds: array<string, true>,
     *     postLocalIds: array<int, list<string>>,
     *     promotionThreshold?: int,
     *     counts: array{local: int, shared: int, unmanaged: int}
     * } $classification
     * @param list<int> $postIds
     * @return array{
     *     states: array<string, string>,
     *     localOwners: array<string, int>,
     *     localPosts?: array<string, list<int>>,
     *     sharedPosts: array<string, list<int>>,
     *     managedIds: array<string, true>,
     *     unmanagedIds: array<string, true>,
     *     postLocalIds: array<int, list<string>>,
     *     promotionThreshold?: int,
     *     counts: array{local: int, shared: int, unmanaged: int}
     * }
     */
    public static function promoteSelectorToShared(
        array $classification,
        string $selectorId,
        array $postIds
    ): array {
        if ($selectorId === '') {
            return $classification;
        }

        $prevState = $classification['states'][$selectorId] ?? null;
        if ($prevState === self::STATE_LOCAL) {
            $oldOwners = $classification['localPosts'][$selectorId] ?? [];
            if ($oldOwners === [] && isset($classification['localOwners'][$selectorId])) {
                $oldOwners = [$classification['localOwners'][$selectorId]];
            }
            unset($classification['localOwners'][$selectorId], $classification['localPosts'][$selectorId]);
            foreach ($oldOwners as $oldOwner) {
                if ($oldOwner > 0 && isset($classification['postLocalIds'][$oldOwner])) {
                    $classification['postLocalIds'][$oldOwner] = array_values(
                        array_filter(
                            $classification['postLocalIds'][$oldOwner],
                            static fn (string $id): bool => $id !== $selectorId
                        )
                    );
                    if ($classification['postLocalIds'][$oldOwner] === []) {
                        unset($classification['postLocalIds'][$oldOwner]);
                    }
                }
            }
            $classification['counts']['local'] = max(0, $classification['counts']['local'] - 1);
            $classification['counts']['shared']++;
        } elseif ($prevState === self::STATE_UNMANAGED) {
            unset($classification['unmanagedIds'][$selectorId]);
            $classification['managedIds'][$selectorId] = true;
            $classification['counts']['unmanaged'] = max(0, $classification['counts']['unmanaged'] - 1);
            $classification['counts']['shared']++;
        } elseif ($prevState === null) {
            $classification['managedIds'][$selectorId] = true;
            $classification['counts']['shared']++;
        }

        $uniquePosts = array_values(array_unique(array_filter(array_map('intval', $postIds), static fn (int $p): bool => $p > 0)));
        sort($uniquePosts, SORT_NUMERIC);

        $classification['states'][$selectorId] = self::STATE_SHARED;
        $classification['sharedPosts'][$selectorId] = $uniquePosts;

        return $classification;
    }

    /**
     * Pure state-transition helper (for CSS-C / integrator): demote a `shared`
     * selector back to `local` for its single remaining owner post.
     *
     * @param array{
     *     states: array<string, string>,
     *     localOwners: array<string, int>,
     *     localPosts?: array<string, list<int>>,
     *     sharedPosts: array<string, list<int>>,
     *     managedIds: array<string, true>,
     *     unmanagedIds: array<string, true>,
     *     postLocalIds: array<int, list<string>>,
     *     promotionThreshold?: int,
     *     counts: array{local: int, shared: int, unmanaged: int}
     * } $classification
     * @return array{
     *     states: array<string, string>,
     *     localOwners: array<string, int>,
     *     localPosts?: array<string, list<int>>,
     *     sharedPosts: array<string, list<int>>,
     *     managedIds: array<string, true>,
     *     unmanagedIds: array<string, true>,
     *     postLocalIds: array<int, list<string>>,
     *     promotionThreshold?: int,
     *     counts: array{local: int, shared: int, unmanaged: int}
     * }
     */
    public static function demoteSelectorToLocal(
        array $classification,
        string $selectorId,
        int $ownerPostId
    ): array {
        if ($selectorId === '' || $ownerPostId < 1) {
            return $classification;
        }

        $prevState = $classification['states'][$selectorId] ?? null;
        if ($prevState === self::STATE_SHARED) {
            unset($classification['sharedPosts'][$selectorId]);
            $classification['counts']['shared'] = max(0, $classification['counts']['shared'] - 1);
            $classification['counts']['local']++;
        } elseif ($prevState === self::STATE_LOCAL) {
            $oldOwners = $classification['localPosts'][$selectorId] ?? [];
            if ($oldOwners === [] && isset($classification['localOwners'][$selectorId])) {
                $oldOwners = [$classification['localOwners'][$selectorId]];
            }
            if ($oldOwners === [$ownerPostId]) {
                return $classification;
            }
            foreach ($oldOwners as $oldOwner) {
                if ($oldOwner > 0 && isset($classification['postLocalIds'][$oldOwner])) {
                    $classification['postLocalIds'][$oldOwner] = array_values(
                        array_filter(
                            $classification['postLocalIds'][$oldOwner],
                            static fn (string $id): bool => $id !== $selectorId
                        )
                    );
                    if ($classification['postLocalIds'][$oldOwner] === []) {
                        unset($classification['postLocalIds'][$oldOwner]);
                    }
                }
            }
        } elseif ($prevState === self::STATE_UNMANAGED) {
            unset($classification['unmanagedIds'][$selectorId]);
            $classification['managedIds'][$selectorId] = true;
            $classification['counts']['unmanaged'] = max(0, $classification['counts']['unmanaged'] - 1);
            $classification['counts']['local']++;
        } else {
            $classification['managedIds'][$selectorId] = true;
            $classification['counts']['local']++;
        }

        $classification['states'][$selectorId] = self::STATE_LOCAL;
        $classification['localOwners'][$selectorId] = $ownerPostId;
        $classification['localPosts'][$selectorId] = [$ownerPostId];
        if (!in_array($selectorId, $classification['postLocalIds'][$ownerPostId] ?? [], true)) {
            $classification['postLocalIds'][$ownerPostId][] = $selectorId;
        }

        return $classification;
    }

    /**
     * Resolve the complete set of Oxygen selector IDs required to render `$postId`,
     * including:
     * 1. Direct `meta.classes` selector IDs on any node in `$tree`.
     * 2. Class names referenced in inline HTML / rich text / CssCode inside `$tree`.
     * 3. Selectors recorded in `$journal` (`createdSelectors`, `usedSelectors`).
     * 4. Complex / combinator / state `custom` selectors (e.g. `.ohc-a:hover .ohc-b`,
     *    `:is(.ohc-a, ...) + .ohc-b`) targeting any class included for this post.
     * 5. Transitive `@keyframes <name>` custom selectors referenced by any included
     *    selector's rendered CSS or the post's `CssCode` elements.
     *
     * Note: Oxygen nests responsive breakpoints, `:hover`, `:focus-visible`,
     * `::before`/`::after`, and child combinators inside the parent class selector's
     * single record & `oxy-selectors.json` entry, so including the parent selector ID
     * preserves all of its breakpoints, states, and nested children intact.
     *
     * @param array<string, mixed>|null  $tree
     * @param array<string, mixed>|null  $journal
     * @param list<array<string, mixed>> $storeSelectors
     * @param list<array<string, mixed>> $cacheStore     Entries from Oxygen's `oxy-selectors.json`.
     * @return array<string, true> Map of required selector ID => true.
     */
    public static function resolvePostSelectorIds(
        int $postId,
        ?array $tree,
        ?array $journal,
        array $storeSelectors,
        array $cacheStore = []
    ): array {
        if ($postId < 1 || $storeSelectors === []) {
            return [];
        }

        $selectorById = [];
        $classIdByName = [];
        $customSelectors = [];
        $keyframeIdByName = [];

        foreach ($storeSelectors as $selector) {
            $id = is_string($selector['id'] ?? null) ? $selector['id'] : '';
            $name = is_string($selector['name'] ?? null) ? $selector['name'] : '';
            $type = is_string($selector['type'] ?? null) ? $selector['type'] : '';
            if ($id === '') {
                continue;
            }
            $selectorById[$id] = $selector;
            if ($type === 'class' && $name !== '') {
                $classIdByName[$name] = $id;
            } elseif ($type === 'custom' && $name !== '') {
                if (preg_match('/^@(?:-[a-z]+-)?keyframes\s+([A-Za-z0-9_-]+)\s*$/i', trim($name), $m) === 1) {
                    $keyframeIdByName[$m[1]] = $id;
                } else {
                    $customSelectors[$id] = $name;
                }
            }
        }

        $cssById = [];
        foreach ($cacheStore as $entry) {
            $id = is_string($entry['id'] ?? null) ? $entry['id'] : '';
            $css = is_string($entry['css'] ?? null) ? $entry['css'] : '';
            if ($id !== '' && $css !== '') {
                $cssById[$id] = $css;
            }
        }

        /** @var array<string, true> $neededIds */
        $neededIds = [];
        /** @var array<string, true> $referencedClassNames */
        $referencedClassNames = [];
        $postCssCode = '';

        // 1 & 2. Walk live Oxygen tree for meta.classes IDs, rich-text classes, and CssCode.
        if (is_array($tree) && is_array($tree['root'] ?? null)) {
            self::collectTreeReferences($tree['root'], $selectorById, $classIdByName, $neededIds, $referencedClassNames, $postCssCode);
        }

        // 3. Union selectors recorded in the post's import journal (handles indirect rules).
        if (is_array($journal)) {
            foreach (['createdSelectors', 'usedSelectors', 'overwrittenSelectors'] as $field) {
                $entries = $journal[$field] ?? null;
                if (!is_array($entries)) {
                    continue;
                }
                foreach ($entries as $entry) {
                    if (!is_array($entry)) {
                        continue;
                    }
                    $id = is_string($entry['id'] ?? null) ? $entry['id'] : '';
                    $name = is_string($entry['name'] ?? null) ? $entry['name'] : '';
                    if ($id !== '' && isset($selectorById[$id])) {
                        $neededIds[$id] = true;
                        $storeName = is_string($selectorById[$id]['name'] ?? null) ? $selectorById[$id]['name'] : '';
                        if (($selectorById[$id]['type'] ?? '') === 'class' && $storeName !== '') {
                            $referencedClassNames[$storeName] = true;
                        }
                    } elseif ($name !== '' && isset($classIdByName[$name])) {
                        $neededIds[$classIdByName[$name]] = true;
                        $referencedClassNames[$name] = true;
                    }
                }
            }
        }

        // Populate class names for every directly included class selector.
        foreach (array_keys($neededIds) as $id) {
            $sel = $selectorById[$id] ?? null;
            if (is_array($sel) && ($sel['type'] ?? '') === 'class' && is_string($sel['name'] ?? null) && $sel['name'] !== '') {
                $referencedClassNames[$sel['name']] = true;
            }
        }

        // 4. Match complex/combinator `custom` selectors referencing any class used on this post.
        if ($customSelectors !== [] && $referencedClassNames !== []) {
            for ($pass = 0; $pass < 3; $pass++) {
                $added = false;
                foreach ($customSelectors as $customId => $customName) {
                    if (isset($neededIds[$customId])) {
                        continue;
                    }
                    $tokens = self::extractDotClassTokens($customName);
                    if ($tokens === []) {
                        continue;
                    }
                    foreach ($tokens as $tok) {
                        if (isset($referencedClassNames[$tok])) {
                            $neededIds[$customId] = true;
                            $added = true;
                            break;
                        }
                    }
                }
                if (!$added) {
                    break;
                }
            }
        }

        // 5. Transitive `@keyframes` closure from rendered CSS of included selectors + post CssCode.
        if ($keyframeIdByName !== []) {
            $cssCorpus = $postCssCode;
            foreach (array_keys($neededIds) as $id) {
                if (isset($cssById[$id])) {
                    $cssCorpus .= "\n" . $cssById[$id];
                }
            }
            if ($cssCorpus !== '') {
                foreach ($keyframeIdByName as $kfName => $kfId) {
                    if (isset($neededIds[$kfId])) {
                        continue;
                    }
                    if (preg_match('/(?<![A-Za-z0-9_-])' . preg_quote($kfName, '/') . '(?![A-Za-z0-9_-])/', $cssCorpus) === 1) {
                        $neededIds[$kfId] = true;
                    }
                }
            }
        }

        return $neededIds;
    }

    /**
     * Extract class names following `.` in a CSS selector string.
     *
     * @return list<string>
     */
    public static function extractDotClassTokens(string $selectorText): array
    {
        if (!str_contains($selectorText, '.')) {
            return [];
        }
        if (preg_match_all('/\.([A-Za-z_-][A-Za-z0-9_-]*)/', $selectorText, $matches) !== false && $matches[1] !== []) {
            return array_values(array_unique($matches[1]));
        }
        return [];
    }

    /**
     * Recursively collect selector IDs, inline HTML class names, and CssCode content from an Oxygen tree.
     *
     * @param array<string, mixed>               $node
     * @param array<string, array<string, mixed>> $selectorById
     * @param array<string, string>              $classIdByName
     * @param array<string, true>                $neededIds
     * @param array<string, true>                $referencedClassNames
     */
    private static function collectTreeReferences(
        array $node,
        array $selectorById,
        array $classIdByName,
        array &$neededIds,
        array &$referencedClassNames,
        string &$postCssCode
    ): void {
        $data = is_array($node['data'] ?? null) ? $node['data'] : [];
        $props = is_array($data['properties'] ?? null) ? $data['properties'] : [];
        $type = is_string($data['type'] ?? null) ? $data['type'] : '';

        // Oxygen class attachments: properties.meta.classes[] (selector IDs).
        $metaClasses = $props['meta']['classes'] ?? null;
        if (is_array($metaClasses)) {
            foreach ($metaClasses as $selId) {
                if (is_string($selId) && $selId !== '' && isset($selectorById[$selId])) {
                    $neededIds[$selId] = true;
                }
            }
        }

        // Legacy Breakdance class attachments: properties.settings.advanced.classes[] (class names).
        $advClasses = $props['settings']['advanced']['classes'] ?? null;
        if (is_array($advClasses)) {
            foreach ($advClasses as $clsName) {
                if (is_string($clsName) && $clsName !== '') {
                    $referencedClassNames[$clsName] = true;
                    if (isset($classIdByName[$clsName])) {
                        $neededIds[$classIdByName[$clsName]] = true;
                    }
                }
            }
        }

        // CssCode elements may reference class names or @keyframes animations.
        if ($type === 'OxygenElements\\CssCode') {
            $cssCode = $props['content']['content']['css_code'] ?? null;
            if (is_string($cssCode) && $cssCode !== '') {
                $postCssCode .= "\n" . $cssCode;
                foreach (self::extractDotClassTokens($cssCode) as $tok) {
                    if (isset($classIdByName[$tok])) {
                        $neededIds[$classIdByName[$tok]] = true;
                        $referencedClassNames[$tok] = true;
                    }
                }
            }
        }

        // Inline HTML inside Text / RichText / TextLink / HtmlCode / SvgIcon2 can carry class="...".
        $content = is_array($props['content']['content'] ?? null) ? $props['content']['content'] : [];
        foreach (['text', 'html_code'] as $htmlField) {
            $val = $content[$htmlField] ?? null;
            if (is_string($val) && str_contains($val, 'class=')) {
                self::extractClassAttributeTokens($val, $classIdByName, $neededIds, $referencedClassNames);
            }
        }
        $svgCode = $content['icon']['svgCode'] ?? null;
        if (is_string($svgCode) && str_contains($svgCode, 'class=')) {
            self::extractClassAttributeTokens($svgCode, $classIdByName, $neededIds, $referencedClassNames);
        }

        $children = $node['children'] ?? null;
        if (is_array($children)) {
            foreach ($children as $child) {
                if (is_array($child)) {
                    self::collectTreeReferences($child, $selectorById, $classIdByName, $neededIds, $referencedClassNames, $postCssCode);
                }
            }
        }
    }

    /**
     * @param array<string, string> $classIdByName
     * @param array<string, true>   $neededIds
     * @param array<string, true>   $referencedClassNames
     */
    private static function extractClassAttributeTokens(
        string $html,
        array $classIdByName,
        array &$neededIds,
        array &$referencedClassNames
    ): void {
        if (preg_match_all('/\bclass\s*=\s*(?:"([^"]*)"|\'([^\']*)\')/i', $html, $matches) === false) {
            return;
        }
        $count = count($matches[0]);
        for ($i = 0; $i < $count; $i++) {
            $raw = $matches[1][$i] !== '' ? $matches[1][$i] : $matches[2][$i];
            if ($raw === '') {
                continue;
            }
            foreach (preg_split('/\s+/', trim($raw)) ?: [] as $tok) {
                if ($tok !== '' && isset($classIdByName[$tok])) {
                    $neededIds[$classIdByName[$tok]] = true;
                    $referencedClassNames[$tok] = true;
                }
            }
        }
    }
}
