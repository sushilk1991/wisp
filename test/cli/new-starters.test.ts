/**
 * `wisp new --kind … --palette …` and `wisp skill [topic]`.
 *
 * The starters are the quality bar an agent starts from, so the promises the authoring guide makes
 * about them are asserted here: each one passes `wisp check` as written, in every palette, with
 * exactly one finding (it is still the starter: `STARTER`, test/cli/starter-lint.test.ts), and
 * follows the look rules it is held up as an example of.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run, SKILL_TOPICS } from "../../src/cli/main.ts";
import { DEFAULT_PALETTE, PALETTES, PALETTE_NAMES, STARTER_KINDS, buildStarter } from "../../src/cli/starters.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

async function cli(argv: string[]): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}

let dir = "";
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "wisp-new-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

type AnyNode = { id?: string; type: string; fill?: unknown; stroke?: { color?: string }; shadow?: { color?: string }; particle?: AnyNode; colors?: string[]; children?: AnyNode[] };
function walk(nodes: AnyNode[], visit: (n: AnyNode) => void): void {
  for (const n of nodes) { visit(n); if (n.particle) visit(n.particle); if (n.children) walk(n.children, visit); }
}

describe("cli: wisp new --kind", () => {
  for (const kind of STARTER_KINDS) {
    it(`${kind}: passes check as written, with a sim that asserts something and no finding but STARTER`, async () => {
      const out = join(dir, `${kind}.wisp.json`);
      const made = await cli(["new", `my-${kind}`, "--kind", kind, "-o", out, "--json"]);
      expect(made.code, made.text).toBe(0);
      const j = JSON.parse(made.text);
      expect(j).toMatchObject({ ok: true, command: "new", output: out, script: join(dir, `${kind}.sim.json`), kind, palette: DEFAULT_PALETTE[kind] });
      expect(j.hint).toMatch(/redraw the subject/);
      expect(JSON.parse(readFileSync(out, "utf8")).name).toBe(`my-${kind}`);

      const checked = await cli(["check", out, "--json"]);
      expect(checked.code, checked.text).toBe(0);
      const c = JSON.parse(checked.text);
      expect(c.validate.ok).toBe(true);
      expect(c.sim.ok).toBe(true);
      expect(c.sim.expects).toBeGreaterThanOrEqual(3);
      // Nothing above info may remain except the one warning that it is still the starter;
      // that warning is the only reason --strict fails on a starter as written.
      expect(c.diagnostics.filter((d: { severity: string }) => d.severity !== "info").map((d: { code: string }) => d.code)).toEqual(["STARTER"]);
      expect((await cli(["check", out, "--strict"])).code).toBe(1);
    });

    for (const palette of PALETTE_NAMES) {
      it(`${kind} in ${palette}: valid, lint-clean and its sim passes`, async () => {
        const out = join(dir, `${kind}-${palette}.wisp.json`);
        expect((await cli(["new", "p", "--kind", kind, "--palette", palette, "-o", out])).code).toBe(0);
        expect(JSON.parse(readFileSync(out, "utf8")).palette).toEqual(PALETTES[palette]);
        const checked = await cli(["check", out, "--json"]);
        expect(checked.code, checked.text).toBe(0);
        const findings = JSON.parse(checked.text).diagnostics.filter((d: { severity: string }) => d.severity !== "info");
        expect(findings.map((d: { code: string }) => d.code)).toEqual(["STARTER"]);
      });
    }

    it(`${kind}: follows the look rules the guide holds it up for`, () => {
      const { doc, sim } = buildStarter(kind, "look");
      const d = doc as unknown as { description: string; palette: Record<string, string>; nodes: AnyNode[]; clips: Record<string, { tracks?: Record<string, unknown> }>; machine: { listeners: { on: string }[] }; bindings: { spring?: unknown; expr: string }[] };
      let gradients = 0, shadows = 0;
      const raw: string[] = [];
      const color = (c: unknown, where: string) => {
        if (typeof c !== "string") return;
        if (c.startsWith("$")) { expect(d.palette, `${where}: ${c} is not a palette role`).toHaveProperty(c.slice(1)); return; }
        // White (a highlight, a glint, a mark on the accent) is the only colour allowed outside the palette.
        if (!/^#FFFFFF([0-9A-F]{2})?$/i.test(c)) raw.push(`${where}: ${c}`);
      };
      walk(d.nodes, (n) => {
        const where = n.id ?? n.type;
        if (n.fill && typeof n.fill === "object") {
          gradients++;
          for (const s of (n.fill as { stops: { color: string }[] }).stops) color(s.color, where);
        } else color(n.fill, where);
        color(n.stroke?.color, where);
        if (n.shadow) { shadows++; color(n.shadow.color, where); }
        for (const c of n.colors ?? []) color(c, where);
      });
      expect(raw, "every colour is a palette role").toEqual([]);
      expect(gradients, "shaded, not flat").toBeGreaterThanOrEqual(2);
      // Depth: a drop shadow, or a ground ellipse painted with the shadow role.
      const ground = JSON.stringify(d.nodes).includes('"fill":"$shadow"');
      expect(shadows > 0 || ground, "grounded").toBe(true);
      expect(d.machine.listeners.some((l) => l.on === "pointerdown"), "answers on press, not only on click").toBe(true);
      const eases = JSON.stringify(d.clips);
      // Anticipation and overshoot: an ease-in into the wind-up, an `outBack` out of it, nothing linear.
      for (const ease of ["outBack", "inQuad"]) expect(eases, `uses ${ease}`).toContain(`"ease":"${ease}"`);
      expect(new Set([...eases.matchAll(/"ease":"(\w+)"/g)].map((m) => m[1])).size, "at least three kinds of easing").toBeGreaterThanOrEqual(3);
      expect(eases).not.toContain('"ease":"linear"');
      // Pointer-driven motion is always sprung (the reacting ground shadow reads a property, not the pointer).
      for (const b of d.bindings.filter((x) => /look[XY]\(/.test(x.expr))) expect(b.spring, b.expr).toBeTruthy();
      expect(d.description).toMatch(/Host: /);
      expect(d.description).toMatch(/palette/);
      expect((sim as { steps: unknown[] }).steps.length).toBeGreaterThanOrEqual(5);
    });
  }

  it("says which kinds and palettes exist, and writes nothing, when the request is wrong", async () => {
    const cases: [string[], RegExp][] = [
      [["new", "x", "--kind", "robot", "-o", join(dir, "x1.wisp.json")], /unknown --kind "robot"[\s\S]*character, icon, scene/],
      [["new", "x", "--kind", "icon", "--palette", "neon", "-o", join(dir, "x2.wisp.json")], /unknown --palette "neon"[\s\S]*fresh, calm, warm, berry, night/],
      [["new", "x", "--palette", "calm", "-o", join(dir, "x3.wisp.json")], /--palette needs --kind/],
    ];
    for (const [argv, message] of cases) {
      const r = await cli(argv);
      expect(r.code, argv.join(" ")).toBe(2);
      expect(r.text).toMatch(message);
    }
    for (const n of ["x1", "x2", "x3"]) {
      expect(existsSync(join(dir, `${n}.wisp.json`))).toBe(false);
      expect(existsSync(join(dir, `${n}.sim.json`))).toBe(false);
    }
  });

  it("refuses to overwrite an existing starter", async () => {
    const out = join(dir, "twice.wisp.json");
    expect((await cli(["new", "twice", "--kind", "icon", "-o", out])).code).toBe(0);
    const again = await cli(["new", "twice", "--kind", "scene", "-o", out, "--json"]);
    expect(again.code).toBe(1);
    expect(again.text).toContain("already exists");
    expect(JSON.parse(readFileSync(out, "utf8")).description).toMatch(/favourite button/);
  });

  it("with no --kind still writes the smallest skeleton, and it passes check --strict", async () => {
    const out = join(dir, "bare.wisp.json");
    const made = await cli(["new", "bare", "-o", out, "--json"]);
    expect(made.code).toBe(0);
    expect(JSON.parse(made.text)).not.toHaveProperty("kind");
    const doc = JSON.parse(readFileSync(out, "utf8"));
    expect(Object.keys(doc.clips)).toEqual(["breathe", "pop"]);
    expect((await cli(["check", out, "--strict"])).code).toBe(0);
  });

  it("names the kinds and palettes in --help", async () => {
    const help = (await cli(["--help"])).text;
    expect(help).toContain(`--kind ${STARTER_KINDS.join("|")}`);
    expect(help).toContain(`--palette ${PALETTE_NAMES.join("|")}`);
  });
});

describe("cli: wisp skill", () => {
  it("prints the guide with the header that skill loaders need", async () => {
    const r = await cli(["skill"]);
    expect(r.code).toBe(0);
    expect(r.text).toBe(readFileSync(join(root, "skills", "wisp", "SKILL.md"), "utf8"));
    // Agent Skills format: without `name` and `description` a loader skips the file.
    const header = r.text.match(/^---\n([\s\S]*?)\n---\n/);
    expect(header, "front matter").not.toBeNull();
    const name = header![1]!.match(/^name: (.+)$/m)?.[1];
    const description = header![1]!.match(/^description: (.+)$/m)?.[1] ?? "";
    expect(name).toBe("wisp");
    expect(description.length).toBeGreaterThan(80);
    expect(description.length).toBeLessThanOrEqual(1024);
  });

  it("teaches the look before the format, and names every starter kind and palette", async () => {
    const text = (await cli(["skill"])).text;
    const at = (needle: string) => { const i = text.indexOf(needle); expect(i, needle).toBeGreaterThan(-1); return i; };
    expect(at("## Quick start")).toBeLessThan(at("## The look"));
    expect(at("## The look")).toBeLessThan(at("## Motion: the numbers"));
    expect(at("## Motion: the numbers")).toBeLessThan(at("## 1. Mental model"));
    for (const kind of STARTER_KINDS) expect(text).toContain(`| \`${kind}\` |`);
    // The palette table in the guide is the same data `wisp new --palette` writes.
    for (const palette of PALETTE_NAMES) {
      for (const role of ["ground", "glow", "surface", "body", "shade", "light", "accent", "accentLight", "ink"] as const) {
        const row = text.split("\n").find((l) => l.startsWith(`| \`${role}\` |`));
        expect(row, `${role} row`).toBeDefined();
        expect(row, `${palette}.${role}`).toContain(`\`${PALETTES[palette][role]}\``);
      }
    }
  });

  it("prints the longer documents by topic", async () => {
    for (const [topic, entry] of Object.entries(SKILL_TOPICS)) {
      const r = await cli(["skill", topic, "--json"]);
      expect(r.code, topic).toBe(0);
      const j = JSON.parse(r.text);
      expect(j).toMatchObject({ ok: true, command: "skill", topic });
      expect(j.skill).toBe(readFileSync(join(root, ...entry.path), "utf8"));
    }
    expect((await cli(["skill", "guide"])).text).toBe((await cli(["skill"])).text);
  });

  it("rejects an unknown topic with the list", async () => {
    const r = await cli(["skill", "recipes"]);
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/unknown skill topic "recipes"[\s\S]*guide, authoring, cookbook, format, spec/);
  });
});
