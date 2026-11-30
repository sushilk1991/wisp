# Kibo — Reusable Product Mascot

Kibo is an original interactive mascot built once as a Wisp component (`components.mascot`) and placed across three scenes: a large hero stage ([`mascot.wisp.json`](mascot.wisp.json)), four product moments side by side ([`mascot-everywhere.wisp.json`](mascot-everywhere.wisp.json) — welcome, loading, success, and offline), and a three-screen phone onboarding ([`mascot-onboarding.wisp.json`](mascot-onboarding.wisp.json)). Every instance keeps its own state machine, springs, random blink timer, local pointer gaze, and particle emitters, while sharing the exact same component definition from [`mascot-component.mjs`](mascot-component.mjs).

## Host contract

Drive any `mascot` instance through five inputs: `mood` (`number` `0..6`: `0` idle, `1` wave, `2` think, `3` cheer, `4` sulk, `5` sleep, `6` surprise) transitions smoothly between any pair of moods; `followPointer` (`bool`, default `true`) enables spring-lagged eye, 2.5D face, body, and ear tracking in local space; `lookX` and `lookY` (`number` `-1..1`) steer gaze manually when pointer follow is off; and `poke` (`trigger`, also fired by clicking Kibo directly) plays an expressive squish-hop and star burst. Each instance emits `mood` (with the entered state name) and `poked` (tagged with its instance `source` path).

## Kibo, the presenter

[`mascot-presenter.wisp.json`](mascot-presenter.wisp.json) is Kibo as a puppet for video and product tours. It talks while a narrator talks, points at what is on screen, and reacts. The artwork is the same node tree as the component (built by [`build-presenter.mjs`](build-presenter.mjs) from `buildMascotComponent()`), placed on a **transparent 480×480 artboard** with Kibo standing on the bottom edge and room above and to the sides for gestures. Everything is driven by inputs, so an app, a web page or a video timeline can play it.

### Host contract

| Input | Kind | What it does |
|---|---|---|
| `talk` | number `0..1` | Voice loudness, **set every frame** (30–60 Hz). The mouth opens with it, the body swells a little on each syllable, and the ears and tuft follow with a lag. Loud stressed syllables add a small hop. At `0` the mouth rests in a closed smile. The input is smoothed internally (45 ms), so raw meter values are fine. |
| `mood` | number `0..3` | `0` neutral, `1` delighted, `2` curious, `3` sheepish (rounded). Brows, eyes, mouth width, ears and posture blend over about 0.45 s, and the mood stays visible while Kibo talks and gestures. |
| `lookX`, `lookY` | number `-1..1` | Gaze when no pointer is present: `-1` is screen left or up, `1` is screen right or down. The eyes lead, then the face turns, then the body leans. Use them to make Kibo glance at what is being shown. |
| `followPointer` | bool, default `true` | When a pointer is present (a web page), the eyes and head follow it instead of `lookX`/`lookY`. |
| `wave`, `pointLeft`, `pointRight`, `pointUp`, `nod`, `shrug`, `cheer`, `think`, `surprise` | triggers | Short, bouncy, overshooting one-shots (1.0–2.0 s) that return to the talking pose by themselves. Firing another gesture interrupts the current one, with a 0.12 s blend. Re-firing the gesture that is already playing does nothing, so wait for it to finish (or fire another gesture first) to repeat it. `pointLeft` and `pointRight` mean **screen** left and right, and `pointUp` points up and to screen right. |

Gestures add to the talking pose, so Kibo keeps talking (and keeps the mood) through a point or a wave. `surprise` and `cheer` swap the mouth for an O or a grin for their length. Kibo emits `gesture` (with the gesture name as `data`) when one starts. Breathing and blinks run on their own, at uneven intervals with an occasional double blink, including while talking.

### Feeding `talk` from a voice

On a web page, read the loudness every frame with an `AnalyserNode` and set it:

```js
const el = document.querySelector('wisp-player');          // <wisp-player src="mascot-presenter.wisp.json">
el.addEventListener('wisp-ready', ({ detail: { player } }) => {
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  ctx.createMediaElementSource(narration).connect(analyser).connect(ctx.destination);   // narration: your <audio> element
  const buf = new Float32Array(analyser.fftSize);
  (function tick() {
    analyser.getFloatTimeDomainData(buf);
    const rms = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
    const db = 20 * Math.log10(rms || 1e-6);
    player.set('talk', Math.min(1, Math.max(0, (db + 45) / 30)));   // about -45 dBFS -> 0, -15 dBFS -> 1
    requestAnimationFrame(tick);
  })();
  player.fire('wave');
});
```

For a video, measure the narration once at 30 Hz with ffmpeg (1600 samples per value at 48 kHz) and turn the values into a sim script:

```sh
ffmpeg -i narration.wav -ac 1 -af "aresample=48000,asetnsamples=n=1600:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=rms.txt" -f null -
```

```js
// rms.txt -> kibo.sim.json: one `set` per 1/30 s, plus your gesture cues
import fs from 'node:fs';
const db = [...fs.readFileSync('rms.txt', 'utf8').matchAll(/RMS_level=(\S+)/g)].map((m) => Number(m[1]));
const steps = db.map((d, i) => ({ at: +(i / 30).toFixed(3), set: { talk: Number.isFinite(d) ? +Math.min(1, Math.max(0, (d + 45) / 30)).toFixed(2) : 0 } }));
steps.push({ at: 1.2, fire: 'wave' }, { at: 4.0, set: { lookX: 0.8 } }, { at: 4.2, fire: 'pointRight' });
const until = Math.max(...steps.map((s) => s.at)) + 1;   // let the last gesture finish
fs.writeFileSync('kibo.sim.json', JSON.stringify({ seed: 1, until, steps: steps.sort((a, b) => a.at - b.at) }));
```

Tune `-45` and `30` to the recording: a quiet line should barely part the lips, and a loud one should open the mouth wide.

### Compositing on a transparent background

The artboard has no background, so render with alpha and lay Kibo over the footage in your editor:

```sh
./bin/wisp.mjs record examples/mascot/mascot-presenter.wisp.json --script kibo.sim.json -o kibo.mov    # ProRes 4444 with alpha
./bin/wisp.mjs record examples/mascot/mascot-presenter.wisp.json --script kibo.sim.json -o kibo.webm   # VP9 with alpha (web)
./bin/wisp.mjs record examples/mascot/mascot-presenter.wisp.json --script kibo.sim.json -o frames/     # PNG sequence
```

`.mp4` and `.gif` have no alpha and are flattened onto white. Kibo stands on the bottom edge of the frame (the soft ground shadow is part of the artwork), so anchor the layer at its bottom centre and scale it. Every gesture stays at least 4 px inside the frame in every mood, so no edge ever cuts a paw. Confetti particles may drift out as they fade. It stays readable down to about 160 px tall. [`mascot-presenter-demo.sim.json`](mascot-presenter-demo.sim.json) is a 12-second sample that talks through a made-up voice envelope while waving, pointing right, nodding and cheering: record it to see the whole range.

### Verifying

`./bin/wisp.mjs check examples/mascot/mascot-presenter.wisp.json` runs four scripts:
- [`mascot-presenter.sim.json`](mascot-presenter.sim.json): talk, look, pointer and moods.
- [`mascot-presenter-talk.sim.json`](mascot-presenter-talk.sim.json): 7 s of a 30 Hz voice envelope, with the mouth open on loud syllables and closed in pauses, a blink mid-sentence and shape changes.
- [`mascot-presenter-gestures.sim.json`](mascot-presenter-gestures.sim.json): every gesture alone, then a chain where each one interrupts the last.
- The demo.

Rebuild after editing with `node examples/mascot/build-presenter.mjs`; it rewrites the presenter document and its four scripts, and nothing else.

## Reusing the component

Copy `components.mascot` into your own Wisp document (or import `buildMascotComponent()` from [`mascot-component.mjs`](mascot-component.mjs)) and place as many `{ "type": "instance", "of": "mascot", "x": …, "y": …, "scaleX": …, "scaleY": …, "inputs": { "mood": … } }` nodes as your UI needs. Map `mood` to a constant or parent expression, leave `followPointer` enabled for live cursor tracking, and listen for `poked` events with `{ "on": "event", "name": "poked" }` when you want the host scene to respond to clicks. Verify changes locally with `./bin/wisp.mjs sim examples/mascot/mascot.wisp.json --script examples/mascot/mascot.sim.json --check-continuity` and `./bin/wisp.mjs sheet examples/mascot/mascot.wisp.json -o out.png --component mascot --layer mood`.
