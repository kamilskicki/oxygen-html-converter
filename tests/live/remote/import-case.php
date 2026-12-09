<?php

require_once __DIR__ . '/bootstrap.php';

use OxyHtmlConverter\Import\DialectPayload;
use OxyHtmlConverter\Import\ImportTarget;

$payloadPath = isset($args[0]) && is_string($args[0]) ? $args[0] : '';
if ($payloadPath === '' || !is_file($payloadPath)) {
    ohc_live_emit_json([
        'ok' => false,
        'error' => 'Payload file not found: ' . $payloadPath,
    ]);
    exit(1);
}

$raw = file_get_contents($payloadPath);
$data = is_string($raw) ? json_decode($raw, true) : null;
if (!is_array($data)) {
    ohc_live_emit_json([
        'ok' => false,
        'error' => 'Failed to decode JSON payload from ' . $payloadPath,
    ]);
    exit(1);
}

$title = isset($data['title']) && is_string($data['title']) ? trim($data['title']) : '';
if (strpos($title, 'zz-converter-test-') !== 0) {
    ohc_live_emit_json([
        'ok' => false,
        'error' => 'Refusing to create post without zz-converter-test- title prefix: ' . $title,
    ]);
    exit(1);
}

['runtime' => $runtime, 'service' => $service] = ohc_live_create_service();

try {
    $payload = DialectPayload::fromArray([
        'html' => (string) ($data['html'] ?? ''),
        'css' => (string) ($data['css'] ?? ''),
        'leftoverCss' => (string) ($data['leftoverCss'] ?? ''),
        'report' => is_array($data['report'] ?? null) ? $data['report'] : [],
    ]);
} catch (Throwable $e) {
    ohc_live_emit_json([
        'ok' => false,
        'error' => 'Payload validation failed: ' . $e->getMessage(),
    ]);
    exit(1);
}

$target = ImportTarget::createDraft($title, 'page');
$prefix = isset($data['prefix']) && is_string($data['prefix']) && trim($data['prefix']) !== ''
    ? trim($data['prefix'])
    : 'ohc-';
$options = [
    'replace' => false,
    'prefix' => $prefix,
];
if (isset($data['collection']) && is_string($data['collection']) && trim($data['collection']) !== '') {
    $options['collection'] = trim($data['collection']);
}

$result = $service->import($payload, $target, $options);
$resultArr = $result->toArray();

$permalink = '';
$publishError = null;
$cssFiles = [
    'postCssBytes' => null,
    'postDefaultsCssBytes' => null,
    'selectorsCssBytes' => null,
];

if ($result->success && $result->postId !== null) {
    $updated = wp_update_post([
        'ID' => $result->postId,
        'post_status' => 'publish',
    ], true);

    if ($updated instanceof WP_Error) {
        $publishError = $updated->get_error_message();
    } else {
        $runtime->regenerateCss($result->postId);
    }

    $permalink = (string) get_permalink($result->postId);
    $resultArr['viewUrl'] = $permalink;
    $cssFiles = ohc_live_post_css_metrics($result->postId);
}

ohc_live_emit_json([
    'ok' => $result->success && $publishError === null,
    'result' => $resultArr,
    'permalink' => $permalink,
    'publishError' => $publishError,
    'cssFiles' => $cssFiles,
]);
