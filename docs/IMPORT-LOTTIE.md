# Import Lottie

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
| Non-affine time remaps | Approximated | `noto-glowing-star` |
| Opaque geometric masks and one opaque unstroked alpha silhouette | Mapped | `layers-mask`, [authored composition checks](../test/cli/import-lottie.test.ts) |
| Mask union and complex track mattes | Dropped | `layers-mask-multiple`, `layers-matte-above` |
| Duration markers and point markers | Clips and events | `noto-two-hearts`, [authored composition checks](../test/cli/import-lottie.test.ts) |
| dotLottie v1/v2 animation selection and package metadata | Animation mapped; metadata dropped | [dotlottie-v1](../test/lottie/fixtures/dotlottie-v1.lottie), [dotlottie-v2](../test/lottie/fixtures/dotlottie-v2.lottie) |
| Gradient strokes and images | Dropped | `shape-style-stroke-gradient`, `layers-image-layer` |
| Live text, audio, 3D, expressions, effects and slots | Dropped | [declared-loss](../test/lottie/fixtures/declared-loss.json) |
| Repeaters, merge paths and blend modes | Dropped | [declared-loss](../test/lottie/fixtures/declared-loss.json), `noto-party-popper` |
<!-- END GENERATED COVERAGE -->
