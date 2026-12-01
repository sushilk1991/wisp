# Lottie fidelity corpus

The 47 checksum-pinned JSON files in `corpus.json` have their original URLs and licences recorded there. The LottieFiles `data/` fixtures are CC0. Google Noto Emoji is CC BY 4.0 and the sheets identify Google and indicate adaptation. The useAnimations MIT artwork is fetched for testing. The committed review images carry [source credits and licence notices](../../docs/import-lottie/LICENCES.md). See [corpus provenance](../../docs/import-lottie/PLAN-LOTTIE.md#corpus).

```sh
pnpm exec playwright install chromium
pnpm exec tsx test/lottie/cache.ts
pnpm exec tsx test/lottie/compare.ts out/lottie-corpus/latest
pnpm exec tsx test/lottie/gate.ts out/lottie-corpus/latest/summary.json
```

Pass manifest IDs after the output directory to run a subset. The harness drives the bundled CLI, parses the output, and measures matching timestamps through Wisp and lottie-web’s expression-free SVG renderer. It uses equal raster dimensions up to 512 pixels on either side, supersamples small files by up to 4×, uses eight equally spaced samples, and probes layer cuts on both sides at fractional frames. Every reference probe uses a fresh player so the result is independent of the previous seek. The browser cannot reach the network. The auto-orient fixture alone uses the pinned full SVG build, after checking that the fixed input contains no expression fields. The light build lacks the hook required for auto-orient and draws that reference arrow horizontally. Each row uses the maximum normalized premultiplied RGB/alpha delta per pixel, and canvas means include transparent pixels while foreground means use the union of alpha coverage. A file is within the provisional threshold if every frame has a foreground mean at most 5% and at most 20% of the foreground differs by more than 16/255. Entirely blank references, nonrepeatable renders and unmeasured files cannot count as passing. Losses and import failures are tracked separately. The raw summary retains that provisional score for historical comparisons. The release gate checks the reviewed source findings and the tighter [cohort limits](../../docs/IMPORT-LOTTIE.md#corpus-results).

The separate authored probes `painted-parent`, `fractional-clock` and `sampled-polystar` can be selected explicitly. The first two cover the parent draw slot and the nonzero in-point. The third tests the sampled outline against the renderer. The report also includes deliberate easing and parent-rotation faults for Two Hearts.
