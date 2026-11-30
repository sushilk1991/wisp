import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseTextTemplate, parseTrueTypeBytes } from "../core/font.ts";
import type { Node, WispDoc } from "../core/types.ts";

export function documentGlyphs(doc: WispDoc, fontName: string): string {
  const chars = new Set<string>();
  const walk = (nodes: Node[]): void => {
    for (const node of nodes) {
      if (node.type === "group") walk(node.children);
      if (node.type !== "text" || node.font !== fontName) continue;
      const template = parseTextTemplate(node.text);
      if (!template.ok) throw new Error(`${node.id}.text at ${template.offset}: ${template.message}`);
      for (const part of template.parts) {
        // Numeric templates can emit decimal and scientific notation.
        for (const char of part.kind === "literal" ? part.text : "0123456789+-.e") chars.add(char);
      }
    }
  };
  walk(doc.nodes);
  return [...chars].join("");
}

interface JsonMember {
  name: string;
  leading: string;
  keyEnd: number;
  valueStart: number;
  valueEnd: number;
}

// The caller has already parsed the JSON. Scan its source for member spans so
// we can edit only the font data and keep the author's formatting and escapes.
function objectMembers(source: string, start: number): JsonMember[] {
  const tokens = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}\[\],:]|[^\s{}\[\],:"]+/g;
  let previous = start + 1;
  tokens.lastIndex = previous;
  const members: JsonMember[] = [];
  for (;;) {
    const key = tokens.exec(source)!;
    if (key[0] === "}") return members;
    const keyEnd = tokens.lastIndex;
    tokens.exec(source); // colon
    const first = tokens.exec(source)!;
    let depth = first[0] === "{" || first[0] === "[" ? 1 : 0;
    while (depth > 0) {
      const token = tokens.exec(source)![0];
      if (token === "{" || token === "[") depth++;
      if (token === "}" || token === "]") depth--;
    }
    members.push({
      name: JSON.parse(key[0]) as string,
      leading: source.slice(previous, key.index),
      keyEnd,
      valueStart: first.index,
      valueEnd: tokens.lastIndex,
    });
    if (tokens.exec(source)![0] === "}") return members;
    previous = tokens.lastIndex;
  }
}

function lastMember(members: JsonMember[], name: string): JsonMember | undefined {
  // Match JSON.parse: the last member is authoritative if a key is repeated.
  for (let i = members.length - 1; i >= 0; i--) {
    if (members[i]!.name === name) return members[i];
  }
  return undefined;
}

function setMember(source: string, start: number, members: JsonMember[], name: string, value: string): string {
  const member = lastMember(members, name);
  if (member) return source.slice(0, member.valueStart) + value + source.slice(member.valueEnd);

  const last = members.at(-1);
  if (!last) return source.slice(0, start + 1) + JSON.stringify(name) + ":" + value + source.slice(start + 1);
  return source.slice(0, last.valueEnd) + "," + last.leading + JSON.stringify(name)
    + source.slice(last.keyEnd, last.valueStart) + value + source.slice(last.valueEnd);
}

export function updateEmbeddedFont(source: string, name: string, data: string): string {
  const rootStart = source.search(/\S/);
  const root = objectMembers(source, rootStart);
  const fonts = lastMember(root, "fonts");
  if (!fonts || source[fonts.valueStart] !== "{") {
    return setMember(source, rootStart, root, "fonts", JSON.stringify({ [name]: { data } }));
  }

  const entries = objectMembers(source, fonts.valueStart);
  const font = lastMember(entries, name);
  if (!font || source[font.valueStart] !== "{") {
    return setMember(source, fonts.valueStart, entries, name, JSON.stringify({ data }));
  }

  const properties = objectMembers(source, font.valueStart);
  return setMember(source, font.valueStart, properties, "data", JSON.stringify(data));
}

export class FontSubsetError extends Error {
  constructor(public readonly code: "E181" | "FONT_TOOL", message: string) { super(message); }
}

export function subsetFont(file: string, chars: string): Buffer {
  const points = [...new Set(Array.from(chars, (char) => char.codePointAt(0)!))]
    .filter((point) => point !== 0x0A)
    .sort((a, b) => a - b);
  if (!points.length) throw new FontSubsetError("E181", "The subset needs at least one glyph.");

  const temp = mkdtempSync(join(tmpdir(), "wisp-font-"));
  try {
    const subset = join(temp, "subset.ttf");
    const result = spawnSync("pyftsubset", [
      resolve(file),
      `--output-file=${subset}`,
      `--unicodes=${points.map((point) => point.toString(16)).join(",")}`,
      "--legacy-kern",
      "--layout-features=",
      "--no-hinting",
    ], { encoding: "utf8" });
    if (result.error) throw new FontSubsetError("FONT_TOOL", result.error.message);
    if (result.status !== 0) {
      const detail = result.stderr.trim().split("\n").at(-1);
      throw new FontSubsetError("E181", detail || "FontTools could not subset this font.");
    }

    const data = readFileSync(subset);
    const parsed = parseTrueTypeBytes(data);
    if (!parsed.ok) throw new FontSubsetError("E181", parsed.message);
    return data;
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
