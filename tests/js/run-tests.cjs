const tests = [
  ["admin-sandbox", require("./admin-sandbox.test.cjs")],
  ["admin-report", require("./admin-report.test.cjs")],
  ["cli-preprocessor", require("./cli-preprocessor.test.cjs")],
  ["compiler-bundle-freshness", require("./compiler-bundle-freshness.test.cjs")],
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
