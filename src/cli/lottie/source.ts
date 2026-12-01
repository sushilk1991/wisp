import { MAX_NODES, MAX_NUMBER_MAGNITUDE, MAX_PATH_SEGS_PER_SHAPE, MAX_TOTAL_PATH_SEGS, MAX_TREE_DEPTH } from "../../core/limits.ts";
import type { Diagnostic } from "../../core/types.ts";
import { CliError, diag } from "../common.ts";

export type Obj = Record<string, unknown>;
export type Finding = Diagnostic & { layer?: string; category: "dropped" | "approximated" };
export type Site = { path: string; layer?: string };
export const at = (site: Site, key: string | number): Site => ({ ...site, path: `${site.path}/${key}` });

export function invalid(site: Site, message: string): never {
  throw new CliError(diag("LOTTIE_INPUT", site.path, site.layer ? `${site.layer}: ${message}` : message, "check the Lottie JSON at this location"));
}

export function object(value: unknown, site: Site): Obj {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(site, "expected an object");
  return value as Obj;
}

export function array(value: unknown, site: Site, max = MAX_NODES): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid(site, `expected an array of at most ${max} entries`);
  return value;
}

export function finite(value: unknown, site: Site): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > MAX_NUMBER_MAGNITUDE) invalid(site, "expected a finite number within Wisp limits");
  return value;
}

export function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : fallback;
}

export const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

export class ImportContext {
  sourceFr = 1;
  readonly findings: Finding[] = [];
  private readonly seen = new Set<string>();
  private readonly inspected = new WeakSet<Obj>();
  private readonly ids = new Set<string>();
  private readonly suffixes = new Map<string, number>();
  private segments = 0;
  private paintLinks = 0;
  private samples = 0;
  private layers = 0;

  loss(site: Site, feature: string, message: string, category: Finding["category"] = "dropped"): void {
    const code = `LOTTIE_${feature}`;
    const key = `${site.path}\0${code}`;
    if (this.seen.has(key)) return;
    if (this.findings.length >= MAX_NODES) invalid(site, "too many import findings");
    this.seen.add(key);
    this.findings.push({ ...diag(code, site.path, message, "see the Lottie import report for fidelity limits", "warning"), layer: site.layer, category });
  }

  /** Find expressions even where conversion skips the containing layer or modifier. */
  inspectExpressions(data: Obj, site: Site): void {
    if (this.inspected.has(data)) return;
    this.inspected.add(data);
    const visit = (value: unknown, location: Site, depth: number): void => {
      if (!value || typeof value !== "object") return;
      checkDepth(depth, location);
      if (!Array.isArray(value)) {
        const prop = value as Obj;
        if (Object.hasOwn(prop, "k") && typeof prop.x === "string") this.loss(location, "EXPRESSION", "expression omitted and never evaluated");
      }
      for (const [name, child] of Object.entries(value)) {
        if (child && typeof child === "object") visit(child, at(location, name.replace(/~/g, "~0").replace(/\//g, "~1")), depth + 1);
      }
    };
    visit(data, site, 0);
  }

  id(name: string, site: Site): string {
    const base = name.replace(/[^A-Za-z0-9_]/g, "_").replace(/^([^A-Za-z_])/, "_$1").replace(/^_+$/, "node").slice(0, 160) || "node";
    let id = base;
    let n = this.suffixes.get(base) ?? 2;
    while (this.ids.has(id)) id = `${base}_${n++}`;
    this.suffixes.set(base, n);
    this.ids.add(id);
    if (this.ids.size > MAX_NODES) invalid(site, "expanded nodes exceed the Wisp limit");
    return id;
  }

  reserveLayers(count: number, site: Site): void {
    this.layers += count;
    if (this.layers > MAX_NODES) invalid(site, "expanded composition layers exceed the import budget");
  }

  reserveSamples(count: number, site: Site): void {
    this.samples += count;
    if (this.samples > 200_000) invalid(site, "source exceeds the sampling work budget");
  }

  reservePaintLinks(count: number, site: Site): void {
    this.paintLinks += count;
    if (this.paintLinks > 100_000) invalid(site, "expanded paint scopes exceed the import budget");
  }

  reservePath(count: number, site: Site, perShape = count): void {
    this.segments += count;
    if (perShape > MAX_PATH_SEGS_PER_SHAPE || this.segments > MAX_TOTAL_PATH_SEGS) invalid(site, "expanded path segments exceed the Wisp limit");
  }
}

export function property(raw: unknown, site: Site, ctx: ImportContext): { prop: Obj; animated: boolean } {
  const prop = object(raw, site);
  if (typeof prop.x === "string") ctx.loss(site, "EXPRESSION", "expression omitted and never evaluated");
  if (prop.sid !== undefined) ctx.loss(site, "SLOT", "package slot substitution omitted");
  if (prop.a !== 0 && prop.a !== 1 && prop.a !== undefined) invalid(site, "property animation flag must be 0 or 1");
  const animated = prop.a === 1 || (Array.isArray(prop.k) && prop.k[0] !== null && typeof prop.k[0] === "object" && !Array.isArray(prop.k[0]) && "t" in prop.k[0]);
  return { prop, animated };
}

export function scalar(value: unknown, site: Site): number {
  return finite(Array.isArray(value) && value.length === 1 ? value[0] : value, site);
}

export function pair(value: unknown, site: Site): [number, number] {
  const data = array(value, site, 4);
  return [finite(data[0], at(site, 0)), finite(data[1], at(site, 1))];
}

export function checkDepth(depth: number, site: Site): void {
  if (depth >= MAX_TREE_DEPTH) invalid(site, "expanded hierarchy exceeds the Wisp depth limit");
}
