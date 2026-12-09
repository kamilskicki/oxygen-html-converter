const assert = require("node:assert/strict");
const { test } = require("node:test");
const paste = require("../../assets/js/lib/builder-paste.js");
const toast = require("../../assets/js/lib/builder-toast.js");
const modal = require("../../assets/js/lib/builder-modal.js");

for (const attribute of ["", "plaintext-only", null]) {
  test(`paste remains native in editable content (${String(attribute)})`, () => {
    assert.equal(paste.canInterceptPasteTarget({ activeElement: {
      tagName: "DIV", isContentEditable: true, getAttribute: () => attribute,
    } }), false);
  });
}

test("paste is still intercepted outside editable content", () => {
  assert.equal(paste.canInterceptPasteTarget({ activeElement: {
    tagName: "DIV", isContentEditable: false, getAttribute: () => "false",
  } }), true);
});

test("a preceding toast timeout cannot hide a newer message", () => {
  let element = null;
  let nextId = 0;
  const pending = new Map();
  const window = {
    document: {
      getElementById: () => element,
      createElement: () => ({ style: {} }),
      body: { appendChild: (value) => { element = value; } },
    },
    setTimeout: (fn) => { pending.set(++nextId, fn); return nextId; },
    clearTimeout: (id) => pending.delete(id),
  };
  toast.showToast(window, "Converting", 3200);
  toast.showToast(window, "Conversion failed", 4800);
  pending.get(1)?.();
  assert.equal(element.textContent, "Conversion failed");
  assert.equal(element.style.opacity, "1");
  pending.get(2)();
  assert.equal(element.style.opacity, "0");
});

test("localized modal labels remain text in markup and attributes", () => {
  const control = { checked: false, addEventListener() {} };
  const container = { innerHTML: "", querySelector: () => control };
  const controller = modal.createModalController({
    parentWindow: { document: {
      getElementById: () => null,
      createElement: () => container,
      body: { appendChild() {} }, addEventListener() {},
    } },
    strings: {
      modalTitle: '<img src=x onerror="alert(1)">',
      cancelButton: 'Close "HTML" <dialog>',
      safeModeLabel: "Keep <scripts> & 'handlers' out",
      importButton: "Import <HTML>",
    },
  });
  controller.build();
  assert.ok(!container.innerHTML.includes('<img src=x'));
  assert.ok(container.innerHTML.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'));
  assert.ok(container.innerHTML.includes('aria-label="Close &quot;HTML&quot; &lt;dialog&gt;"'));
  assert.ok(container.innerHTML.includes('Keep &lt;scripts&gt; &amp; &#39;handlers&#39; out'));
  assert.ok(container.innerHTML.includes('Import &lt;HTML&gt;'));
});
