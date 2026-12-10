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

    private const ASCII_IDENT_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';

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

    /** @var array{type: string, raw: string, value: string, commentBefore?: bool}|null */
    private ?array $peeked = null;

    public function __construct(private readonly string $input)
    {
        $this->len = strlen($input);
    }

    /**
     * @phpstan-impure
     * @return array{type: string, raw: string, value: string, commentBefore?: bool}|null
     */
    public function peek(): ?array
    {
        return $this->peeked ??= $this->readNext();
    }

    /**
     * @phpstan-impure
     * @return array{type: string, raw: string, value: string, commentBefore?: bool}|null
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
     * @param array{type: string, raw: string, value: string, commentBefore?: bool} $token
     */
    public function unread(array $token): void
    {
        $this->peeked = $token;
    }

    /**
     * Fast-path matcher for a strictly flat, ASCII-only single class rule of the form
     * `.class-name { prop: val; ... }` containing zero comments, strings, escapes, functions,
     * brackets, nesting, at-rules, or angle brackets. Returns `[className, rawBody]` and
     * advances the tokenizer past `}` ONLY when the rule matches this strict allowlist;
     * otherwise leaves tokenizer state untouched and returns null so the caller falls back
     * to the full streaming tokenizer.
     *
     * @return array{0: string, 1: string}|null
     */
    public function consumeSimpleAsciiClassRule(): ?array
    {
        if ($this->peeked !== null) {
            if (
                $this->peeked['type'] !== self::T_DELIM
                || $this->peeked['raw'] !== '.'
                || !empty($this->peeked['commentBefore'])
                || $this->pos < 1
                || $this->input[$this->pos - 1] !== '.'
            ) {
                return null;
            }
            $startPos = $this->pos - 1;
        } else {
            $startPos = $this->pos;
            if ($startPos >= $this->len || $this->input[$startPos] !== '.') {
                return null;
            }
        }

        if (
            preg_match(
                '/\G\.([a-zA-Z][a-zA-Z0-9_-]*)[ \t\r\n]*\{([a-zA-Z0-9_#.,:%+! \t\r\n;-]+)\}/',
                $this->input,
                $m,
                0,
                $startPos
            ) !== 1
        ) {
            return null;
        }

        $this->pos = $startPos + strlen($m[0]);
        $this->peeked = null;
        return [$m[1], $m[2]];
    }

    /**
     * Save current tokenizer cursor state (for zero-copy fallback when a speculative fast path declines).
     *
     * @return array{pos: int, peeked: array{type: string, raw: string, value: string, commentBefore?: bool}|null}
     */
    public function saveState(): array
    {
        return ['pos' => $this->pos, 'peeked' => $this->peeked];
    }

    /**
     * @param array{pos: int, peeked: array{type: string, raw: string, value: string, commentBefore?: bool}|null} $state
     */
    public function restoreState(array $state): void
    {
        $this->pos = $state['pos'];
        $this->peeked = $state['peeked'];
    }

    /**
     * @return list<array{type: string, raw: string, value: string, commentBefore?: bool}>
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
     * Return true when concatenating `$prev['raw'] . $curr['raw']` could form a CSS comment
     * delimiter (`/*` or `*\/`) or fuse adjacent tokens into a different CSS token.
     *
     * @param array{type: string, raw: string, value: string, commentBefore?: bool} $prev
     * @param array{type: string, raw: string, value: string, commentBefore?: bool} $curr
     */
    public static function tokensNeedSeparator(array $prev, array $curr): bool
    {
        $prevType = $prev['type'];
        $currType = $curr['type'];
        if ($prevType === self::T_WS || $currType === self::T_WS) {
            return false;
        }

        $prevRaw = $prev['raw'];
        $currRaw = $curr['raw'];
        if ($prevRaw === '' || $currRaw === '') {
            return false;
        }

        $prevLast = $prevRaw[strlen($prevRaw) - 1];
        $currFirst = $currRaw[0];

        // Never allow comment opener `/*` or closer `*/` across adjacent tokens.
        if (($prevLast === '/' && $currFirst === '*') || ($prevLast === '*' && $currFirst === '/')) {
            return true;
        }

        // Never allow a lone backslash delim to escape the following token.
        if ($prevType === self::T_DELIM && $prevRaw === '\\') {
            return true;
        }

        $currStartsIdentLike = $currType === self::T_IDENT
            || $currType === self::T_FUNCTION
            || $currType === self::T_URL
            || $currType === self::T_BAD_URL
            || $currFirst === '-'
            || $currFirst === '\\';

        if ($prevType === self::T_IDENT || $prevType === self::T_AT) {
            if ($currStartsIdentLike || $currType === self::T_LPAREN) {
                return true;
            }
            if (!empty($curr['commentBefore']) && $currRaw === '%') {
                return true;
            }
        }

        if ($prevType === self::T_DELIM) {
            if ($prevRaw === '@' && $currStartsIdentLike) {
                return true;
            }
            if ($prevRaw === '-' && ($currStartsIdentLike || $currFirst === '>')) {
                return true;
            }
            if (!empty($curr['commentBefore'])) {
                if ($prevRaw === '#' && $currStartsIdentLike) {
                    return true;
                }
                if ($prevRaw === '.' && $currFirst >= '0' && $currFirst <= '9') {
                    return true;
                }
                if ($prevRaw === '+' && (($currFirst >= '0' && $currFirst <= '9') || $currFirst === '.')) {
                    return true;
                }
                if (
                    ($prevRaw === '~' || $prevRaw === '|' || $prevRaw === '^' || $prevRaw === '$' || $prevRaw === '*')
                    && $currFirst === '='
                ) {
                    return true;
                }
                if ($prevRaw === '|' && $currFirst === '|') {
                    return true;
                }
                if ($prevRaw === '<' && ($currFirst === '!' || $currFirst === '/')) {
                    return true;
                }
                if ($prevRaw === '!' && $currFirst === '-') {
                    return true;
                }
            }
        }

        if (!empty($curr['commentBefore']) && $prevType === self::T_COLON && $currType === self::T_COLON) {
            return true;
        }

        return false;
    }

    /**
     * Return the minimal whitespace separator (`''`, `' '`, or `'  '`) required between
     * `$prev` and `$curr` so serialising them cannot fuse tokens, create `/*` or `*\/`,
     * or let an unterminated trailing CSS hex escape (`\75`) swallow a following space.
     *
     * @param array{type: string, raw: string, value: string, commentBefore?: bool} $prev
     * @param array{type: string, raw: string, value: string, commentBefore?: bool} $curr
     */
    public static function separatorBetween(array $prev, array $curr): string
    {
        $prevRaw = $prev['raw'];
        $endsWithHexEscape = $prevRaw !== ''
            && str_contains($prevRaw, '\\')
            && preg_match('/(?<!\\\\)(?:\\\\\\\\)*\\\\[0-9a-fA-F]{1,6}$/', $prevRaw) === 1;

        if ($curr['type'] === self::T_WS) {
            return ($endsWithHexEscape && !empty($curr['commentBefore'])) ? ' ' : '';
        }

        if (!self::tokensNeedSeparator($prev, $curr)) {
            return '';
        }

        return $endsWithHexEscape ? '  ' : ' ';
    }

    /**
     * Serialise a token slice back to CSS text without allowing stripped comments
     * or adjacent tokens to fuse into comment delimiters or new tokens.
     *
     * @param list<array{type: string, raw: string, value: string, commentBefore?: bool}> $tokens
     */
    public static function serializeTokens(array $tokens, int $start = 0, ?int $endExclusive = null): string
    {
        $end = $endExclusive ?? count($tokens);
        $out = '';
        $prev = null;
        $prevType = '';
        for ($i = $start; $i < $end; $i++) {
            $tok = $tokens[$i];
            $type = $tok['type'];
            if (
                $prev !== null
                && $prevType !== self::T_WS
                && (
                    !empty($tok['commentBefore'])
                    || $prevType === self::T_IDENT
                    || $prevType === self::T_AT
                    || $prevType === self::T_DELIM
                )
            ) {
                $sep = self::separatorBetween($prev, $tok);
                if ($sep !== '') {
                    $out .= $sep;
                }
            }
            $out .= $tok['raw'];
            $prev = $tok;
            $prevType = $type;
        }
        return $out;
    }

    /**
     * Return true if `$css` contains a literal `/*` or `*\/` outside of properly closed
     * quoted CSS strings, or contains an unclosed quoted string (fail closed).
     */
    public static function containsCommentDelimiterOutsideStrings(string $css): bool
    {
        if (
            !str_contains($css, '/*')
            && !str_contains($css, '*/')
            && !str_contains($css, '"')
            && !str_contains($css, "'")
        ) {
            return false;
        }

        $len = strlen($css);
        $i = 0;
        while ($i < $len) {
            $i += strcspn($css, "\"'/*", $i);
            if ($i >= $len) {
                break;
            }
            $ch = $css[$i];
            if ($ch === '"' || $ch === "'") {
                $quote = $ch;
                $i++;
                $closed = false;
                $mask = $quote . "\\\n\r\f";
                while ($i < $len) {
                    $i += strcspn($css, $mask, $i);
                    if ($i >= $len) {
                        break;
                    }
                    $c = $css[$i];
                    if ($c === '\\') {
                        if ($i + 2 < $len && $css[$i + 1] === "\r" && $css[$i + 2] === "\n") {
                            $i += 3;
                        } else {
                            $i += 2;
                        }
                        continue;
                    }
                    if ($c === "\n" || $c === "\r" || $c === "\f") {
                        return true;
                    }
                    if ($c === $quote) {
                        $closed = true;
                        $i++;
                        break;
                    }
                    $i++;
                }
                if (!$closed) {
                    return true;
                }
                continue;
            }
            if ($i + 1 < $len && (($ch === '/' && $css[$i + 1] === '*') || ($ch === '*' && $css[$i + 1] === '/'))) {
                return true;
            }
            $i++;
        }
        return false;
    }

    /**
     * Check whether a `T_IDENT` token satisfies CSS Syntax Level 3 `<ident-token>` start rules
     * (rejecting numbers like `123` or `-1` that the streaming lexer folds into `T_IDENT`).
     *
     * @param array{type: string, raw: string, value: string, commentBefore?: bool} $token
     */
    public static function isValidCssIdentToken(array $token): bool
    {
        if ($token['type'] !== self::T_IDENT) {
            return false;
        }
        $raw = $token['raw'];
        $len = strlen($raw);
        if ($len === 0) {
            return false;
        }
        $c0 = $raw[0];
        if ($c0 >= '0' && $c0 <= '9') {
            return false;
        }
        if ($c0 === '-') {
            if ($len === 1) {
                return false;
            }
            $c1 = $raw[1];
            if ($c1 >= '0' && $c1 <= '9') {
                return false;
            }
        }
        return true;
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
     * @param array{type: string, raw: string, value: string} $token
     * @return array{type: string, raw: string, value: string, commentBefore?: bool}
     */
    private static function withCommentFlag(array $token, bool $hadComment): array
    {
        if ($hadComment) {
            $token['commentBefore'] = true;
        }
        return $token;
    }

    /**
     * @return array{type: string, raw: string, value: string, commentBefore?: bool}|null
     */
    private function readNext(): ?array
    {
        $css = $this->input;
        $len = $this->len;
        $hadComment = false;

        while ($this->pos < $len) {
            $pos = $this->pos;
            $ch = $css[$pos];

            if ($ch === ' ') {
                $nextPos = $pos + 1;
                if ($nextPos >= $len || ($css[$nextPos] !== ' ' && $css[$nextPos] !== "\t" && $css[$nextPos] !== "\n" && $css[$nextPos] !== "\r" && $css[$nextPos] !== "\f")) {
                    $this->pos = $nextPos;
                    return $hadComment ? self::withCommentFlag(self::SINGLE_SPACE_TOKEN, true) : self::SINGLE_SPACE_TOKEN;
                }
                $span = strspn($css, " \t\n\r\f", $pos);
                $this->pos = $pos + $span;
                $tok = ['type' => self::T_WS, 'raw' => substr($css, $pos, $span), 'value' => ' '];
                return $hadComment ? self::withCommentFlag($tok, true) : $tok;
            }

            if (isset(self::PUNCT_TOKENS[$ch])) {
                $this->pos = $pos + 1;
                return $hadComment ? self::withCommentFlag(self::PUNCT_TOKENS[$ch], true) : self::PUNCT_TOKENS[$ch];
            }

            if (
                ($ch >= 'a' && $ch <= 'z')
                || ($ch >= '0' && $ch <= '9')
                || ($ch >= 'A' && $ch <= 'Z')
                || $ch === '_'
            ) {
                $span = strspn($css, self::ASCII_IDENT_CHARS, $pos);
                $nextIdx = $pos + $span;
                if ($nextIdx >= $len || ($css[$nextIdx] !== '\\' && ord($css[$nextIdx]) < 0x80)) {
                    $this->pos = $nextIdx;
                    $ident = substr($css, $pos, $span);
                    if ($nextIdx < $len && $css[$nextIdx] === '(') {
                        $this->pos = $nextIdx + 1;
                        $lower = strtolower($ident);
                        if ($lower === 'url') {
                            // CSS Syntax Level 3 §4.3.4: only whitespace (never comments) is skipped before checking for quotes.
                            $urlStart = $this->skipWs($this->pos);
                            if ($urlStart >= $len || ($css[$urlStart] !== '"' && $css[$urlStart] !== "'")) {
                                $tok = $this->readUnquotedUrl($ident . '(', $urlStart);
                                return $hadComment ? self::withCommentFlag($tok, true) : $tok;
                            }
                        }
                        $tok = ['type' => self::T_FUNCTION, 'raw' => $ident . '(', 'value' => $lower];
                        return $hadComment ? self::withCommentFlag($tok, true) : $tok;
                    }
                    $tok = ['type' => self::T_IDENT, 'raw' => $ident, 'value' => $ident];
                    return $hadComment ? self::withCommentFlag($tok, true) : $tok;
                }

                $ident = $this->readIdentRaw();
                $decoded = str_contains($ident, '\\') ? self::decodeEscapes($ident) : $ident;

                if ($this->pos < $len && $css[$this->pos] === '(') {
                    $this->pos++;
                    $lower = strtolower($decoded);
                    if ($lower === 'url') {
                        // CSS Syntax Level 3 §4.3.4: only whitespace (never comments) is skipped before checking for quotes.
                        $nextPos = $this->skipWs($this->pos);
                        if ($nextPos >= $len || ($css[$nextPos] !== '"' && $css[$nextPos] !== "'")) {
                            $tok = $this->readUnquotedUrl($ident . '(', $nextPos);
                            return $hadComment ? self::withCommentFlag($tok, true) : $tok;
                        }
                    }
                    $tok = ['type' => self::T_FUNCTION, 'raw' => $ident . '(', 'value' => $lower];
                    return $hadComment ? self::withCommentFlag($tok, true) : $tok;
                }

                $tok = ['type' => self::T_IDENT, 'raw' => $ident, 'value' => $decoded];
                return $hadComment ? self::withCommentFlag($tok, true) : $tok;
            }

            if ($ch === "\t" || $ch === "\n" || $ch === "\r" || $ch === "\f") {
                $span = strspn($css, " \t\n\r\f", $pos);
                $this->pos = $pos + $span;
                $tok = ['type' => self::T_WS, 'raw' => substr($css, $pos, $span), 'value' => ' '];
                return $hadComment ? self::withCommentFlag($tok, true) : $tok;
            }

            if ($ch === '/' && $pos + 1 < $len && $css[$pos + 1] === '*') {
                $close = strpos($css, '*/', $pos + 2);
                $this->pos = $close === false ? $len : $close + 2;
                $hadComment = true;
                continue;
            }

            if ($ch === '"' || $ch === "'") {
                $tok = $this->readString($ch);
                return $hadComment ? self::withCommentFlag($tok, true) : $tok;
            }

            if ($ch === '<' && substr($css, $pos, 4) === '<!--') {
                $this->pos = $pos + 4;
                $tok = ['type' => self::T_CDO, 'raw' => '<!--', 'value' => '<!--'];
                return $hadComment ? self::withCommentFlag($tok, true) : $tok;
            }
            if ($ch === '-' && substr($css, $pos, 3) === '-->') {
                $this->pos = $pos + 3;
                $tok = ['type' => self::T_CDC, 'raw' => '-->', 'value' => '-->'];
                return $hadComment ? self::withCommentFlag($tok, true) : $tok;
            }

            if ($ch === '@') {
                $this->pos = $pos + 1;
                if ($this->pos < $len && $this->isIdentStart($this->pos)) {
                    $ident = $this->readIdentRaw();
                    $tok = ['type' => self::T_AT, 'raw' => '@' . $ident, 'value' => strtolower(str_contains($ident, '\\') ? self::decodeEscapes($ident) : $ident)];
                    return $hadComment ? self::withCommentFlag($tok, true) : $tok;
                }
                $tok = ['type' => self::T_DELIM, 'raw' => '@', 'value' => '@'];
                return $hadComment ? self::withCommentFlag($tok, true) : $tok;
            }

            if ($this->isIdentStart($pos)) {
                $ident = $this->readIdentRaw();
                $decoded = str_contains($ident, '\\') ? self::decodeEscapes($ident) : $ident;

                if ($this->pos < $len && $css[$this->pos] === '(') {
                    $this->pos++;
                    $lower = strtolower($decoded);
                    if ($lower === 'url') {
                        // CSS Syntax Level 3 §4.3.4: only whitespace (never comments) is skipped before checking for quotes.
                        $nextPos = $this->skipWs($this->pos);
                        if ($nextPos >= $len || ($css[$nextPos] !== '"' && $css[$nextPos] !== "'")) {
                            $tok = $this->readUnquotedUrl($ident . '(', $nextPos);
                            return $hadComment ? self::withCommentFlag($tok, true) : $tok;
                        }
                    }
                    $tok = ['type' => self::T_FUNCTION, 'raw' => $ident . '(', 'value' => $lower];
                    return $hadComment ? self::withCommentFlag($tok, true) : $tok;
                }

                $tok = ['type' => self::T_IDENT, 'raw' => $ident, 'value' => $decoded];
                return $hadComment ? self::withCommentFlag($tok, true) : $tok;
            }

            $this->pos = $pos + 1;
            $tok = ['type' => self::T_DELIM, 'raw' => $ch, 'value' => $ch];
            return $hadComment ? self::withCommentFlag($tok, true) : $tok;
        }

        return null;
    }

    private function skipWs(int $pos): int
    {
        return $pos + strspn($this->input, " \t\n\r\f", $pos);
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
        return ['type' => self::T_BAD_STRING, 'raw' => substr($css, $start), 'value' => self::decodeEscapes(substr($css, $start + 1))];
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
        $mask = ")\"'(\\\n\r\f \t\x00\x01\x02\x03\x04\x05\x06\x07\x08\x0B\x0E\x0F\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1A\x1B\x1C\x1D\x1E\x1F\x7F";

        while ($pos < $len) {
            $pos += strcspn($css, $mask, $pos);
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
                if ($pos + 1 >= $len || str_contains("\n\r\f", $css[$pos + 1])) {
                    return $this->consumeBadUrl($rawStart, $pos);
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
