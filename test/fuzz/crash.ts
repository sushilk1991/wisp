/**
 * Crash fuzzer for `parse()` (both full validator and slim runtime parser).
 * Mutated, malformed, adversarial, and §17-oversized inputs must always return
 * diagnostics and never throw, hang, or bypass §17 limits.
 */
import { createInstance, parse } from "../../src/core/index.ts";
import { parseRuntime as runtimeParse } from "../../src/core/runtime-parse.ts";
import { SeededRng } from "../../src/core/prng.ts";
import { generateCase } from "./gen.ts";
import { featuresForRevision, type SpecRevision } from "./features.ts";

export interface CrashFinding {
  seed: number;
  kind: "parse-throw" | "runtime-parse-throw" | "instance-throw" | "nan-output" | "hang" | "limit-bypass";
  message: string;
  inputPreview: string;
}

export interface CrashFuzzSummary {
  cases: number;
  passed: number;
  findings: CrashFinding[];
  maxParseMs: number;
}

const WEIRD_VALUES: unknown[] = [
  null,
  undefined,
  true,
  false,
  0,
  -0,
  -1,
  NaN,
  Infinity,
  -Infinity,
  1e12,
  -1e12,
  1e308,
  Number.MAX_SAFE_INTEGER,
  "",
  "__proto__",
  "constructor",
  "toString",
  "M 0 0 L NaN Infinity Z",
  "M 0 0 " + "L 1 1 ".repeat(100),
  "$self",
  "#gggggg",
  "rgba(999, -1, 0, NaN)",
  "(".repeat(80) + "1" + ")".repeat(80),
  "1 + ".repeat(1200) + "1",
  "a ? b : c ? d : e(",
  [],
  {},
  [null, undefined, NaN],
];

function mutateObject(rng: SeededRng, val: unknown, depth = 0): unknown {
  if (depth > 8) return val;
  if (rng.next() < 0.08) {
    return WEIRD_VALUES[Math.floor(rng.next() * WEIRD_VALUES.length)];
  }
  if (Array.isArray(val)) {
    const out = val.map((item) => mutateObject(rng, item, depth + 1));
    if (rng.next() < 0.15 && out.length > 0) out.pop();
    if (rng.next() < 0.15) out.push(WEIRD_VALUES[Math.floor(rng.next() * WEIRD_VALUES.length)]);
    return out;
  }
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (rng.next() < 0.08) continue; // drop key
      out[k] = mutateObject(rng, v, depth + 1);
    }
    if (rng.next() < 0.12) {
      const k = ["__proto__", "constructor", "toString", "valueOf", "unknownKey", ""][Math.floor(rng.next() * 6)]!;
      Object.defineProperty(out, k, {
        value: WEIRD_VALUES[Math.floor(rng.next() * WEIRD_VALUES.length)],
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return out;
  }
  return val;
}

function mutateString(rng: SeededRng, text: string): string {
  const mode = Math.floor(rng.next() * 6);
  if (mode === 0) {
    // Truncate
    return text.slice(0, Math.floor(rng.next() * text.length));
  }
  if (mode === 1) {
    // Splice garbage
    const pos = Math.floor(rng.next() * text.length);
    const junk = ['"__proto__":', "NaN", "Infinity", "{{{{", "]]]", "\\u0000", "1e999", ",null,"][
      Math.floor(rng.next() * 8)
    ]!;
    return text.slice(0, pos) + junk + text.slice(pos);
  }
  if (mode === 2) {
    // Replace a random key with __proto__ or constructor
    return text.replace(/"([a-zA-Z0-9_]+)":/, () => (rng.next() < 0.5 ? '"__proto__":' : '"constructor":'));
  }
  if (mode === 3) {
    // Huge numbers
    return text.replace(/-?\d+(\.\d+)?/, "9999999999999999");
  }
  if (mode === 4) {
    // Deep JSON nesting
    const n = 70 + Math.floor(rng.next() * 60);
    return '{"a":'.repeat(n) + "1" + "}".repeat(n);
  }
  // Random expression or path injection
  return text.replace(/"expr":\s*"[^"]*"/, `"expr": "${"(".repeat(70)}1${")".repeat(70)}"`);
}

function containsNaN(val: unknown): boolean {
  if (typeof val === "number") return !Number.isFinite(val);
  if (Array.isArray(val)) return val.some(containsNaN);
  if (val && typeof val === "object") {
    for (const v of Object.values(val as Record<string, unknown>)) {
      if (containsNaN(v)) return true;
    }
  }
  return false;
}

function checkLimitsSuite(): CrashFinding[] {
  const findings: CrashFinding[] = [];
  const checkMustReject = (label: string, input: unknown, expectedCode: string) => {
    const t0 = performance.now();
    try {
      const r1 = parse(input);
      const r2 = runtimeParse(input);
      const dt = performance.now() - t0;
      if (dt > 1000) {
        findings.push({ seed: -1, kind: "hang", message: `limit case "${label}" took ${dt.toFixed(1)}ms`, inputPreview: label });
      }
      if (r1.doc || !r1.diagnostics.some((d) => d.code === expectedCode)) {
        findings.push({
          seed: -1,
          kind: "limit-bypass",
          message: `full parse failed to reject "${label}" with ${expectedCode}`,
          inputPreview: label,
        });
      }
      if (r2.doc || !r2.diagnostics.some((d) => d.code === expectedCode)) {
        findings.push({
          seed: -1,
          kind: "limit-bypass",
          message: `runtimeParse failed to reject "${label}" with ${expectedCode}`,
          inputPreview: label,
        });
      }
    } catch (e) {
      findings.push({
        seed: -1,
        kind: "parse-throw",
        message: `limit case "${label}" threw: ${e instanceof Error ? e.message : String(e)}`,
        inputPreview: label,
      });
    }
  };

  // Tree depth 65
  let deep: Record<string, unknown> = { id: "leaf", type: "rect", x: 0, y: 0, width: 10, height: 10, fill: "#fff" };
  for (let i = 0; i < 64; i++) deep = { id: `g${i}`, type: "group", children: [deep] };
  checkMustReject("tree-depth-65", { wisp: "0.1", name: "deep", artboard: { width: 100, height: 100 }, nodes: [deep] }, "E170");

  // 10,001 keyframes
  const keys = Array.from({ length: 10_001 }, (_, i) => ({ t: i / 10_000, v: i }));
  checkMustReject(
    "keyframes-10001",
    {
      wisp: "0.1",
      name: "kf",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "r", type: "rect", x: 0, y: 0, width: 10, height: 10, fill: "#fff" }],
      clips: { c: { duration: 1, tracks: { "r.x": keys } } },
    },
    "E170",
  );

  // 65 layers
  const layers = Array.from({ length: 65 }, (_, i) => ({ name: `L${i}`, initial: "s", states: { s: {} } }));
  checkMustReject(
    "layers-65",
    {
      wisp: "0.1",
      name: "layers",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "r", type: "rect", x: 0, y: 0, width: 10, height: 10, fill: "#fff" }],
      machine: { layers },
    },
    "E170",
  );

  // Expr length > 4000
  checkMustReject(
    "expr-len-4001",
    {
      wisp: "0.1",
      name: "elen",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "r", type: "rect", x: 0, y: 0, width: 10, height: 10, fill: "#fff" }],
      bindings: [{ target: "r.x", expr: "1 + ".repeat(1100) + "1" }],
    },
    "E150",
  );

  // Expr depth > 64
  checkMustReject(
    "expr-depth-70",
    {
      wisp: "0.1",
      name: "edepth",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "r", type: "rect", x: 0, y: 0, width: 10, height: 10, fill: "#fff" }],
      bindings: [{ target: "r.x", expr: "(".repeat(70) + "1" + ")".repeat(70) }],
    },
    "E150",
  );

  // Magnitude > 1e9
  checkMustReject(
    "magnitude-1e10",
    {
      wisp: "0.1",
      name: "mag",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "r", type: "rect", x: 1e10, y: 0, width: 10, height: 10, fill: "#fff" }],
    },
    "E103",
  );

  // > 8 MiB doc string
  const huge = `{"wisp":"0.1","name":"${"a".repeat(8 * 1024 * 1024 + 32)}"}`;
  checkMustReject("doc-bytes-8mib", huge, "E170");

  return findings;
}

export function runCrashFuzz(cases: number, startSeed = 1, revision: SpecRevision = "0.1.7"): CrashFuzzSummary {
  const features = featuresForRevision(revision);
  const findings: CrashFinding[] = checkLimitsSuite();
  let passed = 0;
  let maxParseMs = 0;

  for (let i = 0; i < cases; i++) {
    const seed = startSeed + i;
    const rng = new SeededRng(seed * 7919 + 17);
    const mode = i % 4;
    let input: unknown;
    let preview = "";

    if (mode === 0) {
      // Mutated object from valid generated doc
      const base = generateCase(seed, features).doc;
      input = mutateObject(rng, base);
      preview = `mutated-obj(seed=${seed})`;
    } else if (mode === 1) {
      // Corrupted JSON string from valid generated doc
      const base = generateCase(seed, features).doc;
      const text = mutateString(rng, JSON.stringify(base));
      input = text;
      preview = text.slice(0, 140);
    } else if (mode === 2) {
      // Weird primitive / raw value
      input = WEIRD_VALUES[i % WEIRD_VALUES.length];
      preview = String(input).slice(0, 140);
    } else {
      // Prototype-keyed JSON document
      const base = generateCase(seed, features).doc;
      const text = JSON.stringify(base).replace('"p0":', '"__proto__":').replace('"c0":', '"constructor":');
      input = text;
      preview = `proto-json(seed=${seed})`;
    }

    const t0 = performance.now();
    let res;
    try {
      res = parse(input);
    } catch (e) {
      findings.push({
        seed,
        kind: "parse-throw",
        message: e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e),
        inputPreview: preview,
      });
      continue;
    }
    const elapsed = performance.now() - t0;
    if (elapsed > maxParseMs) maxParseMs = elapsed;
    if (elapsed > 500) {
      findings.push({
        seed,
        kind: "hang",
        message: `parse() took ${elapsed.toFixed(1)}ms (> 500ms)`,
        inputPreview: preview,
      });
    }

    let runtimeDoc: ReturnType<typeof runtimeParse>["doc"];
    try {
      runtimeDoc = runtimeParse(input).doc;
    } catch (e) {
      findings.push({
        seed,
        kind: "runtime-parse-throw",
        message: e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e),
        inputPreview: preview,
      });
      continue;
    }

    // If mutated doc happened to stay valid, smoke-run the instance to ensure no runtime crash/NaN
    if (res.doc) {
      try {
        const inst = createInstance(res.doc, { seed });
        inst.advance(0);
        inst.advance(1 / 60);
        const dl = inst.displayList();
        if (containsNaN(dl)) {
          findings.push({
            seed,
            kind: "nan-output",
            message: "valid mutated doc produced non-finite number in displayList()",
            inputPreview: preview,
          });
          continue;
        }
      } catch (e) {
        findings.push({
          seed,
          kind: "instance-throw",
          message: e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e),
          inputPreview: preview,
        });
        continue;
      }
    }

    // The player's parser checks less than the validator. From 0.3.0 on, what it lets through that the
    // validator refused (a skin over bones that are not a tree, an ik over a fork) must still play.
    if (features.bones030 && !res.doc && runtimeDoc) {
      try {
        const inst = createInstance(runtimeDoc, { seed });
        inst.advance(0);
        inst.advance(1 / 60);
        if (containsNaN(inst.displayList())) {
          findings.push({ seed, kind: "nan-output", message: "a document only the player's parser accepts produced a non-finite number", inputPreview: preview });
          continue;
        }
      } catch (e) {
        findings.push({
          seed,
          kind: "instance-throw",
          message: `(player-parsed document) ${e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e)}`,
          inputPreview: preview,
        });
        continue;
      }
    }

    passed++;
  }

  return { cases, passed, findings, maxParseMs: Math.round(maxParseMs * 100) / 100 };
}
