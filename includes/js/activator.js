/* Activation screen controller.
   ES5 only: also runs on the old PS4 WebKit (no arrows, no let/const, no template strings). */

(function () {
    window.lang = window.lang || {};   // language strings load asynchronously

    var TICKS = 96;
    var CIRC = 2 * Math.PI * 166;      // matches the r=166 circles in the dial SVG
    var RING_CENTER = 200;

    var el = {
        arc: document.getElementById('arc'),
        arcGlow: document.getElementById('arcGlow'),
        pct: document.getElementById('pct'),
        label: document.getElementById('label'),
        gauge: document.getElementById('gauge'),
        ticks: document.getElementById('ticks'),
        steps: document.getElementById('steps'),
        retry: document.getElementById('retry'),
        foot: document.getElementById('foot'),
        fw: document.getElementById('fwMeta')
    };

    var state = 'ready';    // ready | run | done | error
    var shown = 0;
    var target = 0;
    var started = false;
    var tickNodes = [];
    var lastTicks = -1;
    var countdownTimer = null;

    /* ---- Behaviour switches (same storage keys as the old options panel) ---- */

    var autoJb = storage.getBoolean('autoJb', true);            // start automatically
    var autoRetry = storage.getBoolean('autoJbRetry', true);    // retry after a failure
    var retryDelay = storage.getNumber('autoJbTimer', 0);       // seconds between retries
    var reloadAfter = storage.getBoolean('reloadAfterJb', true); // reload once activated
    var alreadyDone = storage.getBoolean('jbDone', false) || storage.session.getBoolean('jbDone', false);

    /* ---- Dial ---- */

    (function buildTicks() {
        for (var i = 0; i < TICKS; i++) {
            var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            line.setAttribute('x1', RING_CENTER);
            line.setAttribute('y1', RING_CENTER - 188);
            line.setAttribute('x2', RING_CENTER);
            line.setAttribute('y2', RING_CENTER - 178);
            line.setAttribute('transform', 'rotate(' + (i * (360 / TICKS)) + ' ' + RING_CENTER + ' ' + RING_CENTER + ')');
            el.ticks.appendChild(line);
            tickNodes.push(line);
        }
    })();

    function paint() {
        var value = Math.round(shown);
        el.pct.textContent = String(value);

        var offset = (CIRC * (1 - shown / 100)).toFixed(1);
        el.arc.setAttribute('stroke-dasharray', CIRC.toFixed(1));
        el.arc.setAttribute('stroke-dashoffset', offset);
        el.arcGlow.setAttribute('stroke-dasharray', CIRC.toFixed(1));
        el.arcGlow.setAttribute('stroke-dashoffset', offset);

        var filled = Math.round(shown / 100 * TICKS);
        if (filled !== lastTicks) {
            for (var i = 0; i < TICKS; i++) {
                var cls = i < filled ? 'on' : (i === filled ? 'lead' : '');
                if (i === filled && filled === TICKS) cls = 'on';
                tickNodes[i].setAttribute('class', cls);
            }
            lastTicks = filled;
        }
    }

    function setState(next) {
        state = next;
        document.body.className = 'state-' + next;
    }

    function stage(percent, text) {
        if (percent > target) target = percent;
        if (text) el.label.textContent = text;
    }

    function step(name, mode) {
        if (!el.steps) return;
        var node = el.steps.querySelector('[data-step="' + name + '"]');
        if (node) node.className = mode || '';
    }

    window.setInterval(function () {
        pollLog();
        if (shown >= target) return;
        shown += Math.max(0.5, (target - shown) * 0.15);
        if (shown > target) shown = target;
        paint();
    }, 55);
    paint();

    /* ---- Cache handoff (first visit only) ---- */

    var isPS4 = isPS4Console();
    var running = isPS4 || devMode;

    if (isPS4 && !devMode) {
        var cache = window.applicationCache;
        if (!cache || cache.status === 0 /* UNCACHED */) {
            el.label.textContent = 'تحميل الكاش';
            stage(50, 'تحميل الكاش');
            window.location.replace('./cache.html');
            return;
        }
    }

    /* ---- Firmware + chain ---- */

    var fw = getPs4FwVersion();
    if (!fw && devMode) fw = storage.getString('ps4Fw', '9.00'); // keeps the flow testable off-console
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
    storage.set('GHVer', GOLDHEN_DEFAULT); // latest GoldHEN only; older builds are not shipped

    if (fw) {
        el.fw.textContent = 'PS4 ' + fw;
        el.foot.className = 'foot';
    }

    window.isRtl = function () { return true; }; // used by cleanUp() in jailbreak.js
    step('cache', 'did');

    /* ---- Progress from the engine log ---- */

    var STEPS = [
        { re: /Loading: /, pct: 44, text: 'تثبيت GoldHEN' },
        { re: /Loading .*(implementation|Bundle)|Checking Userland/, pct: 58, text: 'تحميل الاستغلال' },
        { re: /Entrypoint succeeded|Exploit Setup complete|Kernel exploit succeeded/, pct: 76, text: 'استغلال النواة' },
        { re: /Injecting payload/, pct: 86, text: 'حقن البايلود', mark: 'hen' },
        { re: /Sending the ELF payload|Already jailbroken/, pct: 94, text: 'إنهاء التثبيت' }
    ];

    var FAILED = /Error|error occured|is not defined|Script load failed|Failed to connect|Unsupported platform/i;

    function onLog(text) {
        if (!text) return;

        // The engine says the console is already modified: stop right there,
        // never inject GoldHEN a second time.
        if (/Already jailbroken/i.test(text)) {
            succeed();
            return;
        }

        if (FAILED.test(text)) {
            fail();
            return;
        }
        if (state !== 'run') return;
        for (var i = 0; i < STEPS.length; i++) {
            if (STEPS[i].re.test(text)) {
                stage(STEPS[i].pct, STEPS[i].text);
                if (STEPS[i].mark) {
                    step('exploit', 'did');
                    step('hen', 'now');
                }
                return;
            }
        }
    }

    // The engine writes its log into #console (which is never displayed).
    // Reading new nodes keeps the progress working even when an exploit chain
    // replaces window.log with its own implementation.
    var conEl = document.getElementById('console');
    var seenNodes = 0;

    function pollLog() {
        if (!conEl) return;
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
            succeed();
            return engineSuccess.apply(window, arguments);
        };
    }

    /* ---- Flow ---- */

    function start() {
        if (started || !running) return;
        started = true;
        stopCountdown();
        setState('run');
        step('exploit', 'now');
        stage(30, 'بدء التفعيل');
        user.blockJailbreak = true;
        user.currentJbFlavor = 'GoldHEN';
        chooseHEN();
        // Only GoldHEN is ever injected here.
        var payload = storage.session.getString('payload_path', '') || '';
        if (payload.indexOf('goldhen') === -1) {
            user.currentJbFlavor = 'GoldHEN';
            GoldHEN();
        }
        jailbreak();
    }

    function succeed() {
        target = 100;
        shown = 100;
        paint();
        setState('done');
        el.label.textContent = 'تم التفعيل';
        el.retry.className = 'again hidden';
        step('exploit', 'did');
        step('hen', 'did');
        storage.set('jbDone', true);
        storage.session.set('jbDone', true);
        if (reloadAfter) {
            window.setTimeout(function () { window.location.reload(); }, 4000);
        }
    }

    function fail() {
        setState('error');
        el.label.textContent = 'تعذّر التفعيل';
        if (autoRetry && running && !devMode) scheduleRetry();
        else el.retry.className = 'again';
    }

    function scheduleRetry() {
        var left = Math.max(Math.round(retryDelay), 2);
        el.label.textContent = 'المحاولة التالية… ' + left;
        countdownTimer = window.setInterval(function () {
            left--;
            if (left > 0) {
                el.label.textContent = 'المحاولة التالية… ' + left;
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
        started = false;
        target = 0;
        shown = 0;
        paint();
        el.retry.className = 'again hidden';
        setState('ready');
        start();
    }

    function idle() {
        setState('ready');
        el.label.textContent = 'جاهز';
        target = 0;
        shown = 0;
        paint();
    }

    el.gauge.onclick = function () {
        if (state === 'ready') start();
        else if (state === 'error') retry();
        else if (state === 'done') {
            storage.remove('jbDone');
            storage.session.remove('jbDone');
            idle();
        }
    };

    el.gauge.onkeydown = function (event) {
        if (event.keyCode === 13 || event.keyCode === 32) {
            el.gauge.onclick();
            return false;
        }
    };

    el.retry.onclick = function () {
        if (state === 'error') retry();
    };

    /* ---- Entry ---- */

    if (isPS4 && !supported) {
        setState('error');
        el.label.textContent = 'النظام ' + (fw || '') + ' غير مدعوم';
        return;
    }

    if (alreadyDone) {
        shown = 100;
        target = 100;
        paint();
        setState('done');
        el.label.textContent = 'تم التفعيل';
        step('exploit', 'did');
        step('hen', 'did');
        return;
    }

    idle();
    if (running && autoJb) window.setTimeout(start, 700);
})();
