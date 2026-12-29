/* Activation screen controller — OLED Zero-Bloat Terminal (Design 4 - Pure English).
   Ultra-fast path:
   1. Zero cache redirect loop (syncs gt_cached_v34 + ?ready=1).
   2. Persistent ALREADY_ACTIVATED memory (works over HTTPS and across browser restarts):
      entering the page again immediately displays ALREADY_ACTIVATED [OK] and halts
      with a manual [ ACTIVATE AGAIN ] button for cold reboots.
   3. Zero post-activation reload: once active, stops permanently.
   ES5 only for old WebKit compatibility. */

(function () {
    if (!document.body || document.body.className.indexOf('mode-act') === -1) return;
    window.lang = window.lang || {};
    window.NO_AUTO_RELOAD = true;

    var BLOCKS = 10;
    var CACHE_FLAG = 'gt_cached_v44';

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
    var allowManualReRun = false;
    var countdownTimer = null;

    /* ---- Never auto-reload after activation ---- */

    storage.set('reloadAfterJb', false);
    /* Hands-free: retry on its own, never wait for a press. */
    var autoRetry = true;
    var retryDelay = storage.getNumber('autoJbTimer', 0);

    /* ---- nexHEN (opt-in, offered only after a successful activation) ---- */

    var NEX_PATH = './includes/payloads/HEN/nexHEN-ps4.bin';
    var nexBusy = false;
    var nexReady = false;   /* GoldHEN is up: a tap on the box loads nexHEN */
    var closeTimer = null;  /* auto-close browser after GoldHEN unless user taps for nexHEN */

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
            lockActivated(!!window.gtAlreadyActive);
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
        nexReady = true;
        setPrompt(null, 'STATUS: ACTIVATION COMPLETE — TAP BOX FOR NEXHEN');
    }

    /* nexHEN goes straight into the kernel through the engine's own loader:
       the exact path it uses for GoldHEN. No HTTP, no binloader. */
    function runNex() {
        if (nexBusy || !running) return;
        if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
        nexBusy = true;
        nexReady = false;

        if (typeof load_payload !== 'function') {
            nexBusy = false;
            nexReady = true;
            setPrompt('NEXHEN_NEEDS_ENGINE', 'STATUS: RESTART THE CONSOLE, THEN OPEN THIS PAGE');
            return;
        }

        setPrompt('SENDING_NEXHEN...', 'STATUS: LOADING NEXHEN INTO KERNEL');
        try {
            storage.session.set('payload_path', NEX_PATH);
            /* Detached: nexHEN's main() never returns, a joined thread would freeze the page. */
            var job = load_payload(true);
            if (job && typeof job.then === 'function') {
                job.then(function () { afterNex(true); }, function () { afterNex(false); });
            } else {
                window.setTimeout(function () { afterNex(true); }, 1500);
            }
        } catch (e) {
            afterNex(false);
        }
    }

    function afterNex(ok) {
        nexBusy = false;
        if (ok) {
            try { sessionStorage.setItem('jbDone', '1'); } catch (e) {}
            flashBox();
        }
        /* The label always names what the next tap does. */
        nexReady = !ok;
        allowManualReRun = ok;
        setPrompt(ok ? 'NEXHEN_LOADED [OK]' : 'NEXHEN_FAILED', ok
            ? 'STATUS: NEXHEN COMPLETE — TAP BOX TO RE-ACTIVATE'
            : 'STATUS: KERNEL LOAD FAILED — TAP BOX TO RETRY');
    }

    /* ---- Flow ---- */

    function start() {
        if (started || state === 'done' || !running) return;
        started = true;
        clearFail();
        allowManualReRun = false;
        stopCountdown();
        if (el.retry) el.retry.className = 'again hidden';
        nexBusy = false;
        nexReady = false;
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
            nexReady = false;
            setPrompt('ALREADY_ACTIVATED [OK]', 'STATUS: PREVIOUSLY ACTIVATED — TAP BOX TO RE-ACTIVATE');
        } else {
            allowManualReRun = false;
            if (el.retry) el.retry.className = 'again hidden';
            flashBox();
            showNex();   /* sets nexReady + "TAP BOX FOR NEXHEN" */
            if (closeTimer) clearTimeout(closeTimer);
            closeTimer = window.setTimeout(function () {
                closeTimer = null;
                if (!nexBusy) {
                    try { window.close(); } catch (e) {}
                }
            }, 2000);
        }
        if (el.retry) el.retry.className = 'again hidden';
    }

    function forceManualActivate() {
        /* Explicit re-run: load the chosen HEN even if the console is already jailbroken. */
        window.gtForceRun = true;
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
        nexBusy = false;
        nexReady = false;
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

    /* The box is the only reliable label surface on PS4, so the box is the button. */
    if (el.gauge) {
        el.gauge.onclick = function () {
            if (state === 'done') {
                if (nexReady) runNex();
                else if (allowManualReRun) forceManualActivate();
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

    /* Fully automatic: activate at once, zero taps. */
    idle();

    /* Re-entry in the same browser session: already activated, just say so.
       A console reboot destroys sessionStorage, so a fresh boot always runs. */
    if (storage.session.getBoolean('jbDone', false)) {
        lockActivated(true);
        return;
    }

    start();
})();
