# Supabase — multi-tenant setup for Battle Front Manager

All app state lives in one table, `public.kv` (`user_id, key, value, updated_at`) — one JSON blob per
`bfm-*` key per user. The browser app (`src/sync.js`) writes with the **publishable/anon key** using the
signed-in user's JWT, so tenant isolation is enforced **entirely by Row-Level Security**. If RLS is not
applied, any signed-in user could read/overwrite everyone else's rows. **Applying the migration below is the
one required step to make the app safe to share with friends.**

## 1. Apply the RLS migration

**A. Supabase SQL editor (fastest)** — open the project → SQL Editor → paste the contents of
`migrations/20260615000000_kv_multitenant_rls.sql` → Run. Idempotent (safe to re-run).

**B. Supabase CLI**
```bash
supabase link --project-ref ettowlijqezephiuhydn
supabase db push
```

Verify it took:
```sql
select relrowsecurity, relforcerowsecurity from pg_class where relname = 'kv';  -- both t
select policyname, cmd, qual from pg_policies where tablename = 'kv';           -- kv_owner_rw, ALL, (auth.uid() = user_id)
```

## 2. Allow open magic-link signups (so friends can join)

- **Authentication → Providers → Email**: enable **Email**; magic-link (OTP) is on by default.
- **Authentication → Sign In / Providers → "Allow new users to sign up"**: keep **ON**.
- *(Optional)* turn **"Confirm email" OFF** so the first magic-link click signs a new friend straight in.
- **Authentication → URL Configuration**: set **Site URL** to your deployed origin and add it to **Redirect
  URLs** (the app signs in with `emailRedirectTo = window.location.origin`).

That's all open signups need — `signInWithOtp` already creates a brand-new Supabase user on first link click,
and the app runs orientation automatically because that user's `kv` store is empty.

## 3. The Cowork bridge & the service key

The local stdio bridge (`../cowork-bridge`) uses the **service-role key**, which *bypasses* RLS by design —
fine, because it runs only on your machine, scoped to one `BFM_USER_ID`. The migration's
`force row level security` does **not** affect the service role (it has `BYPASSRLS`). Never put the service
key in the browser app, Vercel, or git.

The new HTTP server `/api/mcp` (see `../INTEGRATION.md`) does **not** use the service key — it identifies each
user from their **OAuth token** and relies on this RLS policy for isolation, so every connected Cowork user
sees only their own data.
