import { readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "../../src/core/validate.ts";
import { parseColor } from "../../src/core/color.ts";
import { parseEase } from "../../src/core/ease.ts";
import { parsePath } from "../../src/core/path.ts";
import { decodeBase64, MAX_FONT_BYTES, parseTrueTypeBytes } from "../../src/core/font.ts";
import { MAX_EXPR_DEPTH, MAX_EXPR_LENGTH } from "../../src/core/limits.ts";
import { formatFontError, formatPathError } from "../../src/core/authoring-messages.ts";

const GOLDEN_PATH = fileURLToPath(new URL("./diagnostic-messages.golden.json", import.meta.url));

interface GoldenEntry {
  code: string;
  message: string;
  hint?: string;
}

// ─────────────────────────── Synthetic TrueType Builders ───────────────────────────

function writeU16(buf: Uint8Array, off: number, v: number): void {
  buf[off] = (v >>> 8) & 0xff;
  buf[off + 1] = v & 0xff;
}

function writeU32(buf: Uint8Array, off: number, v: number): void {
  buf[off] = (v >>> 24) & 0xff;
  buf[off + 1] = (v >>> 16) & 0xff;
  buf[off + 2] = (v >>> 8) & 0xff;
  buf[off + 3] = v & 0xff;
}

function buildSfnt(tables: Record<string, Uint8Array>, sfnt = 0x00010000): Uint8Array {
  const entries = Object.entries(tables);
  const headerSize = 12 + entries.length * 16;
  let total = headerSize;
  for (const [, data] of entries) total += data.length;
  const out = new Uint8Array(total);
  writeU32(out, 0, sfnt);
  writeU16(out, 4, entries.length);
  let cursor = headerSize;
  entries.forEach(([tag, data], i) => {
    const rec = 12 + i * 16;
    for (let j = 0; j < 4; j++) out[rec + j] = tag.charCodeAt(j);
    writeU32(out, rec + 8, cursor);
    writeU32(out, rec + 12, data.length);
    out.set(data, cursor);
    cursor += data.length;
  });
  return out;
}

function validFontTables(): Record<string, Uint8Array> {
  const head = new Uint8Array(54);
  writeU16(head, 18, 1000); // unitsPerEm
  writeU16(head, 50, 0); // indexToLocFormat = 0 (short)

  const maxp = new Uint8Array(6);
  writeU16(maxp, 4, 2); // numGlyphs = 2

  const hhea = new Uint8Array(36);
  writeU16(hhea, 34, 2); // numberOfHMetrics = 2

  const hmtx = new Uint8Array(8);
  writeU16(hmtx, 0, 500);
  writeU16(hmtx, 4, 600);

  const loca = new Uint8Array(6); // (2 + 1) * 2
  writeU16(loca, 0, 0);
  writeU16(loca, 2, 0);
  writeU16(loca, 4, 0);

  const glyf = new Uint8Array(4);

  // Minimal valid cmap format 4 subtable
  const cmap = new Uint8Array(4 + 8 + 24);
  writeU16(cmap, 2, 1); // numTables = 1
  writeU16(cmap, 4, 3); // platformId = 3
  writeU16(cmap, 6, 1); // encodingId = 1
  writeU32(cmap, 8, 12); // subtable offset
  const sub = 12;
  writeU16(cmap, sub, 4); // format 4
  writeU16(cmap, sub + 2, 24); // length
  writeU16(cmap, sub + 6, 2); // segCountX2 = 2 (1 segment)
  writeU16(cmap, sub + 14, 0xffff); // endCode
  writeU16(cmap, sub + 18, 0xffff); // startCode
  writeU16(cmap, sub + 20, 1); // idDelta
  writeU16(cmap, sub + 22, 0); // idRangeOffset

  return { head, maxp, hhea, hmtx, loca, glyf, cmap };
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function fontWithOverride(mutate: (tables: Record<string, Uint8Array>) => void): string {
  const t = validFontTables();
  mutate(t);
  return toB64(buildSfnt(t));
}

// ─────────────────────────── Document Helpers ───────────────────────────

function baseDoc(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    wisp: "0.1",
    name: "golden",
    artboard: { width: 100, height: 100 },
    nodes: [{ id: "p", type: "path", d: "M 0 0 L 10 10 Z" }],
    ...patch,
  };
}

function firstDiag(doc: Record<string, unknown>, code: string): GoldenEntry {
  const res = parse(doc);
  const hit = res.diagnostics.find((d) => d.code === code);
  if (!hit) {
    throw new Error(`Expected ${code}, got: ${JSON.stringify(res.diagnostics)}`);
  }
  return { code: hit.code, message: hit.message, ...(hit.hint !== undefined ? { hint: hit.hint } : {}) };
}

function exprCase(expr: string, code = "E150", extra: Record<string, unknown> = {}): GoldenEntry {
  return firstDiag(
    baseDoc({
      machine: {
        inputs: {
          energy: { type: "number", default: 0 },
          label: { type: "string", default: "hi" },
        },
        layers: [{ name: "main", initial: "idle", states: { idle: {} } }],
      },
      bindings: [{ target: "p.x", expr }],
      ...extra,
    }),
    code,
  );
}

function pathCase(d: string): GoldenEntry {
  return firstDiag(baseDoc({ nodes: [{ id: "p", type: "path", d }] }), "E115");
}

function colorCase(fill: string, code: "E113" | "E114", palette?: Record<string, string>): GoldenEntry {
  return firstDiag(
    baseDoc({
      ...(palette ? { palette } : {}),
      nodes: [{ id: "p", type: "path", d: "M 0 0 L 10 10 Z", fill }],
    }),
    code,
  );
}

function easeCase(ease: unknown): GoldenEntry {
  return firstDiag(
    baseDoc({
      clips: {
        c: {
          duration: 1,
          tracks: { "p.x": [{ t: 0, v: 0 }, { t: 1, v: 10, ease }] },
        },
      },
    }),
    "E132",
  );
}

function fontCase(data: string): GoldenEntry {
  return firstDiag(
    baseDoc({
      fonts: { f: { data } },
    }),
    "E181",
  );
}

function templateCase(text: string): GoldenEntry {
  return firstDiag(
    baseDoc({
      fonts: { f: { data: toB64(buildSfnt(validFontTables())) } },
      nodes: [{ id: "t", type: "text", font: "f", size: 16, text }],
    }),
    "E150",
  );
}

function collectAllCases(): Record<string, GoldenEntry> {
  const cases: Record<string, GoldenEntry> = {};

  // ── 1. Path parser (E115) — every formatPathError branch (reasons 0..11) ──
  {
    const pr = parsePath(123 as unknown as string);
    if (pr.ok) throw new Error("expected non-string path to fail");
    cases["path.non_string"] = { code: "E115", ...formatPathError(pr) };
  }
  cases["path.bad_start"] = pathCase("L 10 10");
  cases["path.expected_num_1"] = pathCase("M");
  cases["path.expected_num_2"] = pathCase("M 0");
  cases["path.expected_num_6"] = pathCase("M 0 0 C 1 2 3 4 5");
  cases["path.unexpected_char"] = pathCase("M 0 0 X 10 10");
  cases["path.unexpected_num_after_z"] = pathCase("M 0 0 L 10 0 Z 5");
  cases["path.arc_rx"] = pathCase("M 0 0 A");
  cases["path.arc_ry"] = pathCase("M 0 0 A 10");
  cases["path.arc_rotation"] = pathCase("M 0 0 A 10 10");
  cases["path.arc_large_flag"] = pathCase("M 0 0 A 10 10 0 2 0 10 10");
  cases["path.arc_sweep_flag"] = pathCase("M 0 0 A 10 10 0 0 2 10 10");
  cases["path.arc_x"] = pathCase("M 0 0 A 10 10 0 0 1");
  cases["path.arc_y"] = pathCase("M 0 0 A 10 10 0 0 1 10");

  // ── 2. Expression parser & validator (E150 / E151 / E152 / E182) ──
  cases["expr.empty"] = exprCase("");
  cases["expr.too_long"] = exprCase("1+".repeat(Math.ceil(MAX_EXPR_LENGTH / 2) + 5) + "1");
  cases["expr.bad_exponent"] = exprCase("1e+");
  cases["expr.unterminated_double_quote"] = exprCase('"hello');
  cases["expr.unterminated_single_quote"] = exprCase("'world");
  cases["expr.expected_prop_after_dot"] = exprCase("pointer.");
  cases["expr.unexpected_char"] = exprCase("1 @ 2");
  cases["expr.max_depth"] = exprCase("(".repeat(MAX_EXPR_DEPTH + 4) + "1" + ")".repeat(MAX_EXPR_DEPTH + 4));
  cases["expr.unexpected_trailing_token"] = exprCase("1 2");
  cases["expr.expected_ternary_colon"] = exprCase("1 ? 2");
  cases["expr.expected_call_rparen"] = exprCase("min(1, 2");
  cases["expr.expected_group_rparen"] = exprCase("(1 + 2");
  cases["expr.unexpected_eof"] = exprCase("1 +");
  cases["expr.unexpected_primary_token"] = exprCase("1 + * 2");
  cases["expr.string_outside_call"] = exprCase('"oops"');
  cases["expr.string_input_in_numeric"] = exprCase("label + 1", "E182");
  cases["expr.transition_only_var"] = exprCase("state.time", "E152");
  cases["expr.unknown_name_close"] = exprCase("poiner.x", "E152");
  cases["expr.unknown_name_none"] = exprCase("zzzzz", "E152");
  cases["expr.unknown_fn_close"] = exprCase("clmp(1, 0, 2)", "E152");
  cases["expr.unknown_fn_none"] = exprCase("zzzzz(1)", "E152");
  cases["expr.action_only_rand"] = exprCase("rand()", "E151");
  cases["expr.fn_arity_exact"] = exprCase("abs(1, 2)", "E150");
  cases["expr.fn_arity_min"] = exprCase("min(1)", "E150");
  cases["expr.fn_string_arg_required"] = exprCase("wx(123)", "E150");

  // ── 3. Color parser (E113 / E114) — every parseColor branch ──
  {
    const cr = parseColor(123 as unknown as string);
    if (cr.ok) throw new Error("expected non-string color to fail");
    cases["color.non_string"] = { code: cr.code, message: cr.message, hint: cr.hint };
  }
  cases["color.empty"] = colorCase("", "E114");
  cases["color.unknown_palette_close"] = colorCase("$in", "E113", { ink: "#111", bg: "#fff" });
  cases["color.unknown_palette_list"] = colorCase("$zzzz", "E113", { ink: "#111" });
  cases["color.unknown_palette_empty"] = colorCase("$ink", "E113");
  cases["color.palette_cycle"] = colorCase("$a", "E114", { a: "$b", b: "$a" });
  cases["color.palette_to_bad_hex"] = colorCase("$bad", "E114", { bad: "#12345" });
  cases["color.palette_to_unknown_ref"] = colorCase("$alias", "E113", { alias: "$missing" });
  cases["color.invalid_hex"] = colorCase("#12345", "E114");
  cases["color.invalid_general"] = colorCase("not-a-color", "E114");

  // ── 4. Easing parser (E132) — every parseEase branch ──
  cases["ease.unknown_close"] = easeCase("inOutSin");
  cases["ease.unknown_none"] = easeCase("zzzzz");
  cases["ease.bad_bezier_len"] = easeCase([0.1, 0.2, 0.3]);
  cases["ease.bad_bezier_range"] = easeCase([-0.1, 0, 1.2, 1]);
  {
    const er = parseEase(123);
    if (er.ok) throw new Error("expected non-string/array ease to fail");
    cases["ease.invalid_type"] = { code: "E132", message: er.message, hint: er.hint };
  }

  // ── 5. Font & template parser (E181 / E150) — every formatFontError & formatTemplateError branch ──
  cases["font.b64_bad_padding"] = fontCase("A===");
  cases["font.b64_bad_char"] = fontCase("AB@D");
  cases["font.b64_bad_length"] = fontCase("ABC");
  {
    const dr = decodeBase64("QUJDREVG", 4);
    if (dr.ok) throw new Error("expected over-limit base64 to fail");
    cases["font.b64_exceeds_limit"] = { code: "E181", message: formatFontError(dr) };
  }
  cases["font.cmap_truncated"] = fontCase(fontWithOverride((t) => { t.cmap = new Uint8Array(2); }));
  cases["font.cmap_records_truncated"] = fontCase(fontWithOverride((t) => {
    const c = new Uint8Array(8);
    writeU16(c, 2, 5);
    t.cmap = c;
  }));
  cases["font.cmap_no_supported_subtable"] = fontCase(fontWithOverride((t) => {
    const c = new Uint8Array(4 + 8 + 4);
    writeU16(c, 2, 1);
    writeU32(c, 8, 12);
    writeU16(c, 12, 0); // format 0
    t.cmap = c;
  }));
  cases["font.cmap12_truncated"] = fontCase(fontWithOverride((t) => {
    const c = new Uint8Array(4 + 8 + 8);
    writeU16(c, 2, 1);
    writeU32(c, 8, 12);
    writeU16(c, 12, 12); // format 12 but only 8 bytes
    t.cmap = c;
  }));
  cases["font.cmap12_bad_bounds"] = fontCase(fontWithOverride((t) => {
    const c = new Uint8Array(4 + 8 + 16);
    writeU16(c, 2, 1);
    writeU32(c, 8, 12);
    writeU16(c, 12, 12);
    writeU32(c, 16, 16); // subLen = 16
    writeU32(c, 24, 5); // numGroups = 5 -> 16 + 60 > 16
    t.cmap = c;
  }));
  cases["font.cmap4_truncated"] = fontCase(fontWithOverride((t) => {
    const c = new Uint8Array(4 + 8 + 8);
    writeU16(c, 2, 1);
    writeU32(c, 8, 12);
    writeU16(c, 12, 4);
    t.cmap = c;
  }));
  cases["font.cmap4_bad_segcount"] = fontCase(fontWithOverride((t) => {
    const c = new Uint8Array(4 + 8 + 16);
    writeU16(c, 2, 1);
    writeU32(c, 8, 12);
    writeU16(c, 12, 4);
    writeU16(c, 14, 16);
    writeU16(c, 18, 3); // odd segCountX2
    t.cmap = c;
  }));
  cases["font.cmap4_truncated_arrays"] = fontCase(fontWithOverride((t) => {
    const c = new Uint8Array(4 + 8 + 16);
    writeU16(c, 2, 1);
    writeU32(c, 8, 12);
    writeU16(c, 12, 4);
    writeU16(c, 14, 16);
    writeU16(c, 18, 4); // needs 14 + 2 + 4*4 = 32 bytes > 16
    t.cmap = c;
  }));
  {
    const fr = parseTrueTypeBytes(new Uint8Array(MAX_FONT_BYTES + 1));
    if (fr.ok) throw new Error("expected >2MiB font to fail");
    cases["font.bytes_exceeds_limit"] = { code: "E181", message: formatFontError(fr) };
  }
  cases["font.too_short"] = fontCase(toB64(new Uint8Array(4)));
  cases["font.cff_otto"] = fontCase(toB64(buildSfnt({}, 0x4f54544f)));
  cases["font.collection_ttcf"] = fontCase(toB64(buildSfnt({}, 0x74746366)));
  cases["font.unsupported_header"] = fontCase(toB64(buildSfnt({}, 0x12345678)));
  cases["font.truncated_table_dir"] = fontCase(toB64((() => {
    const b = new Uint8Array(16);
    writeU32(b, 0, 0x00010000);
    writeU16(b, 4, 20);
    return b;
  })()));
  cases["font.table_oob"] = fontCase(toB64((() => {
    const b = new Uint8Array(28);
    writeU32(b, 0, 0x00010000);
    writeU16(b, 4, 1);
    b.set([104, 101, 97, 100], 12); // "head"
    writeU32(b, 20, 28);
    writeU32(b, 24, 999);
    return b;
  })()));
  cases["font.variable_fvar"] = fontCase(fontWithOverride((t) => { t.fvar = new Uint8Array(4); }));
  cases["font.cff_table"] = fontCase(fontWithOverride((t) => { t["CFF "] = new Uint8Array(4); }));
  cases["font.missing_tables"] = fontCase(toB64(buildSfnt({ head: validFontTables().head })));
  cases["font.head_truncated"] = fontCase(fontWithOverride((t) => { t.head = new Uint8Array(10); }));
  cases["font.head_zero_upm"] = fontCase(fontWithOverride((t) => { writeU16(t.head, 18, 0); }));
  cases["font.head_bad_loca_fmt"] = fontCase(fontWithOverride((t) => { writeU16(t.head, 50, 2); }));
  cases["font.maxp_truncated"] = fontCase(fontWithOverride((t) => { t.maxp = new Uint8Array(4); }));
  cases["font.zero_glyphs"] = fontCase(fontWithOverride((t) => { writeU16(t.maxp, 4, 0); }));
  cases["font.hhea_truncated"] = fontCase(fontWithOverride((t) => { t.hhea = new Uint8Array(10); }));
  cases["font.bad_num_hmetrics"] = fontCase(fontWithOverride((t) => { writeU16(t.hhea, 34, 0); }));
  cases["font.hmtx_truncated"] = fontCase(fontWithOverride((t) => { t.hmtx = new Uint8Array(2); }));
  cases["font.loca_truncated"] = fontCase(fontWithOverride((t) => { t.loca = new Uint8Array(2); }));
  cases["font.loca_bad_offset"] = fontCase(fontWithOverride((t) => { writeU16(t.loca, 4, 100); }));

  // Templates
  cases["template.unclosed"] = templateCase("Score: ${energy");
  cases["template.bad_format_spec"] = templateCase("Score: ${energy:9}");
  cases["template.empty_expr"] = templateCase("Score: ${ }");
  cases["template.expr_error"] = templateCase("Score: ${1 + * 2}");

  return cases;
}

describe("authoring diagnostic messages & hints golden", () => {
  it("matches every path, expression, color, easing, font, and template diagnostic byte for byte", () => {
    const actual = collectAllCases();
    if (process.env.UPDATE_GOLDEN === "1") {
      writeFileSync(GOLDEN_PATH, `${JSON.stringify(actual, null, 2)}\n`);
    }
    const goldenSize = statSync(GOLDEN_PATH).size;
    expect(goldenSize).toBeLessThanOrEqual(150 * 1024);
    const expected = JSON.parse(readFileSync(GOLDEN_PATH, "utf8")) as Record<string, GoldenEntry>;
    expect(Object.keys(actual)).toEqual(Object.keys(expected));
    expect(actual).toEqual(expected);
  });
});
