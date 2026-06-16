# Battle Front Manager — Use & Share

The one document to **publish, use, and share** Battle Front Manager. Follow it top to bottom the
first time; after that you only ever need sections 5 (deploys) and 7 (using the app).

> The repo path has spaces, so **always quote it**:
> ```bash
> cd "/Users/charlesanderson/Downloads/Dev & Website/port 3"
> ```

---

## 1. What it is

Battle Front Manager (BFM) is a gamified personal task manager: a Vite + React 18 web app where your
projects are "fronts," your helpers are "knights," and finishing work earns animated battle feedback
(wizard, knight, goblin, dragon, hit-FX). It's **local-first** — everything works offline in the
browser — and *optionally* signs in via a magic-link email to sync the same brain across all your
devices through Supabase. The whole app is essentially `src/App.jsx` with the data/auth/sync layer in
`src/sync.js`.

---

## 2. Go live on Vercel (first-time)

There is **no git remote yet** and **no `vercel.json`** — none is needed (Vite is auto-detected).
Run the test gate first; it must stay green.

```bash
cd "/Users/charlesanderson/Downloads/Dev & Website/port 3"
npm test          # GATE: must print "GATE: ✅ PASSED"
```

### (a) Create the GitHub repo and push

You're already on `main`. Easiest path (GitHub CLI):

```bash
cd "/Users/charlesanderson/Downloads/Dev & Website/port 3"
gh repo create wizard-battle --private --source=. --remote=origin --push
```

Manual alternative (if you don't use `gh` — create an empty repo named `wizard-battle` at
github.com/new first, **no** README/.gitignore):

```bash
cd "/Users/charlesanderson/Downloads/Dev & Website/port 3"
git remote add origin https://github.com/<your-username>/wizard-battle.git
git push -u origin main
```

> The repo currently has two untracked items (`cowork-bridge/package-lock.json`, `supabase/`).
> Commit them before pushing if you want them shipped:
> ```bash
> git add -A && git commit -m "chore: add supabase RLS migration + bridge lockfile"
> ```

### (b) Import to Vercel

1. Go to **vercel.com → Add New… → Project** and import the **`wizard-battle`** repo.
2. Settings (these are usually auto-detected — confirm them):
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - **Install Command:** `npm install`
   - **Environment Variables:** **none required.** (Supabase URL + publishable key are baked into the
     bundle — see section 6.)
3. Click **Deploy**. You get a URL like `https://wizard-battle.vercel.app`.

### (c) Point Supabase Auth at the Vercel domain

Magic-link sign-in redirects to `window.location.origin`, so Supabase must trust your Vercel domain:

- Supabase Dashboard → **Authentication → URL Configuration**
  - **Site URL:** `https://wizard-battle.vercel.app` (your real domain)
  - **Redirect URLs:** add `https://wizard-battle.vercel.app` (and any custom domain / preview
    domains you want links to work from)

Until you do this, magic-link emails will bounce users to the wrong place.

---

## 3. Make it safe to share — REQUIRED before sharing

The browser app talks to Supabase with the **publishable (anon) key**, which is fine to ship — *but
only because Row-Level Security isolates each user.* Without RLS, any signed-in user could read or
overwrite everyone else's data. **Do these two steps before sending the link to anyone.**

### 3.1 Apply the RLS migration

Full instructions: **`supabase/README.md`**. SQL: **`supabase/migrations/20260615000000_kv_multitenant_rls.sql`** (idempotent — safe to re-run).

**Fastest (SQL editor):** Supabase Dashboard → **SQL Editor → New query** → paste the entire contents
of that `.sql` file → **Run**.

**Or via CLI:**
```bash
cd "/Users/charlesanderson/Downloads/Dev & Website/port 3"
supabase link --project-ref ettowlijqezephiuhydn
supabase db push
```

Verify it took (run in the SQL editor):
```sql
select relrowsecurity, relforcerowsecurity from pg_class where relname = 'kv';  -- both should be t
select policyname, cmd from pg_policies where tablename = 'kv';                 -- kv_owner_rw, ALL
```

### 3.2 Enable open magic-link signups

So friends can create accounts just by clicking their first link:

- **Authentication → Providers → Email:** enable **Email** (magic-link / OTP is on by default).
- **Authentication → Sign In / Providers → "Allow new users to sign up":** keep **ON**.
- *(Optional, smoother)* turn **"Confirm email" OFF** so the first magic-link click signs a brand-new
  friend straight in.

**Why this is the whole security story:** the app ships the publishable key in plain JS (anyone can
read it — that's expected). Tenant isolation comes *entirely* from the `kv_owner_rw` policy
(`auth.uid() = user_id`). The **service-role key is never in the web app** (only the local Cowork
bridge — section 8).

---

## 4. Share with friends

Just send them the URL: `https://wizard-battle.vercel.app`.

What a friend experiences:
1. **Lands and plays immediately** — the app is local-first, so it runs with zero setup. First visit
   shows orientation / onboarding, then they're on the board.
2. **Their data is private to their browser** until they choose to sign in. No account needed to use it.
3. **Optional sync across devices:** Settings (⚙) → **Account & Sync** → enter email → tap the
   magic link in their inbox. From then on, the same fronts/tasks/notes load on every device they
   sign in on.
4. **Optional AI wizard:** each person pastes their own free Groq key (section 7).

**Nothing is owner-specific.** Every synced row is scoped to the signed-in user's `auth.uid()` — there
is no hardcoded owner anywhere in the app. A new signup gets a fresh, empty store and their own
orientation. (The only known wrinkle is cosmetic — see section 10.)

---

## 5. How deploys work (ongoing)

Once the repo is connected to Vercel, deploys are automatic via Git:

- **Push to `main` → Production** (updates the live URL everyone uses).
- **Push any other branch → a Preview URL** (a private, shareable build for testing).

Your everyday ship loop:
```bash
cd "/Users/charlesanderson/Downloads/Dev & Website/port 3"
npm test                                   # keep the gate green
git add -A && git commit -m "describe your change"
git push                                    # main → production; branch → preview
```

That's it — Vercel rebuilds and redeploys on every push.

---

## 6. Env-var / redeploy notes

- **Supabase URL + publishable key are *baked into the bundle*** — they're hardcoded constants in
  **`src/sync.js`** (`SUPABASE_URL`, `SUPABASE_KEY`), *not* read from `.env`. To change Supabase
  projects you must edit those two lines, then rebuild + redeploy (commit & push).
  > (Older docs — `README.md`, `CONNECT.md` — mention `VITE_SUPABASE_*` env vars. That's stale; the
  > live code uses the hardcoded constants in `src/sync.js`.)
- **The Cowork HTTP function `/api/mcp`** referenced in `supabase/README.md` does **not exist in this
  repo** yet — only the local stdio bridge does (section 8). If you later add it, its env
  (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) would need to change ⇒ redeploy.
- **Service-role key is NEVER in the web app or Vercel** — it lives only in the local Cowork bridge's
  environment (section 8). Treat it like a password.
- **Groq / Anthropic AI keys are user-pasted** into Settings and stay in each user's browser — they
  are **not** build-time config, so changing them needs **no redeploy**.

---

## 7. Using the app — quick tour

- **Fronts & knights:** Fronts are your projects/areas. Assign a **knight** (helper/persona) to a
  front to give it character. Create fronts from the board; the onboarding wizard sets up your first.
- **Tasks & events:** Add tasks to a front; events are time-anchored items. Check off tasks to earn
  battle feedback animations.
- **Subtasks:** Break a task into a checklist of subtasks.
- **Due dates & recurrence:** Set due dates; recurring tasks auto-spawn the next occurrence when
  completed in the app.
- **The wizard (AI):** Paste a **free Groq key** (console.groq.com → API Keys → starts with `gsk_`)
  into Settings (⚙) → CONNECTIONS → Groq AI key. The wizard can then chat, plan, and run councils.
  Without a key, everything except the AI chat still works.
- **War room / council:** A focused view to triage across fronts and run AI "councils" on what to do
  next.
- **Focus mode / notepad:** A distraction-light mode with a scratch notepad for heads-down work.
- **Calendar:** A calendar view of your dated tasks/events.

---

## 8. Connect Claude Cowork (optional)

You can let a Claude Cowork project read/write your live BFM data (add/complete/reschedule tasks &
fronts) through the local MCP bridge. Full walkthrough: **`cowork-bridge/README.md`**.

In short: it runs `cowork-bridge/server.mjs` on your machine with three env vars
(`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `BFM_USER_ID`) and exposes 10 tools (`bfm_get_state`,
`bfm_add_task`, `bfm_complete_task`, …). It uses the **service-role key**, so it stays on your machine
only and is scoped to your single user.

> Heads-up: that README's example `args` path (`/Users/charlesanderson/Downloads/port 3/…`) is stale —
> use the real, quoted absolute path
> `"/Users/charlesanderson/Downloads/Dev & Website/port 3/cowork-bridge/server.mjs"`.

---

## 9. Manual smoke checklist (before you publish)

The test gate (`npm test`) confirms a clean boot + green build, but these need a **real human in a
real browser** and can't be automated:

- [ ] A **real magic-link email actually arrives** and signs you in (check spam; confirm the Vercel
      domain is in Supabase's Site URL + Redirect URLs).
- [ ] **A real Groq reply** comes back in the wizard after pasting a `gsk_` key.
- [ ] **Mobile layout** looks right on a phone; "Add to Home Screen" behaves like an app.
- [ ] **Cross-device sync:** sign in on two devices, change a task on one, see it appear on the other
      (within ~a few seconds via Realtime, or on focus/60s poll).
- [ ] **First-time friend flow:** open the production URL in a fresh/incognito browser — orientation
      runs, you can use it with no account, and signing in creates a brand-new empty store (you do
      **not** see anyone else's data — proves RLS is on).

---

## 10. Known / optional follow-ups

These are **out of scope** here and don't block sharing:

- **Click-battle interaction & scene-staging animations** are **not yet landed** — the static graphics
  (wizard, knight, goblin, dragon, hit-FX) are in; the interactive battle is a future enhancement.
- **Onboarding flash on a brand-new device** is **cosmetic only.** The onboarding gate is device-local
  (`!prefs.onboarded && fronts.length === 0`), so a returning user signing in on a *new* device may
  briefly see onboarding until the cloud pull completes and the app reloads. No data is lost.
- **Minor robustness smells** noted for later (not fixed here): inline-defined views remount on each
  tick (possible focus loss while typing); `window.storage.get()` throws on a missing key (swallowed
  by `loadKey`). Neither affects normal use.
