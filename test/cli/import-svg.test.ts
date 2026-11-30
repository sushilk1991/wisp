import { describe, it, expect } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { importSvg } from "../../src/cli/import-svg.ts";
import type { Node } from "../../src/core/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const babySvg = readFileSync(join(here, "../../art/concepts/muse/baby.svg"), "utf8");

function flatten(nodes: Node[], out: Node[] = []): Node[] {
  for (const n of nodes) { out.push(n); if (n.type === "group") flatten(n.children, out); }
  return out;
}
const byId = (nodes: Node[], id: string) => flatten(nodes).find((n) => n.id === id);

describe("import-svg: baby.svg", () => {
  const { doc, warnings } = importSvg(babySvg, "baby");
  const all = flatten(doc.nodes);

  it("artboard from viewBox", () => {
    expect(doc.wisp).toBe("0.1");
    expect(doc.artboard).toMatchObject({ width: 600, height: 600 });
  });

  it("node count matches the SVG drawable elements", () => {
    // 44 <g> + 33 <path> + 29 <circle> + 22 <ellipse> + 1 <rect> in baby.svg
    expect(all.length).toBe(129);
    expect(all.filter((n) => n.type === "group").length).toBe(44);
  });

  it("ids are preserved, valid and unique", () => {
    for (const id of ["baby", "body", "head", "face", "eyeL", "pupilR", "mouthCry", "eyesHeart", "tearL", "heart", "background"]) {
      expect(byId(doc.nodes, id), id).toBeTruthy();
    }
    const ids = all.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/);
  });

  it("data-pivot becomes origin", () => {
    expect(byId(doc.nodes, "head")?.origin).toEqual([300, 298]);
    expect(byId(doc.nodes, "armL")?.origin).toEqual([238, 332]);
    expect(byId(doc.nodes, "pupilL")?.origin).toEqual([249, 205]);
    // every group that had a pivot in the source has an origin here
    expect(byId(doc.nodes, "legR")?.origin).toEqual([355, 438]);
  });

  it("hidden groups become visible:false, defaults stay visible", () => {
    for (const id of ["mouthCry", "mouthO", "eyesHeart", "eyesClosedCry", "tearL", "heart", "blush"]) {
      expect(byId(doc.nodes, id)?.visible, id).toBe(false);
    }
    expect(byId(doc.nodes, "mouthSmile")?.visible).not.toBe(false);
    expect(byId(doc.nodes, "eyeL")?.visible).not.toBe(false);
  });

  it("gradients resolve (objectBoundingBox against shape bounds)", () => {
    const body = byId(doc.nodes, "body");
    const onesie = flatten(body?.type === "group" ? body.children : []).find((n) => n.type === "path");
    expect(onesie && "fill" in onesie ? (onesie.fill as { type?: string })?.type : undefined).toBe("linear");
    const head = byId(doc.nodes, "head");
    const skull = flatten(head?.type === "group" ? head.children : []).find((n) => n.type === "ellipse" && n.id.startsWith("head_ellipse"));
    const fill = skull && "fill" in skull ? skull.fill as { type?: string; cy?: number } : undefined;
    expect(fill?.type).toBe("radial");
    expect(fill?.cy).toBeCloseTo(90 + 0.38 * 220, 0);
  });

  it("nothing is dropped unreported", () => {
    const tags = warnings.map((w) => w.tag);
    expect(tags).toContain("title");
    expect(tags).toContain("filter"); // defs filter
    // the soft-shadow ellipse keeps the shape but reports its filter
    expect(warnings.some((w) => w.message.includes("filter"))).toBe(true);
    for (const w of warnings) expect(w.message.length).toBeGreaterThan(0);
  });

  it("writes the imported doc to test/cli/out", () => {
    const outDir = join(here, "out");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "baby.wisp.json"), JSON.stringify(doc, null, 2) + "\n");
  });
});

describe("import-svg: hidden groups (animator regression)", () => {
  it("display:none marks only the carrying element, never descendants", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <g id="eyesSqueeze" display="none">
    <path d="M10 10 L30 20 L10 30" fill="none" stroke="#000" stroke-width="4"/>
    <g id="inner"><ellipse cx="50" cy="50" rx="5" ry="5"/></g>
    <ellipse id="selfHidden" cx="70" cy="70" rx="4" ry="4" visibility="hidden"/>
  </g>
  <g id="dim" opacity="0.5"><ellipse id="dimChild" cx="20" cy="80" rx="5" ry="5"/></g>
</svg>`;
    const { doc } = importSvg(svg, "regression");
    expect(byId(doc.nodes, "eyesSqueeze")?.visible).toBe(false);
    const child = flatten(doc.nodes).find((n) => n.id.startsWith("eyesSqueeze_path"));
    expect(child?.visible, "descendant path must stay visible so group.visible=true shows it").not.toBe(false);
    expect(byId(doc.nodes, "inner")?.visible).not.toBe(false);
    expect(byId(doc.nodes, "selfHidden")?.visible).toBe(false); // carries its own visibility
    // opacity must not be inherited either (Wisp opacity multiplies down the tree)
    expect(byId(doc.nodes, "dim")?.opacity).toBe(0.5);
    expect(byId(doc.nodes, "dimChild")?.opacity).toBeUndefined();
  });
});

describe("import-svg: units", () => {
  it("sanitizes ids, folds opacity into alpha, maps shapes and transforms", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <g id="bad-id!" transform="translate(5,6)">
        <rect x="10" y="10" width="20" height="10" rx="3" fill="#ff0000" fill-opacity="0.5"/>
        <line x1="0" y1="0" x2="10" y2="10" stroke="#000" stroke-width="2"/>
        <polygon points="0,0 10,0 5,8" style="fill:#00ff00;opacity:0.25"/>
        <ellipse cx="50" cy="50" rx="10" ry="6" transform="rotate(30 50 50)" fill="rgb(0,0,255)"/>
        <text id="label">hi</text>
      </g></svg>`;
    const { doc, warnings } = importSvg(svg, "unit");
    const all = flatten(doc.nodes);
    const g = all[0]!;
    expect(g.id).toBe("bad_id_");
    expect(g).toMatchObject({ x: 5, y: 6 });
    const rect = all.find((n) => n.type === "rect")!;
    expect(rect).toMatchObject({ cx: 20, cy: 15, width: 20, height: 10, radius: 3, fill: "#ff000080" });
    const line = all.find((n) => n.type === "path" && "stroke" in n && n.stroke)!;
    expect(line).toMatchObject({ d: "M0 0L10 10" });
    const poly = all.find((n) => n.type === "path" && "fill" in n && n.fill === "#00ff00")!;
    expect(poly).toMatchObject({ d: "M0 0L10 0L5 8Z", opacity: 0.25 });
    const ell = all.find((n) => n.type === "ellipse")!;
    expect(ell).toMatchObject({ rotation: 30, origin: [50, 50], fill: "#0000ff" });
    expect(warnings.some((w) => w.tag === "text" && w.elementId === "label")).toBe(true);
  });

  it("userSpaceOnUse gradient is used directly", () => {
    const svg = `<svg viewBox="0 0 10 10"><defs>
      <linearGradient id="g1" gradientUnits="userSpaceOnUse" x1="1" y1="2" x2="3" y2="4">
        <stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff" stop-opacity="0.5"/>
      </linearGradient></defs>
      <rect x="0" y="0" width="10" height="10" fill="url(#g1)"/></svg>`;
    const { doc } = importSvg(svg, "g");
    const r = flatten(doc.nodes)[0]!;
    expect("fill" in r && r.fill).toMatchObject({ type: "linear", x1: 1, y1: 2, x2: 3, y2: 4 });
    expect("fill" in r && typeof r.fill === "object" && r.fill && "stops" in r.fill ? r.fill.stops[1]?.color : "").toBe("#ffffff80");
  });
});
