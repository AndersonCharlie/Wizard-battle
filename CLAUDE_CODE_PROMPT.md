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
   - **Automatic sync, no manual button:** pull all rows on boot when signed in, on every `window` `focus`, on a 60-second interval, AND subscribe to Supabase Realtime (`supabase.channel('kv').on('postgres_changes', { event: '*', schema: 'public', table: 'kv', filter: `user_id=eq.${userId}` }, handler)`) so a change on one device appears on the others within seconds with no refresh. For each incoming row, if remote `updated_at` is newer than the locally mirrored timestamp (localStorage `__kv_meta`), overwrite local and bump the map. Last-write-wins per key.
   - After a boot pull completes, if any key changed, reload the page once (simplest way to rehydrate React state; guard with a sessionStorage flag to prevent loops).
   - Signed out = pure localStorage, exactly as before. Signing in triggers an initial push of all existing local `bfm-*` keys, then a pull.
5. **Expose `window.BFM_SYNC`** so the app's built-in Account row (already in `src/App.jsx` Settings → CONNECTIONS) activates. In `src/sync.js`, after initializing Supabase auth, set:
   ```js
   window.BFM_SYNC = {
     getEmail: () => supabase.auth.getUser()?.data?.user?.email || localStorage.getItem("__acct_email") || "",
     signIn: async (email) => { localStorage.setItem("__acct_email", email); return supabase.auth.signInWithOtp({ email }); },
     signOut: async () => { localStorage.removeItem("__acct_email"); return supabase.auth.signOut(); },
   };
   ```
   The app reads this at render time — when present, the Account row shows email + magic-link + sign-out; when absent (in-Claude artifact) it shows "Local only". No App.jsx changes needed.
6. Show a tiny sync indicator near the Settings gear: "\u2601 synced" / "\u2601 syncing\u2026" / "local only" (signed out).

### Verify
Sign in with the same email in two browsers; create a task in one, focus the other window — the task appears after the focus-pull.

## 5. Verify
- `npm run build` must pass.
- Boot the dev server; confirm the app loads past the "Summoning the war room…" splash, tasks persist across refresh (localStorage), and the Settings modal shows the AI Provider section.

Optional (only if I ask): wrap in Tauri v2 for a native desktop app (`npm create tauri-app`-style integration around this existing Vite project, window title "Battle Front Manager", 1280x800 default).
