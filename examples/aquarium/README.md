# Glasswater Aquarium

![Glasswater Aquarium, from feeding time to lights out](../../docs/media/aquarium.gif)

Five fish share a planted glass tank. Pip, the orange emberfish, follows the pointer. Veil
gives it a wide berth and retreats into the kelp when startled. Moss takes the long way around.
The silver minnows swim as a pair and briefly split up when food arrives.

- Hover over the water to follow Pip or give Veil a nudge.
- Tap open water to drop three pellets from the surface above the tap. Fish race to intercept
  them. Missed pellets settle on the sand and fade.
- Press a fish or sweep the pointer quickly back and forth across the glass to scatter the tank.
- Turn on night mode to light the brass lamp and let the fish rest near the floor.

## Host contract

| Input | Type | Behavior |
| --- | --- | --- |
| `feed` | trigger | Drop a batch of three at the center of the surface during the day. A batch that is still falling or fading takes priority. |
| `night` | boolean, default `false` | Dim the tank, light the lamp, and settle the fish. Set it back to `false` to wake the tank. |

Forward pointer move, down, up, cancel and leave in 720×480 artboard coordinates, or use Wisp Player’s
pointer handling. Feeding and startling are daytime interactions. Inputs prefixed with `_` are
internal, and the scene has no string inputs.

The root emits `fed` once per pellet eaten, with `data.pellet` equal to 1, 2 or 3. It emits
`startled` once when the tank starts scattering. Daytime is a living idle. At night, once the last
bubbles and springs finish, `instance.settled` lets the host pause its frame loop.

## Run and verify

Open the document in Studio and use **feed** and **night** in its input controls. A Wisp Player host
can use `player.fire("feed")` and `player.set("night", true)`.

```sh
./bin/wisp.mjs dev examples/aquarium/aquarium.wisp.json
mkdir -p out/aquarium
./bin/wisp.mjs check examples/aquarium/aquarium.wisp.json --strict --sheet out/aquarium/states.png
./bin/wisp.mjs sheet examples/aquarium/aquarium.wisp.json -o out/aquarium/light.png --layer light --scale 1 --cols 3 --frames 3
```

| Script | Proof |
| --- | --- |
| [Tour](aquarium-tour.sim.json) | Follow, fish tap, water tap, feeding, pointer exit and re-entry, host feed, fast shake, night and dawn |
| [Feeding](aquarium-feeding.sim.json) | Pip moves toward a falling pellet, successful bites emit `fed`, and an unreachable pellet lands and fades |
| [Turning](aquarium-turning.sim.json) | The side profile narrows mid-turn and widens facing the new direction, pointer exit and return stay calm, and the tank settles at night |

The document is generated from vector paths and motion settings in [build.mjs](build.mjs).
Regenerate it with `node examples/aquarium/build.mjs`. To record the tour, run
`node examples/aquarium/record-media.mjs` from the repository root.
