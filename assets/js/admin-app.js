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

    /**
     * Check runtime primitives required by the two-stage iframe compiler sandbox.
     */
    function hasRequiredSandboxFeatures(win) {
        if (!win || !win.document) {
            return true;
        }
        if (typeof win.DOMParser !== 'function' || typeof win.MessageChannel !== 'function' || typeof win.Promise !== 'function') {
            return false;
        }
        if (typeof win.CSSStyleSheet !== 'function' || !win.CSSStyleSheet.prototype || typeof win.CSSStyleSheet.prototype.replaceSync !== 'function') {
            return false;
        }
        try {
            var iframe = win.document.createElement('iframe');
            if (!iframe || !('srcdoc' in iframe)) {
                return false;
            }
        } catch (e) {
            return false;
        }
        return true;
    }

    /**
     * M2(a) + C7 LOW-4: Detect supported Chromium-based browsers via sandbox feature checks,
     * explicit iOS/WebKit and Gecko exclusions, Client Hints, and Chromium engine checks.
     * All iOS/iPadOS browsers run WebKit regardless of UA brand (CriOS, EdgiOS, FxiOS, OPiOS)
     * and are therefore unsupported during the Chromium-only beta.
     */
    function isSupportedChromiumBrowser(nav, win) {
        nav = nav || (typeof navigator !== 'undefined' ? navigator : null);
        win = win || (typeof window !== 'undefined' ? window : null);
        if (!hasRequiredSandboxFeatures(win)) {
            return false;
        }
        if (!nav) {
            return true;
        }
        var ua = String(nav.userAgent || '');
        var platform = String(nav.platform || '');
        var chPlatform = (nav.userAgentData && typeof nav.userAgentData.platform === 'string')
            ? nav.userAgentData.platform
            : '';

        // All iOS / iPadOS browsers use WebKit regardless of brand token
        if (
            /\b(?:iPhone|iPad|iPod)\b/i.test(ua) ||
            /\b(?:CriOS|EdgiOS|FxiOS|OPiOS)\/\d+/i.test(ua) ||
            /^(?:iPhone|iPad|iPod)$/i.test(platform) ||
            /^(?:iOS|iPhone|iPad|iPadOS)$/i.test(chPlatform)
        ) {
            return false;
        }
        // iPadOS desktop-mode UA reports Macintosh + multi-touch without Chromium globals
        if (
            /\bMacintosh\b/i.test(ua) &&
            Number(nav.maxTouchPoints || 0) > 1 &&
            !(win && typeof win.chrome !== 'undefined')
        ) {
            return false;
        }

        // Explicit Firefox exclusion (Gecko / Firefox)
        if (/\bFirefox\/\d+/i.test(ua) || (win && typeof win.InstallTrigger !== 'undefined')) {
            return false;
        }

        // Feature-based Client Hints brands check (Chromium-based browsers expose navigator.userAgentData)
        if (nav.userAgentData && Array.isArray(nav.userAgentData.brands) && nav.userAgentData.brands.length > 0) {
            for (var i = 0; i < nav.userAgentData.brands.length; i++) {
                var brand = String((nav.userAgentData.brands[i] && nav.userAgentData.brands[i].brand) || '');
                if (/(?:Chromium|Google Chrome|HeadlessChrome|Microsoft Edge|Opera|Brave|Vivaldi)/i.test(brand)) {
                    return true;
                }
            }
            return false;
        }

        // UA + Chromium engine feature check (excludes Safari/WebKit and spoofed UAs without window.chrome)
        var hasChromiumUa = /(?:^|[\s(])(?:HeadlessChrome|Chrome|Chromium|Edg|EdgA|OPR|Brave|Vivaldi)\/\d+/i.test(ua);
        if (!hasChromiumUa) {
            return false;
        }
        if (/(?:^|[\s(])HeadlessChrome\/\d+/i.test(ua)) {
            return true;
        }
        return Boolean(win && typeof win.chrome !== 'undefined');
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

        var browserNoticeEl = document.getElementById('ohc-browser-notice');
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
        var failedResourcesGate = document.getElementById('ohc-failed-resources-gate');
        var failedResourcesSummary = document.getElementById('ohc-failed-resources-summary');
        var failedResourcesList = document.getElementById('ohc-failed-resources-list');
        var continueFailedCheck = document.getElementById('ohc-continue-failed-resources');
        var importBtn = document.getElementById('ohc-import-btn');
        var importInlineStatus = document.getElementById('ohc-import-inline-status');

        var resultSection = document.getElementById('ohc-result-section');
        var resultContainer = document.getElementById('ohc-result-container');

        var findUnusedBtn = document.getElementById('ohc-find-unused-btn');
        var maintenanceStatus = document.getElementById('ohc-maintenance-status');
        var unusedResults = document.getElementById('ohc-unused-results');
        var unusedSummary = document.getElementById('ohc-unused-summary');
        var unusedTableWrap = document.getElementById('ohc-unused-table-wrap');
        var unusedSelectAll = document.getElementById('ohc-unused-select-all');
        var unusedTbody = document.getElementById('ohc-unused-tbody');
        var removeUnusedBtn = document.getElementById('ohc-remove-unused-btn');
        var unusedConfirm = document.getElementById('ohc-unused-confirm');
        var unusedConfirmText = document.getElementById('ohc-unused-confirm-text');
        var unusedConfirmYes = document.getElementById('ohc-unused-confirm-yes');
        var unusedConfirmCancel = document.getElementById('ohc-unused-confirm-cancel');
        var maintenanceResult = document.getElementById('ohc-maintenance-result');

        if (!htmlInput || !analyzeBtn || !importBtn) {
            return;
        }

        var browserSupported = isSupportedChromiumBrowser(global.navigator, global);

        var state = {
            compiled: null,
            imported: false,
            idempotencyKey: null,
            busy: false,
            browserSupported: browserSupported,
            hasFailedResources: false,
            allowFailedResources: false,
            previewWidth: 1440,
            compilerSource: config.compilerSource || null,
            hostResetCssCache: {},
            targetsById: {},
            searchTimer: null,
            unusedItems: [],
            selectedUnusedIds: {},
            maintenanceBusy: false
        };

        if (!state.browserSupported) {
            var browserMsg = strings.unsupportedBrowser || 'Unsupported browser: HTML Importer for Oxygen beta requires a Chromium-based browser (Chrome, Edge, Brave, Opera, or Chromium) for deterministic CSS compilation. Switch to a Chromium-based browser to analyze and import pages.';
            if (browserNoticeEl) {
                while (browserNoticeEl.firstChild) {
                    browserNoticeEl.removeChild(browserNoticeEl.firstChild);
                }
                var bp = document.createElement('p');
                bp.textContent = browserMsg;
                browserNoticeEl.appendChild(bp);
                browserNoticeEl.hidden = false;
            }
            analyzeBtn.disabled = true;
            importBtn.disabled = true;
        }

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

        function resetFailedResourcesGate() {
            state.hasFailedResources = false;
            state.allowFailedResources = false;
            if (continueFailedCheck) {
                continueFailedCheck.checked = false;
            }
            if (failedResourcesList) {
                while (failedResourcesList.firstChild) {
                    failedResourcesList.removeChild(failedResourcesList.firstChild);
                }
            }
            if (failedResourcesGate) {
                failedResourcesGate.hidden = true;
            }
        }

        function renderFailedResourcesGate(failedList) {
            var list = Array.isArray(failedList) ? failedList : [];
            state.hasFailedResources = list.length > 0;
            state.allowFailedResources = false;
            if (continueFailedCheck) {
                continueFailedCheck.checked = false;
            }
            if (!failedResourcesGate) return;
            if (list.length === 0) {
                failedResourcesGate.hidden = true;
                return;
            }
            if (failedResourcesSummary) {
                failedResourcesSummary.textContent = fmt(
                    strings.failedResourcesGateTitle || '{count} external resource(s) failed to load during analysis:',
                    { count: list.length }
                );
            }
            if (failedResourcesList) {
                while (failedResourcesList.firstChild) {
                    failedResourcesList.removeChild(failedResourcesList.firstChild);
                }
                for (var i = 0; i < list.length; i++) {
                    var fr = list[i] || {};
                    var li = document.createElement('li');
                    var prefixText = fr.kind ? '[' + String(fr.kind) + '] ' : '';
                    var urlText = fr.url ? String(fr.url) : '(unknown URL)';
                    var reasonText = fr.reason ? ' — ' + String(fr.reason) : '';
                    li.textContent = prefixText + urlText + reasonText;
                    failedResourcesList.appendChild(li);
                }
            }
            failedResourcesGate.hidden = false;
        }

        function updateImportButtonState() {
            var supported = Boolean(siteInfo.supported);
            var canImport = siteInfo.canImport !== false;
            var blockedByFailedRes = state.hasFailedResources && !state.allowFailedResources;
            importBtn.disabled = state.busy || !state.browserSupported || !state.compiled || state.imported || !supported || !canImport || blockedByFailedRes;
        }

        function setBusy(busy) {
            state.busy = busy;
            analyzeBtn.disabled = busy || !state.browserSupported;
            if (clearBtn) clearBtn.disabled = busy;
            var undoBtn = document.getElementById('ohc-undo-btn');
            if (undoBtn) undoBtn.disabled = busy;
            var forceBtn = document.getElementById('ohc-force-replace-btn');
            if (forceBtn) forceBtn.disabled = busy;
            updateImportButtonState();
            updateMaintenanceButtons();
        }

        function canManageUnused() {
            if (siteInfo.canManageUnused !== undefined) {
                return Boolean(siteInfo.canManageUnused);
            }
            return Boolean(siteInfo.supported) && siteInfo.canImport !== false;
        }

        function getSelectedUnusedIds() {
            var ids = [];
            for (var i = 0; i < state.unusedItems.length; i++) {
                var item = state.unusedItems[i];
                if (item && item.id && state.selectedUnusedIds[item.id]) {
                    ids.push(String(item.id));
                }
            }
            return ids;
        }

        function setMaintenanceStatus(message, isError) {
            if (!maintenanceStatus) return;
            maintenanceStatus.textContent = message || '';
            maintenanceStatus.className = 'ohc-inline-status' + (message ? ' is-visible' : '') + (isError ? ' is-error' : '');
        }

        function updateMaintenanceButtons() {
            var disabledAll = state.busy || state.maintenanceBusy || !canManageUnused();
            if (findUnusedBtn) {
                findUnusedBtn.disabled = disabledAll;
            }
            var selectedCount = getSelectedUnusedIds().length;
            if (removeUnusedBtn) {
                removeUnusedBtn.disabled = disabledAll || selectedCount === 0;
            }
            if (unusedConfirmYes) {
                unusedConfirmYes.disabled = disabledAll || selectedCount === 0;
            }
            if (unusedConfirmCancel) {
                unusedConfirmCancel.disabled = state.busy || state.maintenanceBusy;
            }
            var restoreBtn = document.getElementById('ohc-restore-unused-btn');
            if (restoreBtn) {
                restoreBtn.disabled = disabledAll;
            }
            if (unusedSelectAll) {
                var total = state.unusedItems.length;
                unusedSelectAll.checked = total > 0 && selectedCount === total;
                unusedSelectAll.indeterminate = selectedCount > 0 && selectedCount < total;
                unusedSelectAll.disabled = disabledAll || total === 0;
            }
        }

        function setMaintenanceBusy(busy) {
            state.maintenanceBusy = busy;
            updateMaintenanceButtons();
        }

        function formatCreatedForPage(item) {
            var pid = item && item.createdByPostId ? Number(item.createdByPostId) : 0;
            if (!pid || pid < 1) {
                return strings.unusedCreatedForUnknown || 'Unknown';
            }
            if (item.createdByPostExists && item.createdByPostTitle) {
                return fmt(
                    strings.unusedCreatedForPageTitle || '{title} (#{id})',
                    { title: String(item.createdByPostTitle), id: pid }
                );
            }
            if (item.createdByPostExists) {
                return fmt(
                    strings.unusedCreatedForPageIdOnly || 'Post #{id}',
                    { id: pid }
                );
            }
            return fmt(
                strings.unusedCreatedForPageDeleted || 'Post #{id} (deleted)',
                { id: pid }
            );
        }

        function hideUnusedConfirm() {
            if (unusedConfirm) {
                unusedConfirm.hidden = true;
            }
        }

        function renderUnusedTable() {
            if (!unusedResults || !unusedSummary || !unusedTableWrap || !unusedTbody) {
                return;
            }
            hideUnusedConfirm();
            while (unusedTbody.firstChild) {
                unusedTbody.removeChild(unusedTbody.firstChild);
            }

            var items = state.unusedItems;
            unusedResults.hidden = false;

            if (items.length === 0) {
                unusedSummary.textContent = strings.unusedNoneFound || 'No unused imported classes or variables were found.';
                unusedTableWrap.hidden = true;
                updateMaintenanceButtons();
                return;
            }

            var editedCount = 0;
            for (var i = 0; i < items.length; i++) {
                if (items[i] && items[i].edited) {
                    editedCount++;
                }
            }

            var countText = items.length === 1
                ? (strings.unusedCountSingular || '1 unused imported item found.')
                : fmt(strings.unusedCountPlural || '{count} unused imported items found.', { count: items.length });
            if (editedCount > 0) {
                var editedNote = editedCount === 1
                    ? (strings.unusedEditedNoteSingular || '(1 edited since import, unselected by default)')
                    : fmt(strings.unusedEditedNotePlural || '({count} edited since import, unselected by default)', { count: editedCount });
                countText += ' ' + editedNote;
            }
            unusedSummary.textContent = countText;

            for (var r = 0; r < items.length; r++) {
                (function (item) {
                    var tr = document.createElement('tr');
                    if (item.edited) {
                        tr.className = 'ohc-unused-row-edited';
                    }

                    var tdCheck = document.createElement('td');
                    tdCheck.className = 'ohc-col-check';
                    var cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.className = 'ohc-unused-item-cb';
                    cb.value = String(item.id || '');
                    cb.checked = Boolean(state.selectedUnusedIds[item.id]);
                    cb.setAttribute(
                        'aria-label',
                        fmt(strings.unusedSelectCheckboxLabel || 'Select {name}', { name: String(item.name || item.id || '') })
                    );
                    cb.addEventListener('change', function () {
                        if (cb.checked) {
                            state.selectedUnusedIds[item.id] = true;
                        } else {
                            delete state.selectedUnusedIds[item.id];
                        }
                        hideUnusedConfirm();
                        updateMaintenanceButtons();
                    });
                    tdCheck.appendChild(cb);
                    tr.appendChild(tdCheck);

                    var tdName = document.createElement('td');
                    var code = document.createElement('code');
                    code.textContent = String(item.name || item.id || '');
                    tdName.appendChild(code);
                    if (item.kind === 'variable') {
                        var badge = document.createElement('span');
                        badge.className = 'ohc-unused-kind-badge';
                        badge.textContent = ' ' + (strings.unusedVariableBadge || '(variable)');
                        tdName.appendChild(badge);
                    }
                    tr.appendChild(tdName);

                    var tdPage = document.createElement('td');
                    tdPage.textContent = formatCreatedForPage(item);
                    tr.appendChild(tdPage);

                    var tdEdited = document.createElement('td');
                    tdEdited.textContent = item.edited
                        ? (strings.unusedEditedYes || 'Yes')
                        : (strings.unusedEditedNo || 'No');
                    tr.appendChild(tdEdited);

                    unusedTbody.appendChild(tr);
                })(items[r]);
            }

            unusedTableWrap.hidden = false;
            updateMaintenanceButtons();
        }

        function renderMaintenanceResult(message, isError, notices, showUndo) {
            if (!maintenanceResult) return;
            while (maintenanceResult.firstChild) {
                maintenanceResult.removeChild(maintenanceResult.firstChild);
            }
            var box = document.createElement('div');
            box.className = 'ohc-result-box' + (isError ? ' is-error' : '');

            var p = document.createElement('p');
            p.textContent = String(message || '');
            box.appendChild(p);

            if (Array.isArray(notices) && notices.length > 0) {
                var ul = document.createElement('ul');
                ul.className = 'ohc-report-list';
                for (var i = 0; i < notices.length; i++) {
                    var li = document.createElement('li');
                    li.textContent = String(notices[i]);
                    ul.appendChild(li);
                }
                box.appendChild(ul);
            }

            if (showUndo) {
                var actions = document.createElement('div');
                actions.className = 'ohc-result-actions';
                var undoBtn = document.createElement('button');
                undoBtn.type = 'button';
                undoBtn.id = 'ohc-restore-unused-btn';
                undoBtn.className = 'button button-secondary';
                undoBtn.textContent = strings.unusedUndoRemoval || 'Undo removal';
                undoBtn.addEventListener('click', function () {
                    handleRestoreUnused();
                });
                actions.appendChild(undoBtn);
                box.appendChild(actions);
            }

            maintenanceResult.appendChild(box);
            maintenanceResult.hidden = false;
            updateMaintenanceButtons();
        }

        async function handleFindUnused() {
            if (!canManageUnused()) return;
            setMaintenanceBusy(true);
            hideUnusedConfirm();
            setMaintenanceStatus(strings.maintenanceScanning || 'Scanning for unused imported classes…', false);
            try {
                var res = await postAjax('oxy_html_unused_selectors_preview', {});
                var data = (res.json && res.json.data) ? res.json.data : {};
                if (res.json && res.json.success) {
                    var items = Array.isArray(data.items) ? data.items : [];
                    state.unusedItems = items;
                    state.selectedUnusedIds = {};
                    for (var i = 0; i < items.length; i++) {
                        if (items[i] && items[i].id && items[i].selectedByDefault && !items[i].edited) {
                            state.selectedUnusedIds[items[i].id] = true;
                        }
                    }
                    setMaintenanceStatus('', false);
                    renderUnusedTable();
                } else {
                    var errMsg = (strings.maintenanceScanFailed || 'Could not scan for unused classes:') + ' ' + (data.error || strings.unknownError || 'Unknown error');
                    setMaintenanceStatus(errMsg, true);
                }
            } catch (err) {
                setMaintenanceStatus(
                    (strings.maintenanceScanFailed || 'Could not scan for unused classes:') + ' ' + (err && err.message ? err.message : String(err)),
                    true
                );
            } finally {
                setMaintenanceBusy(false);
            }
        }

        function handlePromptRemoveUnused() {
            var selectedIds = getSelectedUnusedIds();
            if (selectedIds.length === 0 || !unusedConfirm || !unusedConfirmText) {
                return;
            }
            var selectedSet = {};
            for (var i = 0; i < selectedIds.length; i++) {
                selectedSet[selectedIds[i]] = true;
            }
            var editedSelected = 0;
            for (var j = 0; j < state.unusedItems.length; j++) {
                var it = state.unusedItems[j];
                if (it && selectedSet[it.id] && it.edited) {
                    editedSelected++;
                }
            }

            var promptText = selectedIds.length === 1
                ? (strings.unusedConfirmPromptSingular || 'Remove 1 selected unused item from Oxygen? You can undo the last removal immediately afterward.')
                : fmt(
                    strings.unusedConfirmPromptPlural || 'Remove {count} selected unused items from Oxygen? You can undo the last removal immediately afterward.',
                    { count: selectedIds.length }
                );
            if (editedSelected > 0) {
                promptText += ' ' + (editedSelected === 1
                    ? (strings.unusedConfirmIncludesEditedSingular || 'Includes 1 item edited since import.')
                    : fmt(strings.unusedConfirmIncludesEditedPlural || 'Includes {count} items edited since import.', { count: editedSelected })
                );
            }
            unusedConfirmText.textContent = promptText;
            unusedConfirm.hidden = false;
            updateMaintenanceButtons();
        }

        async function handleConfirmRemoveUnused() {
            var selectedIds = getSelectedUnusedIds();
            if (selectedIds.length === 0) return;

            setMaintenanceBusy(true);
            hideUnusedConfirm();
            setMaintenanceStatus(strings.unusedRemoving || 'Removing selected unused classes…', false);
            try {
                var res = await postAjax('oxy_html_unused_selectors_remove', {
                    data: JSON.stringify({ ids: selectedIds })
                });
                var data = (res.json && res.json.data) ? res.json.data : {};
                if (res.json && res.json.success) {
                    var removedList = Array.isArray(data.removed) ? data.removed : [];
                    var removedCount = Number(data.removedCount) || removedList.length;
                    var removedIdMap = {};
                    for (var i = 0; i < removedList.length; i++) {
                        if (removedList[i] && removedList[i].id) {
                            removedIdMap[removedList[i].id] = true;
                            delete state.selectedUnusedIds[removedList[i].id];
                        }
                    }
                    state.unusedItems = state.unusedItems.filter(function (item) {
                        return !(item && item.id && removedIdMap[item.id]);
                    });
                    renderUnusedTable();
                    setMaintenanceStatus('', false);

                    var msg;
                    if (removedCount === 0) {
                        msg = strings.unusedNoneRemoved || 'No items were removed because the selected items are now in use or already gone.';
                    } else if (removedCount === 1) {
                        msg = strings.unusedRemovedSingular || 'Removed 1 unused imported item from Oxygen.';
                    } else {
                        msg = fmt(strings.unusedRemovedPlural || 'Removed {count} unused imported items from Oxygen.', { count: removedCount });
                    }
                    renderMaintenanceResult(
                        msg,
                        false,
                        Array.isArray(data.notices) ? data.notices : [],
                        Boolean(data.canRestore && removedCount > 0)
                    );
                } else {
                    var failMsg = (strings.unusedRemoveFailed || 'Removal failed:') + ' ' + (data.error || strings.unknownError || 'Unknown error');
                    setMaintenanceStatus(failMsg, true);
                    renderMaintenanceResult(failMsg, true, [], false);
                }
            } catch (err) {
                var errMsg = (strings.unusedRemoveFailed || 'Removal failed:') + ' ' + (err && err.message ? err.message : String(err));
                setMaintenanceStatus(errMsg, true);
                renderMaintenanceResult(errMsg, true, [], false);
            } finally {
                setMaintenanceBusy(false);
            }
        }

        async function handleRestoreUnused() {
            setMaintenanceBusy(true);
            setMaintenanceStatus(strings.unusedRestoring || 'Restoring removed classes…', false);
            try {
                var res = await postAjax('oxy_html_unused_selectors_restore', {});
                var data = (res.json && res.json.data) ? res.json.data : {};
                if (res.json && res.json.success) {
                    var restoredCount = Number(data.restoredCount) || 0;
                    var msg = restoredCount === 1
                        ? (strings.unusedRestoredSingular || 'Restored 1 item from the last cleanup.')
                        : fmt(strings.unusedRestoredPlural || 'Restored {count} items from the last cleanup.', { count: restoredCount });
                    setMaintenanceStatus('', false);
                    renderMaintenanceResult(msg, false, Array.isArray(data.notices) ? data.notices : [], false);
                } else {
                    var failMsg = (strings.unusedRestoreFailed || 'Restore failed:') + ' ' + (data.error || strings.unknownError || 'Unknown error');
                    setMaintenanceStatus(failMsg, true);
                    renderMaintenanceResult(failMsg, true, [], false);
                }
            } catch (err) {
                var errMsg = (strings.unusedRestoreFailed || 'Restore failed:') + ' ' + (err && err.message ? err.message : String(err));
                setMaintenanceStatus(errMsg, true);
                renderMaintenanceResult(errMsg, true, [], false);
            } finally {
                setMaintenanceBusy(false);
            }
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
            if (!state.browserSupported) {
                setStatus(strings.unsupportedBrowser || 'A Chromium-based browser is required.', 'error', true);
                return;
            }
            var rawHtml = (htmlInput.value || '').trim();
            if (!rawHtml) {
                setStatus(strings.emptyHtml || 'Paste or upload HTML before analyzing.', 'error', false);
                htmlInput.focus();
                return;
            }

            setBusy(true);
            resetFailedResourcesGate();
            setInlineImportStatus('', false);
            if (resultSection) resultSection.hidden = true;
            setStatus(strings.loadingCompiler || 'Loading compiler assets…', '', false);

            try {
                var assets = await ensureCompilerAssets();
                setStatus(strings.analyzing || 'Compiling HTML in sandboxed preview…', '', false);

                var prefix = (prefixInput && prefixInput.value.trim()) || siteInfo.cssPrefix || 'ohc-';
                // Scope cut: admin UI supports only "tailwind" and "none".
                var scriptPolicy = (scriptsSelect && scriptsSelect.value === 'none') ? 'none' : 'tailwind';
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
                    sandbox.setSandboxedIframeSrcdoc(previewFrame, compiled.previewDocument, '');
                }
                reportUi.renderAnalysisReport(reportContainer, compiled.report, strings, compiled.facts, siteInfo.breakpoints);
                var failedRes = (compiled.report && Array.isArray(compiled.report.failedResources))
                    ? compiled.report.failedResources
                    : [];
                renderFailedResourcesGate(failedRes);
                if (analysisSection) {
                    analysisSection.hidden = false;
                }
                updatePreviewScale();
                if (failedRes.length > 0) {
                    setStatus(
                        fmt(
                            strings.analyzeFailedResources || 'Analysis completed with {count} failed external resource(s). Output may be unstyled; review the failed URLs and check "Continue anyway" to import.',
                            { count: failedRes.length }
                        ),
                        'error',
                        true
                    );
                } else {
                    setStatus(strings.analyzeDone || 'Analysis complete.', 'success', false);
                }
            } catch (err) {
                state.compiled = null;
                state.imported = false;
                state.idempotencyKey = null;
                resetFailedResourcesGate();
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
            if (state.hasFailedResources && !state.allowFailedResources) {
                var failGateMsg = strings.failedResourcesContinueRequired || 'Confirm "Continue anyway" to import despite failed external resources.';
                setStatus(failGateMsg, 'error', true);
                setInlineImportStatus(failGateMsg, true);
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
                    resetFailedResourcesGate();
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
            resetFailedResourcesGate();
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
                resetFailedResourcesGate();
                if (analysisSection) analysisSection.hidden = true;
                if (resultSection) resultSection.hidden = true;
                if (previewFrame) sandbox.setSandboxedIframeSrcdoc(previewFrame, '', '');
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

        if (continueFailedCheck) {
            continueFailedCheck.addEventListener('change', function () {
                state.allowFailedResources = Boolean(continueFailedCheck.checked);
                setInlineImportStatus('', false);
                updateImportButtonState();
            });
        }

        importBtn.addEventListener('click', function () {
            handleImport(false);
        });

        if (findUnusedBtn) {
            findUnusedBtn.addEventListener('click', function () {
                handleFindUnused();
            });
        }

        if (unusedSelectAll) {
            unusedSelectAll.addEventListener('change', function () {
                var checkAll = Boolean(unusedSelectAll.checked);
                state.selectedUnusedIds = {};
                if (checkAll) {
                    for (var i = 0; i < state.unusedItems.length; i++) {
                        if (state.unusedItems[i] && state.unusedItems[i].id) {
                            state.selectedUnusedIds[state.unusedItems[i].id] = true;
                        }
                    }
                }
                if (unusedTbody) {
                    var boxes = unusedTbody.querySelectorAll('.ohc-unused-item-cb');
                    for (var j = 0; j < boxes.length; j++) {
                        boxes[j].checked = checkAll;
                    }
                }
                hideUnusedConfirm();
                updateMaintenanceButtons();
            });
        }

        if (removeUnusedBtn) {
            removeUnusedBtn.addEventListener('click', function () {
                handlePromptRemoveUnused();
            });
        }

        if (unusedConfirmYes) {
            unusedConfirmYes.addEventListener('click', function () {
                handleConfirmRemoveUnused();
            });
        }

        if (unusedConfirmCancel) {
            unusedConfirmCancel.addEventListener('click', function () {
                hideUnusedConfirm();
            });
        }

        updateImportButtonState();
        updateMaintenanceButtons();
    }

    var appApi = {
        isSupportedChromiumBrowser: isSupportedChromiumBrowser,
        initApp: initApp
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = appApi;
    }
    global.OHCAdminApp = appApi;

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initApp);
        } else {
            initApp();
        }
    }
})(typeof window !== 'undefined' ? window : globalThis);
