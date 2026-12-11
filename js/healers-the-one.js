/* ============================================================================
 * HealersTheOnePlayer — "The One" Minimal Album-Art Player Mode
 * ----------------------------------------------------------------------------
 * - Pure HTML / CSS / Canvas2D implementation (zero Three.js or WebGL).
 * - Reuses shared window.HealersPlayer state/actions and mirrors #crt-screen
 *   into a center-cropped 1:1 Canvas2D surface when artwork is unavailable.
 * - Node-import safe: no top-level references to window, document, or rAF.
 * ========================================================================== */

const SCRUB_MAX = 1000;
const MIRROR_FRAME_MS = 32;

const SHUFFLE_SVG =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<polyline points="16 3 21 3 21 8"></polyline>' +
  '<line x1="4" y1="20" x2="21" y2="3"></line>' +
  '<polyline points="21 16 21 21 16 21"></polyline>' +
  '<line x1="15" y1="15" x2="21" y2="21"></line>' +
  '<line x1="4" y1="4" x2="9" y2="9"></line>' +
  '</svg>';

const PREV_SVG =
  '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
  '<polygon points="11.5 5 2.5 12 11.5 19 11.5 5"></polygon>' +
  '<polygon points="21.5 5 12.5 12 21.5 19 21.5 5"></polygon>' +
  '</svg>';

const PLAY_SVG =
  '<svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
  '<polygon points="6 4 20 12 6 20 6 4"></polygon>' +
  '</svg>';

const PAUSE_SVG =
  '<svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
  '<rect x="6" y="4" width="4.2" height="16" rx="1"></rect>' +
  '<rect x="13.8" y="4" width="4.2" height="16" rx="1"></rect>' +
  '</svg>';

const NEXT_SVG =
  '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
  '<polygon points="12.5 5 21.5 12 12.5 19 12.5 5"></polygon>' +
  '<polygon points="2.5 5 11.5 12 2.5 19 2.5 5"></polygon>' +
  '</svg>';

const REPEAT_SVG =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<polyline points="17 1 21 5 17 9"></polyline>' +
  '<path d="M3 11V9a4 4 0 0 1 4-4h14"></path>' +
  '<polyline points="7 23 3 19 7 15"></polyline>' +
  '<path d="M21 13v2a4 4 0 0 1-4 4H3"></path>' +
  '</svg>';

/**
 * Formats an elapsed timestamp in seconds as M:SS.
 */
export function formatElapsedTime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

/**
 * Formats remaining track time as -M:SS from elapsed seconds and total duration.
 */
export function formatRemainingTime(currentTime, duration) {
  if (!Number.isFinite(duration) || duration <= 0) return '-0:00';
  const safeDuration = Math.floor(duration);
  const safeCurrent = (Number.isFinite(currentTime) && currentTime > 0)
    ? Math.min(safeDuration, Math.floor(currentTime))
    : 0;
  const remaining = Math.max(0, safeDuration - safeCurrent);
  const mins = Math.floor(remaining / 60);
  const secs = String(remaining % 60).padStart(2, '0');
  return `-${mins}:${secs}`;
}

export class HealersTheOnePlayer {
  constructor({
    container,
    crtCanvas = null,
    initialState = null,
    callbacks = {},
    onFallback = null
  } = {}) {
    if (!container) {
      const err = new Error('The One container is required');
      if (typeof onFallback === 'function') onFallback(err);
      throw err;
    }

    this.container = container;
    this.crtCanvas = crtCanvas;
    this.callbacks = callbacks || {};
    this.onFallback = typeof onFallback === 'function' ? onFallback : null;

    this.disposed = false;
    this._artworkToken = 0;
    this._pendingImg = null;
    this._lastTrackKey = null;
    this._hasArtwork = false;
    this._lastTitle = null;
    this._lastArtist = null;
    this._lastIsPlaying = null;
    this._lastShuffle = null;
    this._lastRepeat = null;

    this._duration = 0;
    this._currentTime = 0;
    this._isScrubbing = false;
    this._scrubCommitted = false;
    this._scrubPointerId = null;

    this._rafId = null;
    this._lastMirrorDraw = 0;
    this._resizeObserver = null;
    this._isPageHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;
    this._motionMql = (typeof window !== 'undefined' && typeof window.matchMedia === 'function')
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    this._reducedMotion = Boolean(this._motionMql && this._motionMql.matches);

    this._cleanups = [];

    try {
      this._buildDOM();
      this._bindEvents();
      this._resizeMirrorCanvas();

      if (initialState) {
        this.setState(initialState);
      } else {
        this._syncMirrorLoop();
      }
    } catch (err) {
      this.destroy();
      if (this.onFallback) this.onFallback(err);
      throw err;
    }
  }

  _listen(target, type, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, handler, options);
    this._cleanups.push(() => {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(type, handler, options);
      }
    });
  }

  _buildDOM() {
    const doc = this.container.ownerDocument || document;
    const makeEl = (tag, className) => {
      const el = doc.createElement(tag);
      if (className) el.className = className;
      return el;
    };

    this.cardEl = makeEl('section', 'the-one-card');
    this.cardEl.setAttribute('role', 'region');
    this.cardEl.setAttribute('aria-label', 'Now Playing');
    this.cardEl.setAttribute('data-has-artwork', 'false');

    this.mediaEl = makeEl('div', 'the-one-media');
    this.mirrorCanvas = makeEl('canvas', 'the-one-crt-canvas');
    this.mirrorCanvas.setAttribute('aria-hidden', 'true');
    this.mirrorCtx = typeof this.mirrorCanvas.getContext === 'function'
      ? this.mirrorCanvas.getContext('2d')
      : null;

    this.artworkImg = makeEl('img', 'the-one-artwork');
    this.artworkImg.alt = '';
    this.artworkImg.decoding = 'async';
    this.artworkImg.hidden = true;

    this.mediaEl.appendChild(this.mirrorCanvas);
    this.mediaEl.appendChild(this.artworkImg);

    this.scrimEl = makeEl('div', 'the-one-scrim');
    this.scrimEl.setAttribute('aria-hidden', 'true');

    this.overlayEl = makeEl('div', 'the-one-overlay');

    // Metadata
    this.metaEl = makeEl('div', 'the-one-meta');
    this.titleEl = makeEl('div', 'the-one-title');
    this.titleEl.textContent = 'Loading...';
    this.artistEl = makeEl('div', 'the-one-artist');
    this.artistEl.textContent = 'Please wait';
    this.metaEl.appendChild(this.titleEl);
    this.metaEl.appendChild(this.artistEl);

    // Timeline
    this.timelineEl = makeEl('div', 'the-one-timeline');
    this.scrubberEl = makeEl('input', 'the-one-scrubber');
    this.scrubberEl.type = 'range';
    this.scrubberEl.min = '0';
    this.scrubberEl.max = String(SCRUB_MAX);
    this.scrubberEl.step = '1';
    this.scrubberEl.value = '0';
    this.scrubberEl.disabled = true;
    this.scrubberEl.setAttribute('aria-label', 'Track progress');
    this.scrubberEl.setAttribute('aria-valuetext', '0:00 of 0:00');
    this.scrubberEl.style?.setProperty?.('--progress', '0%');

    this.timesEl = makeEl('div', 'the-one-times');
    this.elapsedEl = makeEl('span', 'the-one-elapsed');
    this.elapsedEl.textContent = '0:00';
    this.remainingEl = makeEl('span', 'the-one-remaining');
    this.remainingEl.textContent = '-0:00';
    this.timesEl.appendChild(this.elapsedEl);
    this.timesEl.appendChild(this.remainingEl);

    this.timelineEl.appendChild(this.scrubberEl);
    this.timelineEl.appendChild(this.timesEl);

    // Five Playback Controls: Shuffle, Prev, Play/Pause, Next, Repeat
    this.controlsEl = makeEl('div', 'the-one-controls');
    this.controlsEl.setAttribute('role', 'group');
    this.controlsEl.setAttribute('aria-label', 'Playback controls');

    const makeBtn = (cls, label, svg) => {
      const btn = makeEl('button', `the-one-btn ${cls}`);
      btn.type = 'button';
      btn.setAttribute('aria-label', label);
      btn.innerHTML = svg;
      return btn;
    };

    this.shuffleBtn = makeBtn('the-one-shuffle-btn', 'Shuffle off', SHUFFLE_SVG);
    this.shuffleBtn.setAttribute('aria-pressed', 'false');

    this.prevBtn = makeBtn('the-one-prev-btn', 'Previous', PREV_SVG);
    this.playBtn = makeBtn('the-one-play-btn', 'Play', PLAY_SVG);
    this.nextBtn = makeBtn('the-one-next-btn', 'Next', NEXT_SVG);

    this.repeatBtn = makeBtn('the-one-repeat-btn', 'Repeat off', REPEAT_SVG);
    this.repeatBtn.setAttribute('aria-pressed', 'false');
    this.repeatBadgeEl = makeEl('span', 'the-one-repeat-badge');
    this.repeatBadgeEl.setAttribute('aria-hidden', 'true');
    this.repeatBadgeEl.textContent = '1';
    this.repeatBadgeEl.hidden = true;
    this.repeatBtn.appendChild(this.repeatBadgeEl);

    this.controlsEl.appendChild(this.shuffleBtn);
    this.controlsEl.appendChild(this.prevBtn);
    this.controlsEl.appendChild(this.playBtn);
    this.controlsEl.appendChild(this.nextBtn);
    this.controlsEl.appendChild(this.repeatBtn);

    this.overlayEl.appendChild(this.metaEl);
    this.overlayEl.appendChild(this.timelineEl);
    this.overlayEl.appendChild(this.controlsEl);

    this.cardEl.appendChild(this.mediaEl);
    this.cardEl.appendChild(this.scrimEl);
    this.cardEl.appendChild(this.overlayEl);

    this.container.innerHTML = '';
    this.container.appendChild(this.cardEl);
  }

  _bindEvents() {
    this._listen(this.shuffleBtn, 'click', () => {
      if (!this.disposed) this.callbacks.onShuffleToggle?.();
    });
    this._listen(this.prevBtn, 'click', () => {
      if (!this.disposed) this.callbacks.onPrevious?.();
    });
    this._listen(this.playBtn, 'click', () => {
      if (!this.disposed) this.callbacks.onPlayPause?.();
    });
    this._listen(this.nextBtn, 'click', () => {
      if (!this.disposed) this.callbacks.onNext?.();
    });
    this._listen(this.repeatBtn, 'click', () => {
      if (!this.disposed) this.callbacks.onRepeatToggle?.();
    });

    const getScrubSeconds = () => {
      if (!Number.isFinite(this._duration) || this._duration <= 0) return 0;
      const ratio = Math.max(0, Math.min(1, Number(this.scrubberEl.value || 0) / SCRUB_MAX));
      return ratio * this._duration;
    };

    this._listen(this.scrubberEl, 'pointerdown', (e) => {
      if (this.disposed || this._duration <= 0) return;
      if (e && e.button !== undefined && e.button !== 0) return;
      this._isScrubbing = true;
      this._scrubCommitted = false;
      this._scrubPointerId = e?.pointerId ?? null;
    });

    this._listen(this.scrubberEl, 'input', () => {
      if (this.disposed || this._duration <= 0) return;
      this._scrubCommitted = false;
      const previewSec = getScrubSeconds();
      this._renderTimeline(previewSec, this._duration);
      this.callbacks.onSeekPreview?.(previewSec);
    });

    const commitScrub = () => {
      if (this.disposed || !this._isScrubbing) return;
      this._isScrubbing = false;
      this._scrubPointerId = null;
      if (this._scrubCommitted || this._duration <= 0) return;
      this._scrubCommitted = true;
      const targetSec = getScrubSeconds();
      this.callbacks.onSeekCommit?.(targetSec);
    };

    const cancelScrub = () => {
      if (this.disposed || !this._isScrubbing) return;
      this._isScrubbing = false;
      this._scrubPointerId = null;
      this._scrubCommitted = false;
      this._renderTimeline(this._currentTime, this._duration);
      this.callbacks.onSeekCancel?.();
    };

    this._listen(this.scrubberEl, 'change', () => {
      if (this.disposed) return;
      if (this._scrubCommitted) {
        this._scrubCommitted = false;
        return;
      }
      if (this._duration <= 0) return;
      this._isScrubbing = false;
      this._scrubPointerId = null;
      this._scrubCommitted = true;
      const targetSec = getScrubSeconds();
      this.callbacks.onSeekCommit?.(targetSec);
    });

    if (typeof window !== 'undefined') {
      this._listen(window, 'pointerup', (e) => {
        if (!this._isScrubbing) return;
        if (this._scrubPointerId !== null && e?.pointerId !== undefined && e.pointerId !== this._scrubPointerId) {
          return;
        }
        commitScrub();
      });
      this._listen(window, 'pointercancel', (e) => {
        if (!this._isScrubbing) return;
        if (this._scrubPointerId !== null && e?.pointerId !== undefined && e.pointerId !== this._scrubPointerId) {
          return;
        }
        cancelScrub();
      });
    }

    if (typeof document !== 'undefined') {
      this._listen(document, 'visibilitychange', () => {
        this._isPageHidden = Boolean(document.hidden);
        this._syncMirrorLoop();
      });
    }

    if (this._motionMql) {
      const onMotionChange = (e) => {
        this._reducedMotion = Boolean(e && e.matches);
        this._syncMirrorLoop();
      };
      if (typeof this._motionMql.addEventListener === 'function') {
        this._motionMql.addEventListener('change', onMotionChange);
        this._cleanups.push(() => this._motionMql.removeEventListener('change', onMotionChange));
      } else if (typeof this._motionMql.addListener === 'function') {
        this._motionMql.addListener(onMotionChange);
        this._cleanups.push(() => this._motionMql.removeListener(onMotionChange));
      }
    }

    if (typeof ResizeObserver === 'function') {
      this._resizeObserver = new ResizeObserver(() => {
        if (this.disposed) return;
        this._resizeMirrorCanvas();
        if (!this._hasArtwork) {
          this._drawMirrorFrame();
        }
      });
      this._resizeObserver.observe(this.cardEl);
    } else if (typeof window !== 'undefined') {
      this._listen(window, 'resize', () => {
        if (this.disposed) return;
        this._resizeMirrorCanvas();
        if (!this._hasArtwork) {
          this._drawMirrorFrame();
        }
      });
    }
  }

  _createLoaderImage() {
    if (typeof Image === 'function') {
      return new Image();
    }
    const doc = this.container?.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (doc && typeof doc.createElement === 'function') {
      return doc.createElement('img');
    }
    return null;
  }

  _cancelPendingImage() {
    if (!this._pendingImg) return;
    this._pendingImg.onload = null;
    this._pendingImg.onerror = null;
    try {
      this._pendingImg.src = '';
    } catch {}
    this._pendingImg = null;
  }

  _setArtworkVisible(visible) {
    const next = Boolean(visible);
    this._hasArtwork = next;
    this.cardEl.setAttribute('data-has-artwork', next ? 'true' : 'false');
    if (this.cardEl.classList) {
      this.cardEl.classList.toggle('has-artwork', next);
    }
    this.artworkImg.hidden = !next;
    this._syncMirrorLoop();
  }

  _syncArtworkForTrack(track, titleText) {
    const trackId = track?.id || '';
    const fileId = track?.fileId || '';
    const coverFileId = track?.coverFileId || '';
    const trackKey = `${trackId}|${fileId}|${coverFileId}`;

    if (trackKey === this._lastTrackKey) {
      return false;
    }
    const hadPreviousTrack = this._lastTrackKey !== null;
    this._lastTrackKey = trackKey;

    const token = ++this._artworkToken;
    this._cancelPendingImage();
    this._setArtworkVisible(false);
    if (typeof this.artworkImg.removeAttribute === 'function') {
      this.artworkImg.removeAttribute('src');
    } else {
      this.artworkImg.src = '';
    }
    this.artworkImg.alt = '';

    if (!coverFileId) {
      return hadPreviousTrack;
    }

    const loader = this._createLoaderImage();
    if (!loader) {
      return hadPreviousTrack;
    }

    const coverUrl = `/api/cover?file_id=${encodeURIComponent(coverFileId)}`;
    this._pendingImg = loader;
    loader.decoding = 'async';

    loader.onload = () => {
      if (this.disposed || token !== this._artworkToken) return;
      this._pendingImg = null;
      const w = loader.naturalWidth;
      const h = loader.naturalHeight;
      if ((w !== undefined && w <= 0) || (h !== undefined && h <= 0)) {
        this._setArtworkVisible(false);
        return;
      }
      this.artworkImg.src = loader.src || coverUrl;
      this.artworkImg.alt = titleText ? `${titleText} album artwork` : '';
      this._setArtworkVisible(true);
    };

    loader.onerror = () => {
      if (this.disposed || token !== this._artworkToken) return;
      this._pendingImg = null;
      this._setArtworkVisible(false);
    };

    loader.src = coverUrl;
    return hadPreviousTrack;
  }

  _resizeMirrorCanvas() {
    if (!this.mirrorCanvas || this.disposed) return;
    const rect = typeof this.cardEl?.getBoundingClientRect === 'function'
      ? this.cardEl.getBoundingClientRect()
      : null;
    const cssSize = Math.max(1, Math.round(rect?.width || this.container?.clientWidth || 360));
    const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2);
    const targetPx = Math.round(cssSize * dpr);
    if (this.mirrorCanvas.width !== targetPx || this.mirrorCanvas.height !== targetPx) {
      this.mirrorCanvas.width = targetPx;
      this.mirrorCanvas.height = targetPx;
    }
  }

  _drawMirrorFrame() {
    if (this.disposed || !this.mirrorCtx || !this.mirrorCanvas) return;
    const dstW = this.mirrorCanvas.width || 360;
    const dstH = this.mirrorCanvas.height || 360;
    const src = this.crtCanvas;
    const srcW = src?.width || 0;
    const srcH = src?.height || 0;

    if (!src || srcW <= 0 || srcH <= 0 || typeof this.mirrorCtx.drawImage !== 'function') {
      this.mirrorCtx.fillStyle = '#121320';
      if (typeof this.mirrorCtx.fillRect === 'function') {
        this.mirrorCtx.fillRect(0, 0, dstW, dstH);
      }
      return;
    }

    const cropSize = Math.min(srcW, srcH);
    const sx = Math.floor((srcW - cropSize) * 0.5);
    const sy = Math.floor((srcH - cropSize) * 0.5);
    this.mirrorCtx.drawImage(src, sx, sy, cropSize, cropSize, 0, 0, dstW, dstH);
  }

  _stopMirrorLoop() {
    if (this._rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = null;
  }

  _syncMirrorLoop() {
    if (this.disposed || this._hasArtwork || this._isPageHidden) {
      this._stopMirrorLoop();
      return;
    }

    if (this._reducedMotion) {
      this._stopMirrorLoop();
      this._drawMirrorFrame();
      return;
    }

    if (this._rafId !== null || typeof requestAnimationFrame !== 'function') {
      if (typeof requestAnimationFrame !== 'function') {
        this._drawMirrorFrame();
      }
      return;
    }

    this._lastMirrorDraw = 0;
    this._drawMirrorFrame();

    const tick = (now) => {
      if (this.disposed || this._hasArtwork || this._isPageHidden || this._reducedMotion) {
        this._rafId = null;
        return;
      }
      const ts = Number.isFinite(now) ? now : Date.now();
      if (this._lastMirrorDraw === 0 || ts - this._lastMirrorDraw >= MIRROR_FRAME_MS) {
        this._lastMirrorDraw = ts;
        this._drawMirrorFrame();
      }
      this._rafId = requestAnimationFrame(tick);
    };

    this._rafId = requestAnimationFrame(tick);
  }

  _renderTimeline(currentTime, duration) {
    const validDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    const clampedCurrent = validDuration > 0
      ? Math.max(0, Math.min(validDuration, Number.isFinite(currentTime) ? currentTime : 0))
      : 0;
    const ratio = validDuration > 0 ? clampedCurrent / validDuration : 0;
    const pct = Math.max(0, Math.min(100, ratio * 100));

    this.scrubberEl.disabled = validDuration <= 0;
    this.scrubberEl.value = String(Math.round(ratio * SCRUB_MAX));
    this.scrubberEl.style?.setProperty?.('--progress', `${pct.toFixed(3)}%`);

    const elapsedStr = formatElapsedTime(clampedCurrent);
    const remainingStr = formatRemainingTime(clampedCurrent, validDuration);
    const totalStr = formatElapsedTime(validDuration);

    this.elapsedEl.textContent = elapsedStr;
    this.remainingEl.textContent = remainingStr;
    this.scrubberEl.setAttribute('aria-valuetext', `${elapsedStr} of ${totalStr}`);
  }

  setState(snapshot) {
    if (!snapshot || this.disposed) return;

    const track = snapshot.track || {};
    const titleText = String(track.title || 'No Song Loaded');
    const artistText = String(track.artist || 'Ready to play');

    if (titleText !== this._lastTitle) {
      this._lastTitle = titleText;
      this.titleEl.textContent = titleText;
    }
    if (artistText !== this._lastArtist) {
      this._lastArtist = artistText;
      this.artistEl.textContent = artistText;
    }

    const trackChanged = this._syncArtworkForTrack(track, titleText);

    const rawDur = snapshot.duration !== undefined ? snapshot.duration : track.duration;
    const nextDuration = Number.isFinite(Number(rawDur)) && Number(rawDur) > 0 ? Number(rawDur) : 0;
    const rawCur = Number(snapshot.currentTime);
    const nextCurrent = Number.isFinite(rawCur) && rawCur >= 0 ? rawCur : 0;

    this._duration = nextDuration;
    this._currentTime = nextCurrent;

    if (trackChanged && this._isScrubbing) {
      this._isScrubbing = false;
      this._scrubPointerId = null;
      this._scrubCommitted = false;
      this._renderTimeline(nextCurrent, nextDuration);
      this.callbacks.onSeekCancel?.();
    } else if (!this._isScrubbing && !snapshot.isSeeking) {
      this._renderTimeline(nextCurrent, nextDuration);
    }

    const isPlaying = Boolean(snapshot.isPlaying);
    if (isPlaying !== this._lastIsPlaying) {
      this._lastIsPlaying = isPlaying;
      this.playBtn.innerHTML = isPlaying ? PAUSE_SVG : PLAY_SVG;
      this.playBtn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
      this.playBtn.classList?.toggle?.('is-playing', isPlaying);
    }

    const isShuffle = Boolean(snapshot.shuffle);
    if (isShuffle !== this._lastShuffle) {
      this._lastShuffle = isShuffle;
      this.shuffleBtn.classList?.toggle?.('active', isShuffle);
      this.shuffleBtn.setAttribute('aria-pressed', String(isShuffle));
      this.shuffleBtn.setAttribute('aria-label', isShuffle ? 'Shuffle on' : 'Shuffle off');
    }

    const repeatMode = (snapshot.repeat === 'all' || snapshot.repeat === 'one') ? snapshot.repeat : 'off';
    if (repeatMode !== this._lastRepeat) {
      this._lastRepeat = repeatMode;
      const isActive = repeatMode !== 'off';
      this.repeatBtn.classList?.toggle?.('active', isActive);
      this.repeatBtn.classList?.toggle?.('is-repeat-one', repeatMode === 'one');
      this.repeatBtn.setAttribute('aria-pressed', String(isActive));
      this.repeatBtn.setAttribute(
        'aria-label',
        repeatMode === 'one' ? 'Repeat current song' : (repeatMode === 'all' ? 'Repeat all' : 'Repeat off')
      );
      this.repeatBadgeEl.hidden = repeatMode !== 'one';
    }
  }

  dispose() {
    this.destroy();
  }

  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    this._artworkToken++;

    if (this._isScrubbing) {
      this._isScrubbing = false;
      this._scrubPointerId = null;
      this._scrubCommitted = false;
      try {
        this.callbacks.onSeekCancel?.();
      } catch {}
    }

    this._stopMirrorLoop();
    this._cancelPendingImage();

    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }

    while (this._cleanups.length > 0) {
      const fn = this._cleanups.pop();
      try {
        fn();
      } catch {}
    }

    if (this.container) {
      this.container.innerHTML = '';
    }

    this.mirrorCtx = null;
    this.mirrorCanvas = null;
    this.artworkImg = null;
    this.cardEl = null;
  }
}

export default HealersTheOnePlayer;
