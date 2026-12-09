<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Import;

/**
 * Single-pass streaming CSS tokenizer shared by every CSS security check and
 * dialect/leftover parser in DialectSanitizer.
 *
 * Implements consistent CSS Syntax Level 3 lexical rules everywhere:
 * - Comments are stripped outside strings and never terminate inside strings.
 * - Unescaped newlines terminate bad strings uniformly across all scanners.
 * - Backslash hex/char escapes are decoded for identifier, function, string,
 *   and unquoted url() inspection while preserving original raw slices.
 */
final class CssTokenizer
{
    public const T_WS = 'ws';
    public const T_IDENT = 'ident';
    public const T_AT = 'at';
    public const T_FUNCTION = 'func';
    public const T_URL = 'url';
    public const T_BAD_URL = 'bad_url';
    public const T_STRING = 'string';
    public const T_BAD_STRING = 'bad_string';
    public const T_CDO = 'cdo';
    public const T_CDC = 'cdc';
    public const T_LBRACE = '{';
    public const T_RBRACE = '}';
    public const T_LPAREN = '(';
    public const T_RPAREN = ')';
    public const T_LBRACKET = '[';
    public const T_RBRACKET = ']';
    public const T_SEMI = ';';
    public const T_COLON = ':';
    public const T_COMMA = ',';
    public const T_DELIM = 'delim';

    /** @var array{type: string, raw: string, value: string} */
    private const SINGLE_SPACE_TOKEN = ['type' => self::T_WS, 'raw' => ' ', 'value' => ' '];

    /** @var array<string, array{type: string, raw: string, value: string}> */
    private const PUNCT_TOKENS = [
        ':' => ['type' => self::T_COLON, 'raw' => ':', 'value' => ':'],
        ';' => ['type' => self::T_SEMI, 'raw' => ';', 'value' => ';'],
        '{' => ['type' => self::T_LBRACE, 'raw' => '{', 'value' => '{'],
        '}' => ['type' => self::T_RBRACE, 'raw' => '}', 'value' => '}'],
        '(' => ['type' => self::T_LPAREN, 'raw' => '(', 'value' => '('],
        ')' => ['type' => self::T_RPAREN, 'raw' => ')', 'value' => ')'],
        ',' => ['type' => self::T_COMMA, 'raw' => ',', 'value' => ','],
        '[' => ['type' => self::T_LBRACKET, 'raw' => '[', 'value' => '['],
        ']' => ['type' => self::T_RBRACKET, 'raw' => ']', 'value' => ']'],
        '.' => ['type' => self::T_DELIM, 'raw' => '.', 'value' => '.'],
        '#' => ['type' => self::T_DELIM, 'raw' => '#', 'value' => '#'],
    ];

    private int $len;
    private int $pos = 0;

    /** @var array{type: string, raw: string, value: string}|null */
    private ?array $peeked = null;

    public function __construct(private readonly string $input)
    {
        $this->len = strlen($input);
    }

    /**
     * @phpstan-impure
     * @return array{type: string, raw: string, value: string}|null
     */
    public function peek(): ?array
    {
        return $this->peeked ??= $this->readNext();
    }

    /**
     * @phpstan-impure
     * @return array{type: string, raw: string, value: string}|null
     */
    public function next(): ?array
    {
        if ($this->peeked !== null) {
            $token = $this->peeked;
            $this->peeked = null;
            return $token;
        }

        return $this->readNext();
    }

    /**
     * Push a single token back into the one-token lookahead buffer.
     *
     * @param array{type: string, raw: string, value: string} $token
     */
    public function unread(array $token): void
    {
        $this->peeked = $token;
    }

    /**
     * @return list<array{type: string, raw: string, value: string}>
     */
    public static function tokenizeAll(string $css): array
    {
        $tokenizer = new self($css);
        $tokens = [];
        while (($token = $tokenizer->next()) !== null) {
            $tokens[] = $token;
        }

        return $tokens;
    }

    /**
     * Decode CSS backslash escapes (line continuations, 1-6 hex digits, and char escapes).
     */
    public static function decodeEscapes(string $text): string
    {
        if (!str_contains($text, '\\')) {
            return $text;
        }

        $stripped = preg_replace('/\\\\(?:\r\n|[\r\n\f])/', '', $text);
        $text = is_string($stripped) ? $stripped : $text;

        $decoded = preg_replace_callback(
            '/\\\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?|([^\r\n\f]))/u',
            static function (array $m): string {
                if ($m[1] !== '') {
                    $cp = (int) hexdec($m[1]);
                    return ($cp <= 0 || $cp > 0x10FFFF || ($cp >= 0xD800 && $cp <= 0xDFFF))
                        ? ''
                        : (string) mb_chr($cp, 'UTF-8');
                }
                return $m[2];
            },
            $text
        );

        return is_string($decoded) ? $decoded : $text;
    }

    /**
     * @return array{type: string, raw: string, value: string}|null
     */
    private function readNext(): ?array
    {
        $css = $this->input;
        $len = $this->len;

        while ($this->pos < $len) {
            $pos = $this->pos;
            $ch = $css[$pos];

            if ($ch === '/' && $pos + 1 < $len && $css[$pos + 1] === '*') {
                $close = strpos($css, '*/', $pos + 2);
                $this->pos = $close === false ? $len : $close + 2;
                continue;
            }

            if ($ch === ' ') {
                $nextPos = $pos + 1;
                if ($nextPos >= $len || ($css[$nextPos] !== ' ' && $css[$nextPos] !== "\t" && $css[$nextPos] !== "\n" && $css[$nextPos] !== "\r" && $css[$nextPos] !== "\f")) {
                    $this->pos = $nextPos;
                    return self::SINGLE_SPACE_TOKEN;
                }
                $span = strspn($css, " \t\n\r\f", $pos);
                $this->pos = $pos + $span;
                return ['type' => self::T_WS, 'raw' => substr($css, $pos, $span), 'value' => ' '];
            }
            if ($ch === "\t" || $ch === "\n" || $ch === "\r" || $ch === "\f") {
                $span = strspn($css, " \t\n\r\f", $pos);
                $this->pos = $pos + $span;
                return ['type' => self::T_WS, 'raw' => substr($css, $pos, $span), 'value' => ' '];
            }

            if (isset(self::PUNCT_TOKENS[$ch])) {
                $this->pos = $pos + 1;
                return self::PUNCT_TOKENS[$ch];
            }

            if (
                ($ch >= 'a' && $ch <= 'z')
                || ($ch >= '0' && $ch <= '9')
                || ($ch >= 'A' && $ch <= 'Z')
                || $ch === '_'
            ) {
                $ident = $this->readIdentRaw();
                $decoded = str_contains($ident, '\\') ? self::decodeEscapes($ident) : $ident;

                if ($this->pos < $len && $css[$this->pos] === '(') {
                    $this->pos++;
                    $lower = strtolower($decoded);
                    if ($lower === 'url') {
                        $nextPos = $this->skipWsAndComments($this->pos);
                        if ($nextPos >= $len || ($css[$nextPos] !== '"' && $css[$nextPos] !== "'")) {
                            return $this->readUnquotedUrl($ident . '(', $nextPos);
                        }
                    }
                    return ['type' => self::T_FUNCTION, 'raw' => $ident . '(', 'value' => $lower];
                }

                return ['type' => self::T_IDENT, 'raw' => $ident, 'value' => $decoded];
            }

            if ($ch === '"' || $ch === "'") {
                return $this->readString($ch);
            }

            if ($ch === '<' && substr($css, $pos, 4) === '<!--') {
                $this->pos = $pos + 4;
                return ['type' => self::T_CDO, 'raw' => '<!--', 'value' => '<!--'];
            }
            if ($ch === '-' && substr($css, $pos, 3) === '-->') {
                $this->pos = $pos + 3;
                return ['type' => self::T_CDC, 'raw' => '-->', 'value' => '-->'];
            }

            if ($ch === '@') {
                $this->pos = $pos + 1;
                if ($this->pos < $len && $this->isIdentStart($this->pos)) {
                    $ident = $this->readIdentRaw();
                    return ['type' => self::T_AT, 'raw' => '@' . $ident, 'value' => strtolower(str_contains($ident, '\\') ? self::decodeEscapes($ident) : $ident)];
                }
                return ['type' => self::T_DELIM, 'raw' => '@', 'value' => '@'];
            }

            if ($this->isIdentStart($pos)) {
                $ident = $this->readIdentRaw();
                $decoded = str_contains($ident, '\\') ? self::decodeEscapes($ident) : $ident;

                if ($this->pos < $len && $css[$this->pos] === '(') {
                    $this->pos++;
                    $lower = strtolower($decoded);
                    if ($lower === 'url') {
                        $nextPos = $this->skipWsAndComments($this->pos);
                        if ($nextPos >= $len || ($css[$nextPos] !== '"' && $css[$nextPos] !== "'")) {
                            return $this->readUnquotedUrl($ident . '(', $nextPos);
                        }
                    }
                    return ['type' => self::T_FUNCTION, 'raw' => $ident . '(', 'value' => $lower];
                }

                return ['type' => self::T_IDENT, 'raw' => $ident, 'value' => $decoded];
            }

            $this->pos = $pos + 1;
            return ['type' => self::T_DELIM, 'raw' => $ch, 'value' => $ch];
        }

        return null;
    }

    private function skipWsAndComments(int $pos): int
    {
        $css = $this->input;
        $len = $this->len;
        while ($pos < $len) {
            $pos += strspn($css, " \t\n\r\f", $pos);
            if ($pos + 1 < $len && $css[$pos] === '/' && $css[$pos + 1] === '*') {
                $close = strpos($css, '*/', $pos + 2);
                $pos = $close === false ? $len : $close + 2;
                continue;
            }
            break;
        }
        return $pos;
    }

    /**
     * @return array{type: string, raw: string, value: string}
     */
    private function readString(string $quote): array
    {
        $css = $this->input;
        $len = $this->len;
        $start = $this->pos;
        $pos = $start + 1;
        $mask = $quote . "\\\n\r\f";

        while ($pos < $len) {
            $pos += strcspn($css, $mask, $pos);
            if ($pos >= $len) {
                break;
            }
            $ch = $css[$pos];
            if ($ch === $quote) {
                $pos++;
                $this->pos = $pos;
                return [
                    'type' => self::T_STRING,
                    'raw' => substr($css, $start, $pos - $start),
                    'value' => self::decodeEscapes(substr($css, $start + 1, $pos - $start - 2)),
                ];
            }
            if ($ch === '\\') {
                $pos += ($pos + 2 < $len && $css[$pos + 1] === "\r" && $css[$pos + 2] === "\n") ? 3 : 2;
                $pos = min($len, $pos);
                continue;
            }
            $this->pos = $pos;
            return [
                'type' => self::T_BAD_STRING,
                'raw' => substr($css, $start, $pos - $start),
                'value' => self::decodeEscapes(substr($css, $start + 1, $pos - $start - 1)),
            ];
        }

        $this->pos = $len;
        return ['type' => self::T_STRING, 'raw' => substr($css, $start), 'value' => self::decodeEscapes(substr($css, $start + 1))];
    }

    /**
     * @return array{type: string, raw: string, value: string}
     */
    private function readUnquotedUrl(string $prefix, int $urlStart): array
    {
        $css = $this->input;
        $len = $this->len;
        $rawStart = $this->pos - strlen($prefix);
        $pos = $urlStart;

        while ($pos < $len) {
            $pos += strcspn($css, ")\"'(\\\n\r\f \t", $pos);
            if ($pos >= $len) {
                break;
            }
            $ch = $css[$pos];
            if ($ch === ')') {
                $urlRaw = substr($css, $urlStart, $pos - $urlStart);
                $this->pos = $pos + 1;
                return ['type' => self::T_URL, 'raw' => substr($css, $rawStart, $this->pos - $rawStart), 'value' => self::decodeEscapes($urlRaw)];
            }
            if ($ch === ' ' || $ch === "\t" || $ch === "\n" || $ch === "\r" || $ch === "\f") {
                $urlEnd = $pos;
                $pos += strspn($css, " \t\n\r\f", $pos);
                if ($pos < $len && $css[$pos] === ')') {
                    $this->pos = $pos + 1;
                    return ['type' => self::T_URL, 'raw' => substr($css, $rawStart, $this->pos - $rawStart), 'value' => self::decodeEscapes(substr($css, $urlStart, $urlEnd - $urlStart))];
                }
                return $this->consumeBadUrl($rawStart, $pos);
            }
            if ($ch === '\\') {
                if ($pos + 1 < $len && str_contains("\n\r\f", $css[$pos + 1])) {
                    return $this->consumeBadUrl($rawStart, $pos);
                }
                $pos = min($len, $pos + 2);
                continue;
            }
            return $this->consumeBadUrl($rawStart, $pos);
        }

        $this->pos = $len;
        return ['type' => self::T_BAD_URL, 'raw' => substr($css, $rawStart), 'value' => ''];
    }

    /**
     * @return array{type: string, raw: string, value: string}
     */
    private function consumeBadUrl(int $rawStart, int $pos): array
    {
        $css = $this->input;
        $len = $this->len;
        while ($pos < $len) {
            $pos += strcspn($css, ")\\", $pos);
            if ($pos >= $len) {
                break;
            }
            if ($css[$pos] === '\\') {
                $pos = min($len, $pos + 2);
                continue;
            }
            $pos++;
            break;
        }
        $this->pos = $pos;
        return ['type' => self::T_BAD_URL, 'raw' => substr($css, $rawStart, $pos - $rawStart), 'value' => ''];
    }

    private function isIdentStart(int $pos): bool
    {
        $ch = $this->input[$pos];
        $ord = ord($ch);
        if (($ord >= 0x41 && $ord <= 0x5A) || ($ord >= 0x61 && $ord <= 0x7A) || ($ord >= 0x30 && $ord <= 0x39) || $ch === '_' || $ord >= 0x80) {
            return true;
        }
        if ($ch === '\\') {
            return $pos + 1 < $this->len && !str_contains("\n\r\f", $this->input[$pos + 1]);
        }
        if ($ch === '-' && $pos + 1 < $this->len) {
            return $this->input[$pos + 1] === '-' || $this->isIdentStart($pos + 1);
        }
        return false;
    }

    private function readIdentRaw(): string
    {
        $css = $this->input;
        $len = $this->len;
        $start = $this->pos;
        $pos = $start;
        $mask = " \t\n\r\f\"'\\/{}()[];:,@<>=+~|&!#$%^*?`.";

        while ($pos < $len) {
            $pos += strcspn($css, $mask, $pos);
            if ($pos >= $len || $css[$pos] !== '\\') {
                break;
            }
            if ($pos + 1 >= $len || str_contains("\n\r\f", $css[$pos + 1])) {
                break;
            }
            $pos++;
            $hexLen = strspn($css, '0123456789abcdefABCDEF', $pos, 6);
            if ($hexLen > 0) {
                $pos += $hexLen;
                if ($pos < $len) {
                    if ($css[$pos] === "\r" && $pos + 1 < $len && $css[$pos + 1] === "\n") {
                        $pos += 2;
                    } elseif (str_contains(" \t\n\r\f", $css[$pos])) {
                        $pos++;
                    }
                }
            } else {
                $pos++;
            }
        }

        $this->pos = $pos;
        return substr($css, $start, $pos - $start);
    }
}
