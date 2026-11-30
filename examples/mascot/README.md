# Kibo — Reusable Product Mascot

Kibo is an original interactive mascot built once as a Wisp component (`components.mascot`) and placed across three scenes: a large hero stage ([`mascot.wisp.json`](mascot.wisp.json)), four product moments side by side ([`mascot-everywhere.wisp.json`](mascot-everywhere.wisp.json) — welcome, loading, success, and offline), and a three-screen phone onboarding ([`mascot-onboarding.wisp.json`](mascot-onboarding.wisp.json)). Every instance keeps its own state machine, springs, random blink timer, local pointer gaze, and particle emitters, while sharing the exact same component definition from [`mascot-component.mjs`](mascot-component.mjs).

## Host contract

Drive any `mascot` instance through five inputs: `mood` (`number` `0..6`: `0` idle, `1` wave, `2` think, `3` cheer, `4` sulk, `5` sleep, `6` surprise) transitions smoothly between any pair of moods; `followPointer` (`bool`, default `true`) enables spring-lagged eye, 2.5D face, body, and ear tracking in local space; `lookX` and `lookY` (`number` `-1..1`) steer gaze manually when pointer follow is off; and `poke` (`trigger`, also fired by clicking Kibo directly) plays an expressive squish-hop and star burst. Each instance emits `mood` (with the entered state name) and `poked` (tagged with its instance `source` path).

## Reusing the component

Copy `components.mascot` into your own Wisp document (or import `buildMascotComponent()` from [`mascot-component.mjs`](mascot-component.mjs)) and place as many `{ "type": "instance", "of": "mascot", "x": …, "y": …, "scaleX": …, "scaleY": …, "inputs": { "mood": … } }` nodes as your UI needs. Map `mood` to a constant or parent expression, leave `followPointer` enabled for live cursor tracking, and listen for `poked` events with `{ "on": "event", "name": "poked" }` when you want the host scene to respond to clicks. Verify changes locally with `./bin/wisp.mjs sim examples/mascot/mascot.wisp.json --script examples/mascot/mascot.sim.json --check-continuity` and `./bin/wisp.mjs sheet examples/mascot/mascot.wisp.json -o out.png --component mascot --layer mood`.
