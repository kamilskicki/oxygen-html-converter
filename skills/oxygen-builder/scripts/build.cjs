#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig, runAbility } = require('./oxy.cjs');

function usage() {
  return [
    'Usage:',
    '  node build.cjs <convert-out-dir | fragment.html> --title "<Page Title>" [options]',
    '  node build.cjs <convert-out-dir | fragment.html> --post-id <id> [options]',
    '',
    'Options:',
    '  --in <path>                     Convert output directory or fragment.html (same as positional)',
    '  --title <title>                 WordPress page title (required when creating a new page)',
    '  --post-id <id>                  Rebuild an existing post (deletes prior root children first)',
    '  --status <status>               Final post status: publish|draft|private|pending (default: publish)',
    '  --post-type <type>              WordPress post type: page|post (default: page)',
    '  --collection <name>             Oxygen CSS selector collection name',
    '  --variables-collection <name>   Oxygen CSS variables collection name',
    '  --prefix <prefix>               Class prefix (auto-read from report.json if present; used for stale pruning on rebuild)',
    '  --patch <file.css>              Append CSS file into fragment <style> at build time (repeatable)',
    '  --no-prune-stale                Do not delete unused prefixed selectors on --post-id rebuild',
    '  --out <path>                    Write build result JSON to file',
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
      case '--in':
      case '--fragment':
      case '--html':
        opts.inputPath = val;
        break;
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
  const patch = String(cssText || '').trim();
  if (!patch) return String(fragmentHtml || '');
  const html = String(fragmentHtml || '');
  const lower = html.toLowerCase();
  const closeIdx = lower.lastIndexOf('</style>');
  if (closeIdx !== -1) {
    return `${html.slice(0, closeIdx)}\n${patch}\n${html.slice(closeIdx)}`;
  }
  return `<style>\n${patch}\n</style>\n${html}`;
}

function loadConvertArtifact(inputPath) {
  const resolved = path.resolve(inputPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Input path does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  let html = '';
  let report = null;
  let payloadMeta = null;
  let sourceFile = resolved;
  let ignoredStalePayload = false;

  if (stat.isDirectory()) {
    const fragPath = path.join(resolved, 'fragment.html');
    const payloadPath = path.join(resolved, 'payload.json');
    const reportPath = path.join(resolved, 'report.json');
    if (fs.existsSync(reportPath)) {
      report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    }
    if (fs.existsSync(payloadPath)) {
      payloadMeta = JSON.parse(fs.readFileSync(payloadPath, 'utf8'));
    }
    // Single source of truth: fragment.html always wins over payload.json.html.
    if (fs.existsSync(fragPath)) {
      html = fs.readFileSync(fragPath, 'utf8');
      sourceFile = fragPath;
      if (payloadMeta && typeof payloadMeta.html === 'string' && payloadMeta.html !== html) {
        ignoredStalePayload = true;
      }
    } else if (payloadMeta && typeof payloadMeta.html === 'string') {
      html = payloadMeta.html;
      sourceFile = payloadPath;
    }
    if (!html) {
      throw new Error(`Directory ${resolved} must contain fragment.html (or payload.json)`);
    }
  } else if (resolved.endsWith('.json')) {
    payloadMeta = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    if (typeof payloadMeta.html !== 'string') {
      throw new Error(`JSON file ${resolved} does not contain an "html" string`);
    }
    html = payloadMeta.html;
    const siblingReport = path.join(path.dirname(resolved), 'report.json');
    if (fs.existsSync(siblingReport)) {
      report = JSON.parse(fs.readFileSync(siblingReport, 'utf8'));
    }
  } else {
    html = fs.readFileSync(resolved, 'utf8');
    const namedReport = resolved.replace(/\.html?$/i, '.report.json');
    const dirReport = path.join(path.dirname(resolved), 'report.json');
    if (fs.existsSync(namedReport)) {
      report = JSON.parse(fs.readFileSync(namedReport, 'utf8'));
    } else if (fs.existsSync(dirReport)) {
      report = JSON.parse(fs.readFileSync(dirReport, 'utf8'));
    }
    const namedPayload = resolved.replace(/\.html?$/i, '.payload.json');
    const dirPayload = path.join(path.dirname(resolved), 'payload.json');
    if (fs.existsSync(namedPayload)) {
      payloadMeta = JSON.parse(fs.readFileSync(namedPayload, 'utf8'));
    } else if (fs.existsSync(dirPayload)) {
      payloadMeta = JSON.parse(fs.readFileSync(dirPayload, 'utf8'));
    }
  }

  return { html, report, payloadMeta, sourceFile, ignoredStalePayload };
}

function extractRootChildIds(tree) {
  const root = (tree && tree.root) || tree;
  if (!root || !Array.isArray(root.children)) return [];
  return root.children
    .map((ch) => Number(ch && ch.id))
    .filter((id) => Number.isFinite(id) && id > 1);
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function pruneStaleSelectors(cfg, prefix, html) {
  if (!prefix || prefix.length < 2) return [];
  const res = await runAbility(cfg, 'oxygen/get-css-selectors', { search: prefix });
  const selectors = Array.isArray(res && res.selectors) ? res.selectors : Array.isArray(res) ? res : [];
  const tokenRe = new RegExp(`${escapeRegExp(prefix)}[A-Za-z0-9_-]+`, 'g');
  const used = new Set(html.match(tokenRe) || []);

  const staleIds = [];
  for (const sel of selectors) {
    if (!sel || !sel.id || typeof sel.name !== 'string') continue;
    const clean = sel.name.replace(/^\./, '');
    if (clean.startsWith(prefix) && !used.has(clean)) {
      staleIds.push(sel.id);
    }
  }

  const deleted = [];
  for (let i = 0; i < staleIds.length; i += 50) {
    const batch = staleIds.slice(i, i + 50);
    const delRes = await runAbility(cfg, 'oxygen/delete-css-selectors', { ids: batch });
    if (Array.isArray(delRes && delRes.deleted)) {
      deleted.push(...delRes.deleted);
    }
  }
  return deleted;
}

async function buildPage(opts) {
  if (!opts.inputPath) {
    throw new Error('Missing input convert directory or fragment.html.');
  }
  if (!opts.postId && !opts.title) {
    throw new Error('Either --title "<Page Title>" (new page) or --post-id <id> (rebuild) is required.');
  }

  const cfg = loadConfig(opts);
  const loaded = loadConvertArtifact(opts.inputPath);
  let html = loaded.html;
  const { report, payloadMeta, sourceFile, ignoredStalePayload } = loaded;
  if (ignoredStalePayload) {
    console.error('Note: building from fragment.html (ignoring stale payload.json).');
  }
  const appliedPatches = [];
  for (const patchPath of opts.patchFiles || []) {
    const absPatch = path.resolve(patchPath);
    if (!fs.existsSync(absPatch)) {
      throw new Error(`Patch CSS file does not exist: ${absPatch}`);
    }
    html = applyCssPatch(html, fs.readFileSync(absPatch, 'utf8'));
    appliedPatches.push(absPatch);
  }
  const prefix = opts.prefix || (report && report.prefix) || null;
  const collection =
    opts.collection ||
    (payloadMeta && payloadMeta.collection) ||
    (prefix ? prefix.replace(/-+$/, '') : null);
  const variablesCollection =
    opts.variablesCollection ||
    (payloadMeta && payloadMeta.variables_collection) ||
    collection;

  let postId = opts.postId;
  let url = null;
  let deletedPreviousIds = [];

  if (postId) {
    const tree = await runAbility(cfg, 'oxygen/get-post-tree', { post_id: postId });
    const oldIds = extractRootChildIds(tree);
    if (oldIds.length > 0) {
      await runAbility(cfg, 'oxygen/edit-post', {
        post_id: postId,
        operations: oldIds.map((element_id) => ({ op: 'delete', payload: { element_id } })),
      });
      deletedPreviousIds = oldIds;
    }
  } else {
    const created = await runAbility(cfg, 'oxygen/create-post', {
      title: opts.title,
      status: 'draft',
      post_type: opts.postType,
    });
    if (!created || !created.post_id) {
      throw new Error(`oxygen/create-post did not return a post_id: ${JSON.stringify(created)}`);
    }
    postId = created.post_id;
    url = created.url || null;
  }

  const h2pInput = { post_id: postId, html };
  if (collection) h2pInput.collection = collection;
  if (variablesCollection) h2pInput.variables_collection = variablesCollection;

  const imported = await runAbility(cfg, 'oxygen/html-to-page', h2pInput);
  if (!imported || imported.success !== true || !Array.isArray(imported.inserted_element_ids) || imported.inserted_element_ids.length === 0) {
    throw new Error(`oxygen/html-to-page failed: ${JSON.stringify(imported)}`);
  }

  let prunedSelectors = [];
  if (opts.postId && opts.pruneStale && prefix) {
    prunedSelectors = await pruneStaleSelectors(cfg, prefix, html);
  }

  let finalStatus = opts.status;
  if (opts.status !== 'draft' || !opts.postId) {
    const pub = await runAbility(cfg, 'oxygen/change-post-status', {
      post_id: postId,
      status: opts.status,
    });
    if (!pub || pub.success !== true) {
      throw new Error(`oxygen/change-post-status failed: ${JSON.stringify(pub)}`);
    }
    finalStatus = pub.status || opts.status;
    if (pub.url) url = pub.url;
  } else {
    const details = await runAbility(cfg, 'oxygen/get-post-details', { post_id: postId }).catch(() => null);
    if (details && details.url) url = details.url;
  }

  const result = {
    success: true,
    post_id: postId,
    url,
    status: finalStatus,
    title: opts.title || null,
    prefix,
    collection: collection || 'Default',
    source_file: sourceFile,
    ...(ignoredStalePayload ? { ignored_stale_payload: true } : {}),
    ...(appliedPatches.length ? { applied_patches: appliedPatches } : {}),
    inserted_element_ids: imported.inserted_element_ids,
    deleted_previous_ids: deletedPreviousIds,
    created_selectors: imported.created_selectors || 0,
    created_variables: imported.created_variables || 0,
    pruned_stale_selectors: prunedSelectors.length,
    warnings: Array.isArray(imported.warnings) ? imported.warnings : [],
    non_native_notes: Array.isArray(report && report.non_native_notes) ? report.non_native_notes : [],
    ...(Array.isArray(report && report.breakpoint_remaps) && report.breakpoint_remaps.length > 0
      ? { breakpoint_remaps: report.breakpoint_remaps }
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
  buildPage,
  usage,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
