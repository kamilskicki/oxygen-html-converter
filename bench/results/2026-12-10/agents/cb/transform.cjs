// Usage: node transform.cjs <reference.html> <prefix e.g. cb-07-> <out.html>
// Turns a single-file reference page into an html-to-page fragment:
// prefixed flat class selectors, inline styles -> classes, tag/descendant
// selectors -> synthesized classes, media queries -> Oxygen breakpoints.
const { chromium } = require('/home/skicu/parity-bench-arena/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const [ref, P, out] = process.argv.slice(2);

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('file://' + path.resolve(ref));
  const res = await page.evaluate((P) => {
    const BPS = [ // [maxWidthRef lower bound, oxygen media]
      [1100, '@media (max-width: 1119px)'],
      [900, '@media (max-width: 1023px)'],
      [600, '@media (max-width: 767px)'],
      [390, '@media (max-width: 479px)'],
    ];
    function bpFor(cond) {
      if (!cond) return 'base';
      const m = cond.match(/^\(max-width:\s*([\d.]+)px\)$/);
      if (!m) return null;
      const x = parseFloat(m[1]);
      if (x >= 1440) return 'base';
      for (const [lo, mq] of BPS) if (x >= lo) return mq;
      return null;
    }
    const warnings = [];
    // --- variables
    const varNames = new Set();
    const rootStyle = [];
    let htmlPx = 16;
    const sheets = [...document.styleSheets].filter(s => { try { return s.cssRules; } catch (e) { return false; } });
    const flat = [];
    for (const s of sheets) for (const r of s.cssRules) {
      if (r instanceof CSSStyleRule) flat.push([r, null]);
      else if (r instanceof CSSMediaRule) { for (const rr of r.cssRules) if (rr instanceof CSSStyleRule) flat.push([rr, r.conditionText || r.media.mediaText]); }
      else if (!(r instanceof CSSFontFaceRule) && !(r instanceof CSSImportRule)) warnings.push('skipped at-rule ' + r.cssText.slice(0, 60));
    }
    for (const [r] of flat) for (let i = 0; i < r.style.length; i++) { const p = r.style[i]; if (p.startsWith('--')) varNames.add(p); }
    for (const [r] of flat) if (/^(html|:root)$/.test(r.selectorText.trim()) && r.style.fontSize) {
      const fs = r.style.fontSize; if (fs.endsWith('%')) htmlPx = 16 * parseFloat(fs) / 100; else if (fs.endsWith('px')) htmlPx = parseFloat(fs);
    }
    const fixVal = (t) => {
      t = t.replace(/var\(--([\w-]+)/g, (m, n) => varNames.has('--' + n) ? 'var(--' + P + n : m);
      t = t.replace(/(^|[^\w-])--([\w-]+)\s*:/g, (m, a, n) => varNames.has('--' + n) ? a + '--' + P + n + ':' : m);
      t = t.replace(/font-style: inherit; (font-[\w-]+: inherit; |line-height: inherit; )+/g, 'font: inherit; ');
      if (/(^|; )font: inherit;/.test(t)) { const rest = t.replace(/(^|; )font: inherit;/, '$1');
        const ex = ['font-family','font-size','font-weight','font-style','line-height'].filter(p => !new RegExp('(^|; )' + p + ':').test(rest));
        t = t.replace(/(^|; )font: inherit;/, '$1' + ex.map(p => p + ': inherit;').join(' ')); }
      t = t.replace(/(^|; )border-color: ([^;]+);/g, (m, a, v) => { const parts = v.match(/(rgba?\([^)]*\)|var\([^)]*\)|[^\s]+)/g);
        if (parts.length !== 1) return m; return a + ['top','right','bottom','left'].map(sd => `border-${sd}-color: ${v};`).join(' '); });
      // static Google instances of opsz families were cut at a fixed opsz; Oxygen serves the variable font
      t = t.replace(/(^|; )font-family: "?Newsreader"?([^;]*);/g, (m, a, r) => m + " font-variation-settings: 'opsz' 16;");
      if (htmlPx !== 16) t = t.replace(/(-?[\d.]+)rem\b/g, (m, n) => (+(parseFloat(n) * htmlPx).toFixed(3)) + 'px');
      return t;
    };
    // Oxygen drops a border colour that has no width/style: restate full side shorthands from the reference's computed border
    const fixBorder = (t, el) => {
      if (!el || !/border-(top|right|bottom|left)-color:/.test(t) || /border(-(top|right|bottom|left))?(-width|-style)?:\s/.test(t.replace(/border-(top|right|bottom|left)-color:/g, ''))) return t;
      const cs = getComputedStyle(el);
      return t.replace(/border-(top|right|bottom|left)-color: ([^;]+);/g, (m, sd, v) => {
        const w = cs.getPropertyValue(`border-${sd}-width`), st = cs.getPropertyValue(`border-${sd}-style`);
        return st === 'none' ? m : `border-${sd}: ${w} ${st} ${v};`; });
    };
    // --- wrapper for body
    const wrapper = document.createElement('div');
    wrapper.setAttribute('data-cb-wrap', '1');
    while (document.body.firstChild) wrapper.appendChild(document.body.firstChild);
    document.body.appendChild(wrapper);
    const WRAP = P + 'page';
    // --- ordered rules: key -> {sel, bp, decls[]}
    const rules = new Map();
    function add(sel, bp, text, front) {
      const k = bp + '|' + sel;
      if (!rules.has(k)) rules.set(k, { sel, bp, decls: [], front: !!front });
      rules.get(k).decls.push(text);
    }
    // Oxygen loads variable Google fonts (opsz axis); references load static instances = default opsz
    rules.set('base|.' + WRAP, { sel: '.' + WRAP, bp: 'base', decls: ['font-optical-sizing: none;'], front: true });
    const STATE = /(::?(hover|focus-visible|focus-within|focus|active|visited|before|after|placeholder|marker|selection|-webkit-[\w-]+))+$/;
    const synthByKey = new Map();
    const usedNames = new Set();
    function nameFor(s) {
      let n = P + s.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 40);
      let base = n, i = 2; while (usedNames.has(n)) n = base + '-' + i++;
      usedNames.add(n); return n;
    }
    function splitSel(s) { // split on top-level commas
      const out = []; let d = 0, cur = '';
      for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && !d) { out.push(cur.trim()); cur = ''; } else cur += ch; }
      if (cur.trim()) out.push(cur.trim()); return out;
    }
    const pendingClasses = []; // [el, cls]
    const recs = []; // stateless emitted rules for cascade check
    const specOf = (sel) => { const t = sel.replace(/::?[\w-]+(\([^)]*\))?/g, m => m.startsWith('::') ? ' E ' : ' C ');
      return (t.match(/#[\w-]+/g) || []).length * 10000 + ((t.match(/\.[\w-]+|\[[^\]]*\]/g) || []).length + (t.match(/ C /g) || []).length) * 100 + (t.replace(/\.[\w-]+|#[\w-]+|\[[^\]]*\]/g, '').match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length + (t.match(/ E /g) || []).length; };
    let srcOrder = 0;
    for (const [r, cond] of flat) {
      const bp = bpFor(cond);
      if (bp === null) { warnings.push('dropped media ' + cond); continue; }
      let text = fixVal(r.style.cssText);
      for (let sel of splitSel(r.selectorText)) {
        if (sel === ':root' || sel === 'html') {
          // keep custom props as :root, other props -> wrapper (font-size handled via rem conversion)
          const decls = [], other = [];
          for (let i = 0; i < r.style.length; i++) { const p = r.style[i]; const v = r.style.getPropertyValue(p);
            if (p.startsWith('--')) decls.push('--' + P + p.slice(2) + ': ' + fixVal(v)); else if (p !== 'font-size' && !p.startsWith('-webkit-text-size') && p!=='text-size-adjust' && p!=='scroll-behavior') other.push(p + ': ' + fixVal(v)); }
          if (decls.length) add(':root', bp, decls.join('; ') + ';', true);
          if (other.length && sel === 'html') add('.' + WRAP, bp, other.join('; ') + ';', true);
          continue;
        }
        if (/^(\*|::)/.test(sel)) continue; // universal resets: covered by Modern Normalize
        if (sel === 'body') { add('.' + WRAP, bp, text, true); continue; }
        if (/^\.[\w-]+((::?(hover|focus-visible|focus-within|focus|active|before|after|placeholder|marker))*)$/.test(sel)) {
          let el0 = null; try { el0 = document.querySelector(sel.replace(/::?[\w-]+/g, '')); } catch (e) {}
          add(sel.replace(/^\./, '.' + P), bp, fixBorder(text, el0));
          if (!/:/.test(sel)) recs.push({ key: sel.replace(/^\./, '.' + P), bp, text: fixBorder(text, el0), spec: specOf(sel), order: srcOrder++, els: [...document.querySelectorAll(sel)] });
          continue;
        }
        // complex selector: split last compound's trailing state
        const st = sel.match(STATE); const state = st ? st[0] : '';
        let match = state ? sel.slice(0, -state.length) : sel;
        // ancestor state (e.g. .card:hover .title)
        let ancState = '';
        const am = match.match(/^(\.[\w-]+)(:(hover|focus-within|focus))\s+(.+)$/);
        if (am) { ancState = '.' + P + am[1].slice(1) + am[2] + ' '; match = am[1] + ' ' + am[4]; }
        const matchClean = match.replace(/::?(hover|focus-visible|focus-within|focus|active|visited)/g, '');
        let els;
        try { els = [...document.querySelectorAll(matchClean.replace(/^body\b/, '[data-cb-wrap]'))]; } catch (e) { warnings.push('bad selector ' + sel); continue; }
        if (!els.length) continue;
        let cls = synthByKey.get(matchClean);
        if (!cls) { cls = nameFor(matchClean.replace(/^body\b/, 'page')); synthByKey.set(matchClean, cls); for (const el of els) pendingClasses.push([el, cls]); }
        add(ancState + '.' + cls + state, bp, fixBorder(text, els[0]));
        if (!state && !ancState) recs.push({ key: '.' + cls, bp, text: fixBorder(text, els[0]), spec: specOf(sel), order: srcOrder++, els });
      }
    }
    // --- UA defaults that Modern Normalize removes
    const UA = {
      h1: { 'line-height': 'inherit', 'margin-top': '0.67em', 'margin-bottom': '0.67em', 'font-size': '2em', 'font-weight': 'bold' },
      h2: { 'line-height': 'inherit', 'margin-top': '0.83em', 'margin-bottom': '0.83em', 'font-size': '1.5em', 'font-weight': 'bold' },
      h3: { 'line-height': 'inherit', 'margin-top': '1em', 'margin-bottom': '1em', 'font-size': '1.17em', 'font-weight': 'bold' },
      h4: { 'line-height': 'inherit', 'margin-top': '1.33em', 'margin-bottom': '1.33em', 'font-weight': 'bold' },
      h5: { 'line-height': 'inherit', 'margin-top': '1.67em', 'margin-bottom': '1.67em', 'font-size': '0.83em', 'font-weight': 'bold' },
      h6: { 'line-height': 'inherit', 'margin-top': '2.33em', 'margin-bottom': '2.33em', 'font-size': '0.67em', 'font-weight': 'bold' },
      p: { 'margin-top': '1em', 'margin-bottom': '1em' }, dl: { 'margin-top': '1em', 'margin-bottom': '1em' },
      ul: { 'margin-top': '1em', 'margin-bottom': '1em', 'padding-left': '40px' }, ol: { 'margin-top': '1em', 'margin-bottom': '1em', 'padding-left': '40px' },
      dd: { 'margin-left': '40px' }, blockquote: { 'margin-top': '1em', 'margin-bottom': '1em', 'margin-left': '40px', 'margin-right': '40px' },
      figure: { 'margin-top': '1em', 'margin-bottom': '1em', 'margin-left': '40px', 'margin-right': '40px' },
      strong: { 'font-weight': 'bold' }, b: { 'font-weight': 'bold' }, th: { 'font-weight': 'bold' },
      hr: { 'border-top-width': '1px', 'border-style': 'inset', 'margin-top': '0.5em', 'margin-bottom': '0.5em' },
      button: { 'font-family': '', 'font-size': '', 'line-height': '' }, input: { 'font-family': '', 'font-size': '', 'line-height': '' }, select: { 'font-family': '', 'font-size': '', 'line-height': '' }, textarea: { 'font-family': '', 'font-size': '', 'line-height': '' },
      fieldset: { 'border-width': '2px', 'border-style': 'groove', 'padding': '0.35em 0.75em 0.625em' },
    };
    const uaRules = new Map();
    for (const el of wrapper.querySelectorAll(Object.keys(UA).join(','))) {
      const tag = el.tagName.toLowerCase(); const cs = getComputedStyle(el); const pcs = getComputedStyle(el.parentElement);
      const need = [];
      const aprops = new Set();
      for (const [r] of flat) { let m = false; try { m = el.matches(r.selectorText.replace(/::?(hover|focus-visible|focus-within|focus|active|visited|before|after|placeholder)/g,'')); } catch (e) {}
        if (m) for (let i = 0; i < r.style.length; i++) aprops.add(r.style[i]); }
      for (let i = 0; i < el.style.length; i++) aprops.add(el.style[i]);
      for (const [p, v] of Object.entries(UA[tag])) {
        if (v === '') { if (aprops.has(p)) continue; const cv = cs.getPropertyValue(p); if (cv !== pcs.getPropertyValue(p)) need.push(p + ': ' + cv); continue; }
        if (aprops.has(p) || (p === 'border-style' && aprops.has('border-top-style'))) continue;
        const cv = cs.getPropertyValue(p);
        let differs;
        if (p.startsWith('margin') || p.startsWith('padding') || p.startsWith('border')) differs = cv !== '0px' && cv !== 'none';
        else if (p === 'font-size') differs = cv !== pcs.fontSize;
        else if (p === 'font-weight') differs = cv !== pcs.fontWeight;
        else differs = true;
        if (p === 'line-height') differs = true;
        if (p === 'border-style') differs = cs.borderTopStyle !== 'solid' && cs.borderTopStyle !== 'none';
        if (differs) need.push(p + ': ' + v);
      }
      if (!need.length) continue;
      const key = tag + '|' + need.join(';');
      if (!uaRules.has(key)) uaRules.set(key, { cls: P + 'ua-' + tag + (uaRules.size ? '-' + uaRules.size : ''), decl: need.join('; ') + ';' });
      pendingClasses.unshift([el, uaRules.get(key).cls]);
    }
    // --- inline styles
    const inl = new Map(); let ni = 1;
    const inlineRules = [];
    // --- svg sizes: the converter wraps <svg> in a div defaulting to 1em; carry the rendered size as a class
    const svgCls = new Map();
    for (const sv of wrapper.querySelectorAll('svg')) {
      const rr = sv.getBoundingClientRect(); const r = { width: parseFloat(sv.getAttribute('width')) || rr.width, height: parseFloat(sv.getAttribute('height')) || rr.height }; if (!r.width || sv.getAttribute('class')) continue;
      const k = Math.round(r.width) + 'x' + Math.round(r.height);
      if (!svgCls.has(k)) { svgCls.set(k, P + 'icon-' + k); inlineRules.push(['.' + P + 'icon-' + k, 'width: ' + Math.round(r.width) + 'px; height: ' + Math.round(r.height) + 'px; flex-shrink: 0;']); }
      pendingClasses.push([sv, svgCls.get(k)]);
    }
    for (const el of wrapper.querySelectorAll('[style]')) {
      const t = fixBorder(fixVal(el.style.cssText), el);
      if (!inl.has(t)) { const c = P + 'x-' + el.tagName.toLowerCase() + '-' + ni++; inl.set(t, c); inlineRules.push(['.' + c, t]); }
      pendingClasses.push([el, inl.get(t)]);
      recs.push({ key: '.' + inl.get(t), bp: 'base', text: t, spec: 1e9, order: 1e9, els: [el] });
      el.removeAttribute('style');
    }
    // --- rewrite classes: original prefixed, then synth in order
    for (const el of wrapper.querySelectorAll('[class]')) {
      el.setAttribute('class', [...el.classList].map(c => P + c).join(' '));
    }
    for (const [el, c] of pendingClasses) { if (el === wrapper) continue; el.classList.add(c); }
    for (const [el, c] of pendingClasses) if (el === wrapper) warnings.push('wrapper class ' + c);
    wrapper.querySelectorAll('script,noscript').forEach(e => e.remove());
    // --- cascade fix: Oxygen emits each selector's media blocks right after it, all at (0,1,0)
    const ORDER = ['base', ...BPS.map(b => b[1])];
    const selKeys = [...[...rules.values()].filter(r => r.front).map(r => r.sel), ...[...uaRules.values()].map(u => '.' + u.cls), ...[...rules.values()].filter(r => !r.front).map(r => r.sel), ...inlineRules.map(r => r[0])];
    const selIdx = new Map(); selKeys.forEach((k, i) => { if (!selIdx.has(k)) selIdx.set(k, i); });
    const dummy = document.createElement('div').style;
    const items = (text) => text.split(/;(?![^(]*\))/).map(x => x.trim()).filter(Boolean).map(it => { dummy.cssText = it; const lh = []; for (let i = 0; i < dummy.length; i++) lh.push(dummy[i]); return { it, lh }; });
    for (const r of recs) { r.items = items(r.text); r.bi = ORDER.indexOf(r.bp); r.pos = (selIdx.get(r.key) ?? 0) * 10 + r.bi; }
    const byEl = new Map();
    for (const r of recs) for (const e of r.els) { if (!byEl.has(e)) byEl.set(e, []); byEl.get(e).push(r); }
    const fixSets = new Map(); // signature -> {els, perBp}
    for (const [e, rs] of byEl) {
      const fixPerBp = {}; let need = false;
      for (let bi = 1; bi < ORDER.length; bi++) {
        const app = rs.filter(r => r.bi <= bi);
        if (!app.some(r => r.bi === bi)) continue;
        // per longhand: ref winner vs oxygen winner
        const win = {}, oxy = {};
        for (const r of app) for (const { it, lh } of r.items) for (const p of lh) {
          const w = win[p]; if (!w || r.spec > w.r.spec || (r.spec === w.r.spec && r.order >= w.r.order)) win[p] = { r, it };
          const o = oxy[p]; if (!o || r.pos >= o.r.pos) oxy[p] = { r, it };
        }
        const bad = new Set(); for (const p in win) if (win[p].r !== oxy[p].r && win[p].it !== oxy[p].it) bad.add(win[p].it);
        if (bad.size) { need = true; fixPerBp[bi] = [...bad]; }
      }
      if (!need) continue;
      // also restate at narrower bps the ref winners for the same props so the fix never masks later media
      const sig = JSON.stringify(fixPerBp);
      if (!fixSets.has(sig)) fixSets.set(sig, { els: [], fixPerBp });
      fixSets.get(sig).els.push(e);
    }
    let nf = 1;
    for (const { els, fixPerBp } of fixSets.values()) {
      const cls = P + 'fix-' + nf++;
      for (const e of els) e.classList.add(cls);
      // ensure that once a bp is fixed, narrower bps restate their own winners for those props
      const allBi = Object.keys(fixPerBp).map(Number).sort();
      const rs = byEl.get(els[0]);
      const props = new Set(); for (const bi of allBi) for (const it of fixPerBp[bi]) { dummy.cssText = it; for (let i = 0; i < dummy.length; i++) props.add(dummy[i]); }
      for (let bi = allBi[0]; bi < ORDER.length; bi++) {
        const app = rs.filter(r => r.bi <= bi); const win = {};
        for (const r of app) for (const { it, lh } of r.items) for (const p of lh) if (props.has(p)) { const w = win[p]; if (!w || r.spec > w.r.spec || (r.spec === w.r.spec && r.order >= w.r.order)) win[p] = { r, it }; }
        const its = [...new Set(Object.values(win).map(w => w.it))];
        if (its.length) { rules.set(ORDER[bi] + '|.' + cls, { sel: '.' + cls, bp: ORDER[bi], decls: [its.join('; ') + ';'], front: false, fix: true }); }
      }
      warnings.push('cascade fix ' + cls + ' on ' + els.length + ' el(s): ' + JSON.stringify(fixPerBp).slice(0, 200));
    }
    // --- Oxygen drops flex/grid layout props stored next to display:none: move them to the rule that shows the element
    const LAYOUT = /^(align-items|align-content|justify-content|justify-items|flex-direction|flex-wrap|gap|row-gap|column-gap|grid-template-columns|grid-template-rows|place-items|place-content)$/;
    for (const r of [...rules.values()]) {
      const txt = r.decls.join(' ');
      if (!/(^|;\s*)display:\s*none/.test(txt)) continue;
      const its = txt.split(/;(?![^(]*\))/).map(x => x.trim()).filter(Boolean);
      const lay = its.filter(it => LAYOUT.test(it.split(':')[0].trim()));
      if (!lay.length) continue;
      const shows = [...rules.values()].filter(o => o.sel === r.sel && o !== r && /display:\s*(inline-)?(flex|grid)/.test(o.decls.join(' ')));
      if (!shows.length) continue;
      r.decls = [its.filter(it => !lay.includes(it)).join('; ') + ';'];
      for (const o of shows) o.decls.push(lay.join('; ') + ';');
    }
    // --- emit CSS
    const css = [];
    const order = ['base', ...BPS.map(b => b[1])];
    const all = [...rules.values()];
    const emit = (r) => r.sel + ' { ' + r.decls.join(' ') + ' }';
    // base: :root + wrapper first, UA classes, then rules, then inline classes
    css.push(...all.filter(r => r.bp === 'base' && r.front).map(emit));
    for (const { cls, decl } of uaRules.values()) css.push('.' + cls + ' { ' + decl + ' }');
    css.push(...all.filter(r => r.bp === 'base' && !r.front && !r.fix).map(emit));
    for (const [s, t] of inlineRules) css.push(s + ' { ' + t + ' }');
    // fix classes: base placeholder so the selector is created last (its media blocks then follow everything)
    for (const r of all.filter(r => r.fix)) if (!css.some(c => c.startsWith(r.sel + ' '))) css.push(r.sel + ' { }');
    for (const mq of order.slice(1)) {
      const rs = all.filter(r => r.bp === mq); if (!rs.length) continue;
      css.push(mq + ' {\n' + rs.map(r => '  ' + emit(r)).join('\n') + '\n}');
    }
    const html = '<div class="' + WRAP + '">' + wrapper.innerHTML + '</div>';
    return { html, css: css.join('\n'), warnings, htmlPx, vars: [...varNames] };
  }, P);
  const full = res.html.replace(/\n\s*\n/g, '\n') + '\n<style>\n' + res.css + '\n</style>\n';
  fs.writeFileSync(out, full);
  console.log(JSON.stringify({ warnings: res.warnings, htmlPx: res.htmlPx, bytes: full.length }, null, 1));
  await browser.close();
})();
