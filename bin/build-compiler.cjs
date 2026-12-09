#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'compiler', 'src');
const OUT_FILE = path.join(ROOT, 'compiler', 'ohc-compiler.js');

const MODULE_ORDER = [
  'utils.js',
  'selectors.js',
  'media-bands.js',
  'collect-rules.js',
  'host-defaults.js',
  'match-cascade.js',
  'resolve-special.js',
  'resolve.js',
  'optimize-decls.js',
  'optimize-classes.js',
  'synthesize.js',
  'emit-css.js',
  'emit-html.js',
  'index.js'
];

function build() {
  const chunks = [];
  chunks.push('/* OHC Compiler - Built from compiler/src/*.js. Do not edit directly. */');
  chunks.push('(function (global) {');
  chunks.push("'use strict';");

  for (const mod of MODULE_ORDER) {
    const filePath = path.join(SRC_DIR, mod);
    if (!fs.existsSync(filePath)) {
      throw new Error('Missing compiler module: ' + filePath);
    }
    const content = fs.readFileSync(filePath, 'utf8');
    chunks.push('\n// ===== ' + mod + ' =====\n');
    chunks.push(content.trimEnd());
  }

  chunks.push('\n})(typeof window !== "undefined" ? window : globalThis);\n');
  const output = chunks.join('\n');
  fs.writeFileSync(OUT_FILE, output, 'utf8');
  console.log(`Built ${path.relative(ROOT, OUT_FILE)} (${Buffer.byteLength(output, 'utf8')} bytes, ${MODULE_ORDER.length} modules)`);
}

if (require.main === module) {
  build();
}

module.exports = { build, OUT_FILE, MODULE_ORDER };
