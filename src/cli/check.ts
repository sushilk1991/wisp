/**
 * `wisp check <file>`: the whole AGENTS.md rule in one call — validate, lint, every sim
 * script that belongs to the document (with the continuity check), and optionally a
 * states sheet to look at. The document is parsed once and shared by every part.
 */
import { existsSync, readdirSync, statSync, watch as fsWatch } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { CoreApi, Diagnostic, WispDoc } from "../core/types.ts";
import { parse, lint, createInstance } from "../core/index.ts";
import { CliError, diag, readText, type Write } from "./common.ts";
import { readSimScript, runSim, continuityHelp, type SimResult } from "./sim.ts";

/**
 * Worker side of `runSims`. The worker is this very module file: in the bundle it is a
 * content-hashed chunk, so a worker always runs exactly the code of the process that
 * started it, even if the bundle is rebuilt meanwhile. It parses the document once, then
 * runs the scripts it is sent; each run is independent and deterministic.
 */
if (!isMainThread && (workerData as { wispSimWorker?: boolean } | null)?.wispSimWorker) {
  const core = { parse, lint, createInstance };
  const { doc } = parse((workerData as { source: string }).source);
  parentPort!.on("message", async ({ id, script }: { id: number; script: string }) => {
    try {
      if (!doc) throw new Error("the document did not parse in the worker");
      const result = await runSim(core, doc, readSimScript(script), script, { checkContinuity: true, snapshots: false });
      parentPort!.postMessage({ id, result });
    } catch (e) {
      if (e instanceof CliError) parentPort!.postMessage({ id, diag: e.diag });
      else parentPort!.postMessage({ id, error: (e as Error)?.stack ?? String(e) });
    }
  });
}

const DOC_EXT = ".wisp.json";
const SIM_EXT = ".sim.json";

/**
 * The sim scripts that belong to a document: `*.sim.json` beside it or in `sim/` beside
 * it. A script belongs to the document whose name is the longest prefix of its own
 * (`mascot-everywhere-demo` → `mascot-everywhere`, `onboarding.nav` → `onboarding`).
 * A script that names no document (`sim/moods.sim.json`) belongs to the document named
 * like its folder (`baby/baby.wisp.json`), or to the folder's only document.
 */
export function findSimScripts(docPath: string): string[] {
  const dir = dirname(resolve(docPath));
  const base = basename(docPath).endsWith(DOC_EXT) ? basename(docPath).slice(0, -DOC_EXT.length) : basename(docPath).replace(/\.json$/, "");
  const list = (d: string, ext: string) => {
    try { return readdirSync(d).filter((f) => f.endsWith(ext)).sort(); } catch { return []; }
  };
  const docs = list(dir, DOC_EXT).map((f) => f.slice(0, -DOC_EXT.length));
  if (!docs.includes(base)) docs.push(base);
  const owner = (stem: string): string | null => {
    let best: string | null = null;
    for (const d of docs) {
      const matches = stem === d || stem.startsWith(`${d}-`) || stem.startsWith(`${d}.`);
      if (matches && (!best || d.length > best.length)) best = d;
    }
    return best;
  };
  const fallback = docs.includes(basename(dir)) ? basename(dir) : docs.length === 1 ? docs[0]! : null;
  const out: string[] = [];
  for (const d of [dir, join(dir, "sim")]) {
    for (const f of list(d, SIM_EXT)) {
      if ((owner(f.slice(0, -SIM_EXT.length)) ?? fallback) === base) out.push(join(d, f));
    }
  }
  return out;
}

export interface CheckOptions {
  scripts?: string[];
  sheet?: string;
  /** Treat lint warnings as failures. */
  strict?: boolean;
}
export interface CheckDeps {
  core: CoreApi;
  extraLint: (doc: WispDoc) => Diagnostic[];
  /** Write a states sheet of the parsed document; returns what `sheet --json` prints. */
  sheet: (file: string, out: string) => Promise<Record<string, unknown>>;
}
export interface CheckDiagnostic extends Diagnostic { part: "validate" | "lint" | "sim" | "sheet"; script?: string }
export interface CheckSimRun { script: string; ok: boolean; expects: number; diagnostics: Diagnostic[]; states: Record<string, string>; time: number; continuity?: SimResult["continuity"]; trace?: string[] }
export interface CheckResult {
  ok: boolean;
  command: "check";
  file: string;
  validate: { ok: boolean; diagnostics: Diagnostic[] };
  lint?: { ok: boolean; diagnostics: Diagnostic[] };
  sim?: { ok: boolean; expects: number; scripts: CheckSimRun[] };
  sheet?: { ok: boolean; output?: string; frames?: number; diagnostics?: Diagnostic[] };
  /** Every finding, failing or not, with the part and script it came from. */
  diagnostics: CheckDiagnostic[];
  summary: string;
}

/** Paths as the user would type them: relative inside the working directory, absolute outside. */
type SimOutcome = { result: SimResult } | { diag: Diagnostic };

/**
 * Run every script against the parsed document. From the bundled CLI, three or more
 * scripts run on worker threads (each parses the document once); elsewhere — the
 * TypeScript sources, tests — they run here, one after another. Results come back in
 * script order and are identical either way: every run is independent and deterministic.
 */
async function runSims(core: CoreApi, doc: WispDoc, source: string, scripts: string[]): Promise<SimOutcome[]> {
  const here = fileURLToPath(import.meta.url);
  // Four workers: the wall time is bounded by the longest script anyway, and each extra
  // worker costs its own module load and JIT warm-up (baby, 12 scripts: 0.8 s at 4 or 8).
  const workers = Math.min(scripts.length, Math.max(1, availableParallelism() - 1), 4);
  if (scripts.length < 3 || workers < 2 || !here.endsWith(".mjs")) {
    const out: SimOutcome[] = [];
    for (const script of scripts) {
      try { out.push({ result: await runSim(core, doc, readSimScript(script), script, { checkContinuity: true, snapshots: false }) }); }
      catch (e) { if (e instanceof CliError) out.push({ diag: e.diag }); else throw e; }
    }
    return out;
  }
  // Longest simulated horizon first, so one long tour does not start last.
  const horizon = (s: string) => { try { const j = readSimScript(s); return j.until ?? Math.max(5, ...(j.steps ?? []).map((x) => x.at)); } catch { return 0; } };
  const queue = scripts.map((s, i) => ({ i, s, h: horizon(s) })).sort((a, b) => b.h - a.h);
  const out: SimOutcome[] = new Array(scripts.length);
  const pool = Array.from({ length: workers }, () => new Worker(here, { workerData: { wispSimWorker: true, source } }));
  try {
    await Promise.all(pool.map((w) => new Promise<void>((done, fail) => {
      let current = -1;
      const next = () => {
        const job = queue.shift();
        if (!job) { done(); return; }
        current = job.i;
        w.postMessage({ id: job.i, script: job.s });
      };
      w.on("message", (m: { id: number; result?: SimResult; diag?: Diagnostic; error?: string }) => {
        if (m.error) { fail(new Error(`sim worker failed on ${scripts[m.id]}: ${m.error}`)); return; }
        out[m.id] = m.diag ? { diag: m.diag } : { result: m.result! };
        next();
      });
      w.on("error", (e) => fail(new Error(`sim worker failed on ${scripts[current] ?? "start-up"}: ${e.message}`)));
      next();
    })));
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
  }
  return out;
}

const rel = (p: string) => {
  const r = relative(process.cwd(), resolve(p));
  return !r || r.startsWith("..") ? resolve(p) : r;
};

export async function runCheck(file: string, opts: CheckOptions, deps: CheckDeps): Promise<CheckResult> {
  const all: CheckDiagnostic[] = [];
  const source = readText(file);
  const res = deps.core.parse(source);
  const vErrors = res.diagnostics.filter((d) => d.severity === "error");
  const validate = { ok: !vErrors.length && !!res.doc, diagnostics: res.diagnostics };
  all.push(...res.diagnostics.map((d) => ({ ...d, part: "validate" as const })));
  const result: CheckResult = { ok: false, command: "check", file, validate, lint: undefined, sim: undefined, sheet: undefined, diagnostics: all, summary: "" };
  if (!validate.ok || !res.doc) {
    result.summary = `check FAILED: ${vErrors.length || 1} validation error${vErrors.length === 1 ? "" : "s"} (lint, sim and sheet need a valid document)`;
    return result;
  }
  const doc = res.doc;

  const lintDiags = [...deps.core.lint(doc), ...deps.extraLint(doc)];
  const lintFails = lintDiags.filter((d) => d.severity === "error" || (opts.strict && d.severity === "warning"));
  result.lint = { ok: !lintFails.length, diagnostics: lintDiags };
  all.push(...lintDiags.map((d) => ({ ...d, part: "lint" as const })));

  const scripts = opts.scripts?.length ? opts.scripts : findSimScripts(file);
  const runs: CheckSimRun[] = [];
  const outcomes = await runSims(deps.core, doc, source, scripts);
  scripts.forEach((script, i) => {
    const o = outcomes[i]!;
    if ("diag" in o) {
      runs.push({ script, ok: false, expects: 0, diagnostics: [o.diag], states: {}, time: 0 });
      all.push({ ...o.diag, part: "sim", script });
      return;
    }
    const r = o.result;
    runs.push({ script, ok: r.ok, expects: r.expects, diagnostics: r.diagnostics, states: r.states, time: r.time, ...(r.continuity ? { continuity: r.continuity } : {}), ...(r.ok ? {} : { trace: r.trace }) });
    all.push(...r.diagnostics.map((d) => ({ ...d, part: "sim" as const, script })));
  });
  const expects = runs.reduce((n, r) => n + r.expects, 0);
  const simProblems: Diagnostic[] = [];
  if (!scripts.length) {
    const base = basename(file).replace(/\.wisp\.json$|\.json$/, "");
    simProblems.push(diag("CHECK_SIM", file, "no sim script belongs to this document", `write ${base}${SIM_EXT} beside it (or under sim/) with at least two expect steps, or pass --script <file>`));
  } else if (expects < 2) {
    simProblems.push(diag("CHECK_SIM", file, `the document's sim scripts have ${expects} expect step${expects === 1 ? "" : "s"}; the rule asks for at least two`, "add expect steps that pin the states and values the document promises"));
  }
  all.push(...simProblems.map((d) => ({ ...d, part: "sim" as const })));
  result.sim = { ok: !simProblems.length && runs.every((r) => r.ok), expects, scripts: runs };

  if (opts.sheet) {
    try {
      const s = await deps.sheet(file, opts.sheet);
      result.sheet = { ok: true, output: String(s.output ?? opts.sheet), frames: Array.isArray(s.frames) ? s.frames.length : undefined };
    } catch (e) {
      const d = e instanceof CliError ? e.diag : diag("SHEET", opts.sheet, (e as Error).message, (e as { hint?: string }).hint ?? "sheet one layer at a time: wisp sheet --layer <name>");
      result.sheet = { ok: false, diagnostics: [d] };
      all.push({ ...d, part: "sheet" });
    }
  }

  const failedSims = runs.filter((r) => !r.ok).length;
  result.ok = validate.ok && result.lint.ok && result.sim.ok && (result.sheet?.ok ?? true);
  const bits: string[] = [];
  if (!result.lint.ok) bits.push(`${lintFails.length} lint finding${lintFails.length === 1 ? "" : "s"}${opts.strict ? " (--strict)" : ""}`);
  if (failedSims) bits.push(`${failedSims} of ${runs.length} sim script${runs.length === 1 ? "" : "s"} failed`);
  if (simProblems.length) bits.push(simProblems[0]!.message);
  if (result.sheet && !result.sheet.ok) bits.push("the sheet could not be written");
  result.summary = result.ok
    ? `check ok — ${runs.length} sim script${runs.length === 1 ? "" : "s"}, ${expects} expects, continuity clean${result.sheet ? `; now LOOK at ${rel(result.sheet.output!)}` : "; now render a sheet and look at it (--sheet out.png)"}`
    : `check FAILED: ${bits.join("; ")}`;
  return result;
}

const line = (d: Diagnostic) => `${d.code} ${d.path || "(root)"}: ${d.message}`;

export function printCheck(write: Write, r: CheckResult): void {
  const pad = (s: string) => s.padEnd(9);
  const diags = (list: Diagnostic[], indent = "  ") => {
    for (const d of list) { write(`${indent}${line(d)}`); if (d.hint) write(`${indent}  hint: ${d.hint}`); }
  };
  const vErr = r.validate.diagnostics.filter((d) => d.severity === "error").length;
  write(`${pad("validate")}${vErr ? `FAIL · ${vErr} error${vErr === 1 ? "" : "s"}` : r.validate.diagnostics.length ? `ok · ${r.validate.diagnostics.length} note${r.validate.diagnostics.length === 1 ? "" : "s"}` : "ok"}`);
  diags(r.validate.diagnostics);
  if (r.lint) {
    const counts = (sev: string) => r.lint!.diagnostics.filter((d) => d.severity === sev).length;
    const w = counts("warning"), i = counts("info");
    const tail = [w ? `${w} warning${w === 1 ? "" : "s"}` : "", i ? `${i} info` : ""].filter(Boolean).join(", ");
    write(`${pad("lint")}${r.lint.ok ? "ok" : "FAIL"}${tail ? ` · ${tail} (fix, or justify each in one sentence)` : ""}`);
    diags(r.lint.diagnostics);
  }
  if (r.sim) {
    write(`${pad("sim")}${r.sim.ok ? "ok" : "FAIL"} · ${r.sim.scripts.length} script${r.sim.scripts.length === 1 ? "" : "s"}, ${r.sim.expects} expects, continuity checked`);
    for (const s of r.sim.scripts) {
      const ignored = s.continuity?.ignored.length ? ` · continuity ignores ${s.continuity.ignored.join(", ")}${s.continuity.reason ? ` (${s.continuity.reason})` : ""}` : "";
      write(`  ${s.ok ? "ok  " : "FAIL"} ${rel(s.script)} · ${s.expects} expects, ${s.time.toFixed(1)} s${ignored}`);
      diags(s.diagnostics, "       ");
      if (s.diagnostics.some((d) => d.code === "L210")) for (const l of continuityHelp(s.continuity?.limits ?? {}).split("\n")) write(`       ${l}`);
    }
    const own = r.diagnostics.filter((d) => d.part === "sim" && !d.script);
    diags(own);
  }
  if (r.sheet) {
    if (r.sheet.ok) write(`${pad("sheet")}wrote ${rel(r.sheet.output!)}${r.sheet.frames ? ` (${r.sheet.frames} frames)` : ""} — look at it: joints attached, states distinct, nothing clipped`);
    else { write(`${pad("sheet")}FAIL`); diags(r.sheet.diagnostics ?? []); }
  }
  write(r.summary);
}

/** Keys that identify a finding across runs, for `--watch` output. */
const findingKey = (d: CheckDiagnostic) => `${d.part}|${d.script ?? ""}|${d.code}|${d.path}|${d.message}`;

/**
 * Re-run on every save of the document or its scripts and print only what changed:
 * new findings (+), fixed findings (−) and the summary line.
 */
export async function watchCheck(file: string, opts: CheckOptions, deps: CheckDeps, write: Write, json: boolean, signal?: AbortSignal): Promise<void> {
  let previous: Map<string, CheckDiagnostic> | null = null;
  const once = async () => {
    let r: CheckResult;
    try { r = await runCheck(file, opts, deps); }
    catch (e) {
      const d = e instanceof CliError ? e.diag : diag("INTERNAL", file, (e as Error).message, "report this with the command you ran");
      write(json ? JSON.stringify({ ok: false, command: "check", file, diagnostics: [d] }) : line(d));
      return;
    }
    const now = new Map(r.diagnostics.map((d) => [findingKey(d), d]));
    if (json) write(JSON.stringify(r));
    else if (!previous) printCheck(write, r);
    else {
      for (const [k, d] of now) if (!previous.has(k)) { write(`+ ${d.part}${d.script ? ` ${rel(d.script)}` : ""}: ${line(d)}`); if (d.hint) write(`    hint: ${d.hint}`); }
      for (const [k, d] of previous) if (!now.has(k)) write(`- ${d.part}${d.script ? ` ${rel(d.script)}` : ""}: fixed ${d.code} ${d.path || "(root)"}`);
      write(r.summary);
    }
    previous = now;
  };
  await once();
  if (!json) write(`watching ${rel(file)} and its sim scripts — Ctrl-C to stop`);
  const watched = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let running = Promise.resolve();
  const schedule = () => {
    clearTimeout(timer);
    // Editors save in several writes; wait for the burst to end.
    // A failed run or re-watch is reported and the watch goes on; it never ends the process.
    timer = setTimeout(() => {
      running = running.then(once).then(rewatch).catch((e) => write(`watch: ${(e as Error).message}`));
    }, 80);
  };
  const watchers: ReturnType<typeof fsWatch>[] = [];
  const explicit = new Set((opts.scripts ?? []).map((s) => basename(s)));
  const rewatch = () => {
    // New scripts can appear; watch the folders and filter by name.
    const dirs = new Set([dirname(resolve(file)), join(dirname(resolve(file)), "sim"), ...(opts.scripts ?? []).map((s) => dirname(resolve(s)))]);
    for (const d of dirs) {
      if (watched.has(d) || !existsSync(d) || !statSync(d).isDirectory()) continue;
      watched.add(d);
      watchers.push(fsWatch(d, (_event, name) => {
        const n = String(name ?? "");
        if (n.endsWith(DOC_EXT) || n.endsWith(SIM_EXT) || n === basename(file) || explicit.has(n) || n === "sim") schedule();
      }));
    }
  };
  rewatch();
  await new Promise<void>((done) => {
    const stop = () => { clearTimeout(timer); for (const w of watchers) w.close(); done(); };
    if (signal) signal.addEventListener("abort", stop, { once: true });
    process.once("SIGINT", stop);
  });
}
