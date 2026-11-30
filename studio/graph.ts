import type { Layer, LayerStatus, Transition } from "../src/core/types.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  }
  return el;
}

function transitionLabel(tr: Transition): string {
  const parts: string[] = [];
  if (tr.when) {
    const w = tr.when.length > 14 ? tr.when.slice(0, 12) + "…" : tr.when;
    parts.push(w);
  }
  if (tr.after !== undefined) {
    parts.push(
      Array.isArray(tr.after) ? `${tr.after[0]}–${tr.after[1]}s` : `${tr.after}s`,
    );
  }
  if (tr.onDone) parts.push("done");
  return parts.join(" · ");
}

export interface LayerGraphController {
  element: HTMLElement;
  update(status: LayerStatus | undefined): void;
}

export function createLayerGraph(
  layer: Layer,
  onForceState: (layerName: string, stateName: string) => void,
): LayerGraphController {
  const card = document.createElement("div");
  card.className = "layer-card";

  const head = document.createElement("div");
  head.className = "layer-card-head";
  const left = document.createElement("div");
  const nameSpan = document.createElement("span");
  nameSpan.className = "layer-name";
  nameSpan.textContent = layer.name;
  const modeSpan = document.createElement("span");
  modeSpan.className = "layer-mode mono";
  modeSpan.textContent = layer.mode ?? "override";
  left.append(nameSpan, modeSpan);

  const timeSpan = document.createElement("span");
  timeSpan.className = "layer-state-time mono";
  timeSpan.textContent = `${layer.initial} · 0.00s`;
  head.append(left, timeSpan);
  card.appendChild(head);

  const states = Object.keys(layer.states);
  // Put initial state first for predictable layout
  states.sort((a, b) => (a === layer.initial ? -1 : b === layer.initial ? 1 : 0));

  const n = states.length;

  // Compact 1-state strip so always-on layers (breath, sway) don't waste vertical space
  if (n === 1) {
    const strip = document.createElement("div");
    strip.style.cssText =
      "display:flex; align-items:center; justify-content:space-between; padding: 6px 9px; background: var(--bg-input); gap: 8px;";
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "btn btn-xs active mono";
    pill.textContent = states[0];
    pill.title = `${states[0]} (click to restart state)`;
    pill.addEventListener("click", () => onForceState(layer.name, states[0]));
    const note = document.createElement("span");
    note.className = "meta-text mono";
    note.style.fontSize = "10.5px";
    note.textContent = "always-on";
    strip.append(pill, note);
    card.appendChild(strip);

    return {
      element: card,
      update(status: LayerStatus | undefined) {
        if (!status) return;
        timeSpan.textContent = `${status.state} · ${status.time.toFixed(2)}s`;
      },
    };
  }

  const width = 336;
  const nodeH = 24;
  const nodeW = n <= 3 ? 84 : n <= 6 ? 76 : 66;

  // Detect hub/star topology (e.g. "idle" connected to >= 4 other states) -> place hub in center!
  const degree = new Map<string, number>();
  for (const s of states) degree.set(s, 0);
  for (const tr of layer.transitions ?? []) {
    const froms = Array.isArray(tr.from) ? tr.from : [tr.from];
    for (const f of froms) {
      if (f !== "*" && f !== tr.to) {
        degree.set(f, (degree.get(f) ?? 0) + 1);
        degree.set(tr.to, (degree.get(tr.to) ?? 0) + 1);
      }
    }
  }
  const hubCandidate =
    n >= 5 && (degree.get(layer.initial) ?? 0) >= 4 ? layer.initial : null;

  const height = n <= 2 ? 64 : n <= 4 ? 118 : hubCandidate ? 176 : 162;

  const pos = new Map<string, { x: number; y: number }>();
  if (n === 2) {
    pos.set(states[0], { x: width * 0.26, y: height / 2 });
    pos.set(states[1], { x: width * 0.74, y: height / 2 });
  } else if (hubCandidate) {
    const cx = width / 2;
    const cy = height / 2;
    pos.set(hubCandidate, { x: cx, y: cy });
    const ring = states.filter((s) => s !== hubCandidate);
    const rx = width * 0.37;
    const ry = height * 0.38;
    for (let i = 0; i < ring.length; i++) {
      const angle = -Math.PI / 2 + (2 * Math.PI * i) / ring.length;
      pos.set(ring[i], {
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      });
    }
  } else {
    const cx = width / 2;
    const cy = height / 2;
    const rx = width * 0.36;
    const ry = height * 0.35;
    for (let i = 0; i < n; i++) {
      const angle = -Math.PI / 2 + (2 * Math.PI * i) / n;
      pos.set(states[i], {
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      });
    }
  }

  const svg = svgEl("svg", {
    class: "layer-graph-svg",
    viewBox: `0 0 ${width} ${height}`,
    role: "group",
    "aria-label": `State graph for layer ${layer.name}`,
  });

  const markerId = `arrow-${layer.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-${Math.random().toString(36).slice(2, 6)}`;
  const activeMarkerId = `${markerId}-active`;

  const defs = svgEl("defs");
  const mkMarker = (id: string, color: string) => {
    const m = svgEl("marker", {
      id,
      viewBox: "0 0 8 8",
      refX: 7,
      refY: 4,
      markerWidth: 6,
      markerHeight: 6,
      orient: "auto-start-reverse",
    });
    m.appendChild(svgEl("path", { d: "M 0 1 L 7 4 L 0 7 z", fill: color }));
    return m;
  };
  defs.appendChild(mkMarker(markerId, "var(--border-strong)"));
  defs.appendChild(mkMarker(activeMarkerId, "var(--accent)"));
  svg.appendChild(defs);

  // Deduplicate visual edges between (from, to) pairs
  const edgeMap = new Map<string, { from: string; to: string; labels: string[] }>();
  const wildcardIncoming = new Map<string, string[]>();

  for (const tr of layer.transitions ?? []) {
    const lbl = transitionLabel(tr);
    const froms = Array.isArray(tr.from) ? tr.from : [tr.from];
    if (froms.includes("*")) {
      if (n <= 3) {
        for (const s of states) {
          if (s === tr.to) continue;
          const key = `${s}→${tr.to}`;
          const existing = edgeMap.get(key);
          if (existing) existing.labels.push(lbl);
          else edgeMap.set(key, { from: s, to: tr.to, labels: [lbl] });
        }
      } else {
        const list = wildcardIncoming.get(tr.to) ?? [];
        if (lbl) list.push(`*:${lbl}`);
        wildcardIncoming.set(tr.to, list);
      }
    } else {
      for (const f of froms) {
        if (!pos.has(f) || !pos.has(tr.to)) continue;
        const key = `${f}→${tr.to}`;
        const existing = edgeMap.get(key);
        if (existing) existing.labels.push(lbl);
        else edgeMap.set(key, { from: f, to: tr.to, labels: [lbl] });
      }
    }
  }

  const edgeGroup = svgEl("g");
  const labelGroup = svgEl("g");
  const activeEdgeGroup = svgEl("g");
  const nodeGroup = svgEl("g");
  svg.append(edgeGroup, labelGroup, activeEdgeGroup, nodeGroup);

  const computeEdgePath = (from: string, to: string, curveSign: number): { d: string; mx: number; my: number } => {
    const p1 = pos.get(from)!;
    const p2 = pos.get(to)!;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    // Trim endpoints to rectangle border approximation
    const pad1 = Math.min(nodeW * 0.52, nodeH * 0.65) + Math.abs(ux) * (nodeW * 0.48 - nodeH * 0.5);
    const pad2 = pad1 + 3;
    const sx = p1.x + ux * pad1;
    const sy = p1.y + uy * pad1;
    const ex = p2.x - ux * pad2;
    const ey = p2.y - uy * pad2;

    const nx = -uy;
    const ny = ux;
    const bend = curveSign * Math.min(22, dist * 0.2);
    const cx = (sx + ex) / 2 + nx * bend;
    const cy = (sy + ey) / 2 + ny * bend;

    const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
    // Midpoint on quadratic Bezier at t = 0.5
    const mx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
    const my = 0.25 * sy + 0.5 * cy + 0.25 * ey;
    return { d, mx, my };
  };

  for (const [key, edge] of edgeMap) {
    const hasReverse = edgeMap.has(`${edge.to}→${edge.from}`);
    const curveSign = hasReverse ? 1 : hubCandidate ? 0 : 0.35;
    const { d, mx, my } = computeEdgePath(edge.from, edge.to, curveSign);
    const pathEl = svgEl("path", {
      d,
      class: "graph-edge",
      "marker-end": `url(#${markerId})`,
      "data-edge": key,
    });
    const edgeTitle = svgEl("title");
    edgeTitle.textContent = `${edge.from} → ${edge.to}: ${edge.labels.filter(Boolean).join(", ")}`;
    pathEl.appendChild(edgeTitle);
    edgeGroup.appendChild(pathEl);

    const lblText = edge.labels.filter(Boolean)[0] ?? "";
    if (lblText && edgeMap.size <= 6) {
      const approxW = Math.min(82, lblText.length * 5.8 + 8);
      const bg = svgEl("rect", {
        x: (mx - approxW / 2).toFixed(1),
        y: (my - 10).toFixed(1),
        width: approxW.toFixed(1),
        height: 12,
        rx: 3,
        fill: "var(--bg-input)",
        opacity: "0.9",
      });
      const t = svgEl("text", {
        x: mx.toFixed(1),
        y: (my - 1).toFixed(1),
        "text-anchor": "middle",
        class: "graph-edge-label",
      });
      t.textContent = lblText;
      labelGroup.append(bg, t);
    }
  }

  // Active crossfade edge overlay
  const activeBgPath = svgEl("path", {
    class: "graph-edge",
    style: "display:none; stroke: var(--accent); opacity: 0.35; stroke-width: 2.2;",
  });
  const activeProgPath = svgEl("path", {
    class: "graph-edge-active",
    "marker-end": `url(#${activeMarkerId})`,
    style: "display:none;",
  });
  activeEdgeGroup.append(activeBgPath, activeProgPath);

  // State nodes
  const nodeEls = new Map<string, SVGGElement>();
  for (const sName of states) {
    const p = pos.get(sName)!;
    const g = svgEl("g", {
      class: "graph-node",
      tabindex: "0",
      role: "button",
      "aria-label": `Force layer ${layer.name} to state ${sName}`,
      "data-state": sName,
    });

    const wTags = wildcardIncoming.get(sName);
    const title = svgEl("title");
    title.textContent = wTags
      ? `${sName} (click to force)\nAny-state entry: ${wTags.join(", ")}`
      : `${sName} (click to force)`;
    g.appendChild(title);

    const rect = svgEl("rect", {
      x: (p.x - nodeW / 2).toFixed(1),
      y: (p.y - nodeH / 2).toFixed(1),
      width: nodeW,
      height: nodeH,
      rx: 6,
    });
    const text = svgEl("text", {
      x: p.x.toFixed(1),
      y: (p.y + 4).toFixed(1),
      "text-anchor": "middle",
    });
    text.textContent = sName.length > 9 ? sName.slice(0, 8) + "…" : sName;
    g.append(rect, text);

    // Small wildcard badge dot on states reachable via "*"
    if (wTags && wTags.length > 0) {
      const star = svgEl("text", {
        x: (p.x + nodeW / 2 - 6).toFixed(1),
        y: (p.y - nodeH / 2 + 9).toFixed(1),
        "text-anchor": "middle",
        fill: "var(--text-muted)",
        "font-size": "9",
      });
      star.textContent = "*";
      g.appendChild(star);
    }

    const triggerForce = () => onForceState(layer.name, sName);
    g.addEventListener("click", triggerForce);
    g.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        triggerForce();
      }
    });

    nodeGroup.appendChild(g);
    nodeEls.set(sName, g);
  }

  card.appendChild(svg);

  // If there are wildcard transitions in a larger layer, show a crisp compact legend below the graph
  if (wildcardIncoming.size > 0) {
    const foot = document.createElement("div");
    foot.style.cssText =
      "padding: 4px 8px; border-top: 1px solid var(--border); font-size: 10.5px; color: var(--text-muted); display: flex; flex-wrap: wrap; gap: 6px;";
    for (const [to, tags] of wildcardIncoming) {
      const chip = document.createElement("span");
      chip.className = "mono";
      chip.textContent = `${tags[0]} → ${to}`;
      foot.appendChild(chip);
    }
    card.appendChild(foot);
  }

  let lastEdgeKey = "";

  return {
    element: card,
    update(status: LayerStatus | undefined) {
      if (!status) return;
      for (const [sName, g] of nodeEls) {
        g.classList.toggle("is-current", sName === status.state);
      }
      if (status.transition) {
        const { from, to, progress } = status.transition;
        const pct = Math.round(progress * 100);
        timeSpan.textContent = `${from} → ${to} (${pct}%)`;
        if (pos.has(from) && pos.has(to) && from !== to) {
          const edgeKey = `${from}→${to}`;
          if (edgeKey !== lastEdgeKey) {
            const hasRev = edgeMap.has(`${to}→${from}`);
            const { d } = computeEdgePath(from, to, hasRev ? 1 : 0.35);
            activeBgPath.setAttribute("d", d);
            activeProgPath.setAttribute("d", d);
            lastEdgeKey = edgeKey;
          }
          activeBgPath.style.display = "";
          activeProgPath.style.display = "";
          const totalLen = activeProgPath.getTotalLength();
          const drawLen = Math.max(1, totalLen * Math.max(0.05, Math.min(1, progress)));
          activeProgPath.setAttribute("stroke-dasharray", `${drawLen} ${totalLen}`);
        }
      } else {
        timeSpan.textContent = `${status.state} · ${status.time.toFixed(2)}s`;
        activeBgPath.style.display = "none";
        activeProgPath.style.display = "none";
        lastEdgeKey = "";
      }
    },
  };
}
