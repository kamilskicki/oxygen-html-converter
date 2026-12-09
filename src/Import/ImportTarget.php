<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use InvalidArgumentException;

/**
 * Target destination for an Oxygen HTML import: either an existing post or a new draft.
 */
final readonly class ImportTarget
{
    private function __construct(
        public ?int $postId,
        public string $title,
        public string $postType,
    ) {
    }

    /**
     * Target an existing WordPress post by ID.
     *
     * @throws InvalidArgumentException When post ID is not a positive integer.
     */
    public static function existingPost(int $postId): self
    {
        if ($postId < 1) {
            throw new InvalidArgumentException(
                esc_html__('Target post ID must be a positive integer.', 'oxygen-html-converter')
            );
        }

        return new self($postId, '', '');
    }

    /**
     * Target a new WordPress draft post.
     *
     * @throws InvalidArgumentException When post type is invalid.
     */
    public static function createDraft(string $title = '', string $postType = 'page'): self
    {
        $sanitizedPostType = preg_replace('/[^a-z0-9_-]/', '', strtolower(trim($postType)));
        if (!is_string($sanitizedPostType) || $sanitizedPostType === '') {
            throw new InvalidArgumentException(
                esc_html__('Target post type must be a non-empty post type slug.', 'oxygen-html-converter')
            );
        }

        return new self(null, trim($title), $sanitizedPostType);
    }

    public function isNewDraft(): bool
    {
        return $this->postId === null;
    }
}
