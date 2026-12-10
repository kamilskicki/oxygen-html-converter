<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

/**
 * Immutable result returned by DialectSanitizer.
 */
final readonly class SanitizerResult
{
    /**
     * @param string                 $html        Sanitised HTML body fragment.
     * @param string                 $css         Sanitised dialect CSS (strictly dialect grammar).
     * @param string                 $leftoverCss Sanitised leftover CSS (including moved non-dialect rules).
     * @param list<SanitizerFinding> $findings    Removed, neutralised, or moved items.
     */
    public function __construct(
        public string $html,
        public string $css,
        public string $leftoverCss,
        public array $findings = [],
    ) {
    }

    /**
     * @param array<string, mixed> $report
     */
    public function toPayload(array $report = []): DialectPayload
    {
        return new DialectPayload(
            $this->html,
            $this->css,
            $this->leftoverCss,
            $report,
        );
    }

    /**
     * @return list<array{type: string, count: int, sample: string}>
     */
    public function findingsAsArrays(): array
    {
        return array_map(
            static fn (SanitizerFinding $finding): array => $finding->toArray(),
            $this->findings
        );
    }
}
