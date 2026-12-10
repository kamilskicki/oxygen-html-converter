#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { isTruthyFlag } = require('./shared.cjs');

const ABILITY_RE = /^oxygen\/[a-z0-9][a-z0-9-]*$/;
const schemaCache = new Map();
const warnedHttpUrls = new Set();

function parseEnvText(text) {
  const parsed = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const stripped = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = stripped.indexOf('=');
    if (eq <= 0) continue;
    const key = stripped.slice(0, eq).trim();
    let val = stripped.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

function redactSecret(text, secret) {
  const msg = String(text || '');
  if (!secret || typeof secret !== 'string' || secret.length < 3) return msg;
  return msg.split(secret).join('[REDACTED]');
}

function sanitizeUrlForError(rawUrl) {
  const str = String(rawUrl || '');
  return str.replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/@\s]+)@/g, '$1[REDACTED]@');
}

function loadConfig(opts = {}, env = process.env) {
  const explicitEnvFile = opts.envFile || null;

  let fileVars = {};
  if (explicitEnvFile) {
    const resolved = path.resolve(explicitEnvFile);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Missing Oxygen env file at ${resolved}`);
    }
    fileVars = parseEnvText(fs.readFileSync(resolved, 'utf8'));
  }

  // If --env-file is explicitly passed, prefer its values over inherited env;
  // otherwise read directly from process.env.
  const pick = (key) => {
    if (explicitEnvFile) {
      return fileVars[key] !== undefined && fileVars[key] !== ''
        ? fileVars[key]
        : env[key];
    }
    return env[key];
  };

  const url = (pick('OXY_URL') || '').trim();
  const user = (pick('OXY_USER') || '').trim();
  const password = pick('OXY_APP_PASSWORD') || '';
  const insecure = Boolean(opts.insecure) || isTruthyFlag(pick('OXY_INSECURE'));
  const callLog = opts.callLog || pick('OXY_CALL_LOG') || null;

  if (!url || !user || !password) {
    const missing = [];
    if (!url) missing.push('OXY_URL');
    if (!user) missing.push('OXY_USER');
    if (!password) missing.push('OXY_APP_PASSWORD');
    throw new Error(
      `Missing Oxygen credentials (${missing.join(', ')}). Set them in environment variables or pass --env-file <path>.`
    );
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error(`Unsupported protocol "${parsedUrl.protocol}"`);
    }
  } catch (err) {
    throw new Error(`Invalid OXY_URL "${redactSecret(sanitizeUrlForError(url), password)}": ${err.message}`);
  }

  const normalizedUrl = url.replace(/\/+$/, '');
  if (parsedUrl.protocol === 'http:' && !warnedHttpUrls.has(normalizedUrl)) {
    warnedHttpUrls.add(normalizedUrl);
    console.error(`Warning: OXY_URL uses plain http:// (${parsedUrl.host}); Basic auth credentials will be sent unencrypted.`);
  }

  return {
    url: normalizedUrl,
    user,
    password,
    insecure,
    callLog,
  };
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

function chooseHttpMethod(schema) {
  const ann = (schema && schema.meta && schema.meta.annotations) || {};
  if (ann.readonly === true) return 'GET';
  if (ann.destructive === true && ann.idempotent === true) return 'DELETE';
  return 'POST';
}

function httpRequest(cfg, method, urlPath, jsonBody) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlPath, `${cfg.url}/`);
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
      opts.rejectUnauthorized = !cfg.insecure;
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
    req.on('error', (err) => {
      const safeMsg = redactSecret(err && err.message ? err.message : String(err), cfg.password);
      reject(new Error(safeMsg));
    });
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

function extractServerError(res, secret) {
  try {
    const data = JSON.parse(res.bodyText);
    if (data && typeof data === 'object') {
      const code = data.code ? `[${data.code}] ` : '';
      const msg = data.message || res.bodyText;
      return redactSecret(`HTTP ${res.status}: ${code}${msg}`, secret);
    }
  } catch {
    // Fall through to raw snippet.
  }
  return redactSecret(`HTTP ${res.status}: ${res.bodyText.slice(0, 500)}`, secret);
}

function appendCallLog(cfg, entry) {
  const logPath = (cfg && cfg.callLog) || process.env.OXY_CALL_LOG;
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
        throw new Error(extractServerError(res, cfg.password));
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
    appendCallLog(cfg, {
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
    appendCallLog(cfg, {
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
      throw new Error(extractServerError(res, cfg.password));
    }
    const schema = JSON.parse(res.bodyText);
    if (log) {
      appendCallLog(cfg, {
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
      appendCallLog(cfg, {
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

async function runAbility(cfg, ability, input) {
  validateOxygenAbility(ability);
  const started = Date.now();
  const safeInput = input === undefined ? {} : input;
  const inputJson = JSON.stringify(safeInput);
  const inputBytes = Buffer.byteLength(inputJson, 'utf8');
  let outputBytes = 0;

  try {
    const cacheKey = `${cfg.url}|${ability}`;
    let schema = schemaCache.get(cacheKey);
    if (!schema) {
      schema = await getSchema(cfg, ability, { log: false });
      schemaCache.set(cacheKey, schema);
    }
    const method = chooseHttpMethod(schema);
    const basePath = `/wp-json/wp-abilities/v1/abilities/${ability}/run`;

    let res;
    if (method === 'GET' || method === 'DELETE') {
      const qs = buildInputQueryString(safeInput);
      res = await httpRequest(cfg, method, `${basePath}${qs}`);
    } else {
      res = await httpRequest(cfg, 'POST', basePath, { input: safeInput });
    }
    outputBytes = res.bodyBytes;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(extractServerError(res, cfg.password));
    }
    const parsed = res.bodyText ? JSON.parse(res.bodyText) : null;
    appendCallLog(cfg, {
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
    appendCallLog(cfg, {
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

function parseCliArgs(argv) {
  const opts = {
    envFile: null,
    insecure: false,
    callLog: null,
    inputFile: null,
    jsonOutput: false,
    help: false,
    positionals: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--insecure') {
      opts.insecure = true;
      continue;
    }
    if (arg === '--json') {
      opts.jsonOutput = true;
      continue;
    }
    if (arg === '--env-file') {
      if (i + 1 >= argv.length) throw new Error('Expected path after --env-file');
      opts.envFile = argv[++i];
      continue;
    }
    if (arg.startsWith('--env-file=')) {
      opts.envFile = arg.slice('--env-file='.length);
      continue;
    }
    if (arg === '--call-log') {
      if (i + 1 >= argv.length) throw new Error('Expected path after --call-log');
      opts.callLog = argv[++i];
      continue;
    }
    if (arg.startsWith('--call-log=')) {
      opts.callLog = arg.slice('--call-log='.length);
      continue;
    }
    if (arg === '--input-file') {
      if (i + 1 >= argv.length) throw new Error('Expected path after --input-file');
      opts.inputFile = argv[++i];
      continue;
    }
    if (arg.startsWith('--input-file=')) {
      opts.inputFile = arg.slice('--input-file='.length);
      continue;
    }
    if (arg.startsWith('--')) {
      throw new Error(`Unknown option "${arg}"`);
    }
    opts.positionals.push(arg);
  }

  return opts;
}

function usage() {
  return [
    'Usage:',
    '  node oxy.cjs list [--json] [global options]',
    '  node oxy.cjs schema <oxygen/ability> [global options]',
    "  node oxy.cjs run <oxygen/ability> ['<json>' | --input-file <path>] [global options]",
    '',
    'Global options:',
    '  --env-file <path>   Load OXY_URL, OXY_USER, OXY_APP_PASSWORD from file',
    '  --insecure          Allow self-signed TLS certificates (or OXY_INSECURE=1)',
    '  --call-log <path>   Append JSONL call log entries (or OXY_CALL_LOG)',
    '  -h, --help          Show this help message',
  ].join('\n');
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  const cmd = opts.positionals[0];

  if (opts.help || !cmd) {
    console.error(usage());
    process.exit(opts.help ? 0 : 1);
  }

  if (!['list', 'schema', 'run'].includes(cmd)) {
    throw new Error(`Unknown subcommand "${cmd}". Allowed commands: list, schema, run.`);
  }

  if (cmd === 'list') {
    if (opts.positionals.length !== 1) {
      throw new Error('Unexpected extra arguments for "list".');
    }
    const cfg = loadConfig(opts);
    const abilities = await listAbilities(cfg);
    if (opts.jsonOutput) {
      console.log(JSON.stringify(abilities, null, 2));
    } else {
      for (const a of abilities) {
        console.log(`${a.name}\t${oneLine(a.description)}`);
      }
    }
    return;
  }

  if (cmd === 'schema') {
    const ability = opts.positionals[1];
    if (!ability || opts.positionals.length !== 2) {
      throw new Error('Usage: oxy.cjs schema <oxygen/ability>');
    }
    validateOxygenAbility(ability);
    const cfg = loadConfig(opts);
    const schema = await getSchema(cfg, ability, { log: true });
    console.log(JSON.stringify(schema, null, 2));
    return;
  }

  if (cmd === 'run') {
    const ability = opts.positionals[1];
    if (!ability) {
      throw new Error("Usage: oxy.cjs run <oxygen/ability> ['<json>' | --input-file <path>]");
    }
    validateOxygenAbility(ability);

    let rawInput = '{}';
    const extra = opts.positionals.slice(2);
    if (opts.inputFile !== null) {
      if (extra.length > 0) {
        throw new Error('Cannot pass both --input-file and an inline JSON argument.');
      }
      rawInput = opts.inputFile === '-'
        ? fs.readFileSync(0, 'utf8')
        : fs.readFileSync(opts.inputFile, 'utf8');
    } else if (extra.length === 1) {
      rawInput = extra[0];
    } else if (extra.length > 1) {
      throw new Error('Unexpected extra arguments after JSON input.');
    }

    let input;
    try {
      input = JSON.parse(rawInput);
    } catch (err) {
      throw new Error(`Invalid JSON input: ${err.message}`);
    }

    const cfg = loadConfig(opts);
    const result = await runAbility(cfg, ability, input);
    console.log(JSON.stringify(result, null, 2));
  }
}

module.exports = {
  ABILITY_RE,
  parseEnvText,
  parseCliArgs,
  loadConfig,
  validateOxygenAbility,
  chooseHttpMethod,
  buildInputQueryString,
  redactSecret,
  listAbilities,
  getSchema,
  runAbility,
  usage,
  main,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
