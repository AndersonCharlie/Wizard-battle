/* ═══════════════════════════════════════════════════════════════════════
   Battle Front Manager — Cowork MCP HTTP server (deployable on Vercel)

   Multi-tenant, OAuth-authenticated HTTP port of cowork-bridge/server.mjs
   (the local stdio bridge). Same 10 tools, names/args/behavior, reading and
   writing the `kv` table (keys bfm-fronts / bfm-items as JSON blobs).

   KEY DIFFERENCES vs the stdio bridge:
   - The user is identified from the OAuth bearer token, NOT a hardcoded
     BFM_USER_ID. Each connected user sees only their own data.
   - NO service-role key is used here — only the publishable/anon key + the
     caller's JWT, so Supabase RLS (auth.uid() = user_id) enforces tenant
     isolation. The service-role key MUST NEVER reach this deployment.

   IMPLEMENTATION: this is a plain Vercel Node serverless function. It speaks
   the MCP Streamable-HTTP protocol directly via @modelcontextprotocol/sdk
   (StreamableHTTPServerTransport in stateless mode — a fresh server+transport
   per request), and implements the OAuth 2.0 Protected-Resource handshake by
   hand (401 + WWW-Authenticate pointing at the RFC 9728 metadata). We do NOT
   use mcp-handler: it peer-requires Next.js (next >=13) and pins an older SDK,
   which doesn't fit this Vite SPA. Direct-SDK has no framework coupling.

   The companion metadata route lives in
   api/well-known-oauth-protected-resource.js; vercel.json rewrites
   /.well-known/oauth-protected-resource → it.
   ─────────────────────────────────────────────────────────────────────── */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

/* ---------- config (browser-safe values only — no secrets) ---------- */
const SUPABASE_URL =
  process.env.SUPABASE_URL || "https://ettowlijqezephiuhydn.supabase.co";
const ANON_KEY =
  process.env.SUPABASE_ANON_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  "sb_publishable_mhUYWCK0oBiTQI7uiM42_g_JZ6HD0zj";

/* ---------- helpers (ported from cowork-bridge/server.mjs) ---------- */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const uidLite = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function nextRecurDue(base, recurrence, anchorDay) {
  if (!base || !recurrence || recurrence === "none") return null;
  const [y, m, d] = base.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (recurrence === "daily") dt.setUTCDate(dt.getUTCDate() + 1);
  else if (recurrence === "weekly") dt.setUTCDate(dt.getUTCDate() + 7);
  else if (recurrence === "monthly") {
    const want = anchorDay || d;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    dt.setUTCFullYear(y, m, Math.min(want, last));
  } else return null;
  return dt.toISOString().slice(0, 10);
}
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const ok = (obj) => ({ content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] });
const err = (msg) => ({ isError: true, content: [{ type: "text", text: "ERROR: " + msg }] });

const frontName = (fs, id) => (fs.find((f) => f.id === id) || {}).name || "?";
const findFront = (fs, q) => {
  if (!q) return null;
  const ql = String(q).toLowerCase().trim();
  return fs.find((f) => f.id === q) || fs.find((f) => (f.name || "").toLowerCase() === ql) || fs.find((f) => (f.name || "").toLowerCase().includes(ql)) || null;
};
const findTask = (its, q) => {
  if (!q) return null;
  const ql = String(q).toLowerCase().trim();
  const open = its.filter((i) => i.status === "open");
  return its.find((i) => i.id === q) || open.find((i) => (i.title || "").toLowerCase() === ql) || open.find((i) => (i.title || "").toLowerCase().includes(ql)) || null;
};

/* ---------- request-scoped data layer ----------
   Each request gets a Supabase client built with the CALLER's JWT, so RLS
   (auth.uid() = user_id) scopes every read/write to that user. No service key. */
function makeCtx(accessToken, userId) {
  const sb = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: "Bearer " + accessToken } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  async function readKey(key, fallback) {
    const { data, error } = await sb.from("kv").select("value").eq("user_id", userId).eq("key", key).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return fallback;
    try { return JSON.parse(data.value); } catch (e) { return fallback; }
  }
  async function writeKey(key, val) {
    const row = { user_id: userId, key, value: JSON.stringify(val), updated_at: new Date().toISOString() };
    const { error } = await sb.from("kv").upsert(row, { onConflict: "user_id,key" });
    if (error) throw new Error(error.message);
    return true;
  }
  return { readKey, writeKey, fronts: () => readKey("bfm-fronts", []), items: () => readKey("bfm-items", []) };
}

/* ---------- build a fresh MCP server (10 tools) scoped to one user ---------- */
function buildServer(accessToken, userId) {
  const c = makeCtx(accessToken, userId);
  const server = new McpServer({ name: "bfm-cowork-bridge", version: "1.0.0" });

  server.tool(
    "bfm_get_state",
    "Snapshot of the current Battle Front Manager state: fronts with open-task counts, total open/overdue, and today's date. Call this first to see where things stand.",
    {},
    async () => {
      const fs = await c.fronts(), its = await c.items();
      const t = todayStr();
      const open = its.filter((i) => i.status === "open" && !i.parentId);
      const byFront = fs.map((f) => ({
        front: f.name, id: f.id, knight: f.knightName || null,
        open: open.filter((i) => i.frontId === f.id).length,
        overdue: open.filter((i) => i.frontId === f.id && i.due && i.due < t).length,
        p1: open.filter((i) => i.frontId === f.id && i.priority === 1).length,
      }));
      return ok({ today: t, fronts: byFront, totalOpen: open.length, totalOverdue: open.filter((i) => i.due && i.due < t).length });
    }
  );

  server.tool(
    "bfm_list_fronts",
    "List all battle fronts (id, name, knight name/persona, color, order).",
    {},
    async () => {
      const fs = await c.fronts();
      return ok(fs.map((f) => ({ id: f.id, name: f.name, knightName: f.knightName || null, knightPersona: f.knightPersona || null, color: f.color, order: f.order })));
    }
  );

  server.tool(
    "bfm_list_tasks",
    "List tasks/events. Optional filters: frontId or frontName, status (open|done|all, default open), includeSubtasks.",
    {
      frontId: z.string().optional(), frontName: z.string().optional(),
      status: z.enum(["open", "done", "all"]).optional(), includeSubtasks: z.boolean().optional(),
    },
    async (a) => {
      const fs = await c.fronts(); let its = await c.items();
      const f = a.frontId ? fs.find((x) => x.id === a.frontId) : (a.frontName ? findFront(fs, a.frontName) : null);
      if ((a.frontId || a.frontName) && !f) return err("No matching front.");
      const status = a.status || "open";
      if (f) its = its.filter((i) => i.frontId === f.id);
      if (status !== "all") its = its.filter((i) => i.status === status);
      if (!a.includeSubtasks) its = its.filter((i) => !i.parentId);
      return ok(its.map((i) => ({ id: i.id, title: i.title, front: frontName(fs, i.frontId), frontId: i.frontId, type: i.type, priority: i.priority, due: i.due || null, time: i.time || null, status: i.status, recurrence: i.recurrence || "none", parentId: i.parentId || null, notes: i.notes || "" })));
    }
  );

  server.tool(
    "bfm_add_task",
    "Create a task (or event). Provide frontId OR frontName (defaults to the first front if omitted). priority 1=urgent,2=normal,3=backlog. due is YYYY-MM-DD. recurrence: none|daily|weekdays|weekly|monthly. subtaskOf is an existing task id (nests + inherits its front).",
    {
      title: z.string(), frontId: z.string().optional(), frontName: z.string().optional(),
      type: z.enum(["task", "event"]).optional(), priority: z.number().int().min(1).max(3).optional(),
      due: z.string().optional(), time: z.string().optional(), estMin: z.number().int().optional(),
      notes: z.string().optional(), recurrence: z.enum(["none", "daily", "weekdays", "weekly", "monthly"]).optional(),
      subtaskOf: z.string().optional(),
    },
    async (a) => {
      const fs = await c.fronts(); const its = await c.items();
      if (!fs.length) return err("No battle fronts exist yet — create one with bfm_add_front first.");
      let parentId = null, frontId = null;
      if (a.subtaskOf) { const p = its.find((i) => i.id === a.subtaskOf) || findTask(its, a.subtaskOf); if (!p) return err("subtaskOf parent not found."); parentId = p.id; frontId = p.frontId; }
      if (!frontId) { const f = a.frontId ? fs.find((x) => x.id === a.frontId) : (a.frontName ? findFront(fs, a.frontName) : fs[0]); if (!f) return err("No matching front."); frontId = f.id; }
      const it = { id: uid(), frontId, type: a.type === "event" ? "event" : "task", title: a.title, notes: a.notes || "", priority: [1, 2, 3].includes(a.priority) ? a.priority : 2, due: a.due || null, time: a.time || null, estMin: a.estMin || null, status: "open", createdAt: Date.now(), parentId, deps: [], recurrence: a.recurrence || "none" };
      await c.writeKey("bfm-items", [...its, it]);
      return ok({ created: it.id, title: it.title, front: frontName(fs, frontId) });
    }
  );

  server.tool(
    "bfm_complete_task",
    "Mark a task done by id or (fuzzy) title.",
    { idOrTitle: z.string() },
    async (a) => {
      const its = await c.items(); const it = findTask(its, a.idOrTitle);
      if (!it) return err("Task not found.");
      const completed = its.map((x) => x.id === it.id ? { ...x, status: "done", completedAt: Date.now() } : x);
      const clones = [];
      if (it.recurrence && it.recurrence !== "none") {
        const todayISO = new Date().toISOString().slice(0, 10);
        const base = (it.due && it.due >= todayISO) ? it.due : todayISO;
        const next = nextRecurDue(base, it.recurrence, it.anchorDay || (it.due ? Number(it.due.split("-")[2]) : undefined));
        if (next) clones.push({ ...it, id: uidLite(), status: "open", completedAt: null, parentId: null, due: next });
      }
      await c.writeKey("bfm-items", completed.concat(clones));
      return ok({ completed: it.id, title: it.title, note: it.recurrence && it.recurrence !== "none" ? (clones.length ? `Recurring: next occurrence respawned for ${clones[0].due}.` : "Recurring task completed.") : undefined });
    }
  );

  server.tool(
    "bfm_update_task",
    "Update fields of a task by id. Any of: title, priority, due, time, notes, frontId, recurrence, status.",
    {
      id: z.string(), title: z.string().optional(), priority: z.number().int().min(1).max(3).optional(),
      due: z.string().nullable().optional(), time: z.string().nullable().optional(), notes: z.string().optional(),
      frontId: z.string().optional(), recurrence: z.enum(["none", "daily", "weekdays", "weekly", "monthly"]).optional(),
      status: z.enum(["open", "done"]).optional(),
    },
    async (a) => {
      const its = await c.items(); const it = its.find((x) => x.id === a.id);
      if (!it) return err("Task not found by id.");
      const patch = {};
      ["title", "priority", "due", "time", "notes", "frontId", "recurrence", "status"].forEach((k) => { if (a[k] !== undefined) patch[k] = a[k]; });
      if (patch.status === "done" && !it.completedAt) patch.completedAt = Date.now();
      await c.writeKey("bfm-items", its.map((x) => x.id === a.id ? { ...x, ...patch } : x));
      return ok({ updated: a.id, fields: Object.keys(patch) });
    }
  );

  server.tool(
    "bfm_reschedule_task",
    "Set/clear a task's due date (YYYY-MM-DD or null) and optional time.",
    { id: z.string(), due: z.string().nullable(), time: z.string().nullable().optional() },
    async (a) => {
      const its = await c.items(); const it = its.find((x) => x.id === a.id);
      if (!it) return err("Task not found by id.");
      await c.writeKey("bfm-items", its.map((x) => x.id === a.id ? { ...x, due: a.due, time: a.time !== undefined ? a.time : x.time } : x));
      return ok({ rescheduled: a.id, due: a.due });
    }
  );

  server.tool(
    "bfm_delete_task",
    "Delete a task by id (also removes its subtasks).",
    { id: z.string() },
    async (a) => {
      const its = await c.items(); const it = its.find((x) => x.id === a.id);
      if (!it) return err("Task not found by id.");
      await c.writeKey("bfm-items", its.filter((x) => x.id !== a.id && x.parentId !== a.id));
      return ok({ deleted: a.id, title: it.title });
    }
  );

  server.tool(
    "bfm_add_front",
    "Create a battle front. color is a hex; creature is the knight archetype (goblin|owl|knight|merchant|dragon|golem|fox|cat).",
    { name: z.string(), color: z.string().optional(), creature: z.string().optional(), note: z.string().optional() },
    async (a) => {
      const fs = await c.fronts();
      const PAL = ["#3D5A80", "#5F7A4E", "#B07D2B", "#5C6672", "#4A4E8C", "#7D4E6E", "#2E7D74", "#8C5A3C"];
      const KEYS = ["goblin", "owl", "knight", "merchant", "dragon", "golem", "fox", "cat"];
      const f = { id: uid(), name: a.name, color: a.color || PAL[fs.length % PAL.length], creature: KEYS.includes(a.creature) ? a.creature : KEYS[fs.length % KEYS.length], note: a.note || "", order: fs.length };
      await c.writeKey("bfm-fronts", [...fs, f]);
      return ok({ created: f.id, name: f.name });
    }
  );

  server.tool(
    "bfm_set_knight",
    "Rename / re-personalize a front's knight, or recolor the front. Provide frontId + any of name, persona, color.",
    { frontId: z.string(), name: z.string().optional(), persona: z.string().optional(), color: z.string().optional() },
    async (a) => {
      const fs = await c.fronts(); const f = fs.find((x) => x.id === a.frontId);
      if (!f) return err("Front not found by id.");
      const patch = {}; if (a.name !== undefined) patch.knightName = a.name; if (a.persona !== undefined) patch.knightPersona = a.persona; if (a.color) patch.color = a.color;
      await c.writeKey("bfm-fronts", fs.map((x) => x.id === a.frontId ? { ...x, ...patch } : x));
      return ok({ updated: a.frontId, fields: Object.keys(patch) });
    }
  );

  return server;
}

/* ---------- OAuth resource-server + Streamable-HTTP plumbing ---------- */
function resourceMetaUrl(req) {
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  const proto = req.headers["x-forwarded-proto"] || "https";
  return `${proto}://${host}/.well-known/oauth-protected-resource`;
}
function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-Id");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
}
function unauthorized(req, res) {
  setCors(res);
  res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${resourceMetaUrl(req)}"`);
  res.setHeader("Content-Type", "application/json");
  res.statusCode = 401;
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized: present a valid Supabase access token." }, id: null }));
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") { setCors(res); res.statusCode = 204; res.end(); return; }
  setCors(res);

  const authz = req.headers["authorization"] || "";
  const m = /^Bearer\s+(.+)$/i.exec(authz);
  if (!m) return unauthorized(req, res);

  // Validate the bearer with Supabase (anon client, NO service-role key).
  let userId;
  try {
    const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await anon.auth.getUser(m[1]);
    if (error || !data || !data.user) return unauthorized(req, res);
    userId = data.user.id;
  } catch (e) {
    return unauthorized(req, res);
  }

  // Stateless: a fresh server + transport per request.
  const server = buildServer(m[1], userId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { try { transport.close(); } catch (e) {} try { server.close(); } catch (e) {} });
  try {
    await server.connect(transport);
    // Vercel pre-parses the JSON body into req.body and consumes the stream,
    // so we pass the parsed body explicitly (3rd arg) for POST requests.
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    if (!res.headersSent) {
      res.setHeader("Content-Type", "application/json");
      res.statusCode = 500;
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null }));
    }
  }
}
