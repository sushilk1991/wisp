/**
 * STARTER (CLI lint): the document is still mostly a `wisp new --kind` starter as written.
 *
 * A starter is the same star, creature and stack of photos for everyone who runs the command, so a
 * document that still is one answers nobody's request, however finished it looks. Measured on
 * small-model runs: documents that kept 58–100% of a starter's nodes were recognisably the
 * starter; honest redraws kept 0–53%. Hence the limit below.
 *
 * Runs in the CLI beside the engine's lint() (core is engine-owned), merged by `wisp lint` and
 * `wisp check`. It is a warning, so `check` still passes and `check --strict` fails on it.
 * The code is a plain name on purpose: the `L2xx` range belongs to the engine's lint.
 */
import type { Diagnostic, Node, WispDoc } from "../core/types.ts";
import { buildStarter, PALETTE_NAMES, STARTER_KINDS, type StarterKind } from "./starters.ts";

export const STARTER_CODE = "STARTER";
/** At or above this share of the document's nodes unchanged, it is still the starter. */
export const STARTER_SHARE_LIMIT = 0.55;
/** Fewer unchanged nodes than this is a borrowed part, not a starter. */
const MIN_UNCHANGED = 8;

/** The parts that make each starter recognisable, most telling first, and what to do about them. */
export const STARTER_SUBJECT: Record<StarterKind, { ids: string[]; redraw: string }> = {
  character: {
    ids: ["torso", "belly", "armL", "armR", "footL", "footR", "stem", "leafL", "leafR", "mouth", "eyeWhiteL", "eyeWhiteR", "cheekL", "cheekR"],
    redraw: "give the body an outline of its own (a new `d` for `torso`; reshape or drop `belly`, the arms and the feet), swap the sprout for a feature your character has (ears, hair, a tail, a hat, a prop) and set the face to its mood",
  },
  icon: {
    ids: ["glyphOff", "glyphFill", "disc", "ring", "halo", "rayA1", "rayA2", "rayA3", "rayB1", "rayB2", "rayB3", "glyphShine"],
    redraw: "draw your own glyph (a new `d` for `glyphOff` and `glyphFill`), and make the control around it yours too: another shape for `disc` and `ring` (a rounded square, a pill, a card), a burst of your own in place of the six rays",
  },
  scene: {
    ids: ["sheet", "photo", "sun", "hillBack", "hillFront", "bar1", "bar2", "backCard", "badgeDisc", "plusH", "plusV", "blob"],
    redraw: "draw the objects your scene is about in place of the photo cards (`card`, `backCard`) and what is on them, and a badge of your own",
  },
};

type Parse = (source: string) => { doc?: WispDoc | null };

/** id → the node's own properties (children apart), keys sorted so key order cannot matter. */
function flatten(nodes: readonly Node[] | undefined, map = new Map<string, string>()): Map<string, string> {
  for (const n of nodes ?? []) {
    const { children, ...own } = n as Node & { children?: Node[] };
    if (typeof own.id === "string") map.set(own.id, canonical(own));
    flatten(children, map);
  }
  return map;
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

export interface StarterShare { kind: StarterKind; unchanged: string[]; total: number; share: number }

/**
 * A measure of how much of `doc` is a starter as written, for the starter it shares most with;
 * null when it shares too few ids with every starter for a finding to be possible.
 * A node counts as unchanged when a starter node of the same id has exactly the same properties.
 * References are parsed by the same `parse` as the document, in every palette, so neither what
 * `parse` normalises nor a change of `--palette` moves the number.
 */
export function makeStarterShare(parse: Parse): (doc: WispDoc) => StarterShare | null {
  let refs: { kind: StarterKind; nodes: Map<string, string> }[] | undefined;
  let ids: Set<string>[] | undefined;
  return (doc) => {
    const mine = flatten(doc.nodes);
    if (!mine.size) return null;
    // A cheap gate first, so documents that never were a starter pay almost nothing: a finding
    // needs MIN_UNCHANGED unchanged nodes, and a node can only be unchanged if its id is a starter's.
    ids ??= STARTER_KINDS.map((kind) => new Set(flatten(buildStarter(kind, "starter").doc.nodes).keys()));
    const sharesEnough = ids.some((set) => { let n = 0; for (const id of mine.keys()) if (set.has(id)) n++; return n >= MIN_UNCHANGED; });
    if (!sharesEnough) return null;
    refs ??= STARTER_KINDS.flatMap((kind) => PALETTE_NAMES.map((palette) => {
      const parsed = parse(JSON.stringify(buildStarter(kind, "starter", palette).doc)).doc;
      return { kind, nodes: flatten(parsed?.nodes) };
    }));
    let best: StarterShare | null = null;
    for (const ref of refs) {
      const unchanged: string[] = [];
      for (const [id, own] of mine) if (ref.nodes.get(id) === own) unchanged.push(id);
      if (!best || unchanged.length > best.unchanged.length) best = { kind: ref.kind, unchanged, total: mine.size, share: unchanged.length / mine.size };
    }
    return best;
  };
}

/** The lint: one warning when the document is still mostly a starter. */
export function makeStarterLint(parse: Parse): (doc: WispDoc) => Diagnostic[] {
  const shareOf = makeStarterShare(parse);
  return (doc) => {
    const s = shareOf(doc);
    if (!s || s.unchanged.length < MIN_UNCHANGED || s.share < STARTER_SHARE_LIMIT) return [];
    const subject = STARTER_SUBJECT[s.kind];
    const kept = new Set(s.unchanged);
    const named = [...subject.ids.filter((id) => kept.has(id)), ...s.unchanged.filter((id) => !subject.ids.includes(id))];
    const shown = named.slice(0, 10).map((id) => `\`${id}\``).join(", ");
    const more = named.length > 10 ? ` and ${named.length - 10} more` : "";
    return [{
      severity: "warning",
      code: STARTER_CODE,
      path: "/nodes",
      message: `still ${Math.round(s.share * 100)}% the \`${s.kind}\` starter: ${s.unchanged.length} of ${s.total} nodes are exactly as \`wisp new --kind ${s.kind}\` wrote them`,
      hint: `everyone who runs that command gets this same ${s.kind === "icon" ? "control" : s.kind}, so it is not yet an answer to the request. Unchanged: ${shown}${more}. Redraw the subject: ${subject.redraw}. Replace shapes rather than nudging numbers; keep the palette roles, the shading, the shadow and the timing.`,
    }];
  };
}
