<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

/**
 * Aggregated finding reported by DialectSanitizer when content is removed, neutralised, or moved.
 *
 * Security note: {@see self::$sample} intentionally preserves a truncated, raw
 * substring from the untrusted input for auditability. Any UI or HTML renderer
 * displaying findings MUST escape `$sample` (e.g. `esc_html()` or DOM `textContent`)
 * before rendering it.
 */
final readonly class SanitizerFinding
{
    /**
     * @param string $type   Machine-readable finding category.
     * @param int    $count  Number of occurrences recorded for this type.
     * @param string $sample Raw truncated input sample (UNESCAPED — callers MUST escape for HTML output).
     */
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
