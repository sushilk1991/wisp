/**
 * Bones, skins and constraints: the pure arithmetic of SPEC §22.
 *
 * Everything here is a function of its arguments, so a second engine has one file to mirror and
 * the same fixtures to pass. The order of operations is the one the spec writes down (§22.5):
 * lengths and distances are `sqrt(x·x + y·y)`, a count derived from a length uses `ceil(x − 1e-9)`,
 * and nothing calls a library `hypot`.
 */
import type { BoneNode, BonesNode, Mat, Node, PathSeg, Skin } from "./types.ts";
import { identity, invert, mul, nodeLocalMatrix } from "./mat.ts";
import { evalCubic1D, parsePath } from "./path.ts";

const DEG = Math.PI / 180;
/** Uniform parameter steps per cubic when measuring a length (the SPEC §3.3 rule). */
const MEASURE_STEPS = 16;
/** A segment is never split into more parts than this (SPEC §17). */
export const MAX_PARTS_PER_SEGMENT = 64;
/** The limb is never exactly straight or exactly folded: margin on the reach, as a fraction of it. */
export const IK_REACH_MARGIN = 1e-6;
/** A target nearer the pivot than this fraction of the reach is pushed along the animated pose. */
export const IK_PIVOT_ZONE = 1e-3;

// ─────────────────────────────── Run shorthand ───────────────────────────────

/** Ids of the bones a `bones` run expands to: `<id>1 … <id>N` for N + 1 points. */
export function runBoneIds(id: string, pointCount: number): string[] {
  const out: string[] = [];
  for (let i = 1; i < pointCount; i++) out.push(`${id}${i}`);
  return out;
}

/**
 * Replace every `bones` run by nested `bone` nodes and fill in every omitted `from`, so the rest of
 * the engine only ever meets explicit bones. Returns the same array when nothing changes.
 */
export function expandBoneNodes(nodes: Node[], parentTo?: [number, number]): Node[] {
  let changed = false;
  const out: Node[] = [];
  for (const node of nodes) {
    if (node.type === "bones") {
      out.push(expandRun(node));
      changed = true;
    } else if (node.type === "bone") {
      const from: [number, number] = node.from ?? parentTo ?? [0, 0];
      const kids = node.children ?? [];
      const nextKids = expandBoneNodes(kids, node.to);
      if (node.from === undefined || node.children === undefined || nextKids !== kids) {
        out.push({ ...node, from: [from[0], from[1]], children: nextKids });
        changed = true;
      } else {
        out.push(node);
      }
    } else if (node.type === "group") {
      const nextKids = expandBoneNodes(node.children);
      if (nextKids !== node.children) {
        out.push({ ...node, children: nextKids });
        changed = true;
      } else {
        out.push(node);
      }
    } else {
      out.push(node);
    }
  }
  return changed ? out : nodes;
}

function expandRun(run: BonesNode): Node {
  const ids = runBoneIds(run.id, run.points.length);
  const last = run.points[run.points.length - 1];
  let inner: Node[] = expandBoneNodes(run.children ?? [], last ? [last[0], last[1]] : undefined);
  for (let i = ids.length - 1; i >= 0; i--) {
    const bone: BoneNode = {
      type: "bone",
      id: ids[i],
      from: [run.points[i][0], run.points[i][1]],
      to: [run.points[i + 1][0], run.points[i + 1][1]],
      children: inner,
    };
    if (i === 0) {
      if (run.opacity !== undefined) bone.opacity = run.opacity;
      if (run.visible !== undefined) bone.visible = run.visible;
      if (run.clip !== undefined) bone.clip = run.clip;
      if (run.note !== undefined) bone.note = run.note;
    }
    inner = [bone];
  }
  return inner[0];
}

/** Every `bones` run of a scope: run id → the ids of its bones. */
export function collectBoneRuns(nodes: readonly Node[], into: Map<string, string[]> = new Map()): Map<string, string[]> {
  for (const n of nodes) {
    if (n.type === "bones") into.set(n.id, runBoneIds(n.id, n.points.length));
    const kids = n.type === "group" ? n.children : n.type === "bone" || n.type === "bones" ? n.children : undefined;
    if (kids) collectBoneRuns(kids, into);
  }
  return into;
}

/** Expand run ids in a `bones` list: a run's id stands for all of its bones, in order. */
export function expandBoneList(list: readonly string[], runs: ReadonlyMap<string, string[]>): string[] {
  const out: string[] = [];
  for (const id of list) {
    const run = runs.get(id);
    if (run) out.push(...run);
    else out.push(id);
  }
  return out;
}

// ─────────────────────────────── Subdivision ───────────────────────────────

function dist(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Length of a cubic as the polyline through 16 uniform parameter steps (SPEC §3.3). */
export function cubicLength(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
): number {
  let px = x0;
  let py = y0;
  let acc = 0;
  for (let k = 1; k <= MEASURE_STEPS; k++) {
    const t = k / MEASURE_STEPS;
    const qx = k === MEASURE_STEPS ? x3 : evalCubic1D(x0, x1, x2, x3, t);
    const qy = k === MEASURE_STEPS ? y3 : evalCubic1D(y0, y1, y2, y3, t);
    acc += dist(px, py, qx, qy);
    px = qx;
    py = qy;
  }
  return acc;
}

/** `n = min(64, max(1, ceil(len / detail − 1e-9)))`. */
export function partsForLength(len: number, detail: number): number {
  const n = Math.ceil(len / detail - 1e-9);
  if (!(n >= 1)) return 1;
  return n > MAX_PARTS_PER_SEGMENT ? MAX_PARTS_PER_SEGMENT : n;
}

/**
 * How many parts each normalised segment of the authored `d` is split into: 0 for `M`, the part
 * count for `L` and `C`, and for `Z` the part count of the closing edge (0 when the subpath already
 * ends on its start). These counts are computed once and reused for every value the `d` takes.
 */
export function planSubdivision(segs: PathSeg[], detail: number): number[] {
  const counts: number[] = new Array(segs.length);
  let cx = 0, cy = 0, sx = 0, sy = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s[0] === "M") {
      cx = sx = s[1];
      cy = sy = s[2];
      counts[i] = 0;
    } else if (s[0] === "L") {
      counts[i] = partsForLength(dist(cx, cy, s[1], s[2]), detail);
      cx = s[1];
      cy = s[2];
    } else if (s[0] === "C") {
      counts[i] = partsForLength(cubicLength(cx, cy, s[1], s[2], s[3], s[4], s[5], s[6]), detail);
      cx = s[5];
      cy = s[6];
    } else {
      counts[i] = cx === sx && cy === sy ? 0 : partsForLength(dist(cx, cy, sx, sy), detail);
      cx = sx;
      cy = sy;
    }
  }
  return counts;
}

/** Number of segments `subdivide` produces for these counts. */
export function subdividedSegmentCount(segs: PathSeg[], counts: number[]): number {
  let n = 0;
  for (let i = 0; i < segs.length; i++) n += segs[i][0] === "M" ? 1 : segs[i][0] === "Z" ? counts[i] + 1 : counts[i];
  return n;
}

function pushSplit(
  out: PathSeg[],
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
  n: number,
): void {
  // De Casteljau: for k = 0 … n − 2 take the first 1 / (n − k) of what remains.
  for (let k = 0; k < n - 1; k++) {
    const t = 1 / (n - k);
    const ax = x0 + (x1 - x0) * t, ay = y0 + (y1 - y0) * t;
    const bx = x1 + (x2 - x1) * t, by = y1 + (y2 - y1) * t;
    const cx = x2 + (x3 - x2) * t, cy = y2 + (y3 - y2) * t;
    const dx = ax + (bx - ax) * t, dy = ay + (by - ay) * t;
    const ex = bx + (cx - bx) * t, ey = by + (cy - by) * t;
    const fx = dx + (ex - dx) * t, fy = dy + (ey - dy) * t;
    out.push(["C", ax, ay, dx, dy, fx, fy]);
    x0 = fx; y0 = fy;
    x1 = ex; y1 = ey;
    x2 = cx; y2 = cy;
  }
  out.push(["C", x1, y1, x2, y2, x3, y3]);
}

function pushLine(out: PathSeg[], ax: number, ay: number, bx: number, by: number, n: number): void {
  // A line is the cubic with control points at 1/3 and 2/3.
  pushSplit(
    out,
    ax, ay,
    ax + (bx - ax) * (1 / 3), ay + (by - ay) * (1 / 3),
    ax + (bx - ax) * (2 / 3), ay + (by - ay) * (2 / 3),
    bx, by,
    n,
  );
}

/**
 * Subdivide normalised segments with the stored counts: every `L` becomes cubics, a closing edge is
 * written out before its `Z`, every cubic is split into its parts. `segs` must have the structure the
 * counts were planned for.
 */
export function subdivide(segs: PathSeg[], counts: number[]): PathSeg[] {
  const out: PathSeg[] = [];
  let cx = 0, cy = 0, sx = 0, sy = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s[0] === "M") {
      cx = sx = s[1];
      cy = sy = s[2];
      out.push(["M", cx, cy]);
    } else if (s[0] === "L") {
      pushLine(out, cx, cy, s[1], s[2], counts[i]);
      cx = s[1];
      cy = s[2];
    } else if (s[0] === "C") {
      pushSplit(out, cx, cy, s[1], s[2], s[3], s[4], s[5], s[6], counts[i]);
      cx = s[5];
      cy = s[6];
    } else {
      if (counts[i] > 0) pushLine(out, cx, cy, sx, sy, counts[i]);
      out.push(["Z"]);
      cx = sx;
      cy = sy;
    }
  }
  return out;
}

/** Number of points (coordinate pairs) of subdivided segments: 1 per `M`, 3 per `C`. */
export function pointCount(segs: PathSeg[]): number {
  let n = 0;
  for (let i = 0; i < segs.length; i++) n += segs[i][0] === "M" ? 1 : segs[i][0] === "C" ? 3 : 0;
  return n;
}

/** The points of subdivided segments as a flat `[x0, y0, x1, y1, …]`, in order. */
export function flattenPoints(segs: PathSeg[], out?: Float64Array): Float64Array {
  const pts = out ?? new Float64Array(pointCount(segs) * 2);
  let o = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s[0] === "M") {
      pts[o++] = s[1]; pts[o++] = s[2];
    } else if (s[0] === "C") {
      pts[o++] = s[1]; pts[o++] = s[2];
      pts[o++] = s[3]; pts[o++] = s[4];
      pts[o++] = s[5]; pts[o++] = s[6];
    }
  }
  return pts;
}

/** Rebuild segments of the structure of `template` from a flat point list. */
export function segsFromPoints(template: PathSeg[], pts: Float64Array): PathSeg[] {
  const out: PathSeg[] = new Array(template.length);
  let o = 0;
  for (let i = 0; i < template.length; i++) {
    const kind = template[i][0];
    if (kind === "M") {
      out[i] = ["M", pts[o], pts[o + 1]];
      o += 2;
    } else if (kind === "C") {
      out[i] = ["C", pts[o], pts[o + 1], pts[o + 2], pts[o + 3], pts[o + 4], pts[o + 5]];
      o += 6;
    } else {
      out[i] = ["Z"];
    }
  }
  return out;
}

// ─────────────────────────────── Shares ───────────────────────────────

/** Default `falloff`: a quarter of the shortest listed bone. */
export function defaultFalloff(boneLengths: readonly number[]): number {
  let shortest = Infinity;
  for (const l of boneLengths) if (l < shortest) shortest = l;
  return Number.isFinite(shortest) && shortest > 0 ? shortest * 0.25 : 1;
}

/** Default `detail`: half the falloff, between 2 and 8. */
export function defaultDetail(falloff: number): number {
  const d = falloff * 0.5;
  return d < 2 ? 2 : d > 8 ? 8 : d;
}

/** Distance from `q` to the segment `a → b`. */
export function segmentDistance(qx: number, qy: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = qx - ax;
  const wy = qy - ay;
  const vv = vx * vx + vy * vy;
  let t = vv > 0 ? (wx * vx + wy * vy) / vv : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = wx - t * vx;
  const dy = wy - t * vy;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * For each listed bone, the list indices of the bone itself and the listed bones below it.
 * `parentInList[k]` is the list index of bone k's parent bone, or −1 for the root.
 */
export function listedSubtrees(parentInList: readonly number[]): number[][] {
  const below: number[][] = parentInList.map((_, k) => [k]);
  // A parent is always listed before its children, so walking backwards accumulates subtrees.
  for (let k = parentInList.length - 1; k > 0; k--) {
    const p = parentInList[k];
    if (p >= 0) below[p].push(...below[k]);
  }
  return below;
}

/**
 * Automatic shares of one point (SPEC §22.2): `share(b) = smoothstep(0, falloff, out(b) − in(b))`,
 * 1 when no listed bone is outside `b`'s subtree.
 */
export function computeShares(
  qx: number,
  qy: number,
  boneSegs: readonly number[], // [ax, ay, bx, by] per listed bone
  below: readonly number[][],
  falloff: number,
  out: number[] = [],
): number[] {
  const n = below.length;
  const d: number[] = new Array(n);
  for (let k = 0; k < n; k++) {
    const o = k * 4;
    d[k] = segmentDistance(qx, qy, boneSegs[o], boneSegs[o + 1], boneSegs[o + 2], boneSegs[o + 3]);
  }
  for (let k = 0; k < n; k++) {
    const sub = below[k];
    if (sub.length === n) {
      out[k] = 1;
      continue;
    }
    let dIn = Infinity;
    for (let j = 0; j < sub.length; j++) if (d[sub[j]] < dIn) dIn = d[sub[j]];
    let dOut = Infinity;
    for (let j = 0; j < n; j++) {
      if (d[j] < dOut && sub.indexOf(j) < 0) dOut = d[j];
    }
    let u = (dOut - dIn) / falloff;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    out[k] = u * u * (3 - 2 * u);
  }
  out.length = n;
  return out;
}

/** Shares from one explicit weight row: a bone's share is the weight of itself and the bones below it. */
export function sharesFromWeights(row: readonly number[], below: readonly number[][], out: number[] = []): number[] {
  for (let k = 0; k < below.length; k++) {
    let sum = 0;
    const sub = below[k];
    for (let j = 0; j < sub.length; j++) sum += row[sub[j]];
    out[k] = sum < 0 ? 0 : sum > 1 ? 1 : sum;
  }
  out.length = below.length;
  return out;
}

/** Weights equivalent to a share row (for `inspect --skin`): a bone's share less those of its listed children. */
export function weightsFromShares(shares: readonly number[], parentInList: readonly number[]): number[] {
  const w = shares.slice();
  for (let k = 1; k < shares.length; k++) {
    const p = parentInList[k];
    if (p >= 0) w[p] -= shares[k];
  }
  for (let k = 0; k < w.length; k++) if (w[k] < 0) w[k] = 0;
  return w;
}

/** Per-point shares in the packed form `deformPoints` reads: only the non-zero ones, in list order. */
export interface PackedShares {
  /** `start[p] … start[p + 1]` are point p's entries. */
  start: Int32Array;
  bone: Uint8Array;
  share: Float64Array;
}

export function packShares(rows: readonly (readonly number[])[]): PackedShares {
  let total = 0;
  for (const row of rows) for (const s of row) if (s > 0) total++;
  const start = new Int32Array(rows.length + 1);
  const bone = new Uint8Array(total);
  const share = new Float64Array(total);
  let e = 0;
  for (let p = 0; p < rows.length; p++) {
    start[p] = e;
    const row = rows[p];
    for (let k = 0; k < row.length; k++) {
      if (row[k] > 0) {
        bone[e] = k;
        share[e] = row[k];
        e++;
      }
    }
  }
  start[rows.length] = e;
  return { start, bone, share };
}

// ─────────────────────────────── A skin, prepared ───────────────────────────────

/** What is fixed about a skinned path once the document is loaded (SPEC §22.2 "Preparation"). */
export interface SkinGeometry {
  falloff: number;
  detail: number;
  /** Parts per normalised segment of the authored `d`. */
  counts: number[];
  /** The authored `d`, subdivided: the structure of what is drawn. */
  template: PathSeg[];
  /** The subdivided authored points in the space of the skin root's parent (bind pose). */
  bindQ: Float64Array;
  /** Per point, the share of each listed bone. */
  rows: number[][];
}

/**
 * Prepare a skin. `toAnchor` maps the path's own coordinates into the space of the skin root's
 * parent in the bind pose; `boneSegs` is `[fromX, fromY, toX, toY]` per listed bone in that space;
 * `parentInList[k]` is the list index of bone k's parent bone (−1 for the root).
 * Returns null when the subdivided path would exceed `maxSegs`.
 */
export function buildSkinGeometry(
  baseSegs: PathSeg[],
  toAnchor: Mat,
  boneSegs: readonly number[],
  parentInList: readonly number[],
  skin: Pick<Skin, "falloff" | "detail" | "weights">,
  maxSegs: number,
): SkinGeometry | null {
  const lengths: number[] = [];
  for (let k = 0; k < parentInList.length; k++) {
    const o = k * 4;
    lengths.push(dist(boneSegs[o], boneSegs[o + 1], boneSegs[o + 2], boneSegs[o + 3]));
  }
  const falloff = typeof skin.falloff === "number" && skin.falloff > 0 ? skin.falloff : defaultFalloff(lengths);
  const detail = typeof skin.detail === "number" && skin.detail >= 1 ? skin.detail : defaultDetail(falloff);
  const counts = planSubdivision(baseSegs, detail);
  if (subdividedSegmentCount(baseSegs, counts) > maxSegs) return null;
  const template = subdivide(baseSegs, counts);
  const bindQ = flattenPoints(template);
  const nPts = bindQ.length >> 1;
  for (let p = 0; p < nPts; p++) {
    const x = bindQ[p * 2], y = bindQ[p * 2 + 1];
    bindQ[p * 2] = toAnchor[0] * x + toAnchor[2] * y + toAnchor[4];
    bindQ[p * 2 + 1] = toAnchor[1] * x + toAnchor[3] * y + toAnchor[5];
  }
  const below = listedSubtrees(parentInList);
  const weights = skin.weights;
  const useWeights = Array.isArray(weights) && weights.length === nPts;
  const rows: number[][] = new Array(nPts);
  for (let p = 0; p < nPts; p++) {
    const row = useWeights ? weights![p] : undefined;
    rows[p] = row && row.length === parentInList.length
      ? sharesFromWeights(row, below)
      : computeShares(bindQ[p * 2], bindQ[p * 2 + 1], boneSegs, below, falloff);
  }
  return { falloff, detail, counts, template, bindQ, rows };
}

/** A skinned path of a document, resolved for tools and lints (the engine prepares its own the same way). */
export interface DocSkin {
  pathId: string;
  /** Listed bones with run ids expanded, root first. */
  bones: string[];
  parentInList: number[];
  /** `[fromX, fromY, toX, toY]` per listed bone. */
  boneSegs: number[];
  /** True when the authored path has a closed subpath. */
  closed: boolean;
  /** Null when the bone list is not valid or the path cannot be prepared. */
  geometry: SkinGeometry | null;
}

/** Every skinned path of a scope, prepared from its nodes in the bind pose. */
export function resolveDocSkins(sceneNodes: Node[], maxSegs: number): DocSkin[] {
  const runs = collectBoneRuns(sceneNodes);
  const info = new Map<string, { node: Node; parent: string | null; bind: Mat }>();
  const paths: Node[] = [];
  const walk = (list: Node[], parent: string | null, parentMat: Mat): void => {
    for (const n of list) {
      // The bind pose: every bone at 0, every other node at its authored transform.
      const local = n.type === "bone"
        ? identity()
        : nodeLocalMatrix(n.x ?? 0, n.y ?? 0, n.origin?.[0] ?? (n.type === "text" ? (n.at?.[0] ?? 0) : 0), n.origin?.[1] ?? (n.type === "text" ? (n.at?.[1] ?? 0) : 0), n.rotation ?? 0, n.skewX ?? 0, n.scaleX ?? 1, n.scaleY ?? 1);
      const bind = mul(parentMat, local);
      info.set(n.id, { node: n, parent, bind });
      if (n.type === "path" && n.skin) paths.push(n);
      const kids = n.type === "group" ? n.children : n.type === "bone" ? n.children : undefined;
      if (kids) walk(kids, n.id, bind);
    }
  };
  walk(expandBoneNodes(sceneNodes), null, identity());

  const out: DocSkin[] = [];
  for (const n of paths) {
    if (n.type !== "path" || !n.skin) continue;
    const bones = Array.isArray(n.skin.bones) ? expandBoneList(n.skin.bones, runs) : [];
    const parentInList: number[] = [];
    const boneSegs: number[] = [];
    let ok = bones.length > 0;
    for (let k = 0; k < bones.length && ok; k++) {
      const b = info.get(bones[k]);
      if (!b || b.node.type !== "bone" || bones.indexOf(bones[k]) !== k) { ok = false; break; }
      const pIdx = b.parent === null ? -1 : bones.indexOf(b.parent);
      if (k > 0 && (pIdx < 0 || pIdx >= k)) { ok = false; break; }
      parentInList.push(k === 0 ? -1 : pIdx);
      const from = b.node.from ?? [0, 0];
      boneSegs.push(from[0], from[1], b.node.to[0], b.node.to[1]);
    }
    const parsed = parsePath(n.d);
    const closed = parsed.ok && parsed.segs.some((s) => s[0] === "Z");
    let geometry: SkinGeometry | null = null;
    if (ok && parsed.ok) {
      const root = info.get(bones[0])!;
      const anchor = root.parent === null ? null : info.get(root.parent)!.bind;
      const inv = anchor ? invert(anchor) : identity();
      if (inv) geometry = buildSkinGeometry(parsed.segs, mul(inv, info.get(n.id)!.bind), boneSegs, parentInList, n.skin, maxSegs);
    }
    out.push({ pathId: n.id, bones, parentInList, boneSegs, closed, geometry });
  }
  return out;
}

// ─────────────────────────────── Deformation ───────────────────────────────

/**
 * Move every point by its bones (SPEC §22.2). `q` holds the points in the space of the skin root's
 * parent (bind pose); for each bone with a share, from the last listed to the first,
 * `q ← from + R(share · rotation) · (q − from) + share · (x, y)`; the result is mapped by `m`
 * (the root's parent to the path's own space) into `out`.
 *
 * `pose` is `[fromX, fromY, rotationDeg, x, y]` per listed bone.
 */
export function deformPoints(
  out: Float64Array,
  q: Float64Array,
  shares: PackedShares,
  pose: Float64Array,
  m: Mat,
): void {
  const { start, bone, share } = shares;
  const nBones = pose.length / 5;
  const cosFull = new Float64Array(nBones);
  const sinFull = new Float64Array(nBones);
  for (let k = 0; k < nBones; k++) {
    const a = pose[k * 5 + 2] * DEG;
    cosFull[k] = Math.cos(a);
    sinFull[k] = Math.sin(a);
  }
  const ma = m[0], mb = m[1], mc = m[2], md = m[3], me = m[4], mf = m[5];
  const nPts = q.length >> 1;
  for (let p = 0; p < nPts; p++) {
    let x = q[p * 2];
    let y = q[p * 2 + 1];
    for (let e = start[p + 1] - 1; e >= start[p]; e--) {
      const k = bone[e];
      const s = share[e];
      const o = k * 5;
      const fx = pose[o];
      const fy = pose[o + 1];
      let c: number, sn: number, tx: number, ty: number;
      if (s === 1) {
        c = cosFull[k];
        sn = sinFull[k];
        tx = pose[o + 3];
        ty = pose[o + 4];
      } else {
        const a = s * pose[o + 2] * DEG;
        c = Math.cos(a);
        sn = Math.sin(a);
        tx = s * pose[o + 3];
        ty = s * pose[o + 4];
      }
      const rx = x - fx;
      const ry = y - fy;
      x = fx + (c * rx - sn * ry) + tx;
      y = fy + (sn * rx + c * ry) + ty;
    }
    out[p * 2] = ma * x + mc * y + me;
    out[p * 2 + 1] = mb * x + md * y + mf;
  }
}

// ─────────────────────────────── Inverse kinematics ───────────────────────────────

/** `δ − 360 · floor((δ + 180) / 360)`: the difference taken the shorter way round, in [−180, 180). */
export function wrapDegrees(delta: number): number {
  return delta - 360 * Math.floor((delta + 180) / 360);
}

/** `r + mix · wrap(ik − r)`. */
export function mixRotation(animated: number, solved: number, mix: number): number {
  return animated + mix * wrapDegrees(solved - animated);
}

export interface IkProblem {
  /** The first bone: pivot `from`, its animated `x`, `y`, `rotation`. */
  fromUx: number; fromUy: number; xU: number; yU: number; rU: number;
  /** One bone: its tip. Two bones: unused. */
  toUx: number; toUy: number;
  /** The second bone, when there is one. */
  two: boolean;
  fromVx: number; fromVy: number; xV: number; yV: number; rV: number; toVx: number; toVy: number;
  /** The target in the space of the first bone's parent. */
  tx: number; ty: number;
  bend: 1 | -1;
  soften: number;
}

export interface IkSolution {
  /** Solved rotations in degrees (the second is 0 for one bone). */
  u: number;
  v: number;
}

/**
 * The solve of SPEC §22.3. Returns null on a step where it must do nothing (a degenerate length).
 */
export function solveIk(p: IkProblem): IkSolution | null {
  const r0x = p.fromUx + p.xU;
  const r0y = p.fromUy + p.yU;
  let ax: number, ay: number, bx = 0, by = 0;
  if (p.two) {
    ax = p.fromVx + p.xV - p.fromUx;
    ay = p.fromVy + p.yV - p.fromUy;
    bx = p.toVx - p.fromVx;
    by = p.toVy - p.fromVy;
  } else {
    ax = p.toUx - p.fromUx;
    ay = p.toUy - p.fromUy;
  }
  const l1 = Math.sqrt(ax * ax + ay * ay);
  const l2 = p.two ? Math.sqrt(bx * bx + by * by) : 0;
  const reach = l1 + l2;
  if (p.two) {
    if (!((l1 < l2 ? l1 : l2) > IK_REACH_MARGIN * reach)) return null;
  } else if (!(l1 >= 1e-9)) {
    return null;
  }
  const alpha1 = Math.atan2(ay, ax);
  const alpha2 = p.two ? Math.atan2(by, bx) : 0;

  let vx = p.tx - r0x;
  let vy = p.ty - r0y;
  let d = Math.sqrt(vx * vx + vy * vy);
  const zone = IK_PIVOT_ZONE * reach;
  if (d < zone) {
    // Target on the pivot: lean on the animated pose so rounding never picks the direction.
    const ru = p.rU * DEG;
    const cu = Math.cos(ru), su = Math.sin(ru);
    // The first bone's animated direction, and the animated tip relative to the pivot.
    let fx = cu * ax - su * ay;
    let fy = su * ax + cu * ay;
    if (p.two) {
      const rv = (p.rU + p.rV) * DEG;
      const cv = Math.cos(rv), sv = Math.sin(rv);
      const tipx = fx + (cv * bx - sv * by);
      const tipy = fy + (sv * bx + cv * by);
      if (Math.sqrt(tipx * tipx + tipy * tipy) >= 1e-9) {
        fx = tipx;
        fy = tipy;
      }
    }
    const fl = Math.sqrt(fx * fx + fy * fy);
    const k = (zone - d) / fl;
    vx += k * fx;
    vy += k * fy;
    d = Math.sqrt(vx * vx + vy * vy);
  }
  const gamma = Math.atan2(vy, vx);
  if (!p.two) return { u: (gamma - alpha1) / DEG, v: 0 };

  const s = p.soften;
  if (s > 0 && d > reach - s) d = reach - s * Math.exp(-(d - (reach - s)) / s);
  const lo = Math.abs(l1 - l2) + IK_REACH_MARGIN * reach;
  const hi = reach - IK_REACH_MARGIN * reach;
  d = d < lo ? lo : d > hi ? hi : d;

  let ca = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  ca = ca < -1 ? -1 : ca > 1 ? 1 : ca;
  let cb = (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2);
  cb = cb < -1 ? -1 : cb > 1 ? 1 : cb;
  const a = Math.acos(ca);
  const b = Math.acos(cb);
  return {
    u: (gamma - p.bend * a - alpha1) / DEG,
    v: (alpha1 + p.bend * (Math.PI - b) - alpha2) / DEG,
  };
}

/** Default `bend`: the sign the two bones have as drawn, 1 when they are drawn in line. */
export function defaultBend(ax: number, ay: number, bx: number, by: number): { bend: 1 | -1; inLine: boolean } {
  const cross = ax * by - ay * bx;
  const l1 = Math.sqrt(ax * ax + ay * ay);
  const l2 = Math.sqrt(bx * bx + by * by);
  if (Math.abs(cross) <= 1e-9 * l1 * l2) return { bend: 1, inLine: true };
  return { bend: cross > 0 ? 1 : -1, inLine: false };
}

/** The angle from `t` to `p`, in degrees: `deg(atan2(t × p, t · p))`; 0 when `p` is shorter than 1e-9. */
export function trailingAngle(tx: number, ty: number, px: number, py: number): number {
  if (Math.sqrt(px * px + py * py) < 1e-9) return 0;
  return Math.atan2(tx * py - ty * px, tx * px + ty * py) / DEG;
}

/** One bone's contribution to a `wave`: `ampᵢ · sin(2π · (freq · time − i · spread + phase))`. */
export function waveAngle(
  amp: number | readonly [number, number],
  i: number,
  n: number,
  freq: number,
  time: number,
  spread: number,
  phase: number,
): number {
  const a = typeof amp === "number" ? amp : n > 1 ? amp[0] + (amp[1] - amp[0]) * (i / (n - 1)) : amp[0];
  return a * Math.sin(2 * Math.PI * (freq * time - i * spread + phase));
}
