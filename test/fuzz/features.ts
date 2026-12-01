/** Spec revision feature flags for the differential fuzzer. */

export type SpecRevision =
  | "0.1.4"
  | "0.1.5"
  | "0.1.6"
  | "0.1.7"
  | "0.1.8"
  | "0.1.9"
  | "0.2"
  | "0.2.1"
  | "0.2.2"
  | "0.2.5"
  | "0.3.0";

export interface SpecFeatures {
  revision: SpecRevision;
  /** §6 prop(path), Binding output: "lag", gain (0.1.2+). */
  propAndLag: boolean;
  /** §6 pointer.present and artboard-pinned pointer.inside (0.1.4+). */
  pointerPresent: boolean;
  /** §3.3 stroke trimStart/trimEnd/trimOffset and dashOffset (0.1.5+). */
  strokeTrim: boolean;
  /** §6 aimX/aimY expressions (0.1.6+). */
  aim: boolean;
  /** §3.2 emitter colors array (0.1.6+). */
  emitterColors: boolean;
  /** §5.2/§5.3/§17 0.1.7 review semantics (chained interruption mix(), multi-down click, tiny dt, __proto__ names). */
  review017: boolean;
  /** §3.4/§5/§5.2 0.1.8 features (animated gradients, shortest-path crossfade rotation, smoothed number inputs). */
  errata018: boolean;
  /** §5.3 pointerCancel (0.1.9+). */
  pointerCancel: boolean;
  /** §18 0.2 preview text nodes with embedded fonts and templates. */
  text02: boolean;
  /** §19/§20 0.2.1 rest detection (`settled`/`awake()`) and string inputs. */
  restAndStrings021: boolean;
  /** §21 0.2.2 components (`components`, `instance` nodes, `on: "event"`, `/` paths). */
  components022: boolean;
  /** §18/§2 0.2.5 text `maxWidth`/`fitSize` and hidden/transparent clip masks. */
  fitClip025: boolean;
  /** §22 0.3.0 bones, skinned paths and the ik / follow / wave constraints. */
  bones030: boolean;
}

export function featuresForRevision(revision: SpecRevision = "0.1.7"): SpecFeatures {
  const order: Record<SpecRevision, number> = {
    "0.1.4": 4,
    "0.1.5": 5,
    "0.1.6": 6,
    "0.1.7": 7,
    "0.1.8": 8,
    "0.1.9": 9,
    "0.2": 20,
    "0.2.1": 21,
    "0.2.2": 22,
    "0.2.5": 25,
    "0.3.0": 30,
  };
  const v = order[revision];
  return {
    revision,
    propAndLag: true,
    pointerPresent: v >= 4,
    strokeTrim: v >= 5,
    aim: v >= 6,
    emitterColors: v >= 6,
    review017: v >= 7,
    errata018: v >= 8,
    pointerCancel: v >= 9,
    text02: v >= 20,
    restAndStrings021: v >= 21,
    components022: v >= 22,
    fitClip025: v >= 25,
    bones030: v >= 30,
  };
}
