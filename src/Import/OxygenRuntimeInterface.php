<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use WP_Error;

/**
 * Abstraction over Oxygen Builder 6.2+ runtime detection, tree persistence,
 * first-party html-to-page invocation, design store snapshots, and CSS cache rebuilds.
 */
interface OxygenRuntimeInterface
{
    /**
     * Detected Oxygen Builder version string, or null when Oxygen is not active.
     */
    public function version(): ?string;

    /**
     * Whether Oxygen >= 6.2.0 is running in Oxygen mode with the first-party
     * html-to-page importer and PHP DOM extensions available.
     */
    public function isSupported(): bool;

    /**
     * Human-readable (translated) explanation when isSupported() is false; null when supported.
     */
    public function unsupportedReason(): ?string;

    /**
     * Registered max-width-only breakpoint widths in descending order (px),
     * falling back to Oxygen's built-in breakpoints when unavailable.
     *
     * @return list<int>
     */
    public function breakpointMaxWidths(): array;

    /**
     * The site's canonical CSS class prefix (including trailing dash), or null if unavailable.
     */
    public function cssPrefix(): ?string;

    /**
     * Read the stored Oxygen element tree for a post, or null if the post has no tree yet.
     *
     * @return array<string, mixed>|null
     */
    public function readTree(int $postId): ?array;

    /**
     * Persist an Oxygen element tree to a post and regenerate its post CSS cache.
     *
     * @param array<string, mixed> $tree
     */
    public function saveTree(array $tree, int $postId): void;

    /**
     * Remove stored Oxygen tree metadata for a post (used when rolling back a post
     * that had no Oxygen data prior to import).
     */
    public function deleteTree(int $postId): void;

    /**
     * Invoke Oxygen's first-party html-to-page importer under the design lock.
     *
     * @param int                  $postId Target post ID.
     * @param string               $html   Combined `<style>...</style><body>` fragment.
     * @param array<string, mixed> $args   Optional importer arguments (parent_id, position, collection, variables_collection).
     * @return array<string, mixed>|WP_Error
     */
    public function htmlToPage(int $postId, string $html, array $args = []): array|WP_Error;

    /**
     * Capture a snapshot of Oxygen's global design store (selectors + variables + collections).
     *
     * @return array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * }
     */
    public function snapshotDesignStore(): array;

    /**
     * Restore Oxygen's global design store (selectors + variables + collections) from a snapshot.
     *
     * @param array<string, mixed> $snapshot
     */
    public function restoreDesignStore(array $snapshot): void;

    /**
     * Rebuild Oxygen's global and (when $postId > 0) per-post CSS caches after a restore.
     */
    public function regenerateCss(int $postId): void;

    /**
     * Build the Oxygen visual builder edit URL for a post.
     */
    public function builderEditUrl(int $postId): string;
}
