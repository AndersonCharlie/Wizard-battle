/* ═══════════════════════════════════════════════════════════════════════
   RFC 9728 — OAuth 2.0 Protected Resource Metadata

   Advertises the /api/mcp endpoint as a protected resource and points clients
   at the authorization server that issues valid tokens for it. Here the
   authorization server is the Supabase project itself (it mints the JWTs that
   `auth.getUser()` validates in api/mcp.js).

   vercel.json rewrites /.well-known/oauth-protected-resource → this file.
   Plain Vercel Node serverless function (req, res).
   ─────────────────────────────────────────────────────────────────────── */

const SUPABASE_URL =
  process.env.SUPABASE_URL || "https://ettowlijqezephiuhydn.supabase.co";

export default function handler(req, res) {
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  const proto = req.headers["x-forwarded-proto"] || "https";
  const resource = process.env.MCP_RESOURCE_URL || `${proto}://${host}/api/mcp`;

  // Supabase Auth's OAuth 2.1 server issuer is the /auth/v1 path, NOT the bare
  // domain. Its metadata (incl. registration_endpoint for DCR, authorize, token)
  // resolves at {issuer}/.well-known/openid-configuration and
  // {issuer}/.well-known/oauth-authorization-server. The bare-domain well-known is
  // empty, so we MUST advertise the /auth/v1 issuer or client discovery/DCR fails.
  const body = {
    resource,
    authorization_servers: [SUPABASE_URL + "/auth/v1"],
    bearer_methods_supported: ["header"],
    scopes_supported: ["openid", "profile", "email"],
  };

  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Protocol-Version");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.statusCode = 200;
  res.end(JSON.stringify(body, null, 2));
}
