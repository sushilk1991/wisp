/**
 * L214 (CLI lint, round 2 P2d): a shape that can never be seen —
 * fully transparent paint, zero area, or hidden/invisible with nothing
 * ever animating `visible`/`opacity` for it. Runs in the CLI alongside
 * the engine's lint() (core is engine-owned), merged by `wisp lint`.
 */
import type { Diagnostic, Node, Paint, WispDoc } from "../core/types.ts";
import { childNodes } from "../core/props.ts";

function colorAlpha(color: string, palette: Record<string, string>): number | null {
  let c = color.trim();
  if (c.startsWith("$")) {
    const resolved = palette[c.slice(1)];
    if (!resolved) return null;
    c = resolved;
  }
  c = c.toLowerCase();
  if (c === "transparent") return 0;
  const hex = c.match(/^#([0-9a-f]{4}|[0-9a-f]{8})$/);
  if (hex) {
    const h = hex[1]!;
    return h.length === 4 ? parseInt(h[3]! + h[3]!, 16) / 255 : parseInt(h.slice(6), 16) / 255;
  }
  if (/^#[0-9a-f]{3}$/.test(c) || /^#[0-9a-f]{6}$/.test(c)) return 1;
  const m = c.match(/^rgba\(([^)]+)\)$/);
  if (m) return parseFloat(m[1]!.split(",")[3] ?? "1");
  if (/^rgb\(/.test(c)) return 1;
  return null; // unknown format: do not guess
}

function paintTransparent(paint: Paint | null | undefined, palette: Record<string, string>): boolean {
  if (paint === null || paint === undefined) return true;
  if (typeof paint === "string") return colorAlpha(paint, palette) === 0;
  return paint.stops.every((s) => colorAlpha(s.color, palette) === 0);
}

function pathHasArea(d: string): boolean {
  const nums = (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, any = false;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    any = true;
    minX = Math.min(minX, nums[i]!); maxX = Math.max(maxX, nums[i]!);
    minY = Math.min(minY, nums[i + 1]!); maxY = Math.max(maxY, nums[i + 1]!);
  }
  return any && maxX > minX && maxY > minY;
}

/** Every property path driven anywhere (clips, poses, bindings, oscillators). */
export function drivenProps(doc: WispDoc): Set<string> {
  const out = new Set<string>();
  const addPose = (poseName: string, seen = new Set<string>()) => {
    if (seen.has(poseName)) return;
    seen.add(poseName);
    const p = doc.poses?.[poseName];
    if (!p) return;
    if (p.$extends) addPose(p.$extends, seen);
    Object.keys(p).filter((k) => k !== "$extends").forEach((k) => out.add(k));
  };
  for (const name of Object.keys(doc.poses ?? {})) addPose(name);
  for (const clip of Object.values(doc.clips ?? {})) {
    Object.keys(clip.tracks ?? {}).forEach((k) => out.add(k));
    Object.keys(clip.osc ?? {}).forEach((k) => out.add(k));
    (clip.poses ?? []).forEach((pk) => addPose(pk.pose));
  }
  for (const layer of doc.machine?.layers ?? []) {
    for (const s of Object.values(layer.states)) if (s.pose) addPose(s.pose);
  }
  for (const b of doc.bindings ?? []) out.add(b.target);
  return out;
}

export function lintInvisible(doc: WispDoc): Diagnostic[] {
  const palette = doc.palette ?? {};
  const driven = drivenProps(doc);
  const clipIds = new Set<string>();
  const collectClips = (nodes: Node[]) => {
    for (const node of nodes) {
      if (node.clip) clipIds.add(node.clip);
      const kids = childNodes(node);
      if (kids) collectClips(kids);
    }
  };
  collectClips(doc.nodes);
  const out: Diagnostic[] = [];
  const hint = "give it a visible paint/area, animate visible/opacity somewhere, or delete the shape";

  const walk = (nodes: Node[], pointer: string, ancestorsHidden: boolean, ancestorIds: string[]) => {
    nodes.forEach((n, i) => {
      const ptr = `${pointer}/${i}`;
      const flag = (why: string) => out.push({
        severity: "warning", code: "L214", path: ptr,
        message: `shape "${n.id}" can never be seen: ${why}`, hint,
      });
      const selfHidden = n.visible === false;
      const hidden = selfHidden || ancestorsHidden;
      if (!clipIds.has(n.id) && (n.type === "path" || n.type === "ellipse" || n.type === "rect")) {
        const strokeVisible = !!n.stroke && colorAlpha(n.stroke.color, palette) !== 0 && n.stroke.width > 0;
        const fillTransparent = paintTransparent(n.fill, palette);
        let zeroArea = false;
        if (!strokeVisible) {
          if (n.type === "ellipse") zeroArea = !(n.rx > 0 && n.ry > 0);
          else if (n.type === "rect") zeroArea = !(n.width > 0 && n.height > 0);
          else zeroArea = !pathHasArea(n.d);
        }
        if (fillTransparent && !strokeVisible) flag("fill and stroke are fully transparent");
        else if (zeroArea) flag("zero area");
        else if (hidden) {
          const ids = [n.id, ...ancestorIds];
          const rescuable = ids.some((id) => driven.has(`${id}.visible`) || driven.has(`${id}.opacity`));
          if (!rescuable) flag("hidden and nothing ever animates visible/opacity for it or an ancestor");
        } else if ((n.opacity ?? 1) === 0 && !driven.has(`${n.id}.opacity`) && !ancestorIds.some((id) => driven.has(`${id}.opacity`))) {
          flag("opacity is 0 and nothing ever animates opacity for it");
        }
      }
      const kids = childNodes(n);
      if (kids) walk(kids, `${ptr}/children`, hidden, [...ancestorIds, n.id]);
    });
  };
  walk(doc.nodes, "/nodes", false, []);
  return out;
}
