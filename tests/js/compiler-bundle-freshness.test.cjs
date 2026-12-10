'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, OUT_FILE } = require('../../bin/build-compiler.cjs');

module.exports = async function run() {
  assert.ok(fs.existsSync(OUT_FILE), 'compiler/ohc-compiler.js must exist');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohc-bundle-check-'));
  const tmpOut = path.join(tmpDir, 'ohc-compiler.js');

  try {
    build(tmpOut);
    const committed = fs.readFileSync(OUT_FILE, 'utf8');
    const rebuilt = fs.readFileSync(tmpOut, 'utf8');
    assert.equal(
      committed,
      rebuilt,
      'compiler/ohc-compiler.js is out of date relative to compiler/src/*.js. Run: npm run build:compiler'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
};
