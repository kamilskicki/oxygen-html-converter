<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

/**
 * Immutable outcome of an import or undo operation.
 */
final readonly class ImportResult
{
    /**
     * @param bool                   $success            Whether the operation succeeded.
     * @param int|null               $postId             Target WordPress post ID when known.
     * @param string                 $editUrl            Oxygen builder edit URL for the post.
     * @param string                 $viewUrl            Frontend permalink URL for the post.
     * @param list<int>              $insertedElementIds Top-level inserted element IDs.
     * @param array<string, int>     $counts             Summary counters (selectors, variables, etc.).
     * @param list<string>           $vendorWarnings     Warnings returned verbatim by Oxygen's importer.
     * @param list<SanitizerFinding> $sanitizerFindings  Findings reported by DialectSanitizer.
     * @param float                  $durationMs         Total elapsed duration in milliseconds.
     * @param string|null            $error              Human-readable error reason when failed.
     * @param string|null            $errorCode          Machine-readable error code when failed.
     * @param bool                   $rolledBack         Whether a snapshot rollback was executed after failure.
     * @param int|null               $cssCodeElementId   ID of the appended CssCode node when leftover CSS existed.
     */
    public function __construct(
        public bool $success,
        public ?int $postId,
        public string $editUrl = '',
        public string $viewUrl = '',
        public array $insertedElementIds = [],
        public array $counts = [],
        public array $vendorWarnings = [],
        public array $sanitizerFindings = [],
        public float $durationMs = 0.0,
        public ?string $error = null,
        public ?string $errorCode = null,
        public bool $rolledBack = false,
        public ?int $cssCodeElementId = null,
    ) {
    }

    /**
     * @param list<int>              $insertedElementIds
     * @param array<string, int>     $counts
     * @param list<string>           $vendorWarnings
     * @param list<SanitizerFinding> $sanitizerFindings
     */
    public static function succeeded(
        int $postId,
        string $editUrl,
        string $viewUrl,
        array $insertedElementIds = [],
        array $counts = [],
        array $vendorWarnings = [],
        array $sanitizerFindings = [],
        float $durationMs = 0.0,
        ?int $cssCodeElementId = null,
    ): self {
        return new self(
            true,
            $postId,
            $editUrl,
            $viewUrl,
            $insertedElementIds,
            $counts,
            $vendorWarnings,
            $sanitizerFindings,
            $durationMs,
            null,
            null,
            false,
            $cssCodeElementId,
        );
    }

    /**
     * @param list<SanitizerFinding> $sanitizerFindings
     * @param list<string>           $vendorWarnings
     */
    public static function failed(
        string $error,
        string $errorCode,
        ?int $postId = null,
        array $sanitizerFindings = [],
        array $vendorWarnings = [],
        float $durationMs = 0.0,
        bool $rolledBack = false,
    ): self {
        return new self(
            false,
            $postId,
            '',
            '',
            [],
            [],
            $vendorWarnings,
            $sanitizerFindings,
            $durationMs,
            $error,
            $errorCode,
            $rolledBack,
            null,
        );
    }

    /**
     * @return array<string, mixed>
     */
    public function toArray(): array
    {
        return [
            'success' => $this->success,
            'postId' => $this->postId,
            'editUrl' => $this->editUrl,
            'viewUrl' => $this->viewUrl,
            'insertedElementIds' => $this->insertedElementIds,
            'cssCodeElementId' => $this->cssCodeElementId,
            'counts' => $this->counts,
            'vendorWarnings' => $this->vendorWarnings,
            'sanitizerFindings' => array_map(
                static fn (SanitizerFinding $finding): array => $finding->toArray(),
                $this->sanitizerFindings
            ),
            'durationMs' => round($this->durationMs, 3),
            'error' => $this->error,
            'errorCode' => $this->errorCode,
            'rolledBack' => $this->rolledBack,
        ];
    }
}
