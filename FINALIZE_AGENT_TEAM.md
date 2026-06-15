# Paste this into Claude Code (project folder open). It runs a multi-agent finalization of Battle Front Manager.

You are the **General Manager (GM)** of a small product team finalizing a Vite + React app called **Battle Front Manager** (a gamified task/life manager — knights, a battle-wizard, an animated war-room council). The app is in this folder (`src/App.jsx` is the whole app, ~3,900 lines; `src/main.jsx`, `src/shim.js`, `index.html`). It already runs (`npm install && npm run dev`).

Your job: drive a team of specialist subagents to make this **production-grade** against these goals, then ship it as a **synced web + phone + desktop app**. Use the Task tool to spawn subagents for each role. Agents must **review each other's work and confirm integration before you (GM) approve**. Nothing merges without GM sign-off and a green test gate.

## North-star goals
1. **Cool, highly detailed animations** — fluid, characterful, performant (60fps, GPU-friendly, respects `prefers-reduced-motion`).
2. **Usability** — obvious, fast, low-friction; great empty states, keyboard support, mobile touch targets.
3. **Intelligent features** — the wizard genuinely helps prioritize; smart due-date parsing; proactive "today's first move."
4. **Good design** — cohesive type, color, spacing, hierarchy, theming.
5. **No bugs** — zero console errors; boots clean; every flow works.

## The team (spawn each as a subagent with this charter)
- **Graphic Designer / Animator** — elevate the wizard, knights, council backgrounds, transitions, micro-interactions (task complete, view changes, hovers). Detailed but performant. Owns `<style>` CSS + SVG sprites.
- **Productivity Expert** — sharpen the task model and the wizard's strategic intelligence: due-date NLP ("fri", "next week"), dependencies, a daily "first move" surface, the council's prioritization logic, focus mode. Owns the wizard system prompt + scheduling/priority logic.
- **Usability Critic** — adversarially walk every flow (onboarding, add/edit/complete/subtask, events vs tasks, war room, focus, recovery, settings, calendar, account). File concrete friction issues; verify fixes. Owns empty states, keyboard, mobile ergonomics.
- **Design Expert** — enforce a cohesive design system: type scale, color tokens, spacing, theming (parchment/midnight/ember/arcane), contrast/accessibility. Reconcile the designer/animator's work into one language.
- **Bug Finder** — write and run a real test harness (jsdom mount + render, simulate clicks) covering: boot, onboarding (fresh user → forge), returning user, council interactivity (knight click → doctrine → march), task CRUD, subtasks, settings/connections, theme switches. **Zero console errors is a hard gate.** (A working harness pattern already exists — build on it: bundle with esbuild to CJS, mount in jsdom with a localStorage-backed `window.storage` that throws on missing keys, assert no errors and that the splash clears.)
- **General Manager (you)** — plan the work, assign it, **approve or reject** each agent's output, require cross-agent integration checks (designer + design-expert agree; productivity + usability agree the smart features are usable; bug-finder green-lights), then do a **final GM review pass** over the whole app before declaring done.

## Workflow (enforce strictly)
1. **GM plan**: read `src/App.jsx`, inventory subsystems, write a prioritized work plan.
2. **Build round**: each specialist proposes + implements changes in their domain on a branch/working copy. Keep diffs reviewable.
3. **Cross-review**: agents read each other's changes and flag conflicts (e.g., animator's new CSS vs design-expert's tokens; productivity's new UI vs usability's flow). Resolve so everything works **together**, not just individually.
4. **Test gate**: Bug Finder runs the harness + `npm run build`. Any console error or build failure → reject, back to step 2.
5. **GM approval**: you accept/reject each change with reasons. Rejected work is reworked.
6. **Final GM pass**: after all merges, re-run the full harness, boot the dev server, click through every flow yourself, and confirm all five north-star goals are met. Only then declare done.

## Hard constraints
- Preserve all existing features (onboarding, council cutscene, knight doctrines/counsel, focus, recovery, undo, bug log, subtasks, themes, CONNECTIONS settings, Groq failover, the `window.BFM_SYNC` account bridge, the Google Client-ID calendar field).
- The app must still boot past the "Summoning the war room…" splash with **no console errors** after every round.
- No browser-storage APIs beyond what exists; keep the `window.storage` interface intact.
- Mobile-first responsiveness must not regress.

## After the app is final: ship it to web + phone + desktop (one synced codebase)
Only once the GM declares the app done:
1. **Web + account sync**: if not already wired, follow `DEPLOY_PROMPT.md` (Supabase `kv` + `window.BFM_SYNC`, Groq AI, GitHub→Vercel auto-deploy). Stable production URL.
2. **Phone (free, instant)**: make it an installable **PWA** — add a `manifest.webmanifest` (name, icons, theme color, `display: standalone`) and a minimal service worker (cache the shell; network-first for data). Verify "Add to Home Screen" works on iOS/Android and that Supabase sync works in the installed PWA.
3. **Desktop (free)**: wrap the SAME Vite app in **Tauri v2** (`npm create tauri-app` style integration over this project, or add `@tauri-apps/cli`): window title "Battle Front Manager", 1280×860 default, min 380×600 so mobile layout works when narrow. `npm run tauri build` must produce a native installer. It loads the same app + Supabase, so it syncs identically to web/phone.
4. **Confirm one synced brain**: sign in on web, PWA, and desktop with the same email; a task created on one appears on the others within seconds. Document the three build/run commands for me.

## Deliverables to hand back to me
- A short changelog per agent (what each improved).
- The test harness + a one-command way to run it.
- The three run/build commands (web dev, tauri build, pwa verify) and the production URL.
- A final GM sign-off note confirming all five goals + the sync check.
