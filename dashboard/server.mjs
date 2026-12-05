#!/usr/bin/env node
// Local dashboard for the agent rooms. No dependency: Node's http + the kit's own scripts.
//
// Why it is careful: this page edits settings, runs `kit upgrade`, creates repos and edits files, so
//   - it listens on 127.0.0.1 only (never 0.0.0.0), and answers only when the Host header is localhost / 127.0.0.1 (DNS rebinding),
//   - every request needs the token (dashboard/.token, first visit via ?token=, then an HttpOnly cookie),
//   - every request that changes something must carry the custom header `x-kit: 1` (a cross-site form cannot send it) and a same-origin Origin.
//
// Real time: the pages are PUSHED, not polled. The server watches each room's .agents folder (fs.watch) and tells the open pages what
// changed over Server-Sent Events (/api/events, /api/p/<name>/events); raw logs stream their new lines (/api/p/<name>/logstream/<log>).
// Only the Analyze page long-polls (/api/p/<name>/analyze?wait=<hash>), because it is recomputed from the logs.
//
//   node dashboard/server.mjs            (usually through dashboard/dashboard.sh or `kit dashboard`)
//   DASH_PORT=4777  AGENT_ROOMS_FILE=...  KIT_PROJECTS_DIR=...
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mergeCosts, selectProjects } from "./costmerge.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KIT = path.dirname(HERE);
const PUBLIC = path.join(HERE, "public");
const DATA = process.env.DASH_DATA_DIR || path.join(HERE, "data");
const PORT = Number(process.env.DASH_PORT || 4777);
const HOST = "127.0.0.1";
const ROOMS_FILE = process.env.AGENT_ROOMS_FILE || path.join(KIT, "bridge-bot", "rooms.json");
const PROJECTS_DIR = process.env.KIT_PROJECTS_DIR || path.join(os.homedir(), "Documents", "projects");
const KIT_BIN = path.join(KIT, "kit");
const DASH_DATA = path.join(HERE, "dash_data.py");
fs.mkdirSync(DATA, { recursive: true });

// ---------- token ----------
const TOKEN_FILE = process.env.DASH_TOKEN_FILE || path.join(HERE, ".token");
function loadToken() {
  try { const t = fs.readFileSync(TOKEN_FILE, "utf8").trim(); if (t.length >= 32) return t; } catch { /* create below */ }
  const t = crypto.randomBytes(24).toString("hex");
  fs.writeFileSync(TOKEN_FILE, t + "\n", { mode: 0o600 });
  return t;
}
const TOKEN = loadToken();
const safeEq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// ---------- helpers ----------
const json = (res, code, obj) => { const b = JSON.stringify(obj); res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(b); };
const fail = (res, code, msg) => json(res, code, { error: msg });
async function bodyOf(req, limit = 2_000_000) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw new Error("body quá lớn"); chunks.push(c); }
  const t = Buffer.concat(chunks).toString("utf8");
  if (!t) return {};
  try { return JSON.parse(t); } catch { throw new Error("JSON không hợp lệ"); }
}
const run = (cmd, args, opts = {}) => new Promise((resolve) => {
  const p = execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: opts.timeout ?? 60_000, cwd: opts.cwd, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } },
    (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) }));
  if (opts.input !== undefined) { p.stdin.end(opts.input); }
});
async function py(project, args, input) {
  const r = await run("python3", ["-I", DASH_DATA, ...args], { cwd: project.path, input });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || "python lỗi").trim().split("\n").slice(-3).join(" | "));
  try { return JSON.parse(r.stdout); } catch { throw new Error("dash_data trả dữ liệu không đọc được: " + r.stdout.slice(0, 120)); }
}

// ---------- registry, default project ----------
function rooms() {
  try { return (JSON.parse(fs.readFileSync(ROOMS_FILE, "utf8")).rooms || []).filter((r) => r && r.name && r.path); } catch { return []; }
}
const STATE_FILE = path.join(DATA, "state.json");
function state() { try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return {}; } }
function saveState(s) { fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); }
function projectOf(name) { return rooms().find((r) => r.name === name) || null; }
const tmuxHas = async (name) =>
  (await run("tmux", ["has-session", "-t", `room-${name}`], { timeout: 5000 })).code === 0 ||
  (await run("pm2", ["describe", `room-${name}-manager`], { timeout: 5000 })).code === 0; // phòng chạy bằng pm2
function readKv(file) {
  const out = {};
  try { for (const l of fs.readFileSync(file, "utf8").split("\n")) { const m = l.match(/^([A-Z_][A-Z0-9_]*)="?([^"\n]*)"?\s*$/); if (m) out[m[1]] = m[2]; } } catch { /* none */ }
  return out;
}
// dotenv-style (what `node --env-file` understands): quotes, and a trailing "  # comment" on unquoted values
function readDotenv(file) {
  const out = {};
  let text = ""; try { text = fs.readFileSync(file, "utf8"); } catch { return out; }
  for (const raw of text.split("\n")) {
    const l = raw.trim(); if (!l || l.startsWith("#")) continue;
    const m = l.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/); if (!m) continue;
    let v = m[2];
    const q = v[0];
    if (q === '"' || q === "'") { const end = v.indexOf(q, 1); v = end > 0 ? v.slice(1, end) : v.slice(1); } else { v = v.replace(/\s+#.*$/, "").trim(); }
    out[m[1]] = v;
  }
  return out;
}
const read = (f, d = "") => { try { return fs.readFileSync(f, "utf8"); } catch { return d; } };
let ghCache = { at: 0, ok: false };
async function ghLoggedIn() {   // `gh auth status` calls GitHub: do not run it on every refresh of the page
  if (Date.now() - ghCache.at > 60_000) ghCache = { at: Date.now(), ok: (await run("gh", ["auth", "status"], { timeout: 8000 })).code === 0 };
  return ghCache.ok;
}
const kitHead = async () => (await run("git", ["-C", KIT, "rev-parse", "--short", "HEAD"], { timeout: 5000 })).stdout.trim();

async function projectSummary(r, def) {
  const exists = fs.existsSync(r.path);
  const env = exists ? readKv(path.join(r.path, ".agents", "room.env")) : {};
  const board = exists ? read(path.join(r.path, ".agents", "board.md")) : "";
  const tasks = [...board.matchAll(/^- \[( |x)\] `(T\d+)` \[(\w+)\]/gm)].map((m) => ({ id: m[2], state: m[3], done: m[1] === "x" }));
  const open = tasks.filter((t) => !t.done);
  return {
    name: r.name, path: r.path, topic: r.topicId, exists, default: def === r.name,
    running: exists ? await tmuxHas(r.name) : false, auto_mode: env.AUTO_MODE === "true",
    phase: (board.match(/^- \*\*Current Phase:\*\*\s*(\S+)/m) || [])[1] || "",
    open: open.length, total: tasks.length, current: open[0] ? { id: open[0].id, state: open[0].state } : null,
    kit_version: read(path.join(r.path, ".agents", "kit-version")).trim(),
  };
}

// ---------- jobs (upgrade, create project): output is polled ----------
const jobs = new Map();
function newJob(title) {
  const id = crypto.randomBytes(6).toString("hex");
  const job = { id, title, lines: [], done: false, code: null, started: Date.now(), result: null };
  jobs.set(id, job);
  if (jobs.size > 40) jobs.delete(jobs.keys().next().value);
  return job;
}
const jlog = (job, text) => { for (const l of String(text).split("\n")) if (l.length) job.lines.push(l); if (job.lines.length > 5000) job.lines.splice(0, 1000); };
function jobSpawn(job, cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: opts.cwd || KIT, env: { ...process.env, ...(opts.env || {}), TERM: "dumb" }, stdio: ["ignore", "pipe", "pipe"] });
    p.stdout.on("data", (d) => jlog(job, d.toString()));
    p.stderr.on("data", (d) => jlog(job, d.toString()));
    p.on("error", (e) => { jlog(job, "lỗi chạy lệnh: " + e.message); resolve(1); });
    p.on("close", (c) => resolve(c ?? 1));
  });
}

// ---------- memory of Claude: ~/.claude/projects/<path with every non-alphanumeric as ->/memory ----------
const encodePath = (p) => p.replace(/[^A-Za-z0-9]/g, "-");
const memoryDir = (project) => path.join(os.homedir(), ".claude", "projects", encodePath(project.path), "memory");
const MEM_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.md$/;
function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const out = {};
  if (m) for (const l of m[1].split("\n")) { const k = l.match(/^(\w+):\s*(.*)$/); if (k) out[k[1]] = k[2].trim(); else { const t = l.match(/^\s+type:\s*(.*)$/); if (t) out.type = t[1].trim(); } }
  return out;
}
function backupFile(file, kind) {
  if (!fs.existsSync(file)) return;
  const dir = path.join(DATA, "backups", kind);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.copyFileSync(file, path.join(dir, `${path.basename(file)}.${stamp}`));
  const mine = fs.readdirSync(dir).filter((f) => f.startsWith(path.basename(file) + ".")).sort();
  for (const old of mine.slice(0, Math.max(0, mine.length - 20))) fs.unlinkSync(path.join(dir, old));
}
function writeAtomic(file, content) { const tmp = file + ".tmp-" + process.pid; fs.writeFileSync(tmp, content); fs.renameSync(tmp, file); }

// ---------- Telegram (create the Topic of a new project in the bridge's group) ----------
async function createTopic(title) {
  const env = readDotenv(path.join(KIT, "bridge-bot", ".env"));
  if (!env.BOT_TOKEN || !env.TELEGRAM_CHAT_ID) throw new Error("bridge-bot/.env chưa có BOT_TOKEN hoặc TELEGRAM_CHAT_ID");
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/createForumTopic`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: Number(env.TELEGRAM_CHAT_ID), name: title }),
    signal: AbortSignal.timeout(20_000),
  });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) throw new Error(`Telegram từ chối tạo Topic: ${d.description || r.status}. Kiểm tra group đã bật Topics và bot là admin có quyền quản lý Topics.`);
  return d.result.message_thread_id;
}

// ---------- real time: file watchers -> topics -> Server-Sent Events ----------
// the log files a room has, by key (same keys as dash_data.py LOG_FILES), relative to .agents/
const LOG_KEYS = { activity: "logs/activity.log", manager: "logs/manager.log", planner: "logs/planner.log", "planner.err": "logs/planner.err", techlead: "logs/techlead.log", tools: "logs/tools.log", run: "run.log",
  usage: "logs/usage.log", plan: "logs/plan.log", ops: "logs/ops.log", "manager.err": "logs/manager.err", "techlead.err": "logs/techlead.err" };
const LOG_TOPIC = Object.fromEntries(Object.entries(LOG_KEYS).map(([k, v]) => [v, `log:${k}`]));
function topicsOf(filename) {
  const f = String(filename || "").replace(/\\/g, "/");
  if (!f || f.startsWith(".git")) return [];
  if (LOG_TOPIC[f]) return [LOG_TOPIC[f]];
  if (f === "board.md" || f === "watcher.pid" || f === "manager.lock") return ["board"];
  if (f === "room.env") return ["board", "config"];
  if (f === "config.sh") return ["config"];
  if (f === "plan.pid" || f.startsWith("plan/")) return ["plans"];
  if (f.startsWith("tasks/") || f.startsWith("epics/")) return ["board", "task"];
  if (f.startsWith("status/") || f.startsWith("timeline/") || f.startsWith("progress/") || f.startsWith("queue/")) return ["board"];
  return [];
}
const hubs = new Map();   // project name -> { watchers, clients:Set<fn(topics)>, pending:Set, timer, memTimer }
function hubFor(project) {
  let h = hubs.get(project.name);
  if (!h) { h = { project, watchers: [], clients: new Set(), pending: new Set(), timer: null, memTimer: null }; hubs.set(project.name, h); }
  return h;
}
function hubEmit(h, topics) {
  for (const t of topics) h.pending.add(t);
  if (h.timer) return;
  h.timer = setTimeout(() => {   // coalesce a burst of writes into one event
    const batch = [...h.pending]; h.pending.clear(); h.timer = null;
    for (const fn of h.clients) { try { fn(batch); } catch { /* a dead client is removed on close */ } }
  }, 120);
}
function watchDir(h, dir, recursive, mapName) {
  try {
    const w = fs.watch(dir, { recursive }, (_ev, name) => { const t = mapName(name); if (t.length) hubEmit(h, t); });
    w.on("error", () => { /* folder removed: the next subscriber starts a fresh watch */ });
    h.watchers.push(w);
    return true;
  } catch { return false; }
}
function hubStart(h) {
  const agents = path.join(h.project.path, ".agents");
  watchDir(h, agents, true, topicsOf);
  const startMem = () => {   // Claude's memory folder may not exist yet: look again until it does
    const dir = memoryDir(h.project);
    if (fs.existsSync(dir)) { watchDir(h, dir, false, (n) => (n ? ["memory"] : [])); return true; }
    return false;
  };
  if (!startMem()) h.memTimer = setInterval(() => { if (startMem()) { clearInterval(h.memTimer); h.memTimer = null; hubEmit(h, ["memory"]); } }, 5000);
}
function hubStop(h) {
  for (const w of h.watchers) { try { w.close(); } catch { /* ignore */ } }
  h.watchers = []; if (h.memTimer) { clearInterval(h.memTimer); h.memTimer = null; } if (h.timer) { clearTimeout(h.timer); h.timer = null; }
  h.pending.clear(); hubs.delete(h.project.name);
}
function subscribe(project, fn) {
  const h = hubFor(project);
  if (!h.clients.size) hubStart(h);
  h.clients.add(fn);
  return () => { h.clients.delete(fn); if (!h.clients.size) hubStop(h); };
}
function sseOpen(req, res) {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
  res.write("retry: 2000\n\n");
  const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const closers = [() => clearInterval(ping)];
  req.on("close", () => { for (const c of closers) { try { c(); } catch { /* ignore */ } } });
  return { send, onClose: (fn) => closers.push(fn) };
}

// the project list: who runs, who is working. Pushed when a board changes and when tmux starts/stops a room (tmux has no events: checked every 3 s).
const globalClients = new Set();
let globalWatch = null;
function globalStart() {
  const dirs = new Map(); let last = "";
  const check = async () => {
    const sig = JSON.stringify(await Promise.all(rooms().map(async (r) => [r.name, await tmuxHas(r.name), (() => { try { return fs.statSync(path.join(r.path, ".agents", "board.md")).mtimeMs; } catch { return 0; } })(),
      (() => { try { return fs.statSync(path.join(r.path, ".agents", "room.env")).mtimeMs; } catch { return 0; } })()])));
    if (sig !== last) { last = sig; for (const fn of globalClients) fn(); }
  };
  const kick = () => { clearTimeout(kick.t); kick.t = setTimeout(() => check().catch(() => {}), 150); };
  for (const r of rooms()) {
    try { const w = fs.watch(path.join(r.path, ".agents"), { recursive: false }, (_e, n) => { if (n === "board.md" || n === "room.env") kick(); }); w.on("error", () => {}); dirs.set(r.name, w); } catch { /* no room folder */ }
  }
  const timer = setInterval(() => check().catch(() => {}), 3000);
  check().catch(() => {});
  return () => { clearInterval(timer); clearTimeout(kick.t); for (const w of dirs.values()) { try { w.close(); } catch { /* ignore */ } } };
}
function globalSubscribe(fn) {
  if (!globalClients.size) globalWatch = globalStart();
  globalClients.add(fn);
  return () => { globalClients.delete(fn); if (!globalClients.size && globalWatch) { globalWatch(); globalWatch = null; } };
}

// ---------- a raw log as a stream: the tail first, then every new line (filtered the same way as the page asks) ----------
const ERR_RE = /⚠|⛔|✘|❌|\bERROR\b|\berror\b|[Ll]ỗi|\bfail(ed|ure)?\b|\bFAIL\b|Traceback|[Ee]xception|stuck|kẹt/i;
const stripAnsi = (t) => t.replace(/\x1b\[[0-9;]*m/g, "");
function prettyUsage(line) {
  let r; try { r = JSON.parse(line); } catch { return line; }
  const pad = (v, n) => String(v ?? "").slice(0, n).padEnd(n);
  const num = (v, n) => Number(v || 0).toLocaleString("en-US").padStart(n);
  return `${r.ts || ""}  ${pad(r.role, 8)} ${pad(r.label, 34)} ${pad(r.engine || "claude", 8)} ${pad(r.model, 26)} ${String(r.turns || 0).padStart(3)}t  in ${num(r.input, 7)} out ${num(r.output, 6)} cache ${num(r.cache_read, 8)}${r.cost_usd ? ` $${Number(r.cost_usd).toFixed(3)}` : ""}${r.ok === false ? "  ✘ FAILED" : ""}`;
}
function lineFilter(q, err, pretty, key) {
  let rx = null;
  if (q) { try { rx = new RegExp(q, "i"); } catch { rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); } }
  return (line) => {
    const shown = pretty && key === "usage" ? prettyUsage(line) : line;
    const plain = stripAnsi(shown);
    if (err && !ERR_RE.test(plain)) return null;
    if (rx && !rx.test(plain)) return null;
    return shown;
  };
}
async function streamLog(req, res, project, key, q) {
  const tail = Math.max(20_000, Math.min(Number(q.get("tail")) || 400_000, 4_000_000));
  const query = (q.get("q") || "").slice(0, 200), err = q.get("err") === "1", pretty = q.get("pretty") === "1";
  const file = path.join(project.path, ".agents", LOG_KEYS[key]);
  const init = await py(project, ["logfile", key, String(tail), "", query, err ? "1" : "0", pretty ? "1" : "0"]);
  const sse = sseOpen(req, res);
  sse.send("init", init);
  let offset = init.size || 0, carry = "", busy = false, again = false, closed = false;
  const filt = lineFilter(query, err, pretty, key);
  const pump = () => {
    if (closed) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      let size = 0; try { size = fs.statSync(file).size; } catch { size = 0; }
      if (size < offset) { sse.send("reset", {}); offset = size; carry = ""; return; }   // rotated or cleared: the page reopens the stream
      if (size === offset) return;
      const fd = fs.openSync(file, "r"); const buf = Buffer.alloc(Math.min(size - offset, 4_000_000));
      const n = fs.readSync(fd, buf, 0, buf.length, offset); fs.closeSync(fd); offset += n;
      const text = carry + buf.subarray(0, n).toString("utf8"); const parts = text.split("\n"); carry = parts.pop();
      const out = parts.map(filt).filter((l) => l !== null);
      if (out.length) sse.send("append", { text: out.join("\n") + "\n", lines: parts.length, size: offset });
      else sse.send("size", { size: offset });
    } finally { busy = false; if (again) { again = false; setImmediate(pump); } }
  };
  const unsub = subscribe(project, (topics) => { if (topics.includes(`log:${key}`)) pump(); });
  const safety = setInterval(pump, 2000);   // fs.watch can miss a write; this only reads the size
  sse.onClose(() => { closed = true; unsub(); clearInterval(safety); });
}

// ---------- OpenCode models: what the dropdowns offer (`opencode models` lists the providers you connected) ----------
let modelCache = { at: 0, models: [], error: "" };
async function opencodeModels() {
  if (Date.now() - modelCache.at < 60_000 && modelCache.models.length) return modelCache;
  const r = await run("opencode", ["models"], { timeout: 20_000, cwd: os.tmpdir() });
  const models = r.stdout.split("\n").map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter((l) => /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:\/-]+$/.test(l));
  modelCache = { at: Date.now(), models, error: models.length ? "" : (r.stderr || "opencode models không trả về gì").trim().slice(0, 200) };
  return modelCache;
}
// every OpenCode model a request names must be one the user's OpenCode really lists (a typo would make the daemon fall back to Claude)
async function checkModels(list) {
  const c = await opencodeModels();
  if (!c.models.length) return "";   // catalog unavailable: let the daemon's own fallback handle it
  const bad = list.filter((m) => m && !c.models.includes(m));
  return bad.length ? `model không có trong \`opencode models\`: ${bad.join(", ")}` : "";
}

// ---------- analyze: long polling ----------
const analyzeCache = new Map();
async function analyzeOf(project, range) {
  const k = `${project.name}:${range}`; const c = analyzeCache.get(k);
  if (c && Date.now() - c.at < 1500) return c.data;
  const data = await py(project, ["analyze", range]);
  analyzeCache.set(k, { at: Date.now(), data });
  return data;
}
async function longPollAnalyze(req, res, project, q) {
  const range = ["24h", "7d", "30d", "all"].includes(q.get("range")) ? q.get("range") : "7d";
  const wait = q.get("wait") || "";
  const timeout = Math.max(500, Math.min(Number(q.get("timeout")) || 25_000, 55_000));
  let data = await analyzeOf(project, range);
  if (!wait || wait !== data.hash) return json(res, 200, data);   // first call, or something changed since the page last looked
  let closed = false; req.on("close", () => { closed = true; });
  const deadline = Date.now() + timeout;
  while (!closed && Date.now() < deadline) {
    await new Promise((resolve) => {   // sleep until a log or the board changes, or the deadline
      let done = false; const fin = () => { if (!done) { done = true; clearTimeout(t); unsub(); resolve(); } };
      const unsub = subscribe(project, (topics) => { if (topics.some((x) => x === "board" || x.startsWith("log:"))) { setTimeout(fin, 700); } });   // let a burst settle
      const t = setTimeout(fin, Math.max(0, deadline - Date.now()));
    });
    if (closed) return;
    analyzeCache.delete(`${project.name}:${range}`);
    data = await analyzeOf(project, range);
    if (data.hash !== wait) return json(res, 200, data);
  }
  if (!closed) json(res, 200, { unchanged: true, hash: data.hash, now: data.now });
}

// ---------- API ----------
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;
const TID_RE = /^T\d{1,4}$/;
const AGENTS = new Set(["manager", "planner", "techlead", "dev", "activity"]);

async function api(req, res, url) {
  const m = (re) => url.pathname.match(re);
  const method = req.method;
  let r;

  if (url.pathname === "/api/meta" && method === "GET") {
    const bridge = (await run("tmux", ["has-session", "-t", "agent-bridge"], { timeout: 5000 })).code === 0 || (await run("pm2", ["describe", "agent-bridge"], { timeout: 5000 })).code === 0;
    const env = readDotenv(path.join(KIT, "bridge-bot", ".env"));
    return json(res, 200, { kit_dir: KIT, kit_version: await kitHead(), bridge_running: bridge, telegram_ready: !!(env.BOT_TOKEN && env.TELEGRAM_CHAT_ID),
      projects_dir: PROJECTS_DIR, port: PORT, gh: await ghLoggedIn() });
  }
  if (url.pathname === "/api/events" && method === "GET") {
    const sse = sseOpen(req, res);
    sse.send("hello", { t: Date.now() });
    sse.onClose(globalSubscribe(() => sse.send("projects", { t: Date.now() })));
    return;
  }
  if (url.pathname === "/api/opencode-models" && method === "GET") {
    const c = await opencodeModels();
    return json(res, 200, { models: c.models, error: c.error });
  }
  if (url.pathname === "/api/projects" && method === "GET") {
    const all = rooms();
    const chosen = state().default;   // the starred project; when none is starred (or it was removed) the first one is the default
    const def = all.some((x) => x.name === chosen) ? chosen : (all[0] && all[0].name) || null;
    const list = await Promise.all(all.map((x) => projectSummary(x, def)));
    return json(res, 200, { projects: list, default: def });
  }
  if (url.pathname === "/api/cost" && method === "GET") {   // cost of every project, merged (one failing project only gets an `error` entry)
    const r = url.searchParams.get("range") || "7d", g = url.searchParams.get("agent") || "all";
    const range = ["24h", "7d", "30d", "all"].includes(r) ? r : "7d", agent = ["planner", "dev", "techlead", "rest"].includes(g) ? g : "all";
    const parts = await Promise.all(selectProjects(rooms(), url.searchParams.getAll("project")).map(async (x) => {
      if (!fs.existsSync(x.path)) return { name: x.name, data: { error: "thư mục project không còn tồn tại" } };
      try { return { name: x.name, data: await py(x, ["cost", range, agent]) }; } catch (e) { return { name: x.name, data: { error: e.message } }; }
    }));
    return json(res, 200, { ...mergeCosts(parts), range, agent });
  }
  if (url.pathname === "/api/default" && method === "POST") {
    const b = await bodyOf(req);
    if (!projectOf(b.name)) return fail(res, 404, "không thấy project");
    const s = state(); s.default = b.name; saveState(s);
    return json(res, 200, { ok: true, default: b.name });
  }
  if ((r = m(/^\/api\/jobs\/([a-f0-9]+)$/)) && method === "GET") {
    const job = jobs.get(r[1]);
    if (!job) return fail(res, 404, "job không tồn tại");
    const from = Number(url.searchParams.get("from") || 0);
    return json(res, 200, { id: job.id, title: job.title, lines: job.lines.slice(from), next: job.lines.length, done: job.done, code: job.code, result: job.result });
  }
  if (url.pathname === "/api/projects" && method === "POST") return createProject(req, res);

  if ((r = m(/^\/api\/p\/([^/]+)\/(.+)$/))) {
    const project = projectOf(decodeURIComponent(r[1]));
    if (!project) return fail(res, 404, "không thấy project");
    if (!fs.existsSync(project.path)) return fail(res, 404, "thư mục project không còn tồn tại: " + project.path);
    const sub = r[2];
    try {
      let s;
      if (sub === "board" && method === "GET") return json(res, 200, { ...(await py(project, ["board"])), running: await tmuxHas(project.name), topic: project.topicId, path: project.path });
      if ((s = sub.match(/^task\/(T\d+)$/)) && method === "GET") { if (!TID_RE.test(s[1])) return fail(res, 400, "mã ticket sai"); return json(res, 200, await py(project, ["task", s[1]])); }
      if ((s = sub.match(/^log\/(\w+)\/(T\d+)$/)) && method === "GET") {
        if (!AGENTS.has(s[1]) || !TID_RE.test(s[2])) return fail(res, 400, "agent hoặc ticket sai");
        return json(res, 200, await py(project, ["log", s[1], s[2], url.searchParams.get("etag") || ""]));
      }
      if (sub === "events" && method === "GET") {
        const sse = sseOpen(req, res);
        sse.send("hello", { t: Date.now() });
        sse.onClose(subscribe(project, (topics) => sse.send("change", { topics })));
        return;
      }
      if ((s = sub.match(/^logstream\/([a-z.]+)$/)) && method === "GET") {
        if (!LOG_KEYS[s[1]]) return fail(res, 400, "log không hợp lệ");
        return await streamLog(req, res, project, s[1], url.searchParams);
      }
      if (sub === "analyze" && method === "GET") return await longPollAnalyze(req, res, project, url.searchParams);
      if (sub === "logs" && method === "GET") return json(res, 200, await py(project, ["logs"]));
      if ((s = sub.match(/^logfile\/([a-z.]+)$/)) && method === "GET") {
        if (!LOG_KEYS[s[1]]) return fail(res, 400, "log không hợp lệ");
        const q = url.searchParams;
        const tail = Math.max(20_000, Math.min(Number(q.get("tail")) || 400_000, 4_000_000));
        return json(res, 200, await py(project, ["logfile", s[1], String(tail), q.get("etag") || "", (q.get("q") || "").slice(0, 200), q.get("err") === "1" ? "1" : "0", q.get("pretty") === "1" ? "1" : "0"]));
      }
      if ((s = sub.match(/^logfile\/([a-z.]+)\/download$/)) && method === "GET") {
        if (!LOG_KEYS[s[1]]) return fail(res, 400, "log không hợp lệ");
        const file = path.join(project.path, ".agents", LOG_KEYS[s[1]]);
        if (!fs.existsSync(file)) return fail(res, 404, "log chưa có");
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="${project.name}-${path.basename(file)}"`, "cache-control": "no-store" });
        return fs.createReadStream(file).pipe(res);
      }
      if (sub === "cost" && method === "GET") { const r = url.searchParams.get("range") || "7d"; const g = url.searchParams.get("agent") || "all"; return json(res, 200, await py(project, ["cost", ["24h", "7d", "30d", "all"].includes(r) ? r : "7d", ["planner", "dev", "techlead", "rest"].includes(g) ? g : "all"])); }
      if (sub === "context" && method === "GET") return json(res, 200, await py(project, ["context"]));
      if (sub === "context" && method === "POST") { const b = await bodyOf(req); if (!Array.isArray(b.items)) return fail(res, 400, "thiếu danh sách items"); return json(res, 200, await py(project, ["context-set"], JSON.stringify({ items: b.items }))); }
      if (sub === "context/check" && method === "GET") return json(res, 200, await py(project, ["context-check", String(url.searchParams.get("path") || "")]));
      if (sub === "context/subrepos" && method === "GET") return json(res, 200, await py(project, ["context-subrepos", String(url.searchParams.get("path") || "")]));
      if (sub === "plans" && method === "GET") return json(res, 200, await py(project, ["plans"]));
      if ((s = sub.match(/^plans\/(\d{8}-\d{6})$/)) && method === "GET") return json(res, 200, await py(project, ["plan-item", s[1]]));
      if (sub === "agents" && method === "GET") return json(res, 200, await py(project, ["agents"]));
      if (sub === "agents" && method === "POST") {
        const b = await bodyOf(req);
        if (!b.changes || typeof b.changes !== "object") return fail(res, 400, "thiếu thay đổi");
        const err = await checkModels(Object.entries(b.changes).filter(([k]) => /_MODEL$/.test(k) && !/CLAUDE_MODEL$/.test(k) && !/^MODEL_/.test(k)).map(([, v]) => String(v)));
        if (err) return json(res, 200, { ok: false, error: err });
        return json(res, 200, await py(project, ["agents-set"], JSON.stringify(b.changes)));
      }
      if (sub === "agents/preset" && method === "POST") {
        const b = await bodyOf(req);
        const err = await checkModels([String(b.model || "")]);
        if (err) return json(res, 200, { ok: false, error: err });
        return json(res, 200, await py(project, ["agents-preset", String(b.preset || ""), String(b.model || ""), String(b.until || "")]));
      }
      if (sub === "agents/dev" && method === "POST") {
        const b = await bodyOf(req);
        const err = await checkModels([...(b.models || []), ...(b.rules || []).map((r) => r.model)].map(String));
        if (err) return json(res, 200, { ok: false, error: err });
        return json(res, 200, await py(project, ["dev-set"], JSON.stringify({ models: b.models, rules: b.rules })));
      }
      if (sub === "agents/test" && method === "POST") {   // a one-word question to a model: is it connected and fast enough
        const b = await bodyOf(req); const model = String(b.model || "");
        const err = await checkModels([model]); if (err || !model) return json(res, 200, { ok: false, error: err || "thiếu model" });
        const t0 = Date.now();
        const r = await run("opencode", ["run", "--model", model, "--format", "json", "Trả lời đúng một từ: xong"], { timeout: 70_000, cwd: os.tmpdir() });
        const text = r.stdout.split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        const reply = text.filter((e) => e.type === "text").map((e) => e.part?.text || "").join("").trim();
        const tok = text.filter((e) => e.type === "step_finish").reduce((a, e) => a + (e.part?.tokens?.input || 0) + (e.part?.tokens?.output || 0), 0);
        const errEv = text.find((e) => e.type === "error");
        if (r.code !== 0 || errEv || !reply) return json(res, 200, { ok: false, ms: Date.now() - t0, error: errEv ? JSON.stringify(errEv.error).slice(0, 200) : (r.code === 143 || r.code === 124 ? "quá 70 giây không trả lời" : (r.stderr || "không có phản hồi").trim().slice(0, 200)) });
        return json(res, 200, { ok: true, ms: Date.now() - t0, reply: reply.slice(0, 80), tokens: tok });
      }
      if (sub === "config" && method === "GET") return json(res, 200, await py(project, ["config"]));
      if (sub === "config" && method === "POST") {
        const b = await bodyOf(req);
        if (!/^[A-Z_]{3,40}$/.test(String(b.key))) return fail(res, 400, "khóa sai");
        return json(res, 200, await py(project, ["config-set", String(b.key), String(b.value ?? "")]));
      }
      if (sub === "config-sh" && method === "GET") return json(res, 200, await py(project, ["config-sh"]));
      if (sub === "config-sh" && method === "POST") {
        const b = await bodyOf(req, 500_000);
        if (typeof b.text !== "string") return fail(res, 400, "thiếu nội dung");
        return json(res, 200, await py(project, ["config-sh-write"], b.text));
      }
      if (sub === "readiness" && method === "GET") return json(res, 200, { ...(await py(project, ["readiness"])), kit_head: await kitHead() });
      if (sub === "upgrade" && method === "POST") {
        const b = await bodyOf(req);
        const job = newJob(`kit upgrade ${project.name}`);
        jlog(job, `$ kit upgrade ${project.name}${b.force ? "  (KIT_UPGRADE_FORCE=1: bỏ qua việc đang chờ bạn)" : ""}`);
        jobSpawn(job, KIT_BIN, ["upgrade", project.name], { env: b.force ? { KIT_UPGRADE_FORCE: "1" } : {} }).then((code) => { job.done = true; job.code = code; });
        return json(res, 200, { job: job.id });
      }
      if (sub === "memory" && method === "GET") {
        const dir = memoryDir(project);
        if (!fs.existsSync(dir)) return json(res, 200, { dir, exists: false, files: [] });
        const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => {
          const st = fs.statSync(path.join(dir, f)); const text = fs.readFileSync(path.join(dir, f), "utf8"); const fm = frontmatter(text);
          return { name: f, size: st.size, mtime: st.mtime.toISOString(), title: fm.name || "", description: fm.description || "", type: fm.type || "" };
        }).sort((a, b) => (a.name === "MEMORY.md" ? -1 : b.name === "MEMORY.md" ? 1 : a.name.localeCompare(b.name)));
        return json(res, 200, { dir, exists: true, files });
      }
      if (sub === "memory/file") {
        const name = url.searchParams.get("name") || "";
        if (!MEM_NAME.test(name)) return fail(res, 400, "tên file không hợp lệ (chỉ chữ, số, . _ - và đuôi .md)");
        const dir = memoryDir(project); const file = path.join(dir, name);
        if (method === "GET") { if (!fs.existsSync(file)) return fail(res, 404, "không thấy file"); const st = fs.statSync(file); return json(res, 200, { name, content: fs.readFileSync(file, "utf8"), mtime: st.mtime.toISOString(), size: st.size }); }
        if (method === "PUT" || method === "POST") {
          const b = await bodyOf(req, 1_000_000);
          if (typeof b.content !== "string") return fail(res, 400, "thiếu nội dung");
          if (method === "POST" && fs.existsSync(file)) return fail(res, 409, "file đã tồn tại");
          if (method === "PUT") {
            if (!fs.existsSync(file)) return fail(res, 404, "không thấy file");
            if (b.mtime && fs.statSync(file).mtime.toISOString() !== b.mtime) return fail(res, 409, "file vừa bị đổi ở nơi khác (Claude hoặc bạn). Tải lại rồi sửa tiếp để không ghi đè.");
          }
          fs.mkdirSync(dir, { recursive: true });
          backupFile(file, encodePath(project.path));
          writeAtomic(file, b.content);
          return json(res, 200, { ok: true, mtime: fs.statSync(file).mtime.toISOString() });
        }
        if (method === "DELETE") {
          if (!fs.existsSync(file)) return fail(res, 404, "không thấy file");
          backupFile(file, encodePath(project.path)); fs.unlinkSync(file);
          return json(res, 200, { ok: true });
        }
      }
    } catch (e) { return fail(res, 500, e.message); }
    return fail(res, 404, "API không tồn tại");
  }
  return fail(res, 404, "API không tồn tại");
}

async function createProject(req, res) {
  const b = await bodyOf(req);
  const name = String(b.name || "").trim();
  const port = Number(b.port);
  const vis = ["public", "private", "none"].includes(b.github) ? b.github : "public";
  if (!NAME_RE.test(name)) return fail(res, 400, "Tên project chỉ gồm chữ, số, '.', '_' và '-' (tối đa 61 ký tự)");
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return fail(res, 400, "Port phải là số từ 1024 đến 65535");
  if (rooms().some((x) => x.name === name)) return fail(res, 409, "Đã có project tên này");
  const dir = path.join(PROJECTS_DIR, name);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) return fail(res, 409, `Thư mục ${dir} đã tồn tại và không rỗng`);
  if (rooms().some((x) => String(readKv(path.join(x.path, ".agents", "room.env")).APP_PORT) === String(port))) return fail(res, 409, `Port ${port} đang được project khác dùng`);
  if (vis !== "none") {
    if (!(await ghLoggedIn())) return fail(res, 400, "gh chưa đăng nhập (chạy `gh auth login`) hoặc chọn không tạo repo GitHub");
  }
  const job = newJob(`Tạo project ${name}`);
  json(res, 200, { job: job.id });
  (async () => {
    try {
      jlog(job, `▶ Tạo Topic Telegram project-${name}…`);
      const topic = await createTopic(`project-${name}`);
      jlog(job, `✔ Topic #${topic} đã tạo trong group`);
      const args = ["new", name, "--port", String(port), "--topic", String(topic), "--yes", vis === "none" ? "--no-github" : `--${vis}`];
      if (b.agents) args.push("--agents");
      jlog(job, `$ kit ${args.join(" ")}`);
      const code = await jobSpawn(job, KIT_BIN, args);
      job.code = code;
      if (code !== 0) { jlog(job, `✘ kit thoát với mã ${code}. Topic #${topic} vẫn còn trong Telegram, bạn có thể xoá tay hoặc chạy lại.`); }
      else {
        const room = projectOf(name);
        if (room) {
          const say = (role, text) => run("python3", ["-I", path.join(KIT, "scripts", "room-ops.py"), "say", role, text], { cwd: room.path, timeout: 15000 });
          await say("manager", `Phòng **project-${name}** đã sẵn sàng (tạo từ dashboard) 🚀\\n\\n- Thư mục: \`${room.path}\`\\n- Port dev server: \`${port}\`\\n\\nGõ \`/health\` để kiểm tra các agent, \`/task <việc>\` để giao việc.`);
          await say("planner", "Chào bạn, mình là **Planner** 📝\\nMình lo lên plan, sửa plan và tách việc dài cho project này nha.");
          await say("techlead", "Chào bạn, mình là **Tech Lead** 🛠\\nMình lo verify, review và merge nha.");
          await say("dev", "Hello! Mình là **Senior Dev** ⌨️\\nMình lo viết code và chạy test. Rất vui được làm việc cùng bạn! 💪");
        }
        const gh = job.lines.map((l) => l.match(/https:\/\/github\.com\/\S+/)).find(Boolean);
        job.result = { name, topic, repo: gh ? gh[0] : null };
        jlog(job, `✔ Xong. Project ${name} đã có trong dashboard.`);
      }
    } catch (e) { jlog(job, "✘ " + e.message); job.code = 1; }
    job.done = true;
  })();
}

// ---------- static + auth ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };
function serveStatic(req, res, pathname) {
  let rel = pathname === "/" ? "/index.html" : pathname;
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  fs.createReadStream(file).pipe(res);
}
const cookieOf = (req, name) => (req.headers.cookie || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === name)?.[1] || "";

const server = http.createServer(async (req, res) => {
  try {
    const host = String(req.headers.host || "");
    if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(host)) { res.writeHead(403); return res.end("forbidden host"); }
    const url = new URL(req.url, `http://${host}`);
    const qt = url.searchParams.get("token");
    if (qt && safeEq(qt, TOKEN)) {   // first visit: keep the token out of the address bar and history
      res.writeHead(302, { "set-cookie": `kit_dash=${TOKEN}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`, location: url.pathname === "/" ? "/" : url.pathname });
      return res.end();
    }
    const authed = safeEq(cookieOf(req, "kit_dash"), TOKEN) || safeEq(String(req.headers["x-kit-token"] || ""), TOKEN);
    if (!authed) {
      res.writeHead(401, { "content-type": "text/html; charset=utf-8" });
      return res.end("<!doctype html><meta charset=utf-8><title>Dashboard</title><body style='font:16px system-ui;padding:40px;background:#111;color:#ddd'><h2>Cần token</h2><p>Mở dashboard bằng lệnh <code>kit dashboard open</code> (nó mở đúng địa chỉ kèm token).</p>");
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      const origin = req.headers.origin;
      if (req.headers["x-kit"] !== "1" || (origin && new URL(origin).host !== host)) return fail(res, 403, "yêu cầu bị từ chối (thiếu x-kit hoặc sai nguồn)");
    }
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    if (!res.headersSent) fail(res, 500, e.message); else res.end();
  }
});
server.listen(PORT, HOST, () => console.log(`Dashboard: http://${HOST}:${PORT}/?token=${TOKEN}`));
