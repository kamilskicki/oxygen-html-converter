<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Css;

use OxyHtmlConverter\Import\ImportJournal;

/**
 * Fail-safe front-end delivery and cache invalidation for per-page local CSS.
 *
 * Hooks Oxygen 6.2+'s first-party `breakdance_oxy_selectors_css` filter to serve
 * an exact-order subsequence of Oxygen's own `oxy-selectors.json` containing:
 * - ALL unmanaged (user/site) Oxygen selectors, PLUS
 * - ONLY the plugin-managed (`.ohc-*`) selectors required by the post(s) actually
 *   rendered on the current page view (main post, header/footer templates, blocks).
 *
 * Architectural guarantees:
 * - Zero code blocks, 100% native Oxygen selectors in Oxygen Builder.
 * - Zero correctness dependency on the plugin: Oxygen's native `selectors.css` and
 *   `oxy_selectors_json_string` remain untouched, so deactivating or uninstalling
 *   the plugin immediately falls back to stock `selectors.css` with zero breakage.
 * - Zero stale CSS: every split bundle is pinned to Oxygen's exact `selectors.css`
 *   `?v=<md5>` version hash and automatically rebuilds whenever Oxygen updates it.
 * - Fail-safe: any missing file, unreadable cache, or builder iframe request returns
 *   Oxygen's original `<link>` tag completely untouched.
 */
final class LocalCssDelivery
{
    public const MANIFEST_SCHEMA_VERSION = 1;
    public const OXYGEN_TREE_META_KEY = '_oxygen_data';
    public const OXYGEN_SELECTORS_OPTION_KEY = 'oxygen_oxy_selectors_json_string';

    /** @var callable(): ?string */
    private $bucketDirProvider;

    /** @var callable(): list<array<string, mixed>> */
    private $storeSelectorsProvider;

    /** @var callable(): list<array<string, mixed>> */
    private $cacheStoreProvider;

    /** @var callable(): list<int> */
    private $renderedPostIdsProvider;

    /** @var callable(int): ?array<string, mixed> */
    private $postTreeProvider;

    /** @var callable(): bool */
    private $isBuilderRequestProvider;

    private ?ImportJournal $journal = null;

    /**
     * @param (callable(): ?string)|null                     $bucketDirProvider
     * @param (callable(): list<array<string, mixed>>)|null  $storeSelectorsProvider
     * @param (callable(): list<array<string, mixed>>)|null  $cacheStoreProvider
     * @param (callable(): list<int>)|null                   $renderedPostIdsProvider
     * @param (callable(int): ?array<string, mixed>)|null    $postTreeProvider
     * @param (callable(): bool)|null                        $isBuilderRequestProvider
     */
    public function __construct(
        ?callable $bucketDirProvider = null,
        ?callable $storeSelectorsProvider = null,
        ?callable $cacheStoreProvider = null,
        ?callable $renderedPostIdsProvider = null,
        ?callable $postTreeProvider = null,
        ?callable $isBuilderRequestProvider = null,
        ?ImportJournal $journal = null,
    ) {
        $this->bucketDirProvider = $bucketDirProvider ?? [self::class, 'defaultBucketDir'];
        $this->storeSelectorsProvider = $storeSelectorsProvider ?? [self::class, 'defaultStoreSelectors'];
        $this->cacheStoreProvider = $cacheStoreProvider ?? [self::class, 'defaultCacheStore'];
        $this->renderedPostIdsProvider = $renderedPostIdsProvider ?? [self::class, 'defaultRenderedPostIds'];
        $this->postTreeProvider = $postTreeProvider ?? [self::class, 'defaultPostTree'];
        $this->isBuilderRequestProvider = $isBuilderRequestProvider ?? [self::class, 'defaultIsBuilderRequest'];
        $this->journal = $journal;
    }

    private function journal(): ImportJournal
    {
        if ($this->journal === null) {
            $this->journal = new ImportJournal();
        }
        return $this->journal;
    }

    /**
     * Filter callback for Oxygen's `breakdance_oxy_selectors_css` hook.
     */
    public function filterSelectorsStylesheetTag(string $linkTagHtml): string
    {
        if (trim($linkTagHtml) === '') {
            return $linkTagHtml;
        }

        if (function_exists('apply_filters') && !apply_filters('oxy_html_converter_enable_local_css_delivery', true)) {
            return $linkTagHtml;
        }

        if (($this->isBuilderRequestProvider)()) {
            return $linkTagHtml;
        }

        $sourceHash = LocalCssSplitter::extractSelectorsCssVersionHash($linkTagHtml);
        $urlInfo = LocalCssSplitter::extractBucketUrlInfo($linkTagHtml);
        if ($sourceHash === null || $urlInfo === null) {
            return $linkTagHtml;
        }

        $bucketDir = ($this->bucketDirProvider)();
        if ($bucketDir === null || $bucketDir === '' || !is_dir($bucketDir)) {
            return $linkTagHtml;
        }

        $renderedPostIds = $this->normalizePostIds(($this->renderedPostIdsProvider)());

        // Fast path: warm manifest matching Oxygen's exact selectors.css ?v= hash.
        $manifest = $this->readManifest();
        $cacheStore = null;
        $storeSelectors = null;

        if ($manifest === null || ($manifest['sourceHash'] ?? null) !== $sourceHash) {
            $storeSelectors = ($this->storeSelectorsProvider)();
            $cacheStore = ($this->cacheStoreProvider)();
            if ($storeSelectors === [] || $cacheStore === []) {
                return $linkTagHtml;
            }
            $manifest = $this->rebuildManifestLocked($sourceHash, $bucketDir, $storeSelectors, $cacheStore);
            if ($manifest === null) {
                return $linkTagHtml;
            }
        }

        // If the site has zero plugin-managed selectors, leave Oxygen's tag untouched.
        $managedCount = (int) ($manifest['counts']['local'] ?? 0) + (int) ($manifest['counts']['shared'] ?? 0);
        if ($managedCount === 0) {
            return $linkTagHtml;
        }

        // Compute deterministic bundle key for the rendered posts on this view.
        $bundleKey = $renderedPostIds === [] ? 'unmanaged' : 'posts:' . implode('-', $renderedPostIds);
        $cachedBundle = is_array($manifest['bundles'][$bundleKey] ?? null) ? $manifest['bundles'][$bundleKey] : null;

        if ($cachedBundle !== null) {
            $bytes = (int) ($cachedBundle['bytes'] ?? 0);
            $filename = is_string($cachedBundle['filename'] ?? null) ? $cachedBundle['filename'] : '';
            $hash = is_string($cachedBundle['hash'] ?? null) ? $cachedBundle['hash'] : '';

            if ($bytes === 0) {
                return '';
            }
            if ($filename !== '' && $hash !== '' && is_file($bucketDir . DIRECTORY_SEPARATOR . $filename)) {
                return $this->rewriteTagForBundle($linkTagHtml, $urlInfo, $filename, $hash);
            }
        }

        // Cache miss for this specific post / post-combination: resolve needed selectors & build bundle.
        if ($storeSelectors === null) {
            $storeSelectors = ($this->storeSelectorsProvider)();
        }
        if ($cacheStore === null) {
            $cacheStore = ($this->cacheStoreProvider)();
        }
        if ($storeSelectors === [] || $cacheStore === []) {
            return $linkTagHtml;
        }

        /** @var array<string, true> $unmanagedIds */
        $unmanagedIds = [];
        foreach (is_array($manifest['unmanagedIds'] ?? null) ? $manifest['unmanagedIds'] : [] as $uid) {
            if (is_string($uid) && $uid !== '') {
                $unmanagedIds[$uid] = true;
            }
        }

        /** @var array<string, true> $neededIds */
        $neededIds = [];
        $contributingPostIds = [];
        foreach ($renderedPostIds as $postId) {
            $tree = ($this->postTreeProvider)($postId);
            $postJournal = $this->journal()->read($postId);
            $postNeeded = LocalCssPlacement::resolvePostSelectorIds(
                $postId,
                $tree,
                $postJournal,
                $storeSelectors,
                $cacheStore
            );
            if ($postNeeded !== []) {
                $contributingPostIds[] = $postId;
                foreach ($postNeeded as $selId => $flag) {
                    $neededIds[$selId] = $flag;
                }
            }
        }

        // If no rendered post references any plugin-managed selector, serve unmanaged-only bundle.
        $hasNeededManaged = false;
        foreach (array_keys($neededIds) as $selId) {
            if (!isset($unmanagedIds[$selId])) {
                $hasNeededManaged = true;
                break;
            }
        }

        if (!$hasNeededManaged) {
            $unmanagedMeta = is_array($manifest['unmanagedBundle'] ?? null) ? $manifest['unmanagedBundle'] : null;
            if ($unmanagedMeta === null) {
                return $linkTagHtml;
            }
            $manifest['bundles'][$bundleKey] = $unmanagedMeta;
            $this->pruneMultiPostBundles($manifest);
            $this->writeManifest($manifest);

            if ((int) ($unmanagedMeta['bytes'] ?? 0) === 0) {
                return '';
            }
            return $this->rewriteTagForBundle(
                $linkTagHtml,
                $urlInfo,
                (string) $unmanagedMeta['filename'],
                (string) $unmanagedMeta['hash']
            );
        }

        $scopedCss = LocalCssSplitter::buildPostScopedCss($cacheStore, $neededIds, $unmanagedIds);
        if (trim($scopedCss) === '') {
            $manifest['bundles'][$bundleKey] = ['filename' => '', 'hash' => '', 'bytes' => 0];
            $this->pruneMultiPostBundles($manifest);
            $this->writeManifest($manifest);
            return '';
        }

        $filename = LocalCssSplitter::bundleFilenameForPosts($contributingPostIds);
        $written = LocalCssSplitter::writeBundleFile($bucketDir, $filename, $scopedCss);
        if ($written === null) {
            return $linkTagHtml;
        }

        $manifest['bundles'][$bundleKey] = $written;
        $this->pruneMultiPostBundles($manifest);
        $this->writeManifest($manifest);

        return $this->rewriteTagForBundle($linkTagHtml, $urlInfo, $written['filename'], $written['hash']);
    }

    /**
     * Rebuild the placement manifest and site-wide shared/unmanaged bundles immediately.
     * Useful right after an import/undo/cleanup or from diagnostic/benchmark tooling.
     *
     * @return array<string, mixed>|null Summary of the rebuilt manifest, or null if Oxygen cache is unavailable.
     */
    public function rebuildManifestAndSiteBundles(?string $sourceHash = null): ?array
    {
        $bucketDir = ($this->bucketDirProvider)();
        if ($bucketDir === null || $bucketDir === '' || !is_dir($bucketDir)) {
            return null;
        }

        $storeSelectors = ($this->storeSelectorsProvider)();
        $cacheStore = ($this->cacheStoreProvider)();
        if ($storeSelectors === [] || $cacheStore === []) {
            self::invalidateManifest($bucketDir);
            return null;
        }

        if ($sourceHash === null || $sourceHash === '') {
            $sourceHash = self::computeSourceHashFromBucket($bucketDir, $cacheStore);
        }

        return $this->rebuildManifestLocked($sourceHash, $bucketDir, $storeSelectors, $cacheStore);
    }

    /**
     * Invalidate the entire local-CSS manifest (and purge stale split CSS files).
     */
    public static function invalidateManifest(?string $bucketDir = null): void
    {
        if (function_exists('delete_option')) {
            delete_option(LocalCssPlacement::MANIFEST_OPTION_KEY);
        }
        $dir = $bucketDir ?? self::defaultBucketDir();
        if (is_string($dir) && $dir !== '') {
            LocalCssSplitter::purgeSplitBundles($dir);
        }
    }

    /**
     * Invalidate cached bundle entries referencing a specific post after its
     * Oxygen tree (`_oxygen_data`) is edited or deleted.
     */
    public static function invalidatePost(int $postId, ?string $bucketDir = null): void
    {
        if ($postId < 1 || !function_exists('get_option')) {
            return;
        }
        $raw = get_option(LocalCssPlacement::MANIFEST_OPTION_KEY, null);
        $manifest = is_array($raw) ? $raw : (is_string($raw) ? json_decode($raw, true) : null);
        if (!is_array($manifest) || !is_array($manifest['bundles'] ?? null)) {
            return;
        }

        $dir = $bucketDir ?? self::defaultBucketDir();
        $changed = false;
        $needle = (string) $postId;

        foreach (array_keys($manifest['bundles']) as $bundleKey) {
            if (!is_string($bundleKey) || !str_starts_with($bundleKey, 'posts:')) {
                continue;
            }
            $ids = explode('-', substr($bundleKey, strlen('posts:')));
            if (!in_array($needle, $ids, true)) {
                continue;
            }
            $entry = $manifest['bundles'][$bundleKey];
            unset($manifest['bundles'][$bundleKey]);
            $changed = true;
            if (is_string($dir) && $dir !== '' && is_array($entry) && is_string($entry['filename'] ?? null) && $entry['filename'] !== '') {
                $path = rtrim($dir, '/\\') . DIRECTORY_SEPARATOR . $entry['filename'];
                if (is_file($path)) {
                    // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink -- Removing stale post-scoped CSS bundle.
                    @unlink($path);
                }
            }
        }

        if ($changed) {
            self::persistManifestOption($manifest);
        }
    }

    /**
     * WordPress hook callback for `updated_post_meta` / `added_post_meta` / `deleted_post_meta`.
     */
    public static function handlePostMetaChange(mixed $metaId, mixed $objectId, mixed $metaKey): void
    {
        if ($metaKey !== self::OXYGEN_TREE_META_KEY) {
            return;
        }
        $postId = is_numeric($objectId) ? (int) $objectId : 0;
        if ($postId > 0) {
            self::invalidatePost($postId);
        }
    }

    /**
     * WordPress hook callback for `update_option_oxygen_oxy_selectors_json_string`.
     */
    public static function handleSelectorsOptionChange(): void
    {
        self::invalidateManifest();
    }

    /**
     * WordPress hook callback for CSS-C's `ohc_style_placement_transitions` action.
     *
     * Because CSS-B keeps 100% native Oxygen selectors in the store and delivers
     * per-page exact-order slices from Oxygen's `oxy-selectors.json`, any promotion,
     * demotion, stash, restoration, or removal planned by CSS-C is a clean atomic
     * manifest/bundle rewrite with zero DOM or element-tree mutation required.
     *
     * @param mixed $combinedPlan Transition plan (`['selectors' => ..., 'variables' => ...]`).
     * @param mixed $postId       Triggering post ID (optional).
     * @param mixed $mode         Lifecycle mode (`import`, `replace`, `undo`, `trash`, `delete`, `restore`).
     */
    public static function handlePlacementTransitions(mixed $combinedPlan = [], mixed $postId = 0, mixed $mode = ''): void
    {
        unset($mode);
        $selPlan = is_array($combinedPlan) && is_array($combinedPlan['selectors'] ?? null)
            ? $combinedPlan['selectors']
            : (is_array($combinedPlan) ? $combinedPlan : []);

        $hasGlobalTransition = false;
        foreach (['promotions', 'demotions', 'removals', 'stashes', 'restorations'] as $bucket) {
            if (!empty($selPlan[$bucket]) && is_array($selPlan[$bucket])) {
                $hasGlobalTransition = true;
                break;
            }
        }

        if ($hasGlobalTransition) {
            self::invalidateManifest();
            return;
        }

        $pid = is_numeric($postId) ? (int) $postId : 0;
        if ($pid > 0) {
            self::invalidatePost($pid);
        }
    }

    /**
     * @param list<array<string, mixed>> $storeSelectors
     * @param list<array<string, mixed>> $cacheStore
     * @return array<string, mixed>|null
     */
    private function rebuildManifestLocked(
        string $sourceHash,
        string $bucketDir,
        array $storeSelectors,
        array $cacheStore
    ): ?array {
        $registry = $this->journal()->readSelectorRegistry();
        $journals = $this->journal()->readAllCompleted();
        $classification = LocalCssPlacement::classifySelectorPlacement($registry, $journals, $storeSelectors);

        LocalCssSplitter::purgeSplitBundles($bucketDir);

        $siteSharedCss = LocalCssSplitter::buildSiteSharedCss($cacheStore, $classification);
        $siteSharedMeta = ['filename' => '', 'hash' => '', 'bytes' => 0];
        if (trim($siteSharedCss) !== '') {
            $written = LocalCssSplitter::writeBundleFile($bucketDir, LocalCssSplitter::SITE_SHARED_FILENAME, $siteSharedCss);
            if ($written === null) {
                return null;
            }
            $siteSharedMeta = $written;
        }

        $unmanagedCss = LocalCssSplitter::buildUnmanagedOnlyCss($cacheStore, $classification['unmanagedIds']);
        $unmanagedMeta = ['filename' => '', 'hash' => '', 'bytes' => 0];
        if (trim($unmanagedCss) !== '') {
            $written = LocalCssSplitter::writeBundleFile($bucketDir, LocalCssSplitter::UNMANAGED_FILENAME, $unmanagedCss);
            if ($written === null) {
                return null;
            }
            $unmanagedMeta = $written;
        }

        $manifest = [
            'version' => self::MANIFEST_SCHEMA_VERSION,
            'sourceHash' => $sourceHash,
            'updatedAt' => time(),
            'promotionThreshold' => $classification['promotionThreshold'],
            'counts' => $classification['counts'],
            'unmanagedIds' => array_keys($classification['unmanagedIds']),
            'siteSharedBundle' => $siteSharedMeta,
            'unmanagedBundle' => $unmanagedMeta,
            'bundles' => [],
        ];

        $this->writeManifest($manifest);
        return $manifest;
    }

    /**
     * @param array{baseUrl: string, bdVer: ?string} $urlInfo
     */
    private function rewriteTagForBundle(string $linkTagHtml, array $urlInfo, string $filename, string $hash): string
    {
        $url = rtrim($urlInfo['baseUrl'], '/') . '/' . $filename . '?v=' . rawurlencode($hash);
        if ($urlInfo['bdVer'] !== null && $urlInfo['bdVer'] !== '') {
            $url .= '&bd_ver=' . rawurlencode($urlInfo['bdVer']);
        }
        return LocalCssSplitter::replaceStylesheetHref($linkTagHtml, $url);
    }

    /**
     * @param list<int> $postIds
     * @return list<int>
     */
    private function normalizePostIds(array $postIds): array
    {
        $clean = array_values(array_unique(array_filter(array_map('intval', $postIds), static fn (int $p): bool => $p > 0)));
        sort($clean, SORT_NUMERIC);
        return $clean;
    }

    /**
     * Keep multi-post bundle entries bounded to prevent unbounded manifest/disk growth.
     *
     * @param array<string, mixed> $manifest
     */
    private function pruneMultiPostBundles(array &$manifest): void
    {
        if (!is_array($manifest['bundles'] ?? null)) {
            return;
        }
        $multiKeys = [];
        foreach (array_keys($manifest['bundles']) as $key) {
            if (is_string($key) && str_starts_with($key, 'posts:') && str_contains(substr($key, 6), '-')) {
                $multiKeys[] = $key;
            }
        }
        $excess = count($multiKeys) - LocalCssSplitter::MAX_MULTI_POST_BUNDLES;
        if ($excess <= 0) {
            return;
        }
        for ($i = 0; $i < $excess; $i++) {
            unset($manifest['bundles'][$multiKeys[$i]]);
        }
    }

    /**
     * @return array<string, mixed>|null
     */
    private function readManifest(): ?array
    {
        if (!function_exists('get_option')) {
            return null;
        }
        $raw = get_option(LocalCssPlacement::MANIFEST_OPTION_KEY, null);
        if (is_array($raw)) {
            return ($raw['version'] ?? 0) === self::MANIFEST_SCHEMA_VERSION ? $raw : null;
        }
        if (is_string($raw) && $raw !== '') {
            $decoded = json_decode($raw, true);
            if (is_array($decoded) && ($decoded['version'] ?? 0) === self::MANIFEST_SCHEMA_VERSION) {
                return $decoded;
            }
        }
        return null;
    }

    /**
     * @param array<string, mixed> $manifest
     */
    private function writeManifest(array $manifest): void
    {
        self::persistManifestOption($manifest);
    }

    /**
     * @param array<string, mixed> $manifest
     */
    private static function persistManifestOption(array $manifest): void
    {
        if (!function_exists('update_option')) {
            return;
        }
        $encoded = function_exists('wp_json_encode') ? wp_json_encode($manifest) : json_encode($manifest);
        if (!is_string($encoded) || $encoded === '') {
            return;
        }
        if (function_exists('get_option') && get_option(LocalCssPlacement::MANIFEST_OPTION_KEY, null) === null && function_exists('add_option')) {
            add_option(LocalCssPlacement::MANIFEST_OPTION_KEY, $encoded, '', false);
            return;
        }
        update_option(LocalCssPlacement::MANIFEST_OPTION_KEY, $encoded, false);
    }

    /**
     * @param list<array<string, mixed>> $cacheStore
     */
    private static function computeSourceHashFromBucket(string $bucketDir, array $cacheStore): string
    {
        $selectorsPath = rtrim($bucketDir, '/\\') . DIRECTORY_SEPARATOR . 'selectors.css';
        if (is_file($selectorsPath) && is_readable($selectorsPath)) {
            $hash = md5_file($selectorsPath);
            if (is_string($hash)) {
                return $hash;
            }
        }
        $concat = '';
        foreach ($cacheStore as $entry) {
            if (is_string($entry['css'] ?? null)) {
                $concat .= $entry['css'];
            }
        }
        return md5($concat);
    }

    public static function defaultBucketDir(): ?string
    {
        if (
            function_exists('\Breakdance\Filesystem\HelperFunctions\get_bucket_abs_path')
            && class_exists('\Breakdance\Filesystem\Consts')
        ) {
            $path = \Breakdance\Filesystem\HelperFunctions\get_bucket_abs_path(
                \Breakdance\Filesystem\Consts::BREAKDANCE_FS_BUCKET_CSS
            );
            if (is_string($path) && $path !== '') {
                return $path;
            }
        }
        if (function_exists('wp_upload_dir')) {
            $uploads = wp_upload_dir();
            if (is_array($uploads) && is_string($uploads['basedir'] ?? null) && $uploads['basedir'] !== '') {
                return rtrim($uploads['basedir'], '/\\') . '/oxygen/css';
            }
        }
        return null;
    }

    /**
     * @return list<array<string, mixed>>
     */
    public static function defaultStoreSelectors(): array
    {
        if (function_exists('\Breakdance\BreakdanceOxygen\Selectors\getOxySelectors')) {
            $selectors = \Breakdance\BreakdanceOxygen\Selectors\getOxySelectors();
            if (is_array($selectors)) {
                return array_values(array_filter($selectors, 'is_array'));
            }
        }
        return [];
    }

    /**
     * @return list<array<string, mixed>>
     */
    public static function defaultCacheStore(): array
    {
        if (function_exists('\Breakdance\BreakdanceOxygen\Selectors\getSelectorsCacheStore')) {
            $store = \Breakdance\BreakdanceOxygen\Selectors\getSelectorsCacheStore();
            if (is_array($store)) {
                return array_values(array_filter($store, 'is_array'));
            }
        }
        return [];
    }

    /**
     * @return list<int>
     */
    public static function defaultRenderedPostIds(): array
    {
        $ids = [];
        if (class_exists('\Breakdance\Render\ScriptAndStyleHolder')) {
            $holder = \Breakdance\Render\ScriptAndStyleHolder::getInstance();
            if (is_object($holder) && method_exists($holder, 'getPostsGeneratedCssFilePaths')) {
                $paths = $holder->getPostsGeneratedCssFilePaths();
                if (is_array($paths)) {
                    foreach (array_keys($paths) as $postId) {
                        $pid = (int) $postId;
                        if ($pid > 0) {
                            $ids[$pid] = true;
                        }
                    }
                }
            }
        }

        if (function_exists('is_singular') && is_singular() && function_exists('get_queried_object_id')) {
            $queried = (int) get_queried_object_id();
            if ($queried > 0) {
                $ids[$queried] = true;
            }
        }

        $result = array_keys($ids);
        sort($result, SORT_NUMERIC);
        return $result;
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function defaultPostTree(int $postId): ?array
    {
        if ($postId < 1) {
            return null;
        }
        if (function_exists('\Breakdance\Data\get_tree')) {
            $tree = \Breakdance\Data\get_tree($postId);
            if (is_array($tree)) {
                return $tree;
            }
        }
        return null;
    }

    public static function defaultIsBuilderRequest(): bool
    {
        if (function_exists('is_admin') && is_admin()) {
            return true;
        }
        if (function_exists('\Breakdance\Render\isRequestFromBuilderIframe') && \Breakdance\Render\isRequestFromBuilderIframe()) {
            return true;
        }
        if (function_exists('\Breakdance\Render\isRequestFromBrowserIframe') && \Breakdance\Render\isRequestFromBrowserIframe()) {
            return true;
        }
        // phpcs:disable WordPress.Security.NonceVerification.Recommended -- Read-only Oxygen builder iframe route detection.
        if (
            !empty($_GET['breakdance_iframe'])
            || !empty($_GET['oxygen_iframe'])
            || !empty($_GET['breakdance_gutenberg_iframe'])
            || (defined('OXYGEN_IFRAME') && OXYGEN_IFRAME)
        ) {
            return true;
        }
        // phpcs:enable WordPress.Security.NonceVerification.Recommended
        return false;
    }
}
