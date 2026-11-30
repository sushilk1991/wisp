/**
 * Authoring-only diagnostic prose and hints for low-level parsers.
 * Imported ONLY by the authoring validator (`validate.ts`) so the slim
 * browser player bundle tree-shakes all long error sentences out.
 */
import type { ExprError } from "./expr.ts";
import type { FontParseError, TemplateParseError } from "./font.ts";
import type { PathParseError } from "./path.ts";
import { MAX_EXPR_DEPTH, MAX_EXPR_LENGTH } from "./limits.ts";

const ARC_FIELDS = ["rx", "ry", "rotation", "x", "y"] as const;
const ARC_SYNTAX_HINT = 'Arc syntax is "A rx ry xAxisRotation largeArcFlag sweepFlag x y".';
const REQ_FONT_TABLES = ["head", "maxp", "hhea", "hmtx", "loca", "glyf", "cmap"] as const;

export function formatPathError(err: PathParseError): { message: string; hint: string } {
  const { offset, reason, a, b, c } = err;
  switch (reason) {
    case 0:
      return {
        message: "Path data must be a string.",
        hint: 'Provide an SVG path string starting with "M x y", e.g. "M 0 0 L 10 10 Z".',
      };
    case 1:
      return {
        message: `Path data must start with "M" or "m", found "${a}" at offset ${offset}.`,
        hint: 'Begin SVG path data with a moveto command like "M x y".',
      };
    case 2:
      return {
        message: `Expected number #${b} for command "${a}" at offset ${offset}.`,
        hint: `Command "${a}" requires ${c} numeric parameter(s).`,
      };
    case 3:
      return {
        message: `Unexpected character "${a}" at offset ${offset}.`,
        hint: "Valid SVG path commands are M, L, H, V, C, S, Q, T, A, Z (uppercase absolute, lowercase relative).",
      };
    case 4:
      return {
        message: `Unexpected number after "${a}" at offset ${offset}.`,
        hint: 'Command "Z" takes no parameters; start a new command such as "M" or "L".',
      };
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
      return {
        message: `Expected ${ARC_FIELDS[reason - 5]} for arc "${a}" at offset ${offset}.`,
        hint: ARC_SYNTAX_HINT,
      };
    case 10:
    case 11:
      return {
        message: `Expected ${reason === 10 ? "largeArcFlag" : "sweepFlag"} (0 or 1) for arc "${a}" at offset ${offset}.`,
        hint: "Arc flags must be 0 or 1.",
      };
    default:
      return { message: err.message, hint: err.hint };
  }
}

export function formatExprError(err: ExprError): { message: string; hint: string } {
  const col = err.column;
  const a = err.a;
  switch (err.reason) {
    case 0:
      return {
        message: "Expression cannot be empty.",
        hint: "Provide a valid expression such as a number, input name, or function call.",
      };
    case 1:
      return {
        message: `Expression length (${a}) exceeds maximum (${MAX_EXPR_LENGTH} characters).`,
        hint: "Shorten the expression or split intermediate values across inputs/bindings.",
      };
    case 2:
      return {
        message: `Malformed numeric exponent at column ${col}.`,
        hint: "Provide digits after 'e' in scientific notation, e.g. 1e-3.",
      };
    case 3:
      return {
        message: `Unterminated string literal at column ${col}.`,
        hint: `Close the string with ${String.fromCharCode(a as number)}.`,
      };
    case 4:
      return {
        message: `Expected property name after "." at column ${col}.`,
        hint: 'Use a dotted built-in like "pointer.x" or "state.time".',
      };
    case 5:
      return {
        message: `Unexpected character "${a}" at column ${col}.`,
        hint: "Use valid expression operators (+ - * / % < <= > >= == != && || ! ? :), numbers, booleans, or names.",
      };
    case 6:
      return {
        message: `Expression nesting depth exceeds maximum (${MAX_EXPR_DEPTH}) at column ${col}.`,
        hint: "Simplify the expression or split nested subexpressions.",
      };
    case 7:
      return {
        message: `Unexpected token "${a}" at column ${col}.`,
        hint: "Check for missing operators or extra parentheses.",
      };
    case 8:
      return {
        message: `Expected ":" in ternary expression at column ${col}.`,
        hint: 'Ternary expressions use the form "condition ? whenTrue : whenFalse".',
      };
    case 9:
      return {
        message: `Expected ")" after arguments to "${a}" at column ${col}.`,
        hint: 'Close the function call with ")" or separate arguments with ",".',
      };
    case 10:
      return {
        message: `Expected ")" at column ${col}.`,
        hint: 'Add a matching closing parenthesis ")".',
      };
    case 11:
      return {
        message: `Unexpected end of expression at column ${col}.`,
        hint: "Expected a number, boolean, variable name, function call, or parenthesized expression.",
      };
    case 12:
      return {
        message: `Unexpected token "${a}" at column ${col}.`,
        hint: "Expected a number, boolean, variable name, function call, or parenthesized expression.",
      };
    default:
      return { message: err.message, hint: err.hint };
  }
}

export function formatFontError(err: FontParseError): string {
  const { reason, a, b } = err;
  switch (reason) {
    case 0:
      return "Invalid base64 padding.";
    case 1:
      return `Invalid base64 character at offset ${a}.`;
    case 2:
      return "Base64 string length must be a non-zero multiple of 4.";
    case 3:
      return `Decoded font size (${a} bytes) exceeds 2 MiB limit (${b}).`;
    case 4:
      return "Truncated cmap table.";
    case 5:
      return "Truncated cmap encoding records.";
    case 6:
      return "Font cmap has no supported format 4 or format 12 Unicode subtable.";
    case 7:
      return "Truncated cmap format 12 subtable.";
    case 8:
      return "Invalid cmap format 12 group bounds.";
    case 9:
      return "Truncated cmap format 4 subtable.";
    case 10:
      return "Invalid cmap format 4 segCountX2.";
    case 11:
      return "Truncated cmap format 4 segment arrays.";
    case 12:
      return `Font size (${a} bytes) exceeds 2 MiB limit.`;
    case 13:
      return "Font data is too short to be a valid TrueType file.";
    case 14:
      return "OpenType CFF ('OTTO') fonts are not supported; embed a TrueType ('glyf') font.";
    case 15:
      return "TrueType font collections ('ttcf') are not supported; embed a single .ttf font.";
    case 16:
      return `Unsupported font header 0x${(a as number).toString(16)}; expected TrueType ('glyf') font.`;
    case 17:
      return "Truncated TrueType table directory.";
    case 18:
      return `Table "${a}" extends beyond end of font.`;
    case 19:
      return "Variable fonts ('fvar') are not supported; embed a static instance.";
    case 20:
      return "CFF outlines are not supported; embed a TrueType ('glyf') font.";
    case 21: {
      const mask = a as number;
      const missing = REQ_FONT_TABLES.filter((_, i) => (mask & (1 << i)) !== 0);
      return `Missing required TrueType table(s): ${missing.join(", ")}.`;
    }
    case 22:
      return "Truncated head table.";
    case 23:
      return "Invalid unitsPerEm (0) in head table.";
    case 24:
      return `Invalid indexToLocFormat (${a}) in head table.`;
    case 25:
      return "Truncated maxp table.";
    case 26:
      return "Font contains 0 glyphs.";
    case 27:
      return "Truncated hhea table.";
    case 28:
      return `Invalid numberOfHMetrics (${a}) for ${b} glyphs.`;
    case 29:
      return "Truncated hmtx table.";
    case 30:
      return "Truncated loca table.";
    case 31:
      return "Invalid loca glyph offset.";
    default:
      return err.message;
  }
}

export function formatTemplateError(err: TemplateParseError): string {
  switch (err.reason) {
    case 0:
      return `Unclosed template "\${" at offset ${err.offset}.`;
    case 1:
      return `Invalid template format specifier in "\${${err.a}}" at offset ${err.b}; expected :0 through :6.`;
    case 2:
      return `Empty template expression at offset ${err.a}.`;
    case 3:
      return `Template expression error at offset ${err.offset}: ${formatExprError(err.exprError!).message}`;
    default:
      return err.message;
  }
}
