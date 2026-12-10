# Release Checklist

Run all checks from the plugin root before tagging a release:

1. **Version consistency**
   - Confirm `Version` header and `OXY_HTML_CONVERTER_VERSION` in `oxygen-html-converter.php` match.
   - Confirm `readme.txt` `Stable tag` and `= <version> =` changelog entry match.
   - Update `CHANGELOG.md`.

2. **Compiler bundle freshness**
   - Rebuild if `compiler/src/*.js` changed: `npm run build:compiler`.
   - Verify freshness: `npm run test:js` (includes `compiler-bundle-freshness`).

3. **Automated verification**
   - `composer validate --strict`
   - `composer test` (PHPUnit Unit suite)
   - `composer lint:phpstan` (0 errors across `src/`)
   - `composer lint:phpcs` (0 errors across `oxygen-html-converter.php`, `uninstall.php`, `src/`)
   - `composer validate:readme` (`scripts/validate-readme.php`)
   - `npm run test:js`
   - `npm run test:visual`
   - `npm run test:compiler`
   - `npm run test:admin-ui`
   - `npm run check:release-hygiene`

4. **Translations**
   - Regenerate `languages/oxygen-html-converter.pot` on a host with WP-CLI: `npm run i18n:make-pot`.

5. **Package build & verification**
   - `npm run release:verify` (or `npm run build:zip`).
   - Confirm the ZIP contains `oxygen-html-converter.php`, `src/`, `assets/`, `languages/`, `compiler/ohc-compiler.js`, `compiler/host-modern.css`, `compiler/host-normalize.css`, `README.md`, `readme.txt`, `LICENSE`, `uninstall.php` — and excludes `compiler/src/`, `bin/`, `tests/`, `fixtures/`, `docs/`, `scripts/`, `vendor/`, `node_modules/`.
