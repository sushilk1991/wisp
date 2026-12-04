import { formatPath } from "../../core/path.ts";
import type { Node, PathSeg } from "../../core/types.ts";
import { geometry, type Geometry, type Item } from "./geometry.ts";
import { polystar } from "./polystar.ts";
import { applyPaint } from "./paint.ts";
import { array, at, checkDepth, invalid, object, text, type Obj, type Site } from "./source.ts";
import { shapeTransform, type Timeline } from "./timeline.ts";

type Part = { geometry: Geometry; trim?: Item };
type Pass = { item: Item; parts: Part[]; output: Node[] };

function paintPass({ item, parts, output }: Pass, clock: Timeline): void {
  const { ctx } = clock;
  const stroke = item.data.ty === "st";
  const trim = parts[0]?.trim;
  const compound = parts.length > 1 && (!stroke || trim?.data.m === 2) && parts.every((part) => part.trim === trim);
  if (compound && parts.every((part) => part.geometry.outline)) {
    // The reference visits trim modifier shapes in authored order for m=2.
    const sequence = stroke ? [...parts].reverse() : parts;
    const outline: PathSeg[] = sequence.flatMap((part) => part.geometry.outline!);
    ctx.reservePath(outline.length, item.site);
    const id = ctx.id(text(item.data.nm, "compound"), item.site);
    output.push(applyPaint({ id, type: "path", d: formatPath(outline) }, item, trim, clock));
    return;
  }
  if (compound) ctx.loss(item.site, "COMPOUND_PAINT", "animated compound paint split into independent draws", "approximated");
  if (parts.length > 1 && !compound && parts.some((part) => part.trim?.data.m === 2)) {
    ctx.loss(item.site, "TRIM_SCOPE", "sequential trim across mixed modifier scopes treated as independent trims", "approximated");
  }
  for (const part of parts) {
    const source = part.geometry.item;
    const id = ctx.id(text(source.data.nm, "shape"), source.site);
    const ordered = stroke && (part.trim !== undefined || item.data.d !== undefined);
    output.push(applyPaint(part.geometry.make(id, ordered), item, part.trim, clock));
  }
}

export function shapes(raw: unknown, site: Site, clock: Timeline, depth = 0, inheritedPaint = false, inheritedTrim?: Item): Node[] {
  const { ctx } = clock;
  checkDepth(depth, site);
  const items = array(raw, site).map((value, index): Item => ({ site: at(site, index), data: object(value, at(site, index)) }));
  const paints: Pass[] = [];
  let trim = inheritedTrim;
  let hasGeometry = false;
  // A style affects geometry above it in its scope. Separate paint passes preserve
  // the source order even when several styles apply to the same geometry.
  const entries: Node[][] = [];
  for (const item of items.reverse()) {
    const { data, site: childSite } = item;
    if (data.hd === true || data.hd === 1) continue;
    if (data.bm) ctx.loss(at(childSite, "bm"), "BLEND", "shape blend mode omitted");
    switch (data.ty) {
      case "tr": break;
      case "fl": case "gf": case "st": {
        const output: Node[] = [];
        paints.push({ item, parts: [], output });
        entries.push(output);
        break;
      }
      case "tm":
        if (trim) ctx.loss(childSite, "TRIM_STACK", "only the last trim in an overlapping modifier stack was applied", "approximated");
        else trim = item;
        break;
      case "el": case "rc": case "sh": case "sr": {
        hasGeometry = true;
        if (paints.length) {
          const path = data.ty === "sr" ? polystar(item, clock) : geometry(item, clock);
          if (path) {
            ctx.reservePaintLinks(paints.length, childSite);
            for (const paint of paints) paint.parts.push({ geometry: path, trim });
          }
        }
        break;
      }
      case "gr": {
        if (trim?.data.m === 2) ctx.loss(trim.site, "TRIM_SCOPE", "sequential trim across groups is treated per group", "approximated");
        const children = shapes(data.it, at(childSite, "it"), clock, depth + 1, inheritedPaint || paints.length > 0, trim);
        const groupItems = array(data.it, at(childSite, "it"));
        const xfIndex = groupItems.findIndex((value) => (value as Obj)?.ty === "tr");
        const xfSite = at(at(childSite, "it"), xfIndex);
        const xf = xfIndex >= 0 ? object(groupItems[xfIndex], xfSite) : {};
        entries.push([shapeTransform(xf, xfSite, clock, ctx.id(text(data.nm, "group"), childSite), children)]);
        break;
      }
      default:
        if (typeof data.ty !== "string") invalid(at(childSite, "ty"), "expected a shape item type");
        if (data.ty === "gs") ctx.loss(childSite, "GRADIENT_STROKE", `gradient stroke (${text(data.nm, "stroke")}) omitted because Wisp strokes take a solid color`);
        else ctx.loss(childSite, "SHAPE", `shape item ${data.ty} (${text(data.nm, data.ty)}) omitted`);
    }
  }
  if (inheritedPaint && hasGeometry) ctx.loss(site, "PAINT_SCOPE", "paint from an enclosing scope omitted for nested geometry");
  for (const pass of paints) paintPass(pass, clock);
  return entries.flat();
}
