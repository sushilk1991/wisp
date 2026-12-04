/**
 * wisp CLI (SPEC §10). Every command supports --json (one JSON object on
 * stdout). Exit codes: 0 ok, 1 errors/failed expectations, 2 usage.
 * Errors always carry code, path, message, hint.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { BoneInfo, ComponentDef, Constraint, ConstraintInfo, CoreApi, Diagnostic, DisplayList, Layer, WispDoc, WispInstance } from "../core/types.ts";
import { parse, lint, createInstance } from "../core/index.ts";
import { getInstanceSubtrees, type InstanceSubtreeInfo } from "../core/instance.ts";
import { childNodes } from "../core/props.ts";
import { flattenPoints, resolveDocSkins, weightsFromShares } from "../core/rig.ts";
import { MAX_PATH_SEGS_PER_SHAPE } from "../core/limits.ts";
import { lintInvisible } from "./lint214.ts";
import { checkInputDrive, checkTriggerFire } from "./inputs.ts";
import { RasterLimitError, checkRasterSize, MAX_RASTER_DIM, MAX_RASTER_PIXELS } from "./raster-limits.ts";
import { CliError, diag, usage, readText, type Write } from "./common.ts";
import { readSimScript, runSim, printSim, drawnIds } from "./sim.ts";
import type { RecordSimScript } from "./record.ts";
// Everything heavy is imported where it is used: the canvas binding (render, sheet,
// diff, record, sim snapshots), the MCP SDK, the font and SVG parsers, Vite and the
// schema tables. `validate`, `lint`, `sim` and `check` never load them; a test walks
// the bundle's static import graph to keep it that way (test/cli/bundle.test.ts).
const raster = () => import("./raster.ts");
const canvasLib = () => import("@napi-rs/canvas");
const boneOverlay = () => import("../canvas/bones.ts");

declare const __WISP_VERSION__: string | undefined;

function packageVersion(): string {
  if (typeof __WISP_VERSION__ !== "undefined") return __WISP_VERSION__;
  const manifest = readFileSync(new URL("../../package.json", import.meta.url), "utf8");
  return (JSON.parse(manifest) as { version: string }).version;
}

const CORE: CoreApi = { parse, lint, createInstance };
async function loadCore(): Promise<CoreApi> {
  return CORE;
}

interface Args { positional: string[]; flags: Map<string, string[]>; json: boolean }
/** Every command `run` dispatches; test/cli/docs-commands.test.ts checks documented usage against it. */
export const COMMANDS = ["check", "validate", "lint", "inspect", "describe", "render", "sheet", "sim", "export", "record", "import-svg", "import", "import-lottie", "new", "schema", "typegen", "diff", "text", "font", "dev", "mcp", "install-skill", "skill", "version", "help"] as const;
export const VALUE_FLAGS = new Set(["o", "out", "scale", "state", "set", "pointer", "t", "seed", "clip", "layer", "component", "frames", "cols", "script", "port", "search", "compare", "tolerance", "html", "fps", "dir", "font", "size", "id", "fill", "align", "x", "y", "letter-spacing", "name", "file", "chars", "range", "subsetter", "sheet", "background", "kind", "palette", "skin", "report", "animation"]);
export const BOOL_FLAGS = new Set(["json", "states", "check-continuity", "help", "h", "version", "animatable", "show-pointer", "dry-run", "yes", "force", "no-snapshots", "single-path", "from-doc", "why-awake", "watch", "strict", "bones"]);

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string[]>();
  const push = (k: string, v: string) => flags.set(k, [...(flags.get(k) ?? []), v]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("-") && a !== "-") {
      const eq = a.indexOf("=");
      const name = a.replace(/^--?/, "").split("=")[0]!;
      if (BOOL_FLAGS.has(name)) { push(name, "true"); continue; }
      if (!VALUE_FLAGS.has(name)) throw usage(`unknown flag --${name}`, "run `wisp --help` for the command list");
      const v = eq >= 0 ? a.slice(eq + 1) : argv[++i];
      if (v === undefined) throw usage(`flag --${name} needs a value`, `pass --${name} <value>`);
      push(name === "o" ? "out" : name, v);
    } else positional.push(a);
  }
  return { positional, flags, json: flags.has("json") };
}
const flag = (a: Args, name: string) => a.flags.get(name)?.[0];
const flagNum = (a: Args, name: string, d: number): number => {
  const v = flag(a, name); if (v === undefined) return d;
  const n = Number(v); if (!Number.isFinite(n)) throw usage(`--${name} must be a number, got "${v}"`, `pass --${name} <number>`);
  return n;
};

function readDocRaw(file: string, source = readText(file)): WispDoc {
  try { return JSON.parse(source) as WispDoc; }
  catch (e) { throw new CliError(diag("E100", file, `not valid JSON: ${(e as Error).message}`, "fix the JSON syntax, then run `wisp validate`")); }
}
async function parseDoc(file: string): Promise<{ core: CoreApi; doc: WispDoc }> {
  const core = await loadCore();
  const res = core.parse(readText(file));
  const errors = res.diagnostics.filter((d) => d.severity === "error");
  if (!res.doc || errors.length) {
    throw new CliError(res.diagnostics[0] ?? diag("E100", file, "document did not parse", "run `wisp validate` for details"));
  }
  return { core, doc: res.doc };
}

function printDiags(write: Write, json: boolean, command: string, diags: Diagnostic[], extra: Record<string, unknown> = {}): number {
  const hasError = diags.some((d) => d.severity === "error");
  if (json) {
    write(JSON.stringify({ ok: !hasError, command, diagnostics: diags, ...extra }));
  } else if (!diags.length) {
    write("ok");
  } else {
    for (const d of diags) {
      write(`${d.code} ${d.path || "(root)"}: ${d.message}`);
      if (d.hint) write(`  hint: ${d.hint}`);
    }
  }
  return hasError ? 1 : 0;
}

interface HeldState { layer: string; state: string }
/**
 * Build a document in which every `--state layer=state` layer is pinned: it keeps
 * only that state and no transitions, which is exactly how `sheet --states` holds a
 * row. Forcing the state on a live instance is not enough — an exit `when` such as
 * `!pressing` re-routes the layer on the next step, so a `--t 0.3` render silently
 * showed the rest pose (FINDINGS.md #6).
 */
function holdStates(doc: WispDoc, specs: string[]): { doc: WispDoc; held: HeldState[] } {
  if (!specs.length) return { doc, held: [] };
  const machine = doc.machine;
  if (!machine?.layers.length) throw new CliError(diag("E142", "/machine", "--state needs a document with machine layers", "add a machine, or drop --state"));
  const pinned = new Map<string, string>();
  const held: HeldState[] = [];
  for (const spec of specs) {
    const i = spec.indexOf("=");
    if (i <= 0) throw usage(`--state expects layer=state, got "${spec}"`, "pass e.g. --state mood=cry");
    const layerName = spec.slice(0, i), stateName = spec.slice(i + 1);
    const layer = machine.layers.find((l) => l.name === layerName);
    if (!layer) throw new CliError(diag("E142", "/machine/layers", `unknown layer "${layerName}"`, `layers: ${machine.layers.map((l) => l.name).join(", ")}`));
    if (!layer.states[stateName]) throw new CliError(diag("E141", `/machine/layers/${layerName}/states`, `layer "${layerName}" has no state "${stateName}"`, `states: ${Object.keys(layer.states).join(", ")}`));
    pinned.set(layerName, stateName);
    held.push({ layer: layerName, state: stateName });
  }
  const layers = machine.layers.map((l) => {
    const state = pinned.get(l.name);
    if (!state) return l;
    return { ...l, initial: state, states: { [state]: l.states[state]! }, transitions: [] };
  });
  return { doc: { ...doc, machine: { ...machine, layers } }, held };
}
const heldNote = (held: HeldState[]) =>
  `note: holding ${held.map((h) => `${h.layer}=${h.state}`).join(", ")} — that layer's transitions are disabled, as with sheet --states`;

/** `--set` inputs and the static `--pointer`; state forcing happens in the document (holdStates). */
function applyCommon(inst: WispInstance, args: Args): void {
  const inputDefs = inst.doc.machine?.inputs;
  for (const s of args.flags.get("set") ?? []) {
    const i = s.indexOf("=");
    if (i <= 0) throw usage(`--set expects name=value, got "${s}"`, "pass e.g. --set energy=0.8");
    const name = s.slice(0, i), raw = s.slice(i + 1);
    const def = inputDefs && Object.prototype.hasOwnProperty.call(inputDefs, name) ? inputDefs[name] : undefined;
    if (def?.type === "string") {
      inst.setInput(name, raw);
      continue;
    }
    const v: number | boolean = raw === "true" ? true : raw === "false" ? false : Number(raw);
    if (typeof v === "number" && !Number.isFinite(v)) {
      throw usage(`--set ${name}: value must be a number or boolean`, "inputs are number/bool/string/trigger");
    }
    const problem = checkInputDrive(inst.doc, name, v);
    if (problem) throw new CliError(problem);
    inst.setInput(name, v);
  }
  const p = flag(args, "pointer");
  if (p) {
    const [x, y] = p.split(",").map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw usage(`--pointer expects x,y, got "${p}"`, "pass e.g. --pointer 300,200");
    inst.pointerMove(x!, y!);
  }
}
/** Advance in fixed 1/60 steps (errata 0.1.1 §10). advance(0) when t=0. */
function advanceSeconds(inst: WispInstance, t: number): void {
  const n = Math.round(t * 60);
  if (n <= 0) { inst.advance(0); return; }
  for (let i = 0; i < n; i++) inst.advance(1 / 60);
}

const HELP = `wisp <command> <file> [options]   (--json everywhere; exit 0 ok, 1 errors, 2 usage)
  check <file> [--script s.json]... [--sheet out.png] [--strict] [--watch]
                                      the whole rule: validate + lint + every sim script (continuity on) + sheet
  validate <file>                     schema + semantic errors
  lint <file>                         motion-quality findings
  inspect <file> [--state l=s] [--t s] [--pointer x,y] [--set n=v]... [--why-awake] [--skin pathId]
  describe <file>                     plain-language summary + Mermaid diagrams
  render <file> -o out.png [--scale n] [--state l=s]... [--set n=v]... [--pointer x,y] [--t s] [--seed n] [--bones] [--compare base.png] [--tolerance 0.01]
  sheet <file> -o out.png (--clip name | --states | --layer name) [--frames n] [--cols n] [--scale n] [--set n=v]... [--pointer x,y] [--bones]
                                      --bones draws every bone over the picture, from its pivot to its tip
  sim <file> --script s.json [--check-continuity] [--out dir] [--force] [--no-snapshots]
  export <file> --html out.html       self-contained HTML file
  record <file> --script s.json -o out.mp4|out.gif|out.webm|out.mov|frames/ [--background <#rrggbb|transparent>] [--scale n] [--fps 30|60] [--show-pointer]
                                      WebM, ProRes 4444 MOV, and PNG sequences preserve alpha. MP4 and GIF composite transparency over white.
  schema [type] [--search text] [--animatable]   queryable authoring schema
  typegen <file> -o bindings.d.ts     TypeScript declarations for a document
  diff <a> <b> [-o diff.png] [--scale n]  semantic diff (exit 1 when different)
  text "<string>" --font f.ttf --size px [--id name] [--fill color] [--align left|center|right] [--x n --y n] [--letter-spacing n] [--single-path] [-o out.json]
  font embed <doc> --name n --file f.ttf [--chars "…" | --from-doc] [--range ascii|latin1|digits] [--subsetter builtin|fonttools]   subset a TrueType font for the 0.2 text preview
  import-svg in.svg -o out.wisp.json
  import lottie in.json|in.lottie -o out.wisp.json [--report report.json] [--animation id]
                                      alias: import-lottie
  new <name> [--kind character|icon|scene] [--palette fresh|calm|warm|berry|night] [-o out.wisp.json]
                                      a finished-looking, working starter and its sim script (no --kind: the smallest skeleton)
  dev <file> [--port n]               open Wisp Studio on a document with live reload
  mcp                                 start Model Context Protocol server (stdio)
  version, --version                  print the Wisp package version
  install-skill [--dir path] [--dry-run] [--yes]   install the Wisp authoring skill (dry-run by default)
  skill [authoring|cookbook|format|spec|rigging]   print the agent authoring guide, or one of the longer documents`;

const FONT_HELP = `wisp font embed <doc> --name <name> --file <font.ttf> [--chars "…" | --from-doc] [--range ascii|latin1|digits]
  --name <name>    Font key in the document's fonts map.
  --file <path>    Static TrueType font with glyf outlines.
  --chars <text>   Include these literal characters.
  --range <name>   Include a preset range: ascii, latin1, or digits.
  --from-doc       Default (when neither --chars nor --range is given). Collect literals from text nodes using this font.
                   Numeric templates also include digits 0-9 and + - . e.
  --subsetter <s>  builtin (default: pure TypeScript, no dependencies) or fonttools (shells out to pyftsubset).
  --json           Print the result as JSON.

Keeps glyph 0, the requested glyphs and the components of composite glyphs, rebuilds glyf, loca, hmtx,
cmap (format 4, format 12 outside the BMP) and a filtered kern, and drops hinting and layout tables.
Reports the embedded size and glyph count. Updates the font data in the document in place.`;

export async function run(argv: string[], write: Write = (s) => console.log(s)): Promise<number> {
  let args: Args;
  try { args = parseArgs(argv); }
  catch (e) { return reportError(write, argv.includes("--json"), e); }
  const [command, file] = args.positional;
  const cmd = args.flags.has("version") ? "version" : command;
  if (args.flags.has("help") || args.flags.has("h")) {
    const help = cmd === "font" ? FONT_HELP : HELP;
    if (args.json) write(JSON.stringify({ ok: true, command: "help", help })); else write(help);
    return 0;
  }
  try {
    switch (cmd) {
      case undefined: case "--help": case "help":
        if (args.json) write(JSON.stringify({ ok: true, command: "help", help: HELP })); else write(HELP);
        return cmd === undefined ? 2 : 0;
      case "check": needFile(cmd, file); return await checkCmd(file!, args, write);
      case "validate": {
        needFile(cmd, file);
        const core = await loadCore();
        const res = core.parse(readText(file!));
        return printDiags(write, args.json, cmd, res.diagnostics);
      }
      case "lint": {
        needFile(cmd, file);
        const { core, doc } = await parseDoc(file!);
        const { makeStarterLint } = await import("./starter-lint.ts");
        return printDiags(write, args.json, cmd, [...core.lint(doc), ...lintInvisible(doc), ...makeStarterLint(core.parse)(doc)]);
      }
      case "inspect": needFile(cmd, file); return await inspect(file!, args, write);
      case "describe": needFile(cmd, file); return describe(file!, args, write);
      case "render": needFile(cmd, file); return await render(file!, args, write);
      case "sheet": needFile(cmd, file); return await sheet(file!, args, write);
      case "sim": needFile(cmd, file); return await sim(file!, args, write);
      case "export": needFile(cmd, file); return await exportCmd(file!, args, write);
      case "record": needFile(cmd, file); return await recordCmd(file!, args, write);
      case "import-svg": needFile(cmd, file); return await importSvgCmd(file!, args, write);
      case "import": case "import-lottie": {
        const nested = cmd === "import";
        const input = nested ? args.positional[2] : file;
        const out = flag(args, "out");
        if ((nested && file !== "lottie") || !input || !out || args.positional.length !== (nested ? 3 : 2)) {
          throw usage("expected import lottie <file> -o <output>", "run `wisp import lottie --help` for usage");
        }
        return (await import("./import-lottie.ts")).importLottieFile(input, out, flag(args, "report"), args.json, write, flag(args, "animation"));
      }
      case "new": return await newCmd(file, args, write);
      case "schema": return await schemaCmd(file, args, write);
      case "typegen": needFile(cmd, file); return await typegenCmd(file!, args, write);
      case "diff": needFile(cmd, file); return await diffCmd(file!, args, write);
      case "text": return await textCmd(file, args, write);
      case "font": return await fontCmd(file, args, write);
      case "dev": needFile(cmd, file); return await (await import("./dev.ts")).runDevCommand(file!, { port: flagNum(args, "port", 5173) }, write, args.json);
      case "mcp": await (await import("../mcp/server.ts")).startWispMcpStdio(process.cwd(), run, packageVersion()); return 0;
      case "version": {
        const version = packageVersion();
        write(args.json ? JSON.stringify({ ok: true, command: "version", version }) : version);
        return 0;
      }
      case "install-skill": return await installSkillCmd(args, write);
      case "skill": return skillCmd(file, args, write);
      default:
        throw usage(`unknown command "${cmd}"`, "run `wisp --help` for the command list");
    }
  } catch (e) {
    return reportError(write, args.json, e);
  }
}
function needFile(cmd: string, file: string | undefined): void {
  if (!file) throw usage(`wisp ${cmd} needs a file`, `pass e.g. wisp ${cmd} examples/hello/ball.wisp.json`);
}
function reportError(write: Write, json: boolean, e: unknown): number {
  if (e instanceof RasterLimitError) {
    const d = diag("LIMIT", "", e.message, e.hint);
    if (json) write(JSON.stringify({ ok: false, diagnostics: [d] }));
    else { write(`${d.code}: ${d.message}`); write(`  hint: ${d.hint}`); }
    return 1;
  }
  if (e instanceof CliError) {
    if (json) write(JSON.stringify({ ok: false, diagnostics: [e.diag] }));
    else { write(`${e.diag.code} ${e.diag.path || "(root)"}: ${e.diag.message}`); if (e.diag.hint) write(`  hint: ${e.diag.hint}`); }
    return e.exit;
  }
  const d = diag("INTERNAL", "", (e as Error)?.message ?? String(e), "report this with the command you ran");
  if (json) write(JSON.stringify({ ok: false, diagnostics: [d] })); else write(`INTERNAL: ${d.message}`);
  return 1;
}

// ───────────────────────── commands ─────────────────────────

function outFlag(args: Args, cmd: string): string {
  const o = flag(args, "out");
  if (!o) throw usage(`wisp ${cmd} needs -o <output>`, `pass e.g. -o /tmp/out.png`);
  return outPath(o);
}
/** An output path whose folder exists: `-o out/states.png` works in a fresh checkout. */
function outPath(o: string): string {
  try { mkdirSync(dirname(resolve(o)), { recursive: true }); }
  catch (e) { throw new CliError(diag("E100", o, `cannot create the folder for "${o}": ${(e as Error).message}`, "pass an output path in a writable folder")); }
  return o;
}

async function checkCmd(file: string, args: Args, write: Write): Promise<number> {
  const { runCheck, printCheck, watchCheck } = await import("./check.ts");
  const core = await loadCore();
  const opts = { scripts: args.flags.get("script"), sheet: flag(args, "sheet"), strict: args.flags.has("strict") };
  const { makeStarterLint } = await import("./starter-lint.ts");
  const lintStarter = makeStarterLint(core.parse);
  const deps = {
    core,
    extraLint: (doc: WispDoc) => [...lintInvisible(doc), ...lintStarter(doc)],
    // A states sheet when the document has layers; otherwise a strip of its first clip.
    sheet: async (docFile: string, out: string) => {
      const { doc } = await parseDoc(docFile);
      const flags = new Map<string, string[]>([["out", [out]], ["json", ["true"]]]);
      if (doc.machine?.layers.length) flags.set("states", ["true"]);
      else if (Object.keys(doc.clips ?? {}).length) flags.set("clip", [Object.keys(doc.clips!)[0]!]);
      else flags.set("states", ["true"]);
      const lines: string[] = [];
      await sheet(docFile, { positional: ["sheet", docFile], flags, json: true }, (l) => lines.push(l));
      return JSON.parse(lines.at(-1) ?? "{}") as Record<string, unknown>;
    },
  };
  if (args.flags.has("watch")) { await watchCheck(file, opts, deps, write, args.json); return 0; }
  const r = await runCheck(file, opts, deps);
  if (args.json) write(JSON.stringify(r));
  else printCheck(write, r);
  return r.ok ? 0 : 1;
}

async function render(file: string, args: Args, write: Write): Promise<number> {
  const out = outFlag(args, "render");
  const { core, doc } = await parseDoc(file);
  const { doc: heldDoc, held } = holdStates(doc, args.flags.get("state") ?? []);
  const inst = core.createInstance(heldDoc, { seed: flagNum(args, "seed", 1) });
  applyCommon(inst, args);
  advanceSeconds(inst, flagNum(args, "t", 0));
  const list = inst.displayList();
  const scale = flagNum(args, "scale", 1);
  const { renderToCanvas, encodePng } = await raster();
  const canvas = renderToCanvas(list, { scale });
  if (args.flags.has("bones")) {
    const { drawBones } = await boneOverlay();
    drawBones(canvas.getContext("2d") as never, inst.bones?.() ?? [], [scale, 0, 0, scale, 0, 0], { unit: Math.max(1, scale), constraints: inst.constraints?.() });
  }
  writeFileSync(out, encodePng(canvas));
  const heldOut = held.length ? { held } : {};

  const comparePath = flag(args, "compare");
  if (!comparePath) {
    if (args.json) write(JSON.stringify({ ok: true, command: "render", output: out, width: canvas.width, height: canvas.height, states: inst.states(), ...heldOut }));
    else {
      write(`wrote ${out} (${canvas.width}×${canvas.height})`);
      if (held.length) write(heldNote(held));
    }
    return 0;
  }
  const tolerance = flagNum(args, "tolerance", 0.01);
  const result = await compareWithBaseline(canvas, comparePath);
  const pass = result.ratio <= tolerance;
  const diags: Diagnostic[] = pass ? [] : [diag("COMPARE", comparePath,
    `pixel difference ${(result.ratio * 100).toFixed(2)}% exceeds tolerance ${(tolerance * 100).toFixed(2)}%${result.note ? ` (${result.note})` : ""}`,
    "look at both PNGs; update the baseline if the change is intended")];
  if (args.json) write(JSON.stringify({ ok: pass, command: "render", output: out, width: canvas.width, height: canvas.height, states: inst.states(), ...heldOut, compare: { baseline: comparePath, diffRatio: result.ratio, diffPixels: result.diffPixels, totalPixels: result.totalPixels, tolerance, pass }, diagnostics: diags }));
  else {
    write(`wrote ${out} (${canvas.width}×${canvas.height})`);
    if (held.length) write(heldNote(held));
    write(`compare ${comparePath}: diff ${(result.ratio * 100).toFixed(2)}% of pixels (tolerance ${(tolerance * 100).toFixed(2)}%) — ${pass ? "PASS" : "FAIL"}`);
    for (const d of diags) { write(`${d.code} ${d.path}: ${d.message}`); if (d.hint) write(`  hint: ${d.hint}`); }
  }
  return pass ? 0 : 1;
}

/** Pixel difference ratio vs a baseline PNG. A pixel differs when any channel differs by > 8/255. */
async function compareWithBaseline(canvas: import("@napi-rs/canvas").Canvas, baselinePath: string): Promise<{ ratio: number; diffPixels: number; totalPixels: number; note?: string }> {
  const { createCanvas, loadImage } = await canvasLib();
  let img: Awaited<ReturnType<typeof loadImage>>;
  try { img = await loadImage(readFileSync(baselinePath)); }
  catch { throw new CliError(diag("E100", baselinePath, `cannot read baseline PNG "${baselinePath}"`, "render or copy a baseline there first")); }
  const totalPixels = canvas.width * canvas.height;
  if (img.width !== canvas.width || img.height !== canvas.height) {
    return { ratio: 1, diffPixels: totalPixels, totalPixels, note: `size ${img.width}×${img.height} != ${canvas.width}×${canvas.height}` };
  }
  const base = createCanvas(canvas.width, canvas.height);
  const bctx = base.getContext("2d");
  bctx.drawImage(img as never, 0, 0);
  const a = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  const b = bctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i]! - b[i]!) > 8 || Math.abs(a[i + 1]! - b[i + 1]!) > 8 || Math.abs(a[i + 2]! - b[i + 2]!) > 8 || Math.abs(a[i + 3]! - b[i + 3]!) > 8) diff++;
  }
  return { ratio: totalPixels ? diff / totalPixels : 0, diffPixels: diff, totalPixels };
}

interface Frame { label: string; list: DisplayList; row?: string; bones?: BoneInfo[]; constraints?: ConstraintInfo[] }
interface SheetNote { row: string; state: string; exitedAt: number; to: string; via: string; note: string }
function buildStandaloneComponentDoc(doc: WispDoc, compName: string, core: CoreApi): WispDoc {
  const comp = doc.components && Object.prototype.hasOwnProperty.call(doc.components, compName)
    ? doc.components[compName]
    : undefined;
  if (!comp) {
    throw new CliError(
      diag(
        "E190",
        `/components/${compName}`,
        `unknown component "${compName}"`,
        `defined components: ${Object.keys(doc.components ?? {}).join(", ") || "(none)"}`,
      ),
    );
  }
  // Measure component's natural bounds at rest so origin-centered components render centered instead of clipped
  const probeDoc: WispDoc = {
    wisp: "0.1",
    name: `${doc.name}:${compName}`,
    artboard: { width: doc.artboard.width, height: doc.artboard.height, background: doc.artboard.background ?? null },
    ...(doc.palette ? { palette: doc.palette } : {}),
    ...(doc.fonts ? { fonts: doc.fonts } : {}),
    ...(doc.components ? { components: doc.components } : {}),
    nodes: comp.nodes,
    ...(comp.poses ? { poses: comp.poses } : {}),
    ...(comp.clips ? { clips: comp.clips } : {}),
    ...(comp.machine ? { machine: comp.machine } : {}),
    ...(comp.bindings ? { bindings: comp.bindings } : {}),
  };
  const probeInst = core.createInstance(probeDoc, { seed: 1 });
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of comp.nodes) {
    const b = probeInst.worldBounds(n.id);
    if (!b) continue;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  const hasBounds = Number.isFinite(minX) && Number.isFinite(maxX) && maxX >= minX && maxY >= minY;
  const pad = 28;
  const w = hasBounds ? Math.max(120, Math.ceil((maxX - minX) + pad * 2)) : Math.min(240, doc.artboard.width);
  const h = hasBounds ? Math.max(120, Math.ceil((maxY - minY) + pad * 2)) : Math.min(240, doc.artboard.height);
  const cx = hasBounds ? (minX + maxX) * 0.5 : 0;
  const cy = hasBounds ? (minY + maxY) * 0.5 : 0;
  const wrappedNodes: WispDoc["nodes"] = hasBounds
    ? [{ id: "__wisp_component_view__", type: "group", x: w * 0.5 - cx, y: h * 0.5 - cy, children: comp.nodes }]
    : comp.nodes;

  return {
    ...probeDoc,
    artboard: { width: w, height: h, background: doc.artboard.background ?? null },
    nodes: wrappedNodes,
  };
}

async function sheet(file: string, args: Args, write: Write): Promise<number> {
  const out = outFlag(args, "sheet");
  const clipName = flag(args, "clip");
  const layerName = flag(args, "layer");
  const compName = flag(args, "component");
  const statesMode = args.flags.has("states");
  if (!clipName && !layerName && !statesMode && !compName) {
    throw usage("sheet needs --clip, --states, --layer or --component", "pass one of --clip <name>, --states, --layer <name>, --component <name>");
  }
  const { core, doc: parsedDoc } = await parseDoc(file);
  const doc = compName ? buildStandaloneComponentDoc(parsedDoc, compName, core) : parsedDoc;
  const { doc: baseDoc, held } = holdStates(doc, args.flags.get("state") ?? []);
  const pinnedLayer = new Map(held.map((h) => [h.layer, h.state]));
  const framesN = Math.max(1, Math.round(flagNum(args, "frames", 5)));
  const seed = flagNum(args, "seed", 1);
  const requestedScale = flag(args, "scale") === undefined ? undefined : flagNum(args, "scale", 1);
  if (requestedScale !== undefined && requestedScale <= 0) throw usage("--scale must be positive", "pass a positive raster scale");
  const maxCols = Math.max(1, Math.round(flagNum(args, "cols", framesN)));
  const bar = 22, noteBar = 20, pad = 8;
  // A sheet is read, so it is sized to be read: rows are scaled to fit a sensible
  // width by default (a 390×844 phone screen at 5 columns is 1:1 only at 0.75).
  // An explicit --scale is honoured exactly and the raster caps decide.
  const SHEET_TARGET_WIDTH = 1600;
  const cols = Math.min(maxCols, framesN);
  const geom = (scale: number, rows: number, notes = 0) => {
    const cw = Math.max(1, Math.round(doc.artboard.width * scale));
    const ch = Math.max(1, Math.round(doc.artboard.height * scale));
    return {
      cw, ch, scale,
      width: cols * (cw + pad) + pad,
      height: rows * (ch + bar + pad) + pad + notes * (noteBar + pad),
    };
  };
  const fitScale = (rows: number, notes: number, ignoreRequest = false): number => {
    if (requestedScale !== undefined && !ignoreRequest) return requestedScale;
    const byWidth = (SHEET_TARGET_WIDTH - pad - cols * pad) / Math.max(1, cols * doc.artboard.width);
    const fixedHeight = pad + notes * (noteBar + pad) + rows * (bar + pad);
    const byHeight = (MAX_RASTER_DIM - fixedHeight) / Math.max(1, rows * doc.artboard.height);
    const byPixels = Math.sqrt(MAX_RASTER_PIXELS / Math.max(1, cols * doc.artboard.width * rows * doc.artboard.height));
    const s = Math.min(1, byWidth, byHeight, byPixels);
    return Math.max(0.02, Math.floor(s * 100) / 100);
  };
  const limitHint = (rows: number, notes: number) => {
    const base = "lower --scale, use --cols <n> to wrap the rows, or sheet one layer at a time: --layer <name> with --set <input>=<value> so the strip is where that layer's states live";
    // What would fit? Say it, so the next command is not a guess.
    const fits = fitScale(rows, notes, true);
    const g = geom(fits, rows, notes);
    return `${base} (this grid fits at --scale ${fits} → ${g.width}×${g.height})`;
  };
  let expectedRows = 0;
  const frames: Frame[] = [];
  const wantBones = args.flags.has("bones");

  // Sample a state with normal advance steps (oscillators, emitters and
  // springs all show). skipZero samples just after entry, at
  // window*(i+1)/n; otherwise from t=0 at window*i/n (clip sheets).
  const sheetNotes: SheetNote[] = [];
  const transitionVia = (layer: string, from: string, to: string): string => {
    const l = doc.machine?.layers.find((x) => x.name === layer);
    const t = (l?.transitions ?? []).find((tr) => tr.to === to && (tr.from === "*" || tr.from === from || (Array.isArray(tr.from) && tr.from.includes(from))));
    if (!t) return "a transition";
    if (t.when) return `when "${t.when}"`;
    if (t.onDone) return "onDone";
    if (t.after !== undefined) return `after ${JSON.stringify(t.after)}s`;
    return "a transition";
  };
  const sampleState = (layer: string, state: string, window: number, labelPrefix: string, skipZero: boolean) => {
    const pinned = pinnedLayer.get(layer);
    if (pinned !== undefined && pinned !== state) {
      throw usage(`--state ${layer}=${pinned} conflicts with the sheet row ${layer}=${state}`, `drop --state ${layer}=… (a row holds one state) or sheet another layer`);
    }
    const cols0 = Math.min(maxCols, framesN);
    expectedRows += Math.ceil(framesN / cols0);
    const machine = baseDoc.machine!;
    const sampleDoc = {
      ...baseDoc,
      machine: {
        ...machine,
        layers: machine.layers.map((target) => target.name === layer
          ? { ...target, initial: state, states: { [state]: target.states[state]! }, transitions: [] }
          : target),
      },
    };
    const inst = core.createInstance(sampleDoc, { seed });
    applyCommon(inst, args);
    // Probe live playback for the exit diagnostic, independently of the held frames.
    const live = clipName ? core.createInstance(baseDoc, { seed }) : undefined;
    let exitNoted = false;
    if (live) {
      applyCommon(live, args);
      live.forceState(layer, state);
      const t0 = live.time;
      live.on("statechange", (e) => {
        if (e.type !== "statechange" || e.layer !== layer || e.from !== state || exitNoted) return;
        exitNoted = true;
        const at = Math.round((e.time - t0) * 100) / 100;
        const via = transitionVia(layer, state, e.to);
        sheetNotes.push({
          row: labelPrefix, state, exitedAt: at, to: e.to, via,
          note: `state ${labelPrefix} exited at t=${at.toFixed(2)} via ${via} (to ${e.to}) in live playback; sheet holds ${state}`,
        });
      });
    }
    let frame = 0;
    for (let i = 0; i < framesN; i++) {
      const t = skipZero ? (window * (i + 1)) / framesN : (window * i) / framesN;
      const targetFrame = Math.round(t * 60);
      const elapsed = (targetFrame - frame) / 60;
      advanceSeconds(inst, elapsed);
      if (live && !exitNoted) advanceSeconds(live, elapsed);
      frame = targetFrame;
      frames.push({ label: `${labelPrefix} t=${t.toFixed(2)}`, list: inst.displayList(), row: labelPrefix, ...(wantBones ? { bones: inst.bones?.() ?? [], constraints: inst.constraints?.() } : {}) });
    }
  };
  const stateWindow = (layer: Layer, state: string): number => {
    const st = layer.states[state]!;
    const durs = [st.clip, ...(st.blend?.clips.map((c) => c.clip) ?? [])]
      .map((c) => (c ? doc.clips?.[c]?.duration : undefined)).filter((d): d is number => !!d);
    return durs.length ? Math.min(Math.min(...durs), 2) : 1;
  };

  if (clipName) {
    const clip = doc.clips?.[clipName];
    if (!clip) throw new CliError(diag("E140", `/clips/${clipName}`, `unknown clip "${clipName}"`, `defined clips: ${Object.keys(doc.clips ?? {}).join(", ") || "(none)"}`));
    let found: [string, string] | null = null;
    for (const l of doc.machine?.layers ?? []) for (const [sn, s] of Object.entries(l.states)) {
      if (s.clip === clipName || s.blend?.clips.some((c) => c.clip === clipName)) { found = [l.name, sn]; break; }
    }
    if (!found) throw new CliError(diag("E140", `/clips/${clipName}`, `clip "${clipName}" is not used by any state, so it cannot be played`, "attach the clip to a state, or use --states"));
    sampleState(found[0], found[1], clip.duration, clipName, false);
  } else if (layerName) {
    const layer = doc.machine?.layers.find((l) => l.name === layerName);
    if (!layer) throw new CliError(diag("E142", "/machine/layers", `unknown layer "${layerName}"`, `layers: ${(doc.machine?.layers ?? []).map((l) => l.name).join(", ") || "(none)"}`));
    for (const sn of Object.keys(layer.states)) sampleState(layer.name, sn, stateWindow(layer, sn), `${layer.name}=${sn}`, true);
  } else {
    for (const layer of doc.machine?.layers ?? []) {
      for (const sn of Object.keys(layer.states)) sampleState(layer.name, sn, stateWindow(layer, sn), `${layer.name}=${sn}`, true);
    }
    if (!frames.length && compName) {
      // Static component with no machine/layers: render its frames directly
      const inst = core.createInstance(baseDoc, { seed });
      applyCommon(inst, args);
      const count = flag(args, "frames") !== undefined ? framesN : 1;
      let frame = 0;
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : i / Math.max(1, count - 1);
        const targetFrame = Math.round(t * 60);
        advanceSeconds(inst, (targetFrame - frame) / 60);
        frame = targetFrame;
        frames.push({ label: `${compName} t=${t.toFixed(2)}`, list: inst.displayList(), row: compName, ...(wantBones ? { bones: inst.bones?.() ?? [], constraints: inst.constraints?.() } : {}) });
      }
      expectedRows += 1;
    }
    if (!frames.length) throw new CliError(diag("E142", "/machine", "document has no machine/layers to sheet", "add a machine, or use --clip"));
  }

  const rows: Frame[][] = [];
  for (const frame of frames) {
    const last = rows.at(-1);
    if (last && last.length < cols && last[0]?.row === frame.row) last.push(frame);
    else rows.push([frame]);
  }
  const scale = fitScale(rows.length, sheetNotes.length);
  const size = geom(scale, rows.length, sheetNotes.length);
  checkRasterSize(size.width, size.height, limitHint(rows.length, sheetNotes.length));
  const { cw, ch } = size;
  const { createCanvas } = await canvasLib();
  const { renderToCanvas, encodePng } = await raster();
  const drawBones = wantBones ? (await boneOverlay()).drawBones : null;
  const canvas = createCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#767676"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  {
    let y = pad;
    for (const [r, rowFrames] of rows.entries()) {
      rowFrames.forEach((f, ci) => {
        const x = pad + ci * (cw + pad);
        const cell = renderToCanvas(f.list, { scale });
        if (drawBones && f.bones) drawBones(cell.getContext("2d") as never, f.bones, [scale, 0, 0, scale, 0, 0], { labels: scale >= 0.75, constraints: f.constraints });
        ctx.drawImage(cell as never, x, y);
        ctx.fillStyle = "#222222"; ctx.fillRect(x, y + ch, cw, bar);
        ctx.fillStyle = "#ffffff"; ctx.font = "13px sans-serif"; ctx.textBaseline = "middle";
        ctx.fillText(f.label, x + 6, y + ch + bar / 2 + 1, cw - 12);
      });
      y += ch + bar + pad;
      const note = rows[r + 1]?.[0]?.row !== rowFrames[0]?.row
        ? sheetNotes.find((n) => n.row === rowFrames[0]?.row)
        : undefined;
      if (note) {
        ctx.fillStyle = "#8c2f3e"; ctx.fillRect(pad, y - pad, cols * cw + pad * (cols - 1), noteBar);
        ctx.fillStyle = "#ffffff"; ctx.font = "12px sans-serif";
        ctx.fillText(note.note, pad + 6, y - pad + noteBar / 2 + 1, cols * cw - 12);
        y += noteBar;
      }
    }
  }
  writeFileSync(out, encodePng(canvas));
  if (args.json) write(JSON.stringify({ ok: true, command: "sheet", output: out, frames: frames.map((f) => f.label), notes: sheetNotes, width: canvas.width, height: canvas.height, scale, ...(held.length ? { held } : {}) }));
  else {
    write(`wrote ${out} (${frames.length} frames, ${cols}×${rows.length}, scale ${scale})`);
    if (held.length) write(heldNote(held));
    for (const n of sheetNotes) write(`note: ${n.note}`);
  }
  return 0;
}

async function sim(file: string, args: Args, write: Write): Promise<number> {
  const scriptPath = flag(args, "script");
  if (!scriptPath) throw usage("sim needs --script <file.json>", "see SPEC §10 for the script format");
  const script = readSimScript(scriptPath);
  const { core, doc } = await parseDoc(file);
  const r = await runSim(core, doc, script, scriptPath, {
    checkContinuity: args.flags.has("check-continuity"),
    snapshots: !args.flags.has("no-snapshots"),
    force: args.flags.has("force"),
    outDir: flag(args, "out"),
  });
  if (args.json) write(JSON.stringify({ ok: r.ok, command: "sim", trace: r.trace, diagnostics: r.diagnostics, states: r.states, time: r.time, ...(r.continuity ? { continuity: r.continuity } : {}) }));
  else printSim(write, r);
  return r.ok ? 0 : 1;
}

function fmtBounds(b: { x: number; y: number; width: number; height: number } | null): string {
  if (!b) return "-";
  const r = (n: number) => Math.round(n * 10) / 10;
  return `[${r(b.x)},${r(b.y)} ${r(b.width)}×${r(b.height)}]`;
}

type Mat6 = [number, number, number, number, number, number];
const matMul = (a: Mat6, b: Mat6): Mat6 => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];
const matT = (x: number, y: number): Mat6 => [1, 0, 0, 1, x, y];

async function inspect(file: string, args: Args, write: Write): Promise<number> {
  const { core, doc: parsed } = await parseDoc(file);
  const raw = readDocRaw(file);
  const { doc, held } = holdStates(parsed, args.flags.get("state") ?? []);
  const inst = core.createInstance(doc, { seed: flagNum(args, "seed", 1) });
  applyCommon(inst, args);
  advanceSeconds(inst, flagNum(args, "t", 0));

  // Who drives each property (statically): layers via state clips/poses, bindings.
  const poseProps = (name: string, seen = new Set<string>()): string[] => {
    if (seen.has(name)) return [];
    seen.add(name);
    const p = doc.poses?.[name];
    if (!p) return [];
    return [...(p.$extends ? poseProps(p.$extends, seen) : []), ...Object.keys(p).filter((k) => k !== "$extends")];
  };
  const clipProps = (name: string): string[] => {
    const c = doc.clips?.[name];
    if (!c) return [];
    return [...Object.keys(c.tracks ?? {}), ...Object.keys(c.osc ?? {}), ...(c.poses ?? []).flatMap((pk) => poseProps(pk.pose))];
  };
  type Driver = { kind: "layer"; layer: string; states: string[]; active: boolean } | { kind: "binding"; index: number; expr: string } | { kind: "constraint"; index: number; type: Constraint["type"] };
  const driverMap = new Map<string, Driver[]>();
  const addDriver = (path: string, d: Driver) => driverMap.set(path, [...(driverMap.get(path) ?? []), d]);
  for (const layer of doc.machine?.layers ?? []) {
    const byPath = new Map<string, string[]>();
    for (const [sn, s] of Object.entries(layer.states)) {
      const props = [...(s.clip ? clipProps(s.clip) : []), ...(s.pose ? poseProps(s.pose) : []), ...(s.blend?.clips.flatMap((c) => clipProps(c.clip)) ?? [])];
      for (const p of new Set(props)) byPath.set(p, [...(byPath.get(p) ?? []), sn]);
    }
    const current = inst.states()[layer.name];
    for (const [p, states] of byPath) addDriver(p, { kind: "layer", layer: layer.name, states, active: current ? states.includes(current) : false });
  }
  (doc.bindings ?? []).forEach((b, i) => addDriver(b.target, { kind: "binding", index: i, expr: b.expr }));
  (doc.constraints ?? []).forEach((c, i) => c.bones.forEach((b) => addDriver(`${b}.rotation`, { kind: "constraint", index: i, type: c.type })));

  const animPropsFor = (n: WispDoc["nodes"][number]): string[] => {
    const base = ["x", "y", "rotation", "scaleX", "scaleY", "skewX", "opacity", "visible"];
    if (n.type === "bone") return ["x", "y", "rotation", "opacity", "visible"];
    if (n.type === "path") return [...base, "fill", "stroke.color", "stroke.width", "d"];
    if (n.type === "ellipse") return [...base, "fill", "stroke.color", "stroke.width", "cx", "cy", "rx", "ry"];
    if (n.type === "rect") return [...base, "fill", "stroke.color", "stroke.width", "cx", "cy", "width", "height", "radius"];
    if (n.type === "text") return [...base, "fill", "stroke.color", "stroke.width", "size", "letterSpacing"];
    if (n.type === "emitter") return [...base, "rate"];
    return base;
  };
  const restOf = (rawNode: Record<string, unknown>, prop: string): unknown => {
    if (prop === "stroke.color") return (rawNode["stroke"] as { color?: unknown } | null)?.color;
    if (prop === "stroke.width") return (rawNode["stroke"] as { width?: unknown } | null)?.width;
    const v = rawNode[prop];
    if (v !== undefined) return v;
    switch (prop) {
      case "x": case "y": case "rotation": case "skewX": case "cx": case "cy": case "radius": case "rate": case "letterSpacing": return 0;
      case "scaleX": case "scaleY": case "opacity": return 1;
      case "visible": return true;
      default: return undefined;
    }
  };

  const drawn = drawnIds(inst.displayList());
  const opIds = inst.displayList().ops.flatMap((o) => (o.op === "path" ? [o.id] : []));
  const instanceSubtrees = getInstanceSubtrees(inst);
  const subtreeByPath = new Map<string, InstanceSubtreeInfo>();
  const indexSubtrees = (list: InstanceSubtreeInfo[]) => {
    for (const s of list) {
      subtreeByPath.set(s.path, s);
      indexSubtrees(s.children);
    }
  };
  indexSubtrees(instanceSubtrees);
  const rawComponents = ((raw as unknown as Record<string, unknown>)["components"] as Record<string, Record<string, unknown>> | undefined) ?? {};

  interface InspNode {
    id: string; type: string; depth: number; pointer: string;
    of?: string;
    states?: Record<string, string>;
    inputs?: Record<string, number | boolean | string>;
    bounds: { x: number; y: number; width: number; height: number } | null;
    worldBounds: { x: number; y: number; width: number; height: number } | null;
    worldOrigin: [number, number]; drawn: boolean; ops: number;
    resolvedText?: string;
    properties: Record<string, { rest: unknown; effective: unknown; drivers: Driver[] }>;
  }
  const tree: InspNode[] = [];
  const num = (v: unknown, d: number) => (typeof v === "number" ? v : d);
  const walk = (
    nodes: WispDoc["nodes"],
    rawNodes: unknown[],
    depth: number,
    pointer: string,
    parentMat: Mat6,
    pathPrefix: string,
  ): Set<string> => {
    const levelIds = new Set<string>();
    nodes.forEach((n, i) => {
      const ptr = `${pointer}/${i}`;
      const rawNode = ((rawNodes[i] ?? {}) as Record<string, unknown>);
      const fullId = pathPrefix ? `${pathPrefix}/${n.id}` : n.id;
      const eff = (p: string) => inst.value(`${fullId}.${p}`);
      const origin = n.origin ?? (n.type === "text" ? n.at : n.type === "bone" ? n.from : undefined) ?? [0, 0];
      const [ox, oy] = origin;
      const rot = (num(eff("rotation"), 0) * Math.PI) / 180;
      const local = matMul(
        matMul(matT(num(eff("x"), 0), num(eff("y"), 0)), matT(ox, oy)),
        matMul(
          [Math.cos(rot), Math.sin(rot), -Math.sin(rot), Math.cos(rot), 0, 0] as Mat6,
          matMul([1, 0, Math.tan((num(eff("skewX"), 0) * Math.PI) / 180), 1, 0, 0] as Mat6,
            matMul([num(eff("scaleX"), 1), 0, 0, num(eff("scaleY"), 1), 0, 0] as Mat6, matT(-ox, -oy)))));
      const world = matMul(parentMat, local);
      const properties: InspNode["properties"] = {};
      for (const p of animPropsFor(n)) {
        const rest = restOf(rawNode, p);
        const effective = eff(p);
        properties[p] = {
          rest,
          effective: effective === undefined ? rest : effective,
          drivers: pathPrefix === "" ? (driverMap.get(`${n.id}.${p}`) ?? []) : [],
        };
      }
      const subInfo = n.type === "instance" ? subtreeByPath.get(fullId) : undefined;
      const entry: InspNode = {
        id: fullId, type: n.type, depth, pointer: ptr,
        ...(n.type === "instance" ? { of: n.of } : {}),
        ...(subInfo ? { states: subInfo.states, inputs: subInfo.inputs } : {}),
        bounds: inst.worldBounds(fullId), worldBounds: inst.worldBounds(fullId),
        worldOrigin: [world[0] * ox + world[2] * oy + world[4], world[1] * ox + world[3] * oy + world[5]],
        drawn: false, ops: 0, properties,
      };
      const liveText = n.type === "text" ? eff("text") : undefined;
      if (typeof liveText === "string") entry.resolvedText = liveText;
      tree.push(entry);
      let subtreeIds: Set<string>;
      const kids = childNodes(n);
      if (kids) {
        // A `bones` run is one authored node and several bones here: its raw children belong to the last one.
        subtreeIds = walk(kids, (rawNode["children"] as unknown[]) ?? [], depth + 1, `${ptr}/children`, world, pathPrefix);
      } else if (n.type === "instance") {
        const comp = doc.components?.[n.of];
        const rawCompNodes = (rawComponents[n.of]?.["nodes"] as unknown[]) ?? [];
        subtreeIds = comp
          ? walk(comp.nodes, rawCompNodes, depth + 1, `/components/${n.of}/nodes`, world, fullId)
          : new Set<string>();
      } else {
        subtreeIds = new Set<string>();
      }
      subtreeIds.add(fullId);
      entry.drawn = [...subtreeIds].some((id) => drawn.has(id));
      entry.ops = opIds.filter((id) => subtreeIds.has(id) || [...subtreeIds].some((sid) => id.startsWith(`${sid}#`))).length;
      for (const id of subtreeIds) levelIds.add(id);
    });
    return levelIds;
  };
  walk(doc.nodes, ((raw as unknown as Record<string, unknown>)["nodes"] as unknown[]) ?? [], 0, "/nodes", [1, 0, 0, 1, 0, 0], "");
  const inputs = Object.entries(doc.machine?.inputs ?? {}).map(([name, def]) => ({ name, type: def.type, value: inst.getInput(name), ...( "default" in def && def.default !== undefined ? { default: def.default } : {}) }));
  const layers = (doc.machine?.layers ?? []).map((l) => ({
    name: l.name, mode: l.mode ?? "override", initial: l.initial, current: inst.layer(l.name),
    states: Object.entries(l.states).map(([name, s]) => ({ name, clip: s.clip, pose: s.pose, blend: !!s.blend })),
    transitions: (l.transitions ?? []).map((t) => ({ from: t.from, to: t.to, when: t.when, after: t.after, onDone: t.onDone, duration: t.duration ?? 0.2 })),
  }));
  const clips = Object.entries(doc.clips ?? {}).map(([name, c]) => ({ name, duration: c.duration, loop: c.loop ?? "loop", tracks: Object.keys(c.tracks ?? {}), poses: (c.poses ?? []).map((p) => p.pose), osc: Object.keys(c.osc ?? {}) }));
  const bindings = (doc.bindings ?? []).map((b) => ({ target: b.target, expr: b.expr, mode: b.mode ?? "add", spring: b.spring ?? null, value: inst.value(b.target) }));

  // The rig (SPEC §22): where each bone is now, what each skin is made of, what each constraint does.
  const round = (v: number, digits = 2): number => { const f = 10 ** digits; return Math.round(v * f) / f; };
  const bones = (inst.bones?.() ?? []).map((b) => ({
    id: b.id,
    ...(b.parent !== undefined ? { parent: b.parent } : {}),
    from: [round(b.from[0]), round(b.from[1])],
    to: [round(b.to[0]), round(b.to[1])],
    length: round(Math.hypot(b.to[0] - b.from[0], b.to[1] - b.from[1])),
    rotation: round(Number(inst.value(`${b.id}.rotation`) ?? 0)),
  }));
  const docSkins = [
    ...resolveDocSkins(doc.nodes, MAX_PATH_SEGS_PER_SHAPE).map((sk) => ({ scope: "", sk })),
    ...Object.entries(doc.components ?? {}).flatMap(([cn, comp]) => resolveDocSkins(comp.nodes, MAX_PATH_SEGS_PER_SHAPE).map((sk) => ({ scope: cn, sk }))),
  ];
  const skins = docSkins.map(({ scope, sk }) => ({
    path: sk.pathId,
    ...(scope ? { component: scope } : {}),
    bones: sk.bones,
    falloff: sk.geometry ? round(sk.geometry.falloff, 4) : null,
    detail: sk.geometry ? round(sk.geometry.detail, 4) : null,
    points: sk.geometry ? sk.geometry.rows.length : 0,
    segments: sk.geometry ? sk.geometry.template.length : 0,
  }));
  // Constraints, with the numbers that answer "why does my arm not reach": how far the target is from
  // the first pivot, how far the bones can reach, and the gap left between the tip and the target.
  const liveBones = new Map((inst.bones?.() ?? []).map((b) => [b.id, b]));
  const dist = (p: readonly number[], q: readonly number[]): number => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!);
  // An engine without constraints() still gets the document's own list, without the live numbers.
  const liveConstraints: (Omit<ConstraintInfo, "mix"> & { mix?: number })[] = inst.constraints?.()
    ?? (doc.constraints ?? []).map((c, index) => ({ scope: "", index, type: c.type, bones: c.bones }));
  /** The constraint as written: the document's, or the component's that the scope's instance places. */
  const authoredConstraint = (scopePath: string, index: number): Constraint | undefined => {
    let scene: Pick<ComponentDef, "nodes" | "constraints"> | undefined = doc;
    for (const seg of scopePath === "" ? [] : scopePath.split("/")) {
      const find = (list: WispDoc["nodes"]): WispDoc["nodes"][number] | undefined => {
        for (const n of list) {
          if (n.id === seg) return n;
          const hit = find(childNodes(n) ?? []);
          if (hit) return hit;
        }
        return undefined;
      };
      const host: WispDoc["nodes"][number] | undefined = scene ? find(scene.nodes) : undefined;
      scene = host?.type === "instance" ? doc.components?.[host.of] : undefined;
    }
    return scene?.constraints?.[index];
  };
  const constraints = liveConstraints.map((live) => {
    const c = authoredConstraint(live.scope, live.index);
    const chain = live.bones.map((id) => liveBones.get(id)).filter((b): b is BoneInfo => b !== undefined);
    const base = {
      index: live.index, type: live.type, bones: live.bones,
      ...(live.scope ? { scope: live.scope } : {}),
      ...(c?.type === "ik" ? { target: c.target, ...(c.bend !== undefined ? { bend: c.bend } : {}) } : {}),
      mix: c?.mix ?? 1,
      mixNow: live.mix === undefined ? null : round(live.mix, 4),
      rotations: Object.fromEntries(live.bones.map((b) => [b, round(Number(inst.value(`${b}.rotation`) ?? 0))])),
    };
    if (live.type === "ik" && live.target && chain.length === live.bones.length && chain.length > 0) {
      const lengths = chain.map((b) => dist(b.from, b.to));
      const reach = lengths.reduce((n, l) => n + l, 0);
      const distance = dist(chain[0]!.from, live.target);
      const fold = lengths.length === 2 ? Math.abs(lengths[0]! - lengths[1]!) : 0;
      // The engine's own tests, in artboard pixels: on the pivot, beyond full reach, inside the fold.
      const clamped = distance < 0.001 * reach ? "pivot" : lengths.length === 2 && distance > reach * (1 - 1e-6) ? "reach" : lengths.length === 2 && distance < fold ? "fold" : null;
      return {
        ...base,
        targetAt: [round(live.target[0]), round(live.target[1])],
        distance: round(distance), reach: round(reach), clamped, soften: c?.type === "ik" ? (c.soften ?? 0) : 0,
        gap: round(dist(chain[chain.length - 1]!.to, live.target)),
        // How far the target still is from where its spring is taking it.
        ...(live.goal ? { springLag: round(dist(live.target, live.goal)) } : {}),
      };
    }
    if (live.type === "follow" && live.followers) {
      return { ...base, lag: live.followers.map((p, i) => (chain[i] ? round(dist(chain[i]!.to, p)) : 0)) };
    }
    return base;
  });

  const skinFlag = flag(args, "skin");
  if (skinFlag !== undefined) {
    const hit = docSkins.find(({ sk }) => sk.pathId === skinFlag);
    if (!hit || !hit.sk.geometry) {
      throw new CliError(diag("E202", "/nodes", `"${skinFlag}" is not a skinned path of this document`, `skinned paths: ${docSkins.map(({ sk }) => sk.pathId).join(", ") || "(none)"}`));
    }
    const geo = hit.sk.geometry;
    const pts = flattenPoints(geo.template);
    const rows = geo.rows.map((shares, i) => ({
      index: i,
      x: round(pts[i * 2]), y: round(pts[i * 2 + 1]),
      // Full precision: rows pasted into "skin.weights" must sum to 1 within 1e-6 (E203).
      weights: weightsFromShares(shares, hit.sk.parentInList),
    }));
    if (args.json) {
      write(JSON.stringify({ ok: true, command: "inspect", name: doc.name, skin: { path: hit.sk.pathId, bones: hit.sk.bones, falloff: geo.falloff, detail: geo.detail, points: rows } }));
      return 0;
    }
    write(`skin of ${hit.sk.pathId}: ${rows.length} points, falloff ${round(geo.falloff, 3)}, detail ${round(geo.detail, 3)}`);
    write(`  the weight of each bone on each point of the path as it is drawn after subdivision (rows sum to 1), rounded here for reading;`);
    write(`  for rows to put in "skin.weights", take .skin.points[].weights from --json (full precision)`);
    write(`  ${"#".padStart(4)} ${"x".padStart(8)} ${"y".padStart(8)}  ${hit.sk.bones.map((b) => b.padStart(Math.max(6, b.length))).join(" ")}`);
    for (const r of rows) {
      write(`  ${String(r.index).padStart(4)} ${r.x.toFixed(1).padStart(8)} ${r.y.toFixed(1).padStart(8)}  ${r.weights.map((w, k) => (w === 0 ? "·" : w.toFixed(2)).padStart(Math.max(6, hit.sk.bones[k].length))).join(" ")}`);
    }
    return 0;
  }

  const settled = inst.settled;
  const awake = inst.awake();

  if (args.flags.has("why-awake")) {
    if (args.json) {
      write(JSON.stringify({ ok: true, command: "inspect", name: doc.name, time: inst.time, settled, awake, ...(held.length ? { held } : {}) }));
      return 0;
    }
    if (settled) write("settled (at rest)");
    else for (const reason of awake) write(reason);
    return 0;
  }

  if (args.json) {
    write(JSON.stringify({ ok: true, command: "inspect", name: doc.name, artboard: doc.artboard, time: inst.time, states: inst.states(), settled, awake, ...(held.length ? { held } : {}), tree, ...(instanceSubtrees.length ? { instances: instanceSubtrees } : {}), inputs, layers, clips, bindings, ...(bones.length ? { bones } : {}), ...(skins.length ? { skins } : {}), ...(constraints.length ? { constraints } : {}) }));
    return 0;
  }
  write(`${doc.name} — ${doc.artboard.width}×${doc.artboard.height}  t=${inst.time.toFixed(2)}  states=${JSON.stringify(inst.states())}`);
  if (held.length) write(heldNote(held));
  write("nodes:");
  for (const l of tree) {
    const text = l.resolvedText === undefined ? "" : ` text=${JSON.stringify(l.resolvedText)}`;
    const compTag = l.of
      ? ` of ${l.of}${l.states && Object.keys(l.states).length ? ` states=${JSON.stringify(l.states)}` : ""}${l.inputs && Object.keys(l.inputs).length ? ` inputs=${JSON.stringify(l.inputs)}` : ""}`
      : "";
    write(`${"  ".repeat(l.depth)}${l.id} (${l.type}${compTag}) ${l.pointer} ${fmtBounds(l.bounds)} origin@[${l.worldOrigin.map((n) => Math.round(n * 10) / 10).join(",")}] ${l.drawn ? `drawn(${l.ops})` : "not-drawn"}${text}`);
  }
  if (inputs.length) { write("inputs:"); for (const i of inputs) write(`  ${i.name}: ${i.type} = ${String(i.value)}`); }
  for (const l of layers) {
    write(`layer ${l.name} (${l.mode}, initial ${l.initial}, now ${l.current?.state ?? "?"}):`);
    for (const s of l.states) write(`  state ${s.name}${s.clip ? ` clip=${s.clip}` : ""}${s.pose ? ` pose=${s.pose}` : ""}${s.blend ? " blend" : ""}`);
    for (const t of l.transitions) write(`  ${JSON.stringify(t.from)} -> ${t.to}${t.when ? ` when ${t.when}` : ""}${t.after !== undefined ? ` after ${JSON.stringify(t.after)}` : ""}${t.onDone ? " onDone" : ""} (${t.duration}s)`);
  }
  if (clips.length) { write("clips:"); for (const c of clips) write(`  ${c.name}: ${c.duration}s ${c.loop}, tracks=[${c.tracks.join(", ")}]`); }
  if (bindings.length) { write("bindings:"); for (const b of bindings) write(`  ${b.target} ${b.mode}= ${b.expr}${b.spring ? " (spring)" : ""} -> ${String(b.value)}`); }
  if (bones.length) {
    write("bones (artboard coordinates, now):");
    for (const b of bones) write(`  ${b.id}${b.parent ? ` (under ${b.parent})` : ""}: [${b.from.join(",")}] -> [${b.to.join(",")}] length ${b.length} rotation ${b.rotation}`);
  }
  if (skins.length) {
    write("skins:");
    for (const k of skins) write(`  ${k.path}${k.component ? ` (component ${k.component})` : ""}: bones [${k.bones.join(", ")}], ${k.points} points in ${k.segments} segments, falloff ${k.falloff ?? "?"}, detail ${k.detail ?? "?"}  (weights: wisp inspect <file> --skin ${k.path})`);
  }
  if (constraints.length) {
    write("constraints:");
    for (const c of constraints) {
      const target = "target" in c && c.target !== undefined ? ` -> ${typeof c.target === "string" ? c.target : `(${c.target.x}, ${c.target.y})`}` : "";
      write(`  ${c.index} ${c.type} [${c.bones.join(", ")}]${target} mix ${typeof c.mix === "string" ? `\`${c.mix}\`${c.mixNow === null ? "" : ` = ${c.mixNow}`}` : c.mix}: ${Object.entries(c.rotations).map(([b, r]) => `${b}=${r}`).join(" ")}`);
      if ("distance" in c) {
        const why = c.mixNow === 0 ? "mix is 0: the ik is off and the bones keep their animated pose"
          : c.clamped === "reach" ? `out of reach by ${round(c.distance - c.reach)} px: the limb points at the target`
          : c.clamped === "fold" ? "closer than the two bones can fold: the tip stops short"
          : c.clamped === "pivot" ? "on the pivot: the limb keeps its animated direction"
          : c.mixNow !== null && c.mixNow < 1 ? `mix is ${c.mixNow}: the pose is part way between the animated one and the solved one`
          : c.bones.length === 1 ? "one bone aims at its target; it takes two to reach it"
          : c.soften > 0 && c.distance > c.reach - c.soften ? `within the last ${c.soften} px of reach, where soften eases the limb in`
          : c.gap > 0.5 ? "within reach, but the tip is short of it: check for a scale or skew between the two bones"
          : "reached";
        write(`      target at [${c.targetAt.join(",")}], ${c.distance} px from the first pivot; reach ${c.reach} px; tip is ${c.gap} px from the target: ${why}`);
        if ("springLag" in c && (c.springLag ?? 0) > 0.5) write(`      the target is still ${c.springLag} px from where its spring is taking it`);
      }
      if ("lag" in c) write(`      lag ${c.lag.join(", ")} px (each tip behind where it is carried)`);
    }
  }
  return 0;
}

function describe(file: string, args: Args, write: Write): number {
  const doc = readDocRaw(file);
  const lines: string[] = [];
  lines.push(`# ${doc.name}`);
  if (doc.description) lines.push(doc.description);
  lines.push(`Artboard ${doc.artboard.width}×${doc.artboard.height}${doc.artboard.background ? `, background ${doc.artboard.background}` : ""}. ${countNodes(doc.nodes)} nodes.`);
  const inputs = Object.entries(doc.machine?.inputs ?? {});
  if (inputs.length) {
    lines.push("Drive it with these inputs:");
    for (const [name, def] of inputs) {
      lines.push(def.type === "trigger" ? `- fire("${name}") — trigger${def.note ? `: ${def.note}` : ""}` : `- set("${name}", <${def.type}>)${"default" in def && def.default !== undefined ? ` (default ${String(def.default)})` : ""}${def.note ? `: ${def.note}` : ""}`);
    }
  }
  const listeners = (doc.machine?.listeners ?? []).map((l) => {
    // The host contract has to state every guard and every dispatch rule: a listener
    // with `when` does not fire on every click, and `pass: true` lets the ones behind
    // it run too (FINDINGS.md #7).
    const trigger = l.on === "event"
      ? `event${l.name ? ` "${l.name}"` : ""}${l.from ? ` from "${l.from}"` : ""}`
      : `${l.on}${l.target ? ` on "${l.target}"` : " anywhere"}`;
    const when = l.when === undefined ? "" : ` when "${String(l.when)}"`;
    const pass = l.pass ? " (pass: true, so listeners behind it also run)" : "";
    lines.push(`- ${trigger}${when}: ${l.do.map(actionText).join("; ")}${pass}`);
    return {
      on: l.on,
      ...(l.name === undefined ? {} : { name: l.name }),
      ...(l.from === undefined ? {} : { from: l.from }),
      ...(l.target === undefined ? {} : { target: l.target }),
      ...(l.when === undefined ? {} : { when: l.when }),
      pass: l.pass === true,
      do: l.do,
    };
  });
  if ((doc.bindings ?? []).length) {
    lines.push("Pointer/expression bindings:");
    for (const b of doc.bindings!) lines.push(`- ${b.target} follows \`${b.expr}\`${b.spring ? " through a spring" : ""}`);
  }
  const boneCount = countNodes(doc.nodes, true);
  if (boneCount > 0 || (doc.constraints ?? []).length) {
    const skinned: string[] = [];
    const findSkins = (ns: WispDoc["nodes"]): void => {
      for (const n of ns) {
        if (n.type === "path" && n.skin) skinned.push(`${n.id} (bent by ${n.skin.bones.join(", ")})`);
        const kids = childNodes(n);
        if (kids) findSkins(kids);
      }
    };
    findSkins(doc.nodes);
    lines.push(`Rig: ${boneCount} bone${boneCount === 1 ? "" : "s"}${skinned.length ? `; skinned paths: ${skinned.join("; ")}` : ""}.`);
    for (const c of doc.constraints ?? []) {
      const mix = c.mix === undefined || c.mix === 1 ? "" : typeof c.mix === "string" ? `, as far as \`${c.mix}\` says (0 = not at all, 1 = fully)` : `, mix ${c.mix}`;
      if (c.type === "ik") {
        const target = typeof c.target === "string" ? `node "${c.target}"` : `the point (\`${c.target.x}\`, \`${c.target.y}\`)`;
        lines.push(`- ik: the tip of ${c.bones[c.bones.length - 1]} reaches for ${target}${c.spring ? " through a spring" : ""}${mix}`);
      } else if (c.type === "follow") {
        lines.push(`- follow: the bones ${c.bones.join(", ")} trail behind whatever carries them${mix}`);
      } else {
        lines.push(`- wave: a wave of ${Array.isArray(c.amp) ? `${c.amp[0]}° to ${c.amp[1]}°` : `${c.amp}°`} at ${c.freq} Hz travels along the bones ${c.bones.join(", ")}${mix}`);
      }
    }
  }
  const diagrams: Record<string, string> = {};
  for (const layer of doc.machine?.layers ?? []) {
    const d = ["stateDiagram-v2", `  [*] --> ${layer.initial}`];
    for (const t of layer.transitions ?? []) {
      const froms = Array.isArray(t.from) ? t.from : [t.from];
      for (const f of froms) d.push(`  ${f} --> ${t.to}${t.when ? `: ${String(t.when).replace(/"/g, "'")}` : t.after !== undefined ? `: after ${JSON.stringify(t.after)}` : t.onDone ? ": onDone" : ""}`);
    }
    diagrams[layer.name] = d.join("\n");
    lines.push(`Layer "${layer.name}" (starts in ${layer.initial}):`, "```mermaid", diagrams[layer.name]!, "```");
    for (const [name, s] of Object.entries(layer.states)) {
      lines.push(`- ${name}: ${s.clip ? `plays clip "${s.clip}"` : s.pose ? `holds pose "${s.pose}"` : s.blend ? `blends clips by "${s.blend.input}"` : "rest (drives nothing)"}${s.note ? ` — ${s.note}` : ""}`);
    }
  }
  const clipNames = Object.keys(doc.clips ?? {});
  if (clipNames.length) lines.push(`Clips: ${clipNames.map((n) => `${n} (${doc.clips![n]!.duration}s ${doc.clips![n]!.loop ?? "loop"})`).join(", ")}.`);

  const compEntries = Object.entries(doc.components ?? {});
  const describedComponents: {
    name: string;
    nodes: number;
    inputs: { name: string; type: string; default?: unknown }[];
    events: string[];
    layers: string[];
  }[] = [];
  if (compEntries.length > 0) {
    lines.push("Components:");
    const collectCompEvents = (c: ComponentDef): string[] => {
      const evs = new Set<string>();
      for (const clip of Object.values(c.clips ?? {})) {
        for (const e of clip.events ?? []) evs.add(e.name);
      }
      const scan = (acts?: readonly unknown[]) => {
        for (const a of acts ?? []) {
          const emit = (a as { emit?: string }).emit;
          if (emit) evs.add(emit);
        }
      };
      for (const l of c.machine?.layers ?? []) {
        for (const s of Object.values(l.states)) {
          scan(s.onEnter);
          scan(s.onExit);
        }
      }
      for (const l of c.machine?.listeners ?? []) scan(l.do);
      return [...evs].sort();
    };
    for (const [cName, comp] of compEntries) {
      const cInputs = Object.entries(comp.machine?.inputs ?? {}).map(([n, d]) => ({
        name: n,
        type: d.type,
        ...("default" in d && d.default !== undefined ? { default: d.default } : {}),
      }));
      const cEvents = collectCompEvents(comp);
      const cLayers = (comp.machine?.layers ?? []).map((l) => l.name);
      describedComponents.push({
        name: cName,
        nodes: countNodes(comp.nodes),
        inputs: cInputs,
        events: cEvents,
        layers: cLayers,
      });
      const inPart = cInputs.length
        ? `inputs: ${cInputs.map((x) => `${x.name} (${x.type}${x.default !== undefined ? `=${JSON.stringify(x.default)}` : ""})`).join(", ")}`
        : "no inputs";
      const evPart = cEvents.length ? `; emits: ${cEvents.join(", ")}` : "";
      const layerPart = cLayers.length ? `; layers: ${cLayers.join(", ")}` : "";
      lines.push(`- ${cName} (${countNodes(comp.nodes)} nodes) — ${inPart}${evPart}${layerPart}`);
    }
  }

  if (args.json) {
    write(JSON.stringify({
      ok: true,
      command: "describe",
      name: doc.name,
      description: doc.description ?? null,
      summary: lines.join("\n"),
      diagrams,
      listeners,
      ...(describedComponents.length ? { components: describedComponents } : {}),
    }));
  } else {
    lines.forEach((l) => write(l));
  }
  return 0;
}
/** Nodes of a scope; with `bonesOnly`, only its bones. A `bones` run counts as the bones it stands for. */
function countNodes(nodes: WispDoc["nodes"], bonesOnly = false): number {
  let n = 0;
  const walk = (ns: WispDoc["nodes"]) => {
    for (const x of ns) {
      if (x.type === "bones") n += Math.max(0, (x.points?.length ?? 1) - 1);
      else if (!bonesOnly || x.type === "bone") n++;
      const kids = childNodes(x);
      if (kids) walk(kids);
    }
  };
  walk(nodes); return n;
}
function actionText(a: { fire?: string; set?: Record<string, unknown>; toggle?: string; emit?: string }): string {
  if (a.fire) return `fire "${a.fire}"`;
  if (a.toggle) return `toggle "${a.toggle}"`;
  if (a.emit) return `emit "${a.emit}"`;
  if (a.set) return `set ${Object.entries(a.set).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ")}`;
  return "(action)";
}

async function importSvgCmd(file: string, args: Args, write: Write): Promise<number> {
  const out = outFlag(args, "import-svg");
  const name = file.split("/").pop()?.replace(/\.svg$/i, "") ?? "imported";
  const { importSvg } = await import("./import-svg.ts");
  const { doc, warnings } = importSvg(readText(file), name);
  writeFileSync(out, JSON.stringify(doc, null, 2) + "\n");
  const diags: Diagnostic[] = warnings.map((w) => diag("IMPORT", w.elementId ?? w.tag, w.message, "the element was kept without the unsupported feature, or dropped if it has no Wisp equivalent", "warning"));
  if (args.json) write(JSON.stringify({ ok: true, command: "import-svg", output: out, nodes: countNodes(doc.nodes), warnings: diags }));
  else {
    for (const d of diags) write(`warning ${d.path}: ${d.message}`);
    write(`wrote ${out} (${countNodes(doc.nodes)} nodes, ${diags.length} warnings)`);
  }
  return 0;
}

/**
 * `wisp new <name>`: a small document that shows every moving part — an idle loop, a
 * one-shot state entered by a trigger and left by `onDone`, a click listener and a
 * sprung pointer binding — plus its sim script, so `wisp check` passes from the start.
 */
async function newCmd(name: string | undefined, args: Args, write: Write): Promise<number> {
  if (!name) throw usage("wisp new needs a name", "pass e.g. wisp new buddy --kind character");
  const out = outPath(flag(args, "out") ?? `${name}.wisp.json`);
  const script = out.replace(/(\.wisp)?\.json$/, "") + ".sim.json";
  const kind = flag(args, "kind"), palette = flag(args, "palette");
  // Validate the request before touching the disk, so a typo never leaves half a starter behind.
  const starters = kind !== undefined || palette !== undefined ? await import("./starters.ts") : undefined;
  if (starters && kind === undefined) throw usage("--palette needs --kind", `pass e.g. wisp new ${name} --kind character --palette ${palette}`);
  if (starters && !(starters.STARTER_KINDS as readonly string[]).includes(kind!)) {
    throw usage(`unknown --kind "${kind}"`, `one of: ${starters.STARTER_KINDS.join(", ")}`);
  }
  if (starters && palette !== undefined && !(starters.PALETTE_NAMES as readonly string[]).includes(palette)) {
    throw usage(`unknown --palette "${palette}"`, `one of: ${starters.PALETTE_NAMES.join(", ")}`);
  }
  for (const f of [out, script]) {
    if (existsSync(f)) throw new CliError(diag("E100", f, `"${f}" already exists`, "choose another name or pass -o <path>"));
  }
  const next = `next: wisp check ${out} --sheet ${out.replace(/(\.wisp)?\.json$/, "")}.png`;
  if (starters) {
    const k = kind as (typeof starters.STARTER_KINDS)[number];
    const pal = (palette ?? starters.DEFAULT_PALETTE[k]) as (typeof starters.PALETTE_NAMES)[number];
    const made = starters.buildStarter(k, name, pal);
    writeFileSync(out, JSON.stringify(made.doc, null, 2) + "\n");
    writeFileSync(script, JSON.stringify(made.sim, null, 2) + "\n");
    // Every agent reads this line, so it carries the one instruction that matters about a starter.
    const hint = `every --kind ${k} starter is this same subject: keep its palette roles, shading, shadow and timing, and redraw the subject as what was asked for (a silhouette of its own, a feature the starter lacks, a reaction that fits)`;
    if (args.json) write(JSON.stringify({ ok: true, command: "new", output: out, script, kind: k, palette: pal, hint }));
    else {
      write(`wrote ${out} and ${script} (${k}, ${pal} palette: ${starters.STARTER_SUMMARY[k]})`);
      write(`a starting point, not the answer: ${hint}`);
      write(next);
    }
    return 0;
  }
  const doc: WispDoc = {
    wisp: "0.1",
    name,
    description: "A ball that breathes, leans toward the pointer and pops when clicked. Host: fire `boop` to pop it; it emits `popped`.",
    artboard: { width: 320, height: 240, background: "#fff6e8" },
    nodes: [
      { id: "shadow", type: "ellipse", cx: 160, cy: 174, rx: 42, ry: 6, fill: "#3b223326" },
      { id: "ball", type: "group", origin: [160, 170], children: [
        { id: "ballBody", type: "ellipse", cx: 160, cy: 130, rx: 40, ry: 40, fill: { type: "radial", cx: 146, cy: 112, r: 80, stops: [{ offset: 0, color: "#ffcdb3" }, { offset: 0.45, color: "#ff8e6b" }, { offset: 1, color: "#e25a45" }] } },
        { id: "ballShine", type: "ellipse", origin: [146, 114], cx: 146, cy: 114, rx: 11, ry: 7, rotation: -30, fill: "#ffffff73" },
      ] },
    ],
    clips: {
      breathe: { duration: 2, loop: "loop", tracks: {
        "ball.scaleY": [{ t: 0, v: 1 }, { t: 0.85, v: 1.04 }, { t: 2, v: 1 }],
        "ball.scaleX": [{ t: 0, v: 1 }, { t: 0.85, v: 0.98 }, { t: 2, v: 1 }],
      } },
      pop: { duration: 0.5, loop: "once", tracks: {
        "ball.scaleY": [{ t: 0, v: 1 }, { t: 0.1, v: 0.82, ease: "inQuad" }, { t: 0.26, v: 1.12, ease: "outBack" }, { t: 0.5, v: 1 }],
        "ball.scaleX": [{ t: 0, v: 1 }, { t: 0.1, v: 1.22, ease: "inQuad" }, { t: 0.26, v: 0.9, ease: "outBack" }, { t: 0.5, v: 1 }],
      }, events: [{ t: 0.1, name: "popped" }] },
    },
    machine: {
      inputs: { boop: { type: "trigger", note: "pop the ball" } },
      layers: [{
        name: "main", initial: "idle",
        states: { idle: { clip: "breathe" }, pop: { clip: "pop" } },
        transitions: [
          { from: "idle", to: "pop", when: "boop", duration: 0.08 },
          { from: "pop", to: "idle", onDone: true, duration: 0.3 },
        ],
      }],
      listeners: [{ on: "click", target: "ballBody", do: [{ fire: "boop" }] }],
    },
    bindings: [{ target: "ball.x", expr: "lookX(\"ball\", 18, 240)", mode: "add", spring: { smooth: 0.18 } }],
  } as WispDoc;
  const sim = {
    seed: 1, until: 2.5,
    steps: [
      { at: 0, pointer: [300, 130] },
      { at: 0.6, expect: { states: { main: "idle" }, values: { "ball.x": { gt: 8 } }, drawn: ["ballBody"] } },
      { at: 0.7, click: [160, 130] },
      { at: 0.9, expect: { states: { main: "pop" }, events: ["popped"] } },
      { at: 2.0, expect: { states: { main: "idle" } } },
    ],
  };
  writeFileSync(out, JSON.stringify(doc, null, 2) + "\n");
  writeFileSync(script, JSON.stringify(sim, null, 2) + "\n");
  if (args.json) write(JSON.stringify({ ok: true, command: "new", output: out, script }));
  else write(`wrote ${out} and ${script} — ${next}`);
  return 0;
}

/** What `wisp skill [topic]` prints: the authoring guide, or one of the longer documents shipped beside it. */
export const SKILL_TOPICS: Record<string, { path: string[]; what: string }> = {
  guide: { path: ["skills", "wisp", "SKILL.md"], what: "the authoring guide: starters, the look, motion numbers, format, recipes, verifying" },
  authoring: { path: ["docs", "AUTHORING.md"], what: "the long-form workflow: rigs, layer planning, springs, debugging, full widget recipes" },
  cookbook: { path: ["docs", "COOKBOOK.md"], what: "16 small complete documents, one idea each" },
  format: { path: ["docs", "FORMAT.md"], what: "field-by-field reference, runtime signatures and limits" },
  spec: { path: ["docs", "SPEC.md"], what: "the normative semantics" },
  rigging: { path: ["skills", "wisp", "RIGGING.md"], what: "bones, skins and ik: limbs that bend, paws that reach, tails that follow" },
};

function skillCmd(topicArg: string | undefined, args: Args, write: Write): number {
  const topic = topicArg ?? "guide";
  const entry = Object.hasOwn(SKILL_TOPICS, topic) ? SKILL_TOPICS[topic]! : undefined;
  if (!entry) throw usage(`unknown skill topic "${topic}"`, `one of: ${Object.keys(SKILL_TOPICS).join(", ")}`);
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const path = join(root, ...entry.path);
  if (!existsSync(path)) {
    throw new CliError(diag("SKILL_MISSING", path, `${entry.path.join("/")} is not present in this install`, "run `wisp schema --search <text>` for keys and `wisp describe` on a document meanwhile"));
  }
  const text = readFileSync(path, "utf8");
  if (args.json) write(JSON.stringify({ ok: true, command: "skill", topic, skill: text }));
  else write(text);
  return 0;
}

async function schemaCmd(typeArg: string | undefined, args: Args, write: Write): Promise<number> {
  const { buildSchema } = await import("./schema.ts");
  const schema = buildSchema({ type: typeArg, search: flag(args, "search"), animatableOnly: args.flags.has("animatable") });
  if (typeArg && schema.types.length === 0) {
    throw new CliError(diag("E102", typeArg, `unknown schema type "${typeArg}"`, "run `wisp schema --json` to list every type"), 1);
  }
  if (args.json) {
    write(JSON.stringify({ ok: true, command: "schema", ...schema }));
    return 0;
  }
  const keyLine = (tName: string, k: { key: string; type: string; required?: boolean; default?: unknown; unit?: string; range?: string; animatable?: boolean; values?: string[]; note?: string }) => {
    const bits = [k.type];
    if (k.required) bits.push("required");
    if (k.default !== undefined) bits.push(`default ${JSON.stringify(k.default)}`);
    if (k.unit) bits.push(k.unit);
    if (k.range) bits.push(k.range);
    if (k.animatable) bits.push("animatable");
    if (k.values) bits.push(`one of ${k.values.join("|")}`);
    return `${tName}.${k.key}: ${bits.join(", ")}${k.note ? ` — ${k.note}` : ""}`;
  };
  for (const t of schema.types) {
    write(`${t.name} — ${t.summary}`);
    for (const k of t.keys) write(`  ${keyLine(t.name, k)}`);
  }
  if (schema.easings.length) write(`easings: ${schema.easings.join(", ")}, or [x1,y1,x2,y2] cubic-bezier`);
  if (schema.expressionFunctions.length) write(`expression functions: ${schema.expressionFunctions.map((f) => f.name).join(", ")}`);
  if (schema.expressionNames.length) write(`expression names: ${schema.expressionNames.join(", ")}`);
  for (const e of [...schema.errors, ...schema.lints]) write(`${e.code} ${e.meaning}`);
  write(`(${schema.counts.properties} properties across ${schema.counts.types} types, ${schema.counts.codes} codes, schemaVersion ${schema.schemaVersion})`);
  return 0;
}

async function typegenCmd(file: string, args: Args, write: Write): Promise<number> {
  const out = outFlag(args, "typegen");
  const { doc } = await parseDoc(file);
  // Name the source relative to the generated file, so the output is the same on every machine.
  const sourceName = relative(dirname(resolve(out)), resolve(file)).split(sep).join("/");
  const { generateTypes } = await import("./typegen.ts");
  writeFileSync(out, generateTypes(doc, sourceName));
  if (args.json) write(JSON.stringify({ ok: true, command: "typegen", output: out }));
  else write(`wrote ${out}`);
  return 0;
}

async function exportCmd(file: string, args: Args, write: Write): Promise<number> {
  const htmlOut = flag(args, "html");
  if (!htmlOut) throw usage("wisp export needs --html <out.html>", "pass e.g. wisp export doc.wisp.json --html out.html");
  const { doc } = await parseDoc(file);
  const { exportHtmlFile } = await import("./export.ts");
  const res = exportHtmlFile(doc, htmlOut);
  if (args.json) write(JSON.stringify({ ok: true, command: "export", ...res }));
  else write(`wrote ${res.output} (${res.bytes} B)`);
  return 0;
}

async function recordCmd(file: string, args: Args, write: Write): Promise<number> {
  const scriptPath = flag(args, "script");
  if (!scriptPath) throw usage("wisp record needs --script <file.json>", "pass e.g. --script sim.json -o out.mp4");
  const out = outFlag(args, "record");
  let script: RecordSimScript;
  try { script = JSON.parse(readText(scriptPath)) as RecordSimScript; }
  catch (e) { throw new CliError(diag("E100", scriptPath, `script is not valid JSON: ${(e as Error).message}`, "fix the JSON syntax")); }
  const { doc } = await parseDoc(file);
  // The same drive checks `sim` reports per step: a recording of a typo'd input
  // would otherwise be a silent recording of the default document.
  for (const [index, step] of (script.steps ?? []).entries()) {
    for (const [name, value] of Object.entries(step.set ?? {})) {
      const problem = checkInputDrive(doc, name, value);
      if (problem) throw new CliError({ ...problem, path: `/steps/${index}/set/${name}`, hint: `${problem.hint} (step at t=${step.at})` });
    }
    if (step.fire) {
      const problem = checkTriggerFire(doc, step.fire);
      if (problem) throw new CliError({ ...problem, path: `/steps/${index}/fire`, hint: `${problem.hint} (step at t=${step.at})` });
    }
  }
  const fpsVal = flag(args, "fps") !== undefined ? flagNum(args, "fps", 60) : undefined;
  const { recordVideo } = await import("./record.ts");
  const res = await recordVideo(doc, {
    outPath: out,
    script,
    scale: flagNum(args, "scale", 1),
    fps: fpsVal,
    showPointer: args.flags.has("show-pointer"),
    background: flag(args, "background"),
  });
  if (args.json) write(JSON.stringify({ ok: true, command: "record", ...res }));
  else {
    if (res.note) write(`note: ${res.note}`);
    write(`wrote ${res.output} (${res.frames} frames, ${res.width}×${res.height} @ ${res.fps} fps)`);
  }
  return 0;
}

async function installSkillCmd(args: Args, write: Write): Promise<number> {
  const { installSkill } = await import("./install-skill.ts");
  const res = installSkill({
    dir: flag(args, "dir"),
    dryRun: args.flags.has("dry-run"),
    yes: args.flags.has("yes"),
  });
  if (args.json) {
    write(JSON.stringify({ ok: true, command: "install-skill", ...res }));
    return 0;
  }
  const verb = res.dryRun ? "would write" : "wrote";
  for (const f of res.files) write(`${verb} ${f.destination} (${f.bytes} B, ${f.action})`);
  if (res.dryRun) write(`dry-run: no files written. Re-run with --yes to install into ${res.target}`);
  else write(`installed ${res.files.length} file(s) into ${res.target}`);
  return 0;
}

async function diffCmd(fileA: string, args: Args, write: Write): Promise<number> {
  const fileB = args.positional[2];
  if (!fileB) throw usage("wisp diff needs two files", "pass e.g. wisp diff old.wisp.json new.wisp.json");
  // Authored JSON for the semantic diff; engine-parsed docs for rendering.
  const rawA = readDocRaw(fileA), rawB = readDocRaw(fileB);
  const { diffDocs, changedStateFrames, renderDiffSheet } = await import("./diff.ts");
  const { changes } = diffDocs(rawA, rawB);

  let rendered: { layer: string; state: string; diffRatio: number }[] | undefined;
  const outArg = flag(args, "out");
  const out = outArg === undefined ? undefined : outPath(outArg);
  if (out) {
    const core = await loadCore();
    const mk = (raw: WispDoc, f: string) => {
      const res = core.parse(raw);
      if (!res.doc) throw new CliError(res.diagnostics[0] ?? diag("E100", f, "document did not parse", "run `wisp validate` for details"));
      return res.doc;
    };
    const docA = mk(rawA, fileA), docB = mk(rawB, fileB);
    const scale = flagNum(args, "scale", docA.artboard.width > 320 ? 0.5 : 1);
    const frames = changedStateFrames((d) => core.createInstance(d, { seed: flagNum(args, "seed", 1) }), docA, docB, scale);
    rendered = frames.map((f) => ({ layer: f.layer, state: f.state, diffRatio: Math.round(f.diffRatio * 10000) / 10000 }));
    if (frames.length) writeFileSync(out, renderDiffSheet(frames));
  }

  const different = changes.length > 0 || (rendered?.length ?? 0) > 0;
  if (args.json) {
    write(JSON.stringify({ ok: !different, command: "diff", a: fileA, b: fileB, changes, ...(rendered ? { renderedChanged: rendered, ...(rendered.length ? { output: out } : {}) } : {}) }));
  } else {
    if (!changes.length) write("no semantic differences");
    for (const c of changes) write(c.message);
    if (rendered) {
      if (rendered.length) {
        write(`rendering changed in ${rendered.length} state(s): ${rendered.map((r) => `${r.layer}=${r.state} (${(r.diffRatio * 100).toFixed(1)}%)`).join(", ")}`);
        write(`wrote ${out}`);
      } else write("rendering identical in every state");
    }
  }
  return different ? 1 : 0;
}

async function fontCmd(action: string | undefined, args: Args, write: Write): Promise<number> {
  const { documentGlyphs, FontSubsetError, rangeGlyphs, subsetFont, updateEmbeddedFont } = await import("./font-embed.ts");
  const file = args.positional[2];
  const name = flag(args, "name");
  const font = flag(args, "file");
  const explicitChars = flag(args, "chars");
  const rangeNames = args.flags.get("range") ?? [];
  const fromDoc = args.flags.has("from-doc");
  const hint = 'use wisp font embed <doc> --name ui --file Font.ttf [--chars "…" | --from-doc] [--range ascii|latin1|digits]';
  if (action !== "embed" || !file || !name || !font || args.positional.length !== 3) {
    throw usage("font embed needs a document, --name, and --file", hint);
  }
  if (explicitChars !== undefined && fromDoc) throw usage("choose either --chars or --from-doc", hint);
  let rangeChars = "";
  for (const r of rangeNames) {
    const glyphs = rangeGlyphs(r);
    if (glyphs === null) {
      throw usage(`unknown font range "${r}"`, "use --range ascii, --range latin1, or --range digits");
    }
    rangeChars += glyphs;
  }
  const source = readText(file);
  const doc = readDocRaw(file, source);
  if (!doc || !Array.isArray(doc.nodes)) {
    throw new CliError(diag("E103", "/nodes", "expected a document with a nodes array", "run wisp validate for details"));
  }
  let chars = rangeChars;
  try {
    if (explicitChars !== undefined) chars += explicitChars;
    else if (fromDoc || rangeNames.length === 0) chars += documentGlyphs(doc, name);
  } catch (error) {
    throw new CliError(diag("E150", file, (error as Error).message, "fix the text template or pass --chars"));
  }
  if (!chars) throw usage(`no characters to embed for "${name}"`, "add text nodes using this font, pass --range ascii|latin1|digits, or pass --chars explicitly");

  const subsetterFlag = flag(args, "subsetter") ?? "builtin";
  if (subsetterFlag !== "builtin" && subsetterFlag !== "fonttools") {
    throw usage(`unknown --subsetter "${subsetterFlag}"`, "use --subsetter builtin (default, no dependencies) or --subsetter fonttools (needs pyftsubset)");
  }
  let outcome: ReturnType<typeof subsetFont>;
  try { outcome = subsetFont(font, chars, subsetterFlag); }
  catch (error) {
    if (!(error instanceof FontSubsetError)) throw error;
    const remedy = error.code === "FONT_TOOL"
      ? "pyftsubset was not found: drop --subsetter fonttools to use the built-in subsetter, or install FontTools (python3 -m pip install fonttools)"
      : "pass a readable static TrueType font with glyf outlines";
    throw new CliError(diag(error.code, font, error.message, remedy));
  }
  const subset = outcome.bytes;
  const target = realpathSync(file);
  const staging = mkdtempSync(join(dirname(target), ".wisp-font-"));
  try {
    const next = join(staging, "document.json");
    const updated = updateEmbeddedFont(source, name, subset.toString("base64"));
    writeFileSync(next, updated, { mode: statSync(target).mode & 0o777 });
    if (readText(target) !== source) {
      throw new CliError(diag("E100", file, "document changed while subsetting the font", "rerun font embed on the current file"));
    }
    renameSync(next, target);
  } finally { rmSync(staging, { recursive: true, force: true }); }
  const fullBytes = statSync(font).size;
  const report = {
    ok: true, command: "font embed", file, name, bytes: subset.length, fullBytes,
    subsetter: subsetterFlag,
    ...(outcome.glyphs === undefined ? {} : { glyphs: outcome.glyphs, sourceGlyphs: outcome.sourceGlyphs }),
    chars: [...new Set([...chars])].length,
  };
  if (args.json) write(JSON.stringify(report));
  else {
    const glyphText = outcome.glyphs === undefined ? "" : `, ${outcome.glyphs}/${outcome.sourceGlyphs} glyphs, ${[...new Set([...chars])].length} characters`;
    write(`embedded ${name} in ${file}: ${subset.length} of ${fullBytes} bytes (${subsetterFlag}${glyphText})`);
  }
  return 0;
}

async function textCmd(textArg: string | undefined, args: Args, write: Write): Promise<number> {
  const { textToNode } = await import("./text.ts");
  if (textArg === undefined) throw usage('wisp text needs a string', 'pass e.g. wisp text "Hello" --font path/to/font.ttf --size 48');
  const fontPath = flag(args, "font");
  if (!fontPath) throw usage("wisp text needs --font <file.ttf|otf>", "pass a font file from disk, e.g. --font /System/Library/Fonts/Supplemental/Arial.ttf (its license is your responsibility)");
  const size = flagNum(args, "size", 48);
  if (size <= 0) throw usage("--size must be positive", "pass --size <px>");
  const alignRaw = flag(args, "align") ?? "left";
  if (!["left", "center", "right"].includes(alignRaw)) throw usage(`--align must be left|center|right, got "${alignRaw}"`, "pass --align left, center or right");
  let fontData: Buffer;
  try { fontData = readFileSync(fontPath); }
  catch { throw new CliError(diag("E100", fontPath, `cannot read font file "${fontPath}"`, "check the path exists and is a .ttf or .otf you may use")); }
  let result: ReturnType<typeof textToNode>;
  try {
    result = textToNode(textArg, fontData, {
      size,
      id: flag(args, "id"),
      fill: flag(args, "fill"),
      align: alignRaw as "left" | "center" | "right",
      x: flagNum(args, "x", 0),
      y: flagNum(args, "y", 0),
      letterSpacing: flagNum(args, "letter-spacing", 0),
      singlePath: args.flags.has("single-path"),
    });
  } catch (e) {
    throw new CliError(diag("E100", fontPath, `could not parse font "${fontPath}": ${(e as Error).message}`, "use a TrueType/OpenType font file (.ttf/.otf)"));
  }
  const outArg = flag(args, "out");
  const out = outArg === undefined ? undefined : outPath(outArg);
  const meta = { glyphs: result.glyphs, width: result.width, warnings: result.warnings };
  if (out) {
    writeFileSync(out, JSON.stringify(result.node, null, 2) + "\n");
    if (args.json) write(JSON.stringify({ ok: true, command: "text", output: out, ...meta }));
    else {
      for (const w of result.warnings) write(`warning: ${w}`);
      write(`wrote ${out} (${result.glyphs} glyphs, ${result.width}px wide at ${size}px — static geometry, paste into a document's nodes)`);
    }
  } else if (args.json) {
    write(JSON.stringify({ ok: true, command: "text", node: result.node, ...meta }));
  } else {
    for (const w of result.warnings) console.error(`warning: ${w}`);
    write(JSON.stringify(result.node, null, 2));
  }
  return 0;
}

// npm links its bin executable to the bundled entry point.
const invokedPath = process.argv[1];
if (invokedPath && existsSync(invokedPath) && realpathSync(invokedPath) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}


