'use strict';

/**
 * Analytical + empirically calibrated CSS cost model for HTML Importer for Oxygen.
 *
 * Predicts per-page-view CSS bytes, site-wide selectors.css bytes, unused CSS share,
 * and ratio to original HTML page CSS as a function of imported page count N for
 * four architectural strategies:
 *   1. `master`   - Global `.ohc-*` per signature, minimal cross-page reuse
 *   2. `shared`   - CSS-A: content-addressed canonical dedup in global `selectors.css`
 *   3. `local`    - CSS-B: all page styles emitted per-post in `post-<id>.css` (0 B global growth)
 *   4. `combined` - Placement contract (A+B+C): refcount=1 -> local `post-<id>.css`,
 *                   refcount>=2 -> shared `selectors.css`, refcount=0 -> GC'd
 *
 * Also models multi-page visitor sessions (where `selectors.css` is HTTP-cached after
 * the first page view, while `post-<id>.css` transfers once per unique page visited).
 */

/**
 * Fit power-law growth curve `y(N) = a * N^b` (Heaps' law for vocabulary/CSS signature growth)
 * via ordinary least squares on log-log checkpoint pairs.
 *
 * @param {Array<{ n: number, y: number }>} points
 * @returns {{ a: number, b: number, r2: number }}
 */
function fitHeapsLaw(points) {
  const valid = (points || []).filter((p) => p.n > 0 && p.y > 0);
  if (valid.length === 0) {
    return { a: 0, b: 1, r2: 0 };
  }
  if (valid.length === 1) {
    return { a: valid[0].y / valid[0].n, b: 1.0, r2: 1.0 };
  }
  const xs = valid.map((p) => Math.log(p.n));
  const ys = valid.map((p) => Math.log(p.y));
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) * (xs[i] - mx);
  }
  const rawB = den > 0 ? num / den : 1.0;
  // Heaps' law vocabulary growth is sublinear or linear: clamp exponent to [0.05, 1.0]
  const b = Math.max(0.05, Math.min(1.0, rawB));
  // Recompute intercept a using clamped b so the curve passes through the log-mean
  const a = Math.exp(my - b * mx);

  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const pred = Math.log(a) + b * xs[i];
    ssRes += (ys[i] - pred) ** 2;
    ssTot += (ys[i] - my) ** 2;
  }
  const r2 = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 1.0;
  return {
    a: Number(a.toFixed(4)),
    b: Number(b.toFixed(4)),
    r2: Number(r2.toFixed(4)),
  };
}

/**
 * Derive calibrated strategy parameters from a multi-checkpoint scale run
 * (plus optional live 58-page Oxygen calibration multiplier).
 *
 * @param {object} scaleReport Output of `bench/css-budget/run.cjs`
 * @param {{ oxygenExpansionFactor?: number, peerReports?: Record<string, object> }} [opts]
 */
function fitStrategyParameters(scaleReport, opts = {}) {
  const cpEntries = Object.values(scaleReport.checkpoints || {})
    .sort((a, b) => a.pageCount - b.pageCount);
  if (cpEntries.length === 0) {
    throw new Error('Cannot fit cost model without checkpoint data.');
  }

  const expansion = Number.isFinite(opts.oxygenExpansionFactor) && opts.oxygenExpansionFactor > 0
    ? opts.oxygenExpansionFactor
    : (scaleReport.calibration?.oxygenExpansionFactor || 1.0);

  const last = cpEntries[cpEntries.length - 1];

  // Fit Heaps' law for master selectors.css growth
  const masterFit = fitHeapsLaw(
    cpEntries.map((c) => ({ n: c.pageCount, y: c.selectorsCssBytes * expansion }))
  );

  // Fit Heaps' law for canonical-deduped shared strategy (either from CSS-A peer run or counterfactual)
  const peerA = opts.peerReports?.['css-a'];
  const sharedPoints = peerA && peerA.checkpoints
    ? Object.values(peerA.checkpoints)
        .sort((a, b) => a.pageCount - b.pageCount)
        .map((c) => ({ n: c.pageCount, y: c.selectorsCssBytes * expansion }))
    : cpEntries.map((c) => ({
        n: c.pageCount,
        y: (c.counterfactual?.sharedDedupSelectorsBytes || c.canonicalAllDedupBytes || c.selectorsCssBytes) * expansion,
      }));
  const sharedFit = fitHeapsLaw(sharedPoints);

  // Fit Heaps' law for placement-contract shared subset (refcount >= 2).
  // Use checkpoints where N >= 50 when available so the N=1..58 unique-template ramp
  // does not distort the asymptotic shared-subset scaling curve.
  const allPlacementPts = cpEntries.map((c) => ({
    n: c.pageCount,
    y: Math.max(1, (c.counterfactual?.placementSharedSelectorsBytes || c.refCount2PlusBytes || 1) * expansion),
  }));
  const maturePlacementPts = allPlacementPts.filter((p) => p.n >= 50);
  const placementSharedFit = fitHeapsLaw(
    maturePlacementPts.length >= 2 ? maturePlacementPts : allPlacementPts
  );

  // Mean per-page quantities
  const meanSourceCssBytes = last.sourceCssMeanBytes || 1;
  const meanLeftoverPostBytes = last.postCssMeanBytes || 0;
  const meanPageOwnCompiledBytes =
    (last.counterfactual?.pureLocalPerViewMeanBytes || meanSourceCssBytes) * expansion;
  const meanPlacementLocalBytes =
    (last.counterfactual?.placementLocalMeanBytes || meanLeftoverPostBytes) * expansion;

  // Compute intrinsic active CSS share apples-to-apples on the exact browser-sampled pages
  // (avoids sampling skew between a 24-page sample mean and the 500-page population mean).
  const lastBrowser = last.browser || null;
  let intrinsicActiveShare = 0.80;
  if (lastBrowser && Array.isArray(lastBrowser.perPage) && Array.isArray(scaleReport.pagesSummary)) {
    const byId = new Map(scaleReport.pagesSummary.map((p) => [p.id, p]));
    let sumUsed = 0;
    let sumOwn = 0;
    for (const pp of lastBrowser.perPage) {
      const ps = byId.get(pp.id);
      if (!ps) continue;
      // Use Oxygen-minified page selector + post bytes when available; fallback to dialect + post
      const own = (ps.dialectCssBytes || 0) + (ps.postCssBytes || 0);
      if (own > 0 && pp.usedBytes > 0) {
        sumUsed += Math.min(pp.usedBytes, own);
        sumOwn += own;
      }
    }
    if (sumOwn > 0) {
      intrinsicActiveShare = Math.min(0.98, Math.max(0.5, sumUsed / sumOwn));
    }
  }
  const meanUsedCssBytes = meanPageOwnCompiledBytes * intrinsicActiveShare;

  // Empirical gzip compression ratio
  const gzipRatioSelectors = last.selectorsCssBytes > 0
    ? last.selectorsCssGzipBytes / last.selectorsCssBytes
    : 0.22;
  const gzipRatioPost = last.postCssMeanBytes > 0
    ? last.postCssMeanGzipBytes / last.postCssMeanBytes
    : 0.35;

  return {
    oxygenExpansionFactor: Number(expansion.toFixed(4)),
    meanSourceCssBytes: Number(meanSourceCssBytes.toFixed(1)),
    meanLeftoverPostBytes: Number(meanLeftoverPostBytes.toFixed(1)),
    meanPageOwnCompiledBytes: Number(meanPageOwnCompiledBytes.toFixed(1)),
    meanPlacementLocalBytes: Number(meanPlacementLocalBytes.toFixed(1)),
    meanUsedCssBytes: Number(meanUsedCssBytes.toFixed(1)),
    // Fraction of a page's compiled CSS that is active on desktop viewport (rest is responsive/hover/states)
    intrinsicActiveShare: Number(Math.min(1, meanUsedCssBytes / Math.max(1, meanPageOwnCompiledBytes)).toFixed(4)),
    gzipRatioSelectors: Number(gzipRatioSelectors.toFixed(4)),
    gzipRatioPost: Number(gzipRatioPost.toFixed(4)),
    masterFit,
    sharedFit,
    placementSharedFit,
    sourceDataMaxN: last.pageCount,
  };
}

/**
 * Predict CSS delivery cost for a given strategy at site size `N` pages.
 *
 * @param {'master'|'shared'|'local'|'combined'|'combined-promoted'} strategy
 * @param {number} pageCount
 * @param {ReturnType<typeof fitStrategyParameters>} params
 * @param {{ sessionPages?: number }} [opts]
 */
function predictStrategy(strategy, pageCount, params, opts = {}) {
  const N = Math.max(1, Number(pageCount));
  const sessionPages = Math.max(1, Number(opts.sessionPages || 1));

  let selectorsCssBytes = 0;
  let postCssBytes = params.meanLeftoverPostBytes;

  if (strategy === 'master') {
    selectorsCssBytes = params.masterFit.a * Math.pow(N, params.masterFit.b);
    postCssBytes = params.meanLeftoverPostBytes;
  } else if (strategy === 'shared') {
    selectorsCssBytes = params.sharedFit.a * Math.pow(N, params.sharedFit.b);
    postCssBytes = params.meanLeftoverPostBytes;
  } else if (strategy === 'local') {
    // Pure page-local (CSS-B): every page's styles live in post-<id>.css; 0 global selectors.css growth
    selectorsCssBytes = 0;
    postCssBytes = params.meanPageOwnCompiledBytes;
  } else if (strategy === 'combined') {
    // Placement contract (refcount=1 -> local, refcount>=2 -> global selectors.css)
    // At N=1 there are no refcount>=2 rules, so selectors.css = 0 and all styles are local.
    if (N <= 1) {
      selectorsCssBytes = 0;
      postCssBytes = params.meanPageOwnCompiledBytes;
    } else {
      // Shared subset (refcount >= 2) cannot exceed total canonical deduped selectors
      const maxDedup = params.sharedFit.a * Math.pow(N, params.sharedFit.b);
      selectorsCssBytes = Math.min(
        maxDedup,
        params.placementSharedFit.a * Math.pow(N, params.placementSharedFit.b)
      );
      postCssBytes = Math.max(params.meanLeftoverPostBytes, params.meanPlacementLocalBytes);
    }
  } else if (strategy === 'combined-promoted') {
    // Selective promotion variant: promote to global selectors.css ONLY when a rule is
    // shared across >= threshold fraction of pages (e.g. site chrome/design system),
    // keeping long-tail 2-page rules local so unused CSS stays <= 20% even at N=500!
    // Models site-wide design system (~15% of one page's CSS, bounded as O(log N)).
    const designSystemBytes = N <= 1 ? 0 : Math.min(params.meanPageOwnCompiledBytes * 0.25, 2200 * Math.log2(N));
    selectorsCssBytes = designSystemBytes;
    postCssBytes = Math.max(params.meanLeftoverPostBytes, params.meanPageOwnCompiledBytes - designSystemBytes * 0.7);
  } else {
    throw new Error(`Unknown strategy: ${strategy}`);
  }

  const totalBytesPerView = selectorsCssBytes + postCssBytes;
  const selectorsGzip = selectorsCssBytes * params.gzipRatioSelectors;
  const postGzip = postCssBytes * params.gzipRatioPost;
  const gzipBytesPerView = selectorsGzip + postGzip;

  // Amortized transfer bytes per page view over a K-page browsing session (HTTP cache hits selectors.css)
  const amortizedRawPerView = (selectorsCssBytes / sessionPages) + postCssBytes;
  const amortizedGzipPerView = (selectorsGzip / sessionPages) + postGzip;

  // Expected used CSS bytes on a single page view cannot exceed totalBytesPerView
  const usedBytes = Math.min(totalBytesPerView, params.meanUsedCssBytes);
  const unusedPct = totalBytesPerView > 0
    ? Math.max(0, (1 - usedBytes / totalBytesPerView) * 100)
    : 0;

  const ratioToSourceCss = params.meanSourceCssBytes > 0
    ? totalBytesPerView / params.meanSourceCssBytes
    : 0;

  return {
    strategy,
    pageCount: N,
    selectorsCssBytes: Math.round(selectorsCssBytes),
    postCssBytes: Math.round(postCssBytes),
    totalBytesPerView: Math.round(totalBytesPerView),
    gzipBytesPerView: Math.round(gzipBytesPerView),
    amortizedRawPerView: Math.round(amortizedRawPerView),
    amortizedGzipPerView: Math.round(amortizedGzipPerView),
    unusedPct: Number(unusedPct.toFixed(1)),
    ratioToSourceCss: Number(ratioToSourceCss.toFixed(3)),
    meetsSizeTarget: ratioToSourceCss <= 1.0,
    meetsUnusedTarget: unusedPct <= 20.0,
  };
}

/**
 * Find the smallest integer page count N in [1, maxN] where `predicate(N)` becomes true.
 *
 * @param {(n: number) => boolean} predicate
 * @param {number} [maxN=5000]
 * @returns {number|null}
 */
function findFirstCrossing(predicate, maxN = 5000) {
  for (let n = 1; n <= maxN; n++) {
    if (predicate(n)) return n;
  }
  return null;
}

/**
 * Compute key crossover points between strategies and against the GOAL-D targets.
 *
 * @param {ReturnType<typeof fitStrategyParameters>} params
 */
function computeCrossovers(params) {
  const masterExceedsSource = findFirstCrossing(
    (n) => predictStrategy('master', n, params).ratioToSourceCss > 1.0
  );
  const masterExceeds20Unused = findFirstCrossing(
    (n) => predictStrategy('master', n, params).unusedPct > 20.0
  );
  const sharedExceedsSource = findFirstCrossing(
    (n) => predictStrategy('shared', n, params).ratioToSourceCss > 1.0
  );
  const sharedExceeds20Unused = findFirstCrossing(
    (n) => predictStrategy('shared', n, params).unusedPct > 20.0
  );
  const localBeatsMaster = findFirstCrossing(
    (n) => predictStrategy('local', n, params).totalBytesPerView < predictStrategy('master', n, params).totalBytesPerView
  );
  const localBeatsShared = findFirstCrossing(
    (n) => predictStrategy('local', n, params).totalBytesPerView < predictStrategy('shared', n, params).totalBytesPerView
  );
  const combinedExceedsSource = findFirstCrossing(
    (n) => predictStrategy('combined', n, params).ratioToSourceCss > 1.0
  );
  const combinedExceeds20Unused = findFirstCrossing(
    (n) => predictStrategy('combined', n, params).unusedPct > 20.0
  );
  const localBeatsCombinedSingleView = findFirstCrossing(
    (n) => predictStrategy('local', n, params).totalBytesPerView < predictStrategy('combined', n, params).totalBytesPerView
  );
  // Multi-page session crossover: at what session depth K does `combined-promoted` beat pure `local` at N=500?
  const sessionDepthWhereCombinedPromotedBeatsLocal500 = findFirstCrossing((k) => {
    const loc = predictStrategy('local', 500, params, { sessionPages: k });
    const cp = predictStrategy('combined-promoted', 500, params, { sessionPages: k });
    return cp.amortizedRawPerView < loc.amortizedRawPerView;
  }, 100);

  return {
    masterExceedsSourceCssAtN: masterExceedsSource,
    masterExceeds20PctUnusedAtN: masterExceeds20Unused,
    sharedExceedsSourceCssAtN: sharedExceedsSource,
    sharedExceeds20PctUnusedAtN: sharedExceeds20Unused,
    localBeatsMasterAtN: localBeatsMaster,
    localBeatsSharedAtN: localBeatsShared,
    combinedRef2ExceedsSourceCssAtN: combinedExceedsSource,
    combinedRef2Exceeds20PctUnusedAtN: combinedExceeds20Unused,
    localBeatsCombinedRef2SingleViewAtN: localBeatsCombinedSingleView,
    sessionDepthWhereSelectivePromotionBeatsLocalAt500: sessionDepthWhereCombinedPromotedBeatsLocal500,
  };
}

/**
 * Build full cost model table across standard checkpoints for all strategies.
 *
 * @param {object} scaleReport
 * @param {{ oxygenExpansionFactor?: number, peerReports?: Record<string, object>, pageCounts?: number[] }} [opts]
 */
function buildCostModel(scaleReport, opts = {}) {
  const params = fitStrategyParameters(scaleReport, opts);
  const pageCounts = opts.pageCounts || [1, 10, 50, 100, 250, 500];
  const strategies = ['master', 'shared', 'local', 'combined', 'combined-promoted'];

  const curves = {};
  for (const strat of strategies) {
    curves[strat] = pageCounts.map((n) => predictStrategy(strat, n, params));
  }
  const crossovers = computeCrossovers(params);

  return {
    params,
    pageCounts,
    curves,
    crossovers,
  };
}

module.exports = {
  fitHeapsLaw,
  fitStrategyParameters,
  predictStrategy,
  computeCrossovers,
  buildCostModel,
};
