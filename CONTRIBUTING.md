# Contributing

Contributions to `oxygen-html-converter` are welcome.

## Most Useful Contributions

- Reproducible bug reports with minimal HTML/CSS inputs
- Compiler or sanitizer regression tests
- Fixes to `compiler/src/` (rebuilt via `npm run build:compiler`) or `src/Import/`

## Development Setup

1. Install PHP dependencies: `composer install`
2. Install Node dependencies: `npm ci`
3. Ensure Chromium is installed (or set `OHC_CHROMIUM` to Playwright's Chromium binary).

## Test Commands

- Build compiler bundle: `npm run build:compiler`
- JS unit & freshness tests: `npm run test:js`
- Visual/dialect-lint self-test: `npm run test:visual`
- Compiler render-parity tests: `npm run test:compiler`
- Admin UI Playwright harness: `npm run test:admin-ui`
- PHP unit tests: `composer test`
- PHPStan: `composer lint:phpstan`
- PHPCS: `composer lint:phpcs`
- Readme validation: `composer validate:readme`

## Pull Request Guidelines

- Keep changes scoped and accompanied by unit or compiler tests.
- If you edit `compiler/src/*.js`, commit the rebuilt `compiler/ohc-compiler.js`.
- Do not commit ZIPs, screenshots, or temporary build outputs.
