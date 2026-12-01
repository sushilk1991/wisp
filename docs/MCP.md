# Wisp MCP Server (`wisp mcp`)

`wisp mcp` exposes Wisp's authoring, visual-inspection, simulation, and export loop over the **Model Context Protocol (MCP)** using stdio transport. An agent without shell access (such as a desktop chat app) can learn the format, author a `.wisp.json` animation, **see rendered frames and contact sheets directly as PNG image content**, prove behavior with deterministic simulations, and export a standalone HTML file or video.

Unlike editor-bound MCP servers with dozens of granular UI commands, Wisp's server ships **18 focused tools** backed directly by the Wisp CLI and engine — every CLI capability an agent needs, including `wisp_check`, the whole verification rule in one call.

## Starting the Server

```sh
# With nothing installed (the package is `wisp-anim`; `wisp` on npm is a different project)
npx -y wisp-anim mcp
# From a checkout of this repository
./bin/wisp.mjs mcp
# or from anywhere, with the full path
node /path/to/wisp/bin/wisp.mjs mcp
```

### Workspace Sandbox

All file reads and writes performed by `wisp mcp` are strictly restricted to the **working directory** the server was started in. Relative traversals (`../`) and symlinks resolving outside that directory are rejected with `PATH_OUTSIDE_WORKSPACE`.

If a client has no local files at all, `wisp_check`, `wisp_validate`, `wisp_lint`, `wisp_inspect`, `wisp_describe`, `wisp_render`, `wisp_sheet`, `wisp_sim`, `wisp_typegen`, `wisp_diff`, `wisp_import_svg`, `wisp_export_html`, and `wisp_record` all accept **inline JSON** (or inline SVG) directly.

---

## Client Configuration

Without a checkout, use `npx` as the command and `-y wisp-anim mcp` as its arguments in any of the forms below, for example `claude mcp add wisp -- npx -y wisp-anim mcp`. With a checkout, replace `/absolute/path/to/wisp` with its path. Either way, set the working directory (`cwd`) to the project folder the agent should access.

### Claude Code

Register via the CLI:

```sh
claude mcp add wisp -- node /absolute/path/to/wisp/bin/wisp.mjs mcp
```

Or check a project-scoped `.mcp.json` into your repository:

```json
{
  "mcpServers": {
    "wisp": {
      "command": "node",
      "args": ["/absolute/path/to/wisp/bin/wisp.mjs", "mcp"]
    }
  }
}
```

### Codex

Register via the CLI:

```sh
codex mcp add wisp -- node /absolute/path/to/wisp/bin/wisp.mjs mcp
```

Or add to `~/.codex/config.toml`:

```toml
[mcp_servers.wisp]
command = "node"
args = ["/absolute/path/to/wisp/bin/wisp.mjs", "mcp"]
```

### Desktop Clients (Claude Desktop, Cursor, Windsurf)

Add `wisp` to your client's MCP JSON configuration (for example `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "wisp": {
      "command": "node",
      "args": ["/absolute/path/to/wisp/bin/wisp.mjs", "mcp"],
      "cwd": "/absolute/path/to/your-project"
    }
  }
}
```

---

## Tool Reference (18 Tools)

Every tool returns structured JSON metadata in text/structured content; `wisp_render` and `wisp_sheet` also return native MCP `image` (`image/png`) content so multimodal models can inspect their output directly.

| Tool | Purpose | Key Inputs | Output |
| --- | --- | --- | --- |
| `wisp_skill` | Read the Wisp authoring guide (`skills/wisp/SKILL.md`), or with `topic` one of the longer documents: `authoring`, `cookbook`, `format`, `spec`, `rigging` (bones, skins and ik). | `topic?` | Markdown text |
| `wisp_schema` | Query node/clip/binding/machine schema, easings, expressions, and error codes. | `type?`, `search?`, `animatable?` | Structured schema JSON |
| `wisp_check` | The whole rule: validate, lint, every sim script that belongs to the document with the continuity check, and optionally a states sheet. Scripts beside a workspace `file` are found automatically. | `file` or `doc`, `scriptFiles?` or `script?`, `sheet?`, `sheetOut?`, `strict?` | `{ ok, validate, lint, sim, sheet?, diagnostics, summary }` (+ **PNG image** with `sheet`) |
| `wisp_validate` | Check a document for schema and semantic errors (`E1xx`). | `file` or `doc` (inline JSON) | `{ ok, diagnostics }` |
| `wisp_lint` | Run motion-quality and visibility lints (`L2xx`, including invisible geometry `L214`). | `file` or `doc` | `{ ok, diagnostics }` |
| `wisp_inspect` | Evaluate node tree, world bounds, drawn counts, effective values, and property drivers. On a rig: every bone, skin and constraint, and for each `ik` how far its target is, how far the limb reaches and why the tip is or is not on it. `skin` returns one skinned path's weights. | `file` or `doc`, `states?`, `set?`, `pointer?`, `t?`, `seed?`, `skin?` | Structured inspection tree |
| `wisp_describe` | Produce a plain-language summary and Mermaid `stateDiagram-v2` diagrams. | `file` or `doc` | `{ summary, diagrams }` |
| `wisp_render` | Render one frame and return the PNG inline (plus optional pixel diff vs baseline). | `file` or `doc`, `t?`, `states?`, `set?`, `pointer?`, `scale?`, `seed?`, `out?`, `compare?`, `tolerance?`, `bones?` (draw the skeleton and `ik` targets over the picture) | **PNG image** + metadata (`output`, `width`, `height`, `states`, `compare`) |
| `wisp_sheet` | Render a labeled contact sheet across a clip, all states, or one layer. | `file` or `doc`, one of `clip` \| `states: true` \| `layer`, `frames?`, `cols?`, `scale?`, `set?`, `pointer?`, `seed?`, `out?`, `bones?` | **PNG image** + frame labels & dimensions |
| `wisp_sim` | Run a deterministic 60 Hz simulation script and verify expectations / continuity. | `file` or `doc`, `scriptFile` or `script` (inline JSON), `checkContinuity?` | `{ ok, trace, diagnostics, states, time }` |
| `wisp_new` | Scaffold a working document and its sim script (`<name>.sim.json`) so `wisp_check` passes from the start. With `kind` (`character`, `icon`, `scene`) it writes a finished-looking starter in a `palette` (`fresh`, `calm`, `warm`, `berry`, `night`); `wisp_check` and `wisp_lint` then report `STARTER` until its subject is redrawn, and `strict` fails on it. | `name`, `out?`, `kind?`, `palette?` | `{ ok, output, script, kind?, palette?, hint? }` |
| `wisp_import_svg` | Convert an SVG file or inline SVG string into a `.wisp.json` document. | `file` or `svg`, `name?`, `out?` | `{ ok, nodes, warnings, output? \| doc? }` |
| `wisp_export_html` | Export a self-contained interactive HTML file with the IIFE runtime embedded (29.7 KB when Brotli-compressed in the docs audit). | `file` or `doc`, `html` | `{ ok, output, bytes, docName }` |
| `wisp_record` | Simulate deterministically and encode `.mp4`, `.gif`, or `.webm` via `ffmpeg`. | `file` or `doc`, `scriptFile` or `script`, `out`, `scale?`, `fps?`, `showPointer?` | `{ ok, output, frames, fps, width, height, duration }` |
| `wisp_typegen` | TypeScript host contract: inputs, triggers, layers, states, events, component types. | `file` or `doc`, `out?` | `{ ok, declarations, output? }` |
| `wisp_diff` | Semantic diff of two documents; optionally a sheet of the states whose pixels changed. A difference is `ok: false`, not a tool error. | `a` or `docA`, `b` or `docB`, `render?`, `out?`, `scale?` | `{ ok, changes, renderedChanged? }` (+ **PNG image** with `render`) |
| `wisp_font_embed` | Subset a workspace font into a workspace document's `fonts`, editing it in place. | `file`, `name`, `fontFile`, `chars?`, `range?` | `{ ok, output, bytes, glyphs }` |
| `wisp_text` | Bake a string into glyph outlines as a `group` of `path` nodes. | `text`, `fontFile`, `size`, `id?`, `fill?`, `align?`, `x?`, `y?`, `letterSpacing?`, `singlePath?` | `{ ok, node }` |

## Recommended Agent Loop

1. Call `wisp_skill` once (its quick start is enough for a first document); use `wisp_schema` before guessing a key.
2. Start from `wisp_new` (a document and its sim script), or draft your own `.wisp.json` and a `.sim.json` beside it.
3. After every edit, call `wisp_check` with `sheet: true`: it validates, lints, runs every sim script with the continuity check, and returns the states sheet as an image. **Look at the image** — joints attached, states distinct, nothing clipped.
4. Use `wisp_render`, `wisp_sheet --layer`, `wisp_inspect` and `wisp_sim` for a closer look at one part.
5. Hand over a playable artifact via `wisp_export_html`, a video via `wisp_record`, and the host contract via `wisp_typegen`.

## Companion CLI Commands

- **Live preview in Wisp Studio:** `wisp dev path/to/anim.wisp.json [--port 5173]` opens Studio on that document with instant live reload on save.
- **Install the authoring skill locally:** `wisp install-skill [--dir ~/.agents/skills/wisp]` previews what files would be copied (dry-run by default); pass `--yes` to write.
