<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Css;

/**
 * Pure CSS bundle builder and atomic bucket-file writer for CSS-B ("Local").
 *
 * Consumes Oxygen's own pre-rendered per-selector cache (`oxy-selectors.json`)
 * so every emitted bundle is an exact-order subsequence of Oxygen's native
 * `selectors.css` — zero Twig re-rendering, zero parser drift, and 100% exact
 * cascade order relative to both user and plugin selectors.
 */
final class LocalCssSplitter
{
    public const SITE_SHARED_FILENAME = 'ohc-site-selectors.css';
    public const UNMANAGED_FILENAME = 'ohc-unmanaged-selectors.css';
    public const POST_BUNDLE_PREFIX = 'ohc-post-';
    public const MULTI_POST_BUNDLE_PREFIX = 'ohc-posts-';
    public const BUNDLE_SUFFIX = '-selectors.css';
    public const MAX_MULTI_POST_BUNDLES = 64;

    /**
     * Build the site-wide stylesheet containing ONLY unmanaged (user/site) selectors
     * plus promoted shared selectors (meeting the prevalence threshold), in exact
     * original cascade order.
     *
     * A page whose styles do not cross the promotion threshold adds 0 bytes here.
     *
     * @param list<array<string, mixed>> $cacheStore
     * @param array{
     *     states?: array<string, string>,
     *     localOwners: array<string, int>,
     *     localPosts?: array<string, list<int>>,
     *     unmanagedIds: array<string, true>
     * } $classification
     */
    public static function buildSiteSharedCss(array $cacheStore, array $classification): string
    {
        $states = is_array($classification['states'] ?? null) ? $classification['states'] : [];
        $localOwners = $classification['localOwners'];
        $localPosts = is_array($classification['localPosts'] ?? null) ? $classification['localPosts'] : [];
        $chunks = [];
        foreach ($cacheStore as $entry) {
            $id = is_string($entry['id'] ?? null) ? $entry['id'] : '';
            $css = is_string($entry['css'] ?? null) ? $entry['css'] : '';
            if ($id === '' || $css === '') {
                continue;
            }
            if (($states[$id] ?? null) === LocalCssPlacement::STATE_LOCAL || isset($localOwners[$id]) || isset($localPosts[$id])) {
                continue;
            }
            $chunks[] = $css;
        }
        return implode('', $chunks);
    }

    /**
     * Build the unmanaged-only stylesheet containing ONLY non-plugin (user/site)
     * Oxygen selectors, in exact original cascade order.
     *
     * Used for pages that render zero plugin-managed selectors (0 bytes of any
     * `.ohc-*` class, whether local or shared).
     *
     * @param list<array<string, mixed>> $cacheStore
     * @param array<string, true>        $unmanagedIds
     */
    public static function buildUnmanagedOnlyCss(array $cacheStore, array $unmanagedIds): string
    {
        $chunks = [];
        foreach ($cacheStore as $entry) {
            $id = is_string($entry['id'] ?? null) ? $entry['id'] : '';
            $css = is_string($entry['css'] ?? null) ? $entry['css'] : '';
            if ($id === '' || $css === '' || !isset($unmanagedIds[$id])) {
                continue;
            }
            $chunks[] = $css;
        }
        return implode('', $chunks);
    }

    /**
     * Build a post-scoped exact-order subsequence of Oxygen's `selectors.css`
     * containing ALL unmanaged (user/site) selectors plus ONLY the plugin-managed
     * selectors actually needed by the rendered post(s) on this page view.
     *
     * Preserving exact original order guarantees that a user selector created after
     * an imported class still overrides that imported class with identical cascade
     * semantics to stock `selectors.css`.
     *
     * @param list<array<string, mixed>> $cacheStore
     * @param array<string, true>        $neededSelectorIds
     * @param array<string, true>        $unmanagedIds
     */
    public static function buildPostScopedCss(
        array $cacheStore,
        array $neededSelectorIds,
        array $unmanagedIds
    ): string {
        $chunks = [];
        foreach ($cacheStore as $entry) {
            $id = is_string($entry['id'] ?? null) ? $entry['id'] : '';
            $css = is_string($entry['css'] ?? null) ? $entry['css'] : '';
            if ($id === '' || $css === '') {
                continue;
            }
            if (isset($unmanagedIds[$id]) || isset($neededSelectorIds[$id])) {
                $chunks[] = $css;
            }
        }
        return implode('', $chunks);
    }

    /**
     * Compute a deterministic cache filename for a set of rendered post IDs.
     *
     * @param list<int> $postIds Positive post IDs contributing needed plugin selectors.
     */
    public static function bundleFilenameForPosts(array $postIds): string
    {
        $clean = array_values(array_unique(array_filter(array_map('intval', $postIds), static fn (int $p): bool => $p > 0)));
        sort($clean, SORT_NUMERIC);

        if ($clean === []) {
            return self::UNMANAGED_FILENAME;
        }
        if (count($clean) === 1) {
            return self::POST_BUNDLE_PREFIX . $clean[0] . self::BUNDLE_SUFFIX;
        }

        $joined = implode('-', $clean);
        if (strlen($joined) <= 48) {
            return self::MULTI_POST_BUNDLE_PREFIX . $joined . self::BUNDLE_SUFFIX;
        }

        return self::MULTI_POST_BUNDLE_PREFIX . substr(md5($joined), 0, 12) . self::BUNDLE_SUFFIX;
    }

    /**
     * Extract the cache-busting `?v=<hash>` version token from Oxygen's `<link>`
     * tag for `selectors.css`. Returns null if the tag does not reference `selectors.css`.
     */
    public static function extractSelectorsCssVersionHash(string $linkTagHtml): ?string
    {
        if (preg_match('/href\s*=\s*(?:"([^"]+)"|\'([^\']+)\')/i', $linkTagHtml, $m) !== 1) {
            return null;
        }
        $rawHref = html_entity_decode($m[1] !== '' ? $m[1] : $m[2], ENT_QUOTES, 'UTF-8');
        $path = (string) (parse_url($rawHref, PHP_URL_PATH) ?: '');
        if (!str_ends_with($path, '/selectors.css') && $path !== 'selectors.css') {
            return null;
        }
        $query = (string) (parse_url($rawHref, PHP_URL_QUERY) ?: '');
        if ($query !== '') {
            parse_str($query, $params);
            $v = $params['v'] ?? null;
            if (is_string($v) && $v !== '' && preg_match('/^[a-f0-9]{8,64}$/i', $v) === 1) {
                return strtolower($v);
            }
        }
        return 'unversioned';
    }

    /**
     * Extract the base directory URL containing `selectors.css` from Oxygen's `<link>` tag,
     * preserving scheme, host, path prefix, and optional `bd_ver` query arg.
     *
     * @return array{baseUrl: string, bdVer: ?string}|null
     */
    public static function extractBucketUrlInfo(string $linkTagHtml): ?array
    {
        if (preg_match('/href\s*=\s*(?:"([^"]+)"|\'([^\']+)\')/i', $linkTagHtml, $m) !== 1) {
            return null;
        }
        $rawHref = html_entity_decode($m[1] !== '' ? $m[1] : $m[2], ENT_QUOTES, 'UTF-8');
        $qPos = strpos($rawHref, '?');
        $noQuery = $qPos !== false ? substr($rawHref, 0, $qPos) : $rawHref;
        if (!str_ends_with($noQuery, '/selectors.css')) {
            return null;
        }
        $baseUrl = substr($noQuery, 0, -strlen('/selectors.css'));

        $bdVer = null;
        if ($qPos !== false) {
            parse_str(substr($rawHref, $qPos + 1), $params);
            if (is_string($params['bd_ver'] ?? null) && $params['bd_ver'] !== '') {
                $bdVer = $params['bd_ver'];
            }
        }

        return [
            'baseUrl' => $baseUrl,
            'bdVer' => $bdVer,
        ];
    }

    /**
     * Replace the `href` URL inside Oxygen's `<link rel="stylesheet" href="...">` tag.
     */
    public static function replaceStylesheetHref(string $linkTagHtml, string $newUrl): string
    {
        $escapedUrl = function_exists('esc_url')
            ? esc_url($newUrl)
            : htmlspecialchars($newUrl, ENT_QUOTES, 'UTF-8');

        $replaced = preg_replace(
            '/(href\s*=\s*)(?:"[^"]*"|\'[^\']*\')/i',
            '$1"' . str_replace(['\\', '$'], ['\\\\', '\\$'], $escapedUrl) . '"',
            $linkTagHtml,
            1
        );

        return is_string($replaced) ? $replaced : $linkTagHtml;
    }

    /**
     * Atomically write a CSS bundle file into Oxygen's CSS cache directory.
     *
     * @return array{filename: string, hash: string, bytes: int}|null
     */
    public static function writeBundleFile(string $bucketDir, string $filename, string $css): ?array
    {
        $bucketDir = rtrim($bucketDir, '/\\');
        if ($bucketDir === '' || !is_dir($bucketDir) || !is_writable($bucketDir)) {
            return null;
        }
        if (preg_match('/^ohc-[a-z0-9-]+\.css$/', $filename) !== 1) {
            return null;
        }

        $targetPath = $bucketDir . DIRECTORY_SEPARATOR . $filename;
        $tmpPath = $targetPath . '.tmp.' . getmypid() . '.' . bin2hex(random_bytes(4));

        // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Atomic cache write inside Oxygen's uploads CSS bucket.
        $written = @file_put_contents($tmpPath, $css, LOCK_EX);
        if ($written === false) {
            // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink -- Cleanup failed atomic temp file.
            @unlink($tmpPath);
            return null;
        }

        // phpcs:ignore WordPress.WP.AlternativeFunctions.rename_rename -- Atomic replace of cached CSS file.
        if (!@rename($tmpPath, $targetPath)) {
            // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink -- Cleanup temp file on rename failure.
            @unlink($tmpPath);
            // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Fallback direct write.
            if (@file_put_contents($targetPath, $css, LOCK_EX) === false) {
                return null;
            }
        }

        return [
            'filename' => $filename,
            'hash' => md5($css),
            'bytes' => strlen($css),
        ];
    }

    /**
     * Delete all plugin-generated split CSS bundle files from Oxygen's CSS cache directory.
     */
    public static function purgeSplitBundles(string $bucketDir): int
    {
        $bucketDir = rtrim($bucketDir, '/\\');
        if ($bucketDir === '' || !is_dir($bucketDir)) {
            return 0;
        }

        $patterns = [
            $bucketDir . DIRECTORY_SEPARATOR . self::SITE_SHARED_FILENAME,
            $bucketDir . DIRECTORY_SEPARATOR . self::UNMANAGED_FILENAME,
            $bucketDir . DIRECTORY_SEPARATOR . self::POST_BUNDLE_PREFIX . '*' . self::BUNDLE_SUFFIX,
            $bucketDir . DIRECTORY_SEPARATOR . self::MULTI_POST_BUNDLE_PREFIX . '*' . self::BUNDLE_SUFFIX,
        ];

        $removed = 0;
        foreach ($patterns as $pattern) {
            $matches = glob($pattern);
            if (!is_array($matches)) {
                continue;
            }
            foreach ($matches as $filePath) {
                if (is_file($filePath)) {
                    // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink -- Removing plugin-owned CSS cache file.
                    if (@unlink($filePath)) {
                        $removed++;
                    }
                }
            }
        }

        return $removed;
    }
}
