# Wisp — instructions for agents working in this repo

Wisp is an agent-first interactive animation system: vector art, timeline clips, a layered state machine
and pointer interactivity in one JSON document (`*.wisp.json`), played by a small deterministic runtime.

**Load [`skills/wisp/SKILL.md`](skills/wisp/SKILL.md) first** — it is the authoring guide and it is also
printed by `pnpm wisp skill`. Read it before writing or editing any document.

## Where things are

| Path | What |
|---|---|
| `docs/SPEC.md` | normative semantics (Wisp format 0.1 · spec revision 0.3.0). Read this before arguing with a test. |
| `src/core/types.ts` | normative type contract; the spec and this file must agree. |
| `src/core/` | the engine: `parse`, `lint`, `createInstance` (`src/core/index.ts`). |
| `docs/FORMAT.md` | field-by-field reference generated from `types.ts`. |
| `docs/AUTHORING.md` | the long-form workflow: rigs, layers, springs, debugging. |
| `docs/COOKBOOK.md` | 16 small complete documents + sim scripts, one idea each. |
| `examples/` | `hello/`, `embed/`, `baby/` and `mochi/` (flagship scenes), `ui-kit/` (9 UI controls), `cookbook/` (16 recipes) and `proof/` (fresh-agent authoring proofs). |
| `test/core/` | the engine's own unit tests. |
| `test/conformance/` | black-box spec conformance tests (independent of `test/core`, on purpose). |
| `skills/wisp/SKILL.md` | the authoring guide agents load. |
| `skills/wisp/RIGGING.md` | bones, skins and ik: how to rig a limb that bends and a tail that follows (`wisp skill rigging`). |
| `bin/wisp.mjs` | the CLI entry point — run it directly (`./bin/wisp.mjs …`); `pnpm -s wisp …` also works. |

## Commands

Run the CLI directly (`./bin/wisp.mjs …`) so failures print only
Wisp diagnostics; `pnpm -s wisp …` is the quiet-wrapper alternative (`pnpm wisp` adds an
`ELIFECYCLE` line under every failing check).

```
./bin/wisp.mjs check <file> [--sheet out.png] [--script s.json]... [--strict] [--watch]
                                          # the whole rule below in one call: validate, lint, every sim
                                          # script beside the document or in sim/ (continuity on), a sheet
./bin/wisp.mjs validate <file>            # schema + semantic errors (E…)
./bin/wisp.mjs lint <file>                # motion-quality findings (L…)
./bin/wisp.mjs sim <file> --script <s.json> [--check-continuity] [--out dir] [--force] [--no-snapshots]
./bin/wisp.mjs sheet <file> -o out.png (--clip <name> | --states | --layer <name>) [--set name=value] [--pointer x,y] [--bones]
./bin/wisp.mjs render <file> -o out.png --t 0.8 [--pointer x,y] [--state layer=state] [--set name=value] [--bones]
./bin/wisp.mjs inspect <file> [--t s] [--pointer x,y] [--state layer=state] [--set name=value] [--skin pathId]
./bin/wisp.mjs describe <file>            # plain language + a Mermaid state diagram per layer
./bin/wisp.mjs schema [--search text]     # queryable authoring schema (keys, types, animatable)
./bin/wisp.mjs typegen <file> -o out.d.ts # TypeScript host contract for a document
./bin/wisp.mjs diff <a> <b> [-o diff.png] [--scale n]  # semantic diff (exit 1 when different)
./bin/wisp.mjs export <file> --html out.html
./bin/wisp.mjs record <file> --script <s.json> -o out.mp4|out.gif|out.webm
./bin/wisp.mjs import-svg <in.svg> -o <out.wisp.json>
./bin/wisp.mjs text "Hello" --font <f.ttf> --size 48 -o <out.json>  # bake text into glyph paths
./bin/wisp.mjs font embed <doc> --name ui --file f.ttf [--chars "…" | --from-doc]
./bin/wisp.mjs new <name> [--kind character|icon|scene] [--palette fresh|calm|warm|berry|night]
                                          # a working document and its sim script; --kind writes a
                                          # finished-looking starter whose subject you then redraw
./bin/wisp.mjs skill [authoring|cookbook|format|spec|rigging]  # print the authoring guide, or a longer document
./bin/wisp.mjs install-skill [--dir path] # install the skill for other agents (dry-run by default)
./bin/wisp.mjs dev <file> [--port n]
./bin/wisp.mjs mcp                        # Model Context Protocol server (stdio)
```

Every command accepts `--json` and prints one JSON object. Exit codes: 0 ok, 1 errors or failed
expectations, 2 usage. `bin/wisp.mjs` runs an ahead-of-time bundle (`dist/cli/`, built by
`pnpm install` or `pnpm build:cli`) and rebuilds it when a source is newer, so start-up is ~40 ms;
`WISP_CLI=tsx` runs the TypeScript sources instead.

Dev checks: `pnpm test` (all suites), `pnpm test:core`, `pnpm exec vitest run test/conformance`,
`pnpm typecheck`. `node bench/cli.mjs` measures every command's wall time.

## The rule

**A change is not done until all five hold.** `./bin/wisp.mjs check <file> --sheet out.png` runs the
first four and writes the sheet for the fifth:

1. `pnpm wisp validate <file>` reports no errors;
2. `pnpm wisp lint <file>` reports nothing you cannot justify in one sentence;
3. `pnpm wisp sim <file> --script <file>.sim.json` prints `sim ok`, with at least two `expect` steps;
4. `pnpm wisp sim … --check-continuity` reports no `L210` — a pop, i.e. a burst of one to three frames
   whose smallest change is both above the per-frame limit and more than 2.5× the frames just before
   and after it (SPEC §11). Fast but smooth motion passes; a deliberate *jump* may instead declare a
   `continuity` override with a `reason` in the script (SPEC §10);
5. you rendered a sheet and **looked at it** — joints attached, states visually distinct, nothing
   clipped. `wisp sheet --states`, `--layer` and `--clip` hold each state automatically, and so do
   `wisp render/inspect --state layer=state`; on a phone-sized document with many states sheet **one
   layer with the inputs it depends on** (`--layer habits --set page=1`), since a whole-document
   `--states` grid is scaled down to fit and shows no detail. Use `--set name=value` / `--pointer x,y`
   to inspect multi-layer input combinations, and pass `--no-snapshots` or `--force` when re-running
   sims with snapshots (prefer bare snapshot filenames inside the default `out/` dir).

Passing validation is not success. Passing validation without looking is how a document ships that
nobody has seen.

## Conventions

- One document is one file; keep ids semantic (`head`, `pupilL`, `armR`) and never renumber them.
- `description` is part of the deliverable: it says which inputs, triggers and pointer behaviour a host
  must wire.
- Ship the sim script next to the document. It is the only executable statement of intent.
- Do not edit `docs/SPEC.md` and `src/core/types.ts` separately; they are one contract.
- `test/conformance` is written from the spec only. If it disagrees with `test/core`, the spec decides
  which side is wrong — do not "harmonise" the two suites by relaxing the conformance test.
