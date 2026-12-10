<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

/**
 * Cross-import content-addressed selector deduplicator (CSS-A).
 *
 * Exposes small, composable methods so local/shared placement (CSS-B), lifecycle
 * reference counting (CSS-C), and CSS budget gates (CSS-D) can wire directly into
 * canonical deduplication without duplicating parser or store logic.
 */
final class SelectorDeduplicator
{
    public function __construct(
        private readonly SelectorCanonicalizer $canonicalizer = new SelectorCanonicalizer()
    ) {
    }

    public function canonicalizer(): SelectorCanonicalizer
    {
        return $this->canonicalizer;
    }

    /**
     * Safely inline static page-scoped non-font design tokens (`--<prefix>color-*`,
     * `--<prefix>space-*`, `--<prefix>radius-*`) defined on `.<prefix>page-*` and
     * canonicalize dialect CSS declaration values for compact, cross-page-portable selectors.
     *
     * Never touches `--<prefix>font-*` tokens (required for Oxygen font-stack roundtrip),
     * animated `@keyframes` vars, `@property` vars, or any variable defined in multiple places.
     *
     * @return array{css: string, leftoverCss: string, inlinedCount: int}
     */
    public function inlineStaticPageTokens(string $dialectCss, string $leftoverCss, string $prefix = 'ohc-'): array
    {
        if (trim($dialectCss) === '') {
            return ['css' => $dialectCss, 'leftoverCss' => $leftoverCss, 'inlinedCount' => 0];
        }

        $varPrefix = '--' . $prefix;
        $pageClassPrefix = $prefix . 'page-';

        // 1. Collect all custom property definitions across dialectCss & leftoverCss
        $rootCandidates = []; // varName => value
        $blockedVars = [];    // varName => true (defined outside root base self, or inconsistent, or @property)

        $this->scanCustomPropDefs($dialectCss, $pageClassPrefix, $varPrefix, $rootCandidates, $blockedVars, false);
        if (trim($leftoverCss) !== '') {
            $this->scanCustomPropDefs($leftoverCss, $pageClassPrefix, $varPrefix, $rootCandidates, $blockedVars, true);
        }

        // Only inline static color / space / radius tokens (never font tokens!)
        /** @var array<string, string> $inlineMap */
        $inlineMap = [];
        foreach ($rootCandidates as $varName => $rawVal) {
            if (isset($blockedVars[$varName])) {
                continue;
            }
            if (str_contains($rawVal, 'var(')) {
                continue;
            }
            $suffix = substr($varName, strlen($varPrefix));
            $isInlineableToken = str_starts_with($suffix, 'color-')
                || str_starts_with($suffix, 'space-')
                || str_starts_with($suffix, 'radius-');
            if (!$isInlineableToken) {
                continue;
            }
            $propHint = str_starts_with($suffix, 'color-') ? 'color' : 'padding-top';
            $inlineMap[$varName] = $this->canonicalizer->canonicalizeValue($propHint, $rawVal);
        }

        $inlinedCount = count($inlineMap);
        $rewrittenCss = $this->rewriteDialectCssWithTokensAndCanonicalValues($dialectCss, $inlineMap);
        $rewrittenLeftover = $inlinedCount > 0 && trim($leftoverCss) !== ''
            ? $this->substituteTokenVarsInCss($leftoverCss, $inlineMap)
            : $leftoverCss;

        return [
            'css' => $rewrittenCss,
            'leftoverCss' => $rewrittenLeftover,
            'inlinedCount' => $inlinedCount,
        ];
    }

    /**
     * Build lookup indexes over the live Oxygen design store, `ohc_selector_registry`,
     * and completed per-post journals for O(1) name & canonical-signature matching.
     *
     * @param list<array<string, mixed>>                                                                      $storeSelectors
     * @param array<string, array{id: string, hash: string, cssHash: string, canonicalHash?: string, createdByPostId?: int}> $selectorRegistry
     * @param array<int, array<string, mixed>>                                                                $allJournals
     * @return array{
     *     byName: array<string, array{id: string, name: string, type: string, liveHash: string, isPlugin: bool, knownHash: string, knownCssHash: string, knownCanonicalHash: string, edited: bool, liveCanonicalHash: string}>,
     *     byPluginCanonicalHash: array<string, list<string>>,
     *     byHumanCanonicalHash: array<string, list<string>>
     * }
     */
    public function indexExistingSelectors(
        array $storeSelectors,
        array $selectorRegistry,
        array $allJournals
    ): array {
        /** @var array<string, array{hash: string, cssHash: string, canonicalHash: string}> $pluginKnownById */
        $pluginKnownById = [];
        /** @var array<string, array{hash: string, cssHash: string, canonicalHash: string}> $pluginKnownByName */
        $pluginKnownByName = [];

        foreach ($selectorRegistry as $regName => $regEntry) {
            $sig = [
                'hash' => $regEntry['hash'],
                'cssHash' => $regEntry['cssHash'],
                'canonicalHash' => is_string($regEntry['canonicalHash'] ?? null) ? $regEntry['canonicalHash'] : '',
            ];
            $pluginKnownById[$regEntry['id']] = $sig;
            $pluginKnownByName[$regName] = $sig;
        }

        foreach ($allJournals as $journalRec) {
            foreach (is_array($journalRec['createdSelectors'] ?? null) ? $journalRec['createdSelectors'] : [] as $entry) {
                if (
                    is_array($entry)
                    && is_string($entry['id'] ?? null) && $entry['id'] !== ''
                    && is_string($entry['hash'] ?? null) && $entry['hash'] !== ''
                ) {
                    $existing = $pluginKnownById[$entry['id']] ?? null;
                    $cssHash = is_string($entry['cssHash'] ?? null) && $entry['cssHash'] !== ''
                        ? $entry['cssHash']
                        : ($existing['cssHash'] ?? '');
                    $canonHash = is_string($entry['canonicalHash'] ?? null) && $entry['canonicalHash'] !== ''
                        ? $entry['canonicalHash']
                        : ($existing['canonicalHash'] ?? '');
                    if ($cssHash === '' && $canonHash === '') {
                        continue;
                    }
                    $sig = [
                        'hash' => $entry['hash'],
                        'cssHash' => $cssHash,
                        'canonicalHash' => $canonHash,
                    ];
                    $pluginKnownById[$entry['id']] = $sig;
                    $entryName = is_string($entry['name'] ?? null) ? $entry['name'] : '';
                    if ($entryName !== '') {
                        $pluginKnownByName[$entryName] = $sig;
                    }
                }
            }
        }

        $byName = [];
        $byPluginCanonicalHash = [];
        $byHumanCanonicalHash = [];

        foreach ($storeSelectors as $sel) {
            $selId = is_string($sel['id'] ?? null) ? $sel['id'] : '';
            $selName = is_string($sel['name'] ?? null) ? $sel['name'] : '';
            $selType = is_string($sel['type'] ?? null) ? $sel['type'] : '';
            if ($selId === '' || $selName === '') {
                continue;
            }

            $liveHash = ImportJournal::hashValue($sel);
            $known = $pluginKnownById[$selId] ?? ($pluginKnownByName[$selName] ?? null);
            $isPlugin = $known !== null;
            $edited = $isPlugin && $known['hash'] !== '' && $liveHash !== $known['hash'];

            // Canonicalize live Oxygen selector record (fail-closed)
            $liveCanon = $this->canonicalizer->canonicalizeOxygenSelectorRecord($sel);
            $liveCanonicalHash = $liveCanon !== null ? $liveCanon['canonicalHash'] : '';

            $byName[$selName] = [
                'id' => $selId,
                'name' => $selName,
                'type' => $selType,
                'liveHash' => $liveHash,
                'isPlugin' => $isPlugin,
                'knownHash' => $isPlugin ? $known['hash'] : '',
                'knownCssHash' => $isPlugin ? $known['cssHash'] : '',
                'knownCanonicalHash' => $isPlugin ? $known['canonicalHash'] : '',
                'edited' => $edited,
                'liveCanonicalHash' => $liveCanonicalHash,
            ];

            if ($isPlugin) {
                // Index by creation canonical hash (so edited plugin classes still match & win)
                $creationCanon = $known['canonicalHash'];
                if ($creationCanon !== '' && $selType === 'class') {
                    $byPluginCanonicalHash[$creationCanon][] = $selName;
                }
                // Also index unmodified plugin classes by live canonical hash (covers legacy registry entries without canonicalHash)
                if (!$edited && $liveCanonicalHash !== '' && $liveCanonicalHash !== $creationCanon && $selType === 'class') {
                    $byPluginCanonicalHash[$liveCanonicalHash][] = $selName;
                }
            } elseif ($selType === 'class' && $liveCanonicalHash !== '') {
                // Human-created selector: only indexed when canonicalizeOxygenSelectorRecord succeeds cleanly (byte-identical effect)
                $byHumanCanonicalHash[$liveCanonicalHash][] = $selName;
            }
        }

        // Prefer unmodified plugin selectors before edited ones when multiple candidates share a canonicalHash
        foreach ($byPluginCanonicalHash as $h => $names) {
            $unique = array_values(array_unique($names));
            usort($unique, static function (string $a, string $b) use ($byName): int {
                $ea = $byName[$a]['edited'] ? 1 : 0;
                $eb = $byName[$b]['edited'] ? 1 : 0;
                if ($ea !== $eb) {
                    return $ea <=> $eb;
                }
                return strcmp($a, $b);
            });
            $byPluginCanonicalHash[$h] = $unique;
        }
        foreach ($byHumanCanonicalHash as $h => $names) {
            $unique = array_values(array_unique($names));
            sort($unique, SORT_STRING);
            $byHumanCanonicalHash[$h] = $unique;
        }

        return [
            'byName' => $byName,
            'byPluginCanonicalHash' => $byPluginCanonicalHash,
            'byHumanCanonicalHash' => $byHumanCanonicalHash,
        ];
    }

    /**
     * Plan exact-name and content-addressed selector reuse across plugin-created and
     * byte-identical human-created Oxygen selectors, while enforcing strict conflict protection.
     *
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $beforeStore
     * @param array<string, array{id: string, hash: string, cssHash: string, canonicalHash?: string, createdByPostId?: int}> $selectorRegistry
     * @param array<int, array<string, mixed>>                                                                $allJournals
     * @param array<string, mixed>|null                                                                       $previousCompleted
     * @param array<string, string>                                                                           $incomingRawCssHashes
     * @param array<string, mixed>                                                                            $otherUsers
     * @return array{
     *     conflicts: list<string>,
     *     reusedNames: list<string>,
     *     reusedEditedNames: list<string>,
     *     reusedHumanNames: list<string>,
     *     classRemap: array<string, string>,
     *     incomingCanonicalHashes: array<string, string>,
     *     partition: array{reused: list<string>, newLocal: list<string>}
     * }
     */
    public function planDeduplication(
        int $targetPostId,
        string $html,
        string $dialectCss,
        string $leftoverCss,
        array $beforeStore,
        array $selectorRegistry,
        array $allJournals,
        ?array $previousCompleted,
        array $incomingRawCssHashes,
        array $otherUsers,
        string $prefix = 'ohc-'
    ): array {
        $incomingCanonical = $this->canonicalizer->extractCanonicalSelectorsFromCss($dialectCss);
        $incomingCanonicalHashes = [];
        foreach ($incomingCanonical as $name => $info) {
            $incomingCanonicalHashes[$name] = $info['canonicalHash'];
        }

        if (($incomingRawCssHashes === [] && $incomingCanonical === []) || $beforeStore['selectors'] === []) {
            return [
                'conflicts' => [],
                'reusedNames' => [],
                'reusedEditedNames' => [],
                'reusedHumanNames' => [],
                'classRemap' => [],
                'incomingCanonicalHashes' => $incomingCanonicalHashes,
                'partition' => [
                    'reused' => [],
                    'newLocal' => array_keys($incomingCanonicalHashes),
                ],
            ];
        }

        $storeIndex = $this->indexExistingSelectors($beforeStore['selectors'], $selectorRegistry, $allJournals);
        $byName = $storeIndex['byName'];

        $thisPostOwnedIds = [];
        if ($targetPostId > 0 && is_array($previousCompleted)) {
            foreach (is_array($previousCompleted['createdSelectors'] ?? null) ? $previousCompleted['createdSelectors'] : [] as $entry) {
                if (is_array($entry) && is_string($entry['id'] ?? null) && $entry['id'] !== '') {
                    $thisPostOwnedIds[$entry['id']] = true;
                }
            }
        }

        // Collect all incoming class names so we never remap onto a class that is ALSO being created/conflict-checked under another definition
        $allIncomingNames = array_fill_keys(array_keys($incomingCanonical), true);
        foreach (array_keys($incomingRawCssHashes) as $rn) {
            $allIncomingNames[$rn] = true;
        }

        // Track classes referenced in leftoverCss (safe to remap via CssTokenizer, except when target is a non-prefixed human selector!)
        $leftoverClasses = $this->extractClassNamesReferencedInCss($leftoverCss);
        // Track classes referenced as ctx ancestors/combinators inside dialectCss
        $combinatorTargets = $this->extractCombinatorReferencedClasses($dialectCss);

        $conflicts = [];
        $reusedNames = [];
        $reusedEditedNames = [];
        $reusedHumanNames = [];
        $classRemap = [];

        // Pass 1: Same-name matches against existing store selectors (including @keyframes)
        foreach ($beforeStore['selectors'] as $sel) {
            $selId = is_string($sel['id'] ?? null) ? $sel['id'] : '';
            $selName = is_string($sel['name'] ?? null) ? $sel['name'] : '';
            if ($selId === '' || $selName === '') {
                continue;
            }
            $hasRaw = isset($incomingRawCssHashes[$selName]);
            $hasCanon = isset($incomingCanonical[$selName]);
            if (!$hasRaw && !$hasCanon) {
                continue;
            }

            $meta = $byName[$selName] ?? null;
            if ($meta === null) {
                continue;
            }

            $incomingRawHash = $incomingRawCssHashes[$selName] ?? '';
            $incomingCanonHash = $incomingCanonicalHashes[$selName] ?? '';

            // 1a. Same plugin-created selector name + creation CSS or canonical signature matches => reuse untouched
            if ($meta['isPlugin']) {
                $rawMatches = $meta['knownCssHash'] !== '' && $incomingRawHash !== '' && $meta['knownCssHash'] === $incomingRawHash;
                $canonMatches = $incomingCanonHash !== '' && (
                    ($meta['knownCanonicalHash'] !== '' && $meta['knownCanonicalHash'] === $incomingCanonHash)
                    || (!$meta['edited'] && $meta['liveCanonicalHash'] !== '' && $meta['liveCanonicalHash'] === $incomingCanonHash)
                );
                if ($rawMatches || $canonMatches) {
                    $reusedNames[] = $selName;
                    if ($meta['edited']) {
                        $reusedEditedNames[] = $selName;
                    }
                    continue;
                }
            }

            // 1b. Same human-created selector name + byte-identical live canonical signature => reuse untouched (never modify!)
            if (!$meta['isPlugin'] && $meta['type'] === 'class' && $incomingCanonHash !== '' && $meta['liveCanonicalHash'] !== '' && $meta['liveCanonicalHash'] === $incomingCanonHash) {
                $reusedNames[] = $selName;
                $reusedHumanNames[] = $selName;
                continue;
            }

            // 1c. Different payload signature: only allowed if exclusively owned by this post
            $exclusivelyOwned = $targetPostId > 0
                && isset($thisPostOwnedIds[$selId])
                && empty($otherUsers[$selId])
                && empty($otherUsers[$selName]);
            if ($exclusivelyOwned) {
                continue;
            }

            $conflicts[] = $selName;
        }

        // Pass 2: Cross-name content-addressed matching for incoming class selectors not already in store by name
        $reusedSet = array_fill_keys($reusedNames, true);
        $conflictSet = array_fill_keys($conflicts, true);

        foreach ($incomingCanonical as $incomingName => $info) {
            if ($info['kind'] !== 'class') {
                continue;
            }
            if (isset($byName[$incomingName]) || isset($reusedSet[$incomingName]) || isset($conflictSet[$incomingName])) {
                continue;
            }
            // Skip remapping selectors involved in combinator/ctx coupling to avoid cross-class selector skew
            if ($info['hasCombinator'] || isset($combinatorTargets[$incomingName])) {
                continue;
            }

            $canonHash = $info['canonicalHash'];
            if ($canonHash === '') {
                continue;
            }

            // 2a. Prefer existing plugin-created selector with identical canonical signature
            $matchedTarget = null;
            $matchedIsHuman = false;
            $matchedIsEdited = false;

            foreach ($storeIndex['byPluginCanonicalHash'][$canonHash] ?? [] as $candName) {
                if (isset($allIncomingNames[$candName]) && !isset($reusedSet[$candName])) {
                    continue;
                }
                $matchedTarget = $candName;
                $matchedIsEdited = $byName[$candName]['edited'] ?? false;
                break;
            }

            // 2b. Otherwise check byte-identical human-created Oxygen class selectors (read-only reuse!)
            if ($matchedTarget === null && !isset($leftoverClasses[$incomingName])) {
                // Only reuse human selectors when the incoming class is not a root wrapper (`ohc-page-*`)
                // and not referenced in leftoverCss (leftoverCss must remain strictly prefixed).
                $isPageRoot = str_starts_with($incomingName, $prefix . 'page-');
                if (!$isPageRoot) {
                    foreach ($storeIndex['byHumanCanonicalHash'][$canonHash] ?? [] as $candName) {
                        if (isset($allIncomingNames[$candName]) && !isset($reusedSet[$candName])) {
                            continue;
                        }
                        $matchedTarget = $candName;
                        $matchedIsHuman = true;
                        break;
                    }
                }
            }

            if ($matchedTarget !== null && $matchedTarget !== $incomingName) {
                $classRemap[$incomingName] = $matchedTarget;
                $reusedNames[] = $matchedTarget;
                $reusedSet[$matchedTarget] = true;
                if ($matchedIsHuman) {
                    $reusedHumanNames[] = $matchedTarget;
                } elseif ($matchedIsEdited) {
                    $reusedEditedNames[] = $matchedTarget;
                }
            }
        }

        // Partition incoming signatures for CSS-B / CSS-C integration
        $partition = $this->partitionSharedAndLocalSignatures($incomingCanonical, $reusedSet, $classRemap);

        return [
            'conflicts' => array_values(array_unique($conflicts)),
            'reusedNames' => array_values(array_unique($reusedNames)),
            'reusedEditedNames' => array_values(array_unique($reusedEditedNames)),
            'reusedHumanNames' => array_values(array_unique($reusedHumanNames)),
            'classRemap' => $classRemap,
            'incomingCanonicalHashes' => $incomingCanonicalHashes,
            'partition' => $partition,
        ];
    }

    /**
     * Atomically remap class names across sanitized HTML `class="..."` attributes,
     * dialect CSS selectors, and leftover CSS selectors.
     *
     * @param array<string, string> $classRemap Map of incomingClassName => existingClassName.
     * @return array{html: string, css: string, leftoverCss: string}
     */
    public function remapPayloadClasses(
        string $html,
        string $dialectCss,
        string $leftoverCss,
        array $classRemap
    ): array {
        if ($classRemap === []) {
            return ['html' => $html, 'css' => $dialectCss, 'leftoverCss' => $leftoverCss];
        }

        return [
            'html' => $this->remapHtmlClassAttributes($html, $classRemap),
            'css' => $dialectCss !== '' ? $this->remapCssClassSelectors($dialectCss, $classRemap) : $dialectCss,
            'leftoverCss' => $leftoverCss !== '' ? $this->remapCssClassSelectors($leftoverCss, $classRemap) : $leftoverCss,
        ];
    }

    /**
     * Factor safe base-self property families out of incoming classes whenever an
     * unmodified utility class (`<prefix>u-*`) with the exact same canonical signature
     * already exists in Oxygen's selector store. Creates ZERO new utility classes;
     * strictly shrinks or eliminates new incoming selectors by reusing existing ones.
     *
     * @param array{selectors: list<array<string, mixed>>, selectorCollections: list<string>, variables: list<array<string, mixed>>, variableCollections: list<string>} $beforeStore
     * @param array<string, array{id: string, hash: string, cssHash: string, canonicalHash?: string, createdByPostId?: int}> $selectorRegistry
     * @param array<int, array<string, mixed>>                                                                $allJournals
     * @return array{html: string, css: string, factoredFamilies: int, eliminatedClasses: int, reusedUtilityNames: list<string>}
     */
    public function factorAgainstExistingUtilities(
        string $html,
        string $dialectCss,
        string $leftoverCss,
        array $beforeStore,
        array $selectorRegistry,
        array $allJournals,
        string $prefix = 'ohc-'
    ): array {
        if (trim($dialectCss) === '' || $beforeStore['selectors'] === []) {
            return [
                'html' => $html,
                'css' => $dialectCss,
                'factoredFamilies' => 0,
                'eliminatedClasses' => 0,
                'reusedUtilityNames' => [],
            ];
        }

        $storeIndex = $this->indexExistingSelectors($beforeStore['selectors'], $selectorRegistry, $allJournals);
        $utilPrefix = $prefix . 'u-';
        /** @var array<string, string> $existingUtilByHash */
        $existingUtilByHash = [];
        foreach ($storeIndex['byPluginCanonicalHash'] as $hash => $names) {
            foreach ($names as $name) {
                if (str_starts_with($name, $utilPrefix) && !($storeIndex['byName'][$name]['edited'] ?? true)) {
                    $existingUtilByHash[$hash] = $name;
                    break;
                }
            }
        }
        if ($existingUtilByHash === []) {
            return [
                'html' => $html,
                'css' => $dialectCss,
                'factoredFamilies' => 0,
                'eliminatedClasses' => 0,
                'reusedUtilityNames' => [],
            ];
        }

        $incomingCanonical = $this->canonicalizer->extractCanonicalSelectorsFromCss($dialectCss);
        $combinatorTargets = $this->extractCombinatorReferencedClasses($dialectCss);
        $leftoverClasses = $this->extractClassNamesReferencedInCss($leftoverCss);
        $pagePrefix = $prefix . 'page-';
        $ftPrefix = $prefix . 'ft-';

        /** @var array<string, array{keepSelf: bool, dropProps: array<string, true>, addUtils: list<string>, dropEntireClass: bool, renamedTo: string}> $classMutations */
        $classMutations = [];
        $factoredFamilies = 0;
        $eliminatedClasses = 0;
        $reusedUtilSet = [];
        $usedNames = array_fill_keys(array_keys($incomingCanonical), true);
        foreach (array_keys($storeIndex['byName']) as $existingNm) {
            $usedNames[$existingNm] = true;
        }

        foreach ($incomingCanonical as $cls => $info) {
            if ($info['kind'] !== 'class') {
                continue;
            }
            if (
                str_starts_with($cls, $utilPrefix)
                || str_starts_with($cls, $pagePrefix)
                || str_starts_with($cls, $ftPrefix)
            ) {
                continue;
            }
            if ($info['hasCombinator'] || isset($combinatorTargets[$cls]) || isset($leftoverClasses[$cls])) {
                continue;
            }
            // Skip classes that already match an existing whole selector by name or canonicalHash
            if (
                isset($storeIndex['byName'][$cls])
                || isset($storeIndex['byPluginCanonicalHash'][$info['canonicalHash']])
                || isset($storeIndex['byHumanCanonicalHash'][$info['canonicalHash']])
            ) {
                continue;
            }

            // Collect base-self declarations and blocked families (touched in media or non-self targets)
            $baseSelfDecls = [];
            $hasOtherRules = false;
            $blockedFams = [];

            foreach ($info['rules'] as $r) {
                if ($r['media'] === '' && $r['anonSelector'] === '.X') {
                    foreach ($r['decls'] as $p => $v) {
                        $baseSelfDecls[$p] = $v;
                        if (str_starts_with($p, '--') || str_contains($v, 'var(')) {
                            $blockedFams[$this->propertyFamily($p)] = true;
                        }
                    }
                } else {
                    $hasOtherRules = true;
                    foreach (array_keys($r['decls']) as $p) {
                        $blockedFams[$this->propertyFamily($p)] = true;
                    }
                }
            }

            if ($baseSelfDecls === []) {
                continue;
            }

            $dispVal = strtolower(trim($baseSelfDecls['display'] ?? ''));
            if (isset($blockedFams['display']) || $dispVal === 'none' || $dispVal === 'grid' || $dispVal === 'inline-grid') {
                foreach (['display', 'flex', 'align-items', 'justify-content', 'align-content', 'justify-items', 'place-items', 'place-content', 'grid-template-columns', 'grid-template-rows', 'grid-template-areas', 'grid-auto-columns', 'grid-auto-rows', 'grid-auto-flow'] as $lf) {
                    $blockedFams[$lf] = true;
                }
            }

            // Group safe base-self declarations by property family
            /** @var array<string, array<string, string>> $byFam */
            $byFam = [];
            foreach ($baseSelfDecls as $p => $v) {
                $fam = $this->propertyFamily($p);
                if (isset($blockedFams[$fam])) {
                    continue;
                }
                $byFam[$fam][$p] = $v;
            }

            $dropProps = [];
            $addUtils = [];
            foreach ($byFam as $famDecls) {
                ksort($famDecls, SORT_STRING);
                $body = $this->canonicalizer->formatCanonicalDeclarations($famDecls);
                if ($body === '') {
                    continue;
                }
                $famHash = $this->canonicalizer->hashCanonicalSignature("class\n|.X{" . $body . '}');
                if (!isset($existingUtilByHash[$famHash])) {
                    continue;
                }
                $utilName = $existingUtilByHash[$famHash];
                $addUtils[] = $utilName;
                $reusedUtilSet[$utilName] = true;
                foreach (array_keys($famDecls) as $dp) {
                    $dropProps[$dp] = true;
                }
                $factoredFamilies++;
            }

            if ($addUtils === []) {
                continue;
            }

            $remainingSelfCount = count($baseSelfDecls) - count($dropProps);
            $dropEntireClass = ($remainingSelfCount === 0 && !$hasOtherRules);
            $renamedTo = $cls;
            if ($dropEntireClass) {
                $eliminatedClasses++;
            } else {
                // Re-hash the shrunken class name to match its new post-factoring canonical
                // content so it can never collide with an unfactored version of the same name.
                $shrunkenRules = [];
                foreach ($info['rules'] as $r) {
                    $decls = $r['decls'];
                    if ($r['media'] === '' && $r['anonSelector'] === '.X') {
                        foreach (array_keys($dropProps) as $dp) {
                            unset($decls[$dp]);
                        }
                    }
                    $bStr = $this->canonicalizer->formatCanonicalDeclarations($decls);
                    if ($bStr !== '') {
                        $shrunkenRules[] = $r['media'] . '|' . $r['anonSelector'] . '{' . $bStr . '}';
                    }
                }
                sort($shrunkenRules, SORT_STRING);
                $shrunkenHash = $this->canonicalizer->hashCanonicalSignature("class\n" . implode("\n", $shrunkenRules));

                // If the shrunken class ALREADY exists in the store under a plugin selector,
                // keep the deterministic hashed name and let planDeduplication reuse/remap it.
                $stem = (string) preg_replace('/-[a-z0-9]{5,10}$/', '', $cls);
                $shortHash = substr(base_convert(substr($shrunkenHash, 0, 12), 16, 36), 0, 5);
                $shortHash = str_pad($shortHash, 5, '0', STR_PAD_LEFT);
                $candName = $stem . '-f' . $shortHash;
                $renamedTo = $candName;
            }
            $classMutations[$cls] = [
                'keepSelf' => $remainingSelfCount > 0,
                'dropProps' => $dropProps,
                'addUtils' => array_values(array_unique($addUtils)),
                'dropEntireClass' => $dropEntireClass,
                'renamedTo' => $renamedTo,
            ];
        }

        if ($classMutations === []) {
            return [
                'html' => $html,
                'css' => $dialectCss,
                'factoredFamilies' => 0,
                'eliminatedClasses' => 0,
                'reusedUtilityNames' => [],
            ];
        }

        // Apply HTML class list expansion/replacement and CSS property removal
        $nextHtml = $this->applyFactoredUtilitiesToHtml($html, $classMutations);
        $nextCss = $this->applyFactoredUtilitiesToCss($dialectCss, $classMutations);

        return [
            'html' => $nextHtml,
            'css' => $nextCss,
            'factoredFamilies' => $factoredFamilies,
            'eliminatedClasses' => $eliminatedClasses,
            'reusedUtilityNames' => array_keys($reusedUtilSet),
        ];
    }

    /**
     * Compute the minimum page refcount required to promote a signature into
     * site-wide global `selectors.css`, following CSS-D's prevalence threshold:
     * `max(5, ceil(0.25 * totalImportedPages))` so rare 2-4 page signatures stay
     * page-local and global `selectors.css` stays bounded at N=500+.
     */
    public static function computePrevalentMinRefcount(int $totalImportedPages): int
    {
        return max(5, (int) ceil(0.25 * max(0, $totalImportedPages)));
    }

    /**
     * Partition an import's canonical selector names into `reused` (already shared
     * globally or eligible for promotion) and `newLocal` (page-local signatures).
     * Explicit seam for CSS-B (local placement) and CSS-C (refcount promotion/demotion).
     *
     * When `$refcountsByHash` and `$totalImportedPages > 0` are supplied (e.g. from
     * CSS-C's `StyleRegistryStore::getEntries()`), only signatures meeting
     * `computePrevalentMinRefcount($totalImportedPages)` are classified as `reused`/promotable;
     * otherwise falls back to immediate store reuse (`$reusedSet` / `$classRemap`).
     *
     * @param array<string, array{name: string, kind: string, canonicalSig: string, canonicalHash: string, hasCombinator: bool, rules: list<array{media: string, anonSelector: string, decls: array<string, string>}>}> $incomingCanonical
     * @param array<string, true>   $reusedSet
     * @param array<string, string> $classRemap
     * @param array<string, int>    $refcountsByHash
     * @return array{reused: list<string>, newLocal: list<string>}
     */
    public function partitionSharedAndLocalSignatures(
        array $incomingCanonical,
        array $reusedSet,
        array $classRemap,
        array $refcountsByHash = [],
        int $totalImportedPages = 0
    ): array {
        $reused = [];
        $newLocal = [];
        $usePrevalence = $refcountsByHash !== [] && $totalImportedPages > 0;
        $minRefcount = $usePrevalence ? self::computePrevalentMinRefcount($totalImportedPages) : 2;

        foreach ($incomingCanonical as $name => $info) {
            $alreadyInStore = isset($reusedSet[$name]) || isset($classRemap[$name]);
            $targetName = $classRemap[$name] ?? $name;
            if ($usePrevalence) {
                $hash = $info['canonicalHash'];
                $refcount = ($refcountsByHash[$hash] ?? 0) + 1;
                if ($alreadyInStore || $refcount >= $minRefcount) {
                    $reused[] = $targetName;
                } else {
                    $newLocal[] = $name;
                }
            } elseif ($alreadyInStore) {
                $reused[] = $targetName;
            } else {
                $newLocal[] = $name;
            }
        }
        return [
            'reused' => array_values(array_unique($reused)),
            'newLocal' => array_values(array_unique($newLocal)),
        ];
    }

    /**
     * @param array<string, string> $rootCandidates
     * @param array<string, true>   $blockedVars
     */
    private function scanCustomPropDefs(
        string $css,
        string $pageClassPrefix,
        string $varPrefix,
        array &$rootCandidates,
        array &$blockedVars,
        bool $forceBlockAll
    ): void {
        $tokenizer = new CssTokenizer($css);
        $this->scanCustomPropDefsInBlock($tokenizer, false, $pageClassPrefix, $varPrefix, $rootCandidates, $blockedVars, $forceBlockAll);
    }

    /**
     * @param array<string, string> $rootCandidates
     * @param array<string, true>   $blockedVars
     */
    private function scanCustomPropDefsInBlock(
        CssTokenizer $tokenizer,
        bool $insideAtRule,
        string $pageClassPrefix,
        string $varPrefix,
        array &$rootCandidates,
        array &$blockedVars,
        bool $forceBlockAll
    ): void {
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
                if ($atName === 'property') {
                    foreach ($preludeTokens as $pt) {
                        if ($pt['type'] === CssTokenizer::T_IDENT && str_starts_with($pt['value'], '--')) {
                            $blockedVars[$pt['value']] = true;
                        }
                    }
                    $this->readBlockBodyRaw($tokenizer);
                } elseif ($atName === 'media' || $atName === 'supports' || $atName === 'layer' || $atName === 'container') {
                    $this->scanCustomPropDefsInBlock($tokenizer, true, $pageClassPrefix, $varPrefix, $rootCandidates, $blockedVars, $forceBlockAll);
                } else {
                    $body = $this->readBlockBodyRaw($tokenizer);
                    if (preg_match_all('/--[a-zA-Z0-9_-]+/', $body, $m) > 0) {
                        foreach ($m[0] as $v) {
                            $blockedVars[$v] = true;
                        }
                    }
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
            $bodyRaw = $this->readBlockBodyRaw($tokenizer);

            $rawSel = trim($this->joinTokensRaw($selTokens));
            $isPurePageRoot = !$forceBlockAll && !$insideAtRule
                && preg_match('/^\.' . preg_quote($pageClassPrefix, '/') . '[a-zA-Z0-9_-]+$/', $rawSel) === 1;

            if (!str_contains($bodyRaw, '--')) {
                continue;
            }

            $decls = $this->splitRawDeclarations($bodyRaw);
            foreach ($decls as [$prop, $val]) {
                if (!str_starts_with($prop, '--')) {
                    continue;
                }
                if ($isPurePageRoot && str_starts_with($prop, $varPrefix)) {
                    if (isset($rootCandidates[$prop]) && $rootCandidates[$prop] !== $val) {
                        $blockedVars[$prop] = true;
                    } else {
                        $rootCandidates[$prop] = $val;
                    }
                } else {
                    $blockedVars[$prop] = true;
                }
            }
        }
    }

    /**
     * @param array<string, string> $inlineMap
     */
    private function rewriteDialectCssWithTokensAndCanonicalValues(string $dialectCss, array $inlineMap): string
    {
        $tokenizer = new CssTokenizer($dialectCss);
        return trim($this->rewriteCssBlock($tokenizer, $inlineMap));
    }

    /**
     * @param array<string, string> $inlineMap
     */
    private function rewriteCssBlock(CssTokenizer $tokenizer, array $inlineMap): string
    {
        $out = [];
        while (($tok = $tokenizer->peek()) !== null) {
            $type = $tok['type'];
            if ($type === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                break;
            }
            if ($type === CssTokenizer::T_WS || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_CDO || $type === CssTokenizer::T_CDC) {
                $tokenizer->next();
                continue;
            }
            if ($type === CssTokenizer::T_AT) {
                $atTok = $tokenizer->next();
                $atRaw = $atTok !== null ? $atTok['raw'] : '';
                $atName = $atTok !== null ? strtolower($atTok['value']) : '';
                [$preludeTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
                $preludeRaw = trim($this->joinTokensRaw($preludeTokens));
                if ($delim !== CssTokenizer::T_LBRACE) {
                    if ($delim === CssTokenizer::T_SEMI) {
                        $tokenizer->next();
                    }
                    $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . ';';
                    continue;
                }
                $tokenizer->next();
                if ($atName === 'media') {
                    $inner = trim($this->rewriteCssBlock($tokenizer, $inlineMap));
                    if ($inner !== '') {
                        $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . '{' . $inner . '}';
                    }
                } else {
                    $bodyRaw = $this->readBlockBodyRaw($tokenizer);
                    $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . '{' . trim($bodyRaw) . '}';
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
            $bodyRaw = $this->readBlockBodyRaw($tokenizer);
            $selRaw = trim($this->joinTokensRaw($selTokens));

            $rewrittenBody = $this->rewriteDeclarationBlock($bodyRaw, $inlineMap);
            if ($rewrittenBody !== '') {
                $out[] = $selRaw . '{' . $rewrittenBody . '}';
            }
        }
        return implode("\n", $out);
    }

    /**
     * @param array<string, string> $inlineMap
     */
    private function rewriteDeclarationBlock(string $bodyRaw, array $inlineMap): string
    {
        if (trim($bodyRaw) === '') {
            return '';
        }

        // Preserve exact declaration ordering when var-shorthands or complex rules exist,
        // while substituting static inlined tokens and canonicalizing values.
        $decls = $this->splitRawDeclarations($bodyRaw);
        $parts = [];
        foreach ($decls as [$prop, $val]) {
            if (isset($inlineMap[$prop])) {
                // Drop static inlined token definition from root rule
                continue;
            }
            $nextVal = $inlineMap !== [] && str_contains($val, 'var(')
                ? $this->substituteTokenVarsInCss($val, $inlineMap)
                : $val;
            $important = false;
            if (preg_match('/!\s*important\s*$/i', $nextVal) === 1) {
                $important = true;
                $nextVal = trim((string) preg_replace('/!\s*important\s*$/i', '', $nextVal));
            }
            if ($nextVal === '') {
                continue;
            }
            $canonVal = $this->canonicalizer->canonicalizeValue($prop, $nextVal);
            $parts[] = $prop . ':' . $canonVal . ($important ? '!important' : '');
        }
        return implode(';', $parts);
    }

    /**
     * @param array<string, string> $inlineMap
     */
    private function substituteTokenVarsInCss(string $css, array $inlineMap): string
    {
        if ($inlineMap === [] || !str_contains($css, 'var(')) {
            return $css;
        }
        return (string) preg_replace_callback(
            '/var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/',
            static fn (array $m): string => $inlineMap[$m[1]] ?? $m[0],
            $css
        );
    }

    /**
     * Rewrite class tokens inside opening HTML/SVG tag `class="..."` / `class='...'` attributes
     * without altering text nodes, non-class attributes, entities, or SVG camelCase names.
     *
     * @param array<string, string> $classRemap
     */
    private function remapHtmlClassAttributes(string $html, array $classRemap): string
    {
        $len = strlen($html);
        $out = '';
        $i = 0;

        while ($i < $len) {
            $lt = strpos($html, '<', $i);
            if ($lt === false) {
                $out .= substr($html, $i);
                break;
            }
            if ($lt > $i) {
                $out .= substr($html, $i, $lt - $i);
            }

            // Skip comments / doctypes / closing tags verbatim
            if ($lt + 1 >= $len || $html[$lt + 1] === '/' || $html[$lt + 1] === '!' || $html[$lt + 1] === '?') {
                $gt = strpos($html, '>', $lt + 1);
                if ($gt === false) {
                    $out .= substr($html, $lt);
                    break;
                }
                $out .= substr($html, $lt, $gt - $lt + 1);
                $i = $gt + 1;
                continue;
            }

            // Scan opening tag respecting quoted attribute values
            $p = $lt + 1;
            $tagEnd = -1;
            while ($p < $len) {
                $ch = $html[$p];
                if ($ch === '"' || $ch === "'") {
                    $qEnd = strpos($html, $ch, $p + 1);
                    if ($qEnd === false) {
                        break;
                    }
                    $p = $qEnd + 1;
                    continue;
                }
                if ($ch === '>') {
                    $tagEnd = $p;
                    break;
                }
                $p++;
            }

            if ($tagEnd === -1) {
                $out .= substr($html, $lt);
                break;
            }

            $tagStr = substr($html, $lt, $tagEnd - $lt + 1);
            if (stripos($tagStr, 'class') !== false) {
                $tagStr = (string) preg_replace_callback(
                    '/(\sclass\s*=\s*)(?:"([^"]*)"|\'([^\']*)\')/i',
                    static function (array $m) use ($classRemap): string {
                        $quote = str_contains($m[0], '"') ? '"' : "'";
                        $rawClasses = $quote === '"' ? ($m[2] ?? '') : ($m[3] ?? '');
                        $tokens = preg_split('/\s+/', trim($rawClasses)) ?: [];
                        $mapped = [];
                        $seen = [];
                        foreach ($tokens as $tok) {
                            if ($tok === '') {
                                continue;
                            }
                            $next = $classRemap[$tok] ?? $tok;
                            if (!isset($seen[$next])) {
                                $seen[$next] = true;
                                $mapped[] = $next;
                            }
                        }
                        return $m[1] . $quote . implode(' ', $mapped) . $quote;
                    },
                    $tagStr
                );
            }
            $out .= $tagStr;
            $i = $tagEnd + 1;
        }

        return $out;
    }

    /**
     * Rewrite `.oldClass` selector tokens in CSS using `CssTokenizer` (never touching strings,
     * URLs, or declaration property values).
     *
     * @param array<string, string> $classRemap
     */
    private function remapCssClassSelectors(string $css, array $classRemap): string
    {
        $tokenizer = new CssTokenizer($css);
        return $this->remapCssBlock($tokenizer, $classRemap);
    }

    /**
     * @param array<string, string> $classRemap
     */
    private function remapCssBlock(CssTokenizer $tokenizer, array $classRemap): string
    {
        $out = '';
        while (($tok = $tokenizer->peek()) !== null) {
            $type = $tok['type'];
            if ($type === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                return $out;
            }
            if ($type === CssTokenizer::T_WS || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_CDO || $type === CssTokenizer::T_CDC) {
                $t = $tokenizer->next();
                if ($t !== null) {
                    $out .= $t['raw'];
                }
                continue;
            }
            if ($type === CssTokenizer::T_AT) {
                $atTok = $tokenizer->next();
                $atRaw = $atTok !== null ? $atTok['raw'] : '';
                $atName = $atTok !== null ? strtolower($atTok['value']) : '';
                [$preludeTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
                $preludeRaw = $this->joinTokensRaw($preludeTokens);
                if ($delim !== CssTokenizer::T_LBRACE) {
                    if ($delim === CssTokenizer::T_SEMI) {
                        $tokenizer->next();
                    }
                    $out .= $atRaw . $preludeRaw . ($delim === CssTokenizer::T_SEMI ? ';' : '');
                    continue;
                }
                $tokenizer->next();
                if ($atName === 'media' || $atName === 'supports' || $atName === 'layer' || $atName === 'container' || $atName === 'starting-style') {
                    $inner = $this->remapCssBlock($tokenizer, $classRemap);
                    $out .= $atRaw . $preludeRaw . '{' . $inner . '}';
                } else {
                    $body = $this->readBlockBodyRaw($tokenizer);
                    $out .= $atRaw . $preludeRaw . '{' . $body . '}';
                }
                continue;
            }

            [$selTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
            if ($delim !== CssTokenizer::T_LBRACE) {
                if ($delim === CssTokenizer::T_SEMI) {
                    $tokenizer->next();
                }
                $out .= $this->joinTokensRaw($selTokens) . ($delim === CssTokenizer::T_SEMI ? ';' : '');
                continue;
            }
            $tokenizer->next();
            $bodyRaw = $this->readBlockBodyRaw($tokenizer);
            $remappedSel = $this->remapSelectorTokens($selTokens, $classRemap);
            $out .= $remappedSel . '{' . $bodyRaw . '}';
        }
        return $out;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $selTokens
     * @param array<string, string>                                 $classRemap
     */
    private function remapSelectorTokens(array $selTokens, array $classRemap): string
    {
        $out = '';
        $cnt = count($selTokens);
        for ($i = 0; $i < $cnt; $i++) {
            if (
                $selTokens[$i]['type'] === CssTokenizer::T_DELIM
                && $selTokens[$i]['raw'] === '.'
                && $i + 1 < $cnt
                && $selTokens[$i + 1]['type'] === CssTokenizer::T_IDENT
            ) {
                $cls = $selTokens[$i + 1]['value'];
                $next = $classRemap[$cls] ?? null;
                if ($next !== null) {
                    $out .= '.' . $next;
                    $i++;
                    continue;
                }
            }
            $out .= $selTokens[$i]['raw'];
        }
        return $out;
    }

    /**
     * @return array<string, true>
     */
    private function extractClassNamesReferencedInCss(string $css): array
    {
        if (trim($css) === '') {
            return [];
        }
        $found = [];
        $tokenizer = new CssTokenizer($css);
        $this->collectReferencedClassesInCss($tokenizer, $found, false);
        return $found;
    }

    /**
     * @return array<string, true>
     */
    private function extractCombinatorReferencedClasses(string $css): array
    {
        if (trim($css) === '') {
            return [];
        }
        $found = [];
        $tokenizer = new CssTokenizer($css);
        $this->collectReferencedClassesInCss($tokenizer, $found, true);
        return $found;
    }

    /**
     * @param array<string, true> $found
     */
    private function collectReferencedClassesInCss(CssTokenizer $tokenizer, array &$found, bool $combinatorOnly): void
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
                [, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
                if ($delim !== CssTokenizer::T_LBRACE) {
                    if ($delim === CssTokenizer::T_SEMI) {
                        $tokenizer->next();
                    }
                    continue;
                }
                $tokenizer->next();
                if ($atName === 'media' || $atName === 'supports' || $atName === 'layer' || $atName === 'container' || $atName === 'starting-style') {
                    $this->collectReferencedClassesInCss($tokenizer, $found, $combinatorOnly);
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
            $this->readBlockBodyRaw($tokenizer);

            $rawSel = trim($this->joinTokensRaw($selTokens));
            if ($combinatorOnly && preg_match('/[\s>+~]/', $rawSel) !== 1) {
                continue;
            }
            $cnt = count($selTokens);
            for ($i = 0; $i < $cnt; $i++) {
                if (
                    $selTokens[$i]['type'] === CssTokenizer::T_DELIM
                    && $selTokens[$i]['raw'] === '.'
                    && $i + 1 < $cnt
                    && $selTokens[$i + 1]['type'] === CssTokenizer::T_IDENT
                ) {
                    $found[$selTokens[$i + 1]['value']] = true;
                    $i++;
                }
            }
        }
    }

    /**
     * @return list<array{0: string, 1: string}>
     */
    private function splitRawDeclarations(string $bodyRaw): array
    {
        $decls = [];
        $tokenizer = new CssTokenizer($bodyRaw);
        $cur = [];
        while (($tok = $tokenizer->next()) !== null) {
            if ($tok['type'] === CssTokenizer::T_SEMI) {
                $pair = $this->splitPropVal($cur);
                if ($pair !== null) {
                    $decls[] = $pair;
                }
                $cur = [];
                continue;
            }
            $cur[] = $tok;
        }
        if ($cur !== []) {
            $pair = $this->splitPropVal($cur);
            if ($pair !== null) {
                $decls[] = $pair;
            }
        }
        return $decls;
    }

    /**
     * @param list<array{type: string, raw: string, value: string}> $tokens
     * @return array{0: string, 1: string}|null
     */
    private function splitPropVal(array $tokens): ?array
    {
        $colon = -1;
        $paren = 0;
        for ($i = 0, $n = count($tokens); $i < $n; $i++) {
            $t = $tokens[$i]['type'];
            if ($t === CssTokenizer::T_LPAREN || $t === CssTokenizer::T_FUNCTION) {
                $paren++;
            } elseif ($t === CssTokenizer::T_RPAREN && $paren > 0) {
                $paren--;
            } elseif ($t === CssTokenizer::T_COLON && $paren === 0) {
                $colon = $i;
                break;
            }
        }
        if ($colon < 1) {
            return null;
        }
        $prop = trim($this->joinTokensRaw(array_slice($tokens, 0, $colon)));
        $val = trim($this->joinTokensRaw(array_slice($tokens, $colon + 1)));
        if ($prop === '' || $val === '') {
            return null;
        }
        return [$prop, $val];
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

    private function propertyFamily(string $prop): string
    {
        if (str_starts_with($prop, '--')) {
            return $prop;
        }
        if ($prop === 'padding' || str_starts_with($prop, 'padding-')) {
            return 'padding';
        }
        if ($prop === 'margin' || str_starts_with($prop, 'margin-')) {
            return 'margin';
        }
        if ($prop === 'border-radius' || preg_match('/^border-(?:top|bottom)-(?:left|right)-radius$/', $prop) === 1) {
            return 'border-radius';
        }
        if ($prop === 'border' || str_starts_with($prop, 'border-')) {
            return 'border';
        }
        if ($prop === 'top' || $prop === 'right' || $prop === 'bottom' || $prop === 'left' || $prop === 'inset' || str_starts_with($prop, 'inset-')) {
            return 'inset';
        }
        if ($prop === 'gap' || $prop === 'row-gap' || $prop === 'column-gap') {
            return 'gap';
        }
        if ($prop === 'overflow' || $prop === 'overflow-x' || $prop === 'overflow-y') {
            return 'overflow';
        }
        if ($prop === 'background' || str_starts_with($prop, 'background-')) {
            return 'background';
        }
        if ($prop === 'flex' || str_starts_with($prop, 'flex-')) {
            return 'flex';
        }
        if ($prop === 'outline' || str_starts_with($prop, 'outline-')) {
            return 'outline';
        }
        if ($prop === 'text-decoration' || str_starts_with($prop, 'text-decoration-')) {
            return 'text-decoration';
        }
        if ($prop === 'transition' || str_starts_with($prop, 'transition-')) {
            return 'transition';
        }
        if ($prop === 'animation' || str_starts_with($prop, 'animation-')) {
            return 'animation';
        }
        if (str_starts_with($prop, 'grid-column') || str_starts_with($prop, 'grid-row') || $prop === 'grid-area') {
            return 'grid-placement';
        }
        return $prop;
    }

    /**
     * @param array<string, array{keepSelf: bool, dropProps: array<string, true>, addUtils: list<string>, dropEntireClass: bool, renamedTo: string}> $classMutations
     */
    private function applyFactoredUtilitiesToHtml(string $html, array $classMutations): string
    {
        $len = strlen($html);
        $out = '';
        $i = 0;

        while ($i < $len) {
            $lt = strpos($html, '<', $i);
            if ($lt === false) {
                $out .= substr($html, $i);
                break;
            }
            if ($lt > $i) {
                $out .= substr($html, $i, $lt - $i);
            }
            if ($lt + 1 >= $len || $html[$lt + 1] === '/' || $html[$lt + 1] === '!' || $html[$lt + 1] === '?') {
                $gt = strpos($html, '>', $lt + 1);
                if ($gt === false) {
                    $out .= substr($html, $lt);
                    break;
                }
                $out .= substr($html, $lt, $gt - $lt + 1);
                $i = $gt + 1;
                continue;
            }
            $p = $lt + 1;
            $tagEnd = -1;
            while ($p < $len) {
                $ch = $html[$p];
                if ($ch === '"' || $ch === "'") {
                    $qEnd = strpos($html, $ch, $p + 1);
                    if ($qEnd === false) {
                        break;
                    }
                    $p = $qEnd + 1;
                    continue;
                }
                if ($ch === '>') {
                    $tagEnd = $p;
                    break;
                }
                $p++;
            }
            if ($tagEnd === -1) {
                $out .= substr($html, $lt);
                break;
            }
            $tagStr = substr($html, $lt, $tagEnd - $lt + 1);
            if (stripos($tagStr, 'class') !== false) {
                $tagStr = (string) preg_replace_callback(
                    '/(\sclass\s*=\s*)(?:"([^"]*)"|\'([^\']*)\')/i',
                    static function (array $m) use ($classMutations): string {
                        $quote = str_contains($m[0], '"') ? '"' : "'";
                        $rawClasses = $quote === '"' ? ($m[2] ?? '') : ($m[3] ?? '');
                        $tokens = preg_split('/\s+/', trim($rawClasses)) ?: [];
                        $mapped = [];
                        $seen = [];
                        foreach ($tokens as $tok) {
                            if ($tok === '') {
                                continue;
                            }
                            if (isset($classMutations[$tok])) {
                                $mut = $classMutations[$tok];
                                foreach ($mut['addUtils'] as $u) {
                                    if (!isset($seen[$u])) {
                                        $seen[$u] = true;
                                        $mapped[] = $u;
                                    }
                                }
                                if (!$mut['dropEntireClass']) {
                                    $targetTok = $mut['renamedTo'];
                                    if (!isset($seen[$targetTok])) {
                                        $seen[$targetTok] = true;
                                        $mapped[] = $targetTok;
                                    }
                                }
                            } elseif (!isset($seen[$tok])) {
                                $seen[$tok] = true;
                                $mapped[] = $tok;
                            }
                        }
                        return $m[1] . $quote . implode(' ', $mapped) . $quote;
                    },
                    $tagStr
                );
            }
            $out .= $tagStr;
            $i = $tagEnd + 1;
        }
        return $out;
    }

    /**
     * @param array<string, array{keepSelf: bool, dropProps: array<string, true>, addUtils: list<string>, dropEntireClass: bool, renamedTo: string}> $classMutations
     */
    private function applyFactoredUtilitiesToCss(string $dialectCss, array $classMutations): string
    {
        $tokenizer = new CssTokenizer($dialectCss);
        return trim($this->filterFactoredCssBlock($tokenizer, false, $classMutations));
    }

    /**
     * @param array<string, array{keepSelf: bool, dropProps: array<string, true>, addUtils: list<string>, dropEntireClass: bool, renamedTo: string}> $classMutations
     */
    private function filterFactoredCssBlock(CssTokenizer $tokenizer, bool $insideMedia, array $classMutations): string
    {
        $out = [];
        while (($tok = $tokenizer->peek()) !== null) {
            $type = $tok['type'];
            if ($type === CssTokenizer::T_RBRACE) {
                $tokenizer->next();
                break;
            }
            if ($type === CssTokenizer::T_WS || $type === CssTokenizer::T_SEMI || $type === CssTokenizer::T_CDO || $type === CssTokenizer::T_CDC) {
                $tokenizer->next();
                continue;
            }
            if ($type === CssTokenizer::T_AT) {
                $atTok = $tokenizer->next();
                $atRaw = $atTok !== null ? $atTok['raw'] : '';
                $atName = $atTok !== null ? strtolower($atTok['value']) : '';
                [$preludeTokens, $delim] = $this->readTokensUntilBlockOrSemi($tokenizer);
                $preludeRaw = trim($this->joinTokensRaw($preludeTokens));
                if ($delim !== CssTokenizer::T_LBRACE) {
                    if ($delim === CssTokenizer::T_SEMI) {
                        $tokenizer->next();
                    }
                    $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . ';';
                    continue;
                }
                $tokenizer->next();
                if ($atName === 'media') {
                    $inner = trim($this->filterFactoredCssBlock($tokenizer, true, $classMutations));
                    if ($inner !== '') {
                        $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . '{' . $inner . '}';
                    }
                } else {
                    $body = $this->readBlockBodyRaw($tokenizer);
                    $out[] = $atRaw . ($preludeRaw !== '' ? ' ' . $preludeRaw : '') . '{' . trim($body) . '}';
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
            $bodyRaw = $this->readBlockBodyRaw($tokenizer);
            $selRaw = trim($this->joinTokensRaw($selTokens));

            $m = [];
            if (!$insideMedia && preg_match('/^\.([a-zA-Z_-][a-zA-Z0-9_-]*)$/', $selRaw, $m) === 1 && isset($classMutations[$m[1]])) {
                $mut = $classMutations[$m[1]];
                if ($mut['dropEntireClass'] || !$mut['keepSelf']) {
                    continue;
                }
                $canonDecls = $this->canonicalizer->canonicalizeDeclarationBlock($bodyRaw);
                foreach (array_keys($mut['dropProps']) as $dp) {
                    unset($canonDecls[$dp]);
                }
                $nextBody = $this->canonicalizer->formatCanonicalDeclarations($canonDecls);
                if ($nextBody !== '') {
                    $out[] = '.' . $mut['renamedTo'] . '{' . $nextBody . '}';
                }
                continue;
            }

            // Also rename any pseudo/media rules belonging to a factored & renamed class
            $leadM = [];
            if (preg_match('/^\.([a-zA-Z_-][a-zA-Z0-9_-]*)(.*)$/', $selRaw, $leadM) === 1 && isset($classMutations[$leadM[1]])) {
                $mut = $classMutations[$leadM[1]];
                if ($mut['dropEntireClass']) {
                    continue;
                }
                $out[] = '.' . $mut['renamedTo'] . $leadM[2] . '{' . trim($bodyRaw) . '}';
                continue;
            }

            $out[] = $selRaw . '{' . trim($bodyRaw) . '}';
        }
        return implode("\n", $out);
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
}
