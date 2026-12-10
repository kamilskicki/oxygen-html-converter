#!/usr/bin/env node
'use strict';

/**
 * Poll open `[CSS-*]` PRs on kamilskicki/oxygen-html-converter, check out each
 * peer PR head read-only into an isolated temp directory, run the 500-page CSS
 * budget scale proof on it, and emit a combined multi-branch Markdown scoreboard.
 *
 * Never modifies or pushes to any peer branch.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { runBudgetBenchmark } = require('./run.cjs');
const { buildCostModel } = require('./cost-model.cjs');
const { renderScoreboardMarkdown } = require('./scoreboard.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_GH_REPO = 'kamilskicki/oxygen-html-converter';

function listPeerPrs(ghRepo) {
  const raw = execFileSync(
    'gh',
    [
      'pr',
      'list',
      '-R',
      ghRepo,
      '--state',
      'open',
      '--json',
      'number,title,headRefName,headRefOid,isDraft',
    ],
    { encoding: 'utf8' }
  );
  const all = JSON.parse(raw);
  return all.filter(
    (pr) =>
      /^\[CSS-[ABC]\]/i.test(pr.title || '') ||
      /^css-[abc]\//i.test(pr.headRefName || '')
  );
}

function checkoutReadOnly(repoRoot, ref, destDir) {
  execFileSync('git', ['-C', repoRoot, 'fetch', 'origin', ref], { stdio: 'inherit' });
  const sha = execFileSync('git', ['-C', repoRoot, 'rev-parse', 'FETCH_HEAD'], {
    encoding: 'utf8',
  }).trim();
  fs.mkdirSync(destDir, { recursive: true });
  // Export clean detached snapshot via git archive (never mutates main worktree or branches)
  const tarBuf = execFileSync('git', ['-C', repoRoot, 'archive', '--format=tar', sha], {
    maxBuffer: 200 * 1024 * 1024,
  });
  execFileSync('tar', ['-xf', '-', '-C', destDir], { input: tarBuf });
  // Symlink node_modules and vendor if present in harness repo so compiler + PHP work immediately
  for (const dep of ['node_modules', 'vendor']) {
    const src = path.join(repoRoot, dep);
    const dst = path.join(destDir, dep);
    if (fs.existsSync(src) && !fs.existsSync(dst)) {
      fs.symlinkSync(src, dst);
    }
  }
  return sha;
}

async function main() {
  const argv = process.argv.slice(2);
  let ghRepo = DEFAULT_GH_REPO;
  let scale = 500;
  let checkpoints = [10, 42, 50, 58, 100, 250, 500];
  let masterReportPath = path.join(__dirname, 'results', 'master-500.json');
  let outDir = path.join(__dirname, 'results');

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--gh-repo' && argv[i + 1]) ghRepo = argv[++i];
    else if (a === '--scale' && argv[i + 1]) scale = parseInt(argv[++i], 10);
    else if (a === '--master' && argv[i + 1]) masterReportPath = path.resolve(argv[++i]);
    else if (a === '--out-dir' && argv[i + 1]) outDir = path.resolve(argv[++i]);
  }

  const prs = listPeerPrs(ghRepo);
  console.log(`[compare-prs] Found ${prs.length} open peer CSS-* PR(s) in ${ghRepo}.`);

  const reports = [];
  let calibration = null;
  let expansion = 1.0;

  if (fs.existsSync(masterReportPath)) {
    const masterRep = JSON.parse(fs.readFileSync(masterReportPath, 'utf8'));
    reports.push(masterRep);
    calibration = masterRep.liveCalibration || null;
    expansion = masterRep.calibration?.oxygenExpansionFactor || 1.0;
  }

  const peerMap = {};
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'ohc-peer-eval-'));

  try {
    for (const pr of prs) {
      const slug = pr.headRefName.replace(/[^a-zA-Z0-9_-]+/g, '_');
      const checkoutDir = path.join(tmpBase, `pr-${pr.number}-${slug}`);
      console.log(`[compare-prs] Exporting PR #${pr.number} (${pr.title}, ${pr.headRefName}) read-only...`);
      const sha = checkoutReadOnly(REPO_ROOT, pr.headRefName, checkoutDir);
      // Rebuild compiler bundle if source changed and compiler bundle needs refresh
      if (fs.existsSync(path.join(checkoutDir, 'bin', 'build-compiler.cjs'))) {
        try {
          execFileSync(process.execPath, [path.join(checkoutDir, 'bin', 'build-compiler.cjs')], {
            cwd: checkoutDir,
            stdio: 'ignore',
          });
        } catch {
          // keep committed bundle
        }
      }

      const label = `${pr.headRefName} (#${pr.number})`;
      const rep = await runBudgetBenchmark({
        repo: checkoutDir,
        label,
        scale,
        checkpoints,
        seed: 20261210,
        offline: false,
        includeBench: true,
        concurrency: 4,
        sampleSize: 24,
        measure4gFcp: true,
        withFidelity: false,
        oxygenDir: null,
        calibration: expansion,
        cacheDir: null,
      });
      rep.meta.commit = sha;
      rep.meta.shortCommit = sha.slice(0, 7);
      rep.meta.prNumber = pr.number;
      rep.meta.prTitle = pr.title;

      const jsonPath = path.join(outDir, `pr-${pr.number}-${slug}-${scale}.json`);
      fs.writeFileSync(jsonPath, JSON.stringify(rep, null, 2) + '\n', 'utf8');
      reports.push(rep);

      if (/css-a/i.test(pr.headRefName) || /\[CSS-A\]/i.test(pr.title)) peerMap['css-a'] = rep;
      if (/css-b/i.test(pr.headRefName) || /\[CSS-B\]/i.test(pr.title)) peerMap['css-b'] = rep;
      if (/css-c/i.test(pr.headRefName) || /\[CSS-C\]/i.test(pr.title)) peerMap['css-c'] = rep;
    }
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }

  if (reports.length > 0) {
    const costModel = buildCostModel(reports[0], {
      oxygenExpansionFactor: expansion,
      peerReports: peerMap,
    });
    const md = renderScoreboardMarkdown(reports, {
      costModel,
      liveCalibration: calibration,
      title: 'CSS Budget Multi-Branch Comparison Scoreboard',
    });
    const outMd = path.join(outDir, 'comparison-scoreboard.md');
    fs.writeFileSync(outMd, md, 'utf8');
    console.log(`[compare-prs] Wrote combined scoreboard to ${outMd}`);
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
