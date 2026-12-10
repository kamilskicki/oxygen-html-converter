#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_BREAKPOINTS = [1119, 1023, 767, 479];
const MAX_EXAMPLES_PER_RULE = 10;

const RULES = [
  { id: 1, key: 'inline-style', severity: 'error', title: 'Inline style attribute' },
  { id: 2, key: 'unsafe-script', severity: 'error', title: 'Script tag, on* handler, or unsafe URL scheme' },
  { id: 3, key: 'external-stylesheet', severity: 'error', title: 'External stylesheet link or @import' },
  { id: 4, key: 'invalid-media', severity: 'error', title: 'Non-dialect or nested @media query' },
  { id: 5, key: 'forbidden-at-rule', severity: 'error', title: 'Forbidden @supports/@font-face/@layer/@container/@property' },
  { id: 6, key: 'duplicate-selector', severity: 'error', title: 'Duplicate selector in same media context' },
  { id: 7, key: 'comma-selector', severity: 'warning', title: 'Comma-separated selector list' },
  { id: 8, key: 'non-class-selector', severity: 'error', title: 'Selector does not start with a class' },
  { id: 9, key: 'uncompiled-tailwind-class', severity: 'warning', title: 'Uncompiled Tailwind variant/arbitrary class token' },
];

const FORBIDDEN_AT_RULES = new Set(['supports', 'font-face', 'layer', 'container', 'property']);
const NESTED_RULE_AT_RULES = new Set(['media', 'supports', 'layer', 'container', 'document', 'scope', 'starting-style']);
const KEYFRAME_AT_RULES = new Set(['keyframes', '-webkit-keyframes', '-moz-keyframes', '-o-keyframes']);
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title', 'xmp']);

function printUsage() {
  console.log(
    [
      'Usage:',
      '  node tests/visual/dialect-lint.cjs <compiled.html> [...more] [options]',
      '',
      'Options:',
      '  --breakpoints <list>   Allowed max-width breakpoints in px (default: 1119,1023,767,479)',
      '  --json                 Output machine-readable JSON',
      '  -h, --help             Show help',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const opts = {
    files: [],
    breakpoints: DEFAULT_BREAKPOINTS.slice(),
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--json') {
      opts.json = true;
      continue;
    }
    if (arg === '--breakpoints' || arg.startsWith('--breakpoints=')) {
      let val;
      if (arg.startsWith('--breakpoints=')) {
        val = arg.slice('--breakpoints='.length);
      } else {
        if (i + 1 >= argv.length) {
          throw new Error('Missing value for --breakpoints');
        }
        val = argv[++i];
      }
      const parsed = val
        .split(',')
        .map((s) => Number.parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0);
      if (parsed.length === 0) {
        throw new Error(`Invalid --breakpoints value: ${val}`);
      }
      opts.breakpoints = parsed;
      continue;
    }
    if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    }
    opts.files.push(path.resolve(arg));
  }

  return opts;
}

function truncate(str, maxLen = 100) {
  const clean = String(str).replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen - 3) + '...' : clean;
}

const NAMED_HTML_ENTITIES = {
  colon: ':',
  tab: '\t',
  newline: '\n',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  amp: '&',
};

const ALLOWED_RASTER_DATA_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
]);

function decodeHtmlEntities(str) {
  // Single-pass entity decoder so numeric/named replacements (including &amp;) never double-unescape.
  return String(str).replace(
    /&(?:#x([0-9a-f]+);?|#(\d+);?|(colon|tab|newline|quot|apos|lt|gt|amp);)/gi,
    (match, hex, dec, named) => {
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      }
      if (dec !== undefined) {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      }
      const key = named.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, key) ? NAMED_HTML_ENTITIES[key] : match;
    }
  );
}

function isAllowedDataUrl(compactLower, allowSvgImage) {
  const commaIdx = compactLower.indexOf(',');
  if (commaIdx === -1) return false;
  const meta = compactLower.slice(5, commaIdx);
  const semiIdx = meta.indexOf(';');
  const mime = semiIdx === -1 ? meta : meta.slice(0, semiIdx);
  if (ALLOWED_RASTER_DATA_MIMES.has(mime)) {
    return true;
  }
  if (allowSvgImage && mime === 'image/svg+xml') {
    return true;
  }
  return (
    /^(?:font\/|application\/font-)[a-z0-9._-]+$/.test(mime) &&
    !mime.includes('svg') &&
    !mime.includes('xml') &&
    !mime.includes('html')
  );
}

function isUnsafeUrl(rawVal, opts) {
  if (!rawVal) return false;
  const decoded = decodeHtmlEntities(rawVal);
  // Strip ASCII control characters and whitespace (browsers ignore them inside URL schemes).
  const compact = decoded.replace(/[\x00-\x20]+/g, '').toLowerCase();
  const allowSvgImage = Boolean(opts && opts.allowSvgImage);
  return (
    compact.startsWith('javascript:') ||
    compact.startsWith('vbscript:') ||
    (compact.startsWith('data:') && !isAllowedDataUrl(compact, allowSvgImage))
  );
}

/**
 * Tolerant HTML scanner that extracts open tags (with attributes) and raw <style> blocks
 * while skipping HTML comments and raw text inside <script>/<textarea>/<title>.
 */
function parseHtml(html) {
  const tags = [];
  const styles = [];
  const len = html.length;
  let i = 0;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    i = lt;

    // HTML comment <!-- ... -->
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (html.startsWith('<![CDATA[', i)) {
      const end = html.indexOf(']]>', i + 9);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // Declaration <!DOCTYPE ...> or processing instruction <?...?>
    if (html[i + 1] === '!' || html[i + 1] === '?') {
      const end = html.indexOf('>', i + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Closing tag </...>
    if (html[i + 1] === '/') {
      const end = html.indexOf('>', i + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Tag name must start with an ASCII letter
    const nameStart = i + 1;
    if (nameStart >= len || !/[a-zA-Z]/.test(html[nameStart])) {
      i++;
      continue;
    }

    let j = nameStart;
    while (j < len && /[a-zA-Z0-9:-]/.test(html[j])) j++;
    const tagName = html.slice(nameStart, j).toLowerCase();

    // Parse attributes up to '>'
    const attrs = [];
    while (j < len) {
      while (j < len && /[\s/]/.test(html[j])) j++;
      if (j >= len || html[j] === '>') {
        if (j < len && html[j] === '>') j++;
        break;
      }

      const attrNameStart = j;
      while (j < len && !/[\s=/>"'<]/.test(html[j])) j++;
      if (j === attrNameStart) {
        j++;
        continue;
      }
      const attrName = html.slice(attrNameStart, j).toLowerCase();
      while (j < len && /\s/.test(html[j])) j++;

      let attrVal = '';
      let hasValue = false;
      if (j < len && html[j] === '=') {
        hasValue = true;
        j++;
        while (j < len && /\s/.test(html[j])) j++;
        if (j < len && (html[j] === '"' || html[j] === "'")) {
          const quote = html[j++];
          const valStart = j;
          const valEnd = html.indexOf(quote, j);
          if (valEnd === -1) {
            attrVal = html.slice(valStart);
            j = len;
          } else {
            attrVal = html.slice(valStart, valEnd);
            j = valEnd + 1;
          }
        } else {
          const valStart = j;
          while (j < len && !/[\s>]/.test(html[j])) j++;
          attrVal = html.slice(valStart, j);
        }
      }

      attrs.push({ name: attrName, value: attrVal, hasValue });
    }

    tags.push({ name: tagName, attrs });

    // For raw text tags (<style>, <script>, <textarea>, <title>, <xmp>), skip until closing tag.
    if (RAW_TEXT_TAGS.has(tagName)) {
      const closeRe = new RegExp(`<\\/${tagName}\\s*>`, 'i');
      const rest = html.slice(j);
      const match = closeRe.exec(rest);
      const contentEnd = match ? j + match.index : len;
      const content = html.slice(j, contentEnd);

      if (tagName === 'style') {
        const isLeftover = attrs.some((a) => a.name === 'data-ohc-leftover');
        styles.push({
          content,
          bytes: Buffer.byteLength(content, 'utf8'),
          isLeftover,
        });
      }

      i = match ? contentEnd + match[0].length : len;
    } else {
      i = j;
    }
  }

  return { tags, styles };
}

/**
 * Strip CSS /* ... *\/ comments outside strings.
 */
function stripCssComments(css) {
  let out = '';
  let i = 0;
  const len = css.length;
  while (i < len) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        const c = css[i];
        out += c;
        i++;
        if (c === '\\' && i < len) {
          out += css[i++];
        } else if (c === quote) {
          break;
        }
      }
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) break;
      out += ' ';
      i = end + 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Normalize whitespace outside quoted strings for reliable comparison.
 */
function normalizeCssText(text) {
  const noComments = stripCssComments(text);
  let out = '';
  let i = 0;
  const len = noComments.length;
  let inSpace = false;

  while (i < len) {
    const ch = noComments[i];
    if (ch === '"' || ch === "'") {
      if (inSpace && out.length > 0) {
        out += ' ';
        inSpace = false;
      }
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        const c = noComments[i];
        out += c;
        i++;
        if (c === '\\' && i < len) {
          out += noComments[i++];
        } else if (c === quote) {
          break;
        }
      }
      continue;
    }
    if (/\s/.test(ch)) {
      inSpace = true;
      i++;
      continue;
    }
    if (inSpace && out.length > 0) {
      out += ' ';
      inSpace = false;
    }
    out += ch;
    i++;
  }
  return out.trim();
}

/**
 * Split a CSS selector list on top-level commas (ignoring commas inside (), [], or strings).
 */
function splitSelectorList(selectorText) {
  const clean = stripCssComments(selectorText);
  const parts = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = 0;
  const len = clean.length;

  while (i < len) {
    const ch = clean[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < len) {
        if (clean[i] === '\\') {
          i += 2;
          continue;
        }
        if (clean[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      const seg = clean.slice(start, i).trim();
      if (seg) parts.push(seg);
      start = i + 1;
    }
    i++;
  }

  const tail = clean.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * Find matching closing '}' given index of opening '{', respecting strings, comments, escapes.
 */
function findMatchingBrace(css, openIdx) {
  let depth = 0;
  let i = openIdx;
  const len = css.length;
  while (i < len) {
    const ch = css[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < len) {
        if (css[i] === '\\') {
          i += 2;
          continue;
        }
        if (css[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) return len - 1;
      i = end + 2;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return len;
}

/**
 * Parse a CSS rule list (stylesheet or @media/@supports/@layer body) into AST nodes:
 *  - { type: 'at-rule', name, prelude, body: string|null }
 *  - { type: 'style-rule', selector, body }
 */
function parseCssRules(css) {
  const rules = [];
  const len = css.length;
  let i = 0;

  function skipWsAndComments() {
    while (i < len) {
      if (/\s/.test(css[i])) {
        i++;
      } else if (css[i] === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        i = end === -1 ? len : end + 2;
      } else {
        break;
      }
    }
  }

  while (i < len) {
    skipWsAndComments();
    if (i >= len) break;

    // Skip stray semicolons
    if (css[i] === ';') {
      i++;
      continue;
    }

    if (css[i] === '@') {
      const atStart = i;
      i++; // skip '@'
      const nameStart = i;
      while (i < len && /[a-zA-Z0-9_-]/.test(css[i])) i++;
      const name = css.slice(nameStart, i).toLowerCase();

      const preludeStart = i;
      let parenDepth = 0;
      let foundOpenBrace = -1;
      let foundSemi = -1;

      while (i < len) {
        const ch = css[i];
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === '"' || ch === "'") {
          const quote = ch;
          i++;
          while (i < len) {
            if (css[i] === '\\') {
              i += 2;
              continue;
            }
            if (css[i] === quote) {
              i++;
              break;
            }
            i++;
          }
          continue;
        }
        if (ch === '/' && css[i + 1] === '*') {
          const end = css.indexOf('*/', i + 2);
          i = end === -1 ? len : end + 2;
          continue;
        }
        if (ch === '(') parenDepth++;
        else if (ch === ')' && parenDepth > 0) parenDepth--;
        else if (ch === '{' && parenDepth === 0) {
          foundOpenBrace = i;
          break;
        } else if (ch === ';' && parenDepth === 0) {
          foundSemi = i;
          break;
        }
        i++;
      }

      if (foundOpenBrace !== -1) {
        const prelude = css.slice(preludeStart, foundOpenBrace).trim();
        const closeBrace = findMatchingBrace(css, foundOpenBrace);
        const body = css.slice(foundOpenBrace + 1, closeBrace);
        rules.push({
          type: 'at-rule',
          name,
          prelude,
          body,
          rawHeader: css.slice(atStart, foundOpenBrace).trim(),
        });
        i = closeBrace + 1;
      } else if (foundSemi !== -1) {
        const prelude = css.slice(preludeStart, foundSemi).trim();
        rules.push({
          type: 'at-rule',
          name,
          prelude,
          body: null,
          rawHeader: css.slice(atStart, foundSemi + 1).trim(),
        });
        i = foundSemi + 1;
      } else {
        const prelude = css.slice(preludeStart).trim();
        rules.push({
          type: 'at-rule',
          name,
          prelude,
          body: null,
          rawHeader: css.slice(atStart).trim(),
        });
        i = len;
      }
      continue;
    }

    // Style rule: scan selector until top-level '{'
    const selStart = i;
    let parenDepth = 0;
    let bracketDepth = 0;
    let openBrace = -1;

    while (i < len) {
      const ch = css[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        i++;
        while (i < len) {
          if (css[i] === '\\') {
            i += 2;
            continue;
          }
          if (css[i] === quote) {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      if (ch === '/' && css[i + 1] === '*') {
        const end = css.indexOf('*/', i + 2);
        i = end === -1 ? len : end + 2;
        continue;
      }
      if (ch === '(') parenDepth++;
      else if (ch === ')' && parenDepth > 0) parenDepth--;
      else if (ch === '[') bracketDepth++;
      else if (ch === ']' && bracketDepth > 0) bracketDepth--;
      else if (ch === '{' && parenDepth === 0 && bracketDepth === 0) {
        openBrace = i;
        break;
      }
      i++;
    }

    if (openBrace === -1) break;
    const selector = css.slice(selStart, openBrace).trim();
    const closeBrace = findMatchingBrace(css, openBrace);
    const body = css.slice(openBrace + 1, closeBrace);
    if (selector) {
      rules.push({ type: 'style-rule', selector, body });
    }
    i = closeBrace + 1;
  }

  return rules;
}

/**
 * Parse a style rule body into declarations and any nested blocks (CSS nesting / nested @rules).
 */
function parseDeclarationBlock(body) {
  const declarations = [];
  const nestedNodes = [];
  const len = body.length;
  let i = 0;

  function skipWsAndComments() {
    while (i < len) {
      if (/\s/.test(body[i])) {
        i++;
      } else if (body[i] === '/' && body[i + 1] === '*') {
        const end = body.indexOf('*/', i + 2);
        i = end === -1 ? len : end + 2;
      } else {
        break;
      }
    }
  }

  while (i < len) {
    skipWsAndComments();
    if (i >= len) break;
    if (body[i] === ';') {
      i++;
      continue;
    }

    const stmtStart = i;
    let parenDepth = 0;
    let bracketDepth = 0;
    let openBrace = -1;
    let semi = -1;

    while (i < len) {
      const ch = body[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        i++;
        while (i < len) {
          if (body[i] === '\\') {
            i += 2;
            continue;
          }
          if (body[i] === quote) {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      if (ch === '/' && body[i + 1] === '*') {
        const end = body.indexOf('*/', i + 2);
        i = end === -1 ? len : end + 2;
        continue;
      }
      if (ch === '(') parenDepth++;
      else if (ch === ')' && parenDepth > 0) parenDepth--;
      else if (ch === '[') bracketDepth++;
      else if (ch === ']' && bracketDepth > 0) bracketDepth--;
      else if (ch === '{' && parenDepth === 0 && bracketDepth === 0) {
        openBrace = i;
        break;
      } else if (ch === ';' && parenDepth === 0 && bracketDepth === 0) {
        semi = i;
        break;
      }
      i++;
    }

    if (openBrace !== -1) {
      const header = body.slice(stmtStart, openBrace).trim();
      const closeBrace = findMatchingBrace(body, openBrace);
      const inner = body.slice(openBrace + 1, closeBrace);
      if (header.startsWith('@')) {
        const m = /^@([a-zA-Z0-9_-]+)([\s\S]*)$/.exec(header);
        if (m) {
          nestedNodes.push({
            type: 'at-rule',
            name: m[1].toLowerCase(),
            prelude: m[2].trim(),
            body: inner,
            rawHeader: header,
          });
        }
      } else if (header) {
        nestedNodes.push({
          type: 'style-rule',
          selector: header,
          body: inner,
        });
      }
      i = closeBrace + 1;
    } else {
      const rawStmt = body.slice(stmtStart, semi === -1 ? len : semi).trim();
      i = semi === -1 ? len : semi + 1;
      if (!rawStmt) continue;
      if (rawStmt.startsWith('@')) {
        const m = /^@([a-zA-Z0-9_-]+)([\s\S]*)$/.exec(rawStmt);
        if (m) {
          nestedNodes.push({
            type: 'at-rule',
            name: m[1].toLowerCase(),
            prelude: m[2].trim(),
            body: null,
            rawHeader: rawStmt,
          });
        }
        continue;
      }
      const colonIdx = rawStmt.indexOf(':');
      if (colonIdx !== -1) {
        const prop = stripCssComments(rawStmt.slice(0, colonIdx)).trim();
        const value = stripCssComments(rawStmt.slice(colonIdx + 1)).trim();
        if (prop) {
          declarations.push({ prop, value });
        }
      }
    }
  }

  return { declarations, nestedNodes };
}

function makeRuleStore() {
  const byRule = {};
  for (const r of RULES) {
    byRule[r.id] = {
      rule: r.id,
      key: r.key,
      severity: r.severity,
      title: r.title,
      count: 0,
      examples: [],
    };
  }
  return byRule;
}

function recordViolation(byRule, ruleId, example) {
  const entry = byRule[ruleId];
  entry.count++;
  if (entry.examples.length < MAX_EXAMPLES_PER_RULE) {
    entry.examples.push(truncate(example, 140));
  }
}

function parseMediaBreakpoint(prelude, allowedBreakpoints) {
  const normalized = normalizeCssText(prelude);
  const m = /^(?:(?:only\s+)?screen\s+and\s+)?\(\s*max-width\s*:\s*(\d+)px\s*\)$/i.exec(normalized);
  if (!m) return { valid: false, normalized, breakpoint: null };
  const bp = Number.parseInt(m[1], 10);
  if (!allowedBreakpoints.has(bp)) {
    return { valid: false, normalized, breakpoint: bp };
  }
  return { valid: true, normalized, breakpoint: bp };
}

function lintHtml(html, filePath, breakpoints = DEFAULT_BREAKPOINTS) {
  const allowedBreakpoints = new Set(breakpoints);
  const byRule = makeRuleStore();
  const { tags, styles } = parseHtml(html);

  // HTML-level rules: 1 (inline style), 2 (script / on* / javascript:), 3 (<link rel="stylesheet">), 9 (uncompiled Tailwind)
  for (const tag of tags) {
    if (tag.name === 'script') {
      const srcAttr = tag.attrs.find((a) => a.name === 'src');
      recordViolation(byRule, 2, srcAttr ? `<script src="${srcAttr.value}">` : '<script>');
    }

    if (tag.name === 'link') {
      const relAttr = tag.attrs.find((a) => a.name === 'rel');
      if (relAttr) {
        const relTokens = relAttr.value.toLowerCase().split(/\s+/).filter(Boolean);
        if (relTokens.includes('stylesheet')) {
          const hrefAttr = tag.attrs.find((a) => a.name === 'href');
          recordViolation(
            byRule,
            3,
            `<link rel="${relAttr.value}"${hrefAttr ? ` href="${hrefAttr.value}"` : ''}>`
          );
        }
      }
    }

    for (const attr of tag.attrs) {
      // Rule 1: style attribute
      if (attr.name === 'style') {
        recordViolation(byRule, 1, `<${tag.name} style="${attr.value}">`);
      }

      // Rule 2: on* event handlers
      if (/^on[a-z]/i.test(attr.name)) {
        recordViolation(byRule, 2, `<${tag.name} ${attr.name}="${attr.value}">`);
      }

      // Rule 2: unsafe URL scheme (javascript:, vbscript:, disallowed data:) in URL attributes
      if (
        (attr.name === 'href' ||
          attr.name === 'src' ||
          attr.name === 'action' ||
          attr.name === 'formaction' ||
          attr.name === 'poster' ||
          attr.name === 'data' ||
          attr.name === 'xlink:href') &&
        isUnsafeUrl(attr.value, { allowSvgImage: tag.name === 'img' && attr.name === 'src' })
      ) {
        recordViolation(byRule, 2, `<${tag.name} ${attr.name}="${attr.value}">`);
      }

      // Rule 9: class attribute containing uncompiled Tailwind variant (:) or arbitrary ([) tokens
      if (attr.name === 'class' && attr.value) {
        const tokens = attr.value.split(/\s+/).filter(Boolean);
        for (const tok of tokens) {
          if (tok.includes(':') || tok.includes('[')) {
            recordViolation(byRule, 9, `<${tag.name}> class token "${tok}"`);
          }
        }
      }
    }
  }

  // CSS-level rules
  let dialectCssBytes = 0;
  let leftoverCssBytes = 0;
  const seenSelectorsByContext = new Map();

  function getContextSet(mediaContext) {
    let set = seenSelectorsByContext.get(mediaContext);
    if (!set) {
      set = new Set();
      seenSelectorsByContext.set(mediaContext, set);
    }
    return set;
  }

  function inspectCssNodes(nodes, { isLeftover, mediaContext, mediaDepth }) {
    for (const node of nodes) {
      if (node.type === 'at-rule') {
        const name = node.name;

        // Rule 3: @import (NOT exempt even inside data-ohc-leftover; exemption is rules 4-8)
        if (name === 'import') {
          recordViolation(byRule, 3, `@import ${node.prelude}`);
          continue;
        }

        if (isLeftover) {
          // Rules 4-8 are exempt inside <style data-ohc-leftover>, but still descend for Rule 3 (@import).
          if (node.body !== null && NESTED_RULE_AT_RULES.has(name)) {
            inspectCssNodes(parseCssRules(node.body), {
              isLeftover: true,
              mediaContext,
              mediaDepth: name === 'media' ? mediaDepth + 1 : mediaDepth,
            });
          }
          continue;
        }

        // Rule 4: @media validation & nested @media
        if (name === 'media') {
          const check = parseMediaBreakpoint(node.prelude, allowedBreakpoints);
          if (mediaDepth > 0) {
            recordViolation(byRule, 4, `nested @media ${check.normalized}`);
          } else if (!check.valid) {
            recordViolation(byRule, 4, `@media ${check.normalized}`);
          }

          if (node.body !== null) {
            const nextContext =
              mediaDepth === 0 && check.valid
                ? `max-width:${check.breakpoint}px`
                : `invalid-media:${mediaContext}>${check.normalized}`;
            inspectCssNodes(parseCssRules(node.body), {
              isLeftover: false,
              mediaContext: nextContext,
              mediaDepth: mediaDepth + 1,
            });
          }
          continue;
        }

        // Rule 5: forbidden at-rules (@supports, @font-face, @layer, @container, @property)
        if (FORBIDDEN_AT_RULES.has(name)) {
          recordViolation(byRule, 5, `@${name}${node.prelude ? ' ' + node.prelude : ''}`);
          if (node.body !== null && NESTED_RULE_AT_RULES.has(name)) {
            inspectCssNodes(parseCssRules(node.body), {
              isLeftover: false,
              mediaContext,
              mediaDepth,
            });
          }
          continue;
        }

        // @keyframes blocks contain keyframe stop labels, not style selectors.
        if (KEYFRAME_AT_RULES.has(name)) {
          continue;
        }

        if (node.body !== null && NESTED_RULE_AT_RULES.has(name)) {
          inspectCssNodes(parseCssRules(node.body), {
            isLeftover: false,
            mediaContext,
            mediaDepth,
          });
        }
        continue;
      }

      // Style rule
      if (node.type === 'style-rule') {
        const { declarations, nestedNodes } = parseDeclarationBlock(node.body);

        if (!isLeftover) {
          const selectorList = splitSelectorList(node.selector);

          // Rule 7: comma-separated selector list (WARNING)
          if (selectorList.length > 1) {
            recordViolation(byRule, 7, `[${mediaContext}] ${normalizeCssText(node.selector)}`);
          }

          const ctxSet = getContextSet(mediaContext);

          for (const rawSel of selectorList) {
            const normSel = normalizeCssText(rawSel);
            if (!normSel) continue;

            // Rule 6: duplicate selector within the same media context
            if (ctxSet.has(normSel)) {
              recordViolation(byRule, 6, `[${mediaContext}] ${normSel}`);
            } else {
              ctxSet.add(normSel);
            }

            // Rule 8: selector must start with a class (.), except :root with ONLY custom properties
            if (normSel.toLowerCase() === ':root') {
              const badProps = declarations.filter((d) => !d.prop.startsWith('--'));
              if (badProps.length > 0) {
                recordViolation(
                  byRule,
                  8,
                  `:root contains non-custom property "${badProps[0].prop}"`
                );
              } else if (nestedNodes.length > 0) {
                recordViolation(byRule, 8, ':root contains nested rules');
              }
            } else if (!normSel.startsWith('.')) {
              recordViolation(byRule, 8, `[${mediaContext}] ${normSel}`);
            }
          }
        }

        // Inspect any nested rules or at-rules inside the style rule body
        if (nestedNodes.length > 0) {
          inspectCssNodes(nestedNodes, { isLeftover, mediaContext, mediaDepth });
        }
      }
    }
  }

  for (const styleBlock of styles) {
    if (styleBlock.isLeftover) {
      leftoverCssBytes += styleBlock.bytes;
    } else {
      dialectCssBytes += styleBlock.bytes;
    }

    const ast = parseCssRules(styleBlock.content);
    inspectCssNodes(ast, {
      isLeftover: styleBlock.isLeftover,
      mediaContext: 'base',
      mediaDepth: 0,
    });
  }

  let errorCount = 0;
  let warningCount = 0;
  for (const r of RULES) {
    const entry = byRule[r.id];
    if (r.severity === 'error') errorCount += entry.count;
    else warningCount += entry.count;
  }

  return {
    file: filePath,
    passed: errorCount === 0,
    errors: errorCount,
    warnings: warningCount,
    dialectCssBytes,
    leftoverCssBytes,
    rules: RULES.map((r) => byRule[r.id]),
  };
}

function lintFiles(filePaths, breakpoints = DEFAULT_BREAKPOINTS) {
  const files = [];
  const totalByRule = makeRuleStore();
  let totalErrors = 0;
  let totalWarnings = 0;
  let totalDialectCssBytes = 0;
  let totalLeftoverCssBytes = 0;

  for (const filePath of filePaths) {
    const html = fs.readFileSync(filePath, 'utf8');
    const report = lintHtml(html, filePath, breakpoints);
    files.push(report);
    totalErrors += report.errors;
    totalWarnings += report.warnings;
    totalDialectCssBytes += report.dialectCssBytes;
    totalLeftoverCssBytes += report.leftoverCssBytes;
    for (const r of report.rules) {
      totalByRule[r.rule].count += r.count;
    }
  }

  return {
    breakpoints,
    passed: totalErrors === 0,
    totals: {
      files: files.length,
      errors: totalErrors,
      warnings: totalWarnings,
      dialectCssBytes: totalDialectCssBytes,
      leftoverCssBytes: totalLeftoverCssBytes,
      byRule: RULES.map((r) => ({
        rule: r.id,
        key: r.key,
        severity: r.severity,
        count: totalByRule[r.id].count,
      })),
    },
    files,
  };
}

function printHumanReport(result) {
  for (const f of result.files) {
    const status = f.passed ? 'PASS' : 'FAIL';
    console.log(
      `${status}  ${f.file}  (errors: ${f.errors}, warnings: ${f.warnings}, dialect CSS: ${f.dialectCssBytes} B, leftover CSS: ${f.leftoverCssBytes} B)`
    );
    for (const r of f.rules) {
      if (r.count === 0) continue;
      const tag = r.severity === 'error' ? 'ERROR' : 'WARN ';
      console.log(`  [${tag}] Rule ${r.rule} (${r.key}): ${r.count}`);
      for (const ex of r.examples) {
        console.log(`          - ${ex}`);
      }
      if (r.count > r.examples.length) {
        console.log(`          ... and ${r.count - r.examples.length} more`);
      }
    }
  }

  const t = result.totals;
  console.log('');
  console.log(
    `Totals: ${t.files} file(s), ${t.errors} error(s), ${t.warnings} warning(s), ` +
      `dialect CSS: ${t.dialectCssBytes} B, leftover CSS: ${t.leftoverCssBytes} B -> ${result.passed ? 'PASS' : 'FAIL'}`
  );
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    printUsage();
    process.exit(2);
  }

  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  if (opts.files.length === 0) {
    console.error('Error: at least one HTML file is required.');
    printUsage();
    process.exit(2);
  }

  try {
    const result = lintFiles(opts.files, opts.breakpoints);
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printHumanReport(result);
    }
    process.exit(result.passed ? 0 : 1);
  } catch (err) {
    console.error(`Error: ${err.stack || err.message}`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  RULES,
  DEFAULT_BREAKPOINTS,
  parseArgs,
  lintHtml,
  lintFiles,
  splitSelectorList,
};
