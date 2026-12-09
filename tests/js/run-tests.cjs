const { execFileSync } = require("node:child_process");
const path = require("node:path");

function runNodeTestFile(fileName) {
  return () => {
    const filePath = path.join(__dirname, fileName);
    try {
      execFileSync(process.execPath, ["--test", filePath], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      const details = [error.stdout, error.stderr].filter(Boolean).join("\n").trim();
      throw new Error(details || error.message);
    }
  };
}

const tests = [
  ["presets", require("./presets.test.cjs")],
  ["converter-options", require("./converter-options.test.cjs")],
  ["clipboard-utils", require("./clipboard-utils.test.cjs")],
  ["builder-client", require("./builder-client.test.cjs")],
  ["builder-editability", require("./builder-editability.test.cjs")],
  ["fixture-baseline", require("./fixture-baseline.test.cjs")],
  ["staging-browser-e2e", require("./staging-browser-e2e.test.cjs")],
  ["converter", require("./converter.test.cjs")],
  ["builder-modal", require("./builder-modal.test.cjs")],
  ["admin-request-client", require("./admin-request-client.test.cjs")],
  ["admin-renderers", require("./admin-renderers.test.cjs")],
  ["admin-focus", require("./admin-focus.test.cjs")],
  ["builder-paste", require("./builder-paste.test.cjs")],
  ["admin-ui-bughunt", runNodeTestFile("admin-ui-bughunt.test.cjs")],
  ["builder-ui-bughunt", runNodeTestFile("builder-ui-bughunt.test.cjs")],
];

let passed = 0;

async function main() {
  for (const [name, run] of tests) {
    try {
      await run();
      passed += 1;
      process.stdout.write(`ok - ${name}\n`);
    } catch (error) {
      process.stderr.write(`not ok - ${name}\n`);
      process.stderr.write(String(error && error.stack ? error.stack : error) + "\n");
      process.exit(1);
    }
  }

  process.stdout.write(`\n${passed}/${tests.length} JS suites passed\n`);
}

main().catch((error) => {
  process.stderr.write(String(error && error.stack ? error.stack : error) + "\n");
  process.exit(1);
});
