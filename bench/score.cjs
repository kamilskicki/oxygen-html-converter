#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_KEY_PATH = path.join(__dirname, 'defects', 'private', 'key.json');
const DEFAULT_TRUTH_PATH = path.join(__dirname, 'defects', 'truth.json');
const DEFAULT_SCORES_DIR = path.join(REPO_ROOT, '.overhaul', 'tmp', 'w21', 'scores');

const KIND_PROPERTY_RULES = {
  spacing_change: {
    exactProps: new Set([
      'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
      'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right',
      'gap', 'row-gap', 'column-gap',
    ]),
    compatProps: new Set(['layout-box', 'height', 'spacing']),
    keywords: /\b(padding|margin|gap|spacing|vertical space|height)\b/i,
  },
  color_change: {
    exactProps: new Set([
      'color', 'background-color', 'background', 'border-color',
      'border-top-color', 'border-bottom-color', 'fill', 'stroke',
    ]),
    compatProps: new Set(['contrast', 'palette', 'colour', 'tint']),
    keywords: /\b(color|colour|background|bg|fill|contrast|tint|hue|crimson|purple|blue|teal|slate|navy)\b/i,
  },
  typography_change: {
    exactProps: new Set(['font-size', 'font-weight', 'line-height', 'font-family', 'letter-spacing']),
    compatProps: new Set(['typography', 'font', 'heading-size']),
    keywords: /\b(font-size|font-weight|font size|font weight|smaller|larger|bolder|lighter|typography|shrunk|shrank|reduced.*heading)\b/i,
  },
  breakpoint_hidden: {
    exactProps: new Set(['display', 'visibility', 'opacity', '__unmatched_source__', 'hidden']),
    compatProps: new Set(['layout-box', 'element', 'missing', 'removed']),
    keywords: /\b(display:\s*none|hidden|disappear|not visible|invisible|missing.*mobile|missing.*at\s*(390|600|767))\b/i,
  },
  element_removed: {
    exactProps: new Set(['element', '__unmatched_source__', 'removed', 'missing', 'dom', 'display']),
    compatProps: new Set(['layout-box', 'count-mismatch', 'absent']),
    keywords: /\b(removed|missing|deleted|absent|dropped|gone|not present|not rendered)\b/i,
  },
  text_altered: {
    exactProps: new Set(['textcontent', 'text', 'innertext', 'copy', 'price', 'label', 'content']),
    compatProps: new Set(['string', 'cta', 'heading-text']),
    keywords: /\b(text|price|copy|label|cta|changed from|instead of|altered|typo|wrong price|wrong label)\b/i,
  },
  layout_breakpoint: {
    exactProps: new Set([
      'grid-template-columns', 'grid-template-rows', 'flex-direction',
      'grid', 'columns', 'flex',
    ]),
    compatProps: new Set(['layout-box', 'display', 'width', 'layout']),
    keywords: /\b(grid-template-columns|grid|column|columns|stack|stacked|single column|3-col|flex-direction|layout)\b/i,
  },
  mobile_overflow: {
    exactProps: new Set(['overflow', 'overflow-x', 'scrollwidth', 'width', 'min-width', 'horizontal-overflow']),
    compatProps: new Set(['layout-box', 'viewport-overflow']),
    keywords: /\b(overflow|horizontal scroll|wider than viewport|exceeds viewport|scrollwidth|560px|min-width)\b/i,
  },
  broken_link: {
    exactProps: new Set(['href', 'link', 'url', 'target', 'broken-link']),
    compatProps: new Set(['anchor', 'navigation']),
    keywords: /\b(href|broken link|404|link target|url|points to|missing-)\b/i,
  },
  missing_media: {
    exactProps: new Set(['img', 'src', 'svg', 'image', 'icon', 'logo', '__unmatched_source__', 'media']),
    compatProps: new Set(['element', 'missing', 'removed', 'alt']),
    keywords: /\b(missing.*(image|img|icon|logo|mark|emblem|svg)|broken image|removed.*(image|logo|mark|icon))\b/i,
  },
  decoration_removed: {
    exactProps: new Set([
      'border-radius', 'border-top-left-radius', 'border-top-right-radius',
      'border-bottom-left-radius', 'border-bottom-right-radius', 'box-shadow', 'shadow', 'radius',
    ]),
    compatProps: new Set(['border', 'decoration', 'corners']),
    keywords: /\b(border-radius|rounded|corner|corners|square|box-shadow|shadow|drop shadow)\b/i,
  },
  alignment_change: {
    exactProps: new Set(['text-align', 'justify-content', 'align-items', 'align-self', 'alignment']),
    compatProps: new Set(['layout-box', 'position', 'align']),
    keywords: /\b(text-align|right-aligned|right aligned|left-aligned|centered|alignment|justify-content|aligned)\b/i,
  },
};

function parseArgs(argv) {
  const opts = {
    findingsPath: null,
    arm: null,
    keyPath: DEFAULT_KEY_PATH,
    truthPath: DEFAULT_TRUTH_PATH,
    outPath: null,
    reviewOutPath: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--findings') opts.findingsPath = path.resolve(argv[++i]);
    else if (a === '--arm') opts.arm = argv[++i];
    else if (a === '--key') opts.keyPath = path.resolve(argv[++i]);
    else if (a === '--truth') opts.truthPath = path.resolve(argv[++i]);
    else if (a === '--out') opts.outPath = path.resolve(argv[++i]);
    else if (a === '--review-out') opts.reviewOutPath = path.resolve(argv[++i]);
    else if (a === '-h' || a === '--help') {
      console.log(
        [
          'Usage:',
          '  node bench/score.cjs --findings <file.json> --arm <name> [--out <score.json>] [--review-out <review.json>]',
        ].join('\n')
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  if (!opts.findingsPath || !opts.arm) {
    throw new Error('Both --findings <file> and --arm <name> are required.');
  }
  if (!opts.outPath) {
    opts.outPath = path.join(DEFAULT_SCORES_DIR, `${opts.arm}-score.json`);
  }
  if (!opts.reviewOutPath) {
    opts.reviewOutPath = path.join(path.dirname(opts.outPath), `${opts.arm}-needs-human-review.json`);
  }
  return opts;
}

function normalizeCasesInput(findingsDoc) {
  const map = new Map();
  if (Array.isArray(findingsDoc.cases)) {
    for (const c of findingsDoc.cases) {
      if (c && c.case_id) map.set(c.case_id, c);
    }
  } else if (findingsDoc.cases && typeof findingsDoc.cases === 'object') {
    for (const [caseId, val] of Object.entries(findingsDoc.cases)) {
      map.set(caseId, { case_id: caseId, ...val });
    }
  }
  return map;
}

function normalizeWidths(w) {
  if (w === null || w === undefined || w === '' || w === 'all') return null; // matches all widths
  if (Array.isArray(w)) {
    const nums = w.map((x) => Number.parseInt(String(x), 10)).filter((n) => Number.isFinite(n));
    return nums.length ? nums : null;
  }
  const n = Number.parseInt(String(w), 10);
  return Number.isFinite(n) ? [n] : null;
}

function widthsOverlap(findingWidths, truthWidths) {
  if (!findingWidths) return true;
  const truthSet = new Set(truthWidths);
  return findingWidths.some((w) => truthSet.has(w));
}

function normProp(p) {
  return String(p || '').trim().toLowerCase();
}

function isPureVerticalTranslationBox(finding) {
  if (normProp(finding.property) !== 'layout-box') return false;
  const re = /\((-?\d+),(-?\d+)\s+(\d+)x(\d+)\)/;
  const sm = String(finding.source || '').match(re);
  const lm = String(finding.live || '').match(re);
  if (!sm || !lm) return false;
  const sx = Number(sm[1]), sw = Number(sm[3]), sh = Number(sm[4]);
  const lx = Number(lm[1]), lw = Number(lm[3]), lh = Number(lm[4]);
  // Pure y-shift with identical x, width, height is a downstream cascade from an element higher on the page.
  return Math.abs(lx - sx) <= 2 && Math.abs(lw - sw) <= 2 && Math.abs(lh - sh) <= 2;
}

function classifyPropertyMatch(finding, truth) {
  const rule = KIND_PROPERTY_RULES[truth.kind];
  if (!rule) return 'none';
  if (isPureVerticalTranslationBox(finding)) return 'none';
  const fp = normProp(finding.property);
  const fk = normProp(finding.kind);
  const desc = String(finding.description || '');
  const truthProps = new Set(
    [truth.property, ...(Array.isArray(truth.properties) ? truth.properties : [])].map(normProp)
  );

  // Direct exact property match
  if (fp && (truthProps.has(fp) || rule.exactProps.has(fp))) {
    if (truth.kind === 'spacing_change' || truth.kind === 'color_change' || truth.kind === 'typography_change') {
      return rule.exactProps.has(fp) ? 'exact_prop' : 'compatible_kind';
    }
    return 'exact_prop';
  }
  if (fk && fk === truth.kind) {
    return fp && rule.exactProps.has(fp) ? 'exact_prop' : 'compatible_kind';
  }
  if (fp && rule.compatProps.has(fp)) {
    return 'compatible_kind';
  }
  if (desc && rule.keywords.test(desc)) {
    return 'compatible_kind';
  }
  return 'none';
}

function normValueToken(v) {
  return String(v || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function valuesLookConsistent(finding, truth) {
  const fSrc = normValueToken(finding.source);
  const fLive = normValueToken(finding.live);
  const fDesc = normValueToken(finding.description);
  const tBefore = normValueToken(truth.before);
  const tAfter = normValueToken(truth.after);

  if (tAfter && tAfter !== '(removed)') {
    if (fLive && (fLive === tAfter || fLive.includes(tAfter) || tAfter.includes(fLive))) return true;
    if (fDesc && tAfter.length >= 3 && fDesc.includes(tAfter)) return true;
  }
  if (tBefore && tBefore.length >= 3) {
    if (fSrc && (fSrc === tBefore || fSrc.includes(tBefore) || tBefore.includes(fSrc))) return true;
  }
  if (truth.kind === 'element_removed' || truth.kind === 'missing_media' || truth.kind === 'breakpoint_hidden') {
    if (fLive === 'none' || fLive === '(missing)' || fLive === 'missing' || fLive === 'removed') return true;
  }
  if (truth.kind === 'layout_breakpoint' && fLive) {
    const tCols = tAfter.includes('repeat(3') ? 3 : tAfter === '1fr' ? 1 : 0;
    const fCols = fLive.split(/\s+/).length;
    if (tCols > 0 && fCols === tCols) return true;
  }
  return false;
}

/**
 * Clean selector strings produced by visual compare (`tag.cls1.cls2(+3) -> tag.ohcb-...`)
 * into a querySelectorAll-compatible candidate selector on the original reference HTML.
 */
function sanitizeCandidateSelector(rawLocator) {
  let s = String(rawLocator || '').trim();
  if (!s) return { selector: '', isBareTag: false };
  if (s.includes(' -> ')) {
    s = s.split(' -> ')[0].trim();
  }
  // Remove compare.cjs overflow marker like "(+3)"
  s = s.replace(/\(\+\d+\)/g, '');
  // Escape Tailwind arbitrary brackets/slashes/colons inside class tokens for querySelectorAll
  const isBareTag = /^[a-z][a-z0-9]*$/i.test(s);
  return { selector: s, isBareTag };
}

async function resolvePageFindingsInDom(browser, refHtmlAbs, truthDefects, findings) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await ctx.newPage();
    await page.goto(`file://${refHtmlAbs}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(120);

    return await page.evaluate(({ truths, fList }) => {
      function normTxt(s) {
        return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
      }

      function domAncestorDistance(a, b) {
        if (!a || !b) return Infinity;
        if (a === b) return 0;
        let d = 0;
        let cur = a;
        while (cur && d <= 3) {
          if (cur === b) return d;
          cur = cur.parentElement;
          d++;
        }
        d = 0;
        cur = b;
        while (cur && d <= 3) {
          if (cur === a) return d;
          cur = cur.parentElement;
          d++;
        }
        return Infinity;
      }

      function safeQueryAll(sel) {
        if (!sel) return [];
        try {
          return Array.from(document.querySelectorAll(sel));
        } catch {
          // Try escaping special Tailwind characters in class names (e.g. .bg-white/95, .lg:col-span-7)
          try {
            const escaped = sel.replace(/\.([^\s.#>+~:\[\]]+)/g, (_, cls) => `.${CSS.escape(cls)}`);
            return Array.from(document.querySelectorAll(escaped));
          } catch {
            return [];
          }
        }
      }

      const truthNodes = truths.map((t) => {
        const el = t.reference_locator && t.reference_locator.css
          ? document.querySelector(t.reference_locator.css)
          : null;
        const text = el ? normTxt(el.textContent) : '';
        const snippet = normTxt(t.reference_locator && t.reference_locator.text_snippet);
        const alt = normTxt(t.reference_locator && t.reference_locator.alt);
        const before = normTxt(t.before);
        const after = normTxt(t.after);
        return { el, tag: el ? el.tagName.toLowerCase() : (t.reference_locator.tag || ''), text, snippet, alt, before, after };
      });

      return fList.map((f) => {
        const { selector, isBareTag } = f._cleanSel;
        const matchedNodes = selector ? safeQueryAll(selector) : [];
        const fTextBlob = normTxt(
          [f.text_snippet || '', f.locator || '', f.description || ''].join(' ')
        );

        const perTruth = truthNodes.map((tn, idx) => {
          const t = truths[idx];
          let elementMatch = 'none';
          let matchCount = matchedNodes.length;
          let minDist = Infinity;

          if (tn.el && matchedNodes.length > 0) {
            const ROOT_WRAPPERS = new Set(['html', 'body', 'main']);
            let matchedNodeTag = '';
            for (const node of matchedNodes) {
              const dist = domAncestorDistance(node, tn.el);
              if (dist < minDist) {
                minDist = dist;
                matchedNodeTag = node.tagName ? node.tagName.toLowerCase() : '';
              }
            }
            if (minDist === 0) {
              if (matchedNodes.length === 1) {
                elementMatch = 'exact';
              } else if (!isBareTag && matchedNodes.length <= 8) {
                elementMatch = 'group_exact';
              } else if (isBareTag) {
                elementMatch = 'bare_tag_ambiguous';
              }
            } else if (minDist <= 2 && !ROOT_WRAPPERS.has(matchedNodeTag)) {
              if (matchedNodes.length === 1) {
                elementMatch = 'near_2';
              } else if (!isBareTag && matchedNodes.length <= 8) {
                elementMatch = 'group_near_2';
              } else if (isBareTag) {
                elementMatch = 'bare_tag_ambiguous';
              }
            }
          }

          // Rule E2: Visible text / alt / price / href snippet check
          let textMatch = false;
          if (tn.snippet && tn.snippet.length >= 4 && fTextBlob.includes(tn.snippet)) {
            textMatch = true;
          } else if (tn.alt && tn.alt.length >= 4 && fTextBlob.includes(tn.alt)) {
            textMatch = true;
          } else if (
            (t.kind === 'text_altered' || t.kind === 'broken_link') &&
            ((tn.before && tn.before.length >= 4 && fTextBlob.includes(tn.before)) ||
              (tn.after && tn.after.length >= 4 && fTextBlob.includes(tn.after)))
          ) {
            textMatch = true;
          }

          return {
            truthId: t.id,
            elementMatch,
            textMatch,
            minDist: Number.isFinite(minDist) ? minDist : null,
            selectorMatchCount: matchCount,
          };
        });

        return { findingId: f.id, perTruth };
      });
    }, {
      truths: truthDefects,
      fList: findings.map((f) => ({
        ...f,
        _cleanSel: sanitizeCandidateSelector(f.locator),
      })),
    });
  } finally {
    await ctx.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  const findingsDoc = JSON.parse(fs.readFileSync(opts.findingsPath, 'utf8'));
  const keyDoc = JSON.parse(fs.readFileSync(opts.keyPath, 'utf8'));
  const truthDoc = JSON.parse(fs.readFileSync(opts.truthPath, 'utf8'));

  const truthById = new Map((truthDoc.defects || []).map((d) => [d.id, d]));
  const findingsByCase = normalizeCasesInput(findingsDoc);
  const keyEntries = Object.entries(keyDoc.cases || {});

  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox'],
  });

  const pageResults = [];
  const matchedDefectIds = new Set();
  const localisedDefectIds = new Set();
  const defectMatches = {};
  const needsHumanReview = [];
  const unmatchedOnDefective = [];
  const cleanPageFindingCounts = [];

  let defectiveTotal = 0;
  let defectiveFlagged = 0;
  let defectiveInconclusive = 0;
  let defectiveMissed = 0;
  let cleanTotal = 0;
  let cleanPassed = 0;
  let cleanWronglyFailed = 0;
  let cleanInconclusive = 0;

  try {
    for (const [caseId, keyInfo] of keyEntries) {
      const armCase = findingsByCase.get(caseId) || {
        case_id: caseId,
        verdict: 'inconclusive',
        findings: [],
      };
      const verdict = String(armCase.verdict || 'inconclusive').toLowerCase();
      const findings = Array.isArray(armCase.findings) ? armCase.findings : [];

      if (keyInfo.status === 'clean') {
        cleanTotal++;
        if (verdict === 'pass') cleanPassed++;
        else if (verdict === 'fail') cleanWronglyFailed++;
        else cleanInconclusive++;

        cleanPageFindingCounts.push({
          case_id: caseId,
          page_id: keyInfo.page_id,
          verdict,
          false_findings: findings.length,
        });
        pageResults.push({
          case_id: caseId,
          page_id: keyInfo.page_id,
          truth_status: 'clean',
          arm_verdict: verdict,
          findings_count: findings.length,
          matched_defects: 0,
          localised_defects: 0,
        });
        continue;
      }

      // Defective case
      defectiveTotal++;
      if (verdict === 'fail') defectiveFlagged++;
      else if (verdict === 'pass') defectiveMissed++;
      else defectiveInconclusive++;

      const caseTruths = (keyInfo.defect_ids || [])
        .map((id) => truthById.get(id))
        .filter(Boolean);
      const refHtmlAbs = path.join(__dirname, 'holdout', 'pages', `${keyInfo.page_id}.html`);

      const domEval = await resolvePageFindingsInDom(browser, refHtmlAbs, caseTruths, findings);

      const caseMatched = new Set();
      const caseLocalised = new Set();
      const caseReviewRaw = [];

      for (let fi = 0; fi < findings.length; fi++) {
        const f = findings[fi];
        const fWidths = normalizeWidths(f.width);
        const evalRow = domEval[fi];

        let bestMatch = null;
        let bestAmbiguous = null;

        for (let ti = 0; ti < caseTruths.length; ti++) {
          const t = caseTruths[ti];
          const domInfo = evalRow.perTruth[ti];
          const propLevel = classifyPropertyMatch(f, t);
          const widthOk = widthsOverlap(fWidths, t.widths);
          const valConsistent = valuesLookConsistent(f, t);
          const isGenericLayoutBox = normProp(f.property) === 'layout-box';

          // For generic layout-box geometry diffs, require distance <= 1 (exact or immediate parent/child)
          // so section-level height ripples do not mask unrelated defects.
          const nearOk =
            domInfo.elementMatch === 'near_2' && (!isGenericLayoutBox || (domInfo.minDist !== null && domInfo.minDist <= 1));
          const strongElem = domInfo.elementMatch === 'exact' || nearOk || domInfo.textMatch;
          const groupElem =
            domInfo.elementMatch === 'group_exact' ||
            (domInfo.elementMatch === 'group_near_2' && (!isGenericLayoutBox || (domInfo.minDist !== null && domInfo.minDist <= 1)));

          // Deterministic auto-match rules
          if (widthOk && propLevel !== 'none') {
            if (strongElem) {
              const isLocalised =
                (domInfo.elementMatch === 'exact' || domInfo.textMatch) && propLevel === 'exact_prop';
              const rank = (isLocalised ? 4 : 2) + (domInfo.elementMatch === 'exact' ? 1 : 0);
              if (!bestMatch || rank > bestMatch.rank) {
                bestMatch = {
                  truth: t,
                  reason: `${domInfo.textMatch ? 'text_match' : domInfo.elementMatch}+${propLevel}`,
                  localised: isLocalised,
                  rank,
                };
              }
            } else if (groupElem && valConsistent) {
              const rank = 1;
              if (!bestMatch || rank > bestMatch.rank) {
                bestMatch = {
                  truth: t,
                  reason: `${domInfo.elementMatch}+${propLevel}+value_confirmed`,
                  localised: false,
                  rank,
                };
              }
            } else if (domInfo.elementMatch === 'bare_tag_ambiguous' && valConsistent) {
              bestAmbiguous = bestAmbiguous || {
                truth_id: t.id,
                reason: `bare_tag_locator_with_matching_values (${f.locator}, ${f.property}: ${f.source} -> ${f.live})`,
              };
            } else if (domInfo.elementMatch === 'near_2' && isGenericLayoutBox) {
              bestAmbiguous = bestAmbiguous || {
                truth_id: t.id,
                reason: `ancestor_2_layout_box_ripple (${f.locator}, ${f.source} -> ${f.live})`,
              };
            } else if (groupElem) {
              bestAmbiguous = bestAmbiguous || {
                truth_id: t.id,
                reason: `multi_element_class_locator (${domInfo.selectorMatchCount} matches) with compatible property`,
              };
            }
          } else if (strongElem && widthOk && propLevel === 'none' && !isPureVerticalTranslationBox(f)) {
            bestAmbiguous = bestAmbiguous || {
              truth_id: t.id,
              reason: `element_matched (${domInfo.textMatch ? 'text' : domInfo.elementMatch}) but property "${f.property}" not mapped to ${t.kind}`,
            };
          } else if (strongElem && !widthOk && propLevel !== 'none') {
            bestAmbiguous = bestAmbiguous || {
              truth_id: t.id,
              reason: `element+property matched but reported width [${fWidths}] outside truth widths [${t.widths}]`,
            };
          }
        }

        if (bestMatch) {
          const tid = bestMatch.truth.id;
          caseMatched.add(tid);
          matchedDefectIds.add(tid);
          if (bestMatch.localised) {
            caseLocalised.add(tid);
            localisedDefectIds.add(tid);
          }
          defectMatches[tid] = defectMatches[tid] || [];
          defectMatches[tid].push({
            case_id: caseId,
            finding_id: f.id || `f-${fi + 1}`,
            reason: bestMatch.reason,
            localised: bestMatch.localised,
            locator: f.locator,
            property: f.property,
            width: f.width,
          });
        } else {
          if (bestAmbiguous) {
            caseReviewRaw.push({
              case_id: caseId,
              page_id: keyInfo.page_id,
              candidate_truth_id: bestAmbiguous.truth_id,
              reason: bestAmbiguous.reason,
              finding: f,
            });
          }
          unmatchedOnDefective.push({
            case_id: caseId,
            page_id: keyInfo.page_id,
            ambiguous: Boolean(bestAmbiguous),
            locator: f.locator,
            property: f.property,
            source: f.source,
            live: f.live,
            width: f.width,
            description: f.description,
          });
        }
      }

      // Keep only ambiguous review items whose candidate truth defect was NOT already deterministically matched,
      // deduplicated by (candidate_truth_id, locator, property) with combined widths.
      const dedupReview = new Map();
      for (const item of caseReviewRaw) {
        if (caseMatched.has(item.candidate_truth_id)) continue;
        const rKey = `${item.candidate_truth_id}|${item.finding.locator}|${item.finding.property}`;
        if (!dedupReview.has(rKey)) {
          dedupReview.set(rKey, {
            ...item,
            widths: item.finding.width !== undefined ? [item.finding.width] : [],
          });
        } else {
          const prev = dedupReview.get(rKey);
          if (item.finding.width !== undefined && !prev.widths.includes(item.finding.width)) {
            prev.widths.push(item.finding.width);
          }
        }
      }
      for (const item of dedupReview.values()) {
        needsHumanReview.push(item);
      }

      pageResults.push({
        case_id: caseId,
        page_id: keyInfo.page_id,
        truth_status: 'defective',
        arm_verdict: verdict,
        findings_count: findings.length,
        matched_defects: caseMatched.size,
        total_defects: caseTruths.length,
        localised_defects: caseLocalised.size,
      });
    }
  } finally {
    await browser.close();
  }

  const allDefects = truthDoc.defects || [];
  const totalDefects = allDefects.length;
  const blockers = allDefects.filter((d) => d.severity === 'blocker');
  const visuals = allDefects.filter((d) => d.severity === 'visual');

  const matchedBlockers = blockers.filter((d) => matchedDefectIds.has(d.id)).length;
  const matchedVisuals = visuals.filter((d) => matchedDefectIds.has(d.id)).length;
  const totalCleanFindings = cleanPageFindingCounts.reduce((acc, c) => acc + c.false_findings, 0);

  const byKind = {};
  for (const d of allDefects) {
    byKind[d.kind] = byKind[d.kind] || { total: 0, matched: 0, localised: 0 };
    byKind[d.kind].total++;
    if (matchedDefectIds.has(d.id)) byKind[d.kind].matched++;
    if (localisedDefectIds.has(d.id)) byKind[d.kind].localised++;
  }

  const missedDefects = allDefects
    .filter((d) => !matchedDefectIds.has(d.id))
    .map((d) => ({
      id: d.id,
      page_id: d.page_id,
      kind: d.kind,
      severity: d.severity,
      scope: d.scope,
      property: d.property,
      widths: d.widths,
      description: d.description,
    }));

  const scoreDoc = {
    arm: opts.arm,
    scored_at: new Date().toISOString(),
    findings_file: path.relative(REPO_ROOT, opts.findingsPath),
    page_level: {
      defective_pages_total: defectiveTotal,
      defective_pages_flagged: defectiveFlagged,
      defective_pages_inconclusive: defectiveInconclusive,
      defective_pages_missed: defectiveMissed,
      clean_pages_total: cleanTotal,
      clean_pages_passed: cleanPassed,
      clean_pages_wrongly_failed: cleanWronglyFailed,
      clean_pages_inconclusive: cleanInconclusive,
    },
    defect_level: {
      total_defects: totalDefects,
      matched_defects: matchedDefectIds.size,
      defect_recall: totalDefects ? Number((matchedDefectIds.size / totalDefects).toFixed(4)) : 0,
      blockers_total: blockers.length,
      blockers_matched: matchedBlockers,
      blocker_recall: blockers.length ? Number((matchedBlockers / blockers.length).toFixed(4)) : 0,
      visual_total: visuals.length,
      visual_matched: matchedVisuals,
      visual_recall: visuals.length ? Number((matchedVisuals / visuals.length).toFixed(4)) : 0,
      localised_defects: localisedDefectIds.size,
      localisation_rate: totalDefects ? Number((localisedDefectIds.size / totalDefects).toFixed(4)) : 0,
      localisation_of_matched: matchedDefectIds.size
        ? Number((localisedDefectIds.size / matchedDefectIds.size).toFixed(4))
        : 0,
      by_kind: byKind,
    },
    clean_pages_noise: {
      total_false_findings: totalCleanFindings,
      false_findings_per_clean_page: cleanTotal ? Number((totalCleanFindings / cleanTotal).toFixed(2)) : 0,
      per_case: cleanPageFindingCounts,
    },
    needs_human_review_count: needsHumanReview.length,
    unmatched_on_defective_count: unmatchedOnDefective.length,
    pages: pageResults,
    defect_matches: defectMatches,
    missed_defects: missedDefects,
    unmatched_findings: unmatchedOnDefective,
  };

  fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
  fs.writeFileSync(opts.outPath, `${JSON.stringify(scoreDoc, null, 2)}\n`, 'utf8');
  fs.writeFileSync(
    opts.reviewOutPath,
    `${JSON.stringify({ arm: opts.arm, count: needsHumanReview.length, items: needsHumanReview }, null, 2)}\n`,
    'utf8'
  );

  // Print human-readable summary and unmatched findings for audit
  const pl = scoreDoc.page_level;
  const dl = scoreDoc.defect_level;
  console.log(`\n=== Verifier Score: arm="${opts.arm}" ===`);
  console.log(
    `Page-level: defective flagged=${pl.defective_pages_flagged}/${pl.defective_pages_total} ` +
      `(inconclusive=${pl.defective_pages_inconclusive}, missed=${pl.defective_pages_missed}) | ` +
      `clean wrongly failed=${pl.clean_pages_wrongly_failed}/${pl.clean_pages_total} ` +
      `(passed=${pl.clean_pages_passed}, inconclusive=${pl.clean_pages_inconclusive})`
  );
  console.log(
    `Defect recall: ${dl.matched_defects}/${dl.total_defects} (${(dl.defect_recall * 100).toFixed(1)}%) | ` +
      `Blocker recall: ${dl.blockers_matched}/${dl.blockers_total} (${(dl.blocker_recall * 100).toFixed(1)}%) | ` +
      `Visual recall: ${dl.visual_matched}/${dl.visual_total} (${(dl.visual_recall * 100).toFixed(1)}%)`
  );
  console.log(
    `Localisation rate: ${dl.localised_defects}/${dl.total_defects} (${(dl.localisation_rate * 100).toFixed(1)}%) | ` +
      `False findings/clean page: ${scoreDoc.clean_pages_noise.false_findings_per_clean_page} (${totalCleanFindings} total)`
  );
  console.log(`Ambiguous matches queued for human review: ${needsHumanReview.length} -> ${opts.reviewOutPath}`);

  console.log('\nRecall by catalogue kind:');
  for (const [kind, st] of Object.entries(byKind).sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`  ${kind.padEnd(20)} matched=${st.matched}/${st.total}  localised=${st.localised}/${st.total}`);
  }

  console.log(`\nUnmatched findings on defective pages (${unmatchedOnDefective.length} total, showing up to 25):`);
  for (const u of unmatchedOnDefective.slice(0, 25)) {
    const tag = u.ambiguous ? '[AMBIGUOUS]' : '[UNMATCHED]';
    console.log(
      `  ${tag} ${u.case_id} @${u.width}px | ${u.locator} | ${u.property}: ${u.source} -> ${u.live}`
    );
  }
  if (unmatchedOnDefective.length > 25) {
    console.log(`  ... and ${unmatchedOnDefective.length - 25} more (see ${opts.outPath})`);
  }
  console.log(`\nScore report written to: ${opts.outPath}`);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
