/**
 * Editable fields for Studio: the Inspector's "Edit" card and the Tweaks tab.
 *
 * Fields never change the document themselves. They call `host.apply(target,
 * value, transient)`; the host splices the source text, runs the engine's
 * `parse`, and either reloads the stage or returns the engine's refusal, which
 * the field shows in place. Transient applies (scrubbing a number, dragging in
 * a colour picker) preview only; the final non-transient apply is one undo step.
 */
import type { Node, WispDoc } from "../src/core/types.ts";
import { formatColor, resolveColor } from "../src/core/color.ts";
import {
  clipMinDuration,
  countInstances,
  paletteUsageText,
  rawNodePath,
  resolveNodeRef,
  roundNumber,
  scopeBasePath,
  scopeDef,
  staticDrivers,
  type EditTarget,
  type JsonPath,
  type ScopeDef,
} from "./edit.ts";

export interface EditHost {
  doc(): WispDoc;
  /** The working document as plain JSON (what the next edit is applied to). */
  raw(): unknown;
  /** Apply one value. Returns the engine's refusal, or null when accepted (or when transient). */
  apply(target: EditTarget, value: unknown, transient: boolean): string | null;
  /** Drop a transient preview and show the committed document again. */
  cancelPreview(): void;
  /** Who uses palette entry `name`: nodes, and other values such as clip tracks. */
  paletteUsage(name: string): { nodes: number; other: number };
}

// ───────────────────────── Field rows ─────────────────────────

interface RowParts {
  row: HTMLElement;
  control: HTMLElement;
  setError(msg: string | null): void;
}

/**
 * Lint findings the last accepted edit introduced, by field key. The edit is
 * valid (so it was applied) but the engine has something to say about it,
 * such as a character the embedded font cannot draw.
 */
let fieldWarnings = new Map<string, string[]>();
export function setFieldWarnings(w: Map<string, string[]>): void {
  fieldWarnings = w;
}

function makeRow(key: string, label: string, title?: string): RowParts & { labelEl: HTMLElement } {
  const row = document.createElement("div");
  row.className = "ed-row";
  row.dataset.editKey = key;
  const labelEl = document.createElement("span");
  labelEl.className = "ed-label mono";
  labelEl.textContent = label;
  labelEl.title = title ?? label;
  const control = document.createElement("div");
  control.className = "ed-control";
  const err = document.createElement("div");
  err.className = "ed-error hidden";
  err.setAttribute("role", "alert");
  row.append(labelEl, control, err);
  const warnings = fieldWarnings.get(key);
  if (warnings && warnings.length > 0) {
    const w = document.createElement("div");
    w.className = "ed-warning";
    w.textContent = warnings.join(" ");
    row.appendChild(w);
  }
  return {
    row,
    labelEl,
    control,
    setError(msg) {
      err.textContent = msg ?? "";
      err.classList.toggle("hidden", !msg);
      row.classList.toggle("has-error", !!msg);
      for (const el of control.querySelectorAll<HTMLElement>("input, textarea")) {
        if (msg) el.setAttribute("aria-invalid", "true");
        else el.removeAttribute("aria-invalid");
      }
    },
  };
}

function inputEl(cls: string, value: string, aria: string): HTMLInputElement {
  const el = document.createElement("input");
  el.type = "text";
  el.className = `ed-input mono ${cls}`;
  // defaultValue tracks the applied value: "typed but not applied" is value !== defaultValue.
  el.defaultValue = value;
  el.value = value;
  el.spellcheck = false;
  el.autocomplete = "off";
  el.setAttribute("aria-label", aria);
  return el;
}

export interface NumberSpec {
  key: string;
  label: string;
  title?: string;
  value: number;
  step: number;
  min?: number;
  max?: number;
  unit?: string;
  /** Shown under the field, e.g. the shortest duration the engine accepts. */
  note?: string;
}

const fmtNum = (v: number): string => String(roundNumber(v));

/** A number field: type, ↑/↓ to step (Shift ×10, Alt ×0.1), or drag the label to scrub. */
export function numberRow(spec: NumberSpec, apply: (v: number, transient: boolean) => string | null, cancelPreview: () => void): HTMLElement {
  const parts = makeRow(spec.key, spec.label, `${spec.title ?? spec.label} — drag to scrub, or type a value`);
  const { row, labelEl, control, setError } = parts;
  labelEl.classList.add("is-scrub");
  const input = inputEl("ed-num", fmtNum(spec.value), spec.label);
  input.inputMode = "decimal";
  control.appendChild(input);
  if (spec.unit) {
    const u = document.createElement("span");
    u.className = "ed-unit mono";
    u.textContent = spec.unit;
    control.appendChild(u);
  }
  if (spec.note) {
    const note = document.createElement("div");
    note.className = "ed-note";
    note.textContent = spec.note;
    row.appendChild(note);
  }
  let committed = spec.value;
  const clamp = (v: number): number => Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, v));

  const commit = (v: number): void => {
    if (roundNumber(v) === roundNumber(committed)) {
      input.value = fmtNum(committed);
      setError(null);
      return;
    }
    const err = apply(roundNumber(v), false);
    setError(err);
    if (!err) {
      committed = roundNumber(v);
      input.defaultValue = fmtNum(committed);
    }
  };
  input.addEventListener("change", () => {
    const text = input.value.trim();
    const v = Number(text);
    if (text === "" || !Number.isFinite(v)) {
      setError("Enter a number.");
      return;
    }
    commit(v);
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      input.dispatchEvent(new Event("change"));
    } else if (ev.key === "Escape") {
      input.value = fmtNum(committed);
      setError(null);
    } else if (ev.key === "ArrowUp" || ev.key === "ArrowDown") {
      ev.preventDefault();
      const mult = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
      const base = Number(input.value);
      const v = clamp((Number.isFinite(base) ? base : committed) + (ev.key === "ArrowUp" ? 1 : -1) * spec.step * mult);
      input.value = fmtNum(v);
      commit(v);
    }
  });

  // Scrub: listeners on window so the drag survives the pointer leaving the label.
  labelEl.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const startX = ev.clientX;
    const startV = committed;
    let last = startV;
    let moved = false;
    row.classList.add("is-scrubbing");
    document.body.classList.add("ed-scrubbing");
    const onMove = (e: PointerEvent): void => {
      const dx = e.clientX - startX;
      if (!moved && Math.abs(dx) < 2) return;
      moved = true;
      const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
      last = clamp(startV + dx * spec.step * mult);
      input.value = fmtNum(last);
      apply(roundNumber(last), true);
    };
    const finish = (commitIt: boolean): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey, true);
      row.classList.remove("is-scrubbing");
      document.body.classList.remove("ed-scrubbing");
      if (!moved) {
        input.focus();
        input.select();
        return;
      }
      if (!commitIt) {
        input.value = fmtNum(committed);
        cancelPreview();
        return;
      }
      const err = apply(roundNumber(last), false);
      if (err) {
        cancelPreview();
        input.value = fmtNum(last);
        setError(err);
      } else {
        committed = roundNumber(last);
        input.defaultValue = fmtNum(committed);
        setError(null);
      }
    };
    const onUp = (): void => finish(true);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey, true);
  });
  return row;
}

export interface ColorSpec {
  key: string;
  label: string;
  title?: string;
  /** The authored colour string ("#ff8fa3", "rgba(…)"), or null/undefined for "none". */
  value: string | null | undefined;
  palette?: Record<string, string>;
  /** Shown under the field, e.g. which palette entry this edits. */
  note?: string;
  /** A small button after the hex field, e.g. "Own colour" on a palette reference. */
  action?: { label: string; title: string; onClick: () => string | null };
}

function toWell(value: string | null | undefined, palette?: Record<string, string>): { hex: string; alpha: number } {
  if (!value) return { hex: "#000000", alpha: 1 };
  const c = resolveColor(value, palette);
  if (typeof c === "string") return { hex: "#000000", alpha: 1 };
  return { hex: formatColor([c[0], c[1], c[2], 1]), alpha: c[3] };
}

/** A colour well plus a hex field. The well keeps an existing alpha; the hex field takes any Wisp colour. */
export function colorRow(spec: ColorSpec, apply: (v: string, transient: boolean) => string | null, cancelPreview: () => void): HTMLElement {
  const { row, control, setError } = makeRow(spec.key, spec.label, spec.title);
  const well = toWell(spec.value, spec.palette);
  const wellWrap = document.createElement("span");
  wellWrap.className = "ed-well";
  wellWrap.style.setProperty("--well", spec.value ? cssColor(spec.value, spec.palette) : "transparent");
  if (!spec.value) wellWrap.classList.add("is-none");
  const picker = document.createElement("input");
  picker.type = "color";
  picker.className = "ed-picker";
  picker.value = well.hex;
  picker.setAttribute("aria-label", `${spec.label} colour picker`);
  wellWrap.appendChild(picker);
  const hex = inputEl("ed-hex", spec.value ?? "", `${spec.label} colour`);
  hex.placeholder = "none";
  control.append(wellWrap, hex);
  if (spec.action) {
    const act = spec.action;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-xs ed-action";
    btn.textContent = act.label;
    btn.title = act.title;
    btn.addEventListener("click", () => setError(act.onClick()));
    control.appendChild(btn);
  }
  if (spec.note) {
    const note = document.createElement("div");
    note.className = "ed-note";
    note.textContent = spec.note;
    row.appendChild(note);
  }
  let committed = spec.value ?? "";
  const withAlpha = (h: string): string => {
    if (well.alpha >= 1 - 1 / 510) return h;
    return h + Math.round(well.alpha * 255).toString(16).padStart(2, "0");
  };
  const commit = (v: string): void => {
    if (v === committed) {
      setError(null);
      return;
    }
    const err = apply(v, false);
    setError(err);
    if (!err) {
      committed = v;
      hex.defaultValue = v;
    }
  };
  picker.addEventListener("input", () => {
    const v = withAlpha(picker.value);
    hex.value = v;
    wellWrap.style.setProperty("--well", picker.value);
    apply(v, true);
  });
  picker.addEventListener("change", () => {
    const v = withAlpha(picker.value);
    hex.value = v;
    const err = v === committed ? null : apply(v, false);
    if (err) cancelPreview();
    else {
      committed = v;
      hex.defaultValue = v;
    }
    setError(err);
  });
  hex.addEventListener("change", () => {
    const v = hex.value.trim();
    if (!v) {
      setError("Enter a colour such as #ff8fa3.");
      return;
    }
    commit(v);
  });
  hex.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      hex.dispatchEvent(new Event("change"));
    } else if (ev.key === "Escape") {
      hex.value = committed;
      setError(null);
    }
  });
  return row;
}

/** The literal a node gets when it leaves the palette: the entry as written, or resolved when it points at another entry. */
function ownColour(entry: string, palette: Record<string, string>): string {
  if (!entry.startsWith("$")) return entry;
  const c = resolveColor(entry, palette);
  return typeof c === "string" ? entry : formatColor(c);
}

function cssColor(value: string, palette?: Record<string, string>): string {
  const c = resolveColor(value, palette);
  if (typeof c === "string") return "transparent";
  return `rgba(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)}, ${c[3]})`;
}

export interface TextSpec {
  key: string;
  label: string;
  title?: string;
  value: string;
  multiline?: boolean;
  note?: string;
}

/** Text: Enter applies (Shift+Enter is a new line in multi-line fields), Escape restores. */
export function textRow(spec: TextSpec, apply: (v: string, transient: boolean) => string | null): HTMLElement {
  const { row, control, setError } = makeRow(spec.key, spec.label, spec.title);
  let el: HTMLInputElement | HTMLTextAreaElement;
  if (spec.multiline) {
    const ta = document.createElement("textarea");
    ta.className = "ed-input ed-textarea mono";
    ta.rows = Math.min(4, Math.max(1, spec.value.split("\n").length));
    ta.defaultValue = spec.value;
    ta.value = spec.value;
    ta.spellcheck = false;
    ta.setAttribute("aria-label", spec.label);
    el = ta;
  } else {
    el = inputEl("ed-text", spec.value, spec.label);
  }
  control.appendChild(el);
  if (spec.note) {
    const note = document.createElement("div");
    note.className = "ed-note";
    note.textContent = spec.note;
    row.appendChild(note);
  }
  let committed = spec.value;
  el.addEventListener("change", () => {
    if (el.value === committed) {
      setError(null);
      return;
    }
    const err = apply(el.value, false);
    setError(err);
    if (!err) {
      committed = el.value;
      el.defaultValue = el.value;
    }
  });
  el.addEventListener("keydown", (ev) => {
    const e = ev as KeyboardEvent;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      el.dispatchEvent(new Event("change"));
    } else if (e.key === "Escape") {
      el.value = committed;
      setError(null);
    }
  });
  return row;
}

export function boolRow(key: string, label: string, value: boolean, apply: (v: boolean, transient: boolean) => string | null): HTMLElement {
  const { row, control, setError } = makeRow(key, label);
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "ed-check";
  cb.checked = value;
  cb.setAttribute("aria-label", label);
  const txt = document.createElement("span");
  txt.className = "ed-unit mono";
  txt.textContent = value ? "true" : "false";
  control.append(cb, txt);
  cb.addEventListener("change", () => {
    const err = apply(cb.checked, false);
    setError(err);
    if (err) cb.checked = !cb.checked;
    txt.textContent = cb.checked ? "true" : "false";
  });
  return row;
}

/** A property something else writes: shown with its drivers, never editable. */
export function drivenRow(key: string, label: string, valueText: string, drivers: string[], swatch?: string): HTMLElement {
  const { row, control } = makeRow(key, label);
  row.classList.add("is-driven");
  row.title = `Driven by ${drivers.join(", ")}. Edit the clip, state or binding instead; a rest value here would be overwritten.`;
  if (swatch) {
    const sw = document.createElement("span");
    sw.className = "color-swatch";
    sw.style.background = swatch;
    control.appendChild(sw);
  }
  const v = document.createElement("span");
  v.className = "ed-driven-val mono";
  v.textContent = valueText;
  const lock = document.createElement("span");
  lock.className = "ed-lock";
  lock.setAttribute("aria-label", "read-only");
  lock.innerHTML = `<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><rect x="2.5" y="5.5" width="7" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`;
  control.append(v, lock);
  const chips = document.createElement("div");
  chips.className = "ed-drivers";
  for (const d of drivers) {
    const chip = document.createElement("span");
    chip.className = `driver-chip ${d.startsWith("binding") ? "binding" : "layer"} mono`;
    chip.textContent = d;
    chips.appendChild(chip);
  }
  row.appendChild(chips);
  return row;
}

function sectionLabel(text: string, aside?: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "section-label ed-section-label";
  const a = document.createElement("span");
  a.textContent = text;
  el.appendChild(a);
  if (aside) {
    const b = document.createElement("span");
    b.className = "mono";
    b.textContent = aside;
    el.appendChild(b);
  }
  return el;
}

// ───────────────────────── Inspector: node properties ─────────────────────────

interface PropSpec {
  prop: string;
  kind: "number" | "color" | "text";
  /** JSON path relative to the node. */
  rel: JsonPath;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
}

function editablePropsFor(node: Node): PropSpec[] {
  const out: PropSpec[] = [];
  const shape = node.type === "path" || node.type === "ellipse" || node.type === "rect" || node.type === "text";
  if (node.type === "text") {
    out.push({ prop: "text", kind: "text", rel: ["text"] });
    out.push({ prop: "size", kind: "number", rel: ["size"], step: 0.5, min: 1 });
  }
  if (shape) {
    out.push({ prop: "fill", kind: "color", rel: ["fill"] });
    if ((node as { stroke?: unknown }).stroke) {
      out.push({ prop: "stroke.color", kind: "color", rel: ["stroke", "color"] });
      out.push({ prop: "stroke.width", kind: "number", rel: ["stroke", "width"], step: 0.1, min: 0 });
    }
  }
  if (node.type === "rect") out.push({ prop: "radius", kind: "number", rel: ["radius"], step: 0.5, min: 0 });
  out.push({ prop: "opacity", kind: "number", rel: ["opacity"], step: 0.01, min: 0, max: 1 });
  out.push({ prop: "x", kind: "number", rel: ["x"], step: 1 });
  out.push({ prop: "y", kind: "number", rel: ["y"], step: 1 });
  out.push({ prop: "scaleX", kind: "number", rel: ["scaleX"], step: 0.01 });
  out.push({ prop: "scaleY", kind: "number", rel: ["scaleY"], step: 0.01 });
  out.push({ prop: "rotation", kind: "number", rel: ["rotation"], step: 1, unit: "°" });
  return out;
}

const DEFAULTS: Record<string, number> = { opacity: 1, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, radius: 0 };

function readRel(node: Node, rel: JsonPath): unknown {
  let cur: unknown = node;
  for (const k of rel) cur = cur && typeof cur === "object" ? (cur as Record<string | number, unknown>)[k] : undefined;
  return cur;
}

/** The Inspector's "Edit" card for one tree node, or null when the node is unknown. */
export function buildNodeEditor(host: EditHost, treeId: string): HTMLElement | null {
  const doc = host.doc();
  const ref = resolveNodeRef(doc, treeId);
  if (!ref) return null;
  const scope = scopeDef(doc, ref.component) as ScopeDef;
  const drivers = staticDrivers(scope);
  const nodePath = rawNodePath(host.raw(), ref.component, ref.localId);
  const palette = doc.palette ?? {};

  const card = document.createElement("div");
  card.className = "insp-card ed-card";
  const hdr = document.createElement("div");
  hdr.className = "insp-card-head";
  hdr.innerHTML = `<span>Edit</span>`;
  const hint = document.createElement("span");
  hint.className = "mono";
  hint.textContent = "drag a label to scrub";
  hdr.appendChild(hint);
  card.appendChild(hdr);

  const who = ref.component === null ? `node "${ref.localId}"` : `component "${ref.component}" node "${ref.localId}"`;
  if (ref.component !== null) {
    const n = countInstances(doc, ref.component);
    const banner = document.createElement("div");
    banner.className = "ed-banner";
    banner.textContent = `Part of component “${ref.component}”. Edits change all ${n} instance${n === 1 ? "" : "s"}.`;
    card.appendChild(banner);
  }
  if (!nodePath) {
    const miss = document.createElement("div");
    miss.className = "ed-note";
    miss.textContent = "This node could not be found in the source text, so it cannot be edited here.";
    card.appendChild(miss);
    return card;
  }

  for (const spec of editablePropsFor(ref.node)) {
    const key = `node:${treeId}:${spec.prop}`;
    const local = `${ref.localId}.${spec.prop}`;
    const by = drivers.get(local);
    const authored = readRel(ref.node, spec.rel);
    const target = (path: JsonPath): EditTarget => ({ path, label: `${who} ${spec.prop}`, unit: spec.unit === "°" ? "°" : undefined });
    if (by && by.length > 0) {
      const shown = typeof authored === "number" ? fmtNum(authored) : typeof authored === "string" ? authored : spec.prop in DEFAULTS ? fmtNum(DEFAULTS[spec.prop]!) : "—";
      card.appendChild(drivenRow(key, spec.prop, shown, by, spec.kind === "color" && typeof authored === "string" ? cssColor(authored, palette) : undefined));
      continue;
    }
    if (spec.kind === "number") {
      const value = typeof authored === "number" ? authored : (DEFAULTS[spec.prop] ?? 0);
      card.appendChild(
        numberRow(
          { key, label: spec.prop, value, step: spec.step ?? 1, min: spec.min, max: spec.max, unit: spec.unit },
          (v, transient) => host.apply({ ...target([...nodePath, ...spec.rel]), fieldKey: key }, v, transient),
          () => host.cancelPreview(),
        ),
      );
    } else if (spec.kind === "color") {
      if (authored !== null && typeof authored === "object") {
        card.appendChild(drivenRow(key, spec.prop, "gradient — edit its stops in the file", ["gradient"]));
        continue;
      }
      const str = typeof authored === "string" ? authored : null;
      if (str && str.startsWith("$") && Object.prototype.hasOwnProperty.call(palette, str.slice(1))) {
        // Palette reference: edit the palette entry, and say so; "Own colour" detaches this node only.
        const name = str.slice(1);
        const usage = host.paletteUsage(name);
        const literal = ownColour(palette[name]!, palette);
        card.appendChild(
          colorRow(
            {
              key,
              label: spec.prop,
              value: palette[name],
              palette,
              note: paletteUsageText(name, usage),
              action: {
                label: "Own colour",
                title: `Give ${who} its own ${spec.prop} (${literal}) instead of palette.${name}; other uses keep the palette colour`,
                onClick: () => host.apply({ ...target([...nodePath, ...spec.rel]), fieldKey: key }, literal, false),
              },
            },
            (v, transient) => host.apply({ path: ["palette", name], label: `palette.${name}`, fieldKey: key }, v, transient),
            () => host.cancelPreview(),
          ),
        );
      } else {
        card.appendChild(
          colorRow(
            { key, label: spec.prop, value: str, palette },
            (v, transient) => host.apply({ ...target([...nodePath, ...spec.rel]), fieldKey: key }, v, transient),
            () => host.cancelPreview(),
          ),
        );
      }
    } else {
      const text = typeof authored === "string" ? authored : "";
      card.appendChild(
        textRow(
          {
            key,
            label: spec.prop,
            value: text,
            multiline: true,
            note: text.includes("${") ? "${…} parts are filled in from inputs while it plays" : undefined,
          },
          (v, transient) => host.apply({ ...target([...nodePath, ...spec.rel]), fieldKey: key }, v, transient),
        ),
      );
    }
  }
  return card;
}

// ───────────────────────── Tweaks tab: document-level values ─────────────────────────

function scopeSections(host: EditHost, component: string | null, def: ScopeDef): HTMLElement[] {
  const base = scopeBasePath(component);
  const who = component === null ? "" : `component "${component}" `;
  const keyBase = component === null ? "doc" : `comp:${component}`;
  const out: HTMLElement[] = [];

  const inputs = Object.entries(def.machine?.inputs ?? {}).filter(([, d]) => d.type !== "trigger");
  if (inputs.length > 0) {
    const sec = document.createElement("div");
    sec.className = "ed-section";
    sec.appendChild(sectionLabel("Input defaults", `${inputs.length}`));
    for (const [name, d] of inputs) {
      const path: JsonPath = [...base, "machine", "inputs", name, "default"];
      const key = `${keyBase}:input:${name}`;
      const target: EditTarget = { path, label: `${who}input "${name}" default`, fieldKey: key };
      if (d.type === "number") {
        const span = (d.max ?? 1) - (d.min ?? 0);
        sec.appendChild(
          numberRow(
            {
              key,
              label: name,
              title: d.note,
              value: d.default ?? 0,
              step: span <= 2 ? 0.01 : span <= 20 ? 0.1 : 1,
              min: d.min,
              max: d.max,
              unit: d.min !== undefined || d.max !== undefined ? `${d.min ?? "−∞"}…${d.max ?? "∞"}` : undefined,
            },
            (v, transient) => host.apply(target, v, transient),
            () => host.cancelPreview(),
          ),
        );
      } else if (d.type === "bool") {
        sec.appendChild(boolRow(key, name, d.default ?? false, (v, transient) => host.apply(target, v, transient)));
      } else if (d.type === "string") {
        sec.appendChild(
          textRow({ key, label: name, title: d.note, value: d.default ?? "", note: d.maxLength ? `up to ${d.maxLength} characters` : undefined }, (v, transient) =>
            host.apply(target, v, transient),
          ),
        );
      }
    }
    out.push(sec);
  }

  const clips = Object.entries(def.clips ?? {});
  if (clips.length > 0) {
    const sec = document.createElement("div");
    sec.className = "ed-section";
    sec.appendChild(sectionLabel("Clip durations", `${clips.length}`));
    for (const [name, clip] of clips) {
      // Keyframes, pose keys and events must fit inside the clip (E131): say how short it can go up front.
      const limit = clipMinDuration(clip);
      sec.appendChild(
        numberRow(
          {
            key: `${keyBase}:clip:${name}`,
            label: name,
            title: clip.note,
            value: clip.duration,
            step: 0.01,
            min: limit?.min ?? 0.01,
            unit: "s",
            note: limit ? `shortest allowed: ${limit.min} s (${limit.what})` : undefined,
          },
          (v, transient) => host.apply({ path: [...base, "clips", name, "duration"], label: `${who}clip "${name}" duration`, unit: " s", fieldKey: `${keyBase}:clip:${name}` }, v, transient),
          () => host.cancelPreview(),
        ),
      );
    }
    out.push(sec);
  }

  const layers = def.machine?.layers ?? [];
  const withTransitions = layers.filter((l) => (l.transitions ?? []).length > 0);
  if (withTransitions.length > 0) {
    const sec = document.createElement("div");
    sec.className = "ed-section";
    const total = withTransitions.reduce((n, l) => n + (l.transitions?.length ?? 0), 0);
    sec.appendChild(sectionLabel("Transition durations", `${total}`));
    layers.forEach((layer, li) => {
      if ((layer.transitions ?? []).length > 0 && withTransitions.length > 1) {
        const ln = document.createElement("div");
        ln.className = "ed-layer-name mono";
        ln.textContent = `layer ${layer.name}`;
        sec.appendChild(ln);
      }
      (layer.transitions ?? []).forEach((tr, ti) => {
        const from = Array.isArray(tr.from) ? tr.from.join("|") : tr.from;
        const label = `${from} → ${tr.to}`;
        sec.appendChild(
          numberRow(
            {
              key: `${keyBase}:tr:${li}:${ti}`,
              label,
              title: `layer ${layer.name}: ${label}${tr.when ? ` when ${tr.when}` : ""}`,
              value: tr.duration ?? 0.2,
              step: 0.01,
              min: 0,
              unit: "s",
            },
            (v, transient) =>
              host.apply(
                {
                  path: [...base, "machine", "layers", li, "transitions", ti, "duration"],
                  label: `${who}layer "${layer.name}" transition #${ti} (${label}) duration`,
                  unit: " s",
                  fieldKey: `${keyBase}:tr:${li}:${ti}`,
                },
                v,
                transient,
              ),
            () => host.cancelPreview(),
          ),
        );
      });
    });
    out.push(sec);
  }
  return out;
}

const foldedComponents = new Set<string>();

/** Fill the Tweaks tab: palette, input defaults, clip and transition durations, per component too. */
export function renderTweaks(container: HTMLElement, host: EditHost): void {
  container.innerHTML = "";
  const doc = host.doc();
  const wrap = document.createElement("div");
  wrap.className = "ed-tweaks";

  const palette = Object.entries(doc.palette ?? {});
  if (palette.length > 0) {
    const sec = document.createElement("div");
    sec.className = "ed-section";
    sec.appendChild(sectionLabel("Palette", `${palette.length}`));
    for (const [name, value] of palette) {
      const u = host.paletteUsage(name);
      const title = `palette.${name} — used by ${u.nodes} node${u.nodes === 1 ? "" : "s"}${u.other > 0 ? ` and ${u.other} clip or pose value${u.other === 1 ? "" : "s"}` : ""}`;
      sec.appendChild(
        colorRow(
          { key: `palette:${name}`, label: name, title, value, palette: doc.palette },
          (v, transient) => host.apply({ path: ["palette", name], label: `palette.${name}`, fieldKey: `palette:${name}` }, v, transient),
          () => host.cancelPreview(),
        ),
      );
    }
    wrap.appendChild(sec);
  }

  for (const sec of scopeSections(host, null, doc)) wrap.appendChild(sec);

  for (const name of Object.keys(doc.components ?? {})) {
    const def = scopeDef(doc, name);
    if (!def) continue;
    const secs = scopeSections(host, name, def);
    if (secs.length === 0) continue;
    const details = document.createElement("details");
    details.className = "ed-component";
    details.dataset.editKey = `comp-details:${name}`;
    // Remember a folded component across the re-render every edit causes.
    details.open = !foldedComponents.has(name);
    details.addEventListener("toggle", () => {
      if (details.open) foldedComponents.delete(name);
      else foldedComponents.add(name);
    });
    const summary = document.createElement("summary");
    const n = countInstances(doc, name);
    summary.innerHTML = `<span>Component <b class="mono"></b></span><span class="mono">${n} instance${n === 1 ? "" : "s"}</span>`;
    summary.querySelector("b")!.textContent = name;
    details.appendChild(summary);
    for (const s of secs) details.appendChild(s);
    wrap.appendChild(details);
  }

  if (!wrap.firstChild) {
    container.innerHTML = `<div class="empty-note">This document has no palette, inputs, clips or transitions to tweak. Select a node to edit it in the Inspector.</div>`;
    return;
  }
  container.appendChild(wrap);
}
