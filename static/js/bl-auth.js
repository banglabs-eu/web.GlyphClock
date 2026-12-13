// bl-auth.js — sign in to Bang Labs (Keycloak, auth.bang-labs.eu) from a browser page.
//
// Dependency-free ES module: OIDC authorization code + PKCE against a public
// Keycloak client, for sites with no build step (web.focus) and with one
// (polyglot, finance, mba-toolbox). Copied into each site; the master copy is
// Bang-Labs/infra/keycloak/consumer/bl-auth.js. See ../../KEYCLOAK-MIGRATION.md.
//
//   import { createAuth } from "./bl-auth.js";
//   const auth = createAuth({ clientId: "polyglot" });
//   await auth.init();             // finishes a sign-in redirect, or restores the session
//   auth.user                      // { sub, id, username, email, birthdate } or null
//   auth.login() / auth.signup() / auth.logout()
//   await auth.fetch(url, opts)    // fetch with Authorization: Bearer, refreshed as needed
//   auth.accountUrl                // Keycloak's account console (profile, password, passkeys)
//
// Storage: the refresh token lives in localStorage so a return visit stays
// signed in (it is only as long-lived as the Keycloak session: 14 days idle,
// 30 max). The access token (5 minutes) lives in memory. PKCE verifier and
// state live in sessionStorage for the length of one redirect.
//
// Single sign-on across sites: the first time a page loads in a browser
// session with nobody signed in, init() makes one silent `prompt=none`
// round trip to Keycloak. If the person is signed in on any other Bang Labs
// site they come back signed in here too; if not, they come back unchanged
// and it is not tried again until the next browser session.

const DEFAULT_ISSUER = "https://auth.bang-labs.eu/realms/bang-labs";

function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomString(n = 32) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

async function challengeFor(verifier) {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

function decodeJwt(token) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(part).split("").map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join(""),
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

const store = {
  get(area, key) { try { return window[area].getItem(key); } catch { return null; } },
  set(area, key, v) { try { window[area].setItem(key, v); } catch { /* private mode: in-memory only */ } },
  del(area, key) { try { window[area].removeItem(key); } catch { /* ignore */ } },
};

export function createAuth({
  clientId,
  issuer = DEFAULT_ISSUER,
  redirectUri = null, // default: the page being returned to, minus its query and hash
  scope = "openid profile email",
  silentSso = true,
} = {}) {
  if (!clientId) throw new Error("bl-auth: clientId is required");
  const oidc = `${issuer}/protocol/openid-connect`;
  const K = {
    refresh: `bl-auth:${clientId}:refresh`,
    idToken: `bl-auth:${clientId}:id`,
    pending: `bl-auth:${clientId}:pending`,
    triedSilent: `bl-auth:${clientId}:silent-tried`,
  };

  let accessToken = null;
  let accessExp = 0;
  let refreshing = null;
  const listeners = new Set();

  const auth = {
    user: null,
    accountUrl: `${issuer}/account`,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    init, login, signup, logout, fetch: authedFetch, getAccessToken,
  };

  function setTokens(tok) {
    accessToken = tok.access_token;
    accessExp = Date.now() + (tok.expires_in || 300) * 1000;
    if (tok.refresh_token) store.set("localStorage", K.refresh, tok.refresh_token);
    if (tok.id_token) store.set("localStorage", K.idToken, tok.id_token);
    const c = decodeJwt(tok.id_token || store.get("localStorage", K.idToken) || accessToken) || {};
    const a = decodeJwt(accessToken) || {};
    auth.user = {
      sub: c.sub,
      id: a.bl_uid ?? c.bl_uid ?? null,
      username: c.preferred_username || a.preferred_username,
      email: c.email || null,
      birthdate: c.birthdate || null,
    };
    listeners.forEach((fn) => fn(auth.user));
  }

  function clear() {
    accessToken = null;
    accessExp = 0;
    store.del("localStorage", K.refresh);
    store.del("localStorage", K.idToken);
    const had = auth.user;
    auth.user = null;
    if (had) listeners.forEach((fn) => fn(null));
  }

  async function tokenRequest(params) {
    const res = await fetch(`${oidc}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, ...params }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(body.error_description || body.error || `token endpoint ${res.status}`);
      err.oauthError = body.error;
      err.status = res.status;
      throw err;
    }
    return body;
  }

  function refresh() {
    const rt = store.get("localStorage", K.refresh);
    if (!rt) return Promise.resolve(false);
    if (!refreshing) {
      refreshing = tokenRequest({ grant_type: "refresh_token", refresh_token: rt })
        .then((tok) => { setTokens(tok); return true; })
        .catch((err) => {
          // invalid_grant = session ended (signed out elsewhere, expired, revoked).
          // Anything else (network) keeps the refresh token for the next try.
          if (err.oauthError === "invalid_grant" || err.status === 400 || err.status === 401) clear();
          return false;
        })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function getAccessToken() {
    if (accessToken && Date.now() < accessExp - 30_000) return accessToken;
    return (await refresh()) ? accessToken : null;
  }

  async function redirectToKeycloak(endpoint, extra = {}, returnTo = location.href) {
    const verifier = randomString(48);
    const state = randomString(16);
    // Come back to the page itself, so a router renders the right route
    // straight away; the code exchange must name the same URI.
    const back = new URL(returnTo, location.href);
    const redirect = redirectUri || back.origin + back.pathname;
    store.set("sessionStorage", K.pending, JSON.stringify({ state, verifier, returnTo: back.href, redirect }));
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: "code",
      redirect_uri: redirect,
      scope,
      state,
      code_challenge: await challengeFor(verifier),
      code_challenge_method: "S256",
      ...extra,
    });
    location.assign(`${oidc}/${endpoint}?${params}`);
    return new Promise(() => {}); // the page is leaving
  }

  async function finishRedirect(params) {
    const pending = JSON.parse(store.get("sessionStorage", K.pending) || "null");
    store.del("sessionStorage", K.pending);
    const clean = () => {
      const url = new URL(pending?.returnTo || location.href);
      for (const p of ["code", "state", "session_state", "iss", "error", "error_description"]) url.searchParams.delete(p);
      history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    };
    if (!pending || params.get("state") !== pending.state) { clean(); return; }
    if (params.get("error")) { clean(); return; } // login_required on a silent try, or the user cancelled
    try {
      setTokens(await tokenRequest({
        grant_type: "authorization_code",
        code: params.get("code"),
        redirect_uri: pending.redirect,
        code_verifier: pending.verifier,
      }));
    } catch (err) {
      console.warn("bl-auth: sign-in could not be completed", err);
    }
    clean();
  }

  async function init() {
    const params = new URLSearchParams(location.search);
    if (params.has("state") && (params.has("code") || params.has("error"))) {
      await finishRedirect(params);
    } else {
      await refresh();
    }
    if (!auth.user && silentSso && !store.get("sessionStorage", K.triedSilent)) {
      store.set("sessionStorage", K.triedSilent, "1");
      // Only worth a round trip when a Keycloak session could exist; a
      // never-seen browser pays it once per session.
      return redirectToKeycloak("auth", { prompt: "none" });
    }
    return auth.user;
  }

  function login(returnTo = location.href) {
    return redirectToKeycloak("auth", {}, returnTo);
  }

  function signup(returnTo = location.href) {
    // Keycloak's registration page, same PKCE flow; signs the new user in on return.
    return redirectToKeycloak("registrations", {}, returnTo);
  }

  function logout(returnTo = location.origin + location.pathname) {
    const idToken = store.get("localStorage", K.idToken);
    clear();
    store.set("sessionStorage", K.triedSilent, "1"); // don't silently sign straight back in
    const params = new URLSearchParams({ client_id: clientId, post_logout_redirect_uri: returnTo });
    if (idToken) params.set("id_token_hint", idToken);
    location.assign(`${oidc}/logout?${params}`);
    return new Promise(() => {});
  }

  async function authedFetch(input, init = {}) {
    const send = async (token) => {
      const headers = new Headers(init.headers || {});
      if (token) headers.set("Authorization", `Bearer ${token}`);
      return fetch(input, { ...init, headers });
    };
    let res = await send(await getAccessToken());
    if (res.status === 401 && store.get("localStorage", K.refresh)) {
      accessExp = 0;
      const token = await getAccessToken();
      if (token) res = await send(token);
    }
    return res;
  }

  return auth;
}
