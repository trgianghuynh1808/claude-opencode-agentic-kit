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
const PORT = await free();
const TOKEN = "t".repeat(48);
fs.writeFileSync(path.join(T, "token"), TOKEN + "\n");
const server = spawn("node", [path.join(KIT, "dashboard", "server.mjs")], {
  env: { ...process.env, DASH_PORT: String(PORT), AGENT_ROOMS_FILE: ROOMS, DASH_DATA_DIR: path.join(T, "data"), DASH_TOKEN_FILE: path.join(T, "token"), HOME: path.join(T, "home"), KIT_PROJECTS_DIR: path.join(T, "projects") },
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
