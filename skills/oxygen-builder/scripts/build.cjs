#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig, runAbility: defaultRunAbility } = require('./oxy.cjs');
const {
  SKILL_MARKER_PREFIX_ATTR,
  validateStrictPrefix,
  extractSkillMarkerFromTree,
  extractClassTokensFromSelectorName,
  isKeyframeSelector,
  selectorMatchesPrefix,
  variableMatchesPrefix,
  normalizeCssSelector,
  detectPrefixCollisions,
  escapeCssForStyleTag,
  stripCssImports,
  assertSafeFragment,
} = require('./shared.cjs');

function usage() {
  return [
    'Usage:',
    '  node build.cjs <convert-out-dir | fragment.html> --title "<Page Title>" [options]',
    '  node build.cjs <convert-out-dir | fragment.html> --post-id <id> [options]',
    '',
    'Options:',
    '  --title <title>                 WordPress page title (required when creating a new page)',
    '  --post-id <id>                  Rebuild an existing skill-created post (imports new content first, then deletes old root)',
    '  --status <status>               Final post status: publish|draft|private|pending (default: publish)',
    '  --post-type <type>              WordPress post type: page|post (default: page)',
    '  --collection <name>             Oxygen CSS selector collection name (default: from report.json or prefix)',
    '  --variables-collection <name>   Oxygen CSS variables collection name (default: --collection)',
    '  --prefix <prefix>               Class prefix ending with "-" (auto-read from report.json if present)',
    '  --patch <file.css>              Append CSS file into fragment <style> at build time (repeatable)',
    '  --no-prune-stale                Do not delete unused selectors from this page on --post-id rebuild',
    '  --force                         Allow --post-id rebuild even if the post has no skill marker or a different prefix',
    '  --force-prefix                  Allow strict prefix-based stale pruning when no page collection/manifest exists',
    '  --out <path>                    Write build result + selector/variable manifest JSON to file',
    '  --env-file <path>               Oxygen env file (OXY_URL, OXY_USER, OXY_APP_PASSWORD)',
    '  --insecure                      Allow self-signed TLS certificates (or OXY_INSECURE=1)',
    '  --call-log <path>               Append JSONL call log entries (or OXY_CALL_LOG)',
    '  -h, --help                      Show this help message',
  ].join('\n');
}

function parseArgs(argv) {
  const opts = {
    inputPath: null,
    title: null,
    postId: null,
    status: 'publish',
    postType: 'page',
    collection: null,
    variablesCollection: null,
    prefix: null,
    patchFiles: [],
    pruneStale: true,
    force: false,
    forcePrefix: false,
    outPath: null,
    envFile: null,
    insecure: false,
    callLog: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--insecure') {
      opts.insecure = true;
      continue;
    }
    if (arg === '--no-prune-stale') {
      opts.pruneStale = false;
      continue;
    }
    if (arg === '--force') {
      opts.force = true;
      continue;
    }
    if (arg === '--force-prefix') {
      opts.forcePrefix = true;
      continue;
    }

    let key = arg;
    let val = null;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq !== -1) {
      key = arg.slice(0, eq);
      val = arg.slice(eq + 1);
    } else if (arg.startsWith('--')) {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      val = argv[++i];
    } else if (!opts.inputPath) {
      opts.inputPath = arg;
      continue;
    } else {
      throw new Error(`Unexpected argument "${arg}"`);
    }

    switch (key) {
      case '--title':
        opts.title = val;
        break;
      case '--post-id': {
        const n = Number.parseInt(val, 10);
        if (!Number.isFinite(n) || n < 1) throw new Error(`Invalid --post-id "${val}"`);
        opts.postId = n;
        break;
      }
      case '--status':
        if (!['publish', 'draft', 'pending', 'private'].includes(val)) {
          throw new Error(`Invalid --status "${val}". Expected publish|draft|pending|private.`);
        }
        opts.status = val;
        break;
      case '--post-type':
        if (!['page', 'post'].includes(val)) {
          throw new Error(`Invalid --post-type "${val}". Expected page|post.`);
        }
        opts.postType = val;
        break;
      case '--collection':
        opts.collection = val;
        break;
      case '--variables-collection':
        opts.variablesCollection = val;
        break;
      case '--prefix':
        opts.prefix = val;
        break;
      case '--patch':
        opts.patchFiles.push(val);
        break;
      case '--out':
        opts.outPath = val;
        break;
      case '--env-file':
        opts.envFile = val;
        break;
      case '--call-log':
        opts.callLog = val;
        break;
      default:
        throw new Error(`Unknown option "${key}"`);
    }
  }

  return opts;
}

function applyCssPatch(fragmentHtml, cssText) {
  const { css: noImports } = stripCssImports(String(cssText || ''));
  const patch = escapeCssForStyleTag(noImports).trim();
  if (!patch) return assertSafeFragment(String(fragmentHtml || ''));
  const html = String(fragmentHtml || '');
  const lower = html.toLowerCase();
  const closeIdx = lower.lastIndexOf('</style>');
  const out =
    closeIdx !== -1
      ? `${html.slice(0, closeIdx)}\n${patch}\n${html.slice(closeIdx)}`
      : `<style>\n${patch}\n</style>\n${html}`;
  return assertSafeFragment(out);
}

function loadConvertArtifact(inputPath) {
  const resolved = path.resolve(inputPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Input path does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  let html = '';
  let report = null;
  let prevBuild = null;
  let sourceFile = resolved;

  if (stat.isDirectory()) {
    const fragPath = path.join(resolved, 'fragment.html');
    const reportPath = path.join(resolved, 'report.json');
    const buildPath = path.join(resolved, 'build.json');
    if (fs.existsSync(reportPath)) {
      report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    }
    if (fs.existsSync(buildPath)) {
      try {
        prevBuild = JSON.parse(fs.readFileSync(buildPath, 'utf8'));
      } catch {
        prevBuild = null;
      }
    }
    if (!fs.existsSync(fragPath)) {
      throw new Error(`Directory ${resolved} must contain fragment.html`);
    }
    html = fs.readFileSync(fragPath, 'utf8');
    sourceFile = fragPath;
  } else {
    if (resolved.endsWith('.json')) {
      throw new Error(`Expected a convert directory or fragment.html (JSON payload input is no longer supported): ${resolved}`);
    }
    html = fs.readFileSync(resolved, 'utf8');
    const namedReport = resolved.replace(/\.html?$/i, '.report.json');
    const dirReport = path.join(path.dirname(resolved), 'report.json');
    if (fs.existsSync(namedReport)) {
      report = JSON.parse(fs.readFileSync(namedReport, 'utf8'));
    } else if (fs.existsSync(dirReport)) {
      report = JSON.parse(fs.readFileSync(dirReport, 'utf8'));
    }
    const dirBuild = path.join(path.dirname(resolved), 'build.json');
    if (fs.existsSync(dirBuild)) {
      try {
        prevBuild = JSON.parse(fs.readFileSync(dirBuild, 'utf8'));
      } catch {
        prevBuild = null;
      }
    }
  }

  return { html, report, prevBuild, sourceFile };
}

function extractRootChildIds(tree) {
  const root = (tree && tree.root) || tree;
  if (!root || !Array.isArray(root.children)) return [];
  return root.children
    .map((ch) => Number(ch && ch.id))
    .filter((id) => Number.isFinite(id) && id > 1);
}

function splitTopLevelSelectors(str) {
  const out = [];
  let cur = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < str.length) {
        cur += str[++i];
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * Parse <style> CSS selectors and HTML class="" tokens from fragment.html so rebuild pruning
 * knows every class, pseudo-state, hover/descendant, and compound selector still in use.
 */
function parseFragmentSelectorUsage(fragmentHtml) {
  const html = String(fragmentHtml || '');
  const htmlClasses = new Set();
  const cssClasses = new Set();
  const cssSelectors = new Set();

  // Extract <style> blocks and parse their selectors (including nested inside @media / @supports / @layer)
  const styleBlocks = [];
  const htmlWithoutStyle = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css) => {
    styleBlocks.push(css);
    return '';
  });

  // Collect class tokens from HTML markup
  for (const m of htmlWithoutStyle.matchAll(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const raw = m[1] !== undefined ? m[1] : m[2] || '';
    for (const tok of raw.split(/\s+/).filter(Boolean)) {
      htmlClasses.add(tok);
    }
  }

  const walkCssBlock = (css) => {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
    let i = 0;
    while (i < clean.length) {
      while (i < clean.length && /\s/.test(clean[i])) i += 1;
      if (i >= clean.length) break;

      // Read prelude up to '{' or ';'
      let start = i;
      let quote = null;
      let paren = 0;
      while (i < clean.length) {
        const ch = clean[i];
        if (quote) {
          if (ch === '\\' && i + 1 < clean.length) {
            i += 2;
            continue;
          }
          if (ch === quote) quote = null;
          i += 1;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          i += 1;
          continue;
        }
        if (ch === '(') paren += 1;
        else if (ch === ')') paren = Math.max(0, paren - 1);
        else if (paren === 0 && (ch === '{' || ch === ';')) break;
        i += 1;
      }
      const prelude = clean.slice(start, i).trim();
      if (i >= clean.length) break;
      if (clean[i] === ';') {
        i += 1;
        continue;
      }

      // Read balanced '{ ... }' body
      const bodyStart = i + 1;
      let depth = 1;
      i += 1;
      quote = null;
      while (i < clean.length && depth > 0) {
        const ch = clean[i];
        if (quote) {
          if (ch === '\\' && i + 1 < clean.length) {
            i += 2;
            continue;
          }
          if (ch === quote) quote = null;
          i += 1;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch;
          i += 1;
          continue;
        }
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
        i += 1;
      }
      const body = clean.slice(bodyStart, i - 1);

      if (!prelude) continue;
      if (prelude.startsWith('@')) {
        if (/^@(?:media|supports|layer|container)\b/i.test(prelude)) {
          walkCssBlock(body);
        } else if (/^@(?:-(?:webkit|moz|o)-)?keyframes\s+/i.test(prelude)) {
          cssSelectors.add(normalizeCssSelector(prelude));
        }
        continue;
      }

      for (const part of splitTopLevelSelectors(prelude)) {
        const norm = normalizeCssSelector(part);
        if (!norm || norm === ':root') continue;
        cssSelectors.add(norm);
        for (const cm of norm.matchAll(/\.([A-Za-z0-9_-]+)/g)) {
          cssClasses.add(cm[1]);
        }
      }
    }
  };

  for (const css of styleBlocks) {
    walkCssBlock(css);
  }

  return { htmlClasses, cssClasses, cssSelectors };
}

function expandNestedChildSelector(parentClassName, childName) {
  const parentSel = `.${String(parentClassName || '').replace(/^\./, '')}`;
  const raw = String(childName || '').trim();
  if (!raw) return '';
  if (raw.includes('&')) {
    return normalizeCssSelector(raw.replace(/&/g, parentSel));
  }
  return normalizeCssSelector(`${parentSel} ${raw}`);
}

function isComplexOrAmbiguousSelector(rawSel) {
  const s = String(rawSel || '');
  return (
    /:nth-/i.test(s) ||
    /:(?:is|where|not|has|matches|any)\(/i.test(s) ||
    s.includes('[') ||
    s.includes('\\') ||
    s.includes(',')
  );
}

const SIMPLE_NESTED_CHILD_RE = /^&[A-Za-z0-9_.:>+~&*\s-]*$/;

/**
 * Determine which selector IDs (top-level or nested children) from `candidates` are provably
 * owned by this page (`prefix`) and provably stale with respect to `fragmentHtml`.
 * Conservative: whenever a live record or nested child cannot be matched with confidence, KEEP it.
 */
function findStaleSelectorIds(candidates, fragmentHtml, prefix) {
  if (!prefix) return { staleIds: [], staleNames: [] };
  const { htmlClasses, cssClasses, cssSelectors } = parseFragmentSelectorUsage(fragmentHtml);
  const staleIds = [];
  const staleNames = [];

  for (const sel of candidates || []) {
    if (!sel || !sel.id || typeof sel.name !== 'string') continue;
    // Ownership gate: never prune any class, custom selector, or @keyframes outside `prefix`
    if (!selectorMatchesPrefix(sel, prefix)) continue;

    const rawName = sel.name.trim();
    if (isKeyframeSelector(sel)) {
      const normKf = normalizeCssSelector(rawName);
      if (!cssSelectors.has(normKf)) {
        staleIds.push(sel.id);
        staleNames.push(rawName);
      }
      continue;
    }

    const cleanName = rawName.replace(/^\./, '');
    const isClassType = sel.type === 'class' || (!sel.type && /^[A-Za-z0-9_-]+$/.test(cleanName));

    if (isClassType) {
      const topUsed = htmlClasses.has(cleanName) || cssClasses.has(cleanName);
      if (!topUsed) {
        staleIds.push(sel.id);
        staleNames.push(rawName);
        continue;
      }
      // Top-level class is still in use: check nested children conservatively
      if (Array.isArray(sel.children)) {
        for (const ch of sel.children) {
          if (!ch || !ch.id || typeof ch.name !== 'string') continue;
          const chRaw = ch.name.trim();
          // Non-& child names have ambiguous attachment semantics -> KEEP
          if (!chRaw || !chRaw.includes('&')) continue;
          const expanded = expandNestedChildSelector(cleanName, chRaw);
          if (!expanded) continue;
          if (cssSelectors.has(expanded)) continue;

          const chClasses = extractClassTokensFromSelectorName(chRaw);
          if (isComplexOrAmbiguousSelector(chRaw)) {
            // Complex/potentially re-serialized child (functional pseudos, attrs, :nth-*, escapes):
            // prune ONLY if it names class tokens and EVERY one of them is absent from HTML & CSS.
            if (chClasses.length > 0 && chClasses.every((c) => !htmlClasses.has(c) && !cssClasses.has(c))) {
              staleIds.push(ch.id);
              staleNames.push(`${rawName} > ${ch.name}`);
            }
            continue;
          }

          // Unknown/unrecognized syntax -> KEEP conservatively
          if (!SIMPLE_NESTED_CHILD_RE.test(chRaw)) continue;

          staleIds.push(ch.id);
          staleNames.push(`${rawName} > ${ch.name}`);
        }
      }
    } else {
      // Top-level custom selector (e.g. ".sd-card:hover .sd-title", "h2.sd-title", ".sd-a.sd-b")
      const norm = normalizeCssSelector(rawName);
      if (cssSelectors.has(norm)) continue;
      const selClasses = extractClassTokensFromSelectorName(rawName);
      if (selClasses.length === 0) continue;
      if (isComplexOrAmbiguousSelector(rawName) && selClasses.some((c) => htmlClasses.has(c) || cssClasses.has(c))) {
        // Conservative: complex custom selector referencing an in-use class -> KEEP
        continue;
      }
      staleIds.push(sel.id);
      staleNames.push(rawName);
    }
  }

  return { staleIds, staleNames };
}

function summarizeManifestSelectors(selectors) {
  return (selectors || [])
    .filter((s) => s && s.id && typeof s.name === 'string')
    .map((s) => ({
      id: s.id,
      name: s.name,
      type: s.type || 'class',
      ...(Array.isArray(s.children) && s.children.length > 0
        ? {
            children: s.children
              .filter((c) => c && c.id && typeof c.name === 'string')
              .map((c) => ({ id: c.id, name: c.name })),
          }
        : {}),
    }));
}

function summarizeManifestVariables(variables) {
  return (variables || [])
    .filter((v) => v && v.id && typeof v.cssVariableName === 'string')
    .map((v) => ({
      id: v.id,
      name: v.cssVariableName.replace(/^--/, ''),
    }));
}

async function pruneStaleSelectors(cfg, { prefix, collection, html, prevManifest, forcePrefix = false, runAbility = defaultRunAbility }) {
  const strictPrefix = prefix ? validateStrictPrefix(prefix, '--prefix') : null;
  if (!strictPrefix) {
    return { deletedIds: [], deletedNames: [], skippedManifestSelectors: [] };
  }
  let candidates = [];
  const skippedManifestSelectors = [];

  if (collection && collection !== 'Default') {
    const res = await runAbility(cfg, 'oxygen/get-css-selectors', {
      collections: [collection],
      include_properties: true,
    });
    const list = Array.isArray(res && res.selectors) ? res.selectors : Array.isArray(res) ? res : [];
    candidates = list.filter(
      (s) => s && (!s.collection || s.collection === collection) && selectorMatchesPrefix(s, strictPrefix)
    );
  } else if (prevManifest && Array.isArray(prevManifest.selectors) && prevManifest.selectors.length > 0) {
    const ids = prevManifest.selectors.map((s) => s.id).filter(Boolean);
    const expectedCol =
      prevManifest.collection && prevManifest.collection !== 'Default'
        ? prevManifest.collection
        : collection && collection !== 'Default'
          ? collection
          : null;
    if (ids.length > 0) {
      const idSet = new Set(ids);
      const res = await runAbility(cfg, 'oxygen/get-css-selectors', {
        ids,
        include_properties: true,
      });
      const list = Array.isArray(res && res.selectors) ? res.selectors : Array.isArray(res) ? res : [];
      for (const s of list) {
        if (!s || !s.id || !idSet.has(s.id)) continue;
        const prefixOk = selectorMatchesPrefix(s, strictPrefix);
        const colOk = !expectedCol || !s.collection || s.collection === expectedCol;
        if (!prefixOk || !colOk) {
          skippedManifestSelectors.push({
            id: s.id,
            name: s.name || null,
            collection: s.collection || null,
            reason: !prefixOk
              ? `live name "${s.name}" is outside prefix "${strictPrefix}"`
              : `live collection "${s.collection}" does not match "${expectedCol}"`,
          });
          continue;
        }
        candidates.push(s);
      }
    }
  } else if (forcePrefix) {
    const res = await runAbility(cfg, 'oxygen/get-css-selectors', {
      search: strictPrefix,
      include_properties: true,
    });
    const list = Array.isArray(res && res.selectors) ? res.selectors : Array.isArray(res) ? res : [];
    const collisions = detectPrefixCollisions(list, [], strictPrefix, collection);
    if (collisions.length > 0) {
      const desc = collisions
        .map((c) => `${c.foreign_prefix || c.foreign_collection} (${c.examples.slice(0, 2).join(', ')})`)
        .join('; ');
      throw new Error(
        `Refused stale selector pruning for prefix "${strictPrefix}": colliding registered page prefix/collection detected: ${desc}. Use a per-page --collection or build.json manifest.`
      );
    }
    candidates = list.filter((s) => selectorMatchesPrefix(s, strictPrefix));
  } else {
    // No per-page collection or manifest and --force-prefix not set: skip unsafe global prefix scan
    return { deletedIds: [], deletedNames: [], skippedManifestSelectors };
  }

  const { staleIds, staleNames } = findStaleSelectorIds(candidates, html, strictPrefix);
  const deletedIds = [];
  for (let i = 0; i < staleIds.length; i += 50) {
    const batch = staleIds.slice(i, i + 50);
    const delRes = await runAbility(cfg, 'oxygen/delete-css-selectors', { ids: batch });
    if (Array.isArray(delRes && delRes.deleted)) {
      deletedIds.push(...delRes.deleted);
    }
  }
  return { deletedIds, deletedNames: staleNames, skippedManifestSelectors };
}

async function fetchPageManifest(cfg, { prefix, collection, variablesCollection, runAbility = defaultRunAbility }) {
  const manifest = {
    prefix: prefix || null,
    collection: collection || null,
    variables_collection: variablesCollection || null,
    selectors: [],
    variables: [],
  };
  if (collection && collection !== 'Default') {
    const selRes = await runAbility(cfg, 'oxygen/get-css-selectors', {
      collections: [collection],
      include_properties: true,
    }).catch(() => null);
    const list = Array.isArray(selRes && selRes.selectors) ? selRes.selectors : Array.isArray(selRes) ? selRes : [];
    const scoped = list.filter((s) => s && (!s.collection || s.collection === collection));
    const filtered = prefix ? scoped.filter((s) => selectorMatchesPrefix(s, prefix)) : scoped;
    manifest.selectors = summarizeManifestSelectors(filtered);
  }
  if (variablesCollection && variablesCollection !== 'Default') {
    const varRes = await runAbility(cfg, 'oxygen/get-css-variables', {
      collections: [variablesCollection],
    }).catch(() => null);
    const vlist = Array.isArray(varRes && varRes.variables) ? varRes.variables : [];
    const vscoped = vlist.filter((v) => v && (!v.collection || v.collection === variablesCollection));
    const vfiltered = prefix ? vscoped.filter((v) => variableMatchesPrefix(v, prefix)) : vscoped;
    manifest.variables = summarizeManifestVariables(vfiltered);
  }
  return manifest;
}

async function buildPage(opts) {
  if (!opts.inputPath) {
    throw new Error('Missing input convert directory or fragment.html.');
  }
  if (!opts.postId && !opts.title) {
    throw new Error('Either --title "<Page Title>" (new page) or --post-id <id> (rebuild) is required.');
  }

  const runAbility = opts.runAbility || defaultRunAbility;
  const cfg = opts.cfg || loadConfig(opts);
  const loaded = loadConvertArtifact(opts.inputPath);
  let html = loaded.html;
  const { report, prevBuild, sourceFile } = loaded;

  const appliedPatches = [];
  for (const patchPath of opts.patchFiles || []) {
    const absPatch = path.resolve(patchPath);
    if (!fs.existsSync(absPatch)) {
      throw new Error(`Patch CSS file does not exist: ${absPatch}`);
    }
    html = applyCssPatch(html, fs.readFileSync(absPatch, 'utf8'));
    appliedPatches.push(absPatch);
  }
  assertSafeFragment(html);

  const rawPrefix = opts.prefix || (report && report.prefix) || null;
  let prefix = rawPrefix ? validateStrictPrefix(rawPrefix, '--prefix') : null;
  let collection = opts.collection || (report && report.collection) || (prefix ? prefix.replace(/-+$/, '') : null);
  let variablesCollection = opts.variablesCollection || (report && report.variables_collection) || collection;

  let postId = opts.postId;
  const createdFreshPost = !opts.postId;
  let createdStatus = null;
  let url = null;
  let oldIds = [];
  let deletedPreviousIds = [];
  let prevManifest = prevBuild && prevBuild.post_id === postId && prevBuild.manifest ? prevBuild.manifest : null;

  // Read existing build.json at --out if present and matching postId
  if (!prevManifest && postId && opts.outPath && fs.existsSync(path.resolve(opts.outPath))) {
    try {
      const existingOut = JSON.parse(fs.readFileSync(path.resolve(opts.outPath), 'utf8'));
      if (existingOut && existingOut.post_id === postId && existingOut.manifest) {
        prevManifest = existingOut.manifest;
      }
    } catch {
      // ignore unreadable previous build.json
    }
  }

  if (postId) {
    // 1. Inspect existing post tree BEFORE making any changes
    const tree = await runAbility(cfg, 'oxygen/get-post-tree', { post_id: postId });
    const marker = extractSkillMarkerFromTree(tree);
    if (!marker && !opts.force) {
      throw new Error(
        `Refused: post ${postId} has no "${SKILL_MARKER_PREFIX_ATTR}" marker (not created by this skill). Pass --force to rebuild it anyway.`
      );
    }
    if (marker && prefix && marker.prefix && marker.prefix !== prefix && !opts.force) {
      throw new Error(
        `Refused: post ${postId} belongs to skill prefix "${marker.prefix}", not "${prefix}". Pass --force to override.`
      );
    }
    if (!prefix && marker && marker.prefix) {
      prefix = validateStrictPrefix(marker.prefix, SKILL_MARKER_PREFIX_ATTR);
    }
    if (!opts.collection && marker && marker.collection) {
      collection = marker.collection;
      if (!opts.variablesCollection) variablesCollection = collection;
    }
    oldIds = extractRootChildIds(tree);
  } else {
    // Before a NEW build, check whether target collection already holds selectors/variables/keyframes
    // that do not belong to this prefix; refuse unless --force.
    if (!opts.force) {
      const foreignExamples = [];
      if (collection && collection !== 'Default') {
        const selRes = await runAbility(cfg, 'oxygen/get-css-selectors', {
          collections: [collection],
          include_properties: true,
        });
        const list = (Array.isArray(selRes && selRes.selectors) ? selRes.selectors : Array.isArray(selRes) ? selRes : [])
          .filter((s) => s && (!s.collection || s.collection === collection));
        for (const s of list) {
          if (!prefix || !selectorMatchesPrefix(s, prefix)) {
            foreignExamples.push(s.name || s.id);
          }
        }
        if (prefix && list.length > 0) {
          const cols = detectPrefixCollisions(list, [], prefix, collection);
          for (const c of cols) foreignExamples.push(...c.examples);
        }
      }
      if (variablesCollection && variablesCollection !== 'Default') {
        const varRes = await runAbility(cfg, 'oxygen/get-css-variables', {
          collections: [variablesCollection],
        });
        const vlist = (Array.isArray(varRes && varRes.variables) ? varRes.variables : [])
          .filter((v) => v && (!v.collection || v.collection === variablesCollection));
        for (const v of vlist) {
          if (!prefix || !variableMatchesPrefix(v, prefix)) {
            foreignExamples.push(`--${String(v.cssVariableName || v.id).replace(/^--/, '')}`);
          }
        }
        if (prefix && vlist.length > 0) {
          const vcols = detectPrefixCollisions([], vlist, prefix, variablesCollection);
          for (const c of vcols) foreignExamples.push(...c.examples);
        }
      }
      const uniqueForeign = [...new Set(foreignExamples)];
      if (uniqueForeign.length > 0) {
        const suggested = prefix ? `${prefix.replace(/-+$/, '')}-v2-` : 'page-v2-';
        throw new Error(
          `Refused: target collection "${collection}" already exists on the site and contains selectors/variables/keyframes not belonging to prefix "${prefix || '(none)'}" (${uniqueForeign.slice(0, 5).join(', ')}). ` +
            `Choose another --prefix (e.g. "${suggested}") or --collection, or pass --force to build into it anyway.`
        );
      }
    }

    const created = await runAbility(cfg, 'oxygen/create-post', {
      title: opts.title,
      status: 'draft',
      post_type: opts.postType,
    });
    if (!created || !created.post_id) {
      throw new Error(`oxygen/create-post did not return a post_id: ${JSON.stringify(created)}`);
    }
    postId = created.post_id;
    createdStatus = created.status || 'draft';
    url = created.url || null;
  }

  // 2. Import NEW content FIRST so that if html-to-page fails on a rebuild, previous content stays intact!
  const h2pInput = { post_id: postId, html };
  if (collection) h2pInput.collection = collection;
  if (variablesCollection) h2pInput.variables_collection = variablesCollection;

  let imported;
  try {
    imported = await runAbility(cfg, 'oxygen/html-to-page', h2pInput);
    if (!imported || imported.success !== true || !Array.isArray(imported.inserted_element_ids) || imported.inserted_element_ids.length === 0) {
      throw new Error(`oxygen/html-to-page failed: ${JSON.stringify(imported)}`);
    }
  } catch (err) {
    const baseMsg = err && err.message ? err.message : String(err);
    if (createdFreshPost) {
      const msg =
        `Import failed into freshly created post_id=${postId} (${baseMsg}). ` +
        `Post ${postId} is an empty draft that can be deleted (e.g. via oxygen/change-post-status with status "trash").`;
      const wrapped = new Error(msg);
      wrapped.exitCode = 3;
      wrapped.post_id = postId;
      wrapped.empty_draft = true;
      wrapped.state = 'empty_draft_created';
      wrapped.jsonOutput = {
        success: false,
        verdict: 'error',
        state: 'empty_draft_created',
        error: msg,
        post_id: postId,
        url,
        status: createdStatus || 'draft',
        empty_draft: true,
        prefix,
        collection: collection || 'Default',
        note: `Post ${postId} is an empty draft that can be deleted.`,
      };
      throw wrapped;
    }
    throw err;
  }

  // 3. Only AFTER new content imported cleanly, delete previous root children on rebuild
  if (opts.postId && oldIds.length > 0) {
    const newIdSet = new Set(imported.inserted_element_ids.map((id) => Number(id)));
    const toDelete = oldIds.filter((id) => !newIdSet.has(Number(id)));
    if (toDelete.length > 0) {
      try {
        const editRes = await runAbility(cfg, 'oxygen/edit-post', {
          post_id: postId,
          operations: toDelete.map((element_id) => ({ op: 'delete', payload: { element_id } })),
        });
        if (editRes && editRes.success === false) {
          throw new Error(`oxygen/edit-post failed: ${JSON.stringify(editRes)}`);
        }
        deletedPreviousIds = toDelete;
      } catch (err) {
        const baseMsg = err && err.message ? err.message : String(err);
        const msg =
          `Rebuild partial state on post ${postId}: new content imported (inserted_element_ids=[${imported.inserted_element_ids.join(', ')}]), ` +
          `but deleting old root children failed (${baseMsg}). The page now contains old and new content; ` +
          `old element ids: [${toDelete.join(', ')}].`;
        const wrapped = new Error(msg);
        wrapped.exitCode = 3;
        wrapped.post_id = postId;
        wrapped.old_element_ids = toDelete;
        wrapped.inserted_element_ids = imported.inserted_element_ids;
        wrapped.state = 'duplicate_root_content';
        wrapped.jsonOutput = {
          success: false,
          verdict: 'error',
          state: 'duplicate_root_content',
          error: msg,
          post_id: postId,
          url,
          prefix,
          collection: collection || 'Default',
          inserted_element_ids: imported.inserted_element_ids,
          old_element_ids: toDelete,
          note: `Page now contains old and new content. Delete old element ids [${toDelete.join(', ')}] via oxygen/edit-post or re-run rebuild.`,
        };
        throw wrapped;
      }
    }
  }

  // 4. Prune stale selectors belonging ONLY to this page's collection/manifest
  let pruneResult = { deletedIds: [], deletedNames: [] };
  if (opts.postId && opts.pruneStale && (collection || prevManifest || opts.forcePrefix)) {
    pruneResult = await pruneStaleSelectors(cfg, {
      prefix,
      collection,
      html,
      prevManifest,
      forcePrefix: Boolean(opts.forcePrefix),
      runAbility,
    });
  }

  // 5. Update post status / fetch URL (apply --status on rebuilds too and record real status)
  let finalStatus = createdStatus || opts.status;
  if (opts.postId || opts.status !== 'draft') {
    const pub = await runAbility(cfg, 'oxygen/change-post-status', {
      post_id: postId,
      status: opts.status,
    });
    if (!pub || pub.success !== true) {
      throw new Error(`oxygen/change-post-status failed: ${JSON.stringify(pub)}`);
    }
    finalStatus = pub.status || opts.status;
    if (pub.url) url = pub.url;
    if (!url || !pub.status) {
      const details = await runAbility(cfg, 'oxygen/get-post-details', { post_id: postId }).catch(() => null);
      if (details && details.status && !pub.status) finalStatus = details.status;
      if (details && details.url && !url) url = details.url;
    }
  } else {
    const details = await runAbility(cfg, 'oxygen/get-post-details', { post_id: postId }).catch(() => null);
    if (details && details.status) finalStatus = details.status;
    if (details && details.url) url = details.url;
  }

  // 6. Record exact selector & variable manifest in build.json
  const manifest = await fetchPageManifest(cfg, {
    prefix,
    collection,
    variablesCollection,
    runAbility,
  });

  const result = {
    success: true,
    post_id: postId,
    url,
    status: finalStatus,
    title: opts.title || null,
    prefix,
    collection: collection || 'Default',
    variables_collection: variablesCollection || collection || 'Default',
    source_file: sourceFile,
    ...(appliedPatches.length ? { applied_patches: appliedPatches } : {}),
    inserted_element_ids: imported.inserted_element_ids,
    deleted_previous_ids: deletedPreviousIds,
    created_selectors: imported.created_selectors || 0,
    created_variables: imported.created_variables || 0,
    pruned_stale_selectors: pruneResult.deletedIds.length,
    ...(pruneResult.deletedNames.length ? { pruned_selector_names: pruneResult.deletedNames } : {}),
    ...(pruneResult.skippedManifestSelectors && pruneResult.skippedManifestSelectors.length
      ? { skipped_manifest_selectors: pruneResult.skippedManifestSelectors }
      : {}),
    manifest,
    warnings: Array.isArray(imported.warnings) ? imported.warnings : [],
    non_native_notes: Array.isArray(report && report.non_native_notes) ? report.non_native_notes : [],
    ...(Array.isArray(report && report.breakpoint_remaps) && report.breakpoint_remaps.length > 0
      ? { breakpoint_remaps: report.breakpoint_remaps }
      : {}),
    ...(Array.isArray(report && report.removed_active_content) && report.removed_active_content.length > 0
      ? { removed_active_content: report.removed_active_content }
      : {}),
    ...(Array.isArray(report && report.local_assets) && report.local_assets.length > 0
      ? { local_assets: report.local_assets }
      : {}),
  };

  if (opts.outPath) {
    const outAbs = path.resolve(opts.outPath);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  }

  return result;
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.error(usage());
    process.exit(0);
  }
  const result = await buildPage(opts);
  console.log(JSON.stringify(result, null, 2));
}

module.exports = {
  parseArgs,
  applyCssPatch,
  loadConvertArtifact,
  extractRootChildIds,
  normalizeCssSelector,
  parseFragmentSelectorUsage,
  expandNestedChildSelector,
  findStaleSelectorIds,
  pruneStaleSelectors,
  buildPage,
  usage,
};

if (require.main === module) {
  main().catch((err) => {
    if (err && err.jsonOutput) {
      console.log(JSON.stringify(err.jsonOutput, null, 2));
    }
    console.error(err && err.message ? err.message : String(err));
    process.exit(Number.isInteger(err && err.exitCode) ? err.exitCode : 1);
  });
}
