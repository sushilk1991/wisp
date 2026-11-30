# Fonts for the Orbit recap

| File | What it is |
|---|---|
| `Inter-Bold-subset.ttf` | Inter 28pt Bold, subset |
| `Inter-Regular-subset.ttf` | Inter 18pt Regular, subset |
| `OFL.txt` | The SIL Open Font License 1.1 that Inter is published under |

**Upstream:** Inter, © 2016 The Inter Project Authors, <https://github.com/rsms/inter>, licensed under the
SIL Open Font License 1.1 (`OFL.txt`). These are static TrueType (`glyf`) instances of the optical-size
family, cut down to printable ASCII, Latin-1, Latin Extended-A and typographic punctuation so a host can send
names such as "Åsa-Linnéa" without a missing glyph (`L215`/`L216`).

**Subset command** (fontTools):

```sh
pyftsubset Inter_28pt-Bold.ttf \
  --unicodes="U+0020-007E,U+00A0-017F,U+2013,U+2014,U+2018-201D,U+2022,U+2026,U+2190,U+2192,U+00D7" \
  --no-hinting --drop-tables+=GPOS,GSUB,GDEF,STAT,gasp,prep,DSIG \
  --output-file=Inter-Bold-subset.ttf
```

(the same for `Inter_18pt-Regular.ttf`). `build.mjs` then embeds both with `wisp font embed`, which subsets
once more to exactly the characters listed there. The OFL's "Reserved Font Name" clause does not apply: this
copy of Inter declares none.
