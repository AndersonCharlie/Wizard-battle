/* ═══════════════════════════════════════════════════════════════════════
   Battle Front Manager — test harness (the gate).

   1. Bundles src/App.jsx → CJS with esbuild (react/react-dom external).
   2. Mounts it in jsdom with a localStorage-backed window.storage whose get()
      THROWS on missing keys (the app relies on this).
   3. Captures window 'error', 'unhandledrejection', and console.error.
      ANY captured error fails the gate.
   4. Asserts boot clears the "Summoning the war room…" splash, then simulates
      the core flows: fresh onboarding, returning user, tab switches, settings +
      theme switch, war-room council, task complete, task add.
   5. Runs `vite build` as part of the gate.

   Run:  npm test
   ═══════════════════════════════════════════════════════════════════════ */

process.env.NODE_ENV = "production"; // load React's prod build (no dev act() noise; real errors still surface)

import { JSDOM } from "jsdom";
import * as esbuild from "esbuild";
import { createRequire } from "module";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { existsSync, unlinkSync } from "fs";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLE = join(ROOT, "test", ".bundle.cjs");

let HARD = [];
const fail = (m) => { HARD.push(m); console.log("    ✗ " + m); };
const ok = (m) => console.log("    ✓ " + m);
const assert = (cond, m) => (cond ? ok(m) : fail(m));

/* ---------- 1. bundle App.jsx ---------- */
async function bundle() {
  console.log("• bundling src/App.jsx → CJS …");
  await esbuild.build({
    entryPoints: [join(ROOT, "src/App.jsx")],
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile: BUNDLE,
    external: ["react", "react-dom"],
    jsx: "transform",
    loader: { ".jsx": "jsx" },
    logLevel: "silent",
    define: { "import.meta.env.PROD": "true", "import.meta.env.DEV": "false", "import.meta.env.MODE": '"production"' },
  });
  ok("bundle built");
}

/* ---------- shared DOM setup ---------- */
function makeDOM(seed = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  const { window } = dom;

  // localStorage-backed window.storage; get() THROWS on missing keys.
  const store = new Map(Object.entries(seed));
  window.storage = {
    async get(key) { if (!store.has(key)) throw new Error("Key not found: " + key); return { key, value: store.get(key) }; },
    async set(key, value) { store.set(key, String(value)); return { key, value }; },
    async delete(key) { store.delete(key); return { key, deleted: true }; },
    async list(prefix = "") { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)) }; },
  };
  // account bridge stub (exercise the "live" path)
  window.BFM_SYNC = { getEmail: () => "", signIn: async () => ({}), signOut: async () => ({}), isLive: () => true };

  // jsdom gaps the app touches
  window.matchMedia = window.matchMedia || (() => ({ matches: false, media: "", onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }));
  window.Element.prototype.scrollIntoView = function () {};
  window.scrollTo = () => {};
  window.HTMLElement.prototype.requestFullscreen = function () { return Promise.reject(new Error("no-fs")); };
  // never hit the network in the harness
  window.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: { message: "harness-no-network" } }), text: async () => "" });

  // publish to globals so the bundle (which references window/document/fetch) resolves them.
  // Node 26 makes some globals (navigator) read-only getters — assign defensively.
  const setGlobal = (k, v) => {
    try { global[k] = v; }
    catch (e) { try { Object.defineProperty(global, k, { value: v, configurable: true, writable: true }); } catch (e2) {} }
  };
  setGlobal("window", window);
  setGlobal("document", window.document);
  setGlobal("fetch", window.fetch);
  setGlobal("requestAnimationFrame", window.requestAnimationFrame || ((cb) => setTimeout(() => cb(Date.now()), 16)));
  setGlobal("cancelAnimationFrame", window.cancelAnimationFrame || clearTimeout);
  // leave global.navigator as Node's built-in (sufficient for boot; App guards navigator.mediaDevices)

  return dom;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = () => (global.document.getElementById("root").textContent || "");
const q = (sel) => [...global.document.querySelectorAll(sel)];
const byText = (sel, re) => q(sel).find((el) => re.test(el.textContent || ""));
async function click(el) { if (!el) return false; el.dispatchEvent(new global.window.MouseEvent("click", { bubbles: true, cancelable: true })); await sleep(120); return true; }
function typeInto(el, val) {
  if (!el) return false;
  const proto = el.tagName === "TEXTAREA" ? global.window.HTMLTextAreaElement.prototype : global.window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, val);
  el.dispatchEvent(new global.window.Event("input", { bubbles: true }));
  return true;
}

/* node-level unhandled rejections route to the active scenario's error list */
let CUR_ERRS = null;
process.on("unhandledRejection", (r) => { if (CUR_ERRS) CUR_ERRS.push("node.unhandledRejection: " + (r?.stack || r)); });

/* ---------- run one scenario with full error capture ---------- */
async function scenario(name, seed, steps) {
  console.log("\n▶ " + name);
  const errs = [];
  CUR_ERRS = errs;
  const origErr = console.error;
  let dom, root;
  try {
    console.error = (...a) => { errs.push(a.map(String).join(" ")); };
    dom = makeDOM(seed);
    dom.window.addEventListener("error", (e) => errs.push("window.error: " + (e.error?.stack || e.message)));
    dom.window.addEventListener("unhandledrejection", (e) => errs.push("unhandledrejection: " + (e.reason?.stack || e.reason)));

    if (existsSync(BUNDLE)) delete require.cache[require.resolve(BUNDLE)];
    const mod = require(BUNDLE);
    const App = mod.default || mod;
    const React = require("react");
    const { createRoot } = require("react-dom/client");
    const container = global.document.getElementById("root");
    root = createRoot(container);
    root.render(React.createElement(App));
    // Wait for real content: React paints "" → splash → (async load) → app/onboarding.
    for (let i = 0; i < 50; i++) {
      const t = text();
      if (t.length > 40 && !/Summoning the war room/.test(t)) break;
      await sleep(80);
    }
    await steps();
  } catch (e) {
    errs.push("THROWN: " + (e?.stack || e));
  } finally {
    try { if (root) root.unmount(); } catch (e) {}
    console.error = origErr;
    try { if (dom) dom.window.close(); } catch (e) {}
    CUR_ERRS = null;
  }
  // real, non-benign errors fail the gate
  const real = errs.filter((e) => !/harness-no-network|no-fs/.test(e));
  if (real.length) real.forEach((e) => fail(name + " — runtime error: " + e.slice(0, 240)));
  else ok(name + " — no console/window errors");
}

/* ---------- pure-function gate (GM-owned: recurrence + NL due parsing) ----------
   nextRecurDue/parseDue are pure, module-scope, and now named-exported from App.jsx.
   These lock the S2 recurrence-trust math: monthly anchor preservation + the real
   JS Date overflow on "next month" from a 31st. smartCmpStatic is intentionally NOT
   tested here — it's a component-internal closure, not a module export. */
async function pureFns() {
  console.log("\n▶ pure functions (recurrence + due parsing)");
  const dom = makeDOM({}); // sets globals so requiring the bundle is safe
  try {
    if (existsSync(BUNDLE)) delete require.cache[require.resolve(BUNDLE)];
    const mod = require(BUNDLE);
    const { nextRecurDue, parseDue } = mod;
    assert(typeof nextRecurDue === "function", "nextRecurDue is exported for testing");
    assert(typeof parseDue === "function", "parseDue is exported for testing");

    // nextRecurDue — daily/weekly/none + the S2 monthly anchor logic
    assert(nextRecurDue(null, "daily") === null, "nextRecurDue(null) → null");
    assert(nextRecurDue("2026-01-15", "daily") === "2026-01-16", "daily → +1 day");
    assert(nextRecurDue("2026-01-15", "weekly") === "2026-01-22", "weekly → +7 days");
    assert(nextRecurDue("2026-01-15", "none") === null, "unknown recurrence → null");
    assert(nextRecurDue("2026-01-15", "monthly") === "2026-02-15", "monthly → same day next month");
    assert(nextRecurDue("2026-01-31", "monthly") === "2026-02-28", "monthly clamps Jan31 → Feb28 (no anchor)");
    assert(nextRecurDue("2026-02-28", "monthly", 31) === "2026-03-31", "monthly anchor restores Feb28(anchor31) → Mar31");
    assert(nextRecurDue("2026-03-31", "monthly", 31) === "2026-04-30", "monthly anchor clamps Mar31(anchor31) → Apr30");
    assert(nextRecurDue("2026-06-15", "daily") === "2026-06-16", "daily respawn rolls +1");
    assert(nextRecurDue(nextRecurDue("2026-06-15", "daily"), "daily") === "2026-06-17", "daily respawn chains twice without drift");
    assert(nextRecurDue("2026-06-15", "weekly") === "2026-06-22", "weekly respawn rolls +7");
    assert(nextRecurDue("2026-12-31", "monthly") === "2027-01-31", "monthly respawn crosses year boundary");

    // parseDue — passthrough, relative, and the locked overflow trap
    assert(parseDue(null) === null, "parseDue(null) → null");
    assert(parseDue("") === null, "parseDue('') → null");
    assert(parseDue("2026-06-20") === "2026-06-20", "ISO passthrough");
    assert(parseDue("today", "2026-06-15") === "2026-06-15", "today → base");
    assert(parseDue("tomorrow", "2026-06-15") === "2026-06-16", "tomorrow → base+1");
    assert(parseDue("next week", "2026-06-15") === "2026-06-22", "next week → base+7");
    assert(parseDue("in 3 days", "2026-06-15") === "2026-06-18", "in N days → base+N");
    assert(parseDue("3d", "2026-06-15") === "2026-06-18", "Nd shorthand → base+N");
    assert(parseDue("next month", "2026-01-31") === "2026-03-03", "next month from Jan31 → Mar3 (real JS Date overflow, NOT Feb28)");
    assert(parseDue("tuesday", "2026-06-15") === "2026-06-16", "weekday → next Tuesday (base Mon → +1)");
    assert(parseDue("monday", "2026-06-15") === "2026-06-22", "same weekday as base → strictly next week (+7)");
  } catch (e) {
    fail("pure-fn block THREW: " + (e?.stack || e));
  } finally {
    try { dom.window.close(); } catch (e) {}
  }
}

/* ---------- seed for a returning user ---------- */
function returningSeed() {
  const fronts = [
    { id: "f1", order: 0, name: "Client Acquisition", color: "#3D5A80", creature: "merchant", note: "close deals" },
    { id: "f2", order: 1, name: "Lead Scraper", color: "#B07D2B", creature: "goblin", note: "outreach first" },
  ];
  const items = [
    { id: "t1", frontId: "f1", type: "task", title: "Send Kerstin proposal", notes: "", priority: 1, due: null, time: null, estMin: 60, status: "open", createdAt: 1, parentId: null },
    { id: "t2", frontId: "f1", type: "task", title: "Parent task", notes: "", priority: 2, due: null, time: null, estMin: 30, status: "open", createdAt: 2, parentId: null },
    { id: "t3", frontId: "f1", type: "task", title: "A subtask", notes: "", priority: 2, due: null, time: null, estMin: 15, status: "open", createdAt: 3, parentId: "t2" },
    { id: "t4", frontId: "f2", type: "task", title: "Update outreach message", notes: "", priority: 1, due: null, time: null, estMin: 45, status: "open", createdAt: 4, parentId: null },
  ];
  const prefs = { onboarded: true, theme: "parchment", view: "command", activeFront: "all", groqKey: "", fxLevel: "min", mute: true };
  return {
    "bfm-fronts": JSON.stringify(fronts),
    "bfm-items": JSON.stringify(items),
    "bfm-prefs": JSON.stringify(prefs),
  };
}

// Same data but fxLevel:"full" + mute:false so the animation/fx code paths actually run
// (reduced=false) — the min-fx scenario above skips them.
function returningSeedFx() {
  const s = returningSeed();
  s["bfm-prefs"] = JSON.stringify({ onboarded: true, theme: "midnight", view: "command", activeFront: "all", groqKey: "", fxLevel: "full", mute: false });
  return s;
}

/* ═══════════ scenarios ═══════════ */
async function run() {
  await bundle();
  await pureFns();

  await scenario("fresh user → onboarding", {}, async () => {
    assert(!/Summoning the war room/.test(text()), "splash cleared");
    assert(/Welcome to the War Room|Begin orientation/i.test(text()), "onboarding shown for empty store");
  });

  await scenario("returning user → app + flows", returningSeed(), async () => {
    assert(!/Summoning the war room/.test(text()), "splash cleared");
    assert(/BATTLE FRONTS/.test(text()), "main app header rendered");
    assert(!!byText(".bfm-tab", /Command/), "tabs rendered");
    assert(/Send Kerstin proposal/.test(text()), "seeded task visible");

    // tab switches
    for (const t of [/Fronts/, /Priority/, /Calendar/, /Command/]) {
      const tab = byText(".bfm-tab", t);
      await click(tab);
    }
    assert(true, "tab switches did not error");

    // settings + theme switch
    await click(byText("button", /^⚙$/));
    assert(/CONNECTIONS|Settings/.test(text()), "settings modal opened (CONNECTIONS panel)");
    assert(/Account|Sync/.test(text()), "Account & Sync row present");
    await click(byText("button", /Midnight/));
    await click(byText("button", /Arcane/));
    assert(true, "theme switches did not error");
    await click(byText("button", /^Done$/));

    // war room council — open, assert the r3 ✕/Skip controls, close via ✕
    await click(byText("button", /War Room/));
    await sleep(220);
    assert(/ORDER OF MARCH|council|Archmage/i.test(text()), "war room council opened");
    assert(!!q(".bfm-cs-close")[0], "war room ✕ close control present");
    assert(!!byText("button", /Skip/), "war room Skip control present");
    await click(q(".bfm-cs-close")[0]);
    await sleep(160);
    assert(!/ORDER OF MARCH/.test(text()), "war room ✕ closed the council");

    // add a battlefront via the stable modal (r3 fix for the broken button)
    await click(byText("button", /\+ Add battlefront/));
    await sleep(120);
    assert(/New battlefront/.test(text()), "add-front modal opened");
    typeInto(q(".bfm-modal .bfm-input")[0], "Harness Front");
    await sleep(60);
    await click(byText("button", /^Create$/));
    await sleep(160);
    assert(/Harness Front/i.test(text()), "new battlefront created via the modal");

    // delete-front: open the move-then-delete modal from the front's trash control, then cancel
    await click(q('[aria-label="Delete front"]')[0]);
    await sleep(120);
    assert(/Delete /.test(text()), "delete-front modal opened");
    const sel = q('.bfm-modal select')[0];
    if (sel && sel.options.length > 1) {
      const proto = global.window.HTMLSelectElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(sel, sel.options[sel.options.length - 1].value);
      sel.dispatchEvent(new global.window.Event('change', { bubbles: true }));
      await sleep(60);
    }
    const confirmBtn = byText('.bfm-modal button', /Delete|Move|Confirm/) || q('.bfm-modal button').find((b) => /Delete/.test(b.textContent || ""));
    await click(confirmBtn);
    await sleep(160);
    assert(/BATTLE FRONTS/.test(text()), 'board still rendered after move-then-delete (no white-screen)');

    // complete a task (Priority view lists all open tasks)
    await click(byText(".bfm-tab", /Priority/));
    await sleep(120);
    await click(q(".bfm-chk")[0]);
    assert(true, "task complete did not error");
    if (q(".bfm-chk")[1]) await click(q(".bfm-chk")[1]);
    await sleep(150);
    assert(/BATTLE FRONTS/.test(text()), "board still rendered after completing tasks (no white-screen)");

    // knight customization: manual name/personality fields live in Manage fronts (r4)
    await click(byText("button", /^⚙$/));
    await sleep(80);
    await click(byText("button", /Manage battle fronts/));
    await sleep(120);
    assert(/Battle fronts/.test(text()) && /Knight/.test(text()), "manage-fronts shows knight name/personality fields");
    await click(byText("button", /^Done$/));
    await sleep(60);

    // add task via "+ New"
    await click(byText("button", /\+ New/));
    await sleep(150);
    assert(true, "open new-task modal did not error");
  });

  await scenario("returning user → full-fx paths (animations exercised)", returningSeedFx(), async () => {
    assert(!/Summoning the war room/.test(text()), "splash cleared (fx full)");
    assert(/BATTLE FRONTS/.test(text()), "app rendered (fx full)");
    // complete a task (victory fx), switch views (transitions), open + close war room (council fx)
    await click(q(".bfm-chk")[0]);
    await sleep(180);
    await click(byText(".bfm-tab", /Fronts/));
    await sleep(120);
    await click(byText(".bfm-tab", /Priority/));
    await sleep(120);
    await click(byText("button", /War Room/));
    await sleep(280);
    if (q(".bfm-cs-close")[0]) await click(q(".bfm-cs-close")[0]);
    await sleep(220);
    assert(true, "full-fx flows did not error");
  });

  await scenario("no AI key → wizard does not crash", returningSeed(), async () => {
    assert(/BATTLE FRONTS/.test(text()), "app rendered (no-key)");
    const ta = q("textarea").find((e) => /Tell the wizard|order|wizard|proposal/i.test(e.placeholder || "")) || q("textarea")[0];
    if (ta) {
      typeInto(ta, "what should I focus on");
      await sleep(60);
      const sendBtn = byText("button", /Send|Cast|⚡|Speak/);
      if (sendBtn) await click(sendBtn);
      await sleep(200);
    }
    assert(/BATTLE FRONTS/.test(text()), "board still rendered after no-key wizard send (no crash)");
  });

  await scenario("corrupt fronts blob + missing chats key → no crash", { "bfm-items": JSON.stringify([{ id: "x1", frontId: "fX", type: "task", title: "Survivor task", notes: "", priority: 2, due: null, time: null, estMin: 10, status: "open", createdAt: 1, parentId: null }]), "bfm-fronts": "{not valid json", "bfm-prefs": JSON.stringify({ onboarded: true, theme: "parchment", view: "command", groqKey: "", fxLevel: "min", mute: true }) }, async () => {
    assert(!/Summoning the war room/.test(text()), "splash cleared (corrupt fronts)");
    assert(text().length > 20, "rendered something (no white-screen) despite corrupt fronts");
  });

  /* ---------- 5. production build gate ---------- */
  console.log("\n• vite build …");
  try {
    execSync("npx vite build", { cwd: ROOT, stdio: "pipe" });
    ok("vite build succeeded");
  } catch (e) {
    fail("vite build FAILED:\n" + (e.stdout?.toString() || "") + (e.stderr?.toString() || ""));
  }

  try { if (existsSync(BUNDLE)) unlinkSync(BUNDLE); } catch (e) {}

  console.log("\n" + "═".repeat(56));
  if (HARD.length) {
    console.log(`GATE: ❌ FAILED — ${HARD.length} issue(s)`);
    HARD.forEach((h) => console.log("  • " + h.slice(0, 300)));
    process.exit(1);
  }
  console.log("GATE: ✅ PASSED — clean boot, no errors, build green");
  process.exit(0);
}

run().catch((e) => { console.error(e); process.exit(1); });
