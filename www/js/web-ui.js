/* Web edition entry screen and small browser integrations. */
(function () {
    'use strict';

    var gate = document.getElementById('xr-gate');
    if (!gate) return;

    // Make the canvas fit the browser window (desktop and mobile) instead of staying at 745x400.
    // RPG Maker MV calls this from Graphics.initialize() during window load, after this script runs.
    if (window.Graphics && typeof window.Graphics._defaultStretchMode === 'function') {
        window.Graphics._defaultStretchMode = function () { return true; };
    }

    // RPG Maker shows its "Now Loading..." bitmap after 20 frames (~0.33s) and fades it in
    // over the next 30 frames. On the web that flashes during short asset loads; delay it
    // so only genuinely slow loads show it. (The engine still blocks the scene until ready.)
    if (window.Graphics && typeof window.Graphics._paintUpperCanvas === 'function') {
        var LOADING_DELAY_FRAMES = 45;
        window.Graphics._paintUpperCanvas = function () {
            this._clearUpperCanvas();
            if (this._loadingImage && this._loadingCount >= LOADING_DELAY_FRAMES) {
                var context = this._upperCanvas.getContext('2d');
                var dx = (this._width - this._loadingImage.width) / 2;
                var dy = (this._height - this._loadingImage.height) / 2;
                var alpha = ((this._loadingCount - LOADING_DELAY_FRAMES) / 30).clamp(0, 1);
                context.save();
                context.globalAlpha = alpha;
                context.drawImage(this._loadingImage, dx, dy);
                context.restore();
            }
        };
    }

    var enterButton = document.getElementById('xr-enter');
    var fullscreenButton = document.getElementById('xr-fullscreen');
    var statusElement = document.getElementById('xr-save-status');
    var warningElement = document.getElementById('xr-gate-warn');
    var gateOpen = true;
    var SLOT_COUNT = 6;
    var gameReady = false;
    var readyPoll = null;
    var readyStartedAt = Date.now();
    var readyWarned = false;

    function showWarning(message) {
        if (!warningElement) return;
        warningElement.textContent = message;
        warningElement.hidden = false;
    }

    function countSaveSlots() {
        var count = 0;
        for (var i = 1; i <= SLOT_COUNT; i++) {
            if (window.localStorage.getItem('RPG File' + i) !== null) count++;
        }
        return count;
    }

    function refreshSaveStatus() {
        if (!statusElement) return;
        var state = window.__XRKXQ_SAVE_STATUS__ || {};
        if (state.error) {
            statusElement.textContent = '浏览器禁用本地存储，进度无法保存';
            showWarning('这个浏览器当前不允许网页保存本地数据。请关闭无痕/隐私模式，或换一个浏览器后再试。');
            return;
        }
        try {
            var saved = countSaveSlots();
            if (saved > 0) {
                statusElement.textContent = '存档已就绪 ' + saved + ' / ' + SLOT_COUNT + ' 个';
            } else {
                statusElement.textContent = '存档已就绪，暂无进度';
            }
        } catch (err) {
            statusElement.textContent = '无法读取浏览器存储';
            showWarning('读取浏览器存档失败：' + err);
        }
    }

    function storageWorks() {
        try {
            var key = '__xrkxq_storage_test__';
            window.localStorage.setItem(key, '1');
            window.localStorage.removeItem(key);
            return true;
        } catch (err) {
            return false;
        }
    }

    if (window.location.protocol === 'file:') {
        showWarning('请通过“启动网页版.bat”或本地网页服务打开，直接双击 index.html 无法运行。');
    } else if (!storageWorks()) {
        showWarning('浏览器禁用了本地存储，游戏进度将无法保存。请关闭无痕模式或换浏览器。');
    }
    refreshSaveStatus();

    // RPG Maker's TouchInput listens on document and calls preventDefault() for any touch
    // inside the canvas rectangle. The entry screen sits over the canvas, so without this
    // the browser never synthesizes a click on the "进入游戏" button on phones/tablets.
    ['touchstart', 'touchmove', 'touchend', 'touchcancel',
        'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'wheel'].forEach(function (type) {
        gate.addEventListener(type, function (event) {
            if (gateOpen) event.stopPropagation();
        }, false);
    });

    function unlockAudio() {
        try {
            if (window.WebAudio && window.WebAudio._context) {
                var context = window.WebAudio._context;
                if (context.state === 'suspended' && typeof context.resume === 'function') {
                    var promise = context.resume();
                    if (promise && promise.catch) promise.catch(function () {});
                }
                if (typeof window.WebAudio._onTouchStart === 'function') {
                    window.WebAudio._onTouchStart();
                }
            }
        } catch (err) {
            /* Audio unlocking is best-effort; the game also retries on input. */
        }
    }

    function fullscreenElement() {
        return document.fullscreenElement || document.webkitFullscreenElement || null;
    }

    function requestFullscreen() {
        var element = document.documentElement;
        var request = element.requestFullscreen || element.webkitRequestFullscreen;
        if (!request) return null;
        try {
            var result = request.call(element);
            if (result && typeof result.then === 'function') {
                return result;
            }
        } catch (err) {
            return null;
        }
        return null;
    }

    function lockLandscapeIfMobile() {
        var coarse = false;
        try {
            coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
        } catch (err) {
            coarse = false;
        }
        if (!coarse) return;
        var result = requestFullscreen();
        var lock = function () {
            try {
                if (screen.orientation && typeof screen.orientation.lock === 'function') {
                    var promise = screen.orientation.lock('landscape');
                    if (promise && promise.catch) promise.catch(function () {});
                }
            } catch (err) {
                /* Orientation locking is optional. */
            }
        };
        if (result && typeof result.then === 'function') {
            result.then(lock).catch(function () {});
        } else {
            lock();
        }
    }

    function updateFullscreenLabel() {
        if (!fullscreenButton) return;
        fullscreenButton.textContent = fullscreenElement() ? '退出全屏' : '全屏';
    }

    function gameIsReady() {
        try {
            if (!window.SceneManager || !SceneManager._scene || !SceneManager.isCurrentSceneStarted) return false;
            if (!SceneManager.isCurrentSceneStarted()) return false;
            if (SceneManager._scene.constructor.name === 'Scene_Boot') return false;

            // The title is a map event (map 57): it fades in the artwork over several
            // seconds and only installs the menu click handlers near the end. Until the
            // interpreter finished and pictures 5-8 exist, clicking would miss / bounce
            // the player onto RPG Maker's Now Loading screen.
            if (window.$gameMap && typeof $gameMap.mapId === 'function' && $gameMap.mapId() === 57 && window.$gameScreen) {
                var interpreterRunning = false;
                try {
                    interpreterRunning = !!(window.$gameMap._interpreter && $gameMap._interpreter.isRunning && $gameMap._interpreter.isRunning());
                } catch (err) {
                    interpreterRunning = false;
                }
                var menuPicturesReady = !!($gameScreen.picture(5) && $gameScreen.picture(6) && $gameScreen.picture(7) && $gameScreen.picture(8));
                return !interpreterRunning && menuPicturesReady;
            }
            return true;
        } catch (err) {
            return false;
        }
    }

    function markGameReady() {
        if (gameReady) return;
        gameReady = true;
        if (readyPoll) {
            window.clearInterval(readyPoll);
            readyPoll = null;
        }
        enterButton.disabled = false;
        enterButton.textContent = '进入游戏';
        enterButton.classList.remove('xr-btn--loading');
        enterButton.removeAttribute('aria-busy');
        enterButton.title = '';
        refreshSaveStatus();
    }

    function checkGameReady() {
        if (gameReady) return;
        if (gameIsReady()) {
            markGameReady();
            return;
        }
        if (!readyWarned && Date.now() - readyStartedAt > 25000) {
            readyWarned = true;
            showWarning('游戏资源仍在载入。首次打开需要下载素材；如果长时间没有响应，请检查网络后刷新页面。');
        }
    }

    function startReadyWatch() {
        if (gameReady) {
            markGameReady();
            return;
        }
        if (readyPoll) window.clearInterval(readyPoll);
        readyPoll = window.setInterval(checkGameReady, 250);
        checkGameReady();
    }

    function enterGame() {
        if (!gateOpen) return;
        if (!gameReady) {
            if (statusElement) statusElement.textContent = '游戏还在载入，请稍等…';
            return;
        }
        gateOpen = false;
        unlockAudio();
        lockLandscapeIfMobile();
        gate.classList.add('xr-gate--leaving');
        window.setTimeout(function () {
            gate.hidden = true;
        }, 380);
        try {
            window.focus();
        } catch (err) {
            /* Ignore focus failures. */
        }
    }

    // Keep the gate visible (and block the Enter key) until the title scene has actually
    // started. Otherwise clicking early drops the player onto RPG Maker's Now Loading screen.
    enterButton.disabled = true;
    enterButton.textContent = '正在载入…';
    enterButton.classList.add('xr-btn--loading');
    enterButton.setAttribute('aria-busy', 'true');
    enterButton.title = '首次访问需要下载游戏资源，请稍候';
    enterButton.addEventListener('click', enterGame);
    startReadyWatch();

    if (fullscreenButton) {
        var fsSupported = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled ||
            document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
        if (!fsSupported) {
            fullscreenButton.hidden = true;
        } else {
            fullscreenButton.addEventListener('click', function (event) {
                event.stopPropagation();
                unlockAudio();
                if (fullscreenElement()) {
                    var exit = document.exitFullscreen || document.webkitExitFullscreen;
                    if (exit) {
                        try {
                            var result = exit.call(document);
                            if (result && result.catch) result.catch(function () {});
                        } catch (err) {
                            /* Ignore. */
                        }
                    }
                } else {
                    var requestResult = requestFullscreen();
                    if (requestResult && requestResult.catch) {
                        requestResult.catch(function () {});
                    }
                }
            });
            document.addEventListener('fullscreenchange', updateFullscreenLabel);
            document.addEventListener('webkitfullscreenchange', updateFullscreenLabel);
        }
    }

    /* While the entry screen is open, keep game input from reacting behind it. */
    function isGateControl(target) {
        if (!target || target === enterButton) return false;
        return target.tagName === 'A' || target.tagName === 'BUTTON';
    }

    window.addEventListener('keydown', function (event) {
        if (!gateOpen) return;
        var key = event.key;
        var activateKey = key === 'Enter' || key === ' ' || key === 'Spacebar';
        if (activateKey) {
            event.stopImmediatePropagation();
            if (isGateControl(event.target)) {
                // Let Tab-focused controls (存档管理, 全屏) receive their normal keyboard activation.
                return;
            }
            event.preventDefault();
            enterGame();
            return;
        }
        if (key === 'Tab') return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);

    window.addEventListener('keyup', function (event) {
        if (!gateOpen) return;
        if (event.key === 'Tab') return;
        var activateKey = event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar';
        if (activateKey && isGateControl(event.target)) {
            event.stopImmediatePropagation();
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);

    /* Keep the entry screen's buttons usable if the page is restored from bfcache. */
    window.addEventListener('pageshow', function (event) {
        if (event.persisted) {
            gateOpen = true;
            gate.hidden = false;
            gate.classList.remove('xr-gate--leaving');
            updateFullscreenLabel();
            refreshSaveStatus();
            if (gameIsReady()) markGameReady();
            else startReadyWatch();
        }
    });
})();
