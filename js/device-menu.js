(function () {
    'use strict';

    function initDeviceMenu() {
        var panel = document.getElementById('device-panel');
        var hamburgerBtn = document.getElementById('hamburger-button');
        var playerContainer = document.getElementById('player-container');
        var deviceBody = document.querySelector('.device-body') || document.getElementById('player-pill');
        var deviceViews = document.getElementById('device-views');
        var settingsView = document.getElementById('device-settings-view');

        var songsOverlay = document.getElementById('songs-overlay');
        var playlistOverlay = document.getElementById('playlist-overlay');
        var artistsOverlay = document.getElementById('artists-overlay');
        var statsOverlay = document.getElementById('stats-overlay');

        var songsBackBtn = document.getElementById('songs-back-button');
        var playlistsBackBtn = document.getElementById('playlists-back-btn');
        var artistsBackBtn = document.getElementById('artists-back-btn');
        var refreshBtn = document.getElementById('refresh-songs-btn');

        var tabSongs = document.getElementById('tab-songs');
        var tabPlaylists = document.getElementById('tab-playlists');
        var tabArtists = document.getElementById('tab-artists');
        var tabSettings = document.getElementById('tab-settings');
        var tabs = [tabSongs, tabPlaylists, tabArtists, tabSettings].filter(Boolean);

        var queueContainer = document.getElementById('queue-container');
        var queueBtn = document.getElementById('queue-button');

        // A. Re-parenting & permanently hiding legacy elements
        if (deviceViews) {
            if (songsOverlay) deviceViews.appendChild(songsOverlay);
            if (playlistOverlay) deviceViews.appendChild(playlistOverlay);
            if (artistsOverlay) deviceViews.appendChild(artistsOverlay);
            if (queueContainer) deviceViews.appendChild(queueContainer);
        }

        if (settingsView && typeof document.createElement === 'function') {
            var modeRow = document.createElement('div');
            modeRow.className = 'device-setting-row device-setting-mode-row';
            var modeInfo = document.createElement('div');
            modeInfo.className = 'device-setting-info';
            var modeTitle = document.createElement('strong');
            modeTitle.textContent = 'Player Design';
            var modeSub = document.createElement('span');
            modeSub.id = 'mode-3d-status';
            modeSub.textContent = 'Checking 3D support...';
            modeInfo.appendChild(modeTitle);
            modeInfo.appendChild(modeSub);

            var modeGroup = document.createElement('div');
            modeGroup.className = 'device-mode-selector';
            modeGroup.id = 'player-mode-selector';
            modeGroup.setAttribute('role', 'radiogroup');
            modeGroup.setAttribute('aria-label', 'Player design');

            var modeChoices = [
                { mode: '2d', label: 'Basic' },
                { mode: '3d', label: 'Black' },
                { mode: 'retro', label: 'Retro Console' },
                { mode: 'the-one', label: 'The One' }
            ];
            var modeButtons = [];

            modeChoices.forEach(function (choice) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'device-mode-option';
                btn.setAttribute('role', 'radio');
                btn.setAttribute('data-player-mode', choice.mode);
                btn.setAttribute('aria-checked', 'false');
                btn.textContent = choice.label;
                btn.addEventListener('click', function () {
                    var host = window.Healers3DHost;
                    if (!host) return;
                    if (typeof host.setMode === 'function') {
                        host.setMode(choice.mode);
                    } else if (choice.mode === '2d' && typeof host.disable3D === 'function') {
                        host.disable3D();
                    } else if (choice.mode === '3d' && typeof host.enable3D === 'function') {
                        host.enable3D();
                    } else if (typeof host.toggleMode === 'function') {
                        host.toggleMode();
                    }
                });
                modeGroup.appendChild(btn);
                modeButtons.push(btn);
            });

            modeGroup.addEventListener('keydown', function (e) {
                var key = e.key;
                var delta = 0;
                if (key === 'ArrowRight' || key === 'ArrowDown') delta = 1;
                else if (key === 'ArrowLeft' || key === 'ArrowUp') delta = -1;
                if (!delta || !modeButtons.length) return;
                var currentIdx = modeButtons.indexOf(e.target);
                if (currentIdx === -1) return;
                e.preventDefault();
                for (var step = 1; step <= modeButtons.length; step++) {
                    var nextIdx = (currentIdx + delta * step + modeButtons.length) % modeButtons.length;
                    var candidate = modeButtons[nextIdx];
                    if (candidate && !candidate.disabled) {
                        if (typeof candidate.focus === 'function') candidate.focus();
                        candidate.click();
                        break;
                    }
                }
            });

            modeRow.appendChild(modeInfo);
            modeRow.appendChild(modeGroup);
            settingsView.appendChild(modeRow);

            var viewRow = document.createElement('div');
            viewRow.className = 'device-setting-row';
            viewRow.id = 'settings-3d-view-row';
            viewRow.hidden = true;
            var viewInfo = document.createElement('div');
            viewInfo.className = 'device-setting-info';
            var viewTitle = document.createElement('strong');
            viewTitle.textContent = '3D Camera';
            var viewSub = document.createElement('span');
            viewSub.textContent = 'Inspect debossed backside or reset';
            viewInfo.appendChild(viewTitle);
            viewInfo.appendChild(viewSub);

            var viewActions = document.createElement('div');
            viewActions.className = 'device-setting-actions';
            var flipBtn = document.createElement('button');
            flipBtn.id = 'settings-flip-btn';
            flipBtn.className = 'device-setting-pill-btn';
            flipBtn.type = 'button';
            flipBtn.textContent = 'Flip';
            var resetBtn = document.createElement('button');
            resetBtn.id = 'settings-reset-btn';
            resetBtn.className = 'device-setting-pill-btn';
            resetBtn.type = 'button';
            resetBtn.textContent = 'Reset';
            viewActions.appendChild(flipBtn);
            viewActions.appendChild(resetBtn);

            viewRow.appendChild(viewInfo);
            viewRow.appendChild(viewActions);
            settingsView.appendChild(viewRow);

            function sync3DSettingsUI(ev) {
                var detail = (ev && ev.detail) || {};
                var host = window.Healers3DHost;
                var active = host && typeof host.is3DActive === 'function'
                    ? host.is3DActive()
                    : (detail.active !== undefined ? Boolean(detail.active) : document.body.classList.contains('is-3d-active'));
                var failed = host && typeof host.hasWebGLFailed === 'function'
                    ? host.hasWebGLFailed()
                    : Boolean(detail.webglFailed);
                var hostMode = host && typeof host.getMode === 'function' ? host.getMode() : null;
                var variant = (document.body.dataset && document.body.dataset.playerVariant) || '';
                var activeMode = detail.mode || hostMode || (
                    document.body.classList.contains('is-the-one-active') || variant === 'the-one'
                        ? 'the-one'
                        : (active ? (variant === 'retro' ? 'retro' : '3d') : '2d')
                );
                if (activeMode !== '2d' && activeMode !== '3d' && activeMode !== 'retro' && activeMode !== 'the-one') {
                    activeMode = active ? '3d' : '2d';
                }

                var failureInfo = host && typeof host.getFailureInfo === 'function' ? host.getFailureInfo() : null;
                var failureCategory = detail.failureCategory || (failureInfo && failureInfo.category) || null;

                modeButtons.forEach(function (btn) {
                    var btnMode = btn.getAttribute('data-player-mode');
                    var isChecked = btnMode === activeMode;
                    btn.setAttribute('aria-checked', isChecked ? 'true' : 'false');
                    if (btn.classList) {
                        btn.classList.toggle('is-active', isChecked);
                    }
                    // Disable 3D choices only on confirmed WebGL capability failure; keep Basic & The One enabled
                    btn.disabled = Boolean(failed && btnMode !== '2d' && btnMode !== 'the-one');
                });

                if (failed) {
                    modeSub.textContent = activeMode === 'the-one'
                        ? 'WebGL unavailable — The One active'
                        : 'WebGL unavailable — Basic 2D active';
                } else if (failureCategory === 'the_one_load_failed') {
                    modeSub.textContent = 'Could not load The One — try again';
                } else if (failureCategory === 'retro_load_failed') {
                    modeSub.textContent = 'Could not load Retro Console — try again';
                } else if (failureCategory === 'dependency_load_failed') {
                    modeSub.textContent = 'Could not load 3D engine — try again';
                } else if (failureCategory === 'component_init_failed') {
                    modeSub.textContent = '3D view failed to start — try again';
                } else if (activeMode === 'the-one') {
                    modeSub.textContent = 'The One player active';
                } else if (activeMode === 'retro') {
                    modeSub.textContent = 'Retro Console 3D active';
                } else if (activeMode === '3d') {
                    modeSub.textContent = 'Black 3D player active';
                } else {
                    modeSub.textContent = 'Basic 2D view active';
                }
                viewRow.hidden = !active;
            }

            flipBtn.addEventListener('click', function () {
                if (window.Healers3DHost) window.Healers3DHost.flipToBackside();
            });
            resetBtn.addEventListener('click', function () {
                if (window.Healers3DHost) window.Healers3DHost.resetCamera();
            });

            window.addEventListener('healers:3dmodechange', sync3DSettingsUI);
            sync3DSettingsUI();
        }

        if (statsOverlay) {
            statsOverlay.classList.add('device-hidden-legacy');
        }

        var statsNavItem = document.querySelector('.nav-menu-item[data-option="stats"]');
        if (statsNavItem) {
            statsNavItem.classList.add('device-hidden-legacy');
        }

        var activeTabName = 'songs';
        var tabBeforeQueue = null;
        var tabMap = {
            songs: tabSongs,
            playlists: tabPlaylists,
            artists: tabArtists,
            settings: tabSettings
        };

        function isTargetViewVisible(targetView) {
            if (targetView === 'songs') {
                return Boolean(songsOverlay && !songsOverlay.classList.contains('hidden'));
            }
            if (targetView === 'playlists') {
                return Boolean(playlistOverlay && !playlistOverlay.classList.contains('hidden'));
            }
            if (targetView === 'artists') {
                return Boolean(artistsOverlay && !artistsOverlay.classList.contains('hidden'));
            }
            if (targetView === 'settings') {
                return Boolean(settingsView && !settingsView.hidden);
            }
            return false;
        }

        function closeOpenOverlays() {
            if (songsOverlay && !songsOverlay.classList.contains('hidden')) {
                if (songsBackBtn) songsBackBtn.click();
            }
            if (playlistOverlay && !playlistOverlay.classList.contains('hidden')) {
                if (playlistsBackBtn) playlistsBackBtn.click();
            }
            if (artistsOverlay && !artistsOverlay.classList.contains('hidden')) {
                if (artistsBackBtn) artistsBackBtn.click();
            }
        }

        function clickNavItem(dataOption) {
            var navItem = document.querySelector('.nav-menu-item[data-option="' + dataOption + '"]');
            if (navItem) {
                var btn = navItem.querySelector('.nav-menu-btn') || navItem.querySelector('button') || navItem;
                if (btn) btn.click();
            }
        }

        function switchTab(targetView) {
            activeTabName = targetView;

            tabs.forEach(function (t) {
                var viewName = t.getAttribute('data-view');
                var isSelected = viewName === targetView;
                t.setAttribute('aria-selected', isSelected ? 'true' : 'false');
            });

            closeOpenOverlays();

            if (settingsView) {
                settingsView.hidden = true;
            }

            if (targetView === 'songs') {
                clickNavItem('all-songs');
            } else if (targetView === 'playlists') {
                clickNavItem('playlists');
            } else if (targetView === 'artists') {
                clickNavItem('artists');
            } else if (targetView === 'settings') {
                if (settingsView) {
                    settingsView.hidden = false;
                }
            }
        }

        function openPanel(initialTab) {
            if (!panel) return;
            var targetTab = (initialTab && Object.prototype.hasOwnProperty.call(tabMap, initialTab))
                ? initialTab
                : 'songs';

            panel.classList.add('is-open');
            if (hamburgerBtn) {
                hamburgerBtn.classList.add('is-open');
                hamburgerBtn.setAttribute('aria-expanded', 'true');
            }
            document.body.classList.add('device-menu-open');
            panel.setAttribute('aria-hidden', 'false');

            switchTab(targetTab);

            var focusTab = tabMap[targetTab] || tabSongs;
            if (focusTab && typeof focusTab.focus === 'function') {
                focusTab.focus();
            }
        }

        function openTab(targetView) {
            if (!panel || !Object.prototype.hasOwnProperty.call(tabMap, targetView)) {
                return { ok: false, closedQueue: false };
            }

            var isOpen = panel.classList.contains('is-open');
            var closedQueue = false;

            if (!isOpen) {
                tabBeforeQueue = null;
                openPanel(targetView);
                return { ok: true, closedQueue: false };
            }

            if (queueContainer && !queueContainer.classList.contains('hidden') && queueBtn) {
                closedQueue = true;
                tabBeforeQueue = null;
                queueBtn.click();
            }

            tabBeforeQueue = null;
            var tabEl = tabMap[targetView];
            var tabSelected = !tabEl || tabEl.getAttribute('aria-selected') === 'true';
            if (!(activeTabName === targetView && tabSelected && isTargetViewVisible(targetView))) {
                switchTab(targetView);
            }

            return { ok: true, closedQueue: closedQueue };
        }

        window.HealersDeviceMenu = {
            openTab: openTab,
            isPanelOpen: function () {
                return Boolean(panel && panel.classList.contains('is-open'));
            },
            getActiveTab: function () {
                return activeTabName;
            }
        };

        function closePanel(options) {
            if (!panel) return;

            tabBeforeQueue = null;
            if (queueContainer && !queueContainer.classList.contains('hidden') && queueBtn) {
                queueBtn.click();
            }

            panel.classList.remove('is-open');
            if (hamburgerBtn) {
                hamburgerBtn.classList.remove('is-open');
                hamburgerBtn.setAttribute('aria-expanded', 'false');
            }
            document.body.classList.remove('device-menu-open');
            panel.setAttribute('aria-hidden', 'true');

            closeOpenOverlays();
            if (settingsView) {
                settingsView.hidden = true;
            }

            var skipFocus = options && options.skipFocus;
            if (!skipFocus && hamburgerBtn) {
                hamburgerBtn.focus();
            }
        }

        function togglePanel() {
            if (!panel) return;
            if (panel.classList.contains('is-open')) {
                closePanel();
            } else {
                openPanel();
            }
        }

        // B. Hamburger capture phase listener
        document.addEventListener('click', function (e) {
            var target = e.target;
            if (target && target.closest && target.closest('#hamburger-button')) {
                e.stopPropagation();
                e.preventDefault();
                togglePanel();
            }
        }, true);

        // C. Outside click handling (close panel on mobile/desktop if clicking outside panel and player)
        document.addEventListener('click', function (e) {
            if (!panel || !panel.classList.contains('is-open')) {
                return;
            }

            var target = e.target;
            if (!target) return;
            var elTarget = (target.nodeType === 3) ? target.parentElement : target;

            // 1. Ignore hamburger button clicks (handled by hamburger toggle listener)
            if (elTarget && elTarget.closest && elTarget.closest('#hamburger-button')) {
                return;
            }

            // 2. Ignore clicks inside the device panel (song list menu, tabs, overlays)
            if (elTarget && elTarget.closest && elTarget.closest('#device-panel')) {
                return;
            }

            // 3. Ignore clicks inside the device player body (controls, progress bar, screen, The One card, etc.)
            if (elTarget && elTarget.closest && elTarget.closest('#player-pill, .device-body, .studio-hud, .the-one-card')) {
                return;
            }

            // 3b. Ignore clicks on 3D device controls/body or drags inside #canvas-host
            var canvasHost = document.getElementById('canvas-host');
            if (canvasHost && elTarget && elTarget.closest && elTarget.closest('#canvas-host')) {
                var suppressUntil = Number(canvasHost.dataset && canvasHost.dataset.suppressOutsideCloseUntil || 0);
                var nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
                if (suppressUntil > nowMs) {
                    return;
                }
            }

            // 4. Ignore clicks inside active modal overlays (e.g. Add Songs modal)
            if (elTarget && elTarget.closest && elTarget.closest('#add-songs-modal, .modal-overlay:not(.hidden)')) {
                return;
            }

            // 5. Check composedPath to protect against elements removed from the DOM during click handling
            if (e.composedPath) {
                var path = e.composedPath();
                for (var i = 0; i < path.length; i++) {
                    var el = path[i];
                    if (!el || typeof el.getAttribute !== 'function') continue;
                    if (el === panel || el.id === 'device-panel') return;
                    if (el === deviceBody || el.id === 'player-pill' || (el.classList && (el.classList.contains('device-body') || el.classList.contains('the-one-card')))) return;
                    if (el === hamburgerBtn || el.id === 'hamburger-button') return;
                    if (el.id === 'add-songs-modal' || (el.classList && el.classList.contains('modal-overlay'))) return;
                }
            }

            closePanel({ skipFocus: true });
        });

        // D. Tab click handlers
        tabs.forEach(function (tab) {
            tab.addEventListener('click', function () {
                tabBeforeQueue = null;
                if (queueContainer && !queueContainer.classList.contains('hidden') && queueBtn) {
                    queueBtn.click();
                }
                var view = tab.getAttribute('data-view');
                if (view) {
                    switchTab(view);
                }
            });
        });

        // E. Escape key handling
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                var searchOverlay = document.getElementById('search-overlay');
                var isSearchOpen = searchOverlay && !searchOverlay.classList.contains('hidden');
                if (!isSearchOpen && panel && panel.classList.contains('is-open')) {
                    closePanel();
                }
            }
        });

        // F. Step 1 — Sideways Search Pill Observer & Positioning
        var searchOverlay = document.getElementById('search-overlay');
        var searchButton = document.getElementById('search-button');

        function updateSearchPosition() {
            if (!searchOverlay || !searchButton) return;
            if (searchOverlay.classList.contains('hidden')) return;

            var rect = searchButton.getBoundingClientRect();
            var sbTop = rect.top;
            var sbRight = window.innerWidth - rect.right;
            var sbSize = rect.height;

            searchOverlay.style.setProperty('--sb-top', sbTop + 'px');
            searchOverlay.style.setProperty('--sb-right', sbRight + 'px');
            searchOverlay.style.setProperty('--sb-size', sbSize + 'px');
        }

        if (searchOverlay && searchButton) {
            var searchObserver = new MutationObserver(function () {
                if (!searchOverlay.classList.contains('hidden')) {
                    updateSearchPosition();
                }
            });
            searchObserver.observe(searchOverlay, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });

            window.addEventListener('resize', function () {
                if (!searchOverlay.classList.contains('hidden')) {
                    updateSearchPosition();
                }
            });
        }

        // G. Step 2 — Queue Observer inside panel
        if (queueContainer) {
            var queueObserver = new MutationObserver(function () {
                var isQueueVisible = !queueContainer.classList.contains('hidden');
                if (isQueueVisible) {
                    var wasOpen = Boolean(panel && panel.classList.contains('is-open'));
                    if (!wasOpen) {
                        tabBeforeQueue = 'songs';
                        if (panel) panel.classList.add('is-open');
                        if (hamburgerBtn) {
                            hamburgerBtn.classList.add('is-open');
                            hamburgerBtn.setAttribute('aria-expanded', 'true');
                        }
                        document.body.classList.add('device-menu-open');
                        if (panel) panel.setAttribute('aria-hidden', 'false');
                    } else if (tabBeforeQueue === null) {
                        tabBeforeQueue = (activeTabName && Object.prototype.hasOwnProperty.call(tabMap, activeTabName))
                            ? activeTabName
                            : 'songs';
                    }

                    tabs.forEach(function (t) {
                        t.setAttribute('aria-selected', 'false');
                    });

                    closeOpenOverlays();
                    if (settingsView) {
                        settingsView.hidden = true;
                    }
                } else {
                    if (panel && panel.classList.contains('is-open')) {
                        var songsHidden = !songsOverlay || songsOverlay.classList.contains('hidden');
                        var playlistHidden = !playlistOverlay || playlistOverlay.classList.contains('hidden');
                        var artistsHidden = !artistsOverlay || artistsOverlay.classList.contains('hidden');
                        var settingsHidden = !settingsView || settingsView.hidden;

                        if (songsHidden && playlistHidden && artistsHidden && settingsHidden) {
                            var restoreTab = tabBeforeQueue || 'songs';
                            tabBeforeQueue = null;
                            switchTab(restoreTab);
                        }
                    }
                }
            });
            queueObserver.observe(queueContainer, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
        }

        if (songsOverlay && typeof MutationObserver === 'function') {
            var songsObserver = new MutationObserver(function () {
                if (!panel || !panel.classList.contains('is-open')) return;
                var songsHidden = songsOverlay.classList.contains('hidden');
                var playlistHidden = !playlistOverlay || playlistOverlay.classList.contains('hidden');
                var artistsHidden = !artistsOverlay || artistsOverlay.classList.contains('hidden');
                var queueHidden = !queueContainer || queueContainer.classList.contains('hidden');
                var settingsHidden = !settingsView || settingsView.hidden;

                if (songsHidden && playlistHidden && artistsHidden && queueHidden && settingsHidden) {
                    closePanel({ skipFocus: true });
                }
            });
            songsObserver.observe(songsOverlay, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
        }

        // H. Step 3 — Height Fit
        playerContainer = playerContainer || document.getElementById('player-container');
        deviceBody = deviceBody || document.querySelector('.device-body') || document.getElementById('player-pill');
        var fitRafId = null;

        function fitDevice() {
            if (!playerContainer || !deviceBody) return;
            if (document.body.classList.contains('is-3d-active') || document.body.classList.contains('is-the-one-active')) {
                playerContainer.style.setProperty('--dv-zoom', '1');
                return;
            }

            playerContainer.style.setProperty('--dv-zoom', '1');
            var natural = deviceBody.offsetHeight;
            var isDesktop = window.innerWidth >= 900;
            var avail = window.innerHeight - (isDesktop ? 48 : 168);
            var scale = Math.min(1, Math.max(0.55, avail / natural));
            var rounded = Math.round(scale * 1000) / 1000;

            playerContainer.style.setProperty('--dv-zoom', rounded.toString());
        }

        window.addEventListener('healers:3dmodechange', function (e) {
            var isTheOne = Boolean(
                (e.detail && e.detail.mode === 'the-one') ||
                document.body.classList.contains('is-the-one-active')
            );
            if ((!e.detail || !e.detail.active) && !isTheOne) {
                fitDevice();
            } else if (playerContainer) {
                playerContainer.style.setProperty('--dv-zoom', '1');
            }
        });

        function debouncedFitDevice() {
            if (fitRafId !== null) return;
            fitRafId = requestAnimationFrame(function () {
                fitRafId = null;
                fitDevice();
            });
        }

        fitDevice();

        window.addEventListener('load', fitDevice);
        window.addEventListener('resize', debouncedFitDevice);
        window.addEventListener('orientationchange', fitDevice);

        if (document.fonts && document.fonts.ready) {
            document.fonts.ready.then(fitDevice).catch(function () {});
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDeviceMenu);
    } else {
        initDeviceMenu();
    }
})();
