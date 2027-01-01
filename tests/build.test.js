import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

test('build check - JSON configuration files parse correctly', () => {
  const jsonFiles = [
    'package.json',
    'package-lock.json',
    'vercel.json',
    'manifest.webmanifest',
    'favicons/site.webmanifest'
  ];

  for (const relPath of jsonFiles) {
    const fullPath = path.join(process.cwd(), relPath);
    assert.ok(fs.existsSync(fullPath), `File ${relPath} must exist`);
    const content = fs.readFileSync(fullPath, 'utf8');
    assert.doesNotThrow(() => JSON.parse(content), `File ${relPath} must be valid JSON`);
  }
});

test('build check - package.json and engines constraints', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.strictEqual(pkg.type, 'module', 'Package type must be module');
  assert.ok(pkg.engines?.node, 'Engine node requirement must be specified');
  assert.strictEqual(pkg.dependencies, undefined, 'Must maintain zero runtime dependencies');
});

test('build check - vercel.json configuration integrity', () => {
  const vercelConfig = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  assert.strictEqual(vercelConfig.version, 2);
  assert.ok(Array.isArray(vercelConfig.crons), 'Crons must be configured');
  assert.strictEqual(vercelConfig.crons[0].path, '/api/cron/keepalive');
  assert.strictEqual(vercelConfig.crons[0].schedule, '0 3 * * *');
  assert.ok(Array.isArray(vercelConfig.redirects), 'Redirects must be configured');
});

test('build check - HTML referenced stylesheet and script assets exist on disk', () => {
  const html = fs.readFileSync('index.html', 'utf8');

  // Match href and src attributes pointing to local assets
  const assetRegex = /(?:href|src)=["'](\/(?:css|js|favicons)[^"']+)["']/g;
  let match;
  let count = 0;

  while ((match = assetRegex.exec(html)) !== null) {
    const assetUrl = match[1];
    const localPath = path.join(process.cwd(), assetUrl.replace(/^\//, ''));
    assert.ok(fs.existsSync(localPath), `Referenced asset ${assetUrl} must exist on disk`);
    const stats = fs.statSync(localPath);
    assert.ok(stats.size > 0, `Referenced asset ${assetUrl} must not be empty`);
    count++;
  }

  assert.ok(count >= 7, `Expected at least 7 local assets in index.html, found ${count}`);
});

test('build check - PWA manifest icons exist and have non-zero size', () => {
  const manifest = JSON.parse(fs.readFileSync('manifest.webmanifest', 'utf8'));
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, 'Manifest must declare icons');

  for (const icon of manifest.icons) {
    const iconPath = path.join(process.cwd(), icon.src.replace(/^\//, ''));
    assert.ok(fs.existsSync(iconPath), `Manifest icon ${icon.src} must exist`);
    assert.ok(fs.statSync(iconPath).size > 0, `Manifest icon ${icon.src} must not be empty`);
  }
});

test('build check - all serverless and client ES modules import and resolve cleanly', async () => {
  const modules = [
    '../js/app.js',
    '../js/audio-cache.js',
    '../js/drop-physics.js',
    '../js/device-3d.js',
    '../js/healers-console.js',
    '../js/healers-the-one.js',
    '../js/search.js',
    '../api/_lib/utils.js',
    '../api/_lib/catalogStore.js',
    '../api/_lib/telegram.js',
    '../api/songs.js',
    '../api/stream.js',
    '../api/cover.js',
    '../api/cron/keepalive.js'
  ];

  for (const mod of modules) {
    const loaded = await import(mod);
    assert.ok(loaded, `Module ${mod} must import successfully`);
  }
});

test('build check - production branding uses Healers and excludes Auralis', () => {
  const files = ['index.html', 'js/device-3d.js', 'js/healers-console.js', 'js/healers-the-one.js', 'js/app.js', 'js/device-menu.js', 'css/device.css'];
  for (const relPath of files) {
    const content = fs.readFileSync(relPath, 'utf8');
    assert.strictEqual(/auralis/i.test(content), false, `${relPath} must not contain Auralis branding`);
  }
});

test('build check - Retro Console & The One lazy loading, single audio/visualizer DOM, and CSS/asset integrity', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.match(html, /https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.168\.0\/build\/three\.module\.js/);
  assert.strictEqual((html.match(/src=["']\/js\/device-3d\.js["']/g) || []).length, 1, 'device-3d.js must be loaded once');
  assert.strictEqual(/src=["']\/js\/healers-console\.js["']/.test(html), false, 'healers-console.js must be dynamically imported, not statically script-loaded');
  assert.strictEqual(/src=["']\/js\/healers-the-one\.js["']/.test(html), false, 'healers-the-one.js must be dynamically imported, not statically script-loaded');
  assert.strictEqual((html.match(/id=["']audio-player["']/g) || []).length, 1);
  assert.strictEqual((html.match(/id=["']crt-screen["']/g) || []).length, 1);
  assert.strictEqual((html.match(/id=["']player-the-one-stage["']/g) || []).length, 1);
  assert.strictEqual((html.match(/id=["']the-one-host["']/g) || []).length, 1);
  assert.strictEqual((html.match(/id=["']hud-now-playing["']/g) || []).length, 1);
  assert.strictEqual((html.match(/id=["']hud-now-title["']/g) || []).length, 1);
  assert.strictEqual((html.match(/id=["']hud-now-artist["']/g) || []).length, 1);

  assert.ok(fs.existsSync('js/healers-the-one.js') && fs.statSync('js/healers-the-one.js').size > 0);
  const device3dSrc = fs.readFileSync('js/device-3d.js', 'utf8');
  assert.match(device3dSrc, /import\(['"]\.\/healers-console\.js['"]\)/);
  assert.match(device3dSrc, /import\(['"]\.\/healers-the-one\.js['"]\)/);

  const theOneCode = fs.readFileSync('js/healers-the-one.js', 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.strictEqual(/from\s+['"]three|import\(['"]three|webgl|new\s+Audio\b|<audio|createAnalyser/i.test(theOneCode), false);

  const deviceCss = fs.readFileSync('css/device.css', 'utf8');
  for (const selector of [
    '.player-the-one-stage',
    '.the-one-card',
    '.the-one-artwork',
    '.the-one-scrim',
    '.the-one-scrubber',
    '.the-one-controls'
  ]) {
    assert.ok(deviceCss.includes(`body.device-ui.is-the-one-active ${selector}`), `css/device.css must scope ${selector} under body.device-ui.is-the-one-active`);
  }

  const prodFiles = ['index.html', 'css/device.css', 'js/app.js', 'js/device-3d.js', 'js/device-menu.js', 'js/healers-console.js', 'js/healers-the-one.js'];
  for (const relPath of prodFiles) {
    const content = fs.readFileSync(relPath, 'utf8');
    assert.strictEqual(/\b(?:DotMatrixVisualizer|bootstrapPrototype|seekDial|onSecondaryControl|toggle-3d-mode-btn)\b/.test(content), false, `${relPath} must not reference deprecated or prototype-only symbols`);
  }
});

test('build check - device-crt visualizer runs cleanly across idle, play transitions, and pattern rotations without halting', () => {
  const code = fs.readFileSync('js/device-crt.js', 'utf8');
  const audioListeners = {};
  const rafCallbacks = [];
  const loopErrors = [];

  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalRaf = global.requestAnimationFrame;
  const originalCaf = global.cancelAnimationFrame;
  const originalWarn = console.warn;

  try {
    global.window = {
      devicePixelRatio: 2,
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      addEventListener: () => {}
    };
    global.document = {
      readyState: 'complete',
      querySelector: (sel) => {
        if (sel === '#crt-screen') {
          return {
            getContext: () => ({
              fillRect: () => {},
              beginPath: () => {},
              arc: () => {},
              fill: () => {}
            }),
            getBoundingClientRect: () => ({ width: 600, height: 360 })
          };
        }
        if (sel === '#audio-player') {
          return {
            addEventListener: (ev, cb) => { audioListeners[ev] = cb; },
            src: 'stream.mp3'
          };
        }
        return null;
      },
      addEventListener: () => {}
    };
    global.requestAnimationFrame = (cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    };
    global.cancelAnimationFrame = () => {};

    console.warn = (...args) => {
      const msg = args.join(' ');
      if (msg.includes('CRT Screen loop halted')) {
        loopErrors.push(msg);
      }
    };

    // Execute IIFE
    new Function(code)();

    let t = 0;
    // Step 1: Idle state simulation (10 seconds)
    for (let i = 0; i < 300; i++) {
      t += 33.3;
      const cbs = rafCallbacks.slice();
      rafCallbacks.length = 0;
      for (const cb of cbs) cb(t);
    }

    // Step 2: Song begins (emptied -> play events)
    if (audioListeners['emptied']) audioListeners['emptied']();
    if (audioListeners['play']) audioListeners['play']();

    // Step 3: Play state simulation across multiple pattern transitions (30 seconds)
    for (let i = 0; i < 900; i++) {
      t += 33.3;
      const cbs = rafCallbacks.slice();
      rafCallbacks.length = 0;
      for (const cb of cbs) cb(t);
    }

    // Step 4: Pause and resume simulation
    if (audioListeners['pause']) audioListeners['pause']();
    for (let i = 0; i < 60; i++) {
      t += 33.3;
      const cbs = rafCallbacks.slice();
      rafCallbacks.length = 0;
      for (const cb of cbs) cb(t);
    }

    if (audioListeners['playing']) audioListeners['playing']();
    for (let i = 0; i < 60; i++) {
      t += 33.3;
      const cbs = rafCallbacks.slice();
      rafCallbacks.length = 0;
      for (const cb of cbs) cb(t);
    }

    assert.strictEqual(loopErrors.length, 0, `Expected 0 loop errors, got: ${loopErrors.join(', ')}`);
    assert.ok(rafCallbacks.length > 0, 'Animation loop must remain active and scheduled');
  } finally {
    global.window = originalWindow;
    global.document = originalDocument;
    global.requestAnimationFrame = originalRaf;
    global.cancelAnimationFrame = originalCaf;
    console.warn = originalWarn;
  }
});

test('build check - device-crt batches off-dots when moveTo is available and caps DPR to 1 in compact 3D mode', () => {
  const code = fs.readFileSync('js/device-crt.js', 'utf8');
  const rafCallbacks = [];
  let crtCanvasMock = null;
  let fillCalls = 0;

  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalRaf = global.requestAnimationFrame;
  const originalCaf = global.cancelAnimationFrame;

  try {
    global.window = {
      innerWidth: 390,
      devicePixelRatio: 3,
      matchMedia: (q) => ({ matches: q === '(pointer: coarse)', addEventListener: () => {} }),
      addEventListener: () => {}
    };
    global.document = {
      readyState: 'complete',
      body: { classList: { contains: (c) => c === 'is-3d-active' } },
      querySelector: (sel) => {
        if (sel === '#crt-screen') {
          crtCanvasMock = {
            width: 0,
            height: 0,
            getContext: () => ({
              fillRect: () => {},
              beginPath: () => {},
              moveTo: () => {},
              arc: () => {},
              fill: () => { fillCalls++; }
            }),
            getBoundingClientRect: () => ({ width: 480, height: 300 })
          };
          return crtCanvasMock;
        }
        return null;
      },
      addEventListener: () => {}
    };
    global.requestAnimationFrame = (cb) => { rafCallbacks.push(cb); return rafCallbacks.length; };
    global.cancelAnimationFrame = () => {};

    new Function(code)();
    assert.strictEqual(crtCanvasMock.width, 480, 'Compact 3D mode must cap CRT canvas DPR to 1 (480px)');
    assert.strictEqual(crtCanvasMock.height, 300, 'Compact 3D mode must cap CRT canvas DPR to 1 (300px)');

    // Execute one idle frame and verify batched off-dot rendering uses far fewer than 1440 fill() calls
    fillCalls = 0;
    rafCallbacks.shift()(33.3);
    assert.ok(fillCalls < 120, `Expected batched off-dot rendering (< 120 fill calls in idle), got ${fillCalls}`);
  } finally {
    global.window = originalWindow;
    global.document = originalDocument;
    global.requestAnimationFrame = originalRaf;
    global.cancelAnimationFrame = originalCaf;
  }
});

test('build check - device-crt renders compact stationary top-left dot-matrix track badge only in Retro Console mode', () => {
  const code = fs.readFileSync('js/device-crt.js', 'utf8');
  const rafCallbacks = [];
  const fillStylesUsed = [];
  const arcCoords = [];
  const backdropRects = [];

  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalRaf = global.requestAnimationFrame;
  const originalCaf = global.cancelAnimationFrame;

  try {
    let currentVariant = 'retro';
    let currentTrack = { title: 'HI', artist: 'ACE' };

    global.window = {
      innerWidth: 1200,
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      addEventListener: () => {},
      HealersPlayer: { getState: () => ({ track: currentTrack }) }
    };

    const mockCtx = {
      _fillStyle: '',
      set fillStyle(v) { this._fillStyle = v; },
      get fillStyle() { return this._fillStyle; },
      fillRect: (x, y, w, h) => {
        if (String(mockCtx._fillStyle).startsWith('rgba(8, 9, 16,')) {
          backdropRects.push({ x, y, w, h, fill: mockCtx._fillStyle });
        }
      },
      beginPath: () => {},
      moveTo: () => {},
      arc: (x, y, r) => {
        if (mockCtx._fillStyle === '#FFFFFF' || mockCtx._fillStyle === '#E2C6FF') {
          arcCoords.push({ style: mockCtx._fillStyle, x, y, r });
        }
      },
      fill: () => {
        fillStylesUsed.push(mockCtx._fillStyle);
      }
    };

    global.document = {
      readyState: 'complete',
      body: {
        dataset: {
          get playerVariant() { return currentVariant; }
        },
        classList: { contains: (c) => c === 'is-3d-active' }
      },
      querySelector: (sel) => (sel === '#crt-screen' ? {
        width: 480,
        height: 300,
        getContext: () => mockCtx,
        getBoundingClientRect: () => ({ width: 480, height: 300 })
      } : null),
      getElementById: () => null,
      addEventListener: () => {}
    };
    global.requestAnimationFrame = (cb) => { rafCallbacks.push(cb); return rafCallbacks.length; };
    global.cancelAnimationFrame = () => {};

    new Function(code)();
    rafCallbacks.shift()(33.3);

    assert.ok(fillStylesUsed.includes('#FFFFFF'), 'Retro mode must render batched white title LED dots');
    assert.ok(fillStylesUsed.includes('#E2C6FF'), 'Retro mode must render batched lavender artist LED dots');
    assert.ok(backdropRects.length === 1, 'Retro mode must draw a single translucent dark corner backdrop');
    assert.ok(backdropRects[0].x < 30 && backdropRects[0].y < 30, 'Backdrop must sit in the top-left corner');
    assert.ok(backdropRects[0].w <= 480 * 0.72 && backdropRects[0].h < 90, 'Badge must remain compact in the top-left corner');

    // Verify compact reduced dot radii (< full 48x30 cell dot radius of 3.6px at 480px) and top-left placement
    const titleDots = arcCoords.filter((d) => d.style === '#FFFFFF');
    const artistDots = arcCoords.filter((d) => d.style === '#E2C6FF');
    assert.ok(titleDots.length > 0 && titleDots.every((d) => d.y < 50 && d.x < 120 && d.r < 2.2));
    assert.ok(artistDots.length > 0 && artistDots.every((d) => d.y < 85 && d.x < 120 && d.r < 2.0));

    // Verify long title truncates cleanly and remains stationary across frames (no marquee motion)
    currentTrack = { title: 'BOHEMIAN RHAPSODY DELUXE EDITION', artist: 'QUEEN SYMPHONIC BAND' };
    arcCoords.length = 0;
    rafCallbacks.shift()(500);
    const firstFrameSnapshot = arcCoords.map((d) => `${d.style}:${d.x.toFixed(2)},${d.y.toFixed(2)}`);

    arcCoords.length = 0;
    rafCallbacks.shift()(2500);
    const laterFrameSnapshot = arcCoords.map((d) => `${d.style}:${d.x.toFixed(2)},${d.y.toFixed(2)}`);
    assert.deepStrictEqual(laterFrameSnapshot, firstFrameSnapshot, 'Corner dot-matrix text must remain stationary across frames');
    assert.ok(arcCoords.every((d) => d.x < 480 * 0.75 && d.y < 100));

    // Switching out of Retro mode disables on-screen dot text overlay
    currentVariant = 'black';
    fillStylesUsed.length = 0;
    backdropRects.length = 0;
    rafCallbacks.shift()(2550);
    assert.strictEqual(fillStylesUsed.includes('#FFFFFF'), false);
    assert.strictEqual(fillStylesUsed.includes('#E2C6FF'), false);
    assert.strictEqual(backdropRects.length, 0);
  } finally {
    global.window = originalWindow;
    global.document = originalDocument;
    global.requestAnimationFrame = originalRaf;
    global.cancelAnimationFrame = originalCaf;
  }
});
