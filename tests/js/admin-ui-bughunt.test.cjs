const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const adminState = require("../../assets/js/lib/admin-state.js");

const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup({ navigator = {}, copyResult = true, copyError = null } = {}) {
  const elements = new Map();
  const requests = [];
  const copied = [];
  const timers = [];
  let selected = null;
  function record(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      value: selector === "#oxy-html-input" ? "<p>Original</p>" : "",
      props: {}, handlers: {}, text: "", removed: false, focus() {},
    });
    return elements.get(selector);
  }
  class Collection {
    constructor(item) { this.item = item; this[0] = item; this.length = 1; }
    on(event, handler) { this.item.handlers[event] = handler; return this; }
    addClass() { return this; }
    removeClass() { return this; }
    append() { return this; }
    empty() { this.item.text = ""; return this; }
    children() { return this; }
    remove() { this.item.removed = true; return this; }
    is() { return !!this.item.props.checked; }
    prop(name, value) {
      if (arguments.length === 1) return this.item.props[name];
      this.item.props[name] = value; return this;
    }
    val(value) {
      if (!arguments.length) return this.item.value;
      this.item.value = value; return this;
    }
    text(value) {
      if (!arguments.length) return this.item.text;
      this.item.text = String(value); return this;
    }
    trigger(event) {
      if (event === "select") selected = this.item;
      this.item.handlers[event]?.({ type: event }); return this;
    }
  }
  function $(selector) {
    return new Collection(record(selector.startsWith("<") ? `generated-${elements.size}` : selector));
  }
  record("#oxy-copy-btn").text = "Copy JSON";
  const state = adminState.createAdminState();
  const window = {
    oxyHtmlConverterAdmin: {},
    OxyHtmlConverterAdminState: { createAdminState: () => state },
    OxyHtmlConverterAdminClient: {
      createRequestClient: () => ({ request: (action, html) => new Promise((resolve, reject) => {
        requests.push({ action, html, resolve, reject });
      }) }),
    },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: (id) => { timers[id - 1] = () => {}; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../assets/js/admin.js"), "utf8"), {
    window, jQuery: $, navigator,
    document: { execCommand() {
      if (copyError) throw copyError;
      copied.push(selected.value); return copyResult;
    } },
  });
  return {
    record, requests, copied, state, elements, timers,
    click(selector) { return record(selector).handlers.click({ detail: 1 }); },
    async convert(json = '{"value":"original"}') {
      this.click("#oxy-convert-btn");
      requests.at(-1).resolve({ success: true, data: { json, stats: {} } });
      await flush();
    },
    change(selector, value, event = "input") {
      record(selector).value = value; record(selector).handlers[event]({});
    },
  };
}

test("Copy JSON falls back when the Clipboard API is unavailable", async () => {
  const ui = setup();
  await ui.convert();
  await ui.click("#oxy-copy-btn");
  assert.deepEqual(ui.copied, ['{"value":"original"}']);
  assert.equal(ui.record("#oxy-copy-btn").text, "Copied");
  assert.ok([...ui.elements.values()].filter((item) => item.removed).length);
});

test("a denied clipboard write falls back to the JSON captured at click time", async () => {
  let reject;
  const ui = setup({ navigator: { clipboard: { writeText: () => new Promise((_, fail) => { reject = fail; }) } } });
  await ui.convert();
  const pending = ui.click("#oxy-copy-btn");
  ui.click("#oxy-preview-btn");
  reject(new Error("Clipboard denied"));
  await pending;
  await flush();
  assert.deepEqual(ui.copied, ['{"value":"original"}']);
});

test("repeated successful copies restore the original button label", async () => {
  const ui = setup({ navigator: { clipboard: { writeText: async () => {} } } });
  await ui.convert();
  await ui.click("#oxy-copy-btn");
  await ui.click("#oxy-copy-btn");
  ui.timers.forEach((timer) => timer());
  assert.equal(ui.record("#oxy-copy-btn").text, "Copy JSON");
});

for (const options of [{ copyResult: false }, { copyError: new Error("Copy unavailable") }]) {
  test(`failed legacy copy is reported and cleaned up (${options.copyError ? "throw" : "false"})`, async () => {
    const ui = setup(options);
    await ui.convert();
    await ui.click("#oxy-copy-btn");
    await flush();
    assert.match(ui.record("#oxy-error-content").text, /copy|clipboard/i);
    assert.equal(ui.record("#oxy-error-result").props.hidden, false);
    assert.ok([...ui.elements.values()].some((item) => item.removed));
  });
}

test("changing HTML while conversion is pending cannot enable stale JSON", async () => {
  const ui = setup();
  ui.click("#oxy-convert-btn");
  ui.change("#oxy-html-input", "<p>Changed</p>");
  ui.requests[0].resolve({ success: true, data: { json: '{"old":true}' } });
  await flush();
  assert.equal(ui.record("#oxy-copy-btn").props.disabled, true);
  assert.equal(ui.state.hasLastConvertedJson(), false);
  assert.equal(ui.record("#oxy-convert-btn").props.disabled, false);
});

test("changing conversion options invalidates the pending conversion", async () => {
  const ui = setup();
  ui.click("#oxy-convert-btn");
  ui.record("#oxy-safe-mode").props.checked = false;
  ui.change("#oxy-safe-mode", "", "change");
  ui.requests[0].resolve({ success: true, data: { json: '{"old":true}' } });
  await flush();
  assert.equal(ui.record("#oxy-copy-btn").props.disabled, true);
  assert.equal(ui.state.hasLastConvertedJson(), false);
});

test("an older preview failure cannot hide the newer conversion result", async () => {
  const ui = setup();
  ui.click("#oxy-preview-btn");
  await ui.convert('{"latest":true}');
  ui.requests[0].reject({ responseJSON: { data: { message: "Old failure" } } });
  await flush();
  assert.equal(ui.state.getLastConvertedJson(), '{"latest":true}');
  assert.equal(ui.record("#oxy-json-result").props.hidden, false);
  assert.equal(ui.record("#oxy-error-result").props.hidden, true);
});

test("repeated keyboard conversions keep only the latest result and loading state", async () => {
  const ui = setup();
  ui.click("#oxy-convert-btn");
  ui.record("#oxy-html-input").handlers.keydown({ ctrlKey: true, key: "Enter", preventDefault() {} });
  ui.requests[0].resolve({ success: true, data: { json: '{"old":true}' } });
  await flush();
  assert.equal(ui.record("#oxy-convert-btn").props.disabled, true);
  ui.requests[1].resolve({ success: true, data: { json: '{"latest":true}' } });
  await flush();
  assert.equal(ui.state.getLastConvertedJson(), '{"latest":true}');
  assert.equal(ui.record("#oxy-convert-btn").props.disabled, false);
});
