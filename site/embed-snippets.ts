/**
 * Every snippet on the embedding page, as the one string that is both shown and run. The web examples
 * run their snippet text verbatim (site/embed.ts puts it in an iframe beside the code); the React
 * component is site/embed/WispAnimation.jsx, imported raw for display and as a module to run.
 *
 * While `PACKAGE.published` is false, snippets load the player from the file `pnpm build:runtime`
 * writes in a clone (`./dist/wisp.player.min.js`, the README's form) and no snippet names npm, npx or a
 * CDN. Flipping the switch in site/numbers.ts swaps in the published forms below: the player from
 * jsDelivr pinned to the version (the plain-script file where one tag is enough), `wisp-anim/player`
 * in a bundler, and `npx wisp-anim` for the CLI.
 */
import { PACKAGE } from "./numbers.ts";
import exportJob from "./embed-export.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };

/** The local player file every unpublished snippet imports. */
export const LOCAL_PLAYER = "./dist/wisp.player.min.js";
/** The published player files on jsDelivr, pinned to this checkout's version as the README pins it. */
export const CDN_DIST = `https://cdn.jsdelivr.net/npm/${PACKAGE.name}@${pkg.version}/dist/`;
/** What a page's `<script type="module">` imports the player from. */
export const PLAYER_URL = PACKAGE.published ? `${CDN_DIST}wisp.player.min.js` : LOCAL_PLAYER;
/** The plain-script player (registers `<wisp-player>`), which the published one-tag snippets load. */
export const PLAYER_SCRIPT_URL = `${CDN_DIST}wisp.player.iife.min.js`;
/** A `<script>` element that loads the player and defines `<wisp-player>`, in either state. */
const playerTag = (srcIndent: string, close: string): string => PACKAGE.published
  ? `<script\n${srcIndent}src="${PLAYER_SCRIPT_URL}">${close}</script>`
  : `<script type="module"\n${srcIndent}src="${LOCAL_PLAYER}">${close}</script>`;
/** What a bundled app (React and friends) imports the player from. */
export const PLAYER_MODULE = PACKAGE.published ? `${PACKAGE.name}/player` : LOCAL_PLAYER;

/** One line on how to get the player today, as HTML. */
export const GET_PLAYER = PACKAGE.published
  ? `Every web example loads the player from jsDelivr, pinned to version ${pkg.version}. In a bundler, run <code>npm install ${PACKAGE.name}</code> and import <code>load</code> from <code>${PACKAGE.name}/player</code>.`
  : "Every web example loads dist/wisp.player.min.js (40 kB compressed), which pnpm build:runtime writes in a clone of the repository. An npm package is on the way.";

/** Shows a bundled module's source with the import its readers would write. */
export const forPackage = (source: string): string => source.split(LOCAL_PLAYER).join(PLAYER_MODULE);

// 1. One tag.
export const TAG = `${playerTag("  ", PACKAGE.published ? "\n" : "")}

<wisp-player
  src="./examples/ui-kit/like-button.wisp.json"
  pointer="canvas"
  style="width: 200px; height: 200px"></wisp-player>`;

// 2. JavaScript: drive it from the page and listen to it.
export const SCRIPT = `<canvas id="dash"
  style="width: 100%; aspect-ratio: 2 / 1"></canvas>
<label>Speed
  <input id="speed" type="range" min="0" max="60" value="0">
</label>
<button id="warn">Warning</button>
<output id="log">Move the slider</output>

<script type="module">
  import { load } from${PACKAGE.published ? "\n    " : " "}"${PLAYER_URL}";

  const dash = document.querySelector("#dash");
  const player = await load(
    "./examples/cluster/cluster.wisp.json",
    dash, { pointer: "canvas" });

  // The page drives the animation…
  const speed = document.querySelector("#speed");
  speed.oninput = () =>
    player.set("speed", speed.valueAsNumber);
  const warn = document.querySelector("#warn");
  warn.onclick = () => player.fire("warn");

  // …and hears what it does.
  const log = document.querySelector("#log");
  player.on("input", (e) => {
    log.textContent = \`\${e.name} = \${e.value}\`;
  });
  player.on("statechange", (e) => {
    log.textContent = \`\${e.layer}: \${e.to}\`;
  });
</script>`;

// 4. One self-contained HTML file. site/copy-site-assets.mjs runs this same export at build time.
export const EXPORT_DOC = exportJob.doc;
export const EXPORT_HTML = exportJob.html;
// Published, the command names the file alone: a visitor has their own document, not this repository.
export const EXPORT_COMMAND = PACKAGE.published
  ? `npx ${PACKAGE.name} export ${exportJob.doc.split("/").pop()} \\\n  --html ${exportJob.html}`
  : `./bin/wisp.mjs export ${exportJob.doc} \\\n  --html ${exportJob.html}`;
export const EXPORT_IFRAME = `<iframe src="${exportJob.html}" title="Kibo"
  style="width: 100%; height: 600px; border: 0"></iframe>`;

// 5. iOS, SwiftUI: WispKit's calls as platforms/ios/README.md shows them (`WispView(resource:)`,
// `WispPlayerView(player:)`, `setNumber(_:_:)`), on the onboarding document the recording shows.
export const SWIFTUI = `import SwiftUI
import WispKit

@MainActor
struct OnboardingScreen: View {
    @State private var player: WispView?

    var body: some View {
        VStack {
            if let player {
                WispPlayerView(player: player)
                Button("Next") {
                    player.setNumber("page", 1)
                }
            } else {
                ProgressView()
            }
        }
        .task {
            guard player == nil else { return }
            player = try? WispView(
                resource: "onboarding.wisp.json")
        }
    }
}`;

// 6. Android, Jetpack Compose: the `Wisp` composable in platforms/android/wisp-android-compose.
export const COMPOSE = `import ai.wisp.android.compose.Wisp

@Composable
fun YearInReviewScreen(name: String) {
    Wisp(
        asset = "recap.wisp.json",
        modifier = Modifier.fillMaxSize(),
        onReady = { view -> view.setString("name", name) },
    )
}`;

/** What a phone app needs today, said plainly. */
export const PHONE_TODAY = "Today a phone app builds the library from a clone of this repository with a script (scripts/build-xcframework.sh for iOS, scripts/use-core.sh for Android); prebuilt packages are not published yet. It has run on the iOS simulator and an Android emulator, not yet on a physical phone.";

// Short forms for the landing page's "Where it runs" cards. The web one is also the live player there:
// site/static-html.ts writes WEB_ELEMENT into a <template> that site/landing.ts mounts unchanged.
export const RECAP_SRC = "examples/recap/recap.wisp.json";
export const WEB_ELEMENT = `<wisp-player
  src="${RECAP_SRC}"
  pointer="canvas"></wisp-player>`;
export const WEB_SHORT = `${playerTag("  ", "\n")}
${WEB_ELEMENT}`;
// WispKit's calls as platforms/ios/README.md shows them.
export const SWIFTUI_SHORT = `let player = try WispView(
  resource: "recap.wisp.json")
// in your SwiftUI body:
WispPlayerView(player: player)`;
// The Compose call as platforms/android/README.md shows it.
export const COMPOSE_SHORT = `Wisp(
  asset = "recap.wisp.json",
  modifier = Modifier.fillMaxSize()
)`;
