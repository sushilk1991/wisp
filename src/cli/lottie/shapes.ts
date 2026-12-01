import type { EllipseNode, Node, RectNode } from "../../core/types.ts";
import { array, at, checkDepth, clamp, firstValue, invalid, object, pair, scalar, text, type ImportContext, type Obj, type Site } from "./source.ts";
import { transform } from "./timeline.ts";

type Primitive = Omit<RectNode, "id"> | Omit<EllipseNode, "id">;
type Item = { data: Obj; site: Site };

function primitive({ data, site }: Item, ctx: ImportContext): Primitive {
  const [cx, cy] = pair(firstValue(data.p, at(site, "p"), ctx), at(site, "p"));
  const [width, height] = pair(firstValue(data.s, at(site, "s"), ctx), at(site, "s"));
  if (width < 0 || height < 0) invalid(at(site, "s"), "shape size must be nonnegative");
  if (data.ty === "el") return { type: "ellipse", cx, cy, rx: width / 2, ry: height / 2 };
  const radius = data.r === undefined ? 0 : scalar(firstValue(data.r, at(site, "r"), ctx), at(site, "r"));
  return { type: "rect", cx, cy, width, height, radius: clamp(radius, 0, Math.min(width, height) / 2) };
}

export function rgb(value: unknown, site: Site): string {
  const channels = array(value, site, 4);
  if (channels.length < 3) invalid(site, "expected at least three color channels");
  const bytes = channels.slice(0, 3).map((channel, i) => Math.floor(clamp(scalar(channel, at(site, i)), 0, 1) * 255));
  return `rgb(${bytes.join(",")})`;
}

export function shapes(raw: unknown, site: Site, ctx: ImportContext, depth = 0, inheritedPaint = false): Node[] {
  checkDepth(depth, site);
  const items = array(raw, site).map((value, index): Item => ({ site: at(site, index), data: object(value, at(site, index)) }));
  const nodes: Node[] = [];
  const paints: { item: Item; parts: Item[]; output: Node[] }[] = [];
  // A style affects geometry above it in its scope. Separate paint passes preserve
  // the source order even when several styles apply to the same geometry.
  const entries: Node[][] = [];
  for (const item of items.reverse()) {
    const { data, site: childSite } = item;
    if (data.hd === true || data.hd === 1) continue;
    if (data.bm) ctx.loss(at(childSite, "bm"), "BLEND", "shape blend mode omitted");
    switch (data.ty) {
      case "tr": break;
      case "fl": {
        const output: Node[] = [];
        paints.push({ item, parts: [], output });
        entries.push(output);
        break;
      }
      case "el": case "rc":
        for (const paint of paints) paint.parts.push(item);
        break;
      case "gr": {
        const children = shapes(data.it, at(childSite, "it"), ctx, depth + 1, inheritedPaint || paints.length > 0);
        const groupItems = array(data.it, at(childSite, "it"));
        const xfIndex = groupItems.findIndex((value) => (value as Obj)?.ty === "tr");
        const xfSite = at(at(childSite, "it"), xfIndex);
        const xf = xfIndex >= 0 ? transform(object(groupItems[xfIndex], xfSite), xfSite, ctx) : {};
        nodes.push({ ...xf, id: ctx.id(text(data.nm, "group"), childSite), type: "group", children });
        entries.push([nodes[nodes.length - 1]]);
        break;
      }
      default:
        if (typeof data.ty !== "string") invalid(at(childSite, "ty"), "expected a shape item type");
        ctx.loss(childSite, "SHAPE", `shape item ${data.ty} (${text(data.nm, data.ty)}) is outside the static shape subset`);
    }
  }
  if (inheritedPaint && items.some(({ data }) => data.ty === "rc" || data.ty === "el")) {
    ctx.loss(site, "PAINT_SCOPE", "paint from an enclosing scope omitted for nested geometry");
  }
  for (const { item, parts, output } of paints) {
    const fill = rgb(firstValue(item.data.c, at(item.site, "c"), ctx), at(item.site, "c"));
    const opacity = item.data.o === undefined ? 1 : clamp(scalar(firstValue(item.data.o, at(item.site, "o"), ctx), at(item.site, "o")) / 100, 0, 1);
    const fillRule = item.data.r === 2 ? "evenodd" : "nonzero";
    if (parts.length > 1) ctx.loss(item.site, "COMPOUND_PAINT", "compound paint split into primitive draws", "approximated");
    for (const part of parts) output.push({ ...primitive(part, ctx), id: ctx.id(text(part.data.nm, "shape"), part.site), opacity, fill, fillRule });
  }
  return entries.flat();
}
