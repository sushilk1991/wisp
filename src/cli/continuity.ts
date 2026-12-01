/**
 * SPEC §11 L210, the continuity rule, in one place: `wisp sim --check-continuity` and `wisp check`
 * (src/cli/sim.ts) and Studio's Scenario tab (studio/scenario.ts) all use this file, so a script that
 * passes on the command line shows no pop in Studio. Browser-safe on purpose: no Node imports.
 *
 * A pop is a *burst* of one, two or three consecutive frames, each changing a property by more than its
 * per-frame limit, whose smallest change is more than 2.5× the larger of the changes on the frame just
 * before the burst and the frame just after it (a frame outside the script counts as no change). Bursts
 * matter because a teleport smeared over two frames (0, 200, 200, 0) is invisible to a single-frame
 * rule. Fast smooth motion (a page slide, an eased arrival, a four-frame blink) has neighbours of a
 * similar size and passes.
 */
import type { WispDoc, WispInstance } from "../core/types.ts";

/** A script's `continuity` block (SPEC §10): properties to skip, per-kind limits, and why. */
export interface ContinuityOverrides {
  ignore?: string[];
  limits?: { position?: number; rotation?: number; scale?: number; opacity?: number };
  reason?: string;
}

/** How much larger than its neighbours a burst's smallest change must be to count as a jump. */
export const ABRUPT = 2.5;
/** The longest burst, in frames, that counts as a jump rather than motion. */
export const MAX_BURST = 3;

/** One pop: `width` frames starting at frame `start` (frame n is the state after n steps of 1/60 s). */
export interface ContinuityPop {
  prop: string;
  start: number;
  width: number;
  /** The smallest per-frame change inside the burst. */
  smallest: number;
  /** The larger change of the two frames around the burst. */
  neighbour: number;
  limit: number;
}

/** The per-frame limit for a property, or null when it is not checked (unknown kind or ignored). */
export function continuityLimit(prop: string, overrides: ContinuityOverrides = {}): number | null {
  if (overrides.ignore?.includes(prop)) return null;
  const limits = overrides.limits ?? {};
  const name = prop.slice(prop.lastIndexOf(".") + 1);
  if (name === "rotation") return limits.rotation ?? 14;
  if (name === "opacity") return limits.opacity ?? 0.4;
  if (name === "scale" || name === "scaleX" || name === "scaleY") return limits.scale ?? 0.25;
  if (["x", "y", "cx", "cy", "rx", "ry", "width", "height", "radius"].includes(name)) return limits.position ?? 16;
  return null;
}

/** Every animated property of the document that has a limit: clip tracks and oscillators, poses, bindings. */
export function continuityProps(doc: WispDoc, overrides: ContinuityOverrides = {}): string[] {
  const props = new Set<string>();
  for (const c of Object.values(doc.clips ?? {})) {
    Object.keys(c.tracks ?? {}).forEach((p) => props.add(p));
    Object.keys(c.osc ?? {}).forEach((p) => props.add(p));
  }
  for (const p of Object.values(doc.poses ?? {})) Object.keys(p).filter((k) => k !== "$extends").forEach((k) => props.add(k));
  for (const b of doc.bindings ?? []) props.add(b.target);
  // A constraint writes the rotation of each bone it names (SPEC §22.3).
  for (const c of doc.constraints ?? []) for (const id of c.bones) props.add(`${id}.rotation`);
  return [...props].filter((p) => continuityLimit(p, overrides) !== null);
}

/**
 * Samples a document's checked properties once per frame, then finds the pops. Call `record` once per
 * frame, in order, starting with frame 0; `pops` may be called at any time after.
 */
export class ContinuityRecorder {
  private readonly samples = new Map<string, Float64Array>();
  private frames = 0;

  constructor(doc: WispDoc, private readonly overrides: ContinuityOverrides, totalFrames: number) {
    // One Float64Array per property, sized once for frames 0..totalFrames.
    for (const p of continuityProps(doc, overrides)) this.samples.set(p, new Float64Array(totalFrames + 1).fill(NaN));
  }

  record(inst: WispInstance): void {
    for (const [p, list] of this.samples) {
      const v = inst.value(p);
      list[this.frames] = typeof v === "number" && Number.isFinite(v) ? v : NaN;
    }
    this.frames++;
  }

  /** Every pop, ordered by first frame, then by property order and time within a property. */
  pops(): ContinuityPop[] {
    const found: { pop: ContinuityPop; seq: number }[] = [];
    let seq = 0;
    const recorded = this.frames;
    for (const [prop, values] of this.samples) {
      const limit = continuityLimit(prop, this.overrides)!;
      if (recorded < 2) continue;
      const rotation = prop.endsWith(".rotation");
      const last = recorded - 1;
      // The change into frame i; rotation is taken modulo 360 (a 350° → 10° step is 20°).
      const delta = (i: number): number => {
        if (i < 1 || i > last) return 0;
        const a = values[i]!;
        const b = values[i - 1]!;
        if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
        const absolute = Math.abs(a - b);
        if (!rotation) return absolute;
        const turn = absolute % 360;
        return Math.min(turn, 360 - turn);
      };
      for (let i = 1; i <= last; ) {
        if (delta(i) <= limit) { i++; continue; }
        const runStart = i;
        while (i <= last && delta(i) > limit) i++;
        const runEnd = i - 1;
        // Try every burst of one to three frames inside this run of over-limit frames; keep the one that
        // clears its neighbours by the widest margin (earliest wins ties).
        let best: (ContinuityPop & { ratio: number }) | null = null;
        for (let width = 1; width <= MAX_BURST; width++) {
          for (let start = runStart; start + width - 1 <= runEnd; start++) {
            let smallest = Infinity;
            for (let f = start; f < start + width; f++) smallest = Math.min(smallest, delta(f));
            const neighbour = Math.max(delta(start - 1), delta(start + width));
            const ratio = neighbour > 0 ? smallest / neighbour : Infinity;
            if (smallest > ABRUPT * neighbour && (!best || ratio > best.ratio)) best = { prop, start, width, smallest, neighbour, limit, ratio };
          }
        }
        if (!best) continue;
        const { ratio: _ratio, ...pop } = best;
        found.push({ pop, seq: seq++ });
      }
    }
    found.sort((a, b) => a.pop.start - b.pop.start || a.seq - b.seq);
    return found.map((f) => f.pop);
  }
}
