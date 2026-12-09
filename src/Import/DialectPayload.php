<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

use InvalidArgumentException;

/**
 * Immutable validated payload produced by the browser-side Oxygen dialect compiler.
 */
final readonly class DialectPayload
{
    public const DEFAULT_MAX_HTML_BYTES = 2097152; // 2 MiB
    public const DEFAULT_MAX_CSS_BYTES = 2097152; // 2 MiB
    public const DEFAULT_MAX_LEFTOVER_CSS_BYTES = 524288; // 512 KiB

    /**
     * @param string               $html        Body HTML fragment.
     * @param string               $css         Oxygen dialect CSS stylesheet.
     * @param string               $leftoverCss Leftover CSS (web fonts, verbatim media blocks, etc.).
     * @param array<string, mixed> $report      Compiler metadata report.
     */
    public function __construct(
        public string $html,
        public string $css = '',
        public string $leftoverCss = '',
        public array $report = [],
    ) {
    }

    /**
     * Construct and validate a DialectPayload from untrusted input data.
     *
     * @param array<string, mixed> $data   Decoded client payload.
     * @param array<string, mixed> $limits Optional byte limits: maxHtmlBytes, maxCssBytes, maxLeftoverCssBytes.
     *
     * @throws InvalidArgumentException When field types or byte size limits are violated.
     */
    public static function fromArray(array $data, array $limits = []): self
    {
        $maxHtmlBytes = self::resolveLimit($limits, 'maxHtmlBytes', self::DEFAULT_MAX_HTML_BYTES);
        $maxCssBytes = self::resolveLimit($limits, 'maxCssBytes', self::DEFAULT_MAX_CSS_BYTES);
        $maxLeftoverCssBytes = self::resolveLimit(
            $limits,
            'maxLeftoverCssBytes',
            self::DEFAULT_MAX_LEFTOVER_CSS_BYTES
        );

        if (!array_key_exists('html', $data) || !is_string($data['html'])) {
            throw new InvalidArgumentException(
                esc_html__('Import payload field "html" must be a string.', 'oxygen-html-converter')
            );
        }

        $html = $data['html'];

        if (array_key_exists('css', $data) && !is_string($data['css'])) {
            throw new InvalidArgumentException(
                esc_html__('Import payload field "css" must be a string.', 'oxygen-html-converter')
            );
        }

        $css = isset($data['css']) ? (string) $data['css'] : '';

        if (array_key_exists('leftoverCss', $data) && !is_string($data['leftoverCss'])) {
            throw new InvalidArgumentException(
                esc_html__('Import payload field "leftoverCss" must be a string.', 'oxygen-html-converter')
            );
        }

        $leftoverCss = isset($data['leftoverCss']) ? (string) $data['leftoverCss'] : '';

        if (array_key_exists('report', $data) && !is_array($data['report'])) {
            throw new InvalidArgumentException(
                esc_html__('Import payload field "report" must be an array.', 'oxygen-html-converter')
            );
        }

        /** @var array<string, mixed> $report */
        $report = $data['report'] ?? [];

        if (strlen($html) > $maxHtmlBytes) {
            throw new InvalidArgumentException(
                esc_html(
                    sprintf(
                        /* translators: 1: actual byte size, 2: maximum allowed byte size. */
                        __('Import HTML payload (%1$d bytes) exceeds maximum allowed size (%2$d bytes).', 'oxygen-html-converter'),
                        strlen($html),
                        $maxHtmlBytes
                    )
                )
            );
        }

        if (strlen($css) > $maxCssBytes) {
            throw new InvalidArgumentException(
                esc_html(
                    sprintf(
                        /* translators: 1: actual byte size, 2: maximum allowed byte size. */
                        __('Import CSS payload (%1$d bytes) exceeds maximum allowed size (%2$d bytes).', 'oxygen-html-converter'),
                        strlen($css),
                        $maxCssBytes
                    )
                )
            );
        }

        if (strlen($leftoverCss) > $maxLeftoverCssBytes) {
            throw new InvalidArgumentException(
                esc_html(
                    sprintf(
                        /* translators: 1: actual byte size, 2: maximum allowed byte size. */
                        __('Import leftover CSS payload (%1$d bytes) exceeds maximum allowed size (%2$d bytes).', 'oxygen-html-converter'),
                        strlen($leftoverCss),
                        $maxLeftoverCssBytes
                    )
                )
            );
        }

        return new self($html, $css, $leftoverCss, $report);
    }

    /**
     * @return array{html: string, css: string, leftoverCss: string, report: array<string, mixed>}
     */
    public function toArray(): array
    {
        return [
            'html' => $this->html,
            'css' => $this->css,
            'leftoverCss' => $this->leftoverCss,
            'report' => $this->report,
        ];
    }

    /**
     * @param array<string, mixed> $limits
     */
    private static function resolveLimit(array $limits, string $key, int $default): int
    {
        if (!array_key_exists($key, $limits)) {
            return $default;
        }

        $value = $limits[$key];
        if (!is_int($value) || $value < 1) {
            throw new InvalidArgumentException(
                esc_html(
                    sprintf(
                        /* translators: %s: limit configuration key name. */
                        __('Payload size limit "%s" must be a positive integer.', 'oxygen-html-converter'),
                        $key
                    )
                )
            );
        }

        return $value;
    }
}
