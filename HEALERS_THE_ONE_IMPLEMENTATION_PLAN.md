# Healers — "The One" Player Mode Implementation Plan

**Status:** Inspection & Planning Only (No implementation code written)  
**Target Mode ID:** `the-one` (Display label: **The One**)  
**Reference:** Provided Instagram Story music card screenshot (with **Lossless** badge/indicator explicitly omitted per Design Spec #9)

---

## 1. Inspection Findings & Answers to Key Questions

### 1.1 How Song Artwork Is Currently Obtained
- **Server-side (`api/songs.js`, `api/cover.js`):**
  - `toSong(update)` in `api/songs.js` extracts `coverFileId: audio.thumbnail?.file_id || audio.thumb?.file_id || null` from Telegram `channel_post` / `message` audio payloads and exposes it in `publicSong(song)`.
  - `api/cover.js` validates `file_id`, resolves the Telegram CDN `file_path` via `getFile`, detects image MIME type (`.png`, `.webp`, default `image/jpeg`), and streams the image with `Cache-Control: public, max-age=604800, immutable`.
  - There is **no** client-side binary ID3/MP4/FLAC tag parser in the codebase; Telegram supplies the embedded-artwork thumbnail extracted from the uploaded audio file via `audio.thumbnail` / `audio.thumb`.
- **Client-side (`js/app.js`, `js/device-media.js`):**
  - `updateNowPlaying(song)` in `js/app.js` renders `<img src="/api/cover?file_id=...">` inside `#album-art-placeholder` (which sits inside a hidden `#album-art-container` in `index.html` and is observed by `js/device-media.js` for `navigator.mediaSession.metadata`).
  - **Gap identified:** `getPlayerSnapshot()` in `js/app.js` currently returns `track: { id, fileId, title, artist, duration }` **without** `coverFileId`. Exposing `coverFileId: song?.coverFileId || null` in `getPlayerSnapshot().track` allows `The One` (and any future consumer) to receive artwork identity reactively from the single source of truth.

### 1.2 Reliable Artwork Display on Track Change
- Compute a canonical track+cover key (`${track.id}::${track.coverFileId || ''}`) inside `TheOnePlayer.setState(snapshot)`.
- Maintain a monotonic `artworkRequestToken` per `TheOnePlayer` instance.
- On every track change:
  1. Immediately increment `artworkRequestToken` and detach `onload`/`onerror` on any in-flight `Image` loader (`pendingImg.onload = null; pendingImg.onerror = null; pendingImg.src = '';`).
  2. Immediately clear the visible `<img>` artwork and enter the fallback visualizer state until the new track's image resolves (preventing Track A's cover from ever appearing behind Track B's metadata).
  3. If `coverFileId` is present, preload via an off-DOM `Image` pointing to `/api/cover?file_id=${encodeURIComponent(coverFileId)}`, verify `token === this.artworkRequestToken && !this.disposed && img.naturalWidth > 0 && img.naturalHeight > 0`, optionally call `img.decode()` where supported, and then commit the `src` to the card's `<img>` and cross-fade out the fallback visualizer.

### 1.3 Handling Missing, Invalid, or Delayed Artwork
- **Missing (`!coverFileId` or no track loaded):** Immediately display the dot-matrix visualizer inside the exact 1:1 square card frame.
- **Delayed (network latency on `/api/cover`):** Show the dot-matrix visualizer immediately on track change while the image loads in the background; swap to artwork once decoded.
- **Invalid / Error (HTTP 404/500, corrupt bytes, `0x0` dimensions, `onerror`):** Catch cleanly, keep the dot-matrix visualizer active, and record the failure for that `coverFileId` on the current track state without throwing or leaving a broken image icon (`alt=""`, hidden `<img>`).

### 1.4 Reusing the Existing Dot-Matrix Visualizer Inside a Square Card
- **Constraint check:** `tests/build.test.js` enforces `(html.match(/id=["']crt-screen["']/g) || []).length === 1`, and `js/device-crt.js` runs a single `requestAnimationFrame` loop drawing a `48x30` (`16:10`) grid where `cell = canvas.width / 48`.
  - Note: Resizing `#crt-screen` directly to `1:1` would leave the bottom `37.5%` blank because `30 * (width / 48) = 0.625 * width`.
- **Recommended approach:** Mirror `#crt-screen` into a read-only `<canvas class="the-one-crt-canvas">` inside The One's card using `ctx.drawImage(crtCanvas, sx, 0, sh, sh, 0, 0, dw, dh)` (center-cropped `1:1` square slice from the `16:10` source canvas).
  - Mirrors the exact architectural pattern already used by `Healers3DPlayer` (`js/device-3d.js`) and `HealersConsole` (`js/healers-console.js`) via `THREE.CanvasTexture(crtCanvas)`.
  - Zero duplicate visualizer state, palette, or pattern algorithms; `js/device-crt.js` remains untouched (note: `drawRetroCornerOverlay()` in `device-crt.js` already checks `dataset.playerVariant === 'retro'`, so it will not draw on `#crt-screen` when `playerVariant === 'the-one'`).
  - The lightweight ~30fps mirror `rAF` runs **only** while `TheOnePlayer` is mounted, visible (`!document.hidden`), and currently displaying the fallback (automatically paused whenever valid album artwork is shown or `prefers-reduced-motion: reduce` is active, drawing one static frame instead).

### 1.5 Implementing "The One" Without Another Three.js Renderer
- Create an isolated, vanilla ES module `js/healers-the-one.js` exporting `HealersTheOnePlayer` with the same lifecycle interface as `Healers3DPlayer` and `HealersConsole`:
  - `constructor({ container, crtCanvas, initialState, callbacks, onFallback })`
  - `setState(snapshot)`
  - `destroy()` / `dispose()`
- Pure HTML/CSS/Canvas2D DOM rendered inside a dedicated `#the-one-stage` / `#the-one-host` layer — **zero Three.js imports, zero WebGL contexts, zero `OrbitControls`**.
- `Healers3DHost` dynamically imports `./healers-the-one.js` only when `the-one` is selected (no `<script>` tag in `index.html`, zero bundle cost when using Basic/Black/Retro).

### 1.6 Four-Mode Selector & Persistence
- Extend `normalizePlayerMode(raw)` in `js/device-3d.js`:
  - `'2d'` / `'basic'` -> `'2d'`
  - `'3d'` / `'black'` -> `'3d'`
  - `'retro'` / `'retro-console'` / `'retro_console'` -> `'retro'`
  - `'the-one'` / `'the_one'` / `'the one'` / `'one'` -> `'the-one'`
- Persistence continues via `MODE_STORAGE_KEY = 'healers_player_mode'` in `localStorage` and `?mode=the-one` query parameter override (`readPreferredMode()` / `savePreferredMode()`). Default when unset remains `'retro'`.
- In `js/device-menu.js`, expand `modeChoices` to 4 options:
  1. `{ mode: '2d', label: 'Basic' }`
  2. `{ mode: '3d', label: 'Black' }`
  3. `{ mode: 'retro', label: 'Retro Console' }`
  4. `{ mode: 'the-one', label: 'The One' }`
- **WebGL failure immunity:** Both `'2d'` and `'the-one'` are pure DOM/Canvas2D modes. Update `sync3DSettingsUI()` so WebGL failure disables only `'3d'` and `'retro'`, keeping `'2d'` and `'the-one'` enabled (`btn.disabled = Boolean(failed && btnMode !== '2d' && btnMode !== 'the-one')`).
- **Selector layout:** Update `.device-mode-selector` in `css/device.css` from 3 single-row columns to a clean 2x2 grid (`grid-template-columns: repeat(2, minmax(0, 1fr))` with rounded container radius `18px`, or 4 columns on wider panels and 2x2 below `420px`) so `"Retro Console"` and `"The One"` never truncate on `320px` viewports.

### 1.7 Connecting Playback Controls & Seeking to Existing Actions
- Reuse `window.HealersPlayer.actions` exclusively via `callbacks`:
  - Shuffle -> `bridge.actions.toggleShuffle()`
  - Previous -> `bridge.actions.playPrev()`
  - Play / Pause -> `bridge.actions.togglePlayPause()`
  - Next -> `bridge.actions.playNext()`
  - Repeat -> `bridge.actions.cycleRepeatMode()`
  - Timeline scrubber ->
    - `pointerdown` / `input` drag: `bridge.actions.setSeekingPreview(true, seconds)`
    - `pointerup` / `change`: `bridge.actions.seekToSeconds(seconds)`
    - `pointercancel` / `destroy()` mid-drag: `bridge.actions.setSeekingPreview(false)`
- Calling `bridge.actions.*` automatically triggers `playDeviceClickSound()` (already wrapped by `withDeviceClickSound` in `js/app.js`).

### 1.8 Preventing Stale Artwork, Memory Leaks, and Duplicate Event Handlers
- **Single active mode invariant:** `Healers3DHost` tears down any active WebGL renderer or `TheOnePlayer` before mounting the next mode, and clears `#canvas-host` / `#the-one-host` plus unsubscribes `bridge.subscribe`.
- **Async concurrency token (`switchToken`):** Rapid mode switching (`Retro -> The One -> Black`) discards superseded async imports before mounting.
- **Stale callback guard (`isStale()`):** Callbacks passed to `TheOnePlayer` check `destroyed || !instance || instance !== activeInstance || instance.disposed`.
- **Scoped listeners & full teardown:** `TheOnePlayer` binds listeners only to its own mounted DOM elements (plus tracked `window` / `document` listeners for active slider drag, `visibilitychange`, and `prefers-reduced-motion`), removing all of them and cancelling any `rAF` and pending `Image` loads in `destroy()`.
- **Outside-click panel protection:** Update `js/device-menu.js` outside-click guard so interacting with `.the-one-card` does not unexpectedly close `#device-panel` when open.

---

## 2. Proposed Architecture

```text
window.HealersPlayer (js/app.js)
  ├── Single <audio id="audio-player">
  ├── Single <canvas id="crt-screen"> (driven by js/device-crt.js)
  ├── getPlayerSnapshot()  <-- [+ track.coverFileId]
  ├── subscribe(listener)
  └── actions (togglePlayPause, playPrev, playNext, toggleShuffle, cycleRepeatMode, seek...)
          ▲
          │ Mode Orchestration & Lifecycle Ownership
          ▼
Healers3DHost (js/device-3d.js)
  ├── mode = '2d'      --> Basic 2D (#player-pill visible)
  ├── mode = '3d'      --> Black 3D (Healers3DPlayer in #canvas-host, is3DActive = true)
  ├── mode = 'retro'   --> Retro Console (HealersConsole in #canvas-host, is3DActive = true)
  └── mode = 'the-one' --> The One (HealersTheOnePlayer in #the-one-host, is3DActive = false)
                               ├── Artwork Layer (<img class="the-one-artwork">)
                               ├── Fallback Visualizer (<canvas> center-crop mirror of #crt-screen)
                               ├── Lower Gradient + Backdrop Blur Scrim
                               ├── Metadata (Title, Artist)
                               ├── Timeline (Scrubber + Elapsed / Remaining or Total Time, NO Lossless badge)
                               └── Controls (Shuffle, Prev, Play/Pause, Next, Repeat)
```

### Mode Attributes & Stage Visibility
- **Body classes / attributes:**
  - `2d`: no `is-3d-active`, no `is-the-one-active`, `delete body.dataset.playerVariant`.
  - `3d`: `body.classList.add('is-3d-active')`, `body.dataset.playerVariant = 'black'`.
  - `retro`: `body.classList.add('is-3d-active')`, `body.dataset.playerVariant = 'retro'`.
  - `the-one`: `body.classList.add('is-the-one-active')` (and **not** `is-3d-active`), `body.dataset.playerVariant = 'the-one'`.
- **`#player-pill` behavior:** Hidden offscreen (`left: -9999px; visibility: hidden; pointer-events: none`) during both `.is-3d-active` and `.is-the-one-active` so `#crt-screen`, `#audio-player`, and MediaSession DOM nodes remain mounted and live.
- **`.studio-hud` & 3D Camera settings:** Remain hidden when `mode === 'the-one'` because `is3DActive` is `false`.

---

## 3. Files to Create & Modify

| File | Action | Purpose |
|---|---|---|
| `js/healers-the-one.js` | **Create** | Self-contained `HealersTheOnePlayer` component: DOM builder, reactive `setState()`, monotonic-token artwork loader, `1:1` `#crt-screen` fallback mirror, pointer-captured seek scrubber, accessibility attributes, and full `destroy()` cleanup. |
| `js/app.js` | **Modify (minimal)** | Include `coverFileId: song?.coverFileId || null` in `getPlayerSnapshot().track`. Keep all existing playback, queue, and `#album-art-placeholder` logic unchanged. |
| `js/device-3d.js` | **Modify** | Extend `normalizePlayerMode`, `applyVariantAttributes`, `createHealers3DHost` (add `loadTheOnePlayer` option, `'the-one'` branch in `setMode`, `teardownActive3D` -> `teardownActiveInstance` clearing `#the-one-host` + `#canvas-host`, WebGL failure immunity for `'the-one'`). |
| `js/device-menu.js` | **Modify** | Add `{ mode: 'the-one', label: 'The One' }` to `modeChoices`, update `sync3DSettingsUI` for 4 modes and non-WebGL disabling rules, skip `--dv-zoom` when `.is-the-one-active`, protect `.the-one-card` clicks from outside-close. |
| `index.html` | **Modify (minimal)** | Add `<div class="player-the-one-stage" id="player-the-one-stage" aria-hidden="true"><div id="the-one-host"></div></div>` inside `#player-container`. Keep `#audio-player`, `#crt-screen`, `#hud-now-playing` singular and untouched. |
| `css/device.css` | **Modify** | Add light-grey studio background (`body.device-ui.is-the-one-active`), `#the-one-stage` layout, 1:1 square `.the-one-card` elevation/shadows, lower blur/gradient overlay, metadata/timeline/controls styling, fallback canvas fit, responsive sizing, reduced-motion rules, and 4-mode `.device-mode-selector` grid layout. |
| `tests/healersTheOne.test.js` | **Create** | Unit/integration tests for `HealersTheOnePlayer` (state sync, stale artwork cancellation, fallback behavior, seeking preview/commit/cancel, `destroy()` cleanup, Node-import safety). |
| `tests/deviceMenu.test.js` | **Modify** | Update 3-mode selector test to 4-mode selector (`Basic / Black / Retro Console / The One`), verify `'the-one'` remains enabled when `webglFailed === true`, and verify `.the-one-card` outside-click protection. |
| `tests/app.test.js` | **Modify** | Extend `Healers3DHost` mode-switch matrix & rollback tests to cover `'the-one'` transitions (`2d <-> the-one <-> 3d <-> retro`), `coverFileId` in `getPlayerSnapshot()`, and WebGL-unavailable recovery to `'the-one'`. |
| `tests/build.test.js` | **Modify** | Add `../js/healers-the-one.js` to ES module resolution check and verify `healers-the-one.js` is dynamically imported (not `<script>`-loaded) and preserves single `#audio-player` / `#crt-screen`. |

---

## 4. Component Lifecycle (`HealersTheOnePlayer`)

1. **Construction (`new HealersTheOnePlayer(opts)`):**
   - Validates `container`. Does **not** touch `window`/`document` at module top-level (Node-import safe).
   - Builds the card DOM inside `container` using detached element creation + single append.
   - Binds scoped event listeners on controls (`shuffle`, `prev`, `playPause`, `next`, `repeat`) and timeline (`pointerdown` / `input` / `change` / `keydown` for accessible arrow seeking).
   - Subscribes to `document.visibilitychange`, `prefers-reduced-motion`, and `ResizeObserver` on the card/fallback canvas.
   - Calls `setState(initialState)` immediately if provided.
2. **State Updates (`setState(snapshot)`):**
   - Updates play/pause icon & `aria-label` (`Play` / `Pause`), shuffle `aria-pressed` / `.active`, repeat mode (`off` / `all` / `one` + `1` badge indicator & `aria-label`).
   - Updates title & artist text only when changed (avoiding redundant DOM text mutations on `timeupdate` frames).
   - Updates timeline track fill (`--progress` CSS var / range value) and timestamps only when `!isScrubbingLocal` (prevents thumb jitter while dragging).
   - Triggers artwork transition check if `trackKey` changed; updates visualizer play/pause/idle mirror behavior if fallback is active.
3. **Teardown (`destroy()` / `dispose()`):**
   - Idempotent (`if (this.disposed) return; this.disposed = true;`).
   - Cancels any active scrub cleanly (fires `onSeekCancel()` and removes temporary `window` pointer listeners).
   - Cancels mirror `rAF` loop, disconnects `ResizeObserver`, removes `visibilitychange` and `matchMedia` listeners.
   - Increments `artworkRequestToken` and detaches pending `Image` callbacks.
   - Empties `container.innerHTML = ''` and nulls DOM references.

---

## 5. Artwork-Loading Strategy

```text
setState(snapshot)
  │
  ├── trackKey === lastTrackKey? ──> Skip artwork reload
  │
  └── trackKey changed:
        ├── token = ++artworkRequestToken
        ├── Cancel any pending loader Image (onload = null; onerror = null; src = '')
        ├── Clear visible <img> src; show dot-matrix fallback immediately
        │
        ├── !track.coverFileId? ──> Stay in dot-matrix fallback
        │
        └── track.coverFileId present:
              ├── loader = new Image(); loader.decoding = 'async'
              ├── loader.src = `/api/cover?file_id=${encodeURIComponent(coverFileId)}`
              ├── On load (if token === artworkRequestToken && !disposed && naturalWidth > 0):
              │     ├── Apply src to card <img>, set state `has-artwork`
              │     └── Pause dot-matrix mirror rAF after transition
              └── On error (if token === artworkRequestToken && !disposed):
                    └── Remain in dot-matrix fallback
```

---

## 6. Visual Layout & Responsive Behavior

### 6.1 Stage & Background
- Full-viewport centered flex/grid stage (`#player-the-one-stage`), `position: fixed; inset: 0; z-index: 1; display: grid; place-items: center;`.
- **Light-grey studio background** matching the reference screenshot: subtle studio radial gradient from `#D6D8DB` (center) through `#CACCCE` to `#BEC1C4` (vignette edges).

### 6.2 Centered 1:1 Square Card (`.the-one-card`)
- **Geometry:** `width: min(86vw, 72dvh, 420px); aspect-ratio: 1 / 1;` (`min-width: 260px`), `border-radius: clamp(22px, 5vw, 30px)`, `overflow: hidden`, `position: relative`.
- **Depth & Elevation:** Multi-layered ambient + contact shadow on the light-grey studio surface:
  - `box-shadow: 0 28px 56px -16px rgba(16, 18, 22, 0.34), 0 12px 24px -10px rgba(16, 18, 22, 0.22), 0 0 0 1px rgba(255, 255, 255, 0.22) inset;`
- **Layered Card Internals (bottom to top):**
  1. **Media Layer (100% × 100%):**
     - Dot-matrix fallback `<canvas>` (`object-fit: cover`, fills exact 1:1 square).
     - Album artwork `<img>` (`width: 100%; height: 100%; object-fit: cover;`, fades in smoothly when loaded).
  2. **Lower Blur + Gradient Scrim (`.the-one-scrim`):**
     - Positioned over the lower ~48–52% of the card (`bottom: 0; left: 0; right: 0; height: 52%;`).
     - Soft masked backdrop blur (`backdrop-filter: blur(22px) saturate(1.18); -webkit-backdrop-filter: blur(22px) saturate(1.18);` with `mask-image: linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.65) 28%, black 52%)`) layered with a smooth dark gradient (`linear-gradient(to bottom, rgba(16,17,20,0) 0%, rgba(16,17,20,0.52) 34%, rgba(14,15,18,0.82) 100%)`) so text and controls remain crisp over light or colorful artwork.
     - Fallback for browsers without `backdrop-filter`: slightly stronger dark gradient opacity.
  3. **Foreground Content Stack (`.the-one-overlay`, bottom-aligned inside the card):**
     - **Metadata block:**
       - Title: bold/semibold (`clamp(16px, 4vw, 20px)`), `#FFFFFF`, single-line ellipsis (`text-overflow: ellipsis`).
       - Artist: medium/regular (`clamp(13px, 3.2vw, 15px)`), `rgba(255, 255, 255, 0.78)`, single-line ellipsis.
     - **Timeline block (directly beneath metadata):**
       - Slim translucent track (`height: 4px`, expanding hit area via padding/pseudo-element to >= 28px touch target; filled white `rgba(255,255,255,0.92)` vs track `rgba(255,255,255,0.24)`).
       - Timestamps row below track: left-aligned elapsed (`3:03`) and right-aligned duration/remaining (`-2:51` or `5:54`) in `11px–12px` `tabular-nums`, `rgba(255,255,255,0.68)`.
       - **Zero Lossless badge/label/icon** in the center space between timestamps.
     - **Controls row (beneath timeline):**
       - 5-column symmetric row (`justify-content: space-between; align-items: center;`):
         1. Shuffle (`18px` icon, muted when off, bright white + subtle indicator dot when active)
         2. Previous (`24px` filled icon)
         3. Play / Pause (`30px` filled icon, generous `44×44px` hit target)
         4. Next (`24px` filled icon)
         5. Repeat (`18px` icon, muted when `off`, bright white for `all`, bright white + `'1'` badge for `one`)

### 6.3 Responsive Breakpoints
- **Desktop (`1920×1080`, `1366×768`):** Card capped at `420×420px`, generous studio margin around top chrome (`top-volume-container`, `top-nav-container`). When `#device-panel.is-open` opens on the right (`>= 900px`), card remains centered or shifts gracefully without overlapping the drawer.
- **Mobile Portrait (`390×844`, `360×800`, `320×700`):** `width: min(88vw, 70dvh)` scales card cleanly (`~280px` at `320px` width) with tight proportional padding (`16px–20px`) so all 5 buttons and metadata fit without overflow or clipping.
- **Mobile Landscape (`844×390`):** `72dvh` cap yields a `~280×280px` square card centered below the top controls with zero vertical clipping.

---

## 7. Phased Implementation Plan

### Phase 1 — Shared Snapshot & Mode Host Plumbing
1. Update `getPlayerSnapshot()` in `js/app.js` to expose `track.coverFileId`.
2. Add `#player-the-one-stage` / `#the-one-host` container in `index.html`.
3. Extend `js/device-3d.js`:
   - Add `'the-one'` normalization in `normalizePlayerMode()`.
   - Add `loadTheOnePlayer = async () => import('./healers-the-one.js')` injection parameter in `createHealers3DHost`.
   - Generalize active teardown so switching between `2d`, `3d`, `retro`, and `the-one` cleanly disposes the previous instance, clears `#canvas-host` / `#the-one-host`, and applies `is-the-one-active` / `is-3d-active` and `data-player-variant` atomically.
   - Keep `the-one` functional even when `webglFailed === true` (and fallback cleanly to `2d` only if `healers-the-one.js` itself fails to load/init).

### Phase 2 — Settings Selector & Shell Integration
1. Update `js/device-menu.js`:
   - Add `{ mode: 'the-one', label: 'The One' }` to `modeChoices`.
   - Update `sync3DSettingsUI()` for 4 modes (`disabled` only when `webglFailed && btnMode !== '2d' && btnMode !== 'the-one'`).
   - Update `fitDevice()` to return `--dv-zoom: 1` when `is-the-one-active`.
   - Protect `.the-one-card` clicks in the outside-click listener.
2. Update `css/device.css` for the 4-option `.device-mode-selector` layout (ensuring zero truncation at `320px`).

### Phase 3 — `HealersTheOnePlayer` Component & Styles
1. Implement `js/healers-the-one.js` with:
   - Card DOM construction, accessible `aria-label`s, keyboard scrubbing support.
   - Monotonic-token artwork preloading and stale-response cancellation.
   - Center-cropped 1:1 `#crt-screen` dot-matrix mirror canvas (auto-paused when artwork is visible or tab hidden; single static frame under `prefers-reduced-motion`).
   - Pointer-captured scrubber (`onSeekPreview`, `onSeekCommit`, `onSeekCancel`).
   - Complete `destroy()` cleanup.
2. Add `.player-the-one-stage`, `.the-one-card`, `.the-one-scrim`, metadata, timeline, controls, and responsive/reduced-motion CSS in `css/device.css`.

### Phase 4 — Automated Tests & Verification
1. Create `tests/healersTheOne.test.js`.
2. Update `tests/deviceMenu.test.js`, `tests/app.test.js`, and `tests/build.test.js`.
3. Run `node --test tests/*.test.js` and verify 100% pass.

### Phase 5 — Live Browser QA
1. Run local HTTP/Range test server with tracks both **with** and **without** `coverFileId` (plus simulated 404 cover failure and slow cover load).
2. Execute the Browser QA checklist below across desktop, mobile portrait, and landscape viewports.

---

## 8. Testing Strategy & Regression Safeguards

### 8.1 Automated Node Test Coverage (`node --test tests/*.test.js`)
- **`tests/healersTheOne.test.js` (new):**
  - Node-import safety (no top-level DOM/window access).
  - Initial render + `setState()` updates for title, artist, play/pause, shuffle, repeat (`off`/`all`/`one`), progress, and timestamps.
  - Absence of any Lossless badge/text in rendered markup.
  - Artwork loading state machine: valid `coverFileId` -> displays artwork; missing `coverFileId` -> activates dot-matrix fallback; `onerror` / 0×0 image -> falls back cleanly; rapid `track 1 -> track 2` before track 1 image resolves -> track 1 `onload` ignored via token check.
  - Scrubber lifecycle (`pointerdown` -> `onSeekPreview`, `pointerup` -> `onSeekCommit`, `pointercancel` or `destroy()` mid-drag -> `onSeekCancel`).
  - `destroy()` removes all listeners, cancels `rAF`, nulls pending `Image` handlers, and clears container.
- **`tests/deviceMenu.test.js`:**
  - Verify 4-option Settings selector (`Basic`, `Black`, `Retro Console`, `The One`).
  - Verify WebGL unavailability disables only `Black` and `Retro Console`, leaving `Basic` and `The One` enabled.
  - Verify clicks inside `.the-one-card` keep `#device-panel` open.
- **`tests/app.test.js`:**
  - Verify `getPlayerSnapshot().track.coverFileId` reflects current song.
  - Extend `Healers3DHost` mode matrix to test all transitions involving `the-one` (`2d <-> the-one <-> 3d <-> retro`), overlapping async switches, single active subscription/renderer invariants, and `localStorage` persistence (`?mode=the-one` and stored `'the-one'`).
- **`tests/build.test.js`:**
  - Add `../js/healers-the-one.js` to module import check.
  - Assert `healers-the-one.js` is dynamically imported (no static `<script>` tag), single `#audio-player`, single `#crt-screen`, zero `Auralis` references.

### 8.2 Regression Safeguards
- **Zero changes** to `js/healers-console.js`, `Healers3DPlayer` class in `js/device-3d.js`, `js/device-crt.js`, `js/device-media.js`, `js/device-ui.js`, or `/api/*` endpoints.
- **Single `<audio>` and single `#crt-screen`:** All four modes read from the exact same `<audio id="audio-player">` and `<canvas id="crt-screen">`; mid-stream mode switches never pause or reload audio.
- **No external npm dependencies / no build step:** Pure ES6+ modules and vanilla CSS only.

---

## 9. Browser QA Checklist

1. **Mode Switching & Persistence:**
   - [ ] Switch `Basic -> Black -> Retro Console -> The One -> Basic` (and reverse) mid-playback; audio continues uninterrupted with `document.querySelectorAll('audio').length === 1`.
   - [ ] Rapidly toggle between `The One`, `Retro Console`, and `Black`; verify zero stacked WebGL canvases, zero duplicate listeners, and zero console errors.
   - [ ] Select `The One`, reload page without `?mode=`; verify `The One` restores automatically from `localStorage`.
   - [ ] Load directly with `/?mode=the-one`; verify `The One` boots cleanly.
2. **Visual & Artwork Fidelity:**
   - [ ] Light-grey studio background matches reference; card is centered `1:1` square with soft elevated shadow.
   - [ ] Track with `coverFileId` loads and displays full-bleed album artwork with lower blur/gradient overlay, crisp title + artist, timeline beneath metadata, and 5 controls beneath timeline.
   - [ ] Zero Lossless badges, icons, or text anywhere on the card.
   - [ ] Track without `coverFileId` (and track whose `/api/cover` returns 404) keeps identical `1:1` square card dimensions and displays the animated dot-matrix visualizer inside the card.
   - [ ] Rapidly skip `Next` across multiple tracks; stale artwork from skipped tracks never flashes or persists on the new track.
3. **Interactive Controls & Drawers:**
   - [ ] Play/Pause, Next, Previous, Shuffle, and Repeat (`off -> all -> one`) update immediately and sync with `Basic`/`Black`/`Retro`.
   - [ ] Scrubbing the timeline previews time smoothly without thumb snap-back and commits seek on release.
   - [ ] Top-left volume control, top-right Search overlay, and hamburger drawer (`Songs`, `Playlists`, `Artists`, `Settings`, `Queue`) remain functional and do not close when interacting with the card.
4. **Responsive & Accessibility:**
   - [ ] Verify at `1920×1080`, `1366×768`, `390×844`, `360×800`, `320×700`, and `844×390` (zero clipping, zero horizontal scroll, no truncated Settings mode labels).
   - [ ] Verify `prefers-reduced-motion: reduce` freezes visualizer fallback to a static frame and disables cross-fade motion.
   - [ ] Verify keyboard navigation (`Tab`, `Enter`/`Space` on buttons, `ArrowLeft`/`ArrowRight` on scrubber) and ARIA labels.

---

## 10. Architectural Uncertainties Requiring Clarification Before Implementation

1. **Embedded Artwork Source Scope:**  
   Currently, `api/songs.js` provides `song.coverFileId` (Telegram's extracted `audio.thumbnail` / `audio.thumb`), served via `/api/cover?file_id=...`. Some Telegram audio uploads may lack `thumbnail`, or Telegram thumbnails may be lower resolution (`<= 320px`). Should `The One` **strictly reuse `song.coverFileId` -> `/api/cover`** (simplest, matches *"Reuse existing embedded-artwork extraction or metadata pipeline if available"*), or do you also want a client-side HTTP-Range binary ID3/MP4/FLAC picture parser against `/api/stream` when `coverFileId` is absent?
2. **Dot-Matrix Visualizer Reuse Mechanism:**  
   Because `#crt-screen` uses a `48×30` (`16:10`) grid where `cell = canvas.width / 48`, resizing `#crt-screen` itself to `1:1` would leave the bottom `37.5%` blank unless `device-crt.js` is modified. Should `The One` **mirror `#crt-screen` onto a read-only center-cropped `1:1` `<canvas>` inside the card** (matching `device-3d.js` / `healers-console.js` `CanvasTexture` reuse, active only during fallback), or re-parent `#crt-screen` with CSS `160%` width cropping?
3. **Right-Side Timeline Timestamp Format:**  
   The Instagram Story screenshot shows remaining time (`-2:51`), whereas Basic and Retro Console display total duration (`5:54`). Should `The One` display remaining time (`-M:SS`) to match the screenshot, or total duration (`M:SS`) to match the rest of Healers?
4. **Global Chrome & Drawer Theme in `the-one` Mode:**  
   On the light-grey studio background, should the top-left volume pill, top-right Search/Menu buttons, and slide-out `#device-panel` keep the existing dark `#171717` finish (like `Basic` and `Black`), or adopt a custom light/frosted studio finish?
5. **Mode Host Ownership:**  
   Confirm extending `Healers3DHost` in `js/device-3d.js` to orchestrate all four modes (`2d`, `3d`, `retro`, `the-one`) — keeping `is3DActive()` `false` for `the-one` so WebGL is neither loaded nor required — rather than splitting a new top-level mode manager outside `device-3d.js`.
6. **Card Orientation & Queue Access:**  
   Confirm the square card sits level (`0deg`, centered, no permanent sticker tilt) with soft layered shadow elevation, and that Queue access remains via the top-right drawer (preserving the exact 5-button row from the reference: `Shuffle`, `Prev`, `Play/Pause`, `Next`, `Repeat`).
