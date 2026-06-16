import React, { useState, useEffect, useRef, useMemo } from "react";

/* ═══════════════ constants ═══════════════ */

const SIGNAL = "#D64516";
const INK = "#1A2129";
const FIELD = "#F1F3EF";
const LINE = "#D9DED8";
const WIZ = "#5B3FA8";

const FRONT_COLORS = ["#3D5A80", "#5F7A4E", "#B07D2B", "#5C6672", "#4A4E8C", "#7D4E6E", "#2E7D74", "#8C5A3C"];
const SKEY = { fronts: "bfm-fronts", items: "bfm-items", chats: "bfm-brainstorms", prefs: "bfm-prefs", gcal: "bfm-gcal" };

let _uidSeq = 0; // dbg-13: module-scope monotonic counter so synchronous bulk creates (shared Date.now()) never collide
const uid = () => Date.now().toString(36) + (_uidSeq++).toString(36) + Math.random().toString(36).slice(2, 7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const addDaysStr = (s, n) => {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
};
/* next due date for a recurring task; null for none/unknown. Monthly CLAMPs to last valid day.
   S2: optional anchorDay preserves the original day-of-month so a short month (Feb) does NOT
   permanently shrink the recurrence (Jan31 -> Feb28 -> Mar31 -> Apr30 ...). Falls back to
   fromStr's own day when no anchor is given (backward compatible). Result is always strictly
   after fromStr. */
export const nextRecurDue = (fromStr, recurrence, anchorDay) => {
  if (!fromStr) return null;
  if (recurrence === "daily") return addDaysStr(fromStr, 1);
  if (recurrence === "weekly") return addDaysStr(fromStr, 7);
  if (recurrence === "weekdays") {
    let s = addDaysStr(fromStr, 1);
    while (true) {
      const [y, m, d] = s.split("-").map(Number);
      const dow = new Date(y, m - 1, d).getDay();
      if (dow !== 0 && dow !== 6) return s;
      s = addDaysStr(s, 1);
    }
  }
  if (recurrence === "monthly") {
    const [y, m, d] = fromStr.split("-").map(Number);
    const anchor = anchorDay && anchorDay >= 1 && anchorDay <= 31 ? anchorDay : d;
    const fmt = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    // Clamp the ANCHOR day (not the prior month's clamped day) into the next month.
    const stepMonth = (yy, mm) => {
      const lastDay = new Date(yy, mm + 1, 0).getDate(); // last day of the target month (mm is 0-based)
      return new Date(yy, mm, Math.min(anchor, lastDay));
    };
    let dt = stepMonth(y, m); // m here is 0-based-next (fromStr month is m-1, so +1 month is index m)
    // Strictly-future guard: keep advancing whole months until past fromStr.
    let guard = 0;
    while (fmt(dt) <= fromStr && guard++ < 24) dt = stepMonth(dt.getFullYear(), dt.getMonth() + 1);
    return fmt(dt);
  }
  return null;
};
const fmtDate = (s, opts = { month: "short", day: "numeric" }) => {
  if (!s) return "";
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", opts);
};
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
const fmtClock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const DEP_RE = /block|depend|before|after|wait/i;

/* ═══════════════ due-date natural language (prod-1) ═══════════════ */
// Pure, no module state. Builds dates via the [y,m,d] split convention (no TZ drift).
const _WD = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const _WD_ABBR = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const parseDue = (raw, base = todayStr()) => {
  if (raw == null) return null;
  let s = String(raw).trim().toLowerCase();
  if (!s) return null;
  // ISO passthrough
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // today / eod / tonight
  if (/^(today|eod|tonight|end of day)$/.test(s)) return base;
  // tomorrow / tmrw
  if (/^(tomorrow|tmrw|tmw)$/.test(s)) return addDaysStr(base, 1);
  // next week / next month
  if (/^next week$/.test(s)) return addDaysStr(base, 7);
  if (/^next month$/.test(s)) {
    const [y, m, d] = base.split("-").map(Number);
    const dt = new Date(y, m - 1 + 1, d);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }
  // in N days / Nd
  let mDays = s.match(/^in\s+(\d+)\s*(?:days?|d)$/) || s.match(/^(\d+)\s*d$/);
  if (mDays) return addDaysStr(base, parseInt(mDays[1], 10));
  // weekday (optionally prefixed by "next")
  const mWd = s.match(/^(next\s+)?([a-z]{3,})$/);
  if (mWd) {
    const wantNext = !!mWd[1];
    const word = mWd[2];
    let idx = _WD.indexOf(word);
    if (idx < 0) idx = _WD_ABBR.indexOf(word.slice(0, 3));
    if (idx >= 0) {
      const [y, m, d] = base.split("-").map(Number);
      const baseDow = new Date(y, m - 1, d).getDay();
      let delta = (idx - baseDow + 7) % 7;
      if (delta === 0) delta = 7; // strictly after today
      if (wantNext) delta += 7;
      return addDaysStr(base, delta);
    }
  }
  return null;
};
const stripDuePhrase = (text) => {
  const t = String(text == null ? "" : text);
  // Match a trailing/inline due phrase; strip it from the title and return the resolved due.
  const phrase = /\b(today|eod|tonight|tomorrow|tmrw|tmw|next\s+week|next\s+month|next\s+(?:sun|mon|tue|wed|thu|fri|sat)\w*|in\s+\d+\s*days?|\d+\s*d|(?:sun|mon|tue|wed|thu|fri|sat)\w*)\b/i;
  // Prefer an explicit "by <when>" / "due <when>" suffix first.
  const byMatch = t.match(/\b(?:by|due|on)\s+(.+?)\s*$/i);
  if (byMatch) {
    const due = parseDue(byMatch[1]);
    if (due) return { text: t.slice(0, byMatch.index).trim(), due };
  }
  // Only strip a BARE date/weekday phrase when it is the trailing token(s) of the title,
  // so legitimate inline words ('Ship Friday update', 'Monitor dashboard') are NOT mangled.
  const trailing = /\s+(today|eod|tonight|tomorrow|tmrw|tmw|next\s+week|next\s+month|next\s+(?:sun|mon|tue|wed|thu|fri|sat)\w*|in\s+\d+\s*days?|\d+\s*d|(?:sun|mon|tue|wed|thu|fri|sat)\w*)\s*$/i;
  const tm = t.match(trailing);
  if (tm) {
    const due = parseDue(tm[1]);
    if (due) return { text: t.slice(0, tm.index).trim(), due };
  }
  return { text: t.trim(), due: null };
};

/* ═══════════════ creatures ═══════════════ */

const CREATURES = {
  goblin: { e: "👺", name: "Sir Forge", title: "Knight of the Hunt", lines: ["Ship the ugly version NOW — iterate under fire.", "A lead list rots in two weeks. Strike while it's warm.", "Scrape, verify, send — in that order. Skip verify and your domain burns."] },
  owl: { e: "🦉", name: "Sage-Knight Lumen", title: "scholar of the realm", lines: ["Cite it or it didn't happen.", "Block 25 focused minutes — the realm's deepest magic.", "Deadlines slip silently. Check the syllabus TODAY."] },
  knight: { e: "🛡️", name: "Sir Herald", title: "Knight of Banners", lines: ["One warm intro outranks fifty cold letters.", "Follow up within 48 hours or the bridge cools.", "Give value FIRST. The network repays with interest."] },
  merchant: { e: "🪙", name: "Sir Aurum", title: "Knight of Riches", lines: ["Stack the value until YES is the obvious answer.", "Fortunes live in the follow-up. Send it.", "Price the OUTCOME, not the hours.", "WARNING: cold sender domains need warming — blast too early and you rot in spam for a season."] },
  dragon: { e: "🐉", name: "Sir Pyre", title: "Dragon-Knight", lines: ["Wake me for BIG wins only.", "Burn the busywork. Hoard the wins."] },
  golem: { e: "🗿", name: "Sir Bastion", title: "Steward-Knight", lines: ["Big task? Break. Into. Pieces.", "Ops debt compounds — pay it weekly or it raids you monthly.", "Slow is smooth. Smooth is fast."] },
  fox: { e: "🦊", name: "Dame Lyra", title: "the Artist-Knight", lines: ["Honor the artist's hand — AI runs the ops, NEVER the art.", "Personalize the first line. Always works.", "WARNING: an unaudited email list is a minefield — audit before any send."] },
  cat: { e: "🐈‍⬛", name: "Dame Quill", title: "Knight of the Town Crier", lines: ["Post the lesson, not the highlight reel.", "Consistency beats virality. Mrow.", "One pillar post → five cuts. Work smart."] },
};
const CREATURE_KEYS = Object.keys(CREATURES);
// r4: a front's knight can be renamed / re-personalized (f.knightName, f.knightPersona) via the
// wizard ("set_knight" action) or the manual fields in Manage Fronts. These helpers resolve the
// effective name/title/persona, falling back to the archetype so legacy fronts are unchanged.
const knightNameOf = (f) => (f && f.knightName && String(f.knightName).trim()) || (CREATURES[f && f.creature] || {}).name || "Knight";
const knightTitleOf = (f) => (CREATURES[f && f.creature] || {}).title || "Knight";
const knightPersonaOf = (f) => (f && f.knightPersona && String(f.knightPersona).trim()) || "";
/* knight-pun: deterministic themed pun-name generator. Every manually/AI-created front's
   knight gets a name that is a PLAY ON WORDS on the front's name/theme (e.g. "Lead Scraper"
   -> "Sir Scrape-a-lot"). Pure + deterministic (stable char-code hash, NO Math.random) so the
   SAME front always yields the SAME name and the harness stays reproducible. Falls back to the
   archetype name when no usable token exists; knightNameOf still prefers an explicit knightName,
   so user edits / set_knight overrides win and legacy fronts are untouched. */
const PUN_STOP = new Set(["the", "a", "an", "of", "and", "or", "for", "to", "my", "our", "your", "new", "front", "battle", "battlefront", "project", "work", "stuff", "things", "list"]);
function punKnightName(frontName, creatureKey) {
  const fallback = (CREATURES[creatureKey] || {}).name || "Knight";
  const raw = String(frontName || "").toLowerCase().replace(/'s\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  if (!raw) return fallback;
  const tokens = raw.split(" ").filter((w) => w.length >= 3 && !PUN_STOP.has(w));
  if (!tokens.length) return fallback;
  // pick the most "nameable" token: longest, ties broken by earliest — deterministic.
  let word = tokens[0];
  for (const w of tokens) if (w.length > word.length) word = w;
  const Cap = word.charAt(0).toUpperCase() + word.slice(1);
  // stable hash over the WHOLE front name so the choice is reproducible per front.
  let h = 0;
  for (let i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) >>> 0;
  // domain puns take priority when a known theme token is present (still deterministic).
  const DOMAIN = [
    [/lead|prospect|scrap/, [`Sir Scrape-a-lot`, `Dame Lead-the-Way`, `Sir Prospero`]],
    [/sale|revenue|deal|client|customer/, [`Sir Close-a-lot`, `Dame Dealwell`, `Sir Quota`]],
    [/email|mail|outreach|cold/, [`Sir Send-a-lot`, `Dame Inboxia`, `Sir Coldwell`]],
    [/site|web|landing|page/, [`Sir Loadsalot`, `Dame Pageworth`, `Sir Deploybold`]],
    [/design|brand|art|logo|creativ/, [`Dame Pixelheart`, `Sir Renderwell`, `Dame Kern-a-lot`]],
    [/code|build|ship|dev|engineer|app/, [`Sir Shipsalot`, `Dame Buildwell`, `Sir Mergebold`]],
    [/write|content|blog|post|copy/, [`Dame Wordsworth`, `Sir Quillington`, `Dame Draftwell`]],
    [/study|exam|learn|school|class|course/, [`Sir Cram-a-lot`, `Dame Studywell`, `Sir Examington`]],
    [/money|finance|budget|invoic|account/, [`Sir Countsalot`, `Dame Ledgerwell`, `Sir Coinington`]],
    [/fit|gym|health|run|train/, [`Sir Sweatsalot`, `Dame Repwell`, `Sir Gainington`]],
  ];
  for (const [re, names] of DOMAIN) if (re.test(raw)) return names[h % names.length];
  // generic play-on-words templates keyed off the chosen token.
  const TEMPLATES = [
    `Sir ${Cap}-a-lot`,
    `Dame ${Cap}well`,
    `Sir ${Cap}ington`,
    `${Cap}-slayer`,
    `Sir ${Cap}more`,
    `Dame ${Cap}heart`,
    `Sir ${Cap}bold`,
  ];
  return TEMPLATES[h % TEMPLATES.length];
}
// Each knight reads its front through a doctrine lens and gives SPECIFIC, data-driven counsel.
const DOCTRINE = {
  goblin: "Momentum", owl: "Focus", knight: "Relationships", merchant: "Revenue",
  dragon: "Leverage", golem: "Systems", fox: "Craft", cat: "Consistency",
};
function knightCounsel(creatureKey, st, t0) {
  // st: { f, n, od, p1, road, next, done, done7 }
  const d = DOCTRINE[creatureKey] || "Order";
  const title = short((st.next && st.next.title) || "", 30);
  const noDue = st.next && st.next.type === "task" && st.next.priority === 1 && !st.next.due;
  if (st.n === 0) return { d, urgent: false, t: `${st.f.name} is clear. Reinforce a busier front or scout the next objective.` };
  // prod-7: additive dependency branch \u2014 if the chosen top item itself is blocked, name the blocker first.
  // st.blockerTitle is only set when the chosen `next` is itself blocked (all open tasks wait on something).
  if (st.blockerTitle && title) {
    return { d, urgent: true, t: `Hold \u2014 '${title}' waits on '${short(st.blockerTitle, 26)}'. Clear the blocker first.` };
  }
  if (st.od) return { d, urgent: true, t: `${st.od} order${st.od === 1 ? "" : "s"} OVERDUE on ${st.f.name}. By my doctrine of ${d}: strike the oldest first \u2014 '${title}' \u2014 or cull what no longer matters.` };
  if (creatureKey === "merchant" && st.p1) return { d, urgent: true, t: `${st.p1} revenue order${st.p1 === 1 ? "" : "s"} at P1. Which one CLOSES a deal? March '${title}' first \u2014 coin before comfort.` };
  if (creatureKey === "owl" && st.n >= 3) return { d, urgent: false, t: `${st.n} open on ${st.f.name}. Batch them into one 25-minute focus block \u2014 start with '${title}'.` };
  if (creatureKey === "knight" && st.n) return { d, urgent: false, t: `Relationships cool fast. Follow up within 48h \u2014 '${title}' is the bridge to hold.` };
  if (creatureKey === "golem" && st.n >= 3) return { d, urgent: false, t: `${st.n} orders \u2014 break the biggest into pieces and automate the repeats. Begin '${title}'.` };
  if (creatureKey === "dragon") return { d, urgent: false, t: st.n >= 4 ? `${st.n} on the pile. Burn the busywork, hoard the win \u2014 '${title}' is the one that matters.` : `Small spoils here. Wake me for the big strike.` };
  if (noDue) return { d, urgent: true, t: `'${title}' is P1 with NO deadline \u2014 a date or it drifts. Set it now, Commander.` };
  if (st.p1) return { d, urgent: true, t: `${st.p1} at P1 on ${st.f.name}. Doctrine of ${d}: '${title}' leads the charge.` };
  return { d, urgent: false, t: `${st.n} holding on ${st.f.name}. Next: '${title}'. ${st.done7 ? `${st.done7} struck this week \u2014 keep the tempo.` : "No kills in 7 days \u2014 break the stall."}` };
}
const ADVISORS = {
  khan: { e: "\u{1F3F9}", name: "Khan", title: "grand strategist \u2014 cross-front priorities & dependencies" },
  steel: { e: "\u{1F916}", name: "Sgt. Steel", title: "discipline engine \u2014 relentless execution" },
  wolf: { e: "\u{1F43A}", name: "Belmont", title: "coin wolf \u2014 revenue, costs, leverage" },
};
const WIZ_RETORTS = ["Hmph. The creature speaks truth.", "Noted. Now BURN through it.", "Even the beast works harder than you today.", "Wise words. ACT on them."];

/* ═══════════════ seed ═══════════════ */

function seedData() {
  // Clean slate: new users (and the shared default link) start empty and go through orientation.
  return { fronts: [], items: [] };
}

/* ═══════════════ storage / AI ═══════════════ */

async function loadKey(key) {
  try { const r = await window.storage.get(key); return r ? JSON.parse(r.value) : null; } catch (e) { return null; }
}
async function saveKey(key, val) {
  try { await window.storage.set(key, JSON.stringify(val)); return true; } catch (e) { console.error("save failed", e); return false; }
}
let GROQ_KEY = "";
let ANTHROPIC_KEY = "";
// ---- Google Calendar (web build) via Google Identity Services ----
let GIS_CLIENT_ID = "";
const setGcalClientId = (id) => { GIS_CLIENT_ID = (id || "").trim(); };
function gisAvailable() { return typeof window !== "undefined" && window.google && window.google.accounts && window.google.accounts.oauth2; }
function loadGis() {
  return new Promise((res, rej) => {
    if (gisAvailable()) return res();
    if (typeof document === "undefined") return rej(new Error("no-dom"));
    let sc = document.getElementById("bfm-gis");
    if (sc) { sc.addEventListener("load", () => res()); sc.addEventListener("error", () => rej(new Error("gis-load"))); return; }
    sc = document.createElement("script");
    sc.id = "bfm-gis"; sc.src = "https://accounts.google.com/gsi/client"; sc.async = true; sc.defer = true;
    sc.onload = () => res(); sc.onerror = () => rej(new Error("gis-load"));
    document.head.appendChild(sc);
  });
}
async function googleCalendarConnect() {
  if (!GIS_CLIENT_ID) throw new Error("no-client-id");
  await loadGis();
  const token = await new Promise((res, rej) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: GIS_CLIENT_ID,
      scope: "https://www.googleapis.com/auth/calendar.readonly",
      callback: (resp) => { if (resp && resp.access_token) res(resp.access_token); else rej(new Error("no-token")); },
    });
    client.requestAccessToken({ prompt: "" });
  });
  const now = new Date();
  const end = new Date(now.getTime() + 35 * 864e5);
  const url = "https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime"
    + "&timeMin=" + encodeURIComponent(now.toISOString()) + "&timeMax=" + encodeURIComponent(end.toISOString()) + "&maxResults=100";
  const r = await fetch(url, { headers: { Authorization: "Bearer " + token } });
  const d = await r.json();
  if (!r.ok) throw new Error((d.error && d.error.message) || "calendar-fetch");
  const events = (d.items || []).map((e) => {
    const startISO = (e.start && (e.start.dateTime || e.start.date)) || "";
    const date = startISO.slice(0, 10);
    const time = e.start && e.start.dateTime ? startISO.slice(11, 16) : "";
    return { id: e.id, date, time, title: e.summary || "(no title)", calendar: "Google" };
  }).filter((e) => e.date);
  return events;
}
let onGroqEvent = null;
let GROQ_MODEL = "llama-3.3-70b-versatile";
const setGroqKey = (k) => { GROQ_KEY = (k || "").trim(); };
const setGroqModel = (m) => { GROQ_MODEL = ((m || "").trim()) || "llama-3.3-70b-versatile"; };
const setAnthropicKey = (k) => { ANTHROPIC_KEY = (k || "").trim(); };
const isQuotaMsg = (msg) => /exceeded_limit|rate.?limit|429|overloaded|quota/i.test(msg || "");
async function callGroq(messages, system) {
  const msgs = [
    ...(system ? [{ role: "system", content: system }] : []),
    ...messages.map((m) => ({ role: m.role, content: typeof m.content === "string" ? m.content : JSON.stringify(m.content) })),
  ];
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${GROQ_KEY}` },
    body: JSON.stringify({ model: GROQ_MODEL, messages: msgs, max_tokens: 2600, temperature: 0.55 }),
  });
  const d = await res.json();
  if (!res.ok || !d.choices || !d.choices[0]) throw new Error(JSON.stringify(d));
  return (d.choices[0].message && d.choices[0].message.content) || "";
}
async function callAnthropic(messages, system) {
  const headers = { "Content-Type": "application/json" };
  if (ANTHROPIC_KEY) {
    headers["x-api-key"] = ANTHROPIC_KEY;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  }
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers,
    body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens: 3000, messages, ...(system ? { system } : {}) }),
  });
  const data = await res.json();
  if (data.error || data.type === "exceeded_limit" || !Array.isArray(data.content)) {
    throw new Error((data.error && data.error.message) ? data.error.message : JSON.stringify(data));
  }
  return (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
}
// Unified wizard call. Standalone web build has no injected Anthropic auth, so it routes
// through GROQ by default when a Groq key is set. Anthropic is optional via a pasted key
// (best quality). Automatic Anthropic→Groq failover on quota/limit errors.
async function callClaude(messages, system) {
  if (GROQ_KEY && !ANTHROPIC_KEY) {
    try { return await callGroq(messages, system); }
    catch (e) { if (onGroqEvent) onGroqEvent("fail"); throw e; }
  }
  if (!GROQ_KEY && !ANTHROPIC_KEY) {
    if (onGroqEvent) onGroqEvent("nokey");
    throw new Error("needs-a-brain");
  }
  try {
    return await callAnthropic(messages, system);
  } catch (e) {
    if (isQuotaMsg(e.message)) {
      if (GROQ_KEY) {
        try { const t = await callGroq(messages, system); if (onGroqEvent) onGroqEvent("used"); return t; }
        catch (e2) { if (onGroqEvent) onGroqEvent("fail"); throw e; }
      }
      if (onGroqEvent) onGroqEvent("nokey");
    }
    throw e;
  }
}
const parseJSON = (raw) => {
  const cleaned = String(raw || "").replace(/```json|```/gi, "").trim();
  // strip any prose before the first { or [ (smaller/blunt models add chatter)
  const sObj = cleaned.indexOf("{"), sArr = cleaned.indexOf("[");
  const s = sObj < 0 ? sArr : sArr < 0 ? sObj : Math.min(sObj, sArr);
  const e = Math.max(cleaned.lastIndexOf("}"), cleaned.lastIndexOf("]"));
  const slice = s >= 0 && e > s ? cleaned.slice(s, e + 1) : cleaned;
  try { return JSON.parse(slice); }
  catch (err) { throw new Error("ai-parse: model returned non-JSON"); }
};

/* ═══════════════ quips ═══════════════ */

const QUIPS = {
  idle: ["My beard grows faster than this list shrinks. FIX that.", "I have watched ten thousand to-do lists die. Not THIS one.", "The cauldron hungers for victories, not intentions.", "Somewhere a deadline sharpens its knife. Strike first.", "'{t}' will not defeat itself. MOVE.", "The front grows restless. Strike '{t}'.", "Less scrolling. More CONQUERING.", "I have incinerated armies for less idleness.", "Pick a task. Burn it down.", "Your enemies are organized. Are YOU?"],
  overdue: ["{n} OVERDUE. The front is COLLAPSING. FIX IT.", "Overdue tasks?! In MY war room?!", "{n} tasks past deadline. I am FURIOUS."],
  celebrate: ["DESTROYED. A luck charm upon you — next.", "EXCELLENT. The fire approves. Potion added.", "One falls. The cauldron stirs faster. GO.", "That's the FURY I want to see! Blessed."],
  add: ["Logged. Now actually DO it.", "Another foe enters the field.", "Noted. It dies by your hand."],
  scorch: ["Just keeping '{t}' warm for you.", "A warning shot at '{t}'. It mocks you.", "'{t}' flinched. It knows its time is near."],
  dance: ["The victory dance awaits more victories. HINT HINT.", "Even my FEET work harder than your list today.", "I dance. You work. That is the arrangement."],
  poke: ["Poke me again and become cinders.", "I am NOT a pet.", "Careful. The robe is flammable. For YOU, I mean."],
  battle: ["A DARK MAGE?! Stand back — and keep WORKING while I deal with this!", "You focus on the tasks. I focus on INCINERATION.", "BLOCKED! Pathetic sorcery!", "Is that ALL you've got?! Commander — eyes on your work!", "FEEL THE FLAME, shadow-filth!", "A METEOR? For YOU? You shouldn't have. (You really shouldn't.)", "Your darkness is SLOPPY. My flames are ARTISANAL.", "Commander \u2014 status report on that P1 while I roast this fool!"],
  battleEnd: ["The dark mage FLEES! Let that be a lesson. Back to the fronts.", "Threat eliminated. Your only excuse left is yourself. WORK."],
  focus: ["Eyes on the target. Nothing else exists.", "Every minute locked in, the spell grows stronger.", "Distraction is the enemy's magic. RESIST.", "Still here? GOOD. Finish it."],
};
const quip = (k, vars = {}) => {
  let s = pick(QUIPS[k]);
  Object.entries(vars).forEach(([key, v]) => { s = s.replace(`{${key}}`, v); });
  return s;
};
// S3 Campaign Spine: knight gear tier from a front's done-count (mirrors knightGear thresholds);
// pure so it can run against a freshly-loaded array without touching render-state.
const gearForCount = (done) => (done >= 15 ? 2 : done >= 5 ? 1 : 0);
// S3: stakes label for a completed item — scales the reward fanfare to what was finished.
const stakes = (it) => (!it ? "win" : it.priority === 1 ? "P1 strike" : (it.due && it.due < todayStr()) ? "overdue debt cleared" : "order");
const short = (s, n = 32) => { const str = String(s ?? ""); return str.length > n + 2 ? str.slice(0, n) + "…" : str; };
/* normalize a title/query for fuzzy matching + duplicate detection: lowercase, strip possessive 's, collapse non-alphanumerics to single spaces, trim. Shared by fuzzyTask + strategicSignals. */
const normalize = (str) =>
  String(str || "")
    .toLowerCase()
    .replace(/'s\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/* ═══════════════ wizard + dragon sprites ═══════════════ */

const KnightSprite = React.memo(function KnightSprite({ color = "#8A66D6", size = 28, pose = "idle", detail = "hi", tier = 0, fancy = false }) {
  const hi = detail === "hi";
  return (
    <svg className={`knight ${pose}`} viewBox="0 0 26 28" width={size} height={Math.round(size * 1.05)} shapeRendering="crispEdges" style={{ overflow: "visible" }}>
      {hi && <rect className="kcape" x="2.6" y="12" width="4" height="11" fill={color} opacity="0.55" />}
      <g className="kplume"><rect x="11" y="-1" width="1.6" height="3" fill="#1F232B" /><rect className="kplumef" x="10.2" y="-4" width="5.6" height="5" rx="2.4" fill={color} /><rect className="kplumef2" x="11.2" y="-5" width="3.4" height="4" rx="1.6" fill="#FFFFFF" opacity="0.45" /><rect x="10.6" y="0.4" width="4.8" height="1.4" fill="#2A2F3A" /></g>
      <rect x="5" y="2" width="16" height="11" fill={color} />
      <rect x="5" y="2" width="16" height="2.2" fill="#FFFFFF" opacity="0.35" />
      <path d="M10.6,2 L13,7.6 L15.4,2 Z" fill="#F2F4F8" />
      <rect className="kvisor" x="7.5" y="8.6" width="11" height="3.4" fill="#23272F" />
      <g className="keyes"><rect x="10" y="9.6" width="1.6" height="1.4" fill="#EAF2FF" /><rect x="14.4" y="9.6" width="1.6" height="1.4" fill="#EAF2FF" /></g>
      <g className="kplate"><rect x="8" y="13" width="10" height="7" fill="#E9ECF2" /><rect x="8" y="13" width="10" height="2.6" fill="#D3D9E2" /><rect x="8" y="16.6" width="10" height="0.7" fill="#B8C0CC" /><rect className="ksheen" x="8.6" y="13" width="2.2" height="7" fill="#FFFFFF" opacity="0" /></g>
      <rect x="8" y="13" width="10" height="1.4" fill="#C9CFDA" />
      <rect x="12.2" y="14" width="1.8" height="5" fill={color} /><rect x="10.6" y="15.6" width="5" height="1.8" fill={color} />
      <rect x="6" y="13" width="2.4" height="2.6" fill="#AEB6C2" /><rect x="17.6" y="13" width="2.4" height="2.6" fill="#AEB6C2" />
      <rect x="5.6" y="15" width="2.6" height="4.6" fill="#9AA2B0" /><rect x="17.8" y="15" width="2.6" height="4.6" fill="#9AA2B0" />
      {hi && <g className="kshield"><rect x="0.6" y="13.6" width="5.4" height="7.4" fill={color} /><rect x="0.6" y="13.6" width="5.4" height="1.4" fill="#F2F4F8" /><rect x="2.4" y="16" width="1.8" height="2.6" fill="#F2F4F8" /><path className="kemblem" d="M3.3,15.4 L4.6,17.3 L3.3,19.2 L2,17.3 Z" fill="#2A2F3A" opacity="0.85" /></g>}
      {fancy
        ? <g className="ksword fsword"><rect x="20.8" y="-1" width="3.6" height="15.4" fill="#EAF6FF" /><rect x="20.8" y="-1" width="1.3" height="15.4" fill="#9FD8FF" /><rect className="kgleam" x="20.8" y="-1" width="3.6" height="2.6" fill="#FFFFFF" /><rect x="18.8" y="13.4" width="7.4" height="2.2" fill="#FFD978" /><rect x="21.6" y="12.2" width="2" height="1.4" fill="#43D9C0" /><rect x="21.6" y="15.6" width="2" height="3.6" fill="#8A5C36" /><circle className="ftip" cx="22.6" cy="-1.5" r="1.5" fill="#BFefff" /></g>
        : <g className="ksword"><rect x="21.2" y="1" width="2.8" height="13.4" fill="#EDF0F5" /><rect x="21.2" y="1" width="1.1" height="13.4" fill="#C2C9D4" /><rect className="kgleam" x="21.2" y="1" width="2.8" height="2.4" fill="#FFFFFF" /><rect x="19.4" y="13.4" width="6.2" height="2" fill="#D9B36A" /><rect x="21.8" y="15.4" width="1.6" height="3.4" fill="#6B4426" /></g>}
      {/* v26 anim: pennant — rests hidden, unfurls on the 'wave' pose (CSS in v26 fence) */}
      <g className="kbanner"><rect x="3.2" y="-3" width="0.9" height="9" fill="#6B4426" /><path className="kbannerflag" d="M4.1,-2.6 L9.4,-1.4 L7.6,0.4 L9.4,2.2 L4.1,3.4 Z" fill={color} /></g>
      {hi && <g className="kstone"><rect x="23.8" y="4" width="2.6" height="3.4" fill="#8E939C" /></g>}
      {hi && <g className="kpipe"><rect x="17.4" y="10.8" width="3.2" height="1.3" fill="#6B4426" /><rect x="20.2" y="9.8" width="1.5" height="2.4" fill="#6B4426" /></g>}
      {hi && <g className="kpuffs"><circle className="pf p1" cx="21.2" cy="8.2" r="1.1" fill="#C9CFD8" /><circle className="pf p2" cx="22" cy="6.8" r="1.4" fill="#C9CFD8" /><circle className="pf p3" cx="22.9" cy="5.2" r="1.8" fill="#C9CFD8" /></g>}
      {tier >= 1 && <g><rect x="8" y="18.6" width="10" height="1.2" fill="#D9B36A" /><rect x="6" y="13" width="2.4" height="1" fill="#D9B36A" /><rect x="17.6" y="13" width="2.4" height="1" fill="#D9B36A" /></g>}
      {tier >= 2 && <g className="ktier2"><rect x="6.6" y="0.6" width="1.6" height="2" fill="#D9B36A" /><rect x="12.2" y="-0.6" width="1.6" height="2.6" fill="#D9B36A" /><rect x="17.8" y="0.6" width="1.6" height="2" fill="#D9B36A" /><rect x="5" y="2" width="16" height="11" fill="#FFD978" opacity="0.12" /></g>}
      <rect x="9" y="20" width="3.2" height="4.6" fill="#586070" /><rect x="13.8" y="20" width="3.2" height="4.6" fill="#586070" />
      <rect x="8" y="24.6" width="4.6" height="2.4" fill="#343A45" /><rect x="13.4" y="24.6" width="4.6" height="2.4" fill="#343A45" />
      <g className="kimpact" opacity="0"><circle className="kimpring" cx="24" cy="6" r="2.4" fill="none" stroke="#FFF3C2" strokeWidth="0.9" /><rect x="23.5" y="1.6" width="1" height="3" fill="#FFEFAF" /><rect x="26" y="5.5" width="3" height="1" fill="#FFEFAF" /><rect x="23.5" y="7.5" width="1" height="3" fill="#FFEFAF" /><rect x="19" y="5.5" width="3" height="1" fill="#FFEFAF" /></g>
    </svg>
  );
});
const KnightIdle = React.memo(function KnightIdle({ color, size = 56, detail = "hi", tier = 0, fancy = false }) {
  const [pose, setPose] = useState("idle");
  const [act, setAct] = useState("");
  useEffect(() => {
    let a, b;
    const loop = () => {
      // pick a fresh behavior, then return to idle so motions read as distinct beats
      const next = pick(["idle", "sharpen", "smoke", "salute", "cheer", "guard", "fight", "wave"].filter((x) => x !== pose));
      setPose(next === "idle" ? "idle" : next);
      setAct(next === "salute" || next === "cheer" || next === "guard" || next === "wave" ? next : "");
      a = setTimeout(() => { setAct(""); setPose("idle"); }, 1700 + Math.random() * 900);
      b = setTimeout(loop, 3200 + Math.random() * 3600); // varied cadence so knights aren't synchronized
    };
    b = setTimeout(loop, 800 + Math.random() * 2600);
    return () => { clearTimeout(a); clearTimeout(b); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <span className={`bfm-kidle ${act}`}><KnightSprite color={color} size={size} pose={pose} detail={detail} tier={tier} fancy={fancy} /></span>;
});
function GoblinSprite({ size = 15, i = 0 }) {
  return (
    <svg className="goblin" viewBox="0 0 14 15" width={size} height={Math.round(size * 1.07)} shapeRendering="crispEdges" style={{ animationDelay: `${(i % 4) * 0.22}s`, overflow: "visible" }}>
      <g className="gear gear-l"><path d="M3,2 L0.6,0.4 L1.4,3.4 Z" fill="#5E8C3A" /><path d="M2.6,2.2 L1.4,1.4 L1.9,3 Z" fill="#46682B" /></g>
      <g className="gear gear-r"><path d="M9,2 L11.4,0.4 L10.6,3.4 Z" fill="#5E8C3A" /><path d="M9.4,2.2 L10.6,1.4 L10.1,3 Z" fill="#46682B" /></g>
      <rect x="3" y="1.2" width="6" height="5" fill="#76A845" />
      <rect x="3" y="1.2" width="6" height="1" fill="#86B855" opacity="0.7" />
      <rect x="3" y="5.4" width="6" height="0.8" fill="#46682B" />
      <rect x="3" y="2.4" width="6" height="0.9" fill="#3A4D24" />
      <g className="geye geye-l"><rect x="3.8" y="3.1" width="1.5" height="1.4" fill="#D6452E" /><rect className="gpupil" x="4.3" y="3.5" width="0.7" height="0.7" fill="#3A0E08" /></g>
      <g className="geye geye-r"><rect x="6.7" y="3.1" width="1.5" height="1.4" fill="#D6452E" /><rect className="gpupil" x="7.2" y="3.5" width="0.7" height="0.7" fill="#3A0E08" /></g>
      <rect x="4.2" y="5" width="3.6" height="0.7" fill="#3A0E08" />
      <g className="gfang"><path d="M4.4,5.6 L5,5.6 L4.7,6.6 Z" fill="#C9D9A8" /><path d="M7,5.6 L7.6,5.6 L7.3,6.6 Z" fill="#C9D9A8" /></g>
      <g className="gbody"><rect x="3.4" y="6.4" width="5.2" height="4.2" fill="#5E8C3A" /><rect x="3.4" y="6.4" width="5.2" height="1" fill="#6E9C44" opacity="0.65" /><rect x="4" y="7.6" width="4" height="0.8" fill="#46682B" /></g>
      <rect x="3.6" y="10.4" width="2" height="3.2" fill="#46682B" /><rect x="6.6" y="10.4" width="2" height="3.2" fill="#46682B" />
      <rect x="3.2" y="13.2" width="2.6" height="1.2" fill="#2E4019" /><rect x="6.6" y="13.2" width="2.6" height="1.2" fill="#2E4019" />
      <g className="garm"><rect x="8.6" y="7" width="1.3" height="3.6" fill="#5E8C3A" /><rect x="9.4" y="2.6" width="1.1" height="5" fill="#6B4A2A" /><rect x="8.6" y="1.2" width="2.8" height="2.4" fill="#9AA6B2" /><rect x="8.6" y="1.2" width="2.8" height="0.8" fill="#B6C2CE" opacity="0.7" /><rect x="9.2" y="1.6" width="0.7" height="0.7" fill="#6E7A86" /></g>
    </svg>
  );
}
function Onboarding({ prefs, setPrefs, onGenerate, onConnectCal, calClientId }) {
  const [step, setStep] = useState(0);
  const [ans, setAns] = useState({ goals: "", fronts: "", urgent: "", blockers: "" });
  const [busy, setBusy] = useState(false);
  const [calState, setCalState] = useState("");
  const set = (k) => (e) => setAns((a) => ({ ...a, [k]: e.target.value }));
  const STEPS = [
    { key: "welcome" },
    { key: "groq" },
    { key: "calendar" },
    { key: "goals", q: "What are you trying to accomplish? Your main goals right now.", ph: "e.g. land 3 paying clients, launch my product, finish my thesis\u2026", field: "goals" },
    { key: "fronts", q: "What are the main areas you're juggling? Each becomes a battle front.", ph: "e.g. Client work, Sales & outreach, Product, Personal, Finances\u2026", field: "fronts" },
    { key: "urgent", q: "What's on fire right now? The things that need to happen first.", ph: "e.g. send proposal to Kerstin, fix the landing page, file taxes\u2026", field: "urgent" },
    { key: "blockers", q: "Anything blocking you? (optional)", ph: "e.g. waiting on feedback, no clear offer yet\u2026", field: "blockers" },
    { key: "forge" },
  ];
  const cur = STEPS[step];
  const next = () => setStep((x) => Math.min(x + 1, STEPS.length - 1));
  const back = () => setStep((x) => Math.max(x - 1, 0));
  const doConnectCal = async () => {
    setCalState("connecting");
    try { const n = await onConnectCal(); setCalState("ok:" + n); }
    catch (e) { setCalState("err:" + ((e && e.message) || "failed")); }
  };
  const forge = async () => {
    setBusy(true);
    try { await onGenerate(ans); setPrefs((p) => ({ ...p, onboarded: true })); }
    catch (e) { setPrefs((p) => ({ ...p, onboarded: true })); }
    setBusy(false);
  };
  const wizMood = step === STEPS.length - 1 ? "cast" : step === 0 ? "celebrate" : "idle";
  return (
    <div className="bfm-onboard">
      <div className="bfm-ob-sky" />
      <div className="bfm-ob-card" role="group" aria-label="Onboarding">
        <div className="bfm-ob-wiz"><Wizard mood={wizMood} size={110} /></div>
        <div className="bfm-ob-dots" aria-hidden="true">{STEPS.map((_, i) => <span key={i} className={i === step ? "on" : i < step ? "done" : ""} />)}</div>

        {cur.key === "welcome" && (
          <div className="bfm-ob-body" key={cur.key}>
            <h2>Welcome to the War Room.</h2>
            <p>I'm your war-room wizard. In about a minute, we'll map your world into <b>battle fronts</b> \u2014 each guarded by a knight \u2014 and line up your first orders. Ready to build your map?</p>
            <div className="bfm-ob-actions"><button className="bfm-ghost" onClick={() => setPrefs((p) => ({ ...p, onboarded: true }))}>Skip orientation</button><button className="bfm-btn big" onClick={next} autoFocus>{"\u2694\uFE0F"} Begin orientation {"\u2192"}</button></div>
          </div>
        )}

        {cur.key === "groq" && (
          <div className="bfm-ob-body" key={cur.key}>
            <h2>First \u2014 give me a brain.</h2>
            <p>The wizard runs on a <b>free</b> AI key from Groq (no credit card). Grab one at <b>console.groq.com</b> {"\u2192"} API Keys, and paste it here. You can skip and add it later in Settings, but I'll be far smarter with it.</p>
            <input className="bfm-cs-input" type="password" placeholder="gsk_\u2026 paste your free Groq key" value={prefs.groqKey || ""} onChange={(e) => setPrefs((p) => ({ ...p, groqKey: e.target.value }))} onBlur={(e) => setPrefs((p) => ({ ...p, groqKey: e.target.value.trim() }))} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setPrefs((p) => ({ ...p, groqKey: (p.groqKey || "").trim() })); next(); } }} style={{ width: "100%" }} />
            <div className="bfm-ob-actions"><button className="bfm-ghost" onClick={next}>Skip for now</button><button className="bfm-btn" onClick={next}>{prefs.groqKey ? "Brain online \u2192" : "Next \u2192"}</button></div>
          </div>
        )}

        {cur.key === "calendar" && (
          <div className="bfm-ob-body" key={cur.key}>
            <h2>Bring in your calendar? <span className="bfm-ob-opt">optional</span></h2>
            <p>Connect Google Calendar so your real events sit on the war map. {calClientId ? "Tap connect and approve read-only access." : "This activates once your app's Google Client ID is set in Settings (one-time setup) \u2014 you can do it later."}</p>
            {calClientId
              ? <button className="bfm-btn" onClick={doConnectCal} disabled={calState === "connecting"}>{calState === "connecting" ? "Connecting\u2026" : calState.startsWith("ok") ? `\u2713 ${calState.split(":")[1]} events linked` : "\u{1F5D3} Connect Google Calendar"}</button>
              : <div className="bfm-ob-note">No Client ID yet \u2014 skip; add Google Calendar later in Settings.</div>}
            {calState.startsWith("err") && <div className="bfm-ob-note err">Couldn't connect ({calState.split(":")[1]}). You can retry later in Settings.</div>}
            <div className="bfm-ob-actions"><button className="bfm-ghost" onClick={next}>Skip</button><button className="bfm-btn" onClick={next}>Next {"\u2192"}</button></div>
          </div>
        )}

        {["goals", "fronts", "urgent", "blockers"].includes(cur.key) && (
          <div className="bfm-ob-body" key={cur.key}>
            <h2>{cur.q}</h2>
            <textarea className="bfm-ob-text" placeholder={cur.ph} value={ans[cur.field]} onChange={set(cur.field)} autoFocus rows={4}
              onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); if (cur.key === "blockers" || ans[cur.field].trim()) next(); } }} />
            <div className="bfm-ob-hint" style={{ fontSize: 12, opacity: 0.6 }}>{"\u2318\u21b5"} to continue</div>
            <div className="bfm-ob-actions">
              <button className="bfm-ghost" onClick={back}>{"\u2190"} Back</button>
              {cur.key === "blockers"
                ? <button className="bfm-btn" onClick={next}>Forge my map {"\u2192"}</button>
                : <button className="bfm-btn" onClick={next} disabled={!ans[cur.field].trim() && cur.key !== "blockers"}>Next {"\u2192"}</button>}
            </div>
          </div>
        )}

        {cur.key === "forge" && (
          <div className="bfm-ob-body" key={cur.key}>
            {busy ? (
              <div className="bfm-ob-forging">
                <div className="bfm-ob-rune" />
                <h2>Forging your battle map\u2026</h2>
                <p>Summoning fronts, assigning knights, drafting your first orders.</p>
              </div>
            ) : (
              <>
                <h2>Ready to forge.</h2>
                <p>I'll turn what you told me into your fronts, knights, and opening tasks. You can edit anything after.</p>
                <div className="bfm-ob-actions"><button className="bfm-ghost" onClick={back}>{"\u2190"} Back</button><button className="bfm-ghost" onClick={() => setPrefs((p) => ({ ...p, onboarded: true }))}>Skip orientation</button><button className="bfm-btn big" onClick={forge} autoFocus>{"\u2728"} Forge the war room {"\u2192"}</button></div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function CouncilScene({ phase, fronts, items, gcalToday, onProceed, onAdjourn, onClose, gearOf = () => 0, fancyIds = new Set(), onSpeak, onMarchFront }) {
  const t0 = todayStr();
  const kname = (f) => knightNameOf(f);
  // prod-7: local dependency awareness scoped to this scene's items prop.
  const _openIds = new Set(items.filter((i) => i.status === "open" && !i.parentId).map((i) => i.id));
  const _depsOf = (it) => {
    if (!it) return [];
    if (Array.isArray(it.deps) && it.deps.length) return it.deps;
    if (it.parentId && _openIds.has(it.parentId)) return [it.parentId];
    const notes = (it.notes || "");
    if (it.status === "open" && DEP_RE.test(notes)) {
      const low = notes.toLowerCase();
      const hit = items.find((x) => x.id !== it.id && x.status === "open" && !x.parentId && x.frontId === it.frontId && x.title && x.title.length >= 4 && low.includes(x.title.toLowerCase()));
      if (hit) return [hit.id];
    }
    return [];
  };
  const _isBlocked = (it) => it && it.status === "open" && _depsOf(it).some((id) => _openIds.has(id));
  const _blockerTitle = (it) => { const id = _depsOf(it).find((x) => _openIds.has(x)); const b = id && items.find((x) => x.id === id); return b ? b.title : ""; };
  const stats = fronts.map((f) => {
    const o = items.filter((i) => i.frontId === f.id && i.status === "open");
    const od = o.filter((i) => i.due && i.due < t0).length;
    const p1 = o.filter((i) => i.priority === 1).length;
    const road = o.find((i) => i.roadblock);
    const blocked = o.filter((i) => _isBlocked(i)).length;
    // next prefers the first UNBLOCKED open task (fallback: first blocker / first item)
    const next = o.find((i) => i.type === "task" && !_isBlocked(i)) || o.find((i) => i.type === "task") || o[0];
    const blockerTitle = next ? _blockerTitle(next) : "";
    const done = items.filter((i) => i.frontId === f.id && i.status === "done").length;
    return { f, n: o.length, od, p1, road, blocked, blockerTitle, next, done, score: p1 * 2 + od * 3 + o.length - blocked };
  }).sort((x, y) => y.score - x.score);
  const ranked = stats.filter((x) => x.n);
  const totalOpen = ranked.reduce((s2, x) => s2 + x.n, 0);
  const totalOd = ranked.reduce((s2, x) => s2 + x.od, 0);
  const strike = ranked[0] && ranked[0].next;
  const done7 = (fid) => items.filter((i) => i.frontId === fid && i.status === "done" && i.completedAt && Date.now() - i.completedAt < 7 * 864e5).length;
  const cns = (x) => knightCounsel(x.f.creature, { ...x, done7: done7(x.f.id) }, t0);
  const reports = ranked.slice(0, 4).map((x) => ({ who: x.f.id, t: `${kname(x.f)} \u2014 ${cns(x).t}` }));
  const hot = ranked.length ? [...ranked].sort((x, y) => done7(y.f.id) - done7(x.f.id))[0] : null;
  const stalled = ranked.find((x) => x.n >= 2 && done7(x.f.id) === 0);
  const heavyShare = totalOpen ? Math.round(((ranked[0] && ranked[0].n) || 0) * 100 / totalOpen) : 0;
  const noP1 = ranked.length > 0 && !ranked.some((x) => x.p1);
  const rb = ranked.find((x) => x.road);
  const doneToday = items.filter((i) => i.status === "done" && i.completedAt && new Date(i.completedAt).toDateString() === new Date().toDateString()).length;
  const ask = noP1
    ? "Nothing in the realm is marked P1. If everything matters, NOTHING does \u2014 which one order wins today? Speak it below and I will hold you to it."
    : rb ? `What single act unblocks '${short(rb.road.title, 30)}' before the sun is high? Tell the council \u2014 roadblocks fall first or they fester.`
    : totalOd ? `These ${totalOd} overdue order${totalOd === 1 ? "" : "s"} \u2014 conquer or cull? An order not worth doing is worth deleting. Your word, Commander.`
    : "If only ONE front could advance this week, which \u2014 and why? Your answer below sets the rounds.";
  const debate = ranked.length >= 2 ? [
    { who: ranked[0].f.id, t: `${kname(ranked[0].f)}: ${ranked[0].f.name} bleeds most \u2014 ${ranked[0].od ? `${ranked[0].od} siege${ranked[0].od === 1 ? "" : "s"} already OVERDUE` : `${ranked[0].n} open assaults`}. I claim the first march.` },
    { who: ranked[1].f.id, t: `${kname(ranked[1].f)}: Bold words. Yet ${ranked[1].f.name} ${ranked[1].p1 ? `holds ${ranked[1].p1} P1 order${ranked[1].p1 === 1 ? "" : "s"}` : `musters ${ranked[1].n} of its own`}${done7(ranked[1].f.id) ? ` \u2014 and ${done7(ranked[1].f.id)} struck down this week. Momentum dies when ignored` : ""}. Weigh it true, Archmage.` },
  ] : [];
  const counsel = heavyShare >= 50 && ranked.length >= 2
    ? { who: "wiz", t: `Counsel of balance: ${ranked[0].f.name} alone carries ${heavyShare}% of the realm's burden. Clear it, split it, or admit the other fronts are paused \u2014 but choose deliberately, Commander.` }
    : stalled ? { who: "wiz", t: `Mark this: ${stalled.f.name} holds ${stalled.n} open orders and NOTHING struck down in seven days. A front that never advances is a front already lost \u2014 revive it or retire it.` }
    : hot && done7(hot.f.id) >= 2 ? { who: "wiz", t: `Honor where due: ${kname(hot.f)} felled ${done7(hot.f.id)} orders this week on ${hot.f.name}. THAT is the tempo the realm should march to.` }
    : null;
  const ruling = ranked.length
    ? { who: "wiz", t: `Enough. My ruling \u2014 ${ranked[0].od ? "overdue debts outrank fresh conquests" : ranked[0].p1 ? "the P1 seal decides it" : "weight of numbers decides it"}: ${ranked.slice(0, 3).map((x, i) => `${i + 1}) ${x.f.name}`).join("   ")}. First strike: '${short((strike && strike.title) || "", 34)}'.` }
    : null;
  const lines = phase === "council" ? [
    { who: "wiz", t: `The council convenes. ${totalOpen} open order${totalOpen === 1 ? "" : "s"}${totalOd ? ` \u2014 ${totalOd} OVERDUE` : ""}${gcalToday ? `, ${gcalToday} engagement${gcalToday === 1 ? "" : "s"} on today's calendar` : ""}. Knights \u2014 report.` },
    ...reports,
    ...debate,
    ...(counsel ? [counsel] : []),
    ...(ruling ? [ruling] : []),
    { who: "wiz", t: ask },
    ...(ranked.length ? [] : [{ who: "wiz", t: "A quiet realm. Suspicious. We ride the rounds anyway." }]),
  ] : [
    { who: "wiz", t: `The rounds are complete. ${doneToday ? `${doneToday} order${doneToday === 1 ? "" : "s"} felled today \u2014 well struck. ` : ""}Final reckoning:` },
    ...ranked.slice(0, 5).map((x) => ({ who: x.f.id, t: `${kname(x.f)} \u2014 ${cns(x).t}` })),
    { who: "wiz", t: totalOpen ? `The realm marches on ${ranked[0].f.name} first \u2014 strike '${short((strike && strike.title) || "", 30)}'. Council adjourned. To WORK.` : "Every field clear. Savor it for exactly one minute." },
  ];
  const [step, setStep] = useState(0);
  const [log, setLog] = useState([]);
  const [pinged, setPinged] = useState(null);
  const inRef = useRef(null);
  useEffect(() => { setStep(0); setLog([]); setPinged(null); }, [phase]);
  useEffect(() => {
    if (pinged || step >= lines.length - 1) return;
    const tm = setTimeout(() => setStep((x) => x + 1), 3800);
    return () => clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, phase, pinged]);
  const ln = pinged || lines[Math.min(step, lines.length - 1)];
  const speaker = ln && ln.who !== "wiz" && ln.who !== "you" ? fronts.find((f) => f.id === ln.who) : null;
  // S8: verdict beat — true only when the Archmage's ruling line is the live line
  // (reference identity survives AI-edited copy) and no marker is pinged. INVARIANT:
  // the ruling line is always who:"wiz" => speaker is null here => the non-speaker
  // focus-pull recede is never active during a verdict, so the floor/haze verdict dim
  // and the focus-pull dim are mutually exclusive (no compounding "mud").
  const verdict = !!ruling && !pinged && ln === ruling;
  const speak = () => {
    const v = inRef.current && inRef.current.value.trim();
    if (!v) return;
    inRef.current.value = "";
    setLog((p) => [...p.slice(-3), { who: "you", t: v }]);
    if (onSpeak) onSpeak(v);
  };
  // r3(#4): advance past the current council line without answering it (mirrors the scene click,
  // but also dismisses a pinged marker bubble first). Stops at the last line.
  const skip = () => { if (pinged) { setPinged(null); return; } setStep((x) => Math.min(x + 1, lines.length - 1)); };
  // r3.1: Escape closes the war room CONSISTENTLY with the global Esc handler and the ✕ button —
  // closeWarRoom(false) (pause / resumable). Only the explicit "Adjourn" button finishes (true).
  // In an input we follow the app convention (blur first) and stopPropagation so the global Esc
  // handler doesn't ALSO fire on the same keystroke.
  const onRootKey = (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") { e.target.blur(); return; }
    e.preventDefault();
    if (onClose) onClose();
  };
  const mpos = (i) => ({ x: 15 + ((i * 37) % 68), y: 24 + ((i * 53) % 46) });
  return (
    <div className={`bfm-councilscene${verdict ? " verdict" : ""}`} tabIndex={-1} onKeyDown={onRootKey} onClick={() => { if (pinged) { setPinged(null); return; } setStep((x) => Math.min(x + 1, lines.length - 1)); }}>
      {/* r3.1: always-visible close — pauses & exits the war room (onClose → closeWarRoom(false), resumable). */}
      <button className="bfm-cs-close" title="Close war room (Esc)" aria-label="Close war room"
        onClick={(e) => { e.stopPropagation(); if (onClose) onClose(); }}>{"✕"}</button>
      <div className="bfm-cs-wall" />
      {/* v26 anim: ambient council haze + floor glow (pointer-events none, below .bfm-cs-main) */}
      <div className="bfm-cs-haze" />
      <div className="bfm-cs-floorglow" />
      <div className="bfm-cs-vault" />
      <div className="bfm-cs-window"><span className="bfm-cs-beam" /></div>
      <div className="bfm-cs-grandbanner"><span /></div>
      <div className="bfm-cs-brazier l"><i /><b /></div>
      <div className="bfm-cs-brazier r"><i /><b /></div>
      <div className="bfm-cs-torch l"><span /></div>
      <div className="bfm-cs-torch r"><span /></div>
      {fronts.slice(0, 6).map((f, i) => <div key={f.id} className="bfm-cs-banner" style={{ left: `${9 + i * 15.5}%`, background: f.color }} />)}
      <div className="bfm-cs-dust">{Array.from({ length: 14 }).map((_, i) => <span key={i} style={{ left: `${(i * 7.3) % 100}%`, top: `${(i * 13.7) % 90}%`, animationDelay: `${(i % 7) * 0.8}s`, animationDuration: `${7 + (i % 5)}s` }} />)}</div>
      <div className="bfm-cs-bar top" /><div className="bfm-cs-bar bot" />

      <div className="bfm-cs-main">
        <div className={`bfm-cs-stage${speaker ? " speaking" : ""}`}>
          <div className="bfm-cs-table">
            <svg className="bfm-cs-map" viewBox="0 0 100 80" preserveAspectRatio="none">
              <rect x="2" y="2" width="96" height="76" rx="3" fill="#D9C49A" stroke="#8A6B3A" strokeWidth="1.5" />
              <path d="M8,58 Q28,40 50,52 T94,28" stroke="#7FA8C9" strokeWidth="2" fill="none" opacity="0.65" />
              <path d="M8,22 L30,13 L54,24 L78,15" stroke="#8A6B3A" strokeWidth="1" fill="none" opacity="0.5" strokeDasharray="2 2" />
              {stats.map((x, i) => { const mp = mpos(i); const mom = done7(x.f.id); return (
                <g key={x.f.id} className="bfm-cs-marker" onClick={(e) => { e.stopPropagation(); const c = cns(x); setPinged({ who: x.f.id, t: c.t, doctrine: c.d, fid: x.f.id }); }}>
                  <line x1={mp.x} y1={mp.y} x2={mp.x} y2={mp.y - 8} stroke="#5C4326" strokeWidth="1.2" />
                  <path d={`M${mp.x},${mp.y - 8} l7,2.2 l-7,2.2 z`} fill={x.f.color} />
                  <circle cx={mp.x} cy={mp.y} r={Math.min(4.6, 1.6 + x.n * 0.5)} fill={x.f.color} opacity="0.85" className={x.od ? "od" : ""} />
                  {/* war-council-viz: momentum tint — a small green pip above advancing fronts (done7>0) */}
                  {mom > 0 && <circle cx={mp.x + 4} cy={mp.y - 4} r="1.4" fill="#5FD68C" opacity="0.95" />}
                  <text x={mp.x} y={mp.y + 1.3} fontSize="3.6" fill="#2A2014" fontWeight="700" textAnchor="middle">{x.n}</text>
                </g>
              ); })}
            </svg>
          </div>
          <div className={`bfm-cs-wiz${ln && ln.who === "wiz" ? " speaking" : ""}`}><Wizard mood={ln && ln.who === "wiz" ? "cast" : "idle"} size={150} /></div>
          {stats.slice(0, 7).map((x, i) => (
            <div key={x.f.id} className={`bfm-cs-knight ${speaker && speaker.id === x.f.id ? "talking" : ""}`}
              style={{ left: `${20 + i * 11}%`, bottom: `${i % 2 ? 44 : 30}%`, zIndex: i % 2 ? 1 : 3 }}
              onClick={(e) => { e.stopPropagation(); const c = cns(x); setPinged({ who: x.f.id, t: c.t, doctrine: c.d, fid: x.f.id }); }}>
              <KnightSprite color={x.f.color} size={i % 2 ? 58 : 74} tier={gearOf(x.f.id)} fancy={fancyIds.has(x.f.id)} />
              <span className="bfm-cs-kname">{kname(x.f).split(" ").slice(-1)[0]}</span>
            </div>
          ))}
        </div>

        <div className="bfm-cs-side" onClick={(e) => e.stopPropagation()}>
          <div className="bfm-cs-sidetitle">{"\u2694\uFE0F"} ORDER OF MARCH</div>
          {/* war-council-viz: a one-line realm readout (totals + heaviest-front share)
              turns the council into an at-a-glance command dashboard. All derived from
              already-computed totals \u2014 no storage/protocol change. */}
          {ranked.length > 0 && (
            <div className="bfm-cs-realm">{totalOpen} open {"\u00b7"} <span className={totalOd ? "hot" : ""}>{totalOd} overdue</span> {"\u00b7"} top front carries {heavyShare}%</div>
          )}
          {ranked.slice(0, 5).map((x, i) => {
            const d7 = done7(x.f.id);
            const loadPct = ranked[0] && ranked[0].n ? Math.round((x.n / ranked[0].n) * 100) : 0;
            const odPct = x.n ? Math.round((x.od / x.n) * 100) : 0;
            const isStalled = x.n >= 2 && d7 === 0;
            return (
            <div key={x.f.id} className="bfm-cs-rank" style={{ "--rk": i, animationDelay: (i * 0.06) + "s" }}>
              <div className="bfm-cs-rankhead">
                <span className="bfm-cs-ranknum">{i + 1}</span>
                <KnightSprite color={x.f.color} size={17} detail="low" tier={gearOf(x.f.id)} fancy={fancyIds.has(x.f.id)} />
                <span className="bfm-cs-rankname">{x.f.name}</span>
                {d7 > 0 ? <span className="bfm-cs-mom up" title={`${d7} struck down in the last 7 days`}>{"\u25B2"}{d7}</span>
                  : isStalled ? <span className="bfm-cs-mom stalled" title="No orders struck down in 7 days">{"\u00b7"}stalled</span> : null}
              </div>
              {/* load bar: width \u221D this front's open load vs the heaviest; the inner red
                  segment is the overdue share, so heaviest+latest fronts read instantly. */}
              <div className="bfm-cs-loadbar" style={{ "--w": loadPct + "%" }} aria-hidden="true">
                <i className="fill" style={{ background: x.f.color }}>{odPct > 0 && <b className="od" style={{ width: odPct + "%" }} />}</i>
              </div>
              <span className="bfm-cs-rankmeta">{x.p1 ? `${x.p1} P1 \u00b7 ` : ""}{x.od ? `${x.od} late \u00b7 ` : ""}{x.n} open</span>
            </div>
          ); })}
          {!ranked.length && <div className="bfm-cs-rankmeta" style={{ padding: "6px 2px" }}>All fields clear.</div>}
          {strike && <div className="bfm-cs-strike">FIRST STRIKE: {short(strike.title, 44)}</div>}
        </div>
      </div>

      <div className="bfm-cs-dialog" key={(pinged ? "p" + pinged.who : "s" + step) + phase}>
        <div className="bfm-cs-portrait" aria-hidden="true">
          {speaker
            ? <KnightSprite color={speaker.color} size={46} tier={gearOf(speaker.id)} fancy={fancyIds.has(speaker.id)} />
            : <Wizard mood="cast" size={50} />}
        </div>
        <div className="bfm-cs-dialogtext">
          {pinged && pinged.doctrine && <span className="bfm-cs-doctrine">{"\u2694\uFE0F"} {pinged.doctrine}</span>}
          {!speaker && ln && ln.who === "wiz" && <b>{"\u{1F9D9}"} Archmage: </b>}
          {ln ? ln.t : ""}
          {pinged && pinged.fid && onMarchFront && <button className="bfm-cs-march" onClick={(e) => { e.stopPropagation(); onMarchFront(pinged.fid); }}>March on this front {"\u2192"}</button>}
          {!pinged && step < lines.length - 1 && <span className="bfm-cs-hint">{"\u25b8"} click</span>}
        </div>
      </div>
      {log.length > 0 && <div className="bfm-cs-log" onClick={(e) => e.stopPropagation()}>{log.map((l, i) => <div key={i}><b>You:</b> {l.t}</div>)}</div>}

      <div className="bfm-cs-actions" onClick={(e) => e.stopPropagation()}>
        <input ref={inRef} className="bfm-cs-input" placeholder="Address the council \u2014 context, priorities, decrees\u2026"
          onKeyDown={(e) => { if (e.key === "Enter") speak(); }} />
        <button className="bfm-ghost" onClick={speak}>Speak</button>
        {/* r3(#4): skip past the current line without answering (disabled once we're on the last line and nothing is pinged). */}
        <button className="bfm-ghost" onClick={skip} disabled={!pinged && step >= lines.length - 1} title="Skip this line">Skip {"\u00BB"}</button>
        {phase === "council"
          ? <button className="bfm-btn" onClick={onProceed}>{"\u2694\uFE0F"} Begin the rounds {"\u2192"}</button>
          : <button className="bfm-btn" onClick={onAdjourn}>{"\u{1F3F0}"} Adjourn</button>}
      </div>
    </div>
  );
}

function Wizard({ mood, size = 92 }) {
  const gid = useMemo(() => "wz" + Math.random().toString(36).slice(2, 7), []);
  return (
    <span className="bfm-wizwrap2"><span className="bfm-wizaura" /><svg className={`wiz ${mood}`} viewBox="0 0 140 150" width={size} height={Math.round(size * 1.065)} aria-label="Battle wizard" style={{ overflow: "visible" }}>
      <defs>
        <linearGradient id={gid + "r"} x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0%" stopColor="#7B5BC4" /><stop offset="55%" stopColor="#5B3FA8" /><stop offset="100%" stopColor="#3E2C73" />
        </linearGradient>
        <linearGradient id={gid + "h"} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0%" stopColor="#8A66D6" /><stop offset="100%" stopColor="#54409A" />
        </linearGradient>
        <radialGradient id={gid + "f"} cx="0.4" cy="0.35" r="0.8">
          <stop offset="0%" stopColor="#FFF6D0" /><stop offset="35%" stopColor="#FFC65A" /><stop offset="70%" stopColor="#FF8C2B" /><stop offset="100%" stopColor="#D64516" />
        </radialGradient>
        <radialGradient id={gid + "o"} cx="0.35" cy="0.3" r="0.9">
          <stop offset="0%" stopColor="#EAF7FF" /><stop offset="55%" stopColor="#9FD8FF" /><stop offset="100%" stopColor="#4D9DE0" />
        </radialGradient>
        <filter id={gid + "g"} x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="2.6" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      {/* ground shadow + rotating rune aura */}
      <ellipse className="wshadow" cx="70" cy="145" rx="34" ry="5.5" fill="#1A2129" opacity="0.3" />
      <circle className="aura" cx="70" cy="96" r="48" fill="none" stroke="#B79CE8" strokeWidth="1.6" strokeDasharray="3 9" opacity="0.35" />
      <g className="worbit"><circle cx="70" cy="50" r="2.4" fill="#9FD8FF" opacity="0.9" /><circle cx="70" cy="142" r="1.8" fill="#FFC65A" opacity="0.85" /></g>
      <circle className="aura2" cx="70" cy="96" r="40" fill="none" stroke="#7B5BC4" strokeWidth="1.2" strokeDasharray="2 7" opacity="0.3" />
      <g className="wrunes" fill="#B79CE8" fontSize="7" fontFamily="serif">
        <text className="wr r1" x="46" y="118">{"\u16DF"}</text>
        <text className="wr r2" x="92" y="108">{"\u16B1"}</text>
        <text className="wr r3" x="56" y="98">{"\u2726"}</text>
      </g>
      {/* staff */}
      <rect x="17" y="42" width="5" height="96" rx="2.5" fill="#6B4426" />
      <rect x="17" y="42" width="2" height="96" rx="1" fill="#8A5C36" />
      <path d="M14,38 Q20,28 27,37 Q24,42 20,42 Q16,42 14,38" fill="#4A3320" />
      <g filter={"url(#" + gid + "g)"}>
        <circle className="orb" cx="20.5" cy="35" r="8" fill={"url(#" + gid + "o)"} />
        <path className="orbswirl" d="M15,34 Q20.5,30 26,35 Q20.5,38 15,34" fill="none" stroke="#fff" strokeWidth="1.3" opacity="0.8" strokeLinecap="round" />
      </g>
      {/* v26 anim: orb charge glint — rests hidden, pulses while mood='think' (charging) */}
      <circle className="wiz-charge" cx="20.5" cy="35" r="8" fill="none" stroke="#EAF7FF" strokeWidth="1.4" opacity="0" />
      <path className="wcape" d="M64,58 Q40,92 44,134 L60,122 Q57,92 72,62 Z" fill="#2E2152" opacity="0.92" />
      {/* robe with hem sway + embroidered stars */}
      <path d="M70,56 L36,140 Q70,150 104,140 Z" fill={"url(#" + gid + "r)"} />
      <path d="M70,56 L36,140 Q52,145 70,146 Z" fill="#4D3590" opacity="0.65" />
      <g className="hem">
        <path d="M38,134 Q48,142 58,136 Q66,144 74,137 Q84,144 94,136 Q100,141 103,137 L104,140 Q70,150 36,140 Z" fill="#32245E" />
      </g>
      <path className="robestar s1" d="M56,98 l1.7,3.4 3.6,.5 -2.6,2.6 .6,3.6 -3.3,-1.7 -3.2,1.7 .6,-3.6 -2.7,-2.6 3.7,-.5 Z" fill="#C9B3F2" opacity="0.85" transform="scale(.62) translate(34,60)" />
      <path className="robestar s2" d="M84,112 l1.4,2.8 3,.4 -2.2,2.2 .5,3 -2.7,-1.4 -2.7,1.4 .5,-3 -2.2,-2.2 3,-.4 Z" fill="#C9B3F2" opacity="0.7" transform="scale(.7) translate(26,40)" />
      <circle className="robestar s3" cx="63" cy="124" r="1.6" fill="#C9B3F2" opacity="0.8" />
      {/* belt + buckle */}
      <rect x="45" y="109" width="50" height="7.5" rx="3.5" fill="#3E2C73" />
      <rect x="64" y="107.5" width="12" height="10.5" rx="2.5" fill="#D9B36A" />
      <rect x="67" y="110" width="6" height="5.5" rx="1.2" fill="#3E2C73" />
      {/* arms + hands */}
      <path d="M55,78 Q36,76 26,69" stroke={"url(#" + gid + "r)"} strokeWidth="11.5" strokeLinecap="round" fill="none" />
      <path d="M86,78 Q100,66 108,54" stroke={"url(#" + gid + "r)"} strokeWidth="11.5" strokeLinecap="round" fill="none" />
      <circle cx="25" cy="68" r="6" fill="#F2C49B" />
      <circle cx="109" cy="53" r="6" fill="#F2C49B" />
      {/* wizx: sleeve cuffs (deep-robe band where sleeve meets wrist) + a soft front robe-fold highlight. Static detail, no animation. */}
      <g className="wcuff">
        <path d="M30,72 Q25,67 22,63" stroke="#3E2C73" strokeWidth="13" strokeLinecap="round" fill="none" />
        <path d="M30,72 Q25,67 22,63" stroke="#7B5BC4" strokeWidth="2.4" strokeLinecap="round" fill="none" opacity="0.55" />
        <path d="M104,57 Q108,52 111,48" stroke="#3E2C73" strokeWidth="13" strokeLinecap="round" fill="none" />
        <path d="M104,57 Q108,52 111,48" stroke="#7B5BC4" strokeWidth="2.4" strokeLinecap="round" fill="none" opacity="0.55" />
      </g>
      <path className="wfold" d="M70,62 Q66,98 60,136" stroke="#8A66D6" strokeWidth="1.8" strokeLinecap="round" fill="none" opacity="0.4" />
      <path className="wfold" d="M78,70 Q82,100 90,134" stroke="#3E2C73" strokeWidth="2.2" strokeLinecap="round" fill="none" opacity="0.45" />
      {/* living fireball: layered flames + rising embers */}
      <g className="fire" filter={"url(#" + gid + "g)"}>
        <path className="fl1" d="M115,28 Q124,38 123,46 Q123,56 115,57 Q107,56 107,46 Q106,38 115,28" fill={"url(#" + gid + "f)"} />
        <path className="fl2" d="M115,35 Q120,41 119,47 Q119,53 115,53.5 Q111,53 111,47 Q110,41 115,35" fill="#FFC65A" />
        <circle className="flcore" cx="115" cy="47" r="3.6" fill="#FFF6D0" />
      </g>
      {/* fx-3: denser rising embers (5 dots, staggered + curved drift via v26-wiz-ember*) */}
      <circle className="femb e1" cx="112" cy="34" r="1.7" fill="#FF8C2B" opacity="0" />
      <circle className="femb e2" cx="118" cy="32" r="1.4" fill="#FFC65A" opacity="0" />
      <circle className="femb e3" cx="115" cy="30" r="1.2" fill="#FFF3C2" opacity="0" />
      <circle className="femb e4" cx="113" cy="33" r="1.3" fill="#FFC65A" opacity="0" />
      <circle className="femb e5" cx="117" cy="31" r="1" fill="#FF8C2B" opacity="0" />
      {/* v26 anim: cast-wave glint — rests hidden, expands once when mood='cast' */}
      <circle className="wiz-castwave" cx="115" cy="44" r="6" fill="none" stroke="#FFC65A" strokeWidth="2" opacity="0" />
      <circle className="burst" cx="115" cy="44" r="13" fill="none" stroke="#FF8C2B" strokeWidth="3" />
      {/* head */}
      <circle cx="70" cy="44" r="17" fill="#F2C49B" />
      <path d="M55,38 Q60,33 70,33 Q80,33 85,38 Q80,30 70,30 Q60,30 55,38" fill="#E8B286" opacity="0.6" />
      {/* beard */}
      <path d="M52,46 Q48,66 53,74 Q58,80 70,79 Q82,80 87,74 Q92,66 88,46 Q82,60 70,57 Q58,60 52,46" fill="#F2F2F7" />
      <path d="M56,52 Q60,62 66,66 M84,52 Q80,62 74,66" stroke="#D8D8E4" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <path d="M58,50 Q64,56 70,53 Q76,56 82,50" fill="none" stroke="#D8D8E2" strokeWidth="2" />
      {/* eyes */}
      <g className="eye"><circle cx="63" cy="41" r="4.5" fill="#fff" /><circle className="pupil" cx="63.6" cy="41.5" r="2" fill="#1A2129" /><circle cx="64.4" cy="40.6" r="0.7" fill="#fff" /></g>
      <g className="eye"><circle cx="78" cy="41" r="4.5" fill="#fff" /><circle className="pupil" cx="78.6" cy="41.5" r="2" fill="#1A2129" /><circle cx="79.4" cy="40.6" r="0.7" fill="#fff" /></g>
      <rect className="brow bl" x="57" y="33.5" width="10" height="3" rx="1.5" fill="#F2F2F7" />
      <rect className="brow br" x="73" y="33.5" width="10" height="3" rx="1.5" fill="#F2F2F7" />
      <circle cx="70.5" cy="47" r="3.4" fill="#E8A87C" />
      {/* hat with curl + charm */}
      <path d="M70,3 Q82,-1 80,9 Q77,16 88,33 L47,34 Q62,16 70,3" fill={"url(#" + gid + "h)"} />
      {/* wizx: transient 'cast' flourishes — rest hidden (opacity 0), animated once by .wiz.cast rules. */}
      <path className="wizx-sweep" d="M100,60 Q120,52 132,40 Q126,62 110,74 Q104,70 100,60" fill="#7B5BC4" opacity="0" />
      <g className="wizx-hatburst" opacity="0" stroke="#FFF6D0" strokeWidth="1.5" strokeLinecap="round">
        <line x1="79" y1="-2" x2="79" y2="14" />
        <line x1="71" y1="6" x2="87" y2="6" />
        <line x1="73.5" y1="0.5" x2="84.5" y2="11.5" />
        <line x1="73.5" y1="11.5" x2="84.5" y2="0.5" />
      </g>
      <circle className="hatstar" cx="79" cy="6" r="2.6" fill="#FFC65A" filter={"url(#" + gid + "g)"} />
      <rect x="49" y="28.5" width="42" height="6.5" rx="2" fill="#3E2C73" />
      <rect x="66" y="28" width="8" height="7.5" rx="1.5" fill="#D9B36A" />
      <ellipse cx="70" cy="35" rx="31" ry="6" fill={"url(#" + gid + "h)"} />
      <ellipse cx="70" cy="33.6" rx="31" ry="5" fill="#7B5BC4" opacity="0.45" />
    </svg><span className="bfm-wizspark s1" /><span className="bfm-wizspark s2" /><span className="bfm-wizspark s3" /></span>
  );
}

function DragonSprite() {
  const gid = useMemo(() => "dr" + Math.random().toString(36).slice(2, 7), []);
  return (
    <svg viewBox="0 0 220 110" width="200" height="100" style={{ overflow: "visible" }}>
      <defs>
        <linearGradient id={gid + "b"} x1="0" y1="0" x2="0.25" y2="1">
          <stop offset="0%" stopColor="#6FBE8E" /><stop offset="48%" stopColor="#4E9C72" /><stop offset="100%" stopColor="#2F6B4C" />
        </linearGradient>
        <linearGradient id={gid + "w"} x1="0" y1="0" x2="0.2" y2="1">
          <stop offset="0%" stopColor="#3E7D5A" /><stop offset="100%" stopColor="#27563D" />
        </linearGradient>
        <radialGradient id={gid + "f"} cx="0.25" cy="0.5" r="0.85">
          <stop offset="0%" stopColor="#FFF6D0" /><stop offset="32%" stopColor="#FFC65A" /><stop offset="68%" stopColor="#FF8C2B" /><stop offset="100%" stopColor="#D64516" />
        </radialGradient>
        <linearGradient id={gid + "wm"} x1="0" y1="0" x2="0.65" y2="0.9">
          <stop offset="0%" stopColor="#A7E6C0" stopOpacity="0.92" /><stop offset="40%" stopColor="#4E9C72" /><stop offset="100%" stopColor="#1F4630" />
        </linearGradient>
      </defs>
      {/* far wing (behind body) — slightly darker, lags the front wing */}
      <g className="dwing dwing-far"><path d="M96,48 Q66,8 30,18 Q44,34 58,40 Q74,44 84,54 Z" fill="#2F6B4C" opacity="0.85" /></g>
      {/* tail: tapering body + spade tip */}
      <path d="M40,64 Q18,66 5,80 Q4,72 14,66 Q26,60 40,60 Z" fill={"url(#" + gid + "b)"} />
      <path d="M9,78 Q-2,80 -6,72 Q2,72 6,68 Q4,76 14,74 Q9,82 9,78 Z" fill="#2F6B4C" />
      {/* body: layered gradient with a belly highlight */}
      <path d="M34,62 Q62,40 112,46 Q158,51 192,40 Q186,60 152,68 Q96,80 52,74 Q38,72 34,62 Z" fill={"url(#" + gid + "b)"} />
      <path d="M52,70 Q96,78 150,66 Q126,74 96,74 Q66,74 52,70 Z" fill="#6FBE8E" opacity="0.5" />
      {/* back ridge spikes */}
      <path d="M70,50 l5,-9 5,9 Z M88,47 l6,-10 5,10 Z M108,46 l6,-10 5,10 Z M130,47 l6,-9 5,10 Z M152,49 l5,-9 6,9 Z" fill="#27563D" />
      {/* neck + head */}
      <path d="M178,46 Q198,38 210,30 Q220,34 217,44 Q213,54 200,56 Q188,56 178,52 Z" fill={"url(#" + gid + "b)"} />
      {/* horns */}
      <path d="M198,30 Q200,18 208,14 Q204,22 206,30 Z" fill="#D9B36A" />
      <path d="M206,31 Q210,21 218,19 Q212,27 213,33 Z" fill="#D9B36A" />
      {/* jaw + eye */}
      <path d="M205,48 Q216,46 222,50 Q216,55 206,54 Z" fill="#2F6B4C" />
      <circle cx="206" cy="42" r="2.7" fill="#1A2129" /><circle cx="207" cy="41.2" r="0.9" fill="#FFF" opacity="0.85" />
      {/* near wing (in front) — segmented membrane with veins */}
      <g className="dwing">
        <path d="M98,50 Q70,2 30,12 Q40,28 52,34 Q44,40 58,44 Q52,50 70,52 Q66,58 86,58 Z" fill={"url(#" + gid + "wm)"} />
        <path d="M92,50 Q70,16 40,18 Q56,30 64,38 Q58,46 74,50 Z" fill="#BFF0D2" opacity="0.22" />
        <path d="M86,56 Q66,30 34,14 M86,56 Q60,32 50,34 M86,56 Q58,42 58,44 M86,56 Q66,50 70,52" stroke="#1F4630" strokeWidth="1.4" fill="none" strokeLinecap="round" opacity="0.7" />
        <path d="M30,12 Q60,18 98,50" stroke="#27563D" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      </g>
      {/* layered flame breath — outer slow tongue + inner fast core */}
      <g className="dflame-out">
        <path d="M208,46 Q230,34 246,46 Q230,58 208,53 Q222,49 208,46" fill={"url(#" + gid + "f)"} opacity="0.5" />
      </g>
      <g className="dflame">
        <path d="M210,46 Q224,38 234,46 Q224,54 210,52 Q218,49 210,46" fill={"url(#" + gid + "f)"} opacity="0.95" />
        <path d="M210,46 Q220,42 227,46 Q220,50 210,48 Z" fill="#FFC65A" />
        <circle cx="214" cy="46.5" r="2.1" fill="#FFF6D0" />
      </g>
    </svg>
  );
}

/* ═══════════════ momentum ═══════════════ */

const MOMENTUM_LEVELS = [[0, "COLD", "#8B948E"], [1, "EMBERS", "#B07D2B"], [20, "WARM", "#D9912B"], [40, "HOT", "#E0701F"], [65, "BLAZING", "#D64516"], [85, "INFERNO", "#C2185B"]];
const momentumLevel = (m) => { let lv = MOMENTUM_LEVELS[0]; for (const l of MOMENTUM_LEVELS) if (m >= l[0]) lv = l; return lv; };

function Cauldron({ momentum, gulping, onClick, innerRef }) {
  const [, label, color] = momentumLevel(momentum);
  const spinDur = momentum <= 0 ? 0 : Math.max(0.6, 9 - momentum * 0.082);
  const glow = `drop-shadow(0 0 ${4 + momentum / 5}px rgba(255,140,43,${0.12 + momentum / 120}))`;
  return (
    <button className={`bfm-cauldwrap ${gulping ? "gulp" : ""}`} onClick={onClick} ref={innerRef} title="Momentum cauldron — completions feed it, idleness cools it">
      <svg viewBox="0 0 90 96" width="64" height="68" style={{ filter: glow, overflow: "visible" }}>
        <g className="cfire" style={{ opacity: Math.min(1, 0.25 + momentum / 70) }}>
          <path d="M30,88 Q33,78 38,84 Q40,76 45,82 Q50,74 52,84 Q57,78 60,88 Z" fill="#FF8C2B" />
          <path d="M37,88 Q40,82 44,86 Q47,80 51,86 Q53,84 53,88 Z" fill="#FFC65A" />
        </g>
        <rect x="24" y="78" width="5" height="12" rx="2" fill="#23282E" transform="rotate(14 26 84)" />
        <rect x="61" y="78" width="5" height="12" rx="2" fill="#23282E" transform="rotate(-14 64 84)" />
        <path d="M12,38 Q12,82 45,82 Q78,82 78,38 Z" fill="#2B3138" />
        <path d="M12,38 Q12,82 45,82 Q45,40 12,38 Z" fill="#23282E" />
        <ellipse cx="45" cy="38" rx="34" ry="9" fill="#383F47" />
        <ellipse cx="45" cy="38" rx="28" ry="6.5" fill={color} opacity="0.92" />
        <g className="cswirl" style={{ animationDuration: spinDur ? `${spinDur}s` : undefined, animationPlayState: spinDur ? "running" : "paused" }}>
          <path d="M25,38 Q45,31 65,38" stroke="#FFF3C2" strokeWidth="2.5" fill="none" opacity="0.75" strokeLinecap="round" />
          <path d="M30,40 Q45,45 60,40" stroke="#FFE9DA" strokeWidth="2" fill="none" opacity="0.5" strokeLinecap="round" />
          <circle cx="58" cy="36" r="1.8" fill="#FFF3C2" opacity="0.9" />
        </g>
        <circle className="cb b1" cx="36" cy="36" r="2.2" fill="#FFF3C2" opacity="0" />
        <circle className="cb b2" cx="48" cy="37" r="1.7" fill="#FFE9DA" opacity="0" />
        <circle className="cb b3" cx="56" cy="36" r="2" fill="#FFF3C2" opacity="0" />
      </svg>
      <span key={label} className="bfm-cauldlbl" style={{ color }}>{momentum} · {label}</span>
    </button>
  );
}

/* ═══════════════ pressure ═══════════════ */

function frontPressure(frontId, items) {
  const t = todayStr();
  let w = 0, overdue = false;
  for (const it of items) {
    if (it.frontId !== frontId || it.status !== "open") continue;
    let b = 4 - (it.priority || 2);
    if (it.due) {
      if (it.due < t) { b *= 2; overdue = true; }
      else if (it.due <= addDaysStr(t, 2)) b *= 1.5;
    }
    w += b;
  }
  return { w, overdue, seg: Math.min(10, Math.round(w)) };
}
function PressureBar({ p, color, frontId, striking, goblinFx, onGoblin }) {
  const n = Math.min(8, p.seg);
  return (
    <span className="bfm-pressure scene" title={`${n ? n + " task goblin" + (n > 1 ? "s" : "") + " assault this front" : "front at peace"} · load ${p.w.toFixed(1)}${p.overdue ? " · OVERDUE — they breach the walls!" : ""}`}>
      <KnightSprite color={color} size={20} pose={striking ? "strike" : (n ? "fight" : "idle")} detail="low" />
      {n > 0 && <span className="bfm-fray">{"\u2726"}</span>}
      {n === 0 ? <span className="bfm-peace">🏰</span> : Array.from({ length: n }).map((_, i) => {
        const key = frontId + ":" + i;
        const cls = goblinFx && goblinFx.key === key ? " " + goblinFx.kind : "";
        return onGoblin
          ? <span key={i} className={`bfm-goblinhit${cls}`} role="button" tabIndex={-1} aria-label="Strike goblin"
              onPointerDown={(e) => onGoblin(frontId, i, e)}><GoblinSprite size={14} i={i} /></span>
          : <GoblinSprite key={i} size={14} i={i} />;
      })}
      {p.overdue && n > 0 && <span className="bfm-clash">✦</span>}
    </span>
  );
}

/* ═══════════════ small bits ═══════════════ */

const PTag = ({ p }) => <span key={p} className={`bfm-ptag p${p}`}>P{p}</span>;
function FrontChip({ front, onClick }) {
  if (!front) return null;
  return <button className="bfm-chip" onClick={onClick} style={{ borderColor: front.color, color: front.color }}>{front.name}</button>;
}

/* ═══════════════ task row ═══════════════ */

function TaskRow({ it, front, onToggle, onEdit, onFront, onSnooze, onGcal, onDelete, showFront = true, aiNote, burning, culling, spawned, scorched, levitating, subCount = 0, subTotal = 0, isSub = false, subIndex = 0, expanded = false, onToggleExpand, onAddSub, onObjection }) {
  const t = todayStr();
  const overdue = it.status === "open" && it.due && it.due < t;
  const dueToday = it.status === "open" && it.due === t;
  const dep = it.status === "open" && DEP_RE.test(it.notes || "");
  const [addingSub, setAddingSub] = useState(false); // design-r3-1: inline +subtask input
  const [subText, setSubText] = useState("");
  const commitSub = () => { const v = subText.trim(); if (v && onAddSub) onAddSub(it.id, v); setSubText(""); setAddingSub(false); };
  const canAddSub = onAddSub && it.type === "task" && !it.parentId;
  return (
    <div className={`bfm-row ${isSub ? "sub" : ""} ${it.status === "done" ? "done" : ""} ${burning ? "burning" : ""} ${culling ? "culling" : ""} ${spawned ? "spawn" : ""} ${scorched ? "scorch" : ""} ${levitating ? "levitate" : ""}`} data-iid={it.id} style={isSub ? { animationDelay: `${Math.min(subIndex, 8) * 0.04}s` } : undefined}>
      <button className={`bfm-chk ${it.status === "done" ? "done" : ""}`} aria-label={it.status === "done" ? "Mark open" : "Mark done"} onClick={() => onToggle(it.id)}
        style={{ borderColor: front?.color || INK, background: it.status === "done" ? (front?.color || INK) : "transparent" }}>
        {it.status === "done" ? <span className="bfm-chkglyph">✓</span> : ""}
      </button>
      <div className="bfm-rowmain" onClick={() => onEdit(it)}>
        <div className="bfm-rowtitle">
          {it.type === "event" && <span className="bfm-evtag">EVT</span>}
          {dep && <span className="bfm-deptag" title="Dependency noted">⛓</span>}
          {it.title}
        </div>
        {(it.notes || aiNote) && <div className="bfm-rownote">{aiNote ? `↯ ${aiNote}` : it.notes}</div>}
      </div>
      <div className="bfm-rowmeta">
        {onDelete && <button className="bfm-snz" title="Delete (undoable)" onClick={() => onDelete(it.id)}>{"\u{1F5D1}"}</button>}
        {onObjection && <button className="bfm-snz bfm-objbtn" title="Draft a follow-up / objection-handling message" onClick={(e) => { e.stopPropagation(); onObjection(it); }}>{"⚔"}</button>}
        {onGcal && it.type === "event" && it.due && (it.gcalId
          ? <span className="bfm-est bfm-syncok" style={{ color: "#4285F4", fontWeight: 700 }} title="On Google Calendar">G✓</span>
          : <button className="bfm-snz" style={{ opacity: 1, color: "#4285F4", borderColor: "#B8CFF5" }} title="Push to Google Calendar" onClick={() => onGcal(it)}>→G</button>)}
        {it.status === "open" && <button className="bfm-snz" title="Push 1 day" onClick={() => onSnooze(it.id)}>+1d</button>}
        {it.estMin ? <span className="bfm-est">~{fmtMin(it.estMin)}</span> : null}
        {it.recurrence && it.recurrence !== "none" ? <span className="bfm-est" title={`Repeats ${it.recurrence}`}>{"↻"} {it.recurrence}</span> : null}
        {subTotal ? (onToggleExpand
          ? <button className={`bfm-est bfm-subchip ${expanded ? "open" : ""}`} title={`Subtasks: ${subTotal - subCount}/${subTotal} done — click to ${expanded ? "collapse" : "expand"}`} onClick={(e) => { e.stopPropagation(); onToggleExpand(it.id); }}><span className="bfm-subchev">{"\u25b8"}</span> {subTotal - subCount}/{subTotal}</button>
          : <span className="bfm-est" title={`Subtasks: ${subTotal - subCount}/${subTotal} done — click the task to manage`}>{"\u25b8"} {subTotal - subCount}/{subTotal}</span>) : null}
        {showFront && <FrontChip front={front} onClick={() => onFront && onFront(front.id)} />}
        {it.due && (
          <span className="bfm-due" key={it.due} style={{ color: overdue ? SIGNAL : dueToday ? INK : "#6B7470", fontWeight: overdue || dueToday ? 700 : 500 }}>
            {overdue ? "OVERDUE · " : ""}{fmtDate(it.due)}{it.time ? ` ${it.time}` : ""}
          </span>
        )}
        {it.type === "task" && <PTag p={it.priority} />}
      </div>
      {canAddSub && (
        <div className="bfm-rowsubadd" onClick={(e) => e.stopPropagation()}>
          {addingSub ? (
            <input className="bfm-input bfm-rowsubinput" autoFocus placeholder="New subtask…" value={subText}
              onChange={(e) => setSubText(e.target.value)}
              onBlur={() => { if (subText.trim()) commitSub(); else setAddingSub(false); }}
              onKeyDown={(e) => { if (e.key === "Enter") commitSub(); else if (e.key === "Escape") { setSubText(""); setAddingSub(false); } }} />
          ) : (
            <button className="bfm-rowsubbtn" onClick={() => setAddingSub(true)}>+ subtask</button>
          )}
        </div>
      )}
    </div>
  );
}

/* ═══════════════ modal a11y (usab-1) ═══════════════ */
// Focus-trap + focus-restore hook for dialog modals. Returns a ref for the modal root.
// Additive: callers attach role='dialog' aria-modal='true' themselves. Escape stays
// handled by the existing global keydown listener; this only manages Tab/Shift+Tab + focus.
function useModalA11y() {
  const modalRef = useRef(null);
  useEffect(() => {
    const prevActive = document.activeElement;
    const root = modalRef.current;
    const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';
    if (root) {
      const first = root.querySelector(FOCUSABLE);
      if (first) { try { first.focus(); } catch { /* noop */ } }
    }
    const onKey = (e) => {
      if (e.key !== "Tab" || !modalRef.current) return;
      const nodes = Array.from(modalRef.current.querySelectorAll(FOCUSABLE)).filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (!nodes.length) return;
      const firstN = nodes[0], lastN = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === firstN) { e.preventDefault(); lastN.focus(); }
      else if (!e.shiftKey && document.activeElement === lastN) { e.preventDefault(); firstN.focus(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (prevActive && typeof prevActive.focus === "function") { try { prevActive.focus(); } catch { /* noop */ } }
    };
  }, []);
  return modalRef;
}

function BugsModal({ bugLog, onClear, onClose }) {
  const modalRef = useModalA11y();
  return (
    <div className="bfm-backdrop" onClick={onClose}>
      <div className="bfm-modal" onClick={(e) => e.stopPropagation()} ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="bfm-bugsmodal-head">
        <div className="bfm-modalhead" id="bfm-bugsmodal-head">{"\u{1F41E}"} Bug report ({bugLog.current.length})</div>
        <div className="bfm-empty" style={{ paddingTop: 0 }}>Tap the log to select it all, copy, and paste it to your developer for source-level diagnosis.</div>
        <textarea className="bfm-bugta" readOnly value={bugLog.current.map((b) => `[${b.t}] ${b.where}: ${b.msg}`).join("\n") || "No bugs logged. Suspiciously clean."} onFocus={(e) => e.target.select()} />
        <div className="bfm-modalfoot">
          <button className="bfm-ghost danger" onClick={onClear}>Clear log</button>
          <button className="bfm-btn" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════ editor modal ═══════════════ */

const EST_OPTS = [["", "no est."], [15, "15m"], [30, "30m"], [45, "45m"], [60, "1h"], [90, "1.5h"], [120, "2h"], [180, "3h"], [240, "4h"]];

function ItemModal({ draft, fronts, onSave, onDelete, onClose, onFocus, subs = [], onQuickSub, onToggleSub, onOpenSub, onDeleteSub, allItems = [] }) {
  const [subText, setSubText] = useState("");
  const [d, setD] = useState(draft);
  const [dueNL, setDueNL] = useState(""); // prod-2: natural-language due, native picker stays source of truth
  const set = (k, v) => setD((p) => ({ ...p, [k]: v }));
  const applyDueNL = () => {
    const raw = dueNL.trim();
    if (!raw) return;
    const parsed = parseDue(raw);
    if (parsed) { set("due", parsed); setDueNL(""); }
  };
  // prod-2: resolve a due phrase from the title ONLY at Save (never mutate title mid-typing).
  const commitSave = () => {
    let out = d;
    if (!out.due) {
      const { text, due } = stripDuePhrase(out.title);
      if (due) out = { ...out, title: text || out.title, due };
    }
    onSave(out);
  };
  const modalRef = useModalA11y();
  return (
    <div className="bfm-backdrop" onClick={onClose}>
      <div className="bfm-modal" onClick={(e) => e.stopPropagation()} ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="bfm-itemmodal-head">
        <div className="bfm-modalhead" id="bfm-itemmodal-head">{d.id ? "Edit" : "New"} {d.type}</div>
        {d.id && d.type === "task" && d.status === "open" && onFocus && (
          <div className="bfm-focusline">
            <span>{"\u{1F3AF}"} One enemy at a time — lock in and slay this.</span>
            <button className="bfm-btn" onClick={() => onFocus(d.id)}>Start focus</button>
          </div>
        )}
        {d.id && d.type === "task" && (
          <div className="bfm-subs">
            <div className="bfm-lbl">SUBTASKS{subs.length ? ` (${subs.filter((x) => x.status === "open").length} open)` : ""}</div>
            {subs.map((x) => (
              <div key={x.id} className={`bfm-subrow ${x.status === "done" ? "done" : ""}`}>
                <button className="bfm-subcheck" onClick={() => onToggleSub(x.id)}>{x.status === "done" ? <span className="bfm-chkglyph">✓</span> : ""}</button>
                <span className="bfm-subtitle" onClick={() => onOpenSub(x)} title="Open — subtasks can hold their own subtasks">{x.title}</span>
                <button className="bfm-snz" title="Delete subtask" onClick={() => onDeleteSub(x.id)}>{"\u{1F5D1}"}</button>
              </div>
            ))}
            <div className="bfm-subadd">
              <input className="bfm-input" placeholder="Add a subtask…" value={subText} onChange={(e) => setSubText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && subText.trim()) { onQuickSub(subText.trim()); setSubText(""); } }} />
              <button className="bfm-ghost" onClick={() => { if (subText.trim()) { onQuickSub(subText.trim()); setSubText(""); } }}>+ Add</button>
            </div>
          </div>
        )}
        <input className="bfm-input" autoFocus placeholder={d.type === "event" ? "Event title" : "Task title"} value={d.title}
          onChange={(e) => set("title", e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && d.title.trim()) commitSave(); }} />
        <div className="bfm-fieldrow">
          <select className="bfm-select" value={d.frontId} onChange={(e) => set("frontId", e.target.value)}>
            {fronts.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <div className="bfm-toggle">
            {["task", "event"].map((tp) => <button key={tp} className={d.type === tp ? "on" : ""} onClick={() => set("type", tp)}>{tp}</button>)}
          </div>
        </div>
        {d.type === "task" && (
          <div className="bfm-fieldrow">
            <span className="bfm-lbl">Priority</span>
            <div className="bfm-toggle">
              {[1, 2, 3].map((p) => <button key={p} className={d.priority === p ? "on" : ""} onClick={() => set("priority", p)}>P{p}</button>)}
            </div>
            <span className="bfm-lbl" style={{ marginLeft: 8 }}>Est.</span>
            <select className="bfm-select" style={{ width: 92, flex: "none" }} value={d.estMin || ""} onChange={(e) => set("estMin", e.target.value ? Number(e.target.value) : null)}>
              {EST_OPTS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}
            </select>
          </div>
        )}
        {d.type === "task" && (
          <div className="bfm-fieldrow">
            <span className="bfm-lbl">Repeat</span>
            <select className="bfm-select" value={d.recurrence || "none"} onChange={(e) => set("recurrence", e.target.value)}>
              {[["none", "once"], ["daily", "daily"], ["weekdays", "weekdays"], ["weekly", "weekly"], ["monthly", "monthly"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        )}
        <div className="bfm-fieldrow">
          <input type="date" className="bfm-input" style={{ flex: 1 }} value={d.due || ""} onChange={(e) => set("due", e.target.value || null)} />
          <input type="time" className="bfm-input" style={{ width: 112 }} value={d.time || ""} onChange={(e) => set("time", e.target.value || null)} />
          {d.due && <button className="bfm-ghost" onClick={() => { set("due", null); set("time", null); }}>clear</button>}
        </div>
        <input className="bfm-input" placeholder="e.g. fri, tomorrow, next week" value={dueNL}
          onChange={(e) => setDueNL(e.target.value)} onBlur={applyDueNL}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyDueNL(); } }} />
        {d.type === "event" && d.due && !d.gcalId && (
          <label className="bfm-fieldrow" style={{ fontSize: 13.5, color: "#4A534E", cursor: "pointer" }}>
            <input type="checkbox" checked={!!d.gcal} onChange={(e) => set("gcal", e.target.checked)} />
            <span>📅 Also add to Google Calendar</span>
          </label>
        )}
        <textarea className="bfm-textarea" placeholder="Notes / dependencies" rows={2} value={d.notes} onChange={(e) => set("notes", e.target.value)} />
        {d.type === "task" && (() => {
          // prod-12: optional explicit "Blocked by" — open tasks on the same front (DEP_RE inference stays primary).
          const opts = allItems.filter((x) => x.frontId === d.frontId && x.status === "open" && x.type === "task" && !x.parentId && x.id !== d.id);
          if (!opts.length) return null;
          const cur = Array.isArray(d.deps) && d.deps.length ? d.deps[0] : "";
          return (
            <div className="bfm-fieldrow">
              <span className="bfm-lbl">Blocked by</span>
              <select className="bfm-select" style={{ flex: 1 }} value={cur}
                onChange={(e) => set("deps", e.target.value ? [e.target.value] : [])}>
                <option value="">— nothing —</option>
                {opts.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
              </select>
            </div>
          );
        })()}
        <div className="bfm-modalfoot">
          {d.id ? <button className="bfm-ghost danger" onClick={() => onDelete(d.id)}>Delete</button> : <span />}
          <div style={{ display: "flex", gap: 8 }}>
            <button className="bfm-ghost" onClick={onClose}>Cancel</button>
            <button className="bfm-btn" disabled={!d.title.trim()} onClick={commitSave}>Save</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════ fronts manager ═══════════════ */

function FrontsModal({ fronts, onChange, onClose, itemsByFront, onDeleteFront }) {
  const [name, setName] = useState("");
  const rename = (id, v) => onChange(fronts.map((f) => (f.id === id ? { ...f, name: v } : f)));
  const setKnightName = (id, v) => onChange(fronts.map((f) => (f.id === id ? { ...f, knightName: v } : f)));
  const setPersona = (id, v) => onChange(fronts.map((f) => (f.id === id ? { ...f, knightPersona: v } : f)));
  const recolor = (id) => onChange(fronts.map((f) => {
    if (f.id !== id) return f;
    const i = FRONT_COLORS.indexOf(f.color);
    return { ...f, color: FRONT_COLORS[(i + 1) % FRONT_COLORS.length] };
  }));
  const recreature = (id) => onChange(fronts.map((f) => {
    if (f.id !== id) return f;
    const i = CREATURE_KEYS.indexOf(f.creature || CREATURE_KEYS[0]);
    return { ...f, creature: CREATURE_KEYS[(i + 1) % CREATURE_KEYS.length] };
  }));
  // r3(#3): route ✕ through the shared deleteFront flow (move-then-delete) instead of silently
  // refusing non-empty fronts. Falls back to a direct removal only if no handler was passed.
  const remove = (id) => { if (onDeleteFront) onDeleteFront(id); else onChange(fronts.filter((f) => f.id !== id)); };
  const add = () => {
    if (!name.trim()) return;
    const nm = name.trim();
    const ck = CREATURE_KEYS[fronts.length % CREATURE_KEYS.length];
    onChange([...fronts, { id: uid(), name: nm, color: FRONT_COLORS[fronts.length % FRONT_COLORS.length], creature: ck, knightName: punKnightName(nm, ck), note: "", order: fronts.length }]);
    setName("");
  };
  const move = (id, dir) => {
    const arr = [...fronts]; const i = arr.findIndex((f) => f.id === id); const j = i + dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    onChange(arr.map((f, k) => ({ ...f, order: k })));
  };
  const modalRef = useModalA11y();
  return (
    <div className="bfm-backdrop" onClick={onClose}>
      <div className="bfm-modal" onClick={(e) => e.stopPropagation()} ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="bfm-frontsmodal-head">
        <div className="bfm-modalhead" id="bfm-frontsmodal-head">Battle fronts</div>
        <div className="bfm-empty" style={{ paddingTop: 0 }}>Tap the creature to swap the knight archetype; tap the swatch to recolor. Give each knight a custom name &amp; personality below — or just tell the wizard ("rename the Sales knight to Vex, make him ruthless").</div>
        {fronts.map((f) => (
          <div key={f.id} style={{ marginBottom: 8 }}>
            <div className="bfm-frontedit">
              <button className="bfm-creaturepick" key={f.creature} onClick={() => recreature(f.id)} title={CREATURES[f.creature]?.name || "Assign knight"}><KnightSprite color={f.color} size={18} detail="low" /></button>
              <button className="bfm-swatch" key={f.color} style={{ background: f.color }} onClick={() => recolor(f.id)} title="Cycle color" />
              <input className="bfm-input" value={f.name} onChange={(e) => rename(f.id, e.target.value)} />
              <button className="bfm-ghost" onClick={() => move(f.id, -1)}>↑</button>
              <button className="bfm-ghost" onClick={() => move(f.id, 1)}>↓</button>
              {/* r3(#3): ✕ routes through the shared move-then-delete flow. */}
              <button className="bfm-ghost danger" title="Delete front" onClick={() => remove(f.id)}>✕</button>
            </div>
            <div className="bfm-frontedit" style={{ marginTop: 4 }}>
              <span className="bfm-lbl" style={{ fontSize: 12, minWidth: 48 }}>Knight</span>
              <input className="bfm-input" style={{ flex: 1 }} placeholder={CREATURES[f.creature]?.name || "Knight name"} value={f.knightName || ""} onChange={(e) => setKnightName(f.id, e.target.value)} />
              <input className="bfm-input" style={{ flex: 1.4 }} placeholder="personality — e.g. ruthless, terse" value={f.knightPersona || ""} onChange={(e) => setPersona(f.id, e.target.value)} />
            </div>
          </div>
        ))}
        <div className="bfm-frontedit">
          <input className="bfm-input" placeholder="New front name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <button className="bfm-btn" onClick={add}>Add</button>
        </div>
        <div className="bfm-modalfoot"><span /><button className="bfm-ghost" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

// r3(#2): STABLE top-level modal for naming a front (create OR rename). It lives at the
// parent's top level (not inline in FrontsView, which remounts every render and was killing
// the inline input's focus + auto-creating partial-name fronts on blur). Commit happens ONLY
// on an explicit Create/Save click or Enter — NEVER on blur — so half-typed names never persist.
// mode "create" calls onCommit(name) to forge a fresh front; mode "rename" updates the named front.
function FrontNameModal({ mode, initial, onCommit, onClose }) {
  const [name, setName] = useState(initial || "");
  const modalRef = useModalA11y();
  const isRename = mode === "rename";
  const commit = () => { const nm = name.trim(); if (!nm) return; onCommit(nm); onClose(); };
  return (
    <div className="bfm-backdrop" onClick={onClose}>
      <div className="bfm-modal" onClick={(e) => e.stopPropagation()} ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="bfm-frontnamemodal-head">
        <div className="bfm-modalhead" id="bfm-frontnamemodal-head">{isRename ? "Rename battlefront" : "New battlefront"}</div>
        <input className="bfm-input" autoFocus placeholder="Front name…" value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } else if (e.key === "Escape") { e.preventDefault(); onClose(); } }} />
        <div className="bfm-modalfoot">
          <button className="bfm-ghost" onClick={onClose}>Cancel</button>
          <button className="bfm-btn" onClick={commit} disabled={!name.trim()}>{isRename ? "Save" : "Create"}</button>
        </div>
      </div>
    </div>
  );
}

// r3(#3): STABLE top-level "Delete front" modal (move-then-delete). For a NON-EMPTY front it
// shows a destination picker so the tasks move to another front before this one is removed.
// If it's the ONLY front, there's nowhere to move tasks → offer "Delete front + its tasks".
// An empty front just confirms. Deletion is recoverable (parent pushUndo's a fronts snapshot).
function DeleteFrontModal({ front, fronts, count, onMoveAndDelete, onDeleteWithTasks, onClose }) {
  const others = fronts.filter((f) => f.id !== front.id);
  const [dest, setDest] = useState(others[0]?.id || "");
  const modalRef = useModalA11y();
  const nonEmpty = count > 0;
  const onlyFront = others.length === 0;
  return (
    <div className="bfm-backdrop" onClick={onClose}>
      <div className="bfm-modal" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }} ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="bfm-delfrontmodal-head">
        <div className="bfm-modalhead" id="bfm-delfrontmodal-head">Delete {front.name}</div>
        {!nonEmpty && (
          <div className="bfm-empty" style={{ paddingTop: 0 }}>This front is clear. Remove it?</div>
        )}
        {nonEmpty && onlyFront && (
          <div className="bfm-empty" style={{ paddingTop: 0 }}>This is your only battlefront, so there's nowhere to move its {count} {count === 1 ? "order" : "orders"}. You can delete the front and its orders together.</div>
        )}
        {nonEmpty && !onlyFront && (
          <>
            <div className="bfm-empty" style={{ paddingTop: 0 }}>This front has {count} {count === 1 ? "order" : "orders"}. Move {count === 1 ? "it" : "them"} to another front, then delete this one.</div>
            <div className="bfm-connsub">Move orders to</div>
            <select className="bfm-input" value={dest} onChange={(e) => setDest(e.target.value)}>
              {others.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </>
        )}
        <div className="bfm-modalfoot">
          <button className="bfm-ghost" onClick={onClose}>Cancel</button>
          {nonEmpty && !onlyFront
            ? <button className="bfm-btn" onClick={() => onMoveAndDelete(dest)} disabled={!dest}>Move &amp; delete</button>
            : <button className="bfm-btn danger" onClick={onDeleteWithTasks}>{nonEmpty ? "Delete front + orders" : "Delete front"}</button>}
        </div>
      </div>
    </div>
  );
}

/* ═══════════════ settings ═══════════════ */

function SettingsModal({ prefs, setPrefs, onClose, onManageFronts, triageActive, gcalSyncedAt, gcalBusy, onGcalSync, onBugs, acct, onGcalConnect, memory, memVer, onRememberFact, onForgetFact }) {
  // S5(b): read the ledger FRESH from the ref on every render (never snapshot) — memVer forces this
  // component to re-render after a remember/forget so it never shows stale/phantom facts.
  const memFacts = (memory && Array.isArray(memory.current)) ? memory.current : [];
  void memVer; // memVer is consumed via prop change → re-render; referenced so intent is explicit
  const [memDraft, setMemDraft] = useState("");
  const Row = ({ label, children }) => (
    <div className="bfm-fieldrow" style={{ justifyContent: "space-between" }}>
      <span className="bfm-lbl" style={{ fontSize: 14 }}>{label}</span>
      {children}
    </div>
  );
  const modalRef = useModalA11y();
  return (
    <div className="bfm-backdrop" onClick={onClose}>
      <div className="bfm-modal" onClick={(e) => e.stopPropagation()} ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="bfm-settingsmodal-head">
        <div className="bfm-modalhead" id="bfm-settingsmodal-head">Settings</div>
        <Row label="Text size">
          <div className="bfm-toggle">
            {[[1, "A"], [1.15, "A+"], [1.3, "A++"]].map(([v, l]) => (
              <button key={l} className={(prefs.textScale || 1) === v ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, textScale: v }))}>{l}</button>
            ))}
          </div>
        </Row>
        <Row label="Theme">
          <div className="bfm-toggle">
            {[["parchment", "\u2600 Parchment"], ["midnight", "\u263e Midnight"], ["ember", "\u{1F525} Ember"], ["arcane", "\u2726 Arcane"]].map(([k, l]) => (
              <button key={k} className={(prefs.theme || "parchment") === k ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, theme: k }))}>{l}</button>
            ))}
          </div>
        </Row>
        <Row label="Wizard chatter">
          <div className="bfm-toggle">
            <button className={!prefs.mute ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, mute: false }))}>🔔 On</button>
            <button className={prefs.mute ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, mute: true }))}>🔇 Off</button>
          </div>
        </Row>
        <Row label="War council questions">
          <div className="bfm-toggle">
            <button className={prefs.warAsk ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, warAsk: true }))}>Ask me</button>
            <button className={!prefs.warAsk ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, warAsk: false }))}>Quiet</button>
          </div>
        </Row>
        <Row label="Magic effects">
          <div className="bfm-toggle">
            <button className={prefs.fxLevel !== "min" ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, fxLevel: "full" }))}>Full</button>
            <button className={prefs.fxLevel === "min" ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, fxLevel: "min" }))}>Minimal</button>
          </div>
        </Row>
        {triageActive && (
          <Row label="Triage filter">
            <button className="bfm-ghost" onClick={() => setPrefs((p) => ({ ...p, triageDate: null }))}>Show everything</button>
          </Row>
        )}

        <div className="bfm-setgroup">CONNECTIONS</div>

        <div className="bfm-conn">
          <div className="bfm-connrow">
            <div className="bfm-conninfo">
              <div className="bfm-connname">{"\u{1F464}"} Account &amp; Sync {acct.email ? <span className="bfm-conndot ok" /> : <span className="bfm-conndot" />}</div>
              <div className="bfm-connsub">{acct.live ? (acct.email ? `Synced as ${acct.email}` : "Sign in to sync every device") : "Local only on this surface \u2014 syncs in the web app"}</div>
            </div>
            {acct.live
              ? (acct.email
                  ? <button className="bfm-ghost" onClick={acct.signOut}>Sign out</button>
                  : <button className="bfm-btn" onClick={acct.send} disabled={acct.busy}>{acct.busy ? "Sending\u2026" : "Magic link"}</button>)
              : <span className="bfm-lbl">web app</span>}
          </div>
          {acct.live && !acct.email && (
            <input className="bfm-cs-input" type="email" placeholder="you@email.com" value={acct.draft}
              onChange={(e) => acct.setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") acct.send(); }} style={{ width: "100%", marginTop: 6 }} />
          )}
          {!acct.live && (
            <div style={{ marginTop: 6 }}>
              {(/^https?:\/\//i.test(prefs.webUrl || ""))
                ? <a className="bfm-weblink" href={/^https?:\/\//i.test(prefs.webUrl || "") ? prefs.webUrl : undefined} target="_blank" rel="noopener noreferrer">{"\u{1F310}"} Open my web app to sign in &amp; sync {"\u2192"}</a>
                : <div className="bfm-connsub">Paste your deployed web-app URL once \u2014 then sign-in &amp; full sync live there:</div>}
              <input className="bfm-cs-input" type="url" placeholder="https://your-app.vercel.app" value={prefs.webUrl || ""}
                onChange={(e) => setPrefs((p) => ({ ...p, webUrl: e.target.value }))} onBlur={(e) => setPrefs((p) => ({ ...p, webUrl: e.target.value.trim() }))} style={{ width: "100%", marginTop: 6 }} />
            </div>
          )}

          <div className="bfm-connrow">
            <div className="bfm-conninfo">
              <div className="bfm-connname">{"\u{1F5D3}"} Google Calendar {gcalSyncedAt ? <span className="bfm-conndot ok" /> : <span className="bfm-conndot" />}</div>
              <div className="bfm-connsub">{gcalSyncedAt ? `Synced ${new Date(gcalSyncedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "Pull today + upcoming events"}</div>
            </div>
            <button className="bfm-ghost" onClick={onGcalSync} disabled={gcalBusy}>{gcalBusy ? "Syncing\u2026" : "\u27f3 Sync"}</button>
          </div>
          <div style={{ marginTop: 2 }}>
            {prefs.gcalClientId
              ? <button className="bfm-ghost" onClick={onGcalConnect}>{"\u{1F5D3}"} Connect Google account (read-only)</button>
              : <div className="bfm-connsub">Web app: paste your Google OAuth <b>Client ID</b> once to enable live Google Calendar:</div>}
            <input className="bfm-cs-input" type="text" placeholder="xxxx.apps.googleusercontent.com" value={prefs.gcalClientId || ""}
              onChange={(e) => setPrefs((p) => ({ ...p, gcalClientId: e.target.value }))} onBlur={(e) => setPrefs((p) => ({ ...p, gcalClientId: e.target.value.trim() }))} style={{ width: "100%", marginTop: 6 }} />
          </div>

          <div className="bfm-connrow col">
            <div className="bfm-conninfo">
              <div className="bfm-connname">{"\u26a1"} Groq AI key {prefs.groqKey ? <span className="bfm-conndot ok" /> : <span className="bfm-conndot" />}</div>
              <div className="bfm-connsub">{"The wizard\u2019s brain in the web app \u2014 free & fast, no card at console.groq.com"}</div>
            </div>
            <input className="bfm-cs-input" type="password" placeholder="gsk_\u2026 free at console.groq.com" defaultValue={prefs.groqKey || ""}
              onBlur={(e) => setPrefs((p) => ({ ...p, groqKey: e.target.value.trim() }))} style={{ width: "100%", marginTop: 6 }} />
            <div className="bfm-connsub" style={{ marginTop: 8 }}>Model</div>
            <input className="bfm-cs-input" type="text" placeholder="llama-3.3-70b-versatile" defaultValue={prefs.groqModel || ""}
              onBlur={(e) => setPrefs((p) => ({ ...p, groqModel: e.target.value.trim() }))} style={{ width: "100%", marginTop: 6 }} />
          </div>

          <div className="bfm-connrow col">
            <div className="bfm-conninfo">
              <div className="bfm-connname">{"\u{1F9E0}"} Anthropic key {prefs.anthropicKey ? <span className="bfm-conndot ok" /> : <span className="bfm-conndot" />}</div>
              <div className="bfm-connsub">{"Optional \u2014 paste a Claude API key to run the wizard on Anthropic (top quality). Otherwise Groq runs it."}</div>
            </div>
            <input className="bfm-cs-input" type="password" placeholder="sk-ant-\u2026 (optional)" defaultValue={prefs.anthropicKey || ""}
              onBlur={(e) => setPrefs((p) => ({ ...p, anthropicKey: e.target.value.trim() }))} style={{ width: "100%", marginTop: 6 }} />
          </div>
        </div>

        <div className="bfm-setgroup">WIZARD MEMORY</div>
        <div className="bfm-memledger">
          <div className="bfm-connsub" style={{ marginBottom: 6 }}>Durable facts the wizard remembers across sessions. Tell it "remember that\u2026" in chat, or add one here.</div>
          {memFacts.length === 0
            ? <div className="bfm-memempty">No memories yet \u2014 the wizard learns as you tell it things to remember.</div>
            : memFacts.map((m) => (
                <div className="bfm-memrow" key={m.id}>
                  <span className="bfm-memtext">{m.tag ? <span className="bfm-memtag">{m.tag}</span> : null}{m.text}</span>
                  <button className="bfm-snz" title="Forget this fact" onClick={() => onForgetFact && onForgetFact(m.id)}>{"\u{1F5D1}"}</button>
                </div>
              ))}
          <div className="bfm-fieldrow" style={{ marginTop: 8, gap: 6 }}>
            <input className="bfm-cs-input" type="text" placeholder="Add a fact for the wizard to remember\u2026" value={memDraft}
              onChange={(e) => setMemDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && memDraft.trim()) { onRememberFact && onRememberFact(memDraft); setMemDraft(""); } }}
              style={{ flex: 1 }} />
            <button className="bfm-btn" disabled={!memDraft.trim()} onClick={() => { if (memDraft.trim()) { onRememberFact && onRememberFact(memDraft); setMemDraft(""); } }}>Remember</button>
          </div>
        </div>

        <button className="bfm-ghost" onClick={onBugs}>{"\u{1F41E}"} Bug report</button>
        <button className="bfm-ghost" onClick={onManageFronts}>⚙ Manage battle fronts & creatures</button>
        <div className="bfm-modalfoot"><span /><button className="bfm-btn" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

/* ═══════════════ brainstorm drawer ═══════════════ */

function Brainstorm({ front, items, chat, onChat, onAddTask, onClose }) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [chat, busy]);

  const runAI = async (next) => {
    onChat(next); setBusy(true);
    try {
      const open = items.filter((i) => i.frontId === front.id && i.status === "open")
        .map((i) => `- [P${i.priority}] ${i.title}${i.due ? ` (due ${i.due})` : ""}${i.notes ? ` — ${i.notes}` : ""}`).join("\n");
      const system = `You are a sharp, no-fluff strategy partner for the operator. Infer their goals from the front and notes provided; do not invent clients or businesses.
Battle front in focus: "${front.name}". Front notes: ${front.note || "none"}.
Open items on this front:\n${open || "none"}
Today: ${todayStr()}.
Be direct, concise, tactical. Push back on weak ideas. When proposing concrete action items, put each on its own line starting with "- " so they can be added as tasks. Max ~200 words.`;
      const reply = await callClaude(next.map((m) => ({ role: m.role, content: m.content })), system);
      onChat([...next, { role: "assistant", content: reply }]);
    } catch (e) {
      const m = String((e && e.message) || e);
      const friendly = /needs-a-brain/.test(m)
        ? "Add a free Groq API key in Settings → Connections to use the wizard."
        : /ai-parse/.test(m)
        ? "The AI's reply came back garbled — try again."
        : m;
      setErr(friendly);
    }
    setBusy(false);
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setErr(null); setInput("");
    await runAI([...chat, { role: "user", content: text }]);
  };

  // usab-7: re-send the last user message (drops any trailing assistant turn first).
  const retry = async () => {
    if (busy) return;
    let base = [...chat];
    while (base.length && base[base.length - 1].role === "assistant") base = base.slice(0, -1);
    if (!base.length || base[base.length - 1].role !== "user") return;
    setErr(null);
    await runAI(base);
  };

  const renderMsg = (m, idx) => {
    if (m.role === "user") return <div key={idx} className="bfm-msg user">{m.content}</div>;
    return (
      <div key={idx} className="bfm-msg ai">
        {m.content.split("\n").map((ln, i) => {
          const mm = ln.match(/^\s*[-•]\s+(.*)/);
          if (mm) return (
            <div key={i} className="bfm-idea">
              <span>{mm[1].replace(/\*\*/g, "")}</span>
              <button className="bfm-ghost" onClick={() => onAddTask(mm[1].replace(/\*\*/g, ""))}>+ task</button>
            </div>
          );
          return ln.trim() ? <p key={i}>{ln.replace(/\*\*/g, "")}</p> : null;
        })}
      </div>
    );
  };

  return (
    <div className="bfm-drawer">
      <div className="bfm-drawerhead">
        <span className="bfm-eyebrow" style={{ color: front.color, marginBottom: 0 }}>BRAINSTORM · {front.name.toUpperCase()}</span>
        <button className="bfm-ghost" onClick={onClose}>✕</button>
      </div>
      <div className="bfm-drawerbody">
        {chat.length === 0 && <div className="bfm-empty">Ask anything about this front. Action items come back addable as tasks.</div>}
        {chat.map(renderMsg)}
        {busy && <div className="bfm-msg ai">thinking…</div>}
        {err && <div className="bfm-msg ai" style={{ color: SIGNAL }}>Error: {err}. <button className="bfm-ghost" onClick={retry} disabled={busy} style={{ marginLeft: 6 }}>↻ Retry</button></div>}
        <div ref={endRef} />
      </div>
      <div className="bfm-drawerfoot">
        <textarea className="bfm-textarea" rows={2} placeholder="e.g. fastest path to first paying client here?" value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button className="bfm-btn" onClick={send} disabled={busy || !input.trim()}>Send</button>
      </div>
    </div>
  );
}

/* ═══════════════ calendar ═══════════════ */

function WeekView({ items, fronts, gcal, onDay, weekAnchor, setWeekAnchor, onSync, calClientId }) {
  const t = todayStr();
  const fMap = Object.fromEntries(fronts.map((f) => [f.id, f]));
  const days = Array.from({ length: 7 }).map((_, i) => addDaysStr(weekAnchor, i));
  return (
    <div className="bfm-card">
      <div className="bfm-gcalbar">
        <span className="bfm-gcaldot" />
        <span>Google Calendar {gcal?.syncedAt ? `\u00b7 synced ${new Date(gcal.syncedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "\u00b7 not synced yet"}</span>
        {gcal?.error && <span style={{ color: SIGNAL }}>{"\u00b7"} {short(gcal.error, 60)}</span>}
        {!calClientId && <span style={{ color: SIGNAL }}>{"\u00b7"} Add a Google Client ID in Settings to connect</span>}
        <button className="bfm-ghost" style={{ marginLeft: "auto", padding: "4px 11px" }} onClick={onSync} disabled={gcal?.busy || !calClientId}>{gcal?.busy ? "Syncing\u2026" : "\u27f3 Sync"}</button>
      </div>
      <div className="bfm-calhead">
        <button className="bfm-ghost" onClick={() => setWeekAnchor(addDaysStr(weekAnchor, -7))}>{"\u2190"}</button>
        <span className="bfm-eyebrow" style={{ marginBottom: 0 }}>{fmtDate(days[0]).toUpperCase()} {"\u2013"} {fmtDate(days[6]).toUpperCase()}</span>
        <span style={{ display: "flex", gap: 6 }}>
          <button className="bfm-ghost" onClick={() => { const d = new Date(); setWeekAnchor(addDaysStr(todayStr(), -d.getDay())); }}>Today</button>
          <button className="bfm-ghost" onClick={() => setWeekAnchor(addDaysStr(weekAnchor, 7))}>{"\u2192"}</button>
        </span>
      </div>
      <div className="bfm-week">
        {days.map((ds) => {
          const gEv = ((gcal && gcal.events) || []).filter((e) => e.date === ds).sort((a, b) => ((a.time || "") < (b.time || "") ? -1 : 1));
          const its = items.filter((i) => i.due === ds);
          return (
            <div key={ds} className={`bfm-weekday ${ds === t ? "today" : ""}`}>
              <button className="bfm-weekhead" onClick={() => onDay(ds)} aria-label={`${fmtDate(ds, { weekday: "long", month: "long", day: "numeric" })}${(gEv.length + its.length) ? `, ${gEv.length + its.length} item${(gEv.length + its.length) === 1 ? "" : "s"}` : ", no items"}`}>{fmtDate(ds, { weekday: "short", day: "numeric" })}</button>
              <div className="bfm-weekitems">
                {gEv.map((e, i) => (
                  <div key={"g" + i} className="bfm-weekchip g" title={e.title} onClick={() => onDay(ds)} aria-hidden="true">{e.time ? e.time + " " : ""}{short(e.title, 24)}</div>
                ))}
                {its.map((it) => (
                  <div key={it.id} className={`bfm-weekchip ${it.status === "done" ? "done" : ""}`} style={{ borderLeftColor: fMap[it.frontId]?.color || "#888" }} title={it.title} onClick={() => onDay(ds)} aria-hidden="true">
                    {it.time ? it.time + " " : ""}{short(it.title, 24)}
                  </div>
                ))}
                {!gEv.length && !its.length && <div className="bfm-weekempty">{"\u2014"}</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CalendarView({ items, fronts, onDay, monthAnchor, setMonthAnchor, gcal, onSync, calClientId }) {
  const [y, m] = monthAnchor;
  const first = new Date(y, m, 1);
  const startDow = first.getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  const t = todayStr();
  const fMap = Object.fromEntries(fronts.map((f) => [f.id, f]));
  const byDay = {};
  items.forEach((it) => { if (it.due) (byDay[it.due] = byDay[it.due] || []).push(it); });
  ((gcal && gcal.events) || []).forEach((e, i) => { (byDay[e.date] = byDay[e.date] || []).push({ ...e, id: "g" + (e.id || i), _g: true }); });
  return (
    <div className="bfm-card">
      <div className="bfm-gcalbar">
        <span className="bfm-gcaldot" />
        <span>Google Calendar {gcal?.syncedAt ? `· synced ${new Date(gcal.syncedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "· not synced yet"}</span>
        {gcal?.error && <span style={{ color: SIGNAL }}>· {gcal.error}</span>}
        {!calClientId && <span style={{ color: SIGNAL }}>· Add a Google Client ID in Settings to connect</span>}
        <button className="bfm-ghost" style={{ marginLeft: "auto", padding: "4px 11px" }} onClick={onSync} disabled={gcal?.busy || !calClientId}>{gcal?.busy ? "Syncing…" : "⟳ Sync"}</button>
      </div>
      <div className="bfm-calhead">
        <button className="bfm-ghost" onClick={() => setMonthAnchor(m === 0 ? [y - 1, 11] : [y, m - 1])}>←</button>
        <span className="bfm-eyebrow" style={{ marginBottom: 0 }}>{first.toLocaleDateString("en-US", { month: "long", year: "numeric" }).toUpperCase()}</span>
        <button className="bfm-ghost" onClick={() => setMonthAnchor(m === 11 ? [y + 1, 0] : [y, m + 1])}>→</button>
      </div>
      <div className="bfm-calgrid">
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <div key={i} className="bfm-caldow">{d}</div>)}
        {cells.map((d, i) => {
          if (d === null) return <div key={i} className="bfm-calday blank" />;
          const ds = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          const dayItems = byDay[ds] || [];
          return (
            <button key={i} className={`bfm-calday ${ds === t ? "today" : ""}`} onClick={() => onDay(ds)}
              aria-label={`${fmtDate(ds, { weekday: "long", month: "long", day: "numeric" })}${dayItems.length ? `, ${dayItems.length} item${dayItems.length === 1 ? "" : "s"}` : ", no items"}`}>
              <span className="bfm-caldn">{d}</span>
              <span className="bfm-caldots">
                {dayItems.slice(0, 4).map((it) => (
                  <span key={it.id} className="bfm-dot" style={{ background: it._g ? "#4285F4" : it.status === "done" ? "#C6CCC5" : (it.due < t ? SIGNAL : (fMap[it.frontId]?.color || INK)) }} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ═══════════════ MAIN APP ═══════════════ */

export default function BattleFrontManager() {
  const [loaded, setLoaded] = useState(false);
  const [fronts, setFronts] = useState([]);
  const [items, setItems] = useState([]);
  const [chats, setChats] = useState({});
  const [prefs, setPrefs] = useState({ mute: false, triageDate: null, textScale: 1, warAsk: true, fxLevel: "full", view: "command", activeFront: "all", warIdx: null, warOpen: false, groqKey: "", groqModel: "", anthropicKey: "", firstMoveHidden: null, acctEmail: "", webUrl: "", gcalClientId: "", onboarded: false, theme: "parchment" });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [view, setView] = useState("command");
  const [activeFront, setActiveFront] = useState("all");
  const [modal, setModal] = useState(null);
  const [frontsModal, setFrontsModal] = useState(false);
  // r3.1: removed dead inline-front state (editingFront/addingFront/etc.) — add/rename now flow
  // through the stable top-level FrontNameModal.
  // r3(#2): drives the STABLE FrontNameModal for create/rename — replaces the focus-fragile
  // inline inputs. Shape: null | { mode:"create"|"rename", frontId } (frontId only for rename).
  const [frontModal, setFrontModal] = useState(null);
  // r3(#3): id of the front pending deletion → drives the DeleteFrontModal (move-then-delete).
  const [deleteFrontId, setDeleteFrontId] = useState(null);
  const [expandedSubs, setExpandedSubs] = useState(() => new Set()); // design-r3-2: inline-expanded parents
  const toggleSubExpand = (id) => setExpandedSubs((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const [brainFront, setBrainFront] = useState(null);
  const [sortMode, setSortMode] = useState("smart");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState(null);
  const [dayPanel, setDayPanel] = useState(null);
  const [saving, setSaving] = useState(false);
  const now0 = new Date();
  const [monthAnchor, setMonthAnchor] = useState([now0.getFullYear(), now0.getMonth()]);
  const skipSave = useRef(true);
  const [gcal, setGcal] = useState({ events: [], syncedAt: null, busy: false, error: null });
  const gcalRef = useRef(gcal);
  useEffect(() => { gcalRef.current = gcal; }, [gcal]);
  const gcalSyncingRef = useRef(false); // dbg-3: synchronous double-fire guard (busy flag is post-commit; interval + visibilitychange can race in one tick)

  /* assistant + wizard */
  const [assistText, setAssistText] = useState("");
  const [assistBusy, setAssistBusy] = useState(false);
  useEffect(() => { assistBusyRef.current = assistBusy; }, [assistBusy]);
  const [clarify, setClarify] = useState(null);
  const [confirmBox, setConfirmBox] = useState(null);
  // S4(b): objection/follow-up drafter — { id, title, busy, draft } | null. The wizard drafts a
  // 3-line follow-up for a client-front task; Charlie reviews then appends it to the task notes.
  const [objDraft, setObjDraft] = useState(null);
  const transcript = useRef([]);
  const [bubble, setBubble] = useState(null);
  const bubbleTimer = useRef(null);
  const bubbleRef = useRef(null);
  useEffect(() => { bubbleRef.current = bubble; }, [bubble]);
  // WT-4: recency throttle + post-overlay cooldown for AMBIENT banter only (command/clarify/error
  // replies go through say() directly and stay unthrottled).
  const lastSayAt = useRef(0);
  const lastOverlayCloseAt = useRef(0);
  const msgLog = useRef([]);
  const [showLog, setShowLog] = useState(false);
  // WT-3: ref mirror so the global keydown effect (deps [modal]) reads a fresh showLog value.
  const showLogRef = useRef(false);
  useEffect(() => { showLogRef.current = showLog; }, [showLog]);
  const logPanelRef = useRef(null);
  const agentSince = useRef(0);
  const bugLog = useRef([]);
  const [showBugs, setShowBugs] = useState(false);
  const logBug = (where, msg) => { bugLog.current = [...bugLog.current, { t: new Date().toISOString().slice(0, 19), where, msg: String(msg).slice(0, 280) }].slice(-50); saveKey("bfm-buglog", bugLog.current); };
  // S5(b): wizard memory ledger — typed facts the wizard remembers across sessions. A REF (not state)
  // so it never re-renders the app on its own; memVer is bumped only to refresh Settings after edits.
  // Anything reading the ledger MUST read memory.current FRESH (no snapshotting) to avoid phantom facts.
  const memory = useRef([]);
  const [memVer, setMemVer] = useState(0);
  const MEM_CAP = 12;
  const saveMemory = () => { memory.current = memory.current.slice(-MEM_CAP); saveKey("bfm-memory", memory.current); setMemVer((v) => v + 1); };
  const rememberFact = (text, tag) => {
    const t2 = String(text || "").trim().slice(0, 160);
    if (!t2) return false;
    const key = t2.toLowerCase();
    if (memory.current.some((m) => String(m.text || "").toLowerCase() === key)) return false; // dedupe
    memory.current = [...memory.current, { id: uid(), text: t2, tag: tag ? String(tag).slice(0, 24) : null, at: Date.now() }];
    saveMemory();
    return true;
  };
  const forgetFact = (q) => {
    const nq = String(q || "").trim().toLowerCase();
    if (!nq) return false;
    const before = memory.current.length;
    // match by id first, then by substring of the fact text
    memory.current = memory.current.filter((m) => m.id !== q && !String(m.text || "").toLowerCase().includes(nq));
    if (memory.current.length === before) return false;
    saveMemory();
    return true;
  };
  const undoStack = useRef([]);
  // r3(#3): optional `frontsSnap` lets a front deletion be fully recoverable. Existing callers
  // omit it (undefined) → doUndo leaves fronts untouched, exactly as before (backward compatible).
  const pushUndo = (label, frontsSnap) => { undoStack.current = [...undoStack.current, { label, items: itemsRef.current, fronts: frontsSnap }].slice(-12); };
  const doUndo = () => {
    const last = undoStack.current.pop();
    if (!last) { say("Nothing left to unwind, Commander.", 4500); return; }
    setItems(last.items);
    if (last.fronts) setFronts(last.fronts); // r3(#3): restore fronts only when a snapshot was captured (delete-front)
    if (!reduced) addFx({ kind: "conjure", tw: true, x: (window.innerWidth || 800) / 2, y: 200 }, 1000);
    say(`Time magic: undid ${last.label}. The threads of fate rewoven.`, 5500);
  };
  const friendlyErr = (where, e) => {
    const msg = (e && e.message) || String(e);
    logBug(where, msg);
    if (/needs-a-brain/.test(msg)) {
      return "The wizard needs a brain — add a FREE Groq key in Settings (⚙ → console.groq.com, no card needed), or an Anthropic key for top-quality. Zero-mana commands still work: \"war room\", \"focus me\", \"done <task>\", \"undo\".";
    }
    if (/ai-parse/.test(msg)) {
      return "The wizard's words came back garbled — try that again, or use a simple order: \"war room\", \"focus me\", \"done <task>\", \"undo\".";
    }
    if (/exceeded_limit|rate.?limit|429|overloaded|quota/i.test(msg)) {
      const m2 = msg.match(/"resetsAt"\s*:\s*(\d+)/);
      const when = m2 ? new Date(+m2[1] * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : null;
      return `My mana is SPENT \u2014 your Claude usage limit is maxed${when ? ` until ~${when}` : ""}. Simple orders still work without magic: "war room", "focus me", "done <task>", "delete <task>", "undo", "sync calendar". Full sorcery resumes when the limit resets.${prefsRef.current && prefsRef.current.groqKey ? "" : " TIP: add a FREE Groq key in Settings and I will auto-switch next time."}`;
    }
    return null;
  };
  const [warAdvisor, setWarAdvisor] = useState(null);
  const [weekAnchor, setWeekAnchor] = useState(() => { const d = new Date(); return addDaysStr(todayStr(), -d.getDay()); });
  const [padOpen, setPadOpen] = useState(null);
  const [warPhase, setWarPhase] = useState("fronts");
  /* bug log + wizard chat memory: load once */
  useEffect(() => {
    (async () => {
      const [bl, cm, mem] = await Promise.all([loadKey("bfm-buglog"), loadKey("bfm-chatmem"), loadKey("bfm-memory")]);
      if (Array.isArray(bl)) bugLog.current = bl;
      if (Array.isArray(cm)) transcript.current = cm;
      // S5(b): missing key → loadKey catch → null → ledger stays []; bump memVer so Settings reflects loaded facts.
      if (Array.isArray(mem)) { memory.current = mem.slice(-MEM_CAP); setMemVer((v) => v + 1); }
    })();
  }, []);

  /* account & sync: real in the deployed web build (window.BFM_SYNC), honest "local only" in-artifact */
  const [acctDraft, setAcctDraft] = useState("");
  const [acctBusy, setAcctBusy] = useState(false);
  const [acctEmail, setAcctEmail] = useState("");
  const syncApi = (typeof window !== "undefined" && window.BFM_SYNC) || null;
  useEffect(() => {
    if (syncApi && syncApi.getEmail) { try { setAcctEmail(syncApi.getEmail() || ""); } catch (e) {} }
  }, [syncApi]);
  const acct = {
    live: !!syncApi,
    email: acctEmail || prefs.acctEmail || "",
    draft: acctDraft, setDraft: setAcctDraft, busy: acctBusy,
    send: async () => {
      const em = (acctDraft || "").trim();
      if (!em || !syncApi) return;
      setAcctBusy(true);
      try { await syncApi.signIn(em); setPrefs((p) => ({ ...p, acctEmail: em })); say(`Magic link sent to ${em}. Tap it to sync this device.`, 8000); }
      catch (e) { say("Sign-in failed \u2014 check the email and try again.", 6000); }
      setAcctBusy(false);
    },
    signOut: async () => { try { await syncApi.signOut(); } catch (e) {} setAcctEmail(""); setPrefs((p) => ({ ...p, acctEmail: "" })); say("Signed out. This device is now local-only.", 5000); },
  };

  /* groq backup: keep module key fresh + narrate failovers */
  const groqNotified = useRef(false);
  useEffect(() => { setGroqKey(prefs.groqKey); }, [prefs.groqKey]);
  useEffect(() => { setGroqModel(prefs.groqModel); }, [prefs.groqModel]);
  useEffect(() => { setAnthropicKey(prefs.anthropicKey); }, [prefs.anthropicKey]);
  useEffect(() => { setGcalClientId(prefs.gcalClientId); }, [prefs.gcalClientId]);
  useEffect(() => {
    onGroqEvent = (type) => {
      if (type === "used") {
        if (!groqNotified.current) { groqNotified.current = true; say("Claude mana spent \u2014 channeling GROQ reserves. Slightly blunter sorcery, ZERO downtime.", 7000); }
      } else if (type === "nokey") {
        say('Claude usage is maxed. Add a FREE Groq key in Settings (console.groq.com \u2014 no card needed) and I will auto-switch next time this happens.', 10000);
      } else if (type === "fail") {
        say("Groq reserves failed too \u2014 check the key in Settings, or wait for the Claude limit to reset.", 8000);
      }
    };
    return () => { onGroqEvent = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* resume an unfinished council after reload */
  useEffect(() => {
    if (!loaded) return;
    if (prefs.warOpen && fronts.length) {
      const q = [...fronts].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
      const idx = Math.min(Math.max(prefs.warIdx ?? 0, 0), q.length - 1);
      const f = q[idx];
      setTimeout(() => say(`You left off mid-council\u2014 FRONT ${idx + 1}: ${f ? f.name.toUpperCase() : ""}. Say "resume" or open the War Room to return to the table.`, 14000), 1400);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  /* Google Calendar cache: load on boot. NO auto-sync on load (GIS needs a user
     gesture for its token); once connected this session we gently refresh on focus
     and every 30 min while the data is stale. */
  useEffect(() => {
    let iv = null;
    const canAuto = () => GIS_CLIENT_ID && gcalRef.current && gcalRef.current.events && gcalRef.current.events.length;
    const onVis = () => { if (!document.hidden && canAuto() && (!gcalRef.current.syncedAt || Date.now() - gcalRef.current.syncedAt > 20 * 60000)) gcalSync({ quiet: true }); };
    (async () => {
      const gc = await loadKey(SKEY.gcal);
      if (gc) setGcal((g) => ({ ...g, events: gc.events || [], syncedAt: gc.syncedAt || null }));
      iv = setInterval(() => { if (!document.hidden && canAuto()) gcalSync({ quiet: true }); }, 30 * 60000);
      document.addEventListener("visibilitychange", onVis);
    })();
    return () => { if (iv) clearInterval(iv); document.removeEventListener("visibilitychange", onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!loaded) return;
    saveKey(SKEY.gcal, { events: gcal.events, syncedAt: gcal.syncedAt });
  }, [gcal.events, gcal.syncedAt, loaded]);

  /* mobile: ensure proper viewport scaling inside the artifact frame */
  useEffect(() => {
    if (!document.querySelector('meta[name="viewport"]')) {
      const mv = document.createElement("meta");
      mv.name = "viewport"; mv.content = "width=device-width, initial-scale=1, viewport-fit=cover";
      document.head.appendChild(mv);
    }
  }, []);

  /* watchdog: never let the roaming wizard get stuck mid-flight */
  useEffect(() => {
    const iv = setInterval(() => {
      if (agentBusyRef.current && Date.now() - agentSince.current > 7000) { agentBusyRef.current = false; setAgent(null); }
    }, 2500);
    return () => clearInterval(iv);
  }, []);
  const assistBusyRef = useRef(false);
  const [wizMood, setWizMood] = useState("idle");
  const moodTimer = useRef(null);
  const [listening, setListening] = useState(false);
  const recRef = useRef(null);
  const assistRef = useRef(null);
  const wizRef = useRef(null);
  const focusWizRef = useRef(null);
  const warWizRef = useRef(null);
  const recWizRef = useRef(null);
  const cauldronRef = useRef(null);

  /* fx / agent / modes */
  const [fx, setFx] = useState([]);
  const fxId = useRef(0);
  const fxTimers = useRef(new Set()); // S6-A: live fx-expiry timer ids, cleared on unmount (no setState after teardown)
  const [burning, setBurning] = useState(() => new Set());
  const [culling, setCulling] = useState(() => new Set()); // S12: cold-cull rows (delete), parallel to warm 'burning' (completion); in-memory only, never serialized
  const [spawned, setSpawned] = useState(() => new Set());
  const [scorched, setScorched] = useState(() => new Set());
  const [levitating, setLevitating] = useState(() => new Set());
  const [agent, setAgent] = useState(null);
  const agentBusyRef = useRef(false);
  const [battling, setBattling] = useState(false);
  const battlingRef = useRef(false);
  useEffect(() => { battlingRef.current = battling; }, [battling]);
  const pokeCount = useRef(0);
  const pokeTimer = useRef(null);
  const [shaking, setShaking] = useState(false);
  const [shakeLvl, setShakeLvl] = useState(0);
  const [goblinFx, setGoblinFx] = useState(null); // CLICK-BATTLE: { key, kind:"hit"|"dying" } for one goblin
  const goblinFxTimer = useRef(null);
  const [strikeFront, setStrikeFront] = useState(null); // CLICK-BATTLE: frontId whose knight is striking
  const strikeTimer = useRef(null);
  const [gulping, setGulping] = useState(false);
  const [focus, setFocus] = useState(null);
  const focusRef = useRef(null);
  useEffect(() => { focusRef.current = focus; }, [focus]);
  const [warRoom, setWarRoom] = useState(null);
  const warRef = useRef(null);
  useEffect(() => { warRef.current = warRoom; }, [warRoom]);
  // war-council-transition: last navigation direction (+1 Proceed / -1 Prev), set in
  // warGo BEFORE the idx state update so the re-keyed .bfm-warpanel reads it on mount
  // and plays the matching directional 'march-in'. Plain ref → no extra render.
  const warNavDir = useRef(1);
  const [warIdeas, setWarIdeas] = useState(null);
  const [warAdd, setWarAdd] = useState("");
  const [warClearArm, setWarClearArm] = useState(false);
  const [warNoteEdit, setWarNoteEdit] = useState(null);
  const [recovery, setRecovery] = useState(null);
  const recoveryRef = useRef(null);
  useEffect(() => { recoveryRef.current = recovery; }, [recovery]);
  const [creatureTalk, setCreatureTalk] = useState(null);
  const creatureTimer = useRef(null);
  const [tick, setTick] = useState(0);
  const [, setFastTick] = useState(0);
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);
  const prefsRef = useRef(prefs);
  useEffect(() => { prefsRef.current = prefs; }, [prefs]);
  const signalsRef = useRef(null);
  const prevMomentum = useRef(0);
  // S3 Campaign Spine: combo window (rapid completions) + per-front knight-gear crossing detector.
  // gearRef is seeded from the freshly-loaded items in the load effect so upgraded users get no
  // phantom promotions. comboRef tracks count + last-completion timestamp within COMBO_MS.
  const comboRef = useRef({ count: 0, last: 0 });
  const gearRef = useRef({});
  // S1/dbg-4: live prefers-reduced-motion — subscribe to OS toggles mid-session (was read once, never updated).
  const [reducedMo, setReducedMo] = useState(() => typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)").matches : false);
  const reduced = reducedMo || prefs.fxLevel === "min";
  const overlayActive = () => !!(focusRef.current || warRef.current || recoveryRef.current);

  // WT-2: token-aware transcript trim. Keeps the most recent turns within an approximate token
  // budget (chars/4 heuristic) instead of a fixed count, so longer chats keep more context and
  // short chats are not needlessly truncated. Preserves order (oldest dropped first).
  const trimTranscript = (turns, budget = 3500) => {
    let total = 0;
    const kept = [];
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      const cost = Math.ceil(String(t && t.content || "").length / 4) + 4;
      if (kept.length && total + cost > budget) break;
      total += cost;
      kept.unshift(t);
    }
    return kept;
  };
  const say = (text, ms) => {
    if (!text) return;
    // WT-2: role-tagged ledger entries (was bare strings). Cap raised to fit both roles.
    msgLog.current = [...msgLog.current, { role: "wizard", text }].slice(-14);
    if (prefsRef.current.mute) return;
    lastSayAt.current = Date.now(); // WT-4: any visible utterance resets the ambient recency gap
    const dur = Math.max(6500, ms || Math.min(26000, 5200 + text.split(/\s+/).length * 320));
    setBubble({ text });
    clearTimeout(bubbleTimer.current);
    bubbleTimer.current = setTimeout(() => setBubble(null), dur);
  };
  const AMBIENT_MIN_GAP = 50000; // WT-4: don't re-pop ambient banter sooner than ~50s after any say
  const sayAmbient = (text, ms) => {
    if (bubbleRef.current) return; // never talk over an existing message
    if (Date.now() - lastSayAt.current < AMBIENT_MIN_GAP) return; // recency throttle
    say(text, ms);
  };
  const flashMood = (m, ms = 1300) => {
    setWizMood(m);
    clearTimeout(moodTimer.current);
    moodTimer.current = setTimeout(() => setWizMood("idle"), ms);
  };
  const creatureSpeak = (frontId, text, ms = 5500) => {
    if (prefsRef.current.mute) return;
    setCreatureTalk({ frontId, text });
    clearTimeout(creatureTimer.current);
    creatureTimer.current = setTimeout(() => setCreatureTalk(null), ms);
  };

  /* heartbeats */
  useEffect(() => { const iv = setInterval(() => setTick((x) => x + 1), 30000); return () => clearInterval(iv); }, []);
  // S1/dbg-4: subscribe to the reduced-motion media query so a mid-session OS toggle takes effect live.
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e) => setReducedMo(e.matches);
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
    return () => { if (mq.removeEventListener) mq.removeEventListener("change", onChange); else if (mq.removeListener) mq.removeListener(onChange); };
  }, []);
  // S1: memoize the "fancy knight" set so per-front sprite subtrees don't churn on every 30s/1s/fx render.
  // Hook MUST sit above the splash/onboarding early-returns (~3193) to stay unconditional. Same scoring as the old inline frontScore.
  const fancyIds = useMemo(() => {
    const t0 = todayStr();
    const score = (fid) => {
      const o = items.filter((i) => i.frontId === fid && i.status === "open");
      return o.filter((i) => i.priority === 1).length * 2 + o.filter((i) => i.due && i.due < t0).length * 3 + o.length;
    };
    return new Set([...fronts].sort((a, b) => score(b.id) - score(a.id)).slice(0, 2).map((f) => f.id));
  }, [fronts, items]);
  useEffect(() => {
    if (!focus || focus.stage !== "on") return;
    const iv = setInterval(() => setFastTick((x) => x + 1), 1000);
    return () => clearInterval(iv);
  }, [focus]);

  /* momentum */
  const momentum = useMemo(() => {
    const nowMs = Date.now();
    let s = 0;
    items.forEach((i) => {
      if (i.status !== "done" || !i.completedAt) return;
      const hrs = (nowMs - i.completedAt) / 3.6e6;
      if (hrs > 24 * 21) return;
      s += (i.priority === 1 ? 14 : i.priority === 2 ? 9 : 6) * Math.pow(0.5, hrs / 30);
    });
    return Math.min(100, Math.round(s));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, tick]);

  useEffect(() => {
    if (loaded && prevMomentum.current < 65 && momentum >= 65) dragonFly();
    prevMomentum.current = momentum;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [momentum, loaded]);

  /* ═══ fx engine ═══ */
  const MAX_FX = 80; // S6-A: drop-oldest cap so burst-heavy beats (luckShower/meteorClear/S3 flares) bound concurrent .bfm-* nodes; dropped entries' expiry timers fire a harmless no-op filter.
  const addFx = (entry, ttl) => {
    const id = ++fxId.current; // load-bearing: render keys on f.id (3485)
    setFx((p) => { const next = [...p, { id, ...entry }]; return next.length > MAX_FX ? next.slice(next.length - MAX_FX) : next; });
    const t = setTimeout(() => { fxTimers.current.delete(t); setFx((p) => p.filter((f) => f.id !== id)); }, ttl);
    fxTimers.current.add(t);
  };
  // S6-A: clear any pending fx-expiry timers on unmount so they can't setState after teardown (precedent: R12 @2361).
  // NOTE (S6-A4): this covers ONLY fx-expiry timers; burnThen/markSpawned/ceremony/say/scorched timers are out of scope this round.
  useEffect(() => () => { fxTimers.current.forEach((t) => clearTimeout(t)); fxTimers.current.clear(); }, []);
  const activeWizEl = () => focusWizRef.current || warWizRef.current || recWizRef.current || wizRef.current;
  const wizOrigin = () => {
    const r = activeWizEl()?.getBoundingClientRect();
    return r && r.width ? { x: r.left + r.width * 0.82, y: r.top + r.height * 0.32 } : { x: 90, y: (window.innerHeight || 600) - 120 };
  };
  const addBeam = (x1, y1, x2, y2) => {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const ang = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    addFx({ kind: "beam", x: x1, y: y1, len, ang }, 480);
  };
  const starsAt = (x, y, n = 8) => {
    if (reduced) return;
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), d = rand(28, 70);
      addFx({ kind: "pop", x, y, dx: Math.cos(a) * d, dy: Math.sin(a) * d - 20, hue: Math.random() < 0.5 ? "#FFC65A" : "#B79CE8", ch: Math.random() < 0.5 ? "✦" : "✧" }, 850);
    }
  };
  // fx-2: tiny warm ember spray on fire impacts (reuses the pop fx with flame hues).
  const emberSpray = (x, y, n = 6) => {
    if (reduced) return;
    for (let i = 0; i < n; i++) {
      const a = rand(-Math.PI * 0.85, -Math.PI * 0.15), d = rand(22, 58);
      addFx({ kind: "pop", x, y, dx: Math.cos(a) * d, dy: Math.sin(a) * d - 14, hue: pick(["#FF8C2B", "#FFC65A", "#FFF3C2"]), ch: Math.random() < 0.5 ? "✦" : "•" }, 760);
    }
  };
  const luckShower = () => {
    if (reduced) return;
    const w = window.innerWidth || 800;
    for (let i = 0; i < 12; i++) {
      setTimeout(() => addFx({ kind: "star", x: rand(w * 0.15, w * 0.85), y: -20, dy: rand(160, Math.min(420, window.innerHeight * 0.55)), hue: Math.random() < 0.5 ? "#FFC65A" : "#B79CE8", ch: Math.random() < 0.5 ? "✦" : "✧" }, 1400), i * 55);
    }
  };
  const throwBall = (tx, ty, onImpact, originOverride) => {
    if (reduced) { onImpact && onImpact(); return; }
    const { x, y } = originOverride || wizOrigin();
    addFx({ kind: "ball", x, y, dx: tx - x, dy: ty - y }, 540);
    if (!agentBusyRef.current) flashMood("cast", 550);
    setTimeout(() => { addFx({ kind: "boom", x: tx, y: ty }, 700); emberSpray(tx, ty, 5); onImpact && onImpact(); }, 510);
  };
  const throwAtItem = (iid, onImpact) => {
    const el = document.querySelector(`[data-iid="${iid}"]`);
    if (!el) { onImpact && onImpact(); return; }
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight || !r.width) { onImpact && onImpact(); return; }
    throwBall(r.left + Math.min(r.width - 60, 260), r.top + r.height / 2, onImpact);
  };
  const meteorAt = (tx, ty) => {
    addFx({ kind: "meteor", x: tx, y: ty }, 780);
    setTimeout(() => { addFx({ kind: "boom", x: tx, y: ty, big: true }, 750); emberSpray(tx, ty, 8); shake(); }, 680);
  };
  const conjureAt = (x, y) => addFx({ kind: "conjure", x, y }, 1000);
  const dragonFly = () => {
    if (reduced) return;
    addFx({ kind: "dragon", y: rand(70, Math.max(120, (window.innerHeight || 600) * 0.35)) }, 3600);
    say("THE DRAGON STIRS. Your momentum summons legends.", 5500);
  };
  const burnThen = (ids, fn, stagger = 0) => {
    ids.forEach((id, i) => setTimeout(() => setBurning((p) => new Set(p).add(id)), i * stagger));
    setTimeout(() => {
      fn();
      setBurning((p) => { const n = new Set(p); ids.forEach((id) => n.delete(id)); return n; });
    }, 480 + ids.length * stagger);
  };
  // S12: feature-detected, gated, try/caught haptic. Node's navigator has no .vibrate — an unguarded call
  // would red the zero-error gate, so the guard is load-bearing. Default-off (prefs.haptics undefined).
  const buzz = (pattern) => {
    if (reduced || !prefsRef.current.haptics) return;
    try { if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(pattern); } catch { /* noop */ }
  };
  // S12: the SINGLE cold-cull seam — distinct from the warm burnThen. Routine deletion is housekeeping, not
  // a victory: rows desaturate + tilt + slide-left + collapse (the .culling class). `fn` is S6's removeItem/
  // removeItems (the data seam) so this never re-edits blastDelete. 620ms settle (slightly longer than burn's
  // 480 so the cold collapse reads). REUSE point: if all delete paths fold into one removeItem later, they keep
  // calling cullThen for the visual. Cold boomdark fx (underused) instead of the warm throwBall/burst.
  const cullThen = (ids, fn, stagger = 0) => {
    ids.forEach((id, i) => setTimeout(() => setCulling((p) => new Set(p).add(id)), i * stagger));
    buzz(18);
    setTimeout(() => {
      fn();
      setCulling((p) => { const n = new Set(p); ids.forEach((id) => n.delete(id)); return n; });
    }, 620 + ids.length * stagger);
  };
  // S12: cold single-cull replacing the warm blastDelete for routine deletion. A short cold boomdark sweep
  // at the row, then the collapse. Reuses removeItem via the caller-supplied `after`. Reduced-motion → instant.
  const cullDelete = (id, after) => {
    if (!reduced) { const r = itemRect(id); if (r) addFx({ kind: "boomdark", x: r.left + Math.min(120, r.width / 2), y: r.top + r.height / 2 }, 600); }
    cullThen([id], after);
  };
  const markSpawned = (ids) => {
    setSpawned((p) => { const n = new Set(p); ids.forEach((id) => n.add(id)); return n; });
    setTimeout(() => setSpawned((p) => { const n = new Set(p); ids.forEach((id) => n.delete(id)); return n; }), 1500);
  };
  const potionToCauldron = (origin) => {
    setGulping(true);
    setTimeout(() => setGulping(false), 700);
    if (reduced) return;
    const r = cauldronRef.current?.getBoundingClientRect();
    if (!r || !r.width) return;
    const { x, y } = origin || wizOrigin();
    addFx({ kind: "vial", x, y, dx: r.left + r.width / 2 - x, dy: r.top + 14 - y }, 640);
  };
  const shake = () => { if (reduced) return; setShaking(true); setTimeout(() => setShaking(false), 320); };
  // R6: graded micro-shake. Reuses the .bfm.shaking seam; level 1..3 picks .s1/.s2/.s3.
  const shakeN = (level = 1) => { if (reduced) return; setShakeLvl(level); setShaking(true); setTimeout(() => { setShaking(false); setShakeLvl(0); }, level >= 3 ? 420 : 320); };
  // R6: layered impact burst (sits ON TOP of the existing boom). big = heavier, arc = arcane violet.
  const impactBurst = (x, y, { big = false, arc = false } = {}) => { if (reduced) return; addFx({ kind: "impact", x, y, big, arc }, 560); };
  // R6: directional metal hit-sparks. n capped at 7 per the particle budget.
  const hitSparks = (x, y, n = 5, cool = false) => { if (reduced) return; const base = rand(0, 360); for (let i = 0; i < Math.min(n, 7); i++) { addFx({ kind: "hitspark", x, y, a: base + (i / Math.min(n, 7)) * 360 + rand(-14, 14), d: rand(22, 46), cool }, 380); } };
  // R6: kicked-up dust + ember puff. n capped at 6; motes drift up-and-out.
  const dustPuff = (x, y, n = 4, ash = false) => { if (reduced) return; for (let i = 0; i < Math.min(n, 6); i++) { const a = rand(-Math.PI * 0.85, -Math.PI * 0.15); const d = rand(16, 40); addFx({ kind: "emberdust", x, y, dx: Math.cos(a) * d, dy: Math.sin(a) * d - 12, ash }, 820); } };
  // R6: combo flare — ring count/reach scale with the combo (tier 1..3).
  const comboFlareAt = (x, y, combo = 1) => { if (reduced) return; addFx({ kind: "comboflare", x, y, ct: Math.min(3, Math.floor(combo / 3) + 1) }, 660); };
  const levitate = (id, ms = 1000) => {
    setLevitating((p) => new Set(p).add(id));
    setTimeout(() => setLevitating((p) => { const n = new Set(p); n.delete(id); return n; }), ms);
  };

  /* ═══ roaming agent wizard ═══ */
  const dockHome = () => {
    const r = wizRef.current?.getBoundingClientRect();
    return r && r.width ? { x: r.left, y: r.top } : { x: 20, y: (window.innerHeight || 600) - 130 };
  };
  const canRoam = () => !reduced && !overlayActive() && !agentBusyRef.current && !battlingRef.current;
  const itemRect = (id) => {
    const el = document.querySelector(`[data-iid="${id}"]`);
    const r = el?.getBoundingClientRect();
    return r && r.width && r.bottom > 0 && r.top < window.innerHeight ? r : null;
  };
  const setStatusDone = (id) => {
    pushUndo(`complete '${short(itemsRef.current.find((x) => x.id === id)?.title || "task", 24)}'`);
    // R9: recurring task -> auto-spawn next occurrence (recurring SUBtask respawns TOP-LEVEL: drop parentId)
    const it = itemsRef.current.find((x) => x.id === id);
    let clone = null;
    let kidClones = [];
    if (it && it.recurrence && it.recurrence !== "none") {
      const base = it.due && it.due >= todayStr() ? it.due : todayStr();
      // S2: derive a stable monthly anchor (preferred field, else the original due's day) so the
      // recurrence does not permanently drift after a short month.
      const anchorDay = it.anchorDay || (it.due ? Number(it.due.split("-")[2]) : undefined);
      const next = nextRecurDue(base, it.recurrence, anchorDay);
      if (next) {
        const newId = uid();
        clone = { ...it, id: newId, status: "open", completedAt: null, due: next, createdAt: Date.now(), aiRank: null, aiNote: null, reschedules: 0, parentId: null, anchorDay: anchorDay || it.anchorDay };
        // S2: re-spawn this task's OPEN child subtasks under the new clone (previously lost,
        // since the parent re-spawned with parentId:null and children kept the old/done parent).
        kidClones = itemsRef.current
          .filter((k) => k.parentId === id && k.status === "open")
          .map((k) => ({ ...k, id: uid(), parentId: newId, status: "open", completedAt: null, createdAt: Date.now(), aiRank: null, aiNote: null }));
      }
    }
    setItems((p) => {
      const flipped = p.map((i) => {
        if (i.id === id) return { ...i, status: "done", completedAt: Date.now() };
        // orphan-fix: completing a NON-recurring parent detaches its still-open children to
        // top-level (parentId:null) so they stay visible instead of vanishing from all open lists.
        if (!clone && i.parentId === id && i.status === "open") return { ...i, parentId: null };
        return i;
      });
      return clone ? [...flipped, clone, ...kidClones] : flipped;
    });
    if (clone) markSpawned([clone.id, ...kidClones.map((k) => k.id)]);
    // ═══ S3 Campaign Spine: ONE reward loop fired from this single completion funnel. ═══
    // Guard EVERY prefs.streak read against undefined (seed/legacy prefs have no streak key).
    const today = todayStr();
    // (a) STREAK — day-idempotent. Only the FIRST completion of a new day mutates prefs; same-day
    // completions return the SAME object reference so React bails the re-render & the quad-key save
    // doesn't thrash. Reads are fully guarded.
    setPrefs((p) => {
      const s = p.streak || { count: 0, best: 0, lastDay: null };
      if (s.lastDay === today) return p; // already counted today → no churn
      const yesterday = addDaysStr(today, -1);
      const count = (s.lastDay === yesterday ? (s.count || 0) : 0) + 1;
      const best = Math.max(s.best || 0, count);
      return { ...p, streak: { count, best, lastDay: today } };
    });
    // (b) COMBO — rapid consecutive completions inside COMBO_MS reward a flourish.
    const COMBO_MS = 12000;
    const now = Date.now();
    const c = comboRef.current;
    comboRef.current = { count: (now - c.last < COMBO_MS ? c.count : 0) + 1, last: now };
    const combo = comboRef.current.count;
    // (d) CAULDRON FLARE — one fx entry per completion, scaled by streak; reduced-motion safe.
    // Honors the S6 MAX_FX cap (the engine drops oldest when saturated).
    if (!reduced) {
      const r = cauldronRef.current?.getBoundingClientRect();
      if (r) addFx({ kind: "flare", x: r.left + r.width / 2, y: r.top + r.height / 2 }, 900);
    }
    // (e) PROMOTION — knight gear-up crossing. itemsRef.current is STALE here (effect-synced after
    // render), so derive the count from it directly and treat THIS id as now-done (+1 if it was open).
    if (it && it.frontId) {
      const wasDone = it.status === "done";
      const doneNow = itemsRef.current.filter((x) => x.frontId === it.frontId && x.status === "done" && x.id !== id).length + 1;
      const prevGear = gearRef.current[it.frontId] ?? gearForCount(wasDone ? doneNow - 1 : itemsRef.current.filter((x) => x.frontId === it.frontId && x.status === "done").length);
      const newGear = gearForCount(doneNow);
      gearRef.current[it.frontId] = newGear;
      if (newGear > prevGear) {
        const f = fMap[it.frontId];
        setTimeout(() => say(`⚔ PROMOTION! ${knightNameOf(f)} of ${f?.name || "the front"} ascends to gear ${newGear}. ${doneNow} ${stakes(it)}s felled.`, 6500), 900);
        if (!reduced) flashMood("celebrate", 1400);
      }
    }
    // COMBO fanfare last (so its line lands after the completion's own momentum line). say() honors mute.
    if (combo >= 3) {
      const fire = "🔥".repeat(Math.min(5, combo));
      setTimeout(() => say(`${fire} COMBO x${combo}! The board is ablaze — keep striking.`, 5000), combo === 3 ? 1200 : 600);
      if (!reduced && combo >= 4) flashMood("dance", 1600);
    }
  };

  const victoryBurst = (id) => {
    if (reduced) return;
    const r = itemRect(id);
    if (r) addFx({ kind: "victory", x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 }, 900);
  };
  const ceremonyBasic = (id, { quiet = false } = {}) => {
    victoryBurst(id);
    throwAtItem(id, () => burnThen([id], () => setStatusDone(id)));
    // S11: loud celebrate only on the showcase completion; quiet batch wins land as a calm 'pleased' nod.
    if (!quiet) {
      flashMood("celebrate", 1300);
      setTimeout(luckShower, 560);
      setTimeout(() => potionToCauldron(), 760);
      const next = Math.min(100, momentum + 9);
      say(`${quip("celebrate")} Momentum ${next} — ${momentumLevel(next)[1]}.`, 5500);
    } else flashMood("pleased", 800);
  };

  const ceremony = async (id, { quiet = false } = {}) => {
    const it = itemsRef.current.find((i) => i.id === id);
    const r0 = itemRect(id);
    if (!canRoam() || !r0) { ceremonyBasic(id, { quiet }); return; }
    agentBusyRef.current = true; agentSince.current = Date.now();
    const home = dockHome();
    setAgent({ x: home.x, y: home.y, mood: "idle", flip: false });
    await sleep(40);
    const tx = Math.max(6, r0.left - 92), ty = Math.min(Math.max(60, r0.top + r0.height / 2 - 44), window.innerHeight - 140);
    setAgent({ x: tx, y: ty, mood: "cast", flip: false });
    await sleep(840);
    const h = { x: tx + 56, y: ty + 24 };
    const r1 = itemRect(id) || r0;
    const ex = r1.left + Math.min(r1.width - 60, 240), ey = r1.top + r1.height / 2;
    addBeam(h.x, h.y, ex, ey);
    await sleep(240);
    addFx({ kind: "boom", x: ex, y: ey }, 700);
    starsAt(ex, ey, quiet ? 5 : 9);
    burnThen([id], () => setStatusDone(id));
    await sleep(420);
    if (!quiet) potionToCauldron(h);
    setAgent({ x: home.x, y: home.y, mood: "idle", flip: true });
    await sleep(840);
    setAgent(null);
    agentBusyRef.current = false;
    if (!quiet) {
      flashMood("celebrate", 1200);
      const next = Math.min(100, momentum + 9);
      say(`${quip("celebrate")} Momentum ${next} — ${momentumLevel(next)[1]}.`, 5500);
      if (it?.priority === 1 && Math.random() < 0.45) setTimeout(dragonFly, 900);
    } else flashMood("pleased", 800); // S11: calm nod for the silent batch members
  };

  const telekinesis = async (id, apply) => {
    const r0 = itemRect(id);
    if (!canRoam() || !r0) { apply(); levitate(id, 700); return; }
    agentBusyRef.current = true; agentSince.current = Date.now();
    const home = dockHome();
    setAgent({ x: home.x, y: home.y, mood: "idle", flip: false });
    await sleep(40);
    const tx = Math.max(6, r0.left - 92), ty = Math.min(Math.max(60, r0.top - 30), window.innerHeight - 140);
    setAgent({ x: tx, y: ty, mood: "cast", flip: false });
    await sleep(840);
    const h = { x: tx + 56, y: ty + 24 };
    levitate(id, 1100);
    addBeam(h.x, h.y, r0.left + 80, r0.top + r0.height / 2);
    starsAt(r0.left + 60, r0.top + 6, 5);
    await sleep(520);
    apply();
    await sleep(300);
    setAgent({ x: home.x, y: home.y, mood: "idle", flip: true });
    await sleep(840);
    setAgent(null);
    agentBusyRef.current = false;
  };

  const openFrontRoam = async (frontId) => {
    const el = document.querySelector(`[data-frontbtn="${frontId}"]`);
    const r0 = el?.getBoundingClientRect();
    if (!canRoam() || !r0 || !r0.width) { setView("fronts"); setActiveFront(frontId); return; }
    agentBusyRef.current = true; agentSince.current = Date.now();
    const home = dockHome();
    setAgent({ x: home.x, y: home.y, mood: "idle", flip: false });
    await sleep(40);
    setAgent({ x: Math.max(6, r0.left - 30), y: Math.max(56, r0.top - 50), mood: "cast", flip: false });
    await sleep(840);
    starsAt(r0.left + r0.width / 2, r0.top + r0.height / 2, 6);
    setView("fronts"); setActiveFront(frontId);
    await sleep(450);
    setAgent({ x: home.x, y: home.y, mood: "idle", flip: true });
    await sleep(840);
    setAgent(null);
    agentBusyRef.current = false;
  };

  const conjureCreate = async (valid) => {
    if (!valid.length) return;
    const commit = () => { setItems((p) => [...p, ...valid]); markSpawned(valid.map((v) => v.id)); };
    const mainEl = document.querySelector(".bfm-main");
    const r0 = mainEl?.getBoundingClientRect();
    if (!canRoam() || !r0) { commit(); flashMood("cast", 800); return; }
    agentBusyRef.current = true; agentSince.current = Date.now();
    const home = dockHome();
    setAgent({ x: home.x, y: home.y, mood: "idle", flip: false });
    await sleep(40);
    const cx = r0.left + Math.min(r0.width * 0.4, 280), cy = Math.min(r0.top + 140, window.innerHeight * 0.45);
    setAgent({ x: Math.max(6, cx - 130), y: Math.max(56, cy - 40), mood: "cast", flip: false });
    await sleep(840);
    conjureAt(cx, cy);
    starsAt(cx, cy, 7);
    await sleep(420);
    commit();
    await sleep(400);
    setAgent({ x: home.x, y: home.y, mood: "idle", flip: true });
    await sleep(840);
    setAgent(null);
    agentBusyRef.current = false;
  };

  const meteorClear = async (ids) => {
    if (!ids.length) return;
    pushUndo(`clear ${ids.length} task${ids.length === 1 ? "" : "s"}`);
    flashMood("cast", 1400);
    if (!reduced) {
      const w = window.innerWidth || 800, hgt = window.innerHeight || 600;
      const n = Math.min(5, Math.max(2, Math.ceil(ids.length / 3)));
      for (let k = 0; k < n; k++) setTimeout(() => meteorAt(rand(w * 0.25, w * 0.85), rand(140, hgt * 0.55)), k * 240);
      await sleep(700);
    }
    burnThen(ids, () => removeItems(ids), 55);
    await sleep(500 + ids.length * 55);
  };

  /* load */
  useEffect(() => {
    (async () => {
      const [f, it, ch, pr] = await Promise.all([loadKey(SKEY.fronts), loadKey(SKEY.items), loadKey(SKEY.chats), loadKey(SKEY.prefs)]);
      const itArr = Array.isArray(it) ? it : [];
      setItems(itArr);
      setChats(ch && typeof ch === "object" ? ch : {});
      if (Array.isArray(f) && f.length) {
        setFronts(f.map((fr, i) => ({ creature: CREATURE_KEYS[i % CREATURE_KEYS.length], ...fr })));
      } else { setFronts([]); }
      // S3: seed gearRef from the FRESHLY-LOADED items (not the knightGear closure, which reads
      // pre-commit render-state) so upgraded users don't trigger phantom promotions on first done.
      const seed = {};
      itArr.forEach((x) => { if (x.status === "done" && x.frontId) seed[x.frontId] = (seed[x.frontId] || 0) + 1; });
      const g = {}; Object.keys(seed).forEach((fid) => { g[fid] = gearForCount(seed[fid]); });
      gearRef.current = g;
      if (pr) {
        setPrefs((p) => ({ ...p, ...pr }));
        try { const ks = JSON.parse(window.localStorage.getItem("local-ai-keys") || "null"); if (ks) setPrefs((p) => ({ ...p, groqKey: ks.groqKey || p.groqKey || "", anthropicKey: ks.anthropicKey || p.anthropicKey || "" })); } catch (e) {}
        if (pr.view) setView(pr.view);
        if (pr.activeFront) setActiveFront(pr.activeFront);
      }
      setLoaded(true);
      setTimeout(() => { skipSave.current = false; }, 50);
    })();
  }, []);

  /* debounced save */
  useEffect(() => {
    if (skipSave.current) return;
    setSaving(true);
    const tm = setTimeout(async () => {
      const { groqKey, anthropicKey, ...prefsNoSecrets } = prefs;
      const results = await Promise.all([saveKey(SKEY.fronts, fronts), saveKey(SKEY.items, items), saveKey(SKEY.chats, chats), saveKey(SKEY.prefs, prefsNoSecrets)]);
      try { window.localStorage.setItem("local-ai-keys", JSON.stringify({ groqKey: groqKey || "", anthropicKey: anthropicKey || "" })); } catch (e) {}
      setSaving(false);
      if (Array.isArray(results) && results.some((r) => r === false)) { try { say("Storage is full — your latest change may NOT be saved. Free up space.", 6000); } catch (e) { console.warn("save failed (storage full)"); } }
    }, 600);
    return () => clearTimeout(tm);
  }, [fronts, items, chats, prefs]);

  /* flush latest state to localStorage synchronously on tab/PWA close so the 600ms debounce
     window can't drop the last edit (localStorage.setItem is sync and survives pagehide). */
  useEffect(() => {
    const flush = () => {
      try {
        const { groqKey, anthropicKey, ...prefsNoSecrets } = prefs;
        localStorage.setItem(SKEY.fronts, JSON.stringify(fronts));
        localStorage.setItem(SKEY.items, JSON.stringify(items));
        localStorage.setItem(SKEY.chats, JSON.stringify(chats));
        localStorage.setItem(SKEY.prefs, JSON.stringify(prefsNoSecrets));
      } catch (e) {}
    };
    const onVis = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVis);
    return () => { window.removeEventListener("pagehide", flush); document.removeEventListener("visibilitychange", onVis); };
  }, [fronts, items, chats, prefs]);

  /* remember where Charlie is between sessions */
  useEffect(() => {
    if (!loaded) return;
    setPrefs((p) => (p.view === view && p.activeFront === activeFront ? p : { ...p, view, activeFront }));
  }, [view, activeFront, loaded]);

  const fMap = useMemo(() => Object.fromEntries(fronts.map((f) => [f.id, f])), [fronts]);
  const itemsByFront = useMemo(() => { const m = {}; items.forEach((i) => { m[i.frontId] = (m[i.frontId] || 0) + 1; }); return m; }, [items]);
  const t = todayStr();

  const openTasks = items.filter((i) => i.status === "open");
  const overdue = openTasks.filter((i) => i.due && i.due < t);
  const dueToday = openTasks.filter((i) => i.due === t);
  const p1s = openTasks.filter((i) => i.type === "task" && i.priority === 1 && (!i.due || i.due > t));
  const doneToday = items.filter((i) => i.status === "done" && i.completedAt && new Date(i.completedAt).toDateString() === new Date().toDateString());
  const plannedMin = [...overdue, ...dueToday].reduce((s, i) => s + (i.estMin || 0), 0);
  const triageOn = prefs.triageDate === t;

  /* ── task dependencies (prod-5): backward-compatible, never throws ── */
  // depsOf: blocker ids for an item, sourced deps[] -> parentId -> DEP_RE notes heuristic.
  const depsOf = (it) => {
    if (!it) return [];
    try {
      const all = itemsRef.current || [];
      if (Array.isArray(it.deps) && it.deps.length) {
        return it.deps.filter((id) => all.some((x) => x.id === id && x.status === "open"));
      }
      if (it.parentId && all.some((x) => x.id === it.parentId && x.status === "open")) {
        return [it.parentId];
      }
      // heuristic: notes mention a dependency AND another open task's title appears in notes
      const notes = (it.notes || "");
      if (it.status === "open" && DEP_RE.test(notes)) {
        const low = notes.toLowerCase();
        const hit = all.find((x) =>
          x.id !== it.id && x.status === "open" && !x.parentId && x.frontId === it.frontId &&
          x.title && x.title.length >= 4 && low.includes(x.title.toLowerCase())
        );
        if (hit) return [hit.id];
      }
    } catch { /* defensive */ }
    return [];
  };
  // isBlocked: true when any blocker is still open.
  const isBlocked = (it) => {
    try {
      if (!it || it.status !== "open") return false;
      const all = itemsRef.current || [];
      return depsOf(it).some((id) => all.some((x) => x.id === id && x.status === "open"));
    } catch { return false; }
  };
  // blockerOf: the first open blocker item (or null).
  const blockerOf = (it) => {
    try {
      const all = itemsRef.current || [];
      const ids = depsOf(it);
      for (const id of ids) {
        const b = all.find((x) => x.id === id && x.status === "open");
        if (b) return b;
      }
    } catch { /* defensive */ }
    return null;
  };

  /* ── R8 strategic signals: compact, token-aware derived intel for the wizard ── */
  const strategicSignals = useMemo(() => {
    const now = Date.now();
    const today = todayStr();
    const open = items.filter((i) => i.status === "open" && i.type === "task");
    const ageDays = (i) => (i.createdAt ? Math.floor((now - i.createdAt) / 864e5) : 0);
    const overdueDays = (i) => (i.due && i.due < today ? Math.floor((new Date(today) - new Date(i.due)) / 864e5) : 0);
    const isStale = (i) => ageDays(i) > 14;
    const stuck = [];
    open.forEach((i) => {
      const od = overdueDays(i);
      const rs = i.reschedules || 0;
      const stale = isStale(i);
      let reason = null,
        sev = 0;
      if (od > 3) { reason = `overdue ${od}d`; sev = od; }
      else if (rs >= 2) { reason = `rescheduled ${rs}x`; sev = rs * 2; }
      else if (stale && (i.priority || 2) <= 2) { reason = `open ${ageDays(i)}d`; sev = ageDays(i) / 7; }
      if (reason) stuck.push({ title: short(i.title, 30), front: fMap[i.frontId]?.name || "", reason, _sev: sev });
    });
    stuck.sort((a, b) => b._sev - a._sev);
    // duplicate clusters by normalized title
    const groups = {};
    open.forEach((i) => { const k = normalize(i.title); if (!k) return; (groups[k] = groups[k] || []).push(i.title); });
    const duplicates = Object.values(groups).filter((g) => g.length >= 2).map((g) => g.map((t) => short(t, 30))).slice(0, 4);
    // stale list
    const stale = open
      .filter((i) => isStale(i))
      .sort((a, b) => ageDays(b) - ageDays(a))
      .slice(0, 4)
      .map((i) => ({ title: short(i.title, 30), front: fMap[i.frontId]?.name || "", days: ageDays(i) }));
    // load by front
    const counts = {};
    open.forEach((i) => { counts[i.frontId] = (counts[i.frontId] || 0) + 1; });
    let bigFront = null;
    Object.entries(counts).forEach(([fid, c]) => { if (!bigFront || c > bigFront.openCount) bigFront = { name: fMap[fid]?.name || "", openCount: c }; });
    const oldestOpenDays = open.reduce((mx, i) => Math.max(mx, ageDays(i)), 0);
    const overdueCount = open.filter((i) => i.due && i.due < today).length;
    return {
      stuck: stuck.slice(0, 5).map(({ _sev, ...r }) => r),
      duplicates,
      stale,
      oldestOpenDays,
      bigFront,
      overdueCount,
      totalOpen: open.length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, tick]);
  useEffect(() => { signalsRef.current = strategicSignals; }, [strategicSignals]);

  function smartCmpStatic(today) {
    // precompute the set of open, non-subtask ids once per factory call (prod-6)
    const _open = new Set((itemsRef.current || []).filter((i) => i.status === "open" && !i.parentId).map((i) => i.id));
    const _blocked = (i) => {
      if (!i || i.status !== "open") return false;
      const ids = depsOf(i);
      for (const id of ids) if (_open.has(id)) return true;
      return false;
    };
    return (a, b) => {
      // prod-6: leading tie-break — blocked tasks sort AFTER unblocked; other stages unchanged.
      const ba = _blocked(a), bb = _blocked(b);
      if (ba !== bb) return ba ? 1 : -1; // unblocked ranks first
      const bucket = (i) => (i.due && i.due < today ? 0 : i.due === today ? 1 : i.due ? 2 : 3);
      if (bucket(a) !== bucket(b)) return bucket(a) - bucket(b);
      if ((a.priority || 2) !== (b.priority || 2)) return a.priority - b.priority;
      if (a.due && b.due && a.due !== b.due) return a.due < b.due ? -1 : 1;
      return a.createdAt - b.createdAt;
    };
  }
  const smartCmp = smartCmpStatic(t);
  const sortItems = (arr) => {
    arr = arr.filter((i) => !i.parentId);
    const c = [...arr];
    if (sortMode === "ai") c.sort((a, b) => (a.aiRank ?? 999) - (b.aiRank ?? 999));
    else if (sortMode === "due") c.sort((a, b) => ((a.due || "9999") < (b.due || "9999") ? -1 : 1));
    else if (sortMode === "front") c.sort((a, b) => (fMap[a.frontId]?.order ?? 99) - (fMap[b.frontId]?.order ?? 99) || smartCmp(a, b));
    else c.sort(smartCmp);
    return c;
  };
  const triageFilter = (arr) => (triageOn ? arr.filter((i) => i.status !== "open" || i.priority === 1 || (i.due && i.due <= t)) : arr);

  /* greeting + overload offer */
  useEffect(() => {
    if (!loaded || prefs.mute) return;
    const greet = setTimeout(() => {
      if (openTasks.length > 10 || overdue.length >= 4) {
        setWizMood("angry");
        say("The fog gathers — your forces are SCATTERED. Press 🆘 or tell me you're overwhelmed, and I will triage.", 12000);
      } else if (overdue.length) { setWizMood("angry"); say(quip("overdue", { n: overdue.length })); }
      else say("The war room is open. What falls first?");
    }, 1200);
    return () => clearTimeout(greet);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  useEffect(() => {
    if (!loaded) return;
    setWizMood((m) => (["celebrate", "think", "cast", "dance", "guard", "pleased", "concern"].includes(m) ? m : overdue.length ? "angry" : "idle"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, loaded]);

  /* ambient acts */
  useEffect(() => {
    if (!loaded || prefs.mute) return;
    const iv = setInterval(() => {
      if (assistBusy || modal || clarify || confirmBox || battlingRef.current || overlayActive() || agentBusyRef.current) return;
      // WT-4: brief cooldown after an overlay (war room / focus) closes, so its close message isn't
      // immediately chased by ambient banter.
      if (Date.now() - lastOverlayCloseAt.current < 22000) return;
      // WT-4: most ticks stay silent — softer cadence on top of the longer interval.
      if (Math.random() < 0.5) return;
      const top = [...openTasks].sort(smartCmpStatic(t))[0];
      const r = Math.random();
      if (r < 0.28) {
        const stuck = strategicSignals.stuck;
        if (stuck.length && Math.random() < 0.15) {
          flashMood("concern", 900); // S11: a face to the honest-coach stall signal (was text-only)
          sayAmbient(`"${short(stuck[0].title, 28)}" has stalled (${stuck[0].reason}). Do it, shrink it, or kill it.`, 6000);
        } else if (top) sayAmbient(quip("idle", { t: short(top.title) }));
      } else if (r < 0.5) {
        flashMood("dance", 2600);
        if (Math.random() < 0.7) sayAmbient(quip("dance"), 5000);
      } else if (r < 0.72 && openTasks.length) {
        const target = pick(openTasks);
        throwAtItem(target.id, () => {
          setScorched((p) => new Set(p).add(target.id));
          setTimeout(() => setScorched((p) => { const n = new Set(p); n.delete(target.id); return n; }), 800);
        });
        sayAmbient(quip("scorch", { t: short(target.title, 28) }), 5000);
      } else if (r < 0.95 && fronts.length) {
        const f = pick(fronts);
        const c = CREATURES[f.creature];
        if (c) {
          creatureSpeak(f.id, pick(c.lines));
          if (Math.random() < 0.5) setTimeout(() => { flashMood("pleased", 700); sayAmbient(`${knightNameOf(f)} reports from ${f.name}. ${pick(WIZ_RETORTS)}`, 5000); }, 1600); // S11: a pleased nod fits a good knight-report better than a cast
        }
      } else dragonFly();
    }, 140000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, items, fronts, prefs.mute, assistBusy, modal, clarify, confirmBox]);

  /* poke → battle */
  const voiceOK = useRef(false);
  const voiceDenied = useRef(false);
  const voiceStarting = useRef(false);
  // R12: stop any dangling SpeechRecognition on unmount so it can't fire setState after teardown
  useEffect(() => () => { try { recRef.current && recRef.current.stop(); } catch { /* noop */ } }, []);
  const clearChatter = () => { setBubble(null); setCreatureTalk(null); setClarify(null); lastOverlayCloseAt.current = Date.now(); };
  const blastDelete = (id, after) => {
    const r = itemRect(id);
    const fin = () => burnThen([id], after);
    if (r && !reduced) { flashMood("cast", 700); throwBall(r.left + Math.min(140, r.width / 2), r.top + r.height / 2, fin); } else fin();
  };
  const fightRef2 = useRef({ key: null, hits: 0, last: 0, lockUntil: 0, tiredUntil: 0 });
  const slashAt = (x, y, big = false) => { if (reduced) return; addFx({ kind: "slash", x, y, big, a: rand(-55, 55) }, 460); };
  const fightHit = (kind, x, y, f) => {
    const now = Date.now(); const F = fightRef2.current;
    const key = kind + (f ? f.id : "");
    if (kind === "wizard" && F.lockUntil > now) { starsAt(x, y, 3); if (now - (F.lastTalk || 0) > 4500) { F.lastTalk = now; sayAmbient(pick(["I SAID work.", "No. The cauldron remembers your insolence.", "Strike me again AFTER you strike a task."]), 3200); } return; }
    if (kind === "knight" && F.tiredUntil > now) { slashAt(x + rand(-20, 20), y + rand(-14, 14)); if (now - (F.lastTalk || 0) > 4500) { F.lastTalk = now; say(pick(["*pant* ... a knight... NEVER yields...", "Tired... not beaten. Never beaten.", "My arms burn. My spirit does not."]), 3500); } return; }
    F.hits = F.key === key && now - F.last < 6000 ? F.hits + 1 : 1;
    F.key = key; F.last = now;
    const h = F.hits;
    if (kind === "wizard") {
      if (h < 3) { starsAt(x, y, 5); flashMood("angry", 800); if (h === 1) sayAmbient(quip("poke"), 2600); }
      else if (h < 6) { flashMood("angry", 1000); throwBall(x + rand(-70, 70), y + rand(-50, 30)); if (h === 3) sayAmbient(pick(["Bold. Foolish, but bold.", "You DARE strike the archmage?", "Careful, Commander. I bite back."]), 3000); }
      else if (h < 9) { const o = wizOrigin(); addBeam(o.x, o.y, x, y); setTimeout(() => { addFx({ kind: "boom", x, y }, 700); impactBurst(x, y, { arc: true }); hitSparks(x, y, 5, true); }, 220); flashMood("cast", 700); if (Math.random() < 0.25) startBattle(); if (h === 6) sayAmbient(pick(["FEEL the arcane!", "Last warning, mortal.", "My patience burns away faster than my enemies."]), 3000); }
      else {
        F.hits = 0; F.lockUntil = now + 30000; flashMood("cast", 1600);
        [0, 250, 500].forEach((d, i) => setTimeout(() => meteorAt(x + (i - 1) * 90 + rand(-25, 25), y + rand(-25, 25)), d));
        setTimeout(() => say("ENOUGH. You are DEFEATED, mortal \u2014 the duel is MINE. Thirty seconds of silence... then you WORK.", 9000), 800);
      }
    } else {
      const c2 = f ? CREATURES[f.creature] : null;
      const nm = c2 ? c2.name : "The knight";
      if (h === 1) { slashAt(x, y); hitSparks(x, y, 4); dustPuff(x, y + 10, 3); if (f && c2) creatureSpeak(f.id, pick(["En garde, Commander!", "A spar? GLADLY.", "Test my steel, then!"])); }
      else if (h < 4) { slashAt(x + rand(-16, 16), y + rand(-12, 12)); hitSparks(x, y, 3); }
      else if (h < 7) { slashAt(x, y, true); slashAt(x + 26, y + 10); hitSparks(x, y, 6); impactBurst(x, y); shakeN(1); setTimeout(() => addFx({ kind: "boom", x, y }, 600), 180); if (h === 4) say(`${nm}: ${pick(["SHIELD BASH!", "You press hard \u2014 GOOD!", "For the front!"])}`, 2600); }
      else {
        F.hits = 0; F.tiredUntil = now + 30000;
        slashAt(x - 22, y, true); slashAt(x + 22, y - 8, true); setTimeout(() => slashAt(x, y + 14, true), 200);
        say(`${nm}: *panting* You fight... well. I tire \u2014 but a knight's spirit is INDOMITABLE. Honor the duel: go WIN something.`, 8000);
      }
    }
  };
  // CLICK-BATTLE: tap a task-goblin in the pressure scene → the front's knight strikes it.
  const goblinRef = useRef({ key: null, hits: 0, last: 0 });
  const goblinHit = (frontId, idx, e) => {
    if (e) { e.stopPropagation(); e.preventDefault(); }
    const x = (e && e.clientX) || (window.innerWidth || 800) / 2;
    const y = (e && e.clientY) || 120;
    const now = Date.now(); const G = goblinRef.current;
    const key = frontId + ":" + idx;
    G.hits = G.key === key && now - G.last < 1400 ? G.hits + 1 : 1;
    G.key = key; G.last = now;
    const h = G.hits;
    setStrikeFront(frontId);
    clearTimeout(strikeTimer.current);
    strikeTimer.current = setTimeout(() => setStrikeFront(null), 640);
    impactBurst(x, y, { big: h >= 3 });
    hitSparks(x, y, h >= 3 ? 6 : 4);
    dustPuff(x, y + 8, 3, true);
    shakeN(h >= 3 ? 2 : 1);
    const felled = h >= 3;
    setGoblinFx({ key, kind: felled ? "dying" : "hit" });
    clearTimeout(goblinFxTimer.current);
    goblinFxTimer.current = setTimeout(() => setGoblinFx(null), felled ? 520 : 440);
    if (felled) { comboFlareAt(x, y, h); if (!reduced) flashMood("pleased", 700); }
  };
  const pokeWizard = (e) => { fightHit("wizard", (e && e.clientX) || (window.innerWidth || 800) - 130, (e && e.clientY) || (window.innerHeight || 600) - 170); };
  const startBattle = () => {
    if (battlingRef.current) return;
    setBattling(true);
    say(QUIPS.battle[0], 5000);
    const w = () => window.innerWidth || 800;
    let round = 0;
    const exchange = () => {
      if (round >= 5) { flashMood("celebrate", 1400); say(pick(QUIPS.battleEnd), 7000); setBattling(false); return; }
      const o = wizOrigin();
      const sx = w() + 40, sy = o.y + rand(-160, 60);
      addFx({ kind: "bolt", x: sx, y: sy, dx: o.x + 26 - sx, dy: o.y - sy }, 720);
      setTimeout(() => {
        flashMood("guard", 700);
        addFx({ kind: "shield", x: o.x + 22, y: o.y + 6 }, 600);
        addFx({ kind: "boomdark", x: o.x + 30, y: o.y }, 650);
        shake();
        setTimeout(() => {
          { const rr = Math.random(); const tx = rand(w() * 0.45, w() * 0.92), ty = rand(90, (window.innerHeight || 600) * 0.5);
            if (rr < 0.45) throwBall(tx, ty);
            else if (rr < 0.75) { const o2 = wizOrigin(); addBeam(o2.x, o2.y, tx, ty); flashMood("cast", 500); setTimeout(() => addFx({ kind: "boom", x: tx, y: ty }, 700), 240); }
            else meteorAt(tx, ty); }
          if (round === 1 || round === 3) say(pick(QUIPS.battle.slice(1)), 4200);
        }, 330);
      }, 690);
      round += 1;
      setTimeout(exchange, 1500);
    };
    exchange();
  };

  /* keyboard */
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select";
      if (typing) { if (e.key === "Escape") e.target.blur(); return; }
      if (e.key === "/" && !overlayActive()) { e.preventDefault(); assistRef.current?.focus(); }
      if (e.key === "n" && !modal && !overlayActive()) { e.preventDefault(); newDraft(); }
      if (e.key === "f" && !modal && !overlayActive()) { e.preventDefault(); enterFocus(); }
      if (e.key === "w" && !modal && !overlayActive()) { e.preventDefault(); openWarRoom(); }
      if (e.key === "Escape") {
        if (showLogRef.current) setShowLog(false); // WT-3: Esc closes the ledger
        if (recoveryRef.current) setRecovery(null);
        else if (warRef.current) closeWarRoom(false);
        else if (focusRef.current) setFocus(null);
        setModal(null); setBrainFront(null); setClarify(null); setConfirmBox(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modal]);

  // WT-3: click-away to close the ledger (active only while open). Clicks inside the panel or on
  // the 💬 toggle are ignored; everything else closes it. Listens on mousedown so it does not
  // fight the 💬 onClick (which stopPropagation + toggles on the same tick).
  useEffect(() => {
    if (!showLog) return;
    const onDown = (e) => {
      if (e.target.closest && e.target.closest(".bfm-logpanel, .bfm-logbtn")) return;
      setShowLog(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showLog]);

  /* item ops */
  const toggle = (id) => {
    const it = items.find((i) => i.id === id);
    if (!it) return;
    if (it.status === "open") ceremony(id);
    else setItems((p) => p.map((i) => (i.id === id ? { ...i, status: "open", completedAt: null } : i)));
  };
  const snooze = (id) => setItems((p) => p.map((i) => {
    if (i.id !== id) return i;
    const base = i.due && i.due > t ? i.due : t;
    return { ...i, due: addDaysStr(base, 1), reschedules: (i.reschedules || 0) + 1 };
  }));
  const saveItem = (d) => {
    if (!d.title.trim()) return;
    // prod-3: normalize a non-ISO due via parseDue; null stays null (no-deadline byte-identical).
    if (d.due && !/^\d{4}-\d{2}-\d{2}$/.test(d.due)) {
      const resolved = parseDue(d.due);
      d = { ...d, due: resolved || null };
    }
    if (d.id) setItems((p) => p.map((i) => (i.id === d.id ? { ...i, ...d, reschedules: i.due && d.due && d.due !== i.due ? (i.reschedules || 0) + 1 : i.reschedules || 0 } : i)));
    else {
      const nid = uid();
      setItems((p) => [...p, { ...d, id: nid, status: "open", createdAt: Date.now(), aiRank: null, aiNote: null }]);
      markSpawned([nid]);
      if (d.gcal && d.type === "event" && d.due) gcalPush({ ...d, id: nid });
    }
    setModal(null);
  };
  // S6-B: THE single delete seam. Drops the item AND any one-level subtasks (parentId===id),
  // fixing the orphaned-subtask bug across every delete path (deleteItem / tryLocalCommand /
  // rowProps.onDelete / war-room / multi-id applyActions). One-level model confirmed (canAddSub @930).
  // Undo is child-safe — pushUndo snapshots the full items array. Future cull motion routes through here.
  const removeItem = (id) => setItems((p) => p.filter((i) => i.id !== id && i.parentId !== id));
  const removeItems = (ids) => { const set = new Set(ids); setItems((p) => p.filter((i) => !set.has(i.id) && !set.has(i.parentId))); };
  const deleteItem = (id) => { pushUndo(`delete '${short(itemsRef.current.find((x) => x.id === id)?.title || "item", 24)}'`); setModal(null); cullDelete(id, () => removeItem(id)); say(`Culled. Say "undo" to bring it back.`, 4500); }; // S12: cold cull, not warm burn
  const newDraft = (over = {}) => {
    // design-r5-2: with zero fronts a task would get frontId:undefined. Steer the
    // user to forge a front first instead of opening a broken modal.
    if (fronts.length === 0 && !over.frontId) {
      setView("fronts"); setActiveFront("all"); setFrontModal({ mode: "create" }); // r3(#2): open the stable modal instead of the inline input
      say("Forge a battlefront first — every order needs a front to live on.", 4500);
      return;
    }
    setModal({
      id: null, title: "", notes: "", type: "task", priority: 2, estMin: null, recurrence: "none",
      frontId: activeFront !== "all" ? activeFront : fronts[0]?.id, due: null, time: null, ...over,
    });
  };
  // design-r5-1/r5-2: inline front creation. Object shape is byte-identical to
  // FrontsModal.add so storage + the modal stay consistent. Focuses the new front.
  const createFront = (name) => {
    const nm = (name || "").trim();
    if (!nm) return;
    const nid = uid();
    setFronts((p) => { const ck = CREATURE_KEYS[p.length % CREATURE_KEYS.length]; return [...p, { id: nid, name: nm, color: FRONT_COLORS[p.length % FRONT_COLORS.length], creature: ck, knightName: punKnightName(nm, ck), note: "", order: p.length }]; });
    setActiveFront(nid);
    setView("fronts");
  };
  // r3(#2): rename a front by id (used by the stable FrontNameModal in rename mode).
  const renameFront = (frontId, name) => {
    const nm = (name || "").trim();
    if (!nm) return;
    setFronts((p) => p.map((x) => (x.id === frontId ? { ...x, name: nm } : x)));
  };
  // r3(#1): guarantees a real front id for created items. If fronts exist, use the first;
  // otherwise synchronously mint a "General" front (same shape as createFront) and return its id so the
  // task NEVER gets frontId:undefined when the board is empty. Mirrors fronts via fMap-friendly setFronts.
  const ensureDefaultFront = () => {
    if (fronts[0]?.id) return fronts[0].id;
    const nid = uid();
    setFronts((p) => (p.length ? p : [{ id: nid, name: "General", color: FRONT_COLORS[0], creature: CREATURE_KEYS[0], knightName: punKnightName("General", CREATURE_KEYS[0]), note: "", order: 0 }]));
    return nid;
  };
  // r3(#3): delete a battlefront. Opens the DeleteFrontModal which (for a non-empty front) lets
  // Charlie move its tasks to another front before removing it, or — if it's the only front —
  // delete the front AND its tasks. Empty fronts confirm-and-go. Everything routes through the two
  // executors below, which pushUndo (with a fronts snapshot) FIRST so doUndo fully restores.
  const deleteFront = (frontId) => { if (frontId) setDeleteFrontId(frontId); };
  // Move this front's items to destId, then remove the front. (destId must be a different real front.)
  const moveTasksAndDeleteFront = (frontId, destId) => {
    if (!frontId || !destId || frontId === destId) return;
    pushUndo("delete a battlefront", fronts);
    setItems((p) => p.map((i) => (i.frontId === frontId ? { ...i, frontId: destId } : i)));
    setFronts((p) => p.filter((f) => f.id !== frontId).map((f, k) => ({ ...f, order: k })));
    if (activeFront === frontId) setActiveFront(destId);
    setDeleteFrontId(null);
    say(`Front folded in. Its orders moved over. Say "undo" to restore.`, 5000);
  };
  // Remove the front AND every item on it (used for an empty front, or the only-front case).
  const deleteFrontAndTasks = (frontId) => {
    if (!frontId) return;
    pushUndo("delete a battlefront and its tasks", fronts);
    setItems((p) => p.filter((i) => i.frontId !== frontId));
    setFronts((p) => p.filter((f) => f.id !== frontId).map((f, k) => ({ ...f, order: k })));
    if (activeFront === frontId) setActiveFront("all");
    setDeleteFrontId(null);
    say(`Battlefront razed. Say "undo" to bring it back.`, 5000);
  };
  const quickAddTask = (frontId, title, extra = {}) => {
    const nid = uid();
    // prod-3: pull a trailing/inline due phrase out of the title; explicit extra.due wins.
    const { text: cleanTitle, due: phraseDue } = stripDuePhrase(title);
    const finalTitle = (cleanTitle || title).trim() || title;
    const due = extra.due || phraseDue || null;
    setItems((p) => [...p, { id: nid, frontId, type: "task", title: finalTitle, notes: extra.notes || "", priority: extra.priority || 2, due, time: null, estMin: extra.estMin || null, recurrence: extra.recurrence || "none", status: "open", createdAt: Date.now(), aiRank: null, aiNote: null }]);
    markSpawned([nid]);
  };

  /* AI re-sort */
  const aiResort = async () => {
    const open = items.filter((i) => i.status === "open" && i.type === "task");
    if (!open.length) return;
    setAiBusy(true); setAiErr(null); setWizMood("think");
    try {
      const payload = open.map((i) => { const b = blockerOf(i); return { id: i.id, title: i.title, front: fMap[i.frontId]?.name, priority: i.priority, due: i.due, est: i.estMin, notes: i.notes, blocked: isBlocked(i), blockedBy: b ? b.title : null }; });
      const prompt = `Today is ${todayStr()}. Prioritize these tasks for a solo marketing agency operator whose #1 goal is closing new paying clients (none currently active). Respect dependencies in notes. Revenue, pipeline, and overdue work first.
A blocked task must rank AFTER the task it depends on (see "blocked"/"blockedBy").
Tasks: ${JSON.stringify(payload)}
Respond with ONLY raw JSON, no markdown: {"order":["id",...],"why":{"id":"reason, max 8 words"}}`;
      const parsed = parseJSON(await callClaude([{ role: "user", content: prompt }]));
      setItems((p) => p.map((i) => {
        const idx = parsed.order.indexOf(i.id);
        return idx >= 0 ? { ...i, aiRank: idx, aiNote: parsed.why?.[i.id] || null } : i;
      }));
      setSortMode("ai");
      say("Battle order set. Top of the list. NOW.", 5000);
    } catch (e) { setAiErr((/needs-a-brain/.test(String(e && e.message)) ? "Add a free Groq API key in Settings to sort with AI." : /ai-parse/.test(String(e && e.message)) ? "The AI's reply came back garbled — try again." : (e && e.message)) || "AI sort failed"); }
    setAiBusy(false); setWizMood(overdue.length ? "angry" : "idle");
  };

  /* ═══ FOCUS MODE ═══ */
  const focusCandidates = () => {
    const c = [...itemsRef.current.filter((i) => i.status === "open" && i.type === "task")];
    c.sort(smartCmpStatic(todayStr()));
    // prod-9: annotate (do NOT filter) — blocked picks are kept but ranked last via prod-6.
    return c.slice(0, 4).map((it) => { const b = isBlocked(it) ? blockerOf(it) : null; return { ...it, _blocked: !!b, _blockerTitle: b ? b.title : "" }; });
  };
  const enterFocus = () => {
    clearChatter();
    if (!focusCandidates().length) { say("Focus on WHAT? The board is empty. Add a target first.", 5000); return; }
    setBrainFront(null); setDayPanel(null); setWarRoom(null); setRecovery(null);
    setFocus({ stage: "pick", id: null, startedAt: null });
    say("Choose your target. ONE enemy at a time.", 6000);
  };
  const pickFocusTarget = (id) => {
    setFocus({ stage: "on", id, startedAt: Date.now() });
    const it = itemsRef.current.find((i) => i.id === id);
    // prod-9: still allow blocked picks, but warn that it waits on a prerequisite.
    const b = it ? (isBlocked(it) ? blockerOf(it) : null) : null;
    if (b) say(`This one waits on '${short(b.title, 28)}' — sure you want it first? Either way, NOTHING else exists now. Begin.`, 8000);
    else say(`'${it?.title}' stands alone before you. NOTHING else exists. Begin.`, 7000);
  };
  const completeFocusTask = () => {
    const f = focusRef.current;
    if (!f || !f.id) return;
    const r = document.querySelector(`[data-iid="${f.id}"]`)?.getBoundingClientRect();
    if (r) { addFx({ kind: "boom", x: r.left + r.width / 2, y: r.top + r.height / 2, big: true }, 750); starsAt(r.left + r.width / 2, r.top + r.height / 2, 10); }
    burnThen([f.id], () => setStatusDone(f.id));
    flashMood("celebrate", 1300);
    setTimeout(() => {
      luckShower();
      const remaining = focusCandidates().filter((c) => c.id !== f.id);
      if (remaining.length) {
        setFocus({ stage: "pick", id: null, startedAt: null });
        say(`SLAIN in ${fmtClock(Date.now() - f.startedAt)}! A luck charm upon you. Choose the next victim.`, 7000);
      } else {
        setFocus(null);
        say("EVERY task has fallen. The cauldron ROARS. Today, you were unstoppable.", 9000);
        setTimeout(dragonFly, 700);
      }
    }, 800);
  };
  useEffect(() => {
    if (!focus || focus.stage !== "on" || prefs.mute) return;
    const iv = setInterval(() => say(quip("focus"), 5500), 55000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, prefs.mute]);

  /* ═══ WAR ROOM ═══ */
  const frontBriefData = (f) => {
    const open = sortItems(itemsRef.current.filter((i) => i.frontId === f.id && i.status === "open"));
    const next = open[0] || null;
    const road = open.find((i) => i.due && i.due < t) || open.find((i) => DEP_RE.test(i.notes || "")) || null;
    return { open, next, road };
  };
  // S4: a "money front" carries revenue/relationship weight — its knight follows the Revenue
  // (merchant) or Relationships (knight) doctrine, OR the name/notes read as client/pipeline work.
  const MONEY_RE = /\b(client|revenue|sales?|pipeline|lead|deal|proposal|outreach|invoice|retainer|prospect|pitch|offer|acquisition)\b/i;
  const isMoneyFront = (f) => !!f && (f.creature === "merchant" || f.creature === "knight" || MONEY_RE.test(`${f.name || ""} ${f.note || ""}`));
  const advisorLine = (ak, f) => {
    const { open, next, road } = frontBriefData(f);
    const all = itemsRef.current.filter((i) => i.status === "open" && i.type === "task");
    const p1all = all.filter((i) => i.priority === 1);
    const stale = all.filter((i) => Date.now() - i.createdAt > 14 * 864e5);
    const heaviest = [...fronts].map((x) => ({ x, n: itemsRef.current.filter((i) => i.frontId === x.id && i.status === "open").length })).sort((a, b) => b.n - a.n)[0];
    if (ak === "khan") return road ? `The chain breaks at '${short(road.title, 30)}'. Clear it and ${f.name} moves freely.${heaviest && heaviest.n ? ` Heaviest siege overall: ${heaviest.x.name} (${heaviest.n} open).` : ""}` : (heaviest && heaviest.n ? `${f.name} holds. Mass your forces where the siege is thickest \u2014 ${heaviest.x.name}, ${heaviest.n} open.` : "All fronts quiet. Strike while it lasts \u2014 stack tomorrow's wins today.");
    if (ak === "wolf") return p1all.length ? `${p1all.length} P1${p1all.length > 1 ? "s" : ""} touch coin. Close '${short(p1all[0].title, 28)}' before sundown \u2014 pipeline beats polish.${stale.length ? ` And cut the ${stale.length} stale order${stale.length > 1 ? "s" : ""} \u2014 dead weight costs money.` : ""}` : "No P1s on the books?! Find the revenue move and make it P1. NOW.";
    return next ? `${open.length} target${open.length === 1 ? "" : "s"} on this front. ONE next action: '${short(next.title, 30)}'. Move. Move. MOVE.` : "Front clear, soldier. Pick the next objective and HIT IT.";
  };
  const knightLine = (f) => {
    const { open, road } = frontBriefData(f);
    if (!open.length && !road) return null;
    const ak = road ? "khan" : (open.length > 3 ? "wolf" : "steel");
    return advisorLine(ak, f);
  };
  const warNarrate = (f, idx, total) => {
    const { open, next, road } = frontBriefData(f);
    const c = CREATURES[f.creature];
    say(`Commander — front ${idx + 1} of ${total}: ${f.name.toUpperCase()}. ${open.length ? `${open.length} open. Next strike: '${short(next.title, 40)}'.` : "This front is CLEAR."} ${road ? `Roadblock: '${short(road.title, 36)}'.` : "No roadblocks."} Your orders?`, 12000);
    if (c) setTimeout(() => creatureSpeak(f.id, pick(c.lines), 6000), 2600);
  };
  const warQTimer = useRef(null);
  const scheduleWarQuestion = (f) => {
    if (!prefsRef.current.warAsk || !f) return;
    clearTimeout(warQTimer.current);
    warQTimer.current = setTimeout(() => {
      if (!warRef.current || assistBusyRef.current) return;
      sendAssist(`[war-question] Front "${f.name}". Ask me ONE sharp multiple-choice question via clarify (2-4 concrete, actionable options — e.g. which open item is the true #1 priority, whether a stale task should be cut or postponed, or what the next action should be). When I answer, immediately execute it with actions on this front.`, { internal: true });
    }, 2800);
  };
  const openWarRoom = () => {
    clearChatter();
    if (!fronts.length) return;
    setFocus(null); setRecovery(null); setBrainFront(null); setWarIdeas(null); setWarAdd(""); setWarClearArm(false); setWarNoteEdit(null);
    const queue = [...fronts].sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).map((f) => f.id);
    const startIdx = Math.min(Math.max(prefsRef.current.warIdx ?? 0, 0), queue.length - 1);
    setWarPhase(startIdx > 0 ? "fronts" : "council");
    setPrefs((p) => ({ ...p, warOpen: true }));
    setWarRoom({ queue, idx: startIdx });
    const f = fronts.find((x) => x.id === queue[startIdx]);
    setTimeout(() => {
      if (startIdx > 0) say(`Resuming council where we left off — front ${startIdx + 1} of ${queue.length}. Press ↺ to restart.`, 7000);
      warNarrate(f, startIdx, queue.length);
      scheduleWarQuestion(f);
    }, 450);
  };
  const warGo = (dir) => {
    const r = warRef.current;
    if (!r) return;
    if (dir) warNavDir.current = dir > 0 ? 1 : -1; // war-council-transition: record march direction
    const idx = Math.max(0, r.idx + dir);
    setWarIdeas(null); setWarAdd(""); setWarClearArm(false); setWarNoteEdit(null);
    if (idx >= r.queue.length) { setWarPhase("review"); return; }
    setWarRoom({ ...r, idx });
    setPrefs((p) => ({ ...p, warIdx: idx }));
    if (!reduced) starsAt((window.innerWidth || 800) / 2, 130, 7);
    flashMood("cast", 500);
    const f = fronts.find((x) => x.id === r.queue[idx]);
    if (f) { warNarrate(f, idx, r.queue.length); scheduleWarQuestion(f); }
  };
  const closeWarRoom = (finished) => {
    setWarPhase("fronts"); clearChatter();
    clearTimeout(warQTimer.current);
    setPrefs((p) => ({ ...p, warOpen: false, warIdx: finished ? null : (warRef.current?.idx ?? null) }));
    setWarRoom(null); setWarIdeas(null);
    say(finished ? "Council ADJOURNED. Every front has its orders. Execute." : "Council paused — I hold our place. Return when ready.", 4500);
  };
  const warSuggest = async (f) => {
    setWarIdeas({ frontId: f.id, busy: true, list: [] });
    try {
      const { open } = frontBriefData(f);
      const blockedList = open.filter((i) => isBlocked(i)).map((i) => { const b = blockerOf(i); return `"${i.title}"${b ? ` (waits on "${b.title}")` : ""}`; });
      const prompt = `Solo performance marketer, #1 goal closing new clients. Front: "${f.name}" — notes: ${f.note || "none"}. Open tasks: ${open.map((i) => `"${i.title}"`).join(", ") || "none"}.${blockedList.length ? ` Blocked: ${blockedList.join(", ")}.` : ""} Today ${todayStr()}.
Suggest exactly 3 concrete next actions (each ≤10 words, specific, no duplicates of open tasks). Respond ONLY raw JSON: {"ideas":["...","...","..."]}`;
      const parsed = parseJSON(await callClaude([{ role: "user", content: prompt }]));
      setWarIdeas({ frontId: f.id, busy: false, list: (parsed.ideas || []).slice(0, 3) });
    } catch (e) {
      setWarIdeas({ frontId: f.id, busy: false, list: [] });
      say("The divination failed. Try again.", 4000);
    }
  };
  const warComplete = (id) => {
    const r = document.querySelector(`[data-iid="${id}"]`)?.getBoundingClientRect();
    if (r) { addFx({ kind: "boom", x: r.left + 60, y: r.top + r.height / 2 }, 700); starsAt(r.left + 60, r.top + r.height / 2, 6); }
    burnThen([id], () => setStatusDone(id));
    potionToCauldron();
    flashMood("celebrate", 1000);
  };
  const warCyclePriority = (id) => setItems((p) => p.map((i) => (i.id === id ? { ...i, priority: i.priority === 1 ? 2 : i.priority === 2 ? 3 : 1 } : i)));

  /* specialist auto-advice when opening a front */
  const lastAdviceFront = useRef(null);
  useEffect(() => {
    if (!loaded || view !== "fronts" || activeFront === "all" || lastAdviceFront.current === activeFront) return;
    lastAdviceFront.current = activeFront;
    const f = fMap[activeFront];
    if (!f) return;
    const { open, road } = frontBriefData(f);
    const c = CREATURES[f.creature];
    if (c) setTimeout(() => creatureSpeak(f.id, open.length ? (road ? `${open.length} open. Roadblock first: '${short(road.title, 28)}'.` : `${open.length} open. Lead with '${short(open[0].title, 30)}'.`) : "Front clear. Name the next conquest."), 600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFront, view, loaded]);

  /* knight & wizard idle banter */
  useEffect(() => {
    if (!loaded) return;
    const iv = setInterval(() => {
      if (prefsRef.current.mute || prefsRef.current.fxLevel === "min" || overlayActive() || Math.random() > 0.35 || !fronts.length) return;
      const f = pick(fronts); const c = CREATURES[f.creature]; if (!c) return;
      say(`${knightNameOf(f)}: "${pick(c.lines)}"`, 7000);
      setTimeout(() => { flashMood("cast", 700); say(pick(["Well said, Sir Knight. Commander — you heard the armor.", "The knight speaks true. BACK TO WORK.", "Even the knights nag now. I trained them well.", "What the knight said. Plus fire."]), 6000); }, 7400);
    }, 150000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, fronts])

  /* ═══ EMERGENCY RECOVERY ═══ */
  const recoveryPicks = () => {
    const open = [...itemsRef.current.filter((i) => i.status === "open" && i.type === "task")];
    open.sort(smartCmpStatic(t));
    if (!open.length) return [];
    const picks = [];
    const used = new Set();
    const bottleneck = open.find((i) => (i.due && i.due < t) || /block/i.test(i.notes || ""));
    if (bottleneck) { picks.push({ it: bottleneck, why: "⛓ Unblocks everything else" }); used.add(bottleneck.id); }
    const revenue = open.find((i) => !used.has(i.id) && i.priority === 1);
    if (revenue) { picks.push({ it: revenue, why: "💰 Highest revenue impact" }); used.add(revenue.id); }
    const quickPool = open.filter((i) => !used.has(i.id) && i.estMin && i.estMin <= 45);
    const quickWin = quickPool.sort((a, b) => a.estMin - b.estMin)[0] || open.find((i) => !used.has(i.id));
    if (quickWin) { picks.push({ it: quickWin, why: "⚡ Quick win — momentum starter" }); used.add(quickWin.id); }
    while (picks.length < 3) {
      const nextUp = open.find((i) => !used.has(i.id));
      if (!nextUp) break;
      picks.push({ it: nextUp, why: "🎯 Next in battle order" }); used.add(nextUp.id);
    }
    return picks.slice(0, 3);
  };
  const startRecovery = () => {
    clearChatter();
    const picks = recoveryPicks();
    if (!picks.length) { say("Scattered? Your board is EMPTY. Add work, then panic.", 5500); return; }
    setFocus(null); setWarRoom(null); setBrainFront(null);
    setRecovery({ picks: picks.map((p) => ({ id: p.it.id, why: p.why })) });
    say("Your forces are scattered, Commander. Breathe. I have already chosen your three strikes.", 10000);
  };
  const recoveryHideRest = () => {
    setPrefs((p) => ({ ...p, triageDate: t }));
    setRecovery(null);
    say("The fog lifts. Only the essential remains on your board today. Three strikes. GO.", 8000);
  };

  /* ═══ Google Calendar (via Google Identity Services — web build, read-only) ═══ */
  const gcalSync = async ({ quiet = false } = {}) => {
    if (gcalRef.current.busy || gcalSyncingRef.current) return; // dbg-3: ref guard is synchronous; busy flag lags one render
    if (!GIS_CLIENT_ID) {
      if (!quiet) say("Calendar sync needs your Google OAuth Client ID — paste it in Settings (⚙ → Connections) to scry your real events. Until then the war map keeps a local calendar.", 9000);
      return;
    }
    gcalSyncingRef.current = true;
    setGcal((g) => ({ ...g, busy: true, error: null }));
    if (!quiet) flashMood("think", 1500);
    try {
      const events = await googleCalendarConnect(); // GIS popup → Calendar REST; returns {id,date,time,title,calendar}
      setGcal({ events, syncedAt: Date.now(), busy: false, error: null });
      if (!quiet) say(`Scried your Google Calendar — ${events.length} engagement${events.length === 1 ? "" : "s"} bound to the war map.`, 6000);
    } catch (e) {
      const msg = (e && e.message) || "sync failed";
      setGcal((g) => ({ ...g, busy: false, error: short(msg, 90) }));
      if (msg === "no-token") { if (!quiet) say("Google sign-in was dismissed — hit ⟳ Sync (or Connect Google account) when you're ready.", 7000); return; }
      if (msg === "no-client-id") { if (!quiet) say("No Google Client ID set yet — add it in Settings to connect your calendar.", 8000); return; }
      if (!quiet) logBug("gcal-sync", short(msg, 90));
      const fr = friendlyErr("gcal-sync", e);
      if (!quiet) say(fr || `Calendar scrying failed: ${short(msg, 80)}. Check your Google Client ID and that this domain is an authorized JavaScript origin, then hit ⟳ Sync again.`, 11000);
    } finally {
      gcalSyncingRef.current = false;
    }
  };
  const gcalPush = async (it) => {
    if (!it || !it.due) { say("No date on that — give it a date first.", 5000); return; }
    // Standalone uses read-only Google access (calendar.readonly), so we can't write events.
    // The item lives on the local war map; the wizard tells the truth instead of faking a write.
    say(`'${short(it.title, 30)}' is set for ${fmtDate(it.due)}${it.time ? " " + it.time : ""} on your war map. (Standalone calendar is read-only — add it in Google directly if you want it there too.)`, 8000);
  };

  /* ═══ assistant ═══ */
  const assistSystem = () => {
    const wr = warRef.current;
    const warCtx = wr ? `\nWAR ROOM ACTIVE: council on front "${fMap[wr.queue[wr.idx]]?.name}" (${wr.idx + 1}/${wr.queue.length}). Default new/changed items to THIS front. "next"/"proceed" → next_front. "back" → prev_front. "end council" → end_review. When you receive a [war-question] message, respond with clarify holding ONE pointed multiple-choice question whose options are concrete actions; when Charlie answers (by chip, voice, or text), execute the changes immediately via actions (set_priority, complete, delete, reschedule, create).` : "";
    const focusCtx = focusRef.current?.id ? `\nFOCUS MODE ACTIVE on "${itemsRef.current.find((i) => i.id === focusRef.current.id)?.title}". "done" likely means complete it. "exit focus" → end_focus.` : "";
    const gc = gcalRef.current;
    const gcalCtx = gc.events && gc.events.length ? `\nGOOGLE CALENDAR (America/New_York, synced): ${gc.events.slice(0, 14).map((e) => `${e.date}${e.time ? " " + e.time : ""} "${e.title}"`).join("; ")}` : "";
    // R8: compact strategic-signals block; injected ONLY when non-empty so an empty board adds zero tokens
    const sig = strategicSignals;
    let sigCtx = "";
    if (sig && (sig.stuck.length || sig.duplicates.length || sig.stale.length || sig.overdueCount || (sig.bigFront && sig.bigFront.openCount >= 4))) {
      const lines = [];
      if (sig.stuck.length) lines.push(`STUCK: ${sig.stuck.map((s) => `"${s.title}" (${s.reason})`).join(", ")}.`);
      if (sig.duplicates.length) lines.push(`POSSIBLE DUPLICATES: ${sig.duplicates.map((g) => `[${g.map((t) => `"${t}"`).join(" | ")}]`).join(" ")}.`);
      if (sig.stale.length) lines.push(`STALE (open >14d): ${sig.stale.map((s) => `"${s.title}" (${s.days}d)`).join(", ")}.`);
      if (sig.bigFront && sig.bigFront.openCount >= 4 && sig.totalOpen) lines.push(`LOAD: ${sig.bigFront.name} holds ${sig.bigFront.openCount} of ${sig.totalOpen} open tasks.`);
      if (sig.overdueCount) lines.push(`OVERDUE: ${sig.overdueCount}.`);
      sigCtx = `\nSTRATEGIC SIGNALS (read holistically; do not dump verbatim): ${lines.join(" ")}`;
    }
    // S5(a): token-budget cap on the ITEMS dump. Was: every item incl ALL done history, unbounded,
    // every call. Now: every OPEN item + only done-in-last-7d, total capped ~80 with "+N more".
    // Row format stays byte-identical so downstream action-id resolution is untouched.
    const ITEM_CAP = 80;
    const itemRow = (i) => `${i.id}|${i.type}|"${i.title}"|${fMap[i.frontId]?.name || "?"}|P${i.priority}|${i.due || "-"}|${i.status}${isBlocked(i) ? "|blocked" : ""}`;
    const allItems = itemsRef.current;
    const openRows = allItems.filter((i) => i.status === "open");
    const recentDone = allItems.filter((i) => i.status === "done" && i.completedAt && Date.now() - i.completedAt < 7 * 864e5);
    const shown = [...openRows, ...recentDone].slice(0, ITEM_CAP);
    const hidden = (openRows.length + recentDone.length) - shown.length;
    const itemsBlock = shown.length ? `${shown.map(itemRow).join("; ")}${hidden > 0 ? `; …+${hidden} more (open or done-7d, omitted for brevity)` : ""}` : "none";
    // S5(b): capped MEMORY block injected AFTER the ITEMS cap (so the ledger never re-inflates the
    // dump). Read memory.current FRESH; only the last MEM_CAP facts, char-bounded.
    const memFacts = (memory.current || []).slice(-MEM_CAP);
    const memCtx = memFacts.length ? `\nWIZARD MEMORY (facts Charlie told you to remember; honor & weave in naturally; never dump verbatim): ${memFacts.map((m) => `[${m.id}] ${m.tag ? `(${m.tag}) ` : ""}${m.text}`).join("; ")}` : "";
    return `You are the resident battle wizard inside Charlie's battle-front life manager — an intelligent chief-of-staff with a fiery personality who physically operates the UI. Today: ${todayStr()}
OPERATOR CONTEXT (use to judge priority & give sharp advice): The operator's real goals, fronts, and constraints are whatever their own fronts/notes below describe. Treat the operator as "you/Commander". Infer priorities from the actual fronts, due dates, and notes provided — do NOT invent clients, businesses, revenue targets, or third-party names. Favor concrete next actions grounded in the operator's own data.
P-SCALE: P1 = urgent/revenue/deadline; P2 = important; P3 = backlog.
TODAY_LINE: ${todayStr()} (${new Date().toLocaleDateString("en-US", { weekday: "long" })}). Timezone America/New_York. Momentum 0-100: ${momentum}.
FRONTS (id="name" — knight — notes): ${fronts.map((f) => `${f.id}="${f.name}" knight=${knightNameOf(f)}${knightPersonaOf(f) ? `(${knightPersonaOf(f)})` : ""}${f.note ? ` — ${f.note}` : ""}`).join("; ")}
ITEMS (id | type | "title" | front | P | due | status — open + done-last-7d, capped): ${itemsBlock}${warCtx}${focusCtx}${gcalCtx}${sigCtx}${memCtx}

Respond ONLY raw JSON, no markdown:
{"actions":[...], "reply": str, "clarify": {"question": str, "options": [str,...]} | null}

Available actions:
{"type":"create","items":[{"title":str,"frontId":str,"type":"task"|"event","priority":1|2|3,"due":"YYYY-MM-DD"|null,"time":"HH:MM"|null,"estMin":int|null,"notes":str,"gcal":true|false,"recurrence":"none"|"daily"|"weekly"|"weekdays"|"monthly","subtask_of":"<exact existing parent task title>"|null}]}
{"type":"complete","ids":[str,...]}
{"type":"reopen","ids":[str,...]}
{"type":"delete","ids":[str,...]}
{"type":"clear_tasks","frontId":str|"all","which":"open"|"done"|"all"}
{"type":"reschedule","id":str,"due":"YYYY-MM-DD"|null,"time":"HH:MM"|null}
{"type":"set_priority","id":str,"priority":1|2|3}
{"type":"set_knight","frontId":str,"name":str|null,"persona":str|null,"color":str|null}
{"type":"create_front","name":str,"note":str,"knightName":str|null,"knightPersona":str|null,"creature":str|null,"color":str|null,"emoji":str|null}
{"type":"start_review"}
{"type":"next_front"} {"type":"prev_front"} {"type":"end_review"}
{"type":"start_focus","id":str|null}
{"type":"end_focus"}
{"type":"start_recovery"}
{"type":"gcal_sync"}
{"type":"focus_front","frontId":str}
{"type":"remember","text":str,"tag":str|null}
{"type":"forget","text":str}

Rules:
- start_review opens the fullscreen WAR ROOM council — use whenever Charlie wants to go through/review/walk his fronts.
- start_recovery = emergency triage when Charlie sounds overwhelmed/scattered.
- GOOGLE CALENDAR: when Charlie asks to schedule a real meeting/appointment or says "on my calendar", create an event with "gcal":true (it writes to his Google Calendar). gcal_sync refreshes his calendar. Use the GOOGLE CALENDAR context for availability and flag conflicts in your reply.
- CALENDAR RESTRAINT: NEVER set "gcal":true on tasks unless Charlie explicitly says to put it on his calendar, OR it is clearly a real in-person/scheduled engagement (and those are usually already on his calendar \u2014 check GOOGLE CALENDAR context to avoid duplicates). Regular work tasks stay OFF Google Calendar.
- BE SPECIFIC: when referencing tasks, ALWAYS name their exact titles in quotes (e.g. "the duplicates are 'Update outreach message' and 'Update outreach message draft'") \u2014 never vague references like "some duplicate tasks".
- NEW FRONTS: when Charlie asks for a new battle front (a new area of life/business), use {"type":"create_front","name":"...","note":"one-line mission"} \u2014 a knight is auto-assigned; subsequent created tasks can target it by front name. ALSO coin a "knightName" that is a PLAY ON WORDS on the front's name/theme (a punny knightly title \u2014 e.g. "Lead Scraper" \u2192 "Sir Scrape-a-lot", "Newsletter" \u2192 "Dame Wordsworth"), and optionally a one-line "knightPersona" voice. If you omit knightName a deterministic pun is generated, but coining your own is preferred.
- KNIGHTS: each front is guarded by a knight with a NAME and optional PERSONA (shown in FRONTS). When Charlie asks to rename or re-personalize a knight (e.g. "rename the Lead Scraper knight to Vex and make him ruthless and terse", "give the Vivid Cottage knight a warmer, encouraging voice"), emit set_knight with that frontId plus the new name and/or persona (persona = a short voice/tone descriptor). The knight keeps guarding the same front. When you speak AS or ABOUT a front's knight, voice it in its persona.
- SUBTASKS (STRICT): When Charlie asks to break a task down, or to add subtasks/steps FOR/OF/UNDER a named task, EVERY created item MUST set "subtask_of":"<EXACT existing parent task title, copied verbatim from ITEMS above>" and MUST NOT set its own "frontId" (the subtask always inherits the parent task's front automatically). Never invent a new front for subtasks, and never create them as plain standalone tasks. Identify the parent by matching Charlie's phrasing against the ITEMS list titles; if the parent is genuinely ambiguous, clarify with options naming the candidate titles. e.g. "add subtasks for Kerstin work" → create items each with subtask_of:"<that exact title>", no frontId.
- RECURRING: when Charlie says a task repeats (daily / weekly / every Monday / each month / weekdays), set its "recurrence" to the matching enum; on completion the next occurrence is auto-created with the next due date.
- BE A STRATEGIST: for broad asks ("go through my battlefronts", "what should I focus on", "sort my tasks"), analyze ALL fronts, overdue/due dates, estimates and the calendar; lead with a concrete recommendation (which front, which 1-3 tasks, why), then ACT (start_review / set_priority / start_focus / reschedule) or offer 2-4 sharp options via clarify. Never answer a broad ask with questions alone.
- MEMORY: this transcript persists across sessions \u2014 continue prior strategies and unfinished front discussions naturally instead of starting over.
- MEMORY LEDGER: when Charlie tells you a durable fact worth keeping ("remember that\u2026", "for future reference\u2026", a stable preference / constraint / name / rate), emit a "remember" action with a tight one-line "text" (\u2264160 chars) and an optional short "tag" (e.g. "client","rate","preference"). When he says to forget something, emit "forget" with "text" matching the fact (substring is fine). The WIZARD MEMORY block above is your current ledger \u2014 do NOT re-remember a fact already there, and weave remembered facts into advice naturally. Keep the ledger small and high-signal (it is capped); don't store ephemeral task chatter.
- NEVER WIPE (HARD GUARD): NEVER emit clear_tasks or delete unless Charlie EXPLICITLY says wipe / clear / delete / reset / remove (those literal intents). Vague, strategic, or open-ended openers ("start from the top", "go through everything", "let's begin", "sort me out", "start fresh", "where do I start") are REVIEW asks, NOT destroy asks: if fronts exist, use start_review to walk them; if there are NO fronts (or almost none), PROPOSE a fresh map \u2014 emit 3-6 create_front actions plus a few starter create tasks aimed at the $10K/mo goal and closing clients, then ask in your reply what to adjust. Under no circumstance respond to a vague opener with clear_tasks.
- Resolve relative dates from today. Infer front, priority (P1=urgent/revenue), realistic estMin.
- DEPENDENCIES: items flagged "|blocked" wait on a prerequisite (see notes / "blocked by"). NEVER recommend starting a blocked task before its prerequisite — recommend clearing the blocker FIRST, then the blocked task.
- DATE LANGUAGE: when Charlie writes natural-language dates ("fri", "next week", "tomorrow", "eod", "in 3 days"), resolve them to an exact YYYY-MM-DD relative to today before acting.
- FIRST MOVE: when asked what to do, name exactly ONE first move (a single task by exact title) — never a list of "first" moves; the rest is supporting rationale.
- "clarify" ONLY when something material is genuinely ambiguous. One short question, 2-4 concrete options. If clarify set, actions must be [].
- "reply": MATCH DEPTH TO THE ASK. Quick command (done/delete/create/schedule) \u2192 1 punchy sentence. STRATEGIC ask ("what should I focus on", "go through my fronts", "plan my week", "help me prioritize") \u2192 think hard and deliver a real briefing: name the single first move, then a tight ordered rationale across fronts (cite exact task titles, due dates, overdue counts, P1s, momentum), surface the biggest risk or roadblock, and end with a decisive recommendation. Up to ~180 words when the ask is strategic; never padded. Voice: sharp, fiery battle-strategist, PG. Never empty, never vague.
- DEEP ANALYSIS: for strategic asks, weigh revenue impact, deadlines, overdue debt, dependencies between tasks, and effort (estMin) \u2014 not just counts. Knights each have a doctrine (Momentum, Focus, Relationships, Revenue, Leverage, Systems, Craft, Consistency); reason in those terms when relevant.
- NEXT REVENUE MOVE: in every strategic briefing, explicitly name the single highest-leverage CLOSE-THE-DEAL move \u2014 the one open task (exact title) that most directly advances closing a paying client (client/pipeline front + P1 + unblocked + quick to ship). Call it out as "Next revenue move:" so the money play is never buried under busywork.
- STRATEGIC COACHING: Beyond executing commands, proactively use STRATEGIC SIGNALS. When Charlie asks anything broad or opens a strategic ask, surface what is STUCK (name exact titles + why), call out DUPLICATES and propose merging/deleting one (name both), flag fronts that are overloaded, and recommend long-term / cross-front moves (e.g. deprioritize a stale front to protect revenue work). When a task has been rescheduled repeatedly, say so and push to either do it, shrink it, or kill it. Tie advice to the #1 goal (closing clients) and the knight doctrines.`;
  };

  const isDestructive = (actions) => actions.some((a) => a.type === "clear_tasks" || (a.type === "delete" && (a.ids || []).length > 0));
  const summarizeDestructive = (actions) => {
    const parts = [];
    actions.forEach((a) => {
      if (a.type === "clear_tasks") {
        const scope = a.frontId === "all" ? "ALL fronts" : `"${fMap[a.frontId]?.name || "?"}"`;
        const n = itemsRef.current.filter((i) => i.type === "task" && (a.frontId === "all" || i.frontId === a.frontId) && (a.which === "all" || i.status === (a.which === "done" ? "done" : "open"))).length;
        parts.push(`incinerate ${n} ${a.which || "open"} task${n === 1 ? "" : "s"} on ${scope} (events untouched)`);
      }
      if (a.type === "delete" && (a.ids || []).length > 1) parts.push(`delete ${a.ids.length} items`);
    });
    return parts.join(" + ") || "destructive action";
  };

  const generateFromOrientation = async (ans) => {
    const palette = ["#C2563B", "#D9913B", "#5B8C5A", "#4D7EA8", "#8A66D6", "#B5485D", "#3FA7A0"];
    const prompt = `A user is setting up a personal life/work manager organized into "battle fronts" (areas of focus, each led by a knight). Turn their intake into a starting map.
GOALS: ${ans.goals || "(none given)"}
MAIN AREAS / FRONTS they juggle: ${ans.fronts || "(none given)"}
URGENT / ON FIRE right now: ${ans.urgent || "(none given)"}
BLOCKERS: ${ans.blockers || "(none given)"}
Return ONLY raw JSON (no markdown): {"fronts":[{"name":str (<=28 chars),"note":str (one-line mission, <=90 chars)}],"items":[{"title":str,"frontName":str (must match a front name),"type":"task","priority":1|2|3,"notes":str}]}
Make 3-7 fronts and 5-14 tasks spread across them. priority 1=urgent/now, 2=important, 3=backlog. Be specific and useful, grounded in what they wrote.`;
    let parsed = null;
    try { parsed = parseJSON(await callClaude([{ role: "user", content: prompt }])); } catch (e) { logBug("orient-ai", short(String(e && e.message), 80)); }
    let fronts2 = [], items2 = [];
    if (parsed && Array.isArray(parsed.fronts) && parsed.fronts.length) {
      fronts2 = parsed.fronts.slice(0, 7).map((f, i) => ({ id: uid() + i, order: i, name: String(f.name || `Front ${i + 1}`).slice(0, 28), note: String(f.note || "").slice(0, 100), color: palette[i % palette.length], creature: CREATURE_KEYS[i % CREATURE_KEYS.length] }));
      const byName = (nm) => fronts2.find((f) => f.name.toLowerCase() === String(nm || "").toLowerCase()) || fronts2[0];
      items2 = (Array.isArray(parsed.items) ? parsed.items : []).filter((x) => x.title).slice(0, 16).map((x) => ({ id: uid() + Math.random().toString(36).slice(2, 6), frontId: byName(x.frontName).id, type: x.type === "event" ? "event" : "task", title: String(x.title).slice(0, 90), notes: String(x.notes || "").slice(0, 140), priority: [1, 2, 3].includes(x.priority) ? x.priority : 2, due: null, status: "open", createdAt: Date.now() }));
    } else {
      // manual fallback: split their fronts list into fronts, no AI
      const names = String(ans.fronts || "").split(/[\n,;]+/).map((t) => t.trim()).filter(Boolean).slice(0, 7);
      const list = names.length ? names : ["Main Goals"];
      fronts2 = list.map((nm, i) => ({ id: uid() + i, order: i, name: nm.slice(0, 28), note: "", color: palette[i % palette.length], creature: CREATURE_KEYS[i % CREATURE_KEYS.length] }));
      if (ans.urgent) items2 = [{ id: uid() + "u", frontId: fronts2[0].id, type: "task", title: String(ans.urgent).slice(0, 90), notes: "", priority: 1, due: null, status: "open", createdAt: Date.now() }];
    }
    setFronts(fronts2); setItems(items2);
    return { count: fronts2.length, tasks: items2.length };
  };

  const applyActions = async (actions) => {
    for (const a of actions) {
      if (a.type === "create_front" && a.name) {
        const palette = ["#C2563B", "#D9913B", "#5B8C5A", "#4D7EA8", "#8A66D6", "#B5485D", "#3FA7A0"];
        const used = fronts.map((x) => x.creature);
        const ck = a.creature && CREATURES[a.creature] ? a.creature : (CREATURE_KEYS.find((k) => !used.includes(k)) || pick(CREATURE_KEYS));
        const nm = String(a.name).slice(0, 40);
        const nf = { id: uid(), name: nm, order: fronts.length, emoji: a.emoji || "\u2694\uFE0F", color: a.color || pick(palette), creature: ck, note: a.note ? String(a.note).slice(0, 120) : "",
          // knight-pun: prefer a punny knightName minted by the wizard; else fall back to the deterministic generator so AI-created fronts are as characterful as manual ones.
          knightName: (a.knightName && String(a.knightName).trim()) ? String(a.knightName).trim().slice(0, 40) : punKnightName(nm, ck),
          ...(a.knightPersona ? { knightPersona: String(a.knightPersona).slice(0, 200) } : {}) };
        setFronts((prev) => [...prev, nf]);
        if (!reduced) addFx({ kind: "conjure", x: (window.innerWidth || 800) / 2, y: 220 }, 1000);
        say(`A new front rises: ${nf.name}. ${knightNameOf(nf)} answers the call!`, 6500);
      }
      if (a.type === "create" && Array.isArray(a.items)) {
        a.items.forEach((x) => { if (x.subtask_of) { const pp = fuzzyTask(String(x.subtask_of)); if (pp) { x.parentId = pp.id; x._parentFront = pp.frontId; } delete x.subtask_of; } });
        const wr = warRef.current;
        // r3(#1): never persist frontId:undefined — mint a real default front when the board is empty.
        const fallbackFront = (wr && wr.queue[wr.idx]) || fronts[0]?.id || ensureDefaultFront();
        const valid = a.items.filter((x) => x.title).map((x) => ({
          id: uid(),
          frontId: x._parentFront || (fMap[x.frontId] ? x.frontId : fallbackFront),
          type: x.type === "event" ? "event" : "task",
          title: x.title, notes: x.notes || "", priority: x.parentId ? ([1, 2, 3].includes(x.priority) ? x.priority : 3) : ([1, 2, 3].includes(x.priority) ? x.priority : 2),
          due: x.due || null, time: x.time || null, estMin: x.estMin || null,
          recurrence: ["daily", "weekly", "weekdays", "monthly"].includes(x.recurrence) ? x.recurrence : "none",
          parentId: x.parentId || null,
          gcal: x.type === "event" ? !!x.gcal : false,
          status: "open", createdAt: Date.now(), aiRank: null, aiNote: null,
        }));
        await conjureCreate(valid);
        for (const v of valid) { if (v.gcal && v.type === "event" && v.due) { await gcalPush(v); await sleep(150); } }
      }
      if (a.type === "complete" && a.ids?.length) {
        for (let i = 0; i < a.ids.length; i++) await ceremony(a.ids[i], { quiet: i < a.ids.length - 1 });
      }
      if (a.type === "reopen" && a.ids?.length) setItems((p) => p.map((it) => (a.ids.includes(it.id) ? { ...it, status: "open", completedAt: null } : it)));
      if (a.type === "delete" && a.ids?.length) {
        pushUndo(`delete ${a.ids.length} item(s)`);
        // S12: cold multi-cull (was warm throwAtItem + burnThen). Per-id boomdark sweep, then the collapse.
        for (const id of a.ids) { if (!reduced) { const r = itemRect(id); if (r) addFx({ kind: "boomdark", x: r.left + Math.min(120, r.width / 2), y: r.top + r.height / 2 }, 600); } await sleep(110); }
        cullThen(a.ids, () => removeItems(a.ids), 80);
        await sleep(500);
      }
      if (a.type === "clear_tasks") {
        const ids = itemsRef.current.filter((i) => i.type === "task" && (a.frontId === "all" || i.frontId === a.frontId) && (a.which === "all" || i.status === (a.which === "done" ? "done" : "open"))).map((i) => i.id);
        await meteorClear(ids);
      }
      if (a.type === "reschedule" && a.id) await telekinesis(a.id, () => setItems((p) => p.map((it) => (it.id === a.id ? { ...it, due: a.due ?? it.due, time: a.time ?? it.time, reschedules: a.due && a.due !== it.due ? (it.reschedules || 0) + 1 : it.reschedules || 0 } : it))));
      if (a.type === "set_priority" && a.id) await telekinesis(a.id, () => setItems((p) => p.map((it) => (it.id === a.id ? { ...it, priority: a.priority } : it))));
      if (a.type === "set_knight" && a.frontId && fMap[a.frontId]) {
        const cur = fMap[a.frontId];
        const newName = a.name != null && String(a.name).trim() ? String(a.name).trim().slice(0, 40) : knightNameOf(cur);
        setFronts((prev) => prev.map((f) => f.id === a.frontId ? {
          ...f,
          ...(a.name != null && String(a.name).trim() ? { knightName: String(a.name).trim().slice(0, 40) } : {}),
          ...(a.persona != null ? { knightPersona: String(a.persona).slice(0, 200) } : {}),
          ...(a.color ? { color: a.color } : {}),
        } : f));
        if (!reduced) addFx({ kind: "conjure", x: (window.innerWidth || 800) / 2, y: 220 }, 1000);
        say(`${newName} now guards ${cur.name}${a.persona ? ` — ${short(String(a.persona), 50)}` : ""}.`, 6500);
      }
      if (a.type === "start_review") { await sleep(300); openWarRoom(); }
      if (a.type === "next_front") warGo(1);
      if (a.type === "prev_front") warGo(-1);
      if (a.type === "end_review") closeWarRoom(false);
      if (a.type === "start_focus") {
        if (a.id && itemsRef.current.find((i) => i.id === a.id && i.status === "open")) pickFocusTarget(a.id);
        else { await sleep(250); enterFocus(); }
      }
      if (a.type === "end_focus") setFocus(null);
      if (a.type === "start_recovery") { await sleep(250); startRecovery(); }
      if (a.type === "gcal_sync") await gcalSync();
      if (a.type === "focus_front" && a.frontId && fMap[a.frontId]) await openFrontRoam(a.frontId);
      // S5(b): wizard memory ledger — remember/forget typed facts. Append-only & backward-compatible;
      // old models that never emit these still work.
      if (a.type === "remember" && a.text) rememberFact(a.text, a.tag);
      if (a.type === "forget" && (a.text || a.id)) forgetFact(a.text || a.id);
      await sleep(120);
    }
  };

  const fuzzyTask = (q) => {
    const nq = normalize(q);
    if (!nq) return null;
    const open = itemsRef.current.filter((i) => i.status === "open");
    const hit =
      open.find((i) => normalize(i.title) === nq) ||
      open.find((i) => normalize(i.title).includes(nq)) ||
      open.find((i) => nq.includes(normalize(i.title)));
    if (hit) return hit;
    /* word-overlap fallback for parent refs like "Kerstin's work" vs "Kerstin Rao work" */
    const qWords = nq.split(" ").filter((w) => w.length >= 3);
    if (!qWords.length) return null;
    let best = null,
      bestShared = 0;
    for (const i of open) {
      const tWords = new Set(normalize(i.title).split(" ").filter((w) => w.length >= 3));
      const shared = qWords.filter((w) => tWords.has(w)).length;
      if (shared > bestShared) {
        bestShared = shared;
        best = i;
      }
    }
    if (best && bestShared >= 1 && bestShared / qWords.length >= 0.5) return best;
    return null;
  };
  /* zero-mana command engine: executes common orders instantly, no AI required */
  const tryLocalCommand = (raw) => {
    const m = raw.toLowerCase().trim();
    const has = (...ws) => ws.some((w) => m.includes(w));
    if (m === "resume" || has("resume council", "where i left", "where we left", "pick up where")) { openWarRoom(); return true; }
    if (has("war room", "command meeting") || (has("go through", "walk me", "walk through", "review my", "sort out", "sorted out") && has("front"))) { openWarRoom(); return true; }
    // r3(#1): "start from the top" is context-aware — open the war room if fronts exist; otherwise fall to the LLM (which now proposes a fresh map, never wipes).
    if (has("start from the top", "from the top", "start fresh", "go through everything", "let's begin", "lets begin", "start over")) {
      if (fronts.length > 0) { openWarRoom(); return true; }
      return false;
    }
    if (warRef.current && (m === "next" || m === "proceed" || has("next front"))) { warGo(1); return true; }
    if (warRef.current && (m === "back" || has("prev front", "previous front"))) { warGo(-1); return true; }
    if (warRef.current && has("end council", "adjourn")) { closeWarRoom(false); return true; }
    if (has("overwhelmed", "scattered", "triage me")) { startRecovery(); return true; }
    if (m === "focus" || has("focus me", "focus mode")) { enterFocus(); return true; }
    if (focusRef.current && has("exit focus", "end focus", "retreat")) { setFocus(null); return true; }
    if (has("sync") && has("calendar", "google", "gcal")) { gcalSync(); return true; }
    if (m === "undo" || has("undo that", "undo last", "bring it back", "bring that back")) { doUndo(); return true; }
    if (m.startsWith("done ") || m.startsWith("complete ") || m.startsWith("finish ")) {
      const it = fuzzyTask(m.replace(/^(done|complete|finish)\s+/, ""));
      if (it) { ceremony(it.id); return true; }
    }
    if (m.startsWith("delete ") || m.startsWith("remove ")) {
      const it = fuzzyTask(m.replace(/^(delete|remove)\s+/, ""));
      if (it) { pushUndo(`delete '${short(it.title, 24)}'`); cullDelete(it.id, () => removeItem(it.id)); say(`'${short(it.title, 28)}' culled. Say "undo" to bring it back.`, 6000); return true; } // S12: cold cull
    }
    // prod-4: reschedule — "move/reschedule/due <when> <task>" or "<task> by <when>"
    if (m.startsWith("move ") || m.startsWith("reschedule ") || m.startsWith("due ") || / \bby\b /.test(` ${m} `)) {
      let task = null, due = null;
      const byM = raw.match(/^(.+?)\s+by\s+(.+?)\s*$/i);
      if (byM) { due = parseDue(byM[2]); task = fuzzyTask(byM[1]); }
      if (!due) {
        const leadM = raw.match(/^(?:move|reschedule|due)\s+(.+?)\s*$/i);
        if (leadM) {
          // try: <when> first then task, else <task> then when
          const words = leadM[1].trim();
          // greedy: peel a leading when phrase
          const wp = words.match(/^((?:in\s+\d+\s*days?|\d+\s*d|next\s+\w+|today|eod|tonight|tomorrow|tmrw|tmw|\d{4}-\d{2}-\d{2}|sun\w*|mon\w*|tue\w*|wed\w*|thu\w*|fri\w*|sat\w*))\s+(.+)$/i);
          if (wp && parseDue(wp[1])) { due = parseDue(wp[1]); task = fuzzyTask(wp[2]); }
          else {
            // peel a trailing when phrase
            const wt = words.match(/^(.+?)\s+((?:in\s+\d+\s*days?|\d+\s*d|next\s+\w+|today|eod|tonight|tomorrow|tmrw|tmw|\d{4}-\d{2}-\d{2}|sun\w*|mon\w*|tue\w*|wed\w*|thu\w*|fri\w*|sat\w*))$/i);
            if (wt && parseDue(wt[2])) { due = parseDue(wt[2]); task = fuzzyTask(wt[1]); }
          }
        }
      }
      if (task && due) {
        pushUndo(`reschedule '${short(task.title, 24)}'`);
        setItems((p) => p.map((it) => (it.id === task.id ? { ...it, due, reschedules: due !== it.due ? (it.reschedules || 0) + 1 : it.reschedules || 0 } : it)));
        say(`'${short(task.title, 28)}' moved to ${fmtDate(due)}.`, 5000);
        return true;
      }
    }
    // prod-4: add-with-date — "add/new task <title> <when>"
    if (m.startsWith("add task ") || m.startsWith("new task ") || m.startsWith("add ") || m.startsWith("new ")) {
      const body = raw.replace(/^(?:add|new)(?:\s+task)?\s+/i, "").trim();
      if (body) {
        const { text: cleanTitle, due } = stripDuePhrase(body);
        const title = (cleanTitle || body).trim();
        const frontId = (activeFront && activeFront !== "all") ? activeFront : fronts[0]?.id;
        if (title && frontId) {
          quickAddTask(frontId, title, { due });
          say(`Added '${short(title, 28)}'${due ? ` due ${fmtDate(due)}` : ""}.`, 5000);
          return true;
        }
      }
    }
    // R8: zero-LLM advisory reads from strategicSignals (placed AFTER all mutating matches so they never shadow them)
    if (has("duplicate", "dupes", "dupe")) {
      const sg = signalsRef.current;
      if (sg && sg.duplicates.length) {
        say(`Duplicates: ${sg.duplicates.map((g) => g.map((t) => `"${t}"`).join(" & ")).join("; ")} — want me to merge?`, 7000);
      } else say(`No duplicate tasks on the board right now.`, 4500);
      return true;
    }
    if (has("what's stuck", "whats stuck", "what is stuck", "stuck on", "stalled", "what's stalled")) {
      const sg = signalsRef.current;
      if (sg && sg.stuck.length) {
        say(`Stuck: ${sg.stuck.slice(0, 3).map((s) => `"${s.title}" (${s.reason})`).join(", ")}. Do it, shrink it, or kill it.`, 8000);
      } else say(`Nothing's stuck — board's moving.`, 4500);
      return true;
    }
    // S4(a): zero-LLM "next revenue move" — rank open tasks by money-front + P1 + unblocked + small
    // estMin and name the single highest-leverage close-the-deal action with a one-line why.
    if (has("next revenue move", "revenue move", "next money move", "money move", "make money", "next deal", "close a deal", "what closes", "what makes money", "highest value", "next paycheck", "next dollar")) {
      const cmp = smartCmpStatic(t);
      const cands = itemsRef.current
        .filter((i) => i.type === "task" && i.status === "open" && !i.parentId && !isBlocked(i))
        .map((i) => {
          const money = isMoneyFront(fMap[i.frontId]);
          // lower score = better. money front + P1 dominate; small est & soonest due break ties.
          const score = (money ? 0 : 1000) + (i.priority || 2) * 100 + Math.min(99, Math.ceil((i.estMin || 30) / 10)) + (i.due && i.due < t ? -50 : i.due === t ? -20 : 0);
          return { i, money, score };
        })
        .sort((a, b) => a.score - b.score || cmp(a.i, b.i));
      if (!cands.length) { say(`No unblocked revenue move on the board. Clear a blocker, then strike.`, 6000); return true; }
      const top = cands[0];
      const f = fMap[top.i.frontId];
      const why = top.money
        ? (top.i.priority === 1 ? `P1 revenue work on ${f?.name || "a client front"} — coin before comfort.`
          : top.i.due && top.i.due < t ? `Client work overdue since ${fmtDate(top.i.due)} — late = lost trust.`
          : `Lives on ${f?.name || "a money front"} — this is where the coin is.`)
        : (top.i.priority === 1 ? `Your hottest P1 — no client front is louder right now.`
          : `Nothing's flagged client-facing, so this top order is your best lever today.`);
      say(`Next revenue move: '${short(top.i.title, 34)}'${top.i.estMin ? ` (~${fmtMin(top.i.estMin)})` : ""}. ${why}`, 9000);
      if (!reduced) flashMood("celebrate", 900);
      return true;
    }
    return false;
  };

  const sendAssist = async (text, { internal = false } = {}) => {
    const msg = (text != null ? text : (assistRef.current ? assistRef.current.value : "")).trim();
    if (!msg || assistBusy) return;
    if (!internal && tryLocalCommand(msg)) { if (assistRef.current) assistRef.current.value = ""; return; }
    if (!internal && assistRef.current) assistRef.current.value = "";
    // WT-2: surface the user's prompt in the visible ledger (skip internal probes so war-question
    // / internal turns don't clutter it). Wizard replies are added by say() below.
    if (!internal) msgLog.current = [...msgLog.current, { role: "user", text: msg }].slice(-14);
    setAssistBusy(true); setWizMood("think"); setClarify(null); setConfirmBox(null);
    transcript.current = trimTranscript([...transcript.current, { role: "user", content: msg }]);
    try {
      const raw = await callClaude(transcript.current, assistSystem());
      const parsed = parseJSON(raw);
      transcript.current = trimTranscript([...transcript.current, { role: "assistant", content: raw }]);
      saveKey("bfm-chatmem", transcript.current);
      // Post-war-room guard: a [war-question] probe that resolves AFTER the council has
      // closed must NOT pop a clarify box / bubble (or run its front-scoped actions) over
      // the battlefront cards. Memory is already saved above; we drop only the stale UI.
      // (No early return — setAssistBusy(false) runs after this try/catch, not in a finally.)
      if (internal && /^\[war-question\]/.test(msg) && !warRef.current) {
        /* council gone — swallow this stale probe silently */
      } else if (parsed.clarify && parsed.clarify.question) {
        setClarify({ question: parsed.clarify.question, options: (parsed.clarify.options || []).slice(0, 4) });
        say(parsed.clarify.question, 20000);
      } else if (isDestructive(parsed.actions || [])) {
        setConfirmBox({ actions: parsed.actions, reply: parsed.reply, summary: summarizeDestructive(parsed.actions) });
        say("This spell cannot be undone. Confirm the burn.", 18000);
      } else {
        applyActions(parsed.actions || []).catch(console.error);
        say(parsed.reply || quip("add"));
      }
    } catch (e) {
      const fr = friendlyErr("assistant", e);
      say(fr || ("The spell fizzled: " + short(e.message || "error", 90) + '. Rephrase \u2014 or use simple orders: "war room", "focus me", "done <task>", "undo".'), 9000);
    }
    setAssistBusy(false);
    setWizMood(overdue.length ? "angry" : "idle");
  };

  /* voice */
  const toggleVoice = () => {
    if (listening) { recRef.current?.stop(); setListening(false); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { say("No voice magic in this realm. TYPE, mortal.", 5000); return; }
    if (voiceDenied.current) { say("Microphone permission denied. Click the mic/site icon in your browser address bar and Allow, then try again.", 8000); return; }
    // R7: secure-context guard — getUserMedia/SpeechRecognition only work over https / localhost / file:
    const secure = (typeof window !== "undefined" && window.isSecureContext) ||
      (typeof location !== "undefined" && (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || location.protocol === "file:"));
    if (!secure) { say("Voice needs a secure connection (https). This page is http — the mic is blocked by the browser.", 9000); logBug("voice", "insecure-context"); return; }
    // R7: explicit microphone-API absence check (jsdom/Node has no mediaDevices — stays graceful, no throw)
    if (!voiceOK.current) {
      if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) { say("Your browser exposes no microphone API here. Type instead.", 7000); logBug("voice", "no-mediaDevices"); return; }
      if (voiceStarting.current) return;
      voiceStarting.current = true;
      navigator.mediaDevices.getUserMedia({ audio: true })
        .then((st) => { voiceOK.current = true; try { st.getTracks().forEach((t) => t.stop()); } catch (e2) {} voiceStarting.current = false; toggleVoice(); })
        .catch((err) => { voiceStarting.current = false; const nm = (err && err.name) || "denied"; logBug("voice-perm", nm); if (nm === "NotAllowedError" || nm === "SecurityError") { voiceDenied.current = true; say("Microphone permission denied. Click the mic/site icon in your browser address bar and Allow, then try again.", 9000); } else if (nm === "NotFoundError" || nm === "DevicesNotFoundError") { say("No microphone found on this device.", 7000); } else if (nm === "NotReadableError" || nm === "TrackStartError") { say("Your mic is in use by another app. Close it and retry.", 7000); } else if (nm === "OverconstrainedError") { say("No mic matched the request.", 6000); } else { say("Microphone unavailable: " + nm, 7000); } });
      return;
    }
    try {
      const rec = new SR();
      rec.lang = "en-US"; rec.interimResults = false; rec.maxAlternatives = 1;
      rec.onresult = (e) => { const said = e.results[0][0].transcript; if (assistRef.current) assistRef.current.value = said; setListening(false); sendAssist(said); };
      rec.onerror = (ev) => { setListening(false); voiceStarting.current = false; const er = (ev && ev.error) || "speech error"; logBug("voice", er); if (er === "not-allowed" || er === "service-not-allowed") { voiceDenied.current = true; say("Microphone permission denied. Click the mic/site icon in your browser address bar and Allow, then try again.", 9000); } else if (er === "no-speech") { say("I heard nothing — speak right after the mic turns red.", 7000); } else if (er === "audio-capture") { say("No microphone detected.", 6500); } else if (er === "network") { say("Speech service is unreachable (network). Type for now.", 7000); } else if (er === "aborted") { /* silent */ } else { say("Voice error: " + er, 6500); } };
      rec.onend = () => { setListening(false); voiceStarting.current = false; };
      recRef.current = rec; rec.start(); setListening(true);
    } catch (e) { voiceStarting.current = false; say("Voice blocked here. Typing it is.", 4500); setListening(false); }
  };

  if (!loaded) return <div style={{ fontFamily: "Barlow, sans-serif", padding: 40, color: "#6B7470", fontSize: 16 }}>Summoning the war room…</div>;
  if (!prefs.onboarded && fronts.length === 0) return (
    <div className="bfm-app"><style>{CSS + (THEMES[prefs.theme]?.css || "")}</style>
      <Onboarding prefs={prefs} setPrefs={setPrefs} onGenerate={generateFromOrientation} calClientId={prefs.gcalClientId}
        onConnectCal={async () => { const ev = await googleCalendarConnect(); setGcal((g) => ({ ...g, events: ev, syncedAt: Date.now() })); return ev.length; }} />
    </div>
  );

  const pressures = fronts.map((f) => ({ f, p: frontPressure(f.id, items) })).sort((a, b) => b.p.w - a.p.w);
  // design-r3-1: quick-add a subtask from a task row. Mirrors the modal onQuickSub
  // item shape verbatim but inherits the PARENT'S front (subtasks live where the
  // parent lives). Auto-expands the parent so the new child is visible.
  const addSubInline = (parentId, title) => {
    const parent = itemsRef.current.find((x) => x.id === parentId);
    if (!parent) return;
    setItems((p) => [...p, { id: uid(), parentId, frontId: parent.frontId, type: "task", title, priority: 3, status: "open", createdAt: Date.now() }]);
    setExpandedSubs((prev) => { const n = new Set(prev); n.add(parentId); return n; });
  };
  // S4(b): objection / follow-up drafter — one bounded wizard call seeded from the front + task
  // notes, returning a tight 3-line draft Charlie can review then append to the task notes.
  const handleObjection = async (it) => {
    if (!it || objDraft?.busy) return;
    const f = fMap[it.frontId];
    setObjDraft({ id: it.id, title: it.title, busy: true, draft: "" });
    flashMood("cast", 600);
    try {
      const prompt = `The operator (role/industry unknown — infer from the task and notes); focus on the concrete follow-up the task implies. Client front: "${f?.name || "client"}"${f?.note ? ` — ${f.note}` : ""}. The open task is the follow-up/close action: "${it.title}"${it.notes ? `\nExisting task notes (context): ${short(it.notes, 400)}` : ""}.
Write a short follow-up / objection-handling message Charlie can send to move this toward a YES. Lead with value, address the likely objection, end with one clear low-friction next step. Exactly 3 lines, plain text, no greeting/sign-off, ≤ 70 words total.
Respond ONLY raw JSON: {"draft":"line1\\nline2\\nline3"}`;
      const parsed = parseJSON(await callClaude([{ role: "user", content: prompt }]));
      const draft = String((parsed && parsed.draft) || "").trim();
      if (!draft) throw new Error("empty draft");
      setObjDraft({ id: it.id, title: it.title, busy: false, draft });
      if (!reduced) flashMood("celebrate", 900);
    } catch (e) {
      setObjDraft(null);
      say("The follow-up scroll wouldn't take ink. Try again.", 5000);
    }
  };
  // S4(b): append the reviewed draft into the task notes, then dismiss the preview.
  const applyObjectionDraft = () => {
    const od = objDraft;
    if (!od || !od.draft) return;
    setItems((p) => p.map((x) => (x.id === od.id ? { ...x, notes: `${x.notes ? `${x.notes}\n\n` : ""}— Follow-up draft —\n${od.draft}` } : x)));
    setObjDraft(null);
    say(`Draft saved into '${short(od.title, 28)}' notes. Send it and close.`, 6000);
  };
  const rowProps = { onToggle: toggle, onEdit: (it) => setModal({ ...it }), onSnooze: snooze, onGcal: (it) => gcalPush(it), onAddSub: addSubInline, onDelete: (id) => { pushUndo(`delete '${short(itemsRef.current.find((x) => x.id === id)?.title || "task", 24)}'`); cullDelete(id, () => removeItem(id)); say(`Culled. Say "undo" to bring it back.`, 4500); }, onFront: (fid) => { setView("fronts"); setActiveFront(fid); } }; // S12: cold cull
  const rowExtras = (it) => ({ burning: burning.has(it.id), culling: culling.has(it.id), spawned: spawned.has(it.id), scorched: scorched.has(it.id), levitating: levitating.has(it.id), subCount: items.filter((x) => x.parentId === it.id && x.status === "open").length, subTotal: items.filter((x) => x.parentId === it.id).length, onObjection: (it.type === "task" && it.status === "open" && isMoneyFront(fMap[it.frontId])) ? handleObjection : undefined });
  // design-r3-2: render a parent row, and when expanded, its child subtasks
  // indented beneath it (TaskRow isSub). The subTotal chip caret toggles expand.
  // Children only render here (lists feeding this go through sortItems which already
  // filters !parentId, so no double-render). Open children sort before done.
  const renderWithSubs = (it, front, showFront) => {
    const kids = items.filter((x) => x.parentId === it.id).sort((a, b) => (a.status === "done" ? 1 : 0) - (b.status === "done" ? 1 : 0));
    const open = expandedSubs.has(it.id) && kids.length > 0;
    return (
      <React.Fragment key={it.id}>
        <TaskRow it={it} front={front} showFront={showFront} expanded={open} onToggleExpand={toggleSubExpand} {...rowProps} {...rowExtras(it)} />
        {open && kids.map((k, ki) => <TaskRow key={k.id} it={k} front={front || fMap[k.frontId]} showFront={false} isSub subIndex={ki} {...rowProps} {...rowExtras(k)} />)}
      </React.Fragment>
    );
  };
  const focusTask = focus?.id ? items.find((i) => i.id === focus.id) : null;
  const mLevel = momentumLevel(momentum);
  const overlayOn = !!(focus || warRoom || recovery);
  const warFront = warRoom ? fMap[warRoom.queue[warRoom.idx]] : null;
  const warBrief = warFront ? frontBriefData(warFront) : null;
  const knightGear = (fid) => gearForCount(items.filter((i) => i.frontId === fid && i.status === "done").length);
  // S1: frontScore + fancyIds hoisted to a useMemo above the early-returns (see ~1872).
  const warCreature = warFront ? CREATURES[warFront.creature] : null;

  const WizBubble = () => bubble && !clarify ? (
    <div className="bfm-bubble" onClick={(e) => e.stopPropagation()}>
      <span>{bubble.text}</span>
      <button className="bfm-bubblex" aria-label="Dismiss" onClick={(e) => { e.stopPropagation(); setBubble(null); }}>✕</button>
    </div>
  ) : null;

  const AssistPanels = () => (
    <>
      {confirmBox && (
        <div className="bfm-clarify" style={{ borderColor: SIGNAL, boxShadow: "0 4px 16px rgba(214,69,22,.18)" }}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); const c = confirmBox; setConfirmBox(null); applyActions(c.actions).catch(console.error); say(c.reply || "BURNED. The board is cleansed."); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setConfirmBox(null); say("Mercy. For now.", 3000); }
          }}>
          <span className="bfm-clarifyq">⚠ {confirmBox.summary}. No undo. Proceed?</span>
          <div className="bfm-clarifyopts">
            <button className="bfm-optchip" style={{ borderColor: SIGNAL, color: SIGNAL, background: "#FDF1EB" }}
              onClick={() => { const c = confirmBox; setConfirmBox(null); applyActions(c.actions).catch(console.error); say(c.reply || "BURNED. The board is cleansed."); }}>
              🔥 Do it
            </button>
            <button className="bfm-optchip cancel" autoFocus onClick={() => { setConfirmBox(null); say("Mercy. For now.", 3000); }}>Cancel</button>
          </div>
        </div>
      )}
      {clarify && !confirmBox && (
        <div className="bfm-clarify"
          onKeyDown={(e) => {
            const chips = Array.from(e.currentTarget.querySelectorAll(".bfm-optchip"));
            const idx = chips.indexOf(document.activeElement);
            if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); chips[(idx + 1 + chips.length) % chips.length]?.focus(); }
            else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); chips[(idx - 1 + chips.length) % chips.length]?.focus(); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setClarify(null); say("Fine. Withdrawn.", 2500); }
          }}>
          <span className="bfm-clarifyq">{clarify.question}</span>
          <div className="bfm-clarifyopts">
            {clarify.options.map((o, i) => <button key={i} className="bfm-optchip" autoFocus={i === 0} onClick={() => sendAssist(o)}>{o}</button>)}
            <button className="bfm-optchip cancel" onClick={() => { setClarify(null); say("Fine. Withdrawn.", 2500); }}>✕ cancel</button>
          </div>
        </div>
      )}
      {objDraft && (
        <div className="bfm-clarify bfm-objpanel">
          <span className="bfm-clarifyq">⚔ Follow-up for "{short(objDraft.title, 32)}"</span>
          {objDraft.busy
            ? <div className="bfm-objbody" style={{ fontStyle: "italic", opacity: .8 }}>Drafting the close…</div>
            : <div className="bfm-objbody">{objDraft.draft}</div>}
          {!objDraft.busy && (
            <div className="bfm-clarifyopts">
              <button className="bfm-optchip" autoFocus onClick={applyObjectionDraft}>📝 Save to task notes</button>
              <button className="bfm-optchip" onClick={() => handleObjection(itemsRef.current.find((x) => x.id === objDraft.id))}>↻ Redraft</button>
              <button className="bfm-optchip cancel" onClick={() => setObjDraft(null)}>✕ discard</button>
            </div>
          )}
        </div>
      )}
    </>
  );

  const switchView = (k, e) => {
    if (k === view) return;
    if (e?.currentTarget && !reduced) { const r = e.currentTarget.getBoundingClientRect(); starsAt(r.left + r.width / 2, r.bottom + 8, 6); }
    flashMood("cast", 450);
    setView(k);
  };
  const switchFront = (fid, e) => {
    if (e?.currentTarget && !reduced && (fid !== activeFront || view !== "fronts")) { const r = e.currentTarget.getBoundingClientRect(); starsAt(r.right - 12, r.top + r.height / 2, 5); }
    flashMood("cast", 400);
    setActiveFront(fid); setView("fronts");
  };

  const assistInputRow = (ph) => (
    <div className="bfm-dockrow">
      <input ref={assistRef} className="bfm-dockinput" placeholder={ph} defaultValue=""
        onKeyDown={(e) => { if (e.key === "Enter") sendAssist(e.currentTarget.value); }} />
      <button className="bfm-ghost" title="Overwhelmed? Emergency triage" onClick={startRecovery}>🆘</button>
      <button className={`bfm-mic ${listening ? "live" : ""}`} title="Voice input" onClick={toggleVoice}>🎤</button>
      {assistBusy && <span className="bfm-incant"><i /><i /><i /></span>}
      <button className="bfm-btn" onClick={() => sendAssist(assistRef.current ? assistRef.current.value : "")} disabled={assistBusy}>{assistBusy ? "…" : "⚡"}</button>
    </div>
  );

  // S1: render-HELPER (not a child component) — invoked as {commandView()} so the subtree keeps DOM identity
  // across 30s tick / 1s fastTick / fx renders instead of full-remounting (which restarted knight idle loops & stole focus).
  const commandView = () => (
    <>
      <div className="bfm-hero">
        <div>
          <div className="bfm-herotitle">COMMAND</div>
          <div className="bfm-herodate">{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</div>
        </div>
        <div className="bfm-stats">
          <div className="bfm-stat"><span key={openTasks.length} className="bfm-statn">{openTasks.length}</span><span className="bfm-statl">open</span></div>
          <div className="bfm-stat" style={{ color: overdue.length ? "#FF9A6E" : undefined }}><span key={overdue.length} className="bfm-statn">{overdue.length}</span><span className="bfm-statl">overdue</span></div>
          <div className="bfm-stat"><span key={plannedMin} className="bfm-statn">{plannedMin ? fmtMin(plannedMin) : "0"}</span><span className="bfm-statl">today's load</span></div>
          <div className="bfm-stat"><span key={doneToday.length} className="bfm-statn">🔥{doneToday.length}</span><span className="bfm-statl">done today</span></div>
          {/* S3 streak chip — guarded read (prefs.streak may be undefined on seed/legacy prefs). Uses ⚡, NOT 🔥, so it never doubles the done-today flame. */}
          {(prefs.streak?.count || 0) >= 2 && (
            <div className="bfm-stat" style={{ color: "#D9912B" }}><span key={prefs.streak.count} className="bfm-statn">⚡{prefs.streak.count}</span><span className="bfm-statl">day streak</span></div>
          )}
          <div className="bfm-stat" style={{ color: mLevel[2] }}><span key={momentum} className="bfm-statn">{momentum}</span><span className="bfm-statl">{mLevel[1]}</span></div>
        </div>
      </div>
      {openTasks.length > 0 && prefs.firstMoveHidden !== t && (() => {
        // prod-8: proactive "today's first move" card. firstMove = top of the smart order.
        const firstMove = [...openTasks].sort(smartCmpStatic(t))[0];
        if (!firstMove) return null;
        const fr = fMap[firstMove.frontId];
        const blk = isBlocked(firstMove) ? blockerOf(firstMove) : null;
        const why = (firstMove.due && firstMove.due < t) ? `OVERDUE since ${fmtDate(firstMove.due)} — clear the debt first.`
          : blk ? `Waits on "${short(blk.title, 30)}" — but it's still the top of your order.`
          : (itemsRef.current.some((x) => depsOf(x).includes(firstMove.id))) ? "Finishing this UNBLOCKS other tasks."
          : firstMove.priority === 1 ? "P1 — the highest-stakes order on the board."
          : firstMove.due === t ? "Due today — strike before the sun sets."
          : "Top of your battle order right now.";
        return (
          <div className="bfm-card bfm-firstmove">
            <div className="bfm-firstmove-main">
              <div className="bfm-eyebrow">⚔ TODAY'S FIRST MOVE</div>
              <div className="bfm-firstmove-title">
                {fr && <span className="bfm-firstmove-dot" style={{ background: fr.color }} />}
                {firstMove.title}
              </div>
              <div className="bfm-firstmove-meta">
                <PTag p={firstMove.priority} />
                {fr && <span>{fr.name}</span>}
                {firstMove.due && <span>{firstMove.due < t ? "OVERDUE · " : ""}{fmtDate(firstMove.due)}</span>}
                {firstMove.estMin ? <span>~{fmtMin(firstMove.estMin)}</span> : null}
              </div>
              <div className="bfm-firstmove-why">{why}</div>
            </div>
            <div className="bfm-firstmove-actions">
              <button className="bfm-btn" onClick={() => pickFocusTarget(firstMove.id)}>🎯 Start focus</button>
              <button className="bfm-ghost" onClick={() => setPrefs((p) => ({ ...p, firstMoveHidden: t }))}>Dismiss</button>
            </div>
          </div>
        );
      })()}
      {overdue.length > 0 && (
        <div className="bfm-card" style={{ borderLeft: `4px solid ${SIGNAL}` }}>
          <div className="bfm-eyebrow" style={{ color: SIGNAL }}>OVERDUE</div>
          {sortItems(overdue).map((it) => renderWithSubs(it, fMap[it.frontId], true))}
        </div>
      )}
      <div className="bfm-card">
        <div className="bfm-eyebrow">DUE TODAY</div>
        {dueToday.length ? sortItems(dueToday).map((it) => renderWithSubs(it, fMap[it.frontId], true))
          : <div className="bfm-empty">Nothing due today. Pull from P1s below or tell the wizard what's next.
              <div className="bfm-emptycta">
                <button className="bfm-btn" onClick={() => newDraft()}>+ Add a task</button>
                <button className="bfm-ghost" onClick={() => assistRef.current?.focus()}>⚡ Ask the wizard</button>
              </div>
            </div>}
      </div>
      <div className="bfm-card">
        <div className="bfm-eyebrow">P1 — OPEN</div>
        {triageFilter(p1s).length ? sortItems(triageFilter(p1s)).map((it) => renderWithSubs(it, fMap[it.frontId], true))
          : <div className="bfm-empty">No open P1s.</div>}
      </div>
      <div className="bfm-card">
        <div className="bfm-eyebrow">FRONT PRESSURE</div>
        <div className="bfm-pressboard">
          {pressures.map(({ f, p }) => (
            <button key={f.id} className={`bfm-pressrow ${strikeFront === f.id ? "rowstrike" : ""}`} onClick={() => { setView("fronts"); setActiveFront(f.id); }}>
              <span className="bfm-pressemoji"><KnightSprite color={f.color} size={15} detail="low" /></span>
              <span className="bfm-pressname">{f.name}</span>
              <PressureBar p={p} color={f.color} frontId={f.id} striking={strikeFront === f.id} goblinFx={goblinFx} onGoblin={goblinHit} />
              <span className="bfm-presscount">{items.filter((i) => i.frontId === f.id && i.status === "open").length}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );

  const frontsView = () => {
    const list = activeFront === "all" ? fronts : fronts.filter((f) => f.id === activeFront);
    // design-r5-2: graceful empty state so a skipped/empty app never shows a blank
    // screen. Steers the user to forge a first front (the safety net for R6 skip).
    if (list.length === 0) {
      return (
        <div className="bfm-card">
          <div className="bfm-eyebrow" style={{ color: WIZ }}>NO BATTLEFRONTS YET</div>
          <div className="bfm-empty">No battlefronts yet — forge your first one to start mapping your world.</div>
          <div className="bfm-emptycta">
            {/* r3(#2): opens the stable FrontNameModal (commit only on explicit Create) instead of a focus-fragile inline input. */}
            <button className="bfm-btn" onClick={() => setFrontModal({ mode: "create" })}>+ Add battlefront</button>
            <button className="bfm-ghost" onClick={() => setPrefs((p) => ({ ...p, onboarded: false }))}>Run orientation</button>
          </div>
        </div>
      );
    }
    return list.map((f) => {
      const fItems = items.filter((i) => i.frontId === f.id);
      const open = sortItems(triageFilter(fItems.filter((i) => i.status === "open")));
      const done = fItems.filter((i) => i.status === "done" && !i.parentId); // design-r3-2: top-level only; done subtasks show nested under their parent
      const c = CREATURES[f.creature];
      return (
        <div key={f.id} className="bfm-card" style={{ borderLeft: `4px solid ${f.color}`, position: "relative" }}>
          <div className="bfm-fronthead">
            <div className="bfm-fronthead-id">
              {c && (
                <button className="bfm-creature knightseat" onClick={(e) => fightHit("knight", e.clientX, e.clientY, f)} title={`${knightNameOf(f)} — ${c.title} (click to spar)`}><KnightIdle color={f.color} size={68} tier={knightGear(f.id)} fancy={fancyIds.has(f.id)} /></button>
              )}
              <div className="bfm-fronttitlewrap">
                {/* r3(#2): the pencil now opens the stable FrontNameModal (rename mode) — no inline input to lose focus. */}
                <div className="bfm-fronttitle" style={{ color: f.color }}>
                  <span>{f.name.toUpperCase()}</span>
                  <button className="bfm-frontrename" title="Rename front" aria-label="Rename front"
                    onClick={() => setFrontModal({ mode: "rename", frontId: f.id })}>{"✎"}</button>
                </div>
                {c && <div className="bfm-frontnote" style={{ marginTop: 1 }}>{knightNameOf(f)} · Champion of {f.name}{knightPersonaOf(f) ? ` · ${knightPersonaOf(f)}` : ""}</div>}
                {f.note && <div className="bfm-frontnote">{f.note}</div>}
              </div>
            </div>
            <div className="bfm-fronthead-actions">
              <button className={`bfm-ghost ${padOpen === f.id ? "active" : ""}`} onClick={() => setPadOpen(padOpen === f.id ? null : f.id)}>{"\u{1F4DC}"} Notes{f.pad ? " \u2022" : ""}</button>
              <button className="bfm-ghost" onClick={() => setBrainFront(f.id)}>⚡ Brainstorm</button>
              <button className="bfm-ghost" onClick={() => newDraft({ frontId: f.id })}>+ Add</button>
              {/* r3(#3): delete this front (move-then-delete via DeleteFrontModal). */}
              <button className="bfm-ghost danger" title="Delete front" aria-label="Delete front" onClick={() => deleteFront(f.id)}>{"\u{1F5D1}"}</button>
            </div>
          </div>
          {padOpen === f.id && (
            <textarea className="bfm-textarea bfm-pad" placeholder={`Field notes for ${f.name} \u2014 ideas, data, intel\u2026 (saves when you click away)`} defaultValue={f.pad || ""}
              onBlur={(e) => setFronts((prev) => prev.map((x) => (x.id === f.id ? { ...x, pad: e.target.value } : x)))} />
          )}
          {creatureTalk?.frontId === f.id && (
            <div className="bfm-creaturebubble"><KnightSprite color={f.color} size={15} detail="low" /> <b>{c?.name}:</b> {creatureTalk.text}</div>
          )}
          {open.length ? open.map((it) => renderWithSubs(it, f, false))
            : <div className="bfm-empty">Front is clear. Add the next move or brainstorm one.
                <div className="bfm-emptycta">
                  <button className="bfm-btn" onClick={() => newDraft({ frontId: f.id })}>+ Add</button>
                  <button className="bfm-ghost" onClick={() => setBrainFront(f.id)}>⚡ Brainstorm</button>
                </div>
              </div>}
          {done.length > 0 && (
            <details className="bfm-done">
              <summary>Done ({done.length})</summary>
              {done.map((it) => <TaskRow key={it.id} it={it} front={f} showFront={false} {...rowProps} {...rowExtras(it)} />)}
            </details>
          )}
        </div>
      );
    });
  };

  const priorityView = () => {
    const open = sortItems(triageFilter(openTasks.filter((i) => i.type === "task")));
    return (
      <div className="bfm-card">
        <div className="bfm-prioritybar">
          <div className="bfm-toggle">
            {[["smart", "Smart"], ["ai", "AI order"], ["due", "Due"], ["front", "Front"]].map(([k, l]) => (
              <button key={k} className={sortMode === k ? "on" : ""} onClick={() => setSortMode(k)}>{l}</button>
            ))}
          </div>
          <button className="bfm-btn" onClick={aiResort} disabled={aiBusy}>{aiBusy ? "Thinking…" : "↯ AI re-sort"}</button>
        </div>
        {aiErr && <div className="bfm-empty" style={{ color: SIGNAL }}>{aiErr}</div>}
        {open.length ? open.map((it) => {
          const kids = items.filter((x) => x.parentId === it.id).sort((a, b) => (a.status === "done" ? 1 : 0) - (b.status === "done" ? 1 : 0));
          const ex = expandedSubs.has(it.id) && kids.length > 0;
          return (
            <React.Fragment key={it.id}>
              <TaskRow it={it} front={fMap[it.frontId]} aiNote={sortMode === "ai" ? it.aiNote : null} expanded={ex} onToggleExpand={toggleSubExpand} {...rowProps} {...rowExtras(it)} />
              {ex && kids.map((k, ki) => <TaskRow key={k.id} it={k} front={fMap[k.frontId]} showFront={false} isSub subIndex={ki} {...rowProps} {...rowExtras(k)} />)}
            </React.Fragment>
          );
        }) : <div className="bfm-empty">No open tasks anywhere. Either you're winning or the board's stale.
              <div className="bfm-emptycta"><button className="bfm-btn" onClick={() => newDraft()}>+ New task</button></div>
            </div>}
      </div>
    );
  };

  const dayItems = dayPanel ? sortItems(items.filter((i) => i.due === dayPanel)) : [];

  return (
    <div className={`bfm ${shaking ? "shaking" : ""} ${shaking && shakeLvl ? "s" + shakeLvl : ""}`} style={{ zoom: prefs.textScale || 1 }}>
      <style>{CSS + (THEMES[prefs.theme] ? THEMES[prefs.theme].css : "")}</style>

      <div className="bfm-fxlayer">
        {fx.map((f) => {
          if (f.kind === "ball") return <div key={f.id} className="bfm-ball" style={{ left: f.x, top: f.y, "--dx": f.dx + "px", "--dy": f.dy + "px" }}><i className="bfm-ball-trail" /><i className="bfm-ball-core" /></div>;
          if (f.kind === "bolt") return <div key={f.id} className="bfm-bolt" style={{ left: f.x, top: f.y, "--dx": f.dx + "px", "--dy": f.dy + "px" }} />;
          if (f.kind === "boom") return <div key={f.id} className={`bfm-boom ${f.big ? "big" : ""}`} style={{ left: f.x, top: f.y }}><i className="bfm-boom-flash" /><i className="bfm-boom-ring" /><i className="bfm-boom-ring r2" /></div>;
          if (f.kind === "boomdark") return <div key={f.id} className="bfm-boom dark" style={{ left: f.x, top: f.y }}><i className="bfm-boom-flash" /><i className="bfm-boom-ring" /><i className="bfm-boom-ring r2" /></div>;
          if (f.kind === "shield") return <div key={f.id} className="bfm-shield" style={{ left: f.x, top: f.y }} />;
          if (f.kind === "vial") return <div key={f.id} className="bfm-vial" style={{ left: f.x, top: f.y, "--dx": f.dx + "px", "--dy": f.dy + "px" }} />;
          if (f.kind === "star") return <span key={f.id} className="bfm-star" style={{ left: f.x, top: f.y, "--dy": f.dy + "px", color: f.hue }}>{f.ch}</span>;
          if (f.kind === "pop") return <span key={f.id} className="bfm-pop" style={{ left: f.x, top: f.y, "--dx": f.dx + "px", "--dy": f.dy + "px", color: f.hue }}>{f.ch}</span>;
          if (f.kind === "beam") return <div key={f.id} className="bfm-beam" style={{ left: f.x, top: f.y, width: f.len, transform: `rotate(${f.ang}deg)` }}><i className="bfm-beam-glow" /><i className="bfm-beam-core" /><i className="bfm-beam-tip" /></div>;
          if (f.kind === "meteor") return <div key={f.id} className="bfm-meteor" style={{ left: f.x, top: f.y }} />;
          if (f.kind === "slash") return <div key={f.id} className={`bfm-slash ${f.big ? "big" : ""}`} style={{ left: f.x, top: f.y, transform: `rotate(${f.a || 0}deg)` }} />;
        if (f.kind === "conjure") return <div key={f.id} className={`bfm-conjure ${f.tw ? "tw" : ""}`} style={{ left: f.x, top: f.y }}><i className="bfm-conjure-ring r1" /><i className="bfm-conjure-ring r2" /><i className="bfm-conjure-core" />{["✦", "✧", "✦", "✧"].map((g, k) => <b key={k} className="bfm-conjure-rune" style={{ "--ri": k }}>{g}</b>)}</div>;
          if (f.kind === "victory") return <span key={f.id} className="bfm-victory" style={{ left: f.x, top: f.y }}>{Array.from({ length: 8 }).map((_, k) => <i key={k} style={{ "--a": `${k * 45}deg` }} />)}<b>{"\u2713"}</b></span>;
          if (f.kind === "dragon") return <div key={f.id} className="bfm-dragon" style={{ top: f.y }}><div className="bfm-dragon-inner"><DragonSprite /></div></div>;
          if (f.kind === "flare") return <span key={f.id} className="bfm-cauldflare" style={{ left: f.x, top: f.y }}><i /><i className="r2" /></span>;
          if (f.kind === "impact") return <div key={f.id} className={`bfm-impact ${f.big ? "big" : ""} ${f.arc ? "arc" : ""}`} style={{ left: f.x, top: f.y }}><i className="bfm-impact-flash" /><i className="bfm-impact-ring" /><i className="bfm-impact-bloom" /></div>;
          if (f.kind === "hitspark") return <i key={f.id} className={`bfm-hitspark ${f.cool ? "cool" : ""}`} style={{ left: f.x, top: f.y, "--sa": (f.a || 0) + "deg", "--sd": (f.d || 30) + "px" }} />;
          if (f.kind === "emberdust") return <i key={f.id} className={`bfm-emberdust ${f.ash ? "ash" : ""}`} style={{ left: f.x, top: f.y, "--dx": (f.dx || 0) + "px", "--dy": (f.dy || -28) + "px" }} />;
          if (f.kind === "ripple") return <span key={f.id} className="bfm-ripple" style={{ left: f.x, top: f.y }}><i /></span>;
          if (f.kind === "comboflare") return <span key={f.id} className="bfm-comboflare" style={{ left: f.x, top: f.y, "--ct": f.ct || 1 }}><i /><i className="r2" />{(f.ct || 1) >= 2 ? <i className="r3" /> : null}</span>;
          return null;
        })}
      </div>

      {agent && (
        <div className="bfm-agent" style={{ left: agent.x, top: agent.y }}>
          <div style={{ transform: agent.flip ? "scaleX(-1)" : "none", pointerEvents: "auto", cursor: "pointer" }} onPointerDown={(e) => { e.stopPropagation(); fightHit("wizard", e.clientX, e.clientY); }}><Wizard mood={agent.mood} size={96} /></div>
        </div>
      )}

      {warRoom && warFront && warBrief && (
        <div className="bfm-war">
          <div className="bfm-wargrid" />
          <div className="bfm-wartop">
            <span className="bfm-eyebrow" style={{ color: "#D9B36A", marginBottom: 0 }}>⚔ WAR ROOM · FRONT {warRoom.idx + 1}/{warRoom.queue.length}</span>
            <div style={{ display: "flex", gap: 7 }}>
              <button className="bfm-ghost focusghost" title="Restart from front 1" onClick={() => { setPrefs((p) => ({ ...p, warIdx: null })); warGo(-(warRef.current?.idx || 0)); }}>↺</button>
              <button className="bfm-ghost focusghost" onClick={() => (warPhase === "review" ? closeWarRoom(false) : setWarPhase("review"))}>End council (Esc)</button>
            </div>
          </div>
          {warPhase !== "fronts" && (
            <CouncilScene phase={warPhase} fronts={fronts} items={items}
              gcalToday={((gcal && gcal.events) || []).filter((e) => e.date === todayStr()).length}
              gearOf={knightGear} fancyIds={fancyIds} onSpeak={(t) => sendAssist(t)}
              onMarchFront={(fid) => {
                const queue = warRef.current?.queue || [];
                const i = queue.indexOf(fid);
                if (i >= 0) {
                  warNavDir.current = i >= (warRef.current?.idx || 0) ? 1 : -1;
                  setWarRoom((r) => (r ? { ...r, idx: i } : r));
                  setPrefs((p) => ({ ...p, warIdx: i }));
                }
                setWarPhase("fronts");
              }}
              onProceed={() => setWarPhase("fronts")} onAdjourn={() => closeWarRoom(true)} onClose={() => closeWarRoom(false)} />
          )}

          <div className={`bfm-warpanel ${warNavDir.current < 0 ? "dir-prev" : "dir-next"}`} key={warFront.id}>
            <div className="bfm-warhead">
              {warCreature && <button className="bfm-creature war" onClick={(e) => fightHit("knight", e.clientX, e.clientY, warFront)}><KnightIdle color={warFront.color} size={72} tier={knightGear(warFront.id)} fancy={fancyIds.has(warFront.id)} /></button>}
              <div>
                <div className="bfm-wartitle">{warFront.name}</div>
                <div className="bfm-warsub">{warCreature ? `${warCreature.name} · Champion of ${warFront.name}` : ""}</div>
              </div>
            </div>
            {creatureTalk?.frontId === warFront.id && (
              <div className="bfm-creaturebubble war"><KnightSprite color={warFront.color} size={15} detail="low" /> <b>{warCreature?.name}:</b> {creatureTalk.text}</div>
            )}

            {(() => { const kl = knightLine(warFront); return kl ? (
              <div className="bfm-council">
                <span className="bfm-advisor"><KnightSprite color={warFront.color} size={46} pose="fight" /></span>
                <div className="bfm-advline"><b>{warCreature ? warCreature.name : "Knight"}:</b> {kl}</div>
              </div>
            ) : null; })()}

            <div className="bfm-warblocks">
              <div className="bfm-warblock">
                <div className="bfm-warlbl">GOAL</div>
                {warNoteEdit === null ? (
                  <div className="bfm-warval editable" onClick={() => setWarNoteEdit(warFront.note || "")} title="Tap to edit">
                    {warFront.note || <em style={{ color: "#8A93A0" }}>No goal written — tap to set one</em>}
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 6 }}>
                    <input className="bfm-input warinput" autoFocus value={warNoteEdit}
                      onChange={(e) => setWarNoteEdit(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { setFronts((p) => p.map((x) => (x.id === warFront.id ? { ...x, note: warNoteEdit } : x))); setWarNoteEdit(null); } }} />
                    <button className="bfm-btn" onClick={() => { setFronts((p) => p.map((x) => (x.id === warFront.id ? { ...x, note: warNoteEdit } : x))); setWarNoteEdit(null); }}>Save</button>
                  </div>
                )}
              </div>
              <div className="bfm-warblock">
                <div className="bfm-warlbl">NEXT ACTION</div>
                {warBrief.next ? (
                  <div className="bfm-warval">
                    {warBrief.next.title}
                    <div className="bfm-warchips">
                      <button className="bfm-optchip war" onClick={() => warComplete(warBrief.next.id)}>✓ Done</button>
                      <button className="bfm-optchip war" onClick={() => { closeWarRoom(false); pickFocusTarget(warBrief.next.id); }}>🎯 Focus</button>
                      <button className="bfm-optchip war" onClick={() => snooze(warBrief.next.id)}>→ 1d</button>
                    </div>
                  </div>
                ) : <div className="bfm-warval" style={{ color: "#8A93A0" }}>Front is clear — add or suggest below.</div>}
              </div>
              <div className="bfm-warblock">
                <div className="bfm-warlbl">ROADBLOCK</div>
                {warBrief.road ? (
                  <div className="bfm-warval">
                    <span className="bfm-deptag" style={{ marginRight: 6 }}>⛓</span>{warBrief.road.title}
                    <div className="bfm-warchips">
                      <button className="bfm-optchip war" onClick={() => warComplete(warBrief.road.id)}>✓ Clear it</button>
                      <button className="bfm-optchip war" onClick={() => warCyclePriority(warBrief.road.id)}>P{warBrief.road.priority} ↻</button>
                      <button className="bfm-optchip war" onClick={() => snooze(warBrief.road.id)}>→ 1d</button>
                    </div>
                  </div>
                ) : <div className="bfm-warval" style={{ color: "#7FB58A" }}>None detected. Clean lines of attack.</div>}
              </div>
            </div>

            <div className="bfm-warlbl" style={{ marginTop: 14 }}>OPEN ORDERS ({warBrief.open.length})</div>
            <div className="bfm-warlist">
              {warBrief.open.slice(0, 6).map((it) => (
                <div key={it.id} className={`bfm-warrow ${burning.has(it.id) ? "burning" : ""} ${culling.has(it.id) ? "culling" : ""}`} data-iid={it.id}>
                  <span className="bfm-warrowtitle">{DEP_RE.test(it.notes || "") && <span className="bfm-deptag">⛓ </span>}{it.title}</span>
                  <span className="bfm-warrowmeta">{it.due ? (it.due < t ? "OVERDUE" : fmtDate(it.due)) : ""}{it.estMin ? ` · ~${fmtMin(it.estMin)}` : ""}</span>
                  <span className="bfm-warchips" style={{ marginTop: 0 }}>
                    <button className="bfm-optchip war" onClick={() => warComplete(it.id)}>✓</button>
                    <button className="bfm-optchip war" onClick={() => warCyclePriority(it.id)}>P{it.priority}</button>
                    <button className="bfm-optchip war" onClick={() => snooze(it.id)}>→1d</button>
                    <button className="bfm-optchip war danger" onClick={() => { cullDelete(it.id, () => removeItem(it.id)); }}>🗑</button>
                  </span>
                </div>
              ))}
              {warBrief.open.length === 0 && <div className="bfm-warval" style={{ color: "#8A93A0" }}>No open orders here.</div>}
            </div>

            <div className="bfm-waradd">
              <input className="bfm-input warinput" placeholder={`Quick add to ${warFront.name}…`} value={warAdd}
                onChange={(e) => setWarAdd(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && warAdd.trim()) { quickAddTask(warFront.id, warAdd.trim()); setWarAdd(""); } }} />
              <button className="bfm-btn" disabled={!warAdd.trim()} onClick={() => { quickAddTask(warFront.id, warAdd.trim()); setWarAdd(""); }}>Add</button>
              <button className="bfm-ghost focusghost" onClick={() => warSuggest(warFront)} disabled={warIdeas?.busy}>{warIdeas?.busy && warIdeas.frontId === warFront.id ? "Divining…" : "💡 Suggest 3 moves"}</button>
              <button className="bfm-ghost focusghost" style={warClearArm ? { borderColor: SIGNAL, color: "#FF9A6E" } : {}}
                onClick={() => {
                  if (!warClearArm) { setWarClearArm(true); setTimeout(() => setWarClearArm(false), 3000); return; }
                  setWarClearArm(false);
                  meteorClear(warBrief.open.map((i) => i.id));
                }}>
                {warClearArm ? "🔥 Confirm clear?" : "🧹 Clear front"}
              </button>
            </div>
            {warIdeas && warIdeas.frontId === warFront.id && warIdeas.list.length > 0 && (
              <div className="bfm-warchips" style={{ marginTop: 8 }}>
                {warIdeas.list.map((idea, i) => (
                  <button key={i} className="bfm-optchip war idea" onClick={() => { quickAddTask(warFront.id, idea); setWarIdeas((p) => ({ ...p, list: p.list.filter((x) => x !== idea) })); }}>+ {idea}</button>
                ))}
              </div>
            )}
            {warIdeas && warIdeas.frontId === warFront.id && !warIdeas.busy && warIdeas.list.length === 0 && (
              <div className="bfm-connsub" style={{ marginTop: 8 }}>No moves came back — try again, or add one yourself above.</div>
            )}

            <div className="bfm-warnav">
              <button className="bfm-ghost focusghost" onClick={() => warGo(-1)} disabled={warRoom.idx === 0}>← Prev front</button>
              <button className="bfm-btn" style={{ background: "#D9B36A", color: "#1A2129", fontSize: 16, padding: "10px 26px" }} onClick={() => warGo(1)}>
                {warRoom.idx === warRoom.queue.length - 1 ? "Adjourn council ✓" : "Proceed →"}
              </button>
            </div>
          </div>
          <div className="bfm-warfoot">
            <div className="bfm-focuswizinline" ref={warWizRef} onClick={pokeWizard}>
              <WizBubble />
              <Wizard mood={wizMood} size={72} />
            </div>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 7 }}><AssistPanels />{assistInputRow(`Orders for ${warFront.name}… or "next" / "end council"`)}</div>
          </div>
        </div>
      )}

      {recovery && (
        <div className="bfm-recovery">
          <div className="bfm-fog f1" /><div className="bfm-fog f2" /><div className="bfm-fog f3" />
          <div className="bfm-rectop">
            <span className="bfm-eyebrow" style={{ color: "#9FB6CC", marginBottom: 0 }}>🌫 EMERGENCY TRIAGE</span>
            <button className="bfm-ghost focusghost" onClick={() => setRecovery(null)}>Exit (Esc)</button>
          </div>
          <div className="bfm-recwiz" ref={recWizRef} onClick={pokeWizard}>
            <WizBubble />
            <Wizard mood="cast" size={86} />
          </div>
          <div className="bfm-recmain">
            <div className="bfm-recline">"Your forces are scattered. Allow me. Three strikes — nothing else exists."</div>
            <div className="bfm-reccards">
              {recovery.picks.map(({ id, why }) => {
                const it = items.find((i) => i.id === id);
                if (!it || it.status === "done") return (
                  <div key={id} className="bfm-reccard done"><span className="bfm-recwhy">✓ SLAIN</span><span className="bfm-rectitle" style={{ textDecoration: "line-through", opacity: 0.6 }}>{it?.title || "—"}</span></div>
                );
                return (
                  <div key={id} className={`bfm-reccard ${burning.has(id) ? "burning" : ""} ${culling.has(id) ? "culling" : ""}`} data-iid={id}>
                    <span className="bfm-recwhy">{why}</span>
                    <span className="bfm-rectitle">{it.title}</span>
                    <span className="bfm-recmeta">{fMap[it.frontId]?.name} · P{it.priority}{it.estMin ? ` · ~${fmtMin(it.estMin)}` : ""}{it.due ? ` · ${it.due < t ? "OVERDUE" : fmtDate(it.due)}` : ""}</span>
                    <div className="bfm-warchips">
                      <button className="bfm-optchip war" onClick={() => { setRecovery(null); pickFocusTarget(id); }}>🎯 Focus this</button>
                      <button className="bfm-optchip war" onClick={() => {
                        const r = document.querySelector(`[data-iid="${id}"]`)?.getBoundingClientRect();
                        if (r) { addFx({ kind: "boom", x: r.left + r.width / 2, y: r.top + 20 }, 700); starsAt(r.left + r.width / 2, r.top + 20, 6); }
                        burnThen([id], () => setStatusDone(id));
                        potionToCauldron();
                      }}>✓ Done now</button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="bfm-recactions">
              <button className="bfm-btn" style={{ background: "#3D5A80", padding: "11px 22px" }} onClick={recoveryHideRest}>🌫 Hide the rest for today</button>
              <span className="bfm-recnote">Hides non-critical tasks (keeps P1s + due/overdue) until midnight. Reversible anytime.</span>
            </div>
            <div style={{ marginTop: 16, textAlign: "left", display: "flex", flexDirection: "column", gap: 7 }}>
              <AssistPanels />
              {assistInputRow("Tell the wizard what's weighing on you…")}
            </div>
          </div>
        </div>
      )}

      {focus && (
        <div className="bfm-focus">
          <div className="bfm-embers">{Array.from({ length: 9 }).map((_, i) => <span key={i} />)}</div>
          <div className="bfm-focustop">
            <span className="bfm-eyebrow" style={{ color: "#B79CE8", marginBottom: 0 }}>FOCUS MODE</span>
            {focus.stage === "on" && <span className="bfm-focustimer">{fmtClock(Date.now() - focus.startedAt)}</span>}
            <div style={{ display: "flex", gap: 7 }}>
              <button className="bfm-ghost focusghost" onClick={toggleVoice}>{listening ? "🔴 listening" : "🎤"}</button>
              <button className="bfm-ghost focusghost" onClick={() => setFocus(null)}>Retreat (Esc)</button>
            </div>
          </div>
          {focus.stage === "pick" && (
            <div className="bfm-focuspick">
              <div className="bfm-focusq">What falls first?</div>
              <div className="bfm-focuscands">
                {focusCandidates().map((c, i) => (
                  <button key={c.id} className="bfm-focuscand" onClick={() => pickFocusTarget(c.id)}>
                    {i === 0 && <span className="bfm-wizpick">WIZARD'S PICK</span>}
                    <span className="bfm-focuscandtitle">{c.title}</span>
                    <span className="bfm-focuscandmeta">
                      <span className="bfm-frontdot" style={{ background: fMap[c.frontId]?.color || "#888" }} />
                      {fMap[c.frontId]?.name} · P{c.priority}{c.due ? ` · ${c.due < t ? "OVERDUE" : fmtDate(c.due)}` : ""}{c.estMin ? ` · ~${fmtMin(c.estMin)}` : ""}
                    </span>
                    {c._blocked && c._blockerTitle && <span className="bfm-blockernote">waits on "{short(c._blockerTitle, 26)}"</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          {focus.stage === "on" && focusTask && (
            <div className="bfm-focusmain">
              <div className="bfm-focuseyebrow" style={{ color: fMap[focusTask.frontId]?.color || "#B79CE8" }}>
                {fMap[focusTask.frontId]?.name?.toUpperCase()} · P{focusTask.priority}{focusTask.estMin ? ` · ~${fmtMin(focusTask.estMin)}` : ""}{focusTask.due ? ` · DUE ${fmtDate(focusTask.due)}` : ""}
              </div>
              <div className={`bfm-focustitle ${burning.has(focusTask.id) ? "burning" : ""} ${culling.has(focusTask.id) ? "culling" : ""}`} data-iid={focusTask.id}>{focusTask.title}</div>
              {focusTask.notes && <div className="bfm-focusnotes">{focusTask.notes}</div>}
              <div className="bfm-focusbtns">
                <button className="bfm-btn focusslay" onClick={completeFocusTask}>✓ SLAIN</button>
                <button className="bfm-ghost focusghost" onClick={() => setFocus({ stage: "pick", id: null, startedAt: null })}>Swap target</button>
              </div>
              <div className="bfm-focuspad">
                <label className="bfm-focuspadlbl" htmlFor="bfm-focusnote">thoughts & ideas — autosaved</label>
                <textarea id="bfm-focusnote" className="bfm-textarea bfm-focusnote" placeholder="Jot working thoughts while you fight this one…"
                  value={focusTask.focusNote || ""}
                  onChange={(e) => { const v = e.target.value; setItems((p) => p.map((i) => (i.id === focusTask.id ? { ...i, focusNote: v } : i))); }} />
              </div>
              <div className="bfm-focusmomentum" style={{ color: mLevel[2] }}>momentum {momentum} · {mLevel[1]}</div>
            </div>
          )}
          {(clarify || confirmBox) && <div className="bfm-focuspanels"><AssistPanels /></div>}
          <div className="bfm-focuswiz" ref={focusWizRef} onClick={pokeWizard}>
            <WizBubble />
            <Wizard mood={wizMood} size={84} />
          </div>
        </div>
      )}

      <div className="bfm-top">
        <div className="bfm-brand">
          <span className="bfm-title">BATTLE FRONTS</span>
          <span className="bfm-date">{new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }).toUpperCase()}</span>
        </div>
        <div className="bfm-tabs">
          {[["command", "Command"], ["fronts", "Fronts"], ["priority", "Priority"], ["calendar", "Calendar"]].map(([k, l]) => (
            <button key={k} className={`bfm-tab ${view === k ? "active" : ""}`} onClick={(e) => switchView(k, e)}><span>{l}</span></button>
          ))}
        </div>
        <div className="bfm-topright">
          {saving && <span className="bfm-saving">saving…</span>}
          <button className="bfm-ghost" style={{ borderColor: "#D9B36A", color: "#A37E2C" }} onClick={openWarRoom} title="War room council (w)">⚔ War Room</button>
          <button className="bfm-ghost" style={{ borderColor: WIZ, color: WIZ }} onClick={enterFocus} title="Focus mode (f)">🎯 Focus</button>
          <button className="bfm-ghost" title="Undo last change" onClick={doUndo}>{"\u21a9"}</button>
          <button className="bfm-ghost" title="Fullscreen" onClick={() => { try { if (document.fullscreenElement) { document.exitFullscreen(); } else { document.documentElement.requestFullscreen().catch((e) => { logBug("fullscreen", e.message); say("Fullscreen was blocked — try again, or use your browser's own fullscreen.", 6000); }); } } catch (e) { logBug("fullscreen", e.message); } }}>{"\u26f6"}</button>
          <button className="bfm-ghost" title={prefs.mute ? "Unmute wizard" : "Mute wizard"} onClick={() => setPrefs((p) => ({ ...p, mute: !p.mute }))}>{prefs.mute ? "🔇" : "🔔"}</button>
          <button className="bfm-ghost" onClick={() => setSettingsOpen(true)}>⚙</button>
          <button className="bfm-btn" onClick={() => newDraft()}>+ New</button>
        </div>
      </div>

      {triageOn && (
        <div className="bfm-triagebar">
          🌫 Triage active — showing only critical work (P1s + due/overdue).
          <button className="bfm-ghost" style={{ marginLeft: 10, padding: "3px 9px" }} onClick={() => setPrefs((p) => ({ ...p, triageDate: null }))}>Show everything</button>
        </div>
      )}

      <div className="bfm-body">
        <div className="bfm-rail">
          <button className={`bfm-frontbtn ${activeFront === "all" ? "active" : ""}`} onClick={(e) => switchFront("all", e)}>
            <span className="bfm-frontdot" style={{ background: INK }} />All fronts
          </button>
          {fronts.map((f) => {
            const p = frontPressure(f.id, items);
            return (
              <button key={f.id} data-frontbtn={f.id} className={`bfm-frontbtn ${activeFront === f.id ? "active" : ""}`}
                onClick={(e) => switchFront(f.id, e)}>
                <KnightSprite color={p.overdue ? SIGNAL : f.color} size={16} detail="low" />
                <span className="bfm-frontname">{f.name}</span>
                <span className="bfm-frontload">{items.filter((i) => i.frontId === f.id && i.status === "open").length}</span>
              </button>
            );
          })}
          {/* r3(#2): opens the stable FrontNameModal (commit only on explicit Create) — the old inline rail input lost focus on every render. */}
          <button className="bfm-frontbtn bfm-addfront" onClick={() => setFrontModal({ mode: "create" })}>+ Add battlefront</button>
        </div>

        <div className="bfm-main">
          <div className="bfm-viewwrap" key={view + ":" + activeFront}>
          {view === "command" && commandView()}
          {view === "fronts" && frontsView()}
          {view === "priority" && priorityView()}
          {view === "calendar" && (
            <>
              <div className="bfm-toggle" style={{ alignSelf: "flex-start" }}>
                <button className={(prefs.calMode || "month") === "month" ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, calMode: "month" }))}>Month</button>
                <button className={prefs.calMode === "week" ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, calMode: "week" }))}>Week</button>
              </div>
              {(prefs.calMode || "month") === "month"
                ? <CalendarView items={items} fronts={fronts} onDay={setDayPanel} monthAnchor={monthAnchor} setMonthAnchor={setMonthAnchor} gcal={gcal} onSync={() => gcalSync()} calClientId={prefs.gcalClientId} />
                : <WeekView items={items} fronts={fronts} gcal={gcal} onDay={setDayPanel} weekAnchor={weekAnchor} setWeekAnchor={setWeekAnchor} onSync={() => gcalSync()} calClientId={prefs.gcalClientId} />}
              {dayPanel && (
                <div className="bfm-card">
                  <div className="bfm-fronthead">
                    <div className="bfm-eyebrow">{fmtDate(dayPanel, { weekday: "long", month: "long", day: "numeric" }).toUpperCase()}</div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button className="bfm-ghost" onClick={() => newDraft({ due: dayPanel })}>+ Add here</button>
                      <button className="bfm-ghost" onClick={() => setDayPanel(null)}>✕</button>
                    </div>
                  </div>
                  {(gcal.events || []).filter((e) => e.date === dayPanel).map((e, i) => (
                    <div key={"g" + i} className="bfm-grow">
                      <span className="bfm-gtag">G</span>
                      <span className="bfm-growtitle">{e.title}</span>
                      <span className="bfm-growmeta">{e.time ? `${e.time}${e.endTime ? "–" + e.endTime : ""}` : "all-day"}{e.location ? ` · ${e.location}` : ""}</span>
                    </div>
                  ))}
                  {dayItems.length ? dayItems.map((it) => <TaskRow key={it.id} it={it} front={fMap[it.frontId]} {...rowProps} {...rowExtras(it)} />)
                    : <div className="bfm-empty">Nothing scheduled. Add a task or event for this day.
                        <div className="bfm-emptycta"><button className="bfm-btn" onClick={() => newDraft({ due: dayPanel })}>+ Add here</button></div>
                      </div>}
                </div>
              )}
            </>
          )}
          </div>
        </div>

        {brainFront && fMap[brainFront] && (
          <Brainstorm
            front={fMap[brainFront]} items={items}
            chat={chats[brainFront] || []}
            onChat={(c) => setChats((p) => ({ ...p, [brainFront]: c.slice(-24) }))}
            onAddTask={(title) => quickAddTask(brainFront, title, { notes: "From brainstorm" })}
            onClose={() => setBrainFront(null)}
          />
        )}
      </div>

      {!overlayOn && (
        <div className="bfm-dock">
          <div className={`bfm-wizwrap ${assistBusy ? "busy" : ""} ${agent ? "away" : ""}`} ref={wizRef} onClick={pokeWizard} title="Click 3× at your own risk">
            {!agent && <WizBubble />}
            {assistBusy && <><span className="bfm-spark s1">✦</span><span className="bfm-spark s2">✧</span><span className="bfm-spark s3">✦</span></>}
            <Wizard mood={wizMood} />
            <button className="bfm-logbtn" title="Wizard's ledger — recent messages" onClick={(e) => { e.stopPropagation(); setShowLog((v) => !v); }}>💬</button>
            {showLog && (
              <div className="bfm-logpanel" ref={logPanelRef} onClick={(e) => e.stopPropagation()}>
                <div className="bfm-loghead">WIZARD'S LEDGER<button className="bfm-bubblex bfm-logx" aria-label="Close ledger" onClick={(e) => { e.stopPropagation(); setShowLog(false); }}>✕</button></div>
                {msgLog.current.length === 0 && <div className="bfm-logline" style={{ opacity: .6 }}>Silence. For now.</div>}
                {[...msgLog.current].reverse().map((m, i) => {
                  const txt = typeof m === "string" ? m : m.text;
                  const role = typeof m === "string" ? "wizard" : (m.role || "wizard");
                  return (
                    <div key={i} className={`bfm-logline role-${role}`}>
                      <span className="bfm-logrole">{role === "user" ? "You" : "🧙"}</span>
                      <span className="bfm-logtext">{txt}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="bfm-dockmain">
            <AssistPanels />
            {assistInputRow(clarify ? "Or type your answer…" : 'Tell the wizard: "war room" · "focus me" · "I\'m overwhelmed" · "proposal by Fri, 1hr"')}
          </div>
          <Cauldron momentum={momentum} gulping={gulping} innerRef={cauldronRef}
            onClick={() => say(`Momentum ${momentum} — ${mLevel[1]}. Every slain task adds a potion; idleness cools it (half-life ~30h). Keep the cauldron HOT.`, 10000)} />
        </div>
      )}

      {showBugs && (
        <BugsModal bugLog={bugLog} onClear={() => { bugLog.current = []; saveKey("bfm-buglog", []); setShowBugs(false); }} onClose={() => setShowBugs(false)} />
      )}

      {modal && <ItemModal draft={modal} fronts={fronts} onSave={saveItem} onDelete={deleteItem} onClose={() => setModal(null)} onFocus={(id) => { setModal(null); pickFocusTarget(id); }}
        allItems={items}
        subs={modal.id ? items.filter((x) => x.parentId === modal.id) : []}
        onQuickSub={(t) => { setItems((p) => [...p, { id: uid(), parentId: modal.id, frontId: modal.frontId, type: "task", title: t, priority: 3, status: "open", createdAt: Date.now() }]); }}
        onToggleSub={toggle} onOpenSub={(x) => setModal({ ...x })} onDeleteSub={(id) => { pushUndo("delete subtask"); removeItem(id); }} />}
      {frontsModal && <FrontsModal fronts={fronts} onChange={setFronts} onClose={() => setFrontsModal(false)} itemsByFront={itemsByFront} onDeleteFront={deleteFront} />}
      {frontModal && <FrontNameModal
        mode={frontModal.mode}
        initial={frontModal.mode === "rename" ? (fronts.find((f) => f.id === frontModal.frontId)?.name || "") : ""}
        onCommit={(nm) => { if (frontModal.mode === "rename") renameFront(frontModal.frontId, nm); else createFront(nm); }}
        onClose={() => setFrontModal(null)} />}
      {deleteFrontId && fronts.find((f) => f.id === deleteFrontId) && <DeleteFrontModal
        front={fronts.find((f) => f.id === deleteFrontId)}
        fronts={fronts}
        count={items.filter((i) => i.frontId === deleteFrontId).length}
        onMoveAndDelete={(destId) => moveTasksAndDeleteFront(deleteFrontId, destId)}
        onDeleteWithTasks={() => deleteFrontAndTasks(deleteFrontId)}
        onClose={() => setDeleteFrontId(null)} />}
      {settingsOpen && <SettingsModal prefs={prefs} setPrefs={setPrefs} onClose={() => setSettingsOpen(false)} onManageFronts={() => { setSettingsOpen(false); setFrontsModal(true); }} triageActive={triageOn} gcalSyncedAt={gcal.syncedAt} gcalBusy={gcal.busy} onGcalSync={() => gcalSync()} acct={acct} onGcalConnect={async () => { try { const ev = await googleCalendarConnect(); setGcal((g) => ({ ...g, events: ev, syncedAt: Date.now() })); say(`Linked ${ev.length} Google events.`, 5000); } catch (e) { say("Google Calendar connect failed \u2014 check your Client ID and that the domain is authorized.", 7000); } }} onBugs={() => { setSettingsOpen(false); setShowBugs(true); }} memory={memory} memVer={memVer} onRememberFact={(t) => { if (rememberFact(t)) say("Noted. I'll remember that.", 4000); }} onForgetFact={(id) => { forgetFact(id); say("Forgotten.", 3000); }} />}
    </div>
  );
}

/* ═══════════════ styles ═══════════════ */

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Barlow:wght@400;500;600;700&display=swap');

/* ═══ v26 DESIGN TOKENS ═══
   ONE cohesive design-system root. Every semantic token defaults to the
   exact live JS const / px value the app already renders, so the parchment
   (light) theme is BYTE-IDENTICAL at textScale 1 — tokens are define-only
   here; consumers opt in via var(--bfm-*, <literal-fallback>). Dark themes
   override these in darkCSS. Custom-property resolution is order-independent,
   so referencing a token before/after this block is always safe. */
:root, .bfm {
  /* semantic color tokens (parchment defaults = current values) */
  --bfm-accent: ${SIGNAL};   /* SIGNAL  #D64516 */
  --bfm-signal: ${SIGNAL};   /* alias of accent for legibility */
  --bfm-ink: ${INK};         /* INK     #1A2129 */
  --bfm-field: ${FIELD};     /* FIELD   #F1F3EF */
  --bfm-line: ${LINE};       /* LINE    #D9DED8 */
  --bfm-wiz: ${WIZ};         /* WIZ     #5B3FA8 — 12th theme token */
  --bfm-surface: #ffffff;    /* card / panel surface */
  --bfm-sub: #6B7470;        /* muted ink */
  --bfm-faint: #8B948E;      /* faintest ink */
  /* type scale — anchored at 15px base; values equal current named px */
  --bfm-font-display: 'Barlow Condensed', sans-serif;
  --bfm-font-body: Barlow, -apple-system, sans-serif;
  --bfm-font-mono: ui-monospace, monospace;
  --bfm-fs-xs: 11px;
  --bfm-fs-sm: 13.5px;
  --bfm-fs-base: 15px;       /* .bfm root */
  --bfm-fs-md: 15.5px;       /* .bfm-rowtitle */
  --bfm-fs-lg: 26px;         /* .bfm-title / .bfm-statn */
  --bfm-fs-xl: 30px;         /* .bfm-herotitle */
  --bfm-fs-eyebrow: 15px;    /* .bfm-eyebrow */
  /* spacing scale — 4px base */
  --bfm-sp-1: 4px;
  --bfm-sp-2: 8px;
  --bfm-sp-3: 12px;
  --bfm-sp-4: 16px;
  --bfm-sp-5: 24px;
  --bfm-sp-6: 32px;
  /* radius + shadow tokens */
  --bfm-radius-sm: 6px;
  --bfm-radius: 12px;
  --bfm-radius-lg: 14px;
  --bfm-shadow-1: 0 1px 3px rgba(26,33,41,.05);
  --bfm-shadow-2: 0 10px 22px rgba(91,63,168,.3);
  /* S7 ARCANE-CURVE motion vocabulary — "casts overshoot, transitions glide".
     --bfm-ease-snap = the spell-cast overshoot (pops: checks, tags, tiers, numbers, surface mounts);
     --bfm-ease-glide = the settle/arrival glide (view + panel transitions, conjure waves).
     Every NEW motion this round consumes these; consumers keep their old literal as a var() fallback. */
  --bfm-ease-snap: cubic-bezier(.2, .9, .3, 1.25);
  --bfm-ease-glide: cubic-bezier(.2, .7, .3, 1);
  --bfm-dur-quick: .22s;   /* "happened-to-me" pops */
  --bfm-dur-beat: .4s;     /* "surface arrived" entrances */
}

.bfm { min-height: 100vh; background: ${FIELD}; color: ${INK}; font-family: Barlow, -apple-system, sans-serif; font-size: var(--bfm-fs-base, 15px); padding-bottom: 150px; }
.bfm * { box-sizing: border-box; }
.bfm button { cursor: pointer; font-family: inherit; }
.bfm button:focus-visible, .bfm input:focus-visible, .bfm select:focus-visible, .bfm textarea:focus-visible { outline: 2px solid ${SIGNAL}; outline-offset: 1px; }
.bfm.shaking { animation: bfmshake .3s ease; }
@keyframes bfmshake { 0%,100% { transform: translate(0,0); } 25% { transform: translate(-3px,1px); } 50% { transform: translate(3px,-1px); } 75% { transform: translate(-2px,-1px); } }
@media (prefers-reduced-motion: reduce) { .bfm *, .bfm *::before, .bfm *::after { animation: none !important; transition: none !important; } }
/* S12 anim-18: ESSENCE tier. The blanket animation:none above erases every new MEANING for reduced-motion
   /Minimal users. Restore the meaning as STATIC end-states (real property rules, not 1ms-duration hacks) so
   complete-vs-cull, promotion and tier-up still communicate. These ride the SAME state classes the JS already
   toggles, so the brief on-screen window before the row is removed reads correctly. transform/opacity/filter
   only — held, not animated. */
@media (prefers-reduced-motion: reduce) {
  /* completion = warm victory held: dim + line-through already exists; hold the burning row faded out. */
  .bfm-row.burning, .bfm-warrow.burning, .bfm-reccard.burning, .bfm-focustitle.burning { opacity: .15; }
  /* cull = cold dismissal held: desaturated + collapsed away, visibly DIFFERENT from completion. */
  .bfm-row.culling, .bfm-warrow.culling, .bfm-reccard.culling, .bfm-focustitle.culling { filter: grayscale(1); opacity: .1; transform: translateX(-24px) scaleY(.55); transform-origin: top center; }
  /* completion check held green-popped; cull ring suppressed (no radiate, just the static collapse). */
  .bfm-chkglyph { opacity: 1; transform: scale(1); }
  .bfm-chk.done::after { display: none; }
}

.bfm-top { display: flex; align-items: center; gap: 14px; padding: 13px 20px; border-bottom: 1px solid ${LINE}; background: #fff; flex-wrap: wrap; position: sticky; top: 0; z-index: 20; }
.bfm-brand { display: flex; flex-direction: column; line-height: 1.05; }
.bfm-title { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: var(--bfm-fs-lg, 26px); letter-spacing: 0.06em; }
.bfm-date { font-family: ui-monospace, monospace; font-size: 11px; color: #6B7470; letter-spacing: 0.12em; }
.bfm-tabs { display: flex; gap: 2px; background: ${FIELD}; padding: 3px; border-radius: 9px; }
.bfm-tab { border: none; background: transparent; padding: 8px 16px; border-radius: 7px; font-weight: 600; font-size: 14px; color: #5C6660; position: relative; overflow: hidden; }
.bfm-tab.active { background: ${INK}; color: #fff; }
/* A3(3) tab fill-in: the INK pill scales in horizontally when the tab activates.
   Sits BEHIND the label (z-index) and rests at scaleX(1) full fill. */
.bfm-tab.active::before { content: ""; position: absolute; inset: 0; background: ${INK}; border-radius: 7px; transform-origin: left center; z-index: 0; animation: v26-tab-fill var(--bfm-dur-quick, .22s) var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
.bfm-tab > * { position: relative; z-index: 1; }
.bfm-topright { margin-left: auto; display: flex; align-items: center; gap: 7px; }
.bfm-saving { font-size: 11px; color: #9AA39D; font-family: ui-monospace, monospace; }
/* (18) Saving indicator — was a flat blink; a soft opacity breath instead. INFINITE, so GATED behind
   @media(min-width:700px) per the CPU budget; on small screens the label rests fully drawn (opacity 1). */
@media (min-width: 700px) { .bfm-saving { animation: v26-saving-pulse 1.1s ease-in-out infinite; } }
@keyframes v26-saving-pulse { 0%, 100% { opacity: .5; } 50% { opacity: 1; } }
.bfm-triagebar { background: #E7EDF3; border-bottom: 1px solid #C9D6E2; padding: 8px 20px; font-size: 13.5px; font-weight: 500; color: #3D5A80; display: flex; align-items: center; }

.bfm-body { display: flex; align-items: flex-start; gap: 18px; padding: 18px 20px; max-width: 1300px; margin: 0 auto; }
.bfm-rail { width: 226px; flex-shrink: 0; display: flex; flex-direction: column; gap: 2px; position: sticky; top: 82px; }
.bfm-frontbtn { display: flex; align-items: center; gap: 10px; padding: 9px 11px; border: none; background: transparent; border-radius: 8px; text-align: left; font-size: 14.5px; font-weight: 500; color: ${INK}; width: 100%; }
.bfm-frontbtn:hover { background: #E8EBE7; }
.bfm-frontbtn { position: relative; transition: background var(--bfm-dur-quick, .22s) var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
.bfm-frontbtn.active { background: #fff; box-shadow: 0 1px 3px rgba(26,33,41,.1); font-weight: 600; }
/* A3(6) front-rail select: a left accent bar grows in (scaleY 0→1) when the front
   activates. Rests fully drawn. Uses currentColor-neutral INK accent. */
.bfm-frontbtn.active::before { content: ""; position: absolute; left: 0; top: 6px; bottom: 6px; width: 3px; border-radius: 3px; background: ${INK}; transform-origin: center top; animation: v26-railbar-in var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) both; }
.bfm-frontdot { width: 10px; height: 10px; border-radius: 3px; flex-shrink: 0; }
.bfm-frontname { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bfm-frontload { font-family: ui-monospace, monospace; font-size: 12px; color: #8B948E; }

.bfm-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 15px; }
.bfm-card { background: #fff; border: 1px solid ${LINE}; border-radius: 12px; padding: 16px 18px; box-shadow: 0 1px 3px rgba(26,33,41,.05); }
.bfm-eyebrow { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: var(--bfm-fs-eyebrow, 15px); letter-spacing: 0.15em; color: #4A534E; margin-bottom: 9px; }
.bfm-empty { color: #8B948E; font-size: 14px; padding: 9px 2px; }

.bfm-hero { background: linear-gradient(120deg, ${INK} 0%, #2A3742 100%); color: #fff; border-radius: 14px; padding: 18px 22px; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.bfm-herotitle { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: var(--bfm-fs-xl, 30px); letter-spacing: 0.1em; line-height: 1; }
.bfm-herodate { font-size: 13.5px; color: #ADB8B2; margin-top: 3px; }
.bfm-stats { display: flex; gap: 22px; flex-wrap: wrap; }
.bfm-stat { display: flex; flex-direction: column; align-items: flex-end; line-height: 1.1; }
.bfm-statn { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: var(--bfm-fs-lg, 26px); }
.bfm-statl { font-size: 11px; color: #ADB8B2; letter-spacing: 0.08em; text-transform: uppercase; }

.bfm-row { display: flex; align-items: flex-start; gap: 11px; padding: 9px 4px; border-bottom: 1px solid #EFF2EE; border-radius: 6px; transition: transform .3s ease, box-shadow .3s ease; }
.bfm-row:last-child { border-bottom: none; }
.bfm-row.done { opacity: 0.45; }
.bfm-row.done .bfm-rowtitle { text-decoration: line-through; }
.bfm-row.burning { animation: rowburn .55s ease forwards; }
@keyframes rowburn { 0% { background: #FFE9DA; } 40% { background: #FFD2AE; transform: scale(.985); } 100% { background: transparent; opacity: .15; } }
/* S12 anim-10: cold 'cull' — routine deletion is housekeeping, not a victory. The row desaturates,
   tilts, slides left and collapses (scaleY->0, origin top): a cold dismissive sweep, the opposite of
   the warm rowburn. transform/opacity/FILTER only — never background-paint (rowburn's off-budget pattern).
   transform-origin top so the collapse pulls the row up out of the list. */
.bfm-row.culling, .bfm-warrow.culling, .bfm-reccard.culling, .bfm-focustitle.culling { animation: v26-cull .6s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) forwards; transform-origin: top center; }
@keyframes v26-cull {
  0% { filter: grayscale(0); transform: translateX(0) rotate(0) scaleY(1); opacity: 1; }
  35% { filter: grayscale(.9); transform: translateX(-10px) rotate(-1.5deg) scaleY(1); opacity: .8; }
  100% { filter: grayscale(1); transform: translateX(-32px) rotate(-1.5deg) scaleY(0); opacity: 0; }
}
.bfm-row.spawn { animation: rowspawn .8s ease; }
@keyframes rowspawn { 0% { opacity: 0; transform: translateY(10px) scale(.97); box-shadow: 0 0 0 3px rgba(91,63,168,.4); } 60% { box-shadow: 0 0 16px 5px rgba(91,63,168,.28); } 100% { opacity: 1; box-shadow: none; } }
.bfm-row.scorch { animation: rowscorch .8s ease; }
@keyframes rowscorch { 0% { background: #FFE0C2; box-shadow: 0 0 14px 3px rgba(255,140,43,.45); } 100% { background: transparent; box-shadow: none; } }
.bfm-row.levitate { transform: translateY(-7px) rotate(-.5deg); box-shadow: 0 10px 22px rgba(91,63,168,.3), 0 0 0 1.5px rgba(91,63,168,.4); background: #FBFAFE; z-index: 2; position: relative; }
.bfm-chk { position: relative; width: 20px; height: 20px; border: 2px solid; border-radius: 6px; background: transparent; flex-shrink: 0; margin-top: 1px; color: #fff; font-size: 12px; line-height: 1; padding: 0; transition: transform .12s; }
.bfm-chk:hover { transform: scale(1.12); }
/* S12 juice-9: real press feel on the highest-frequency control. On toggle-to-done the box springs back
   (.9 -> overshoot -> rest) and a one-shot ::after ring radiates out. Keyed on the .done class so it plays
   once per completion and reverts cleanly on reopen; transform/opacity only, rests fully drawn. The border
   color is the front color so the ring inherits it via currentColor-ish (uses border-color), legible on any theme. */
.bfm-chk.done { animation: v26-chk-spring var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.4)); }
@keyframes v26-chk-spring { 0% { transform: scale(.9); } 55% { transform: scale(1.12); } 100% { transform: scale(1); } }
.bfm-chk.done::after { content: ""; position: absolute; inset: -3px; border-radius: 9px; border: 2px solid; border-color: inherit; pointer-events: none; animation: v26-chk-ring .42s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) forwards; }
@keyframes v26-chk-ring { 0% { opacity: .7; transform: scale(.7); } 100% { opacity: 0; transform: scale(1.7); } }
.bfm-rowmain { flex: 1; min-width: 0; cursor: pointer; }
.bfm-rowtitle { font-weight: 500; font-size: var(--bfm-fs-md, 15.5px); }
.bfm-rownote { font-size: 13px; color: #79827C; margin-top: 1px; }
.bfm-rowmeta { display: flex; align-items: center; gap: 8px; flex-shrink: 0; flex-wrap: wrap; justify-content: flex-end; }
/* (13) Snooze / due change — the due label is keyed on it.due, so pushing a task (+1d) or editing the date
   REMOUNTS it and the new date nudges right then settles back, acknowledging the silent change. transform/
   opacity only, finite, rests at translateX(0)/opacity 1. */
.bfm-due { font-family: ui-monospace, monospace; font-size: 12px; display: inline-block; animation: v26-snz-slide var(--bfm-dur-beat, .4s) var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
@keyframes v26-snz-slide { 0% { transform: translateX(8px); opacity: .35; } 55% { transform: translateX(-2px); opacity: 1; } 100% { transform: translateX(0); opacity: 1; } }
.bfm-est { font-family: ui-monospace, monospace; font-size: 11.5px; color: #6B7470; background: ${FIELD}; border-radius: 5px; padding: 2px 6px; }
.bfm-evtag { font-family: ui-monospace, monospace; font-size: 10px; background: ${INK}; color: #fff; border-radius: 3px; padding: 1px 5px; margin-right: 6px; vertical-align: 2px; letter-spacing: 0.08em; }
.bfm-deptag { font-size: 12px; margin-right: 4px; }
.bfm-ptag { font-family: ui-monospace, monospace; font-size: 11px; font-weight: 700; border-radius: 5px; padding: 2.5px 6px; }
.bfm-ptag.p1 { background: #F8DED4; color: ${SIGNAL}; }
.bfm-ptag.p2 { background: #E8EBE7; color: #4A534E; }
.bfm-ptag.p3 { background: #F1F3F0; color: #8B948E; }
.bfm-chip { font-size: 12px; font-weight: 600; border: 1.5px solid; background: transparent; border-radius: 999px; padding: 2.5px 10px; }
.bfm-snz { opacity: 0; border: 1px solid ${LINE}; background: #fff; border-radius: 5px; font-size: 10.5px; font-family: ui-monospace, monospace; padding: 2px 5px; color: #6B7470; transition: opacity .15s; }
.bfm-row:hover .bfm-snz { opacity: 1; }

.bfm-btn { background: ${INK}; color: #fff; border: none; border-radius: 8px; padding: 8px 15px; font-weight: 600; font-size: 14px; }
.bfm-btn:disabled { opacity: 0.4; cursor: default; }
.bfm-ghost { background: transparent; border: 1px solid ${LINE}; border-radius: 8px; padding: 7px 11px; font-size: 13.5px; font-weight: 500; color: #4A534E; }
.bfm-ghost:hover { background: ${FIELD}; }
.bfm-ghost:disabled { opacity: .4; cursor: default; }
.bfm-ghost.danger { color: ${SIGNAL}; border-color: #EAC8BC; }

.bfm-pressboard { display: flex; flex-direction: column; gap: 7px; }
.bfm-pressrow { display: flex; align-items: center; gap: 11px; border: none; background: transparent; padding: 6px 3px; border-radius: 7px; text-align: left; }
.bfm-pressrow:hover { background: ${FIELD}; }
.bfm-pressemoji { font-size: 17px; width: 22px; text-align: center; }
.bfm-pressname { width: 165px; flex-shrink: 0; font-weight: 600; font-size: 14.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bfm-pressure { display: flex; gap: 4px; flex: 1; }
.bfm-seg { height: 13px; flex: 1; max-width: 26px; border-radius: 3px; }
.bfm-presscount { font-family: ui-monospace, monospace; font-size: 12px; color: #8B948E; width: 24px; text-align: right; }

.bfm-fronthead { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
.bfm-frontnote { font-size: 13px; color: #79827C; max-width: 560px; margin-top: -2px; margin-bottom: 4px; }
.bfm-done summary { font-size: 13px; color: #8B948E; cursor: pointer; padding: 7px 0 2px; }
.bfm-creature { border: none; background: transparent; font-size: 26px; line-height: 1; padding: 2px; animation: creaturebob 2.8s ease-in-out infinite; }
.bfm-creature:hover { animation: creaturehop .5s ease; }
@keyframes creaturebob { 0%,100% { transform: translateY(0) rotate(0); } 50% { transform: translateY(-3px) rotate(3deg); } }
@keyframes creaturehop { 0% { transform: translateY(0); } 40% { transform: translateY(-9px) rotate(-8deg); } 100% { transform: translateY(0); } }
.bfm-creature.war { font-size: 36px; }
.bfm-creaturebubble { background: #FBFAFE; border: 1.5px solid #D9CFF0; color: ${INK}; border-radius: 10px; padding: 8px 12px; font-size: 13.5px; margin: 4px 0 8px; animation: bubblein .22s ease; }
.bfm-creaturebubble.war { background: rgba(255,255,255,.07); border-color: #4A5668; color: #E8ECF1; }

.bfm-prioritybar { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; flex-wrap: wrap; }
.bfm-toggle { display: inline-flex; gap: 2px; background: ${FIELD}; border-radius: 8px; padding: 3px; }
.bfm-toggle button { border: none; background: transparent; padding: 6px 12px; border-radius: 6px; font-size: 13.5px; font-weight: 600; color: #5C6660; }
.bfm-toggle button.on { background: #fff; color: ${INK}; box-shadow: 0 1px 2px rgba(26,33,41,.1); }

.bfm-calhead { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.bfm-calgrid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 5px; }
.bfm-caldow { text-align: center; font-family: ui-monospace, monospace; font-size: 11px; color: #9AA39D; padding-bottom: 4px; }
.bfm-calday { min-height: 66px; border: 1px solid #EFF2EE; border-radius: 8px; background: transparent; display: flex; flex-direction: column; align-items: flex-start; padding: 6px 7px; gap: 5px; }
.bfm-calday:hover { background: ${FIELD}; }
.bfm-calday.blank { border: none; pointer-events: none; }
.bfm-calday.today { border-color: ${INK}; border-width: 2px; }
.bfm-caldn { font-family: ui-monospace, monospace; font-size: 12px; font-weight: 600; }
.bfm-caldots { display: flex; gap: 4px; flex-wrap: wrap; }
.bfm-dot { width: 9px; height: 9px; border-radius: 3px; }

.bfm-backdrop { position: fixed; inset: 0; background: rgba(26,33,41,.4); display: flex; align-items: center; justify-content: center; z-index: 70; padding: 16px; animation: v26-backdrop-in var(--bfm-dur-quick, .22s) var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
.bfm-modal { background: #fff; border-radius: 14px; padding: 20px; width: 100%; max-width: 520px; display: flex; flex-direction: column; gap: 11px; max-height: 85vh; overflow-y: auto; animation: v26-modal-in var(--bfm-dur-beat, .4s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) both; }
.bfm-modalhead { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: 19px; letter-spacing: 0.08em; text-transform: uppercase; }
.bfm-input, .bfm-select, .bfm-textarea { border: 1px solid ${LINE}; border-radius: 8px; padding: 9px 11px; font-size: 15px; font-family: inherit; background: #fff; color: ${INK}; width: 100%; }
.bfm-textarea { resize: vertical; }
.bfm-fieldrow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.bfm-fieldrow .bfm-select { flex: 1; }
.bfm-lbl { font-size: 13px; color: #79827C; font-weight: 600; }
.bfm-modalfoot { display: flex; align-items: center; justify-content: space-between; margin-top: 4px; }
.bfm-frontedit { display: flex; align-items: center; gap: 6px; }
/* (15) Color/creature swatch cycle — keyed on f.color/f.creature so the chip REMOUNTS and flips on the
   Y axis when the value changes (reads as "the new pick lands"); :active gives an instant press squash.
   transform/opacity only, rests fully drawn. S7 snap ease for the flip settle. */
.bfm-swatch { width: 26px; height: 26px; border-radius: 7px; border: none; flex-shrink: 0; transition: transform .1s; animation: v26-swatch-flip var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) both; transform-origin: center; }
.bfm-creaturepick { width: 32px; height: 32px; border: 1px solid ${LINE}; background: ${FIELD}; border-radius: 8px; font-size: 18px; flex-shrink: 0; padding: 0; transition: transform .1s; animation: v26-swatch-flip var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) both; transform-origin: center; }
.bfm-swatch:active, .bfm-creaturepick:active { transform: scale(.88); }
@keyframes v26-swatch-flip { 0% { transform: rotateY(82deg) scale(.85); opacity: .4; } 60% { transform: rotateY(-8deg) scale(1.06); opacity: 1; } 100% { transform: rotateY(0) scale(1); opacity: 1; } }

.bfm-drawer { width: 340px; flex-shrink: 0; background: #fff; border: 1px solid ${LINE}; border-radius: 12px; display: flex; flex-direction: column; position: sticky; top: 82px; max-height: calc(100vh - 250px); box-shadow: 0 2px 8px rgba(26,33,41,.08); }
.bfm-drawerhead { display: flex; align-items: center; justify-content: space-between; padding: 13px 15px; border-bottom: 1px solid #EFF2EE; }
.bfm-drawerbody { flex: 1; overflow-y: auto; padding: 13px 15px; display: flex; flex-direction: column; gap: 11px; }
.bfm-drawerfoot { padding: 11px 15px; border-top: 1px solid #EFF2EE; display: flex; gap: 8px; align-items: flex-end; }
.bfm-msg { font-size: 14px; line-height: 1.45; }
.bfm-msg p { margin: 0 0 6px; }
.bfm-msg.user { background: ${FIELD}; border-radius: 10px; padding: 9px 12px; align-self: flex-end; max-width: 90%; font-weight: 500; }
.bfm-msg.ai { color: ${INK}; }
.bfm-idea { display: flex; align-items: center; justify-content: space-between; gap: 8px; border: 1px solid ${LINE}; border-radius: 8px; padding: 7px 10px; margin: 4px 0; }
.bfm-idea span { flex: 1; }

/* fx */
.bfm-fxlayer { position: fixed; inset: 0; pointer-events: none; z-index: 64; }
/* fx-1: the wrapper carries ONLY the translate flight (renamed v26-fxthrow in the
   fence). The visual orb lives on .bfm-ball-core (layered fire gradient + heat glow
   + flicker + spin); .bfm-ball-trail is a blurred elongated ember wake behind it.
   transform/opacity/filter:drop-shadow only. The legacy fxthrow keyframe is kept
   below for back-compat; the wrapper uses v26-fxthrow. */
.bfm-ball { position: absolute; width: 18px; height: 18px; margin: -9px; animation: v26-fxthrow .52s var(--bfm-ease-glide, cubic-bezier(.25,.1,.5,1)) forwards; }
.bfm-ball-core { position: absolute; inset: 0; border-radius: 50%; background: radial-gradient(circle at 38% 34%, #FFF6D0 0%, #FFC65A 42%, #FF8C2B 72%, #D64516 100%); filter: drop-shadow(0 0 7px rgba(255,140,43,.8)) drop-shadow(0 0 14px rgba(214,69,22,.5)); animation: v26-fxball .52s linear forwards; }
.bfm-ball-trail { position: absolute; right: 4px; top: 50%; width: 30px; height: 9px; margin-top: -4.5px; transform-origin: right center; border-radius: 6px; background: linear-gradient(270deg, rgba(255,140,43,.85), rgba(255,198,90,.28), transparent); filter: blur(2px); animation: v26-fxtrailfade .52s ease-out forwards; }
@keyframes fxthrow { 0% { transform: translate(0,0) scale(.7); } 100% { transform: translate(var(--dx), var(--dy)) scale(.95); } }
.bfm-bolt { position: absolute; width: 16px; height: 16px; margin: -8px; border-radius: 50%; background: radial-gradient(circle at 35% 35%, #E8D6FF, #9B6BE8 45%, #5B3FA8 80%, #2A1A52); box-shadow: 0 0 16px 5px rgba(123,79,224,.6); animation: fxbolt .7s linear forwards; }
@keyframes fxbolt { 0% { transform: translate(0,0) scale(.8); } 100% { transform: translate(var(--dx), var(--dy)) scale(1); } }
/* fx-2: layered fire impact. The wrapper is a 0-size anchor (no animation of its
   own) carrying a heat-glow drop-shadow + per-variant color vars; children are the
   white-hot flash + two staggered shockwave rings. .big scales up the burst; .dark
   recolors to arcane violet. transform/opacity/border-color + filter:drop-shadow
   only. The legacy fxboom* keyframes are kept below for back-compat. */
.bfm-boom { position: absolute; width: 0; height: 0; --bcol: #FF8C2B; --bglow: rgba(255,140,43,.8); --bmax: 3.6; filter: drop-shadow(0 0 9px var(--bglow)); }
.bfm-boom.big { --bmax: 4.6; }
.bfm-boom.dark { --bcol: #9B6BE8; --bglow: rgba(123,79,224,.75); --bmax: 3.2; }
.bfm-boom-flash { position: absolute; left: 0; top: 0; width: 30px; height: 30px; margin: -15px; border-radius: 50%; background: radial-gradient(circle, #FFF6D0 0%, #FFE0A0 40%, rgba(255,198,90,.5) 66%, transparent 78%); transform: scale(.2); animation: v26-fxflash .24s ease-out forwards; }
.bfm-boom.big .bfm-boom-flash { width: 46px; height: 46px; margin: -23px; }
.bfm-boom-ring { position: absolute; left: 0; top: 0; width: 16px; height: 16px; margin: -8px; border-radius: 50%; border: 3px solid var(--bcol); transform: scale(.4); animation: v26-fxshock .55s ease-out forwards; }
.bfm-boom.big .bfm-boom-ring { width: 26px; height: 26px; margin: -13px; border-width: 5px; }
.bfm-boom-ring.r2 { animation: v26-fxshock2 .62s ease-out .07s forwards; opacity: 0; }
@keyframes fxboom { 0% { transform: scale(.4); opacity: 1; box-shadow: 0 0 18px 6px rgba(255,140,43,.7); } 100% { transform: scale(3.6); opacity: 0; } }
@keyframes fxboombig { 0% { transform: scale(.4); opacity: 1; box-shadow: 0 0 30px 12px rgba(255,140,43,.8); } 100% { transform: scale(4.6); opacity: 0; } }
@keyframes fxboomdark { 0% { transform: scale(.4); opacity: 1; box-shadow: 0 0 18px 6px rgba(123,79,224,.7); } 100% { transform: scale(3.2); opacity: 0; } }
.bfm-shield { position: absolute; width: 64px; height: 64px; margin: -32px; border-radius: 50%; border: 3.5px solid #6FB7FF; border-right-color: transparent; border-bottom-color: transparent; transform: rotate(40deg); animation: fxshield .55s ease-out forwards; box-shadow: 0 0 20px 4px rgba(111,183,255,.5), inset 0 0 16px rgba(111,183,255,.35); }
@keyframes fxshield { 0% { opacity: 0; transform: rotate(40deg) scale(.5); } 30% { opacity: 1; } 100% { opacity: 0; transform: rotate(40deg) scale(1.25); } }
.bfm-vial { position: absolute; width: 12px; height: 18px; margin: -9px -6px; border-radius: 4px 4px 6px 6px; background: linear-gradient(#E8D6FF 22%, #9FE87B 24%); border: 1.5px solid #4D3590; animation: fxvial .6s cubic-bezier(.3,-.2,.6,1.1) forwards; box-shadow: 0 0 8px rgba(159,232,123,.7); }
@keyframes fxvial { 0% { transform: translate(0,0) rotate(0); } 100% { transform: translate(var(--dx), var(--dy)) rotate(340deg) scale(.7); opacity: .9; } }
/* fx-6: falling stars + pop sparkles. Both get a spawn scale-overshoot (pop before
   drift) folded into the transform timeline + a filter drop-shadow glow that
   composes with the existing text-shadow. transform/opacity/filter only. */
.bfm-star { position: absolute; font-size: 17px; animation: v26-fxstar 1.35s ease-in forwards; text-shadow: 0 0 8px currentColor; filter: drop-shadow(0 0 4px currentColor); }
.bfm-pop { position: absolute; font-size: 14px; animation: v26-fxpop .85s ease-out forwards; text-shadow: 0 0 7px currentColor; filter: drop-shadow(0 0 3px currentColor); }
/* fx-4: arcane lance. Wrapper carries position/rotation + the clip-path reveal (the
   whole lance wipes in together so core/glow/tip stay aligned) + an arcane drop-shadow
   bloom. Layers: glow (taller, blurred, shimmering bloom behind), core (bright thin
   gradient lance), tip (a bright charge-head pinned at the leading 100% end). The clip
   reveal lives on the wrapper via v26-fxbeam so the three layers reveal in lockstep.
   transform/opacity/clip-path/filter:drop-shadow only. */
.bfm-beam { position: absolute; height: 5px; margin-top: -2.5px; transform-origin: 0 50%; filter: drop-shadow(0 0 6px rgba(155,107,232,.6)); animation: v26-fxbeam .46s ease-out forwards; }
.bfm-beam-core { position: absolute; inset: 0; border-radius: 4px; background: linear-gradient(90deg, #E8D6FF, #9B6BE8 35%, #6FB7FF 70%, #FFF3C2); }
.bfm-beam-glow { position: absolute; left: 0; right: 0; top: 50%; height: 13px; margin-top: -6.5px; border-radius: 7px; background: linear-gradient(90deg, rgba(232,214,255,.5), rgba(155,107,232,.55) 35%, rgba(111,183,255,.5) 70%, rgba(255,243,194,.6)); box-shadow: 0 0 14px 3px rgba(155,107,232,.55); animation: v26-beamshimmer .23s ease-in-out infinite alternate; }
.bfm-beam-tip { position: absolute; right: -3px; top: 50%; width: 12px; height: 12px; margin-top: -6px; border-radius: 50%; background: radial-gradient(circle, #FFF8E0, #FFE0A0 45%, rgba(155,107,232,.5) 80%, transparent); box-shadow: 0 0 10px 3px rgba(255,243,194,.7); }
@keyframes fxbeam { 0% { opacity: 0; clip-path: inset(0 100% 0 0); } 20% { opacity: 1; } 60% { clip-path: inset(0 0 0 0); } 100% { opacity: 0; clip-path: inset(0 0 0 0); } }
/* fx-6: meteor. Wrapper keeps the diagonal entry (fxmeteor). The head gets a warm
   white-hot glow flicker via filter (no transform conflict with the entry). The
   ::before tail streaks + tapers via v26-fxtail (keeps its rotate, adds scaleX +
   opacity). transform/opacity/filter only. */
.bfm-meteor { position: absolute; width: 24px; height: 24px; margin: -12px; border-radius: 50%; background: radial-gradient(circle at 35% 35%, #FFF6D0, #FFC65A 40%, #FF8C2B 70%, ${SIGNAL}); box-shadow: 0 0 22px 8px rgba(255,140,43,.7); animation: fxmeteor .68s cubic-bezier(.45,0,.85,.4) forwards, v26-fxmeteorhead .16s ease-in-out infinite alternate; }
.bfm-meteor::before { content: ''; position: absolute; width: 90px; height: 8px; right: 14px; top: 8px; transform: rotate(28deg) scaleX(1); transform-origin: right center; border-radius: 6px; background: linear-gradient(270deg, rgba(255,140,43,.85), rgba(255,198,90,.3), transparent); animation: v26-fxtail .68s ease-out forwards; }
@keyframes fxmeteor { 0% { transform: translate(-260px, -560px) scale(.8); opacity: .9; } 90% { opacity: 1; } 100% { transform: translate(0,0) scale(1.05); opacity: 1; } }
/* fx-5: arcane conjuration. The wrapper is a 0-size anchor carrying the --ccol color
   var (tw recolors it) + the 1s fade envelope; children are two counter-rotating rune
   rings (r1 cw outer, r2 ccw inner, different dash), a blooming center radial, and 4
   twinkling rune glyphs orbiting the ring. transform:rotate/scale + opacity only.
   The legacy fxconjure keyframe is kept below for back-compat. */
.bfm-conjure { position: absolute; width: 0; height: 0; --ccol: 155,107,232; animation: v26-conjfade 1s ease-out forwards; }
.bfm-conjure.tw { --ccol: 77,157,224; }
.bfm-conjure-ring { position: absolute; left: 0; top: 0; border-radius: 50%; transform-origin: center; }
.bfm-conjure-ring.r1 { width: 78px; height: 78px; margin: -39px; border: 3px dashed rgb(var(--ccol)); box-shadow: 0 0 18px 4px rgba(var(--ccol),.4), inset 0 0 14px rgba(var(--ccol),.3); animation: v26-conjspin 1s linear forwards; }
.bfm-conjure-ring.r2 { width: 50px; height: 50px; margin: -25px; border: 2px dotted rgba(var(--ccol),.85); animation: v26-conjspin-rev 1s linear forwards; }
.bfm-conjure-core { position: absolute; left: 0; top: 0; width: 60px; height: 60px; margin: -30px; border-radius: 50%; background: radial-gradient(circle, rgba(255,243,220,.85) 0%, rgba(var(--ccol),.5) 40%, transparent 72%); transform: scale(.3); opacity: 0; animation: v26-conjbloom 1s ease-out forwards; }
.bfm-conjure-rune { position: absolute; left: 0; top: 0; margin: -8px 0 0 -7px; font-size: 14px; line-height: 1; color: rgb(var(--ccol)); text-shadow: 0 0 7px rgba(var(--ccol),.9); transform-origin: center; opacity: 0; animation: v26-conjrune 1s ease-out forwards; animation-delay: calc(var(--ri, 0) * .09s + .12s); }
@keyframes fxconjure { 0% { opacity: 0; transform: rotate(0) scale(.4); } 25% { opacity: 1; } 100% { opacity: 0; transform: rotate(220deg) scale(1.3); } }
/* anim-r3-6: dragon. Flight (v26-dragonfly) is a swooping arc via cubic-bezier on
   .bfm-dragon; the wing (v26-dwingflap) beats bigger/faster (~±27deg). Keyframes
   live in the v26 ANIM LAYER fence. transform/opacity/filter ONLY; dragonFly()
   early-returns under reduced motion and the global rule also blanks these. */
.bfm-dragon { position: fixed; left: -240px; animation: v26-dragonfly 3.4s cubic-bezier(.37,.01,.4,1) forwards; filter: drop-shadow(0 6px 10px rgba(0,0,0,.32)); }
.bfm-dragon .dwing { animation: v26-dwingflap .34s cubic-bezier(.45,0,.55,1) infinite alternate; transform-origin: 90px 50px; transform-box: view-box; }
.bfm-dragon .dwing-far { animation-delay: .07s; transform-origin: 90px 50px; }
.bfm-dragon .dflame { animation: v26-dflame .22s ease-in-out infinite alternate; transform-origin: 210px 47px; transform-box: view-box; }
.bfm-dragon .dflame-out { transform-origin: 210px 47px; transform-box: view-box; }
.bfm-dragon-inner { display: inline-block; transform-origin: center; }
@media (min-width: 700px) {
  .bfm-dragon .dflame-out { animation: v26-dflame-out .31s ease-in-out infinite alternate; }
  .bfm-dragon-inner { animation: v26-dbob .68s ease-in-out infinite alternate; }
}

/* roaming agent */
.bfm-agent { position: fixed; z-index: 66; pointer-events: none; transition: left .8s cubic-bezier(.45,.05,.35,1), top .8s cubic-bezier(.45,.05,.35,1); filter: drop-shadow(0 4px 6px rgba(26,33,41,.35)); }
.bfm-wizwrap.away .wiz { opacity: .18; }

/* dock */
.bfm-dock { position: fixed; left: 0; right: 0; bottom: 0; z-index: 30; display: flex; align-items: flex-end; gap: 6px; padding: 0 16px 12px; max-width: 980px; margin: 0 auto; pointer-events: none; }
.bfm-dock > * { pointer-events: auto; }
.bfm-wizwrap { position: relative; flex-shrink: 0; filter: drop-shadow(0 3px 4px rgba(26,33,41,.25)); cursor: pointer; }
.bfm-spark { position: absolute; color: ${WIZ}; font-size: 14px; animation: sparkfloat 1.4s ease-in-out infinite; pointer-events: none; }
.bfm-spark.s1 { top: -4px; left: 10px; animation-delay: 0s; }
.bfm-spark.s2 { top: 14px; right: -6px; animation-delay: .45s; }
.bfm-spark.s3 { top: -12px; right: 22px; animation-delay: .9s; }
@keyframes sparkfloat { 0%, 100% { opacity: 0; transform: translateY(4px) scale(.7); } 50% { opacity: 1; transform: translateY(-6px) scale(1.15); } }
.bfm-dockmain { flex: 1; display: flex; flex-direction: column; gap: 7px; }
.bfm-dockrow { display: flex; gap: 7px; background: #fff; border: 1px solid ${LINE}; border-radius: 13px; padding: 9px; box-shadow: 0 4px 16px rgba(26,33,41,.14); }
.bfm-dockinput { flex: 1; border: none; font-size: 15px; font-family: inherit; padding: 6px 8px; background: transparent; color: ${INK}; min-width: 0; }
.bfm-dockinput:focus { outline: none; }
.bfm-mic { border: 1px solid ${LINE}; background: #fff; border-radius: 9px; padding: 6px 10px; font-size: 15px; }
.bfm-mic.live { background: ${SIGNAL}; border-color: ${SIGNAL}; animation: micpulse 1s infinite alternate; }
@keyframes micpulse { from { box-shadow: 0 0 0 0 rgba(214,69,22,.5); } to { box-shadow: 0 0 0 8px rgba(214,69,22,0); } }

/* cauldron */
.bfm-cauldwrap { border: none; background: transparent; display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 0 0 2px; flex-shrink: 0; }
.bfm-cauldwrap.gulp svg { animation: cauldgulp .65s ease; }
@keyframes cauldgulp { 0% { transform: scale(1); } 35% { transform: scale(1.18) rotate(-3deg); } 70% { transform: scale(.96); } 100% { transform: scale(1); } }
.bfm-cauldlbl { font-family: ui-monospace, monospace; font-size: 10px; font-weight: 700; letter-spacing: .06em; }
.cswirl { animation: cswirlspin linear infinite; transform-origin: 45px 38px; transform-box: view-box; }
@keyframes cswirlspin { from { transform: rotate(0); } to { transform: rotate(360deg); } }
.cfire { animation: cfireflick .5s ease-in-out infinite alternate; transform-origin: 45px 86px; transform-box: view-box; }
@keyframes cfireflick { from { transform: scaleY(.85); } to { transform: scaleY(1.12); } }
.cb { animation: cbubble 2.4s ease-in infinite; }
.cb.b2 { animation-delay: .8s; } .cb.b3 { animation-delay: 1.5s; }
@keyframes cbubble { 0% { opacity: 0; transform: translateY(4px) scale(.6); } 25% { opacity: .9; } 60% { opacity: .7; transform: translateY(-7px) scale(1); } 100% { opacity: 0; transform: translateY(-12px) scale(.5); } }

/* clarify / chips / bubble */
.bfm-clarify { background: #fff; border: 1.5px solid ${WIZ}; border-radius: 13px; padding: 11px 13px; box-shadow: 0 4px 16px rgba(91,63,168,.18); }
.bfm-clarifyq { font-weight: 600; font-size: 14.5px; display: block; margin-bottom: 8px; }
.bfm-clarifyopts { display: flex; gap: 6px; flex-wrap: wrap; }
.bfm-optchip { border: 1.5px solid ${WIZ}; color: ${WIZ}; background: #F6F3FB; border-radius: 999px; padding: 6px 13px; font-size: 13.5px; font-weight: 600; }
.bfm-optchip:hover { background: ${WIZ}; color: #fff; }
.bfm-optchip.cancel { border-color: ${LINE}; color: #8B948E; background: transparent; }
.bfm-optchip.war { border-color: #5A6A7E; color: #C8D4E0; background: rgba(255,255,255,.05); padding: 4px 11px; font-size: 12.5px; }
.bfm-optchip.war:hover { background: #D9B36A; border-color: #D9B36A; color: #1A2129; }
.bfm-optchip.war.danger:hover { background: ${SIGNAL}; border-color: ${SIGNAL}; color: #fff; }
.bfm-optchip.war.idea { border-color: #9B6BE8; color: #C9B3F2; }
.bfm-bubble { position: absolute; bottom: 100%; left: 8px; margin-bottom: 8px; background: ${INK}; color: #fff; font-size: 13.5px; font-weight: 500; line-height: 1.4; border-radius: 11px; padding: 10px 13px; width: max-content; max-width: 300px; animation: bubblein .22s ease; z-index: 46; display: flex; align-items: flex-start; gap: 8px; pointer-events: none; box-shadow: 0 6px 22px rgba(0,0,0,.28); }
.bfm-bubble span { pointer-events: auto; }
.bfm-bubblex { background: transparent; border: none; color: #9AA39D; font-size: 11px; padding: 1px 2px; flex-shrink: 0; pointer-events: auto; cursor: pointer; }
.bfm-bubblex:hover { color: #fff; }
.bfm-bubble::after { content: ''; position: absolute; top: 100%; left: 26px; border: 7px solid transparent; border-top-color: ${INK}; }
@keyframes bubblein { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
.bfm-viewwrap { display: flex; flex-direction: column; gap: 15px; animation: v26-viewin .42s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
@keyframes viewin { from { opacity: 0; transform: translateY(14px); filter: blur(4px); } to { opacity: 1; transform: translateY(0); filter: blur(0); } }
.bfm-focuspanels { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); width: min(560px, 92vw); z-index: 48; display: flex; flex-direction: column; gap: 7px; }

/* FOCUS */
.bfm-focus { position: fixed; inset: 0; z-index: 44; background: radial-gradient(120% 100% at 50% 0%, #232E3A 0%, #141B22 55%, #0E1318 100%); color: #fff; display: flex; flex-direction: column; align-items: center; padding: 26px 22px; overflow-y: auto; animation: focusin .35s ease; }
@keyframes focusin { from { opacity: 0; } to { opacity: 1; } }
.bfm-focustop { width: 100%; max-width: 860px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.bfm-focustimer { font-family: ui-monospace, monospace; font-size: 22px; font-weight: 700; color: #FFC65A; letter-spacing: .08em; }
.bfm-ghost.focusghost { border-color: #3A4654; color: #ADB8B2; }
.bfm-ghost.focusghost:hover { background: #232E3A; }
.bfm-focuspick { margin: auto; width: 100%; max-width: 620px; text-align: center; }
.bfm-focusq { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: 38px; letter-spacing: .08em; margin-bottom: 22px; }
.bfm-focuscands { display: flex; flex-direction: column; gap: 10px; }
.bfm-focuscand { position: relative; background: rgba(255,255,255,.05); border: 1.5px solid #3A4654; border-radius: 13px; padding: 15px 18px; text-align: left; color: #fff; display: flex; flex-direction: column; gap: 5px; transition: border-color .15s, transform .15s; }
.bfm-focuscand:hover { border-color: ${WIZ}; transform: translateY(-2px); box-shadow: 0 6px 18px rgba(91,63,168,.3); }
.bfm-focuscand:first-child { border-color: #FFC65A; }
.bfm-wizpick { position: absolute; top: -9px; right: 14px; background: #FFC65A; color: #1A2129; font-family: ui-monospace, monospace; font-size: 9.5px; font-weight: 700; letter-spacing: .1em; border-radius: 4px; padding: 2px 7px; }
.bfm-focuscandtitle { font-size: 17px; font-weight: 600; }
.bfm-focuscandmeta { font-size: 12.5px; color: #ADB8B2; display: flex; align-items: center; gap: 7px; }
.bfm-focusmain { margin: auto; text-align: center; max-width: 780px; width: 100%; }
.bfm-focuseyebrow { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: 16px; letter-spacing: .18em; margin-bottom: 14px; }
.bfm-focustitle { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: 52px; line-height: 1.06; letter-spacing: .02em; margin-bottom: 14px; border-radius: 12px; padding: 6px 10px; }
.bfm-focustitle.burning { animation: rowburn .55s ease forwards; }
.bfm-focusnotes { color: #ADB8B2; font-size: 15.5px; max-width: 560px; margin: 0 auto 22px; }
.bfm-focusbtns { display: flex; gap: 12px; justify-content: center; margin-bottom: 16px; }
.bfm-btn.focusslay { background: ${SIGNAL}; font-size: 17px; padding: 12px 30px; border-radius: 11px; letter-spacing: .06em; box-shadow: 0 4px 18px rgba(214,69,22,.45); }
.bfm-btn.focusslay:hover { transform: translateY(-1px); }
.bfm-focusmomentum { font-family: ui-monospace, monospace; font-size: 12.5px; letter-spacing: .08em; }
/* focus-notepad: per-task scratchpad on the dark focus overlay. Note travels with
   item.focusNote and auto-persists via the debounced items save (no new key). */
.bfm-focuspad { max-width: 560px; margin: 0 auto 18px; text-align: left; }
.bfm-focuspadlbl { display: block; font-family: ui-monospace, monospace; font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: #8B948E; margin-bottom: 6px; }
.bfm-textarea.bfm-focusnote { background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.14); color: #E8ECEA; min-height: 84px; font-size: 14.5px; line-height: 1.5; }
.bfm-textarea.bfm-focusnote::placeholder { color: #6E776F; }
.bfm-textarea.bfm-focusnote:focus { outline: none; border-color: rgba(183,156,232,.55); background: rgba(255,255,255,.09); }
.bfm-focuswiz { position: fixed; left: 22px; bottom: 16px; filter: drop-shadow(0 3px 6px rgba(0,0,0,.5)); cursor: pointer; }
.bfm-embers { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.bfm-embers span { position: absolute; bottom: -12px; width: 5px; height: 5px; border-radius: 50%; background: #FF8C2B; opacity: 0; animation: emberrise 7s linear infinite; box-shadow: 0 0 8px 2px rgba(255,140,43,.5); }
.bfm-embers span:nth-child(1) { left: 8%; } .bfm-embers span:nth-child(2) { left: 21%; animation-delay: 2.3s; animation-duration: 8.5s; }
.bfm-embers span:nth-child(3) { left: 34%; animation-delay: 4.6s; } .bfm-embers span:nth-child(4) { left: 47%; animation-delay: 1.4s; animation-duration: 9s; }
.bfm-embers span:nth-child(5) { left: 58%; animation-delay: 3.7s; } .bfm-embers span:nth-child(6) { left: 69%; animation-delay: 5.8s; animation-duration: 7.6s; }
.bfm-embers span:nth-child(7) { left: 80%; animation-delay: .9s; } .bfm-embers span:nth-child(8) { left: 89%; animation-delay: 3.1s; animation-duration: 8.2s; }
.bfm-embers span:nth-child(9) { left: 95%; animation-delay: 5.2s; }
@keyframes emberrise { 0% { transform: translateY(0) translateX(0) scale(1); opacity: 0; } 8% { opacity: .85; } 60% { opacity: .5; transform: translateY(-58vh) translateX(14px) scale(.8); } 100% { transform: translateY(-96vh) translateX(-10px) scale(.4); opacity: 0; } }

/* WAR ROOM */
.bfm-war { position: fixed; inset: 0; z-index: 44; background: radial-gradient(130% 110% at 50% 0%, #2A2418 0%, #1A1610 55%, #100D08 100%); color: #E8ECF1; display: flex; flex-direction: column; align-items: center; padding: 22px; overflow-y: auto; animation: focusin .35s ease; }
.bfm-wargrid { position: absolute; inset: 0; background-image: linear-gradient(rgba(217,179,106,.06) 1px, transparent 1px), linear-gradient(90deg, rgba(217,179,106,.06) 1px, transparent 1px); background-size: 46px 46px; pointer-events: none; }
.bfm-wartop { width: 100%; max-width: 880px; display: flex; align-items: center; justify-content: space-between; gap: 12px; position: relative; }
.bfm-warpanel { width: 100%; max-width: 880px; background: rgba(255,255,255,.045); border: 1.5px solid #4A4234; border-radius: 16px; padding: 20px 22px; margin: 16px 0; position: relative; box-shadow: 0 8px 30px rgba(0,0,0,.4); animation: warpage .5s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); transform-origin: left center; }
@keyframes warpage { from { opacity: 0; transform: perspective(900px) rotateY(6deg) translateX(30px); } to { opacity: 1; transform: none; } }
/* war-council-transition: directional 'march-in'. The panel is re-keyed by warFront.id,
   so the dir-next/dir-prev class (set from warNavDir in warGo) replays the matching
   slide on every Proceed/Prev — Proceed marches in from the right, Prev from the left.
   transform/opacity only; the global reduced-motion rule (4076) strips it (panel just
   appears). Keyframes live in the v26 ANIM LAYER fence. */
.bfm-warpanel.dir-next { animation: v26-warslide-next .45s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
.bfm-warpanel.dir-prev { animation: v26-warslide-prev .45s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
.bfm-warhead { display: flex; align-items: center; gap: 14px; margin-bottom: 12px; }
.bfm-wartitle { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: 34px; letter-spacing: .06em; line-height: 1; }
.bfm-warsub { font-size: 12.5px; color: #B5A98E; margin-top: 3px; letter-spacing: .04em; }
.bfm-warblocks { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 11px; }
.bfm-warblock { background: rgba(0,0,0,.25); border: 1px solid #3D3829; border-radius: 11px; padding: 11px 13px; }
.bfm-warlbl { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: 13px; letter-spacing: .18em; color: #D9B36A; margin-bottom: 6px; }
.bfm-warval { font-size: 14.5px; line-height: 1.4; cursor: default; }
.bfm-warchips { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 8px; }
.bfm-warlist { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; }
.bfm-warrow { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 9px; background: rgba(255,255,255,.03); border: 1px solid transparent; }
.bfm-warrow:hover { border-color: #3D3829; }
.bfm-warrow.burning { animation: rowburn .55s ease forwards; }
.bfm-warrow .bfm-warchips { margin-top: 0; margin-left: auto; flex-wrap: nowrap; }
.bfm-warrowtitle { font-size: 14.5px; font-weight: 500; }
.bfm-warrowmeta { font-family: ui-monospace, monospace; font-size: 11px; color: #B5A98E; white-space: nowrap; }
.bfm-waradd { display: flex; gap: 7px; margin-top: 12px; flex-wrap: wrap; }
.bfm-waradd .bfm-input { flex: 1; min-width: 180px; }
.bfm-warnav { display: flex; justify-content: space-between; align-items: center; margin-top: 18px; gap: 10px; }
.bfm-warfoot { width: 100%; max-width: 880px; display: flex; align-items: flex-end; gap: 8px; position: relative; padding-bottom: 6px; }
.bfm-focuswizinline { position: relative; flex-shrink: 0; cursor: pointer; filter: drop-shadow(0 3px 6px rgba(0,0,0,.5)); }

/* RECOVERY */
.bfm-recovery { position: fixed; inset: 0; z-index: 46; background: linear-gradient(180deg, #2B3642 0%, #1C242D 60%, #141A21 100%); color: #E8ECF1; display: flex; flex-direction: column; align-items: center; padding: 24px; overflow-y: auto; animation: focusin .4s ease; }
.bfm-fog { position: absolute; border-radius: 50%; filter: blur(46px); background: rgba(190,205,220,.13); pointer-events: none; }
.bfm-fog.f1 { width: 60vw; height: 38vh; top: 6%; left: -12%; animation: fogdrift 16s ease-in-out infinite alternate; }
.bfm-fog.f2 { width: 52vw; height: 34vh; top: 42%; right: -14%; animation: fogdrift 19s ease-in-out infinite alternate-reverse; }
.bfm-fog.f3 { width: 70vw; height: 30vh; bottom: -8%; left: 12%; animation: fogdrift 22s ease-in-out infinite alternate; }
@keyframes fogdrift { from { transform: translateX(0) translateY(0); } to { transform: translateX(60px) translateY(-24px); } }
.bfm-rectop { width: 100%; max-width: 760px; display: flex; align-items: center; justify-content: space-between; position: relative; }
.bfm-recwiz { position: relative; margin: 14px 0 4px; cursor: pointer; filter: drop-shadow(0 4px 8px rgba(0,0,0,.5)); }
.bfm-recmain { width: 100%; max-width: 700px; position: relative; text-align: center; }
.bfm-recline { font-family: 'Barlow Condensed', sans-serif; font-weight: 600; font-size: 24px; letter-spacing: .04em; color: #C8D4E0; margin-bottom: 20px; }
.bfm-reccards { display: flex; flex-direction: column; gap: 11px; text-align: left; }
.bfm-reccard { background: rgba(255,255,255,.06); border: 1.5px solid #3E4C5C; border-radius: 13px; padding: 14px 17px; display: flex; flex-direction: column; gap: 5px; animation: recin .5s ease backwards; }
.bfm-reccard:nth-child(1) { animation-delay: .15s; } .bfm-reccard:nth-child(2) { animation-delay: .35s; } .bfm-reccard:nth-child(3) { animation-delay: .55s; }
@keyframes recin { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
.bfm-reccard.burning { animation: rowburn .55s ease forwards; }
.bfm-reccard.done { opacity: .55; }
.bfm-recwhy { font-family: ui-monospace, monospace; font-size: 11px; letter-spacing: .08em; color: #9FB6CC; font-weight: 700; }
.bfm-rectitle { font-size: 18px; font-weight: 600; color: #fff; }
.bfm-recmeta { font-size: 12.5px; color: #8FA0B0; }
.bfm-recactions { margin-top: 20px; display: flex; flex-direction: column; align-items: center; gap: 8px; position: relative; }
.bfm-recnote { font-size: 12px; color: #7C8DA0; }

/* wizard moods */
.wiz { animation: wizfloat 3.2s ease-in-out infinite alternate; transform-origin: 70px 140px; }
@keyframes wizfloat { from { transform: translateY(0) rotate(-1deg); } to { transform: translateY(-6px) rotate(1.3deg); } }
.wiz .eye { animation: wizblink 5.5s infinite; transform-origin: center; transform-box: fill-box; }
@keyframes wizblink { 0%, 93% { transform: scaleY(1); } 95% { transform: scaleY(0.08); } 97%, 100% { transform: scaleY(1); } }
.wiz .fire { animation: fireflick .45s ease-in-out infinite alternate; transform-origin: 115px 44px; transform-box: view-box; }
@keyframes fireflick { from { transform: scale(0.92); } to { transform: scale(1.1); } }
.wiz .burst { opacity: 0; }
.wiz .brow { transition: transform .25s; transform-box: fill-box; transform-origin: center; }
.wiz.angry .brow.bl { transform: rotate(22deg) translateY(2px); }
.wiz.angry .brow.br { transform: rotate(-22deg) translateY(2px); }
.wiz.angry .fire { animation-duration: .22s; }
.wiz.think { animation: wizthink 1.1s ease-in-out infinite alternate; }
@keyframes wizthink { from { transform: translateY(0) rotate(-1.5deg); } to { transform: translateY(-3px) rotate(1.5deg); } }
.wiz.think .orb { animation: orbpulse .8s infinite alternate; transform-box: fill-box; transform-origin: center; }
@keyframes orbpulse { from { opacity: .6; transform: scale(1); } to { opacity: 1; transform: scale(1.35); } }
.wiz.cast { animation: wizcast .55s ease; }
@keyframes wizcast { 0% { transform: rotate(0); } 35% { transform: rotate(-7deg) translateX(-3px); } 70% { transform: rotate(4deg) translateX(2px); } 100% { transform: rotate(0); } }
.wiz.cast .fire { animation: castfire .55s ease; }
@keyframes castfire { 0% { transform: scale(1); } 40% { transform: scale(1.7); } 100% { transform: scale(1); } }
.wiz.guard { animation: wizguard .7s ease; }
@keyframes wizguard { 0% { transform: translateX(0); } 25% { transform: translateX(-7px) rotate(-4deg); } 55% { transform: translateX(3px) rotate(2deg); } 100% { transform: translateX(0); } }
.wiz.guard .orb { animation: orbpulse .3s 2 alternate; transform-box: fill-box; transform-origin: center; }
.wiz.dance { animation: wizdance 2.5s ease-in-out; }
@keyframes wizdance {
  0% { transform: translateY(0) rotate(0); } 12% { transform: translateY(-12px) rotate(-9deg); }
  24% { transform: translateY(0) rotate(0); } 36% { transform: translateY(-12px) rotate(9deg); }
  48% { transform: translateY(0) rotate(0); } 62% { transform: translateY(-16px) rotate(180deg); }
  76% { transform: translateY(-4px) rotate(360deg); } 88% { transform: translateY(-8px) rotate(354deg); }
  100% { transform: translateY(0) rotate(360deg); }
}
.wiz.dance .fire { animation: fireflick .18s ease-in-out infinite alternate; }
.wiz.celebrate { animation: wizjump .9s ease; }
@keyframes wizjump { 0% { transform: translateY(0); } 30% { transform: translateY(-16px) rotate(-5deg); } 55% { transform: translateY(0) rotate(2deg); } 75% { transform: translateY(-6px); } 100% { transform: translateY(0); } }
.wiz.celebrate .burst { animation: burst .8s ease-out; }
@keyframes burst { 0% { opacity: .9; transform: scale(1); } 100% { opacity: 0; transform: scale(2.6); } }
/* S11: low-amplitude micro-moods — 'pleased' (calm single nod + orb brighten) for quiet wins/knight-reports;
   'concern' (small backward lean + inner brow-raise + staff-orb dip) for the stall/stale honest-coach line.
   Both transform/opacity/filter only, finite (flashed via flashMood), resting at the visible end-frame so
   reduced-motion + harness see only the static wizard. Consume the S7 'snap' pop ease for the settle. */
.wiz.pleased { animation: v26-wiz-pleased .7s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)); }
@keyframes v26-wiz-pleased { 0% { transform: translateY(0) rotate(0); } 40% { transform: translateY(3px) rotate(1deg); } 70% { transform: translateY(-1px) rotate(-.5deg); } 100% { transform: translateY(0) rotate(0); } }
.wiz.pleased .orb { animation: v26-wiz-orb .7s ease-out; transform-box: fill-box; transform-origin: center; }
@keyframes v26-wiz-orb { 0% { filter: none; transform: scale(1); } 45% { filter: drop-shadow(0 0 7px rgba(159,216,255,.95)); transform: scale(1.18); } 100% { filter: none; transform: scale(1); } }
.wiz.concern { animation: v26-wiz-concern .9s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
@keyframes v26-wiz-concern { 0% { transform: translateX(0) rotate(0); } 35% { transform: translateX(-3px) rotate(-2.5deg); } 70% { transform: translateX(-2px) rotate(-1.5deg); } 100% { transform: translateX(0) rotate(0); } }
.wiz.concern .brow.bl { transform: rotate(-9deg) translateY(-2px); }
.wiz.concern .brow.br { transform: rotate(9deg) translateY(-2px); }
.wiz.concern .orb { animation: v26-wiz-dip .9s ease-in-out; transform-box: fill-box; transform-origin: center; }
@keyframes v26-wiz-dip { 0% { transform: translateY(0); opacity: 1; } 50% { transform: translateY(3px); opacity: .7; } 100% { transform: translateY(0); opacity: 1; } }

.bfm-logbtn { position: absolute; top: -4px; right: -10px; border: 1px solid ${LINE}; background: #fff; border-radius: 50%; width: 27px; height: 27px; font-size: 13px; padding: 0; box-shadow: 0 1px 3px rgba(26,33,41,.15); z-index: 6; }
.bfm-logbtn:hover { background: ${FIELD}; }
.bfm-logpanel { position: absolute; bottom: 108%; left: 0; width: 300px; background: #fff; border: 1px solid ${LINE}; border-radius: 12px; padding: 10px 13px; box-shadow: 0 8px 24px rgba(26,33,41,.18); z-index: 8; max-height: 250px; overflow-y: auto; cursor: default; }
.bfm-loghead { font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: 12.5px; letter-spacing: .16em; color: #8B948E; margin-bottom: 6px; display: flex; align-items: center; justify-content: space-between; }
.bfm-logx { color: #8B948E; font-size: 12px; }
.bfm-logx:hover { color: ${INK}; }
.bfm-logline { font-size: 13px; padding: 5px 0; border-bottom: 1px solid #EFF2EE; line-height: 1.35; display: flex; gap: 7px; align-items: flex-start; }
.bfm-logrole { flex-shrink: 0; font-size: 10px; font-weight: 700; letter-spacing: .04em; line-height: 1.7; min-width: 26px; text-align: center; border-radius: 6px; padding: 0 4px; }
.bfm-logline.role-user .bfm-logrole { background: ${FIELD}; color: #6B7570; }
.bfm-logline.role-wizard .bfm-logrole { background: transparent; }
.bfm-logline.role-user .bfm-logtext { color: #4A554F; }
.bfm-logtext { flex: 1; }
.bfm-logline:last-child { border-bottom: none; }

.bfm-gcalbar { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #6B7470; font-family: ui-monospace, monospace; margin-bottom: 10px; flex-wrap: wrap; }
.bfm-gcaldot { width: 9px; height: 9px; border-radius: 50%; background: #4285F4; flex-shrink: 0; }
.bfm-grow { display: flex; align-items: center; gap: 9px; padding: 8px 4px; border-bottom: 1px solid #EFF2EE; flex-wrap: wrap; }
.bfm-grow:last-child { border-bottom: none; }
.bfm-gtag { font-family: ui-monospace, monospace; font-size: 10.5px; font-weight: 700; background: #4285F4; color: #fff; border-radius: 4px; padding: 2px 6px; }
.bfm-growtitle { font-weight: 500; font-size: 15px; flex: 1; min-width: 140px; }
.bfm-growmeta { font-family: ui-monospace, monospace; font-size: 11.5px; color: #6B7470; }

/* upgraded wizard micro-motion */
.wiz .wshadow { animation: wshadow 3.2s ease-in-out infinite alternate; transform-origin: 70px 145px; transform-box: view-box; }
@keyframes wshadow { from { transform: scaleX(1); opacity: .3; } to { transform: scaleX(.78); opacity: .18; } }
.wiz .aura { animation: auraspin 14s linear infinite; transform-origin: 70px 96px; transform-box: view-box; }
.wiz.think .aura, .wiz.cast .aura { animation-duration: 3.5s; opacity: .7; }
@keyframes auraspin { from { transform: rotate(0); } to { transform: rotate(360deg); } }
.wiz .hem { animation: hemsway 2.7s ease-in-out infinite alternate; transform-origin: 70px 105px; transform-box: view-box; }
@keyframes hemsway { from { transform: skewX(2.5deg); } to { transform: skewX(-2.5deg); } }
.wiz .robestar { animation: twinkle 2.3s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
.wiz .robestar.s2 { animation-delay: .7s; } .wiz .robestar.s3 { animation-delay: 1.4s; }
.wiz .hatstar { animation: twinkle 1.9s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
@keyframes twinkle { 0%, 100% { opacity: .45; transform: scale(.85); } 50% { opacity: 1; transform: scale(1.18); } }
.wiz .fl1 { animation: flame1 .55s ease-in-out infinite alternate; transform-origin: 115px 50px; transform-box: view-box; }
.wiz .fl2 { animation: flame1 .38s ease-in-out infinite alternate-reverse; transform-origin: 115px 50px; transform-box: view-box; }
@keyframes flame1 { from { transform: scaleY(.88) scaleX(1.04) rotate(-2deg); } to { transform: scaleY(1.12) scaleX(.96) rotate(2deg); } }
.wiz .femb { animation: fember 1.7s ease-in infinite; transform-box: fill-box; transform-origin: center; }
.wiz .femb.e2 { animation-delay: .55s; } .wiz .femb.e3 { animation-delay: 1.1s; }
@keyframes fember { 0% { opacity: 0; transform: translateY(2px) scale(.6); } 18% { opacity: .95; } 100% { opacity: 0; transform: translateY(-24px) translateX(3px) scale(.25); } }
.wiz .orbswirl { animation: orbswirlspin 3.2s linear infinite; transform-origin: 20.5px 35px; transform-box: view-box; }
@keyframes orbswirlspin { from { transform: rotate(0); } to { transform: rotate(360deg); } }
.wiz.angry .pupil { fill: #D64516; }
.wiz.angry .aura { stroke: #FF8C2B; opacity: .55; animation-duration: 6s; }
.wiz.celebrate .robestar, .wiz.celebrate .hatstar { animation-duration: .5s; }
.wiz.dance .hem { animation-duration: .8s; }

/* v25 victory */
.bfm-victory { position: absolute; left: 0; top: 0; transform: translate(-50%, -50%); width: 0; height: 0; }
.bfm-victory b { position: absolute; left: -11px; top: -11px; width: 22px; height: 22px; border-radius: 50%; background: radial-gradient(circle, #6FE3A8, #2FA567); color: #fff; font: 800 14px/22px Barlow, sans-serif; text-align: center; box-shadow: 0 0 14px rgba(80,210,140,.8); animation: v26-vchk .6s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.4)); }
@keyframes vchk { 0% { transform: scale(0) rotate(-30deg); opacity: 0; } 50% { transform: scale(1.25) rotate(6deg); opacity: 1; } 100% { transform: scale(1); opacity: 1; } }
.bfm-victory i { position: absolute; left: 0; top: 0; width: 5px; height: 5px; margin: -2.5px; border-radius: 50%; background: radial-gradient(circle, #FFE9A8, #FFC23C); box-shadow: 0 0 6px rgba(255,200,80,.9); animation: vspark .85s ease-out forwards; transform: rotate(var(--a)) translateX(0); opacity: 0; }
@keyframes vspark { 0% { opacity: 1; transform: rotate(var(--a)) translateX(2px) scale(1); } 100% { opacity: 0; transform: rotate(var(--a)) translateX(40px) scale(.3); } }

/* v23 onboarding */
.bfm-onboard { position: fixed; inset: 0; z-index: 90; display: flex; align-items: center; justify-content: center; padding: 20px; overflow: auto; background: radial-gradient(ellipse at 50% 0%, #2A2440, #14101F 70%); }
.bfm-ob-sky { position: absolute; inset: 0; background: radial-gradient(2px 2px at 20% 30%, rgba(255,255,255,.5), transparent), radial-gradient(2px 2px at 70% 20%, rgba(200,180,255,.5), transparent), radial-gradient(1.5px 1.5px at 40% 60%, rgba(255,255,255,.4), transparent), radial-gradient(1.5px 1.5px at 85% 50%, rgba(180,200,255,.4), transparent), radial-gradient(2px 2px at 55% 80%, rgba(255,255,255,.35), transparent); animation: obtwinkle 4s ease-in-out infinite; pointer-events: none; }
@keyframes obtwinkle { 0%, 100% { opacity: .5; } 50% { opacity: 1; } }
.bfm-ob-card { position: relative; width: min(560px, 94vw); background: linear-gradient(#FCFAF4, #F4EFE2); border: 2px solid #D9B36A; border-radius: 20px; padding: 26px 26px 22px; box-shadow: 0 24px 70px rgba(0,0,0,.55); animation: obrise .5s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.2)); }
@keyframes obrise { from { opacity: 0; transform: translateY(24px) scale(.96); } to { opacity: 1; transform: translateY(0) scale(1); } }
.bfm-ob-wiz { display: flex; justify-content: center; margin-top: -64px; margin-bottom: 4px; filter: drop-shadow(0 10px 18px rgba(80,50,140,.4)); }
.bfm-ob-dots { display: flex; gap: 6px; justify-content: center; margin: 6px 0 14px; }
.bfm-ob-dots span { width: 7px; height: 7px; border-radius: 50%; background: #DDD3BE; transition: all .3s; }
.bfm-ob-dots span.on { background: #C2563B; transform: scale(1.35); }
.bfm-ob-dots span.done { background: #5B8C5A; }
/* (16) Onboarding step body — keyed on cur.key so each step REMOUNTS and slides in from the right
   ("the next step arrives"), instead of the old hard-cut. obfade kept as a back-compat alias. S7 glide. */
.bfm-ob-body { text-align: center; animation: v26-ob-step var(--bfm-dur-beat, .4s) var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
@keyframes v26-ob-step { from { opacity: 0; transform: translateX(22px); } to { opacity: 1; transform: translateX(0); } }
@keyframes obfade { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
.bfm-ob-body h2 { font-size: 23px; margin: 0 0 8px; color: #2A2218; line-height: 1.25; }
.bfm-ob-body p { font-size: 14.5px; color: #6A6152; line-height: 1.55; margin: 0 0 16px; }
.bfm-ob-opt, .bfm-ob-note { font-size: 12px; color: #9A8B68; }
.bfm-ob-opt { background: #EEE6D2; border-radius: 20px; padding: 2px 9px; vertical-align: middle; font-weight: 600; }
.bfm-ob-note { margin-top: 8px; } .bfm-ob-note.err { color: #C0492E; }
.bfm-ob-text { width: 100%; border: 1.5px solid #D9CDB0; border-radius: 12px; padding: 12px 14px; font-size: 15px; font-family: inherit; resize: vertical; background: #FFF; color: #2A2218; }
.bfm-ob-text:focus { outline: none; border-color: #C2563B; }
.bfm-ob-actions { display: flex; gap: 10px; justify-content: center; margin-top: 18px; flex-wrap: wrap; }
.bfm-btn.big { padding: 13px 22px; font-size: 16px; }
.bfm-ob-forging { padding: 14px 0; }
.bfm-ob-rune { width: 72px; height: 72px; margin: 0 auto 14px; border-radius: 50%; border: 3px solid #D9B36A; border-top-color: transparent; border-right-color: #C2563B; animation: obspin 1s linear infinite; box-shadow: 0 0 24px rgba(217,179,106,.6); }
@keyframes obspin { to { transform: rotate(360deg); } }
@media (max-width: 640px) { .bfm-ob-card { padding: 20px 16px 16px; } .bfm-ob-body h2 { font-size: 20px; } }

/* v22 graphics */
.bfm-wizwrap2 { position: relative; display: inline-block; animation: wizfloat 3.8s ease-in-out infinite; transform-origin: bottom center; }
@keyframes wizfloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
.bfm-wizaura { position: absolute; left: 50%; top: 52%; width: 130%; height: 130%; transform: translate(-50%, -50%); border-radius: 50%; background: radial-gradient(circle, rgba(123,97,214,.22), transparent 68%); animation: wizaurapulse 3.2s ease-in-out infinite; pointer-events: none; z-index: -1; }
@keyframes wizaurapulse { 0%, 100% { opacity: .5; transform: translate(-50%, -50%) scale(0.96); } 50% { opacity: .9; transform: translate(-50%, -50%) scale(1.06); } }
.bfm-wizspark { position: absolute; width: 4px; height: 4px; border-radius: 50%; background: radial-gradient(circle, #EAD9FF, #9C7BE6); box-shadow: 0 0 6px rgba(180,150,255,.9); pointer-events: none; opacity: 0; }
.bfm-wizspark.s1 { left: 16%; top: 30%; animation: wizspark 3.4s ease-in-out infinite; }
.bfm-wizspark.s2 { left: 78%; top: 24%; animation: wizspark 3.4s ease-in-out .9s infinite; }
.bfm-wizspark.s3 { left: 64%; top: 58%; animation: wizspark 3.4s ease-in-out 1.8s infinite; }
@keyframes wizspark { 0% { opacity: 0; transform: translateY(4px) scale(0.6); } 40% { opacity: 1; transform: translateY(-6px) scale(1); } 80%, 100% { opacity: 0; transform: translateY(-14px) scale(0.5); } }
.wiz.cast .bfm-wizorb, .wiz .worb { animation: orbpulse 1.8s ease-in-out infinite; }
@keyframes orbpulse { 0%, 100% { filter: drop-shadow(0 0 2px rgba(120,200,255,.6)); } 50% { filter: drop-shadow(0 0 8px rgba(120,200,255,1)); } }
.knight .kgleam { animation: kgleamsweep 4.5s ease-in-out infinite; opacity: 0; }
@keyframes kgleamsweep { 0%, 70%, 100% { opacity: 0; transform: translateY(0); } 78% { opacity: .85; } 85% { opacity: .85; transform: translateY(11px); } 92% { opacity: 0; transform: translateY(13px); } }
.knight .ftip { animation: ftiptwinkle 2.6s ease-in-out infinite; }
@keyframes ftiptwinkle { 0%, 100% { opacity: .4; r: 1.2px; } 50% { opacity: 1; r: 1.8px; } }

/* v15 */
.bfm-creaturebubble svg { vertical-align: -3px; margin-right: 3px; }

/* v14 — v24 cinematic council */
.bfm-councilscene { position: fixed; inset: 0; z-index: 80; background: linear-gradient(#160F0A, #0A0705); display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 10px; cursor: pointer; animation: csfade .6s ease; padding: 70px 0 78px; overflow: hidden; }
@keyframes csfade { from { opacity: 0; } to { opacity: 1; } }
.bfm-cs-wall { position: absolute; inset: 0; background: radial-gradient(ellipse at 50% 118%, rgba(255,150,50,.20), transparent 58%), repeating-linear-gradient(0deg, rgba(0,0,0,.16) 0 1px, transparent 1px 30px), repeating-linear-gradient(90deg, rgba(0,0,0,.22) 0 2px, transparent 2px 52px), linear-gradient(#2B2118 0%, #1A130C 60%, #0E0A06 100%); }
.bfm-cs-vault { position: absolute; top: 0; left: 0; right: 0; height: 130px; background: radial-gradient(120% 130px at 50% 0%, rgba(70,52,32,.9), rgba(20,14,8,0) 72%); clip-path: polygon(0 0,100% 0,100% 55%,82% 100%,68% 60%,50% 100%,32% 60%,18% 100%,0 55%); opacity: .8; }
.bfm-cs-window { position: absolute; top: 60px; left: 50%; transform: translateX(-50%); width: 132px; height: 176px; border-radius: 66px 66px 7px 7px; background: linear-gradient(#0A1A33, #16365E 55%, #3E6CA0); box-shadow: inset 0 0 30px rgba(0,0,0,.75), 0 0 0 8px #3A2E1E, 0 0 36px rgba(120,170,255,.18); overflow: hidden; }
.bfm-cs-window::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, transparent 31%, rgba(58,46,30,.9) 31%, rgba(58,46,30,.9) 35%, transparent 35%), linear-gradient(0deg, transparent 48%, rgba(58,46,30,.9) 48%, rgba(58,46,30,.9) 52%, transparent 52%); }
.bfm-cs-beam { position: absolute; top: 100%; left: 50%; width: 220px; height: 420px; transform: translateX(-50%); background: linear-gradient(rgba(150,190,255,.16), transparent 78%); clip-path: polygon(38% 0, 62% 0, 100% 100%, 0 100%); animation: beampulse 5s ease-in-out infinite; pointer-events: none; }
@keyframes beampulse { 0%, 100% { opacity: .5; } 50% { opacity: .9; } }
.bfm-cs-grandbanner { position: absolute; top: 50px; left: 50%; transform: translateX(-50%); width: 200px; height: 250px; z-index: 0; }
.bfm-cs-grandbanner span { position: absolute; inset: 0; background: linear-gradient(#6B1F1F, #45120F); clip-path: polygon(0 0,100% 0,100% 86%,50% 100%,0 86%); box-shadow: inset 0 -16px 24px rgba(0,0,0,.4), 0 8px 22px rgba(0,0,0,.5); opacity: .32; }
.bfm-cs-grandbanner::after { content: '\\2694'; position: absolute; top: 64px; left: 0; right: 0; text-align: center; font-size: 64px; opacity: .22; filter: grayscale(.3); }
.bfm-cs-brazier { position: absolute; bottom: 30%; width: 24px; height: 30px; z-index: 1; }
.bfm-cs-brazier.l { left: 8%; } .bfm-cs-brazier.r { right: 8%; }
.bfm-cs-brazier i { position: absolute; bottom: 0; left: 0; width: 24px; height: 14px; background: linear-gradient(#3A2A18, #1E150C); border-radius: 0 0 6px 6px; clip-path: polygon(12% 0,88% 0,100% 100%,0 100%); }
.bfm-cs-brazier b { position: absolute; bottom: 10px; left: 4px; width: 16px; height: 22px; border-radius: 50% 50% 42% 42%; background: radial-gradient(circle at 50% 80%, #FFE9A8, #FF9A30 52%, #E2521C 84%); box-shadow: 0 0 30px rgba(255,150,50,.6); animation: brazflick .5s ease-in-out infinite alternate; }
@keyframes brazflick { from { transform: scaleY(1) translateX(0); } to { transform: scaleY(1.22) translateX(1px); } }
.bfm-cs-torch { position: absolute; top: 150px; width: 10px; height: 34px; background: #4A3318; border-radius: 3px; z-index: 1; }
.bfm-cs-torch.l { left: 17%; } .bfm-cs-torch.r { right: 17%; }
.bfm-cs-torch span { position: absolute; top: -16px; left: -4px; width: 18px; height: 20px; border-radius: 50% 50% 40% 40%; background: radial-gradient(circle at 50% 75%, #FFE9A8, #FFAA3C 55%, #E2602C 85%); animation: torchflick .55s ease-in-out infinite alternate; box-shadow: 0 0 26px rgba(255,170,60,.55); }
@keyframes torchflick { from { transform: scaleY(1); } to { transform: scaleY(1.18) skewX(3deg); } }
.bfm-cs-banner { position: absolute; top: 56px; width: 24px; height: 60px; clip-path: polygon(0 0,100% 0,100% 78%,50% 100%,0 78%); opacity: .82; box-shadow: inset 0 -10px 16px rgba(0,0,0,.35); animation: bannersway 4.5s ease-in-out infinite; transform-origin: top center; }
.bfm-cs-banner:nth-child(odd) { animation-delay: .9s; }
@keyframes bannersway { 0%, 100% { transform: rotate(-1.2deg); } 50% { transform: rotate(1.4deg); } }
.bfm-cs-dust { position: absolute; inset: 0; pointer-events: none; z-index: 2; }
.bfm-cs-dust span { position: absolute; width: 2.5px; height: 2.5px; border-radius: 50%; background: rgba(255,220,160,.5); box-shadow: 0 0 4px rgba(255,200,120,.5); animation: dustfloat linear infinite; }
@keyframes dustfloat { 0% { transform: translateY(8px); opacity: 0; } 20% { opacity: .8; } 80% { opacity: .6; } 100% { transform: translateY(-40px); opacity: 0; } }
.bfm-cs-bar { position: absolute; left: 0; right: 0; height: 58px; background: linear-gradient(#000, #0A0705); pointer-events: none; z-index: 4; }
.bfm-cs-bar.top { top: 0; animation: csbartop .6s ease; } .bfm-cs-bar.bot { bottom: 0; animation: csbarbot .6s ease; }
@keyframes csbartop { from { transform: translateY(-60px); } to { transform: translateY(0); } }
@keyframes csbarbot { from { transform: translateY(60px); } to { transform: translateY(0); } }
.bfm-cs-main { display: flex; gap: 14px; width: min(1080px, 96vw); align-items: flex-end; z-index: 3; }
.bfm-cs-stage { position: relative; flex: 1; height: 42vh; min-height: 290px; }
.bfm-cs-table { position: absolute; left: 50%; bottom: 3%; transform: translateX(-50%) perspective(440px) rotateX(38deg); width: 80%; height: 158px; background: radial-gradient(ellipse at 50% 32%, #6E5230, #463016 72%); border: 3px solid #D9B36A; border-radius: 20px; box-shadow: 0 20px 50px rgba(0,0,0,.7), inset 0 4px 20px rgba(217,179,106,.28), inset 0 0 0 6px rgba(40,28,14,.5); padding: 9px 13px; }
.bfm-cs-table::before { content: ''; position: absolute; inset: 6px; border-radius: 14px; border: 1px dashed rgba(217,179,106,.35); pointer-events: none; }
.bfm-cs-map { width: 100%; height: 100%; filter: drop-shadow(0 2px 5px rgba(0,0,0,.5)); }
.bfm-cs-marker { cursor: pointer; } .bfm-cs-marker:hover circle { opacity: 1; }
.bfm-cs-marker circle.od { animation: odpulse 1.1s ease-in-out infinite; }
@keyframes odpulse { 0%, 100% { stroke: none; } 50% { stroke: #E2452E; stroke-width: 1.6px; } }
.bfm-cs-wiz { position: absolute; left: 1%; bottom: 14%; z-index: 4; filter: drop-shadow(0 8px 16px rgba(0,0,0,.55)); }
.bfm-cs-knight { position: absolute; transition: transform .3s; filter: drop-shadow(0 6px 11px rgba(0,0,0,.55)); cursor: pointer; }
.bfm-cs-knight:hover { transform: translateY(-4px); }
.bfm-cs-knight.talking { transform: scale(1.3) translateY(-8px); filter: drop-shadow(0 0 17px rgba(217,179,106,.95)); z-index: 6 !important; }
.bfm-cs-kname { position: absolute; bottom: -13px; left: 50%; transform: translateX(-50%); font: 700 8.5px 'JetBrains Mono', monospace; color: #E8D8B4; white-space: nowrap; text-shadow: 0 1px 3px #000; opacity: 0; transition: opacity .2s; pointer-events: none; }
.bfm-cs-knight:hover .bfm-cs-kname, .bfm-cs-knight.talking .bfm-cs-kname { opacity: 1; }
.bfm-cs-side { width: 256px; background: rgba(14,11,6,.93); border: 1.5px solid #8A6B3A; border-radius: 12px; padding: 10px 12px; cursor: default; max-height: 42vh; overflow: auto; }
.bfm-cs-sidetitle { font: 700 11px 'JetBrains Mono', monospace; letter-spacing: 2px; color: #D9B36A; margin-bottom: 7px; }
/* war-council-viz: each rank is now a small dashboard cell — header row (num/sprite/
   name/momentum chip), a load bar (open load vs heaviest, with an overdue sub-segment),
   and the accessible meta line. The realm summary sits above the rows. */
.bfm-cs-realm { font: 600 10.5px 'JetBrains Mono', monospace; color: #B5A98E; letter-spacing: .3px; margin: 0 0 7px; padding-bottom: 6px; border-bottom: 1px solid rgba(217,179,106,.25); }
.bfm-cs-realm .hot { color: #FF8C5A; font-weight: 700; }
.bfm-cs-rank { display: flex; flex-direction: column; gap: 3px; padding: 6px 0; border-bottom: 1px dashed rgba(217,179,106,.2); color: #F2E8D5; font-size: 13px; }
.bfm-cs-rankhead { display: flex; align-items: center; gap: 7px; }
.bfm-cs-ranknum { font: 800 13px 'JetBrains Mono', monospace; color: #D9B36A; width: 14px; flex: none; }
.bfm-cs-rankname { flex: 1; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bfm-cs-mom { font: 700 10px 'JetBrains Mono', monospace; flex: none; padding: 1px 5px; border-radius: 10px; }
.bfm-cs-mom.up { color: #1A2A18; background: #5FD68C; }
.bfm-cs-mom.stalled { color: #9A8B68; }
.bfm-cs-loadbar { position: relative; height: 6px; border-radius: 3px; background: rgba(217,179,106,.12); overflow: hidden; }
.bfm-cs-loadbar .fill { position: absolute; left: 0; top: 0; bottom: 0; width: var(--w, 0%); border-radius: 3px; transform-origin: left center; animation: v26-warbarfill .5s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
.bfm-cs-loadbar .fill .od { position: absolute; right: 0; top: 0; bottom: 0; background: ${SIGNAL}; border-radius: 0 3px 3px 0; }
.bfm-cs-rankmeta { color: #9A8B68; font-size: 11px; white-space: nowrap; }
.bfm-cs-strike { margin-top: 9px; font: 700 11px 'JetBrains Mono', monospace; color: #FFD978; background: rgba(255,217,120,.08); border: 1px dashed #8A6B3A; border-radius: 8px; padding: 7px 9px; }
.bfm-cs-dialog { position: relative; display: flex; gap: 13px; align-items: center; width: min(880px, 94vw); background: rgba(12,10,6,.96); border: 1.5px solid #D9B36A; border-radius: 13px; padding: 14px 18px; color: #F2E8D5; font-size: 16.5px; line-height: 1.55; animation: bubblein .3s ease; min-height: 60px; z-index: 3; box-shadow: 0 8px 28px rgba(0,0,0,.5), inset 0 0 0 1px rgba(217,179,106,.16); }
.bfm-cs-portrait { flex: none; width: 50px; height: 54px; display: flex; align-items: flex-end; justify-content: center; filter: drop-shadow(0 3px 7px rgba(0,0,0,.6)); }
.bfm-cs-dialogtext { flex: 1; min-width: 0; }
.bfm-cs-doctrine { display: inline-block; font: 700 10px 'JetBrains Mono', monospace; letter-spacing: 1.5px; color: #1A130A; background: linear-gradient(#FFD978, #E0A93C); border-radius: 20px; padding: 2px 9px; margin-right: 8px; vertical-align: 1px; }
.bfm-cs-march { display: block; margin-top: 10px; background: linear-gradient(#C2563B, #A23F2C); color: #FFF3E8; border: none; border-radius: 9px; padding: 8px 14px; font: 700 13px Barlow, sans-serif; cursor: pointer; box-shadow: 0 4px 12px rgba(194,86,59,.4); }
.bfm-cs-march:hover { filter: brightness(1.08); }
.bfm-cs-hint { float: right; color: #8A7B58; font-size: 12px; margin-left: 12px; }
/* council: bigger, livelier knights & wizard while they discuss. Gated >=700px per the
   CPU budget; the global prefers-reduced-motion:reduce rule strips these, and the static
   .talking transform above stays the rest/reduced-motion fallback. */
@media (min-width: 700px) {
  .bfm-cs-knight.talking { animation: v26-cs-talk 1s ease-in-out infinite; }
  .bfm-cs-wiz.speaking { animation: v26-cs-wizspeak 1.7s ease-in-out infinite; }
}
@keyframes v26-cs-talk { 0%, 100% { transform: scale(1.3) translateY(-7px) rotate(-1.2deg); } 50% { transform: scale(1.37) translateY(-12px) rotate(1.2deg); } }
@keyframes v26-cs-wizspeak { 0%, 100% { transform: translateY(0) rotate(-1deg); } 50% { transform: translateY(-6px) rotate(1deg); } }
.bfm-cs-log { width: min(840px, 92vw); color: #B8A988; font-size: 12px; max-height: 52px; overflow: auto; cursor: default; z-index: 3; }
.bfm-cs-actions { display: flex; gap: 8px; align-items: center; width: min(840px, 92vw); z-index: 6; cursor: default; }
.bfm-cs-input { flex: 1; background: rgba(20,16,10,.92); border: 1.5px solid #8A6B3A; border-radius: 9px; color: #F2E8D5; padding: 9px 12px; font-size: 13.5px; font-family: inherit; min-width: 120px; }
.bfm-cs-input:focus { outline: none; border-color: #D9B36A; }
.knight .keyes { animation: kblink2 4.8s steps(1) infinite; }
@keyframes kblink2 { 0%, 92%, 100% { opacity: 1; } 94%, 98% { opacity: 0; } }
.knight .kvisor { animation: none; }
.knight .fsword { filter: drop-shadow(0 0 3px rgba(130, 215, 255, 0.9)); }
.knight .ktier2 { filter: drop-shadow(0 0 3px rgba(255, 215, 120, 0.75)); }
@media (max-width: 900px) { .bfm-cs-side, .bfm-cs-window, .bfm-cs-grandbanner { display: none; } .bfm-cs-stage { height: 34vh; } }
@media (max-width: 700px) {
  .bfm-councilscene { padding: 42px 8px calc(10px + env(safe-area-inset-bottom)); gap: 8px; }
  .bfm-cs-bar { height: 30px; } .bfm-cs-main { flex-direction: column; align-items: stretch; }
  .bfm-cs-stage { height: 31vh; min-height: 215px; }
  .bfm-cs-table { width: 94%; height: 112px; bottom: 0; }
  .bfm-cs-wiz { transform: scale(0.46); transform-origin: bottom left; left: -2px; bottom: 22%; }
  .bfm-cs-knight { transform: scale(0.6); } .bfm-cs-knight.talking { transform: scale(0.74) translateY(-5px); }
  .bfm-cs-brazier { display: none; } .bfm-cs-torch.l { left: 3%; } .bfm-cs-torch.r { right: 3%; }
  .bfm-cs-banner { width: 18px; height: 44px; top: 34px; }
  .bfm-cs-dialog { font-size: 13.5px; padding: 10px 12px; min-height: 44px; gap: 9px; }
  .bfm-cs-portrait { width: 38px; height: 40px; }
  .bfm-cs-log { max-height: 36px; font-size: 11px; }
  .bfm-cs-actions { flex-wrap: wrap; } .bfm-cs-input { flex-basis: 100%; }
  .bfm-cs-actions .bfm-btn, .bfm-cs-actions .bfm-ghost { flex: 1; padding: 10px 8px; }
}

.bfm-pressure.scene .goblin { animation: gattack 1.1s steps(3) infinite; }
@keyframes gattack { 0%, 100% { transform: translateX(0); } 42% { transform: translateX(-4px) rotate(-9deg); } 60% { transform: translateX(1px) rotate(3deg); } }
.bfm-pressure.scene .knight { animation: klunge 1.2s steps(3) infinite; }
@keyframes klunge { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(3px); } }
.bfm-pressure.scene .knight.fight .ksword { animation-duration: .55s; }
.bfm-fray { color: #FFC65A; font-size: 12px; animation: frayflick .4s steps(2) infinite; margin: 0 -2px; }
@keyframes frayflick { 0%, 100% { opacity: 1; transform: translateY(-6px) scale(1); } 50% { opacity: .3; transform: translateY(-9px) scale(1.3); } }
.bfm-pad { min-height: 92px; width: 100%; margin: 2px 0 10px; font-size: 13.5px; }
.bfm-ghost.active { background: ${FIELD}; border-color: ${INK}; }
.wiz .aura2 { animation: worbitspin 11s linear infinite reverse; transform-origin: 70px 96px; transform-box: view-box; }
.wiz .wr { opacity: 0; animation: wrune 3.4s ease-in infinite; }
.wiz .wr.r2 { animation-delay: 1.1s; } .wiz .wr.r3 { animation-delay: 2.2s; }
@keyframes wrune { 0% { opacity: 0; transform: translateY(4px); } 20% { opacity: .9; } 100% { opacity: 0; transform: translateY(-26px); } }
.wiz.cast { filter: drop-shadow(0 0 11px rgba(159,216,255,.7)); }
.wiz.cast .pupil { fill: #9FD8FF; }
.wiz.celebrate { filter: drop-shadow(0 0 11px rgba(255,198,90,.75)); }
.wiz.angry { filter: drop-shadow(0 0 10px rgba(214,69,22,.6)); }

/* v12 */
.bfm-slash { position: fixed; width: 48px; height: 4px; margin-left: -24px; border-radius: 3px; background: linear-gradient(90deg, transparent, #FFFFFF, #E8ECF2, transparent); box-shadow: 0 0 8px rgba(255,255,255,.8); z-index: 95; pointer-events: none; animation: slashfx .42s ease-out forwards; }
.bfm-slash.big { width: 78px; height: 6px; margin-left: -39px; box-shadow: 0 0 14px rgba(255,236,170,.95); background: linear-gradient(90deg, transparent, #FFEFAF, #FFFFFF, transparent); }
@keyframes slashfx { 0% { opacity: 0; transform: scaleX(.2) rotate(inherit); } 18% { opacity: 1; transform: scaleX(1.1); } 100% { opacity: 0; transform: scaleX(1) translateY(4px); } }
.wiz .wcape { transform-origin: 64px 60px; transform-box: view-box; animation: capesway 3s ease-in-out infinite alternate; }
.wiz .worbit { animation: worbitspin 7s linear infinite; transform-origin: 70px 96px; transform-box: view-box; }
@keyframes worbitspin { to { transform: rotate(360deg); } }
.wiz .eye { animation: wblink 5.5s steps(1) infinite; transform-box: fill-box; transform-origin: center; }
@keyframes wblink { 0%, 93%, 100% { transform: scaleY(1); } 95%, 98% { transform: scaleY(.12); } }

/* v10 */
.knight { image-rendering: pixelated; display: inline-block; animation: kbob 1.4s steps(2) infinite; }
@keyframes kbob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2px); } }
.knight .ksword { transform-origin: 14px 9px; }
.knight.fight .ksword { animation: kswing 1.1s steps(3) infinite; }
@keyframes kswing { 0%, 100% { transform: rotate(0); } 50% { transform: rotate(-55deg); } }
.goblin { image-rendering: pixelated; display: inline-block; animation: gmarch .9s steps(2) infinite; }
@keyframes gmarch { 0%, 100% { transform: translateY(0) rotate(-3deg); } 50% { transform: translateY(-2px) rotate(4deg); } }
.bfm-pressure.scene { display: inline-flex; align-items: flex-end; gap: 3px; }
.bfm-clash { color: #FFC65A; animation: twinkle .5s ease-in-out infinite; font-size: 13px; }
.bfm-peace { font-size: 14px; opacity: .8; }
.knight .kcape { transform-origin: 4px 7px; animation: capesway 2.4s ease-in-out infinite alternate; }
@keyframes capesway { from { transform: skewX(4deg); } to { transform: skewX(-6deg); } }
.knight .kpipe, .knight .kpuffs .pf, .knight .kstone { opacity: 0; }
.knight.smoke .kpipe { opacity: 1; }
.knight.smoke .kpuffs .pf { animation: puffrise 2s steps(4) infinite; }
.knight.smoke .kpuffs .p2 { animation-delay: .5s; } .knight.smoke .kpuffs .p3 { animation-delay: 1s; }
@keyframes puffrise { 0% { opacity: .9; transform: translateY(2px) scale(.6); } 100% { opacity: 0; transform: translateY(-6px) scale(1.5); } }
.knight.sharpen .kstone { opacity: 1; animation: stoneslide .5s steps(3) infinite alternate; }
.knight.sharpen .ksword { animation: none; }
@keyframes stoneslide { from { transform: translateY(0); } to { transform: translateY(6px); } }
.knight .kvisor { animation: kblink 7s steps(1) infinite; }
@keyframes kblink { 0%, 91%, 100% { opacity: 1; } 93%, 98% { opacity: .35; } }
.bfm-creature.knightseat, .bfm-creature.war { width: auto !important; height: auto !important; background: transparent !important; border-color: transparent !important; padding: 0 4px 0 0; }
.bfm-incant { display: inline-flex; gap: 3px; margin-right: 4px; align-items: center; }
.bfm-incant i { width: 6px; height: 6px; border-radius: 50%; background: #8A66D6; animation: incant 1s ease-in-out infinite; }
.bfm-incant i:nth-child(2) { animation-delay: .18s; } .bfm-incant i:nth-child(3) { animation-delay: .36s; }
@keyframes incant { 0%, 100% { transform: translateY(0); opacity: .5; } 50% { transform: translateY(-5px); opacity: 1; } }
.bfm-wizwrap.busy .wiz { animation: castloop .9s ease-in-out infinite; }
@keyframes castloop { 0%, 100% { transform: rotate(-2deg) translateY(0); } 50% { transform: rotate(3deg) translateY(-4px); } }
.bfm-subs { margin: 6px 0 4px; display: flex; flex-direction: column; gap: 6px; }
.bfm-subrow { display: flex; align-items: center; gap: 8px; padding: 3px 0 3px 10px; border-left: 2.5px solid ${LINE}; }
.bfm-subrow.done .bfm-subtitle { text-decoration: line-through; opacity: .5; }
.bfm-subcheck { width: 18px; height: 18px; min-width: 18px; border-radius: 5px; border: 1.5px solid ${LINE}; background: transparent; font-size: 11px; padding: 0; }
.bfm-subtitle { cursor: pointer; font-size: 13.5px; }
.bfm-subtitle:hover { text-decoration: underline; }
.bfm-subadd { display: flex; gap: 6px; }

/* v9 */
.bfm-att { font-size: 15px; display: inline-block; animation: attmarch 1.7s ease-in-out infinite; }
@keyframes attmarch { 0%, 100% { transform: translateY(0) rotate(0); } 50% { transform: translateY(-3px) rotate(7deg); } }
.bfm-att.raging { filter: drop-shadow(0 0 4px rgba(214,69,22,.85)); animation-duration: .65s; }
.bfm-att.calm { opacity: .75; animation: none; }
.bfm-week { display: grid; grid-template-columns: repeat(7, 1fr); gap: 7px; }
.bfm-weekday { border: 1px solid #EFF2EE; border-radius: 9px; padding: 6px; min-height: 130px; display: flex; flex-direction: column; gap: 6px; }
.bfm-weekday.today { border-color: ${INK}; border-width: 2px; }
.bfm-weekhead { border: none; background: transparent; font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: 13.5px; letter-spacing: .08em; text-align: left; padding: 0; color: inherit; text-transform: uppercase; }
.bfm-weekitems { display: flex; flex-direction: column; gap: 4px; }
.bfm-weekchip { font-size: 11.5px; border-left: 3px solid #888; background: ${FIELD}; border-radius: 5px; padding: 3px 6px; cursor: pointer; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.bfm-weekchip.g { border-left-color: #4285F4; background: #E8F0FE; }
.bfm-weekchip.done { opacity: .45; text-decoration: line-through; }
.bfm-weekempty { color: #C6CCC5; font-size: 12px; }
@media (max-width: 900px) { .bfm-week { grid-template-columns: repeat(2, 1fr); } }
.bfm-council { display: flex; align-items: center; gap: 8px; margin: 10px 0 12px; flex-wrap: wrap; }
.bfm-advisor { font-size: 23px; background: rgba(255,255,255,.06); border: 1.5px solid #4A4234; border-radius: 10px; width: 42px; height: 42px; padding: 0; animation: creaturebob 3s ease-in-out infinite; }
.bfm-advisor.talking { border-color: #D9B36A; box-shadow: 0 0 10px rgba(217,179,106,.45); }
.bfm-advline { flex: 1; min-width: 220px; background: rgba(0,0,0,.25); border: 1px solid #3D3829; border-radius: 10px; padding: 8px 12px; font-size: 13.5px; color: #E8ECF1; animation: bubblein .25s ease; }
.bfm-war .wiz { filter: hue-rotate(150deg) saturate(1.3) brightness(.95) drop-shadow(0 0 6px rgba(214,69,22,.35)); }
.bfm-warpanel::after { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 46px; background: linear-gradient(180deg, rgba(217,179,106,.16), transparent); border-radius: 16px 16px 0 0; animation: warscan .85s ease-out forwards; pointer-events: none; }
@keyframes warscan { 0% { transform: translateY(0); opacity: 1; } 100% { transform: translateY(440px); opacity: 0; } }
.bfm-conjure.tw { border-color: #4D9DE0; box-shadow: 0 0 18px 4px rgba(77,157,224,.45), inset 0 0 14px rgba(77,157,224,.35); }
.bfm-focusline { display: flex; align-items: center; justify-content: space-between; gap: 10px; background: #F6F3FB; border: 1.5px solid #D9CFF0; border-radius: 10px; padding: 9px 12px; font-size: 13.5px; }
.bfm-bugta { width: 100%; min-height: 220px; font-family: ui-monospace, monospace; font-size: 11px; border: 1px solid ${LINE}; border-radius: 8px; padding: 8px; background: ${FIELD}; color: ${INK}; resize: vertical; }

@media (max-width: 900px) {
  .bfm { font-size: 14.5px; padding-bottom: 180px; }
  .bfm-body { flex-direction: column; }
  .bfm-rail { width: 100%; flex-direction: row; overflow-x: auto; position: static; padding-bottom: 4px; }
  .bfm-frontbtn { width: auto; flex-shrink: 0; }
  .bfm-frontload { display: none; }
  .bfm-drawer { width: 100%; position: fixed; inset: auto 0 0 0; max-height: 65vh; border-radius: 16px 16px 0 0; z-index: 40; }
  .bfm-pressname { width: 108px; }
  .bfm-top { gap: 8px; padding: 11px 12px; }
  .bfm-tabs { order: 3; width: 100%; justify-content: stretch; }
  .bfm-tab { flex: 1; text-align: center; padding: 8px 6px; }
  .bfm-dock { padding: 0 8px 10px; }
  .wiz { width: 64px; height: 68px; }
  .bfm-bubble { max-width: 220px; }
  .bfm-stats { gap: 14px; }
  .bfm-focustitle { font-size: 34px; }
  .bfm-focusq { font-size: 28px; }
  .bfm-focuswiz { left: 10px; bottom: 10px; }
  .bfm-cauldwrap svg { width: 50px; height: 54px; }
  .bfm-wartitle { font-size: 26px; }
  .bfm-warrow { flex-wrap: wrap; }
  .bfm-warrow .bfm-warchips { margin-left: 0; }
}

.bfm-setgroup { font: 700 10.5px 'JetBrains Mono', monospace; letter-spacing: 2px; color: #9AA2B0; margin: 14px 0 2px; }
.bfm-conn { display: flex; flex-direction: column; gap: 9px; border: 1px solid #E6E9E4; border-radius: 12px; padding: 11px 12px; background: #FBFCFB; }
.bfm-connrow { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.bfm-connrow.col { flex-direction: column; align-items: stretch; }
.bfm-conninfo { min-width: 0; }
.bfm-connname { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.bfm-connsub { font-size: 11.5px; color: #8A93A0; margin-top: 1px; }
.bfm-conndot { width: 7px; height: 7px; border-radius: 50%; background: #C7CDD4; display: inline-block; }
.bfm-conndot.ok { background: #3FB37F; box-shadow: 0 0 6px rgba(63,179,127,.5); }
.bfm-weblink { display: inline-block; font-size: 13px; font-weight: 600; color: #4D7DD0; text-decoration: none; padding: 2px 0; }
.bfm-weblink:hover { text-decoration: underline; }

/* v19 phone polish */
@media (max-width: 640px) {
  .bfm-top { padding: 9px 10px; }
  .bfm-topright { flex-wrap: wrap; justify-content: flex-end; gap: 5px; }
  .bfm-topright .bfm-ghost, .bfm-topright .bfm-btn { padding: 7px 9px; font-size: 12.5px; }
  .bfm-brand { font-size: 19px; }
  .bfm-eyebrow { display: none; }
  .bfm-card { padding: 12px 10px; border-radius: 12px; }
  .bfm-row { gap: 9px; padding: 11px 2px; }
  .bfm-chk { width: 24px; height: 24px; }
  .bfm-dockinput, .bfm-cs-input { font-size: 16px; }
  .bfm-dock { padding: 0 6px calc(8px + env(safe-area-inset-bottom)); }
  .bfm-dockrow { padding: 7px; gap: 5px; }
  .bfm-dockrow .bfm-ghost { padding: 7px 8px; }
  .wiz { width: 54px; height: 58px; }
  .bfm-bubble { max-width: min(72vw, 250px); font-size: 12.5px; }
  .bfm-clarify { left: 6px; right: 6px; }
  .bfm-clarifyopts button { width: 100%; text-align: left; }
  .bfm-modal { padding: 15px 13px; max-height: 88vh; }
  .bfm-creature.knightseat svg { width: 46px; height: 48px; }
  .bfm-pressemoji { width: 18px; }
  .bfm-warpanel { padding: 14px 12px; }
  .bfm-wartitle { font-size: 22px; }
  .bfm-advisor { width: 38px; height: 38px; font-size: 19px; }
  .bfm-calgrid { gap: 3px; }
  .bfm-caldn { font-size: 10.5px; }
  .bfm-week { grid-template-columns: 1fr; }
  .bfm-focustitle { font-size: 26px; }
  .bfm-focusq { font-size: 21px; }
  .bfm-stats { flex-wrap: wrap; }
}
@media (max-width: 700px) {
  .bfm-councilscene { padding: 42px 8px calc(10px + env(safe-area-inset-bottom)); gap: 8px; }
  .bfm-cs-bar { height: 30px; }
  .bfm-cs-main { flex-direction: column; align-items: stretch; }
  .bfm-cs-stage { height: 31vh; min-height: 215px; }
  .bfm-cs-table { width: 94%; height: 108px; bottom: 0; }
  .bfm-cs-wiz { transform: scale(0.46); transform-origin: bottom left; left: -2px; bottom: 22%; }
  .bfm-cs-knight { transform: scale(0.6); }
  .bfm-cs-knight.talking { transform: scale(0.74) translateY(-5px); }
  .bfm-cs-torch { top: 86px; }
  .bfm-cs-torch.l { left: 3%; } .bfm-cs-torch.r { right: 3%; }
  .bfm-cs-banner { width: 18px; height: 44px; top: 34px; }
  .bfm-cs-dialog { font-size: 13.5px; padding: 10px 12px; min-height: 44px; gap: 9px; }
  .bfm-cs-portrait { width: 38px; height: 40px; }
  .bfm-cs-log { max-height: 36px; font-size: 11px; }
  .bfm-cs-actions { flex-wrap: wrap; }
  .bfm-cs-input { flex-basis: 100%; }
  .bfm-cs-actions .bfm-btn, .bfm-cs-actions .bfm-ghost { flex: 1; padding: 10px 8px; }
}

/* ═══ v26 DESIGN ═══ */
/* Design-system tail fence. Tokens themselves live in the :root/.bfm block at
   the CSS head; this fence hosts any token-routed tail rules for the Design
   domain. Tokens default byte-identical to current values, so adding rules here
   is render-neutral until a consumer references var(--bfm-*). Later domains
   (anim/prod/usab) append their own fences AFTER this one. */

/* design-r2-1 / design-r13-2: inline front title (replaces .bfm-eyebrow on front
   cards so it stays visible on mobile, where .bfm-eyebrow is display:none at 640px)
   + the rename pencil affordance + the rename input. Barlow Condensed identity
   matches the old eyebrow. transform/opacity only; visible at rest. */
.bfm-fronttitlewrap { min-width: 0; }
.bfm-fronttitle {
  font-family: var(--bfm-font-display, 'Barlow Condensed', sans-serif);
  font-weight: 700; font-size: var(--bfm-fs-eyebrow, 15px); letter-spacing: 0.15em;
  display: inline-flex; align-items: center; gap: var(--bfm-sp-2, 8px); line-height: 1.1;
}
/* r3.1: removed orphaned .bfm-frontnameedit (inline rename → FrontNameModal, which uses .bfm-input) */

/* design-r3-2 / design-r13-2: subtask hierarchy. A child row is indented with a
   left guide-rail so it reads as belonging to the parent above; title is slightly
   smaller + de-emphasized. Layout only (no animation). Visible at rest. */
.bfm-row.sub {
  margin-left: var(--bfm-sp-5, 24px);
  padding-left: var(--bfm-sp-3, 12px);
  border-left: 2px solid var(--bfm-line, ${LINE});
  border-bottom-color: transparent;
}
.bfm-row.sub .bfm-rowtitle { font-size: var(--bfm-fs-sm, 13.5px); color: var(--bfm-sub, #6B7470); }
.bfm-row.sub .bfm-chk { width: 18px; height: 18px; }
/* design-r3-2: the subtask-count chip becomes a real toggle button. */
.bfm-subchip { border: none; cursor: pointer; font-weight: 600; transition: transform .12s ease; }
.bfm-subchip:hover { transform: scale(1.05); color: var(--bfm-wiz, ${WIZ}); }
.bfm-subchip.open { color: var(--bfm-wiz, ${WIZ}); }
/* A3(7) subtask chevron rotates instead of jump-cutting between glyphs. */
.bfm-subchev { display: inline-block; transform-origin: center; transition: transform var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)); }
.bfm-subchip.open .bfm-subchev { transform: rotate(90deg); }

/* design-r13-1: space / hierarchy / density pass. Additive overrides only — these
   reference --bfm-sp-* tokens so spacing is consistent and tune-able in one place.
   (1) the front header wraps cleanly on narrow widths: the title/identity block is
   primary and the action buttons collapse into a group that wraps to its own line.
   (2) the per-front knight gets a reserved column so it stays prominent/anchored
   and never gets squeezed. (3) card padding + main gap routed to tokens.
   (4) empty/done sections get a touch more breathing room. Layout only. */
.bfm-fronthead { flex-wrap: wrap; row-gap: var(--bfm-sp-2, 8px); column-gap: var(--bfm-sp-3, 12px); }
.bfm-fronthead-id { display: flex; gap: var(--bfm-sp-3, 12px); align-items: flex-start; flex: 1 1 240px; min-width: 0; }
.bfm-fronthead-actions { display: flex; gap: var(--bfm-sp-2, 8px); flex-wrap: wrap; align-items: flex-start; margin-left: auto; }
/* reserve a fixed, prominent knight column (Animator owns the motion; this owns the
   space). 68px sprite + a little breathing room; never shrinks below this. */
.bfm-fronthead .bfm-creature.knightseat { flex: 0 0 auto; min-width: 56px; display: flex; justify-content: center; }
.bfm-main { gap: var(--bfm-sp-4, 16px); }
/* desktop-only so the 640px phone rule (.bfm-card padding 12px 10px) still wins */
@media (min-width: 641px) { .bfm-card { padding: var(--bfm-sp-4, 16px) calc(var(--bfm-sp-4, 16px) + 2px); } }
.bfm-card .bfm-empty { padding: var(--bfm-sp-2, 8px) var(--bfm-sp-1, 4px); }
.bfm-done summary { padding: var(--bfm-sp-2, 8px) 0 var(--bfm-sp-1, 4px); }

/* ═══ v26 PRODUCTIVITY ═══ */
/* Productivity tail fence: first-move card, dependency/blocked markers.
   transform/opacity only; resting states are visible; reduced-motion safe
   (no infinite animations). Accent uses var(--bfm-accent, <fallback>) so it
   works even if the token is undefined. */
.bfm-firstmove {
  border-left: 4px solid var(--bfm-accent, ${SIGNAL});
  box-shadow: 0 3px 14px rgba(26,33,41,.12);
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px; flex-wrap: wrap;
  position: relative; overflow: hidden;
  /* A3(10) first-move arrival: card glides in on mount, rests at identity. */
  animation: v26-firstmove-in var(--bfm-dur-beat, .4s) var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both;
}
/* A3(10) one-shot left-border accent sweep — a bright bar wipes top→bottom along
   the left edge once on arrival, then sits invisible (rests at opacity 0). */
.bfm-firstmove::before {
  content: ""; position: absolute; left: 0; top: 0; width: 4px; height: 100%;
  background: linear-gradient(to bottom, transparent, var(--bfm-accent, ${SIGNAL}), transparent);
  transform-origin: top; opacity: 0;
  animation: v26-firstmove-sweep .7s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both;
}
.bfm-firstmove-main { flex: 1; min-width: 220px; }
.bfm-firstmove-title {
  font-family: 'Barlow Condensed', sans-serif; font-weight: 700;
  font-size: 21px; line-height: 1.15; margin: 4px 0 2px;
  display: flex; align-items: center; gap: 8px;
}
.bfm-firstmove-dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.bfm-firstmove-meta {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  font-size: 12.5px; color: #6B7470; margin: 2px 0;
}
.bfm-firstmove-why { font-size: 13px; color: #6B7470; margin-top: 4px; font-style: italic; }
.bfm-firstmove-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.bfm-blocked { opacity: .82; }
.bfm-blockernote {
  display: block; font-size: 11.5px; color: var(--bfm-accent, ${SIGNAL});
  margin-top: 3px; opacity: .9;
}
/* S4(b) objection/follow-up drafter — the sword button rides the same hover-reveal as .bfm-snz
   (which it shares), tinted with the wizard accent; touch devices keep it always visible. */
.bfm-objbtn { color: var(--bfm-wiz, ${WIZ}); border-color: var(--bfm-wiz, ${WIZ}); opacity: 0; transition: opacity .15s var(--bfm-ease-snap, ease); }
.bfm-row:hover .bfm-objbtn { opacity: 1; }
.bfm-objbtn:focus-visible { opacity: 1; outline: 2px solid var(--bfm-wiz, ${WIZ}); outline-offset: 1px; }
@media (hover: none) { .bfm-objbtn { opacity: 1; } }
.bfm-objpanel { border-color: var(--bfm-wiz, ${WIZ}); }
.bfm-objbody { font-size: 13px; line-height: 1.5; white-space: pre-wrap; margin: 4px 0 9px; color: #3A4046; }

/* ═══ v26 USABILITY ═══ */
/* Usability tail fence: actionable empty-state CTAs, screen-reader-only utility,
   and coarse-pointer touch-target sizing. Append-only; reuses existing
   .bfm-btn/.bfm-ghost so it is theme-safe. Does not duplicate existing
   focus-visible. */
.bfm-emptycta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
/* (9) Empty-state CTA — a finite attention nudge on the primary action so a clear board points the operator
   at the next move. Two gentle scale pops then rests at scale 1; transform/opacity only, NOT infinite. */
.bfm-emptycta .bfm-btn { animation: v26-cta-nudge 2.4s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) both; transform-origin: center; }
@keyframes v26-cta-nudge { 0%, 38%, 100% { transform: scale(1); } 14%, 52% { transform: scale(1.045); } 26%, 64% { transform: scale(1); } }

/* S5(b) wizard memory ledger — editable in Settings; empty-state always rendered. */
.bfm-memledger { margin-top: 4px; }
.bfm-memempty { font-size: 12.5px; color: #8A93A0; font-style: italic; padding: 8px 2px; }
.bfm-memrow { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 2px; border-bottom: 1px solid var(--bfm-line, ${LINE}); }
.bfm-memrow .bfm-snz { opacity: 1; }
.bfm-memtext { font-size: 13px; line-height: 1.4; flex: 1; }
.bfm-memtag { display: inline-block; font: 700 9.5px 'JetBrains Mono', monospace; letter-spacing: .5px; text-transform: uppercase; color: var(--bfm-wiz, ${WIZ}); border: 1px solid var(--bfm-wiz, ${WIZ}); border-radius: 4px; padding: 0 4px; margin-right: 6px; vertical-align: middle; }

/* design-r2-1 / design-r13-2: hover-revealed rename pencil on the front title.
   Rests invisible on fine pointers, fades in on .bfm-fronthead:hover; always
   visible on coarse pointers (see the @media(pointer:coarse) block below).
   opacity-only transition; honors prefers-reduced-motion via the global rule. */
.bfm-frontrename {
  opacity: 0; border: none; background: transparent; cursor: pointer;
  font-size: 12.5px; line-height: 1; padding: 2px 4px; border-radius: var(--bfm-radius-sm, 6px);
  color: var(--bfm-sub, #6B7470); transition: opacity .15s ease, transform .12s ease;
}
.bfm-fronthead:hover .bfm-frontrename { opacity: .8; }
.bfm-frontrename:hover { opacity: 1 !important; transform: scale(1.12); color: var(--bfm-accent, ${SIGNAL}); }

/* r3(#3): destructive primary button (Delete-front modal) + hover for the danger ghosts. */
.bfm-btn.danger { background: var(--bfm-accent, ${SIGNAL}); color: #fff; }
.bfm-ghost.danger:hover { background: var(--bfm-accent, ${SIGNAL}); border-color: var(--bfm-accent, ${SIGNAL}); color: #fff; }

/* r3(#4): always-visible war-room close. Sits top-right above the cinematic bars (the scene is
   z-index 80; this rides at 9 within it). transform/opacity only on hover. */
.bfm-cs-close {
  position: absolute; top: 14px; right: 16px; z-index: 9; cursor: pointer;
  width: 38px; height: 38px; border-radius: 50%; line-height: 1; font-size: 18px;
  color: #F2E8D5; background: rgba(20,16,10,.72); border: 1.5px solid #8A6B3A;
  display: flex; align-items: center; justify-content: center;
  transition: transform .12s ease, opacity .15s ease, background .15s ease;
}
.bfm-cs-close:hover { background: rgba(40,30,18,.95); transform: scale(1.08); }
@media (max-width: 700px) { .bfm-cs-close { top: 8px; right: 8px; width: 34px; height: 34px; font-size: 16px; } }

/* design-r5-1 / design-r13-2: dashed ghost '+ Add battlefront' at the rail bottom,
   plus the inline name input it swaps to. Reuses .bfm-frontbtn metrics; dashed
   border + wizard accent signal 'create'. opacity/background only. */
.bfm-addfront {
  border: 1px dashed var(--bfm-line, ${LINE}); color: var(--bfm-wiz, ${WIZ});
  font-weight: 600; justify-content: flex-start; margin-top: var(--bfm-sp-1, 4px);
  opacity: .85; transition: opacity .15s ease, background .15s ease;
}
.bfm-addfront:hover { opacity: 1; background: var(--bfm-field, ${FIELD}); }

/* design-r3-1 / design-r13-2: hover-revealed '+ subtask' affordance under a task
   row. Rests at opacity 0 on fine pointers, fades in on .bfm-row:hover; always
   visible on coarse pointers (see @media(pointer:coarse) list above). The control
   sits on its own full-width line below the row content (the row wraps).
   opacity-only transition; honors prefers-reduced-motion. */
.bfm-row { flex-wrap: wrap; }
.bfm-rowsubadd {
  flex: 0 0 100%; order: 9; opacity: 0; transition: opacity .15s ease;
  padding-left: calc(20px + var(--bfm-sp-3, 12px)); margin-top: 1px;
}
.bfm-row:hover .bfm-rowsubadd, .bfm-rowsubadd:focus-within { opacity: 1; }
.bfm-row.done .bfm-rowsubadd { display: none; }
.bfm-rowsubbtn {
  border: 1px dashed var(--bfm-line, ${LINE}); background: transparent;
  color: var(--bfm-wiz, ${WIZ}); font-size: 12px; font-weight: 600;
  border-radius: var(--bfm-radius-sm, 6px); padding: 2px 9px;
  transition: background .12s ease, transform .12s ease;
}
.bfm-rowsubbtn:hover { background: var(--bfm-field, ${FIELD}); transform: translateY(-1px); }
.bfm-rowsubinput { max-width: 280px; padding: 4px 8px; font-size: 13px; }
.bfm-sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}
/* Touch targets: on coarse pointers bump interactive controls to >=44px (WCAG 2.5.5).
   Append-only; existing fine-pointer visuals are untouched. */
@media (pointer: coarse) {
  .bfm-snz, .bfm-optchip, .bfm-optchip.war, .bfm-mic, .bfm-ghost,
  .bfm-chk, .bfm-subcheck, .bfm-creaturepick, .bfm-swatch {
    min-width: 44px; min-height: 44px;
    display: inline-flex; align-items: center; justify-content: center;
  }
  .bfm-snz { opacity: 1 !important; }
  .bfm-frontrename, .bfm-rowsubadd { opacity: 1 !important; }
  .bfm-weekchip, .bfm-grow { min-height: 40px; }
}

/* ═══ v26 ANIM LAYER ═══ */
/* Animator's single contiguous tail fence. Hosts ALL v26- prefixed keyframes and
   the wiz-charge/wiz-castwave/kbanner/bfm-cs-haze/bfm-cs-floorglow/victory-ring +
   hover selectors for anim-2..anim-8. Rules animate transform/opacity/filter ONLY.
   Every animated element has a VISIBLE resting state (charge/wave glints rest at
   opacity:0 and only appear during their transient mood/pose; ambient layers rest
   fully drawn). will-change:transform is limited to the few continuous ambient
   layers (.bfm-cs-haze/.bfm-cs-floorglow/.wiz-charge). CPU-heavy infinite
   animations are wrapped in @media(min-width:700px). The global
   @media(prefers-reduced-motion:reduce) above disables all animation/transition,
   so this fence does not need to fight it. fxLevel 'Minimal' still shows these
   CSS-idle ambient layers at rest — OS prefers-reduced-motion is the only CSS gate.
   Tokens are referenced as var(--bfm-*, <literal fallback>) for order-independence. */

/* anim-2: wizard charge (orb) + cast-wave (fireball) glints.
   Resting state: opacity:0 (no glint at rest). transform-box:fill-box so SVG
   transforms scale about the element center, not the viewport origin. */
.wiz .wiz-charge, .wiz .wiz-castwave { transform-box: fill-box; transform-origin: center; }
/* charge: rings up while the wizard is 'thinking' (gathering mana). Infinite pulse,
   so it is gated to >=700px per the perf budget (anim-8). It is one of the three
   will-change:transform layers; the hint is applied on the animated declaration. */
@media (min-width: 700px) {
  .wiz.think .wiz-charge { will-change: transform; animation: v26-charge 1.1s ease-in-out infinite; }
}
@keyframes v26-charge {
  0% { opacity: 0; transform: scale(.7); }
  45% { opacity: .85; transform: scale(1.08); }
  100% { opacity: 0; transform: scale(1.5); }
}
/* S11 anim-12: while mood='think' (the most-watched Groq-latency moment) the rune glyphs detach from
   their rise and ORBIT the orb — the archmage actively divining. The .wrunes group rotates around the
   orb center (view-box 20.5,35); each .wr holds a steady glow instead of fading. Transform/opacity only,
   INFINITE so GATED >=700px (matches the anim-8 think-charge budget); on the dock wizard the body runs
   castloop, which never touches these rune children, so the orbit is orthogonal. Reverts to .wr's wrune
   rise the instant 'think' leaves (no JS teardown). Below 700px the runes keep their default rise. */
@media (min-width: 700px) {
  .wiz.think .wrunes { animation: v26-wiz-divine 3.6s linear infinite; transform-origin: 20.5px 35px; transform-box: view-box; }
  .wiz.think .wr { opacity: .85; animation: none; transform: none; }
}
@keyframes v26-wiz-divine { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
/* cast-wave: a single shockwave ring on each 'cast'. Transient, not infinite. */
.wiz.cast .wiz-castwave { animation: v26-castwave .55s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
@keyframes v26-castwave {
  0% { opacity: .9; transform: scale(.4); }
  100% { opacity: 0; transform: scale(2.6); }
}

/* anim-3: knight pennant. Resting state: hidden (opacity:0) so non-waving knights
   read clean. On the 'wave' pose it rises into view; the flag flutters via the
   gated infinite anim below. */
.knight .kbanner { opacity: 0; transform-box: fill-box; transform-origin: 4px 6px; }
.knight.wave .kbanner { animation: v26-pennant-raise .5s var(--bfm-ease-snap, cubic-bezier(.2,.8,.3,1.1)) forwards; }
@keyframes v26-pennant-raise {
  from { opacity: 0; transform: translateY(4px) rotate(-18deg); }
  to { opacity: 1; transform: translateY(0) rotate(0); }
}
@media (min-width: 700px) {
  /* flag flutter is a continuous loop — gate it to wider viewports (CPU-cheap, but
     respects the perf budget). On narrow screens the pennant just rises and holds. */
  .knight.wave .kbannerflag { transform-box: fill-box; transform-origin: left center; animation: v26-pennant-flutter 1.1s ease-in-out .5s infinite; }
}
@keyframes v26-pennant-flutter {
  0%, 100% { transform: skewY(0) scaleX(1); }
  50% { transform: skewY(-7deg) scaleX(.92); }
}

/* anim-4: council ambient haze + floor glow. Both are non-interactive sibling
   layers that paint BELOW .bfm-cs-main (z:3) and the black letterbox bars (z:4),
   so they never reduce legibility of the dialogue/map on any dark theme. Resting
   state is visible (the gradients render at rest); only their slow drift/breathe
   is animated, and that is gated to >=700px to stay off the perf budget on phones.
   will-change:transform marks them as the two ambient compositor layers (anim-8). */
.bfm-cs-haze {
  position: absolute; inset: 0; z-index: 1; pointer-events: none;
  background:
    radial-gradient(60% 42% at 28% 62%, rgba(255,150,60,.10), transparent 70%),
    radial-gradient(54% 40% at 74% 70%, rgba(120,90,200,.08), transparent 72%);
}
.bfm-cs-floorglow {
  position: absolute; left: 0; right: 0; bottom: 0; height: 46%; z-index: 1;
  pointer-events: none; transform-origin: 50% 100%;
  background: radial-gradient(120% 100% at 50% 118%, rgba(255,150,50,.16), rgba(255,150,50,.05) 45%, transparent 72%);
}
@media (min-width: 700px) {
  .bfm-cs-haze { will-change: transform; animation: v26-haze-drift 16s ease-in-out infinite alternate; }
  .bfm-cs-floorglow { will-change: transform; animation: v26-floor-breathe 7s ease-in-out infinite alternate; }
}
@keyframes v26-haze-drift {
  from { transform: translate3d(-1.5%, 0, 0) scale(1.02); }
  to { transform: translate3d(2%, -1%, 0) scale(1.06); }
}
@keyframes v26-floor-breathe {
  from { transform: scaleY(1); opacity: .85; }
  to { transform: scaleY(1.1); opacity: 1; }
}

/* anim-5: richer view-in transition for .bfm-viewwrap (animation property changed
   on the existing rule above). Resting state is the END frame (opacity:1, identity
   transform, no blur) so the view is fully visible once settled / under
   reduced-motion. transform/opacity/filter only. */
@keyframes v26-viewin {
  from { opacity: 0; transform: translateY(16px) scale(.985); filter: blur(3px); }
  to { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
}

/* anim-6: victory ring + check. The .bfm-victory burst is a transient fx node
   (mounted then unmounted by victoryBurst, which early-returns under reduced fx),
   so this never loops. v26-vchk replaces the old vchk on .bfm-victory b (name-only
   override above); v26-vring is a one-shot expanding halo on a new ::before pseudo.
   transform/opacity only. The shared rowburn keyframe is left untouched. */
.bfm-victory b::before {
  content: ''; position: absolute; left: 50%; top: 50%; width: 22px; height: 22px;
  margin: -11px 0 0 -11px; border-radius: 50%;
  border: 2px solid rgba(111,227,168,.9); opacity: 0;
  transform-box: border-box; transform: scale(.5);
  animation: v26-vring .6s ease-out;
}
@keyframes v26-vchk {
  0% { transform: scale(0) rotate(-30deg); opacity: 0; }
  50% { transform: scale(1.25) rotate(6deg); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}
@keyframes v26-vring {
  0% { opacity: .9; transform: scale(.5); }
  100% { opacity: 0; transform: scale(2.4); }
}

/* anim-7: tasteful hover/active micro-interactions. Net-new state selectors that
   compose with existing transitions (.bfm-row already transitions transform; we
   add a short one to buttons). transform/opacity only; resting (non-hover/active)
   state is the element's natural identity transform, so nothing is hidden. The
   global reduced-motion rule disables these transitions automatically. */
.bfm-row:hover { transform: translateX(2px); }
.bfm-btn, .bfm-ghost { transition: transform .14s ease, box-shadow .14s ease; }
.bfm-btn:hover { transform: translateY(-1px); box-shadow: 0 4px 12px rgba(26,33,41,.22); }
.bfm-ghost:hover { transform: translateY(-1px); box-shadow: 0 3px 9px rgba(26,33,41,.14); }
.bfm-btn:active, .bfm-ghost:active { transform: translateY(0); }
.bfm-chk:active { transform: scale(.92); }

/* anim-r4-1: idle behavior layer for the MAIN per-front knight. The KnightIdle
   loop toggles act classes (salute/cheer/guard/wave) on its .bfm-kidle wrapper;
   today only 'wave' had any CSS (the pennant rules above), so salute/cheer/guard
   were visually dead. Wire each to a distinct, characterful, FINITE motion on the
   inner .knight. transform/opacity ONLY. Resting state = identity (rules only add
   a transient animation while the act class is present; the wrapper rests drawn).
   v26-k-* keyframe names never collide with the v10 kbob/kswing/kcape/kgleam set.
   No infinite loops here, so no perf-budget gate is needed. */
.bfm-kidle { display: inline-block; transform-origin: center bottom; }
.bfm-kidle.salute .knight { animation: v26-k-salute .9s ease; }
.bfm-kidle.cheer .knight { animation: v26-k-cheer .8s cubic-bezier(.3,1.4,.5,1); }
.bfm-kidle.guard .knight { animation: v26-k-guard .75s ease; }
@keyframes v26-k-salute {
  0% { transform: translateY(0) rotate(0); }
  35% { transform: translateY(-1px) rotate(-4deg); }
  60% { transform: translateY(-1px) rotate(-4deg); }
  100% { transform: translateY(0) rotate(0); }
}
@keyframes v26-k-cheer {
  0% { transform: translateY(0); }
  25% { transform: translateY(-5px); }
  45% { transform: translateY(0); }
  68% { transform: translateY(-3px); }
  100% { transform: translateY(0); }
}
@keyframes v26-k-guard {
  0% { transform: translateX(0) rotate(0); }
  30% { transform: translateX(-3px) rotate(-3deg); }
  55% { transform: translateX(-3px) rotate(-3deg); }
  100% { transform: translateX(0) rotate(0); }
}

/* anim-r4-2: subtle continuous presence for the PROMINENT knights only — the
   per-front seat knight (knightseat, from anim-r11-3) and the war-room knight.
   A small breathe + a slow aura sheen make them read as alive/anchored without
   touching the dozens of tiny low-detail KnightSprite chips elsewhere. Both anims
   are infinite, so they are GATED behind @media(min-width:700px) per the CPU
   budget — on phones the knight simply rests (still fully drawn). transform &
   filter ONLY. Amplitudes are tiny so they compose with the v10 .knight kbob bob
   as one motion rather than fighting it; no will-change (no jank observed). */
@media (min-width: 700px) {
  .bfm-creature.knightseat .knight, .bfm-creature.war .knight { animation: v26-kidle-breathe 4.6s ease-in-out infinite, v26-kidle-aura 6.5s ease-in-out infinite; }
}
/* The resting breathe (above) and the act one-shots (salute/cheer/guard) both target
   .knight at equal specificity, so on the prominent seat/war knights the infinite breathe
   would shadow the act motions by source order. These higher-specificity (.bfm-creature …)
   copies only match while the act class is present, so the one-shot wins when it fires and
   the breathe resumes the rest of the time. */
.bfm-creature .bfm-kidle.salute .knight { animation: v26-k-salute .9s ease; }
.bfm-creature .bfm-kidle.cheer .knight { animation: v26-k-cheer .8s cubic-bezier(.3,1.4,.5,1); }
.bfm-creature .bfm-kidle.guard .knight { animation: v26-k-guard .75s ease; }
@keyframes v26-kidle-breathe {
  0%, 100% { transform: translateY(0) scale(1); }
  50% { transform: translateY(-1.5px) scale(1.012); }
}
@keyframes v26-kidle-aura {
  0%, 100% { filter: drop-shadow(0 0 0 rgba(255,210,120,0)); }
  50% { filter: drop-shadow(0 1px 4px rgba(255,210,120,.35)); }
}

/* anim-r4-4: wizard idle/cast polish. A slow staff-orb shimmer gives the resting
   wizard a touch of arcane life; on a 'cast' the orb gives a single sparkle pop.
   filter/transform ONLY. New v26-wiz-* keyframe names so we never touch the v10
   wizfloat/wizcast/orbpulse/worbitspin. The shimmer is infinite, so it is GATED
   behind @media(min-width:700px) per the perf budget; the orb rests fully drawn.
   Targets both the v13 .worb wrapper class and the live SVG .orb element so the
   shimmer lands regardless of which wizard render is mounted. The roaming-wizard
   movement (agent/setAgent/dragonFly) is JS-driven and untouched. */
@media (min-width: 700px) {
  .wiz .worb, .wiz .orb { animation: v26-wiz-shimmer 3.4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
}
@keyframes v26-wiz-shimmer {
  0%, 100% { filter: drop-shadow(0 0 1px rgba(159,216,255,.45)); }
  50% { filter: drop-shadow(0 0 6px rgba(159,216,255,.95)); }
}
/* one-shot sparkle pop on cast — finite, rests at identity */
.wiz.cast .orb, .wiz.cast .worb { animation: v26-wiz-castpop .5s cubic-bezier(.3,1.5,.5,1); transform-box: fill-box; transform-origin: center; }
@keyframes v26-wiz-castpop {
  0% { transform: scale(1); }
  40% { transform: scale(1.28); }
  100% { transform: scale(1); }
}

/* anim-r4-5: council ambience depth + creature press micro-interaction.
   (1) A third, very faint council layer: a slow ember-light opacity/scale drift on
   .bfm-cs-haze::after. It inherits the haze's z-index:1 so it stays BELOW the
   z:3 .bfm-cs-main dialogue/map and the z:4 letterbox bars (legibility invariant
   preserved). Infinite → GATED behind @media(min-width:700px); rests fully drawn.
   (2) Press-scale on the per-front knightseat so clicking the knight to spar feels
   responsive (this is the creature/animation lane, distinct from Design's button
   hover selectors). transform/opacity/filter ONLY; reduced-motion blanket covers
   all of it. v26-viewin remains the single source for .bfm-viewwrap (untouched). */
.bfm-cs-haze::after {
  content: ''; position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(40% 30% at 52% 46%, rgba(255,200,110,.07), transparent 68%);
}
@media (min-width: 700px) {
  .bfm-cs-haze::after { animation: v26-cs-embers 11s ease-in-out infinite alternate; }
}
@keyframes v26-cs-embers {
  from { opacity: .5; transform: translateY(2%) scale(1); }
  to { opacity: 1; transform: translateY(-2%) scale(1.04); }
}
.bfm-creature.knightseat { transition: transform .12s ease; }
.bfm-creature.knightseat:active { transform: scale(.94); }

/* anim-r3-6 (dragon, keyframes): a swooping arc — rise toward an apex then dive
   past the right edge — with a subtle body tilt (nose-up on the climb, nose-down
   on the dive) so the flight reads alive rather than flat/linear. The bigger,
   faster wing beat (~±27deg) and a flame flicker complete it. transform/opacity
   ONLY; both .bfm-dragon (above) and dragonFly() honor reduced motion. */
@keyframes v26-dragonfly {
  0%   { transform: translateX(0) translateY(34px) rotate(7deg); }
  18%  { transform: translateX(22vw) translateY(0) rotate(-4deg); }
  46%  { transform: translateX(52vw) translateY(-30px) rotate(-9deg); }
  74%  { transform: translateX(82vw) translateY(-6px) rotate(2deg); }
  100% { transform: translateX(128vw) translateY(40px) rotate(11deg); }
}
@keyframes v26-dwingflap {
  from { transform: rotate(-27deg); }
  to   { transform: rotate(29deg); }
}
@keyframes v26-dflame {
  from { transform: scaleX(.84) scaleY(.92); opacity: .85; }
  to   { transform: scaleX(1.12) scaleY(1.05); opacity: 1; }
}
@keyframes v26-dflame-out {
  from { transform: scaleX(.78) scaleY(.88); opacity: .4; }
  to   { transform: scaleX(1.2) scaleY(1.08); opacity: .62; }
}
@keyframes v26-dbob {
  from { transform: translateY(-2px) rotate(-.6deg); }
  to   { transform: translateY(2px) rotate(.6deg); }
}

/* anim-r3-7: roaming agent wizard scale-in. The .bfm-agent wrapper mounts fresh
   each roam (agent: null -> obj), so this one-shot fires once on appearance — a
   brief pop-in so the (now size 96) wizard reads as present as it starts moving.
   It animates the outer positioned wrapper (which carries no transform of its
   own; the inner div owns the flip), so the left/top move transition is
   untouched. transform/opacity ONLY; reduced motion is covered by the global
   rule, and at rest the wizard is fully visible (ends at scale 1, opacity 1). */
.bfm-agent { transform-origin: center; animation: v26-agent-in .4s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) both; }
@keyframes v26-agent-in {
  0%   { opacity: 0; transform: scale(.5); }
  60%  { opacity: 1; }
  100% { opacity: 1; transform: scale(1); }
}

/* fx-1: fierier fireball. The wrapper translates to target (v26-fxthrow, scale
   .7->.95 like the old fxthrow); the core pulses (v26-fxflicker) and tumbles
   (v26-fxspin) so the flame tongues read alive; the trail tapers out behind.
   transform/opacity/filter:drop-shadow only — all GPU-composited. throwBall(1914)
   early-returns under reduced + the global 4076 rule blanks these. */
@keyframes v26-fxthrow { 0% { transform: translate(0,0) scale(.7); } 100% { transform: translate(var(--dx), var(--dy)) scale(.95); } }
/* v26-fxball: spin (tumbling tongues 0->220deg) + a fast scale flicker folded into
   one transform timeline so the two effects don't fight over the transform prop. */
@keyframes v26-fxball {
  0%   { transform: rotate(0)     scale(1); }
  12%  { transform: rotate(26deg) scale(1.12); }
  24%  { transform: rotate(53deg) scale(1); }
  36%  { transform: rotate(79deg) scale(1.12); }
  48%  { transform: rotate(106deg) scale(1); }
  60%  { transform: rotate(132deg) scale(1.12); }
  72%  { transform: rotate(159deg) scale(1); }
  84%  { transform: rotate(185deg) scale(1.1); }
  100% { transform: rotate(220deg) scale(1); }
}
/* fx-6 reuses v26-fxflicker (head pulse for meteor/star/pop). */
@keyframes v26-fxflicker { 0% { transform: scale(1); } 100% { transform: scale(1.14); } }
@keyframes v26-fxtrailfade { 0% { opacity: 0; transform: scaleX(.4); } 25% { opacity: .9; } 100% { opacity: 0; transform: scaleX(1.25); } }

/* fx-2: impact burst layers. Flash = white-hot core that pops then collapses; ring
   = bright fast shockwave; r2 = a delayed, larger, dimmer wave for depth (scales to
   the per-variant --bmax). transform/opacity only; reduced-motion blanket (4076)
   strips them and the boom paths are reduced-gated at their call sites. */
@keyframes v26-fxflash { 0% { transform: scale(.2); opacity: 1; } 60% { transform: scale(1.6); opacity: .9; } 100% { transform: scale(1.2); opacity: 0; } }
@keyframes v26-fxshock { 0% { transform: scale(.4); opacity: 1; border-color: #FFF3C2; } 100% { transform: scale(var(--bmax, 3.6)); opacity: 0; border-color: var(--bcol, #FF8C2B); } }
@keyframes v26-fxshock2 { 0% { transform: scale(.5); opacity: 0; } 18% { opacity: .55; } 100% { transform: scale(calc(var(--bmax, 3.6) * 1.18)); opacity: 0; } }

/* fx-3: living staff flame on the Wizard sprite. (a) the white-hot core circle
   breathes (v26-wiz-flamecore). (b) fl1/fl2 get organic, desynced sway + steeper
   flicker via higher-specificity overrides of the v10 flame1 (the .wiz .fire group
   transforms still play; these layer on the tongues). (c) the 5 ember dots peel off
   with a curved drift, staggered. (d) a warm heat-glow drop-shadow pulses on the
   whole .fire group. transform/opacity/filter ONLY; transform-box:fill-box +
   per-tongue origin. ALWAYS-ON ambient — only OS reduced-motion (4076) gates it.
   Runs on every visible wizard, so node count is kept to existing markup. */
.wiz .flcore { transform-box: fill-box; transform-origin: center; animation: v26-wiz-flamecore .32s ease-in-out infinite alternate; }
@keyframes v26-wiz-flamecore {
  from { transform: scale(1); opacity: .9; filter: drop-shadow(0 0 2px rgba(255,170,60,.5)); }
  to   { transform: scale(1.18); opacity: 1; filter: drop-shadow(0 0 5px rgba(255,140,43,.85)); }
}
.wiz .fl1 { animation: v26-wiz-tongue 1.05s ease-in-out infinite alternate; }
.wiz .fl2 { animation: v26-wiz-tongue .72s ease-in-out infinite alternate-reverse; }
@keyframes v26-wiz-tongue {
  0%   { transform: translateX(-1px) scaleY(.86) scaleX(1.05) rotate(-4deg); }
  50%  { transform: translateX(.5px) scaleY(1.02) scaleX(.99) rotate(1deg); }
  100% { transform: translateX(1px) scaleY(1.16) scaleX(.94) rotate(5deg); }
}
.wiz .femb { animation: v26-wiz-ember 1.6s ease-in infinite; transform-box: fill-box; transform-origin: center; }
.wiz .femb.e2 { animation-delay: .42s; } .wiz .femb.e3 { animation-delay: .84s; }
.wiz .femb.e4 { animation-delay: 1.18s; } .wiz .femb.e5 { animation-delay: .62s; }
@keyframes v26-wiz-ember {
  0%   { opacity: 0; transform: translate(0, 2px) scale(.6); }
  16%  { opacity: .95; }
  50%  { transform: translate(3px, -12px) scale(.8); }
  100% { opacity: 0; transform: translate(-2px, -26px) scale(.22); }
}

/* fx-4: beam clip-reveal (on the wrapper so all 3 layers wipe in together) + a fast
   bloom shimmer on the glow layer so the lance crackles. transform/opacity/clip-path
   only. Reduced-motion blanket (4076) strips both; addBeam callers gate fx. */
@keyframes v26-fxbeam { 0% { opacity: 0; clip-path: inset(0 100% 0 0); } 20% { opacity: 1; } 60% { clip-path: inset(0 0 0 0); } 100% { opacity: 0; clip-path: inset(0 0 0 0); } }
@keyframes v26-beamshimmer { from { opacity: .5; } to { opacity: .95; } }

/* fx-5: conjuration. fade = the 1s opacity envelope on the wrapper. spin/spin-rev =
   counter-rotating rings (also scale out slightly). bloom = center radial flash.
   rune = 4 glyphs orbit (rotate var(--ri)*90deg, translateY out) while twinkling in
   then fading. transform:rotate/scale + opacity only; all conjure spawns are
   !reduced-gated at call sites + global 4076 rule. */
@keyframes v26-conjfade { 0% { opacity: 0; } 22% { opacity: 1; } 100% { opacity: 0; } }
@keyframes v26-conjspin { 0% { transform: rotate(0) scale(.4); } 25% { transform: rotate(55deg) scale(1); } 100% { transform: rotate(220deg) scale(1.3); } }
@keyframes v26-conjspin-rev { 0% { transform: rotate(0) scale(.5); } 25% { transform: rotate(-50deg) scale(1); } 100% { transform: rotate(-200deg) scale(1.15); } }
@keyframes v26-conjbloom { 0% { transform: scale(.3); opacity: 0; } 35% { transform: scale(1); opacity: .9; } 100% { transform: scale(1.4); opacity: 0; } }
@keyframes v26-conjrune {
  0%   { opacity: 0; transform: rotate(calc(var(--ri, 0) * 90deg)) translateY(-20px) scale(.4); }
  45%  { opacity: 1; transform: rotate(calc(var(--ri, 0) * 90deg)) translateY(-34px) scale(1.15); }
  100% { opacity: 0; transform: rotate(calc(var(--ri, 0) * 90deg)) translateY(-42px) scale(.7); }
}

/* fx-6: meteor + star/pop polish. meteorhead = warm white-hot glow flicker on the
   head (filter only, composes with the entry translate). fxtail = the ::before tail
   streaks then tapers (keeps its rotate, adds scaleX + opacity). fxstar/fxpop add a
   spawn scale-overshoot (pop before drift) into the existing transform timelines.
   transform/opacity/filter only; starsAt/luckShower/meteor callers reduced-gate. */
@keyframes v26-fxmeteorhead { from { filter: drop-shadow(0 0 3px rgba(255,243,194,.7)); } to { filter: drop-shadow(0 0 8px rgba(255,170,60,1)); } }
@keyframes v26-fxtail { 0% { transform: rotate(28deg) scaleX(.35); opacity: .4; } 35% { transform: rotate(28deg) scaleX(1.1); opacity: 1; } 100% { transform: rotate(28deg) scaleX(.8); opacity: .85; } }
@keyframes v26-fxstar { 0% { transform: translateY(0) rotate(0) scale(.4); opacity: 0; } 12% { opacity: 1; transform: translateY(calc(var(--dy) * .08)) rotate(24deg) scale(1.2); } 22% { transform: translateY(calc(var(--dy) * .16)) rotate(48deg) scale(1); } 100% { transform: translateY(var(--dy)) rotate(300deg) scale(1.05); opacity: 0; } }
@keyframes v26-fxpop { 0% { transform: translate(0,0) scale(0); opacity: 1; } 22% { transform: translate(calc(var(--dx) * .2), calc(var(--dy) * .2)) scale(1.2) rotate(26deg); } 38% { transform: translate(calc(var(--dx) * .35), calc(var(--dy) * .35)) scale(1) rotate(44deg); } 100% { transform: translate(var(--dx), var(--dy)) scale(1.1) rotate(120deg); opacity: 0; } }

/* war-council-viz: load bars 'charge up' on panel mount via scaleX (compositor-
   friendly, no layout). Rest state is full width (scaleX 1) so reduced-motion users
   see the final bar. The .fill's own width:var(--w) sets the target extent. */
@keyframes v26-warbarfill { from { transform: scaleX(0); } to { transform: scaleX(1); } }

/* ─── S8: council cinematics ───
   ONE directed sequence contained to CouncilScene, all transform/opacity, state-driven
   (no infinite loops), consuming the S7 glide/snap tokens.
   (A) ESTABLISHING DOLLY: a 1.2s push-in on the stage on scene mount (the stage carries
       no transform of its own at any breakpoint, so this clobbers nothing). Rests at
       identity / opacity 1, so reduced-motion shows the final framing.
   (B) FOCUS-PULL: while a knight speaks (.talking), the OTHER knights recede (opacity
       .82 / scale .98) so the eye locks to the speaker. These are STATIC properties, so
       the global reduced-motion rule (4076) does NOT strip them — therefore the recede
       is REQUIRED to live inside @media(prefers-reduced-motion:no-preference) to honor
       the fence's "OS reduced-motion = no motion-adjacent state change" contract.
   (C) VERDICT BEAT: when the Archmage ruling line is live (.verdict on the root), the
       floor glow pulses brighter and the haze dims faintly (lights-down on the verdict),
       and the side-panel rank rows reveal with a 60ms-staggered slide (inline
       animationDelay). The verdict line is always who:"wiz" => speaker null => no
       focus-pull recede is active, so the two dims are mutually exclusive (see the
       'verdict' invariant comment at the JS). The wizard already plays its 'cast' pose
       because the live line is the Archmage (ln.who is wiz => mood cast). */
.bfm-cs-stage { transform-origin: 50% 78%; animation: v26-cs-dolly 1.2s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
@keyframes v26-cs-dolly { 0% { transform: scale(1.08) translateY(10px); opacity: .6; } 100% { transform: scale(1) translateY(0); opacity: 1; } }
/* (B) focus-pull recede on the non-speaking knights — keyed off a .speaking class on
   the stage (set in JS when a knight holds the line), avoiding :has() for parser
   compatibility. Static props, so MUST be wrapped in no-preference. */
@media (prefers-reduced-motion: no-preference) {
  .bfm-cs-stage.speaking .bfm-cs-knight:not(.talking) { opacity: .82; transform: scale(.98); }
}
/* (C) verdict beat: floor glow pulse + faint haze dim. The haze's ember sublayer
   (.bfm-cs-haze::after) rides the parent's composited opacity — intentional, it
   reinforces the lights-dim. Both rest at their ambient values when .verdict is absent. */
.bfm-councilscene.verdict .bfm-cs-floorglow { animation: v26-cs-verdictfloor 1.1s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
.bfm-councilscene.verdict .bfm-cs-haze { opacity: .7; transition: opacity .5s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
@keyframes v26-cs-verdictfloor {
  0% { transform: scaleY(1); opacity: .85; }
  45% { transform: scaleY(1.18); opacity: 1; }
  100% { transform: scaleY(1.06); opacity: .95; }
}
/* (C) staggered side-panel rank reveal — only on the verdict; the inline animationDelay
   on each row sequences them. Off-verdict the rows carry an inert delay with no anim. */
.bfm-councilscene.verdict .bfm-cs-rank { animation: v26-cs-rankreveal .42s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) both; }
@keyframes v26-cs-rankreveal {
  from { opacity: 0; transform: translateX(10px); }
  to { opacity: 1; transform: translateX(0); }
}

/* war-council-transition: directional front-panel march-in. Both rest at identity
   (opacity:1, no transform) so the panel is fully visible once settled / under
   reduced-motion. A faint perspective rotateY (matching the proven warpage approach)
   sells the 'turn to face the new front' feel. transform/opacity only. */
@keyframes v26-warslide-next { from { opacity: 0; transform: perspective(900px) rotateY(-5deg) translateX(34px); } to { opacity: 1; transform: none; } }
@keyframes v26-warslide-prev { from { opacity: 0; transform: perspective(900px) rotateY(5deg) translateX(-34px); } to { opacity: 1; transform: none; } }

/* ── A3 free-motion pass (MOTION_AUDIT.md). Every keyframe rests at the visible
   end-frame so reduced-motion + harness see only the final static state. Pops use
   --bfm-ease-snap (overshoot); entrances use --bfm-ease-glide. transform/opacity/
   filter ONLY. ── */
/* (1) Modal open — backdrop fades, modal rises + slight overshoot scale. */
@keyframes v26-backdrop-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes v26-modal-in { from { opacity: 0; transform: translateY(12px) scale(.97); } to { opacity: 1; transform: none; } }
/* (2/12) Check-pop — the ✓ glyph mounts fresh on toggle-to-done, popping in
   (used by row .bfm-chk + modal .bfm-subcheck). Rests at scale 1 / opacity 1. */
.bfm-chkglyph { display: inline-block; transform-origin: center; animation: v26-chk-pop var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.4)) both; }
@keyframes v26-chk-pop { 0% { opacity: 0; transform: scale(.6); } 55% { opacity: 1; transform: scale(1.18); } 100% { opacity: 1; transform: scale(1); } }
/* (3) Tab fill swap — INK pill wipes in horizontally. (6) Front-rail accent bar. */
@keyframes v26-tab-fill { from { transform: scaleX(.6); opacity: .4; } to { transform: scaleX(1); opacity: 1; } }
@keyframes v26-railbar-in { from { transform: scaleY(0); opacity: 0; } to { transform: scaleY(1); opacity: 1; } }
/* (8) Stat number tick — the keyed .bfm-statn span remounts on value change and
   rolls up like an odometer. Rests at translateY(0)/opacity 1. */
.bfm-statn { display: inline-block; animation: v26-stat-tick var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) both; }
@keyframes v26-stat-tick { 0% { opacity: 0; transform: translateY(-9px); } 60% { opacity: 1; transform: translateY(2px); } 100% { opacity: 1; transform: translateY(0); } }
/* (14) Cauldron tier label — keyed remount on level-up pops the new tier text. */
.bfm-cauldlbl { display: inline-block; animation: v26-tier-up var(--bfm-dur-beat, .4s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.4)) both; }
@keyframes v26-tier-up { 0% { opacity: 0; transform: scale(.85); } 55% { opacity: 1; transform: scale(1.15); } 100% { opacity: 1; transform: scale(1); } }
/* S3 Campaign Spine — cauldron flare on completion: a warm ember ring expands once from the
   cauldron then fades. transform/opacity only; one-shot (fx ttl removes the node); rests gone. */
.bfm-cauldflare { position: fixed; width: 0; height: 0; pointer-events: none; z-index: 60; transform: translate(-50%, -50%); }
.bfm-cauldflare i { position: absolute; left: 0; top: 0; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%;
  background: radial-gradient(circle, rgba(255,176,74,.85), rgba(214,69,22,.35) 60%, transparent 72%);
  opacity: 0; transform: scale(.4); animation: v26-cauldflare var(--bfm-dur-beat, .42s) var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
.bfm-cauldflare i.r2 { animation-delay: .08s; filter: hue-rotate(-12deg); }
@keyframes v26-cauldflare { 0% { opacity: 0; transform: scale(.4); } 35% { opacity: .9; transform: scale(1.5); } 100% { opacity: 0; transform: scale(2.4); } }
/* (5) Priority tag flip — keyed remount on priority change pops + tilts the new
   PTag; P1 gets a brief red drop-shadow flash. Rests at identity, no shadow. */
.bfm-ptag { display: inline-block; transform-origin: center; animation: v26-ptag-flip var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.4)) both; }
@keyframes v26-ptag-flip { 0% { opacity: 0; transform: scale(.7) rotate(-8deg); } 55% { opacity: 1; transform: scale(1.14) rotate(3deg); } 100% { opacity: 1; transform: scale(1) rotate(0); } }
.bfm-ptag.p1 { animation: v26-ptag-flip-p1 var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.4)) both; }
@keyframes v26-ptag-flip-p1 {
  0% { opacity: 0; transform: scale(.7) rotate(-8deg); filter: drop-shadow(0 0 0 rgba(214,69,22,0)); }
  55% { opacity: 1; transform: scale(1.14) rotate(3deg); filter: drop-shadow(0 0 7px rgba(214,69,22,.8)); }
  100% { opacity: 1; transform: scale(1) rotate(0); filter: drop-shadow(0 0 0 rgba(214,69,22,0)); }
}
/* (4) Segment toggle pop — when a toggle button gains .on it pops in place. */
.bfm-toggle button.on { animation: v26-seg-pop var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) both; }
@keyframes v26-seg-pop { 0% { transform: scale(.92); } 55% { transform: scale(1.05); } 100% { transform: scale(1); } }
/* (10) First-move card arrival + left-accent sweep. Card rests at identity; the
   ::before sweep bar rests at opacity 0 (invisible after the one-shot). */
@keyframes v26-firstmove-in { from { opacity: 0; transform: translateY(10px) scale(.98); } to { opacity: 1; transform: none; } }
@keyframes v26-firstmove-sweep { 0% { opacity: 0; transform: translateY(-100%); } 35% { opacity: 1; } 100% { opacity: 0; transform: translateY(100%); } }
/* (7) Subtask expand cascade — child rows pop in staggered (animationDelay set
   inline by subIndex). Rests at translateY(0)/opacity 1. */
.bfm-row.sub { animation: v26-subrow-in var(--bfm-dur-quick, .22s) var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
@keyframes v26-subrow-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }
/* (11) Gcal sync-confirm — the G✓ badge mounts when the push succeeds and pops
   with a brief green glow. Rests at scale 1, no shadow. */
.bfm-syncok { display: inline-block; transform-origin: center; animation: v26-sync-confirm var(--bfm-dur-beat, .4s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.4)) both; }
@keyframes v26-sync-confirm {
  0% { opacity: 0; transform: scale(.5); filter: drop-shadow(0 0 0 rgba(80,210,140,0)); }
  55% { opacity: 1; transform: scale(1.2); filter: drop-shadow(0 0 6px rgba(80,210,140,.85)); }
  100% { opacity: 1; transform: scale(1); filter: drop-shadow(0 0 0 rgba(80,210,140,0)); }
}
/* ═══ Round 6 HIT-FEEDBACK FX (additive; layers on existing boom/slash) ═══ */
.bfm-impact { position: absolute; width: 0; height: 0; --icol: 255,176,74; --imax: 3.4; pointer-events: none; z-index: 65; filter: drop-shadow(0 0 10px rgba(var(--icol),.7)); }
.bfm-impact.big { --imax: 4.6; }
.bfm-impact.arc { --icol: 155,107,232; }
.bfm-impact-flash { position: absolute; left: 0; top: 0; width: 34px; height: 34px; margin: -17px; border-radius: 50%; background: radial-gradient(circle, #FFFDF2 0%, rgba(var(--icol),.85) 45%, transparent 74%); transform: scale(.15); opacity: 0; animation: v26-impact-flash .22s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) forwards; }
.bfm-impact.big .bfm-impact-flash { width: 50px; height: 50px; margin: -25px; }
.bfm-impact-ring { position: absolute; left: 0; top: 0; width: 20px; height: 20px; margin: -10px; border-radius: 50%; border: 3px solid rgba(var(--icol),.95); transform: scale(.3); opacity: 0; animation: v26-impact-ring .5s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) forwards; }
.bfm-impact.big .bfm-impact-ring { width: 30px; height: 30px; margin: -15px; border-width: 5px; }
.bfm-impact-bloom { position: absolute; left: 0; top: 0; width: 26px; height: 26px; margin: -13px; border-radius: 50%; background: radial-gradient(circle, rgba(var(--icol),.55), transparent 70%); transform: scale(.4); opacity: 0; animation: v26-impact-bloom .46s ease-out .04s forwards; }
@keyframes v26-impact-flash { 0% { opacity: 0; transform: scale(.15); } 25% { opacity: 1; transform: scale(1); } 100% { opacity: 0; transform: scale(1.3); } }
@keyframes v26-impact-ring { 0% { opacity: .95; transform: scale(.3); } 70% { opacity: .5; } 100% { opacity: 0; transform: scale(var(--imax)); } }
@keyframes v26-impact-bloom { 0% { opacity: 0; transform: scale(.4); } 30% { opacity: .8; } 100% { opacity: 0; transform: scale(2); } }
.bfm-hitspark { position: absolute; width: 14px; height: 3px; margin: -1.5px 0 0 0; border-radius: 3px; transform-origin: 0 50%; background: linear-gradient(90deg, #FFFDF2, rgba(255,220,150,.65) 55%, transparent); box-shadow: 0 0 6px rgba(255,210,130,.9); pointer-events: none; z-index: 66; opacity: 0; transform: rotate(var(--sa, 0deg)) translateX(0) scaleX(.4); animation: v26-hitspark .34s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) forwards; }
.bfm-hitspark.cool { background: linear-gradient(90deg, #F2F6FF, rgba(155,107,232,.6) 55%, transparent); box-shadow: 0 0 6px rgba(170,140,255,.9); }
@keyframes v26-hitspark { 0% { opacity: 0; transform: rotate(var(--sa, 0deg)) translateX(0) scaleX(.3); } 18% { opacity: 1; transform: rotate(var(--sa, 0deg)) translateX(calc(var(--sd, 30px) * .35)) scaleX(1); } 100% { opacity: 0; transform: rotate(var(--sa, 0deg)) translateX(var(--sd, 30px)) scaleX(.55); } }
.bfm-emberdust { position: absolute; width: 6px; height: 6px; margin: -3px; border-radius: 50%; background: radial-gradient(circle, rgba(255,224,176,.95), rgba(178,120,60,.5) 60%, transparent 75%); box-shadow: 0 0 5px rgba(255,176,74,.5); pointer-events: none; z-index: 63; opacity: 0; transform: translate(0,0) scale(.5); animation: v26-emberdust .8s ease-out forwards; }
.bfm-emberdust.ash { background: radial-gradient(circle, rgba(210,210,220,.85), rgba(120,120,130,.4) 60%, transparent 75%); box-shadow: none; }
@keyframes v26-emberdust { 0% { opacity: 0; transform: translate(0,0) scale(.5); } 22% { opacity: .9; transform: translate(calc(var(--dx, 0px) * .4), calc(var(--dy, -10px) * .4)) scale(1); } 100% { opacity: 0; transform: translate(var(--dx, 0px), var(--dy, -28px)) scale(.3); } }
.bfm-comboflare { position: fixed; width: 0; height: 0; pointer-events: none; z-index: 67; transform: translate(-50%, -50%); --cmax: calc(2.2 + var(--ct, 1) * .55); filter: drop-shadow(0 0 12px rgba(255,176,74,.7)); }
.bfm-comboflare i { position: absolute; left: 0; top: 0; width: 30px; height: 30px; margin: -15px 0 0 -15px; border-radius: 50%; border: 3px solid rgba(255,198,90,.9); transform: scale(.3); opacity: 0; animation: v26-comboflare .6s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
.bfm-comboflare i.r2 { animation-delay: .09s; border-color: rgba(255,140,43,.85); }
.bfm-comboflare i.r3 { animation-delay: .18s; border-color: rgba(255,243,194,.8); }
@keyframes v26-comboflare { 0% { opacity: 0; transform: scale(.3); } 30% { opacity: .95; } 100% { opacity: 0; transform: scale(var(--cmax)); } }
.bfm.shaking { --bfm-shake-mag: 3px; animation: v26-microshake .3s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)); }
.bfm.shaking.s1 { --bfm-shake-mag: 2px; }
.bfm.shaking.s2 { --bfm-shake-mag: 4px; }
.bfm.shaking.s3 { --bfm-shake-mag: 7px; animation-duration: .42s; }
@keyframes v26-microshake { 0%, 100% { transform: translate3d(0,0,0); } 20% { transform: translate3d(calc(var(--bfm-shake-mag, 3px) * -1), 1px, 0); } 40% { transform: translate3d(var(--bfm-shake-mag, 3px), -1px, 0); } 60% { transform: translate3d(calc(var(--bfm-shake-mag, 3px) * -.6), -1px, 0); } 80% { transform: translate3d(calc(var(--bfm-shake-mag, 3px) * .6), 1px, 0); } }
.bfm-ripple { position: fixed; width: 0; height: 0; pointer-events: none; z-index: 62; transform: translate(-50%, -50%); }
.bfm-ripple i { position: absolute; left: 0; top: 0; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%; border: 2px solid rgba(255,198,90,.7); transform: scale(.3); opacity: 0; animation: v26-ripple .5s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) forwards; }
@keyframes v26-ripple { 0% { opacity: .7; transform: scale(.3); } 100% { opacity: 0; transform: scale(3.2); } }
/* ═══ anim-wizx: WIZARD advanced-graphics polish (additive; new v26-wizx-* names only) ═══ */
.wiz .wizx-sweep, .wiz .wizx-hatburst { transform-box: fill-box; transform-origin: center; }
.wiz.cast .wizx-sweep { animation: v26-wizx-sweep .55s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)); }
@keyframes v26-wizx-sweep {
  0%   { opacity: 0; transform: rotate(-22deg) scale(.5); }
  35%  { opacity: .55; transform: rotate(4deg) scale(1.05); }
  100% { opacity: 0; transform: rotate(14deg) scale(1.2); }
}
.wiz.cast .wizx-hatburst { animation: v26-wizx-hatburst .5s ease-out; }
@keyframes v26-wizx-hatburst {
  0%   { opacity: 0; transform: scale(.4) rotate(0); }
  40%  { opacity: 1; transform: scale(1.15) rotate(45deg); }
  100% { opacity: 0; transform: scale(1.5) rotate(90deg); }
}
@media (min-width: 700px) {
  .wiz.idle { animation: v26-wizx-breathe 5.2s ease-in-out infinite; transform-box: fill-box; transform-origin: 70px 145px; }
}
@keyframes v26-wizx-breathe {
  0%, 100% { transform: translateY(0) rotate(0); }
  50%      { transform: translateY(-1.5px) rotate(-.6deg); }
}
.wiz.pleased .hatstar { animation: v26-wizx-pleased-star .7s ease-out; transform-box: fill-box; transform-origin: center; }
@keyframes v26-wizx-pleased-star {
  0%   { filter: none; transform: scale(1); }
  45%  { filter: drop-shadow(0 0 6px rgba(255,198,90,.95)); transform: scale(1.3); }
  100% { filter: none; transform: scale(1); }
}
.wiz.concern .fire { animation: v26-wizx-concern-flame .9s ease-in-out; transform-box: fill-box; transform-origin: 115px 50px; }
@keyframes v26-wizx-concern-flame {
  0%   { filter: none; opacity: 1; }
  50%  { filter: grayscale(.4) brightness(.8); opacity: .78; }
  100% { filter: none; opacity: 1; }
}
.bfm-agent .wiz .orb { animation: v26-wizx-arrive-orb .5s ease-out; transform-box: fill-box; transform-origin: center; }
@keyframes v26-wizx-arrive-orb {
  0%   { filter: drop-shadow(0 0 0 rgba(159,216,255,0)); }
  55%  { filter: drop-shadow(0 0 9px rgba(159,216,255,.9)); }
  100% { filter: drop-shadow(0 0 0 rgba(159,216,255,0)); }
}
/* anim-knight-1: plume sway + armor sheen (INFINITE — gated >=700px; rest fully drawn). */
.knight .kplume { transform-box: fill-box; transform-origin: 13px 3px; }
.knight .kplumef, .knight .kplumef2 { transform-box: fill-box; transform-origin: 13px 1px; }
.knight .ksheen { transform-box: fill-box; transform-origin: center; }
@media (min-width: 700px) {
  .knight .kplumef { animation: v26-k-plume 2.6s ease-in-out infinite alternate; }
  .knight .kplumef2 { animation: v26-k-plume 2.6s ease-in-out .35s infinite alternate-reverse; }
  .knight .ksheen { animation: v26-k-sheen 5.5s ease-in-out infinite; }
}
@keyframes v26-k-plume { from { transform: skewX(4deg) translateX(-0.4px); } to { transform: skewX(-7deg) translateX(0.6px); } }
@keyframes v26-k-sheen { 0%, 72%, 100% { opacity: 0; transform: translateX(0); } 80% { opacity: .55; } 88% { opacity: .55; transform: translateX(9px); } 95% { opacity: 0; transform: translateX(11px); } }
/* anim-knight-2: finite 'march' pose (rests at identity). FINITE — no gate. */
.knight.march { animation: v26-k-march .9s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
.knight.march .ksword { animation: v26-k-marchsword .45s steps(2) 2; transform-origin: 14px 9px; }
@keyframes v26-k-march {
  0% { transform: translateX(-14px) rotate(-2deg); }
  30% { transform: translateX(-8px) translateY(-1px) rotate(1deg); }
  55% { transform: translateX(-3px) rotate(-1deg); }
  78% { transform: translateX(-1px) translateY(-1px) rotate(.5deg); }
  100% { transform: translateX(0) translateY(0) rotate(0); }
}
@keyframes v26-k-marchsword { 0%, 100% { transform: rotate(0); } 50% { transform: rotate(-12deg); } }
/* anim-knight-3: finite 'strike' pose + tip impact spark (rests identity / opacity 0). FINITE — no gate. */
.knight.strike { animation: v26-k-strike .62s cubic-bezier(.3,.9,.4,1.2) both; }
.knight.strike .ksword { animation: v26-k-strikesword .62s cubic-bezier(.4,0,.3,1) both; transform-origin: 14px 9px; }
.knight.strike .kimpact { transform-box: fill-box; transform-origin: 24px 6px; animation: v26-k-impact .62s ease-out both; }
@keyframes v26-k-strike {
  0% { transform: translateX(0) rotate(0); }
  28% { transform: translateX(-2px) rotate(-3deg); }
  48% { transform: translateX(5px) translateY(1px) rotate(5deg); }
  64% { transform: translateX(3px) rotate(2deg); }
  100% { transform: translateX(0) translateY(0) rotate(0); }
}
@keyframes v26-k-strikesword { 0% { transform: rotate(0); } 26% { transform: rotate(-58deg); } 52% { transform: rotate(36deg); } 72% { transform: rotate(18deg); } 100% { transform: rotate(0); } }
@keyframes v26-k-impact { 0%, 46% { opacity: 0; transform: scale(.3); } 56% { opacity: 1; transform: scale(1); } 74% { opacity: .9; transform: scale(1.25); } 100% { opacity: 0; transform: scale(1.5); } }
/* ─── goblins: richer skitter/swarm + attack + recoil (additive to gmarch/gattack) ─── */
.goblin .gear, .goblin .gbody, .goblin .garm, .goblin .geye, .goblin .gpupil, .goblin .gfang { transform-box: fill-box; transform-origin: center; }
.goblin .garm { transform-origin: 50% 90%; }
@media (min-width: 700px) {
  .goblin { animation: v26-goblin-skitter .62s steps(2) infinite; }
  .goblin .gear-l { animation: v26-goblin-eartwitch 2.3s ease-in-out infinite; }
  .goblin .gear-r { animation: v26-goblin-eartwitch 2.7s ease-in-out infinite reverse; }
  .goblin .geye { animation: v26-goblin-blink 4.4s steps(1) infinite; }
  .goblin .gpupil { animation: v26-goblin-shifty 3.1s ease-in-out infinite; }
}
@keyframes v26-goblin-skitter { 0%, 100% { transform: translateY(0) rotate(-4deg); } 25% { transform: translateY(-2px) translateX(-0.5px) rotate(3deg); } 50% { transform: translateY(0) rotate(5deg); } 75% { transform: translateY(-1px) translateX(0.5px) rotate(-2deg); } }
@keyframes v26-goblin-eartwitch { 0%, 78%, 100% { transform: rotate(0); } 86% { transform: rotate(-12deg); } 92% { transform: rotate(7deg); } }
@keyframes v26-goblin-blink { 0%, 90%, 100% { transform: scaleY(1); } 94%, 97% { transform: scaleY(.15); } }
@keyframes v26-goblin-shifty { 0%, 100% { transform: translateX(0); } 40% { transform: translateX(.6px); } 70% { transform: translateX(-.6px); } }
@media (min-width: 700px) {
  .bfm-pressure.scene .goblin { animation: v26-goblin-lunge 1s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) infinite; }
  .bfm-pressure.scene .goblin .garm { animation: v26-goblin-clubswing .68s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)) infinite; }
}
@keyframes v26-goblin-lunge { 0%, 100% { transform: translateX(0) rotate(0); } 18% { transform: translateX(-3px) rotate(-7deg); } 46% { transform: translateX(2.5px) rotate(6deg); } 64% { transform: translateX(0.5px) rotate(2deg); } }
@keyframes v26-goblin-clubswing { 0%, 100% { transform: rotate(0); } 35% { transform: rotate(-46deg); } 60% { transform: rotate(8deg); } }
.goblin.hit { animation: v26-goblin-recoil .42s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.4)); }
@keyframes v26-goblin-recoil { 0% { transform: translateX(0) rotate(0) scale(1); filter: none; } 22% { transform: translateX(4px) rotate(13deg) scale(.92); filter: brightness(1.7) drop-shadow(0 0 4px rgba(214,69,46,.9)); } 55% { transform: translateX(-2px) rotate(-6deg) scale(1.04); filter: brightness(1.1); } 100% { transform: translateX(0) rotate(0) scale(1); filter: none; } }
.goblin.dying { animation: v26-goblin-defeat .5s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) forwards; pointer-events: none; }
@keyframes v26-goblin-defeat { 0% { transform: scale(1) rotate(0); opacity: 1; filter: none; } 30% { transform: translateY(-3px) scale(1.1) rotate(-10deg); opacity: 1; filter: brightness(1.4); } 100% { transform: translateY(6px) scale(.4) rotate(40deg); opacity: 0; filter: grayscale(1) brightness(.6); } }

/* r8(gfx) CLICK-BATTLE: tap a task-goblin → knight strikes it */
.bfm-goblinhit { display: inline-flex; align-items: flex-end; cursor: pointer; line-height: 0; -webkit-tap-highlight-color: transparent; transition: transform var(--bfm-dur-quick, .22s) var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)); }
.bfm-goblinhit:active { transform: scale(.9); }
.bfm-goblinhit.hit .goblin { animation: v26-goblin-recoil .42s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.4)); }
.bfm-goblinhit.dying .goblin { animation: v26-goblin-defeat .5s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) forwards; }
.bfm-goblinhit.dying { pointer-events: none; }

/* r8(gfx) CLICK-BATTLE staging: ground shadows + entrance march-in (knight marchin dropped — klunge loop owns .bfm-pressure.scene .knight) */
.bfm-pressure.scene { position: relative; padding-bottom: 3px; }
.bfm-pressure.scene::after { content: ""; position: absolute; left: 4px; right: 4px; bottom: 1px; height: 3px; border-radius: 50%; background: radial-gradient(ellipse at center, rgba(20,26,33,.28), transparent 72%); pointer-events: none; }
.bfm-pressure.scene .knight, .bfm-pressure.scene .bfm-goblinhit { position: relative; }
.bfm-pressure.scene .knight::after, .bfm-pressure.scene .bfm-goblinhit::after { content: ""; position: absolute; left: 50%; bottom: -1px; width: 80%; height: 2.5px; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(ellipse at center, rgba(20,26,33,.32), transparent 75%); pointer-events: none; }
@media (min-width: 700px) { .bfm-pressure.scene::after { animation: v26-bfm-groundbreathe 3.4s ease-in-out infinite; } }
@keyframes v26-bfm-groundbreathe { 0%, 100% { transform: scaleX(1); opacity: .85; } 50% { transform: scaleX(1.06); opacity: 1; } }
.bfm-pressure.scene .bfm-goblinhit { animation: v26-goblin-marchin .5s var(--bfm-ease-glide, cubic-bezier(.2,.7,.3,1)) both; }
.bfm-pressure.scene .bfm-goblinhit:nth-child(2) { animation-delay: .04s; }
.bfm-pressure.scene .bfm-goblinhit:nth-child(3) { animation-delay: .09s; }
.bfm-pressure.scene .bfm-goblinhit:nth-child(4) { animation-delay: .14s; }
.bfm-pressure.scene .bfm-goblinhit:nth-child(n+5) { animation-delay: .18s; }
@keyframes v26-goblin-marchin { 0% { opacity: 0; transform: translateX(10px) scale(.7); } 60% { opacity: 1; } 100% { opacity: 1; transform: translateX(0) scale(1); } }
/* r8(gfx) CLICK-BATTLE: pressure row recoils when its knight strikes */
.bfm-pressrow.rowstrike { animation: v26-rowpush .42s var(--bfm-ease-snap, cubic-bezier(.2,.9,.3,1.25)); }
@keyframes v26-rowpush { 0%, 100% { transform: scale(1); } 40% { transform: scale(1.012); } }
`;


/* ═══ themes ═══ */
const darkCSS = (P) => `
.bfm { background: ${P.bg}; color: ${P.ink}; }
.bfm-top { background: ${P.panel}; border-color: ${P.line}; }
.bfm-date { color: ${P.faint}; }
.bfm-tabs { background: ${P.soft}; }
.bfm-tab { color: ${P.sub}; }
.bfm-tab.active { background: ${P.btn}; color: ${P.btnInk}; }
.bfm-tab.active::before { background: ${P.btn}; }
.bfm-triagebar { background: ${P.panel2}; border-color: ${P.line}; color: ${P.accent}; }
.bfm-card { background: ${P.panel}; border-color: ${P.line}; box-shadow: 0 1px 4px rgba(0,0,0,.35); }
.bfm-eyebrow { color: ${P.sub}; }
.bfm-empty { color: ${P.faint}; }
.bfm-row { border-color: ${P.soft}; }
.bfm-row.levitate { background: ${P.panel2}; }
.bfm-rownote { color: ${P.faint}; }
.bfm-frontbtn { color: ${P.ink}; }
.bfm-frontbtn:hover { background: ${P.soft}; }
.bfm-frontbtn.active { background: ${P.panel}; box-shadow: 0 1px 3px rgba(0,0,0,.45); }
.bfm-frontbtn.active::before { background: ${P.accent}; }
.bfm-frontload { color: ${P.faint}; }
.bfm-btn { background: ${P.btn}; color: ${P.btnInk}; }
.bfm-ghost { border-color: ${P.line}; color: ${P.sub}; }
.bfm-ghost:hover { background: ${P.soft}; }
.bfm-toggle { background: ${P.soft}; }
.bfm-toggle button { color: ${P.sub}; }
.bfm-toggle button.on { background: ${P.panel2}; color: ${P.ink}; box-shadow: none; }
.bfm-input, .bfm-select, .bfm-textarea { background: ${P.bg}; border-color: ${P.line}; color: ${P.ink}; }
.bfm-modal { background: ${P.panel}; }
.bfm-lbl { color: ${P.sub}; }
.bfm-drawer { background: ${P.panel}; border-color: ${P.line}; }
.bfm-drawerhead, .bfm-drawerfoot { border-color: ${P.soft}; }
.bfm-msg.user { background: ${P.soft}; }
.bfm-msg.ai { color: ${P.ink}; }
.bfm-idea { border-color: ${P.line}; }
.bfm-calday { border-color: ${P.soft}; }
.bfm-calday:hover { background: ${P.soft}; }
.bfm-calday.today { border-color: ${P.accent}; }
.bfm-caldow { color: ${P.faint}; }
.bfm-gcalbar { color: ${P.sub}; }
.bfm-dockrow { background: ${P.panel}; border-color: ${P.line}; box-shadow: 0 4px 18px rgba(0,0,0,.5); }
.bfm-dockinput { color: ${P.ink}; }
.bfm-mic { background: ${P.panel}; border-color: ${P.line}; }
.bfm-clarify { background: ${P.panel}; }
.bfm-clarifyq { color: ${P.ink}; }
.bfm-snz { background: ${P.panel}; border-color: ${P.line}; color: ${P.sub}; }
.bfm-est { background: ${P.soft}; color: ${P.sub}; }
.bfm-ptag.p2 { background: ${P.panel2}; color: ${P.sub}; }
.bfm-ptag.p3 { background: ${P.soft}; color: ${P.faint}; }
.bfm-logbtn { background: ${P.panel}; border-color: ${P.line}; }
.bfm-logpanel { background: ${P.panel}; border-color: ${P.line}; }
.bfm-logline { border-color: ${P.soft}; color: ${P.ink}; }
.bfm-loghead { color: ${P.faint}; }
.bfm-creaturebubble { background: ${P.panel2}; border-color: ${P.line}; color: ${P.ink}; }
.bfm-pressrow:hover { background: ${P.soft}; }
.bfm-presscount { color: ${P.faint}; }
.bfm-grow { border-color: ${P.soft}; }
.bfm-growmeta { color: ${P.faint}; }
.bfm-done summary { color: ${P.faint}; }
.bfm-bubble { border: 1px solid ${P.line}; }
.bfm-saving { color: ${P.faint}; }
.bfm-creaturepick { background: ${P.soft}; border-color: ${P.line}; }
.bfm-frontnote { color: ${P.faint}; }
.bfm-due { color: ${P.sub}; }
.bfm-weekday { border-color: ${P.soft}; }
.bfm-weekday.today { border-color: ${P.accent}; }
.bfm-weekchip { background: ${P.soft}; color: ${P.ink}; }
.bfm-weekchip.g { background: ${P.panel2}; }
.bfm-weekempty { color: ${P.faint}; }
.bfm-bugta { background: ${P.bg}; border-color: ${P.line}; color: ${P.ink}; }
.bfm-focusline { background: ${P.panel2}; border-color: ${P.line}; }
.bfm-subrow { border-color: ${P.line}; }
.bfm-subcheck { border-color: ${P.line}; color: ${P.ink}; }
/* design-4: route the dark themes' static-purple surfaces onto the per-theme
   --bfm-wiz (P.wiz) / P.accent tokens so the wizard accent is theme-aware
   instead of the baked #5B3FA8. Appended last so these win by cascade order.
   Parchment is unaffected (its css is ""). The spawn/levitate keyframe rgba
   stays untouched (animator territory). */
.bfm-creaturebubble { border-color: ${P.wiz}; }
.bfm-creaturebubble.war { border-color: ${P.wiz}; }
.bfm-clarify { border-color: ${P.wiz}; box-shadow: 0 4px 16px rgba(0,0,0,.45); }
.bfm-clarifyq { color: ${P.wiz}; }
.bfm-focuscand:hover { border-color: ${P.wiz}; }
.bfm-dockrow:focus-within { border-color: ${P.accent}; }
.bfm-msg.ai a { color: ${P.wiz}; }
/* prod-13: dark overrides for the first-move card + blocked markers (all 4 themes
   share this parameterized rule). Border/accent route through ${"$"}{P.accent}. */
.bfm-firstmove { border-left-color: ${P.accent}; box-shadow: 0 3px 16px rgba(0,0,0,.42); }
.bfm-firstmove-meta, .bfm-firstmove-why { color: ${P.faint}; }
.bfm-blockernote { color: ${P.accent}; }
/* design-r13-2: dark overrides for the new R2/R3/R5 usability surfaces so themes
   stay consistent (the parchment defaults bake #fff/light line via fallbacks that
   are wrong on dark cards). Parameterized once for all dark themes. */
.bfm-frontrename { color: ${P.sub}; }
.bfm-addfront { border-color: ${P.line}; color: ${P.wiz}; }
.bfm-addfront:hover { background: ${P.soft}; }
.bfm-rowsubbtn { border-color: ${P.line}; color: ${P.wiz}; }
.bfm-rowsubbtn:hover { background: ${P.soft}; }
.bfm-row.sub { border-left-color: ${P.line}; }
.bfm-row.sub .bfm-rowtitle { color: ${P.sub}; }
.bfm-subchip:hover, .bfm-subchip.open { color: ${P.wiz}; }
`;
/* design-2: parchment promoted into THEMES with its current light palette + a
   12th `wiz` key on ALL FOUR P objects. parchment.css stays "" so its render
   path is unchanged (base CSS already paints the light theme); the p field is
   informational/token-parity only. The wiz key is consumed by design-4 in
   darkCSS — adding it here is render-neutral until then. */
const THEMES = {
  parchment: { css: "", p: { bg: FIELD, panel: "#FFFFFF", panel2: "#E7EDF3", line: LINE, soft: "#EFF2EE", ink: INK, sub: "#6B7470", faint: "#8B948E", accent: SIGNAL, btn: INK, btnInk: "#FFFFFF", wiz: "#5B3FA8" } },
  /* design-3: value-only AA contrast retune of the three dark palettes. The
     old faint inks failed WCAG AA on the panel/bg surfaces (~4.08–4.14:1). New
     values (vs each theme's darkest bg, normal-text AA target 4.5:1):
       midnight faint #8493A3 → 5.61:1 (was #6E7B89 4.08)
       ember    faint #A38A74 → 5.68:1 (was #8A7361 4.14)
       arcane   faint #998CBE → 6.02:1 (was #7C6FA0 4.08)
       arcane   accent #A87CF0 → 5.98:1 (was #9B6BE8 4.97)
     No structure change — only color literals moved. */
  midnight: { css: darkCSS({ bg: "#141921", panel: "#1C232E", panel2: "#27303C", line: "#2C3642", soft: "#222A35", ink: "#E6EAF0", sub: "#9AA8B7", faint: "#8493A3", accent: "#6FA8DC", btn: "#E6EAF0", btnInk: "#141921", wiz: "#9B86E0" }) },
  ember: { css: darkCSS({ bg: "#191210", panel: "#231A15", panel2: "#2F2119", line: "#3C2D22", soft: "#2A1F18", ink: "#F2E8E0", sub: "#C2A78F", faint: "#A38A74", accent: "#FF8C2B", btn: "#D64516", btnInk: "#FFFFFF", wiz: "#B98AE0" }) },
  arcane: { css: darkCSS({ bg: "#15121F", panel: "#1E1930", panel2: "#2A2245", line: "#372D55", soft: "#241D3A", ink: "#EAE4F5", sub: "#AB9ECB", faint: "#998CBE", accent: "#A87CF0", btn: "#6B4FA0", btnInk: "#FFFFFF", wiz: "#B79BF0" }) },
};
