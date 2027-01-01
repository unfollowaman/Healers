import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import songsHandler, { normalizeChannelId, isExpectedChannel } from '../api/songs.js';
import streamHandler, { validateFileId, getTelegramFile } from '../api/stream.js';
import { resetCatalogCacheForTest } from '../api/_lib/catalogStore.js';
import { clearTelegramFileCache } from '../api/_lib/telegram.js';
import { normalizePlayerMode } from '../js/device-3d.js';
import {
  state as sharedState,
  elements as sharedElements,
  getSortedSongIndices,
  getArtistsList,
  moveQueueSong,
  openAddSongsModal,
  closeAddSongsModal,
  getPlayerSnapshot,
  setVolume,
  toggleMute,
  formatDuration,
  playerActions
} from '../js/app.js';
import MurexSearch from '../js/search.js';

const acceptanceTest = test;

/* ============================================================================
 * Minimal Reusable DOM / Browser Environment Factory
 * ========================================================================== */

function createMockClassList(initial = []) {
  const classes = new Set(initial);
  return {
    _set: classes,
    add: (...cs) => cs.forEach((c) => { if (c) classes.add(c); }),
    remove: (...cs) => cs.forEach((c) => classes.delete(c)),
    toggle: (c, force) => {
      if (force === undefined) {
        if (classes.has(c)) { classes.delete(c); return false; }
        classes.add(c); return true;
      }
      if (force) classes.add(c);
      else classes.delete(c);
      return Boolean(force);
    },
    contains: (c) => classes.has(c)
  };
}

function createMockElement(tagName = 'div', id = '', classNames = []) {
  const attrs = new Map();
  const listeners = new Map();
  const styleProps = new Map();
  const children = [];
  let innerHtmlValue = '';

  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    nodeType: 1,
    hidden: false,
    disabled: false,
    tabIndex: -1,
    value: '',
    textContent: '',
    scrollTop: 0,
    scrollHeight: 400,
    clientHeight: 120,
    offsetHeight: 600,
    offsetWidth: 320,
    parentElement: null,
    dataset: {},
    children,
    classList: createMockClassList(classNames),
    style: {
      background: '',
      opacity: '',
      transition: '',
      left: '',
      top: '',
      cssText: '',
      setProperty: (k, v) => styleProps.set(k, String(v)),
      getPropertyValue: (k) => styleProps.get(k) || ''
    },
    get className() {
      return Array.from(el.classList._set).join(' ');
    },
    set className(val) {
      el.classList._set.clear();
      String(val || '').split(/\s+/).filter(Boolean).forEach((c) => el.classList._set.add(c));
    },
    get innerHTML() {
      return innerHtmlValue;
    },
    set innerHTML(val) {
      innerHtmlValue = String(val || '');
      if (innerHtmlValue === '') {
        children.length = 0;
      }
    },
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => { attrs.set(k, String(v)); },
    removeAttribute: (k) => { attrs.delete(k); },
    appendChild: (child) => {
      if (child && child.isFragment) {
        for (const c of child.children) {
          c.parentElement = el;
          children.push(c);
        }
        return child;
      }
      child.parentElement = el;
      children.push(child);
      return child;
    },
    remove: () => {
      if (el.parentElement) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx !== -1) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      }
    },
    addEventListener: (type, fn, opts) => {
      const list = listeners.get(type) || [];
      list.push({ fn, capture: Boolean(typeof opts === 'boolean' ? opts : opts?.capture) });
      listeners.set(type, list);
    },
    removeEventListener: (type, fn) => {
      const list = listeners.get(type);
      if (!list) return;
      listeners.set(type, list.filter((entry) => entry.fn !== fn));
    },
    dispatchEvent: (ev) => {
      const eventObj = typeof ev === 'string' ? { type: ev } : { ...ev };
      eventObj.type = eventObj.type || ev;
      eventObj.target = eventObj.target || el;
      eventObj.preventDefault = eventObj.preventDefault || (() => { eventObj.defaultPrevented = true; });
      eventObj.stopPropagation = eventObj.stopPropagation || (() => { eventObj.propagationStopped = true; });
      for (const entry of (listeners.get(eventObj.type) || []).slice()) {
        entry.fn(eventObj);
      }
      return true;
    },
    click: () => el.dispatchEvent('click'),
    focus: () => { el.isFocused = true; if (el._ownerDoc) el._ownerDoc.activeElement = el; },
    blur: () => { el.isFocused = false; },
    scrollIntoView: () => {},
    contains: (node) => {
      let curr = node;
      while (curr) {
        if (curr === el) return true;
        curr = curr.parentElement;
      }
      return false;
    },
    closest: (selector) => {
      const parts = String(selector).split(',').map((s) => s.trim()).filter(Boolean);
      let curr = el;
      while (curr) {
        for (const part of parts) {
          if (part.endsWith(':not(.hidden)')) {
            const base = part.slice(0, -':not(.hidden)'.length);
            if (curr.classList && curr.classList.contains('hidden')) continue;
            if (base.startsWith('.') && curr.classList.contains(base.slice(1))) return curr;
            if (base.startsWith('#') && curr.id === base.slice(1)) return curr;
          } else if (part.startsWith('#') && curr.id === part.slice(1)) {
            return curr;
          } else if (part.startsWith('.') && curr.classList?.contains(part.slice(1))) {
            return curr;
          }
        }
        curr = curr.parentElement;
      }
      return null;
    },
    querySelector: (selector) => {
      const found = el.querySelectorAll(selector);
      return found.length > 0 ? found[0] : null;
    },
    querySelectorAll: (selector) => {
      const matches = [];
      const visit = (node) => {
        for (const child of node.children || []) {
          if (selectorMatches(child, selector)) matches.push(child);
          visit(child);
        }
      };
      visit(el);
      if (matches.length === 0 && selector === '.refresh-icon' && innerHtmlValue.includes('refresh-icon')) {
        const iconProxy = {
          className: 'refresh-icon',
          set outerHTML(html) {
            innerHtmlValue = innerHtmlValue.replace(/<svg[\s\S]*?<\/svg>/, html);
          }
        };
        return [iconProxy];
      }
      if (matches.length === 0 && innerHtmlValue) {
        const classMatch = selector.match(/^\.([\w-]+)$/);
        if (classMatch && innerHtmlValue.includes(classMatch[1])) {
          return [createMockElement('button', '', [classMatch[1]])];
        }
      }
      return matches;
    }
  };
  return el;
}

function selectorMatches(node, selector) {
  if (!node || !selector) return false;
  if (selector.startsWith('#')) return node.id === selector.slice(1);
  if (selector.startsWith('.')) return Boolean(node.classList?.contains(selector.slice(1)));
  if (selector === 'button') return node.tagName === 'BUTTON';
  if (selector === 'span') return node.tagName === 'SPAN';
  if (selector === '[data-player-mode]') return node.getAttribute?.('data-player-mode') !== null;
  const attrMatch = selector.match(/^\.([\w-]+)\[data-option="([^"]+)"\]$/);
  if (attrMatch) {
    return node.classList?.contains(attrMatch[1]) && node.getAttribute?.('data-option') === attrMatch[2];
  }
  return false;
}

function createMockDocumentFragment() {
  return {
    isFragment: true,
    children: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    }
  };
}

function createMockStorage() {
  const map = new Map();
  return {
    _data: map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => { map.clear(); }
  };
}

function createMockApiRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    headersSent: false,
    writableEnded: false,
    _emitter: new EventEmitter(),
    setHeader(k, v) { res.headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return res.headers[String(k).toLowerCase()]; },
    writeHead(code, hdrs = {}) {
      res.statusCode = code;
      res.headersSent = true;
      for (const [k, v] of Object.entries(hdrs)) {
        res.headers[String(k).toLowerCase()] = v;
      }
      return res;
    },
    status(code) { res.statusCode = code; return res; },
    json(data) { res.body = data; res.headersSent = true; res.writableEnded = true; return res; },
    end(data) { if (data !== undefined) res.body = data; res.headersSent = true; res.writableEnded = true; return res; },
    on: (...args) => res._emitter.on(...args),
    emit: (...args) => res._emitter.emit(...args),
    destroy: () => { res.destroyed = true; }
  };
  return res;
}

let freshImportCounter = 0;

/**
 * Boots a fresh isolated instance of js/app.js wired to a realistic mock DOM,
 * audio element, fetch, clipboard, and localStorage. Restores all globals on cleanup.
 */
async function bootFreshApp({
  songs = [],
  playlists = null,
  playHistory = null,
  playRejectError = null,
  refreshResponder = null
} = {}) {
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    fetch: globalThis.fetch,
    navigatorDesc: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame
  };

  const els = new Map();
  const reg = (tag, id, cls = []) => {
    const el = createMockElement(tag, id, cls);
    el._ownerDoc = doc;
    els.set(id, el);
    return el;
  };

  const docListeners = new Map();
  const winListeners = new Map();
  const doc = {
    readyState: 'complete',
    activeElement: null,
    body: null,
    createElement: (tag) => {
      const e = createMockElement(tag);
      e._ownerDoc = doc;
      return e;
    },
    createDocumentFragment: createMockDocumentFragment,
    getElementById: (id) => els.get(id) || null,
    querySelector: (sel) => {
      if (sel.startsWith('#')) return els.get(sel.slice(1)) || null;
      if (sel === '.top-nav-container') return topNavContainer;
      if (sel === '.artist-context-menu') return null;
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel === '.nav-menu-item') return navItems;
      return [];
    },
    addEventListener: (type, fn, opts) => {
      const list = docListeners.get(type) || [];
      list.push({ fn, capture: Boolean(typeof opts === 'boolean' ? opts : opts?.capture) });
      docListeners.set(type, list);
    },
    removeEventListener: (type, fn) => {
      const list = docListeners.get(type);
      if (list) docListeners.set(type, list.filter((e) => e.fn !== fn));
    },
    dispatchEvent: (ev) => {
      for (const entry of (docListeners.get(ev.type) || []).slice()) {
        entry.fn(ev);
      }
    }
  };

  const body = createMockElement('body', 'body', ['device-ui']);
  doc.body = body;
  const topNavContainer = createMockElement('div', '', ['top-nav-container']);
  const navItems = ['all-songs', 'playlists', 'artists', 'stats'].map((opt) => {
    const li = createMockElement('li', '', ['nav-menu-item']);
    li.setAttribute('data-option', opt);
    const btn = createMockElement('button', '', ['nav-menu-btn']);
    li.appendChild(btn);
    return li;
  });

  // Core player + overlay elements
  reg('button', 'hamburger-button');
  reg('div', 'nav-dropdown', ['hidden']);
  const audio = reg('audio', 'audio-player');
  audio.src = '';
  audio.paused = true;
  audio.ended = false;
  audio.currentTime = 0;
  audio.duration = 180;
  audio.volume = 1;
  audio.muted = false;
  audio.error = null;
  audio.getAttribute = (k) => (k === 'src' ? (audio.src || null) : null);
  audio.load = () => { audio._loads = (audio._loads || 0) + 1; };
  audio.play = async () => {
    audio._playCalls = (audio._playCalls || 0) + 1;
    if (playRejectError) {
      const err = typeof playRejectError === 'function' ? playRejectError(audio._playCalls, audio.src) : playRejectError;
      if (err) throw err;
    }
    audio.paused = false;
    audio.ended = false;
    audio.dispatchEvent('play');
    audio.dispatchEvent('playing');
  };
  audio.pause = () => {
    audio.paused = true;
    audio.dispatchEvent('pause');
  };

  reg('div', 'album-art-placeholder');
  reg('span', 'now-title');
  reg('span', 'now-artist');
  const progressBar = reg('input', 'progress-bar');
  progressBar.min = '0';
  progressBar.max = '100';
  progressBar.value = '0';
  reg('span', 'current-time');
  reg('span', 'total-time');
  reg('button', 'prev-button');
  reg('button', 'play-button');
  reg('svg', 'play-icon-svg');
  reg('button', 'next-button');
  reg('button', 'shuffle-button');
  reg('button', 'repeat-button');
  reg('span', 'repeat-label');
  reg('button', 'queue-button');
  reg('div', 'queue-container', ['hidden']);
  reg('ul', 'queue-list');
  reg('div', 'top-volume-container');
  reg('button', 'mute-button');
  reg('svg', 'volume-icon');
  const volumeBar = reg('input', 'volume-bar');
  volumeBar.value = '1';
  reg('div', 'songs-overlay', ['hidden']);
  reg('button', 'songs-back-button');
  const refreshBtn = reg('button', 'refresh-songs-btn');
  refreshBtn.innerHTML = '<svg class="refresh-icon"></svg><span class="refresh-label">Refresh</span>';
  reg('select', 'sort-select');
  reg('ul', 'songs-list');
  reg('div', 'player-container');

  // Playlist elements
  reg('div', 'playlist-overlay', ['hidden']);
  reg('div', 'playlists-hub-view');
  reg('button', 'playlists-back-btn');
  reg('button', 'create-playlist-btn');
  reg('div', 'playlists-grid');
  reg('div', 'playlist-detail-view', ['hidden']);
  reg('button', 'pl-detail-back-btn');
  reg('div', 'pl-cover-grid');
  reg('h1', 'pl-title');
  reg('input', 'pl-title-input', ['hidden']);
  reg('span', 'pl-owner');
  reg('p', 'pl-description');
  reg('textarea', 'pl-description-input', ['hidden']);
  reg('span', 'pl-track-count');
  reg('span', 'pl-total-duration');
  reg('span', 'pl-last-updated');
  reg('button', 'pl-play-btn');
  reg('button', 'pl-shuffle-btn');
  reg('button', 'pl-offline-btn');
  reg('span', 'pl-offline-label');
  reg('button', 'pl-add-songs-btn');
  reg('button', 'pl-edit-btn');
  reg('span', 'pl-edit-label');
  reg('button', 'pl-share-btn');
  reg('button', 'pl-delete-btn');
  reg('input', 'pl-search-input');
  reg('select', 'pl-sort-select');
  reg('ul', 'pl-track-list');
  reg('div', 'pl-empty-state', ['hidden']);
  reg('button', 'pl-empty-add-btn');
  reg('section', 'pl-recommendations', ['hidden']);
  reg('ul', 'recs-list');
  reg('div', 'add-songs-modal', ['hidden']);
  reg('button', 'close-modal-btn');
  reg('input', 'modal-search-input');
  reg('ul', 'modal-song-list');
  reg('div', 'toast-container');

  // Artists elements
  reg('div', 'artists-overlay', ['hidden']);
  reg('div', 'artists-hub-view');
  reg('button', 'artists-back-btn');
  reg('span', 'artists-count-badge');
  reg('input', 'artists-search-input');
  reg('select', 'artists-sort-select');
  reg('button', 'artist-view-grid-btn');
  reg('button', 'artist-view-list-btn');
  reg('div', 'artists-grid');
  reg('div', 'artists-list-container', ['hidden']);
  reg('ul', 'artists-list');
  reg('div', 'artists-empty-state', ['hidden']);
  reg('div', 'artist-detail-view', ['hidden']);
  reg('button', 'artist-detail-back-btn');
  reg('div', 'artist-detail-avatar');
  reg('h1', 'artist-detail-name');
  reg('span', 'artist-detail-track-count');
  reg('span', 'artist-detail-total-duration');
  reg('button', 'artist-play-btn');
  reg('button', 'artist-shuffle-btn');
  reg('button', 'artist-queue-btn');
  reg('ul', 'artist-track-list');

  // Stats elements (marked legacy hidden as device-menu does)
  reg('div', 'stats-overlay', ['hidden', 'device-hidden-legacy']);

  // Search elements
  reg('button', 'search-button');
  reg('div', 'search-overlay', ['hidden']);
  reg('div', 'search-overlay-scrim');
  reg('input', 'global-search-input');
  reg('button', 'search-close-btn');
  reg('div', 'recent-searches-wrapper');
  reg('ul', 'recent-searches-list');
  reg('button', 'clear-recents-btn');
  reg('div', 'search-results-wrapper', ['hidden']);
  reg('div', 'search-results-status');
  reg('ul', 'search-results-list');

  const localStorage = createMockStorage();
  if (playlists !== null) {
    localStorage.setItem('murex_playlists', JSON.stringify(playlists));
  }
  if (playHistory !== null) {
    localStorage.setItem('murex_play_history', JSON.stringify(playHistory));
  }

  let copiedText = null;
  const mockClipboard = {
    writeText: async (text) => { copiedText = text; }
  };

  const mockWindow = {
    innerWidth: 1280,
    innerHeight: 800,
    document: doc,
    localStorage,
    addEventListener: (t, fn) => {
      const list = winListeners.get(t) || [];
      list.push(fn);
      winListeners.set(t, list);
    },
    removeEventListener: (t, fn) => {
      const list = winListeners.get(t);
      if (list) winListeners.set(t, list.filter((f) => f !== fn));
    },
    dispatchEvent: (ev) => {
      for (const fn of (winListeners.get(ev.type) || []).slice()) fn(ev);
    },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {}
  };

  globalThis.document = doc;
  globalThis.window = mockWindow;
  globalThis.localStorage = localStorage;
  globalThis.sessionStorage = createMockStorage();
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: mockClipboard, userAgent: 'node-test' }
  });

  // Backend returns oldest-first so app.js reverses to newest-first
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.startsWith('/api/songs?refresh=1')) {
      if (refreshResponder) return refreshResponder(u);
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === 'x-throttled' ? 'false' : null) },
        json: async () => songs.slice().reverse()
      };
    }
    if (u.startsWith('/api/songs')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => songs.slice().reverse()
      };
    }
    return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({ error: 'Not found' }) };
  };

  const mod = await import(`../js/app.js?wf=${++freshImportCounter}`);
  // Let initial async loadSongs() settle
  await new Promise((resolve) => setTimeout(resolve, 25));

  const getToasts = () => els.get('toast-container').children.map((t) => t.textContent);

  const cleanup = () => {
    globalThis.document = prev.document;
    globalThis.window = prev.window;
    globalThis.localStorage = prev.localStorage;
    globalThis.sessionStorage = prev.sessionStorage;
    globalThis.fetch = prev.fetch;
    globalThis.requestAnimationFrame = prev.requestAnimationFrame;
    globalThis.cancelAnimationFrame = prev.cancelAnimationFrame;
    if (prev.navigatorDesc) Object.defineProperty(globalThis, 'navigator', prev.navigatorDesc);
    else delete globalThis.navigator;
  };

  return {
    mod,
    doc,
    win: mockWindow,
    els,
    audio,
    localStorage,
    getCopiedText: () => copiedText,
    getToasts,
    clearToasts: () => { els.get('toast-container').innerHTML = ''; },
    setPlayRejectError: (err) => { playRejectError = err; },
    setRefreshResponder: (fn) => { refreshResponder = fn; },
    cleanup
  };
}

function createDeviceMenuTestEnv() {
  const code = fs.readFileSync('js/device-menu.js', 'utf8');
  const docListeners = new Map();
  const winListeners = new Map();
  const mutationObservers = [];
  const navCalls = [];
  let songsRenderCount = 0;

  const makeEl = (tag, id = '', cls = []) => {
    const el = createMockElement(tag, id, cls);
    const baseQuerySelector = el.querySelector;
    el.querySelector = (sel) => {
      if (sel === '.nav-menu-btn' || sel === 'button') {
        return el.children.find((c) => c.classList?.contains('nav-menu-btn') || c.tagName === 'BUTTON') || null;
      }
      return baseQuerySelector(sel);
    };
    return el;
  };

  const body = makeEl('body', 'body', ['device-ui']);
  const playerContainer = makeEl('div', 'player-container', ['player-container']);
  const playerPill = makeEl('div', 'player-pill', ['device-body', 'player-pill']);
  const panel = makeEl('div', 'device-panel', ['device-panel']);
  const deviceViews = makeEl('div', 'device-views');
  const settingsView = makeEl('div', 'device-settings-view');
  settingsView.hidden = true;
  const hamburgerBtn = makeEl('button', 'hamburger-button');
  const songsOverlay = makeEl('div', 'songs-overlay', ['songs-overlay', 'hidden']);
  const songsHeaderTop = makeEl('div', '', ['songs-header-top']);
  const songsBackBtn = makeEl('button', 'songs-back-button');
  const refreshBtn = makeEl('button', 'refresh-songs-btn');
  songsHeaderTop.appendChild(songsBackBtn);
  songsHeaderTop.appendChild(refreshBtn);
  songsOverlay.appendChild(songsHeaderTop);

  const playlistOverlay = makeEl('div', 'playlist-overlay', ['playlist-overlay', 'hidden']);
  const playlistsBackBtn = makeEl('button', 'playlists-back-btn');
  const artistsOverlay = makeEl('div', 'artists-overlay', ['artists-overlay', 'hidden']);
  const artistsBackBtn = makeEl('button', 'artists-back-btn');
  const statsOverlay = makeEl('div', 'stats-overlay', ['stats-overlay', 'hidden']);
  const queueContainer = makeEl('div', 'queue-container', ['queue-container', 'hidden']);
  const queueBtn = makeEl('button', 'queue-button');

  const tabSongs = makeEl('button', 'tab-songs', ['device-tab']);
  tabSongs.setAttribute('data-view', 'songs');
  const tabPlaylists = makeEl('button', 'tab-playlists', ['device-tab']);
  tabPlaylists.setAttribute('data-view', 'playlists');
  const tabArtists = makeEl('button', 'tab-artists', ['device-tab']);
  tabArtists.setAttribute('data-view', 'artists');
  const tabSettings = makeEl('button', 'tab-settings', ['device-tab']);
  tabSettings.setAttribute('data-view', 'settings');

  songsBackBtn.addEventListener('click', () => songsOverlay.classList.add('hidden'));
  playlistsBackBtn.addEventListener('click', () => playlistOverlay.classList.add('hidden'));
  artistsBackBtn.addEventListener('click', () => artistsOverlay.classList.add('hidden'));
  queueBtn.addEventListener('click', () => {
    queueContainer.classList.toggle('hidden');
    fireObservers(queueContainer);
  });

  const navItems = {};
  const makeNav = (opt, fn) => {
    const li = makeEl('li', '', ['nav-menu-item']);
    li.setAttribute('data-option', opt);
    const btn = makeEl('button', '', ['nav-menu-btn']);
    btn.addEventListener('click', () => { navCalls.push(opt); fn(); });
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
    'songs-overlay': songsOverlay,
    'playlist-overlay': playlistOverlay,
    'artists-overlay': artistsOverlay,
    'stats-overlay': statsOverlay,
    'songs-back-button': songsBackBtn,
    'playlists-back-btn': playlistsBackBtn,
    'artists-back-btn': artistsBackBtn,
    'refresh-songs-btn': refreshBtn,
    'queue-container': queueContainer,
    'queue-button': queueBtn,
    'tab-songs': tabSongs,
    'tab-playlists': tabPlaylists,
    'tab-artists': tabArtists,
    'tab-settings': tabSettings
  };

  class MockMutationObserver {
    constructor(cb) { this.cb = cb; this.targets = []; mutationObservers.push(this); }
    observe(target) { this.targets.push(target); }
    disconnect() { this.targets = []; }
  }
  const fireObservers = (target) => {
    for (const obs of mutationObservers) {
      if (obs.targets.includes(target)) obs.cb([{ target }]);
    }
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
      const list = docListeners.get(t) || [];
      list.push({ fn, capture: Boolean(cap) });
      docListeners.set(t, list);
    }
  };

  const mockWindow = {
    innerWidth: 1024,
    innerHeight: 768,
    document: mockDoc,
    Healers3DHost: {
      is3DActive: () => false,
      hasWebGLFailed: () => false,
      getMode: () => '2d',
      getFailureInfo: () => ({ category: null }),
      setMode: () => {}
    },
    addEventListener: (t, fn) => {
      const list = winListeners.get(t) || [];
      list.push(fn);
      winListeners.set(t, list);
    },
    dispatchEvent: (ev) => {
      for (const fn of (winListeners.get(ev.type) || []).slice()) fn(ev);
    },
    requestAnimationFrame: (cb) => { cb(); return 1; },
    MutationObserver: MockMutationObserver
  };

  vm.runInNewContext(code, {
    window: mockWindow,
    document: mockDoc,
    MutationObserver: MockMutationObserver,
    requestAnimationFrame: mockWindow.requestAnimationFrame
  });

  const dispatchDocClick = (targetEl) => {
    const ev = {
      target: targetEl,
      propagationStopped: false,
      preventDefault: () => {},
      stopPropagation: () => { ev.propagationStopped = true; }
    };
    for (const l of docListeners.get('click') || []) {
      if (l.capture) { l.fn(ev); if (ev.propagationStopped) break; }
    }
    if (!ev.propagationStopped) {
      for (const l of docListeners.get('click') || []) {
        if (!l.capture) l.fn(ev);
      }
    }
  };

  return {
    win: mockWindow,
    doc: mockDoc,
    body,
    panel,
    hamburgerBtn,
    songsOverlay,
    songsHeaderTop,
    playlistOverlay,
    artistsOverlay,
    statsOverlay,
    settingsView,
    refreshBtn,
    queueContainer,
    queueBtn,
    tabSongs,
    tabPlaylists,
    tabArtists,
    tabSettings,
    navCalls,
    getSongsRenderCount: () => songsRenderCount,
    fireObservers,
    dispatchDocClick
  };
}

const SAMPLE_CATALOG = [
  { file_id: 'track_a1_0001', file_unique_id: 'u_a1', title: 'Alpha Dawn', performer: 'Artist Alpha', duration: 180 },
  { file_id: 'track_a2_0002', file_unique_id: 'u_a2', title: 'Aurora Drift', performer: 'Artist Alpha', duration: 210 },
  { file_id: 'track_b1_0003', file_unique_id: 'u_b1', title: 'Beacon Lights', performer: 'Artist Beta', duration: 195 },
  { file_id: 'track_b2_0004', file_unique_id: 'u_b2', title: 'Bronze Horizon', performer: 'Artist Beta', duration: 240 }
];

/* ============================================================================
 * PART 1 — Baseline Smooth-Workflow Regression Guards
 * (Must PASS both before and after remediation.)
 * ========================================================================== */

test('workflow baseline: catalog sorting, artist grouping, and phonetic search stay consistent', () => {
  const prevSongs = sharedState.songs;
  const prevSort = sharedState.sortOrder;
  const prevArtistSort = sharedState.artistSortOrder;
  const prevArtistQuery = sharedState.artistSearchQuery;

  try {
    sharedState.songs = [...SAMPLE_CATALOG];
    sharedState.sortOrder = 'alphabetical';
    const sorted = getSortedSongIndices();
    assert.deepStrictEqual(
      sorted.map((item) => item.song.title),
      ['Alpha Dawn', 'Aurora Drift', 'Beacon Lights', 'Bronze Horizon']
    );

    sharedState.artistSearchQuery = '';
    sharedState.artistSortOrder = 'alphabetical';
    const artists = getArtistsList();
    assert.strictEqual(artists.length, 2);
    assert.strictEqual(artists[0].name, 'Artist Alpha');
    assert.strictEqual(artists[0].songs.length, 2);
    assert.strictEqual(artists[0].totalDuration, 390);

    MurexSearch.buildIndex(sharedState.songs);
    const { results } = MurexSearch.search('becon lites');
    assert.ok(results.length > 0, 'Phonetic search must match "Beacon Lights"');
    assert.strictEqual(results[0].song.file_id, 'track_b1_0003');
  } finally {
    sharedState.songs = prevSongs;
    sharedState.sortOrder = prevSort;
    sharedState.artistSortOrder = prevArtistSort;
    sharedState.artistSearchQuery = prevArtistQuery;
  }
});

test('workflow baseline: volume, mute, snapshot coverFileId, and formatting remain intact', () => {
  const prevEls = {
    audio: sharedElements.audio,
    volumeBar: sharedElements.volumeBar,
    muteButton: sharedElements.muteButton,
    volumeIcon: sharedElements.volumeIcon,
    topVolumeContainer: sharedElements.topVolumeContainer
  };
  const prevVol = sharedState.volume;
  const prevMuted = sharedState.isMuted;
  const prevSongs = sharedState.songs;
  const prevIdx = sharedState.currentIndex;

  try {
    sharedElements.audio = { volume: 1, muted: false, paused: true, ended: false, currentTime: 12, duration: 180 };
    sharedElements.volumeBar = { value: '1', style: { setProperty: () => {} }, setAttribute: () => {} };
    sharedElements.muteButton = { setAttribute: () => {} };
    sharedElements.volumeIcon = { innerHTML: '' };
    sharedElements.topVolumeContainer = { classList: createMockClassList() };

    setVolume(0.6);
    assert.strictEqual(sharedState.volume, 0.6);
    assert.strictEqual(sharedElements.audio.volume, 0.6);
    toggleMute();
    assert.strictEqual(sharedState.isMuted, true);
    assert.strictEqual(sharedElements.audio.muted, true);
    toggleMute();
    assert.strictEqual(sharedState.isMuted, false);

    sharedState.songs = [{ ...SAMPLE_CATALOG[0], coverFileId: 'cov_1234567890' }];
    sharedState.currentIndex = 0;
    const snap = getPlayerSnapshot();
    assert.strictEqual(snap.track.coverFileId, 'cov_1234567890');
    assert.strictEqual(formatDuration(snap.duration), '3:00');
    assert.strictEqual(playerActions.toggleMute, toggleMute);
  } finally {
    Object.assign(sharedElements, prevEls);
    sharedState.volume = prevVol;
    sharedState.isMuted = prevMuted;
    sharedState.songs = prevSongs;
    sharedState.currentIndex = prevIdx;
  }
});

test('workflow baseline: modal focus restore, invalid queue move rejection, and device-menu routing', () => {
  const prevDoc = globalThis.document;
  const trigger = { focus: () => { trigger.restored = true; } };
  const input = { focus: () => { input.focused = true; } };
  const prevModal = sharedElements.addSongsModal;
  const prevInput = sharedElements.modalSearchInput;
  const prevList = sharedElements.modalSongList;

  try {
    globalThis.document = {
      activeElement: trigger,
      createElement: (t) => createMockElement(t),
      createDocumentFragment: createMockDocumentFragment
    };
    sharedElements.addSongsModal = createMockElement('div', 'add-songs-modal', ['hidden']);
    sharedElements.modalSearchInput = input;
    sharedElements.modalSongList = createMockElement('ul');
    sharedState.playlists = [{ id: 'pl_wf', title: 'WF', songs: [] }];
    sharedState.activePlaylistId = 'pl_wf';
    openAddSongsModal();
    assert.strictEqual(input.focused, true);
    assert.strictEqual(sharedElements.addSongsModal.classList.contains('hidden'), false);
    closeAddSongsModal();
    assert.strictEqual(trigger.restored, true);
    assert.strictEqual(sharedElements.addSongsModal.classList.contains('hidden'), true);

    assert.strictEqual(moveQueueSong(-1, 0), false);
    assert.strictEqual(moveQueueSong(0, 0), false);
    assert.strictEqual(moveQueueSong(0, 999), false);

    const env = createDeviceMenuTestEnv();
    assert.deepStrictEqual({ ...env.win.HealersDeviceMenu.openTab('playlists') }, { ok: true, closedQueue: false });
    assert.strictEqual(env.getSongsRenderCount(), 0);
    assert.strictEqual(env.playlistOverlay.classList.contains('hidden'), false);

    // Outside click inside The One card preserves open drawer
    const card = createMockElement('div', '', ['the-one-card']);
    const btn = createMockElement('button', '', ['the-one-play-btn']);
    card.appendChild(btn);
    env.dispatchDocClick(btn);
    assert.strictEqual(env.panel.classList.contains('is-open'), true);
  } finally {
    globalThis.document = prevDoc;
    sharedElements.addSongsModal = prevModal;
    sharedElements.modalSearchInput = prevInput;
    sharedElements.modalSongList = prevList;
  }
});

test('workflow baseline: backend contracts, mode normalization, and excluded Three.js CDN URL remain untouched', async (t) => {
  assert.strictEqual(normalizeChannelId('  -100123 '), '-100123');
  assert.strictEqual(isExpectedChannel({ id: -100123 }, '-100123'), true);
  assert.doesNotThrow(() => validateFileId('valid_audio_file_id_12345'));
  assert.throws(() => validateFileId('bad'), (err) => err.statusCode === 400);

  const methodRes = createMockApiRes();
  await songsHandler({ method: 'POST' }, methodRes);
  assert.strictEqual(methodRes.statusCode, 405);

  const streamMethodRes = createMockApiRes();
  await streamHandler({ method: 'POST' }, streamMethodRes);
  assert.strictEqual(streamMethodRes.statusCode, 405);

  const origFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = origFetch; });
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, result: { file_id: 'valid_id_12345', file_path: 'music/a.mp3' } })
  });
  const fileInfo = await getTelegramFile('tok', 'valid_id_12345');
  assert.strictEqual(fileInfo.file_path, 'music/a.mp3');

  // Verify excluded Issue #2 items remain untouched
  assert.strictEqual(normalizePlayerMode('retro'), 'retro');
  assert.strictEqual(normalizePlayerMode('the-one'), 'the-one');
  const html = fs.readFileSync('index.html', 'utf8');
  assert.match(html, /https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.168\.0\/build\/three\.module\.js/);
  assert.strictEqual((html.match(/id=["']audio-player["']/g) || []).length, 1);
  assert.strictEqual((html.match(/id=["']crt-screen["']/g) || []).length, 1);
  const device3d = fs.readFileSync('js/device-3d.js', 'utf8');
  assert.match(device3d, /return\s+'retro'/);
});

/* ============================================================================
 * PART 2 — Remediation Acceptance Tests (Issues #1, #3, #4, #5)
 * Run with REMEDIATION_VERIFY=1 after applying the approved plan.
 * ========================================================================== */

acceptanceTest('Issue #1: playing playlist/artist preserves full catalog, search click-to-play, queue dedupe, and refresh isolation', async () => {
  const playlistSongs = [SAMPLE_CATALOG[2], SAMPLE_CATALOG[3]];
  const app = await bootFreshApp({
    songs: SAMPLE_CATALOG,
    playlists: [{ id: 'pl_beta', title: 'Beta Mix', owner: 'You', isPublic: true, updatedAt: Date.now(), songs: playlistSongs, isOffline: false }]
  });

  try {
    const { state, els } = { state: app.mod.state, els: app.els };
    assert.strictEqual(state.songs.length, 4, 'Initial catalog must have 4 songs');
    assert.ok(Array.isArray(state.queue), 'state.queue must exist separately from state.songs');

    // 1. Open playlist and click Play
    state.activePlaylistId = 'pl_beta';
    app.mod.renderPlaylistDetail();
    els.get('pl-play-btn').click();
    await new Promise((r) => setTimeout(r, 15));

    assert.strictEqual(state.songs.length, 4, 'Playing playlist must NOT overwrite master catalog state.songs');
    assert.strictEqual(state.queue.length, 2, 'Active queue must contain only playlist tracks');
    assert.strictEqual(state.queueSource, 'playlist');
    assert.ok(app.audio.src.includes('track_b1_0003'), `Expected first playlist track, got ${app.audio.src}`);

    // 2. Artists hub & All Songs still show the entire catalog
    assert.strictEqual(app.mod.getArtistsList().length, 2, 'All artists must stay visible during playlist playback');
    assert.strictEqual(app.mod.getSortedSongIndices().length, 4, 'All Songs must keep all 4 tracks');

    // 3. Search for a song outside the playlist queue and select via Enter -> must play it
    els.get('search-button').click();
    const searchInput = els.get('global-search-input');
    searchInput.value = 'Alpha Dawn';
    searchInput.dispatchEvent({ type: 'input', target: searchInput });
    await new Promise((r) => setTimeout(r, 140));
    searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(app.audio.src.includes('track_a1_0001'), `Search result outside prior playlist must play, got ${app.audio.src}`);

    // 4. Switch to Artist Alpha playback, verify catalog intact, then test queue dedupe toast
    state.activeArtistName = 'Artist Alpha';
    app.mod.renderArtistDetail();
    els.get('artist-play-btn').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.strictEqual(state.songs.length, 4, 'Playing artist must NOT overwrite master catalog state.songs');
    assert.strictEqual(state.queue.length, 2);

    app.clearToasts();
    els.get('artist-queue-btn').click();
    assert.strictEqual(state.queue.length, 2, 'Re-adding existing artist tracks must not duplicate queue');
    assert.doesNotMatch(app.getToasts().join(' '), /Added 2 track/, 'Must report actual addedCount (0 / already in queue)');

    // 5. Refresh adds a 5th track to master catalog without clobbering active artist queue
    const fifth = { file_id: 'track_c1_0005', file_unique_id: 'u_c1', title: 'Cobalt Sky', performer: 'Artist Gamma', duration: 200 };
    app.setRefreshResponder(async () => ({
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'x-throttled' ? 'false' : null) },
      json: async () => [...SAMPLE_CATALOG, fifth].slice().reverse()
    }));
    els.get('refresh-songs-btn').click();
    await new Promise((r) => setTimeout(r, 30));
    assert.strictEqual(state.songs.length, 5, 'Catalog refresh must add new track to state.songs');
    assert.strictEqual(state.queue.length, 2, 'Catalog refresh must preserve active scoped queue');

    // 6. moveQueueSong reorders state.queue without mutating state.songs
    const catalogSnapshot = state.songs.map((s) => s.file_id);
    const firstQueueId = state.queue[0].file_id;
    const secondQueueId = state.queue[1].file_id;
    assert.strictEqual(app.mod.moveQueueSong(0, 1), true);
    assert.deepStrictEqual(state.queue.map((s) => s.file_id), [secondQueueId, firstQueueId]);
    assert.deepStrictEqual(state.songs.map((s) => s.file_id), catalogSnapshot);
  } finally {
    app.cleanup();
  }
});

acceptanceTest('Issue #3: audio error retries transiently, skips unavailable tracks with cap, and handles NotAllowedError/AbortError', async () => {
  const app = await bootFreshApp({ songs: SAMPLE_CATALOG.slice(0, 2) });

  try {
    const { els } = app;

    // 1. MEDIA_ERR_ABORTED (code 1) is ignored silently
    app.clearToasts();
    app.audio.src = '/api/stream?file_id=track_a1_0001';
    app.audio.error = { code: 1 };
    app.audio.dispatchEvent('error');
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(app.getToasts().length, 0, 'MEDIA_ERR_ABORTED must not show error toast');
    assert.ok(app.audio.src.includes('track_a1_0001'));

    // 2. Persistent stream error skips to next track, then caps and stops cleanly without infinite loop
    // Broken streams reject playback instead of firing 'playing'
    app.clearToasts();
    app.setPlayRejectError(Object.assign(new Error('Unsupported stream'), { name: 'NotSupportedError' }));
    app.audio.error = { code: 4 }; // MEDIA_ERR_SRC_NOT_SUPPORTED (skip immediately)
    app.audio.dispatchEvent('error');
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(app.audio.src.includes('track_a2_0002'), `Expected auto-skip to second track, got ${app.audio.src}`);
    assert.match(app.getToasts().join(' '), /Skipping unavailable track/i);

    app.clearToasts();
    app.audio.error = { code: 4 };
    app.audio.dispatchEvent('error');
    await new Promise((r) => setTimeout(r, 30));
    assert.match(app.getToasts().join(' '), /Playback stopped/i);
    assert.strictEqual(els.get('play-button').getAttribute('aria-label'), 'Play');

    // 3. Transient network error (code 2) retries current track once after 400ms without skipping
    app.clearToasts();
    app.setPlayRejectError(null);
    const loadsBeforeRetry = app.audio._loads || 0;
    const srcBeforeRetry = app.audio.src;
    app.audio.error = { code: 2 };
    app.audio.dispatchEvent('error');
    await new Promise((r) => setTimeout(r, 500));
    assert.ok((app.audio._loads || 0) > loadsBeforeRetry, 'Network error must retry loading current track');
    assert.ok(
      app.audio.src.startsWith(`${srcBeforeRetry}&retry=`),
      `First network error must retry same track instead of skipping (got ${app.audio.src})`
    );

    // 4. AbortError stays silent and NotAllowedError prompts user without auto-skipping
    app.clearToasts();
    app.setPlayRejectError(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    await app.mod.playerActions.startSong(0);
    assert.strictEqual(app.getToasts().length, 0, 'AbortError must remain silent');

    app.clearToasts();
    const curSrc = app.audio.src;
    app.setPlayRejectError(Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' }));
    await app.mod.playerActions.startSong(0);
    assert.match(app.getToasts().join(' '), /Tap Play to start audio/i);
    assert.ok(app.audio.src.includes('track_a1_0001'), `NotAllowedError must keep selected track, not skip (${curSrc})`);
  } finally {
    app.cleanup();
  }
});

acceptanceTest('Issue #3: api/stream aborts upstream Telegram request on disconnect, returns HEAD metadata, and handles upstream errors cleanly', async (t) => {
  const origFetch = globalThis.fetch;
  const origEnv = { ...process.env };
  process.env.TELEGRAM_BOT_TOKEN = 'test-bot-token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  resetCatalogCacheForTest();
  clearTelegramFileCache();

  t.after(() => {
    globalThis.fetch = origFetch;
    process.env = origEnv;
    resetCatalogCacheForTest();
    clearTelegramFileCache();
  });

  globalThis.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes('mock-upstash.io')) {
      const [, key] = JSON.parse(opts.body || '[]');
      if (key === 'murex:catalog') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ result: JSON.stringify([{ file_id: 'valid_file_id_1234' }]) })
        };
      }
      return { ok: true, status: 200, json: async () => ({ result: '0' }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: { file_id: 'valid_file_id_1234', file_path: 'music/sample.mp3', file_size: 43210 } })
    };
  };

  // 1. Client disconnect aborts upstream request
  let upstreamDestroyed = false;
  const disconnectHttpsReq = (_url, _opts, cb) => {
    const fakeReq = new EventEmitter();
    fakeReq.setTimeout = () => fakeReq;
    fakeReq.end = () => {
      const fakeUpstream = new EventEmitter();
      fakeUpstream.statusCode = 200;
      fakeUpstream.headers = { 'content-type': 'audio/mpeg', 'content-length': '9999' };
      fakeUpstream.pipe = () => {}; // stay open until client closes
      cb(fakeUpstream);
    };
    fakeReq.destroy = () => { upstreamDestroyed = true; };
    return fakeReq;
  };

  const discRes = createMockApiRes();
  const handlerPromise = streamHandler(
    { method: 'GET', query: { file_id: 'valid_file_id_1234' }, headers: {} },
    discRes,
    { httpsRequest: disconnectHttpsReq }
  );
  await new Promise((r) => setTimeout(r, 15));
  discRes.emit('close');
  assert.strictEqual(upstreamDestroyed, true, 'Upstream Telegram request must be destroyed on client disconnect');
  await handlerPromise;

  // 2. HEAD returns Content-Length, Content-Type, Accept-Ranges, and nosniff from cached file metadata
  const headRes = createMockApiRes();
  await streamHandler({ method: 'HEAD', query: { file_id: 'valid_file_id_1234' }, headers: {} }, headRes);
  assert.strictEqual(headRes.statusCode, 200);
  assert.strictEqual(headRes.getHeader('content-length'), '43210');
  assert.strictEqual(headRes.getHeader('content-type'), 'audio/mpeg');
  assert.strictEqual(headRes.getHeader('accept-ranges'), 'bytes');
  assert.strictEqual(headRes.getHeader('x-content-type-options'), 'nosniff');

  // 3. Upstream 416 error returns 416 JSON with Cache-Control: no-store (never audio/mpeg)
  const errHttpsReq = (_url, _opts, cb) => {
    const fakeReq = new EventEmitter();
    fakeReq.setTimeout = () => fakeReq;
    fakeReq.end = () => {
      const fakeUpstream = new EventEmitter();
      fakeUpstream.statusCode = 416;
      fakeUpstream.headers = { 'content-range': 'bytes */1000', 'content-type': 'text/plain' };
      fakeUpstream.resume = () => {};
      cb(fakeUpstream);
    };
    fakeReq.destroy = () => {};
    return fakeReq;
  };

  const errRes = createMockApiRes();
  await streamHandler(
    { method: 'GET', query: { file_id: 'valid_file_id_1234' }, headers: { range: 'bytes=5000-' } },
    errRes,
    { httpsRequest: errHttpsReq }
  );
  assert.strictEqual(errRes.statusCode, 416);
  assert.notStrictEqual(errRes.getHeader('content-type'), 'audio/mpeg');
  assert.strictEqual(errRes.getHeader('cache-control'), 'no-store');
});

acceptanceTest('Issue #4: songs.js lowers CDN cache TTL, releases lock on failed sync, and client honors X-Throttled header', async (t) => {
  const origFetch = globalThis.fetch;
  const origEnv = { ...process.env };
  process.env.TELEGRAM_BOT_TOKEN = 'mock-tok';
  process.env.TELEGRAM_CHANNEL_ID = 'mock-ch';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock.upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis';
  delete process.env.REFRESH_SECRET;

  t.after(() => {
    globalThis.fetch = origFetch;
    process.env = origEnv;
  });

  let lockHolder = null;
  let lockReleased = false;
  let telegramShouldFail = true;

  globalThis.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes('mock.upstash.io')) {
      const body = JSON.parse(opts.body || '[]');
      const [cmd, key, val] = body;
      if (cmd === 'GET' && key === 'murex:catalog') return { ok: true, json: async () => ({ result: '[]' }) };
      if (cmd === 'GET' && key === 'murex:offset') return { ok: true, json: async () => ({ result: '0' }) };
      if (cmd === 'SET' && key === 'murex:refresh:lastrun' && body.includes('NX')) {
        if (lockHolder !== null) return { ok: true, json: async () => ({ result: null }) };
        lockHolder = val;
        return { ok: true, json: async () => ({ result: 'OK' }) };
      }
      if (cmd === 'EVAL' && body[3] === 'murex:refresh:lastrun') {
        if (lockHolder === body[4]) {
          lockHolder = null;
          lockReleased = true;
          return { ok: true, json: async () => ({ result: 1 }) };
        }
        return { ok: true, json: async () => ({ result: 0 }) };
      }
      return { ok: true, json: async () => ({ result: 'OK' }) };
    }
    if (s.includes('api.telegram.org')) {
      if (telegramShouldFail) {
        return { ok: false, status: 500, json: async () => ({ ok: false, description: 'Telegram down' }) };
      }
      return { ok: true, json: async () => ({ ok: true, result: [] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  // 1. Standard read uses shorter cache TTL
  const readRes = createMockApiRes();
  await songsHandler({ method: 'GET', query: {}, headers: {} }, readRes);
  assert.strictEqual(readRes.getHeader('cache-control'), 'public, s-maxage=60, stale-while-revalidate=120');

  // 2. Failed refresh releases lock so retries are not locked out
  const failRes = createMockApiRes();
  await songsHandler({ method: 'GET', query: { refresh: '1' }, headers: {} }, failRes);
  assert.strictEqual(failRes.statusCode, 500);
  assert.strictEqual(lockReleased, true, 'Failed sync must release refresh lock');
  assert.strictEqual(lockHolder, null, 'Lock must be free immediately after failed sync');

  // 3. Successful refresh retains cooldown lock and returns structured payload
  telegramShouldFail = false;
  const okRes = createMockApiRes();
  await songsHandler({ method: 'GET', query: { refresh: '1' }, headers: {} }, okRes);
  assert.strictEqual(okRes.statusCode, 200);
  assert.ok(lockHolder !== null, 'Successful sync must retain cooldown lock');
  assert.strictEqual(okRes.getHeader('x-throttled'), 'false');
  assert.strictEqual(okRes.body.throttled, false);
  assert.ok(Array.isArray(okRes.body.songs));

  // 4. Client honors X-Throttled: true even on plain JSON array (without .throttled prop) and counts unique new IDs
  const app = await bootFreshApp({ songs: SAMPLE_CATALOG });
  try {
    app.clearToasts();
    app.setRefreshResponder(async () => ({
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'x-throttled' ? 'true' : null) },
      json: async () => SAMPLE_CATALOG.slice().reverse()
    }));
    const btn = app.els.get('refresh-songs-btn');
    btn.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.match(app.getToasts().join(' '), /Synced recently/i);
    assert.ok(!btn.innerHTML.includes('20 6 9 17 4 12'), 'Throttled refresh must NOT show green success checkmark');

    // Same length (4), 1 removed + 1 new track -> must report 1 new track
    btn.disabled = false;
    app.clearToasts();
    const swapped = [
      SAMPLE_CATALOG[0],
      SAMPLE_CATALOG[1],
      SAMPLE_CATALOG[2],
      { file_id: 'track_z9_9999', file_unique_id: 'u_z9', title: 'Zenith', performer: 'New Artist', duration: 150 }
    ];
    app.setRefreshResponder(async () => ({
      ok: true,
      status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'x-throttled' ? 'false' : null) },
      json: async () => swapped.slice().reverse()
    }));
    btn.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.match(app.getToasts().join(' '), /Synced 1 new track/i);
  } finally {
    app.cleanup();
  }

  // 5. #refresh-songs-btn stays in Songs header (not moved into settingsView)
  const env = createDeviceMenuTestEnv();
  assert.strictEqual(env.refreshBtn.parentElement, env.songsHeaderTop, 'Refresh button must remain in .songs-header-top');
  assert.ok(env.settingsView.querySelector('#player-mode-selector'), 'Settings mode selector must still initialize');
});

acceptanceTest('Issue #5: playlist reorder enabled, Queue close restores prior tab, stubs cleaned up, and no fake stats seeded', async () => {
  // 1. CSS no longer hides playlist reorder buttons
  const deviceCss = fs.readFileSync('css/device.css', 'utf8');
  assert.strictEqual(
    /\.track-actions-cell\s+\.move-up-btn[\s\S]*?display:\s*none/i.test(deviceCss),
    false,
    'css/device.css must not force display: none on playlist move-up/move-down buttons'
  );

  // 2. Closing Queue restores Playlists and Artists tabs instead of jumping to Songs
  const env = createDeviceMenuTestEnv();
  env.win.HealersDeviceMenu.openTab('playlists');
  assert.strictEqual(env.win.HealersDeviceMenu.getActiveTab(), 'playlists');
  env.queueContainer.classList.remove('hidden');
  env.fireObservers(env.queueContainer);
  env.queueContainer.classList.add('hidden');
  env.fireObservers(env.queueContainer);
  assert.strictEqual(env.win.HealersDeviceMenu.getActiveTab(), 'playlists', 'Closing Queue must restore Playlists tab');

  env.win.HealersDeviceMenu.openTab('artists');
  env.queueContainer.classList.remove('hidden');
  env.fireObservers(env.queueContainer);
  env.queueContainer.classList.add('hidden');
  env.fireObservers(env.queueContainer);
  assert.strictEqual(env.win.HealersDeviceMenu.getActiveTab(), 'artists', 'Closing Queue must restore Artists tab');

  // Reopening via hamburger after closing panel still defaults to Songs
  env.dispatchDocClick(env.hamburgerBtn);
  assert.strictEqual(env.panel.classList.contains('is-open'), false);
  env.dispatchDocClick(env.hamburgerBtn);
  assert.strictEqual(env.win.HealersDeviceMenu.getActiveTab(), 'songs');

  // 3. No fake play history seeded, Offline hidden & inert, Share copies plain-text tracklist without fake link claim
  const app = await bootFreshApp({
    songs: SAMPLE_CATALOG,
    playlists: [{
      id: 'pl_share',
      title: 'Road Trip',
      owner: 'You',
      isPublic: true,
      updatedAt: Date.now(),
      songs: [SAMPLE_CATALOG[0], SAMPLE_CATALOG[2]],
      isOffline: false
    }]
  });

  try {
    assert.strictEqual(app.localStorage.getItem('murex_play_history'), null, 'Must not seed fake murex_play_history');
    assert.strictEqual(app.mod.state.playHistory.length, 0);

    app.mod.state.activePlaylistId = 'pl_share';
    app.mod.state.playlistSortOrder = 'custom';
    app.mod.state.playlistSearchQuery = '';
    app.mod.renderPlaylistDetail();

    // Playlist reorder buttons enabled in custom order, disabled when sorted or filtered
    const customRows = app.els.get('pl-track-list').children;
    assert.strictEqual(customRows.length, 2);
    assert.ok(customRows[0].innerHTML.includes('move-down-btn') && !customRows[0].innerHTML.match(/move-down-btn[^>]*disabled/), 'First track move-down must be enabled in custom order');
    assert.ok(customRows[1].innerHTML.includes('move-up-btn') && !customRows[1].innerHTML.match(/move-up-btn[^>]*disabled/), 'Second track move-up must be enabled in custom order');

    app.mod.state.playlistSortOrder = 'title';
    app.mod.renderPlaylistTracks();
    const sortedRows = app.els.get('pl-track-list').children;
    assert.ok(sortedRows[0].innerHTML.match(/move-down-btn[^>]*disabled/), 'Reorder buttons must be disabled when sorted by title');

    app.mod.state.playlistSortOrder = 'custom';
    app.mod.state.playlistSearchQuery = 'Alpha';
    app.mod.renderPlaylistTracks();
    const filteredRows = app.els.get('pl-track-list').children;
    assert.ok(filteredRows[0].innerHTML.match(/move-up-btn[^>]*disabled/), 'Reorder buttons must be disabled while search filter is active');
    app.mod.state.playlistSearchQuery = '';
    app.mod.renderPlaylistDetail();

    // Offline button stays available (backed by real audioCache + syncOfflinePlaylists from main)
    const offlineBtn = app.els.get('pl-offline-btn');
    assert.ok(!offlineBtn.hidden && !offlineBtn.classList.contains('device-hidden-legacy'), 'Real Offline caching button must remain visible');
    app.clearToasts();
    offlineBtn.click();
    assert.match(app.getToasts().join(' '), /Caching "Road Trip" for offline listening/i);

    // Share copies plain-text tracklist (no URL, no "link copied")
    app.clearToasts();
    app.els.get('pl-share-btn').click();
    await new Promise((r) => setTimeout(r, 15));
    const copied = app.getCopiedText() || '';
    assert.ok(copied.includes('Road Trip'), 'Copied tracklist must include playlist title');
    assert.ok(copied.includes('Alpha Dawn') && copied.includes('Beacon Lights'), 'Copied tracklist must include track titles');
    assert.doesNotMatch(copied, /https?:\/\//i, 'Must not invent share URLs');
    assert.doesNotMatch(app.getToasts().join(' '), /link copied/i, 'Toast must not claim a link was copied');
  } finally {
    app.cleanup();
  }
});
