/**
 * Conformance: SPEC §11 revision 0.2.3 — L209 off-screen node rule.
 *
 * Written strictly from docs/SPEC.md §11 using only the black-box public API:
 * - L209 ignores nodes whose own or ancestor's position/scale/rotation is driven by a clip, pose, or binding.
 * - A subtree whose drawn descendants are all stranded is reported once at the topmost stranded node.
 * - A mixed group with a movable or in-view descendant reports only the stranded branch.
 * - Hidden (`visible: false`) off-screen nodes are not flagged.
 */
import { describe, it, expect } from "./helpers.ts";
import { parse, lint } from "../../src/core/index.ts";

function l209Paths(raw: Record<string, unknown>): string[] {
  const parsed = parse({
    wisp: "0.1",
    name: "l209-conformance",
    artboard: { width: 100, height: 100 },
    ...raw,
  });
  expect(parsed.doc).toBeDefined();
  return lint(parsed.doc!)
    .filter((d) => d.code === "L209")
    .map((d) => d.path);
}

describe("§11 rev 0.2.3: L209 off-screen nodes", () => {
  it("§11 L209: skips off-screen nodes when self or ancestor is driven by binding, clip, or pose", () => {
    const paths = l209Paths({
      nodes: [
        {
          id: "stripBinding",
          type: "group",
          x: 200,
          children: [
            { id: "a", type: "rect", cx: 0, cy: 50, width: 40, height: 40, fill: "#fff" },
            { id: "b", type: "ellipse", cx: 100, cy: 50, rx: 10, ry: 10, fill: "#0f0" },
          ],
        },
        {
          id: "stripClip",
          type: "group",
          y: 250,
          children: [{ id: "c", type: "rect", cx: 50, cy: 0, width: 20, height: 20, fill: "#f00" }],
        },
        {
          id: "stripPose",
          type: "group",
          x: -200,
          children: [{ id: "d", type: "rect", cx: 0, cy: 50, width: 20, height: 20, fill: "#00f" }],
        },
        { id: "ownCx", type: "ellipse", cx: 250, cy: 50, rx: 10, ry: 10, fill: "#ff0" },
        { id: "ownRot", type: "rect", cx: 150, cy: 50, width: 20, height: 20, fill: "#0ff" },
      ],
      poses: {
        slideIn: { "stripPose.x": 50, "ownCx.cx": 50 },
      },
      clips: {
        enter: {
          duration: 0.4,
          loop: "once",
          tracks: {
            "stripClip.y": [
              { t: 0, v: 250 },
              { t: 0.4, v: 50 },
            ],
            "ownRot.rotation": [
              { t: 0, v: 0 },
              { t: 0.4, v: 180 },
            ],
          },
        },
      },
      bindings: [{ target: "stripBinding.x", expr: "0", mode: "set" }],
    });
    expect(paths).toEqual([]);
  });

  it("§11 L209: reports topmost stranded group once, and reports stranded branch independently in a mixed group", () => {
    const paths = l209Paths({
      nodes: [
        {
          id: "staticOffscreen",
          type: "group",
          x: 150,
          children: [
            { id: "a", type: "rect", cx: 0, cy: 50, width: 10, height: 10, fill: "#fff" },
            { id: "b", type: "rect", cx: 20, cy: 50, width: 10, height: 10, fill: "#fff" },
          ],
        },
        {
          id: "movingOffscreen",
          type: "group",
          x: 150,
          children: [{ id: "c", type: "rect", cx: 0, cy: 50, width: 10, height: 10, fill: "#fff" }],
        },
        {
          id: "mixedMovable",
          type: "group",
          children: [
            { id: "stranded", type: "rect", cx: 150, cy: 50, width: 10, height: 10, fill: "#fff" },
            { id: "movable", type: "rect", cx: 150, cy: 50, width: 10, height: 10, fill: "#fff" },
          ],
        },
        {
          id: "mixedVisible",
          type: "group",
          children: [
            { id: "inView", type: "rect", cx: 50, cy: 50, width: 10, height: 10, fill: "#fff" },
            {
              id: "strandedSubgroup",
              type: "group",
              x: 200,
              children: [
                { id: "s1", type: "rect", cx: 0, cy: 50, width: 10, height: 10, fill: "#fff" },
                { id: "s2", type: "rect", cx: 15, cy: 50, width: 10, height: 10, fill: "#fff" },
              ],
            },
          ],
        },
      ],
      poses: { inView: { "movable.cx": 20 } },
      bindings: [{ target: "movingOffscreen.scale", expr: "1" }],
    });
    expect(paths).toEqual(["/nodes/0", "/nodes/2/children/0", "/nodes/3/children/1"]);
  });

  it("§11 L209: flags standalone unmoved off-screen shape and ignores hidden off-screen shape", () => {
    const paths = l209Paths({
      nodes: [
        { id: "visibleOutside", type: "rect", cx: 200, cy: 50, width: 20, height: 20, fill: "#fff" },
        {
          id: "hiddenOutside",
          type: "rect",
          cx: 200,
          cy: 50,
          width: 20,
          height: 20,
          fill: "#fff",
          visible: false,
        },
      ],
    });
    expect(paths).toEqual(["/nodes/0"]);
  });
});
