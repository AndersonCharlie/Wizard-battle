> **Start here: open [SETUP.md](SETUP.md) — the complete start-to-finish walkthrough in one file.**

# Battle Front Manager — Standalone Port Kit

Your gamified task manager, ready to run outside Claude.ai as a web app (shareable link) or desktop app.

## What's in here
```
port/
├── index.html              # Entry page (loads fonts + the app)
├── package.json            # Dependencies (React 18 + Vite)
├── vite.config.js
├── CLAUDE_CODE_PROMPT.md   # Paste into Claude Code to finish the conversion
└── src/
    ├── App.jsx             # The full app (latest version, v15)
    ├── main.jsx            # Boots React
    └── shim.js             # Replaces artifact storage with localStorage
```

## What changes between artifact and standalone

| Feature | In Claude.ai artifact | Standalone | Status |
|---|---|---|---|
| Tasks, fronts, knights, wizard, war room, themes | Works | Works identically | ✅ No changes needed |
| Saved data | Artifact storage API | Browser localStorage via `shim.js` | ✅ Already handled |
| Wizard AI (chat, planning, councils) | Auth injected by Claude.ai | Free: Groq key or local Ollama (Anthropic optional) | 🔧 Claude Code converts |
| Google Calendar sync | MCP server (Claude.ai-only) | Disabled gracefully, or real Google OAuth (optional) | 🔧 Claude Code converts |
| Account sync across devices | Impossible (each artifact copy is sealed) | Free Supabase account: sign in once per device, same data everywhere | 🔧 Claude Code builds it (prompt section 4) |
| Microphone / voice | Blocked by artifact sandbox | **Works** — real browsers grant mic permission | 🔧 Claude Code simplifies |

## Step-by-step

### 1. Run it locally (5 min)
1. Install Node.js 18+ (nodejs.org).
2. Unzip this folder, open a terminal in it.
3. `npm install`
4. `npm run dev` → open the printed URL (usually http://localhost:5173).
   The app boots now — tasks, knights, animations, local commands all work. AI features wait for step 2.

### 2. Finish the conversion with Claude Code (10 min)
1. In the same folder: `claude` (install: `npm install -g @anthropic-ai/claude-code`).
2. Paste the contents of `CLAUDE_CODE_PROMPT.md`.
3. Let it make the changes, then `npm run build` to confirm.

### 3. Share it with friends — pick one

**Option A — Web link (recommended, free):**
1. Push the folder to a GitHub repo.
2. Go to vercel.com → Add New Project → import the repo → Deploy (zero config; it detects Vite). Netlify works identically.
3. Send friends the URL.
   - Each friend's data lives in **their own browser** (localStorage) — private by default, no accounts, no server.
   - For wizard AI, each friend grabs a **free Groq API key** (console.groq.com → no credit card) and pastes it in Settings — or runs Ollama locally for fully offline AI. Without either, everything except the AI chat still works.

**Option B — Desktop app (.dmg / .exe):**
1. After step 2, tell Claude Code: "Wrap this in Tauri v2 as a desktop app."
2. `npm run tauri build` produces a native installer you can send directly.
   Desktop apps avoid all browser-storage limits and feel snappier, but you rebuild to ship updates — the web link updates instantly for everyone.

**Option C — Zero-effort:** publish the artifact itself from Claude.ai (artifact ⋮ menu → Publish) and share that link. Friends with Claude accounts get the full AI experience with no setup — but they need Claude accounts and it uses their Claude usage limits.

## Account-based sync (free) — one brain on every device

1. Create a free project at supabase.com (2 min). In the SQL editor, paste the schema from `CLAUDE_CODE_PROMPT.md` section 4.
2. Copy the project URL + anon key into a `.env` file (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
3. Claude Code builds the rest (auth + local-first sync driver) from the prompt.
4. On any device — desktop browser, phone, anywhere — open your deployed URL, sign in with the magic-link email, and the same fronts/tasks/notes/session position load. On a phone, use "Add to Home Screen" and it behaves like a native app.

Cost: $0. Supabase's free tier (500MB database) is thousands of times more than this app will ever use. Data stays local-first, so the app works offline and syncs when it reconnects.

## FAQ
- **Will my existing artifact data transfer?** No — artifact storage and localStorage are separate. The app reseeds defaults on first standalone boot.
- **Which AI provider should I pick?**
  - **Groq (default):** free tier, no card, very fast — Llama 3.3 70B follows the wizard's JSON protocol reliably. Best for sharing with friends.
  - **Ollama (local):** 100% free and offline (`brew install ollama`, then `OLLAMA_ORIGINS="*" ollama serve` and `ollama pull llama3.1:8b`). Needs a decent machine (16GB / Apple Silicon ideal); 8B models occasionally fumble complex multi-action commands — fine for everyday use.
  - **Anthropic (optional):** highest quality, costs pennies per call.
- **Is the API key safe in localStorage?** It never leaves the user's browser except to call Anthropic directly. Fine for personal/friends use; for a public product you'd add a small server proxy instead.
- **Updates?** Edit `src/App.jsx` (or keep iterating in Claude.ai and copy the new file over), commit, push — Vercel redeploys automatically.
