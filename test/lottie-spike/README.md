# Two Hearts import spike

Two Hearts (U+1F495) is an animation by Google Noto Emoji under CC BY 4.0. The original Lottie JSON is vendored byte-for-byte. The Wisp conversion and the contact sheet are adaptations of that animation. [Original JSON](https://fonts.gstatic.com/s/e/notoemoji/latest/1f495/lottie.json) · [Google's licence notice](https://googlefonts.github.io/noto-emoji-files/?view=docs) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The fixture has ten painted paths on two shape layers. Each shape layer is parented to a separately animated null. Translation, rotation and scale retain the source's temporal curves as editable Wisp tracks. The converter simplifies four nearly straight spatial position segments to their chords. The largest control-point deviation from a chord is 0.0005965 source pixels, rounded up. The zero-duration `rest` marker is recorded as omitted metadata.

## Reproduce

The Phase 2 importer replaces the spike converter. Use the corpus runner to recheck Two Hearts through the production CLI.

```sh
pnpm exec tsx test/lottie/cache.ts
pnpm exec tsx test/lottie/compare.ts out/lottie-corpus/two-hearts noto-two-hearts
```

The historical Phase 1 evidence below was produced with Chromium 159.0.8154.6 on Linux. [Editable Wisp document](two-hearts.wisp.json) · [Contact sheet](contact-sheet.png) · [Full measurements](metrics.json). Both sides rendered on the transparent 1024 × 1024 artboard. The eight samples are equally spaced over the half-open playback interval and include fractional frames. Re-seeking to the first frame after the last produced a byte-identical reference PNG.

| Measurement across eight samples | Mean | Worst frame |
| --- | ---: | ---: |
| Full-canvas mean difference | 0.03198% | 0.03706% |
| Foreground mean difference | 0.07248% | 0.08149% |
| Foreground pixels above 16/255 difference | 0.34676% | 0.40161% |
| Foreground mean difference with linearized timing | 16.62362% | 24.59677% |
| Foreground mean difference with parent rotations held at their initial values | 2.36199% | 5.37573% |

Per-pixel difference is the largest absolute premultiplied RGB or alpha delta, normalized by 255. Foreground is the union of nonzero alpha pixels. The amplified diff shows faint contours and edges in all eight rows. That pattern is consistent with the expected rasterizer differences. The original run rounded static RGB channels to the nearest byte and measured 0.45973% foreground mean error. Using the reference SVG renderer's floor rule reduced it to 0.07248%. [lottie-web source](https://github.com/airbnb/lottie-web/blob/bede03d25d232826e0c9dca1733d542d8a7754fb/player/js/elements/helpers/shapes/SVGElementsRenderer.js#L105-L112).

This fixture substantiates animated 2D parenting and the temporal mapping for these transforms. Painted parents with interleaved siblings, general curved motion, composition timing and a corpus pass threshold remain open.
