import type {
  Clip,
  Ease,
  Keyframe,
  Node,
  Osc,
  PathSeg,
  RGBA,
  Value,
  WispDoc,
} from "./types.ts";
import { lerpColor, parseColor } from "./color.ts";
import { resolveEase, type EaseFn } from "./ease.ts";
import { arePathsMorphCompatible, lerpPath, parsePath } from "./path.ts";
import { hashString, valueNoise1D } from "./prng.ts";
import { hasOwn, nullDict } from "./limits.ts";
import { getPropKind, parsePropPath, type PropKind } from "./props.ts";
import { clamp, lerp } from "./util.ts";

export type InternalValue = number | boolean | RGBA | PathSeg[];

export interface CompiledKeyframe {
  t: number;
  v: InternalValue;
  easeFn: EaseFn;
  easeRaw?: Ease;
}

export interface CompiledTrack {
  propPath: string;
  kind: PropKind;
  keys: CompiledKeyframe[];
}

export interface CompiledOsc {
  wave: "sine" | "triangle" | "square" | "saw" | "noise";
  amp: number;
  freq: number;
  phase: number;
  bias: number;
  noiseSeed: number;
}

export interface CompiledClip {
  name: string;
  duration: number;
  loop: "loop" | "once" | "pingpong";
  tracks: Map<string, CompiledTrack>;
  osc: Map<string, CompiledOsc[]>;
  oscEnvIn: number;
  oscEnvOut: number;
  events: { t: number; name: string; data?: unknown }[];
  drivenProps: Set<string>;
}

/** Convert an authored property value into its typed internal representation. */
export function toInternalValue(
  kind: PropKind,
  raw: Value,
  palette?: Record<string, string>,
): InternalValue {
  switch (kind) {
    case "number":
      return raw as number;
    case "boolean":
      return raw as boolean;
    case "color": {
      const r = parseColor(raw as string, palette);
      return r.ok ? r.color : [0, 0, 0, 0];
    }
    case "path": {
      const r = parsePath(raw as string);
      return r.ok ? r.segs : [];
    }
  }
}

/** Interpolate two internal property values according to SPEC §3.1. */
export function mixInternalValue(
  kind: PropKind,
  from: InternalValue,
  to: InternalValue,
  w: number,
): InternalValue {
  if (w === 0) return from;
  if (w === 1) return to;
  switch (kind) {
    case "number":
      return lerp(from as number, to as number, w);
    case "boolean":
      return to;
    case "color":
      return lerpColor(from as RGBA, to as RGBA, w);
    case "path": {
      const pa = from as PathSeg[];
      const pb = to as PathSeg[];
      if (!arePathsMorphCompatible(pa, pb)) return pa;
      return lerpPath(pa, pb, w);
    }
  }
}

/** Deep equality check for two internal values (used by lint L201/L203). */
export function internalValuesEqual(kind: PropKind, a: InternalValue, b: InternalValue): boolean {
  switch (kind) {
    case "number":
      return Math.abs((a as number) - (b as number)) <= 1e-6;
    case "boolean":
      return a === b;
    case "color": {
      const ca = a as RGBA;
      const cb = b as RGBA;
      return (
        Math.abs(ca[0] - cb[0]) <= 1e-4 &&
        Math.abs(ca[1] - cb[1]) <= 1e-4 &&
        Math.abs(ca[2] - cb[2]) <= 1e-4 &&
        Math.abs(ca[3] - cb[3]) <= 1e-4
      );
    }
    case "path": {
      const pa = a as PathSeg[];
      const pb = b as PathSeg[];
      if (pa.length !== pb.length) return false;
      for (let i = 0; i < pa.length; i++) {
        const sa = pa[i];
        const sb = pb[i];
        if (sa[0] !== sb[0]) return false;
        for (let j = 1; j < sa.length; j++) {
          if (Math.abs((sa[j] as number) - (sb[j] as number)) > 1e-4) return false;
        }
      }
      return true;
    }
  }
}

/** Expand `<id>.scale` into `["<id>.scaleX", "<id>.scaleY"]`; otherwise returns `[propPath]`. */
export function expandScaleAlias(propPath: string): string[] {
  const p = parsePropPath(propPath);
  if (p && p.prop === "scale") {
    return [`${p.nodeId}.scaleX`, `${p.nodeId}.scaleY`];
  }
  return [propPath];
}

/** Resolve all poses with `$extends` inheritance and `scale` expansion. */
export function compilePoses(
  doc: Pick<WispDoc, "poses" | "palette">,
  nodeMap: Map<string, Node>,
): Map<string, Map<string, { kind: PropKind; value: InternalValue }>> {
  const rawPoses = doc.poses ?? {};
  const rawResolved = new Map<string, Record<string, Value>>();

  const resolveRaw = (name: string, stack: Set<string>): Record<string, Value> => {
    const cached = rawResolved.get(name);
    if (cached) return cached;
    const pose = hasOwn(rawPoses, name) ? rawPoses[name] : undefined;
    if (!pose || stack.has(name)) return nullDict<Value>();
    stack.add(name);
    const merged = nullDict<Value>();
    if (typeof pose.$extends === "string" && hasOwn(rawPoses, pose.$extends)) {
      const parent = resolveRaw(pose.$extends, stack);
      for (const [pk, pv] of Object.entries(parent)) merged[pk] = pv;
    }
    for (const [k, v] of Object.entries(pose)) {
      if (k !== "$extends") merged[k] = v as Value;
    }
    stack.delete(name);
    rawResolved.set(name, merged);
    return merged;
  };

  const out = new Map<string, Map<string, { kind: PropKind; value: InternalValue }>>();
  for (const name of Object.keys(rawPoses)) {
    const raw = resolveRaw(name, new Set());
    const map = new Map<string, { kind: PropKind; value: InternalValue }>();

    // First apply scale aliases, then explicit props so explicit scaleX/scaleY wins
    for (const [propPath, val] of Object.entries(raw)) {
      const parsed = parsePropPath(propPath);
      if (!parsed || parsed.prop !== "scale") continue;
      const node = nodeMap.get(parsed.nodeId);
      if (!node) continue;
      const iv = toInternalValue("number", val, doc.palette);
      map.set(`${parsed.nodeId}.scaleX`, { kind: "number", value: iv });
      map.set(`${parsed.nodeId}.scaleY`, { kind: "number", value: iv });
    }
    for (const [propPath, val] of Object.entries(raw)) {
      const parsed = parsePropPath(propPath);
      if (!parsed || parsed.prop === "scale") continue;
      const node = nodeMap.get(parsed.nodeId);
      if (!node) continue;
      const kind = getPropKind(node, parsed.prop);
      if (!kind) continue;
      map.set(propPath, { kind, value: toInternalValue(kind, val, doc.palette) });
    }
    out.set(name, map);
  }
  return out;
}

/** Compile all clips in a document or component into fast sampling structures. */
export function compileClips(
  doc: Pick<WispDoc, "clips" | "palette">,
  nodeMap: Map<string, Node>,
  compiledPoses: Map<string, Map<string, { kind: PropKind; value: InternalValue }>>,
): Map<string, CompiledClip> {
  const out = new Map<string, CompiledClip>();
  const rawClips = doc.clips ?? {};

  for (const [clipName, clip] of Object.entries(rawClips)) {
    const tracks = new Map<string, CompiledTrack>();
    const osc = new Map<string, CompiledOsc[]>();
    const drivenProps = new Set<string>();

    // 1. Expand pose keys into keyframes
    if (clip.poses && clip.poses.length > 0) {
      const poseTrackKeys = new Map<string, { kind: PropKind; keys: CompiledKeyframe[] }>();
      for (const pk of clip.poses) {
        const poseMap = compiledPoses.get(pk.pose);
        if (!poseMap) continue;
        const easeFn = resolveEase(pk.ease);
        for (const [propPath, entry] of poseMap) {
          let tr = poseTrackKeys.get(propPath);
          if (!tr) {
            tr = { kind: entry.kind, keys: [] };
            poseTrackKeys.set(propPath, tr);
          }
          tr.keys.push({ t: pk.t, v: entry.value, easeFn, easeRaw: pk.ease });
        }
      }
      for (const [propPath, tr] of poseTrackKeys) {
        tr.keys.sort((a, b) => a.t - b.t);
        tracks.set(propPath, { propPath, kind: tr.kind, keys: tr.keys });
        drivenProps.add(propPath);
      }
    }

    // 2. Explicit tracks (win over pose keys; explicit scaleX/scaleY wins over scale alias)
    if (clip.tracks) {
      const addTrack = (targetPath: string, rawVal: Keyframe[] | Value, kind: PropKind): void => {
        const keys: CompiledKeyframe[] = Array.isArray(rawVal)
          ? rawVal.map((kf) => ({
              t: kf.t,
              v: toInternalValue(kind, kf.v, doc.palette),
              easeFn: resolveEase(kf.ease),
              easeRaw: kf.ease,
            }))
          : [{ t: 0, v: toInternalValue(kind, rawVal, doc.palette), easeFn: resolveEase("linear"), easeRaw: "linear" }];
        tracks.set(targetPath, { propPath: targetPath, kind, keys });
        drivenProps.add(targetPath);
      };

      // Pass A: scale aliases first
      for (const [propPath, rawVal] of Object.entries(clip.tracks)) {
        const parsed = parsePropPath(propPath);
        if (!parsed || parsed.prop !== "scale") continue;
        if (!nodeMap.has(parsed.nodeId)) continue;
        addTrack(`${parsed.nodeId}.scaleX`, rawVal, "number");
        addTrack(`${parsed.nodeId}.scaleY`, rawVal, "number");
      }
      // Pass B: concrete props overwrite
      for (const [propPath, rawVal] of Object.entries(clip.tracks)) {
        const parsed = parsePropPath(propPath);
        if (!parsed || parsed.prop === "scale") continue;
        const node = nodeMap.get(parsed.nodeId);
        if (!node) continue;
        const kind = getPropKind(node, parsed.prop);
        if (!kind) continue;
        addTrack(propPath, rawVal, kind);
      }
    }

    // 3. Oscillators
    if (clip.osc) {
      const addOscList = (targetPath: string, rawOsc: Osc | Osc[]): void => {
        const list = Array.isArray(rawOsc) ? rawOsc : [rawOsc];
        const compiled = list.map((o): CompiledOsc => ({
          wave: o.wave ?? "sine",
          amp: o.amp,
          freq: o.freq,
          phase: o.phase ?? 0,
          bias: o.bias ?? 0,
          noiseSeed: hashString(targetPath),
        }));
        const existing = osc.get(targetPath);
        if (existing) existing.push(...compiled);
        else osc.set(targetPath, compiled);
        drivenProps.add(targetPath);
      };

      for (const [propPath, rawOsc] of Object.entries(clip.osc)) {
        for (const concrete of expandScaleAlias(propPath)) {
          addOscList(concrete, rawOsc);
        }
      }
    }

    out.set(clipName, {
      name: clipName,
      duration: clip.duration,
      loop: clip.loop ?? "loop",
      tracks,
      osc,
      oscEnvIn: clip.oscEnvelope?.in ?? 0,
      oscEnvOut: clip.oscEnvelope?.out ?? 0,
      events: clip.events ? clip.events.map((e) => ({ t: e.t, name: e.name, data: e.data })) : [],
      drivenProps,
    });
  }

  return out;
}

/** Map raw monotonic state time to clip playback time, loop count, and done flag. */
export function mapClipTime(
  clip: Pick<Clip, "duration" | "loop">,
  rawTime: number,
): { clipTime: number; loops: number; done: boolean } {
  const d = clip.duration;
  const mode = clip.loop ?? "loop";
  if (rawTime <= 0) {
    return { clipTime: 0, loops: 0, done: false };
  }
  if (mode === "once") {
    if (rawTime >= d) return { clipTime: d, loops: 1, done: true };
    return { clipTime: rawTime, loops: 0, done: false };
  }
  if (mode === "pingpong") {
    const period = 2 * d;
    const loops = Math.floor(rawTime / period);
    const pos = rawTime - loops * period;
    const clipTime = pos <= d ? pos : period - pos;
    return { clipTime, loops, done: false };
  }
  // loop
  const loops = Math.floor(rawTime / d);
  const clipTime = rawTime - loops * d;
  return { clipTime, loops, done: false };
}

/** Sample a single compiled track at `clipTime` (SPEC §4). */
export function sampleTrack(track: CompiledTrack, clipTime: number): InternalValue {
  const keys = track.keys;
  const n = keys.length;
  if (n === 1 || clipTime <= keys[0].t) return keys[0].v;
  if (clipTime >= keys[n - 1].t) return keys[n - 1].v;

  // Binary search for the segment [lo, lo + 1] containing clipTime
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].t <= clipTime) lo = mid;
    else hi = mid;
  }

  const k0 = keys[lo];
  const k1 = keys[lo + 1];
  const span = k1.t - k0.t;
  if (span <= 0) return k1.v;
  if (track.kind === "boolean") {
    // SPEC §3.1: stepped, holds previous key until next key (right-continuous)
    return clipTime >= k1.t ? k1.v : k0.v;
  }
  const u = (clipTime - k0.t) / span;
  const eased = k1.easeFn(u);
  return mixInternalValue(track.kind, k0.v, k1.v, eased);
}

/** Evaluate an oscillator list at monotonic state time `tau` with envelope. */
export function sampleOscList(
  list: CompiledOsc[],
  tau: number,
  envFactor: number,
  docSeed = 1,
): number {
  let sum = 0;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    const turns = o.freq * tau + o.phase;
    let w = 0;
    switch (o.wave) {
      case "sine":
        w = Math.sin(2 * Math.PI * turns);
        break;
      case "triangle": {
        const f = turns - Math.floor(turns);
        w = f < 0.25 ? 4 * f : f < 0.75 ? 2 - 4 * f : 4 * f - 4;
        break;
      }
      case "square": {
        const f = turns - Math.floor(turns);
        w = f < 0.5 ? 1 : -1;
        break;
      }
      case "saw":
        w = 2 * (turns - Math.floor(turns + 0.5));
        break;
      case "noise":
        w = valueNoise1D(turns, (o.noiseSeed ^ (docSeed | 0)) >>> 0);
        break;
    }
    sum += o.bias + o.amp * envFactor * w;
  }
  return sum;
}

export function computeOscEnvelope(clip: CompiledClip, tau: number, clipTime: number): number {
  let env = 1;
  if (clip.oscEnvIn > 0 && tau < clip.oscEnvIn) {
    env *= clamp(tau / clip.oscEnvIn, 0, 1);
  }
  if (clip.loop === "once" && clip.oscEnvOut > 0) {
    const rem = clip.duration - clipTime;
    if (rem < clip.oscEnvOut) {
      env *= clamp(rem / clip.oscEnvOut, 0, 1);
    }
  }
  return env;
}

/** Find the first `k * period + offset` strictly greater than `prev` (with `k >= minK`) in O(1). */
function firstPeriodicHitAfter(
  period: number,
  offset: number,
  minK: number,
  prev: number,
  curr: number,
): number {
  if (!(period > 0) || !Number.isFinite(prev) || !Number.isFinite(curr)) return Infinity;
  let k = Math.max(minK, Math.floor((prev - offset) / period) + 1);
  if (!Number.isFinite(k)) return Infinity;
  // Floating-point guard at boundary (at most 1-2 adjustments)
  while (k > minK && (k - 1) * period + offset > prev) k--;
  while (k * period + offset <= prev) k++;
  const at = k * period + offset;
  return at > prev && at <= curr ? at : Infinity;
}

/** Collect clip events crossed between prevRawTime and currRawTime (O(#events), at most once per event per step, SPEC §4). */
export function collectCrossedClipEvents(
  clip: CompiledClip,
  prevRawTime: number,
  currRawTime: number,
): { name: string; data?: unknown }[] {
  if (clip.events.length === 0 || currRawTime <= prevRawTime) return [];
  const fired: { t: number; idx: number; name: string; data?: unknown }[] = [];
  const D = clip.duration;
  if (!(D > 0)) return [];

  if (clip.loop === "once") {
    for (let idx = 0; idx < clip.events.length; idx++) {
      const ev = clip.events[idx];
      // t == 0 fires on state entry (handled separately)
      if (ev.t > 0 && prevRawTime < ev.t && currRawTime >= ev.t) {
        fired.push({ t: ev.t, idx, name: ev.name, data: ev.data });
      }
    }
  } else if (clip.loop === "loop") {
    for (let idx = 0; idx < clip.events.length; idx++) {
      const ev = clip.events[idx];
      const minK = ev.t === 0 ? 1 : 0;
      const at = firstPeriodicHitAfter(D, ev.t, minK, prevRawTime, currRawTime);
      if (at < Infinity) {
        fired.push({ t: at, idx, name: ev.name, data: ev.data });
      }
    }
  } else {
    const period = 2 * D;
    for (let idx = 0; idx < clip.events.length; idx++) {
      const ev = clip.events[idx];
      const fwdMinK = ev.t === 0 ? 1 : 0;
      let firstHit = firstPeriodicHitAfter(period, ev.t, fwdMinK, prevRawTime, currRawTime);
      if (ev.t > 0 && ev.t < D) {
        const bwd = firstPeriodicHitAfter(period, period - ev.t, 0, prevRawTime, currRawTime);
        if (bwd < firstHit) firstHit = bwd;
      }
      if (firstHit < Infinity) {
        fired.push({ t: firstHit, idx, name: ev.name, data: ev.data });
      }
    }
  }

  fired.sort((a, b) => a.t - b.t || a.idx - b.idx);
  return fired.map((f) => ({ name: f.name, data: f.data }));
}
