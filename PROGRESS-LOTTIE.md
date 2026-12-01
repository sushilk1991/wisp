# Lottie importer progress

All counts refer to the same 47-file corpus. The provisional threshold is a worst-probe foreground mean of at most 5% and at most 20% of foreground pixels over a 16/255 delta. Import success means the CLI wrote a document that passed `wisp validate` semantics. Threshold success can include an explicitly reported loss if its rendered result stays within budget.

| Date | Build step | Valid imports | Within threshold | Five worst files and reason |
| --- | --- | ---: | ---: | --- |
| 2026-12-01 | 2. CLI and static scopes | 47/47 | 7/47 | `properties-gradient-ease` (100.0%, LOTTIE_SHAPE at Shape Layer 1: shape item gf (Gradient Fill 1) is outside the static shape subset)<br>`shape-style-gradient-radial-highlight` (100.0%, LOTTIE_SHAPE at Shape Layer 1: shape item gf (Gradient Fill 1) is outside the static shape subset)<br>`useanimations-download` (99.6%, LOTTIE_PRECOMP at Layer 2: precomposition layer omitted)<br>`noto-basketball` (99.6%, LOTTIE_MATTE at ball 2: track matte relationship omitted)<br>`noto-red-heart` (99.5%, LOTTIE_SHAPE at Heart: shape item sh (Path 1) is outside the static shape subset) |
