#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');

const DEFAULT_ENV_PATH = path.join(os.homedir(), '.config', 'parity-bench', 'oxytest.env');
const ABILITY_RE = /^oxygen\/[a-z0-9][a-z0-9-]*$/;

function loadEnvConfig(envPath = process.env.OXY_ENV_FILE || DEFAULT_ENV_PATH) {
  if (!fs.existsSync(envPath)) {
    throw new Error(`Missing Oxygen env file at ${envPath}`);
  }
  const text = fs.readFileSync(envPath, 'utf8');
  const parsed = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  const url = parsed.OXY_URL;
  const user = parsed.OXY_USER;
  const password = parsed.OXY_APP_PASSWORD;
  if (!url || !user || !password) {
    throw new Error('Env file must define OXY_URL, OXY_USER, and OXY_APP_PASSWORD');
  }
  return { url, user, password };
}

function validateOxygenAbility(ability) {
  if (typeof ability !== 'string' || !ABILITY_RE.test(ability)) {
    throw new Error(
      `Refused ability "${String(ability)}": only abilities in the "oxygen/" namespace are allowed.`
    );
  }
}

function encodePhpQuery(value, prefix, out) {
  if (value === null || value === undefined) {
    return;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      out.push(`${encodeURIComponent(prefix)}=`);
      return;
    }
    for (let i = 0; i < value.length; i += 1) {
      encodePhpQuery(value[i], `${prefix}[${i}]`, out);
    }
    return;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 0) {
      out.push(`${encodeURIComponent(prefix)}=`);
      return;
    }
    for (const k of keys) {
      if (value[k] === undefined) continue;
      encodePhpQuery(value[k], `${prefix}[${k}]`, out);
    }
    return;
  }
  if (typeof value === 'boolean') {
    out.push(`${encodeURIComponent(prefix)}=${value ? 'true' : 'false'}`);
    return;
  }
  out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
}

function buildInputQueryString(input) {
  if (input === undefined || input === null) {
    return '?input=';
  }
  if (typeof input === 'object' && !Array.isArray(input) && Object.keys(input).length === 0) {
    return '?input=';
  }
  const parts = [];
  encodePhpQuery(input, 'input', parts);
  return parts.length > 0 ? `?${parts.join('&')}` : '?input=';
}

function httpRequest(cfg, method, urlPath, jsonBody) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlPath, cfg.url);
    const isHttps = target.protocol === 'https:';
    const transport = isHttps ? https : http;
    const auth = Buffer.from(`${cfg.user}:${cfg.password}`).toString('base64');
    const headers = {
      Authorization: `Basic ${auth}`,
      Accept: 'application/json',
    };
    let payload;
    if (jsonBody !== undefined) {
      payload = JSON.stringify(jsonBody);
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const opts = {
      method,
      headers,
      timeout: 120000,
    };
    if (isHttps) {
      opts.rejectUnauthorized = false;
    }
    const req = transport.request(target, opts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({
          status: res.statusCode || 0,
          headers: res.headers || {},
          bodyText: buf.toString('utf8'),
          bodyBytes: buf.length,
        });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out (${method} ${target.pathname})`));
    });
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

function extractServerError(res) {
  try {
    const data = JSON.parse(res.bodyText);
    if (data && typeof data === 'object') {
      const code = data.code ? `[${data.code}] ` : '';
      const msg = data.message || res.bodyText;
      return `HTTP ${res.status}: ${code}${msg}`;
    }
  } catch {
    // Fall through to raw body snippet.
  }
  return `HTTP ${res.status}: ${res.bodyText.slice(0, 500)}`;
}

function appendCallLog(entry) {
  const logPath = process.env.OXY_CALL_LOG;
  if (!logPath) return;
  fs.mkdirSync(path.dirname(path.resolve(logPath)), { recursive: true });
  fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`, 'utf8');
}

async function listAbilities(cfg) {
  const started = Date.now();
  let page = 1;
  let totalPages = 1;
  let totalOutBytes = 0;
  const abilities = [];
  try {
    while (page <= totalPages) {
      const res = await httpRequest(
        cfg,
        'GET',
        `/wp-json/wp-abilities/v1/abilities?per_page=100&page=${page}`
      );
      totalOutBytes += res.bodyBytes;
      if (res.status < 200 || res.status >= 300) {
        throw new Error(extractServerError(res));
      }
      const items = JSON.parse(res.bodyText);
      if (Array.isArray(items)) {
        for (const item of items) {
          if (item && typeof item.name === 'string' && item.name.startsWith('oxygen/')) {
            abilities.push(item);
          }
        }
      }
      const tp = parseInt(String(res.headers['x-wp-totalpages'] || '1'), 10);
      totalPages = Number.isFinite(tp) && tp > 0 ? tp : 1;
      page += 1;
    }
    appendCallLog({
      timestamp: new Date().toISOString(),
      ability: 'oxygen/*',
      command: 'list',
      input_bytes: 0,
      output_bytes: totalOutBytes,
      ms: Date.now() - started,
      ok: true,
    });
    return abilities;
  } catch (err) {
    appendCallLog({
      timestamp: new Date().toISOString(),
      ability: 'oxygen/*',
      command: 'list',
      input_bytes: 0,
      output_bytes: totalOutBytes,
      ms: Date.now() - started,
      ok: false,
    });
    throw err;
  }
}

async function getSchema(cfg, ability, { log = true } = {}) {
  validateOxygenAbility(ability);
  const started = Date.now();
  let outBytes = 0;
  try {
    const res = await httpRequest(cfg, 'GET', `/wp-json/wp-abilities/v1/abilities/${ability}`);
    outBytes = res.bodyBytes;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(extractServerError(res));
    }
    const schema = JSON.parse(res.bodyText);
    if (log) {
      appendCallLog({
        timestamp: new Date().toISOString(),
        ability,
        command: 'schema',
        input_bytes: 0,
        output_bytes: outBytes,
        ms: Date.now() - started,
        ok: true,
      });
    }
    return schema;
  } catch (err) {
    if (log) {
      appendCallLog({
        timestamp: new Date().toISOString(),
        ability,
        command: 'schema',
        input_bytes: 0,
        output_bytes: outBytes,
        ms: Date.now() - started,
        ok: false,
      });
    }
    throw err;
  }
}

function chooseHttpMethod(schema) {
  const ann = (schema && schema.meta && schema.meta.annotations) || {};
  if (ann.readonly === true) return 'GET';
  if (ann.destructive === true && ann.idempotent === true) return 'DELETE';
  return 'POST';
}

async function runAbility(cfg, ability, input) {
  validateOxygenAbility(ability);
  const started = Date.now();
  const inputJson = JSON.stringify(input === undefined ? {} : input);
  const inputBytes = Buffer.byteLength(inputJson, 'utf8');
  let outputBytes = 0;

  try {
    const schema = await getSchema(cfg, ability, { log: false });
    const method = chooseHttpMethod(schema);
    const basePath = `/wp-json/wp-abilities/v1/abilities/${ability}/run`;

    let res;
    if (method === 'GET' || method === 'DELETE') {
      const qs = buildInputQueryString(input);
      res = await httpRequest(cfg, method, `${basePath}${qs}`);
    } else {
      res = await httpRequest(cfg, 'POST', basePath, { input });
    }
    outputBytes = res.bodyBytes;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(extractServerError(res));
    }
    const parsed = res.bodyText ? JSON.parse(res.bodyText) : null;
    appendCallLog({
      timestamp: new Date().toISOString(),
      ability,
      command: 'run',
      input_bytes: inputBytes,
      output_bytes: outputBytes,
      ms: Date.now() - started,
      ok: true,
    });
    return parsed;
  } catch (err) {
    appendCallLog({
      timestamp: new Date().toISOString(),
      ability,
      command: 'run',
      input_bytes: inputBytes,
      output_bytes: outputBytes,
      ms: Date.now() - started,
      ok: false,
    });
    throw err;
  }
}

function oneLine(text) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  const sentenceMatch = clean.match(/^(.+?[.!?])(?:\s+[A-Z]|$)/);
  const first = sentenceMatch && sentenceMatch[1].length >= 20 ? sentenceMatch[1] : clean;
  if (first.length <= 160) return first;
  return `${first.slice(0, 157).trimEnd()}...`;
}

function usage() {
  console.error(
    [
      'Usage:',
      '  node bench/oxy.cjs list',
      '  node bench/oxy.cjs schema <oxygen/ability>',
      "  node bench/oxy.cjs run <oxygen/ability> '<json input>'",
      '  node bench/oxy.cjs run <oxygen/ability> --input-file <path>',
    ].join('\n')
  );
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === '-h' || cmd === '--help') {
    usage();
    process.exit(cmd ? 0 : 1);
  }

  const cfg = loadEnvConfig();

  if (cmd === 'list') {
    if (args.length !== 1) {
      usage();
      process.exit(1);
    }
    const abilities = await listAbilities(cfg);
    for (const a of abilities) {
      console.log(`${a.name}\t${oneLine(a.description)}`);
    }
    return;
  }

  if (cmd === 'schema') {
    const ability = args[1];
    if (!ability || args.length !== 2) {
      usage();
      process.exit(1);
    }
    const schema = await getSchema(cfg, ability, { log: true });
    console.log(JSON.stringify(schema, null, 2));
    return;
  }

  if (cmd === 'run') {
    const ability = args[1];
    if (!ability) {
      usage();
      process.exit(1);
    }
    validateOxygenAbility(ability);

    let rawInput = '{}';
    const rest = args.slice(2);
    if (rest.length === 0) {
      rawInput = '{}';
    } else if (rest[0] === '--input-file') {
      if (!rest[1] || rest.length !== 2) {
        throw new Error('Expected a single path after --input-file');
      }
      rawInput = fs.readFileSync(rest[1], 'utf8');
    } else if (rest[0].startsWith('--input-file=')) {
      if (rest.length !== 1) {
        throw new Error('Unexpected extra arguments after --input-file');
      }
      rawInput = fs.readFileSync(rest[0].slice('--input-file='.length), 'utf8');
    } else if (rest.length === 1) {
      rawInput = rest[0];
    } else {
      usage();
      process.exit(1);
    }

    let input;
    try {
      input = JSON.parse(rawInput);
    } catch (err) {
      throw new Error(`Invalid JSON input: ${err.message}`);
    }
    const result = await runAbility(cfg, ability, input);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.error(`Unknown subcommand "${cmd}". Allowed commands: list, schema, run.`);
  usage();
  process.exit(1);
}

module.exports = {
  loadEnvConfig,
  validateOxygenAbility,
  listAbilities,
  getSchema,
  runAbility,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
