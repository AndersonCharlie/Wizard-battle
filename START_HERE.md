# START HERE — Battle Front Manager: full context + finalization mission
### (Hand this whole file to Claude Code. It is the complete brief. The app is `src/App.jsx` in this folder.)

---

## 0. FOR CLAUDE CODE (Opus 4.8) — how to operate

You are the **General Manager and lead engineer** finalizing a real, working app. This document is your entire context — the conversation that produced this app is not available to you, so everything you need is here.

**Work to your strengths as a high-capability model:**
1. **Read everything first.** Read this whole file, then read `src/App.jsx` (~3,900 lines, the entire app) end to end before changing anything. Build a complete mental model. Do not act on partial understanding.
2. **Plan before coding.** Produce a written, prioritized plan. Identify subsystems, risks, and the order of work. Show it, then execute.
3. **Use parallel subagents (the team in §5).** Spawn specialist subagents, let them work in their domains, then make them cross-review each other before you approve. This is explicitly desired.
4. **Self-verify relentlessly.** After every change, run the test harness (§6). Zero console errors and a clean boot are non-negotiable gates. Never report something done you haven't verified.
5. **High autonomy on reversible work, ask only on irreversible.** Make code changes, run builds, write tests freely. Stop and ask the user ONLY for things you cannot do: signing into Vercel/Supabase/GitHub/Google, approving OAuth, anything spending money. List those clearly when you reach them (§9).
6. **Iterate to the bar, don't stop at "compiles."** "Done" means the five goals in §4 are genuinely met and the final GM pass (§7 step 6) passes — not merely that the build succeeds.
7. **Preserve everything that works.** This app has 25 iterations of features behind it (§3). Do not regress them. When in doubt, test the flow.

---

## 1. What this is

**Battle Front Manager** is a gamified personal task / life-management web app. The user organizes their life into **"battle fronts"** (areas of focus), each guarded by a pixel-art **knight**. A fiery **battle-wizard** acts as an AI chief-of-staff that physically operates the UI (casts spells to complete/delete tasks, roams, reacts). The centerpiece is an animated, cinematic **war-room council** where the knights report on their fronts and help the user prioritize, and the wizard gives the final ruling.

It is built to be genuinely useful (real prioritization intelligence) AND delightful (heavy, characterful animation). Both halves matter equally.

**The user** is a solo performance-marketer/operator running a one-person agency, pushing toward consistent revenue. He uses this as his daily operating system. He values: direct/no-fluff output, real strategic pushback, reliable memory, low cost, and a fun, polished experience.

---

## 2. Architecture & the boundaries already learned (don't relearn these)

- **Single-file app:** `src/App.jsx` is the whole thing (React 18, no router, inline `<style>` block holding all CSS, inline SVG sprites). `src/main.jsx` boots it; `src/shim.js` provides `window.storage` over localStorage; `index.html` loads fonts (Barlow + JetBrains Mono).
- **Storage abstraction:** all persistence goes through `window.storage` (`get` throws on missing key, `set`, `delete`, `list`). This single choke point is why cloud sync is a driver swap, not a rewrite.
- **AI layer:** the wizard calls an LLM. `callClaude` (Anthropic) and `callGroq` (Groq, OpenAI-compatible) exist with **automatic Claude→Groq failover** on quota/limit errors. There is a **zero-LLM local command engine** (`tryLocalCommand`) that handles common commands (war room, focus, done/delete/undo, sync) with no API call — keep it working.
- **Account bridge:** the app reads `window.BFM_SYNC` (if present) to power its Settings → Account row (email magic-link sign-in, sync status). When absent (e.g. inside a Claude artifact sandbox) it shows "local only." The deployed web build provides `window.BFM_SYNC`.
- **Calendar:** the app has a Google Calendar connect path via **Google Identity Services** (`googleCalendarConnect`, scope `calendar.readonly`) gated on a user-provided **OAuth Client ID** (Settings field `prefs.gcalClientId`). It maps events to `{id,date:"YYYY-MM-DD",time,title,calendar}`.
- **Hard-won facts:** (a) A Claude **artifact sandbox cannot reliably reach external databases or do OAuth redirects**, so the deployed web app is the only real synced surface — don't try to make an artifact sync. (b) The Supabase **publishable key is browser-safe** when RLS is on (it's designed to ship in client bundles); never use a secret key client-side. (c) Supabase **RLS (`auth.uid() = user_id`) isolates every user**, so the same deployed URL is safely multi-user — each person who signs in gets their own private data.

---

## 3. Feature inventory (all currently working — preserve)

Four views (Command / Fronts / Priority / Calendar). Tasks AND events (distinct types). **Subtasks** (parentId, progress chips, manage in the item modal). Priorities stored as numbers (1=P1 urgent, 2, 3). Due dates. **Onboarding/orientation**: a fresh user (empty data) gets an animated, wizard-led setup — welcome → paste free Groq key → optional Google Calendar → questions (goals / fronts / urgent / blockers) → an AI "forge" step that generates their fronts + tasks → drops into the app. **The seed is intentionally empty** so new users and shared links never see anyone else's tasks. **War-room council cutscene**: letterbox bars, a stone hall with vaulted ceiling, braziers, a grand banner, stained-glass light beams, drifting dust, a round table with an SVG **war map** (flag markers sized by open-task count, pulsing when overdue), the wizard at the head, knights arced around it. **Knights have doctrines** (Momentum/Focus/Relationships/Revenue/Leverage/Systems/Craft/Consistency) and give **data-driven counsel** (read their front's real tasks and advise specifically). Clicking a knight shows its doctrine + counsel + a **"March on this front"** button. The council has an **ORDER OF MARCH** panel (ranked fronts), a **FIRST STRIKE** callout, the wizard's reasoned ruling, and a **"speak to the council" input** that routes to the wizard. Council resumes mid-session if reloaded. **Knight progression**: top-priority fronts' knights get glowing rune-swords; armor upgrades (gold trim, crests) as tasks complete. **Lively idle**: knights cycle 8 behaviors (salute, patrol, cheer, guard, sharpen, smoke, breathe) on randomized timing; the wizard floats with an aura, orb pulse, sparkles, blink. **fx system**: fireball deletes (task incinerates), **victory burst** on completion (checkmark + spark ring), luck shower, potion-to-cauldron, momentum meter, slashes, meteors, a roaming wizard with beams/telekinesis/dragon. **Focus mode**, **emergency recovery**, **undo stack**, **bug log** (Settings → 🐞), **themes** (parchment/midnight/ember/arcane), **CONNECTIONS settings** (Account & Sync, Google Calendar + Client ID, Groq key), Groq auto-failover, "open my web app" link. Mobile-responsive throughout.

**Design language to stay consistent with:** pixel-art SVG sprites (`shapeRendering="crispEdges"`), Castle-Crashers-inspired-but-original knights (tall colored helm, white V-crest, dark visor with glowing eyes, colored cross on tunic, pauldrons, crested shield, oversized sword), an archmage wizard (pointed hat with stars, beard, staff with glowing orb, robe), warm parchment/gold council palette, CSS-variable theming.

---

## 4. The five goals (the bar for "done")

1. **Cool, highly detailed animations** — fluid, characterful, 60fps, GPU-friendly (transform/opacity), honor `prefers-reduced-motion`.
2. **Usability** — obvious and fast; strong empty states, keyboard support, generous mobile touch targets, no dead-ends.
3. **Intelligent features** — the wizard genuinely helps prioritize; add due-date NLP ("fri", "next week", "tomorrow"), task dependencies, a proactive "today's first move" surface on load, and sharper council logic.
4. **Good design** — one cohesive system: type scale, color tokens, spacing rhythm, hierarchy, all four themes polished, accessible contrast.
5. **No bugs** — zero console errors, clean boot, every flow works on desktop + mobile.

---

## 5. The agent team (spawn as subagents; you are the GM)

- **Graphic Designer / Animator** — elevate wizard, knights, council backgrounds, view transitions, micro-interactions. Detailed but performant. Owns CSS + SVG.
- **Productivity Expert** — task model + wizard intelligence: due-date NLP, dependencies, "today's first move," council prioritization, focus mode. Owns the wizard system prompt + scheduling/priority logic.
- **Usability Critic** — adversarially walk EVERY flow; file concrete friction; verify fixes. Owns empty states, keyboard, mobile ergonomics.
- **Design Expert** — enforce a cohesive design system; reconcile the animator's work into one language; own theming + accessibility.
- **Bug Finder** — own the test harness (§6); zero console errors is a hard gate.
- **General Manager (you)** — plan, assign, **approve/reject** with reasons, require cross-agent integration checks, then a **final GM pass** over the whole app.

---

## 6. Test harness (build it, gate on it)

Create a real harness and run it after every change:
- Bundle `src/App.jsx` to CJS with esbuild (`--platform=node --format=cjs --external:react --external:react-dom`).
- Mount in **jsdom** with React 18 `createRoot`. Provide a localStorage-backed `window.storage` whose `get` **throws on missing keys** (the app depends on this).
- Capture `window` `error` events and unhandled rejections — **any error fails the gate.**
- Assert: app boots past the "Summoning the war room…" splash; then simulate clicks to cover: onboarding (fresh/empty store → walk questions → forge → app populated), returning user (store with fronts/items/`onboarded:true` → no onboarding, data shows), council (open war room → ORDER OF MARCH renders → click a knight → doctrine badge + March button → march exits to front view), task add/complete/delete, subtasks, settings/CONNECTIONS rows render, theme switch.
- Also run `npm run build` as part of the gate.
Provide a one-command way for the user to run the whole suite.

---

## 7. Workflow (enforce strictly)
1. **GM plan** — read app, inventory, prioritized plan.
2. **Build round** — specialists implement in their domains; reviewable diffs.
3. **Cross-review** — agents read each other's changes, flag conflicts (animator CSS vs design tokens; new smart UI vs usability flow), resolve so it all works **together**.
4. **Test gate** — Bug Finder runs harness + build; any failure → rework.
5. **GM approval** — accept/reject each change with reasons.
6. **Final GM pass** — re-run full suite, boot dev server, click through every flow, confirm all five §4 goals. Only then: done.

---

## 8. Ship it: web + phone + desktop, one synced codebase (after the app is final)

**Credentials (already created by the user; RLS is ON; the `kv` table exists):**
- Supabase URL: `https://ettowlijqezephiuhydn.supabase.co`
- Supabase publishable key (browser-safe, hardcode it — no `.env` needed): `sb_publishable_mhUYWCK0oBiTQI7uiM42_g_JZ6HD0zj`
- Table already created:
```sql
create table kv (
  user_id uuid references auth.users not null,
  key text not null, value text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table kv enable row level security;
create policy "own rows" on kv for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

**8a. Web + account sync.** `npm install @supabase/supabase-js@latest`. Create `src/sync.js`: a **local-first** storage driver replacing `src/shim.js` that exposes `window.storage` (same interface) reading/writing localStorage immediately, and when signed in, debounced-upserts each key to `kv` and pulls on boot + window focus + 60s interval + **Supabase Realtime** (filtered to the user); guarded one-time reload on a pull that changes keys. Expose `window.BFM_SYNC = { getEmail, signIn(email)→signInWithOtp({email,options:{emailRedirectTo:location.origin}}), signOut }`. On auth change, push all existing `bfm-*` keys then pull. Import `sync.js` first in `main.jsx`; remove the `shim.js` import. **AI for the web build:** route the wizard through **Groq by default** using `prefs.groqKey` (don't waste a failed Claude call); keep Anthropic optional via an added key; keep `tryLocalCommand` working.

**8b. Deploy with auto-updates.** `git init`, push to a GitHub repo (use `gh` if available, else give the user the exact remote+push commands), connect to **Vercel** for continuous deployment of `main` (Vite preset, build `npm run build`, output `dist`). Every push auto-deploys to the **same stable production URL**. After deploy, tell the user to set **Supabase → Authentication → URL Configuration**: Site URL + redirect = the Vercel URL (sign-in needs this).

**8c. Phone (free, instant) — PWA.** Add `manifest.webmanifest` (name "Battle Front Manager", standalone display, theme color, 192/512 icons) + a minimal service worker (cache the app shell, network-first for data). Verify "Add to Home Screen" + that Supabase sync works in the installed PWA.

**8d. Desktop (free) — Tauri v2.** Wrap this same Vite app in Tauri (add `@tauri-apps/cli`, init, point to the Vite dev/build). Window title "Battle Front Manager", default 1280×860, min 380×600 (so the mobile layout works when narrow). `npm run tauri build` must produce a native installer. It loads the same app + Supabase → syncs identically.

**8e. Verify one brain.** Sign in on web, PWA, and desktop with the same email; a task created on one appears on the others within seconds. Document the run/build commands.

**8f. Google Calendar (optional, needs the user's Google Cloud setup).** The connect code exists (`googleCalendarConnect`, GIS). To activate: the user creates a Google Cloud project → enables Calendar API → OAuth consent (External, themselves as test user) → OAuth Client ID (Web app) with the Vercel URL as an Authorized JavaScript origin → pastes the Client ID into Settings (or hardcode it). Give them these exact steps; you can't do the Cloud Console clicks.

---

## 9. What only the user can do (surface these clearly when reached)
Signing into Vercel, Supabase, GitHub, and Google; approving OAuth consent; any Google Cloud Console setup. Everything else (code, tests, builds, config) is yours.

## 10. Hand back to the user
A per-agent changelog; the one-command test runner; the run/build commands (web dev, `tauri build`, PWA verify) and the production URL; a final GM sign-off confirming the five goals + the cross-surface sync check.
