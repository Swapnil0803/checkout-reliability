/**
 * Regression proof runner:  npm run test:regression
 *
 *   1. Baseline: run the full suite on clean code. Must be all green.
 *   2. For each defect: git apply the patch -> run the suite -> record failures -> git apply -R.
 *      After every revert, check src/ is byte-for-byte clean again.
 *   3. Final rerun on clean code. Must be all green again.
 *   4. Write regression/REGRESSION_REPORT.md and regression/evidence/*.txt
 *
 * Works on Windows, macOS and Linux (no shell scripts; only node + git).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFECTS, type Defect } from "./defects.js";

const ROOT = process.cwd();
const PATCH_DIR = join(ROOT, "regression", "patches");
const EVIDENCE_DIR = join(ROOT, "regression", "evidence");
const RAW_DIR = join(ROOT, "reports", "regression"); // raw JSON, git-ignored
const PLAYWRIGHT_CLI = join(ROOT, "node_modules", "@playwright", "test", "cli.js");

type TestResult = { title: string; file: string; status: string; error: string };
type RunSummary = { passed: number; failed: number; total: number; failures: TestResult[]; all: TestResult[]; durationMs: number };

// ---------- helpers ----------

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
}

function srcIsClean(): boolean {
  return git("status", "--porcelain", "--", "src").trim() === "";
}

/** Walk Playwright's JSON report and flatten it into one row per test. */
function flatten(report: any): TestResult[] {
  const rows: TestResult[] = [];
  const walk = (suite: any, path: string[]) => {
    const here = suite.title && !suite.title.endsWith(".ts") ? [...path, suite.title] : path;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const result = t.results?.[t.results.length - 1];
        const message: string = result?.errors?.map((e: any) => e.message ?? "").join("\n") ?? "";
        rows.push({
          title: [...here, spec.title].join(" › "),
          file: spec.file,
          status: t.status === "expected" ? "passed" : t.status === "skipped" ? "skipped" : "failed",
          // strip ANSI colour codes so the evidence files are readable
          error: message.replace(/\u001b\[[0-9;]*m/g, ""),
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const s of report.suites ?? []) walk(s, []);
  return rows;
}

function runSuite(label: string): RunSummary {
  const outFile = join(RAW_DIR, `${label}.json`);
  const started = Date.now();
  spawnSync(process.execPath, [PLAYWRIGHT_CLI, "test", "--reporter=json"], {
    cwd: ROOT,
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: outFile, FORCE_COLOR: "0" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const rows = flatten(JSON.parse(readFileSync(outFile, "utf8")));
  const failures = rows.filter((r) => r.status === "failed");
  return {
    passed: rows.filter((r) => r.status === "passed").length,
    failed: failures.length,
    total: rows.length,
    failures,
    all: rows,
    durationMs: Date.now() - started,
  };
}

function firstLines(text: string, n: number): string {
  return text.split("\n").filter((l) => l.trim()).slice(0, n).join("\n");
}

function writeEvidence(name: string, heading: string, run: RunSummary, patchText?: string) {
  const parts = [
    heading,
    `Result: ${run.passed} passed, ${run.failed} failed, ${run.total} total (${(run.durationMs / 1000).toFixed(1)}s)`,
    "",
  ];
  if (patchText) parts.push("=== Patch applied ===", patchText.trim(), "");
  if (!patchText) {
    // Clean-code runs: list every test so the evidence shows exactly what passed.
    parts.push("=== All tests ===");
    for (const t of run.all) parts.push(`${t.status === "passed" ? "✓" : "✘"} ${t.title}  (${t.file})`);
    parts.push("");
  }
  if (run.failures.length) {
    parts.push("=== Failing tests ===");
    for (const f of run.failures) parts.push("", `✘ ${f.title}  (${f.file})`, firstLines(f.error, 12));
  }
  writeFileSync(join(EVIDENCE_DIR, `${name}.txt`), parts.join("\n") + "\n");
}

// ---------- main ----------

function main() {
  if (!srcIsClean()) {
    console.error("src/ has uncommitted changes. Commit or stash them first: the runner patches src/ and must be able to restore it exactly.");
    process.exit(2);
  }

  rmSync(EVIDENCE_DIR, { recursive: true, force: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  mkdirSync(RAW_DIR, { recursive: true });

  console.log("▶ Baseline run on clean code");
  const baseline = runSuite("00-baseline");
  writeEvidence("00-baseline", "BASELINE (clean code)", baseline);
  console.log(`  ${baseline.passed}/${baseline.total} passed`);
  if (baseline.failed > 0) {
    console.error("Baseline is not green. Fix the suite before running regression proofs.");
    process.exit(1);
  }

  const rows: Array<{ defect: Defect; run: RunSummary; caught: boolean; missing: string[]; invariantHits: number }> = [];

  for (const defect of DEFECTS) {
    const patchPath = join(PATCH_DIR, defect.patch);
    const patchText = readFileSync(patchPath, "utf8");
    console.log(`▶ ${defect.id}: ${defect.title}`);

    try {
      git("apply", "--check", patchPath);
    } catch {
      console.error(
        `Patch ${defect.patch} does not apply to the current src/.\n` +
          "Either src/ changed since the patches were made, or line endings differ (check .gitattributes uses eol=lf).",
      );
      process.exit(1);
    }
    git("apply", patchPath);
    let run: RunSummary;
    try {
      run = runSuite(defect.id);
    } finally {
      git("apply", "-R", patchPath); // always restore, even if the run crashed
    }
    if (!srcIsClean()) {
      console.error(`Revert of ${defect.patch} left src/ dirty. Stopping.`);
      process.exit(1);
    }

    const failedTitles = run.failures.map((f) => f.title);
    const missing = defect.mustFail.filter((m) => !failedTitles.some((t) => t.includes(m)));
    const invariantHits = run.failures.filter((f) => f.error.includes("stock conservation invariant")).length;
    rows.push({ defect, run, caught: missing.length === 0, missing, invariantHits });

    writeEvidence(defect.id, `${defect.id}: ${defect.title}`, run, patchText);
    console.log(`  ${missing.length === 0 ? "CAUGHT" : "MISSED"}: ${run.failed} test(s) failed`);
  }

  console.log("▶ Final rerun on restored code");
  const final = runSuite("99-final");
  writeEvidence("99-final", "FINAL RERUN (all defects reverted)", final);
  console.log(`  ${final.passed}/${final.total} passed`);

  // ---------- report ----------
  const allCaught = rows.every((r) => r.caught);
  const md: string[] = [
    "# Regression Proof Report",
    "",
    `Generated by \`npm run test:regression\` on ${new Date().toISOString()}.`,
    "",
    "Each defect is a realistic bug stored as a git patch in `regression/patches/`. The runner applies it, runs the",
    "**full** suite, records which tests failed, reverts it, and checks `src/` is clean again. Production code contains",
    "no defect switches.",
    "",
    "## Summary",
    "",
    `| Run | Passed | Failed | Total |`,
    `|---|---|---|---|`,
    `| Baseline (clean) | ${baseline.passed} | ${baseline.failed} | ${baseline.total} |`,
    ...rows.map((r) => `| ${r.defect.id} applied | ${r.run.passed} | ${r.run.failed} | ${r.run.total} |`),
    `| Final rerun (restored) | ${final.passed} | ${final.failed} | ${final.total} |`,
    "",
    `**${rows.filter((r) => r.caught).length} of ${rows.length} defects caught.** Final rerun: ${final.failed === 0 ? "all green" : "NOT GREEN"}.`,
    "",
    "## Defects",
    "",
    "| ID | Defect | Business risk | Tests failed | Flagged by invariant | Required test failed? |",
    "|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.defect.id} | ${r.defect.title} | ${r.defect.risk} | ${r.run.failed} | ${r.invariantHits} | ${r.caught ? "✅ yes" : `❌ no (${r.missing.join("; ")})`} |`,
    ),
    "",
    "## Failing tests per defect",
    "",
  ];
  for (const r of rows) {
    md.push(`### ${r.defect.id}: ${r.defect.title}`, "", `Patch: \`regression/patches/${r.defect.patch}\` · Full output: \`regression/evidence/${r.defect.id}.txt\``, "");
    for (const f of r.run.failures) md.push(`- ✘ ${f.title}`);
    md.push("");
  }
  writeFileSync(join(ROOT, "regression", "REGRESSION_REPORT.md"), md.join("\n"));

  console.log(`\nReport: regression/REGRESSION_REPORT.md`);
  process.exit(allCaught && final.failed === 0 ? 0 : 1);
}

main();
