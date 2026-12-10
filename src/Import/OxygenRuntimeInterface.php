<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use WP_Error;

/**
 * Abstraction over Oxygen Builder 6.2+ runtime detection, re-entrant design locking,
 * tree persistence, first-party html-to-page invocation, design store reads/writes,
 * CSS cache rebuilds, and Oxygen element shapes.
 */
interface OxygenRuntimeInterface
{
    /**
     * Detected Oxygen Builder version string, or null when Oxygen is not active.
     */
    public function version(): ?string;

    /**
     * Whether Oxygen >= 6.2.0 is running in Oxygen mode with the first-party
     * html-to-page importer, design lock, tree/design-store APIs, and DOM extensions.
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
     * Which host reset stylesheet the site loads ('modern' or 'classic').
     */
    public function hostResetKind(): string;

    /**
     * Versioned URL of Oxygen's active host reset stylesheet
     * (`plugin/themeless/modern-normalize.min.css` or `plugin/themeless/normalize.min.css`),
     * or null when Oxygen's plugin URL/file cannot be determined.
     */
    public function hostResetUrl(): ?string;

    /**
     * Authoritative allowlist of WordPress post types that can be targeted by imports
     * (derived from Oxygen's runtime settings and editable template/block/popup types).
     *
     * @return list<string>
     */
    public function allowedTargetPostTypes(): array;

    /**
     * Whether the current user has Oxygen's global design-store capability
     * (Full Access in Oxygen permissions or WordPress `manage_options`).
     */
    public function canManageDesignStore(): bool;

    /**
     * Execute `$callback` while holding Oxygen's re-entrant site-wide design lock.
     *
     * @template T
     * @param callable(): T $callback
     * @return T
     */
    public function withDesignLock(callable $callback): mixed;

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
     * Remove stored Oxygen tree metadata for a post (used when rolling back or undoing
     * a post that had no Oxygen data prior to import).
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
     * Read Oxygen's current global design store (selectors, variables, and collections).
     *
     * @return array{
     *     selectors: list<array<string, mixed>>,
     *     selectorCollections: list<string>,
     *     variables: list<array<string, mixed>>,
     *     variableCollections: list<string>
     * }
     */
    public function readDesignStore(): array;

    /**
     * Persist updated Oxygen global selectors and selector collections via the vendor API.
     *
     * @param list<array<string, mixed>> $selectors
     * @param list<string>               $collections
     */
    public function saveSelectors(array $selectors, array $collections): void;

    /**
     * Persist updated Oxygen global CSS variables and variable collections via the vendor API.
     *
     * @param list<array<string, mixed>> $variables
     * @param list<string>               $collections
     */
    public function saveVariables(array $variables, array $collections): void;

    /**
     * Rebuild Oxygen's global and (when $postId > 0) per-post CSS caches.
     */
    public function regenerateCss(int $postId): void;

    /**
     * Build the Oxygen visual builder edit URL for a post.
     */
    public function builderEditUrl(int $postId): string;

    /**
     * Whether an Oxygen element type slug can accept child elements (such as CssCode).
     */
    public function isContainerElementType(string $type): bool;

    /**
     * Construct an Oxygen CssCode element node for leftover CSS.
     *
     * @return array<string, mixed>
     */
    public function makeCssCodeNode(int $id, string $cssCode, string $label): array;

    /**
     * Scan Oxygen tree post meta of all posts other than `$excludePostId` in bounded
     * chunks (single pass for all candidates) to find which candidate selector or
     * variable identifiers/names are still referenced elsewhere on the site.
     *
     * @param int          $excludePostId   Post ID to skip (0 scans every post).
     * @param list<string> $selectorNeedles Candidate selector IDs and names.
     * @param list<string> $variableNeedles Candidate variable IDs and CSS variable names.
     * @return array{selectors: array<string, true>, variables: array<string, true>}
     */
    public function findReferencedDesignTokensInOtherTrees(
        int $excludePostId,
        array $selectorNeedles,
        array $variableNeedles
    ): array;
}
