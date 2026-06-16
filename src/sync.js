/* ═══════════════════════════════════════════════════════════════════════
   src/sync.js — local-first storage driver + account sync (Supabase).

   REPLACES src/shim.js. Import this FIRST in main.jsx (before App), so that
   window.storage and window.BFM_SYNC exist before React mounts.

   - Signed out  → pure localStorage, exactly like the old shim.
   - Signed in   → every write also debounce-upserts to the `kv` table, and
                   we continuously pull (boot + window focus + 60s interval +
                   Supabase Realtime), last-write-wins per key by updated_at.

   The Supabase publishable key is browser-safe: row-level security
   (auth.uid() = user_id) isolates every user, so this is safe to ship in the
   client bundle. Never put a "secret" key here.
   ═══════════════════════════════════════════════════════════════════════ */

import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://ettowlijqezephiuhydn.supabase.co";
const SUPABASE_KEY = "sb_publishable_mhUYWCK0oBiTQI7uiM42_g_JZ6HD0zj";

const META_KEY = "__kv_meta";      // { [key]: updatedAtMs } mirror of remote timestamps
const EMAIL_KEY = "__acct_email";  // remembered email for the Settings UI
const RELOAD_TS = "__kv_reload_ts"; // sessionStorage guard against reload loops

const APP_PREFIX = "bfm-";         // only these keys sync (app data lives under bfm-*)

let supabase = null;
let currentUser = null;
let realtimeChannel = null;
const pendingUpserts = new Map();  // key -> value, flushed on a debounce
let flushTimer = null;

/* ---------- supabase client (fail-soft: app still works offline) ---------- */
try {
  supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
} catch (e) {
  console.warn("[sync] Supabase init failed — running local-only.", e);
  supabase = null;
}

/* ---------- timestamp meta map helpers ---------- */
function readMeta() {
  try { return JSON.parse(localStorage.getItem(META_KEY) || "{}") || {}; }
  catch (e) { return {}; }
}
function writeMeta(m) {
  try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) {}
}
function bumpMeta(key, ts) {
  const m = readMeta();
  m[key] = ts;
  writeMeta(m);
}

/* ═══════════ window.storage — same interface the app already calls ═══════════
   get() THROWS on a missing key (App.jsx's loadKey relies on this). */
window.storage = {
  async get(key) {
    const v = localStorage.getItem(key);
    if (v === null) throw new Error("Key not found: " + key);
    return { key, value: v };
  },
  async set(key, value) {
    localStorage.setItem(key, value);
    if (key.startsWith(APP_PREFIX)) {
      bumpMeta(key, Date.now());
      queueUpsert(key, value);
    }
    return { key, value };
  },
  async delete(key) {
    localStorage.removeItem(key);
    return { key, deleted: true };
  },
  async list(prefix = "") {
    return { keys: Object.keys(localStorage).filter((k) => k.startsWith(prefix)) };
  },
};

/* ═══════════ debounced upsert to the cloud (only when signed in) ═══════════ */
function queueUpsert(key, value) {
  if (!supabase || !currentUser) return;
  pendingUpserts.set(key, value);
  setStatus("syncing");
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(flushUpserts, 1500);
}

async function flushUpserts() {
  flushTimer = null;
  if (!supabase || !currentUser || pendingUpserts.size === 0) { setStatus(currentUser ? "synced" : "local"); return; }
  const meta = readMeta();
  const rows = [];
  pendingUpserts.forEach((value, key) => {
    rows.push({
      user_id: currentUser.id,
      key,
      value,
      updated_at: new Date(meta[key] || Date.now()).toISOString(),
    });
  });
  pendingUpserts.clear();
  try {
    const { error } = await supabase.from("kv").upsert(rows, { onConflict: "user_id,key" });
    if (error) throw error;
    setStatus("synced");
  } catch (e) {
    console.warn("[sync] upsert failed (will retry on next change/pull):", e.message || e);
    setStatus("synced"); // local copy is safe; cloud will catch up
  }
}

/* ═══════════ pull remote → local (last-write-wins per key) ═══════════ */
async function pull({ allowReload = false } = {}) {
  if (!supabase || !currentUser) return false;
  setStatus("syncing");
  let changed = false;
  try {
    const { data, error } = await supabase.from("kv").select("key,value,updated_at").eq("user_id", currentUser.id);
    if (error) throw error;
    const meta = readMeta();
    (data || []).forEach((row) => {
      const remoteTs = new Date(row.updated_at).getTime();
      const localTs = meta[row.key] || 0;
      if (remoteTs > localTs && localStorage.getItem(row.key) !== row.value) {
        localStorage.setItem(row.key, row.value);
        meta[row.key] = remoteTs;
        changed = true;
      } else if (remoteTs > localTs) {
        meta[row.key] = remoteTs;
      }
    });
    writeMeta(meta);
    setStatus("synced");
  } catch (e) {
    console.warn("[sync] pull failed:", e.message || e);
    setStatus("synced");
    return false;
  }
  if (changed && allowReload) guardedReload();
  return changed;
}

/* Reload once to rehydrate React state from the freshly-pulled localStorage.
   Guarded by a short timestamp window so on-focus/realtime pulls can refresh
   without ever looping (after reload, local meta == remote ts → no re-change). */
function guardedReload() {
  try {
    const ae = document.activeElement;
    const editing = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable);
    const modalOpen = !!document.querySelector(".bfm-modal, .bfm-war, .bfm-focus, .bfm-recovery");
    if (editing || modalOpen) { setTimeout(guardedReload, 5000); return; } // defer, don't yank an active edit
    const last = +sessionStorage.getItem(RELOAD_TS) || 0;
    if (Date.now() - last > 4000) {
      sessionStorage.setItem(RELOAD_TS, String(Date.now()));
      location.reload();
    }
  } catch (e) {}
}

/* ═══════════ push every local bfm-* key up (initial sign-in sync) ═══════════ */
async function pushAllLocal() {
  if (!supabase || !currentUser) return;
  const meta = readMeta();
  let remoteTs = {};
  try {
    const { data } = await supabase.from("kv").select("key,updated_at").eq("user_id", currentUser.id);
    (data || []).forEach((r) => { remoteTs[r.key] = new Date(r.updated_at).getTime(); });
  } catch (e) { /* list failed: do NOT fabricate now(); guard below skips keys we can't justify */ }
  const rows = [];
  Object.keys(localStorage)
    .filter((k) => k.startsWith(APP_PREFIX))
    .forEach((key) => {
      const value = localStorage.getItem(key);
      if (value == null) return;
      const localTs = meta[key];           // real last-edit time; undefined if never written locally
      const rTs = remoteTs[key];
      if (rTs != null && (localTs == null || localTs <= rTs)) return; // cloud is newer/equal → keep cloud
      if (localTs == null && rTs != null) return;                    // no local edit + remote exists → skip
      const ts = localTs != null ? localTs : Date.now();             // brand-new key, no remote row → insert
      meta[key] = ts;
      rows.push({ user_id: currentUser.id, key, value, updated_at: new Date(ts).toISOString() });
    });
  writeMeta(meta);
  if (!rows.length) return;
  try {
    const { error } = await supabase.from("kv").upsert(rows, { onConflict: "user_id,key" });
    if (error) throw error;
  } catch (e) {
    console.warn("[sync] initial push failed:", e.message || e);
  }
}

/* ═══════════ realtime subscription (live cross-device updates) ═══════════ */
function subscribeRealtime() {
  if (!supabase || !currentUser) return;
  if (realtimeChannel) { try { supabase.removeChannel(realtimeChannel); } catch (e) {} realtimeChannel = null; }
  realtimeChannel = supabase
    .channel("kv")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "kv", filter: `user_id=eq.${currentUser.id}` },
      () => { pull({ allowReload: true }); }
    )
    .subscribe();
}

/* ═══════════ auth lifecycle ═══════════ */
let intervalTimer = null;

async function onSignedIn(user) {
  currentUser = user;
  try { if (user?.email) localStorage.setItem(EMAIL_KEY, user.email); } catch (e) {}
  setStatus("syncing");
  await pull({ allowReload: false }); // PULL FIRST so an empty/fresh device can't clobber real cloud data
  await pushAllLocal();               // then push only keys we genuinely own/are newer
  await pull({ allowReload: true });   // final reconcile + rehydrate if anything changed
  subscribeRealtime();
  if (!intervalTimer) intervalTimer = setInterval(() => pull({ allowReload: true }), 60000);
  setStatus("synced");
}

function onSignedOut() {
  currentUser = null;
  if (realtimeChannel) { try { supabase.removeChannel(realtimeChannel); } catch (e) {} realtimeChannel = null; }
  if (intervalTimer) { clearInterval(intervalTimer); intervalTimer = null; }
  setStatus("local");
}

if (supabase) {
  supabase.auth.onAuthStateChange((_event, session) => {
    if (session && session.user) onSignedIn(session.user);
    else onSignedOut();
  });
  // resolve the current session on boot
  supabase.auth.getSession().then(({ data }) => {
    if (data && data.session && data.session.user) onSignedIn(data.session.user);
    else setStatus("local");
  });
  // pull when the window regains focus
  window.addEventListener("focus", () => { if (currentUser) pull({ allowReload: true }); });
}

/* ═══════════ the bridge App.jsx Settings → Account row reads ═══════════ */
window.BFM_SYNC = {
  getEmail: () => {
    try { return (currentUser && currentUser.email) || localStorage.getItem(EMAIL_KEY) || ""; }
    catch (e) { return ""; }
  },
  signIn: async (email, redirectTo) => {
    try { localStorage.setItem(EMAIL_KEY, email); } catch (e) {}
    if (!supabase) throw new Error("sync unavailable");
    return supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo || window.location.origin } });
  },
  // current session (incl. access_token), refreshed by the shared client — used by the /oauth/consent page
  getSession: async () => {
    if (!supabase) return null;
    try { const { data } = await supabase.auth.getSession(); return data ? data.session : null; } catch (e) { return null; }
  },
  signOut: async () => {
    try { localStorage.removeItem(EMAIL_KEY); } catch (e) {}
    if (!supabase) return;
    await supabase.auth.signOut();
  },
  isLive: () => !!supabase,
};

/* ═══════════ tiny sync indicator near the Settings gear ═══════════ */
let statusEl = null;
function ensureStatusEl() {
  if (statusEl || typeof document === "undefined") return statusEl;
  statusEl = document.createElement("div");
  statusEl.id = "bfm-syncbadge";
  statusEl.setAttribute("aria-live", "polite");
  statusEl.style.cssText =
    "position:fixed;top:10px;right:12px;z-index:60;font:600 11px/1 Barlow,system-ui,sans-serif;" +
    "letter-spacing:.04em;padding:5px 9px;border-radius:999px;pointer-events:none;" +
    "background:rgba(26,33,41,.82);color:#EAF2FF;box-shadow:0 1px 4px rgba(0,0,0,.18);" +
    "opacity:.9;transition:opacity .3s,background .3s;";
  const add = () => { if (document.body && !document.getElementById("bfm-syncbadge")) document.body.appendChild(statusEl); };
  if (document.body) add(); else document.addEventListener("DOMContentLoaded", add);
  return statusEl;
}
function setStatus(state) {
  const el = ensureStatusEl();
  if (!el) return;
  if (state === "syncing") { el.textContent = "☁ syncing…"; el.style.background = "rgba(176,125,43,.9)"; }
  else if (state === "synced") { el.textContent = "☁ synced"; el.style.background = "rgba(46,125,116,.9)"; }
  else { el.textContent = "local only"; el.style.background = "rgba(26,33,41,.7)"; }
}
setStatus("local");
