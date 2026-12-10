'use strict';

const assert = require('node:assert/strict');
const reportUi = require('../../assets/js/admin-report.js');

module.exports = async function run() {
  assert.equal(reportUi.formatBytes(512), '512 B');
  assert.equal(reportUi.formatBytes(2048), '2.0 KB');

  const reasons = reportUi.buildLeftoverReasons({
    breakpoints: {
      verbatim: [
        { media: '(min-width: 640px)', rules: 2 },
        { media: 'print', rules: 1 }
      ]
    },
    externalAssets: {
      fonts: ['https://fonts.googleapis.com/css2?family=Inter']
    }
  });

  assert.equal(reasons.length, 2);
  assert.ok(reasons[0].includes('2 media queries do not match an Oxygen breakpoint'));
  assert.ok(reasons[0].includes('(min-width: 640px)'));
  assert.ok(reasons[1].includes('1 web font import/rule'));

  // Localized sanitizer finding labels (L6)
  const localizedLine = reportUi.formatFindingLine(
    { type: 'removed_script', count: 2, sample: '<script>x</script>' },
    { findingLabels: { removed_script: 'Removed script tag' } }
  );
  assert.equal(localizedLine, 'Removed script tag (2): <script>x</script>');

  const fallbackLine = reportUi.formatFindingLine({ type: 'custom_code', count: 1, sample: '' }, {});
  assert.equal(fallbackLine, 'custom code (1)');

  const disallowedImportLine = reportUi.formatFindingLine(
    { type: 'stripped_disallowed_import', count: 1, sample: '@import url("https://evil.example/a.css")' },
    { findingLabels: { stripped_disallowed_import: 'Stripped CSS @import from non-allowlisted host' } }
  );
  assert.ok(disallowedImportLine.includes('Stripped CSS @import from non-allowlisted host (1)'));
};
