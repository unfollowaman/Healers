# Healers Retro Console — Step 6 Browser QA Report

**Date:** 2026-12-10  
**Scope:** Step 6 Browser QA, verified defect remediation, and final automated test verification for the additive **Retro Console** (`retro`) alongside **Basic** (`2d`) and **Black** (`3d`).  
**QA Harness:** Local Node HTTP/Range server (`http://localhost:4173`) serving workspace static files, mocked `/api/songs` (42 tracks across 6 artists), `/api/cover` SVGs, and HTTP 206 range-capable `/api/stream` PCM WAV audio. Three.js `0.168.0` loaded live from `https://cdn.jsdelivr.net`.

> **Status Legend:** `PASS` (verified in live browser), `FAIL` (verified defect), `BLOCKED` (unable to execute in sandboxed browser tool), `NOT TESTED` (not attempted).

---

## 1. Browser & Version Used
- **Browser Engine:** Built-in Chromium/Playwright webview (`webview_browser`), desktop DPR `1.5` (observed via `<canvas width="2049" height="1152">` on `1366×768`).
- **Exact `navigator.userAgent` / Version String:** `BLOCKED` (`page.evaluate` is disabled inside the `webview_browser` Worker sandbox).

## 2. Operating System & Hardware Information Available
- **Host OS:** Windows workstation (`win32`).
- **WebGL Vendor / Renderer Strings:** `BLOCKED` (`page.evaluate` restriction prevented reading `WEBGL_debug_renderer_info` directly from JS). Live WebGL2/Three.js `0.168.0` rendering, `PCFSoftShadowMap`, `PMREMGenerator` environment lighting, and `MeshPhysicalMaterial` clearcoat shaders rendered visually across all tested viewports.

## 3. Viewports Tested
| Category | Viewport Size | Pre-Fix Status | Post-Fix Status |
|---|---|---|---|
| Desktop | `1920 × 1080` | `FAIL` (top lanyard clipped; bottom edge touched HUD) | `PASS` |
| Desktop | `1366 × 768` | `FAIL` (top lanyard/casing clipped; `#hud-now-playing` overlap) | `PASS` |
| Mobile Portrait | `390 × 844` | `FAIL` (left/right casing & side controls clipped horizontally) | `PASS` |
| Mobile Portrait | `360 × 800` | `FAIL` (left/right casing & side controls clipped horizontally) | `PASS` |
| Mobile Portrait | `320 × 700` | `FAIL` (horizontal clipping + `"Retro Co..."` label truncation) | `PASS` |
| Mobile Landscape | `844 × 390` | `FAIL` (top clipping + `#hud-now-playing` / `.studio-hud` overlap) | `PASS` |

---

## 4. Results for Each Player Mode
| Mode | Status | Visual & Runtime Observations |
|---|---|---|
| **Basic (`2d`)** | `PASS` | Renders `#player-pill` (`380×543.67px` desktop), 2D dot-matrix CRT visualizer, slider, metadata, and transport controls cleanly at desktop and mobile (`390×844`, `320×700`); `#player-3d-stage` and `#hud-now-playing` stay hidden; zero regressions. |
| **Black (`3d`)** | `PASS` | Preserves dark textured obsidian 3D player centered with full margins across `1366×768`, `390×844`, and `320×700`; `#hud-now-playing` and `#player-pill` stay hidden; existing `Healers3DPlayer` behavior intact. |
| **Retro Console (`retro`)** | `PASS` | Renders ivory porcelain enclosure, bevels, 4 corner screws, dot-matrix screen reflection & live visualizer patterns, recessed bezel, progress bar, tactile front controls, brushed-silver volume knob, left metallic knurled dial, orange/pink side buttons, yellow top lanyard loop, rear `"Healers"` battery cover branding, and `#hud-now-playing` pill. Post-fix framing fits every desktop, portrait, and landscape viewport without clipping. |

---

## 5. Mode-Switching Results
| Transition / Scenario | Status | Observations |
|---|---|---|
| **Basic → Black → Retro → Basic** | `PASS` | Clean visual/attribute transitions (`data-player-variant`: unset → `"black"` → `"retro"` → unset), single shared `<audio>` element (`1`), active canvas count stays `1` hidden in Basic (`2` total canvases) and `2` in 3D modes. |
| **Black → Retro → Black** | `PASS` | No overlapping loops, stale HUD pills, or failed module loads. |
| **Retro → Basic → Retro** | `PASS` | Clean disposal of outgoing WebGL canvas on Basic entry and fresh Retro mount on return with immediate synchronized metadata/progress/play state. |
| **Rapid 6-Switch Stress (`Basic→Black→Retro→Black→Retro→Basic`)** | `PASS` | Completed smoothly with `0` console errors and `0` failed network requests; active radio `aria-checked="true"` matched every transition. |
| **Reload Persistence (`localStorage`)** | `PASS` | Selecting `Black` and reloading `http://localhost:4173/` (no `?mode=`) restored `Black`; selecting `Retro Console` and reloading restored `Retro Console`. |

---

## 6. Functional Control Test Results
| Control | Target Action | Status | Browser Observations |
|---|---|---|---|
| **Orange Side Button (`sideTop`)** | Mute / unmute | `PASS` | Verified on desktop (`1366×768`) and mobile (`390×844`): toggles `#mute-button` `aria-pressed` (`"false"` ↔ `"true"`), updates volume icon and volume knob state. |
| **Metallic Side Dial (`scrollDial`)** | Context-aware Songs / Queue scroll | `PASS` | With Queue open, scrolled Queue items vertically without seeking playback; with Queue closed & Songs open (incl. paused playback and after fixing desktop drawer clearance), scrolled Songs rows vertically without seeking (`00:29 / 00:40` unchanged). |
| **Pink Pill Button (`sidePill`)** | Open Playlists tab | `PASS` | Verified on desktop (`1366×768`) and default-framed mobile (`390×844`): opens `#device-panel.is-open` directly on `Playlists` (`aria-selected="true"`). |
| **Bottom Pink Dot (`sideDot`)** | Open Artists tab | `PASS` | Verified on desktop (`1366×768`) and default-framed mobile (`390×844`): opens/switches `#device-panel.is-open` directly to `Artists` (`aria-selected="true"`). |
| **Front Progress Bar** | Seek preview & commit / cancel | `PASS` | Horizontal pointer drag jumped and committed playback position (`00:29 → 00:34` and back to `00:05`). *Note:* dragging vertically above/below the bar while moving horizontally continues tracking horizontal X and commits on release (pinch/`pointercancel`/dispose cancel paths remain covered in Node tests). |
| **Previous (`prev`)** | Previous track | `PASS` | Switched to previous track, updated `#hud-now-playing`, and streamed `206 /api/stream`. |
| **Play / Pause (`playPause`)** | Toggle playback (incl. fresh load) | `PASS` | Post-fix fresh startup click immediately fetched `/api/stream?file_id=qa-track-1` (`206`), transitioned SVG Play → Pause, animated CRT screen, and advanced timer (`00:00 → 00:06`); second click paused cleanly. |
| **Next (`next`)** | Next track | `PASS` | Advanced tracks, updated `#hud-now-playing`, and streamed `206 /api/stream`. |
| **Blue Shuffle (`shuffle`)** | Toggle shuffle | `PASS` | Toggled shuffle control cleanly without errors. |
| **Yellow Repeat (`repeat`)** | Cycle repeat mode | `PASS` | Cycled through repeat states cleanly across 3 presses (`'1'` badge rendered cleanly on repeat-one). |
| **Red/Orange Queue (`queue`)** | Open / close Queue | `PASS` | Click 1 opened `#queue-container` inside `#device-panel.is-open`; click 2 closed Queue cleanly (desktop & mobile `390×844`). |
| **Large Volume Knob (`volumeKnob`)** | Adjust volume | `PASS` | Dragging rotated 3D knob smoothly and synced `#volume-bar` (`1` → `0.63` → `0.94`). |
| **`.studio-hud` + Camera Gestures** | `+`, `-`, `Flip Backside`, `Reset View`, double-click, drag | `PASS` | Zoomed in/out, rotated to rear `"Healers"` cover, reset to front via `Reset View` and background double-click cleanly. |

---

## 7. Playback Continuity Results
- **Shared Audio Engine:** Confirmed `document.querySelectorAll('audio').length === 1` across all modes and switches (`PASS`).
- **Mid-Stream Mode Switching (`Retro → Black → Basic → Retro`):** While playing `/api/stream` (`206 Partial Content`), audio remained unpaused and continuous through every switch, naturally auto-advancing `Signal Study No. 42` (`00:36`) → `Signal Study No. 01` → `Signal Study No. 02`, with `#hud-now-playing`, `#player-pill`, CRT visualizer, and button icons synchronized throughout (`PASS`).

---

## 8. Responsive Behavior
- **Desktop (`1920×1080`, `1366×768`):** Post-fix console sits centered with full top lanyard headroom and clear gap above `#hud-now-playing` and `.studio-hud`; `scrollWidth <= innerWidth` (`0` horizontal overflow). At `1366×768` with `#device-panel.is-open` (`430px` right drawer), the console stays clear of the drawer (`final_step_64.png`), though the drawer overlaps the rightmost `.studio-hud` `Reset View` pill (`PASS` overall).
- **Mobile Portrait (`390×844`, `360×800`, `320×700`):** Post-fix responsive radius fits the full width of the console including left metallic dial, orange mute, pink pill/dot, and right blue tab with zero horizontal clipping (`scrollWidth <= innerWidth`). Settings `Player design` segmented control renders `Basic`, `Black`, and `Retro Console` with zero ellipsis truncation even at `320×700` (`PASS`).
- **Landscape (`844×390`):** Post-fix compact landscape HUD offsets + `heightFill: 0.60` keep the entire Retro Console vertically clear of `.hud-now-playing` (`y=306.07`) and `.studio-hud` (`y=350`) with no clipping (`PASS`).

---

## 9. WebGL Lifecycle Results
| Check | Status | Details |
|---|---|---|
| **Three.js `0.168.0` CDN Import** | `PASS` | `three.module.js` and `OrbitControls.js` loaded cleanly via HTTP 200; lazy `js/healers-console.js` module loaded on Retro selection. |
| **Renderer Creation & Disposal** | `PASS` | Basic mode retains 0 active 3D WebGL canvases (`1` hidden CRT canvas total); Black and Retro modes each mount 1 active WebGL canvas (`2` total canvases) cleanly without stacking canvases across switches. |
| **ResizeObserver & Viewport Transitions** | `PASS` | Added `#canvas-host canvas { width: 100% !important; height: 100% !important; }` plus responsive radius recalculation inside `resize()`, eliminating stale inline-pixel lag across `1920×1080 → 390×844 → 1366×768` live resizes. |
| **Synthetic `WEBGL_lose_context` Test** | `BLOCKED` | `page.evaluate` is disabled in `webview_browser`, preventing programmatic injection of `WEBGL_lose_context` inside the running tab (fallback taxonomy & `webglcontextlost` listener paths remain covered by `tests/app.test.js` and `tests/healersConsole.test.js`). No spontaneous context loss occurred during browser QA. |
| **Context Restoration Support** | `NOT SUPPORTED` *(by architecture)* | Per Step 4.1 audit & implementation plan, confirmed `webglcontextlost` triggers idempotent fallback to Basic (`'2d'`) rather than attempting in-place WebGL scene restoration. |

---

## 10. Console & Network Errors
- **Passes 1 & 3 (Pre-Fix):**
  - 1 console error observed when clicking Play on initial unloaded audio (`Play failed: [object DOMException]` at `js/app.js:2442`).
  - `0` network errors across all 50+ requests.
- **Pass 4 (Post-Fix Verification):**
  - **Console Errors:** **`0`** across fresh load, initial Play click, desktop/mobile/landscape interactions, and drawer selection.
  - **Failed Network Requests (`>= 400`):** **`0`** across 50 requests (`HTTP 200` for HTML/CSS/JS/Three.js CDN/songs/covers, `HTTP 206` for `/api/stream`).

---

## 11. Performance Observations & Actual Measurements
- **Measured Initial Load (`?mode=retro`, `waitUntil: 'load'`, local QA server + jsDelivr CDN, `1366×768`):** `3,402 ms` elapsed across `15` initial requests.
- **Measured Rapid 6-Switch Mode Timings (Pass 3, desktop):**
  - Switch to `Basic`: `662 ms` / `668 ms`
  - Switch to `Black`: `1,852 ms` / `2,092 ms`
  - Switch to `Retro Console`: `2,229 ms` / `3,027 ms`
- **JS Heap / GPU Frame-Time Telemetry:** `BLOCKED` (no `performance.memory` / frame-counter script evaluation via `page.evaluate`).
- **Qualitative Observation:** Smooth orbit damping, CRT LED dot animations, dial/knob rotation, and audio playback observed at `1366×768`, `1920×1080`, `390×844`, `360×800`, `320×700`, and `844×390` with no visible stutter or audio interruption.

---

## 12. Defects Discovered
1. **Default Camera Framing Clipped Desktop/Landscape Top & Mobile Portrait Sides (`js/healers-console.js`):** Fixed `radius: 7.45` and `cameraTarget.y = -0.18` clipped the top lanyard/casing at `1920×1080`, `1366×768`, and `844×390`, caused bottom casing overlap behind `#hud-now-playing`, and horizontally clipped the left dial/pink buttons/right edge on `390×844`, `360×800`, and `320×700`.
2. **Initial Play Button Failed with `DOMException` (`js/app.js`):** `loadSongs()` set `state.currentIndex = 0` without setting `audio.src`, so `togglePlayPause()` (`state.currentIndex === -1`) skipped `startSong(0)` and invoked `audio.play()` on an empty source.
3. **Songs Drawer Blanked After Selecting a Track (`js/device-menu.js` / `js/app.js`):** Clicking a track in `#songs-overlay` called `closeSongsOverlay()`, hiding `#songs-overlay` while leaving `#device-panel.is-open` visibly open with all 5 inner views hidden.
4. **Narrow Mobile (`320×700`) Settings Label Truncation (`css/device.css`):** Equal `repeat(3, minmax(0, 1fr))` grid columns gave `"Retro Console"` only `65.77 px`, truncating it to `"Retro Co..."`.
5. **Narrow-Screen Side Button Hit Precision & Mobile Canvas Resize Lag (`js/healers-console.js`, `css/device.css`):** Small flush side-button meshes on `390×844` were easy to miss on touch/pointer taps, and `<canvas>` kept inline pixel dimensions momentarily on viewport transitions.
6. **Landscape (`844×390`) HUD Compression (`css/device.css`):** Bottom HUD stack consumed too much vertical clearance on `390 px` short screens, contributing to HUD/button overlap prior to framing + CSS adjustment.

---

## 13. Fixes Applied
1. **[js/healers-console.js](file:///C:/Users/toppe/.gemini/antigravity/worktrees/Healers/healers_3d_console_audit/js/healers-console.js):**
   - Adjusted `cameraTarget.y` from `-0.18` to `-0.06`, added `_computeResponsiveFraming(w, h)` inside `resize()` and `resetCamera()` (tracking `_hasCustomZoom` so manual zoom persists until Reset View, while default framing dynamically fits all desktop, portrait mobile, and landscape viewports within `minRadius: 4.3` – scaled `maxRadius`), and verified visually across `1920×1080`, `1366×768`, `390×844`, `360×800`, `320×700`, and `844×390` (`PASS`).
   - Added invisible transparent `hitProxy` raycast hitboxes on `sideTop`, `sidePill`, and `sideDot` inside `createSideDetails()` without altering visible 3D geometry (`PASS` on `390×844` direct taps).
2. **[js/app.js](file:///C:/Users/toppe/.gemini/antigravity/worktrees/Healers/healers_3d_console_audit/js/app.js):**
   - Updated `togglePlayPause()` to call `startSong(state.currentIndex >= 0 ? state.currentIndex : 0)` when `elements.audio` has no `src` attribute yet (`PASS`, `0` console errors).
3. **[js/device-menu.js](file:///C:/Users/toppe/.gemini/antigravity/worktrees/Healers/healers_3d_console_audit/js/device-menu.js):**
   - Added `songsOverlay` `MutationObserver` closing `#device-panel` cleanly via `closePanel({ skipFocus: true })` whenever external `#songs-overlay` closure leaves all 5 drawer views hidden (`PASS`).
4. **[css/device.css](file:///C:/Users/toppe/.gemini/antigravity/worktrees/Healers/healers_3d_console_audit/css/device.css):**
   - Added `body.device-ui #canvas-host canvas { width: 100% !important; height: 100% !important; display: block; }`.
   - Adjusted `@media (max-width: 360px)` `.device-mode-selector` column weights (`0.85fr / 0.85fr / 1.3fr`, `10px` font) so `"Retro Console"` displays untruncated at `320×700` (`PASS`).
   - Added `@media (max-height: 480px)` compact bottom offsets for `.studio-hud` and `[data-player-variant="retro"] .hud-now-playing` (`PASS` at `844×390`).
5. **[tests/healersConsole.test.js](file:///C:/Users/toppe/.gemini/antigravity/worktrees/Healers/healers_3d_console_audit/tests/healersConsole.test.js):**
   - Updated `zoomBy(0.5)` → `zoomBy(0.25)` in the min-radius clamp test so `minRadius = 4.3` clamping remains exercised against the updated responsive default radius (`7/7` pass).

---

## 14. Final Automated Test Results
Executed cleanly after the final edit with zero concurrent browser load:
- `node --test tests/build.test.js`: **10 passed, 0 failed, 0 skipped** (exit code `0`)
- `node --test tests/*.test.js`: **113 passed, 0 failed, 0 skipped** (exit code `0`)

---

## 15. Remaining Limitations
1. **Sandboxed JS Evaluation Limits:** Because `page.evaluate` is disabled in the `webview_browser` sandbox, exact `navigator.userAgent`, WebGL vendor/renderer strings, `performance.memory` heap deltas, and live `WEBGL_lose_context` injection inside the browser could not be executed programmatically (`BLOCKED`).
2. **Simulated Backend Streams:** Browser QA ran against a local Node QA server supplying mocked `/api/songs`, `/api/cover`, and range-capable WAV streams rather than live Telegram/Upstash production endpoints.
3. **Physical Mobile Hardware & Native Browser Engines:** Testing used desktop Chromium/Playwright viewport emulation rather than physical iOS Safari / Android Chrome hardware touchscreens and thermal/GPU frame-time profilers.
4. **Minor Drawer Pill Overlap (`1366×768`):** When the right-side `.device-panel` drawer is open at `1366×768`, it overlaps the rightmost `Reset View` pill in the fixed bottom `.studio-hud` bar (pre-existing layout behavior shared with Black 3D mode).
