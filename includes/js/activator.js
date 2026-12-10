/* Activation screen controller — OLED Zero-Bloat Terminal (Design 4 - Pure English).
   Ultra-fast path:
   1. Zero cache redirect loop (syncs gt_cached_v33 + ?ready=1).
   2. Live local port probe (127.0.0.1:9090 & 9021) detects already-active state
      even after closing and reopening the browser, while resetting naturally on reboot.
   3. Zero post-activation reload: once active, stops permanently.
   ES5 only for old WebKit compatibility. */

(function () {
    window.lang = window.lang || {};
    window.NO_AUTO_RELOAD = true;

    var BLOCKS = 10;
    var CACHE_FLAG = 'gt_cached_v33';

    var el = {
        bar: document.getElementById('barBlocks'),
        pct: document.getElementById('pct'),
        cmd: document.getElementById('cmd'),
        label: document.getElementById('label'),
        gauge: document.getElementById('gauge'),
        retry: document.getElementById('retry'),
        fw: document.getElementById('fwMeta')
    };

    var state = 'ready';    // ready | run | done | error
    var shown = 0;
    var target = 0;
    var lastPainted = -1;
    var started = false;
    var countdownTimer = null;

    /* ---- Never auto-reload after activation ---- */

    storage.set('reloadAfterJb', false);
    storage.remove('jbDone');
    var autoJb = storage.getBoolean('autoJb', true);
    var autoRetry = storage.getBoolean('autoJbRetry', true);
    var retryDelay = storage.getNumber('autoJbTimer', 0);
    var sessionDone = storage.session.getBoolean('jbDone', false);

    /* ---- Zero-bloat ASCII block meter ---- */

    function makeBar(pct) {
        var filled = Math.round((pct / 100) * BLOCKS);
        if (filled < 0) filled = 0;
        if (filled > BLOCKS) filled = BLOCKS;
        var out = '';
        for (var i = 0; i < BLOCKS; i++) {
            out += i < filled ? '\u25A0' : '\u25A1';
        }
        return '[' + out + ']';
    }

    function paint(force) {
        var value = Math.round(shown);
        if (!force && value === lastPainted) return;
        lastPainted = value;
        if (el.pct) el.pct.textContent = String(value) + '%';
        if (el.bar) el.bar.textContent = makeBar(value);
    }

    function setState(next) {
        state = next;
        document.body.className = 'mode-act state-' + next;
    }

    function setPrompt(cmdText, subText) {
        if (cmdText && el.cmd) el.cmd.textContent = '> ' + cmdText;
        if (subText && el.label) el.label.textContent = subText;
    }

    function stage(percent, cmdText, subText) {
        if (percent > target) target = percent;
        shown = target;
        paint(false);
        setPrompt(cmdText, subText);
    }

    window.setInterval(function () {
        pollLog();
    }, 40);
    paint(true);

    /* ---- Cache handoff (loop-proof) ---- */

    var isPS4 = isPS4Console();
    var running = isPS4 || devMode;
    var hasReadyParam = /[?&]ready=1/.test(window.location.search);
    var isCachedFlag = false;

    try {
        if (hasReadyParam) {
            localStorage.setItem(CACHE_FLAG, '1');
            sessionStorage.setItem(CACHE_FLAG, '1');
            isCachedFlag = true;
            if (window.history && typeof window.history.replaceState === 'function' && !devMode) {
                window.history.replaceState(null, '', './index.html');
            }
        } else if (localStorage.getItem(CACHE_FLAG) === '1' || sessionStorage.getItem(CACHE_FLAG) === '1') {
            isCachedFlag = true;
        }
    } catch (e) {
        if (hasReadyParam) isCachedFlag = true;
    }

    if (isPS4 && !devMode && !isCachedFlag) {
        var cache = window.applicationCache;
        if (!cache || cache.status === 0) {
            window.location.replace('./cache.html');
            return;
        } else {
            try { localStorage.setItem(CACHE_FLAG, '1'); } catch (e) {}
        }
    }

    /* ---- Firmware + chain ---- */

    var fw = getPs4FwVersion();
    if (!fw && devMode) fw = storage.getString('ps4Fw', '9.00');
    var supported = isFirmwareSupported(fw);
    var chain = storage.getNumber('exploitChain', null);

    if (!supported || chain === null || isNaN(chain) || !isChainSupported(chain, fw)) {
        chain = getDefaultChain(fw);
    }
    if (chain !== null) {
        user.exploitChain = parseFloat(chain);
        storage.set('exploitChain', user.exploitChain);
    }

    user.currentJbFlavor = 'GoldHEN';
    storage.set('jailbreakFlavor', 'GoldHEN');
    storage.set('GHVer', GOLDHEN_DEFAULT);

    if (fw && el.fw) {
        el.fw.textContent = 'FW ' + fw;
    }

    window.isRtl = function () { return false; };

    /* ---- Progress from engine log ---- */

    var STEPS = [
        { re: /Loading: /, pct: 40, cmd: 'STAGE_GOLDHEN...', text: 'STATUS: STAGING GOLDHEN' },
        { re: /Loading .*(implementation|Bundle)|Checking Userland/, pct: 58, cmd: 'USERLAND_EXEC...', text: 'STATUS: RUNNING USERLAND' },
        { re: /Entrypoint succeeded|Exploit Setup complete|Kernel exploit succeeded/, pct: 78, cmd: 'KERNEL_READY...', text: 'STATUS: PATCHING SYSTEM' },
        { re: /Injecting payload/, pct: 90, cmd: 'INJECT_GOLDHEN...', text: 'STATUS: INJECTING PAYLOAD' },
        { re: /Sending the ELF payload/, pct: 96, cmd: 'FINALIZING_HEN...', text: 'STATUS: FINALIZING LOADER' }
    ];

    var ALREADY_ACTIVE_RE = /Already jailbroken|already patched/i;
    var FAILED_RE = /Error|error occured|is not defined|Script load failed|Failed to connect|Unsupported platform/i;

    function onLog(text) {
        if (!text) return;

        if (ALREADY_ACTIVE_RE.test(text)) {
            lockActivated(true);
            return;
        }

        if (state === 'done') return;

        if (FAILED_RE.test(text)) {
            fail();
            return;
        }
        if (state !== 'run') return;
        for (var i = 0; i < STEPS.length; i++) {
            if (STEPS[i].re.test(text)) {
                stage(STEPS[i].pct, STEPS[i].cmd, STEPS[i].text);
                return;
            }
        }
    }

    var conEl = document.getElementById('console');
    var seenNodes = 0;

    function pollLog() {
        if (!conEl || state === 'done') return;
        var count = conEl.childNodes.length;
        if (count === seenNodes) return;
        if (count < seenNodes) { seenNodes = 0; return; }
        var text = '';
        for (var i = seenNodes; i < count; i++) {
            text += (conEl.childNodes[i].textContent || '') + '\n';
        }
        seenNodes = count;
        onLog(text);
    }

    if (typeof window.jailbreakSuccess === 'function') {
        var engineSuccess = window.jailbreakSuccess;
        window.jailbreakSuccess = function () {
            lockActivated(false);
            return engineSuccess.apply(window, arguments);
        };
    }

    if (typeof window.log === 'function') {
        var baseLog = window.log;
        window.log = function (message) {
            var res = baseLog.apply(window, arguments);
            if (message && ALREADY_ACTIVE_RE.test(String(message))) {
                window.PayloadLoader = function () { return Promise.resolve(1); };
                window.Loadpayloadlocal = function () {};
                lockActivated(true);
            }
            return res;
        };
    }

    /* ---- Live local probe: detects active GoldHEN / ElfLdr even after closing browser ---- */

    function probeLocalEndpoint(url, method, timeoutMs, cb) {
        var doneFlag = false;
        var timer = window.setTimeout(function () {
            if (doneFlag) return;
            doneFlag = true;
            cb(false);
        }, timeoutMs);

        function finish(ok) {
            if (doneFlag) return;
            doneFlag = true;
            window.clearTimeout(timer);
            cb(ok);
        }

        if (typeof window.fetch === 'function') {
            try {
                window.fetch(url, { method: method, mode: 'no-cors', cache: 'no-store' }).then(function () {
                    finish(true);
                }, function () {
                    finish(false);
                });
                return;
            } catch (e) {}
        }

        try {
            var xhr = new XMLHttpRequest();
            xhr.open(method, url, true);
            xhr.timeout = timeoutMs;
            xhr.onload = function () { finish(true); };
            xhr.onerror = function () { finish(xhr.status > 0); };
            xhr.ontimeout = function () { finish(false); };
            xhr.send();
        } catch (e2) {
            finish(false);
        }
    }

    function checkAlreadyActiveLive(callback) {
        if (devMode && /[?&]mockActive=1/.test(window.location.search)) {
            callback(true);
            return;
        }
        if (!isPS4) {
            callback(false);
            return;
        }

        var pending = 2;
        var resolved = false;

        function onPortResult(isAlive) {
            if (resolved) return;
            if (isAlive) {
                resolved = true;
                callback(true);
                return;
            }
            pending--;
            if (pending <= 0) {
                resolved = true;
                callback(false);
            }
        }

        probeLocalEndpoint('http://127.0.0.1:9090/status', 'GET', 220, onPortResult);
        probeLocalEndpoint('http://127.0.0.1:9021/', 'GET', 220, onPortResult);
    }

    /* ---- Flow ---- */

    function start() {
        if (started || state === 'done' || !running) return;
        started = true;
        stopCountdown();
        setState('run');
        stage(28, 'INIT_GOLDHEN...', 'STATUS: EXECUTING FAST BOOT');
        user.blockJailbreak = true;
        user.currentJbFlavor = 'GoldHEN';
        chooseHEN();
        var payload = storage.session.getString('payload_path', '') || '';
        if (payload.indexOf('goldhen') === -1) {
            user.currentJbFlavor = 'GoldHEN';
            GoldHEN();
        }
        jailbreak();
    }

    function lockActivated(wasAlreadyActive) {
        stopCountdown();
        started = true;
        target = 100;
        shown = 100;
        paint(true);
        setState('done');
        setPrompt(
            wasAlreadyActive ? 'SYSTEM_ALREADY_ACTIVE [OK]' : 'GOLDHEN_LOADED [OK]',
            wasAlreadyActive ? 'STATUS: ALREADY MODIFIED — HALTED' : 'STATUS: ACTIVATION COMPLETE — HALTED'
        );
        if (el.retry) el.retry.className = 'again hidden';
        if (el.gauge) el.gauge.style.cursor = 'default';
        storage.session.set('jbDone', true);
    }

    function fail() {
        if (state === 'done') return;
        setState('error');
        setPrompt('ACTIVATION_FAILED [RETRY]', 'STATUS: EXECUTION FAILED');
        if (autoRetry && running && !devMode) scheduleRetry();
        else if (el.retry) el.retry.className = 'again';
    }

    function scheduleRetry() {
        var left = Math.max(Math.round(retryDelay), 1);
        setPrompt('AUTO_RETRY_IN_' + left + 'S', 'STATUS: RETRYING IN ' + left + 'S');
        countdownTimer = window.setInterval(function () {
            left--;
            if (left > 0) {
                setPrompt('AUTO_RETRY_IN_' + left + 'S', 'STATUS: RETRYING IN ' + left + 'S');
                return;
            }
            stopCountdown();
            retry();
        }, 1000);
    }

    function stopCountdown() {
        if (countdownTimer) {
            window.clearInterval(countdownTimer);
            countdownTimer = null;
        }
    }

    function retry() {
        if (state === 'done') return;
        started = false;
        target = 0;
        shown = 0;
        paint(true);
        if (el.retry) el.retry.className = 'again hidden';
        setState('ready');
        start();
    }

    function idle() {
        setState('ready');
        setPrompt('PRESS [X] TO RUN', 'STATUS: READY — PRESS [X]');
        target = 0;
        shown = 0;
        paint(true);
    }

    if (el.gauge) {
        el.gauge.onclick = function () {
            if (state === 'done') return;
            if (state === 'ready') start();
            else if (state === 'error') retry();
        };

        el.gauge.onkeydown = function (event) {
            if (state === 'done') return false;
            if (event.keyCode === 13 || event.keyCode === 32) {
                el.gauge.onclick();
                return false;
            }
        };
    }

    if (el.retry) {
        el.retry.onclick = function () {
            if (state === 'error') retry();
        };
    }

    /* ---- Entry ---- */

    if (isPS4 && !supported) {
        setState('error');
        setPrompt('UNSUPPORTED_FW', 'STATUS: FW ' + (fw || 'UNKNOWN') + ' NOT SUPPORTED');
        return;
    }

    if (sessionDone) {
        lockActivated(true);
        return;
    }

    checkAlreadyActiveLive(function (isActive) {
        if (isActive) {
            lockActivated(true);
            return;
        }
        idle();
        if (running && autoJb) {
            start();
        }
    });
})();
