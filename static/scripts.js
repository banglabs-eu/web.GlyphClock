(function () {
    'use strict';

    var SYMBOLS = ['🥐','🦋','🌷','☂️','🌵','🎈','👓','⚓','🦚','🤖','⭐','☁️','🌲','🪁','🪑','♻'];
    var ENTRANCE_NAMES = ['croissant','butterfly','tulip','umbrella','cactus','balloon','glasses','anchor','peacock','robot','star','cloud','tree','kite','chair','recycle'];
    var SYMBOL_SVGS = ['croissant','butterfly','tulip','umbrella','cactus','balloon','glasses','anchor','peacock','robot','star','cloud','tree','kite','chair','recycle'];
    var SUB_LABELS = ['first phase', 'middle phase', 'final phase'];
    var TOTAL_PHASES = 48;
    var testMode = false;
    var testPhase = 0;
    var lastGlyph = null;
    var firstRender = true;

    // Browsing ahead to plan a focus. Phases are counted from the epoch
    // (30 min each, so phase % 48 is the phase of the UTC day). viewAbs is the
    // phase being looked at, or null when showing the live time. You can go
    // ahead at most one cycle (47 phases), never round to the same time again.
    var PHASE_MS = 30 * 60000;
    var viewAbs = null;
    var refreshFocus = function () {};

    function nowAbs() { return Math.floor(Date.now() / PHASE_MS); }
    function viewedAbs() { return viewAbs === null ? nowAbs() : viewAbs; }

    // Focus storage: 'glyphclock-focus' is the focus for now;
    // 'glyphclock-plan' maps a future absolute phase to the focus planned for it.
    function loadPlan() {
        try { return JSON.parse(localStorage.getItem('glyphclock-plan')) || {}; } catch (e) { return {}; }
    }
    function savePlan(plan) {
        try {
            if (Object.keys(plan).length) localStorage.setItem('glyphclock-plan', JSON.stringify(plan));
            else localStorage.removeItem('glyphclock-plan');
        } catch (e) {}
    }
    function getCurrentFocus() {
        try { return localStorage.getItem('glyphclock-focus') || ''; } catch (e) { return ''; }
    }
    function setCurrentFocus(val) {
        try {
            if (val) localStorage.setItem('glyphclock-focus', val);
            else localStorage.removeItem('glyphclock-focus');
        } catch (e) {}
    }
    function getFocusFor(abs) {
        if (abs <= nowAbs()) return getCurrentFocus();
        return loadPlan()[abs] || '';
    }
    function setFocusFor(abs, val) {
        if (abs <= nowAbs()) { setCurrentFocus(val); return; }
        var plan = loadPlan();
        if (val) plan[abs] = val; else delete plan[abs];
        savePlan(plan);
    }
    // When a planned phase arrives, its focus becomes the current focus.
    // Entries whose time has passed are dropped; if several passed while the
    // page was closed, the latest one wins.
    function promotePlanned() {
        var plan = loadPlan(), now = nowAbs(), latest = -1, latestText = '', changed = false;
        for (var k in plan) {
            var a = parseInt(k, 10);
            if (!(a > now)) {
                if (a > latest) { latest = a; latestText = plan[k]; }
                delete plan[k];
                changed = true;
            }
        }
        if (!changed) return;
        if (latest >= 0) setCurrentFocus(latestText);
        savePlan(plan);
    }

    // A browsed phase as a local time range, with the weekday when it is not today.
    function absRangeText(abs) {
        var start = new Date(abs * PHASE_MS);
        var end = new Date(start.getTime() + PHASE_MS);
        var opts = { hour: 'numeric', minute: '2-digit' };
        var day = start.toDateString() !== new Date().toDateString()
            ? start.toLocaleDateString([], { weekday: 'short' }) + ' ' : '';
        var tz = shortTimeZone(start);
        return day + start.toLocaleTimeString([], opts) + '–' + end.toLocaleTimeString([], opts) +
            (tz ? ' ' + tz : '');
    }

    // Preload every glyph SVG so swapping <img src> is instant and never
    // races the entrance animation (was causing the icon to pop in mid-transition).
    for (var p = 0; p < SYMBOL_SVGS.length; p++) {
        var preload = new Image();
        preload.src = '/emoji/' + SYMBOL_SVGS[p] + '.svg';
    }

    var faviconLink = document.querySelector('link[rel="icon"]');
    function updateFavicon(block) {
        if (faviconLink) faviconLink.href = '/emoji/' + SYMBOL_SVGS[block] + '.svg';
    }

    function getMinutesSinceUtcMidnight() {
        var now = new Date();
        return now.getUTCHours() * 60 + now.getUTCMinutes();
    }

    function getPhaseFromTime() {
        var minutes = getMinutesSinceUtcMidnight();
        var block = Math.min(Math.floor(minutes / 90), 15);
        var sub = Math.min(Math.floor((minutes % 90) / 30), 2);
        return block * 3 + sub;
    }

    function getDisplayForPhase(phase) {
        var block = Math.floor(phase / 3);
        var sub = phase % 3;
        return { glyph: SYMBOLS[block], count: sub + 1 };
    }

    function shortTimeZone(d) {
        try {
            var parts = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(d);
            for (var i = 0; i < parts.length; i++) {
                if (parts[i].type === 'timeZoneName') return parts[i].value;
            }
        } catch (e) {}
        return '';
    }

    // A window that starts `startMin` minutes after UTC midnight and lasts
    // `spanMin` minutes, rendered as a range in the viewer's own time zone.
    function localRangeText(startMin, spanMin, withTz) {
        var now = new Date();
        var start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, startMin));
        var end = new Date(start.getTime() + spanMin * 60000);
        var opts = { hour: 'numeric', minute: '2-digit' };
        var tz = withTz ? shortTimeZone(start) : '';
        return start.toLocaleTimeString([], opts) + '–' + end.toLocaleTimeString([], opts) +
            (tz ? ' ' + tz : '');
    }

    // Current half-hour sub-period: phase*30 .. phase*30+30 after UTC midnight.
    function intervalRangeText(phase) {
        return localRangeText(phase * 30, 30, true);
    }

    // A whole 90-minute glyph block: block*90 .. block*90+90 after UTC midnight.
    function blockRangeText(block) {
        return localRangeText(block * 90, 90, false);
    }

    function intervalShown() {
        try { return localStorage.getItem('glyphclock-interval') === 'true'; } catch (e) { return false; }
    }

    function toggleInterval() {
        var next = !intervalShown();
        try { localStorage.setItem('glyphclock-interval', next); } catch (e) {}
        renderPhase(testMode ? testPhase : viewedAbs() % TOTAL_PHASES);
    }

    // The decorative 16-glyph strip: show each block's local time range beneath
    // its glyph while the interval readout is toggled on.
    function renderGlyphStrip() {
        var strip = document.querySelector('.about-glyphs');
        if (!strip) return;
        var show = intervalShown();
        for (var i = 0; i < strip.children.length && i < 16; i++) {
            var cell = strip.children[i];
            var label = cell.querySelector('.glyph-range');
            if (!label) {
                label = document.createElement('span');
                label.className = 'glyph-range';
                cell.appendChild(label);
            }
            label.textContent = blockRangeText(i);
            label.hidden = !show;
        }
    }

    function ensureGlyphSpans(el) {
        if (el.querySelectorAll('.glyph-item').length === 0) {
            for (var i = 0; i < 3; i++) {
                var span = document.createElement('span');
                span.className = 'glyph-item';
                var img = document.createElement('img');
                img.alt = '';
                img.draggable = false;
                span.appendChild(img);
                el.appendChild(span);
            }
        }
        if (!el.querySelector('.visually-hidden')) {
            var label = document.createElement('span');
            label.className = 'visually-hidden';
            el.appendChild(label);
        }
    }

    function capitalize(s) {
        return s.charAt(0).toUpperCase() + s.slice(1);
    }

    function renderPhase(phase) {
        var info = getDisplayForPhase(phase);
        var block = Math.floor(phase / 3);
        var browsing = !testMode && viewAbs !== null;
        // The tab icon keeps showing the real time while browsing ahead.
        updateFavicon(browsing ? Math.floor((nowAbs() % TOTAL_PHASES) / 3) : block);
        var readout = document.getElementById('intervalReadout');
        if (readout) {
            readout.textContent = browsing ? absRangeText(viewAbs) : intervalRangeText(phase);
            readout.hidden = !(browsing || intervalShown());
        }
        renderGlyphStrip();
        var el = document.getElementById('currentTime');
        if (el) {
            ensureGlyphSpans(el);
            var imgs = el.querySelectorAll('.glyph-item img');
            var svgPath = '/emoji/' + SYMBOL_SVGS[block] + '.svg';
            for (var i = 0; i < 3; i++) {
                imgs[i].src = svgPath;
            }
            var label = el.querySelector('.visually-hidden');
            if (label) {
                label.textContent = capitalize(ENTRANCE_NAMES[block]) + ' ' + SYMBOLS[block] +
                    ', ' + SUB_LABELS[info.count - 1] + ' of the current GlyphClock time block.';
            }
            // Remove any previous entrance class
            var classes = el.className.match(/glyph-entrance-\S+/);
            if (classes) el.classList.remove(classes[0]);

            // Play entrance animation only on the first sub-period of a new glyph (skip initial load)
            if (!firstRender && info.glyph !== lastGlyph && info.count === 1) {
                var entranceClass = 'glyph-entrance-' + ENTRANCE_NAMES[block];
                el.className = 'glyph-' + info.count;
                // Force reflow to restart animation
                void el.offsetWidth;
                el.classList.add(entranceClass);
                // Remove entrance class after animation so normal styles take over
                var onEnd = function () {
                    el.classList.remove(entranceClass);
                    el.removeEventListener('animationend', onEnd);
                };
                el.addEventListener('animationend', onEnd);
            } else {
                el.className = 'glyph-' + info.count;
            }
            lastGlyph = info.glyph;
            firstRender = false;
        }
    }

    function updateValues() {
        promotePlanned();
        if (viewAbs !== null && viewAbs <= nowAbs()) viewAbs = null;
        refreshFocus();
        updateBrowseUi();
        if (testMode) return;
        renderPhase(viewedAbs() % TOTAL_PHASES);
    }

    function updateBrowseUi() {
        var prev = document.getElementById('browsePrev');
        var next = document.getElementById('browseNext');
        var clock = document.querySelector('.about-clock');
        if (prev) prev.disabled = testMode || viewAbs === null;
        if (next) next.disabled = testMode || viewedAbs() >= nowAbs() + TOTAL_PHASES - 1;
        if (clock) clock.classList.toggle('is-browsing', !testMode && viewAbs !== null);
    }

    function browse(delta) {
        if (testMode) return;
        if (viewAbs !== null && viewAbs <= nowAbs()) viewAbs = null;
        var now = nowAbs();
        var target = Math.max(now, Math.min(now + TOTAL_PHASES - 1, viewedAbs() + delta));
        viewAbs = target === now ? null : target;
        renderPhase(target % TOTAL_PHASES);
        refreshFocus();
        updateBrowseUi();
    }

    function startTime() {
        updateValues();
        // Timers stall in a background tab or a sleeping laptop: catch up
        // (glyph, and any planned focus that has come due) on return.
        document.addEventListener('visibilitychange', function () {
            if (!document.hidden) updateValues();
        });
        var now = new Date();
        var secsIntoBlock = (now.getUTCMinutes() % 30) * 60 + now.getUTCSeconds();
        var msUntilNext = (30 * 60 - secsIntoBlock) * 1000;
        setTimeout(function () {
            updateValues();
            setInterval(updateValues, 30 * 60000);
        }, msUntilNext);
    }

    // Test mode

    function updateTestInfo() {
        var infoEl = document.getElementById('testInfo');
        if (!infoEl) return;
        var info = getDisplayForPhase(testPhase);
        infoEl.textContent = info.glyph + ' ' + (testPhase + 1) + '/' + TOTAL_PHASES;
    }

    function enterTestMode() {
        testMode = true;
        viewAbs = null;
        updateBrowseUi();
        testPhase = getPhaseFromTime();
        renderPhase(testPhase);
        updateTestInfo();
        var controls = document.getElementById('testControls');
        if (controls) controls.style.display = '';
    }

    function exitTestMode() {
        testMode = false;
        var controls = document.getElementById('testControls');
        if (controls) controls.style.display = 'none';
        updateValues(); // also re-enables the browse arrows
    }

    function testNavigate(delta) {
        if (!testMode) return;
        testPhase = ((testPhase + delta) % TOTAL_PHASES + TOTAL_PHASES) % TOTAL_PHASES;
        renderPhase(testPhase);
        updateTestInfo();
    }

    // Dark mode

    function darkModeBool() {
        var stored = null;
        try { stored = localStorage.getItem('darkMode'); } catch (e) {}
        if (stored === 'true') return true;
        if (stored === 'false') return false;
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    }

    function applyDarkMode(isDark) {
        document.documentElement.classList.toggle('dark', isDark);
    }

    // Navigation
    // The nav itself (logo, dark toggle button, language switcher list) is
    // server-rendered by layouts/partials/nav.html; this just wires behavior
    // onto the existing elements.

    var nav = document.getElementById('nav');
    var darkBtn = document.querySelector('.theme-toggle');

    var isDark = darkModeBool();
    applyDarkMode(isDark);
    if (darkBtn) {
        darkBtn.addEventListener('click', function () {
            var nowDark = !document.documentElement.classList.contains('dark');
            applyDarkMode(nowDark);
            try { localStorage.setItem('darkMode', nowDark); } catch (e) {}
        });
    }

    // Language switcher dropdown
    var langBtn = document.getElementById('langSwitcherBtn');
    var langList = document.getElementById('langSwitcherList');
    if (langBtn && langList) {
        langBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            var visible = langList.style.display !== 'none';
            langList.style.display = visible ? 'none' : 'block';
        });
        document.addEventListener('click', function (e) {
            if (!langList.contains(e.target) && e.target !== langBtn) {
                langList.style.display = 'none';
            }
        });
    }

    // Cross-project theme carry-over
    var SIBLING_DOMAINS = ['snippets.eu','cli.snippets.eu','web.snippets.eu','glyphclock.bang-labs.eu'];
    document.addEventListener('click', function (e) {
        var a = e.target.closest('a[href]');
        if (!a) return;
        try {
            var url = new URL(a.href);
            if (url.hostname === location.hostname) return;
            if (SIBLING_DOMAINS.indexOf(url.hostname) === -1) return;
            var theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
            url.searchParams.set('theme', theme);
            a.href = url.toString();
        } catch (err) {}
    });

    // Auto-hide nav after 7s of inactivity
    var hideTimer;
    function hideNav() {
        nav.classList.add('nav-hidden');
    }
    function showNav() {
        nav.classList.remove('nav-hidden');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(hideNav, 7000);
    }
    hideTimer = setTimeout(hideNav, 7000);

    // Full screen: the button in the nav shows the clock alone (clock-only)
    // and asks the browser for full screen where it can (iPhone Safari can't,
    // so there it is clock-only alone). Esc, or a tap/click, brings the page back.
    function fsElement() {
        return document.fullscreenElement || document.webkitFullscreenElement || null;
    }
    function fadeToClockOnly() {
        document.body.classList.add('clock-only');
        hideNav();
    }
    function exitClockOnly() {
        if (!document.body.classList.contains('clock-only')) return;
        document.body.classList.remove('clock-only');
        if (fsElement()) {
            var exit = document.exitFullscreen || document.webkitExitFullscreen;
            if (exit) { try { var r = exit.call(document); if (r && r.catch) r.catch(function () {}); } catch (e) {} }
        }
    }
    function enterFullscreen() {
        fadeToClockOnly();
        var root = document.documentElement;
        var req = root.requestFullscreen || root.webkitRequestFullscreen;
        if (req) { try { var r = req.call(root); if (r && r.catch) r.catch(function () {}); } catch (e) {} }
    }
    function onFullscreenChange() {
        if (!fsElement()) exitClockOnly();
    }
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);

    var fsBtn = document.getElementById('fullscreenToggle');
    if (fsBtn) {
        fsBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (document.body.classList.contains('clock-only')) exitClockOnly();
            else enterFullscreen();
        });
    }

    document.addEventListener('click', function () {
        exitClockOnly();
        showNav();
    });
    document.addEventListener('touchstart', showNav);
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') exitClockOnly();
    });

    // Arrows beside the clock (and the arrow keys) step ahead to plan a focus.
    var browsePrev = document.getElementById('browsePrev');
    var browseNext = document.getElementById('browseNext');
    if (browsePrev) browsePrev.addEventListener('click', function () { browse(-1); });
    if (browseNext) browseNext.addEventListener('click', function () { browse(1); });
    // Play: back to the current time, and the clock alone (no browser full screen).
    var clockPlay = document.getElementById('clockPlay');
    if (clockPlay) {
        clockPlay.addEventListener('click', function (e) {
            e.stopPropagation(); // the document click handler would undo clock-only
            if (testMode) exitTestMode();
            if (viewAbs !== null) browse(-TOTAL_PHASES);
            fadeToClockOnly();
        });
    }

    // On a phone: swipe the clock left for later, right for earlier.
    var clockStage = document.querySelector('.clock-stage');
    if (clockStage) {
        var swipeX = null, swipeY = 0;
        clockStage.addEventListener('touchstart', function (e) {
            if (e.touches.length !== 1) { swipeX = null; return; }
            swipeX = e.touches[0].clientX;
            swipeY = e.touches[0].clientY;
        }, { passive: true });
        clockStage.addEventListener('touchend', function (e) {
            if (swipeX === null || document.body.classList.contains('clock-only')) return;
            var dx = e.changedTouches[0].clientX - swipeX;
            var dy = e.changedTouches[0].clientY - swipeY;
            swipeX = null;
            if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
            browse(dx < 0 ? 1 : -1);
        });
    }

    document.addEventListener('keydown', function (e) {
        if (testMode || !browseNext) return;
        var t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        if (document.body.classList.contains('clock-only')) return;
        if (e.key === 'ArrowLeft') { browse(-1); e.preventDefault(); }
        if (e.key === 'ArrowRight') { browse(1); e.preventDefault(); }
        if (e.key === 'Escape' && viewAbs !== null) { browse(-TOTAL_PHASES); }
    });

    // Tap the clock to toggle the current half-hour interval (viewer's time zone).
    var clockEl = document.getElementById('currentTime');
    if (clockEl) {
        clockEl.addEventListener('click', function () {
            // In clock-only mode a tap only brings the page back (document click
            // handler); toggle the readout only once the rest of the page shows.
            if (document.body.classList.contains('clock-only')) return;
            toggleInterval();
        });
    }

    // Tapping the glyph strip does the same, and reveals each block's range.
    var glyphStrip = document.querySelector('.about-glyphs');
    if (glyphStrip) {
        glyphStrip.addEventListener('click', function (e) {
            if (e.target.closest('#testModeToggle')) return; // robot keeps its own job
            toggleInterval();
        });
    }

    startTime();

    // Rolodex: when the page opens, a card at the bottom flips through all
    // 16 glyphs, slowing down, ends on the current one and fades away.
    // Replays when the page is reopened from the back/forward cache too.
    function playRolodex() {
        if (!document.getElementById('currentTime')) return; // home page only
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var old = document.querySelector('.rolodex');
        if (old) old.parentNode.removeChild(old);
        var wrap = document.createElement('div');
        wrap.className = 'rolodex';
        wrap.setAttribute('aria-hidden', 'true');
        var card = document.createElement('div');
        card.className = 'rolodex-card';
        var img = document.createElement('img');
        img.alt = '';
        img.draggable = false;
        card.appendChild(img);
        wrap.appendChild(card);
        document.body.appendChild(wrap);
        if (!card.animate) { wrap.parentNode.removeChild(wrap); return; }

        var last = Math.floor((nowAbs() % TOTAL_PHASES) / 3);
        var flips = 15, i = 0;
        function show(k) { img.src = '/emoji/' + SYMBOL_SVGS[(last + 1 + k) % 16] + '.svg'; }
        function remove() { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }
        function finish() {
            wrap.animate([
                { opacity: 1, transform: 'translateX(-50%)' },
                { opacity: 0, transform: 'translateX(-50%) translateY(12px)' }
            ], { duration: 400, easing: 'ease-in', fill: 'forwards' }).onfinish = remove;
        }
        function flip() {
            if (i >= flips) { setTimeout(finish, 500); return; }
            var t = i / (flips - 1);
            var d = 50 + t * t * 140; // quick at first, slowing to a stop
            card.animate([{ transform: 'rotateX(0deg)' }, { transform: 'rotateX(-90deg)' }],
                { duration: d / 2, easing: 'ease-in' }).onfinish = function () {
                i++;
                show(i);
                card.animate([{ transform: 'rotateX(90deg)' }, { transform: 'rotateX(0deg)' }],
                    { duration: d / 2, easing: 'ease-out' }).onfinish = flip;
            };
        }
        show(0);
        wrap.animate([
            { opacity: 0, transform: 'translateX(-50%) translateY(12px)' },
            { opacity: 1, transform: 'translateX(-50%)' }
        ], { duration: 250, easing: 'ease-out', fill: 'forwards' });
        setTimeout(flip, 250);
    }
    playRolodex();
    window.addEventListener('pageshow', function (e) { if (e.persisted) playRolodex(); });

    document.addEventListener('DOMContentLoaded', function () {

        var toggle = document.getElementById('testModeToggle');
        if (toggle) {
            toggle.addEventListener('click', function () {
                if (testMode) exitTestMode();
                else enterTestMode();
            });
        }

        var prevBtn = document.getElementById('testPrev');
        var nextBtn = document.getElementById('testNext');
        if (prevBtn) prevBtn.addEventListener('click', function () { testNavigate(-1); });
        if (nextBtn) nextBtn.addEventListener('click', function () { testNavigate(1); });

        document.addEventListener('keydown', function (e) {
            if (!testMode) return;
            if (e.key === 'ArrowLeft') { testNavigate(-1); e.preventDefault(); }
            if (e.key === 'ArrowRight') { testNavigate(1); e.preventDefault(); }
            if (e.key === 'Escape') { exitTestMode(); e.preventDefault(); }
        });

        // Focus task
        var focusAdd = document.getElementById('focusAdd');
        var focusInput = document.getElementById('focusInput');
        var focusDisplay = document.getElementById('focusDisplay');
        var focusText = document.getElementById('focusText');
        var focusClear = document.getElementById('focusClear');
        var focusHint = document.getElementById('focusHint');
        var focusHintTimer;

        function showFocusHint() {
            clearTimeout(focusHintTimer);
            focusHint.classList.remove('focus-hint--faded');
            focusHint.style.display = '';
            focusHintTimer = setTimeout(function () {
                focusHint.classList.add('focus-hint--faded');
            }, 1800);
        }

        function hideFocusHint() {
            clearTimeout(focusHintTimer);
            focusHint.classList.remove('focus-hint--faded');
            focusHint.style.display = 'none';
        }

        // Show the focus for the phase being viewed: the current focus, or the
        // one planned for a phase ahead. Leaves an open editor alone.
        refreshFocus = function () {
            if (focusInput.style.display !== 'none') return;
            promotePlanned();
            var saved = getFocusFor(viewedAbs());
            // "add current focus" for now, "add future focus" when looking ahead
            var label = focusAdd.getAttribute(viewAbs === null ? 'data-label-now' : 'data-label-future');
            if (label) focusAdd.textContent = label;
            focusText.textContent = saved;
            focusAdd.style.display = saved ? 'none' : '';
            focusDisplay.style.display = saved ? '' : 'none';
        };

        refreshFocus();

        focusAdd.addEventListener('click', function (e) {
            e.stopPropagation();
            focusAdd.style.display = 'none';
            focusInput.style.display = '';
            showFocusHint();
            focusInput.focus();
        });

        focusInput.addEventListener('click', function (e) {
            e.stopPropagation();
        });

        focusText.addEventListener('click', function (e) {
            e.stopPropagation();
            focusInput.value = focusText.textContent;
            focusDisplay.style.display = 'none';
            focusInput.style.display = '';
            focusInput.focus();
        });

        focusInput.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                var val = focusInput.value.trim();
                hideFocusHint();
                if (val) {
                    focusText.textContent = val;
                    setFocusFor(viewedAbs(), val);
                    focusInput.style.display = 'none';
                    focusInput.value = '';
                    focusDisplay.style.display = '';
                    // Setting the focus for now goes straight to the clock
                    // alone; planning one ahead stays on the page.
                    if (viewAbs === null) fadeToClockOnly();
                } else {
                    focusInput.style.display = 'none';
                    focusAdd.style.display = '';
                }
                e.stopPropagation();
            }
            if (e.key === 'Escape') {
                hideFocusHint();
                focusInput.style.display = 'none';
                focusInput.value = '';
                if (focusText.textContent) {
                    focusDisplay.style.display = '';
                } else {
                    focusAdd.style.display = '';
                }
                e.stopPropagation();
            }
        });

        focusInput.addEventListener('blur', function () {
            if (focusInput.style.display !== 'none') {
                var val = focusInput.value.trim();
                hideFocusHint();
                if (val) {
                    focusText.textContent = val;
                    setFocusFor(viewedAbs(), val);
                    focusInput.value = '';
                    focusInput.style.display = 'none';
                    focusDisplay.style.display = '';
                } else {
                    focusInput.style.display = 'none';
                    if (focusText.textContent) {
                        focusDisplay.style.display = '';
                    } else {
                        focusAdd.style.display = '';
                    }
                }
            }
        });

        focusClear.addEventListener('click', function (e) {
            e.stopPropagation();
            focusText.textContent = '';
            focusDisplay.style.display = 'none';
            focusAdd.style.display = '';
            setFocusFor(viewedAbs(), '');
        });
    });
})();
