# HTML Importer for Oxygen Core Agent Notes

The workspace-level instructions from the parent workspace `AGENTS.md` remain authoritative for this repository.

## Canonical Boundaries

- Runtime plugin code lives in `src/`, `assets/`, `compiler/ohc-compiler.js`, `compiler/host-modern.css`, `compiler/host-normalize.css`, `languages/`, `oxygen-html-converter.php`, and `uninstall.php`.
- Compiler source modules live in `compiler/src/*.js` and compile to `compiler/ohc-compiler.js` via `npm run build:compiler`.
- Canonical 40-fixture corpus lives in `fixtures/html/` and is indexed by `fixtures/html/fixture-index.json`.
- CLI entrypoint for headless compilation: `node bin/ohc-compile.cjs <input.html> --out <dir>`.
- Generated reports, screenshots, ZIP files, caches, credentials, and database dumps must never be committed.

## Verification Gates

```bash
composer install
npm ci
npm run test:js
npm run test:visual
npm run test:compiler
npm run test:admin-ui
composer test
composer lint:phpstan
composer lint:phpcs
composer validate:readme
```

## Staging Environment

- URL: `https://oxyconvo.lab`
- SSH alias: `oxyconvo.lab`
- WordPress root: `/var/www/wordpress`
- Never commit SSH identities, WordPress credentials, cookies, database dumps, or staging backups.
