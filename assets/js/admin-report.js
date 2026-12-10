(function (global) {
    'use strict';

    function formatBytes(bytes) {
        var n = Number(bytes) || 0;
        if (n < 1024) {
            return n + ' B';
        }
        return (n / 1024).toFixed(1) + ' KB';
    }

    function fmt(template, replacements) {
        var out = String(template || '');
        if (!replacements) return out;
        Object.keys(replacements).forEach(function (k) {
            out = out.split('{' + k + '}').join(String(replacements[k]));
        });
        return out;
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

    function buildLeftoverReasons(report, strings) {
        strings = strings || {};
        var reasons = [];
        var verbatim = (report && report.breakpoints && Array.isArray(report.breakpoints.verbatim)) ? report.breakpoints.verbatim : [];
        if (verbatim.length > 0) {
            var tpl = verbatim.length === 1
                ? (strings.unmatchedMediaSingular || '{count} media query does not match an Oxygen breakpoint: {list}')
                : (strings.unmatchedMediaPlural || '{count} media queries do not match an Oxygen breakpoint: {list}');
            reasons.push(fmt(tpl, {
                count: verbatim.length,
                list: verbatim.map(function (v) { return String(v.media || ''); }).filter(Boolean).join(', ')
            }));
        }
        var fonts = (report && report.externalAssets && Array.isArray(report.externalAssets.fonts)) ? report.externalAssets.fonts : [];
        if (fonts.length > 0) {
            var ftpl = fonts.length === 1
                ? (strings.fontImportSingular || '{count} web font import/rule')
                : (strings.fontImportPlural || '{count} web font imports/rules');
            reasons.push(fmt(ftpl, { count: fonts.length }));
        }
        return reasons;
    }

    function formatFindingLine(finding, strings) {
        if (!finding || typeof finding !== 'object') {
            return String(finding);
        }
        var labels = (strings && strings.findingLabels && typeof strings.findingLabels === 'object')
            ? strings.findingLabels
            : {};
        var code = String(finding.type || 'finding');
        var label = labels[code] || code.replace(/_/g, ' ');
        var count = Number(finding.count) || 1;
        var line = label + ' (' + count + ')';
        if (finding.sample) {
            line += ': ' + String(finding.sample);
        }
        return line;
    }

    /**
     * Render the analysis report. Parent-derived `facts` are ALWAYS authoritative
     * and rendered independently; sandbox `report` fields (warnings, notes) are
     * treated as untrusted text and can NEVER suppress or overwrite parent facts.
     */
    function renderAnalysisReport(container, report, strings, facts) {
        if (!container) return;
        strings = strings || {};
        report = report && typeof report === 'object' ? report : {};
        var hasFacts = Boolean(facts && typeof facts === 'object');

        while (container.firstChild) {
            container.removeChild(container.firstChild);
        }

        var input = report.input && typeof report.input === 'object' ? report.input : {};
        var output = report.output && typeof report.output === 'object' ? report.output : {};
        var breakpoints = report.breakpoints && typeof report.breakpoints === 'object' ? report.breakpoints : {};
        var scripts = report.scripts && typeof report.scripts === 'object' ? report.scripts : {};

        var elementCount = hasFacts ? Number(facts.elementCount) || 0 : Number(input.elements) || 0;
        var classCount = hasFacts ? Number(facts.classCount) || 0 : Number(output.classes) || 0;
        var cssBytes = hasFacts ? Number(facts.cssBytes) || 0 : Number(output.cssBytes) || 0;
        var leftoverBytes = hasFacts ? Number(facts.leftoverBytes) || 0 : Number(output.leftoverBytes) || 0;
        var linkCount = hasFacts ? Number(facts.linkCount) || 0 : 0;
        var hiddenCount = hasFacts ? Number(facts.hiddenElements) || 0 : Number(report.hiddenElements) || 0;
        var externalHosts = hasFacts && Array.isArray(facts.externalHosts) ? facts.externalHosts : [];
        var externalUrls = hasFacts && Array.isArray(facts.externalUrls) ? facts.externalUrls : [];
        var relativeUrls = hasFacts && Array.isArray(facts.relativeUrls)
            ? facts.relativeUrls
            : ((report.relativeUrls && Array.isArray(report.relativeUrls.urls)) ? report.relativeUrls.urls : []);
        var failedResources = Array.isArray(report.failedResources) ? report.failedResources : [];
        var nonPrefixed = hasFacts && Array.isArray(facts.nonPrefixedClasses) ? facts.nonPrefixedClasses : [];

        // M7: Failed external resources error callout at top of report
        if (failedResources.length > 0) {
            var failBox = el('div', 'ohc-failed-resources-box');
            failBox.setAttribute('role', 'alert');
            failBox.appendChild(el('h3', '', strings.failedResourcesHeading || 'Failed external resources (output may be unstyled)'));
            var failUl = el('ul', 'ohc-report-list');
            for (var fi = 0; fi < failedResources.length; fi++) {
                var fr = failedResources[fi] || {};
                var kind = fr.kind ? '[' + String(fr.kind) + '] ' : '';
                var url = fr.url ? String(fr.url) : '(unknown URL)';
                var reason = fr.reason ? ' — ' + String(fr.reason) : '';
                failUl.appendChild(el('li', '', kind + url + reason));
            }
            failBox.appendChild(failUl);
            container.appendChild(failBox);
        }

        container.appendChild(el('h3', '', strings.summaryHeading || 'Payload summary (verified)'));

        var metrics = el('ul', 'ohc-metrics-list');
        var pairs = [
            [strings.elementsLabel || 'Elements', String(elementCount)],
            [strings.classesLabel || 'Classes created', String(classCount)],
            [strings.cssSizeLabel || 'Dialect CSS size', formatBytes(cssBytes)],
            [strings.leftoverSizeLabel || 'Custom CSS (leftover)', formatBytes(leftoverBytes)]
        ];
        if (hasFacts) {
            pairs.push([strings.linksLabel || 'Links', String(linkCount)]);
            pairs.push([strings.hiddenElementsLabel || 'Hidden elements', String(hiddenCount)]);
        }
        for (var i = 0; i < pairs.length; i++) {
            var li = el('li', 'ohc-metric-item');
            li.appendChild(el('span', 'ohc-metric-label', pairs[i][0]));
            li.appendChild(el('span', 'ohc-metric-value', pairs[i][1]));
            metrics.appendChild(li);
        }
        container.appendChild(metrics);

        if (nonPrefixed.length > 0) {
            appendListSection(
                container,
                strings.nonPrefixedHeading || 'Unprefixed classes (server will reject)',
                nonPrefixed.slice(0, 12),
                ''
            );
        }

        // Parent-verified external hosts & URLs (never suppressible by sandbox scripts)
        var hostLines = [];
        if (hasFacts) {
            if (externalHosts.length > 0) {
                hostLines.push(fmt(
                    strings.externalHostsSummary || '{hosts} ({count} external URL(s))',
                    { hosts: externalHosts.join(', '), count: externalUrls.length }
                ));
            }
        } else {
            var extAssets = report.externalAssets && typeof report.externalAssets === 'object' ? report.externalAssets : {};
            var images = Array.isArray(extAssets.images) ? extAssets.images : [];
            var fonts = Array.isArray(extAssets.fonts) ? extAssets.fonts : [];
            if (images.length > 0) {
                hostLines.push(fmt(strings.externalImagesSummary || '{count} external image URL(s) kept remote.', { count: images.length }));
            }
            if (fonts.length > 0) {
                hostLines.push(fmt(strings.externalFontsSummary || '{count} external font URL(s) kept remote.', { count: fonts.length }));
            }
        }
        appendListSection(
            container,
            strings.externalAssetsHeading || 'External hosts & URLs (kept remote)',
            hostLines,
            strings.noIssues || 'None'
        );

        // L4: Relative URLs that will not resolve on the WordPress site
        if (relativeUrls.length > 0) {
            var relLines = [
                fmt(
                    strings.relativeUrlsSummary || '{count} relative URL(s) will not resolve on the site unless rewritten:',
                    { count: relativeUrls.length }
                )
            ].concat(relativeUrls.slice(0, 15));
            appendListSection(
                container,
                strings.relativeUrlsHeading || 'Relative URLs (will not resolve on the site)',
                relLines,
                ''
            );
        }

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
        if (leftoverBytes === 0) {
            container.appendChild(el('p', 'ohc-report-note', strings.noIssues || 'None'));
        } else {
            var reasons = buildLeftoverReasons(report, strings);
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
        scriptLines.push(fmt(
            strings.scriptsSummary || '{removed} script(s) removed; {kept} kept during analysis.',
            { removed: removedCount, kept: keptCount }
        ));
        if (scripts.dependsOnScripts) {
            scriptLines.push(strings.dependsOnScriptsNote || 'The page appears to depend on JavaScript (DOM/icon/reveal calls detected).');
        }
        if (revealFixups > 0) {
            scriptLines.push(fmt(
                strings.revealFixupsNote || '{count} scroll-reveal element(s) made visible automatically.',
                { count: revealFixups }
            ));
        }
        var scriptUl = el('ul', 'ohc-report-list');
        for (var s = 0; s < scriptLines.length; s++) {
            scriptUl.appendChild(el('li', '', scriptLines[s]));
        }
        container.appendChild(scriptUl);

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

        // Compiler warnings (untrusted text from sandbox)
        var warnings = Array.isArray(report.warnings) ? report.warnings.map(String) : [];
        if (warnings.length > 0) {
            appendListSection(
                container,
                strings.warningsHeading || 'Compiler warnings (sandbox notes)',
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
            var postSuffix = result.postId
                ? ' ' + fmt(strings.postIdSuffix || '(Post #{id})', { id: result.postId })
                : '';
            box.appendChild(el('p', '', (strings.importSuccess || 'Import completed.') + postSuffix));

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
            box.appendChild(el(
                'p',
                '',
                (strings.importFailed || 'Import failed:') + ' ' + String(result.error || strings.unknownError || 'Unknown error')
            ));
            if (result.rolledBack === true) {
                box.appendChild(el('p', 'ohc-report-note', strings.rolledBackNote || 'Changes were rolled back.'));
            } else if (result.errorCode === 'importer_failed') {
                box.appendChild(el('p', 'ohc-report-note', strings.notRolledBackNote || 'Rollback could not complete cleanly.'));
            }
            if (result.errorCode === 'reimport_conflict' && typeof callbacks.onForceReplace === 'function') {
                var forceActions = el('div', 'ohc-result-actions');
                var forceBtn = el('button', 'button button-secondary', strings.forceReplace || 'Force replace edited import');
                forceBtn.type = 'button';
                forceBtn.id = 'ohc-force-replace-btn';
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

        // Server sanitizer findings (localized human-readable labels)
        var findings = Array.isArray(result.sanitizerFindings) ? result.sanitizerFindings : [];
        if (findings.length > 0) {
            var findingLines = findings.map(function (f) {
                return formatFindingLine(f, strings);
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
        formatFindingLine: formatFindingLine,
        buildLeftoverReasons: buildLeftoverReasons,
        renderAnalysisReport: renderAnalysisReport,
        renderImportResult: renderImportResult
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    global.OHCAdminReport = api;
})(typeof window !== 'undefined' ? window : globalThis);
