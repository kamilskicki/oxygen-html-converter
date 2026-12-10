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

  // Exact Oxygen breakpoint declarations moved for Oxygen importer safety must NOT say "does not match an Oxygen breakpoint".
  const fallbackReasons = reportUi.buildLeftoverReasons({
    breakpoints: {
      exact: [{ media: '(max-width: 767px)', bands: [3, 4] }],
      verbatim: [{ media: '(max-width: 767px)', rules: 2 }]
    },
    oxygenFallbacks: {
      totalDeclarations: 3,
      byReason: {
        flexAlignmentKeyword: 2,
        nestedCalc: 1
      }
    }
  });
  assert.equal(fallbackReasons.length, 1);
  assert.ok(!fallbackReasons[0].includes('does not match an Oxygen breakpoint'));
  assert.ok(fallbackReasons[0].includes("3 declarations kept as custom CSS because Oxygen's importer would alter them"));
  assert.ok(fallbackReasons[0].includes('flex-start/flex-end alignment keywords (2)'));
  assert.ok(fallbackReasons[0].includes('nested calc() expressions (1)'));

  // Mixed exact Oxygen breakpoint + genuinely unmatched media query keeps them cleanly separated.
  const mixedReasons = reportUi.buildLeftoverReasons({
    breakpoints: {
      verbatim: [
        { media: '(max-width: 991px)', rules: 1 },
        { media: '(min-width: 640px)', rules: 2 }
      ]
    },
    oxygenFallbacks: {
      totalDeclarations: 1,
      byReason: { incompleteBorder: 1 }
    }
  }, {}, [1200, 991, 767, 479]);
  assert.equal(mixedReasons.length, 2);
  assert.ok(mixedReasons[0].includes("1 declaration kept as custom CSS because Oxygen's importer would alter it"));
  assert.ok(mixedReasons[0].includes('incomplete border declarations (1)'));
  assert.ok(mixedReasons[1].includes('1 media query does not match an Oxygen breakpoint: (min-width: 640px)'));
  assert.ok(!mixedReasons[1].includes('991px'));

  // Exact Oxygen breakpoint in verbatim even without oxygenFallbacks metadata still never claims unmatched breakpoint.
  const exactOnlyReasons = reportUi.buildLeftoverReasons({
    breakpoints: {
      verbatim: [{ media: '(max-width: 479px)', rules: 2 }]
    }
  });
  assert.equal(exactOnlyReasons.length, 1);
  assert.ok(!exactOnlyReasons[0].includes('does not match an Oxygen breakpoint'));
  assert.ok(exactOnlyReasons[0].includes("Oxygen's importer would alter them"));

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

  const removedImgLine = reportUi.formatFindingLine(
    { type: 'removed_image_src', count: 1, sample: 'src=data:image/svg+xml,<svg><script>1</script></svg>' },
    { findingLabels: { removed_image_src: 'Image source removed' } }
  );
  assert.ok(removedImgLine.includes('Image source removed (1): src=data:image/svg+xml,'));
};
