/* ============================================================================
 * HealersConsole — Interactive Three.js r0.168.0 Retro Music Console
 * ----------------------------------------------------------------------------
 * - Mirrors the shared 48x30 Healers CRT visualizer (#crt-screen) onto the
 *   recessed 3D display via CanvasTexture (zero duplicate visualizer loop).
 * - Strictly state-driven: holds no authoritative playback state and performs
 *   no optimistic state mutations on button activation; dispatches explicit
 *   callbacks to the host adapter and updates visuals solely from setState().
 * - Node-import safe: no top-level references to window, document, navigator,
 *   requestAnimationFrame, or THREE (injected via constructor).
 * ========================================================================== */

import { createDropBounceController, computeOffscreenDropHeight } from './drop-physics.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;
const wrapPi = (angle) => {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

const RADIANS_PER_PX = 0.014;
const SCROLL_PX_PER_RAD = 1.8 / RADIANS_PER_PX;
const DIAL_DEADZONE_PX = 4;

/**
 * Formats seconds as MM:SS for the 3D recessed progress bar readout.
 * Safely clamps non-finite and negative inputs to 00:00.
 */
export function formatDurationMMSS(sec) {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/**
 * Constructs a Three.js Color directly from an sRGB hex value.
 * In Three.js r0.168.0 ColorManagement is enabled by default and automatically
 * converts hex literals to LinearSRGBColorSpace (no extra convertSRGBToLinear).
 */
function srgbColor(THREE, hex) {
  return new THREE.Color(hex);
}

function tagFailureError(err, category) {
  const target = err instanceof Error ? err : new Error(String(err || 'Unknown error'));
  if (!target.failureCategory) {
    target.failureCategory = category;
  }
  return target;
}

function createRoundedRectShape(THREE, w, h, r, cx = 0, cy = 0, arcSegs = 24) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  const straightX = Math.max(0, w - rad * 2);
  const straightY = Math.max(0, h - rad * 2);
  const pts = [];

  if (straightX < 1e-4 && straightY < 1e-4) {
    const total = Math.max(32, arcSegs * 2);
    for (let i = 0; i < total; i++) {
      const a = (i / total) * Math.PI * 2;
      pts.push(new THREE.Vector2(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad));
    }
  } else if (straightY < 1e-4) {
    const hx = straightX * 0.5;
    const segs = Math.max(24, arcSegs);
    for (let i = 0; i <= segs; i++) {
      const a = -Math.PI * 0.5 + (i / segs) * Math.PI;
      const px = i === 0 || i === segs ? cx + hx : cx + hx + Math.cos(a) * rad;
      const py = i === 0 ? cy - rad : i === segs ? cy + rad : cy + Math.sin(a) * rad;
      pts.push(new THREE.Vector2(px, py));
    }
    for (let i = 0; i <= segs; i++) {
      const a = Math.PI * 0.5 + (i / segs) * Math.PI;
      const px = i === 0 || i === segs ? cx - hx : cx - hx + Math.cos(a) * rad;
      const py = i === 0 ? cy + rad : i === segs ? cy - rad : cy + Math.sin(a) * rad;
      pts.push(new THREE.Vector2(px, py));
    }
  } else if (straightX < 1e-4) {
    const hy = straightY * 0.5;
    const segs = Math.max(24, arcSegs);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI;
      const px = i === 0 ? cx + rad : i === segs ? cx - rad : cx + Math.cos(a) * rad;
      const py = i === 0 || i === segs ? cy + hy : cy + hy + Math.sin(a) * rad;
      pts.push(new THREE.Vector2(px, py));
    }
    for (let i = 0; i <= segs; i++) {
      const a = Math.PI + (i / segs) * Math.PI;
      const px = i === 0 ? cx - rad : i === segs ? cx + rad : cx + Math.cos(a) * rad;
      const py = i === 0 || i === segs ? cy - hy : cy - hy + Math.sin(a) * rad;
      pts.push(new THREE.Vector2(px, py));
    }
  } else {
    const hx = straightX * 0.5;
    const hy = straightY * 0.5;
    const qSegs = Math.max(12, Math.round(arcSegs * 0.65));
    const corners = [
      { ox: cx + hx, oy: cy - hy, a0: -Math.PI * 0.5, a1: 0, sx: cx + hx, sy: cy - hy - rad, ex: cx + hx + rad, ey: cy - hy },
      { ox: cx + hx, oy: cy + hy, a0: 0, a1: Math.PI * 0.5, sx: cx + hx + rad, sy: cy + hy, ex: cx + hx, ey: cy + hy + rad },
      { ox: cx - hx, oy: cy + hy, a0: Math.PI * 0.5, a1: Math.PI, sx: cx - hx, sy: cy + hy + rad, ex: cx - hx - rad, ey: cy + hy },
      { ox: cx - hx, oy: cy - hy, a0: Math.PI, a1: Math.PI * 1.5, sx: cx - hx - rad, sy: cy - hy, ex: cx - hx, ey: cy - hy - rad }
    ];
    for (let c = 0; c < 4; c++) {
      const cn = corners[c];
      for (let i = 0; i <= qSegs; i++) {
        if (i === 0) {
          pts.push(new THREE.Vector2(cn.sx, cn.sy));
        } else if (i === qSegs) {
          pts.push(new THREE.Vector2(cn.ex, cn.ey));
        } else {
          const a = cn.a0 + (i / qSegs) * (cn.a1 - cn.a0);
          pts.push(new THREE.Vector2(cn.ox + Math.cos(a) * rad, cn.oy + Math.sin(a) * rad));
        }
      }
    }
  }

  return new THREE.Shape(pts);
}

function createRoundedRectHole(THREE, w, h, r, cx = 0, cy = 0) {
  const path = new THREE.Path();
  const x = cx - w / 2;
  const y = cy - h / 2;
  const rad = Math.min(r, w / 2, h / 2);

  path.moveTo(x + rad, y);
  path.absarc(x + rad, y + rad, rad, Math.PI * 1.5, Math.PI, true);
  path.lineTo(x, y + h - rad);
  path.absarc(x + rad, y + h - rad, rad, Math.PI, Math.PI / 2, true);
  path.lineTo(x + w - rad, y + h);
  path.absarc(x + w - rad, y + h - rad, rad, Math.PI / 2, 0, true);
  path.lineTo(x + w, y + rad);
  path.absarc(x + w - rad, y + rad, rad, 0, -Math.PI / 2, true);
  path.lineTo(x + rad, y);
  return path;
}

function tileableBlur(src, size, radius) {
  const tmp = new Float32Array(size * size);
  const out = new Float32Array(size * size);
  const mask = size - 1;
  const inv = 1 / (radius * 2 + 1);

  for (let y = 0; y < size; y++) {
    const row = y * size;
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += src[row + (k & mask)];
    for (let x = 0; x < size; x++) {
      tmp[row + x] = acc * inv;
      acc += src[row + ((x + radius + 1) & mask)] - src[row + ((x - radius) & mask)];
    }
  }

  for (let x = 0; x < size; x++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += tmp[(k & mask) * size + x];
    for (let y = 0; y < size; y++) {
      out[y * size + x] = acc * inv;
      acc += tmp[((y + radius + 1) & mask) * size + x] - tmp[((y - radius) & mask) * size + x];
    }
  }
  return out;
}

function buildNormalAndRoughnessFromHeight(
  THREE,
  height,
  size,
  { normalStrength = 1.0, roughBase = 235, roughVariance = 18, repeatX = 4, repeatY = 4, anisotropy = 4 }
) {
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nctx = normalCanvas.getContext('2d');
  const nImg = nctx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d');
  const rImg = rctx.createImageData(size, size);

  const mask = size - 1;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    const row = y * size;
    const rowM = ym * size;
    const rowP = yp * size;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;
      const idx = row + x;
      const p = idx * 4;

      const dhdx = (height[row + xp] - height[row + xm]) * 0.5;
      const dhdy = (height[rowP + x] - height[rowM + x]) * 0.5;

      let nx = -dhdx * normalStrength;
      let ny = -dhdy * normalStrength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      nImg.data[p] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[p + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[p + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[p + 3] = 255;

      const rv = clamp(Math.round(roughBase + (height[idx] - 0.5) * roughVariance), 0, 255);
      rImg.data[p] = rv;
      rImg.data[p + 1] = rv;
      rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;
    }
  }

  nctx.putImageData(nImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(normalCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(repeatX, repeatY);
  if (THREE.NoColorSpace !== undefined) normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.anisotropy = anisotropy;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(repeatX, repeatY);
  if (THREE.NoColorSpace !== undefined) roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = anisotropy;
  roughnessMap.needsUpdate = true;

  return { normalMap, roughnessMap };
}

function createPolymerMaps(THREE, size = 256, seedInit = 1337, { repeat = 5, normalStrength = 0.55, roughVariance = 20, anisotropy = 4 } = {}) {
  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const rawFine = new Float32Array(size * size);
  const rawBroad = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    rawFine[i] = rand();
    rawBroad[i] = rand();
  }

  const fine = tileableBlur(rawFine, size, 1);
  const broad = tileableBlur(tileableBlur(rawBroad, size, 6), size, 6);
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = clamp(0.5 + (fine[i] - 0.5) * 0.42 + (broad[i] - 0.5) * 0.85, 0, 1);
  }

  return buildNormalAndRoughnessFromHeight(THREE, height, size, {
    normalStrength,
    roughBase: 238,
    roughVariance,
    repeatX: repeat,
    repeatY: repeat,
    anisotropy
  });
}

function createEnamelMaps(THREE, size = 256, anisotropy = 4) {
  let seed = 4207;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const raw = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) raw[i] = rand();
  const smooth = tileableBlur(tileableBlur(raw, size, 4), size, 4);

  return buildNormalAndRoughnessFromHeight(THREE, smooth, size, {
    normalStrength: 0.24,
    roughBase: 244,
    roughVariance: 14,
    repeatX: 2,
    repeatY: 2,
    anisotropy
  });
}

function createBrushedMetalMaps(THREE, size = 256, repeatX = 2, repeatY = 3, anisotropy = 4) {
  let seed = 9001;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const rowBase = 0.5 + (rand() - 0.5) * 0.55 + Math.sin(y * 0.48) * 0.14;
    for (let x = 0; x < size; x++) {
      const streak = Math.sin((x / size) * Math.PI * 2 + y * 0.17) * 0.08 + (rand() - 0.5) * 0.1;
      height[y * size + x] = clamp(rowBase + streak, 0, 1);
    }
  }

  return buildNormalAndRoughnessFromHeight(THREE, height, size, {
    normalStrength: 0.72,
    roughBase: 222,
    roughVariance: 42,
    repeatX,
    repeatY,
    anisotropy
  });
}

function createRubberMaps(THREE, size = 256, repeat = 7, anisotropy = 4) {
  let seed = 7331;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const raw = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) raw[i] = rand();
  const grain = tileableBlur(raw, size, 1);
  const undul = tileableBlur(tileableBlur(raw, size, 5), size, 5);
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = clamp(0.5 + (grain[i] - 0.5) * 0.75 + (undul[i] - 0.5) * 0.45, 0, 1);
  }

  return buildNormalAndRoughnessFromHeight(THREE, height, size, {
    normalStrength: 1.05,
    roughBase: 232,
    roughVariance: 28,
    repeatX: repeat,
    repeatY: repeat,
    anisotropy
  });
}

function createContactShadowTexture(THREE, type = 'circle', size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  if (type === 'circle') {
    const grad = ctx.createRadialGradient(
      cx + size * 0.045,
      cy + size * 0.055,
      size * 0.24,
      cx + size * 0.045,
      cy + size * 0.055,
      size * 0.48
    );
    grad.addColorStop(0.0, 'rgba(34, 24, 18, 0.52)');
    grad.addColorStop(0.45, 'rgba(42, 30, 22, 0.30)');
    grad.addColorStop(0.76, 'rgba(48, 36, 28, 0.09)');
    grad.addColorStop(1.0, 'rgba(48, 36, 28, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tight = ctx.createRadialGradient(cx, cy, size * 0.28, cx, cy, size * 0.40);
    tight.addColorStop(0.0, 'rgba(24, 18, 14, 0.34)');
    tight.addColorStop(0.6, 'rgba(28, 22, 18, 0.16)');
    tight.addColorStop(1.0, 'rgba(28, 22, 18, 0.0)');
    ctx.fillStyle = tight;
    ctx.fillRect(0, 0, size, size);
  } else {
    const drawPill = (ox, oy, w, h, alpha) => {
      const x = cx - w / 2 + ox;
      const y = cy - h / 2 + oy;
      const r = h / 2;
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
      ctx.fillStyle = `rgba(36, 26, 20, ${alpha})`;
      ctx.fill();
    };

    ctx.save();
    ctx.filter = 'blur(14px)';
    drawPill(size * 0.035, size * 0.045, size * 0.68, size * 0.42, 0.34);
    ctx.filter = 'blur(6px)';
    drawPill(size * 0.015, size * 0.02, size * 0.67, size * 0.41, 0.28);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFloorContactShadowTexture(THREE, size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;
  const grad = ctx.createRadialGradient(cx, cy, size * 0.06, cx, cy, size * 0.48);
  grad.addColorStop(0.0, 'rgba(36, 26, 20, 0.26)');
  grad.addColorStop(0.45, 'rgba(42, 30, 24, 0.11)');
  grad.addColorStop(1.0, 'rgba(42, 30, 24, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createStudioEnvTexture(THREE) {
  const W = 512;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0.0, '#d2cfd6');
  bg.addColorStop(0.32, '#b9b4c0');
  bg.addColorStop(0.52, '#7c7a84');
  bg.addColorStop(0.68, '#3f3c44');
  bg.addColorStop(1.0, '#1e1b20');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const drawFlag = (x, y, w, h, alpha) => {
    const g = ctx.createRadialGradient(x, y, Math.min(w, h) * 0.1, x, y, Math.max(w, h) * 0.58);
    g.addColorStop(0.0, `rgba(18, 17, 22, ${alpha})`);
    g.addColorStop(0.7, `rgba(28, 27, 34, ${alpha * 0.55})`);
    g.addColorStop(1.0, 'rgba(28, 27, 34, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - w, y - h, w * 2, h * 2);
  };
  drawFlag(W * 0.48, H * 0.48, 110, 75, 0.80);
  drawFlag(W * 0.14, H * 0.56, 85, 70, 0.66);
  drawFlag(W * 0.86, H * 0.54, 90, 75, 0.68);

  const drawSoftbox = (cx, cy, rx, ry, innerColor, midColor, outerAlpha = 0) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.15, 0, 0, rx);
    g.addColorStop(0.0, innerColor);
    g.addColorStop(0.55, midColor);
    g.addColorStop(1.0, `rgba(255, 255, 255, ${outerAlpha})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  drawSoftbox(W * 0.34, H * 0.24, 105, 62, 'rgba(255, 252, 246, 1.0)', 'rgba(255, 250, 240, 0.78)');
  drawSoftbox(W * 0.72, H * 0.28, 36, 74, 'rgba(255, 255, 255, 0.98)', 'rgba(242, 246, 255, 0.65)');
  drawSoftbox(W * 0.50, H * 0.08, 170, 37, 'rgba(255, 254, 252, 0.92)', 'rgba(248, 247, 245, 0.52)');
  drawSoftbox(W * 0.62, H * 0.44, 65, 44, 'rgba(245, 248, 255, 0.62)', 'rgba(232, 236, 246, 0.28)');
  drawSoftbox(W * 0.06, H * 0.30, 72, 48, 'rgba(255, 249, 242, 0.72)', 'rgba(245, 239, 234, 0.32)');
  drawSoftbox(W * 0.95, H * 0.30, 72, 48, 'rgba(255, 249, 242, 0.72)', 'rgba(245, 239, 234, 0.32)');

  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createKnobFaceTextures(THREE, size = 512, anisotropy = 4) {
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d');

  const cx = size / 2;
  const cy = size / 2;

  const grad = cctx.createRadialGradient(cx * 0.86, cy * 0.82, size * 0.04, cx, cy, size * 0.5);
  grad.addColorStop(0.0, '#FFD200');
  grad.addColorStop(0.45, '#FDCB12');
  grad.addColorStop(0.82, '#FEB504');
  grad.addColorStop(1.0, '#C47000');
  cctx.fillStyle = grad;
  cctx.fillRect(0, 0, size, size);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  for (let r = 24; r < size * 0.47; r += 6) {
    const alpha = 0.032 + (r % 18 === 0 ? 0.024 : 0);
    cctx.strokeStyle = `rgba(136, 74, 0, ${alpha})`;
    cctx.lineWidth = 1.1;
    cctx.beginPath();
    cctx.arc(cx, cy, r, 0, Math.PI * 2);
    cctx.stroke();

    bctx.strokeStyle = r % 12 === 0 ? '#767676' : '#8a8a8a';
    bctx.lineWidth = 1.1;
    bctx.beginPath();
    bctx.arc(cx, cy, r, 0, Math.PI * 2);
    bctx.stroke();
  }

  cctx.strokeStyle = 'rgba(135, 72, 0, 0.22)';
  cctx.lineWidth = 3.5;
  cctx.beginPath();
  cctx.arc(cx, cy, size * 0.41, 0, Math.PI * 2);
  cctx.stroke();

  bctx.strokeStyle = '#484848';
  bctx.lineWidth = 5;
  bctx.beginPath();
  bctx.arc(cx, cy, size * 0.41, 0, Math.PI * 2);
  bctx.stroke();

  const drawSpeakerIcon = (ctx, fillCol, strokeCol) => {
    ctx.save();
    ctx.translate(cx - 4, cy);
    ctx.fillStyle = fillCol;
    ctx.strokeStyle = strokeCol;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(-74, -26);
    ctx.lineTo(-34, -26);
    ctx.lineTo(14, -66);
    ctx.quadraticCurveTo(22, -72, 22, -62);
    ctx.lineTo(22, 62);
    ctx.quadraticCurveTo(22, 72, 14, 66);
    ctx.lineTo(-34, 26);
    ctx.lineTo(-74, 26);
    ctx.quadraticCurveTo(-84, 26, -84, 16);
    ctx.lineTo(-84, -16);
    ctx.quadraticCurveTo(-84, -26, -74, -26);
    ctx.closePath();
    ctx.fill();

    ctx.lineWidth = 17;
    ctx.beginPath();
    ctx.arc(26, 0, 38, -0.68, 0.68, false);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(26, 0, 70, -0.76, 0.76, false);
    ctx.stroke();
    ctx.restore();
  };

  drawSpeakerIcon(cctx, '#443628', '#443628');
  drawSpeakerIcon(bctx, '#323232', '#323232');

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  if (THREE.NoColorSpace !== undefined) bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = anisotropy;

  return { map, bumpMap };
}

function createDebossedBrandTextures(THREE, text = 'Healers', anisotropy = 4) {
  const W = 512;
  const H = 160;

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = W;
  maskCanvas.height = H;
  const mctx = maskCanvas.getContext('2d');
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, W, H);

  mctx.fillStyle = '#ffffff';
  mctx.font = '600 66px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  mctx.textBaseline = 'middle';
  mctx.textAlign = 'left';

  const tracking = 3.5;
  const chars = Array.from(text);
  const widths = chars.map((ch) => mctx.measureText(ch).width);
  const totalW = widths.reduce((sum, w) => sum + w, 0) + tracking * (chars.length - 1);
  let cursorX = (W - totalW) * 0.5;
  const centerY = H * 0.52;

  chars.forEach((ch, idx) => {
    mctx.fillText(ch, cursorX, centerY);
    cursorX += widths[idx] + tracking;
  });

  const rawPixels = mctx.getImageData(0, 0, W, H).data;
  const src = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    src[i] = rawPixels[i * 4] / 255;
  }

  const blurSeparable = (input, radius) => {
    const tmp = new Float32Array(W * H);
    const out = new Float32Array(W * H);
    const inv = 1 / (radius * 2 + 1);

    for (let y = 0; y < H; y++) {
      const row = y * W;
      let acc = input[row] * (radius + 1);
      for (let x = 1; x <= radius; x++) acc += input[row + Math.min(x, W - 1)];
      for (let x = 0; x < W; x++) {
        tmp[row + x] = acc * inv;
        const addIdx = Math.min(W - 1, x + radius + 1);
        const subIdx = Math.max(0, x - radius);
        acc += input[row + addIdx] - input[row + subIdx];
      }
    }

    for (let x = 0; x < W; x++) {
      let acc = tmp[x] * (radius + 1);
      for (let y = 1; y <= radius; y++) acc += tmp[Math.min(y, H - 1) * W + x];
      for (let y = 0; y < H; y++) {
        out[y * W + x] = acc * inv;
        const addIdx = Math.min(H - 1, y + radius + 1);
        const subIdx = Math.max(0, y - radius);
        acc += tmp[addIdx * W + x] - tmp[subIdx * W + x];
      }
    }
    return out;
  };

  const bevel = blurSeparable(blurSeparable(src, 2), 1);
  const softHalo = blurSeparable(bevel, 2);
  const height = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    height[i] = 1.0 - bevel[i];
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = W;
  albedoCanvas.height = H;
  const actx = albedoCanvas.getContext('2d');
  const albedoImg = actx.createImageData(W, H);

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = W;
  normalCanvas.height = H;
  const nctx = normalCanvas.getContext('2d');
  const normalImg = nctx.createImageData(W, H);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = W;
  roughCanvas.height = H;
  const rctx = roughCanvas.getContext('2d');
  const roughImg = rctx.createImageData(W, H);

  const surfR = 107;
  const surfG = 89;
  const surfB = 86;
  const cavR = 54;
  const cavG = 42;
  const cavB = 40;
  const normalStrength = 5.8;

  for (let y = 0; y < H; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(H - 1, y + 1);
    const yUpper = Math.max(0, y - 2);
    for (let x = 0; x < W; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(W - 1, x + 1);
      const idx = y * W + x;
      const p = idx * 4;

      const dhdx = (height[y * W + xp] - height[y * W + xm]) * 0.5;
      const dhdy = (height[yp * W + x] - height[ym * W + x]) * 0.5;

      let nx = -dhdx * normalStrength;
      let ny = dhdy * normalStrength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      normalImg.data[p] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
      normalImg.data[p + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
      normalImg.data[p + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
      normalImg.data[p + 3] = 255;

      const depth = bevel[idx];
      const topLipOcclude = Math.max(0, height[yUpper * W + x] - height[idx]);
      const edgeHighlight = Math.max(0, dhdy) * 56;
      const innerShadow = topLipOcclude * 34;

      const cr = clamp(Math.round(lerp(surfR, cavR, depth) - innerShadow + edgeHighlight), 0, 255);
      const cg = clamp(Math.round(lerp(surfG, cavG, depth) - innerShadow + edgeHighlight), 0, 255);
      const cb = clamp(Math.round(lerp(surfB, cavB, depth) - innerShadow + edgeHighlight), 0, 255);

      const alpha = clamp(Math.max(depth * 2.2, softHalo[idx] * 1.45), 0, 1);

      albedoImg.data[p] = cr;
      albedoImg.data[p + 1] = cg;
      albedoImg.data[p + 2] = cb;
      albedoImg.data[p + 3] = Math.round(alpha * 255);

      const roughVal = Math.round(lerp(168, 122, depth));
      roughImg.data[p] = roughVal;
      roughImg.data[p + 1] = roughVal;
      roughImg.data[p + 2] = roughVal;
      roughImg.data[p + 3] = 255;
    }
  }

  actx.putImageData(albedoImg, 0, 0);
  nctx.putImageData(normalImg, 0, 0);
  rctx.putImageData(roughImg, 0, 0);

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;

  const normalMap = new THREE.CanvasTexture(normalCanvas);
  if (THREE.NoColorSpace !== undefined) normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.anisotropy = anisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  if (THREE.NoColorSpace !== undefined) roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = anisotropy;

  return { map, normalMap, roughnessMap };
}

export class HealersConsole {
  constructor({
    THREE,
    container,
    crtCanvas = null,
    callbacks = {},
    onFallback = null,
    initialState = {},
    dropOnMount = false
  } = {}) {
    if (!THREE) {
      throw tagFailureError(new Error('Three.js dependency is required'), 'dependency_load_failed');
    }
    if (!container) {
      throw tagFailureError(new Error('HealersConsole requires a valid DOM container element.'), 'component_init_failed');
    }

    this.THREE = THREE;
    this.container = container;
    this.crtCanvas = crtCanvas;
    this.onFallback = typeof onFallback === 'function' ? onFallback : null;
    this.callbacks = {
      onPrevious: callbacks.onPrevious || (() => {}),
      onPlayPause: callbacks.onPlayPause || (() => {}),
      onNext: callbacks.onNext || (() => {}),
      onShuffleToggle: callbacks.onShuffleToggle || (() => {}),
      onRepeatToggle: callbacks.onRepeatToggle || (() => {}),
      onQueueToggle: callbacks.onQueueToggle || (() => {}),
      onVolumeChange: callbacks.onVolumeChange || (() => {}),
      onSeekPreview: callbacks.onSeekPreview || (() => {}),
      onSeekCommit: callbacks.onSeekCommit || (() => {}),
      onSeekCancel: callbacks.onSeekCancel || (() => {}),
      onMuteToggle: callbacks.onMuteToggle || (() => {}),
      onListScroll: callbacks.onListScroll || (() => {}),
      onOpenPlaylists: callbacks.onOpenPlaylists || (() => {}),
      onOpenArtists: callbacks.onOpenArtists || (() => {})
    };

    const hasWin = typeof window !== 'undefined';
    const hasDoc = typeof document !== 'undefined';
    const hasNav = typeof navigator !== 'undefined';

    this.motionMql = hasWin && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

    this.isMobile = hasNav && (
      /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.maxTouchPoints > 1 && Math.min(hasWin ? (window.innerWidth || 1024) : 1024, hasWin ? (window.innerHeight || 1024) : 1024) < 1024) ||
      Boolean(hasWin && window.matchMedia?.('(pointer: coarse)')?.matches)
    );
    this.maxAnisotropy = this.isMobile ? 1 : 4;
    this.isPageVisible = hasDoc ? !document.hidden : true;

    const initDur = Math.max(0, Number(initialState.duration ?? initialState.durationSec ?? 0) || 0);
    const initTime = Math.max(0, Number(initialState.currentTime ?? 0) || 0);
    const initProgress = initialState.progress !== undefined
      ? clamp(Number(initialState.progress) || 0, 0, 1)
      : (initDur > 0 ? clamp(initTime / initDur, 0, 1) : 0);

    this.state = {
      isPlaying: Boolean(initialState.isPlaying),
      volume: initialState.isMuted ? 0 : clamp(Number(initialState.volume ?? 0.68), 0, 1),
      progress: initProgress,
      duration: initDur,
      currentTime: initTime,
      shuffle: Boolean(initialState.shuffle),
      repeat: initialState.repeat === 'one' || initialState.repeat === 'all' ? initialState.repeat : 'off',
      queueOpen: Boolean(initialState.queueOpen),
      isSeeking: Boolean(initialState.isSeeking),
      reducedMotion: initialState.reducedMotion !== undefined
        ? Boolean(initialState.reducedMotion)
        : Boolean(this.motionMql?.matches)
    };

    this._geometries = [];
    this._materials = [];
    this._textures = [];
    this._renderTargets = [];
    this._envRenderTarget = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.keyLight = null;
    this.consoleGroup = null;
    this.displayMesh = null;
    this.screenTexture = null;
    this._lastCrtWidth = 0;
    this._lastCrtHeight = 0;
    this.lastScreenUpload = 0;
    this.initialScreenUploads = 0;

    this._rafId = null;
    this.disposed = false;
    this._disposed = false;
    this._fallbackCalled = false;
    this._lastTime = 0;
    this._needsRender = true;
    this._needsShadowUpdate = true;
    this._lastPointerType = this.isMobile ? 'touch' : 'mouse';
    this._consoleBounds = null;
    this._hasCustomZoom = false;
    this._firstResizeDone = false;
    this.resizeObserver = null;
    this._dropAnim = null;
    this.floorShadowMesh = null;
    this.floorShadowMat = null;
    this.floorShadowBaseOpacity = 1;

    this.interactiveMeshes = [];
    this.buttons = new Map();
    this.iconTextures = {};
    this.progressBar = null;
    this.volumeKnob = null;
    this.scrollDial = null;

    this.initialCamera = {
      theta: -0.37,
      phi: 1.44,
      radius: 10.2
    };
    this.camCurrent = { ...this.initialCamera };
    this.camTarget = { ...this.initialCamera };
    this.camVelocity = { theta: 0, phi: 0 };
    this.camLimits = {
      minPhi: 0.22,
      maxPhi: Math.PI - 0.22,
      minRadius: 4.3,
      maxRadius: 16.0
    };

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.activeInteraction = null;
    this.activePointers = new Map();
    this.pinchStartDist = 0;
    this.pinchStartRadius = 0;

    // Reusable math scratch instances to avoid per-frame / per-pointer-move GC churn
    this._scratchNormal = new THREE.Vector3();
    this._scratchPoint = new THREE.Vector3();
    this._scratchHit = new THREE.Vector3();
    this._scratchDialCenter = new THREE.Vector3();
    this._scratchDialAxis = new THREE.Vector3();
    this._scratchDialRef = new THREE.Vector3();
    this._scratchTangentW = new THREE.Vector3();
    this._scratchProjA = new THREE.Vector3();
    this._scratchProjB = new THREE.Vector3();
    this._scratchPlane = new THREE.Plane();

    this._boundContextLost = null;
    this._onWheelBound = null;
    this._onPointerDownBound = null;
    this._onPointerMoveBound = null;
    this._onPointerUpBound = null;
    this._onPointerCancelBound = null;
    this._onDblClickBound = null;
    this._onResizeBound = () => this.resize();
    this._boundVisibility = () => {
      if (typeof document === 'undefined') return;
      this.isPageVisible = !document.hidden;
      if (this.isPageVisible && !this._disposed && this._rafId === null) {
        this._lastTime = 0;
        this._needsRender = true;
        this._startAnimationLoop();
      }
    };
    this._boundMotionChange = (e) => {
      if (this._disposed) return;
      this.state.reducedMotion = Boolean(e?.matches);
      if (this.state.reducedMotion && this._dropAnim?.getState().active) {
        this._applyDropPose(this._dropAnim.settle());
        this._needsShadowUpdate = true;
      }
      if (this.screenTexture) {
        this.screenTexture.needsUpdate = true;
      }
      this._needsRender = true;
    };
    this._animateBound = (now) => this.animate(now);

    try {
      this._initRendererAndScene();
      if (this._disposed) return;

      const buildSteps = [
        () => this.createMaterials(),
        () => {
          this.consoleGroup = new THREE.Group();
          this.scene.add(this.consoleGroup);
        },
        () => this.createBody(),
        () => this.createScreen(),
        () => this.createProgressBar(),
        () => this.createPrimaryButtons(),
        () => this.createVolumeKnob(),
        () => this.createScrollDial(),
        () => this.createSecondaryControls(),
        () => this.createSideDetails(),
        () => this.createCable()
      ];

      for (const step of buildSteps) {
        if (this._disposed) return;
        step();
      }
      if (this._disposed) return;

      if (typeof THREE.Box3 === 'function') {
        this._consoleBounds = new THREE.Box3().setFromObject(this.consoleGroup);
        this._consoleBounds.expandByScalar(0.18);
      }

      this._syncVisualControls(true);
      this._updateCameraPosition();
      this.setupZoom();
      this.setupInteraction();
      this._bindEnvironmentListeners();
      this.resize();
      if (dropOnMount && !this.state.reducedMotion) {
        this._initDropAnimation();
      }
      this._startAnimationLoop();
    } catch (err) {
      const classified = tagFailureError(err, 'component_init_failed');
      this.dispose();
      this._invokeFallbackOnce(classified);
    }
  }

  _invokeFallbackOnce(err) {
    if (this._fallbackCalled) return;
    this._fallbackCalled = true;
    this.onFallback?.(err);
  }

  _getViewportSize() {
    const hasWin = typeof window !== 'undefined';
    const w = this.container.clientWidth || (hasWin ? window.innerWidth : 0);
    const h = this.container.clientHeight || (hasWin ? window.innerHeight : 0);
    return { w, h };
  }

  _initRendererAndScene() {
    const THREE = this.THREE;
    this.scene = new THREE.Scene();

    const { w, h } = this._getViewportSize();
    const safeW = Math.max(1, w || 1);
    const safeH = Math.max(1, h || 1);

    this.camera = new THREE.PerspectiveCamera(34, safeW / safeH, 0.1, 60);
    this.cameraTarget = new THREE.Vector3(0, -0.06, 0);

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance'
      });
    } catch (err) {
      throw tagFailureError(err, 'webgl_unavailable');
    }

    const gl = typeof renderer.getContext === 'function' ? renderer.getContext() : null;
    if (!gl || (typeof gl.isContextLost === 'function' && gl.isContextLost())) {
      try {
        renderer.dispose?.();
      } catch {}
      throw tagFailureError(new Error('WebGL unavailable'), 'webgl_unavailable');
    }

    this.renderer = renderer;
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    this.renderer.setPixelRatio(Math.min(dpr, this.isMobile ? 1.5 : 2));
    this.renderer.setSize(safeW, safeH);

    if (this.renderer.shadowMap) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;

    if (this.renderer.domElement) {
      if (this.renderer.domElement.style) {
        this.renderer.domElement.style.display = 'block';
        this.renderer.domElement.style.width = '100%';
        this.renderer.domElement.style.height = '100%';
        this.renderer.domElement.style.touchAction = 'none';
      }
      this.container.innerHTML = '';
      this.container.appendChild(this.renderer.domElement);

      this._boundContextLost = (e) => {
        e?.preventDefault?.();
        if (this._disposed) return;
        const lostErr = tagFailureError(new Error('WebGL context lost'), 'webgl_unavailable');
        this.dispose();
        this._invokeFallbackOnce(lostErr);
      };
      this.renderer.domElement.addEventListener?.('webglcontextlost', this._boundContextLost, false);
    }

    this._buildStudioEnvironment();
    if (this._disposed) return;

    // Scale direct/hemisphere intensities by Math.PI to match r128 legacy lighting parity in r0.168.0
    const hemiLight = new THREE.HemisphereLight(0xfdf9f6, 0x705d5a, 0.24 * Math.PI);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff8f2, 0.86 * Math.PI);
    keyLight.position.set(-4.2, 5.8, 6.6);
    keyLight.castShadow = true;
    const initialShadowSize = this.isMobile ? 1024 : 2048;
    keyLight.shadow.mapSize.set(initialShadowSize, initialShadowSize);
    keyLight.shadow.camera.near = 1.5;
    keyLight.shadow.camera.far = 18;
    keyLight.shadow.camera.left = -3.2;
    keyLight.shadow.camera.right = 3.2;
    keyLight.shadow.camera.top = 3.6;
    keyLight.shadow.camera.bottom = -3.8;
    keyLight.shadow.bias = -0.00035;
    keyLight.shadow.normalBias = 0.018;
    this.keyLight = keyLight;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xe4e6f6, 0.24 * Math.PI);
    fillLight.position.set(5.4, 1.4, 4.8);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xfff6ee, 0.68 * Math.PI);
    rimLight.position.set(3.8, 4.8, -5.6);
    this.scene.add(rimLight);

    const backInspectLight = new THREE.DirectionalLight(0xf2eae6, 0.52 * Math.PI);
    backInspectLight.position.set(-3.6, 2.8, -6.2);
    this.scene.add(backInspectLight);

    const bounceLight = new THREE.DirectionalLight(0xebd8ce, 0.16 * Math.PI);
    bounceLight.position.set(0.8, -5.2, 3.0);
    this.scene.add(bounceLight);
  }

  /**
   * Safely updates keyLight shadow map resolution after initial allocation,
   * disposing the existing WebGLRenderTarget before setting needsUpdate.
   */
  setShadowMapSize(size) {
    if (!this.keyLight?.shadow || this._disposed) return;
    const safeSize = Math.max(256, Math.round(Number(size) || 1024));
    if (this.keyLight.shadow.map) {
      this.keyLight.shadow.map.dispose();
      this.keyLight.shadow.map = null;
    }
    this.keyLight.shadow.mapSize.set(safeSize, safeSize);
    this.keyLight.shadow.needsUpdate = true;
    if (this.renderer?.shadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this._needsShadowUpdate = true;
    this._needsRender = true;
  }

  _buildStudioEnvironment() {
    const THREE = this.THREE;
    if (typeof THREE.PMREMGenerator !== 'function') return;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader?.();

    const envTex = createStudioEnvTexture(THREE);
    let rt = null;
    try {
      rt = pmrem.fromEquirectangular(envTex);
    } finally {
      envTex.dispose?.();
      pmrem.dispose?.();
    }

    if (this._disposed) {
      rt?.dispose?.();
      return;
    }

    this._trackRT(rt);
    this._envRenderTarget = rt;
    if (rt?.texture) {
      this.scene.environment = rt.texture;
    }
  }

  _trackGeo(geo) {
    this._geometries.push(geo);
    return geo;
  }

  _trackMat(mat) {
    this._materials.push(mat);
    return mat;
  }

  _trackTex(tex) {
    this._textures.push(tex);
    return tex;
  }

  _trackRT(rt) {
    if (rt) this._renderTargets.push(rt);
    return rt;
  }

  createMaterials() {
    const THREE = this.THREE;
    const aniso = this.maxAnisotropy;

    const frontPolymer = createPolymerMaps(THREE, 128, 1337, { repeat: 6, normalStrength: 0.42, roughVariance: 16, anisotropy: aniso });
    const sidePolymer = createPolymerMaps(THREE, 128, 2903, { repeat: 7, normalStrength: 0.82, roughVariance: 26, anisotropy: aniso });
    const enamelMaps = createEnamelMaps(THREE, 128, aniso);
    const brushedMetal = createBrushedMetalMaps(THREE, 128, 2, 3, aniso);
    const rubberMaps = createRubberMaps(THREE, 128, 8, aniso);
    const knobFace = createKnobFaceTextures(THREE, 512, aniso);
    const brandDeboss = createDebossedBrandTextures(THREE, 'Healers', aniso);
    const circleContactTex = this._trackTex(createContactShadowTexture(THREE, 'circle', 128));
    const pillContactTex = this._trackTex(createContactShadowTexture(THREE, 'pill', 128));
    const floorContactTex = this._trackTex(createFloorContactShadowTexture(THREE, 256));

    this._trackTex(frontPolymer.normalMap);
    this._trackTex(frontPolymer.roughnessMap);
    this._trackTex(sidePolymer.normalMap);
    this._trackTex(sidePolymer.roughnessMap);
    this._trackTex(enamelMaps.normalMap);
    this._trackTex(enamelMaps.roughnessMap);
    this._trackTex(brushedMetal.normalMap);
    this._trackTex(brushedMetal.roughnessMap);
    this._trackTex(rubberMaps.normalMap);
    this._trackTex(rubberMaps.roughnessMap);
    this._trackTex(knobFace.map);
    this._trackTex(knobFace.bumpMap);
    this._trackTex(brandDeboss.map);
    this._trackTex(brandDeboss.normalMap);
    this._trackTex(brandDeboss.roughnessMap);

    this.materials = {
      hitProxy: this._trackMat(
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0,
          depthWrite: false
        })
      ),
      contactShadowCircle: this._trackMat(
        new THREE.MeshBasicMaterial({
          map: circleContactTex,
          transparent: true,
          opacity: 0.62,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        })
      ),
      contactShadowPill: this._trackMat(
        new THREE.MeshBasicMaterial({
          map: pillContactTex,
          transparent: true,
          opacity: 0.68,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        })
      ),
      floorContactShadow: this._trackMat(
        new THREE.MeshBasicMaterial({
          map: floorContactTex,
          transparent: true,
          opacity: 1,
          depthWrite: false
        })
      ),
      porcelain: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xF2D7CC),
          roughness: 0.48,
          metalness: 0.0,
          clearcoat: 0.08,
          clearcoatRoughness: 0.45,
          reflectivity: 0.36,
          envMapIntensity: 0.28,
          normalMap: frontPolymer.normalMap,
          normalScale: new THREE.Vector2(0.08, 0.08),
          roughnessMap: frontPolymer.roughnessMap
        })
      ),
      charcoalSide: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0x937D7A),
          roughness: 0.56,
          metalness: 0.02,
          clearcoat: 0.05,
          clearcoatRoughness: 0.54,
          envMapIntensity: 0.32,
          normalMap: sidePolymer.normalMap,
          normalScale: new THREE.Vector2(0.16, 0.16),
          roughnessMap: sidePolymer.roughnessMap
        })
      ),
      charcoalRear: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0x6B5956),
          roughness: 0.62,
          metalness: 0.03,
          clearcoat: 0.04,
          clearcoatRoughness: 0.60,
          envMapIntensity: 0.30,
          normalMap: sidePolymer.normalMap,
          normalScale: new THREE.Vector2(0.20, 0.20),
          roughnessMap: sidePolymer.roughnessMap
        })
      ),
      rearBrandDeboss: this._trackMat(
        new THREE.MeshStandardMaterial({
          map: brandDeboss.map,
          normalMap: brandDeboss.normalMap,
          normalScale: new THREE.Vector2(1.45, 1.45),
          roughnessMap: brandDeboss.roughnessMap,
          roughness: 0.92,
          metalness: 0.04,
          envMapIntensity: 0.55,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        })
      ),
      rearTrimSlate: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0x8E95A4),
          roughness: 0.46,
          metalness: 0.08,
          clearcoat: 0.10,
          clearcoatRoughness: 0.45,
          envMapIntensity: 0.58,
          normalMap: sidePolymer.normalMap,
          normalScale: new THREE.Vector2(0.08, 0.08)
        })
      ),
      darkCavity: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: srgbColor(THREE, 0x181518),
          roughness: 0.84,
          metalness: 0.05,
          envMapIntensity: 0.35
        })
      ),
      screenBezel: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0x1E222F),
          roughness: 0.34,
          metalness: 0.06,
          clearcoat: 0.32,
          clearcoatRoughness: 0.28,
          envMapIntensity: 0.62,
          normalMap: frontPolymer.normalMap,
          normalScale: new THREE.Vector2(0.04, 0.04)
        })
      ),
      darkAnodized: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: srgbColor(THREE, 0x262936),
          roughness: 0.36,
          metalness: 0.65,
          envMapIntensity: 0.72
        })
      ),
      screenGlass: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0x0C0D16),
          roughness: 0.08,
          metalness: 0.02,
          transparent: true,
          opacity: 0.05,
          clearcoat: 0.80,
          clearcoatRoughness: 0.06,
          reflectivity: 0.72,
          envMapIntensity: 0.28,
          depthWrite: false
        })
      ),
      brushedSilver: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: srgbColor(THREE, 0xE8DBD5),
          roughness: 0.26,
          metalness: 0.90,
          envMapIntensity: 1.05,
          normalMap: brushedMetal.normalMap,
          normalScale: new THREE.Vector2(0.22, 0.22),
          roughnessMap: brushedMetal.roughnessMap
        })
      ),
      brushedSilverDark: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: srgbColor(THREE, 0x6E5D5F),
          roughness: 0.36,
          metalness: 0.85,
          envMapIntensity: 0.95,
          normalMap: brushedMetal.normalMap,
          normalScale: new THREE.Vector2(0.26, 0.26)
        })
      ),
      polishedMetal: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xF2EAE6),
          roughness: 0.14,
          metalness: 0.95,
          clearcoat: 0.22,
          clearcoatRoughness: 0.12,
          envMapIntensity: 1.15
        })
      ),
      btnBlue: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0x185FEF),
          roughness: 0.22,
          metalness: 0.01,
          clearcoat: 0.76,
          clearcoatRoughness: 0.12,
          reflectivity: 0.70,
          envMapIntensity: 0.42,
          normalMap: enamelMaps.normalMap,
          normalScale: new THREE.Vector2(0.05, 0.05),
          roughnessMap: enamelMaps.roughnessMap
        })
      ),
      btnPlayYellow: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xFECF5B),
          roughness: 0.28,
          metalness: 0.01,
          clearcoat: 0.48,
          clearcoatRoughness: 0.18,
          reflectivity: 0.56,
          envMapIntensity: 0.34,
          normalMap: enamelMaps.normalMap,
          normalScale: new THREE.Vector2(0.05, 0.05),
          roughnessMap: enamelMaps.roughnessMap
        })
      ),
      btnRepeatYellow: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xF8B707),
          roughness: 0.22,
          metalness: 0.01,
          clearcoat: 0.74,
          clearcoatRoughness: 0.12,
          reflectivity: 0.68,
          envMapIntensity: 0.38,
          normalMap: enamelMaps.normalMap,
          normalScale: new THREE.Vector2(0.05, 0.05),
          roughnessMap: enamelMaps.roughnessMap
        })
      ),
      btnKnobYellow: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xF9B800),
          roughness: 0.22,
          metalness: 0.01,
          clearcoat: 0.74,
          clearcoatRoughness: 0.12,
          reflectivity: 0.68,
          envMapIntensity: 0.38,
          normalMap: enamelMaps.normalMap,
          normalScale: new THREE.Vector2(0.05, 0.05),
          roughnessMap: enamelMaps.roughnessMap
        })
      ),
      btnRedOrange: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xF03224),
          roughness: 0.20,
          metalness: 0.01,
          clearcoat: 0.78,
          clearcoatRoughness: 0.11,
          reflectivity: 0.70,
          envMapIntensity: 0.42,
          normalMap: enamelMaps.normalMap,
          normalScale: new THREE.Vector2(0.05, 0.05),
          roughnessMap: enamelMaps.roughnessMap
        })
      ),
      lanyardRed: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xD54E35),
          roughness: 0.30,
          metalness: 0.01,
          clearcoat: 0.38,
          clearcoatRoughness: 0.22,
          reflectivity: 0.54,
          envMapIntensity: 0.34,
          normalMap: enamelMaps.normalMap,
          normalScale: new THREE.Vector2(0.05, 0.05),
          roughnessMap: enamelMaps.roughnessMap
        })
      ),
      sideSwitchRed: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xC3422D),
          roughness: 0.26,
          metalness: 0.01,
          clearcoat: 0.48,
          clearcoatRoughness: 0.18,
          reflectivity: 0.58,
          envMapIntensity: 0.36,
          normalMap: enamelMaps.normalMap,
          normalScale: new THREE.Vector2(0.05, 0.05),
          roughnessMap: enamelMaps.roughnessMap
        })
      ),
      btnIvory: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xF1D5C2),
          roughness: 0.38,
          metalness: 0.0,
          clearcoat: 0.18,
          clearcoatRoughness: 0.30,
          reflectivity: 0.44,
          envMapIntensity: 0.30,
          normalMap: frontPolymer.normalMap,
          normalScale: new THREE.Vector2(0.06, 0.06),
          roughnessMap: frontPolymer.roughnessMap
        })
      ),
      progressHousing: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0x2B2627),
          roughness: 0.44,
          metalness: 0.04,
          clearcoat: 0.16,
          clearcoatRoughness: 0.40,
          envMapIntensity: 0.48,
          normalMap: sidePolymer.normalMap,
          normalScale: new THREE.Vector2(0.06, 0.06)
        })
      ),
      progressGroove: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: srgbColor(THREE, 0x272224),
          roughness: 0.82,
          metalness: 0.04
        })
      ),
      progressFillPink: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xFD67C0),
          roughness: 0.22,
          metalness: 0.02,
          clearcoat: 0.72,
          clearcoatRoughness: 0.14,
          reflectivity: 0.64,
          envMapIntensity: 0.38
        })
      ),
      progressThumb: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xECD6CA),
          roughness: 0.26,
          metalness: 0.24,
          clearcoat: 0.56,
          clearcoatRoughness: 0.16,
          envMapIntensity: 0.52
        })
      ),
      knobBaseDark: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: srgbColor(THREE, 0x30201A),
          roughness: 0.56,
          metalness: 0.16,
          envMapIntensity: 0.40,
          normalMap: rubberMaps.normalMap,
          normalScale: new THREE.Vector2(0.18, 0.18),
          roughnessMap: rubberMaps.roughnessMap
        })
      ),
      knobMetalRim: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xEFE0D7),
          roughness: 0.16,
          metalness: 0.90,
          clearcoat: 0.22,
          clearcoatRoughness: 0.14,
          envMapIntensity: 0.95,
          normalMap: brushedMetal.normalMap,
          normalScale: new THREE.Vector2(0.08, 0.08)
        })
      ),
      knobTopYellow: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          map: knobFace.map,
          bumpMap: knobFace.bumpMap,
          bumpScale: 0.006,
          roughness: 0.22,
          metalness: 0.02,
          clearcoat: 0.74,
          clearcoatRoughness: 0.12,
          reflectivity: 0.68,
          envMapIntensity: 0.38,
          roughnessMap: enamelMaps.roughnessMap
        })
      ),
      sideMagentaPill: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xB01D6D),
          roughness: 0.22,
          metalness: 0.02,
          clearcoat: 0.72,
          clearcoatRoughness: 0.14,
          envMapIntensity: 0.42,
          normalMap: enamelMaps.normalMap,
          normalScale: new THREE.Vector2(0.04, 0.04)
        })
      ),
      sideMagentaDot: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xB31B70),
          roughness: 0.22,
          metalness: 0.02,
          clearcoat: 0.72,
          clearcoatRoughness: 0.14,
          envMapIntensity: 0.42,
          normalMap: enamelMaps.normalMap,
          normalScale: new THREE.Vector2(0.04, 0.04)
        })
      ),
      tabYellow: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0xFEBF18),
          roughness: 0.28,
          metalness: 0.01,
          clearcoat: 0.36,
          clearcoatRoughness: 0.22,
          envMapIntensity: 0.30,
          normalMap: frontPolymer.normalMap,
          normalScale: new THREE.Vector2(0.06, 0.06),
          roughnessMap: frontPolymer.roughnessMap
        })
      ),
      tabBlue: this._trackMat(
        new THREE.MeshPhysicalMaterial({
          color: srgbColor(THREE, 0x3167FD),
          roughness: 0.26,
          metalness: 0.02,
          clearcoat: 0.42,
          clearcoatRoughness: 0.20,
          envMapIntensity: 0.36,
          normalMap: frontPolymer.normalMap,
          normalScale: new THREE.Vector2(0.06, 0.06),
          roughnessMap: frontPolymer.roughnessMap
        })
      ),
      rubberDark: this._trackMat(
        new THREE.MeshStandardMaterial({
          color: srgbColor(THREE, 0x27262a),
          roughness: 0.84,
          metalness: 0.02,
          envMapIntensity: 0.45,
          normalMap: rubberMaps.normalMap,
          normalScale: new THREE.Vector2(0.24, 0.24),
          roughnessMap: rubberMaps.roughnessMap
        })
      )
    };
  }

  createBody() {
    const THREE = this.THREE;
    const bodyGroup = new THREE.Group();
    bodyGroup.name = 'MainBody';
    this.consoleGroup.add(bodyGroup);

    const W = 3.10;
    const H = 4.02;
    const R = 0.27;

    const frontShape = createRoundedRectShape(THREE, W - 0.12, H - 0.12, R - 0.04);
    const screenHole = createRoundedRectHole(THREE, 2.44, 1.66, 0.17, 0, 0.88);
    frontShape.holes.push(screenHole);

    const frontGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(frontShape, {
        depth: 0.17,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.06,
        bevelOffset: 0,
        bevelSegments: 5,
        curveSegments: 18
      })
    );
    const frontMesh = new THREE.Mesh(frontGeo, this.materials.porcelain);
    frontMesh.position.z = 0.085;
    frontMesh.castShadow = true;
    frontMesh.receiveShadow = true;
    bodyGroup.add(frontMesh);

    const seamShape = createRoundedRectShape(THREE, W - 0.048, H - 0.048, R - 0.018);
    const seamGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(seamShape, {
        depth: 0.036,
        bevelEnabled: false,
        curveSegments: 16
      })
    );
    const seamMesh = new THREE.Mesh(seamGeo, this.materials.darkCavity);
    seamMesh.position.z = 0.054;
    bodyGroup.add(seamMesh);

    const midShape = createRoundedRectShape(THREE, W - 0.09, H - 0.09, R - 0.03);
    const midGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(midShape, {
        depth: 0.25,
        bevelEnabled: true,
        bevelThickness: 0.045,
        bevelSize: 0.045,
        bevelSegments: 4,
        curveSegments: 16
      })
    );
    const midMesh = new THREE.Mesh(midGeo, this.materials.charcoalSide);
    midMesh.position.z = -0.20;
    midMesh.castShadow = true;
    midMesh.receiveShadow = true;
    bodyGroup.add(midMesh);

    const trimShape = createRoundedRectShape(THREE, W - 0.11, H - 0.11, R - 0.035);
    const trimGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(trimShape, {
        depth: 0.04,
        bevelEnabled: true,
        bevelThickness: 0.025,
        bevelSize: 0.025,
        bevelSegments: 3,
        curveSegments: 16
      })
    );
    const trimMesh = new THREE.Mesh(trimGeo, this.materials.rearTrimSlate);
    trimMesh.position.z = -0.245;
    trimMesh.castShadow = true;
    trimMesh.receiveShadow = true;
    bodyGroup.add(trimMesh);

    const rearShape = createRoundedRectShape(THREE, W - 0.18, H - 0.18, R - 0.05);
    const rearGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(rearShape, {
        depth: 0.055,
        bevelEnabled: true,
        bevelThickness: 0.042,
        bevelSize: 0.042,
        bevelSegments: 3,
        curveSegments: 16
      })
    );
    const rearMesh = new THREE.Mesh(rearGeo, this.materials.charcoalRear);
    rearMesh.position.z = -0.295;
    rearMesh.castShadow = true;
    rearMesh.receiveShadow = true;
    bodyGroup.add(rearMesh);

    const panelFrameShape = createRoundedRectShape(THREE, 1.94, 1.48, 0.14);
    const panelFrameGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(panelFrameShape, {
        depth: 0.015,
        bevelEnabled: false,
        curveSegments: 16
      })
    );
    const panelSeam = new THREE.Mesh(panelFrameGeo, this.materials.darkCavity);
    panelSeam.position.set(0, -0.58, -0.342);
    bodyGroup.add(panelSeam);

    const panelDoorShape = createRoundedRectShape(THREE, 1.86, 1.40, 0.12);
    const panelDoorGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(panelDoorShape, {
        depth: 0.014,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 3,
        curveSegments: 16
      })
    );
    const panelDoor = new THREE.Mesh(panelDoorGeo, this.materials.charcoalSide);
    panelDoor.position.set(0, -0.58, -0.348);
    panelDoor.receiveShadow = true;
    bodyGroup.add(panelDoor);

    const ribGeo = this._trackGeo(new THREE.BoxGeometry(0.46, 0.022, 0.016));
    for (let i = 0; i < 3; i++) {
      const rib = new THREE.Mesh(ribGeo, this.materials.charcoalRear);
      rib.position.set(0, 0.02 - i * 0.055, -0.36);
      bodyGroup.add(rib);
    }

    const brandPlaneGeo = this._trackGeo(new THREE.PlaneGeometry(1.48, 0.46));
    const brandPlane = new THREE.Mesh(brandPlaneGeo, this.materials.rearBrandDeboss);
    brandPlane.position.set(0, -0.68, -0.3564);
    brandPlane.rotation.y = Math.PI;
    brandPlane.receiveShadow = true;
    bodyGroup.add(brandPlane);

    const holeGeo = this._trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.015, 10));
    holeGeo.rotateX(Math.PI / 2);
    const rearSpeakerCenter = new THREE.Vector3(0, 0.92, -0.336);
    const rings = [
      { r: 0, count: 1 },
      { r: 0.11, count: 6 },
      { r: 0.22, count: 12 },
      { r: 0.33, count: 18 },
      { r: 0.44, count: 24 }
    ];
    if (typeof THREE.InstancedMesh === 'function' && typeof THREE.Object3D === 'function') {
      const totalHoles = rings.reduce((sum, item) => sum + item.count, 0);
      const holesMesh = new THREE.InstancedMesh(holeGeo, this.materials.darkCavity, totalHoles);
      const dummy = new THREE.Object3D();
      let hIdx = 0;
      rings.forEach(({ r, count }) => {
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2;
          dummy.position.set(
            rearSpeakerCenter.x + Math.cos(a) * r,
            rearSpeakerCenter.y + Math.sin(a) * r,
            rearSpeakerCenter.z
          );
          dummy.updateMatrix();
          holesMesh.setMatrixAt(hIdx++, dummy.matrix);
        }
      });
      holesMesh.instanceMatrix.needsUpdate = true;
      bodyGroup.add(holesMesh);
    } else {
      rings.forEach(({ r, count }) => {
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2;
          const hole = new THREE.Mesh(holeGeo, this.materials.darkCavity);
          hole.position.set(
            rearSpeakerCenter.x + Math.cos(a) * r,
            rearSpeakerCenter.y + Math.sin(a) * r,
            rearSpeakerCenter.z
          );
          bodyGroup.add(hole);
        }
      });
    }

    const padGeo = this._trackGeo(new THREE.CylinderGeometry(0.11, 0.12, 0.024, 20));
    padGeo.rotateX(Math.PI / 2);
    [-1.08, 1.08].forEach((px) => {
      const pad = new THREE.Mesh(padGeo, this.materials.rubberDark);
      pad.position.set(px, -1.66, -0.345);
      bodyGroup.add(pad);
    });

    const frontScrewCoords = [
      [-1.33, 1.79],
      [1.33, 1.79],
      [-1.33, -1.79],
      [1.33, -1.79]
    ];
    frontScrewCoords.forEach(([sx, sy], idx) => {
      const screw = this._createPhillipsScrew(0.082, 0.024, true);
      screw.position.set(sx, sy, 0.3155);
      screw.rotation.z = 0.25 + idx * 0.68;
      bodyGroup.add(screw);
    });

    const rearScrewCoords = [
      [-1.24, 1.70],
      [1.24, 1.70],
      [-1.24, -1.70],
      [1.24, -1.70]
    ];
    rearScrewCoords.forEach(([sx, sy], idx) => {
      const screw = this._createPhillipsScrew(0.064, 0.02, false);
      screw.position.set(sx, sy, -0.337);
      screw.rotation.y = Math.PI;
      screw.rotation.z = 0.5 + idx * 0.52;
      bodyGroup.add(screw);
    });

    this._buildFloorContactShadow();
  }

  _buildFloorContactShadow() {
    const THREE = this.THREE;
    const shadowGeo = this._trackGeo(new THREE.PlaneGeometry(4.2, 2.2));
    const shadowMat = this.materials.floorContactShadow;
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.name = 'ConsoleFloorShadow';
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -2.26;
    this.floorShadowMesh = shadowMesh;
    this.floorShadowMat = shadowMat;
    this.floorShadowBaseOpacity = 1;
    this.scene.add(shadowMesh);
  }

  _getDropHeight() {
    const camDist = this.initialCamera?.radius || this.camCurrent?.radius || 10.2;
    const camY = this.camera?.position?.y ?? 0;
    const fovDeg = this.camera?.fov || 34;
    return computeOffscreenDropHeight({
      cameraY: camY,
      cameraDist: camDist,
      fovDeg,
      bottomExtent: 2.08,
      depthExtent: 1.72,
      margin: 0.65
    });
  }

  _applyDropPose(dropState) {
    if (!dropState || !this.consoleGroup) return;
    this.consoleGroup.position.y = dropState.y;
    this.consoleGroup.rotation.x = dropState.rotX;
    this.consoleGroup.rotation.z = dropState.rotZ;
    this.consoleGroup.updateMatrixWorld?.(true);
    if (this.floorShadowMesh) {
      this.floorShadowMesh.scale.set(dropState.shadowScale, dropState.shadowScale, 1);
    }
    if (this.floorShadowMat) {
      this.floorShadowMat.opacity = this.floorShadowBaseOpacity * dropState.shadowOpacityFactor;
    }
  }

  _initDropAnimation() {
    this._dropAnim = createDropBounceController({
      dropHeight: this._getDropHeight(),
      preDropRatio: 0.25,
      primaryDuration: 0.43,
      targetBounceHeight: 0.45,
      minRestitution: 0.21,
      maxRestitution: 0.27,
      maxBounces: 2,
      minApex: 0.015,
      initialTiltX: -0.046,
      initialTiltZ: 0.032,
      halfWidth: 1.55,
      halfDepth: 0.42
    });
    this._applyDropPose(this._dropAnim.getState());
    this._needsRender = true;
  }

  _createPhillipsScrew(radius, height, includeContactAO = false) {
    const THREE = this.THREE;
    const group = new THREE.Group();

    if (includeContactAO) {
      const aoMesh = new THREE.Mesh(
        this._trackGeo(new THREE.PlaneGeometry(radius * 3.1, radius * 3.1)),
        this.materials.contactShadowCircle
      );
      aoMesh.position.z = 0.0005;
      group.add(aoMesh);
    }

    const seatGeo = this._trackGeo(new THREE.CylinderGeometry(radius * 1.14, radius * 1.16, 0.012, 24));
    seatGeo.rotateX(Math.PI / 2);
    const seat = new THREE.Mesh(seatGeo, this.materials.darkCavity);
    seat.position.z = 0.001;
    group.add(seat);

    const headPts = [
      new THREE.Vector2(radius * 0.88, 0.0),
      new THREE.Vector2(radius * 1.00, 0.0),
      new THREE.Vector2(radius * 1.00, height * 0.42),
      new THREE.Vector2(radius * 0.90, height * 0.78),
      new THREE.Vector2(radius * 0.68, height * 0.96),
      new THREE.Vector2(radius * 0.34, height * 1.00),
      new THREE.Vector2(0.0, height * 1.00)
    ];
    const headGeo = this._trackGeo(new THREE.LatheGeometry(headPts, 20));
    headGeo.rotateX(Math.PI / 2);
    const head = new THREE.Mesh(headGeo, this.materials.brushedSilver);
    head.position.z = 0.003;
    head.receiveShadow = true;
    group.add(head);

    const collarGeo = this._trackGeo(new THREE.TorusGeometry(radius * 0.88, radius * 0.06, 8, 18));
    const collar = new THREE.Mesh(collarGeo, this.materials.polishedMetal);
    collar.position.z = height * 0.76;
    group.add(collar);

    const slotLen = radius * 1.24;
    const slotW = radius * 0.25;
    const slotDepth = 0.009;
    const slotGeoA = this._trackGeo(new THREE.BoxGeometry(slotLen, slotW, slotDepth));
    const slotGeoB = this._trackGeo(new THREE.BoxGeometry(slotW, slotLen, slotDepth));

    const slotA = new THREE.Mesh(slotGeoA, this.materials.darkCavity);
    const slotB = new THREE.Mesh(slotGeoB, this.materials.darkCavity);
    slotA.position.z = height + 0.0005;
    slotB.position.z = height + 0.0005;
    group.add(slotA, slotB);

    return group;
  }

  _buildCrtTexture(canvas) {
    const THREE = this.THREE;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 1;
    tex.needsUpdate = true;
    return tex;
  }

  createScreen() {
    const THREE = this.THREE;
    const screenGroup = new THREE.Group();
    screenGroup.name = 'ScreenAssembly';
    screenGroup.position.set(0, 0.88, 0);
    this.consoleGroup.add(screenGroup);

    const outerGasket = createRoundedRectShape(THREE, 2.50, 1.72, 0.185);
    outerGasket.holes.push(createRoundedRectHole(THREE, 2.41, 1.63, 0.16));
    const outerGasketGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(outerGasket, {
        depth: 0.025,
        bevelEnabled: false,
        curveSegments: 22
      })
    );
    const outerGasketMesh = new THREE.Mesh(outerGasketGeo, this.materials.darkCavity);
    outerGasketMesh.position.z = 0.286;
    screenGroup.add(outerGasketMesh);

    const bezelOuter = createRoundedRectShape(THREE, 2.47, 1.69, 0.175);
    bezelOuter.holes.push(createRoundedRectHole(THREE, 2.26, 1.48, 0.11));
    const bezelGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(bezelOuter, {
        depth: 0.125,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.016,
        bevelSegments: 5,
        curveSegments: 24
      })
    );
    const bezelMesh = new THREE.Mesh(bezelGeo, this.materials.screenBezel);
    bezelMesh.position.z = 0.165;
    bezelMesh.castShadow = true;
    bezelMesh.receiveShadow = true;
    screenGroup.add(bezelMesh);

    const rimOuter = createRoundedRectShape(THREE, 2.28, 1.50, 0.115);
    rimOuter.holes.push(createRoundedRectHole(THREE, 2.21, 1.43, 0.088));
    const rimGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(rimOuter, {
        depth: 0.052,
        bevelEnabled: false,
        curveSegments: 20
      })
    );
    const rimMesh = new THREE.Mesh(rimGeo, this.materials.darkAnodized);
    rimMesh.position.z = 0.188;
    screenGroup.add(rimMesh);

    const backingGeo = this._trackGeo(new THREE.PlaneGeometry(2.34, 1.56));
    const backingMesh = new THREE.Mesh(backingGeo, this.materials.darkCavity);
    backingMesh.position.z = 0.178;
    screenGroup.add(backingMesh);

    let sourceCanvas = this.crtCanvas;
    if (!sourceCanvas && typeof document !== 'undefined') {
      sourceCanvas = document.createElement('canvas');
      sourceCanvas.width = 480;
      sourceCanvas.height = 300;
      const ctx = sourceCanvas.getContext('2d');
      ctx.fillStyle = '#070709';
      ctx.fillRect(0, 0, 480, 300);
    }
    const srcW = sourceCanvas ? (sourceCanvas.width || 0) : 0;
    const srcH = sourceCanvas ? (sourceCanvas.height || 0) : 0;
    const hasValidDims = srcW > 0 && srcH > 0;
    this._lastCrtWidth = hasValidDims ? srcW : 0;
    this._lastCrtHeight = hasValidDims ? srcH : 0;

    this.screenTexture = hasValidDims ? this._trackTex(this._buildCrtTexture(sourceCanvas)) : null;

    const displayMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: srgbColor(THREE, 0x050508),
        map: this.screenTexture,
        emissiveMap: this.screenTexture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: hasValidDims ? 0.76 : 0,
        roughness: 0.88,
        metalness: 0.0,
        envMapIntensity: 0.02
      })
    );
    const displayGeo = this._trackGeo(new THREE.PlaneGeometry(2.20, 1.38));
    this.displayMesh = new THREE.Mesh(displayGeo, displayMat);
    this.displayMesh.position.z = 0.194;
    screenGroup.add(this.displayMesh);

    const glassShape = createRoundedRectShape(THREE, 2.30, 1.52, 0.12);
    const glassGeo = this._trackGeo(new THREE.ShapeGeometry(glassShape, 20));
    const glassMesh = new THREE.Mesh(glassGeo, this.materials.screenGlass);
    glassMesh.position.z = 0.252;
    screenGroup.add(glassMesh);
  }

  createProgressBar() {
    const THREE = this.THREE;
    const barGroup = new THREE.Group();
    barGroup.name = 'MusicProgressBar';
    barGroup.position.set(0, -0.155, 0);
    this.consoleGroup.add(barGroup);

    const barW = 2.44;
    const barH = 0.205;
    const barR = barH * 0.5;
    const trackLen = 1.32;
    const trackLeft = -trackLen * 0.5;
    const trackRight = trackLen * 0.5;
    const trackH = 0.056;

    const outerSeatShape = createRoundedRectShape(THREE, barW + 0.032, barH + 0.028, barR + 0.014);
    const outerSeatGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(outerSeatShape, {
        depth: 0.015,
        bevelEnabled: false,
        curveSegments: 20
      })
    );
    const outerSeat = new THREE.Mesh(outerSeatGeo, this.materials.darkCavity);
    outerSeat.position.z = 0.301;
    barGroup.add(outerSeat);

    const panelShape = createRoundedRectShape(THREE, barW, barH, barR);
    const panelGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(panelShape, {
        depth: 0.012,
        bevelEnabled: true,
        bevelThickness: 0.006,
        bevelSize: 0.006,
        bevelSegments: 4,
        curveSegments: 22
      })
    );
    const panelMesh = new THREE.Mesh(panelGeo, this.materials.progressHousing);
    panelMesh.position.z = 0.303;
    panelMesh.receiveShadow = true;
    barGroup.add(panelMesh);

    const timeCanvas = document.createElement('canvas');
    timeCanvas.width = 512;
    timeCanvas.height = 48;
    const timeCtx = timeCanvas.getContext('2d');
    const timeTex = this._trackTex(new THREE.CanvasTexture(timeCanvas));
    timeTex.colorSpace = THREE.SRGBColorSpace;
    timeTex.anisotropy = this.maxAnisotropy;

    const timeMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        map: timeTex,
        transparent: true,
        depthWrite: false
      })
    );
    const timePlaneGeo = this._trackGeo(new THREE.PlaneGeometry(barW - 0.06, barH - 0.02));
    const timePlane = new THREE.Mesh(timePlaneGeo, timeMat);
    timePlane.position.z = 0.323;
    barGroup.add(timePlane);

    const grooveShape = createRoundedRectShape(THREE, trackLen, trackH, trackH * 0.5);
    const grooveGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(grooveShape, {
        depth: 0.008,
        bevelEnabled: false,
        curveSegments: 14
      })
    );
    const grooveMesh = new THREE.Mesh(grooveGeo, this.materials.progressGroove);
    grooveMesh.position.z = 0.317;
    grooveMesh.receiveShadow = true;
    barGroup.add(grooveMesh);

    const fillCapGeo = this._trackGeo(new THREE.CylinderGeometry(trackH * 0.44, trackH * 0.44, 0.016, 16));
    fillCapGeo.rotateX(Math.PI / 2);
    const fillCap = new THREE.Mesh(fillCapGeo, this.materials.progressFillPink);
    fillCap.position.set(trackLeft + trackH * 0.44, 0, 0.323);
    barGroup.add(fillCap);

    const fillBarGeo = this._trackGeo(new THREE.BoxGeometry(1, trackH * 0.88, 0.016));
    const fillBar = new THREE.Mesh(fillBarGeo, this.materials.progressFillPink);
    fillBar.position.set(trackLeft, 0, 0.323);
    barGroup.add(fillBar);

    const thumbR = 0.092;
    const thumbPts = [
      new THREE.Vector2(thumbR * 0.88, 0.0),
      new THREE.Vector2(thumbR * 1.00, 0.0),
      new THREE.Vector2(thumbR * 1.00, 0.026),
      new THREE.Vector2(thumbR * 0.92, 0.044),
      new THREE.Vector2(thumbR * 0.74, 0.054),
      new THREE.Vector2(thumbR * 0.36, 0.057),
      new THREE.Vector2(0.0, 0.058)
    ];
    const thumbGeo = this._trackGeo(new THREE.LatheGeometry(thumbPts, 36));
    thumbGeo.rotateX(Math.PI / 2);

    const thumbGroup = new THREE.Group();
    thumbGroup.position.set(trackLeft, 0, 0.318);
    barGroup.add(thumbGroup);

    const thumbAO = new THREE.Mesh(
      this._trackGeo(new THREE.PlaneGeometry(thumbR * 3.0, thumbR * 3.0)),
      this.materials.contactShadowCircle
    );
    thumbAO.position.z = 0.0058;
    thumbGroup.add(thumbAO);

    const thumbShadowRing = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(thumbR * 1.08, thumbR * 1.12, 0.01, 28)).rotateX(Math.PI / 2),
      this.materials.darkCavity
    );
    thumbShadowRing.position.z = 0.002;
    thumbGroup.add(thumbShadowRing);

    const thumbMesh = new THREE.Mesh(thumbGeo, this.materials.progressThumb);
    thumbMesh.position.z = 0.005;
    thumbMesh.castShadow = true;
    thumbMesh.receiveShadow = true;
    thumbMesh.userData = { controlType: 'progress', controlId: 'progressThumb' };
    thumbGroup.add(thumbMesh);

    const hitMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false
      })
    );
    const hitPlane = new THREE.Mesh(
      this._trackGeo(new THREE.PlaneGeometry(trackLen + 0.24, barH + 0.08)),
      hitMat
    );
    hitPlane.position.z = 0.362;
    hitPlane.userData = { controlType: 'progress', controlId: 'progressTrack' };
    barGroup.add(hitPlane);

    this.interactiveMeshes.push(thumbMesh, hitPlane);

    this.progressBar = {
      group: barGroup,
      trackLeft,
      trackRight,
      trackLen,
      trackH,
      fillBar,
      fillCap,
      thumbGroup,
      thumbMesh,
      hitPlane,
      timeCanvas,
      timeCtx,
      timeTex,
      lastElapsedStr: '',
      lastTotalStr: '',
      displayedProgress: this.state.progress
    };

    this._updateProgressBarVisuals(this.state.progress, true);
  }

  _updateProgressBarVisuals(progressVal, forceTimeRedraw = false) {
    if (!this.progressBar) return;
    const pb = this.progressBar;
    const p = clamp(Number.isFinite(progressVal) ? progressVal : 0, 0, 1);
    pb.displayedProgress = p;

    const thumbX = lerp(pb.trackLeft, pb.trackRight, p);
    pb.thumbGroup.position.x = thumbX;

    const capOffset = pb.trackH * 0.44;
    const fillW = Math.max(0.001, (thumbX - pb.trackLeft) - capOffset * 0.45);
    pb.fillBar.visible = p > 0.006;
    pb.fillCap.visible = p > 0.006;
    pb.fillBar.scale.x = fillW;
    pb.fillBar.position.x = pb.trackLeft + capOffset * 0.65 + fillW * 0.5;

    const dur = Math.max(0, Number(this.state.duration) || 0);
    const elapsedSec = dur > 0 ? p * dur : 0;
    const elapsedStr = formatDurationMMSS(elapsedSec);
    const totalStr = formatDurationMMSS(dur);

    if (forceTimeRedraw || elapsedStr !== pb.lastElapsedStr || totalStr !== pb.lastTotalStr) {
      pb.lastElapsedStr = elapsedStr;
      pb.lastTotalStr = totalStr;

      const ctx = pb.timeCtx;
      const W = pb.timeCanvas.width;
      const H = pb.timeCanvas.height;
      ctx.clearRect(0, 0, W, H);

      ctx.font = '500 22px Inter, ui-monospace, SFMono-Regular, Menlo, sans-serif';
      ctx.fillStyle = '#CFC6C7';
      ctx.textBaseline = 'middle';

      ctx.textAlign = 'left';
      ctx.fillText(elapsedStr, 23, H * 0.52);

      ctx.textAlign = 'right';
      ctx.fillText(totalStr, W - 23, H * 0.52);

      pb.timeTex.needsUpdate = true;
    }
  }

  _createIconTexture(iconType) {
    if (this.iconTextures[iconType]) {
      return this.iconTextures[iconType];
    }

    const THREE = this.THREE;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2;
    const cy = size / 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const darkCol = '#302928';
    const playDarkCol = '#362E2A';
    const whiteCol = '#ffffff';

    const drawRoundedRect = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
      ctx.fill();
    };

    const drawTriangle = (x1, y1, x2, y2, x3, y3) => {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x3, y3);
      ctx.closePath();
      ctx.fill();
    };

    switch (iconType) {
      case 'prev': {
        ctx.fillStyle = darkCol;
        drawRoundedRect(46, 78, 17, 100, 7);
        drawTriangle(68, cy, 134, 80, 134, 176);
        drawTriangle(136, cy, 202, 80, 202, 176);
        break;
      }
      case 'next': {
        ctx.fillStyle = darkCol;
        drawTriangle(120, cy, 54, 80, 54, 176);
        drawTriangle(188, cy, 122, 80, 122, 176);
        drawRoundedRect(193, 78, 17, 100, 7);
        break;
      }
      case 'pause': {
        ctx.fillStyle = playDarkCol;
        drawRoundedRect(82, 66, 30, 124, 12);
        drawRoundedRect(144, 66, 30, 124, 12);
        break;
      }
      case 'play': {
        ctx.fillStyle = playDarkCol;
        ctx.beginPath();
        ctx.moveTo(92, 68);
        ctx.lineTo(188, cy);
        ctx.lineTo(92, 188);
        ctx.closePath();
        ctx.lineWidth = 14;
        ctx.strokeStyle = playDarkCol;
        ctx.stroke();
        ctx.fill();
        break;
      }
      case 'shuffle':
      case 'shuffleActive': {
        const isAct = iconType === 'shuffleActive';
        ctx.strokeStyle = whiteCol;
        ctx.fillStyle = whiteCol;
        ctx.lineWidth = isAct ? 18 : 15;

        if (isAct) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.44)';
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.arc(cx, cy, 102, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        ctx.beginPath();
        ctx.moveTo(64, 92);
        ctx.bezierCurveTo(112, 92, 128, 164, 174, 164);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(64, 164);
        ctx.bezierCurveTo(112, 164, 128, 92, 174, 92);
        ctx.stroke();

        drawTriangle(196, 92, 166, 72, 166, 112);
        drawTriangle(196, 164, 166, 144, 166, 184);

        if (isAct) {
          ctx.beginPath();
          ctx.arc(cx, 208, 9, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'repeatOff':
      case 'repeatAll':
      case 'repeatOne': {
        const isAct = iconType !== 'repeatOff';
        ctx.strokeStyle = darkCol;
        ctx.fillStyle = darkCol;
        ctx.lineWidth = isAct ? 16 : 14;

        if (isAct) {
          ctx.save();
          ctx.strokeStyle = 'rgba(32, 30, 29, 0.34)';
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.arc(cx, cy, 104, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        ctx.beginPath();
        ctx.moveTo(74, 122);
        ctx.lineTo(74, 100);
        ctx.quadraticCurveTo(74, 78, 98, 78);
        ctx.lineTo(162, 78);
        ctx.stroke();
        drawTriangle(190, 78, 158, 56, 158, 100);

        ctx.beginPath();
        ctx.moveTo(182, 134);
        ctx.lineTo(182, 156);
        ctx.quadraticCurveTo(182, 178, 158, 178);
        ctx.lineTo(94, 178);
        ctx.stroke();
        drawTriangle(66, 178, 98, 156, 98, 200);

        if (iconType === 'repeatOne') {
          ctx.font = '800 58px Inter, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('1', cx, cy + 3);
        } else if (iconType === 'repeatAll') {
          ctx.beginPath();
          ctx.arc(cx, cy, 11, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'queue':
      case 'queueActive': {
        const isAct = iconType === 'queueActive';
        ctx.fillStyle = whiteCol;

        if (isAct) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.arc(cx, cy, 102, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        const ys = [88, 128, 168];
        ys.forEach((y, idx) => {
          ctx.beginPath();
          ctx.arc(74, y, 9.5, 0, Math.PI * 2);
          ctx.fill();

          const barW = idx === 2 ? 78 : 96;
          drawRoundedRect(98, y - 8, barW, 16, 8);
        });
        drawTriangle(194, 168, 174, 154, 174, 182);
        break;
      }
    }

    const tex = this._trackTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    this.iconTextures[iconType] = tex;
    return tex;
  }

  _createPhysicalButton(config) {
    const THREE = this.THREE;
    const {
      id,
      x,
      y,
      shape = 'circle',
      radius = 0.22,
      width = 0.72,
      height = 0.38,
      capHeight = 0.12,
      material,
      iconType,
      iconSize = 0.26,
      travel = 0.048,
      parent = this.consoleGroup
    } = config;

    const btnGroup = new THREE.Group();
    btnGroup.name = `Button_${id}`;
    btnGroup.position.set(x, y, 0);
    parent.add(btnGroup);

    const capGroup = new THREE.Group();
    const restZ = 0.312;
    capGroup.position.z = restZ;
    btnGroup.add(capGroup);

    let capMesh;
    let iconZ = capHeight + 0.002;

    if (shape === 'pill') {
      const aoPlane = new THREE.Mesh(
        this._trackGeo(new THREE.PlaneGeometry(width * 1.52, height * 2.08)),
        this.materials.contactShadowPill
      );
      aoPlane.position.z = 0.3158;
      btnGroup.add(aoPlane);

      const cornerR = height * 0.5;
      const socketShape = createRoundedRectShape(THREE, width + 0.044, height + 0.044, cornerR + 0.022, 0, 0, 32);
      const socketGeo = this._trackGeo(
        new THREE.ExtrudeGeometry(socketShape, {
          depth: 0.026,
          bevelEnabled: true,
          bevelThickness: 0.006,
          bevelSize: 0.006,
          bevelSegments: 4
        })
      );
      const socket = new THREE.Mesh(socketGeo, this.materials.darkCavity);
      socket.position.z = 0.298;
      socket.receiveShadow = true;
      btnGroup.add(socket);

      const capBevel = 0.036;
      const capDepth = Math.max(0.026, capHeight - capBevel * 2);
      const capShape = createRoundedRectShape(
        THREE,
        width - capBevel * 2,
        height - capBevel * 2,
        Math.max(0.02, cornerR - capBevel),
        0,
        0,
        32
      );
      const capGeo = this._trackGeo(
        new THREE.ExtrudeGeometry(capShape, {
          depth: capDepth,
          bevelEnabled: true,
          bevelThickness: capBevel,
          bevelSize: capBevel,
          bevelSegments: 7
        })
      );
      capMesh = new THREE.Mesh(capGeo, material);
      capMesh.position.z = capBevel;
      capMesh.castShadow = true;
      capMesh.receiveShadow = true;
      capGroup.add(capMesh);

      iconZ = capDepth + capBevel * 2 + 0.0022;
    } else {
      const aoPlane = new THREE.Mesh(
        this._trackGeo(new THREE.PlaneGeometry(radius * 3.15, radius * 3.15)),
        this.materials.contactShadowCircle
      );
      aoPlane.position.z = 0.3158;
      btnGroup.add(aoPlane);

      const socketGeo = this._trackGeo(
        new THREE.CylinderGeometry(radius * 1.09, radius * 1.13, 0.036, 40)
      );
      socketGeo.rotateX(Math.PI / 2);
      const socket = new THREE.Mesh(socketGeo, this.materials.darkCavity);
      socket.position.z = 0.314;
      socket.receiveShadow = true;
      btnGroup.add(socket);

      const pts = [
        new THREE.Vector2(radius * 0.90, 0.0),
        new THREE.Vector2(radius * 1.00, 0.0),
        new THREE.Vector2(radius * 1.00, capHeight * 0.56),
        new THREE.Vector2(radius * 0.97, capHeight * 0.78),
        new THREE.Vector2(radius * 0.88, capHeight * 0.93),
        new THREE.Vector2(radius * 0.74, capHeight * 0.99),
        new THREE.Vector2(radius * 0.45, capHeight * 1.00),
        new THREE.Vector2(0.0, capHeight * 1.00)
      ];
      const capGeo = this._trackGeo(new THREE.LatheGeometry(pts, 44));
      capGeo.rotateX(Math.PI / 2);
      capMesh = new THREE.Mesh(capGeo, material);
      capMesh.castShadow = true;
      capMesh.receiveShadow = true;
      capGroup.add(capMesh);

      iconZ = capHeight + 0.0022;
    }

    let iconMat = null;
    let iconMesh = null;
    if (iconType) {
      iconMat = this._trackMat(
        new THREE.MeshStandardMaterial({
          map: this._createIconTexture(iconType),
          transparent: true,
          roughness: 0.38,
          metalness: 0.02,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2
        })
      );
      const iconGeo = this._trackGeo(new THREE.PlaneGeometry(iconSize, iconSize));
      iconMesh = new THREE.Mesh(iconGeo, iconMat);
      iconMesh.position.z = iconZ;
      capGroup.add(iconMesh);
    }

    capMesh.userData = { controlType: 'button', controlId: id };
    this.interactiveMeshes.push(capMesh);
    if (iconMesh) {
      iconMesh.userData = { controlType: 'button', controlId: id };
      this.interactiveMeshes.push(iconMesh);
    }

    const record = {
      id,
      group: btnGroup,
      capGroup,
      capMesh,
      iconMat,
      iconMesh,
      axis: 'z',
      restPos: restZ,
      travel,
      pressed: false,
      depress: 0,
      pulseTimer: 0
    };
    this.buttons.set(id, record);
    return record;
  }

  createPrimaryButtons() {
    const rowY = -0.64;

    this._createPhysicalButton({
      id: 'prev',
      x: -0.84,
      y: rowY,
      shape: 'pill',
      width: 0.72,
      height: 0.38,
      capHeight: 0.118,
      material: this.materials.btnIvory,
      iconType: 'prev',
      iconSize: 0.29,
      travel: 0.044
    });

    this._createPhysicalButton({
      id: 'playPause',
      x: 0.0,
      y: rowY,
      shape: 'circle',
      radius: 0.315,
      capHeight: 0.132,
      material: this.materials.btnPlayYellow,
      iconType: this.state.isPlaying ? 'pause' : 'play',
      iconSize: 0.34,
      travel: 0.052
    });

    this._createPhysicalButton({
      id: 'next',
      x: 0.84,
      y: rowY,
      shape: 'pill',
      width: 0.72,
      height: 0.38,
      capHeight: 0.118,
      material: this.materials.btnIvory,
      iconType: 'next',
      iconSize: 0.29,
      travel: 0.044
    });
  }

  createVolumeKnob() {
    const THREE = this.THREE;
    const knobRoot = new THREE.Group();
    knobRoot.name = 'VolumeKnob';
    knobRoot.position.set(0.84, -1.34, 0.315);
    this.consoleGroup.add(knobRoot);

    const outerR = 0.43;

    const aoPlane = new THREE.Mesh(
      this._trackGeo(new THREE.PlaneGeometry(outerR * 2.95, outerR * 2.95)),
      this.materials.contactShadowCircle
    );
    aoPlane.position.z = 0.001;
    knobRoot.add(aoPlane);

    const baseGeo = this._trackGeo(
      new THREE.CylinderGeometry(outerR * 0.99, outerR * 1.03, 0.18, 56)
    );
    baseGeo.rotateX(Math.PI / 2);
    const baseMesh = new THREE.Mesh(baseGeo, this.materials.knobBaseDark);
    baseMesh.position.z = 0.082;
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    knobRoot.add(baseMesh);

    const rotaryGroup = new THREE.Group();
    rotaryGroup.position.z = 0.15;
    knobRoot.add(rotaryGroup);

    const rimPts = [
      new THREE.Vector2(outerR * 0.82, 0.0),
      new THREE.Vector2(outerR * 0.985, 0.0),
      new THREE.Vector2(outerR * 0.985, 0.085),
      new THREE.Vector2(outerR * 0.955, 0.125),
      new THREE.Vector2(outerR * 0.89, 0.140),
      new THREE.Vector2(outerR * 0.835, 0.125),
      new THREE.Vector2(outerR * 0.82, 0.095)
    ];
    const rimGeo = this._trackGeo(new THREE.LatheGeometry(rimPts, 60));
    rimGeo.rotateX(Math.PI / 2);
    const rimMesh = new THREE.Mesh(rimGeo, this.materials.knobMetalRim);
    rimMesh.castShadow = true;
    rimMesh.receiveShadow = true;
    rotaryGroup.add(rimMesh);

    const chamferGeo = this._trackGeo(new THREE.TorusGeometry(outerR * 0.915, 0.012, 14, 56));
    const chamferMesh = new THREE.Mesh(chamferGeo, this.materials.polishedMetal);
    chamferMesh.position.z = 0.132;
    rotaryGroup.add(chamferMesh);

    const sepGeo = this._trackGeo(
      new THREE.CylinderGeometry(outerR * 0.84, outerR * 0.84, 0.055, 52)
    );
    sepGeo.rotateX(Math.PI / 2);
    const sepMesh = new THREE.Mesh(sepGeo, this.materials.darkCavity);
    sepMesh.position.z = 0.095;
    rotaryGroup.add(sepMesh);

    const faceR = outerR * 0.77;
    const domeH = 0.032;
    const radialSegs = 52;
    const ringSegs = 10;
    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];

    positions.push(0, 0, domeH);
    normals.push(0, 0, 1);
    uvs.push(0.5, 0.5);

    for (let ri = 1; ri <= ringSegs; ri++) {
      const rn = ri / ringSegs;
      const r = rn * faceR;
      const z = domeH * (1 - rn * rn);
      const slope = (2 * domeH * rn) / faceR;
      const invN = 1 / Math.hypot(slope, 1);
      const nz = invN;
      const nr = slope * invN;

      for (let si = 0; si < radialSegs; si++) {
        const a = (si / radialSegs) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const px = ca * r;
        const py = sa * r;
        positions.push(px, py, z);
        normals.push(ca * nr, sa * nr, nz);
        uvs.push(0.5 + px / (2 * faceR), 0.5 + py / (2 * faceR));
      }
    }

    for (let si = 0; si < radialSegs; si++) {
      const next = (si + 1) % radialSegs;
      indices.push(0, 1 + si, 1 + next);
    }

    for (let ri = 1; ri < ringSegs; ri++) {
      const ringStart = 1 + (ri - 1) * radialSegs;
      const nextRingStart = 1 + ri * radialSegs;
      for (let si = 0; si < radialSegs; si++) {
        const next = (si + 1) % radialSegs;
        const a = ringStart + si;
        const b = ringStart + next;
        const c = nextRingStart + si;
        const d = nextRingStart + next;
        indices.push(a, c, d, a, d, b);
      }
    }

    const domeGeo = this._trackGeo(new THREE.BufferGeometry());
    domeGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    domeGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    domeGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    domeGeo.setIndex(indices);

    const faceWallGeo = this._trackGeo(
      new THREE.CylinderGeometry(faceR, faceR * 0.99, 0.036, 52)
    );
    faceWallGeo.rotateX(Math.PI / 2);
    const faceWall = new THREE.Mesh(faceWallGeo, this.materials.btnKnobYellow);
    faceWall.position.z = 0.114;
    rotaryGroup.add(faceWall);

    const domeMesh = new THREE.Mesh(domeGeo, this.materials.knobTopYellow);
    domeMesh.position.z = 0.130;
    domeMesh.castShadow = true;
    domeMesh.receiveShadow = true;
    rotaryGroup.add(domeMesh);

    const pipGeo = this._trackGeo(new THREE.CylinderGeometry(0.017, 0.017, 0.014, 16));
    pipGeo.rotateX(Math.PI / 2);
    const pipMesh = new THREE.Mesh(pipGeo, this.materials.darkCavity);
    pipMesh.position.set(0, outerR * 0.915, 0.136);
    rotaryGroup.add(pipMesh);

    [baseMesh, rimMesh, domeMesh, faceWall].forEach((m) => {
      m.userData = { controlType: 'volumeKnob', controlId: 'volume' };
      this.interactiveMeshes.push(m);
    });

    this.volumeKnob = {
      root: knobRoot,
      rotaryGroup,
      minAngle: 2.356,
      maxAngle: -2.356,
      currentAngle: 0,
      targetAngle: 0
    };
  }

  /**
   * Metallic left-side rotary encoder (`scrollDial`), operating strictly as an
   * unbounded camera-independent list scroller around its local X axis.
   */
  createScrollDial() {
    const THREE = this.THREE;
    const dialRoot = new THREE.Group();
    dialRoot.name = 'SideScrollDial';
    dialRoot.position.set(-1.545, -0.32, -0.02);
    this.consoleGroup.add(dialRoot);

    const mountGeo = this._trackGeo(new THREE.CylinderGeometry(0.215, 0.225, 0.06, 32));
    mountGeo.rotateZ(Math.PI / 2);
    const mountMesh = new THREE.Mesh(mountGeo, this.materials.darkCavity);
    mountMesh.position.x = -0.01;
    dialRoot.add(mountMesh);

    const wheelGroup = new THREE.Group();
    wheelGroup.position.x = -0.105;
    dialRoot.add(wheelGroup);

    const wheelR = 0.178;
    const wheelW = 0.175;

    const drumGeo = this._trackGeo(new THREE.CylinderGeometry(wheelR * 0.96, wheelR * 0.96, wheelW, 40));
    drumGeo.rotateZ(Math.PI / 2);
    const drumMesh = new THREE.Mesh(drumGeo, this.materials.brushedSilverDark);
    drumMesh.castShadow = true;
    drumMesh.receiveShadow = true;
    wheelGroup.add(drumMesh);

    const ridgeCount = 32;
    const ridgeGeo = this._trackGeo(new THREE.BoxGeometry(wheelW * 0.84, 0.014, 0.016));
    if (typeof THREE.InstancedMesh === 'function' && typeof THREE.Object3D === 'function') {
      const ridgesMesh = new THREE.InstancedMesh(ridgeGeo, this.materials.polishedMetal, ridgeCount);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < ridgeCount; i++) {
        const a = (i / ridgeCount) * Math.PI * 2;
        dummy.position.set(0, Math.cos(a) * wheelR * 0.985, Math.sin(a) * wheelR * 0.985);
        dummy.rotation.set(-a, 0, 0);
        dummy.updateMatrix();
        ridgesMesh.setMatrixAt(i, dummy.matrix);
      }
      ridgesMesh.instanceMatrix.needsUpdate = true;
      wheelGroup.add(ridgesMesh);
    } else {
      for (let i = 0; i < ridgeCount; i++) {
        const a = (i / ridgeCount) * Math.PI * 2;
        const ridge = new THREE.Mesh(ridgeGeo, this.materials.polishedMetal);
        ridge.position.set(0, Math.cos(a) * wheelR * 0.985, Math.sin(a) * wheelR * 0.985);
        ridge.rotation.x = -a;
        wheelGroup.add(ridge);
      }
    }

    const flangeGeo = this._trackGeo(new THREE.CylinderGeometry(wheelR * 0.99, wheelR * 0.99, 0.018, 36));
    flangeGeo.rotateZ(Math.PI / 2);
    const innerFlange = new THREE.Mesh(flangeGeo, this.materials.brushedSilver);
    innerFlange.position.x = wheelW * 0.45;
    const outerFlange = new THREE.Mesh(flangeGeo, this.materials.brushedSilver);
    outerFlange.position.x = -wheelW * 0.45;
    wheelGroup.add(innerFlange, outerFlange);

    const capGeo = this._trackGeo(new THREE.CylinderGeometry(wheelR * 0.82, wheelR * 0.96, 0.026, 36));
    capGeo.rotateZ(Math.PI / 2);
    const capMesh = new THREE.Mesh(capGeo, this.materials.brushedSilver);
    capMesh.position.x = -wheelW * 0.54;
    capMesh.castShadow = true;
    wheelGroup.add(capMesh);

    const notchGeo = this._trackGeo(new THREE.BoxGeometry(0.01, 0.052, 0.014));
    const notchMesh = new THREE.Mesh(notchGeo, this.materials.darkCavity);
    notchMesh.position.set(-wheelW * 0.60, wheelR * 0.48, 0);
    wheelGroup.add(notchMesh);

    const hitGeo = this._trackGeo(new THREE.CylinderGeometry(wheelR * 1.32, wheelR * 1.32, wheelW * 1.45, 20));
    hitGeo.rotateZ(Math.PI / 2);
    const hitMat = this._trackMat(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    wheelGroup.add(hitMesh);

    [drumMesh, capMesh, outerFlange, hitMesh].forEach((m) => {
      m.userData = { controlType: 'scrollDial', controlId: 'scrollDial' };
      this.interactiveMeshes.push(m);
    });

    this.scrollDial = {
      root: dialRoot,
      wheelGroup,
      hitMesh,
      currentAngle: 0,
      targetAngle: 0
    };
  }

  createSecondaryControls() {
    const THREE = this.THREE;
    const grooveShape = createRoundedRectShape(THREE, 1.44, 0.032, 0.016);
    const grooveGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(grooveShape, {
        depth: 0.008,
        bevelEnabled: false,
        curveSegments: 10
      })
    );
    const grooveShadow = new THREE.Mesh(grooveGeo, this.materials.charcoalSide);
    grooveShadow.position.set(-0.46, -1.03, 0.310);
    this.consoleGroup.add(grooveShadow);

    const grooveHighlight = new THREE.Mesh(
      this._trackGeo(new THREE.BoxGeometry(1.40, 0.008, 0.004)),
      this.materials.porcelain
    );
    grooveHighlight.position.set(-0.46, -1.049, 0.316);
    this.consoleGroup.add(grooveHighlight);

    const rowY = -1.36;

    this._createPhysicalButton({
      id: 'shuffle',
      x: -0.98,
      y: rowY,
      shape: 'circle',
      radius: 0.215,
      capHeight: 0.112,
      material: this.materials.btnBlue,
      iconType: this.state.shuffle ? 'shuffleActive' : 'shuffle',
      iconSize: 0.255,
      travel: 0.044
    });

    const repIcon =
      this.state.repeat === 'one'
        ? 'repeatOne'
        : this.state.repeat === 'all'
          ? 'repeatAll'
          : 'repeatOff';
    this._createPhysicalButton({
      id: 'repeat',
      x: -0.46,
      y: rowY,
      shape: 'circle',
      radius: 0.215,
      capHeight: 0.112,
      material: this.materials.btnRepeatYellow,
      iconType: repIcon,
      iconSize: 0.255,
      travel: 0.044
    });

    this._createPhysicalButton({
      id: 'queue',
      x: 0.06,
      y: rowY,
      shape: 'circle',
      radius: 0.215,
      capHeight: 0.112,
      material: this.materials.btnRedOrange,
      iconType: this.state.queueOpen ? 'queueActive' : 'queue',
      iconSize: 0.255,
      travel: 0.044
    });
  }

  createSideDetails() {
    const THREE = this.THREE;
    const sideGroup = new THREE.Group();
    sideGroup.name = 'SideDetails';
    this.consoleGroup.add(sideGroup);

    const ventGeo = this._trackGeo(new THREE.BoxGeometry(0.036, 0.028, 0.18));
    if (typeof THREE.InstancedMesh === 'function' && typeof THREE.Object3D === 'function') {
      const ventsMesh = new THREE.InstancedMesh(ventGeo, this.materials.darkCavity, 9);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < 9; i++) {
        dummy.position.set(-1.542, 0.94 - i * 0.092, -0.02);
        dummy.rotation.set(0.24, 0, 0);
        dummy.updateMatrix();
        ventsMesh.setMatrixAt(i, dummy.matrix);
      }
      ventsMesh.instanceMatrix.needsUpdate = true;
      sideGroup.add(ventsMesh);
    } else {
      for (let i = 0; i < 9; i++) {
        const vent = new THREE.Mesh(ventGeo, this.materials.darkCavity);
        vent.position.set(-1.542, 0.94 - i * 0.092, -0.02);
        vent.rotation.x = 0.24;
        sideGroup.add(vent);
      }
    }

    // Top orange side button (Mute / Unmute)
    const switchGroup = new THREE.Group();
    switchGroup.position.set(-1.548, 1.44, -0.02);
    sideGroup.add(switchGroup);

    const switchBezelShape = createRoundedRectShape(THREE, 0.11, 0.34, 0.055, 0, 0, 16);
    const switchBezelGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(switchBezelShape, {
        depth: 0.024,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 3
      })
    );
    switchBezelGeo.rotateY(-Math.PI / 2);
    const switchBezel = new THREE.Mesh(switchBezelGeo, this.materials.rearTrimSlate);
    switchGroup.add(switchBezel);

    const switchSlot = new THREE.Mesh(
      this._trackGeo(new THREE.BoxGeometry(0.035, 0.22, 0.046)),
      this.materials.darkCavity
    );
    switchSlot.position.x = -0.016;
    switchGroup.add(switchSlot);

    const switchNubGroup = new THREE.Group();
    switchNubGroup.position.set(-0.024, 0.045, 0);
    switchGroup.add(switchNubGroup);

    const switchNubGeo = this._trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.09, 16));
    const switchNub = new THREE.Mesh(switchNubGeo, this.materials.sideSwitchRed);
    switchNub.castShadow = true;
    switchNub.userData = { controlType: 'button', controlId: 'sideTop' };
    switchNubGroup.add(switchNub);
    this.interactiveMeshes.push(switchNub);
    if (this.materials.hitProxy) {
      const sideTopHit = new THREE.Mesh(
        this._trackGeo(new THREE.BoxGeometry(0.18, 0.36, 0.24)),
        this.materials.hitProxy
      );
      sideTopHit.userData = { controlType: 'button', controlId: 'sideTop' };
      switchGroup.add(sideTopHit);
      this.interactiveMeshes.push(sideTopHit);
    }
    this.buttons.set('sideTop', {
      id: 'sideTop',
      group: switchGroup,
      capGroup: switchNubGroup,
      capMesh: switchNub,
      axis: 'x',
      restPos: -0.024,
      travel: -0.02,
      pressed: false,
      depress: 0,
      pulseTimer: 0
    });

    // Upper pink pill button (Playlists)
    const sidePillGroup = new THREE.Group();
    sidePillGroup.position.set(-1.546, -0.92, -0.02);
    sideGroup.add(sidePillGroup);

    const pillCapGroup = new THREE.Group();
    pillCapGroup.position.x = -0.016;
    sidePillGroup.add(pillCapGroup);

    const sidePillShape = createRoundedRectShape(THREE, 0.072, 0.36, 0.036, 0, 0, 18);
    const sidePillGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(sidePillShape, {
        depth: 0.032,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.012,
        bevelSegments: 4
      })
    );
    sidePillGeo.rotateY(-Math.PI / 2);
    const sidePillMesh = new THREE.Mesh(sidePillGeo, this.materials.sideMagentaPill);
    sidePillMesh.castShadow = true;
    sidePillMesh.userData = { controlType: 'button', controlId: 'sidePill' };
    pillCapGroup.add(sidePillMesh);
    this.interactiveMeshes.push(sidePillMesh);
    if (this.materials.hitProxy) {
      const sidePillHit = new THREE.Mesh(
        this._trackGeo(new THREE.BoxGeometry(0.18, 0.50, 0.24)),
        this.materials.hitProxy
      );
      sidePillHit.userData = { controlType: 'button', controlId: 'sidePill' };
      sidePillGroup.add(sidePillHit);
      this.interactiveMeshes.push(sidePillHit);
    }
    this.buttons.set('sidePill', {
      id: 'sidePill',
      group: sidePillGroup,
      capGroup: pillCapGroup,
      capMesh: sidePillMesh,
      axis: 'x',
      restPos: -0.016,
      travel: -0.022,
      pressed: false,
      depress: 0,
      pulseTimer: 0
    });

    // Bottom pink dot button (Artists)
    const sideDotGroup = new THREE.Group();
    sideDotGroup.position.set(-1.546, -1.32, -0.02);
    sideGroup.add(sideDotGroup);

    const dotCapGroup = new THREE.Group();
    dotCapGroup.position.x = -0.024;
    sideDotGroup.add(dotCapGroup);

    const sideDotGeo = this._trackGeo(new THREE.CylinderGeometry(0.056, 0.062, 0.056, 24));
    sideDotGeo.rotateZ(Math.PI / 2);
    const sideDotMesh = new THREE.Mesh(sideDotGeo, this.materials.sideMagentaDot);
    sideDotMesh.castShadow = true;
    sideDotMesh.userData = { controlType: 'button', controlId: 'sideDot' };
    dotCapGroup.add(sideDotMesh);
    this.interactiveMeshes.push(sideDotMesh);
    if (this.materials.hitProxy) {
      const sideDotHit = new THREE.Mesh(
        this._trackGeo(new THREE.BoxGeometry(0.18, 0.28, 0.24)),
        this.materials.hitProxy
      );
      sideDotHit.userData = { controlType: 'button', controlId: 'sideDot' };
      sideDotGroup.add(sideDotHit);
      this.interactiveMeshes.push(sideDotHit);
    }
    this.buttons.set('sideDot', {
      id: 'sideDot',
      group: sideDotGroup,
      capGroup: dotCapGroup,
      capMesh: sideDotMesh,
      axis: 'x',
      restPos: -0.024,
      travel: -0.022,
      pressed: false,
      depress: 0,
      pulseTimer: 0
    });

    const topTabGroup = new THREE.Group();
    topTabGroup.position.set(-0.08, 1.98, -0.02);
    sideGroup.add(topTabGroup);

    const tabW = 0.84;
    const tabH = 0.56;
    const tabShape = createRoundedRectShape(THREE, tabW, tabH, 0.24, 0, tabH * 0.42, 24);
    const holePath = new THREE.Path();
    holePath.absarc(0, 0.34, 0.072, 0, Math.PI * 2, true);
    tabShape.holes.push(holePath);

    const topTabGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(tabShape, {
        depth: 0.14,
        bevelEnabled: true,
        bevelThickness: 0.028,
        bevelSize: 0.028,
        bevelSegments: 5
      })
    );
    topTabGeo.translate(0, 0, -0.07);
    const topTabMesh = new THREE.Mesh(topTabGeo, this.materials.tabYellow);
    topTabMesh.castShadow = true;
    topTabMesh.receiveShadow = true;
    topTabGroup.add(topTabMesh);

    const lanyardGroup = new THREE.Group();
    lanyardGroup.position.set(0.76, 2.02, -0.02);
    sideGroup.add(lanyardGroup);

    const loopCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-0.11, 0.02, 0),
        new THREE.Vector3(-0.01, 0.23, 0),
        new THREE.Vector3(0.01, 0.23, 0),
        new THREE.Vector3(0.11, 0.02, 0),
        new THREE.Vector3(0.06, -0.02, 0),
        new THREE.Vector3(-0.06, -0.02, 0)
      ],
      true,
      'catmullrom',
      0.25
    );
    const loopGeo = this._trackGeo(new THREE.TubeGeometry(loopCurve, 44, 0.022, 12, true));
    const loopMesh = new THREE.Mesh(loopGeo, this.materials.polishedMetal);
    loopMesh.castShadow = true;
    lanyardGroup.add(loopMesh);

    const collarGeo = this._trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.125, 16));
    collarGeo.rotateZ(Math.PI / 2);
    const collarMesh = new THREE.Mesh(collarGeo, this.materials.lanyardRed);
    collarMesh.position.y = 0.005;
    collarMesh.castShadow = true;
    lanyardGroup.add(collarMesh);

    const rightTabGroup = new THREE.Group();
    rightTabGroup.position.set(1.52, 0.96, -0.02);
    sideGroup.add(rightTabGroup);

    const rightTabShape = createRoundedRectShape(THREE, 0.26, 0.92, 0.065, 0.09, 0, 18);
    const rightTabGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(rightTabShape, {
        depth: 0.145,
        bevelEnabled: true,
        bevelThickness: 0.022,
        bevelSize: 0.022,
        bevelSegments: 4
      })
    );
    rightTabGeo.translate(0, 0, -0.0725);
    const rightTabMesh = new THREE.Mesh(rightTabGeo, this.materials.tabBlue);
    rightTabMesh.castShadow = true;
    rightTabMesh.receiveShadow = true;
    rightTabGroup.add(rightTabMesh);

    const notchTabMesh = new THREE.Mesh(
      this._trackGeo(new THREE.BoxGeometry(0.05, 0.24, 0.02)),
      this.materials.darkCavity
    );
    notchTabMesh.position.set(0.06, 0.18, 0.088);
    rightTabGroup.add(notchTabMesh);

    const jackGroup = new THREE.Group();
    jackGroup.position.set(0.86, -2.01, -0.03);
    sideGroup.add(jackGroup);

    const jackRing = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(0.074, 0.074, 0.016, 24)),
      this.materials.brushedSilver
    );
    jackRing.position.y = 0.004;
    const jackHole = new THREE.Mesh(
      this._trackGeo(new THREE.CylinderGeometry(0.048, 0.048, 0.022, 20)),
      this.materials.darkCavity
    );
    jackHole.position.y = 0.006;
    jackGroup.add(jackRing, jackHole);
  }

  createCable() {
    const THREE = this.THREE;
    const cableGroup = new THREE.Group();
    cableGroup.name = 'ChargingSocket';
    cableGroup.position.set(0.0, -2.01, -0.03);
    this.consoleGroup.add(cableGroup);

    const bezelShape = createRoundedRectShape(THREE, 0.30, 0.145, 0.0725, 0, 0, 24);
    const bezelGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(bezelShape, {
        depth: 0.016,
        bevelEnabled: false
      })
    );
    bezelGeo.rotateX(Math.PI / 2);
    const bezel = new THREE.Mesh(bezelGeo, this.materials.brushedSilver);
    bezel.position.y = 0.008;
    cableGroup.add(bezel);

    const portRingShape = createRoundedRectShape(THREE, 0.26, 0.106, 0.053, 0, 0, 24);
    const portRingGeo = this._trackGeo(
      new THREE.ExtrudeGeometry(portRingShape, {
        depth: 0.02,
        bevelEnabled: false
      })
    );
    portRingGeo.rotateX(Math.PI / 2);
    const portRing = new THREE.Mesh(portRingGeo, this.materials.darkCavity);
    portRing.position.y = 0.01;
    cableGroup.add(portRing);

    const tongueGeo = this._trackGeo(new THREE.BoxGeometry(0.145, 0.014, 0.022));
    const tongue = new THREE.Mesh(tongueGeo, this.materials.darkAnodized);
    tongue.position.y = -0.002;
    cableGroup.add(tongue);
  }

  _syncVisualControls(immediate = false) {
    const playBtn = this.buttons.get('playPause');
    if (playBtn?.iconMat) {
      const nextIcon = this.state.isPlaying ? 'pause' : 'play';
      const tex = this._createIconTexture(nextIcon);
      if (playBtn.iconMat.map !== tex) {
        playBtn.iconMat.map = tex;
        playBtn.iconMat.needsUpdate = true;
      }
    }

    const shufBtn = this.buttons.get('shuffle');
    if (shufBtn?.iconMat) {
      const tex = this._createIconTexture(this.state.shuffle ? 'shuffleActive' : 'shuffle');
      if (shufBtn.iconMat.map !== tex) {
        shufBtn.iconMat.map = tex;
        shufBtn.iconMat.needsUpdate = true;
      }
    }

    const repBtn = this.buttons.get('repeat');
    if (repBtn?.iconMat) {
      const repKey =
        this.state.repeat === 'one'
          ? 'repeatOne'
          : this.state.repeat === 'all'
            ? 'repeatAll'
            : 'repeatOff';
      const tex = this._createIconTexture(repKey);
      if (repBtn.iconMat.map !== tex) {
        repBtn.iconMat.map = tex;
        repBtn.iconMat.needsUpdate = true;
      }
    }

    const queueBtn = this.buttons.get('queue');
    if (queueBtn?.iconMat) {
      const tex = this._createIconTexture(this.state.queueOpen ? 'queueActive' : 'queue');
      if (queueBtn.iconMat.map !== tex) {
        queueBtn.iconMat.map = tex;
        queueBtn.iconMat.needsUpdate = true;
      }
    }

    if (this.volumeKnob && this.activeInteraction?.type !== 'volumeKnob') {
      const targetAngle = lerp(
        this.volumeKnob.minAngle,
        this.volumeKnob.maxAngle,
        clamp(this.state.volume, 0, 1)
      );
      this.volumeKnob.targetAngle = targetAngle;
      if (immediate) {
        this.volumeKnob.currentAngle = targetAngle;
        this.volumeKnob.rotaryGroup.rotation.z = targetAngle;
      }
    }

    // Never sync scrollDial from progress (it is strictly a scroll encoder).
    if (!this.state.isSeeking && this.activeInteraction?.type !== 'progress') {
      this._updateProgressBarVisuals(this.state.progress, immediate);
    }
  }

  _updateCameraPosition() {
    if (!this.camera || !this.cameraTarget) return;
    const { theta, phi, radius } = this.camCurrent;
    const sinPhi = Math.sin(phi);
    this.camera.position.set(
      this.cameraTarget.x + radius * sinPhi * Math.sin(theta),
      this.cameraTarget.y + radius * Math.cos(phi),
      this.cameraTarget.z + radius * sinPhi * Math.cos(theta)
    );
    this.camera.lookAt(this.cameraTarget);
  }

  setupZoom() {
    const dom = this.renderer?.domElement;
    if (!dom?.addEventListener) return;
    this._onWheelBound = (e) => {
      if (this._disposed) return;
      e.preventDefault?.();
      const delta = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0055;
      this._hasCustomZoom = true;
      this.camTarget.radius = clamp(
        this.camTarget.radius + delta,
        this.camLimits.minRadius,
        this.camLimits.maxRadius
      );
      if (this.state.reducedMotion) {
        this.camCurrent.radius = this.camTarget.radius;
      }
      this._needsRender = true;
    };
    dom.addEventListener('wheel', this._onWheelBound, { passive: false });
  }

  setupInteraction() {
    const dom = this.renderer?.domElement;
    const hasWin = typeof window !== 'undefined';

    this._onPointerDownBound = (e) => this._handlePointerDown(e);
    this._onPointerMoveBound = (e) => this._handlePointerMove(e);
    this._onPointerUpBound = (e) => this._handlePointerUp(e, false);
    this._onPointerCancelBound = (e) => this._handlePointerUp(e, true);
    this._onDblClickBound = (e) => {
      if (this._disposed) return;
      const hit = this._raycastControls(e.clientX, e.clientY);
      if (!hit) this.resetCamera();
    };

    dom?.addEventListener?.('pointerdown', this._onPointerDownBound);
    dom?.addEventListener?.('dblclick', this._onDblClickBound);
    if (hasWin) {
      window.addEventListener?.('pointermove', this._onPointerMoveBound);
      window.addEventListener?.('pointerup', this._onPointerUpBound);
      window.addEventListener?.('pointercancel', this._onPointerCancelBound);
    }
  }

  _bindEnvironmentListeners() {
    const hasWin = typeof window !== 'undefined';
    const hasDoc = typeof document !== 'undefined';

    if (hasWin) {
      window.addEventListener?.('resize', this._onResizeBound);
    }
    if (hasDoc) {
      document.addEventListener?.('visibilitychange', this._boundVisibility);
    }
    if (this.motionMql) {
      if (typeof this.motionMql.addEventListener === 'function') {
        this.motionMql.addEventListener('change', this._boundMotionChange);
      } else if (typeof this.motionMql.addListener === 'function') {
        this.motionMql.addListener(this._boundMotionChange);
      }
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }
  }

  _markDeviceInteraction() {
    if (this.container?.dataset) {
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.container.dataset.suppressOutsideCloseUntil = String(nowMs + 300);
    }
  }

  _releasePointer(pointerId) {
    const dom = this.renderer?.domElement;
    if (!dom || pointerId === undefined || pointerId === null) return;
    try {
      if (typeof dom.hasPointerCapture === 'function') {
        if (dom.hasPointerCapture(pointerId)) {
          dom.releasePointerCapture(pointerId);
        }
      } else {
        dom.releasePointerCapture?.(pointerId);
      }
    } catch {}
  }

  _setPointerNDC(clientX, clientY) {
    const dom = this.renderer?.domElement;
    if (!dom?.getBoundingClientRect) return;
    const rect = dom.getBoundingClientRect();
    const w = rect.width || 1;
    const h = rect.height || 1;
    this.pointerNDC.x = ((clientX - rect.left) / w) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / h) * 2 + 1;
  }

  _raycastControls(clientX, clientY) {
    this._setPointerNDC(clientX, clientY);
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObjects(this.interactiveMeshes, false);
    return hits.length > 0 ? hits[0] : null;
  }

  _computeProgressFromPointer(clientX, clientY) {
    if (!this.progressBar) return this.state.progress;
    this._setPointerNDC(clientX, clientY);
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const pb = this.progressBar;
    const worldMat = pb.group.matrixWorld;
    this._scratchNormal.set(0, 0, 1).transformDirection(worldMat).normalize();
    this._scratchPoint.set(0, 0, 0.34).applyMatrix4(worldMat);
    this._scratchPlane.setFromNormalAndCoplanarPoint(this._scratchNormal, this._scratchPoint);

    if (!this.raycaster.ray.intersectPlane(this._scratchPlane, this._scratchHit)) {
      return pb.displayedProgress;
    }
    pb.group.worldToLocal(this._scratchHit);
    return clamp((this._scratchHit.x - pb.trackLeft) / pb.trackLen, 0, 1);
  }

  _initScrollDialTracking(hit, clientX, clientY) {
    const dial = this.scrollDial;
    if (!dial) return null;

    dial.root.updateMatrixWorld?.(true);
    dial.wheelGroup.updateMatrixWorld?.(true);

    const centerW = dial.wheelGroup.getWorldPosition(this._scratchDialCenter.set(0, 0, 0)).clone();
    const axisW = this._scratchDialAxis.set(1, 0, 0).transformDirection(dial.wheelGroup.matrixWorld).normalize().clone();

    let prevLocalAngle = dial.targetAngle;
    let refPointW = centerW.clone().add(new this.THREE.Vector3(0, 0, 0.18));
    if (hit?.point) {
      refPointW = hit.point.clone();
      this._scratchHit.copy(hit.point);
      dial.root.worldToLocal?.(this._scratchHit);
      prevLocalAngle = Math.atan2(this._scratchHit.z, this._scratchHit.y);
    }

    const radialW0 = this._scratchDialRef.copy(refPointW).sub(centerW);
    const axisProj = radialW0.dot(axisW);
    radialW0.addScaledVector(axisW, -axisProj);
    if (radialW0.lengthSq() < 1e-6) {
      radialW0.set(0, 0, 1);
    } else {
      radialW0.normalize();
    }

    return {
      centerW,
      axisW,
      radialW0: radialW0.clone(),
      refPointW,
      prevLocalAngle,
      lastX: clientX,
      lastY: clientY,
      scrollAcc: 0
    };
  }

  _computeScrollDialDelta(act, clientX, clientY) {
    const dial = this.scrollDial;
    if (!dial || !act.dialState) return 0;
    const ds = act.dialState;

    const dx = clientX - ds.lastX;
    const dy = clientY - ds.lastY;
    ds.lastX = clientX;
    ds.lastY = clientY;

    this._setPointerNDC(clientX, clientY);
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const rayDir = this.raycaster.ray.direction;
    const alignment = rayDir ? Math.abs(rayDir.dot(ds.axisW)) : 0;

    // Regime A: Side / oblique viewing angle -> intersect pointer ray with dial's world YZ plane
    if (alignment > 0.25 && dial.root.worldToLocal) {
      this._scratchPlane.setFromNormalAndCoplanarPoint(ds.axisW, ds.centerW);
      if (this.raycaster.ray.intersectPlane(this._scratchPlane, this._scratchHit)) {
        dial.root.worldToLocal(this._scratchHit);
        const nextAngle = Math.atan2(this._scratchHit.z, this._scratchHit.y);
        const deltaAngle = wrapPi(nextAngle - ds.prevLocalAngle);
        ds.prevLocalAngle = nextAngle;
        return deltaAngle;
      }
    }

    // Regime B: Edge-on view -> project world clockwise tangent (axisW x radialW0) into 2D screen space
    this._scratchTangentW.crossVectors(ds.axisW, ds.radialW0);
    if (this._scratchTangentW.lengthSq() < 1e-6) {
      this._scratchTangentW.set(0, 1, 0);
    } else {
      this._scratchTangentW.normalize();
    }

    const dom = this.renderer?.domElement;
    const rect = dom?.getBoundingClientRect?.() || { width: 800, height: 600 };
    const w = Math.max(1, rect.width || 800);
    const h = Math.max(1, rect.height || 600);

    this._scratchProjA.copy(ds.refPointW).project(this.camera);
    this._scratchProjB.copy(ds.refPointW).addScaledVector(this._scratchTangentW, 0.05).project(this.camera);

    let sx = ((this._scratchProjB.x - this._scratchProjA.x) * 0.5) * w;
    let sy = (-(this._scratchProjB.y - this._scratchProjA.y) * 0.5) * h;
    const sLen = Math.hypot(sx, sy);
    if (sLen > 1e-5) {
      sx /= sLen;
      sy /= sLen;
    } else {
      sx = 0;
      sy = 1;
    }

    const signedScreenPx = dx * sx + dy * sy;
    return signedScreenPx * RADIANS_PER_PX;
  }

  _handlePointerDown(e) {
    if (this._disposed) return;
    if (e.pointerType === 'mouse' && e.button !== undefined && e.button !== 0) return;

    this._lastPointerType = e.pointerType || (this.isMobile ? 'touch' : 'mouse');
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Multi-touch pinch zoom cancels any active button, seek, or scroll gesture cleanly
    if (this.activePointers.size === 2) {
      if (this.activeInteraction) {
        if (this.activeInteraction.type === 'button') {
          const btn = this.buttons.get(this.activeInteraction.controlId);
          if (btn) btn.pressed = false;
        } else if (this.activeInteraction.type === 'progress') {
          this._updateProgressBarVisuals(this.state.progress, false);
          this.callbacks.onSeekCancel();
        }
        this._releasePointer(this.activeInteraction.pointerId);
      }
      const pts = Array.from(this.activePointers.values());
      this.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      this.pinchStartRadius = this.camTarget.radius;
      this.activeInteraction = { type: 'pinch' };
      this.container.classList?.add('is-dragging');
      return;
    }

    if (this.activePointers.size > 2) return;

    const dom = this.renderer?.domElement;
    const hit = this._raycastControls(e.clientX, e.clientY);

    if (hit?.object?.userData?.controlType) {
      const { controlType, controlId } = hit.object.userData;
      this._markDeviceInteraction();
      dom?.setPointerCapture?.(e.pointerId);

      if (controlType === 'button') {
        const btn = this.buttons.get(controlId);
        if (btn) btn.pressed = true;
        this.activeInteraction = {
          type: 'button',
          pointerId: e.pointerId,
          controlId,
          startX: e.clientX,
          startY: e.clientY,
          cancelled: false
        };
        return;
      }

      if (controlType === 'volumeKnob') {
        this.activeInteraction = {
          type: 'volumeKnob',
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          dragVolume: this.state.volume,
          hasMoved: false
        };
        this.container.classList?.add('is-dragging');
        return;
      }

      if (controlType === 'scrollDial') {
        this.camVelocity.theta = 0;
        this.camVelocity.phi = 0;
        this.activeInteraction = {
          type: 'scrollDial',
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          hasMoved: false,
          dialState: this._initScrollDialTracking(hit, e.clientX, e.clientY)
        };
        this.container.classList?.add('is-dragging');
        return;
      }

      if (controlType === 'progress') {
        const nextP = this._computeProgressFromPointer(e.clientX, e.clientY);
        this._updateProgressBarVisuals(nextP);
        this.activeInteraction = {
          type: 'progress',
          pointerId: e.pointerId,
          previewProgress: nextP,
          hasMoved: true
        };
        this.container.classList?.add('is-dragging');
        if (this.state.duration > 0) {
          this.callbacks.onSeekPreview(nextP * this.state.duration);
        }
        return;
      }
    }

    this._setPointerNDC(e.clientX, e.clientY);
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    if (this._consoleBounds && this.raycaster.ray.intersectsBox(this._consoleBounds)) {
      this._markDeviceInteraction();
    }

    this.camVelocity.theta = 0;
    this.camVelocity.phi = 0;
    this.activeInteraction = {
      type: 'orbit',
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY
    };
    this.container.classList?.add('is-dragging');
  }

  _handlePointerMove(e) {
    if (this._disposed) return;

    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (!this.activeInteraction) {
      if (e.pointerType === 'mouse' && this.container.classList) {
        const hit = this._raycastControls(e.clientX, e.clientY);
        this.container.classList.remove('is-hover-control', 'is-hover-rotary', 'is-hover-progress');
        const t = hit?.object?.userData?.controlType;
        if (t === 'button') this.container.classList.add('is-hover-control');
        else if (t === 'volumeKnob' || t === 'scrollDial') this.container.classList.add('is-hover-rotary');
        else if (t === 'progress') this.container.classList.add('is-hover-progress');
      }
      return;
    }

    const act = this.activeInteraction;
    this._needsRender = true;

    if (act.type === 'pinch' && this.activePointers.size >= 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (this.pinchStartDist > 8 && dist > 1) {
        const scale = this.pinchStartDist / dist;
        this._hasCustomZoom = true;
        this.camTarget.radius = clamp(
          this.pinchStartRadius * scale,
          this.camLimits.minRadius,
          this.camLimits.maxRadius
        );
        if (this.state.reducedMotion) {
          this.camCurrent.radius = this.camTarget.radius;
        }
      }
      return;
    }

    if (act.pointerId !== e.pointerId) return;

    if (act.type === 'orbit') {
      const dx = e.clientX - act.lastX;
      const dy = e.clientY - act.lastY;
      act.lastX = e.clientX;
      act.lastY = e.clientY;

      const { w, h } = this._getViewportSize();
      const aspect = w / Math.max(1, h);
      const isTouch = e.pointerType === 'touch' || this.isMobile;
      const portraitBoost = isTouch && aspect < 1 ? Math.min(1.5, Math.max(1.0, 0.95 / Math.max(0.55, aspect))) : 1.0;
      const sens = 0.0072 * portraitBoost;
      const dTheta = -dx * sens;
      const dPhi = -dy * sens;

      this.camTarget.theta += dTheta;
      this.camTarget.phi = clamp(
        this.camTarget.phi + dPhi,
        this.camLimits.minPhi,
        this.camLimits.maxPhi
      );
      if (this.state.reducedMotion) {
        this.camVelocity.theta = 0;
        this.camVelocity.phi = 0;
        this.camCurrent.theta = this.camTarget.theta;
        this.camCurrent.phi = this.camTarget.phi;
      } else {
        this.camVelocity.theta = dTheta * 0.55;
        this.camVelocity.phi = dPhi * 0.55;
      }
      return;
    }

    if (act.type === 'button') {
      const moved = Math.hypot(e.clientX - act.startX, e.clientY - act.startY);
      if (moved > 18) {
        act.cancelled = true;
        const btn = this.buttons.get(act.controlId);
        if (btn) btn.pressed = false;
      }
      return;
    }

    if (act.type === 'volumeKnob') {
      const totalMove = Math.hypot(e.clientX - act.startX, e.clientY - act.startY);
      if (!act.hasMoved && totalMove < DIAL_DEADZONE_PX) return;
      act.hasMoved = true;

      const dx = e.clientX - act.lastX;
      const dy = e.clientY - act.lastY;
      act.lastX = e.clientX;
      act.lastY = e.clientY;

      const delta = (dx - dy) * 0.0042;
      const nextVol = clamp(act.dragVolume + delta, 0, 1);
      if (Math.abs(nextVol - act.dragVolume) > 0.0005) {
        act.dragVolume = nextVol;
        if (this.volumeKnob) {
          this.volumeKnob.targetAngle = lerp(
            this.volumeKnob.minAngle,
            this.volumeKnob.maxAngle,
            nextVol
          );
          if (this.state.reducedMotion) {
            this.volumeKnob.currentAngle = this.volumeKnob.targetAngle;
            this.volumeKnob.rotaryGroup.rotation.z = this.volumeKnob.targetAngle;
          }
        }
        this.callbacks.onVolumeChange(Number(nextVol.toFixed(3)));
      }
      return;
    }

    if (act.type === 'scrollDial') {
      const totalMove = Math.hypot(e.clientX - act.startX, e.clientY - act.startY);
      if (!act.hasMoved && totalMove < DIAL_DEADZONE_PX) {
        if (act.dialState) {
          act.dialState.lastX = e.clientX;
          act.dialState.lastY = e.clientY;
        }
        return;
      }
      act.hasMoved = true;

      const deltaAngle = this._computeScrollDialDelta(act, e.clientX, e.clientY);
      if (Math.abs(deltaAngle) < 1e-6) return;

      if (this.scrollDial) {
        this.scrollDial.targetAngle += deltaAngle;
        if (this.state.reducedMotion) {
          this.scrollDial.currentAngle = this.scrollDial.targetAngle;
          this.scrollDial.wheelGroup.rotation.x = this.scrollDial.currentAngle;
        }
      }

      if (act.dialState) {
        act.dialState.scrollAcc += deltaAngle * SCROLL_PX_PER_RAD;
        if (Math.abs(act.dialState.scrollAcc) >= 1) {
          const emitPx = clamp(Math.trunc(act.dialState.scrollAcc), -180, 180);
          if (emitPx !== 0) {
            act.dialState.scrollAcc -= emitPx;
            this.callbacks.onListScroll(emitPx);
          }
        }
      }
      return;
    }

    if (act.type === 'progress') {
      const nextP = this._computeProgressFromPointer(e.clientX, e.clientY);
      act.previewProgress = nextP;
      this._updateProgressBarVisuals(nextP);
      if (this.state.duration > 0) {
        this.callbacks.onSeekPreview(nextP * this.state.duration);
      }
    }
  }

  _handlePointerUp(e, isCancel) {
    if (this._disposed) return;
    this.activePointers.delete(e.pointerId);

    if (!this.activeInteraction) return;
    const act = this.activeInteraction;
    this._needsRender = true;

    if (act.type === 'pinch') {
      if (this.activePointers.size < 2) {
        this.activeInteraction = null;
        this.container.classList?.remove('is-dragging');
      }
      return;
    }

    if (act.pointerId !== e.pointerId) return;

    this._releasePointer(e.pointerId);

    if (act.type === 'button') {
      this._markDeviceInteraction();
      const btn = this.buttons.get(act.controlId);
      if (btn) btn.pressed = false;
      if (!isCancel && !act.cancelled) {
        this._activateButton(act.controlId);
      }
    } else if (act.type === 'volumeKnob' || act.type === 'scrollDial') {
      this._markDeviceInteraction();
    } else if (act.type === 'progress') {
      this._markDeviceInteraction();
      this.activeInteraction = null;
      this.container.classList?.remove('is-dragging');
      if (!isCancel && this.state.duration > 0) {
        const commitSec = clamp(act.previewProgress, 0, 1) * this.state.duration;
        this.callbacks.onSeekCommit(commitSec);
      } else {
        this._updateProgressBarVisuals(this.state.progress, false);
        this.callbacks.onSeekCancel();
      }
      return;
    }

    this.activeInteraction = null;
    this.container.classList?.remove('is-dragging');
  }

  /**
   * Dispatches physical button gestures without mutating authoritative state.
   */
  _activateButton(controlId) {
    this.triggerButtonFeedback(controlId);

    switch (controlId) {
      case 'prev':
        this.callbacks.onPrevious();
        break;
      case 'playPause':
        this.callbacks.onPlayPause();
        break;
      case 'next':
        this.callbacks.onNext();
        break;
      case 'shuffle':
        this.callbacks.onShuffleToggle();
        break;
      case 'repeat':
        this.callbacks.onRepeatToggle();
        break;
      case 'queue':
        this.callbacks.onQueueToggle();
        break;
      case 'sideTop':
        this.callbacks.onMuteToggle();
        break;
      case 'sidePill':
        this.callbacks.onOpenPlaylists();
        break;
      case 'sideDot':
        this.callbacks.onOpenArtists();
        break;
    }
  }

  _computeResponsiveFraming(w, h) {
    const aspect = Math.max(0.35, w / Math.max(1, h));
    const fov = aspect < 0.78 ? clamp(34 / Math.pow(aspect / 0.78, 0.52), 34, 48) : 34;
    const tanHalfFov = Math.tan((fov * Math.PI) / 360);
    const heightFill = h < 500 ? 0.60 : 0.72;
    const widthFill = w < 440 ? 0.80 : 0.84;
    const distForHeight = (4.54 / heightFill) / (2 * tanHalfFov);
    const distForWidth = (3.85 / widthFill) / (2 * tanHalfFov * aspect);
    const radius = clamp(Math.max(distForHeight, distForWidth), 7.45, 16.0);
    return { fov, radius };
  }

  resize() {
    if (this._disposed || !this.renderer || !this.camera) return;
    const { w, h } = this._getViewportSize();
    if (w <= 0 || h <= 0) return;

    const aspect = w / h;
    const { fov, radius } = this._computeResponsiveFraming(w, h);
    this.camera.aspect = aspect;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();

    this.initialCamera.radius = radius;
    this.camLimits.maxRadius = Math.max(12.2, radius * 1.45);
    if (!this._hasCustomZoom) {
      this.camTarget.radius = radius;
      if (!this._firstResizeDone) {
        this.camCurrent.radius = radius;
        this._updateCameraPosition();
      }
    }
    this._firstResizeDone = true;

    this.renderer.setSize(w, h);
    if (this._dropAnim?.isAtStart()) {
      this._applyDropPose(this._dropAnim.recalibrateHeight(this._getDropHeight()));
    }
    this._needsRender = true;
  }

  _startAnimationLoop() {
    if (this._disposed || !this.isPageVisible || typeof requestAnimationFrame !== 'function') return;
    if (this._rafId !== null) return;
    this._rafId = requestAnimationFrame(this._animateBound);
  }

  _updateScreenTexture(now) {
    if (this._disposed || !this.displayMesh?.material || !this.crtCanvas) return false;
    const w = this.crtCanvas.width;
    const h = this.crtCanvas.height;
    if (!w || !h || w <= 0 || h <= 0) return false;

    if (!this.screenTexture || w !== this._lastCrtWidth || h !== this._lastCrtHeight) {
      const oldTex = this.screenTexture;
      const newTex = this._buildCrtTexture(this.crtCanvas);
      this.screenTexture = newTex;
      this._lastCrtWidth = w;
      this._lastCrtHeight = h;

      const mat = this.displayMesh.material;
      mat.map = newTex;
      mat.emissiveMap = newTex;
      mat.emissiveIntensity = 0.76;
      mat.color?.setHex?.(0x050508);
      mat.needsUpdate = true;

      if (oldTex) {
        const idx = this._textures.indexOf(oldTex);
        if (idx !== -1) this._textures[idx] = newTex;
        else this._trackTex(newTex);
        oldTex.dispose?.();
      } else {
        this._trackTex(newTex);
      }
      this.lastScreenUpload = now;
      return true;
    }

    if (!this.screenTexture) return false;
    const mobileActive = this.isMobile && this.activeInteraction !== null;
    const interval = mobileActive ? 48 : 32;
    if (this.initialScreenUploads < 3 || (!this.state.reducedMotion && now - this.lastScreenUpload >= interval)) {
      this.screenTexture.needsUpdate = true;
      this.lastScreenUpload = now;
      if (this.initialScreenUploads < 3) this.initialScreenUploads++;
      return true;
    }
    return false;
  }

  animate(now) {
    if (this._disposed || !this.isPageVisible) {
      this._rafId = null;
      return;
    }
    this._rafId = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(this._animateBound)
      : null;

    const currentNow = typeof now === 'number' ? now : (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const isFirstFrame = !this._lastTime;
    const dt = isFirstFrame ? (1 / 60) : clamp((currentNow - this._lastTime) / 1000, 0.001, 0.05);
    this._lastTime = currentNow;

    let dropDirty = false;
    if (this._dropAnim && this._dropAnim.getState().active) {
      const dropDt = isFirstFrame ? 0 : Math.min(dt, 0.033);
      const dropState = this._dropAnim.step(dropDt, this.state.reducedMotion);
      this._applyDropPose(dropState);
      dropDirty = true;
      if (dropState.y <= 3.6 || !dropState.active) {
        this._needsShadowUpdate = true;
      }
    }

    let cameraDirty = false;
    if (this.state.reducedMotion) {
      this.camVelocity.theta = 0;
      this.camVelocity.phi = 0;
      if (
        this.camCurrent.theta !== this.camTarget.theta ||
        this.camCurrent.phi !== this.camTarget.phi ||
        this.camCurrent.radius !== this.camTarget.radius
      ) {
        this.camCurrent.theta = this.camTarget.theta;
        this.camCurrent.phi = this.camTarget.phi;
        this.camCurrent.radius = this.camTarget.radius;
        cameraDirty = true;
      }
    } else {
      if (!this.activeInteraction || this.activeInteraction.type !== 'orbit') {
        if (Math.abs(this.camVelocity.theta) > 1e-5 || Math.abs(this.camVelocity.phi) > 1e-5) {
          this.camTarget.theta += this.camVelocity.theta;
          this.camTarget.phi = clamp(
            this.camTarget.phi + this.camVelocity.phi,
            this.camLimits.minPhi,
            this.camLimits.maxPhi
          );
          const damp = Math.pow(0.06, dt);
          this.camVelocity.theta *= damp;
          this.camVelocity.phi *= damp;
          cameraDirty = true;
        } else {
          this.camVelocity.theta = 0;
          this.camVelocity.phi = 0;
        }
      }

      if (
        Math.abs(this.camCurrent.theta - this.camTarget.theta) > 1e-4 ||
        Math.abs(this.camCurrent.phi - this.camTarget.phi) > 1e-4 ||
        Math.abs(this.camCurrent.radius - this.camTarget.radius) > 1e-4
      ) {
        const camLerp = 1 - Math.exp(-10 * dt);
        this.camCurrent.theta = lerp(this.camCurrent.theta, this.camTarget.theta, camLerp);
        this.camCurrent.phi = lerp(this.camCurrent.phi, this.camTarget.phi, camLerp);
        this.camCurrent.radius = lerp(this.camCurrent.radius, this.camTarget.radius, camLerp);
        cameraDirty = true;
      } else if (
        this.camCurrent.theta !== this.camTarget.theta ||
        this.camCurrent.phi !== this.camTarget.phi ||
        this.camCurrent.radius !== this.camTarget.radius
      ) {
        this.camCurrent.theta = this.camTarget.theta;
        this.camCurrent.phi = this.camTarget.phi;
        this.camCurrent.radius = this.camTarget.radius;
        cameraDirty = true;
      }
    }
    if (cameraDirty || this._needsRender) {
      this._updateCameraPosition();
    }

    let buttonsDirty = false;
    const btnSpeed = this.state.reducedMotion ? 1.0 : (1 - Math.exp(-22 * dt));
    this.buttons.forEach((btn) => {
      if (btn.pulseTimer > 0) {
        btn.pulseTimer = Math.max(0, btn.pulseTimer - dt);
        buttonsDirty = true;
      }
      const targetDepress = btn.pressed || btn.pulseTimer > 0 ? 1 : 0;
      if (Math.abs(btn.depress - targetDepress) > 1e-3) {
        btn.depress = this.state.reducedMotion ? targetDepress : lerp(btn.depress, targetDepress, btnSpeed);
        btn.capGroup.position[btn.axis] = btn.restPos - btn.depress * btn.travel;
        buttonsDirty = true;
      } else if (btn.depress !== targetDepress) {
        btn.depress = targetDepress;
        btn.capGroup.position[btn.axis] = btn.restPos - btn.depress * btn.travel;
        buttonsDirty = true;
      }
    });

    let knobDirty = false;
    if (this.volumeKnob) {
      if (Math.abs(this.volumeKnob.currentAngle - this.volumeKnob.targetAngle) > 1e-4) {
        const kLerp = this.state.reducedMotion ? 1.0 : (1 - Math.exp(-16 * dt));
        this.volumeKnob.currentAngle = lerp(
          this.volumeKnob.currentAngle,
          this.volumeKnob.targetAngle,
          kLerp
        );
        this.volumeKnob.rotaryGroup.rotation.z = this.volumeKnob.currentAngle;
        knobDirty = true;
      } else if (this.volumeKnob.currentAngle !== this.volumeKnob.targetAngle) {
        this.volumeKnob.currentAngle = this.volumeKnob.targetAngle;
        this.volumeKnob.rotaryGroup.rotation.z = this.volumeKnob.currentAngle;
        knobDirty = true;
      }
    }

    let dialDirty = false;
    if (this.scrollDial) {
      if (Math.abs(this.scrollDial.currentAngle - this.scrollDial.targetAngle) > 1e-4) {
        const dLerp = this.state.reducedMotion ? 1.0 : (1 - Math.exp(-14 * dt));
        this.scrollDial.currentAngle = lerp(
          this.scrollDial.currentAngle,
          this.scrollDial.targetAngle,
          dLerp
        );
        this.scrollDial.wheelGroup.rotation.x = this.scrollDial.currentAngle;
        dialDirty = true;
      } else if (this.scrollDial.currentAngle !== this.scrollDial.targetAngle) {
        this.scrollDial.currentAngle = this.scrollDial.targetAngle;
        this.scrollDial.wheelGroup.rotation.x = this.scrollDial.currentAngle;
        dialDirty = true;
      }
    }

    if (buttonsDirty || knobDirty || dialDirty) {
      this._needsShadowUpdate = true;
    }

    const screenUploaded = this._updateScreenTexture(currentNow);
    const activeDrag = this.activeInteraction !== null;
    if (this._needsRender || cameraDirty || buttonsDirty || knobDirty || dialDirty || dropDirty || screenUploaded || activeDrag) {
      if (this._needsShadowUpdate && this.renderer?.shadowMap) {
        this.renderer.shadowMap.needsUpdate = true;
        this._needsShadowUpdate = false;
      }
      this.renderer?.render?.(this.scene, this.camera);
      this._needsRender = false;
    }
  }

  /* --------------------------------------------------------------------
   * PUBLIC STATE & CAMERA API
   * ------------------------------------------------------------------ */
  setState(snapshot) {
    if (!snapshot || this._disposed) return;

    if (snapshot.isPlaying !== undefined) {
      this.state.isPlaying = Boolean(snapshot.isPlaying);
    }
    if (snapshot.isMuted !== undefined || snapshot.volume !== undefined) {
      this.state.volume = snapshot.isMuted ? 0 : clamp(Number(snapshot.volume ?? this.state.volume) || 0, 0, 1);
    }
    if (snapshot.duration !== undefined || snapshot.track?.duration !== undefined) {
      const nextDur = Number(snapshot.duration ?? snapshot.track?.duration ?? 0);
      this.state.duration = Number.isFinite(nextDur) && nextDur >= 0 ? nextDur : 0;
    }
    if (snapshot.currentTime !== undefined) {
      const nextTime = Number(snapshot.currentTime);
      this.state.currentTime = Number.isFinite(nextTime) && nextTime >= 0 ? nextTime : 0;
      this.state.progress = this.state.duration > 0 ? clamp(this.state.currentTime / this.state.duration, 0, 1) : 0;
    } else if (snapshot.progress !== undefined) {
      this.state.progress = clamp(Number(snapshot.progress) || 0, 0, 1);
    }
    if (snapshot.shuffle !== undefined) {
      this.state.shuffle = Boolean(snapshot.shuffle);
    }
    if (snapshot.repeat === 'off' || snapshot.repeat === 'all' || snapshot.repeat === 'one') {
      this.state.repeat = snapshot.repeat;
    }
    if (snapshot.queueOpen !== undefined) {
      this.state.queueOpen = Boolean(snapshot.queueOpen);
    }
    if (snapshot.isSeeking !== undefined) {
      this.state.isSeeking = Boolean(snapshot.isSeeking);
    }
    if (snapshot.reducedMotion !== undefined) {
      this.state.reducedMotion = Boolean(snapshot.reducedMotion);
      if (this.state.reducedMotion && this._dropAnim?.getState().active) {
        this._applyDropPose(this._dropAnim.settle());
      }
    }

    this._syncVisualControls(false);

    if (this.screenTexture && this.state.reducedMotion) {
      this.screenTexture.needsUpdate = true;
    }
    this._needsShadowUpdate = true;
    this._needsRender = true;
  }

  setVolume(value) {
    this.setState({ volume: value, isMuted: false });
  }

  setPlaying(isPlaying) {
    this.setState({ isPlaying });
  }

  setShuffle(enabled) {
    this.setState({ shuffle: enabled });
  }

  setRepeat(mode) {
    this.setState({ repeat: mode });
  }

  setQueueOpen(isOpen) {
    this.setState({ queueOpen: isOpen });
  }

  setProgress(value) {
    if (this._disposed) return;
    this.state.progress = clamp(Number(value) || 0, 0, 1);
    this._syncVisualControls(false);
    this._needsShadowUpdate = true;
    this._needsRender = true;
  }

  setDuration(seconds) {
    this.setState({ duration: Math.max(0, Number(seconds) || 0) });
  }

  triggerButtonFeedback(id) {
    const btn = this.buttons.get(id);
    if (!btn || this._disposed) return;
    btn.pulseTimer = 0.14;
    if (this.state.reducedMotion) {
      btn.depress = 1;
      btn.capGroup.position[btn.axis] = btn.restPos - btn.travel;
    }
    this._needsShadowUpdate = true;
    this._needsRender = true;
  }

  resetView() {
    this.resetCamera();
  }

  resetCamera() {
    if (this._disposed) return;
    this._hasCustomZoom = false;
    const { w, h } = this._getViewportSize();
    if (w > 0 && h > 0) {
      this.initialCamera.radius = this._computeResponsiveFraming(w, h).radius;
    }
    this.camVelocity.theta = 0;
    this.camVelocity.phi = 0;
    this.camTarget.theta = this.initialCamera.theta;
    this.camTarget.phi = this.initialCamera.phi;
    this.camTarget.radius = this.initialCamera.radius;
    if (this.state.reducedMotion) {
      this.camCurrent = { ...this.camTarget };
      this._updateCameraPosition();
    }
    this._needsRender = true;
  }

  flipToBackside() {
    if (this._disposed) return;
    this.camVelocity.theta = 0;
    this.camVelocity.phi = 0;
    const frontTheta = this.initialCamera.theta;
    const rearTheta = frontTheta + Math.PI;
    const distFromRear = Math.abs(wrapPi(this.camTarget.theta - rearTheta));
    const goalTheta = distFromRear < Math.PI * 0.5 ? frontTheta : rearTheta;
    this.camTarget.theta += wrapPi(goalTheta - this.camTarget.theta);
    this.camTarget.phi = this.initialCamera.phi;
    if (this.state.reducedMotion) {
      this.camCurrent = { ...this.camTarget };
      this._updateCameraPosition();
    }
    this._needsRender = true;
  }

  zoomBy(factor) {
    if (this._disposed) return;
    const f = Number(factor);
    if (!Number.isFinite(f) || f <= 0) return;
    this._hasCustomZoom = true;
    this.camTarget.radius = clamp(
      this.camTarget.radius * f,
      this.camLimits.minRadius,
      this.camLimits.maxRadius
    );
    if (this.state.reducedMotion) {
      this.camCurrent.radius = this.camTarget.radius;
      this._updateCameraPosition();
    }
    this._needsRender = true;
  }

  destroy() {
    this.dispose();
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.disposed = true;

    if (this._rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }

    // Release any captured pointers before clearing interaction state or detaching DOM
    if (this.activeInteraction?.pointerId !== undefined && this.activeInteraction?.pointerId !== null) {
      this._releasePointer(this.activeInteraction.pointerId);
    }
    for (const pid of this.activePointers.keys()) {
      this._releasePointer(pid);
    }

    // Cancel any active front-bar seek cleanly so host never sticks in isSeeking === true
    if (this.activeInteraction?.type === 'progress') {
      this.activeInteraction = null;
      this._updateProgressBarVisuals(this.state.progress, false);
      try {
        this.callbacks.onSeekCancel();
      } catch {}
    } else {
      if (this.activeInteraction?.type === 'button') {
        const btn = this.buttons.get(this.activeInteraction.controlId);
        if (btn) btn.pressed = false;
      }
      this.activeInteraction = null;
    }
    this.activePointers.clear();

    const dom = this.renderer?.domElement;
    // Remove all listeners (including webglcontextlost) BEFORE renderer disposal
    if (dom?.removeEventListener) {
      if (this._boundContextLost) dom.removeEventListener('webglcontextlost', this._boundContextLost, false);
      if (this._onWheelBound) dom.removeEventListener('wheel', this._onWheelBound);
      if (this._onPointerDownBound) dom.removeEventListener('pointerdown', this._onPointerDownBound);
      if (this._onDblClickBound) dom.removeEventListener('dblclick', this._onDblClickBound);
    }

    if (typeof window !== 'undefined' && window.removeEventListener) {
      if (this._onResizeBound) window.removeEventListener('resize', this._onResizeBound);
      if (this._onPointerMoveBound) window.removeEventListener('pointermove', this._onPointerMoveBound);
      if (this._onPointerUpBound) window.removeEventListener('pointerup', this._onPointerUpBound);
      if (this._onPointerCancelBound) window.removeEventListener('pointercancel', this._onPointerCancelBound);
    }

    if (typeof document !== 'undefined' && document.removeEventListener && this._boundVisibility) {
      document.removeEventListener('visibilitychange', this._boundVisibility);
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    if (this.motionMql) {
      if (typeof this.motionMql.removeEventListener === 'function') {
        this.motionMql.removeEventListener('change', this._boundMotionChange);
      } else if (typeof this.motionMql.removeListener === 'function') {
        this.motionMql.removeListener(this._boundMotionChange);
      }
    }

    this.buttons.forEach((btn) => {
      btn.pulseTimer = 0;
      btn.pressed = false;
    });

    this._geometries.forEach((g) => g?.dispose?.());
    this._materials.forEach((m) => m?.dispose?.());
    this._textures.forEach((t) => t?.dispose?.());
    this._renderTargets.forEach((rt) => rt?.dispose?.());

    if (this.keyLight?.shadow?.map) {
      this.keyLight.shadow.map.dispose?.();
      this.keyLight.shadow.map = null;
    }

    this._geometries = [];
    this._materials = [];
    this._textures = [];
    this._renderTargets = [];
    this._envRenderTarget = null;
    this.screenTexture = null;
    this.displayMesh = null;
    this.interactiveMeshes = [];
    this.iconTextures = {};
    this.buttons.clear();
    this._dropAnim = null;
    this.floorShadowMesh = null;
    this.floorShadowMat = null;

    if (this.scene) {
      this.scene.environment = null;
    }

    if (this.renderer) {
      try {
        const gl = typeof this.renderer.getContext === 'function' ? this.renderer.getContext() : null;
        if (gl && !(typeof gl.isContextLost === 'function' && gl.isContextLost())) {
          this.renderer.forceContextLoss?.();
        }
      } catch {}
      this.renderer.dispose?.();
      if (dom?.parentNode) {
        dom.parentNode.removeChild(dom);
      }
      this.renderer = null;
    }

    if (this.container?.classList) {
      this.container.classList.remove('is-dragging', 'is-hover-control', 'is-hover-rotary', 'is-hover-progress');
    }
  }
}
