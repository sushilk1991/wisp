# Muse — baby concept v1 — notes

Original character. Canvas `viewBox="0 0 600 600"`, baby sitting, centered,
~425 px tall (hair curl y≈44 to feet y≈510; body/head mass y≈90–510).
PNG renders at 1200×1200 (`@resvg/resvg-js`),variants made by toggling
`display="none"` on the expression groups below.

## Palette

| Name | Hex | Use |
|---|---|---|
| skin | `#FFD8B0` (grad to `#F6BE8F`, light `#FFE3C2`) | head, limbs |
| skinShadow | `#F2B78A` / line `#E89B6A` | inner ear, nose |
| hair / brow | `#7A4A21` | tuft, curl, brows |
| eye | `#2B2118`, iris `#5A3A22`, white `#FFFFFF` | eyes |
| cheek / blush | `#FF9E9E`, strong `#FF8A8A` | cheeks, `blush` |
| onesie | `#6FD3C0` → `#43A99A` | torso gradient |
| trim | `#FFE9A8`, star `#FF9E7A` | collar, motif, snaps |
| mouth | `#8E3B2F` (cry `#7A2E24`), tongue `#FF7A8A` | mouths |
| tear | `#6EC6FF` | tears |
| heart | `#FF5A76` | heart pupils, floating heart |
| background | `#FFF6E8` → `#FFE3C7`, floor `#F5DCC0` | backdrop |

## Part tree with pivots (`data-pivot`, canvas coords)

```
background                          (not movable, no pivot)
baby            300,430
├─ legL         245,438   hip
│  └─ footL     178,478
├─ legR         355,438   hip
│  └─ footR     422,478
├─ armL         238,332   shoulder
│  └─ handL     172,386
├─ armR         362,332   shoulder
│  └─ handR     428,386
├─ body         300,380   torso/onesie (+ skin neck patch at collar)
├─ head         300,298   neck
│  ├─ earL      186,212
│  ├─ earR      414,212
│  ├─ (head ellipse)
│  ├─ hair      300,92    tuft + curl
│  └─ face      300,205
│     ├─ browL  248,162        browR 352,162
│     ├─ eyeL   249,202
│     │  ├─ eyeWhiteL 249,202
│     │  ├─ pupilL    249,205  (move for gaze; highlightL 243,197 inside)
│     │  └─ lidL      249,174
│     ├─ eyeR   351,202  (eyeWhiteR / pupilR 351,205 / highlightR / lidR)
│     ├─ eyesClosedHappy 300,202  [hidden]  happy arcs
│     ├─ eyesClosedCry   300,210  [hidden]  squeezed >< 
│     ├─ eyesHeart       300,202  [hidden]  heart pupils (replace eyeL/R)
│     ├─ cheekL 212,242        cheekR 388,242
│     ├─ blush  300,242  [hidden] stronger cheeks + hatch lines
│     ├─ nose   300,232
│     ├─ mouth  300,262
│     │  ├─ mouthSmile     300,262  (default, visible)
│     │  ├─ mouthOpenHappy 300,262  [hidden, + tongue]
│     │  ├─ mouthCry       300,262  [hidden, + tongue]
│     │  ├─ mouthO         300,262  [hidden]
│     │  └─ mouthFlat      300,262  [hidden]
│     ├─ tearL  216,230  [hidden]
│     └─ tearR  384,230  [hidden]
└─ heart        455,155  [hidden] floating heart, top-right of head
```

Draw order: legs → arms → body → head, so torso/head hide hip, shoulder
and neck joints. Limbs extend well under the torso (arms to x≈256/344,
legs up to y≈410 under a torso ending at y≈478) and the head ellipse
(bottom y≈310) overlaps the torso top (y≈285) plus a skin neck patch in
`body`, so ±40° limb rotation and moderate head turns show no gap.

## Expression variants rendered

- `baby.png` — default: open eyes + `mouthSmile`.
- `baby-cry.png` — hide `eyeL/eyeR/mouthSmile`; show `eyesClosedCry`,
  `mouthCry`, `tearL`, `tearR`.
- `baby-love.png` — hide `eyeL/eyeR/mouthSmile`; show `eyesHeart`,
  `mouthOpenHappy`, `blush`, `heart`.
- `baby-o.png` — hide `mouthSmile`; show `mouthO`.
- Not rendered: `eyesClosedHappy` (pair with `mouthOpenHappy`),
  `mouthFlat` (pair with lowered brows for "no").

## Morph-compatible paths

All five **outer mouth paths** (`mouthSmile`, `mouthOpenHappy`,
`mouthCry`, `mouthO`, `mouthFlat`) use the identical command structure
`M C C C Z` with the same number of coordinates — only the numbers
differ, so they can morph into each other by interpolating points.
The tongue is a separate path inside `mouthOpenHappy`/`mouthCry`
(also `M C C Z` in both, so the two tongues morph between themselves);
fade/scale it out when morphing to a tongue-less mouth.
Nothing else is claimed morph-compatible: eye variants are swaps,
not morphs.

## Known weaknesses

- Arms read a little short/pale against the light halo — most of the
  upper arm is (intentionally) hidden under the torso for the joint
  overlap. A slightly deeper skin tone or a onesie sleeve cap would
  help them pop when flailing.
- Hair is a minimal tuft + curl; charming at rest but thin — it may
  want one more swoop once head-turn poses exist.
- No neck shadow under the chin; head sits directly on the onesie
  collar. Fine front-on, will want a shadow shape for big head tilts.
- Feet/toes and mitten hands are intentionally simple bumps — no
  separate toe/finger rig parts.
- `lidL/lidR` are static upper-lid caps, not blink-ready shapes;
  blinking should scale `eyeL/eyeR` or swap to `eyesClosedHappy`.
