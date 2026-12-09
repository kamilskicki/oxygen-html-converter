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
};
