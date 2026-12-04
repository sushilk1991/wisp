import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import baseline from "./baseline.json";
import { generateCoverage, visualFindings, type CorpusResult } from "./coverage.ts";

export type Budget = readonly [foregroundMean: number, affectedPixels: number];
type Cohort = "vector" | "gradient" | "partial" | "stress" | "known-miss";
type Entry = { cohort: Cohort; findings: string[][]; ceiling: Budget | null };
const entries: Record<string, Entry> = baseline as unknown as Record<string, Entry>;

function authoredGate(results: CorpusResult[]): void {
  const budgets: Record<string, Budget> = {
    "painted-parent": [0.459, 1.837],
    "fractional-clock": [0.092, 0.353],
    "sampled-polystar": [1.404, 7.728],
    "group-opacity": [7.346, 29.255],
  };
  if (results.length !== Object.keys(budgets).length || new Set(results.map(({ id }) => id)).size !== results.length) throw new Error("missing or duplicate authored fixtures");
  for (const result of results) {
    const budget = budgets[result.id];
    const observed = maxima(result);
    if (!budget || !result.imported || !result.referenceRepeat || result.frames.length < 8 ||
        !result.frames.some((frame) => frame.referenceForeground) || !inside(observed, budget)) {
      throw new Error(`${result.id}: authored measurement ${observed.join(" / ")}% failed its ${budget?.join(" / ")}% ceiling or render checks`);
    }
    console.log(`${result.id}: ${observed.map((n) => n.toFixed(3)).join(" / ")}% within ${budget.join(" / ")}%`);
  }
}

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
  if (entry.ceiling === null) {
    if (label !== "layers-image-layer" || !result.warnings.some(({ code, category, path, layer }) =>
      code === "LOTTIE_IMAGE" && category === "dropped" && path === "/layers/0" && layer === "asset.png")) {
      errors.push(`${label}: missing the expected image omission`);
    }
  } else {
    const observed = maxima(result);
    if (!inside(observed, entry.ceiling)) errors.push(`${label}: ${observed.map((n) => n.toFixed(3)).join(" / ")}% exceeds its ceiling ${entry.ceiling.join(" / ")}%`);
  }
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
  const hearts = results.find(({ id }) => id === "noto-two-hearts");
  if (!hearts) throw new Error("missing Two Hearts fault controls");
  const faults = Object.fromEntries((["linearized", "frozenParents", "roundedColors"] as const).map((name) => [name,
    Math.max(...hearts.frames.map((frame) => frame[name] ?? NaN))]));
  for (const [name, foregroundMean] of Object.entries(faults)) {
    const frames = hearts.frames.map((frame) => ({ ...frame, foregroundMean }));
    if (!Number.isFinite(foregroundMean) || !checkResult({ ...hearts, frames }, entries[hearts.id]).some((error) => error.includes("exceeds"))) {
      errors.push(`Two Hearts fault control ${name} escaped the fidelity gate or was unmeasured`);
    }
  }
  console.log(`Rejected all three Two Hearts controls against its ${entries[hearts.id].ceiling![0]}% foreground mean ceiling`);
  // A warning must not regress coverage even when every rendered pixel matches the baseline.
  const extra = { ...hearts, warnings: [...hearts.warnings, { ...hearts.warnings[0], path: "/unexpected" }] };
  if (!checkResult(extra, entries[hearts.id]).some((error) => error.includes("declared findings changed"))) errors.push("unexpected warning escaped the coverage gate");
  if (errors.length) throw new Error(errors.join("\n"));
  const rows = results.map((result) => ({ id: result.id, cohort: entries[result.id].cohort, maxima: maxima(result), reason: result.reason }));
  const count = (cohort: Cohort) => rows.filter((row) => row.cohort === cohort).length;
  return { files: rows.length, imported: results.filter(({ imported }) => imported).length, within: rows.length - count("known-miss"),
    supported: count("vector") + count("gradient"), partialWithin: count("partial") + count("stress"), knownMisses: count("known-miss"),
    perFileCeilings: Object.values(entries).filter(({ ceiling }) => ceiling !== null).length, cases: rows, faultControls: faults };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , summary, output] = process.argv;
  if (!summary) throw new Error("usage: pnpm exec tsx test/lottie/gate.ts <summary.json> [gate-results.json], or --authored <summary.json>");
  if (summary === "--authored") {
    if (!output) throw new Error("missing authored summary");
    authoredGate(JSON.parse(readFileSync(output, "utf8")).results);
  } else {
    const { results } = JSON.parse(readFileSync(summary, "utf8")) as { results: CorpusResult[] };
    generateCoverage(results, false);
    const { cases, ...totals } = gate(results);
    if (output) writeFileSync(output, JSON.stringify({ ...totals, cases }, null, 2) + "\n");
    console.log(JSON.stringify(totals));
  }
}
