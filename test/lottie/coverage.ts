import { readFileSync, writeFileSync } from "node:fs";
import { importLottie } from "../../src/cli/import-lottie.ts";
import type { Finding } from "../../src/cli/lottie/source.ts";
import { unpackLottie } from "../../src/cli/lottie/dotlottie.ts";
import { fixtures } from "./cache.ts";

export type CorpusResult = {
  id: string;
  imported: boolean;
  supported: boolean;
  within: boolean;
  reason: string;
  warnings: Finding[];
  referenceRepeat?: boolean;
  frames: { foregroundMean: number; affectedPixels: number; referenceForeground: number; linearized?: number; frozenParents?: number; roundedColors?: number }[];
};

export const visualFindings = (warnings: Finding[]) => warnings.filter(({ code, category }) =>
  !(category === "approximated" && ["LOTTIE_MARKER", "LOTTIE_SPATIAL_SAMPLED", "LOTTIE_POLYSTAR_SAMPLED", "LOTTIE_ORIENTATION_SAMPLED"].includes(code)));

function reject(message: string): never {
  throw new Error(message);
}

function authoredLosses(): Finding[] {
  const { doc, diagnostics, warnings } = importLottie(readFileSync("test/lottie/fixtures/declared-loss.json", "utf8"));
  if (!doc || diagnostics.length) reject("declared-loss fixture did not import");
  const expected = [
    ["/slots", "", "SLOT"],
    ["/layers/0/ks/o", "Live title", "EXPRESSION"],
    ["/layers/0", "Live title", "TEXT"],
    ["/layers/1", "Sound", "AUDIO"],
    ["/layers/2/ddd", "3D tile", "3D"],
    ["/layers/3/shapes/2/c", "Styled tile", "EXPRESSION"],
    ["/layers/3/bm", "Styled tile", "BLEND"],
    ["/layers/3/ef/0", "Styled tile", "EFFECT"],
    ["/layers/4/shapes/0/it/0/it", "Outer fill", "PAINT_SCOPE"],
    ["/layers/3/shapes/3", "Styled tile", "SHAPE"],
    ["/layers/3/shapes/2", "Styled tile", "SHAPE"],
    ["/layers/3/shapes/1/c", "Styled tile", "SLOT"],
  ];
  if (JSON.stringify(expected) !== JSON.stringify(warnings.map(({ code, path, layer }) => [path, layer ?? "", code.slice(7)]))) {
    reject(`declared-loss fixture did not report the expected source locations: ${JSON.stringify(warnings)}`);
  }
  return warnings;
}

const begin = "<!-- BEGIN GENERATED COVERAGE -->";
const end = "<!-- END GENERATED COVERAGE -->";
const docs = "docs/IMPORT-LOTTIE.md";

export function generateCoverage(results: CorpusResult[], write: boolean): void {
  const byId = new Map(results.map((result) => [result.id, result]));
  const fixtureIds = new Set(fixtures.map(({ id }) => id));
  if (results.length !== fixtureIds.size || byId.size !== fixtureIds.size) reject("unexpected corpus size");
  for (const result of results) {
    if (!fixtureIds.has(result.id) || !result.imported || !result.referenceRepeat || !result.frames.some(({ referenceForeground }) => referenceForeground)) {
      reject(`${result.id}: missing successful import or reference measurement`);
    }
    if (!result.within && !visualFindings(result.warnings).length) reject(`${result.id}: visual miss without a declared loss`);
    for (const finding of result.warnings) {
      if (!finding.path.startsWith("/") || !finding.message || (/^\/(?:assets\/\d+\/)?layers\/\d+\b/.test(finding.path) && !finding.layer)) {
        reject(`${result.id}: finding without source context: ${JSON.stringify(finding)}`);
      }
    }
  }
  const archive = [1, 2].flatMap((v) => unpackLottie(readFileSync(`test/lottie/fixtures/dotlottie-v${v}.lottie`)).warnings);
  const authored = authoredLosses();
  const opacity = importLottie(readFileSync("test/lottie/fixtures/group-opacity.json", "utf8"));
  if (!opacity.doc || opacity.warnings.filter(({ code }) => code === "LOTTIE_GROUP_OPACITY").length !== 3) reject("opacity fixture lost a scope finding");
  const rows: [string, string, string[], string[]?][] = [
    ["Shape layers, groups, rectangles, ellipses and solid layers", "Mapped", ["shapes-group-order", "shapes-rectangle-round", "shapes-ellipse", "layers-solid-layer"]],
    ["2D parenting, split position, skew and layer in/out", "Mapped", ["layers-parent-interleaved", "layers-null-parent", "transform-position-split", "transform-group-skew-axis", "layers-time-range"]],
    ["Cubic easing, per-axis easing, hold keys and fixed-topology paths", "Mapped", ["properties-bezier-ease", "properties-multidimensional-ease", "properties-position-hold"]],
    ["Outer fills on nested geometry", "Reported omission", ["declared-loss"], ["PAINT_SCOPE"]],
    ["Solid fills, fill rules, common strokes and constant dash lengths", "Mapped", ["shape-style-winding-evenodd", "shape-style-stroke-dash"], ["MITER_LIMIT"]],
    ["Linear/radial fill gradients in supported scopes", "Mapped", ["properties-gradient-ease", "shape-style-gradient-linear-alpha", "shape-style-gradient-radial-highlight"]],
    ["Rounded stars and stable animated outline topology", "Mapped or sampled", ["shapes-star-round", "sampled-polystar"]],
    ["Curved position and path orientation", "Sampled", ["properties-position-path-ease", "properties-position-path-auto-orient"], ["SPATIAL_SAMPLED", "ORIENTATION_SAMPLED"]],
    ["Stroke trim, including common sequential trim", "Mapped with limits", ["shape-modifiers-trim-simultaneously", "useanimations-check"], ["TRIM_CROSSING"]],
    ["Nested and repeated precomps, in-point, positive stretch and viewport", "Flattened", ["layers-precomp-nested", "layers-precomp-time-start", "layers-precomp-time-stretch"]],
    ["Layer, group and precomp opacity", "Single draw exact, multiple draws approximated", ["group-opacity"], ["GROUP_OPACITY"]],
    ["Non-affine time remaps", "Approximated", ["noto-glowing-star"], ["TIME_REMAP"]],
    ["Opaque geometric masks and one opaque unstroked alpha silhouette", "Mapped", ["layers-mask", "authored-composition-checks"]],
    ["Mask union and complex track mattes", "Dropped", ["layers-mask-multiple", "layers-matte-above"], ["MASK", "MATTE", "MATTE_SOURCE"]],
    ["Duration markers and point markers", "Clips and events", ["noto-two-hearts", "authored-composition-checks"], ["MARKER"]],
    ["dotLottie v1/v2 animation selection and package metadata", "Animation mapped; metadata dropped", ["dotlottie-v1", "dotlottie-v2"], ["PACKAGE_ANIMATION", "PACKAGE_METADATA"]],
    ["Gradient strokes and images", "Dropped", ["shape-style-stroke-gradient", "layers-image-layer"], ["GRADIENT_STROKE", "IMAGE"]],
    ["Live text, audio, 3D, expressions, effects and slots", "Dropped", ["declared-loss"], ["TEXT", "AUDIO", "3D", "EXPRESSION", "EFFECT", "SLOT"]],
    ["Repeaters, merge paths and blend modes", "Dropped", ["declared-loss", "noto-party-popper"], ["SHAPE", "BLEND"]],
  ];
  const link = (id: string) => byId.has(id) ? `\`${id}\`` :
    id === "authored-composition-checks" ? "[authored composition checks](../test/cli/import-lottie.test.ts)" :
    `[${id}](../test/lottie/fixtures/${id}.${id.startsWith("dotlottie-") ? "lottie" : "json"})`;
  const lines = rows.map(([feature, status, probes, codes = []]) => {
    const warnings = probes.flatMap((id) => byId.get(id)?.warnings ?? (id === "declared-loss" ? authored : id === "group-opacity" ? opacity.warnings : id.startsWith("dotlottie-") ? archive : []));
    for (const code of codes) if (!warnings.some((finding) => finding.code === `LOTTIE_${code}`)) reject(`${feature}: missing report LOTTIE_${code}`);
    return `| ${feature} | ${status} | ${probes.map(link).join(", ")} |`;
  });
  const table = [begin, "| Feature | Treatment | Fixture evidence |", "| --- | --- | --- |", ...lines, end].join("\n");
  const existing = readFileSync(docs, "utf8");
  const start = existing.indexOf(begin), finish = existing.indexOf(end);
  if (start < 0 || finish <= start) reject("missing coverage section");
  const updated = existing.slice(0, start) + table + existing.slice(finish + end.length);
  if (write) writeFileSync(docs, updated);
  else if (existing !== updated) reject("generated public coverage table is stale");
  console.log(`Checked ${rows.length} coverage rows and every corpus report location`);
}

if (process.argv[1]?.endsWith("/coverage.ts")) {
  const [, , summary, flag] = process.argv;
  if (!summary) reject("usage: pnpm exec tsx test/lottie/coverage.ts <summary.json> [--write]");
  generateCoverage(JSON.parse(readFileSync(summary, "utf8")).results, flag === "--write");
}
