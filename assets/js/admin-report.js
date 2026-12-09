(function (global) {
    'use strict';

    function formatBytes(bytes) {
        var n = Number(bytes) || 0;
        if (n < 1024) {
            return n + ' B';
        }
        return (n / 1024).toFixed(1) + ' KB';
    }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) {
            node.className = className;
        }
        if (text !== undefined && text !== null) {
            node.textContent = String(text);
        }
        return node;
    }

    function appendListSection(container, headingText, items, emptyText) {
        container.appendChild(el('h3', '', headingText));
        if (!Array.isArray(items) || items.length === 0) {
            container.appendChild(el('p', 'ohc-report-note', emptyText || 'None'));
            return;
        }
        var ul = el('ul', 'ohc-report-list');
        for (var i = 0; i < items.length; i++) {
            ul.appendChild(el('li', '', String(items[i])));
        }
        container.appendChild(ul);
    }

    function buildLeftoverReasons(report) {
        var reasons = [];
        var verbatim = (report.breakpoints && Array.isArray(report.breakpoints.verbatim)) ? report.breakpoints.verbatim : [];
        if (verbatim.length > 0) {
            reasons.push(
                verbatim.length + (verbatim.length === 1
                    ? ' media query does not match an Oxygen breakpoint'
                    : ' media queries do not match an Oxygen breakpoint') +
                ': ' + verbatim.map(function (v) { return String(v.media || ''); }).filter(Boolean).join(', ')
            );
        }
        var fonts = (report.externalAssets && Array.isArray(report.externalAssets.fonts)) ? report.externalAssets.fonts : [];
        if (fonts.length > 0) {
            reasons.push(fonts.length + (fonts.length === 1 ? ' web font import/rule' : ' web font imports/rules'));
        }
        return reasons;
    }

    function renderAnalysisReport(container, report, strings) {
        if (!container) return;
        strings = strings || {};
        report = report && typeof report === 'object' ? report : {};

        while (container.firstChild) {
            container.removeChild(container.firstChild);
        }

        var input = report.input && typeof report.input === 'object' ? report.input : {};
        var output = report.output && typeof report.output === 'object' ? report.output : {};
        var breakpoints = report.breakpoints && typeof report.breakpoints === 'object' ? report.breakpoints : {};
        var scripts = report.scripts && typeof report.scripts === 'object' ? report.scripts : {};
        var externalAssets = report.externalAssets && typeof report.externalAssets === 'object' ? report.externalAssets : {};

        container.appendChild(el('h3', '', strings.summaryHeading || 'Compilation summary'));

        var metrics = el('ul', 'ohc-metrics-list');
        var pairs = [
            [strings.elementsLabel || 'Elements', String(Number(input.elements) || 0)],
            [strings.classesLabel || 'Classes created', String(Number(output.classes) || 0)],
            [strings.cssSizeLabel || 'Dialect CSS size', formatBytes(output.cssBytes)],
            [strings.leftoverSizeLabel || 'Custom CSS (leftover)', formatBytes(output.leftoverBytes)]
        ];
        for (var i = 0; i < pairs.length; i++) {
            var li = el('li', 'ohc-metric-item');
            li.appendChild(el('span', 'ohc-metric-label', pairs[i][0]));
            li.appendChild(el('span', 'ohc-metric-value', pairs[i][1]));
            metrics.appendChild(li);
        }
        container.appendChild(metrics);

        // Approximated breakpoints (snapped by 1px)
        var snapped = Array.isArray(breakpoints.snapped) ? breakpoints.snapped : [];
        var snappedLines = snapped.map(function (item) {
            var media = item && item.media ? String(item.media) : '';
            var bands = item && Array.isArray(item.bands) ? item.bands.join(', ') : '';
            return bands ? media + ' -> ' + bands : media;
        }).filter(Boolean);
        appendListSection(
            container,
            strings.approximationsHeading || 'Approximated breakpoints (snapped by 1px)',
            snappedLines,
            strings.noIssues || 'None'
        );

        // Leftover CSS & why
        container.appendChild(el('h3', '', strings.leftoverHeading || 'Kept as custom CSS (CSS Code element)'));
        var leftoverBytes = Number(output.leftoverBytes) || 0;
        if (leftoverBytes === 0) {
            container.appendChild(el('p', 'ohc-report-note', strings.noIssues || 'None'));
        } else {
            var reasons = buildLeftoverReasons(report);
            container.appendChild(el(
                'p',
                'ohc-report-note',
                formatBytes(leftoverBytes) + (reasons.length ? ' — ' + reasons.join('; ') : '')
            ));
        }

        // Scripts & reveal fixups
        container.appendChild(el('h3', '', strings.scriptsHeading || 'Scripts & reveal fixups'));
        var scriptLines = [];
        var removedCount = Number(scripts.removed) || 0;
        var keptCount = Number(scripts.kept) || 0;
        var revealFixups = Number(scripts.revealFixups) || 0;
        scriptLines.push(removedCount + ' script(s) removed; ' + keptCount + ' kept during analysis.');
        if (scripts.dependsOnScripts) {
            scriptLines.push('The page appears to depend on JavaScript (DOM/icon/reveal calls detected).');
        }
        if (revealFixups > 0) {
            scriptLines.push(revealFixups + ' scroll-reveal element(s) made visible automatically.');
        }
        var scriptUl = el('ul', 'ohc-report-list');
        for (var s = 0; s < scriptLines.length; s++) {
            scriptUl.appendChild(el('li', '', scriptLines[s]));
        }
        container.appendChild(scriptUl);

        // External assets
        var extLines = [];
        var images = Array.isArray(externalAssets.images) ? externalAssets.images : [];
        var fonts = Array.isArray(externalAssets.fonts) ? externalAssets.fonts : [];
        if (images.length > 0) {
            extLines.push(images.length + ' external image URL(s) kept remote.');
        }
        if (fonts.length > 0) {
            extLines.push(fonts.length + ' external font URL(s) kept remote.');
        }
        appendListSection(
            container,
            strings.externalAssetsHeading || 'External assets (kept remote)',
            extLines,
            strings.noIssues || 'None'
        );

        // Unreadable stylesheets
        var unreadable = Array.isArray(report.unreadableStylesheets) ? report.unreadableStylesheets.map(function (u) {
            return typeof u === 'string' ? u : (u && u.href ? String(u.href) : JSON.stringify(u));
        }) : [];
        if (unreadable.length > 0) {
            appendListSection(
                container,
                strings.unreadableHeading || 'Unreadable stylesheets',
                unreadable,
                strings.noIssues || 'None'
            );
        }

        // Warnings
        var warnings = Array.isArray(report.warnings) ? report.warnings.map(String) : [];
        if (warnings.length > 0) {
            appendListSection(
                container,
                strings.warningsHeading || 'Compiler warnings',
                warnings,
                strings.noIssues || 'None'
            );
        }
    }

    function renderImportResult(container, result, strings, callbacks) {
        if (!container) return;
        strings = strings || {};
        callbacks = callbacks || {};
        result = result && typeof result === 'object' ? result : {};

        while (container.firstChild) {
            container.removeChild(container.firstChild);
        }

        var isSuccess = Boolean(result.success);
        var box = el('div', 'ohc-result-box' + (isSuccess ? '' : ' is-error'));

        if (isSuccess) {
            box.appendChild(el('p', '', (strings.importSuccess || 'Import completed.') + (result.postId ? ' (Post #' + result.postId + ')' : '')));

            var actions = el('div', 'ohc-result-actions');
            if (typeof result.editUrl === 'string' && result.editUrl) {
                var editLink = el('a', 'button button-primary', strings.editInOxygen || 'Edit in Oxygen');
                editLink.href = result.editUrl;
                editLink.target = '_blank';
                editLink.rel = 'noopener noreferrer';
                actions.appendChild(editLink);
            }
            if (typeof result.viewUrl === 'string' && result.viewUrl) {
                var viewLink = el('a', 'button button-secondary', strings.viewPage || 'View page');
                viewLink.href = result.viewUrl;
                viewLink.target = '_blank';
                viewLink.rel = 'noopener noreferrer';
                actions.appendChild(viewLink);
            }
            if (result.postId && typeof callbacks.onUndo === 'function') {
                var undoBtn = el('button', 'button button-link-delete', strings.undoImport || 'Undo this import');
                undoBtn.type = 'button';
                undoBtn.id = 'ohc-undo-btn';
                undoBtn.addEventListener('click', function () {
                    callbacks.onUndo(result.postId);
                });
                actions.appendChild(undoBtn);
            }
            box.appendChild(actions);
        } else {
            box.appendChild(el('p', '', (strings.importFailed || 'Import failed:') + ' ' + String(result.error || 'Unknown error')));
            if (result.rolledBack === true) {
                box.appendChild(el('p', 'ohc-report-note', strings.rolledBackNote || 'Changes were rolled back.'));
            } else if (result.errorCode === 'importer_failed') {
                box.appendChild(el('p', 'ohc-report-note', strings.notRolledBackNote || 'Rollback could not complete cleanly.'));
            }
            if (result.errorCode === 'reimport_conflict' && typeof callbacks.onForceReplace === 'function') {
                var forceActions = el('div', 'ohc-result-actions');
                var forceBtn = el('button', 'button button-secondary', strings.forceReplace || 'Force replace edited import');
                forceBtn.type = 'button';
                forceBtn.addEventListener('click', function () {
                    callbacks.onForceReplace();
                });
                forceActions.appendChild(forceBtn);
                box.appendChild(forceActions);
            }
        }

        // Oxygen importer warnings verbatim
        var vendorWarnings = Array.isArray(result.vendorWarnings) ? result.vendorWarnings.map(String) : [];
        if (vendorWarnings.length > 0) {
            appendListSection(box, strings.vendorWarningsHeading || 'Oxygen importer warnings', vendorWarnings, '');
        }

        // Server sanitizer findings
        var findings = Array.isArray(result.sanitizerFindings) ? result.sanitizerFindings : [];
        if (findings.length > 0) {
            var findingLines = findings.map(function (f) {
                if (!f || typeof f !== 'object') return String(f);
                var line = String(f.type || 'finding') + ' (' + (Number(f.count) || 1) + ')';
                if (f.sample) {
                    line += ': ' + String(f.sample);
                }
                return line;
            });
            appendListSection(box, strings.sanitizerFindingsHeading || 'Server sanitizer findings', findingLines, '');
        }

        // Notices
        var notices = Array.isArray(result.notices) ? result.notices.map(String) : [];
        if (notices.length > 0) {
            appendListSection(box, strings.noticesHeading || 'Notices', notices, '');
        }

        container.appendChild(box);
    }

    var api = {
        formatBytes: formatBytes,
        buildLeftoverReasons: buildLeftoverReasons,
        renderAnalysisReport: renderAnalysisReport,
        renderImportResult: renderImportResult
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    global.OHCAdminReport = api;
})(typeof window !== 'undefined' ? window : globalThis);
