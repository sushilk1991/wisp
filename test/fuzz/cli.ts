/**
 * CLI runner for Wisp differential fuzzing (TypeScript vs Rust/WASM) and parse() crash fuzzing.
 * Usage:
 *   pnpm fuzz -- --cases 500 --seed 1 --spec 0.1.7
 *   pnpm fuzz -- --cases 2000 --diff-only
 *   pnpm fuzz -- --crash-only --cases 2000
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as tsCore from "../../src/core/index.ts";
import { core as rustCore, initWispWasm } from "../../src/core-wasm/index.ts";
import { runDifferentialCase } from "./compare.ts";
import { runCrashFuzz } from "./crash.ts";
import { featuresForRevision, type SpecRevision } from "./features.ts";
import { generateCase } from "./gen.ts";
import { shrinkCase } from "./shrink.ts";

interface CliOpts {
  cases: number;
  crashCases: number;
  seed: number;
  spec: SpecRevision;
  tolerance: number;
  diffOnly: boolean;
  crashOnly: boolean;
  self: boolean;
  shrink: boolean;
  maxFailures: number;
}

function parseArgs(argv: string[]): CliOpts {
  let cases = 500;
  let crashCases: number | undefined;
  let seed = 1;
  let spec: SpecRevision = "0.1.7";
  let tolerance = 1e-9;
  let diffOnly = false;
  let crashOnly = false;
  let self = false;
  let shrink = true;
  let maxFailures = 25;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") continue;
    if (a === "--cases") cases = Number(argv[++i]);
    else if (a === "--crash-cases") crashCases = Number(argv[++i]);
    else if (a === "--seed") seed = Number(argv[++i]);
    else if (a === "--spec") spec = argv[++i] as SpecRevision;
    else if (a === "--tolerance") tolerance = Number(argv[++i]);
    else if (a === "--diff-only") diffOnly = true;
    else if (a === "--crash-only") crashOnly = true;
    else if (a === "--self") self = true;
    else if (a === "--no-shrink") shrink = false;
    else if (a === "--max-failures") maxFailures = Number(argv[++i]);
    else throw new Error(`Unknown option: ${a}`);
  }

  return {
    cases,
    crashCases: crashCases ?? cases,
    seed,
    spec,
    tolerance,
    diffOnly,
    crashOnly,
    self,
    shrink,
    maxFailures,
  };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const features = featuresForRevision(opts.spec);
  const rootDir = fileURLToPath(new URL("../../", import.meta.url));
  const failuresDir = join(rootDir, "test", "fuzz", "failures");

  let diffFailed = 0;
  let genInvalid = 0;
  let failuresWritten = 0;
  const kindCounts: Record<string, number> = {};
  const failureSummaries: { seed: number; kind: string; message: string; file?: string }[] = [];

  if (!opts.crashOnly) {
    if (!opts.self) {
      const wasmPath = join(rootDir, "dist", "core-wasm", "wisp_wasm_bg.wasm");
      if (!existsSync(wasmPath)) {
        throw new Error(`Missing WASM build at ${wasmPath}. Run "pnpm wasm" first.`);
      }
      await initWispWasm(new Uint8Array(readFileSync(wasmPath)));
    }
    const otherCore = opts.self ? tsCore : rustCore;

    const t0 = performance.now();
    for (let i = 0; i < opts.cases; i++) {
      const seed = opts.seed + i;
      const generated = generateCase(seed, features);

      // Verify generator produced a valid doc in TS
      const check = tsCore.parse(JSON.stringify(generated.doc));
      if (!check.doc) {
        genInvalid++;
        if (genInvalid <= 5) {
          console.error(`[gen-invalid] seed=${seed}: ${JSON.stringify(check.diagnostics)}`);
        }
        continue;
      }

      const diffOpts = {
        checkSettled: features.restAndStrings021,
        checkRestGuarantee: features.restAndStrings021,
        checkFitSize: features.fitClip025,
      };
      const mismatch = runDifferentialCase(
        tsCore,
        otherCore,
        generated.doc,
        generated.script,
        opts.tolerance,
        diffOpts,
      );
      if (mismatch) {
        diffFailed++;
        kindCounts[mismatch.kind] = (kindCounts[mismatch.kind] ?? 0) + 1;

        let filePath: string | undefined;
        let finalMismatch = mismatch;
        if (failuresWritten < opts.maxFailures) {
          mkdirSync(failuresDir, { recursive: true });
          const shrunk = opts.shrink
            ? shrinkCase(tsCore, otherCore, generated.doc, generated.script, mismatch, opts.tolerance, 250, diffOpts)
            : { doc: generated.doc, script: generated.script, mismatch, stepsTried: 0 };
          finalMismatch = shrunk.mismatch;
          filePath = join(failuresDir, `${seed}.json`);
          writeFileSync(
            filePath,
            JSON.stringify(
              {
                seed,
                spec: opts.spec,
                tolerance: opts.tolerance,
                shrinkChecks: shrunk.stepsTried,
                mismatch: shrunk.mismatch,
                doc: shrunk.doc,
                script: shrunk.script,
              },
              null,
              2,
            ) + "\n",
          );
          failuresWritten++;
        }
        failureSummaries.push({
          seed,
          kind: finalMismatch.kind,
          message: finalMismatch.message,
          file: filePath,
        });
      }
    }
    const diffElapsedMs = Math.round(performance.now() - t0);
    console.log(
      JSON.stringify({
        phase: "differential",
        spec: opts.spec,
        cases: opts.cases,
        seedStart: opts.seed,
        generatorInvalid: genInvalid,
        passed: opts.cases - diffFailed - genInvalid,
        divergences: diffFailed,
        kindCounts,
        failuresWritten,
        elapsedMs: diffElapsedMs,
        sampleFailures: failureSummaries.slice(0, 10),
      }),
    );
  }

  let crashFindings = 0;
  if (!opts.diffOnly) {
    const t0 = performance.now();
    const crashSummary = runCrashFuzz(opts.crashCases, opts.seed, opts.spec);
    crashFindings = crashSummary.findings.length;
    if (crashFindings > 0) {
      mkdirSync(failuresDir, { recursive: true });
      writeFileSync(
        join(failuresDir, `crash-${opts.seed}.json`),
        JSON.stringify(crashSummary.findings, null, 2) + "\n",
      );
    }
    console.log(
      JSON.stringify({
        phase: "crash-parse",
        cases: crashSummary.cases,
        passed: crashSummary.passed,
        findings: crashFindings,
        maxParseMs: crashSummary.maxParseMs,
        elapsedMs: Math.round(performance.now() - t0),
        sampleFindings: crashSummary.findings.slice(0, 10),
      }),
    );
  }

  if (diffFailed > 0 || genInvalid > 0 || crashFindings > 0) {
    process.exitCode = 1;
  }
}

await main();
