# Battle Front Manager ↔ Claude Cowork bridge

Gives your **Cowork time-manager project** two kinds of access to Battle Front Manager:

1. **Your data (tasks & fronts)** — via this MCP server. Cowork sees the live state and can
   add / complete / edit / reschedule / delete tasks and fronts. The running app reflects changes
   within seconds (Supabase Realtime), so the two share one brain. **No app code changes needed.**
2. **The app's code** — by adding the GitHub repo to your Cowork project (so Cowork can change
   features/UI). See "Code access" below.

---

## Prerequisite (one-time): your data must be in Supabase
The bridge reads/writes the cloud copy of your data. That only exists once you've **deployed the
app and signed in at least once** (the local preview is localStorage-only). So:
1. Deploy (HANDOFF.md → GitHub + Vercel + the Supabase Auth-URL step).
2. Open the deployed URL → Settings → Account & Sync → sign in with the magic link.
   Now your `bfm-*` rows live in the Supabase `kv` table.

## Part 1 — Data bridge (MCP server)

### Get your two secrets
- **Service-role key:** Supabase Dashboard → Project Settings → API → **`service_role`** key.
  ⚠️ This bypasses row-level security. Treat it like a password: keep it only in Cowork's secrets,
  never in the app/browser, never in git. (The bridge is scoped to your one `user_id`.)
- **Your user UUID:** Supabase Dashboard → Authentication → Users → your row → copy the UUID.

### Install
```bash
cd cowork-bridge
npm install
```

### Run / connect from Cowork
Add this as an MCP server in your Cowork time-manager project. Command + env:
```json
{
  "mcpServers": {
    "battle-front-manager": {
      "command": "node",
      "args": ["/Users/charlesanderson/Downloads/port 3/cowork-bridge/server.mjs"],
      "env": {
        "SUPABASE_URL": "https://ettowlijqezephiuhydn.supabase.co",
        "SUPABASE_SERVICE_KEY": "<your service_role key>",
        "BFM_USER_ID": "<your user uuid>"
      }
    }
  }
}
```
(Exact wiring depends on the Cowork UI — add an MCP/connector, point it at `server.mjs`, and set
those three env vars as project secrets. `BFM_USER_EMAIL` works instead of `BFM_USER_ID` if you
prefer; the server resolves it.)

### Tools Cowork gets
- `bfm_get_state` — snapshot: fronts, open/overdue counts, today (call this first).
- `bfm_list_fronts`, `bfm_list_tasks` (filter by front/status).
- `bfm_add_task`, `bfm_complete_task`, `bfm_update_task`, `bfm_reschedule_task`, `bfm_delete_task`.
- `bfm_add_front`, `bfm_set_knight`.

Your time-manager can now say things like "what's overdue across my fronts?", "add 'send Kerstin
the proposal' to Client Acquisition due Friday, P1", "complete the outreach task" — and the app
updates live.

### Notes / limits
- **Last-write-wins per key.** If you edit the same task in the app and Cowork at the same second,
  one overwrites the other. Fine for a single user; just don't fight yourself.
- **Recurring tasks:** completing one via the bridge marks it done but does NOT auto-spawn the next
  occurrence (that logic runs in the app). Complete recurring tasks in the app if you want respawn.
- The open app reflects bridge edits via Realtime/focus pull (it reloads once to rehydrate).

## Part 2 — Code access (let Cowork change the app itself)
Once the repo is on GitHub (HANDOFF.md → step 1), add that repo to your Cowork project (Cowork →
connect GitHub repo). Cowork can then read and edit the source. Keep using the test gate before
shipping: `npm test` (must stay green), then push — Vercel auto-deploys to everyone.

## Security recap
- Service-role key = full DB power → Cowork secrets only, never the client/git. RLS still protects
  the browser app (it uses the publishable key). The bridge is deliberately scoped to your user_id.
