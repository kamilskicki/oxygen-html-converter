<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use InvalidArgumentException;
use RuntimeException;

/**
 * Per-post diff-based import journal for targeted replace, undo, and crash recovery.
 *
 * Persisted storage keys (for uninstaller cleanup):
 * - Post meta: `_ohc_import_journal` (one-level diff journal per post, never autoloaded)
 * - Option: `ohc_import_pending` (non-autoloaded map of in-flight imports for crash recovery)
 * - Option: `ohc_selector_registry` (non-autoloaded map of plugin-created selector creation signatures)
 * - Option: `ohc_variable_registry` (non-autoloaded map of plugin-created variable creation signatures)
 * - Option: `ohc_cleanup_snapshot` (non-autoloaded snapshot of the last unused-class cleanup run)
 * - Legacy option prefix: `ohc_import_snapshot_<postId>` (cleaned on save/delete/uninstall)
 */
final class ImportJournal
{
    public const META_KEY = '_ohc_import_journal';
    public const PENDING_OPTION_KEY = 'ohc_import_pending';
    public const SELECTOR_REGISTRY_OPTION_KEY = 'ohc_selector_registry';
    public const VARIABLE_REGISTRY_OPTION_KEY = 'ohc_variable_registry';
    public const CLEANUP_SNAPSHOT_OPTION_KEY = 'ohc_cleanup_snapshot';
    public const LEGACY_SNAPSHOT_OPTION_PREFIX = 'ohc_import_snapshot_';
    public const DEFAULT_MAX_JOURNAL_BYTES = 262144; // 256 KiB
    public const DEFAULT_MAX_REGISTRY_ENTRIES = 0; // 0 = unlimited (sharded O(delta) store)
    public const SCHEMA_VERSION = 2;

    public const STATUS_PENDING = 'pending';
    public const STATUS_COMPLETED = 'completed';

    private int $maxJournalBytes;
    private int $maxRegistryEntries;
    private StyleRegistryStore $registryStore;

    public function __construct(
        int $maxJournalBytes = self::DEFAULT_MAX_JOURNAL_BYTES,
        int $maxRegistryEntries = self::DEFAULT_MAX_REGISTRY_ENTRIES,
        ?StyleRegistryStore $registryStore = null
    ) {
        if ($maxJournalBytes < 1) {
            throw new InvalidArgumentException(esc_html__('Journal byte limit must be a positive integer.', 'oxygen-html-converter'));
        }
        if ($maxRegistryEntries < 0) {
            throw new InvalidArgumentException(esc_html__('Registry entry limit must be a non-negative integer.', 'oxygen-html-converter'));
        }
        $this->maxJournalBytes = $maxJournalBytes;
        $this->maxRegistryEntries = $maxRegistryEntries;
        $this->registryStore = $registryStore ?? new StyleRegistryStore();
    }

    public function maxRegistryEntries(): int
    {
        return $this->maxRegistryEntries;
    }

    public function isUncapped(): bool
    {
        return $this->maxRegistryEntries === 0;
    }

    public function registryStore(): StyleRegistryStore
    {
        return $this->registryStore;
    }

    /**
     * Register WordPress lifecycle hooks to clean up journal metadata and options on post deletion.
     */
    public static function registerHooks(): void
    {
        if (function_exists('add_action')) {
            add_action('before_delete_post', [self::class, 'handleBeforeDeletePost']);
        }
    }

    public static function handleBeforeDeletePost(int $postId): void
    {
        (new self())->delete($postId);
    }

    /**
     * Write a crash-safety pending entry BEFORE calling Oxygen's importer, preserving
     * any previous completed journal inside `previousCompleted`.
     *
     * @param array<string, mixed>|null $previousCompleted
     */
    public function savePending(
        int $postId,
        string $importId,
        ?int $createdDraftId,
        bool $hadTreeBefore,
        ?array $previousCompleted = null
    ): void {
        $this->assertValidPostId($postId);

        $timestamp = time();
        $this->writePostMeta($postId, [
            'version' => self::SCHEMA_VERSION,
            'status' => self::STATUS_PENDING,
            'importId' => $importId,
            'postId' => $postId,
            'createdDraftId' => $createdDraftId,
            'hadTreeBefore' => $hadTreeBefore,
            'timestamp' => $timestamp,
            'pluginVersion' => $this->currentPluginVersion(),
            'previousCompleted' => $previousCompleted,
        ]);

        $pendingMap = $this->readPendingEntries();
        $pendingMap[$postId] = [
            'importId' => $importId,
            'postId' => $postId,
            'createdDraftId' => $createdDraftId,
            'hadTreeBefore' => $hadTreeBefore,
            'timestamp' => $timestamp,
        ];
        $this->writePendingMap($pendingMap);
    }

    /**
     * Finalise and persist a completed diff journal record for a post.
     *
     * @param array<string, mixed> $record
     */
    public function saveCompleted(int $postId, array $record): void
    {
        $this->assertValidPostId($postId);

        $this->writePostMeta($postId, [
            'version' => self::SCHEMA_VERSION,
            'status' => self::STATUS_COMPLETED,
            'importId' => is_string($record['importId'] ?? null) ? $record['importId'] : '',
            'postId' => $postId,
            'timestamp' => is_int($record['timestamp'] ?? null) ? $record['timestamp'] : time(),
            'pluginVersion' => is_string($record['pluginVersion'] ?? null) && $record['pluginVersion'] !== ''
                ? $record['pluginVersion']
                : $this->currentPluginVersion(),
            'createdByImport' => !empty($record['createdByImport']),
            'hadTreeBefore' => !empty($record['hadTreeBefore']),
            'cssCodeElementId' => is_int($record['cssCodeElementId'] ?? null) && $record['cssCodeElementId'] > 0
                ? $record['cssCodeElementId']
                : null,
            'subtreeHash' => is_string($record['subtreeHash'] ?? null) && $record['subtreeHash'] !== ''
                ? $record['subtreeHash']
                : null,
            'parentId' => is_int($record['parentId'] ?? null) && $record['parentId'] > 0 ? $record['parentId'] : null,
            'position' => is_int($record['position'] ?? null) && $record['position'] >= 0 ? $record['position'] : null,
            'createdSelectors' => $this->normalizeCreatedRecords($record['createdSelectors'] ?? []),
            'usedSelectors' => $this->normalizeUsedRecords($record['usedSelectors'] ?? []),
            'overwrittenSelectors' => $this->normalizeOverwrittenRecords($record['overwrittenSelectors'] ?? []),
            'createdSelectorCollections' => $this->normalizeStringList($record['createdSelectorCollections'] ?? []),
            'createdVariables' => $this->normalizeCreatedRecords($record['createdVariables'] ?? []),
            'usedVariables' => $this->normalizeUsedRecords($record['usedVariables'] ?? []),
            'overwrittenVariables' => $this->normalizeOverwrittenRecords($record['overwrittenVariables'] ?? []),
            'createdVariableCollections' => $this->normalizeStringList($record['createdVariableCollections'] ?? []),
            'legacyPageStylesSnapshot' => is_string($record['legacyPageStylesSnapshot'] ?? null) && $record['legacyPageStylesSnapshot'] !== ''
                ? $record['legacyPageStylesSnapshot']
                : null,
        ]);

        $this->clearPendingEntry($postId);
        if (function_exists('delete_option')) {
            delete_option(self::legacySnapshotOptionKey($postId));
        }
    }

    /**
     * @return array<string, mixed>|null
     */
    public function read(int $postId): ?array
    {
        if ($postId < 1 || !function_exists('get_post_meta')) {
            return null;
        }
        $record = $this->decodeStoredRecord(get_post_meta($postId, self::META_KEY, true));
        return ($record !== null && !empty($record['version'])) ? $record : null;
    }

    /**
     * Read all completed per-post import journals across the site in bounded chunks.
     *
     * @return array<int, array<string, mixed>> Map of post ID => completed journal record.
     */
    public function readAllCompleted(): array
    {
        $completed = [];

        global $wpdb;
        if (is_object($wpdb) && isset($wpdb->postmeta) && method_exists($wpdb, 'prepare') && method_exists($wpdb, 'get_results')) {
            $chunkSize = 100;
            $lastMetaId = 0;

            while (true) {
                // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Chunked bounded-memory scan of plugin import journals.
                $rows = $wpdb->get_results(
                    $wpdb->prepare(
                        "SELECT meta_id, post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_id > %d ORDER BY meta_id ASC LIMIT %d",
                        self::META_KEY,
                        $lastMetaId,
                        $chunkSize
                    ),
                    'ARRAY_A'
                );

                if (!is_array($rows) || $rows === []) {
                    break;
                }

                foreach ($rows as $row) {
                    if (!is_array($row)) {
                        continue;
                    }
                    $metaId = isset($row['meta_id']) ? (int) $row['meta_id'] : 0;
                    if ($metaId > $lastMetaId) {
                        $lastMetaId = $metaId;
                    }
                    $postId = isset($row['post_id']) ? (int) $row['post_id'] : 0;
                    if ($postId < 1) {
                        continue;
                    }
                    $decoded = $this->decodeStoredRecord($row['meta_value'] ?? null);
                    if ($decoded !== null && !empty($decoded['version']) && ($decoded['status'] ?? '') === self::STATUS_COMPLETED) {
                        $completed[$postId] = $decoded;
                    }
                }

                if (count($rows) < $chunkSize) {
                    break;
                }
            }

            return $completed;
        }

        if (isset($GLOBALS['__wp_post_meta']) && is_array($GLOBALS['__wp_post_meta'])) {
            foreach ($GLOBALS['__wp_post_meta'] as $rawPostId => $meta) {
                if (!is_numeric($rawPostId) || !is_array($meta) || !array_key_exists(self::META_KEY, $meta)) {
                    continue;
                }
                $postId = (int) $rawPostId;
                if ($postId < 1) {
                    continue;
                }
                $decoded = $this->decodeStoredRecord($meta[self::META_KEY]);
                if ($decoded !== null && !empty($decoded['version']) && ($decoded['status'] ?? '') === self::STATUS_COMPLETED) {
                    $completed[$postId] = $decoded;
                }
            }
        }

        return $completed;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public function readPendingEntries(): array
    {
        if (!function_exists('get_option')) {
            return [];
        }
        $decoded = $this->decodeStoredRecord(get_option(self::PENDING_OPTION_KEY, null));
        if ($decoded === null) {
            return [];
        }

        $entries = [];
        foreach ($decoded as $key => $entry) {
            $postId = (int) $key;
            if ($postId > 0 && is_array($entry) && is_string($entry['importId'] ?? null)) {
                $entries[$postId] = $entry;
            }
        }
        return $entries;
    }

    public function clearPendingEntry(int $postId): void
    {
        $entries = $this->readPendingEntries();
        if (!array_key_exists($postId, $entries)) {
            return;
        }
        unset($entries[$postId]);
        $this->writePendingMap($entries);
    }

    /**
     * Fetch ONLY the requested selector registry entries in O(delta) when uncapped.
     *
     * @param list<string> $names
     * @return array<string, array{id: string, hash: string, cssHash: string, createdByPostId?: int}>
     */
    public function readSelectorRegistryEntries(array $names): array
    {
        if ($names === []) {
            return [];
        }
        if ($this->maxRegistryEntries === 0) {
            $raw = $this->registryStore->getEntries(StyleRegistryStore::KIND_SELECTOR, $names);
            return $this->formatSelectorRegistryMap($raw);
        }
        $all = $this->readSelectorRegistry();
        $out = [];
        foreach ($names as $name) {
            if (isset($all[$name])) {
                $out[$name] = $all[$name];
            }
        }
        return $out;
    }

    /**
     * Read the site-wide registry of plugin-created selector creation signatures.
     * Keyed by selector name (`ohc-...`), storing creation `id`, `hash` (design-store
     * record hash at creation), `cssHash` (server-computed payload CSS signature, or ''
     * when unavailable), and optional `createdByPostId`.
     *
     * @return array<string, array{id: string, hash: string, cssHash: string, createdByPostId?: int}>
     */
    public function readSelectorRegistry(): array
    {
        if ($this->maxRegistryEntries === 0) {
            return $this->formatSelectorRegistryMap($this->registryStore->readAll(StyleRegistryStore::KIND_SELECTOR));
        }

        if (!function_exists('get_option')) {
            return [];
        }
        $this->ensureOptionNonAutoloaded(self::SELECTOR_REGISTRY_OPTION_KEY);
        $decoded = $this->decodeStoredRecord(get_option(self::SELECTOR_REGISTRY_OPTION_KEY, null));
        if ($decoded === null) {
            return [];
        }

        return $this->formatSelectorRegistryMap($decoded);
    }

    /**
     * Record or update creation signatures for selectors created/updated by this plugin.
     *
     * @param array<string, array{id: string, hash: string, cssHash: string, createdByPostId?: int}> $entries
     * @return int Number of oldest entries evicted because the registry exceeded `maxRegistryEntries`.
     */
    public function recordSelectorsInRegistry(array $entries): int
    {
        if ($entries === []) {
            return 0;
        }
        if ($this->maxRegistryEntries === 0) {
            $keys = array_values(array_filter(array_keys($entries), static fn (string $k): bool => $k !== ''));
            $this->registryStore->mutateEntries(StyleRegistryStore::KIND_SELECTOR, $keys, static function (array &$shardEntries, array $shardKeys) use ($entries): void {
                foreach ($shardKeys as $name) {
                    $entry = $entries[$name] ?? null;
                    if (!is_array($entry) || $entry['id'] === '' || $entry['hash'] === '') {
                        continue;
                    }
                    $existing = $shardEntries[$name] ?? [];
                    $merged = array_merge($existing, [
                        'id' => $entry['id'],
                        'name' => $name,
                        'hash' => $entry['hash'],
                        'cssHash' => $entry['cssHash'],
                        'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                    ]);
                    if (isset($entry['createdByPostId']) && $entry['createdByPostId'] > 0) {
                        $merged['createdByPostId'] = $entry['createdByPostId'];
                    }
                    $shardEntries[$name] = $merged;
                }
            });
            return 0;
        }

        $registry = $this->readSelectorRegistry();
        $changed = false;
        foreach ($entries as $name => $entry) {
            if ($name === '' || $entry['id'] === '' || $entry['hash'] === '') {
                continue;
            }
            $normalized = [
                'id' => $entry['id'],
                'hash' => $entry['hash'],
                'cssHash' => $entry['cssHash'],
            ];
            if (isset($entry['createdByPostId']) && $entry['createdByPostId'] > 0) {
                $normalized['createdByPostId'] = $entry['createdByPostId'];
            } elseif (isset($registry[$name]['createdByPostId']) && $registry[$name]['createdByPostId'] > 0) {
                $normalized['createdByPostId'] = $registry[$name]['createdByPostId'];
            }
            if (($registry[$name] ?? null) !== $normalized) {
                unset($registry[$name]);
                $registry[$name] = $normalized;
                $changed = true;
            }
        }
        if ($changed) {
            return $this->writeSelectorRegistry($registry);
        }
        return 0;
    }

    /**
     * Prune selector registry entries whose selector ID no longer exists in Oxygen's design store.
     *
     * @param array<string, true> $liveIds Set of selector IDs currently present in the store.
     */
    public function pruneSelectorsMissingIds(array $liveIds): int
    {
        if ($this->maxRegistryEntries === 0) {
            return $this->registryStore->pruneMissingIds(StyleRegistryStore::KIND_SELECTOR, $liveIds);
        }

        $registry = $this->readSelectorRegistry();
        if ($registry === []) {
            return 0;
        }
        $pruned = 0;
        foreach ($registry as $name => $entry) {
            if (!isset($liveIds[$entry['id']])) {
                unset($registry[$name]);
                $pruned++;
            }
        }
        if ($pruned > 0) {
            $this->writeSelectorRegistry($registry);
        }
        return $pruned;
    }

    /**
     * Remove selector names from the site-wide creation registry when they are actually
     * removed from the Oxygen design store.
     *
     * @param list<string> $names
     */
    public function removeSelectorsFromRegistry(array $names): void
    {
        if ($names === []) {
            return;
        }
        if ($this->maxRegistryEntries === 0) {
            $clean = array_values(array_filter($names, static fn (string $n): bool => $n !== ''));
            $this->registryStore->mutateEntries(StyleRegistryStore::KIND_SELECTOR, $clean, static function (array &$shardEntries, array $shardKeys): void {
                foreach ($shardKeys as $name) {
                    unset($shardEntries[$name]);
                }
            });
            return;
        }

        $registry = $this->readSelectorRegistry();
        $changed = false;
        foreach ($names as $name) {
            if ($name !== '' && array_key_exists($name, $registry)) {
                unset($registry[$name]);
                $changed = true;
            }
        }
        if ($changed) {
            $this->writeSelectorRegistry($registry);
        }
    }

    /**
     * Replace the entire selector registry option (used for rollback).
     *
     * @param array<string, array{id: string, hash: string, cssHash: string, createdByPostId?: int}> $registry
     * @return int Number of oldest entries evicted because the registry exceeded `maxRegistryEntries`.
     */
    public function writeSelectorRegistry(array $registry): int
    {
        if ($this->maxRegistryEntries === 0) {
            $this->registryStore->replaceAll(StyleRegistryStore::KIND_SELECTOR, $registry);
            return 0;
        }

        if ($registry === []) {
            if (function_exists('delete_option')) {
                delete_option(self::SELECTOR_REGISTRY_OPTION_KEY);
            }
            return 0;
        }
        $evicted = 0;
        $total = count($registry);
        if ($total > $this->maxRegistryEntries) {
            $evicted = $total - $this->maxRegistryEntries;
            $registry = array_slice($registry, -$this->maxRegistryEntries, null, true);
        }
        $encoded = wp_json_encode($registry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (is_string($encoded)) {
            $this->writeNonAutoloadedOption(self::SELECTOR_REGISTRY_OPTION_KEY, $encoded);
        }
        return $evicted;
    }

    /**
     * Fetch ONLY the requested variable registry entries in O(delta) when uncapped.
     *
     * @param list<string> $names
     * @return array<string, array{id: string, hash: string, createdByPostId?: int}>
     */
    public function readVariableRegistryEntries(array $names): array
    {
        if ($names === []) {
            return [];
        }
        if ($this->maxRegistryEntries === 0) {
            $raw = $this->registryStore->getEntries(StyleRegistryStore::KIND_VARIABLE, $names);
            return $this->formatVariableRegistryMap($raw);
        }
        $all = $this->readVariableRegistry();
        $out = [];
        foreach ($names as $name) {
            if (isset($all[$name])) {
                $out[$name] = $all[$name];
            }
        }
        return $out;
    }

    /**
     * Read the site-wide registry of plugin-created CSS variable signatures.
     *
     * @return array<string, array{id: string, hash: string, createdByPostId?: int}>
     */
    public function readVariableRegistry(): array
    {
        if ($this->maxRegistryEntries === 0) {
            return $this->formatVariableRegistryMap($this->registryStore->readAll(StyleRegistryStore::KIND_VARIABLE));
        }

        if (!function_exists('get_option')) {
            return [];
        }
        $this->ensureOptionNonAutoloaded(self::VARIABLE_REGISTRY_OPTION_KEY);
        $decoded = $this->decodeStoredRecord(get_option(self::VARIABLE_REGISTRY_OPTION_KEY, null));
        if ($decoded === null) {
            return [];
        }

        return $this->formatVariableRegistryMap($decoded);
    }

    /**
     * Record or update creation signatures for variables created/updated by this plugin.
     *
     * @param array<string, array{id: string, hash: string, createdByPostId?: int}> $entries
     * @return int Number of oldest entries evicted because the registry exceeded `maxRegistryEntries`.
     */
    public function recordVariablesInRegistry(array $entries): int
    {
        if ($entries === []) {
            return 0;
        }
        if ($this->maxRegistryEntries === 0) {
            $keys = array_values(array_filter(array_keys($entries), static fn (string $k): bool => $k !== ''));
            $this->registryStore->mutateEntries(StyleRegistryStore::KIND_VARIABLE, $keys, static function (array &$shardEntries, array $shardKeys) use ($entries): void {
                foreach ($shardKeys as $name) {
                    $entry = $entries[$name] ?? null;
                    if (!is_array($entry) || $entry['id'] === '' || $entry['hash'] === '') {
                        continue;
                    }
                    $existing = $shardEntries[$name] ?? [];
                    $merged = array_merge($existing, [
                        'id' => $entry['id'],
                        'name' => $name,
                        'hash' => $entry['hash'],
                        'origin' => PlacementTransitionPlanner::ORIGIN_PLUGIN,
                    ]);
                    if (isset($entry['createdByPostId']) && $entry['createdByPostId'] > 0) {
                        $merged['createdByPostId'] = $entry['createdByPostId'];
                    }
                    $shardEntries[$name] = $merged;
                }
            });
            return 0;
        }

        $registry = $this->readVariableRegistry();
        $changed = false;
        foreach ($entries as $name => $entry) {
            if ($name === '' || $entry['id'] === '' || $entry['hash'] === '') {
                continue;
            }
            $normalized = [
                'id' => $entry['id'],
                'hash' => $entry['hash'],
            ];
            if (isset($entry['createdByPostId']) && $entry['createdByPostId'] > 0) {
                $normalized['createdByPostId'] = $entry['createdByPostId'];
            } elseif (isset($registry[$name]['createdByPostId']) && $registry[$name]['createdByPostId'] > 0) {
                $normalized['createdByPostId'] = $registry[$name]['createdByPostId'];
            }
            if (($registry[$name] ?? null) !== $normalized) {
                unset($registry[$name]);
                $registry[$name] = $normalized;
                $changed = true;
            }
        }
        if ($changed) {
            return $this->writeVariableRegistry($registry);
        }
        return 0;
    }

    /**
     * Prune variable registry entries whose variable ID no longer exists in Oxygen's design store.
     *
     * @param array<string, true> $liveIds Set of variable IDs currently present in the store.
     */
    public function pruneVariablesMissingIds(array $liveIds): int
    {
        if ($this->maxRegistryEntries === 0) {
            return $this->registryStore->pruneMissingIds(StyleRegistryStore::KIND_VARIABLE, $liveIds);
        }

        $registry = $this->readVariableRegistry();
        if ($registry === []) {
            return 0;
        }
        $pruned = 0;
        foreach ($registry as $name => $entry) {
            if (!isset($liveIds[$entry['id']])) {
                unset($registry[$name]);
                $pruned++;
            }
        }
        if ($pruned > 0) {
            $this->writeVariableRegistry($registry);
        }
        return $pruned;
    }

    /**
     * Remove variable names from the site-wide creation registry when removed from Oxygen's store.
     *
     * @param list<string> $names
     */
    public function removeVariablesFromRegistry(array $names): void
    {
        if ($names === []) {
            return;
        }
        if ($this->maxRegistryEntries === 0) {
            $clean = array_values(array_filter($names, static fn (string $n): bool => $n !== ''));
            $this->registryStore->mutateEntries(StyleRegistryStore::KIND_VARIABLE, $clean, static function (array &$shardEntries, array $shardKeys): void {
                foreach ($shardKeys as $name) {
                    unset($shardEntries[$name]);
                }
            });
            return;
        }

        $registry = $this->readVariableRegistry();
        $changed = false;
        foreach ($names as $name) {
            if ($name !== '' && array_key_exists($name, $registry)) {
                unset($registry[$name]);
                $changed = true;
            }
        }
        if ($changed) {
            $this->writeVariableRegistry($registry);
        }
    }

    /**
     * Replace the entire variable registry option (used for rollback).
     *
     * @param array<string, array{id: string, hash: string, createdByPostId?: int}> $registry
     * @return int Number of oldest entries evicted because the registry exceeded `maxRegistryEntries`.
     */
    public function writeVariableRegistry(array $registry): int
    {
        if ($this->maxRegistryEntries === 0) {
            $this->registryStore->replaceAll(StyleRegistryStore::KIND_VARIABLE, $registry);
            return 0;
        }

        if ($registry === []) {
            if (function_exists('delete_option')) {
                delete_option(self::VARIABLE_REGISTRY_OPTION_KEY);
            }
            return 0;
        }
        $evicted = 0;
        $total = count($registry);
        if ($total > $this->maxRegistryEntries) {
            $evicted = $total - $this->maxRegistryEntries;
            $registry = array_slice($registry, -$this->maxRegistryEntries, null, true);
        }
        $encoded = wp_json_encode($registry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (is_string($encoded)) {
            $this->writeNonAutoloadedOption(self::VARIABLE_REGISTRY_OPTION_KEY, $encoded);
        }
        return $evicted;
    }

    /**
     * @param array<string, mixed> $raw
     * @return array<string, array{id: string, hash: string, cssHash: string, createdByPostId?: int}>
     */
    private function formatSelectorRegistryMap(array $raw): array
    {
        $out = [];
        foreach ($raw as $name => $entry) {
            $nameStr = (string) $name;
            if (
                $nameStr !== ''
                && is_array($entry)
                && is_string($entry['id'] ?? null) && $entry['id'] !== ''
                && is_string($entry['hash'] ?? null) && $entry['hash'] !== ''
            ) {
                $row = [
                    'id' => $entry['id'],
                    'hash' => $entry['hash'],
                    'cssHash' => is_string($entry['cssHash'] ?? null) ? $entry['cssHash'] : '',
                ];
                if (isset($entry['createdByPostId']) && is_numeric($entry['createdByPostId']) && (int) $entry['createdByPostId'] > 0) {
                    $row['createdByPostId'] = (int) $entry['createdByPostId'];
                }
                $out[$nameStr] = $row;
            }
        }
        return $out;
    }

    /**
     * @param array<string, mixed> $raw
     * @return array<string, array{id: string, hash: string, createdByPostId?: int}>
     */
    private function formatVariableRegistryMap(array $raw): array
    {
        $out = [];
        foreach ($raw as $name => $entry) {
            $nameStr = (string) $name;
            if (
                $nameStr !== ''
                && is_array($entry)
                && is_string($entry['id'] ?? null) && $entry['id'] !== ''
                && is_string($entry['hash'] ?? null) && $entry['hash'] !== ''
            ) {
                $row = [
                    'id' => $entry['id'],
                    'hash' => $entry['hash'],
                ];
                if (isset($entry['createdByPostId']) && is_numeric($entry['createdByPostId']) && (int) $entry['createdByPostId'] > 0) {
                    $row['createdByPostId'] = (int) $entry['createdByPostId'];
                }
                $out[$nameStr] = $row;
            }
        }
        return $out;
    }

    /**
     * Read the snapshot of the last unused-class cleanup run, or null if none exists.
     *
     * @return array<string, mixed>|null
     */
    public function readCleanupSnapshot(): ?array
    {
        if (!function_exists('get_option')) {
            return null;
        }
        $decoded = $this->decodeStoredRecord(get_option(self::CLEANUP_SNAPSHOT_OPTION_KEY, null));
        if ($decoded === null || empty($decoded['version'])) {
            return null;
        }
        return $decoded;
    }

    /**
     * Store the snapshot of the last unused-class cleanup run (non-autoloaded).
     *
     * @param array<string, mixed> $snapshot
     */
    public function saveCleanupSnapshot(array $snapshot): void
    {
        $encoded = wp_json_encode($snapshot, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (!is_string($encoded)) {
            throw new RuntimeException(esc_html__('Failed to encode cleanup snapshot.', 'oxygen-html-converter'));
        }
        $this->writeNonAutoloadedOption(self::CLEANUP_SNAPSHOT_OPTION_KEY, $encoded);
    }

    /**
     * Remove the stored cleanup snapshot option.
     */
    public function deleteCleanupSnapshot(): void
    {
        if (function_exists('delete_option')) {
            delete_option(self::CLEANUP_SNAPSHOT_OPTION_KEY);
        }
    }

    public function delete(int $postId): void
    {
        if ($postId < 1) {
            return;
        }
        if (function_exists('delete_post_meta')) {
            delete_post_meta($postId, self::META_KEY);
        }
        $this->clearPendingEntry($postId);
        if (function_exists('delete_option')) {
            delete_option(self::legacySnapshotOptionKey($postId));
        }
    }

    public static function legacySnapshotOptionKey(int $postId): string
    {
        return self::LEGACY_SNAPSHOT_OPTION_PREFIX . $postId;
    }

    public static function hashValue(mixed $value): string
    {
        $json = wp_json_encode(self::canonicalize($value), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        return hash('sha256', is_string($json) ? $json : '');
    }

    private static function canonicalize(mixed $value): mixed
    {
        if (!is_array($value)) {
            return $value;
        }
        if (array_is_list($value)) {
            return array_map([self::class, 'canonicalize'], $value);
        }
        ksort($value, SORT_STRING);
        foreach ($value as $k => $v) {
            $value[$k] = self::canonicalize($v);
        }
        return $value;
    }

    private function assertValidPostId(int $postId): void
    {
        if ($postId < 1) {
            throw new InvalidArgumentException(esc_html__('Journal post ID must be a positive integer.', 'oxygen-html-converter'));
        }
    }

    /**
     * @param array<string, mixed> $record
     */
    private function writePostMeta(int $postId, array $record): void
    {
        $encoded = wp_json_encode($record, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (!is_string($encoded)) {
            throw new RuntimeException(esc_html__('Failed to encode import journal record.', 'oxygen-html-converter'));
        }
        if (strlen($encoded) > $this->maxJournalBytes) {
            throw new RuntimeException(
                esc_html(
                    sprintf(
                        /* translators: 1: actual bytes, 2: max bytes. */
                        __('Import journal record (%1$d bytes) exceeds maximum size (%2$d bytes).', 'oxygen-html-converter'),
                        strlen($encoded),
                        $this->maxJournalBytes
                    )
                )
            );
        }
        if (function_exists('update_post_meta')) {
            update_post_meta($postId, self::META_KEY, wp_slash($encoded));
        }
    }

    /**
     * @param array<int, array<string, mixed>> $pendingMap
     */
    private function writePendingMap(array $pendingMap): void
    {
        if ($pendingMap === []) {
            if (function_exists('delete_option')) {
                delete_option(self::PENDING_OPTION_KEY);
            }
            return;
        }
        $encoded = wp_json_encode($pendingMap, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (is_string($encoded)) {
            $this->writeNonAutoloadedOption(self::PENDING_OPTION_KEY, $encoded);
        }
    }

    /**
     * Persist an option as non-autoloaded and migrate any previously autoloaded row to autoload=off.
     */
    private function writeNonAutoloadedOption(string $optionKey, string $encoded): void
    {
        if (function_exists('update_option')) {
            update_option($optionKey, $encoded, false);
        }
        $this->ensureOptionNonAutoloaded($optionKey);
    }

    /**
     * Migrate a previously autoloaded plugin option to non-autoloaded without issuing
     * unnecessary database writes when the option is already absent from `alloptions`.
     */
    private function ensureOptionNonAutoloaded(string $optionKey): void
    {
        if (!function_exists('wp_set_option_autoload')) {
            return;
        }
        if (function_exists('wp_load_alloptions')) {
            $allOptions = wp_load_alloptions();
            if (!array_key_exists($optionKey, $allOptions)) {
                return;
            }
        }
        wp_set_option_autoload($optionKey, false);
    }

    /**
     * @return list<array{id: string, name: string, hash: string, cssHash?: string}>
     */
    private function normalizeCreatedRecords(mixed $items): array
    {
        if (!is_array($items)) {
            return [];
        }
        $out = [];
        foreach ($items as $item) {
            if (is_array($item) && is_string($item['id'] ?? null) && $item['id'] !== '' && is_string($item['hash'] ?? null) && $item['hash'] !== '') {
                $entry = [
                    'id' => $item['id'],
                    'name' => is_string($item['name'] ?? null) ? $item['name'] : '',
                    'hash' => $item['hash'],
                ];
                if (is_string($item['cssHash'] ?? null) && $item['cssHash'] !== '') {
                    $entry['cssHash'] = $item['cssHash'];
                }
                $out[] = $entry;
            }
        }
        return $out;
    }

    /**
     * @return list<array{id: string, name: string}>
     */
    private function normalizeUsedRecords(mixed $items): array
    {
        if (!is_array($items)) {
            return [];
        }
        $out = [];
        $seen = [];
        foreach ($items as $item) {
            if (!is_array($item)) {
                continue;
            }
            $id = is_string($item['id'] ?? null) ? $item['id'] : '';
            $name = is_string($item['name'] ?? null) ? $item['name'] : '';
            if ($id === '' && $name === '') {
                continue;
            }
            $key = $id . "\0" . $name;
            if (isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            $out[] = ['id' => $id, 'name' => $name];
        }
        return $out;
    }

    /**
     * @return list<array{id: string, name: string, previous: array<string, mixed>, afterHash: string}>
     */
    private function normalizeOverwrittenRecords(mixed $items): array
    {
        if (!is_array($items)) {
            return [];
        }
        $out = [];
        foreach ($items as $item) {
            if (
                is_array($item)
                && is_string($item['id'] ?? null) && $item['id'] !== ''
                && is_array($item['previous'] ?? null)
                && is_string($item['afterHash'] ?? null) && $item['afterHash'] !== ''
            ) {
                $out[] = [
                    'id' => $item['id'],
                    'name' => is_string($item['name'] ?? null) ? $item['name'] : '',
                    'previous' => $item['previous'],
                    'afterHash' => $item['afterHash'],
                ];
            }
        }
        return $out;
    }

    /**
     * @return list<string>
     */
    private function normalizeStringList(mixed $items): array
    {
        if (!is_array($items)) {
            return [];
        }
        return array_values(array_unique(array_filter($items, static fn (mixed $v): bool => is_string($v) && $v !== '')));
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
        return defined('OXY_HTML_CONVERTER_VERSION') ? (string) OXY_HTML_CONVERTER_VERSION : 'dev';
    }
}
