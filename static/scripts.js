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

    // Focus storage: 'glyphclock-plan' maps an absolute phase to the focus set
    // for it, the current half-hour included. A focus belongs to the half-hour
    // it was set for: once that half-hour is over it is dropped, never carried
    // into the next one.
    function loadPlan() {
        try { return JSON.parse(localStorage.getItem('glyphclock-plan')) || {}; } catch (e) { return {}; }
    }
    function savePlan(plan) {
        try {
            if (Object.keys(plan).length) localStorage.setItem('glyphclock-plan', JSON.stringify(plan));
            else localStorage.removeItem('glyphclock-plan');
        } catch (e) {}
    }
    function getFocusFor(abs) {
        return loadPlan()[abs] || '';
    }
    function getCurrentFocus() { return getFocusFor(nowAbs()); }
    // 'glyphclock-plan-stamps' maps a phase to when it was last written here
    // (epoch ms), a cleared one included: js/glyphclock-sync.js sends it with
    // the text, and the newer write wins on the server. A focus with no stamp
    // (set before sync existed) loses to any copy the server already has.
    function loadStamps() {
        try { return JSON.parse(localStorage.getItem('glyphclock-plan-stamps')) || {}; } catch (e) { return {}; }
    }
    function saveStamps(stamps) {
        try {
            if (Object.keys(stamps).length) localStorage.setItem('glyphclock-plan-stamps', JSON.stringify(stamps));
            else localStorage.removeItem('glyphclock-plan-stamps');
        } catch (e) {}
    }
    function storeFocus(abs, val) {
        var plan = loadPlan();
        if ((plan[abs] || '') === (val || '')) return;
        if (val) plan[abs] = val; else delete plan[abs];
        savePlan(plan);
        var stamps = loadStamps();
        stamps[abs] = Date.now();
        saveStamps(stamps);
        window.dispatchEvent(new CustomEvent('glyphclock:plan-edited', { detail: { phase: abs } }));
    }
    function setFocusFor(abs, val) {
        storeFocus(Math.max(abs, nowAbs()), val);
        renderTimeline();
    }
    // Forget every focus whose half-hour has passed.
    function dropPast() {
        var plan = loadPlan(), stamps = loadStamps(), now = nowAbs(), changed = false, stale = false;
        for (var k in plan) {
            if (!(parseInt(k, 10) >= now)) { delete plan[k]; changed = true; }
        }
        for (var j in stamps) {
            if (!(parseInt(j, 10) >= now)) { delete stamps[j]; stale = true; }
        }
        if (changed) savePlan(plan);
        if (stale) saveStamps(stamps);
    }
    // 'glyphclock-focus' (until 2026-12-13) was a current focus with no
    // half-hour, carried forward until replaced: it becomes the focus for now.
    (function migrateCurrentFocus() {
        try {
            var old = localStorage.getItem('glyphclock-focus');
            if (old === null) return;
            localStorage.removeItem('glyphclock-focus');
            var plan = loadPlan(), now = nowAbs();
            if (old && !plan[now]) { plan[now] = old; savePlan(plan); }
        } catch (e) {}
    })();

    // A browsed phase as a local time range, with the weekday when it is not today.
    function absRangeText(abs, phases) {
        var start = new Date(abs * PHASE_MS);
        var end = new Date(start.getTime() + (phases || 1) * PHASE_MS);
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

    function intervalShown() {
        try { return localStorage.getItem('glyphclock-interval') === 'true'; } catch (e) { return false; }
    }

    function toggleInterval() {
        var next = !intervalShown();
        try { localStorage.setItem('glyphclock-interval', next); } catch (e) {}
        renderPhase(testMode ? testPhase : viewedAbs() % TOTAL_PHASES);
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
        dropPast();
        renderTimeline();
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

    // The GlyphClock planner below the clock: the current glyph and the 15
    // after it, one cycle, each with its time range and the focus set for each
    // of its half-hours. Tap a half-hour to write its focus right there.
    // Scrolling gives the glyphs a gentle parallax.
    var timelineRows = [];
    var timelineEditing = false;   // an entry is open: don't rebuild under it
    var timelinePending = false;   // a rebuild was asked for meanwhile
    function renderTimeline() {
        var list = document.getElementById('dayTimeline');
        if (!list) return;
        if (timelineEditing) { timelinePending = true; return; }
        timelinePending = false;
        var now = nowAbs();
        var first = now - (now % TOTAL_PHASES) % 3; // start of the current block
        var plan = loadPlan();
        list.textContent = '';
        timelineRows = [];
        for (var k = 0; k < 16; k++) {
            var start = first + k * 3;
            var block = Math.floor((start % TOTAL_PHASES) / 3);
            var li = document.createElement('li');
            li.className = 'day-row' + (k === 0 ? ' day-row--now' : '');
            var glyph = document.createElement('img');
            glyph.className = 'day-row__glyph';
            glyph.src = '/emoji/' + SYMBOL_SVGS[block] + '.svg';
            glyph.alt = capitalize(ENTRANCE_NAMES[block]);
            glyph.draggable = false;
            var body = document.createElement('div');
            body.className = 'day-row__body';
            var range = document.createElement('div');
            range.className = 'day-row__range';
            range.textContent = absRangeText(start, 3);
            body.appendChild(range);
            for (var n = 0; n < 3; n++) {
                var abs = start + n;
                if (abs < now) continue; // already over
                var text = plan[abs] || '';
                var line = document.createElement('div');
                line.className = 'day-row__phase' + (text ? '' : ' day-row__phase--empty') +
                    (abs === now ? ' day-row__phase--now' : '');
                line.setAttribute('data-abs', abs);
                var dots = document.createElement('span');
                dots.className = 'day-row__dots';
                dots.textContent = ['·', '··', '···'][n];
                line.appendChild(dots);
                var t = document.createElement('button');
                t.type = 'button';
                t.className = 'day-row__text';
                t.textContent = text || '+';
                line.appendChild(t);
                line.title = absRangeText(abs);
                body.appendChild(line);
            }
            li.appendChild(glyph);
            li.appendChild(body);
            list.appendChild(li);
            timelineRows.push({ row: li, glyph: glyph });
        }
        updateParallax();
    }

    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var parallaxQueued = false;
    function updateParallax() {
        parallaxQueued = false;
        if (reduceMotion) return;
        var h = window.innerHeight;
        for (var i = 0; i < timelineRows.length; i++) {
            var r = timelineRows[i].row.getBoundingClientRect();
            if (r.bottom < -100 || r.top > h + 100) continue;
            // -1 at the top of the screen, 0 in the middle, 1 at the bottom
            var d = Math.max(-1.2, Math.min(1.2, (r.top + r.height / 2 - h / 2) / (h / 2)));
            timelineRows[i].glyph.style.transform =
                'translateY(' + (d * -18).toFixed(1) + 'px) scale(' + (1.1 - Math.abs(d) * 0.25).toFixed(3) + ')';
            timelineRows[i].row.style.opacity = (1 - Math.min(1, Math.abs(d)) * 0.45).toFixed(3);
        }
    }
    window.addEventListener('scroll', function () {
        if (!parallaxQueued) { parallaxQueued = true; requestAnimationFrame(updateParallax); }
    }, { passive: true });
    window.addEventListener('resize', updateParallax);

    // Writing a focus straight into the planner: the half-hour's text turns
    // into an input. Enter or leaving it saves (empty clears), Esc cancels.
    function editTimelinePhase(line) {
        var list = document.getElementById('dayTimeline');
        var abs = parseInt(line.getAttribute('data-abs'), 10);
        var t = line.querySelector('.day-row__text');
        if (!t || timelineEditing) return;
        timelineEditing = true;
        var input = document.createElement('input');
        input.type = 'text';
        input.className = 'day-row__input';
        input.value = getFocusFor(abs);
        input.placeholder = list.getAttribute(abs <= nowAbs() ? 'data-label-now' : 'data-label-future') || '';
        input.setAttribute('aria-label', absRangeText(abs));
        line.replaceChild(input, t);
        line.classList.add('day-row__phase--editing');
        input.focus();
        var done = false;
        // Put the line back in place rather than rebuilding the list, so a
        // click that moved focus to another half-hour still lands on it.
        function finish(save) {
            if (done) return;
            done = true;
            var val = save ? input.value.trim() : getFocusFor(abs);
            // A half-hour that ended while typing is gone: nothing to save.
            if (save && abs >= nowAbs()) { storeFocus(abs, val); refreshFocus(); }
            t.textContent = val || '+';
            line.classList.toggle('day-row__phase--empty', !val);
            line.classList.remove('day-row__phase--editing');
            line.replaceChild(t, input);
            timelineEditing = false;
            if (timelinePending || abs < nowAbs()) renderTimeline();
        }
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); finish(true); t.focus(); }
            else if (e.key === 'Escape') { e.stopPropagation(); finish(false); t.focus(); }
        });
        input.addEventListener('blur', function () { finish(true); });
    }
    var dayTimeline = document.getElementById('dayTimeline');
    if (dayTimeline) {
        dayTimeline.addEventListener('click', function (e) {
            if (e.target.closest('.day-row__input')) return;
            var line = e.target.closest('.day-row__phase');
            if (line) editTimelinePhase(line);
        });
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

    startTime();

    // Intro carousel: when the page opens, the clock is hidden and a row of
    // glyphs just under it scrolls from the first glyph through all 16, then
    // back to the current one, which grows up into the clock's place and
    // becomes the clock. Replays when the page is reopened from the
    // back/forward cache too.
    var ITEM_W = 56; // must match .glyph-carousel__item
    var MAIN_GLYPH = 200; // must match .glyph-item img
    function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
    function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
    function playCarousel() {
        var clock = document.getElementById('currentTime');
        var stage = document.querySelector('.clock-stage');
        var aboutClock = document.querySelector('.about-clock');
        if (!clock || !stage || !aboutClock) return; // home page only
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var old = document.querySelector('.glyph-carousel');
        if (old) old.parentNode.removeChild(old);

        aboutClock.classList.add('intro');
        // Whatever happens, never leave the clock hidden.
        var safety = setTimeout(function () { aboutClock.classList.remove('intro'); }, 6000);

        var wrap = document.createElement('div');
        wrap.className = 'glyph-carousel';
        wrap.setAttribute('aria-hidden', 'true');
        var track = document.createElement('div');
        track.className = 'glyph-carousel__track';
        var items = [];
        for (var k = 0; k < 16; k++) {
            var it = document.createElement('span');
            it.className = 'glyph-carousel__item';
            var img = document.createElement('img');
            img.alt = '';
            img.draggable = false;
            img.src = '/emoji/' + SYMBOL_SVGS[k] + '.svg';
            it.appendChild(img);
            track.appendChild(it);
            items.push(it);
        }
        wrap.appendChild(track);
        stage.appendChild(wrap);

        var width = wrap.clientWidth;
        var current = Math.floor((nowAbs() % TOTAL_PHASES) / 3);
        var legs = [
            { from: 0, to: 15, ms: 1500, ease: easeInOut },
            { from: 15, to: current, ms: 400 + 45 * (15 - current), ease: easeOut }
        ];
        var leg = 0, t0 = null;

        function place(pos) {
            track.style.transform = 'translateX(' + (width / 2 - (pos + 0.5) * ITEM_W) + 'px)';
            for (var i = 0; i < items.length; i++) {
                var d = Math.min(Math.abs(i - pos), 3);
                items[i].style.transform = 'scale(' + (1.5 - d * 0.25) + ')';
                items[i].style.opacity = String(1 - d * 0.25);
            }
        }
        function frame(ts) {
            if (t0 === null) t0 = ts;
            var L = legs[leg];
            var t = Math.min(1, (ts - t0) / L.ms);
            place(L.from + (L.to - L.from) * L.ease(t));
            if (t < 1) { requestAnimationFrame(frame); return; }
            leg++;
            t0 = null;
            if (leg < legs.length) { setTimeout(function () { requestAnimationFrame(frame); }, 150); return; }
            setTimeout(grow, 250);
        }
        // The current glyph leaves the row and grows into the clock. In the
        // second or third phase it then splits into 2 or 3 copies that glide
        // to the clock's own places for them (read from the hidden clock, so
        // the hand-over to the real clock is seamless).
        function grow() {
            var src = items[current].querySelector('img');
            var r = src.getBoundingClientRect();
            var c = clock.getBoundingClientRect();
            var count = (nowAbs() % TOTAL_PHASES) % 3 + 1;
            var centre = {
                left: c.left + c.width / 2 - MAIN_GLYPH / 2,
                top: c.top + c.height / 2 - MAIN_GLYPH / 2,
                width: MAIN_GLYPH
            };
            var slots = clock.querySelectorAll('.glyph-item img');
            function tf(rect) {
                return 'translate(' + (rect.left - r.left) + 'px, ' + (rect.top - r.top) + 'px) scale(' +
                    (rect.width / r.width) + ')';
            }
            src.style.visibility = 'hidden';
            wrap.classList.add('glyph-carousel--out');

            var flies = [];
            for (var n = 0; n < count; n++) {
                var fly = document.createElement('img');
                fly.src = src.src;
                fly.alt = '';
                fly.className = 'glyph-carousel__fly';
                fly.style.left = r.left + 'px';
                fly.style.top = r.top + 'px';
                fly.style.width = r.width + 'px';
                fly.style.height = r.height + 'px';
                document.body.appendChild(fly);
                flies.push(fly);
            }
            var finished = false;
            function done() {
                if (finished) return;
                finished = true;
                clearTimeout(safety);
                aboutClock.classList.remove('intro');
                if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
                flies.forEach(function (f) { f.style.opacity = '0'; });
                setTimeout(function () {
                    flies.forEach(function (f) { if (f.parentNode) f.parentNode.removeChild(f); });
                }, 400);
            }
            if (!flies[0].animate) { done(); return; }
            var ease = 'cubic-bezier(0.4, 0, 0.2, 1)';
            flies.forEach(function (fly, n) {
                var frames;
                if (count === 1) {
                    frames = [{ transform: tf(r), easing: ease }, { transform: tf(centre) }];
                } else {
                    var slot = slots[n] ? slots[n].getBoundingClientRect() : centre;
                    frames = [
                        { transform: tf(r), easing: ease, offset: 0 },
                        { transform: tf(centre), offset: 0.5 },
                        { transform: tf(centre), easing: ease, offset: 0.6 },
                        { transform: tf(slot), offset: 1 }
                    ];
                }
                var anim = fly.animate(frames, {
                    duration: count === 1 ? 650 : 1250,
                    fill: 'forwards'
                });
                if (n === 0) anim.onfinish = done;
            });
        }

        place(0);
        requestAnimationFrame(function () { wrap.classList.add('glyph-carousel--in'); });
        requestAnimationFrame(frame);
    }
    playCarousel();
    window.addEventListener('pageshow', function (e) { if (e.persisted) playCarousel(); });

    document.addEventListener('DOMContentLoaded', function () {

        // Test mode (step through all 48 phases) opens with ?test in the URL;
        // it used to be the robot in the glyph strip, removed 2026-12-10.
        if (/[?&]test\b/.test(location.search) && document.getElementById('currentTime')) enterTestMode();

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
        // Only the home page has the clock's focus area (the planner page has
        // the list alone): without it refreshFocus stays a no-op.
        if (!focusAdd || !focusInput || !focusDisplay || !focusText || !focusClear || !focusHint) return;

        function showFocusHint() {
            clearTimeout(focusHintTimer);
            // "What are you focusing on?" for now, "What will you focus on?" ahead
            var hint = focusHint.getAttribute(viewAbs === null ? 'data-label-now' : 'data-label-future');
            if (hint) focusHint.textContent = hint;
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
            dropPast();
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

    // The plan changed under this page: js/glyphclock-sync.js brought in what
    // another device wrote, or another tab of this site wrote to it.
    function planChangedElsewhere() { renderTimeline(); refreshFocus(); }
    window.addEventListener('glyphclock:plan-synced', planChangedElsewhere);
    window.addEventListener('storage', function (e) {
        if (e.key === 'glyphclock-plan' || e.key === null) planChangedElsewhere();
    });
})();
