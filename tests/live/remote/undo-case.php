<?php

require_once __DIR__ . '/bootstrap.php';

$postId = isset($args[0]) ? (int) $args[0] : 0;
$prefix = isset($args[1]) && is_string($args[1]) && $args[1] !== '' ? $args[1] : 'ohc-';

if ($postId < 1) {
    ohc_live_emit_json([
        'ok' => false,
        'error' => 'Invalid post ID for undo.',
    ]);
    exit(1);
}

$post = get_post($postId);
if (!$post || strpos((string) $post->post_title, 'zz-converter-test-') !== 0) {
    ohc_live_emit_json([
        'ok' => false,
        'error' => 'Refusing to undo non-test post ID ' . $postId,
    ]);
    exit(1);
}

['runtime' => $runtime, 'service' => $service] = ohc_live_create_service();

$undoResult = $service->undo($postId);
$treeAfter = $runtime->readTree($postId);
$treeHasMarkerAfter = ohc_live_tree_has_marker($treeAfter);
$rootChildrenCount = (is_array($treeAfter) && is_array($treeAfter['root']['children'] ?? null))
    ? count($treeAfter['root']['children'])
    : 0;

$selectorStats = ohc_live_inspect_selectors($runtime, $prefix);

ohc_live_emit_json([
    'ok' => $undoResult->success && !$treeHasMarkerAfter,
    'postId' => $postId,
    'postTitle' => (string) $post->post_title,
    'undoResult' => $undoResult->toArray(),
    'treeHasMarkerAfter' => $treeHasMarkerAfter,
    'treeRootChildrenAfter' => $rootChildrenCount,
    'prefix' => $prefix,
    'remainingSelectorsCount' => $selectorStats['matchingCount'],
    'remainingSelectorsSample' => array_slice($selectorStats['matchingNames'], 0, 20),
    'totalStoreSelectors' => $selectorStats['total'],
]);
