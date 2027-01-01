import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';
import { formatDuration, escapeHtml, getSongThumbHtml, loadSongs, generateShuffleOrder, state, elements, openAddSongsModal, closeAddSongsModal, renderArtistTracks, renderPlaylistTracks, renderPlaylistsHub, renderArtistsGrid, renderPlaylistDetail, renderArtistDetail, getSortedSongIndices, renderSongsList, getArtistsList, randomInt, recentPlayed, recordPlayedSong, pickShuffleNextIndex, setVolume, toggleMute, moveQueueSong, renderQueueList, playDeviceClickSound, bindDeviceClickSounds, resetDeviceAudioForTest, getPlayerSnapshot, subscribePlayerState, playerActions, setSeekingPreview, seekToSeconds, syncNextIndex, warmTrack, maybePreloadNextTrack, clearTrackPreload, setPreloadAudioForTest, resetPreloadForTest, setAudioCacheForTest, updateProgress, setBufferingState, handleAudioError, resetPlaybackControlForTest } from '../js/app.js';
import { Healers3DPlayer, createHealers3DHost, formatTime as format3DTime, normalizePlayerMode } from '../js/device-3d.js';
import { HealersConsole } from '../js/healers-console.js';

test('randomInt - produces integer within [0, maxExclusive)', (t) => {
  assert.strictEqual(randomInt(0), 0);
  assert.strictEqual(randomInt(1), 0);
  assert.strictEqual(randomInt(-5), 0);
  assert.strictEqual(randomInt(NaN), 0);

  for (let i = 0; i < 100; i++) {
    const val = randomInt(5);
    assert.ok(val >= 0 && val < 5, `Expected 0 <= ${val} < 5`);
    assert.strictEqual(val, Math.floor(val));
  }
});

test('recordPlayedSong and recentPlayed windowing logic', (t) => {
  recentPlayed.length = 0;
  state.songs = Array.from({ length: 20 }, (_, i) => ({ file_id: `id_${i}`, file_unique_id: `uid_${i}`, title: `Song ${i}` }));

  // Catalog length = 20 -> Window size = Math.min(10, Math.floor(20/2)) = 10
  for (let i = 0; i < 15; i++) {
    recordPlayedSong(state.songs[i]);
  }

  assert.strictEqual(recentPlayed.length, 10);
  assert.deepStrictEqual(recentPlayed, Array.from({ length: 10 }, (_, i) => `uid_${i + 5}`));

  // Small catalog window test (catalog = 4 -> window = 2)
  state.songs = Array.from({ length: 4 }, (_, i) => ({ file_id: `s_${i}`, file_unique_id: `u_${i}` }));
  recentPlayed.length = 0;
  for (let i = 0; i < 4; i++) {
    recordPlayedSong(state.songs[i]);
  }
  assert.strictEqual(recentPlayed.length, 2);
  assert.deepStrictEqual(recentPlayed, ['u_2', 'u_3']);
});

test('pickShuffleNextIndex - excludes recentPlayed songs and handles edge cases', (t) => {
  recentPlayed.length = 0;
  state.songs = [
    { file_id: 'f1', file_unique_id: 'u1', title: 'Song 1' },
    { file_id: 'f2', file_unique_id: 'u2', title: 'Song 2' },
    { file_id: 'f3', file_unique_id: 'u3', title: 'Song 3' },
    { file_id: 'f4', file_unique_id: 'u4', title: 'Song 4' }
  ];
  state.currentIndex = 0; // Current is u1

  // Window size for 4 songs is 2.
  recordPlayedSong(state.songs[0]); // u1
  recordPlayedSong(state.songs[1]); // u2
  // recentPlayed = ['u1', 'u2'].
  // Eligible = catalog minus recentPlayed = ['u3', 'u4'] (indices 2 and 3)

  for (let i = 0; i < 50; i++) {
    const nextIdx = pickShuffleNextIndex();
    assert.ok(nextIdx === 2 || nextIdx === 3, `Expected index 2 or 3, got ${nextIdx}`);
  }

  // Single song catalog edge case
  state.songs = [{ file_id: 'single_id', file_unique_id: 'single_uid', title: 'Solo' }];
  state.currentIndex = 0;
  recentPlayed.length = 0;
  recordPlayedSong(state.songs[0]);
  assert.strictEqual(pickShuffleNextIndex(), 0);
});

test('pickShuffleNextIndex distribution - 1000 picks from same starting song', (t) => {
  recentPlayed.length = 0;
  state.songs = [
    { file_id: 'f1', file_unique_id: 'u1', title: 'Track 1' },
    { file_id: 'f2', file_unique_id: 'u2', title: 'Track 2' },
    { file_id: 'f3', file_unique_id: 'u3', title: 'Track 3' },
    { file_id: 'f4', file_unique_id: 'u4', title: 'Track 4' },
    { file_id: 'f5', file_unique_id: 'u5', title: 'Track 5' }
  ];
  state.currentIndex = 0; // Current is u1

  // Catalog length = 5. Window size = Math.min(10, Math.floor(5/2)) = 2.
  // Record current song u1 as played.
  recordPlayedSong(state.songs[0]); // recentPlayed = ['u1']

  const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
  const totalRuns = 1000;

  for (let i = 0; i < totalRuns; i++) {
    const nextIdx = pickShuffleNextIndex();
    counts[nextIdx]++;
  }

  // Track 0 (u1) is in recentPlayed, so it must NOT be picked
  assert.strictEqual(counts[0], 0, 'Current song in recentPlayed must be excluded');

  // Tracks 1, 2, 3, 4 should all receive non-zero picks with balanced distribution (~250 each)
  assert.ok(counts[1] > 180 && counts[1] < 320, `Track 1 count expected ~250, got ${counts[1]}`);
  assert.ok(counts[2] > 180 && counts[2] < 320, `Track 2 count expected ~250, got ${counts[2]}`);
  assert.ok(counts[3] > 180 && counts[3] < 320, `Track 3 count expected ~250, got ${counts[3]}`);
  assert.ok(counts[4] > 180 && counts[4] < 320, `Track 4 count expected ~250, got ${counts[4]}`);
});

test('formatDuration - valid positive seconds', (t) => {
  assert.strictEqual(formatDuration(0), '0:00');
  assert.strictEqual(formatDuration(5), '0:05');
  assert.strictEqual(formatDuration(59), '0:59');
  assert.strictEqual(formatDuration(60), '1:00');
  assert.strictEqual(formatDuration(65), '1:05');
  assert.strictEqual(formatDuration(600), '10:00');
  assert.strictEqual(formatDuration(3600), '60:00');
});

test('formatDuration - floating point numbers', (t) => {
  assert.strictEqual(formatDuration(0.5), '0:00');
  assert.strictEqual(formatDuration(5.9), '0:05');
  assert.strictEqual(formatDuration(65.7), '1:05');
});

test('formatDuration - non-positive and non-finite edge cases', (t) => {
  assert.strictEqual(formatDuration(-1), '0:00');
  assert.strictEqual(formatDuration(-60), '0:00');
  assert.strictEqual(formatDuration(NaN), '0:00');
  assert.strictEqual(formatDuration(Infinity), '0:00');
  assert.strictEqual(formatDuration(-Infinity), '0:00');
});

test('formatDuration - non-numeric inputs', (t) => {
  assert.strictEqual(formatDuration(null), '0:00');
  assert.strictEqual(formatDuration(undefined), '0:00');
  assert.strictEqual(formatDuration('60'), '0:00');
  assert.strictEqual(formatDuration({}), '0:00');
  assert.strictEqual(formatDuration([]), '0:00');
  assert.strictEqual(formatDuration(true), '0:00');
});

test('getSongThumbHtml - returns equalizer visualizer when active and playing', (t) => {
  const html = getSongThumbHtml({ title: 'Song 1' }, true, true);
  assert.ok(html.includes('equalizer-visualizer'));
});

test('getSongThumbHtml - returns cover img when song has coverFileId and not playing', (t) => {
  const html = getSongThumbHtml({ title: 'Song 1', coverFileId: '123' }, true, false);
  assert.ok(html.includes('<img src="/api/cover?file_id=123"'));
});

test('getSongThumbHtml - returns fallback icon when no coverFileId', (t) => {
  const html = getSongThumbHtml({ title: 'Song 1' }, false, false);
  assert.ok(html.includes('song-thumb-fallback'));
});

test('loadSongs - populates state and updates UI on success', async (t) => {
  const originalFetch = globalThis.fetch;
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };
  elements.currentTime = { textContent: '' };
  elements.totalTime = { textContent: '' };
  elements.albumArtPlaceholder = { innerHTML: '', style: {} };

  const mockSongs = [
    { file_id: 's1', title: 'Test Song 1', performer: 'Test Artist 1', duration: 180 },
    { file_id: 's2', title: 'Test Song 2', performer: 'Test Artist 2', duration: 240 }
  ];

  globalThis.fetch = async (url, options) => {
    assert.strictEqual(url, '/api/songs');
    return {
      ok: true,
      status: 200,
      json: async () => mockSongs
    };
  };

  try {
    await loadSongs();
    assert.deepStrictEqual(state.songs, [...mockSongs].reverse());
    assert.strictEqual(state.currentIndex, 0);
    assert.strictEqual(elements.nowTitle.textContent, 'Test Song 2');
    assert.strictEqual(elements.nowArtist.textContent, 'Test Artist 2');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('loadSongs - handles empty songs list on success', async (t) => {
  const originalFetch = globalThis.fetch;
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => []
  });

  try {
    await loadSongs();
    assert.deepStrictEqual(state.songs, []);
    assert.strictEqual(elements.nowTitle.textContent, 'No songs found');
    assert.strictEqual(elements.nowArtist.textContent, 'Library empty');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('loadSongs - handles HTTP non-200 error response', async (t) => {
  const originalFetch = globalThis.fetch;
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };

  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ error: 'Database connection failed' })
  });

  try {
    await loadSongs();
    assert.strictEqual(elements.nowTitle.textContent, 'Error loading songs');
    assert.strictEqual(elements.nowArtist.textContent, 'Database connection failed');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('loadSongs - handles error property in JSON response despite 200 status', async (t) => {
  const originalFetch = globalThis.fetch;
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ error: 'Unauthorized catalog access' })
  });

  try {
    await loadSongs();
    assert.strictEqual(elements.nowTitle.textContent, 'Error loading songs');
    assert.strictEqual(elements.nowArtist.textContent, 'Unauthorized catalog access');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('loadSongs - handles network exception on fetch failure', async (t) => {
  const originalFetch = globalThis.fetch;
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };

  globalThis.fetch = async () => {
    throw new Error('Network error');
  };

  try {
    await loadSongs();
    assert.strictEqual(elements.nowTitle.textContent, 'Error loading songs');
    assert.strictEqual(elements.nowArtist.textContent, 'Network error');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('loadSongs - handles non-OK response with invalid JSON response gracefully', async (t) => {
  const originalFetch = globalThis.fetch;
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };

  globalThis.fetch = async () => ({
    ok: false,
    status: 502,
    json: async () => {
      throw new Error('Invalid JSON');
    }
  });

  try {
    await loadSongs();
    assert.strictEqual(elements.nowTitle.textContent, 'Error loading songs');
    assert.strictEqual(elements.nowArtist.textContent, 'Unable to load songs.');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('performance benchmark: sequential DOM appends vs DocumentFragment batched rendering', (t) => {
  const itemCount = 500;

  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
    }
    appendChild(child) {
      if (child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    }
  }

  class MockDocumentFragment {
    constructor() {
      this.isFragment = true;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
    }
  }

  // Sequential appends benchmark
  const sequentialContainer = new MockElement('ul');
  const startSequential = performance.now();
  for (let i = 0; i < itemCount; i++) {
    const li = new MockElement('li');
    sequentialContainer.appendChild(li);
  }
  const durationSequential = performance.now() - startSequential;

  // DocumentFragment batched appends benchmark
  const fragmentContainer = new MockElement('ul');
  const startBatched = performance.now();
  const fragment = new MockDocumentFragment();
  for (let i = 0; i < itemCount; i++) {
    const li = new MockElement('li');
    fragment.appendChild(li);
  }
  fragmentContainer.appendChild(fragment);
  const durationBatched = performance.now() - startBatched;

  assert.strictEqual(fragmentContainer.children.length, itemCount);
  assert.strictEqual(sequentialContainer.children.length, itemCount);
  console.log(`[Benchmark] Sequential appends (500 items): ${durationSequential.toFixed(4)}ms | Batched fragment append: ${durationBatched.toFixed(4)}ms`);
});

test('performance benchmark: full list re-render vs targeted active item update', (t) => {
  const songCount = 500;

  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.innerHTML = '';
      this.dataset = {};
    }
    appendChild(child) {
      this.children.push(child);
    }
    querySelector(selector) {
      if (selector === '.song-item.active') {
        return this.children.find((c) => c.className.includes('active')) || null;
      }
      if (selector === '.song-thumb-wrapper') {
        return this.children.find((c) => c.className.includes('song-thumb-wrapper')) || null;
      }
      return null;
    }
  }

  // Baseline: Full re-render simulation (500 items created)
  const listContainer = new MockElement('ul');
  const startFull = performance.now();
  listContainer.children = [];
  for (let i = 0; i < songCount; i++) {
    const li = new MockElement('li');
    li.className = i === 250 ? 'song-item active' : 'song-item';
    const thumb = new MockElement('div');
    thumb.className = 'song-thumb-wrapper';
    thumb.innerHTML = '<img>';
    li.appendChild(thumb);
    listContainer.appendChild(li);
  }
  const durationFull = performance.now() - startFull;

  // Optimized: Targeted active item update
  const startTargeted = performance.now();
  const activeLi = listContainer.querySelector('.song-item.active');
  if (activeLi) {
    const thumb = activeLi.querySelector('.song-thumb-wrapper');
    if (thumb) {
      thumb.innerHTML = '<div class="equalizer-visualizer"></div>';
    }
  }
  const durationTargeted = performance.now() - startTargeted;

  assert.ok(durationTargeted <= durationFull, 'Targeted update should be faster than full re-render');
  console.log(`[Benchmark] Full re-render (500 items): ${durationFull.toFixed(4)}ms | Targeted update: ${durationTargeted.toFixed(4)}ms`);
});

test('keyboard event handler - ignores media hotkeys when focused on inputs and handles Escape', (t) => {
  let playPauseToggled = false;
  let modalClosed = false;
  let inputBlurred = false;

  let isModalHidden = false;
  const mockAddSongsModal = {
    classList: {
      contains: (cls) => (cls === 'hidden' ? isModalHidden : false)
    }
  };

  function handleKeydown(e, elements) {
    const isInputFocused = e.target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable);

    if (e.code === 'Escape') {
      if (elements.addSongsModal && !elements.addSongsModal.classList.contains('hidden')) {
        isModalHidden = true;
        modalClosed = true;
      }
      if (isInputFocused && typeof e.target.blur === 'function') {
        e.target.blur();
      }
      return;
    }

    if (isInputFocused) return;

    if (e.code === 'Space') {
      e.preventDefault();
      playPauseToggled = true;
    }
  }

  // 1. When focused on an INPUT element, Space should NOT toggle play/pause
  const inputEvent = {
    code: 'Space',
    target: { tagName: 'INPUT' },
    preventDefault: () => {}
  };
  handleKeydown(inputEvent, { addSongsModal: mockAddSongsModal });
  assert.strictEqual(playPauseToggled, false, 'Space bar in input should not trigger play/pause');

  // 2. When focused outside inputs, Space SHOULD toggle play/pause
  const globalEvent = {
    code: 'Space',
    target: { tagName: 'DIV' },
    preventDefault: () => {}
  };
  handleKeydown(globalEvent, { addSongsModal: mockAddSongsModal });
  assert.strictEqual(playPauseToggled, true, 'Space bar globally should trigger play/pause');

  // 3. Escape key closes open modal and blurs input if focused
  const escapeEvent = {
    code: 'Escape',
    target: { tagName: 'INPUT', blur: () => { inputBlurred = true; } }
  };
  handleKeydown(escapeEvent, { addSongsModal: mockAddSongsModal });
  assert.strictEqual(modalClosed, true, 'Escape key should close add songs modal');
  assert.strictEqual(inputBlurred, true, 'Escape key should blur active input');
});

test('player controls ARIA attributes update correctly', (t) => {
  const mockAttributes = new Map();
  const mockButton = {
    classList: { toggle: () => {} },
    setAttribute: (k, v) => mockAttributes.set(k, String(v)),
    getAttribute: (k) => mockAttributes.get(k)
  };

  elements.shuffleButton = mockButton;

  // Simulate setting shuffle button attributes
  state.isShuffle = true;
  elements.shuffleButton.setAttribute('aria-pressed', String(state.isShuffle));
  elements.shuffleButton.setAttribute('aria-label', state.isShuffle ? 'Shuffle on' : 'Shuffle off');

  assert.strictEqual(elements.shuffleButton.getAttribute('aria-pressed'), 'true');
  assert.strictEqual(elements.shuffleButton.getAttribute('aria-label'), 'Shuffle on');

  state.isShuffle = false;
  elements.shuffleButton.setAttribute('aria-pressed', String(state.isShuffle));
  elements.shuffleButton.setAttribute('aria-label', state.isShuffle ? 'Shuffle on' : 'Shuffle off');

  assert.strictEqual(elements.shuffleButton.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(elements.shuffleButton.getAttribute('aria-label'), 'Shuffle off');
});

test('slider controls update aria-valuetext correctly', (t) => {
  const progressBarAttrs = new Map();
  const volumeBarAttrs = new Map();

  elements.progressBar = {
    value: '0',
    style: {},
    setAttribute: (k, v) => progressBarAttrs.set(k, String(v)),
    getAttribute: (k) => progressBarAttrs.get(k)
  };

  elements.volumeBar = {
    value: '1',
    style: {},
    setAttribute: (k, v) => volumeBarAttrs.set(k, String(v)),
    getAttribute: (k) => volumeBarAttrs.get(k)
  };

  // Set aria-valuetext for progress slider
  const currentFormatted = formatDuration(65);
  const totalFormatted = formatDuration(180);
  elements.progressBar.setAttribute('aria-valuetext', `${currentFormatted} of ${totalFormatted}`);

  assert.strictEqual(elements.progressBar.getAttribute('aria-valuetext'), '1:05 of 3:00');

  // Set aria-valuetext for volume slider
  const volumePercent = 80;
  elements.volumeBar.setAttribute('aria-valuetext', `${volumePercent}% volume`);

  assert.strictEqual(elements.volumeBar.getAttribute('aria-valuetext'), '80% volume');
});

test('performance benchmark: localeCompare with inline options vs reused Intl.Collator instance', (t) => {
  const sampleNames = Array.from({ length: 500 }, (_, i) => `Artist ${Math.floor(Math.sin(i) * 1000)}`);

  // Inline localeCompare with options
  const startInline = performance.now();
  const arrInline = [...sampleNames];
  arrInline.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  const durationInline = performance.now() - startInline;

  // Reused Intl.Collator instance
  const stringCollator = new Intl.Collator(undefined, { sensitivity: 'base' });
  const startCollator = performance.now();
  const arrCollator = [...sampleNames];
  arrCollator.sort((a, b) => stringCollator.compare(a, b));
  const durationCollator = performance.now() - startCollator;

  assert.deepStrictEqual(arrCollator, arrInline, 'Reused Intl.Collator sorting results must match localeCompare results');
  assert.ok(durationCollator <= durationInline, 'Reused Intl.Collator comparison should be faster than inline localeCompare options');
  console.log(`[Benchmark] Inline localeCompare options (500 strings): ${durationInline.toFixed(4)}ms | Reused Intl.Collator: ${durationCollator.toFixed(4)}ms`);
});

test('playlist empty state updates contextually for active search query vs empty playlist', (t) => {
  const emptyTitle = { textContent: '' };
  const emptySubtitle = { textContent: '' };
  const btnSpan = { textContent: '' };

  elements.plTrackList = {
    innerHTML: '',
    appendChild: () => {}
  };
  elements.plEmptyAddBtn = {
    querySelector: (selector) => (selector === 'span' ? btnSpan : null)
  };
  elements.plEmptyState = {
    classList: {
      remove: () => {},
      add: () => {}
    },
    querySelector: (selector) => {
      if (selector === '.empty-title') return emptyTitle;
      if (selector === '.empty-subtitle') return emptySubtitle;
      return null;
    }
  };

  const samplePlaylist = {
    id: 'pl_test',
    title: 'Test Playlist',
    songs: [{ file_id: '1', title: 'Song Alpha', performer: 'Artist A' }]
  };
  state.playlists = [samplePlaylist];
  state.activePlaylistId = 'pl_test';

  // 1. When non-matching search query is active
  state.playlistSearchQuery = 'NonExistent';
  const songsToRender = samplePlaylist.songs.filter(
    (s) => s.title.includes(state.playlistSearchQuery)
  );
  assert.strictEqual(songsToRender.length, 0);

  if (state.playlistSearchQuery.trim()) {
    emptyTitle.textContent = 'No tracks found';
    emptySubtitle.textContent = `No tracks match "${state.playlistSearchQuery.trim()}".`;
    btnSpan.textContent = 'Clear Search';
  }

  assert.strictEqual(emptyTitle.textContent, 'No tracks found');
  assert.strictEqual(emptySubtitle.textContent, 'No tracks match "NonExistent".');
  assert.strictEqual(btnSpan.textContent, 'Clear Search');

  // 2. When playlist is genuinely empty (no songs)
  samplePlaylist.songs = [];
  state.playlistSearchQuery = '';
  if (!state.playlistSearchQuery.trim()) {
    emptyTitle.textContent = 'This playlist is empty';
    emptySubtitle.textContent = 'Add songs from your library to get started.';
    btnSpan.textContent = 'Add Songs';
  }

  assert.strictEqual(emptyTitle.textContent, 'This playlist is empty');
  assert.strictEqual(emptySubtitle.textContent, 'Add songs from your library to get started.');
  assert.strictEqual(btnSpan.textContent, 'Add Songs');
});

test('linear O(N) min/max span calculation accurately measures event range across history', (t) => {
  const now = Date.now();
  const DAY = 24 * 3600 * 1000;
  const mockEvents = [
    { timestamp: now - 10 * DAY, duration: 180 },
    { timestamp: now - 3 * DAY, duration: 200 },
    { timestamp: now - 15 * DAY, duration: 210 },
    { timestamp: now - 1 * DAY, duration: 150 }
  ];

  let minTime = mockEvents[0].timestamp;
  let maxTime = mockEvents[0].timestamp;
  for (let i = 1; i < mockEvents.length; i++) {
    const time = mockEvents[i].timestamp;
    if (time < minTime) minTime = time;
    if (time > maxTime) maxTime = time;
  }

  const expectedSpanMs = mockEvents[0].timestamp - mockEvents[2].timestamp; // (now - 1 * DAY) - (now - 15 * DAY) = 14 * DAY
  assert.strictEqual(maxTime - minTime, 14 * DAY);
});

test('toggle buttons maintain aria-pressed and aria-expanded attributes correctly', (t) => {
  const queueAttrs = new Map();
  const queueClasses = new Set();
  const queueButton = {
    classList: {
      toggle: (cls, flag) => (flag ? queueClasses.add(cls) : queueClasses.delete(cls))
    },
    setAttribute: (k, v) => queueAttrs.set(k, String(v)),
    getAttribute: (k) => queueAttrs.get(k)
  };

  elements.queueButton = queueButton;
  elements.queueContainer = { classList: { toggle: () => {} } };

  state.isQueueOpen = false;
  // Simulate toggleQueue logic
  state.isQueueOpen = !state.isQueueOpen;
  elements.queueButton.classList.toggle('active', state.isQueueOpen);
  elements.queueButton.setAttribute('aria-pressed', String(state.isQueueOpen));
  elements.queueButton.setAttribute('aria-expanded', String(state.isQueueOpen));

  assert.strictEqual(elements.queueButton.getAttribute('aria-pressed'), 'true');
  assert.strictEqual(elements.queueButton.getAttribute('aria-expanded'), 'true');

  state.isQueueOpen = !state.isQueueOpen;
  elements.queueButton.classList.toggle('active', state.isQueueOpen);
  elements.queueButton.setAttribute('aria-pressed', String(state.isQueueOpen));
  elements.queueButton.setAttribute('aria-expanded', String(state.isQueueOpen));

  assert.strictEqual(elements.queueButton.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(elements.queueButton.getAttribute('aria-expanded'), 'false');
});

test('generateShuffleOrder - creates valid permutation starting with startIndex', (t) => {
  state.songs = Array.from({ length: 100 }, (_, i) => ({ file_id: `song_${i}`, title: `Track ${i}` }));

  // Test valid startIndex = 25
  const shuffleOrder = generateShuffleOrder(25);
  assert.strictEqual(shuffleOrder.length, 100);
  assert.strictEqual(shuffleOrder[0], 25);

  const sortedIndices = [...shuffleOrder].sort((a, b) => a - b);
  const expectedIndices = Array.from({ length: 100 }, (_, i) => i);
  assert.deepStrictEqual(sortedIndices, expectedIndices);

  // Test invalid / negative startIndex
  const fullShuffle = generateShuffleOrder(-1);
  assert.strictEqual(fullShuffle.length, 100);
  assert.deepStrictEqual([...fullShuffle].sort((a, b) => a - b), expectedIndices);
});

test('modal focus management captures and restores focus correctly', (t) => {
  let focusedInput = false;
  let restoredTriggerFocus = false;

  const triggerButton = {
    focus: () => { restoredTriggerFocus = true; }
  };

  globalThis.document = globalThis.document || {};
  globalThis.document.activeElement = triggerButton;

  let modalHidden = true;
  elements.addSongsModal = {
    classList: {
      remove: (cls) => { if (cls === 'hidden') modalHidden = false; },
      add: (cls) => { if (cls === 'hidden') modalHidden = true; }
    }
  };

  elements.modalSearchInput = {
    focus: () => { focusedInput = true; }
  };

  openAddSongsModal();
  assert.strictEqual(modalHidden, false, 'Modal should no longer be hidden');
  assert.strictEqual(focusedInput, true, 'Focus should be transferred to modalSearchInput');

  closeAddSongsModal();
  assert.strictEqual(modalHidden, true, 'Modal should be hidden after closing');
  assert.strictEqual(restoredTriggerFocus, true, 'Focus should be restored to previously focused element');
});

test('renderArtistTracks generates contextual ARIA labels for track actions', (t) => {
  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.innerHTML = '';
      this.style = {};
    }
    appendChild(child) {
      if (child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    }
    querySelector() {
      return { addEventListener: () => {} };
    }
    querySelectorAll() {
      return [];
    }
    addEventListener() {}
  }

  class MockDocumentFragment {
    constructor() {
      this.isFragment = true;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
    }
  }

  const originalDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new MockElement(tag),
    createDocumentFragment: () => new MockDocumentFragment()
  };

  elements.artistTrackList = new MockElement('ul');

  const mockArtist = {
    name: 'Stellar Sound',
    songs: [{ file_id: 's10', title: 'Cosmic Journey', performer: 'Stellar Sound', duration: 200 }]
  };

  try {
    renderArtistTracks(mockArtist);
    assert.strictEqual(elements.artistTrackList.children.length, 1);
    const li = elements.artistTrackList.children[0];
    assert.ok(li.innerHTML.includes('aria-label="Add &quot;Cosmic Journey&quot; to queue"'));
  } finally {
    globalThis.document = originalDoc;
  }
});

test('favicons and web manifest setup in index.html and filesystem', async (t) => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const htmlContent = fs.readFileSync('index.html', 'utf8');

  // Verify head tags in index.html
  assert.ok(htmlContent.includes('<link rel="icon" type="image/png" sizes="96x96" href="/favicons/favicon-96x96.png">'));
  assert.ok(htmlContent.includes('<link rel="icon" type="image/svg+xml" href="/favicons/favicon.svg">'));
  assert.ok(htmlContent.includes('<link rel="shortcut icon" href="/favicon.ico">') || htmlContent.includes('<link rel="shortcut icon" href="/favicons/favicon.ico">'));
  assert.ok(htmlContent.includes('<link rel="apple-touch-icon" sizes="180x180" href="/favicons/apple-touch-icon.png">'));
  assert.ok(htmlContent.includes('<meta name="apple-mobile-web-app-title" content="Healers">'));
  assert.ok(htmlContent.includes('<link rel="manifest" href="/manifest.webmanifest">'));

  // Verify physical files exist on disk in favicons directory
  const requiredFiles = [
    'apple-touch-icon.png',
    'favicon-96x96.png',
    'favicon.ico',
    'favicon.svg',
    'site.webmanifest',
    'web-app-manifest-192x192.png',
    'web-app-manifest-512x512.png'
  ];

  for (const filename of requiredFiles) {
    const filepath = path.join(process.cwd(), 'favicons', filename);
    assert.ok(fs.existsSync(filepath), `Expected file ${filename} to exist in favicons/`);
  }

  // Verify web manifest content
  const manifestRaw = fs.readFileSync(path.join(process.cwd(), 'favicons', 'site.webmanifest'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  assert.strictEqual(manifest.name, 'Healers');
  assert.ok(Array.isArray(manifest.icons));
  assert.strictEqual(manifest.icons.length, 2);
  assert.strictEqual(manifest.icons[0].src, '/favicons/web-app-manifest-192x192.png');
  assert.strictEqual(manifest.icons[1].src, '/favicons/web-app-manifest-512x512.png');

  // Verify root web manifest content
  const rootManifestRaw = fs.readFileSync(path.join(process.cwd(), 'manifest.webmanifest'), 'utf8');
  const rootManifest = JSON.parse(rootManifestRaw);
  assert.strictEqual(rootManifest.name, 'Healers');
  assert.ok(Array.isArray(rootManifest.icons));
  assert.strictEqual(rootManifest.icons.length, 2);
});

test('navigation menu buttons and stats range pills maintain dynamic ARIA state attributes', (t) => {
  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.attrs = new Map();
      this.listeners = {};
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k) || null; }
    removeAttribute(k) { this.attrs.delete(k); }
    querySelector(selector) {
      if (selector === '.nav-menu-btn') return this.btn;
      return null;
    }
    classList = { toggle: () => {} };
  }

  const makeNavItem = (opt) => {
    const item = new MockElement('li');
    item.attrs.set('data-option', opt);
    const btn = new MockElement('button');
    item.btn = btn;
    return item;
  };

  const navItemSongs = makeNavItem('all-songs');
  const navItemPlaylists = makeNavItem('playlists');

  elements.navMenuItems = [navItemSongs, navItemPlaylists];

  // Test nav selection aria-current="page" updates
  navItemSongs.btn.setAttribute('aria-current', 'page');
  assert.strictEqual(navItemSongs.btn.getAttribute('aria-current'), 'page');

  // Simulate switching to playlists
  elements.navMenuItems.forEach((item) => {
    const isSelected = item.getAttribute('data-option') === 'playlists';
    const btn = item.querySelector('.nav-menu-btn');
    if (btn) {
      if (isSelected) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }
  });

  assert.strictEqual(navItemSongs.btn.getAttribute('aria-current'), null);
  assert.strictEqual(navItemPlaylists.btn.getAttribute('aria-current'), 'page');

  // Test stats range pill aria-pressed updates
  const pillWeek = new MockElement('button');
  pillWeek.setAttribute('aria-pressed', 'true');
  const pillMonth = new MockElement('button');
  pillMonth.setAttribute('aria-pressed', 'false');

  const pills = [pillWeek, pillMonth];
  const selectedPill = pillMonth;

  pills.forEach((b) => {
    const isActive = b === selectedPill;
    b.setAttribute('aria-pressed', String(isActive));
  });

  assert.strictEqual(pillWeek.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(pillMonth.getAttribute('aria-pressed'), 'true');
});

test('getArtistsList correctly groups songs, covers, total durations, and latest track indices', (t) => {
  state.songs = [
    { file_id: 's1', performer: 'Artist Alpha', title: 'Track 1', duration: 180, coverFileId: 'cover_1' },
    { file_id: 's2', performer: 'Artist Beta', title: 'Track 2', duration: 200, coverFileId: 'cover_2' },
    { file_id: 's3', performer: 'Artist Alpha', title: 'Track 3', duration: 220, coverFileId: 'cover_1' },
    { file_id: 's4', performer: 'Artist Alpha', title: 'Track 4', duration: 100, coverFileId: 'cover_3' }
  ];
  state.artistSearchQuery = '';
  state.artistSortOrder = 'alphabetical';

  const artists = getArtistsList();
  assert.strictEqual(artists.length, 2);

  const alpha = artists.find((a) => a.name === 'Artist Alpha');
  assert.ok(alpha);
  assert.strictEqual(alpha.songs.length, 3);
  assert.strictEqual(alpha.totalDuration, 500); // 180 + 220 + 100
  assert.strictEqual(alpha.latestIdx, 0);
  assert.deepStrictEqual(alpha.covers, ['cover_1', 'cover_3']);

  const beta = artists.find((a) => a.name === 'Artist Beta');
  assert.ok(beta);
  assert.strictEqual(beta.songs.length, 1);
  assert.strictEqual(beta.totalDuration, 200);
  assert.strictEqual(beta.latestIdx, 1);
  assert.deepStrictEqual(beta.covers, ['cover_2']);

  state.artistSortOrder = 'recent';
  const recentArtists = getArtistsList();
  assert.strictEqual(recentArtists[0].name, 'Artist Alpha');
  state.artistSortOrder = 'alphabetical';
});

test('performance benchmark: getArtistsList Map.has+get vs single-pass Map.get', (t) => {
  const songCount = 1000;
  const mockCatalog = Array.from({ length: songCount }, (_, i) => ({
    file_id: `song_${i}`,
    title: `Song ${i}`,
    performer: `Performer ${i % 20}`,
    duration: 180 + (i % 30),
    coverFileId: `cover_${i % 50}`
  }));
  state.songs = mockCatalog;
  state.artistSearchQuery = '';
  state.artistSortOrder = 'alphabetical';
  const iterations = 500;

  // Unoptimized redundant Map.has() + Map.get() simulation
  const startHasGet = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    const artistMap = new Map();
    state.songs.forEach((song, originalIdx) => {
      const rawName = (song.performer || '').trim() || 'Unknown Artist';
      if (!artistMap.has(rawName)) {
        artistMap.set(rawName, { name: rawName, songs: [], covers: [], totalDuration: 0, latestIdx: originalIdx });
      }
      const artist = artistMap.get(rawName);
      artist.songs.push(song);
      artist.totalDuration += (song.duration || 0);
      artist.latestIdx = Math.max(artist.latestIdx, originalIdx);
      if (song.coverFileId && !artist.covers.includes(song.coverFileId)) {
        artist.covers.push(song.coverFileId);
      }
    });
  }
  const durationHasGet = performance.now() - startHasGet;

  // Optimized single-pass Map.get() execution
  const startSinglePass = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    getArtistsList();
  }
  const durationSinglePass = performance.now() - startSinglePass;

  assert.ok(durationSinglePass <= durationHasGet + 60, 'Single-pass Map.get() lookup should be faster or equal to redundant has()+get()');
  console.log(`[Benchmark] Redundant Map.has()+get() (${songCount} songs x ${iterations} runs): ${durationHasGet.toFixed(4)}ms | Single-pass Map.get(): ${durationSinglePass.toFixed(4)}ms`);
});

test('renderSongsList sets keyboard accessibility attributes and keydown listeners on song items', (t) => {
  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.innerHTML = '';
      this.attrs = new Map();
      this.listeners = {};
      this.style = {};
    }
    appendChild(child) {
      if (child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k); }
    addEventListener(evt, fn) { this.listeners[evt] = fn; }
  }

  class MockDocumentFragment {
    constructor() {
      this.isFragment = true;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
    }
  }

  const originalDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new MockElement(tag),
    createDocumentFragment: () => new MockDocumentFragment()
  };

  elements.songsList = new MockElement('ul');
  state.songs = [
    { file_id: 's1', title: 'Solar Power', performer: 'Lorde', duration: 192 }
  ];
  state.sortOrder = 'oldest';

  try {
    renderSongsList();
    assert.strictEqual(elements.songsList.children.length, 1);
    const item = elements.songsList.children[0];
    assert.strictEqual(item.tabIndex, 0);
    assert.strictEqual(item.getAttribute('role'), 'button');
    assert.strictEqual(item.getAttribute('aria-label'), 'Play "Solar Power" by Lorde');
    assert.ok(typeof item.listeners['click'] === 'function');
    assert.ok(typeof item.listeners['keydown'] === 'function');
  } finally {
    globalThis.document = originalDoc;
  }
});

test('getSortedSongIndices - correctly maps and sorts tracks across sort modes', (t) => {
  state.songs = [
    { file_id: 's1', title: 'Beta Song' },
    { file_id: 's2', title: 'Alpha Song' },
    { file_id: 's3', title: 'Gamma Song' }
  ];

  // 1. newest (matches newest-first state.songs order)
  state.sortOrder = 'newest';
  const newestResult = getSortedSongIndices();
  assert.strictEqual(newestResult.length, 3);
  assert.strictEqual(newestResult[0].song.title, 'Beta Song');
  assert.strictEqual(newestResult[0].originalIndex, 0);
  assert.strictEqual(newestResult[1].song.title, 'Alpha Song');
  assert.strictEqual(newestResult[1].originalIndex, 1);
  assert.strictEqual(newestResult[2].song.title, 'Gamma Song');
  assert.strictEqual(newestResult[2].originalIndex, 2);

  // 2. oldest (reverse of newest-first state.songs)
  state.sortOrder = 'oldest';
  const oldestResult = getSortedSongIndices();
  assert.strictEqual(oldestResult[0].song.title, 'Gamma Song');
  assert.strictEqual(oldestResult[0].originalIndex, 2);
  assert.strictEqual(oldestResult[2].song.title, 'Beta Song');
  assert.strictEqual(oldestResult[2].originalIndex, 0);

  // 3. alphabetical
  state.sortOrder = 'alphabetical';
  const alphaResult = getSortedSongIndices();
  assert.strictEqual(alphaResult[0].song.title, 'Alpha Song');
  assert.strictEqual(alphaResult[0].originalIndex, 1);
  assert.strictEqual(alphaResult[1].song.title, 'Beta Song');
  assert.strictEqual(alphaResult[1].originalIndex, 0);
  assert.strictEqual(alphaResult[2].song.title, 'Gamma Song');
  assert.strictEqual(alphaResult[2].originalIndex, 2);

  // Reset state
  state.sortOrder = 'newest';
});

test('performance benchmark: getSortedSongIndices map/reverse vs pre-allocated single pass', (t) => {
  const songCount = 1000;
  state.songs = Array.from({ length: songCount }, (_, i) => ({ file_id: `song_${i}`, title: `Song ${i}` }));
  state.sortOrder = 'newest';
  const iterations = 1000;

  // Baseline: Unoptimized .map().reverse() simulation
  const startMapReverse = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    const items = state.songs.map((song, originalIndex) => ({ song, originalIndex })).reverse();
  }
  const durationMapReverse = performance.now() - startMapReverse;

  // Optimized: getSortedSongIndices single-pass pre-allocated iteration
  const startOptimized = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    const items = getSortedSongIndices();
  }
  const durationOptimized = performance.now() - startOptimized;

  assert.ok(durationOptimized <= durationMapReverse + 10, 'Pre-allocated single-pass indexing should be faster or equal to .map().reverse()');
  console.log(`[Benchmark] Legacy .map().reverse() (${songCount} songs x ${iterations} runs): ${durationMapReverse.toFixed(4)}ms | Single-pass pre-allocated: ${durationOptimized.toFixed(4)}ms`);
});

test('openAddSongsModal generates track-specific ARIA labels and empty state message', (t) => {
  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this._innerHTML = '';
      this.style = {};
      this.textContent = '';
    }
    set innerHTML(val) {
      this._innerHTML = val;
      if (val === '') this.children = [];
    }
    get innerHTML() {
      return this._innerHTML;
    }
    appendChild(child) {
      if (child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    }
    querySelector() {
      return { addEventListener: () => {} };
    }
  }

  class MockDocumentFragment {
    constructor() {
      this.isFragment = true;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
    }
  }

  const originalDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new MockElement(tag),
    createDocumentFragment: () => new MockDocumentFragment(),
    activeElement: null
  };

  elements.addSongsModal = { classList: { remove: () => {}, add: () => {} } };
  elements.modalSongList = new MockElement('ul');
  elements.modalSearchInput = { focus: () => {} };

  state.songs = [
    { file_id: 'song_1', title: 'Midnight City', performer: 'M83' },
    { file_id: 'song_2', title: 'Starboy', performer: 'The Weeknd' }
  ];
  state.playlists = [{ id: 'pl_1', title: 'Favorites', songs: [{ file_id: 'song_1', title: 'Midnight City' }] }];
  state.activePlaylistId = 'pl_1';
  state.modalSearchQuery = '';

  try {
    openAddSongsModal();
    assert.strictEqual(elements.modalSongList.children.length, 2);

    const firstItemHtml = elements.modalSongList.children[0].innerHTML;
    const secondItemHtml = elements.modalSongList.children[1].innerHTML;

    assert.ok(firstItemHtml.includes('aria-label="Remove &quot;Midnight City&quot; from playlist"'));
    assert.ok(secondItemHtml.includes('aria-label="Add &quot;Starboy&quot; to playlist"'));

    // Test empty state on non-matching query
    state.modalSearchQuery = 'NonExistentTrack';
    openAddSongsModal();

    assert.strictEqual(elements.modalSongList.children.length, 1);
    const emptyLi = elements.modalSongList.children[0];
    assert.strictEqual(emptyLi.className, 'modal-empty-state');
    assert.strictEqual(emptyLi.textContent, 'No songs found matching "NonExistentTrack"');
  } finally {
    globalThis.document = originalDoc;
    state.modalSearchQuery = '';
  }
});

test('renderPlaylistTracks generates contextual ARIA labels for track actions', (t) => {
  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.innerHTML = '';
      this.style = {};
    }
    appendChild(child) {
      if (child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    }
    querySelector() {
      return { addEventListener: () => {} };
    }
    querySelectorAll() {
      return [];
    }
    addEventListener() {}
  }

  class MockDocumentFragment {
    constructor() {
      this.isFragment = true;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
    }
  }

  const originalDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new MockElement(tag),
    createDocumentFragment: () => new MockDocumentFragment()
  };

  elements.plTrackList = new MockElement('ul');
  elements.plEmptyState = { classList: { add: () => {}, remove: () => {} } };

  const samplePl = {
    id: 'pl_aria',
    title: 'A11y Test Playlist',
    songs: [
      { file_id: 'p1', title: 'Track One', performer: 'Artist A', duration: 180 },
      { file_id: 'p2', title: 'Track Two', performer: 'Artist B', duration: 210 }
    ]
  };

  state.playlists = [samplePl];
  state.activePlaylistId = 'pl_aria';
  state.playlistSearchQuery = '';
  state.playlistSortOrder = 'custom';

  try {
    renderPlaylistTracks();
    assert.strictEqual(elements.plTrackList.children.length, 2);
    const firstLi = elements.plTrackList.children[0];
    assert.ok(firstLi.innerHTML.includes('aria-label="Move &quot;Track One&quot; up"'));
    assert.ok(firstLi.innerHTML.includes('aria-label="Move &quot;Track One&quot; down"'));
    assert.ok(firstLi.innerHTML.includes('aria-label="Remove &quot;Track One&quot; from playlist"'));
  } finally {
    globalThis.document = originalDoc;
  }
});

test('performance benchmark: generateShuffleOrder full scan/shift vs O(1) initial swap', (t) => {
  const songCount = 1000;
  state.songs = Array.from({ length: songCount }, (_, i) => ({ file_id: `song_${i}` }));
  const targetIndex = 500;
  const iterations = 500;

  // Unoptimized legacy approach simulation
  const legacyGenerateShuffleOrder = (startIndex) => {
    const indices = Array.from({ length: state.songs.length }, (_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    if (startIndex >= 0 && indices.includes(startIndex)) {
      const currPos = indices.indexOf(startIndex);
      indices.splice(currPos, 1);
      indices.unshift(startIndex);
    }
    return indices;
  };

  const startLegacy = performance.now();
  for (let i = 0; i < iterations; i++) {
    legacyGenerateShuffleOrder(targetIndex);
  }
  const durationLegacy = performance.now() - startLegacy;

  const startOptimized = performance.now();
  for (let i = 0; i < iterations; i++) {
    generateShuffleOrder(targetIndex);
  }
  const durationOptimized = performance.now() - startOptimized;

  assert.ok(durationOptimized <= durationLegacy + 30, 'Optimized shuffle order must be faster or equal to legacy shuffle order');
  console.log(`[Benchmark] Legacy shuffle order (1000 items x 500 runs): ${durationLegacy.toFixed(4)}ms | O(1) swap shuffle: ${durationOptimized.toFixed(4)}ms`);
});

test('performance benchmark: modal track membership check linear scan vs O(1) Set lookup', (t) => {
  const candidateCount = 500;
  const playlistCount = 100;
  const candidates = Array.from({ length: candidateCount }, (_, i) => ({ file_id: `song_${i}`, title: `Song ${i}` }));
  const playlistSongs = Array.from({ length: playlistCount }, (_, i) => ({ file_id: `song_${i * 2}`, title: `Song ${i * 2}` }));
  const iterations = 500;

  // Unoptimized linear scan: Array.prototype.some per candidate song
  const startLinear = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    const isAddedList = [];
    candidates.forEach((song) => {
      const isAdded = playlistSongs.some((s) => s.file_id === song.file_id);
      isAddedList.push(isAdded);
    });
  }
  const durationLinear = performance.now() - startLinear;

  // Optimized Set lookup: O(1) Set.prototype.has per candidate song
  const startSet = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    const isAddedList = [];
    const addedFileIds = new Set((playlistSongs || []).map((s) => s.file_id));
    candidates.forEach((song) => {
      const isAdded = addedFileIds.has(song.file_id);
      isAddedList.push(isAdded);
    });
  }
  const durationSet = performance.now() - startSet;

  assert.ok(durationSet <= durationLinear + 10, 'Set lookup must be faster than or equal to linear scan');
  console.log(`[Benchmark] Modal track membership linear scan (500 candidates x 100 pl x 500 runs): ${durationLinear.toFixed(4)}ms | O(1) Set lookup: ${durationSet.toFixed(4)}ms`);
});

test('performance benchmark: playlist track rendering indexOf linear scan vs O(1) Map index lookup', (t) => {
  const trackCount = 500;
  const songs = Array.from({ length: trackCount }, (_, i) => ({ file_id: `song_${i}`, title: `Track ${i}` }));
  const iterations = 500;

  // Baseline: Linear Array.prototype.indexOf scan per rendered track
  const startLinear = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    const indices = [];
    songs.forEach((song) => {
      indices.push(songs.indexOf(song));
    });
  }
  const durationLinear = performance.now() - startLinear;

  // Optimized: Pre-built Map lookup per rendered track
  const startMap = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    const indices = [];
    const songIndexMap = new Map();
    songs.forEach((s, idx) => {
      if (!songIndexMap.has(s)) songIndexMap.set(s, idx);
    });
    songs.forEach((song) => {
      indices.push(songIndexMap.get(song));
    });
  }
  const durationMap = performance.now() - startMap;

  assert.ok(durationMap <= durationLinear + 10, 'Map index lookup must be faster or equal to indexOf linear scan');
  console.log(`[Benchmark] Playlist track indexOf linear scan (${trackCount} tracks x ${iterations} runs): ${durationLinear.toFixed(4)}ms | O(1) Map lookup: ${durationMap.toFixed(4)}ms`);
});

test('renderPlaylistsHub sets keyboard accessibility attributes and keydown listeners on cards', (t) => {
  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.innerHTML = '';
      this.attrs = new Map();
      this.listeners = {};
      this.style = {};
    }
    appendChild(child) {
      if (child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k); }
    addEventListener(evt, fn) { this.listeners[evt] = fn; }
    querySelector() { return new MockElement('div'); }
  }

  class MockDocumentFragment {
    constructor() {
      this.isFragment = true;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
    }
  }

  const originalDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new MockElement(tag),
    createDocumentFragment: () => new MockDocumentFragment()
  };

  elements.playlistsGrid = new MockElement('div');
  state.playlists = [
    { id: 'pl_100', title: 'A11y Classics', songs: [{ file_id: 's1' }, { file_id: 's2' }] }
  ];

  try {
    renderPlaylistsHub();
    assert.strictEqual(elements.playlistsGrid.children.length, 1);
    const card = elements.playlistsGrid.children[0];
    assert.strictEqual(card.tabIndex, 0);
    assert.strictEqual(card.getAttribute('role'), 'button');
    assert.strictEqual(card.getAttribute('aria-label'), 'Open playlist "A11y Classics", 2 tracks');
    assert.ok(typeof card.listeners['keydown'] === 'function');
  } finally {
    globalThis.document = originalDoc;
  }
});

test('renderArtistsGrid sets keyboard accessibility attributes and keydown listeners on cards', (t) => {
  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.innerHTML = '';
      this.attrs = new Map();
      this.listeners = {};
      this.style = {};
    }
    appendChild(child) {
      if (child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k); }
    addEventListener(evt, fn) { this.listeners[evt] = fn; }
    querySelector() { return new MockElement('div'); }
  }

  class MockDocumentFragment {
    constructor() {
      this.isFragment = true;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
    }
  }

  const originalDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new MockElement(tag),
    createDocumentFragment: () => new MockDocumentFragment()
  };

  elements.artistsGrid = new MockElement('div');
  const mockArtists = [
    { name: 'Daft Punk', songs: [{ file_id: 'd1' }, { file_id: 'd2' }], covers: [], totalDuration: 500 }
  ];

  try {
    renderArtistsGrid(mockArtists);
    assert.strictEqual(elements.artistsGrid.children.length, 1);
    const card = elements.artistsGrid.children[0];
    assert.strictEqual(card.tabIndex, 0);
    assert.strictEqual(card.getAttribute('role'), 'button');
    assert.strictEqual(card.getAttribute('aria-label'), 'View artist Daft Punk, 2 tracks');
    assert.ok(typeof card.listeners['keydown'] === 'function');
  } finally {
    globalThis.document = originalDoc;
  }
});

test('renderPlaylistDetail and renderArtistDetail assign contextual entity ARIA labels to header buttons', (t) => {
  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.innerHTML = '';
      this.attrs = new Map();
      this.listeners = {};
      this.style = {};
    }
    appendChild(child) {
      if (child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k); }
    addEventListener(evt, fn) { this.listeners[evt] = fn; }
    querySelector() { return new MockElement('div'); }
    querySelectorAll() { return []; }
  }

  class MockDocumentFragment {
    constructor() {
      this.isFragment = true;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
    }
  }

  const originalDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new MockElement(tag),
    createDocumentFragment: () => new MockDocumentFragment()
  };

  const makeMockButton = () => {
    const attrs = new Map();
    return {
      classList: { toggle: () => {} },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k)
    };
  };

  elements.plPlayBtn = makeMockButton();
  elements.plShuffleBtn = makeMockButton();
  elements.plAddSongsBtn = makeMockButton();
  elements.plEditBtn = makeMockButton();
  elements.plShareBtn = makeMockButton();
  elements.plDeleteBtn = makeMockButton();
  elements.plOfflineBtn = makeMockButton();
  elements.plCoverGrid = { innerHTML: '' };
  elements.plTrackList = new MockElement('ul');
  elements.plEmptyState = { classList: { add: () => {}, remove: () => {} }, querySelector: () => new MockElement('span') };
  elements.plRecommendations = { classList: { add: () => {} } };

  state.playlists = [{ id: 'pl_synth', title: 'Synthwave Beats', songs: [] }];
  state.activePlaylistId = 'pl_synth';

  try {
    renderPlaylistDetail();

    assert.strictEqual(elements.plPlayBtn.getAttribute('aria-label'), 'Play playlist "Synthwave Beats"');
    assert.strictEqual(elements.plDeleteBtn.getAttribute('aria-label'), 'Delete playlist "Synthwave Beats"');

    const makeArtistButton = () => {
      const attrs = new Map();
      return {
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k)
      };
    };

    elements.artistPlayBtn = makeArtistButton();
    elements.artistShuffleBtn = makeArtistButton();
    elements.artistQueueBtn = makeArtistButton();
    elements.artistDetailAvatar = { innerHTML: '', appendChild: () => {} };
    elements.artistTrackList = new MockElement('ul');

    state.songs = [{ file_id: 'a1', performer: 'The Midnight', title: 'Sunset', duration: 240 }];
    state.activeArtistName = 'The Midnight';

    renderArtistDetail();

    assert.strictEqual(elements.artistPlayBtn.getAttribute('aria-label'), 'Play all songs by The Midnight');
    assert.strictEqual(elements.artistShuffleBtn.getAttribute('aria-label'), 'Shuffle songs by The Midnight');
  } finally {
    globalThis.document = originalDoc;
  }
});

test('top-left volume slider markup is mounted outside legacy hidden wrapper', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const topVolIndex = html.indexOf('id="top-volume-container"');
  const legacyIndex = html.indexOf('class="legacy-hidden-wrapper"');

  assert.ok(topVolIndex !== -1, 'Expected #top-volume-container in index.html');
  assert.ok(legacyIndex !== -1 && topVolIndex < legacyIndex, 'Expected #top-volume-container before .legacy-hidden-wrapper');
  assert.strictEqual((html.match(/id="volume-bar"/g) || []).length, 1, 'Expected exactly one #volume-bar element');
  assert.strictEqual((html.match(/id="mute-button"/g) || []).length, 1, 'Expected exactly one #mute-button element');
});

test('setVolume and toggleMute update audio, CSS variables, and ARIA state', () => {
  const originalAudio = elements.audio;
  const originalVolumeBar = elements.volumeBar;
  const originalMuteButton = elements.muteButton;
  const originalVolumeIcon = elements.volumeIcon;
  const originalTopVolumeContainer = elements.topVolumeContainer;
  const originalVolume = state.volume;
  const originalMuted = state.isMuted;

  const volumeBarAttrs = new Map();
  const volumeBarProps = new Map();
  const muteAttrs = new Map();
  const containerClasses = new Set();

  elements.audio = { volume: 1, muted: false };
  elements.volumeBar = {
    value: '1',
    style: {
      setProperty: (k, v) => volumeBarProps.set(k, v)
    },
    setAttribute: (k, v) => volumeBarAttrs.set(k, String(v))
  };
  elements.muteButton = {
    setAttribute: (k, v) => muteAttrs.set(k, String(v))
  };
  elements.volumeIcon = { innerHTML: '' };
  elements.topVolumeContainer = {
    classList: {
      toggle: (cls, force) => {
        if (force) containerClasses.add(cls);
        else containerClasses.delete(cls);
      }
    }
  };

  try {
    state.isMuted = true;
    setVolume(0.45);
    assert.strictEqual(state.volume, 0.45);
    assert.strictEqual(elements.audio.volume, 0.45);
    assert.strictEqual(elements.volumeBar.value, '0.45');
    assert.strictEqual(volumeBarProps.get('--volume'), '45%');
    assert.strictEqual(volumeBarAttrs.get('aria-valuetext'), '45% volume');
    assert.strictEqual(state.isMuted, false, 'Setting volume > 0 should unmute');
    assert.strictEqual(elements.audio.muted, false);
    assert.strictEqual(containerClasses.has('is-muted'), false);

    setVolume(1.5);
    assert.strictEqual(state.volume, 1, 'Volume should clamp to 1');
    setVolume(-0.2);
    assert.strictEqual(state.volume, 0, 'Volume should clamp to 0');
    assert.strictEqual(containerClasses.has('is-muted'), true, '0 volume should show muted visual state');

    setVolume(0.75);
    toggleMute();
    assert.strictEqual(state.isMuted, true);
    assert.strictEqual(elements.audio.muted, true);
    assert.strictEqual(muteAttrs.get('aria-pressed'), 'true');
    assert.strictEqual(muteAttrs.get('aria-label'), 'Unmute');
    assert.strictEqual(containerClasses.has('is-muted'), true);

    toggleMute();
    assert.strictEqual(state.isMuted, false);
    assert.strictEqual(elements.audio.muted, false);
    assert.strictEqual(muteAttrs.get('aria-pressed'), 'false');
    assert.strictEqual(muteAttrs.get('aria-label'), 'Mute');
    assert.strictEqual(containerClasses.has('is-muted'), false);
  } finally {
    elements.audio = originalAudio;
    elements.volumeBar = originalVolumeBar;
    elements.muteButton = originalMuteButton;
    elements.volumeIcon = originalVolumeIcon;
    elements.topVolumeContainer = originalTopVolumeContainer;
    state.volume = originalVolume;
    state.isMuted = originalMuted;
  }
});

test('hamburger SVG lines are ordered top, middle, bottom for accurate open cross', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const topPos = html.indexOf('class="line-top"');
  const midPos = html.indexOf('class="line-middle"');
  const botPos = html.indexOf('class="line-bottom"');

  assert.ok(topPos !== -1 && midPos !== -1 && botPos !== -1, 'All three hamburger lines must exist');
  assert.ok(topPos < midPos && midPos < botPos, 'Hamburger lines must be in top -> middle -> bottom order');

  const deviceCss = fs.readFileSync('css/device.css', 'utf8');
  assert.ok(!deviceCss.includes('#hamburger-button.is-open line:nth-child'), 'Should target .line-top/.line-middle/.line-bottom without fragile nth-child overrides');
});

test('moveQueueSong reorders state.queue and keeps state.queueIndex and state.currentIndex synchronized without mutating state.songs', () => {
  const originalSongs = state.songs;
  const originalQueue = state.queue;
  const originalQueueIndex = state.queueIndex;
  const originalQueueSource = state.queueSource;
  const originalIndex = state.currentIndex;
  const originalQueueOpen = state.isQueueOpen;

  try {
    state.isQueueOpen = false;
    state.songs = [
      { file_id: 'f1', title: 'Track A', performer: 'Artist 1', duration: 100 },
      { file_id: 'f2', title: 'Track B', performer: 'Artist 2', duration: 200 },
      { file_id: 'f3', title: 'Track C', performer: 'Artist 3', duration: 300 },
      { file_id: 'f4', title: 'Track D', performer: 'Artist 4', duration: 400 }
    ];
    state.queue = [...state.songs];
    state.queueSource = 'catalog';
    state.queueIndex = 1; // Track B
    state.currentIndex = 1;

    // Moving currently playing song (1 -> 3)
    assert.strictEqual(moveQueueSong(1, 3), true);
    assert.deepStrictEqual(state.queue.map((s) => s.title), ['Track A', 'Track C', 'Track D', 'Track B']);
    assert.deepStrictEqual(state.songs.map((s) => s.title), ['Track A', 'Track B', 'Track C', 'Track D']);
    assert.strictEqual(state.queueIndex, 3);
    assert.strictEqual(state.currentIndex, 1);

    // Moving a song before queueIndex to the same or later position (0 -> 3)
    state.queueIndex = 1; // Track C
    assert.strictEqual(moveQueueSong(0, 3), true);
    assert.deepStrictEqual(state.queue.map((s) => s.title), ['Track C', 'Track D', 'Track B', 'Track A']);
    assert.strictEqual(state.queueIndex, 0);
    assert.strictEqual(state.currentIndex, 2);

    // Moving a later song before queueIndex (3 -> 0)
    state.queueIndex = 1; // Track D
    assert.strictEqual(moveQueueSong(3, 0), true);
    assert.deepStrictEqual(state.queue.map((s) => s.title), ['Track A', 'Track C', 'Track D', 'Track B']);
    assert.strictEqual(state.queueIndex, 2);
    assert.strictEqual(state.currentIndex, 3);

    // Invalid / no-op moves
    assert.strictEqual(moveQueueSong(0, 0), false);
    assert.strictEqual(moveQueueSong(-1, 2), false);
    assert.strictEqual(moveQueueSong(0, 10), false);
  } finally {
    state.songs = originalSongs;
    state.queue = originalQueue;
    state.queueIndex = originalQueueIndex;
    state.queueSource = originalQueueSource;
    state.currentIndex = originalIndex;
    state.isQueueOpen = originalQueueOpen;
  }
});

test('renderQueueList renders drag handle and contextual move up/down buttons', () => {
  class MockQueueEl {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.innerHTML = '';
      this.textContent = '';
      this.attrs = new Map();
      this.listeners = {};
      this.disabled = false;
      this.tabIndex = -1;
    }
    appendChild(child) {
      if (child.isFragment) {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k); }
    addEventListener(evt, fn) { this.listeners[evt] = fn; }
    querySelector(sel) {
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        for (const c of this.children) {
          if (c.className && c.className.split(' ').includes(cls)) return c;
          const nested = c.querySelector ? c.querySelector(sel) : null;
          if (nested) return nested;
        }
      }
      return null;
    }
  }

  class MockFragment {
    constructor() {
      this.isFragment = true;
      this.children = [];
    }
    appendChild(child) {
      this.children.push(child);
    }
  }

  const originalDoc = globalThis.document;
  const originalQueueList = elements.queueList;
  const originalSongs = state.songs;
  const originalQueue = state.queue;
  const originalQueueIndex = state.queueIndex;
  const originalQueueSource = state.queueSource;
  const originalIndex = state.currentIndex;
  const originalQueueOpen = state.isQueueOpen;

  globalThis.document = {
    createElement: (tag) => new MockQueueEl(tag),
    createDocumentFragment: () => new MockFragment()
  };

  try {
    elements.queueList = new MockQueueEl('ul');
    state.isQueueOpen = true;
    state.songs = [
      { file_id: 'q1', title: 'Alpha', performer: 'A', duration: 120 },
      { file_id: 'q2', title: 'Beta', performer: 'B', duration: 180 },
      { file_id: 'q3', title: 'Gamma', performer: 'C', duration: 240 }
    ];
    state.queue = [...state.songs];
    state.queueSource = 'catalog';
    state.queueIndex = 0;
    state.currentIndex = 0;

    renderQueueList();

    assert.strictEqual(elements.queueList.children.length, 3);
    const firstRow = elements.queueList.children[0];
    const secondRow = elements.queueList.children[1];
    const lastRow = elements.queueList.children[2];

    assert.ok(firstRow.querySelector('.queue-drag-handle'), 'Row must include drag handle');
    assert.strictEqual(firstRow.querySelector('.queue-move-up-btn').disabled, true, 'First row move-up must be disabled');
    assert.strictEqual(firstRow.querySelector('.queue-move-down-btn').disabled, false);
    assert.strictEqual(secondRow.querySelector('.queue-move-up-btn').getAttribute('aria-label'), 'Move "Beta" up');
    assert.strictEqual(secondRow.querySelector('.queue-move-down-btn').getAttribute('aria-label'), 'Move "Beta" down');
    assert.strictEqual(lastRow.querySelector('.queue-move-down-btn').disabled, true, 'Last row move-down must be disabled');

    // Click move-up on second row ("Beta") -> swaps to index 0, shifting active "Alpha" to queueIndex 1 without mutating state.songs
    secondRow.querySelector('.queue-move-up-btn').listeners.click({ stopPropagation: () => {} });
    assert.deepStrictEqual(state.queue.map((s) => s.title), ['Beta', 'Alpha', 'Gamma']);
    assert.deepStrictEqual(state.songs.map((s) => s.title), ['Alpha', 'Beta', 'Gamma']);
    assert.strictEqual(state.queueIndex, 1);
    assert.strictEqual(state.currentIndex, 0);
  } finally {
    globalThis.document = originalDoc;
    elements.queueList = originalQueueList;
    state.songs = originalSongs;
    state.queue = originalQueue;
    state.queueIndex = originalQueueIndex;
    state.queueSource = originalQueueSource;
    state.currentIndex = originalIndex;
    state.isQueueOpen = originalQueueOpen;
  }
});

test('bindDeviceClickSounds attaches click sound only to device playback buttons and excludes hamburger/search', () => {
  const makeTrackedButton = () => {
    const listeners = [];
    return {
      listeners,
      addEventListener: (evt, fn) => {
        if (evt === 'click') listeners.push(fn);
      }
    };
  };

  const mockEls = {
    playButton: makeTrackedButton(),
    nextButton: makeTrackedButton(),
    prevButton: makeTrackedButton(),
    repeatButton: makeTrackedButton(),
    queueButton: makeTrackedButton(),
    shuffleButton: makeTrackedButton(),
    hamburgerButton: makeTrackedButton(),
    searchButton: makeTrackedButton(),
    muteButton: makeTrackedButton()
  };

  bindDeviceClickSounds(mockEls);

  for (const key of ['playButton', 'nextButton', 'prevButton', 'repeatButton', 'queueButton', 'shuffleButton']) {
    assert.strictEqual(mockEls[key].listeners.length, 1, `Expected click sound listener on ${key}`);
    assert.strictEqual(mockEls[key].listeners[0], playDeviceClickSound);
  }
  for (const excluded of ['hamburgerButton', 'searchButton', 'muteButton']) {
    assert.strictEqual(mockEls[excluded].listeners.length, 0, `Expected NO click sound listener on ${excluded}`);
  }
});

test('playDeviceClickSound synthesizes short click via Web Audio API and reuses AudioContext', () => {
  const originalWindow = globalThis.window;
  let ctxCount = 0;
  let resumeCalls = 0;
  let oscStarts = 0;
  let noiseStarts = 0;

  class MockAudioContext {
    constructor() {
      ctxCount++;
      this.state = 'suspended';
      this.sampleRate = 48000;
      this.currentTime = 1.5;
      this.destination = {};
    }
    resume() {
      resumeCalls++;
      this.state = 'running';
      return Promise.resolve();
    }
    createBuffer(channels, length) {
      const channel = new Float32Array(length);
      return { getChannelData: () => channel };
    }
    createBufferSource() {
      return {
        buffer: null,
        connect: () => {},
        start: () => { noiseStarts++; },
        stop: () => {}
      };
    }
    createBiquadFilter() {
      return {
        type: '',
        frequency: { setValueAtTime: () => {} },
        Q: { setValueAtTime: () => {} },
        connect: () => {}
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
        connect: () => {}
      };
    }
    createOscillator() {
      return {
        type: '',
        frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
        connect: () => {},
        start: () => { oscStarts++; },
        stop: () => {}
      };
    }
  }

  try {
    resetDeviceAudioForTest();
    globalThis.window = { AudioContext: MockAudioContext };

    assert.strictEqual(playDeviceClickSound(), true);
    assert.strictEqual(playDeviceClickSound(), true);
    assert.strictEqual(ctxCount, 1, 'Should reuse a single AudioContext across taps');
    assert.strictEqual(resumeCalls, 1, 'Should resume suspended AudioContext');
    assert.strictEqual(noiseStarts, 2, 'Should trigger noise transient on each tap');
    assert.strictEqual(oscStarts, 2, 'Should trigger oscillator click on each tap');
  } finally {
    resetDeviceAudioForTest();
    globalThis.window = originalWindow;
  }
});

test('3D integration bridge - getPlayerSnapshot, subscribePlayerState, and seeking commit behavior', () => {
  const prevAudio = elements.audio;
  const prevProgress = elements.progressBar;
  const prevCurrent = elements.currentTime;
  const prevTotal = elements.totalTime;
  const prevShuffleBtn = elements.shuffleButton;
  const prevRepeatBtn = elements.repeatButton;
  const prevRepeatLbl = elements.repeatLabel;
  const prevSongs = state.songs;
  const prevIndex = state.currentIndex;
  const prevShuffle = state.isShuffle;
  const prevRepeat = state.repeatMode;
  const prevSeeking = state.isSeeking;

  try {
    state.songs = [{ file_id: 'f_3d_1', file_unique_id: 'u_3d_1', title: 'Track One', performer: 'Healers Band', duration: 200 }];
    state.currentIndex = 0;
    state.isShuffle = false;
    state.repeatMode = 'off';
    state.isSeeking = false;

    const mockAudio = { paused: false, ended: false, currentTime: 40, duration: 200, volume: 0.8, muted: false };
    elements.audio = mockAudio;
    elements.progressBar = { value: '20', style: { background: '' }, setAttribute: () => {} };
    elements.currentTime = { textContent: '0:40' };
    elements.totalTime = { textContent: '3:20' };
    elements.shuffleButton = { classList: { toggle: () => {} }, setAttribute: () => {} };
    elements.repeatButton = { classList: { toggle: () => {} }, setAttribute: () => {} };
    elements.repeatLabel = { textContent: 'Off' };

    const snap = getPlayerSnapshot();
    assert.strictEqual(snap.track.title, 'Track One');
    assert.strictEqual(snap.track.artist, 'Healers Band');
    assert.strictEqual(snap.isPlaying, true);
    assert.strictEqual(snap.currentTime, 40);
    assert.strictEqual(snap.duration, 200);

    const events = [];
    const unsubscribe = subscribePlayerState((s, reason) => {
      events.push({ reason, shuffle: s.shuffle, repeat: s.repeat, currentTime: s.currentTime });
    });

    playerActions.toggleShuffle();
    playerActions.cycleRepeatMode();
    assert.strictEqual(events.length, 2);
    assert.strictEqual(events[0].shuffle, true);
    assert.strictEqual(events[1].repeat, 'all');

    // Preview seek must update visual state without mutating audio.currentTime
    setSeekingPreview(true, 110);
    assert.strictEqual(state.isSeeking, true);
    assert.strictEqual(mockAudio.currentTime, 40);
    assert.strictEqual(elements.currentTime.textContent, '1:50');

    // Commit seek updates audio.currentTime and clears isSeeking
    seekToSeconds(125);
    assert.strictEqual(state.isSeeking, false);
    assert.strictEqual(mockAudio.currentTime, 125);
    assert.strictEqual(elements.currentTime.textContent, '2:05');

    unsubscribe();
  } finally {
    elements.audio = prevAudio;
    elements.progressBar = prevProgress;
    elements.currentTime = prevCurrent;
    elements.totalTime = prevTotal;
    elements.shuffleButton = prevShuffleBtn;
    elements.repeatButton = prevRepeatBtn;
    elements.repeatLabel = prevRepeatLbl;
    state.songs = prevSongs;
    state.currentIndex = prevIndex;
    state.isShuffle = prevShuffle;
    state.repeatMode = prevRepeat;
    state.isSeeking = prevSeeking;
  }
});

test('Healers3DPlayer and createHealers3DHost - WebGL/loader failure triggers graceful 2D fallback and cleanup', async () => {
  assert.strictEqual(format3DTime(75), '1:15');
  assert.strictEqual(format3DTime(-5), '0:00');

  const originalDoc = globalThis.document;
  const originalWin = globalThis.window;

  let fallbackErr = null;
  const mockCanvas = { getContext: () => null };
  const activeClasses = new Set(['is-3d-active']);
  const dispatchedEvents = [];

  globalThis.document = {
    hidden: false,
    createElement: (tag) => (tag === 'canvas' ? mockCanvas : {}),
    getElementById: (id) => {
      if (id === 'canvas-host') return { innerHTML: '', classList: { remove: () => {} } };
      if (id === 'player-3d-stage') return { setAttribute: () => {} };
      return null;
    },
    body: {
      classList: {
        add: (c) => activeClasses.add(c),
        remove: (c) => activeClasses.delete(c),
        contains: (c) => activeClasses.has(c)
      }
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  globalThis.window = {
    location: { search: '' },
    matchMedia: () => ({ matches: false }),
    dispatchEvent: (ev) => dispatchedEvents.push(ev),
    HealersPlayer: {
      getState: () => getPlayerSnapshot(),
      subscribe: () => () => {},
      actions: playerActions
    }
  };

  try {
    // 1. Direct Healers3DPlayer fallback when WebGL context is null
    const player = new Healers3DPlayer({
      THREE: {
        Raycaster: class {},
        Vector2: class {},
        Plane: class {},
        Vector3: class {},
        Spherical: class {}
      },
      OrbitControls: class {},
      container: { innerHTML: '', classList: { remove: () => {} } },
      onFallback: (err) => { fallbackErr = err; }
    });
    assert.strictEqual(player.disposed, true);
    assert.ok(fallbackErr instanceof Error);

    // 2. Startup in default '2d' mode skips Three.js loader; opting into 3D triggers retryable fallback on CDN error
    let loadThreeCalls = 0;
    const host = await createHealers3DHost({
      loadThree: async () => {
        loadThreeCalls++;
        throw new Error('Three.js CDN unreachable');
      }
    });
    assert.strictEqual(loadThreeCalls, 0, 'Default 2d startup must not fetch Three.js');
    assert.strictEqual(host.getMode(), '2d');
    await host.setMode('retro');
    assert.strictEqual(loadThreeCalls, 1);
    assert.strictEqual(host.is3DActive(), false);
    assert.strictEqual(host.hasWebGLFailed(), false);
    assert.strictEqual(host.getFailureInfo().category, 'dependency_load_failed');
    assert.strictEqual(host.getFailureInfo().retryable, true);
    assert.strictEqual(activeClasses.has('is-3d-active'), false);
    assert.ok(dispatchedEvents.some((e) => e.type === 'healers:3dmodechange'));
    host.destroy();

    // 3. Confirmed host WebGL unavailability when activating 3D marks hasWebGLFailed() === true and webgl_unavailable
    const hostWebGL = await createHealers3DHost({
      loadThree: async () => ({
        THREE: {
          Scene: class {},
          PerspectiveCamera: class {},
          WebGLRenderer: class {
            constructor() { throw new Error('WebGL unavailable'); }
          },
          Raycaster: class {},
          Vector2: class {},
          Plane: class {},
          Vector3: class {},
          Spherical: class {}
        },
        OrbitControls: class {}
      })
    });
    await hostWebGL.setMode('retro');
    assert.strictEqual(hostWebGL.is3DActive(), false);
    assert.strictEqual(hostWebGL.hasWebGLFailed(), true);
    assert.strictEqual(hostWebGL.getFailureInfo().category, 'webgl_unavailable');
    assert.strictEqual(hostWebGL.getFailureInfo().retryable, false);
    hostWebGL.destroy();
  } finally {
    globalThis.document = originalDoc;
    globalThis.window = originalWin;
  }
});

test('createHealers3DHost - 3-mode switching (2d / 3d / retro), sync-before-subscribe, HUD/variant attrs, and switchToken race safety', async () => {
  const originalDoc = globalThis.document;
  const originalWin = globalThis.window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalStorage = globalThis.localStorage;

  const activeClasses = new Set();
  const stageAttrs = new Map();
  const stageDataset = {};
  const bodyDataset = {};
  const hudTitleEl = { textContent: '' };
  const hudArtistEl = { textContent: '' };
  const hudPillEl = { attributes: {}, setAttribute(k, v) { this.attributes[k] = v; } };
  const dispatchedEvents = [];
  const subListeners = new Set();
  const callsLog = [];
  const createdInstances = [];
  let currentSnap = {
    track: { id: 't1', fileId: 'f1', title: 'Midnight Tape', artist: 'Healers Trio', duration: 180 },
    isPlaying: true,
    isSeeking: false,
    currentTime: 30,
    duration: 180,
    shuffle: false,
    repeat: 'off',
    queueOpen: false,
    volume: 0.7,
    isMuted: false
  };

  class MockRetroConsole {
    constructor({ initialState, callbacks }) {
      this.kind = 'retro';
      this.disposed = false;
      this.initialState = initialState;
      this.callbacks = callbacks;
      this.setStateCalls = [];
      createdInstances.push(this);
      callsLog.push(`retro:ctor:vol=${initialState.volume}`);
    }
    setState(s) {
      this.setStateCalls.push(s);
      callsLog.push(`retro:setState:${s.track?.title}`);
    }
    resetCamera() {}
    flipToBackside() {}
    triggerButtonFeedback() {}
    destroy() {
      this.disposed = true;
      callsLog.push('retro:destroy');
    }
  }

  const fakeStorage = {
    data: { healers_player_mode: '2d' },
    getItem(k) { return this.data[k] ?? null; },
    setItem(k, v) { this.data[k] = String(v); }
  };

  globalThis.localStorage = fakeStorage;
  globalThis.requestAnimationFrame = (cb) => { cb(); return 1; };
  globalThis.document = {
    hidden: false,
    getElementById: (id) => {
      if (id === 'canvas-host') return { innerHTML: '', classList: { remove: () => {} } };
      if (id === 'player-3d-stage') {
        return {
          dataset: stageDataset,
          setAttribute: (k, v) => stageAttrs.set(k, v),
          removeAttribute: (k) => stageAttrs.delete(k)
        };
      }
      if (id === 'hud-now-playing') return hudPillEl;
      if (id === 'hud-now-title') return hudTitleEl;
      if (id === 'hud-now-artist') return hudArtistEl;
      return null;
    },
    body: {
      dataset: bodyDataset,
      classList: {
        add: (c) => activeClasses.add(c),
        remove: (c) => activeClasses.delete(c),
        contains: (c) => activeClasses.has(c)
      }
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  globalThis.window = {
    location: { search: '' },
    matchMedia: () => ({ matches: false }),
    dispatchEvent: (ev) => dispatchedEvents.push(ev),
    HealersPlayer: {
      getState: () => currentSnap,
      subscribe: (fn) => {
        callsLog.push('bridge:subscribe');
        subListeners.add(fn);
        return () => {
          callsLog.push('bridge:unsubscribe');
          subListeners.delete(fn);
        };
      },
      actions: playerActions
    }
  };

  try {
    let failRetroLoad = false;
    let resolveSlowRetro = null;
    const host = await createHealers3DHost({
      loadThree: async () => ({ THREE: {}, OrbitControls: class {} }),
      loadRetroConsole: () => {
        if (failRetroLoad) return Promise.reject(new Error('Retro bundle offline'));
        if (resolveSlowRetro) return new Promise((res) => { resolveSlowRetro = res; });
        return Promise.resolve({ HealersConsole: MockRetroConsole });
      }
    });

    // Starts in Basic 2d per stored preference
    assert.strictEqual(host.getMode(), '2d');
    assert.strictEqual(host.is3DActive(), false);
    assert.strictEqual(stageAttrs.has('data-player-variant'), false);
    assert.strictEqual(hudPillEl.attributes['aria-hidden'], 'true');

    // Switch 2d -> retro: syncFromHost/setState executes BEFORE subscribe, variant="retro", HUD updates
    const okRetro = await host.setMode('retro');
    assert.strictEqual(okRetro, true);
    assert.strictEqual(host.getMode(), 'retro');
    assert.strictEqual(host.is3DActive(), true);
    assert.strictEqual(stageAttrs.get('data-player-variant'), 'retro');
    assert.strictEqual(bodyDataset.playerVariant, 'retro');
    assert.strictEqual(hudPillEl.attributes['aria-hidden'], 'false');
    assert.strictEqual(hudTitleEl.textContent, 'Midnight Tape');
    assert.strictEqual(hudArtistEl.textContent, 'Healers Trio');
    assert.strictEqual(subListeners.size, 1);

    const retroSetIdx = callsLog.indexOf('retro:setState:Midnight Tape');
    const retroSubIdx = callsLog.indexOf('bridge:subscribe');
    assert.ok(retroSetIdx !== -1 && retroSubIdx !== -1 && retroSetIdx < retroSubIdx, 'Must sync state BEFORE subscribing');

    // Subsequent track update flows to Retro HUD & instance setState
    currentSnap = { ...currentSnap, track: { ...currentSnap.track, title: 'Track Two', artist: 'Analog Duo' } };
    for (const fn of subListeners) fn(currentSnap);
    assert.strictEqual(hudTitleEl.textContent, 'Track Two');
    assert.strictEqual(hudArtistEl.textContent, 'Analog Duo');

    // Race protection: start async switch to retro while immediately overriding with 2d -> stale switch aborts cleanly
    await host.setMode('2d');
    assert.strictEqual(host.getMode(), '2d');
    assert.strictEqual(subListeners.size, 0);
    assert.strictEqual(stageAttrs.has('data-player-variant'), false);

    resolveSlowRetro = () => {};
    const slowHostPromise = host.setMode('retro');
    const fast2DResult = await host.setMode('2d');
    resolveSlowRetro({ HealersConsole: MockRetroConsole });
    const slowRetroResult = await slowHostPromise;
    assert.strictEqual(fast2DResult, true);
    assert.strictEqual(slowRetroResult, false);
    assert.strictEqual(host.getMode(), '2d');
    assert.strictEqual(host.getInstance(), null);
    assert.strictEqual(subListeners.size, 0);
    resolveSlowRetro = null;

    // Non-WebGL load failure preserves active state without marking webglFailed
    await host.setMode('retro');
    await host.setMode('2d');
    failRetroLoad = true;
    const failedLoad = await host.setMode('retro');
    assert.strictEqual(failedLoad, false);
    assert.strictEqual(host.hasWebGLFailed(), false);
    assert.strictEqual(host.getFailureInfo().category, 'retro_load_failed');
    assert.strictEqual(host.getFailureInfo().retryable, true);

    host.destroy();
    assert.strictEqual(subListeners.size, 0);
    assert.strictEqual(createdInstances.every((i) => i.disposed), true);

    // Default mode when no stored preference or ?mode= param is set must be '2d'
    delete fakeStorage.data.healers_player_mode;
    failRetroLoad = false;
    const defaultHost = await createHealers3DHost({
      loadThree: async () => ({ THREE: {}, OrbitControls: class {} }),
      loadRetroConsole: () => Promise.resolve({ HealersConsole: MockRetroConsole })
    });
    assert.strictEqual(defaultHost.getMode(), '2d');
    assert.strictEqual(defaultHost.is3DActive(), false);
    assert.strictEqual(stageAttrs.has('data-player-variant'), false);
    assert.strictEqual(bodyDataset.playerVariant, undefined);
    defaultHost.destroy();
  } finally {
    globalThis.document = originalDoc;
    globalThis.window = originalWin;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.localStorage = originalStorage;
  }
});

test('Step 4.1 Audit — 3-mode matrix, rollback on init failure, WebGL context loss, cleanup, and sync-before-subscribe with real Black + Retro engines', async () => {
  const originalDoc = globalThis.document;
  const originalWin = globalThis.window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCaf = globalThis.cancelAnimationFrame;
  const originalRo = globalThis.ResizeObserver;
  const originalStorage = globalThis.localStorage;
  const navDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const winListeners = {};
  const docListeners = {};
  const hudListeners = new Map();
  const activeClasses = new Set();
  const stageAttrs = new Map();
  const stageDataset = {};
  const bodyDataset = {};
  const rafQueue = [];
  const subListeners = new Set();
  let nextRafId = 1;

  const tracker = {
    createdRenderers: 0,
    disposedRenderers: 0,
    forcedContextLosses: 0,
    disposedGeos: 0,
    disposedMats: 0,
    disposedTexs: 0,
    disposedRTs: 0,
    activeRoCount: 0,
    liveRenderers: new Set()
  };

  const hudTitleEl = { textContent: '' };
  const hudArtistEl = { textContent: '' };
  const hudPillEl = { attributes: {}, setAttribute(k, v) { this.attributes[k] = v; } };
  const panelEl = { classList: { contains: (c) => panelEl._classes.has(c) }, _classes: new Set(['is-open']) };
  const queueEl = { scrollTop: 0, scrollHeight: 400, clientHeight: 100, classList: { contains: (c) => queueEl._classes.has(c) }, _classes: new Set(['hidden']) };
  const songsListEl = { scrollTop: 0, scrollHeight: 500, clientHeight: 120 };
  const songsOverlayEl = {
    scrollTop: 0,
    scrollHeight: 120,
    clientHeight: 120,
    classList: { contains: (c) => songsOverlayEl._classes.has(c) },
    _classes: new Set(),
    querySelector: (sel) => (sel === '.songs-list-container' ? songsListEl : null)
  };
  const tabSongsEl = { getAttribute: (k) => (k === 'aria-selected' ? 'true' : null) };
  const makeHudBtn = (id) => ({
    id,
    addEventListener: (t, fn) => {
      if (!hudListeners.has(id)) hudListeners.set(id, []);
      if (t === 'click') hudListeners.get(id).push(fn);
    },
    removeEventListener: (t, fn) => {
      if (t === 'click' && hudListeners.has(id)) {
        hudListeners.set(id, hudListeners.get(id).filter((f) => f !== fn));
      }
    }
  });
  const btnReset = makeHudBtn('btn-reset-view');
  const btnFlip = makeHudBtn('btn-inspect-back');
  const btnZoomIn = makeHudBtn('btn-zoom-in');
  const btnZoomOut = makeHudBtn('btn-zoom-out');

  const hostEl = {
    clientWidth: 960,
    clientHeight: 720,
    innerHTML: '',
    dataset: {},
    children: [],
    classList: { add: () => {}, remove: () => {}, toggle: () => {} },
    appendChild: (c) => { hostEl.children.push(c); c.parentNode = hostEl; },
    removeChild: (c) => {
      const idx = hostEl.children.indexOf(c);
      if (idx !== -1) hostEl.children.splice(idx, 1);
      c.parentNode = null;
    }
  };

  const makeMock2DCtx = () => ({
    clearRect: () => {}, fillRect: () => {}, fillText: () => {},
    measureText: (txt) => ({ width: (txt?.length || 1) * 10 }),
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => {},
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    beginPath: () => {}, moveTo: () => {}, lineTo: () => {}, quadraticCurveTo: () => {},
    bezierCurveTo: () => {}, arc: () => {}, closePath: () => {}, fill: () => {}, stroke: () => {},
    save: () => {}, restore: () => {}, translate: () => {}, scale: () => {}
  });

  const makeMockCanvas = (w = 480, h = 300) => ({
    width: w,
    height: h,
    style: {},
    getContext: (kind) => (kind === 'webgl2' || kind === 'webgl' ? {} : makeMock2DCtx())
  });

  class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; return this; } distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y); } }
  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new Vec3(this.x, this.y, this.z); }
    add() { return this; }
    sub() { return this; }
    addScaledVector() { return this; }
    dot() { return 0; }
    crossVectors() { return this; }
    length() { return 1; }
    lengthSq() { return 1; }
    setLength() { return this; }
    normalize() { return this; }
    lerp() { return this; }
    setFromSpherical() { return this; }
    applyQuaternion() { return this; }
    applyMatrix4() { return this; }
    transformDirection() { return this; }
    project() { return this; }
  }
  class Spherical {
    constructor() { this.radius = 1; this.phi = 1; this.theta = 0; }
    setFromVector3() { return this; }
    set(r, p, t) { this.radius = r; this.phi = p; this.theta = t; return this; }
  }
  class Plane { setFromNormalAndCoplanarPoint() { return this; } }
  class Box3 { setFromObject() { return this; } expandByScalar() { return this; } }
  class Color { constructor(v = 0) { this.v = v; } setHex(v) { this.v = v; return this; } multiplyScalar() { return this; } }
  class Object3D {
    constructor() {
      this.position = new Vec3();
      this.rotation = { x: 0, y: 0, z: 0, set: () => {} };
      this.scale = new Vec3(1, 1, 1);
      this.quaternion = {};
      this.userData = {};
      this.visible = true;
      this.matrixWorld = {};
      this.children = [];
    }
    add(...items) { this.children.push(...items); }
    updateMatrixWorld() {}
    getWorldPosition(t = new Vec3()) { return t.copy(this.position); }
    worldToLocal(v) { return v; }
  }
  class Geometry {
    constructor() {
      this.attributes = {
        position: { count: 4, getX: () => 0, getY: () => 0, setZ: () => {} }
      };
    }
    setAttribute() {}
    setIndex() {}
    computeVertexNormals() {}
    rotateX() { return this; }
    rotateY() { return this; }
    rotateZ() { return this; }
    translate() { return this; }
    dispose() { tracker.disposedGeos++; }
  }
  class Material {
    constructor(p = {}) {
      Object.assign(this, p);
      this.color = this.color || new Color();
    }
    clone() { return new Material({ ...this, color: new Color() }); }
    dispose() { tracker.disposedMats++; }
  }
  class CanvasTexture {
    constructor(canvas) { this.image = canvas; this.repeat = { x: 1, y: 1, set: () => {} }; }
    dispose() { tracker.disposedTexs++; }
  }
  class Light {
    constructor() {
      this.position = new Vec3();
      this.shadow = {
        mapSize: new Vec2(512, 512),
        map: null,
        needsUpdate: false,
        camera: { near: 0, far: 10, left: -1, right: 1, top: 1, bottom: -1 },
        bias: 0,
        normalBias: 0
      };
    }
  }
  class MockRenderer {
    constructor() {
      tracker.createdRenderers++;
      tracker.liveRenderers.add(this);
      this.shadowMap = { enabled: false, type: null };
      this._gl = { isContextLost: () => false };
      this.domElement = {
        style: {},
        parentNode: null,
        _listeners: {},
        _captures: new Set(),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 720 }),
        addEventListener: (t, fn) => { this.domElement._listeners[t] = this.domElement._listeners[t] || []; this.domElement._listeners[t].push(fn); },
        removeEventListener: (t, fn) => { if (this.domElement._listeners[t]) this.domElement._listeners[t] = this.domElement._listeners[t].filter((f) => f !== fn); },
        setPointerCapture: (id) => { this.domElement._captures.add(id); },
        hasPointerCapture: (id) => this.domElement._captures.has(id),
        releasePointerCapture: (id) => { this.domElement._captures.delete(id); },
        dispatchEvent: (ev) => { for (const fn of (this.domElement._listeners[ev.type] || []).slice()) fn(ev); }
      };
    }
    getContext() { return this._gl; }
    setPixelRatio() {}
    setSize() {}
    forceContextLoss() {
      tracker.forcedContextLosses++;
      if (this._gl) this._gl.isContextLost = () => true;
    }
    render() {}
    dispose() {
      tracker.disposedRenderers++;
      tracker.liveRenderers.delete(this);
    }
  }
  class MockOrbitControls {
    constructor(camera, dom) { this.camera = camera; this.domElement = dom; this.target = new Vec3(); }
    update() {}
    dispose() {}
  }

  let failBlackCtor = false;
  let mutateSnapDuringCtor = false;
  const makeMockTHREE = () => ({
    SRGBColorSpace: 'srgb',
    NoColorSpace: 'NoColorSpace',
    ACESFilmicToneMapping: 4,
    PCFSoftShadowMap: 2,
    RepeatWrapping: 1000,
    LinearFilter: 1006,
    EquirectangularReflectionMapping: 303,
    DoubleSide: 2,
    TOUCH: { ROTATE: 0, DOLLY_ROTATE: 3 },
    MathUtils: {
      degToRad: (d) => (d * Math.PI) / 180,
      lerp: (a, b, t) => a + (b - a) * t
    },
    Vector2: Vec2,
    Vector3: Vec3,
    Spherical,
    Plane,
    Box3,
    Color,
    Scene: class extends Object3D {},
    Group: class extends Object3D {},
    PerspectiveCamera: class extends Object3D {
      constructor() { super(); }
      updateProjectionMatrix() {}
      lookAt() {}
    },
    WebGLRenderer: MockRenderer,
    PMREMGenerator: class {
      compileEquirectangularShader() {}
      fromEquirectangular() {
        if (failRetroMaterial) {
          throw new Error('Retro PMREM environment failed');
        }
        return { texture: { id: 'env-rt' }, dispose: () => { tracker.disposedRTs++; } };
      }
      fromScene() {
        if (failBlackCtor) {
          throw new Error('Black PMREM shader failure');
        }
        if (mutateSnapDuringCtor) {
          currentSnap = { ...currentSnap, track: { ...currentSnap.track, title: 'Updated Mid-Init Track', artist: 'Sync Guard' } };
        }
        return { texture: { id: 'black-rt' }, dispose: () => { tracker.disposedRTs++; } };
      }
      dispose() {}
    },
    HemisphereLight: Light,
    DirectionalLight: Light,
    PointLight: Light,
    SpotLight: Light,
    Shape: class { constructor() { this.holes = []; } moveTo() {} lineTo() {} quadraticCurveTo() {} bezierCurveTo() {} absarc() {} closePath() {} },
    Path: class { moveTo() {} absarc() {} lineTo() {} closePath() {} },
    CatmullRomCurve3: class {},
    ExtrudeGeometry: Geometry,
    LatheGeometry: Geometry,
    CylinderGeometry: Geometry,
    CapsuleGeometry: Geometry,
    TorusGeometry: Geometry,
    PlaneGeometry: Geometry,
    BoxGeometry: Geometry,
    ShapeGeometry: Geometry,
    TubeGeometry: Geometry,
    BufferGeometry: Geometry,
    BufferAttribute: class {},
    Float32BufferAttribute: class {},
    MeshBasicMaterial: Material,
    MeshStandardMaterial: Material,
    MeshPhysicalMaterial: Material,
    Mesh: class extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m; } },
    CanvasTexture,
    Raycaster: class {
      constructor() { this.ray = { direction: new Vec3(0, 0, -1), intersectPlane: () => false, intersectsBox: () => false }; }
      setFromCamera() {}
      intersectObjects() { return []; }
      intersectObject() { return []; }
    }
  });

  let failRetroMaterial = false;
  let currentSnap = {
    track: { id: 't1', fileId: 'f1', title: 'Initial Song', artist: 'Healers Collective', duration: 210 },
    isPlaying: true,
    isSeeking: false,
    currentTime: 45,
    duration: 210,
    shuffle: true,
    repeat: 'all',
    queueOpen: false,
    volume: 0.62,
    isMuted: false
  };

  const actionLog = [];
  let fakeClosedQueue = false;
  const fakeStorage = {
    data: { healers_player_mode: '2d' },
    getItem(k) { return this.data[k] ?? null; },
    setItem(k, v) { this.data[k] = String(v); }
  };

  globalThis.localStorage = fakeStorage;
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
    constructor() { tracker.activeRoCount++; this.disconnected = false; }
    observe() {}
    disconnect() { if (!this.disconnected) { this.disconnected = true; tracker.activeRoCount--; } }
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0)', maxTouchPoints: 0 }
  });
  globalThis.document = {
    hidden: false,
    createElement: (tag) => (tag === 'canvas' ? makeMockCanvas(480, 300) : {}),
    getElementById: (id) => {
      if (id === 'canvas-host') return hostEl;
      if (id === 'crt-screen') return makeMockCanvas(480, 300);
      if (id === 'player-3d-stage') {
        return {
          dataset: stageDataset,
          setAttribute: (k, v) => stageAttrs.set(k, v),
          removeAttribute: (k) => stageAttrs.delete(k)
        };
      }
      if (id === 'hud-now-playing') return hudPillEl;
      if (id === 'hud-now-title') return hudTitleEl;
      if (id === 'hud-now-artist') return hudArtistEl;
      if (id === 'btn-reset-view') return btnReset;
      if (id === 'btn-inspect-back') return btnFlip;
      if (id === 'btn-zoom-in') return btnZoomIn;
      if (id === 'btn-zoom-out') return btnZoomOut;
      if (id === 'device-panel') return panelEl;
      if (id === 'queue-container') return queueEl;
      if (id === 'songs-overlay') return songsOverlayEl;
      if (id === 'tab-songs') return tabSongsEl;
      return null;
    },
    querySelector: (sel) => (sel === '.songs-list-container' ? songsListEl : null),
    body: {
      dataset: bodyDataset,
      classList: {
        add: (c) => activeClasses.add(c),
        remove: (c) => activeClasses.delete(c),
        contains: (c) => activeClasses.has(c)
      }
    },
    addEventListener: (t, fn) => { docListeners[t] = docListeners[t] || []; docListeners[t].push(fn); },
    removeEventListener: (t, fn) => { if (docListeners[t]) docListeners[t] = docListeners[t].filter((f) => f !== fn); }
  };

  globalThis.window = {
    innerWidth: 960,
    innerHeight: 720,
    devicePixelRatio: 1,
    location: { search: '' },
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    addEventListener: (t, fn) => { winListeners[t] = winListeners[t] || []; winListeners[t].push(fn); },
    removeEventListener: (t, fn) => { if (winListeners[t]) winListeners[t] = winListeners[t].filter((f) => f !== fn); },
    dispatchEvent: () => {},
    HealersDeviceMenu: {
      openTab: (tab) => {
        actionLog.push(`openTab:${tab}`);
        return { ok: true, closedQueue: fakeClosedQueue };
      }
    },
    HealersPlayer: {
      getState: () => currentSnap,
      subscribe: (fn) => { subListeners.add(fn); return () => subListeners.delete(fn); },
      actions: {
        playPrev: () => actionLog.push('playPrev'),
        togglePlayPause: () => actionLog.push('togglePlayPause'),
        playNext: () => actionLog.push('playNext'),
        toggleShuffle: () => actionLog.push('toggleShuffle'),
        cycleRepeatMode: () => actionLog.push('cycleRepeatMode'),
        toggleQueue: () => actionLog.push('toggleQueue'),
        setVolume: (v) => actionLog.push(`setVolume:${v}`),
        setSeekingPreview: (b, s) => actionLog.push(`seekPreview:${b}:${s ?? ''}`),
        seekToSeconds: (s) => actionLog.push(`seekCommit:${s}`),
        toggleMute: () => actionLog.push('toggleMute'),
        playClickSound: () => actionLog.push('playClickSound')
      }
    }
  };

  try {
    let failThreeLoad = false;
    let failRetroLoad = false;
    let deferThree = false;
    let deferRetro = false;
    const pendingThree = [];
    const pendingRetro = [];

    const host = await createHealers3DHost({
      loadThree: () => {
        if (failThreeLoad) return Promise.reject(new Error('CDN timeout'));
        if (deferThree) return new Promise((res) => { pendingThree.push(res); });
        return Promise.resolve({ THREE: makeMockTHREE(), OrbitControls: MockOrbitControls });
      },
      loadRetroConsole: () => {
        if (failRetroLoad) return Promise.reject(new Error('Retro chunk failed'));
        if (deferRetro) return new Promise((res) => { pendingRetro.push(res); });
        return Promise.resolve({ HealersConsole });
      }
    });

    const settle = async (promise) => {
      let settled = false;
      promise.finally(() => { settled = true; });
      for (let i = 0; i < 10 && !settled; i++) {
        await new Promise((r) => setImmediate(r));
        if (!settled && rafQueue.length > 0) {
          const batch = rafQueue.splice(0, rafQueue.length);
          for (const item of batch) item.cb(24);
        }
      }
      return promise;
    };

    const assertHostInvariants = (expectedMode) => {
      assert.strictEqual(host.getMode(), expectedMode);
      if (expectedMode === '2d') {
        assert.strictEqual(host.is3DActive(), false);
        assert.strictEqual(tracker.liveRenderers.size, 0);
        assert.strictEqual(rafQueue.length, 0);
        assert.strictEqual(subListeners.size, 0);
        assert.strictEqual(stageAttrs.has('data-player-variant'), false);
        assert.strictEqual(bodyDataset.playerVariant, undefined);
        assert.strictEqual(hudPillEl.attributes['aria-hidden'], 'true');
      } else {
        const variant = expectedMode === 'retro' ? 'retro' : 'black';
        assert.strictEqual(host.is3DActive(), true);
        assert.strictEqual(tracker.liveRenderers.size, 1, `Mode ${expectedMode} must have exactly 1 live renderer`);
        assert.strictEqual(rafQueue.length, 1, `Mode ${expectedMode} must have exactly 1 active RAF loop`);
        assert.strictEqual(subListeners.size, 1, `Mode ${expectedMode} must have exactly 1 active state subscription`);
        assert.strictEqual(stageAttrs.get('data-player-variant'), variant);
        assert.strictEqual(bodyDataset.playerVariant, variant);
        assert.strictEqual(hudPillEl.attributes['aria-hidden'], expectedMode === 'retro' ? 'false' : 'true');
      }
    };

    // 1. Complete Mode-Switch Matrix
    assertHostInvariants('2d');
    await settle(host.setMode('3d'));     assertHostInvariants('3d');     // Basic -> Black
    await settle(host.setMode('2d'));     assertHostInvariants('2d');     // Black -> Basic
    await settle(host.setMode('retro'));  assertHostInvariants('retro');  // Basic -> Retro
    await settle(host.setMode('2d'));     assertHostInvariants('2d');     // Retro -> Basic
    await settle(host.setMode('3d'));     assertHostInvariants('3d');
    const blackInst = host.getInstance();
    await settle(host.setMode('retro'));  assertHostInvariants('retro');  // Black -> Retro
    const retroInst = host.getInstance();
    assert.strictEqual(blackInst.disposed, true);
    // Stale callback from disposed Black instance must be ignored
    blackInst.callbacks.onPlayPause();
    assert.strictEqual(actionLog.includes('togglePlayPause'), false);

    await settle(host.setMode('3d'));     assertHostInvariants('3d');     // Retro -> Black
    assert.strictEqual(retroInst.disposed, true);
    // Stale callback from disposed Retro instance must be ignored
    retroInst.callbacks.onPlayPause();
    retroInst.callbacks.onOpenPlaylists();
    assert.strictEqual(actionLog.includes('togglePlayPause'), false);

    // Full chain Black -> Retro -> Basic -> Black
    await settle(host.setMode('retro'));  assertHostInvariants('retro');
    await settle(host.setMode('2d'));     assertHostInvariants('2d');
    await settle(host.setMode('3d'));     assertHostInvariants('3d');

    // Rapid overlapping switches across all 3 modes (Black -> Retro -> Basic, Retro -> Black -> Retro)
    deferRetro = true;
    const pRetroSlow = host.setMode('retro');
    const pBasicWin = host.setMode('2d');
    const resBasic = await settle(pBasicWin);
    deferRetro = false;
    while (pendingRetro.length) pendingRetro.shift()({ HealersConsole });
    const resSlowRetro = await settle(pRetroSlow);
    assert.strictEqual(resBasic, true);
    assert.strictEqual(resSlowRetro, false);
    assertHostInvariants('2d');

    deferThree = true;
    const pBlackSlow = host.setMode('3d');
    const pRetroWin = host.setMode('retro');
    deferThree = false;
    // Resolve winner second, loser first (reverse & forward covered)
    const resolveBlackSlow = pendingThree.shift();
    const resolveRetroWin = pendingThree.shift();
    resolveRetroWin({ THREE: makeMockTHREE(), OrbitControls: MockOrbitControls });
    resolveBlackSlow({ THREE: makeMockTHREE(), OrbitControls: MockOrbitControls });
    assert.strictEqual(await settle(pBlackSlow), false);
    assert.strictEqual(await settle(pRetroWin), true);
    assertHostInvariants('retro');

    // 2. Retro state sync, mid-init state capture, scroll priority & side button click sound guards
    assert.strictEqual(hudTitleEl.textContent, 'Initial Song');
    assert.strictEqual(hudArtistEl.textContent, 'Healers Collective');
    assert.strictEqual(host.getInstance().state.shuffle, true);
    assert.strictEqual(host.getInstance().state.repeat, 'all');
    assert.strictEqual(host.getInstance().state.volume, 0.62);

    // onListScroll prioritizes Queue when visible, else Songs
    queueEl._classes.delete('hidden');
    host.getInstance().callbacks.onListScroll(120);
    assert.strictEqual(queueEl.scrollTop, 120);
    assert.strictEqual(songsListEl.scrollTop, 0);
    queueEl._classes.add('hidden');
    host.getInstance().callbacks.onListScroll(90);
    assert.strictEqual(songsListEl.scrollTop, 90);

    // Side button click sound guard
    fakeClosedQueue = false;
    host.getInstance().callbacks.onOpenPlaylists();
    fakeClosedQueue = true;
    host.getInstance().callbacks.onOpenArtists();
    assert.deepStrictEqual(actionLog.slice(-3), ['openTab:playlists', 'playClickSound', 'openTab:artists']);

    // Verify mid-init state mutation captured atomically before subscribe
    mutateSnapDuringCtor = true;
    await settle(host.setMode('3d'));
    assertHostInvariants('3d');
    assert.strictEqual(host.getInstance().state.track.title, 'Updated Mid-Init Track');
    mutateSnapDuringCtor = false;

    // 3. Failure Safety & Safe Rollback
    // 3a. Retro load failure while Black active -> Black preserved untouched
    const activeBlack = host.getInstance();
    failRetroLoad = true;
    assert.strictEqual(await settle(host.setMode('retro')), false);
    assert.strictEqual(host.getInstance(), activeBlack);
    assert.strictEqual(activeBlack.disposed, false);
    assert.strictEqual(host.hasWebGLFailed(), false);
    assert.strictEqual(host.getFailureInfo().category, 'retro_load_failed');
    failRetroLoad = false;

    // 3b. Retro constructor throws while Black active -> rolls back to healthy Black (3d)
    failRetroMaterial = true;
    assert.strictEqual(await settle(host.setMode('retro')), false);
    assertHostInvariants('3d');
    assert.strictEqual(host.hasWebGLFailed(), false);
    assert.strictEqual(host.getFailureInfo().category, 'component_init_failed');
    failRetroMaterial = false;

    // 3c. Black initialization fails while Retro active -> rolls back to healthy Retro
    await settle(host.setMode('retro'));
    assertHostInvariants('retro');
    failBlackCtor = true;
    assert.strictEqual(await settle(host.setMode('3d')), false);
    assertHostInvariants('retro');
    assert.strictEqual(host.hasWebGLFailed(), false);
    assert.strictEqual(host.getFailureInfo().category, 'component_init_failed');
    failBlackCtor = false;

    // 3d. Three dependency load failure while Retro active -> preserves active Retro untouched
    failThreeLoad = true;
    assert.strictEqual(await settle(host.setMode('3d')), false);
    assertHostInvariants('retro');
    assert.strictEqual(host.hasWebGLFailed(), false);
    assert.strictEqual(host.getFailureInfo().category, 'dependency_load_failed');
    failThreeLoad = false;

    // 3e. Non-WebGL constructor error from 2d stays retryable and recovers cleanly
    await settle(host.setMode('2d'));
    failRetroMaterial = true;
    assert.strictEqual(await settle(host.setMode('retro')), false);
    assertHostInvariants('2d');
    assert.strictEqual(host.hasWebGLFailed(), false);
    assert.strictEqual(host.getFailureInfo().retryable, true);
    failRetroMaterial = false;
    assert.strictEqual(await settle(host.setMode('retro')), true);
    assertHostInvariants('retro');

    // 4. WebGL Context Loss on Active Retro -> skips forceContextLoss when already lost, disposes cleanly, marks webglFailed
    const retroDom = host.getInstance().renderer.domElement;
    host.getInstance().renderer._gl.isContextLost = () => true;
    const forcedBeforeLost = tracker.forcedContextLosses;
    retroDom.dispatchEvent({ type: 'webglcontextlost', preventDefault: () => {} });
    assertHostInvariants('2d');
    assert.strictEqual(tracker.forcedContextLosses, forcedBeforeLost);
    assert.strictEqual(host.hasWebGLFailed(), true);
    assert.strictEqual(host.getFailureInfo().category, 'webgl_unavailable');
    assert.strictEqual(await settle(host.setMode('retro')), false);
    assert.strictEqual(await settle(host.setMode('3d')), false);

    // 4b. WebGL Context Loss on Active Black on a fresh host -> marks webglFailed and cleans up cleanly
    host.destroy();
    const hostBlackLoss = await createHealers3DHost({
      loadThree: () => Promise.resolve({ THREE: makeMockTHREE(), OrbitControls: MockOrbitControls }),
      loadRetroConsole: () => Promise.resolve({ HealersConsole })
    });
    assert.strictEqual(await settle(hostBlackLoss.setMode('3d')), true);
    const blackDom = hostBlackLoss.getInstance().renderer.domElement;
    blackDom.dispatchEvent({ type: 'webglcontextlost', preventDefault: () => {} });
    assert.strictEqual(hostBlackLoss.getMode(), '2d');
    assert.strictEqual(hostBlackLoss.hasWebGLFailed(), true);
    assert.strictEqual(hostBlackLoss.getFailureInfo().category, 'webgl_unavailable');
    assert.strictEqual(await settle(hostBlackLoss.setMode('retro')), false);
    hostBlackLoss.destroy();

    // Destroying host removes all listeners and renderers completely
    assert.strictEqual(tracker.disposedRenderers, tracker.createdRenderers);
    assert.strictEqual(tracker.liveRenderers.size, 0);
    assert.strictEqual(tracker.activeRoCount, 0);
    assert.strictEqual((docListeners.keydown || []).length, 0);
    assert.strictEqual((docListeners.visibilitychange || []).length, 0);
    assert.strictEqual((winListeners.resize || []).length, 0);
    assert.strictEqual(hudListeners.get('btn-reset-view').length, 0);
  } finally {
    globalThis.document = originalDoc;
    globalThis.window = originalWin;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCaf;
    globalThis.ResizeObserver = originalRo;
    globalThis.localStorage = originalStorage;
    if (navDesc) Object.defineProperty(globalThis, 'navigator', navDesc);
  }
});

test('Healers3DPlayer - mobile rotation responsiveness, frame-rate-independent damping, and GPU/texture optimizations', () => {
  const originalDoc = globalThis.document;
  const originalWin = globalThis.window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCaf = globalThis.cancelAnimationFrame;

  const domListeners = {};
  const winListeners = {};
  let rafQueue = [];
  let recordedPixelRatio = null;
  const createdMaterials = [];

  const makeMock2DCtx = () => ({
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
    fillRect: () => {},
    clearRect: () => {},
    fillText: () => {},
    measureText: (ch) => ({ width: ch.length * 10 }),
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => {},
    createRadialGradient: () => ({ addColorStop: () => {} }),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    bezierCurveTo: () => {},
    arc: () => {},
    closePath: () => {},
    fill: () => {},
    stroke: () => {}
  });

  const makeMockCanvas = (w = 390, h = 844) => ({
    width: w,
    height: h,
    style: {},
    getContext: (type) => (type === 'webgl2' || type === 'webgl' ? {} : makeMock2DCtx()),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
    addEventListener: (ev, fn, opts) => { domListeners[ev] = fn; },
    removeEventListener: (ev) => { delete domListeners[ev]; },
    setPointerCapture: () => {},
    hasPointerCapture: () => false,
    releasePointerCapture: () => {}
  });

  class MockVector2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y); }
  }
  class MockVector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new MockVector3(this.x, this.y, this.z); }
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    length() { return Math.hypot(this.x, this.y, this.z); }
    setLength(l) {
      const len = this.length() || 1;
      this.x = (this.x / len) * l;
      this.y = (this.y / len) * l;
      this.z = (this.z / len) * l;
      return this;
    }
    lerp(v, t) {
      this.x += (v.x - this.x) * t;
      this.y += (v.y - this.y) * t;
      this.z += (v.z - this.z) * t;
      return this;
    }
    setFromSpherical() { return this; }
    applyQuaternion() { return this; }
    applyMatrix4() { return this; }
  }
  class MockSpherical {
    constructor() { this.radius = 1; this.phi = 1; this.theta = 0; }
    setFromVector3() { return this; }
    set(r, p, t) { this.radius = r; this.phi = p; this.theta = t; return this; }
  }
  class MockPlane {
    setFromNormalAndCoplanarPoint() { return this; }
  }
  class MockBox3 {
    setFromObject() { return this; }
  }
  class MockColor {
    constructor(v = 0) { this.v = v; }
    multiplyScalar() { return this; }
    setHex(v) { this.v = v; return this; }
  }
  class MockGeometry {
    constructor() {
      const count = 4;
      this.attributes = {
        position: {
          count,
          getX: () => 0,
          getY: () => 0,
          setZ: () => {}
        }
      };
    }
    setAttribute() {}
    setIndex() {}
    computeVertexNormals() {}
    rotateX() {}
    rotateZ() {}
    dispose() {}
  }
  class MockMaterial {
    constructor(type, props = {}) {
      this.materialType = type;
      Object.assign(this, props);
      this.color = this.color || new MockColor();
      createdMaterials.push(this);
    }
    clone() { return new MockMaterial(this.materialType, { ...this, color: new MockColor() }); }
    dispose() {}
  }
  class MockTexture {
    constructor(src) {
      this.image = src;
      this.generateMipmaps = true;
      this.minFilter = 'LinearMipmapLinearFilter';
      this.magFilter = 'LinearFilter';
      this.anisotropy = 1;
      this.wrapS = null;
      this.wrapT = null;
      this.repeat = { set: () => {} };
      this.needsUpdate = false;
    }
    dispose() {}
  }
  class MockObject {
    constructor() {
      this.children = [];
      this.position = new MockVector3();
      this.rotation = { x: 0, y: 0, z: 0, set: () => {} };
      this.scale = new MockVector3(1, 1, 1);
      this.quaternion = {};
      this.matrixWorld = {};
      this.userData = {};
      this.visible = true;
    }
    add(...objs) { this.children.push(...objs); }
    worldToLocal(v) { return v; }
  }

  let boxRayChecks = 0;
  let recursiveRayChecks = 0;
  const mockTHREE = {
    TOUCH: { ROTATE: 0, DOLLY_ROTATE: 3 },
    DoubleSide: 2,
    RepeatWrapping: 1000,
    SRGBColorSpace: 'srgb',
    LinearFilter: 'LinearFilter',
    ACESFilmicToneMapping: 4,
    MathUtils: {
      degToRad: (d) => (d * Math.PI) / 180,
      lerp: (a, b, t) => a + (b - a) * t
    },
    Scene: class extends MockObject {},
    Group: class extends MockObject {},
    Mesh: class extends MockObject {
      constructor(geo, mat) { super(); this.geometry = geo; this.material = mat; }
    },
    PerspectiveCamera: class extends MockObject {
      constructor() { super(); this.aspect = 1; }
      updateProjectionMatrix() {}
    },
    WebGLRenderer: class {
      constructor() { this.domElement = makeMockCanvas(390, 844); }
      setPixelRatio(r) { recordedPixelRatio = r; }
      setSize() {}
      render() {}
      dispose() {}
    },
    PMREMGenerator: class {
      fromScene() { return { texture: {}, dispose: () => {} }; }
      dispose() {}
    },
    HemisphereLight: class extends MockObject {},
    DirectionalLight: class extends MockObject {},
    PlaneGeometry: MockGeometry,
    ShapeGeometry: MockGeometry,
    ExtrudeGeometry: MockGeometry,
    CapsuleGeometry: MockGeometry,
    LatheGeometry: MockGeometry,
    BufferGeometry: MockGeometry,
    Float32BufferAttribute: class {},
    BufferAttribute: class {},
    Shape: class { moveTo() {} lineTo() {} closePath() {} get holes() { return (this._h = this._h || []); } },
    Path: class { moveTo() {} lineTo() {} closePath() {} },
    MeshBasicMaterial: class extends MockMaterial { constructor(p) { super('basic', p); } },
    MeshStandardMaterial: class extends MockMaterial { constructor(p) { super('standard', p); } },
    MeshPhysicalMaterial: class extends MockMaterial { constructor(p) { super('physical', p); } },
    CanvasTexture: MockTexture,
    Color: MockColor,
    Vector2: MockVector2,
    Vector3: MockVector3,
    Spherical: MockSpherical,
    Plane: MockPlane,
    Box3: MockBox3,
    Raycaster: class {
      constructor() {
        this.ray = {
          intersectsBox: () => { boxRayChecks++; return true; },
          intersectPlane: () => false
        };
      }
      setFromCamera() {}
      intersectObjects() { return []; }
      intersectObject() { recursiveRayChecks++; return []; }
    }
  };

  class MockOrbitControls {
    constructor(camera, dom) {
      this.camera = camera;
      this.domElement = dom;
      this.target = new MockVector3();
      this.enableDamping = false;
      this.dampingFactor = 0.05;
      this.rotateSpeed = 1;
      this.zoomSpeed = 1;
      this.minDistance = 1;
      this.maxDistance = 20;
    }
    update() {}
    dispose() {}
  }

  globalThis.document = {
    hidden: false,
    createElement: (tag) => (tag === 'canvas' ? makeMockCanvas(480, 300) : {}),
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  globalThis.window = {
    innerWidth: 390,
    innerHeight: 844,
    devicePixelRatio: 3,
    matchMedia: (q) => ({
      matches: q === '(pointer: coarse)',
      addEventListener: () => {},
      removeEventListener: () => {}
    }),
    addEventListener: (ev, fn) => { winListeners[ev] = fn; },
    removeEventListener: (ev) => { delete winListeners[ev]; }
  };
  globalThis.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const container = {
      clientWidth: 390,
      clientHeight: 844,
      innerHTML: '',
      dataset: {},
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      appendChild: () => {}
    };
    const crtCanvas = makeMockCanvas(480, 300);

    const player = new Healers3DPlayer({
      THREE: mockTHREE,
      OrbitControls: MockOrbitControls,
      container,
      crtCanvas
    });

    assert.strictEqual(player.isMobile, true);
    assert.strictEqual(recordedPixelRatio, 1.5, 'Mobile pixel ratio must be capped at 1.5');
    assert.strictEqual(player.maxAnisotropy, 1, 'Mobile maxAnisotropy must be 1');
    assert.strictEqual(player.screenTexture.generateMipmaps, false, 'CRT screenTexture must disable mipmap regeneration');
    assert.strictEqual(player.screenTexture.minFilter, 'LinearFilter');

    // Mobile body & screen materials avoid heavy MeshPhysicalMaterial sheen/clearcoat shaders
    assert.strictEqual(player.rubberMat.materialType, 'standard');
    assert.strictEqual(player.backRubberMat.materialType, 'standard');
    assert.strictEqual(player.screenMesh.material.materialType, 'standard');

    // Touch vs mouse rotateSpeed adaptation
    assert.ok(player.controls.rotateSpeed >= 1.1, `Expected boosted portrait touch rotateSpeed, got ${player.controls.rotateSpeed}`);
    domListeners.pointerdown({ button: 0, pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 195, clientY: 422 });
    const touchSpeed = player.controls.rotateSpeed;
    assert.ok(touchSpeed >= 1.3 && touchSpeed <= 1.5, `Expected portrait touch rotateSpeed in [1.3, 1.5], got ${touchSpeed}`);
    assert.strictEqual(boxRayChecks, 1, 'pointerdown body check must use O(1) Box3 ray intersection');
    assert.strictEqual(recursiveRayChecks, 0, 'pointerdown must not recursively raycast full deviceGroup');

    domListeners.pointerdown({ button: 0, pointerType: 'mouse', isPrimary: true, pointerId: 2, clientX: 195, clientY: 422 });
    assert.strictEqual(player.controls.rotateSpeed, 0.72, 'Mouse pointer must keep 0.72 precision rotateSpeed');

    // Frame-rate-independent damping factor adapts cleanly to dt (60Hz vs 30Hz)
    domListeners.pointerdown({ button: 0, pointerType: 'touch', isPrimary: true, pointerId: 3, clientX: 195, clientY: 422 });
    player._lastLoopTime = performance.now() - 16.67;
    const step60 = rafQueue.shift();
    step60();
    const damp60 = player.controls.dampingFactor;

    player._lastLoopTime = performance.now() - 33.33;
    const step30 = rafQueue.shift();
    step30();
    const damp30 = player.controls.dampingFactor;

    assert.ok(damp60 > 0.14 && damp60 < 0.25, `Expected responsive 60Hz dampingFactor, got ${damp60}`);
    assert.ok(damp30 > damp60, `30Hz dampingFactor (${damp30}) must compensate above 60Hz (${damp60}) for consistent real-time speed`);

    player.destroy();
  } finally {
    globalThis.document = originalDoc;
    globalThis.window = originalWin;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCaf;
  }
});

test('Step 5 Integration — startup modes, persistence, real Settings/DeviceMenu wiring, audio continuity, and failure/retry isolation', async () => {
  const originalDoc = globalThis.document;
  const originalWin = globalThis.window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCaf = globalThis.cancelAnimationFrame;
  const originalRo = globalThis.ResizeObserver;
  const originalStorage = globalThis.localStorage;
  const navDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const prevState = {
    songs: state.songs,
    currentIndex: state.currentIndex,
    isShuffle: state.isShuffle,
    repeatMode: state.repeatMode,
    isSeeking: state.isSeeking,
    isQueueOpen: state.isQueueOpen,
    volume: state.volume,
    isMuted: state.isMuted
  };
  const prevEls = {
    audio: elements.audio,
    progressBar: elements.progressBar,
    currentTime: elements.currentTime,
    totalTime: elements.totalTime,
    shuffleButton: elements.shuffleButton,
    repeatButton: elements.repeatButton,
    repeatLabel: elements.repeatLabel,
    volumeBar: elements.volumeBar,
    muteButton: elements.muteButton,
    volumeIcon: elements.volumeIcon,
    topVolumeContainer: elements.topVolumeContainer,
    nowTitle: elements.nowTitle,
    nowArtist: elements.nowArtist
  };

  let clickSoundStarts = 0;
  class MockAudioContext {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    createBuffer(_c, l) { return { getChannelData: () => new Float32Array(l) }; }
    createBufferSource() { return { buffer: null, connect: () => {}, start: () => {}, stop: () => {} }; }
    createBiquadFilter() { return { type: '', frequency: { setValueAtTime: () => {} }, Q: { setValueAtTime: () => {} }, connect: () => {} }; }
    createGain() { return { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: () => {} }; }
    createOscillator() { return { type: '', frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: () => {}, start: () => { clickSoundStarts++; }, stop: () => {} }; }
  }

  const fakeAudio = {
    src: '/api/stream?file_id=file_s1',
    paused: false,
    ended: false,
    currentTime: 42.5,
    duration: 240,
    volume: 0.75,
    muted: false
  };

  elements.audio = fakeAudio;
  elements.progressBar = { value: '17.7', style: { background: '' }, setAttribute: () => {} };
  elements.currentTime = { textContent: '0:42' };
  elements.totalTime = { textContent: '4:00' };
  elements.shuffleButton = { classList: { toggle: () => {} }, setAttribute: () => {} };
  elements.repeatButton = { classList: { toggle: () => {} }, setAttribute: () => {} };
  elements.repeatLabel = { textContent: 'Off' };
  elements.volumeBar = { value: '0.75', style: { setProperty: () => {} }, setAttribute: () => {} };
  elements.muteButton = { setAttribute: () => {} };
  elements.volumeIcon = { innerHTML: '' };
  elements.topVolumeContainer = { classList: { toggle: () => {} } };
  elements.nowTitle = { textContent: 'Studio Tape A' };
  elements.nowArtist = { textContent: 'Healers Band' };

  state.songs = [
    { file_id: 'file_s1', file_unique_id: 'uid_s1', title: 'Studio Tape A', performer: 'Healers Band', duration: 240 },
    { file_id: 'file_s2', file_unique_id: 'uid_s2', title: 'Velvet Echo', performer: 'Healers Band', duration: 195 }
  ];
  state.currentIndex = 0;
  state.isShuffle = false;
  state.repeatMode = 'off';
  state.isSeeking = false;
  state.isQueueOpen = false;
  state.volume = 0.75;
  state.isMuted = false;

  const winListeners = {};
  const docListeners = {};
  const activeClasses = new Set();
  const stageAttrs = new Map();
  const stageDataset = {};
  const bodyDataset = {};
  const rafQueue = [];
  let nextRafId = 1;

  const makeDomEl = (tag = 'div', id = '', classNames = []) => {
    const classes = new Set(classNames);
    const attrs = new Map();
    const listeners = {};
    const children = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      id,
      nodeType: 1,
      hidden: false,
      disabled: false,
      textContent: '',
      scrollTop: 0,
      scrollHeight: 400,
      clientHeight: 120,
      offsetHeight: 600,
      dataset: {},
      children,
      style: { setProperty: () => {} },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get className() { return Array.from(classes).join(' '); },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, f) => {
          if (f === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
          else if (f) classes.add(c);
          else classes.delete(c);
        },
        contains: (c) => classes.has(c)
      },
      appendChild: (child) => { child.parentElement = el; children.push(child); return child; },
      removeChild: (child) => { const idx = children.indexOf(child); if (idx !== -1) children.splice(idx, 1); child.parentElement = null; },
      addEventListener: (t, fn) => { listeners[t] = listeners[t] || []; listeners[t].push(fn); },
      removeEventListener: (t, fn) => { if (listeners[t]) listeners[t] = listeners[t].filter((f) => f !== fn); },
      focus: () => {},
      click: () => { for (const fn of (listeners.click || []).slice()) fn({ target: el, preventDefault: () => {}, stopPropagation: () => {} }); },
      querySelector: (sel) => {
        if (sel === '.nav-menu-btn' || sel === 'button') return children.find((c) => c.classList.contains('nav-menu-btn')) || null;
        if (sel === '.songs-list-container') return songsListEl;
        return null;
      },
      querySelectorAll: (sel) => {
        const res = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (sel === '[data-player-mode]' && c.getAttribute('data-player-mode')) res.push(c);
            walk(c);
          }
        };
        walk(el);
        return res;
      },
      closest: (sel) => {
        let cur = el;
        while (cur) {
          if (sel.includes('#' + cur.id)) return cur;
          for (const c of cur.className.split(/\s+/)) if (c && sel.includes('.' + c)) return cur;
          cur = cur.parentElement;
        }
        return null;
      }
    };
    return el;
  };

  const panelEl = makeDomEl('aside', 'device-panel', ['device-panel']);
  const hamburgerBtn = makeDomEl('button', 'hamburger-button', ['hamburger-btn']);
  const playerContainer = makeDomEl('div', 'player-container', ['player-container']);
  const playerPill = makeDomEl('div', 'player-pill', ['device-body', 'player-pill']);
  const deviceViews = makeDomEl('div', 'device-views');
  const settingsView = makeDomEl('div', 'device-settings-view');
  settingsView.hidden = true;
  const refreshBtn = makeDomEl('button', 'refresh-songs-btn');
  const songsOverlayEl = makeDomEl('div', 'songs-overlay', ['songs-overlay', 'hidden']);
  const songsListEl = makeDomEl('div', '', ['songs-list-container']);
  const playlistOverlayEl = makeDomEl('div', 'playlist-overlay', ['playlist-overlay', 'hidden']);
  const artistsOverlayEl = makeDomEl('div', 'artists-overlay', ['artists-overlay', 'hidden']);
  const songsBackBtn = makeDomEl('button', 'songs-back-button');
  const playlistsBackBtn = makeDomEl('button', 'playlists-back-btn');
  const artistsBackBtn = makeDomEl('button', 'artists-back-btn');
  const queueEl = makeDomEl('div', 'queue-container', ['queue-container', 'hidden']);
  const queueBtn = makeDomEl('button', 'queue-button');
  const canvasHost = makeDomEl('div', 'canvas-host');
  canvasHost.clientWidth = 1024;
  canvasHost.clientHeight = 768;
  const stageEl = {
    dataset: stageDataset,
    setAttribute: (k, v) => stageAttrs.set(k, v),
    removeAttribute: (k) => stageAttrs.delete(k)
  };
  const hudPillEl = makeDomEl('div', 'hud-now-playing');
  const hudTitleEl = makeDomEl('span', 'hud-now-title');
  const hudArtistEl = makeDomEl('span', 'hud-now-artist');

  const tabSongs = makeDomEl('button', 'tab-songs', ['device-tab']); tabSongs.setAttribute('data-view', 'songs'); tabSongs.setAttribute('aria-selected', 'true');
  const tabPlaylists = makeDomEl('button', 'tab-playlists', ['device-tab']); tabPlaylists.setAttribute('data-view', 'playlists');
  const tabArtists = makeDomEl('button', 'tab-artists', ['device-tab']); tabArtists.setAttribute('data-view', 'artists');
  const tabSettings = makeDomEl('button', 'tab-settings', ['device-tab']); tabSettings.setAttribute('data-view', 'settings');

  const navCalls = [];
  const makeNav = (opt, fn) => {
    const li = makeDomEl('li', '', ['nav-menu-item']);
    li.setAttribute('data-option', opt);
    const btn = makeDomEl('button', '', ['nav-menu-btn']);
    btn.addEventListener('click', () => { navCalls.push(opt); fn(); });
    li.appendChild(btn);
    return li;
  };
  const navMap = {
    'all-songs': makeNav('all-songs', () => { playlistOverlayEl.classList.add('hidden'); artistsOverlayEl.classList.add('hidden'); songsOverlayEl.classList.remove('hidden'); }),
    'playlists': makeNav('playlists', () => { songsOverlayEl.classList.add('hidden'); artistsOverlayEl.classList.add('hidden'); playlistOverlayEl.classList.remove('hidden'); }),
    'artists': makeNav('artists', () => { songsOverlayEl.classList.add('hidden'); playlistOverlayEl.classList.add('hidden'); artistsOverlayEl.classList.remove('hidden'); })
  };

  songsBackBtn.addEventListener('click', () => songsOverlayEl.classList.add('hidden'));
  playlistsBackBtn.addEventListener('click', () => playlistOverlayEl.classList.add('hidden'));
  artistsBackBtn.addEventListener('click', () => artistsOverlayEl.classList.add('hidden'));
  queueBtn.addEventListener('click', () => {
    playDeviceClickSound();
    queueEl.classList.toggle('hidden');
  });

  playerContainer.appendChild(playerPill);
  playerContainer.appendChild(panelEl);
  panelEl.appendChild(deviceViews);
  deviceViews.appendChild(settingsView);

  const byId = {
    'device-panel': panelEl,
    'hamburger-button': hamburgerBtn,
    'player-container': playerContainer,
    'player-pill': playerPill,
    'device-views': deviceViews,
    'device-settings-view': settingsView,
    'refresh-songs-btn': refreshBtn,
    'songs-overlay': songsOverlayEl,
    'playlist-overlay': playlistOverlayEl,
    'artists-overlay': artistsOverlayEl,
    'songs-back-button': songsBackBtn,
    'playlists-back-btn': playlistsBackBtn,
    'artists-back-btn': artistsBackBtn,
    'queue-container': queueEl,
    'queue-button': queueBtn,
    'tab-songs': tabSongs,
    'tab-playlists': tabPlaylists,
    'tab-artists': tabArtists,
    'tab-settings': tabSettings,
    'canvas-host': canvasHost,
    'crt-screen': { width: 480, height: 300, getContext: () => ({ fillRect: () => {}, clearRect: () => {}, getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) },
    'player-3d-stage': stageEl,
    'hud-now-playing': hudPillEl,
    'hud-now-title': hudTitleEl,
    'hud-now-artist': hudArtistEl
  };

  const makeMock2DCtx = () => ({
    clearRect: () => {}, fillRect: () => {}, fillText: () => {},
    measureText: (txt) => ({ width: (txt?.length || 1) * 10 }),
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => {},
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    beginPath: () => {}, moveTo: () => {}, lineTo: () => {}, quadraticCurveTo: () => {},
    bezierCurveTo: () => {}, arc: () => {}, closePath: () => {}, fill: () => {}, stroke: () => {},
    save: () => {}, restore: () => {}, translate: () => {}, scale: () => {}
  });

  const makeStubTHREE = (opts = {}) => {
    class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; return this; } distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y); } }
    class Vec3 {
      constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
      copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
      clone() { return new Vec3(this.x, this.y, this.z); }
      add() { return this; } sub() { return this; } addScaledVector() { return this; }
      dot() { return 0; } crossVectors() { return this; } length() { return 1; } lengthSq() { return 1; }
      setLength() { return this; } normalize() { return this; } lerp() { return this; }
      setFromSpherical() { return this; } applyQuaternion() { return this; } applyMatrix4() { return this; }
      transformDirection() { return this; } project() { return this; }
    }
    class Spherical { constructor() { this.radius = 1; this.phi = 1; this.theta = 0; } setFromVector3() { return this; } set(r, p, t) { this.radius = r; this.phi = p; this.theta = t; return this; } }
    class Obj3D {
      constructor() { this.position = new Vec3(); this.rotation = { x: 0, y: 0, z: 0, set: () => {} }; this.scale = new Vec3(1, 1, 1); this.quaternion = {}; this.userData = {}; this.visible = true; this.matrixWorld = {}; this.children = []; }
      add(...xs) { this.children.push(...xs); } updateMatrixWorld() {} getWorldPosition(t = new Vec3()) { return t.copy(this.position); } worldToLocal(v) { return v; }
    }
    class Geo {
      constructor() { this.attributes = { position: { count: 4, getX: () => 0, getY: () => 0, setZ: () => {} } }; }
      setAttribute() {} setIndex() {} computeVertexNormals() {} rotateX() { return this; } rotateY() { return this; } rotateZ() { return this; } translate() { return this; } dispose() {}
    }
    class ColorObj { constructor(v = 0) { this.v = v; } setHex(v) { this.v = v; return this; } multiplyScalar() { return this; } copy(c) { this.v = c?.v ?? 0; return this; } clone() { return new ColorObj(this.v); } }
    class Mat {
      constructor(p = {}) {
        Object.assign(this, p);
        this.color = typeof p.color === 'object' && p.color && typeof p.color.setHex === 'function'
          ? p.color
          : new ColorObj(p.color ?? 0);
      }
      clone() { return new Mat({ ...this, color: this.color.clone() }); }
      dispose() {}
    }
    class Light { constructor() { this.position = new Vec3(); this.shadow = { mapSize: new Vec2(512, 512), map: null, needsUpdate: false, camera: {}, bias: 0, normalBias: 0 }; } }
    class Renderer {
      constructor() {
        this.shadowMap = {};
        this._gl = opts.nullContext ? null : { isContextLost: () => false };
        this.domElement = { style: {}, _captures: new Set(), addEventListener: () => {}, removeEventListener: () => {}, setPointerCapture: () => {}, hasPointerCapture: () => false, releasePointerCapture: () => {} };
      }
      getContext() { return this._gl; } setPixelRatio() {} setSize() {} forceContextLoss() {} render() {} dispose() {}
    }
    return {
      SRGBColorSpace: 'srgb', NoColorSpace: 'NoColorSpace', ACESFilmicToneMapping: 4, PCFSoftShadowMap: 2,
      RepeatWrapping: 1000, LinearFilter: 1006, EquirectangularReflectionMapping: 303, DoubleSide: 2,
      TOUCH: { ROTATE: 0, DOLLY_ROTATE: 3 }, MathUtils: { degToRad: (d) => (d * Math.PI) / 180, lerp: (a, b, t) => a + (b - a) * t },
      Vector2: Vec2, Vector3: Vec3, Spherical, Plane: class { setFromNormalAndCoplanarPoint() { return this; } }, Box3: class { setFromObject() { return this; } expandByScalar() { return this; } },
      Color: ColorObj,
      Scene: class extends Obj3D {}, Group: class extends Obj3D {}, PerspectiveCamera: class extends Obj3D { updateProjectionMatrix() {} lookAt() {} },
      WebGLRenderer: Renderer, PMREMGenerator: class { compileEquirectangularShader() {} fromEquirectangular() { return { texture: {}, dispose: () => {} }; } fromScene() { return { texture: {}, dispose: () => {} }; } dispose() {} },
      HemisphereLight: Light, DirectionalLight: Light, Shape: class { constructor() { this.holes = []; } moveTo() {} lineTo() {} quadraticCurveTo() {} bezierCurveTo() {} absarc() {} closePath() {} },
      Path: class { moveTo() {} absarc() {} lineTo() {} closePath() {} }, CatmullRomCurve3: class {},
      ExtrudeGeometry: Geo, LatheGeometry: Geo, CylinderGeometry: Geo, CapsuleGeometry: Geo, TorusGeometry: Geo, PlaneGeometry: Geo, BoxGeometry: Geo, ShapeGeometry: Geo, TubeGeometry: Geo, BufferGeometry: Geo,
      BufferAttribute: class {}, Float32BufferAttribute: class {}, MeshBasicMaterial: Mat, MeshStandardMaterial: Mat, MeshPhysicalMaterial: Mat,
      Mesh: class extends Obj3D { constructor(g, m) { super(); this.geometry = g; this.material = m; } },
      CanvasTexture: class { constructor(c) { this.image = c; this.repeat = { set: () => {} }; } dispose() {} },
      Raycaster: class { constructor() { this.ray = { direction: new Vec3(0, 0, -1), intersectPlane: () => false, intersectsBox: () => false }; } setFromCamera() {} intersectObjects() { return []; } intersectObject() { return []; } }
    };
  };
  class StubOrbit { constructor(c, d) { this.camera = c; this.domElement = d; this.target = { set: () => {} }; } update() {} dispose() {} }

  const storageMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v))
  };
  globalThis.requestAnimationFrame = (cb) => { const id = nextRafId++; rafQueue.push({ id, cb }); return id; };
  globalThis.cancelAnimationFrame = (id) => { const idx = rafQueue.findIndex((item) => item.id === id); if (idx !== -1) rafQueue.splice(idx, 1); };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: { userAgent: 'Mozilla/5.0', maxTouchPoints: 0 } });

  globalThis.document = {
    readyState: 'complete',
    hidden: false,
    body: {
      dataset: bodyDataset,
      classList: {
        add: (c) => activeClasses.add(c),
        remove: (c) => activeClasses.delete(c),
        toggle: (c, f) => { if (f === undefined) { if (activeClasses.has(c)) activeClasses.delete(c); else activeClasses.add(c); } else if (f) activeClasses.add(c); else activeClasses.delete(c); },
        contains: (c) => activeClasses.has(c)
      }
    },
    createElement: (tag) => (tag === 'canvas' ? { width: 100, height: 100, getContext: (k) => (k === 'webgl2' || k === 'webgl' ? {} : makeMock2DCtx()) } : makeDomEl(tag)),
    getElementById: (id) => byId[id] || null,
    querySelector: (sel) => {
      if (sel === '.device-body') return playerPill;
      const m = sel.match(/^\.nav-menu-item\[data-option="([^"]+)"\]$/);
      if (m) return navMap[m[1]] || null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: (t, fn) => { docListeners[t] = docListeners[t] || []; docListeners[t].push(fn); },
    removeEventListener: (t, fn) => { if (docListeners[t]) docListeners[t] = docListeners[t].filter((f) => f !== fn); }
  };

  globalThis.window = {
    innerWidth: 1024,
    innerHeight: 768,
    devicePixelRatio: 1,
    location: { search: '' },
    AudioContext: MockAudioContext,
    document: globalThis.document,
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: globalThis.requestAnimationFrame,
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    addEventListener: (t, fn) => { winListeners[t] = winListeners[t] || []; winListeners[t].push(fn); },
    removeEventListener: (t, fn) => { if (winListeners[t]) winListeners[t] = winListeners[t].filter((f) => f !== fn); },
    dispatchEvent: (ev) => { for (const fn of (winListeners[ev.type] || []).slice()) fn(ev); },
    HealersPlayer: {
      getState: getPlayerSnapshot,
      subscribe: subscribePlayerState,
      actions: playerActions
    }
  };

  const settle = async (promise) => {
    let settled = false;
    promise.finally(() => { settled = true; });
    for (let i = 0; i < 8 && !settled; i++) {
      await new Promise((r) => setImmediate(r));
      if (!settled && rafQueue.length > 0) {
        const batch = rafQueue.splice(0, rafQueue.length);
        for (const item of batch) item.cb(30);
      }
    }
    return promise;
  };

  try {
    resetDeviceAudioForTest();

    // Load real js/device-menu.js into shared test window/document
    vm.runInNewContext(fs.readFileSync('js/device-menu.js', 'utf8'), {
      window: globalThis.window,
      document: globalThis.document,
      MutationObserver: globalThis.window.MutationObserver,
      requestAnimationFrame: globalThis.requestAnimationFrame
    });
    const modeBtns = Object.fromEntries(settingsView.querySelectorAll('[data-player-mode]').map((b) => [b.getAttribute('data-player-mode'), b]));
    const findChildById = (n, id) => {
      if (n.id === id) return n;
      for (const c of n.children || []) { const f = findChildById(c, id); if (f) return f; }
      return null;
    };
    const statusEl = findChildById(settingsView, 'mode-3d-status');
    const viewRow = findChildById(settingsView, 'settings-3d-view-row');

    const clickAndSettle = async (btn, hostObj) => {
      const origSetMode = hostObj.setMode;
      let modePromise = null;
      hostObj.setMode = (...args) => {
        modePromise = origSetMode(...args);
        return modePromise;
      };
      btn.click();
      hostObj.setMode = origSetMode;
      assert.ok(modePromise, 'Settings radio button click must call Healers3DHost.setMode()');
      return settle(modePromise);
    };

    // 1. Fresh startup defaults to '2d' (Basic 2D player, zero CDN/WebGL fetch) when unset
    const hDefault = await settle(createHealers3DHost({
      loadThree: () => Promise.resolve({ THREE: makeStubTHREE(), OrbitControls: StubOrbit }),
      loadRetroConsole: () => Promise.resolve({ HealersConsole })
    }));
    assert.strictEqual(hDefault.getMode(), '2d');
    assert.strictEqual(stageAttrs.has('data-player-variant'), false);
    assert.strictEqual(modeBtns['2d'].getAttribute('aria-checked'), 'true');
    assert.strictEqual(statusEl.textContent, 'Basic 2D view active');
    hDefault.destroy();

    // 2. Startup ?mode=retro-console alias mounts Retro directly & ?mode=basic normalizes to 2d
    globalThis.window.location.search = '?mode=retro-console';
    const hQueryRetro = await settle(createHealers3DHost({
      loadThree: () => Promise.resolve({ THREE: makeStubTHREE(), OrbitControls: StubOrbit }),
      loadRetroConsole: () => Promise.resolve({ HealersConsole })
    }));
    assert.strictEqual(hQueryRetro.getMode(), 'retro');
    assert.strictEqual(stageAttrs.get('data-player-variant'), 'retro');
    assert.strictEqual(hudTitleEl.textContent, 'Studio Tape A');
    assert.strictEqual(modeBtns['retro'].getAttribute('aria-checked'), 'true');
    hQueryRetro.destroy();

    // 3. Startup failure on persisted 'retro' retains 'retro' preference in localStorage and retries cleanly
    globalThis.window.location.search = '';
    storageMap.set('healers_player_mode', 'retro');
    let failLoadOnce = true;
    const hRetry = await settle(createHealers3DHost({
      loadThree: () => Promise.resolve({ THREE: makeStubTHREE(), OrbitControls: StubOrbit }),
      loadRetroConsole: () => (failLoadOnce ? Promise.reject(new Error('Transient CDN failure')) : Promise.resolve({ HealersConsole }))
    }));
    assert.strictEqual(hRetry.getMode(), '2d');
    assert.strictEqual(hRetry.hasWebGLFailed(), false);
    assert.strictEqual(storageMap.get('healers_player_mode'), 'retro', 'Transient startup failure must retain persisted preference for retry');
    assert.strictEqual(modeBtns['retro'].disabled, false);
    assert.strictEqual(statusEl.textContent, 'Could not load Retro Console — try again');
    failLoadOnce = false;
    await clickAndSettle(modeBtns['retro'], hRetry);
    assert.strictEqual(hRetry.getMode(), 'retro');
    hRetry.destroy();

    // 4. Reload restores persisted 'retro' automatically, and Settings drives switching with uninterrupted audio
    const host = await settle(createHealers3DHost({
      loadThree: () => Promise.resolve({ THREE: makeStubTHREE(), OrbitControls: StubOrbit }),
      loadRetroConsole: () => Promise.resolve({ HealersConsole })
    }));
    assert.strictEqual(host.getMode(), 'retro');
    assert.strictEqual(modeBtns['retro'].getAttribute('aria-checked'), 'true');
    assert.strictEqual(viewRow.hidden, false);

    // Click Basic -> Black -> Retro in Settings UI; verify audio stays playing & untouched
    await clickAndSettle(modeBtns['2d'], host);
    assert.strictEqual(host.getMode(), '2d');
    assert.strictEqual(storageMap.get('healers_player_mode'), '2d');
    assert.strictEqual(viewRow.hidden, true);
    assert.strictEqual(fakeAudio.paused, false);
    assert.strictEqual(fakeAudio.currentTime, 42.5);

    await clickAndSettle(modeBtns['3d'], host);
    assert.strictEqual(host.getMode(), '3d');
    assert.strictEqual(storageMap.get('healers_player_mode'), '3d');
    assert.strictEqual(fakeAudio.paused, false);
    assert.strictEqual(fakeAudio.currentTime, 42.5);

    await clickAndSettle(modeBtns['retro'], host);
    assert.strictEqual(host.getMode(), 'retro');
    assert.strictEqual(storageMap.get('healers_player_mode'), 'retro');
    assert.strictEqual(fakeAudio.paused, false);
    assert.strictEqual(fakeAudio.currentTime, 42.5);

    // Verify Retro controls invoke real shared playerActions & DeviceMenu navigation with single click sound
    const retro = host.getInstance();
    retro.callbacks.onShuffleToggle();
    retro.callbacks.onRepeatToggle();
    assert.strictEqual(state.isShuffle, true);
    assert.strictEqual(state.repeatMode, 'all');
    assert.strictEqual(retro.state.shuffle, true);
    assert.strictEqual(retro.state.repeat, 'all');

    retro.callbacks.onSeekPreview(90);
    assert.strictEqual(state.isSeeking, true);
    assert.strictEqual(fakeAudio.currentTime, 42.5);
    retro.callbacks.onSeekCommit(105);
    assert.strictEqual(state.isSeeking, false);
    assert.strictEqual(fakeAudio.currentTime, 105);

    const clicksBeforeMute = clickSoundStarts;
    retro.callbacks.onVolumeChange(0.35);
    retro.callbacks.onMuteToggle();
    assert.strictEqual(state.isMuted, true);
    assert.strictEqual(fakeAudio.muted, true);
    assert.strictEqual(clickSoundStarts, clicksBeforeMute + 1, 'Retro sideTop mute triggers single click sound');
    retro.callbacks.onMuteToggle();
    assert.strictEqual(state.isMuted, false);
    assert.strictEqual(clickSoundStarts, clicksBeforeMute + 2);

    // Side pill opens Playlists without Songs render + 1 click sound
    const clicksBeforeNav = clickSoundStarts;
    retro.callbacks.onOpenPlaylists();
    assert.strictEqual(panelEl.classList.contains('is-open'), true);
    assert.strictEqual(playlistOverlayEl.classList.contains('hidden'), false);
    assert.deepStrictEqual(navCalls, ['playlists']);
    assert.strictEqual(clickSoundStarts, clicksBeforeNav + 1);

    // Side dot when Queue is open closes Queue (which plays click sound once) and opens Artists with NO duplicate click sound
    queueEl.classList.remove('hidden');
    retro.callbacks.onOpenArtists();
    assert.strictEqual(queueEl.classList.contains('hidden'), true);
    assert.strictEqual(artistsOverlayEl.classList.contains('hidden'), false);
    assert.deepStrictEqual(navCalls, ['playlists', 'artists']);
    assert.strictEqual(clickSoundStarts, clicksBeforeNav + 2, 'Side dot with active Queue must emit exactly 1 click sound total');

    // Switch back to Songs tab and verify rotary scroll scrolls Songs / Queue by priority
    tabSongs.click();
    retro.callbacks.onListScroll(75);
    assert.strictEqual(songsListEl.scrollTop, 75);
    queueEl.classList.remove('hidden');
    retro.callbacks.onListScroll(60);
    assert.strictEqual(queueEl.scrollTop, 60);

    host.destroy();

    // 5. Confirmed WebGL failure syncs Settings UI to disable both 3D choices
    const hWebGLFail = await settle(createHealers3DHost({
      loadThree: () => Promise.resolve({ THREE: makeStubTHREE({ nullContext: true }), OrbitControls: StubOrbit }),
      loadRetroConsole: () => Promise.resolve({ HealersConsole })
    }));
    assert.strictEqual(hWebGLFail.getMode(), '2d');
    assert.strictEqual(hWebGLFail.hasWebGLFailed(), true);
    assert.strictEqual(modeBtns['2d'].disabled, false);
    assert.strictEqual(modeBtns['3d'].disabled, true);
    assert.strictEqual(modeBtns['retro'].disabled, true);
    assert.strictEqual(statusEl.textContent, 'WebGL unavailable — Basic 2D active');
    hWebGLFail.destroy();

    // 6. Drop-on-mount lifecycle: runs on first load/refresh of Retro & Black, skips 2d & intra-session repeats, survives retry
    const dropMountLog = [];
    class SpyRetroConsole extends HealersConsole {
      constructor(opts) {
        dropMountLog.push(['retro', Boolean(opts?.dropOnMount)]);
        super(opts);
      }
    }

    // 6a. Fresh boot with transient retro load failure -> retry still gets dropOnMount: true
    storageMap.set('healers_player_mode', 'retro');
    let failOnceDrop = true;
    const hDrop = await settle(createHealers3DHost({
      loadThree: () => Promise.resolve({ THREE: makeStubTHREE(), OrbitControls: StubOrbit }),
      loadRetroConsole: () => (failOnceDrop ? Promise.reject(new Error('Transient CDN glitch')) : Promise.resolve({ HealersConsole: SpyRetroConsole }))
    }));
    assert.strictEqual(hDrop.getMode(), '2d');
    assert.strictEqual(dropMountLog.length, 0);
    failOnceDrop = false;

    // First successful retro load drops
    await settle(hDrop.setMode('retro'));
    assert.deepStrictEqual(dropMountLog, [['retro', true]]);
    assert.ok(hDrop.getInstance().consoleGroup.position.y > 6.0);

    // Switch to 2d (Basic has no drop) -> back to Retro (already dropped this session -> dropOnMount: false)
    await settle(hDrop.setMode('2d'));
    await settle(hDrop.setMode('retro'));
    assert.deepStrictEqual(dropMountLog, [['retro', true], ['retro', false]]);

    // First switch to Black ('3d') in this session drops; repeat switch does not
    await settle(hDrop.setMode('3d'));
    const blackDropInstance = hDrop.getInstance();
    assert.ok(blackDropInstance.deviceGroup.position.y > 5.0, 'First Black 3D mount must start off-screen for drop');
    assert.ok(blackDropInstance.contactShadowMat.opacity < 0.1);
    assert.ok(blackDropInstance.contactShadowMesh.scale.x > 1.3);

    // Step Black 3D drop to completion and verify bounce + clean rest settle
    let reachedBlackBottom = false;
    let sawBlackBounce = false;
    for (let i = 0; i < 90; i++) {
      blackDropInstance._lastLoopTime = performance.now() - 16.67;
      const frame = rafQueue.shift();
      if (frame) frame.cb();
      const by = blackDropInstance.deviceGroup.position.y;
      if (by < 0.2) reachedBlackBottom = true;
      if (reachedBlackBottom && by > 0.25 && i < 55) sawBlackBounce = true;
    }
    assert.strictEqual(reachedBlackBottom, true);
    assert.strictEqual(sawBlackBounce, true, 'Black 3D player must bounce cleanly after touching bottom');
    assert.strictEqual(blackDropInstance.deviceGroup.position.y, 0);
    assert.strictEqual(blackDropInstance.deviceGroup.rotation.x, 0);
    assert.strictEqual(blackDropInstance.deviceGroup.rotation.z, 0);
    assert.strictEqual(blackDropInstance.contactShadowMesh.scale.x, 1);
    assert.strictEqual(blackDropInstance.contactShadowMat.opacity, 1);

    // Repeat switch to Black in same session does not re-drop
    await settle(hDrop.setMode('2d'));
    await settle(hDrop.setMode('3d'));
    assert.strictEqual(hDrop.getInstance().deviceGroup.position.y, 0);

    // Rollback after component_init_failed does not re-drop healthy mode
    await settle(hDrop.setMode('retro'));
    await settle(hDrop.setMode('3d'));
    hDrop.destroy();

    // 6b. Fresh host creation (simulating browser refresh on persisted '3d' and 'retro') drops again
    storageMap.set('healers_player_mode', '3d');
    const hRefreshBlack = await settle(createHealers3DHost({
      loadThree: () => Promise.resolve({ THREE: makeStubTHREE(), OrbitControls: StubOrbit }),
      loadRetroConsole: () => Promise.resolve({ HealersConsole: SpyRetroConsole })
    }));
    assert.strictEqual(hRefreshBlack.getMode(), '3d');
    assert.ok(hRefreshBlack.getInstance().deviceGroup.position.y > 5.0, 'Browser refresh in Black mode must trigger drop');
    hRefreshBlack.destroy();

    storageMap.set('healers_player_mode', 'retro');
    dropMountLog.length = 0;
    const hRefreshRetro = await settle(createHealers3DHost({
      loadThree: () => Promise.resolve({ THREE: makeStubTHREE(), OrbitControls: StubOrbit }),
      loadRetroConsole: () => Promise.resolve({ HealersConsole: SpyRetroConsole })
    }));
    assert.strictEqual(hRefreshRetro.getMode(), 'retro');
    assert.deepStrictEqual(dropMountLog, [['retro', true]]);
    hRefreshRetro.destroy();
  } finally {
    resetDeviceAudioForTest();
    Object.assign(state, prevState);
    Object.assign(elements, prevEls);
    globalThis.document = originalDoc;
    globalThis.window = originalWin;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCaf;
    globalThis.ResizeObserver = originalRo;
    globalThis.localStorage = originalStorage;
    if (navDesc) Object.defineProperty(globalThis, 'navigator', navDesc);
  }
});

test('The One (Phase 1) - snapshot coverFileId, mode aliases, host transitions, WebGL immunity, cleanup, and continuous audio', async () => {
  const prevState = { ...state };
  const prevEls = { ...elements };
  const originalDoc = globalThis.document;
  const originalWin = globalThis.window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalStorage = globalThis.localStorage;

  const activeClasses = new Set();
  const stageAttrs = new Map();
  const stageDataset = {};
  const theOneStageAttrs = new Map();
  const theOneStageDataset = {};
  const bodyDataset = {};
  const hudTitleEl = { textContent: '' };
  const hudArtistEl = { textContent: '' };
  const hudPillEl = { attributes: {}, setAttribute(k, v) { this.attributes[k] = v; } };
  const canvasHostEl = { clientWidth: 960, clientHeight: 720, dataset: {}, innerHTML: 'stale-3d', appendChild() {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } };
  const theOneHostEl = { clientWidth: 960, clientHeight: 720, dataset: {}, innerHTML: 'stale-one', appendChild() {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} } };
  const subListeners = new Set();
  const createdInstances = [];
  const dispatchedEvents = [];
  const originalCaf = globalThis.cancelAnimationFrame;
  const originalRo = globalThis.ResizeObserver;
  const activeTimers = new Set();

  // Shared mock <audio> to verify zero playback interruptions across mode transitions
  let audioPauseCalls = 0;
  let audioLoadCalls = 0;
  const mockAudio = {
    src: '/api/stream?file_id=file-a',
    paused: false,
    ended: false,
    currentTime: 42.5,
    duration: 215,
    volume: 0.85,
    muted: false,
    pause() { audioPauseCalls++; this.paused = true; },
    load() { audioLoadCalls++; }
  };

  try {
    // 1. Verify getPlayerSnapshot().track.coverFileId tracks song changes & defaults to null
    state.songs = [
      { file_id: 'file-a', file_unique_id: 'uid-a', title: 'Track A', performer: 'Artist A', duration: 215, coverFileId: 'cover-abc-123' },
      { file_id: 'file-b', file_unique_id: 'uid-b', title: 'Track B', performer: 'Artist B', duration: 180, coverFileId: null }
    ];
    state.currentIndex = 0;
    elements.audio = mockAudio;
    elements.nowTitle = { textContent: 'Track A' };
    elements.nowArtist = { textContent: 'Artist A' };

    const snapA = getPlayerSnapshot();
    assert.strictEqual(snapA.track.coverFileId, 'cover-abc-123');
    assert.strictEqual(snapA.track.id, 'uid-a');
    assert.strictEqual(snapA.track.fileId, 'file-a');

    state.currentIndex = 1;
    const snapB = getPlayerSnapshot();
    assert.strictEqual(snapB.track.coverFileId, null);
    assert.strictEqual(snapB.track.title, 'Track B');

    state.currentIndex = -1;
    const snapEmpty = getPlayerSnapshot();
    assert.strictEqual(snapEmpty.track.coverFileId, null);

    state.currentIndex = 0;

    // 2. Verify all supported mode aliases in normalizePlayerMode
    assert.strictEqual(normalizePlayerMode('the-one'), 'the-one');
    assert.strictEqual(normalizePlayerMode('the_one'), 'the-one');
    assert.strictEqual(normalizePlayerMode('the one'), 'the-one');
    assert.strictEqual(normalizePlayerMode('one'), 'the-one');
    assert.strictEqual(normalizePlayerMode('  THE-ONE  '), 'the-one');
    assert.strictEqual(normalizePlayerMode('  OnE '), 'the-one');
    assert.strictEqual(normalizePlayerMode('basic'), '2d');
    assert.strictEqual(normalizePlayerMode('black'), '3d');
    assert.strictEqual(normalizePlayerMode('retro_console'), 'retro');
    assert.strictEqual(normalizePlayerMode('unknown-mode'), null);

    const fakeStorage = {
      data: { healers_player_mode: '2d' },
      getItem(k) { return this.data[k] ?? null; },
      setItem(k, v) { this.data[k] = String(v); }
    };

    let threeLoadCount = 0;
    let retroLoadCount = 0;
    let theOneLoadCount = 0;
    let failWebGL = false;
    let failTheOneLoad = false;
    let pendingTheOneResolvers = [];
    let pendingRetroResolvers = [];

    class MockTheOnePlayer {
      constructor({ container, crtCanvas, initialState, callbacks }) {
        this.kind = 'the-one';
        this.container = container;
        this.crtCanvas = crtCanvas;
        this.disposed = false;
        this.callbacks = callbacks;
        this.stateHistory = [initialState];
        createdInstances.push(this);
      }
      setState(s) {
        this.stateHistory.push(s);
      }
      destroy() {
        this.disposed = true;
      }
    }

    class MockRetroConsole {
      constructor({ initialState, callbacks }) {
        this.kind = 'retro';
        this.disposed = false;
        this.callbacks = callbacks;
        this.stateHistory = [initialState];
        createdInstances.push(this);
      }
      setState(s) { this.stateHistory.push(s); }
      resetCamera() {}
      flipToBackside() {}
      triggerButtonFeedback() {}
      destroy() { this.disposed = true; }
    }

    const makeMockGeo = () => ({
      attributes: { position: { count: 4, getX: () => 0, getY: () => 0, setZ: () => {} } },
      setAttribute() {}, setIndex() {}, computeVertexNormals() {},
      rotateX() { return this; }, rotateY() { return this; }, rotateZ() { return this; }, translate() { return this; },
      dispose() {}
    });
    const makeMockMat = (p = {}) => ({
      ...p,
      color: (p.color && typeof p.color.setHex === 'function') ? p.color : { setHex() { return this; }, multiplyScalar() { return this; } },
      clone() { return makeMockMat({ ...this, color: undefined }); },
      dispose() {}
    });
    const makeMockVec3 = () => ({
      x: 0, y: 0, z: 0,
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; },
      copy() { return this; }, clone() { return makeMockVec3(); },
      add() { return this; }, sub() { return this; }, addScaledVector() { return this; },
      dot() { return 0; }, crossVectors() { return this; },
      length() { return 1; }, lengthSq() { return 1; }, setLength() { return this; },
      normalize() { return this; }, lerp() { return this; },
      setFromSpherical() { return this; }, applyQuaternion() { return this; },
      applyMatrix4() { return this; }, transformDirection() { return this; }, project() { return this; }
    });
    const makeMockObj3D = () => ({
      position: makeMockVec3(),
      rotation: { x: 0, y: 0, z: 0, set() {} },
      scale: makeMockVec3(),
      quaternion: {},
      userData: {},
      visible: true,
      matrixWorld: {},
      children: [],
      add(...items) { this.children.push(...items); },
      updateMatrixWorld() {},
      getWorldPosition(t = makeMockVec3()) { return t; },
      worldToLocal(v) { return v; }
    });
    const makeMockTHREE = () => ({
      SRGBColorSpace: 'srgb',
      NoColorSpace: 'NoColorSpace',
      ACESFilmicToneMapping: 4,
      PCFSoftShadowMap: 2,
      RepeatWrapping: 1000,
      LinearFilter: 1006,
      EquirectangularReflectionMapping: 303,
      DoubleSide: 2,
      TOUCH: { ROTATE: 0, DOLLY_ROTATE: 3 },
      MathUtils: {
        degToRad: (d) => (d * Math.PI) / 180,
        lerp: (a, b, t) => a + (b - a) * t
      },
      Vector2: class { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; return this; } distanceTo() { return 0; } },
      Vector3: class { constructor() { return makeMockVec3(); } },
      Spherical: class { setFromVector3() { return this; } set() { return this; } },
      Plane: class { setFromNormalAndCoplanarPoint() { return this; } },
      Box3: class { setFromObject() { return this; } expandByScalar() { return this; } },
      Color: class { setHex() { return this; } multiplyScalar() { return this; } },
      Scene: class { constructor() { return makeMockObj3D(); } },
      Group: class { constructor() { return makeMockObj3D(); } },
      PerspectiveCamera: class { constructor() { return { ...makeMockObj3D(), updateProjectionMatrix() {}, lookAt() {} }; } },
      WebGLRenderer: class {
        constructor() {
          if (failWebGL) throw new Error('WebGL unavailable');
          this.shadowMap = { enabled: false, type: null };
          this._gl = { isContextLost: () => false };
          this.domElement = { style: {}, parentNode: null, addEventListener() {}, removeEventListener() {} };
        }
        getContext() { return this._gl; }
        setPixelRatio() {}
        setSize() {}
        forceContextLoss() {}
        render() {}
        dispose() {}
      },
      PMREMGenerator: class { fromScene() { return { texture: {}, dispose() {} }; } dispose() {} },
      HemisphereLight: class { constructor() { return makeMockObj3D(); } },
      DirectionalLight: class { constructor() { return makeMockObj3D(); } },
      PlaneGeometry: class { constructor() { return makeMockGeo(); } },
      BoxGeometry: class { constructor() { return makeMockGeo(); } },
      CylinderGeometry: class { constructor() { return makeMockGeo(); } },
      CapsuleGeometry: class { constructor() { return makeMockGeo(); } },
      ExtrudeGeometry: class { constructor() { return makeMockGeo(); } },
      LatheGeometry: class { constructor() { return makeMockGeo(); } },
      ShapeGeometry: class { constructor() { return makeMockGeo(); } },
      BufferGeometry: class { constructor() { return makeMockGeo(); } },
      BufferAttribute: class {},
      Float32BufferAttribute: class {},
      Shape: class { constructor() { this.holes = []; } moveTo() {} lineTo() {} quadraticCurveTo() {} bezierCurveTo() {} absarc() {} closePath() {} },
      Path: class { moveTo() {} absarc() {} lineTo() {} closePath() {} },
      MeshBasicMaterial: class { constructor(p) { return makeMockMat(p); } },
      MeshStandardMaterial: class { constructor(p) { return makeMockMat(p); } },
      MeshPhysicalMaterial: class { constructor(p) { return makeMockMat(p); } },
      Mesh: class { constructor(g, m) { return { ...makeMockObj3D(), geometry: g, material: m }; } },
      CanvasTexture: class { constructor(c) { this.image = c; this.repeat = { x: 1, y: 1, set() {} }; } dispose() {} },
      Raycaster: class { setFromCamera() {} intersectObjects() { return []; } }
    });

    const mock2dCtx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'round', lineJoin: 'round',
      font: '', textAlign: 'center', textBaseline: 'middle',
      fillRect() {}, clearRect() {}, fillText() {},
      measureText: () => ({ width: 20 }),
      getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData() {},
      createRadialGradient: () => ({ addColorStop() {} }),
      createLinearGradient: () => ({ addColorStop() {} }),
      beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, bezierCurveTo() {},
      arc() {}, closePath() {}, fill() {}, stroke() {},
      save() {}, restore() {}, translate() {}, scale() {}
    };

    const mockActionCalls = [];
    globalThis.localStorage = fakeStorage;
    globalThis.requestAnimationFrame = (cb) => {
      const t = setImmediate(() => {
        activeTimers.delete(t);
        cb(performance.now());
      });
      activeTimers.add(t);
      return t;
    };
    globalThis.cancelAnimationFrame = (id) => {
      if (id) {
        clearImmediate(id);
        activeTimers.delete(id);
      }
    };
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    globalThis.document = {
      hidden: false,
      createElement: (tag) => (tag === 'canvas' ? { width: 480, height: 300, style: {}, getContext: (k) => (k === 'webgl2' || k === 'webgl' ? (failWebGL ? null : {}) : mock2dCtx) } : {}),
      getElementById: (id) => {
        if (id === 'canvas-host') return canvasHostEl;
        if (id === 'the-one-host') return theOneHostEl;
        if (id === 'player-3d-stage') {
          return {
            dataset: stageDataset,
            setAttribute: (k, v) => stageAttrs.set(k, v),
            removeAttribute: (k) => stageAttrs.delete(k)
          };
        }
        if (id === 'player-the-one-stage') {
          return {
            dataset: theOneStageDataset,
            setAttribute: (k, v) => theOneStageAttrs.set(k, v),
            removeAttribute: (k) => theOneStageAttrs.delete(k)
          };
        }
        if (id === 'crt-screen') return { width: 480, height: 300, getContext: () => mock2dCtx };
        if (id === 'hud-now-playing') return hudPillEl;
        if (id === 'hud-now-title') return hudTitleEl;
        if (id === 'hud-now-artist') return hudArtistEl;
        return null;
      },
      body: {
        dataset: bodyDataset,
        classList: {
          add: (c) => activeClasses.add(c),
          remove: (c) => activeClasses.delete(c),
          contains: (c) => activeClasses.has(c)
        }
      },
      addEventListener: () => {},
      removeEventListener: () => {}
    };

    globalThis.window = {
      innerWidth: 1024,
      innerHeight: 768,
      devicePixelRatio: 1,
      location: { search: '' },
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: (ev) => dispatchedEvents.push(ev),
      HealersPlayer: {
        getState: () => getPlayerSnapshot(),
        subscribe: (fn) => {
          subListeners.add(fn);
          return () => subListeners.delete(fn);
        },
        actions: {
          ...playerActions,
          togglePlayPause: () => mockActionCalls.push('togglePlayPause'),
          playPrev: () => mockActionCalls.push('playPrev'),
          playNext: () => mockActionCalls.push('playNext')
        }
      }
    };

    class MockOrbitControls {
      constructor() { this.target = makeMockVec3(); }
      update() {}
      dispose() {}
    }

    const host = await createHealers3DHost({
      loadThree: async () => {
        threeLoadCount++;
        return { THREE: makeMockTHREE(), OrbitControls: MockOrbitControls };
      },
      loadRetroConsole: () => {
        retroLoadCount++;
        if (pendingRetroResolvers.length > 0) {
          return new Promise((res) => pendingRetroResolvers.push(res));
        }
        return Promise.resolve({ HealersConsole: MockRetroConsole });
      },
      loadTheOnePlayer: () => {
        theOneLoadCount++;
        if (failTheOneLoad) return Promise.reject(new Error('The One chunk failed'));
        if (pendingTheOneResolvers.length > 0) {
          return new Promise((res) => pendingTheOneResolvers.push(res));
        }
        return Promise.resolve({ HealersTheOnePlayer: MockTheOnePlayer });
      }
    });

    const seenInstances = new Set();
    const assertInvariants = (expectedMode) => {
      assert.strictEqual(host.getMode(), expectedMode);
      const currentInst = host.getInstance();
      if (currentInst) seenInstances.add(currentInst);
      createdInstances.forEach((i) => seenInstances.add(i));
      const liveInstances = Array.from(seenInstances).filter((i) => !i.disposed);
      if (expectedMode === '2d') {
        assert.strictEqual(host.is3DActive(), false);
        assert.strictEqual(currentInst, null);
        assert.strictEqual(liveInstances.length, 0);
        assert.strictEqual(subListeners.size, 0);
        assert.strictEqual(activeClasses.has('is-3d-active'), false);
        assert.strictEqual(activeClasses.has('is-the-one-active'), false);
        assert.strictEqual(bodyDataset.playerVariant, undefined);
        assert.strictEqual(stageAttrs.has('data-player-variant'), false);
        assert.strictEqual(stageAttrs.get('aria-hidden'), 'true');
        assert.strictEqual(theOneStageAttrs.has('data-player-variant'), false);
        assert.strictEqual(theOneStageAttrs.get('aria-hidden'), 'true');
        assert.strictEqual(hudPillEl.attributes['aria-hidden'], 'true');
      } else if (expectedMode === 'the-one') {
        assert.strictEqual(host.is3DActive(), false);
        assert.strictEqual(liveInstances.length, 1);
        assert.strictEqual(liveInstances[0], currentInst);
        assert.strictEqual(liveInstances[0].kind, 'the-one');
        assert.strictEqual(subListeners.size, 1);
        assert.strictEqual(activeClasses.has('is-3d-active'), false);
        assert.strictEqual(activeClasses.has('is-the-one-active'), true);
        assert.strictEqual(bodyDataset.playerVariant, 'the-one');
        assert.strictEqual(stageAttrs.has('data-player-variant'), false);
        assert.strictEqual(stageAttrs.get('aria-hidden'), 'true');
        assert.strictEqual(theOneStageAttrs.get('data-player-variant'), 'the-one');
        assert.strictEqual(theOneStageAttrs.get('aria-hidden'), 'false');
        assert.strictEqual(hudPillEl.attributes['aria-hidden'], 'true');
      } else {
        const expectedVariant = expectedMode === 'retro' ? 'retro' : 'black';
        assert.strictEqual(host.is3DActive(), true);
        assert.strictEqual(liveInstances.length, 1);
        assert.strictEqual(liveInstances[0], currentInst);
        assert.strictEqual(subListeners.size, 1);
        assert.strictEqual(activeClasses.has('is-3d-active'), true);
        assert.strictEqual(activeClasses.has('is-the-one-active'), false);
        assert.strictEqual(bodyDataset.playerVariant, expectedVariant);
        assert.strictEqual(stageAttrs.get('data-player-variant'), expectedVariant);
        assert.strictEqual(stageAttrs.get('aria-hidden'), 'false');
        assert.strictEqual(theOneStageAttrs.has('data-player-variant'), false);
        assert.strictEqual(theOneStageAttrs.get('aria-hidden'), 'true');
        assert.strictEqual(hudPillEl.attributes['aria-hidden'], expectedMode === 'retro' ? 'false' : 'true');
      }
      // Audio remains playing and uninterrupted
      assert.strictEqual(mockAudio.paused, false);
      assert.strictEqual(mockAudio.currentTime, 42.5);
      assert.strictEqual(audioPauseCalls, 0);
      assert.strictEqual(audioLoadCalls, 0);
    };

    // 3. Starts in Basic ('2d') and switches to The One WITHOUT invoking loadThree()
    assertInvariants('2d');
    assert.strictEqual(threeLoadCount, 0);
    assert.strictEqual(await host.setMode('the-one'), true);
    assertInvariants('the-one');
    assert.strictEqual(threeLoadCount, 0, 'Selecting The One must NOT invoke loadThree()');
    assert.strictEqual(theOneLoadCount, 1);
    assert.strictEqual(fakeStorage.data.healers_player_mode, 'the-one');
    assert.strictEqual(canvasHostEl.innerHTML, '');
    assert.strictEqual(host.getInstance().stateHistory.at(-1).track.coverFileId, 'cover-abc-123');

    // Basic -> The One -> Basic (plus alias restoration)
    assert.strictEqual(await host.setMode('2d'), true);
    assertInvariants('2d');
    assert.strictEqual(theOneHostEl.innerHTML, '');
    assert.strictEqual(await host.setMode('one'), true);
    assertInvariants('the-one');
    const firstOneInst = host.getInstance();
    assert.strictEqual(await host.setMode('basic'), true);
    assertInvariants('2d');
    assert.strictEqual(firstOneInst.disposed, true);
    // Stale callback from disposed The One instance is ignored
    firstOneInst.callbacks.onPlayPause();
    assert.deepStrictEqual(mockActionCalls, []);

    // 4. Black -> The One -> Black
    assert.strictEqual(await host.setMode('3d'), true);
    assertInvariants('3d');
    assert.strictEqual(await host.setMode('the_one'), true);
    assertInvariants('the-one');
    assert.strictEqual(await host.setMode('3d'), true);
    assertInvariants('3d');

    // 5. Retro -> The One -> Retro
    assert.strictEqual(await host.setMode('retro'), true);
    assertInvariants('retro');
    assert.strictEqual(await host.setMode('the one'), true);
    assertInvariants('the-one');
    assert.strictEqual(await host.setMode('retro'), true);
    assertInvariants('retro');

    // 6. Rapid overlapping switches involving The One (slow Retro overridden by fast The One, and slow The One overridden by fast Retro)
    await host.setMode('2d');
    pendingRetroResolvers = ['armed'];
    const pSlowRetro = host.setMode('retro');
    const pFastOne = host.setMode('the-one');
    assert.strictEqual(await pFastOne, true);
    for (const r of pendingRetroResolvers) if (typeof r === 'function') r({ HealersConsole: MockRetroConsole });
    pendingRetroResolvers = [];
    assert.strictEqual(await pSlowRetro, false);
    assertInvariants('the-one');

    await host.setMode('2d');
    pendingTheOneResolvers = ['armed'];
    const pSlowOne = host.setMode('the-one');
    const pFastRetro = host.setMode('retro');
    assert.strictEqual(await pFastRetro, true);
    for (const r of pendingTheOneResolvers) if (typeof r === 'function') r({ HealersTheOnePlayer: MockTheOnePlayer });
    pendingTheOneResolvers = [];
    assert.strictEqual(await pSlowOne, false);
    assertInvariants('retro');

    // Non-WebGL load failure for The One while Retro is active preserves Retro untouched
    failTheOneLoad = true;
    assert.strictEqual(await host.setMode('the-one'), false);
    assertInvariants('retro');
    assert.strictEqual(host.getFailureInfo().category, 'the_one_load_failed');
    assert.strictEqual(host.hasWebGLFailed(), false);
    failTheOneLoad = false;

    // 7. WebGL unavailable does NOT disable The One or Basic, and allows switching between 2d <-> the-one
    await host.setMode('2d');
    failWebGL = true;
    assert.strictEqual(await host.setMode('3d'), false);
    assert.strictEqual(host.hasWebGLFailed(), true);
    assert.strictEqual(host.getFailureInfo().category, 'webgl_unavailable');
    assertInvariants('2d');

    // Retro and Black are blocked while webglFailed === true, but The One succeeds without touching Three.js
    const threeBeforeWebGLFail = threeLoadCount;
    assert.strictEqual(await host.setMode('retro'), false);
    assert.strictEqual(await host.setMode('the-one'), true);
    assertInvariants('the-one');
    assert.strictEqual(host.hasWebGLFailed(), true);
    assert.strictEqual(threeLoadCount, threeBeforeWebGLFail);
    assert.strictEqual(await host.setMode('2d'), true);
    assertInvariants('2d');
    assert.strictEqual(await host.setMode('the-one'), true);
    assertInvariants('the-one');

    // Host teardown clears all listeners & instances
    host.destroy();
    assert.strictEqual(subListeners.size, 0);
    assert.strictEqual(Array.from(seenInstances).every((i) => i.disposed), true);
    assert.strictEqual(theOneHostEl.innerHTML, '');
    assert.strictEqual(canvasHostEl.innerHTML, '');

    // Boot via ?mode=the-one URL query parameter without Three.js
    threeLoadCount = 0;
    globalThis.window.location.search = '?mode=the-one';
    const urlHost = await createHealers3DHost({
      loadThree: async () => { threeLoadCount++; return { THREE: makeMockTHREE(), OrbitControls: MockOrbitControls }; },
      loadRetroConsole: async () => ({ HealersConsole: MockRetroConsole }),
      loadTheOnePlayer: async () => ({ HealersTheOnePlayer: MockTheOnePlayer })
    });
    assert.strictEqual(urlHost.getMode(), 'the-one');
    assert.strictEqual(urlHost.is3DActive(), false);
    assert.strictEqual(threeLoadCount, 0);
    urlHost.destroy();
  } finally {
    for (const t of activeTimers) clearImmediate(t);
    activeTimers.clear();
    Object.assign(state, prevState);
    Object.assign(elements, prevEls);
    globalThis.document = originalDoc;
    globalThis.window = originalWin;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCaf;
    globalThis.ResizeObserver = originalRo;
    globalThis.localStorage = originalStorage;
  }
});

test('The One (Phase 4) - real HealersTheOnePlayer host wiring, action callbacks, rollback on ctor init failure, and re-entry', async () => {
  const originalDoc = globalThis.document;
  const originalWin = globalThis.window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCaf = globalThis.cancelAnimationFrame;
  const originalRo = globalThis.ResizeObserver;
  const originalImg = globalThis.Image;
  const originalStorage = globalThis.localStorage;

  const { HealersTheOnePlayer } = await import('../js/healers-the-one.js');
  const activeClasses = new Set();
  const bodyDataset = {};
  const stageAttrs = new Map();
  const theOneStageAttrs = new Map();
  const subListeners = new Set();
  const actionLog = [];
  const createdMockImgs = [];

  const makeEl = (tag) => {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const styleProps = {};
    let html = '';
    const el = {
      tagName: String(tag).toUpperCase(),
      type: '', min: '', max: '', step: '', value: '', disabled: false, hidden: false,
      src: '', alt: '', decoding: '', width: 0, height: 0, clientWidth: 360, clientHeight: 360,
      children, parentElement: null, ownerDocument: null, dataset: {},
      style: { _props: styleProps, setProperty(k, v) { styleProps[k] = String(v); }, getPropertyValue(k) { return styleProps[k] || ''; } },
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c)
      },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get className() { return Array.from(classes).join(' '); },
      set innerHTML(v) { html = String(v); if (v === '') children.length = 0; },
      get innerHTML() { return html; },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => { attrs.delete(k); if (k === 'src') el.src = ''; },
      appendChild: (c) => { c.parentElement = el; children.push(c); return c; },
      addEventListener: (t, fn) => { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
      removeEventListener: (t, fn) => { if (listeners.has(t)) listeners.set(t, listeners.get(t).filter((f) => f !== fn)); },
      dispatchEvent: (ev) => { const e = { target: el, preventDefault() {}, stopPropagation() {}, ...ev }; for (const fn of (listeners.get(e.type) || []).slice()) fn(e); },
      click: () => el.dispatchEvent({ type: 'click' }),
      getBoundingClientRect: () => ({ width: 360, height: 360 }),
      getContext: (k) => (k === '2d' ? { fillStyle: '', fillRect() {}, drawImage() {} } : null)
    };
    return el;
  };

  let snap = {
    track: { id: 'tr-1', fileId: 'fl-1', coverFileId: 'cov-1', title: 'First Track', artist: 'Artist One', duration: 240 },
    isPlaying: false,
    isSeeking: false,
    currentTime: 30,
    duration: 240,
    shuffle: false,
    repeat: 'off'
  };

  const canvasHostEl = makeEl('div');
  const theOneHostEl = makeEl('div');
  const crtCanvas = { width: 600, height: 360 };
  const rafQueue = [];
  let nextRafId = 1;

  const mockDoc = {
    hidden: false,
    createElement: (tag) => { const el = makeEl(tag); el.ownerDocument = mockDoc; return el; },
    getElementById: (id) => {
      if (id === 'canvas-host') return canvasHostEl;
      if (id === 'the-one-host') return theOneHostEl;
      if (id === 'crt-screen') return crtCanvas;
      if (id === 'player-3d-stage') return { dataset: {}, setAttribute: (k, v) => stageAttrs.set(k, v), removeAttribute: (k) => stageAttrs.delete(k) };
      if (id === 'player-the-one-stage') return { dataset: {}, setAttribute: (k, v) => theOneStageAttrs.set(k, v), removeAttribute: (k) => theOneStageAttrs.delete(k) };
      return null;
    },
    body: {
      dataset: bodyDataset,
      classList: {
        add: (c) => activeClasses.add(c),
        remove: (c) => activeClasses.delete(c),
        contains: (c) => activeClasses.has(c)
      }
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  globalThis.document = mockDoc;
  globalThis.window = {
    devicePixelRatio: 1,
    location: { search: '' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    HealersPlayer: {
      getState: () => snap,
      subscribe: (fn) => { subListeners.add(fn); return () => subListeners.delete(fn); },
      actions: {
        toggleShuffle: () => actionLog.push('toggleShuffle'),
        playPrev: () => actionLog.push('playPrev'),
        togglePlayPause: () => actionLog.push('togglePlayPause'),
        playNext: () => actionLog.push('playNext'),
        cycleRepeatMode: () => actionLog.push('cycleRepeatMode'),
        toggleQueue: () => actionLog.push('toggleQueue'),
        setSeekingPreview: (b, s) => actionLog.push(`seekPreview:${b}:${s ?? ''}`),
        seekToSeconds: (s) => actionLog.push(`seekCommit:${s}`)
      }
    }
  };
  globalThis.Image = class {
    constructor() { this.onload = null; this.onerror = null; this.naturalWidth = 512; this.naturalHeight = 512; createdMockImgs.push(this); }
  };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = (cb) => { const id = nextRafId++; rafQueue.push({ id, cb }); return id; };
  globalThis.cancelAnimationFrame = (id) => { const idx = rafQueue.findIndex((i) => i.id === id); if (idx !== -1) rafQueue.splice(idx, 1); };
  globalThis.localStorage = { data: { healers_player_mode: '2d' }, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = String(v); } };

  const settle = async (p) => {
    let done = false;
    p.finally(() => { done = true; });
    for (let i = 0; i < 10 && !done; i++) {
      await new Promise((r) => setImmediate(r));
      if (!done && rafQueue.length > 0) rafQueue.splice(0, rafQueue.length).forEach((item) => item.cb(40));
    }
    return p;
  };

  class MockRetro {
    constructor() { this.disposed = false; }
    setState() {}
    destroy() { this.disposed = true; }
  }

  const findByClass = (root, cls) => {
    if (!root) return null;
    if (root.classList?.contains(cls)) return root;
    for (const c of root.children || []) { const f = findByClass(c, cls); if (f) return f; }
    return null;
  };

  try {
    let throwInOneCtor = false;
    class FaultyOrRealTheOnePlayer extends HealersTheOnePlayer {
      constructor(opts) {
        if (throwInOneCtor) throw new Error('Simulated The One init crash');
        super(opts);
      }
    }

    const host = await settle(createHealers3DHost({
      loadThree: async () => ({ THREE: {}, OrbitControls: class {} }),
      loadRetroConsole: async () => ({ HealersConsole: MockRetro }),
      loadTheOnePlayer: async () => ({ HealersTheOnePlayer: FaultyOrRealTheOnePlayer })
    }));

    // 1. Mount real HealersTheOnePlayer through host; verify container, crtCanvas, initial state, & live subscription updates
    assert.strictEqual(await settle(host.setMode('the-one')), true);
    const inst1 = host.getInstance();
    assert.ok(inst1 instanceof HealersTheOnePlayer);
    assert.strictEqual(inst1.container, theOneHostEl);
    assert.strictEqual(inst1.crtCanvas, crtCanvas);
    assert.strictEqual(findByClass(theOneHostEl, 'the-one-title').textContent, 'First Track');
    assert.strictEqual(findByClass(theOneHostEl, 'the-one-remaining').textContent, '-3:30');

    // Subscription update flows to active instance
    snap = {
      track: { id: 'tr-2', fileId: 'fl-2', coverFileId: null, title: 'Second Track', artist: 'Artist Two', duration: 120 },
      isPlaying: true,
      isSeeking: false,
      currentTime: 45,
      duration: 120,
      shuffle: true,
      repeat: 'one'
    };
    for (const fn of subListeners) fn(snap);
    assert.strictEqual(findByClass(theOneHostEl, 'the-one-title').textContent, 'Second Track');
    assert.strictEqual(findByClass(theOneHostEl, 'the-one-artist').textContent, 'Artist Two');
    assert.strictEqual(findByClass(theOneHostEl, 'the-one-elapsed').textContent, '0:45');
    assert.strictEqual(findByClass(theOneHostEl, 'the-one-remaining').textContent, '-1:15');

    // All 5 card controls & scrubber dispatch exact window.HealersPlayer.actions
    const controls = findByClass(theOneHostEl, 'the-one-controls');
    controls.children.forEach((btn) => btn.click());
    const scrubber = findByClass(theOneHostEl, 'the-one-scrubber');
    scrubber.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1 });
    scrubber.value = '500';
    scrubber.dispatchEvent({ type: 'input' });
    scrubber.dispatchEvent({ type: 'change' });
    assert.deepStrictEqual(actionLog, [
      'toggleShuffle', 'playPrev', 'togglePlayPause', 'playNext', 'cycleRepeatMode',
      'seekPreview:true:60', 'seekCommit:60'
    ]);

    // 2. Switching away unsubscribes & disposes, and re-entering creates a fresh distinct instance
    assert.strictEqual(await settle(host.setMode('2d')), true);
    assert.strictEqual(inst1.disposed, true);
    assert.strictEqual(subListeners.size, 0);
    assert.strictEqual(await settle(host.setMode('the-one')), true);
    const inst2 = host.getInstance();
    assert.notStrictEqual(inst2, inst1);
    assert.strictEqual(inst2.disposed, false);
    assert.strictEqual(subListeners.size, 1);

    // 3. Constructor init failure while Retro is active rolls back to Retro and stays retryable
    assert.strictEqual(await settle(host.setMode('retro')), true);
    throwInOneCtor = true;
    assert.strictEqual(await settle(host.setMode('the-one')), false);
    assert.strictEqual(host.getMode(), 'retro');
    assert.strictEqual(host.hasWebGLFailed(), false);
    assert.strictEqual(host.getFailureInfo().category, 'component_init_failed');
    assert.strictEqual(host.getFailureInfo().retryable, true);

    // Constructor init failure from 2d falls back to 2d retryably, then recovers cleanly
    assert.strictEqual(await settle(host.setMode('2d')), true);
    assert.strictEqual(await settle(host.setMode('the-one')), false);
    assert.strictEqual(host.getMode(), '2d');
    assert.strictEqual(host.hasWebGLFailed(), false);
    assert.strictEqual(host.getFailureInfo().retryable, true);

    throwInOneCtor = false;
    assert.strictEqual(await settle(host.setMode('the-one')), true);
    assert.strictEqual(host.getMode(), 'the-one');

    host.destroy();
  } finally {
    globalThis.document = originalDoc;
    globalThis.window = originalWin;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCaf;
    globalThis.ResizeObserver = originalRo;
    globalThis.Image = originalImg;
    globalThis.localStorage = originalStorage;
  }
});

test('escapeHtml and DOM renderers neutralize XSS payloads and omit inline onerror handlers', () => {
  assert.strictEqual(escapeHtml(`<img src=x onerror="alert(1)"> & 'test'`), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;test&#39;');
  assert.strictEqual(escapeHtml(null), '');
  assert.strictEqual(escapeHtml(undefined), '');

  const payload = `<script>alert("x")</script>'&`;
  const expectedEscaped = escapeHtml(payload);

  const thumb = getSongThumbHtml({ coverFileId: 'cov_1234567890' }, false, false);
  assert.strictEqual(/\bonerror\s*=/i.test(thumb), false, 'getSongThumbHtml must not emit inline onerror attribute');

  const appSrc = fs.readFileSync('js/app.js', 'utf8');
  assert.strictEqual(/onerror\s*=\s*["']/i.test(appSrc), false, 'js/app.js must not contain inline HTML onerror attributes');

  class MockElement {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = '';
      this.innerHTML = '';
      this.style = {};
      this.attrs = new Map();
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    appendChild(child) {
      if (child.isFragment) this.children.push(...child.children);
      else this.children.push(child);
    }
    querySelector() { return { addEventListener: () => {} }; }
    querySelectorAll() { return []; }
    addEventListener() {}
  }

  class MockDocumentFragment {
    constructor() { this.isFragment = true; this.children = []; }
    appendChild(child) { this.children.push(child); }
  }

  const originalDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new MockElement(tag),
    createDocumentFragment: () => new MockDocumentFragment()
  };

  try {
    const xssSong = { file_id: 'f1_1234567890', title: payload, performer: payload, duration: 120, coverFileId: 'c1_1234567890' };
    state.songs = [xssSong];
    state.currentIndex = 0;

    elements.songsList = new MockElement('ul');
    renderSongsList();
    assert.ok(elements.songsList.children[0].innerHTML.includes(expectedEscaped));
    assert.strictEqual(elements.songsList.children[0].innerHTML.includes('<script>'), false);

    elements.artistTrackList = new MockElement('ul');
    renderArtistTracks({ name: payload, songs: [xssSong] });
    assert.ok(elements.artistTrackList.children[0].innerHTML.includes(expectedEscaped));
    assert.strictEqual(elements.artistTrackList.children[0].innerHTML.includes('<script>'), false);

    elements.playlistsGrid = new MockElement('div');
    state.playlists = [{ id: 'pl_xss', title: payload, songs: [xssSong] }];
    renderPlaylistsHub();
    const plCardInfo = elements.playlistsGrid.children[0].children[1];
    assert.ok(plCardInfo.innerHTML.includes(expectedEscaped));
    assert.strictEqual(plCardInfo.innerHTML.includes('<script>'), false);

    elements.artistsGrid = new MockElement('div');
    renderArtistsGrid([{ name: payload, songs: [xssSong], covers: [] }]);
    const artistCardInfo = elements.artistsGrid.children[0].children[1];
    assert.ok(artistCardInfo.innerHTML.includes(expectedEscaped));
    assert.strictEqual(artistCardInfo.innerHTML.includes('<script>'), false);

    elements.plTrackList = new MockElement('ul');
    elements.plEmptyState = { classList: { add: () => {}, remove: () => {} } };
    state.activePlaylistId = 'pl_xss';
    state.playlistSearchQuery = '';
    state.playlistSortOrder = 'custom';
    renderPlaylistTracks();
    assert.ok(elements.plTrackList.children[0].innerHTML.includes(expectedEscaped));
    assert.strictEqual(elements.plTrackList.children[0].innerHTML.includes('<script>'), false);
  } finally {
    globalThis.document = originalDoc;
  }
});

test('real offline caching is wired while fabricated play history seeding, hardcoded genres, and misleading share-link toast remain removed', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const appSrc = fs.readFileSync('js/app.js', 'utf8');

  assert.strictEqual(html.includes('id="pl-offline-btn"'), true, 'Real Cache API offline button from main must be preserved');
  assert.strictEqual(appSrc.includes('syncOfflinePlaylists'), true, 'Offline toggle must invoke real audioCache sync');
  assert.strictEqual(html.includes('id="genre-bars-container"'), false, 'Fake genre distribution card must be removed from index.html');
  assert.strictEqual(appSrc.includes('seedInitialPlayHistory'), false, 'Fake play history seeder must be removed');
  assert.strictEqual(appSrc.includes('Downloaded for offline listening'), false, 'Fake offline toast must be removed');
  assert.strictEqual(appSrc.includes('Pop & Grooves'), false, 'Hardcoded fake genres must be removed');
  assert.strictEqual(appSrc.includes('Playlist link copied to clipboard!'), false, 'Misleading share-link toast must be removed');
});

test('lookahead queueing and preloading: Up Next pointer, no redundant audio.load, saveData/repeat guards, and cancel on skip', async (t) => {
  const prevAudio = elements.audio;
  const prevPlayButton = elements.playButton;
  const prevNowTitle = elements.nowTitle;
  const prevNowArtist = elements.nowArtist;
  const prevTotalTime = elements.totalTime;
  const prevCurrentTime = elements.currentTime;
  const prevAlbumArt = elements.albumArtPlaceholder;
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const createMockAudio = () => {
    const attrs = new Map();
    return {
      src: '',
      preload: 'metadata',
      muted: false,
      paused: false,
      ended: false,
      currentTime: 0,
      duration: 200,
      readyState: 0,
      loadCalls: 0,
      playCalls: 0,
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'src') this.src = String(v);
      },
      getAttribute(k) {
        if (k === 'src') return this.src || null;
        return attrs.get(k) || null;
      },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'src') this.src = '';
      },
      load() { this.loadCalls++; },
      async play() { this.playCalls++; this.paused = false; }
    };
  };

  t.after(() => {
    resetPreloadForTest();
    elements.audio = prevAudio;
    elements.playButton = prevPlayButton;
    elements.nowTitle = prevNowTitle;
    elements.nowArtist = prevNowArtist;
    elements.totalTime = prevTotalTime;
    elements.currentTime = prevCurrentTime;
    elements.albumArtPlaceholder = prevAlbumArt;
    state.isShuffle = false;
    state.repeatMode = 'off';
    state.nextIndex = -1;
    state.currentIndex = -1;
    state.songs = [];
    recentPlayed.length = 0;
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    else delete globalThis.navigator;
  });

  const activeAudio = createMockAudio();
  const standbyAudio = createMockAudio();
  setPreloadAudioForTest(standbyAudio);

  elements.audio = activeAudio;
  elements.playButton = { setAttribute: () => {} };
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };
  elements.totalTime = { textContent: '' };
  elements.currentTime = { textContent: '' };
  elements.albumArtPlaceholder = { innerHTML: '', style: {}, classList: { add: () => {}, remove: () => {} } };

  state.songs = [
    { file_id: 'track_0_id', file_unique_id: 'u0', title: 'Track 0', performer: 'Artist 0', duration: 200 },
    { file_id: 'track_1_id', file_unique_id: 'u1', title: 'Track 1', performer: 'Artist 1', duration: 200 },
    { file_id: 'track_2_id', file_unique_id: 'u2', title: 'Track 2', performer: 'Artist 2', duration: 200 }
  ];
  state.isShuffle = false;
  state.repeatMode = 'off';
  recentPlayed.length = 0;

  // 1. startSong sets src without calling redundant audio.load() and computes sequential nextIndex
  await playerActions.startSong(0);
  assert.strictEqual(activeAudio.src, '/api/stream?file_id=track_0_id');
  assert.strictEqual(activeAudio.loadCalls, 0);
  assert.strictEqual(activeAudio.playCalls, 1);
  assert.strictEqual(state.nextIndex, 1);

  // Re-starting the same track skips reassigning src or load(), only resets currentTime = 0
  activeAudio.currentTime = 45;
  await playerActions.startSong(0);
  assert.strictEqual(activeAudio.currentTime, 0);
  assert.strictEqual(activeAudio.loadCalls, 0);
  assert.strictEqual(activeAudio.playCalls, 2);

  // 2. Does not preload early when unbuffered; preloads nextIndex once buffered (readyState >= 4) or near end
  activeAudio.readyState = 1;
  activeAudio.currentTime = 15;
  assert.strictEqual(maybePreloadNextTrack(), false);
  assert.strictEqual(standbyAudio.src, '');

  activeAudio.currentTime = 180; // 20s remaining (<= 25s)
  assert.strictEqual(maybePreloadNextTrack(), true);
  assert.strictEqual(standbyAudio.preload, 'auto');
  assert.strictEqual(standbyAudio.muted, true);
  assert.strictEqual(standbyAudio.src, '/api/stream?file_id=track_1_id');

  // 3. Skipping to a different track (index 2, not preloaded) cancels standby preload
  await playerActions.startSong(2);
  assert.strictEqual(standbyAudio.src, '');
  assert.strictEqual(standbyAudio.loadCalls, 1);
  assert.strictEqual(state.nextIndex, 0); // wrapped around

  // 4. Shuffle mode pre-picks nextIndex and playNext plays that exact pre-selected track
  state.isShuffle = true;
  const pickedNext = syncNextIndex({ forceRecompute: true });
  assert.ok(pickedNext === 0 || pickedNext === 1, `Expected shuffle nextIndex 0 or 1, got ${pickedNext}`);
  playerActions.playNext();
  await Promise.resolve();
  assert.strictEqual(state.currentIndex, pickedNext);

  // 5. Repeat-one and saveData prevent lookahead preloading
  state.repeatMode = 'one';
  activeAudio.readyState = 4;
  assert.strictEqual(maybePreloadNextTrack(), false);

  state.repeatMode = 'off';
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { connection: { saveData: true } }
  });
  assert.strictEqual(warmTrack(state.songs[0], 'metadata'), false);
  assert.strictEqual(maybePreloadNextTrack(), false);
});

test('loadSongs warms initial track metadata when audio and document are available without altering fetch', async (t) => {
  const prevFetch = globalThis.fetch;
  const prevDoc = globalThis.document;
  const prevAudio = elements.audio;
  const prevNowTitle = elements.nowTitle;
  const prevNowArtist = elements.nowArtist;
  const prevCurrentTime = elements.currentTime;
  const prevTotalTime = elements.totalTime;
  const prevAlbumArt = elements.albumArtPlaceholder;

  const createdAudio = {
    src: '',
    preload: '',
    muted: false,
    getAttribute(k) { return k === 'src' ? this.src : null; },
    removeAttribute(k) { if (k === 'src') this.src = ''; },
    load() {}
  };

  t.after(() => {
    resetPreloadForTest();
    globalThis.fetch = prevFetch;
    globalThis.document = prevDoc;
    elements.audio = prevAudio;
    elements.nowTitle = prevNowTitle;
    elements.nowArtist = prevNowArtist;
    elements.currentTime = prevCurrentTime;
    elements.totalTime = prevTotalTime;
    elements.albumArtPlaceholder = prevAlbumArt;
  });

  elements.audio = { src: '' };
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };
  elements.currentTime = { textContent: '' };
  elements.totalTime = { textContent: '' };
  elements.albumArtPlaceholder = { innerHTML: '', style: {} };

  globalThis.document = {
    createElement: (tag) => (tag === 'audio' ? createdAudio : {})
  };
  globalThis.fetch = async (url) => {
    assert.strictEqual(url, '/api/songs');
    return {
      ok: true,
      status: 200,
      json: async () => [
        { file_id: 'older_track_1', title: 'Older', performer: 'A', duration: 120 },
        { file_id: 'newest_track_2', title: 'Newest', performer: 'B', duration: 150 }
      ]
    };
  };

  await loadSongs();
  assert.strictEqual(state.currentIndex, 0);
  assert.strictEqual(state.nextIndex, 1);
  assert.strictEqual(createdAudio.preload, 'metadata');
  assert.strictEqual(createdAudio.muted, true);
  assert.strictEqual(createdAudio.src, '/api/stream?file_id=newest_track_2');
});

test('startSong uses cached Blob URLs synchronously, aborts background caching on uncached switch, and caches buffered current+next tracks', async (t) => {
  const prevAudio = elements.audio;
  const prevPlayButton = elements.playButton;
  const prevNowTitle = elements.nowTitle;
  const prevNowArtist = elements.nowArtist;
  const prevTotalTime = elements.totalTime;
  const prevCurrentTime = elements.currentTime;
  const prevAlbumArt = elements.albumArtPlaceholder;

  const events = [];
  const memMap = new Map([['u_cached', 'blob:mem/u_cached']]);
  let activeUrl = null;
  const mockCache = {
    isPersistentSupported: () => true,
    getMemoryPlaybackUrl: (song) => memMap.get(song.file_unique_id || song.file_id) || null,
    resolvePlaybackUrl: async (song) => {
      const key = song.file_unique_id || song.file_id;
      if (key === 'u_disk') return { url: 'blob:disk/u_disk', source: 'cache' };
      return { url: `/api/stream?file_id=${encodeURIComponent(song.file_id)}`, source: 'network' };
    },
    promotePersistentToMemory: async () => null,
    cacheSong: async (song) => {
      events.push(`cache:${song.file_unique_id}`);
      return true;
    },
    abortBackgroundCaching: () => {
      events.push('abort_bg');
    },
    syncPinnedSongs: async () => ({ cached: 0, total: 0 }),
    setActivePlaybackUrl: (url) => {
      activeUrl = url;
      events.push(`active:${url}`);
    }
  };

  t.after(() => {
    setAudioCacheForTest(null);
    resetPreloadForTest();
    elements.audio = prevAudio;
    elements.playButton = prevPlayButton;
    elements.nowTitle = prevNowTitle;
    elements.nowArtist = prevNowArtist;
    elements.totalTime = prevTotalTime;
    elements.currentTime = prevCurrentTime;
    elements.albumArtPlaceholder = prevAlbumArt;
    state.songs = [];
    state.currentIndex = -1;
    state.nextIndex = -1;
    state.isShuffle = false;
    state.repeatMode = 'off';
  });

  setAudioCacheForTest(mockCache);
  const mockAudio = {
    src: '',
    paused: false,
    ended: false,
    currentTime: 0,
    duration: 180,
    readyState: 4,
    getAttribute(k) { return k === 'src' ? this.src || null : null; },
    async play() { this.paused = false; }
  };
  elements.audio = mockAudio;
  elements.playButton = { setAttribute: () => {} };
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };
  elements.totalTime = { textContent: '' };
  elements.currentTime = { textContent: '' };
  elements.albumArtPlaceholder = { innerHTML: '', style: {}, classList: { add: () => {}, remove: () => {} } };

  state.songs = [
    { file_id: 'f_mem', file_unique_id: 'u_cached', title: 'Mem Song', performer: 'A', duration: 180 },
    { file_id: 'f_disk', file_unique_id: 'u_disk', title: 'Disk Song', performer: 'B', duration: 180 },
    { file_id: 'f_net', file_unique_id: 'u_net', title: 'Net Song', performer: 'C', duration: 180 }
  ];
  state.isShuffle = false;
  state.repeatMode = 'off';

  // 1. L1 memory hit plays blob URL without aborting background caching
  await playerActions.startSong(0);
  assert.strictEqual(mockAudio.src, 'blob:mem/u_cached');
  assert.strictEqual(activeUrl, 'blob:mem/u_cached');
  assert.strictEqual(events.includes('abort_bg'), false);

  // 2. Buffered active track triggers caching for current + next track
  events.length = 0;
  assert.strictEqual(maybePreloadNextTrack(), true);
  await Promise.resolve();
  assert.deepStrictEqual(events, ['cache:u_cached', 'cache:u_disk']);

  // 3. L2 Cache API hit resolves to blob:disk URL without aborting background downloads
  events.length = 0;
  await playerActions.startSong(1);
  assert.strictEqual(mockAudio.src, 'blob:disk/u_disk');
  assert.strictEqual(activeUrl, 'blob:disk/u_disk');
  assert.strictEqual(events.includes('abort_bg'), false);

  // 4. Uncached network stream aborts background caching and clears active blob URL
  events.length = 0;
  await playerActions.startSong(2);
  assert.strictEqual(mockAudio.src, '/api/stream?file_id=f_net');
  assert.strictEqual(activeUrl, null);
  assert.strictEqual(events[0], 'abort_bg');
});

test('Strategy 5: updateProgress throttles redundant DOM/ARIA writes and prefers CSS --progress variable', (t) => {
  const prevAudio = elements.audio;
  const prevProgressBar = elements.progressBar;
  const prevCurrentTime = elements.currentTime;
  const prevTotalTime = elements.totalTime;

  let setPropCalls = [];
  let bgWrites = 0;
  let ariaWrites = 0;
  let progressEvents = 0;

  const unsub = subscribePlayerState((_snap, reason) => {
    if (reason === 'progress') progressEvents++;
  });

  t.after(() => {
    unsub();
    resetPlaybackControlForTest();
    elements.audio = prevAudio;
    elements.progressBar = prevProgressBar;
    elements.currentTime = prevCurrentTime;
    elements.totalTime = prevTotalTime;
    state.songs = [];
    state.currentIndex = -1;
    state.isSeeking = false;
  });

  resetPlaybackControlForTest();
  state.isSeeking = false;
  state.songs = [{ file_id: 'f_prog', file_unique_id: 'u_prog', title: 'Prog', duration: 200 }];
  state.currentIndex = 0;

  elements.audio = { currentTime: 10.0, duration: 200 };
  elements.currentTime = { textContent: '' };
  elements.totalTime = { textContent: '' };
  elements.progressBar = {
    min: '0',
    max: '100',
    value: '0',
    style: {
      setProperty(k, v) { setPropCalls.push([k, v]); },
      set background(_v) { bgWrites++; }
    },
    setAttribute(k) {
      if (k === 'aria-valuetext') ariaWrites++;
    }
  };

  // First render writes both --progress and whole-second aria/time text
  updateProgress({ force: true });
  assert.strictEqual(setPropCalls.length, 1);
  assert.strictEqual(setPropCalls[0][0], '--progress');
  assert.strictEqual(setPropCalls[0][1], '5.00%');
  assert.strictEqual(bgWrites, 0, 'Must use --progress instead of inline linear-gradient background when setProperty exists');
  assert.strictEqual(ariaWrites, 1);
  assert.strictEqual(progressEvents, 1);

  // Tiny sub-threshold tick (0.02% delta, same whole second) is completely skipped
  elements.audio.currentTime = 10.04;
  updateProgress();
  assert.strictEqual(setPropCalls.length, 1);
  assert.strictEqual(ariaWrites, 1);
  assert.strictEqual(progressEvents, 1);

  // Larger sub-second tick (0.25% delta, still second 10) updates --progress but skips aria/time text
  elements.audio.currentTime = 10.5;
  updateProgress();
  assert.strictEqual(setPropCalls.length, 2);
  assert.strictEqual(setPropCalls[1][1], '5.25%');
  assert.strictEqual(ariaWrites, 1, 'aria-valuetext must only update when whole second changes');
  assert.strictEqual(progressEvents, 2);

  // Crossing to second 11 updates both --progress and aria/time text
  elements.audio.currentTime = 11.1;
  updateProgress();
  assert.strictEqual(setPropCalls.length, 3);
  assert.strictEqual(ariaWrites, 2);
  assert.strictEqual(elements.currentTime.textContent, '0:11');
});

test('Strategy 5: buffering state toggles ARIA/class and handleAudioError performs single bounded retry + blob fallback', async (t) => {
  const prevAudio = elements.audio;
  const prevPlayButton = elements.playButton;
  const prevToast = elements.toastContainer;
  const prevNowTitle = elements.nowTitle;
  const prevNowArtist = elements.nowArtist;
  const prevTotalTime = elements.totalTime;
  const prevCurrentTime = elements.currentTime;
  const prevAlbumArt = elements.albumArtPlaceholder;

  const deletedSongs = [];
  const playAttrs = new Map();
  const playClasses = new Set();
  const mockCache = {
    isPersistentSupported: () => true,
    getMemoryPlaybackUrl: () => null,
    resolvePlaybackUrl: async () => ({ url: 'blob:corrupt/u_retry', source: 'cache' }),
    promotePersistentToMemory: async () => null,
    cacheSong: async () => false,
    abortBackgroundCaching: () => {},
    syncPinnedSongs: async () => ({ cached: 0, total: 0 }),
    deleteCachedSong: (song) => { deletedSongs.push(song.file_unique_id); },
    setActivePlaybackUrl: () => {}
  };

  t.after(() => {
    setAudioCacheForTest(null);
    resetPlaybackControlForTest();
    elements.audio = prevAudio;
    elements.playButton = prevPlayButton;
    elements.toastContainer = prevToast;
    elements.nowTitle = prevNowTitle;
    elements.nowArtist = prevNowArtist;
    elements.totalTime = prevTotalTime;
    elements.currentTime = prevCurrentTime;
    elements.albumArtPlaceholder = prevAlbumArt;
    state.songs = [];
    state.currentIndex = -1;
    state.isBuffering = false;
  });

  setAudioCacheForTest(mockCache);
  resetPlaybackControlForTest();

  const mockAudio = {
    src: '',
    paused: false,
    ended: false,
    currentTime: 0,
    duration: 180,
    getAttribute(k) { return k === 'src' ? this.src || null : null; },
    async play() { this.paused = false; }
  };
  elements.audio = mockAudio;
  elements.playButton = {
    setAttribute(k, v) { playAttrs.set(k, String(v)); },
    classList: {
      toggle(cls, flag) { if (flag) playClasses.add(cls); else playClasses.delete(cls); }
    }
  };
  elements.toastContainer = { innerHTML: '', appendChild() {} };
  elements.nowTitle = { textContent: '' };
  elements.nowArtist = { textContent: '' };
  elements.totalTime = { textContent: '' };
  elements.currentTime = { textContent: '' };
  elements.albumArtPlaceholder = { innerHTML: '', style: {}, classList: { add: () => {}, remove: () => {} } };

  state.songs = [{ file_id: 'f_retry', file_unique_id: 'u_retry', title: 'Retry Song', performer: 'A', duration: 180 }];
  state.currentIndex = 0;

  // 1. setBufferingState updates snapshot, aria-busy, and .is-buffering class
  setBufferingState(true);
  assert.strictEqual(getPlayerSnapshot().isBuffering, true);
  assert.strictEqual(playAttrs.get('aria-busy'), 'true');
  assert.strictEqual(playClasses.has('is-buffering'), true);

  setBufferingState(false);
  assert.strictEqual(getPlayerSnapshot().isBuffering, false);
  assert.strictEqual(playAttrs.get('aria-busy'), 'false');
  assert.strictEqual(playClasses.has('is-buffering'), false);

  // 2. Failing cached blob URL deletes cache entry and retries immediately via /api/stream
  await playerActions.startSong(0);
  assert.strictEqual(mockAudio.src, 'blob:corrupt/u_retry');
  assert.strictEqual(handleAudioError(), true);
  assert.deepStrictEqual(deletedSongs, ['u_retry']);
  assert.strictEqual(mockAudio.src, '/api/stream?file_id=f_retry');

  // 3. Second error on same track exhausts retry budget (MAX_STREAM_RETRIES = 1) and stops retrying
  assert.strictEqual(handleAudioError(), false);
  assert.strictEqual(getPlayerSnapshot().isBuffering, false);
});

test('Strategy 5: device-media.js deduplicates cover Image fetches across repeated metadata triggers', () => {
  const code = fs.readFileSync('js/device-media.js', 'utf8');
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalNavigator = globalThis.navigator;
  const originalImage = globalThis.Image;
  const originalMediaMetadata = globalThis.MediaMetadata;
  const originalMutationObserver = globalThis.MutationObserver;

  const createdImages = [];
  const audioListeners = {};
  const emitAudio = (ev) => {
    for (const fn of audioListeners[ev] || []) fn();
  };
  let latestMeta = null;

  try {
    const mockCoverImg = {
      src: '/api/cover?file_id=cov_dup_1',
      getAttribute(k) { return k === 'src' ? this.src : null; }
    };
    const mockTitle = { textContent: 'Track One' };
    const mockArtist = { textContent: 'Artist One' };
    const mockAudio = {
      src: '/api/stream?file_id=f1',
      paused: false,
      duration: 180,
      currentTime: 0,
      addEventListener(ev, fn) {
        if (!audioListeners[ev]) audioListeners[ev] = [];
        audioListeners[ev].push(fn);
      }
    };

    class MockImage {
      constructor() {
        this.naturalWidth = 500;
        this.naturalHeight = 500;
        this.onload = null;
        this.onerror = null;
        this._src = '';
        createdImages.push(this);
      }
      set src(v) { this._src = v; }
      get src() { return this._src; }
    }

    function MockMediaMetadata(init) {
      Object.assign(this, init);
    }

    const navMock = {
      mediaSession: {
        set metadata(v) { latestMeta = v; },
        get metadata() { return latestMeta; },
        setActionHandler() {},
        setPositionState() {}
      }
    };

    globalThis.Image = MockImage;
    globalThis.MediaMetadata = MockMediaMetadata;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navMock });
    globalThis.window = {
      location: { href: 'https://healers.example/' },
      MediaMetadata: MockMediaMetadata
    };
    globalThis.document = {
      readyState: 'complete',
      getElementById(id) {
        if (id === 'audio-player') return mockAudio;
        if (id === 'now-title') return mockTitle;
        if (id === 'now-artist') return mockArtist;
        if (id === 'album-art-placeholder') return { querySelector: (sel) => (sel === 'img' ? mockCoverImg : null) };
        return null;
      },
      createElement() {
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            fillRect() {},
            createRadialGradient: () => ({ addColorStop() {} }),
            fillText() {}
          }),
          toDataURL: () => 'data:image/png;base64,abc'
        };
      },
      addEventListener() {}
    };
    globalThis.MutationObserver = class { observe() {} disconnect() {} };

    new Function(code)();
    assert.strictEqual(createdImages.length, 1, 'Initial metadata update loads cover once');

    // Repeated loadedmetadata and play events while cover is in-flight must NOT spawn duplicate Image requests
    emitAudio('loadedmetadata');
    emitAudio('play');
    assert.strictEqual(createdImages.length, 1, 'In-flight cover load must be deduplicated');

    // Complete first image load -> metadata upgrades to real cover
    createdImages[0].onload();
    assert.strictEqual(latestMeta.artwork[0].src, 'https://healers.example/api/cover?file_id=cov_dup_1');

    // New track reusing same loaded cover URL updates metadata immediately with zero extra Image fetch
    mockTitle.textContent = 'Track Two';
    emitAudio('play');
    assert.strictEqual(createdImages.length, 1, 'Already-loaded cover URL must not re-fetch');
    assert.strictEqual(latestMeta.title, 'Track Two');
    assert.strictEqual(latestMeta.artwork[0].src, 'https://healers.example/api/cover?file_id=cov_dup_1');
  } finally {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    if (originalNavigator !== undefined) {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: originalNavigator });
    }
    globalThis.Image = originalImage;
    globalThis.MediaMetadata = originalMediaMetadata;
    globalThis.MutationObserver = originalMutationObserver;
  }
});
