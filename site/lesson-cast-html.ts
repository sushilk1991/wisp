import { readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { REPO_URL } from "./numbers.ts";

const EXAMPLE = "examples/lesson-cast";
const TOUR = `${EXAMPLE}/lesson-cast.sim.json`;
const EVIDENCE = "site/assets/lesson-cast";

const files = [
  `${EXAMPLE}/lesson-cast.wisp.json`, TOUR, `${EXAMPLE}/lesson-cast-rigs.sim.json`,
  `${EXAMPLE}/build.mjs`, `${EXAMPLE}/record-media.mjs`, `${EXAMPLE}/build-showcase.mjs`, `${EXAMPLE}/README.md`,
  "docs/media/lesson-cast.gif",
];

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function sizeLabel(bytes: number): string {
  return bytes < 1_000_000 ? `${(bytes / 1000).toFixed(1)} kB` : `${(bytes / 1_000_000).toFixed(2)} MB`;
}

/** Draw the acting graph from the edges emitted by describe. Each row shares the destination idle. */
function actingDiagram(mermaid: string): string {
  const edges = mermaid.split("\n").slice(1).map((line) => {
    const edge = line.trim().match(/^(\[\*\]|\*|\w+) --> (\w+)(?:: (.+))?$/);
    if (!edge) throw new Error(`Unrecognized acting edge: ${line}`);
    const [, from, to, label] = edge;
    return { from, to, label };
  });
  const idle = edges.find((edge) => edge.from === "[*]")?.to;
  if (!idle) throw new Error("Tillo's graph needs an initial state");
  const condition = (label: string) => {
    if (label === "onDone") return "clip ends";
    if (label.startsWith("after ")) return `${label} s`;
    return label;
  };
  const rows = edges.filter((edge) => edge.from === "*").map(({ to, label }) => {
    const returnEdges = edges.filter((edge) => edge.from === to && edge.to === idle);
    const returns = returnEdges.map((edge) => condition(edge.label)).join(" / ");
    return `<li><code>${escape(label)}</code><span aria-hidden="true">→</span><strong>${escape(to)}</strong><span aria-hidden="true">→</span><span>${escape(idle)} <small>(${escape(returns)})</small></span></li>`;
  });
  return `<div class="cast-diagram" aria-label="Tillo's acting state diagram">
    <p>Start → <strong>${escape(idle)}</strong>. A trigger can lead to its state from any other state.</p>
    <ul>${rows.join("")}</ul>
  </div>`;
}

export function fillLessonCastHtml(html: string, repoRoot: string): string {
  const { diagrams, check }: { diagrams: Record<string, string>; check: string } =
    JSON.parse(readFileSync(join(repoRoot, EVIDENCE, "evidence.json"), "utf8"));
  const items = files.map((path) => {
    const size = sizeLabel(statSync(join(repoRoot, path)).size);
    const href = /\.(?:json|gif)$/.test(path) ? `../${path}` : `${REPO_URL}/blob/main/${path}`;
    return `<li><a href="${href}">${basename(path)}</a><span>${size}</span></li>`;
  });
  const { steps }: { steps: { at: number; click?: [number, number]; expect?: { states?: Record<string, string>; events?: string[] } }[] } =
    JSON.parse(readFileSync(join(repoRoot, TOUR), "utf8"));
  const retry = steps.findIndex((step) => step.expect?.states?.quiz === "retry");
  const clickStep = steps[retry - 1];
  if (!clickStep?.click) throw new Error("The tour no longer clicks before the retry assertion");
  const { at: clickedAt, click } = clickStep;
  const { at: checkedAt, expect: checked } = steps[retry];
  const states = Object.entries(checked?.states ?? {}).map(([id, state]) => `    "${id}": "${state}"`).join(",\n");
  const excerpt = [
    `{"at": ${clickedAt}, "click": [${click.join(", ")}]},`,
    `{"at": ${checkedAt}, "expect": {`,
    `  "states": {\n${states}\n  },`,
    `  "events": ${JSON.stringify(checked?.events)}`,
    "}}",
  ].join("\n");

  return html
    .replace("<!--@lesson-files-->", items.join("\n"))
    .replace("<!--@lesson-diagram-->", actingDiagram(diagrams.acting))
    .replace("<!--@lesson-mermaid-->", escape(Object.entries(diagrams).map(([layer, graph]) => `${layer}\n${graph}`).join("\n\n")))
    .replace("<!--@lesson-sim-->", escape(excerpt))
    .replace("<!--@lesson-check-->", escape(check));
}
