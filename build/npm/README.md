# Wisp

**Interactive animation, built by your AI agent.**

<p align="center">
  <img src="https://raw.githubusercontent.com/{{repository}}/main/docs/media/hero-baby.gif" width="480" alt="A cartoon baby follows the cursor, laughs when tapped and cries when the cursor leaves">
</p>

Tell your coding agent what you want to see move and it builds it: a mascot that reacts, onboarding
screens for your app, a like button, a loading state, a hero for your landing page. The whole animation
is one readable JSON file (vector art, timeline clips, a state machine and pointer interactivity), so an
agent can write it, test it from the command line and look at the frames until it is right.

- **Interactive, not just playback**: states, transitions, inputs your app sets, events it listens to.
- **Small**: the web player is about 40 kB over the wire (brotli) and stops drawing when nothing moves.
- **Checked**: `check` validates the file, lints the motion, runs its test scripts and renders a contact sheet.
- **Free and open source** (MIT). The same files play on the web, iOS and Android.

[See it running](https://sushilk1991.github.io/wisp/) · [Open Studio](https://sushilk1991.github.io/wisp/studio/) · [Source and examples](https://github.com/{{repository}})

## Start in three commands

```sh
npx {{name}} new hello                                # hello.wisp.json and its test script
npx {{name}} check hello.wisp.json --sheet hello.png  # validate, lint, simulate, draw every state
npx {{name}} export hello.wisp.json --html hello.html # one self-contained page you can open
```

For a starting point that already looks finished, add a kind: `npx {{name}} new buddy --kind character`
(or `--kind icon`, `--kind scene`).

Inside a project, install it once and the CLI is also available as `wisp`:

```sh
npm install {{name}}
npx wisp check hello.wisp.json --sheet hello.png
```

Use `npx {{name}}` when the package is not installed: `npx wisp` alone would fetch a different package
of that name from npm.

## Import Lottie

Download [Two Hearts](https://github.com/{{repository}}/blob/main/examples/lottie/two-hearts.lottie.json)
and convert it to editable Wisp shapes and clips.

```sh
npx {{name}} import-lottie two-hearts.lottie.json -o two-hearts.wisp.json --report two-hearts.import.json
npx {{name}} validate two-hearts.wisp.json
npx {{name}} render two-hearts.wisp.json -o two-hearts.png --t 0.5
```

For a dotLottie archive, pass the `.lottie` file as input and add `--animation <id>` to select an
animation from its manifest. The [import guide](https://github.com/{{repository}}/blob/main/docs/IMPORT-LOTTIE.md)
covers the supported features and source-located warnings.

## Teach your agent

```sh
npx {{name}} install-skill --yes   # copies the authoring guide into your agent's skills folder
npx {{name}} skill                 # or print it
```

Agents without a shell can use the Model Context Protocol server, which renders frames and contact sheets
as images the agent can see:

```json
{ "mcpServers": { "wisp": { "command": "npx", "args": ["-y", "{{name}}", "mcp"] } } }
```

## Put it on a page

From a CDN, no build step. The `<wisp-player>` element sizes itself to its box:

```html
<script src="https://cdn.jsdelivr.net/npm/{{name}}@{{version}}/dist/wisp.player.iife.min.js"></script>
<wisp-player src="hello.wisp.json" pointer="canvas" style="width:320px;height:200px"></wisp-player>
```

The same file is on unpkg at `https://unpkg.com/{{name}}@{{version}}/dist/wisp.player.iife.min.js`.

From a bundler:

```js
import { load } from "{{name}}/player";

const player = await load("/hello.wisp.json", document.querySelector("canvas"), { pointer: "canvas" });
player.on("*", (e) => console.log(e)); // the animation tells your app what happened
player.fire("boop");                   // and your app drives it: inputs with set(), triggers with fire()
```

In Node, or anywhere you supply the clock:

```js
import { parse, createInstance } from "{{name}}";

const { doc, diagnostics } = parse(json);
if (!doc) throw new Error(diagnostics.map((d) => d.message).join("\n"));
const wisp = createInstance(doc);
for (let i = 0; i < 120; i++) wisp.advance(1 / 60);
console.log(wisp.states());
```

## What is in the package

| Import | What |
|---|---|
| `{{name}}` | the engine: `parse`, `lint`, `createInstance` and the document types |
| `{{name}}/core` | the same engine under an explicit name |
| `{{name}}/player` | `load()` and the `<wisp-player>` element for browsers |
| `{{name}}/canvas` | drawing a display list onto any Canvas 2D context |
| `{{name}}/dist/wisp.player.min.js` | the browser player as one minified ES module |
| `{{name}}/dist/wisp.player.iife.min.js` | the same for a `<script>` tag (global `Wisp`) |

The CLI's commands (`check`, `validate`, `lint`, `sim`, `sheet`, `render`, `inspect`, `describe`, `diff`,
`export`, `record`, `typegen`, `schema`, `import-svg`, `text`, `font embed`, `dev`, `mcp`,
`install-skill`) are listed by `npx {{name}} --help`. `record` needs FFmpeg on the PATH.

Watch a file while your agent edits it: `npx {{name}} dev hello.wisp.json` opens Studio on it and picks
up every save.

The package also carries the agent skill (`skills/wisp/SKILL.md`); the spec, the format reference, the
authoring guide and the cookbook (`docs/`); fourteen small example documents (`examples/cookbook/`); and
a prebuilt Studio for `dev` (`studio-dist/`).

Node 20 or newer. Format 0.1, spec revision {{spec}}.
