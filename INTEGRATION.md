# Connect Claude Cowork to Battle Front Manager (`/api/mcp`)

This connects **Claude Cowork** (or any MCP client) to your deployed Battle Front Manager over
**HTTP + OAuth**, so each connected user sees only their own fronts and tasks. It is the multi-user
successor to the local stdio bridge in `cowork-bridge/` (which is single-user, uses the service-role
key, and only runs on your machine).

- **Spec:** MCP **2025-11-25** (Streamable HTTP transport; OAuth authorization per the
  MCP Authorization spec, which profiles **OAuth 2.1** + **RFC 9728** Protected Resource Metadata).
- **Authorization Server:** **Supabase** itself. Supabase now ships a full **OAuth 2.1
  Authorization Server** with **Dynamic Client Registration (RFC 7591)**, so Cowork registers
  itself automatically — you do not pre-create a client.
- **Isolation model:** the MCP function (`/api/mcp`) is a **Resource Server only**. It validates the
  caller's Supabase access token, derives `auth.uid()`, and reads/writes `public.kv` through the RLS
  policy `kv_owner_rw`. **No service-role key is involved** — tenant isolation is enforced by RLS
  (see `supabase/README.md` and the migration `supabase/migrations/20260615000000_kv_multitenant_rls.sql`).

```
Cowork ──OAuth (Supabase AS, DCR)──▶ user magic-link sign-in = consent
   │
   └──Bearer token──▶ /api/mcp (Resource Server) ──auth.uid()──▶ public.kv  (RLS: owner-only)
```

---

## Prerequisites

1. **Deploy the app and sign in once.**
   - Deploy to Vercel (see `HANDOFF.md`). `vercel.json` already routes `/api/*` and
     `/.well-known/*` to functions and everything else to the SPA.
   - Open `https://<your-domain>/` → **Settings → Account & Sync** → sign in with the magic link.
     This creates your row in **Supabase → Authentication → Users**. The MCP server can only map a
     token to data for a user that already exists, so **at least one sign-in is required** before
     connecting Cowork.

2. **Enable the Supabase OAuth Authorization Server (beta) + Dynamic Client Registration.**
   - Supabase Dashboard → **Authentication → OAuth Server** (beta) → **Enable**.
   - Turn on **Dynamic Client Registration (DCR)** so Cowork can self-register (RFC 7591). Without
     DCR you would have to hand-register a client and paste a client ID, which Cowork's connect flow
     does not do.

3. **Allowlist Claude's OAuth redirect URIs** (Supabase → OAuth Server → Redirect URLs / allowed
   callbacks). Add **both** hosts so it works regardless of which Claude domain a user is on:
   - `https://claude.ai/api/mcp/auth_callback`
   - `https://claude.com/api/mcp/auth_callback`

4. **Auth URL configuration is already correct from setup** (Supabase → Authentication → URL
   Configuration): Site URL = your deployed origin, and `https://<your-domain>/**` is in Redirect
   URLs. This is what makes the user's magic link land back on your app to complete sign-in/consent.

5. **RLS is applied.** Run the migration if you haven't (`supabase/README.md` → step 1). This is the
   only thing that keeps one Cowork user from reading another's rows. Verify:
   ```sql
   select relrowsecurity, relforcerowsecurity from pg_class where relname = 'kv';  -- t  t
   select policyname, cmd from pg_policies where tablename = 'kv';                 -- kv_owner_rw  ALL
   ```

---

## Connect from Cowork

1. In Cowork, add a **custom MCP server / connector** and paste the URL:
   ```
   https://<your-domain>/api/mcp
   ```
2. Cowork performs OAuth discovery automatically:
   - It requests **`/.well-known/oauth-protected-resource`** on your domain. `vercel.json` rewrites
     that path to the function `/api/well-known-oauth-protected-resource`, which returns the
     Protected Resource Metadata (RFC 9728) pointing at the Supabase Authorization Server.
   - From the AS metadata it discovers the authorize/token/registration endpoints, then
     **registers itself via DCR**.
3. Cowork opens the Supabase sign-in page. The user signs in with **their own magic link** — that
   sign-in *is* the consent. Once it completes, Cowork holds a Supabase access token for **that
   specific user**.

That's it. No client ID, no secret, no per-user config.

### How user-scoping works (why each user sees only their own data)

```
magic-link sign-in  →  Supabase issues access token (sub = that user's UUID)
   →  Cowork sends it as `Authorization: Bearer <token>` to /api/mcp
   →  /api/mcp validates the token and creates a Supabase client bound to it
   →  every kv query runs as that user  →  RLS policy auth.uid() = user_id
   →  only that user's bfm-* rows are visible/writable
```

The function never uses the service-role key, so it **cannot** bypass RLS — isolation does not
depend on the function being bug-free, only on the RLS policy being applied.

---

## Smoke test

After connecting, in a Cowork chat:

1. **List tools** — you should see the 10 BFM tools:
   `bfm_get_state`, `bfm_list_fronts`, `bfm_list_tasks`, `bfm_add_task`, `bfm_complete_task`,
   `bfm_update_task`, `bfm_reschedule_task`, `bfm_delete_task`, `bfm_add_front`, `bfm_set_knight`.
2. **Call `bfm_get_state`** — returns your fronts with open-task counts, total open/overdue, and
   today's date. If this shows *your* fronts (the ones in the deployed app), the token → `auth.uid()`
   → RLS path is working end to end.
3. Try `bfm_add_task` with a front name and due date; the open app reflects it within seconds via
   Supabase Realtime.

Quick discovery check from a terminal (no auth needed for the metadata document):
```bash
curl -s https://<your-domain>/.well-known/oauth-protected-resource | jq .
# expect: { "resource": "https://<your-domain>/api/mcp",
#           "authorization_servers": ["https://<project-ref>.supabase.co/auth/v1"], ... }
```

---

## Troubleshooting

- **Cowork can't find the OAuth server / "no authorization server".**
  Confirm `https://<your-domain>/.well-known/oauth-protected-resource` returns JSON (not the SPA's
  `index.html`). If it returns HTML, the SPA catch-all is swallowing it — check `vercel.json`: the
  fallback rewrite must exclude `/.well-known/` (it uses a negative-lookahead source
  `/((?!api/|\.well-known/|assets/).*)`), and the rewrite for
  `/.well-known/oauth-protected-resource` must come **before** the catch-all.

- **DCR fails / Cowork asks for a client ID.**
  Dynamic Client Registration is not enabled on the Supabase OAuth Server. Enable it (Prerequisite 2).
  Supabase's AS supports DCR (RFC 7591); Cowork relies on it instead of a pre-shared client.

- **Sign-in loops or "redirect URI not allowed".**
  The Claude callback URLs aren't allowlisted. Add **both**
  `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`
  (Prerequisite 3). Also confirm the app's own Site URL / `https://<your-domain>/**` redirect is set
  (Prerequisite 4) so the magic link returns correctly.

- **Connected, but `bfm_get_state` shows nothing.**
  That account has no data yet. Sign in to the deployed app with the *same* email and create a front
  / task first (Prerequisite 1). Each Cowork user only ever sees their own rows.

- **Supabase OAuth beta has no custom scopes.**
  By design this integration is effectively single-scope: a valid Supabase token = full access to
  *that user's own* `kv` data, gated by RLS. There is no per-tool / per-front scoping at the OAuth
  layer; do not rely on scopes for finer authorization — RLS is the boundary. The discovery path is
  also non-standard in places (the resource metadata is served from your domain via the rewrite, the
  AS lives on the Supabase domain); this is expected and is why both `/.well-known/...` and `/api/mcp`
  must be reachable on your domain.

- **Fallback: run `/api/mcp` as its own Authorization Server.**
  If the Supabase OAuth beta is unavailable or too limited (e.g. you need custom scopes, a different
  consent screen, or Supabase changes the beta), replace the Supabase-AS model by making the
  function its own OAuth 2.1 AS — e.g. with **better-auth** (its MCP/OAuth plugin issues tokens and
  exposes the `/.well-known/oauth-authorization-server` + DCR endpoints). Point the Protected
  Resource Metadata at that AS instead of Supabase, and have the function exchange its issued token
  for a Supabase session (or mint a Supabase JWT) so RLS still applies. The Resource Server contract
  to Cowork (the `/api/mcp` URL + the `.well-known` discovery) stays identical, so Cowork needs no
  reconfiguration.

---

## Relationship to the local stdio bridge

| | `cowork-bridge/` (stdio) | `/api/mcp` (this guide) |
|---|---|---|
| Transport | stdio, local only | HTTP (Streamable HTTP), deployed |
| Users | one (`BFM_USER_ID`) | any user, self-serve via OAuth |
| Credential | **service-role key** (bypasses RLS) | **user OAuth token** (RLS-scoped) |
| Where the secret lives | your machine / Cowork secrets | nowhere — no secret to share |
| Best for | just you, on your laptop | sharing with friends; remote Cowork |

Both expose the same 10 `bfm_*` tools. Use the stdio bridge for a private single-user setup; use
`/api/mcp` to let multiple people connect their own accounts safely.
