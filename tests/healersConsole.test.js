import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { HealersConsole, formatDurationMMSS } from '../js/healers-console.js';

function createMockThree(options = {}) {
  const tracker = {
    rendererCalls: [],
    pmremCount: 0,
    disposedGeos: 0,
    disposedMats: 0,
    disposedTexs: 0,
    disposedRTs: 0,
    disposedRenderers: 0,
    disposedShadowMaps: 0,
    forcedContextLosses: 0,
    renderCount: 0,
    createdTextures: [],
    createdMaterials: [],
    createdLights: [],
    createdRenderers: []
  };

  class Vec2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    set(x, y) { this.x = x; this.y = y; return this; }
  }

  class Matrix4 {
    constructor() {
      this.elements = new Float64Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1
      ]);
    }
    identity() {
      const e = this.elements;
      e.fill(0);
      e[0] = e[5] = e[10] = e[15] = 1;
      return this;
    }
    copy(m) {
      this.elements.set(m.elements);
      return this;
    }
    clone() {
      return new Matrix4().copy(this);
    }
    multiplyMatrices(a, b) {
      const ae = a.elements, be = b.elements, te = this.elements;
      const out = new Float64Array(16);
      for (let col = 0; col < 4; col++) {
        const c4 = col * 4;
        for (let row = 0; row < 4; row++) {
          out[c4 + row] =
            ae[row] * be[c4] +
            ae[4 + row] * be[c4 + 1] +
            ae[8 + row] * be[c4 + 2] +
            ae[12 + row] * be[c4 + 3];
        }
      }
      te.set(out);
      return this;
    }
    compose(pos, rot, scale) {
      const cx = Math.cos(rot.x), sx = Math.sin(rot.x);
      const cy = Math.cos(rot.y), sy = Math.sin(rot.y);
      const cz = Math.cos(rot.z), sz = Math.sin(rot.z);
      // XYZ Euler rotation * scale
      const e = this.elements;
      const m00 = cy * cz;
      const m01 = -cy * sz;
      const m02 = sy;
      const m10 = cx * sz + sx * sy * cz;
      const m11 = cx * cz - sx * sy * sz;
      const m12 = -sx * cy;
      const m20 = sx * sz - cx * sy * cz;
      const m21 = sx * cz + cx * sy * sz;
      const m22 = cx * cy;

      e[0] = m00 * scale.x; e[4] = m01 * scale.y; e[8] = m02 * scale.z; e[12] = pos.x;
      e[1] = m10 * scale.x; e[5] = m11 * scale.y; e[9] = m12 * scale.z; e[13] = pos.y;
      e[2] = m20 * scale.x; e[6] = m21 * scale.y; e[10] = m22 * scale.z; e[14] = pos.z;
      e[3] = 0;             e[7] = 0;             e[11] = 0;             e[15] = 1;
      return this;
    }
    makeCameraWorld(eye, target, up) {
      const zx = eye.x - target.x, zy = eye.y - target.y, zz = eye.z - target.z;
      const zLen = Math.hypot(zx, zy, zz) || 1;
      const z0 = zx / zLen, z1 = zy / zLen, z2 = zz / zLen;

      let xx = up.y * z2 - up.z * z1;
      let xy = up.z * z0 - up.x * z2;
      let xz = up.x * z1 - up.y * z0;
      const xLen = Math.hypot(xx, xy, xz) || 1;
      xx /= xLen; xy /= xLen; xz /= xLen;

      const yx = z1 * xz - z2 * xy;
      const yy = z2 * xx - z0 * xz;
      const yz = z0 * xy - z1 * xx;

      const e = this.elements;
      e[0] = xx; e[4] = yx; e[8] = z0;  e[12] = eye.x;
      e[1] = xy; e[5] = yy; e[9] = z1;  e[13] = eye.y;
      e[2] = xz; e[6] = yz; e[10] = z2; e[14] = eye.z;
      e[3] = 0;  e[7] = 0;  e[11] = 0;  e[15] = 1;
      return this;
    }
    makePerspective(fovDeg, aspect, near, far) {
      const top = near * Math.tan((fovDeg * Math.PI) / 360);
      const right = top * aspect;
      const e = this.elements;
      e.fill(0);
      e[0] = near / right;
      e[5] = near / top;
      e[10] = -(far + near) / (far - near);
      e[11] = -1;
      e[14] = -(2 * far * near) / (far - near);
      return this;
    }
    invert() {
      // Gauss-Jordan elimination on 4x4 augmented matrix
      const src = this.elements;
      const a = Array.from({ length: 4 }, (_, r) => [
        src[r], src[4 + r], src[8 + r], src[12 + r],
        r === 0 ? 1 : 0, r === 1 ? 1 : 0, r === 2 ? 1 : 0, r === 3 ? 1 : 0
      ]);
      for (let col = 0; col < 4; col++) {
        let pivot = col;
        for (let r = col + 1; r < 4; r++) {
          if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
        }
        if (pivot !== col) [a[col], a[pivot]] = [a[pivot], a[col]];
        const div = a[col][col];
        if (Math.abs(div) < 1e-12) return this.identity();
        for (let j = 0; j < 8; j++) a[col][j] /= div;
        for (let r = 0; r < 4; r++) {
          if (r === col) continue;
          const factor = a[r][col];
          for (let j = 0; j < 8; j++) a[r][j] -= factor * a[col][j];
        }
      }
      for (let r = 0; r < 4; r++) {
        src[r] = a[r][4];
        src[4 + r] = a[r][5];
        src[8 + r] = a[r][6];
        src[12 + r] = a[r][7];
      }
      return this;
    }
  }

  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new Vec3(this.x, this.y, this.z); }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    crossVectors(a, b) {
      const ax = a.x, ay = a.y, az = a.z;
      const bx = b.x, by = b.y, bz = b.z;
      this.x = ay * bz - az * by;
      this.y = az * bx - ax * bz;
      this.z = ax * by - ay * bx;
      return this;
    }
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
    normalize() {
      const l = Math.hypot(this.x, this.y, this.z) || 1;
      this.x /= l; this.y /= l; this.z /= l;
      return this;
    }
    applyMatrix4(m) {
      const e = m.elements;
      const x = this.x, y = this.y, z = this.z;
      const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
      this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
      this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
      this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
      return this;
    }
    transformDirection(m) {
      const e = m.elements;
      const x = this.x, y = this.y, z = this.z;
      this.x = e[0] * x + e[4] * y + e[8] * z;
      this.y = e[1] * x + e[5] * y + e[9] * z;
      this.z = e[2] * x + e[6] * y + e[10] * z;
      return this.normalize();
    }
    project(camera) {
      return this.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
    }
    unproject(camera) {
      return this.applyMatrix4(camera.projectionMatrixInverse).applyMatrix4(camera.matrixWorld);
    }
  }

  class Plane {
    constructor() { this.normal = new Vec3(0, 0, 1); this.constant = 0; }
    setFromNormalAndCoplanarPoint(n, p) {
      this.normal.copy(n);
      this.constant = -n.dot(p);
      return this;
    }
  }

  class Box3 {
    setFromObject() { return this; }
    expandByScalar() { return this; }
  }

  class Color {
    constructor(hex) {
      this.hex = hex;
      this.doubleLinearized = false;
    }
    setHex(hex) {
      this.hex = hex;
      return this;
    }
    convertSRGBToLinear() {
      this.doubleLinearized = true;
      return this;
    }
  }

  class Object3D {
    constructor() {
      this.parent = null;
      this.children = [];
      this.position = new Vec3();
      this.rotation = new Vec3();
      this.scale = new Vec3(1, 1, 1);
      this.userData = {};
      this.visible = true;
      this.matrix = new Matrix4();
      this.matrixWorld = new Matrix4();
      this.name = '';
    }
    add(...items) {
      for (const item of items) {
        if (!item) continue;
        item.parent = this;
        this.children.push(item);
      }
    }
    updateMatrixWorld() {
      this.matrix.compose(this.position, this.rotation, this.scale);
      if (this.parent) {
        this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
      } else {
        this.matrixWorld.copy(this.matrix);
      }
      for (const child of this.children) {
        child.updateMatrixWorld?.();
      }
    }
    getWorldPosition(target = new Vec3()) {
      this.updateMatrixWorld();
      const e = this.matrixWorld.elements;
      return target.set(e[12], e[13], e[14]);
    }
    worldToLocal(v) {
      return v.applyMatrix4(this.matrixWorld.clone().invert());
    }
  }

  class Geometry {
    setAttribute() {}
    setIndex() {}
    rotateX() { return this; }
    rotateY() { return this; }
    rotateZ() { return this; }
    translate() { return this; }
    dispose() { tracker.disposedGeos++; }
  }

  class Material {
    constructor(type, params = {}) {
      this.materialType = type;
      this.params = params;
      Object.assign(this, params);
      this.needsUpdate = false;
      tracker.createdMaterials.push(this);
    }
    dispose() { tracker.disposedMats++; }
  }

  class CanvasTexture {
    constructor(canvas) {
      this.image = canvas;
      this.repeat = new Vec2(1, 1);
      this.wrapS = 0;
      this.wrapT = 0;
      this.anisotropy = 1;
      this.needsUpdate = false;
      this.colorSpace = 'NoColorSpace';
      tracker.createdTextures.push(this);
    }
    dispose() { tracker.disposedTexs++; }
  }

  class Light {
    constructor(type, color, intensity) {
      this.lightType = type;
      this.color = color;
      this.intensity = intensity;
      this.position = new Vec3();
      this.castShadow = false;
      const mapSize = new Vec2(512, 512);
      const shadowObj = {
        mapSize,
        map: null,
        needsUpdate: false,
        camera: { near: 0, far: 10, left: -1, right: 1, top: 1, bottom: -1 },
        bias: 0,
        normalBias: 0
      };
      this.shadow = shadowObj;
      tracker.createdLights.push(this);
    }
  }

  class WebGLRenderer {
    constructor(params) {
      tracker.rendererCalls.push(params);
      if (options.throwRenderer) {
        throw options.throwRenderer;
      }
      this._pixelRatio = 1;
      this._size = { w: 0, h: 0 };
      this.shadowMap = { enabled: false, type: null };
      this.domElement = {
        style: {},
        parentNode: null,
        _listeners: {},
        _captures: new Set(),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
        addEventListener: (t, fn) => {
          this.domElement._listeners[t] = this.domElement._listeners[t] || [];
          this.domElement._listeners[t].push(fn);
        },
        removeEventListener: (t, fn) => {
          if (this.domElement._listeners[t]) {
            this.domElement._listeners[t] = this.domElement._listeners[t].filter((f) => f !== fn);
          }
        },
        setPointerCapture: (id) => { this.domElement._captures.add(id); },
        hasPointerCapture: (id) => this.domElement._captures.has(id),
        releasePointerCapture: (id) => { this.domElement._captures.delete(id); },
        dispatchEvent: (ev) => {
          for (const fn of (this.domElement._listeners[ev.type] || []).slice()) fn(ev);
        }
      };
      this._gl = options.nullContext
        ? null
        : { isContextLost: () => Boolean(options.lostContext) };
      tracker.createdRenderers.push(this);
    }
    getContext() { return this._gl; }
    setPixelRatio(r) { this._pixelRatio = r; }
    setSize(w, h) { this._size = { w, h }; }
    forceContextLoss() {
      tracker.forcedContextLosses++;
      if (this._gl) this._gl.isContextLost = () => true;
    }
    render(scene) {
      tracker.renderCount++;
      scene?.updateMatrixWorld?.();
      // Simulate Lazy Three.js shadow map allocation on first render
      for (const l of tracker.createdLights) {
        if (l.castShadow && !l.shadow.map) {
          l.shadow.map = {
            width: l.shadow.mapSize.x,
            height: l.shadow.mapSize.y,
            dispose: () => { tracker.disposedShadowMaps++; }
          };
        }
      }
      if (options.onRender) options.onRender(scene);
    }
    dispose() { tracker.disposedRenderers++; }
  }

  class PerspectiveCamera extends Object3D {
    constructor(fov, aspect, near, far) {
      super();
      this.fov = fov;
      this.aspect = aspect;
      this.near = near;
      this.far = far;
      this.up = new Vec3(0, 1, 0);
      this.matrixWorldInverse = new Matrix4();
      this.projectionMatrix = new Matrix4();
      this.projectionMatrixInverse = new Matrix4();
      this.updateProjectionMatrix();
    }
    updateProjectionMatrix() {
      this.projectionMatrix.makePerspective(this.fov, this.aspect || 1, this.near, this.far);
      this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
    }
    lookAt(target) {
      this.matrixWorld.makeCameraWorld(this.position, target, this.up);
      this.matrixWorldInverse.copy(this.matrixWorld).invert();
    }
  }

  class Ray {
    constructor() {
      this.origin = new Vec3();
      this.direction = new Vec3(0, 0, -1);
    }
    intersectPlane(plane, target) {
      const denom = plane.normal.dot(this.direction);
      if (Math.abs(denom) < 1e-8) return null;
      const t = -(this.origin.dot(plane.normal) + plane.constant) / denom;
      if (t < 0) return null;
      return target.copy(this.origin).addScaledVector(this.direction, t);
    }
    intersectsBox() { return false; }
  }

  const THREE = {
    SRGBColorSpace: 'srgb',
    NoColorSpace: 'NoColorSpace',
    ACESFilmicToneMapping: 4,
    PCFSoftShadowMap: 2,
    RepeatWrapping: 1000,
    LinearFilter: 1006,
    EquirectangularReflectionMapping: 303,
    Vector2: Vec2,
    Vector3: Vec3,
    Matrix4,
    Plane,
    Box3,
    Color,
    Scene: class extends Object3D {},
    Group: class extends Object3D {},
    PerspectiveCamera,
    WebGLRenderer,
    PMREMGenerator: class {
      constructor(renderer) { this._renderer = renderer; }
      compileEquirectangularShader() {}
      fromEquirectangular() {
        tracker.pmremCount++;
        if (options.syncContextLossInPmrem && this._renderer) {
          this._renderer._gl.isContextLost = () => true;
          this._renderer.domElement.dispatchEvent({
            type: 'webglcontextlost',
            preventDefault: () => {}
          });
          if (options.throwAfterPmremContextLoss) {
            throw new Error('PMREM failed after synchronous context loss');
          }
        }
        return { texture: { id: 'pmrem-tex' }, dispose: () => { tracker.disposedRTs++; } };
      }
      dispose() {}
    },
    HemisphereLight: class extends Light { constructor(a, b, i) { super('hemi', a, i); } },
    DirectionalLight: class extends Light { constructor(c, i) { super('dir', c, i); } },
    Shape: class { constructor() { this.holes = []; } },
    Path: class { moveTo() {} absarc() {} lineTo() {} },
    CatmullRomCurve3: class {},
    ExtrudeGeometry: Geometry,
    LatheGeometry: Geometry,
    CylinderGeometry: Geometry,
    TorusGeometry: Geometry,
    PlaneGeometry: Geometry,
    BoxGeometry: Geometry,
    ShapeGeometry: Geometry,
    TubeGeometry: Geometry,
    BufferGeometry: Geometry,
    Float32BufferAttribute: class {},
    MeshBasicMaterial: class extends Material { constructor(p) { super('basic', p); } },
    MeshStandardMaterial: class extends Material { constructor(p) { super('standard', p); } },
    MeshPhysicalMaterial: class extends Material { constructor(p) { super('physical', p); } },
    Mesh: class extends Object3D {
      constructor(geo, mat) { super(); this.geometry = geo; this.material = mat; }
    },
    CanvasTexture,
    Raycaster: class {
      constructor() { this.ray = new Ray(); }
      setFromCamera(ndc, camera) {
        this.ray.origin.copy(camera.position);
        const worldPt = new Vec3(ndc.x, ndc.y, 0.5).unproject(camera);
        this.ray.direction.copy(worldPt).sub(camera.position).normalize();
      }
      intersectObjects() {
        return options.rayHits ? options.rayHits(this.ray) : [];
      }
    },
    _tracker: tracker
  };

  if (options.throwOnMaterial) {
    THREE.MeshPhysicalMaterial = class {
      constructor() { throw new Error('Shader compilation failed'); }
    };
  }

  return THREE;
}

function setupMockEnv({ mobile = false, reducedMotion = false, dpr = 2 } = {}) {
  const navDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const original = {
    window: globalThis.window,
    document: globalThis.document,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    ResizeObserver: globalThis.ResizeObserver
  };

  const winListeners = {};
  const docListeners = {};
  const rafQueue = [];
  const probeCalls = [];
  let roInstance = null;

  const createCanvasMock = () => {
    const c = {
      width: 100,
      height: 100,
      getContext: (kind) => {
        if (kind !== '2d') {
          probeCalls.push(kind);
          return null;
        }
        return {
          clearRect: () => {},
          fillRect: () => {},
          beginPath: () => {},
          moveTo: () => {},
          lineTo: () => {},
          quadraticCurveTo: () => {},
          bezierCurveTo: () => {},
          arc: () => {},
          closePath: () => {},
          fill: () => {},
          stroke: () => {},
          save: () => {},
          restore: () => {},
          translate: () => {},
          scale: () => {},
          fillText: () => {},
          measureText: (txt) => ({ width: (txt?.length || 1) * 14 }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: () => {}
        };
      }
    };
    return c;
  };

  const mql = {
    matches: reducedMotion,
    _listeners: [],
    addEventListener: (t, fn) => { if (t === 'change') mql._listeners.push(fn); },
    removeEventListener: (t, fn) => { if (t === 'change') mql._listeners = mql._listeners.filter((f) => f !== fn); }
  };

  globalThis.window = {
    innerWidth: mobile ? 390 : 1280,
    innerHeight: mobile ? 844 : 800,
    devicePixelRatio: dpr,
    matchMedia: (q) => (q === '(prefers-reduced-motion: reduce)' ? mql : { matches: mobile && q === '(pointer: coarse)' }),
    addEventListener: (t, fn) => { winListeners[t] = winListeners[t] || []; winListeners[t].push(fn); },
    removeEventListener: (t, fn) => { if (winListeners[t]) winListeners[t] = winListeners[t].filter((f) => f !== fn); }
  };

  globalThis.document = {
    hidden: false,
    createElement: (tag) => (tag === 'canvas' ? createCanvasMock() : {}),
    addEventListener: (t, fn) => { docListeners[t] = docListeners[t] || []; docListeners[t].push(fn); },
    removeEventListener: (t, fn) => { if (docListeners[t]) docListeners[t] = docListeners[t].filter((f) => f !== fn); }
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      userAgent: mobile ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' : 'Mozilla/5.0 (Windows NT 10.0)',
      maxTouchPoints: mobile ? 5 : 0
    }
  });

  let nextRafId = 1;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.push({ id, cb });
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    const idx = rafQueue.findIndex((item) => item.id === id);
    if (idx !== -1) rafQueue.splice(idx, 1);
  };
  globalThis.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.disconnected = false; roInstance = this; }
    observe() {}
    disconnect() { this.disconnected = true; }
  };

  const container = {
    clientWidth: mobile ? 390 : 1280,
    clientHeight: mobile ? 844 : 800,
    innerHTML: '',
    dataset: {},
    classes: new Set(),
    classList: {
      add: (...cs) => cs.forEach((c) => container.classes.add(c)),
      remove: (...cs) => cs.forEach((c) => container.classes.delete(c)),
      contains: (c) => container.classes.has(c)
    },
    appendChild: (child) => { container.appendedChild = child; child.parentNode = container; },
    removeChild: (child) => { if (container.appendedChild === child) container.appendedChild = null; child.parentNode = null; }
  };

  return {
    container,
    probeCalls,
    winListeners,
    docListeners,
    rafQueue,
    mql,
    getResizeObserver: () => roInstance,
    stepFrame: (now = 16) => {
      const next = rafQueue.shift();
      if (next) next.cb(now);
    },
    restore: () => {
      globalThis.window = original.window;
      globalThis.document = original.document;
      if (navDesc) Object.defineProperty(globalThis, 'navigator', navDesc);
      globalThis.requestAnimationFrame = original.requestAnimationFrame;
      globalThis.cancelAnimationFrame = original.cancelAnimationFrame;
      globalThis.ResizeObserver = original.ResizeObserver;
    }
  };
}

test('js/healers-console.js exports formatDurationMMSS and excludes prototype/optimistic leakage', () => {
  assert.strictEqual(formatDurationMMSS(0), '00:00');
  assert.strictEqual(formatDurationMMSS(-12), '00:00');
  assert.strictEqual(formatDurationMMSS(NaN), '00:00');
  assert.strictEqual(formatDurationMMSS(65.8), '01:05');

  const src = fs.readFileSync('js/healers-console.js', 'utf8');
  assert.strictEqual(/DotMatrixVisualizer/.test(src), false, 'Must not include prototype DotMatrixVisualizer');
  assert.strictEqual(/bootstrapPrototype/.test(src), false, 'Must not include prototype harness');
  assert.strictEqual(/\.convertSRGBToLinear\s*\(/.test(src), false, 'Must not double-linearize sRGB colors');
  assert.strictEqual(/\.(?:outputEncoding|encoding|physicallyCorrectLights)\b/.test(src), false, 'Must migrate all removed r128 APIs');
});

test('HealersConsole r0.168.0 migration, no double-linearization, and pre-pass mobile 1024 shadow init', () => {
  const env = setupMockEnv({ mobile: true, dpr: 3 });
  try {
    const THREE = createMockThree();
    const console3D = new HealersConsole({
      THREE,
      container: env.container,
      initialState: { duration: 120, currentTime: 30 }
    });

    assert.strictEqual(console3D.disposed, false);
    assert.strictEqual(console3D.renderer.outputColorSpace, 'srgb');
    assert.strictEqual(THREE._tracker.rendererCalls.length, 1);
    assert.strictEqual(env.probeCalls.length, 0, 'Must never allocate a separate probe WebGL canvas');

    // Verify no Color instances were double-linearized
    const matWithColors = THREE._tracker.createdMaterials.filter((m) => m.color);
    assert.ok(matWithColors.length > 0);
    for (const mat of matWithColors) {
      assert.strictEqual(mat.color.doubleLinearized, false, 'srgbColor must not call convertSRGBToLinear');
    }

    // Verify PBR materials remain MeshPhysicalMaterial on mobile
    assert.strictEqual(console3D.materials.porcelain.materialType, 'physical');
    assert.strictEqual(console3D.materials.btnBlue.materialType, 'physical');

    // Verify mobile shadow map initialized to 1024 before first render pass + DPR capped to 1.5
    assert.strictEqual(console3D.renderer._pixelRatio, 1.5);
    assert.strictEqual(console3D.keyLight.shadow.mapSize.x, 1024);
    assert.strictEqual(console3D.keyLight.shadow.mapSize.y, 1024);

    // Step first frame -> shadow map allocated at 1024x1024 directly
    env.stepFrame(16);
    assert.strictEqual(console3D.keyLight.shadow.map.width, 1024);

    // Resizing shadow map later disposes previous renderTarget cleanly
    console3D.setShadowMapSize(2048);
    assert.strictEqual(THREE._tracker.disposedShadowMaps, 1);
    assert.strictEqual(console3D.keyLight.shadow.map, null);
    assert.strictEqual(console3D.keyLight.shadow.needsUpdate, true);
    assert.strictEqual(console3D.keyLight.shadow.mapSize.x, 2048);

    console3D.dispose();
  } finally {
    env.restore();
  }
});

test('HealersConsole assigns distinct per-component hex materials matching reference palette', () => {
  const env = setupMockEnv();
  try {
    const THREE = createMockThree();
    const console3D = new HealersConsole({
      THREE,
      container: env.container,
      initialState: { duration: 120, currentTime: 30 }
    });

    const m = console3D.materials;
    assert.strictEqual(m.porcelain.color.hex, 0xF2D7CC);
    assert.strictEqual(m.charcoalSide.color.hex, 0x937D7A);
    assert.strictEqual(m.charcoalRear.color.hex, 0x6B5956);
    assert.strictEqual(m.btnIvory.color.hex, 0xF1D5C2);
    assert.strictEqual(m.progressFillPink.color.hex, 0xFD67C0);
    assert.strictEqual(m.progressThumb.color.hex, 0xECD6CA);

    // Play/Pause, Repeat, Volume Knob wall, and Top Loop each own a distinct yellow material
    assert.strictEqual(console3D.buttons.get('playPause').capMesh.material, m.btnPlayYellow);
    assert.strictEqual(console3D.buttons.get('repeat').capMesh.material, m.btnRepeatYellow);
    assert.strictEqual(m.btnPlayYellow.color.hex, 0xFECF5B);
    assert.strictEqual(m.btnRepeatYellow.color.hex, 0xF8B707);
    assert.strictEqual(m.btnKnobYellow.color.hex, 0xF9B800);
    assert.strictEqual(m.tabYellow.color.hex, 0xFEBF18);
    assert.notStrictEqual(m.btnPlayYellow, m.btnRepeatYellow);

    // Shuffle and SD card tab use distinct blues
    assert.strictEqual(console3D.buttons.get('shuffle').capMesh.material, m.btnBlue);
    assert.strictEqual(m.btnBlue.color.hex, 0x185FEF);
    assert.strictEqual(m.tabBlue.color.hex, 0x3167FD);

    // Queue, Lanyard collar, and Side Switch use distinct reds
    assert.strictEqual(console3D.buttons.get('queue').capMesh.material, m.btnRedOrange);
    assert.strictEqual(console3D.buttons.get('sideTop').capMesh.material, m.sideSwitchRed);
    assert.strictEqual(m.btnRedOrange.color.hex, 0xF03224);
    assert.strictEqual(m.lanyardRed.color.hex, 0xD54E35);
    assert.strictEqual(m.sideSwitchRed.color.hex, 0xC3422D);

    // Side pill and side dot own distinct magentas
    assert.strictEqual(console3D.buttons.get('sidePill').capMesh.material, m.sideMagentaPill);
    assert.strictEqual(console3D.buttons.get('sideDot').capMesh.material, m.sideMagentaDot);
    assert.strictEqual(m.sideMagentaPill.color.hex, 0xB01D6D);
    assert.strictEqual(m.sideMagentaDot.color.hex, 0xB31B70);

    console3D.dispose();
  } finally {
    env.restore();
  }
});

test('HealersConsole stateless button callbacks, side controls, and zero optimistic mutations', () => {
  const env = setupMockEnv();
  const events = [];
  let hitControl = null;

  try {
    const THREE = createMockThree({
      rayHits: () => (hitControl ? [{ object: { userData: hitControl } }] : [])
    });
    const crtCanvas = { width: 480, height: 300 };
    const console3D = new HealersConsole({
      THREE,
      container: env.container,
      crtCanvas,
      callbacks: {
        onPrevious: () => events.push('prev'),
        onPlayPause: () => events.push('playPause'),
        onNext: () => events.push('next'),
        onShuffleToggle: () => events.push('shuffle'),
        onRepeatToggle: () => events.push('repeat'),
        onQueueToggle: () => events.push('queue'),
        onMuteToggle: () => events.push('mute'),
        onOpenPlaylists: () => events.push('playlists'),
        onOpenArtists: () => events.push('artists')
      },
      initialState: { isPlaying: false, shuffle: false, repeat: 'off', queueOpen: false }
    });

    // Screen mirrors #crt-screen and stays display-only
    assert.ok(console3D.screenTexture);
    assert.strictEqual(console3D.screenTexture.image, crtCanvas);
    assert.strictEqual(console3D.screenTexture.colorSpace, 'srgb');
    assert.strictEqual(console3D.screenTexture.generateMipmaps, false);

    // Clicking physical buttons dispatches explicit callbacks WITHOUT mutating state optimistically
    const cases = [
      [{ controlType: 'button', controlId: 'playPause' }, 'playPause'],
      [{ controlType: 'button', controlId: 'prev' }, 'prev'],
      [{ controlType: 'button', controlId: 'next' }, 'next'],
      [{ controlType: 'button', controlId: 'shuffle' }, 'shuffle'],
      [{ controlType: 'button', controlId: 'repeat' }, 'repeat'],
      [{ controlType: 'button', controlId: 'queue' }, 'queue'],
      [{ controlType: 'button', controlId: 'sideTop' }, 'mute'],
      [{ controlType: 'button', controlId: 'sidePill' }, 'playlists'],
      [{ controlType: 'button', controlId: 'sideDot' }, 'artists']
    ];

    for (const [ctrl, expected] of cases) {
      hitControl = ctrl;
      console3D._handlePointerDown({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
      console3D._handlePointerUp({ pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 100 }, false);
      assert.strictEqual(events[events.length - 1], expected);
    }

    assert.strictEqual(console3D.state.isPlaying, false, 'Play/Pause must remain false until host calls setState');
    assert.strictEqual(console3D.state.shuffle, false, 'Shuffle must remain false until host calls setState');
    assert.strictEqual(console3D.state.repeat, 'off', 'Repeat must remain off until host calls setState');
    assert.strictEqual(console3D.state.queueOpen, false, 'Queue must remain false until host calls setState');

    // Authoritative setState updates button icons & time readout
    console3D.setState({ isPlaying: true, shuffle: true, repeat: 'one', queueOpen: true, duration: 200, currentTime: 50, volume: 0.4, isMuted: false });
    assert.strictEqual(console3D.buttons.get('playPause').iconMat.map, console3D.iconTextures.pause);
    assert.strictEqual(console3D.buttons.get('shuffle').iconMat.map, console3D.iconTextures.shuffleActive);
    assert.strictEqual(console3D.buttons.get('repeat').iconMat.map, console3D.iconTextures.repeatOne);
    assert.strictEqual(console3D.buttons.get('queue').iconMat.map, console3D.iconTextures.queueActive);
    assert.strictEqual(console3D.progressBar.lastElapsedStr, '00:50');
    assert.strictEqual(console3D.progressBar.lastTotalStr, '03:20');

    // Muted snapshot drives volume knob targetAngle to volume=0 angle (+2.356), unmuted restores 0.4
    console3D.setState({ volume: 0.4, isMuted: true });
    assert.ok(Math.abs(console3D.volumeKnob.targetAngle - 2.356) < 0.001);
    console3D.setState({ volume: 0.5, isMuted: false });
    assert.ok(Math.abs(console3D.volumeKnob.targetAngle - 0) < 0.01);

    // Outside click suppression timestamp stamped on pointer interaction
    assert.ok(Number(env.container.dataset.suppressOutsideCloseUntil) > 0);

    console3D.dispose();
  } finally {
    env.restore();
  }
});

test('HealersConsole scrollDial operates independently of seeking/progress across viewing angles using 3D transforms', () => {
  const env = setupMockEnv();
  const scrollDeltas = [];
  const seekEvents = [];
  const volumeEvents = [];
  let hitControl = { controlType: 'scrollDial', controlId: 'scrollDial' };
  let console3D = null;
  let downHitPointW = null;

  // Helper: convert a world point to screen clientX/clientY for the current camera
  const projectToClient = (ptW) => {
    const p = ptW.clone().project(console3D.camera);
    return {
      clientX: (p.x + 1) * 0.5 * 800,
      clientY: (1 - p.y) * 0.5 * 600
    };
  };

  try {
    const THREE = createMockThree({
      rayHits: () => (hitControl ? [{ object: { userData: hitControl }, point: downHitPointW }] : [])
    });
    console3D = new HealersConsole({
      THREE,
      container: env.container,
      callbacks: {
        onVolumeChange: (v) => volumeEvents.push(v),
        onListScroll: (dx) => scrollDeltas.push(dx),
        onSeekPreview: (s) => seekEvents.push(['preview', s]),
        onSeekCommit: (s) => seekEvents.push(['commit', s]),
        onSeekCancel: () => seekEvents.push(['cancel'])
      },
      initialState: { duration: 100, currentTime: 25, volume: 0.5 }
    });
    console3D.scene.updateMatrixWorld();

    // 1. Edge-on FRONT view (theta = 0): real camera projection onto dial front edge (+Z)
    console3D.camCurrent = { theta: 0, phi: 1.44, radius: 7.45 };
    console3D.camTarget = { ...console3D.camCurrent };
    console3D._updateCameraPosition();
    const dialCenterW = console3D.scrollDial.wheelGroup.getWorldPosition(new THREE.Vector3());
    downHitPointW = dialCenterW.clone().add(new THREE.Vector3(0, 0, 0.178));
    const frontStart = projectToClient(downHitPointW);

    console3D._handlePointerDown({ pointerId: 2, pointerType: 'mouse', button: 0, clientX: frontStart.clientX, clientY: frontStart.clientY });
    // Sub-4px move suppressed by deadzone
    console3D._handlePointerMove({ pointerId: 2, pointerType: 'mouse', clientX: frontStart.clientX, clientY: frontStart.clientY + 2 });
    assert.strictEqual(scrollDeltas.length, 0);

    // Drag down -> clockwise (+deltaPx), drag up -> counterclockwise (-deltaPx)
    console3D._handlePointerMove({ pointerId: 2, pointerType: 'mouse', clientX: frontStart.clientX, clientY: frontStart.clientY + 35 });
    console3D._handlePointerMove({ pointerId: 2, pointerType: 'mouse', clientX: frontStart.clientX, clientY: frontStart.clientY });
    console3D._handlePointerUp({ pointerId: 2, pointerType: 'mouse', clientX: frontStart.clientX, clientY: frontStart.clientY }, false);

    assert.strictEqual(scrollDeltas.length, 2);
    assert.ok(scrollDeltas[0] > 0, 'Front view downward drag on front edge must emit positive deltaPx');
    assert.ok(scrollDeltas[1] < 0, 'Front view upward drag on front edge must emit negative deltaPx');
    assert.strictEqual(seekEvents.length, 0, 'scrollDial must never emit seek events');
    assert.strictEqual(console3D.state.progress, 0.25, 'scrollDial must never mutate progress');

    // 2. Edge-on REAR view (theta = Math.PI): grab rear edge (-Z) -> clockwise tangent points UP on screen
    console3D.camCurrent = { theta: Math.PI, phi: 1.44, radius: 7.45 };
    console3D.camTarget = { ...console3D.camCurrent };
    console3D._updateCameraPosition();
    downHitPointW = dialCenterW.clone().add(new THREE.Vector3(0, 0, -0.178));
    const rearStart = projectToClient(downHitPointW);
    const rearCountBefore = scrollDeltas.length;

    console3D._handlePointerDown({ pointerId: 20, pointerType: 'mouse', button: 0, clientX: rearStart.clientX, clientY: rearStart.clientY });
    // Dragging UP on rear edge rotates top->front (clockwise) -> positive deltaPx
    console3D._handlePointerMove({ pointerId: 20, pointerType: 'mouse', clientX: rearStart.clientX, clientY: rearStart.clientY - 35 });
    // Dragging DOWN on rear edge rotates counterclockwise -> negative deltaPx
    console3D._handlePointerMove({ pointerId: 20, pointerType: 'mouse', clientX: rearStart.clientX, clientY: rearStart.clientY });
    console3D._handlePointerUp({ pointerId: 20, pointerType: 'mouse', clientX: rearStart.clientX, clientY: rearStart.clientY }, false);

    assert.strictEqual(scrollDeltas.length, rearCountBefore + 2);
    assert.ok(scrollDeltas[rearCountBefore] > 0, 'Rear view upward drag on back edge must emit positive clockwise deltaPx');
    assert.ok(scrollDeltas[rearCountBefore + 1] < 0, 'Rear view downward drag on back edge must emit negative deltaPx');

    // 3. Side-on / oblique view (Regime A, theta = -Math.PI * 0.45): real raycaster + plane + dial.root.worldToLocal
    console3D.camCurrent = { theta: -Math.PI * 0.45, phi: 1.44, radius: 7.45 };
    console3D.camTarget = { ...console3D.camCurrent };
    console3D._updateCameraPosition();
    downHitPointW = dialCenterW.clone().add(new THREE.Vector3(0, 0.178, 0)); // top of dial
    const sideTop = projectToClient(downHitPointW);
    const sideFrontArc = projectToClient(dialCenterW.clone().add(new THREE.Vector3(0, 0.178 * Math.cos(0.45), 0.178 * Math.sin(0.45))));
    const sideBackArc = projectToClient(dialCenterW.clone().add(new THREE.Vector3(0, 0.178 * Math.cos(-0.2), 0.178 * Math.sin(-0.2))));
    const sideCountBefore = scrollDeltas.length;

    console3D._handlePointerDown({ pointerId: 3, pointerType: 'mouse', button: 0, clientX: sideTop.clientX, clientY: sideTop.clientY });
    console3D._handlePointerMove({ pointerId: 3, pointerType: 'mouse', clientX: sideFrontArc.clientX, clientY: sideFrontArc.clientY });
    console3D._handlePointerMove({ pointerId: 3, pointerType: 'mouse', clientX: sideBackArc.clientX, clientY: sideBackArc.clientY });
    console3D._handlePointerUp({ pointerId: 3, pointerType: 'mouse', clientX: sideBackArc.clientX, clientY: sideBackArc.clientY }, false);

    assert.strictEqual(scrollDeltas.length, sideCountBefore + 2);
    assert.ok(scrollDeltas[sideCountBefore] > 0, 'Side-on clockwise arc drag must emit positive deltaPx via real worldToLocal');
    assert.ok(scrollDeltas[sideCountBefore + 1] < 0, 'Side-on counterclockwise arc drag must emit negative deltaPx via real worldToLocal');
    assert.strictEqual(seekEvents.length, 0);

    // Progress updates via setProgress() must NEVER turn scrollDial
    const prevDialAngle = console3D.scrollDial.targetAngle;
    console3D.setProgress(0.85);
    assert.strictEqual(console3D.scrollDial.targetAngle, prevDialAngle);

    // Volume knob drag emits onVolumeChange without mutating authoritative state.volume directly
    hitControl = { controlType: 'volumeKnob', controlId: 'volume' };
    console3D._handlePointerDown({ pointerId: 4, pointerType: 'mouse', button: 0, clientX: 200, clientY: 200 });
    console3D._handlePointerMove({ pointerId: 4, pointerType: 'mouse', clientX: 220, clientY: 190 });
    console3D._handlePointerUp({ pointerId: 4, pointerType: 'mouse', clientX: 220, clientY: 190 }, false);
    assert.strictEqual(volumeEvents.length, 1);
    assert.ok(volumeEvents[0] > 0.5);
    assert.strictEqual(console3D.state.volume, 0.5);

    console3D.dispose();
  } finally {
    env.restore();
  }
});

test('HealersConsole 3-stage front progress seek lifecycle using 3D transforms and cancel on pinch, pointercancel, and dispose', () => {
  const env = setupMockEnv();
  const seekEvents = [];
  const hitControl = { controlType: 'progress', controlId: 'progressTrack' };
  let console3D = null;

  const projectProgressLocal = (localX) => {
    const ptW = new console3D.THREE.Vector3(localX, -0.155, 0.34);
    const p = ptW.project(console3D.camera);
    return {
      clientX: (p.x + 1) * 0.5 * 800,
      clientY: (1 - p.y) * 0.5 * 600
    };
  };

  try {
    const THREE = createMockThree({
      rayHits: () => [{ object: { userData: hitControl } }]
    });
    console3D = new HealersConsole({
      THREE,
      container: env.container,
      callbacks: {
        onSeekPreview: (s) => seekEvents.push(['preview', Math.round(s)]),
        onSeekCommit: (s) => seekEvents.push(['commit', Math.round(s)]),
        onSeekCancel: () => seekEvents.push(['cancel'])
      },
      initialState: { duration: 100, currentTime: 20 }
    });
    console3D.scene.updateMatrixWorld();

    // 1. Preview -> Commit at default oblique angle (-0.37) using real PerspectiveCamera + Raycaster
    const ptRight = projectProgressLocal(console3D.progressBar.trackRight);
    const ptMid = projectProgressLocal(0);
    console3D._handlePointerDown({ pointerId: 10, pointerType: 'mouse', button: 0, clientX: ptRight.clientX, clientY: ptRight.clientY });
    console3D._handlePointerMove({ pointerId: 10, pointerType: 'mouse', clientX: ptMid.clientX, clientY: ptMid.clientY });
    console3D._handlePointerUp({ pointerId: 10, pointerType: 'mouse', clientX: ptMid.clientX, clientY: ptMid.clientY }, false);
    assert.deepStrictEqual(seekEvents, [['preview', 100], ['preview', 50], ['commit', 50]]);

    // 2. Preview -> Commit at right-oblique camera angle (theta = +0.42)
    seekEvents.length = 0;
    console3D.camCurrent = { theta: 0.42, phi: 1.44, radius: 7.45 };
    console3D.camTarget = { ...console3D.camCurrent };
    console3D._updateCameraPosition();
    const ptQuarter = projectProgressLocal(console3D.progressBar.trackLeft * 0.5);
    console3D._handlePointerDown({ pointerId: 15, pointerType: 'mouse', button: 0, clientX: ptQuarter.clientX, clientY: ptQuarter.clientY });
    console3D._handlePointerUp({ pointerId: 15, pointerType: 'mouse', clientX: ptQuarter.clientX, clientY: ptQuarter.clientY }, false);
    assert.deepStrictEqual(seekEvents, [['preview', 25], ['commit', 25]]);

    // 3. Preview -> pointercancel restores authoritative progress and calls onSeekCancel
    seekEvents.length = 0;
    const ptLeft = projectProgressLocal(console3D.progressBar.trackLeft);
    console3D._handlePointerDown({ pointerId: 11, pointerType: 'mouse', button: 0, clientX: ptLeft.clientX, clientY: ptLeft.clientY });
    console3D._handlePointerUp({ pointerId: 11, pointerType: 'mouse', clientX: ptLeft.clientX, clientY: ptLeft.clientY }, true);
    assert.deepStrictEqual(seekEvents, [['preview', 0], ['cancel']]);
    assert.strictEqual(console3D.progressBar.displayedProgress, 0.2);

    // 4. Preview -> 2-finger pinch cancels seek cleanly and releases pointer capture
    seekEvents.length = 0;
    const ptRightAfter = projectProgressLocal(console3D.progressBar.trackRight);
    console3D._handlePointerDown({ pointerId: 12, pointerType: 'touch', clientX: ptRightAfter.clientX, clientY: ptRightAfter.clientY });
    assert.strictEqual(console3D.renderer.domElement.hasPointerCapture(12), true);
    console3D._handlePointerDown({ pointerId: 13, pointerType: 'touch', clientX: 200, clientY: 250 });
    assert.strictEqual(console3D.renderer.domElement.hasPointerCapture(12), false);
    assert.deepStrictEqual(seekEvents, [['preview', 100], ['cancel']]);
    console3D._handlePointerUp({ pointerId: 12, pointerType: 'touch', clientX: ptRightAfter.clientX, clientY: ptRightAfter.clientY }, false);
    console3D._handlePointerUp({ pointerId: 13, pointerType: 'touch', clientX: 200, clientY: 250 }, false);

    // 5. dispose() mid-seek cancels active seek and releases pointer capture so host never sticks in isSeeking
    seekEvents.length = 0;
    const dom = console3D.renderer.domElement;
    console3D._handlePointerDown({ pointerId: 14, pointerType: 'mouse', button: 0, clientX: ptRightAfter.clientX, clientY: ptRightAfter.clientY });
    assert.strictEqual(dom.hasPointerCapture(14), true);
    console3D.dispose();
    assert.strictEqual(dom.hasPointerCapture(14), false);
    assert.deepStrictEqual(seekEvents, [['preview', 100], ['cancel']]);
  } finally {
    env.restore();
  }
});

test('HealersConsole WebGL failure, sync constructor context loss, already-lost context cleanup, pointer release, listener teardown, and post-dispose guards', () => {
  const env = setupMockEnv();
  try {
    // 1. Null WebGLRenderer context -> webgl_unavailable + zero probe canvas + fallback once
    const fallbacks1 = [];
    const THREE1 = createMockThree({ nullContext: true });
    const c1 = new HealersConsole({ THREE: THREE1, container: env.container, onFallback: (e) => fallbacks1.push(e) });
    assert.strictEqual(c1.disposed, true);
    assert.strictEqual(env.probeCalls.length, 0);
    assert.strictEqual(fallbacks1.length, 1);
    assert.strictEqual(fallbacks1[0].failureCategory, 'webgl_unavailable');
    assert.strictEqual(THREE1._tracker.disposedRenderers, 1);

    // 2. WebGLRenderer constructor throws -> webgl_unavailable
    const fallbacks2 = [];
    const THREE2 = createMockThree({ throwRenderer: new Error('Context creation failed') });
    const c2 = new HealersConsole({ THREE: THREE2, container: env.container, onFallback: (e) => fallbacks2.push(e) });
    assert.strictEqual(c2.disposed, true);
    assert.strictEqual(fallbacks2.length, 1);
    assert.strictEqual(fallbacks2[0].failureCategory, 'webgl_unavailable');

    // 3. Unrelated constructor error -> component_init_failed + forced cleanup
    const fallbacks3 = [];
    const THREE3 = createMockThree({ throwOnMaterial: true });
    const c3 = new HealersConsole({ THREE: THREE3, container: env.container, onFallback: (e) => fallbacks3.push(e) });
    assert.strictEqual(c3.disposed, true);
    assert.strictEqual(fallbacks3.length, 1);
    assert.strictEqual(fallbacks3[0].failureCategory, 'component_init_failed');
    assert.strictEqual(THREE3._tracker.forcedContextLosses, 1);
    assert.strictEqual(THREE3._tracker.disposedRenderers, 1);

    // 4. Synchronous context loss during initialization (with subsequent throw) -> single fallback + zero late allocations
    for (const throwAfter of [false, true]) {
      const fallbacksSync = [];
      const THREESync = createMockThree({
        syncContextLossInPmrem: true,
        throwAfterPmremContextLoss: throwAfter
      });
      const cSync = new HealersConsole({ THREE: THREESync, container: env.container, onFallback: (e) => fallbacksSync.push(e) });
      assert.strictEqual(cSync.disposed, true);
      assert.strictEqual(fallbacksSync.length, 1, 'onFallback must run at most once on synchronous constructor context loss');
      assert.strictEqual(fallbacksSync[0].failureCategory, 'webgl_unavailable');
      assert.strictEqual(THREESync._tracker.createdMaterials.length, 0, 'No materials may be allocated after synchronous disposal');
      assert.strictEqual(THREESync._tracker.createdTextures.length, 1, 'Only the pre-loss studio env texture may be allocated');
      assert.strictEqual(THREESync._tracker.disposedTexs, 1, 'Transient env texture must be disposed cleanly');
      if (!throwAfter) {
        assert.strictEqual(THREESync._tracker.disposedRTs, 1, 'Render target returned after sync disposal must be disposed immediately');
      }
      assert.strictEqual(cSync.scene.environment, null);
      assert.strictEqual(cSync.buttons.size, 0);
    }

    // 5. Runtime already-lost webglcontextlost -> skips forceContextLoss(), single fallback, full listener teardown
    const fallbacks4 = [];
    const THREE4 = createMockThree();
    const c4 = new HealersConsole({ THREE: THREE4, container: env.container, onFallback: (e) => fallbacks4.push(e) });
    const renderer4 = c4.renderer;
    const dom4 = renderer4.domElement;
    // Simulate real browser context loss where gl.isContextLost() is already true before webglcontextlost fires
    renderer4._gl.isContextLost = () => true;
    let prevented = false;
    dom4.dispatchEvent({ type: 'webglcontextlost', preventDefault: () => { prevented = true; } });
    assert.strictEqual(prevented, true);
    assert.strictEqual(c4.disposed, true);
    assert.strictEqual(fallbacks4.length, 1);
    assert.strictEqual(fallbacks4[0].failureCategory, 'webgl_unavailable');
    assert.strictEqual(THREE4._tracker.forcedContextLosses, 0, 'Must not call forceContextLoss() on an already-lost WebGL context');
    assert.strictEqual(THREE4._tracker.disposedRenderers, 1);
    assert.strictEqual(env.getResizeObserver().disconnected, true);
    assert.strictEqual(env.rafQueue.length, 0);

    // Every listener removed from window, document, DOM element, and matchMedia
    for (const key of ['resize', 'pointermove', 'pointerup', 'pointercancel']) {
      assert.strictEqual((env.winListeners[key] || []).length, 0, `window.${key} listener must be removed`);
    }
    assert.strictEqual((env.docListeners.visibilitychange || []).length, 0, 'document.visibilitychange listener must be removed');
    for (const key of ['webglcontextlost', 'wheel', 'pointerdown', 'dblclick']) {
      assert.strictEqual((dom4._listeners[key] || []).length, 0, `domElement.${key} listener must be removed`);
    }
    assert.strictEqual(env.mql._listeners.length, 0, 'matchMedia change listener must be removed');

    // Repeated context lost or manual dispose / destroy is idempotent
    dom4.dispatchEvent({ type: 'webglcontextlost', preventDefault: () => {} });
    c4.dispose();
    c4.destroy();
    assert.strictEqual(fallbacks4.length, 1);
    assert.strictEqual(THREE4._tracker.disposedRenderers, 1);

    // Post-disposal camera, state, callback, and render operations are strict no-ops
    const snapBefore = { ...c4.camTarget, pos: c4.camera.position.clone() };
    const rendersBefore = THREE4._tracker.renderCount;
    c4.resetCamera();
    c4.flipToBackside();
    c4.zoomBy(0.7);
    c4.setState({ volume: 0.9, isPlaying: true, reducedMotion: true });
    c4.setProgress(0.8);
    c4.resize();
    globalThis.document.hidden = false;
    for (const fn of env.docListeners.visibilitychange || []) fn();
    assert.strictEqual(c4.camTarget.theta, snapBefore.theta);
    assert.strictEqual(c4.camTarget.radius, snapBefore.radius);
    assert.strictEqual(c4.camera.position.x, snapBefore.pos.x);
    assert.strictEqual(THREE4._tracker.renderCount, rendersBefore);
    assert.strictEqual(env.rafQueue.length, 0);

    // 6. destroy() works as a full, safe disposal alias + releases active pointer capture across button/volumeKnob/scrollDial
    let activeCtrl = null;
    const pointerCallbacks = [];
    const THREE5 = createMockThree({
      rayHits: () => (activeCtrl ? [{ object: { userData: activeCtrl }, point: new (createMockThree().Vector3)(-1.65, -0.32, 0.16) }] : [])
    });
    for (const [ctrl, pid] of [
      [{ controlType: 'button', controlId: 'playPause' }, 31],
      [{ controlType: 'volumeKnob', controlId: 'volume' }, 32],
      [{ controlType: 'scrollDial', controlId: 'scrollDial' }, 33]
    ]) {
      activeCtrl = ctrl;
      const cDrag = new HealersConsole({
        THREE: THREE5,
        container: env.container,
        callbacks: {
          onPlayPause: () => pointerCallbacks.push('playPause'),
          onVolumeChange: () => pointerCallbacks.push('volume'),
          onListScroll: () => pointerCallbacks.push('scroll')
        }
      });
      const domDrag = cDrag.renderer.domElement;
      cDrag._handlePointerDown({ pointerId: pid, pointerType: 'mouse', button: 0, clientX: 120, clientY: 120 });
      assert.strictEqual(domDrag.hasPointerCapture(pid), true);
      cDrag.destroy();
      assert.strictEqual(cDrag.disposed, true);
      assert.strictEqual(domDrag.hasPointerCapture(pid), false, `Pointer capture for ${ctrl.controlType} must be released on destroy/dispose`);
      cDrag.dispose();
    }
    assert.strictEqual(pointerCallbacks.length, 0);
  } finally {
    env.restore();
  }
});

test('HealersConsole zero-sized CRT deferral, material rebinding, camera controls, reduced-motion, and visibility pause', () => {
  const env = setupMockEnv({ reducedMotion: false });
  try {
    const THREE = createMockThree();
    // 1. Start with a 0x0 crtCanvas -> zero 0x0 CanvasTexture created, displayMesh stays dark & unbound
    const crtCanvas = { width: 0, height: 0 };
    const c = new HealersConsole({ THREE, container: env.container, crtCanvas });
    const countAfterInit = THREE._tracker.createdTextures.length;
    assert.strictEqual(c.screenTexture, null, 'Must defer CanvasTexture creation when crtCanvas starts 0x0');
    assert.strictEqual(c.displayMesh.material.map, null);
    assert.strictEqual(c.displayMesh.material.emissiveMap, null);
    assert.strictEqual(c.displayMesh.material.emissiveIntensity, 0);

    // Frame while still 0x0 allocates zero textures
    env.stepFrame(16);
    assert.strictEqual(THREE._tracker.createdTextures.length, countAfterInit);
    assert.strictEqual(c.screenTexture, null);

    // 2. First valid CRT dimensions create & bind the first CanvasTexture cleanly
    crtCanvas.width = 480;
    crtCanvas.height = 300;
    env.stepFrame(32);
    assert.strictEqual(THREE._tracker.createdTextures.length, countAfterInit + 1);
    const firstTex = c.screenTexture;
    assert.ok(firstTex);
    assert.strictEqual(c.displayMesh.material.map, firstTex);
    assert.strictEqual(c.displayMesh.material.emissiveMap, firstTex);
    assert.strictEqual(c.displayMesh.material.emissiveIntensity, 0.76);
    assert.strictEqual(c.displayMesh.material.needsUpdate, true);

    // 3. Repeated dynamic CRT dimension changes replace material references & dispose old textures without leaks
    const prevDisposedTexs = THREE._tracker.disposedTexs;
    crtCanvas.width = 600;
    crtCanvas.height = 360;
    env.stepFrame(64);
    const secondTex = c.screenTexture;
    assert.notStrictEqual(secondTex, firstTex);
    assert.strictEqual(c.displayMesh.material.map, secondTex);
    assert.strictEqual(c.displayMesh.material.emissiveMap, secondTex);
    assert.strictEqual(THREE._tracker.disposedTexs, prevDisposedTexs + 1);

    crtCanvas.width = 800;
    crtCanvas.height = 480;
    env.stepFrame(96);
    const thirdTex = c.screenTexture;
    assert.notStrictEqual(thirdTex, secondTex);
    assert.strictEqual(c.displayMesh.material.map, thirdTex);
    assert.strictEqual(c.displayMesh.material.emissiveMap, thirdTex);
    assert.strictEqual(THREE._tracker.disposedTexs, prevDisposedTexs + 2);

    // 4. Camera API: flipToBackside, zoomBy, resetCamera
    const initTheta = c.initialCamera.theta;
    c.flipToBackside();
    assert.ok(Math.abs(Math.abs(c.camTarget.theta - initTheta) - Math.PI) < 0.001);
    c.flipToBackside();
    assert.ok(Math.abs(c.camTarget.theta - initTheta) < 0.001);

    c.zoomBy(0.25); // Clamped to minRadius 4.3
    assert.strictEqual(c.camTarget.radius, 4.3);
    c.resetCamera();
    assert.strictEqual(c.camTarget.radius, c.initialCamera.radius);

    // 5. visibilitychange suspends RAF when hidden and restarts on resume
    globalThis.document.hidden = true;
    for (const fn of env.docListeners.visibilitychange) fn();
    env.stepFrame(120);
    assert.strictEqual(env.rafQueue.length, 0);

    globalThis.document.hidden = false;
    for (const fn of env.docListeners.visibilitychange) fn();
    assert.strictEqual(env.rafQueue.length, 1);

    // 6. Reduced-motion behavior: snaps camera & visual controls immediately without lerp delay
    c.setState({ reducedMotion: true });
    c.zoomBy(0.25);
    assert.strictEqual(c.camCurrent.radius, 4.3);
    c.flipToBackside();
    assert.ok(Math.abs(Math.abs(c.camCurrent.theta - initTheta) - Math.PI) < 0.001);
    c.resetCamera();
    assert.strictEqual(c.camCurrent.theta, initTheta);
    c.triggerButtonFeedback('playPause');
    assert.strictEqual(c.buttons.get('playPause').depress, 1);

    // Under reducedMotion, continuous time-based texture uploads pause after initial warm-up frames
    env.stepFrame(200);
    env.stepFrame(300);
    env.stepFrame(400);
    env.stepFrame(500);
    thirdTex.needsUpdate = false;
    const rendersAtIdle = THREE._tracker.renderCount;
    env.stepFrame(600);
    assert.strictEqual(thirdTex.needsUpdate, false);
    assert.strictEqual(THREE._tracker.renderCount, rendersAtIdle, 'Static idle frames must skip redundant WebGL render passes');

    // Explicit state update or camera change immediately triggers a render
    c.setState({ volume: 0.42 });
    env.stepFrame(616);
    assert.strictEqual(THREE._tracker.renderCount, rendersAtIdle + 1);
    assert.strictEqual(c.renderer.shadowMap.autoUpdate, false);

    // Disposing clears active CRT texture once and resets screenTexture reference
    const disposedBeforeCleanup = THREE._tracker.disposedTexs;
    c.dispose();
    assert.strictEqual(c.screenTexture, null);
    assert.strictEqual(THREE._tracker.disposedTexs > disposedBeforeCleanup, true);
  } finally {
    env.restore();
  }
});

test('HealersConsole dropOnMount animates realistic drop + bounce, updates shadows, settles idle, and honors reducedMotion', () => {
  const env = setupMockEnv({ reducedMotion: false });
  try {
    const THREE = createMockThree();
    const crtCanvas = { width: 0, height: 0 };
    const console3D = new HealersConsole({
      THREE,
      container: env.container,
      crtCanvas,
      dropOnMount: true
    });

    // Starts off-screen above top edge with faint spread shadow and subtle entry tilt
    assert.ok(console3D.consoleGroup.position.y > 6.0, `Expected off-screen start Y > 6, got ${console3D.consoleGroup.position.y}`);
    assert.ok(Math.abs(console3D.consoleGroup.rotation.x) > 0.01);
    assert.ok(Math.abs(console3D.consoleGroup.rotation.z) > 0.01);
    assert.ok(console3D.floorShadowMat.opacity < 0.1);
    assert.ok(console3D.floorShadowMesh.scale.x > 1.3);

    // Frame 1 holds at start (t=0) while compiling shaders
    env.stepFrame(16);
    assert.ok(console3D.consoleGroup.position.y > 6.0);

    // Step at ~60fps and track fall -> contact -> rebound -> rest settle
    let t = 16;
    let reachedImpactBand = false;
    let sawBounceRebound = false;
    let minY = Infinity;
    for (let i = 0; i < 100; i++) {
      t += 16.67;
      env.stepFrame(t);
      const y = console3D.consoleGroup.position.y;
      minY = Math.min(minY, y);
      if (y < 0.2) reachedImpactBand = true;
      if (reachedImpactBand && y > 0.25 && i < 60) sawBounceRebound = true;
    }

    assert.strictEqual(reachedImpactBand, true, 'Console must reach virtual bottom');
    assert.strictEqual(sawBounceRebound, true, 'Console must bounce slightly after touching bottom');
    assert.strictEqual(console3D.consoleGroup.position.y, 0);
    assert.strictEqual(console3D.consoleGroup.rotation.x, 0);
    assert.strictEqual(console3D.consoleGroup.rotation.z, 0);
    assert.strictEqual(console3D.floorShadowMesh.scale.x, 1);
    assert.strictEqual(console3D.floorShadowMat.opacity, 1);
    assert.ok(console3D.keyLight.shadow.map, 'Shadow map must be populated after settle');

    // Idle frames after settle must skip redundant WebGL render passes
    const rendersAfterSettle = THREE._tracker.renderCount;
    env.stepFrame(t + 16.67);
    env.stepFrame(t + 33.34);
    assert.strictEqual(THREE._tracker.renderCount, rendersAfterSettle, 'Settled idle frames must not re-render');

    console3D.dispose();

    // Toggling reducedMotion mid-drop snaps immediately to rest
    const midDrop = new HealersConsole({
      THREE: createMockThree(),
      container: env.container,
      crtCanvas,
      dropOnMount: true
    });
    assert.ok(midDrop.consoleGroup.position.y > 6.0);
    midDrop.setState({ reducedMotion: true });
    assert.strictEqual(midDrop.consoleGroup.position.y, 0);
    assert.strictEqual(midDrop.consoleGroup.rotation.x, 0);
    assert.strictEqual(midDrop.consoleGroup.rotation.z, 0);
    assert.strictEqual(midDrop.floorShadowMat.opacity, 1);
    midDrop.dispose();

    // Initial reducedMotion: true skips drop entirely
    const envReduced = setupMockEnv({ reducedMotion: true });
    try {
      const staticConsole = new HealersConsole({
        THREE: createMockThree(),
        container: envReduced.container,
        crtCanvas,
        dropOnMount: true
      });
      assert.strictEqual(staticConsole.consoleGroup.position.y, 0);
      assert.strictEqual(staticConsole.consoleGroup.rotation.x, 0);
      assert.strictEqual(staticConsole.consoleGroup.rotation.z, 0);
      staticConsole.dispose();
    } finally {
      envReduced.restore();
    }
  } finally {
    env.restore();
  }
});
