// T3: the Context page shows one row per CONTEXT_DIRS entry (a real repo, a missing folder), checked in a real browser via playwright-cli.
// Run: CTX_SHOT=.agents/screenshots/task-21-context-table.png node --test dashboard/tests/context-ui.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CHROMIUM = process.env.PW_CHROMIUM || "/home/administrator/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome";

const free = () => new Promise((res) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const alive = (port) => new Promise((r) => http.get({ host: "127.0.0.1", port, path: "/" }, (x) => { x.resume(); r(true); }).on("error", () => r(false)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasCli = () => { try { execFileSync("playwright-cli", ["--version"], { stdio: "pipe" }); return true; } catch { return false; } };

test("T3: Context page lists a real repo and a missing folder", async (t) => {
  if (!hasCli()) return t.skip("playwright-cli not in PATH");
  if (!fs.existsSync(CHROMIUM)) return t.skip("chromium not found: " + CHROMIUM);

  const T = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-ui-"));
  const session = `ctx-${Date.now()}`;
  let server = null;
  const pw = (...args) => execFileSync("playwright-cli", [`-s=${session}`, ...args], { cwd: T, stdio: "pipe", encoding: "utf8", timeout: 60000 });
  const evalJson = (expr) => {
    const out = pw("eval", `JSON.stringify(${expr})`);
    const line = out.split("\n")[out.split("\n").findIndex((l) => l.trim() === "### Result") + 1];
    return JSON.parse(JSON.parse(line.trim()));
  };
  try {
    // temp project, real git repo (with AGENTS.md), and a path that does not exist
    const proj = path.join(T, "projects", "ctxproj");
    fs.mkdirSync(path.join(proj, ".agents"), { recursive: true });
    fs.writeFileSync(path.join(proj, ".agents", "board.md"), "# Project Board: x\n\n## Checklist & Tasks\n\n## Activity Log\n");
    const repo = path.join(T, "repo");
    const gone = path.join(T, "gone");
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, "a.txt"), "x\n");
    fs.writeFileSync(path.join(repo, "AGENTS.md"), "# agents\n");
    execFileSync("git", ["init", "-q"], { cwd: repo });
    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"], { cwd: repo });
    fs.writeFileSync(path.join(proj, ".agents", "room.env"), `PROJECT_NAME="ctxproj"\nAUTO_MODE="false"\nCONTEXT_DIRS="${repo}|Repo thật;${gone}|đã xóa"\n`);
    const rooms = path.join(T, "rooms.json");
    fs.writeFileSync(rooms, JSON.stringify({ rooms: [{ topicId: 1, name: "ctxproj", path: proj }] }));
    fs.mkdirSync(path.join(T, "home"), { recursive: true });
    const TOKEN = "t".repeat(48);
    fs.writeFileSync(path.join(T, "token"), TOKEN + "\n");
    fs.writeFileSync(path.join(T, "pw.json"), JSON.stringify({ browser: { browserName: "chromium", launchOptions: { executablePath: CHROMIUM, headless: true, args: ["--no-sandbox"] } } }));

    const PORT = await free();
    server = spawn("node", [path.join(KIT, "dashboard", "server.mjs")], {
      env: { ...process.env, DASH_PORT: String(PORT), AGENT_ROOMS_FILE: rooms, DASH_DATA_DIR: path.join(T, "data"), DASH_TOKEN_FILE: path.join(T, "token"), HOME: path.join(T, "home"), KIT_PROJECTS_DIR: path.join(T, "projects") },
      stdio: "ignore" });
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { up = await alive(PORT); if (!up) await sleep(150); }
    assert.ok(up, "dashboard server did not start");

    const base = `http://127.0.0.1:${PORT}`;
    pw("open", `--config=${path.join(T, "pw.json")}`, `${base}/?token=${TOKEN}`);
    // the app redirects "/" to the default project's tickets once its project list loads: wait for that, or it overwrites our hash
    for (let i = 0; i < 20; i++) {
      let h = "";
      try { h = evalJson("location.hash"); } catch {}
      if (h) break;
      await sleep(300);
    }
    pw("goto", `${base}/#/p/ctxproj/context`);
    let ready = false;
    for (let i = 0; i < 20 && !ready; i++) {
      try { ready = evalJson("!!document.querySelector('#ctxtable')") === true; } catch { ready = false; }
      if (!ready) await sleep(300);
    }
    assert.ok(ready, "#ctxtable did not appear");

    const info = evalJson(`({
      page: !!document.querySelector('#ctxpage'),
      add: !!document.querySelector('#ctx-add'),
      addsub: !!document.querySelector('#ctx-addsub'),
      save: !!document.querySelector('#ctx-save'),
      rows: [...document.querySelectorAll('tr[data-path]')].map(tr => ({
        path: tr.getAttribute('data-path'),
        missing: tr.classList.contains('ctx-missing'),
        text: tr.innerText,
        desc: (tr.querySelector('input.ctx-desc') || {}).value,
        del: !!tr.querySelector('button.ctx-del'),
      })),
    })`);

    const shot = process.env.CTX_SHOT ? path.resolve(process.env.CTX_SHOT) : path.join(T, "context-table.png");
    fs.mkdirSync(path.dirname(shot), { recursive: true });
    pw("screenshot", `--filename=${shot}`);

    assert.ok(info.page, "#ctxpage missing");
    assert.equal(info.rows.length, 2, "expected 2 rows");
    const [r1, r2] = info.rows;
    assert.ok(r1.path.endsWith("/repo"), "row 1 path: " + r1.path);
    assert.ok(!r1.missing, "row 1 must not be missing");
    for (const s of ["repo", "sạch", "AGENTS.md"]) assert.ok(r1.text.includes(s), `row 1 lacks "${s}": ${r1.text}`);
    assert.equal(r1.desc, "Repo thật");
    assert.ok(r1.del, "row 1 lacks button.ctx-del");
    assert.ok(r2.missing, "row 2 must be tr.ctx-missing");
    assert.ok(r2.path.endsWith("/gone"), "row 2 path: " + r2.path);
    assert.ok(r2.text.includes("thư mục không còn tồn tại"), `row 2 text: ${r2.text}`);
    assert.equal(r2.desc, "đã xóa");
    assert.ok(r2.del, "row 2 lacks button.ctx-del");
    assert.ok(info.add && info.addsub && info.save, "buttons #ctx-add/#ctx-addsub/#ctx-save missing");
    assert.ok(fs.existsSync(shot) && fs.statSync(shot).size > 1024, "screenshot missing or too small: " + shot);
  } finally {
    try { pw("close"); } catch {}
    if (server) server.kill();
    fs.rmSync(T, { recursive: true, force: true });
  }
});
