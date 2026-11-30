/** Shared CLI plumbing: the diagnostic shape every command reports, and file reading. */
import { readFileSync } from "node:fs";
import type { Diagnostic } from "../core/types.ts";

export type Write = (s: string) => void;

export class CliError extends Error {
  constructor(public diag: Diagnostic, public exit = 1) { super(diag.message); }
}
export const diag = (code: string, path: string, message: string, hint: string, severity: Diagnostic["severity"] = "error"): Diagnostic =>
  ({ severity, code, path, message, hint });
export const usage = (message: string, hint: string) => new CliError(diag("USAGE", "", message, hint), 2);

export function readText(file: string): string {
  try { return readFileSync(file, "utf8"); }
  catch { throw new CliError(diag("E100", file, `cannot read file "${file}"`, "check the path exists and is readable")); }
}
