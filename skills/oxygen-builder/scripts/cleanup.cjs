#!/usr/bin/env node
'use strict';

const { loadConfig, runAbility } = require('./oxy.cjs');

const MIN_PREFIX_LEN = 2;
const PREFIX_SAFE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

function usage() {
  return [
    'Usage:',
    '  node cleanup.cjs --prefix <class-prefix> [--post-id <id> ...] [--title-prefix <str>] [options]',
    '',
    'Options:',
    '  --prefix <prefix>          Required non-empty class/variable prefix to delete (e.g. sd-01- or sd-)',
    '  --post-id <id>             Trash this post ID (repeatable or comma-separated)',
    '  --title-prefix <prefix>    Search and trash pages/posts whose title starts with this prefix',
    '  --dry-run                  Report matching posts, selectors, and variables without deleting',
    '  --env-file <path>          Oxygen env file (OXY_URL, OXY_USER, OXY_APP_PASSWORD)',
    '  --insecure                 Allow self-signed TLS certificates (or OXY_INSECURE=1)',
    '  --call-log <path>          Append JSONL call log entries (or OXY_CALL_LOG)',
    '  -h, --help                 Show this help message',
  ].join('\n');
}

function validatePrefix(prefix) {
  if (typeof prefix !== 'string' || prefix.trim() === '') {
    throw new Error('Refused: --prefix is required and must be non-empty.');
  }
  const trimmed = prefix.trim();
  if (trimmed.length < MIN_PREFIX_LEN || !PREFIX_SAFE_RE.test(trimmed)) {
    throw new Error(
      `Refused unsafe --prefix "${prefix}": must be at least ${MIN_PREFIX_LEN} characters and match ${PREFIX_SAFE_RE}.`
    );
  }
  return trimmed;
}

function parseArgs(argv) {
  const opts = {
    prefix: null,
    postIds: [],
    titlePrefix: null,
    dryRun: false,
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
    if (arg === '--dry-run') {
      opts.dryRun = true;
      continue;
    }
    if (arg === '--insecure') {
      opts.insecure = true;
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
    } else {
      throw new Error(`Unexpected argument "${arg}"`);
    }

    switch (key) {
      case '--prefix':
        opts.prefix = val;
        break;
      case '--post-id': {
        for (const piece of val.split(',')) {
          const n = Number.parseInt(piece.trim(), 10);
          if (!Number.isFinite(n) || n < 1) {
            throw new Error(`Invalid --post-id "${piece}"`);
          }
          if (!opts.postIds.includes(n)) opts.postIds.push(n);
        }
        break;
      }
      case '--title-prefix':
        if (val.trim() === '') {
          throw new Error('Refused: --title-prefix must be non-empty.');
        }
        opts.titlePrefix = val;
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

function selectorMatchesPrefix(sel, prefix) {
  if (!sel || typeof sel.name !== 'string') return false;
  const raw = sel.name.trim();
  const withoutDot = raw.replace(/^\./, '');
  if (withoutDot.startsWith(prefix)) return true;
  // Also catch custom selectors whose leading class token starts with the prefix (e.g. ".sd-card:hover .sd-title")
  if (raw.startsWith(`.${prefix}`)) return true;
  return false;
}

function variableMatchesPrefix(variable, prefix) {
  if (!variable || typeof variable.cssVariableName !== 'string') return false;
  const clean = variable.cssVariableName.trim().replace(/^--/, '');
  return clean.startsWith(prefix);
}

async function findMatchingPosts(cfg, titlePrefix) {
  const matched = [];
  let offset = 0;
  const limit = 100;
  while (true) {
    const res = await runAbility(cfg, 'oxygen/search-posts', {
      query: titlePrefix,
      post_type: ['page', 'post'],
      status: ['publish', 'draft', 'pending', 'private'],
      limit,
      offset,
    });
    const posts = Array.isArray(res && res.posts) ? res.posts : [];
    for (const p of posts) {
      if (p && typeof p.title === 'string' && p.title.startsWith(titlePrefix)) {
        matched.push({ id: p.id, title: p.title, status: p.status, url: p.url || null });
      }
    }
    if (posts.length < limit || offset + posts.length >= (res.total || 0)) break;
    offset += limit;
  }
  return matched;
}

async function fetchMatchingSelectors(cfg, prefix) {
  const res = await runAbility(cfg, 'oxygen/get-css-selectors', { search: prefix });
  const list = Array.isArray(res && res.selectors) ? res.selectors : Array.isArray(res) ? res : [];
  return list.filter((s) => s && s.id && selectorMatchesPrefix(s, prefix));
}

async function fetchMatchingVariables(cfg, prefix) {
  const res = await runAbility(cfg, 'oxygen/get-css-variables', { search: prefix });
  const list = Array.isArray(res && res.variables) ? res.variables : [];
  return list.filter((v) => v && v.id && variableMatchesPrefix(v, prefix));
}

async function cleanup(opts) {
  const prefix = validatePrefix(opts.prefix);
  const cfg = loadConfig(opts);

  const postIdsToTrash = new Set(opts.postIds || []);
  const matchedPosts = [];
  if (opts.titlePrefix) {
    const found = await findMatchingPosts(cfg, opts.titlePrefix);
    for (const p of found) {
      postIdsToTrash.add(p.id);
      matchedPosts.push(p);
    }
  }

  const selectors = await fetchMatchingSelectors(cfg, prefix);
  const variables = await fetchMatchingVariables(cfg, prefix);

  if (opts.dryRun) {
    return {
      dry_run: true,
      prefix,
      matched_post_ids: Array.from(postIdsToTrash),
      matched_posts: matchedPosts,
      matched_selectors: selectors.length,
      matched_variables: variables.length,
    };
  }

  const trashedPosts = [];
  for (const postId of postIdsToTrash) {
    const res = await runAbility(cfg, 'oxygen/change-post-status', {
      post_id: postId,
      status: 'trash',
    });
    trashedPosts.push({ post_id: postId, status: (res && res.status) || 'trash', ok: Boolean(res && res.success) });
  }

  const deletedSelectors = [];
  for (let i = 0; i < selectors.length; i += 50) {
    const ids = selectors.slice(i, i + 50).map((s) => s.id);
    const res = await runAbility(cfg, 'oxygen/delete-css-selectors', { ids });
    if (Array.isArray(res && res.deleted)) deletedSelectors.push(...res.deleted);
  }

  const deletedVariables = [];
  for (let i = 0; i < variables.length; i += 50) {
    const ids = variables.slice(i, i + 50).map((v) => v.id);
    const res = await runAbility(cfg, 'oxygen/delete-css-variables', { ids });
    if (Array.isArray(res && res.deleted)) deletedVariables.push(...res.deleted);
  }

  // Re-verify zero leftovers for this prefix
  const remainingSelectors = await fetchMatchingSelectors(cfg, prefix);
  const remainingVariables = await fetchMatchingVariables(cfg, prefix);

  return {
    success: remainingSelectors.length === 0 && remainingVariables.length === 0,
    prefix,
    trashed_posts: trashedPosts,
    deleted_selectors: deletedSelectors.length,
    deleted_variables: deletedVariables.length,
    remaining_selectors: remainingSelectors.length,
    remaining_variables: remainingVariables.length,
  };
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.error(usage());
    process.exit(0);
  }
  const result = await cleanup(opts);
  console.log(JSON.stringify(result, null, 2));
  if (!result.dry_run && !result.success) {
    process.exit(1);
  }
}

module.exports = {
  validatePrefix,
  parseArgs,
  selectorMatchesPrefix,
  variableMatchesPrefix,
  cleanup,
  usage,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
