# Wisp UI Kit

Nine production-style interactive UI components authored as standalone `.wisp.json` documents sharing one cohesive visual and motion design system.

![Wisp UI Kit contact sheet on dark and light surfaces](./out/kit.png)

## Design System

Every component shares the same palette, geometry grid, and motion grammar:

- **Surfaces**: Transparent artboards (`"background": null`) so each control drops directly onto dark (`#0F1218`) or light (`#F6F8FB`) UI without re-authoring.
- **Shared Palette**:
  - Surface & chrome: `$surface` `#1C2230`, `$surfaceHover` `#252E42`, `$track` `#2B354A`, `$border` `#3C4863`
  - Foreground: `$ink` `#F4F7FC`, `$inkMuted` `#8F9DB8`
  - Accents: `$accent` `#5B6CFF`, `$accentBright` `#8290FF`, `$accentDeep` `#3E4CE0`, `$rose` `#F43F6E`, `$roseBright` `#FF789C`, `$emerald` `#22C58B`, `$amber` `#F5B841`
- **Grid & Proportions**: 8 px grid, `14–24 px` radii, `2–4.5 px` rounded strokes.
- **Motion**: Quick, tactile product timing (`120–320 ms`) with crisp overshoot, springs, and `output: "lag"` secondary motion.

---

## Engine Compatibility (`0.2-preview` Text)

> [!NOTE]
> `download-button`, `slider`, and `bell` use live `TextNode` readouts (`type: "text"` + embedded `fonts`, SPEC §18). **Text nodes require the 0.2 preview**, available in both TypeScript and Rust/WASM. Each document embeds a ~2.5 KB glyph subset (`0–9`, `%`) of `WispTestSans-Regular.ttf` (derived from Lato Regular v1.105, SIL Open Font License 1.1) via `wisp font embed`. The remaining 6 components are pure Wisp `0.1`.

## Host Contracts

| Component | Artboard | Inputs | Triggers | Events | Pointer Interactions | Key Wisp Features |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`like-button`** | `128×128` | `liked: bool` (`false`) | — | `like`, `unlike` | Hover lift, press squash, click toggles `liked` | Multi-layer machine (`feel` + `state`), path morph, emitter `colors` burst |
| **`toggle`** | `160×96` | `on: bool` (`false`) | — | `change` (bool) | Press squash, click toggles `on` | Animated linear gradient (`fill.stops.*.color`, `x1`/`x2`), spring knob stretch, sun/moon cross-fade |
| **`checkbox`** | `128×128` | `checked: bool` (`false`), `indeterminate: bool` (`false`) | — | `change` (bool) | Click clears `indeterminate` and toggles `checked` | `stroke.trimEnd` draw-on with overshoot, check ↔ dash path morph |
| **`download-button`** | `160×160` | `progress: number` (`0..1`, `smooth: 0.08`) | `start`, `reset` | `start`, `done` | Click fires `start` when idle | Smoothed number input, clockwise `trimEnd` ring, live `${progress*100:0}%` `TextNode` (`0.2-preview`) with change pop, emerald check + pulse |
| **`slider`** | `320×128` | `value: number` (`0..1`, default `0.35`) | — | `change` | `pointerdown` on track/thumb + `pointermove` scrubs `value` from `pointer.x`; `pointerup` releases | Pure-expression draggable control, spring thumb & fill, dynamic tooltip with `output: "lag"` tilt and live `${value*100:0}` `TextNode` (`0.2-preview`) that pops as it scrubs |
| **`tab-bar`** | `368×96` | `active: number` (`0..3`, `smooth: 0.055`) | — | `change` (`0..3`) | Click any of 4 tabs to select | Smoothed input + pill stretch-and-catch-up bindings, 4 per-tab signature animations (door open, lens sweep, ringing bell w/ lagging clapper, nodding profile) |
| **`bell`** | `128×128` | `count: number` (`>= 0`, default `0`) | `ring` | `ring` | Click fires `ring` and increments `count` | `output: "lag"` pendulum clapper, orthogonal `motion` + `badge` layers, live `${count:0}` `TextNode` (`0.2-preview`) badge with overshoot and count-change pop |
| **`loaders`** | `160×160` | `kind: number` (`0..2`, default `0`) | — | — | Click cycles `0 → 1 → 2 → 0` | `0`: orbiting dots, `1`: chasing `trimOffset`/`trimEnd` ring, `2`: morphing organic blob; seamless `time`-driven rotation |
| **`menu-toggle`** | `128×128` | `open: bool` (`false`) | — | `change` (bool) | Click toggles `open` | Bowed quadratic-curve mid-keyframes so top/bottom bars travel on curved arcs while the center bar trims to midpoint |

---

## Running & Verifying

From the repository root:

```bash
# Live interactive preview of any component (try slider, tab-bar, like-button, menu-toggle)
pnpm wisp dev examples/ui-kit/slider.wisp.json

# Validate, lint, and run continuity-checked simulations on all 9 components
for c in like-button toggle checkbox download-button slider tab-bar bell loaders menu-toggle; do
  pnpm wisp validate examples/ui-kit/$c.wisp.json
  pnpm wisp lint examples/ui-kit/$c.wisp.json
  pnpm wisp sim examples/ui-kit/$c.wisp.json --script examples/ui-kit/sim/$c.sim.json --check-continuity
done

# Regenerate all 9 documents + sims from source generator and re-render contact sheets
node examples/ui-kit/build.mjs
pnpm exec tsx examples/ui-kit/render-kit.ts
```

### Inspection Sheets

- Kit overview on dark & light surfaces: [out/kit.png](./out/kit.png)
- 6-frame motion inspection strips: [out/motion-strip.png](./out/motion-strip.png)
