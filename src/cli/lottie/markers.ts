import { lerpColor, resolveColor } from "../../core/color.ts";
import { MAX_STATES_PER_LAYER, nullDict } from "../../core/limits.ts";
import { formatPath, lerpPath, parsePath } from "../../core/path.ts";
import type { Clip, InputDef, Keyframe, State, Transition, Value, WispDoc } from "../../core/types.ts";
import { array, at, finite, invalid, object, text, type Site } from "./source.ts";
import { lerp, Timeline, type Curve, type Mix, type SegmentEase } from "./timeline.ts";

function name(comment: unknown, fallback: string): string {
  if (typeof comment === "string" && comment.startsWith("{")) {
    try { return text(JSON.parse(comment)?.name, fallback); }
    catch { return text(comment, fallback); }
  }
  return text(comment, fallback);
}

function mixTrack(a: Value, b: Value, u: number): Value {
  if (u === 0) return a;
  if (u === 1) return b;
  if (typeof a === "number" && typeof b === "number") return lerp(a, b, u);
  if (typeof a === "string" && typeof b === "string") {
    const ca = resolveColor(a), cb = resolveColor(b);
    if (typeof ca !== "string" && typeof cb !== "string") {
      const [r, g, blue, alpha] = lerpColor(ca, cb, u);
      return `rgba(${r * 255},${g * 255},${blue * 255},${alpha})`;
    }
    const pa = parsePath(a), pb = parsePath(b);
    if (pa.ok && pb.ok) return formatPath(lerpPath(pa.segs, pb.segs, u));
  }
  return a;
}

function sliceTrack(target: string, keys: Keyframe[], clock: Timeline, site: Site, pathSegments: number): Value | Keyframe[] {
  const curve: Curve<Value> = { rest: keys[0].v, keys: keys.map(({ t, v, ease }) => ({ frame: t, value: v,
    from: typeof v === "boolean" ? "hold" : (ease ?? "linear") as SegmentEase, source: {} })) };
  const dot = target.indexOf(".");
  const initial = clock.add(target.slice(0, dot), target.slice(dot + 1), curve, site, mixTrack as Mix<Value>, (v) => {
    // Even a reused string is emitted again in the serialized marker clip.
    if (pathSegments) clock.ctx.reservePath(pathSegments, site);
    return v;
  });
  return clock.tracks[target] ?? initial;
}

export function installPlayback(doc: WispDoc, markers: unknown, clock: Timeline): void {
  const { ctx, ip, op } = clock;
  const list = markers === undefined ? [] : array(markers, { path: "/markers" }, MAX_STATES_PER_LAYER - 1);
  if (!list.length && !Object.keys(clock.tracks).length) return;
  const playback: Clip = { duration: clock.seconds(op), loop: "once", tracks: clock.tracks };
  const clips: Record<string, Clip> = { playback };
  const inputs = nullDict<InputDef>();
  const states: Record<string, State> = { playback: { clip: "playback" } };
  const transitions: Transition[] = [];
  const pathSizes = new Map<string, number>();
  let markerKeys = 0;
  for (const [i, entry] of list.entries()) {
    const site = { path: `/markers/${i}` };
    const data = object(entry, site);
    const start = finite(data.tm, at(site, "tm"));
    const frames = data.dr === undefined ? 0 : finite(data.dr, at(site, "dr"));
    if (frames < 0) invalid(at(site, "dr"), "marker duration must be nonnegative");
    const label = name(data.cm, `marker_${i + 1}`);
    if (start < ip || start >= op || start + frames > op) {
      ctx.loss(site, "MARKER", `marker ${label} omitted because it is outside the playback interval`);
      continue;
    }
    const id = ctx.id(`marker_${label}`, site);
    if (!frames) {
      (playback.events ??= []).push({ t: clock.seconds(start), name: id });
      ctx.loss(site, "MARKER", `point marker ${label} mapped to playback event ${id}`, "approximated");
      continue;
    }
    const slice = new Timeline(clock.seconds(start), clock.seconds(start + frames), 1, ctx);
    const tracks = nullDict<Value | Keyframe[]>();
    for (const [target, keys] of Object.entries(clock.tracks)) {
      let segments = pathSizes.get(target) ?? 0;
      if (target.endsWith(".d") && !segments) {
        const path = parsePath(keys[0].v as string);
        if (!path.ok) invalid(site, "cannot slice an invalid path track");
        segments = path.segs.length;
        pathSizes.set(target, segments);
      }
      const track = sliceTrack(target, keys, slice, site, segments);
      markerKeys += Array.isArray(track) ? track.length : 1;
      if (markerKeys > 100_000) invalid(site, "marker clips exceed the import keyframe budget");
      tracks[target] = track;
    }
    clips[id] = { duration: slice.op - slice.ip, loop: "once", tracks };
    states[id] = { clip: id };
    inputs[id] = { type: "trigger" };
    transitions.push({ from: "*", to: id, when: id, duration: 0 });
  }
  if (transitions.length) {
    inputs.playPlayback = { type: "trigger" };
    transitions.push({ from: "*", to: "playback", when: "playPlayback", duration: 0 });
    doc.description = "Imported from Lottie. Fire a marker trigger to play its clip, or playPlayback to return to the original timeline.";
  }
  if (playback.events) playback.events.sort((a, b) => a.t - b.t);
  doc.clips = clips;
  doc.machine = { inputs, layers: [{ name: "main", initial: "playback", states, ...(transitions.length ? { transitions } : {}) }] };
}
