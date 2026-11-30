import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import {
  readWorkspaceFileUtf8,
  resolveWorkspacePath,
  WorkspacePathError,
  writeWorkspaceFile,
} from "./sandbox.ts";

export type CliRunner = (argv: string[], write: (s: string) => void) => Promise<number>;

export interface McpTextContent {
  type: "text";
  text: string;
}

export interface McpImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export type McpContent = McpTextContent | McpImageContent;

export interface McpToolResult {
  content: McpContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

const DOC_INPUT_PROPS = {
  file: {
    type: "string",
    description:
      "Path to a .wisp.json file inside the server working directory. Provide either `file` or `doc`.",
  },
  doc: {
    oneOf: [{ type: "object" }, { type: "string" }],
    description:
      "Inline Wisp document as a JSON object or JSON string. Provide either `doc` or `file`.",
  },
} as const;

const STATE_AND_INPUT_PROPS = {
  states: {
    type: "object",
    additionalProperties: { type: "string" },
    description: 'Force state-machine layers before evaluating, e.g. {"mood": "happy"}.',
  },
  set: {
    type: "object",
    additionalProperties: { oneOf: [{ type: "number" }, { type: "boolean" }, { type: "string" }] },
    description: 'Set input values before evaluating, e.g. {"energy": 0.8, "awake": true, "title": "Hello"}.',
  },
  pointer: {
    type: "array",
    items: { type: "number" },
    minItems: 2,
    maxItems: 2,
    description: "Artboard pointer coordinates [x, y] to move the pointer to before evaluating.",
  },
  t: {
    type: "number",
    description: "Simulation time in seconds to advance to (stepped at 60 Hz).",
  },
  seed: {
    type: "number",
    description: "Deterministic RNG seed (default 1).",
  },
} as const;

export const WISP_TOOLS: Tool[] = [
  {
    name: "wisp_skill",
    description:
      "Return the complete Wisp authoring guide (skills/wisp/SKILL.md), covering document structure, keyframes, springs, pointer bindings, state machines, common pitfalls, and the craft loop. Call this first when authoring or revising a Wisp animation so your JSON follows current spec conventions.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "wisp_schema",
    description:
      "Query the machine-readable Wisp authoring schema for node types, clips, poses, bindings, state-machine fields, easings, expression functions/names, and diagnostic codes. Filter by a specific type name, a free-text search term, or animatable properties only so you never have to guess property names or ranges.",
    inputSchema: {
      type: "object",
      properties: {
        type: {
          type: "string",
          description: 'Optional schema type name to inspect (e.g. "path", "binding", "clip", "transition").',
        },
        search: {
          type: "string",
          description: "Optional substring search across type names, property keys, and notes.",
        },
        animatable: {
          type: "boolean",
          description: "If true, return only properties that can be animated by tracks, poses, or bindings.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wisp_validate",
    description:
      "Validate a Wisp document (passed as a workspace file path or inline JSON) for schema and semantic errors (E1xx diagnostics with JSON-pointer paths and fix hints). Run this after every edit before rendering or simulating.",
    inputSchema: {
      type: "object",
      properties: {
        ...DOC_INPUT_PROPS,
      },
      additionalProperties: false,
    },
  },
  {
    name: "wisp_lint",
    description:
      "Run motion-quality and visibility lints (L2xx warnings, including invisible/unrendered geometry checks) on a Wisp document provided as a workspace file path or inline JSON. Use this to catch un-sprung pointer bindings, harsh jumps, unused clips, or shapes that emit no visible pixels.",
    inputSchema: {
      type: "object",
      properties: {
        ...DOC_INPUT_PROPS,
      },
      additionalProperties: false,
    },
  },
  {
    name: "wisp_inspect",
    description:
      "Evaluate a Wisp document (file path or inline JSON) at an optional time, forced layer states, input values, and pointer position, returning the full node hierarchy, world bounds, world origins, drawn op counts, rest vs effective property values, settled/awake state, and exact layer/binding driver attribution.",
    inputSchema: {
      type: "object",
      properties: {
        ...DOC_INPUT_PROPS,
        ...STATE_AND_INPUT_PROPS,
        whyAwake: {
          type: "boolean",
          description: "If true, return only the rest status (`settled` and `awake` reasons) at the requested time.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wisp_describe",
    description:
      "Generate a plain-language summary of a Wisp document (file path or inline JSON) including artboard size, inputs, listeners, pointer/expression bindings, clips, and Mermaid stateDiagram-v2 diagrams for every state-machine layer.",
    inputSchema: {
      type: "object",
      properties: {
        ...DOC_INPUT_PROPS,
      },
      additionalProperties: false,
    },
  },
  {
    name: "wisp_render",
    description:
      "Render a single frame of a Wisp document (file path or inline JSON) at an optional time, forced layer states, inputs, pointer coordinates, and scale, returning the PNG directly as image content so you can visually inspect your animation. Optionally save the PNG to a workspace path (`out`) and/or pixel-compare against a baseline PNG (`compare`, `tolerance`).",
    inputSchema: {
      type: "object",
      properties: {
        ...DOC_INPUT_PROPS,
        ...STATE_AND_INPUT_PROPS,
        scale: {
          type: "number",
          description: "Raster scale multiplier (default 1).",
        },
        out: {
          type: "string",
          description: "Optional output PNG path inside the workspace. If omitted, the image is still returned inline.",
        },
        compare: {
          type: "string",
          description: "Optional baseline PNG path inside the workspace to pixel-diff against.",
        },
        tolerance: {
          type: "number",
          description: "Maximum allowed differing pixel ratio (0..1, default 0.01) when `compare` is provided.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wisp_sheet",
    description:
      "Render a labeled contact sheet PNG of a Wisp document (file path or inline JSON) across a single clip (`clip`), all state-machine states (`states: true`), or one state-machine layer (`layer`), returning the PNG directly as image content so you can verify silhouettes, timing, and transitions at a glance.",
    inputSchema: {
      type: "object",
      properties: {
        ...DOC_INPUT_PROPS,
        clip: {
          type: "string",
          description: "Sample evenly across this clip's duration. Specify one of `clip`, `states`, or `layer`.",
        },
        states: {
          type: "boolean",
          description: "If true, sample frames for every state in every layer. Specify one of `clip`, `states`, or `layer`.",
        },
        layer: {
          type: "string",
          description: "Sample frames for every state in this named layer. Specify one of `clip`, `states`, or `layer`.",
        },
        component: {
          type: "string",
          description: "Render a single component definition on its own, with `set` addressing the component's inputs (SPEC §21).",
        },
        frames: {
          type: "number",
          description: "Number of frames to sample per clip or state (default 5).",
        },
        cols: {
          type: "number",
          description: "Number of columns in the contact sheet grid.",
        },
        scale: {
          type: "number",
          description: "Raster scale multiplier for each tile.",
        },
        set: STATE_AND_INPUT_PROPS.set,
        pointer: STATE_AND_INPUT_PROPS.pointer,
        seed: STATE_AND_INPUT_PROPS.seed,
        out: {
          type: "string",
          description: "Optional output PNG path inside the workspace. If omitted, the sheet image is still returned inline.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wisp_sim",
    description:
      "Run a deterministic 60 Hz simulation script (passed inline or as a workspace file path) against a Wisp document (file path or inline JSON), verifying state, value, drawn/notDrawn, bounds, and event expectations plus optional frame-to-frame motion continuity checks (`checkContinuity`). Returns the state/event trace, any failed expectations or continuity warnings, and final states.",
    inputSchema: {
      type: "object",
      properties: {
        ...DOC_INPUT_PROPS,
        scriptFile: {
          type: "string",
          description: "Path to a .sim.json script file inside the workspace. Provide either `scriptFile` or `script`.",
        },
        script: {
          oneOf: [{ type: "object" }, { type: "string" }],
          description:
            "Inline simulation script JSON object or string (`{ seed?, until?, steps: [{ at, pointer?, down?, up?, click?, set?, fire?, expect? }] }`). Provide either `script` or `scriptFile`.",
        },
        checkContinuity: {
          type: "boolean",
          description: "If true, flag large single-frame jumps (L210) across animated properties.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wisp_new",
    description:
      "Scaffold a valid starter Wisp animation document (`<name>.wisp.json` or a custom `out` path inside the workspace) with an artboard, sample ellipse node, looping clip, and state machine so you can start iterating immediately.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: 'Document name (used for the document `name` field and default filename `<name>.wisp.json`).',
        },
        out: {
          type: "string",
          description: "Optional output path inside the workspace (defaults to `<name>.wisp.json`).",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "wisp_import_svg",
    description:
      "Convert an SVG file inside the workspace (or inline SVG XML markup) into a Wisp JSON document, preserving groups, paths, shapes, transforms, fills, strokes, and gradients while reporting any dropped unsupported SVG features as warnings. Writes to `out` inside the workspace (or returns the generated document inline if `out` is omitted).",
    inputSchema: {
      type: "object",
      properties: {
        file: {
          type: "string",
          description: "Path to an input .svg file inside the workspace. Provide either `file` or `svg`.",
        },
        svg: {
          type: "string",
          description: "Inline SVG XML string. Provide either `svg` or `file`.",
        },
        name: {
          type: "string",
          description: "Optional document name when using inline `svg` (defaults to `imported`).",
        },
        out: {
          type: "string",
          description: "Optional output .wisp.json path inside the workspace. If omitted, the converted document is returned in the response.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wisp_export_html",
    description:
      "Export a Wisp document (file path or inline JSON) as a single self-contained interactive HTML file inside the workspace with the standalone Wisp web runtime and document inlined, window pointer tracking enabled, play/pause and trigger controls, and prefers-reduced-motion support.",
    inputSchema: {
      type: "object",
      properties: {
        ...DOC_INPUT_PROPS,
        html: {
          type: "string",
          description: "Output HTML file path inside the workspace (e.g. `out/demo.html`).",
        },
      },
      required: ["html"],
      additionalProperties: false,
    },
  },
  {
    name: "wisp_record",
    description:
      "Deterministically simulate a Wisp document (file path or inline JSON) using a simulation script (inline or workspace file path), rasterize every frame, and encode an `.mp4`, `.gif`, or `.webm` video to `out` inside the workspace via ffmpeg (routed through Baton's encode lane when available). Supports `--scale`, `--fps` (30 or 60), and an optional visible cursor overlay (`showPointer`).",
    inputSchema: {
      type: "object",
      properties: {
        ...DOC_INPUT_PROPS,
        scriptFile: {
          type: "string",
          description: "Path to a .sim.json script file inside the workspace. Provide either `scriptFile` or `script`.",
        },
        script: {
          oneOf: [{ type: "object" }, { type: "string" }],
          description: "Inline simulation script JSON object or string. Provide either `script` or `scriptFile`.",
        },
        out: {
          type: "string",
          description: "Output video path inside the workspace ending in `.mp4`, `.gif`, or `.webm`.",
        },
        scale: {
          type: "number",
          description: "Raster scale multiplier (default 1).",
        },
        fps: {
          type: "number",
          description: "Output framerate (e.g. 30 or 60; defaults to script fps or 60).",
        },
        showPointer: {
          type: "boolean",
          description: "If true, draw a visible pointer dot and click ring on top of rendered frames.",
        },
      },
      required: ["out"],
      additionalProperties: false,
    },
  },
];

function errorResult(message: string, code = "MCP_ERROR"): McpToolResult {
  const payload = { ok: false, error: { code, message } };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function jsonResult(payload: Record<string, unknown>, isError = false, extraContent: McpContent[] = []): McpToolResult {
  return {
    ...(isError ? { isError: true } : {}),
    content: [...extraContent, { type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function serializeInlineJson(value: unknown, label: string): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return JSON.stringify(value);
  throw new Error(`"${label}" must be a JSON object or JSON string.`);
}

function sanitizeSimScriptSnapshots(
  scriptText: string,
  rootDir: string,
  scratchDir: string,
): { text: string; snapshots: { scratchPath: string; userDest: string }[] } {
  const snapshots: { scratchPath: string; userDest: string }[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(scriptText);
  } catch {
    // Let the CLI report the exact E100 JSON syntax diagnostic.
    return { text: scriptText, snapshots };
  }
  if (!parsed || typeof parsed !== "object") return { text: scriptText, snapshots };
  const obj = parsed as { steps?: unknown[] };
  if (!Array.isArray(obj.steps)) return { text: scriptText, snapshots };

  let changed = false;
  let snapIdx = 0;
  const clonedSteps = obj.steps.map((step) => {
    if (!step || typeof step !== "object") return step;
    const s = step as Record<string, unknown>;
    if (typeof s.snapshot === "string") {
      // Pre-validate containment now; write to scratch during sim and flush via O_NOFOLLOW afterward
      resolveWorkspacePath(rootDir, s.snapshot);
      const scratchPath = join(scratchDir, `snap-${snapIdx++}.png`);
      snapshots.push({ scratchPath, userDest: s.snapshot });
      changed = true;
      return { ...s, snapshot: scratchPath };
    }
    return step;
  });
  return {
    text: changed ? JSON.stringify({ ...(parsed as Record<string, unknown>), steps: clonedSteps }) : scriptText,
    snapshots,
  };
}

function appendCommonArgs(argv: string[], args: Record<string, unknown>): void {
  if (args.states && typeof args.states === "object" && !Array.isArray(args.states)) {
    for (const [layer, state] of Object.entries(args.states as Record<string, unknown>)) {
      argv.push("--state", `${layer}=${String(state)}`);
    }
  }
  if (args.set && typeof args.set === "object" && !Array.isArray(args.set)) {
    for (const [k, v] of Object.entries(args.set as Record<string, unknown>)) {
      argv.push("--set", `${k}=${String(v)}`);
    }
  }
  if (Array.isArray(args.pointer) && args.pointer.length === 2) {
    argv.push("--pointer", `${Number(args.pointer[0])},${Number(args.pointer[1])}`);
  }
  if (typeof args.t === "number") argv.push("--t", String(args.t));
  if (typeof args.seed === "number") argv.push("--seed", String(args.seed));
}

async function execCliJson(
  runCli: CliRunner,
  argv: string[],
): Promise<{ code: number; payload: Record<string, unknown> }> {
  const lines: string[] = [];
  const code = await runCli([...argv, "--json"], (line) => lines.push(line));
  const raw = lines.join("\n").trim();
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return { code, payload: parsed };
  } catch {
    return {
      code,
      payload: { ok: code === 0, output: raw },
    };
  }
}

export async function callWispTool(
  name: string,
  rawArgs: Record<string, unknown> | undefined,
  rootDir: string,
  runCli: CliRunner,
): Promise<McpToolResult> {
  const args = rawArgs ?? {};
  let scratchDir: string | null = null;
  const ensureScratch = (): string => {
    if (!scratchDir) scratchDir = mkdtempSync(join(tmpdir(), "wisp-mcp-"));
    return scratchDir;
  };

  const resolveDocArg = (): string => {
    const hasFile = typeof args.file === "string" && args.file.length > 0;
    const hasDoc = args.doc !== undefined;
    if (hasFile && hasDoc) throw new Error('Provide either "file" or "doc", not both.');
    if (!hasFile && !hasDoc) throw new Error('Provide either "file" (workspace path) or "doc" (inline JSON).');
    const text = hasFile
      ? readWorkspaceFileUtf8(rootDir, args.file as string).text
      : serializeInlineJson(args.doc, "doc");
    const p = join(ensureScratch(), "doc.wisp.json");
    writeFileSync(p, text, "utf8");
    return p;
  };

  const resolveScriptArg = (): {
    path: string;
    snapshots: { scratchPath: string; userDest: string }[];
  } => {
    const hasFile = typeof args.scriptFile === "string" && args.scriptFile.length > 0;
    const hasInline = args.script !== undefined;
    if (hasFile && hasInline) throw new Error('Provide either "scriptFile" or "script", not both.');
    if (!hasFile && !hasInline) throw new Error('Provide either "scriptFile" (workspace path) or "script" (inline JSON).');
    // Always consume the exact bytes read via O_NOFOLLOW (no check-then-open race)
    const rawText = hasFile
      ? readWorkspaceFileUtf8(rootDir, args.scriptFile as string).text
      : serializeInlineJson(args.script, "script");
    const scratch = ensureScratch();
    const { text: safeText, snapshots } = sanitizeSimScriptSnapshots(rawText, rootDir, scratch);
    const p = join(scratch, "script.sim.json");
    writeFileSync(p, safeText, "utf8");
    return { path: p, snapshots };
  };

  try {
    switch (name) {
      case "wisp_skill": {
        const { code, payload } = await execCliJson(runCli, ["skill"]);
        if (code !== 0) return jsonResult(payload, true);
        const text = typeof payload.skill === "string" ? payload.skill : JSON.stringify(payload, null, 2);
        return {
          content: [{ type: "text", text }],
          structuredContent: payload,
        };
      }

      case "wisp_schema": {
        const argv = ["schema"];
        if (typeof args.type === "string" && args.type.length > 0) argv.push(args.type);
        if (typeof args.search === "string" && args.search.length > 0) argv.push("--search", args.search);
        if (args.animatable === true) argv.push("--animatable");
        const { code, payload } = await execCliJson(runCli, argv);
        return jsonResult(payload, code !== 0);
      }

      case "wisp_validate": {
        const docPath = resolveDocArg();
        const { code, payload } = await execCliJson(runCli, ["validate", docPath]);
        return jsonResult(payload, code !== 0);
      }

      case "wisp_lint": {
        const docPath = resolveDocArg();
        const { code, payload } = await execCliJson(runCli, ["lint", docPath]);
        return jsonResult(payload, code !== 0);
      }

      case "wisp_inspect": {
        const docPath = resolveDocArg();
        const argv = ["inspect", docPath];
        appendCommonArgs(argv, args);
        if (args.whyAwake === true) argv.push("--why-awake");
        const { code, payload } = await execCliJson(runCli, argv);
        return jsonResult(payload, code !== 0);
      }

      case "wisp_describe": {
        const docPath = resolveDocArg();
        const { code, payload } = await execCliJson(runCli, ["describe", docPath]);
        return jsonResult(payload, code !== 0);
      }

      case "wisp_render": {
        const docPath = resolveDocArg();
        const userOutArg = typeof args.out === "string" && args.out.length > 0 ? args.out : null;
        if (userOutArg) resolveWorkspacePath(rootDir, userOutArg);
        const scratchOut = join(ensureScratch(), "render.png");
        const argv = ["render", docPath, "-o", scratchOut];
        appendCommonArgs(argv, args);
        if (typeof args.scale === "number") argv.push("--scale", String(args.scale));
        if (typeof args.compare === "string" && args.compare.length > 0) {
          argv.push("--compare", resolveWorkspacePath(rootDir, args.compare));
        }
        if (typeof args.tolerance === "number") argv.push("--tolerance", String(args.tolerance));

        const { code, payload } = await execCliJson(runCli, argv);
        const hasPng = code === 0 || (payload.compare !== undefined && payload.width !== undefined);
        const content: McpContent[] = [];
        if (hasPng) {
          const pngBytes = readFileSync(scratchOut);
          if (userOutArg) {
            payload.output = writeWorkspaceFile(rootDir, userOutArg, pngBytes);
          } else {
            delete payload.output;
          }
          content.push({ type: "image", data: pngBytes.toString("base64"), mimeType: "image/png" });
        } else if (!userOutArg) {
          delete payload.output;
        }
        return jsonResult(payload, code !== 0, content);
      }

      case "wisp_sheet": {
        const docPath = resolveDocArg();
        const userOutArg = typeof args.out === "string" && args.out.length > 0 ? args.out : null;
        if (userOutArg) resolveWorkspacePath(rootDir, userOutArg);
        const scratchOut = join(ensureScratch(), "sheet.png");
        const argv = ["sheet", docPath, "-o", scratchOut];
        if (typeof args.clip === "string" && args.clip.length > 0) argv.push("--clip", args.clip);
        if (args.states === true) argv.push("--states");
        if (typeof args.layer === "string" && args.layer.length > 0) argv.push("--layer", args.layer);
        if (typeof args.component === "string" && args.component.length > 0) argv.push("--component", args.component);
        if (typeof args.frames === "number") argv.push("--frames", String(args.frames));
        if (typeof args.cols === "number") argv.push("--cols", String(args.cols));
        if (typeof args.scale === "number") argv.push("--scale", String(args.scale));
        appendCommonArgs(argv, { set: args.set, pointer: args.pointer, seed: args.seed });

        const { code, payload } = await execCliJson(runCli, argv);
        if (code !== 0) {
          if (!userOutArg) delete payload.output;
          return jsonResult(payload, true);
        }
        const pngBytes = readFileSync(scratchOut);
        if (userOutArg) {
          payload.output = writeWorkspaceFile(rootDir, userOutArg, pngBytes);
        } else {
          delete payload.output;
        }
        return jsonResult(payload, false, [{ type: "image", data: pngBytes.toString("base64"), mimeType: "image/png" }]);
      }

      case "wisp_sim": {
        const docPath = resolveDocArg();
        const { path: scriptPath, snapshots } = resolveScriptArg();
        const argv = ["sim", docPath, "--script", scriptPath];
        if (args.checkContinuity === true) argv.push("--check-continuity");
        const { code, payload } = await execCliJson(runCli, argv);
        for (const snap of snapshots) {
          try {
            const bytes = readFileSync(snap.scratchPath);
            writeWorkspaceFile(rootDir, snap.userDest, bytes);
          } catch (err) {
            if (err instanceof WorkspacePathError) throw err;
          }
        }
        return jsonResult(payload, code !== 0);
      }

      case "wisp_new": {
        if (typeof args.name !== "string" || args.name.trim().length === 0) {
          return errorResult('wisp_new requires a non-empty "name".', "USAGE");
        }
        const safeName = basename(args.name.trim());
        const outTarget = typeof args.out === "string" && args.out.length > 0
          ? args.out
          : `${safeName}.wisp.json`;
        resolveWorkspacePath(rootDir, outTarget);
        const scratchOut = join(ensureScratch(), "new.wisp.json");
        const { code, payload } = await execCliJson(runCli, ["new", safeName, "-o", scratchOut]);
        if (code !== 0) return jsonResult(payload, true);
        payload.output = writeWorkspaceFile(rootDir, outTarget, readFileSync(scratchOut), { exclusive: true });
        return jsonResult(payload, false);
      }

      case "wisp_import_svg": {
        const hasFile = typeof args.file === "string" && args.file.length > 0;
        const hasSvg = typeof args.svg === "string" && args.svg.length > 0;
        if (hasFile && hasSvg) return errorResult('Provide either "file" or "svg", not both.', "USAGE");
        if (!hasFile && !hasSvg) return errorResult('Provide either "file" (workspace .svg path) or "svg" (inline SVG string).', "USAGE");

        const base = hasFile
          ? basename(args.file as string).replace(/\.svg$/i, "")
          : typeof args.name === "string" && args.name.trim()
            ? basename(args.name.trim()).replace(/\.svg$/i, "")
            : "imported";
        const svgText = hasFile
          ? readWorkspaceFileUtf8(rootDir, args.file as string).text
          : (args.svg as string);
        const svgPath = join(ensureScratch(), `${base}.svg`);
        writeFileSync(svgPath, svgText, "utf8");

        const userOutArg = typeof args.out === "string" && args.out.length > 0 ? args.out : null;
        if (userOutArg) resolveWorkspacePath(rootDir, userOutArg);
        const scratchOut = join(ensureScratch(), "imported.wisp.json");
        const { code, payload } = await execCliJson(runCli, ["import-svg", svgPath, "-o", scratchOut]);
        if (code !== 0) return jsonResult(payload, true);
        const jsonText = readFileSync(scratchOut, "utf8");
        if (userOutArg) {
          payload.output = writeWorkspaceFile(rootDir, userOutArg, jsonText);
        } else {
          delete payload.output;
          payload.doc = JSON.parse(jsonText);
        }
        return jsonResult(payload, false);
      }

      case "wisp_export_html": {
        if (typeof args.html !== "string" || args.html.trim().length === 0) {
          return errorResult('wisp_export_html requires "html" (output file path inside the workspace).', "USAGE");
        }
        const docPath = resolveDocArg();
        resolveWorkspacePath(rootDir, args.html);
        const scratchOut = join(ensureScratch(), "export.html");
        const { code, payload } = await execCliJson(runCli, ["export", docPath, "--html", scratchOut]);
        if (code !== 0) return jsonResult(payload, true);
        payload.output = writeWorkspaceFile(rootDir, args.html, readFileSync(scratchOut));
        return jsonResult(payload, false);
      }

      case "wisp_record": {
        if (typeof args.out !== "string" || args.out.trim().length === 0) {
          return errorResult('wisp_record requires "out" (.mp4, .gif, or .webm path inside the workspace).', "USAGE");
        }
        const docPath = resolveDocArg();
        const { path: scriptPath } = resolveScriptArg();
        resolveWorkspacePath(rootDir, args.out);
        const ext = extname(args.out).toLowerCase();
        if (![".mp4", ".gif", ".webm"].includes(ext)) {
          return errorResult(`Unsupported recording extension "${ext || "(none)"}". Use .mp4, .gif, or .webm.`, "USAGE");
        }
        const scratchOut = join(ensureScratch(), `record${ext}`);
        const argv = ["record", docPath, "--script", scriptPath, "-o", scratchOut];
        if (typeof args.scale === "number") argv.push("--scale", String(args.scale));
        if (typeof args.fps === "number") argv.push("--fps", String(args.fps));
        if (args.showPointer === true) argv.push("--show-pointer");
        const { code, payload } = await execCliJson(runCli, argv);
        if (code !== 0) return jsonResult(payload, true);
        payload.output = writeWorkspaceFile(rootDir, args.out, readFileSync(scratchOut));
        return jsonResult(payload, false);
      }

      default:
        return errorResult(`Unknown tool "${name}".`, "UNKNOWN_TOOL");
    }
  } catch (err) {
    if (err instanceof WorkspacePathError) {
      return errorResult(err.message, "PATH_OUTSIDE_WORKSPACE");
    }
    return errorResult((err as Error)?.message ?? String(err), "MCP_ERROR");
  } finally {
    if (scratchDir) {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  }
}
