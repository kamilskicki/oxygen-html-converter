#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SKILL_DIR = path.join(REPO_ROOT, 'skills', 'oxygen-builder');
const SCRIPTS_DIR = path.join(SKILL_DIR, 'scripts');

const oxy = require(path.join(SCRIPTS_DIR, 'oxy.cjs'));
const convert = require(path.join(SCRIPTS_DIR, 'convert.cjs'));
const cleanup = require(path.join(SCRIPTS_DIR, 'cleanup.cjs'));
const build = require(path.join(SCRIPTS_DIR, 'build.cjs'));
const verify = require(path.join(SCRIPTS_DIR, 'verify.cjs'));
const runner = require(path.join(SCRIPTS_DIR, 'run.cjs'));

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err && err.stack ? err.stack : err}`);
  }
}

function makeTempDir(prefix = 'oxy-skill-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeHtml(dir, name, html) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, html, 'utf8');
  return p;
}

const SVG_LOGO_BLUE =
  'data:image/svg+xml,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><rect width="28" height="28" rx="6" fill="#2563eb"/><circle cx="14" cy="14" r="6" fill="#ffffff"/></svg>');

const SVG_LOGO_RED =
  'data:image/svg+xml,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><rect width="28" height="28" rx="6" fill="#dc2626"/><polygon points="14,5 23,23 5,23" fill="#ffffff"/></svg>');

const SVG_OXYGEN_PLACEHOLDER =
  'data:image/svg+xml,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="540" height="540" viewBox="0 0 140 140"><path fill="#cccccc" d="M0 0h140v140H0z"/></svg>');

async function runAll() {
  const tmp = makeTempDir();
  try {
    console.log('1. Skill manifest & structure checks');

    await test('SKILL.md frontmatter satisfies Agent Skills spec', () => {
      const skillMd = fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');
      const m = skillMd.match(/^---\n([\s\S]*?)\n---\n/);
      assert(m, 'SKILL.md must start with YAML frontmatter');
      const fm = m[1];
      const nameM = fm.match(/^name:\s*(.+)$/m);
      const descM = fm.match(/^description:\s*(.+)$/m);
      assert(nameM && nameM[1].trim() === 'oxygen-builder', 'frontmatter name must equal folder name oxygen-builder');
      assert(descM && descM[1].trim().length > 20 && descM[1].trim().length < 1024, 'description must be non-empty and < 1024 chars');
      const lines = skillMd.split('\n').length;
      assert(lines <= 500, `SKILL.md should stay under 500 lines (got ${lines})`);
      for (const ref of ['quirks.md', 'abilities.md', 'verification.md', 'troubleshooting.md']) {
        assert(fs.existsSync(path.join(SKILL_DIR, 'references', ref)), `missing references/${ref}`);
        assert(skillMd.includes(`references/${ref}`), `SKILL.md must link to references/${ref}`);
      }
      assert(!fs.existsSync(path.join(SCRIPTS_DIR, 'README.md')), 'scripts/README.md should not exist');
    });

    console.log('\n2. oxy.cjs, cleanup.cjs, build.cjs offline checks');

    await test('oxy.cjs parseEnvText handles comments, export, and quotes', () => {
      const parsed = oxy.parseEnvText([
        '# comment',
        'OXY_URL="https://example.test"',
        "export OXY_USER='editor'",
        'OXY_APP_PASSWORD=abcd efgh ijkl',
        'OXY_INSECURE=1',
      ].join('\n'));
      assert.strictEqual(parsed.OXY_URL, 'https://example.test');
      assert.strictEqual(parsed.OXY_USER, 'editor');
      assert.strictEqual(parsed.OXY_APP_PASSWORD, 'abcd efgh ijkl');
      assert.strictEqual(parsed.OXY_INSECURE, '1');
    });

    await test('oxy.cjs loadConfig reads env vars and defaults to strict TLS', () => {
      const cfg = oxy.loadConfig({}, {
        OXY_URL: 'https://site.example/',
        OXY_USER: 'admin',
        OXY_APP_PASSWORD: 'secret-pass-value',
      });
      assert.strictEqual(cfg.url, 'https://site.example');
      assert.strictEqual(cfg.user, 'admin');
      assert.strictEqual(cfg.insecure, false, 'TLS must be strict by default');
    });

    await test('oxy.cjs loadConfig reads --env-file and supports explicit --insecure opt-in', () => {
      const envPath = path.join(tmp, 'site.env');
      fs.writeFileSync(
        envPath,
        'OXY_URL=https://local.test\nOXY_USER=dev\nOXY_APP_PASSWORD=dummy-token-xyz\n',
        'utf8'
      );
      const cfgStrict = oxy.loadConfig({ envFile: envPath }, { OXY_URL: 'https://other.test' });
      assert.strictEqual(cfgStrict.url, 'https://local.test', '--env-file takes priority over inherited env');
      assert.strictEqual(cfgStrict.insecure, false);

      const cfgInsecure = oxy.loadConfig({ envFile: envPath, insecure: true }, {});
      assert.strictEqual(cfgInsecure.insecure, true);
    });

    await test('oxy.cjs loadConfig throws cleanly on missing credentials without leaking secrets', () => {
      let errMsg = '';
      try {
        oxy.loadConfig({}, { OXY_URL: 'https://x.test', OXY_APP_PASSWORD: 'super-secret-password' });
      } catch (err) {
        errMsg = err.message;
      }
      assert(errMsg.includes('OXY_USER'), 'should name missing OXY_USER');
      assert(!errMsg.includes('super-secret-password'), 'error must never echo password');
      assert.strictEqual(oxy.redactSecret('fail super-secret-password here', 'super-secret-password'), 'fail [REDACTED] here');
    });

    await test('oxy.cjs validateOxygenAbility restricts to oxygen/* namespace', () => {
      oxy.validateOxygenAbility('oxygen/html-to-page');
      oxy.validateOxygenAbility('oxygen/get-breakpoints');
      for (const bad of ['wp/v2/posts', 'core/site', 'oxygen/', 'oxygen/BadCaps', '../oxygen/site-info', '']) {
        assert.throws(() => oxy.validateOxygenAbility(bad), /Refused ability/);
      }
    });

    await test('oxy.cjs HTTP verb selection & PHP query encoding', () => {
      assert.strictEqual(oxy.chooseHttpMethod({ meta: { annotations: { readonly: true } } }), 'GET');
      assert.strictEqual(
        oxy.chooseHttpMethod({ meta: { annotations: { destructive: true, idempotent: true } } }),
        'DELETE'
      );
      assert.strictEqual(
        oxy.chooseHttpMethod({ meta: { annotations: { destructive: true, idempotent: null } } }),
        'POST'
      );
      assert.strictEqual(oxy.buildInputQueryString({}), '?input=');
      assert.strictEqual(
        oxy.buildInputQueryString({ ids: ['a', 'b'], include_properties: true }),
        '?input%5Bids%5D%5B0%5D=a&input%5Bids%5D%5B1%5D=b&input%5Binclude_properties%5D=true'
      );
    });

    await test('oxy.cjs CLI argument parsing & error handling (no network)', () => {
      const parsed = oxy.parseCliArgs(['run', 'oxygen/site-info', '{}', '--env-file', 'a.env', '--insecure', '--call-log=calls.jsonl']);
      assert.strictEqual(parsed.envFile, 'a.env');
      assert.strictEqual(parsed.insecure, true);
      assert.strictEqual(parsed.callLog, 'calls.jsonl');
      assert.deepStrictEqual(parsed.positionals, ['run', 'oxygen/site-info', '{}']);

      const badCmd = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'oxy.cjs'), 'bogus'], { encoding: 'utf8' });
      assert.notStrictEqual(badCmd.status, 0);
      assert(badCmd.stderr.includes('Unknown subcommand'));

      const badAbility = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'oxy.cjs'), 'schema', 'wp/posts'], { encoding: 'utf8' });
      assert.notStrictEqual(badAbility.status, 0);
      assert(badAbility.stderr.includes('Refused ability'));
    });

    await test('cleanup.cjs refuses empty/short prefix and filters strictly by prefix', () => {
      for (const bad of ['', '   ', 'a', '-', '.sd-', null, undefined]) {
        assert.throws(() => cleanup.validatePrefix(bad), /Refused/);
      }
      assert.strictEqual(cleanup.validatePrefix('sd-01-'), 'sd-01-');
      assert.strictEqual(cleanup.selectorMatchesPrefix({ name: 'sd-01-hero' }, 'sd-01-'), true);
      assert.strictEqual(cleanup.selectorMatchesPrefix({ name: '.sd-01-card:hover .sd-01-title' }, 'sd-01-'), true);
      assert.strictEqual(cleanup.selectorMatchesPrefix({ name: 'other-sd-01-hero' }, 'sd-01-'), false);
      assert.strictEqual(cleanup.variableMatchesPrefix({ cssVariableName: 'sd-01-accent' }, 'sd-01-'), true);
      assert.strictEqual(cleanup.variableMatchesPrefix({ cssVariableName: 'other-sd-01-accent' }, 'sd-01-'), false);

      const cli = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'cleanup.cjs'), '--prefix', ''], { encoding: 'utf8' });
      assert.notStrictEqual(cli.status, 0);
      assert(cli.stderr.includes('Refused'));
    });

    await test('build.cjs parses args, prefers fragment.html over stale payload.json, and supports --patch', () => {
      const args = build.parseArgs(['/tmp/out', '--title', 'Test Page', '--status', 'draft', '--insecure', '--patch', 'a.css', '--patch=b.css']);
      assert.strictEqual(args.inputPath, '/tmp/out');
      assert.strictEqual(args.title, 'Test Page');
      assert.strictEqual(args.status, 'draft');
      assert.strictEqual(args.insecure, true);
      assert.deepStrictEqual(args.patchFiles, ['a.css', 'b.css']);
      assert.deepStrictEqual(build.extractRootChildIds({ root: { id: 1, children: [{ id: 100 }, { id: 105 }] } }), [100, 105]);

      // Single source of truth: edited fragment.html wins over stale payload.json
      const artDir = path.join(tmp, 'art-precedence');
      fs.mkdirSync(artDir, { recursive: true });
      fs.writeFileSync(path.join(artDir, 'fragment.html'), '<style>.p-a{color:blue}</style><div class="p-a">Edited</div>', 'utf8');
      fs.writeFileSync(
        path.join(artDir, 'payload.json'),
        JSON.stringify({ html: '<style>.p-a{color:red}</style><div class="p-a">Stale</div>', collection: 'col-a' }),
        'utf8'
      );
      fs.writeFileSync(path.join(artDir, 'report.json'), JSON.stringify({ prefix: 'p-', non_native_notes: ['note-1'] }), 'utf8');

      const loadedDir = build.loadConvertArtifact(artDir);
      assert(loadedDir.html.includes('Edited') && !loadedDir.html.includes('Stale'), 'fragment.html must override stale payload.json');
      assert.strictEqual(loadedDir.ignoredStalePayload, true);
      assert.strictEqual(loadedDir.payloadMeta.collection, 'col-a');
      assert.strictEqual(loadedDir.report.prefix, 'p-');

      // Direct fragment.html path also discovers sibling report.json
      const loadedFrag = build.loadConvertArtifact(path.join(artDir, 'fragment.html'));
      assert(loadedFrag.html.includes('Edited'));
      assert.strictEqual(loadedFrag.report.prefix, 'p-');

      // applyCssPatch appends inside <style>
      const patched = build.applyCssPatch('<style>.a{color:red;}</style><div class="a">Hi</div>', '.a { color: green; }');
      assert(/\.a\{color:red;\}\n\.a \{ color: green; \}\n<\/style>/.test(patched), `unexpected patched output: ${patched}`);
    });

    await test('run.cjs parses arguments and validates required options cleanly (offline)', () => {
      const parsed = runner.parseArgs([
        'ref.html',
        '--prefix', 'lp-',
        '--title', 'Landing',
        '--out', '/tmp/lp',
        '--breakpoints', 'bp.json',
        '--mode', 'preserve',
        '--patch', 'p1.css',
        '--patch=p2.css',
        '--extra-widths', '814,510',
        '--env-file', 'site.env',
        '--insecure',
        '--no-verify',
      ]);
      assert.strictEqual(parsed.input, 'ref.html');
      assert.strictEqual(parsed.prefix, 'lp-');
      assert.strictEqual(parsed.title, 'Landing');
      assert.strictEqual(parsed.outDir, '/tmp/lp');
      assert.strictEqual(parsed.breakpointsFile, 'bp.json');
      assert.strictEqual(parsed.mode, 'preserve');
      assert.deepStrictEqual(parsed.patchFiles, ['p1.css', 'p2.css']);
      assert.deepStrictEqual(parsed.extraWidths, [814, 510]);
      assert.strictEqual(parsed.envFile, 'site.env');
      assert.strictEqual(parsed.insecure, true);
      assert.strictEqual(parsed.verify, false);

      const rebuildParsed = runner.parseArgs(['ref.html', '--prefix', 'lp-', '--post-id', '42', '--skip-convert', '--out', '/tmp/lp']);
      assert.strictEqual(rebuildParsed.postId, 42);
      assert.strictEqual(rebuildParsed.skipConvert, true);

      assert.throws(() => runner.parseArgs(['--mode', 'bogus']), /Invalid --mode/);
      assert.throws(() => runner.parseArgs(['--post-id', '0']), /Invalid --post-id/);
      assert.throws(() => runner.parseArgs(['--unknown-flag']), /Unknown option/);

      const helpRun = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'run.cjs'), '--help'], { encoding: 'utf8' });
      assert.strictEqual(helpRun.status, 0);
      assert(helpRun.stderr.includes('--patch') && helpRun.stderr.includes('--post-id'));

      const missingTitle = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'run.cjs'), 'ref.html', '--prefix', 'lp-'], { encoding: 'utf8' });
      assert.notStrictEqual(missingTitle.status, 0);
      assert(missingTitle.stderr.includes('--title') || missingTitle.stderr.includes('--post-id'));
    });

    console.log('\n3. convert.cjs quirk workaround tests (offline)');

    await test('Quirk 1: calc(1px) border width simplified to plain length', async () => {
      assert.strictEqual(convert.simplifyCalc('border-top-width: calc(1px); border-bottom-width: calc(2 * 1px);'), 'border-top-width: 1px; border-bottom-width: 2px;');
      const f = writeHtml(tmp, 'q1-calc.html', `<!doctype html><html><head><style>
        .box { border-top-width: calc(1px); border-top-style: solid; border-top-color: #333; padding: 12px; }
      </style></head><body><div class="box">Hello</div></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q1-', mode: 'preserve', offline: true });
      assert(!/calc\(\s*1px\s*\)/.test(res.css), `calc(1px) should be simplified; got:\n${res.css}`);
      assert(/border-top(?:-width)?:\s*1px/.test(res.css), `expected plain 1px border width in:\n${res.css}`);
    });

    await test('Quirk 2: standalone border-color restated as full per-side shorthand', async () => {
      const f = writeHtml(tmp, 'q2-border.html', `<!doctype html><html><head><style>
        .btn { border: 2px solid #cbd5e1; padding: 8px 16px; }
        .btn:hover { border-color: #2563eb; }
      </style></head><body><a class="btn" href="/go">Go</a></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q2-', mode: 'preserve', offline: true });
      assert(/\.q2-btn:hover\s*\{[^}]*border-top:\s*2px solid rgb\(37, 99, 235\)|border-top:\s*2px solid #2563eb/.test(res.css), `expected full per-side border shorthand in:\n${res.css}`);
      assert(res.report.quirks_applied.standalone_border_color_restated >= 1);
    });

    await test('Quirk 3: grid-column: auto expanded to auto / auto', async () => {
      assert.strictEqual(convert.fixGridAuto('grid-column: auto; grid-row: auto;'), 'grid-column: auto / auto; grid-row: auto / auto;');
      const f = writeHtml(tmp, 'q3-grid.html', `<!doctype html><html><head><style>
        .grid { display: grid; grid-template-columns: repeat(3, 1fr); }
        .wide { grid-column: span 2 / span 2; }
        @media (max-width: 767px) { .wide { grid-column: auto; } }
      </style></head><body><div class="grid"><div class="wide">A</div><div>B</div></div></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q3-', mode: 'preserve', offline: true });
      assert(res.css.includes('grid-column: auto / auto'), `expected grid-column: auto / auto in:\n${res.css}`);
    });

    await test('Quirk 4: initial/unset/revert keywords concretized', async () => {
      const f = writeHtml(tmp, 'q4-reset.html', `<!doctype html><html><head><style>
        .panel { position: sticky; top: 20px; max-width: 400px; }
        @media (max-width: 767px) { .panel { position: initial; max-width: unset; top: revert; } }
      </style></head><body><aside class="panel">Sidebar</aside></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q4-', mode: 'preserve', offline: true });
      assert(!/:\s*(initial|unset|revert)\s*;/.test(res.css), `no initial/unset/revert should survive:\n${res.css}`);
      assert(res.css.includes('position: static'), `expected concrete position: static in:\n${res.css}`);
      assert(res.css.includes('max-width: none'), `expected concrete max-width: none in:\n${res.css}`);
      assert(res.report.quirks_applied.reset_keywords_concretized >= 3);
    });

    await test('Quirk 5: font stack promotes only loaded webfonts; never promotes emoji or unloaded named fonts', async () => {
      // Loaded webfont promoted first
      assert.strictEqual(
        convert.normalizeFontFamily('ui-sans-serif, -apple-system, BlinkMacSystemFont, "Inter", sans-serif', ['Inter']),
        '"Inter", ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif'
      );
      // System stack WITH Roboto loaded as webfont promotes Roboto
      assert.strictEqual(
        convert.normalizeFontFamily('-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', ['Roboto']),
        'Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
      );
      // System stack WITHOUT loaded webfont resolves to generic (never promotes Roboto)
      assert.strictEqual(
        convert.normalizeFontFamily('-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', []),
        'sans-serif'
      );
      assert.strictEqual(
        convert.normalizeFontFamily('ui-sans-serif, system-ui, "Segoe UI", Roboto, Arial, sans-serif', []),
        'system-ui, sans-serif'
      );
      // Tailwind default stack never promotes Apple Color Emoji / Segoe UI Emoji
      assert.strictEqual(
        convert.normalizeFontFamily('ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"', []),
        'system-ui, sans-serif'
      );
      // Mono & serif stacks without loaded webfonts resolve to generic keywords
      assert.strictEqual(
        convert.normalizeFontFamily('ui-monospace, Menlo, Monaco, Consolas, "Liberation Mono", monospace', []),
        'monospace'
      );
      assert.strictEqual(
        convert.normalizeFontFamily('ui-serif, Georgia, Cambria, "Times New Roman", Times, serif', []),
        'serif'
      );

      // Browser path (preserve): linked Google Font promoted
      const fWeb = writeHtml(tmp, 'q5-font-web.html', `<!doctype html><html><head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700&display=swap">
        <style>body { font-family: ui-sans-serif, system-ui, "DM Sans", sans-serif; }</style>
      </head><body><p>Text</p></body></html>`);
      const resWeb = await convert.convertHtmlToOxygen({ input: fWeb, prefix: 'q5w-', mode: 'preserve', offline: true });
      assert(/font-family:\s*"DM Sans"/.test(resWeb.css), `expected "DM Sans" promoted first in:\n${resWeb.css}`);

      // Browser path (preserve): system stack without loaded webfont never emits Roboto (including in :root vars)
      const fSys = writeHtml(tmp, 'q5-font-sys.html', `<!doctype html><html><head><style>
        :root { --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        body { font-family: var(--sans); }
        .direct { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      </style></head><body><p class="direct">System text</p></body></html>`);
      const resSys = await convert.convertHtmlToOxygen({ input: fSys, prefix: 'q5s-', mode: 'preserve', offline: true });
      assert(!/Roboto/i.test(resSys.css), `unloaded Roboto must not be emitted:\n${resSys.css}`);
      assert(resSys.css.includes('--q5s-sans: sans-serif;'), `expected :root font var resolved to sans-serif:\n${resSys.css}`);
      assert(resSys.report.font_stack_rewrites.length >= 1, 'report.font_stack_rewrites must list before/after');

      // Browser path (preserve): unloaded @font-face must not be promoted
      const fBrokenFace = writeHtml(tmp, 'q5-font-broken.html', `<!doctype html><html><head><style>
        @font-face { font-family: "BrokenWebFont"; src: url("http://127.0.0.1:1/missing.woff2"); }
        body { font-family: "BrokenWebFont", sans-serif; }
      </style></head><body><p>Fallback</p></body></html>`);
      const resBroken = await convert.convertHtmlToOxygen({ input: fBrokenFace, prefix: 'q5b-', mode: 'preserve', offline: true });
      assert(!/BrokenWebFont/i.test(resBroken.css), `unloaded @font-face must not be emitted:\n${resBroken.css}`);
      assert(/font-family:\s*sans-serif/.test(resBroken.css), `expected sans-serif fallback:\n${resBroken.css}`);

      // Browser path (merged + preserve): Tailwind emoji stack never promotes Apple Color Emoji
      const fEmoji = writeHtml(tmp, 'q5-font-emoji.html', `<!doctype html><html><head><style>
        :root { --tw-default-font: ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"; }
        html { font-family: var(--tw-default-font); }
        .card { padding: 16px; }
      </style></head><body><div class="card"><p>Tailwind default</p></div></body></html>`);
      const resEmojiMerged = await convert.convertHtmlToOxygen({ input: fEmoji, prefix: 'q5em-', mode: 'merged', offline: true });
      assert(!/Apple Color Emoji/i.test(resEmojiMerged.css), `merged mode must not promote Apple Color Emoji:\n${resEmojiMerged.css}`);
      assert(/font-family:\s*system-ui,\s*sans-serif/.test(resEmojiMerged.css), `expected system-ui, sans-serif in merged:\n${resEmojiMerged.css}`);
      assert(resEmojiMerged.report.font_stack_rewrites.some((r) => /Apple Color Emoji/.test(r.from) && r.to === 'system-ui, sans-serif'));
    });

    await test('Quirk 6b: button and form-control/element UA defaults derived from computed styles', async () => {
      const f = writeHtml(tmp, 'q6b-ua-controls.html', `<!doctype html><html><head><style>
        body { font-family: sans-serif; font-size: 16px; line-height: 1.5; color: #1e293b; }
        .menu-btn { display: none; background: transparent; border: none; color: inherit; }
        @media (max-width: 767px) { .menu-btn { display: inline-flex; } }
        .padded-btn { padding: 12px 24px; background: #2563eb; color: #fff; border: none; }
      </style></head><body>
        <button class="menu-btn">Menu</button>
        <button class="plain-btn">Plain</button>
        <button class="padded-btn">CTA</button>
        <input class="inp" type="text" placeholder="Email">
        <select class="sel"><option>One</option></select>
        <textarea class="ta">Note</textarea>
        <table><tr><th>Head</th><td>Cell</td></tr></table>
        <hr>
        <blockquote>Quote</blockquote>
        <figure>Fig</figure>
        <details><summary>More</summary><p>Detail</p></details>
      </body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q6b-', mode: 'preserve', offline: true });
      // Responsive menu button (no authored padding, hidden on desktop) must get UA 1px 6px padding
      assert(/q6b-ua-button[^{]*\{[^}]*padding-top:\s*1px/.test(res.css) && /q6b-ua-button[^{]*\{[^}]*padding-left:\s*6px/.test(res.css), `expected button UA padding 1px 6px in:\n${res.css}`);
      // Plain unstyled button must also restate UA border and background-color
      assert(/q6b-ua-button[^{]*\{[^}]*background-color:\s*rgb\(239,\s*239,\s*239\)/.test(res.css), `expected plain button UA background in:\n${res.css}`);
      assert(/q6b-ua-button[^{]*\{[^}]*border:\s*2px outset/.test(res.css), `expected plain button UA border in:\n${res.css}`);
      // Input, textarea, table cells, hr, blockquote, figure, summary UA defaults restated
      assert(/q6b-ua-input[^{]*\{[^}]*padding-left:\s*2px/.test(res.css), `expected input UA padding in:\n${res.css}`);
      assert(/q6b-ua-textarea[^{]*\{[^}]*padding-top:\s*2px/.test(res.css), `expected textarea UA padding in:\n${res.css}`);
      assert(/q6b-ua-td[^{]*\{[^}]*padding-top:\s*1px/.test(res.css), `expected td UA padding in:\n${res.css}`);
      assert(/q6b-ua-th[^{]*\{[^}]*text-align:\s*center/.test(res.css), `expected th UA text-align in:\n${res.css}`);
      assert(/q6b-ua-hr[^{]*\{[^}]*border:\s*1px inset/.test(res.css), `expected hr UA border in:\n${res.css}`);
      assert(/q6b-ua-blockquote[^{]*\{[^}]*margin-inline-start:\s*40px/.test(res.css), `expected blockquote UA margin in:\n${res.css}`);
      assert(/q6b-ua-figure[^{]*\{[^}]*margin-inline-start:\s*40px/.test(res.css), `expected figure UA margin in:\n${res.css}`);
      assert(/q6b-ua-summary[^{]*\{[^}]*display:\s*list-item/.test(res.css), `expected summary UA display in:\n${res.css}`);
      assert(/q6b-ua-input[^{]*\{[^}]*box-sizing:\s*content-box/.test(res.css), `expected input UA box-sizing in:\n${res.css}`);

      // Bare unstyled HTML page must restate browser body UA font-family (serif) and 8px margin
      const fBare = writeHtml(tmp, 'q6b-bare-body.html', `<!doctype html><html><body><h2>Bare</h2><button>Go</button></body></html>`);
      const resBare = await convert.convertHtmlToOxygen({ input: fBare, prefix: 'q6bb-', mode: 'preserve', offline: true });
      assert(/\.q6bb-page\s*\{[^}]*font-family:\s*serif/.test(resBare.css), `bare body must restate serif UA font:\n${resBare.css}`);
      assert(/\.q6bb-page\s*\{[^}]*margin-top:\s*8px/.test(resBare.css), `bare body must restate 8px UA margin:\n${resBare.css}`);

      // Styled button with explicit padding should not inherit a conflicting UA padding override
      const paddedClassMatch = res.html.match(/class="([^"]*q6b-padded-btn[^"]*)"/);
      assert(paddedClassMatch, 'padded-btn must be present');

      // Merged mode (non-Tailwind min-width CSS) must also restate button UA padding
      const fMerged = writeHtml(tmp, 'q6b-ua-merged.html', `<!doctype html><html><head><style>
        .mbtn { background: none; border: none; }
        @media (min-width: 768px) { .mbtn { display: none; } }
      </style></head><body><button class="mbtn">Menu</button></body></html>`);
      const resMerged = await convert.convertHtmlToOxygen({ input: fMerged, prefix: 'q6bm-', mode: 'auto', offline: true });
      assert.strictEqual(resMerged.report.mode, 'merged');
      assert(/padding:\s*1px 6px|padding-left:\s*6px/.test(resMerged.css), `merged mode must restate un-authored button padding:\n${resMerged.css}`);
      assert(!/@media \(max-width: 1119px\)/.test(resMerged.css), `merged mode must not emit spurious 1119px reset:\n${resMerged.css}`);
    });

    await test('Quirk 6: h1-h6 line-height and UA defaults restated', async () => {
      const f = writeHtml(tmp, 'q6-ua.html', `<!doctype html><html><head><style>
        body { line-height: 1.6; font-size: 16px; }
        .sub { color: #334155; }
      </style></head><body><h1>Title</h1><p class="sub">Paragraph</p></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q6-', mode: 'preserve', offline: true });
      assert(/q6-ua-h1[^{]*\{[^}]*line-height:\s*inherit/.test(res.css), `expected h1 line-height restated in:\n${res.css}`);
      assert(/q6-ua-p[^{]*\{[^}]*margin-top:\s*1em/.test(res.css), `expected p UA margin restated in:\n${res.css}`);
    });

    await test('Quirk 7: layout props next to display:none moved to showing breakpoint', async () => {
      const f = writeHtml(tmp, 'q7-none.html', `<!doctype html><html><head><style>
        .burger { display: none; align-items: center; justify-content: center; gap: 8px; width: 40px; height: 40px; }
        @media (max-width: 767px) { .burger { display: inline-flex; } }
      </style></head><body><button class="burger">Menu</button></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q7-', mode: 'preserve', offline: true });
      const baseMatch = res.css.match(/\.q7-burger\s*\{([^}]*)\}/);
      assert(baseMatch && !/align-items|justify-content|gap/.test(baseMatch[1]), `layout props must be removed from display:none base rule:\n${res.css}`);
      const mqMatch = res.css.match(/@media \(max-width: 767px\)\s*\{[\s\S]*?\.q7-burger\s*\{([^}]*)\}/);
      assert(mqMatch && /align-items:\s*center/.test(mqMatch[1]) && /justify-content:\s*center/.test(mqMatch[1]), `layout props must move to showing breakpoint:\n${res.css}`);
      assert(res.report.quirks_applied.display_none_layout_moved >= 1);
    });

    await test('Quirk 8: per-selector @media cascade inversion gets late fix class', async () => {
      const f = writeHtml(tmp, 'q8-cascade.html', `<!doctype html><html><head><style>
        .grid { display: grid; grid-template-columns: 1fr 1fr 1fr; }
        .featured { grid-template-columns: 2fr 1fr; }
        @media (max-width: 767px) { .grid { grid-template-columns: 1fr; } }
      </style></head><body><div class="grid featured"><div>A</div><div>B</div></div></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q8-', mode: 'preserve', offline: true });
      assert(res.report.quirks_applied.cascade_fixes_added >= 1, `expected cascade fix class; got:\n${res.css}`);
      assert(res.html.includes('q8-fix-1'), 'element must receive q8-fix-1 class');
      assert(res.css.includes('.q8-fix-1 { }'), 'fix class must emit empty base placeholder last');
      assert(/@media \(max-width: 767px\)[\s\S]*\.q8-fix-1\s*\{[^}]*grid-template-columns:\s*1fr/.test(res.css));
    });

    await test('Quirk 9: custom --breakpoints JSON mapped verbatim & print dropped', async () => {
      const bpFile = path.join(tmp, 'custom-bp.json');
      fs.writeFileSync(bpFile, JSON.stringify({
        breakpoints: [
          { id: 'breakpoint_base', label: 'Desktop', minWidth: null, maxWidth: null, mediaQuery: null },
          { id: 'breakpoint_custom_mid', label: 'Mid', minWidth: null, maxWidth: 899, mediaQuery: '@media (max-width: 899px)' },
          { id: 'breakpoint_custom_sm', label: 'Small', minWidth: null, maxWidth: 519, mediaQuery: '@media (max-width: 519px)' },
        ],
      }));
      const f = writeHtml(tmp, 'q9-bp.html', `<!doctype html><html><head><style>
        .box { width: 900px; }
        @media (max-width: 880px) { .box { width: 100%; } }
        @media print { .box { display: none; } }
      </style></head><body><div class="box">B</div></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q9-', breakpointsFile: bpFile, mode: 'preserve', offline: true });
      assert(res.css.includes('@media (max-width: 899px)'), `expected custom breakpoint query in:\n${res.css}`);
      assert(!res.css.includes('@media print'), 'print query should be dropped');
      assert(res.report.dropped_media.some((m) => m.includes('print')));
      assert(res.report.breakpoint_remaps.some((r) => r.original_query.includes('880px') && r.oxygen_media_query === '@media (max-width: 899px)' && r.diff_range_px[0] === 881 && r.diff_range_px[1] === 899));
    });

    await test('Quirk 9b: breakpoint remaps reported in report.json (preserve + merged) and warned on stderr', async () => {
      const fPres = writeHtml(tmp, 'q9b-pres.html', `<!doctype html><html><head><style>
        .box { width: 100%; background: #e2e8f0; }
        @media (max-width: 860px) { .box { background: #ef4444; } }
        @media (max-width: 767px) { .box { padding: 8px; } }
        @media (max-width: 540px) { .box { background: #22c55e; } }
      </style></head><body><div class="box">B</div></body></html>`);
      const outDir = path.join(tmp, 'q9b-out');
      const cli = spawnSync(
        process.execPath,
        [path.join(SCRIPTS_DIR, 'convert.cjs'), fPres, '--prefix', 'q9b-', '--mode', 'preserve', '--offline', '--out', outDir],
        { encoding: 'utf8' }
      );
      assert.strictEqual(cli.status, 0, `convert CLI failed: ${cli.stderr}`);
      const rep = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
      const r860 = rep.breakpoint_remaps.find((r) => r.original_query.includes('860px'));
      const r540 = rep.breakpoint_remaps.find((r) => r.original_query.includes('540px'));
      const r767 = rep.breakpoint_remaps.find((r) => r.original_query.includes('767px'));
      assert(r860 && r860.oxygen_media_query === '@media (max-width: 767px)', `expected 860->767 remap: ${JSON.stringify(rep.breakpoint_remaps)}`);
      assert.deepStrictEqual(r860.diff_range_px, [768, 860]);
      assert.strictEqual(r860.probe_width, 814);
      assert(r540 && r540.oxygen_media_query === '@media (max-width: 479px)');
      assert.deepStrictEqual(r540.diff_range_px, [480, 540]);
      assert.strictEqual(r540.probe_width, 510);
      assert.strictEqual(r767, undefined, 'exact Oxygen breakpoint 767px must not be reported as a remap');
      assert(cli.stderr.includes('Warning: remapped @media') && cli.stderr.includes('768-860px'), `expected stderr remap warning:\n${cli.stderr}`);
      // stdout must stay valid JSON
      const stdoutSummary = JSON.parse(cli.stdout);
      assert(Array.isArray(stdoutSummary.breakpoint_remaps) && stdoutSummary.breakpoint_remaps.length === 2);

      // Merged mode: Tailwind sm: (min-width: 640px) remaps, md: (min-width: 768px) matches exactly
      const fMrg = writeHtml(tmp, 'q9b-merged.html', `<!doctype html><html><head><style>
        .grid { display: grid; grid-template-columns: 1fr; }
        @media (min-width: 640px) { .sm\\:cols-2 { grid-template-columns: 1fr 1fr; } }
        @media (min-width: 768px) { .md\\:cols-3 { grid-template-columns: 1fr 1fr 1fr; } }
      </style></head><body><div class="grid sm:cols-2 md:cols-3"><div>A</div><div>B</div></div></body></html>`);
      const resMrg = await convert.convertHtmlToOxygen({ input: fMrg, prefix: 'q9bm-', mode: 'merged', offline: true });
      const r640 = resMrg.report.breakpoint_remaps.find((r) => r.original_query.includes('640px'));
      const r768 = resMrg.report.breakpoint_remaps.find((r) => r.original_query.includes('768px'));
      assert(r640 && r640.diff_range_px[0] === 640 && r640.diff_range_px[1] === 767, `expected 640-767 remap in merged mode: ${JSON.stringify(resMrg.report.breakpoint_remaps)}`);
      assert.strictEqual(r768, undefined, 'exact min-width: 768px matches max-width: 767px boundary without remap');
    });

    await test('Quirk 10 & 11: variable font opsz + non-16px root rem-to-px conversion', async () => {
      const f = writeHtml(tmp, 'q10-11.html', `<!doctype html><html><head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400&display=swap">
        <style>
          html { font-size: 18px; }
          body { font-family: "Newsreader", Georgia, serif; }
          .lead { font-size: 2rem; margin-bottom: 1.5rem; }
        </style>
      </head><body><p class="lead">Editorial</p></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q10-', mode: 'preserve', offline: true });
      assert(res.css.includes('font-optical-sizing: none'), 'root wrapper must set font-optical-sizing: none');
      assert(res.css.includes("font-variation-settings: 'opsz' 16"), `Newsreader must pin opsz 16 in:\n${res.css}`);
      assert(res.css.includes('font-size: 36px') && res.css.includes('margin-bottom: 27px'), `rem must convert using 18px root:\n${res.css}`);
    });

    await test('Quirk 12 & 13: data-URI SVG kept, inline SVG sized, empty img warned, scripts/on* stripped, RTL kept', async () => {
      const f = writeHtml(tmp, 'q12-13.html', `<!doctype html><html lang="ar" dir="rtl"><head><style>
        .hero { background: none; }
        .btn { font: inherit; }
      </style></head><body>
        <img class="logo" src="${SVG_LOGO_BLUE}" alt="Logo" width="28" height="28">
        <img class="broken" src="" alt="Missing">
        <svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>
        <form><input type="text" placeholder="Name"><button class="btn" onclick="alert(1)" style="color:red">Send</button></form>
        <script>window.__ran = 1;</script>
      </body></html>`);
      const outDir = path.join(tmp, 'q12-out');
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q12-', out: outDir, mode: 'preserve', offline: true });
      assert(fs.existsSync(path.join(outDir, 'fragment.html')));
      assert(fs.existsSync(path.join(outDir, 'payload.json')));
      assert(fs.existsSync(path.join(outDir, 'report.json')));
      assert(res.html.includes('data:image/svg+xml,'), 'data:image/svg+xml img src must pass through untouched');
      assert(res.html.includes('dir="rtl"') && res.html.includes('lang="ar"'), 'dir and lang must be preserved on root wrapper');
      assert(!res.html.includes('<script') && !res.html.includes('onclick='), 'scripts and on* handlers must be stripped');
      assert(!res.html.includes('style='), 'inline style attributes must be lifted to classes');
      assert(/q12-icon-24x24\s*\{[^}]*width:\s*24px;\s*height:\s*24px/.test(res.css), `inline svg must receive explicit size class:\n${res.css}`);
      assert(res.css.includes('background-color: transparent') && !res.css.includes('background: none'), 'background: none expanded');
      assert(res.report.limitations.empty_src_imgs.length === 1, 'empty src img must be flagged');
      assert(res.report.limitations.buttons_converted_to_textlink === 1);
      assert(res.report.limitations.forms_plain_inputs_only === 1);
      assert(res.report.limitations.scripts_stripped === 1);
      assert(res.report.limitations.event_handlers_stripped === 1);
    });

    await test('Merged mode: Tailwind-style --tw-* variables + min-width media + escaped :hover mapped cleanly', async () => {
      const f = writeHtml(tmp, 'q14-tw.html', `<!doctype html><html><head><style>
        *, ::before, ::after { --tw-bg-opacity: 1; box-sizing: border-box; }
        .bg-slate-900 { background-color: rgb(15 23 42 / var(--tw-bg-opacity)); }
        .grid { display: grid; }
        .grid-cols-1 { grid-template-columns: repeat(1, minmax(0, 1fr)); }
        @media (min-width: 768px) {
          .md\\:grid-cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
          .md\\:hover\\:text-red-500:hover { color: #ef4444; }
        }
        ul { list-style: none; margin: 0; padding: 0; }
      </style></head><body class="bg-slate-900">
        <div class="grid grid-cols-1 md:grid-cols-3"><a class="md:hover:text-red-500" href="#a">1</a><div>2</div><div>3</div></div>
        <ul><li>One</li></ul>
      </body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q14-', mode: 'auto', offline: true });
      assert.strictEqual(res.report.mode, 'merged', 'auto mode should pick merged for Tailwind/min-width CSS');
      assert(!res.css.includes('--tw-'), `--tw-* vars must be resolved:\n${res.css}`);
      assert(/repeat\(3,\s*minmax\(0(?:px)?,\s*1fr\)\)/.test(res.css), `desktop base must have 3-col grid:\n${res.css}`);
      assert(/@media \(max-width: 767px\)[\s\S]*repeat\(1,\s*minmax\(0(?:px)?,\s*1fr\)\)/.test(res.css), `mobile <=767 must reset to 1-col grid:\n${res.css}`);
      assert(/:hover\s*\{[^}]*color:\s*rgb\(239, 68, 68\)/.test(res.css), `escaped :hover state must survive:\n${res.css}`);
      assert(/list-style(?:-type)?:\s*none/.test(res.css), `ul must emit explicit list-style none:\n${res.css}`);
    });

    await test('Merged mode: escaped Tailwind arbitrary hex color .text-\\[#731B19\\] does not get ID specificity', async () => {
      const f = writeHtml(tmp, 'q15-spec.html', `<!doctype html><html><head><style>
        .text-\\[\\#731B19\\] { color: #731b19; }
        .text-stone-500 { color: #78716c; }
      </style></head><body><div class="text-[#731B19] text-stone-500">Badge</div></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q15-', mode: 'merged', offline: true });
      assert(res.css.includes('rgb(120, 113, 108)'), `later class .text-stone-500 must win over .text-[#731B19]; got:\n${res.css}`);
    });

    await test('Preserve mode: RTL <ul> preserves logical padding-inline-start UA default', async () => {
      const f = writeHtml(tmp, 'q16-rtl-ul.html', `<!doctype html><html dir="rtl" lang="ar"><head><style>
        .list { margin-top: 16px; }
      </style></head><body><ul class="list"><li>عنصر</li></ul></body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: f, prefix: 'q16-', mode: 'preserve', offline: true });
      assert(res.css.includes('padding-inline-start: 40px'), `RTL ul must emit logical padding-inline-start: 40px:\n${res.css}`);
    });

    console.log('\n4. verify.cjs unit & seeded-defect tests (offline local-vs-local)');

    await test('verify.cjs parseOxygenNodeId parses standard, bde, autogenerated, and paired base classes', () => {
      assert.deepStrictEqual(verify.parseOxygenNodeId(['oxy-heading', 'oxy-heading-1310-104', 'sd-title']), {
        base: 'oxy-heading',
        postId: 1310,
        nodeId: 104,
        className: 'oxy-heading-1310-104',
      });
      assert.strictEqual(verify.parseOxygenNodeId('bde-text-42-19').nodeId, 19);
      assert.strictEqual(verify.parseOxygenNodeId('autogenerated-oe-box-10-55').nodeId, 55);
      assert.strictEqual(verify.parseOxygenNodeId(['custom-el', 'custom-el-77-33']).nodeId, 33);
      assert.strictEqual(verify.parseOxygenNodeId(['sd-01-2', 'card-1-2']), null);
    });

    const baseHtml = (overrides = {}) => `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { font-family: Arial, sans-serif; color: #0f172a; background: #ffffff; padding: 24px; }
      header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 32px; }
      .nav { display: flex; gap: 16px; }
      .nav a { color: #1e293b; text-decoration: none; font-size: 16px; }
      h1 { font-size: 32px; color: ${overrides.h1Color || '#0f172a'}; margin-bottom: 12px; }
      .price { font-size: 24px; font-weight: 700; color: #2563eb; margin-bottom: 12px; }
      .box { width: ${overrides.boxWidth || '100%'}; height: 40px; background: #e2e8f0; }
      ${overrides.extraCss || ''}
    </style></head><body><main id="oxy-main"><div class="oxy-container oxy-container-500-100">
      <header>
        <div class="oxy-image oxy-image-500-108"><img id="brand-logo" src="${overrides.logoSrc || SVG_LOGO_BLUE}" alt="Acme" width="28" height="28"></div>
        <nav class="nav">
          <a class="oxy-text-link oxy-text-link-500-109" href="${overrides.pricingHref !== undefined ? overrides.pricingHref : '/pricing'}">Pricing</a>
          <a class="oxy-text-link oxy-text-link-500-110" href="#features">Features</a>
        </nav>
      </header>
      <section id="features">
        <h1 class="oxy-heading oxy-heading-500-104">${overrides.h1Text || 'Build Faster'}</h1>
        <p class="price oxy-text oxy-text-500-105">${overrides.priceText || '$49/mo'}</p>
        <div class="box oxy-container oxy-container-500-112">Card content</div>
      </section>
    </div></main></body></html>`;

    const refFile = writeHtml(tmp, 'v-ref.html', baseHtml());

    await test('verify.cjs identical local vs local -> pass and compact JSON <= 2048 bytes', async () => {
      const rep = await verify.verifyPages({
        reference: refFile,
        live: refFile,
        widths: [1440, 390],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rep.verdict, 'pass', `expected pass, got findings: ${JSON.stringify(rep.findings)}`);
      assert.strictEqual(rep.summary.findings_count, 0);
      const compact = verify.buildCompactVerdict(rep);
      const bytes = Buffer.byteLength(JSON.stringify(compact), 'utf8');
      assert(bytes <= verify.COMPACT_BYTE_LIMIT, `compact JSON must be <= 2048B, got ${bytes}B`);
    });

    await test('verify.cjs catches swapped tiny 28x28 logo with node_id', async () => {
      const liveSwap = writeHtml(tmp, 'v-swap-logo.html', baseHtml({ logoSrc: SVG_LOGO_RED }));
      const rep = await verify.verifyPages({
        reference: refFile,
        live: liveSwap,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rep.verdict, 'fail');
      const f = rep.findings.find((x) => x.kind === 'image_pixel_mismatch');
      assert(f, `expected image_pixel_mismatch in ${JSON.stringify(rep.findings)}`);
      assert.strictEqual(f.oxygen_node_id, 108);
    });

    await test('verify.cjs catches Oxygen grey 540x540 placeholder SVG', async () => {
      const livePh = writeHtml(tmp, 'v-placeholder.html', baseHtml({ logoSrc: SVG_OXYGEN_PLACEHOLDER }));
      const rep = await verify.verifyPages({
        reference: refFile,
        live: livePh,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rep.verdict, 'fail');
      const f = rep.findings.find((x) => x.kind === 'oxygen_placeholder');
      assert(f, `expected oxygen_placeholder in ${JSON.stringify(rep.findings)}`);
      assert.strictEqual(f.oxygen_node_id, 108);
    });

    await test('verify.cjs catches changed text ($49/mo -> $99/mo) with node_id', async () => {
      const liveText = writeHtml(tmp, 'v-text.html', baseHtml({ priceText: '$99/mo' }));
      const rep = await verify.verifyPages({
        reference: refFile,
        live: liveText,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rep.verdict, 'fail');
      const f = rep.findings.find((x) => x.kind === 'text_mismatch');
      assert(f, `expected text_mismatch in ${JSON.stringify(rep.findings)}`);
      assert.strictEqual(f.ref, '$49/mo');
      assert.strictEqual(f.live, '$99/mo');
      assert.strictEqual(f.oxygen_node_id, 105);
    });

    await test('verify.cjs catches broken href (/pricing -> /wrong) with node_id', async () => {
      const liveHref = writeHtml(tmp, 'v-href.html', baseHtml({ pricingHref: '/wrong' }));
      const rep = await verify.verifyPages({
        reference: refFile,
        live: liveHref,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rep.verdict, 'fail');
      const f = rep.findings.find((x) => x.kind === 'href_mismatch');
      assert(f, `expected href_mismatch in ${JSON.stringify(rep.findings)}`);
      assert.strictEqual(f.ref, '/pricing');
      assert.strictEqual(f.live, '/wrong');
      assert.strictEqual(f.oxygen_node_id, 109);
    });

    await test('verify.cjs catches horizontal overflow on mobile with node_id', async () => {
      const liveOv = writeHtml(tmp, 'v-overflow.html', baseHtml({ boxWidth: '640px' }));
      const rep = await verify.verifyPages({
        reference: refFile,
        live: liveOv,
        widths: [390],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rep.verdict, 'fail');
      const f = rep.findings.find((x) => x.kind === 'horizontal_overflow');
      assert(f, `expected horizontal_overflow in ${JSON.stringify(rep.findings)}`);
      assert.strictEqual(f.oxygen_node_id, 112);
    });

    await test('verify.cjs catches colour change with node_id', async () => {
      const liveCol = writeHtml(tmp, 'v-color.html', baseHtml({ h1Color: '#dc2626' }));
      const rep = await verify.verifyPages({
        reference: refFile,
        live: liveCol,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rep.verdict, 'fail');
      const f = rep.findings.find((x) => x.kind === 'style_mismatch' && x.property === 'color');
      assert(f, `expected color style_mismatch in ${JSON.stringify(rep.findings)}`);
      assert.strictEqual(f.oxygen_node_id, 104);
    });

    await test('verify.cjs effective font comparison: passes equivalent system stacks, fails genuinely different rendered fonts', async () => {
      const refSys = writeHtml(tmp, 'v-font-sys-ref.html', baseHtml({
        extraCss: 'body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
      }));
      const liveGeneric = writeHtml(tmp, 'v-font-sys-live-ok.html', baseHtml({
        extraCss: 'body { font-family: sans-serif; }',
      }));
      const repOk = await verify.verifyPages({
        reference: refSys,
        live: liveGeneric,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(repOk.verdict, 'pass', `equivalent system stack vs sans-serif must pass; got: ${JSON.stringify(repOk.findings)}`);
      assert.strictEqual(repOk.findings.filter((x) => x.property === 'font-family').length, 0);

      // Genuinely different rendered font (serif or monospace or bare Apple Color Emoji fallback) must fail
      const liveDiff = writeHtml(tmp, 'v-font-sys-live-bad.html', baseHtml({
        extraCss: 'body { font-family: monospace; }',
      }));
      const repBad = await verify.verifyPages({
        reference: refSys,
        live: liveDiff,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(repBad.verdict, 'fail');
      const ffFinding = repBad.findings.find((x) => x.kind === 'style_mismatch' && x.property === 'font-family');
      assert(ffFinding, `expected font-family style_mismatch when rendered font differs; got: ${JSON.stringify(repBad.findings)}`);
      assert.strictEqual(ffFinding.ref, 'sans-serif');
      assert.strictEqual(ffFinding.live, 'monospace');

      // Tailwind emoji stack: system-ui passes, bare "Apple Color Emoji" fails
      const refTw = writeHtml(tmp, 'v-font-tw-ref.html', baseHtml({
        extraCss: 'body { font-family: ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji"; }',
      }));
      const liveTwOk = writeHtml(tmp, 'v-font-tw-ok.html', baseHtml({
        extraCss: 'body { font-family: system-ui; }',
      }));
      const liveTwBad = writeHtml(tmp, 'v-font-tw-bad.html', baseHtml({
        extraCss: 'body { font-family: "Apple Color Emoji"; }',
      }));
      const repTwOk = await verify.verifyPages({
        reference: refTw,
        live: liveTwOk,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(repTwOk.verdict, 'pass', `Tailwind default vs system-ui must pass: ${JSON.stringify(repTwOk.findings)}`);
      const repTwBad = await verify.verifyPages({
        reference: refTw,
        live: liveTwBad,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(repTwBad.verdict, 'fail');
      assert(repTwBad.findings.some((x) => x.kind === 'style_mismatch' && x.property === 'font-family'), 'bare Apple Color Emoji must fail font-family check');
    });

    await test('verify.cjs --report auto-probes breakpoint_remaps as breakpoint_shift; --extra-widths verifies strictly', async () => {
      const refBp = writeHtml(tmp, 'v-bp-ref.html', baseHtml({
        extraCss: '@media (max-width: 860px) { .box { height: 220px; background: #ef4444; } }',
      }));
      const liveBp = writeHtml(tmp, 'v-bp-live.html', baseHtml({
        extraCss: '@media (max-width: 767px) { .box { height: 220px; background: #ef4444; } }',
      }));
      const reportFile = path.join(tmp, 'v-bp-report.json');
      fs.writeFileSync(
        reportFile,
        JSON.stringify({
          breakpoint_remaps: [
            {
              original_query: '(max-width: 860px)',
              oxygen_breakpoint: 'breakpoint_phone_landscape',
              oxygen_media_query: '@media (max-width: 767px)',
              diff_range_px: [768, 860],
              probe_width: 814,
            },
          ],
        }),
        'utf8'
      );

      // With --report: standard widths pass, 814px probed and surfaced as distinct breakpoint_shift finding
      const repShift = await verify.verifyPages({
        reference: refBp,
        live: liveBp,
        widths: [1440, 900, 600, 390],
        extraWidths: [],
        reportPath: reportFile,
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(repShift.verdict, 'pass', `expected pass with breakpoint_shift finding; got: ${JSON.stringify(repShift.findings)}`);
      assert.strictEqual(repShift.summary.breakpoint_shift_count, 1);
      assert(repShift.widths['814'] && repShift.widths['814'].breakpoint_shift === true);
      const sf = repShift.findings.find((f) => f.kind === 'breakpoint_shift' && f.severity === 'breakpoint_shift');
      assert(sf && sf.widths.includes(814), `expected breakpoint_shift finding at 814px: ${JSON.stringify(repShift.findings)}`);
      const compact = verify.buildCompactVerdict(repShift);
      assert(Buffer.byteLength(JSON.stringify(compact), 'utf8') <= verify.COMPACT_BYTE_LIMIT);
      assert(compact.findings.some((f) => f.kind === 'breakpoint_shift' && f.sev === 'breakpoint_shift'));

      // With --extra-widths 814 (explicit verified width, no --report): fails strictly
      const repStrict = await verify.verifyPages({
        reference: refBp,
        live: liveBp,
        widths: [1440, 900],
        extraWidths: [814],
        reportPath: null,
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(repStrict.verdict, 'fail');
      assert.strictEqual(repStrict.widths['814'].pass, false);
    });

    await test('verify.cjs returns inconclusive on missing target file', async () => {
      const rep = await verify.verifyPages({
        reference: refFile,
        live: path.join(tmp, 'does-not-exist.html'),
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rep.verdict, 'inconclusive');
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\nSkill tests complete: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

runAll().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
