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

    $postId = (int) $post->ID;
    $undoResult = $service->undo($postId);
    $deleted = wp_delete_post($postId, true);

    $cleaned[] = [
        'postId' => $postId,
        'title' => $post->post_title,
        'undoSuccess' => $undoResult->success,
        'undoErrorCode' => $undoResult->errorCode,
        'undoCounts' => $undoResult->counts,
        'deleted' => $deleted !== false && $deleted !== null,
    ];
}

$selectorStats = ohc_live_inspect_selectors($runtime, $selectorPrefix);

ohc_live_emit_json([
    'ok' => true,
    'titlePrefix' => $titlePrefix,
    'selectorPrefix' => $selectorPrefix,
    'cleanedCount' => count($cleaned),
    'posts' => $cleaned,
    'remainingSelectorsCount' => $selectorStats['matchingCount'],
    'remainingSelectorsSample' => array_slice($selectorStats['matchingNames'], 0, 50),
    'totalStoreSelectors' => $selectorStats['total'],
]);
