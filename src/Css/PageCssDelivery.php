<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Css;

/**
 * Fail-safe front-end per-view delivery of Oxygen selector CSS.
 *
 * Replaces `selectors.css` via `breakdance_oxy_selectors_css` with a stable per-view
 * exact-order subsequence of `oxy-selectors.json`. Hits read only the first 80 bytes
 * (zero DB queries, zero JSON decode); misses atomically replace the file in place.
 * Only singular views are scoped (their post set is bounded); every other view, and
 * any view where something is in doubt, keeps Oxygen's own tag.
 *
 * @phpstan-import-type PageIndex from PageCssIndex
 * @phpstan-type Providers array{bucketDir?: callable(): ?string, renderedPostIds?: callable(): list<int>, isSingular?: callable(): bool, rawMeta?: callable(int, string): string, rev?: callable(): ?string, index?: callable(): ?PageIndex, cacheStore?: callable(string): list<array<string, mixed>>, isBuilderOrAdmin?: callable(): bool}
 */
final class PageCssDelivery
{
    public const SITE_FILENAME = 'ohc-site.css';
    public const POST_PREFIX = 'ohc-post-';
    public const MULTI_PREFIX = 'ohc-posts-';
    public const JOURNAL_META_KEY = '_ohc_import_journal';
    public const ENABLED_FILTER = 'oxy_html_converter_page_css_enabled';
    public const LOCK_FILENAME = 'ohc-build.lock';
    private const HEADER_READ_BYTES = 80;

    /** @var Providers */
    private array $providers;

    /** @param Providers $providers */
    public function __construct(array $providers = [])
    {
        $this->providers = $providers;
    }

    public function filterStylesheetTag(string $linkTagHtml): string
    {
        try {
            return $this->doFilterStylesheetTag($linkTagHtml);
        } catch (\Throwable) {
            return $linkTagHtml;
        }
    }

    /** @return array{baseUrl: string, sourceHash: string, bdVer: ?string}|null */
    public static function parseSelectorsTag(string $linkTagHtml): ?array
    {
        if (preg_match('/<link\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|\'([^\']+)\')/i', $linkTagHtml, $m) !== 1) {
            return null;
        }
        $rawHref = html_entity_decode($m[1] !== '' ? $m[1] : $m[2], ENT_QUOTES, 'UTF-8');
        $qPos = strpos($rawHref, '?');
        $noQuery = $qPos !== false ? substr($rawHref, 0, $qPos) : $rawHref;
        if (!str_ends_with($noQuery, '/selectors.css')) {
            return null;
        }
        $params = [];
        if ($qPos !== false) {
            parse_str(substr($rawHref, $qPos + 1), $params);
        }
        return [
            'baseUrl' => substr($noQuery, 0, -strlen('/selectors.css')),
            'sourceHash' => is_string($params['v'] ?? null) && preg_match('/^[a-f0-9]{8,64}$/i', $params['v']) === 1 ? strtolower($params['v']) : 'unversioned',
            'bdVer' => is_string($params['bd_ver'] ?? null) && $params['bd_ver'] !== '' ? $params['bd_ver'] : null,
        ];
    }

    /** @param array<int, array{tree: string, journal: string}> $rawPostMeta */
    public static function computeCacheKey(string $sourceHash, string $rev, array $rawPostMeta): string
    {
        ksort($rawPostMeta, SORT_NUMERIC);
        $parts = [];
        foreach ($rawPostMeta as $postId => $meta) {
            $parts[] = $postId . ':' . md5($meta['tree']) . ':' . md5($meta['journal']);
        }
        return md5($sourceHash . '|' . $rev . '|' . implode(',', $parts));
    }

    /** @param list<int> $postIds */
    public static function bundleFilenameForPosts(array $postIds): string
    {
        $clean = self::normalizePostIds($postIds);
        if ($clean === []) {
            return self::SITE_FILENAME;
        }
        if (count($clean) === 1) {
            return self::POST_PREFIX . $clean[0] . '.css';
        }
        $joined = implode('-', $clean);
        return strlen($joined) <= 48 ? self::MULTI_PREFIX . $joined . '.css' : self::MULTI_PREFIX . substr(md5($joined), 0, 12) . '.css';
    }

    public static function formatBundleContent(string $key, string $css, string $mode = 'css'): string
    {
        return match ($mode) {
            'empty' => '/*ohc:' . $key . ':empty*/',
            'site' => '/*ohc:' . $key . ':site*/' . $css,
            default => '/*ohc:' . $key . '*/' . $css,
        };
    }

    /** @return array{key: string, mode: string}|null */
    public static function readBundleHeader(string $path): ?array
    {
        // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen, WordPress.WP.AlternativeFunctions.file_system_operations_fread, WordPress.WP.AlternativeFunctions.file_system_operations_fclose -- 80-byte cache-key header probe.
        $fh = is_file($path) ? @fopen($path, 'rb') : false;
        if ($fh === false) {
            return null;
        }
        // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fread -- Reading only the 80-byte cache header.
        $head = @fread($fh, self::HEADER_READ_BYTES);
        // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose -- Closing cache header handle.
        @fclose($fh);
        return (is_string($head) && preg_match('/^\/\*ohc:([a-f0-9]{32})(?::(empty|site))?\*\//', $head, $m) === 1) ? ['key' => $m[1], 'mode' => $m[2] ?? 'css'] : null;
    }

    /** @param array{baseUrl: string, sourceHash: string, bdVer: ?string} $tagInfo */
    public static function rewriteStylesheetTag(string $linkTagHtml, array $tagInfo, string $filename, string $key): string
    {
        $url = rtrim($tagInfo['baseUrl'], '/') . '/' . $filename . '?v=' . substr($key, 0, 12)
            . ($tagInfo['bdVer'] !== null && $tagInfo['bdVer'] !== '' ? '&bd_ver=' . rawurlencode($tagInfo['bdVer']) : '');
        $escaped = function_exists('esc_url') ? esc_url($url) : htmlspecialchars($url, ENT_QUOTES, 'UTF-8');
        $replaced = preg_replace('/(href\s*=\s*)(?:"[^"]*"|\'[^\']*\')/i', '$1"' . str_replace(['\\', '$'], ['\\\\', '\\$'], $escaped) . '"', $linkTagHtml, 1);
        return is_string($replaced) ? $replaced : $linkTagHtml;
    }

    /** @return array<string, mixed>|null */
    public static function decodeTree(string $rawTree): ?array
    {
        $decoded = PageCssIndex::decodeJsonArray($rawTree);
        if (is_array($decoded) && isset($decoded['tree_json_string']) && is_string($decoded['tree_json_string'])) {
            $decoded = json_decode($decoded['tree_json_string'], true);
        }
        return is_array($decoded) && is_array($decoded['root'] ?? null) ? $decoded : null;
    }

    public static function writeBundleFile(string $bucketDir, string $filename, string $content): bool
    {
        $bucketDir = rtrim($bucketDir, '/\\');
        if ($bucketDir === '' || !is_dir($bucketDir) || !is_writable($bucketDir) || preg_match('/^(?:ohc-site|ohc-post-[1-9][0-9]*|ohc-posts-[a-z0-9-]+)\.css$/', $filename) !== 1) {
            return false;
        }
        $target = $bucketDir . DIRECTORY_SEPARATOR . $filename;
        $tmp = $target . '.tmp.' . getmypid() . '.' . bin2hex(random_bytes(4));
        // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents, WordPress.WP.AlternativeFunctions.rename_rename -- Atomic in-place replace.
        if (@file_put_contents($tmp, $content, LOCK_EX) === false || !@rename($tmp, $target)) {
            // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink -- Cleanup failed temp file; target stays intact.
            @unlink($tmp);
            return false;
        }
        return true;
    }

    /** Remove a permanently deleted post's own bundle and every multi-post bundle that names it. */
    public static function deletePostBundles(int $postId, ?string $bucketDir = null): int
    {
        $dir = $postId > 0 ? ($bucketDir ?? self::defaultBucketDir()) : null;
        $removed = 0;
        if (is_string($dir) && $dir !== '' && is_dir($dir)) {
            $base = rtrim($dir, '/\\') . DIRECTORY_SEPARATOR;
            $paths = [$base . self::POST_PREFIX . $postId . '.css', ...(glob($base . self::MULTI_PREFIX . '*.css') ?: [])];
            foreach ($paths as $i => $path) {
                $named = $i === 0 || in_array((string) $postId, explode('-', substr(basename($path, '.css'), strlen(self::MULTI_PREFIX))), true);
                // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink -- Permanent post deletion cleanup.
                if ($named && is_file($path) && @unlink($path)) {
                    $removed++;
                }
            }
        }
        return $removed;
    }

    public static function purgeAllBundles(string $bucketDir): int
    {
        $dir = rtrim($bucketDir, '/\\');
        $removed = 0;
        if ($dir !== '' && is_dir($dir)) {
            foreach ([self::SITE_FILENAME, self::POST_PREFIX . '*.css', self::MULTI_PREFIX . '*.css', 'ohc-*.css.tmp.*', self::LOCK_FILENAME] as $glob) {
                foreach (glob($dir . DIRECTORY_SEPARATOR . $glob) ?: [] as $path) {
                    // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink -- Uninstall cleanup of plugin-owned CSS files.
                    if (is_file($path) && @unlink($path)) {
                        $removed++;
                    }
                }
            }
        }
        return $removed;
    }

    public static function resolveTreeMetaKey(): string
    {
        $prefix = function_exists('\Breakdance\BreakdanceOxygen\Strings\__bdox') ? \Breakdance\BreakdanceOxygen\Strings\__bdox('_meta_prefix') : '';
        return is_string($prefix) && $prefix !== '' ? $prefix . 'data' : '_oxygen_data';
    }

    private function doFilterStylesheetTag(string $linkTagHtml): string
    {
        $isBuilder = isset($this->providers['isBuilderOrAdmin']) ? ($this->providers['isBuilderOrAdmin'])() : self::defaultIsBuilderOrAdmin();
        if (trim($linkTagHtml) === '' || (function_exists('apply_filters') && !apply_filters(self::ENABLED_FILTER, true)) || $isBuilder) {
            return $linkTagHtml;
        }
        $tagInfo = self::parseSelectorsTag($linkTagHtml);
        // Without Oxygen's content hash the key could not follow CSS edits; archives, search and
        // other non-singular views render a query-dependent post set, which would mint unbounded files.
        $isSingular = isset($this->providers['isSingular']) ? ($this->providers['isSingular'])() : (function_exists('is_singular') && is_singular());
        if ($tagInfo === null || $tagInfo['sourceHash'] === 'unversioned' || !$isSingular) {
            return $linkTagHtml;
        }
        $rev = isset($this->providers['rev']) ? ($this->providers['rev'])() : PageCssIndex::readRevision();
        $bucketDir = (is_string($rev) && $rev !== '') ? (isset($this->providers['bucketDir']) ? ($this->providers['bucketDir'])() : self::defaultBucketDir()) : null;
        if (!is_string($rev) || $rev === '' || !is_string($bucketDir) || $bucketDir === '' || !is_dir($bucketDir) || !is_writable($bucketDir)) {
            return $linkTagHtml;
        }
        $bucketDir = rtrim($bucketDir, '/\\');
        $emit = static fn (string $file, string $key, string $mode): string => $mode === 'empty' ? '' : self::rewriteStylesheetTag($linkTagHtml, $tagInfo, $file, $key);

        $treeMetaKey = self::resolveTreeMetaKey();
        $rawMetaFn = $this->providers['rawMeta'] ?? [self::class, 'defaultRawMeta'];
        $rawPostMeta = [];
        foreach (self::normalizePostIds(isset($this->providers['renderedPostIds']) ? ($this->providers['renderedPostIds'])() : self::defaultRenderedPostIds()) as $postId) {
            $rawTree = $rawMetaFn($postId, $treeMetaKey);
            $rawJournal = $rawMetaFn($postId, self::JOURNAL_META_KEY);
            if ($rawTree !== '' || $rawJournal !== '') {
                $rawPostMeta[$postId] = ['tree' => $rawTree, 'journal' => $rawJournal];
            }
        }

        $siteKey = self::computeCacheKey($tagInfo['sourceHash'], $rev, []);
        $sitePath = $bucketDir . DIRECTORY_SEPARATOR . self::SITE_FILENAME;
        $bundleKey = $rawPostMeta === [] ? $siteKey : self::computeCacheKey($tagInfo['sourceHash'], $rev, $rawPostMeta);
        $filename = $rawPostMeta === [] ? self::SITE_FILENAME : self::bundleFilenameForPosts(array_keys($rawPostMeta));

        $hit = self::readBundleHeader($bucketDir . DIRECTORY_SEPARATOR . $filename);
        if ($hit !== null && $hit['key'] === $bundleKey) {
            if ($hit['mode'] !== 'site') {
                return $emit($filename, $bundleKey, $hit['mode']);
            }
            $siteHit = self::readBundleHeader($sitePath);
            if ($siteHit !== null && $siteHit['key'] === $siteKey) {
                return $emit(self::SITE_FILENAME, $siteKey, $siteHit['mode']);
            }
        }

        // One build at a time per site: after a save every first view misses at once. Views that
        // lose the race keep Oxygen's tag for this response instead of queueing or double-writing.
        // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen -- Advisory build lock in the plugin-owned bucket.
        $lock = @fopen($bucketDir . DIRECTORY_SEPARATOR . self::LOCK_FILENAME, 'c');
        if ($lock === false || !flock($lock, LOCK_EX | LOCK_NB)) {
            return $linkTagHtml;
        }
        try {
            return $this->buildBundle($linkTagHtml, $bucketDir, $rev, $rawPostMeta, $filename, $bundleKey, $siteKey, $emit);
        } finally {
            flock($lock, LOCK_UN);
            // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose -- Releasing the build lock.
            fclose($lock);
        }
    }

    /**
     * @param array<int, array{tree: string, journal: string}> $rawPostMeta
     * @param callable(string, string, string): string         $emit
     */
    private function buildBundle(string $linkTagHtml, string $bucketDir, string $rev, array $rawPostMeta, string $filename, string $bundleKey, string $siteKey, callable $emit): string
    {
        $sitePath = $bucketDir . DIRECTORY_SEPARATOR . self::SITE_FILENAME;
        $index = isset($this->providers['index']) ? ($this->providers['index'])() : PageCssIndex::readIndex();
        $cacheStore = isset($this->providers['cacheStore']) ? ($this->providers['cacheStore'])($bucketDir) : self::defaultCacheStore($bucketDir);
        if (!is_array($index) || $index['rev'] !== $rev || $index['managed'] === [] || $cacheStore === []) {
            return $linkTagHtml;
        }

        $neededIds = [];
        foreach ($rawPostMeta as $meta) {
            $neededIds += PageCssIndex::resolvePostNeededIds(self::decodeTree($meta['tree']), PageCssIndex::decodeJsonArray($meta['journal']), $index, $cacheStore);
        }

        $scopedCss = PageCssIndex::buildScopedCss($cacheStore, array_fill_keys($index['managed'], true), $neededIds);
        $mode = trim($scopedCss) === '' ? 'empty' : 'css';
        $body = $mode === 'empty' ? '' : $scopedCss;

        if ($neededIds === []) {
            $siteHeader = self::readBundleHeader($sitePath);
            if (($siteHeader === null || $siteHeader['key'] !== $siteKey) && !self::writeBundleFile($bucketDir, self::SITE_FILENAME, self::formatBundleContent($siteKey, $body, $mode))) {
                return $linkTagHtml;
            }
            if ($filename !== self::SITE_FILENAME) {
                self::writeBundleFile($bucketDir, $filename, self::formatBundleContent($bundleKey, $body, 'site'));
            }
            return $emit(self::SITE_FILENAME, $siteKey, $mode);
        }

        return self::writeBundleFile($bucketDir, $filename, self::formatBundleContent($bundleKey, $body, $mode))
            ? $emit($filename, $bundleKey, $mode)
            : $linkTagHtml;
    }

    /**
     * @param list<int> $postIds
     * @return list<int>
     */
    private static function normalizePostIds(array $postIds): array
    {
        $clean = array_values(array_unique(array_filter(array_map('intval', $postIds), static fn (int $p): bool => $p > 0)));
        sort($clean, SORT_NUMERIC);
        return $clean;
    }

    public static function defaultBucketDir(): ?string
    {
        if (function_exists('\Breakdance\Filesystem\HelperFunctions\get_bucket_abs_path') && class_exists('\Breakdance\Filesystem\Consts')) {
            $path = \Breakdance\Filesystem\HelperFunctions\get_bucket_abs_path(\Breakdance\Filesystem\Consts::BREAKDANCE_FS_BUCKET_CSS);
            if (is_string($path) && $path !== '') {
                return $path;
            }
        }
        $uploads = function_exists('wp_upload_dir') ? wp_upload_dir() : null;
        return is_array($uploads) && is_string($uploads['basedir'] ?? null) && $uploads['basedir'] !== '' ? rtrim($uploads['basedir'], '/\\') . '/oxygen/css' : null;
    }

    /** @return list<int> */
    public static function defaultRenderedPostIds(): array
    {
        $ids = [];
        if (class_exists('\Breakdance\Render\ScriptAndStyleHolder')) {
            $holder = \Breakdance\Render\ScriptAndStyleHolder::getInstance();
            $paths = is_object($holder) && method_exists($holder, 'getPostsGeneratedCssFilePaths') ? $holder->getPostsGeneratedCssFilePaths() : null;
            foreach (is_array($paths) ? array_keys($paths) : [] as $pid) {
                if ((int) $pid > 0) {
                    $ids[(int) $pid] = true;
                }
            }
        }
        if (function_exists('is_singular') && is_singular() && function_exists('get_queried_object_id') && (int) get_queried_object_id() > 0) {
            $ids[(int) get_queried_object_id()] = true;
        }
        $result = array_keys($ids);
        sort($result, SORT_NUMERIC);
        return $result;
    }

    public static function defaultRawMeta(int $postId, string $metaKey): string
    {
        $raw = ($postId > 0 && function_exists('get_post_meta')) ? get_post_meta($postId, $metaKey, true) : '';
        return is_string($raw) ? $raw : '';
    }

    /** @return list<array<string, mixed>> */
    public static function defaultCacheStore(string $bucketDir): array
    {
        $store = function_exists('\Breakdance\BreakdanceOxygen\Selectors\getSelectorsCacheStore') ? \Breakdance\BreakdanceOxygen\Selectors\getSelectorsCacheStore() : null;
        if (!is_array($store)) {
            $path = rtrim($bucketDir, '/\\') . DIRECTORY_SEPARATOR . 'oxy-selectors.json';
            $raw = (is_file($path) && is_readable($path)) ? @file_get_contents($path) : false;
            $store = is_string($raw) ? json_decode($raw, true) : null;
        }
        return is_array($store) ? array_values(array_filter($store, 'is_array')) : [];
    }

    public static function defaultIsBuilderOrAdmin(): bool
    {
        if ((function_exists('is_admin') && is_admin()) || (function_exists('\Breakdance\isRequestFromBuilderIframe') && \Breakdance\isRequestFromBuilderIframe()) || (function_exists('\Breakdance\isRequestFromGutenbergIframe') && \Breakdance\isRequestFromGutenbergIframe()) || (function_exists('\Breakdance\BrowseMode\isRequestFromBrowserIframe') && \Breakdance\BrowseMode\isRequestFromBrowserIframe())) {
            return true;
        }
        // phpcs:disable WordPress.Security.NonceVerification.Recommended -- Read-only Oxygen builder/iframe route detection.
        $oxygen = isset($_GET['oxygen']) && is_scalar($_GET['oxygen']) ? sanitize_text_field((string) wp_unslash($_GET['oxygen'])) : '';
        $bd = isset($_GET['breakdance']) && is_scalar($_GET['breakdance']) ? sanitize_text_field((string) wp_unslash($_GET['breakdance'])) : '';
        return !empty($_GET['breakdance_iframe']) || !empty($_GET['oxygen_iframe']) || !empty($_GET['breakdance_gutenberg_iframe']) || !empty($_GET['breakdance_browser']) || $oxygen === 'builder' || $bd === 'builder' || isset($_GET['ct_builder']) || (defined('OXYGEN_IFRAME') && OXYGEN_IFRAME);
        // phpcs:enable WordPress.Security.NonceVerification.Recommended
    }
}
