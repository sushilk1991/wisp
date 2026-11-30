# Releasing Wisp to npm

The npm package is built from this repository into `dist/npm/` by `pnpm build:npm`. Three facts to keep
in mind:

- **The name** is set in one place: `PACKAGE_NAME` at the top of `build/npm/build.mjs` (today
  `wisp-anim`; `wisp` on npm is an unrelated project). The npm README template, the install proof and
  both workflows read it from the built `dist/npm/package.json`.
- **The version** is `version` in the root `package.json`. It follows the spec revision in
  `docs/SPEC.md` (0.2.5 today). The root package is `private`, so `npm publish` from the repository root
  refuses; only `dist/npm` is ever published.
- **Nothing is published by merging.** `.github/workflows/release.yml` runs only on a `v*` tag or when
  started by hand, and a manual run defaults to a dry run.

## Order for the first release

1. **Confirm the name.** Until the package exists, anyone can register a free name, and every command
   that documents it would then run their code. So:
2. **Publish** (below). That claims the name.
3. **Only then** switch the repository docs and the landing page to the published commands: the README
   Quick start, the no-install lines in `AGENTS.md`, `skills/wisp/SKILL.md` and `docs/MCP.md`, and the
   site. Until step 2 they keep saying `./bin/wisp.mjs` from a clone.

## First release (0.2.5), from your machine

You need Node 20 or newer, pnpm, and an npm account with two-factor authentication on.

```sh
# 1. Sign in and check the name is still free
npm login
npm whoami
npm view wisp-anim              # "404 Not Found" means the name is free

# 2. A clean, tested build from main
git switch main && git pull
git status                      # nothing uncommitted
pnpm install --frozen-lockfile
pnpm typecheck
pnpm exec vitest run
pnpm build:npm
node build/npm/install-proof.mjs          # installs the tarball outside the repo with npm, pnpm and yarn

# 3. Look at exactly what would be published
cd dist/npm
npm pack --dry-run              # about 99 files, ~675 kB tarball, ~2.7 MB unpacked
npm publish --dry-run

# 4. Publish (npm asks for your 2FA code)
npm publish --access public
cd ../..

# 5. Tell the workflow which npm account is yours (once): repository Settings → Secrets and
#    variables → Actions → Variables → New variable, name NPM_OWNER, value: your npm username
#    (`npm whoami`). Or with the GitHub CLI:
gh variable set NPM_OWNER --body "$(npm whoami)"

# 6. Tag the commit you published
git tag -a v0.2.5 -m "wisp-anim 0.2.5"
git push origin v0.2.5
```

Pushing the tag starts `release.yml`. It runs CI, packs and proves the tarball, sees that 0.2.5 is
already on npm with `NPM_OWNER` among its maintainers, skips the npm step, and creates the GitHub release
`v0.2.5` with the tarball, the two player bundles and `SHA256SUMS.txt`, its notes taken from
`CHANGELOG.md`. Without `NPM_OWNER`, or if the version on npm belongs to someone else, it stops instead.

Before tagging, set the date of the `## 0.2.5` heading in `CHANGELOG.md` to the day you published.

A version published from a laptop carries no provenance statement. If you want provenance on the very
first version, publish through the workflow with a token instead: create a granular access token on
npmjs.com (Access Tokens → Generate New Token → Granular, read and write on all packages, short expiry),
add it as the repository secret `NPM_TOKEN` (Settings → Secrets and variables → Actions), skip step 4,
and push the tag. The workflow publishes with `--provenance`. Then set up trusted publishing (next
section), delete the secret and revoke the token.

## Set up trusted publishing (once, after the package exists)

Later releases publish from GitHub Actions with a short-lived OIDC credential and no stored token. npm
documents this at <https://docs.npmjs.com/trusted-publishers>.

1. On npmjs.com open the package → **Settings** → **Trusted Publisher** → **GitHub Actions**.
2. Fill in exactly (every field is case-sensitive):
   - Organization or user: `sushilk1991`
   - Repository: `wisp`
   - Workflow filename: `release.yml`
   - Environment: `npm` (optional; the publish job runs in a GitHub environment of that name, where you
     can also require a reviewer)
3. **Allowed actions.** New trusted publishers allow only `npm stage publish`: the workflow submits the
   version, and it goes live when you approve it with 2FA. The workflow's default for tags is `stage`,
   which matches. To publish without the approval step, also allow `npm publish` here and set the
   repository variable `NPM_PUBLISH_MODE` to `direct` (Settings → Secrets and variables → Actions →
   Variables).
4. A new trusted publisher expires if it has not published within two days. Set it up when you are
   about to release, not weeks before.
5. Afterwards, under the package's **Settings → Publishing access**, choose "Require two-factor
   authentication and disallow tokens", and delete any `NPM_TOKEN` secret.

Requirements the workflow already meets: `id-token: write` on the publish job only, a GitHub-hosted
runner, Node 22.14 or newer with npm 11.15 or newer (trusted publishing needs npm 11.5.1; staged
publishing needs 11.15; the workflow upgrades npm if the runner's is older), and `repository.url` in the
package pointing at `github.com/sushilk1991/wisp`. Provenance is generated automatically for a public
repository.

## Every later release

1. Bump `version` in the root `package.json` (with the spec revision, if behaviour changed).
2. Add a `## <version> — <date>` section at the top of `CHANGELOG.md`, written for users.
3. Commit, push to `main`, and wait for CI to pass.
4. Optional rehearsal: Actions → **Release** → Run workflow on `main` with mode `dry-run`.
5. Tag and push:

   ```sh
   git tag -a v0.2.6 -m "wisp-anim 0.2.6"
   git push origin v0.2.6
   ```

   The workflow refuses a tag that does not match the version in `package.json`.
6. In `stage` mode, approve the version: npmjs.com → the package → **Staged Packages** → review →
   **Approve** (2FA), or `npm stage list` then `npm stage approve <stage-id>` from your machine. The
   GitHub release is created when the workflow finishes; its notes say the version is staged until you
   approve it.

To rerun a release, rerun the workflow on the same tag. If the version is already on npm (and `NPM_OWNER`
is one of its maintainers) the publish step is skipped, and an existing GitHub release gets its files
replaced rather than failing.

## Verify a release

After publishing (and approving, in `stage` mode), from an empty folder outside the repository:

```sh
cd "$(mktemp -d)"
npx wisp-anim@latest --version                                 # prints the version you released
npx wisp-anim@latest new hello
npx wisp-anim@latest check hello.wisp.json --sheet hello.png   # writes hello.png
npm view wisp-anim                                             # version, dist-tags, files
```

- The package page on npmjs.com shows the README, and, for workflow publishes, a provenance badge.
- The CDN serves the player:
  `https://cdn.jsdelivr.net/npm/wisp-anim@0.2.5/dist/wisp.player.iife.min.js` and
  `https://unpkg.com/wisp-anim@0.2.5/dist/wisp.player.iife.min.js` (the CDNs can take a few minutes).
- Then switch the repository docs and the landing page to the npm commands, as in step 3 of the
  first-release order.

## Undo a bad release

npm's rules (<https://docs.npmjs.com/policies/unpublish>):

- **Prefer deprecating and releasing a fix.** `npm deprecate wisp-anim@0.2.6 "Broken <what>; use 0.2.7"`
  warns everyone who installs it and breaks no one.
- **Move `latest` back** while you prepare the fix: `npm dist-tag add wisp-anim@0.2.5 latest`.
- **Unpublish within 72 hours of the package first appearing** if nothing else on npm depends on it:
  `npm unpublish wisp-anim@0.2.6`. After 72 hours you can only unpublish if nothing depends on it, it had
  fewer than 300 downloads last week and it has a single owner.
- **A version number is gone for good** once used, even after unpublishing: the fix is always a new
  version. Unpublishing the whole package blocks the name for 24 hours.
- **A staged version nobody has approved** is not public: reject it on npmjs.com (Staged Packages) or
  with `npm stage reject <stage-id>`.

## If the name changes

Edit `PACKAGE_NAME` in `build/npm/build.mjs`, rebuild, rerun `node build/npm/install-proof.mjs`, then
`git grep -n wisp-anim` and update the hits: this file and any docs already switched to the published
commands. The workflows, the install proof and the npm README follow automatically.
