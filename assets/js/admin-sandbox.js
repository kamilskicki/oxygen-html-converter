(function (global) {
    'use strict';

    var PLACEHOLDER_BASE = 'https://ohc-placeholder.invalid/';

    // M3: Prototype-cached DOM getters/methods so DOM clobbering (e.g. <img name="body">,
    // <form name="querySelectorAll">) cannot shadow Document/Element APIs in DOMParser docs.
    function getGetter(proto, prop) {
        if (!proto) return null;
        var cur = proto;
        while (cur) {
            var desc = Object.getOwnPropertyDescriptor(cur, prop);
            if (desc && typeof desc.get === 'function') return desc.get;
            cur = Object.getPrototypeOf(cur);
        }
        return null;
    }

    var _docHead = typeof Document !== 'undefined' ? getGetter(Document.prototype, 'head') : null;
    var _docBody = typeof Document !== 'undefined' ? getGetter(Document.prototype, 'body') : null;
    var _docEl = typeof Document !== 'undefined' ? getGetter(Document.prototype, 'documentElement') : null;
    var _docTitle = typeof Document !== 'undefined' ? getGetter(Document.prototype, 'title') : null;
    var _docDoctype = typeof Document !== 'undefined' ? getGetter(Document.prototype, 'doctype') : null;
    var _docCreateEl = typeof Document !== 'undefined' ? Document.prototype.createElement : null;
    var _docQSA = typeof Document !== 'undefined' ? Document.prototype.querySelectorAll : null;
    var _fragQSA = typeof DocumentFragment !== 'undefined' ? DocumentFragment.prototype.querySelectorAll : null;
    var _elQSA = typeof Element !== 'undefined' ? Element.prototype.querySelectorAll : null;
    var _elTagName = typeof Element !== 'undefined' ? getGetter(Element.prototype, 'tagName') : null;
    var _elAttrs = typeof Element !== 'undefined' ? getGetter(Element.prototype, 'attributes') : null;
    var _elOuterHtml = typeof Element !== 'undefined' ? getGetter(Element.prototype, 'outerHTML') : null;
    var _elGetAttr = typeof Element !== 'undefined' ? Element.prototype.getAttribute : null;
    var _elHasAttr = typeof Element !== 'undefined' ? Element.prototype.hasAttribute : null;
    var _elSetAttr = typeof Element !== 'undefined' ? Element.prototype.setAttribute : null;
    var _elRemoveAttr = typeof Element !== 'undefined' ? Element.prototype.removeAttribute : null;
    var _elRemove = typeof Element !== 'undefined' ? Element.prototype.remove : null;
    var _nodeFirstChild = typeof Node !== 'undefined' ? getGetter(Node.prototype, 'firstChild') : null;
    var _nodeInsertBefore = typeof Node !== 'undefined' ? Node.prototype.insertBefore : null;
    var _nodeAppendChild = typeof Node !== 'undefined' ? Node.prototype.appendChild : null;
    var _nodeTextContent = typeof Node !== 'undefined' ? getGetter(Node.prototype, 'textContent') : null;
    var _nodeSetTextContent = typeof Node !== 'undefined' && Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')
        ? Object.getOwnPropertyDescriptor(Node.prototype, 'textContent').set
        : null;
    var _tplContent = typeof HTMLTemplateElement !== 'undefined' ? getGetter(HTMLTemplateElement.prototype, 'content') : null;

    var SAFE_DOM = {
        head: function (d) { return d ? (_docHead ? _docHead.call(d) : d.head) : null; },
        body: function (d) { return d ? (_docBody ? _docBody.call(d) : d.body) : null; },
        docEl: function (d) { return d ? (_docEl ? _docEl.call(d) : d.documentElement) : null; },
        title: function (d) { return d ? String(_docTitle ? _docTitle.call(d) : (d.title || '')) : ''; },
        doctype: function (d) { return d ? (_docDoctype ? _docDoctype.call(d) : d.doctype) : null; },
        createEl: function (d, tag) { return _docCreateEl ? _docCreateEl.call(d, tag) : d.createElement(tag); },
        qsa: function (root, sel) {
            if (!root) return [];
            if (typeof Document !== 'undefined' && root instanceof Document && _docQSA) return _docQSA.call(root, sel);
            if (typeof DocumentFragment !== 'undefined' && root instanceof DocumentFragment && _fragQSA) return _fragQSA.call(root, sel);
            if (typeof Element !== 'undefined' && root instanceof Element && _elQSA) return _elQSA.call(root, sel);
            return typeof root.querySelectorAll === 'function' ? root.querySelectorAll(sel) : [];
        },
        tagName: function (el) { return el ? String(_elTagName ? _elTagName.call(el) : (el.tagName || '')) : ''; },
        attrs: function (el) { return el ? (_elAttrs ? _elAttrs.call(el) : (el.attributes || [])) : []; },
        outerHTML: function (el) { return el ? String(_elOuterHtml ? _elOuterHtml.call(el) : (el.outerHTML || '')) : ''; },
        getAttr: function (el, n) { return el ? (_elGetAttr ? _elGetAttr.call(el, n) : el.getAttribute(n)) : null; },
        hasAttr: function (el, n) { return el ? Boolean(_elHasAttr ? _elHasAttr.call(el, n) : el.hasAttribute(n)) : false; },
        setAttr: function (el, n, v) { if (!el) return; if (_elSetAttr) _elSetAttr.call(el, n, v); else el.setAttribute(n, v); },
        removeAttr: function (el, n) { if (!el) return; if (_elRemoveAttr) _elRemoveAttr.call(el, n); else el.removeAttribute(n); },
        remove: function (el) { if (!el) return; if (_elRemove) _elRemove.call(el); else if (el.remove) el.remove(); },
        firstChild: function (n) { return n ? (_nodeFirstChild ? _nodeFirstChild.call(n) : n.firstChild) : null; },
        insertBefore: function (p, c, r) { return _nodeInsertBefore ? _nodeInsertBefore.call(p, c, r) : p.insertBefore(c, r); },
        appendChild: function (p, c) { return _nodeAppendChild ? _nodeAppendChild.call(p, c) : p.appendChild(c); },
        text: function (n) { return n ? String(_nodeTextContent ? _nodeTextContent.call(n) : (n.textContent || '')) : ''; },
        setText: function (n, v) { if (!n) return; if (_nodeSetTextContent) _nodeSetTextContent.call(n, v); else n.textContent = v; },
        templateContent: function (el) { return el ? (_tplContent ? _tplContent.call(el) : el.content) : null; }
    };

    function normalizeProtocolRelativeUrl(raw) {
        if (!raw || typeof raw !== 'string') return '';
        var trimmed = raw.trim();
        if (trimmed.indexOf('//') === 0 && trimmed.length > 2 && trimmed[2] !== '/') {
            return 'https:' + trimmed;
        }
        return trimmed;
    }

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
        var trimmed = normalizeProtocolRelativeUrl(src);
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

    function isTailwindMetadataSrc(src) {
        var cls = classifyTailwindModeScriptSrc(src);
        if (cls !== null && cls.kind === 'tailwind') {
            return true;
        }
        var trimmed = normalizeProtocolRelativeUrl(src);
        if (!trimmed) {
            return false;
        }
        try {
            var u = new URL(trimmed);
            if (u.protocol !== 'https:' || u.username || u.password || u.port) {
                return false;
            }
            var host = u.hostname.toLowerCase();
            var pathname = u.pathname || '/';
            if (pathname.indexOf('..') !== -1 || pathname.indexOf('%') !== -1 || pathname.indexOf('\\') !== -1) {
                return false;
            }
            if (host === 'cdn.tailwindcss.com') {
                return PLAY_CDN_PATH_RE.test(pathname);
            }
            if (host === 'cdn.jsdelivr.net') {
                return JSDELIVR_TW_BROWSER_RE.test(pathname);
            }
            if (host === 'unpkg.com') {
                return UNPKG_TW_BROWSER_RE.test(pathname);
            }
            return false;
        } catch (e) {
            return false;
        }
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
        if (!root) {
            return;
        }
        // Strip <base> elements anywhere.
        var bases = Array.prototype.slice.call(SAFE_DOM.qsa(root, 'base'));
        for (var b = 0; b < bases.length; b++) {
            SAFE_DOM.remove(bases[b]);
        }
        // Strip ALL <meta http-equiv> except Content-Type (catches refresh, CSP, set-cookie, etc. in any case/quoting).
        var metas = Array.prototype.slice.call(SAFE_DOM.qsa(root, 'meta[http-equiv]'));
        for (var m = 0; m < metas.length; m++) {
            var eq = String(SAFE_DOM.getAttr(metas[m], 'http-equiv') || '').trim().toLowerCase();
            if (eq !== 'content-type') {
                SAFE_DOM.remove(metas[m]);
            }
        }
        // Also sanitize inside <template> fragments.
        var templates = Array.prototype.slice.call(SAFE_DOM.qsa(root, 'template'));
        for (var t = 0; t < templates.length; t++) {
            var tplContent = SAFE_DOM.templateContent(templates[t]);
            if (tplContent) {
                stripNavigationHazardsInRoot(tplContent);
            }
        }
    }

    function stripUnsafeAttributesInRoot(root) {
        if (!root) {
            return;
        }
        var all = SAFE_DOM.qsa(root, '*');
        for (var i = 0; i < all.length; i++) {
            var el = all[i];
            var attrs = Array.prototype.slice.call(SAFE_DOM.attrs(el));
            for (var j = 0; j < attrs.length; j++) {
                var name = attrs[j].name.toLowerCase();
                if (name.indexOf('on') === 0 || name === 'srcdoc') {
                    SAFE_DOM.removeAttr(el, attrs[j].name);
                }
            }
            if (SAFE_DOM.tagName(el).toLowerCase() === 'template') {
                var tplContent = SAFE_DOM.templateContent(el);
                if (tplContent) {
                    stripUnsafeAttributesInRoot(tplContent);
                }
            }
        }
    }

    function stripAllScriptsInRoot(root) {
        if (!root) {
            return;
        }
        var scripts = Array.prototype.slice.call(SAFE_DOM.qsa(root, 'script'));
        for (var i = 0; i < scripts.length; i++) {
            SAFE_DOM.remove(scripts[i]);
        }
        var templates = Array.prototype.slice.call(SAFE_DOM.qsa(root, 'template'));
        for (var t = 0; t < templates.length; t++) {
            var tplContent = SAFE_DOM.templateContent(templates[t]);
            if (tplContent) {
                stripAllScriptsInRoot(tplContent);
            }
        }
    }

    function ensureHeadAndBody(doc) {
        var docEl = SAFE_DOM.docEl(doc);
        if (!docEl) return;
        if (!SAFE_DOM.head(doc)) {
            var head = SAFE_DOM.createEl(doc, 'head');
            SAFE_DOM.insertBefore(docEl, head, SAFE_DOM.firstChild(docEl));
        }
        if (!SAFE_DOM.body(doc)) {
            var bodyEl = SAFE_DOM.createEl(doc, 'body');
            SAFE_DOM.appendChild(docEl, bodyEl);
        }
    }

    function serializeDocument(doc) {
        var docEl = SAFE_DOM.docEl(doc);
        if (!docEl) return '';
        var dt = SAFE_DOM.doctype(doc);
        var prefix = dt && dt.name ? ('<!doctype ' + dt.name + '>\n') : '<!doctype html>\n';
        return prefix + SAFE_DOM.outerHTML(docEl);
    }

    /**
     * Prepare source document for Stage 1 (optional hydration) OR inspect scripts/metadata.
     * Shared DOM-based preprocessor used by both the Admin UI sandbox and the CLI.
     * NEVER attaches a compiler nonce to any page script.
     */
    function prepareSourceDocument(rawHtml, scriptPolicy) {
        var parser = new DOMParser();
        var doc = parser.parseFromString(String(rawHtml || ''), 'text/html');

        var docEl = SAFE_DOM.docEl(doc);
        var bodyEl = SAFE_DOM.body(doc);
        var title = SAFE_DOM.title(doc).trim();
        var lang = (docEl && SAFE_DOM.getAttr(docEl, 'lang')) || 'en';
        var dir = String((bodyEl && SAFE_DOM.getAttr(bodyEl, 'dir')) || (docEl && SAFE_DOM.getAttr(docEl, 'dir')) || '').trim().toLowerCase();

        stripNavigationHazardsInRoot(doc);

        var scriptsRemoved = 0;
        var scriptsKept = 0;
        var dependsOnScripts = false;
        var cdnSources = [];
        var inlineHashes = [];
        var needsWasm = false;
        var hasIconHydrator = false;
        var tailwindExpected = false;
        var tailwindScriptUrl = '';

        var scripts = Array.prototype.slice.call(SAFE_DOM.qsa(doc, 'script'));
        if (scriptPolicy === 'all') {
            scriptsKept = scripts.length;
            for (var a = 0; a < scripts.length; a++) {
                var aSrc = normalizeProtocolRelativeUrl(SAFE_DOM.getAttr(scripts[a], 'src') || '');
                if (aSrc && isTailwindMetadataSrc(aSrc)) {
                    tailwindExpected = true;
                    tailwindScriptUrl = aSrc;
                }
            }
        } else {
            stripUnsafeAttributesInRoot(doc);
            for (var i = 0; i < scripts.length; i++) {
                var s = scripts[i];
                var typeVal = String(SAFE_DOM.getAttr(s, 'type') || '').trim().toLowerCase();
                var rawSrcVal = String(SAFE_DOM.getAttr(s, 'src') || '').trim();
                var srcVal = normalizeProtocolRelativeUrl(rawSrcVal);
                var body = SAFE_DOM.text(s);

                var isJsType = !typeVal || typeVal === 'text/javascript' || typeVal === 'application/javascript' || typeVal === 'module';
                var keep = false;

                if (scriptPolicy === 'tailwind' && isJsType) {
                    if (srcVal) {
                        var cls = classifyTailwindModeScriptSrc(srcVal);
                        if (cls) {
                            keep = true;
                            if (srcVal !== rawSrcVal) {
                                SAFE_DOM.setAttr(s, 'src', srcVal);
                            }
                            cdnSources.push(cls.cspSource);
                            if (cls.needsWasm) needsWasm = true;
                            if (cls.kind === 'icon') hasIconHydrator = true;
                            if (cls.kind === 'tailwind') {
                                tailwindExpected = true;
                                tailwindScriptUrl = srcVal;
                            }
                        }
                    } else {
                        var cfgData = parseTailwindConfigData(body);
                        if (cfgData !== null) {
                            keep = true;
                            var safeScriptBody = buildSafeTailwindConfigScript(cfgData);
                            SAFE_DOM.setText(s, safeScriptBody);
                            SAFE_DOM.removeAttr(s, 'nonce');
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
                    SAFE_DOM.remove(s);
                }
            }
        }

        ensureHeadAndBody(doc);

        return {
            doc: doc,
            title: title,
            lang: lang,
            dir: dir,
            scriptsRemoved: scriptsRemoved,
            scriptsKept: scriptsKept,
            dependsOnScripts: dependsOnScripts,
            cdnSources: cdnSources,
            inlineHashes: inlineHashes,
            needsWasm: needsWasm,
            hasIconHydrator: hasIconHydrator,
            tailwindExpected: tailwindExpected,
            tailwindScriptUrl: tailwindScriptUrl,
            needsStage1: scriptPolicy === 'all' || (scriptPolicy === 'tailwind' && scriptsKept > 0)
        };
    }

    function buildStage1HeadGuardScript(runId, includeIoStub) {
        var parts = [
            '(function(){',
            '  var R=' + JSON.stringify(runId) + ';',
            '  var sentNav=false;',
            '  var failed=[];',
            '  window.__ohcStage1Failed=failed;',
            '  window.addEventListener("error",function(ev){',
            '    try{',
            '      var t=ev&&ev.target;',
            '      if(!t||t===window||!t.tagName)return;',
            '      var tag=String(t.tagName).toLowerCase();',
            '      if(tag==="link"){',
            '        var rel=String(t.getAttribute("rel")||"").toLowerCase();',
            '        if(rel.indexOf("stylesheet")!==-1){failed.push({kind:"stylesheet",url:t.getAttribute("href")||t.href||"",reason:"Stylesheet failed to load"});}',
            '      }else if(tag==="script"&&t.getAttribute("src")){',
            '        failed.push({kind:"script",url:t.getAttribute("src")||t.src||"",reason:"Script failed to load"});',
            '      }',
            '    }catch(e){}',
            '  },true);',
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
            '  var docQsa=Document.prototype.querySelectorAll;',
            '  var docHead=Object.getOwnPropertyDescriptor(Document.prototype,"head").get;',
            '  var docElG=Object.getOwnPropertyDescriptor(Document.prototype,"documentElement").get;',
            '  var docCreate=Document.prototype.createElement;',
            '  var docAdopted=Object.getOwnPropertyDescriptor(Document.prototype,"adoptedStyleSheets");',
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
            '      var failed=Array.isArray(window.__ohcStage1Failed)?window.__ohcStage1Failed.slice():[];',
            '      var links=docQsa.call(document,"link[rel~=\\"stylesheet\\"]");',
            '      for(var l=0;l<links.length;l++){',
            '        var lk=links[l];',
            '        if(!lk.sheet){failed.push({kind:"stylesheet",url:lk.getAttribute("href")||lk.href||"",reason:"Stylesheet failed to load"});}',
            '      }',
            '      var styles=docQsa.call(document,"style");',
            '      for(var i=0;i<styles.length;i++){',
            '        var st=styles[i];',
            '        if(st.sheet){',
            '          var cssText=serializeSheet(st.sheet);',
            '          if(cssText&&cssText.length>(st.textContent||"").trim().length){st.textContent=cssText;}',
            '        }',
            '      }',
            '      var adopted=docAdopted&&docAdopted.get?docAdopted.get.call(document):null;',
            '      var headEl=docHead.call(document);',
            '      if(Array.isArray(adopted)&&adopted.length>0&&headEl){',
            '        for(var j=0;j<adopted.length;j++){',
            '          var aCss=serializeSheet(adopted[j]);',
            '          if(aCss){var aEl=docCreate.call(document,"style");aEl.setAttribute("data-ohc-adopted","1");aEl.textContent=aCss;headEl.appendChild(aEl);}',
            '        }',
            '      }',
            '      var internal=docQsa.call(document,"script[data-ohc-stage1],script[data-ohc-nav-guard],script[data-ohc-io-stub]");',
            '      for(var k=0;k<internal.length;k++){internal[k].remove();}',
            '      var html="<!doctype html>\\n"+docElG.call(document).outerHTML;',
            '      window.parent.postMessage({ohcStage1:R,type:"hydrated",html:html,failedResources:failed},"*");',
            '    }catch(err){',
            '      window.parent.postMessage({ohcStage1:R,type:"error",message:err&&err.message?err.message:String(err)},"*");',
            '    }',
            '  }',
            '  run();',
            '})();'
        ].join('\n');
    }

    function buildStage2HeadTrackerScript() {
        return [
            '(function(){',
            '  var failed=[];',
            '  window.__ohcStage2Failed=failed;',
            '  window.addEventListener("error",function(ev){',
            '    try{',
            '      var t=ev&&ev.target;',
            '      if(!t||t===window||!t.tagName)return;',
            '      var tag=String(t.tagName).toLowerCase();',
            '      if(tag==="link"){',
            '        var rel=String(t.getAttribute("rel")||"").toLowerCase();',
            '        if(rel.indexOf("stylesheet")!==-1){failed.push({kind:"stylesheet",url:t.getAttribute("href")||t.href||"",reason:"Stylesheet failed to load"});}',
            '      }',
            '    }catch(e){}',
            '  },true);',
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
            '  var fetchFailed = [];',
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
            '    if (!href) return null;',
            '    var url = String(href).trim();',
            '    if (url.indexOf("//") === 0 && url.length > 2 && url[2] !== "/") url = "https:" + url;',
            '    if (!/^https?:/i.test(url)) return null;',
            '    try {',
            '      var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;',
            '      var t = ctrl ? setTimeout(function(){ ctrl.abort(); }, 6000) : null;',
            '      var resp = await fetch(url, { mode: "cors", credentials: "omit", signal: ctrl ? ctrl.signal : undefined });',
            '      if (t) clearTimeout(t);',
            '      if (!resp.ok) {',
            '        fetchFailed.push({ kind: "stylesheet", url: url, reason: "HTTP " + resp.status });',
            '        return null;',
            '      }',
            '      return await resp.text();',
            '    } catch (e) {',
            '      fetchFailed.push({ kind: "stylesheet", url: url, reason: (e && e.message) ? e.message : "Network/CORS error" });',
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
            '      var initialFailed = [];',
            '      if (Array.isArray(CFG.stage1FailedResources)) { for (var i = 0; i < CFG.stage1FailedResources.length; i++) initialFailed.push(CFG.stage1FailedResources[i]); }',
            '      if (Array.isArray(window.__ohcStage2Failed)) { for (var j = 0; j < window.__ohcStage2Failed.length; j++) initialFailed.push(window.__ohcStage2Failed[j]); }',
            '      var res = await window.OHCCompiler.compile({',
            '        prefix: CFG.prefix,',
            '        breakpoints: CFG.breakpoints,',
            '        strictBreakpoints: CFG.strictBreakpoints,',
            '        keepAuthoredClasses: false,',
            '        scriptsRan: CFG.scriptsRan,',
            '        scriptsPolicy: CFG.scriptsPolicy || "tailwind",',
            '        scriptsRemoved: CFG.scriptsRemoved,',
            '        scriptsKept: CFG.scriptsKept,',
            '        dependsOnScripts: CFG.dependsOnScripts,',
            '        tailwindExpected: Boolean(CFG.tailwindExpected),',
            '        tailwindScriptUrl: CFG.tailwindScriptUrl || "",',
            '        failedResources: initialFailed,',
            '        hostResetCss: CFG.hostResetCss,',
            '        setViewportWidth: setViewportWidth,',
            '        fetchStylesheet: fetchStylesheet',
            '      });',
            '      if (res && res.report && Array.isArray(res.report.failedResources) && fetchFailed.length > 0) {',
            '        var seen = Object.create(null);',
            '        for (var a = 0; a < res.report.failedResources.length; a++) { seen[res.report.failedResources[a].kind + "|" + res.report.failedResources[a].url] = true; }',
            '        for (var b = 0; b < fetchFailed.length; b++) {',
            '          var fk = fetchFailed[b].kind + "|" + fetchFailed[b].url;',
            '          if (!seen[fk]) { seen[fk] = true; res.report.failedResources.push(fetchFailed[b]); }',
            '        }',
            '      }',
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

    // Fixed allowlist of iframe sandbox tokens actually required by our three sinks:
    // stage 1 ('allow-scripts'), stage 2 ('allow-scripts'), and preview ('').
    var ALLOWED_SANDBOX_TOKENS = Object.freeze(Object.assign(Object.create(null), {
        'allow-scripts': true
    }));

    function normalizeSafeSandboxTokens(sandboxValue) {
        if (typeof sandboxValue !== 'string') {
            throw new Error('Sandboxed iframe requires an explicit string sandbox attribute.');
        }
        var tokens = sandboxValue.trim() ? sandboxValue.trim().toLowerCase().split(/\s+/) : [];
        var normalized = [];
        var seen = Object.create(null);
        for (var i = 0; i < tokens.length; i++) {
            var tok = tokens[i];
            if (ALLOWED_SANDBOX_TOKENS[tok] !== true) {
                throw new Error('Refusing to create iframe with disallowed sandbox token: ' + tok + '.');
            }
            if (!seen[tok]) {
                seen[tok] = true;
                normalized.push(tok);
            }
        }
        return normalized.join(' ');
    }

    function createSandboxedIframe(options) {
        var opts = options && typeof options === 'object' ? options : {};
        var doc = opts.document || document;
        var safeSandbox = normalizeSafeSandboxTokens(typeof opts.sandbox === 'string' ? opts.sandbox : '');
        var iframe = doc.createElement('iframe');
        // Always set sandbox BEFORE srcdoc so the frame is guaranteed an opaque origin.
        iframe.setAttribute('sandbox', safeSandbox);
        if (opts.ariaHidden !== false) {
            iframe.setAttribute('aria-hidden', 'true');
        }
        if (typeof opts.cssText === 'string') {
            iframe.style.cssText = opts.cssText;
        }
        if (typeof opts.onLoad === 'function') {
            iframe.addEventListener('load', opts.onLoad);
        }
        if (typeof opts.srcdoc === 'string') {
            iframe.srcdoc = opts.srcdoc;
        }
        return iframe;
    }

    function setSandboxedIframeSrcdoc(iframe, srcdoc, expectedSandbox) {
        if (!iframe) return;
        var sandboxVal = typeof expectedSandbox === 'string'
            ? expectedSandbox
            : (typeof iframe.getAttribute === 'function' && iframe.getAttribute('sandbox') !== null
                ? iframe.getAttribute('sandbox')
                : '');
        var safeSandbox = normalizeSafeSandboxTokens(sandboxVal);
        iframe.setAttribute('sandbox', safeSandbox);
        iframe.srcdoc = String(srcdoc || '');
    }

    var SANDBOX_IFRAME_CSS = 'position:fixed;left:0;top:0;width:1440px;height:900px;opacity:0;pointer-events:none;border:0;z-index:-1;';

    function runStage1Hydration(prepared, scriptPolicy, timeoutMs) {
        return new Promise(function (resolve, reject) {
            var doc = prepared.doc;
            var runId = 's1-' + generateNonce();
            var headGuardSource = escapeScriptTagClose(buildStage1HeadGuardScript(runId, scriptPolicy === 'all'));
            var collectorSource = escapeScriptTagClose(buildStage1CollectorScript(runId, 180, prepared.hasIconHydrator));
            var inlineHashes = prepared.inlineHashes.slice();

            var docHead = SAFE_DOM.head(doc);
            var docBody = SAFE_DOM.body(doc);

            var headGuard = SAFE_DOM.createEl(doc, 'script');
            SAFE_DOM.setAttr(headGuard, 'data-ohc-nav-guard', '1');
            SAFE_DOM.setText(headGuard, headGuardSource);
            SAFE_DOM.insertBefore(docHead, headGuard, SAFE_DOM.firstChild(docHead));

            if (scriptPolicy !== 'all') {
                inlineHashes.push(sha256Base64(headGuardSource));
                inlineHashes.push(sha256Base64(collectorSource));
            }

            var cspMeta = SAFE_DOM.createEl(doc, 'meta');
            SAFE_DOM.setAttr(cspMeta, 'http-equiv', 'Content-Security-Policy');
            SAFE_DOM.setAttr(cspMeta, 'content', buildStage1Csp(scriptPolicy, prepared.cdnSources, inlineHashes, prepared.needsWasm));
            SAFE_DOM.insertBefore(docHead, cspMeta, SAFE_DOM.firstChild(docHead));

            var collectorScript = SAFE_DOM.createEl(doc, 'script');
            SAFE_DOM.setAttr(collectorScript, 'data-ohc-stage1', '1');
            SAFE_DOM.setText(collectorScript, collectorSource);
            SAFE_DOM.appendChild(docBody, collectorScript);

            var srcdoc = serializeDocument(doc);
            var iframe = null;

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
                if (iframe) {
                    iframe.removeEventListener('load', onLoad);
                    if (iframe.parentNode) {
                        iframe.parentNode.removeChild(iframe);
                    }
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
                if (settled || !iframe || event.source !== iframe.contentWindow) {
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
                    var stage1Failed = Array.isArray(msg.failedResources) ? msg.failedResources : [];
                    cleanup();
                    resolve({ html: hydratedHtml, failedResources: stage1Failed });
                    return;
                }
                if (msg.type === 'error') {
                    cleanup();
                    reject(new Error(typeof msg.message === 'string' ? msg.message : 'Hydration error'));
                }
            }

            iframe = createSandboxedIframe({
                sandbox: 'allow-scripts',
                cssText: SANDBOX_IFRAME_CSS,
                onLoad: onLoad,
                srcdoc: srcdoc
            });
            window.addEventListener('message', onMessage);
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
            var docHead = SAFE_DOM.head(doc);
            var docBody = SAFE_DOM.body(doc);

            var headTracker = SAFE_DOM.createEl(doc, 'script');
            SAFE_DOM.setAttr(headTracker, 'nonce', stage2Nonce);
            SAFE_DOM.setAttr(headTracker, 'data-ohc-res-tracker', '1');
            SAFE_DOM.setText(headTracker, escapeScriptTagClose(buildStage2HeadTrackerScript()));
            SAFE_DOM.insertBefore(docHead, headTracker, SAFE_DOM.firstChild(docHead));

            var cspMeta = SAFE_DOM.createEl(doc, 'meta');
            SAFE_DOM.setAttr(cspMeta, 'http-equiv', 'Content-Security-Policy');
            SAFE_DOM.setAttr(cspMeta, 'content', buildStage2Csp(stage2Nonce));
            SAFE_DOM.insertBefore(docHead, cspMeta, SAFE_DOM.firstChild(docHead));

            var compilerScript = SAFE_DOM.createEl(doc, 'script');
            SAFE_DOM.setAttr(compilerScript, 'nonce', stage2Nonce);
            SAFE_DOM.setAttr(compilerScript, 'data-ohc-compiler', '1');
            SAFE_DOM.setText(compilerScript, escapeScriptTagClose(compilerSource));
            SAFE_DOM.appendChild(docBody, compilerScript);

            var bootScript = SAFE_DOM.createEl(doc, 'script');
            SAFE_DOM.setAttr(bootScript, 'nonce', stage2Nonce);
            SAFE_DOM.setAttr(bootScript, 'data-ohc-bootstrap', '1');
            SAFE_DOM.setText(bootScript, escapeScriptTagClose(buildStage2BootstrapScript(compileConfig)));
            SAFE_DOM.appendChild(docBody, bootScript);

            var srcdoc = serializeDocument(doc);
            var iframe = null;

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
                try { channel.port1.close(); } catch (e) {}
                if (iframe) {
                    iframe.removeEventListener('load', onLoad);
                    if (iframe.parentNode) {
                        iframe.parentNode.removeChild(iframe);
                    }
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
                    if (iframe) iframe.style.width = width + 'px';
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
                if (settled || !iframe || event.source !== iframe.contentWindow) {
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

            iframe = createSandboxedIframe({
                sandbox: 'allow-scripts',
                cssText: SANDBOX_IFRAME_CSS,
                onLoad: onLoad,
                srcdoc: srcdoc
            });
            window.addEventListener('message', onSignal);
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
        var hostBlock = escapeStyleTagClose(opts.hostResetCss || '');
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

    function classifyUrlCandidate(raw, urlsSet, hostsSet, relativeSet) {
        if (!raw || typeof raw !== 'string') return;
        var trimmed = raw.trim();
        if (!trimmed || trimmed.charAt(0) === '#') return;
        if (/^(?:data|mailto|tel|sms|javascript|vbscript|blob|about):/i.test(trimmed)) return;
        var normalized = normalizeProtocolRelativeUrl(trimmed);
        try {
            var u = new URL(normalized, PLACEHOLDER_BASE);
            if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
            var host = (u.hostname || '').toLowerCase();
            if (host === 'ohc-placeholder.invalid') {
                if (relativeSet) relativeSet[trimmed] = true;
                return;
            }
            urlsSet[u.href] = true;
            if (host) {
                hostsSet[host] = true;
            }
        } catch (e) {}
    }

    function forEachQuotedString(text, cb) {
        var len = text.length;
        var i = 0;
        while (i < len) {
            var ch = text.charAt(i);
            if (ch === '"' || ch === "'") {
                var q = ch;
                var start = i + 1;
                i++;
                var closed = false;
                while (i < len) {
                    var c = text.charAt(i);
                    if (c === '\\') {
                        if (i + 1 < len && text.charAt(i + 1) !== '\n' && text.charAt(i + 1) !== '\r') {
                            i += 2;
                            continue;
                        }
                        break;
                    }
                    if (c === q) {
                        closed = true;
                        break;
                    }
                    i++;
                }
                if (closed) {
                    if (i > start) {
                        cb(text.slice(start, i));
                    }
                    i++;
                } else if (i < len) {
                    i++;
                }
                continue;
            }
            i++;
        }
    }

    function parseImageSetArgs(cssText, urlsSet, hostsSet, relativeSet) {
        var re = /(?:^|[^a-zA-Z0-9_-])(?:-webkit-image-set|image-set|image|cross-fade|element)\s*\(/gi;
        var m;
        while ((m = re.exec(cssText)) !== null) {
            var start = re.lastIndex;
            var depth = 1;
            var pos = start;
            while (pos < cssText.length && depth > 0) {
                var ch = cssText.charAt(pos);
                if (ch === '"' || ch === "'") {
                    var q = ch;
                    pos++;
                    while (pos < cssText.length && cssText.charAt(pos) !== q) {
                        if (cssText.charAt(pos) === '\\') pos++;
                        pos++;
                    }
                    if (pos < cssText.length) pos++;
                    continue;
                }
                if (ch === '(') depth++;
                else if (ch === ')') depth--;
                pos++;
            }
            var body = cssText.slice(start, Math.max(start, pos - (depth === 0 ? 1 : 0)));
            // Extract bare quoted strings (e.g. image-set("//cdn.example/a.png" 1x, "img/b.png" 2x))
            // Skip type("...") arguments
            var cleanBody = body.replace(/\btype\s*\(\s*(?:"[^"]*"|'[^']*')\s*\)/gi, ' ');
            forEachQuotedString(cleanBody, function (candidate) {
                classifyUrlCandidate(candidate, urlsSet, hostsSet, relativeSet);
            });
            // Advance past the matched call body so nested/unclosed calls stay O(n)
            re.lastIndex = pos;
        }
    }

    function isCssPropIdentCode(code) {
        return (code >= 97 && code <= 122) || (code >= 65 && code <= 90) ||
            (code >= 48 && code <= 57) || code === 95 || code === 45;
    }

    function isAsciiWordCode(code) {
        return (code >= 97 && code <= 122) || (code >= 65 && code <= 90) ||
            (code >= 48 && code <= 57) || code === 95;
    }

    function collectCustomPropStringUrls(cssText, urlsSet, hostsSet) {
        // Report external http(s) / protocol-relative // URLs held in quoted custom property or @property initial-value strings.
        var text = String(cssText || '');
        var len = text.length;
        var i = 0;

        while (i < len) {
            var code = text.charCodeAt(i);
            var matched = false;
            var p = i;

            if (code === 45 && i + 2 < len && text.charCodeAt(i + 1) === 45 && isCssPropIdentCode(text.charCodeAt(i + 2))) {
                p = i + 3;
                while (p < len && isCssPropIdentCode(text.charCodeAt(p))) p++;
                matched = true;
            } else if ((code === 105 || code === 73) && i + 13 <= len &&
                (i === 0 || !isAsciiWordCode(text.charCodeAt(i - 1))) &&
                text.slice(i, i + 13).toLowerCase() === 'initial-value') {
                p = i + 13;
                matched = true;
            }

            if (!matched) {
                i++;
                continue;
            }

            while (p < len && /\s/.test(text.charAt(p))) p++;
            if (p < len && text.charCodeAt(p) === 58) { // ':'
                p++;
                while (p < len && /\s/.test(text.charAt(p))) p++;
                var valStart = p;
                while (p < len) {
                    var vc = text.charCodeAt(p);
                    if (vc === 59 || vc === 123 || vc === 125) break; // ';', '{', '}'
                    p++;
                }
                if (p > valStart) {
                    forEachQuotedString(text.slice(valStart, p), function (rawCand) {
                        var candidate = rawCand.trim();
                        if (/^(?:https?:\/\/|\/\/)/i.test(candidate)) {
                            classifyUrlCandidate(candidate, urlsSet, hostsSet, null);
                        }
                    });
                }
            }
            i = p;
        }
    }

    function collectCssExternalUrls(cssText, urlsSet, hostsSet, relativeSet) {
        var text = String(cssText || '');
        var len = text.length;
        // ASCII-only lowercasing keeps string length, so indexes stay valid on the original ("\u0130".toLowerCase() is two chars).
        var lower = text.replace(/[A-Z]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 32); });
        var i = 0;
        var noMoreDbl = false;
        var noMoreSgl = false;
        var unquotedFailUntil = -1;

        while (i < len) {
            var ch = lower.charCodeAt(i);
            if ((ch === 117 && lower.startsWith('url(', i)) || (ch === 115 && lower.startsWith('src(', i))) {
                var p = i + 4;
                while (p < len && /\s/.test(text.charAt(p))) p++;
                if (p < len) {
                    var qc = text.charAt(p);
                    if (qc === '"' || qc === "'") {
                        if ((qc === '"' && !noMoreDbl) || (qc === "'" && !noMoreSgl)) {
                            var qEnd = text.indexOf(qc, p + 1);
                            if (qEnd === -1) {
                                if (qc === '"') noMoreDbl = true;
                                else noMoreSgl = true;
                            } else if (qEnd > p + 1) {
                                var afterWs = qEnd + 1;
                                while (afterWs < len && /\s/.test(text.charAt(afterWs))) afterWs++;
                                if (afterWs < len && text.charCodeAt(afterWs) === 41) { // ')'
                                    classifyUrlCandidate(text.slice(p + 1, qEnd), urlsSet, hostsSet, relativeSet);
                                    i = afterWs + 1;
                                    continue;
                                }
                            }
                        }
                    } else if (p >= unquotedFailUntil) {
                        var uEnd = p;
                        while (uEnd < len) {
                            var uc = text.charAt(uEnd);
                            if (uc === ')' || uc === '"' || uc === "'" || /\s/.test(uc)) break;
                            uEnd++;
                        }
                        if (uEnd > p) {
                            var afterU = uEnd;
                            while (afterU < len && /\s/.test(text.charAt(afterU))) afterU++;
                            if (afterU < len && text.charCodeAt(afterU) === 41) { // ')'
                                classifyUrlCandidate(text.slice(p, uEnd), urlsSet, hostsSet, relativeSet);
                                i = afterU + 1;
                                continue;
                            }
                        }
                        if (uEnd > unquotedFailUntil) unquotedFailUntil = uEnd;
                    }
                }
                i += 4;
                continue;
            }

            if (ch === 64 && lower.startsWith('@import', i) && i + 7 < len && /\s/.test(text.charAt(i + 7))) {
                var ip = i + 8;
                while (ip < len && /\s/.test(text.charAt(ip))) ip++;
                if (ip < len) {
                    var iq = text.charAt(ip);
                    if ((iq === '"' && !noMoreDbl) || (iq === "'" && !noMoreSgl)) {
                        var iqEnd = text.indexOf(iq, ip + 1);
                        if (iqEnd === -1) {
                            if (iq === '"') noMoreDbl = true;
                            else noMoreSgl = true;
                        } else if (iqEnd > ip + 1) {
                            classifyUrlCandidate(text.slice(ip + 1, iqEnd), urlsSet, hostsSet, relativeSet);
                            i = iqEnd + 1;
                            continue;
                        }
                    }
                }
                i += 7;
                continue;
            }

            i++;
        }

        parseImageSetArgs(text, urlsSet, hostsSet, relativeSet);
        collectCustomPropStringUrls(text, urlsSet, hostsSet);
    }

    function collectSrcsetUrls(srcset, urlsSet, hostsSet, relativeSet) {
        if (!srcset || typeof srcset !== 'string') return;
        var parts = srcset.split(',');
        for (var i = 0; i < parts.length; i++) {
            var seg = parts[i].trim();
            if (!seg) continue;
            // Skip continuation of a data: URI containing a comma
            if (/^base64,/i.test(seg) || (i > 0 && /^data:/i.test(parts[i - 1].trim()))) continue;
            var first = seg.split(/\s+/)[0];
            if (first) {
                classifyUrlCandidate(first, urlsSet, hostsSet, relativeSet);
            }
        }
    }

    function collectHiddenCssClasses(cssText) {
        var hiddenClasses = Object.create(null);
        var text = String(cssText || '');
        var len = text.length;
        var clsRe = /^\s*\.([a-zA-Z0-9_-]+)\s*$/;
        var hideRe = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i;

        // Single-pass O(n) scan equivalent to /([^{}@]+)\{([^{}]+)\}/g
        var segStart = 0;
        var inBlock = false;
        var selStart = 0;
        var selEnd = 0;
        var blockStart = 0;

        for (var i = 0; i < len; i++) {
            var code = text.charCodeAt(i);
            if (code === 64) { // '@'
                segStart = i + 1;
            } else if (code === 123) { // '{'
                selStart = segStart;
                selEnd = i;
                blockStart = i + 1;
                inBlock = true;
                segStart = i + 1;
            } else if (code === 125) { // '}'
                if (inBlock && selEnd > selStart && i > blockStart) {
                    var decls = text.slice(blockStart, i);
                    if (hideRe.test(decls)) {
                        var parts = text.slice(selStart, selEnd).split(',');
                        for (var p = 0; p < parts.length; p++) {
                            var cm = clsRe.exec(parts[p]);
                            if (cm) {
                                hiddenClasses[cm[1]] = true;
                            }
                        }
                    }
                }
                inBlock = false;
                segStart = i + 1;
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
        var relativeSet = Object.create(null);
        collectCssExternalUrls(css, urlsSet, hostsSet, relativeSet);
        collectCssExternalUrls(leftoverCss, urlsSet, hostsSet, relativeSet);

        var hiddenCssClasses = collectHiddenCssClasses(css + '\n' + leftoverCss);

        var elementCount = 0;
        var classesSet = Object.create(null);
        var nonPrefixedSet = Object.create(null);
        var linkCount = 0;
        var hiddenElements = 0;

        if (typeof DOMParser !== 'undefined') {
            var doc = new DOMParser().parseFromString('<!doctype html><html><body>' + html + '</body></html>', 'text/html');
            var docBody = SAFE_DOM.body(doc);
            var all = docBody ? SAFE_DOM.qsa(docBody, '*') : [];
            elementCount = all.length;

            for (var i = 0; i < all.length; i++) {
                var el = all[i];
                var tag = SAFE_DOM.tagName(el).toLowerCase();
                if ((tag === 'a' || tag === 'area') && SAFE_DOM.hasAttr(el, 'href')) {
                    linkCount += 1;
                }

                var clsAttr = SAFE_DOM.getAttr(el, 'class') || '';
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

                var styleAttr = SAFE_DOM.getAttr(el, 'style') || '';
                if (styleAttr) {
                    collectCssExternalUrls(styleAttr, urlsSet, hostsSet, relativeSet);
                }
                var isHidden = SAFE_DOM.hasAttr(el, 'hidden') ||
                    String(SAFE_DOM.getAttr(el, 'aria-hidden') || '').toLowerCase() === 'true' ||
                    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(styleAttr) ||
                    elHiddenByClass;
                if (isHidden) {
                    hiddenElements += 1;
                }

                var urlAttrs = ['href', 'src', 'poster', 'action', 'formaction', 'data', 'xlink:href'];
                for (var u = 0; u < urlAttrs.length; u++) {
                    var val = SAFE_DOM.getAttr(el, urlAttrs[u]);
                    if (val) {
                        classifyUrlCandidate(val, urlsSet, hostsSet, relativeSet);
                    }
                }
                var pingAttr = SAFE_DOM.getAttr(el, 'ping');
                if (pingAttr) {
                    var pingParts = pingAttr.trim().split(/\s+/);
                    for (var pi = 0; pi < pingParts.length; pi++) {
                        classifyUrlCandidate(pingParts[pi], urlsSet, hostsSet, relativeSet);
                    }
                }
                var srcset = SAFE_DOM.getAttr(el, 'srcset');
                if (srcset) {
                    collectSrcsetUrls(srcset, urlsSet, hostsSet, relativeSet);
                }
                var imgSrcset = SAFE_DOM.getAttr(el, 'imagesrcset');
                if (imgSrcset) {
                    collectSrcsetUrls(imgSrcset, urlsSet, hostsSet, relativeSet);
                }
            }
        } else {
            // Lightweight fallback for Node unit tests without DOMParser.
            var tagMatches = html.match(/<[a-zA-Z][a-zA-Z0-9:-]*\b/g) || [];
            elementCount = tagMatches.length;
            var linkMatches = html.match(/<(?:a|area)\b[^<>]*\bhref\s*=/gi) || [];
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
            var attrUrlRe = /\b(?:xlink:href|href|src|poster|action|formaction|data)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
            var um;
            while ((um = attrUrlRe.exec(html)) !== null) {
                classifyUrlCandidate(um[1] || um[2] || '', urlsSet, hostsSet, relativeSet);
            }
            var srcsetRe = /\b(?:image)?srcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
            var ssm;
            while ((ssm = srcsetRe.exec(html)) !== null) {
                collectSrcsetUrls(ssm[1] || ssm[2] || '', urlsSet, hostsSet, relativeSet);
            }
            var styleAttrRe = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
            var stm;
            while ((stm = styleAttrRe.exec(html)) !== null) {
                collectCssExternalUrls(stm[1] || stm[2] || '', urlsSet, hostsSet, relativeSet);
            }
        }

        var externalUrls = Object.keys(urlsSet).sort();
        var externalHosts = Object.keys(hostsSet).sort();
        var relativeUrls = Object.keys(relativeSet).sort();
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
            relativeUrls: Object.freeze(relativeUrls),
            hiddenElements: hiddenElements,
            nonPrefixedClasses: Object.freeze(nonPrefixedClasses)
        });
    }

    async function compileInSandbox(options) {
        var rawHtml = String(options.rawHtml || '');
        var compilerSource = String(options.compilerSource || '');
        var hostResetCss = String(options.hostResetCss || '');
        // Scope cut for 1.0 beta: admin UI supports only "tailwind" and "none".
        var scriptPolicy = options.scriptPolicy === 'none' ? 'none' : 'tailwind';
        var prefix = options.prefix || 'ohc-';
        var timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 30000;

        var prepared = prepareSourceDocument(rawHtml, scriptPolicy);
        var stage2SourceHtml = rawHtml;
        var stage1FailedResources = [];

        if (prepared.needsStage1) {
            var stage1Res = await runStage1Hydration(prepared, scriptPolicy, timeoutMs);
            stage2SourceHtml = stage1Res.html;
            stage1FailedResources = stage1Res.failedResources || [];
        }

        var data = await runStage2Compile(stage2SourceHtml, compilerSource, {
            prefix: prefix,
            breakpoints: Array.isArray(options.breakpoints) ? options.breakpoints : [1119, 1023, 767, 479],
            strictBreakpoints: Boolean(options.strictBreakpoints),
            keepAuthoredClasses: false,
            scriptsRan: false,
            scriptsPolicy: scriptPolicy,
            scriptsRemoved: prepared.scriptsRemoved,
            scriptsKept: prepared.scriptsKept,
            dependsOnScripts: prepared.dependsOnScripts,
            tailwindExpected: prepared.tailwindExpected,
            tailwindScriptUrl: prepared.tailwindScriptUrl,
            stage1FailedResources: stage1FailedResources,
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
            sourceDir: prepared.dir,
            previewDocument: previewDocument,
            idempotencyKey: generateRunKey()
        });
    }

    var api = {
        sha256Base64: sha256Base64,
        generateRunKey: generateRunKey,
        normalizeProtocolRelativeUrl: normalizeProtocolRelativeUrl,
        classifyTailwindModeScriptSrc: classifyTailwindModeScriptSrc,
        isTailwindLoaderSrc: isTailwindLoaderSrc,
        isTailwindMetadataSrc: isTailwindMetadataSrc,
        parseTailwindConfigData: parseTailwindConfigData,
        isTailwindConfigInlineScript: isTailwindConfigInlineScript,
        buildSafeTailwindConfigScript: buildSafeTailwindConfigScript,
        buildStage1Csp: buildStage1Csp,
        buildStage2Csp: buildStage2Csp,
        buildCompilerCsp: buildCompilerCsp,
        buildPreviewCsp: buildPreviewCsp,
        normalizeSafeSandboxTokens: normalizeSafeSandboxTokens,
        createSandboxedIframe: createSandboxedIframe,
        setSandboxedIframeSrcdoc: setSandboxedIframeSrcdoc,
        stripNavigationHazardsInRoot: stripNavigationHazardsInRoot,
        stripUnsafeAttributesInRoot: stripUnsafeAttributesInRoot,
        serializeDocument: serializeDocument,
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
