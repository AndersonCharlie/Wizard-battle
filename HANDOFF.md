# Battle Front Manager — Build Handoff

Standalone port of the Claude artifact, finalized by Claude Code. This file is the
"what I did + what's left for you" guide. The original briefs (START_HERE.md, SETUP.md,
DEPLOY_PROMPT.md) remain for reference.

---

## Status

**Done & verified (test gate green: clean boot, zero console errors, `npm run build` passes):**

- **AI provider routing** — the wizard now runs on **Groq by default** (uses `prefs.groqKey`,
  no wasted Anthropic call). **Anthropic is optional** via a key in Settings (best quality),
  with automatic Anthropic→Groq failover on quota. No key set → a clear "the wizard needs a
  brain" prompt. Zero-mana local commands (`tryLocalCommand`) still work with no key.
- **Google Calendar** — the Claude-only **MCP path is gone**. Calendar now uses **Google
  Identity Services** (`googleCalendarConnect`, scope `calendar.readonly`), gated on a Google
  OAuth **Client ID** in Settings. No Client ID → graceful local-only calendar. The 2.5s
  auto-sync-on-load popup is removed; it only auto-refreshes after you've connected.
- **Microphone** — the artifact-sandbox branch is gone; real-browser permission only.
  On denial: "Microphone permission denied — check your browser's site settings."
- **Account sync** — `src/sync.js` is a **local-first Supabase driver** that replaces the
  old shim and exposes `window.storage` + `window.BFM_SYNC`. Writes hit localStorage
  instantly and debounce-upsert to Supabase when signed in; it pulls on boot/focus/60s/
  Realtime, last-write-wins per key, with a guarded one-time reload to rehydrate React.
  Supabase URL + **publishable** key are hardcoded (browser-safe; RLS isolates each user).
  A tiny "☁ synced / syncing… / local only" badge sits top-right.
- **PWA** — `public/manifest.webmanifest` + `public/sw.js` (cache shell, network-first for
  data, never caches API traffic) + real PNG icons. Installable via "Add to Home Screen".
- **Desktop (Tauri v2)** — `src-tauri/` scaffold (window "Battle Front Manager", 1280×860,
  min 380×600) + generated `.icns`/`.ico`/PNG icon set. Building the native installer needs
  Rust (see below) — that's the one local step I can't do for you.
- **Test harness** — `npm test` bundles `App.jsx` with esbuild, mounts it in jsdom (with a
  throw-on-missing `window.storage`), fails on ANY console/window error, asserts the boot
  clears the splash, walks the core flows (onboarding, returning user, tabs, settings + theme,
  war room, task complete, add), and runs `npm run build`. One command, hard gate.
- **Quality finalization** — see the CHANGELOG section at the bottom.

---

## Commands

```bash
npm install          # once
npm run dev          # local dev server (http://localhost:5173)
npm test             # the full gate: harness flows + zero-error check + production build
npm run build        # production build → dist/
npm run preview      # serve the production build locally
npm run icons        # regenerate PWA PNG icons from scripts/gen-icons.mjs
npm run tauri build  # native desktop installer (needs Rust — see below)
```

---

## Ship it (the parts that need YOUR sign-in — I can't do these)

### 1. Push to GitHub
A local git repo with commits already exists. Create an empty repo and push:
```bash
gh repo create battle-front-manager --private --source=. --remote=origin --push
# …or, without gh:
git remote add origin https://github.com/<you>/battle-front-manager.git
git push -u origin main
```

### 2. Connect Vercel (continuous deploy on every push to main)
```bash
npx vercel        # log in via browser, link/create the project
npx vercel --prod # first production deploy (or just push to main once linked)
```
Framework preset **Vite**, build `npm run build`, output `dist`. No env vars needed (the
Supabase publishable key is hardcoded and browser-safe). Confirm "production deployments on
push to main" is on. **Note your production URL.**

### 3. The ONE manual Supabase step (sign-in won't work until this is done)
> Go to **supabase.com → your project → Authentication → URL Configuration**.
> Set **Site URL** to your Vercel URL and add `<your-vercel-url>/**` to **Redirect URLs**. Save.

Also confirm **Authentication → Providers → Email** allows sign-ups (default on). The `kv`
table + RLS already exist, so each person who signs in gets their own private workspace.

### 4. Google Calendar (optional — needs Google Cloud)
The code is wired (GIS, read-only). To activate, in **console.cloud.google.com**:
create a project → enable **Google Calendar API** → **OAuth consent screen** (External; add
yourself as a Test user) → **Credentials → OAuth Client ID (Web application)** → add your
Vercel URL (and `http://localhost:5173` for dev) to **Authorized JavaScript origins** →
copy the **Client ID** → paste it in the app: **Settings ⚙ → Connections → Google Calendar
Client ID**. Then **⟳ Sync**.

### 5. Desktop app (Tauri — needs Rust) — now AUTO-UPDATES like the web
The desktop window is configured to **load your live web URL**, so every `git push` updates
desktop too (no rebuilds). **One edit first:** in `src-tauri/tauri.conf.json`, replace
`"url": "https://YOUR-VERCEL-URL.vercel.app"` with your real Vercel URL. Then:
```bash
# install Rust once: https://rustup.rs   (curl https://sh.rustup.rs -sSf | sh)
npm run tauri build   # native installer in src-tauri/target/release/bundle/
```
Because it loads the live URL, it shows the same always-current app + Supabase sync (needs
internet to launch). To go back to a fully-offline bundled build instead, remove that `url`
line (it falls back to the bundled `dist`, which then needs a rebuild to update).

### 6. Phone (PWA)
Open the Vercel URL in mobile Safari/Chrome → Share → **Add to Home Screen**. Launches
full-screen; Supabase sync works in the installed PWA.

---

## Verify one synced brain
Sign in with the same email on web, the installed PWA, and (after building) desktop. Create a
task on one; focus another window — it appears within seconds (boot/focus/Realtime pull).

---

## CHANGELOG (quality finalization)

Planned by a 6-specialist + master-plan-approver workflow, then implemented by sequential
domain agents — **35 changes, 0 skipped**, each individually gated by `npm test` and committed
(see `git log`). Per-domain summary:

**Design (5)** — a `:root`/`.bfm` token layer (semantic colors + type/spacing/radius/shadow
scale; parchment byte-identical at textScale 1); parchment promoted into `THEMES` + a 12th
"wiz" accent token across all four themes; AA-contrast retune of midnight/ember/arcane (ratios
documented in-code); six named font-sizes routed through the type scale; dark static-purple
surfaces routed onto theme tokens.

**Productivity (13)** — natural-language due dates (`parseDue`/`stripDuePhrase`: fri, next
week, tomorrow, eod, "in N days", ISO) in the item modal, quick-add, and zero-mana commands;
**task dependencies** (`deps[]` / parentId / notes heuristic) with blocked tasks sorting after
their blocker; a proactive **"today's first move"** card on Command (WHY line, Start-focus,
Dismiss-for-today); dependency-aware council stats + counsel; `|blocked` marker plus
DEPENDENCIES / DATE-LANGUAGE / FIRST-MOVE rules in the wizard prompt; blocked-aware AI resort +
war suggestions; reschedule + add-with-date local commands; an optional "Blocked by" select.

**Usability (9)** — a focus-trapping `useModalA11y` hook (role=dialog, aria-modal, focus
restore) on all modals; full keyboard support for the confirm/clarify bubbles and onboarding
(Cmd/Ctrl+Enter, Enter, arrows, Esc, autofocus); aria-labels on calendar day/week buttons;
**actionable empty states** (Add a task / Ask the wizard / Brainstorm); ≥44px touch targets via
`@media(pointer:coarse)`; `window.alert` replaced with an inline note; clearer loading/disabled
states (war empty, calendar client-id gate, brainstorm retry).

**Animator (8)** — a self-contained **v26 animation layer**: wizard charge/cast-wave glints,
knight pennant + wave pose, council haze + floor-glow ambience, a richer view-in transition, a
victory ring + check, and hover/active micro-interactions. transform/opacity/filter only;
`will-change` limited to the few ambient layers; CPU-heavy infinite anims gated behind
`@media(min-width:700px)`; every element visible at rest; `prefers-reduced-motion` honored.

> The approver intentionally deferred: the actual Tauri **native build** (needs your Rust
> toolchain) and binary icon generation (done — real `.icns`/`.ico`/PNG set is in `src-tauri/icons/`).
> The sync-status indicator was implemented self-contained in `sync.js` (a ☁ badge), avoiding the
> shared-CSS collision that caused its original deferral.

---

## CHANGELOG — Round 2 (features + polish)

Planned by a 4-specialist team gated by a **Final Critic** (plans AND final code reviewed), then
implemented by sequential domain agents — **35 changes, 0 skipped**, each `npm test`-gated and
committed (see `git log` for `r2(...)` commits). Final critic verdict: "coherent and ships," gate green.

- **Subtask bug fixed (R10)** — wizard-created subtasks now **nest under the referenced parent
  AND inherit the parent's battlefront** (root cause: the create path silently dropped `parentId`
  and never inherited the front; the model also passed a front *name* not an id). The wizard's
  SUBTASKS rule is now strict, and parent-name matching is fuzzier (`Kerstin's work` → the task).
- **Recurring tasks (R9)** — `recurrence`: none / daily / weekdays / weekly / monthly (set in the
  item modal). Completing one spawns the next occurrence; monthly clamps to the last valid day; a
  recurring subtask respawns top-level.
- **Strategic wizard (R8)** — derives live signals (stuck/stale/overdue, duplicate-title clusters,
  heaviest front) and feeds a compact briefing into the wizard so it coaches long-term, not just
  per-task. Zero-mana commands added: "what's stuck", "duplicates".
- **Roaming knights removed (R11)** — the patrol knight and the horse-ride entrance are gone; the
  per-front knights stay and are now more animated/prominent; the roaming **wizard** stays.
- **Animations (R4)** — richer idle (salute/cheer/guard now actually animate, breathe/aura on the
  prominent knights), wizard/council/transition/micro-interaction polish; transform/opacity/filter
  only; reduced-motion safe.
- **Direct front rename (R2)** + **quick "+ Add battlefront" (R5)** in the Fronts view.
- **Skip orientation (R6)** — a skip button in onboarding drops you straight into an empty app.
- **Clearer tasks/subtasks + hover "+" (R3)** — subtask hierarchy is clearer and a "+" appears on a
  task row to quick-add a subtask.
- **Microphone hardened (R7)** — secure-context check, `mediaDevices` guard, per-error messages
  (denied / no-mic / in-use / insecure), and a double-start guard. *Needs your in-browser test:*
- **Cleanup (R12)** — removed dead code (`_legacySeed`, roaming-knight helpers, orphaned state) and
  tightened reliability; `npm test` stays green.
- **Desktop auto-update** — Tauri window loads the live URL (set it post-deploy; see step 5).

### Manual test the harness can't do (please run after deploy / in the live preview)
**Microphone** (Chrome/Edge): click 🎤 → **Allow** → say "what should I focus on" → it should
transcribe + send. Deny then re-click → precise "allow in the address bar" message. Firefox (no
SpeechRecognition) → graceful "no voice magic." Plain `http` (non-localhost) → "needs https."
**Subtasks**: tell the wizard "add subtasks for <a task name>" → they nest under that task in its
front. **Animations / layout**: eyeball on desktop + a narrow window.

### Known follow-ups (minor, non-blocking — flagged by the critic)
- Subtasks with their own due date surface only nested, not as top-level day-view rows (pre-existing).
- Completing a recurring parent that has subtasks respawns the parent only (subtasks stay on the done copy).
