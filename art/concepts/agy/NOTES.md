# Antigravity — Baby Character Rig v2 (`baby.svg`)

Original character design. Canvas `viewBox="0 0 600 600"`, sitting baby centered slightly below middle, ~434 px tall (hair curl peak `y=78`, head crown `y=116` to feet bottom `y=520`; head height `205 px` ≈ **47%** of total height — textbook baby-schema proportions).

All shapes are drawn directly in canvas coordinates with **zero `transform` attributes**, **zero `<filter>` / `<mask>` / `<clipPath>` / `<text>` / `<use>` / `<image>` / CSS**, and **every `<linearGradient>` / `<radialGradient>` using `gradientUnits="userSpaceOnUse"`**. Validated and rendered to 16 pose/expression PNGs plus `sheet.png` via `tools/render.mjs` (`@resvg/resvg-js` + `pngjs`).

---

## 1. Named Palette

| Token | Hex / Stops | Use |
| :--- | :--- | :--- |
| `bgTop` / `bgBottom` | `#FFF9F0` → `#FBE9D7` | Warm sunlit cream-apricot backdrop |
| `halo` | `#E4F4EE` (fade to 0) | Soft sage-mint circular halo behind baby (gives crisp contrast for warm peach arms/feet) |
| `floorShadow` | `#C99E7A` (0.42 → 0) | Radial gradient ground shadow (no Gaussian blur filter) |
| `skinLight` / `skinMid` / `skinShade` | `#FFE4C6` → `#FFC99B` → `#EEA06D` | Head, ears, arms, hands, legs, feet (top-left light source) |
| `skinCrease` | `#DF8E5D` / `#D98456` | Subtle wrist, knee, ear, nose, and thumb crease lines |
| `lidSkin` | `#FFD1A5` → `#FFC697` → `#F5B282` | Sliding upper eyelids (`lidL`/`lidR`) |
| `soleTint` | `#F7B39B` | Soft rosy tint on baby foot pads |
| `hairLight` / `hairBase` / `hairDark` | `#8B542E` → `#6B3E22` → `#4F2B15` | Multi-swoop hair curl, brows (`#6B3E22`), caramel highlight (`#9F653C`) |
| `eyeWhite` | `#FFFDF9` | Warm sclera |
| `irisWarm` / `irisMid` / `irisEdge` | `#9A5F31` → `#5B351D` → `#3A2011` | Chestnut iris with honey lower crescent bounce (`#C48349`) |
| `pupil` / `lash` | `#23150E` / `#352015` | Deep warm espresso pupil, lashes, happy/squeeze eyes |
| `cheekBlush` / `blushStrong` | `#FF8383` / `#FF5B70` (+ `#E8586B` marks) | Everyday soft cheeks and intense love/laugh blush |
| `onesieTop` / `onesieMid` / `onesieShade` | `#69D3C2` → `#4DB9A8` → `#37978A` | Lagoon-teal onesie and puffed short sleeves |
| `bellyGlow` | `#B9F5EB` (0.32 → 0) | Soft breathing belly highlight |
| `trimCream` / `trimStitch` | `#FFF0C2` / `#E4C77B` | Collar, sleeve cuffs, leg trims, badge disc, diaper snaps |
| `badgeCoral` | `#FF8C6B` | Chest star emblem |
| `mouthFill` / `tongue` | `#8C312B` / `#FF8494` | Morphable mouth cavity and inner tongue |
| `tear` / `sweat` | `#69C5FF` / `#7CD0FF` | Glossy teardrop and flustered sweat drop |
| `heart` | `#FF4B6E` (+ `#FFC4D0` sheen) | Heart pupils and floating love heart |
| `zzz` | `#6E86B8` | Dreamy periwinkle sleepy Z paths |

---

## 2. Rig Part Tree & Pivots (`data-pivot="x,y"`)

```text
scene
├─ bg
├─ floorShadow
└─ baby                      300,455  (seat)
   ├─ legL                   246,448  (left hip — circular thigh overlap tucked behind body)
   │  └─ footL               174,492  (left ankle — sculpted foot + 4 toes)
   ├─ legR                   354,448  (right hip — circular thigh overlap tucked behind body)
   │  └─ footR               426,492  (right ankle — sculpted foot + 4 toes)
   └─ body                   300,455  (seat — arms & head are children so all ride body sway)
      ├─ torso                        (onesie, collar, neck skin bridge, chin shadow, badge, snaps)
      ├─ belly               300,410  (soft belly highlight)
      ├─ armL                210,348  (left shoulder — IN FRONT of torso; circular sleeve cap on pivot)
      │  └─ handL            164,430  (left wrist — mitten hand with distinct inner thumb)
      ├─ armR                390,348  (right shoulder — IN FRONT of torso; circular sleeve cap on pivot)
      │  └─ handR            436,430  (right wrist — mitten hand with distinct inner thumb)
      └─ head                300,308  (neck — drawn after arms so raised arms frame cheeks cleanly)
         ├─ earL             184,238
         ├─ earR             416,238
         ├─ headShape                 (sculpted baby-schema head with chubby cheeks)
         ├─ hair             300,116  (hair root — multi-swoop curl for follow-through bounce)
         └─ face             300,235
            ├─ cheekL        215,264
            ├─ cheekR        385,264
            ├─ eyeL          246,232
            │  ├─ eyeWhiteL  246,232  (rx=29, ry=32; clip target in Wisp)
            │  ├─ irisL      246,234  (r=18.5; shifts ±8 px inside eyeWhiteL; contains pupilL + 2 highlights)
            │  ├─ lidL       246,199  (slides +38 px for sleepy, +65 px for full blink; clipped to eyeWhiteL)
            │  └─ lashL      246,208
            ├─ eyeR          354,232
            │  ├─ eyeWhiteR  354,232
            │  ├─ irisR      354,234  (contains pupilR + 2 highlights)
            │  ├─ lidR       354,199
            │  └─ lashR      354,208
            ├─ browL         246,184  (#browLPath — single stroked morphable path)
            ├─ browR         354,184  (#browRPath — single stroked morphable path)
            ├─ nose          300,256
            ├─ mouth         300,282
            │  ├─ mouthShape          (dark morphable mouth fill, drawn first)
            │  └─ mouthInner          (pink morphable tongue drawn on top of mouthShape; opacity 0 at rest)
            ├─ eyesHappy     300,232  [display="none"] closed crescent laugh arcs
            ├─ eyesSqueeze   300,234  [display="none"] crying squeezed >< arcs
            ├─ heartEyeL     246,233  [display="none"] heart pupil replacement (left)
            ├─ heartEyeR     354,233  [display="none"] heart pupil replacement (right)
            ├─ blushStrong   300,264  [display="none"] intense blush + 3 diagonal marks/cheek
            ├─ tear          222,248  [display="none"] single reusable teardrop near left eye corner
            ├─ heart         452,158  [display="none"] single reusable floating heart
            ├─ sweat         404,174  [display="none"] flustered/nervous sweat drop
            └─ zzz           442,148  [display="none"] three staggered sleepy Z paths
```

**Joint & Layering Notes**:
- **Arms (`armL`/`armR`)** sit *in front* of `torso`/`belly` inside `body`, with a circular puffed sleeve dome centered directly on the shoulder pivots `(210,348)` / `(390,348)`. At rest the arms hang naturally ~24° out from vertical, so rotating **+68° / -68°** extends horizontally (`pose-arms-out.png`) and **+120° / -120°** raises them cleanly beside the head (`pose-arms-up.png`) with zero gaps or face overlap.
- **Legs (`legL`/`legR`)** sit *behind* `body` with generous rounded hip overlaps centered on `(246,448)` / `(354,448)` beneath curved onesie leg cuffs, cleanly handling **±35°** kicks (`pose-legs-kick.png`).
- **Mouth layering**: `mouthShape` (dark mouth cavity) is ordered before `mouthInner` (pink tongue) inside `<g id="mouth">` so the tongue renders visibly inside open mouths (`bigSmile`, `cry`, `o`) and fades cleanly (`opacity="0"`) for closed mouths (`smile`, `flat`, `pout`).

---

## 3. Morph-Compatible Path Variants

Confirmed programmatically by `tools/render.mjs`:
- **All 4 brow variants (`browLPath`, `browRPath`) share identical command structure**: `M(2) C(6)` (1 Move + 1 Cubic Bézier, 8 coordinates).
- **All 6 mouth variants (`mouthShape`) share identical command structure**: `M(2) C(6) C(6) C(6) C(6) Z(0)` (1 Move + 4 Cubic Béziers + Close, 26 coordinates).
- **All 6 inner-mouth/tongue variants (`mouthInner`) share identical command structure**: `M(2) C(6) C(6) Z(0)` (1 Move + 2 Cubic Béziers + Close, 14 coordinates).

### Brow Variants (`#browLPath` / `#browRPath`)

| Variant | Left Brow (`#browLPath`) | Right Brow (`#browRPath`) | Proven In |
| :--- | :--- | :--- | :--- |
| `neutral` (default) | `M222 186 C234 176 258 175 270 183` | `M330 183 C342 175 366 176 378 186` | `rest.png`, `expr-flat.png` |
| `sad` (inner up) | `M220 192 C236 189 256 179 271 174` | `M329 174 C344 179 364 189 380 192` | `expr-cry.png` |
| `angry` (inner down) | `M221 178 C237 180 257 186 272 195` | `M328 195 C343 186 363 180 379 178` | `expr-pout.png` |
| `raised` | `M220 175 C234 159 258 158 272 171` | `M328 171 C342 158 366 159 380 175` | `expr-o.png`, `expr-love.png`, `expr-laugh.png`, `look-up.png` |

### Mouth Variants (`#mouthShape` / `#mouthInner`)

| Variant | `#mouthShape` (`M C C C C Z`) | `#mouthInner` (`M C C Z`, `opacity`) | Proven In |
| :--- | :--- | :--- | :--- |
| `smile` (default) | `M274 277 C284 282 292 283 300 283 C308 283 316 282 326 277 C322 292 312 296 300 296 C288 296 278 292 274 277 Z` | `M286 293 C292 288 308 288 314 293 C309 299 291 299 286 293 Z` (`0`) | `rest.png`, `pose-head-tilt.png`, `look-*.png` |
| `bigSmile` | `M268 273 C280 278 290 279 300 279 C310 279 320 278 332 273 C328 300 316 307 300 307 C284 307 272 300 268 273 Z` | `M283 298 C291 290 309 290 317 298 C312 305 288 305 283 298 Z` (`1`) | `expr-laugh.png`, `expr-love.png`, `pose-arms-up.png` |
| `cry` | `M266 284 C276 270 288 268 300 268 C312 268 324 270 334 284 C336 306 320 312 300 312 C280 312 264 306 266 284 Z` | `M281 301 C290 292 310 292 319 301 C313 309 287 309 281 301 Z` (`1`) | `expr-cry.png` |
| `o` | `M286 283 C286 272 292 268 300 268 C308 268 314 272 314 283 C314 294 308 299 300 299 C292 299 286 294 286 283 Z` | `M291 292 C295 289 305 289 309 292 C306 297 294 297 291 292 Z` (`0.75`) | `expr-o.png` |
| `flat` | `M278 281 C286 282 293 282 300 282 C307 282 314 282 322 281 C322 287 312 287 300 287 C288 287 278 287 278 281 Z` | `M288 284 C294 283 306 283 312 284 C306 286 294 286 288 284 Z` (`0`) | `expr-sleepy.png`, `expr-flat.png` |
| `pout` | `M274 289 C283 279 291 276 300 276 C309 276 317 279 326 289 C318 285 309 283 300 283 C291 283 282 285 274 289 Z` | `M288 282 C294 280 306 280 312 282 C306 284 294 284 288 282 Z` (`0`) | `expr-pout.png` |

---

## 4. Visual Proof Renders (`sheet.png` — 4×4)

1. `rest.png` — default resting pose (Wisp eye clip simulated).
2. `pose-arms-up.png` — arms rotated +120°/-120° around shoulders (`bigSmile`, `raised` brows); hands clear ears cleanly.
3. `pose-arms-out.png` — arms spread horizontally (+68°/-68°).
4. `pose-legs-kick.png` — legs kicking ±35° around hips with ankle follow-through; zero hip gaps.
5. `pose-head-tilt.png` — body +5°, head +15°, hair +8° follow-through; head and arms ride cleanly with body.
6. `expr-cry.png` — `cry` mouth + tongue, `sad` brows, `eyesSqueeze`, `tear` (mirrored right for preview).
7. `expr-love.png` — `heartEyeL`/`heartEyeR`, `blushStrong`, `bigSmile`, floating `heart`.
8. `expr-o.png` — `o` mouth, `raised` brows, surprised arm lift.
9. `expr-sleepy.png` — `lidL`/`lidR` slid +38 px, `flat` mouth, head tilt -8°, `zzz`.
10. `expr-blink.png` — `lidL`/`lidR` slid +65 px (`lashL`/`lashR` hidden during full closure).
11. `expr-laugh.png` — `eyesHappy`, `bigSmile`, `blushStrong`, joyful raised arms.
12. `look-left.png` / `look-right.png` / `look-up.png` — `irisL`/`irisR` shifted ±8 px; stays cleanly inside `eyeWhite`.
13. `expr-pout.png` — `angry` brows, `pout` mouth, `sweat` drop.
14. `expr-flat.png` — `neutral` brows, `flat` mouth, sidelong gaze.

---

## 5. Known Weaknesses

1. **Unclipped raw SVG view of `lidL`/`lidR`**: Because `<clipPath>` is disallowed in the source SVG and Wisp applies eye clipping at runtime, opening `baby.svg` directly in a plain browser without Wisp's eye clip will show the resting `lidL`/`lidR` lash strokes sitting just above the eyes (though the lid shapes themselves stay cleanly inside the head contour).
2. **Puffed sleeve lighting rotation**: In `pose-arms-up.png` and `pose-arms-out.png`, the circular sleeve dome's top-left gradient rotates with the `armL`/`armR` group (creating a slight tonal seam against `torso` at extreme angles) because `gradientUnits="userSpaceOnUse"` transforms with its owning group.
3. **Full blink requires fading `lashL`/`lashR`**: During a full blink (`lidL`/`lidR` at `+65 px`), `lashL`/`lashR` should be faded to `opacity: 0` (as done in `expr-blink.png`) so the open upper lash arc does not linger above the closed lid; Wisp's blink timeline should key `lash` opacity alongside `lid` Y-offset.
4. **No elbow/knee bend joints**: Arms and legs are single-bone limb groups plus wrist/ankle child groups (`arm > hand`, `leg > foot`), keeping the rig simple and gap-free for flailing and kicking, at the cost of no mid-limb elbow/knee bending.
