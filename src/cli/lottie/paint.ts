import type { GradientStop, LinearGradient, RadialGradient, Stroke } from "../../core/types.ts";
import { array, at, clamp, finite, invalid, object, type Site } from "./source.ts";
import { lerp, numeric, readCurve, type Curve, type Timeline } from "./timeline.ts";
import type { Item, Shape } from "./geometry.ts";

type Color = [number, number, number];
const rgb = (color: Color) => `rgb(${color.map((channel) => Math.floor(clamp(channel, 0, 1) * 255)).join(",")})`;
const rgba = (color: Color, alpha: number) => `rgba(${color.map((channel) => channel * 255).join(",")},${alpha})`;
const mixColor = (a: Color, b: Color, u: number): Color => [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];

function readColor(value: unknown, site: Site): Color {
  const values = array(value, site, 4);
  if (values.length < 3) invalid(site, "expected at least three color channels");
  return [finite(values[0], at(site, 0)), finite(values[1], at(site, 1)), finite(values[2], at(site, 2))];
}

function reportPaintEases(curve: Curve<unknown>, site: Site, clock: Timeline): void {
  for (const { source } of curve.keys.slice(0, -1)) {
    for (const handle of [source.o, source.i]) {
      if (!handle || typeof handle !== "object") continue;
      for (const axis of ["x", "y"]) {
        const values = (handle as Record<string, unknown>)[axis];
        if (Array.isArray(values) && values.some((value) => value !== values[0])) {
          clock.ctx.loss(site, "PAINT_EASE", "paint components with different eases share the first component's ease", "approximated");
          return;
        }
      }
    }
  }
}

function scalarTrack(clock: Timeline, id: string, field: string, item: Item, key: string, fallback: number, encode = (v: number) => v): number {
  const location = at(item.site, key);
  return item.data[key] === undefined ? encode(fallback) : clock.add(id, field, numeric(item.data[key], location, clock.ctx), location, lerp, encode);
}

function gradient(shape: Shape, item: Item, clock: Timeline): LinearGradient | RadialGradient {
  const { id } = shape, { data, site } = item, { ctx } = clock;
  const g = object(data.g, at(site, "g"));
  const points = finite(g.p, at(at(site, "g"), "p"));
  if (!Number.isInteger(points) || points < 1 || points > 128) invalid(at(site, "g"), "unsupported gradient stop count");
  const stopSite = at(at(site, "g"), "k");
  const decode = (raw: unknown, loc: Site) => {
    const elements = array(raw, loc, 768).map((entry, i) => finite(entry, at(loc, i)));
    if (elements.length < points * 4 || (elements.length - points * 4) % 2) invalid(loc, "gradient stops have an invalid layout");
    const colors = Array.from({ length: points }, (_, i) => ({ t: clamp(Math.round(elements[i * 4] * 100) / 100, 0, 1),
      rgb: elements.slice(i * 4 + 1, i * 4 + 4).map((value) => Math.round(clamp(value, 0, 1) * 255) / 255) as Color }));
    const opacity: { t: number; v: number }[] = [];
    for (let i = points * 4; i < elements.length; i += 2) opacity.push({ t: clamp(Math.round(elements[i] * 100) / 100, 0, 1), v: clamp(elements[i + 1], 0, 1) });
    if (colors.some((stop, i) => i && stop.t < colors[i - 1].t) || opacity.some((stop, i) => i && stop.t < opacity[i - 1].t)) invalid(loc, "gradient offsets must be sorted");
    const offsets = [...new Set([...colors, ...opacity].map((stop) => stop.t))].sort((a, b) => a - b);
    const valueAt = <T extends { t: number }, V>(stops: T[], t: number, map: (stop: T) => V, mix: (a: V, b: V, u: number) => V) => {
      const i = stops.findIndex((stop) => stop.t > t);
      if (i === 0) return map(stops[0]);
      if (i < 0) return map(stops.at(-1)!);
      return mix(map(stops[i - 1]), map(stops[i]), (t - stops[i - 1].t) / (stops[i].t - stops[i - 1].t));
    };
    if (new Set(colors.map((stop) => stop.t)).size < colors.length || new Set(opacity.map((stop) => stop.t)).size < opacity.length) {
      ctx.loss(loc, "GRADIENT_EDGE", "coincident stop offsets collapsed to their final color or opacity", "approximated");
    }
    return offsets.map((t) => ({ t, color: valueAt(colors, t, (stop) => stop.rgb, mixColor), alpha: opacity.length ? valueAt(opacity, t, (stop) => stop.v, lerp) : 1 }));
  };
  const curve = readCurve(g.k, stopSite, ctx, decode);
  reportPaintEases(curve, stopSite, clock);
  const stable = curve.keys.every((key) => key.value.length === curve.rest.length);
  if (!stable) ctx.loss(stopSite, "GRADIENT_TOPOLOGY", "animated stop layout kept at its first key", "approximated");
  if (stable && curve.keys.length && curve.keys.some((key) => key.value.some((stop) => stop.alpha !== 1))) {
    ctx.loss(stopSite, "GRADIENT_ALPHA", "animated color and alpha ramps combined at corresponding offsets", "approximated");
  }
  const stops: GradientStop[] = curve.rest.map((initial, index) => {
    const project = <T>(map: (value: typeof initial) => T) => ({ rest: map(initial), keys: stable ? curve.keys.map((key) => ({ ...key, value: map(key.value[index]) })) : [] });
    const offset = clock.add(id, `fill.stops.${index}.offset`, project((stop) => stop.t), site, lerp, (value) => value);
    const color = clock.add(id, `fill.stops.${index}.color`, project((stop) => stop), site, (a, b, u) => ({ t: 0, color: mixColor(a.color, b.color, u), alpha: lerp(a.alpha, b.alpha, u) }),
      (value) => rgba(value.color, value.alpha));
    return { offset, color };
  });
  const coord = (key: "s" | "e", axis: number) => numeric(data[key], at(site, key), ctx, axis);
  const sx = coord("s", 0), sy = coord("s", 1), ex = coord("e", 0), ey = coord("e", 1);
  const add = (field: string, value: typeof sx) => clock.add(id, `fill.${field}`, value, site, lerp, (v) => v);
  if (data.t === 1) return { type: "linear", x1: add("x1", sx), y1: add("y1", sy), x2: add("x2", ex), y2: add("y2", ey), stops };
  if (data.t !== 2) invalid(at(site, "t"), "unknown gradient type");
  const h = data.h === undefined ? { rest: 0, keys: [] } : numeric(data.h, at(site, "h"), ctx);
  const a = data.a === undefined ? { rest: 0, keys: [] } : numeric(data.a, at(site, "a"), ctx);
  if ([sx, sy, ex, ey, h, a].some((curve) => curve.keys.length)) {
    ctx.loss(site, "GRADIENT_RADIAL_MOTION", "animated radial center, radius and focus kept at their first values", "approximated");
  }
  const dx = ex.rest - sx.rest, dy = ey.rest - sy.rest;
  const radius = Math.hypot(dx, dy);
  if (radius === 0) invalid(site, "radial gradient radius must be positive");
  const angle = Math.atan2(dy, dx) + a.rest * Math.PI / 180;
  const ratio = h.rest >= 100 ? 0.99 : h.rest <= -100 ? -0.99 : h.rest / 100;
  return { type: "radial", cx: sx.rest, cy: sy.rest, r: radius, fx: sx.rest + Math.cos(angle) * radius * ratio,
    fy: sy.rest + Math.sin(angle) * radius * ratio, stops };
}

function strokeFor(shape: Shape, item: Item, trim: Item | undefined, clock: Timeline, color: string): Stroke {
  const { id } = shape, { data, site } = item, { ctx } = clock;
  const stroke: Stroke = { color, width: scalarTrack(clock, id, "stroke.width", item, "w", 0, (v) => Math.max(v, 0)),
    cap: data.lc === 2 ? "round" : data.lc === 3 ? "square" : "butt",
    join: data.lj === 2 ? "round" : data.lj === 3 ? "bevel" : "miter" };
  if (stroke.join === "miter" && data.ml !== undefined && data.ml !== 10) ctx.loss(at(site, "ml"), "MITER_LIMIT", "stroke uses Wisp's renderer miter limit", "approximated");
  if (data.d !== undefined) {
    const dash: number[] = [];
    for (const [i, raw] of array(data.d, at(site, "d"), 128).entries()) {
      const location = at(at(site, "d"), i), part = object(raw, location);
      const curve = numeric(part.v, at(location, "v"), ctx);
      if (part.n === "o") stroke.dashOffset = clock.add(id, "stroke.dashOffset", curve, location, lerp, (v) => v);
      else if (part.n === "d" || part.n === "g") {
        if (curve.keys.length) ctx.loss(location, "DASH_MOTION", "animated dash or gap length kept at its first value", "approximated");
        dash.push(Math.max(curve.rest, 0));
      } else ctx.loss(location, "DASH_ITEM", "unknown dash list item omitted");
    }
    if (dash.some((value) => value > 0)) stroke.dash = dash;
  }
  if (trim) {
    const start = trim.data.s === undefined ? { rest: 0, keys: [] } : numeric(trim.data.s, at(trim.site, "s"), ctx);
    const end = trim.data.e === undefined ? { rest: 100, keys: [] } : numeric(trim.data.e, at(trim.site, "e"), ctx);
    const inverted = start.rest > end.rest;
    if ((start.keys.length || end.keys.length) && Math.max(start.rest, ...start.keys.map((key) => key.value)) > Math.min(end.rest, ...end.keys.map((key) => key.value))) {
      ctx.loss(trim.site, "TRIM_CROSSING", "crossing trim endpoints retain their initial order", "approximated");
    }
    const fraction = (v: number) => clamp(v / 100, 0, 1);
    stroke.trimStart = clock.add(id, "stroke.trimStart", inverted ? end : start, trim.site, lerp, fraction);
    stroke.trimEnd = clock.add(id, "stroke.trimEnd", inverted ? start : end, trim.site, lerp, fraction);
    stroke.trimOffset = scalarTrack(clock, id, "stroke.trimOffset", trim, "o", 0, (v) => v / 360);
  }
  return stroke;
}

export function applyPaint(shape: Shape, item: Item, trim: Item | undefined, clock: Timeline): Shape {
  const { id } = shape, { data, site } = item;
  shape.opacity = scalarTrack(clock, id, "opacity", item, "o", 100, (v) => clamp(v / 100, 0, 1));
  if (data.ty === "gf") shape.fill = gradient(shape, item, clock);
  else {
    const curve = readCurve(data.c, at(site, "c"), clock.ctx, readColor);
    reportPaintEases(curve, at(site, "c"), clock);
    const color = clock.add(id, data.ty === "st" ? "stroke.color" : "fill", curve, site, mixColor, rgb);
    if (data.ty === "st") {
      shape.fill = null;
      shape.stroke = strokeFor(shape, item, trim, clock, color);
    } else shape.fill = color;
  }
  if (data.ty !== "st") {
    shape.fillRule = data.r === 2 ? "evenodd" : "nonzero";
    if (trim) clock.ctx.loss(trim.site, "TRIM_FILL", "fill kept whole because Wisp trim affects strokes only", "approximated");
  }
  return shape;
}
