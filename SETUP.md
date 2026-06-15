# Battle Front Manager — Complete Setup (one place, start to finish)

Everything to take the app from this folder to a free, account-synced tool that runs on every device — desktop, phone, the Claude app's browser, anywhere — with the wizard backed by free AI and your data following you.

Do the steps in order. Each is copy-paste. Total hands-on time: ~30–40 min.

---

## What you're building

| Piece | What it gives you | Cost |
|---|---|---|
| **Vite + React app** | The full Battle Front Manager (v19) — fronts, knights, wizard, council, focus, themes | free |
| **Vercel** | One public URL you open everywhere; instant redeploys | free |
| **Supabase** | Your "account" — email sign-in, same data on every device, local-first + offline | free |
| **Groq / Ollama** | The wizard's brain at $0 — Groq (free key) or local Ollama; Claude optional | free |

The in-Claude artifact stays your **workshop** (where we keep iterating). This deployed URL is the **product** you live in. To ship an update: copy the new `App.jsx` over, `git push`, Vercel redeploys.

---

## Prerequisites (one-time)

1. **Node.js 18+** — install from nodejs.org (LTS).
2. **A GitHub account** — github.com (free).
3. **A Vercel account** — vercel.com, sign in with GitHub (free).
4. **A Supabase account** — supabase.com, sign in with GitHub (free).
5. **A Groq key** — console.groq.com → API Keys → Create (free, no card). Save it (starts `gsk_`).
6. **Claude Code** — `npm install -g @anthropic-ai/claude-code`

---

## Step 1 — Run it locally (5 min)

```bash
# from inside this unzipped folder
npm install
npm run dev
```

Open the printed URL (usually http://localhost:5173). The app boots immediately — tasks, knights, animations, and all zero-mana commands work right now. AI + sync get wired in the next steps.

---

## Step 2 — Let Claude Code do the platform conversions (10 min)

The app was born inside a Claude artifact, so three things need converting for the open web: the **AI provider layer** (multi-provider + auto-failover), **Google Calendar** (drop the Claude-only pipe), and the **microphone** (works in real browsers). Step 4's account sync is also handled here.

```bash
claude
```

Then paste the entire prompt below (it's also saved as `CLAUDE_CODE_PROMPT.md` in this folder). Let it work, then `npm run build` to confirm.

<details><summary><b>📋 Click to expand the full Claude Code prompt (copy all of it)</b></summary>

```markdown
# Paste this prompt into Claude Code (run it inside this project folder)

---

This is a Vite + React app ported from a Claude.ai artifact. It runs already (`npm install && npm run dev`), but three platform-specific features need converting. Make these changes:

## 1. AI assistant — replace artifact auth with a multi-provider adapter (Groq default, Ollama local, Anthropic optional)

The app calls `https://api.anthropic.com/v1/messages` in two places (search `api.anthropic.com` in `src/App.jsx` — a general assistant caller and `callClaudeGcal`). Inside Claude.ai auth is injected; standalone we route through a provider adapter to keep costs at zero.

### Build one adapter function and route BOTH callers through it:

```js
// llmCall({ system, messages, maxTokens }) -> Promise<string>  (the assistant text)
// Reads prefs.ai = { provider: "groq" | "ollama" | "anthropic", key: "", model: "", ollamaUrl: "http://localhost:11434" }
```

Provider behavior:

- **groq (DEFAULT)** — POST `https://api.groq.com/openai/v1/chat/completions`
  - headers: `Authorization: Bearer <key>`, `Content-Type: application/json`
  - body: `{ model: prefs.ai.model || "llama-3.3-70b-versatile", messages: [{ role: "system", content: system }, ...messages], max_tokens: maxTokens, temperature: 0.6 }`
  - response text: `data.choices[0].message.content`
- **ollama (local, fully free/offline)** — POST `${prefs.ai.ollamaUrl}/v1/chat/completions` (OpenAI-compatible endpoint), same body shape, model default `"llama3.1:8b"`, no auth header.
- **anthropic (optional, best quality)** — POST `https://api.anthropic.com/v1/messages` with headers `x-api-key`, `anthropic-version: 2023-06-01`, `anthropic-dangerous-direct-browser-access: true`; body `{ model: "claude-sonnet-4-6", max_tokens, system, messages }`; text from `data.content.filter(b => b.type === "text").map(b => b.text).join("")`.

Implementation notes:
- The existing callers embed the system prompt inside the user message content — refactor so the system prompt is passed as `system` to the adapter (OpenAI-style providers want it as a `role: "system"` message).
- The wizard expects STRICT JSON action arrays from the model. After getting text back, keep the existing JSON-extraction/parsing logic, but make it defensive: strip ``` fences and any prose before the first `[` or `{` (smaller local models add chatter).
- Generalize error handling: keep `friendlyErr`, detect HTTP 429/`rate_limit` from any provider, and on Ollama connection refusal say: "Can't reach Ollama — is it running? Start it with: OLLAMA_ORIGINS='*' ollama serve".
- Keep `tryLocalCommand` untouched — zero-LLM commands must always work.
- **Automatic failover:** if the active provider returns a quota/429/limit error, automatically retry the same request through the next configured provider (order: chosen → groq → ollama), notify via the wizard's say() bubble once per session, and keep the app responsive. The artifact version already implements this pattern for Claude→Groq (see `callClaude`/`callGroq` in App.jsx) — generalize it.

### Settings UI
Add an "AI Provider" section to the Settings modal, stored in `prefs.ai`:
- Provider select: Groq (free, fast) / Ollama (local) / Anthropic (paid)
- API key field (shown for groq/anthropic; Groq keys are free at console.groq.com)
- Model field (pre-filled with the provider default)
- Ollama URL field (shown for ollama; default `http://localhost:11434`)
- When no provider is configured and the user invokes AI, use the existing `say()` bubble: "The wizard needs a brain — pick a free one in Settings (gear): Groq key (free at console.groq.com) or local Ollama. Zero-mana commands still work: 'war room', 'focus me', 'done <task>', 'undo'."

## 2. Google Calendar — remove the MCP dependency
The calendar sync (`gcalSync` / `callClaudeGcal`) uses `mcp_servers` pointing at `https://calendarmcp.googleapis.com/mcp/v1`, which only works inside Claude.ai. Standalone options, pick A unless I say otherwise:
- **A (default):** Disable sync gracefully. Keep the Calendar view and locally created events. Replace the sync button's action with a wizard message: "Calendar sync is a Claude.ai power — standalone mode keeps a local calendar only." Remove the auto-sync timer that fires 2.5s after load.
- **B (advanced, only if I ask):** Implement Google Identity Services OAuth (token client, scope `https://www.googleapis.com/auth/calendar.readonly`) and fetch events via the Calendar REST API, mapping them into the existing `gcal.events` shape (`{ id, date: "YYYY-MM-DD", time, title, calendar }`).

## 3. Microphone — remove the sandbox workaround
The `toggleVoice` function has a `getUserMedia` preflight that warns about the Claude artifact sandbox. In a real browser this is unnecessary: keep the permission request, but delete the "artifact sandbox blocks microphone" message branch — on rejection just say "Microphone permission denied — check your browser's site settings."

## 4. Account sync — one brain across every device (Supabase, free tier)

All persistence in this app flows through two functions: `loadKey(key)` and `saveKey(key, value)` (find them in `src/App.jsx` — they wrap `window.storage`). That single choke point means cloud sync is a storage-driver swap, not a rewrite.

### Backend setup (I'll do this part manually — just generate the code assuming it exists)
Supabase project with this schema:
```sql
create table kv (
  user_id uuid references auth.users not null,
  key text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table kv enable row level security;
create policy "own rows" on kv for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

### Code changes
1. `npm install @supabase/supabase-js`. Create `src/sync.js` that exports the client, initialized from `import.meta.env.VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (read from a `.env` file; add `.env` to `.gitignore` and create `.env.example`).
2. **Auth UI**: add an "Account" section to the Settings modal — email field + "Send magic link" button (`supabase.auth.signInWithOtp({ email })`), and when signed in show the email + "Sign out". No passwords.
3. **Local-first storage driver** (replace the bare localStorage shim usage, keep the same `window.storage` interface so App.jsx needs zero changes):
   - `get/set/delete/list` operate on localStorage immediately (the app never waits on the network).
   - `set` also queues a debounced (1.5s) upsert to the `kv` table: `{ user_id, key, value, updated_at: now }`.
   - On boot when signed in, and again on every `window` `focus` event: pull all rows for the user; for each, if the remote `updated_at` is newer than a locally mirrored timestamp map (store it under localStorage key `__kv_meta`), overwrite local and bump the map. Last-write-wins per key is acceptable.
   - After a boot pull completes, if any key changed, reload the page once (simplest way to rehydrate React state; guard with a sessionStorage flag to prevent loops).
   - Signed out = pure localStorage, exactly as before. Signing in triggers an initial push of all existing local `bfm-*` keys, then a pull.
4. Show a tiny sync indicator near the Settings gear: "\u2601 synced" / "\u2601 syncing\u2026" / "local only" (signed out).

### Verify
Sign in with the same email in two browsers; create a task in one, focus the other window — the task appears after the focus-pull.

## 5. Verify
- `npm run build` must pass.
- Boot the dev server; confirm the app loads past the "Summoning the war room…" splash, tasks persist across refresh (localStorage), and the Settings modal shows the AI Provider section.

Optional (only if I ask): wrap in Tauri v2 for a native desktop app (`npm create tauri-app`-style integration around this existing Vite project, window title "Battle Front Manager", 1280x800 default).
```

</details>

---

## Step 3 — Set up your account backend (Supabase, 5 min)

1. supabase.com → **New project** (pick a name + a strong DB password; region near you).
2. Once it provisions: left sidebar → **SQL Editor** → **New query** → paste this → **Run**:

```sql
create table kv (
  user_id uuid references auth.users not null,
  key text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table kv enable row level security;
create policy "own rows" on kv for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

3. Left sidebar → **Project Settings → API**. Copy two values:
   - **Project URL** (e.g. `https://abcd1234.supabase.co`)
   - **anon / public key** (a long string — safe for the browser; the SQL policy above is what protects your rows)

4. In this project folder, create a file named `.env`:

```bash
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR-ANON-KEY
```

`.env` is already gitignored — it never gets committed. (Email sign-in works out of the box on Supabase's free tier; no SMTP setup needed for magic links during normal use.)

---

## Step 4 — Test the whole thing locally (3 min)

```bash
npm run dev
```

- Open Settings (⚙) → **Account** → enter your email → **Send magic link** → click the link in your inbox.
- Open Settings → paste your **Groq key** in the backup field (and/or pick Groq as primary provider).
- Create a task. Open the **same** URL in a second browser, sign in with the same email, focus that window — the task appears. That's your account working.

---

## Step 5 — Deploy so it's everywhere (5 min)

```bash
git init && git add -A && git commit -m "Battle Front Manager"
```

1. Create an empty repo on GitHub, then follow its "push an existing repo" lines (`git remote add origin …` / `git push -u origin main`).
2. vercel.com → **Add New → Project** → import the repo. It auto-detects Vite — no config needed.
3. Before deploying, expand **Environment Variables** and add the same two from your `.env`:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. **Deploy.** You get a URL like `battle-front-manager.vercel.app`.

---

## Step 6 — Use it on every device

- Open your Vercel URL on your **desktop**, your **phone**, inside the **Claude app's browser** — anywhere.
- Sign in once per device with the magic-link email. Same fronts, tasks, notes, war-room position, and (if you wired OAuth) calendar — everywhere.
- **Phone:** Safari/Chrome → Share → **Add to Home Screen.** It launches full-screen like a native app (v19 is tuned for this).

That single URL replaces "desktop app / Claude app / etc." — they all point at one Supabase brain.

---

## Updating later

You keep iterating with me in the Claude artifact. When there's a new version:

```bash
# replace src/App.jsx with the new file, then:
git add -A && git commit -m "update" && git push
```

Vercel redeploys in ~30s. Everyone on the URL gets it on next load. No app-store review, no reinstall.

---

## Provider cheat-sheet (the wizard's brain)

- **Groq (recommended):** free, fast, no card. Llama 3.3 70B follows the wizard's JSON protocol well. Best default and best for sharing.
- **Ollama (fully local/offline):** `brew install ollama` → `OLLAMA_ORIGINS="*" ollama serve` → `ollama pull llama3.1:8b`. $0 forever, private; 8B occasionally fumbles complex multi-step commands.
- **Claude (optional):** highest quality, pennies per call.
- **Auto-failover** is built in: if your primary provider hits a limit, the same request retries through the next one (primary → Groq → Ollama) and the wizard tells you once.

---

## Troubleshooting

- **"Can't reach Ollama"** → it's not running. Start with `OLLAMA_ORIGINS="*" ollama serve`.
- **Sync not appearing on device 2** → both signed in with the *same* email? Sync pulls on boot and on window focus — click into the window.
- **Wizard says it needs a brain** → no provider configured; add a Groq key in Settings.
- **Calendar sync greyed out** → expected unless you chose the Google OAuth option (prompt section 2B); standalone defaults to a local calendar.
- **Env vars** → must start with `VITE_` or Vite won't expose them to the app. Re-deploy after adding them in Vercel.

---

## Sharing with friends

Send them the URL. Each friend's data is isolated to their own signed-in account (row-level security). They bring their own free Groq key for the wizard. Zero cost to you, no server to run.
