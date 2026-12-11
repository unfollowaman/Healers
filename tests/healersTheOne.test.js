import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import {
  HealersTheOnePlayer,
  formatElapsedTime,
  formatRemainingTime
} from '../js/healers-the-one.js';
import { createHealers3DHost } from '../js/device-3d.js';

function createDomHarness({ reducedMotion = false, crtWidth = 600, crtHeight = 360 } = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const mqlListeners = new Set();
  const rafQueue = [];
  const drawImageCalls = [];
  const fillRectCalls = [];
  const createdImages = [];
  const roInstances = [];
  let nextRafId = 1;
  let currentReducedMotion = reducedMotion;

  const makeMockEl = (tag) => {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const styleProps = {};
    const children = [];
    let innerHTMLVal = '';

    const el = {
      tagName: String(tag).toUpperCase(),
      type: '',
      min: '',
      max: '',
      step: '',
      value: '',
      disabled: false,
      hidden: false,
      src: '',
      alt: '',
      decoding: '',
      width: 0,
      height: 0,
      clientWidth: 360,
      clientHeight: 360,
      children,
      parentElement: null,
      ownerDocument: null,
      style: {
        _props: styleProps,
        setProperty(k, v) { styleProps[k] = String(v); },
        getPropertyValue(k) { return styleProps[k] || ''; }
      },
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (force) {
            classes.add(c);
          } else {
            classes.delete(c);
          }
        },
        contains: (c) => classes.has(c)
      },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set innerHTML(v) {
        innerHTMLVal = String(v);
        if (v === '') children.length = 0;
      },
      get innerHTML() {
        return innerHTMLVal;
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => {
        attrs.delete(k);
        if (k === 'src') el.src = '';
      },
      appendChild: (child) => {
        child.parentElement = el;
        children.push(child);
        return child;
      },
      addEventListener: (t, fn) => {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      removeEventListener: (t, fn) => {
        if (listeners.has(t)) {
          listeners.set(t, listeners.get(t).filter((f) => f !== fn));
        }
      },
      dispatchEvent: (ev) => {
        const event = { target: el, preventDefault() {}, stopPropagation() {}, ...ev };
        for (const fn of (listeners.get(event.type) || []).slice()) fn(event);
      },
      click: () => {
        el.dispatchEvent({ type: 'click' });
      },
      getBoundingClientRect: () => ({ width: 360, height: 360 }),
      getContext: (kind) => {
        if (kind !== '2d') return null;
        return {
          fillStyle: '',
          fillRect: (...args) => fillRectCalls.push(args),
          drawImage: (...args) => drawImageCalls.push(args)
        };
      },
      _listeners: listeners
    };
    return el;
  };

  const mockDoc = {
    hidden: false,
    createElement: (tag) => {
      const el = makeMockEl(tag);
      el.ownerDocument = mockDoc;
      return el;
    },
    addEventListener: (t, fn) => {
      if (!docListeners.has(t)) docListeners.set(t, []);
      docListeners.get(t).push(fn);
    },
    removeEventListener: (t, fn) => {
      if (docListeners.has(t)) {
        docListeners.set(t, docListeners.get(t).filter((f) => f !== fn));
      }
    },
    dispatchEvent: (ev) => {
      for (const fn of (docListeners.get(ev.type) || []).slice()) fn(ev);
    }
  };

  const mockWindow = {
    devicePixelRatio: 1,
    matchMedia: (query) => {
      if (query === '(prefers-reduced-motion: reduce)') {
        return {
          get matches() { return currentReducedMotion; },
          addEventListener: (_t, fn) => mqlListeners.add(fn),
          removeEventListener: (_t, fn) => mqlListeners.delete(fn)
        };
      }
      return { matches: false, addEventListener() {}, removeEventListener() {} };
    },
    addEventListener: (t, fn) => {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    removeEventListener: (t, fn) => {
      if (winListeners.has(t)) {
        winListeners.set(t, winListeners.get(t).filter((f) => f !== fn));
      }
    },
    dispatchEvent: (ev) => {
      for (const fn of (winListeners.get(ev.type) || []).slice()) fn(ev);
    }
  };

  class MockImage {
    constructor() {
      this.onload = null;
      this.onerror = null;
      this.decoding = '';
      this.naturalWidth = 512;
      this.naturalHeight = 512;
      this._src = '';
      createdImages.push(this);
    }
    set src(val) {
      this._src = val;
    }
    get src() {
      return this._src;
    }
  }

  class MockResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      roInstances.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
  }

  const crtCanvas = { width: crtWidth, height: crtHeight };
  const container = mockDoc.createElement('div');
  container.id = 'the-one-host';

  const findByClass = (root, cls) => {
    if (!root) return null;
    if (root.classList?.contains(cls)) return root;
    for (const c of root.children || []) {
      const found = findByClass(c, cls);
      if (found) return found;
    }
    return null;
  };

  const countListeners = (map) => {
    let total = 0;
    for (const list of map.values()) total += list.length;
    return total;
  };

  return {
    mockDoc,
    mockWindow,
    MockImage,
    MockResizeObserver,
    crtCanvas,
    container,
    rafQueue,
    drawImageCalls,
    fillRectCalls,
    createdImages,
    roInstances,
    docListeners,
    winListeners,
    mqlListeners,
    findByClass,
    countDocListeners: () => countListeners(docListeners),
    countWinListeners: () => countListeners(winListeners),
    setReducedMotion: (val) => {
      currentReducedMotion = Boolean(val);
      for (const fn of Array.from(mqlListeners)) fn({ matches: currentReducedMotion });
    },
    requestAnimationFrame: (cb) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    },
    cancelAnimationFrame: (id) => {
      const idx = rafQueue.findIndex((item) => item.id === id);
      if (idx !== -1) rafQueue.splice(idx, 1);
    },
    stepRaf: (ts = 40) => {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const item of batch) item.cb(ts);
    }
  };
}

test('healers-the-one: Node-safe import, time formatting helpers, and constructor guard', () => {
  assert.strictEqual(typeof HealersTheOnePlayer, 'function');
  assert.strictEqual(formatElapsedTime(183), '3:03');
  assert.strictEqual(formatElapsedTime(0), '0:00');
  assert.strictEqual(formatElapsedTime(-10), '0:00');
  assert.strictEqual(formatElapsedTime(NaN), '0:00');

  assert.strictEqual(formatRemainingTime(183, 354), '-2:51');
  assert.strictEqual(formatRemainingTime(0, 354), '-5:54');
  assert.strictEqual(formatRemainingTime(400, 354), '-0:00');
  assert.strictEqual(formatRemainingTime(10, 0), '-0:00');
  assert.strictEqual(formatRemainingTime(10, NaN), '-0:00');

  let fallbackErr = null;
  assert.throws(() => new HealersTheOnePlayer({ onFallback: (e) => { fallbackErr = e; } }), /container is required/i);
  assert.ok(fallbackErr instanceof Error);
});

test('healers-the-one: DOM structure, metadata, 5 controls without queue/lossless, and action wiring', () => {
  const h = createDomHarness();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevImg = globalThis.Image;
  const prevRo = globalThis.ResizeObserver;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  globalThis.document = h.mockDoc;
  globalThis.window = h.mockWindow;
  globalThis.Image = h.MockImage;
  globalThis.ResizeObserver = h.MockResizeObserver;
  globalThis.requestAnimationFrame = h.requestAnimationFrame;
  globalThis.cancelAnimationFrame = h.cancelAnimationFrame;

  const actions = [];
  try {
    const player = new HealersTheOnePlayer({
      container: h.container,
      crtCanvas: h.crtCanvas,
      initialState: {
        track: { id: 't1', fileId: 'f1', coverFileId: null, title: 'Casimir Pulaski Day', artist: 'Sufjan Stevens', duration: 354 },
        isPlaying: false,
        currentTime: 183,
        duration: 354,
        shuffle: false,
        repeat: 'off'
      },
      callbacks: {
        onShuffleToggle: () => actions.push('shuffle'),
        onPrevious: () => actions.push('prev'),
        onPlayPause: () => actions.push('playPause'),
        onNext: () => actions.push('next'),
        onRepeatToggle: () => actions.push('repeat')
      }
    });

    const card = h.findByClass(h.container, 'the-one-card');
    const titleEl = h.findByClass(h.container, 'the-one-title');
    const artistEl = h.findByClass(h.container, 'the-one-artist');
    const elapsedEl = h.findByClass(h.container, 'the-one-elapsed');
    const remainingEl = h.findByClass(h.container, 'the-one-remaining');
    const controlsEl = h.findByClass(h.container, 'the-one-controls');

    assert.ok(card);
    assert.strictEqual(titleEl.textContent, 'Casimir Pulaski Day');
    assert.strictEqual(artistEl.textContent, 'Sufjan Stevens');
    assert.strictEqual(elapsedEl.textContent, '3:03');
    assert.strictEqual(remainingEl.textContent, '-2:51');

    // No Lossless indicator anywhere
    const collectText = (node) => [node.textContent || '', ...(node.children || []).map(collectText)].join(' ');
    assert.strictEqual(/lossless/i.test(collectText(card)), false, 'Card must never render Lossless text or badge');

    // Exactly 5 controls in required order: Shuffle, Previous, Play/Pause, Next, Repeat
    assert.strictEqual(controlsEl.children.length, 5);
    assert.deepStrictEqual(
      controlsEl.children.map((b) => b.className),
      [
        'the-one-btn the-one-shuffle-btn',
        'the-one-btn the-one-prev-btn',
        'the-one-btn the-one-play-btn',
        'the-one-btn the-one-next-btn',
        'the-one-btn the-one-repeat-btn'
      ]
    );

    controlsEl.children.forEach((btn) => btn.click());
    assert.deepStrictEqual(actions, ['shuffle', 'prev', 'playPause', 'next', 'repeat']);

    // State sync for play/pause, shuffle, repeat ('off' -> 'all' -> 'one'), and unknown duration
    player.setState({
      track: { id: 't1', fileId: 'f1', coverFileId: null, title: 'Casimir Pulaski Day', artist: 'Sufjan Stevens', duration: 0 },
      isPlaying: true,
      currentTime: 0,
      duration: 0,
      shuffle: true,
      repeat: 'one'
    });

    const [shuffleBtn, , playBtn, , repeatBtn] = controlsEl.children;
    const repeatBadge = h.findByClass(repeatBtn, 'the-one-repeat-badge');
    const scrubber = h.findByClass(h.container, 'the-one-scrubber');

    assert.strictEqual(playBtn.getAttribute('aria-label'), 'Pause');
    assert.strictEqual(playBtn.classList.contains('is-playing'), true);
    assert.strictEqual(shuffleBtn.getAttribute('aria-pressed'), 'true');
    assert.strictEqual(shuffleBtn.getAttribute('aria-label'), 'Shuffle on');
    assert.strictEqual(repeatBtn.getAttribute('aria-pressed'), 'true');
    assert.strictEqual(repeatBtn.getAttribute('aria-label'), 'Repeat current song');
    assert.strictEqual(repeatBadge.hidden, false);
    assert.strictEqual(elapsedEl.textContent, '0:00');
    assert.strictEqual(remainingEl.textContent, '-0:00');
    assert.strictEqual(scrubber.disabled, true);

    player.setState({
      track: { id: 't1', fileId: 'f1', coverFileId: null, title: 'Casimir Pulaski Day', artist: 'Sufjan Stevens', duration: 354 },
      isPlaying: false,
      currentTime: 10,
      duration: 354,
      shuffle: false,
      repeat: 'all'
    });
    assert.strictEqual(repeatBtn.getAttribute('aria-label'), 'Repeat all');
    assert.strictEqual(repeatBadge.hidden, true);
    assert.strictEqual(scrubber.disabled, false);

    player.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.Image = prevImg;
    globalThis.ResizeObserver = prevRo;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
});

test('healers-the-one: artwork load, error/invalid fallback, stale load cancellation, and visualizer center-crop lifecycle', () => {
  const h = createDomHarness({ crtWidth: 600, crtHeight: 360 });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevImg = globalThis.Image;
  const prevRo = globalThis.ResizeObserver;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  globalThis.document = h.mockDoc;
  globalThis.window = h.mockWindow;
  globalThis.Image = h.MockImage;
  globalThis.ResizeObserver = h.MockResizeObserver;
  globalThis.requestAnimationFrame = h.requestAnimationFrame;
  globalThis.cancelAnimationFrame = h.cancelAnimationFrame;

  try {
    const player = new HealersTheOnePlayer({
      container: h.container,
      crtCanvas: h.crtCanvas,
      initialState: {
        track: { id: 't1', fileId: 'f1', coverFileId: 'cov-1', title: 'Track One', artist: 'Artist One', duration: 200 },
        isPlaying: true,
        currentTime: 0,
        duration: 200
      }
    });

    const card = h.findByClass(h.container, 'the-one-card');
    const artworkImg = h.findByClass(h.container, 'the-one-artwork');

    // 1. While Track One artwork is loading, fallback visualizer runs & center-crops 600x360 -> 360x360 at sx=120, sy=0
    assert.strictEqual(card.getAttribute('data-has-artwork'), 'false');
    assert.strictEqual(artworkImg.hidden, true);
    assert.strictEqual(h.rafQueue.length, 1);
    assert.ok(h.drawImageCalls.length >= 1);
    const [srcArg, sx, sy, sw, sh] = h.drawImageCalls[0];
    assert.strictEqual(srcArg, h.crtCanvas);
    assert.strictEqual(sx, 120);
    assert.strictEqual(sy, 0);
    assert.strictEqual(sw, 360);
    assert.strictEqual(sh, 360);

    // 2. Rapid track skip to Track Two before Track One finishes loading
    const loaderOne = h.createdImages[0];
    assert.strictEqual(loaderOne.src, '/api/cover?file_id=cov-1');

    player.setState({
      track: { id: 't2', fileId: 'f2', coverFileId: 'cov-2', title: 'Track Two', artist: 'Artist Two', duration: 180 },
      isPlaying: true,
      currentTime: 0,
      duration: 180
    });
    const loaderTwo = h.createdImages[1];
    assert.strictEqual(loaderTwo.src, '/api/cover?file_id=cov-2');

    // Stale Track One load firing late must be ignored
    assert.strictEqual(loaderOne.onload, null, 'Previous pending loader must have onload detached');
    assert.strictEqual(card.getAttribute('data-has-artwork'), 'false');

    // Track Two resolves -> artwork shown & mirror rAF loop stops
    loaderTwo.onload();
    assert.strictEqual(card.getAttribute('data-has-artwork'), 'true');
    assert.strictEqual(artworkImg.hidden, false);
    assert.strictEqual(artworkImg.src, '/api/cover?file_id=cov-2');
    assert.strictEqual(h.rafQueue.length, 0, 'Visualizer rAF loop must stop when artwork is displayed');

    // 3. Switch to Track Three with missing coverFileId -> clears artwork immediately & resumes fallback loop
    player.setState({
      track: { id: 't3', fileId: 'f3', coverFileId: null, title: 'Track Three', artist: 'Artist Three', duration: 150 },
      isPlaying: true,
      currentTime: 0,
      duration: 150
    });
    assert.strictEqual(card.getAttribute('data-has-artwork'), 'false');
    assert.strictEqual(artworkImg.hidden, true);
    assert.strictEqual(artworkImg.src, '');
    assert.strictEqual(h.rafQueue.length, 1);

    // 4. Page hidden pauses mirror loop; visible resumes it
    h.mockDoc.hidden = true;
    h.mockDoc.dispatchEvent({ type: 'visibilitychange' });
    assert.strictEqual(h.rafQueue.length, 0);

    h.mockDoc.hidden = false;
    h.mockDoc.dispatchEvent({ type: 'visibilitychange' });
    assert.strictEqual(h.rafQueue.length, 1);

    // 5. Image error or 0x0 natural dimensions retains fallback
    player.setState({
      track: { id: 't4', fileId: 'f4', coverFileId: 'cov-bad', title: 'Track Four', artist: 'Artist Four', duration: 150 },
      isPlaying: true,
      currentTime: 0,
      duration: 150
    });
    h.createdImages[2].onerror();
    assert.strictEqual(card.getAttribute('data-has-artwork'), 'false');
    assert.strictEqual(artworkImg.hidden, true);

    player.setState({
      track: { id: 't5', fileId: 'f5', coverFileId: 'cov-empty', title: 'Track Five', artist: 'Artist Five', duration: 150 },
      isPlaying: true,
      currentTime: 0,
      duration: 150
    });
    h.createdImages[3].naturalWidth = 0;
    h.createdImages[3].naturalHeight = 0;
    h.createdImages[3].onload();
    assert.strictEqual(card.getAttribute('data-has-artwork'), 'false');
    assert.strictEqual(artworkImg.hidden, true);

    player.destroy();
    assert.strictEqual(h.rafQueue.length, 0);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.Image = prevImg;
    globalThis.ResizeObserver = prevRo;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
});

test('healers-the-one: reduced-motion renders single static frame without continuous rAF', () => {
  const h = createDomHarness({ reducedMotion: true });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevImg = globalThis.Image;
  const prevRo = globalThis.ResizeObserver;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  globalThis.document = h.mockDoc;
  globalThis.window = h.mockWindow;
  globalThis.Image = h.MockImage;
  globalThis.ResizeObserver = h.MockResizeObserver;
  globalThis.requestAnimationFrame = h.requestAnimationFrame;
  globalThis.cancelAnimationFrame = h.cancelAnimationFrame;

  try {
    const player = new HealersTheOnePlayer({
      container: h.container,
      crtCanvas: h.crtCanvas,
      initialState: {
        track: { id: 't1', fileId: 'f1', coverFileId: null, title: 'Static', artist: 'Artist', duration: 100 },
        isPlaying: true,
        currentTime: 0,
        duration: 100
      }
    });

    assert.strictEqual(h.drawImageCalls.length, 1, 'Must draw static initial frame');
    assert.strictEqual(h.rafQueue.length, 0, 'Must not schedule continuous rAF under reduced motion');

    // Disabling reduced motion starts continuous rAF; re-enabling stops it cleanly
    h.setReducedMotion(false);
    assert.strictEqual(h.rafQueue.length, 1);
    h.stepRaf(50);
    assert.strictEqual(h.rafQueue.length, 1);

    h.setReducedMotion(true);
    assert.strictEqual(h.rafQueue.length, 0);

    player.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.Image = prevImg;
    globalThis.ResizeObserver = prevRo;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
});

test('healers-the-one: seek preview, commit without double-fire, pointercancel, and destroy-mid-drag cancel', () => {
  const h = createDomHarness();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevImg = globalThis.Image;
  const prevRo = globalThis.ResizeObserver;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  globalThis.document = h.mockDoc;
  globalThis.window = h.mockWindow;
  globalThis.Image = h.MockImage;
  globalThis.ResizeObserver = h.MockResizeObserver;
  globalThis.requestAnimationFrame = h.requestAnimationFrame;
  globalThis.cancelAnimationFrame = h.cancelAnimationFrame;

  const seekEvents = [];
  try {
    const player = new HealersTheOnePlayer({
      container: h.container,
      crtCanvas: h.crtCanvas,
      initialState: {
        track: { id: 't1', fileId: 'f1', coverFileId: null, title: 'Seek', artist: 'Artist', duration: 200 },
        isPlaying: true,
        currentTime: 20,
        duration: 200
      },
      callbacks: {
        onSeekPreview: (s) => seekEvents.push(['preview', s]),
        onSeekCommit: (s) => seekEvents.push(['commit', s]),
        onSeekCancel: () => seekEvents.push(['cancel'])
      }
    });

    const scrubber = h.findByClass(h.container, 'the-one-scrubber');
    const elapsedEl = h.findByClass(h.container, 'the-one-elapsed');
    const remainingEl = h.findByClass(h.container, 'the-one-remaining');

    // 1. Pointer drag -> preview -> incoming timeupdate ignored while scrubbing -> pointerup commits once
    scrubber.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 7 });
    scrubber.value = '500'; // 50% of 200s = 100s
    scrubber.dispatchEvent({ type: 'input' });
    assert.deepStrictEqual(seekEvents, [['preview', 100]]);
    assert.strictEqual(elapsedEl.textContent, '1:40');
    assert.strictEqual(remainingEl.textContent, '-1:40');

    // Incoming stale progress tick during scrub does not overwrite preview
    player.setState({
      track: { id: 't1', fileId: 'f1', coverFileId: null, title: 'Seek', artist: 'Artist', duration: 200 },
      isPlaying: true,
      isSeeking: true,
      currentTime: 22,
      duration: 200
    });
    assert.strictEqual(elapsedEl.textContent, '1:40');

    h.mockWindow.dispatchEvent({ type: 'pointerup', pointerId: 7 });
    scrubber.dispatchEvent({ type: 'change' }); // Trailing browser change must not double-commit
    assert.deepStrictEqual(seekEvents, [['preview', 100], ['commit', 100]]);

    // 2. pointercancel restores currentTime and calls onSeekCancel
    seekEvents.length = 0;
    scrubber.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 8 });
    scrubber.value = '750';
    scrubber.dispatchEvent({ type: 'input' });
    h.mockWindow.dispatchEvent({ type: 'pointercancel', pointerId: 8 });
    assert.deepStrictEqual(seekEvents, [['preview', 150], ['cancel']]);
    assert.strictEqual(elapsedEl.textContent, '0:22');

    // 3. destroy() mid-drag cancels cleanly and removes all listeners/observers/rAF
    seekEvents.length = 0;
    scrubber.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 9 });
    scrubber.value = '250';
    scrubber.dispatchEvent({ type: 'input' });
    player.destroy();
    assert.deepStrictEqual(seekEvents, [['preview', 50], ['cancel']]);
    assert.strictEqual(h.countDocListeners(), 0);
    assert.strictEqual(h.countWinListeners(), 0);
    assert.strictEqual(h.mqlListeners.size, 0);
    assert.strictEqual(h.roInstances.every((r) => r.disconnected), true);
    assert.strictEqual(h.rafQueue.length, 0);
    assert.strictEqual(h.container.children.length, 0);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.Image = prevImg;
    globalThis.ResizeObserver = prevRo;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
});

test('healers-the-one: repeated Healers3DHost entry/exit leaks zero listeners/rAF and creates zero audio/WebGL resources', async () => {
  const h = createDomHarness();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevImg = globalThis.Image;
  const prevRo = globalThis.ResizeObserver;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const prevStorage = globalThis.localStorage;

  const activeClasses = new Set();
  const bodyDataset = {};
  const stageAttrs = new Map();
  const theOneStageAttrs = new Map();
  const canvasHostEl = { innerHTML: '', classList: { remove() {} } };
  const subListeners = new Set();
  let threeLoads = 0;

  const fullDoc = {
    ...h.mockDoc,
    getElementById: (id) => {
      if (id === 'canvas-host') return canvasHostEl;
      if (id === 'the-one-host') return h.container;
      if (id === 'crt-screen') return h.crtCanvas;
      if (id === 'player-3d-stage') {
        return { dataset: {}, setAttribute: (k, v) => stageAttrs.set(k, v), removeAttribute: (k) => stageAttrs.delete(k) };
      }
      if (id === 'player-the-one-stage') {
        return { dataset: {}, setAttribute: (k, v) => theOneStageAttrs.set(k, v), removeAttribute: (k) => theOneStageAttrs.delete(k) };
      }
      return null;
    },
    body: {
      dataset: bodyDataset,
      classList: {
        add: (c) => activeClasses.add(c),
        remove: (c) => activeClasses.delete(c),
        contains: (c) => activeClasses.has(c)
      }
    }
  };

  const fullWin = {
    ...h.mockWindow,
    location: { search: '' },
    HealersPlayer: {
      getState: () => ({
        track: { id: 't1', fileId: 'f1', coverFileId: null, title: 'Loop', artist: 'Healers', duration: 120 },
        isPlaying: true,
        currentTime: 30,
        duration: 120,
        shuffle: false,
        repeat: 'off'
      }),
      subscribe: (fn) => {
        subListeners.add(fn);
        return () => subListeners.delete(fn);
      },
      actions: {
        togglePlayPause() {},
        playPrev() {},
        playNext() {},
        toggleShuffle() {},
        cycleRepeatMode() {},
        toggleQueue() {},
        setSeekingPreview() {},
        seekToSeconds() {}
      }
    }
  };

  globalThis.document = fullDoc;
  globalThis.window = fullWin;
  globalThis.Image = h.MockImage;
  globalThis.ResizeObserver = h.MockResizeObserver;
  globalThis.requestAnimationFrame = h.requestAnimationFrame;
  globalThis.cancelAnimationFrame = h.cancelAnimationFrame;
  globalThis.localStorage = { data: { healers_player_mode: '2d' }, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = String(v); } };

  try {
    const settle = async (promise) => {
      let settled = false;
      promise.finally(() => { settled = true; });
      for (let i = 0; i < 10 && !settled; i++) {
        await new Promise((r) => setImmediate(r));
        if (!settled && h.rafQueue.length > 0) {
          h.stepRaf(40);
        }
      }
      return promise;
    };

    const host = await settle(createHealers3DHost({
      loadThree: async () => { threeLoads++; throw new Error('Must not load Three.js'); },
      loadTheOnePlayer: async () => import('../js/healers-the-one.js')
    }));

    for (let i = 0; i < 4; i++) {
      assert.strictEqual(await settle(host.setMode('the-one')), true);
      assert.strictEqual(host.getMode(), 'the-one');
      assert.strictEqual(host.is3DActive(), false);
      assert.strictEqual(subListeners.size, 1);
      assert.strictEqual(h.rafQueue.length, 1);

      assert.strictEqual(await settle(host.setMode('2d')), true);
      assert.strictEqual(host.getMode(), '2d');
      assert.strictEqual(subListeners.size, 0);
      assert.strictEqual(h.rafQueue.length, 0);
      assert.strictEqual(h.countWinListeners(), 0);
      assert.strictEqual(h.mqlListeners.size, 0);
      assert.strictEqual(h.roInstances.every((r) => r.disconnected), true);
    }

    assert.strictEqual(threeLoads, 0);
    host.destroy();
    assert.strictEqual(h.countDocListeners(), 0);

    // Static architecture assertion: zero audio elements, AudioContext analysers, Three.js imports, or WebGL contexts in js/healers-the-one.js
    const src = fs.readFileSync('js/healers-the-one.js', 'utf8');
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.strictEqual(/new\s+Audio\b|<audio|createAnalyser|from\s+['"]three|import\(['"]three|webgl/i.test(codeOnly), false);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.Image = prevImg;
    globalThis.ResizeObserver = prevRo;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
    globalThis.localStorage = prevStorage;
  }
});

test('healers-the-one: state updates during pending artwork load, track change mid-scrub, and destroy during pending load', () => {
  const h = createDomHarness();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevImg = globalThis.Image;
  const prevRo = globalThis.ResizeObserver;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  globalThis.document = h.mockDoc;
  globalThis.window = h.mockWindow;
  globalThis.Image = h.MockImage;
  globalThis.ResizeObserver = h.MockResizeObserver;
  globalThis.requestAnimationFrame = h.requestAnimationFrame;
  globalThis.cancelAnimationFrame = h.cancelAnimationFrame;

  const seekEvents = [];
  const clicks = [];
  try {
    const player = new HealersTheOnePlayer({
      container: h.container,
      crtCanvas: h.crtCanvas,
      initialState: {
        track: { id: 't1', fileId: 'f1', coverFileId: 'cov-1', title: 'Loading Art', artist: 'Artist', duration: 200 },
        isPlaying: false,
        currentTime: 10,
        duration: 200,
        shuffle: false,
        repeat: 'off'
      },
      callbacks: {
        onPlayPause: () => clicks.push('play'),
        onSeekPreview: (s) => seekEvents.push(['preview', s]),
        onSeekCommit: (s) => seekEvents.push(['commit', s]),
        onSeekCancel: () => seekEvents.push(['cancel'])
      }
    });

    assert.strictEqual(h.createdImages.length, 1);
    const pendingLoader1 = h.createdImages[0];
    const playBtn = h.findByClass(h.container, 'the-one-play-btn');
    const shuffleBtn = h.findByClass(h.container, 'the-one-shuffle-btn');
    const repeatBtn = h.findByClass(h.container, 'the-one-repeat-btn');
    const elapsedEl = h.findByClass(h.container, 'the-one-elapsed');
    const remainingEl = h.findByClass(h.container, 'the-one-remaining');
    const scrubber = h.findByClass(h.container, 'the-one-scrubber');
    const card = h.findByClass(h.container, 'the-one-card');

    // 1. Shared-state updates for the SAME track while artwork is still loading must not cancel/recreate the loader
    player.setState({
      track: { id: 't1', fileId: 'f1', coverFileId: 'cov-1', title: 'Loading Art', artist: 'Artist', duration: 200 },
      isPlaying: true,
      currentTime: 50,
      duration: 200,
      shuffle: true,
      repeat: 'one'
    });
    assert.strictEqual(h.createdImages.length, 1);
    assert.strictEqual(playBtn.getAttribute('aria-label'), 'Pause');
    assert.strictEqual(shuffleBtn.getAttribute('aria-pressed'), 'true');
    assert.strictEqual(repeatBtn.getAttribute('aria-label'), 'Repeat current song');
    assert.strictEqual(elapsedEl.textContent, '0:50');
    assert.strictEqual(remainingEl.textContent, '-2:30');

    // Artwork finishes after those updates -> displays cleanly
    pendingLoader1.onload();
    assert.strictEqual(card.getAttribute('data-has-artwork'), 'true');

    // 2. Track change during an active scrub must cancel stale scrub, reset timeline, and ignore stale pointerup
    scrubber.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 12 });
    scrubber.value = '800';
    scrubber.dispatchEvent({ type: 'input' });
    assert.deepStrictEqual(seekEvents, [['preview', 160]]);

    player.setState({
      track: { id: 't2', fileId: 'f2', coverFileId: 'cov-2', title: 'Next Track', artist: 'Artist 2', duration: 100 },
      isPlaying: true,
      currentTime: 0,
      duration: 100,
      shuffle: true,
      repeat: 'one'
    });
    assert.deepStrictEqual(seekEvents, [['preview', 160], ['cancel']]);
    assert.strictEqual(elapsedEl.textContent, '0:00');
    assert.strictEqual(remainingEl.textContent, '-1:40');

    // Releasing stale pointer after track changed must NOT commit seek on Track 2
    h.mockWindow.dispatchEvent({ type: 'pointerup', pointerId: 12 });
    assert.deepStrictEqual(seekEvents, [['preview', 160], ['cancel']]);

    // 3. Destroying during pending image load prevents late onload/onerror from mutating or throwing
    const pendingLoader2 = h.createdImages[1];
    const savedOnload = pendingLoader2.onload;
    player.destroy();
    assert.strictEqual(pendingLoader2.onload, null);
    if (savedOnload) assert.doesNotThrow(() => savedOnload());

    // 4. Re-creating in same container fires callbacks once (no duplicate handlers)
    const player2 = new HealersTheOnePlayer({
      container: h.container,
      crtCanvas: h.crtCanvas,
      initialState: { track: { id: 't3', fileId: 'f3', coverFileId: null, title: 'Fresh', artist: 'A', duration: 60 }, isPlaying: false, currentTime: 0, duration: 60 },
      callbacks: { onPlayPause: () => clicks.push('play2') }
    });
    h.findByClass(h.container, 'the-one-play-btn').click();
    assert.deepStrictEqual(clicks, ['play2']);
    player2.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.Image = prevImg;
    globalThis.ResizeObserver = prevRo;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
});
