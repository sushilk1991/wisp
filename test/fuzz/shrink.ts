/**
 * Delta-debugging shrinker for differential fuzzer mismatches.
 * Shrinks both the drive script and the document while keeping the document
 * valid in the reference engine and reproducing a divergence.
 */
import type { CoreApi, Node, WispDoc } from "../../src/core/types.ts";
import { runDifferentialCase, type DifferentialOptions, type DriveScript, type Mismatch } from "./compare.ts";

export interface ShrunkFailure {
  doc: WispDoc;
  script: DriveScript;
  mismatch: Mismatch;
  stepsTried: number;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function isValidInTs(tsCore: CoreApi, doc: WispDoc): boolean {
  try {
    const res = tsCore.parse(JSON.stringify(doc));
    return Boolean(res.doc);
  } catch {
    return false;
  }
}

export function shrinkCase(
  tsCore: CoreApi,
  rustCore: CoreApi,
  initialDoc: WispDoc,
  initialScript: DriveScript,
  initialMismatch: Mismatch,
  tolerance = 1e-9,
  maxChecks = 250,
  options: DifferentialOptions = {},
): ShrunkFailure {
  let bestDoc = clone(initialDoc);
  let bestScript = clone(initialScript);
  let bestMismatch = initialMismatch;
  let checks = 0;

  const test = (doc: WispDoc, script: DriveScript, requireValid = true): Mismatch | null => {
    if (checks >= maxChecks) return null;
    checks++;
    if (requireValid && bestMismatch.kind !== "parse" && !isValidInTs(tsCore, doc)) {
      return null;
    }
    const m = runDifferentialCase(tsCore, rustCore, doc, script, tolerance, options);
    if (!m) return null;
    // Preserve failure category when shrinking (unless parse mismatch)
    if (bestMismatch.kind === "parse" && m.kind !== "parse") return null;
    if (bestMismatch.kind !== "parse" && m.kind === "parse") return null;
    return m;
  };

  // 1. Truncate script to the step that actually failed (plus 0 extra steps)
  if (bestMismatch.stepIndex >= 0 && bestMismatch.stepIndex + 1 < bestScript.steps.length) {
    const truncated: DriveScript = {
      seed: bestScript.seed,
      steps: bestScript.steps.slice(0, bestMismatch.stepIndex + 1),
    };
    const m = test(bestDoc, truncated, false);
    if (m) {
      bestScript = truncated;
      bestMismatch = m;
    }
  } else if (bestMismatch.stepIndex === -1 && bestScript.steps.length > 0) {
    const empty: DriveScript = { seed: bestScript.seed, steps: [] };
    const m = test(bestDoc, empty, false);
    if (m) {
      bestScript = empty;
      bestMismatch = m;
    }
  }

  // 2. Greedily remove individual script steps (from back to front)
  for (let i = bestScript.steps.length - 1; i >= 0 && checks < maxChecks; i--) {
    const cand: DriveScript = {
      seed: bestScript.seed,
      steps: bestScript.steps.filter((_, idx) => idx !== i),
    };
    const m = test(bestDoc, cand, false);
    if (m) {
      bestScript = cand;
      bestMismatch = m;
    }
  }

  // 3. Drop bindings
  if (bestDoc.bindings && bestDoc.bindings.length > 0) {
    const noBindings = clone(bestDoc);
    delete noBindings.bindings;
    const mAll = test(noBindings, bestScript);
    if (mAll) {
      bestDoc = noBindings;
      bestMismatch = mAll;
    } else {
      for (let i = (bestDoc.bindings?.length ?? 0) - 1; i >= 0 && checks < maxChecks; i--) {
        const cand = clone(bestDoc);
        cand.bindings!.splice(i, 1);
        if (cand.bindings!.length === 0) delete cand.bindings;
        const m = test(cand, bestScript);
        if (m) {
          bestDoc = cand;
          bestMismatch = m;
        }
      }
    }
  }

  // 4. Drop listeners
  if (bestDoc.machine?.listeners && bestDoc.machine.listeners.length > 0) {
    const noLs = clone(bestDoc);
    delete noLs.machine!.listeners;
    const mAll = test(noLs, bestScript);
    if (mAll) {
      bestDoc = noLs;
      bestMismatch = mAll;
    } else {
      for (let i = (bestDoc.machine.listeners?.length ?? 0) - 1; i >= 0 && checks < maxChecks; i--) {
        const cand = clone(bestDoc);
        cand.machine!.listeners!.splice(i, 1);
        if (cand.machine!.listeners!.length === 0) delete cand.machine!.listeners;
        const m = test(cand, bestScript);
        if (m) {
          bestDoc = cand;
          bestMismatch = m;
        }
      }
    }
  }

  // 5. Drop layers, transitions, state actions
  if (bestDoc.machine?.layers && bestDoc.machine.layers.length > 0) {
    for (let li = bestDoc.machine.layers.length - 1; li >= 0 && checks < maxChecks; li--) {
      const layerName = bestDoc.machine!.layers[li]!.name;
      const cand = clone(bestDoc);
      cand.machine!.layers.splice(li, 1);
      const candScript: DriveScript = {
        seed: bestScript.seed,
        steps: bestScript.steps.filter((s) => !(s.kind === "forceState" && s.layer === layerName)),
      };
      const m = test(cand, candScript);
      if (m) {
        bestDoc = cand;
        bestScript = candScript;
        bestMismatch = m;
      }
    }

    for (let li = 0; li < (bestDoc.machine?.layers.length ?? 0) && checks < maxChecks; li++) {
      const layer = bestDoc.machine!.layers[li]!;
      // Drop transitions
      for (let ti = (layer.transitions?.length ?? 0) - 1; ti >= 0 && checks < maxChecks; ti--) {
        const cand = clone(bestDoc);
        cand.machine!.layers[li]!.transitions!.splice(ti, 1);
        const m = test(cand, bestScript);
        if (m) {
          bestDoc = cand;
          bestMismatch = m;
        }
      }
      // Drop non-initial states
      const sNames = Object.keys(bestDoc.machine!.layers[li]!.states);
      for (const sName of sNames) {
        if (checks >= maxChecks) break;
        if (sName === bestDoc.machine!.layers[li]!.initial) continue;
        const cand = clone(bestDoc);
        delete cand.machine!.layers[li]!.states[sName];
        const candScript: DriveScript = {
          seed: bestScript.seed,
          steps: bestScript.steps.filter(
            (s) => !(s.kind === "forceState" && s.layer === layer.name && s.state === sName),
          ),
        };
        const m = test(cand, candScript);
        if (m) {
          bestDoc = cand;
          bestScript = candScript;
          bestMismatch = m;
        }
      }
    }
  }

  // 6. Drop clips, clip sub-parts (events, osc, poses, tracks), and poses
  if (bestDoc.clips) {
    for (const cName of Object.keys(bestDoc.clips)) {
      if (checks >= maxChecks) break;
      const cand = clone(bestDoc);
      delete cand.clips![cName];
      const m = test(cand, bestScript);
      if (m) {
        bestDoc = cand;
        bestMismatch = m;
        continue;
      }
      // Shrink clip internals
      for (const field of ["events", "osc", "poses"] as const) {
        if (checks >= maxChecks) break;
        if (bestDoc.clips![cName]?.[field]) {
          const c2 = clone(bestDoc);
          delete c2.clips![cName]![field];
          const m2 = test(c2, bestScript);
          if (m2) {
            bestDoc = c2;
            bestMismatch = m2;
          }
        }
      }
      const trackKeys = Object.keys(bestDoc.clips![cName]?.tracks ?? {});
      for (const tk of trackKeys) {
        if (checks >= maxChecks) break;
        const c2 = clone(bestDoc);
        delete c2.clips![cName]!.tracks![tk];
        const m2 = test(c2, bestScript);
        if (m2) {
          bestDoc = c2;
          bestMismatch = m2;
        }
      }
    }
  }

  if (bestDoc.poses) {
    for (const pName of Object.keys(bestDoc.poses)) {
      if (checks >= maxChecks) break;
      const cand = clone(bestDoc);
      delete cand.poses![pName];
      const m = test(cand, bestScript);
      if (m) {
        bestDoc = cand;
        bestMismatch = m;
      }
    }
  }

  // 7. Drop nodes (root or nested children), keeping at least one node
  const collectNodeIds = (list: Node[], out: string[] = []): string[] => {
    for (const n of list) {
      out.push(n.id);
      if (n.type === "group") collectNodeIds(n.children, out);
    }
    return out;
  };
  const removeNodeById = (list: Node[], id: string): Node[] => {
    const res: Node[] = [];
    for (const n of list) {
      if (n.id === id) continue;
      if (n.type === "group") {
        res.push({ ...n, children: removeNodeById(n.children, id) });
      } else {
        res.push(n);
      }
    }
    return res;
  };

  const nodeIds = collectNodeIds(bestDoc.nodes);
  for (let i = nodeIds.length - 1; i >= 0 && checks < maxChecks; i--) {
    const id = nodeIds[i]!;
    if (collectNodeIds(bestDoc.nodes).length <= 1) break;
    const cand = clone(bestDoc);
    cand.nodes = removeNodeById(cand.nodes, id);
    if (cand.nodes.length === 0) continue;
    const m = test(cand, bestScript);
    if (m) {
      bestDoc = cand;
      bestMismatch = m;
    }
  }

  // 8. Drop unused inputs
  if (bestDoc.machine?.inputs) {
    for (const inp of Object.keys(bestDoc.machine.inputs)) {
      if (checks >= maxChecks) break;
      const cand = clone(bestDoc);
      delete cand.machine!.inputs![inp];
      const candScript: DriveScript = {
        seed: bestScript.seed,
        steps: bestScript.steps.filter(
          (s) => !((s.kind === "fire" && s.trigger === inp) || (s.kind === "setInput" && s.name === inp)),
        ),
      };
      const m = test(cand, candScript);
      if (m) {
        bestDoc = cand;
        bestScript = candScript;
        bestMismatch = m;
      }
    }
  }

  return { doc: bestDoc, script: bestScript, mismatch: bestMismatch, stepsTried: checks };
}
