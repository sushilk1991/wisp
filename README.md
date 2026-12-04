# Wisp

**Interactive animation, built by your AI agent.**

[![npm](https://img.shields.io/npm/v/wisp-anim?color=e8573f)](https://www.npmjs.com/package/wisp-anim)
[![CI](https://github.com/sushilk1991/wisp/actions/workflows/ci.yml/badge.svg)](https://github.com/sushilk1991/wisp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/sushilk1991/wisp?style=social)](https://github.com/sushilk1991/wisp/stargazers)

<p align="center">
  <img src="docs/media/mascot.gif" width="440" alt="Kibo, Wisp's orange mascot, cycling through its moods: waving, thinking, cheering, sulking under a rain cloud, sleeping and surprised">
</p>

That is Kibo, Wisp's mascot. It has seven moods, its eyes follow your pointer and it reacts when you poke
it. Nobody opened an animation editor to make it. An AI agent wrote one file, tested it from the command
line and looked at the frames until it was right.

Wisp is the format, the tools and the players that let an agent do that. Tell your coding agent what you
want to see move and it builds it: an onboarding flow for your app, a character that reacts, a like
button, a hero for your landing page. It is free and open source.

[**Try it in your browser**](https://sushilk1991.github.io/wisp/) · [**Open Studio**](https://sushilk1991.github.io/wisp/studio/) · [Quick start](#quick-start) · [Wisp next to Rive and Lottie](#wisp-next-to-rive-and-lottie)

Try it now, with nothing to install:

```sh
npx wisp-anim new hello                                # a working animation and a test for it
npx wisp-anim check hello.wisp.json --sheet hello.png  # validate, lint, run the test, draw every state
```

If Wisp is useful to you, [star the repository](https://github.com/sushilk1991/wisp/stargazers). A star helps other people find it.

## What you can ask for

Everything below was written by an agent, and every one is in [`examples/`](examples/) with its source and
its tests. Open any of them in [Studio](https://sushilk1991.github.io/wisp/studio/) and poke at it.

### A mascot you create once and use everywhere

<table>
<tr>
<td width="58%"><img src="docs/media/mascot-everywhere.gif" width="440" alt="Four product cards, each with the same mascot in a different mood: welcome, syncing, complete and offline"></td>
<td>

**[Kibo](examples/mascot/)** is one **component**, placed four times here. It waves on the welcome card,
thinks while files sync, cheers when the build ships and sulks when the connection drops. Its moods are
idle, wave, think, cheer, sulk, sleep and surprise. Ask your agent for a new one and every screen can use
it. There is a [three-screen onboarding](examples/mascot/mascot-onboarding.wisp.json) with it too.

</td>
</tr>
</table>

<table>
<tr>
<td width="300"><img src="docs/media/mascot-presenter.gif" width="280" alt="The mascot talking, waving, pointing to the side and cheering"></td>
<td>

**Kibo can also host.** The [presenter](examples/mascot/mascot-presenter.wisp.json) version takes one
number, `talk`, from 0 to 1. Feed it the loudness of any voice and the mouth, the body and the ears follow
along. Nine gestures are triggers: wave, point left, right or up, nod, shrug, cheer, think and surprise.
The artboard is transparent, so it sits on top of a product tour, a video or your own page.

</td>
</tr>
</table>

### Onboarding for your app

<table>
<tr>
<td width="270"><img src="docs/media/onboarding.gif" width="250" alt="Three onboarding screens of a habit app sliding from one to the next"></td>
<td>

**[Three onboarding screens](examples/onboarding/)** with a mascot, habits that check themselves off and
a celebration at the end. Your app sets one number to change the page.

We gave this job to DeepSeek V4.1 Flash, a lightweight model, with nothing but a clone of this
repository. It shipped what you see here. [How it went](examples/onboarding/README.md)

</td>
</tr>
</table>

### Characters that react

<table>
<tr>
<td width="300"><img src="docs/media/bones.gif" width="280" alt="An orange cat reaches for the cursor with one paw and then the other, waves, crouches with her feet planted and wags a striped tail"></td>
<td>

**[Saffron](examples/bones/)** is a cat on bones. She reaches for your cursor with whichever paw is nearer, keeps both feet planted when she crouches, waves when you press, and trails a striped tail that whips behind every lean. Each limb is one line and two bones; [the rigging guide](skills/wisp/RIGGING.md) shows an agent how.

</td>
</tr>
</table>

<table>
<tr>
<td width="300"><img src="docs/media/aquarium.gif" width="280" alt="Five fish swim through a planted aquarium and follow food as the tank changes from day to night"></td>
<td>

**[Glasswater Aquarium](examples/aquarium/)** is a planted tank with five fish, each with its own temperament. Drop food, tap a fish to startle the school, or turn on the night lamp and watch them settle.

</td>
</tr>
</table>

<table>
<tr>
<td width="300"><img src="docs/media/lesson-cast.gif" width="280" alt="A bell, a postbox and a kite share greetings, wince at a wrong answer and jump at a correct one"></td>
<td>

**[The lesson cast](examples/lesson-cast/)** says hello in Spanish, French and Italian. Tap a character for its greeting, then try the quiz. [Play the lesson and see how an agent built it](https://sushilk1991.github.io/wisp/lesson-cast.html).

</td>
</tr>
</table>

<table>
<tr>
<td width="300"><img src="docs/media/hero-baby.gif" width="280" alt="A cartoon baby follows the cursor, laughs when tapped, cries when the cursor leaves and shakes its head when the cursor is shaken"></td>
<td>

**[The baby](examples/baby/)** follows your cursor. Tap its tummy and it laughs. Leave the window for five
seconds and it cries. Shake the cursor at it and it shakes its head back.

</td>
</tr>
</table>

<table>
<tr>
<td width="50%"><img src="docs/media/mochi.gif" width="380" alt="A tuxedo cat watches a ball of yarn, bats at it and pounces"></td>
<td width="50%"><img src="docs/media/login-buddy.gif" width="380" alt="A small green creature watches a login field, then covers its eyes"></td>
</tr>
<tr>
<td>

**[Mochi](examples/mochi/)** watches the ball of yarn, which is your cursor. Bring it close and she bats
at it. Click and she pounces. Stroke her head slowly and she purrs. Leave her alone and she falls asleep.

</td>
<td>

**[Pip the login buddy](examples/proof/login-buddy/)** follows the caret while you type your email, covers
its eyes for the password, celebrates a sign-in and shakes its head at a wrong one.

</td>
</tr>
</table>

The baby at the top is [here](examples/baby/). It has eight moods.

### Interactive components

<table>
<tr>
<td width="50%"><img src="docs/media/icons.gif" width="380" alt="Twelve line icons preview their animations on hover and play them when pressed"></td>
<td>

**[Line icons](examples/icons/)** share one 24-unit grid and each have their own state machine. Hover to preview a move, press to play it, or press a toggle again to reset it. Use the full set or pick individual icons.

</td>
</tr>
</table>

<table>
<tr>
<td width="300"><img src="docs/media/mood.gif" width="280" alt="Pip slumps under a raincloud at Awful and hops with confetti when Great is saved"></td>
<td>

**[Pip’s mood check-in](examples/mood/)** lets you drag through five moods as a moss creature’s face, fronds and meadow change together. Save an awful day with a quiet nod or a great one with a hop and confetti.

</td>
</tr>
</table>

<table>
<tr>
<td width="50%"><img src="docs/media/ui-kit.gif" width="380" alt="Nine small interface components animating"></td>
<td width="50%"><img src="docs/media/rating.gif" width="380" alt="Five stars filling in one by one"></td>
</tr>
<tr>
<td>

**[UI kit](examples/ui-kit/)**: a like button, a toggle, a checkbox that draws its tick, a download
button, a slider you can drag, a tab bar, a bell, loaders and a menu toggle.

</td>
<td>

**[Star rating](examples/rating/)** with a live preview as you hover and a burst when you give five.

</td>
</tr>
<tr>
<td><img src="docs/media/chat.gif" width="380" alt="Chat bubbles arriving with a typing indicator"></td>
<td><img src="docs/media/equalizer.gif" width="380" alt="Audio equalizer bars moving with a play and pause button"></td>
</tr>
<tr>
<td>

**[Chat](examples/chat/)** with a typing indicator, bubbles that pop in and delivered ticks that draw themselves.

</td>
<td>

**[Equalizer](examples/equalizer/)**: twelve bands and a play button that morphs into pause.

</td>
</tr>
</table>

### Dashboards and instruments

<table>
<tr>
<td><img src="docs/media/synth.gif" width="640" alt="A pocket synth with thirteen keys, a tone knob, an LED ring and a waveform screen"></td>
</tr>
<tr>
<td>

**[Hum-8](examples/synth/)** is a pocket synth with thirteen keys you can slide across, a tone knob with eleven detents, and a scope that morphs from sine to triangle to saw. [Play it with sound](https://sushilk1991.github.io/wisp/examples/synth/play.html).

</td>
</tr>
</table>

<table>
<tr>
<td><img src="docs/media/cluster.gif" width="720" alt="A scooter instrument cluster: a speed dial with a coral arc and large digits, charge and range gauges, mode chips and a throttle, switching to a dark night mode"></td>
</tr>
<tr>
<td>

**[Sparrow](examples/cluster/)** is the instrument cluster of an imaginary electric cargo scooter. Your
app feeds it speed, charge, range and regen as numbers; the needle settles like a real one and the digits
never jump. Drag the throttle, click Eco, City or Boost, flick a turn signal, switch to night.

</td>
</tr>
</table>

### Game UI

<table>
<tr>
<td><img src="docs/media/hud.gif" width="672" alt="A deep-sea game HUD in brass and glass: oxygen and hull bars, a harpoon drum, a radial tool wheel and a sonar, over an underwater scene"></td>
</tr>
<tr>
<td>

**[Tidepool](examples/hud/)** is the HUD of an imaginary deep-sea arcade game. Oxygen and hull bars leave
a damage trail when you are hit, the harpoon drum ratchets one chamber per shot and reloads in a cascade,
and pressing and dragging anywhere opens a tool wheel that follows the angle of your pointer. The game
sets the numbers and fires the triggers.

</td>
</tr>
</table>

### A year in review, from your user's own numbers

<table>
<tr>
<td width="270"><img src="docs/media/recap.gif" width="250" alt="Five story cards: books read, pages turned as a growing stack, a monthly bar chart, a streak ring and a closing card with the reader's name"></td>
<td>

**[Orbit](examples/recap/)** is a tap-through story in five cards: books read, pages as a growing stack,
your best month, your longest streak and a closing card. Your app passes the numbers, the reader's name
and the book title, and every card restages itself; a long name shrinks to fit its tag. It is built from reusable components and comes in
three colour themes.

</td>
</tr>
</table>

### Animation for your website

<table>
<tr>
<td width="50%"><img src="docs/media/landing-hero.gif" width="380" alt="An alpine landscape at dawn with a floating crystal island and layers that shift with the pointer"></td>
<td width="50%"><img src="docs/media/empty-states.gif" width="380" alt="Three empty-state illustrations: inbox zero, nothing found and offline"></td>
</tr>
<tr>
<td>

**[Landing page hero](examples/landing-hero/)**: a sky that moves from twilight to dawn, with four layers of parallax that follow the pointer.

</td>
<td>

**[Empty states](examples/empty-states/)**: inbox zero, nothing found and offline. Each one reacts when you click it.

</td>
</tr>
<tr>
<td><img src="docs/media/weather.gif" width="300" alt="A weather widget cycling through sun, clouds, rain, storm and snow"></td>
<td><img src="docs/media/cookbook.gif" width="380" alt="A grid of small looping animations"></td>
</tr>
<tr>
<td>

**[Weather widget](examples/proof/weather/)**: five kinds of weather, day and night, a temperature
gauge and live text.

</td>
<td>

**[Cookbook](examples/cookbook/)**: small recipes to copy from, such as eyes that follow the pointer, a
heart burst, a progress ring and a counter.

</td>
</tr>
<tr>
<td><img src="docs/media/charts.gif" width="380" alt="A bar chart and a line chart drawing themselves in"></td>
<td><img src="docs/media/not-found.gif" width="380" alt="An astronaut drifting past a 404"></td>
</tr>
<tr>
<td>

**[Charts](examples/charts/)**: a bar chart and a line chart that draw themselves from the numbers your
app gives them.

</td>
<td>

**[404 page](examples/not-found/)** with an astronaut who has lost the page too.

</td>
</tr>
<tr>
<td><img src="docs/media/pull-to-refresh.gif" width="300" alt="A mascot stretching as a list is pulled down, then springing back"></td>
<td></td>
</tr>
<tr>
<td>

**[Pull to refresh](examples/pull-to-refresh/)**: the further you pull, the more it stretches.

</td>
<td></td>
</tr>
</table>

## How it works

Animation tools grew up around a person with a mouse. You drag a timeline, nudge a curve, look at the
result and nudge again. An agent can't do that. It can write text, run commands and read what comes back,
so Wisp is built out of those three things.

**The animation is one JSON file.** Artwork, timeline clips, a state machine, pointer interactions,
particles and text sit together in one readable document. There is no project file and no export step.
The file the agent writes is the file the player plays, and you can review a change to it in a pull
request like any other code.

**The agent checks its own work.** The command-line tool validates the file and explains each error with
a code, the exact location and a fix. It lints for motion problems such as snaps and pops. It replays a
scripted interaction and fails loudly when something you expected doesn't happen. It renders contact
sheets, so the agent can look at what it made before you do.

**The same file runs everywhere.** On the web, on iOS and on Android.

To use it, point your agent at this repository and say what you want. [`AGENTS.md`](AGENTS.md) is where it
starts reading, and a prompt this short is enough:

> Read AGENTS.md, then make me a loading animation for a coffee app: a cup that fills up as `progress`
> goes from 0 to 1 and puffs steam when it's done.

The agent then runs the same loop every time. Here it is on a small lamp that you click to switch on:

```sh
# Is the file correct?
./bin/wisp.mjs validate examples/cookbook/toggle-lamp.wisp.json

# Any snaps, pops or dead parts?
./bin/wisp.mjs lint examples/cookbook/toggle-lamp.wisp.json

# Does it behave as intended?
./bin/wisp.mjs sim examples/cookbook/toggle-lamp.wisp.json \
  --script examples/cookbook/toggle-lamp.sim.json --check-continuity

# What does it look like?
./bin/wisp.mjs sheet examples/cookbook/toggle-lamp.wisp.json --states -o lamp.png

# Or all four in one call
./bin/wisp.mjs check examples/cookbook/toggle-lamp.wisp.json --sheet lamp.png
```

Each command starts in about 40 ms, so the agent can afford to run `check` after every edit.

The third command plays a test script. This is the lamp's, complete:

```json
{
  "seed": 1,
  "until": 1.8,
  "steps": [
    { "at": 0.2, "expect": { "states": { "power": "off" }, "values": { "glow.opacity": { "lt": 0.01 } } } },
    { "at": 0.4, "click": [150, 120] },
    { "at": 0.8, "expect": { "states": { "power": "on" }, "values": { "glow.opacity": { "gt": 0.3 } } } },
    { "at": 1.2, "click": [150, 120] },
    { "at": 1.7, "expect": { "states": { "power": "off" }, "values": { "glow.opacity": { "lt": 0.05 } } } }
  ]
}
```

It works with any coding agent that can read files and run commands. If yours speaks MCP,
`./bin/wisp.mjs mcp` offers the same tools as a server ([setup](docs/MCP.md)).

### Can an agent really do this without help?

We tested that three times, each with an agent that had never seen the project and was given only this
repository.

| Who | Asked for | What happened |
| --- | --- | --- |
| A fresh agent, with the first version of the docs | A creature that watches you log in and covers its eyes for the password | [Shipped](examples/proof/login-buddy/) after 9 rounds. Its [complaints](examples/proof/login-buddy/FINDINGS.md) became fixes to the docs. |
| A second fresh agent, after those fixes | A weather widget for a phone | [Shipped](examples/proof/weather/) after 2 rounds. Its [findings](examples/proof/weather/FINDINGS.md) became four new features. |
| DeepSeek V4.1 Flash, a lightweight model | A three-screen app onboarding | [Shipped](examples/onboarding/) after 14 rounds, with [the most useful bug list of the three](examples/onboarding/FINDINGS.md). |

Their logs and findings are in the repository as they wrote them, with only local file paths removed.

## Studio, for the people in the room

The agent writes the animation. You still want to look at it, poke it and understand why it does what it
does. [Studio](https://sushilk1991.github.io/wisp/studio/) runs in your browser and opens any Wisp file:
pick an example, drop in your own file or paste JSON. You see the artwork tree, every property and what
is driving it right now, the state machine as a live graph, and the timeline. It can also replay the
agent's test script on the stage, with the pointer drawn in and each expectation marked green or red at
the moment it was checked.

<p align="center">
  <img src="studio/out/12-scenario-fail-dark.png" width="760" alt="Wisp Studio replaying a test script, with a failed expectation highlighted in red">
</p>

You can change things too. Select a shape and edit its colour, size, position or text; open the Tweaks tab
for the palette, the default inputs and how long each clip and transition takes. Every edit runs through
the real validator, so a value the engine would reject is refused on the spot with the reason. When it
looks right, download the edited file, or copy the changes as a short note for your agent and let it make
the change in the source:

```
In rating-stars.wisp.json, make these 2 changes (tried in Wisp Studio):
- set palette.gold to #ff8fa3 (was #ffc947)
- set component "star" clip "pop" duration to 0.4 s (was 0.32 s)
Then run `wisp check rating-stars.wisp.json` and look at the sheet.
```

<p align="center">
  <img src="studio/out/19-tweaks-export-dark.png" width="760" alt="Wisp Studio with the Tweaks tab open, an edited palette colour, and the export menu offering Download, Copy JSON and Copy as a note for your agent">
</p>

## Wisp next to Rive and Lottie

Rive and Lottie are good tools with years of work in them. If you have a motion designer and a Rive or
After Effects workflow you like, keep it. Wisp is for the case where the one doing the animating is an
agent, and it makes different choices because of that.

| | Wisp | Rive | Lottie and dotLottie |
| --- | --- | --- | --- |
| Who animates | Your coding agent, from a prompt | A designer in the Rive editor. Rive has also added a text format, a command-line tool and an MCP server ([RML](https://rive.app/docs/runtimes/advanced-topic/rml), [CLI](https://rive.app/docs/cli/overview), [MCP](https://rive.app/docs/editor/ai/mcp)) | A designer in After Effects or Lottie Creator |
| The file you ship | The JSON file the agent wrote. No export step | A compiled binary `.riv`, exported from the editor or compiled from RML ([format](https://rive.app/docs/runtimes/advanced-topic/format)) | Lottie JSON, or a `.lottie` ZIP when you need interactivity ([format](https://docs.lottiefiles.com/en/format)) |
| Interactivity | State machine, pointer events, springs and expressions, in the same file | State machines with listeners, plus data binding and scripting ([features](https://rive.app/docs/feature-support)) | None in Lottie JSON. State machines in dotLottie ([docs](https://docs.lottiefiles.com/en/format/dotlottie/interactivity/state-machines)) |
| What a browser downloads to play it | **40 kB** | 349 kB for the smallest runtime, 910 kB for the recommended one | 406 kB for dotLottie. 64 kB for `lottie-web`, which has no interactivity |
| What it adds to a phone app's download | **1.0 MB** on iOS, **1.1 MB** on Android | 2.3 MB on iOS, 3.3 MB on Android, measured the same way. Rive's [own page](https://rive.app/docs/runtimes/runtime-sizes) lists about 1.67 MB and 2.40 MB for an earlier version | Not measured |
| Cost | Free and open source. No editor, no seats | The free plan adds a Rive splash screen to exports. Paid plans start at $9 per seat a month, billed yearly ([pricing](https://rive.app/docs/account-admin/pricing)) | The players are open source. LottieFiles plans are paid per user ([pricing](https://lottiefiles.com/pricing)) |

So Wisp's web player is about nine times smaller than Rive's smallest one and ten times smaller than
dotLottie's. On a phone, Wisp adds about a third of what Rive adds on Android and about 40 percent of what
it adds on iOS. Rive's runtime does more for those bytes: text shaping, audio, layout, scripting and a GPU
renderer.

How we measured: each figure is the JavaScript plus any WebAssembly a browser fetches to play one
animation, compressed with Brotli at its highest setting, taken on 30 November 2026 from the published npm
packages ([`@rive-app/canvas-lite`](https://www.npmjs.com/package/@rive-app/canvas-lite) and
[`@rive-app/webgl2`](https://www.npmjs.com/package/@rive-app/webgl2) 2.55.1 with their JavaScript
minified, [`@lottiefiles/dotlottie-web`](https://www.npmjs.com/package/@lottiefiles/dotlottie-web) 0.83.2,
[`lottie-web`](https://www.npmjs.com/package/lottie-web) 5.13.0). Rive
[recommends `webgl2`](https://rive.app/docs/runtimes/web/canvas-vs-webgl) for most uses. Its own
[size page](https://rive.app/docs/runtimes/runtime-sizes), dated January 2026, counts only the WebAssembly
and lists 222 kB and 648 kB. Wisp's player has no WebAssembly; `pnpm build:runtime` builds it and
`node build/size-report.mjs` prints its size (39,767 bytes for 0.3.0, on 1 December 2026).

On phones, each figure is the difference between an otherwise empty app with and without the runtime,
with no animation file in it. Wisp was measured at `f0f43a5`, with its current renderer, on 1 December
2026, and Rive on 30 November 2026. On Android: release APKs for arm64-v8a with R8, download size as
estimated by `apkanalyzer`. Wisp adds 1.14 MB to the download and 2.55 MB installed; `rive-android`
11.17.0 adds 3.26 MB and 8.59 MB. On iOS: unsigned Release builds for arm64, zipped. Wisp adds 0.99 MB
and 2.17 MB installed; `RiveRuntime` 6.31.0 adds 2.34 MB and 5.79 MB. Rive's size page uses
Apple's App Thinning report, which needs a signed export and may give different values; its Android figure
predates scripting being included. No physical phone was used. [`bench/native-size`](bench/native-size)
holds the three apps and the command that rebuilds and measures them.

Where they are ahead, plainly. Rive has a visual editor that many designers already know, a GPU renderer,
meshes, text layout, data binding, scripting and audio, and official runtimes for Flutter, React Native
and game engines ([features](https://rive.app/docs/feature-support),
[runtimes](https://rive.app/docs/runtimes/getting-started)). Lottie has the largest library of ready-made
animations there is and a player for nearly every platform
([runtimes](https://docs.lottiefiles.com/en/runtimes)). Wisp has none of that yet. A longer comparison is
in [docs/COMPARISON.md](docs/COMPARISON.md).

## Installation

The npm package is `wisp-anim`. It requires Node.js 20 or newer and CI tests Node 20, 22 and 24.

Install the CLI globally with `npm install -g wisp-anim`, then run `wisp --version`.
For a project dependency, use your package manager:

| Package manager | Install | Run the CLI |
| --- | --- | --- |
| npm | `npm install wisp-anim` | `npx wisp --version` |
| pnpm | `pnpm add wisp-anim` | `pnpm exec wisp --version` |
| Yarn | `yarn add wisp-anim` | `yarn wisp --version` |

For a one-off run, use `npx wisp-anim --version`. The package also includes the JavaScript engine and
web player. The Rust core, WebAssembly adapter, C ABI and mobile players build from a source checkout.
[Platform build guides](docs/PLATFORMS.md)

## Lottie import

`wisp import-lottie` converts Lottie JSON and dotLottie v1/v2 into editable Wisp nodes, clips and
tracks. `wisp import lottie` is equivalent. Download [Two Hearts](examples/lottie/two-hearts.lottie.json)
and try it with the installed CLI.

```sh
wisp import-lottie two-hearts.lottie.json -o two-hearts.wisp.json --report two-hearts.import.json
wisp validate two-hearts.wisp.json
wisp render two-hearts.wisp.json -o two-hearts.png --t 0.5
```

For a dotLottie archive, pass an animation ID from its manifest. For example, select `fallback`
from [this sample archive](test/lottie/fixtures/dotlottie-v2.lottie).

```sh
wisp import-lottie dotlottie-v2.lottie --animation fallback -o fallback.wisp.json --report fallback.import.json
```

Omit `--animation` to use the manifest’s initial animation or its first entry. The importer maps shapes,
fills, common strokes, 2D transforms, fixed-topology morphs and markers. It samples curved motion and
approximates some compositing and time remaps. It omits images, live text, audio, 3D, effects and
expressions, among other features. [Full coverage and fidelity limits](docs/IMPORT-LOTTIE.md)

Warnings identify the affected source location and explain what changed or was omitted. Use `--report`
to save them as JSON on success, or `--json` to print the result and diagnostics for scripts. Inputs are
limited to 8 MiB for JSON and 16 MiB for dotLottie, with at most 64 MiB of declared ZIP expansion.
Wisp also bounds output size, tree depth and conversion work. The importer never evaluates source
expressions or fetches remote assets.

## Quick start

You need Node.js 20 or newer.

**Make your first animation.** No install and no clone:

```sh
npx wisp-anim new hello                                 # hello.wisp.json and a test script for it
npx wisp-anim check hello.wisp.json --sheet hello.png   # validate, lint, run the test, draw every state
npx wisp-anim export hello.wisp.json --html hello.html  # one page you can open in a browser
```

For a starting point that already looks finished, add a kind: `npx wisp-anim new buddy --kind character`
writes a shaded mascot that breathes, blinks and reacts to a press; `--kind icon` and `--kind scene` do
the same for a button and a spot illustration.

Then ask your agent to change it. Give it the authoring guide first:

```sh
npx wisp-anim install-skill --yes   # copies the guide to ~/.agents/skills/wisp (use --dir for another folder)
npx wisp-anim skill                 # or print it
```

Agents without a shell can use the MCP server: `{ "command": "npx", "args": ["-y", "wisp-anim", "mcp"] }`.
See [docs/MCP.md](docs/MCP.md) for Claude Code, Codex and desktop clients.

Use `npx wisp-anim`, not `npx wisp`: `wisp` on npm is a different project. Inside a project that has
installed `wisp-anim`, the shorter `npx wisp …` works too.

**Bring an animation with you.** Run `wisp import lottie motion.json -o motion.wisp.json --report import.json`
from this checkout or a build that includes the command. It reads Lottie JSON and dotLottie archives
and turns supported shape animation into editable Wisp nodes and clips. [Import guide](docs/IMPORT-LOTTIE.md).

**Put an animation on a page.** From a CDN, no build step:

```html
<script src="https://cdn.jsdelivr.net/npm/wisp-anim@0.3.0/dist/wisp.player.iife.min.js"></script>
<wisp-player src="hello.wisp.json" pointer="canvas" style="width:320px;height:240px"></wisp-player>
```

Serve the page and `hello.wisp.json` from the same folder with any static server. Or from a bundler,
after `npm install wisp-anim`:

```js
import { load } from "wisp-anim/player";

const player = await load("/hello.wisp.json", document.querySelector("canvas"), { pointer: "canvas" });
player.on("*", (e) => console.log(e)); // the animation tells your app what happened
player.fire("boop");                   // and your app drives it: inputs with set(), triggers with fire()
```

More ways to embed it, each one running: [embedding examples](https://sushilk1991.github.io/wisp/embed.html).

**Watch a file while your agent edits it.** Studio picks up every save:

```sh
npx wisp-anim dev hello.wisp.json
```

**Record a video or a GIF** of a test script (needs FFmpeg):

```sh
npx wisp-anim record hello.wisp.json --script hello.sim.json -o hello.mp4
```

### From a clone: the showcase, the examples and the phone players

You need Node.js 22 or newer and pnpm.

```sh
git clone https://github.com/sushilk1991/wisp.git
cd wisp
pnpm install --frozen-lockfile
pnpm build:runtime
pnpm dev --host 127.0.0.1 --port 5177
```

Open http://127.0.0.1:5177/ for the showcase and http://127.0.0.1:5177/examples/baby/index.html for the
baby. In a clone the CLI is `./bin/wisp.mjs`, for example
`./bin/wisp.mjs dev examples/cookbook/toggle-lamp.wisp.json --port 5178`.

**iOS and Android.** The Swift package is in [`platforms/ios`](platforms/ios/) and the Kotlin library in
[`platforms/android`](platforms/android/). Both sit on a Rust core that you build once; the steps are in
[docs/PLATFORMS.md](docs/PLATFORMS.md).

## What a document can do

Shapes, paths, groups, animated gradients, clipping, blend modes and shadows. Timeline clips with easing,
poses and oscillators. A state machine with layers that override or add to each other, transitions with
conditions and timers, and triggers. Pointer listeners on any shape. Bindings that tie a property to an
expression, with springs for follow-through. Bones: an arm drawn as one line bends at the elbow, inverse
kinematics puts a hand or a foot on a target, and a tail trails the body. Particles. Stroke trimming for
draw-on effects. Text from a
font embedded in the file, with live numbers such as `${temp:0}°` and strings your app sets at run time;
give the text a `maxWidth` and a long name shrinks to fit instead of overflowing.
Reusable components, each with its own state machine, placed as many times as you like. And when nothing
is moving, the players stop drawing, so an idle animation costs no CPU.

A complete document that draws a dot:

```json
{
  "wisp": "0.1",
  "name": "dot",
  "artboard": { "width": 120, "height": 80 },
  "nodes": [
    { "id": "dot", "type": "ellipse", "cx": 60, "cy": 40, "rx": 14, "ry": 14, "fill": "#e86f51" }
  ],
  "machine": { "inputs": {}, "layers": [{ "name": "main", "initial": "idle", "states": { "idle": {} } }] }
}
```

The [format reference](docs/FORMAT.md) lists every field, the [authoring guide](docs/AUTHORING.md) shows how
to build a character, the [cookbook](docs/COOKBOOK.md) has small complete examples, and the
[spec](docs/SPEC.md) is the last word on behaviour.

## Where it runs

| Where | How | Measured |
| --- | --- | --- |
| Web | A standalone player, also available as a `<wisp-player>` element | About 40 kB compressed |
| iOS | A Swift package on the Rust core | A frame of the baby takes 3.6 ms on an iPhone simulator, and the heavier mascot page 3.5 ms. A resting animation gets no frame callbacks at all |
| Android | A Kotlin library with a Compose wrapper, on the same Rust core | A frame of the baby takes 1.3 ms on a two-core emulator, and the mascot page 1.6 ms. Same rest behaviour |
| Node | The command-line tool renders frames, sheets, GIFs and video | |

There are two engines, one in TypeScript and one in Rust, held to one shared test suite and compared frame
by frame, so both draw the same frames from the same file. What was measured, on what hardware, and what
has not been tested yet (no physical phone so far, and no bones inside the phone apps) is written down in
[docs/VERIFICATION.md](docs/VERIFICATION.md).

## Where it stands

Working today: the format, both engines, the command-line tool, the MCP server, Studio, the web player,
and the iOS and Android libraries on a simulator and an emulator.

Worth knowing before you build on it:

- No physical phone has been tested yet, only the iOS simulator and an Android emulator.
- Bones are new in 0.3.0. Both engines draw a rig the same, and the iOS and Android libraries build with
  the Rust one, but a rig has not yet been run inside the phone apps.
- Native rendering runs on the CPU with vello_cpu. In an iPhone simulator's display loop a frame of the
  weather widget takes about 3.5 ms, down from 5.3 ms with the previous renderer, and a busy page of four
  mascots 3.5 ms, down from 11.3 ms. On an Android emulator they take about 1.6 ms. None of it has been
  timed on a phone yet.
- Text is a preview: TrueType fonts embedded in the file, with no wrapping or shaping.
- There are no images or meshes, and inverse kinematics solves two bones at a time; the full list of what
  is missing is in [docs/ROADMAP.md](docs/ROADMAP.md).

Next, from the top of that list: images inside an animation, and drags that stay with the control they
started on.

## How Wisp was built

By a team of AI agents using the tools described above, with one more agent coordinating and a person
setting the direction. Different agents wrote the two engines so that neither could copy the other's
mistakes. A third wrote the tests from the spec alone. Independent reviewers checked the result. The
examples were animated by agents running the same loop this page describes.

## Contributing

This is the first version. I have used it to build the animations in a couple of my own apps. Issues and
pull requests are welcome: a bug with the file that triggers it, a new example, a fix.
[CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the checks a change must pass.

<a href="https://github.com/sushilk1991/wisp/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=sushilk1991/wisp" alt="The people who have contributed to Wisp">
</a>

## License

[MIT](LICENSE). Free to use, change and ship.
