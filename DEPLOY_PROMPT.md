# Paste this ENTIRE file into Claude Code (run it with this project folder open)

You are deploying a Vite + React app called **Battle Front Manager** (in this folder, ported from a Claude artifact). It already runs locally. Turn it into a **shareable, multi-user web app** with **account-based cross-device sync** (Supabase) and the wizard AI via **Groq**, deployed so that **every future code change auto-deploys to all users**. Complete **Phase 1** fully. Do **Phase 2 only if I explicitly say "do Phase 2."**

## My credentials (already set up — RLS is on, the `kv` table exists with an "own rows" policy)
- **Supabase URL:** `https://ettowlijqezephiuhydn.supabase.co`
- **Supabase publishable key:** `sb_publishable_mhUYWCK0oBiTQI7uiM42_g_JZ6HD0zj`

Browser-safe (publishable key + RLS), so **hardcode them in the client** — no `.env`, no Vercel env vars. Never use a "secret" key.

---

# PHASE 1 — Shareable web app + per-account sync + auto-deploy

## 1. Dependencies
- `npm install`
- `npm install @supabase/supabase-js@latest` (must accept `sb_publishable_` keys)

## 2. Create `src/sync.js` — local-first storage driver that REPLACES the shim
Initialize the Supabase client with the hardcoded URL + key.

Expose `window.storage` matching what `src/App.jsx` already calls:
- `get(key)` → `{ key, value }`, **throws if missing** (the app relies on this); `set`, `delete`, `list(prefix)`.

Behavior:
- Every op reads/writes **localStorage immediately** (supersedes `src/shim.js`) so the UI never blocks.
- `set` also: bump a local timestamp map (`__kv_meta`) and, **only when signed in**, queue a **debounced (1.5s) upsert** to `kv` as `{ user_id, key, value, updated_at }`.
- **Pull (only when signed in):** on boot, on window `focus`, on a **60s interval**, and via **Supabase Realtime** on `kv` filtered to this user. If a row's `updated_at` beats the local `__kv_meta`, overwrite localStorage and bump the map. When a pull changes keys, do a **guarded one-time reload** (sessionStorage flag prevents loops) to rehydrate React. Acceptable for personal use.

Auth + the bridge the app's Settings UI already expects:
```js
window.BFM_SYNC = {
  getEmail: () => currentUser?.email || localStorage.getItem("__acct_email") || "",
  signIn: async (email) => { localStorage.setItem("__acct_email", email); return supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } }); },
  signOut: async () => { localStorage.removeItem("__acct_email"); await supabase.auth.signOut(); },
};
```
On `supabase.auth.onAuthStateChange`: set `currentUser`, store email, **push all existing `bfm-*` localStorage keys to `kv`** (initial sync of current data), then pull.

## 3. Update `src/main.jsx`
Import `./sync.js` **first**, before `App`, so `window.storage` + `window.BFM_SYNC` exist before React mounts. **Remove** the `./shim.js` import.

## 4. AI provider (web build = Groq by default)
`src/App.jsx` already has `callClaude`, `callGroq`, reads `prefs.groqKey`, with Claude→Groq failover. In the web build there's no injected Anthropic auth, so route the wizard through **Groq directly using `prefs.groqKey`** when no Anthropic key is set (don't waste a failed Claude call first). Keep the "wizard needs a brain" prompt when `prefs.groqKey` is empty. **Do not touch** `tryLocalCommand` (zero-key local commands must keep working).

## 5. Deploy via GitHub so updates are AUTOMATIC (important)
Do NOT do a one-off CLI deploy. Set it up so every future `git push` auto-deploys to all users:
- `git init`, commit everything (add a `.gitignore` for `node_modules` and `dist`).
- Create a GitHub repo and push. Use `gh repo create` if the GitHub CLI is available; otherwise tell me to create an empty repo at github.com/new and give me the exact `git remote add origin … && git push -u origin main` lines. I'll authenticate to GitHub once when prompted.
- Connect the repo to Vercel for continuous deployment: run `npx vercel` and link/create the project (I'll log in via browser), set it to auto-deploy the `main` branch (Framework: Vite, Build: `npm run build`, Output: `dist`). Confirm "production deployments on push to main" is enabled.
- Print the **live production URL** on its own labeled line.

## 6. The ONE manual step only I can do (print these exact words)
> Go to **supabase.com → your project → Authentication → URL Configuration**. Set **Site URL** to `<the Vercel URL>` and add `<the Vercel URL>/**` to **Redirect URLs**. Save. (Sign-in won't work until this is done.)

## 7. Sharing with other people — confirm it already works
The `kv` table's RLS (`auth.uid() = user_id`) **isolates every user automatically**: anyone who opens the URL and signs in with their own email gets their **own private workspace**; nobody sees anyone else's data. No code changes needed for this. Confirm Supabase **Authentication → Providers → Email** allows new sign-ups (default on). Note for me: free-tier email is rate-limited (~a few/hour) and may hit spam — fine for a handful of friends. Each user adds their **own free Groq key** in Settings for the wizard.

## 8. Verify
- `npm run build` passes; production URL is live; pushing to `main` triggers a redeploy.
- Tell me to: open the URL → Settings (⚙) → Account & Sync → email → magic link → paste my Groq key → create a task → open the same URL on my phone signed in with the same email and confirm it syncs.
- Confirm the app boots past the "Summoning the war room…" splash.

---

# UPDATING LATER — how new code reaches everyone automatically
Once Phase 1 is done, deployment is automatic on push. The only manual hop is getting new code from the Claude artifact into this repo. Two ways:
1. **Fastest:** when I have a new `App.jsx` from the artifact, I run you (Claude Code) and say "replace src/App.jsx with this and push." You commit + push; Vercel redeploys; every user gets it on next load.
2. **Cleanest long-term:** we do future feature work HERE in this repo via Claude Code instead of the artifact, so changes go straight to GitHub → Vercel with no copy step.
Either way, users never reinstall — they just reload.

---

# PHASE 2 — Google Calendar live sync (OPTIONAL — only if I say "do Phase 2")
Pulls my real Google Calendar events in. Needs a Google Cloud OAuth setup only I can click through; you write the code + give me the exact steps.
- Google Identity Services token client, scope `https://www.googleapis.com/auth/calendar.readonly`; a "Connect Google Calendar" action that fetches ~35 days of events, maps them to the app's `gcal.events` shape `{ id, date:"YYYY-MM-DD", time, title, calendar }`, auto-refreshes on focus + interval; replace the artifact's MCP `callClaudeGcal` for the web build.
- Then print exact Google Cloud Console steps: create project → enable Google Calendar API → OAuth consent screen (External, add my email as Test user) → OAuth Client ID (Web app) → add my Vercel URL to Authorized JavaScript origins → paste Client ID into code → push (auto-redeploys).

# Rules throughout
- Keep ALL existing features working (council, knights, focus, themes, undo, subtasks, bug log, CONNECTIONS panel).
- After changes, boot the app once to confirm it doesn't hang on the splash.
- Publishable key is safe to embed; never commit a secret key.
- Fix and re-verify before reporting done.
