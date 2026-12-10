(function () {
    'use strict';

    function initCRT() {
        var canvas = document.querySelector('#crt-screen');
        var audio = document.querySelector('#audio-player');

        if (!canvas) return;

        var ctx = canvas.getContext('2d');
        if (!ctx) return;

        var COLS = 48;
        var ROWS = 30;
        var TOTAL_CELLS = COLS * ROWS; // 1440

        // Fixed RGB palette
        var PALETTE = [
            [255, 62, 165],  // #FF3EA5 (pink)
            [192, 75, 255],  // #C04BFF (purple)
            [110, 107, 255], // #6E6BFF (indigo)
            [56, 182, 255],  // #38B6FF (blue)
            [46, 230, 214],  // #2EE6D6 (cyan)
            [255, 138, 61]   // #FF8A3D (orange)
        ];

        // Allocate buffers once
        var activeBrightness = new Float32Array(TOTAL_CELLS);
        var activeColorIndex = new Float32Array(TOTAL_CELLS);
        var incomingBrightness = new Float32Array(TOTAL_CELLS);
        var incomingColorIndex = new Float32Array(TOTAL_CELLS);
        var sparkleGrid = new Float32Array(TOTAL_CELLS);
        var frameBrightness = new Float32Array(TOTAL_CELLS);
        var frameColor = new Float32Array(TOTAL_CELLS);

        // 5-row dot-matrix bitmap font for Retro Console top-left CRT track badge
        var DOT_FONT = {
            'A': ['010', '101', '111', '101', '101'],
            'B': ['110', '101', '110', '101', '110'],
            'C': ['011', '100', '100', '100', '011'],
            'D': ['110', '101', '101', '101', '110'],
            'E': ['111', '100', '110', '100', '111'],
            'F': ['111', '100', '110', '100', '100'],
            'G': ['011', '100', '101', '101', '011'],
            'H': ['101', '101', '111', '101', '101'],
            'I': ['111', '010', '010', '010', '111'],
            'J': ['001', '001', '001', '101', '010'],
            'K': ['101', '101', '110', '101', '101'],
            'L': ['100', '100', '100', '100', '111'],
            'M': ['10001', '11011', '10101', '10001', '10001'],
            'N': ['1001', '1101', '1011', '1001', '1001'],
            'O': ['010', '101', '101', '101', '010'],
            'P': ['110', '101', '110', '100', '100'],
            'Q': ['010', '101', '101', '110', '011'],
            'R': ['110', '101', '110', '101', '101'],
            'S': ['011', '100', '010', '001', '110'],
            'T': ['111', '010', '010', '010', '010'],
            'U': ['101', '101', '101', '101', '111'],
            'V': ['101', '101', '101', '010', '010'],
            'W': ['10001', '10001', '10101', '11011', '10001'],
            'X': ['101', '101', '010', '101', '101'],
            'Y': ['101', '101', '010', '010', '010'],
            'Z': ['111', '001', '010', '100', '111'],
            '0': ['111', '101', '101', '101', '111'],
            '1': ['010', '110', '010', '010', '111'],
            '2': ['110', '001', '010', '100', '111'],
            '3': ['110', '001', '010', '001', '110'],
            '4': ['101', '101', '111', '001', '001'],
            '5': ['111', '100', '110', '001', '110'],
            '6': ['011', '100', '111', '101', '111'],
            '7': ['111', '001', '010', '010', '010'],
            '8': ['111', '101', '111', '101', '111'],
            '9': ['111', '101', '111', '001', '110'],
            ' ': ['00', '00', '00', '00', '00'],
            '.': ['0', '0', '0', '0', '1'],
            ',': ['00', '00', '00', '01', '10'],
            ':': ['0', '1', '0', '1', '0'],
            '-': ['00', '00', '11', '00', '00'],
            '_': ['000', '000', '000', '000', '111'],
            '\'': ['1', '1', '0', '0', '0'],
            '"': ['101', '101', '000', '000', '000'],
            '!': ['1', '1', '1', '0', '1'],
            '?': ['110', '001', '010', '000', '010'],
            '/': ['001', '001', '010', '100', '100'],
            '(': ['01', '10', '10', '10', '01'],
            ')': ['10', '01', '01', '01', '10'],
            '&': ['010', '101', '010', '101', '011'],
            '+': ['000', '010', '111', '010', '000'],
            '|': ['1', '1', '1', '1', '1']
        };

        var cachedTitleRaw = '';
        var cachedArtistRaw = '';
        var cachedTitleMaxCols = 0;
        var cachedArtistMaxCols = 0;
        var cachedTitleCols = [];
        var cachedArtistCols = [];
        var cachedHudTitleEl = null;
        var cachedHudArtistEl = null;
        var motionMql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
        var isReducedMotion = Boolean(motionMql && motionMql.matches);

        function normalizeDotText(raw) {
            var str = String(raw || '').trim();
            if (!str) return '';
            if (typeof str.normalize === 'function') {
                str = str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            }
            return str.toUpperCase();
        }

        function encodeDotString(text) {
            var cols = [];
            for (var i = 0; i < text.length; i++) {
                var ch = text.charAt(i);
                var glyph = DOT_FONT[ch] || DOT_FONT[' '];
                var gw = glyph[0].length;
                for (var gx = 0; gx < gw; gx++) {
                    var mask = 0;
                    for (var gy = 0; gy < 5; gy++) {
                        if (glyph[gy].charAt(gx) === '1') {
                            mask |= (1 << gy);
                        }
                    }
                    cols.push(mask);
                }
                if (i < text.length - 1) {
                    cols.push(0); // 1-column inter-character gap
                }
            }
            return cols;
        }

        function compileDotColumns(raw, maxCols) {
            var text = normalizeDotText(raw);
            if (!text) return [];
            var cols = encodeDotString(text);
            if (cols.length <= maxCols) return cols;

            var ellipsis = '...';
            var trimmed = text;
            while (trimmed.length > 1) {
                trimmed = trimmed.slice(0, -1).replace(/\s+$/, '');
                var candidate = encodeDotString(trimmed + ellipsis);
                if (candidate.length <= maxCols) {
                    return candidate;
                }
            }
            return encodeDotString(ellipsis).slice(0, maxCols);
        }

        function isRetroModeActive() {
            return Boolean(
                document.body &&
                document.body.dataset &&
                document.body.dataset.playerVariant === 'retro'
            );
        }

        function getTrackDisplayTexts() {
            var snap = window.HealersPlayer && typeof window.HealersPlayer.getState === 'function'
                ? window.HealersPlayer.getState()
                : null;
            var track = snap && snap.track ? snap.track : null;
            if (!cachedHudTitleEl && typeof document.getElementById === 'function') {
                cachedHudTitleEl = document.getElementById('hud-now-title');
            }
            if (!cachedHudArtistEl && typeof document.getElementById === 'function') {
                cachedHudArtistEl = document.getElementById('hud-now-artist');
            }
            var title = (track && track.title) || (cachedHudTitleEl && cachedHudTitleEl.textContent) || 'No Song Loaded';
            var artist = (track && track.artist) || (cachedHudArtistEl && cachedHudArtistEl.textContent) || 'Ready to play';
            return { title: String(title), artist: String(artist) };
        }

        function drawRoundedCard(x, y, w, h, r) {
            if (typeof ctx.quadraticCurveTo === 'function' && typeof ctx.closePath === 'function') {
                ctx.beginPath();
                ctx.moveTo(x + r, y);
                ctx.lineTo(x + w - r, y);
                ctx.quadraticCurveTo(x + w, y, x + w, y + r);
                ctx.lineTo(x + w, y + h - r);
                ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
                ctx.lineTo(x + r, y + h);
                ctx.quadraticCurveTo(x, y + h, x, y + h - r);
                ctx.lineTo(x, y + r);
                ctx.quadraticCurveTo(x, y, x + r, y);
                ctx.closePath();
                ctx.fill();
                if (typeof ctx.stroke === 'function') {
                    ctx.stroke();
                }
            } else {
                ctx.fillRect(x, y, w, h);
            }
        }

        function drawCompactDotLine(colsData, startX, startY, pitch, dotR, color) {
            if (!colsData || !colsData.length) return;
            var twoPi = Math.PI * 2;
            ctx.fillStyle = color;
            if (typeof ctx.moveTo === 'function') {
                ctx.beginPath();
                for (var c = 0; c < colsData.length; c++) {
                    var mask = colsData[c];
                    if (!mask) continue;
                    var cx = startX + (c + 0.5) * pitch;
                    for (var gy = 0; gy < 5; gy++) {
                        if (mask & (1 << gy)) {
                            var cy = startY + (gy + 0.5) * pitch;
                            ctx.moveTo(cx + dotR, cy);
                            ctx.arc(cx, cy, dotR, 0, twoPi);
                        }
                    }
                }
                ctx.fill();
            } else {
                for (var c2 = 0; c2 < colsData.length; c2++) {
                    var m2 = colsData[c2];
                    if (!m2) continue;
                    var cx2 = startX + (c2 + 0.5) * pitch;
                    for (var gy2 = 0; gy2 < 5; gy2++) {
                        if (m2 & (1 << gy2)) {
                            var cy2 = startY + (gy2 + 0.5) * pitch;
                            ctx.beginPath();
                            ctx.arc(cx2, cy2, dotR, 0, twoPi);
                            ctx.fill();
                        }
                    }
                }
            }
        }

        function drawRetroCornerOverlay() {
            if (!isRetroModeActive()) return;

            var marginX = cell * 1.15;
            var marginY = cell * 1.15;
            var padX = cell * 0.85;
            var padY = cell * 0.65;
            var titlePitch = cell * 0.40;
            var artistPitch = cell * 0.33;
            var titleDotR = titlePitch * 0.38;
            var artistDotR = artistPitch * 0.38;
            var lineGap = cell * 0.65;
            var maxBadgeW = canvas.width * 0.72;
            var maxInnerW = Math.max(cell * 8, maxBadgeW - padX * 2);
            var titleMaxCols = Math.max(8, Math.floor(maxInnerW / titlePitch));
            var artistMaxCols = Math.max(8, Math.floor(maxInnerW / artistPitch));

            var texts = getTrackDisplayTexts();
            if (texts.title !== cachedTitleRaw || titleMaxCols !== cachedTitleMaxCols) {
                cachedTitleRaw = texts.title;
                cachedTitleMaxCols = titleMaxCols;
                cachedTitleCols = compileDotColumns(texts.title, titleMaxCols);
            }
            if (texts.artist !== cachedArtistRaw || artistMaxCols !== cachedArtistMaxCols) {
                cachedArtistRaw = texts.artist;
                cachedArtistMaxCols = artistMaxCols;
                cachedArtistCols = compileDotColumns(texts.artist, artistMaxCols);
            }

            if (!cachedTitleCols.length && !cachedArtistCols.length) return;

            var titleW = cachedTitleCols.length * titlePitch;
            var artistW = cachedArtistCols.length * artistPitch;
            var contentW = Math.max(titleW, artistW);
            var titleH = cachedTitleCols.length ? (5 * titlePitch) : 0;
            var artistH = cachedArtistCols.length ? (5 * artistPitch) : 0;
            var hasBoth = cachedTitleCols.length > 0 && cachedArtistCols.length > 0;
            var contentH = titleH + (hasBoth ? lineGap : 0) + artistH;

            var boxW = Math.min(maxBadgeW, contentW + padX * 2);
            var boxH = contentH + padY * 2;
            var cornerR = cell * 0.65;

            ctx.fillStyle = 'rgba(8, 9, 16, 0.54)';
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
            ctx.lineWidth = Math.max(1, cell * 0.08);
            drawRoundedCard(marginX, marginY, boxW, boxH, cornerR);

            var textX = marginX + padX;
            var curY = marginY + padY;
            if (cachedTitleCols.length) {
                drawCompactDotLine(cachedTitleCols, textX, curY, titlePitch, titleDotR, '#FFFFFF');
                curY += titleH + lineGap;
            }
            if (cachedArtistCols.length) {
                drawCompactDotLine(cachedArtistCols, textX, curY, artistPitch, artistDotR, '#E2C6FF');
            }
        }

        // Canvas sizing & pixel ratio
        var cell = 0;
        var dpr = 1;

        function updateCanvasSize() {
            var is3DActive = Boolean(document.body && document.body.classList && document.body.classList.contains('is-3d-active'));
            var isCompact = (typeof window.innerWidth === 'number' && window.innerWidth < 900) ||
                Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
            dpr = Math.min(window.devicePixelRatio || 1, (is3DActive && isCompact) ? 1 : 2);
            var rect = canvas.getBoundingClientRect();
            var cssW = rect.width || 600;
            var cssH = rect.height || 360;

            canvas.width = Math.round(cssW * dpr);
            canvas.height = Math.round(cssH * dpr);

            cell = canvas.width / COLS;
        }

        if (window.addEventListener) {
            window.addEventListener('healers:3dmodechange', function () {
                updateCanvasSize();
                if (isReducedMotion) {
                    renderStaticFrame();
                }
            });
            window.addEventListener('healers:statechange', function () {
                if (isReducedMotion) {
                    renderStaticFrame();
                }
            });
        }

        if (window.ResizeObserver) {
            var ro = new ResizeObserver(function () {
                updateCanvasSize();
                if (isReducedMotion) {
                    renderStaticFrame();
                }
            });
            ro.observe(canvas);
        } else {
            window.addEventListener('resize', function () {
                updateCanvasSize();
                if (isReducedMotion) {
                    renderStaticFrame();
                }
            });
        }
        updateCanvasSize();

        // Audio state
        var currentState = 'idle'; // 'idle', 'playing', 'paused'
        var timeScaleTarget = 1.0;
        var timeScaleCurrent = 1.0;
        var brightnessMultTarget = 0.55;
        var brightnessMultCurrent = 0.55;

        // Shuffle bag pattern rotation
        var PATTERN_COUNT = 6;
        var bag = [];
        var lastPatternOfOldBag = -1;

        function getNextPattern() {
            if (bag.length === 0) {
                var newBag = [0, 1, 2, 3, 4, 5];
                // Fisher-Yates shuffle
                for (var i = newBag.length - 1; i > 0; i--) {
                    var j = Math.floor(Math.random() * (i + 1));
                    var tmp = newBag[i];
                    newBag[i] = newBag[j];
                    newBag[j] = tmp;
                }
                var lastIdx = newBag.length - 1;
                if (newBag[lastIdx] === lastPatternOfOldBag && newBag.length > 1) {
                    var swapIdx = Math.floor(Math.random() * lastIdx);
                    var t = newBag[lastIdx];
                    newBag[lastIdx] = newBag[swapIdx];
                    newBag[swapIdx] = t;
                }
                bag = newBag;
            }
            var picked = bag.pop();
            if (bag.length === 0) {
                lastPatternOfOldBag = picked;
            }
            return picked;
        }

        function getRandomDuration() {
            return 7 + Math.random() * 5; // 7 to 12 seconds
        }

        var activePatternIndex = 4; // default sparkle in idle
        var activePatternTime = 0;
        var activePatternDuration = getRandomDuration();

        var inTransition = false;
        var transitionElapsed = 0;
        var TRANSITION_DURATION = 1.2;
        var incomingPatternIndex = -1;
        var incomingPatternTime = 0;
        var incomingPatternDuration = 0;

        // Helper hash for rain
        function hashCol(c) {
            var val = Math.sin(c * 12.9898 + 78.233) * 43758.5453123;
            return val - Math.floor(val);
        }

        // Compute patterns into target buffers
        function computePattern(patternIdx, t, bBuffer, cBuffer, isIdleState) {
            var col, row, idx, s1, s2, s3, v, speed, offset, head, dist, dr, y, bVal, cVal;

            if (patternIdx === 0) {
                // 1. Plasma
                for (row = 0; row < ROWS; row++) {
                    for (col = 0; col < COLS; col++) {
                        idx = row * COLS + col;
                        s1 = Math.sin(col * 0.30 + t);
                        s2 = Math.sin(row * 0.40 - t * 1.3);
                        s3 = Math.sin((col + row) * 0.20 + t * 0.7);
                        v = (s1 + s2 + s3) / 3.0;
                        bBuffer[idx] = 0.5 + 0.5 * v;
                        cBuffer[idx] = 0.1 + 0.3 * (s1 * 0.5 + 0.5) + 0.2 * (col / COLS);
                    }
                }
            } else if (patternIdx === 1) {
                // 2. Rain
                for (col = 0; col < COLS; col++) {
                    speed = 0.6 + 1.2 * hashCol(col * 1.1);
                    offset = hashCol(col * 2.3) * 30.0;
                    head = ((t * speed + offset) % 37) - 7;
                    for (row = 0; row < ROWS; row++) {
                        idx = row * COLS + col;
                        dist = row - head;
                        if (dist >= 0 && dist < 7) {
                            bBuffer[idx] = 1.0 - (dist / 7.0);
                        } else {
                            bBuffer[idx] = 0.0;
                        }
                        cBuffer[idx] = 0.05 + (col / COLS) * 0.45 + (row / ROWS) * 0.1;
                    }
                }
            } else if (patternIdx === 2) {
                // 3. Rings
                var cx = 23.5, cy = 14.5;
                for (row = 0; row < ROWS; row++) {
                    for (col = 0; col < COLS; col++) {
                        idx = row * COLS + col;
                        dist = Math.hypot(col - cx, row - cy);
                        dr = ((dist - t * 9.0) % 12.0 + 12.0) % 12.0;
                        if (dr < 2.2) {
                            bVal = (1.0 - dr / 2.2) * Math.max(0, 1.0 - dist / 40.0);
                        } else {
                            bVal = 0.0;
                        }
                        bBuffer[idx] = Math.min(1.0, Math.max(0.0, bVal));
                        cBuffer[idx] = 0.05 + (dist / 40.0) * 0.5;
                    }
                }
            } else if (patternIdx === 3) {
                // 4. Bars
                for (row = 0; row < ROWS; row++) {
                    y = ((row + t * 4.0) % 6.0 + 6.0) % 6.0;
                    bVal = y < 3.0 ? Math.sin((y / 3.0) * Math.PI) : 0.0;
                    for (col = 0; col < COLS; col++) {
                        idx = row * COLS + col;
                        bBuffer[idx] = bVal;
                        cBuffer[idx] = 0.15 + (row / ROWS) * 0.35 + Math.sin(t * 0.5) * 0.05;
                    }
                }
            } else if (patternIdx === 4) {
                // 5. Sparkle
                var igniteRate = isIdleState ? 0.006 : 0.02;
                for (idx = 0; idx < TOTAL_CELLS; idx++) {
                    sparkleGrid[idx] *= 0.90;
                    if (Math.random() < igniteRate) {
                        sparkleGrid[idx] = 1.0;
                    }
                    bBuffer[idx] = sparkleGrid[idx];
                    col = idx % COLS;
                    row = Math.floor(idx / COLS);
                    cBuffer[idx] = 0.05 + ((col * 3 + row * 7) % 10) * 0.04 + Math.sin(t * 0.3) * 0.05;
                }
            } else if (patternIdx === 5) {
                // 6. Checkerwave
                for (row = 0; row < ROWS; row++) {
                    for (col = 0; col < COLS; col++) {
                        idx = row * COLS + col;
                        if ((col + row) % 2 === 0) {
                            bBuffer[idx] = 0.5 + 0.5 * Math.sin(t * 2.0 + (col + row) * 0.5);
                        } else {
                            bBuffer[idx] = 0.1;
                        }
                        cBuffer[idx] = 0.10 + 0.35 * (0.5 + 0.5 * Math.sin(t * 0.5 + col * 0.1));
                    }
                }
            }
        }

        // Interpolate palette color into RGB
        function getPaletteRGB(pos, outRGB) {
            var norm = ((pos % 1.0) + 1.0) % 1.0;
            var idx = norm * 6.0;
            var i1 = Math.floor(idx) % 6;
            var i2 = (i1 + 1) % 6;
            var frac = idx - Math.floor(idx);

            var c1 = PALETTE[i1];
            var c2 = PALETTE[i2];

            outRGB[0] = Math.round(c1[0] + (c2[0] - c1[0]) * frac);
            outRGB[1] = Math.round(c1[1] + (c2[1] - c1[1]) * frac);
            outRGB[2] = Math.round(c1[2] + (c2[2] - c1[2]) * frac);
        }

        var rgbTemp = [0, 0, 0];

        // Draw current buffers to canvas
        function drawFrame() {
            ctx.fillStyle = '#121320';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            var rOff = cell * 0.36;
            var rGlow = cell * 0.5;
            var twoPi = Math.PI * 2;

            var blendFactor = inTransition ? (transitionElapsed / TRANSITION_DURATION) : 0;
            if (blendFactor > 1) blendFactor = 1;

            var col, row, idx, b, cIndex, alpha, cx, cy;

            if (typeof ctx.moveTo === 'function') {
                // Batch all unlit cells into a single Canvas2D path/fill pass
                ctx.fillStyle = '#191826';
                ctx.beginPath();
                for (row = 0; row < ROWS; row++) {
                    cy = (row + 0.5) * cell;
                    for (col = 0; col < COLS; col++) {
                        idx = row * COLS + col;
                        if (inTransition) {
                            b = (1 - blendFactor) * activeBrightness[idx] + blendFactor * incomingBrightness[idx];
                            cIndex = (1 - blendFactor) * activeColorIndex[idx] + blendFactor * incomingColorIndex[idx];
                        } else {
                            b = activeBrightness[idx];
                            cIndex = activeColorIndex[idx];
                        }
                        b *= brightnessMultCurrent;
                        frameBrightness[idx] = b;
                        frameColor[idx] = cIndex;

                        if (b <= 0.001) {
                            cx = (col + 0.5) * cell;
                            ctx.moveTo(cx + rOff, cy);
                            ctx.arc(cx, cy, rOff, 0, twoPi);
                        }
                    }
                }
                ctx.fill();

                for (row = 0; row < ROWS; row++) {
                    cy = (row + 0.5) * cell;
                    for (col = 0; col < COLS; col++) {
                        idx = row * COLS + col;
                        b = frameBrightness[idx];
                        if (b <= 0.001) continue;

                        cx = (col + 0.5) * cell;
                        getPaletteRGB(frameColor[idx], rgbTemp);
                        alpha = 0.15 + 0.85 * b;

                        ctx.fillStyle = 'rgba(' + rgbTemp[0] + ',' + rgbTemp[1] + ',' + rgbTemp[2] + ',' + alpha.toFixed(3) + ')';
                        ctx.beginPath();
                        ctx.arc(cx, cy, rOff, 0, twoPi);
                        ctx.fill();

                        if (b > 0.7) {
                            ctx.fillStyle = 'rgba(' + rgbTemp[0] + ',' + rgbTemp[1] + ',' + rgbTemp[2] + ',0.18)';
                            ctx.beginPath();
                            ctx.arc(cx, cy, rGlow, 0, twoPi);
                            ctx.fill();
                        }
                    }
                }

                drawRetroCornerOverlay();
                return;
            }

            for (row = 0; row < ROWS; row++) {
                cy = (row + 0.5) * cell;
                for (col = 0; col < COLS; col++) {
                    idx = row * COLS + col;
                    cx = (col + 0.5) * cell;

                    if (inTransition) {
                        b = (1 - blendFactor) * activeBrightness[idx] + blendFactor * incomingBrightness[idx];
                        cIndex = (1 - blendFactor) * activeColorIndex[idx] + blendFactor * incomingColorIndex[idx];
                    } else {
                        b = activeBrightness[idx];
                        cIndex = activeColorIndex[idx];
                    }

                    b *= brightnessMultCurrent;

                    if (b <= 0.001) {
                        ctx.fillStyle = '#191826';
                        ctx.beginPath();
                        ctx.arc(cx, cy, rOff, 0, twoPi);
                        ctx.fill();
                    } else {
                        getPaletteRGB(cIndex, rgbTemp);
                        alpha = 0.15 + 0.85 * b;

                        ctx.fillStyle = 'rgba(' + rgbTemp[0] + ',' + rgbTemp[1] + ',' + rgbTemp[2] + ',' + alpha.toFixed(3) + ')';
                        ctx.beginPath();
                        ctx.arc(cx, cy, rOff, 0, twoPi);
                        ctx.fill();

                        if (b > 0.7) {
                            ctx.fillStyle = 'rgba(' + rgbTemp[0] + ',' + rgbTemp[1] + ',' + rgbTemp[2] + ',0.18)';
                            ctx.beginPath();
                            ctx.arc(cx, cy, rGlow, 0, twoPi);
                            ctx.fill();
                        }
                    }
                }
            }

            drawRetroCornerOverlay();
        }

        function renderStaticFrame() {
            computePattern(0, 3.0, activeBrightness, activeColorIndex, false);
            drawFrame();
        }

        // Loop control
        var animId = null;
        var lastTimestamp = 0;
        var loopFailed = false;

        function updateStateTargets(newState) {
            var prevState = currentState;
            currentState = newState;
            if (currentState === 'idle') {
                timeScaleTarget = 1.0;
                brightnessMultTarget = 0.55;
                activePatternIndex = 4; // forced sparkle
            } else if (currentState === 'playing') {
                timeScaleTarget = 1.0;
                brightnessMultTarget = 1.0;
                if (prevState === 'idle' || activePatternIndex === 4) {
                    // transition to first rotated pattern on play
                    activePatternIndex = getNextPattern();
                    activePatternTime = 0;
                    activePatternDuration = getRandomDuration();
                }
                startLoop();
            } else if (currentState === 'paused') {
                timeScaleTarget = 0.25;
                brightnessMultTarget = 0.40;
            }

            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                renderStaticFrame();
            }
        }

        function frame(timestamp) {
            try {
                if (loopFailed) return;

                if (lastTimestamp !== 0) {
                    var elapsed = timestamp - lastTimestamp;
                    if (elapsed < 32.0) { // cap to ~30 fps
                        animId = requestAnimationFrame(frame);
                        return;
                    }
                }

                var dt = lastTimestamp === 0 ? 0.033 : Math.min((timestamp - lastTimestamp) / 1000.0, 0.1);
                lastTimestamp = timestamp;

                // Exponential smoothing towards targets (~0.4s)
                var smoothFactor = 1.0 - Math.exp(-dt / 0.4);
                timeScaleCurrent += (timeScaleTarget - timeScaleCurrent) * smoothFactor;
                brightnessMultCurrent += (brightnessMultTarget - brightnessMultCurrent) * smoothFactor;

                var patternDt = dt * timeScaleCurrent;

                if (currentState === 'idle') {
                    activePatternIndex = 4; // forced sparkle
                    activePatternTime += patternDt;
                    computePattern(activePatternIndex, activePatternTime, activeBrightness, activeColorIndex, true);
                    inTransition = false;
                } else {
                    // Playing or Paused
                    if (currentState !== 'paused') {
                        activePatternTime += patternDt;

                        if (inTransition) {
                            transitionElapsed += patternDt;
                            incomingPatternTime += patternDt;

                            computePattern(activePatternIndex, activePatternTime, activeBrightness, activeColorIndex, false);
                            computePattern(incomingPatternIndex, incomingPatternTime, incomingBrightness, incomingColorIndex, false);

                            if (transitionElapsed >= TRANSITION_DURATION) {
                                inTransition = false;
                                activePatternIndex = incomingPatternIndex;
                                activePatternTime = incomingPatternTime;
                                activePatternDuration = incomingPatternDuration;
                            }
                        } else {
                            computePattern(activePatternIndex, activePatternTime, activeBrightness, activeColorIndex, false);

                            if (activePatternTime >= activePatternDuration) {
                                inTransition = true;
                                transitionElapsed = 0;
                                incomingPatternIndex = getNextPattern();
                                incomingPatternTime = 0;
                                incomingPatternDuration = getRandomDuration();
                            }
                        }
                    } else {
                        // Paused: freeze pattern rotation, but compute current pattern frame with current time
                        if (inTransition) {
                            computePattern(activePatternIndex, activePatternTime, activeBrightness, activeColorIndex, false);
                            computePattern(incomingPatternIndex, incomingPatternTime, incomingBrightness, incomingColorIndex, false);
                        } else {
                            computePattern(activePatternIndex, activePatternTime, activeBrightness, activeColorIndex, false);
                        }
                    }
                }

                drawFrame();

                animId = requestAnimationFrame(frame);
            } catch (err) {
                loopFailed = true;
                console.warn('CRT Screen loop halted due to exception:', err);
                if (animId) {
                    cancelAnimationFrame(animId);
                    animId = null;
                }
            }
        }

        function startLoop() {
            if (isReducedMotion) {
                renderStaticFrame();
                return;
            }
            if (!animId) {
                loopFailed = false;
                lastTimestamp = 0;
                animId = requestAnimationFrame(frame);
            }
        }

        function stopLoop() {
            if (animId) {
                cancelAnimationFrame(animId);
                animId = null;
            }
        }

        // Visibility handling
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) {
                stopLoop();
            } else {
                startLoop();
            }
        });

        // Reduced motion query listener
        function handleMotionChange(e) {
            isReducedMotion = Boolean(e && e.matches);
            if (isReducedMotion) {
                stopLoop();
                renderStaticFrame();
            } else {
                startLoop();
            }
        }
        if (motionMql) {
            if (motionMql.addEventListener) {
                motionMql.addEventListener('change', handleMotionChange);
            } else if (motionMql.addListener) {
                motionMql.addListener(handleMotionChange);
            }
        }

        // Audio event handling
        if (audio) {
            audio.addEventListener('play', function () {
                updateStateTargets('playing');
            });
            audio.addEventListener('playing', function () {
                updateStateTargets('playing');
            });
            audio.addEventListener('pause', function () {
                updateStateTargets('paused');
            });
            audio.addEventListener('ended', function () {
                updateStateTargets('paused');
            });
            audio.addEventListener('emptied', function () {
                if (!audio.src) {
                    updateStateTargets('idle');
                } else if (currentState !== 'idle') {
                    updateStateTargets('paused');
                }
            });
        }

        // Initial setup
        updateStateTargets('idle');
        startLoop();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initCRT);
    } else {
        initCRT();
    }
})();
