(function (global) {
    'use strict';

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
            reason: null,
            breakpoints: [1119, 1023, 767, 479],
            cssPrefix: 'ohc-',
            hostReset: 'classic'
        };

        var statusEl = document.getElementById('ohc-status');
        var fileInput = document.getElementById('ohc-source-file');
        var htmlInput = document.getElementById('ohc-source-html');
        var prefixInput = document.getElementById('ohc-opt-prefix');
        var scriptsSelect = document.getElementById('ohc-opt-scripts');
        var strictBpCheck = document.getElementById('ohc-opt-strict-bp');
        var keepClassesCheck = document.getElementById('ohc-opt-keep-classes');
        var analyzeBtn = document.getElementById('ohc-analyze-btn');
        var clearBtn = document.getElementById('ohc-clear-btn');

        var analysisSection = document.getElementById('ohc-analysis-section');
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

        var resultSection = document.getElementById('ohc-result-section');
        var resultContainer = document.getElementById('ohc-result-container');

        if (!htmlInput || !analyzeBtn || !importBtn) {
            return;
        }

        var state = {
            compiled: null,
            busy: false,
            compilerSource: config.compilerSource || null,
            hostResetCssCache: {},
            targetsById: {},
            searchTimer: null
        };

        function setStatus(message, kind) {
            if (!statusEl) return;
            statusEl.textContent = message || '';
            statusEl.className = 'ohc-status' + (message ? ' is-visible' : '') + (kind ? ' is-' + kind : '');
        }

        function updateImportButtonState() {
            var supported = Boolean(siteInfo.supported);
            importBtn.disabled = state.busy || !state.compiled || !supported;
        }

        function setBusy(busy) {
            state.busy = busy;
            analyzeBtn.disabled = busy;
            if (clearBtn) clearBtn.disabled = busy;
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

        async function postAjax(action, fields) {
            var body = new URLSearchParams();
            body.set('action', action);
            body.set('nonce', config.nonce || '');
            Object.keys(fields || {}).forEach(function (key) {
                body.set(key, fields[key]);
            });

            var resp = await fetch(config.ajaxUrl || '', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                body: body.toString()
            });

            var json = null;
            try {
                json = await resp.json();
            } catch (e) {
                throw new Error('Server returned a non-JSON response (HTTP ' + resp.status + ').');
            }
            return { ok: resp.ok, status: resp.status, json: json };
        }

        async function ensureCompilerAssets() {
            if (!state.compilerSource) {
                if (!config.compilerUrl) {
                    throw new Error('Compiler bundle URL is not configured.');
                }
                var cResp = await fetch(config.compilerUrl, { credentials: 'same-origin' });
                if (!cResp.ok) {
                    throw new Error('Failed to load compiler bundle (HTTP ' + cResp.status + ').');
                }
                state.compilerSource = await cResp.text();
            }

            var resetKind = siteInfo.hostReset === 'modern' ? 'modern' : 'classic';
            if (typeof state.hostResetCssCache[resetKind] !== 'string') {
                if (config.hostResetCss && typeof config.hostResetCss[resetKind] === 'string') {
                    state.hostResetCssCache[resetKind] = config.hostResetCss[resetKind];
                } else if (config.hostResetUrls && config.hostResetUrls[resetKind]) {
                    var rResp = await fetch(config.hostResetUrls[resetKind], { credentials: 'same-origin' });
                    if (rResp.ok) {
                        var rawCss = await rResp.text();
                        state.hostResetCssCache[resetKind] = resetKind === 'classic' ? (rawCss + '\nbody{margin:0}\n') : rawCss;
                    } else {
                        state.hostResetCssCache[resetKind] = '';
                    }
                } else {
                    state.hostResetCssCache[resetKind] = '';
                }
            }

            return {
                compilerSource: state.compilerSource,
                hostResetCss: state.hostResetCssCache[resetKind]
            };
        }

        async function searchTargets(query) {
            if (!targetSelect) return;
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

                for (var i = 0; i < items.length; i++) {
                    var item = items[i];
                    state.targetsById[item.id] = item;
                    var opt = document.createElement('option');
                    opt.value = String(item.id);
                    opt.textContent = item.title + ' [' + item.type + ', ' + item.status + ', #' + item.id + ']' +
                        (item.hasPreviousImport ? ' — has previous import' : '');
                    targetSelect.appendChild(opt);
                }
                targetSelect.selectedIndex = 0;
                updateReplaceVisibility();
            } catch (err) {
                setStatus((strings.importFailed || 'Error:') + ' ' + (err && err.message ? err.message : String(err)), 'error');
            }
        }

        async function handleAnalyze() {
            var rawHtml = (htmlInput.value || '').trim();
            if (!rawHtml) {
                setStatus(strings.emptyHtml || 'Paste or upload HTML before analyzing.', 'error');
                htmlInput.focus();
                return;
            }

            setBusy(true);
            setStatus(strings.loadingCompiler || 'Loading compiler assets…', '');

            try {
                var assets = await ensureCompilerAssets();
                setStatus(strings.analyzing || 'Compiling HTML in sandboxed preview…', '');

                var prefix = (prefixInput && prefixInput.value.trim()) || siteInfo.cssPrefix || 'ohc-';
                var scriptPolicy = (scriptsSelect && scriptsSelect.value) || 'tailwind';
                var compiled = await sandbox.compileInSandbox({
                    rawHtml: rawHtml,
                    compilerSource: assets.compilerSource,
                    hostResetCss: assets.hostResetCss,
                    prefix: prefix,
                    breakpoints: siteInfo.breakpoints || [1119, 1023, 767, 479],
                    strictBreakpoints: Boolean(strictBpCheck && strictBpCheck.checked),
                    keepAuthoredClasses: Boolean(keepClassesCheck && keepClassesCheck.checked),
                    scriptPolicy: scriptPolicy
                });

                state.compiled = compiled;
                if (draftTitleInput && !draftTitleInput.value.trim() && compiled.sourceTitle) {
                    draftTitleInput.value = compiled.sourceTitle;
                }

                if (previewFrame) {
                    previewFrame.srcdoc = compiled.previewDocument;
                }
                reportUi.renderAnalysisReport(reportContainer, compiled.report, strings);
                if (analysisSection) {
                    analysisSection.hidden = false;
                }
                setStatus(strings.analyzeDone || 'Analysis complete.', 'success');
            } catch (err) {
                state.compiled = null;
                setStatus((strings.analyzeFailed || 'Analysis failed:') + ' ' + (err && err.message ? err.message : String(err)), 'error');
            } finally {
                setBusy(false);
            }
        }

        async function handleImport(forceReplace) {
            if (!state.compiled) {
                setStatus(strings.emptyHtml || 'Analyze HTML first.', 'error');
                return;
            }
            if (!siteInfo.supported) {
                setStatus(siteInfo.reason || strings.runtimeUnsupported || 'Importer unavailable.', 'error');
                return;
            }

            var mode = getTargetMode();
            var target = { mode: mode };
            if (mode === 'existing') {
                var selectedId = targetSelect ? (parseInt(targetSelect.value, 10) || 0) : 0;
                if (selectedId < 1) {
                    setStatus(strings.selectTargetRequired || 'Select an existing page or template before importing.', 'error');
                    if (targetSelect) targetSelect.focus();
                    return;
                }
                target.postId = selectedId;
            } else {
                target.title = (draftTitleInput && draftTitleInput.value.trim()) || state.compiled.sourceTitle || 'Imported Page';
                target.postType = 'page';
            }

            var requestPayload = {
                payload: {
                    html: state.compiled.html,
                    css: state.compiled.css,
                    leftoverCss: state.compiled.leftoverCss,
                    report: state.compiled.report
                },
                target: target,
                options: {
                    replace: Boolean(mode === 'existing' && replaceCheck && replaceCheck.checked),
                    force_replace: Boolean(forceReplace)
                }
            };

            setBusy(true);
            setStatus(strings.importing || 'Importing into Oxygen…', '');

            try {
                var res = await postAjax('oxy_html_import_compiled', {
                    data: JSON.stringify(requestPayload)
                });
                var data = (res.json && res.json.data) ? res.json.data : {
                    success: false,
                    error: 'Unexpected server response.'
                };
                if (res.json && res.json.success) {
                    data.success = true;
                } else {
                    data.success = false;
                }

                renderResultPanel(data);
                if (data.success) {
                    setStatus(strings.importSuccess || 'Import completed.', 'success');
                } else {
                    setStatus((strings.importFailed || 'Import failed:') + ' ' + (data.error || ''), 'error');
                }
            } catch (err) {
                var errData = {
                    success: false,
                    error: err && err.message ? err.message : String(err)
                };
                renderResultPanel(errData);
                setStatus((strings.importFailed || 'Import failed:') + ' ' + errData.error, 'error');
            } finally {
                setBusy(false);
            }
        }

        async function handleUndo(postId) {
            setBusy(true);
            setStatus(strings.undoing || 'Undoing import…', '');
            try {
                var res = await postAjax('oxy_html_undo_import', {
                    data: JSON.stringify({ postId: postId, force: false })
                });
                var data = (res.json && res.json.data) ? res.json.data : { success: false, error: 'Undo failed.' };
                if (res.json && res.json.success) {
                    setStatus(strings.undoSuccess || 'Import undone.', 'success');
                    if (resultContainer) {
                        while (resultContainer.firstChild) {
                            resultContainer.removeChild(resultContainer.firstChild);
                        }
                        var note = document.createElement('p');
                        note.textContent = (strings.undoSuccess || 'Import undone.') + ' (Post #' + postId + ')';
                        resultContainer.appendChild(note);
                    }
                } else {
                    setStatus((strings.undoFailed || 'Undo failed:') + ' ' + (data.error || ''), 'error');
                }
            } catch (err) {
                setStatus((strings.undoFailed || 'Undo failed:') + ' ' + (err && err.message ? err.message : String(err)), 'error');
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
                    updateImportButtonState();
                    setStatus('Loaded file: ' + file.name, '');
                };
                reader.onerror = function () {
                    setStatus('Could not read the selected file.', 'error');
                };
                reader.readAsText(file);
            });
        }

        htmlInput.addEventListener('input', function () {
            state.compiled = null;
            updateImportButtonState();
        });

        analyzeBtn.addEventListener('click', function () {
            handleAnalyze();
        });

        if (clearBtn) {
            clearBtn.addEventListener('click', function () {
                htmlInput.value = '';
                if (fileInput) fileInput.value = '';
                state.compiled = null;
                if (analysisSection) analysisSection.hidden = true;
                if (resultSection) resultSection.hidden = true;
                if (previewFrame) previewFrame.srcdoc = '';
                setStatus('', '');
                updateImportButtonState();
                htmlInput.focus();
            });
        }

        // Width switcher
        widthButtons.forEach(function (btn) {
            btn.addEventListener('click', function () {
                var w = parseInt(btn.getAttribute('data-width'), 10) || 1440;
                if (previewFrame) {
                    previewFrame.style.width = w + 'px';
                }
                widthButtons.forEach(function (other) {
                    var active = other === btn;
                    other.classList.toggle('is-active', active);
                    other.setAttribute('aria-pressed', active ? 'true' : 'false');
                });
            });
        });

        // Target mode switcher
        modeRadios.forEach(function (radio) {
            radio.addEventListener('change', function () {
                var existing = getTargetMode() === 'existing';
                if (draftPanel) draftPanel.hidden = existing;
                if (existingPanel) existingPanel.hidden = !existing;
                updateReplaceVisibility();
                if (existing && targetSelect && targetSelect.options.length === 0) {
                    searchTargets('');
                }
            });
        });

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
            targetSelect.addEventListener('change', updateReplaceVisibility);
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
