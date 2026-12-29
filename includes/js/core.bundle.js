/* === includes\js\storage.js === */
// storage.js
// Typed localStorage and sessionStorage wrapper with fallback protection

var storage = {
    getString: function (key, defaultValue) {
        try {
            var val = localStorage.getItem(key);
            if (val === null || val === undefined || val === '') return defaultValue;
            return String(val);
        } catch (e) {
            return defaultValue;
        }
    },

    getBoolean: function (key, defaultValue) {
        try {
            var val = localStorage.getItem(key);
            if (val === null || val === undefined || val === '') return defaultValue;
            if (val === 'true' || val === true || val === 1 || val === '1') return true;
            if (val === 'false' || val === false || val === 0 || val === '0') return false;
            return defaultValue;
        } catch (e) {
            return defaultValue;
        }
    },

    getNumber: function (key, defaultValue) {
        try {
            var val = localStorage.getItem(key);
            if (val === null || val === undefined || val === '') return defaultValue;
            var num = Number(val);
            return isNaN(num) ? defaultValue : num;
        } catch (e) {
            return defaultValue;
        }
    },

    set: function (key, value) {
        try {
            if (value === null || value === undefined) {
                localStorage.removeItem(key);
            } else if (typeof value === 'object') {
                localStorage.setItem(key, JSON.stringify(value));
            } else {
                localStorage.setItem(key, String(value));
            }
            return true;
        } catch (e) {
            return false;
        }
    },

    remove: function (key) {
        try {
            localStorage.removeItem(key);
            return true;
        } catch (e) {
            return false;
        }
    },

    // Session storage helpers
    session: {
        getString: function (key, defaultValue) {
            try {
                var val = sessionStorage.getItem(key);
                if (val === null || val === undefined || val === '') return defaultValue;
                return String(val);
            } catch (e) {
                return defaultValue;
            }
        },

        getBoolean: function (key, defaultValue) {
            try {
                var val = sessionStorage.getItem(key);
                if (val === null || val === undefined || val === '') return defaultValue;
                if (val === 'true' || val === true || val === 1 || val === '1') return true;
                if (val === 'false' || val === false || val === 0 || val === '0') return false;
                return defaultValue;
            } catch (e) {
                return defaultValue;
            }
        },

        getNumber: function (key, defaultValue) {
            try {
                var val = sessionStorage.getItem(key);
                if (val === null || val === undefined || val === '') return defaultValue;
                var num = Number(val);
                return isNaN(num) ? defaultValue : num;
            } catch (e) {
                return defaultValue;
            }
        },

        set: function (key, value) {
            try {
                if (value === null || value === undefined) {
                    sessionStorage.removeItem(key);
                } else if (typeof value === 'object') {
                    sessionStorage.setItem(key, JSON.stringify(value));
                } else {
                    sessionStorage.setItem(key, String(value));
                }
                return true;
            } catch (e) {
                return false;
            }
        },

        remove: function (key) {
            try {
                sessionStorage.removeItem(key);
                return true;
            } catch (e) {
                return false;
            }
        }
    }
};
;
/* === includes\js\testMode.js === */
// custom url parameter reading for legacy support
function getQueryParam(name) {
    var search = window.location.search.substring(1);
    if (!search) return null;
    
    // Split into pairs and loop through them
    var pairs = search.split('&');
    for (var i = 0; i < pairs.length; i++) {
        var pair = pairs[i].split('=');
        if (decodeURIComponent(pair[0]) === name) {
            return decodeURIComponent(pair[1] || '');
        }
    }
    return null;
}

var testModeRequest = getQueryParam('test');
var testModeStorageUpdated = true;

if (testModeRequest === '1') {
    testModeStorageUpdated = storage.session.set('testMode', true);
} else if (testModeRequest === '0') {
    testModeStorageUpdated = storage.session.set('testMode', false);
}

var isTesting = testModeRequest === '1' ||
    (testModeRequest !== '0' && storage.session.getBoolean('testMode', false));
var devMode = isTesting;
var mainPage = devMode ? './?test=1' : './';

if (!testModeStorageUpdated && window.console && typeof window.console.warn === 'function') {
    window.console.warn('Could not save testing mode for this browser tab; internal WebKitty links will still carry the mode.');
}

function testModeUrl(url) {
    if (!devMode) return url;
    var hashIndex = url.indexOf('#');
    var path = hashIndex === -1 ? url : url.substring(0, hashIndex);
    var hash = hashIndex === -1 ? '' : url.substring(hashIndex);
    var separator = path.indexOf('?') === -1 ? '?' : '&';
    return path + separator + 'test=1' + hash;
}

if (devMode && document.body) {
    var testModeBadge = document.createElement('button');
    testModeBadge.type = 'button';
    testModeBadge.textContent = 'TEST MODE | Exit';
    testModeBadge.setAttribute('aria-label', 'Testing mode active. Exit testing mode.');
    testModeBadge.style.cssText = [
        'position:fixed',
        'top:0',
        'right:44%',
        'z-index:10000',
        'min-height:44px',
        'padding:8px 14px',
        'border:2px solid #fbbf24',
        'border-radius:8px',
        'background:#451a03',
        'color:#fff',
        'font:600 13px sans-serif'
    ].join(';');
    testModeBadge.addEventListener('click', function () {
        window.location.href = './?test=0';
    });
    document.body.appendChild(testModeBadge);
}
;
/* === includes\js\firmware.js === */
// Single source of truth for:
//   - Supported exploit firmware boundaries (min / max)
//   - Exploit chain IDs, ranges, and metadata
//   - Firmware detection and preference helpers
var EXPLOIT_HANDLERS = {};

var EXPLOIT_CHAINS = {
    PSFREE_MODULAR:      0,             // src/psfree-lapse/alert.mjs               (7.00 – 9.60)
    PSFREE_BUNDLE:       1,             // src/psfree-lapse/bundle.js               (7.00 – 9.60)
    BADHOIST:            2,             // src/badhoist/672kexploit.js              (6.70 – 6.72)
    CSSFONTFACE_NETCTRL: 3,             // src/cssfontface/main.js                  (9.00 – 11.02)
    CSSFONTFACE_LAPSE:   4,             // src/cssfontface/main.js                  (9.00 – 11.02)
    SLOPKIT_LAPSE:       5,             // src/slopkit/chain_lapse.js               (11.00 – 12.02)
    SLOPKIT_NETCTRL:     6,             // src/slopkit/chain_poops.js               (12.50 – 13.00)
    RELAPSE:             7,             // src/relapse/jb.js                        (12.50 – 13.52)
    BPF_DOUBLE_FREE:     8,             // src/bpf-double-free/main.js              (4.50 – 5.07)
    SLOPKIT_AFTERGLOW:   9,             // src/slopkit-afterglow/jb.js              (13.52 – 14.00)
    WOBKOT_LAPSE:        10,            // src/wobkot/main.js                       (9.00 – 12.02)
    WOBKOT_AFTERGLOW:    11,            // src/wobkot/afterglow.js                  (9.00 – 14.02)
    CSSFONTFACE_AFTERGLOW_6XX: 12,      // src/cssfontface-afterglow-6xx/main.js    (6.00 - 6.72)
    SLOPKIT_BLACKPOOL:   13,            // src/slopkit-blackpool/main.js             (14.04)
    EXLPO:               14,            // src/exlpo/main.js
};

// Exploit chain ranges and preferences
var FIRMWARE_RANGES = [
    {
        id:          EXPLOIT_CHAINS.BPF_DOUBLE_FREE,
        label:       'Bpf Double Free',
        min:         4.50,
        max:         5.07,
        isDefault:   true,
        prefMin:     4.50,
        prefMax:     5.07
    },
    {
        id:          EXPLOIT_CHAINS.BADHOIST,
        label:       'Bad Hoist',
        min:         6.70,
        max:         6.72,
        isDefault:   false,
    },
    {
        id:          EXPLOIT_CHAINS.PSFREE_MODULAR,
        label:       'PSFree Lapse Modular',
        min:         7.00,
        max:         9.60,
        isDefault:   true,
        prefMin:     7.00,
        prefMax:     7.55
    },
    {
        id:          EXPLOIT_CHAINS.PSFREE_BUNDLE,
        label:       'PSFree Lapse Bundle',
        min:         7.00,
        max:         9.60,
        isDefault:   true,
        prefMin:     8.00,
        prefMax:     9.60
    },
    {
        id:          EXPLOIT_CHAINS.CSSFONTFACE_NETCTRL,
        label:       'CSSFontFace Netctrl',
        min:         9.00,
        max:         11.02,
        isDefault:   false
    },
    {
        id:          EXPLOIT_CHAINS.CSSFONTFACE_LAPSE,
        label:       'CSSFontFace Lapse',
        min:         7.00,
        max:         11.02,
        isDefault:   false,
    },
    {
        id:          EXPLOIT_CHAINS.SLOPKIT_LAPSE,
        label:       'Slopkit Lapse',
        min:         10.00,
        max:         12.02,
        isDefault:   false
    },
    {
        id:          EXPLOIT_CHAINS.SLOPKIT_NETCTRL,
        label:       'Slopkit Netctrl',
        min:         12.50,
        max:         13.00,
        isDefault:   false,
    },
    {
        id:          EXPLOIT_CHAINS.RELAPSE,
        label:       'Slopkit Relapse',
        min:         12.50,
        max:         13.52,
        isDefault:   false,
    },
    {
        id:          EXPLOIT_CHAINS.SLOPKIT_AFTERGLOW,
        label:       'Slopkit Afterglow',
        min:         14.00,
        max:         14.02,
        isDefault:   false
    },
    {
        id:          EXPLOIT_CHAINS.WOBKOT_LAPSE,
        label:       'Wobkot Lapse',
        min:         9.00,
        max:         12.02,
        isDefault:   false,
    },
    {
        id:          EXPLOIT_CHAINS.WOBKOT_AFTERGLOW,
        label:       'Wobkot Afterglow',
        min:         9.00,
        max:         14.02,
        isDefault:   true,
        prefMin:     10.00,
        prefMax:     14.02
    },
    {
        id:          EXPLOIT_CHAINS.CSSFONTFACE_AFTERGLOW_6XX,
        label:       'CSSFontFace Afterglow',
        min:         6.00,
        max:         6.72,
        isDefault:   true,
        prefMin:     6.00,
        prefMax:     6.72
    },
    {
        id:          EXPLOIT_CHAINS.SLOPKIT_BLACKPOOL,
        label:       'Slopkit Blackpool',
        min:         14.04,
        max:         14.04,
        isDefault:   true,
        prefMin:     14.04,
        prefMax:     14.04
    },
    {
        id:          EXPLOIT_CHAINS.EXLPO,
        label:       'EXPLO',
        min:         14.05,
        max:         14.05,
        isDefault:   true,
        prefMin:     14.05,
        prefMax:     14.05
    },
];

/**
 * Extracts the firmware version string from the user agent string.
 * @returns {string|null} e.g. "9.00"
 */
function getPs4FwVersion() {
    var userAgent = navigator.userAgent;
    if (!isPS4Console()) return null;
    var match = userAgent.match(/PlayStation 4\/([0-9.]+)/);
    if (match) return match[1];
    var start = userAgent.indexOf('5.0 (') + 19;
    var end = userAgent.indexOf(') Apple');
    if (start > 18 && end > start) {
        return userAgent.substring(start, end).replace("layStation 4/", "").trim();
    }
    return null;
}

/**
 * Returns true if the user agent represents a PS4 console.
 * @returns {boolean}
 */
function isPS4Console() {
    var userAgent = navigator.userAgent;
    return userAgent.indexOf("PlayStation 4") !== -1;
}

/**
 * Returns true if the firmware is a 6.7x version.
 * @returns {boolean}
 */
function is67xFirmware() {
    var fw = getPs4FwVersion();
    if (!fw) return false;
    return (fw === "6.70" || fw === "6.71" || fw === "6.72");
}

/**
 * Returns true if the given firmware version is supported by an exploit chain.
 * @param {number|string} fw - Firmware version, e.g. 9.60
 * @returns {boolean}
 */
function isFirmwareSupported(fw) {
    var fwNum = parseFloat(fw);
    if (isNaN(fwNum)) return false;
    if (getAvailableChains(fw).length > 0) return true;
    return false;
}

/**
 * Returns an array of chain IDs available for the given firmware version.
 * @param {number|string} fw
 * @returns {number[]}
 */
function getAvailableChains(fw) {
    var fwNum = parseFloat(fw);
    if (isNaN(fwNum)) return [];
    var chains = [];
    for (var i = 0; i < FIRMWARE_RANGES.length; i++) {
        var exploit = FIRMWARE_RANGES[i];
        if (fwNum >= exploit.min && fwNum <= exploit.max) {
            chains.push(exploit.id);
        }
    }
    return chains;
}

/**
 * Returns the preferred default chain ID for the given firmware version.
 * @param {number|string} fw
 * @returns {number|null}
 */
function getDefaultChain(fw) {
    var fwNum = parseFloat(fw);
    if (isNaN(fwNum)) return null;

    // Check specific preferred ranges
    for (var i = 0; i < FIRMWARE_RANGES.length; i++) {
        var exploit = FIRMWARE_RANGES[i];
        if (exploit.isDefault && exploit.prefMin !== undefined && exploit.prefMax !== undefined) {
            if (fwNum >= exploit.prefMin && fwNum <= exploit.prefMax) {
                return exploit.id;
            }
        }
    }

    // Fallback: first supported chain for this firmware
    var available = getAvailableChains(fwNum);
    return available.length > 0 ? available[0] : null;
}

/**
 * Returns true if a specific chain ID is valid for the given firmware version.
 * @param {number} chainId
 * @param {number|string} fw
 * @returns {boolean}
 */
function isChainSupported(chainId, fw) {
    var fwNum = parseFloat(fw);
    if (isNaN(fwNum)) return false;
    for (var i = 0; i < FIRMWARE_RANGES.length; i++) {
        var exploit = FIRMWARE_RANGES[i];
        if (exploit.id === chainId && fwNum >= exploit.min && fwNum <= exploit.max) return true;
    }
    return false;
}

/**
 * Returns returns the exploit chain label of the given ID.
 * @param {number|string} chainId
 * @returns {string}
 */
function getChainLabel(chainId) {
    if (!chainId && chainId != 0) return;
    var chainLabel = FIRMWARE_RANGES.find(chain => chain.id == chainId);
    return chainLabel.label;
}

// Caching
function getCachePage(fwVersion) {
    var routes = [
        { min: 4.50, max: 4.72, page: 'cache450-472.html' },
        { min: 4.73, max: 5.07, page: 'cache473-507.html' },
        { min: 6.00, max: 6.72, page: 'cache6xx.html' },
        { min: 7.00, max: 7.55, page: 'cache7xx.html' },
        { min: 8.00, max: 8.52, page: 'cache8xx.html' },
        { min: 9.00, max: 9.60, page: 'cache9xx.html' },
        { min: 10.00, max: 10.71, page: 'cache10xx.html' },
        { min: 11.00, max: 11.52, page: 'cache11xx.html' },
        { min: 12.00, max: 12.52, page: 'cache12xx.html' },
        { min: 13.00, max: 13.00, page: 'cache1300.html' },
        { min: 13.02, max: 13.52, page: 'cache1302-1352.html' },
        { min: 14.00, max: 14.02, page: 'cache140x.html' },
        { min: 14.04, max: 14.04, page: 'cache1404.html' },
        { min: 14.05, max: 14.05, page: 'cache1405.html' },
    ];

    var matchedPage = 'cachePayloads.html';
    for (var i = 0; i < routes.length; i++) {
        if (fwVersion >= routes[i].min && fwVersion <= routes[i].max) {
            matchedPage = routes[i].page;
            break;
        }
    }

    return './includes/caches/' + matchedPage;
}
;
/* === includes\js\utilities.js === */
// Shared functions used by both index.html and exploit.html.

function sleep(ms) {
    ms = ms || 0;
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

// Taken from Feyzee61's ps4jb
// Pass isModule=true only for ES module scripts (.mjs).
function getScript(source, isModule, devMode) {
    return new Promise(function (resolve, reject) {
        var gs = document.createElement('script');
        gs.src = source;
        gs.type = isModule ? 'module' : 'text/javascript';
        gs.async = false;
        gs.onload = function () { resolve(); };
        gs.onerror = function () { reject(new Error('Script load failed: ' + source)); };
        document.body.appendChild(gs);
        if (devMode) log('[Debug] Script loaded as ' + gs.type + '; ' + source, "grey");
    });
}

// Taken from Feyzee61's ps4jb
// Loads a script and waits for it to signal readiness via window.script_loaded.
// The BadHoist exploit sets window.script_loaded = 1 when it is ready.
function loadScript(script_js, isModule, devMode) {
    window.script_loaded = 0;
    return getScript(script_js, isModule, devMode).then(function () {
        return new Promise(function (resolve) {
            function waitForLoad() {
                if (window.script_loaded >= 1) {
                    resolve();
                } else {
                    setTimeout(waitForLoad, 50);
                }
            }
            waitForLoad();
        });
    });
}

function isHttps() {
    return window.location.protocol === 'https:';
}

// Works in both index.html and exploit.html
function log(message, color, consoleEl) {
    var consoleEl = consoleEl ? consoleEl : ui.consoleElement;
    var consoleEl = (typeof ui !== 'undefined' && ui.consoleElement)
        ? ui.consoleElement
        : document.getElementById('console');

    if (typeof user !== 'undefined' && user.clearLog && consoleEl) {
        consoleEl.textContent = '';
        user.clearLog = false;
    }
    if (!consoleEl) return;

    var span = document.createElement('span');
    // break text into a new line to keep it visible
    span.style.whiteSpace = "pre-wrap";
    span.textContent = message + '\n';
    if (color) span.style.color = color;
    consoleEl.appendChild(span);
}

function getReloadAfterJbValue() {
    return storage.getBoolean('reloadAfterJb', reloadAfterJb);
}

/**
 * Increment jailbreak attempt/success counters in storage and update the UI.
 * @param {boolean} attempt   - true when a new jailbreak attempt starts.
 * @param {boolean} isSuccess - true when the jailbreak succeeds.
 * Passing both false refreshes the UI display without changing stored counts.
 */
function updateJbStats(attempt, isSuccess, revert) {
    var total = storage.getNumber('jbTotal', 0);
    var success = storage.getNumber('jbSuccess', 0);

    if (revert) {
        total--;
        storage.set('jbTotal', total);
        return;
    }

    if (attempt) {
        total++;
        storage.set('jbTotal', total);
    }
    if (isSuccess) {
        success++;
        storage.set('jbSuccess', success);
    }

    if (typeof ui !== 'undefined' && ui.successRateText && window.lang) {
        var rate = total > 0 ? ((success / total) * 100).toFixed(0) : '0';
        var displayRate = total > 0 ? rate + '%' : '-';
        ui.successRateText.textContent =
            (window.lang.successRate || 'Success Rate: ') + displayRate + ' (' + success + '/' + total + ')';
    }
}

// Called by exploit implementations after a successful jailbreak.
function jailbreakSuccess(statusMessage) {
    var isBinLoader = storage.session.getBoolean('binloader', false);
    if (storage.session.getBoolean('jailbreakNow', true)) {
        storage.session.remove('jailbreakNow');
    }
    storage.session.remove('autoJbRetry');
    storage.session.remove('payload_path');
    storage.session.remove('binloader');

    updateJbStats(0, 1);

    if (!window.NO_AUTO_RELOAD && getReloadAfterJbValue() && !isBinLoader) {
        setTimeout(function () { window.location.href = mainPage; }, 5000);
    }

    if (typeof ui !== 'undefined' && ui.exploitState) {
        ui.exploitState.textContent = statusMessage
            || (window.lang && window.lang.jailbreakSuccess)
            || 'Jailbreak successful!';
    } else {
        var stateEl = document.getElementById('state');
        if (stateEl && statusMessage) {
            stateEl.textContent = statusMessage;
        }
    }
}

function isLocalIP(ip) {
    if (ip === 'localhost' || ip === '::1' || ip === '::ffff:127.0.0.1') {
        return true;
    }
    return /^(127\.|192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)/.test(ip);
}

/**
 * Sets the .hidden class to an element.
 * @param {string} id   - the element ID to hide/show
 * @param {boolean} show - true to show, false to hide. otherwise toggle.
 */
function toggleVisibility(id, show) {
    var el = document.getElementById(id);
    if (devMode) console.info('[Debug] toggleVisibility: ' + id + ' -> ' + show, "grey");

    if (!el) {
        if (devMode) console.warn('[Debug] toggleVisibility: Element not found: ' + id, "grey");
        return;
    }

    if (show === undefined) {
        el.classList.toggle('hidden');
    } else if (show) {
        el.classList.remove('hidden');
    } else {
        el.classList.add('hidden');
    }
}
;
/* === includes\js\HENs.js === */
var GOLDHEN_VERSIONS = {
    'GHv2.4b19.3': 'goldhen_v2.4b19.3.bin'
};

var GOLDHEN_DEFAULT = 'GHv2.4b19.3'; // Latest
var HEN_BASE_PATH   = './includes/payloads/HEN/';
var DEFAULT_HEN     = "GoldHEN";

function GoldHEN() {
    var version = storage.getString('GHVer', GOLDHEN_DEFAULT);
    var filename = GOLDHEN_VERSIONS[version] || GOLDHEN_VERSIONS[GOLDHEN_DEFAULT];
    storage.session.set('payload_path', HEN_BASE_PATH + filename);
}

function PS4HEN() {
    var PS4HENFile = "";
    if (getPs4FwVersion() == 4.74) PS4HENFile = "PS4HEN-474.bin";
    else if (getPs4FwVersion() == 4.55) PS4HENFile = "PS4HEN-455.bin";
    else PS4HENFile = "PS4HEN.bin"; 

    storage.session.set('payload_path', HEN_BASE_PATH + PS4HENFile);
}

function chooseHEN() {
    if (user.currentJbFlavor === 'PS4HEN') {
        PS4HEN();
    } else {
        GoldHEN();
    }
}

function setGoldHENVer(value) {
    // Run centralized check
    if (!isGoldHENVersionAllowed(value)) {
        alert(window.lang.unsupportedFirmware + user.ps4Fw);
        value = GOLDHEN_DEFAULT;
        // reset to latest version if firmware doesn't support older GoldHEN versions
        var goldHenRadio = document.querySelector('input[name="goldhen"][value="' + GOLDHEN_DEFAULT + '"]');
        if (goldHenRadio) goldHenRadio.checked = true;
    }
    if (!GOLDHEN_VERSIONS[value]) {
        value = GOLDHEN_DEFAULT;
    }
    storage.set('GHVer', value);
}

function loadGoldHENVer() {
    var goldHenVer = storage.getString('GHVer', GOLDHEN_DEFAULT);
    // Fall back to default if stored value is no longer valid
    if (!GOLDHEN_VERSIONS[goldHenVer]) goldHenVer = GOLDHEN_DEFAULT;
    var goldHenRadio = document.querySelector('input[name="goldhen"][value="' + goldHenVer + '"]');
    if (goldHenRadio) goldHenRadio.checked = true;
}

function isGoldHENVersionAllowed(version) {
    return version === GOLDHEN_DEFAULT;
}

function saveJbFlavor(name, value) {
    storage.set('jailbreakFlavor', value);
    // Sync the other radio button
    var otherName = (name === 'hen') ? 'hen2' : 'hen';
    var otherHenRadio = document.querySelector('input[name="' + otherName + '"][value="' + value + '"]');
    if (otherHenRadio) otherHenRadio.checked = true;
    user.currentJbFlavor = value;
    chooseHEN();
}

function loadJbFlavor() {
    var flavor = user.currentJbFlavor || DEFAULT_HEN;
    var henRadio  = document.querySelector('input[name="hen"][value="' + flavor + '"]');
    var hen2Radio = document.querySelector('input[name="hen2"][value="' + flavor + '"]');
    if (henRadio)  henRadio.checked  = true;
    if (hen2Radio) hen2Radio.checked = true;
}

// Show or hide HEN radio buttons based on firmware support
function updateHenFlavorVisibility(fwVersion) {
    var fwNum = parseFloat(fwVersion);
    if (isNaN(fwNum)) return;
    var hideGoldHEN = (fwNum > 14.02 || fwNum < 5.05) ? true : false;

    var hidePS4HEN = (fwNum > commonMax && fwNum != 4.55 && fwNum != 4.74) ? true : false;

    var goldHenInputInitial = document.getElementById('goldhen-label-initial');
    var goldHenInputExploit = document.getElementById('goldhen-label-exploit');
    var goldHenVersionSelector = document.getElementById('chooseGoldHEN');

    var PS4HENInputInitial = document.getElementById('PS4HEN-label-initial');
    var PS4HENInputExploit = document.getElementById('PS4HEN-label-exploit');

    if (hideGoldHEN) {
        if (goldHenInputInitial && goldHenInputExploit && goldHenVersionSelector) {
            toggleVisibility(goldHenInputInitial.id, !hideGoldHEN);
            toggleVisibility(goldHenInputExploit.id, !hideGoldHEN);
            toggleVisibility(goldHenVersionSelector.id, !hideGoldHEN);
        }
        var henInputs = document.querySelectorAll(
            'input[name="hen"][value="PS4HEN"], input[name="hen2"][value="PS4HEN"]'
        );
        for (var i = 0; i < henInputs.length; i++) {
            henInputs[i].checked = true;
        }
        user.currentJbFlavor = 'PS4HEN';
        storage.set('jailbreakFlavor', 'PS4HEN');
    }

    toggleVisibility(PS4HENInputInitial.id, !hidePS4HEN);
    toggleVisibility(PS4HENInputExploit.id, !hidePS4HEN);
}
;
/* === includes\js\deliverPayload.js === */
// @ts-nocheck

var ELFLDR = 'http://127.0.0.1:9021';

var needsPayloadLoader = false;

/**
 * POSTs raw ELF bytes directly to elfldr.
 */
function sendPayload(bytes, name, onDone, args) {
    var endpoint = ELFLDR;
    var payloadName = name || 'payload.elf';
    var query = '?pipe=0' + (args ? '&args=' + encodeURIComponent(args) : '');
    var xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint + '/' + encodeURIComponent(payloadName) + query);
    xhr.setRequestHeader('Content-Type', 'text/plain');
    xhr.onload = function () { if (onDone) onDone(xhr.status, xhr.responseText); };
    xhr.onerror = function () { if (onDone) onDone(0, 'request failed'); };
    var data = (bytes instanceof Uint8Array) ? bytes : new Uint8Array(bytes);
    xhr.send(data);
}

/**
 * Fetches a payload from url then POSTs its bytes to elfldr via sendPayload.
 */
function loadAndSend(url, onDone, name, args) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.responseType = 'arraybuffer';
    xhr.onload = function () {
        if (xhr.status === 200 || xhr.status === 304) {
            // Updated to use getPayloadName
            var payloadName = name || (url.indexOf("blob:") === 0 ? "payload.elf" : getPayloadName(url));
            sendPayload(xhr.response, payloadName, onDone, args);
        } else {
            if (onDone) onDone(xhr.status, 'could not load ' + url);
        }
    };
    xhr.onerror = function () { if (onDone) onDone(0, 'could not load ' + url); };
    xhr.send();
}

/**
 * A legacy friendly way to get the payload name from a URL.
 */
function getPayloadName(url) {
    var dynamicName = "payload.elf";
    if (url) {
        var parts = url.split("/");
        var lastPart = parts[parts.length - 1];
        if (lastPart) {
            var cleanName = lastPart.split("?")[0];
            if (cleanName) {
                dynamicName = cleanName;
            }
        }
    }

    return dynamicName;
}

/**
 * sends an ELF to elfldr using the POST binary stream method.
 */
function sendElfToElfldr(url, payloadName, onDone, args) {
    var fileName = payloadName || getPayloadName(url);

    loadAndSend(url, function (status, responseText) {
        var ok = (status === 200 || status === 202);
        if (ok) {
            var msg = (window.lang.elfLoaderResponse ||
                "\nPayload sent successfully through the Elf Loader!\nStatus: {status} {statusText}\nResponse: {body}")
                .replace("{status}", status)
                .replace("{statusText}", "OK")
                .replace("{body}", responseText || "");
            log(msg, "green");
        }
        if (onDone) onDone(ok, responseText);
    }, fileName, args);
}

/**
 * Returns true if the payload path contains an elf extension.
 */
function isPayloadElf(path) {
    return (path.indexOf('.elf') != -1);
}

/**
 * probes if elfldr is actively listening on port 9021.
 */
function probeElfLoader() {
    return new Promise(function (resolve) {
        var ps4Ip = (typeof user !== "undefined" && user.ip) ? user.ip : "127.0.0.1";
        var endpoint = "http://" + ps4Ip + ":9021/";
        
        var xhr = new XMLHttpRequest();
        xhr.open("GET", endpoint, true);
        xhr.timeout = 2000; // 2 second timeout
        
        xhr.onload = function () {
            log("Elfldr probe response: " + xhr.status + " " + xhr.statusText);
            // Even a 404 or connection response means something is listening on port 9021
            resolve(true);
        };
        
        xhr.onerror = function () {
            log("Elfldr probe failed: " + xhr.status + " " + xhr.statusText);
            // Connection refused / unreachable means elfldr is not running
            resolve(false);
        };
        
        xhr.ontimeout = function () {
            log("Elfldr probe timed out");
            resolve(false);
        };
        
        try {
            xhr.send();

            log("[elfldr probe] ip: " + ps4Ip);
            log("[elfldr probe] URL: " + endpoint);
            log("[elfldr probe] Page: " + location.href);
            log("[elfldr probe] Origin: " + location.origin);
            return;
        } catch (e) {
            resolve(false);
        }
    });
}

function getPayload(payloadUrl, onLoadEndCallback) {
    var req = new XMLHttpRequest();
    req.open("GET", payloadUrl);
    req.responseType = "arraybuffer";
    req.onload = function (event) {
        if (onLoadEndCallback) onLoadEndCallback(req, event);
    };
    req.onerror = function (event) {
        if (onLoadEndCallback) onLoadEndCallback(req, event);
    };
    req.send();
}

function sendPayloadWithTimeout(url, data, timeoutMs, onResult) {
    var req = new XMLHttpRequest();
    var finished = false;
    var timer = null;

    function complete(success) {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        onResult(success, req);
    }

    timer = setTimeout(function () {
        complete(false);
    }, timeoutMs || 8000);

    req.onload = function () {
        if (req.status === 200 || req.status == 202) {
            complete(true);
        } else {
            log(window.lang.httpStatus.replace("{status}", req.status), "red");
            log(window.lang.responseBody.replace("{body}", req.responseText), "red");
            complete(false);
        }
    };

    req.onerror = function () {
        complete(false);
    };

    try {
        req.open("POST", url, true);
        req.send(data);
    } catch (e) {
        complete(false);
    }
}

/**
 * Sends a payload to the PS4.
 *  - .elf: elfldr on port 9021 (POST binary upload)
 *            If elfldr isn't running yet, boots it first via GoldHEN (port 9090).
 *  - .bin: GoldHEN binloader on port 9090.
 */
function Loadpayloadlocal(PLfile, name, id, needsPayloadLoader, customPort) {
    var ps4Ip = (typeof user !== "undefined" && user.ip) ? user.ip : "127.0.0.1";
    ELFLDR = "http://" + ps4Ip + ":9021";

    var handleFallback = function () {
        if (id === "ElfLoader") {
            PLfile = "./includes/payloads/Bins/elfldr.bin";
        }
        if (isFirmwareSupported(user.ps4Fw)) {
            if (!isHttps()) {
                if (requiresPayloadServer(needsPayloadLoader)) {
                    return;
                }
                if (id == "jailbreak") {
                    log("Failed to load with jailbreak id", 'orange');
                    return; 
                }
                if (confirm(window.lang.disabledBinloader)) {
                    Loadpayloadonline(PLfile);
                }
            } else {
                Loadpayloadonline(PLfile);
            }
        } else {
            alert(window.lang.binLoaderNotDetected);
        }
    };

    // fetch payload binary and send via GoldHEN port 9090
    var sendViaBinLoader = function (binPath, onComplete) {
        getPayload(binPath, function (fetchReq) {
            if (!fetchReq || (fetchReq.status !== 200 && fetchReq.status !== 304) || !fetchReq.response) {
                onComplete(false);
                return;
            }
            var targetPort = customPort || 9090;
            var targetUrl = "http://" + ps4Ip + ":" + targetPort + "/";
            sendPayloadWithTimeout(targetUrl, fetchReq.response, 5000, function (success) {
                onComplete(success);
            });
        });
    };

    var resolvedName = name || getPayloadName(PLfile);

    var cleanPath = (PLfile || "").split('?')[0].split('#')[0].toLowerCase();
    var isElf = cleanPath.indexOf(".elf") !== -1 ||
        (resolvedName && resolvedName.toLowerCase().endsWith(".elf"));

    if (isElf && cleanPath.indexOf('linux') == -1) {
        var checkAndBootElfldr = function () {
            ps4Ip = (typeof user !== "undefined" && user.ip) ? user.ip : "127.0.0.1";
            ELFLDR = "http://" + ps4Ip + ":9021";

            log(window.lang.elfLoaderStarting || "Starting Elf Loader...");
            sendViaBinLoader("./includes/payloads/Bins/elfldr.elf", function (goldHenSuccess) {
                if (!goldHenSuccess) {
                    if (!needsPayloadLoader) {
                        log(window.lang.binLoaderNotResponding, "red");
                    }
                    handleFallback();
                    return;
                }

                // Wait 5 s for elfldr to boot on port 9021, then retry sending the ELF
                setTimeout(function () {
                    log(window.lang.elfLoaderSending || "Sending payload to the Elf Loader...");
                    sendElfToElfldr(PLfile, name, function (retrySuccess) {
                        if (!retrySuccess) handleFallback();
                    });
                }, 3000);
            });
        };

        // First, check if elfldr is already running on port 9021
        sendElfToElfldr(PLfile, name, function (success) {
            if (success) return;

            // If not running, boot it via GoldHEN binloader
            if (ps4Ip === "127.0.0.1" && !isPS4Console() && !isLocalIP(window.location.hostname)) {
                guessIp().then(function () {
                    checkAndBootElfldr();
                }).catch(function () {
                    handleFallback();
                });
            } else {
                checkAndBootElfldr();
            }
        });

    } else {
        getPayload(PLfile, function (fetchReq) {
            if (fetchReq && fetchReq.status === 404) {
                log(window.lang.payloadNotFound.replace("{payload}", name) + PLfile, "red");
                return;
            }

            if (!fetchReq || (fetchReq.status !== 200 && fetchReq.status !== 304) || !fetchReq.response) {
                handleFallback();
                return;
            }

            log(window.lang.payloadLoaderSending.replace("{payload}", name));

            var targetPort = customPort || 9090;
            var targetName = customPort ? window.lang.customPort : "GoldHEN";
            var targetUrl = "http://" + ps4Ip + ":" + targetPort + "/";

            sendPayloadWithTimeout(targetUrl, fetchReq.response, 5000, function (success) {
                if (success) {
                    var msg = window.lang.payloadLoaderSendSuccess.replace("{payload}", name) +
                        ps4Ip + " (" + targetName + ")";
                    log(msg);
                    if (getPs4FwVersion() == 4.74) log(window.lang.firmwareNotificationsUnavailable, "grey");
                } else {
                    var errorMsg = window.lang.payloadLoaderSendFailed.replace("{payload}", name) + ps4Ip;
                    log(errorMsg, "red");
                    if (requiresPayloadServer(needsPayloadLoader)) {
                        return;
                    }
                    setTimeout(function () {
                        handleFallback();
                    }, 500);
                }
            });
        });
    }
}

/**
 * Loads a payload directly via WebKit exploit / session storage.
 */
function Loadpayloadonline(PLfile) {
    if (PLfile == undefined || PLfile == null) {
        // Run BinLoader
        storage.session.set("binloader", 1);
    } else {
        storage.session.set("payload_path", PLfile);
    }

    if (isPS4Console()) {
        jailbreak();
    }
}

// Custom Uploaded Payload
function customPayload(payloadFile) {
    if (!payloadFile) {
        alert(window.lang.emptyPayloadFile);
        return;
    }
    Loadpayloadlocal(URL.createObjectURL(payloadFile), payloadFile.name, payloadFile.id);
    log(window.lang.customPayloadLoaded + payloadFile.name);
}

function payloadRouter(payload) {
    if (!isPayloadSupported(payload)) {
        alert(window.lang.unsupportedFirmware + user.ps4Fw);
        return;
    }
    // It's a BinLoader
    if (payload.src == undefined && payload.legacySrc == undefined) {
        Loadpayloadonline(undefined);
    } else {
        // check for firmware to load a legacy payload instead
        if (getPs4FwVersion() <= 4.74 && payload.legacySrc != undefined) {
            payload.src = payload.legacySrc;
        }

        Loadpayloadlocal(payload.src, payload.name, payload.id, payload.needsPayloadLoader);
        // install both base and update for psvue
        if (payload.id == 'PSVue') {
            payload.src = payload.src.replace('base', '124');
            Loadpayloadlocal(payload.src, payload.name, payload.id, payload.needsPayloadLoader);
        }
    }
}

function requiresPayloadServer(needsPayloadLoader) {
    if (needsPayloadLoader) {
        alert(window.lang.binLoaderNotDetected + "\n\n" + window.lang.payloadRequiresPayloadLoader);
        return true;
    }
    return false;
}
;
/* === includes\js\initial.js === */
var autoJbInterval;
var lastScrollY = 0;
var lastSection = "initial";           // For custom snap scroll on the PS4
var projectName = "WebKitty";
var hideUnsupportedPayloads = false;
var defaultAutoJbTimer = 5;
var reloadAfterJb = true;
var commonMax = 14.04;                 // max supported paylaods

var user = {
  currentLanguage: storage.getString('language', 'en'),
  currentJbFlavor: storage.getString('jailbreakFlavor', DEFAULT_HEN),
  platform: "PS4",                                                          // PS4/PC/Mobile etc..
  lastTab: storage.getString('lastTab', 'tools'),
  advancedPayloads: storage.getBoolean('advancedPayloads', false),          // true/false
  ip: storage.getString('PayLoaderIp', window.location.hostname),
  ps4Fw: storage.getString('ps4Fw', null),                                  // Used for sending payload over network
  clearLog: true,
  bareboneJB: storage.getBoolean('bareboneJB', false),
  exploitChain: storage.getNumber('exploitChain', null),                    // Exploit chain method
  blockJailbreak: false,                                                    // Prevent double jailbreak execution
};

var ui = {
  mainContainer: document.querySelector('.mainContainer'),

  // Sections
  initialScreen: document.getElementById('initial-screen'),
  exploitScreen: document.getElementById('exploit-main-screen'),

  // Initial screen elements
  settingsBtns: document.querySelectorAll(".settings-btn"),
  aboutBtns: document.querySelectorAll(".about-btn"),
  customizeBtns: document.querySelectorAll(".theme-btn"),
  psLogoContainer: document.getElementById('ps-logo-container'),
  clickToStartText: document.getElementById('click-to-start-text'),
  ps4FwStatus: document.getElementById('PS4FW'),
  exploitChainLabel: document.getElementById('exploitChainLabel'),
  stopAutoJbBtn: document.getElementById('stopAutoJb'),
  updateCacheBtn: document.getElementById("updateCache"),

  // Exploit screen elements
  consoleElement: document.getElementById('console'),
  debugConsoleElement: document.getElementById('DebugConsole'),
  exploitState: document.getElementById('state'),
  toolsSection: document.getElementById('tools'),
  toolsTab: document.getElementById('tools-tab'),
  homebrewSection: document.getElementById("homebrew"),
  homebrewTab: document.getElementById("homebrew-tab"),
  linuxSection: document.getElementById('linux'),
  linuxTab: document.getElementById('linux-tab'),
  advancedPayloadsSection: document.getElementById('advanced'),
  advancedPayloadsTab: document.getElementById('advanced-tab'),
  advancedPayloadsContainer: document.getElementById('advancedPayloadsTab'),
  advancedPayloadsInput: document.getElementById('advancedPayloadsInput'),
  customPayloadsSection: document.getElementById('custom'),
  customPayloadsTab: document.getElementById('custom-tab'),
  customPayloadInput: document.getElementById('customPayloadInput'),
  sendCustomPayloadBtn: document.getElementById('sendCustomPayloadBtn'),
  successRateText: document.getElementById('successRate'),

  payloadsSection: document.getElementById('payloadsSection'),
  payloadsList: document.getElementById("payloadsGrid"),
  payloadsSectionTitle: document.getElementById('payloads-section-title'),
  exploitRunBtn: document.getElementById('exploitRun'),
  secondHostBtn: document.querySelectorAll('.secondHostBtn'),
  ps4IpInput: document.getElementById('ps4IpInput'),
  ps4FwSelect: document.getElementById('ps4FwSelect'),
  // Popups
  aboutPopupOverlay: document.getElementById('about-popup-overlay'),
  aboutPopup: document.getElementById('about-popup'),
  settingsPopupOverlay: document.getElementById('settings-popup-overlay'),
  settingsPopup: document.getElementById('settings-popup'),
  themePopupOverlay: document.getElementById('theme-popup-overlay'),
  themePopup: document.getElementById('theme-popup'),
  chooseFanThresholdOverlay: document.getElementById('choose-fanThreshold-overlay'),
  chooseFanThreshold: document.getElementById('choose-fanThreshold'),
  scanPayLoader: document.getElementById('scanPayLoader'),
  shutdownServerBtn: document.getElementById('shutdownServerBtn'),
  autoJbRetry: document.getElementById('autoJbRetry'),
  autoJb: document.getElementById('autoJb'),
  bareboneJbBtn: document.getElementById('bareboneJB'),
  bareboneJBInput: document.getElementById('bareboneJBInput'),
  exploitChainTitle: document.getElementById('exploitChainTitle'),

  // Settings elements
  langRadios: document.querySelectorAll('#chooselang input[name="language"]'),
};
;
