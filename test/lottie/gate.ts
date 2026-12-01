import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import baseline from "./baseline.json";
import { generateCoverage, visualFindings, type CorpusResult } from "./coverage.ts";

export type Budget = readonly [foregroundMean: number, affectedPixels: number];
export const cohorts = {
  vector: [0.55, 1.4],
  gradient: [0.95, 1.0],
  partial: [0.6, 3.3],
  stress: [3.05, 10.25],
} satisfies Record<string, Budget>;

type Entry = { cohort: keyof typeof cohorts | "known-miss"; findings: string[][]; ceiling?: Budget };
const entries: Record<string, Entry> = baseline as unknown as Record<string, Entry>;
export const maxima = (result: CorpusResult): Budget => [
  Math.max(...result.frames.map((frame) => frame.foregroundMean)),
  Math.max(...result.frames.map((frame) => frame.affectedPixels)),
];

const inside = ([mean, affected]: Budget, budget: Budget) =>
  Number.isFinite(mean) && Number.isFinite(affected) && mean >= 0 && affected >= 0 && mean <= budget[0] && affected <= budget[1];

function checkResult(result: CorpusResult, entry: Entry): string[] {
  const errors: string[] = [];
  const label = result.id;
  const actual = result.warnings.map(({ code, category, path, layer }) => [code, category, path, layer ?? ""]).sort();
  if (JSON.stringify(actual) !== JSON.stringify(entry.findings)) errors.push(`${label}: declared findings changed (code, category, source, or layer)`);
  const budget = entry.cohort === "known-miss" ? entry.ceiling : cohorts[entry.cohort];
  const observed = maxima(result);
  if (!budget || !inside(observed, budget)) errors.push(`${label}: ${observed.map((n) => n.toFixed(3)).join(" / ")}% exceeds ${entry.cohort} budget ${budget?.join(" / ")}%`);
  const needsLoss = entry.cohort === "known-miss" || entry.cohort === "partial" || entry.cohort === "stress";
  if (!!visualFindings(result.warnings).length !== needsLoss) errors.push(`${label}: coverage class changed`);
  if (!result.imported || !result.referenceRepeat || result.frames.length < 8 || !result.frames.some((f) => f.referenceForeground)) {
    errors.push(`${label}: import, repeatability or frame coverage failed`);
  }
  return errors;
}

export function gate(results: CorpusResult[]) {
  if (results.length !== Object.keys(entries).length || new Set(results.map(({ id }) => id)).size !== results.length) throw new Error("missing or duplicate corpus fixtures");
  const errors = results.flatMap((result) => entries[result.id] ? checkResult(result, entries[result.id]) : [`unexpected fixture ${result.id}`]);
  const hearts = results.find(({ id }) => id === "noto-two-hearts")!;
  const faults = [Math.max(...hearts.frames.map((frame) => frame.linearized ?? 0)), Math.max(...hearts.frames.map((frame) => frame.frozenParents ?? 0))];
  for (const [i, foregroundMean] of faults.entries()) {
    const frames = hearts.frames.map((frame) => ({ ...frame, foregroundMean }));
    if (!checkResult({ ...hearts, frames }, entries[hearts.id]).some((error) => error.includes("exceeds"))) {
      errors.push(`Two Hearts fault control ${i} escaped the fidelity gate`);
    }
  }
  // A warning must not regress coverage even when every rendered pixel matches the baseline.
  const extra = { ...hearts, warnings: [...hearts.warnings, { ...hearts.warnings[0], path: "/unexpected" }] };
  if (!checkResult(extra, entries[hearts.id]).some((error) => error.includes("declared findings changed"))) errors.push("unexpected warning escaped the coverage gate");
  if (errors.length) throw new Error(errors.join("\n"));
  const rows = results.map((result) => ({ id: result.id, cohort: entries[result.id].cohort, maxima: maxima(result), reason: result.reason }));
  const count = (cohort: Entry["cohort"]) => rows.filter((row) => row.cohort === cohort).length;
  return { files: rows.length, imported: results.filter(({ imported }) => imported).length, within: rows.length - count("known-miss"),
    supported: count("vector") + count("gradient"), partialWithin: count("partial") + count("stress"), knownMisses: count("known-miss"),
    cases: rows, faultControls: faults };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , summary, output] = process.argv;
  if (!summary) throw new Error("usage: pnpm exec tsx test/lottie/gate.ts <summary.json> [gate-results.json]");
  const { results } = JSON.parse(readFileSync(summary, "utf8")) as { results: CorpusResult[] };
  generateCoverage(results, false);
  const { cases, ...totals } = gate(results);
  if (output) writeFileSync(output, JSON.stringify({ ...totals, cases }, null, 2) + "\n");
  console.log(JSON.stringify(totals));
}
