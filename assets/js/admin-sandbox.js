(function (global) {
    'use strict';

    var SVG_HOST_RULE = '\n.ohc-svg{display:inline-flex;width:1em;height:1em}.ohc-svg>svg{width:100%;height:100%}\n';

    var IO_STUB_SOURCE = '(function(){if(typeof window==="undefined")return;var FakeIO=function(cb){this._cb=cb;};FakeIO.prototype.observe=function(el){var self=this;if(!el||typeof self._cb!=="function")return;Promise.resolve().then(function(){try{var r=el.getBoundingClientRect();self._cb([{target:el,isIntersecting:true,intersectionRatio:1,boundingClientRect:r,intersectionRect:r,rootBounds:null,time:performance.now()}],self);}catch(e){}});};FakeIO.prototype.unobserve=function(){};FakeIO.prototype.disconnect=function(){};FakeIO.prototype.takeRecords=function(){return[];};window.IntersectionObserver=FakeIO;})();';

    // Exact pattern-validated CDN script allowlist for default "Tailwind only" policy.
    var PLAY_CDN_PATH_RE = /^\/(?:[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)?$/;
    var PLAY_CDN_PLUGINS_RE = /^[a-z0-9,-]+$/;
    var JSDELIVR_TW_BROWSER_RE = /^\/npm\/@tailwindcss\/browser@[0-9a-zA-Z._-]+(?:\/dist\/[a-zA-Z0-9._-]+\.js)?$/;
    var UNPKG_TW_BROWSER_RE = /^\/@tailwindcss\/browser@[0-9a-zA-Z._-]+(?:\/dist\/[a-zA-Z0-9._-]+\.js)?$/;

    var ICON_PATTERNS = {
        'unpkg.com': [
            /^\/lucide(?:@(?:latest|[0-9]+(?:\.[0-9]+){0,2}(?:-[a-zA-Z0-9.-]+)?))?(?:\/dist\/(?:umd\/)?lucide(?:\.min)?\.js)?$/,
            /^\/feather-icons(?:@(?:latest|[0-9]+(?:\.[0-9]+){0,2}(?:-[a-zA-Z0-9.-]+)?))?(?:\/dist\/feather(?:\.min)?\.js)?$/,
            /^\/(?:iconify-icon|@iconify\/iconify)(?:@(?:latest|[0-9]+(?:\.[0-9]+){0,2}(?:-[a-zA-Z0-9.-]+)?))?(?:\/dist\/[a-zA-Z0-9._-]+\.js)?$/
        ],
        'cdn.jsdelivr.net': [
            /^\/npm\/lucide(?:@(?:latest|[0-9]+(?:\.[0-9]+){0,2}(?:-[a-zA-Z0-9.-]+)?))?(?:\/dist\/(?:umd\/)?lucide(?:\.min)?\.js)?$/,
            /^\/npm\/feather-icons(?:@(?:latest|[0-9]+(?:\.[0-9]+){0,2}(?:-[a-zA-Z0-9.-]+)?))?(?:\/dist\/feather(?:\.min)?\.js)?$/,
            /^\/npm\/(?:iconify-icon|@iconify\/iconify)(?:@(?:latest|[0-9]+(?:\.[0-9]+){0,2}(?:-[a-zA-Z0-9.-]+)?))?(?:\/dist\/[a-zA-Z0-9._-]+\.js)?$/
        ]
    };

    var FORBIDDEN_CONFIG_KEYS = {
        '__proto__': true,
        'constructor': true,
        'prototype': true
    };

    // Pure-JS SHA-256 (returns standard base64) so CSP 'sha256-...' works on both HTTP and HTTPS.
    var SHA256_K = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];

    function utf8Bytes(str) {
        if (typeof TextEncoder !== 'undefined') {
            return new TextEncoder().encode(String(str || ''));
        }
        var s = unescape(encodeURIComponent(String(str || '')));
        var arr = new Uint8Array(s.length);
        for (var i = 0; i < s.length; i++) {
            arr[i] = s.charCodeAt(i);
        }
        return arr;
    }

    function bytesToBase64(bytes) {
        var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
        var out = '';
        for (var i = 0; i < bytes.length; i += 3) {
            var b0 = bytes[i];
            var b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
            var b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
            out += chars[b0 >> 2];
            out += chars[((b0 & 3) << 4) | (b1 >> 4)];
            out += (i + 1 < bytes.length) ? chars[((b1 & 15) << 2) | (b2 >> 6)] : '=';
            out += (i + 2 < bytes.length) ? chars[b2 & 63] : '=';
        }
        return out;
    }

    function sha256Base64(text) {
        var msg = utf8Bytes(text);
        var bitLen = msg.length * 8;
        var paddedLen = ((msg.length + 9 + 63) >> 6) << 6;
        var buf = new Uint8Array(paddedLen);
        buf.set(msg);
        buf[msg.length] = 0x80;
        var hi = Math.floor(bitLen / 0x100000000);
        var lo = bitLen >>> 0;
        buf[paddedLen - 8] = (hi >>> 24) & 0xff;
        buf[paddedLen - 7] = (hi >>> 16) & 0xff;
        buf[paddedLen - 6] = (hi >>> 8) & 0xff;
        buf[paddedLen - 5] = hi & 0xff;
        buf[paddedLen - 4] = (lo >>> 24) & 0xff;
        buf[paddedLen - 3] = (lo >>> 16) & 0xff;
        buf[paddedLen - 2] = (lo >>> 8) & 0xff;
        buf[paddedLen - 1] = lo & 0xff;

        var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
        var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
        var w = new Int32Array(64);

        for (var offset = 0; offset < paddedLen; offset += 64) {
            for (var i = 0; i < 16; i++) {
                var o = offset + i * 4;
                w[i] = (buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3];
            }
            for (var j = 16; j < 64; j++) {
                var w15 = w[j - 15];
                var w2 = w[j - 2];
                var s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
                var s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
                w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
            }
            var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
            for (var r = 0; r < 64; r++) {
                var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
                var ch = (e & f) ^ (~e & g);
                var t1 = (h + S1 + ch + SHA256_K[r] + w[r]) | 0;
                var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
                var maj = (a & b) ^ (a & c) ^ (b & c);
                var t2 = (S0 + maj) | 0;
                h = g; g = f; f = e; e = (d + t1) | 0;
                d = c; c = b; b = a; a = (t1 + t2) | 0;
            }
            h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
            h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
        }

        var digest = new Uint8Array(32);
        var hs = [h0, h1, h2, h3, h4, h5, h6, h7];
        for (var k = 0; k < 8; k++) {
            digest[k * 4] = (hs[k] >>> 24) & 0xff;
            digest[k * 4 + 1] = (hs[k] >>> 16) & 0xff;
            digest[k * 4 + 2] = (hs[k] >>> 8) & 0xff;
            digest[k * 4 + 3] = hs[k] & 0xff;
        }
        return bytesToBase64(digest);
    }

    function generateNonce() {
        var bytes = new Uint8Array(16);
        if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
            global.crypto.getRandomValues(bytes);
        } else {
            for (var i = 0; i < bytes.length; i++) {
                bytes[i] = Math.floor(Math.random() * 256);
            }
        }
        var hex = '';
        for (var j = 0; j < bytes.length; j++) {
            hex += bytes[j].toString(16).padStart(2, '0');
        }
        return hex;
    }

    function generateRunKey() {
        return 'ohc_' + Date.now().toString(36) + '_' + generateNonce();
    }

    function classifyTailwindModeScriptSrc(src) {
        if (!src || typeof src !== 'string') {
            return null;
        }
        var trimmed = src.trim();
        if (!trimmed) {
            return null;
        }
        try {
            var url = new URL(trimmed);
            if (url.protocol !== 'https:' || url.username || url.password || url.port) {
                return null;
            }
            var host = url.hostname.toLowerCase();
            var pathname = url.pathname || '/';
            if (pathname.indexOf('..') !== -1 || pathname.indexOf('%') !== -1 || pathname.indexOf('\\') !== -1) {
                return null;
            }

            if (host === 'cdn.tailwindcss.com') {
                if (!PLAY_CDN_PATH_RE.test(pathname)) {
                    return null;
                }
                if (url.search) {
                    var validQuery = true;
                    url.searchParams.forEach(function (val, key) {
                        if (key !== 'plugins' || !PLAY_CDN_PLUGINS_RE.test(val)) {
                            validQuery = false;
                        }
                    });
                    if (!validQuery) {
                        return null;
                    }
                }
                return {
                    kind: 'tailwind',
                    cspSource: 'https://cdn.tailwindcss.com',
                    needsWasm: true
                };
            }

            if (host === 'cdn.jsdelivr.net' && !url.search && JSDELIVR_TW_BROWSER_RE.test(pathname)) {
                return {
                    kind: 'tailwind',
                    cspSource: 'https://cdn.jsdelivr.net/npm/@tailwindcss/',
                    needsWasm: true
                };
            }

            if (host === 'unpkg.com' && !url.search && UNPKG_TW_BROWSER_RE.test(pathname)) {
                return {
                    kind: 'tailwind',
                    cspSource: 'https://unpkg.com/@tailwindcss/',
                    needsWasm: true
                };
            }

            var iconRes = ICON_PATTERNS[host];
            if (iconRes && !url.search) {
                for (var i = 0; i < iconRes.length; i++) {
                    if (iconRes[i].test(pathname)) {
                        return {
                            kind: 'icon',
                            cspSource: url.origin + pathname,
                            needsWasm: false
                        };
                    }
                }
            }
            return null;
        } catch (e) {
            return null;
        }
    }

    function isTailwindLoaderSrc(src) {
        return classifyTailwindModeScriptSrc(src) !== null;
    }

    /**
     * Strict recursive-descent pure-data parser for `tailwind.config = { ... };`.
     * Accepts ONLY object/array/string/number/boolean/null literals (JSON5 subset
     * with unquoted keys, single-quoted strings, trailing commas, and comments).
     * Rejects ALL executable expressions (calls, Object.defineProperty, functions,
     * arrows, new, template literals, member lookups, assignments, etc.).
     */
    function parseTailwindConfigData(body) {
        if (!body || typeof body !== 'string' || body.length > 65536) {
            return null;
        }

        // Tokenize while stripping comments only outside strings.
        var tokens = [];
        var i = 0;
        var len = body.length;

        while (i < len) {
            var ch = body[i];
            if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
                i++;
                continue;
            }
            if (ch === '/' && i + 1 < len && body[i + 1] === '/') {
                i += 2;
                while (i < len && body[i] !== '\n' && body[i] !== '\r') i++;
                continue;
            }
            if (ch === '/' && i + 1 < len && body[i + 1] === '*') {
                var endComment = body.indexOf('*/', i + 2);
                if (endComment === -1) return null;
                i = endComment + 2;
                continue;
            }
            if ('{}[]:,.;='.indexOf(ch) !== -1) {
                tokens.push({ t: ch, v: ch });
                i++;
                if (tokens.length > 3000) return null;
                continue;
            }
            if (ch === '"' || ch === "'") {
                var quote = ch;
                var out = '';
                i++;
                var closed = false;
                while (i < len) {
                    var c = body[i++];
                    if (c === quote) {
                        closed = true;
                        break;
                    }
                    if (c === '\n' || c === '\r') {
                        return null;
                    }
                    if (c === '\\') {
                        if (i >= len) return null;
                        var esc = body[i++];
                        if (esc === 'n') out += '\n';
                        else if (esc === 'r') out += '\r';
                        else if (esc === 't') out += '\t';
                        else if (esc === '\\' || esc === '"' || esc === "'" || esc === '/') out += esc;
                        else if (esc === 'u') {
                            var hex = body.slice(i, i + 4);
                            if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
                            out += String.fromCharCode(parseInt(hex, 16));
                            i += 4;
                        } else {
                            return null;
                        }
                    } else {
                        out += c;
                    }
                }
                if (!closed) return null;
                tokens.push({ t: 'str', v: out });
                if (tokens.length > 3000) return null;
                continue;
            }
            if ((ch >= '0' && ch <= '9') || (ch === '-' && i + 1 < len && body[i + 1] >= '0' && body[i + 1] <= '9')) {
                var startNum = i;
                if (ch === '-') i++;
                while (i < len && body[i] >= '0' && body[i] <= '9') i++;
                if (i < len && body[i] === '.') {
                    i++;
                    if (i >= len || body[i] < '0' || body[i] > '9') return null;
                    while (i < len && body[i] >= '0' && body[i] <= '9') i++;
                }
                if (i < len && (body[i] === 'e' || body[i] === 'E')) {
                    i++;
                    if (i < len && (body[i] === '+' || body[i] === '-')) i++;
                    if (i >= len || body[i] < '0' || body[i] > '9') return null;
                    while (i < len && body[i] >= '0' && body[i] <= '9') i++;
                }
                var numVal = Number(body.slice(startNum, i));
                if (!isFinite(numVal)) return null;
                tokens.push({ t: 'num', v: numVal });
                if (tokens.length > 3000) return null;
                continue;
            }
            if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$') {
                var startId = i;
                i++;
                while (i < len && ((body[i] >= 'a' && body[i] <= 'z') || (body[i] >= 'A' && body[i] <= 'Z') || (body[i] >= '0' && body[i] <= '9') || body[i] === '_' || body[i] === '$')) {
                    i++;
                }
                tokens.push({ t: 'id', v: body.slice(startId, i) });
                if (tokens.length > 3000) return null;
                continue;
            }
            // Reject any other character (parentheses, backticks, operators, arrows, etc.)
            return null;
        }

        if (tokens.length < 5) {
            return null;
        }

        var pos = 0;
        // Expect optional `window.` then `tailwind.config =`
        if (tokens[pos].t === 'id' && tokens[pos].v === 'window') {
            pos++;
            if (pos >= tokens.length || tokens[pos].t !== '.') return null;
            pos++;
        }
        if (pos + 3 >= tokens.length) return null;
        if (tokens[pos].t !== 'id' || tokens[pos].v !== 'tailwind') return null;
        pos++;
        if (tokens[pos].t !== '.') return null;
        pos++;
        if (tokens[pos].t !== 'id' || tokens[pos].v !== 'config') return null;
        pos++;
        if (tokens[pos].t !== '=') return null;
        pos++;

        function parseValue(depth) {
            if (depth > 32 || pos >= tokens.length) return { ok: false };
            var tok = tokens[pos];
            if (tok.t === 'str' || tok.t === 'num') {
                pos++;
                return { ok: true, val: tok.v };
            }
            if (tok.t === 'id') {
                if (tok.v === 'true') { pos++; return { ok: true, val: true }; }
                if (tok.v === 'false') { pos++; return { ok: true, val: false }; }
                if (tok.v === 'null') { pos++; return { ok: true, val: null }; }
                return { ok: false };
            }
            if (tok.t === '[') {
                pos++;
                var arr = [];
                while (pos < tokens.length && tokens[pos].t !== ']') {
                    var item = parseValue(depth + 1);
                    if (!item.ok) return { ok: false };
                    arr.push(item.val);
                    if (pos < tokens.length && tokens[pos].t === ',') {
                        pos++;
                    } else {
                        break;
                    }
                }
                if (pos >= tokens.length || tokens[pos].t !== ']') return { ok: false };
                pos++;
                return { ok: true, val: arr };
            }
            if (tok.t === '{') {
                pos++;
                var obj = Object.create(null);
                while (pos < tokens.length && tokens[pos].t !== '}') {
                    var keyTok = tokens[pos];
                    if (keyTok.t !== 'str' && keyTok.t !== 'id' && keyTok.t !== 'num') {
                        return { ok: false };
                    }
                    var keyName = String(keyTok.v);
                    if (FORBIDDEN_CONFIG_KEYS[keyName]) {
                        return { ok: false };
                    }
                    pos++;
                    if (pos >= tokens.length || tokens[pos].t !== ':') return { ok: false };
                    pos++;
                    var valRes = parseValue(depth + 1);
                    if (!valRes.ok) return { ok: false };
                    obj[keyName] = valRes.val;
                    if (pos < tokens.length && tokens[pos].t === ',') {
                        pos++;
                    } else {
                        break;
                    }
                }
                if (pos >= tokens.length || tokens[pos].t !== '}') return { ok: false };
                pos++;
                return { ok: true, val: obj };
            }
            return { ok: false };
        }

        if (pos >= tokens.length || tokens[pos].t !== '{') {
            return null;
        }
        var parsed = parseValue(0);
        if (!parsed.ok) {
            return null;
        }
        while (pos < tokens.length && tokens[pos].t === ';') {
            pos++;
        }
        if (pos !== tokens.length) {
            return null;
        }
        // Convert null-prototype tree into plain JSON-serializable object.
        return JSON.parse(JSON.stringify(parsed.val));
    }

    function isTailwindConfigInlineScript(body) {
        return parseTailwindConfigData(body) !== null;
    }

    function buildSafeTailwindConfigScript(configData) {
        var safeJson = JSON.stringify(configData).replace(/</g, '\\u003c');
        return 'if(window.tailwind&&!(window.tailwind instanceof Element)){window.tailwind.config=' + safeJson + ';}';
    }

    function buildStage1Csp(scriptPolicy, cdnSources, inlineHashes, needsWasm) {
        if (scriptPolicy === 'all') {
            return "form-action 'none'; object-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: http: data: blob:;";
        }
        var scriptSrcParts = [];
        var seen = Object.create(null);
        var list = Array.isArray(cdnSources) ? cdnSources : [];
        for (var i = 0; i < list.length; i++) {
            var src = String(list[i] || '').trim();
            if (src && !seen[src]) {
                seen[src] = true;
                scriptSrcParts.push(src);
            }
        }
        var hashes = Array.isArray(inlineHashes) ? inlineHashes : [];
        for (var j = 0; j < hashes.length; j++) {
            var h = String(hashes[j] || '').trim();
            if (h && !seen[h]) {
                seen[h] = true;
                scriptSrcParts.push("'sha256-" + h + "'");
            }
        }
        if (needsWasm) {
            scriptSrcParts.push("'wasm-unsafe-eval'");
        }
        var scriptDirective = scriptSrcParts.length > 0 ? scriptSrcParts.join(' ') : "'none'";
        return "default-src 'self' https: data: blob:; style-src 'unsafe-inline' https: data:; img-src https: http: data: blob:; font-src https: data:; connect-src https:; frame-src 'self' about: blob:; script-src " + scriptDirective + "; form-action 'none'; object-src 'none';";
    }

    function buildStage2Csp(nonce) {
        return "default-src 'self' https: data: blob:; style-src 'unsafe-inline' https: data:; img-src https: http: data: blob:; font-src https: data:; connect-src https:; frame-src 'self' about: blob:; script-src 'nonce-" + nonce + "'; form-action 'none'; object-src 'none';";
    }

    function buildCompilerCsp(scriptPolicy, nonce, options) {
        if (scriptPolicy === 'none') {
            return buildStage2Csp(nonce);
        }
        var opts = options || {};
        return buildStage1Csp(
            scriptPolicy,
            opts.cdnSources || (scriptPolicy === 'tailwind' ? ['https://cdn.tailwindcss.com'] : []),
            opts.inlineHashes || [],
            scriptPolicy === 'tailwind' && opts.needsWasm !== false
        );
    }

    function buildPreviewCsp() {
        return "default-src 'none'; style-src 'unsafe-inline' https: data:; img-src https: http: data: blob:; font-src https: data:; script-src 'none'; form-action 'none'; object-src 'none';";
    }

    function escapeScriptTagClose(js) {
        return String(js || '').replace(/<\/script/gi, '<\\/script');
    }

    function escapeStyleTagClose(css) {
        return String(css || '').replace(/<\/style/gi, '<\\/style');
    }

    function stripNavigationHazardsInRoot(root) {
        if (!root || typeof root.querySelectorAll !== 'function') {
            return;
        }
        // Strip <base> elements anywhere.
        var bases = Array.prototype.slice.call(root.querySelectorAll('base'));
        for (var b = 0; b < bases.length; b++) {
            bases[b].remove();
        }
        // Strip ALL <meta http-equiv> except Content-Type (catches refresh, CSP, set-cookie, etc. in any case/quoting).
        var metas = Array.prototype.slice.call(root.querySelectorAll('meta[http-equiv]'));
        for (var m = 0; m < metas.length; m++) {
            var eq = String(metas[m].getAttribute('http-equiv') || '').trim().toLowerCase();
            if (eq !== 'content-type') {
                metas[m].remove();
            }
        }
        // Also sanitize inside <template> fragments.
        var templates = Array.prototype.slice.call(root.querySelectorAll('template'));
        for (var t = 0; t < templates.length; t++) {
            if (templates[t].content) {
                stripNavigationHazardsInRoot(templates[t].content);
            }
        }
    }

    function stripUnsafeAttributesInRoot(root) {
        if (!root || typeof root.querySelectorAll !== 'function') {
            return;
        }
        var all = root.querySelectorAll('*');
        for (var i = 0; i < all.length; i++) {
            var el = all[i];
            var attrs = Array.prototype.slice.call(el.attributes);
            for (var j = 0; j < attrs.length; j++) {
                var name = attrs[j].name.toLowerCase();
                if (name.indexOf('on') === 0 || name === 'srcdoc') {
                    el.removeAttribute(attrs[j].name);
                }
            }
            if (el.tagName && el.tagName.toLowerCase() === 'template' && el.content) {
                stripUnsafeAttributesInRoot(el.content);
            }
        }
    }

    function stripAllScriptsInRoot(root) {
        if (!root || typeof root.querySelectorAll !== 'function') {
            return;
        }
        var scripts = Array.prototype.slice.call(root.querySelectorAll('script'));
        for (var i = 0; i < scripts.length; i++) {
            scripts[i].remove();
        }
        var templates = Array.prototype.slice.call(root.querySelectorAll('template'));
        for (var t = 0; t < templates.length; t++) {
            if (templates[t].content) {
                stripAllScriptsInRoot(templates[t].content);
            }
        }
    }

    function ensureHeadAndBody(doc) {
        if (!doc.head) {
            var head = doc.createElement('head');
            doc.documentElement.insertBefore(head, doc.documentElement.firstChild);
        }
        if (!doc.body) {
            var bodyEl = doc.createElement('body');
            doc.documentElement.appendChild(bodyEl);
        }
    }

    /**
     * Prepare source document for Stage 1 (optional hydration) OR inspect scripts/metadata.
     * NEVER attaches a compiler nonce to any page script.
     */
    function prepareSourceDocument(rawHtml, scriptPolicy) {
        var parser = new DOMParser();
        var doc = parser.parseFromString(String(rawHtml || ''), 'text/html');

        var title = (doc.title || '').trim();
        var lang = (doc.documentElement && doc.documentElement.getAttribute('lang')) || 'en';

        stripNavigationHazardsInRoot(doc);

        var scriptsRemoved = 0;
        var scriptsKept = 0;
        var dependsOnScripts = false;
        var cdnSources = [];
        var inlineHashes = [];
        var needsWasm = false;
        var hasIconHydrator = false;

        var scripts = Array.prototype.slice.call(doc.querySelectorAll('script'));
        if (scriptPolicy === 'all') {
            scriptsKept = scripts.length;
        } else {
            stripUnsafeAttributesInRoot(doc);
            for (var i = 0; i < scripts.length; i++) {
                var s = scripts[i];
                var typeVal = String(s.getAttribute('type') || '').trim().toLowerCase();
                var srcVal = String(s.getAttribute('src') || '').trim();
                var body = s.textContent || '';

                var isJsType = !typeVal || typeVal === 'text/javascript' || typeVal === 'application/javascript' || typeVal === 'module';
                var keep = false;

                if (scriptPolicy === 'tailwind' && isJsType) {
                    if (srcVal) {
                        var cls = classifyTailwindModeScriptSrc(srcVal);
                        if (cls) {
                            keep = true;
                            cdnSources.push(cls.cspSource);
                            if (cls.needsWasm) needsWasm = true;
                            if (cls.kind === 'icon') hasIconHydrator = true;
                        }
                    } else {
                        var cfgData = parseTailwindConfigData(body);
                        if (cfgData !== null) {
                            keep = true;
                            var safeScriptBody = buildSafeTailwindConfigScript(cfgData);
                            s.textContent = safeScriptBody;
                            s.removeAttribute('nonce');
                            inlineHashes.push(sha256Base64(safeScriptBody));
                        }
                    }
                }

                if (keep) {
                    scriptsKept += 1;
                } else {
                    scriptsRemoved += 1;
                    if (
                        /\b(?:classList|IntersectionObserver|createIcons|innerHTML|appendChild|setAttribute)\b/.test(body) ||
                        (srcVal && /lucide|feather|iconify|gsap|aos|scrollreveal|swiper/i.test(srcVal))
                    ) {
                        dependsOnScripts = true;
                    }
                    s.remove();
                }
            }
        }

        ensureHeadAndBody(doc);

        return {
            doc: doc,
            title: title,
            lang: lang,
            scriptsRemoved: scriptsRemoved,
            scriptsKept: scriptsKept,
            dependsOnScripts: dependsOnScripts,
            cdnSources: cdnSources,
            inlineHashes: inlineHashes,
            needsWasm: needsWasm,
            hasIconHydrator: hasIconHydrator,
            needsStage1: scriptPolicy === 'all' || (scriptPolicy === 'tailwind' && scriptsKept > 0)
        };
    }

    function buildStage1HeadGuardScript(runId, includeIoStub) {
        var parts = [
            '(function(){',
            '  var R=' + JSON.stringify(runId) + ';',
            '  var sentNav=false;',
            '  function notifyNav(){if(sentNav)return;sentNav=true;try{window.parent.postMessage({ohcStage1:R,type:"navigated"},"*");}catch(e){}}',
            '  window.addEventListener("beforeunload",notifyNav);',
            '  window.addEventListener("pagehide",notifyNav);',
            '  try{window.parent.postMessage({ohcStage1:R,type:"head-boot"},"*");}catch(e){}',
            '})();'
        ];
        if (includeIoStub) {
            parts.push(IO_STUB_SOURCE);
        }
        return parts.join('\n');
    }

    function buildStage1CollectorScript(runId, waitMs, hydrateIcons) {
        return [
            '(function(){',
            '  var R=' + JSON.stringify(runId) + ';',
            '  var WAIT=' + JSON.stringify(Number(waitMs) || 180) + ';',
            '  var HYDRATE_ICONS=' + JSON.stringify(Boolean(hydrateIcons)) + ';',
            '  var sentNav=false;',
            '  function notifyNav(){if(sentNav)return;sentNav=true;try{window.parent.postMessage({ohcStage1:R,type:"navigated"},"*");}catch(e){}}',
            '  window.addEventListener("beforeunload",notifyNav);',
            '  window.addEventListener("pagehide",notifyNav);',
            '  try{window.parent.postMessage({ohcStage1:R,type:"boot"},"*");}catch(e){}',
            '  function nextFrame(cb){var d=false;function f(){if(d)return;d=true;cb();}requestAnimationFrame(f);setTimeout(f,40);}',
            '  function serializeSheet(sheet){',
            '    try{var rules=sheet&&sheet.cssRules;if(!rules||!rules.length)return "";var out=[];for(var i=0;i<rules.length;i++){out.push(rules[i].cssText);}return out.join("\\n");}catch(e){return "";}',
            '  }',
            '  async function run(){',
            '    try{',
            '      if(document.readyState!=="complete"){',
            '        await new Promise(function(res){window.addEventListener("load",res,{once:true});setTimeout(res,8000);});',
            '      }',
            '      if(HYDRATE_ICONS){',
            '        try{if(window.lucide&&typeof window.lucide.createIcons==="function")window.lucide.createIcons();}catch(e){}',
            '        try{if(window.feather&&typeof window.feather.replace==="function")window.feather.replace();}catch(e){}',
            '      }',
            '      await new Promise(function(res){nextFrame(function(){nextFrame(function(){setTimeout(res,WAIT);});});});',
            '      var styles=document.querySelectorAll("style");',
            '      for(var i=0;i<styles.length;i++){',
            '        var st=styles[i];',
            '        if(st.sheet){',
            '          var cssText=serializeSheet(st.sheet);',
            '          if(cssText&&cssText.length>(st.textContent||"").trim().length){st.textContent=cssText;}',
            '        }',
            '      }',
            '      if(Array.isArray(document.adoptedStyleSheets)&&document.adoptedStyleSheets.length>0&&document.head){',
            '        for(var j=0;j<document.adoptedStyleSheets.length;j++){',
            '          var aCss=serializeSheet(document.adoptedStyleSheets[j]);',
            '          if(aCss){var aEl=document.createElement("style");aEl.setAttribute("data-ohc-adopted","1");aEl.textContent=aCss;document.head.appendChild(aEl);}',
            '        }',
            '      }',
            '      var internal=document.querySelectorAll("script[data-ohc-stage1],script[data-ohc-nav-guard],script[data-ohc-io-stub]");',
            '      for(var k=0;k<internal.length;k++){internal[k].remove();}',
            '      var html="<!doctype html>\\n"+document.documentElement.outerHTML;',
            '      window.parent.postMessage({ohcStage1:R,type:"hydrated",html:html},"*");',
            '    }catch(err){',
            '      window.parent.postMessage({ohcStage1:R,type:"error",message:err&&err.message?err.message:String(err)},"*");',
            '    }',
            '  }',
            '  run();',
            '})();'
        ].join('\n');
    }

    function buildStage2BootstrapScript(compileConfig) {
        var configJson = JSON.stringify(compileConfig).replace(/</g, '\\u003c');
        return [
            '(function(){',
            '  var CFG = ' + configJson + ';',
            '  var port = null;',
            '  var nextReqId = 1;',
            '  var pendingResize = {};',
            '  var sentNav = false;',
            '  function notifyNav(){',
            '    if (sentNav) return;',
            '    sentNav = true;',
            '    try { window.parent.postMessage({ ohcStage2Signal: "navigated" }, "*"); } catch (e) {}',
            '  }',
            '  window.addEventListener("beforeunload", notifyNav);',
            '  window.addEventListener("pagehide", notifyNav);',
            '  function nextFrame(cb){',
            '    var done = false;',
            '    function finish(){ if (done) return; done = true; cb(); }',
            '    requestAnimationFrame(finish);',
            '    setTimeout(finish, 40);',
            '  }',
            '  function setViewportWidth(px){',
            '    return new Promise(function(resolve){',
            '      var id = nextReqId++;',
            '      pendingResize[id] = resolve;',
            '      port.postMessage({ type: "resize", reqId: id, width: px });',
            '    });',
            '  }',
            '  async function fetchStylesheet(href){',
            '    if (!href || !/^https?:/i.test(href)) return null;',
            '    try {',
            '      var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;',
            '      var t = ctrl ? setTimeout(function(){ ctrl.abort(); }, 6000) : null;',
            '      var resp = await fetch(href, { mode: "cors", credentials: "omit", signal: ctrl ? ctrl.signal : undefined });',
            '      if (t) clearTimeout(t);',
            '      if (!resp.ok) return null;',
            '      return await resp.text();',
            '    } catch (e) {',
            '      return null;',
            '    }',
            '  }',
            '  async function runCompile(){',
            '    try {',
            '      if (document.readyState !== "complete") {',
            '        await new Promise(function(resolve){ window.addEventListener("load", resolve, { once: true }); setTimeout(resolve, 8000); });',
            '      }',
            '      await new Promise(function(resolve){ nextFrame(function(){ nextFrame(resolve); }); });',
            '      if (!window.OHCCompiler || typeof window.OHCCompiler.compile !== "function") {',
            '        throw new Error("OHCCompiler bundle did not initialize.");',
            '      }',
            '      var res = await window.OHCCompiler.compile({',
            '        prefix: CFG.prefix,',
            '        breakpoints: CFG.breakpoints,',
            '        strictBreakpoints: CFG.strictBreakpoints,',
            '        keepAuthoredClasses: false,',
            '        scriptsRan: CFG.scriptsRan,',
            '        scriptsRemoved: CFG.scriptsRemoved,',
            '        scriptsKept: CFG.scriptsKept,',
            '        dependsOnScripts: CFG.dependsOnScripts,',
            '        hostResetCss: CFG.hostResetCss,',
            '        setViewportWidth: setViewportWidth,',
            '        fetchStylesheet: fetchStylesheet',
            '      });',
            '      port.postMessage({ type: "result", data: {',
            '        html: res && typeof res.html === "string" ? res.html : "",',
            '        css: res && typeof res.css === "string" ? res.css : "",',
            '        leftoverCss: res && typeof res.leftoverCss === "string" ? res.leftoverCss : "",',
            '        rootClass: res && typeof res.rootClass === "string" ? res.rootClass : "",',
            '        report: res && res.report && typeof res.report === "object" ? res.report : {}',
            '      }});',
            '    } catch (err) {',
            '      port.postMessage({ type: "error", message: err && err.message ? err.message : String(err) });',
            '    }',
            '  }',
            '  window.addEventListener("message", function(ev){',
            '    if (ev.source !== window.parent || !ev.data || ev.data.type !== "ohc-stage2-port" || !ev.ports || !ev.ports[0] || port) return;',
            '    port = ev.ports[0];',
            '    port.onmessage = function(pe){',
            '      var d = pe.data;',
            '      if (d && d.type === "resized" && pendingResize[d.reqId]) {',
            '        var fn = pendingResize[d.reqId];',
            '        delete pendingResize[d.reqId];',
            '        nextFrame(fn);',
            '      }',
            '    };',
            '    runCompile();',
            '  });',
            '  window.parent.postMessage({ ohcStage2Signal: "boot" }, "*");',
            '})();'
        ].join('\n');
    }

    function runStage1Hydration(prepared, scriptPolicy, timeoutMs) {
        return new Promise(function (resolve, reject) {
            var doc = prepared.doc;
            var runId = 's1-' + generateNonce();
            var collectorSource = escapeScriptTagClose(buildStage1CollectorScript(runId, 180, prepared.hasIconHydrator));
            var inlineHashes = prepared.inlineHashes.slice();

            if (scriptPolicy === 'all') {
                var headGuard = doc.createElement('script');
                headGuard.setAttribute('data-ohc-nav-guard', '1');
                headGuard.textContent = escapeScriptTagClose(buildStage1HeadGuardScript(runId, true));
                doc.head.insertBefore(headGuard, doc.head.firstChild);
            } else {
                inlineHashes.push(sha256Base64(collectorSource));
            }

            var cspMeta = doc.createElement('meta');
            cspMeta.setAttribute('http-equiv', 'Content-Security-Policy');
            cspMeta.setAttribute('content', buildStage1Csp(scriptPolicy, prepared.cdnSources, inlineHashes, prepared.needsWasm));
            doc.head.insertBefore(cspMeta, doc.head.firstChild);

            var collectorScript = doc.createElement('script');
            collectorScript.setAttribute('data-ohc-stage1', '1');
            collectorScript.textContent = collectorSource;
            doc.body.appendChild(collectorScript);

            var srcdoc = '<!doctype html>\n' + doc.documentElement.outerHTML;

            var iframe = document.createElement('iframe');
            iframe.setAttribute('sandbox', 'allow-scripts');
            iframe.setAttribute('aria-hidden', 'true');
            iframe.style.cssText = 'position:fixed;left:0;top:0;width:1440px;height:900px;opacity:0;pointer-events:none;border:0;z-index:-1;';

            var settled = false;
            var bootReceived = false;
            var loadCount = 0;
            var navCheckTimer = null;
            var stage1Timeout = Math.min(timeoutMs, 15000);
            var timer = setTimeout(function () {
                cleanup();
                reject(new Error('Sandboxed page hydration timed out after ' + Math.round(stage1Timeout / 1000) + 's.'));
            }, stage1Timeout);

            function cleanup() {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (navCheckTimer) clearTimeout(navCheckTimer);
                window.removeEventListener('message', onMessage);
                iframe.removeEventListener('load', onLoad);
                if (iframe.parentNode) {
                    iframe.parentNode.removeChild(iframe);
                }
            }

            function abortNavigation() {
                if (settled) return;
                cleanup();
                reject(new Error('Sandboxed frame navigated away from the source document; compilation aborted.'));
            }

            function onLoad() {
                if (settled) return;
                loadCount += 1;
                if (loadCount > 1) {
                    abortNavigation();
                    return;
                }
                if (!bootReceived) {
                    navCheckTimer = setTimeout(function () {
                        if (!settled && !bootReceived) {
                            abortNavigation();
                        }
                    }, 80);
                }
            }

            function onMessage(event) {
                if (settled || event.source !== iframe.contentWindow) {
                    return;
                }
                var msg = event.data;
                if (!msg || typeof msg !== 'object' || msg.ohcStage1 !== runId) {
                    return;
                }
                if (msg.type === 'boot') {
                    bootReceived = true;
                    return;
                }
                if (msg.type === 'navigated') {
                    abortNavigation();
                    return;
                }
                if (msg.type === 'hydrated') {
                    var hydratedHtml = typeof msg.html === 'string' ? msg.html : '';
                    cleanup();
                    resolve(hydratedHtml);
                    return;
                }
                if (msg.type === 'error') {
                    cleanup();
                    reject(new Error(typeof msg.message === 'string' ? msg.message : 'Hydration error'));
                }
            }

            window.addEventListener('message', onMessage);
            iframe.addEventListener('load', onLoad);
            iframe.srcdoc = srcdoc;
            document.body.appendChild(iframe);
        });
    }

    function runStage2Compile(stage2RawHtml, compilerSource, compileConfig, timeoutMs) {
        return new Promise(function (resolve, reject) {
            var parser = new DOMParser();
            var doc = parser.parseFromString(String(stage2RawHtml || ''), 'text/html');
            stripNavigationHazardsInRoot(doc);
            stripUnsafeAttributesInRoot(doc);
            stripAllScriptsInRoot(doc);
            ensureHeadAndBody(doc);

            var stage2Nonce = generateNonce();
            var cspMeta = doc.createElement('meta');
            cspMeta.setAttribute('http-equiv', 'Content-Security-Policy');
            cspMeta.setAttribute('content', buildStage2Csp(stage2Nonce));
            doc.head.insertBefore(cspMeta, doc.head.firstChild);

            var compilerScript = doc.createElement('script');
            compilerScript.setAttribute('nonce', stage2Nonce);
            compilerScript.setAttribute('data-ohc-compiler', '1');
            compilerScript.textContent = escapeScriptTagClose(compilerSource);
            doc.body.appendChild(compilerScript);

            var bootScript = doc.createElement('script');
            bootScript.setAttribute('nonce', stage2Nonce);
            bootScript.setAttribute('data-ohc-bootstrap', '1');
            bootScript.textContent = escapeScriptTagClose(buildStage2BootstrapScript(compileConfig));
            doc.body.appendChild(bootScript);

            var srcdoc = '<!doctype html>\n' + doc.documentElement.outerHTML;

            var iframe = document.createElement('iframe');
            iframe.setAttribute('sandbox', 'allow-scripts');
            iframe.setAttribute('aria-hidden', 'true');
            iframe.style.cssText = 'position:fixed;left:0;top:0;width:1440px;height:900px;opacity:0;pointer-events:none;border:0;z-index:-1;';

            var channel = new MessageChannel();
            var settled = false;
            var bootReceived = false;
            var loadCount = 0;
            var navCheckTimer = null;

            var timer = setTimeout(function () {
                cleanup();
                reject(new Error('Sandboxed compilation timed out after ' + Math.round(timeoutMs / 1000) + 's.'));
            }, timeoutMs);

            function cleanup() {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                if (navCheckTimer) clearTimeout(navCheckTimer);
                window.removeEventListener('message', onSignal);
                iframe.removeEventListener('load', onLoad);
                try { channel.port1.close(); } catch (e) {}
                if (iframe.parentNode) {
                    iframe.parentNode.removeChild(iframe);
                }
            }

            function abortNavigation() {
                if (settled) return;
                cleanup();
                reject(new Error('Sandboxed frame navigated away from the source document; compilation aborted.'));
            }

            function onLoad() {
                if (settled) return;
                loadCount += 1;
                if (loadCount > 1) {
                    abortNavigation();
                    return;
                }
                if (!bootReceived) {
                    navCheckTimer = setTimeout(function () {
                        if (!settled && !bootReceived) {
                            abortNavigation();
                        }
                    }, 80);
                }
            }

            channel.port1.onmessage = function (ev) {
                if (settled) return;
                var msg = ev.data;
                if (!msg || typeof msg !== 'object') return;

                if (msg.type === 'resize') {
                    var width = Math.max(200, Math.min(3840, parseInt(msg.width, 10) || 1440));
                    iframe.style.width = width + 'px';
                    requestAnimationFrame(function () {
                        requestAnimationFrame(function () {
                            if (!settled) {
                                channel.port1.postMessage({ type: 'resized', reqId: msg.reqId });
                            }
                        });
                    });
                    return;
                }
                if (msg.type === 'result') {
                    var data = msg.data && typeof msg.data === 'object' ? msg.data : {};
                    cleanup();
                    resolve(data);
                    return;
                }
                if (msg.type === 'error') {
                    cleanup();
                    reject(new Error(typeof msg.message === 'string' ? msg.message : 'Compiler error'));
                }
            };

            function onSignal(event) {
                if (settled || event.source !== iframe.contentWindow) {
                    return;
                }
                var msg = event.data;
                if (!msg || typeof msg !== 'object') return;
                if (msg.ohcStage2Signal === 'navigated') {
                    abortNavigation();
                    return;
                }
                if (msg.ohcStage2Signal === 'boot' && !bootReceived) {
                    bootReceived = true;
                    try {
                        iframe.contentWindow.postMessage({ type: 'ohc-stage2-port' }, '*', [channel.port2]);
                    } catch (err) {
                        cleanup();
                        reject(new Error('Failed to connect to compiler sandbox.'));
                    }
                }
            }

            window.addEventListener('message', onSignal);
            iframe.addEventListener('load', onLoad);
            iframe.srcdoc = srcdoc;
            document.body.appendChild(iframe);
        });
    }

    /**
     * Build the preview iframe srcdoc STRICTLY from the exact frozen payload object
     * (`payload.html`, `payload.css`, `payload.leftoverCss`) plus `hostResetCss`.
     * Never accepts a separate preview HTML field.
     */
    function buildPreviewDocument(payload, options) {
        var p = payload && typeof payload === 'object' ? payload : {};
        var opts = options && typeof options === 'object' ? options : p;
        var lang = String(opts.lang || 'en').replace(/["<>]/g, '');
        var hostBlock = escapeStyleTagClose((opts.hostResetCss || '') + SVG_HOST_RULE);
        var dialectBlock = escapeStyleTagClose(p.css || '');
        var leftoverBlock = escapeStyleTagClose(p.leftoverCss || '');
        var bodyHtml = typeof p.html === 'string' ? p.html : '';

        var parts = [
            '<!doctype html>',
            '<html lang="' + lang + '"><head>',
            '<meta charset="utf-8">',
            '<meta http-equiv="Content-Security-Policy" content="' + buildPreviewCsp() + '">',
            '<meta name="viewport" content="width=device-width, initial-scale=1">',
            '<style data-ohc-host>' + hostBlock + '</style>',
            '<style data-ohc-dialect>' + dialectBlock + '</style>'
        ];
        if (leftoverBlock.trim()) {
            parts.push('<style data-ohc-leftover>' + leftoverBlock + '</style>');
        }
        parts.push('</head><body><main id="oxy-main">' + bodyHtml + '</main></body></html>');
        return parts.join('\n');
    }

    function extractHttpUrl(raw, urlsSet, hostsSet) {
        if (!raw || typeof raw !== 'string') return;
        var trimmed = raw.trim();
        if (!/^https?:\/\//i.test(trimmed)) return;
        try {
            var u = new URL(trimmed);
            if (u.protocol === 'http:' || u.protocol === 'https:') {
                urlsSet[u.href] = true;
                if (u.hostname) {
                    hostsSet[u.hostname.toLowerCase()] = true;
                }
            }
        } catch (e) {}
    }

    function collectCssExternalUrls(cssText, urlsSet, hostsSet) {
        var text = String(cssText || '');
        var re = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)|@import\s+(?:"([^"]+)"|'([^']+)')/gi;
        var m;
        while ((m = re.exec(text)) !== null) {
            var candidate = m[1] || m[2] || m[3] || m[4] || m[5] || '';
            extractHttpUrl(candidate, urlsSet, hostsSet);
        }
    }

    function collectHiddenCssClasses(cssText) {
        var hiddenClasses = Object.create(null);
        var text = String(cssText || '');
        var ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
        var m;
        while ((m = ruleRe.exec(text)) !== null) {
            var sel = m[1];
            var decls = m[2];
            if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(decls)) {
                var clsRe = /^\s*\.([a-zA-Z0-9_-]+)\s*$/;
                var parts = sel.split(',');
                for (var i = 0; i < parts.length; i++) {
                    var cm = clsRe.exec(parts[i]);
                    if (cm) {
                        hiddenClasses[cm[1]] = true;
                    }
                }
            }
        }
        return hiddenClasses;
    }

    /**
     * Recompute authoritative payload facts directly in the parent from the frozen
     * payload object (`html`, `css`, `leftoverCss`) — never trusting sandbox summaries.
     */
    function computePayloadFacts(payload, prefix) {
        var p = payload && typeof payload === 'object' ? payload : {};
        var html = typeof p.html === 'string' ? p.html : '';
        var css = typeof p.css === 'string' ? p.css : '';
        var leftoverCss = typeof p.leftoverCss === 'string' ? p.leftoverCss : '';
        var requiredPrefix = typeof prefix === 'string' && prefix.trim() ? prefix.trim() : 'ohc-';

        var htmlBytes = utf8Bytes(html).length;
        var cssBytes = utf8Bytes(css).length;
        var leftoverBytes = utf8Bytes(leftoverCss).length;

        var urlsSet = Object.create(null);
        var hostsSet = Object.create(null);
        collectCssExternalUrls(css, urlsSet, hostsSet);
        collectCssExternalUrls(leftoverCss, urlsSet, hostsSet);

        var hiddenCssClasses = collectHiddenCssClasses(css + '\n' + leftoverCss);

        var elementCount = 0;
        var classesSet = Object.create(null);
        var nonPrefixedSet = Object.create(null);
        var linkCount = 0;
        var hiddenElements = 0;

        if (typeof DOMParser !== 'undefined') {
            var doc = new DOMParser().parseFromString('<!doctype html><html><body>' + html + '</body></html>', 'text/html');
            var all = doc.body ? doc.body.querySelectorAll('*') : [];
            elementCount = all.length;

            for (var i = 0; i < all.length; i++) {
                var el = all[i];
                var tag = el.tagName ? el.tagName.toLowerCase() : '';
                if ((tag === 'a' || tag === 'area') && el.hasAttribute('href')) {
                    linkCount += 1;
                }

                var clsAttr = el.getAttribute('class') || '';
                var elHiddenByClass = false;
                if (clsAttr) {
                    var tokens = clsAttr.trim().split(/\s+/);
                    for (var c = 0; c < tokens.length; c++) {
                        var cname = tokens[c];
                        if (!cname) continue;
                        classesSet[cname] = true;
                        if (cname.indexOf(requiredPrefix) !== 0) {
                            nonPrefixedSet[cname] = true;
                        }
                        if (hiddenCssClasses[cname]) {
                            elHiddenByClass = true;
                        }
                    }
                }

                var styleAttr = el.getAttribute('style') || '';
                var isHidden = el.hasAttribute('hidden') ||
                    String(el.getAttribute('aria-hidden') || '').toLowerCase() === 'true' ||
                    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(styleAttr) ||
                    elHiddenByClass;
                if (isHidden) {
                    hiddenElements += 1;
                }

                var urlAttrs = ['href', 'src', 'poster', 'action', 'formaction', 'data'];
                for (var u = 0; u < urlAttrs.length; u++) {
                    var val = el.getAttribute(urlAttrs[u]);
                    if (val) {
                        extractHttpUrl(val, urlsSet, hostsSet);
                    }
                }
                var srcset = el.getAttribute('srcset');
                if (srcset) {
                    var candidates = srcset.split(',');
                    for (var s = 0; s < candidates.length; s++) {
                        var first = candidates[s].trim().split(/\s+/)[0];
                        if (first) {
                            extractHttpUrl(first, urlsSet, hostsSet);
                        }
                    }
                }
            }
        } else {
            // Lightweight fallback for Node unit tests without DOMParser.
            var tagMatches = html.match(/<[a-zA-Z][a-zA-Z0-9:-]*\b/g) || [];
            elementCount = tagMatches.length;
            var linkMatches = html.match(/<(?:a|area)\b[^>]*\bhref\s*=/gi) || [];
            linkCount = linkMatches.length;
            var clsRe = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
            var cm;
            while ((cm = clsRe.exec(html)) !== null) {
                var parts = (cm[1] || cm[2] || '').trim().split(/\s+/);
                for (var pIdx = 0; pIdx < parts.length; pIdx++) {
                    if (!parts[pIdx]) continue;
                    classesSet[parts[pIdx]] = true;
                    if (parts[pIdx].indexOf(requiredPrefix) !== 0) {
                        nonPrefixedSet[parts[pIdx]] = true;
                    }
                    if (hiddenCssClasses[parts[pIdx]]) {
                        hiddenElements += 1;
                    }
                }
            }
            var attrUrlRe = /\b(?:href|src|poster|action|formaction|data)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
            var um;
            while ((um = attrUrlRe.exec(html)) !== null) {
                extractHttpUrl(um[1] || um[2] || '', urlsSet, hostsSet);
            }
        }

        var externalUrls = Object.keys(urlsSet).sort();
        var externalHosts = Object.keys(hostsSet).sort();
        var nonPrefixedClasses = Object.keys(nonPrefixedSet).sort();

        return Object.freeze({
            elementCount: elementCount,
            classCount: Object.keys(classesSet).length,
            htmlBytes: htmlBytes,
            cssBytes: cssBytes,
            leftoverBytes: leftoverBytes,
            linkCount: linkCount,
            externalUrls: Object.freeze(externalUrls),
            externalHosts: Object.freeze(externalHosts),
            hiddenElements: hiddenElements,
            nonPrefixedClasses: Object.freeze(nonPrefixedClasses)
        });
    }

    async function compileInSandbox(options) {
        var rawHtml = String(options.rawHtml || '');
        var compilerSource = String(options.compilerSource || '');
        var hostResetCss = String(options.hostResetCss || '');
        var scriptPolicy = options.scriptPolicy || 'tailwind';
        var prefix = options.prefix || 'ohc-';
        var timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 30000;

        var prepared = prepareSourceDocument(rawHtml, scriptPolicy);
        var stage2SourceHtml = rawHtml;

        if (prepared.needsStage1) {
            stage2SourceHtml = await runStage1Hydration(prepared, scriptPolicy, timeoutMs);
        }

        var data = await runStage2Compile(stage2SourceHtml, compilerSource, {
            prefix: prefix,
            breakpoints: Array.isArray(options.breakpoints) ? options.breakpoints : [1119, 1023, 767, 479],
            strictBreakpoints: Boolean(options.strictBreakpoints),
            keepAuthoredClasses: false,
            scriptsRan: scriptPolicy === 'all',
            scriptsRemoved: prepared.scriptsRemoved,
            scriptsKept: prepared.scriptsKept,
            dependsOnScripts: prepared.dependsOnScripts,
            hostResetCss: hostResetCss
        }, timeoutMs);

        // Single frozen payload object used identically for preview, parent-derived facts, and POST.
        var payload = Object.freeze({
            html: typeof data.html === 'string' ? data.html : '',
            css: typeof data.css === 'string' ? data.css : '',
            leftoverCss: typeof data.leftoverCss === 'string' ? data.leftoverCss : ''
        });

        var facts = computePayloadFacts(payload, prefix);
        var previewDocument = buildPreviewDocument(payload, {
            lang: prepared.lang,
            hostResetCss: hostResetCss
        });

        return Object.freeze({
            payload: payload,
            facts: facts,
            prefix: prefix,
            rootClass: typeof data.rootClass === 'string' ? data.rootClass : '',
            report: data.report && typeof data.report === 'object' ? data.report : {},
            sourceTitle: prepared.title,
            sourceLang: prepared.lang,
            previewDocument: previewDocument,
            idempotencyKey: generateRunKey()
        });
    }

    var api = {
        sha256Base64: sha256Base64,
        generateRunKey: generateRunKey,
        classifyTailwindModeScriptSrc: classifyTailwindModeScriptSrc,
        isTailwindLoaderSrc: isTailwindLoaderSrc,
        parseTailwindConfigData: parseTailwindConfigData,
        isTailwindConfigInlineScript: isTailwindConfigInlineScript,
        buildSafeTailwindConfigScript: buildSafeTailwindConfigScript,
        buildStage1Csp: buildStage1Csp,
        buildStage2Csp: buildStage2Csp,
        buildCompilerCsp: buildCompilerCsp,
        buildPreviewCsp: buildPreviewCsp,
        prepareSourceDocument: prepareSourceDocument,
        buildPreviewDocument: buildPreviewDocument,
        computePayloadFacts: computePayloadFacts,
        compileInSandbox: compileInSandbox
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    global.OHCAdminSandbox = api;
})(typeof window !== 'undefined' ? window : globalThis);
