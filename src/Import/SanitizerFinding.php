<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

/**
 * Aggregated finding reported by DialectSanitizer when content is removed, neutralised, or moved.
 */
final readonly class SanitizerFinding
{
    public function __construct(
        public string $type,
        public int $count,
        public string $sample,
    ) {
    }

    /**
     * @return array{type: string, count: int, sample: string}
     */
    public function toArray(): array
    {
        return [
            'type' => $this->type,
            'count' => $this->count,
            'sample' => $this->sample,
        ];
    }
}
