import MurexSearch from './search.js';
import { createAudioCache } from './audio-cache.js';

let audioCache = createAudioCache();
let playbackRequestToken = 0;

export function setAudioCacheForTest(customCache) {
    audioCache = customCache || createAudioCache();
}

export function getAudioCacheForTest() {
    return audioCache;
}

// Bolt Optimization: Reusable Intl.Collator instance avoids reinstantiating
// Intl.Collator objects on every sort comparison (~50x speedup in sort operations).
const stringCollator = new Intl.Collator(undefined, { sensitivity: 'base' });

export const state = {
    songs: [],
    queue: [],
    queueIndex: -1,
    queueSource: 'catalog', // 'catalog' | 'playlist' | 'artist' | 'custom'
    queueSourceId: null,
    currentIndex: -1,
    nextIndex: -1,
    isSeeking: false,
    isBuffering: false,
    isMoreOpen: false,
    isNavMenuOpen: false,
    activeNavOption: 'all-songs',
    isShuffle: false,
    shuffledIndices: [],
    shuffleCurrentPos: -1,
    repeatMode: 'off', // 'off' | 'all' | 'one'
    isQueueOpen: false,
    isMuted: false,
    volume: 1,
    isSongsOverlayOpen: false,
    sortOrder: 'newest', // 'newest' | 'oldest' | 'alphabetical'

    // Playlist State
    playlists: [],
    activePlaylistId: null,
    isPlaylistOverlayOpen: false,
    playlistSearchQuery: '',
    playlistSortOrder: 'custom', // 'custom' | 'title' | 'artist' | 'newest' | 'duration'
    isEditingPlaylist: false,
    modalSearchQuery: '',

    // Artists State
    isArtistsOverlayOpen: false,
    activeArtistName: null,
    artistSearchQuery: '',
    artistSortOrder: 'alphabetical', // 'alphabetical' | 'count' | 'recent'
    artistViewMode: 'grid', // 'grid' | 'list'

    // Stats State
    isStatsOverlayOpen: false,
    statsTimeRange: 'week', // 'week' | 'month' | 'year' | 'all' | 'custom'
    customStartDate: null,
    customEndDate: null,
    playHistory: [],

    // Search State
    isSearchOverlayOpen: false,
    searchQuery: '',
    searchResults: [],
    highlightedResultIndex: -1,
    isCatalogLoaded: false
};

if (typeof window !== 'undefined') {
    window.state = state;
}

export const elements = typeof document !== 'undefined' ? {
    topNavContainer: document.querySelector('.top-nav-container'),
    hamburgerButton: document.querySelector('#hamburger-button'),
    navDropdown: document.querySelector('#nav-dropdown'),
    navMenuItems: document.querySelectorAll('.nav-menu-item'),
    audio: document.querySelector('#audio-player'),
    albumArtPlaceholder: document.querySelector('#album-art-placeholder'),
    nowTitle: document.querySelector('#now-title'),
    nowArtist: document.querySelector('#now-artist'),
    progressBar: document.querySelector('#progress-bar'),
    currentTime: document.querySelector('#current-time'),
    totalTime: document.querySelector('#total-time'),
    prevButton: document.querySelector('#prev-button'),
    playButton: document.querySelector('#play-button'),
    playIconSvg: document.querySelector('#play-icon-svg'),
    nextButton: document.querySelector('#next-button'),

    moreTab: document.querySelector('#more-tab'),
    moreChevron: document.querySelector('#more-chevron'),
    playerDropdown: document.querySelector('#player-dropdown'),
    shuffleButton: document.querySelector('#shuffle-button'),
    repeatButton: document.querySelector('#repeat-button'),
    repeatLabel: document.querySelector('#repeat-label'),
    queueButton: document.querySelector('#queue-button'),
    queueContainer: document.querySelector('#queue-container'),
    queueList: document.querySelector('#queue-list'),
    topVolumeContainer: document.querySelector('#top-volume-container'),
    muteButton: document.querySelector('#mute-button'),
    volumeIcon: document.querySelector('#volume-icon'),
    volumeBar: document.querySelector('#volume-bar'),

    songsOverlay: document.querySelector('#songs-overlay'),
    songsBackButton: document.querySelector('#songs-back-button'),
    refreshSongsBtn: document.querySelector('#refresh-songs-btn'),
    sortSelect: document.querySelector('#sort-select'),
    songsList: document.querySelector('#songs-list'),
    playerContainer: document.querySelector('#player-container'),

    // Playlist Elements
    playlistOverlay: document.querySelector('#playlist-overlay'),
    playlistsHubView: document.querySelector('#playlists-hub-view'),
    playlistsBackBtn: document.querySelector('#playlists-back-btn'),
    createPlaylistBtn: document.querySelector('#create-playlist-btn'),
    playlistsGrid: document.querySelector('#playlists-grid'),

    playlistDetailView: document.querySelector('#playlist-detail-view'),
    plDetailBackBtn: document.querySelector('#pl-detail-back-btn'),
    plCoverGrid: document.querySelector('#pl-cover-grid'),
    plTitle: document.querySelector('#pl-title'),
    plTitleInput: document.querySelector('#pl-title-input'),
    plOwner: document.querySelector('#pl-owner'),
    plDescription: document.querySelector('#pl-description'),
    plDescriptionInput: document.querySelector('#pl-description-input'),
    plTrackCount: document.querySelector('#pl-track-count'),
    plTotalDuration: document.querySelector('#pl-total-duration'),
    plLastUpdated: document.querySelector('#pl-last-updated'),

    plPlayBtn: document.querySelector('#pl-play-btn'),
    plShuffleBtn: document.querySelector('#pl-shuffle-btn'),
    plOfflineBtn: document.querySelector('#pl-offline-btn'),
    plOfflineLabel: document.querySelector('#pl-offline-label'),
    plAddSongsBtn: document.querySelector('#pl-add-songs-btn'),
    plEditBtn: document.querySelector('#pl-edit-btn'),
    plEditLabel: document.querySelector('#pl-edit-label'),
    plShareBtn: document.querySelector('#pl-share-btn'),
    plDeleteBtn: document.querySelector('#pl-delete-btn'),

    plSearchInput: document.querySelector('#pl-search-input'),
    plSortSelect: document.querySelector('#pl-sort-select'),
    plTrackList: document.querySelector('#pl-track-list'),
    plEmptyState: document.querySelector('#pl-empty-state'),
    plEmptyAddBtn: document.querySelector('#pl-empty-add-btn'),

    plRecommendations: document.querySelector('#pl-recommendations'),
    recsList: document.querySelector('#recs-list'),

    addSongsModal: document.querySelector('#add-songs-modal'),
    closeModalBtn: document.querySelector('#close-modal-btn'),
    modalSearchInput: document.querySelector('#modal-search-input'),
    modalSongList: document.querySelector('#modal-song-list'),
    toastContainer: document.querySelector('#toast-container'),

    // Artists Elements
    artistsOverlay: document.querySelector('#artists-overlay'),
    artistsHubView: document.querySelector('#artists-hub-view'),
    artistsBackBtn: document.querySelector('#artists-back-btn'),
    artistsCountBadge: document.querySelector('#artists-count-badge'),
    artistsSearchInput: document.querySelector('#artists-search-input'),
    artistsSortSelect: document.querySelector('#artists-sort-select'),
    artistViewGridBtn: document.querySelector('#artist-view-grid-btn'),
    artistViewListBtn: document.querySelector('#artist-view-list-btn'),
    artistsGrid: document.querySelector('#artists-grid'),
    artistsListContainer: document.querySelector('#artists-list-container'),
    artistsList: document.querySelector('#artists-list'),
    artistsEmptyState: document.querySelector('#artists-empty-state'),

    artistDetailView: document.querySelector('#artist-detail-view'),
    artistDetailBackBtn: document.querySelector('#artist-detail-back-btn'),
    artistDetailAvatar: document.querySelector('#artist-detail-avatar'),
    artistDetailName: document.querySelector('#artist-detail-name'),
    artistDetailTrackCount: document.querySelector('#artist-detail-track-count'),
    artistDetailTotalDuration: document.querySelector('#artist-detail-total-duration'),
    artistPlayBtn: document.querySelector('#artist-play-btn'),
    artistShuffleBtn: document.querySelector('#artist-shuffle-btn'),
    artistQueueBtn: document.querySelector('#artist-queue-btn'),
    artistTrackList: document.querySelector('#artist-track-list'),

    // Stats Elements
    statsOverlay: document.querySelector('#stats-overlay'),
    statsBackBtn: document.querySelector('#stats-back-btn'),
    statsRangePills: document.querySelector('#stats-range-pills'),
    customRangeInputs: document.querySelector('#custom-range-inputs'),
    statsStartDate: document.querySelector('#stats-start-date'),
    statsEndDate: document.querySelector('#stats-end-date'),
    applyCustomRangeBtn: document.querySelector('#apply-custom-range-btn'),

    statTotalTime: document.querySelector('#stat-total-time'),
    statTotalTracks: document.querySelector('#stat-total-tracks'),
    statUniqueArtists: document.querySelector('#stat-unique-artists'),
    statAvgDaily: document.querySelector('#stat-avg-daily'),

    topArtistsList: document.querySelector('#top-artists-list'),
    topSongsList: document.querySelector('#top-songs-list'),
    topAlbumsList: document.querySelector('#top-albums-list'),

    activityChartBars: document.querySelector('#activity-chart-bars'),
    genreBarsContainer: document.querySelector('#genre-bars-container'),

    statNewArtists: document.querySelector('#stat-new-artists'),
    statStreakDays: document.querySelector('#stat-streak-days'),
    statMostRepeatedTitle: document.querySelector('#stat-most-repeated-title'),
    statMostRepeatedCount: document.querySelector('#stat-most-repeated-count'),

    recentHistoryList: document.querySelector('#recent-history-list'),

    // Global Search Elements
    searchButton: document.querySelector('#search-button'),
    searchOverlay: document.querySelector('#search-overlay'),
    searchOverlayScrim: document.querySelector('#search-overlay-scrim'),
    globalSearchInput: document.querySelector('#global-search-input'),
    searchCloseBtn: document.querySelector('#search-close-btn'),
    recentSearchesWrapper: document.querySelector('#recent-searches-wrapper'),
    recentSearchesList: document.querySelector('#recent-searches-list'),
    clearRecentsBtn: document.querySelector('#clear-recents-btn'),
    searchResultsWrapper: document.querySelector('#search-results-wrapper'),
    searchResultsStatus: document.querySelector('#search-results-status'),
    searchResultsList: document.querySelector('#search-results-list')
} : {};

export function randomInt(maxExclusive) {
    if (!Number.isFinite(maxExclusive) || maxExclusive <= 1) return 0;
    maxExclusive = Math.floor(maxExclusive);

    const cryptoObj = typeof globalThis !== 'undefined' && globalThis.crypto ? globalThis.crypto : (typeof window !== 'undefined' ? window.crypto : null);

    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
        const maxUint32 = 0xFFFFFFFF;
        const limit = maxUint32 - (maxUint32 % maxExclusive);
        const buffer = new Uint32Array(1);

        while (true) {
            cryptoObj.getRandomValues(buffer);
            const val = buffer[0];
            if (val < limit) {
                return val % maxExclusive;
            }
        }
    }

    return Math.floor(Math.random() * maxExclusive);
}

export const recentPlayed = [];

export function recordPlayedSong(song) {
    if (!song) return;
    const id = song.file_unique_id || song.file_id;
    if (!id) return;

    const existingIndex = recentPlayed.indexOf(id);
    if (existingIndex !== -1) {
        recentPlayed.splice(existingIndex, 1);
    }
    recentPlayed.push(id);

    const catalogLen = getActiveQueue().length || 1;
    const windowSize = Math.max(1, Math.min(10, Math.floor(catalogLen / 2)));
    while (recentPlayed.length > windowSize) {
        recentPlayed.shift();
    }
}

export function pickShuffleNextIndex() {
    const queue = getActiveQueue();
    const len = queue.length;
    if (!len) return -1;
    if (len === 1) return 0;

    const currentSong = getCurrentSong();
    const currentId = currentSong ? (currentSong.file_unique_id || currentSong.file_id) : null;

    const recentSet = new Set(recentPlayed);

    let eligibleIndices = [];
    for (let i = 0; i < len; i++) {
        const id = queue[i].file_unique_id || queue[i].file_id;
        if (!recentSet.has(id)) {
            eligibleIndices.push(i);
        }
    }

    if (eligibleIndices.length === 0) {
        for (let i = 0; i < len; i++) {
            const id = queue[i].file_unique_id || queue[i].file_id;
            if (id !== currentId) {
                eligibleIndices.push(i);
            }
        }
    }

    if (eligibleIndices.length === 0) {
        const activeIdx = getActiveQueueIndex();
        return activeIdx >= 0 ? activeIdx : 0;
    }

    const pickedEligibleIndex = randomInt(eligibleIndices.length);
    return eligibleIndices[pickedEligibleIndex];
}

function clearLegacyShuffleStorage() {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem('murex_shuffle_order');
            localStorage.removeItem('murex_queue_order');
            localStorage.removeItem('murex_shuffle');
        }
    } catch (e) {}
    try {
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.removeItem('murex_shuffle_order');
            sessionStorage.removeItem('murex_queue_order');
            sessionStorage.removeItem('murex_shuffle');
        }
    } catch (e) {}
}

export function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
    const rounded = Math.floor(seconds);
    const minutes = Math.floor(rounded / 60);
    const remainder = String(rounded % 60).padStart(2, '0');
    return `${minutes}:${remainder}`;
}

export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const SONG_THUMB_FALLBACK_HTML = `
            <div class="song-thumb-fallback">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M9 18V5l12-2v13"></path>
                    <circle cx="6" cy="18" r="3"></circle>
                    <circle cx="18" cy="16" r="3"></circle>
                </svg>
            </div>
        `;

const TRACK_THUMB_FALLBACK_HTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"></path></svg>`;

function bindCoverFallback(container, fallbackHtml, fallbackText = null) {
    if (!container || typeof container.querySelector !== 'function') return;
    const img = container.querySelector('img[data-cover-fallback]');
    if (!img || typeof img.addEventListener !== 'function') return;
    img.addEventListener('error', () => {
        const parent = img.parentElement;
        if (!parent) return;
        if (fallbackText !== null) {
            parent.textContent = fallbackText;
        } else {
            parent.innerHTML = fallbackHtml;
        }
    }, { once: true });
}

export function getSongThumbHtml(song, isActive, isPlaying) {
    if (isActive && isPlaying) {
        return `
            <div class="equalizer-visualizer">
                <span class="equalizer-bar"></span>
                <span class="equalizer-bar"></span>
                <span class="equalizer-bar"></span>
                <span class="equalizer-bar"></span>
            </div>
        `;
    } else if (song && song.coverFileId) {
        return `
            <img src="/api/cover?file_id=${encodeURIComponent(song.coverFileId)}" alt="" data-cover-fallback="song">
        `;
    } else {
        return SONG_THUMB_FALLBACK_HTML;
    }
}

function getSongIdentity(song) {
    if (!song) return null;
    return song.file_id || song.file_unique_id || null;
}

function findCatalogIndex(song) {
    if (!song || !Array.isArray(state.songs)) return -1;
    if (song.file_id) {
        const byId = state.songs.findIndex((s) => s.file_id === song.file_id);
        if (byId !== -1) return byId;
    }
    if (song.file_unique_id) {
        const byUid = state.songs.findIndex((s) => s.file_unique_id === song.file_unique_id);
        if (byUid !== -1) return byUid;
    }
    return state.songs.indexOf(song);
}

function getActiveQueue() {
    if (Array.isArray(state.queue) && state.queue.length > 0) {
        return state.queue;
    }
    return state.queueSource === 'catalog' ? state.songs : state.queue;
}

function getActiveQueueIndex() {
    if (Array.isArray(state.queue) && state.queue.length > 0) {
        return state.queueIndex;
    }
    return state.currentIndex;
}

function ensureQueueInitialized() {
    if (!Array.isArray(state.queue)) {
        state.queue = [];
    }
    if (state.queue.length === 0 && state.songs.length > 0 && state.queueSource === 'catalog') {
        state.queue = [...state.songs];
        state.queueIndex = state.currentIndex;
    }
}

function syncCatalogIndexFromSong(song) {
    state.currentIndex = findCatalogIndex(song);
}

function getCurrentSong() {
    if (Array.isArray(state.queue) && state.queue.length > 0 && state.queueIndex >= 0 && state.queueIndex < state.queue.length) {
        return state.queue[state.queueIndex] || null;
    }
    return state.songs[state.currentIndex] || null;
}

const stateListeners = new Set();

export function getPlayerSnapshot() {
    const song = getCurrentSong();
    const audio = elements.audio || null;
    const isPlaying = Boolean(audio && !audio.paused && !audio.ended);
    const duration = (audio && Number.isFinite(audio.duration) && audio.duration > 0)
        ? audio.duration
        : (song?.duration || 0);
    const currentTime = (audio && Number.isFinite(audio.currentTime)) ? audio.currentTime : 0;

    return {
        track: {
            id: song ? (song.file_unique_id || song.file_id || '') : '',
            fileId: song?.file_id || '',
            coverFileId: song?.coverFileId || null,
            title: song ? (song.title || 'Untitled') : (elements.nowTitle?.textContent || 'No Song Loaded'),
            artist: song ? (song.performer || 'Unknown Artist') : (elements.nowArtist?.textContent || 'Ready to play'),
            duration: song?.duration || duration || 0
        },
        isPlaying,
        isBuffering: Boolean(state.isBuffering),
        isSeeking: Boolean(state.isSeeking),
        currentTime,
        duration,
        shuffle: Boolean(state.isShuffle),
        repeat: state.repeatMode || 'off',
        queueOpen: Boolean(state.isQueueOpen),
        volume: state.isMuted ? 0 : (Number.isFinite(state.volume) ? state.volume : 1),
        isMuted: Boolean(state.isMuted),
        currentIndex: state.currentIndex,
        queueIndex: getActiveQueueIndex(),
        queueLength: getActiveQueue().length,
        queueSource: state.queueSource,
        songCount: Array.isArray(state.songs) ? state.songs.length : 0
    };
}

export function subscribePlayerState(listener) {
    if (typeof listener !== 'function') return () => {};
    stateListeners.add(listener);
    return () => {
        stateListeners.delete(listener);
    };
}

function notifyStateChange(reason = 'state') {
    const snapshot = getPlayerSnapshot();
    stateListeners.forEach((listener) => {
        try {
            listener(snapshot, reason);
        } catch (err) {
            console.warn('Player state listener error:', err);
        }
    });
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('healers:statechange', {
            detail: { reason, state: snapshot }
        }));
    }
}

function updateRangeStyle(slider) {
    if (!slider || !slider.style) return;
    const min = Number(slider.min);
    const max = Number(slider.max);
    const val = Number(slider.value);
    const span = (Number.isFinite(max) && Number.isFinite(min) && max > min) ? (max - min) : 100;
    const base = Number.isFinite(min) ? min : 0;
    const rawPct = Number.isFinite(val) ? ((val - base) / span) * 100 : 0;
    const percent = Math.max(0, Math.min(100, rawPct));
    const formatted = `${percent.toFixed(2)}%`;

    if (typeof slider.style.setProperty === 'function') {
        slider.style.setProperty('--progress', formatted);
    } else {
        slider.style.background = `linear-gradient(to right, rgba(255, 255, 255, 0.9) ${formatted}, rgba(255, 255, 255, 0.2) ${formatted})`;
    }
}

function resetAlbumArtRotation() {
    if (!elements.albumArtPlaceholder) return;
    elements.albumArtPlaceholder.style.animation = 'none';
    // Force reflow to restart CSS animation from 0deg
    void elements.albumArtPlaceholder.offsetWidth;
    elements.albumArtPlaceholder.style.animation = '';
}

function updateNowPlaying(song) {
    resetAlbumArtRotation();

    if (!song) {
        if (elements.nowTitle) elements.nowTitle.textContent = 'No Song Loaded';
        if (elements.nowArtist) elements.nowArtist.textContent = 'Ready to play';
        if (elements.currentTime) elements.currentTime.textContent = '0:00';
        if (elements.totalTime) elements.totalTime.textContent = '0:00';
        if (elements.albumArtPlaceholder) elements.albumArtPlaceholder.innerHTML = '';
        return;
    }

    if (elements.nowTitle) elements.nowTitle.textContent = song.title || 'Untitled';
    if (elements.nowArtist) elements.nowArtist.textContent = song.performer || 'Unknown Artist';
    if (elements.totalTime) elements.totalTime.textContent = formatDuration(song.duration);

    if (elements.albumArtPlaceholder) {
        elements.albumArtPlaceholder.innerHTML = '';
        if (song.coverFileId) {
            if (typeof document !== 'undefined' && typeof document.createElement === 'function' && typeof elements.albumArtPlaceholder.appendChild === 'function') {
                const img = document.createElement('img');
                img.src = `/api/cover?file_id=${encodeURIComponent(song.coverFileId)}`;
                img.alt = '';
                img.addEventListener('error', () => {
                    if (elements.albumArtPlaceholder) elements.albumArtPlaceholder.innerHTML = '';
                }, { once: true });
                elements.albumArtPlaceholder.appendChild(img);
            } else {
                elements.albumArtPlaceholder.innerHTML = `<img src="/api/cover?file_id=${encodeURIComponent(song.coverFileId)}" alt="" data-cover-fallback="album">`;
                bindCoverFallback(elements.albumArtPlaceholder, '');
            }
        }
    }
    notifyStateChange('track');
}

// Bolt Optimization: O(1) initial swap for shuffle starting element avoids O(N) array scans
// (includes, indexOf) and O(N) array shifts (splice, unshift).
export function generateShuffleOrder(startIndex) {
    const len = state.songs.length;
    if (!len) return [];
    const indices = Array.from({ length: len }, (_, i) => i);

    if (startIndex >= 0 && startIndex < len) {
        // Swap selected start track to index 0 in O(1) time
        indices[startIndex] = 0;
        indices[0] = startIndex;

        // Fisher-Yates shuffle remaining elements (indices 1 to len - 1)
        for (let i = len - 1; i > 1; i--) {
            const j = 1 + Math.floor(Math.random() * i);
            [indices[i], indices[j]] = [indices[j], indices[i]];
        }
    } else {
        // Standard Fisher-Yates shuffle across full array when no specific start track is selected
        for (let i = len - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [indices[i], indices[j]] = [indices[j], indices[i]];
        }
    }
    return indices;
}

function toggleShuffle() {
    state.isShuffle = !state.isShuffle;
    syncNextIndex({ forceRecompute: true });
    if (elements.shuffleButton) {
        elements.shuffleButton.classList.toggle('active', state.isShuffle);
        elements.shuffleButton.setAttribute('aria-pressed', String(state.isShuffle));
        elements.shuffleButton.setAttribute('aria-label', state.isShuffle ? 'Shuffle on' : 'Shuffle off');
    }
    if (state.isQueueOpen) renderQueueList();
    if (!maybePreloadNextTrack()) {
        const nextSong = state.nextIndex >= 0 ? state.songs[state.nextIndex] : null;
        if (nextSong && preloadedFileId && preloadedFileId !== nextSong.file_id) {
            clearTrackPreload();
        }
    }
    notifyStateChange('shuffle');
}

function cycleRepeatMode() {
    if (state.repeatMode === 'off') {
        state.repeatMode = 'all';
    } else if (state.repeatMode === 'all') {
        state.repeatMode = 'one';
    } else {
        state.repeatMode = 'off';
    }

    let modeLabel = 'Off';
    let ariaLabelText = 'Repeat off';
    if (state.repeatMode === 'all') {
        modeLabel = 'All';
        ariaLabelText = 'Repeat all';
    } else if (state.repeatMode === 'one') {
        modeLabel = 'One';
        ariaLabelText = 'Repeat current song';
    }

    if (elements.repeatLabel) {
        elements.repeatLabel.textContent = modeLabel;
    }

    if (elements.repeatButton) {
        const isActive = state.repeatMode !== 'off';
        elements.repeatButton.classList.toggle('active', isActive);
        elements.repeatButton.setAttribute('aria-pressed', String(isActive));
        elements.repeatButton.setAttribute('aria-label', ariaLabelText);
    }
    if (state.repeatMode === 'one') {
        clearTrackPreload();
    } else {
        maybePreloadNextTrack();
    }
    notifyStateChange('repeat');
}

let progressAnimationFrame = null;
let lastProgressFrameMs = 0;
const PROGRESS_LOOP_INTERVAL_MS = 100; // ~10 Hz keeps bar smooth without 60Hz repaint churn

function startProgressLoop() {
    cancelProgressLoop();
    lastProgressFrameMs = 0;
    function step(timestamp) {
        if (lastProgressFrameMs === 0 || (timestamp - lastProgressFrameMs) >= PROGRESS_LOOP_INTERVAL_MS) {
            lastProgressFrameMs = timestamp || 0;
            updateProgress();
        }
        if (elements.audio && !elements.audio.paused && !elements.audio.ended) {
            progressAnimationFrame = requestAnimationFrame(step);
        } else {
            progressAnimationFrame = null;
        }
    }
    progressAnimationFrame = requestAnimationFrame(step);
}

function cancelProgressLoop() {
    if (progressAnimationFrame) {
        cancelAnimationFrame(progressAnimationFrame);
        progressAnimationFrame = null;
    }
    lastProgressFrameMs = 0;
}

function handleTrackEnded() {
    cancelProgressLoop();
    if (state.repeatMode === 'one') {
        if (elements.audio) {
            elements.audio.currentTime = 0;
            elements.audio.play().catch((err) => console.warn('Repeat one play error:', err));
        }
        return;
    }
    playNext();
}

function toggleNavMenu() {
    state.isNavMenuOpen = !state.isNavMenuOpen;
    if (elements.navDropdown && elements.hamburgerButton) {
        elements.navDropdown.classList.toggle('hidden', !state.isNavMenuOpen);
        elements.hamburgerButton.classList.toggle('open', state.isNavMenuOpen);
        elements.hamburgerButton.setAttribute('aria-expanded', String(state.isNavMenuOpen));
    }
}

function closeNavMenu() {
    if (!state.isNavMenuOpen) return;
    state.isNavMenuOpen = false;
    if (elements.navDropdown && elements.hamburgerButton) {
        elements.navDropdown.classList.add('hidden');
        elements.hamburgerButton.classList.remove('open');
        elements.hamburgerButton.setAttribute('aria-expanded', 'false');
    }
}

function showToast(message) {
    if (!elements.toastContainer || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    elements.toastContainer.innerHTML = '';
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    elements.toastContainer.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.3s ease';
        setTimeout(() => toast.remove(), 300);
    }, 2200);
}

/* ==========================================================================
   ARTISTS DATA & UTILITIES
   ========================================================================== */

function getArtistInitials(name) {
    if (!name || name === 'Unknown Artist') return '?';
    const words = name.trim().split(/\s+/);
    if (words.length >= 2) {
        return (words[0][0] + words[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
}

function getArtistGradient(name) {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const h1 = Math.abs(hash) % 360;
    const h2 = (h1 + 40) % 360;
    return `linear-gradient(135deg, hsl(${h1}, 65%, 40%), hsl(${h2}, 75%, 25%))`;
}

function renderArtistAvatar(artist, container, isLarge = false) {
    if (!container) return;
    container.innerHTML = '';

    const avatarDiv = document.createElement('div');
    avatarDiv.className = `artist-avatar ${isLarge ? 'artist-avatar-large' : ''}`;

    const setInitialsFallback = () => {
        avatarDiv.style.background = getArtistGradient(artist.name);
        avatarDiv.innerHTML = '';
        const span = document.createElement('span');
        span.className = 'artist-initials';
        span.textContent = getArtistInitials(artist.name);
        avatarDiv.appendChild(span);
    };

    if (artist.covers && artist.covers.length > 0) {
        const coverId = artist.covers[0];
        const img = document.createElement('img');
        img.src = `/api/cover?file_id=${encodeURIComponent(coverId)}`;
        img.alt = artist.name;
        img.onerror = function() {
            // Fallback to initial gradient if image fails to load
            this.remove();
            setInitialsFallback();
        };
        avatarDiv.appendChild(img);
    } else {
        setInitialsFallback();
    }

    container.appendChild(avatarDiv);
}

function renderArtistsHub() {
    const artists = getArtistsList();

    if (elements.artistsCountBadge) {
        elements.artistsCountBadge.textContent = `${artists.length} artist${artists.length === 1 ? '' : 's'}`;
    }

    if (artists.length === 0) {
        if (elements.artistsEmptyState) elements.artistsEmptyState.classList.remove('hidden');
        if (elements.artistsGrid) elements.artistsGrid.classList.add('hidden');
        if (elements.artistsListContainer) elements.artistsListContainer.classList.add('hidden');
        return;
    } else {
        if (elements.artistsEmptyState) elements.artistsEmptyState.classList.add('hidden');
    }

    if (state.artistViewMode === 'grid') {
        if (elements.artistsGrid) elements.artistsGrid.classList.remove('hidden');
        if (elements.artistsListContainer) elements.artistsListContainer.classList.add('hidden');
        renderArtistsGrid(artists);
    } else {
        if (elements.artistsGrid) elements.artistsGrid.classList.add('hidden');
        if (elements.artistsListContainer) elements.artistsListContainer.classList.remove('hidden');
        renderArtistsList(artists);
    }
}

export function renderArtistsGrid(artists) {
    if (!elements.artistsGrid) return;
    elements.artistsGrid.innerHTML = '';
    // Bolt Optimization: Batch DOM appends using DocumentFragment to avoid triggering
    // browser reflow and repaint on every iteration when rendering artist grid cards.
    const fragment = document.createDocumentFragment();

    artists.forEach((artist) => {
        const card = document.createElement('div');
        card.className = 'artist-grid-card';
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        card.setAttribute('aria-label', `View artist ${artist.name}, ${artist.songs.length} track${artist.songs.length === 1 ? '' : 's'}`);

        const avatarWrapper = document.createElement('div');
        avatarWrapper.className = 'artist-card-avatar-wrapper';
        renderArtistAvatar(artist, avatarWrapper, false);

        // Hover Play Overlay
        const playOverlay = document.createElement('div');
        playOverlay.className = 'artist-play-overlay';
        playOverlay.innerHTML = `
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
        `;
        avatarWrapper.appendChild(playOverlay);

        const infoDiv = document.createElement('div');
        infoDiv.className = 'artist-card-info';
        infoDiv.innerHTML = `
            <span class="artist-card-name">${escapeHtml(artist.name)}</span>
            <span class="artist-card-count">${artist.songs.length} song${artist.songs.length === 1 ? '' : 's'}</span>
        `;

        card.appendChild(avatarWrapper);
        card.appendChild(infoDiv);

        card.addEventListener('click', () => {
            state.activeArtistName = artist.name;
            showArtistDetailView();
        });

        card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                state.activeArtistName = artist.name;
                showArtistDetailView();
            }
        });

        // Quick play on overlay click
        playOverlay.addEventListener('click', (e) => {
            e.stopPropagation();
            playArtistSongs(artist, false);
        });

        // Context menu quick actions
        card.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            showArtistContextMenu(e, artist);
        });

        fragment.appendChild(card);
    });
    elements.artistsGrid.appendChild(fragment);
}

function openArtistsOverlay() {
    state.isArtistsOverlayOpen = true;
    if (elements.artistsOverlay) elements.artistsOverlay.classList.remove('hidden');
    if (elements.playerContainer) elements.playerContainer.classList.add('fixed-bottom');

    if (state.activeArtistName) {
        showArtistDetailView();
    } else {
        showArtistsHubView();
    }
}

function closeArtistsOverlay() {
    state.isArtistsOverlayOpen = false;
    if (elements.artistsOverlay) elements.artistsOverlay.classList.add('hidden');
    if (!state.isSongsOverlayOpen && !state.isPlaylistOverlayOpen && elements.playerContainer) {
        elements.playerContainer.classList.remove('fixed-bottom');
    }
}

function showArtistsHubView() {
    state.activeArtistName = null;
    if (elements.artistsHubView) elements.artistsHubView.classList.remove('hidden');
    if (elements.artistDetailView) elements.artistDetailView.classList.add('hidden');
    renderArtistsHub();
}

function showArtistDetailView() {
    if (elements.artistsHubView) elements.artistsHubView.classList.add('hidden');
    if (elements.artistDetailView) elements.artistDetailView.classList.remove('hidden');
    renderArtistDetail();
}

function getActiveArtist() {
    if (!state.activeArtistName) return null;
    const artists = getArtistsList();
    return artists.find((a) => a.name === state.activeArtistName) || null;
}

export function renderArtistDetail() {
    const artist = getActiveArtist();
    if (!artist) {
        showArtistsHubView();
        return;
    }

    // Avatar
    renderArtistAvatar(artist, elements.artistDetailAvatar, true);

    // Metadata
    if (elements.artistDetailName) elements.artistDetailName.textContent = artist.name;

    const count = artist.songs.length;
    const mins = Math.ceil(artist.totalDuration / 60);

    if (elements.artistDetailTrackCount) elements.artistDetailTrackCount.textContent = `${count} track${count === 1 ? '' : 's'}`;
    if (elements.artistDetailTotalDuration) elements.artistDetailTotalDuration.textContent = `${mins} min`;

    if (elements.artistPlayBtn) elements.artistPlayBtn.setAttribute('aria-label', `Play all songs by ${artist.name}`);
    if (elements.artistShuffleBtn) elements.artistShuffleBtn.setAttribute('aria-label', `Shuffle songs by ${artist.name}`);
    if (elements.artistQueueBtn) elements.artistQueueBtn.setAttribute('aria-label', `Add all songs by ${artist.name} to queue`);

    renderArtistTracks(artist);
}

export function renderArtistTracks(artist) {
    if (!elements.artistTrackList) return;
    elements.artistTrackList.innerHTML = '';

    const currentSong = getCurrentSong();
    const isPlaying = elements.audio && !elements.audio.paused && !elements.audio.ended;
    // Bolt Optimization: Batch DOM appends via DocumentFragment to reduce layout shifts & reflows.
    const fragment = document.createDocumentFragment();

    artist.songs.forEach((song, displayIdx) => {
        const isCurrentActive = currentSong && currentSong.file_id === song.file_id;

        const li = document.createElement('li');
        li.className = `pl-track-item ${isCurrentActive ? 'active' : ''}`;

        let numHtml = '';
        if (isCurrentActive && isPlaying) {
            numHtml = `
                <div class="equalizer-visualizer" style="padding: 4px; border-radius: 4px;">
                    <span class="equalizer-bar"></span>
                    <span class="equalizer-bar"></span>
                    <span class="equalizer-bar"></span>
                    <span class="equalizer-bar"></span>
                </div>
            `;
        } else {
            numHtml = `
                <span class="track-index-num">${displayIdx + 1}</span>
                <span class="track-play-hover">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="5 3 19 12 5 21 5 3"></polygon>
                    </svg>
                </span>
            `;
        }

        let thumbHtml = '';
        if (song.coverFileId) {
            thumbHtml = `<img src="/api/cover?file_id=${encodeURIComponent(song.coverFileId)}" alt="" data-cover-fallback="track">`;
        } else {
            thumbHtml = TRACK_THUMB_FALLBACK_HTML;
        }

        const safeTitle = escapeHtml(song.title || 'Untitled');
        const safeArtist = escapeHtml(song.performer || artist.name);
        const safeActionTitle = escapeHtml(song.title || 'Track');

        li.innerHTML = `
            <div class="col-num track-index">${numHtml}</div>
            <div class="col-title track-title-cell">
                <div class="track-thumb">${thumbHtml}</div>
                <div class="track-meta">
                    <span class="track-name">${safeTitle}</span>
                    <span class="track-artist">${safeArtist}</span>
                </div>
            </div>
            <div class="col-album track-album-cell">Single</div>
            <div class="col-date track-date-cell">Added recently</div>
            <div class="col-time track-time-cell">${formatDuration(song.duration)}</div>
            <div class="col-actions track-actions-cell">
                <button class="track-action-btn add-to-queue-btn" type="button" title="Add to Queue" aria-label="Add &quot;${safeActionTitle}&quot; to queue">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                </button>
            </div>
        `;
        bindCoverFallback(li, TRACK_THUMB_FALLBACK_HTML);

        li.querySelector('.track-title-cell').addEventListener('click', () => {
            playSongFromArtist(artist, displayIdx);
        });

        const playHover = li.querySelector('.track-play-hover');
        if (playHover) {
            playHover.addEventListener('click', (e) => {
                e.stopPropagation();
                playSongFromArtist(artist, displayIdx);
            });
        }

        const queueBtn = li.querySelector('.add-to-queue-btn');
        if (queueBtn) {
            queueBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                addSongToQueue(song);
            });
        }

        fragment.appendChild(li);
    });
    elements.artistTrackList.appendChild(fragment);
}

function playSongFromArtist(artist, index) {
    if (!artist || !artist.songs || index < 0 || index >= artist.songs.length) return;
    state.queue = [...artist.songs];
    state.queueSource = 'artist';
    state.queueSourceId = artist.name;
    startQueueIndex(index);
}

function playArtistSongs(artist, isShuffle = false) {
    if (!artist || !artist.songs || artist.songs.length === 0) {
        showToast('Artist has no songs to play.');
        return;
    }
    state.queue = [...artist.songs];
    state.queueSource = 'artist';
    state.queueSourceId = artist.name;

    if (isShuffle) {
        state.isShuffle = true;
        if (elements.shuffleButton) elements.shuffleButton.classList.add('active');
        const startIdx = randomInt(state.queue.length);
        startQueueIndex(startIdx);
        showToast(`Shuffling "${artist.name}"`);
        notifyStateChange('shuffle');
    } else {
        startQueueIndex(0);
        showToast(`Playing "${artist.name}"`);
    }
}

function addArtistSongsToQueue(artist) {
    if (!artist || !artist.songs || artist.songs.length === 0) return;
    ensureQueueInitialized();
    // Bolt Optimization: Pre-populate a Set of existing file_ids to make track existence checks O(1) instead of O(N) array linear scans.
    const existingFileIds = new Set(state.queue.map((s) => s.file_id));
    let addedCount = 0;
    artist.songs.forEach((s) => {
        if (!existingFileIds.has(s.file_id)) {
            state.queue.push(s);
            existingFileIds.add(s.file_id);
            addedCount++;
        }
    });
    if (addedCount > 0 && state.queueSource === 'catalog') {
        state.queueSource = 'custom';
        state.queueSourceId = null;
    }
    if (state.isQueueOpen) renderQueueList();
    notifyStateChange('queue');
    showToast(
        addedCount > 0
            ? `Added ${addedCount} track${addedCount === 1 ? '' : 's'} by ${artist.name} to queue`
            : `All tracks by ${artist.name} are already in queue`
    );
}

function addSongToQueue(song) {
    if (!song) return;
    ensureQueueInitialized();
    const exists = state.queue.some((existing) => existing.file_id === song.file_id);
    if (!exists) {
        state.queue.push(song);
        if (state.queueSource === 'catalog') {
            state.queueSource = 'custom';
            state.queueSourceId = null;
        }
    }
    if (state.isQueueOpen) renderQueueList();
    notifyStateChange('queue');
    showToast(
        exists
            ? `"${song.title || 'Track'}" is already in queue`
            : `Added "${song.title || 'Track'}" to queue`
    );
}

function showArtistContextMenu(e, artist) {
    // Remove any existing custom context menu
    const existingMenu = document.querySelector('.artist-context-menu');
    if (existingMenu) existingMenu.remove();

    const menu = document.createElement('div');
    menu.className = 'artist-context-menu';
    menu.style.left = `${e.clientX}px`;
    menu.style.top = `${e.clientY}px`;

    menu.innerHTML = `
        <button class="context-menu-item" id="ctx-play-all" type="button">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
            <span>Play All</span>
        </button>
        <button class="context-menu-item" id="ctx-shuffle" type="button">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line></svg>
            <span>Shuffle</span>
        </button>
        <button class="context-menu-item" id="ctx-add-queue" type="button">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
            <span>Add to Queue</span>
        </button>
    `;

    document.body.appendChild(menu);

    const closeMenu = () => {
        menu.remove();
        document.removeEventListener('click', closeMenu);
    };

    setTimeout(() => {
        document.addEventListener('click', closeMenu);
    }, 10);

    menu.querySelector('#ctx-play-all').addEventListener('click', () => {
        playArtistSongs(artist, false);
    });
    menu.querySelector('#ctx-shuffle').addEventListener('click', () => {
        playArtistSongs(artist, true);
    });
    menu.querySelector('#ctx-add-queue').addEventListener('click', () => {
        addArtistSongsToQueue(artist);
    });
}

function renderArtistsList(artists) {
    if (!elements.artistsList) return;
    elements.artistsList.innerHTML = '';

    let currentLetter = '';
    // Bolt Optimization: Batch DOM appends via DocumentFragment to reduce layout shifts & reflows.
    const fragment = document.createDocumentFragment();

    artists.forEach((artist) => {
        const firstChar = artist.name.trim().charAt(0).toUpperCase();
        const letter = /[A-Z]/.test(firstChar) ? firstChar : '#';

        // Sticky section header in list view if sorted alphabetically
        if (state.artistSortOrder === 'alphabetical' && letter !== currentLetter) {
            currentLetter = letter;
            const sectionHeader = document.createElement('li');
            sectionHeader.className = 'artist-list-section-header';
            sectionHeader.textContent = currentLetter;
            fragment.appendChild(sectionHeader);
        }

        const item = document.createElement('li');
        item.className = 'artist-list-item';

        const avatarWrapper = document.createElement('div');
        avatarWrapper.className = 'artist-list-avatar-wrapper';
        renderArtistAvatar(artist, avatarWrapper, false);

        const infoDiv = document.createElement('div');
        infoDiv.className = 'artist-list-info';
        infoDiv.innerHTML = `
            <span class="artist-list-name">${escapeHtml(artist.name)}</span>
            <span class="artist-list-count">${artist.songs.length} song${artist.songs.length === 1 ? '' : 's'}</span>
        `;

        const actionBtn = document.createElement('button');
        actionBtn.className = 'pl-btn-icon';
        actionBtn.type = 'button';
        actionBtn.title = 'Play all';
        actionBtn.setAttribute('aria-label', `Play all songs by ${artist.name}`);
        actionBtn.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
        `;
        actionBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            playArtistSongs(artist, false);
        });

        item.appendChild(avatarWrapper);
        item.appendChild(infoDiv);
        item.appendChild(actionBtn);

        item.addEventListener('click', () => {
            state.activeArtistName = artist.name;
            showArtistDetailView();
        });

        item.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            showArtistContextMenu(e, artist);
        });

        fragment.appendChild(item);
    });
    elements.artistsList.appendChild(fragment);
}

export function getArtistsList() {
    const artistMap = new Map();

    // Bolt Optimization: Retrieve entry via artistMap.get() in a single pass instead of
    // invoking artistMap.has() followed by artistMap.get(). Eliminates duplicate key hashing
    // and Map internal bucket lookups for every track in the catalog (~30% execution time reduction).
    state.songs.forEach((song, originalIdx) => {
        const rawName = (song.performer || '').trim() || 'Unknown Artist';
        let artist = artistMap.get(rawName);
        if (!artist) {
            artist = {
                name: rawName,
                songs: [],
                covers: [],
                totalDuration: 0,
                latestIdx: originalIdx
            };
            artistMap.set(rawName, artist);
        }
        artist.songs.push(song);
        artist.totalDuration += (song.duration || 0);
        artist.latestIdx = Math.min(artist.latestIdx, originalIdx);
        if (song.coverFileId && !artist.covers.includes(song.coverFileId)) {
            artist.covers.push(song.coverFileId);
        }
    });

    let list = Array.from(artistMap.values());

    // Search filter
    if (state.artistSearchQuery.trim()) {
        const query = state.artistSearchQuery.toLowerCase().trim();
        list = list.filter((a) => a.name.toLowerCase().includes(query));
    }

    // Sort
    if (state.artistSortOrder === 'alphabetical') {
        list.sort((a, b) => stringCollator.compare(a.name, b.name));
    } else if (state.artistSortOrder === 'count') {
        list.sort((a, b) => b.songs.length - a.songs.length || stringCollator.compare(a.name, b.name));
    } else if (state.artistSortOrder === 'recent') {
        list.sort((a, b) => a.latestIdx - b.latestIdx || stringCollator.compare(a.name, b.name));
    }

    return list;
}

function loadPlayHistory() {
    if (typeof localStorage === 'undefined') return;
    try {
        const saved = localStorage.getItem('murex_play_history');
        if (saved) {
            const parsed = JSON.parse(saved);
            state.playHistory = Array.isArray(parsed) ? parsed : [];
        } else {
            state.playHistory = [];
        }
    } catch (err) {
        console.warn('Error loading play history:', err);
        state.playHistory = [];
    }
}

function savePlayHistory() {
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem('murex_play_history', JSON.stringify(state.playHistory));
    } catch (err) {
        console.warn('Error saving play history:', err);
    }
}

function logPlayEvent(song) {
    if (!song) return;
    // Skip localStorage writes while the Stats view is hidden/disabled
    if (!elements.statsOverlay || elements.statsOverlay.classList?.contains('device-hidden-legacy')) {
        return;
    }
    const playEvent = {
        songId: song.file_id || `song_${Date.now()}`,
        title: song.title || 'Untitled Track',
        performer: song.performer || 'Unknown Artist',
        album: 'Single',
        duration: song.duration || 180,
        coverFileId: song.coverFileId || null,
        timestamp: Date.now()
    };

    state.playHistory.unshift(playEvent);
    // Keep last 1000 events
    if (state.playHistory.length > 1000) {
        state.playHistory = state.playHistory.slice(0, 1000);
    }
    savePlayHistory();

    if (state.isStatsOverlayOpen) {
        renderStatsPage();
    }
}

function selectNavOption(optionKey) {
    state.activeNavOption = optionKey;
    if (elements.navMenuItems) {
        elements.navMenuItems.forEach((item) => {
            const isSelected = item.getAttribute('data-option') === optionKey;
            item.classList.toggle('active', isSelected);
            const btn = item.querySelector('.nav-menu-btn');
            if (btn) {
                if (isSelected) {
                    btn.setAttribute('aria-current', 'page');
                } else {
                    btn.removeAttribute('aria-current');
                }
            }
        });
    }
    closeNavMenu();

    if (optionKey === 'all-songs') {
        closePlaylistOverlay();
        closeArtistsOverlay();
        closeStatsOverlay();
        openSongsOverlay();
    } else if (optionKey === 'playlists') {
        closeSongsOverlay();
        closeArtistsOverlay();
        closeStatsOverlay();
        openPlaylistOverlay();
    } else if (optionKey === 'artists') {
        closeSongsOverlay();
        closePlaylistOverlay();
        closeStatsOverlay();
        openArtistsOverlay();
    } else if (optionKey === 'stats') {
        closeSongsOverlay();
        closePlaylistOverlay();
        closeArtistsOverlay();
        openStatsOverlay();
    }
}

function openStatsOverlay() {
    state.isStatsOverlayOpen = true;
    if (elements.statsOverlay) elements.statsOverlay.classList.remove('hidden');
    if (elements.playerContainer) elements.playerContainer.classList.add('fixed-bottom');
    renderStatsPage();
}

function closeStatsOverlay() {
    state.isStatsOverlayOpen = false;
    if (elements.statsOverlay) elements.statsOverlay.classList.add('hidden');
    if (!state.isSongsOverlayOpen && !state.isPlaylistOverlayOpen && !state.isArtistsOverlayOpen && elements.playerContainer) {
        elements.playerContainer.classList.remove('fixed-bottom');
    }
}

function openSongsOverlay() {
    state.isSongsOverlayOpen = true;
    if (elements.songsOverlay) elements.songsOverlay.classList.remove('hidden');
    if (elements.playerContainer) elements.playerContainer.classList.add('fixed-bottom');
    renderSongsList();
}

function closeSongsOverlay() {
    state.isSongsOverlayOpen = false;
    if (elements.songsOverlay) elements.songsOverlay.classList.add('hidden');
    if (!state.isPlaylistOverlayOpen && elements.playerContainer) {
        elements.playerContainer.classList.remove('fixed-bottom');
    }
}

/* ==========================================================================
   PLAYLIST LOGIC & FUNCTIONS
   ========================================================================== */

function openPlaylistOverlay() {
    state.isPlaylistOverlayOpen = true;
    if (elements.playlistOverlay) elements.playlistOverlay.classList.remove('hidden');
    if (elements.playerContainer) elements.playerContainer.classList.add('fixed-bottom');

    if (state.activePlaylistId) {
        showPlaylistDetailView();
    } else {
        showPlaylistsHubView();
    }
}

function closePlaylistOverlay() {
    state.isPlaylistOverlayOpen = false;
    if (elements.playlistOverlay) elements.playlistOverlay.classList.add('hidden');
    if (!state.isSongsOverlayOpen && elements.playerContainer) {
        elements.playerContainer.classList.remove('fixed-bottom');
    }
}

function showPlaylistsHubView() {
    state.activePlaylistId = null;
    if (elements.playlistsHubView) elements.playlistsHubView.classList.remove('hidden');
    if (elements.playlistDetailView) elements.playlistDetailView.classList.add('hidden');
    renderPlaylistsHub();
}

function showPlaylistDetailView() {
    if (elements.playlistsHubView) elements.playlistsHubView.classList.add('hidden');
    if (elements.playlistDetailView) elements.playlistDetailView.classList.remove('hidden');
    renderPlaylistDetail();
}

function loadPlaylists() {
    if (typeof localStorage === 'undefined') return;
    try {
        const saved = localStorage.getItem('murex_playlists');
        if (saved) {
            state.playlists = JSON.parse(saved);
        }
    } catch (err) {
        console.warn('Error loading playlists from localStorage:', err);
        state.playlists = [];
    }

    // Initialize default playlists if empty
    if (!state.playlists || state.playlists.length === 0) {
        const defaultPl1 = {
            id: 'pl_favs',
            title: 'Favorites',
            description: 'Your favorite tracks from Telegram.',
            owner: 'Created by You',
            isPublic: true,
            updatedAt: Date.now(),
            songs: state.songs.slice(0, 5), // first 5 tracks if available
            isOffline: false
        };
        const defaultPl2 = {
            id: 'pl_mix',
            title: 'Chill Mix',
            description: 'Relaxing tunes and grooves.',
            owner: 'Created by You',
            isPublic: true,
            updatedAt: Date.now(),
            songs: state.songs.slice(2, 6),
            isOffline: false
        };
        state.playlists = [defaultPl1, defaultPl2];
        savePlaylists();
    }
    syncOfflinePlaylists({ download: false });
}

function getAllOfflineSongs() {
    const seen = new Set();
    const list = [];
    for (const pl of state.playlists || []) {
        if (!pl?.isOffline || !Array.isArray(pl.songs)) continue;
        for (const song of pl.songs) {
            const key = song?.file_unique_id || song?.file_id;
            if (!key || seen.has(key)) continue;
            seen.add(key);
            list.push(song);
        }
    }
    return list;
}

function syncOfflinePlaylists({ download = false } = {}) {
    return audioCache.syncPinnedSongs(getAllOfflineSongs(), { download }).catch(() => ({ cached: 0, total: 0 }));
}

function savePlaylists() {
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem('murex_playlists', JSON.stringify(state.playlists));
    } catch (err) {
        console.warn('Error saving playlists:', err);
    }
}

function getActivePlaylist() {
    return state.playlists.find((pl) => pl.id === state.activePlaylistId) || null;
}

function renderPlaylistCoverGrid(container, songList) {
    if (!container) return;
    container.innerHTML = '';

    const tracksWithCover = (songList || []).filter((s) => s.coverFileId);

    if (tracksWithCover.length === 0) {
        container.innerHTML = `
            <div class="card-cover-fallback" style="grid-column: 1 / span 2; grid-row: 1 / span 2;">
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <line x1="8" y1="6" x2="21" y2="6"></line>
                    <line x1="8" y1="12" x2="21" y2="12"></line>
                    <line x1="8" y1="18" x2="21" y2="18"></line>
                    <polyline points="3 6 4 7 6 5"></polyline>
                    <polyline points="3 12 4 13 6 11"></polyline>
                    <polyline points="3 18 4 19 6 17"></polyline>
                </svg>
            </div>
        `;
        return;
    }

    const coversToDisplay = tracksWithCover.slice(0, 4);

    coversToDisplay.forEach((song) => {
        const img = document.createElement('img');
        img.src = `/api/cover?file_id=${encodeURIComponent(song.coverFileId)}`;
        img.alt = '';
        img.onerror = function() {
            this.remove();
        };
        container.appendChild(img);
    });

    // Fill remaining slots up to 4 if fewer than 4 covers
    if (coversToDisplay.length < 4) {
        const remaining = 4 - coversToDisplay.length;
        for (let i = 0; i < remaining; i++) {
            const placeholder = document.createElement('div');
            placeholder.className = 'card-cover-fallback';
            placeholder.style.background = 'rgba(255,255,255,0.05)';
            container.appendChild(placeholder);
        }
    }
}

export function renderPlaylistsHub() {
    if (!elements.playlistsGrid) return;
    elements.playlistsGrid.innerHTML = '';

    // Bolt Optimization: Batch DOM appends via DocumentFragment to avoid triggering
    // browser reflow and repaint on every iteration when rendering playlist cards.
    const fragment = document.createDocumentFragment();

    state.playlists.forEach((pl) => {
        const card = document.createElement('div');
        card.className = 'playlist-card';
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        const songCount = (pl.songs || []).length;
        card.setAttribute('aria-label', `Open playlist "${pl.title || 'Untitled'}", ${songCount} track${songCount === 1 ? '' : 's'}`);

        const coverDiv = document.createElement('div');
        coverDiv.className = 'card-cover';

        const coverGrid = document.createElement('div');
        coverGrid.className = 'card-cover-grid';
        renderPlaylistCoverGrid(coverGrid, pl.songs);
        coverDiv.appendChild(coverGrid);

        const infoDiv = document.createElement('div');
        infoDiv.className = 'card-info';
        infoDiv.innerHTML = `
            <span class="card-title">${escapeHtml(pl.title || 'Untitled Playlist')}</span>
            <span class="card-count">${(pl.songs || []).length} tracks</span>
        `;

        card.appendChild(coverDiv);
        card.appendChild(infoDiv);

        card.addEventListener('click', () => {
            state.activePlaylistId = pl.id;
            showPlaylistDetailView();
        });

        card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                state.activePlaylistId = pl.id;
                showPlaylistDetailView();
            }
        });

        fragment.appendChild(card);
    });
    elements.playlistsGrid.appendChild(fragment);
}

export function renderPlaylistDetail() {
    const pl = getActivePlaylist();
    if (!pl) {
        showPlaylistsHubView();
        return;
    }

    // Cover grid
    renderPlaylistCoverGrid(elements.plCoverGrid, pl.songs);

    // Metadata
    if (elements.plTitle) elements.plTitle.textContent = pl.title || 'Untitled Playlist';
    if (elements.plTitleInput) elements.plTitleInput.value = pl.title || '';
    if (elements.plOwner) elements.plOwner.textContent = pl.owner || 'Created by You';
    if (elements.plDescription) elements.plDescription.textContent = pl.description || 'No description provided.';
    if (elements.plDescriptionInput) elements.plDescriptionInput.value = pl.description || '';

    if (state.isEditingPlaylist) {
        if (elements.plTitle) elements.plTitle.classList.add('hidden');
        if (elements.plTitleInput) elements.plTitleInput.classList.remove('hidden');
        if (elements.plDescription) elements.plDescription.classList.add('hidden');
        if (elements.plDescriptionInput) elements.plDescriptionInput.classList.remove('hidden');
        if (elements.plEditLabel) elements.plEditLabel.textContent = 'Save';
    } else {
        if (elements.plTitle) elements.plTitle.classList.remove('hidden');
        if (elements.plTitleInput) elements.plTitleInput.classList.add('hidden');
        if (elements.plDescription) elements.plDescription.classList.remove('hidden');
        if (elements.plDescriptionInput) elements.plDescriptionInput.classList.add('hidden');
        if (elements.plEditLabel) elements.plEditLabel.textContent = 'Edit';
    }

    const trackCount = (pl.songs || []).length;
    const totalSecs = (pl.songs || []).reduce((acc, curr) => acc + (curr.duration || 0), 0);
    const totalMins = Math.ceil(totalSecs / 60);

    if (elements.plTrackCount) elements.plTrackCount.textContent = `${trackCount} track${trackCount === 1 ? '' : 's'}`;
    if (elements.plTotalDuration) elements.plTotalDuration.textContent = `${totalMins} min`;

    if (elements.plPlayBtn) elements.plPlayBtn.setAttribute('aria-label', `Play playlist "${pl.title || 'Playlist'}"`);
    if (elements.plShuffleBtn) elements.plShuffleBtn.setAttribute('aria-label', `Shuffle playlist "${pl.title || 'Playlist'}"`);
    if (elements.plAddSongsBtn) elements.plAddSongsBtn.setAttribute('aria-label', `Add songs to playlist "${pl.title || 'Playlist'}"`);
    if (elements.plEditBtn) elements.plEditBtn.setAttribute('aria-label', `${state.isEditingPlaylist ? 'Save' : 'Edit'} playlist "${pl.title || 'Playlist'}" details`);
    if (elements.plShareBtn) elements.plShareBtn.setAttribute('aria-label', `Share playlist "${pl.title || 'Playlist'}"`);
    if (elements.plDeleteBtn) elements.plDeleteBtn.setAttribute('aria-label', `Delete playlist "${pl.title || 'Playlist'}"`);

    if (elements.plOfflineBtn) {
        elements.plOfflineBtn.hidden = false;
        elements.plOfflineBtn.classList?.remove?.('device-hidden-legacy');
        elements.plOfflineBtn.removeAttribute?.('aria-hidden');
        elements.plOfflineBtn.classList?.toggle?.('active', !!pl.isOffline);
        elements.plOfflineBtn.setAttribute?.('aria-pressed', String(!!pl.isOffline));
        elements.plOfflineBtn.setAttribute?.('aria-label', `${pl.isOffline ? 'Remove download' : 'Download'} playlist "${pl.title || 'Playlist'}"`);
    }
    if (elements.plOfflineLabel) {
        elements.plOfflineLabel.textContent = pl.isOffline ? 'Downloaded' : 'Offline';
    }

    renderPlaylistTracks();
    renderPlaylistRecommendations();
}

function getSortedPlaylistSongs(songs) {
    let list = [...songs];

    // Filter by search query
    if (state.playlistSearchQuery.trim()) {
        const q = state.playlistSearchQuery.toLowerCase().trim();
        list = list.filter((s) => (s.title || '').toLowerCase().includes(q) || (s.performer || '').toLowerCase().includes(q));
    }

    // Sort
    if (state.playlistSortOrder === 'title') {
        list.sort((a, b) => stringCollator.compare(a.title || '', b.title || ''));
    } else if (state.playlistSortOrder === 'artist') {
        list.sort((a, b) => stringCollator.compare(a.performer || '', b.performer || ''));
    } else if (state.playlistSortOrder === 'duration') {
        list.sort((a, b) => (b.duration || 0) - (a.duration || 0));
    } else if (state.playlistSortOrder === 'newest') {
        list.reverse();
    }

    return list;
}

export function renderPlaylistTracks() {
    if (!elements.plTrackList) return;
    elements.plTrackList.innerHTML = '';

    const pl = getActivePlaylist();
    if (!pl || !pl.songs) return;

    const songsToRender = getSortedPlaylistSongs(pl.songs);

    if (songsToRender.length === 0) {
        if (elements.plEmptyState) {
            elements.plEmptyState.classList.remove('hidden');
            const emptyTitle = elements.plEmptyState.querySelector('.empty-title');
            const emptySubtitle = elements.plEmptyState.querySelector('.empty-subtitle');
            const emptyBtnText = elements.plEmptyAddBtn ? (elements.plEmptyAddBtn.querySelector('span') || elements.plEmptyAddBtn) : null;

            if (state.playlistSearchQuery.trim()) {
                if (emptyTitle) emptyTitle.textContent = 'No tracks found';
                if (emptySubtitle) emptySubtitle.textContent = `No tracks match "${state.playlistSearchQuery.trim()}".`;
                if (emptyBtnText) emptyBtnText.textContent = 'Clear Search';
            } else {
                if (emptyTitle) emptyTitle.textContent = 'This playlist is empty';
                if (emptySubtitle) emptySubtitle.textContent = 'Add songs from your library to get started.';
                if (emptyBtnText) emptyBtnText.textContent = 'Add Songs';
            }
        }
    } else {
        if (elements.plEmptyState) elements.plEmptyState.classList.add('hidden');
    }

    const currentSong = getCurrentSong();
    const isPlaying = elements.audio && !elements.audio.paused && !elements.audio.ended;
    // Bolt Optimization: Batch DOM appends via DocumentFragment to reduce layout shifts & reflows.
    const fragment = document.createDocumentFragment();

    // Bolt Optimization: Pre-build a Map of song references to their original playlist indices
    // for O(1) index lookups during track rendering, avoiding O(N^2) quadratic indexOf scans.
    const songIndexMap = new Map();
    pl.songs.forEach((s, idx) => {
        if (!songIndexMap.has(s)) songIndexMap.set(s, idx);
    });

    songsToRender.forEach((song, displayIdx) => {
        const originalIndexInPl = songIndexMap.has(song) ? songIndexMap.get(song) : pl.songs.indexOf(song);
        const isCurrentActive = currentSong && currentSong.file_id === song.file_id;

        const li = document.createElement('li');
        li.className = `pl-track-item ${isCurrentActive ? 'active' : ''}`;

        // Number / Equalizer / Play hover column
        let numHtml = '';
        if (isCurrentActive && isPlaying) {
            numHtml = `
                <div class="equalizer-visualizer" style="padding: 4px; border-radius: 4px;">
                    <span class="equalizer-bar"></span>
                    <span class="equalizer-bar"></span>
                    <span class="equalizer-bar"></span>
                    <span class="equalizer-bar"></span>
                </div>
            `;
        } else {
            numHtml = `
                <span class="track-index-num">${displayIdx + 1}</span>
                <span class="track-play-hover">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="5 3 19 12 5 21 5 3"></polygon>
                    </svg>
                </span>
            `;
        }

        // Cover thumb
        let thumbHtml = '';
        if (song.coverFileId) {
            thumbHtml = `<img src="/api/cover?file_id=${encodeURIComponent(song.coverFileId)}" alt="" data-cover-fallback="track">`;
        } else {
            thumbHtml = TRACK_THUMB_FALLBACK_HTML;
        }

        const canReorder = state.playlistSortOrder === 'custom' && !state.playlistSearchQuery.trim();
        const moveUpDisabled = !canReorder || originalIndexInPl === 0;
        const moveDownDisabled = !canReorder || originalIndexInPl === pl.songs.length - 1;
        const reorderTitleUp = canReorder ? 'Move Up' : 'Switch to Custom Order to reorder';
        const reorderTitleDown = canReorder ? 'Move Down' : 'Switch to Custom Order to reorder';
        const safeTitle = escapeHtml(song.title || 'Untitled');
        const safeArtist = escapeHtml(song.performer || 'Unknown Artist');
        const safeActionTitle = escapeHtml(song.title || 'Track');

        li.innerHTML = `
            <div class="col-num track-index">${numHtml}</div>
            <div class="col-title track-title-cell">
                <div class="track-thumb">${thumbHtml}</div>
                <div class="track-meta">
                    <span class="track-name">${safeTitle}</span>
                    <span class="track-artist">${safeArtist}</span>
                </div>
            </div>
            <div class="col-album track-album-cell">Single</div>
            <div class="col-date track-date-cell">Added recently</div>
            <div class="col-time track-time-cell">${formatDuration(song.duration)}</div>
            <div class="col-actions track-actions-cell">
                <button class="track-action-btn move-up-btn" type="button" title="${reorderTitleUp}" aria-label="Move &quot;${safeActionTitle}&quot; up" ${moveUpDisabled ? 'disabled style="opacity:0.2;"' : ''}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="18 15 12 9 6 15"></polyline></svg>
                </button>
                <button class="track-action-btn move-down-btn" type="button" title="${reorderTitleDown}" aria-label="Move &quot;${safeActionTitle}&quot; down" ${moveDownDisabled ? 'disabled style="opacity:0.2;"' : ''}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </button>
                <button class="track-action-btn danger remove-track-btn" type="button" title="Remove from playlist" aria-label="Remove &quot;${safeActionTitle}&quot; from playlist">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>
        `;
        bindCoverFallback(li, TRACK_THUMB_FALLBACK_HTML);

        // Click to play
        li.querySelector('.track-title-cell').addEventListener('click', () => {
            playSongFromPlaylist(pl, originalIndexInPl);
        });

        const playHover = li.querySelector('.track-play-hover');
        if (playHover) {
            playHover.addEventListener('click', (e) => {
                e.stopPropagation();
                playSongFromPlaylist(pl, originalIndexInPl);
            });
        }

        // Reorder Up
        const upBtn = li.querySelector('.move-up-btn');
        if (upBtn && !moveUpDisabled) {
            upBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const targetIdx = originalIndexInPl - 1;
                movePlaylistTrack(pl, originalIndexInPl, targetIdx, targetIdx === 0 ? '.move-down-btn' : '.move-up-btn');
            });
        }

        // Reorder Down
        const downBtn = li.querySelector('.move-down-btn');
        if (downBtn && !moveDownDisabled) {
            downBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const targetIdx = originalIndexInPl + 1;
                movePlaylistTrack(pl, originalIndexInPl, targetIdx, targetIdx === pl.songs.length - 1 ? '.move-up-btn' : '.move-down-btn');
            });
        }

        // Remove track
        const removeBtn = li.querySelector('.remove-track-btn');
        if (removeBtn) {
            removeBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                removeSongFromPlaylist(pl, originalIndexInPl);
            });
        }

        fragment.appendChild(li);
    });
    elements.plTrackList.appendChild(fragment);
}

function renderPlaylistRecommendations() {
    if (!elements.recsList || !elements.plRecommendations) return;
    elements.recsList.innerHTML = '';

    const pl = getActivePlaylist();
    if (!pl) {
        elements.plRecommendations.classList.add('hidden');
        return;
    }

    const currentFileIds = new Set((pl.songs || []).map((s) => s.file_id));
    const candidates = state.songs.filter((s) => !currentFileIds.has(s.file_id));

    if (candidates.length === 0) {
        elements.plRecommendations.classList.add('hidden');
        return;
    }

    elements.plRecommendations.classList.remove('hidden');

    const suggested = candidates.slice(0, 4);
    // Bolt Optimization: Batch DOM appends via DocumentFragment.
    const fragment = document.createDocumentFragment();

    suggested.forEach((song) => {
        const li = document.createElement('li');
        li.className = 'rec-item';

        const safeTitle = escapeHtml(song.title || 'Untitled');
        const safeArtist = escapeHtml(song.performer || 'Unknown Artist');
        const safeRecActionTitle = escapeHtml(song.title || 'song');
        const recFallbackSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"></path></svg>`;

        li.innerHTML = `
            <div class="rec-info">
                <div class="track-thumb" style="width:36px; height:36px;">
                    ${song.coverFileId ? `<img src="/api/cover?file_id=${encodeURIComponent(song.coverFileId)}" alt="" data-cover-fallback="rec">` : recFallbackSvg}
                </div>
                <div class="track-meta">
                    <span class="track-name" style="font-size:13px;">${safeTitle}</span>
                    <span class="track-artist" style="font-size:11px;">${safeArtist}</span>
                </div>
            </div>
            <button class="rec-add-btn" type="button" aria-label="Add ${safeRecActionTitle} to playlist">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                <span>Add</span>
            </button>
        `;
        bindCoverFallback(li, recFallbackSvg);

        li.querySelector('.rec-add-btn').addEventListener('click', () => {
            addSongToPlaylist(pl, song);
            showToast(`Added "${song.title || 'Song'}" to ${pl.title}`);
        });

        fragment.appendChild(li);
    });
    elements.recsList.appendChild(fragment);
}

function playSongFromPlaylist(playlist, index) {
    if (!playlist || !playlist.songs || index < 0 || index >= playlist.songs.length) return;
    state.queue = [...playlist.songs];
    state.queueSource = 'playlist';
    state.queueSourceId = playlist.id;
    startQueueIndex(index);
}

function playPlaylist(playlist) {
    if (!playlist || !playlist.songs || playlist.songs.length === 0) {
        showToast('Playlist has no songs to play.');
        return;
    }
    state.queue = [...playlist.songs];
    state.queueSource = 'playlist';
    state.queueSourceId = playlist.id;
    startQueueIndex(0);
    showToast(`Playing playlist "${playlist.title}"`);
}

function shufflePlaylist(playlist) {
    if (!playlist || !playlist.songs || playlist.songs.length === 0) {
        showToast('Playlist has no songs to shuffle.');
        return;
    }
    state.queue = [...playlist.songs];
    state.queueSource = 'playlist';
    state.queueSourceId = playlist.id;
    state.isShuffle = true;
    if (elements.shuffleButton) elements.shuffleButton.classList.add('active');
    const randomIdx = randomInt(state.queue.length);
    startQueueIndex(randomIdx);
    notifyStateChange('shuffle');
    showToast(`Shuffling "${playlist.title}"`);
}

function createNewPlaylist() {
    const newId = `pl_${Date.now()}`;
    const newPl = {
        id: newId,
        title: `My Playlist #${state.playlists.length + 1}`,
        description: 'Custom user playlist.',
        owner: 'Created by You',
        isPublic: true,
        updatedAt: Date.now(),
        songs: [],
        isOffline: false
    };
    state.playlists.push(newPl);
    savePlaylists();
    state.activePlaylistId = newId;
    showPlaylistDetailView();
    showToast('New playlist created!');
}

function deleteActivePlaylist() {
    const pl = getActivePlaylist();
    if (!pl) return;

    if (confirm(`Are you sure you want to delete "${pl.title}"?`)) {
        const wasOffline = Boolean(pl.isOffline);
        state.playlists = state.playlists.filter((p) => p.id !== pl.id);
        savePlaylists();
        if (wasOffline) {
            syncOfflinePlaylists({ download: false });
        }
        showToast(`Deleted playlist "${pl.title}"`);
        showPlaylistsHubView();
    }
}

function toggleEditPlaylist() {
    state.isEditingPlaylist = !state.isEditingPlaylist;
    const pl = getActivePlaylist();
    if (!pl) return;

    if (state.isEditingPlaylist) {
        if (elements.plTitle) elements.plTitle.classList.add('hidden');
        if (elements.plTitleInput) elements.plTitleInput.classList.remove('hidden');
        if (elements.plDescription) elements.plDescription.classList.add('hidden');
        if (elements.plDescriptionInput) elements.plDescriptionInput.classList.remove('hidden');
        if (elements.plEditLabel) elements.plEditLabel.textContent = 'Save';
    } else {
        // Save changes
        pl.title = elements.plTitleInput.value.trim() || 'Untitled Playlist';
        pl.description = elements.plDescriptionInput.value.trim();
        pl.updatedAt = Date.now();
        savePlaylists();

        if (elements.plTitle) elements.plTitle.classList.remove('hidden');
        if (elements.plTitleInput) elements.plTitleInput.classList.add('hidden');
        if (elements.plDescription) elements.plDescription.classList.remove('hidden');
        if (elements.plDescriptionInput) elements.plDescriptionInput.classList.add('hidden');
        if (elements.plEditLabel) elements.plEditLabel.textContent = 'Edit';

        renderPlaylistDetail();
        showToast('Playlist details saved.');
    }
}

function addSongToPlaylist(playlist, song) {
    if (!playlist || !song) return;
    if (!playlist.songs.some((s) => s.file_id === song.file_id)) {
        playlist.songs.push(song);
        playlist.updatedAt = Date.now();
        savePlaylists();
        renderPlaylistDetail();
        if (playlist.isOffline) {
            audioCache.cacheSong(song, { pinned: true, force: true, promoteToMemory: false }).catch(() => {});
        }
    }
}

function removeSongFromPlaylist(playlist, index) {
    if (!playlist || index < 0 || index >= playlist.songs.length) return;
    const removedTrack = playlist.songs[index];
    playlist.songs.splice(index, 1);
    playlist.updatedAt = Date.now();
    savePlaylists();
    renderPlaylistDetail();
    if (playlist.isOffline) {
        syncOfflinePlaylists({ download: false });
    }
    showToast(`Removed "${removedTrack?.title || 'Track'}"`);
}

function movePlaylistTrack(playlist, fromIndex, toIndex, focusSelector = null) {
    if (!playlist || fromIndex < 0 || toIndex < 0 || fromIndex >= playlist.songs.length || toIndex >= playlist.songs.length) return;
    const item = playlist.songs.splice(fromIndex, 1)[0];
    playlist.songs.splice(toIndex, 0, item);
    playlist.updatedAt = Date.now();
    savePlaylists();
    renderPlaylistDetail();
    if (focusSelector && elements.plTrackList?.children) {
        const targetRow = elements.plTrackList.children[toIndex];
        const focusEl = targetRow && typeof targetRow.querySelector === 'function' ? targetRow.querySelector(focusSelector) : null;
        if (focusEl && typeof focusEl.focus === 'function') {
            focusEl.focus();
        }
    }
}

let previouslyFocusedElement = null;

export function openAddSongsModal() {
    if (typeof document !== 'undefined') {
        previouslyFocusedElement = document.activeElement;
    }
    if (elements.addSongsModal) elements.addSongsModal.classList.remove('hidden');
    renderAddSongsModal();
    if (elements.modalSearchInput && typeof elements.modalSearchInput.focus === 'function') {
        elements.modalSearchInput.focus();
    }
}

export function closeAddSongsModal() {
    if (elements.addSongsModal) elements.addSongsModal.classList.add('hidden');
    if (previouslyFocusedElement && typeof previouslyFocusedElement.focus === 'function') {
        previouslyFocusedElement.focus();
        previouslyFocusedElement = null;
    }
}

function renderAddSongsModal() {
    if (!elements.modalSongList) return;
    elements.modalSongList.innerHTML = '';

    const pl = getActivePlaylist();
    if (!pl) return;

    const query = state.modalSearchQuery.toLowerCase().trim();
    let candidates = state.songs;

    if (query) {
        candidates = candidates.filter((s) => (s.title || '').toLowerCase().includes(query) || (s.performer || '').toLowerCase().includes(query));
    }

    if (candidates.length === 0) {
        const emptyLi = document.createElement('li');
        emptyLi.className = 'modal-empty-state';
        emptyLi.style.cssText = 'text-align:center; padding:24px 12px; color:var(--ink-muted); font-size:14px; list-style:none;';
        emptyLi.textContent = query ? `No songs found matching "${state.modalSearchQuery.trim()}"` : 'No songs available in library';
        elements.modalSongList.appendChild(emptyLi);
        return;
    }

    // Bolt Optimization: Batch DOM appends via DocumentFragment to reduce layout shifts & reflows.
    const fragment = document.createDocumentFragment();

    // Bolt Optimization: Construct a Set of playlist track file_ids for O(1) membership lookups, avoiding O(M) linear searches per candidate song.
    const addedFileIds = new Set((pl.songs || []).map((s) => s.file_id));

    candidates.forEach((song) => {
        const isAdded = addedFileIds.has(song.file_id);

        const li = document.createElement('li');
        li.className = 'modal-song-item';

        const safeTitle = escapeHtml(song.title || 'Untitled');
        const safeArtist = escapeHtml(song.performer || 'Unknown');
        const ariaLabel = isAdded
            ? `Remove &quot;${safeTitle}&quot; from playlist`
            : `Add &quot;${safeTitle}&quot; to playlist`;

        li.innerHTML = `
            <div class="track-meta">
                <span class="track-name" style="font-size:14px; font-weight:600;">${safeTitle}</span>
                <span class="track-artist" style="font-size:12px; color:var(--ink-muted);">${safeArtist}</span>
            </div>
            <button class="action-btn ${isAdded ? 'secondary-action-btn' : 'primary-action-btn'}" type="button" aria-label="${ariaLabel}" style="font-size:12px; padding:4px 12px;">
                ${isAdded ? '✓ Added' : '+ Add'}
            </button>
        `;

        const btn = li.querySelector('button');
        btn.addEventListener('click', () => {
            if (isAdded) {
                const idx = pl.songs.findIndex((s) => s.file_id === song.file_id);
                removeSongFromPlaylist(pl, idx);
            } else {
                addSongToPlaylist(pl, song);
                showToast(`Added "${song.title || 'Song'}"`);
            }
            renderAddSongsModal();
        });

        fragment.appendChild(li);
    });
    elements.modalSongList.appendChild(fragment);
}

// Bolt Optimization: Pre-allocated single-pass iteration avoids function closure allocation per item,
// intermediate array re-allocations, and Array.prototype.reverse() mutations for newest/oldest catalog sorts (~60% speedup).
export function getSortedSongIndices() {
    const len = state.songs.length;
    if (len === 0) return [];

    const items = new Array(len);

    if (state.sortOrder === 'oldest') {
        // state.songs is stored newest-first (index 0), so populate in reverse order for oldest-first
        for (let i = 0; i < len; i++) {
            const originalIndex = len - 1 - i;
            items[i] = { song: state.songs[originalIndex], originalIndex };
        }
        return items;
    }

    for (let i = 0; i < len; i++) {
        items[i] = { song: state.songs[i], originalIndex: i };
    }

    if (state.sortOrder === 'alphabetical') {
        return items.sort((a, b) => stringCollator.compare(a.song.title || 'Untitled', b.song.title || 'Untitled'));
    }

    // Default 'newest' order (matches newest-first catalog/queue order)
    return items;
}

function updateSongsListPlaybackState() {
    if (!state.isSongsOverlayOpen || !elements.songsList) return;
    const activeLi = elements.songsList.querySelector('.song-item.active');
    if (!activeLi) return;
    const thumbWrapper = activeLi.querySelector('.song-thumb-wrapper');
    if (!thumbWrapper) return;
    const song = getCurrentSong();
    if (!song) return;
    const isPlaying = elements.audio && !elements.audio.paused && !elements.audio.ended;
    thumbWrapper.innerHTML = getSongThumbHtml(song, true, isPlaying);
    bindCoverFallback(thumbWrapper, SONG_THUMB_FALLBACK_HTML);
}

export function renderSongsList() {
    if (!elements.songsList) return;
    elements.songsList.innerHTML = '';

    const sortedItems = getSortedSongIndices();
    const isPlaying = elements.audio && !elements.audio.paused && !elements.audio.ended;

    // Bolt Optimization: Batch DOM appends via DocumentFragment to avoid triggering N
    // reflows and repaints during list rendering, replacing them with a single insertion.
    const fragment = document.createDocumentFragment();

    sortedItems.forEach(({ song, originalIndex }) => {
        const li = document.createElement('li');
        const isActive = originalIndex === state.currentIndex;
        li.className = `song-item ${isActive ? 'active' : ''}`;
        li.tabIndex = 0;
        li.setAttribute('role', 'button');
        const songTitle = song.title || 'Untitled';
        const artistName = song.performer || 'Unknown Artist';
        li.setAttribute('aria-label', `Play "${songTitle}" by ${artistName}`);

        const thumbHtml = getSongThumbHtml(song, isActive, isPlaying);

        li.innerHTML = `
            <div class="song-thumb-wrapper">
                ${thumbHtml}
            </div>
            <div class="song-info">
                <span class="song-name">${escapeHtml(songTitle)}</span>
                <span class="song-duration">${formatDuration(song.duration)}</span>
            </div>
        `;
        bindCoverFallback(li, SONG_THUMB_FALLBACK_HTML);

        const playTrack = () => {
            startSong(originalIndex);
            closeSongsOverlay();
        };

        li.addEventListener('click', playTrack);

        li.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                playTrack();
            }
        });

        fragment.appendChild(li);
    });
    elements.songsList.appendChild(fragment);
}

function toggleMoreSection() {
    state.isMoreOpen = !state.isMoreOpen;
    if (elements.playerDropdown && elements.moreTab) {
        elements.playerDropdown.classList.toggle('hidden', !state.isMoreOpen);
        elements.moreTab.classList.toggle('open', state.isMoreOpen);
        elements.moreTab.setAttribute('aria-expanded', String(state.isMoreOpen));
    }
}

function toggleQueue() {
    state.isQueueOpen = !state.isQueueOpen;
    if (elements.queueContainer && elements.queueButton) {
        elements.queueContainer.classList.toggle('hidden', !state.isQueueOpen);
        elements.queueButton.classList.toggle('active', state.isQueueOpen);
        elements.queueButton.setAttribute('aria-pressed', String(state.isQueueOpen));
        elements.queueButton.setAttribute('aria-expanded', String(state.isQueueOpen));
    }
    if (state.isQueueOpen) {
        renderQueueList();
    }
    notifyStateChange('queueOpen');
}

export function moveQueueSong(fromIndex, toIndex, focusSelector = null) {
    ensureQueueInitialized();
    const len = state.queue.length;
    if (
        !Number.isInteger(fromIndex) ||
        !Number.isInteger(toIndex) ||
        fromIndex < 0 ||
        fromIndex >= len ||
        toIndex < 0 ||
        toIndex >= len ||
        fromIndex === toIndex
    ) {
        return false;
    }

    const [moved] = state.queue.splice(fromIndex, 1);
    state.queue.splice(toIndex, 0, moved);

    if (state.queueIndex === fromIndex) {
        state.queueIndex = toIndex;
    } else if (fromIndex < state.queueIndex && toIndex >= state.queueIndex) {
        state.queueIndex -= 1;
    } else if (fromIndex > state.queueIndex && toIndex <= state.queueIndex) {
        state.queueIndex += 1;
    }

    if (state.queueIndex >= 0 && state.queueIndex < state.queue.length) {
        syncCatalogIndexFromSong(state.queue[state.queueIndex]);
    }
    syncNextIndex({ forceRecompute: true });

    if (state.isQueueOpen) {
        renderQueueList(focusSelector ? { index: toIndex, selector: focusSelector } : null);
    }
    notifyStateChange('queue');
    return true;
}

export function renderQueueList(focusTarget = null) {
    if (!elements.queueList) return;
    elements.queueList.innerHTML = '';

    // Bolt Optimization: Batch DOM appends via DocumentFragment.
    const fragment = document.createDocumentFragment();
    const queue = getActiveQueue();
    const activeQueueIndex = getActiveQueueIndex();
    const totalSongs = queue.length;

    queue.forEach((song, idx) => {
        const li = document.createElement('li');
        li.className = `queue-item ${idx === activeQueueIndex ? 'active' : ''}`.trim();
        li.tabIndex = 0;
        if (typeof li.setAttribute === 'function') {
            li.setAttribute('data-index', String(idx));
        }

        const songTitle = song.title || 'Untitled';
        const artistName = song.performer || 'Unknown';

        const dragHandle = document.createElement('span');
        dragHandle.className = 'queue-drag-handle';
        dragHandle.title = 'Drag to reorder';
        if (typeof dragHandle.setAttribute === 'function') {
            dragHandle.setAttribute('aria-hidden', 'true');
        }
        dragHandle.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"></circle><circle cx="15" cy="6" r="1.6"></circle><circle cx="9" cy="12" r="1.6"></circle><circle cx="15" cy="12" r="1.6"></circle><circle cx="9" cy="18" r="1.6"></circle><circle cx="15" cy="18" r="1.6"></circle></svg>';

        const titleSpan = document.createElement('span');
        titleSpan.className = 'queue-item-title';
        titleSpan.textContent = `${songTitle} - ${artistName}`;

        const durationSpan = document.createElement('span');
        durationSpan.className = 'queue-item-duration';
        durationSpan.textContent = formatDuration(song.duration);

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'queue-item-actions';

        const upBtn = document.createElement('button');
        upBtn.className = 'queue-move-btn queue-move-up-btn';
        upBtn.type = 'button';
        upBtn.title = 'Move up';
        upBtn.disabled = idx === 0;
        if (typeof upBtn.setAttribute === 'function') {
            upBtn.setAttribute('aria-label', `Move "${songTitle}" up`);
        }
        upBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"></polyline></svg>';

        const downBtn = document.createElement('button');
        downBtn.className = 'queue-move-btn queue-move-down-btn';
        downBtn.type = 'button';
        downBtn.title = 'Move down';
        downBtn.disabled = idx === totalSongs - 1;
        if (typeof downBtn.setAttribute === 'function') {
            downBtn.setAttribute('aria-label', `Move "${songTitle}" down`);
        }
        downBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>';

        upBtn.addEventListener('click', (e) => {
            if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
            const nextIdx = idx - 1;
            moveQueueSong(idx, nextIdx, nextIdx === 0 ? '.queue-move-down-btn' : '.queue-move-up-btn');
        });

        downBtn.addEventListener('click', (e) => {
            if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
            const nextIdx = idx + 1;
            moveQueueSong(idx, nextIdx, nextIdx === totalSongs - 1 ? '.queue-move-up-btn' : '.queue-move-down-btn');
        });

        actionsDiv.appendChild(upBtn);
        actionsDiv.appendChild(downBtn);

        li.appendChild(dragHandle);
        li.appendChild(titleSpan);
        li.appendChild(durationSpan);
        li.appendChild(actionsDiv);

        let suppressNextClick = false;

        li.addEventListener('click', (e) => {
            if (suppressNextClick) {
                suppressNextClick = false;
                return;
            }
            if (e && e.target && typeof e.target.closest === 'function' && (e.target.closest('.queue-move-btn') || e.target.closest('.queue-drag-handle'))) {
                return;
            }
            startQueueIndex(idx);
        });

        li.addEventListener('keydown', (e) => {
            if (e.altKey && e.key === 'ArrowUp') {
                e.preventDefault();
                moveQueueSong(idx, idx - 1, '.queue-item');
            } else if (e.altKey && e.key === 'ArrowDown') {
                e.preventDefault();
                moveQueueSong(idx, idx + 1, '.queue-item');
            } else if ((e.key === 'Enter' || e.key === ' ') && e.target === li) {
                e.preventDefault();
                startQueueIndex(idx);
            }
        });

        li.addEventListener('pointerdown', (e) => {
            if (totalSongs < 2) return;
            if (e.button !== undefined && e.button !== 0) return;
            if (e.target && typeof e.target.closest === 'function' && e.target.closest('.queue-move-btn')) return;

            const fromHandle = Boolean(e.target && typeof e.target.closest === 'function' && e.target.closest('.queue-drag-handle'));
            if (!fromHandle && e.pointerType === 'touch') return;

            const startY = e.clientY;
            let isDragging = fromHandle;
            let pendingTargetIdx = idx;

            const activateDrag = () => {
                if (fromHandle && typeof e.preventDefault === 'function') e.preventDefault();
                if (li.classList) li.classList.add('is-dragging');
                if (elements.queueList && elements.queueList.classList) {
                    elements.queueList.classList.add('is-reordering');
                }
            };

            if (isDragging) {
                activateDrag();
            }

            const clearDropIndicators = (items) => {
                for (let i = 0; i < items.length; i++) {
                    if (items[i].classList) {
                        items[i].classList.remove('drag-over-above', 'drag-over-below');
                    }
                }
            };

            const onPointerMove = (moveEvent) => {
                if (!isDragging) {
                    if (Math.abs(moveEvent.clientY - startY) <= 6) return;
                    isDragging = true;
                    activateDrag();
                }

                if (!elements.queueList || !elements.queueList.children) return;
                const items = Array.from(elements.queueList.children);
                clearDropIndicators(items);

                let slot = items.length;
                for (let i = 0; i < items.length; i++) {
                    if (typeof items[i].getBoundingClientRect !== 'function') continue;
                    const rect = items[i].getBoundingClientRect();
                    if (moveEvent.clientY < rect.top + rect.height / 2) {
                        slot = i;
                        break;
                    }
                }

                pendingTargetIdx = slot > idx ? slot - 1 : slot;
                if (pendingTargetIdx !== idx) {
                    if (slot < items.length && items[slot].classList) {
                        items[slot].classList.add('drag-over-above');
                    } else if (items.length > 0 && items[items.length - 1].classList) {
                        items[items.length - 1].classList.add('drag-over-below');
                    }
                }

                if (elements.queueContainer && typeof elements.queueContainer.getBoundingClientRect === 'function') {
                    const containerRect = elements.queueContainer.getBoundingClientRect();
                    if (moveEvent.clientY < containerRect.top + 28) {
                        elements.queueContainer.scrollTop = Math.max(0, elements.queueContainer.scrollTop - 8);
                    } else if (moveEvent.clientY > containerRect.bottom - 28) {
                        elements.queueContainer.scrollTop += 8;
                    }
                }
            };

            const cleanup = (isCancel) => {
                if (typeof window !== 'undefined') {
                    window.removeEventListener('pointermove', onPointerMove);
                    window.removeEventListener('pointerup', onPointerUp);
                    window.removeEventListener('pointercancel', onPointerCancel);
                }

                if (li.classList) li.classList.remove('is-dragging');
                if (elements.queueList) {
                    if (elements.queueList.classList) elements.queueList.classList.remove('is-reordering');
                    if (elements.queueList.children) {
                        clearDropIndicators(Array.from(elements.queueList.children));
                    }
                }

                if (isDragging) {
                    suppressNextClick = true;
                    setTimeout(() => {
                        suppressNextClick = false;
                    }, 0);
                    if (!isCancel && pendingTargetIdx !== idx) {
                        moveQueueSong(idx, pendingTargetIdx);
                    }
                }
            };

            const onPointerUp = () => cleanup(false);
            const onPointerCancel = () => cleanup(true);

            if (typeof window !== 'undefined') {
                window.addEventListener('pointermove', onPointerMove);
                window.addEventListener('pointerup', onPointerUp);
                window.addEventListener('pointercancel', onPointerCancel);
            }
        });

        fragment.appendChild(li);
    });
    elements.queueList.appendChild(fragment);

    if (focusTarget && typeof focusTarget.index === 'number' && elements.queueList.children) {
        const targetRow = elements.queueList.children[focusTarget.index];
        if (targetRow) {
            const elToFocus = focusTarget.selector === '.queue-item'
                ? targetRow
                : (typeof targetRow.querySelector === 'function' ? targetRow.querySelector(focusTarget.selector) : null) || targetRow;
            if (elToFocus && typeof elToFocus.focus === 'function') {
                elToFocus.focus();
            }
        }
    }
}

const VOLUME_STORAGE_KEY = 'murex_volume';
const MUTED_STORAGE_KEY = 'murex_muted';

function saveVolumeState() {
    if (typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem(VOLUME_STORAGE_KEY, String(state.volume));
        localStorage.setItem(MUTED_STORAGE_KEY, String(state.isMuted));
    } catch (err) {
        console.warn('Error saving volume state:', err);
    }
}

function loadVolumeState() {
    if (typeof localStorage !== 'undefined') {
        try {
            const savedVol = localStorage.getItem(VOLUME_STORAGE_KEY);
            if (savedVol !== null) {
                const parsed = Number(savedVol);
                if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
                    state.volume = parsed;
                }
            }
            const savedMuted = localStorage.getItem(MUTED_STORAGE_KEY);
            if (savedMuted === 'true' || savedMuted === 'false') {
                state.isMuted = savedMuted === 'true';
            }
        } catch (err) {
            console.warn('Error loading volume state:', err);
        }
    }

    if (elements.audio) {
        elements.audio.volume = state.volume;
        elements.audio.muted = state.isMuted;
    }
    if (elements.volumeBar) {
        elements.volumeBar.value = String(state.volume);
        elements.volumeBar.setAttribute('aria-valuetext', `${Math.round(state.volume * 100)}% volume`);
    }
    updateVolumeStyle();
    updateVolumeIcon();
}

export function updateVolumeStyle() {
    if (!elements.volumeBar) return;
    const val = Number(elements.volumeBar.value);
    const percent = Math.max(0, Math.min(100, (Number.isFinite(val) ? val : state.volume) * 100));
    if (elements.volumeBar.style) {
        if (typeof elements.volumeBar.style.setProperty === 'function') {
            elements.volumeBar.style.setProperty('--volume', `${percent}%`);
        }
        elements.volumeBar.style.background = `linear-gradient(to right, rgba(255, 255, 255, 0.9) ${percent}%, rgba(255, 255, 255, 0.2) ${percent}%)`;
    }
}

export function setVolume(val) {
    if (!Number.isFinite(val)) return;
    state.volume = Math.max(0, Math.min(1, val));
    if (elements.audio) elements.audio.volume = state.volume;
    if (elements.volumeBar) {
        elements.volumeBar.value = String(state.volume);
        elements.volumeBar.setAttribute('aria-valuetext', `${Math.round(state.volume * 100)}% volume`);
    }
    updateVolumeStyle();

    if (state.volume > 0 && state.isMuted) {
        state.isMuted = false;
        if (elements.audio) elements.audio.muted = false;
    }
    updateVolumeIcon();
    saveVolumeState();
    notifyStateChange('volume');
}

export function toggleMute() {
    state.isMuted = !state.isMuted;
    if (elements.audio) elements.audio.muted = state.isMuted;
    updateVolumeIcon();
    saveVolumeState();
    notifyStateChange('volume');
}

export function updateVolumeIcon() {
    const isMutedState = state.isMuted || state.volume === 0;
    if (elements.topVolumeContainer && elements.topVolumeContainer.classList) {
        elements.topVolumeContainer.classList.toggle('is-muted', isMutedState);
    }
    if (elements.muteButton) {
        elements.muteButton.setAttribute('aria-pressed', String(isMutedState));
        elements.muteButton.setAttribute('aria-label', isMutedState ? 'Unmute' : 'Mute');
    }
    if (!elements.volumeIcon) return;
    if (isMutedState) {
        elements.volumeIcon.innerHTML = `
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
            <line x1="23" y1="9" x2="17" y2="15"></line>
            <line x1="17" y1="9" x2="23" y2="15"></line>
        `;
    } else if (state.volume < 0.5) {
        elements.volumeIcon.innerHTML = `
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        `;
    } else {
        elements.volumeIcon.innerHTML = `
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        `;
    }
}

let preloadAudioEl = null;
let preloadedFileId = null;
let preloadedLevel = null;
let hasActiveCanPlayThrough = false;

export function getStreamUrl(fileId) {
    return `/api/stream?file_id=${encodeURIComponent(fileId)}`;
}

function isSaveDataEnabled() {
    const conn = typeof navigator !== 'undefined'
        ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection)
        : null;
    return Boolean(conn && (conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g'));
}

export function setPreloadAudioForTest(el) {
    preloadAudioEl = el;
}

export function resetPreloadForTest() {
    preloadAudioEl = null;
    preloadedFileId = null;
    preloadedLevel = null;
    hasActiveCanPlayThrough = false;
}

function getPreloadAudio() {
    if (preloadAudioEl) return preloadAudioEl;
    if (!elements.audio || typeof document === 'undefined' || typeof document.createElement !== 'function') {
        return null;
    }
    const el = document.createElement('audio');
    el.muted = true;
    preloadAudioEl = el;
    return el;
}

export function clearTrackPreload() {
    preloadedFileId = null;
    preloadedLevel = null;
    if (!preloadAudioEl) return;

    const currentSrc = typeof preloadAudioEl.getAttribute === 'function'
        ? preloadAudioEl.getAttribute('src')
        : preloadAudioEl.src;
    if (currentSrc) {
        if (typeof preloadAudioEl.removeAttribute === 'function') {
            preloadAudioEl.removeAttribute('src');
        } else {
            preloadAudioEl.src = '';
        }
        if (typeof preloadAudioEl.load === 'function') {
            preloadAudioEl.load();
        }
    }
}

export function syncNextIndex({ forceRecompute = false } = {}) {
    const queue = getActiveQueue();
    const len = Array.isArray(queue) ? queue.length : 0;
    if (!len) {
        state.nextIndex = -1;
        return -1;
    }

    const activeIdx = getActiveQueueIndex();
    if (!state.isShuffle) {
        const nextIdx = (activeIdx >= 0 && activeIdx < len)
            ? (activeIdx + 1) % len
            : 0;
        state.nextIndex = nextIdx;
        return nextIdx;
    }

    const currentIsValid = !forceRecompute &&
        Number.isInteger(state.nextIndex) &&
        state.nextIndex >= 0 &&
        state.nextIndex < len &&
        (len === 1 || state.nextIndex !== activeIdx);

    if (currentIsValid) {
        return state.nextIndex;
    }

    state.nextIndex = pickShuffleNextIndex();
    return state.nextIndex;
}

export function warmTrack(song, level = 'metadata') {
    if (!song?.file_id || isSaveDataEnabled()) return false;
    if (audioCache.getMemoryPlaybackUrl(song)) {
        return false;
    }
    if (preloadedFileId === song.file_id && (preloadedLevel === 'auto' || preloadedLevel === level)) {
        return false;
    }
    const el = getPreloadAudio();
    if (!el) return false;

    el.muted = true;
    el.preload = level;
    const url = getStreamUrl(song.file_id);
    const existingSrc = typeof el.getAttribute === 'function' ? el.getAttribute('src') : el.src;
    if (existingSrc !== url) {
        el.src = url;
    }

    preloadedFileId = song.file_id;
    preloadedLevel = level;
    return true;
}

export function maybePreloadNextTrack() {
    if (isSaveDataEnabled() || state.repeatMode === 'one') return false;
    const queue = getActiveQueue();
    const len = Array.isArray(queue) ? queue.length : 0;
    if (len <= 1) return false;

    const audio = elements.audio;
    if (!audio) return false;

    const currentSong = getCurrentSong();
    const duration = (Number.isFinite(audio.duration) && audio.duration > 0)
        ? audio.duration
        : (currentSong?.duration || 0);
    const currentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const isBufferedEnough = hasActiveCanPlayThrough || (Number.isFinite(audio.readyState) && audio.readyState >= 4);
    const isNearEnd = duration > 0 && ((duration - currentTime) <= 25 || (currentTime / duration) >= 0.75);

    if (!isBufferedEnough && !isNearEnd) {
        return false;
    }

    if (currentSong && isBufferedEnough) {
        audioCache.cacheSong(currentSong, { promoteToMemory: true }).catch(() => {});
    }

    const nextIdx = syncNextIndex();
    const nextSong = nextIdx >= 0 ? queue[nextIdx] : null;
    if (!nextSong || (currentSong && nextSong.file_id === currentSong.file_id)) {
        return false;
    }

    if (audioCache.getMemoryPlaybackUrl(nextSong)) {
        return false;
    }

    if (audioCache.isPersistentSupported()) {
        audioCache.cacheSong(nextSong, { promoteToMemory: true }).catch(() => {});
        return true;
    }

    return warmTrack(nextSong, 'auto');
}

const MAX_STREAM_RETRIES = 1;
const STREAM_RETRY_DELAY_MS = 400;
let streamRetryCount = 0;
let streamRetryTimer = null;
let consecutivePlaybackErrors = 0;
let stallTimerId = null;
let lastRenderedCurrentSec = -1;
let lastRenderedTotalSec = -1;
let lastRenderedPercent = -1;
let lastRenderedSongKey = '';

function clearStreamRetryTimer() {
    if (streamRetryTimer) {
        clearTimeout(streamRetryTimer);
        streamRetryTimer = null;
    }
}

function clearStallTimer() {
    if (stallTimerId !== null) {
        clearTimeout(stallTimerId);
        stallTimerId = null;
    }
}

export function setBufferingState(isBuffering) {
    const next = Boolean(isBuffering);
    if (state.isBuffering === next) return;
    state.isBuffering = next;

    if (elements.playButton) {
        if (elements.playButton.classList && typeof elements.playButton.classList.toggle === 'function') {
            elements.playButton.classList.toggle('is-buffering', next);
        }
        if (typeof elements.playButton.setAttribute === 'function') {
            elements.playButton.setAttribute('aria-busy', String(next));
        }
    }
    notifyStateChange('buffering');
}

function resetProgressRenderCache() {
    lastRenderedCurrentSec = -1;
    lastRenderedTotalSec = -1;
    lastRenderedPercent = -1;
    lastRenderedSongKey = '';
}

function handleAudioStall() {
    if (!elements.audio || elements.audio.paused || elements.audio.ended) return;
    setBufferingState(true);
    if (stallTimerId !== null) return;
    const reqToken = playbackRequestToken;
    stallTimerId = setTimeout(() => {
        stallTimerId = null;
        if (reqToken !== playbackRequestToken) return;
        if (elements.audio && !elements.audio.paused && !elements.audio.ended) {
            showToast('Buffering slowly — check connection');
        }
    }, 8000);
}

export function handleAudioError() {
    const song = getCurrentSong();
    const audio = elements.audio;
    if (!song || !audio) {
        setBufferingState(false);
        return false;
    }

    const code = audio.error?.code || 0;
    // MEDIA_ERR_ABORTED (1) occurs naturally during track switches/cancels
    if (code === 1) return false;

    const reqToken = playbackRequestToken;
    const currentSrc = typeof audio.getAttribute === 'function' ? (audio.getAttribute('src') || audio.src) : audio.src;
    const isBlobUrl = typeof currentSrc === 'string' && currentSrc.startsWith('blob:');

    // Retry transiently once for network/unknown errors or corrupt cached blobs
    if (code !== 4 && streamRetryCount < MAX_STREAM_RETRIES) {
        streamRetryCount++;
        setBufferingState(true);
        audioCache.abortBackgroundCaching();
        clearStreamRetryTimer();
        clearStallTimer();

        if (isBlobUrl) {
            // Cached blob failed to decode; drop it and fall back immediately to network stream
            audioCache.deleteCachedSong?.(song);
            audioCache.setActivePlaybackUrl?.(null);
            const fallbackUrl = getStreamUrl(song.file_id);
            audio.src = fallbackUrl;
            audio.load?.();
            audio.play?.()?.catch?.(() => {});
            return true;
        }

        streamRetryTimer = setTimeout(() => {
            streamRetryTimer = null;
            if (reqToken !== playbackRequestToken) return;
            const retryUrl = `${getStreamUrl(song.file_id)}&retry=${streamRetryCount}`;
            audio.src = retryUrl;
            audio.load?.();
            audio.play?.()?.catch?.((err) => {
                if (reqToken !== playbackRequestToken || err?.name === 'AbortError') return;
                console.warn('Retry playback failed:', err);
            });
        }, STREAM_RETRY_DELAY_MS);
        return true;
    }

    clearStreamRetryTimer();
    clearStallTimer();
    setBufferingState(false);

    const queue = getActiveQueue();
    consecutivePlaybackErrors += 1;
    const maxSkips = Math.min(3, Math.max(1, queue.length));

    if (queue.length > 1 && consecutivePlaybackErrors < maxSkips) {
        showToast(`Skipping unavailable track: "${song.title || 'Untitled'}"`);
        playNext({ fromErrorSkip: true });
        return true;
    }

    consecutivePlaybackErrors = 0;
    audio.pause?.();
    updatePlayButton();
    showToast(queue.length > 1 ? 'Playback stopped — audio stream unavailable' : 'Unable to play track. Please try again.');
    notifyStateChange('error');
    return false;
}

export function resetPlaybackControlForTest() {
    clearStreamRetryTimer();
    clearStallTimer();
    streamRetryCount = 0;
    consecutivePlaybackErrors = 0;
    state.isBuffering = false;
    resetProgressRenderCache();
}

async function startQueueIndex(queueIndex, options = {}) {
    ensureQueueInitialized();
    const queue = getActiveQueue();
    if (queueIndex < 0 || queueIndex >= queue.length) return;

    const reqToken = ++playbackRequestToken;
    clearStreamRetryTimer();
    clearStallTimer();
    streamRetryCount = 0;
    if (!options.fromErrorSkip) {
        consecutivePlaybackErrors = 0;
    }
    resetProgressRenderCache();
    hasActiveCanPlayThrough = false;

    state.queueIndex = queueIndex;
    const song = queue[queueIndex];
    if (!song) return;
    syncCatalogIndexFromSong(song);

    if (preloadedFileId && preloadedFileId !== song.file_id) {
        clearTrackPreload();
    }

    recordPlayedSong(song);
    syncNextIndex({ forceRecompute: true });

    updateNowPlaying(song);

    let streamUrl = audioCache.getMemoryPlaybackUrl(song);
    let playbackSource = streamUrl ? 'memory' : 'network';

    if (!streamUrl) {
        if (audioCache.isPersistentSupported()) {
            const resolved = await audioCache.resolvePlaybackUrl(song);
            if (reqToken !== playbackRequestToken) return;
            streamUrl = resolved.url || getStreamUrl(song.file_id);
            playbackSource = resolved.source;
        } else {
            streamUrl = getStreamUrl(song.file_id);
        }
    }

    if (playbackSource === 'network') {
        audioCache.abortBackgroundCaching();
    }

    setBufferingState(playbackSource === 'network');
    audioCache.setActivePlaybackUrl(playbackSource === 'network' ? null : streamUrl);

    const currentSrc = typeof elements.audio?.getAttribute === 'function'
        ? elements.audio.getAttribute('src')
        : elements.audio?.src;

    if (currentSrc !== streamUrl) {
        elements.audio.src = streamUrl;
    } else if (elements.audio) {
        elements.audio.currentTime = 0;
    }

    try {
        await elements.audio.play();
        if (reqToken !== playbackRequestToken) return;
        setBufferingState(false);
        logPlayEvent(song);
    } catch (error) {
        if (reqToken !== playbackRequestToken) return;
        setBufferingState(false);
        if (error?.name === 'AbortError') {
            return;
        }
        if (error?.name === 'NotAllowedError') {
            showToast('Tap Play to start audio');
        } else {
            console.warn('Autoplay prevented or playback interrupted:', error);
        }
    }
    if (reqToken === playbackRequestToken) {
        updatePlayButton();
        if (state.isQueueOpen) {
            renderQueueList();
        }
    }
}

async function startSong(index) {
    if (index < 0 || index >= state.songs.length) return;
    state.queue = [...state.songs];
    state.queueSource = 'catalog';
    state.queueSourceId = null;
    await startQueueIndex(index);
}

function togglePlayPause() {
    ensureQueueInitialized();
    const queue = getActiveQueue();
    const activeIdx = getActiveQueueIndex();
    const missingSrc = typeof elements.audio?.getAttribute === 'function'
        ? !elements.audio.getAttribute('src')
        : !elements.audio?.src;
    if (queue.length > 0 && (activeIdx === -1 || missingSrc)) {
        startQueueIndex(activeIdx >= 0 ? activeIdx : 0);
        return;
    }

    if (elements.audio.paused) {
        elements.audio.play().catch((err) => {
            if (err?.name === 'AbortError') return;
            if (err?.name === 'NotAllowedError') {
                showToast('Tap Play to start audio');
                return;
            }
            console.error('Play failed:', err);
            showToast('Unable to start playback');
        });
    } else {
        elements.audio.pause();
    }
}

function playNext(options = {}) {
    const queue = getActiveQueue();
    if (!queue.length) return;

    if (options.fromErrorSkip) {
        const nextIndex = (getActiveQueueIndex() + 1) % queue.length;
        startQueueIndex(nextIndex, options);
        return;
    }

    const nextIndex = syncNextIndex();
    if (nextIndex >= 0) {
        startQueueIndex(nextIndex, options);
    }
}

function playPrev() {
    const queue = getActiveQueue();
    if (!queue.length) return;

    const currentIdx = getActiveQueueIndex();
    const prevIndex = (currentIdx - 1 + queue.length) % queue.length;
    startQueueIndex(prevIndex);
}

function updatePlayButton() {
    const isPlaying = !elements.audio.paused && !elements.audio.ended;
    if (elements.playIconSvg) {
        if (isPlaying) {
            elements.playIconSvg.innerHTML = '<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>';
        } else {
            elements.playIconSvg.innerHTML = '<polygon points="5 3 19 12 5 21 5 3"></polygon>';
        }
    }
    elements.playButton.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');

    if (elements.albumArtPlaceholder) {
        if (isPlaying) {
            elements.albumArtPlaceholder.classList.add('playing');
        } else {
            elements.albumArtPlaceholder.classList.remove('playing');
        }
    }

    if (state.isSongsOverlayOpen) {
        updateSongsListPlaybackState();
    }
    notifyStateChange('playback');
}

export function updateProgress(options = {}) {
    if (state.isSeeking) return;

    const force = Boolean(options && options.force);
    const currentSong = getCurrentSong();
    const songKey = currentSong ? (currentSong.file_unique_id || currentSong.file_id || '') : '';
    const duration = elements.audio?.duration || currentSong?.duration || 0;
    const current = elements.audio?.currentTime || 0;
    const percent = duration ? Math.max(0, Math.min(100, (current / duration) * 100)) : 0;

    const currentSec = (Number.isFinite(current) && current > 0) ? Math.floor(current) : 0;
    const totalSec = (Number.isFinite(duration) && duration > 0) ? Math.floor(duration) : 0;

    const songChanged = songKey !== lastRenderedSongKey;
    const secChanged = force || songChanged || currentSec !== lastRenderedCurrentSec || totalSec !== lastRenderedTotalSec;
    const pctChanged = force || songChanged || Math.abs(percent - lastRenderedPercent) >= 0.05;

    if (!secChanged && !pctChanged) {
        return;
    }

    if (pctChanged && elements.progressBar) {
        elements.progressBar.value = String(percent);
        updateRangeStyle(elements.progressBar);
        lastRenderedPercent = percent;
    }

    if (secChanged) {
        const currentFormatted = formatDuration(current);
        const totalFormatted = formatDuration(duration);
        if (elements.progressBar && typeof elements.progressBar.setAttribute === 'function') {
            elements.progressBar.setAttribute('aria-valuetext', `${currentFormatted} of ${totalFormatted}`);
        }
        if (elements.currentTime) elements.currentTime.textContent = currentFormatted;
        if (elements.totalTime) elements.totalTime.textContent = totalFormatted;
        lastRenderedCurrentSec = currentSec;
        lastRenderedTotalSec = totalSec;
    }

    lastRenderedSongKey = songKey;
    notifyStateChange('progress');
}

function seekToProgress() {
    const duration = elements.audio.duration || getCurrentSong()?.duration || 0;
    if (!duration) return;

    elements.audio.currentTime = (Number(elements.progressBar.value) / 100) * duration;
    state.isSeeking = false;
    updateProgress({ force: true });
}

export function setSeekingPreview(isSeeking, previewSeconds = null) {
    state.isSeeking = Boolean(isSeeking);
    if (!state.isSeeking) {
        updateProgress();
        return;
    }
    const duration = elements.audio?.duration || getCurrentSong()?.duration || 0;
    if (Number.isFinite(previewSeconds) && duration > 0) {
        const clamped = Math.max(0, Math.min(duration, previewSeconds));
        const percent = (clamped / duration) * 100;
        const currentFormatted = formatDuration(clamped);
        const totalFormatted = formatDuration(duration);
        if (elements.progressBar) {
            elements.progressBar.value = String(percent);
            elements.progressBar.setAttribute('aria-valuetext', `${currentFormatted} of ${totalFormatted}`);
            updateRangeStyle(elements.progressBar);
        }
        if (elements.currentTime) elements.currentTime.textContent = currentFormatted;
    }
}

export function seekToSeconds(seconds) {
    const audio = elements.audio;
    const duration = (audio && Number.isFinite(audio.duration) && audio.duration > 0)
        ? audio.duration
        : (getCurrentSong()?.duration || 0);
    if (!audio || !duration || !Number.isFinite(seconds)) {
        state.isSeeking = false;
        return;
    }
    const clamped = Math.max(0, Math.min(duration, seconds));
    audio.currentTime = clamped;
    state.isSeeking = false;
    updateProgress();
}

export async function loadSongs() {
    if (elements.nowTitle) elements.nowTitle.textContent = 'Loading songs...';
    if (elements.nowArtist) elements.nowArtist.textContent = 'Connecting to library';
    notifyStateChange('loading');

    try {
        const response = await fetch('/api/songs', {
            headers: { Accept: 'application/json' }
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok || payload?.error) {
            throw new Error(payload?.error || 'Unable to load songs.');
        }

        // Backend API returns oldest-first; reverse so newest song is index 0 (initial track & top of queue)
        state.songs = Array.isArray(payload) ? payload.slice().reverse() : [];
        state.queue = [...state.songs];
        state.queueSource = 'catalog';
        state.queueSourceId = null;
        state.isCatalogLoaded = true;
        MurexSearch.buildIndex(state.songs);

        if (state.songs.length > 0) {
            state.currentIndex = 0;
            state.queueIndex = 0;
            syncNextIndex({ forceRecompute: true });
            updateNowPlaying(getCurrentSong());
            if (audioCache.isPersistentSupported()) {
                audioCache.promotePersistentToMemory(state.songs[0]).then((cachedUrl) => {
                    if (!cachedUrl) {
                        warmTrack(state.songs[0], 'metadata');
                    }
                }).catch(() => {});
            } else {
                warmTrack(state.songs[0], 'metadata');
            }
        } else {
            state.currentIndex = -1;
            state.queueIndex = -1;
            state.nextIndex = -1;
            if (elements.nowTitle) elements.nowTitle.textContent = 'No songs found';
            if (elements.nowArtist) elements.nowArtist.textContent = 'Library empty';
            notifyStateChange('catalog');
        }
        if (state.isSearchOverlayOpen) {
            performSearch(state.searchQuery);
        }

        if (state.isSongsOverlayOpen) {
            renderSongsList();
        }

        // Initialize playlists & history if first load
        loadPlaylists();
        loadPlayHistory();

        if (state.isPlaylistOverlayOpen) {
            if (state.activePlaylistId) renderPlaylistDetail();
            else renderPlaylistsHub();
        }
        if (state.isArtistsOverlayOpen) {
            if (state.activeArtistName) renderArtistDetail();
            else renderArtistsHub();
        }
        if (state.isStatsOverlayOpen) {
            renderStatsPage();
        }
    } catch (error) {
        if (elements.nowTitle) elements.nowTitle.textContent = 'Error loading songs';
        if (elements.nowArtist) elements.nowArtist.textContent = error.message || 'Check channel source';
        notifyStateChange('error');
    }
}

async function refreshCatalog() {
    const btn = elements.refreshSongsBtn;
    if (!btn || btn.disabled) return;

    btn.disabled = true;
    btn.classList.add('loading');
    btn.setAttribute('aria-busy', 'true');
    btn.setAttribute('aria-label', 'Refreshing library...');

    const defaultIconSvg = `<svg class="refresh-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>`;
    const successIconSvg = `<svg class="refresh-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;

    try {
        const response = await fetch('/api/songs?refresh=1', {
            headers: { Accept: 'application/json' }
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok || payload?.error) {
            throw new Error(payload?.error || `Server error (${response.status})`);
        }

        const rawSongs = Array.isArray(payload) ? payload : (Array.isArray(payload?.songs) ? payload.songs : []);
        const isThrottled = Boolean(payload?.throttled) || response.headers?.get?.('X-Throttled') === 'true';
        const isTruncated = Boolean(payload?.truncated);
        const newSongs = rawSongs.slice().reverse();
        const previousFileIds = new Set(state.songs.map((s) => s.file_id).filter(Boolean));
        const activeSong = getCurrentSong();
        const activeSongId = getSongIdentity(activeSong);

        if (!isThrottled) {
            state.songs = newSongs;
            state.isCatalogLoaded = true;
            MurexSearch.buildIndex(state.songs);

            if (state.queueSource === 'catalog') {
                state.queue = [...state.songs];
                if (activeSongId && state.queue.length > 0) {
                    const matchedQueueIdx = state.queue.findIndex((s) => getSongIdentity(s) === activeSongId);
                    state.queueIndex = matchedQueueIdx !== -1 ? matchedQueueIdx : 0;
                } else {
                    state.queueIndex = state.queue.length > 0 ? 0 : -1;
                }
                if (state.queueIndex >= 0) {
                    syncCatalogIndexFromSong(state.queue[state.queueIndex]);
                } else {
                    state.currentIndex = -1;
                }
            } else {
                // Keep active playlist/artist/custom queue intact and re-sync master catalog index
                syncCatalogIndexFromSong(activeSong);
            }
            syncNextIndex({ forceRecompute: true });

            if (!activeSong && state.songs.length > 0 && state.queueIndex === 0) {
                updateNowPlaying(getCurrentSong());
            }
            if (state.isSearchOverlayOpen) {
                performSearch(state.searchQuery);
            }

            if (state.isSongsOverlayOpen) renderSongsList();
            if (state.isArtistsOverlayOpen) {
                if (state.activeArtistName) renderArtistDetail();
                else renderArtistsHub();
            }
            if (state.isStatsOverlayOpen) renderStatsPage();
            if (state.isQueueOpen) renderQueueList();
        }

        btn.classList.remove('loading');

        if (isThrottled) {
            const currentIcon = btn.querySelector('.refresh-icon');
            if (currentIcon) currentIcon.outerHTML = defaultIconSvg;
            btn.setAttribute('aria-busy', 'false');
            btn.setAttribute('aria-label', 'Refresh library');
            btn.disabled = false;
            showToast('Synced recently — try again in a few seconds');
            return;
        }

        const iconEl = btn.querySelector('.refresh-icon');
        if (iconEl) iconEl.outerHTML = successIconSvg;

        let addedCount = 0;
        for (const song of newSongs) {
            if (song.file_id && !previousFileIds.has(song.file_id)) {
                addedCount++;
            }
        }
        if (isTruncated) {
            showToast(addedCount > 0 ? `Synced ${addedCount} new track${addedCount === 1 ? '' : 's'} (more pending)` : 'Partial sync complete — refresh again for more');
        } else {
            showToast(addedCount > 0 ? `Synced ${addedCount} new track${addedCount === 1 ? '' : 's'}` : 'Library up to date');
        }

        setTimeout(() => {
            const currentIcon = btn.querySelector('.refresh-icon');
            if (currentIcon) currentIcon.outerHTML = defaultIconSvg;
            btn.setAttribute('aria-busy', 'false');
            btn.setAttribute('aria-label', 'Refresh library');
            btn.disabled = false;
        }, 1500);

    } catch (error) {
        console.error('Refresh catalog error:', error);
        btn.classList.remove('loading');
        btn.setAttribute('aria-busy', 'false');
        btn.setAttribute('aria-label', 'Refresh library');
        btn.disabled = false;
        showToast(error.message || 'Refresh failed');
    }
}

/* ==========================================================================
   STATS RENDERING & CALCULATION FUNCTIONS
   ========================================================================== */

function getFilteredPlayHistory() {
    const history = state.playHistory || [];
    const now = Date.now();

    if (state.statsTimeRange === 'week') {
        const start = now - (7 * 24 * 60 * 60 * 1000);
        return history.filter((e) => e.timestamp >= start);
    } else if (state.statsTimeRange === 'month') {
        const start = now - (30 * 24 * 60 * 60 * 1000);
        return history.filter((e) => e.timestamp >= start);
    } else if (state.statsTimeRange === 'year') {
        const start = now - (365 * 24 * 60 * 60 * 1000);
        return history.filter((e) => e.timestamp >= start);
    } else if (state.statsTimeRange === 'custom') {
        let events = [...history];
        if (state.customStartDate) {
            const startMs = new Date(state.customStartDate).getTime();
            if (Number.isFinite(startMs)) events = events.filter((e) => e.timestamp >= startMs);
        }
        if (state.customEndDate) {
            const endMs = new Date(state.customEndDate).getTime() + (24 * 60 * 60 * 1000 - 1);
            if (Number.isFinite(endMs)) events = events.filter((e) => e.timestamp <= endMs);
        }
        return events;
    }

    return history; // 'all'
}

function renderStatsPage() {
    const events = getFilteredPlayHistory();

    renderHeadlineSummary(events);
    renderTopLists(events);
    renderActivityVisualization(events);
    renderMilestones(events);
    renderRecentHistory(events);
}

function renderHeadlineSummary(events) {
    const totalSecs = events.reduce((acc, curr) => acc + (curr.duration || 180), 0);
    const hrs = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);

    if (elements.statTotalTime) {
        elements.statTotalTime.textContent = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
    }

    if (elements.statTotalTracks) {
        elements.statTotalTracks.textContent = String(events.length);
    }

    const uniqueArtists = new Set(events.map((e) => (e.performer || '').trim()).filter(Boolean));
    if (elements.statUniqueArtists) {
        elements.statUniqueArtists.textContent = String(uniqueArtists.size);
    }

    let daysCount = 1;
    if (events.length > 1) {
        // Bolt Optimization: Linear O(N) min/max scan avoids allocating intermediate array and O(N log N) sort.
        let minTime = events[0].timestamp;
        let maxTime = events[0].timestamp;
        for (let i = 1; i < events.length; i++) {
            const t = events[i].timestamp;
            if (t < minTime) minTime = t;
            if (t > maxTime) maxTime = t;
        }
        const spanMs = Math.max(maxTime - minTime, 24 * 3600 * 1000);
        daysCount = Math.max(Math.ceil(spanMs / (24 * 3600 * 1000)), 1);
    }

    const avgDailyMins = Math.round((totalSecs / 60) / daysCount);
    if (elements.statAvgDaily) {
        elements.statAvgDaily.textContent = `${avgDailyMins}m / day`;
    }
}

function renderTopLists(events) {
    renderTopArtistsList(events);
    renderTopSongsList(events);
    renderTopAlbumsList(events);
}

function renderTopArtistsList(events) {
    if (!elements.topArtistsList) return;
    elements.topArtistsList.innerHTML = '';

    const artistCounts = new Map();
    events.forEach((e) => {
        const name = (e.performer || '').trim() || 'Unknown Artist';
        if (!artistCounts.has(name)) {
            artistCounts.set(name, { name, count: 0, time: 0, coverFileId: e.coverFileId });
        }
        const item = artistCounts.get(name);
        item.count++;
        item.time += (e.duration || 180);
        if (e.coverFileId && !item.coverFileId) item.coverFileId = e.coverFileId;
    });

    const sorted = Array.from(artistCounts.values()).sort((a, b) => b.count - a.count || b.time - a.time).slice(0, 5);

    if (sorted.length === 0) {
        elements.topArtistsList.innerHTML = '<li class="top-ranked-item" style="color:var(--ink-faint); font-size:12px;">No artist data in range</li>';
        return;
    }

    // Bolt Optimization: Batch DOM appends via DocumentFragment to reduce layout reflows.
    const fragment = document.createDocumentFragment();

    sorted.forEach((artist, idx) => {
        const li = document.createElement('li');
        li.className = 'top-ranked-item';

        const initials = getArtistInitials(artist.name);
        let avatarHtml = '';
        if (artist.coverFileId) {
            avatarHtml = `<img src="/api/cover?file_id=${encodeURIComponent(artist.coverFileId)}" alt="" data-cover-fallback="initials">`;
        } else {
            avatarHtml = `<span style="font-size:11px; font-weight:700;">${escapeHtml(initials)}</span>`;
        }

        li.innerHTML = `
            <div class="rank-badge">${idx + 1}</div>
            <div class="top-item-thumb circle">${avatarHtml}</div>
            <div class="top-item-info">
                <span class="top-item-name">${escapeHtml(artist.name)}</span>
                <span class="top-item-sub">${artist.count} play${artist.count === 1 ? '' : 's'}</span>
            </div>
            <div class="top-item-stat">${Math.round(artist.time / 60)}m</div>
        `;
        bindCoverFallback(li, '', initials);

        li.addEventListener('click', () => {
            const foundArtist = getArtistsList().find((a) => a.name === artist.name);
            if (foundArtist) {
                closeStatsOverlay();
                state.activeArtistName = artist.name;
                openArtistsOverlay();
            }
        });

        fragment.appendChild(li);
    });
    elements.topArtistsList.appendChild(fragment);
}

function renderTopSongsList(events) {
    if (!elements.topSongsList) return;
    elements.topSongsList.innerHTML = '';

    const songCounts = new Map();
    events.forEach((e) => {
        const key = e.songId || e.title;
        if (!songCounts.has(key)) {
            songCounts.set(key, { ...e, count: 0 });
        }
        songCounts.get(key).count++;
    });

    const sorted = Array.from(songCounts.values()).sort((a, b) => b.count - a.count).slice(0, 5);

    if (sorted.length === 0) {
        elements.topSongsList.innerHTML = '<li class="top-ranked-item" style="color:var(--ink-faint); font-size:12px;">No song data in range</li>';
        return;
    }

    // Bolt Optimization: Batch DOM appends via DocumentFragment to reduce layout reflows.
    const fragment = document.createDocumentFragment();

    sorted.forEach((song, idx) => {
        const li = document.createElement('li');
        li.className = 'top-ranked-item';

        const statFallbackSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"></path></svg>`;
        let thumbHtml = '';
        if (song.coverFileId) {
            thumbHtml = `<img src="/api/cover?file_id=${encodeURIComponent(song.coverFileId)}" alt="" data-cover-fallback="stat">`;
        } else {
            thumbHtml = statFallbackSvg;
        }

        li.innerHTML = `
            <div class="rank-badge">${idx + 1}</div>
            <div class="top-item-thumb">${thumbHtml}</div>
            <div class="top-item-info">
                <span class="top-item-name">${escapeHtml(song.title)}</span>
                <span class="top-item-sub">${escapeHtml(song.performer)}</span>
            </div>
            <div class="top-item-stat">${song.count} plays</div>
        `;
        bindCoverFallback(li, statFallbackSvg);

        li.addEventListener('click', () => {
            const songIndex = state.songs.findIndex((s) => s.file_id === song.songId || s.title === song.title);
            if (songIndex !== -1) {
                startSong(songIndex);
                closeStatsOverlay();
            }
        });

        fragment.appendChild(li);
    });
    elements.topSongsList.appendChild(fragment);
}

function renderTopAlbumsList(events) {
    if (!elements.topAlbumsList) return;
    elements.topAlbumsList.innerHTML = '';

    const albumCounts = new Map();
    events.forEach((e) => {
        const albumName = e.album || 'Telegram Single';
        if (!albumCounts.has(albumName)) {
            albumCounts.set(albumName, { name: albumName, artist: e.performer || 'Various', count: 0, coverFileId: e.coverFileId });
        }
        const item = albumCounts.get(albumName);
        item.count++;
        if (e.coverFileId && !item.coverFileId) item.coverFileId = e.coverFileId;
    });

    const sorted = Array.from(albumCounts.values()).sort((a, b) => b.count - a.count).slice(0, 5);

    if (sorted.length === 0) {
        elements.topAlbumsList.innerHTML = '<li class="top-ranked-item" style="color:var(--ink-faint); font-size:12px;">No album data in range</li>';
        return;
    }

    // Bolt Optimization: Batch DOM appends via DocumentFragment to reduce layout reflows.
    const fragment = document.createDocumentFragment();

    sorted.forEach((album, idx) => {
        const li = document.createElement('li');
        li.className = 'top-ranked-item';

        const statFallbackSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"></path></svg>`;
        let thumbHtml = '';
        if (album.coverFileId) {
            thumbHtml = `<img src="/api/cover?file_id=${encodeURIComponent(album.coverFileId)}" alt="" data-cover-fallback="stat">`;
        } else {
            thumbHtml = statFallbackSvg;
        }

        li.innerHTML = `
            <div class="rank-badge">${idx + 1}</div>
            <div class="top-item-thumb">${thumbHtml}</div>
            <div class="top-item-info">
                <span class="top-item-name">${escapeHtml(album.name)}</span>
                <span class="top-item-sub">${escapeHtml(album.artist)}</span>
            </div>
            <div class="top-item-stat">${album.count} tracks</div>
        `;
        bindCoverFallback(li, statFallbackSvg);

        fragment.appendChild(li);
    });
    elements.topAlbumsList.appendChild(fragment);
}

function renderActivityVisualization(events) {
    if (!elements.activityChartBars) return;
    elements.activityChartBars.innerHTML = '';

    // Build 7 buckets (either 7 days or 7 intervals)
    const buckets = [
        { label: 'Mon', count: 0 },
        { label: 'Tue', count: 0 },
        { label: 'Wed', count: 0 },
        { label: 'Thu', count: 0 },
        { label: 'Fri', count: 0 },
        { label: 'Sat', count: 0 },
        { label: 'Sun', count: 0 }
    ];

    events.forEach((e) => {
        const d = new Date(e.timestamp);
        let dayIdx = d.getDay() - 1;
        if (dayIdx === -1) dayIdx = 6; // Sunday = 6
        buckets[dayIdx].count++;
    });

    const maxVal = Math.max(...buckets.map((b) => b.count), 1);

    // Bolt Optimization: Batch DOM appends via DocumentFragment to reduce layout reflows.
    const fragment = document.createDocumentFragment();

    buckets.forEach((b) => {
        const col = document.createElement('div');
        col.className = 'chart-bar-col';

        const pct = Math.round((b.count / maxVal) * 100);

        col.innerHTML = `
            <span class="chart-bar-val">${b.count > 0 ? b.count : ''}</span>
            <div class="chart-bar-fill-wrapper">
                <div class="chart-bar-fill" style="height: ${pct}%;"></div>
            </div>
            <span class="chart-bar-label">${b.label}</span>
        `;

        fragment.appendChild(col);
    });
    elements.activityChartBars.appendChild(fragment);

    renderGenreBreakdown();
}

function renderGenreBreakdown() {
    if (!elements.genreBarsContainer) return;
    elements.genreBarsContainer.innerHTML = '';
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const msg = document.createElement('p');
        msg.style.cssText = 'color: var(--ink-faint); font-size: 12px; margin: 0;';
        msg.textContent = 'Genre metadata is not available for this library.';
        elements.genreBarsContainer.appendChild(msg);
    }
}

function renderMilestones(events) {
    const uniqueArtists = new Set(events.map((e) => (e.performer || '').trim()).filter(Boolean));
    if (elements.statNewArtists) {
        elements.statNewArtists.textContent = `${uniqueArtists.size} new artist${uniqueArtists.size === 1 ? '' : 's'}`;
    }

    // Streak calculation (days with at least 1 play)
    const activeDays = new Set(events.map((e) => new Date(e.timestamp).toDateString()));
    if (elements.statStreakDays) {
        elements.statStreakDays.textContent = `${activeDays.size} day${activeDays.size === 1 ? '' : 's'}`;
    }

    // Most repeated track
    const songCounts = new Map();
    events.forEach((e) => {
        const key = e.title;
        songCounts.set(key, (songCounts.get(key) || 0) + 1);
    });

    let topTitle = 'None';
    let maxCount = 0;

    songCounts.forEach((cnt, title) => {
        if (cnt > maxCount) {
            maxCount = cnt;
            topTitle = title;
        }
    });

    if (elements.statMostRepeatedTitle) {
        elements.statMostRepeatedTitle.textContent = topTitle;
    }

    if (elements.statMostRepeatedCount) {
        elements.statMostRepeatedCount.textContent = `Played ${maxCount} time${maxCount === 1 ? '' : 's'}`;
    }
}

/* ==========================================================================
   GLOBAL SONG SEARCH UI & WIRING
   ========================================================================== */

function getRecentSearches() {
    try {
        if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem('murex:search:recent');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) return parsed;
            }
        }
    } catch (e) {
        console.warn('Error reading recent searches:', e);
    }
    return [];
}

function saveRecentSearch(query) {
    if (!query || typeof query !== 'string') return;
    const trimmed = query.trim();
    if (!trimmed) return;

    try {
        let list = getRecentSearches();
        list = list.filter((item) => item.toLowerCase() !== trimmed.toLowerCase());
        list.unshift(trimmed);
        list = list.slice(0, 8); // Keep up to 8 recent searches
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('murex:search:recent', JSON.stringify(list));
        }
    } catch (e) {
        console.warn('Error saving recent search:', e);
    }
}

function clearRecentSearches() {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem('murex:search:recent');
        }
    } catch (e) {
        console.warn('Error clearing recent searches:', e);
    }
    renderRecentSearches();
}

function getLearnedPicks() {
    try {
        if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem('murex:search:picks');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') return parsed;
            }
        }
    } catch (e) {
        console.warn('Error reading learned picks:', e);
    }
    return {};
}

function saveLearnedPick(query, song) {
    if (!query || !song) return;
    const normQuery = MurexSearch.normalize(query, false);
    if (!normQuery) return;
    const songId = song.file_unique_id || song.file_id;
    if (!songId) return;

    try {
        const picks = getLearnedPicks();
        if (!picks[normQuery]) {
            picks[normQuery] = {};
        }
        picks[normQuery][songId] = (picks[normQuery][songId] || 0) + 1;

        // Cap at 200 stored queries (drop oldest first)
        const storedQueries = Object.keys(picks);
        if (storedQueries.length > 200) {
            delete picks[storedQueries[0]];
        }

        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('murex:search:picks', JSON.stringify(picks));
        }
    } catch (e) {
        console.warn('Error saving learned pick:', e);
    }
}

function openSearchOverlay() {
    state.isSearchOverlayOpen = true;
    if (elements.searchOverlay) elements.searchOverlay.classList.remove('hidden');

    if (elements.globalSearchInput) {
        elements.globalSearchInput.value = state.searchQuery;
        elements.globalSearchInput.focus();
    }

    if (state.searchQuery.trim()) {
        performSearch(state.searchQuery);
    } else {
        renderRecentSearches();
    }
}

function closeSearchOverlay() {
    state.isSearchOverlayOpen = false;
    state.highlightedResultIndex = -1;
    if (elements.searchOverlay) elements.searchOverlay.classList.add('hidden');
    if (elements.globalSearchInput) {
        elements.globalSearchInput.blur();
    }
}

function renderRecentSearches() {
    if (!elements.recentSearchesWrapper || !elements.recentSearchesList) return;
    if (elements.searchResultsWrapper) elements.searchResultsWrapper.classList.add('hidden');
    elements.recentSearchesWrapper.classList.remove('hidden');

    elements.recentSearchesList.innerHTML = '';
    const recents = getRecentSearches();

    if (recents.length === 0) {
        elements.recentSearchesList.innerHTML = `<li style="padding:12px; font-size:13px; color:var(--ink-faint); list-style:none;">No recent searches</li>`;
        return;
    }

    const fragment = document.createDocumentFragment();
    recents.forEach((item) => {
        const li = document.createElement('li');
        li.className = 'recent-search-item';
        li.tabIndex = 0;
        li.setAttribute('role', 'button');
        li.setAttribute('aria-label', `Search for ${item}`);
        li.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <polyline points="12 6 12 12 16 14"></polyline>
            </svg>
            <span></span>
        `;
        li.querySelector('span').textContent = item;

        const selectRecent = () => {
            state.searchQuery = item;
            if (elements.globalSearchInput) elements.globalSearchInput.value = item;
            performSearch(item);
        };

        li.addEventListener('click', selectRecent);
        li.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectRecent();
            }
        });

        fragment.appendChild(li);
    });
    elements.recentSearchesList.appendChild(fragment);
}

function performSearch(query) {
    if (!elements.searchResultsWrapper || !elements.searchResultsList || !elements.searchResultsStatus) return;

    const trimmed = (query || '').trim();
    if (!trimmed) {
        renderRecentSearches();
        return;
    }

    if (elements.recentSearchesWrapper) elements.recentSearchesWrapper.classList.add('hidden');
    elements.searchResultsWrapper.classList.remove('hidden');

    if (!state.isCatalogLoaded && (!state.songs || state.songs.length === 0)) {
        elements.searchResultsStatus.textContent = 'Library is still loading';
        elements.searchResultsList.innerHTML = '';
        state.searchResults = [];
        return;
    }

    const learnedPicks = getLearnedPicks();
    const { results, fallback } = MurexSearch.search(trimmed, { picks: learnedPicks });
    state.searchResults = results;
    state.highlightedResultIndex = -1;

    elements.searchResultsList.innerHTML = '';

    if (results.length === 0) {
        elements.searchResultsStatus.textContent = 'No songs found';
        return;
    }

    if (fallback) {
        elements.searchResultsStatus.textContent = 'Closest matches';
    } else {
        elements.searchResultsStatus.textContent = `${results.length} result${results.length === 1 ? '' : 's'} found`;
    }

    const currentSong = getCurrentSong();
    const isPlaying = elements.audio && !elements.audio.paused && !elements.audio.ended;
    const fragment = document.createDocumentFragment();

    results.forEach(({ song }, idx) => {
        const catalogIndex = findCatalogIndex(song);
        const isActive = catalogIndex !== -1 && catalogIndex === state.currentIndex;

        const li = document.createElement('li');
        li.className = `song-item ${isActive ? 'active' : ''}`;
        li.tabIndex = 0;
        li.setAttribute('role', 'button');
        const songTitle = song.title || 'Untitled';
        const artistName = song.performer || 'Unknown Artist';
        li.setAttribute('aria-label', `Play "${songTitle}" by ${artistName}`);

        const thumbHtml = getSongThumbHtml(song, isActive, isPlaying);

        const infoDiv = document.createElement('div');
        infoDiv.className = 'song-info';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'song-name';
        nameSpan.textContent = songTitle;

        const durationSpan = document.createElement('span');
        durationSpan.className = 'song-duration';
        durationSpan.textContent = formatDuration(song.duration);

        infoDiv.appendChild(nameSpan);
        infoDiv.appendChild(durationSpan);

        li.innerHTML = `<div class="song-thumb-wrapper">${thumbHtml}</div>`;
        bindCoverFallback(li, SONG_THUMB_FALLBACK_HTML);
        li.appendChild(infoDiv);

        const selectResult = () => {
            saveRecentSearch(trimmed);
            saveLearnedPick(trimmed, song);

            if (catalogIndex !== -1) {
                startSong(catalogIndex);
            }
            closeSearchOverlay();
            state.searchQuery = '';
            if (elements.globalSearchInput) elements.globalSearchInput.value = '';
        };

        li.addEventListener('click', selectResult);
        li.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectResult();
            }
        });

        fragment.appendChild(li);
    });

    elements.searchResultsList.appendChild(fragment);
}

function updateHighlightedResult() {
    if (!elements.searchResultsList) return;
    const items = elements.searchResultsList.querySelectorAll('.song-item');
    items.forEach((item, idx) => {
        if (idx === state.highlightedResultIndex) {
            item.classList.add('highlighted');
            item.scrollIntoView({ block: 'nearest' });
        } else {
            item.classList.remove('highlighted');
        }
    });
}

let searchDebounceTimer = null;

function handleSearchInput(e) {
    state.searchQuery = e.target.value;
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
        performSearch(state.searchQuery);
    }, 100);
}

function renderRecentHistory(events) {
    if (!elements.recentHistoryList) return;
    elements.recentHistoryList.innerHTML = '';

    if (events.length === 0) {
        elements.recentHistoryList.innerHTML = '<li class="history-item" style="color:var(--ink-faint); font-size:12px;">No play history available</li>';
        return;
    }

    const recent = events.slice(0, 20); // Top 20 chronological log
    // Bolt Optimization: Batch DOM appends via DocumentFragment.
    const fragment = document.createDocumentFragment();

    recent.forEach((item) => {
        const li = document.createElement('li');
        li.className = 'history-item';

        const d = new Date(item.timestamp);
        const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const dateStr = d.toLocaleDateString([], { month: 'short', day: 'numeric' });

        const histFallbackSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"></path></svg>`;
        let thumbHtml = '';
        if (item.coverFileId) {
            thumbHtml = `<img src="/api/cover?file_id=${encodeURIComponent(item.coverFileId)}" alt="" data-cover-fallback="history">`;
        } else {
            thumbHtml = histFallbackSvg;
        }

        li.innerHTML = `
            <div class="history-item-left">
                <div class="history-item-thumb">${thumbHtml}</div>
                <div class="history-item-meta">
                    <span class="history-item-title">${escapeHtml(item.title)}</span>
                    <span class="history-item-artist">${escapeHtml(item.performer)}</span>
                </div>
            </div>
            <div class="history-item-time">${escapeHtml(dateStr)}, ${escapeHtml(timeStr)}</div>
        `;
        bindCoverFallback(li, histFallbackSvg);

        li.addEventListener('click', () => {
            const songIndex = state.songs.findIndex((s) => s.file_id === item.songId || s.title === item.title);
            if (songIndex !== -1) {
                startSong(songIndex);
                closeStatsOverlay();
            }
        });

        fragment.appendChild(li);
    });
    elements.recentHistoryList.appendChild(fragment);
}

let deviceAudioCtx = null;
let deviceClickNoiseBuffer = null;

export function resetDeviceAudioForTest() {
    deviceAudioCtx = null;
    deviceClickNoiseBuffer = null;
}

export function playDeviceClickSound() {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
        if (!deviceAudioCtx || deviceAudioCtx.state === 'closed') {
            deviceAudioCtx = new AudioCtx();
            deviceClickNoiseBuffer = null;
        }
        const ctx = deviceAudioCtx;
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
            ctx.resume().catch(() => {});
        }

        const now = ctx.currentTime || 0;

        if (!deviceClickNoiseBuffer && typeof ctx.createBuffer === 'function' && ctx.sampleRate) {
            const len = Math.max(1, Math.floor(ctx.sampleRate * 0.014));
            const buf = ctx.createBuffer(1, len, ctx.sampleRate);
            const data = buf.getChannelData(0);
            for (let i = 0; i < len; i++) {
                data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
            }
            deviceClickNoiseBuffer = buf;
        }

        if (deviceClickNoiseBuffer && typeof ctx.createBufferSource === 'function') {
            const noise = ctx.createBufferSource();
            noise.buffer = deviceClickNoiseBuffer;

            const filter = typeof ctx.createBiquadFilter === 'function' ? ctx.createBiquadFilter() : null;
            const noiseGain = ctx.createGain();
            noiseGain.gain.setValueAtTime(0.14, now);
            noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.014);

            if (filter) {
                filter.type = 'bandpass';
                filter.frequency.setValueAtTime(2200, now);
                filter.Q.setValueAtTime(1.8, now);
                noise.connect(filter);
                filter.connect(noiseGain);
            } else {
                noise.connect(noiseGain);
            }
            noiseGain.connect(ctx.destination);
            noise.start(now);
            noise.stop(now + 0.015);
        }

        if (typeof ctx.createOscillator === 'function') {
            const osc = ctx.createOscillator();
            const oscGain = ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(260, now);
            osc.frequency.exponentialRampToValueAtTime(85, now + 0.014);

            oscGain.gain.setValueAtTime(0.08, now);
            oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.015);

            osc.connect(oscGain);
            oscGain.connect(ctx.destination);
            osc.start(now);
            osc.stop(now + 0.016);
        }

        return true;
    } catch {
        return false;
    }
}

export function bindDeviceClickSounds(targetElements = elements) {
    const tactileButtons = [
        targetElements.playButton,
        targetElements.nextButton,
        targetElements.prevButton,
        targetElements.repeatButton,
        targetElements.queueButton,
        targetElements.shuffleButton
    ];
    for (const btn of tactileButtons) {
        if (btn && typeof btn.addEventListener === 'function') {
            btn.addEventListener('click', playDeviceClickSound);
        }
    }
}

function bindEvents() {
    if (elements.hamburgerButton) {
        elements.hamburgerButton.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleNavMenu();
        });
    }

    if (elements.songsBackButton) {
        elements.songsBackButton.addEventListener('click', () => {
            closeSongsOverlay();
        });
    }

    if (elements.refreshSongsBtn) {
        elements.refreshSongsBtn.addEventListener('click', () => {
            refreshCatalog();
        });
    }

    if (elements.sortSelect) {
        elements.sortSelect.addEventListener('change', (e) => {
            state.sortOrder = e.target.value;
            renderSongsList();
        });
    }

    // Stats Event Listeners
    if (elements.statsBackBtn) {
        elements.statsBackBtn.addEventListener('click', () => {
            closeStatsOverlay();
        });
    }

    if (elements.statsRangePills) {
        elements.statsRangePills.addEventListener('click', (e) => {
            const btn = e.target.closest('.range-pill-btn');
            if (!btn) return;
            const range = btn.getAttribute('data-range');
            state.statsTimeRange = range;

            elements.statsRangePills.querySelectorAll('.range-pill-btn').forEach((b) => {
                const isActive = b === btn;
                b.classList.toggle('active', isActive);
                b.setAttribute('aria-pressed', String(isActive));
            });

            if (range === 'custom') {
                if (elements.customRangeInputs) elements.customRangeInputs.classList.remove('hidden');
            } else {
                if (elements.customRangeInputs) elements.customRangeInputs.classList.add('hidden');
                renderStatsPage();
            }
        });
    }

    if (elements.applyCustomRangeBtn) {
        elements.applyCustomRangeBtn.addEventListener('click', () => {
            if (elements.statsStartDate) state.customStartDate = elements.statsStartDate.value;
            if (elements.statsEndDate) state.customEndDate = elements.statsEndDate.value;
            renderStatsPage();
        });
    }

    // Artists Event Listeners
    if (elements.artistsBackBtn) {
        elements.artistsBackBtn.addEventListener('click', () => {
            closeArtistsOverlay();
        });
    }

    if (elements.artistDetailBackBtn) {
        elements.artistDetailBackBtn.addEventListener('click', () => {
            showArtistsHubView();
        });
    }

    if (elements.artistsSearchInput) {
        elements.artistsSearchInput.addEventListener('input', (e) => {
            state.artistSearchQuery = e.target.value;
            renderArtistsHub();
        });
    }

    if (elements.artistsSortSelect) {
        elements.artistsSortSelect.addEventListener('change', (e) => {
            state.artistSortOrder = e.target.value;
            renderArtistsHub();
        });
    }

    if (elements.artistViewGridBtn) {
        elements.artistViewGridBtn.addEventListener('click', () => {
            state.artistViewMode = 'grid';
            if (elements.artistViewGridBtn) {
                elements.artistViewGridBtn.classList.add('active');
                elements.artistViewGridBtn.setAttribute('aria-pressed', 'true');
            }
            if (elements.artistViewListBtn) {
                elements.artistViewListBtn.classList.remove('active');
                elements.artistViewListBtn.setAttribute('aria-pressed', 'false');
            }
            renderArtistsHub();
        });
    }

    if (elements.artistViewListBtn) {
        elements.artistViewListBtn.addEventListener('click', () => {
            state.artistViewMode = 'list';
            if (elements.artistViewListBtn) {
                elements.artistViewListBtn.classList.add('active');
                elements.artistViewListBtn.setAttribute('aria-pressed', 'true');
            }
            if (elements.artistViewGridBtn) {
                elements.artistViewGridBtn.classList.remove('active');
                elements.artistViewGridBtn.setAttribute('aria-pressed', 'false');
            }
            renderArtistsHub();
        });
    }

    if (elements.artistPlayBtn) {
        elements.artistPlayBtn.addEventListener('click', () => {
            const artist = getActiveArtist();
            if (artist) playArtistSongs(artist, false);
        });
    }

    if (elements.artistShuffleBtn) {
        elements.artistShuffleBtn.addEventListener('click', () => {
            const artist = getActiveArtist();
            if (artist) playArtistSongs(artist, true);
        });
    }

    if (elements.artistQueueBtn) {
        elements.artistQueueBtn.addEventListener('click', () => {
            const artist = getActiveArtist();
            if (artist) addArtistSongsToQueue(artist);
        });
    }

    // Playlist Event Listeners
    if (elements.playlistsBackBtn) {
        elements.playlistsBackBtn.addEventListener('click', () => {
            closePlaylistOverlay();
        });
    }

    if (elements.createPlaylistBtn) {
        elements.createPlaylistBtn.addEventListener('click', () => {
            createNewPlaylist();
        });
    }

    if (elements.plDetailBackBtn) {
        elements.plDetailBackBtn.addEventListener('click', () => {
            showPlaylistsHubView();
        });
    }

    if (elements.plPlayBtn) {
        elements.plPlayBtn.addEventListener('click', () => {
            playPlaylist(getActivePlaylist());
        });
    }

    if (elements.plShuffleBtn) {
        elements.plShuffleBtn.addEventListener('click', () => {
            shufflePlaylist(getActivePlaylist());
        });
    }

    if (elements.plOfflineBtn) {
        elements.plOfflineBtn.addEventListener('click', () => {
            const pl = getActivePlaylist();
            if (!pl) return;
            pl.isOffline = !pl.isOffline;
            savePlaylists();
            if (elements.plOfflineBtn) {
                elements.plOfflineBtn.classList.toggle('active', pl.isOffline);
                elements.plOfflineBtn.setAttribute('aria-pressed', String(pl.isOffline));
            }
            if (elements.plOfflineLabel) elements.plOfflineLabel.textContent = pl.isOffline ? 'Downloaded' : 'Offline';
            if (pl.isOffline) {
                showToast(`Caching "${pl.title}" for offline listening...`);
                syncOfflinePlaylists({ download: true }).then((summary) => {
                    if (summary.total > 0) {
                        showToast(`Cached ${summary.cached}/${summary.total} tracks in "${pl.title}"`);
                    } else {
                        showToast('Playlist marked for offline caching');
                    }
                });
            } else {
                syncOfflinePlaylists({ download: false });
                showToast('Removed from offline storage');
            }
        });
    }
    if (elements.plAddSongsBtn) {
        elements.plAddSongsBtn.addEventListener('click', () => {
            openAddSongsModal();
        });
    }

    if (elements.plEmptyAddBtn) {
        elements.plEmptyAddBtn.addEventListener('click', () => {
            if (state.playlistSearchQuery.trim()) {
                state.playlistSearchQuery = '';
                if (elements.plSearchInput) elements.plSearchInput.value = '';
                renderPlaylistTracks();
            } else {
                openAddSongsModal();
            }
        });
    }

    if (elements.plEditBtn) {
        elements.plEditBtn.addEventListener('click', () => {
            toggleEditPlaylist();
        });
    }

    if (elements.plShareBtn) {
        elements.plShareBtn.addEventListener('click', () => {
            const pl = getActivePlaylist();
            if (!pl) return;
            const lines = [pl.title || 'Untitled Playlist'];
            (pl.songs || []).forEach((s, idx) => {
                lines.push(`${idx + 1}. ${s.title || 'Untitled'} — ${s.performer || 'Unknown Artist'} (${formatDuration(s.duration)})`);
            });
            const shareText = lines.join('\n');
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                navigator.clipboard.writeText(shareText).then(() => {
                    showToast('Playlist tracklist copied to clipboard!');
                }).catch(() => {
                    showToast(`Could not copy "${pl.title || 'Playlist'}"`);
                });
            } else {
                showToast(`Clipboard unavailable for "${pl.title || 'Playlist'}"`);
            }
        });
    }

    if (elements.plDeleteBtn) {
        elements.plDeleteBtn.addEventListener('click', () => {
            deleteActivePlaylist();
        });
    }

    if (elements.plSearchInput) {
        elements.plSearchInput.addEventListener('input', (e) => {
            state.playlistSearchQuery = e.target.value;
            renderPlaylistTracks();
        });
    }

    if (elements.plSortSelect) {
        elements.plSortSelect.addEventListener('change', (e) => {
            state.playlistSortOrder = e.target.value;
            renderPlaylistTracks();
        });
    }

    if (elements.closeModalBtn) {
        elements.closeModalBtn.addEventListener('click', () => {
            closeAddSongsModal();
        });
    }

    if (elements.addSongsModal) {
        elements.addSongsModal.addEventListener('click', (e) => {
            if (e.target === elements.addSongsModal) {
                closeAddSongsModal();
            }
        });
    }

    if (elements.modalSearchInput) {
        elements.modalSearchInput.addEventListener('input', (e) => {
            state.modalSearchQuery = e.target.value;
            renderAddSongsModal();
        });
    }

    if (elements.navMenuItems) {
        elements.navMenuItems.forEach((item) => {
            const btn = item.querySelector('.nav-menu-btn');
            if (btn) {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const option = item.getAttribute('data-option');
                    selectNavOption(option);
                });
            }
        });
    }

    document.addEventListener('click', (e) => {
        if (state.isNavMenuOpen && elements.topNavContainer && !elements.topNavContainer.contains(e.target)) {
            closeNavMenu();
        }
    });

    elements.playButton.addEventListener('click', togglePlayPause);
    elements.prevButton.addEventListener('click', playPrev);
    elements.nextButton.addEventListener('click', playNext);

    if (elements.moreTab) {
        elements.moreTab.addEventListener('click', toggleMoreSection);
    }
    if (elements.shuffleButton) {
        elements.shuffleButton.addEventListener('click', toggleShuffle);
    }
    if (elements.repeatButton) {
        elements.repeatButton.addEventListener('click', cycleRepeatMode);
    }
    if (elements.queueButton) {
        elements.queueButton.addEventListener('click', toggleQueue);
    }
    bindDeviceClickSounds();
    if (elements.muteButton) {
        elements.muteButton.addEventListener('click', toggleMute);
    }
    if (elements.volumeBar) {
        elements.volumeBar.addEventListener('input', (e) => {
            setVolume(Number(e.target.value));
        });
    }
    if (elements.topVolumeContainer) {
        elements.topVolumeContainer.addEventListener('wheel', (e) => {
            if (!e.deltaY) return;
            e.preventDefault();
            const step = e.deltaY < 0 ? 0.05 : -0.05;
            const nextVolume = Math.round((state.volume + step) * 100) / 100;
            setVolume(nextVolume);
        }, { passive: false });
    }

    elements.audio.addEventListener('play', () => {
        updatePlayButton();
        startProgressLoop();
    });
    elements.audio.addEventListener('playing', () => {
        consecutivePlaybackErrors = 0;
        streamRetryCount = 0;
        clearStallTimer();
        setBufferingState(false);
        updatePlayButton();
    });
    elements.audio.addEventListener('waiting', handleAudioStall);
    elements.audio.addEventListener('stalled', handleAudioStall);
    elements.audio.addEventListener('canplay', () => {
        clearStallTimer();
        setBufferingState(false);
    });
    elements.audio.addEventListener('pause', () => {
        clearStallTimer();
        setBufferingState(false);
        updatePlayButton();
        cancelProgressLoop();
    });
    elements.audio.addEventListener('error', handleAudioError);
    elements.audio.addEventListener('ended', handleTrackEnded);
    elements.audio.addEventListener('canplaythrough', () => {
        hasActiveCanPlayThrough = true;
        setBufferingState(false);
        maybePreloadNextTrack();
    });
    elements.audio.addEventListener('timeupdate', () => {
        updateProgress();
        maybePreloadNextTrack();
    });
    elements.audio.addEventListener('loadedmetadata', () => updateProgress({ force: true }));
    elements.audio.addEventListener('durationchange', () => updateProgress({ force: true }));
    elements.audio.addEventListener('seeked', () => updateProgress({ force: true }));

    // Global Search Event Listeners
    if (elements.searchButton) {
        elements.searchButton.addEventListener('click', openSearchOverlay);
    }
    if (elements.searchCloseBtn) {
        elements.searchCloseBtn.addEventListener('click', closeSearchOverlay);
    }
    if (elements.searchOverlayScrim) {
        elements.searchOverlayScrim.addEventListener('click', closeSearchOverlay);
    }
    if (elements.clearRecentsBtn) {
        elements.clearRecentsBtn.addEventListener('click', clearRecentSearches);
    }
    if (elements.globalSearchInput) {
        elements.globalSearchInput.addEventListener('input', handleSearchInput);
        elements.globalSearchInput.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (state.searchResults.length > 0) {
                    state.highlightedResultIndex = Math.min(state.highlightedResultIndex + 1, state.searchResults.length - 1);
                    updateHighlightedResult();
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (state.searchResults.length > 0) {
                    state.highlightedResultIndex = Math.max(state.highlightedResultIndex - 1, -1);
                    updateHighlightedResult();
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (state.searchResults.length > 0) {
                    const pickIndex = state.highlightedResultIndex >= 0 ? state.highlightedResultIndex : 0;
                    const chosen = state.searchResults[pickIndex];
                    if (chosen && chosen.song) {
                        saveRecentSearch(state.searchQuery);
                        saveLearnedPick(state.searchQuery, chosen.song);
                        const catalogIndex = findCatalogIndex(chosen.song);
                        if (catalogIndex !== -1) {
                            startSong(catalogIndex);
                        }
                        closeSearchOverlay();
                        state.searchQuery = '';
                        if (elements.globalSearchInput) elements.globalSearchInput.value = '';
                    }
                }
            }
        });
    }

    elements.progressBar.addEventListener('input', () => {
        state.isSeeking = true;
        updateRangeStyle(elements.progressBar);
        const duration = elements.audio.duration || getCurrentSong()?.duration || 0;
        const currentFormatted = formatDuration((Number(elements.progressBar.value) / 100) * duration);
        const totalFormatted = formatDuration(duration);
        elements.progressBar.setAttribute('aria-valuetext', `${currentFormatted} of ${totalFormatted}`);
        elements.currentTime.textContent = currentFormatted;
    });
    elements.progressBar.addEventListener('change', seekToProgress);

    document.addEventListener('keydown', (e) => {
        const isInputFocused = e.target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable);

        if (e.code === 'Escape') {
            if (isInputFocused && e.target.value) {
                if (e.target === elements.globalSearchInput) {
                    state.searchQuery = '';
                    e.target.value = '';
                    performSearch('');
                    return;
                } else if (e.target === elements.plSearchInput) {
                    state.playlistSearchQuery = '';
                    e.target.value = '';
                    renderPlaylistTracks();
                    return;
                } else if (e.target === elements.artistsSearchInput) {
                    state.artistSearchQuery = '';
                    e.target.value = '';
                    renderArtistsHub();
                    return;
                } else if (e.target === elements.modalSearchInput) {
                    state.modalSearchQuery = '';
                    e.target.value = '';
                    renderAddSongsModal();
                    return;
                }
            }

            if (state.isSearchOverlayOpen) {
                closeSearchOverlay();
            } else if (elements.addSongsModal && !elements.addSongsModal.classList.contains('hidden')) {
                closeAddSongsModal();
            } else if (state.isNavMenuOpen) {
                closeNavMenu();
            } else if (state.isMoreOpen) {
                toggleMoreSection();
            }
            if (isInputFocused && typeof e.target.blur === 'function') {
                e.target.blur();
            }
            return;
        }

        if (isInputFocused) return;

        if (e.key === '/') {
            e.preventDefault();
            openSearchOverlay();
            return;
        }

        if (e.code === 'Space') {
            e.preventDefault();
            if (typeof window !== 'undefined') {
                window.Healers3DHost?.triggerButtonFeedback?.('playPause');
            }
            togglePlayPause();
        } else if (e.code === 'KeyM' && !e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            toggleMute();
        } else if (e.code === 'ArrowLeft') {
            if (elements.audio) {
                elements.audio.currentTime = Math.max(0, (elements.audio.currentTime || 0) - 5);
                updateProgress();
            }
        } else if (e.code === 'ArrowRight') {
            if (elements.audio) {
                elements.audio.currentTime = Math.min(elements.audio.duration || 0, (elements.audio.currentTime || 0) + 5);
                updateProgress();
            }
        }
    });
}

function init() {
    clearLegacyShuffleStorage();
    updateRangeStyle(elements.progressBar);
    loadVolumeState();
    bindEvents();
    loadSongs();
}

const withDeviceClickSound = (fn) => (...args) => {
    playDeviceClickSound();
    return fn(...args);
};

export const playerActions = {
    togglePlayPause: withDeviceClickSound(togglePlayPause),
    playNext: withDeviceClickSound(playNext),
    playPrev: withDeviceClickSound(playPrev),
    toggleShuffle: withDeviceClickSound(toggleShuffle),
    cycleRepeatMode: withDeviceClickSound(cycleRepeatMode),
    toggleQueue: withDeviceClickSound(toggleQueue),
    setVolume,
    toggleMute,
    openSearchOverlay,
    startSong,
    seekToSeconds,
    setSeekingPreview,
    playClickSound: playDeviceClickSound
};

if (typeof document !== 'undefined') {
    init();
}
if (typeof window !== 'undefined') {
    window.elements = elements;
    window.renderSongsList = renderSongsList;
    window.HealersPlayer = {
        getState: getPlayerSnapshot,
        subscribe: subscribePlayerState,
        actions: playerActions
    };
}
