<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use InvalidArgumentException;
use RuntimeException;

/**
 * Per-post one-level import journal storing the pre-import snapshot, inserted
 * element IDs, timestamp, and plugin version.
 *
 * Stored in post meta `_ohc_import_journal` (never autoloaded). When the
 * serialized design-store snapshot exceeds the inline cap, it is offloaded to
 * a dedicated, transient-free, non-autoloaded option keyed by post ID and
 * referenced from post meta.
 */
final class ImportJournal
{
    public const META_KEY = '_ohc_import_journal';
    public const SNAPSHOT_OPTION_PREFIX = 'ohc_import_snapshot_';
    public const DEFAULT_INLINE_SNAPSHOT_CAP_BYTES = 131072; // 128 KiB
    public const SCHEMA_VERSION = 1;

    private int $inlineSnapshotCapBytes;

    public function __construct(int $inlineSnapshotCapBytes = self::DEFAULT_INLINE_SNAPSHOT_CAP_BYTES)
    {
        if ($inlineSnapshotCapBytes < 1) {
            throw new InvalidArgumentException(
                esc_html__('Inline snapshot cap must be a positive integer.', 'oxygen-html-converter')
            );
        }

        $this->inlineSnapshotCapBytes = $inlineSnapshotCapBytes;
    }

    /**
     * Persist a journal record for a post.
     *
     * @param int                  $postId Post ID.
     * @param array<string, mixed> $record Journal record including `snapshot`.
     */
    public function save(int $postId, array $record): void
    {
        if ($postId < 1) {
            throw new InvalidArgumentException(
                esc_html__('Journal post ID must be a positive integer.', 'oxygen-html-converter')
            );
        }

        $snapshot = isset($record['snapshot']) && is_array($record['snapshot'])
            ? $record['snapshot']
            : ['tree' => null, 'designStore' => [], 'designStoreOption' => null];

        $optionKey = self::snapshotOptionKey($postId);
        $designStore = isset($snapshot['designStore']) && is_array($snapshot['designStore'])
            ? $snapshot['designStore']
            : null;

        if ($designStore !== null) {
            $encodedDesignStore = wp_json_encode($designStore);
            if (!is_string($encodedDesignStore)) {
                throw new RuntimeException(
                    esc_html__('Failed to encode design-store snapshot for import journal.', 'oxygen-html-converter')
                );
            }

            if (strlen($encodedDesignStore) > $this->inlineSnapshotCapBytes) {
                if (function_exists('update_option')) {
                    update_option($optionKey, $encodedDesignStore, false);
                }
                $snapshot['designStore'] = null;
                $snapshot['designStoreOption'] = $optionKey;
            } else {
                if (function_exists('delete_option')) {
                    delete_option($optionKey);
                }
                $snapshot['designStore'] = $designStore;
                $snapshot['designStoreOption'] = null;
            }
        }

        unset($snapshot['designStoreMissing']);

        $insertedIds = [];
        if (isset($record['insertedElementIds']) && is_array($record['insertedElementIds'])) {
            foreach ($record['insertedElementIds'] as $id) {
                $intId = (int) $id;
                if ($intId > 0) {
                    $insertedIds[$intId] = $intId;
                }
            }
        }

        $cssCodeElementId = isset($record['cssCodeElementId']) && is_int($record['cssCodeElementId']) && $record['cssCodeElementId'] > 0
            ? $record['cssCodeElementId']
            : null;

        $normalized = [
            'version' => self::SCHEMA_VERSION,
            'postId' => $postId,
            'timestamp' => isset($record['timestamp']) && is_int($record['timestamp']) ? $record['timestamp'] : time(),
            'pluginVersion' => isset($record['pluginVersion']) && is_string($record['pluginVersion']) && $record['pluginVersion'] !== ''
                ? $record['pluginVersion']
                : $this->currentPluginVersion(),
            'insertedElementIds' => array_values($insertedIds),
            'cssCodeElementId' => $cssCodeElementId,
            'createdByImport' => !empty($record['createdByImport']),
            'snapshot' => [
                'tree' => isset($snapshot['tree']) && is_array($snapshot['tree']) ? $snapshot['tree'] : null,
                'designStore' => $snapshot['designStore'] ?? null,
                'designStoreOption' => isset($snapshot['designStoreOption']) && is_string($snapshot['designStoreOption'])
                    ? $snapshot['designStoreOption']
                    : null,
            ],
        ];

        $encodedRecord = wp_json_encode($normalized);
        if (!is_string($encodedRecord)) {
            throw new RuntimeException(
                esc_html__('Failed to encode import journal record.', 'oxygen-html-converter')
            );
        }

        if (function_exists('update_post_meta')) {
            update_post_meta($postId, self::META_KEY, wp_slash($encodedRecord));
        }
    }

    /**
     * Read and hydrate the journal record for a post (including any offloaded design-store snapshot).
     *
     * @return array<string, mixed>|null
     */
    public function read(int $postId): ?array
    {
        if ($postId < 1 || !function_exists('get_post_meta')) {
            return null;
        }

        $raw = get_post_meta($postId, self::META_KEY, true);
        $record = $this->decodeStoredRecord($raw);
        if ($record === null || empty($record['version'])) {
            return null;
        }

        if (isset($record['snapshot']) && is_array($record['snapshot'])) {
            $optionKey = $record['snapshot']['designStoreOption'] ?? null;
            if (is_string($optionKey) && $optionKey !== '') {
                $offloaded = function_exists('get_option') ? get_option($optionKey, null) : null;
                $decodedStore = $this->decodeStoredRecord($offloaded);
                if ($decodedStore !== null) {
                    $record['snapshot']['designStore'] = $decodedStore;
                    $record['snapshot']['designStoreMissing'] = false;
                } else {
                    $record['snapshot']['designStore'] = null;
                    $record['snapshot']['designStoreMissing'] = true;
                }
            } else {
                $record['snapshot']['designStoreMissing'] = !is_array($record['snapshot']['designStore'] ?? null);
            }
        }

        return $record;
    }

    /**
     * Return all element IDs previously inserted by our importer for this post.
     *
     * @return list<int>
     */
    public function previousInsertedElementIds(int $postId): array
    {
        $record = $this->read($postId);
        if ($record === null) {
            return [];
        }

        $ids = [];
        if (isset($record['insertedElementIds']) && is_array($record['insertedElementIds'])) {
            foreach ($record['insertedElementIds'] as $id) {
                $intId = (int) $id;
                if ($intId > 0) {
                    $ids[$intId] = $intId;
                }
            }
        }

        if (isset($record['cssCodeElementId']) && is_int($record['cssCodeElementId']) && $record['cssCodeElementId'] > 0) {
            $ids[$record['cssCodeElementId']] = $record['cssCodeElementId'];
        }

        return array_values($ids);
    }

    /**
     * Delete the journal post meta and any offloaded design-store option for a post.
     */
    public function delete(int $postId): void
    {
        if ($postId < 1) {
            return;
        }

        if (function_exists('delete_post_meta')) {
            delete_post_meta($postId, self::META_KEY);
        }

        if (function_exists('delete_option')) {
            delete_option(self::snapshotOptionKey($postId));
        }
    }

    public static function snapshotOptionKey(int $postId): string
    {
        return self::SNAPSHOT_OPTION_PREFIX . $postId;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function decodeStoredRecord(mixed $raw): ?array
    {
        if (is_array($raw)) {
            return $raw;
        }

        if (!is_string($raw) || trim($raw) === '') {
            return null;
        }

        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            return $decoded;
        }

        $unslashed = json_decode(stripslashes($raw), true);

        return is_array($unslashed) ? $unslashed : null;
    }

    private function currentPluginVersion(): string
    {
        if (defined('OXY_HTML_CONVERTER_VERSION')) {
            return (string) OXY_HTML_CONVERTER_VERSION;
        }

        return 'dev';
    }
}
