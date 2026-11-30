# Wisp Text Conformance Test Font

- **File**: `WispTestSans-Regular.ttf` (16.2 KB)
- **Derived from**: Lato Regular v1.105 (by tyPoland Łukasz Dziedzic)
- **Source URL**: https://github.com/google/fonts/tree/main/ofl/lato (and https://www.latofonts.com/)
- **License**: SIL Open Font License, Version 1.1 (see `OFL.txt`). Renamed to `WispTestSans-Regular.ttf` as a Modified Version per OFL §3.
- **Included code points**: Printable ASCII (`U+0020–007E`), degree sign (`°`, `U+00B0`), and composite accented glyphs `Ä` (`U+00C4`) and `é` (`U+00E9`).
- **Tables**: `head`, `maxp`, `hhea`, `hmtx`, `loca`, `glyf` (simple + composite outlines), `cmap` (format 4), and `kern` (format 0, including `AV` = −136 and `To` = −210 at `unitsPerEm = 2000`).
- **Subsetting command**:
  ```sh
  pyftsubset Lato-Regular.ttf \
    --unicodes="U+0020-007E,U+00B0,U+00C4,U+00E9" \
    --no-hinting \
    --legacy-kern \
    --drop-tables+=GPOS,GSUB,GDEF,DSIG \
    --output-file=WispTestSans-Regular.ttf
  ```
