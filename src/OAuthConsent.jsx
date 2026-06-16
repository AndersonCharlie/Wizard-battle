import React, { useEffect, useState } from "react";

/* ──────────────────────────────────────────────────────────────────────
   OAuth consent page for Supabase Auth's OAuth 2.1 Server (beta).

   Supabase's /auth/v1/oauth/authorize 302-redirects the signed-in user's
   browser to {SITE_URL}/oauth/consent?authorization_id=<uuid>. This page
   shows who is asking, then approves/denies via Supabase's REST consent
   endpoints (authenticated with the user's existing browser session), and
   follows the returned redirect_url back to the OAuth client (Claude).

   Dashboard → Authentication → OAuth Server → Authorization Path must be
   set to /oauth/consent so the redirect lands here. The Site URL must be
   this deployment's origin (the consent endpoints enforce a same-origin /
   allowlisted-origin check).

   Mounted by main.jsx when window.location.pathname === "/oauth/consent".
   Reuses the shared Supabase client via window.BFM_SYNC (session + refresh).
   ────────────────────────────────────────────────────────────────────── */

const SUPABASE_URL = "https://ettowlijqezephiuhydn.supabase.co";
const ANON_KEY = "sb_publishable_mhUYWCK0oBiTQI7uiM42_g_JZ6HD0zj";

const S = {
  wrap: { minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "radial-gradient(120% 120% at 50% 0%, #1f2937 0%, #141a21 60%, #0d1116 100%)", color: "#EAF2FF", fontFamily: "Barlow, system-ui, -apple-system, sans-serif", padding: "24px" },
  card: { width: "min(440px, 100%)", background: "rgba(20,26,33,.86)", border: "1px solid rgba(176,125,43,.45)", borderRadius: "16px", padding: "28px 26px", boxShadow: "0 12px 40px rgba(0,0,0,.45)" },
  h1: { margin: "0 0 8px", fontSize: "21px", fontWeight: 800, letterSpacing: ".01em" },
  muted: { color: "#9fb2c8", fontSize: "13.5px", lineHeight: 1.55, margin: "0 0 4px" },
  row: { display: "flex", gap: "10px", marginTop: "22px" },
  btn: { flex: 1, padding: "11px 14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,.16)", background: "transparent", color: "#EAF2FF", fontWeight: 700, fontSize: "14px", cursor: "pointer" },
  primary: { flex: 1, padding: "11px 14px", borderRadius: "10px", border: "1px solid #2E7D74", background: "linear-gradient(180deg,#2E7D74,#246b63)", color: "#EAF2FF", fontWeight: 700, fontSize: "14px", cursor: "pointer" },
  input: { width: "100%", boxSizing: "border-box", padding: "11px 12px", borderRadius: "10px", border: "1px solid rgba(255,255,255,.18)", background: "rgba(0,0,0,.25)", color: "#EAF2FF", fontSize: "15px", marginTop: "12px" },
  err: { color: "#ff9b9b", fontSize: "13px", marginTop: "12px", minHeight: "16px" },
  chip: { display: "inline-block", padding: "3px 9px", margin: "6px 6px 0 0", borderRadius: "999px", background: "rgba(176,125,43,.22)", border: "1px solid rgba(176,125,43,.5)", fontSize: "12px" },
};

export default function OAuthConsent() {
  const [phase, setPhase] = useState("loading"); // loading | signin | sent | consent | redirecting | error
  const [details, setDetails] = useState(null);
  const [err, setErr] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const authId = new URLSearchParams(window.location.search).get("authorization_id");

  async function session() {
    const s = window.BFM_SYNC;
    return s && s.getSession ? await s.getSession() : null;
  }

  useEffect(() => {
    let dead = false;
    (async () => {
      if (!authId) { if (!dead) { setErr("Missing authorization_id — open this page from the Claude connector authorization flow."); setPhase("error"); } return; }
      // Wait briefly for the shared client to resolve a session (covers a magic-link return).
      let sess = null;
      for (let i = 0; i < 6 && !dead; i++) { sess = await session(); if (sess) break; await new Promise((r) => setTimeout(r, 600)); }
      if (dead) return;
      if (!sess) { setPhase("signin"); return; }
      try {
        const res = await fetch(SUPABASE_URL + "/auth/v1/oauth/authorizations/" + encodeURIComponent(authId), {
          headers: { apikey: ANON_KEY, Authorization: "Bearer " + sess.access_token },
        });
        const data = await res.json().catch(() => ({}));
        if (dead) return;
        if (!res.ok) { setErr((data && (data.error_description || data.msg || data.error)) || ("Could not load the request (HTTP " + res.status + ")")); setPhase("error"); return; }
        // Already consented: Supabase returns a redirect_url and no client to render.
        if (data && data.redirect_url && !data.client) { window.location.href = data.redirect_url; return; }
        setDetails(data); setPhase("consent");
      } catch (e) { if (!dead) { setErr(String((e && e.message) || e)); setPhase("error"); } }
    })();
    return () => { dead = true; };
  }, [authId]);

  async function decide(action) {
    setBusy(true); setErr("");
    const sess = await session();
    if (!sess) { setBusy(false); setPhase("signin"); return; }
    try {
      const res = await fetch(SUPABASE_URL + "/auth/v1/oauth/authorizations/" + encodeURIComponent(authId) + "/consent", {
        method: "POST",
        headers: { apikey: ANON_KEY, Authorization: "Bearer " + sess.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.redirect_url) { setBusy(false); setErr((data && (data.error_description || data.msg)) || ("Failed (HTTP " + res.status + ")")); return; }
      setPhase("redirecting"); window.location.href = data.redirect_url;
    } catch (e) { setBusy(false); setErr(String((e && e.message) || e)); }
  }

  async function sendLink() {
    if (!email.trim()) return;
    setBusy(true); setErr("");
    try {
      const s = window.BFM_SYNC;
      if (!s || !s.signIn) throw new Error("Sync unavailable on this page.");
      const { error } = await s.signIn(email.trim(), window.location.href);
      setBusy(false);
      if (error) { setErr(error.message || "Could not send the link."); } else { setPhase("sent"); }
    } catch (e) { setBusy(false); setErr(String((e && e.message) || e)); }
  }

  let body;
  if (phase === "loading") body = <p style={S.muted}>Loading authorization request…</p>;
  else if (phase === "redirecting") body = <p style={S.muted}>Approved — returning you to the app…</p>;
  else if (phase === "error") body = (<React.Fragment><h1 style={S.h1}>Couldn{"’"}t complete authorization</h1><p style={S.err}>{err}</p></React.Fragment>);
  else if (phase === "sent") body = (<React.Fragment><h1 style={S.h1}>Check your email</h1><p style={S.muted}>Open the magic link on this device and you{"’"}ll return here to approve the connection.</p></React.Fragment>);
  else if (phase === "signin") body = (<React.Fragment>
    <h1 style={S.h1}>Sign in to authorize</h1>
    <p style={S.muted}>Enter your email for a magic link, then you{"’"}ll come back here to approve.</p>
    <input style={S.input} type="email" placeholder="you@email.com" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") sendLink(); }} />
    <div style={S.row}><button style={S.primary} disabled={busy} onClick={sendLink}>{busy ? "Sending…" : "Send magic link"}</button></div>
    <p style={S.err}>{err}</p>
  </React.Fragment>);
  else { // consent
    const name = (details && details.client && (details.client.name || details.client.client_name)) || "An application";
    const scopes = ((details && details.scope) || "").split(" ").filter(Boolean);
    const redir = details && details.redirect_uri;
    body = (<React.Fragment>
      <h1 style={S.h1}>Authorize {name}</h1>
      <p style={S.muted}><strong>{name}</strong> is requesting access to your Battle Front Manager account (your tasks &amp; battle fronts).</p>
      {scopes.length > 0 && <div style={{ marginTop: 8 }}>{scopes.map((s) => <span key={s} style={S.chip}>{s}</span>)}</div>}
      {redir && <p style={{ ...S.muted, marginTop: 12, wordBreak: "break-all" }}>Redirects to: {redir}</p>}
      <div style={S.row}>
        <button style={S.btn} disabled={busy} onClick={() => decide("deny")}>Deny</button>
        <button style={S.primary} disabled={busy} onClick={() => decide("approve")}>{busy ? "Working…" : "Approve"}</button>
      </div>
      <p style={S.err}>{err}</p>
    </React.Fragment>);
  }

  return <div style={S.wrap}><div style={S.card}>{body}</div></div>;
}
