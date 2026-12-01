/**
 * STARTER: `wisp lint` and `wisp check` say when a document is still mostly a `wisp new --kind`
 * starter as written, and `check --strict` fails on it.
 *
 * The limit comes from measured small-model runs: documents that kept 58–100% of a starter's nodes
 * were recognisably the starter, honest redraws kept 0–53%.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "../../src/core/index.ts";
import type { WispDoc } from "../../src/core/types.ts";
import { run } from "../../src/cli/main.ts";
import { PALETTE_NAMES, STARTER_KINDS, buildStarter, type StarterKind } from "../../src/cli/starters.ts";
import { STARTER_CODE, STARTER_SHARE_LIMIT, STARTER_SUBJECT, makeStarterLint, makeStarterShare } from "../../src/cli/starter-lint.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

async function cli(argv: string[]): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}

let dir = "";
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "wisp-starter-lint-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

type AnyNode = Record<string, unknown> & { id: string; children?: AnyNode[] };
const flat = (nodes: AnyNode[], out: AnyNode[] = []): AnyNode[] => { for (const n of nodes) { out.push(n); if (n.children) flat(n.children, out); } return out; };
/** A parsed starter whose first `count` nodes (document order) have been redrawn. */
function redrawn(kind: StarterKind, count: number): WispDoc {
  const doc = parse(JSON.stringify(buildStarter(kind, "mine").doc)).doc!;
  flat(doc.nodes as unknown as AnyNode[]).slice(0, count).forEach((n) => { n.opacity = 0.123; });
  return doc;
}
const lint = makeStarterLint(parse);
const shareOf = makeStarterShare(parse);

describe("cli: the STARTER finding", () => {
  for (const kind of STARTER_KINDS) {
    it(`${kind}: a starter as written is reported by lint and check, and fails check --strict`, async () => {
      const out = join(dir, `${kind}.wisp.json`);
      expect((await cli(["new", `my-${kind}`, "--kind", kind, "-o", out])).code).toBe(0);
      const total = flat(JSON.parse(readFileSync(out, "utf8")).nodes).length;

      const linted = await cli(["lint", out, "--json"]);
      expect(linted.code).toBe(0); // a warning: lint still exits 0
      const found = JSON.parse(linted.text).diagnostics.filter((d: { code: string }) => d.code === STARTER_CODE);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ severity: "warning", path: "/nodes" });
      expect(found[0].message).toBe(`still 100% the \`${kind}\` starter: ${total} of ${total} nodes are exactly as \`wisp new --kind ${kind}\` wrote them`);
      // The hint says what to redraw and names the parts, most telling first; it never prints the limit.
      expect(found[0].hint).toContain(`\`${STARTER_SUBJECT[kind].ids[0]}\``);
      expect(found[0].hint).toMatch(/Redraw the subject: /);
      expect(found[0].hint).not.toMatch(/55|limit|threshold/);

      const human = await cli(["lint", out]);
      expect(human.text).toMatch(new RegExp(`^STARTER /nodes: still 100% the \`${kind}\` starter`, "m"));
      expect(human.text).toMatch(/^ {2}hint: /m);

      const checked = await cli(["check", out]);
      expect(checked.code, checked.text).toBe(0);
      // The last line is the one a hurried reader acts on.
      expect(checked.text.trimEnd().split("\n").at(-1)).toMatch(/^check ok, but NOT DONE: still 100% the `\w+` starter: .* --strict fails until you do\./);
      const strict = await cli(["check", out, "--strict"]);
      expect(strict.code).toBe(1);
      expect(strict.text.trimEnd().split("\n").at(-1)).toMatch(/^check FAILED: 1 lint finding \(--strict\) — still 100% the/);
    });

    it(`${kind}: every part the hint can name exists in the starter`, () => {
      const ids = new Set(flat(buildStarter(kind, "x").doc.nodes as unknown as AnyNode[]).map((n) => n.id));
      for (const id of STARTER_SUBJECT[kind].ids) expect(ids.has(id), id).toBe(true);
    });

    it(`${kind}: a new palette or a new name is not a redraw`, () => {
      for (const palette of PALETTE_NAMES) {
        const doc = parse(JSON.stringify(buildStarter(kind, `named-${palette}`, palette).doc)).doc!;
        expect(shareOf(doc)).toMatchObject({ kind, share: 1 });
      }
      const recoloured = parse(JSON.stringify(buildStarter(kind, "x").doc)).doc!;
      (recoloured as unknown as { palette: Record<string, string> }).palette.body = "#123456";
      expect(lint(recoloured)).toHaveLength(1);
    });

    it(`${kind}: the finding stops once less than ${Math.round(STARTER_SHARE_LIMIT * 100)}% of the nodes are the starter's`, () => {
      const total = flat(buildStarter(kind, "x").doc.nodes as unknown as AnyNode[]).length;
      const keepAtLimit = Math.ceil(total * STARTER_SHARE_LIMIT);            // fewest unchanged nodes that still trip
      const tripping = redrawn(kind, total - keepAtLimit);
      expect(shareOf(tripping)!.unchanged).toHaveLength(keepAtLimit);
      expect(lint(tripping).map((d) => d.code)).toEqual([STARTER_CODE]);
      expect(lint(tripping)[0]!.message).toContain(`${keepAtLimit} of ${total} nodes`);
      expect(lint(redrawn(kind, total - keepAtLimit + 1))).toEqual([]);
    });
  }

  it("a new glyph on the icon starter's button is still the starter (16 of 18 nodes)", () => {
    const doc = parse(JSON.stringify(buildStarter("icon", "like").doc)).doc!;
    for (const n of flat(doc.nodes as unknown as AnyNode[])) if (n.id === "glyphOff" || n.id === "glyphFill") n.d = "M 0 -20 L 20 20 L -20 20 Z";
    const [found] = lint(doc);
    expect(found?.message).toMatch(/^still 89% the `icon` starter: 16 of 18 nodes/);
    // The glyph is theirs now, so the hint leads with what is still the starter's.
    expect(found!.hint).toMatch(/Unchanged: `disc`, `ring`, `halo`/);
    expect(found!.hint).toMatch(/make the control around it yours too/);
  });

  it("key order does not hide a starter node", () => {
    const doc = parse(JSON.stringify(buildStarter("scene", "x").doc)).doc!;
    const reverse = (n: AnyNode): AnyNode => Object.fromEntries(Object.entries(n).reverse().map(([k, v]) => [k, k === "children" ? (v as AnyNode[]).map(reverse) : v])) as AnyNode;
    (doc as unknown as { nodes: AnyNode[] }).nodes = (doc.nodes as unknown as AnyNode[]).map(reverse);
    expect(shareOf(doc)).toMatchObject({ kind: "scene", share: 1 });
  });

  it("a few borrowed starter parts are not a starter", () => {
    const doc = parse(JSON.stringify(buildStarter("character", "x").doc)).doc!;
    // Only the floaters and the glow are left: 5 nodes, all the starter's, far too few to be it.
    (doc as unknown as { nodes: AnyNode[] }).nodes = (doc.nodes as unknown as AnyNode[]).filter((n) => ["glow", "dotA", "dotB", "ringA", "sparkA"].includes(n.id));
    expect(shareOf(doc)).toBeNull();
    expect(lint(doc)).toEqual([]);
  });

  it("documents that never were a starter are not reported", async () => {
    const bare = join(dir, "bare.wisp.json");
    expect((await cli(["new", "bare", "-o", bare])).code).toBe(0);
    expect((await cli(["check", bare, "--strict"])).code).toBe(0);
    for (const example of ["examples/hello/toggle.wisp.json", "examples/cookbook/counter.wisp.json"]) {
      const res = await cli(["lint", join(root, example), "--json"]);
      expect(JSON.parse(res.text).diagnostics.filter((d: { code: string }) => d.code === STARTER_CODE), example).toEqual([]);
    }
  });

  it("a starter redrawn past the limit is no longer reported", async () => {
    // Redraw in the file, the way an author would: new geometry for most parts, same ids.
    const out = join(dir, "redrawn.wisp.json");
    expect((await cli(["new", "redrawn", "--kind", "icon", "-o", out])).code).toBe(0);
    const doc = JSON.parse(readFileSync(out, "utf8"));
    for (const n of flat(doc.nodes)) if (/^(ray|glyphOff|glyphFill|glyphShine|halo)/.test(n.id)) n.opacity = 0.123;
    writeFileSync(out, JSON.stringify(doc, null, 2));
    const linted = JSON.parse((await cli(["lint", out, "--json"])).text);
    expect(linted.diagnostics.filter((d: { code: string }) => d.code === STARTER_CODE)).toEqual([]);
  });
});
