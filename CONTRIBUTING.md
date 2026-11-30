# Contributing to Wisp

Thank you for looking. This is the first version, so the most useful things you can send are:

- **A bug report with the file that triggers it.** Attach the `.wisp.json` (and its `.sim.json` if it has
  one), say what you expected and what happened, and include the output of `wisp check <file>`.
- **A new example**: one document plus its sim script, small enough to read in a sitting.
- **A fix**, with a test that fails without it.

Open an issue first for anything larger than a fix, so we can agree on the shape before you write it.

## Setup

You need Node.js 22 or newer and pnpm. The native players also need a Rust toolchain; you can skip that
unless you are changing `crates/` or `platforms/`.

```sh
git clone https://github.com/sushilk1991/wisp.git
cd wisp
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
```

In a clone the command-line tool is `./bin/wisp.mjs`.

## What a change must pass

- `pnpm typecheck` and `pnpm test` are green.
- A new or edited document passes `./bin/wisp.mjs check <file> --sheet out.png`, and you have looked at
  the sheet: joints attached, states visibly different, nothing clipped. [AGENTS.md](AGENTS.md) has the
  full rule.
- `docs/SPEC.md` and `src/core/types.ts` are one contract. Change them together or not at all.
- `test/conformance` is written from the spec alone. If it disagrees with the engine, the spec decides
  which side is wrong; do not relax a conformance test to make the engine pass.
- The Rust core in `crates/` must keep passing the same conformance suite as the TypeScript engine.

Coding agents are welcome contributors. Point yours at [AGENTS.md](AGENTS.md) and
[`skills/wisp/SKILL.md`](skills/wisp/SKILL.md) first, and say in the pull request what it ran and what
you checked yourself.

## Pull requests

- Keep one pull request to one change, and say what you verified and how.
- CI runs on every pull request. The maintainer reviews and merges; nobody else can push to `main`.
- By contributing you agree that your contribution is released under the [MIT licence](LICENSE).

## Security

If you find a security problem, please do not open a public issue. Use GitHub's
[private vulnerability report](https://github.com/sushilk1991/wisp/security/advisories/new) instead.
