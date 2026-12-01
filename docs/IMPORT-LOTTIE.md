# Import Lottie

`wisp import lottie` converts supported Lottie shape animation into editable Wisp nodes, clips and
tracks. It accepts JSON or a dotLottie archive. This is a conversion you run while authoring. The
player loads the resulting Wisp document.

```sh
./bin/wisp.mjs import lottie motion.json -o motion.wisp.json --report motion.import.json
./bin/wisp.mjs import lottie icons.lottie --animation download -o download.wisp.json --report download.import.json
./bin/wisp.mjs validate motion.wisp.json
./bin/wisp.mjs lint motion.wisp.json
```

With a package that includes the command, use `wisp import lottie`. Without `--animation`, the
importer selects the archive's configured initial animation or the first animation in its manifest.
The command accepts `--json` for script use. A successful conversion can report fidelity warnings.
Invalid input or an output that fails Wisp validation returns a nonzero exit code before writing a
document. The archive reader bounds expansion, reads the allowed ZIP entries in memory, and neither
evaluates expressions nor loads remote assets.

The report contains `warnings` and `diagnostics`. Each approximation or omission has a
`LOTTIE_…` code, a source JSON pointer, a reason, and a layer name when it belongs to a layer.
For example, an image layer at `/layers/0` reports `LOTTIE_IMAGE` with its name. Root markers and
archive metadata have source pointers of their own. DotLottie reports also identify the selected
animation.

## Feature coverage

<!-- BEGIN GENERATED COVERAGE -->
| Feature | Treatment | Fixture evidence |
| --- | --- | --- |
| Shape layers, groups, rectangles, ellipses and solid layers | Mapped | `shapes-group-order`, `shapes-rectangle-round`, `shapes-ellipse`, `layers-solid-layer` |
| 2D parenting, split position, skew and layer in/out | Mapped | `layers-parent-interleaved`, `layers-null-parent`, `transform-position-split`, `transform-group-skew-axis`, `layers-time-range` |
| Cubic easing, per-axis easing, hold keys and fixed-topology paths | Mapped | `properties-bezier-ease`, `properties-multidimensional-ease`, `properties-position-hold` |
| Solid fills, fill rules, common strokes and constant dash lengths | Mapped | `shape-style-winding-evenodd`, `shape-style-stroke-dash` |
| Linear/radial fill gradients in supported scopes | Mapped | `properties-gradient-ease`, `shape-style-gradient-linear-alpha`, `shape-style-gradient-radial-highlight` |
| Rounded stars and stable animated outline topology | Mapped or sampled | `shapes-star-round`, [sampled-polystar](../test/lottie/fixtures/sampled-polystar.json) |
| Curved position and path orientation | Sampled | `properties-position-path-ease`, `properties-position-path-auto-orient` |
| Stroke trim, including common sequential trim | Mapped with limits | `shape-modifiers-trim-simultaneously`, `useanimations-check` |
| Nested and repeated precomps, in-point, positive stretch and viewport | Flattened | `layers-precomp-nested`, `layers-precomp-time-start`, `layers-precomp-time-stretch` |
| Layer, group and precomp opacity | Single draw exact, multiple draws approximated | [group-opacity](../test/lottie/fixtures/group-opacity.json) |
| Non-affine time remaps | Approximated | `noto-glowing-star` |
| Opaque geometric masks and one opaque unstroked alpha silhouette | Mapped | `layers-mask`, [authored composition checks](../test/cli/import-lottie.test.ts) |
| Mask union and complex track mattes | Dropped | `layers-mask-multiple`, `layers-matte-above` |
| Duration markers and point markers | Clips and events | `noto-two-hearts`, [authored composition checks](../test/cli/import-lottie.test.ts) |
| dotLottie v1/v2 animation selection and package metadata | Animation mapped; metadata dropped | [dotlottie-v1](../test/lottie/fixtures/dotlottie-v1.lottie), [dotlottie-v2](../test/lottie/fixtures/dotlottie-v2.lottie) |
| Gradient strokes and images | Dropped | `shape-style-stroke-gradient`, `layers-image-layer` |
| Live text, audio, 3D, expressions, effects and slots | Dropped | [declared-loss](../test/lottie/fixtures/declared-loss.json) |
| Repeaters, merge paths and blend modes | Dropped | [declared-loss](../test/lottie/fixtures/declared-loss.json), `noto-party-popper` |
<!-- END GENERATED COVERAGE -->

A duration marker becomes a named one-shot clip and trigger. Fire `playPlayback` to return to the
original once-through clip. A point marker in range becomes a playback event. Precomps flatten into
editable groups with viewport clipping. Positive stretch and affine remaps can retain their clocks.
A non-affine remap uses the ordinary placement clock where available and records that fallback.
Retimed component reuse is deferred.

A sampled spatial curve or polystar can generate short continuous key segments. A geometric clip
covers one opaque additive mask, intersecting masks, or a simple opaque unstroked alpha silhouette.
Complex alpha or luma mattes, union, subtract, inversion, expansion and feathering have report entries
and may leave a visibly different image. Stroke trim does not trim the fill. Animated dash lengths
are held at their first value, and Wisp applies its own miter limit. Unsupported paint scope, gradient
stop topology, morph topology, gradient strokes, and source-only compositing can also change the
picture. The [coverage tests](../test/lottie/coverage.ts) tie the table to corpus and authored fixtures.

### Group opacity

Lottie’s SVG renderer applies layer, group and precomp opacity to the composite. Wisp’s group opacity
multiplies into each paint operation. A single fill or stroke preserves the operation, subject to
rasterizer rounding. A translucent scope with multiple possible draws reports `LOTTIE_GROUP_OPACITY`
at the opacity property. A fill and stroke on one shape count as separate draws.

The [opacity fixture](../test/lottie/fixtures/group-opacity.json) measured **6.677%** foreground mean
difference and **26.595%** affected pixels. In the overlap of the layer, group and precomp examples,
reference RGBA was `[0,0,255,128]` and Wisp was `[85,0,170,191]`. At the single-draw control the
values were `[0,0,255,128]` and `[0,0,255,127]`.

## Interactive Two Hearts

The [example](../examples/lottie/) imports Google Noto Emoji's Two Hearts. A second state machine lifts
the hearts on hover and tucks them in when pressed, and a spring-backed pointer binding tilts them.
The imported timeline keeps playing underneath. The [simulation](../examples/lottie/two-hearts.sim.json)
asserts both the reaction and the inherited motion. The 438 L202 lint warnings on this example are
short continuous samples of the imported spatial curves. Its continuity check passes with no overrides.

```sh
./bin/wisp.mjs dev examples/lottie/two-hearts.wisp.json
./bin/wisp.mjs check examples/lottie/two-hearts.wisp.json --sheet out/two-hearts.png
```

[Three snapshots from the continuity-checked simulation](import-lottie/showcase.png).

## Corpus results

Measured 2 December 2026 on Linux with Chromium 159.0.8154.6. All **47/47** sources imported and
validated. **37/47** are within their calibrated fidelity budgets, including 28 with no reported
visual loss and nine with reported approximations or omissions. Ten known misses retain specific
report entries and per-file regression ceilings. All 453 probes were measured.

| Cohort | Files | Observed maxima, mean / affected | CI limit, mean / affected |
| --- | ---: | ---: | ---: |
| Supported vector | 25 | 0.442% / 0.926% | 0.55% / 1.40% |
| Supported gradient | 3 | 0.791% / 0.000% | 0.95% / 1.00% |
| Reported, small drift | 7 | 0.462% / 2.597% | 0.60% / 3.30% |
| Reported, orientation or production composition | 2 | 2.455% / 8.175% | 3.05% / 10.25% |
| Reported misses | 10 | Per file | Per file |

The ordinary-vector and gradient mean limits leave 24% and 20% margin over their measured maxima.
The vector affected-pixel limit leaves 0.47 percentage points for edge rasterization. The gradient
affected limit leaves a 1-point allowance from zero. The two passing reported cohorts leave roughly
24–30% above their measured mean and affected maxima. For each known miss, the gate uses its measured
worst values plus 5% relative margin and 0.25 percentage points, rounded up to a tenth and capped at
100%. The [committed gate](../test/lottie/gate.ts) and [baseline](../test/lottie/baseline.json) also
compare the reported code, category, pointer and layer per file. A new finding or a degraded image
can therefore fail CI independently. Deliberately linearized timing and frozen parents measured
24.42% and 5.34% mean on Two Hearts and both failed its 0.55% budget.

| Known miss | Worst foreground mean | Main reported losses |
| --- | ---: | --- |
| Image layer | 98.37% | Image omitted |
| Gradient stroke | 91.27% | Gradient stroke omitted |
| Matte above | 67.44% | Stroked track matte omitted |
| Noto Glowing Star | 62.38% | Non-affine clock fallback and matte omissions |
| Noto Fire | 62.16% | Matte and gradient stroke omissions |
| Multiple masks | 40.80% | Mask union omitted |
| Noto Party Popper | 32.29% | Mattes and blend mode omitted |
| Noto Basketball | 19.35% | Non-affine clock fallback and matte omissions |
| Noto Waving Hand | 18.57% | Matte omitted |
| Noto Partying Face | 17.51% | Mattes omitted |

Run the same gate locally.

```sh
pnpm exec playwright install chromium
pnpm exec tsx test/lottie/cache.ts
pnpm exec tsx test/lottie/compare.ts out/lottie-corpus/review
pnpm exec tsx test/lottie/gate.ts out/lottie-corpus/review/summary.json
```

The reference is checksum-pinned lottie-web 5.13.0 in headless Chromium. It uses the light SVG build
with the full SVG build reserved for one pinned expression-free auto-orientation fixture.
The comparison uses eight equally spaced frames plus probes on either side of root layer cuts.
Both sides render at the same size. Foreground mean is the largest premultiplied colour or alpha
difference per pixel, averaged over the union of visible pixels. Affected counts pixels with a
delta above 16/255. Reference repeat seeks, valid imports and nonempty samples are required.
This corpus measures specific exports at sampled times. Complex retiming, paint scope and
compositing in other exports still need independent test files.

[All 47 middle-frame pairs](import-lottie/overview.png) ·
[Best](import-lottie/best.png) · [Median](import-lottie/median.png) ·
[Worst supported](import-lottie/worst-supported.png) · [Fixed stretched precomp](import-lottie/precomp-stretch.png) ·
[Reported image miss](import-lottie/missing-image.png).

[Source URLs and fixture licences](../test/lottie/corpus.json) ·
[Evidence attribution](import-lottie/LICENCES.md) · [Build progress](import-lottie/PROGRESS-LOTTIE.md) ·
[Spec proposal](import-lottie/PLAN-LOTTIE.md#spec-proposals).
