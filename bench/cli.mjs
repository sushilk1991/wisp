#!/usr/bin/env node
/**
 * Wall time of every CLI command on a small, a medium and a large document.
 *
 *   node bench/cli.mjs [--runs 20] [--cold-runs 5] [--only validate,sim] [--json out.json] [--md out.md]
 *                      [--label before] [--entry bin/wisp.mjs]
 *
 * Each sample is one fresh `node <entry> …` process, timed from spawn to exit.
 * "warm" runs repeat a command after two discarded warm-ups, so the OS file cache and
 * any compile cache are hot; "cold" runs disable the tsx transform cache and Node's
 * compile cache (TSX_DISABLE_CACHE=1, NODE_DISABLE_COMPILE_CACHE=1), which is what the
 * first call after an edit or a fresh install pays. Outputs go to a temporary directory.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (name, d) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : d; };
const RUNS = Number(opt("runs", 20));
const COLD = Number(opt("cold-runs", 5));
const ONLY = opt("only", "")?.split(",").filter(Boolean) ?? [];
const ENTRY = resolve(ROOT, opt("entry", "bin/wisp.mjs"));
const LABEL = opt("label", "");

const DOCS = [
  { size: "small", name: "toggle", file: "examples/ui-kit/toggle.wisp.json", script: "examples/ui-kit/sim/toggle.sim.json", clip: null },
  { size: "medium", name: "baby", file: "examples/baby/baby.wisp.json", script: "examples/baby/sim/moods.sim.json", clip: null },
  { size: "large", name: "mascot-everywhere", file: "examples/mascot/mascot-everywhere.wisp.json", script: "examples/mascot/mascot-everywhere.sim.json", clip: null },
];

const tmp = mkdtempSync(join(tmpdir(), "wisp-bench-cli-"));
/** Every command an agent runs on a document, with outputs in the temp dir. */
const perDoc = (d) => [
  ["validate", [d.file]],
  ["lint", [d.file]],
  ["check", [d.file, "--script", d.script]],
  ["sim", [d.file, "--script", d.script, "--check-continuity", "--no-snapshots"]],
  ["inspect", [d.file, "--t", "0.5"]],
  ["describe", [d.file]],
  ["render", [d.file, "-o", join(tmp, `${d.name}.png`), "--t", "0.5"]],
  ["sheet", [d.file, "-o", join(tmp, `${d.name}-states.png`), "--states"]],
  ["typegen", [d.file, "-o", join(tmp, `${d.name}.d.ts`)]],
  ["export", [d.file, "--html", join(tmp, `${d.name}.html`)]],
];
const global = [
  ["help", ["--help"]],
  ["schema", ["schema", "--search", "spring"]],
  ["skill", ["skill"]],
];

const cases = [];
for (const [cmd, args] of global) cases.push({ doc: "-", cmd, argv: args });
for (const d of DOCS) for (const [cmd, args] of perDoc(d)) cases.push({ doc: d.name, cmd, argv: [cmd, ...args] });
const selected = ONLY.length ? cases.filter((c) => ONLY.includes(c.cmd)) : cases;

function once(c, cold) {
  const env = { ...process.env, NO_COLOR: "1" };
  if (cold) { env.TSX_DISABLE_CACHE = "1"; env.NODE_DISABLE_COMPILE_CACHE = "1"; }
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [ENTRY, ...c.argv], { cwd: ROOT, env, encoding: "utf8", maxBuffer: 64 << 20 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ms, status: r.status, out: (r.stdout + r.stderr).trim().split("\n").slice(-2).join(" | ") };
}
const stats = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return { median: s[Math.floor((s.length - 1) / 2)], p95: s[Math.ceil(s.length * 0.95) - 1], n: s.length };
};

const results = [];
for (const c of selected) {
  const first = once(c, false);
  if (first.status !== 0 && first.status !== 1) {
    results.push({ ...c, skipped: `exit ${first.status}: ${first.out}` });
    console.error(`skip  ${c.cmd.padEnd(9)} ${c.doc.padEnd(18)} exit ${first.status}: ${first.out}`);
    continue;
  }
  once(c, false);
  const warm = [], cold = [];
  for (let i = 0; i < RUNS; i++) warm.push(once(c, false).ms);
  for (let i = 0; i < COLD; i++) cold.push(once(c, true).ms);
  const row = { ...c, exit: first.status, warm: stats(warm), cold: stats(cold) };
  results.push(row);
  console.error(`${c.cmd.padEnd(9)} ${c.doc.padEnd(18)} warm ${row.warm.median.toFixed(0).padStart(5)} ms (p95 ${row.warm.p95.toFixed(0)})  cold ${row.cold.median.toFixed(0).padStart(5)} ms (p95 ${row.cold.p95.toFixed(0)})${first.status ? "  [exit 1]" : ""}`);
}
rmSync(tmp, { recursive: true, force: true });

const meta = { label: LABEL, entry: ENTRY.slice(ROOT.length + 1), node: process.version, cpu: cpus()[0]?.model ?? "?", platform: `${process.platform}-${process.arch}`, runs: RUNS, coldRuns: COLD, date: new Date().toISOString().slice(0, 10) };
const fmt = (n) => n.toFixed(0);
const md = [
  `${LABEL ? `**${LABEL}** · ` : ""}${meta.entry} · Node ${meta.node} · ${meta.cpu} · ${meta.platform} · ${RUNS} warm / ${COLD} cold runs · ${meta.date}`,
  "",
  "| command | document | warm median ms | warm p95 ms | cold median ms | cold p95 ms |",
  "|---|---|---:|---:|---:|---:|",
  ...results.map((r) => r.skipped
    ? `| ${r.cmd} | ${r.doc} | — | — | — | — |`
    : `| ${r.cmd} | ${r.doc} | ${fmt(r.warm.median)} | ${fmt(r.warm.p95)} | ${fmt(r.cold.median)} | ${fmt(r.cold.p95)} |`),
].join("\n");
console.log(md);
const jsonOut = opt("json", "");
if (jsonOut) writeFileSync(resolve(jsonOut), JSON.stringify({ meta, results }, null, 2) + "\n");
const mdOut = opt("md", "");
if (mdOut) writeFileSync(resolve(mdOut), md + "\n");
