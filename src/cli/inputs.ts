/**
 * Checking drive values against the document's declared inputs, for `--set`
 * (render / inspect / sheet) and for a sim step's `set` (SPEC §20).
 *
 * The engine treats a set on an unknown or wrongly typed input as a no-op, which
 * is right for a runtime but terrible for a tool: `--set preesing=true` would
 * render exactly the frame you already had. The CLI says so instead.
 */
import type { Diagnostic, WispDoc } from "../core/types.ts";

export interface InputDiagnostic extends Diagnostic {}

const KINDS: Record<string, string> = { number: "a number", bool: "true or false", string: "text", trigger: "a trigger, not a value" };

/** `document` input names for hints, sorted for a stable message. */
function declared(doc: WispDoc): string[] {
  return Object.keys(doc.machine?.inputs ?? {}).sort();
}

/**
 * Return a diagnostic when driving `name` with `value` cannot work, otherwise null.
 * `spelling` is how the value was written, for the message ("true", "1", ...).
 */
export function checkInputDrive(doc: WispDoc, name: string, value: number | boolean | string): InputDiagnostic | null {
  const inputs = doc.machine?.inputs ?? {};
  const def = Object.prototype.hasOwnProperty.call(inputs, name) ? inputs[name] : undefined;
  const list = declared(doc);
  if (!def) {
    return {
      severity: "error",
      code: "E143",
      path: `/machine/inputs/${name}`,
      message: `unknown input "${name}"`,
      hint: list.length ? `inputs are: ${list.join(", ")}` : "this document declares no inputs under machine.inputs",
    };
  }
  if (def.type === "trigger") {
    return {
      severity: "error",
      code: "E144",
      path: `/machine/inputs/${name}`,
      message: `"${name}" is a trigger and cannot be set to a value`,
      hint: `fire it with a sim step { "at": …, "fire": "${name}" } (or an action); a trigger is an edge, not a state`,
    };
  }
  const wants = def.type === "string" ? "text" : def.type === "number" ? "a number" : "true or false";
  const ok = def.type === "string" ? typeof value === "string" : def.type === "number" ? typeof value === "number" : typeof value === "boolean";
  if (!ok) {
    const got = typeof value === "string" ? `the text ${JSON.stringify(value)}` : `${typeof value} ${String(value)}`;
    return {
      severity: "error",
      code: "E144",
      path: `/machine/inputs/${name}`,
      message: `input "${name}" is ${wants}; got ${got}`,
      hint: def.type === "number" && typeof value === "string"
        ? `pass a number, e.g. --set ${name}=${value.trim() === "" ? "0" : Number.isFinite(Number(value)) ? value : "0"}`
        : def.type === "string"
          ? `a string input takes the text as written: --set ${name}=${String(value)}`
          : `pass true or false: --set ${name}=true`,
    };
  }
  return null;
}

/** Human spelling of the value kinds, used by help and errors. */
export const inputKindText = KINDS;

/** Return a diagnostic when `fire` names an input that is not a declared trigger. */
export function checkTriggerFire(doc: WispDoc, name: string): InputDiagnostic | null {
  const inputs = doc.machine?.inputs ?? {};
  const def = Object.prototype.hasOwnProperty.call(inputs, name) ? inputs[name] : undefined;
  if (!def) {
    const list = declared(doc);
    return {
      severity: "error",
      code: "E143",
      path: `/machine/inputs/${name}`,
      message: `unknown trigger "${name}"`,
      hint: list.length ? `inputs are: ${list.join(", ")}` : "this document declares no inputs under machine.inputs",
    };
  }
  if (def.type !== "trigger") {
    return {
      severity: "error",
      code: "E144",
      path: `/machine/inputs/${name}`,
      message: `"${name}" is ${def.type === "string" ? "a string" : def.type === "number" ? "a number" : "a bool"}, not a trigger`,
      hint: `set it with --set ${name}=… instead of firing it`,
    };
  }
  return null;
}
