const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('/home/skicu/parity-bench-arena/node_modules/playwright');

(async () => {
  const id = process.argv[2];
  const folder = 'work-xb';
  const input = fs.readdirSync('reference').find(name => name.startsWith(`${id}-`));
  const {post_id} = JSON.parse(fs.readFileSync(`${folder}/${id}.create.json`));
  const browser = await chromium.launch({executablePath:'/usr/bin/chromium', args:['--no-sandbox']});
  try {
    const page = await browser.newPage();
    await page.route('https://**/*', route => route.abort());
    await page.goto(pathToFileURL(path.resolve('reference', input)).href);
    const result = await page.evaluate(id => {
      const prefix = `xb-${id}-`;
      const bodyClass = `${prefix}canvas`;
      const widths = {1200:1119, 1024:1023, 992:1023, 768:767, 640:767, 480:479};
      const rootSize = id === '09' ? 18 : 16;
      const originalClasses = new Set(Array.from(document.body.querySelectorAll('[class]')).flatMap(el => [...el.classList]));
      const styleSheet = [...document.styleSheets].find(sheet => !sheet.href);
      const rules = new Map();
      const bodyLineHeight = [...styleSheet.cssRules].find(rule => rule.selectorText === "body").style.lineHeight;
      const rem = css => id === '09' ? css.replace(/(-?(?:\d*\.)?\d+)rem\b/g, (_, x) => `${Number((Number(x) * 18).toFixed(5))}px`) : css;
      const tokenize = css => rem(css.replace(/--([\w-]+)/g, `--${prefix}$1`));
      const format = (selector, style, breakpoint = 0) => {
        if (!rules.has(breakpoint)) rules.set(breakpoint, new Map());
        const map = rules.get(breakpoint);
        if (!map.has(selector)) map.set(selector, []);
        map.get(selector).push(tokenize(style));
      };
      const renamed = selector => selector.replace(/\.([\w-]+)/g, (_, cls) => `.${prefix}${cls}`);
      const flatten = selector => {
        if (selector === 'body') return `.${bodyClass}`;
        if (selector === ':root') return ':root';
        if (selector === 'html' || selector.startsWith('*')) return null;
        const [staticSelector, state] = selector.split(/(?=:(?:hover|focus-visible|focus|first-child|last-child|nth-child|not|open)\b)/);
        if (/^\.[\w-]+(?:\.[\w-]+)*$/.test(staticSelector)) return renamed(selector);
        const flat = `${prefix}${staticSelector.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '')}`;
        for (const el of document.body.querySelectorAll(staticSelector)) el.classList.add(flat);
        return `.${flat}${state || ''}`;
      };
      for (const el of document.body.querySelectorAll('[class]')) {
        el.setAttribute('class', [...el.classList].map(cls => `${prefix}${cls}`).join(' '));
      }
      document.body.className = bodyClass;
      // Match source selectors against its original nodes while writing benchmark-prefixed rules.
      for (const el of document.body.querySelectorAll('[class]')) {
        for (const cls of [...el.classList]) if (originalClasses.has(cls.slice(prefix.length))) el.classList.add(cls.slice(prefix.length));
      }
      const defaults = {
        h1:'font-size: 2em; font-weight: bold; margin: .67em 0;', h2:'font-size: 1.5em; font-weight: bold; margin: .83em 0;',
        h3:'font-size: 1.17em; font-weight: bold; margin: 1em 0;', h4:'font-size: 1em; font-weight: bold; margin: 1.33em 0;',
        p:'margin: 1em 0;', ul:'margin: 1em 0; padding-left: 40px; list-style-type: disc;',
        blockquote:'margin: 1em 40px;', dl:'margin: 1em 0;', dd:'margin-left: 40px;',
        th:'font-weight: bold;', button:'font: 400 13.3333px Arial; color: buttontext;',
        input:'font: 400 13.3333px Arial;', select:'font: 400 13.3333px Arial;', textarea:'font: 400 13.3333px monospace;'
      };
      for (const [tag, css] of Object.entries(defaults)) {
        const matched = [...document.body.querySelectorAll(tag)];
        if (!matched.length) continue;
        const cls = `${prefix}base-${tag}`;
        matched.forEach(el => el.classList.add(cls));
        format(`.${cls}`, /^h[1-6]$/.test(tag) ? `${css} line-height: ${bodyLineHeight}; color: inherit;` : css);
      }
      const collect = (rule, breakpoint = 0) => {
        if (rule.type === CSSRule.MEDIA_RULE) {
          const width = Number(rule.conditionText.match(/\d+/)?.[0]);
          for (const child of rule.cssRules) collect(child, widths[width]);
          return;
        }
        if (rule.type !== CSSRule.STYLE_RULE) return;
        for (const selector of rule.selectorText.split(',').map(s => s.trim())) {
          const target = flatten(selector);
          if (!target) continue;
          const mobileMenu = breakpoint && /^\.[\w-]+(?:menu(?:-btn)?|burger)$/.test(target) && rule.style.display === 'inline-flex';
          format(target, mobileMenu ? `${rule.style.cssText} align-items: center; justify-content: center;` : rule.style.cssText, breakpoint);
        }
      };
      for (const rule of styleSheet.cssRules) collect(rule);
      format(`.${bodyClass}`, `min-height: 100vh; display: block; font-size: ${rootSize}px;`);
      const unique = new Map();
      for (const el of document.body.querySelectorAll('[style]')) {
        const css = el.style.cssText;
        if (!unique.has(css)) unique.set(css, `${prefix}${el.localName}-variant-${unique.size + 1}`);
        el.classList.add(unique.get(css));
        el.removeAttribute('style');
      }
      for (const [css, cls] of unique) format(`.${cls}`, css);
      for (const image of document.body.querySelectorAll('img[src^="data:image/svg+xml,"]')) {
        const source = decodeURIComponent(image.getAttribute('src').split(',').slice(1).join(','));
        const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
        const cls = `${prefix}brand-mark`;
        svg.setAttribute('class', cls);
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', image.alt);
        format(`.${cls}`, `width: ${image.width}px; height: ${image.height}px; flex: none;`);
        image.replaceWith(svg);
      }
      for (const svg of document.body.querySelectorAll('svg[width][height]')) {
        const cls = `${prefix}menu-icon`;
        svg.classList.add(cls);
        format(`.${cls}`, `width: ${svg.getAttribute('width')}px; height: ${svg.getAttribute('height')}px;`);
      }
      for (const el of document.body.querySelectorAll('[class]')) {
        for (const cls of [...el.classList]) if (!cls.startsWith(prefix)) el.classList.remove(cls);
      }
      for (const main of document.body.querySelectorAll('main')) {
        const wrapper = document.createElement('div');
        for (const attr of main.attributes) wrapper.setAttribute(attr.name, attr.value);
        while (main.firstChild) wrapper.append(main.firstChild);
        main.replaceWith(wrapper);
      }
      const selectorText = entries => [...entries].map(([selector, styles]) => `${selector} { ${styles.join(' ')} }`).join('\n');
      const css = [...rules].sort(([a],[b]) => !a ? -1 : !b ? 1 : b-a).map(([bp, entries]) => bp ? `@media (max-width: ${bp}px) {\n${selectorText(entries)}\n}` : selectorText(entries)).join('\n');
      return {css, html:`<div class="${bodyClass}">${document.body.innerHTML}</div>`};
    }, id);
    fs.writeFileSync(`${folder}/${id}.css`, result.css);
    fs.writeFileSync(`${folder}/${id}.html`, result.html);
    fs.writeFileSync(`${folder}/${id}.input.json`, JSON.stringify({post_id, collection:`Benchmark xb-${id}`,variables_collection:`Benchmark xb-${id}`,html:`<style>\n${result.css}\n</style>\n${result.html}`}));
  } finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode = 1;});
