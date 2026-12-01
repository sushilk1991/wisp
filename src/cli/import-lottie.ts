/** Lottie JSON → Wisp document and source-located import findings. */
import { closeSync, constants, fstatSync, mkdirSync, mkdtempSync, openSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parse } from "../core/index.ts";
import { MAX_DOC_BYTES } from "../core/limits.ts";
import type { Diagnostic, WispDoc } from "../core/types.ts";
import { CliError, diag, type Write } from "./common.ts";
import { MAX_RASTER_DIM, MAX_RASTER_PIXELS } from "./raster-limits.ts";
import { MAX_ARCHIVE_BYTES, unpackLottie } from "./lottie/dotlottie.ts";
import { composition, compositionAssets } from "./lottie/composition.ts";
import { finite, ImportContext, invalid, object, text, type Finding } from "./lottie/source.ts";
import { installPlayback } from "./lottie/markers.ts";
import { Timeline } from "./lottie/timeline.ts";

export type ImportResult = { doc?: WispDoc; warnings: Finding[]; diagnostics: Diagnostic[] };

export function importLottie(source: string, fallback = "Imported Lottie"): ImportResult {
  const ctx = new ImportContext();
  try {
    if (Buffer.byteLength(source) > MAX_DOC_BYTES) invalid({ path: "" }, "source exceeds 8 MiB");
    let raw: unknown;
    try { raw = JSON.parse(source); }
    catch { invalid({ path: "" }, "source is not valid JSON"); }
    const root = object(raw, { path: "" });
    const width = finite(root.w, { path: "/w" }), height = finite(root.h, { path: "/h" });
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_RASTER_DIM || height > MAX_RASTER_DIM || width * height > MAX_RASTER_PIXELS) {
      invalid({ path: "/w" }, "invalid artboard dimensions or CLI raster budget exceeded");
    }
    const fr = finite(root.fr, { path: "/fr" }), ip = finite(root.ip, { path: "/ip" }), op = finite(root.op, { path: "/op" });
    if (fr <= 0 || ip >= op || (op - ip) / fr > 1e9) invalid({ path: "/fr" }, "expected a positive rate and playback duration within Wisp limits");
    ctx.sourceFr = fr;
    const clock = new Timeline(ip, op, fr, ctx);
    if (root.ddd === 1 || root.ddd === true) ctx.loss({ path: "/ddd" }, "3D", "3D composition projection omitted");
    if (root.slots !== undefined && Object.keys(object(root.slots, { path: "/slots" })).length) ctx.loss({ path: "/slots" }, "SLOT", "composition slot overrides omitted");
    const nodes = composition(root.layers, { path: "/layers" }, clock, compositionAssets(root));
    const name = text(root.nm, fallback);
    const doc: WispDoc = { wisp: "0.1", name, description: `Imported from Lottie. No host inputs or pointer listeners.`, artboard: { width, height, background: null }, nodes };
    installPlayback(doc, root.markers, clock);
    const checked = parse(JSON.stringify(doc, null, 2) + "\n");
    return { doc: checked.doc ? doc : undefined, warnings: ctx.findings, diagnostics: checked.diagnostics };
  } catch (error) {
    const diagnostic = error instanceof CliError ? error.diag : diag("LOTTIE_INTERNAL", "", "unexpected failure in the Lottie converter", "report this failure with a minimal Lottie file");
    return { warnings: ctx.findings, diagnostics: [diagnostic] };
  }
}

function readSource(file: string, limit: number): Buffer {
  const descriptor = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > limit) invalid({ path: file }, `expected a regular file of at most ${limit / 1024 ** 2} MiB`);
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const count = readSync(descriptor, bytes, used, bytes.length - used, null);
      if (count === 0) break;
      used += count;
    }
    if (used !== stat.size) invalid({ path: file }, "source size changed while reading");
    return bytes.subarray(0, used);
  } finally {
    closeSync(descriptor);
  }
}

export function importLottieFile(file: string, out: string, reportPath: string | undefined, json: boolean, write: Write, animation?: string): number {
  let result: ImportResult;
  let animationId: string | undefined;
  try {
    const packed = extname(file).toLowerCase() === ".lottie";
    if (animation !== undefined && !packed) invalid({ path: file }, "--animation is only available for dotLottie archives");
    const bytes = readSource(file, packed ? MAX_ARCHIVE_BYTES : MAX_DOC_BYTES);
    const bundle = packed ? unpackLottie(bytes, animation) : undefined;
    animationId = bundle?.animationId;
    const source = bundle?.source ?? new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    result = importLottie(source, animationId ?? text(basename(file, extname(file)), "Imported Lottie"));
    if (bundle) result.warnings.unshift(...bundle.warnings);
  } catch (error) {
    result = { diagnostics: [error instanceof CliError ? error.diag : diag("LOTTIE_IO", file, "cannot read Lottie input", "check the input path and encoding")], warnings: [] };
  }
  const payload = { ok: !!result.doc, command: "import lottie", animationId, output: result.doc ? out : undefined, warnings: result.warnings, diagnostics: result.diagnostics };
  if (result.doc) {
    const files = [[out, result.doc], ...(reportPath ? [[reportPath, payload] as const] : [])] as const;
    const staged: { dir: string; from: string; to: string }[] = [];
    try {
      const input = realpathSync(file);
      const used = new Set([input]);
      for (const [target, value] of files) {
        const parent = resolve(dirname(target));
        mkdirSync(parent, { recursive: true });
        const to = join(realpathSync(parent), basename(target));
        if (used.has(to)) invalid({ path: target }, "input, output and report must use different paths");
        used.add(to);
        const dir = mkdtempSync(join(parent, ".wisp-lottie-"));
        const from = join(dir, "output.json");
        staged.push({ dir, from, to });
        writeFileSync(from, JSON.stringify(value, null, 2) + "\n");
      }
      for (const { from, to } of staged.reverse()) renameSync(from, to);
    } catch (error) {
      throw error instanceof CliError ? error : new CliError(diag("LOTTIE_IO", out, "could not write import output", "check the output and report paths"));
    } finally {
      for (const { dir } of staged) rmSync(dir, { recursive: true, force: true });
    }
  }
  if (json) write(JSON.stringify(payload));
  else {
    for (const entry of [...result.diagnostics, ...result.warnings]) {
      const layer = "layer" in entry && entry.layer ? `${entry.layer}: ` : "";
      write(`${entry.code} ${entry.path || "(root)"}: ${layer}${entry.message}`);
    }
    if (result.doc) write(`wrote ${out} (${result.warnings.length} warnings)`);
  }
  return result.doc ? 0 : 1;
}
