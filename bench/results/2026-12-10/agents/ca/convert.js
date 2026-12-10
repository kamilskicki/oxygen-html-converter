// Usage: node convert.js <reference.html> <designId> <outFile>
// Renders the Tailwind reference, matches every Tailwind rule to elements via the browser,
// resolves --tw-* vars, merges per element per breakpoint and emits html-to-page input
// with one generated class per unique element style (prefixed ca-<id>-).
const {chromium} = require('/home/skicu/parity-bench-arena/node_modules/playwright');
const fs = require('fs');
const [ref, id, out] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({executablePath: '/usr/bin/chromium'});
  const p = await b.newPage({viewport: {width: 1440, height: 900}});
  await p.goto('file://' + require('path').resolve(ref), {waitUntil: 'networkidle'});
  await p.waitForTimeout(500);
  const res = await p.evaluate((ID) => {
    const PREFIX = 'ca-' + ID + '-';
    const WIDTHS = [1440, 1100, 900, 600, 390];
    const BPQ = [null, '@media (max-width: 1119px)', '@media (max-width: 1023px)', '@media (max-width: 767px)', '@media (max-width: 479px)'];
    const INHERITED = new Set(['color','font-family','font-size','font-weight','font-style','line-height','letter-spacing','text-align','text-transform','white-space','word-spacing','list-style-type','list-style-position','list-style-image','cursor','visibility','text-indent','word-break','overflow-wrap','direction','font-feature-settings','font-variation-settings','-webkit-font-smoothing','-moz-osx-font-smoothing','text-rendering','tab-size','-webkit-text-size-adjust','text-size-adjust','border-collapse','caption-side','quotes','text-shadow','hyphens']);
    const STATES = [':hover', ':focus-visible', ':focus-within', ':focus', ':active', ':visited', '::placeholder', '::before', '::after', '::selection', '::marker', '::backdrop', '::file-selector-button'];
    // --- split helpers
    const splitTop = (s, sep) => { const o = []; let d = 0, q = null, cur = ''; for (const c of s) { if (q) { cur += c; if (c === q) q = null; continue; } if (c === '"' || c === "'") { q = c; cur += c; continue; } if (c === '(') d++; if (c === ')') d--; if (c === sep && d === 0) { o.push(cur); cur = ''; continue; } cur += c; } if (cur.trim()) o.push(cur); return o; };
    const parseDecls = (cssText) => splitTop(cssText, ';').map(x => { const i = x.indexOf(':'); if (i < 0) return null; let prop = x.slice(0, i).trim(); let val = x.slice(i + 1).trim(); let imp = ''; if (/!important$/.test(val)) { imp = 'important'; val = val.replace(/\s*!important$/, ''); } return {prop, val, imp}; }).filter(Boolean);
    const spec = (sel) => { const s = sel.replace(/:not\(([^)]*)\)/g, ' $1'); const a = (s.match(/#/g) || []).length; const bb = (s.match(/\.|\[|:(?!:)[a-z-]+/g) || []).length; const c = (s.replace(/\[[^\]]*\]/g, '').match(/(^|[\s>+~])[a-z][a-z0-9]*/gi) || []).length + (s.match(/::/g) || []).length; return a * 10000 + bb * 100 + c; };
    // --- collect rules
    const sheet = [...document.styleSheets].find(s => !s.href && (() => { try { return s.cssRules.length > 20; } catch (e) { return false; } })());
    const matches = new Map(); // el -> [{state, minW, maxW, spec, order, decls}]
    const body = document.body;
    let order = 0;
    const addRule = (rule, minW, maxW) => {
      const decls = parseDecls(rule.style.cssText);
      if (!decls.length) return;
      for (let part of splitTop(rule.selectorText, ',')) {
        part = part.trim(); order++;
        let state = '';
        let matchSel = part;
        for (const st of STATES) { if (matchSel.includes(st)) { if (matchSel.trim().endsWith(st)) { state = st; } else { state = 'ANC'; } matchSel = matchSel.split(st).join(''); } }
        if (state === 'ANC' || state === '::selection' || state === '::backdrop' || state === '::file-selector-button' || state === '::marker') continue;
        if ((state === '::before' || state === '::after') && !decls.some(d => d.prop === 'content')) continue;
        matchSel = matchSel.trim() || '*';
        if (/:-moz|:-webkit|::-webkit|:host/.test(matchSel)) continue;
        let els; try { els = [...document.querySelectorAll(matchSel)]; } catch (e) { continue; }
        const sp = spec(part);
        for (let el of els) {
          let isHtml = false;
          if (el === document.documentElement) { el = body; isHtml = true; }
          if (!(el === body || body.contains(el))) continue;
          if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
          if (['SCRIPT', 'STYLE'].includes(el.tagName)) continue;
          if (!matches.has(el)) matches.set(el, []);
          matches.get(el).push({state, minW, maxW, spec: isHtml ? -1 : sp, order, decls, star: matchSel === '*'});
        }
      }
    };
    for (const r of sheet.cssRules) {
      if (r.type === 1) addRule(r, 0, 1e9);
      else if (r.type === 4) {
        const m = r.conditionText || r.media.mediaText;
        if (/prefers|print|hover:|orientation/.test(m)) continue;
        const mn = (m.match(/min-width:\s*(\d+)px/) || [0, 0])[1] * 1; const mx = (m.match(/max-width:\s*(\d+)px/) || [0, 1e9])[1] * 1;
        for (const rr of r.cssRules) if (rr.type === 1) addRule(rr, mn, mx);
      }
    }
    // --- resolve
    const scratch = document.createElement('div');
    const resolveVars = (val, vars, depth = 0) => {
      if (depth > 20 || !val.includes('var(')) return val;
      let out = '', i = 0;
      while (i < val.length) {
        const j = val.indexOf('var(', i);
        if (j < 0) { out += val.slice(i); break; }
        out += val.slice(i, j);
        let d = 0, k = j + 3; for (; k < val.length; k++) { if (val[k] === '(') d++; else if (val[k] === ')') { d--; if (d === 0) break; } }
        const inner = val.slice(j + 4, k); const ci = splitTop(inner, ',');
        const name = ci[0].trim(); const fb = ci.length > 1 ? inner.slice(inner.indexOf(',') + 1) : null;
        let rep;
        if (vars.has(name)) rep = vars.get(name); else if (fb !== null) rep = fb; else if (name.startsWith('--tw')) rep = ''; else rep = 'var(' + inner + ')';
        out += resolveVars(rep, vars, depth + 1).trim();
        i = k + 1;
      }
      return out.replace(/\s+/g, ' ').trim();
    };
    const BORDER_TAGS = new Set(['button', 'input', 'select', 'textarea', 'hr', 'fieldset', 'img', 'table', 'iframe']);
    const effective = (el, list, state, w) => {
      const rules = list.filter(m => w >= m.minW && w <= m.maxW && (m.state === state || (state !== '' && m.state === '' && false)))
        .sort((a, b) => a.spec - b.spec || a.order - b.order);
      if (!rules.length) return null;
      // custom properties: base state contributes vars too
      const vars = new Map();
      const varRules = state === '' ? rules : list.filter(m => w >= m.minW && w <= m.maxW && (m.state === '' || m.state === state)).sort((a, b) => a.spec - b.spec || a.order - b.order);
      for (const r of varRules) for (const d of r.decls) if (d.prop.startsWith('--')) vars.set(d.prop, d.val);
      const tag = el === body ? 'body' : el.tagName.toLowerCase();
      const hasBorderUtil = list.some(m => !m.star && m.decls.some(d => /^border(-(top|right|bottom|left|x|y))?(-width)?$/.test(d.prop) && /\d/.test(d.val) && d.val !== '0px' && !/color/.test(d.prop)));
      scratch.removeAttribute('style');
      let any = false;
      for (const r of rules) for (const d of r.decls) {
        if (d.prop.startsWith('--')) continue;
        if (r.star) {
          if (d.prop === 'box-sizing') continue;
          if (/^border/.test(d.prop) && !(hasBorderUtil || BORDER_TAGS.has(tag))) continue;
        }
        if (['margin', 'padding'].includes(d.prop) && r.spec < 100 && d.val === '0') continue; // normalize already zeroes
        let v = resolveVars(d.val, vars);
        if (v === '') continue;
        if (d.prop === 'font-family') { const fams = splitTop(v, ',').map(x => x.trim()); const bad = /^(ui-[a-z-]+|SFMono-Regular|Menlo|Monaco|Consolas|-apple-system|BlinkMacSystemFont|"Segoe UI"|Roboto|"Helvetica Neue"|Arial)$/; while (fams.length > 1 && bad.test(fams[0])) fams.shift(); v = fams.join(', '); }
        if (el === body && r.spec >= 0 && r.spec < 100 && d.val === 'inherit') continue;
        scratch.style.setProperty(d.prop, v, d.imp); any = true;
      }
      if (state === '' && /^h[1-6]$/.test(tag) && !scratch.style.getPropertyValue('line-height')) { scratch.style.setProperty('line-height', 'inherit'); any = true; }
      if (!any) return null;
      const map = {};
      for (let i = 0; i < scratch.style.length; i++) { const pn = scratch.style[i]; map[pn] = scratch.style.getPropertyValue(pn) + (scratch.style.getPropertyPriority(pn) ? ' !important' : ''); }
      return map;
    };
    const resetVal = (prop) => {
      if (prop === 'display') return 'revert';
      if (/^(margin|padding)/.test(prop)) return '0';
      if (INHERITED.has(prop)) return 'inherit';
      const M = {'grid-column-start':'auto','grid-column-end':'auto','grid-row-start':'auto','grid-row-end':'auto','grid-template-columns':'none','grid-template-rows':'none','width':'auto','height':'auto','min-width':'0','min-height':'0','max-width':'none','max-height':'none','position':'static','top':'auto','right':'auto','bottom':'auto','left':'auto','z-index':'auto','flex-direction':'row','flex-wrap':'nowrap','align-items':'normal','justify-content':'normal','align-self':'auto','flex-grow':'0','flex-shrink':'1','flex-basis':'auto','order':'0','row-gap':'normal','column-gap':'normal','opacity':'1','transform':'none','box-shadow':'none','background-image':'none','overflow-x':'visible','overflow-y':'visible','text-decoration-line':'none','float':'none','aspect-ratio':'auto','object-fit':'fill','border-top-width':'0','border-right-width':'0','border-bottom-width':'0','border-left-width':'0','border-top-left-radius':'0','border-top-right-radius':'0','border-bottom-left-radius':'0','border-bottom-right-radius':'0','background-color':'transparent','justify-self':'auto','place-items':'normal'};
      return M[prop] || 'initial';
    };
    const toCss = (map) => { scratch.removeAttribute('style'); for (const [k, v] of Object.entries(map)) { const imp = / !important$/.test(v); scratch.style.setProperty(k, v.replace(/ !important$/, ''), imp ? 'important' : ''); } return scratch.style.cssText.replace(/calc\(\s*(-?[\d.]+[a-z%]*)\s*\)/g, '$1').replace(/grid-(column|row|area): auto;/g, 'grid-$1: auto / auto;'); };
    // --- per element styles
    const elems = [body, ...body.querySelectorAll('*')].filter(el => !el.closest('svg') || el.tagName.toLowerCase() === 'svg').filter(el => !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName));
    const classOf = new Map(); const styleKeys = new Map(); const counters = {}; const cssOut = {base: [], bp: [[], [], [], [], []]};
    for (const el of elems) {
      const list = matches.get(el) || [];
      // extra state buckets present
      const states = [...new Set(list.map(m => m.state))];
      if (!states.includes('')) states.unshift('');
      const blocks = {}; // state -> [css per bp]
      let has = false;
      for (const st of states) {
        const maps = WIDTHS.map(w => effective(el, list, st, w) || {});
        const per = [];
        per.push(toCss(maps[0]));
        for (let i = 1; i < 5; i++) {
          const prev = maps[i - 1], cur = maps[i], diff = {};
          for (const [k, v] of Object.entries(cur)) if (prev[k] !== v) diff[k] = v;
          for (const k of Object.keys(prev)) if (!(k in cur)) diff[k] = st === '' ? resetVal(k) : 'unset';
          per.push(Object.keys(diff).length ? toCss(diff) : '');
        }
        if (per.some(x => x)) { blocks[st] = per; has = true; }
      }
      if (!has) continue;
      const tag = el === body ? 'page' : el.tagName.toLowerCase();
      const key = tag + JSON.stringify(blocks);
      let cls = styleKeys.get(key);
      if (!cls) {
        let base = el === body ? 'page' : (el.id ? el.id.replace(/[^a-z0-9-]/gi, '').toLowerCase() : tag);
        if (el.tagName === 'svg' || el.tagName === 'SVG') base = 'icon';
        counters[base] = (counters[base] || 0) + 1;
        cls = PREFIX + base + (counters[base] > 1 ? '-' + counters[base] : '');
        styleKeys.set(key, cls);
        for (const [st, per] of Object.entries(blocks)) {
          const sel = '.' + cls + st;
          if (per[0]) cssOut.base.push(sel + ' { ' + per[0] + ' }');
          for (let i = 1; i < 5; i++) if (per[i]) cssOut.bp[i].push('  ' + sel + ' { ' + per[i] + ' }');
        }
      }
      classOf.set(el, cls);
    }
    // --- build html
    const clone = (el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'svg') { const c = el.cloneNode(true); c.removeAttribute('class'); c.querySelectorAll('[class]').forEach(x => x.removeAttribute('class')); if (classOf.has(el)) c.setAttribute('class', classOf.get(el)); return c.outerHTML; }
      const attrs = [...el.attributes].filter(a => a.name !== 'class' && a.name !== 'style').map(a => ' ' + a.name + (a.value !== '' || !['hidden','open','disabled','checked','selected','required'].includes(a.name) ? '="' + a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"' : ''));
      const cls = classOf.get(el);
      let s = '<' + tag + (cls ? ' class="' + cls + '"' : '') + attrs.join('') + '>';
      if (['img', 'input', 'br', 'hr', 'meta', 'link', 'source'].includes(tag)) return s;
      for (const n of el.childNodes) {
        if (n.nodeType === 3) s += n.textContent.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        else if (n.nodeType === 1 && !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(n.tagName)) s += clone(n);
      }
      return s + '</' + tag + '>';
    };
    let inner = ''; for (const n of body.childNodes) { if (n.nodeType === 1 && !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(n.tagName)) inner += clone(n); }
    const html = document.documentElement;
    const wrapAttrs = (html.getAttribute('dir') ? ' dir="' + html.getAttribute('dir') + '"' : '') + (html.getAttribute('lang') ? ' lang="' + html.getAttribute('lang') + '"' : '');
    let css = cssOut.base.join('\n');
    for (let i = 1; i < 5; i++) if (cssOut.bp[i].length) css += '\n' + BPQ[i] + ' {\n' + cssOut.bp[i].join('\n') + '\n}';
    return {html: '<style>\n' + css + '\n</style>\n<div class="' + classOf.get(body) + '"' + wrapAttrs + '>' + inner + '</div>', nClasses: styleKeys.size, nEls: elems.length};
  }, id);
  fs.writeFileSync(out, res.html);
  console.log(out, 'classes', res.nClasses, 'elements', res.nEls, 'bytes', res.html.length);
  await b.close();
})();
