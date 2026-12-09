(function (global) {
    'use strict';

    var MAX_HTML_BYTES = 2 * 1024 * 1024;
    var MAX_CSS_BYTES = 2 * 1024 * 1024;
    var MAX_LEFTOVER_BYTES = 512 * 1024;
    var MAX_REQUEST_BYTES = 5 * 1024 * 1024;
    var PREVIEW_HEIGHT_PX = 960;

    function byteLength(str) {
        var s = String(str || '');
        if (typeof TextEncoder !== 'undefined') {
            return new TextEncoder().encode(s).length;
        }
        return unescape(encodeURIComponent(s)).length;
    }

    function fmt(template, replacements) {
        var out = String(template || '');
        if (!replacements) return out;
        Object.keys(replacements).forEach(function (k) {
            out = out.split('{' + k + '}').join(String(replacements[k]));
        });
        return out;
    }

    function initApp() {
        var config = global.ohcAdminConfig || {};
        var sandbox = global.OHCAdminSandbox;
        var reportUi = global.OHCAdminReport;
        if (!sandbox || !reportUi) {
            return;
        }

        var strings = config.strings || {};
        var siteInfo = config.siteInfo || {
            supported: true,
            canImport: true,
            reason: null,
            breakpoints: [1119, 1023, 767, 479],
            cssPrefix: 'ohc-',
            hostReset: 'classic',
            hostResetUrl: null
        };

        var statusEl = document.getElementById('ohc-status');
        var fileInput = document.getElementById('ohc-source-file');
        var htmlInput = document.getElementById('ohc-source-html');
        var prefixInput = document.getElementById('ohc-opt-prefix');
        var scriptsSelect = document.getElementById('ohc-opt-scripts');
        var strictBpCheck = document.getElementById('ohc-opt-strict-bp');
        var analyzeBtn = document.getElementById('ohc-analyze-btn');
        var clearBtn = document.getElementById('ohc-clear-btn');

        var analysisSection = document.getElementById('ohc-analysis-section');
        var previewStage = document.getElementById('ohc-preview-stage');
        var previewScaler = document.getElementById('ohc-preview-scaler');
        var previewFrame = document.getElementById('ohc-preview-frame');
        var reportContainer = document.getElementById('ohc-report-container');
        var widthButtons = Array.prototype.slice.call(document.querySelectorAll('.ohc-width-btn'));

        var modeRadios = Array.prototype.slice.call(document.querySelectorAll('input[name="ohc_target_mode"]'));
        var draftPanel = document.getElementById('ohc-target-draft-panel');
        var existingPanel = document.getElementById('ohc-target-existing-panel');
        var draftTitleInput = document.getElementById('ohc-draft-title');
        var targetSearchInput = document.getElementById('ohc-target-search');
        var targetSelect = document.getElementById('ohc-target-select');
        var replaceWrapper = document.getElementById('ohc-replace-wrapper');
        var replaceCheck = document.getElementById('ohc-opt-replace');
        var importBtn = document.getElementById('ohc-import-btn');
        var importInlineStatus = document.getElementById('ohc-import-inline-status');

        var resultSection = document.getElementById('ohc-result-section');
        var resultContainer = document.getElementById('ohc-result-container');

        if (!htmlInput || !analyzeBtn || !importBtn) {
            return;
        }

        var state = {
            compiled: null,
            imported: false,
            idempotencyKey: null,
            busy: false,
            previewWidth: 1440,
            compilerSource: config.compilerSource || null,
            hostResetCssCache: {},
            targetsById: {},
            searchTimer: null
        };

        function setInlineImportStatus(message, isError) {
            if (!importInlineStatus) return;
            importInlineStatus.textContent = message || '';
            importInlineStatus.className = 'ohc-inline-status' + (message ? ' is-visible' : '') + (isError ? ' is-error' : '');
        }

        function setStatus(message, kind, shouldFocus) {
            if (!statusEl) return;
            statusEl.textContent = message || '';
            statusEl.className = 'ohc-status' + (message ? ' is-visible' : '') + (kind ? ' is-' + kind : '');
            if (shouldFocus && message && typeof statusEl.focus === 'function') {
                statusEl.focus();
            }
        }

        function updateImportButtonState() {
            var supported = Boolean(siteInfo.supported);
            var canImport = siteInfo.canImport !== false;
            importBtn.disabled = state.busy || !state.compiled || state.imported || !supported || !canImport;
        }

        function setBusy(busy) {
            state.busy = busy;
            analyzeBtn.disabled = busy;
            if (clearBtn) clearBtn.disabled = busy;
            var undoBtn = document.getElementById('ohc-undo-btn');
            if (undoBtn) undoBtn.disabled = busy;
            var forceBtn = document.getElementById('ohc-force-replace-btn');
            if (forceBtn) forceBtn.disabled = busy;
            updateImportButtonState();
        }

        function onTargetChanged() {
            if (state.imported && state.compiled) {
                state.imported = false;
                state.idempotencyKey = typeof sandbox.generateRunKey === 'function'
                    ? sandbox.generateRunKey()
                    : ('ohc_' + Date.now());
            }
            setInlineImportStatus('', false);
            updateImportButtonState();
        }

        function getTargetMode() {
            for (var i = 0; i < modeRadios.length; i++) {
                if (modeRadios[i].checked) return modeRadios[i].value;
            }
            return 'draft';
        }

        function updateReplaceVisibility() {
            if (!replaceWrapper || !targetSelect) return;
            var selectedId = parseInt(targetSelect.value, 10) || 0;
            var item = state.targetsById[selectedId];
            var show = getTargetMode() === 'existing' && Boolean(item && item.hasPreviousImport);
            replaceWrapper.hidden = !show;
            if (!show && replaceCheck) {
                replaceCheck.checked = false;
            }
        }

        function updatePreviewScale() {
            if (!previewFrame) return;
            var targetWidth = state.previewWidth || 1440;
            previewFrame.style.width = targetWidth + 'px';
            previewFrame.style.height = PREVIEW_HEIGHT_PX + 'px';

            if (!previewStage || !previewScaler) {
                return;
            }

            var stageStyle = typeof global.getComputedStyle === 'function' ? global.getComputedStyle(previewStage) : null;
            var padX = stageStyle
                ? (parseFloat(stageStyle.paddingLeft) || 0) + (parseFloat(stageStyle.paddingRight) || 0)
                : 20;
            var available = Math.max(240, previewStage.clientWidth - padX);
            if (available <= 0) {
                return;
            }

            var scale = Math.min(1, available / targetWidth);
            if (scale < 0.999) {
                previewFrame.style.transform = 'scale(' + scale.toFixed(4) + ')';
            } else {
                previewFrame.style.transform = 'none';
            }
            previewScaler.style.width = Math.floor(targetWidth * scale) + 'px';
            previewScaler.style.height = Math.ceil(PREVIEW_HEIGHT_PX * scale) + 'px';
        }

        async function postAjax(action, fields) {
            var formData = new FormData();
            formData.append('action', action);
            formData.append('nonce', config.nonce || '');
            Object.keys(fields || {}).forEach(function (key) {
                formData.append(key, fields[key]);
            });

            var resp = await fetch(config.ajaxUrl || '', {
                method: 'POST',
                credentials: 'same-origin',
                body: formData
            });

            var json = null;
            try {
                json = await resp.json();
            } catch (e) {
                throw new Error(fmt(
                    strings.nonJsonResponse || 'Server returned a non-JSON response (HTTP {status}).',
                    { status: resp.status }
                ));
            }
            return { ok: resp.ok, status: resp.status, json: json };
        }

        async function fetchTextAsset(url) {
            if (!url || typeof url !== 'string') {
                return null;
            }
            try {
                var resp = await fetch(url, { credentials: 'same-origin', cache: 'no-cache' });
                if (!resp.ok) {
                    return null;
                }
                return await resp.text();
            } catch (e) {
                return null;
            }
        }

        async function ensureCompilerAssets() {
            if (!state.compilerSource) {
                if (!config.compilerUrl) {
                    throw new Error(strings.compilerUrlMissing || 'Compiler bundle URL is not configured.');
                }
                var cResp = await fetch(config.compilerUrl, { credentials: 'same-origin', cache: 'no-cache' });
                if (!cResp.ok) {
                    throw new Error(fmt(
                        strings.compilerLoadFailed || 'Failed to load compiler bundle (HTTP {status}).',
                        { status: cResp.status }
                    ));
                }
                state.compilerSource = await cResp.text();
            }

            var resetKind = siteInfo.hostReset === 'modern' ? 'modern' : 'classic';
            if (typeof state.hostResetCssCache[resetKind] !== 'string') {
                var rawCss = null;
                if (config.hostResetCss && typeof config.hostResetCss[resetKind] === 'string') {
                    rawCss = config.hostResetCss[resetKind];
                } else {
                    // Item C: prefer the site's REAL Oxygen vendor host reset stylesheet; fall back to bundled copy only if fetch fails.
                    if (siteInfo.hostResetUrl) {
                        rawCss = await fetchTextAsset(siteInfo.hostResetUrl);
                    }
                    if (rawCss === null && config.hostResetUrls && config.hostResetUrls[resetKind]) {
                        rawCss = await fetchTextAsset(config.hostResetUrls[resetKind]);
                    }
                }

                if (typeof rawCss === 'string' && rawCss.length > 0) {
                    if (resetKind === 'classic' && !/body\s*\{\s*margin\s*:\s*0\b/i.test(rawCss)) {
                        rawCss = rawCss + '\nbody{margin:0}\n';
                    }
                    state.hostResetCssCache[resetKind] = rawCss;
                } else {
                    state.hostResetCssCache[resetKind] = '';
                }
            }

            return {
                compilerSource: state.compilerSource,
                hostResetCss: state.hostResetCssCache[resetKind]
            };
        }

        async function searchTargets(query, preserveSelectedId) {
            if (!targetSelect) return;
            var prevSelected = preserveSelectedId !== undefined
                ? String(preserveSelectedId)
                : String(targetSelect.value || '');

            while (targetSelect.firstChild) {
                targetSelect.removeChild(targetSelect.firstChild);
            }
            var loadingOpt = document.createElement('option');
            loadingOpt.disabled = true;
            loadingOpt.textContent = strings.searchingTargets || 'Searching…';
            targetSelect.appendChild(loadingOpt);

            try {
                var res = await postAjax('oxy_html_search_targets', { q: query || '' });
                while (targetSelect.firstChild) {
                    targetSelect.removeChild(targetSelect.firstChild);
                }
                state.targetsById = {};
                var items = (res.json && res.json.success && res.json.data && Array.isArray(res.json.data.items))
                    ? res.json.data.items
                    : [];

                if (items.length === 0) {
                    var emptyOpt = document.createElement('option');
                    emptyOpt.disabled = true;
                    emptyOpt.textContent = strings.noTargetsFound || 'No matching pages or templates found.';
                    targetSelect.appendChild(emptyOpt);
                    updateReplaceVisibility();
                    return;
                }

                var prevSuffix = strings.hasPreviousImportSuffix || ' — has previous import';
                var matchedIndex = -1;
                for (var i = 0; i < items.length; i++) {
                    var item = items[i];
                    state.targetsById[item.id] = item;
                    var opt = document.createElement('option');
                    opt.value = String(item.id);
                    opt.textContent = item.title + ' [' + item.type + ', ' + item.status + ', #' + item.id + ']' +
                        (item.hasPreviousImport ? prevSuffix : '');
                    targetSelect.appendChild(opt);
                    if (prevSelected && String(item.id) === prevSelected) {
                        matchedIndex = i;
                    }
                }
                targetSelect.selectedIndex = matchedIndex >= 0 ? matchedIndex : 0;
                updateReplaceVisibility();
            } catch (err) {
                setStatus((strings.importFailed || 'Error:') + ' ' + (err && err.message ? err.message : String(err)), 'error', true);
            }
        }

        async function handleAnalyze() {
            var rawHtml = (htmlInput.value || '').trim();
            if (!rawHtml) {
                setStatus(strings.emptyHtml || 'Paste or upload HTML before analyzing.', 'error', false);
                htmlInput.focus();
                return;
            }

            setBusy(true);
            setInlineImportStatus('', false);
            if (resultSection) resultSection.hidden = true;
            setStatus(strings.loadingCompiler || 'Loading compiler assets…', '', false);

            try {
                var assets = await ensureCompilerAssets();
                setStatus(strings.analyzing || 'Compiling HTML in sandboxed preview…', '', false);

                var prefix = (prefixInput && prefixInput.value.trim()) || siteInfo.cssPrefix || 'ohc-';
                var scriptPolicy = (scriptsSelect && scriptsSelect.value) || 'tailwind';
                var compiled = await sandbox.compileInSandbox({
                    rawHtml: rawHtml,
                    compilerSource: assets.compilerSource,
                    hostResetCss: assets.hostResetCss,
                    prefix: prefix,
                    breakpoints: siteInfo.breakpoints || [1119, 1023, 767, 479],
                    strictBreakpoints: Boolean(strictBpCheck && strictBpCheck.checked),
                    scriptPolicy: scriptPolicy
                });

                state.compiled = compiled;
                state.imported = false;
                state.idempotencyKey = compiled.idempotencyKey || sandbox.generateRunKey();

                if (draftTitleInput && !draftTitleInput.value.trim() && compiled.sourceTitle) {
                    draftTitleInput.value = compiled.sourceTitle;
                }

                if (previewFrame) {
                    previewFrame.srcdoc = compiled.previewDocument;
                }
                reportUi.renderAnalysisReport(reportContainer, compiled.report, strings, compiled.facts);
                if (analysisSection) {
                    analysisSection.hidden = false;
                }
                updatePreviewScale();
                setStatus(strings.analyzeDone || 'Analysis complete.', 'success', false);
            } catch (err) {
                state.compiled = null;
                state.imported = false;
                state.idempotencyKey = null;
                setStatus((strings.analyzeFailed || 'Analysis failed:') + ' ' + (err && err.message ? err.message : String(err)), 'error', true);
            } finally {
                setBusy(false);
            }
        }

        function validatePayloadSize(requestJson, payload) {
            if (byteLength(payload.html) > MAX_HTML_BYTES) {
                return strings.payloadHtmlTooLarge || 'Compiled HTML exceeds the 2 MiB maximum upload limit.';
            }
            if (byteLength(payload.css) > MAX_CSS_BYTES) {
                return strings.payloadCssTooLarge || 'Compiled CSS exceeds the 2 MiB maximum upload limit.';
            }
            if (byteLength(payload.leftoverCss) > MAX_LEFTOVER_BYTES) {
                return strings.payloadLeftoverTooLarge || 'Custom CSS exceeds the 512 KiB maximum upload limit.';
            }
            if (byteLength(requestJson) > MAX_REQUEST_BYTES) {
                return strings.payloadTotalTooLarge || 'Total import request exceeds the 5 MiB maximum upload limit.';
            }
            return null;
        }

        async function handleImport(forceReplace) {
            if (!state.compiled || !state.compiled.payload) {
                setStatus(strings.analyzeFirst || strings.emptyHtml || 'Analyze HTML first.', 'error', true);
                return;
            }
            if (!siteInfo.supported) {
                var unsupportedMsg = siteInfo.reason || strings.runtimeUnsupported || 'Importer unavailable.';
                setStatus(unsupportedMsg, 'error', true);
                setInlineImportStatus(unsupportedMsg, true);
                return;
            }
            if (siteInfo.canImport === false) {
                var capMsg = strings.unfilteredHtmlRequired || 'Your WordPress account lacks the unfiltered_html capability required to import HTML.';
                setStatus(capMsg, 'error', true);
                setInlineImportStatus(capMsg, true);
                return;
            }

            var mode = getTargetMode();
            var target = { mode: mode };
            if (mode === 'existing') {
                var selectedId = targetSelect ? (parseInt(targetSelect.value, 10) || 0) : 0;
                if (selectedId < 1) {
                    var reqMsg = strings.selectTargetRequired || 'Select an existing page or template before importing.';
                    setStatus(reqMsg, 'error', false);
                    setInlineImportStatus(reqMsg, true);
                    if (targetSelect) targetSelect.focus();
                    return;
                }
                target.postId = selectedId;
            } else {
                target.title = (draftTitleInput && draftTitleInput.value.trim()) || state.compiled.sourceTitle || (strings.defaultDraftTitle || 'Imported Page');
                target.postType = 'page';
            }

            // Use the EXACT single frozen payload object that rendered the preview.
            var frozenPayload = state.compiled.payload;
            var requestPayload = {
                payload: {
                    html: frozenPayload.html,
                    css: frozenPayload.css,
                    leftoverCss: frozenPayload.leftoverCss,
                    report: state.compiled.report
                },
                target: target,
                options: {
                    replace: Boolean(mode === 'existing' && replaceCheck && replaceCheck.checked),
                    force_replace: Boolean(forceReplace),
                    prefix: state.compiled.prefix || siteInfo.cssPrefix || 'ohc-',
                    idempotencyKey: forceReplace ? sandbox.generateRunKey() : (state.idempotencyKey || sandbox.generateRunKey())
                }
            };

            var serialized = JSON.stringify(requestPayload);
            var sizeErr = validatePayloadSize(serialized, frozenPayload);
            if (sizeErr) {
                setStatus(sizeErr, 'error', true);
                setInlineImportStatus(sizeErr, true);
                return;
            }

            setBusy(true);
            setInlineImportStatus('', false);
            setStatus(strings.importing || 'Importing into Oxygen…', '', false);

            try {
                var res = await postAjax('oxy_html_import_compiled', {
                    data: serialized
                });
                var data = (res.json && res.json.data) ? res.json.data : {
                    success: false,
                    error: strings.unexpectedResponse || 'Unexpected server response.'
                };
                if (res.json && res.json.success) {
                    data.success = true;
                } else {
                    data.success = false;
                }

                renderResultPanel(data);
                if (data.success) {
                    state.imported = true;
                    setStatus(strings.importSuccess || 'Import completed.', 'success', false);
                    setInlineImportStatus(strings.importCompletedDisableNote || 'Imported. Edit source or target to import again.', false);
                    if (getTargetMode() === 'existing' && targetSelect) {
                        searchTargets(targetSearchInput ? targetSearchInput.value : '', data.postId || target.postId);
                    }
                } else {
                    var failMsg = (strings.importFailed || 'Import failed:') + ' ' + (data.error || '');
                    setStatus(failMsg, 'error', true);
                    setInlineImportStatus(failMsg, true);
                }
            } catch (err) {
                var errData = {
                    success: false,
                    error: err && err.message ? err.message : String(err)
                };
                renderResultPanel(errData);
                var catchMsg = (strings.importFailed || 'Import failed:') + ' ' + errData.error;
                setStatus(catchMsg, 'error', true);
                setInlineImportStatus(catchMsg, true);
            } finally {
                setBusy(false);
            }
        }

        async function handleUndo(postId) {
            setBusy(true);
            setStatus(strings.undoing || 'Undoing import…', '', false);
            try {
                var res = await postAjax('oxy_html_undo_import', {
                    data: JSON.stringify({ postId: postId, force: false })
                });
                var data = (res.json && res.json.data) ? res.json.data : { success: false, error: strings.undoFailedGeneric || 'Undo failed.' };
                if (res.json && res.json.success) {
                    state.imported = false;
                    state.idempotencyKey = sandbox.generateRunKey();
                    setStatus(strings.undoSuccess || 'Import undone.', 'success', false);
                    setInlineImportStatus('', false);
                    if (resultContainer) {
                        while (resultContainer.firstChild) {
                            resultContainer.removeChild(resultContainer.firstChild);
                        }
                        var postSuffix = ' ' + fmt(strings.postIdSuffix || '(Post #{id})', { id: postId });
                        var note = document.createElement('p');
                        note.textContent = (strings.undoSuccess || 'Import undone.') + postSuffix;
                        resultContainer.appendChild(note);
                        if (Array.isArray(data.notices) && data.notices.length > 0) {
                            var ul = document.createElement('ul');
                            ul.className = 'ohc-report-list';
                            for (var i = 0; i < data.notices.length; i++) {
                                var li = document.createElement('li');
                                li.textContent = String(data.notices[i]);
                                ul.appendChild(li);
                            }
                            resultContainer.appendChild(ul);
                        }
                    }
                    if (getTargetMode() === 'existing' && targetSelect) {
                        searchTargets(targetSearchInput ? targetSearchInput.value : '', postId);
                    }
                } else {
                    setStatus((strings.undoFailed || 'Undo failed:') + ' ' + (data.error || ''), 'error', true);
                }
            } catch (err) {
                setStatus((strings.undoFailed || 'Undo failed:') + ' ' + (err && err.message ? err.message : String(err)), 'error', true);
            } finally {
                setBusy(false);
            }
        }

        function renderResultPanel(data) {
            if (!resultSection || !resultContainer) return;
            reportUi.renderImportResult(resultContainer, data, strings, {
                onUndo: handleUndo,
                onForceReplace: function () {
                    handleImport(true);
                }
            });
            resultSection.hidden = false;
        }

        // File upload via FileReader
        if (fileInput) {
            fileInput.addEventListener('change', function () {
                var file = fileInput.files && fileInput.files[0];
                if (!file) return;
                var reader = new FileReader();
                reader.onload = function () {
                    htmlInput.value = typeof reader.result === 'string' ? reader.result : '';
                    state.compiled = null;
                    state.imported = false;
                    state.idempotencyKey = null;
                    setInlineImportStatus('', false);
                    updateImportButtonState();
                    setStatus(fmt(strings.fileLoaded || 'Loaded file: {name}', { name: file.name }), '', false);
                };
                reader.onerror = function () {
                    setStatus(strings.fileReadError || 'Could not read the selected file.', 'error', true);
                };
                reader.readAsText(file);
            });
        }

        htmlInput.addEventListener('input', function () {
            state.compiled = null;
            state.imported = false;
            state.idempotencyKey = null;
            if (resultSection) resultSection.hidden = true;
            setInlineImportStatus('', false);
            updateImportButtonState();
        });

        analyzeBtn.addEventListener('click', function () {
            handleAnalyze();
        });

        if (clearBtn) {
            clearBtn.addEventListener('click', function () {
                if ((htmlInput.value || '').trim() !== '') {
                    var msg = strings.confirmClear || 'Clear the source HTML and reset the current analysis?';
                    if (typeof global.confirm === 'function' && !global.confirm(msg)) {
                        return;
                    }
                }
                htmlInput.value = '';
                if (fileInput) fileInput.value = '';
                state.compiled = null;
                state.imported = false;
                state.idempotencyKey = null;
                if (analysisSection) analysisSection.hidden = true;
                if (resultSection) resultSection.hidden = true;
                if (previewFrame) previewFrame.srcdoc = '';
                setStatus('', '', false);
                setInlineImportStatus('', false);
                updateImportButtonState();
                htmlInput.focus();
            });
        }

        // Width switcher (Item B: renders iframe at selected width, scaled to fit container)
        widthButtons.forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.previewWidth = parseInt(btn.getAttribute('data-width'), 10) || 1440;
                updatePreviewScale();
                widthButtons.forEach(function (other) {
                    var active = other === btn;
                    other.classList.toggle('is-active', active);
                    other.setAttribute('aria-pressed', active ? 'true' : 'false');
                });
            });
        });

        if (previewStage && typeof global.ResizeObserver === 'function') {
            var ro = new global.ResizeObserver(function () {
                updatePreviewScale();
            });
            ro.observe(previewStage);
        }
        if (typeof global.addEventListener === 'function') {
            global.addEventListener('resize', updatePreviewScale);
            global.addEventListener('beforeunload', function (e) {
                if ((htmlInput.value || '').trim() !== '' && !state.imported) {
                    e.preventDefault();
                    e.returnValue = '';
                }
            });
        }

        // Target mode switcher
        modeRadios.forEach(function (radio) {
            radio.addEventListener('change', function () {
                var existing = getTargetMode() === 'existing';
                if (draftPanel) draftPanel.hidden = existing;
                if (existingPanel) existingPanel.hidden = !existing;
                updateReplaceVisibility();
                onTargetChanged();
                if (existing && targetSelect && targetSelect.options.length === 0) {
                    searchTargets('');
                }
            });
        });

        if (draftTitleInput) {
            draftTitleInput.addEventListener('input', onTargetChanged);
        }

        if (targetSearchInput) {
            targetSearchInput.addEventListener('input', function () {
                clearTimeout(state.searchTimer);
                var q = targetSearchInput.value;
                state.searchTimer = setTimeout(function () {
                    searchTargets(q);
                }, 220);
            });
        }

        if (targetSelect) {
            targetSelect.addEventListener('change', function () {
                updateReplaceVisibility();
                onTargetChanged();
            });
        }

        if (replaceCheck) {
            replaceCheck.addEventListener('change', onTargetChanged);
        }

        importBtn.addEventListener('click', function () {
            handleImport(false);
        });

        updateImportButtonState();
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initApp);
        } else {
            initApp();
        }
    }
})(typeof window !== 'undefined' ? window : globalThis);
