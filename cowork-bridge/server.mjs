#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════
   Battle Front Manager — Cowork bridge (MCP server)

   Lets Claude Cowork (your time-manager project) SEE and EDIT the same tasks
   & fronts the app shows. It reads/writes the Supabase `kv` table directly;
   the running app picks up changes within seconds (Supabase Realtime / focus
   pull), so the two share one brain.

   The app needs NO code changes for this — all its state already lives in the
   `kv` table under bfm-* keys (JSON-encoded).

   Auth: this server uses the Supabase SERVICE-ROLE key (bypasses RLS) and is
   scoped to ONE user_id. Keep the service key secret — it never belongs in the
   browser app or git. Set it via env (see .env.example / README).
   ═══════════════════════════════════════════════════════════════════════ */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://ettowlijqezephiuhydn.supabase.co";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SERVICE_KEY) {
  console.error("[bfm-bridge] Missing SUPABASE_SERVICE_KEY. Set it in the MCP server env (see README). Refusing to start.");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

/* ---------- helpers ---------- */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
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
function uidLite() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const ok = (obj) => ({ content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] });
const err = (msg) => ({ isError: true, content: [{ type: "text", text: "ERROR: " + msg }] });

let _userId = null;
async function userId() {
  if (_userId) return _userId;
  if (process.env.BFM_USER_ID) { _userId = process.env.BFM_USER_ID; return _userId; }
  const email = process.env.BFM_USER_EMAIL;
  if (!email) throw new Error("Set BFM_USER_ID (preferred) or BFM_USER_EMAIL in the env.");
  const { data, error } = await supabase.auth.admin.listUsers();
  if (error) throw new Error("Could not list users: " + error.message);
  const u = (data.users || []).find((x) => (x.email || "").toLowerCase() === email.toLowerCase());
  if (!u) throw new Error(`No Supabase user with email ${email}. Open the deployed app and sign in once first.`);
  _userId = u.id; return _userId;
}

async function readKey(key, fallback) {
  const uidv = await userId();
  const { data, error } = await supabase.from("kv").select("value").eq("user_id", uidv).eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return fallback;
  try { return JSON.parse(data.value); } catch (e) { return fallback; }
}
async function writeKey(key, val) {
  const uidv = await userId();
  const row = { user_id: uidv, key, value: JSON.stringify(val), updated_at: new Date().toISOString() };
  const { error } = await supabase.from("kv").upsert(row, { onConflict: "user_id,key" });
  if (error) throw new Error(error.message);
  return true;
}
const fronts = () => readKey("bfm-fronts", []);
const items = () => readKey("bfm-items", []);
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

/* ---------- MCP server ---------- */
const server = new McpServer({ name: "bfm-cowork-bridge", version: "1.0.0" });

server.tool("bfm_get_state", "Snapshot of the current Battle Front Manager state: fronts with open-task counts, total open/overdue, and today's date. Call this first to see where things stand.", {}, async () => {
  const fs = await fronts(), its = await items();
  const t = todayStr();
  const open = its.filter((i) => i.status === "open" && !i.parentId);
  const byFront = fs.map((f) => ({
    front: f.name, id: f.id, knight: f.knightName || null,
    open: open.filter((i) => i.frontId === f.id).length,
    overdue: open.filter((i) => i.frontId === f.id && i.due && i.due < t).length,
    p1: open.filter((i) => i.frontId === f.id && i.priority === 1).length,
  }));
  return ok({ today: t, fronts: byFront, totalOpen: open.length, totalOverdue: open.filter((i) => i.due && i.due < t).length });
});

server.tool("bfm_list_fronts", "List all battle fronts (id, name, knight name/persona, color, order).", {}, async () => {
  const fs = await fronts();
  return ok(fs.map((f) => ({ id: f.id, name: f.name, knightName: f.knightName || null, knightPersona: f.knightPersona || null, color: f.color, order: f.order })));
});

server.tool("bfm_list_tasks", "List tasks/events. Optional filters: frontId or frontName, status (open|done|all, default open), includeSubtasks.", {
  frontId: z.string().optional(), frontName: z.string().optional(),
  status: z.enum(["open", "done", "all"]).optional(), includeSubtasks: z.boolean().optional(),
}, async (a) => {
  const fs = await fronts(); let its = await items();
  const f = a.frontId ? fs.find((x) => x.id === a.frontId) : (a.frontName ? findFront(fs, a.frontName) : null);
  if ((a.frontId || a.frontName) && !f) return err("No matching front.");
  const status = a.status || "open";
  if (f) its = its.filter((i) => i.frontId === f.id);
  if (status !== "all") its = its.filter((i) => i.status === status);
  if (!a.includeSubtasks) its = its.filter((i) => !i.parentId);
  return ok(its.map((i) => ({ id: i.id, title: i.title, front: frontName(fs, i.frontId), frontId: i.frontId, type: i.type, priority: i.priority, due: i.due || null, time: i.time || null, status: i.status, recurrence: i.recurrence || "none", parentId: i.parentId || null, notes: i.notes || "" })));
});

server.tool("bfm_add_task", "Create a task (or event). Provide frontId OR frontName (defaults to the first front if omitted). priority 1=urgent,2=normal,3=backlog. due is YYYY-MM-DD. recurrence: none|daily|weekdays|weekly|monthly. subtaskOf is an existing task id (nests + inherits its front).", {
  title: z.string(), frontId: z.string().optional(), frontName: z.string().optional(),
  type: z.enum(["task", "event"]).optional(), priority: z.number().int().min(1).max(3).optional(),
  due: z.string().optional(), time: z.string().optional(), estMin: z.number().int().optional(),
  notes: z.string().optional(), recurrence: z.enum(["none", "daily", "weekdays", "weekly", "monthly"]).optional(),
  subtaskOf: z.string().optional(),
}, async (a) => {
  const fs = await fronts(); const its = await items();
  if (!fs.length) return err("No battle fronts exist yet — create one with bfm_add_front first.");
  let parentId = null, frontId = null;
  if (a.subtaskOf) { const p = its.find((i) => i.id === a.subtaskOf) || findTask(its, a.subtaskOf); if (!p) return err("subtaskOf parent not found."); parentId = p.id; frontId = p.frontId; }
  if (!frontId) { const f = a.frontId ? fs.find((x) => x.id === a.frontId) : (a.frontName ? findFront(fs, a.frontName) : fs[0]); if (!f) return err("No matching front."); frontId = f.id; }
  const it = { id: uid(), frontId, type: a.type === "event" ? "event" : "task", title: a.title, notes: a.notes || "", priority: [1, 2, 3].includes(a.priority) ? a.priority : 2, due: a.due || null, time: a.time || null, estMin: a.estMin || null, status: "open", createdAt: Date.now(), parentId, deps: [], recurrence: a.recurrence || "none" };
  await writeKey("bfm-items", [...its, it]);
  return ok({ created: it.id, title: it.title, front: frontName(fs, frontId) });
});

server.tool("bfm_complete_task", "Mark a task done by id or (fuzzy) title.", { idOrTitle: z.string() }, async (a) => {
  const its = await items(); const it = findTask(its, a.idOrTitle);
  if (!it) return err("Task not found.");
  const completed = its.map((x) => x.id === it.id ? { ...x, status: "done", completedAt: Date.now() } : x);
  const clones = [];
  for (const item of completed) {
    if (item.id !== it.id) continue;
    if (!item.recurrence || item.recurrence === "none") continue;
    const todayISO = new Date().toISOString().slice(0, 10);
    const base = (item.due && item.due >= todayISO) ? item.due : todayISO;
    const next = nextRecurDue(base, item.recurrence, item.anchorDay || (item.due ? Number(item.due.split('-')[2]) : undefined));
    if (next) clones.push({ ...item, id: uidLite(), status: 'open', completedAt: null, parentId: null, due: next });
  }
  await writeKey("bfm-items", completed.concat(clones));
  return ok({ completed: it.id, title: it.title, note: it.recurrence && it.recurrence !== "none" ? (clones.length ? `Recurring: next occurrence respawned for ${clones[0].due}.` : "Recurring task completed.") : undefined });
});

server.tool("bfm_update_task", "Update fields of a task by id. Any of: title, priority, due, time, notes, frontId, recurrence, status.", {
  id: z.string(), title: z.string().optional(), priority: z.number().int().min(1).max(3).optional(),
  due: z.string().nullable().optional(), time: z.string().nullable().optional(), notes: z.string().optional(),
  frontId: z.string().optional(), recurrence: z.enum(["none", "daily", "weekdays", "weekly", "monthly"]).optional(),
  status: z.enum(["open", "done"]).optional(),
}, async (a) => {
  const its = await items(); const it = its.find((x) => x.id === a.id);
  if (!it) return err("Task not found by id.");
  const patch = {};
  ["title", "priority", "due", "time", "notes", "frontId", "recurrence", "status"].forEach((k) => { if (a[k] !== undefined) patch[k] = a[k]; });
  if (patch.status === "done" && !it.completedAt) patch.completedAt = Date.now();
  await writeKey("bfm-items", its.map((x) => x.id === a.id ? { ...x, ...patch } : x));
  return ok({ updated: a.id, fields: Object.keys(patch) });
});

server.tool("bfm_reschedule_task", "Set/clear a task's due date (YYYY-MM-DD or null) and optional time.", { id: z.string(), due: z.string().nullable(), time: z.string().nullable().optional() }, async (a) => {
  const its = await items(); const it = its.find((x) => x.id === a.id);
  if (!it) return err("Task not found by id.");
  await writeKey("bfm-items", its.map((x) => x.id === a.id ? { ...x, due: a.due, time: a.time !== undefined ? a.time : x.time } : x));
  return ok({ rescheduled: a.id, due: a.due });
});

server.tool("bfm_delete_task", "Delete a task by id (also removes its subtasks).", { id: z.string() }, async (a) => {
  const its = await items(); const it = its.find((x) => x.id === a.id);
  if (!it) return err("Task not found by id.");
  await writeKey("bfm-items", its.filter((x) => x.id !== a.id && x.parentId !== a.id));
  return ok({ deleted: a.id, title: it.title });
});

server.tool("bfm_add_front", "Create a battle front. color is a hex; creature is the knight archetype (goblin|owl|knight|merchant|dragon|golem|fox|cat).", {
  name: z.string(), color: z.string().optional(), creature: z.string().optional(), note: z.string().optional(),
}, async (a) => {
  const fs = await fronts();
  const PAL = ["#3D5A80", "#5F7A4E", "#B07D2B", "#5C6672", "#4A4E8C", "#7D4E6E", "#2E7D74", "#8C5A3C"];
  const KEYS = ["goblin", "owl", "knight", "merchant", "dragon", "golem", "fox", "cat"];
  const f = { id: uid(), name: a.name, color: a.color || PAL[fs.length % PAL.length], creature: KEYS.includes(a.creature) ? a.creature : KEYS[fs.length % KEYS.length], note: a.note || "", order: fs.length };
  await writeKey("bfm-fronts", [...fs, f]);
  return ok({ created: f.id, name: f.name });
});

server.tool("bfm_set_knight", "Rename / re-personalize a front's knight, or recolor the front. Provide frontId + any of name, persona, color.", {
  frontId: z.string(), name: z.string().optional(), persona: z.string().optional(), color: z.string().optional(),
}, async (a) => {
  const fs = await fronts(); const f = fs.find((x) => x.id === a.frontId);
  if (!f) return err("Front not found by id.");
  const patch = {}; if (a.name !== undefined) patch.knightName = a.name; if (a.persona !== undefined) patch.knightPersona = a.persona; if (a.color) patch.color = a.color;
  await writeKey("bfm-fronts", fs.map((x) => x.id === a.frontId ? { ...x, ...patch } : x));
  return ok({ updated: a.frontId, fields: Object.keys(patch) });
});

/* ---------- boot ---------- */
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[bfm-bridge] ready (stdio). Scoped to user " + (process.env.BFM_USER_ID || process.env.BFM_USER_EMAIL || "?") + " on " + SUPABASE_URL);
