import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..');
const SVG_PATH = path.join(OUT_DIR, 'baby.svg');

// Morph-compatible Brow variants (all: M x y C x1 y1 x2 y2 x3 y3)
export const BROW_VARIANTS = {
  neutral: {
    L: 'M222 186 C234 176 258 175 270 183',
    R: 'M330 183 C342 175 366 176 378 186',
  },
  sad: {
    L: 'M220 192 C236 189 256 179 271 174',
    R: 'M329 174 C344 179 364 189 380 192',
  },
  angry: {
    L: 'M221 178 C237 180 257 186 272 195',
    R: 'M328 195 C343 186 363 180 379 178',
  },
  raised: {
    L: 'M220 175 C234 159 258 158 272 171',
    R: 'M328 171 C342 158 366 159 380 175',
  },
};

// Morph-compatible Mouth variants (all mouthShape: M C C C C Z; mouthInner tongue: M C C Z)
export const MOUTH_VARIANTS = {
  smile: {
    shape: 'M274 277 C284 282 292 283 300 283 C308 283 316 282 326 277 C322 292 312 296 300 296 C288 296 278 292 274 277 Z',
    inner: 'M286 293 C292 288 308 288 314 293 C309 299 291 299 286 293 Z',
    innerOpacity: '0',
  },
  bigSmile: {
    shape: 'M268 273 C280 278 290 279 300 279 C310 279 320 278 332 273 C328 300 316 307 300 307 C284 307 272 300 268 273 Z',
    inner: 'M283 298 C291 290 309 290 317 298 C312 305 288 305 283 298 Z',
    innerOpacity: '1',
  },
  cry: {
    shape: 'M266 284 C276 270 288 268 300 268 C312 268 324 270 334 284 C336 306 320 312 300 312 C280 312 264 306 266 284 Z',
    inner: 'M281 301 C290 292 310 292 319 301 C313 309 287 309 281 301 Z',
    innerOpacity: '1',
  },
  o: {
    shape: 'M286 283 C286 272 292 268 300 268 C308 268 314 272 314 283 C314 294 308 299 300 299 C292 299 286 294 286 283 Z',
    inner: 'M291 292 C295 289 305 289 309 292 C306 297 294 297 291 292 Z',
    innerOpacity: '0.75',
  },
  flat: {
    shape: 'M278 281 C286 282 293 282 300 282 C307 282 314 282 322 281 C322 287 312 287 300 287 C288 287 278 287 278 281 Z',
    inner: 'M288 284 C294 283 306 283 312 284 C306 286 294 286 288 284 Z',
    innerOpacity: '0',
  },
  pout: {
    shape: 'M274 289 C283 279 291 276 300 276 C309 276 317 279 326 289 C318 285 309 283 300 283 C291 283 282 285 274 289 Z',
    inner: 'M288 282 C294 280 306 280 312 282 C306 284 294 284 288 282 Z',
    innerOpacity: '0',
  },
};

// --- 1. STRICT SVG VALIDATOR ---
function pathSignature(d) {
  const tokens = d.match(/[A-Za-z]|[-+]?\d*\.?\d+/g) || [];
  let sig = [];
  let numCount = 0;
  for (const t of tokens) {
    if (/^[A-Za-z]$/.test(t)) {
      if (sig.length > 0) sig[sig.length - 1] += `(${numCount})`;
      sig.push(t);
      numCount = 0;
    } else {
      numCount++;
    }
  }
  if (sig.length > 0) sig[sig.length - 1] += `(${numCount})`;
  return sig.join(' ');
}

function validateSvg(svgText) {
  const errors = [];
  const allowedTags = new Set([
    'svg', 'defs', 'g', 'path', 'circle', 'ellipse', 'rect',
    'linearGradient', 'radialGradient', 'stop',
  ]);
  const forbiddenAttrs = ['class', 'style', 'transform', 'filter', 'mask', 'clip-path'];

  // Strip comments
  const cleaned = svgText.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const tagRe = /<(\/?)([A-Za-z0-9:_-]+)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(cleaned)) !== null) {
    const [, closing, tag, attrs, selfClosing] = m;
    if (!allowedTags.has(tag)) {
      errors.push(`Forbidden element <${tag}>`);
    }
    if (closing) {
      const top = stack.pop();
      if (top !== tag) errors.push(`Mismatched closing tag </${tag}> (expected </${top}>)`);
      continue;
    }
    if (!selfClosing) stack.push(tag);

    for (const fa of forbiddenAttrs) {
      const re = new RegExp(`\\b${fa}\\s*=`, 'i');
      if (re.test(attrs)) errors.push(`Forbidden attribute "${fa}" on <${tag}>`);
    }
    if ((tag === 'linearGradient' || tag === 'radialGradient') && !/gradientUnits\s*=\s*"userSpaceOnUse"/.test(attrs)) {
      errors.push(`Gradient <${tag}> missing gradientUnits="userSpaceOnUse"`);
    }
  }
  if (stack.length) errors.push(`Unclosed tags: ${stack.join(', ')}`);

  // Validate identical command structures for brow and mouth variants
  const browSigs = new Set();
  for (const [k, v] of Object.entries(BROW_VARIANTS)) {
    browSigs.add(pathSignature(v.L));
    browSigs.add(pathSignature(v.R));
  }
  if (browSigs.size !== 1) errors.push(`Brow variants command structure mismatch: ${[...browSigs].join(' vs ')}`);

  const mouthSigs = new Set();
  const innerSigs = new Set();
  for (const [k, v] of Object.entries(MOUTH_VARIANTS)) {
    mouthSigs.add(pathSignature(v.shape));
    innerSigs.add(pathSignature(v.inner));
  }
  if (mouthSigs.size !== 1) errors.push(`Mouth shape variants mismatch: ${[...mouthSigs].join(' vs ')}`);
  if (innerSigs.size !== 1) errors.push(`Mouth inner variants mismatch: ${[...innerSigs].join(' vs ')}`);

  if (errors.length) {
    console.error('SVG VALIDATION FAILED:\n  - ' + errors.join('\n  - '));
    process.exit(1);
  }
  console.log('✓ SVG validated: allowed elements only, zero transforms/filters/masks/clips, all gradients userSpaceOnUse');
  console.log(`✓ Brow morph signature:  ${[...browSigs][0]}`);
  console.log(`✓ Mouth morph signature: ${[...mouthSigs][0]} | inner: ${[...innerSigs][0]}`);
}

// --- 2. SVG MANIPULATION HELPERS (IN-MEMORY TEST POSING ONLY) ---
function parsePivots(svg) {
  const pivots = {};
  const re = /<g\b[^>]*\bid="([^"]+)"[^>]*\bdata-pivot="([^"]+)"/g;
  let m;
  while ((m = re.exec(svg)) !== null) {
    const [px, py] = m[2].split(',').map(Number);
    pivots[m[1]] = [px, py];
  }
  return pivots;
}

function setGroupAttr(svg, id, attr, value) {
  const re = new RegExp(`(<(?:g|path)\\b[^>]*\\bid="${id}"[^>]*?)>`, 'g');
  return svg.replace(re, (match, prefix) => {
    const attrRe = new RegExp(`\\s${attr}="[^"]*"`);
    if (value === null) {
      return prefix.replace(attrRe, '') + '>';
    }
    if (attrRe.test(prefix)) {
      return prefix.replace(attrRe, ` ${attr}="${value}"`) + '>';
    }
    return `${prefix} ${attr}="${value}">`;
  });
}

function addClipSimulation(svg) {
  // Simulate Wisp's runtime eye clipping (clip iris + lid to eyeWhite ellipse) for test PNG renders only
  const eyeWhiteLMatch = svg.match(/<g id="eyeWhiteL"[^>]*>([\s\S]*?)<\/g>/);
  const eyeWhiteRMatch = svg.match(/<g id="eyeWhiteR"[^>]*>([\s\S]*?)<\/g>/);
  if (!eyeWhiteLMatch || !eyeWhiteRMatch) return svg;
  const clips = `
    <clipPath id="__simClipEyeL">${eyeWhiteLMatch[1]}</clipPath>
    <clipPath id="__simClipEyeR">${eyeWhiteRMatch[1]}</clipPath>
  `;
  let out = svg.replace('</defs>', `${clips}</defs>`);
  // Wrap irisL and lidL inside a clipped group by setting clip-path on a wrapper around their contents
  for (const [gid, cid] of [
    ['irisL', '__simClipEyeL'],
    ['lidL', '__simClipEyeL'],
    ['irisR', '__simClipEyeR'],
    ['lidR', '__simClipEyeR'],
  ]) {
    // We wrap the <g id="gid"> inside a parent <g clip-path="url(#cid)"> so translating/rotating gid still clips against stationary eyeWhite!
    const startIdx = out.indexOf(`<g id="${gid}"`);
    if (startIdx === -1) continue;
    // Find matching </g>
    let depth = 0;
    let i = startIdx;
    let endIdx = -1;
    const tagRe = /<(\/?)g\b[^>]*>/g;
    tagRe.lastIndex = startIdx;
    let m;
    while ((m = tagRe.exec(out)) !== null) {
      if (m[1] === '/') depth--;
      else depth++;
      if (depth === 0) {
        endIdx = m.index + m[0].length;
        break;
      }
    }
    if (endIdx !== -1) {
      const inner = out.slice(startIdx, endIdx);
      out = out.slice(0, startIdx) + `<g clip-path="url(#${cid})">${inner}</g>` + out.slice(endIdx);
    }
  }
  return out;
}

function applyPose(baseSvg, pivots, spec) {
  if (spec.raw) return baseSvg;
  let svg = spec.clipEyes !== false ? addClipSimulation(baseSvg) : baseSvg;

  if (spec.brow) {
    const b = BROW_VARIANTS[spec.brow];
    svg = setGroupAttr(svg, 'browLPath', 'd', b.L);
    svg = setGroupAttr(svg, 'browRPath', 'd', b.R);
  }
  if (spec.mouth) {
    const mo = MOUTH_VARIANTS[spec.mouth];
    svg = setGroupAttr(svg, 'mouthShape', 'd', mo.shape);
    svg = setGroupAttr(svg, 'mouthInner', 'd', mo.inner);
    svg = setGroupAttr(svg, 'mouthInner', 'opacity', mo.innerOpacity);
  }
  for (const id of spec.hide || []) {
    svg = setGroupAttr(svg, id, 'display', 'none');
  }
  for (const id of spec.show || []) {
    svg = setGroupAttr(svg, id, 'display', null);
  }
  for (const [id, xform] of Object.entries(spec.transforms || {})) {
    const parts = [];
    if (xform.tx || xform.ty) parts.push(`translate(${xform.tx || 0} ${xform.ty || 0})`);
    if (xform.rotate) {
      const [px, py] = pivots[id] || [300, 300];
      parts.push(`rotate(${xform.rotate} ${px} ${py})`);
    }
    if (parts.length) {
      svg = setGroupAttr(svg, id, 'transform', parts.join(' '));
    }
  }
  // Optional extra duplicated tear on right eye for cry showcase (222 -> 378 = +156)
  if (spec.mirrorTearRight) {
    const tearMatch = svg.match(/<g id="tear"[^>]*>([\s\S]*?)<\/g>/);
    if (tearMatch) {
      const rightTear = `<g transform="translate(156 0)">${tearMatch[0].replace('id="tear"', 'id="tearRSim"')}</g>`;
      svg = svg.replace(tearMatch[0], tearMatch[0] + rightTear);
    }
  }
  return svg;
}

function renderPng(svg, width = 600) {
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: width } });
  return resvg.render().asPng();
}

// --- 3. SIMPLE 5x7 BITMAP FONT FOR CONTACT SHEET LABELS ---
const FONT = {
  A: ['01110','10001','10001','11111','10001','10001','10001'],
  B: ['11110','10001','10001','11110','10001','10001','11110'],
  C: ['01110','10001','10000','10000','10000','10001','01110'],
  D: ['11100','10010','10001','10001','10001','10010','11100'],
  E: ['11111','10000','10000','11110','10000','10000','11111'],
  F: ['11111','10000','10000','11110','10000','10000','10000'],
  G: ['01110','10001','10000','10111','10001','10001','01110'],
  H: ['10001','10001','10001','11111','10001','10001','10001'],
  I: ['01110','00100','00100','00100','00100','00100','01110'],
  K: ['10001','10010','10100','11000','10100','10010','10001'],
  L: ['10000','10000','10000','10000','10000','10000','11111'],
  M: ['10001','11011','10101','10101','10001','10001','10001'],
  N: ['10001','11001','10101','10011','10001','10001','10001'],
  O: ['01110','10001','10001','10001','10001','10001','01110'],
  P: ['11110','10001','10001','11110','10000','10000','10000'],
  R: ['11110','10001','10001','11110','10100','10010','10001'],
  S: ['01111','10000','10000','01110','00001','00001','11110'],
  T: ['11111','00100','00100','00100','00100','00100','00100'],
  U: ['10001','10001','10001','10001','10001','10001','01110'],
  V: ['10001','10001','10001','10001','10001','01010','00100'],
  W: ['10001','10001','10001','10101','10101','11011','10001'],
  X: ['10001','10001','01010','00100','01010','10001','10001'],
  Y: ['10001','10001','01010','00100','00100','00100','00100'],
  Z: ['11111','00001','00010','00100','01000','10000','11111'],
  '-': ['00000','00000','00000','11111','00000','00000','00000'],
  ' ': ['00000','00000','00000','00000','00000','00000','00000'],
};

function drawLabel(png, text, x0, y0, scale = 2) {
  const s = text.toUpperCase();
  let cx = x0;
  for (const ch of s) {
    const g = FONT[ch] || FONT[' '];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (g[r][c] === '1') {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = cx + c * scale + sx;
              const py = y0 + r * scale + sy;
              if (px >= 0 && px < png.width && py >= 0 && py < png.height) {
                const idx = (py * png.width + px) * 4;
                png.data[idx] = 53;
                png.data[idx + 1] = 32;
                png.data[idx + 2] = 21;
                png.data[idx + 3] = 255;
              }
            }
          }
        }
      }
    }
    cx += 6 * scale;
  }
}

// --- 4. POSE & EXPRESSION TEST SUITE (16 TILES = 4x4 SHEET) ---
const CASES = [
  { name: 'rest' },
  {
    name: 'pose-arms-up',
    mouth: 'bigSmile',
    brow: 'raised',
    transforms: { armL: { rotate: 120 }, armR: { rotate: -120 }, handL: { rotate: -8 }, handR: { rotate: 8 } },
  },
  {
    name: 'pose-arms-out',
    transforms: { armL: { rotate: 68 }, armR: { rotate: -68 } },
  },
  {
    name: 'pose-legs-kick',
    mouth: 'bigSmile',
    transforms: { legL: { rotate: 35 }, legR: { rotate: -35 }, footL: { rotate: -12 }, footR: { rotate: 12 }, armL: { rotate: 46 }, armR: { rotate: -46 } },
  },
  {
    name: 'pose-head-tilt',
    transforms: { body: { rotate: 5 }, head: { rotate: 15 }, hair: { rotate: 8 } },
  },
  {
    name: 'expr-cry',
    brow: 'sad',
    mouth: 'cry',
    hide: ['eyeL', 'eyeR'],
    show: ['eyesSqueeze', 'tear'],
    mirrorTearRight: true,
    transforms: { head: { rotate: -5 }, armL: { rotate: 42 }, armR: { rotate: -42 } },
  },
  {
    name: 'expr-love',
    brow: 'raised',
    mouth: 'bigSmile',
    hide: ['irisL', 'irisR'],
    show: ['heartEyeL', 'heartEyeR', 'blushStrong', 'heart'],
    transforms: { head: { rotate: 10 }, armL: { rotate: 24 }, armR: { rotate: -24 } },
  },
  {
    name: 'expr-o',
    brow: 'raised',
    mouth: 'o',
    transforms: { armL: { rotate: 52 }, armR: { rotate: -52 } },
  },
  {
    name: 'expr-sleepy',
    mouth: 'flat',
    show: ['zzz'],
    transforms: { lidL: { ty: 38 }, lidR: { ty: 38 }, head: { rotate: -8 } },
  },
  {
    name: 'expr-blink',
    hide: ['lashL', 'lashR'],
    transforms: { lidL: { ty: 65 }, lidR: { ty: 65 } },
  },
  {
    name: 'expr-laugh',
    brow: 'raised',
    mouth: 'bigSmile',
    hide: ['eyeL', 'eyeR'],
    show: ['eyesHappy', 'blushStrong'],
    transforms: { head: { rotate: -4 }, armL: { rotate: 88 }, armR: { rotate: -88 } },
  },
  {
    name: 'look-left',
    transforms: { irisL: { tx: -8 }, irisR: { tx: -8 } },
  },
  {
    name: 'look-right',
    transforms: { irisL: { tx: 8 }, irisR: { tx: 8 } },
  },
  {
    name: 'look-up',
    brow: 'raised',
    transforms: { irisL: { ty: -8 }, irisR: { ty: -8 } },
  },
  {
    name: 'expr-pout',
    brow: 'angry',
    mouth: 'pout',
    show: ['sweat'],
  },
  {
    name: 'expr-flat',
    brow: 'neutral',
    mouth: 'flat',
    transforms: { irisL: { tx: 6, ty: -3 }, irisR: { tx: 6, ty: -3 } },
  },
];

// --- MAIN ---
const baseSvg = fs.readFileSync(SVG_PATH, 'utf8');
validateSvg(baseSvg);
const pivots = parsePivots(baseSvg);

const tileSize = 400;
const labelH = 30;
const cols = 4;
const rows = Math.ceil(CASES.length / cols);
const sheet = new PNG({ width: cols * tileSize, height: rows * (tileSize + labelH) });
// Fill sheet background warm cream
for (let i = 0; i < sheet.data.length; i += 4) {
  sheet.data[i] = 250;
  sheet.data[i + 1] = 243;
  sheet.data[i + 2] = 234;
  sheet.data[i + 3] = 255;
}

for (let idx = 0; idx < CASES.length; idx++) {
  const c = CASES[idx];
  const posedSvg = applyPose(baseSvg, pivots, c);
  const fullPng = renderPng(posedSvg, 600);
  fs.writeFileSync(path.join(OUT_DIR, `${c.name}.png`), fullPng);

  const thumbBuf = renderPng(posedSvg, tileSize);
  const thumb = PNG.sync.read(thumbBuf);
  const col = idx % cols;
  const row = Math.floor(idx / cols);
  const ox = col * tileSize;
  const oy = row * (tileSize + labelH);

  // Copy thumb into sheet below label bar
  for (let y = 0; y < tileSize; y++) {
    for (let x = 0; x < tileSize; x++) {
      const si = (y * tileSize + x) * 4;
      const di = ((oy + labelH + y) * sheet.width + (ox + x)) * 4;
      sheet.data[di] = thumb.data[si];
      sheet.data[di + 1] = thumb.data[si + 1];
      sheet.data[di + 2] = thumb.data[si + 2];
      sheet.data[di + 3] = thumb.data[si + 3];
    }
  }
  drawLabel(sheet, c.name, ox + 12, oy + 8, 2);
}

fs.writeFileSync(path.join(OUT_DIR, 'sheet.png'), PNG.sync.write(sheet));
console.log(`✓ Rendered ${CASES.length} PNGs + sheet.png (${sheet.width}x${sheet.height}) into ${OUT_DIR}`);
