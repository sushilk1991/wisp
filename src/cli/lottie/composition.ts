import { arePathsMorphCompatible, formatPath, lerpPath } from "../../core/path.ts";
import type { GroupNode, Node, PathNode, RectNode } from "../../core/types.ts";
import { rawShape } from "./geometry.ts";
import { shapes } from "./shapes.ts";
import { array, at, checkDepth, finite, invalid, object, text, type Obj, type Site } from "./source.ts";
import { numeric, readCurve, shapeTransform, type Timeline } from "./timeline.ts";

type Layer = { data: Obj; site: Site; index?: number; parent?: number; type: number };
type Asset = { data: Obj; site: Site; id: string };

export function compositionAssets(root: Obj): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  if (root.assets === undefined) return assets;
  for (const [i, raw] of array(root.assets, { path: "/assets" }).entries()) {
    const site = { path: `/assets/${i}` };
    const data = object(raw, site);
    if (typeof data.id !== "string" || !data.id || assets.has(data.id)) invalid(at(site, "id"), "asset id must be a unique nonempty string");
    assets.set(data.id, { data, site, id: data.id });
  }
  return assets;
}

function clipContents(nodes: Node[], shape: RectNode | PathNode, id: string): Node[] {
  shape.visible = false;
  return [shape, { id, type: "group", clip: shape.id, children: nodes }];
}

function masks(nodes: Node[], layer: Layer, clock: Timeline, id: string, depth: number): Node[] {
  if (layer.data.masksProperties === undefined) return nodes;
  const site = at(layer.site, "masksProperties"), { ctx } = clock;
  const active = array(layer.data.masksProperties, site).map((value, i) => ({ site: at(site, i), data: object(value, at(site, i)) }))
    .filter(({ data }) => data.mode !== "n");
  if (!active.length) return nodes;
  for (const [index, entry] of active.entries()) {
    const { data, site } = entry;
    const fixed = (field: string, expected: number) => data[field] === undefined || (() => {
      const val = numeric(data[field], at(site, field), ctx);
      return !val.keys.length && val.rest === expected;
    })();
    if (!((index === 0 && data.mode === "a") || data.mode === "i") || data.inv || !fixed("o", 100) || !fixed("x", 0) || data.f !== undefined) {
      for (const mask of active) ctx.loss(mask.site, "MASK", "mask stack omitted because it requires union, inversion, subtract, variable opacity, expansion, or feathering");
      return nodes;
    }
  }
  // Each mask adds a group around the existing content, including nested precomps.
  const maskedDepth = depth + active.length;
  checkDepth(maskedDepth - 1, site);
  const checkContents = (children: Node[], level: number): void => {
    for (const node of children) {
      checkDepth(level, site);
      if (node.type === "group") checkContents(node.children, level + 1);
    }
  };
  checkContents(nodes, maskedDepth);
  const outlines = active.map(({ site, data }) => ({ site, curve: readCurve(data.pt, at(site, "pt"), ctx, rawShape) }));
  if (outlines.some(({ curve }) => curve.rest.at(-1)?.[0] !== "Z" || curve.keys.some((key) => !arePathsMorphCompatible(curve.rest, key.value)))) {
    for (const { site } of outlines) ctx.loss(site, "MASK", "mask stack omitted because an outline is open or changes topology");
    return nodes;
  }
  for (const { site, curve } of outlines) {
    const shapeId = ctx.id(`${id}_mask`, site);
    ctx.reservePath(curve.rest.length * (curve.keys.length || 1), site, curve.rest.length);
    const d = clock.add(shapeId, "d", curve, site, lerpPath, formatPath);
    nodes = clipContents(nodes, { id: shapeId, type: "path", d }, ctx.id(`${shapeId}_content`, site));
  }
  return nodes;
}

// An opaque, unstroked silhouette can be used as world-space clip geometry.
function simpleMatte(layer: Layer, clock: Timeline): boolean {
  const { data, site, type } = layer;
  if (type !== 4 || layer.parent !== undefined || data.hd || data.ddd || data.ao || data.bm || data.tt || data.ef || data.masksProperties) return false;
  if ((data.ip !== undefined && finite(data.ip, at(site, "ip")) > clock.ip)
    || (data.op !== undefined && finite(data.op, at(site, "op")) < clock.op)) return false;
  const opaque = (xf: Obj | undefined) => !xf?.o || ((xf.o as Obj).a !== 1 && (xf.o as Obj).k === 100 && !(xf.o as Obj).x);
  if (!opaque(data.ks as Obj | undefined)) return false;
  let items = array(data.shapes, at(site, "shapes")) as Obj[];
  while (items.length === 1 && items[0]?.ty === "gr" && !items[0].hd && !items[0].bm) {
    const group = Array.isArray(items[0].it) ? items[0].it as Obj[] : [];
    if (!opaque(group.find((item) => item?.ty === "tr"))) return false;
    items = group.filter((item) => item?.ty !== "tr");
  }
  if (items.length !== 2) return false;
  const [outline, fill] = items;
  if (!outline || !fill || !["rc", "el", "sh"].includes(String(outline.ty)) || fill.ty !== "fl"
    || items.some((item) => item.hd || item.bm) || !opaque(fill)) return false;
  const color = fill.c as Obj | undefined;
  if (!color || color.a === 1 || color.x || !Array.isArray(color.k) || (color.k[3] !== undefined && color.k[3] !== 1)) return false;
  if (outline.ty === "sh" && (outline.ks as Obj | undefined)?.a === 1) return false;
  return true;
}

function precompClock(layer: Layer, parent: Timeline, first: number, last: number): Timeline | undefined {
  const { data, site } = layer, { ctx } = parent;
  const stretch = data.sr === undefined ? 1 : finite(data.sr, at(site, "sr"));
  const start = data.st === undefined ? 0 : finite(data.st, at(site, "st"));
  if (stretch <= 0 && data.tm === undefined) {
    ctx.loss(at(site, "sr"), "TIME_STRETCH", "precomposition with nonpositive time stretch omitted");
    return undefined;
  }
  if (data.tm === undefined) return parent.child(first, last, (first - start) / stretch, 1 / stretch);
  const remapSite = at(site, "tm");
  const curve = numeric(data.tm, remapSite, ctx);
  if (!curve.keys.length) return parent.child(first, last, curve.rest * parent.ctx.sourceFr, 0);
  // A single linear piece which covers the active placement is an affine clock.
  const next = curve.keys.findIndex((key) => key.frame > first);
  const left = curve.keys[next - 1], right = curve.keys[next];
  if (left && right && right.frame >= last && right.from === "linear" && right.value >= left.value) {
    const rate = (right.value - left.value) * ctx.sourceFr / (right.frame - left.frame);
    return parent.child(first, last, left.value * ctx.sourceFr + (first - left.frame) * rate, rate);
  }
  ctx.loss(remapSite, "TIME_REMAP", "non-affine precomposition time remap replaced by its ordinary start and stretch", "approximated");
  return stretch > 0 ? parent.child(first, last, (first - start) / stretch, 1 / stretch) : undefined;
}

/** Flatten each placement into its own branch while sharing the root track sink. */
export function composition(raw: unknown, site: Site, clock: Timeline, assets: Map<string, Asset>, ancestry: string[] = []): Node[] {
  const { ctx, ip, op } = clock;
  checkDepth(ancestry.length * 3, site);
  const list = array(raw, site);
  ctx.reserveLayers(list.length, site);
  const byIndex = new Map<number, Layer>();
  const layers = list.map((value, i): Layer => {
    const location = at(site, i);
    const data = object(value, location);
    const loc = { ...location, layer: text(data.nm, `Layer ${i + 1}`) };
    const type = finite(data.ty, at(loc, "ty"));
    const index = data.ind === undefined ? undefined : finite(data.ind, at(loc, "ind"));
    const parent = data.parent === undefined ? undefined : finite(data.parent, at(loc, "parent"));
    if (index !== undefined && byIndex.has(index)) invalid(at(loc, "ind"), "duplicate layer index");
    const layer = { data, site: loc, type, index, parent };
    if (index !== undefined) byIndex.set(index, layer);
    return layer;
  });
  const matteSources = new Set<Layer>();
  const mattes = new Map<Layer, Layer>();
  const clippedSources = new Set<Layer>();
  for (const [i, layer] of layers.entries()) {
    const { data, site, type } = layer;
    ctx.inspectExpressions(data, site);
    const deferred: Record<number, [string, string]> = { 2: ["IMAGE", "image"], 5: ["TEXT", "live text"], 6: ["AUDIO", "audio"], 13: ["3D", "camera"] };
    if (![0, 1, 3, 4].includes(type)) {
      const [code, label] = deferred[type] ?? ["LAYER", `layer type ${type}`];
      ctx.loss(site, code, `${label} layer omitted`);
    }
    if (data.ddd) ctx.loss(at(site, "ddd"), "3D", "3D layer omitted");
    if (data.bm) ctx.loss(at(site, "bm"), "BLEND", "layer blend mode omitted");
    if (data.ao && data.ddd) ctx.loss(at(site, "ao"), "AUTO_ORIENT", "3D orientation along motion omitted");
    if (data.tt) {
      const source = data.tp === undefined ? layers[i - 1] : byIndex.get(finite(data.tp, at(site, "tp")));
      if (source) matteSources.add(source);
      if (data.tt === 1 && source && simpleMatte(source, clock)) {
        mattes.set(layer, source);
        clippedSources.add(source);
      } else ctx.loss(at(site, "tt"), "MATTE", "track matte omitted because it is not a simple opaque alpha silhouette");
    }
    if (data.td) matteSources.add(layer);
    if (data.ef !== undefined) array(data.ef, at(site, "ef")).forEach((_, i) => ctx.loss(at(at(site, "ef"), i), "EFFECT", "effect omitted"));
    if (data.st !== undefined) finite(data.st, at(site, "st"));
    if (data.sr !== undefined) finite(data.sr, at(site, "sr"));
  }
  const nodes: Node[] = [];
  const matteClips = new Map<Layer, string>();
  const transform = (part: Layer, branchId: string, content: Node[], inheritOnly: boolean): GroupNode => {
    const location = at(part.site, "ks");
    if (part.data.ddd) {
      ctx.loss(location, "PARENT_3D", "3D parent transform cannot be inherited");
      return { id: branchId, type: "group", children: content };
    }
    return shapeTransform(part.data.ks === undefined ? {} : object(part.data.ks, location), location, clock, branchId, content, inheritOnly, part.data.ao ? at(part.site, "ao") : undefined);
  };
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
    if (matteSources.has(layer) && !clippedSources.has(layer)) ctx.loss(site, "MATTE_SOURCE", "matte source was kept out of the ordinary paint stack");
    if (data.hd || data.ddd || matteSources.has(layer) || ![0, 1, 4].includes(type)) continue;
    const layerIn = data.ip === undefined ? ip : finite(data.ip, at(site, "ip"));
    const layerOut = data.op === undefined ? op : finite(data.op, at(site, "op"));
    if (layerOut < layerIn) invalid(site, "layer out point precedes its in point");
    const id = ctx.id(site.layer!, site);
    let children = type === 4 ? shapes(data.shapes, at(site, "shapes"), clock) : [];
    if (type === 1) {
      const sw = finite(data.sw, at(site, "sw")), sh = finite(data.sh, at(site, "sh"));
      if (sw <= 0 || sh <= 0 || typeof data.sc !== "string" || !/^#[a-f\d]{6}$/i.test(data.sc)) invalid(site, "invalid solid layer dimensions or color");
      children.push({ type: "rect", id: ctx.id(`${id}_solid`, site), cx: sw / 2, cy: sh / 2, width: sw, height: sh, fill: data.sc });
    } else if (type === 0) {
      const asset = typeof data.refId === "string" ? assets.get(data.refId) : undefined;
      if (!asset || asset.data.layers === undefined || ancestry.includes(asset.id)) invalid(at(site, "refId"), "missing or cyclic precomposition reference");
      const first = Math.max(layerIn, ip), last = Math.min(layerOut, op);
      if (first > last || (first === last && !(ip === op && first >= layerIn && first < layerOut))) continue;
      const child = precompClock(layer, clock, first, last);
      if (!child) continue;
      children = composition(asset.data.layers, at(asset.site, "layers"), child, assets, [...ancestry, asset.id]);
      const width = finite(data.w ?? asset.data.w, at(site, "w"));
      const height = finite(data.h ?? asset.data.h, at(site, "h"));
      if (width <= 0 || height <= 0) invalid(site, "precomposition viewport must be positive");
      children = clipContents(children, { type: "rect", id: ctx.id(`${id}_viewport`, site), cx: width / 2, cy: height / 2, width, height }, ctx.id(`${id}_viewport_content`, site));
    }
    const matte = mattes.get(layer);
    children = masks(children, layer, clock, id, 1 + ancestors.length + Number(!!matte));
    let branch = transform(layer, id, children, false);
    branch.visible = ip >= layerIn && ip < layerOut;
    const gates = [{ t: clock.seconds(ip), v: branch.visible }];
    if (layerIn > ip && layerIn < op && layerIn < layerOut) gates.push({ t: clock.seconds(layerIn), v: true });
    if (layerOut > ip && layerOut < op && layerIn < layerOut) gates.push({ t: clock.seconds(layerOut), v: false });
    clock.put(id, "visible", gates, site);
    for (const parent of ancestors) branch = transform(parent, ctx.id(`${id}_parent_${parent.site.layer}`, site), [branch], true);
    if (matte) {
      let clip = matteClips.get(matte);
      if (!clip) {
        const content = shapes(matte.data.shapes, at(matte.site, "shapes"), clock);
        let mask = content[0];
        while (mask?.type === "group") mask = mask.children[0];
        if (!mask) invalid(matte.site, "alpha silhouette has no geometry");
        mask.visible = false;
        clip = mask.id;
        matteClips.set(matte, clip);
        nodes.push(transform(matte, ctx.id(`${id}_matte`, matte.site), content, false));
      }
      branch = { id: ctx.id(`${id}_matted`, site), type: "group", clip, children: [branch] };
    }
    nodes.push(branch);
  }
  return nodes;
}
