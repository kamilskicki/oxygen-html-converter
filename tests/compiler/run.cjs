#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TEST_DIR = __dirname;
const files = fs.readdirSync(TEST_DIR)
  .filter((f) => f.endsWith('.test.cjs'))
  .sort();

let passed = 0;
let failed = 0;
const tStart = Date.now();

for (const file of files) {
  const fullPath = path.join(TEST_DIR, file);
  const t0 = Date.now();
  const res = spawnSync(process.execPath, [fullPath], {
    stdio: 'inherit',
    env: process.env
  });
  const ms = Date.now() - t0;
  if (res.status === 0) {
    passed++;
    console.log(`  ok   ${file} (${ms}ms)`);
  } else {
    failed++;
    console.error(`  FAIL ${file} (exit ${res.status}, ${ms}ms)`);
  }
}

const totalMs = Date.now() - tStart;
console.log(`\nCompiler tests: ${passed} passed, ${failed} failed (${files.length} total, ${totalMs}ms)`);
process.exit(failed > 0 ? 1 : 0);
