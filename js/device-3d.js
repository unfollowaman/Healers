/* ============================================================================
 * Healers3DPlayer — Isolated Three.js Interactive 3D Hardware Player
 * ----------------------------------------------------------------------------
 * - Displays the existing 48x30 Healers CRT visualizer (#crt-screen) as a
 *   read-only CanvasTexture integrated into the recessed 3D screen.
 * - Holds ZERO authoritative playback state; driven by setState() and
 *   dispatches user gestures via callbacks to production handlers.
 * - Node-import safe: Three.js modules are dynamically loaded in browser init.
 * ========================================================================== */

import { createDropBounceController, computeOffscreenDropHeight } from './drop-physics.js';

function boxBlurFloat32(src, width, height, radius) {
  if (radius < 1) return src;
  const tmp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);
  const windowSize = radius * 2 + 1;

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    let sum = 0;
    for (let dx = -radius; dx <= radius; dx++) {
      const sx = Math.max(0, Math.min(width - 1, dx));
      sum += src[rowOffset + sx];
    }
    for (let x = 0; x < width; x++) {
      tmp[rowOffset + x] = sum / windowSize;
      const outIdx = Math.max(0, x - radius);
      const inIdx = Math.min(width - 1, x + radius + 1);
      sum += src[rowOffset + inIdx] - src[rowOffset + outIdx];
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      const sy = Math.max(0, Math.min(height - 1, dy));
      sum += tmp[sy * width + x];
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / windowSize;
      const outIdx = Math.max(0, y - radius);
      const inIdx = Math.min(height - 1, y + radius + 1);
      sum += tmp[inIdx * width + x] - tmp[outIdx * width + x];
    }
  }

  return dst;
}

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function roundRectPath(ctx, x, y, w, h, r) {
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
}

export class Healers3DPlayer {
  constructor({
    THREE,
    OrbitControls,
    container,
    crtCanvas = null,
    callbacks = {},
    onFallback = null,
    dropOnMount = false
  }) {
    if (!THREE || !OrbitControls) {
      throw new Error('Three.js and OrbitControls are required');
    }
    this.THREE = THREE;
    this.OrbitControls = OrbitControls;
    this.container = container;
    this.crtCanvas = crtCanvas;
    this.callbacks = callbacks;
    this.onFallback = onFallback;

    this.disposed = false;
    this.rafId = null;
    this.isPageVisible = typeof document !== 'undefined' ? !document.hidden : true;
    this.motionMql = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

    this.state = {
      track: { title: 'Loading...', artist: 'Please wait', duration: 0 },
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      shuffle: false,
      repeat: 'off',
      queueOpen: false,
      reducedMotion: this.motionMql ? this.motionMql.matches : false
    };

    this.isMobile = typeof navigator !== 'undefined' && (
      /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.maxTouchPoints > 1 && Math.min(window.innerWidth || 1024, window.innerHeight || 1024) < 1024) ||
      Boolean(typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches)
    );
    this.maxAnisotropy = this.isMobile ? 1 : 4;
    this._lastPointerType = this.isMobile ? 'touch' : 'mouse';
    this._lastLoopTime = 0;
    this._deviceBounds = null;
    this._dropAnim = null;
    this.contactShadowMesh = null;
    this.contactShadowMat = null;
    this.contactShadowBaseOpacity = 1;

    this.disposables = {
      geometries: [],
      materials: [],
      textures: [],
      renderTargets: []
    };

    this.interactiveButtons = [];
    this.buttonMap = new Map();
    this.activePressedButton = null;
    this.activePointerId = null;
    this.isDraggingSlider = false;
    this.lastDragRatio = 0;
    this.cameraAnim = null;
    this.lastScreenUpload = 0;
    this.initialScreenUploads = 0;
    this.resizeObserver = null;

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.sliderDragPlane = new THREE.Plane();
    this.sliderIntersect = new THREE.Vector3();

    // Scratch math objects reused inside animation/seek loops to avoid GC churn
    this._scratchOrigin = new THREE.Vector3(0, 0, 0);
    this._scratchNormal = new THREE.Vector3();
    this._scratchPlanePoint = new THREE.Vector3();
    this._scratchStartSph = new THREE.Spherical();
    this._scratchEndSph = new THREE.Spherical();
    this._scratchCurSph = new THREE.Spherical();

    this._boundResize = () => this.resize();
    this._boundVisibility = () => {
      this.isPageVisible = !document.hidden;
      if (this.isPageVisible && !this.disposed && !this.rafId) {
        this._lastLoopTime = 0;
        this._loop();
      }
    };
    this._boundMotionChange = (e) => {
      this.state.reducedMotion = Boolean(e.matches);
      if (this.state.reducedMotion && this._dropAnim?.getState().active) {
        this._applyDropPose(this._dropAnim.settle());
      }
      if (this.screenTexture) {
        this.screenTexture.needsUpdate = true;
      }
    };

    try {
      this._initThree();
      this._initStudioLighting();
      this._initTexturesAndMaterials();
      this._buildDeviceModel();
      this._initControlsAndEvents();
      this.resize();
      this.setState(this.state);
      if (dropOnMount && !this.state.reducedMotion) {
        this._initDropAnimation();
      }
      this._loop();
    } catch (err) {
      console.warn('[Healers3DPlayer] WebGL initialization failed, activating 2D fallback:', err);
      this.destroy();
      if (typeof this.onFallback === 'function') this.onFallback(err);
    }
  }

  _trackGeo(g) { this.disposables.geometries.push(g); return g; }
  _trackMat(m) { this.disposables.materials.push(m); return m; }
  _trackTex(t) { this.disposables.textures.push(t); return t; }
  _trackRT(rt) { this.disposables.renderTargets.push(rt); return rt; }

  _initThree() {
    const THREE = this.THREE;
    const testCanvas = document.createElement('canvas');
    const gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
    if (!gl) throw new Error('WebGL unavailable');

    this.scene = new THREE.Scene();
    this.scene.background = null;

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(32, w / Math.max(1, h), 0.1, 40);
    this.homeCameraPos = this._getResponsiveHomePos();
    this.camera.position.copy(this.homeCameraPos);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.5 : 2));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    this._boundContextLost = (e) => {
      e.preventDefault();
      if (typeof this.onFallback === 'function') {
        this.onFallback(new Error('WebGL context lost'));
      }
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this._boundContextLost, false);
  }

  _initStudioLighting() {
    const THREE = this.THREE;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x1e1f24);

    const panelGeo = new THREE.PlaneGeometry(10, 10);
    const makeSoftbox = (color, intensity, pos, rot) => {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(intensity),
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(panelGeo, mat);
      mesh.position.set(...pos);
      mesh.rotation.set(...rot);
      envScene.add(mesh);
      return mat;
    };
    const envMats = [
      makeSoftbox(0xffffff, 2.2, [0, 8, 2], [Math.PI / 2, 0, 0]),
      makeSoftbox(0xfff5ea, 1.8, [-8, 3, 6], [0, Math.PI / 3, 0]),
      makeSoftbox(0xe6eeff, 1.1, [8, 1, 5], [0, -Math.PI / 3, 0]),
      makeSoftbox(0xffffff, 1.6, [0, 5, -9], [0, 0, 0]),
      makeSoftbox(0xd8dae2, 0.7, [0, -8, 0], [-Math.PI / 2, 0, 0])
    ];

    const envRT = this._trackRT(pmrem.fromScene(envScene, 0.045));
    this.scene.environment = envRT.texture;
    panelGeo.dispose();
    envMats.forEach((m) => m.dispose());
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xffffff, 0xd4d7de, 0.58);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfffaf2, 1.85);
    keyLight.position.set(-4.2, 6.2, 6.4);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xeef4ff, 0.65);
    fillLight.position.set(5.6, 1.8, 4.6);
    this.scene.add(fillLight);

    // Calibrated rear grazing light so debossed "HEALERS" reads crisply on backside inspection
    const backKey = new THREE.DirectionalLight(0xfff9f2, 1.65);
    backKey.position.set(3.4, 5.4, -6.2);
    this.scene.add(backKey);

    const rimLight = new THREE.DirectionalLight(0xffffff, 0.75);
    rimLight.position.set(-4.5, -2.5, -5.0);
    this.scene.add(rimLight);
  }

  _createRubberGrainMaps() {
    const THREE = this.THREE;
    const size = this.isMobile ? 256 : 512;
    const heightData = new Float32Array(size * size);

    const seedHash = (x, y, s) => {
      const n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
      return n - Math.floor(n);
    };

    const valueNoise = (x, y, period, seed) => {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const xf = x - xi;
      const yf = y - yi;
      const u = xf * xf * (3 - 2 * xf);
      const v = yf * yf * (3 - 2 * yf);
      const x0 = ((xi % period) + period) % period;
      const y0 = ((yi % period) + period) % period;
      const x1 = (x0 + 1) % period;
      const y1 = (y0 + 1) % period;
      const a = seedHash(x0, y0, seed);
      const b = seedHash(x1, y0, seed);
      const c = seedHash(x0, y1, seed);
      const d = seedHash(x1, y1, seed);
      return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    };

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const n1 = valueNoise(u * 26, v * 26, 26, 1);
        const n2 = valueNoise(u * 62, v * 62, 62, 2);
        const n3 = valueNoise(u * 140, v * 140, 140, 3);
        const pebble = 1.0 - Math.abs(n1 * 2 - 1);
        heightData[y * size + x] = pebble * 0.45 + n2 * 0.35 + n3 * 0.20;
      }
    }

    const normalCanvas = document.createElement('canvas');
    normalCanvas.width = size;
    normalCanvas.height = size;
    const nCtx = normalCanvas.getContext('2d');
    const nImg = nCtx.createImageData(size, size);

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const rCtx = roughCanvas.getContext('2d');
    const rImg = rCtx.createImageData(size, size);

    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const aCtx = albedoCanvas.getContext('2d');
    const aImg = aCtx.createImageData(size, size);

    const strength = 1.35;
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const idx = y * size + x;
        const p = idx * 4;

        const h = heightData[idx];
        const dx = (heightData[y * size + xp] - heightData[y * size + xm]) * strength;
        const dy = (heightData[yp * size + x] - heightData[ym * size + x]) * strength;
        const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);

        nImg.data[p] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
        nImg.data[p + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
        nImg.data[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
        nImg.data[p + 3] = 255;

        const rVal = Math.round((0.93 - h * 0.15) * 255);
        rImg.data[p] = rVal;
        rImg.data[p + 1] = rVal;
        rImg.data[p + 2] = rVal;
        rImg.data[p + 3] = 255;

        const cVal = Math.round(20 + h * 10);
        aImg.data[p] = cVal;
        aImg.data[p + 1] = cVal;
        aImg.data[p + 2] = cVal + 1;
        aImg.data[p + 3] = 255;
      }
    }
    nCtx.putImageData(nImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    aCtx.putImageData(aImg, 0, 0);

    const configureTile = (c, isSRGB = false) => {
      const tex = this._trackTex(new THREE.CanvasTexture(c));
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(3.2, 3.2);
      tex.anisotropy = this.maxAnisotropy;
      if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    return {
      normalMap: configureTile(normalCanvas, false),
      roughnessMap: configureTile(roughCanvas, false),
      albedoMap: configureTile(albedoCanvas, true),
      rawGrainHeight: heightData,
      grainSize: size
    };
  }

  _createDebossedBacksideMaps(grainData, grainSize) {
    const THREE = this.THREE;
    const w = this.isMobile ? 512 : 768;
    const h = this.isMobile ? 768 : 1152;
    const scale = w / 768;

    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = w;
    maskCanvas.height = h;
    const mCtx = maskCanvas.getContext('2d');

    mCtx.fillStyle = '#ffffff';
    mCtx.fillRect(0, 0, w, h);

    // Draw crisp HEALERS text and blur via browser-independent separable box blur
    mCtx.fillStyle = '#000000';
    mCtx.textAlign = 'center';
    mCtx.textBaseline = 'middle';
    mCtx.font = `700 ${Math.round(62 * scale)}px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", "Helvetica Neue", Arial, sans-serif`;

    const word = 'HEALERS';
    const tracking = 19 * scale;
    const chars = word.split('');
    const widths = chars.map((ch) => mCtx.measureText(ch).width);
    const totalW = widths.reduce((a, b) => a + b, 0) + tracking * (chars.length - 1);
    let cx = (w - totalW) * 0.5;
    const cy = h * 0.485;
    chars.forEach((ch, idx) => {
      mCtx.fillText(ch, cx + widths[idx] * 0.5, cy);
      cx += widths[idx] + tracking;
    });

    const rawPixels = mCtx.getImageData(0, 0, w, h).data;
    const baseMask = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      baseMask[i] = rawPixels[i * 4] / 255;
    }

    // Two-stage blur creates a smooth molded bevel wall around the recessed letters
    const wideBlur = boxBlurFloat32(baseMask, w, h, Math.max(2, Math.round(4 * scale)));
    const midBlur = boxBlurFloat32(baseMask, w, h, Math.max(1, Math.round(2 * scale)));

    const heightField = new Float32Array(w * h);
    const debossMask = new Float32Array(w * h);

    for (let y = 0; y < h; y++) {
      const gy = Math.floor((y / h) * 4.4 * grainSize) % grainSize;
      for (let x = 0; x < w; x++) {
        const gx = Math.floor((x / w) * 2.9 * grainSize) % grainSize;
        const idx = y * w + x;
        const deboss = Math.min(1, baseMask[idx] * 0.25 + midBlur[idx] * 0.40 + wideBlur[idx] * 0.35);
        debossMask[idx] = deboss;
        const micro = grainData[gy * grainSize + gx];
        const microScale = 0.055 + deboss * 0.075;
        heightField[idx] = deboss * 0.87 + micro * microScale;
      }
    }

    const nCanvas = document.createElement('canvas');
    nCanvas.width = w;
    nCanvas.height = h;
    const nCtx = nCanvas.getContext('2d');
    const nImg = nCtx.createImageData(w, h);

    const aCanvas = document.createElement('canvas');
    aCanvas.width = w;
    aCanvas.height = h;
    const aCtx = aCanvas.getContext('2d');
    const aImg = aCtx.createImageData(w, h);

    const rCanvas = document.createElement('canvas');
    rCanvas.width = w;
    rCanvas.height = h;
    const rCtx = rCanvas.getContext('2d');
    const rImg = rCtx.createImageData(w, h);

    const normalStrength = 6.2;
    for (let y = 0; y < h; y++) {
      const ym = Math.max(0, y - 1);
      const yp = Math.min(h - 1, y + 1);
      const gy = Math.floor((y / h) * 4.4 * grainSize) % grainSize;
      for (let x = 0; x < w; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(w - 1, x + 1);
        const idx = y * w + x;
        const p = idx * 4;

        const dx = (heightField[y * w + xp] - heightField[y * w + xm]) * normalStrength;
        const dy = (heightField[yp * w + x] - heightField[ym * w + x]) * normalStrength;
        const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);

        nImg.data[p] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
        nImg.data[p + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
        nImg.data[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
        nImg.data[p + 3] = 255;

        const deboss = debossMask[idx];
        const gx = Math.floor((x / w) * 2.9 * grainSize) % grainSize;
        const micro = grainData[gy * grainSize + gx];

        const ao = 0.66 + 0.34 * deboss;
        const c = Math.round((20 + micro * 10) * ao);
        aImg.data[p] = c;
        aImg.data[p + 1] = c;
        aImg.data[p + 2] = c + 1;
        aImg.data[p + 3] = 255;

        const rough = (0.76 + 0.17 * deboss) - micro * 0.12;
        const rVal = Math.round(Math.max(0.62, Math.min(0.96, rough)) * 255);
        rImg.data[p] = rVal;
        rImg.data[p + 1] = rVal;
        rImg.data[p + 2] = rVal;
        rImg.data[p + 3] = 255;
      }
    }
    nCtx.putImageData(nImg, 0, 0);
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    const nTex = this._trackTex(new THREE.CanvasTexture(nCanvas));
    nTex.anisotropy = this.maxAnisotropy;
    const aTex = this._trackTex(new THREE.CanvasTexture(aCanvas));
    aTex.colorSpace = THREE.SRGBColorSpace;
    aTex.anisotropy = this.maxAnisotropy;
    const rTex = this._trackTex(new THREE.CanvasTexture(rCanvas));
    rTex.anisotropy = this.maxAnisotropy;

    return { normalMap: nTex, map: aTex, roughnessMap: rTex };
  }

  _initTexturesAndMaterials() {
    const THREE = this.THREE;
    const grain = this._createRubberGrainMaps();
    const backMaps = this._createDebossedBacksideMaps(grain.rawGrainHeight, grain.grainSize);

    const makeBodyMaterial = (props) => {
      if (this.isMobile) {
        return this._trackMat(new THREE.MeshStandardMaterial(props));
      }
      return this._trackMat(new THREE.MeshPhysicalMaterial({
        ...props,
        sheen: 0.28,
        sheenRoughness: 0.76,
        sheenColor: new THREE.Color(0x3a3a42)
      }));
    };

    this.rubberMat = makeBodyMaterial({
      color: 0xffffff,
      map: grain.albedoMap,
      normalMap: grain.normalMap,
      normalScale: new THREE.Vector2(0.72, 0.72),
      roughnessMap: grain.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.85
    });

    this.backRubberMat = makeBodyMaterial({
      color: 0xffffff,
      map: backMaps.map,
      normalMap: backMaps.normalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: backMaps.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.88
    });

    this.buttonRubberMat = this._trackMat(this.isMobile
      ? new THREE.MeshStandardMaterial({
          color: 0x1c1c1e,
          normalMap: grain.normalMap,
          normalScale: new THREE.Vector2(0.24, 0.24),
          roughness: 0.80,
          metalness: 0.02,
          envMapIntensity: 0.85
        })
      : new THREE.MeshPhysicalMaterial({
          color: 0x1c1c1e,
          normalMap: grain.normalMap,
          normalScale: new THREE.Vector2(0.24, 0.24),
          roughness: 0.80,
          metalness: 0.02,
          sheen: 0.22,
          sheenRoughness: 0.72,
          sheenColor: new THREE.Color(0x45454e),
          envMapIntensity: 0.85
        }));

    this.recessMat = this._trackMat(new THREE.MeshStandardMaterial({
      color: 0x0c0c0e,
      roughness: 0.90,
      metalness: 0.03,
      envMapIntensity: 0.55
    }));

    this.sliderDockMat = this._trackMat(new THREE.MeshStandardMaterial({
      color: 0x161618,
      normalMap: grain.normalMap,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughness: 0.82,
      metalness: 0.02,
      envMapIntensity: 0.78
    }));

    this.sliderFillMat = this._trackMat(new THREE.MeshStandardMaterial({
      color: 0xe0d9cb,
      roughness: 0.55,
      metalness: 0.02,
      envMapIntensity: 0.7
    }));

    this.sliderThumbMat = this._trackMat(new THREE.MeshStandardMaterial({
      color: 0xf0ece3,
      roughness: 0.42,
      metalness: 0.04,
      envMapIntensity: 0.9
    }));
  }

  _roundedRectPoints(w, h, rTL, rTR, rBR, rBL, segs = 12) {
    const THREE = this.THREE;
    const hw = w / 2;
    const hh = h / 2;
    const pts = [];
    const addArc = (cx, cy, r, startA, endA) => {
      for (let i = 0; i <= segs; i++) {
        const a = startA + (endA - startA) * (i / segs);
        pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
      }
    };
    addArc(hw - rBR, -hh + rBR, rBR, -Math.PI / 2, 0);
    addArc(hw - rTR, hh - rTR, rTR, 0, Math.PI / 2);
    addArc(-hw + rTL, hh - rTL, rTL, Math.PI / 2, Math.PI);
    addArc(-hw + rBL, -hh + rBL, rBL, Math.PI, Math.PI * 1.5);
    return pts;
  }

  _pointsToShape(pts) {
    const shape = new this.THREE.Shape();
    pts.forEach((p, i) => (i === 0 ? shape.moveTo(p.x, p.y) : shape.lineTo(p.x, p.y)));
    shape.closePath();
    return shape;
  }

  _pointsToHolePath(pts, offsetX = 0, offsetY = 0) {
    const path = new this.THREE.Path();
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      if (i === pts.length - 1) path.moveTo(p.x + offsetX, p.y + offsetY);
      else path.lineTo(p.x + offsetX, p.y + offsetY);
    }
    path.closePath();
    return path;
  }

  _buildLoftedOuterShell(outerW, outerH, outerR, halfDepth, bevelR) {
    const THREE = this.THREE;
    const rings = [];
    const bevelSteps = 10;

    for (let i = 0; i <= bevelSteps; i++) {
      const a = (i / bevelSteps) * (Math.PI / 2);
      const z = -halfDepth + bevelR * (1 - Math.cos(a));
      const inset = bevelR * (1 - Math.sin(a));
      rings.push({ z, inset });
    }
    const sideWallHalf = halfDepth - bevelR;
    rings.push({ z: -sideWallHalf * 0.45, inset: -0.012 });
    rings.push({ z: -0.018, inset: -0.015 });
    rings.push({ z: 0.0, inset: 0.008 });
    rings.push({ z: 0.018, inset: -0.015 });
    rings.push({ z: sideWallHalf * 0.45, inset: -0.012 });

    for (let i = 0; i <= bevelSteps; i++) {
      const a = (i / bevelSteps) * (Math.PI / 2);
      const z = (halfDepth - bevelR) + bevelR * Math.sin(a);
      const inset = bevelR * (1 - Math.cos(a));
      rings.push({ z, inset });
    }

    const segsPerCorner = 14;
    const baseCount = (segsPerCorner + 1) * 4;
    const ringPts = rings.map((r) => {
      const w = outerW - r.inset * 2;
      const h = outerH - r.inset * 2;
      const rad = Math.max(0.05, outerR - r.inset);
      return this._roundedRectPoints(w, h, rad, rad, rad, rad, segsPerCorner);
    });

    const midPts = ringPts[Math.floor(rings.length / 2)];
    const uCoords = [0];
    let totalArc = 0;
    for (let i = 1; i <= baseCount; i++) {
      const p0 = midPts[i - 1];
      const p1 = midPts[i % baseCount];
      totalArc += p0.distanceTo(p1);
      uCoords.push(totalArc);
    }

    const positions = [];
    const uvs = [];
    const indices = [];

    const cols = baseCount + 1;
    let vAccum = 0;
    for (let r = 0; r < rings.length; r++) {
      if (r > 0) {
        const dz = rings[r].z - rings[r - 1].z;
        const di = rings[r].inset - rings[r - 1].inset;
        vAccum += Math.hypot(dz, di);
      }
      const pts = ringPts[r];
      for (let c = 0; c <= baseCount; c++) {
        const pt = pts[c % baseCount];
        positions.push(pt.x, pt.y, rings[r].z);
        uvs.push(uCoords[c] * 0.25, vAccum * 0.25);
      }
    }

    for (let r = 0; r < rings.length - 1; r++) {
      for (let c = 0; c < baseCount; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const cc = d + 1;
        indices.push(a, b, d);
        indices.push(b, cc, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return this._trackGeo(geo);
  }

  _buildRecessedWell(w, h, rTL, rTR, rBR, rBL, frontZ, floorZ, lipRadius = 0.032, segs = 12) {
    const THREE = this.THREE;
    const rings = [];
    const steps = 6;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * (Math.PI / 2);
      const inset = lipRadius * (1 - Math.cos(a));
      const z = frontZ - lipRadius * Math.sin(a);
      rings.push({ z, inset });
    }
    rings.push({ z: floorZ, inset: lipRadius });

    const ringPts = rings.map((r) => this._roundedRectPoints(
      w - r.inset * 2,
      h - r.inset * 2,
      Math.max(0.02, rTL - r.inset),
      Math.max(0.02, rTR - r.inset),
      Math.max(0.02, rBR - r.inset),
      Math.max(0.02, rBL - r.inset),
      segs
    ));

    const baseCount = ringPts[0].length;
    const cols = baseCount + 1;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let r = 0; r < rings.length; r++) {
      const pts = ringPts[r];
      for (let c = 0; c <= baseCount; c++) {
        const pt = pts[c % baseCount];
        positions.push(pt.x, pt.y, rings[r].z);
        uvs.push((c / baseCount) * 2.0, r / (rings.length - 1));
      }
    }

    for (let r = 0; r < rings.length - 1; r++) {
      for (let c = 0; c < baseCount; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const cc = d + 1;
        indices.push(a, b, d);
        indices.push(b, cc, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return this._trackGeo(geo);
  }

  _applyPlanarUVs(geo, scale = 0.25, bounds = null) {
    const pos = geo.attributes.position;
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      if (bounds) {
        uv[i * 2] = (x - bounds.minX) / (bounds.maxX - bounds.minX);
        uv[i * 2 + 1] = (y - bounds.minY) / (bounds.maxY - bounds.minY);
      } else {
        uv[i * 2] = x * scale + 0.5;
        uv[i * 2 + 1] = y * scale + 0.5;
      }
    }
    geo.setAttribute('uv', new this.THREE.BufferAttribute(uv, 2));
    return geo;
  }

  _buildDeviceModel() {
    const THREE = this.THREE;
    this.deviceGroup = new THREE.Group();
    this.scene.add(this.deviceGroup);

    const W = 3.20;
    const H = 4.74;
    const R = 0.74;
    const halfD = 0.36;
    const bevelR = 0.15;

    const flatW = W - bevelR * 2;
    const flatH = H - bevelR * 2;
    const flatR = R - bevelR;

    // 1. Outer soft-touch rubber chassis
    const shellGeo = this._buildLoftedOuterShell(W, H, R, halfD, bevelR);
    this.casingMesh = new THREE.Mesh(shellGeo, this.rubberMat);
    this.deviceGroup.add(this.casingMesh);

    // 2. Back cap with physically debossed "HEALERS"
    const backPts = this._roundedRectPoints(flatW, flatH, flatR, flatR, flatR, flatR, 14);
    const backGeo = this._trackGeo(new THREE.ShapeGeometry(this._pointsToShape(backPts)));
    this._applyPlanarUVs(backGeo, 1, {
      minX: -flatW / 2,
      maxX: flatW / 2,
      minY: -flatH / 2,
      maxY: flatH / 2
    });
    const backMesh = new THREE.Mesh(backGeo, this.backRubberMat);
    backMesh.position.z = -halfD;
    backMesh.rotation.y = Math.PI;
    this.deviceGroup.add(backMesh);

    // 3. Front faceplate with 4 recessed wells
    const frontShape = this._pointsToShape(backPts);
    const screenSpec = { y: 1.23, w: 2.52, h: 1.60, rTL: 0.40, rTR: 0.40, rBR: 0.24, rBL: 0.24 };
    const sliderSpec = { y: 0.05, w: 2.52, h: 0.50, r: 0.13 };
    const secBarSpec = { y: -0.92, w: 2.52, h: 0.38, r: 0.19 };
    const mainBtnSpec = { y: -1.62, w: 2.52, h: 0.82, rTL: 0.10, rTR: 0.10, rBR: 0.40, rBL: 0.40 };

    frontShape.holes.push(this._pointsToHolePath(
      this._roundedRectPoints(screenSpec.w, screenSpec.h, screenSpec.rTL, screenSpec.rTR, screenSpec.rBR, screenSpec.rBL, 12),
      0, screenSpec.y
    ));
    frontShape.holes.push(this._pointsToHolePath(
      this._roundedRectPoints(sliderSpec.w, sliderSpec.h, sliderSpec.r, sliderSpec.r, sliderSpec.r, sliderSpec.r, 10),
      0, sliderSpec.y
    ));
    frontShape.holes.push(this._pointsToHolePath(
      this._roundedRectPoints(secBarSpec.w, secBarSpec.h, secBarSpec.r, secBarSpec.r, secBarSpec.r, secBarSpec.r, 12),
      0, secBarSpec.y
    ));
    frontShape.holes.push(this._pointsToHolePath(
      this._roundedRectPoints(mainBtnSpec.w, mainBtnSpec.h, mainBtnSpec.rTL, mainBtnSpec.rTR, mainBtnSpec.rBR, mainBtnSpec.rBL, 12),
      0, mainBtnSpec.y
    ));

    const frontFaceGeo = this._trackGeo(new THREE.ShapeGeometry(frontShape));
    this._applyPlanarUVs(frontFaceGeo, 0.25);
    const frontFaceMesh = new THREE.Mesh(frontFaceGeo, this.rubberMat);
    frontFaceMesh.position.z = halfD;
    this.deviceGroup.add(frontFaceMesh);

    // 4. Display-only embedded CRT screen (mirrors existing #crt-screen 48x30 visualizer)
    this._buildRecessedDisplay(screenSpec, halfD);

    // 5. Progress slider assembly
    this._buildProgressSlider(sliderSpec, halfD);

    // 6. Track metadata silkscreen label
    this._buildTrackMetadataLabel(halfD);

    // 7. Secondary physical controls (Shuffle | Repeat | Queue)
    this._buildSecondaryControlBar(secBarSpec, halfD);

    // 8. Primary physical controls (Previous | Play/Pause | Next)
    this._buildPrimaryPlaybackButtons(mainBtnSpec, halfD);

    // Precompute O(1) bounding box for fast pointerdown containment checks
    this._deviceBounds = new THREE.Box3().setFromObject(this.deviceGroup);

    // 9. Studio contact shadow
    this._buildStudioContactShadow();
  }

  _buildRecessedDisplay(spec, frontZ) {
    const THREE = this.THREE;
    const group = new THREE.Group();
    group.position.set(0, spec.y, 0);
    this.deviceGroup.add(group);

    const rubberLip = new THREE.Mesh(
      this._buildRecessedWell(spec.w, spec.h, spec.rTL, spec.rTR, spec.rBR, spec.rBL, frontZ, frontZ - 0.085, 0.042, 12),
      this.rubberMat
    );
    group.add(rubberLip);

    const innerW = spec.w - 0.084;
    const innerH = spec.h - 0.084;
    const innerBezel = new THREE.Mesh(
      this._buildRecessedWell(
        innerW, innerH,
        spec.rTL - 0.042, spec.rTR - 0.042, spec.rBR - 0.042, spec.rBL - 0.042,
        frontZ - 0.085, frontZ - 0.145, 0.022, 12
      ),
      this.recessMat
    );
    group.add(innerBezel);

    const dispW = innerW - 0.036;
    const dispH = innerH - 0.036;
    const dispShape = this._pointsToShape(this._roundedRectPoints(
      dispW, dispH,
      spec.rTL - 0.06, spec.rTR - 0.06, spec.rBR - 0.06, spec.rBL - 0.06,
      12
    ));
    const screenGeo = this._trackGeo(new THREE.ShapeGeometry(dispShape, 12));
    this._applyPlanarUVs(screenGeo, 1, {
      minX: -dispW / 2,
      maxX: dispW / 2,
      minY: -dispH / 2,
      maxY: dispH / 2
    });
    const pos = screenGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const nx = pos.getX(i) / (dispW / 2);
      const ny = pos.getY(i) / (dispH / 2);
      const dome = Math.max(0, 1 - (nx * nx * 0.55 + ny * ny * 0.55)) * 0.026;
      pos.setZ(i, dome);
    }
    screenGeo.computeVertexNormals();

    // Ensure valid non-empty canvas source (existing #crt-screen if provided, else blank dark fallback)
    let sourceCanvas = this.crtCanvas;
    if (!sourceCanvas || !sourceCanvas.width || !sourceCanvas.height) {
      sourceCanvas = document.createElement('canvas');
      sourceCanvas.width = 480;
      sourceCanvas.height = 300;
      const fctx = sourceCanvas.getContext('2d');
      if (fctx) {
        fctx.fillStyle = '#0a0a0f';
        fctx.fillRect(0, 0, sourceCanvas.width, sourceCanvas.height);
      }
    }

    this._lastCrtWidth = sourceCanvas.width;
    this._lastCrtHeight = sourceCanvas.height;
    this.screenTexture = this._trackTex(new THREE.CanvasTexture(sourceCanvas));
    this.screenTexture.colorSpace = THREE.SRGBColorSpace;
    this.screenTexture.generateMipmaps = false;
    this.screenTexture.minFilter = THREE.LinearFilter;
    this.screenTexture.magFilter = THREE.LinearFilter;
    this.screenTexture.anisotropy = 1;

    const screenMat = this._trackMat(this.isMobile
      ? new THREE.MeshStandardMaterial({
          map: this.screenTexture,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: this.screenTexture,
          emissiveIntensity: 0.82,
          roughness: 0.20,
          metalness: 0.04,
          envMapIntensity: 0.65
        })
      : new THREE.MeshPhysicalMaterial({
          map: this.screenTexture,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: this.screenTexture,
          emissiveIntensity: 0.82,
          roughness: 0.22,
          metalness: 0.02,
          clearcoat: 0.65,
          clearcoatRoughness: 0.18,
          envMapIntensity: 0.45
        }));

    // Display-only mesh (intentionally omitted from interactive raycast targets)
    this.screenMesh = new THREE.Mesh(screenGeo, screenMat);
    this.screenMesh.position.z = frontZ - 0.135;
    group.add(this.screenMesh);
  }

  _buildProgressSlider(spec, frontZ) {
    const THREE = this.THREE;
    const group = new THREE.Group();
    group.position.set(0, spec.y, 0);
    this.deviceGroup.add(group);
    this.sliderGroup = group;

    group.add(new THREE.Mesh(
      this._buildRecessedWell(spec.w, spec.h, spec.r, spec.r, spec.r, spec.r, frontZ, frontZ - 0.068, 0.026, 10),
      this.rubberMat
    ));

    const dockW = spec.w - 0.056;
    const dockH = spec.h - 0.056;
    const dockShape = this._pointsToShape(this._roundedRectPoints(dockW, dockH, 0.105, 0.105, 0.105, 0.105, 10));
    const dockGeo = this._trackGeo(new THREE.ExtrudeGeometry(dockShape, {
      depth: 0.032,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.010,
      bevelSegments: 4
    }));
    const dockMesh = new THREE.Mesh(dockGeo, this.sliderDockMat);
    dockMesh.position.z = frontZ - 0.072;
    group.add(dockMesh);

    const trackY = 0.078;
    const trackW = 2.18;
    const trackH = 0.105;
    this.sliderTrackBounds = { minX: -trackW / 2 + 0.045, maxX: trackW / 2 - 0.045, y: trackY };

    const grooveShape = this._pointsToShape(this._roundedRectPoints(trackW, trackH, trackH / 2, trackH / 2, trackH / 2, trackH / 2, 10));
    const grooveGeo = this._trackGeo(new THREE.ExtrudeGeometry(grooveShape, {
      depth: 0.016,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 3
    }));
    const grooveMesh = new THREE.Mesh(grooveGeo, this.recessMat);
    grooveMesh.position.set(0, trackY, frontZ - 0.038);
    group.add(grooveMesh);

    const fillH = 0.082;
    const fillGeo = this._trackGeo(new THREE.CapsuleGeometry(fillH / 2, 1.0, 8, 14));
    fillGeo.rotateZ(Math.PI / 2);
    this.sliderFillMesh = new THREE.Mesh(fillGeo, this.sliderFillMat);
    this.sliderFillMesh.position.set(0, trackY, frontZ - 0.014);
    group.add(this.sliderFillMesh);

    const thumbProfile = [
      new THREE.Vector2(0.0, -0.025),
      new THREE.Vector2(0.086, -0.025),
      new THREE.Vector2(0.088, 0.008),
      new THREE.Vector2(0.076, 0.026),
      new THREE.Vector2(0.042, 0.034),
      new THREE.Vector2(0.0, 0.036)
    ];
    const thumbGeo = this._trackGeo(new THREE.LatheGeometry(thumbProfile, 28));
    thumbGeo.rotateX(Math.PI / 2);
    this.sliderThumbMesh = new THREE.Mesh(thumbGeo, this.sliderThumbMat);
    this.sliderThumbMesh.position.set(0, trackY, frontZ - 0.005);
    group.add(this.sliderThumbMesh);

    const hitGeo = this._trackGeo(new THREE.PlaneGeometry(trackW + 0.22, 0.34));
    const hitMat = this._trackMat(new THREE.MeshBasicMaterial({ visible: false }));
    this.sliderHitMesh = new THREE.Mesh(hitGeo, hitMat);
    this.sliderHitMesh.position.set(0, trackY - 0.02, frontZ + 0.032);
    this.sliderHitMesh.userData = { interactionType: 'slider' };
    group.add(this.sliderHitMesh);

    this.timeCanvas = document.createElement('canvas');
    this.timeCanvas.width = 640;
    this.timeCanvas.height = 72;
    this.timeCtx = this.timeCanvas.getContext('2d');
    this.timeTex = this._trackTex(new THREE.CanvasTexture(this.timeCanvas));
    this.timeTex.colorSpace = THREE.SRGBColorSpace;
    this.timeTex.anisotropy = this.maxAnisotropy;

    const timeGeo = this._trackGeo(new THREE.PlaneGeometry(trackW + 0.04, 0.19));
    const timeMat = this._trackMat(new THREE.MeshBasicMaterial({
      map: this.timeTex,
      transparent: true,
      depthWrite: false
    }));
    const timeMesh = new THREE.Mesh(timeGeo, timeMat);
    timeMesh.position.set(0, -0.105, frontZ - 0.025);
    group.add(timeMesh);
  }

  _buildTrackMetadataLabel(frontZ) {
    const THREE = this.THREE;
    this.metaCanvas = document.createElement('canvas');
    this.metaCanvas.width = 768;
    this.metaCanvas.height = 192;
    this.metaCtx = this.metaCanvas.getContext('2d');
    this.metaTex = this._trackTex(new THREE.CanvasTexture(this.metaCanvas));
    this.metaTex.colorSpace = THREE.SRGBColorSpace;
    this.metaTex.anisotropy = this.maxAnisotropy;

    const metaGeo = this._trackGeo(new THREE.PlaneGeometry(2.58, 0.56));
    const metaMat = this._trackMat(new THREE.MeshStandardMaterial({
      map: this.metaTex,
      transparent: true,
      roughness: 0.78,
      metalness: 0.0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    }));
    const metaMesh = new THREE.Mesh(metaGeo, metaMat);
    metaMesh.position.set(0, -0.465, frontZ + 0.0025);
    this.deviceGroup.add(metaMesh);
  }

  _createPhysicalButton({ id, label, x, y, w, h, rTL, rTR, rBR, rBL, baseZ, heightZ, iconSize, drawIcon }) {
    const THREE = this.THREE;
    const btnGroup = new THREE.Group();
    btnGroup.position.set(x, y, baseZ);

    const shape = this._pointsToShape(this._roundedRectPoints(w, h, rTL, rTR, rBR, rBL, 10));
    const bevel = 0.022;
    const geo = this._trackGeo(new THREE.ExtrudeGeometry(shape, {
      depth: heightZ,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 5
    }));

    const mat = this._trackMat(this.buttonRubberMat.clone());
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData = { interactionType: 'button', buttonId: id };
    btnGroup.add(mesh);

    // Persistent canvas & CanvasTexture per button (reused in _refreshButtonIcon to avoid leaks)
    const iconCanvas = document.createElement('canvas');
    iconCanvas.width = 256;
    iconCanvas.height = 256;
    const iconCtx = iconCanvas.getContext('2d');
    drawIcon(iconCtx, '#ebe7df', false);
    const iconTex = this._trackTex(new THREE.CanvasTexture(iconCanvas));
    iconTex.colorSpace = THREE.SRGBColorSpace;
    iconTex.anisotropy = this.maxAnisotropy;

    const iconMat = this._trackMat(new THREE.MeshStandardMaterial({
      map: iconTex,
      transparent: true,
      roughness: 0.65,
      metalness: 0.0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    }));
    const iconMesh = new THREE.Mesh(this._trackGeo(new THREE.PlaneGeometry(iconSize, iconSize)), iconMat);
    iconMesh.position.z = heightZ + bevel + 0.0025;
    iconMesh.userData = { interactionType: 'button', buttonId: id };
    btnGroup.add(iconMesh);

    const btnRecord = {
      id,
      label,
      group: btnGroup,
      mesh,
      mat,
      iconMesh,
      iconMat,
      iconCanvas,
      iconCtx,
      iconTex,
      drawIcon,
      restZ: baseZ,
      pressTravel: 0.044,
      currentPress: 0,
      targetPress: 0,
      hovered: false,
      active: false,
      pulseTimer: null
    };

    this.interactiveButtons.push(mesh, iconMesh);
    this.buttonMap.set(id, btnRecord);
    return btnRecord;
  }

  _buildSecondaryControlBar(spec, frontZ) {
    const THREE = this.THREE;
    const barGroup = new THREE.Group();
    barGroup.position.set(0, spec.y, 0);
    this.deviceGroup.add(barGroup);

    barGroup.add(new THREE.Mesh(
      this._buildRecessedWell(spec.w, spec.h, spec.r, spec.r, spec.r, spec.r, frontZ, frontZ - 0.085, 0.024, 12),
      this.rubberMat
    ));
    const wellFloorShape = this._pointsToShape(this._roundedRectPoints(
      spec.w - 0.04, spec.h - 0.04,
      spec.r - 0.02, spec.r - 0.02, spec.r - 0.02, spec.r - 0.02, 12
    ));
    const wellFloor = new THREE.Mesh(this._trackGeo(new THREE.ShapeGeometry(wellFloorShape)), this.recessMat);
    wellFloor.position.z = frontZ - 0.084;
    barGroup.add(wellFloor);

    const segW = 0.77;
    const segH = 0.305;
    const gap = 0.036;
    const baseZ = frontZ - 0.072;
    const heightZ = 0.070;

    const drawShuffle = (ctx, color, active) => {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 15;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(52, 86);
      ctx.bezierCurveTo(106, 86, 132, 168, 190, 168);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(52, 168);
      ctx.bezierCurveTo(106, 168, 132, 86, 190, 86);
      ctx.stroke();
      const arrow = (x, y) => {
        ctx.beginPath();
        ctx.moveTo(x - 16, y - 20);
        ctx.lineTo(x + 12, y);
        ctx.lineTo(x - 16, y + 20);
        ctx.closePath();
        ctx.fill();
      };
      arrow(194, 86);
      arrow(194, 168);
      if (active) {
        ctx.beginPath();
        ctx.arc(128, 224, 10, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const drawRepeat = (ctx, color, active, mode) => {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 15;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(128, 128, 56, Math.PI * 1.05, Math.PI * 1.92);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(128, 128, 56, Math.PI * 0.05, Math.PI * 0.92);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(184, 70);
      ctx.lineTo(190, 110);
      ctx.lineTo(154, 96);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(72, 186);
      ctx.lineTo(66, 146);
      ctx.lineTo(102, 160);
      ctx.closePath();
      ctx.fill();
      if (mode === 'one') {
        ctx.font = '800 58px -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('1', 128, 131);
      } else if (active) {
        ctx.beginPath();
        ctx.arc(128, 224, 10, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const drawQueue = (ctx, color, active) => {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 15;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(58, 84); ctx.lineTo(196, 84);
      ctx.moveTo(58, 126); ctx.lineTo(148, 126);
      ctx.moveTo(58, 168); ctx.lineTo(132, 168);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(156, 134);
      ctx.lineTo(204, 160);
      ctx.lineTo(156, 186);
      ctx.closePath();
      ctx.fill();
      if (active) {
        ctx.beginPath();
        ctx.arc(128, 224, 10, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const bShuffle = this._createPhysicalButton({
      id: 'shuffle', label: 'Shuffle',
      x: -(segW + gap), y: 0, w: segW, h: segH,
      rTL: 0.15, rTR: 0.025, rBR: 0.025, rBL: 0.15,
      baseZ, heightZ, iconSize: 0.24, drawIcon: drawShuffle
    });
    const bRepeat = this._createPhysicalButton({
      id: 'repeat', label: 'Repeat',
      x: 0, y: 0, w: segW, h: segH,
      rTL: 0.025, rTR: 0.025, rBR: 0.025, rBL: 0.025,
      baseZ, heightZ, iconSize: 0.24, drawIcon: drawRepeat
    });
    const bQueue = this._createPhysicalButton({
      id: 'queue', label: 'Queue',
      x: segW + gap, y: 0, w: segW, h: segH,
      rTL: 0.025, rTR: 0.15, rBR: 0.15, rBL: 0.025,
      baseZ, heightZ, iconSize: 0.24, drawIcon: drawQueue
    });

    barGroup.add(bShuffle.group, bRepeat.group, bQueue.group);
  }

  _buildPrimaryPlaybackButtons(spec, frontZ) {
    const THREE = this.THREE;
    const clusterGroup = new THREE.Group();
    clusterGroup.position.set(0, spec.y, 0);
    this.deviceGroup.add(clusterGroup);

    clusterGroup.add(new THREE.Mesh(
      this._buildRecessedWell(spec.w, spec.h, spec.rTL, spec.rTR, spec.rBR, spec.rBL, frontZ, frontZ - 0.092, 0.024, 12),
      this.rubberMat
    ));
    const wellFloorShape = this._pointsToShape(this._roundedRectPoints(
      spec.w - 0.04, spec.h - 0.04,
      spec.rTL - 0.02, spec.rTR - 0.02, spec.rBR - 0.02, spec.rBL - 0.02, 12
    ));
    const wellFloor = new THREE.Mesh(this._trackGeo(new THREE.ShapeGeometry(wellFloorShape)), this.recessMat);
    wellFloor.position.z = frontZ - 0.090;
    clusterGroup.add(wellFloor);

    const sideW = 0.76;
    const midW = 0.78;
    const btnH = 0.725;
    const gap = 0.044;
    const baseZ = frontZ - 0.075;
    const heightZ = 0.088;

    const drawPrev = (ctx, color) => {
      ctx.fillStyle = color;
      roundRectPath(ctx, 64, 70, 24, 116, 6);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(94, 128);
      ctx.lineTo(186, 72);
      ctx.lineTo(186, 184);
      ctx.closePath();
      ctx.fill();
    };

    const drawPlayPause = (ctx, color, isPlaying) => {
      ctx.fillStyle = color;
      if (isPlaying) {
        roundRectPath(ctx, 78, 66, 32, 124, 10);
        ctx.fill();
        roundRectPath(ctx, 146, 66, 32, 124, 10);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(86, 66);
        ctx.lineTo(192, 128);
        ctx.lineTo(86, 190);
        ctx.closePath();
        ctx.fill();
      }
    };

    const drawNext = (ctx, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(162, 128);
      ctx.lineTo(70, 72);
      ctx.lineTo(70, 184);
      ctx.closePath();
      ctx.fill();
      roundRectPath(ctx, 168, 70, 24, 116, 6);
      ctx.fill();
    };

    const bPrev = this._createPhysicalButton({
      id: 'prev', label: 'Previous',
      x: -(midW / 2 + gap + sideW / 2), y: 0, w: sideW, h: btnH,
      rTL: 0.065, rTR: 0.055, rBR: 0.055, rBL: 0.34,
      baseZ, heightZ, iconSize: 0.36, drawIcon: drawPrev
    });
    const bPlay = this._createPhysicalButton({
      id: 'playPause', label: 'Play / Pause',
      x: 0, y: 0, w: midW, h: btnH,
      rTL: 0.055, rTR: 0.055, rBR: 0.055, rBL: 0.055,
      baseZ, heightZ, iconSize: 0.38, drawIcon: drawPlayPause
    });
    const bNext = this._createPhysicalButton({
      id: 'next', label: 'Next',
      x: midW / 2 + gap + sideW / 2, y: 0, w: sideW, h: btnH,
      rTL: 0.055, rTR: 0.065, rBR: 0.34, rBL: 0.055,
      baseZ, heightZ, iconSize: 0.36, drawIcon: drawNext
    });

    clusterGroup.add(bPrev.group, bPlay.group, bNext.group);
  }

  _buildStudioContactShadow() {
    const THREE = this.THREE;
    const sc = document.createElement('canvas');
    sc.width = 256;
    sc.height = 256;
    const ctx = sc.getContext('2d');
    const g = ctx.createRadialGradient(128, 128, 14, 128, 128, 124);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.24)');
    g.addColorStop(0.45, 'rgba(0, 0, 0, 0.10)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);

    const tex = this._trackTex(new THREE.CanvasTexture(sc));
    const shadowGeo = this._trackGeo(new THREE.PlaneGeometry(4.4, 2.2));
    const shadowMat = this._trackMat(new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 1,
      depthWrite: false
    }));
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -2.62;
    this.contactShadowMesh = shadowMesh;
    this.contactShadowMat = shadowMat;
    this.contactShadowBaseOpacity = 1;
    this.scene.add(shadowMesh);
  }

  _getDropHeight() {
    const home = this._getResponsiveHomePos();
    return computeOffscreenDropHeight({
      cameraY: home.y,
      cameraDist: home.z,
      fovDeg: this.camera?.fov || 32,
      bottomExtent: 2.37,
      depthExtent: 0.4,
      margin: 0.65
    });
  }

  _applyDropPose(dropState) {
    if (!dropState || !this.deviceGroup) return;
    this.deviceGroup.position.y = dropState.y;
    this.deviceGroup.rotation.x = dropState.rotX;
    this.deviceGroup.rotation.z = dropState.rotZ;
    this.deviceGroup.updateMatrixWorld?.(true);
    if (this.contactShadowMesh) {
      this.contactShadowMesh.scale.set(dropState.shadowScale, dropState.shadowScale, 1);
    }
    if (this.contactShadowMat) {
      this.contactShadowMat.opacity = this.contactShadowBaseOpacity * dropState.shadowOpacityFactor;
    }
  }

  _initDropAnimation() {
    this._dropAnim = createDropBounceController({
      dropHeight: this._getDropHeight(),
      preDropRatio: 0.25,
      primaryDuration: 0.42,
      targetBounceHeight: 0.48,
      minRestitution: 0.21,
      maxRestitution: 0.27,
      maxBounces: 2,
      minApex: 0.015,
      initialTiltX: -0.042,
      initialTiltZ: 0.028,
      halfWidth: 1.6,
      halfDepth: 0.36
    });
    this._applyDropPose(this._dropAnim.getState());
  }

  _getTouchRotateSpeed() {
    const w = this.container?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 390);
    const h = this.container?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 844);
    const aspect = w / Math.max(1, h);
    // OrbitControls normalizes touch rotation by clientHeight; scale up on portrait/narrow viewports so thumb sweeps feel natural
    return aspect < 1 ? Math.min(1.5, Math.max(1.1, 0.95 / Math.max(0.55, aspect))) : 1.1;
  }

  _getRotateSpeed(pointerType) {
    return pointerType === 'touch' ? this._getTouchRotateSpeed() : 0.72;
  }

  _initControlsAndEvents() {
    const THREE = this.THREE;
    this.controls = new this.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = this.isMobile ? 0.19 : 0.16;
    this.controls.enablePan = false;
    this.controls.enableZoom = true;
    this.controls.rotateSpeed = this._getRotateSpeed(this._lastPointerType);
    this.controls.zoomSpeed = this.isMobile ? 1.0 : 0.85;
    this.controls.minDistance = 4.6;
    this.controls.maxDistance = 12.2;
    this.controls.minPolarAngle = 0.16;
    this.controls.maxPolarAngle = Math.PI - 0.16;
    this.controls.target.set(0, 0, 0);
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_ROTATE
    };

    const dom = this.renderer.domElement;

    const releasePointer = (pointerId) => {
      if (pointerId !== null && pointerId !== undefined) {
        try {
          if (dom.hasPointerCapture?.(pointerId)) {
            dom.releasePointerCapture(pointerId);
          }
        } catch (err) {}
      }
    };

    this._onPointerDown = (e) => {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;

      const pointerType = e.pointerType || (this.isMobile ? 'touch' : 'mouse');
      this._lastPointerType = pointerType;
      if (this.controls) {
        this.controls.rotateSpeed = this._getRotateSpeed(pointerType);
        this.controls.zoomSpeed = pointerType === 'touch' ? 1.0 : 0.85;
      }

      // Multi-touch (e.g. pinch zoom): cancel any in-flight single-finger button/slider gesture
      if (e.isPrimary === false) {
        if (this.activePressedButton) {
          this.activePressedButton.targetPress = 0;
          this.activePressedButton = null;
        }
        if (this.isDraggingSlider) {
          this.isDraggingSlider = false;
          this.callbacks.onSeekCancel?.();
        }
        releasePointer(this.activePointerId);
        this.activePointerId = null;
        this.controls.enabled = true;
        this.container.classList.remove('is-slider-hover', 'is-dragging');
        return;
      }

      this.cameraAnim = null;
      this.activePointerId = e.pointerId;
      this._downCoords = { x: e.clientX, y: e.clientY };
      this._updatePointerNDC(e);

      const markDeviceInteraction = () => {
        if (this.container?.dataset) {
          this.container.dataset.suppressOutsideCloseUntil = String(performance.now() + 300);
        }
      };

      // 1. Progress slider zone
      const sliderHit = this._raycastTargets([this.sliderHitMesh]);
      if (sliderHit) {
        markDeviceInteraction();
        this.isDraggingSlider = true;
        this.controls.enabled = false;
        this.container.classList.add('is-slider-hover');
        dom.setPointerCapture?.(e.pointerId);
        this._previewSeekFromRay(e);
        return;
      }

      // 2. Physical 3D buttons (prevent OrbitControls rotation during press)
      const btnHit = this._raycastTargets(this.interactiveButtons);
      if (btnHit) {
        const btnId = btnHit.object.userData.buttonId;
        const btn = this.buttonMap.get(btnId);
        if (btn) {
          markDeviceInteraction();
          this.activePressedButton = btn;
          btn.targetPress = 1;
          this.controls.enabled = false;
          dom.setPointerCapture?.(e.pointerId);
          return;
        }
      }

      // 3. Body / Screen / Background: allow OrbitControls rotation (screen is display-only)
      this.raycaster.setFromCamera(this.pointer, this.camera);
      if (this._deviceBounds && this.raycaster.ray.intersectsBox(this._deviceBounds)) {
        markDeviceInteraction();
      }
      this.container.classList.add('is-dragging');
    };

    this._onPointerMove = (e) => {
      if (this.isDraggingSlider) {
        if (e.pointerId !== this.activePointerId) return;
        this._updatePointerNDC(e);
        this._previewSeekFromRay(e);
        return;
      }

      if (this.activePressedButton) {
        if (e.pointerId !== this.activePointerId) return;
        this._updatePointerNDC(e);
        const btnHit = this._raycastTargets(this.interactiveButtons);
        const stillOver = btnHit && btnHit.object.userData.buttonId === this.activePressedButton.id;
        this.activePressedButton.targetPress = stillOver ? 1 : 0;
        return;
      }

      if (e.pointerType === 'mouse') {
        this._updatePointerNDC(e);
        const sliderHit = this._raycastTargets([this.sliderHitMesh]);
        const btnHit = !sliderHit ? this._raycastTargets(this.interactiveButtons) : null;

        this.container.classList.toggle('is-slider-hover', !!sliderHit);
        this.container.classList.toggle('is-interactive-hover', !!btnHit);

        const hoverId = btnHit ? btnHit.object.userData.buttonId : null;
        this.buttonMap.forEach((b, id) => {
          b.hovered = (id === hoverId);
        });
      }
    };

    this._onPointerUp = (e) => {
      const markDeviceInteraction = () => {
        if (this.container?.dataset) {
          this.container.dataset.suppressOutsideCloseUntil = String(performance.now() + 300);
        }
      };

      if (this.isDraggingSlider && e.pointerId === this.activePointerId) {
        markDeviceInteraction();
        this._updatePointerNDC(e);
        this._previewSeekFromRay(e);
        const commitSeconds = this.lastDragRatio * (this.state.duration || 0);
        this.isDraggingSlider = false;
        this._downCoords = null;
        this.activePointerId = null;
        this.controls.enabled = true;
        this.container.classList.remove('is-slider-hover');
        releasePointer(e.pointerId);
        this.callbacks.onSeekCommit?.(commitSeconds);
        return;
      }

      if (this.activePressedButton && e.pointerId === this.activePointerId) {
        markDeviceInteraction();
        const btn = this.activePressedButton;
        this._updatePointerNDC(e);
        const btnHit = this._raycastTargets(this.interactiveButtons);
        const fired = btnHit && btnHit.object.userData.buttonId === btn.id;
        btn.targetPress = 0;
        this.activePressedButton = null;
        this._downCoords = null;
        this.activePointerId = null;
        this.controls.enabled = true;
        releasePointer(e.pointerId);
        if (fired) this._dispatchButtonAction(btn.id);
        return;
      }

      if (e.pointerId === this.activePointerId) {
        if (this._downCoords && Math.hypot(e.clientX - this._downCoords.x, e.clientY - this._downCoords.y) > 5) {
          markDeviceInteraction();
        }
        this._downCoords = null;
        this.activePointerId = null;
      }
      this.container.classList.remove('is-dragging');
    };

    this._onPointerCancel = (e) => {
      if (this.isDraggingSlider) {
        this.isDraggingSlider = false;
        this.container.classList.remove('is-slider-hover');
        this.callbacks.onSeekCancel?.();
      }
      if (this.activePressedButton) {
        this.activePressedButton.targetPress = 0;
        this.activePressedButton = null;
      }
      this.activePointerId = null;
      this.controls.enabled = true;
      this.container.classList.remove('is-dragging');
      releasePointer(e.pointerId);
    };

    this._onDblClick = (e) => {
      this._updatePointerNDC(e);
      const hitInteractive = this._raycastTargets([this.sliderHitMesh, ...this.interactiveButtons]);
      if (!hitInteractive) this.resetCamera();
    };

    dom.addEventListener('pointerdown', this._onPointerDown, { capture: true });
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerCancel);
    dom.addEventListener('dblclick', this._onDblClick);
    window.addEventListener('resize', this._boundResize);
    document.addEventListener('visibilitychange', this._boundVisibility);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this._boundResize);
      this.resizeObserver.observe(this.container);
    }

    if (this.motionMql) {
      if (this.motionMql.addEventListener) {
        this.motionMql.addEventListener('change', this._boundMotionChange);
      } else if (this.motionMql.addListener) {
        this.motionMql.addListener(this._boundMotionChange);
      }
    }
  }

  _updatePointerNDC(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    this.pointer.x = ((e.clientX - rect.left) / w) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / h) * 2 + 1;
  }

  _raycastTargets(targets) {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(targets, false);
    return hits.length > 0 ? hits[0] : null;
  }

  _previewSeekFromRay(e) {
    this._updatePointerNDC(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);

    this._scratchNormal.set(0, 0, 1).applyQuaternion(this.deviceGroup.quaternion);
    this._scratchPlanePoint.set(0, 0, 0.36).applyMatrix4(this.deviceGroup.matrixWorld);
    this.sliderDragPlane.setFromNormalAndCoplanarPoint(this._scratchNormal, this._scratchPlanePoint);

    if (this.raycaster.ray.intersectPlane(this.sliderDragPlane, this.sliderIntersect)) {
      const localPt = this.sliderGroup.worldToLocal(this.sliderIntersect.clone());
      const { minX, maxX } = this.sliderTrackBounds;
      const ratio = Math.max(0, Math.min(1, (localPt.x - minX) / (maxX - minX)));
      this.lastDragRatio = ratio;
      this._updateSliderVisual(ratio);
      const previewSec = ratio * (this.state.duration || 0);
      this._updateTimeLabels(previewSec, this.state.duration || 0);
      this.callbacks.onSeekPreview?.(previewSec);
    }
  }

  _dispatchButtonAction(id) {
    switch (id) {
      case 'playPause': this.callbacks.onPlayPause?.(); break;
      case 'prev': this.callbacks.onPrevious?.(); break;
      case 'next': this.callbacks.onNext?.(); break;
      case 'shuffle': this.callbacks.onShuffleToggle?.(); break;
      case 'repeat': this.callbacks.onRepeatToggle?.(); break;
      case 'queue': this.callbacks.onQueueOpen?.(); break;
    }
  }

  triggerButtonFeedback(id) {
    const btn = this.buttonMap.get(id);
    if (!btn) return;
    clearTimeout(btn.pulseTimer);
    btn.targetPress = 1;
    btn.pulseTimer = setTimeout(() => {
      btn.targetPress = 0;
    }, 135);
  }

  animateCameraTo(targetPos, durationMs = 520) {
    if (this.state.reducedMotion) {
      this.camera.position.copy(targetPos);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
      return;
    }
    this.cameraAnim = {
      startPos: this.camera.position.clone(),
      endPos: targetPos.clone(),
      startTime: performance.now(),
      duration: durationMs
    };
  }

  resetCamera() {
    this.animateCameraTo(this._getResponsiveHomePos(), 500);
  }

  flipToBackside() {
    const isViewingBack = this.camera.position.z < 0;
    const home = this._getResponsiveHomePos();
    if (isViewingBack) {
      this.animateCameraTo(home, 620);
    } else {
      this.animateCameraTo(new this.THREE.Vector3(-1.1, 0.35, -home.z), 680);
    }
  }

  zoomBy(factor) {
    if (!this.camera || !this.controls) return;
    const dir = this.camera.position.clone().sub(this.controls.target);
    const dist = dir.length();
    const targetDist = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, dist * factor));
    dir.setLength(targetDist);
    this.animateCameraTo(this.controls.target.clone().add(dir), 240);
  }

  _getResponsiveHomePos() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const aspect = w / Math.max(1, h);
    const fovRad = this.THREE.MathUtils.degToRad(32);
    const tanHalfFov = Math.tan(fovRad / 2);

    // Reserve vertical breathing room so the bottom studio HUD never overlaps the 3D casing
    const heightFill = h < 700 ? 0.72 : 0.82;
    const distForHeight = (4.74 / heightFill) / (2 * tanHalfFov);
    const distForWidth = (3.20 / 0.78) / (2 * tanHalfFov * Math.max(0.35, aspect));
    const dist = Math.max(8.8, distForHeight, distForWidth);
    return new this.THREE.Vector3(0, 0.04, dist);
  }

  resize() {
    if (this.disposed || !this.renderer || !this.camera) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (w <= 0 || h <= 0) return;

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);

    if (this.controls && this._lastPointerType === 'touch') {
      this.controls.rotateSpeed = this._getTouchRotateSpeed();
    }

    if (!this.cameraAnim) {
      const home = this._getResponsiveHomePos();
      if (Math.abs(this.camera.position.x) < 0.05 && this.camera.position.z > 0) {
        this.camera.position.z = home.z;
      }
    }

    if (this._dropAnim?.isAtStart()) {
      this._applyDropPose(this._dropAnim.recalibrateHeight(this._getDropHeight()));
    }
  }

  setState(nextState) {
    const prev = this.state;
    const nextTrack = nextState?.track ? { ...prev.track, ...nextState.track } : prev.track;
    this.state = { ...prev, ...nextState, track: nextTrack };
    if (this.disposed) return;

    if (this.state.reducedMotion && this._dropAnim?.getState().active) {
      this._applyDropPose(this._dropAnim.settle());
    }

    const ratio = this.state.duration > 0 ? this.state.currentTime / this.state.duration : 0;
    if (!this.isDraggingSlider) {
      this._updateSliderVisual(Math.max(0, Math.min(1, ratio)));
      this._updateTimeLabels(this.state.currentTime, this.state.duration);
    }

    if (prev.track.title !== this.state.track.title ||
        prev.track.artist !== this.state.track.artist ||
        !this._metaDrawn) {
      this._updateTrackMetadata(this.state.track.title, this.state.track.artist);
      this._metaDrawn = true;
    }

    if (prev.isPlaying !== this.state.isPlaying || !this._iconsInitialized) {
      this._refreshButtonIcon('playPause', this.state.isPlaying);
    }
    if (prev.shuffle !== this.state.shuffle || !this._iconsInitialized) {
      this._refreshButtonIcon('shuffle', this.state.shuffle);
    }
    if (prev.repeat !== this.state.repeat || !this._iconsInitialized) {
      this._refreshButtonIcon('repeat', this.state.repeat !== 'off', this.state.repeat);
    }
    if (prev.queueOpen !== this.state.queueOpen || !this._iconsInitialized) {
      this._refreshButtonIcon('queue', this.state.queueOpen);
    }
    this._iconsInitialized = true;

    if (this.screenTexture && this.state.reducedMotion) {
      this.screenTexture.needsUpdate = true;
    }
  }

  _refreshButtonIcon(id, activeFlag, extraArg) {
    const btn = this.buttonMap.get(id);
    if (!btn) return;
    const ctx = btn.iconCtx;
    ctx.clearRect(0, 0, btn.iconCanvas.width, btn.iconCanvas.height);
    const color = (id === 'playPause') ? '#ebe7df' : (activeFlag ? '#f7cf97' : '#ebe7df');
    btn.drawIcon(ctx, color, activeFlag, extraArg);
    btn.iconTex.needsUpdate = true;
    btn.active = (id !== 'playPause') && !!activeFlag;
  }

  _updateSliderVisual(ratio) {
    const { minX, maxX } = this.sliderTrackBounds;
    const clamped = Math.max(0, Math.min(1, ratio));
    const thumbX = minX + (maxX - minX) * clamped;
    this.sliderThumbMesh.position.x = thumbX;

    const fillLen = Math.max(0.01, thumbX - minX);
    this.sliderFillMesh.scale.set(fillLen, 1, 1);
    this.sliderFillMesh.position.x = minX + fillLen * 0.5;
    this.sliderFillMesh.visible = clamped > 0.004;
  }

  _updateTimeLabels(currentSec, durationSec) {
    const key = `${Math.floor(currentSec || 0)}_${Math.floor(durationSec || 0)}`;
    if (this._lastTimeKey === key) return;
    this._lastTimeKey = key;

    const ctx = this.timeCtx;
    ctx.clearRect(0, 0, 640, 72);
    ctx.fillStyle = '#8b8b91';
    ctx.font = '500 32px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(formatTime(currentSec), 4, 38);
    ctx.textAlign = 'right';
    ctx.fillText(formatTime(durationSec), 636, 38);
    this.timeTex.needsUpdate = true;
  }

  _updateTrackMetadata(title, artist) {
    const safeTitle = title || 'Untitled';
    const safeArtist = artist || 'Unknown Artist';
    const ctx = this.metaCtx;
    ctx.clearRect(0, 0, 768, 192);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#f2efe9';
    ctx.font = '700 62px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif';
    const displayTitle = safeTitle.length > 22 ? safeTitle.slice(0, 21) + '…' : safeTitle;
    ctx.fillText(displayTitle, 384, 68);

    ctx.fillStyle = '#8b8b91';
    ctx.font = '500 44px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif';
    const displayArtist = safeArtist.length > 28 ? safeArtist.slice(0, 27) + '…' : safeArtist;
    ctx.fillText(displayArtist, 384, 134);

    this.metaTex.needsUpdate = true;
  }

  _loop() {
    if (this.disposed || !this.isPageVisible) {
      this.rafId = null;
      return;
    }
    this.rafId = requestAnimationFrame(() => this._loop());

    const now = performance.now();
    const isFirstFrame = !this._lastLoopTime;
    const dt = isFirstFrame ? (1 / 60) : Math.min(0.05, Math.max(0.001, (now - this._lastLoopTime) / 1000));
    this._lastLoopTime = now;

    if (this._dropAnim && this._dropAnim.getState().active) {
      const dropDt = isFirstFrame ? 0 : Math.min(dt, 0.033);
      this._applyDropPose(this._dropAnim.step(dropDt, this.state.reducedMotion));
    }

    if (this.cameraAnim) {
      const t = Math.min(1, (now - this.cameraAnim.startTime) / this.cameraAnim.duration);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this._scratchStartSph.setFromVector3(this.cameraAnim.startPos);
      this._scratchEndSph.setFromVector3(this.cameraAnim.endPos);
      let dTheta = this._scratchEndSph.theta - this._scratchStartSph.theta;
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      this._scratchCurSph.set(
        this.THREE.MathUtils.lerp(this._scratchStartSph.radius, this._scratchEndSph.radius, e),
        this.THREE.MathUtils.lerp(this._scratchStartSph.phi, this._scratchEndSph.phi, e),
        this._scratchStartSph.theta + dTheta * e
      );
      this.camera.position.setFromSpherical(this._scratchCurSph);
      this.controls.target.lerp(this._scratchOrigin, e);
      if (t >= 1) this.cameraAnim = null;
    }

    if (this.controls.enableDamping) {
      const dampingRate = (this._lastPointerType === 'touch' || this.isMobile) ? 13.0 : 10.5;
      this.controls.dampingFactor = 1 - Math.exp(-dampingRate * dt);
    }

    this.controls.update();

    const lerpRate = this.state.reducedMotion ? 1.0 : (1 - Math.exp(-22 * dt));
    this.buttonMap.forEach((btn) => {
      btn.currentPress += (btn.targetPress - btn.currentPress) * lerpRate;
      if (Math.abs(btn.targetPress - btn.currentPress) < 0.002) {
        btn.currentPress = btn.targetPress;
      }
      btn.group.position.z = btn.restZ - btn.currentPress * btn.pressTravel;

      const baseCol = btn.hovered ? 0x242428 : (btn.active ? 0x222226 : 0x1c1c1e);
      const pressedCol = 0x141416;
      btn.mat.color.setHex(btn.currentPress > 0.35 ? pressedCol : baseCol);
    });

    // Mirror existing #crt-screen 48x30 visualizer onto the 3D screen at ~30fps
    if (this.screenMesh && this.crtCanvas && this.crtCanvas.width > 0 && this.crtCanvas.height > 0) {
      // Recreate CanvasTexture if #crt-screen backing resolution changed (e.g. after 2D <-> 3D toggle)
      // because WebGL2 texStorage2D allocates immutable texture dimensions on first upload.
      if (this.crtCanvas.width !== this._lastCrtWidth || this.crtCanvas.height !== this._lastCrtHeight) {
        const oldTex = this.screenTexture;
        const newTex = new this.THREE.CanvasTexture(this.crtCanvas);
        newTex.colorSpace = this.THREE.SRGBColorSpace;
        newTex.generateMipmaps = false;
        newTex.minFilter = this.THREE.LinearFilter;
        newTex.magFilter = this.THREE.LinearFilter;
        newTex.anisotropy = 1;
        this.screenTexture = newTex;
        this._lastCrtWidth = this.crtCanvas.width;
        this._lastCrtHeight = this.crtCanvas.height;

        const mat = this.screenMesh.material;
        mat.map = newTex;
        mat.emissiveMap = newTex;
        mat.needsUpdate = true;

        const idx = this.disposables.textures.indexOf(oldTex);
        if (idx !== -1) this.disposables.textures[idx] = newTex;
        else this._trackTex(newTex);
        oldTex?.dispose();
        this.lastScreenUpload = now;
      } else if (this.initialScreenUploads < 3 || (!this.state.reducedMotion && now - this.lastScreenUpload >= ((this.isMobile && this.activePointerId !== null) ? 48 : 32))) {
        this.screenTexture.needsUpdate = true;
        this.lastScreenUpload = now;
        if (this.initialScreenUploads < 3) this.initialScreenUploads++;
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.buttonMap.forEach((btn) => clearTimeout(btn.pulseTimer));

    const dom = this.renderer?.domElement;
    if (dom) {
      dom.removeEventListener('pointerdown', this._onPointerDown, { capture: true });
      dom.removeEventListener('dblclick', this._onDblClick);
      dom.removeEventListener('webglcontextlost', this._boundContextLost);
    }
    window?.removeEventListener?.('pointermove', this._onPointerMove);
    window?.removeEventListener?.('pointerup', this._onPointerUp);
    window?.removeEventListener?.('pointercancel', this._onPointerCancel);
    window?.removeEventListener?.('resize', this._boundResize);
    document?.removeEventListener?.('visibilitychange', this._boundVisibility);

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.motionMql) {
      if (this.motionMql.removeEventListener) {
        this.motionMql.removeEventListener('change', this._boundMotionChange);
      } else if (this.motionMql.removeListener) {
        this.motionMql.removeListener(this._boundMotionChange);
      }
    }

    this.controls?.dispose();
    this._dropAnim = null;
    this.contactShadowMesh = null;
    this.contactShadowMat = null;
    this.disposables.geometries.forEach((g) => g.dispose());
    this.disposables.materials.forEach((m) => m.dispose());
    this.disposables.textures.forEach((t) => t.dispose());
    this.disposables.renderTargets.forEach((rt) => rt.dispose());
    this.disposables.geometries.length = 0;
    this.disposables.materials.length = 0;
    this.disposables.textures.length = 0;
    this.disposables.renderTargets.length = 0;

    if (this.scene) this.scene.environment = null;
    this.renderer?.dispose();
    if (this.container) {
      this.container.innerHTML = '';
      this.container.classList.remove('is-dragging', 'is-interactive-hover', 'is-slider-hover');
    }
  }
}

const MODE_STORAGE_KEY = 'healers_player_mode';
const FAILURE_CATEGORIES = new Set([
  'webgl_unavailable',
  'dependency_load_failed',
  'retro_load_failed',
  'the_one_load_failed',
  'component_init_failed'
]);

export function normalizePlayerMode(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (val === '2d' || val === 'basic') return '2d';
  if (val === '3d' || val === 'black') return '3d';
  if (val === 'retro' || val === 'retro-console' || val === 'retro_console') return 'retro';
  if (val === 'the-one' || val === 'the_one' || val === 'the one' || val === 'one') return 'the-one';
  return null;
}

function readPreferredMode() {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramMode = normalizePlayerMode(params.get('mode'));
    if (paramMode) return paramMode;
  } catch (err) {}
  try {
    const stored = normalizePlayerMode(localStorage.getItem(MODE_STORAGE_KEY));
    if (stored) return stored;
  } catch (err) {}
  return 'retro';
}

function savePreferredMode(mode) {
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch (err) {}
}

function classify3DFailure(err, defaultCategory = 'component_init_failed') {
  const explicit = err?.failureCategory || err?.code;
  if (FAILURE_CATEGORIES.has(explicit)) return explicit;
  const msg = String(err?.message || err || '');
  if (/webgl\s+(?:unavailable|context\s+lost|not\s+supported)|error\s+creating\s+webgl\s+context/i.test(msg)) {
    return 'webgl_unavailable';
  }
  return FAILURE_CATEGORIES.has(defaultCategory) ? defaultCategory : 'component_init_failed';
}

export async function createHealers3DHost({
  loadThree = async () => {
    const [THREE, { OrbitControls }] = await Promise.all([
      import('three'),
      import('three/addons/controls/OrbitControls.js')
    ]);
    return { THREE, OrbitControls };
  },
  loadRetroConsole = async () => import('./healers-console.js'),
  loadTheOnePlayer = async () => import('./healers-the-one.js')
} = {}) {
  const hostEl = document.getElementById('canvas-host');
  const crtCanvas = document.getElementById('crt-screen');
  const stageEl = document.getElementById('player-3d-stage');
  const theOneStageEl = document.getElementById('player-the-one-stage');
  const theOneHostEl = document.getElementById('the-one-host');
  const hudNowPlaying = document.getElementById('hud-now-playing');
  const hudNowTitle = document.getElementById('hud-now-title');
  const hudNowArtist = document.getElementById('hud-now-artist');
  const btnReset = document.getElementById('btn-reset-view');
  const btnFlip = document.getElementById('btn-inspect-back');
  const btnZoomIn = document.getElementById('btn-zoom-in');
  const btnZoomOut = document.getElementById('btn-zoom-out');
  const liveRegion = document.getElementById('a11y-live');
  const bridge = window.HealersPlayer;

  if (!hostEl || !bridge) return null;

  let activeInstance = null;
  let activeVariant = null;
  let unsubscribe = null;
  let currentMode = '2d';
  let desiredMode = readPreferredMode();
  let last3DMode = desiredMode === '3d' ? '3d' : 'retro';
  let is3DActive = false;
  let webglFailed = false;
  let failureInfo = { category: null, message: null, retryable: true };
  let lastThreeDeps = null;
  let lastRetroConsoleCtor = null;
  let lastTheOnePlayerCtor = null;
  let switchToken = 0;
  let isTransitioning = false;
  let initialized = false;
  let destroyed = false;
  let lastHudTitle = null;
  let lastHudArtist = null;
  const droppedModes = new Set();

  const announce = (msg) => {
    if (liveRegion) liveRegion.textContent = msg;
  };

  const modeToVariant = (mode) => {
    if (mode === 'retro') return 'retro';
    if (mode === '3d') return 'black';
    if (mode === 'the-one') return 'the-one';
    return null;
  };

  const applyVariantAttributes = (mode) => {
    const variant = modeToVariant(mode);
    const threeActive = mode === '3d' || mode === 'retro';
    const theOneActive = mode === 'the-one';
    if (threeActive) {
      document.body.classList?.add?.('is-3d-active');
    } else {
      document.body.classList?.remove?.('is-3d-active');
    }
    if (theOneActive) {
      document.body.classList?.add?.('is-the-one-active');
    } else {
      document.body.classList?.remove?.('is-the-one-active');
    }
    if (document.body.dataset) {
      if (variant) document.body.dataset.playerVariant = variant;
      else delete document.body.dataset.playerVariant;
    }
    if (stageEl) {
      if (threeActive && variant) {
        stageEl.setAttribute?.('data-player-variant', variant);
      } else {
        stageEl.removeAttribute?.('data-player-variant');
        if (stageEl.dataset) delete stageEl.dataset.playerVariant;
      }
      stageEl.setAttribute?.('aria-hidden', threeActive ? 'false' : 'true');
    }
    if (theOneStageEl) {
      if (theOneActive) {
        theOneStageEl.setAttribute?.('data-player-variant', 'the-one');
      } else {
        theOneStageEl.removeAttribute?.('data-player-variant');
        if (theOneStageEl.dataset) delete theOneStageEl.dataset.playerVariant;
      }
      theOneStageEl.setAttribute?.('aria-hidden', theOneActive ? 'false' : 'true');
    }
    if (hudNowPlaying) {
      hudNowPlaying.setAttribute?.('aria-hidden', mode === 'retro' ? 'false' : 'true');
    }
  };

  const updateHudMetadata = (snapshot, force = false) => {
    if (!hudNowTitle && !hudNowArtist) return;
    if (!force && currentMode !== 'retro' && activeVariant !== 'retro') return;
    const nextTitle = snapshot?.track?.title || 'No Song Loaded';
    const nextArtist = snapshot?.track?.artist || 'Ready to play';
    if (hudNowTitle && (force || nextTitle !== lastHudTitle)) {
      hudNowTitle.textContent = nextTitle;
      lastHudTitle = nextTitle;
    }
    if (hudNowArtist && (force || nextArtist !== lastHudArtist)) {
      hudNowArtist.textContent = nextArtist;
      lastHudArtist = nextArtist;
    }
  };

  const resolveScrollableListTarget = () => {
    const panelEl = document.getElementById('device-panel');
    if (!panelEl || !panelEl.classList?.contains('is-open')) return null;

    const queueEl = document.getElementById('queue-container');
    if (queueEl && !queueEl.classList?.contains('hidden')) {
      return queueEl;
    }

    const tabSongs = document.getElementById('tab-songs');
    const songsOverlay = document.getElementById('songs-overlay');
    const isSongsTabSelected = tabSongs ? tabSongs.getAttribute?.('aria-selected') === 'true' : true;
    if (songsOverlay && !songsOverlay.classList?.contains('hidden') && isSongsTabSelected) {
      const listContainer =
        songsOverlay.querySelector?.('.songs-list-container') ||
        document.querySelector?.('.songs-list-container');
      if (listContainer && (listContainer.scrollHeight || 0) > (listContainer.clientHeight || 0)) {
        return listContainer;
      }
      if ((songsOverlay.scrollHeight || 0) > (songsOverlay.clientHeight || 0)) {
        return songsOverlay;
      }
      return listContainer || songsOverlay;
    }

    return null;
  };

  const handleRetroListScroll = (deltaPx) => {
    const el = resolveScrollableListTarget();
    if (!el) return;
    const maxScroll = Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0));
    if (maxScroll <= 0) return;
    const cur = Number(el.scrollTop) || 0;
    el.scrollTop = Math.max(0, Math.min(maxScroll, cur + deltaPx));
  };

  const syncFromHost = (snapshot) => {
    if (destroyed || !snapshot) return;
    if (currentMode === 'retro' || activeVariant === 'retro') {
      updateHudMetadata(snapshot, false);
    }
    if (activeInstance && !activeInstance.disposed) {
      activeInstance.setState(snapshot);
    }
  };

  const emitModeChange = (reason = null, categoryOverride = failureInfo.category) => {
    window.dispatchEvent(new CustomEvent('healers:3dmodechange', {
      detail: {
        active: is3DActive,
        mode: currentMode,
        variant: modeToVariant(currentMode),
        webglFailed,
        failureCategory: categoryOverride || null,
        reason: reason ? String(reason.message || reason) : null
      }
    }));
  };

  const teardownActiveInstance = () => {
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    const outgoing = activeInstance;
    activeInstance = null;
    activeVariant = null;
    if (outgoing) {
      outgoing.destroy?.();
    }
    hostEl.innerHTML = '';
    if (theOneHostEl) {
      theOneHostEl.innerHTML = '';
    }
  };

  const activate2DFallback = (reason = null, optsOrPersist = false) => {
    const opts = typeof optsOrPersist === 'object' && optsOrPersist !== null
      ? optsOrPersist
      : { persist: Boolean(optsOrPersist) };
    const persist = Boolean(opts.persist);
    const resolvedCategory = reason
      ? (opts.category || classify3DFailure(reason))
      : null;
    const isConfirmedWebGL = Boolean(reason && resolvedCategory === 'webgl_unavailable');

    if (isConfirmedWebGL && !activeInstance && currentMode === '2d' && !is3DActive && webglFailed && initialized) {
      return;
    }

    teardownActiveInstance();
    currentMode = '2d';
    desiredMode = '2d';
    is3DActive = false;
    initialized = true;
    lastHudTitle = null;
    lastHudArtist = null;

    if (isConfirmedWebGL) {
      webglFailed = true;
      failureInfo = {
        category: 'webgl_unavailable',
        message: String(reason.message || reason),
        retryable: false
      };
      if (persist) savePreferredMode('2d');
    } else if (reason) {
      failureInfo = {
        category: resolvedCategory || 'component_init_failed',
        message: String(reason.message || reason),
        retryable: true
      };
    } else {
      if (!webglFailed) {
        failureInfo = { category: null, message: null, retryable: true };
      }
      if (persist) savePreferredMode('2d');
    }

    applyVariantAttributes('2d');
    emitModeChange(reason, failureInfo.category);

    if (reason) {
      console.warn('[Healers3DHost] Falling back to 2D player:', reason);
      announce('Switched to 2D player');
    }
  };

  const handleLoadFailure = (err, category) => {
    const message = String(err?.message || err || 'Failed to load player module');
    failureInfo = { category, message, retryable: true };
    if (activeInstance && !activeInstance.disposed && (is3DActive || currentMode === 'the-one')) {
      // Preserve the currently healthy active experience untouched
      desiredMode = currentMode;
      emitModeChange(err, category);
    } else {
      activate2DFallback(err, { category, persist: false });
    }
    return false;
  };

  const waitNextFrame = () => new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(resolve);
    } else {
      resolve();
    }
  });

  const createComponentInstance = (targetMode, deps, snapshot, onFallback, options = {}) => {
    let instance = null;
    const isStale = () => destroyed || !instance || instance !== activeInstance || instance.disposed;
    const handleFallback = (err) => onFallback(err, instance);
    const dropOnMount = Boolean(options?.dropOnMount);

    if (targetMode === 'the-one') {
      if (!theOneHostEl) {
        throw new Error('The One host container unavailable');
      }
      const TheOneCtor = deps.TheOnePlayerCtor;
      instance = new TheOneCtor({
        container: theOneHostEl,
        crtCanvas,
        initialState: snapshot,
        callbacks: {
          onPlayPause: () => { if (!isStale()) bridge.actions.togglePlayPause(); },
          onPrevious: () => { if (!isStale()) bridge.actions.playPrev(); },
          onNext: () => { if (!isStale()) bridge.actions.playNext(); },
          onShuffleToggle: () => { if (!isStale()) bridge.actions.toggleShuffle(); },
          onRepeatToggle: () => { if (!isStale()) bridge.actions.cycleRepeatMode(); },
          onQueueToggle: () => { if (!isStale()) bridge.actions.toggleQueue(); },
          onSeekPreview: (sec) => { if (!isStale()) bridge.actions.setSeekingPreview(true, sec); },
          onSeekCommit: (sec) => { if (!isStale()) bridge.actions.seekToSeconds(sec); },
          onSeekCancel: () => { if (!isStale()) bridge.actions.setSeekingPreview(false); }
        },
        onFallback: handleFallback
      });
    } else if (targetMode === 'retro') {
      const RetroCtor = deps.RetroConsoleCtor;
      instance = new RetroCtor({
        THREE: deps.THREE,
        container: hostEl,
        crtCanvas,
        initialState: snapshot,
        dropOnMount,
        callbacks: {
          onPrevious: () => { if (!isStale()) bridge.actions.playPrev(); },
          onPlayPause: () => { if (!isStale()) bridge.actions.togglePlayPause(); },
          onNext: () => { if (!isStale()) bridge.actions.playNext(); },
          onShuffleToggle: () => { if (!isStale()) bridge.actions.toggleShuffle(); },
          onRepeatToggle: () => { if (!isStale()) bridge.actions.cycleRepeatMode(); },
          onQueueToggle: () => { if (!isStale()) bridge.actions.toggleQueue(); },
          onVolumeChange: (val) => { if (!isStale()) bridge.actions.setVolume(val); },
          onSeekPreview: (sec) => { if (!isStale()) bridge.actions.setSeekingPreview(true, sec); },
          onSeekCommit: (sec) => { if (!isStale()) bridge.actions.seekToSeconds(sec); },
          onSeekCancel: () => { if (!isStale()) bridge.actions.setSeekingPreview(false); },
          onMuteToggle: () => {
            if (isStale()) return;
            bridge.actions.playClickSound?.();
            bridge.actions.toggleMute();
          },
          onListScroll: (deltaPx) => { if (!isStale()) handleRetroListScroll(deltaPx); },
          onOpenPlaylists: () => {
            if (isStale()) return;
            const res = window.HealersDeviceMenu?.openTab('playlists');
            if (!res?.closedQueue) bridge.actions.playClickSound?.();
          },
          onOpenArtists: () => {
            if (isStale()) return;
            const res = window.HealersDeviceMenu?.openTab('artists');
            if (!res?.closedQueue) bridge.actions.playClickSound?.();
          }
        },
        onFallback: handleFallback
      });
    } else {
      instance = new Healers3DPlayer({
        THREE: deps.THREE,
        OrbitControls: deps.OrbitControls,
        container: hostEl,
        crtCanvas,
        dropOnMount,
        callbacks: {
          onPlayPause: () => { if (!isStale()) bridge.actions.togglePlayPause(); },
          onPrevious: () => { if (!isStale()) bridge.actions.playPrev(); },
          onNext: () => { if (!isStale()) bridge.actions.playNext(); },
          onShuffleToggle: () => { if (!isStale()) bridge.actions.toggleShuffle(); },
          onRepeatToggle: () => { if (!isStale()) bridge.actions.cycleRepeatMode(); },
          onQueueOpen: () => { if (!isStale()) bridge.actions.toggleQueue(); },
          onSeekPreview: (sec) => { if (!isStale()) bridge.actions.setSeekingPreview(true, sec); },
          onSeekCommit: (sec) => { if (!isStale()) bridge.actions.seekToSeconds(sec); },
          onSeekCancel: () => { if (!isStale()) bridge.actions.setSeekingPreview(false); }
        },
        onFallback: handleFallback
      });
    }
    return instance;
  };

  const tryBuildWithFallbackGuard = (targetMode, deps, options = {}) => {
    let failedSync = false;
    let syncErr = null;
    let built = null;
    const initSnapshot = bridge.getState();

    const onInstanceFallback = (err, srcInstance) => {
      const cat = classify3DFailure(err);
      if (!srcInstance) {
        failedSync = true;
        syncErr = err instanceof Error ? err : new Error(String(err));
        if (!syncErr.failureCategory) syncErr.failureCategory = cat;
        return;
      }
      if (srcInstance !== activeInstance || destroyed) return;
      activate2DFallback(err, { category: cat, persist: cat === 'webgl_unavailable' });
    };

    try {
      built = createComponentInstance(targetMode, deps, initSnapshot, onInstanceFallback, options);
    } catch (ctorErr) {
      failedSync = true;
      syncErr = syncErr || (ctorErr instanceof Error ? ctorErr : new Error(String(ctorErr)));
      if (!syncErr.failureCategory) {
        syncErr.failureCategory = classify3DFailure(syncErr, 'component_init_failed');
      }
    }

    return { instance: built, failedSync, syncErr };
  };

  const activateMountedInstance = (mode, instance, persist, reason = null, failureCat = null) => {
    const isThreeMode = mode === '3d' || mode === 'retro';
    activeInstance = instance;
    activeVariant = modeToVariant(mode);
    currentMode = mode;
    desiredMode = mode;
    is3DActive = isThreeMode;
    if (isThreeMode) {
      webglFailed = false;
    }
    initialized = true;
    if (isThreeMode) {
      droppedModes.add(mode);
    }
    failureInfo = failureCat
      ? { category: failureCat, message: String(reason?.message || reason || ''), retryable: true }
      : { category: null, message: null, retryable: true };
    if (persist && !failureCat) savePreferredMode(mode);

    applyVariantAttributes(mode);
    if (mode === 'retro') {
      lastHudTitle = null;
      lastHudArtist = null;
    }

    // Re-read fresh snapshot immediately before subscribing so updates during init are never lost
    const liveSnapshot = bridge.getState();
    syncFromHost(liveSnapshot);
    unsubscribe = bridge.subscribe(syncFromHost);

    emitModeChange(reason, failureCat);
  };

  const setMode = async (rawTargetMode, persist = true) => {
    if (destroyed) return false;
    const targetMode = normalizePlayerMode(rawTargetMode);
    if (!targetMode) return false;

    if (targetMode === '3d' || targetMode === 'retro') {
      last3DMode = targetMode;
    }

    if (
      initialized &&
      !isTransitioning &&
      currentMode === targetMode &&
      (targetMode === '2d' || (activeInstance && !activeInstance.disposed))
    ) {
      if (persist) savePreferredMode(targetMode);
      return true;
    }

    if (webglFailed && targetMode !== '2d' && targetMode !== 'the-one') {
      return false;
    }

    const token = ++switchToken;
    desiredMode = targetMode;
    isTransitioning = true;

    try {
      if (targetMode === '2d') {
        activate2DFallback(null, { persist });
        return true;
      }

      let THREE = lastThreeDeps?.THREE || null;
      let OrbitControls = lastThreeDeps?.OrbitControls || null;
      let RetroConsoleCtor = lastRetroConsoleCtor;
      let TheOnePlayerCtor = lastTheOnePlayerCtor;

      if (targetMode === 'the-one') {
        let theOneMod;
        try {
          theOneMod = await loadTheOnePlayer();
        } catch (err) {
          if (token !== switchToken || destroyed) return false;
          return handleLoadFailure(err, 'the_one_load_failed');
        }
        if (token !== switchToken || destroyed) return false;

        TheOnePlayerCtor = theOneMod?.HealersTheOnePlayer || theOneMod?.default || null;
        if (typeof TheOnePlayerCtor !== 'function') {
          return handleLoadFailure(new Error('The One module unavailable'), 'the_one_load_failed');
        }
        lastTheOnePlayerCtor = TheOnePlayerCtor;
      } else {
        // Keep any currently active experience alive while async 3D dependencies load
        let loadedThree;
        try {
          loadedThree = await loadThree();
        } catch (err) {
          if (token !== switchToken || destroyed) return false;
          return handleLoadFailure(err, 'dependency_load_failed');
        }

        if (token !== switchToken || destroyed) return false;

        THREE = loadedThree?.THREE || null;
        OrbitControls = loadedThree?.OrbitControls || null;
        if (!THREE || ((targetMode === '3d' || currentMode === '3d') && !OrbitControls)) {
          return handleLoadFailure(new Error('Three.js modules unavailable'), 'dependency_load_failed');
        }
        lastThreeDeps = { THREE, OrbitControls };

        if (targetMode === 'retro') {
          let retroMod;
          try {
            retroMod = await loadRetroConsole();
          } catch (err) {
            if (token !== switchToken || destroyed) return false;
            return handleLoadFailure(err, 'retro_load_failed');
          }
          if (token !== switchToken || destroyed) return false;

          RetroConsoleCtor = retroMod?.HealersConsole || retroMod?.default || null;
          if (typeof RetroConsoleCtor !== 'function') {
            return handleLoadFailure(new Error('Retro Console module unavailable'), 'retro_load_failed');
          }
          lastRetroConsoleCtor = RetroConsoleCtor;
        }
      }

      // Reveal target stage for measurement without flipping active variant until mount succeeds
      const wasThreeActive = is3DActive;
      const wasTheOneActive = currentMode === 'the-one';
      if (targetMode === 'the-one') {
        if (!wasTheOneActive) {
          document.body.classList?.add?.('is-the-one-active');
          theOneStageEl?.setAttribute?.('aria-hidden', 'false');
        }
      } else if (!wasThreeActive) {
        document.body.classList?.add?.('is-3d-active');
        stageEl?.setAttribute?.('aria-hidden', 'false');
      }
      await waitNextFrame();
      if (token !== switchToken || destroyed) {
        if (token === switchToken && !destroyed) {
          applyVariantAttributes(currentMode);
        }
        return false;
      }

      const previousHealthyMode = (
        activeInstance &&
        !activeInstance.disposed &&
        (is3DActive || currentMode === 'the-one') &&
        currentMode !== targetMode
      )
        ? currentMode
        : null;

      // Dual Pre-Dispose & Pre-Mount checks: guarantee single active player at a time
      teardownActiveInstance();
      if (token !== switchToken || destroyed) return false;

      const deps = { THREE, OrbitControls, RetroConsoleCtor, TheOnePlayerCtor };
      const shouldDrop = (targetMode === 'retro' || targetMode === '3d') && !droppedModes.has(targetMode);
      const attempt = tryBuildWithFallbackGuard(targetMode, deps, { dropOnMount: shouldDrop });

      if (token !== switchToken || destroyed) {
        if (attempt.instance && !attempt.instance.disposed) attempt.instance.destroy?.();
        return false;
      }

      if (attempt.failedSync || !attempt.instance || attempt.instance.disposed) {
        if (attempt.instance && !attempt.instance.disposed) attempt.instance.destroy?.();
        const errObj = attempt.syncErr || new Error('Player initialization failed');
        const cat = classify3DFailure(errObj, 'component_init_failed');

        // Safe rollback to previous healthy mode on non-WebGL component init failure
        const canRollback =
          cat === 'component_init_failed' &&
          previousHealthyMode &&
          (
            previousHealthyMode === '3d'
              ? Boolean(deps.THREE && deps.OrbitControls)
              : previousHealthyMode === 'retro'
                ? Boolean(deps.THREE && deps.RetroConsoleCtor)
                : previousHealthyMode === 'the-one'
                  ? Boolean(deps.TheOnePlayerCtor)
                  : false
          );

        if (canRollback) {
          const rollback = tryBuildWithFallbackGuard(previousHealthyMode, deps, { dropOnMount: false });
          if (token !== switchToken || destroyed) {
            if (rollback.instance && !rollback.instance.disposed) rollback.instance.destroy?.();
            return false;
          }
          if (!rollback.failedSync && rollback.instance && !rollback.instance.disposed) {
            activateMountedInstance(previousHealthyMode, rollback.instance, false, errObj, 'component_init_failed');
            return false;
          }
          if (rollback.instance && !rollback.instance.disposed) rollback.instance.destroy?.();
          const rbErr = rollback.syncErr || errObj;
          const rbCat = classify3DFailure(rbErr, 'component_init_failed');
          activate2DFallback(rbErr, { category: rbCat, persist: rbCat === 'webgl_unavailable' });
          return false;
        }

        activate2DFallback(errObj, { category: cat, persist: cat === 'webgl_unavailable' });
        return false;
      }

      activateMountedInstance(targetMode, attempt.instance, persist, null, null);
      return true;
    } finally {
      if (token === switchToken) {
        isTransitioning = false;
      }
    }
  };

  const onHudReset = () => activeInstance?.resetCamera?.();
  const onHudFlip = () => activeInstance?.flipToBackside?.();
  const onHudZoomIn = () => activeInstance?.zoomBy?.(0.84);
  const onHudZoomOut = () => activeInstance?.zoomBy?.(1.18);

  btnReset?.addEventListener('click', onHudReset);
  btnFlip?.addEventListener('click', onHudFlip);
  btnZoomIn?.addEventListener('click', onHudZoomIn);
  btnZoomOut?.addEventListener('click', onHudZoomOut);

  const onKeyDown = (e) => {
    if (!is3DActive || !activeInstance || activeInstance.disposed) return;
    const isInputFocused = e.target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable);
    if (isInputFocused) return;
    if (e.key === '0' || e.key === 'Home') {
      activeInstance.resetCamera?.();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  const api = {
    is3DActive: () => is3DActive,
    hasWebGLFailed: () => webglFailed,
    getMode: () => currentMode,
    setMode: (mode, persist = true) => setMode(mode, persist),
    getFailureInfo: () => ({ ...failureInfo }),
    getInstance: () => activeInstance,
    enable3D: () => setMode(last3DMode || 'retro', true),
    disable3D: () => setMode('2d', true),
    toggleMode: () => ((is3DActive || (isTransitioning && desiredMode !== '2d'))
      ? setMode('2d', true)
      : setMode(last3DMode || 'retro', true)),
    resetCamera: () => activeInstance?.resetCamera?.(),
    flipToBackside: () => activeInstance?.flipToBackside?.(),
    triggerButtonFeedback: (id) => activeInstance?.triggerButtonFeedback?.(id),
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      switchToken++;
      isTransitioning = false;
      btnReset?.removeEventListener('click', onHudReset);
      btnFlip?.removeEventListener('click', onHudFlip);
      btnZoomIn?.removeEventListener('click', onHudZoomIn);
      btnZoomOut?.removeEventListener('click', onHudZoomOut);
      document.removeEventListener('keydown', onKeyDown);
      activate2DFallback(null, { persist: false });
    }
  };

  if (typeof window !== 'undefined') {
    window.Healers3DHost = api;
  }

  await setMode(readPreferredMode(), false);

  return api;
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const boot = () => {
    if (window.HealersPlayer) {
      createHealers3DHost();
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}
