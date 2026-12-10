/* Activation screen controller — OLED Zero-Bloat Terminal (Design 4 - Pure English).
   Ultra-fast path:
   1. Zero cache redirect loop (syncs gt_cached_v34 + ?ready=1).
   2. Persistent ALREADY_ACTIVATED memory (works over HTTPS and across browser restarts):
      entering the page again immediately displays ALREADY_ACTIVATED [OK] and halts
      with a manual [ ACTIVATE AGAIN ] button for cold reboots.
   3. Zero post-activation reload: once active, stops permanently.
   ES5 only for old WebKit compatibility. */

(function () {
    window.lang = window.lang || {};
    window.NO_AUTO_RELOAD = true;

    var BLOCKS = 10;
    var CACHE_FLAG = 'gt_cached_v37';

    var el = {
        bar: document.getElementById('barBlocks'),
        pct: document.getElementById('pct'),
        cmd: document.getElementById('cmd'),
        label: document.getElementById('label'),
        gauge: document.getElementById('gauge'),
        retry: document.getElementById('retry'),
        nex: document.getElementById('nexhen'),
        fw: document.getElementById('fwMeta')
    };

    var state = 'ready';    // ready | run | done | error
    var shown = 0;
    var target = 0;
    var lastPainted = -1;
    var started = false;
    var allowManualReRun = false;
    var countdownTimer = null;

    /* ---- Never auto-reload after activation ---- */

    storage.set('reloadAfterJb', false);
    /* Hands-free: retry on its own, never wait for a press. */
    var autoRetry = true;
    var retryDelay = storage.getNumber('autoJbTimer', 0);

    /* ---- nexHEN (opt-in, offered only after a successful activation) ---- */

    var NEX_PATH = './includes/payloads/HEN/nexHEN-ps4.bin';
    var nexBuf = null;
    var nexBusy = false;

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
    if (!fw && devMode) fw = storage.getString('ps4Fw', '12.52');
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

    /* ---- Progress from engine log (covers 4.50 - 14.02 including wobkot 12.52) ---- */

    var STEPS = [
        { re: /Loading: |Environment init started/, pct: 40, cmd: 'STAGE_GOLDHEN...', text: 'STATUS: STAGING GOLDHEN' },
        { re: /Loading .*(implementation|Bundle)|Checking Userland|Found .* syscalls/, pct: 60, cmd: 'USERLAND_EXEC...', text: 'STATUS: RUNNING USERLAND' },
        { re: /Entrypoint succeeded|Exploit Setup complete|Kernel exploit succeeded|Achieved kernel ARW|AFTERGLOW/, pct: 80, cmd: 'KERNEL_READY...', text: 'STATUS: PATCHING SYSTEM' },
        { re: /Injecting payload|Created bin thread/, pct: 92, cmd: 'INJECT_GOLDHEN...', text: 'STATUS: INJECTING GOLDHEN' },
        { re: /Sending the ELF payload|bin returned/, pct: 97, cmd: 'FINALIZING_HEN...', text: 'STATUS: FINALIZING LOADER' }
    ];

    var ALREADY_ACTIVE_RE = /Already jailbroken|already patched/i;
    var FAILED_RE = /Script load failed|Failed to connect|Unsupported platform|doJailBreak is not defined|Unhandled (error|rejection)|Uncaught/i;

    function onLog(text) {
        if (!text) return;

        if (ALREADY_ACTIVE_RE.test(text)) {
            lockActivated(true);
            return;
        }

        if (state === 'done') return;

        if (FAILED_RE.test(text)) {
            /* Deferred: the engine often logs an error line and still finishes.
               Shown only if it goes silent afterwards for 5s without a success. */
            noteFailure();
        }

        if (state !== 'run') return;
        for (var i = 0; i < STEPS.length; i++) {
            if (STEPS[i].re.test(text)) {
                clearFail();
                stage(STEPS[i].pct, STEPS[i].cmd, STEPS[i].text);
                return;
            }
        }
    }

    var failTimer = null;
    var failPending = false;

    /* Any new engine output postpones the verdict: a running exploit is not a failure. */
    function armFail() {
        if (failTimer) {
            window.clearTimeout(failTimer);
            failTimer = null;
        }
        if (!failPending || state !== 'run') return;
        failTimer = window.setTimeout(function () {
            failTimer = null;
            if (state === 'run') fail();
        }, 5000);
    }

    function noteFailure() {
        failPending = true;
        armFail();
    }

    function clearFail() {
        failPending = false;
        if (failTimer) {
            window.clearTimeout(failTimer);
            failTimer = null;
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
        armFail();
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

    /* ---- nexHEN: box flash + opt-in push after success ---- */

    function flashBox() {
        var body = document.body;
        body.className = body.className.replace(/\s*gt-flash/g, '') + ' gt-flash';
        window.setTimeout(function () {
            body.className = body.className.replace(/\s*gt-flash/g, '');
        }, 800);
    }

    function showNex() {
        if (el.nex) el.nex.className = 'again nex';
    }

    /* One on-demand fetch: a single buffer in memory, live progress, hard timeout. */
    function downloadNex(done) {
        var req = new XMLHttpRequest();
        var finished = false;
        var timer = window.setTimeout(function () { finish(null); }, 20000);

        function finish(buf) {
            if (finished) return;
            finished = true;
            window.clearTimeout(timer);
            done(buf);
        }

        req.onprogress = function (event) {
            if (!event || !event.lengthComputable || !event.total) return;
            var pct = Math.round((event.loaded / event.total) * 100);
            setPrompt('SENDING_NEXHEN...', 'STATUS: DOWNLOADING PAYLOAD ' + pct + '%');
        };
        req.onload = function () {
            finish((req.status === 200 || req.status === 304) ? req.response : null);
        };
        req.onerror = function () { finish(null); };
        try {
            req.open('GET', NEX_PATH, true);
            req.responseType = 'arraybuffer';
            req.send();
        } catch (e) {
            finish(null);
        }
    }

    /* Reachability probe: a no-cors request resolves on any HTTP answer,
       and rejects only when nothing is listening. */
    function canReach(url, done) {
        if (!window.fetch) { done(null); return; }
        var finished = false;
        var timer = window.setTimeout(function () { finish(null); }, 4000);

        function finish(value) {
            if (finished) return;
            finished = true;
            window.clearTimeout(timer);
            done(value);
        }

        try {
            fetch(url, { method: 'GET', mode: 'no-cors', cache: 'no-store' })
                .then(function () { finish(true); })
                .catch(function () { finish(false); });
        } catch (e) {
            finish(false);
        }
    }

    /* no-cors POST: the payload lands even when the loader sends no CORS headers. */
    function postNex(url, buf, done) {
        if (!window.fetch) {
            xhrPostNex(url, buf, done);
            return;
        }
        var body;
        try { body = new Blob([buf]); } catch (e) { body = buf; }
        var finished = false;
        var timer = window.setTimeout(function () { finish(false, 'TIMEOUT'); }, 25000);

        function finish(ok, why) {
            if (finished) return;
            finished = true;
            window.clearTimeout(timer);
            done(ok, why);
        }

        try {
            fetch(url, { method: 'POST', mode: 'no-cors', body: body, cache: 'no-store' })
                .then(function () { finish(true); })
                .catch(function () { finish(false, 'BLOCKED'); });
        } catch (e) {
            finish(false, 'BLOCKED');
        }
    }

    /* Fallback for browsers without fetch(). */
    function xhrPostNex(url, buf, done) {
        var req = new XMLHttpRequest();
        var finished = false;
        var timer = window.setTimeout(function () { finish(false, 'TIMEOUT'); }, 15000);

        function finish(ok, why) {
            if (finished) return;
            finished = true;
            window.clearTimeout(timer);
            done(ok, why);
        }

        req.onload = function () {
            finish(req.status === 200 || req.status === 202, 'HTTP_' + req.status);
        };
        req.onerror = function () { finish(false, 'BLOCKED'); };
        try {
            req.open('POST', url, true);
            req.send(buf);
        } catch (e) {
            finish(false, 'BLOCKED');
        }
    }

    function reasonText(why) {
        if (why === 'FETCH_FAILED') return 'PAYLOAD DOWNLOAD FAILED';
        if (why === 'NO_BINLOADER') return 'NO BINLOADER ON 9090 — ENABLE IT IN GOLDHEN';
        if (why === 'BLOCKED') return 'CONNECTION BLOCKED BY THE BROWSER';
        if (why === 'TIMEOUT') return 'BINLOADER NO RESPONSE';
        if (why && why.indexOf('HTTP_') === 0) return 'BINLOADER SAID HTTP ' + why.slice(5);
        return 'UNKNOWN ERROR';
    }

    function afterNex(ok, why) {
        if (ok) {
            setPrompt('NEXHEN_LOADED [OK]', 'STATUS: NEXHEN COMPLETE — HALTED');
            flashBox();
            return;
        }
        nexBusy = false;
        setPrompt('NEXHEN_FAILED [' + (why || 'ERROR') + ']', 'STATUS: ' + reasonText(why));
        if (el.nex) el.nex.className = 'again nex';
    }

    function runNex() {
        if (nexBusy || !running) return;
        nexBusy = true;
        if (el.nex) el.nex.className = 'again nex hidden';

        var ip = (typeof user !== 'undefined' && user.ip) ? user.ip : '127.0.0.1';
        var url = 'http://' + ip + ':9090/';

        function sendIt(buf) {
            setPrompt('SENDING_NEXHEN...', 'STATUS: PUSHING TO PORT 9090');
            postNex(url, buf, afterNex);
        }

        setPrompt('SENDING_NEXHEN...', 'STATUS: CHECKING BINLOADER');
        canReach(url, function (reachable) {
            if (reachable === false) {
                afterNex(false, 'NO_BINLOADER');
                return;
            }
            if (nexBuf) {
                sendIt(nexBuf);
                return;
            }
            setPrompt('SENDING_NEXHEN...', 'STATUS: DOWNLOADING PAYLOAD 0%');
            downloadNex(function (buf) {
                if (!buf) {
                    afterNex(false, 'FETCH_FAILED');
                    return;
                }
                nexBuf = buf;
                sendIt(buf);
            });
        });
    }

    /* ---- Flow ---- */

    function start() {
        if (started || state === 'done' || !running) return;
        started = true;
        clearFail();
        allowManualReRun = false;
        stopCountdown();
        if (el.retry) el.retry.className = 'again hidden';
        if (el.nex) el.nex.className = 'again nex hidden';
        nexBusy = false;
        setState('run');
        stage(25, 'INIT_GOLDHEN...', 'STATUS: EXECUTING FAST BOOT');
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

    function lockActivated(isReEntry) {
        stopCountdown();
        clearFail();
        started = true;
        target = 100;
        shown = 100;
        paint(true);
        setState('done');
        try {
            sessionStorage.setItem('jbDone', '1');
        } catch (e) {
            storage.session.set('jbDone', true);
        }

        if (isReEntry) {
            allowManualReRun = true;
            setPrompt('ALREADY_ACTIVATED [OK]', 'STATUS: PREVIOUSLY ACTIVATED — HALTED');
            if (el.retry) {
                el.retry.textContent = '[ ACTIVATE AGAIN ]';
                el.retry.className = 'again';
            }
            if (el.gauge) el.gauge.style.cursor = 'pointer';
        } else {
            allowManualReRun = false;
            setPrompt('GOLDHEN_LOADED [OK]', 'STATUS: ACTIVATION COMPLETE — HALTED');
            if (el.retry) el.retry.className = 'again hidden';
            if (el.gauge) el.gauge.style.cursor = 'default';
            flashBox();
        }
        showNex();
    }

    function forceManualActivate() {
        try {
            sessionStorage.removeItem('jbDone');
        } catch (e) {}
        allowManualReRun = false;
        started = false;
        target = 0;
        shown = 0;
        paint(true);
        if (el.retry) {
            el.retry.textContent = '[ RETRY ]';
            el.retry.className = 'again hidden';
        }
        if (el.nex) el.nex.className = 'again nex hidden';
        nexBusy = false;
        setState('ready');
        start();
    }

    function fail() {
        if (state === 'done') return;
        setState('error');
        setPrompt('ACTIVATION_FAILED [RETRY]', 'STATUS: EXECUTION FAILED');
        if (el.retry) el.retry.textContent = '[ RETRY ]';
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
        setPrompt('CHECKING_STATUS...', 'STATUS: CHECKING DEVICE');
        target = 0;
        shown = 0;
        paint(true);
    }

    if (el.gauge) {
        el.gauge.onclick = function () {
            if (state === 'done') {
                if (allowManualReRun) forceManualActivate();
                return;
            }
            if (state === 'ready') start();
            else if (state === 'error') retry();
        };

        el.gauge.onkeydown = function (event) {
            if (event.keyCode === 13 || event.keyCode === 32) {
                el.gauge.onclick();
                return false;
            }
        };
    }

    if (el.nex) {
        el.nex.onclick = function (event) {
            if (event && event.stopPropagation) event.stopPropagation();
            runNex();
        };
    }

    if (el.retry) {
        el.retry.onclick = function () {
            if (state === 'done' && allowManualReRun) forceManualActivate();
            else if (state === 'error') retry();
        };
    }

    /* ---- Entry ---- */

    if (isPS4 && !supported) {
        setState('error');
        setPrompt('UNSUPPORTED_FW', 'STATUS: FW ' + (fw || 'UNKNOWN') + ' NOT SUPPORTED');
        return;
    }

    if (!running) {
        idle();
        return;
    }

    /* Fully automatic: probe the real state in parallel, start at once.
       The probe can only downgrade the run to ALREADY_ACTIVATED, never delay it. */
    idle();

    var verdict = null;

    function decide(isActive) {
        if (verdict !== null) return;
        verdict = isActive;
        if (isActive) {
            lockActivated(true);
            return;
        }
        start();
    }

    /* Safety net first: a stalled or blocked probe can never stop the run. */
    window.setTimeout(function () {
        if (verdict === null) decide(false);
    }, 400);

    try {
        checkAlreadyActiveLive(function (isActive) { decide(isActive); });
    } catch (e) {
        decide(false);
    }
})();
