<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use RuntimeException;

/**
 * Uncapped, hash-sharded, optimistic-CAS persistent store for plugin-owned Oxygen
 * selector and CSS variable ownership, content hashes, active/trashed post reference sets,
 * and placement states.
 *
 * Scaling properties:
 * - No 5,000-entry cap: scales to 100,000+ entries across 4,096 non-autoloaded shards
 *   (`ohc_sel_reg_<000..fff>` and `ohc_var_reg_<000..fff>`, ~24 entries / ~4 KB per shard
 *   at 100,000 entries).
 * - Normal operations touch ONLY the shards for the keys changed by the current page:
 *   strictly O(delta) reads/writes, never proportional to total site size.
 * - Every shard write uses optimistic compare-and-swap (CAS) versioning with retry so two
 *   concurrent imports or WordPress lifecycle hooks can never corrupt reference counts.
 */
final class StyleRegistryStore
{
    public const KIND_SELECTOR = 'selector';
    public const KIND_VARIABLE = 'variable';

    public const SELECTOR_SHARD_PREFIX = 'ohc_sel_reg_';
    public const VARIABLE_SHARD_PREFIX = 'ohc_var_reg_';
    public const COLLECTION_REGISTRY_OPTION_KEY = 'ohc_col_registry';
    public const LIFECYCLE_LOCK_OPTION_KEY = 'ohc_lifecycle_lock';

    public const SHARD_HEX_DIGITS = 3; // 16^3 = 4,096 shards
    public const MAX_CAS_RETRIES = 8;
    private const LOCK_TTL_SECONDS = 30;
    private const LOCK_WAIT_SECONDS = 10;

    /** @var array<string, bool> Tracks per-request legacy migration check. */
    private array $legacyChecked = [];

    private static int $lockDepth = 0;

    /**
     * Optional test hook invoked immediately before a CAS write commits, allowing
     * deterministic unit tests to simulate concurrent writers racing on a shard.
     *
     * @var (callable(string, int): void)|null
     */
    public $onBeforeCasWrite = null;

    /**
     * Compute the 3-hex-digit shard identifier (`000`..`fff`) for a registry key.
     */
    public static function shardForKey(string $key): string
    {
        return substr(sha1($key), 0, self::SHARD_HEX_DIGITS);
    }

    /**
     * Build the full `wp_options` option name for a given kind and shard ID.
     */
    public static function shardOptionName(string $kind, string $shardId): string
    {
        $prefix = $kind === self::KIND_VARIABLE ? self::VARIABLE_SHARD_PREFIX : self::SELECTOR_SHARD_PREFIX;
        return $prefix . $shardId;
    }

    /**
     * Execute `$callback` under a re-entrant option-table mutex (`ohc_lifecycle_lock`)
     * for concurrency safety when running outside Oxygen's design lock.
     *
     * @template T
     * @param callable(): T $callback
     * @return T
     */
    public function withLifecycleLock(callable $callback): mixed
    {
        if (self::$lockDepth > 0) {
            return $callback();
        }

        $lockToken = $this->acquireLifecycleLock();
        self::$lockDepth++;
        try {
            return $callback();
        } finally {
            self::$lockDepth--;
            if ($lockToken !== null) {
                $this->releaseLifecycleLock($lockToken);
            }
        }
    }

    /**
     * Fetch ONLY the registry entries for the requested keys (O(delta) shard reads).
     *
     * @param list<string> $keys
     * @return array<string, array<string, mixed>>
     */
    public function getEntries(string $kind, array $keys): array
    {
        $this->migrateLegacyIfNeeded($kind);

        $byOpt = $this->groupKeysByOptionName($kind, $keys);
        if ($byOpt === []) {
            return [];
        }

        $found = [];
        foreach ($byOpt as $optName => $shardKeys) {
            $decoded = $this->readShardFresh($optName)['data'];
            foreach ($shardKeys as $key) {
                if (isset($decoded['entries'][$key]) && is_array($decoded['entries'][$key])) {
                    $found[$key] = $this->normalizeEntry($kind, $key, $decoded['entries'][$key]);
                }
            }
        }

        return $found;
    }

    /**
     * Atomically mutate ONLY the shards containing `$keys` using optimistic CAS versioning.
     *
     * `$mutator` receives `(array &$shardEntries, list<string> $shardKeys)` and mutates
     * `$shardEntries` in place. On a concurrent write conflict, the shard is reloaded fresh
     * and `$mutator` is re-invoked cleanly so no update or reference count is ever lost.
     *
     * @param list<string>                                                      $keys
     * @param callable(array<string, array<string, mixed>>&, list<string>): void $mutator
     * @return array{
     *     before: array<string, array<string, mixed>>,
     *     after: array<string, array<string, mixed>>,
     *     shardsTouched: int,
     *     casRetries: int
     * }
     */
    public function mutateEntries(string $kind, array $keys, callable $mutator): array
    {
        $this->migrateLegacyIfNeeded($kind);

        $byOpt = $this->groupKeysByOptionName($kind, $keys);
        if ($byOpt === []) {
            return [
                'before' => [],
                'after' => [],
                'shardsTouched' => 0,
                'casRetries' => 0,
            ];
        }

        $beforeAll = [];
        $afterAll = [];
        $totalRetries = 0;

        foreach ($byOpt as $optName => $shardKeys) {
            $shardResult = $this->mutateShardWithCas($optName, function (array $entries) use ($kind, $shardKeys, $mutator, &$beforeAll, &$afterAll): array {
                $normalized = [];
                foreach ($entries as $entryKey => $entryVal) {
                    $kStr = (string) $entryKey;
                    if ($kStr !== '' && is_array($entryVal)) {
                        $normalized[$kStr] = $this->normalizeEntry($kind, $kStr, $entryVal);
                    }
                }

                foreach ($shardKeys as $k) {
                    if (isset($normalized[$k])) {
                        $beforeAll[$k] = $normalized[$k];
                    } else {
                        unset($beforeAll[$k]);
                    }
                }

                $mutator($normalized, $shardKeys);

                $cleaned = [];
                foreach ($normalized as $entryKey => $entryVal) {
                    $kStr = (string) $entryKey;
                    if ($kStr !== '' && is_array($entryVal) && is_string($entryVal['id'] ?? null) && $entryVal['id'] !== '') {
                        $cleaned[$kStr] = $this->normalizeEntry($kind, $kStr, $entryVal);
                    }
                }

                foreach ($shardKeys as $k) {
                    if (isset($cleaned[$k])) {
                        $afterAll[$k] = $cleaned[$k];
                    } else {
                        unset($afterAll[$k]);
                    }
                }

                return $cleaned;
            });

            $totalRetries += $shardResult['retries'];
        }

        return [
            'before' => $beforeAll,
            'after' => $afterAll,
            'shardsTouched' => count($byOpt),
            'casRetries' => $totalRetries,
        ];
    }

    /**
     * Snapshot the raw state of ONLY the shards covering `$keys` so failed imports can roll
     * back in O(delta) without scanning or rewriting the whole site registry.
     *
     * @param list<string> $keys
     * @return array<string, string|null> Map of option_name => raw JSON string (or null if absent).
     */
    public function snapshotShards(string $kind, array $keys): array
    {
        $this->migrateLegacyIfNeeded($kind);

        $byOpt = $this->groupKeysByOptionName($kind, $keys);
        $snapshots = [];
        foreach (array_keys($byOpt) as $optName) {
            $snapshots[$optName] = $this->readRawOptionFresh($optName);
        }

        return $snapshots;
    }

    /**
     * Restore previously snapshotted shard option values (used for rollback on failure).
     *
     * @param array<string, string|null> $snapshots
     */
    public function restoreShards(array $snapshots): void
    {
        foreach ($snapshots as $optName => $rawValue) {
            if ($rawValue === null) {
                $this->deleteOptionDirect($optName);
            } else {
                $this->writeOptionDirect($optName, $rawValue);
            }
        }
    }

    /**
     * Read all entries of a given kind across every non-empty shard.
     *
     * Used ONLY for explicit full-site operations (manual "Find unused imported classes"
     * safety scan, legacy API compatibility, and tests). Normal import/delete/edit/replace
     * paths use `getEntries()` and `mutateEntries()` in O(delta) instead.
     *
     * @return array<string, array<string, mixed>>
     */
    public function readAll(string $kind): array
    {
        $this->migrateLegacyIfNeeded($kind);

        $prefix = $kind === self::KIND_VARIABLE ? self::VARIABLE_SHARD_PREFIX : self::SELECTOR_SHARD_PREFIX;
        $rawShards = $this->loadAllShardsByPrefix($prefix);

        $all = [];
        foreach ($rawShards as $raw) {
            $decoded = $this->decodeShardPayload($raw);
            foreach ($decoded['entries'] as $key => $entry) {
                $kStr = (string) $key;
                if ($kStr !== '' && is_array($entry)) {
                    $all[$kStr] = $this->normalizeEntry($kind, $kStr, $entry);
                }
            }
        }

        return $all;
    }

    /**
     * Replace the entire sharded registry for `$kind` (used for legacy `writeSelectorRegistry`
     * / `writeVariableRegistry` rollback compatibility).
     *
     * @param array<string, array<string, mixed>> $entries
     */
    public function replaceAll(string $kind, array $entries): void
    {
        $this->legacyChecked[$kind] = true;
        $prefix = $kind === self::KIND_VARIABLE ? self::VARIABLE_SHARD_PREFIX : self::SELECTOR_SHARD_PREFIX;
        $existingOptNames = array_keys($this->loadAllShardsByPrefix($prefix));

        $grouped = [];
        foreach ($entries as $key => $entry) {
            $kStr = (string) $key;
            if ($kStr === '' || !is_string($entry['id'] ?? null) || $entry['id'] === '') {
                continue;
            }
            $shardId = self::shardForKey($kStr);
            $optName = self::shardOptionName($kind, $shardId);
            $grouped[$optName][$kStr] = $this->normalizeEntry($kind, $kStr, $entry);
        }

        foreach ($existingOptNames as $optName) {
            if (!isset($grouped[$optName])) {
                $this->deleteOptionDirect($optName);
            }
        }

        foreach ($grouped as $optName => $shardEntries) {
            $current = $this->readShardFresh($optName)['data'];
            $payload = [
                'v' => $current['v'] + 1,
                'entries' => $shardEntries,
            ];
            $encoded = wp_json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            if (is_string($encoded)) {
                $this->writeOptionDirect($optName, $encoded);
            }
        }

        // Remove legacy single-option row if present.
        $legacyKey = $kind === self::KIND_VARIABLE
            ? ImportJournal::VARIABLE_REGISTRY_OPTION_KEY
            : ImportJournal::SELECTOR_REGISTRY_OPTION_KEY;
        $this->deleteOptionDirect($legacyKey);
    }

    /**
     * Remove dangling registry entries whose record ID no longer exists in Oxygen's store.
     *
     * @param array<string, true> $liveIds
     */
    public function pruneMissingIds(string $kind, array $liveIds): int
    {
        $this->migrateLegacyIfNeeded($kind);

        $prefix = $kind === self::KIND_VARIABLE ? self::VARIABLE_SHARD_PREFIX : self::SELECTOR_SHARD_PREFIX;
        $rawShards = $this->loadAllShardsByPrefix($prefix);
        $pruned = 0;

        foreach ($rawShards as $optName => $raw) {
            $decoded = $this->decodeShardPayload($raw);
            $keysToRemove = [];
            foreach ($decoded['entries'] as $key => $entry) {
                if (is_array($entry) && is_string($entry['id'] ?? null) && !isset($liveIds[$entry['id']])) {
                    $keysToRemove[] = (string) $key;
                }
            }
            if ($keysToRemove === []) {
                continue;
            }
            $this->mutateShardWithCas($optName, static function (array $entries) use ($liveIds, &$pruned): array {
                foreach ($entries as $key => $entry) {
                    if (is_array($entry) && is_string($entry['id'] ?? null) && !isset($liveIds[$entry['id']])) {
                        unset($entries[$key]);
                        $pruned++;
                    }
                }
                return $entries;
            });
        }

        return $pruned;
    }

    /**
     * Read the set of plugin-created collection names for selectors or variables.
     *
     * @return array<string, true>
     */
    public function readPluginCollections(string $kind): array
    {
        $raw = $this->readRawOptionFresh(self::COLLECTION_REGISTRY_OPTION_KEY);
        if ($raw === null) {
            return [];
        }
        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            return [];
        }
        $field = $kind === self::KIND_VARIABLE ? 'variables' : 'selectors';
        $list = is_array($decoded[$field] ?? null) ? $decoded[$field] : [];
        $set = [];
        foreach ($list as $col) {
            if (is_string($col) && $col !== '') {
                $set[$col] = true;
            }
        }
        return $set;
    }

    /**
     * Record plugin-created collection names via optimistic CAS.
     *
     * @param list<string> $collections
     */
    public function recordPluginCollections(string $kind, array $collections): void
    {
        $clean = array_values(array_unique(array_filter($collections, static fn (string $c): bool => $c !== '')));
        if ($clean === []) {
            return;
        }
        $field = $kind === self::KIND_VARIABLE ? 'variables' : 'selectors';
        $this->mutateCollectionRegistry(static function (array $data) use ($field, $clean): array {
            $existing = is_array($data[$field] ?? null) ? $data[$field] : [];
            $merged = array_values(array_unique(array_merge($existing, $clean)));
            sort($merged, SORT_STRING);
            $data[$field] = $merged;
            return $data;
        });
    }

    /**
     * Remove plugin-created collection names that no longer exist in Oxygen's design store.
     *
     * @param list<string> $survivingCollections
     */
    public function syncPluginCollections(string $kind, array $survivingCollections): void
    {
        $survivingSet = array_fill_keys($survivingCollections, true);
        $field = $kind === self::KIND_VARIABLE ? 'variables' : 'selectors';
        $this->mutateCollectionRegistry(static function (array $data) use ($field, $survivingSet): array {
            $existing = is_array($data[$field] ?? null) ? $data[$field] : [];
            $kept = [];
            foreach ($existing as $col) {
                if (is_string($col) && $col !== '' && isset($survivingSet[$col])) {
                    $kept[] = $col;
                }
            }
            sort($kept, SORT_STRING);
            $data[$field] = $kept;
            return $data;
        });
    }

    /**
     * Transparently migrate any legacy single-option registry (`ohc_selector_registry` /
     * `ohc_variable_registry`) into sharded options on first access.
     */
    public function migrateLegacyIfNeeded(string $kind): int
    {
        if (!empty($this->legacyChecked[$kind])) {
            return 0;
        }
        $this->legacyChecked[$kind] = true;

        $legacyKey = $kind === self::KIND_VARIABLE
            ? ImportJournal::VARIABLE_REGISTRY_OPTION_KEY
            : ImportJournal::SELECTOR_REGISTRY_OPTION_KEY;

        $this->ensureOptionNonAutoloaded($legacyKey);
        $raw = $this->readRawOptionFresh($legacyKey);
        if ($raw === null || trim($raw) === '') {
            return 0;
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded) || $decoded === []) {
            $this->deleteOptionDirect($legacyKey);
            return 0;
        }

        $toMigrate = [];
        foreach ($decoded as $name => $entry) {
            $kStr = (string) $name;
            if ($kStr !== '' && is_array($entry) && is_string($entry['id'] ?? null) && $entry['id'] !== '') {
                $toMigrate[$kStr] = $this->normalizeEntry($kind, $kStr, $entry);
            }
        }

        if ($toMigrate !== []) {
            $keys = array_keys($toMigrate);
            $this->mutateEntries($kind, $keys, static function (array &$shardEntries, array $shardKeys) use ($toMigrate): void {
                foreach ($shardKeys as $k) {
                    if (!isset($shardEntries[$k]) && isset($toMigrate[$k])) {
                        $shardEntries[$k] = $toMigrate[$k];
                    }
                }
            });
        }

        $this->deleteOptionDirect($legacyKey);
        return count($toMigrate);
    }

    /**
     * Normalize a single registry entry to the canonical v2 schema.
     *
     * @param array<string, mixed> $entry
     * @return array<string, mixed>
     */
    public function normalizeEntry(string $kind, string $key, array $entry): array
    {
        $posts = [];
        if (is_array($entry['posts'] ?? null)) {
            foreach ($entry['posts'] as $pid) {
                if (is_numeric($pid) && (int) $pid > 0) {
                    $posts[(int) $pid] = (int) $pid;
                }
            }
        }
        $postList = array_values($posts);
        sort($postList, SORT_NUMERIC);

        $trashed = [];
        if (is_array($entry['trashedPosts'] ?? null)) {
            foreach ($entry['trashedPosts'] as $pid) {
                if (is_numeric($pid) && (int) $pid > 0) {
                    $trashed[(int) $pid] = (int) $pid;
                }
            }
        }
        $trashedList = array_values($trashed);
        sort($trashedList, SORT_NUMERIC);

        $row = [
            'id' => is_string($entry['id'] ?? null) ? $entry['id'] : '',
            'name' => is_string($entry['name'] ?? null) && $entry['name'] !== '' ? $entry['name'] : $key,
            'hash' => is_string($entry['hash'] ?? null) ? $entry['hash'] : '',
            'origin' => is_string($entry['origin'] ?? null) && $entry['origin'] !== ''
                ? $entry['origin']
                : PlacementTransitionPlanner::ORIGIN_PLUGIN,
            'posts' => $postList,
            'trashedPosts' => $trashedList,
            'placement' => PlacementTransitionPlanner::placementForRefCount(count($postList), count($trashedList)),
        ];

        if ($kind === self::KIND_SELECTOR) {
            $row['cssHash'] = is_string($entry['cssHash'] ?? null) ? $entry['cssHash'] : '';
        }

        if (isset($entry['createdByPostId']) && is_numeric($entry['createdByPostId']) && (int) $entry['createdByPostId'] > 0) {
            $row['createdByPostId'] = (int) $entry['createdByPostId'];
        }
        if (is_string($entry['collection'] ?? null) && $entry['collection'] !== '') {
            $row['collection'] = $entry['collection'];
        }
        if (!empty($entry['humanEdited'])) {
            $row['humanEdited'] = true;
        }

        return $row;
    }

    /**
     * Group keys by full shard option name (`ohc_sel_reg_<000..fff>`), avoiding PHP
     * numeric-string-to-int array key coercion on all-digit hex shards like `"042"`/`"123"`.
     *
     * @param list<string> $keys
     * @return array<string, list<string>>
     */
    private function groupKeysByOptionName(string $kind, array $keys): array
    {
        $byOpt = [];
        $seen = [];
        foreach ($keys as $key) {
            if ($key === '' || isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            $optName = self::shardOptionName($kind, self::shardForKey($key));
            $byOpt[$optName][] = $key;
        }
        ksort($byOpt, SORT_STRING);
        return $byOpt;
    }

    /**
     * @param callable(array<string, mixed>): array<string, mixed> $mutator
     * @return array{retries: int}
     */
    private function mutateShardWithCas(string $optName, callable $mutator): array
    {
        for ($attempt = 0; $attempt < self::MAX_CAS_RETRIES; $attempt++) {
            $read = $this->readShardFresh($optName);
            $rawBefore = $read['raw'];
            $data = $read['data'];

            $nextEntries = $mutator($data['entries']);

            if (is_callable($this->onBeforeCasWrite)) {
                ($this->onBeforeCasWrite)($optName, $attempt);
            }

            if ($nextEntries === []) {
                if ($rawBefore === null) {
                    return ['retries' => $attempt];
                }
                if ($this->casDeleteOption($optName, $rawBefore)) {
                    return ['retries' => $attempt];
                }
                continue;
            }

            $nextPayload = [
                'v' => $data['v'] + 1,
                'entries' => $nextEntries,
            ];
            $nextRaw = wp_json_encode($nextPayload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            if (!is_string($nextRaw)) {
                throw new RuntimeException(esc_html__('Failed to encode style registry shard.', 'oxygen-html-converter'));
            }

            if ($rawBefore === null) {
                if ($this->casInsertOption($optName, $nextRaw)) {
                    return ['retries' => $attempt];
                }
            } elseif ($this->casUpdateOption($optName, $rawBefore, $nextRaw)) {
                return ['retries' => $attempt];
            }
        }

        throw new RuntimeException(
            esc_html(
                sprintf(
                    /* translators: %s: option shard name. */
                    __('Concurrent update conflict while saving style registry shard %s.', 'oxygen-html-converter'),
                    $optName
                )
            )
        );
    }

    /**
     * @param callable(array<string, mixed>): array<string, mixed> $mutator
     */
    private function mutateCollectionRegistry(callable $mutator): void
    {
        $optName = self::COLLECTION_REGISTRY_OPTION_KEY;
        for ($attempt = 0; $attempt < self::MAX_CAS_RETRIES; $attempt++) {
            $rawBefore = $this->readRawOptionFresh($optName);
            $decoded = $rawBefore !== null ? json_decode($rawBefore, true) : null;
            $version = is_array($decoded) && isset($decoded['v']) && is_int($decoded['v']) ? $decoded['v'] : 0;
            $current = [
                'selectors' => is_array($decoded['selectors'] ?? null) ? $decoded['selectors'] : [],
                'variables' => is_array($decoded['variables'] ?? null) ? $decoded['variables'] : [],
            ];

            $next = $mutator($current);
            $isEmpty = ($next['selectors'] ?? []) === [] && ($next['variables'] ?? []) === [];

            if ($isEmpty) {
                if ($rawBefore === null) {
                    return;
                }
                if ($this->casDeleteOption($optName, $rawBefore)) {
                    return;
                }
                continue;
            }

            $payload = [
                'v' => $version + 1,
                'selectors' => array_values($next['selectors'] ?? []),
                'variables' => array_values($next['variables'] ?? []),
            ];
            $nextRaw = wp_json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            if (!is_string($nextRaw)) {
                return;
            }

            if ($rawBefore === null) {
                if ($this->casInsertOption($optName, $nextRaw)) {
                    return;
                }
            } elseif ($this->casUpdateOption($optName, $rawBefore, $nextRaw)) {
                return;
            }
        }
    }

    /**
     * @return array{raw: string|null, data: array{v: int, entries: array<string, mixed>}}
     */
    private function readShardFresh(string $optName): array
    {
        $raw = $this->readRawOptionFresh($optName);
        return [
            'raw' => $raw,
            'data' => $this->decodeShardPayload($raw),
        ];
    }

    /**
     * @return array{v: int, entries: array<string, mixed>}
     */
    private function decodeShardPayload(?string $raw): array
    {
        if ($raw === null || trim($raw) === '') {
            return ['v' => 0, 'entries' => []];
        }
        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            return ['v' => 0, 'entries' => []];
        }
        if (isset($decoded['entries']) && is_array($decoded['entries'])) {
            return [
                'v' => is_int($decoded['v'] ?? null) ? $decoded['v'] : 1,
                'entries' => $decoded['entries'],
            ];
        }
        return ['v' => 1, 'entries' => $decoded];
    }

    private function readRawOptionFresh(string $optName): ?string
    {
        if ($this->hasSqlOptionsTable()) {
            global $wpdb;
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Fresh uncached read for optimistic CAS concurrency control.
            $val = $wpdb->get_var(
                $wpdb->prepare(
                    "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s LIMIT 1",
                    $optName
                )
            );
            return is_string($val) ? $val : null;
        }

        if (isset($GLOBALS['__wp_options']) && is_array($GLOBALS['__wp_options'])) {
            if (!array_key_exists($optName, $GLOBALS['__wp_options'])) {
                return null;
            }
            $val = $GLOBALS['__wp_options'][$optName];
            if (is_string($val)) {
                return $val;
            }
            $encoded = wp_json_encode($val, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            return is_string($encoded) ? $encoded : null;
        }

        if (function_exists('wp_cache_delete')) {
            wp_cache_delete($optName, 'options');
            wp_cache_delete('notoptions', 'options');
        }
        if (function_exists('get_option')) {
            $sentinel = new \stdClass();
            $val = get_option($optName, $sentinel);
            if ($val === $sentinel) {
                return null;
            }
            if (is_string($val)) {
                return $val;
            }
            $encoded = wp_json_encode($val, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            return is_string($encoded) ? $encoded : null;
        }

        return null;
    }

    private function casInsertOption(string $optName, string $newRaw): bool
    {
        if ($this->hasSqlOptionsTable()) {
            global $wpdb;
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Atomic INSERT IGNORE for optimistic CAS shard creation.
            $rows = $wpdb->query(
                $wpdb->prepare(
                    "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'off')",
                    $optName,
                    $newRaw
                )
            );
            $this->bustOptionCache($optName);
            return (int) $rows === 1;
        }

        if (isset($GLOBALS['__wp_options']) && is_array($GLOBALS['__wp_options'])) {
            if (array_key_exists($optName, $GLOBALS['__wp_options'])) {
                return false;
            }
            $GLOBALS['__wp_options'][$optName] = $newRaw;
            $GLOBALS['__wp_options_autoload'][$optName] = false;
            return true;
        }

        if (function_exists('add_option')) {
            return (bool) add_option($optName, $newRaw, '', false);
        }

        return false;
    }

    private function casUpdateOption(string $optName, string $expectedRaw, string $newRaw): bool
    {
        if ($this->hasSqlOptionsTable()) {
            global $wpdb;
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Atomic compare-and-swap UPDATE on previous option_value.
            $rows = $wpdb->query(
                $wpdb->prepare(
                    "UPDATE {$wpdb->options} SET option_value = %s, autoload = 'off' WHERE option_name = %s AND option_value = %s",
                    $newRaw,
                    $optName,
                    $expectedRaw
                )
            );
            $this->bustOptionCache($optName);
            return (int) $rows === 1;
        }

        if (isset($GLOBALS['__wp_options']) && is_array($GLOBALS['__wp_options'])) {
            $current = $GLOBALS['__wp_options'][$optName] ?? null;
            if ($current !== $expectedRaw) {
                return false;
            }
            $GLOBALS['__wp_options'][$optName] = $newRaw;
            $GLOBALS['__wp_options_autoload'][$optName] = false;
            return true;
        }

        if (function_exists('update_option')) {
            update_option($optName, $newRaw, false);
            return true;
        }

        return false;
    }

    private function casDeleteOption(string $optName, string $expectedRaw): bool
    {
        if ($this->hasSqlOptionsTable()) {
            global $wpdb;
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Atomic compare-and-swap DELETE on previous option_value.
            $rows = $wpdb->query(
                $wpdb->prepare(
                    "DELETE FROM {$wpdb->options} WHERE option_name = %s AND option_value = %s",
                    $optName,
                    $expectedRaw
                )
            );
            $this->bustOptionCache($optName);
            return (int) $rows === 1;
        }

        if (isset($GLOBALS['__wp_options']) && is_array($GLOBALS['__wp_options'])) {
            $current = $GLOBALS['__wp_options'][$optName] ?? null;
            if ($current !== $expectedRaw) {
                return false;
            }
            unset($GLOBALS['__wp_options'][$optName]);
            return true;
        }

        if (function_exists('delete_option')) {
            delete_option($optName);
            return true;
        }

        return false;
    }

    private function writeOptionDirect(string $optName, string $raw): void
    {
        if ($this->hasSqlOptionsTable()) {
            global $wpdb;
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Direct non-autoloaded option write for rollback/restore.
            $wpdb->query(
                $wpdb->prepare(
                    "INSERT INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'off') ON DUPLICATE KEY UPDATE option_value = VALUES(option_value), autoload = 'off'",
                    $optName,
                    $raw
                )
            );
            $this->bustOptionCache($optName);
            return;
        }

        if (function_exists('update_option')) {
            update_option($optName, $raw, false);
        } elseif (isset($GLOBALS['__wp_options']) && is_array($GLOBALS['__wp_options'])) {
            $GLOBALS['__wp_options'][$optName] = $raw;
            $GLOBALS['__wp_options_autoload'][$optName] = false;
        }
    }

    private function deleteOptionDirect(string $optName): void
    {
        if ($this->hasSqlOptionsTable()) {
            global $wpdb;
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Direct option cleanup.
            $wpdb->query(
                $wpdb->prepare(
                    "DELETE FROM {$wpdb->options} WHERE option_name = %s",
                    $optName
                )
            );
            $this->bustOptionCache($optName);
            return;
        }

        if (function_exists('delete_option')) {
            delete_option($optName);
        } elseif (isset($GLOBALS['__wp_options']) && is_array($GLOBALS['__wp_options'])) {
            unset($GLOBALS['__wp_options'][$optName]);
        }
    }

    /**
     * @return array<string, string> Map of option_name => raw JSON string.
     */
    private function loadAllShardsByPrefix(string $prefix): array
    {
        $out = [];
        if ($this->hasSqlOptionsTable()) {
            global $wpdb;
            $like = method_exists($wpdb, 'esc_like') ? $wpdb->esc_like($prefix) . '%' : $prefix . '%';
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Indexed prefix scan over sharded registry options for full-site audit.
            $rows = $wpdb->get_results(
                $wpdb->prepare(
                    "SELECT option_name, option_value FROM {$wpdb->options} WHERE option_name LIKE %s ORDER BY option_name ASC",
                    $like
                ),
                'ARRAY_A'
            );
            if (is_array($rows)) {
                foreach ($rows as $row) {
                    if (is_array($row) && is_string($row['option_name'] ?? null) && is_string($row['option_value'] ?? null)) {
                        $out[$row['option_name']] = $row['option_value'];
                    }
                }
            }
            return $out;
        }

        if (isset($GLOBALS['__wp_options']) && is_array($GLOBALS['__wp_options'])) {
            foreach ($GLOBALS['__wp_options'] as $optName => $val) {
                $nameStr = (string) $optName;
                if (str_starts_with($nameStr, $prefix) && is_string($val)) {
                    $out[$nameStr] = $val;
                }
            }
            ksort($out, SORT_STRING);
        }

        return $out;
    }

    private function acquireLifecycleLock(): ?string
    {
        if (!$this->hasSqlOptionsTable()) {
            return null;
        }

        global $wpdb;
        $deadline = microtime(true) + self::LOCK_WAIT_SECONDS;

        do {
            $token = (time() + self::LOCK_TTL_SECONDS) . '|' . bin2hex(random_bytes(8));
            // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Atomic INSERT IGNORE mutex matching WP_Upgrader/Oxygen design-lock pattern.
            $claimed = $wpdb->query(
                $wpdb->prepare(
                    "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'off')",
                    self::LIFECYCLE_LOCK_OPTION_KEY,
                    $token
                )
            );

            if ((int) $claimed !== 1) {
                // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Check stale lifecycle lock expiration.
                $current = $wpdb->get_var(
                    $wpdb->prepare(
                        "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s LIMIT 1",
                        self::LIFECYCLE_LOCK_OPTION_KEY
                    )
                );
                if (is_string($current) && (int) $current < time()) {
                    // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- CAS takeover of expired lifecycle lock.
                    $claimed = $wpdb->query(
                        $wpdb->prepare(
                            "UPDATE {$wpdb->options} SET option_value = %s WHERE option_name = %s AND option_value = %s",
                            $token,
                            self::LIFECYCLE_LOCK_OPTION_KEY,
                            $current
                        )
                    );
                }
            }

            if ((int) $claimed === 1) {
                return $token;
            }

            usleep(random_int(30000, 90000));
        } while (microtime(true) < $deadline);

        throw new RuntimeException(esc_html__('Could not acquire style lifecycle lock.', 'oxygen-html-converter'));
    }

    private function releaseLifecycleLock(string $token): void
    {
        if (!$this->hasSqlOptionsTable()) {
            return;
        }

        global $wpdb;
        // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Release owned lifecycle lock.
        $wpdb->query(
            $wpdb->prepare(
                "DELETE FROM {$wpdb->options} WHERE option_name = %s AND option_value = %s",
                self::LIFECYCLE_LOCK_OPTION_KEY,
                $token
            )
        );
    }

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

    private function bustOptionCache(string $optName): void
    {
        if (function_exists('wp_cache_delete')) {
            wp_cache_delete($optName, 'options');
            wp_cache_delete('notoptions', 'options');
        }
    }

    private function hasSqlOptionsTable(): bool
    {
        global $wpdb;
        return is_object($wpdb)
            && isset($wpdb->options)
            && is_string($wpdb->options)
            && $wpdb->options !== ''
            && method_exists($wpdb, 'prepare')
            && method_exists($wpdb, 'query')
            && method_exists($wpdb, 'get_var')
            && method_exists($wpdb, 'get_results');
    }
}
