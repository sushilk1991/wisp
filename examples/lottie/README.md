# Two Hearts

The imported motion and parenting play in one layer. The reaction layer lifts the hearts on hover
and tucks them in while pressed. A spring-damped binding tilts the whole group toward the pointer.

```sh
./bin/wisp.mjs dev examples/lottie/two-hearts.wisp.json
./bin/wisp.mjs check examples/lottie/two-hearts.wisp.json --sheet out/two-hearts.png
```

The [browser example](index.html) also runs on the Vite dev server after `pnpm build:runtime`.
Run `node examples/lottie/build.mjs` to regenerate the example from the Google Noto source. The
[simulation](two-hearts.sim.json) checks five moments, including moving inherited rotation during
hover and press. The [contact sheet](../../docs/import-lottie/showcase.png) uses its snapshots.

Two Hearts (U+1F495) is by Google Noto Emoji under CC BY 4.0. The Wisp example is an adaptation.
[Original Lottie](https://fonts.gstatic.com/s/e/notoemoji/latest/1f495/lottie.json) · [Attribution and licence](../../docs/import-lottie/LICENCES.md).
