'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DEFAULT_OXYGEN_CANDIDATES = [
  process.env.OHC_OXYGEN_DIR || '',
  path.resolve(__dirname, '..', '..', '..', '..', 'oxygen'),
  path.resolve(__dirname, '..', '..', '..', '..', '..', 'oxygen'),
].filter(Boolean);

/**
 * Locate a read-only Oxygen plugin directory if available locally.
 * Returns null in clean CI environments where commercial Oxygen is absent.
 *
 * @param {string|null} [explicitDir]
 * @returns {string|null}
 */
function findOxygenDir(explicitDir = null) {
  if (explicitDir === 'none' || process.env.OHC_OXYGEN_DIR === 'none') {
    return null;
  }
  const candidates = explicitDir ? [explicitDir] : DEFAULT_OXYGEN_CANDIDATES;
  for (const dir of candidates) {
    const abs = path.resolve(dir);
    if (
      fs.existsSync(path.join(abs, 'plugin', 'render', 'format-css.php')) &&
      fs.existsSync(path.join(abs, 'plugin', 'lib', 'base.php'))
    ) {
      return abs;
    }
  }
  return null;
}

/**
 * Detect whether system `php` is available on PATH.
 *
 * @returns {boolean}
 */
function hasSystemPhp() {
  const probe = spawnSync('php', ['-v'], { encoding: 'utf8', timeout: 5000 });
  return !probe.error && probe.status === 0;
}

/**
 * Execute a PHP script via OHC_PHP, system php, or rootless podman php:8.3-cli.
 *
 * @param {string} scriptPath
 * @param {string[]} args
 * @param {{ mountDirs?: string[], readOnlyDirs?: string[], timeoutMs?: number, maxBuffer?: number }} [opts]
 * @returns {{ stdout: string, stderr: string, status: number, engine: string }}
 */
function runPhpScript(scriptPath, args = [], opts = {}) {
  const timeoutMs = opts.timeoutMs || 300000;
  const maxBuffer = opts.maxBuffer || 64 * 1024 * 1024;
  const absScript = path.resolve(scriptPath);

  if (process.env.OHC_PHP) {
    const res = spawnSync(process.env.OHC_PHP, [absScript, ...args], {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer,
    });
    if (res.error) throw res.error;
    return {
      stdout: res.stdout || '',
      stderr: res.stderr || '',
      status: res.status ?? 1,
      engine: `env:${process.env.OHC_PHP}`,
    };
  }

  if (hasSystemPhp()) {
    const res = spawnSync('php', [absScript, ...args], {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer,
    });
    if (res.error) throw res.error;
    return {
      stdout: res.stdout || '',
      stderr: res.stderr || '',
      status: res.status ?? 1,
      engine: 'system:php',
    };
  }

  // Podman fallback (local Linux workstation with no system PHP)
  const rwMounts = new Set();
  const roMounts = new Set();
  rwMounts.add(path.resolve(__dirname, '..', '..'));
  for (const dir of opts.mountDirs || []) {
    if (dir && fs.existsSync(dir)) rwMounts.add(path.resolve(dir));
  }
  for (const dir of opts.readOnlyDirs || []) {
    if (dir && fs.existsSync(dir)) roMounts.add(path.resolve(dir));
  }

  // Deduplicate overlapping mounts (avoid mounting same path twice)
  const podmanArgs = ['run', '--rm', '-i'];
  const mounted = new Set();
  for (const dir of rwMounts) {
    if (!mounted.has(dir)) {
      podmanArgs.push('-v', `${dir}:${dir}`);
      mounted.add(dir);
    }
  }
  for (const dir of roMounts) {
    if (!mounted.has(dir)) {
      podmanArgs.push('-v', `${dir}:${dir}:ro`);
      mounted.add(dir);
    }
  }
  const workDir = path.resolve(__dirname, '..', '..');
  podmanArgs.push('-w', workDir, 'docker.io/library/php:8.3-cli', 'php', absScript, ...args);

  const res = spawnSync('podman', podmanArgs, {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer,
  });
  if (res.error) throw res.error;
  return {
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    status: res.status ?? 1,
    engine: 'podman:php:8.3-cli',
  };
}

module.exports = {
  findOxygenDir,
  hasSystemPhp,
  runPhpScript,
};
