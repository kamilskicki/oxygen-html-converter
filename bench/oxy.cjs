#!/usr/bin/env node
'use strict';

// Thin benchmark wrapper around skills/oxygen-builder/scripts/oxy.cjs.
// Applies the throwaway staging defaults (~/.config/parity-bench/oxytest.env and
// --insecure for self-signed TLS) so bench/score-build.cjs and benchmark runs
// share one canonical Abilities REST client implementation.

const os = require('os');
const path = require('path');
const skillOxy = require('../skills/oxygen-builder/scripts/oxy.cjs');

const DEFAULT_ENV_PATH = path.join(os.homedir(), '.config', 'parity-bench', 'oxytest.env');

function loadEnvConfig(envPath = process.env.OXY_ENV_FILE || DEFAULT_ENV_PATH) {
  return skillOxy.loadConfig({ envFile: envPath, insecure: true });
}

module.exports = {
  ...skillOxy,
  loadEnvConfig,
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const hasEnvFlag = argv.some((a) => a === '--env-file' || a.startsWith('--env-file='));
  const hasInsecureFlag = argv.includes('--insecure');
  const isHelp = argv.length === 0 || argv.includes('-h') || argv.includes('--help');
  const forwarded = [...argv];
  if (!isHelp) {
    if (!hasEnvFlag && !process.env.OXY_ENV_FILE && !process.env.OXY_URL) {
      forwarded.push('--env-file', DEFAULT_ENV_PATH);
    }
    if (!hasInsecureFlag && !process.env.OXY_INSECURE) {
      forwarded.push('--insecure');
    }
  }
  skillOxy.main(forwarded).catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
