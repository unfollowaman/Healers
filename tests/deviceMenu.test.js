import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import { playerActions, playDeviceClickSound, toggleMute } from '../js/app.js';

test('device-menu: outside click dismisses open panel on mobile and desktop while preserving clicks on player pill', () => {
  const code = fs.readFileSync('js/device-menu.js', 'utf8');

  // Build minimal DOM tree for device-menu
  const listeners = {};
  const addEventListener = (type, fn, capture) => {
    listeners[type] = listeners[type] || [];
    listeners[type].push({ fn, capture: !!capture });
  };

  const createMockElement = (id, classNames = []) => {
    const classes = new Set(classNames);
    const attrs = new Map();
    let parent = null;
    const children = [];

    const el = {
      id,
      nodeType: 1,
      getAttribute: (k) => attrs.get(k) || null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c)
      },
      appendChild: (child) => {
        child.parentElement = el;
        children.push(child);
        return child;
      },
      addEventListener: (type, fn) => {},
      focus: () => { el.isFocused = true; },
      click: () => {},
      offsetHeight: 600,
      style: {
        setProperty: () => {},
        style: {}
      },
      closest: (selector) => {
        let curr = el;
        while (curr) {
          if (selector.includes('#' + curr.id)) return curr;
          for (const c of classes) {
            if (selector.includes('.' + c)) return curr;
          }
          curr = curr.parentElement;
        }
        return null;
      }
    };
    return el;
  };

  const panel = createMockElement('device-panel', ['device-panel']);
  const hamburgerBtn = createMockElement('hamburger-button', ['hamburger-btn']);
  const playerContainer = createMockElement('player-container', ['player-container']);
  const playerPill = createMockElement('player-pill', ['device-body', 'player-pill']);
  const deviceViews = createMockElement('device-views');
  const settingsView = createMockElement('device-settings-view');
  const tabSongs = createMockElement('tab-songs', ['device-tab']);
  tabSongs.setAttribute('data-view', 'songs');

  playerContainer.appendChild(playerPill);
  playerContainer.appendChild(panel);
  panel.appendChild(deviceViews);

  const body = createMockElement('body', ['device-ui']);
  body.appendChild(playerContainer);

  const elementsMap = {
    'device-panel': panel,
    'hamburger-button': hamburgerBtn,
    'player-container': playerContainer,
    'player-pill': playerPill,
    'device-views': deviceViews,
    'device-settings-view': settingsView,
    'tab-songs': tabSongs
  };

  const mockDoc = {
    readyState: 'complete',
    getElementById: (id) => elementsMap[id] || null,
    querySelector: (sel) => {
      if (sel === '.device-body') return playerPill;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener,
    body
  };

  const mockWindow = {
    innerWidth: 1024,
    innerHeight: 768,
    addEventListener: () => {},
    document: mockDoc,
    requestAnimationFrame: (cb) => { cb(); return 1; },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    }
  };

  const sandbox = {
    window: mockWindow,
    document: mockDoc,
    MutationObserver: mockWindow.MutationObserver,
    requestAnimationFrame: mockWindow.requestAnimationFrame
  };

  vm.runInNewContext(code, sandbox);

  const clickListeners = listeners['click'] || [];
  assert.ok(clickListeners.length >= 2, 'Must have capture hamburger listener and outside click listener');

  const dispatchClick = (targetEl) => {
    const event = {
      target: targetEl,
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault: () => { event.defaultPrevented = true; },
      stopPropagation: () => { event.propagationStopped = true; },
      composedPath: () => {
        const path = [];
        let curr = targetEl;
        while (curr) {
          path.push(curr);
          curr = curr.parentElement;
        }
        return path;
      }
    };

    // Run capture listeners first
    for (const l of clickListeners) {
      if (l.capture) {
        l.fn(event);
        if (event.propagationStopped) break;
      }
    }
    // If not stopped, run bubble listeners
    if (!event.propagationStopped) {
      for (const l of clickListeners) {
        if (!l.capture) {
          l.fn(event);
        }
      }
    }
  };

  // 1. Initial state: panel is closed
  assert.strictEqual(panel.classList.contains('is-open'), false);

  // 2. Click hamburger button to open panel
  dispatchClick(hamburgerBtn);
  assert.strictEqual(panel.classList.contains('is-open'), true, 'Panel should be open after hamburger click');
  assert.strictEqual(body.classList.contains('device-menu-open'), true);

  // 3. Click inside panel -> panel must remain open
  const childInsidePanel = createMockElement('song-row');
  panel.appendChild(childInsidePanel);
  dispatchClick(childInsidePanel);
  assert.strictEqual(panel.classList.contains('is-open'), true, 'Panel must remain open on inside panel click');

  // 4. Click inside player pill -> panel must remain open
  const playButton = createMockElement('play-button');
  playerPill.appendChild(playButton);
  dispatchClick(playButton);
  assert.strictEqual(panel.classList.contains('is-open'), true, 'Panel must remain open on player pill click');

  // 5. Click inside active modal -> panel must remain open
  const modal = createMockElement('add-songs-modal', ['modal-overlay']);
  const modalContent = createMockElement('modal-input');
  modal.appendChild(modalContent);
  body.appendChild(modal);
  elementsMap['add-songs-modal'] = modal;
  dispatchClick(modalContent);
  assert.strictEqual(panel.classList.contains('is-open'), true, 'Panel must remain open on modal click');

  // 6. Click on element removed from DOM during click handling (composedPath test)
  const ephemeralBtn = createMockElement('delete-btn');
  panel.appendChild(ephemeralBtn);
  // Simulate inner click handler deleting element before event bubbles
  const ephemeralEvent = {
    target: ephemeralBtn,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault: () => {},
    stopPropagation: () => {},
    composedPath: () => [ephemeralBtn, panel, playerContainer, body, mockDoc, mockWindow]
  };
  ephemeralBtn.parentElement = null; // Detached
  for (const l of clickListeners) {
    if (!l.capture) l.fn(ephemeralEvent);
  }
  assert.strictEqual(panel.classList.contains('is-open'), true, 'Panel must remain open when clicked child element was detached');

  // 7. Click outside (e.g. body or playerContainer background) -> panel must close
  dispatchClick(playerContainer);
  assert.strictEqual(panel.classList.contains('is-open'), false, 'Panel must close on outside click');
  assert.strictEqual(body.classList.contains('device-menu-open'), false);
  assert.strictEqual(panel.getAttribute('aria-hidden'), 'true');

  // 8. Subsequent clicks when panel is already closed should do nothing
  dispatchClick(playerContainer);
  assert.strictEqual(panel.classList.contains('is-open'), false);
});

function createDeviceMenuHarness({ hostMock } = {}) {
  const code = fs.readFileSync('js/device-menu.js', 'utf8');
  const docListeners = {};
  const winListeners = {};
  const navCalls = [];
  const overlayClicks = [];
  let songsRenderCount = 0;

  const makeEl = (tagName = 'div', id = '', classNames = []) => {
    const classes = new Set(classNames);
    const attrs = new Map();
    const elListeners = {};
    const children = [];

    const styleProps = {};
    const el = {
      tagName: String(tagName).toUpperCase(),
      id,
      nodeType: 1,
      hidden: false,
      disabled: false,
      textContent: '',
      children,
      dataset: {},
      offsetHeight: 600,
      style: {
        _props: styleProps,
        setProperty: (k, v) => { styleProps[k] = String(v); },
        getPropertyValue: (k) => styleProps[k] || ''
      },
      set className(val) {
        classes.clear();
        String(val || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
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
      appendChild: (child) => {
        child.parentElement = el;
        children.push(child);
        return child;
      },
      addEventListener: (type, fn) => {
        elListeners[type] = elListeners[type] || [];
        elListeners[type].push(fn);
      },
      dispatchEvent: (ev) => {
        for (const fn of (elListeners[ev.type] || []).slice()) fn(ev);
      },
      focus: () => { el.isFocused = true; },
      click: () => {
        for (const fn of (elListeners.click || []).slice()) {
          fn({
            target: el,
            preventDefault: () => {},
            stopPropagation: () => {}
          });
        }
      },
      querySelector: (sel) => {
        if (sel === '.nav-menu-btn' || sel === 'button') {
          return children.find((c) => c.classList.contains('nav-menu-btn') || c.tagName === 'BUTTON') || null;
        }
        return null;
      },
      querySelectorAll: (sel) => {
        const res = [];
        const visit = (node) => {
          for (const child of node.children || []) {
            if (sel === '[data-player-mode]' && child.getAttribute('data-player-mode')) res.push(child);
            visit(child);
          }
        };
        visit(el);
        return res;
      },
      closest: (selector) => {
        let curr = el;
        while (curr) {
          if (curr.id && selector.includes('#' + curr.id)) return curr;
          for (const c of curr.className.split(/\s+/)) {
            if (c && selector.includes('.' + c)) return curr;
          }
          curr = curr.parentElement;
        }
        return null;
      }
    };
    return el;
  };

  const panel = makeEl('div', 'device-panel', ['device-panel']);
  const hamburgerBtn = makeEl('button', 'hamburger-button', ['hamburger-btn']);
  const playerContainer = makeEl('div', 'player-container', ['player-container']);
  const playerPill = makeEl('div', 'player-pill', ['device-body', 'player-pill']);
  const deviceViews = makeEl('div', 'device-views');
  const settingsView = makeEl('div', 'device-settings-view');
  settingsView.hidden = true;
  const refreshBtn = makeEl('button', 'refresh-songs-btn');

  const songsOverlay = makeEl('div', 'songs-overlay', ['songs-overlay', 'hidden']);
  const playlistOverlay = makeEl('div', 'playlist-overlay', ['playlist-overlay', 'hidden']);
  const artistsOverlay = makeEl('div', 'artists-overlay', ['artists-overlay', 'hidden']);
  const songsBackBtn = makeEl('button', 'songs-back-button');
  const playlistsBackBtn = makeEl('button', 'playlists-back-btn');
  const artistsBackBtn = makeEl('button', 'artists-back-btn');

  songsBackBtn.addEventListener('click', () => {
    overlayClicks.push('songs-back');
    songsOverlay.classList.add('hidden');
  });
  playlistsBackBtn.addEventListener('click', () => {
    overlayClicks.push('playlists-back');
    playlistOverlay.classList.add('hidden');
  });
  artistsBackBtn.addEventListener('click', () => {
    overlayClicks.push('artists-back');
    artistsOverlay.classList.add('hidden');
  });

  const queueContainer = makeEl('div', 'queue-container', ['queue-container', 'hidden']);
  const queueBtn = makeEl('button', 'queue-button');
  let queueBtnClicks = 0;
  queueBtn.addEventListener('click', () => {
    queueBtnClicks++;
    queueContainer.classList.toggle('hidden');
  });

  const tabSongs = makeEl('button', 'tab-songs', ['device-tab']);
  tabSongs.setAttribute('data-view', 'songs');
  const tabPlaylists = makeEl('button', 'tab-playlists', ['device-tab']);
  tabPlaylists.setAttribute('data-view', 'playlists');
  const tabArtists = makeEl('button', 'tab-artists', ['device-tab']);
  tabArtists.setAttribute('data-view', 'artists');
  const tabSettings = makeEl('button', 'tab-settings', ['device-tab']);
  tabSettings.setAttribute('data-view', 'settings');

  const navItems = {};
  const makeNav = (opt, onSelect) => {
    const li = makeEl('li', '', ['nav-menu-item']);
    li.setAttribute('data-option', opt);
    const btn = makeEl('button', '', ['nav-menu-btn']);
    btn.addEventListener('click', () => {
      navCalls.push(opt);
      onSelect();
    });
    li.appendChild(btn);
    navItems[opt] = li;
  };

  makeNav('all-songs', () => {
    songsRenderCount++;
    playlistOverlay.classList.add('hidden');
    artistsOverlay.classList.add('hidden');
    songsOverlay.classList.remove('hidden');
  });
  makeNav('playlists', () => {
    songsOverlay.classList.add('hidden');
    artistsOverlay.classList.add('hidden');
    playlistOverlay.classList.remove('hidden');
  });
  makeNav('artists', () => {
    songsOverlay.classList.add('hidden');
    playlistOverlay.classList.add('hidden');
    artistsOverlay.classList.remove('hidden');
  });

  const body = makeEl('body', 'body', ['device-ui']);
  playerContainer.appendChild(playerPill);
  playerContainer.appendChild(panel);
  panel.appendChild(deviceViews);
  deviceViews.appendChild(settingsView);
  body.appendChild(playerContainer);

  const byId = {
    'device-panel': panel,
    'hamburger-button': hamburgerBtn,
    'player-container': playerContainer,
    'player-pill': playerPill,
    'device-views': deviceViews,
    'device-settings-view': settingsView,
    'refresh-songs-btn': refreshBtn,
    'songs-overlay': songsOverlay,
    'playlist-overlay': playlistOverlay,
    'artists-overlay': artistsOverlay,
    'songs-back-button': songsBackBtn,
    'playlists-back-btn': playlistsBackBtn,
    'artists-back-btn': artistsBackBtn,
    'queue-container': queueContainer,
    'queue-button': queueBtn,
    'tab-songs': tabSongs,
    'tab-playlists': tabPlaylists,
    'tab-artists': tabArtists,
    'tab-settings': tabSettings
  };

  const mockDoc = {
    readyState: 'complete',
    body,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => byId[id] || null,
    querySelector: (sel) => {
      if (sel === '.device-body') return playerPill;
      const m = sel.match(/^\.nav-menu-item\[data-option="([^"]+)"\]$/);
      if (m) return navItems[m[1]] || null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: (t, fn, cap) => {
      docListeners[t] = docListeners[t] || [];
      docListeners[t].push({ fn, capture: !!cap });
    }
  };

  const mockWindow = {
    innerWidth: 1024,
    innerHeight: 768,
    Healers3DHost: hostMock || null,
    document: mockDoc,
    addEventListener: (t, fn) => {
      winListeners[t] = winListeners[t] || [];
      winListeners[t].push(fn);
    },
    dispatchEvent: (ev) => {
      for (const fn of (winListeners[ev.type] || []).slice()) fn(ev);
    },
    requestAnimationFrame: (cb) => { cb(); return 1; },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    }
  };

  vm.runInNewContext(code, {
    window: mockWindow,
    document: mockDoc,
    MutationObserver: mockWindow.MutationObserver,
    requestAnimationFrame: mockWindow.requestAnimationFrame
  });

  return {
    mockWindow,
    mockDoc,
    body,
    playerContainer,
    panel,
    hamburgerBtn,
    settingsView,
    songsOverlay,
    playlistOverlay,
    artistsOverlay,
    queueContainer,
    queueBtn,
    tabSongs,
    tabPlaylists,
    tabArtists,
    tabSettings,
    navCalls,
    overlayClicks,
    getSongsRenderCount: () => songsRenderCount,
    getQueueBtnClicks: () => queueBtnClicks,
    dispatchDocClick: (targetEl) => {
      const event = {
        target: targetEl,
        propagationStopped: false,
        preventDefault: () => {},
        stopPropagation: () => { event.propagationStopped = true; }
      };
      for (const l of docListeners.click || []) {
        if (l.capture) {
          l.fn(event);
          if (event.propagationStopped) break;
        }
      }
      if (!event.propagationStopped) {
        for (const l of docListeners.click || []) {
          if (!l.capture) l.fn(event);
        }
      }
    }
  };
}

test('device-menu: 4-option Settings selector (Basic / Black / Retro Console / The One) syncs modes, WebGL failure immunity, camera controls, and typed failures', () => {
  const modeRequests = [];
  let flipCalls = 0;
  let resetCalls = 0;
  let hostState = {
    mode: '3d',
    active: true,
    webglFailed: false,
    failureInfo: { category: null, message: null, retryable: true }
  };

  const hostMock = {
    is3DActive: () => hostState.active,
    hasWebGLFailed: () => hostState.webglFailed,
    getMode: () => hostState.mode,
    getFailureInfo: () => hostState.failureInfo,
    setMode: (mode) => { modeRequests.push(mode); },
    flipToBackside: () => { flipCalls++; },
    resetCamera: () => { resetCalls++; }
  };

  const h = createDeviceMenuHarness({ hostMock });
  const modeBtns = h.settingsView.querySelectorAll('[data-player-mode]');
  assert.strictEqual(modeBtns.length, 4);
  assert.deepStrictEqual(modeBtns.map((b) => b.textContent), ['Basic', 'Black', 'Retro Console', 'The One']);
  const byMode = Object.fromEntries(modeBtns.map((b) => [b.getAttribute('data-player-mode'), b]));

  const findById = (node, targetId) => {
    if (node.id === targetId) return node;
    for (const c of node.children || []) {
      const found = findById(c, targetId);
      if (found) return found;
    }
    return null;
  };
  const modeGroup = findById(h.settingsView, 'player-mode-selector');
  const statusEl = findById(h.settingsView, 'mode-3d-status');
  const viewRow = findById(h.settingsView, 'settings-3d-view-row');
  const flipBtn = findById(h.settingsView, 'settings-flip-btn');
  const resetBtn = findById(h.settingsView, 'settings-reset-btn');

  // Initial state: Black active
  assert.strictEqual(byMode['2d'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(byMode['3d'].getAttribute('aria-checked'), 'true');
  assert.strictEqual(byMode['retro'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(byMode['the-one'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(viewRow.hidden, false);
  assert.strictEqual(statusEl.textContent, 'Black 3D player active');

  // Clicking Basic, Retro Console, The One, and Black calls host.setMode without disturbing panel or Songs
  byMode['2d'].click();
  byMode['retro'].click();
  byMode['the-one'].click();
  byMode['3d'].click();
  assert.deepStrictEqual(modeRequests, ['2d', 'retro', 'the-one', '3d']);
  assert.strictEqual(h.getSongsRenderCount(), 0);

  // Keyboard arrow navigation cycles enabled radio options cleanly
  let arrowPrevented = false;
  modeGroup.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    target: byMode['retro'],
    preventDefault: () => { arrowPrevented = true; }
  });
  assert.strictEqual(arrowPrevented, true);
  assert.strictEqual(byMode['the-one'].isFocused, true);
  assert.strictEqual(modeRequests.at(-1), 'the-one');

  // Sync when The One becomes active: 3D Camera controls hidden, only The One checked
  hostState = { mode: 'the-one', active: false, webglFailed: false, failureInfo: { category: null } };
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: false, mode: 'the-one', variant: 'the-one', webglFailed: false } });
  assert.strictEqual(byMode['the-one'].getAttribute('aria-checked'), 'true');
  assert.strictEqual(byMode['2d'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(byMode['3d'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(byMode['retro'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(viewRow.hidden, true);
  assert.strictEqual(statusEl.textContent, 'The One player active');

  // Sync when Retro Console becomes active: 3D Camera controls remain visible
  hostState = { mode: 'retro', active: true, webglFailed: false, failureInfo: { category: null } };
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: true, mode: 'retro', webglFailed: false } });
  assert.strictEqual(byMode['retro'].getAttribute('aria-checked'), 'true');
  assert.strictEqual(byMode['the-one'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(byMode['3d'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(viewRow.hidden, false);
  assert.strictEqual(statusEl.textContent, 'Retro Console 3D active');

  flipBtn.click();
  resetBtn.click();
  assert.strictEqual(flipCalls, 1);
  assert.strictEqual(resetCalls, 1);

  // Non-WebGL load failure (retro_load_failed & the_one_load_failed): keep all choices retryable and reflect actual active mode
  hostState = { mode: '3d', active: true, webglFailed: false, failureInfo: { category: 'retro_load_failed', retryable: true } };
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: true, mode: '3d', webglFailed: false, failureCategory: 'retro_load_failed' } });
  assert.strictEqual(byMode['3d'].getAttribute('aria-checked'), 'true');
  assert.strictEqual(byMode['retro'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(byMode['3d'].disabled, false);
  assert.strictEqual(byMode['retro'].disabled, false);
  assert.strictEqual(byMode['the-one'].disabled, false);
  assert.strictEqual(statusEl.textContent, 'Could not load Retro Console — try again');

  hostState = { mode: '3d', active: true, webglFailed: false, failureInfo: { category: 'the_one_load_failed', retryable: true } };
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: true, mode: '3d', webglFailed: false, failureCategory: 'the_one_load_failed' } });
  assert.strictEqual(byMode['3d'].getAttribute('aria-checked'), 'true');
  assert.strictEqual(byMode['the-one'].getAttribute('aria-checked'), 'false');
  assert.strictEqual(byMode['the-one'].disabled, false);
  assert.strictEqual(statusEl.textContent, 'Could not load The One — try again');

  // Sync to Basic 2D (no WebGL failure): viewRow hidden, all modes enabled
  hostState = { mode: '2d', active: false, webglFailed: false, failureInfo: { category: null } };
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: false, mode: '2d', webglFailed: false } });
  assert.strictEqual(byMode['2d'].getAttribute('aria-checked'), 'true');
  assert.strictEqual(byMode['3d'].disabled, false);
  assert.strictEqual(byMode['retro'].disabled, false);
  assert.strictEqual(byMode['the-one'].disabled, false);
  assert.strictEqual(viewRow.hidden, true);
  assert.strictEqual(statusEl.textContent, 'Basic 2D view active');

  // Confirmed WebGL failure: disables Black and Retro Console only; keeps Basic and The One enabled
  hostState = { mode: '2d', active: false, webglFailed: true, failureInfo: { category: 'webgl_unavailable', retryable: false } };
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: false, mode: '2d', webglFailed: true, failureCategory: 'webgl_unavailable' } });
  assert.strictEqual(byMode['2d'].disabled, false);
  assert.strictEqual(byMode['the-one'].disabled, false);
  assert.strictEqual(byMode['3d'].disabled, true);
  assert.strictEqual(byMode['retro'].disabled, true);
  assert.strictEqual(viewRow.hidden, true);
  assert.strictEqual(statusEl.textContent, 'WebGL unavailable — Basic 2D active');

  // Switching to The One while WebGL is unavailable keeps 3D disabled, The One checked, and reports status cleanly
  hostState = { mode: 'the-one', active: false, webglFailed: true, failureInfo: { category: 'webgl_unavailable', retryable: false } };
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: false, mode: 'the-one', webglFailed: true } });
  assert.strictEqual(byMode['the-one'].getAttribute('aria-checked'), 'true');
  assert.strictEqual(byMode['2d'].disabled, false);
  assert.strictEqual(byMode['the-one'].disabled, false);
  assert.strictEqual(byMode['3d'].disabled, true);
  assert.strictEqual(byMode['retro'].disabled, true);
  assert.strictEqual(viewRow.hidden, true);
  assert.strictEqual(statusEl.textContent, 'WebGL unavailable — The One active');

  // Keyboard navigation skips disabled 3D choices when WebGL is unavailable ('the-one' <-> '2d')
  modeRequests.length = 0;
  modeGroup.dispatchEvent({
    type: 'keydown',
    key: 'ArrowLeft',
    target: byMode['the-one'],
    preventDefault: () => {}
  });
  assert.strictEqual(byMode['2d'].isFocused, true);
  assert.strictEqual(modeRequests.at(-1), '2d');

  modeGroup.dispatchEvent({
    type: 'keydown',
    key: 'ArrowRight',
    target: byMode['2d'],
    preventDefault: () => {}
  });
  assert.strictEqual(byMode['the-one'].isFocused, true);
  assert.strictEqual(modeRequests.at(-1), 'the-one');
});

test('device-menu & css: The One fitDevice zoom exemption, .the-one-card outside-click protection, and light/frosted shell CSS', () => {
  const h = createDeviceMenuHarness();

  // 1. Open panel via hamburger, then verify clicks inside .the-one-card preserve panel open while stage background closes it
  h.dispatchDocClick(h.hamburgerBtn);
  assert.strictEqual(h.panel.classList.contains('is-open'), true);

  const stage = h.mockDoc.createElement('div');
  stage.id = 'player-the-one-stage';
  stage.className = 'player-the-one-stage';
  const card = h.mockDoc.createElement('div');
  card.className = 'the-one-card';
  const playBtn = h.mockDoc.createElement('button');
  playBtn.className = 'the-one-play-btn';
  card.appendChild(playBtn);
  stage.appendChild(card);
  h.playerContainer.appendChild(stage);

  h.dispatchDocClick(playBtn);
  assert.strictEqual(h.panel.classList.contains('is-open'), true, 'Clicks inside .the-one-card must not dismiss open panel');

  // Click on studio background outside .the-one-card dismisses panel cleanly
  h.dispatchDocClick(stage);
  assert.strictEqual(h.panel.classList.contains('is-open'), false, 'Clicks outside .the-one-card on studio backdrop must dismiss panel');

  // 2. fitDevice() skips --dv-zoom scaling when is-the-one-active is set and restores zoom in Basic 2D
  h.mockWindow.innerHeight = 420; // small viewport height that would shrink Basic 2D (--dv-zoom < 1)
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: false, mode: '2d' } });
  const basicZoom = Number(h.playerContainer.style.getPropertyValue('--dv-zoom'));
  assert.ok(basicZoom > 0 && basicZoom < 1, `Expected scaled zoom < 1 in Basic 2D, got ${basicZoom}`);

  h.body.classList.add('is-the-one-active');
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: false, mode: 'the-one' } });
  assert.strictEqual(h.playerContainer.style.getPropertyValue('--dv-zoom'), '1', 'The One mode must keep --dv-zoom at 1');

  h.body.classList.remove('is-the-one-active');
  h.mockWindow.dispatchEvent({ type: 'healers:3dmodechange', detail: { active: false, mode: '2d' } });
  assert.strictEqual(Number(h.playerContainer.style.getPropertyValue('--dv-zoom')), basicZoom);

  // 3. Static CSS verification for Phase 2 light/frosted shell, selector 2x2 narrow / 4-col desktop layout, and dark isolation
  const css = fs.readFileSync('css/device.css', 'utf8');
  assert.match(css, /body\.device-ui\.is-the-one-active\s*\{[\s\S]*background:\s*#CFD1D4/);
  assert.match(css, /body\.device-ui\.is-the-one-active\s+\.player-the-one-stage\s*\{/);
  assert.match(css, /body\.device-ui\.is-the-one-active\s+\.top-volume-container\s*\{/);
  assert.match(css, /body\.device-ui\.is-the-one-active\s+\.device-round-btn/);
  assert.match(css, /body\.device-ui\.is-the-one-active\s+\.device-panel-inner\s*\{/);
  assert.match(css, /body\.device-ui\.is-the-one-active\s+\.search-header\s*\{/);
  assert.match(css, /body\.device-ui\.is-the-one-active\s+\.search-body\s*\{/);
  assert.match(css, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /@media\s*\(min-width:\s*1180px\)\s*\{[\s\S]*\.device-mode-selector\s*\{[\s\S]*0\.78fr[\s\S]*1\.44fr/);
  assert.match(css, /@media\s*\(max-width:\s*360px\)\s*\{[\s\S]*\.device-mode-selector\s*\{[\s\S]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  // Ensure existing dark/retro shell rules remain intact
  assert.match(css, /body\.device-ui\.is-3d-active\[data-player-variant="retro"\]\s+\.device-panel-inner/);
  assert.match(css, /body\.device-ui\s+\.device-body[\s\S]*--dv-body/);
});

test('device-menu: HealersDeviceMenu.openTab opens Playlists/Artists cleanly, closes Queue once, and preserves Songs/Settings tabs', () => {
  const h = createDeviceMenuHarness();
  const menu = h.mockWindow.HealersDeviceMenu;
  assert.ok(menu && typeof menu.openTab === 'function');
  assert.strictEqual(menu.isPanelOpen(), false);
  const openTabResult = (tab) => ({ ...menu.openTab(tab) });

  // 1. Invalid targets return { ok: false, closedQueue: false } with zero side effects
  assert.deepStrictEqual(openTabResult('invalid'), { ok: false, closedQueue: false });
  assert.deepStrictEqual(openTabResult('stats'), { ok: false, closedQueue: false });
  assert.deepStrictEqual(openTabResult(null), { ok: false, closedQueue: false });
  assert.strictEqual(menu.isPanelOpen(), false);
  assert.deepStrictEqual(h.navCalls, []);

  // 2. Open Playlists while panel is closed -> skips Songs render, opens Playlists directly
  assert.deepStrictEqual(openTabResult('playlists'), { ok: true, closedQueue: false });
  assert.strictEqual(menu.isPanelOpen(), true);
  assert.strictEqual(menu.getActiveTab(), 'playlists');
  assert.strictEqual(h.tabPlaylists.getAttribute('aria-selected'), 'true');
  assert.strictEqual(h.tabPlaylists.isFocused, true);
  assert.strictEqual(h.playlistOverlay.classList.contains('hidden'), false);
  assert.strictEqual(h.getSongsRenderCount(), 0, 'Opening Playlists directly must not trigger renderSongsList()');
  assert.deepStrictEqual(h.navCalls, ['playlists']);

  // 3. Repeated openTab('playlists') when already visible is an idempotent no-op
  assert.deepStrictEqual(openTabResult('playlists'), { ok: true, closedQueue: false });
  assert.deepStrictEqual(h.navCalls, ['playlists']);
  assert.deepStrictEqual(h.overlayClicks, []);

  // 4. Switch from Playlists to Artists
  assert.deepStrictEqual(openTabResult('artists'), { ok: true, closedQueue: false });
  assert.strictEqual(menu.getActiveTab(), 'artists');
  assert.strictEqual(h.tabArtists.getAttribute('aria-selected'), 'true');
  assert.strictEqual(h.artistsOverlay.classList.contains('hidden'), false);
  assert.deepStrictEqual(h.navCalls, ['playlists', 'artists']);
  assert.deepStrictEqual(h.overlayClicks, ['playlists-back']);

  // 5. Open Playlists while Queue is visible -> closes Queue once (closedQueue: true) and activates Playlists once
  h.queueContainer.classList.remove('hidden');
  h.artistsOverlay.classList.add('hidden');
  const queueRes = openTabResult('playlists');
  assert.deepStrictEqual(queueRes, { ok: true, closedQueue: true });
  assert.strictEqual(h.getQueueBtnClicks(), 1);
  assert.strictEqual(h.queueContainer.classList.contains('hidden'), true);
  assert.strictEqual(h.playlistOverlay.classList.contains('hidden'), false);
  assert.deepStrictEqual(h.navCalls, ['playlists', 'artists', 'playlists']);

  // 6. Tab clicks for Settings and Songs remain functional, and hamburger toggle opens Songs by default
  h.tabSettings.click();
  assert.strictEqual(menu.getActiveTab(), 'settings');
  assert.strictEqual(h.settingsView.hidden, false);

  h.tabSongs.click();
  assert.strictEqual(menu.getActiveTab(), 'songs');
  assert.strictEqual(h.songsOverlay.classList.contains('hidden'), false);
  assert.strictEqual(h.getSongsRenderCount(), 1);

  // Close panel via hamburger and reopen via hamburger -> defaults back to 'songs'
  h.dispatchDocClick(h.hamburgerBtn);
  assert.strictEqual(menu.isPanelOpen(), false);
  h.dispatchDocClick(h.hamburgerBtn);
  assert.strictEqual(menu.isPanelOpen(), true);
  assert.strictEqual(menu.getActiveTab(), 'songs');
  assert.strictEqual(h.getSongsRenderCount(), 2);

  // Open Artists while panel closed after closing again
  h.dispatchDocClick(h.hamburgerBtn);
  assert.strictEqual(menu.isPanelOpen(), false);
  assert.deepStrictEqual(openTabResult('artists'), { ok: true, closedQueue: false });
  assert.strictEqual(menu.getActiveTab(), 'artists');
  assert.strictEqual(h.getSongsRenderCount(), 2, 'Opening Artists directly from closed panel must not re-render Songs');

  // Verify app.js exposes raw playClickSound without altering silent toggleMute
  assert.strictEqual(playerActions.playClickSound, playDeviceClickSound);
  assert.strictEqual(playerActions.toggleMute, toggleMute);
});
