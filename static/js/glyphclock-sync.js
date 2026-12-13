// glyphclock-sync.js — keep the GlyphClock planner in step across devices.
//
// Signed out, nothing here touches the network: the plan lives in this
// browser (localStorage, written by scripts.js) and that is all. Signed in
// with a Bang Labs account (Keycloak, through bl-auth.js, client
// "glyphclock"), the plan is exchanged with backend.toolkit's
// POST /glyphclock/plan/sync, which the Chrome and Firefox extensions and the
// iPhone app use too.
//
// Local state, both written by scripts.js as well:
//   glyphclock-plan         {phase: text}   phase = floor(epoch ms / 30 min)
//   glyphclock-plan-stamps  {phase: ms}     when this browser last wrote it
//
// Each sync sends every phase from now on, with its stamp (0 when it has
// none, so a focus from before sync loses to any copy the server holds) and
// "" for a cleared one. The server keeps the newer write per phase and
// answers with the whole plan, which is applied here, except for a phase
// written while the request was out: that one goes in the next sync.

import { createAuth } from "./bl-auth.js";

const params = new URLSearchParams(location.search);
const API = params.get("api") || "https://toolkit.bang-labs.eu";
const PLAN = "glyphclock-plan";
const STAMPS = "glyphclock-plan-stamps";
const PHASE_MS = 30 * 60000;
const AHEAD = 47; // the planner reaches one cycle ahead
const MAX_TEXT = 500;
const EVERY_MS = 60000;

// No silent single-sign-on bounce: most visitors only want the clock, and
// none of them should be sent to auth.bang-labs.eu and back to see it.
const auth = createAuth({ clientId: "glyphclock", silentSso: false });

const nowAbs = () => Math.floor(Date.now() / PHASE_MS);

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}
function write(key, value) {
  try {
    if (Object.keys(value).length) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch { /* private window: this sync is lost, the next one repeats it */ }
}

let state = "idle"; // idle | syncing | ok | error
let timer = null;
let running = false;
let again = false;

function schedule(ms = 800) {
  clearTimeout(timer);
  timer = setTimeout(sync, ms);
}

async function sync() {
  if (!auth.user) return;
  if (running) { again = true; return; }
  running = true;
  try {
    const plan = read(PLAN);
    const stamps = read(STAMPS);
    const now = nowAbs();
    const sent = {};
    const entries = [];
    for (const key of new Set([...Object.keys(plan), ...Object.keys(stamps)])) {
      const phase = Number(key);
      if (!Number.isInteger(phase) || phase < now || phase > now + AHEAD) continue;
      sent[key] = stamps[key] || 0;
      entries.push({
        phase,
        text: String(plan[key] || "").slice(0, MAX_TEXT),
        updated_at: new Date(sent[key]).toISOString(),
      });
    }
    const res = await auth.fetch(`${API}/glyphclock/plan/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries, device: "web" }),
    });
    if (res.status === 401 && !auth.user) { render(); return; } // the session ended
    if (!res.ok) throw new Error(`sync ${res.status}`);
    apply((await res.json()).entries || [], sent);
    state = "ok";
  } catch (err) {
    console.warn("glyphclock: sync failed, will try again", err);
    state = "error";
  } finally {
    running = false;
    render();
    if (again) { again = false; schedule(0); }
  }
}

function apply(entries, sent) {
  const plan = read(PLAN);
  const stamps = read(STAMPS);
  const now = nowAbs();
  let changed = false;
  for (const e of entries) {
    const key = String(e.phase);
    if (e.phase < now) continue;
    // Written here while the request was out: keep it, send it next time.
    if ((stamps[key] || 0) !== (key in sent ? sent[key] : 0)) { again = true; continue; }
    const text = e.text || "";
    if ((plan[key] || "") !== text) {
      if (text) plan[key] = text; else delete plan[key];
      changed = true;
    }
    stamps[key] = Date.parse(e.updated_at) || 0;
  }
  write(PLAN, plan);
  write(STAMPS, stamps);
  if (changed) window.dispatchEvent(new CustomEvent("glyphclock:plan-synced"));
}

// The planner page's line under the list: sign in, or who it syncs as.
const box = document.getElementById("planSync");

function render() {
  if (!box) return;
  const label = (name) => box.getAttribute(`data-${name}`) || "";
  const text = document.createElement("p");
  text.className = "plan-sync__text";
  const button = document.createElement("button");
  button.type = "button";
  if (auth.user) {
    text.textContent = state === "error"
      ? label("error")
      : label("signed-in").replace("%s", auth.user.username || auth.user.email || "");
    button.className = "plan-sync__link";
    button.textContent = label("signout");
    button.addEventListener("click", () => auth.logout(location.href));
  } else {
    text.textContent = label("intro");
    button.className = "plan-sync__button";
    button.textContent = label("signin");
    button.addEventListener("click", () => auth.login());
  }
  box.replaceChildren(text, button);
  box.classList.toggle("plan-sync--error", !!auth.user && state === "error");
  box.hidden = false;
}

window.addEventListener("glyphclock:plan-edited", () => schedule());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") schedule(0);
});
setInterval(() => {
  if (document.visibilityState === "visible") sync();
}, EVERY_MS);

auth.onChange(() => render());
auth.init().then(() => {
  render();
  if (auth.user) sync();
});
