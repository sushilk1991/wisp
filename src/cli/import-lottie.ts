/** Lottie JSON → Wisp document and source-located import findings. */
import { closeSync, constants, fstatSync, mkdirSync, mkdtempSync, openSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parse } from "../core/index.ts";
import { MAX_DOC_BYTES } from "../core/limits.ts";
import type { Diagnostic, WispDoc } from "../core/types.ts";
import { CliError, diag, type Write } from "./common.ts";
import { MAX_RASTER_DIM, MAX_RASTER_PIXELS } from "./raster-limits.ts";
import { shapes } from "./lottie/shapes.ts";
import { array, at, checkDepth, finite, ImportContext, invalid, object, text, type Finding, type Obj, type Site } from "./lottie/source.ts";
import { shapeTransform, Timeline } from "./lottie/timeline.ts";

export type ImportResult = { doc?: WispDoc; warnings: Finding[]; diagnostics: Diagnostic[] };
type Layer = { data: Obj; site: Site; index?: number; parent?: number; type: number };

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
    const clock = new Timeline(ip, op, fr, ctx);
    const byIndex = new Map<number, Layer>();
    const layers = array(root.layers, { path: "/layers" }).map((value, i): Layer => {
      const path = `/layers/${i}`;
      const data = object(value, { path });
      const site = { path, layer: text(data.nm, `Layer ${i + 1}`) };
      const type = finite(data.ty, at(site, "ty"));
      const index = data.ind === undefined ? undefined : finite(data.ind, at(site, "ind"));
      const parent = data.parent === undefined ? undefined : finite(data.parent, at(site, "parent"));
      if (index !== undefined && byIndex.has(index)) invalid(at(site, "ind"), "duplicate layer index");
      const layer = { data, site, type, index, parent };
      if (index !== undefined) byIndex.set(index, layer);
      return layer;
    });
    if (root.ddd === 1 || root.ddd === true) ctx.loss({ path: "/ddd" }, "3D", "3D composition projection omitted");
    if (Array.isArray(root.markers)) root.markers.forEach((_, i) => ctx.loss({ path: `/markers/${i}` }, "MARKER", "marker import is deferred"));
    for (const { data, site, type } of layers) {
      const deferred: Record<number, [string, string]> = { 0: ["PRECOMP", "precomposition"], 2: ["IMAGE", "image"], 5: ["TEXT", "live text"], 6: ["AUDIO", "audio"], 13: ["3D", "camera"] };
      if (![1, 3, 4].includes(type)) {
        const [code, label] = deferred[type] ?? ["LAYER", `layer type ${type}`];
        ctx.loss(site, code, `${label} layer omitted`);
      }
      if (data.ddd) ctx.loss(at(site, "ddd"), "3D", "3D layer omitted");
      if (data.bm) ctx.loss(at(site, "bm"), "BLEND", "layer blend mode omitted");
      if (data.ao && data.ddd) ctx.loss(at(site, "ao"), "AUTO_ORIENT", "3D orientation along motion omitted");
      if (data.tt || data.td) ctx.loss(at(site, data.tt ? "tt" : "td"), "MATTE", "track matte relationship omitted");
      for (const [field, code, label] of [["masksProperties", "MASK", "mask"], ["ef", "EFFECT", "effect"]]) {
        if (data[field] !== undefined) array(data[field], at(site, field)).forEach((_, i) => ctx.loss(at(at(site, field), i), code, `${label} omitted`));
      }
      if (data.st !== undefined) finite(data.st, at(site, "st"));
      if (data.sr !== undefined && finite(data.sr, at(site, "sr")) <= 0) ctx.loss(at(site, "sr"), "TIME_STRETCH", "nonpositive stretch is outside the supported timing subset");
      // In lottie-web, st cancels in ordinary property key time and visibility.
      // sr only changes nested composition time, whose precomp layer is reported above.
    }
    const nodes = [];
    for (const layer of [...layers].reverse()) {
      const { data, site, type } = layer;
      const ancestors: Layer[] = [];
      const visited = new Set([layer]);
      for (let parent = layer.parent; parent !== undefined;) {
        const ancestor = byIndex.get(parent);
        if (!ancestor || visited.has(ancestor)) invalid(at(site, "parent"), "missing or cyclic parent reference");
        checkDepth(ancestors.length, site);
        visited.add(ancestor);
        ancestors.push(ancestor);
        parent = ancestor.parent;
      }
      if (data.hd || data.ddd || (type !== 1 && type !== 4)) continue;
      const id = ctx.id(site.layer!, site);
      const children = type === 4 ? shapes(data.shapes, at(site, "shapes"), clock) : [];
      if (type === 1) {
        const sw = finite(data.sw, at(site, "sw")), sh = finite(data.sh, at(site, "sh"));
        if (sw <= 0 || sh <= 0 || typeof data.sc !== "string" || !/^#[a-f\d]{6}$/i.test(data.sc)) invalid(site, "invalid solid layer dimensions or color");
        children.push({ type: "rect", id: ctx.id(`${id}_solid`, site), cx: sw / 2, cy: sh / 2, width: sw, height: sh, fill: data.sc });
      }
      const readTransform = (part: Layer, branchId: string, content: typeof children, inheritOnly: boolean) => {
        const location = at(part.site, "ks");
        if (part.data.ddd) {
          ctx.loss(location, "PARENT_3D", "3D parent transform cannot be inherited");
          return { id: branchId, type: "group" as const, children: content };
        }
        return shapeTransform(part.data.ks === undefined ? {} : object(part.data.ks, location), location, clock, branchId, content, inheritOnly, part.data.ao ? at(part.site, "ao") : undefined);
      };
      let branch = readTransform(layer, id, children, false);
      const layerIn = data.ip === undefined ? ip : finite(data.ip, at(site, "ip"));
      const layerOut = data.op === undefined ? op : finite(data.op, at(site, "op"));
      if (layerOut < layerIn) invalid(site, "layer out point precedes its in point");
      branch.visible = ip >= layerIn && ip < layerOut;
      const gates = [{ t: 0, v: branch.visible }];
      if (layerIn > ip && layerIn < op && layerIn < layerOut) gates.push({ t: clock.seconds(layerIn), v: true });
      if (layerOut > ip && layerOut < op && layerIn < layerOut) gates.push({ t: clock.seconds(layerOut), v: false });
      clock.put(id, "visible", gates, site);
      for (const parent of ancestors) {
        branch = readTransform(parent, ctx.id(`${id}_parent_${parent.site.layer}`, site), [branch], true);
      }
      nodes.push(branch);
    }
    const name = text(root.nm, fallback);
    const doc: WispDoc = { wisp: "0.1", name, description: `Imported from Lottie. No host inputs or pointer listeners.`, artboard: { width, height, background: null }, nodes };
    if (Object.keys(clock.tracks).length) {
      doc.clips = { playback: { duration: clock.seconds(op), loop: "once", tracks: clock.tracks } };
      doc.machine = { inputs: {}, layers: [{ name: "main", initial: "playback", states: { playback: { clip: "playback" } } }] };
    }
    const checked = parse(JSON.stringify(doc, null, 2) + "\n");
    return { doc: checked.doc ? doc : undefined, warnings: ctx.findings, diagnostics: checked.diagnostics };
  } catch (error) {
    const diagnostic = error instanceof CliError ? error.diag : diag("LOTTIE_INPUT", "", "could not convert this Lottie source", "check its property and layer structure");
    return { warnings: ctx.findings, diagnostics: [diagnostic] };
  }
}

function readSource(file: string): string {
  const descriptor = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > MAX_DOC_BYTES) invalid({ path: file }, "expected a regular JSON file of at most 8 MiB");
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const count = readSync(descriptor, bytes, used, bytes.length - used, null);
      if (count === 0) break;
      used += count;
    }
    if (used !== stat.size) invalid({ path: file }, "source size changed while reading");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used));
  } finally {
    closeSync(descriptor);
  }
}

export function importLottieFile(file: string, out: string, reportPath: string | undefined, json: boolean, write: Write): number {
  let result: ImportResult;
  try {
    if (extname(file).toLowerCase() === ".lottie") invalid({ path: file }, "dotLottie archives are deferred; supply Lottie JSON");
    result = importLottie(readSource(file), text(basename(file, extname(file)), "Imported Lottie"));
  } catch (error) {
    result = { diagnostics: [error instanceof CliError ? error.diag : diag("LOTTIE_IO", file, "cannot read UTF-8 Lottie JSON", "check the input path and encoding")], warnings: [] };
  }
  const payload = { ok: !!result.doc, command: "import lottie", output: result.doc ? out : undefined, warnings: result.warnings, diagnostics: result.diagnostics };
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
