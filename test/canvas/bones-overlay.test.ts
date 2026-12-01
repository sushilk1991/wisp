/** The bone overlay's marks for ik targets (SPEC §22.6): a cross on each target, joined to the tip that reaches for it. */
import { describe, expect, it } from "vitest";
import { drawBones, type BoneOverlayCtx } from "../../src/canvas/bones.ts";
import type { BoneInfo, ConstraintInfo } from "../../src/core/types.ts";

interface Stroke { color: unknown; alpha: number; width: number; path: string[] }

/** A context that records what each stroke() drew. */
function recorder(): { ctx: BoneOverlayCtx; strokes: Stroke[] } {
  const strokes: Stroke[] = [];
  let path: string[] = [];
  const ctx: BoneOverlayCtx = {
    fillStyle: "", strokeStyle: "", globalAlpha: 1, lineWidth: 1, lineJoin: "",
    save() {}, restore() {}, setTransform() {}, closePath() {}, arc() {}, fill() {},
    beginPath() { path = []; },
    moveTo(x, y) { path.push(`M ${x} ${y}`); },
    lineTo(x, y) { path.push(`L ${x} ${y}`); },
    stroke() { strokes.push({ color: ctx.strokeStyle, alpha: ctx.globalAlpha, width: ctx.lineWidth, path: [...path] }); },
  };
  return { ctx, strokes };
}

const BONES: BoneInfo[] = [
  { id: "u", from: [60, 120], to: [130, 120] },
  { id: "v", from: [130, 120], to: [200, 120], parent: "u" },
];
const ik = (extra: Partial<ConstraintInfo> = {}): ConstraintInfo => ({ scope: "", index: 0, type: "ik", bones: ["u", "v"], mix: 1, target: [150, 60], ...extra });
const RED = "#e5484d";
const draw = (constraints?: ConstraintInfo[], scale = 1) => {
  const r = recorder();
  drawBones(r.ctx, BONES, [scale, 0, 0, scale, 0, 0], { labels: false, unit: scale, ...(constraints ? { constraints } : {}) });
  return r.strokes;
};

describe("bone overlay: ik targets", () => {
  it("draws one stroke per bone and nothing more when no constraints are given", () => {
    expect(draw()).toHaveLength(2);
    expect(draw([])).toHaveLength(2);
  });

  it("marks an ik target with a cross and joins it to the tip of the last bone", () => {
    const red = draw([ik()]).filter((s) => s.color === RED);
    expect(red).toHaveLength(1);
    expect(red[0]!.path).toEqual(["M 200 120", "L 150 60", "M 145 55", "L 155 65", "M 145 65", "L 155 55"]);
    expect(red[0]!.alpha).toBe(1);
  });

  it("draws the cross in canvas pixels: the same size at any scale, at the scaled place", () => {
    const red = draw([ik()], 2).filter((s) => s.color === RED);
    expect(red[0]!.path).toEqual(["M 400 240", "L 300 120", "M 290 110", "L 310 130", "M 290 130", "L 310 110"]);
  });

  it("draws a faint cross and no line while the ik is off (mix 0)", () => {
    const red = draw([ik({ mix: 0 })]).filter((s) => s.color === RED);
    expect(red[0]!.alpha).toBe(0.4);
    expect(red[0]!.path).toEqual(["M 145 55", "L 155 65", "M 145 65", "L 155 55"]);
    // Part way on, the line is there: it shows how far the tip still is from the target.
    expect(draw([ik({ mix: 0.5 })]).filter((s) => s.color === RED)[0]!.path).toHaveLength(6);
  });

  it("marks nothing for an ik with no target yet, a follow or a wave", () => {
    const { target: _drop, ...noTarget } = ik();
    const others: ConstraintInfo[] = [
      noTarget,
      { scope: "", index: 1, type: "follow", bones: ["u", "v"], mix: 1, followers: [[130, 120], [200, 120]] },
      { scope: "", index: 2, type: "wave", bones: ["u", "v"], mix: 1 },
    ];
    expect(draw(others).filter((s) => s.color === RED)).toEqual([]);
  });

  it("still draws the cross when the bone it names is not in the list", () => {
    const red = draw([ik({ bones: ["elsewhere/u", "elsewhere/v"] })]).filter((s) => s.color === RED);
    expect(red[0]!.path).toEqual(["M 145 55", "L 155 65", "M 145 65", "L 155 55"]);
  });
});
