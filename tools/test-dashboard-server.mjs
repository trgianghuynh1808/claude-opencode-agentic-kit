#!/usr/bin/env node
// Dashboard server: token/Host/CSRF checks, projects and the default star, memory CRUD (conflict, path safety, backups), config over HTTP,
// create-project validation. Runs its own server on a free port with temp data: it never touches a real room, the real token or ~/.claude.
// Run: node tools/test-dashboard-server.mjs  (exit 0 = pass)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const T = fs.mkdtempSync(path.join(os.tmpdir(), "dash-test-"));
const bad = [];
const check = (name, ok) => { console.log((ok ? "  ✓ " : "  ✗ ") + name); if (!ok) bad.push(name); };
const sh = (cwd, ...a) => execFileSync("git", a, { cwd, stdio: "pipe" });

// two temp projects
function mkProject(name, port) {
  const p = path.join(T, "projects", name);
  fs.mkdirSync(path.join(p, ".agents", "tasks"), { recursive: true });
  sh(p, "init", "-q", "-b", "staging"); sh(p, "config", "user.email", "t@t"); sh(p, "config", "user.name", "t");
  fs.writeFileSync(path.join(p, "a.txt"), "x\n"); sh(p, "add", "a.txt"); sh(p, "commit", "-q", "-m", "init");
  fs.writeFileSync(path.join(p, ".agents", "room.env"), `PROJECT_NAME="${name}"\nSTAGING_BRANCH="staging"\nAUTO_MODE="false"\nAPP_PORT="${port}"\nTELEGRAM_TOPIC_ID="5"\n`);
  fs.writeFileSync(path.join(p, ".agents", "board.md"), `# Project Board: ${name}\n\n- **Current Phase:** IDLE\n\n## Checklist & Tasks\n- [ ] \`T01\` [pending] Việc một (slug: \`task-01-viec-mot\`)\n\n## Activity Log\n`);
  return p;
}
const pa = mkProject("alpha", 4101), pb = mkProject("beta", 4102);
const ROOMS = path.join(T, "rooms.json");
fs.writeFileSync(ROOMS, JSON.stringify({ rooms: [{ topicId: 1, name: "alpha", path: pa }, { topicId: 2, name: "beta", path: pb }] }));
fs.mkdirSync(path.join(T, "home"), { recursive: true });
const free = () => new Promise((res) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
// a fake `opencode` first on PATH: `models` lists three models, `run` answers like the real CLI (or fails for bad/fail)
fs.mkdirSync(path.join(T, "bin"), { recursive: true });
fs.writeFileSync(path.join(T, "bin", "opencode"), `#!/usr/bin/env bash
if [[ "$1" == models ]]; then printf 'openai/gpt-6.2-sol\\nopenai/gpt-6.2-astra\\nopencode-go/glm-5.3\\nbad/fail\\n'; exit 0; fi
if [[ "$1" == run ]]; then
  if [[ "$3" == bad/fail ]]; then echo '{"type":"error","error":{"name":"ProviderAuthError"}}'; exit 1; fi
  echo '{"type":"text","part":{"type":"text","text":"xong"}}'
  echo '{"type":"step_finish","part":{"tokens":{"input":9,"output":2}}}'; exit 0
fi
`, { mode: 0o755 });
const PORT = await free();
const TOKEN = "t".repeat(48);
fs.writeFileSync(path.join(T, "token"), TOKEN + "\n");
const server = spawn("node", [path.join(KIT, "dashboard", "server.mjs")], {
  env: { ...process.env, PATH: `${path.join(T, "bin")}:${process.env.PATH}`, DASH_PORT: String(PORT), AGENT_ROOMS_FILE: ROOMS, DASH_DATA_DIR: path.join(T, "data"), DASH_TOKEN_FILE: path.join(T, "token"), HOME: path.join(T, "home"), KIT_PROJECTS_DIR: path.join(T, "projects") },
  stdio: "ignore" });
const stop = () => { server.kill(); fs.rmSync(T, { recursive: true, force: true }); };
process.on("exit", stop);
for (let i = 0; i < 40; i++) { if (await new Promise((r) => http.get({ host: "127.0.0.1", port: PORT, path: "/" }, (x) => { x.resume(); r(true); }).on("error", () => r(false)))) break; await new Promise((r) => setTimeout(r, 150)); }

const raw = (opts, body) => new Promise((resolve) => {
  const req = http.request({ host: "127.0.0.1", port: PORT, ...opts }, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: d })); });
  req.on("error", (e) => resolve({ status: 0, body: String(e) })); if (body) req.write(body); req.end();
});
const H = { "x-kit-token": TOKEN };
const get = (p) => raw({ path: p, headers: H });
const send = (method, p, obj, extra = {}) => raw({ method, path: p, headers: { ...H, "x-kit": "1", "content-type": "application/json", ...extra } }, obj === undefined ? undefined : JSON.stringify(obj));
const J = (r) => { try { return JSON.parse(r.body); } catch { return {}; } };

console.log("truy cập:");
check("no token: 401", (await raw({ path: "/api/projects" })).status === 401);
check("wrong token: 401", (await raw({ path: "/api/projects", headers: { "x-kit-token": "x".repeat(48) } })).status === 401);
check("a foreign Host header (DNS rebinding): 403", (await raw({ path: "/api/projects", headers: { ...H, host: "evil.example:80" } })).status === 403);
const first = await raw({ path: `/?token=${TOKEN}` });
check("first visit with ?token= sets an HttpOnly SameSite=Strict cookie and redirects", first.status === 302 && /kit_dash=.*HttpOnly.*SameSite=Strict/.test(String(first.headers["set-cookie"])));
check("the cookie then works", (await raw({ path: "/api/projects", headers: { cookie: `kit_dash=${TOKEN}` } })).status === 200);
check("a change without x-kit is refused (CSRF)", (await raw({ method: "POST", path: "/api/default", headers: { ...H, "content-type": "application/json" } }, JSON.stringify({ name: "beta" }))).status === 403);
check("a change from another origin is refused", (await send("POST", "/api/default", { name: "beta" }, { origin: "http://evil.example" })).status === 403);
check("path traversal on static files: 404", (await raw({ path: "/..%2f..%2fserver.mjs", headers: H })).status === 404);
check("the page itself is served", (await get("/")).body.includes("Agent Rooms"));

console.log("projects:");
let pr = J(await get("/api/projects"));
check("both projects listed, the first is the default when none is starred", pr.projects.length === 2 && pr.default === "alpha" && pr.projects[0].default === true && pr.projects[1].default === false);
check("summary has open tickets and the current one", pr.projects[0].open === 1 && pr.projects[0].current.id === "T01");
check("starring another project makes it the default and it persists", (await send("POST", "/api/default", { name: "beta" })).status === 200 && J(await get("/api/projects")).default === "beta");
check("starring an unknown project is refused", (await send("POST", "/api/default", { name: "ghost" })).status === 404);
check("board of a project", J(await get("/api/p/alpha/board")).tasks[0].id === "T01");
check("an unknown project is 404, a bad ticket id is refused", (await get("/api/p/ghost/board")).status === 404 && (await get("/api/p/alpha/log/dev/..%2fx")).status !== 200);

console.log("logs và plan:");
fs.mkdirSync(path.join(pa, ".agents", "logs"), { recursive: true }); fs.mkdirSync(path.join(pa, ".agents", "plan"), { recursive: true });
fs.writeFileSync(path.join(pa, ".agents", "logs", "ops.log"), "một\nlỗi hai\nba\n");
fs.writeFileSync(path.join(pa, ".agents", "plan", "20261130-100348.question.md"), "hỏi gì đó\n"); fs.writeFileSync(path.join(pa, ".agents", "plan", "20261130-100348.answer.md"), "đáp\n");
check("the log list shows only the files that exist", J(await get("/api/p/alpha/logs")).logs.map((x) => x.key).join() === "ops");
const lf = J(await get("/api/p/alpha/logfile/ops?tail=100000&err=1"));
check("a log is read and filtered over HTTP", lf.text === "lỗi hai" && lf.lines === 3);
check("an unknown or unsafe log key is refused", (await get("/api/p/alpha/logfile/..%2f..%2fetc")).status !== 200 && (await get("/api/p/alpha/logfile/nope")).status === 400);
const dl = await get("/api/p/alpha/logfile/ops/download");
check("a log can be downloaded whole, as an attachment", dl.status === 200 && dl.body === "một\nlỗi hai\nba\n" && /attachment; filename="alpha-ops.log"/.test(String(dl.headers["content-disposition"])));
check("the other project has no such log (no cross-project reads)", (await get("/api/p/beta/logfile/ops/download")).status === 404);
check("/plan questions are listed and readable", J(await get("/api/p/alpha/plans")).plans[0].id === "20261130-100348" && J(await get("/api/p/alpha/plans/20261130-100348")).answer === "đáp");
check("a plan id that is not a timestamp is not routed", (await get("/api/p/alpha/plans/..%2f..%2fx")).status === 404);

// ---- real time: Server-Sent Events, log streaming, long polling
function sse(p, onEvent) {
  const req = http.request({ host: "127.0.0.1", port: PORT, path: p, headers: H }, (res) => {
    res.setEncoding("utf8"); let buf = "";
    res.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\n\n")) >= 0) { const block = buf.slice(0, i); buf = buf.slice(i + 2); const ev = (block.match(/^event: (.*)$/m) || [])[1]; const dat = (block.match(/^data: (.*)$/m) || [])[1]; if (ev) { try { onEvent(ev, JSON.parse(dat)); } catch { /* partial */ } } } });
  });
  req.on("error", () => {}); req.end();
  return { close: () => req.destroy(), status: new Promise((r) => req.on("response", (x) => r(x.statusCode))) };
}
const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); } return false; };
console.log("real time (SSE, stream, long poll):");
check("the event stream needs the token too", (await raw({ path: "/api/p/alpha/events" })).status === 401 && (await raw({ path: "/api/events" })).status === 401);
const seen = [];
const ev = sse("/api/p/alpha/events", (e, d) => seen.push([e, d]));
check("a page subscribes and gets hello", await until(() => seen.some(([e]) => e === "hello")));
const topicsSeen = () => seen.filter(([e]) => e === "change").flatMap(([, d]) => d.topics);
fs.appendFileSync(path.join(pa, ".agents", "board.md"), "- [2026-11-30 10:00] T01: một dòng log\n");
check("a board change is pushed as the topic 'board'", await until(() => topicsSeen().includes("board")));
fs.appendFileSync(path.join(pa, ".agents", "logs", "ops.log"), "thêm dòng\n");
check("a log change is pushed as 'log:<name>'", await until(() => topicsSeen().includes("log:ops")));
fs.writeFileSync(path.join(pa, ".agents", "plan", "20261130-110000.question.md"), "hỏi tiếp\n");
check("a new /plan question is pushed as 'plans'", await until(() => topicsSeen().includes("plans")));
fs.writeFileSync(path.join(pa, ".agents", "tasks", "t.md"), "# x\n");
check("a task file change is pushed as 'task'", await until(() => topicsSeen().includes("task")));
fs.writeFileSync(path.join(pa, ".agents", "screenshots-ignored.png"), "x");
await new Promise((r) => setTimeout(r, 500));
check("files nobody shows are not pushed", !topicsSeen().includes("screenshots-ignored.png") && topicsSeen().every((t) => ["board", "task", "config", "plans", "memory"].includes(t) || t.startsWith("log:")));
const burst0 = seen.filter(([e]) => e === "change").length;
for (let i = 0; i < 8; i++) fs.appendFileSync(path.join(pa, ".agents", "logs", "ops.log"), `burst ${i}\n`);
await new Promise((r) => setTimeout(r, 700));
check("a burst of writes is coalesced into very few events", seen.filter(([e]) => e === "change").length - burst0 <= 2);
const memSeen = []; const evm = sse("/api/p/beta/events", (e, d) => { if (e === "change") memSeen.push(...d.topics); });
const memBeta = path.join(T, "home", ".claude", "projects", pb.replace(/[^A-Za-z0-9]/g, "-"), "memory");
await new Promise((r) => setTimeout(r, 300)); fs.mkdirSync(memBeta, { recursive: true });
check("Claude's memory folder appearing later is noticed (memory topic)", await until(() => (fs.writeFileSync(path.join(memBeta, "x.md"), String(Date.now())), memSeen.includes("memory")), 9000));
evm.close();
ev.close();

const gl = []; const gs = sse("/api/events", (e) => gl.push(e));
await until(() => gl.includes("hello")); await new Promise((r) => setTimeout(r, 400)); const g0 = gl.filter((x) => x === "projects").length;
fs.appendFileSync(path.join(pb, ".agents", "board.md"), "- [2026-11-30 10:01] một dòng\n");
check("the project list is pushed when a board changes", await until(() => gl.filter((x) => x === "projects").length > g0));
gs.close();

const logEvents = []; const ls = sse("/api/p/alpha/logstream/ops?tail=100000", (e, d) => logEvents.push([e, d]));
check("a log stream starts with the end of the file", await until(() => logEvents.some(([e, d]) => e === "init" && d.text.includes("lỗi hai"))));
fs.appendFileSync(path.join(pa, ".agents", "logs", "ops.log"), "dòng mới 1\ndòng mới 2\n");
check("then every new line is pushed", await until(() => logEvents.filter(([e]) => e === "append").map(([, d]) => d.text).join("").includes("dòng mới 2")));
const half = logEvents.length; fs.appendFileSync(path.join(pa, ".agents", "logs", "ops.log"), "chưa xong dòng");
await new Promise((r) => setTimeout(r, 600));
check("an unfinished line is held back until its newline arrives", !logEvents.slice(half).some(([e, d]) => e === "append" && d.text.includes("chưa xong")));
fs.appendFileSync(path.join(pa, ".agents", "logs", "ops.log"), " rồi\n");
check("...and then pushed whole", await until(() => logEvents.some(([e, d]) => e === "append" && d.text.includes("chưa xong dòng rồi"))));
ls.close();
const fl = []; const fs2 = sse("/api/p/alpha/logstream/ops?tail=100000&err=1", (e, d) => fl.push([e, d]));
await until(() => fl.some(([e]) => e === "init"));
fs.appendFileSync(path.join(pa, ".agents", "logs", "ops.log"), "bình thường\nlỗi thật sự\nvẫn bình thường\n");
check("the stream applies the filter (only errors)", await until(() => fl.some(([e, d]) => e === "append" && d.text.includes("lỗi thật sự"))) && !fl.some(([e, d]) => e === "append" && d.text.includes("bình thường")));
fs2.close();
check("an unknown log cannot be streamed", (await get("/api/p/alpha/logstream/..%2f..%2fx")).status !== 200 && (await get("/api/p/alpha/logstream/nope")).status === 400);

// analyze: long polling
fs.appendFileSync(path.join(pa, ".agents", "logs", "manager.log"), "[2026-11-30 08:00:00] ▶ techlead: T01 lên plan [sonnet]\n[2026-11-30 08:02:00] ✔ techlead: T01 lên plan\n");
const a1 = J(await get("/api/p/alpha/analyze?range=all"));
check("analyze answers at once the first time, with a hash and the criteria", typeof a1.hash === "string" && a1.hash.length > 8 && a1.criteria.length >= 8 && a1.tickets.some((t) => t.id === "T01"));
const t0 = Date.now(); const a2 = J(await get(`/api/p/alpha/analyze?range=all&wait=${a1.hash}&timeout=1500`));
check("long poll: with the same hash it waits, then says unchanged", a2.unchanged === true && Date.now() - t0 >= 1300);
const pending = get(`/api/p/alpha/analyze?range=all&wait=${a1.hash}&timeout=20000`); const t1 = Date.now();
await new Promise((r) => setTimeout(r, 600));
fs.appendFileSync(path.join(pa, ".agents", "logs", "manager.log"), "[2026-11-30 09:00:00] ▶ techlead: T01 verify, review, merge [sonnet]\n[2026-11-30 09:05:00] ✔ techlead: T01 verify, review, merge\n");
const a3 = J(await pending);
check("long poll: it returns as soon as a log changes the result", a3.hash && a3.hash !== a1.hash && Date.now() - t1 < 8000);
check("an invalid range falls back to 7d", J(await get("/api/p/alpha/analyze?range=../x")).range === "7d");

console.log("agents:");
const rf = () => fs.readFileSync(path.join(pa, ".agents", "room.env"), "utf8");
check("the OpenCode model list comes from `opencode models`", J(await get("/api/opencode-models")).models.join() === "openai/gpt-6.2-sol,openai/gpt-6.2-astra,opencode-go/glm-5.3,bad/fail");
check("the agent roles are listed with engine and model", J(await get("/api/p/alpha/agents")).roles.map((r) => r.key).join() === "PLAN,FINISH,ASK,MANAGER");
let r1 = J(await send("POST", "/api/p/alpha/agents", { changes: { FINISH_ENGINE: "opencode", FINISH_MODEL: "openai/gpt-6.2-sol" } }));
check("changing a role to OpenCode saves engine and model", r1.ok === true && rf().includes('FINISH_ENGINE="opencode"') && rf().includes('FINISH_MODEL="openai/gpt-6.2-sol"'));
r1 = J(await send("POST", "/api/p/alpha/agents", { changes: { ASK_ENGINE: "opencode", ASK_MODEL: "openai/not-a-model" } }));
check("a model OpenCode does not list is refused (a typo would silently fall back to Claude)", r1.ok === false && /opencode models/.test(r1.error) && !rf().includes("ASK_MODEL"));
check("a Claude model is not checked against the OpenCode list", J(await send("POST", "/api/p/alpha/agents", { changes: { PLAN_CLAUDE_MODEL: "opus" } })).ok === true);
check("a request with no changes object is refused", (await send("POST", "/api/p/alpha/agents", {})).status === 400);
r1 = J(await send("POST", "/api/p/alpha/agents/preset", { preset: "openai-techlead", model: "openai/gpt-6.2-astra", until: "2099-01-01" }));
check("a preset sets the roles, the model and the expiry date", r1.ok === true && rf().includes('PLAN_ENGINE="opencode"') && rf().includes('ENGINES_UNTIL="2099-01-01"') && rf().includes('ASK_MODEL="openai/gpt-6.2-astra"'));
check("a preset with an unknown model is refused", J(await send("POST", "/api/p/alpha/agents/preset", { preset: "openai-all", model: "nope/x" })).ok === false);
r1 = J(await send("POST", "/api/p/alpha/agents/preset", { preset: "claude" }));
check("back to Claude Code in one request", r1.ok === true && !rf().includes('PLAN_ENGINE="opencode"') && rf().includes('ENGINES_UNTIL=""'));
fs.writeFileSync(path.join(pa, ".agents", "config.sh"), 'MODELS=(\n  "opencode-go/glm-5.3"   # [dễ]\n  "opencode-go/glm-5.3"   # [vừa]\n  "opencode-go/glm-5.3"   # [khó]\n)\nMEDIUM_RULES=()\n');
r1 = J(await send("POST", "/api/p/alpha/agents/dev", { models: ["openai/gpt-6.2-sol", "openai/gpt-6.2-sol", "openai/gpt-6.2-astra"], rules: [{ prefix: "client/", model: "openai/gpt-6.2-sol" }] }));
check("Dev models and rules are written to config.sh", r1.ok === true && fs.readFileSync(path.join(pa, ".agents", "config.sh"), "utf8").includes('"client/=openai/gpt-6.2-sol"'));
check("Dev with an unknown model is refused", J(await send("POST", "/api/p/alpha/agents/dev", { models: ["zzz/q", "openai/gpt-6.2-sol", "openai/gpt-6.2-sol"], rules: [] })).ok === false);
const tr = J(await send("POST", "/api/p/alpha/agents/test", { model: "openai/gpt-6.2-sol" }));
check("the model test reports the reply, time and tokens", tr.ok === true && tr.reply === "xong" && tr.tokens === 11 && typeof tr.ms === "number");
check("a failing model is reported with its reason, not as a crash", J(await send("POST", "/api/p/alpha/agents/test", { model: "bad/fail" })).ok === false && /ProviderAuthError/.test(J(await send("POST", "/api/p/alpha/agents/test", { model: "bad/fail" })).error));
check("testing a model that is not listed is refused (no arbitrary command)", J(await send("POST", "/api/p/alpha/agents/test", { model: "x; rm -rf /" })).ok === false);
check("agent changes need the same CSRF header as every change", (await raw({ method: "POST", path: "/api/p/alpha/agents", headers: { ...H, "content-type": "application/json" } }, JSON.stringify({ changes: { FINISH_ENGINE: "claude" } }))).status === 403);

console.log("memory:");
const enc = pa.replace(/[^A-Za-z0-9]/g, "-"); const memDir = path.join(T, "home", ".claude", "projects", enc, "memory");
check("no memory yet: the list says the folder does not exist", J(await get("/api/p/alpha/memory")).exists === false);
check("create a file", (await send("POST", "/api/p/alpha/memory/file?name=note.md", { content: "---\nname: note\ndescription: một ghi chú\nmetadata:\n  type: user\n---\n\nnội dung\n" })).status === 200 && fs.existsSync(path.join(memDir, "note.md")));
check("creating it again is refused", (await send("POST", "/api/p/alpha/memory/file?name=note.md", { content: "x" })).status === 409);
let ml = J(await get("/api/p/alpha/memory"));
check("listed with its frontmatter", ml.exists && ml.files[0].name === "note.md" && ml.files[0].description === "một ghi chú" && ml.files[0].type === "user");
let one = J(await get("/api/p/alpha/memory/file?name=note.md"));
check("read it back", one.content.includes("nội dung"));
let put = await send("PUT", "/api/p/alpha/memory/file?name=note.md", { content: "mới\n", mtime: one.mtime });
check("edit with the current mtime works", put.status === 200 && fs.readFileSync(path.join(memDir, "note.md"), "utf8") === "mới\n");
const stale = await send("PUT", "/api/p/alpha/memory/file?name=note.md", { content: "ghi đè\n", mtime: one.mtime });
check("edit with a stale mtime (Claude changed it meanwhile) is refused, the file is kept", stale.status === 409 && fs.readFileSync(path.join(memDir, "note.md"), "utf8") === "mới\n");
check("every save keeps the old version as a backup", fs.readdirSync(path.join(T, "data", "backups", enc)).some((f) => f.startsWith("note.md.")));
for (const name of ["../../etc/passwd", "a/b.md", ".hidden.md", "x.txt", "", "..%2f..%2fx.md"]) {
  check(`unsafe name ${JSON.stringify(name)} is not served`, (await get(`/api/p/alpha/memory/file?name=${name}`)).status !== 200);
}
check("unsafe names are refused (traversal, subfolders, dotfiles, other extensions)", (await get("/api/p/alpha/memory/file?name=../../etc/passwd")).status === 400 && (await send("POST", "/api/p/alpha/memory/file?name=a/b.md", { content: "x" })).status === 400 && (await send("POST", "/api/p/alpha/memory/file?name=x.txt", { content: "x" })).status === 400);
check("nothing was written outside the memory folder", !fs.existsSync(path.join(T, "home", ".claude", "projects", enc, "b.md")));
check("delete keeps a backup", (await send("DELETE", "/api/p/alpha/memory/file?name=note.md")).status === 200 && !fs.existsSync(path.join(memDir, "note.md")));

console.log("config:");
check("config lists the settings", J(await get("/api/p/alpha/config")).items.length > 10);
check("set a value over HTTP", J(await send("POST", "/api/p/alpha/config", { key: "MAX_FIX_CYCLES", value: "3" })).ok === true && fs.readFileSync(path.join(pa, ".agents", "room.env"), "utf8").includes('MAX_FIX_CYCLES="3"'));
check("an invalid value or key is refused", J(await send("POST", "/api/p/alpha/config", { key: "MAX_FIX_CYCLES", value: "50" })).ok === false && J(await send("POST", "/api/p/alpha/config", { key: "APP_PORT", value: "1" })).ok === false && (await send("POST", "/api/p/alpha/config", { key: "bad key", value: "1" })).status === 400);
check("it did not change the other project", !fs.readFileSync(path.join(pb, ".agents", "room.env"), "utf8").includes("MAX_FIX_CYCLES"));
check("readiness works", typeof J(await get("/api/p/alpha/readiness")).ready === "boolean");

console.log("tạo project (chỉ các lỗi kiểm tra, không tạo gì thật):");
const np = async (b) => send("POST", "/api/projects", b);
check("a bad name is refused", (await np({ name: "bad name!", port: 4200 })).status === 400 && (await np({ name: "../x", port: 4200 })).status === 400);
check("a bad port is refused", (await np({ name: "new1", port: 80 })).status === 400 && (await np({ name: "new1", port: "abc" })).status === 400);
check("an existing project name is refused", (await np({ name: "alpha", port: 4200 })).status === 409);
check("a port already used by another room is refused", (await np({ name: "new1", port: 4102 })).status === 409);
fs.mkdirSync(path.join(T, "projects", "taken"), { recursive: true }); fs.writeFileSync(path.join(T, "projects", "taken", "f"), "x");
check("a folder that already has files is refused", (await np({ name: "taken", port: 4300 })).status === 409);
check("an unknown job id is 404", (await get("/api/jobs/abcdef012345")).status === 404);

console.log();
console.log(bad.length ? "FAILED: " + bad.join(", ") : "OK");
stop(); process.exit(bad.length ? 1 : 0);
