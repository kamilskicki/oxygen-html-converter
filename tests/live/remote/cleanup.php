<?php

require_once __DIR__ . '/bootstrap.php';

$titlePrefix = isset($args[0]) && is_string($args[0]) && $args[0] !== '' ? $args[0] : 'zz-converter-test-';
$selectorPrefix = isset($args[1]) && is_string($args[1]) && $args[1] !== '' ? $args[1] : 'ohc-';

if (strpos($titlePrefix, 'zz-converter-test-') !== 0) {
    ohc_live_emit_json([
        'ok' => false,
        'error' => 'Refusing cleanup for unsafe title prefix: ' . $titlePrefix,
    ]);
    exit(1);
}

['runtime' => $runtime, 'service' => $service] = ohc_live_create_service();

$posts = get_posts([
    'post_type' => ['page', 'post'],
    'post_status' => ['publish', 'draft', 'pending', 'private', 'future', 'trash'],
    'posts_per_page' => -1,
    'orderby' => 'ID',
    'order' => 'DESC',
]);

$cleaned = [];
foreach ($posts as $post) {
    if (!$post instanceof WP_Post) {
        continue;
    }
    if (strpos($post->post_title, $titlePrefix) !== 0) {
        continue;
    }
    // Never delete benchmark evidence pages unless explicitly targeted by a bench prefix.
    if (
        strpos($titlePrefix, 'zz-converter-test-bench-') !== 0 &&
        strpos($post->post_title, 'zz-converter-test-bench-') === 0
    ) {
        continue;
    }

    $postId = (int) $post->ID;
    $deleted = wp_delete_post($postId, true);

    $cleaned[] = [
        'postId' => $postId,
        'title' => $post->post_title,
        'deleted' => $deleted !== false && $deleted !== null,
    ];
}

// After all test posts are gone, force-remove any remaining selectors/variables with the test prefix.
$forceRemovedSelectors = 0;
$forceRemovedVariables = 0;
$store = $runtime->readDesignStore();
$keptSelectors = [];
foreach ($store['selectors'] as $rec) {
    if (is_array($rec) && ohc_live_selector_matches_prefix($rec, $selectorPrefix)) {
        $forceRemovedSelectors++;
        continue;
    }
    $keptSelectors[] = $rec;
}
if ($forceRemovedSelectors > 0) {
    $runtime->saveSelectors($keptSelectors, $store['selectorCollections']);
}

$keptVariables = [];
foreach ($store['variables'] as $rec) {
    $cssName = is_array($rec) ? (string) ($rec['cssVariableName'] ?? ($rec['name'] ?? '')) : '';
    $normalized = ltrim($cssName, '-');
    if ($selectorPrefix !== '' && strpos($normalized, $selectorPrefix) === 0) {
        $forceRemovedVariables++;
        continue;
    }
    $keptVariables[] = $rec;
}
if ($forceRemovedVariables > 0) {
    $runtime->saveVariables($keptVariables, $store['variableCollections']);
}

// Also remove matching selector-registry entries created by test imports.
if (class_exists(\OxyHtmlConverter\Import\ImportJournal::class)) {
    $journal = new \OxyHtmlConverter\Import\ImportJournal();
    $reg = $journal->readSelectorRegistry();
    $removedReg = [];
    foreach (array_keys($reg) as $selName) {
        $nameStr = (string) $selName;
        if (
            $selectorPrefix !== '' && (
                strpos($nameStr, $selectorPrefix) === 0 ||
                strpos($nameStr, '@keyframes ' . $selectorPrefix) === 0
            )
        ) {
            $removedReg[] = $nameStr;
        }
    }
    if ($removedReg !== []) {
        $journal->removeSelectorsFromRegistry($removedReg);
    }
}

if ($forceRemovedSelectors > 0 || $forceRemovedVariables > 0 || count($cleaned) > 0) {
    $runtime->regenerateCss(0);
}

$selectorStats = ohc_live_inspect_selectors($runtime, $selectorPrefix);

ohc_live_emit_json([
    'ok' => true,
    'titlePrefix' => $titlePrefix,
    'selectorPrefix' => $selectorPrefix,
    'cleanedCount' => count($cleaned),
    'posts' => $cleaned,
    'forceRemovedSelectors' => $forceRemovedSelectors,
    'forceRemovedVariables' => $forceRemovedVariables,
    'remainingSelectorsCount' => $selectorStats['matchingCount'],
    'remainingSelectorsSample' => array_slice($selectorStats['matchingNames'], 0, 50),
    'totalStoreSelectors' => $selectorStats['total'],
    'remainingVariablesCount' => $selectorStats['matchingVariablesCount'],
    'remainingVariablesSample' => array_slice($selectorStats['matchingVariableNames'], 0, 50),
    'totalStoreVariables' => $selectorStats['totalVariables'],
]);
