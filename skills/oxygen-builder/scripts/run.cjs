#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadConfig, runAbility: defaultRunAbility } = require('./oxy.cjs');
const {
  normalizePrefix,
  convertHtmlToOxygen,
  formatBreakpointRemapWarning,
} = require('./convert.cjs');
const { buildPage } = require('./build.cjs');
const {
  DEFAULT_WIDTHS,
  verifyPages,
  buildCompactVerdict,
} = require('./verify.cjs');

const EXIT_CODES = {
  PASS: 0,
  FAIL: 1,
  INCONCLUSIVE: 2,
  ERROR: 3,
};

function usage() {
  return [
    'Usage:',
    '  node run.cjs <reference.html | url> --prefix <pfx> --title "<Title>" --env-file <env> [options]',
    '  node run.cjs <reference.html | url> --prefix <pfx> --post-id <id> --env-file <env> [options]',
    '',
    'Runs convert -> (optional CSS patch) -> build/rebuild -> verify in one command and prints one JSON result.',
    '',
    'Exit codes:',
    '  0  pass (or built when --no-verify)',
    '  1  fail (verification found blockers or style/pixel/height failures)',
    '  2  inconclusive (live or reference page could not be loaded/verified, e.g. draft URL or HTTP >= 400)',
    '  3  error (invalid CLI flags, missing Playwright/Chromium, conversion/API failure, or runtime crash)',
    '',
    'Options:',
    '  --prefix <pfx>                  Required unique class & variable prefix (e.g. hero-v1-)',
    '  --title <title>                 WordPress page title (required for new pages)',
    '  --post-id <id>                  Rebuild an existing skill-created post instead of creating a new one',
    '  --out <dir>                     Directory for fragment.html, report.json, build.json, verify/ (default: temp dir)',
    '  --breakpoints <json>            Cached oxygen/get-breakpoints JSON (fetched automatically if omitted)',
    '  --mode <auto|preserve|merged>   Conversion mode (default: auto)',
    '  --patch <file.css>              Append CSS patch file into fragment <style> at build time (repeatable)',
    '  --skip-convert                  Skip convert.cjs and rebuild from existing <out>/fragment.html',
    '  --status <status>               Post status: publish|draft|private|pending (default: publish; draft is non-public)',
    '  --post-type <type>              WordPress post type: page|post (default: page)',
    '  --collection <name>             Oxygen CSS selector collection name (default: prefix without trailing "-")',
    '  --variables-collection <name>   Oxygen CSS variables collection name (default: --collection)',
    '  --root-px <n>                   Target root font-size in px (default: 16)',
    '  --opsz <Family=N>               Optional repeatable variable-font opsz pin (none by default)',
    '  --widths <list>                 Comma-separated gate verify widths (default: 1440,1100,900,600,390)',
    '  --extra-widths <list>           Additional strict gate verify widths alongside --widths',
    '  --pixel-threshold <pct>         Max pixel mismatch % at gate widths (default: 2.0)',
    '  --height-threshold <pct>        Max height diff % at gate widths (default: 2.0)',
    '  --no-verify                     Skip verify.cjs after building',
    '  --no-prune-stale                Do not prune unused selectors from this page on --post-id rebuild',
    '  --force                         Allow --post-id rebuild without a matching skill marker on the post',
    '  --force-prefix                  Allow strict prefix stale pruning when no page collection/manifest exists',
    '  --full                          Include full un-truncated verify findings in stdout',
    '  --env-file <path>               Oxygen env file (OXY_URL, OXY_USER, OXY_APP_PASSWORD)',
    '  --insecure                      Allow self-signed TLS certificates (or OXY_INSECURE=1)',
    '  --call-log <path>               Append JSONL API call log entries (or OXY_CALL_LOG)',
    '  -h, --help                      Show this help message',
  ].join('\n');
}

function parseArgs(argv) {
  const opts = {
    input: null,
    prefix: null,
    title: null,
    postId: null,
    outDir: null,
    breakpointsFile: null,
    mode: 'auto',
    patchFiles: [],
    skipConvert: false,
    status: 'publish',
    postType: 'page',
    collection: null,
    variablesCollection: null,
    rootPx: 16,
    opsz: null,
    widths: DEFAULT_WIDTHS.slice(),
    extraWidths: [],
    pixelThresholdPct: 2.0,
    heightThresholdPct: 2.0,
    verify: true,
    pruneStale: true,
    force: false,
    forcePrefix: false,
    full: false,
    envFile: null,
    insecure: false,
    callLog: null,
    help: false,
  };

  const VALUE_OPTIONS = new Set([
    '--prefix', '--title', '--post-id', '--out', '--breakpoints', '--mode',
    '--patch', '--status', '--post-type', '--collection', '--variables-collection', '--root-px',
    '--opsz', '--widths', '--extra-widths', '--pixel-threshold', '--height-threshold',
    '--env-file', '--call-log',
  ]);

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
    if (arg === '--skip-convert') {
      opts.skipConvert = true;
      continue;
    }
    if (arg === '--no-verify') {
      opts.verify = false;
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
    if (arg === '--full') {
      opts.full = true;
      continue;
    }

    let key = arg;
    let val = null;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq !== -1) {
      key = arg.slice(0, eq);
      val = arg.slice(eq + 1);
      if (!VALUE_OPTIONS.has(key)) throw new Error(`Unknown option "${key}"`);
    } else if (arg.startsWith('--')) {
      if (!VALUE_OPTIONS.has(key)) throw new Error(`Unknown option "${key}"`);
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      val = argv[++i];
    } else if (!opts.input) {
      opts.input = arg;
      continue;
    } else {
      throw new Error(`Unexpected argument "${arg}"`);
    }

    switch (key) {
      case '--prefix':
        opts.prefix = val;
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
      case '--out':
        opts.outDir = val;
        break;
      case '--breakpoints':
        opts.breakpointsFile = val;
        break;
      case '--mode':
        if (!['auto', 'preserve', 'merged'].includes(val)) {
          throw new Error(`Invalid --mode "${val}". Expected auto|preserve|merged.`);
        }
        opts.mode = val;
        break;
      case '--patch':
        opts.patchFiles.push(val);
        break;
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
      case '--root-px': {
        const n = Number.parseFloat(val);
        if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid --root-px "${val}"`);
        opts.rootPx = n;
        break;
      }
      case '--opsz': {
        const eqIdx = val.indexOf('=');
        if (eqIdx <= 0) throw new Error(`Invalid --opsz "${val}". Expected Family=Number.`);
        const fam = val.slice(0, eqIdx).trim().toLowerCase();
        const num = Number.parseFloat(val.slice(eqIdx + 1));
        if (!fam || !Number.isFinite(num)) throw new Error(`Invalid --opsz "${val}".`);
        if (!opts.opsz) opts.opsz = {};
        opts.opsz[fam] = num;
        break;
      }
      case '--widths': {
        const ws = val
          .split(',')
          .map((x) => Number.parseInt(x.trim(), 10))
          .filter((n) => Number.isFinite(n) && n > 0);
        if (ws.length === 0) throw new Error(`Invalid --widths "${val}"`);
        opts.widths = ws;
        break;
      }
      case '--extra-widths': {
        const ws = val
          .split(',')
          .map((x) => Number.parseInt(x.trim(), 10))
          .filter((n) => Number.isFinite(n) && n > 0);
        if (ws.length === 0) throw new Error(`Invalid --extra-widths "${val}"`);
        opts.extraWidths.push(...ws);
        break;
      }
      case '--pixel-threshold': {
        const n = Number.parseFloat(val);
        if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`Invalid --pixel-threshold "${val}"`);
        opts.pixelThresholdPct = n;
        break;
      }
      case '--height-threshold': {
        const n = Number.parseFloat(val);
        if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`Invalid --height-threshold "${val}"`);
        opts.heightThresholdPct = n;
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

function exitCodeForVerdict(verdict) {
  if (verdict === 'pass' || verdict === 'built') return EXIT_CODES.PASS;
  if (verdict === 'fail') return EXIT_CODES.FAIL;
  if (verdict === 'inconclusive') return EXIT_CODES.INCONCLUSIVE;
  return EXIT_CODES.ERROR;
}

async function runPipeline(opts) {
  const started = Date.now();
  const runAbility = opts.runAbility || defaultRunAbility;
  const convertFn = opts.convertFn || convertHtmlToOxygen;
  const buildFn = opts.buildFn || buildPage;
  const verifyFn = opts.verifyFn || verifyPages;

  if (!opts.input && !opts.skipConvert) {
    throw new Error('Missing reference HTML path or URL.');
  }
  if (!opts.input && opts.verify) {
    throw new Error('Reference HTML path or URL is required unless --no-verify is set.');
  }
  if (!opts.postId && !opts.title) {
    throw new Error('Either --title "<Page Title>" (new page) or --post-id <id> (rebuild) is required.');
  }
  if (opts.skipConvert && !opts.outDir) {
    throw new Error('--skip-convert requires --out <dir> pointing to an existing convert directory.');
  }
  const prefix = opts.prefix ? normalizePrefix(opts.prefix) : null;
  if (!opts.skipConvert && !prefix) {
    throw new Error('--prefix is required (e.g. --prefix hero-v1-).');
  }

  const outDir = opts.outDir
    ? path.resolve(opts.outDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'oxy-run-'));
  fs.mkdirSync(outDir, { recursive: true });

  const cfg = opts.cfg || loadConfig(opts);

  if (opts.status !== 'publish' && opts.verify) {
    console.error(`Note: --status ${opts.status} creates a non-public page; live verification will likely return inconclusive unless you pass --no-verify.`);
  }

  // 1. Breakpoints
  let bpFile = opts.breakpointsFile ? path.resolve(opts.breakpointsFile) : null;
  if (!opts.skipConvert && !bpFile) {
    bpFile = path.join(outDir, 'breakpoints.json');
    const bpData = await runAbility(cfg, 'oxygen/get-breakpoints', {});
    fs.writeFileSync(bpFile, `${JSON.stringify(bpData, null, 2)}\n`, 'utf8');
  }

  // 2. Convert
  let convertReport = null;
  const reportPath = path.join(outDir, 'report.json');
  if (!opts.skipConvert) {
    const conv = await convertFn({
      input: opts.input,
      prefix,
      out: outDir,
      breakpointsFile: bpFile,
      mode: opts.mode,
      collection: opts.collection,
      variablesCollection: opts.variablesCollection,
      rootPx: opts.rootPx,
      opsz: opts.opsz || undefined,
      insecure: opts.insecure,
    });
    convertReport = conv.report;
    for (const r of convertReport.breakpoint_remaps || []) {
      console.error(formatBreakpointRemapWarning(r));
    }
    for (const asset of convertReport.local_assets || []) {
      console.error(`Warning: local relative asset "${asset.url}" (${asset.context}) will not load on WordPress; use an absolute URL or data URI.`);
    }
  } else if (fs.existsSync(reportPath)) {
    convertReport = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  }

  // 3. Build / rebuild
  const buildOutPath = path.join(outDir, 'build.json');
  let buildResult;
  try {
    buildResult = await buildFn({
      inputPath: outDir,
      title: opts.title,
      postId: opts.postId,
      status: opts.status,
      postType: opts.postType,
      collection: opts.collection,
      variablesCollection: opts.variablesCollection,
      prefix: prefix || (convertReport && convertReport.prefix) || null,
      patchFiles: opts.patchFiles || [],
      pruneStale: opts.pruneStale,
      force: opts.force,
      forcePrefix: opts.forcePrefix,
      outPath: buildOutPath,
      envFile: opts.envFile,
      cfg,
      runAbility,
      insecure: cfg.insecure,
      callLog: cfg.callLog,
    });
  } catch (err) {
    if (err && err.jsonOutput) {
      const errResult = {
        ...err.jsonOutput,
        verdict: 'error',
        error: err.message,
        mode: (convertReport && convertReport.mode) || null,
        out_dir: outDir,
        elapsed_ms: Date.now() - started,
      };
      return { result: errResult, convertReport, buildResult: null, verifyFull: null };
    }
    throw err;
  }

  const remaps = (convertReport && convertReport.breakpoint_remaps) || buildResult.breakpoint_remaps || [];
  const notes = (convertReport && convertReport.non_native_notes) || buildResult.non_native_notes || [];
  const removedActive = (convertReport && convertReport.removed_active_content) || buildResult.removed_active_content || [];
  const localAssets = (convertReport && convertReport.local_assets) || buildResult.local_assets || [];

  // 4. Verify (always preserve post_id and url in the returned result even if verification throws!)
  let verifyFull = null;
  let verifyCompact = null;
  let verifyError = null;
  if (opts.verify) {
    try {
      if (!buildResult.url) {
        throw new Error(`Build succeeded (post_id=${buildResult.post_id}) but returned no public URL to verify.`);
      }
      const verifyOutDir = path.join(outDir, 'verify');
      verifyFull = await verifyFn({
        reference: opts.input,
        live: buildResult.url,
        widths: opts.widths,
        extraWidths: opts.extraWidths,
        reportPath: fs.existsSync(reportPath) ? reportPath : null,
        pixelThresholdPct: opts.pixelThresholdPct,
        heightThresholdPct: opts.heightThresholdPct,
        rootSelector: null,
        hideSelectors: ['.oxygen-built-with-badge', '.oxy-skip-link'],
        insecure: cfg.insecure,
        offline: false,
        outDir: verifyOutDir,
      });
      verifyCompact = buildCompactVerdict(verifyFull);
    } catch (err) {
      verifyError = err && err.message ? err.message : String(err);
    }
  }

  const verdict = verifyError ? 'error' : verifyFull ? verifyFull.verdict : 'built';

  const result = {
    verdict,
    ...(verifyError ? { error: verifyError } : {}),
    ...(verifyFull && verifyFull.reason ? { reason: verifyFull.reason } : {}),
    post_id: buildResult.post_id,
    url: buildResult.url,
    status: buildResult.status,
    prefix: buildResult.prefix,
    collection: buildResult.collection,
    mode: (convertReport && convertReport.mode) || null,
    out_dir: outDir,
    elapsed_ms: Date.now() - started,
    ...(verifyFull
      ? {
          summary: verifyFull.summary,
          widths: opts.full ? verifyFull.widths : verifyCompact.widths,
          ...(verifyCompact && verifyCompact.truncated_widths ? { truncated_widths: verifyCompact.truncated_widths } : {}),
          ...(verifyCompact && verifyCompact.probed_breakpoints ? { probed_breakpoints: verifyCompact.probed_breakpoints } : {}),
          findings: opts.full ? verifyFull.findings : verifyCompact.findings,
          truncated_findings: opts.full ? 0 : verifyCompact.truncated_findings,
        }
      : {}),
    ...(remaps.length ? { breakpoint_remaps: remaps } : {}),
    ...(removedActive.length ? { removed_active_content: removedActive } : {}),
    ...(localAssets.length ? { local_assets: localAssets } : {}),
    ...(notes.length ? { non_native_notes: notes } : {}),
    ...(buildResult.warnings && buildResult.warnings.length ? { build_warnings: buildResult.warnings } : {}),
    ...(buildResult.applied_patches && buildResult.applied_patches.length
      ? { applied_patches: buildResult.applied_patches }
      : {}),
  };

  return { result, convertReport, buildResult, verifyFull };
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.error(usage());
    process.exit(EXIT_CODES.PASS);
  }
  const { result } = await runPipeline(opts);
  if (result.verdict === 'error' && result.error) {
    console.error(result.error);
  }
  console.log(JSON.stringify(result, null, opts.full ? 2 : 0));
  process.exit(exitCodeForVerdict(result.verdict));
}

module.exports = {
  EXIT_CODES,
  exitCodeForVerdict,
  parseArgs,
  runPipeline,
  usage,
};

if (require.main === module) {
  main().catch((err) => {
    const msg = err && err.message ? err.message.split(/\r?\n/)[0] : String(err);
    console.error(msg);
    process.exit(EXIT_CODES.ERROR);
  });
}
