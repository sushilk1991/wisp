# Wisp MCP Server (`wisp mcp`)

`wisp mcp` exposes Wisp's authoring, visual-inspection, simulation, and export loop over the **Model Context Protocol (MCP)** using stdio transport. An agent without shell access (such as a desktop chat app) can learn the format, author a `.wisp.json` animation, **see rendered frames and contact sheets directly as PNG image content**, prove behavior with deterministic simulations, and export a standalone HTML file or video.

Unlike editor-bound MCP servers with dozens of granular UI commands, Wisp's server ships **13 focused tools** backed directly by the Wisp CLI and engine.

## Starting the Server

```sh
# From a checkout of wisp/
npx wisp mcp
# or directly via the local binary
node /path/to/wisp/bin/wisp.mjs mcp
```

### Workspace Sandbox

All file reads and writes performed by `wisp mcp` are strictly restricted to the **working directory** the server was started in. Relative traversals (`../`) and symlinks resolving outside that directory are rejected with `PATH_OUTSIDE_WORKSPACE`.

If a client has no local files at all, `wisp_validate`, `wisp_lint`, `wisp_inspect`, `wisp_describe`, `wisp_render`, `wisp_sheet`, `wisp_sim`, `wisp_import_svg`, `wisp_export_html`, and `wisp_record` all accept **inline JSON** (or inline SVG) directly.

---

## Client Configuration

Replace `/absolute/path/to/wisp` with the path to your local `wisp` checkout (or use `npx -y wisp mcp` once published), and set the working directory (`cwd`) to the project folder the agent should access.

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

## Tool Reference (13 Tools)

Every tool returns structured JSON metadata in text/structured content; `wisp_render` and `wisp_sheet` also return native MCP `image` (`image/png`) content so multimodal models can inspect their output directly.

| Tool | Purpose | Key Inputs | Output |
| --- | --- | --- | --- |
| `wisp_skill` | Read the Wisp authoring guide (`skills/wisp/SKILL.md`). | *(none)* | Markdown guide text |
| `wisp_schema` | Query node/clip/binding/machine schema, easings, expressions, and error codes. | `type?`, `search?`, `animatable?` | Structured schema JSON |
| `wisp_validate` | Check a document for schema and semantic errors (`E1xx`). | `file` or `doc` (inline JSON) | `{ ok, diagnostics }` |
| `wisp_lint` | Run motion-quality and visibility lints (`L2xx`, including invisible geometry `L214`). | `file` or `doc` | `{ ok, diagnostics }` |
| `wisp_inspect` | Evaluate node tree, world bounds, drawn counts, effective values, and property drivers. | `file` or `doc`, `states?`, `set?`, `pointer?`, `t?`, `seed?` | Structured inspection tree |
| `wisp_describe` | Produce a plain-language summary and Mermaid `stateDiagram-v2` diagrams. | `file` or `doc` | `{ summary, diagrams }` |
| `wisp_render` | Render one frame and return the PNG inline (plus optional pixel diff vs baseline). | `file` or `doc`, `t?`, `states?`, `set?`, `pointer?`, `scale?`, `seed?`, `out?`, `compare?`, `tolerance?` | **PNG image** + metadata (`output`, `width`, `height`, `states`, `compare`) |
| `wisp_sheet` | Render a labeled contact sheet across a clip, all states, or one layer. | `file` or `doc`, one of `clip` \| `states: true` \| `layer`, `frames?`, `cols?`, `scale?`, `set?`, `pointer?`, `seed?`, `out?` | **PNG image** + frame labels & dimensions |
| `wisp_sim` | Run a deterministic 60 Hz simulation script and verify expectations / continuity. | `file` or `doc`, `scriptFile` or `script` (inline JSON), `checkContinuity?` | `{ ok, trace, diagnostics, states, time }` |
| `wisp_new` | Scaffold a minimal starter `.wisp.json` file in the workspace. | `name`, `out?` | `{ ok, output }` |
| `wisp_import_svg` | Convert an SVG file or inline SVG string into a `.wisp.json` document. | `file` or `svg`, `name?`, `out?` | `{ ok, nodes, warnings, output? \| doc? }` |
| `wisp_export_html` | Export a self-contained interactive HTML file with the IIFE runtime embedded (29.7 KB when Brotli-compressed in the docs audit). | `file` or `doc`, `html` | `{ ok, output, bytes, docName }` |
| `wisp_record` | Simulate deterministically and encode `.mp4`, `.gif`, or `.webm` via `ffmpeg`. | `file` or `doc`, `scriptFile` or `script`, `out`, `scale?`, `fps?`, `showPointer?` | `{ ok, output, frames, fps, width, height, duration }` |

## Recommended Agent Loop

1. Call `wisp_skill` once (or `wisp_schema` for specific properties).
2. Draft or edit a `.wisp.json` document and run `wisp_validate` + `wisp_lint`.
3. Call `wisp_sheet` (`states: true`) or `wisp_render` to visually inspect silhouettes, proportions, and poses via the returned PNG image.
4. Run `wisp_sim` with `checkContinuity: true` to prove state transitions, pointer tracking, and smooth motion.
5. Hand over a playable artifact via `wisp_export_html` or a video clip via `wisp_record`.

## Companion CLI Commands

- **Live preview in Wisp Studio:** `wisp dev path/to/anim.wisp.json [--port 5173]` opens Studio on that document with instant live reload on save.
- **Install the authoring skill locally:** `wisp install-skill [--dir ~/.agents/skills/wisp]` previews what files would be copied (dry-run by default); pass `--yes` to write.
