'use strict';

function fmtBytes(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (Math.abs(v) >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(2)} MB`;
  if (Math.abs(v) >= 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${Math.round(v)} B`;
}

function fmtNum(n, digits = 0) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtPct(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  return `${Number(n).toFixed(1)}%`;
}

function fmtRatio(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  return `${Number(n).toFixed(2)}×`;
}

function fmtMs(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  return `${Number(n).toFixed(1)} ms`;
}

/**
 * Render an ASCII bar chart for scale curves (useful in terminal & GitHub PR markdown).
 *
 * @param {string} title
 * @param {Array<{ label: string, value: number }>} rows
 * @param {(v: number) => string} [formatter]
 */
function renderAsciiBars(title, rows, formatter = fmtBytes) {
  const maxVal = Math.max(1, ...rows.map((r) => Number(r.value) || 0));
  const labelWidth = Math.max(8, ...rows.map((r) => String(r.label).length));
  const barWidth = 36;
  const lines = [title, ''];
  for (const row of rows) {
    const val = Number(row.value) || 0;
    const filled = Math.max(0, Math.round((val / maxVal) * barWidth));
    const bar = '█'.repeat(filled) + '░'.repeat(barWidth - filled);
    lines.push(`${String(row.label).padEnd(labelWidth)} | ${bar} ${formatter(val)}`);
  }
  return '```text\n' + lines.join('\n') + '\n```';
}

/**
 * Render a markdown scoreboard comparing one or more run reports (branches/commits).
 *
 * @param {Array<object>} reports
 * @param {{ costModel?: object|null, liveCalibration?: object|null, title?: string }} [opts]
 * @returns {string}
 */
function renderScoreboardMarkdown(reports, opts = {}) {
  const list = Array.isArray(reports) ? reports : [reports];
  if (list.length === 0) {
    return '# CSS Budget Scoreboard\n\nNo reports supplied.\n';
  }

  const lines = [];
  lines.push(`# ${opts.title || 'CSS Budget Scoreboard'}`);
  lines.push('');
  lines.push(
    `**Target (at 500 imported pages):** CSS bytes shipped per page view **≤ 1.00×** original HTML page's own CSS, and Chromium unused-CSS share **≤ 20.0%**.`
  );
  lines.push('');

  // 1. Headline comparison at each report's highest checkpoint
  lines.push('## 1. Branch / Commit Comparison (Highest Checkpoint)');
  lines.push('');
  lines.push(
    '| Label / Branch | Commit | Pages (N) | `selectors.css` (raw / gz) | Mean `post-*.css` | Per-View CSS (raw / gz) | Source CSS (mean) | Ratio vs Source (target ≤ 1.00×) | Unused CSS % (target ≤ 20%) | Global Selectors (`.ohc-*` cls) | Blocking CSS | FCP local / 4G | Fidelity (offline / visual) |'
  );
  lines.push(
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|'
  );

  for (const rep of list) {
    const cps = Object.values(rep.checkpoints || {}).sort((a, b) => a.pageCount - b.pageCount);
    const last = cps[cps.length - 1];
    if (!last) continue;
    const b = last.browser || {};
    const label = rep.meta?.label || rep.meta?.branch || 'unknown';
    const commit = (rep.meta?.commit || 'unknown').slice(0, 7);
    const ratio = last.ratioToSourceCss;
    const unused = b.importedCssUnusedPctMean;
    const ratioMark = ratio !== null && ratio !== undefined ? (ratio <= 1.0 ? 'PASS' : 'FAIL') : '—';
    const unusedMark = unused !== null && unused !== undefined ? (unused <= 20.0 ? 'PASS' : 'FAIL') : '—';
    const fidParts = [];
    if (rep.fidelity?.computed) {
      fidParts.push(`comp ${rep.fidelity.computed.passed}/${rep.fidelity.computed.total}`);
    }
    if (rep.fidelity?.visual) {
      fidParts.push(`vis ${rep.fidelity.visual.passed}/${rep.fidelity.visual.total}`);
    }
    const fidStr = fidParts.length ? fidParts.join(', ') : 'not run';

    lines.push(
      `| \`${label}\` | \`${commit}\` | ${last.pageCount} | ${fmtBytes(last.selectorsCssBytes)} / ${fmtBytes(last.selectorsCssGzipBytes)} | ${fmtBytes(last.postCssMeanBytes)} | ${fmtBytes(last.totalCssPerViewMeanBytes)} / ${fmtBytes(last.totalCssPerViewMeanGzipBytes)} | ${fmtBytes(last.sourceCssMeanBytes)} | ${fmtRatio(ratio)} (${ratioMark}) | ${fmtPct(unused)} (${unusedMark}) | ${fmtNum(last.totalGlobalSelectors)} (${fmtNum(last.classSelectors)}) | ${b.renderBlockingStylesheetsMean ?? '—'} | ${fmtMs(b.fcpLocalMedianMs)} / ${fmtMs(b.fcpFast4gMedianMs)} | ${fidStr} |`
    );
  }
  lines.push('');

  // 2. Scale curve for each report
  for (const rep of list) {
    const label = rep.meta?.label || rep.meta?.branch || 'run';
    const commit = (rep.meta?.commit || 'unknown').slice(0, 7);
    const cps = Object.values(rep.checkpoints || {}).sort((a, b) => a.pageCount - b.pageCount);
    lines.push(`## 2. Scale Curve — \`${label}\` (\`${commit}\`, engine: \`${rep.simulation?.oxygenCssEngine || 'unknown'}\`)`);
    lines.push('');
    lines.push(
      '| Pages (N) | `selectors.css` | `selectors.css` (gz) | Mean `post-*.css` | Per-View CSS | Ratio vs Source | Unused CSS % | Global Selectors | Class Refs / Reuses | Dup Selectors (Waste) | Refcount=1 Bytes | Refcount≥2 Bytes | FCP 4G |'
    );
    lines.push(
      '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
    );
    for (const c of cps) {
      const b = c.browser || {};
      lines.push(
        `| ${c.pageCount} | ${fmtBytes(c.selectorsCssBytes)} | ${fmtBytes(c.selectorsCssGzipBytes)} | ${fmtBytes(c.postCssMeanBytes)} | ${fmtBytes(c.totalCssPerViewMeanBytes)} | ${fmtRatio(c.ratioToSourceCss)} | ${fmtPct(b.importedCssUnusedPctMean)} | ${fmtNum(c.totalGlobalSelectors)} | ${fmtNum(c.totalClassRefs)} / ${fmtNum(c.crossPageReuses)} | ${fmtNum(c.duplicateSelectorCount)} (${fmtBytes(c.duplicateSelectorBytes)}) | ${fmtBytes(c.refCount1Bytes)} | ${fmtBytes(c.refCount2PlusBytes)} | ${fmtMs(b.fcpFast4gMedianMs)} |`
      );
    }
    lines.push('');

    if (cps.length >= 2) {
      lines.push(
        renderAsciiBars(
          `Site-wide selectors.css growth — ${label}`,
          cps.map((c) => ({ label: `N=${c.pageCount}`, value: c.selectorsCssBytes }))
        )
      );
      lines.push('');
    }
  }

  // 3. Live calibration section if present
  const cal = opts.liveCalibration || list[0]?.liveCalibration || null;
  if (cal) {
    lines.push('## 3. Live Oxygen 6.2.3 Calibration (`oxytest.lab`)');
    lines.push('');
    lines.push(
      '| Metric | Offline Simulated | Live Oxygen 6.2.3 | Ratio (Live / Offline) |'
    );
    lines.push('|---|---:|---:|---:|');
    lines.push(
      `| Pages imported | ${cal.offlinePages} | ${cal.livePages} | — |`
    );
    lines.push(
      `| \`selectors.css\` bytes | ${fmtBytes(cal.offlineSelectorsCssBytes)} | ${fmtBytes(cal.liveSelectorsCssBytes)} | ${fmtRatio(cal.oxygenExpansionFactor)} |`
    );
    lines.push(
      `| Mean \`post-*.css\` bytes | ${fmtBytes(cal.offlinePostCssMeanBytes)} | ${fmtBytes(cal.livePostCssMeanBytes)} | ${cal.offlinePostCssMeanBytes > 0 ? fmtRatio(cal.livePostCssMeanBytes / cal.offlinePostCssMeanBytes) : '—'} |`
    );
    lines.push(
      `| Global Oxygen selectors | ${fmtNum(cal.offlineGlobalSelectors)} | ${fmtNum(cal.liveGlobalSelectors)} | ${cal.offlineGlobalSelectors > 0 ? fmtRatio(cal.liveGlobalSelectors / cal.offlineGlobalSelectors) : '—'} |`
    );
    lines.push(
      `| Chromium unused CSS % (mean) | ${fmtPct(cal.offlineUnusedPct)} | ${fmtPct(cal.liveUnusedPct)} | — |`
    );
    lines.push(
      `| Render-blocking stylesheets | ${cal.offlineRenderBlocking ?? '—'} | ${cal.liveRenderBlocking ?? '—'} | — |`
    );
    lines.push(
      `| Live median FCP | ${fmtMs(cal.offlineFcpMs)} | ${fmtMs(cal.liveFcpMs)} | — |`
    );
    lines.push('');
  }

  // 4. Cost model & crossovers if present
  const model = opts.costModel || list[0]?.costModel || null;
  if (model && model.curves) {
    lines.push('## 4. Calibrated Cost Model — Bytes per Page View vs Page Count');
    lines.push('');
    const ns = model.pageCounts || [1, 10, 50, 100, 250, 500];
    lines.push(
      `Fitted parameters: Oxygen 6.2.3 expansion factor = **${model.params.oxygenExpansionFactor}×**, mean original page CSS = **${fmtBytes(model.params.meanSourceCssBytes)}**, mean compiled single-page CSS = **${fmtBytes(model.params.meanPageOwnCompiledBytes)}**, active desktop CSS = **${fmtBytes(model.params.meanUsedCssBytes)}** (${(model.params.intrinsicActiveShare * 100).toFixed(1)}% of page CSS).`
    );
    lines.push('');
    lines.push(
      `- **master:** \`selectors.css(N) = ${model.params.masterFit.a} * N^${model.params.masterFit.b}\` (R² = ${model.params.masterFit.r2})`
    );
    lines.push(
      `- **shared (CSS-A canonical dedup):** \`selectors.css(N) = ${model.params.sharedFit.a} * N^${model.params.sharedFit.b}\` (R² = ${model.params.sharedFit.r2})`
    );
    lines.push(
      `- **local (CSS-B pure per-page):** \`selectors.css(N) = 0 B\`, \`post(N) = ${fmtBytes(model.params.meanPageOwnCompiledBytes)}\` (O(1) per page view)`
    );
    lines.push(
      `- **combined (placement contract refcount≥2):** \`selectors.css(N) = ${model.params.placementSharedFit.a} * N^${model.params.placementSharedFit.b}\` (R² = ${model.params.placementSharedFit.r2}) + \`post = ${fmtBytes(model.params.meanPlacementLocalBytes)}\``
    );
    lines.push(
      `- **combined-promoted (selective site-wide chrome promotion):** bounded global design-system core + page-local ` + '`post-<id>.css`'
    );
    lines.push('');

    lines.push(
      `| Strategy | ${ns.map((n) => `N=${n}`).join(' | ')} | N=500 Ratio vs Source | N=500 Unused % |`
    );
    lines.push(
      `|---|${ns.map(() => '---:').join('|')}|---:|---:|`
    );
    for (const strat of Object.keys(model.curves)) {
      const pts = model.curves[strat];
      const last = pts[pts.length - 1];
      lines.push(
        `| \`${strat}\` | ${pts.map((p) => fmtBytes(p.totalBytesPerView)).join(' | ')} | ${fmtRatio(last.ratioToSourceCss)} (${last.meetsSizeTarget ? 'PASS' : 'FAIL'}) | ${fmtPct(last.unusedPct)} (${last.meetsUnusedTarget ? 'PASS' : 'FAIL'}) |`
      );
    }
    lines.push('');

    if (model.crossovers) {
      const cx = model.crossovers;
      lines.push('### Crossover Points');
      lines.push('');
      lines.push(`- **master** exceeds 1.00× original page CSS at **N = ${cx.masterExceedsSourceCssAtN ?? 'never'}** pages (and >20% unused CSS at **N = ${cx.masterExceeds20PctUnusedAtN ?? 'never'}**).`);
      lines.push(`- **shared (CSS-A alone)** exceeds 1.00× original page CSS at **N = ${cx.sharedExceedsSourceCssAtN ?? 'never'}** pages (and >20% unused CSS at **N = ${cx.sharedExceeds20PctUnusedAtN ?? 'never'}**).`);
      lines.push(`- **local (CSS-B)** beats **master** starting at **N = ${cx.localBeatsMasterAtN ?? 'never'}** pages, and beats **shared (CSS-A)** starting at **N = ${cx.localBeatsSharedAtN ?? 'never'}** pages.`);
      lines.push(`- **combined (strict refcount≥2)** exceeds 1.00× original CSS at **N = ${cx.combinedRef2ExceedsSourceCssAtN ?? 'never'}** pages (and >20% unused at **N = ${cx.combinedRef2Exceeds20PctUnusedAtN ?? 'never'}**); pure **local** beats strict refcount≥2 on single-view bytes starting at **N = ${cx.localBeatsCombinedRef2SingleViewAtN ?? 'never'}** pages.`);
      lines.push(`- **Selective promotion (\`combined-promoted\`)** beats pure **local** on HTTP-cached amortized session transfer at **K ≥ ${cx.sessionDepthWhereSelectivePromotionBeatsLocalAt500 ?? 'N/A'}** page views per visit.`);
      lines.push('');
    }
  }

  return lines.join('\n') + '\n';
}

module.exports = {
  fmtBytes,
  fmtNum,
  fmtPct,
  fmtRatio,
  fmtMs,
  renderAsciiBars,
  renderScoreboardMarkdown,
};
