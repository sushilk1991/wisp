/**
 * Every `wisp …` command in a fenced block of skills/wisp/SKILL.md, RIGGING.md and AGENTS.md is true:
 *
 * - a concrete command runs against a scratch copy of examples/ (and the test font) and must
 *   exit 0 — or the code its trailing comment declares, e.g. `# exit 1`;
 * - a usage line (`<file>`, `[--flag]`, `a|b`, `…`) and a long-running command (`dev`, `mcp`,
 *   `--watch`) is checked against the CLI's own command and flag tables instead.
 *
 * Commands in one file run in order in one directory, so `wisp new pop` then
 * `wisp check pop.wisp.json` works as the quick start says.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BOOL_FLAGS, COMMANDS, VALUE_FLAGS } from "../../src/cli/main.ts";

const ROOT = resolve(import.meta.dirname, "..", "..");
const BIN = join(ROOT, "bin", "wisp.mjs");
const DOCS = ["skills/wisp/SKILL.md", "skills/wisp/RIGGING.md", "AGENTS.md"];
const PREFIX = /^(?:\$\s+)?(?:\.\/bin\/wisp\.mjs|npx wisp|pnpm -s wisp|pnpm wisp|wisp)\s+/;
const LONG_RUNNING = new Set(["dev", "mcp"]);

interface DocCommand { file: string; line: number; text: string; argv: string[]; exit: number; usage: boolean }

/** Split a shell line into words (quotes respected) and cut an unquoted `# comment`. */
function shellWords(line: string): { words: string[]; comment: string } {
  const words: string[] = [];
  let cur = "", quote: string | null = null, has = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) { if (c === quote) quote = null; else cur += c; continue; }
    if (c === '"' || c === "'") { quote = c; has = true; continue; }
    if (/\s/.test(c)) { if (has) words.push(cur); cur = ""; has = false; continue; }
    if (c === "#" && !has) return { words, comment: line.slice(i + 1).trim() };
    cur += c; has = true;
  }
  if (has) words.push(cur);
  return { words, comment: "" };
}

function extract(file: string): DocCommand[] {
  const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
  const out: DocCommand[] = [];
  let fence: string | null = null;
  lines.forEach((raw, i) => {
    const t = raw.trim();
    const open = t.match(/^```(\w*)/);
    if (open) { fence = fence === null ? open[1]! : null; return; }
    if (fence === null || fence === "json") return;
    if (!PREFIX.test(t)) return;
    const body = t.replace(PREFIX, "");
    const { words, comment } = shellWords(body);
    const usage = /[<>[\]…|]|\(--/.test(body.split(/\s#/)[0]!) || LONG_RUNNING.has(words[0]!) || words.includes("--watch");
    const exit = Number(comment.match(/\bexit (\d)\b/)?.[1] ?? 0);
    out.push({ file, line: i + 1, text: t, argv: words, exit, usage });
  });
  return out;
}

let sandbox = "";
beforeAll(() => {
  sandbox = mkdtempSync(join(tmpdir(), "wisp-docs-"));
  // Commands write outputs and `font embed` edits documents in place: work on a copy.
  cpSync(join(ROOT, "examples"), join(sandbox, "examples"), {
    recursive: true,
    filter: (src) => !src.split(sep).includes("out") && !src.split(sep).includes("node_modules"),
  });
  cpSync(join(ROOT, "test", "fixtures", "fonts"), join(sandbox, "test", "fixtures", "fonts"), { recursive: true });
});
afterAll(() => { if (sandbox) rmSync(sandbox, { recursive: true, force: true }); });

describe("documented commands", () => {
  it("COMMANDS lists exactly what run() dispatches", () => {
    // `dev` and `mcp` start servers, so compare with the dispatch's case labels instead of running.
    const source = readFileSync(join(ROOT, "src", "cli", "main.ts"), "utf8");
    const body = source.slice(source.indexOf("switch (cmd) {"), source.indexOf("default:", source.indexOf("switch (cmd) {")));
    const cases = [...body.matchAll(/case "([a-z-]+)"/g)].map((m) => m[1]).filter((c) => c !== "--help");
    expect([...cases].sort()).toEqual([...COMMANDS].sort());
  });

  it("every section reference in the skill (§N.M, not SPEC §N) names a heading that exists", () => {
    const text = readFileSync(join(ROOT, "skills/wisp/SKILL.md"), "utf8");
    const headings = new Set([...text.matchAll(/^#{2,3} (\d+(?:\.\d+)?)[. ]/gm)].map((m) => m[1]));
    const dangling = [...text.matchAll(/§(\d+(?:\.\d+)?)/g)]
      .filter((m) => !/(spec|SPEC\.md`?)\s*$/i.test(text.slice(Math.max(0, m.index! - 14), m.index)))
      .map((m) => m[1]!)
      .filter((n) => !headings.has(n));
    expect(dangling).toEqual([]);
  });

  for (const file of DOCS) {
    const commands = extract(file);
    it(`${file}: has commands to check`, () => { expect(commands.length).toBeGreaterThan(5); });

    it(`${file}: usage lines name real commands and flags`, () => {
      for (const c of commands.filter((x) => x.usage)) {
        const where = `${c.file}:${c.line} ${c.text}`;
        expect(COMMANDS as readonly string[], where).toContain(c.argv[0]);
        for (const w of c.argv) {
          const m = w.match(/^\(?-{1,2}([a-z][a-z-]*)/);
          if (!m) continue;
          expect(VALUE_FLAGS.has(m[1]!) || BOOL_FLAGS.has(m[1]!), `${where}: unknown flag --${m[1]}`).toBe(true);
        }
      }
    });

    it(`${file}: concrete commands run`, () => {
      const concrete = commands.filter((x) => !x.usage);
      const failures: string[] = [];
      for (const c of concrete) {
        const r = spawnSync(process.execPath, [BIN, ...c.argv], {
          cwd: sandbox, encoding: "utf8", timeout: 60_000,
          env: { ...process.env, WISP_ENCODE_WRAPPER: "off", NO_COLOR: "1" },
        });
        if (r.status !== c.exit) {
          failures.push(`${c.file}:${c.line} \`${c.text}\` exited ${r.status} (expected ${c.exit}):\n${(r.stdout + r.stderr).trim().split("\n").slice(-6).join("\n")}`);
        }
      }
      expect(failures, failures.join("\n\n")).toEqual([]);
    }, 300_000);
  }
});
