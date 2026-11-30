import { clamp, closestMatches } from "./util.ts";
import { valueNoise1D } from "./prng.ts";
import { hasOwn, MAX_EXPR_DEPTH, MAX_EXPR_LENGTH } from "./limits.ts";

// ─────────────────────────── AST ───────────────────────────

export type ExprNode =
  | { kind: "num"; value: number; pos: number }
  | { kind: "bool"; value: boolean; pos: number }
  | { kind: "str"; value: string; pos: number }
  | { kind: "ident"; name: string; pos: number }
  | { kind: "unary"; op: "!" | "-" | "+"; arg: ExprNode; pos: number }
  | {
      kind: "binary";
      op: "+" | "-" | "*" | "/" | "%" | "<" | "<=" | ">" | ">=" | "==" | "!=" | "&&" | "||";
      left: ExprNode;
      right: ExprNode;
      pos: number;
    }
  | { kind: "ternary"; cond: ExprNode; then: ExprNode; else: ExprNode; pos: number }
  | { kind: "call"; name: string; args: ExprNode[]; pos: number };

export interface ExprError {
  code: "E150" | "E151" | "E152" | "E182";
  column: number; // 1-based column
  message: string;
  hint: string;
}

export type ExprParseResult =
  | { ok: true; ast: ExprNode }
  | { ok: false; error: ExprError };

// ─────────────────────────── Built-ins ───────────────────────────

export const GLOBAL_NAMES = [
  "time",
  "dt",
  "pointer.x",
  "pointer.y",
  "pointer.present",
  "pointer.inside",
  "pointer.down",
  "pointer.vx",
  "pointer.vy",
  "pointer.speed",
  "pointer.idle",
] as const;

export const TRANSITION_NAMES = ["state.time", "state.loops", "state.done"] as const;

const GLOBAL_NAME_SET = new Set<string>(GLOBAL_NAMES);
const TRANSITION_NAME_SET = new Set<string>(TRANSITION_NAMES);

interface FnSpec {
  minArgs: number;
  maxArgs: number;
  /** Indices of arguments that must be string literals. */
  strArgs?: number[];
  actionOnly?: boolean;
}

export const BUILTIN_FUNCTIONS: Record<string, FnSpec> = {
  min: { minArgs: 2, maxArgs: Infinity },
  max: { minArgs: 2, maxArgs: Infinity },
  clamp: { minArgs: 3, maxArgs: 3 },
  abs: { minArgs: 1, maxArgs: 1 },
  sign: { minArgs: 1, maxArgs: 1 },
  floor: { minArgs: 1, maxArgs: 1 },
  ceil: { minArgs: 1, maxArgs: 1 },
  round: { minArgs: 1, maxArgs: 1 },
  sqrt: { minArgs: 1, maxArgs: 1 },
  pow: { minArgs: 2, maxArgs: 2 },
  sin: { minArgs: 1, maxArgs: 1 },
  cos: { minArgs: 1, maxArgs: 1 },
  tan: { minArgs: 1, maxArgs: 1 },
  atan2: { minArgs: 2, maxArgs: 2 },
  deg: { minArgs: 1, maxArgs: 1 },
  rad: { minArgs: 1, maxArgs: 1 },
  lerp: { minArgs: 3, maxArgs: 3 },
  map: { minArgs: 5, maxArgs: 5 },
  smoothstep: { minArgs: 3, maxArgs: 3 },
  step: { minArgs: 2, maxArgs: 2 },
  dist: { minArgs: 4, maxArgs: 4 },
  noise: { minArgs: 1, maxArgs: 1 },
  is: { minArgs: 2, maxArgs: 2, strArgs: [0, 1] },
  mix: { minArgs: 2, maxArgs: 2, strArgs: [0, 1] },
  wx: { minArgs: 1, maxArgs: 1, strArgs: [0] },
  wy: { minArgs: 1, maxArgs: 1, strArgs: [0] },
  lookX: { minArgs: 3, maxArgs: 3, strArgs: [0] },
  lookY: { minArgs: 3, maxArgs: 3, strArgs: [0] },
  aimX: { minArgs: 5, maxArgs: 5, strArgs: [0] },
  aimY: { minArgs: 5, maxArgs: 5, strArgs: [0] },
  prop: { minArgs: 1, maxArgs: 1, strArgs: [0] },
  rand: { minArgs: 0, maxArgs: 0, actionOnly: true },
};

const BUILTIN_FUNCTION_NAMES = Object.keys(BUILTIN_FUNCTIONS);

// ─────────────────────────── Tokenizer ───────────────────────────

type TokKind =
  | "num"
  | "str"
  | "ident"
  | "op"
  | "("
  | ")"
  | ","
  | "?"
  | ":"
  | "eof";

interface Token {
  kind: TokKind;
  text: string;
  numVal?: number;
  pos: number; // 0-based offset
}

function isIdentStart(ch: number): boolean {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
}

function isIdentCont(ch: number): boolean {
  return isIdentStart(ch) || (ch >= 48 && ch <= 57);
}

function tokenize(src: string): { ok: true; tokens: Token[] } | { ok: false; error: ExprError } {
  const tokens: Token[] = [];
  const len = src.length;
  let i = 0;

  while (i < len) {
    const ch = src.charCodeAt(i);

    // Whitespace
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      i++;
      continue;
    }

    // Number
    if ((ch >= 48 && ch <= 57) || (ch === 46 && i + 1 < len && src.charCodeAt(i + 1) >= 48 && src.charCodeAt(i + 1) <= 57)) {
      const start = i;
      while (i < len && src.charCodeAt(i) >= 48 && src.charCodeAt(i) <= 57) i++;
      if (i < len && src.charCodeAt(i) === 46) {
        i++;
        while (i < len && src.charCodeAt(i) >= 48 && src.charCodeAt(i) <= 57) i++;
      }
      if (i < len && (src.charCodeAt(i) === 101 || src.charCodeAt(i) === 69)) {
        i++;
        if (i < len && (src.charCodeAt(i) === 43 || src.charCodeAt(i) === 45)) i++;
        const expStart = i;
        while (i < len && src.charCodeAt(i) >= 48 && src.charCodeAt(i) <= 57) i++;
        if (i === expStart) {
          return {
            ok: false,
            error: {
              code: "E150",
              column: start + 1,
              message: `Malformed numeric exponent at column ${start + 1}.`,
              hint: "Provide digits after 'e' in scientific notation, e.g. 1e-3.",
            },
          };
        }
      }
      const text = src.slice(start, i);
      tokens.push({ kind: "num", text, numVal: Number(text), pos: start });
      continue;
    }

    // String literal ('...' or "...")
    if (ch === 34 || ch === 39) {
      const quote = ch;
      const start = i;
      i++;
      let out = "";
      let closed = false;
      while (i < len) {
        const c = src.charCodeAt(i);
        if (c === 92 && i + 1 < len) {
          i++;
          const esc = src[i];
          if (esc === "n") out += "\n";
          else if (esc === "t") out += "\t";
          else out += esc;
          i++;
          continue;
        }
        if (c === quote) {
          i++;
          closed = true;
          break;
        }
        out += src[i];
        i++;
      }
      if (!closed) {
        return {
          ok: false,
          error: {
            code: "E150",
            column: start + 1,
            message: `Unterminated string literal at column ${start + 1}.`,
            hint: `Close the string with ${String.fromCharCode(quote)}.`,
          },
        };
      }
      tokens.push({ kind: "str", text: out, pos: start });
      continue;
    }

    // Identifier (with optional dotted member like pointer.x or state.time)
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentCont(src.charCodeAt(i))) i++;
      if (i < len && src.charCodeAt(i) === 46) {
        i++;
        const memberStart = i;
        if (i < len && isIdentStart(src.charCodeAt(i))) {
          i++;
          while (i < len && isIdentCont(src.charCodeAt(i))) i++;
        } else {
          return {
            ok: false,
            error: {
              code: "E150",
              column: memberStart + 1,
              message: `Expected property name after "." at column ${memberStart + 1}.`,
              hint: 'Use a dotted built-in like "pointer.x" or "state.time".',
            },
          };
        }
      }
      tokens.push({ kind: "ident", text: src.slice(start, i), pos: start });
      continue;
    }

    // Two-character operators
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "==" || two === "!=" || two === "&&" || two === "||") {
      tokens.push({ kind: "op", text: two, pos: i });
      i += 2;
      continue;
    }

    // Single-character punctuation/operators
    const c1 = src[i];
    if (c1 === "(" || c1 === ")" || c1 === "," || c1 === "?" || c1 === ":") {
      tokens.push({ kind: c1, text: c1, pos: i });
      i++;
      continue;
    }
    if (c1 === "+" || c1 === "-" || c1 === "*" || c1 === "/" || c1 === "%" || c1 === "<" || c1 === ">" || c1 === "!") {
      tokens.push({ kind: "op", text: c1, pos: i });
      i++;
      continue;
    }

    return {
      ok: false,
      error: {
        code: "E150",
        column: i + 1,
        message: `Unexpected character "${c1}" at column ${i + 1}.`,
        hint: "Use valid expression operators (+ - * / % < <= > >= == != && || ! ? :), numbers, booleans, or names.",
      },
    };
  }

  tokens.push({ kind: "eof", text: "", pos: len });
  return { ok: true, tokens };
}

// ─────────────────────────── Recursive-Descent Parser ───────────────────────────

class Parser {
  private idx = 0;
  private depth = 0;
  constructor(private readonly tokens: Token[]) {}

  private enter(pos: number): void {
    this.depth++;
    if (this.depth > MAX_EXPR_DEPTH) {
      this.fail(
        pos,
        `Expression nesting depth exceeds maximum (${MAX_EXPR_DEPTH}) at column ${pos + 1}.`,
        "Simplify the expression or split nested subexpressions.",
      );
    }
  }

  private leave(): void {
    this.depth--;
  }

  private peek(): Token {
    return this.tokens[this.idx];
  }

  private next(): Token {
    return this.tokens[this.idx++];
  }

  private fail(pos: number, message: string, hint: string): never {
    const err: ExprError = { code: "E150", column: pos + 1, message, hint };
    throw err;
  }

  parse(): ExprNode {
    const node = this.parseTernary();
    const tok = this.peek();
    if (tok.kind !== "eof") {
      this.fail(
        tok.pos,
        `Unexpected token "${tok.text}" at column ${tok.pos + 1}.`,
        "Check for missing operators or extra parentheses.",
      );
    }
    return node;
  }

  private parseTernary(): ExprNode {
    this.enter(this.peek().pos);
    try {
      const cond = this.parseOr();
      if (this.peek().kind === "?") {
        const q = this.next();
        const thenBranch = this.parseTernary();
        const colon = this.peek();
        if (colon.kind !== ":") {
          this.fail(
            colon.pos,
            `Expected ":" in ternary expression at column ${colon.pos + 1}.`,
            'Ternary expressions use the form "condition ? whenTrue : whenFalse".',
          );
        }
        this.next();
        const elseBranch = this.parseTernary();
        return { kind: "ternary", cond, then: thenBranch, else: elseBranch, pos: q.pos };
      }
      return cond;
    } finally {
      this.leave();
    }
  }

  private parseOr(): ExprNode {
    let left = this.parseAnd();
    while (this.peek().kind === "op" && this.peek().text === "||") {
      const op = this.next();
      const right = this.parseAnd();
      left = { kind: "binary", op: "||", left, right, pos: op.pos };
    }
    return left;
  }

  private parseAnd(): ExprNode {
    let left = this.parseEquality();
    while (this.peek().kind === "op" && this.peek().text === "&&") {
      const op = this.next();
      const right = this.parseEquality();
      left = { kind: "binary", op: "&&", left, right, pos: op.pos };
    }
    return left;
  }

  private parseEquality(): ExprNode {
    let left = this.parseComparison();
    while (this.peek().kind === "op" && (this.peek().text === "==" || this.peek().text === "!=")) {
      const op = this.next();
      const right = this.parseComparison();
      left = { kind: "binary", op: op.text as "==" | "!=", left, right, pos: op.pos };
    }
    return left;
  }

  private parseComparison(): ExprNode {
    let left = this.parseAdditive();
    while (
      this.peek().kind === "op" &&
      (this.peek().text === "<" ||
        this.peek().text === "<=" ||
        this.peek().text === ">" ||
        this.peek().text === ">=")
    ) {
      const op = this.next();
      const right = this.parseAdditive();
      left = { kind: "binary", op: op.text as "<" | "<=" | ">" | ">=", left, right, pos: op.pos };
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while (this.peek().kind === "op" && (this.peek().text === "+" || this.peek().text === "-")) {
      const op = this.next();
      const right = this.parseMultiplicative();
      left = { kind: "binary", op: op.text as "+" | "-", left, right, pos: op.pos };
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parseUnary();
    while (
      this.peek().kind === "op" &&
      (this.peek().text === "*" || this.peek().text === "/" || this.peek().text === "%")
    ) {
      const op = this.next();
      const right = this.parseUnary();
      left = { kind: "binary", op: op.text as "*" | "/" | "%", left, right, pos: op.pos };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const tok = this.peek();
    if (tok.kind === "op" && (tok.text === "!" || tok.text === "-" || tok.text === "+")) {
      this.enter(tok.pos);
      try {
        this.next();
        const arg = this.parseUnary();
        return { kind: "unary", op: tok.text as "!" | "-" | "+", arg, pos: tok.pos };
      } finally {
        this.leave();
      }
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();
    if (tok.kind === "num") {
      this.next();
      return { kind: "num", value: tok.numVal!, pos: tok.pos };
    }
    if (tok.kind === "str") {
      this.next();
      return { kind: "str", value: tok.text, pos: tok.pos };
    }
    if (tok.kind === "ident") {
      this.next();
      if (tok.text === "true") return { kind: "bool", value: true, pos: tok.pos };
      if (tok.text === "false") return { kind: "bool", value: false, pos: tok.pos };
      if (this.peek().kind === "(") {
        this.next(); // '('
        const args: ExprNode[] = [];
        if (this.peek().kind !== ")") {
          while (true) {
            args.push(this.parseTernary());
            if (this.peek().kind === ",") {
              this.next();
              continue;
            }
            break;
          }
        }
        const close = this.peek();
        if (close.kind !== ")") {
          this.fail(
            close.pos,
            `Expected ")" after arguments to "${tok.text}" at column ${close.pos + 1}.`,
            'Close the function call with ")" or separate arguments with ",".',
          );
        }
        this.next();
        return { kind: "call", name: tok.text, args, pos: tok.pos };
      }
      return { kind: "ident", name: tok.text, pos: tok.pos };
    }
    if (tok.kind === "(") {
      this.next();
      const inner = this.parseTernary();
      const close = this.peek();
      if (close.kind !== ")") {
        this.fail(
          close.pos,
          `Expected ")" at column ${close.pos + 1}.`,
          'Add a matching closing parenthesis ")".',
        );
      }
      this.next();
      return inner;
    }

    this.fail(
      tok.pos,
      tok.kind === "eof"
        ? `Unexpected end of expression at column ${tok.pos + 1}.`
        : `Unexpected token "${tok.text}" at column ${tok.pos + 1}.`,
      "Expected a number, boolean, variable name, function call, or parenthesized expression.",
    );
  }
}

export function parseExpr(source: string): ExprParseResult {
  if (typeof source !== "string" || source.trim().length === 0) {
    return {
      ok: false,
      error: {
        code: "E150",
        column: 1,
        message: "Expression cannot be empty.",
        hint: "Provide a valid expression such as a number, input name, or function call.",
      },
    };
  }
  if (source.length > MAX_EXPR_LENGTH) {
    return {
      ok: false,
      error: {
        code: "E150",
        column: 1,
        message: `Expression length (${source.length}) exceeds maximum (${MAX_EXPR_LENGTH} characters).`,
        hint: "Shorten the expression or split intermediate values across inputs/bindings.",
      },
    };
  }
  const tokRes = tokenize(source);
  if (!tokRes.ok) return tokRes;
  try {
    const parser = new Parser(tokRes.tokens);
    return { ok: true, ast: parser.parse() };
  } catch (e) {
    return { ok: false, error: e as ExprError };
  }
}

// ─────────────────────────── Static Validation ───────────────────────────

export interface ExprValidateContext {
  inputs: Iterable<string>;
  stringInputs?: Iterable<string>;
  allowStateVars?: boolean;
  allowRand?: boolean;
}

export function validateExprAst(ast: ExprNode, ctx: ExprValidateContext): ExprError[] {
  const errors: ExprError[] = [];
  const inputSet = new Set(ctx.inputs);
  const stringInputSet = new Set(ctx.stringInputs ?? []);
  const allValidNames = [
    ...inputSet,
    ...GLOBAL_NAMES,
    ...(ctx.allowStateVars ? TRANSITION_NAMES : []),
  ];

  const visit = (node: ExprNode, allowString: boolean): void => {
    switch (node.kind) {
      case "num":
      case "bool":
        return;
      case "str":
        if (!allowString) {
          errors.push({
            code: "E150",
            column: node.pos + 1,
            message: `String literal "${node.value}" is only allowed as a function argument (column ${node.pos + 1}).`,
            hint: 'Strings are only accepted by functions like is("layer", "state"), mix(...), wx("node"), wy("node"), lookX/lookY("node", ...).',
          });
        }
        return;
      case "ident": {
        if (stringInputSet.has(node.name)) {
          errors.push({
            code: "E182",
            column: node.pos + 1,
            message: `String input "${node.name}" cannot be used in a numeric expression (column ${node.pos + 1}).`,
            hint: `String inputs are only usable directly as "\${${node.name}}" in a text node's template.`,
          });
          return;
        }
        if (inputSet.has(node.name) || GLOBAL_NAME_SET.has(node.name)) return;
        if (TRANSITION_NAME_SET.has(node.name)) {
          if (ctx.allowStateVars) return;
          errors.push({
            code: "E152",
            column: node.pos + 1,
            message: `"${node.name}" is only available in transition "when" expressions (column ${node.pos + 1}).`,
            hint: `Use "time" or a machine input instead; state.time, state.loops, and state.done are transition-only.`,
          });
          return;
        }
        const close = closestMatches(node.name, allValidNames, 3);
        const hint =
          close.length > 0
            ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
            : `Define "${node.name}" in machine.inputs or use a built-in (time, dt, pointer.*).`;
        errors.push({
          code: "E152",
          column: node.pos + 1,
          message: `Unknown name "${node.name}" at column ${node.pos + 1}.`,
          hint,
        });
        return;
      }
      case "unary":
        visit(node.arg, false);
        return;
      case "binary":
        visit(node.left, false);
        visit(node.right, false);
        return;
      case "ternary":
        visit(node.cond, false);
        visit(node.then, false);
        visit(node.else, false);
        return;
      case "call": {
        const spec = hasOwn(BUILTIN_FUNCTIONS, node.name) ? BUILTIN_FUNCTIONS[node.name] : undefined;
        if (!spec) {
          const close = closestMatches(node.name, BUILTIN_FUNCTION_NAMES, 3);
          const hint =
            close.length > 0
              ? `Did you mean ${close.map((c) => `${c}()`).join(", ")}?`
              : `Available functions: ${BUILTIN_FUNCTION_NAMES.join(", ")}.`;
          errors.push({
            code: "E152",
            column: node.pos + 1,
            message: `Unknown function "${node.name}()" at column ${node.pos + 1}.`,
            hint,
          });
          for (const a of node.args) visit(a, true);
          return;
        }
        if (spec.actionOnly && !ctx.allowRand) {
          errors.push({
            code: "E151",
            column: node.pos + 1,
            message: `"${node.name}()" is only allowed in action expressions (column ${node.pos + 1}).`,
            hint: 'Use rand() inside onEnter, onExit, or listener "do" actions (e.g. { "set": { "x": "rand()" } }), or use noise(time) for continuous randomness.',
          });
        }
        if (node.args.length < spec.minArgs || node.args.length > spec.maxArgs) {
          const expected =
            spec.minArgs === spec.maxArgs
              ? `${spec.minArgs}`
              : spec.maxArgs === Infinity
                ? `at least ${spec.minArgs}`
                : `${spec.minArgs}..${spec.maxArgs}`;
          errors.push({
            code: "E150",
            column: node.pos + 1,
            message: `Function "${node.name}()" expects ${expected} argument(s), got ${node.args.length} (column ${node.pos + 1}).`,
            hint: `Pass ${expected} argument(s) to ${node.name}().`,
          });
        }
        const strSet = spec.strArgs ? new Set(spec.strArgs) : null;
        for (let i = 0; i < node.args.length; i++) {
          const arg = node.args[i];
          const expectsStr = strSet !== null && strSet.has(i);
          if (expectsStr && arg.kind !== "str") {
            errors.push({
              code: "E150",
              column: arg.pos + 1,
              message: `Argument #${i + 1} of "${node.name}()" must be a quoted string literal (column ${arg.pos + 1}).`,
              hint: `Quote the identifier, e.g. ${node.name}("name"...).`,
            });
          } else {
            visit(arg, expectsStr);
          }
        }
        return;
      }
    }
  };

  visit(ast, false);
  return errors;
}

/** Walk an AST and invoke visitor on every node (handy for validation & lint). */
export function walkExpr(ast: ExprNode, fn: (node: ExprNode) => void): void {
  fn(ast);
  switch (ast.kind) {
    case "unary":
      walkExpr(ast.arg, fn);
      break;
    case "binary":
      walkExpr(ast.left, fn);
      walkExpr(ast.right, fn);
      break;
    case "ternary":
      walkExpr(ast.cond, fn);
      walkExpr(ast.then, fn);
      walkExpr(ast.else, fn);
      break;
    case "call":
      for (const a of ast.args) walkExpr(a, fn);
      break;
  }
}

const CLOCK_NAMES = [
  "time",
  "dt",
  "state.time",
  "noise()",
  "pointer.idle",
  "pointer.vx",
  "pointer.vy",
  "pointer.speed",
] as const;

/** Analyze an expression AST into an 8-bit SPEC §19 condition 7 bitmask. */
export function analyzeExprClockMask(ast: ExprNode): number {
  let mask = 0;
  walkExpr(ast, (node) => {
    if (node.kind === "ident") {
      switch (node.name) {
        case "time":
          mask |= 1 << 0;
          break;
        case "dt":
          mask |= 1 << 1;
          break;
        case "state.time":
          mask |= 1 << 2;
          break;
        case "pointer.idle":
          mask |= 1 << 4;
          break;
        case "pointer.vx":
          mask |= 1 << 5;
          break;
        case "pointer.vy":
          mask |= 1 << 6;
          break;
        case "pointer.speed":
          mask |= 1 << 7;
          break;
      }
    } else if (node.kind === "call" && node.name === "noise") {
      mask |= 1 << 3;
    }
  });
  return mask;
}

/** Return the first SPEC §19 condition 7 blocker for a clock mask at the given pointer velocity, or null. */
export function clockMaskBlocker(
  mask: number,
  vx: number,
  vy: number,
  speed: number,
): string | null {
  if (mask === 0) return null;
  for (let i = 0; i < 5; i++) {
    if ((mask & (1 << i)) !== 0) return CLOCK_NAMES[i];
  }
  if ((mask & (1 << 5)) !== 0 && Math.abs(vx) > 1e-3) return CLOCK_NAMES[5];
  if ((mask & (1 << 6)) !== 0 && Math.abs(vy) > 1e-3) return CLOCK_NAMES[6];
  if ((mask & (1 << 7)) !== 0 && speed > 1e-3) return CLOCK_NAMES[7];
  return null;
}

// ─────────────────────────── Evaluator ───────────────────────────

export interface ExprEvalEnv {
  time: number;
  dt: number;
  pointerX: number;
  pointerY: number;
  pointerPresent: boolean;
  pointerInside: boolean;
  pointerDown: boolean;
  pointerVx: number;
  pointerVy: number;
  pointerSpeed: number;
  pointerIdle: number;
  stateTime?: number;
  stateLoops?: number;
  stateDone?: boolean;
  getInput(name: string): number;
  getStringInput?(name: string): string | undefined;
  isState(layer: string, state: string): number;
  mixState(layer: string, state: string): number;
  wx(nodeId: string): number;
  wy(nodeId: string): number;
  prop?(path: string): number;
  rand(): number;
  noiseSeed?: number;
}

const RAD2DEG = 180 / Math.PI;
const DEG2RAD = Math.PI / 180;

function smoothstepVal(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Evaluate an expression AST to a finite number (booleans become 1 or 0). */
export function evalExpr(node: ExprNode, env: ExprEvalEnv): number {
  switch (node.kind) {
    case "num":
      return node.value;
    case "bool":
      return node.value ? 1 : 0;
    case "str":
      return 0;
    case "ident": {
      switch (node.name) {
        case "time":
          return env.time;
        case "dt":
          return env.dt;
        case "pointer.x":
          return env.pointerX;
        case "pointer.y":
          return env.pointerY;
        case "pointer.present":
          return env.pointerPresent ? 1 : 0;
        case "pointer.inside":
          return env.pointerInside ? 1 : 0;
        case "pointer.down":
          return env.pointerDown ? 1 : 0;
        case "pointer.vx":
          return env.pointerVx;
        case "pointer.vy":
          return env.pointerVy;
        case "pointer.speed":
          return env.pointerSpeed;
        case "pointer.idle":
          return env.pointerIdle;
        case "state.time":
          return env.stateTime ?? 0;
        case "state.loops":
          return env.stateLoops ?? 0;
        case "state.done":
          return env.stateDone ? 1 : 0;
        default:
          return env.getInput(node.name);
      }
    }
    case "unary": {
      const v = evalExpr(node.arg, env);
      if (node.op === "!") return v === 0 ? 1 : 0;
      if (node.op === "-") return -v;
      return +v;
    }
    case "binary": {
      if (node.op === "&&") {
        return evalExpr(node.left, env) !== 0 && evalExpr(node.right, env) !== 0 ? 1 : 0;
      }
      if (node.op === "||") {
        return evalExpr(node.left, env) !== 0 || evalExpr(node.right, env) !== 0 ? 1 : 0;
      }
      const l = evalExpr(node.left, env);
      const r = evalExpr(node.right, env);
      switch (node.op) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return r === 0 ? 0 : l / r;
        case "%":
          return r === 0 ? 0 : l % r;
        case "<":
          return l < r ? 1 : 0;
        case "<=":
          return l <= r ? 1 : 0;
        case ">":
          return l > r ? 1 : 0;
        case ">=":
          return l >= r ? 1 : 0;
        case "==":
          return l === r ? 1 : 0;
        case "!=":
          return l !== r ? 1 : 0;
      }
      return 0;
    }
    case "ternary":
      return evalExpr(node.cond, env) !== 0
        ? evalExpr(node.then, env)
        : evalExpr(node.else, env);
    case "call": {
      const a = node.args;
      switch (node.name) {
        case "min": {
          let m = evalExpr(a[0], env);
          for (let i = 1; i < a.length; i++) {
            const v = evalExpr(a[i], env);
            if (v < m) m = v;
          }
          return m;
        }
        case "max": {
          let m = evalExpr(a[0], env);
          for (let i = 1; i < a.length; i++) {
            const v = evalExpr(a[i], env);
            if (v > m) m = v;
          }
          return m;
        }
        case "clamp":
          return clamp(evalExpr(a[0], env), evalExpr(a[1], env), evalExpr(a[2], env));
        case "abs":
          return Math.abs(evalExpr(a[0], env));
        case "sign":
          return Math.sign(evalExpr(a[0], env));
        case "floor":
          return Math.floor(evalExpr(a[0], env));
        case "ceil":
          return Math.ceil(evalExpr(a[0], env));
        case "round":
          return Math.round(evalExpr(a[0], env));
        case "sqrt": {
          const v = evalExpr(a[0], env);
          return v <= 0 ? 0 : Math.sqrt(v);
        }
        case "pow":
          return Math.pow(evalExpr(a[0], env), evalExpr(a[1], env));
        case "sin":
          return Math.sin(evalExpr(a[0], env));
        case "cos":
          return Math.cos(evalExpr(a[0], env));
        case "tan":
          return Math.tan(evalExpr(a[0], env));
        case "atan2":
          return Math.atan2(evalExpr(a[0], env), evalExpr(a[1], env));
        case "deg":
          return evalExpr(a[0], env) * RAD2DEG;
        case "rad":
          return evalExpr(a[0], env) * DEG2RAD;
        case "lerp": {
          const x = evalExpr(a[0], env);
          const y = evalExpr(a[1], env);
          const t = evalExpr(a[2], env);
          return x + (y - x) * t;
        }
        case "map": {
          const x = evalExpr(a[0], env);
          const inLo = evalExpr(a[1], env);
          const inHi = evalExpr(a[2], env);
          const outLo = evalExpr(a[3], env);
          const outHi = evalExpr(a[4], env);
          const t = inLo === inHi ? 0 : clamp((x - inLo) / (inHi - inLo), 0, 1);
          return outLo + (outHi - outLo) * t;
        }
        case "smoothstep":
          return smoothstepVal(evalExpr(a[0], env), evalExpr(a[1], env), evalExpr(a[2], env));
        case "step":
          return evalExpr(a[1], env) < evalExpr(a[0], env) ? 0 : 1;
        case "dist": {
          const x1 = evalExpr(a[0], env);
          const y1 = evalExpr(a[1], env);
          const x2 = evalExpr(a[2], env);
          const y2 = evalExpr(a[3], env);
          return Math.hypot(x2 - x1, y2 - y1);
        }
        case "noise":
          return valueNoise1D(evalExpr(a[0], env), env.noiseSeed ?? 0);
        case "is":
          return env.isState((a[0] as { value: string }).value, (a[1] as { value: string }).value);
        case "mix":
          return env.mixState((a[0] as { value: string }).value, (a[1] as { value: string }).value);
        case "wx":
          return env.wx((a[0] as { value: string }).value);
        case "wy":
          return env.wy((a[0] as { value: string }).value);
        case "prop":
          return env.prop ? env.prop((a[0] as { value: string }).value) : 0;
        case "lookX":
        case "lookY":
        case "aimX":
        case "aimY": {
          const isAim = node.name === "aimX" || node.name === "aimY";
          const isX = node.name === "lookX" || node.name === "aimX";
          const nodeId = (a[0] as { value: string }).value;
          const targetX = isAim ? evalExpr(a[1], env) : env.pointerX;
          const targetY = isAim ? evalExpr(a[2], env) : env.pointerY;
          const maxOffset = evalExpr(isAim ? a[3] : a[1], env);
          const falloff = evalExpr(isAim ? a[4] : a[2], env);
          const dx = targetX - env.wx(nodeId);
          const dy = targetY - env.wy(nodeId);
          const d = Math.hypot(dx, dy);
          if (d === 0) return 0;
          const len = maxOffset * smoothstepVal(0, falloff, d);
          return ((isX ? dx : dy) / d) * len;
        }
        case "rand":
          return env.rand();
      }
      return 0;
    }
  }
}
