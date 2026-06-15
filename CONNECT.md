# Connecting the 3 Integrations — quick reference

The same Settings → **CONNECTIONS** panel appears in every version (artifact, Cowork, web app). What each row does depends on where you're running it:

| Connection | In the Claude artifact / Cowork | In the deployed web app |
|---|---|---|
| **⚡ Groq AI key** | Works* — paste key, auto-failover when Claude maxes | Works — same |
| **🗓 Google Calendar** | Works — syncs via Claude's calendar | Works — after one Google sign-in (OAuth) |
| **👤 Account & Sync** | "Local only" (sandbox can't sync) | Works — magic-link sign-in, same data every device |

\* Subject to the artifact sandbox allowing the network call; guaranteed in the web app.

**Key point:** the artifact and the Cowork artifact each keep their **own local data** — they can't share a brain (platform limit). The **web app is the one shared brain** across all your devices. Build it once and use that URL everywhere.

---

## ⚡ Groq key (2 min, works everywhere)
1. Go to **console.groq.com** → sign in → **API Keys** → **Create API Key** (free, no credit card).
2. Copy the key (starts `gsk_`).
3. In the app: **Settings (⚙) → CONNECTIONS → Groq AI key** → paste → tap away. Done.
   The wizard auto-switches to Groq whenever Claude usage runs out.

## 🗓 Google Calendar
- **In the artifact / Cowork:** Settings → Google Calendar → **⟳ Sync**. It pulls your events through Claude's calendar connection. (Make sure Google Calendar is connected in your Claude connectors.)
- **In the web app:** the first **⟳ Sync** runs a Google sign-in popup (read-only). After that it pulls directly from your Google account on any device. (This OAuth is wired by Claude Code — prompt section 2B.)

## 👤 Account & Sync (web app only — this is the "same brain everywhere")
You need a free Supabase project once; then sign in on each device.

**One-time backend (5 min):**
1. **supabase.com** → sign in with GitHub → **New project** (name it, set a DB password, pick a nearby region).
2. **SQL Editor → New query** → paste & **Run**:
   ```sql
   create table kv (
     user_id uuid references auth.users not null,
     key text not null, value text not null,
     updated_at timestamptz not null default now(),
     primary key (user_id, key)
   );
   alter table kv enable row level security;
   create policy "own rows" on kv for all
     using (auth.uid() = user_id) with check (auth.uid() = user_id);
   ```
3. **Project Settings → API** → copy **Project URL** + **anon key** into your `.env` (and into Vercel's env vars):
   ```
   VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR-ANON-KEY
   ```

**Sync is automatic** — once signed in, changes propagate across your devices within seconds (Supabase Realtime + 60s polling + on-focus). No manual sync button. Calendar refreshes itself the same way.

**Per device (10 sec each):** open your web-app URL → **Settings → Account & Sync** → enter email → **Magic link** → tap the link in your inbox. Same fronts, tasks, calendar, everywhere.

---

Full deploy walkthrough: **SETUP.md**. App code + scaffold: this folder.
