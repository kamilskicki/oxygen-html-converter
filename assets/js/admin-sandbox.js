(function (global) {
    'use strict';

    var SVG_HOST_RULE = '\n.ohc-svg{display:inline-flex;width:1em;height:1em}.ohc-svg>svg{width:100%;height:100%}\n';
    var ALLOWED_TAILWIND_HOSTS = [
        'cdn.tailwindcss.com',
        'unpkg.com',
        'cdn.jsdelivr.net'
    ];

    var IO_STUB_SOURCE = '(function(){if(typeof window==="undefined")return;var FakeIO=function(cb){this._cb=cb;};FakeIO.prototype.observe=function(el){var self=this;if(!el||typeof self._cb!=="function")return;Promise.resolve().then(function(){try{var r=el.getBoundingClientRect();self._cb([{target:el,isIntersecting:true,intersectionRatio:1,boundingClientRect:r,intersectionRect:r,rootBounds:null,time:performance.now()}],self);}catch(e){}});};FakeIO.prototype.unobserve=function(){};FakeIO.prototype.disconnect=function(){};FakeIO.prototype.takeRecords=function(){return[];};window.IntersectionObserver=FakeIO;})();';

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

    function isTailwindLoaderSrc(src) {
        if (!src || typeof src !== 'string') {
            return false;
        }
        try {
            var url = new URL(src.trim());
            if (url.protocol !== 'https:') {
                return false;
            }
            var host = url.hostname.toLowerCase();
            if (host === 'cdn.tailwindcss.com') {
                return true;
            }
            if ((host === 'unpkg.com' || host === 'cdn.jsdelivr.net') && /tailwindcss/i.test(url.pathname)) {
                return true;
            }
            return false;
        } catch (e) {
            return false;
        }
    }

    function isTailwindConfigInlineScript(body) {
        if (!body || typeof body !== 'string') {
            return false;
        }
        var trimmed = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').trim();
        if (!trimmed) {
            return false;
        }
        return /^(?:window\.)?tailwind\.config\s*=\s*[\s\S]+;?$/.test(trimmed) &&
            !/\b(?:document|fetch|XMLHttpRequest|eval|Function|addEventListener|querySelector|classList|import|window\s*\[)\b/.test(trimmed);
    }

    function buildCompilerCsp(scriptPolicy, nonce) {
        if (scriptPolicy === 'all') {
            return "form-action 'none'; object-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: http: data: blob:;";
        }
        if (scriptPolicy === 'none') {
            return "default-src 'self' https: data: blob:; style-src 'unsafe-inline' https: data:; img-src https: http: data: blob:; font-src https: data:; connect-src https:; frame-src 'self' about: blob:; script-src 'nonce-" + nonce + "'; form-action 'none'; object-src 'none';";
        }
        // Default: Tailwind CDN + inlined compiler via nonce
        var twHosts = ALLOWED_TAILWIND_HOSTS.map(function (h) { return 'https://' + h; }).join(' ');
        return "default-src 'self' https: data: blob:; style-src 'unsafe-inline' https: data:; img-src https: http: data: blob:; font-src https: data:; connect-src https:; frame-src 'self' about: blob:; script-src 'nonce-" + nonce + "' " + twHosts + " 'wasm-unsafe-eval'; form-action 'none'; object-src 'none';";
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

    function stripUnsafeAttributes(doc) {
        var all = doc.querySelectorAll('*');
        for (var i = 0; i < all.length; i++) {
            var el = all[i];
            var attrs = Array.prototype.slice.call(el.attributes);
            for (var j = 0; j < attrs.length; j++) {
                var name = attrs[j].name.toLowerCase();
                if (name.indexOf('on') === 0 || name === 'srcdoc') {
                    el.removeAttribute(attrs[j].name);
                }
            }
        }
    }

    function prepareSourceDocument(rawHtml, scriptPolicy, nonce) {
        var parser = new DOMParser();
        var doc = parser.parseFromString(String(rawHtml || ''), 'text/html');

        var title = (doc.title || '').trim();
        var lang = (doc.documentElement && doc.documentElement.getAttribute('lang')) || 'en';

        // Remove source CSP meta tags and <base> tags so our CSP and relative resolution stay intact.
        var metas = doc.querySelectorAll('meta[http-equiv]');
        for (var m = 0; m < metas.length; m++) {
            if (String(metas[m].getAttribute('http-equiv') || '').toLowerCase() === 'content-security-policy') {
                metas[m].remove();
            }
        }
        var bases = doc.querySelectorAll('base');
        for (var b = 0; b < bases.length; b++) {
            bases[b].remove();
        }

        var scriptsRemoved = 0;
        var scriptsKept = 0;
        var dependsOnScripts = false;

        var scripts = Array.prototype.slice.call(doc.querySelectorAll('script'));
        if (scriptPolicy === 'all') {
            scriptsKept = scripts.length;
        } else {
            stripUnsafeAttributes(doc);
            for (var i = 0; i < scripts.length; i++) {
                var s = scripts[i];
                var typeVal = String(s.getAttribute('type') || '').trim().toLowerCase();
                var srcVal = String(s.getAttribute('src') || '').trim();
                var body = s.textContent || '';

                var isJsType = !typeVal || typeVal === 'text/javascript' || typeVal === 'application/javascript' || typeVal === 'module';
                var keep = false;

                if (scriptPolicy === 'tailwind' && isJsType) {
                    if (srcVal && isTailwindLoaderSrc(srcVal)) {
                        keep = true;
                    } else if (!srcVal && isTailwindConfigInlineScript(body)) {
                        keep = true;
                        s.setAttribute('nonce', nonce);
                    }
                }

                if (keep) {
                    scriptsKept += 1;
                } else {
                    scriptsRemoved += 1;
                    if (
                        /\b(?:classList|IntersectionObserver|createIcons|innerHTML|appendChild|setAttribute)\b/.test(body) ||
                        (srcVal && /lucide|gsap|aos|scrollreveal|swiper/i.test(srcVal))
                    ) {
                        dependsOnScripts = true;
                    }
                    s.remove();
                }
            }
        }

        if (!doc.head) {
            var head = doc.createElement('head');
            doc.documentElement.insertBefore(head, doc.documentElement.firstChild);
        }
        if (!doc.body) {
            var bodyEl = doc.createElement('body');
            doc.documentElement.appendChild(bodyEl);
        }

        // Insert our CSP meta as the very first element inside <head>.
        var cspMeta = doc.createElement('meta');
        cspMeta.setAttribute('http-equiv', 'Content-Security-Policy');
        cspMeta.setAttribute('content', buildCompilerCsp(scriptPolicy, nonce));
        doc.head.insertBefore(cspMeta, doc.head.firstChild);

        if (scriptPolicy === 'all') {
            var ioScript = doc.createElement('script');
            ioScript.setAttribute('nonce', nonce);
            ioScript.setAttribute('data-ohc-io-stub', '1');
            ioScript.textContent = IO_STUB_SOURCE;
            doc.head.insertBefore(ioScript, cspMeta.nextSibling);
        }

        return {
            doc: doc,
            title: title,
            lang: lang,
            scriptsRemoved: scriptsRemoved,
            scriptsKept: scriptsKept,
            dependsOnScripts: dependsOnScripts
        };
    }

    function buildBootstrapScript(runId, compileConfig) {
        var configJson = JSON.stringify(compileConfig).replace(/</g, '\\u003c');
        return [
            '(function(){',
            '  var RUN_ID = ' + JSON.stringify(runId) + ';',
            '  var CFG = ' + configJson + ';',
            '  var nextReqId = 1;',
            '  var pendingResize = {};',
            '  function nextFrame(cb){',
            '    var done = false;',
            '    function finish(){ if (done) return; done = true; cb(); }',
            '    requestAnimationFrame(finish);',
            '    setTimeout(finish, 40);',
            '  }',
            '  window.addEventListener("message", function(ev){',
            '    if (ev.source !== window.parent || !ev.data || ev.data.ohcRunId !== RUN_ID) return;',
            '    if (ev.data.type === "resized" && pendingResize[ev.data.reqId]) {',
            '      var fn = pendingResize[ev.data.reqId];',
            '      delete pendingResize[ev.data.reqId];',
            '      nextFrame(fn);',
            '    }',
            '  });',
            '  function setViewportWidth(px){',
            '    return new Promise(function(resolve){',
            '      var id = nextReqId++;',
            '      pendingResize[id] = resolve;',
            '      window.parent.postMessage({ ohcRunId: RUN_ID, type: "resize", reqId: id, width: px }, "*");',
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
            '  function waitFrames(){',
            '    return new Promise(function(resolve){',
            '      nextFrame(function(){ nextFrame(function(){ setTimeout(resolve, CFG.waitMs || 0); }); });',
            '    });',
            '  }',
            '  async function run(){',
            '    try {',
            '      if (document.readyState !== "complete") {',
            '        await new Promise(function(resolve){ window.addEventListener("load", resolve, { once: true }); setTimeout(resolve, 8000); });',
            '      }',
            '      await waitFrames();',
            '      if (!window.OHCCompiler || typeof window.OHCCompiler.compile !== "function") {',
            '        throw new Error("OHCCompiler bundle did not initialize.");',
            '      }',
            '      var res = await window.OHCCompiler.compile({',
            '        prefix: CFG.prefix,',
            '        breakpoints: CFG.breakpoints,',
            '        strictBreakpoints: CFG.strictBreakpoints,',
            '        keepAuthoredClasses: CFG.keepAuthoredClasses,',
            '        scriptsRan: CFG.scriptsRan,',
            '        scriptsRemoved: CFG.scriptsRemoved,',
            '        scriptsKept: CFG.scriptsKept,',
            '        dependsOnScripts: CFG.dependsOnScripts,',
            '        hostResetCss: CFG.hostResetCss,',
            '        setViewportWidth: setViewportWidth,',
            '        fetchStylesheet: fetchStylesheet',
            '      });',
            '      window.parent.postMessage({ ohcRunId: RUN_ID, type: "result", data: res }, "*");',
            '    } catch (err) {',
            '      window.parent.postMessage({ ohcRunId: RUN_ID, type: "error", message: err && err.message ? err.message : String(err) }, "*");',
            '    }',
            '  }',
            '  run();',
            '})();'
        ].join('\n');
    }

    function buildPreviewDocument(params) {
        var lang = String(params.lang || 'en').replace(/["<>]/g, '');
        var hostBlock = escapeStyleTagClose((params.hostResetCss || '') + SVG_HOST_RULE);
        var dialectBlock = escapeStyleTagClose(params.css || '');
        var leftoverBlock = escapeStyleTagClose(params.leftoverCss || '');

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
        parts.push('</head><body><main id="oxy-main">' + (params.previewHtml || '') + '</main></body></html>');
        return parts.join('\n');
    }

    function compileInSandbox(options) {
        return new Promise(function (resolve, reject) {
            var rawHtml = String(options.rawHtml || '');
            var compilerSource = String(options.compilerSource || '');
            var hostResetCss = String(options.hostResetCss || '');
            var scriptPolicy = options.scriptPolicy || 'tailwind';
            var nonce = generateNonce();
            var runId = 'ohc-' + generateNonce();

            var prepared = prepareSourceDocument(rawHtml, scriptPolicy, nonce);
            var doc = prepared.doc;

            var compilerScript = doc.createElement('script');
            compilerScript.setAttribute('nonce', nonce);
            compilerScript.setAttribute('data-ohc-compiler', '1');
            compilerScript.textContent = escapeScriptTagClose(compilerSource);
            doc.body.appendChild(compilerScript);

            var bootScript = doc.createElement('script');
            bootScript.setAttribute('nonce', nonce);
            bootScript.setAttribute('data-ohc-bootstrap', '1');
            bootScript.textContent = escapeScriptTagClose(buildBootstrapScript(runId, {
                prefix: options.prefix || 'ohc-',
                breakpoints: Array.isArray(options.breakpoints) ? options.breakpoints : [1119, 1023, 767, 479],
                strictBreakpoints: Boolean(options.strictBreakpoints),
                keepAuthoredClasses: Boolean(options.keepAuthoredClasses),
                scriptsRan: scriptPolicy === 'all',
                scriptsRemoved: prepared.scriptsRemoved,
                scriptsKept: prepared.scriptsKept,
                dependsOnScripts: prepared.dependsOnScripts,
                hostResetCss: hostResetCss,
                waitMs: scriptPolicy === 'none' ? 0 : 180
            }));
            doc.body.appendChild(bootScript);

            var srcdoc = '<!doctype html>\n' + doc.documentElement.outerHTML;

            var iframe = document.createElement('iframe');
            // Strictly allow-scripts ONLY (never allow-same-origin).
            iframe.setAttribute('sandbox', 'allow-scripts');
            iframe.setAttribute('aria-hidden', 'true');
            iframe.style.cssText = 'position:fixed;left:0;top:0;width:1440px;height:900px;opacity:0;pointer-events:none;border:0;z-index:-1;';

            var settled = false;
            var timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 30000;
            var timer = setTimeout(function () {
                cleanup();
                reject(new Error('Sandboxed compilation timed out after ' + Math.round(timeoutMs / 1000) + 's.'));
            }, timeoutMs);

            function cleanup() {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                window.removeEventListener('message', onMessage);
                if (iframe.parentNode) {
                    iframe.parentNode.removeChild(iframe);
                }
            }

            function onMessage(event) {
                if (event.source !== iframe.contentWindow) {
                    return;
                }
                var msg = event.data;
                if (!msg || typeof msg !== 'object' || msg.ohcRunId !== runId) {
                    return;
                }
                if (msg.type === 'resize') {
                    var width = Math.max(200, Math.min(3840, parseInt(msg.width, 10) || 1440));
                    iframe.style.width = width + 'px';
                    requestAnimationFrame(function () {
                        requestAnimationFrame(function () {
                            if (iframe.contentWindow) {
                                iframe.contentWindow.postMessage({
                                    ohcRunId: runId,
                                    type: 'resized',
                                    reqId: msg.reqId
                                }, '*');
                            }
                        });
                    });
                    return;
                }
                if (msg.type === 'result') {
                    var data = msg.data && typeof msg.data === 'object' ? msg.data : {};
                    cleanup();
                    resolve({
                        html: typeof data.html === 'string' ? data.html : '',
                        previewHtml: typeof data.previewHtml === 'string' ? data.previewHtml : '',
                        css: typeof data.css === 'string' ? data.css : '',
                        leftoverCss: typeof data.leftoverCss === 'string' ? data.leftoverCss : '',
                        rootClass: typeof data.rootClass === 'string' ? data.rootClass : '',
                        report: data.report && typeof data.report === 'object' ? data.report : {},
                        sourceTitle: prepared.title,
                        sourceLang: prepared.lang,
                        previewDocument: buildPreviewDocument({
                            lang: prepared.lang,
                            hostResetCss: hostResetCss,
                            css: typeof data.css === 'string' ? data.css : '',
                            leftoverCss: typeof data.leftoverCss === 'string' ? data.leftoverCss : '',
                            previewHtml: typeof data.previewHtml === 'string' ? data.previewHtml : ''
                        })
                    });
                    return;
                }
                if (msg.type === 'error') {
                    cleanup();
                    reject(new Error(typeof msg.message === 'string' ? msg.message : 'Compiler error'));
                }
            }

            window.addEventListener('message', onMessage);
            iframe.srcdoc = srcdoc;
            document.body.appendChild(iframe);
        });
    }

    var api = {
        isTailwindLoaderSrc: isTailwindLoaderSrc,
        isTailwindConfigInlineScript: isTailwindConfigInlineScript,
        buildCompilerCsp: buildCompilerCsp,
        buildPreviewCsp: buildPreviewCsp,
        prepareSourceDocument: prepareSourceDocument,
        buildPreviewDocument: buildPreviewDocument,
        compileInSandbox: compileInSandbox
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    global.OHCAdminSandbox = api;
})(typeof window !== 'undefined' ? window : globalThis);
