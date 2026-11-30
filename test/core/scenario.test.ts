import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createInstance, parse } from "../../src/core/index.ts";
import { analyzeScenario, ScenarioRunner, type SimScript } from "../../studio/scenario.ts";

describe("Studio Scenario engine & smoothedInput", () => {
  it("runs baby/sim/tour.sim.json deterministically with all expectations passing", () => {
    const docText = fs.readFileSync(
      path.resolve(process.cwd(), "examples/baby/baby.wisp.json"),
      "utf8",
    );
    const simText = fs.readFileSync(
      path.resolve(process.cwd(), "examples/baby/sim/tour.sim.json"),
      "utf8",
    );
    const { doc, diagnostics } = parse(docText);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(doc).not.toBeNull();

    const script = JSON.parse(simText) as SimScript;
    const trace = analyzeScenario(doc!, script);

    expect(trace.expects.length).toBeGreaterThan(10);
    expect(trace.failedCount).toBe(0);
    expect(trace.passedCount).toBe(trace.expects.length);
    expect(trace.layers.length).toBeGreaterThan(0);
    expect(trace.ripples.length).toBeGreaterThan(0);
    expect(trace.pointerByFrame.some((p) => p !== null)).toBe(true);

    // Deterministic seeking forward & backward produces identical layer states & values
    const runner = new ScenarioRunner(doc!, trace);
    runner.seek(600);
    const moodAt600 = runner.instance.layer("mood")?.state;
    const headRotAt600 = runner.instance.value("head.rotation");
    runner.seek(120);
    runner.seek(600);
    expect(runner.instance.layer("mood")?.state).toBe(moodAt600);
    expect(runner.instance.value("head.rotation")).toBe(headRotAt600);
  });

  it("reports exact actual vs expected details on failing expectations", () => {
    const docText = fs.readFileSync(
      path.resolve(process.cwd(), "examples/baby/baby.wisp.json"),
      "utf8",
    );
    const { doc } = parse(docText);
    expect(doc).not.toBeNull();

    const failingScript: SimScript = {
      seed: 1,
      until: 2.0,
      steps: [
        { at: 0.4, pointer: [100, 180] },
        {
          at: 1.0,
          expect: {
            states: { mood: "cry" },
            values: { "head.rotation": { gt: 45 } },
            drawn: ["tears#*"],
          },
        },
        {
          at: 1.6,
          expect: {
            states: { mood: "idle" },
          },
        },
      ],
    };

    const trace = analyzeScenario(doc!, failingScript);
    expect(trace.expects.length).toBe(2);
    expect(trace.failedCount).toBe(1);
    expect(trace.passedCount).toBe(1);

    const fail = trace.expects[0];
    expect(fail.passed).toBe(false);
    expect(fail.checks.every((c) => !c.passed)).toBe(true);
    expect(fail.checks[0].label).toBe("state mood");
    expect(fail.checks[0].expected).toBe("cry");
    expect(fail.checks[0].actual).not.toBe("cry");
  });

  it("exposes smoothedInput separately from target getInput", () => {
    const raw = {
      wisp: "0.1",
      name: "smooth-test",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "box", type: "rect", cx: 50, cy: 50, width: 20, height: 20, fill: "#ffffff" }],
      machine: {
        inputs: {
          progress: { type: "number", default: 0, min: 0, max: 1, smooth: 0.25 },
        },
        layers: [{ name: "base", initial: "idle", states: { idle: {} } }],
      },
      bindings: [{ target: "box.x", expr: "progress * 100" }],
    };
    const { doc, diagnostics } = parse(raw);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(doc).not.toBeNull();
    const inst = createInstance(doc!);
    inst.setInput("progress", 1);
    inst.advance(0.05);
    expect(inst.getInput("progress")).toBe(1);
    const cur = inst.smoothedInput?.("progress");
    expect(cur).toBeDefined();
    expect(cur!).toBeGreaterThan(0);
    expect(cur!).toBeLessThan(1);
  });
});
