#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { loadConfig, runAbility: defaultRunAbility } = require('./oxy.cjs');
const {
  SKILL_MARKER_PREFIX_ATTR,
  validateStrictPrefix,
  extractSkillMarkerFromTree,
  selectorMatchesPrefix,
  variableMatchesPrefix,
  detectPrefixCollisions,
} = require('./shared.cjs');

function usage() {
  return [
    'Usage:',
    '  node cleanup.cjs --manifest <build.json> [--dry-run] [options]',
    '  node cleanup.cjs --post-id <id> [--prefix <pfx>] [--dry-run] [options]',
    '  node cleanup.cjs --collection <name> --prefix <pfx> [--dry-run] [options]',
    '  node cleanup.cjs --prefix <pfx> --force-prefix [--dry-run] [options]',
    '',
    'Options:',
    '  --manifest <build.json>    Delete exact post, selectors, and variables recorded by build.cjs (verified live against prefix/collection)',
    '  --post-id <id>             Trash this skill-created post ID and its marker collection (repeatable or comma-separated)',
    '  --collection <name>        Delete selectors & variables inside this exact Oxygen collection (requires --prefix)',
    '  --prefix <prefix>          Strict class/variable prefix ending with "-" (e.g. hero-v1-)',
    '  --dry-run                  List matched posts, selector names, and variable names without deleting',
    '  --force-prefix             Allow prefix-only selector/variable deletion when no manifest/collection is given',
    '  --force                    Allow trashing --post-id even if it lacks the skill marker attribute',
    '  --env-file <path>          Oxygen env file (OXY_URL, OXY_USER, OXY_APP_PASSWORD)',
    '  --insecure                 Allow self-signed TLS certificates (or OXY_INSECURE=1)',
    '  --call-log <path>          Append JSONL call log entries (or OXY_CALL_LOG)',
    '  -h, --help                 Show this help message',
  ].join('\n');
}

function validatePrefix(prefix) {
  return validateStrictPrefix(prefix, '--prefix');
}

function parseArgs(argv) {
  const opts = {
    manifestPath: null,
    prefix: null,
    collection: null,
    postIds: [],
    dryRun: false,
    forcePrefix: false,
    force: false,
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
    if (arg === '--force-prefix') {
      opts.forcePrefix = true;
      continue;
    }
    if (arg === '--force') {
      opts.force = true;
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
      case '--manifest':
        opts.manifestPath = val;
        break;
      case '--prefix':
        opts.prefix = val;
        break;
      case '--collection':
        opts.collection = val;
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

function formatSelectorNames(selectors) {
  const names = [];
  for (const s of selectors || []) {
    if (!s || typeof s.name !== 'string') continue;
    names.push(s.name);
    if (Array.isArray(s.children)) {
      for (const ch of s.children) {
        if (ch && typeof ch.name === 'string') {
          names.push(`${s.name} > ${ch.name}`);
        }
      }
    }
  }
  return names;
}

function formatVariableNames(variables) {
  return (variables || [])
    .filter((v) => v && typeof v.cssVariableName === 'string')
    .map((v) => `--${v.cssVariableName.replace(/^--/, '')}`);
}

function dedupeById(items) {
  const seen = new Set();
  const out = [];
  for (const item of items || []) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

async function fetchByCollections(cfg, runAbility, { selectorCollections, variableCollections, prefix }) {
  if (!prefix) {
    throw new Error('Refused: a strict --prefix ending with "-" is required to scope collection cleanup.');
  }
  const selectors = [];
  const variables = [];

  for (const col of selectorCollections) {
    if (!col || col === 'Default') continue;
    const res = await runAbility(cfg, 'oxygen/get-css-selectors', {
      collections: [col],
      include_properties: true,
    });
    const list = Array.isArray(res && res.selectors) ? res.selectors : Array.isArray(res) ? res : [];
    for (const s of list) {
      if (!s || !s.id) continue;
      if (s.collection && s.collection !== col) continue;
      if (selectorMatchesPrefix(s, prefix)) selectors.push(s);
    }
  }

  for (const vcol of variableCollections) {
    if (!vcol || vcol === 'Default') continue;
    const res = await runAbility(cfg, 'oxygen/get-css-variables', {
      collections: [vcol],
    });
    const list = Array.isArray(res && res.variables) ? res.variables : [];
    for (const v of list) {
      if (!v || !v.id) continue;
      if (v.collection && v.collection !== vcol) continue;
      if (variableMatchesPrefix(v, prefix)) variables.push(v);
    }
  }

  return {
    selectors: dedupeById(selectors),
    variables: dedupeById(variables),
  };
}

async function fetchStrictPrefixTargets(cfg, runAbility, prefix) {
  const selRes = await runAbility(cfg, 'oxygen/get-css-selectors', {
    search: prefix,
    include_properties: true,
  });
  const allSels = Array.isArray(selRes && selRes.selectors) ? selRes.selectors : Array.isArray(selRes) ? selRes : [];
  const varRes = await runAbility(cfg, 'oxygen/get-css-variables', { search: prefix });
  const allVars = Array.isArray(varRes && varRes.variables) ? varRes.variables : [];

  const collisions = detectPrefixCollisions(allSels, allVars, prefix, null);
  if (collisions.length > 0) {
    const desc = collisions
      .map((c) => `${c.foreign_prefix || c.foreign_collection} (${c.examples.slice(0, 3).join(', ')})`)
      .join('; ');
    throw new Error(
      `Refused cleanup for prefix "${prefix}": matched selectors/variables belong to another registered page prefix or collection: ${desc}. Clean up by --manifest <build.json>, --post-id <id>, or --collection <name> instead.`
    );
  }

  return {
    selectors: dedupeById(allSels.filter((s) => s && s.id && selectorMatchesPrefix(s, prefix))),
    variables: dedupeById(allVars.filter((v) => v && v.id && variableMatchesPrefix(v, prefix))),
  };
}

async function cleanup(opts) {
  const runAbility = opts.runAbility || defaultRunAbility;
  const hasManifest = Boolean(opts.manifestPath);
  const hasPostIds = Array.isArray(opts.postIds) && opts.postIds.length > 0;
  const hasCollection = Boolean(opts.collection && opts.collection.trim());
  const hasPrefix = Boolean(opts.prefix !== null && opts.prefix !== undefined);

  if (!hasManifest && !hasPostIds && !hasCollection && !hasPrefix) {
    throw new Error('Refused: pass --manifest <build.json>, --post-id <id>, --collection <name> --prefix <pfx>, or --prefix <pfx> --force-prefix.');
  }

  if (hasCollection && !hasPrefix) {
    throw new Error(
      'Refused: --collection requires --prefix <pfx> so cleanup deletes only selectors, variables, and keyframes within that prefix boundary. Unscoped collection wipes are not allowed.'
    );
  }

  let prefix = hasPrefix ? validatePrefix(opts.prefix) : null;
  let manifestData = null;
  if (hasManifest) {
    const absManifest = path.resolve(opts.manifestPath);
    if (!fs.existsSync(absManifest)) {
      throw new Error(`Manifest file not found: ${absManifest}`);
    }
    manifestData = JSON.parse(fs.readFileSync(absManifest, 'utf8'));
    const mPrefix = (manifestData && manifestData.prefix) || (manifestData && manifestData.manifest && manifestData.manifest.prefix) || null;
    if (!prefix && mPrefix) {
      prefix = validatePrefix(mPrefix);
    }
  }

  if (hasCollection && opts.collection.trim() === 'Default') {
    throw new Error('Refused: --collection "Default" is too broad; use --manifest <build.json> or --prefix <pfx> --force-prefix.');
  }

  const cfg = opts.cfg || loadConfig(opts);

  const postIdsToTrash = new Set(opts.postIds || []);
  if (manifestData && Number.isFinite(Number(manifestData.post_id)) && Number(manifestData.post_id) > 0) {
    postIdsToTrash.add(Number(manifestData.post_id));
  }

  const selectorCollections = new Set();
  const variableCollections = new Set();
  const manifestSelectorIds = new Set();
  const manifestVariableIds = new Set();
  let manifestExpectedSelCol = null;
  let manifestExpectedVarCol = null;
  let scope = 'strict_prefix';

  if (manifestData) {
    scope = 'manifest';
    const m = manifestData.manifest || {};
    const mCol = m.collection || manifestData.collection;
    const mVCol = m.variables_collection || manifestData.variables_collection || mCol;
    if (mCol && mCol !== 'Default') {
      selectorCollections.add(mCol);
      manifestExpectedSelCol = mCol;
    }
    if (mVCol && mVCol !== 'Default') {
      variableCollections.add(mVCol);
      manifestExpectedVarCol = mVCol;
    }
    for (const s of m.selectors || []) {
      if (s && s.id) manifestSelectorIds.add(s.id);
    }
    for (const v of m.variables || []) {
      if (v && v.id) manifestVariableIds.add(v.id);
    }
  }

  if (hasCollection) {
    if (scope === 'strict_prefix') scope = 'collection';
    selectorCollections.add(opts.collection.trim());
    variableCollections.add(opts.collection.trim());
  }

  // Inspect post trees for every --post-id to enforce skill marker guard and discover page collections
  const inspectedPosts = [];
  for (const postId of postIdsToTrash) {
    let tree = null;
    try {
      tree = await runAbility(cfg, 'oxygen/get-post-tree', { post_id: postId });
    } catch (err) {
      if (!opts.force) {
        throw new Error(`Refused: could not inspect post ${postId} (${err.message}). Pass --force to trash without marker verification.`);
      }
    }
    const marker = tree ? extractSkillMarkerFromTree(tree) : null;
    if (!marker && !opts.force) {
      throw new Error(
        `Refused: post ${postId} has no "${SKILL_MARKER_PREFIX_ATTR}" marker (not created by this skill). Pass --force to trash it anyway.`
      );
    }
    if (marker && prefix && marker.prefix && marker.prefix !== prefix && !opts.force) {
      throw new Error(
        `Refused: post ${postId} belongs to skill prefix "${marker.prefix}", not "${prefix}". Pass --force to override.`
      );
    }
    if (marker) {
      if (!prefix && marker.prefix) prefix = validatePrefix(marker.prefix);
      if (marker.collection && marker.collection !== 'Default') {
        selectorCollections.add(marker.collection);
        variableCollections.add(marker.collection);
        if (scope === 'strict_prefix') scope = 'post_marker_collection';
      }
    }
    inspectedPosts.push({ post_id: postId, marker_prefix: marker ? marker.prefix : null, marker_collection: marker ? marker.collection : null });
  }

  // Resolve target selectors and variables according to scope
  let selectors = [];
  let variables = [];
  const skippedManifestSelectors = [];
  const skippedManifestVariables = [];

  if (scope === 'manifest' || scope === 'post_marker_collection' || scope === 'collection') {
    if (!prefix) {
      throw new Error(
        'Refused: a strict prefix (from --prefix, build.json, or post marker) is required to verify live records before deletion.'
      );
    }
    const byCol = await fetchByCollections(cfg, runAbility, {
      selectorCollections,
      variableCollections,
      prefix,
    });
    selectors.push(...byCol.selectors);
    variables.push(...byCol.variables);

    // Resolve explicit manifest IDs, fetching each live record and requiring it to match prefix (and collection where available)
    if (manifestSelectorIds.size > 0) {
      const existingIds = new Set(selectors.map((s) => s.id));
      const missingIds = [...manifestSelectorIds].filter((id) => !existingIds.has(id));
      if (missingIds.length > 0) {
        const missingIdSet = new Set(missingIds);
        const res = await runAbility(cfg, 'oxygen/get-css-selectors', {
          ids: missingIds,
          include_properties: true,
        });
        const list = Array.isArray(res && res.selectors) ? res.selectors : Array.isArray(res) ? res : [];
        for (const s of list) {
          if (!s || !s.id || !missingIdSet.has(s.id)) continue;
          const prefixOk = selectorMatchesPrefix(s, prefix);
          const colOk = !manifestExpectedSelCol || !s.collection || s.collection === manifestExpectedSelCol;
          if (!prefixOk || !colOk) {
            skippedManifestSelectors.push({
              id: s.id,
              name: s.name || null,
              collection: s.collection || null,
              reason: !prefixOk
                ? `live name "${s.name}" is outside prefix "${prefix}"`
                : `live collection "${s.collection}" does not match "${manifestExpectedSelCol}"`,
            });
            continue;
          }
          selectors.push(s);
        }
      }
    }
    if (manifestVariableIds.size > 0) {
      const existingVIds = new Set(variables.map((v) => v.id));
      const missingVIds = [...manifestVariableIds].filter((id) => !existingVIds.has(id));
      if (missingVIds.length > 0) {
        const missingVIdSet = new Set(missingVIds);
        const res = await runAbility(cfg, 'oxygen/get-css-variables', { ids: missingVIds });
        const list = Array.isArray(res && res.variables) ? res.variables : [];
        for (const v of list) {
          if (!v || !v.id || !missingVIdSet.has(v.id)) continue;
          const prefixOk = variableMatchesPrefix(v, prefix);
          const colOk = !manifestExpectedVarCol || !v.collection || v.collection === manifestExpectedVarCol;
          if (!prefixOk || !colOk) {
            skippedManifestVariables.push({
              id: v.id,
              name: v.cssVariableName ? `--${v.cssVariableName.replace(/^--/, '')}` : null,
              collection: v.collection || null,
              reason: !prefixOk
                ? `live variable "${v.cssVariableName}" is outside prefix "${prefix}"`
                : `live collection "${v.collection}" does not match "${manifestExpectedVarCol}"`,
            });
            continue;
          }
          variables.push(v);
        }
      }
    }
    selectors = dedupeById(selectors);
    variables = dedupeById(variables);
  } else {
    // Strict prefix fallback (no manifest, no marker collection, no --collection)
    if (!prefix) {
      throw new Error('Refused: --prefix is required when no --manifest, --collection, or marked --post-id is provided.');
    }
    const prefixTargets = await fetchStrictPrefixTargets(cfg, runAbility, prefix);
    selectors = prefixTargets.selectors;
    variables = prefixTargets.variables;

    if (!opts.dryRun && !opts.forcePrefix) {
      throw new Error(
        `Refused prefix-only cleanup for "${prefix}" without a manifest or page collection. ` +
          'Pass --manifest <build.json>, --post-id <id>, --collection <name> --prefix <pfx>, or re-run with --force-prefix after reviewing --dry-run.'
      );
    }
  }

  const selectorNames = formatSelectorNames(selectors);
  const variableNames = formatVariableNames(variables);

  if (opts.dryRun) {
    return {
      dry_run: true,
      scope,
      prefix,
      collections: [...selectorCollections],
      ...(scope === 'strict_prefix' && !opts.forcePrefix ? { requires_force_prefix: true } : {}),
      matched_post_ids: Array.from(postIdsToTrash),
      matched_posts: inspectedPosts,
      matched_selectors: selectors.length,
      matched_selector_names: selectorNames,
      matched_variables: variables.length,
      matched_variable_names: variableNames,
      ...(skippedManifestSelectors.length ? { skipped_manifest_selectors: skippedManifestSelectors } : {}),
      ...(skippedManifestVariables.length ? { skipped_manifest_variables: skippedManifestVariables } : {}),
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

  // Re-verify zero leftovers in the exact target scope
  let remainingSelectors = [];
  let remainingVariables = [];
  if (scope === 'manifest' || scope === 'post_marker_collection' || scope === 'collection') {
    const rem = await fetchByCollections(cfg, runAbility, {
      selectorCollections,
      variableCollections,
      prefix,
    });
    remainingSelectors = rem.selectors;
    remainingVariables = rem.variables;
    if (manifestSelectorIds.size > 0 && selectorCollections.size === 0) {
      const res = await runAbility(cfg, 'oxygen/get-css-selectors', { ids: [...manifestSelectorIds] });
      const list = Array.isArray(res && res.selectors) ? res.selectors : Array.isArray(res) ? res : [];
      const matching = list.filter(
        (s) =>
          s &&
          s.id &&
          manifestSelectorIds.has(s.id) &&
          selectorMatchesPrefix(s, prefix) &&
          (!manifestExpectedSelCol || !s.collection || s.collection === manifestExpectedSelCol)
      );
      remainingSelectors = dedupeById([...remainingSelectors, ...matching]);
    }
    if (manifestVariableIds.size > 0 && variableCollections.size === 0) {
      const res = await runAbility(cfg, 'oxygen/get-css-variables', { ids: [...manifestVariableIds] });
      const list = Array.isArray(res && res.variables) ? res.variables : [];
      const matching = list.filter(
        (v) =>
          v &&
          v.id &&
          manifestVariableIds.has(v.id) &&
          variableMatchesPrefix(v, prefix) &&
          (!manifestExpectedVarCol || !v.collection || v.collection === manifestExpectedVarCol)
      );
      remainingVariables = dedupeById([...remainingVariables, ...matching]);
    }
  } else {
    const rem = await fetchStrictPrefixTargets(cfg, runAbility, prefix);
    remainingSelectors = rem.selectors;
    remainingVariables = rem.variables;
  }

  return {
    success: remainingSelectors.length === 0 && remainingVariables.length === 0,
    scope,
    prefix,
    collections: [...selectorCollections],
    trashed_posts: trashedPosts,
    deleted_selectors: deletedSelectors.length,
    deleted_selector_names: selectorNames,
    deleted_variables: deletedVariables.length,
    deleted_variable_names: variableNames,
    remaining_selectors: remainingSelectors.length,
    remaining_variables: remainingVariables.length,
    ...(skippedManifestSelectors.length ? { skipped_manifest_selectors: skippedManifestSelectors } : {}),
    ...(skippedManifestVariables.length ? { skipped_manifest_variables: skippedManifestVariables } : {}),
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
  formatSelectorNames,
  formatVariableNames,
  cleanup,
  usage,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
