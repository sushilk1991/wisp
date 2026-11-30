# Sparrow — an instrument cluster

![Sparrow being driven: throttle drag, regen sparks, mode chips, warning, night](../../docs/media/cluster.gif)

Sparrow is the instrument cluster of a fictional electric cargo scooter, in one 960×480 Wisp document
([`cluster.wisp.json`](cluster.wisp.json)). The dial is warm paper with one coral accent, and it inverts
to ink at night. It behaves like real instrumentation. The needle overshoots by a few degrees and
settles. The big digits count through every value on their own critically damped spring, so they
never jump or overshoot. The coral arc is tied to the needle, so the two always agree. The gauges ease
in.

What is on it:

- **Speed dial**: a 0–60 km/h arc and floating needle, big live digits and a mode label.
- **Mode cap marker**: an outer band and a marker that swing to 25, 45 or 60 km/h for Eco, City or Boost.
- **Boost redline**: a coral zone from 50 to 60 km/h that appears only in Boost.
- **Charge ring** (left): drawn with stroke trim. It turns coral once the *displayed* charge drops below 20 %.
- **Range bar**: drawn with stroke trim and labelled with live kilometres.
- **Regen meter** (right): fills backwards, and sparks fly off its tip while the scooter is moving.
- **Status line**: reads "check tyres" while the warning is active.
- **Throttle grip** (right edge): drag it to set the speed. Host-driven speed moves it too.
- **Mode chips** (bottom): Eco, City and Boost are three instances of one `chip` component. A pill slides between them and stretches as it travels.
- **Telltales** (top): turn arrows that tick (two instances of a `signal` component), a low-beam lamp whose beams draw on, and a warning triangle that pulses three times.

With the turn signal off and nothing changing, the document reaches rest (`settled`), so a host can
stop its frame loop. There is no idle loop burning battery.

## Host contract

| Input | Type | Meaning |
|---|---|---|
| `speed` | number 0–60 | km/h. The throttle grip writes it too. |
| `charge` | number 0–100 | battery %; coral below 20 (with hysteresis to 21.5) |
| `range` | number 0–120 | km left |
| `regen` | number 0–1 | regenerative braking, shown as 0–3 kW. Sparks appear above 0.04 while `speed > 1`. |
| `mode` | number 0–2 | 0 Eco, 1 City, 2 Boost. The chips write it too. |
| `turn` | number −1, 0, 1 | left, off, right |
| `lights` | bool | low-beam telltale |
| `night` | bool | paper → ink, 0.9 s crossfade |
| `warn` | trigger | three lamp pulses and the status message for about 3.4 s (a `warn` fired while the alert is still showing is ignored) |

`dragging` is internal: it is true only while the grip is held.

**Pointer.**
- *Throttle*: press anywhere on the throttle rail or grip, then drag up and down. The pointer can leave the rail while it is held. Releasing, or a cancelled touch, lets go.
- *Mode*: click a chip to set the mode.

**Events.**

| Event | When |
|---|---|
| `mode` | a mode is entered (data `eco`, `city` or `boost`) |
| `throttle` | the grip is pressed |
| `warning` | the warning starts |
| `lowBattery` | the charge ring turns coral |

## Run it

```sh
./bin/wisp.mjs dev examples/cluster/cluster.wisp.json              # play with it in the browser
./bin/wisp.mjs describe examples/cluster/cluster.wisp.json         # the contract as prose + state diagrams
./bin/wisp.mjs render examples/cluster/cluster.wisp.json -o out.png --t 2 \
  --set speed=38 --set mode=2 --set regen=0.5 --set night=true
```

The document is generated: edit [`build.mjs`](build.mjs) and run `node examples/cluster/build.mjs`.
It writes the JSON and embeds printable ASCII from the repository's test font. The build script owns
the night theme: every colour is written as a role (`@ink`, `@paper`, …), and one pass turns those
roles into the day colours plus a single `night` pose. That makes the theme layer the only writer of
those colours.

## Verification

Every script passes with `--check-continuity` and no overrides:

```sh
for s in drive throttle modes telltales gauges tour; do
  ./bin/wisp.mjs sim examples/cluster/cluster.wisp.json --script examples/cluster/sim/$s.sim.json --check-continuity --no-snapshots
done
```

| Script | What it proves |
|---|---|
| `drive` | needle overshoot then settle, digit roll, arc tied to the needle, retargeting mid-flight, rest |
| `throttle` | press, drag past the rail, release elsewhere, move after release, cancelled touch, leave mid-drag |
| `modes` | chip clicks, pill slide and stretch, cap marker, redline, chip press squish |
| `telltales` | left/right ticking, lamp draw-on, warning sequence, night inversion including inside components |
| `gauges` | charge, range and regen readouts, sparks, low-battery hysteresis |
| `tour` | the scripted drive recorded into the GIF |

The GIF is made by [`record.mjs`](record.mjs): `wisp record`, then a two-pass ffmpeg palette and
gifsicle.
