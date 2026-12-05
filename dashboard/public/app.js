// Agent Rooms dashboard: vanilla JS, no build. Every string that comes from a room (titles, logs, files) goes through esc().
import { columns, hbars, hstack, segbar, gantt, legend, table, wireTips, fmtDur, fmtNum, SLOT } from "/charts.js";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, opts = {}) {
  const r = await fetch(path, { method: opts.method || "GET", cache: "no-store",
    headers: { "x-kit": "1", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  let d = {}; try { d = await r.json(); } catch { /* not json */ }
  if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}
function toast(msg, err = false) {
  const el = document.createElement("div"); el.className = "toast" + (err ? " err" : ""); el.textContent = msg;
  $("#toasts").append(el); setTimeout(() => el.remove(), err ? 7000 : 3500);
}

const STATE_VI = { splitting: "đang tách việc", pending: "chờ lên plan", planning: "đang lên plan", plan_ready: "plan xong", awaiting_plan: "chờ bạn duyệt plan",
  needs_info: "thiếu thông tin", approved: "đã duyệt", revise: "đang sửa plan", in_progress: "đang làm", done: "xong, chờ ship", shipped: "đã ship", BLOCKED: "bị chặn", cancelled: "đã hủy" };
const PHASE_VI = { AWAITING_SHIP_APPROVAL: "chờ duyệt" }; const phaseVi = (p) => PHASE_VI[p] || p;
const STAGE_LABEL = { plan: "Plan", code: "Code", verify: "Verify & review", merge: "Merge" };
const badge = (state) => `<span class="badge s-${esc(state)}">${esc(STATE_VI[state] || state)}</span>`;

// ---------- ANSI → HTML (SGR colours only; other escapes are dropped) ----------
function ansi(text) {
  text = text.replace(/\x1b\[[0-9;?]*[A-Za-ln-z]/g, "");
  let out = "", cls = [], last = 0, m; const re = /\x1b\[([0-9;]*)m/g;
  const span = (t) => (t ? (cls.length ? `<span class="${cls.join(" ")}">${esc(t)}</span>` : esc(t)) : "");
  const isC = (x) => /^c\d+$/.test(x);
  while ((m = re.exec(text))) {
    out += span(text.slice(last, m.index)); last = re.lastIndex;
    for (const c of (m[1] || "0").split(";")) {
      const n = Number(c);
      if (n === 0) cls = []; else if (n === 1) cls = cls.filter((x) => x !== "a1").concat("a1"); else if (n === 2) cls = cls.filter((x) => x !== "a2").concat("a2");
      else if ((n >= 30 && n <= 37) || (n >= 90 && n <= 97)) cls = cls.filter((x) => !isC(x)).concat("c" + n);
      else if (n === 39) cls = cls.filter((x) => !isC(x)); else if (n === 22) cls = cls.filter((x) => x !== "a1" && x !== "a2");
    }
  }
  return out + span(text.slice(last));
}

// ---------- tiny markdown → HTML (headings, lists with checkboxes, code, tables, quotes, bold/italic/code). Input is escaped first. ----------
function md(src) {
  const L = String(src ?? "").replace(/\r/g, "").split("\n"); let out = "", i = 0, open = false;
  const inl = (t) => esc(t).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>");
  const close = () => { if (open) { out += "</ul>"; open = false; } };
  const item = (indent, pre, text) => { if (!open) { out += '<ul class="md">'; open = true; } out += `<li style="margin-left:${Math.min(3, Math.floor(indent.length / 2)) * 18}px">${pre}${inl(text)}</li>`; };
  while (i < L.length) {
    const line = L[i]; let m;
    if (/^```/.test(line)) { close(); const code = []; i++; while (i < L.length && !/^```/.test(L[i])) code.push(L[i++]); i++; out += `<pre class="code">${esc(code.join("\n"))}</pre>`; continue; }
    if (/^\s*<!--/.test(line)) { i++; continue; }
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { close(); out += `<h${m[1].length + 1}>${inl(m[2])}</h${m[1].length + 1}>`; i++; continue; }
    if ((m = line.match(/^(\s*)[-*]\s+(?:\[( |x)\]\s+)?(.*)$/))) { item(m[1], m[2] === undefined ? "" : m[2] === "x" ? '<span class="ck on">✓</span> ' : '<span class="ck">○</span> ', m[3]); i++; continue; }
    if ((m = line.match(/^(\s*)(\d+)\.\s+(.*)$/))) { item(m[1], `<span class="ck">${m[2]}.</span> `, m[3]); i++; continue; }
    if (/^\s*\|/.test(line)) {
      close(); const rows = []; while (i < L.length && /^\s*\|/.test(L[i])) rows.push(L[i++]);
      const cells = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const body = rows.filter((r) => !/^\s*\|?[\s:|-]+\|?\s*$/.test(r) || !/-/.test(r));
      out += `<table class="md"><thead><tr>${cells(body[0]).map((c) => `<th>${inl(c)}</th>`).join("")}</tr></thead><tbody>${body.slice(1).map((r) => `<tr>${cells(r).map((c) => `<td>${inl(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`; continue;
    }
    if (/^>\s?/.test(line)) { close(); out += `<blockquote>${inl(line.replace(/^>\s?/, ""))}</blockquote>`; i++; continue; }
    if (!line.trim()) { close(); i++; continue; }
    close(); out += `<p>${inl(line)}</p>`; i++;
  }
  close(); return out;
}

// ---------- state ----------
const S = { projects: [], def: null, meta: null, timers: [], cleanup: [] };
const repeat = (fn, ms) => { const id = setInterval(() => { if (!document.hidden) fn().catch(() => {}); }, ms); S.timers.push(id); return id; };
// ---------- real time: the server pushes what changed (Server-Sent Events); the page re-fetches only that ----------
function setLive(on) { document.body.dataset.live = on ? "on" : "off"; }
function live(url, handlers) {   // `hello` arrives on every (re)connect, so a dropped connection resyncs by itself
  const es = new EventSource(url);
  es.onopen = () => setLive(true); es.onerror = () => setLive(false);
  if (handlers.change) es.addEventListener("change", (e) => { try { handlers.change(JSON.parse(e.data).topics || []); } catch { /* bad frame */ } });
  if (handlers.open) es.addEventListener("hello", () => handlers.open());
  S.cleanup.push(() => es.close());
  return es;
}
const livePage = (name, onTopics) => live(`/api/p/${encodeURIComponent(name)}/events`, { change: onTopics, open: () => onTopics(["*"]) });
const has = (topics, ...names) => topics.includes("*") || names.some((n) => topics.includes(n));
const hasLog = (topics) => topics.includes("*") || topics.some((t) => t.startsWith("log:"));
const quiet = (p) => p && p.catch && p.catch(() => {});
function resetView() { S.timers.forEach(clearInterval); S.timers = []; S.cleanup.forEach((f) => { try { f(); } catch { /* ignore */ } }); S.cleanup = []; }
const route = () => { const h = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent); return h; };
const go = (path) => { location.hash = "#/" + path; };
const cur = () => { const r = route(); return r[0] === "p" ? r[1] : null; };

// ---------- sidebar ----------
async function loadProjects() {
  const d = await api("/api/projects");
  S.projects = d.projects; S.def = d.default;
}
function renderSide() {
  const name = cur(); const r = route(); const page = r[0] === "p" ? (r[2] === "t" ? "tickets" : r[2] || "tickets") : r[0] === "new" ? "new" : r[0] === "cost" ? "cost" : "";
  const projs = S.projects.map((p) => `
    <div class="proj ${p.name === name ? "active" : ""}" data-go="p/${encodeURIComponent(p.name)}/tickets" title="${esc(p.path)}">
      <span class="dot ${p.running ? (p.auto_mode ? "work" : "run") : "stop"}" title="${p.running ? (p.auto_mode ? "đang chạy, tự động" : "phòng chạy, tạm dừng") : "phòng đang dừng"}"></span>
      <div class="nm"><b>${esc(p.name)}</b><small>${p.current ? esc(p.current.id + " · " + (STATE_VI[p.current.state] || p.current.state)) : esc(phaseVi(p.phase) || "rảnh")}</small></div>
      <button class="star ${p.default ? "on" : ""}" data-star="${esc(p.name)}" title="${p.default ? "Project mặc định" : "Đặt làm mặc định"}">${p.default ? "★" : "☆"}</button>
    </div>`).join("") || `<div class="empty" style="padding:20px">Chưa có project nào</div>`;
  const nav = name ? `
    <div class="sec-title">${esc(name)}</div>
    <div class="nav">
      <a href="#/p/${encodeURIComponent(name)}/tickets" class="${page === "tickets" ? "active" : ""}">🎫 Tickets</a>
      <a href="#/p/${encodeURIComponent(name)}/agents" class="${page === "agents" ? "active" : ""}">🤖 Agents</a>
      <a href="#/p/${encodeURIComponent(name)}/analyze" class="${page === "analyze" ? "active" : ""}">📊 Analyze</a>
      <a href="#/p/${encodeURIComponent(name)}/cost" class="${page === "cost" ? "active" : ""}">💰 Chi phí</a>
      <a href="#/p/${encodeURIComponent(name)}/context" class="${page === "context" ? "active" : ""}">📁 Context</a>
      <a href="#/p/${encodeURIComponent(name)}/plans" class="${page === "plans" ? "active" : ""}">📝 Plan &amp; hỏi đáp</a>
      <a href="#/p/${encodeURIComponent(name)}/logs" class="${page === "logs" ? "active" : ""}">📜 Logs</a>
      <a href="#/p/${encodeURIComponent(name)}/config" class="${page === "config" ? "active" : ""}">⚙️ Config &amp; Upgrade</a>
      <a href="#/p/${encodeURIComponent(name)}/memory" class="${page === "memory" ? "active" : ""}">🧠 Memory của Claude</a>
    </div>` : "";
  const m = S.meta;
  $("#side").innerHTML = `
    <div class="brand"><div class="logo">&gt;_</div><div>Agent Rooms<br><small style="color:var(--dim);font-weight:400">dashboard</small></div></div>
    <div class="sec-title">Projects</div>${projs}
    <button class="btn block ${page === "new" ? "primary" : ""}" data-go="new">＋ Tạo project</button>
    <button class="btn block ${page === "cost" ? "primary" : ""}" id="allcost-link" data-go="cost" title="Tổng chi phí của các agent trên mọi project">💰 Chi phí tất cả project</button>
    ${nav}
    <div class="side-foot"><span class="livebadge"><i></i><span class="on">trực tiếp</span><span class="off">mất kết nối, đang nối lại…</span></span><br>${m ? `kit <code>${esc(m.kit_version)}</code><br>bridge Telegram: ${m.bridge_running ? "🟢 chạy" : "⚪ tắt"}` : ""}</div>`;
}
document.addEventListener("click", async (e) => {
  const cl = e.target.closest(".clamp"); if (cl) cl.classList.toggle("open");
  const star = e.target.closest("[data-star]");
  if (star) { e.stopPropagation(); try { await api("/api/default", { method: "POST", body: { name: star.dataset.star } }); await loadProjects(); renderSide(); toast(`★ ${star.dataset.star} là project mặc định`); } catch (x) { toast(x.message, true); } return; }
  const g = e.target.closest("[data-go]"); if (g && !e.target.closest("a[href]")) go(g.dataset.go);
});

// ---------- router ----------
async function render() {
  resetView();
  const r = route();
  try { if (!S.projects.length || r[0] === "new") await loadProjects(); } catch (e) { toast(e.message, true); }
  if (!r.length) { const d = S.def || (S.projects[0] && S.projects[0].name); if (d) return go(`p/${encodeURIComponent(d)}/tickets`); }
  renderSide();
  const main = $("#main"); main.scrollTop = 0;
  if (r[0] === "new") return newProjectView(main);
  if (r[0] === "cost") return allCostView(main);
  if (r[0] === "p" && r[1]) {
    if (r[2] === "t" && r[3]) return ticketView(main, r[1], r[3]);
    if (r[2] === "agents") return agentsView(main, r[1]);
    if (r[2] === "analyze") return analyzeView(main, r[1]);
    if (r[2] === "cost") return costView(main, r[1]);
    if (r[2] === "context") return contextView(main, r[1]);
    if (r[2] === "plans") return plansView(main, r[1], r[3]);
    if (r[2] === "logs") return logsView(main, r[1], r[3]);
    if (r[2] === "config") return configView(main, r[1]);
    if (r[2] === "memory") return memoryView(main, r[1]);
    return ticketsView(main, r[1]);
  }
  main.innerHTML = `<div class="empty">Chưa có project nào. Bấm <b>＋ Tạo project</b> ở thanh bên trái.</div>`;
}
window.addEventListener("hashchange", render);

// ---------- tickets ----------
const stageStatuses = (t) => {
  const idx = { plan: 0, code: 1, verify: 2, merged: 3, shipped: 3, cancelled: 0 }[t.stage] ?? 0;
  return ["plan", "code", "verify", "merge"].map((k, i) => (t.state === "BLOCKED" && i === idx ? "blocked" : i < idx ? "done" : i === idx ? (t.stage === "merged" || t.stage === "shipped" ? "done" : "active") : "todo"));
};
const stIcon = { done: "✓", active: "●", todo: "○", blocked: "✕" };
const pClass = (t) => (t.state === "BLOCKED" ? "blocked" : t.waiting_user ? "wait" : t.done ? "done" : ["in_progress", "planning", "splitting", "revise"].includes(t.state) ? "working" : "");
const hhmm = (s) => (s || "").slice(5, 16);

const ghState = (c) => (c.shipped ? "đã ship · main" : c.on_github ? "trên GitHub" : "chưa lên GitHub");
const ghChip = (c, full) => `<a class="chip gh ${c.on_github ? "" : "warn"}" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer" title="${esc(full ? (c.subject || "") : c.on_github ? "Commit của ticket trên GitHub" : "Commit chưa lên GitHub: mở được sau /ship")}">⎇ ${esc(c.hash)} · ${esc(c.shipped === undefined ? "" : ghState(c))} ↗</a>`;
function ticketCard(t, name) {
  const st = stageStatuses(t);
  const stepTxt = t.steps_total ? `${t.steps_done}/${t.steps_total} bước` : "";
  return `<div class="card ticket" data-go="p/${encodeURIComponent(name)}/t/${t.id}">
    <div class="top"><span class="id">${t.id}</span><div class="title">${esc(t.title)}</div>${badge(t.state)}</div>
    <div class="stages">${["plan", "code", "verify", "merge"].map((k, i) => `<div class="stage ${st[i]}"><div class="n">${stIcon[st[i]]} ${STAGE_LABEL[k]}</div><div class="d">${k === "code" && stepTxt ? esc(stepTxt) : k === "verify" && t.verify ? esc("VERIFY " + t.verify) : ""}</div></div>`).join("")}</div>
    <div class="prow"><div class="progress ${pClass(t)}"><i style="width:${t.percent}%"></i></div><span class="pct">${t.percent}%</span></div>
    <div class="chips">${t.epic ? `<span class="chip">epic ${esc(t.epic)}</span>` : ""}${t.after.length ? `<span class="chip ${t.held ? "warn" : ""}">${t.held ? "🔒 chờ " : "sau "}${esc(t.after.join(", "))}</span>` : ""}${t.duration ? `<span class="chip">⏱ ${esc(t.duration)}</span>` : ""}${t.started ? `<span class="chip">bắt đầu ${esc(hhmm(t.started))}</span>` : ""}${t.gh ? ghChip(t.gh) : ""}</div>
  </div>`;
}

async function ticketsView(main, name) {
  let filter = sessionStorage.getItem("tfilter") || "active"; let last = "";
  const draw = async () => {
    const b = await api(`/api/p/${encodeURIComponent(name)}/board`);
    const sig = JSON.stringify(b) + filter; if (sig === last) return; last = sig;
    const ts = [...b.tasks];   // board order = the order the room works in (oldest first; an epic's tasks sit where they will run)
    const open = ts.filter((t) => !t.done), waiting = open.filter((t) => t.waiting_user || t.held), finished = ts.filter((t) => t.done).reverse();   // open: next to do first; done: newest first
    const shown = filter === "all" ? [...open, ...finished] : filter === "done" ? finished : open;
    const y = main.scrollTop;
    main.innerHTML = `<div class="page">
      <div class="page-head"><h1>${esc(b.project)}</h1>
        <span class="badge ${b.running ? "ok" : ""}">${b.running ? "● phòng đang chạy" : "○ phòng đang dừng"}</span>
        <span class="badge ${b.auto_mode ? "ok" : ""}">${b.auto_mode ? "tự động BẬT" : "tự động tắt"}</span>
        <span class="badge">${esc(phaseVi(b.phase))}</span>
        <span class="badge" title="Ai lên plan">plan: ${esc(b.plan_engine)}${b.plan_model ? " · " + esc(b.plan_model) : ""}</span>
        <span class="grow"></span><span class="chip">topic #${esc(b.topic)} · port ${esc(b.port)}</span></div>
      <div class="stats"><div class="card stat"><b>${open.length}</b><span>đang mở</span></div><div class="card stat"><b style="color:var(--amber)">${waiting.length}</b><span>đang chờ bạn / bị giữ</span></div>
        <div class="card stat"><b style="color:var(--green)">${finished.length}</b><span>đã xong</span></div><div class="card stat"><b>${ts.length}</b><span>tổng ticket trên board</span></div></div>
      <div class="filters">${[["active", "Đang mở"], ["done", "Đã xong"], ["all", "Tất cả"]].map(([k, v]) => `<button data-f="${k}" class="${filter === k ? "on" : ""}">${v}</button>`).join("")}</div>
      <div class="cards">${shown.map((t) => ticketCard(t, name)).join("") || `<div class="empty">Không có ticket nào ở mục này.<br>Giao việc bằng <code>/task</code> hoặc <code>/epic</code> trong Topic Telegram của project.</div>`}</div></div>`;
    main.scrollTop = y;
    $$("[data-f]", main).forEach((el) => el.addEventListener("click", () => { filter = el.dataset.f; sessionStorage.setItem("tfilter", filter); last = ""; draw(); }));
  };
  try { await draw(); } catch (e) { main.innerHTML = `<div class="page"><div class="notice bad">${esc(e.message)}</div></div>`; }
  livePage(name, (t) => { if (has(t, "board", "task")) quiet(draw()); });
}

// ---------- ticket detail: agents on the left, a terminal per agent on the right ----------
function terminal(host) {
  host.innerHTML = `<div class="term-bar"><div class="lights"><i></i><i></i><i></i></div><span class="ttl grow"></span>
    <button data-t="follow" class="on">⤓ theo dõi</button><button data-t="wrap">↩ wrap</button><button data-t="copy">sao chép</button></div><pre></pre>`;
  const pre = $("pre", host); let follow = true, raw = "";
  const nearBottom = () => pre.scrollHeight - pre.scrollTop - pre.clientHeight < 60;
  pre.addEventListener("scroll", () => { if (!nearBottom()) { follow = false; $("[data-t=follow]", host).classList.remove("on"); } });
  host.addEventListener("click", (e) => {
    const b = e.target.closest("[data-t]"); if (!b) return;
    if (b.dataset.t === "follow") { follow = !follow; b.classList.toggle("on", follow); if (follow) pre.scrollTop = pre.scrollHeight; }
    if (b.dataset.t === "wrap") { pre.classList.toggle("wrap"); b.classList.toggle("on"); }
    if (b.dataset.t === "copy") navigator.clipboard.writeText(raw.replace(/\x1b\[[0-9;]*m/g, "")).then(() => toast("Đã sao chép log"), () => toast("Không sao chép được", true));
  });
  return { append(text) { raw += text; if (raw.length > 1500000) { raw = raw.slice(-1000000); pre.innerHTML = ansi(raw); } else pre.insertAdjacentHTML("beforeend", ansi(text)); if (follow) pre.scrollTop = pre.scrollHeight; },
    title: (t) => { $(".ttl", host).textContent = t; }, set(text, reset) { raw = text; const keep = pre.scrollTop; pre.innerHTML = ansi(text); if (reset || follow) pre.scrollTop = pre.scrollHeight; else pre.scrollTop = keep; }, follow(v) { follow = v; $("[data-t=follow]", host).classList.toggle("on", v); } };
}

async function ticketView(main, name, tid) {
  const base = `/api/p/${encodeURIComponent(name)}`;
  let sel = sessionStorage.getItem(`agent:${tid}`) || null, etag = "", lastSig = "", d = null;
  main.innerHTML = `<div class="detail"><div class="crumb"><a href="#/p/${encodeURIComponent(name)}/tickets">← ${esc(name)}</a> / ${esc(tid)}</div><div id="dh"></div>
    <div class="dgrid"><div class="dleft" id="dl"></div><div class="rightcol"><div class="tabs"><button data-tab="term" class="on">▶ Terminal của agent</button><button data-tab="plan">📝 Plan${""}</button></div>
      <div class="term" id="tm"></div><div class="doc" id="pd" hidden></div></div></div></div>`;
  const term = terminal($("#tm"));
  let tab = sessionStorage.getItem(`tab:${tid}`) || "term";
  const showTab = () => {
    $$(".tabs button", main).forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    $("#tm").hidden = tab !== "term"; $("#pd").hidden = tab !== "plan";
    if (tab === "plan" && d) $("#pd").innerHTML = (d.epic_md ? `<div class="epicbox"><h2>Epic ${esc(d.ticket.epic)}</h2>${md(d.epic_md)}</div><hr>` : "") + (d.plan_md ? md(d.plan_md) : `<p class="dim">Chưa có file plan cho ${esc(tid)}.</p>`);
  };
  $$(".tabs button", main).forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; sessionStorage.setItem(`tab:${tid}`, tab); showTab(); }));
  const drawHead = () => {
    const t = d.ticket;
    $("#dh").innerHTML = `<div class="card"><div class="top" style="display:flex;gap:10px;align-items:flex-start"><span class="id mono" style="color:var(--brand);font-weight:700;font-size:16px">${t.id}</span>
      <div style="flex:1;min-width:0"><b class="clamp" title="bấm để xem hết">${esc(t.title)}</b>${t.epic ? `<div class="chips"><span class="chip">epic ${esc(t.epic)}</span>${t.after.length ? `<span class="chip ${t.held ? "warn" : ""}">${t.held ? "🔒 chờ " : "sau "}${esc(t.after.join(", "))}</span>` : ""}</div>` : ""}</div>${badge(t.state)}</div>
      <div class="stages">${d.pipeline.map((p) => `<div class="stage ${p.status}"><div class="n">${stIcon[p.status]} ${esc(p.label)}</div><div class="d">${esc([p.who, p.duration, p.detail].filter(Boolean).join(" · "))}</div></div>`).join("")}</div>
      <div class="prow"><div class="progress ${pClass(t)}"><i style="width:${t.percent}%"></i></div><span class="pct">${t.percent}%</span></div>
      <div class="chips"><span class="chip">${t.steps_done}/${t.steps_total} bước</span>${d.usage.calls ? `<span class="chip">${d.usage.calls} lượt AI (Planner + Tech Lead) · ${d.usage.input.toLocaleString()} in / ${d.usage.output.toLocaleString()} out</span>` : ""}${t.duration ? `<span class="chip">⏱ ${esc(t.duration)}</span>` : ""}${d.commits.length ? `<span class="chip">${d.commits.length} commit</span>` : ""}</div>
      ${(() => { const g = d.github || {}; if (!g.repo && !g.hint) return ""; return `<div class="chips ghrow">${g.repo ? `<a class="chip gh" href="${esc(g.repo)}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>` : ""}${g.commit ? ghChip(g.commit, true) : ""}${(g.links || []).map((l) => `<a class="chip gh" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`).join("")}${g.hint ? `<span class="chip warn" style="white-space:normal">${esc(g.hint)}</span>` : ""}</div>`; })()}</div>`;
  };
  const drawLeft = () => {
    if (!sel || !d.agents.some((a) => a.key === sel)) sel = (d.agents.find((a) => a.status === "working") || d.agents[1]).key;
    const dotc = (s) => (s === "working" ? "work" : s === "idle" || s === "watching" ? "run" : "stop");
    $("#dl").innerHTML = `<div><h3>Agents đang làm việc</h3>${d.agents.map((a) => `<div class="agent ${a.key === sel ? "sel" : ""}" data-agent="${a.key}">
        <span class="dot ${dotc(a.status)}" style="margin-top:6px"></span><div style="min-width:0"><div class="nm">${esc(a.name)} <small>${esc({ working: "đang làm", idle: "đã xong phần mình", waiting: "chưa tới lượt", watching: "đang canh", paused: "tạm dừng", log: "" }[a.status] || a.status)}</small></div>
        <small>${esc(a.role)}</small><div class="meta">${esc(a.detail || [a.engine, a.model].filter(Boolean).join(" · "))}${a.calls ? ` · ${a.calls} lượt` : ""}</div></div></div>`).join("")}</div>
      <div><h3>Từng bước (${t_steps(d)})</h3>${d.steps.map((s) => `<div class="step ${s.done ? "done" : ""} ${s.replaced ? "rep" : ""}"><span class="ck">${s.done ? "✓" : s.replaced ? "↻" : "○"}</span><span class="lv">${esc(s.level || "–")}</span><span class="tx">${esc(s.n + ". " + s.text.replace(/^~~|~~.*$/g, ""))}</span></div>`).join("") || `<div class="chip">chưa có plan</div>`}</div>
      ${d.tests.length ? `<div><h3>Test cases</h3>${d.tests.map((x) => `<div class="step ${x.status === "PASS" ? "done" : ""}"><span class="ck">${x.status === "PASS" ? "✓" : x.status === "FAIL" ? "✕" : "○"}</span><span class="lv">${esc(x.id)}</span><span class="tx">${esc(x.name)}${x.file ? `<br><code>${esc(x.file)}</code>` : ""}</span></div>`).join("")}</div>` : ""}
      ${d.notes.length || d.verify_notes.length ? `<div><h3>Lưu ý &amp; Verify</h3>${[...d.notes, ...d.verify_notes].map((n) => `<div class="ho">${esc(n.replace(/^[-*]\s*/, ""))}</div>`).join("")}</div>` : ""}
      <div><h3>Luồng giữa các agent</h3>${d.handoffs.map((h) => `<div class="ho"><time>${esc(h.when.slice(5, 16))}</time>${esc(h.text)}</div>`).join("") || `<div class="chip">chưa có</div>`}</div>
      ${d.commits.length ? `<div><h3>Commit</h3>${d.commits.map((c) => `<div class="ho"><time>${esc(c.hash)}</time>${esc(c.subject)}</div>`).join("")}</div>` : ""}`;
    $$("[data-agent]", $("#dl")).forEach((el) => el.addEventListener("click", () => { sel = el.dataset.agent; sessionStorage.setItem(`agent:${tid}`, sel); etag = ""; drawLeft(); pullLog(true); }));
  };
  const t_steps = (x) => `${x.steps.filter((s) => s.done).length}/${x.steps.filter((s) => !s.replaced).length}`;
  const pullInfo = async () => {
    const nd = await api(`${base}/task/${encodeURIComponent(tid)}`);
    if (nd.error) throw new Error(nd.error);
    const sig = JSON.stringify(nd); if (sig === lastSig) return; lastSig = sig;
    const first = !d; d = nd; const y = $("#dl") ? $("#dl").scrollTop : 0; drawHead(); drawLeft(); if ($("#dl")) $("#dl").scrollTop = y;
    if (tab === "plan") { const py = $("#pd").scrollTop; showTab(); $("#pd").scrollTop = py; } else showTab();
    if (first) await pullLog(true);
  };
  const pullLog = async (reset = false) => {
    if (!sel || !d) return;
    const a = d.agents.find((x) => x.key === sel); term.title(`${a ? a.name : sel} · ${tid}${a && a.model ? " · " + a.model : ""}`);
    const r = await api(`${base}/log/${sel}/${encodeURIComponent(tid)}?etag=${encodeURIComponent(reset ? "" : etag)}`);
    if (r.unchanged) return; etag = r.etag; term.set(r.text + (r.truncated ? "\n(… đã cắt, chỉ hiện phần cuối)" : ""), reset);
    if (reset) term.follow(true);
  };
  try { await pullInfo(); } catch (e) { $("#dh").innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
  livePage(name, (t) => { if (has(t, "board", "task")) quiet(pullInfo()); if (hasLog(t)) quiet(pullLog(false)); });
}

// ---------- /plan questions and answers ----------
async function plansView(main, name, id) {
  const base = `/api/p/${encodeURIComponent(name)}`; let plans = [], sel = id || null, lastSig = "";
  main.innerHTML = `<div class="page" style="max-width:none"><div class="page-head"><h1>Plan &amp; hỏi đáp</h1><span class="badge">${esc(name)}</span></div>
    <div class="notice" style="margin-bottom:14px">Các câu <code>/plan</code> bạn hỏi trong Telegram: Planner đọc code, Manager tổng hợp. Chỉ đọc, không tạo task. Plan của từng ticket nằm ở tab <b>Plan</b> trong chi tiết ticket.</div>
    <div class="mem"><div class="mem-list" id="pl"></div><div class="doc" id="pdoc"><p class="dim">Chọn một câu hỏi ở bên trái.</p></div></div></div>`;
  const drawList = () => {
    $("#pl").innerHTML = plans.map((p) => `<div class="mfile ${p.id === sel ? "sel" : ""}" data-p="${p.id}"><b>${esc(p.question.replace(/\s+/g, " ").slice(0, 110))}</b>
      <small class="t">${esc(p.when)} · ${p.running ? "đang xử lý…" : p.answered ? "đã trả lời" : "chưa có câu trả lời"}</small></div>`).join("") || `<div class="empty" style="padding:20px">Chưa có câu <code>/plan</code> nào.</div>`;
    $$("[data-p]", $("#pl")).forEach((el) => el.addEventListener("click", () => go(`p/${encodeURIComponent(name)}/plans/${el.dataset.p}`)));
  };
  const loadItem = async () => {
    if (!sel) return; const it = await api(`${base}/plans/${sel}`);
    $("#pdoc").innerHTML = `<h2>Câu hỏi</h2><blockquote>${esc(it.question).replace(/\n/g, "<br>")}</blockquote><div class="dim" style="margin:-6px 0 14px">${esc(it.when)}</div>
      <h2>Trả lời</h2>${it.answer ? md(it.answer) : `<p class="dim">Chưa có câu trả lời (đang xử lý hoặc bị lỗi, xem log <code>plan</code>).</p>`}
      ${it.findings ? `<details style="margin-top:18px"><summary>Phần Planner đã đọc và phát hiện (trước khi Manager tổng hợp)</summary>${md(it.findings)}</details>` : ""}`;
  };
  const refresh = async () => { const r = await api(`${base}/plans`); const sig = JSON.stringify(r); if (sig === lastSig) return; lastSig = sig; plans = r.plans; if (!sel && plans[0]) { sel = plans[0].id; await loadItem(); } drawList(); };
  try { await refresh(); if (sel) await loadItem(); } catch (e) { main.innerHTML = `<div class="page"><div class="notice bad">${esc(e.message)}</div></div>`; return; }
  livePage(name, (t) => { if (has(t, "plans")) quiet(refresh().then(() => sel && loadItem())); });
}

// ---------- the log files of the room ----------
async function logsView(main, name, key) {
  const base = `/api/p/${encodeURIComponent(name)}`;
  let logs = [], sel = key || sessionStorage.getItem("logkey") || "activity", lastSig = "";
  const opt = { q: sessionStorage.getItem("log:q") || "", err: sessionStorage.getItem("log:err") === "1", tail: sessionStorage.getItem("log:tail") || "400000", pretty: sessionStorage.getItem("log:pretty") === "1" };
  main.innerHTML = `<div class="page" style="max-width:none"><div class="page-head"><h1>Logs</h1><span class="badge">${esc(name)}</span><span class="grow"></span><span class="chip">log của cả phòng; log theo từng ticket ở chi tiết ticket</span></div>
    <div class="mem" style="grid-template-columns:310px 1fr"><div class="mem-list" id="ll"></div><div class="rightcol">
      <div class="logbar"><input type="text" id="lq" placeholder="lọc dòng (chữ hoặc regex, vd: T57|verify)" value="${esc(opt.q)}" spellcheck="false">
        <label class="check"><input type="checkbox" id="lerr" ${opt.err ? "checked" : ""}> chỉ lỗi / cảnh báo</label>
        <label class="check" id="lprw"><input type="checkbox" id="lpr" ${opt.pretty ? "checked" : ""}> dạng gọn</label>
        <select id="ltail"><option value="100000">100 KB cuối</option><option value="400000">400 KB cuối</option><option value="2000000">2 MB cuối</option><option value="4000000">4 MB cuối</option></select>
        <a class="btn" id="ldl" href="#" title="Tải cả file">⬇ tải</a></div><div class="term" id="lt"></div></div></div></div>`;
  $("#ltail").value = opt.tail;
  const term = terminal($("#lt"));
  const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
  const ago = (s) => (s < 60 ? "vừa xong" : s < 3600 ? Math.floor(s / 60) + " phút trước" : s < 86400 ? Math.floor(s / 3600) + " giờ trước" : Math.floor(s / 86400) + " ngày trước");
  const drawList = () => {
    $("#ll").innerHTML = logs.map((l) => `<div class="mfile ${l.key === sel ? "sel" : ""}" data-k="${l.key}"><b>${l.age < 90 ? '<span class="dot work" style="display:inline-block;margin-right:6px"></span>' : ""}${esc(l.name)}</b>
      <small>${esc(l.desc)}</small><small class="t">${kb(l.size)} · ${esc(ago(l.age))}${l.size === 0 ? " · trống" : ""}</small></div>`).join("") || `<div class="empty" style="padding:20px">Chưa có log nào.</div>`;
    $$("[data-k]", $("#ll")).forEach((el) => el.addEventListener("click", () => { sel = el.dataset.k; sessionStorage.setItem("logkey", sel); history.replaceState(null, "", `#/p/${encodeURIComponent(name)}/logs/${sel}`); drawList(); pull(); }));
    $("#ldl").href = `${base}/logfile/${sel}/download`; $("#lprw").style.display = sel === "usage" ? "" : "none";
  };
  let es = null, placeholder = false, shown = 0;
  const title = (l, size) => term.title(`${l.name} · ${kb(size || l.size || 0)}${opt.q || opt.err ? ` · lọc: ${shown} dòng` : ` · ${shown} dòng`}`);
  const pull = () => {   // a stream: the end of the file first (init), then every new line the server sees (append)
    if (es) es.close();
    const l = logs.find((x) => x.key === sel); if (!l) { term.title("không có log"); term.set("", true); return; }
    const qs = new URLSearchParams({ tail: opt.tail, q: opt.q, err: opt.err ? "1" : "0", pretty: opt.pretty ? "1" : "0" });
    es = new EventSource(`${base}/logstream/${sel}?${qs}`);
    es.onopen = () => setLive(true); es.onerror = () => setLive(false);
    es.addEventListener("init", (e) => { const r = JSON.parse(e.data); shown = r.shown ?? 0; placeholder = !r.text; title(l, r.size);
      term.set(r.text || (opt.q || opt.err ? "(chưa có dòng nào khớp; dòng mới sẽ hiện ở đây)" : "(trống)"), true); term.follow(true); });
    es.addEventListener("append", (e) => { const r = JSON.parse(e.data); if (placeholder) { term.set("", true); placeholder = false; } shown += (r.text.match(/\n/g) || []).length; term.append(r.text); title(l, r.size); });
    es.addEventListener("reset", () => pull());
  };
  S.cleanup.push(() => es && es.close());
  const reload = async () => { const r = await api(`${base}/logs`); const sig = JSON.stringify(r.logs.map((x) => [x.key, x.size, Math.floor(x.age / 30)])); if (sig === lastSig) return; lastSig = sig; logs = r.logs; if (!logs.some((x) => x.key === sel) && logs[0]) sel = logs[0].key; drawList(); };
  let tmr; const changed = () => { opt.q = $("#lq").value; opt.err = $("#lerr").checked; opt.pretty = $("#lpr").checked; opt.tail = $("#ltail").value;
    sessionStorage.setItem("log:q", opt.q); sessionStorage.setItem("log:err", opt.err ? "1" : "0"); sessionStorage.setItem("log:pretty", opt.pretty ? "1" : "0"); sessionStorage.setItem("log:tail", opt.tail); pull(); };
  $("#lq").addEventListener("input", () => { clearTimeout(tmr); tmr = setTimeout(changed, 300); }); ["#lerr", "#lpr", "#ltail"].forEach((x) => $(x).addEventListener("change", changed));
  try { await reload(); drawList(); pull(); } catch (e) { main.innerHTML = `<div class="page"><div class="notice bad">${esc(e.message)}</div></div>`; return; }
  livePage(name, (t) => { if (hasLog(t)) quiet(reload()); });   // sizes and "mấy phút trước" of the list; the open log streams by itself
  S.timers.push(setInterval(drawList, 20000));
}

// ---------- config & upgrade ----------
async function configView(main, name) {
  const base = `/api/p/${encodeURIComponent(name)}`;
  main.innerHTML = `<div class="page"><div class="page-head"><h1>Config &amp; Upgrade</h1><span class="badge">${esc(name)}</span></div><div id="up"></div><div id="cf"></div><div id="sh"></div></div>`;
  let ready = null;
  const drawUp = async () => {
    ready = await api(`${base}/readiness`);
    const head = ready.kit_head, mine = ready.kit_version, same = head && mine && head.startsWith(mine) || mine === head;
    $("#up").innerHTML = `<div class="card" style="margin-bottom:18px"><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><h2 style="margin:0;font-size:15px">Nâng cấp kit</h2>
      <span class="badge ${same ? "ok" : ""}">phòng: <code>${esc(mine || "?")}</code></span><span class="badge">kit hiện tại: <code>${esc(head)}</code></span>
      <span class="grow" style="flex:1"></span><label class="check" style="font-size:12.5px;color:var(--dim)" title="KIT_UPGRADE_FORCE=1: chỉ bỏ qua task đang chờ bạn (needs_info, awaiting_plan); không bao giờ ép khi OpenCode đang chạy"><input type="checkbox" id="force"> bỏ qua việc đang chờ bạn</label>
      <button class="btn primary" id="doup">⬆ Upgrade</button></div>
      ${same ? `<div class="notice ok" style="margin:12px 0 0">Phòng đã dùng bản kit mới nhất.</div>` : ""}
      ${ready.ready ? `<div class="notice ok" style="margin:12px 0 0">Phòng đang rảnh: có thể nâng cấp ngay. Phòng sẽ được dừng, cập nhật, commit rồi bật lại.</div>`
        : `<div class="notice" style="margin:12px 0 0"><b>Chưa nâng cấp được:</b><ul style="margin:6px 0 0 18px">${ready.reasons.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`}
      ${ready.waiting_for_you.length ? `<div class="chip" style="margin-top:8px">đang chờ bạn: ${esc(ready.waiting_for_you.join(", "))}</div>` : ""}
      <div class="term" id="upterm" style="margin-top:12px;display:none;height:260px"></div></div>`;
    $("#doup").addEventListener("click", async () => {
      if (!confirm(`Nâng cấp kit cho ${name}?\nPhòng sẽ bị dừng, cập nhật, commit và bật lại. Bridge Telegram cũng được restart.`)) return;
      $("#doup").disabled = true;
      try { const { job } = await api(`${base}/upgrade`, { method: "POST", body: { force: $("#force").checked } }); await followJob(job, $("#upterm"), "kit upgrade"); await drawUp(); await loadProjects(); renderSide(); }
      catch (e) { toast(e.message, true); } finally { const b = $("#doup"); if (b) b.disabled = false; }
    });
  };
  const drawCfg = async () => {
    const c = await api(`${base}/config`);
    c.items = c.items.filter((i) => i.group !== "Agents");   // phương thức và model của agent nằm ở trang Agents
    const groups = [...new Set(c.items.map((i) => i.group))];
    $("#cf").innerHTML = `<div class="notice" style="margin-bottom:14px">Phương thức (Claude Code / OpenCode) và model của từng agent nằm ở trang <a href="#/p/${encodeURIComponent(name)}/agents">🤖 Agents</a>.</div>` + groups.map((g) => `<div class="group"><h2>${esc(g)}</h2><div class="card" style="padding:0">${c.items.filter((i) => i.group === g).map((i) => `
      <div class="row"><div class="lbl"><b>${esc(i.label)} <code>${esc(i.key)}</code></b><small>${esc(i.help)}${i.set ? "" : " · (mặc định)"}</small></div>
      <div>${control(i)}<span class="saved" data-saved="${i.key}">✓ đã lưu</span></div></div>`).join("")}</div></div>`).join("")
      + `<div class="group"><h2>Thông tin (chỉ đọc)</h2><div class="kv">${c.readonly.map((x) => `<span><b>${esc(x.key)}</b> ${esc(x.value)}</span>`).join("")}</div></div>`;
    $$("[data-key]", $("#cf")).forEach((el) => {
      const save = async () => {
        const v = el.type === "checkbox" ? String(el.checked) : el.value; if (el.dataset.orig === v) return;
        try { const r = await api(`${base}/config`, { method: "POST", body: { key: el.dataset.key, value: v } }); if (!r.ok) throw new Error(r.error);
          el.dataset.orig = v; const s = $(`[data-saved="${el.dataset.key}"]`); s.classList.add("show"); setTimeout(() => s.classList.remove("show"), 1800); }
        catch (e) { toast(e.message, true); if (el.type === "checkbox") el.checked = el.dataset.orig === "true"; else el.value = el.dataset.orig; }
      };
      el.addEventListener(el.tagName === "SELECT" || el.type === "checkbox" ? "change" : "blur", save);
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" && el.tagName === "INPUT" && el.type !== "checkbox") el.blur(); });
    });
  };
  const control = (i) => {
    const a = `data-key="${esc(i.key)}" data-orig="${esc(i.value)}"`;
    if (i.kind === "bool") return `<label class="switch"><input type="checkbox" ${a} ${i.value === "true" ? "checked" : ""}><span></span></label>`;
    if (i.kind === "enum") return `<select ${a}>${i.options.map((o) => `<option ${o === i.value ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
    if (i.kind === "int") return `<input type="number" ${a} value="${esc(i.value)}" min="${i.options[0]}" max="${i.options[1]}">`;
    return `<input type="text" ${a} value="${esc(i.value)}" placeholder="(trống = mặc định)" spellcheck="false">`;
  };
  const drawSh = async () => {
    const s = await api(`${base}/config-sh`);
    $("#sh").innerHTML = `<div class="group"><h2>Nâng cao: .agents/config.sh (model của Dev theo độ khó, URL verify, lệnh kiểm tra)</h2><div class="card">
      <textarea id="shtext" rows="16" spellcheck="false" style="font:12.5px/1.5 var(--mono)">${esc(s.text)}</textarea>
      <div style="display:flex;gap:10px;align-items:center;margin-top:10px"><button class="btn primary" id="shsave">Kiểm tra cú pháp &amp; lưu</button><span class="dirty" id="shmsg"></span></div>
      <small style="color:var(--dim)">Lưu bằng <code>bash -n</code> kiểm tra trước, bản cũ được giữ thành <code>config.sh.bak-…</code>. Áp dụng ở lần chạy OpenCode kế tiếp.</small></div></div>`;
    $("#shsave").addEventListener("click", async () => {
      try { const r = await api(`${base}/config-sh`, { method: "POST", body: { text: $("#shtext").value } }); if (!r.ok) throw new Error(r.error); toast("Đã lưu config.sh"); $("#shmsg").textContent = ""; }
      catch (e) { $("#shmsg").textContent = e.message; toast(e.message, true); }
    });
  };
  try { await Promise.all([drawUp(), drawCfg(), drawSh()]); } catch (e) { main.innerHTML = `<div class="page"><div class="notice bad">${esc(e.message)}</div></div>`; return; }
  livePage(name, (t) => { if (has(t, "board", "config", "task")) quiet(drawUp()); if (has(t, "config") && !$("#cf").contains(document.activeElement)) quiet(drawCfg()); });
}

// A job's output, polled, into a terminal. Resolves when it ends.
async function followJob(job, host, title) {
  host.style.display = ""; const t = terminal(host); t.title(title); let from = 0, text = "";
  for (;;) {
    const r = await api(`/api/jobs/${job}?from=${from}`); from = r.next;
    if (r.lines.length) { text += r.lines.join("\n") + "\n"; t.set(text, false); }
    if (r.done) { text += r.code === 0 ? "\n\x1b[32m✔ xong\x1b[0m\n" : `\n\x1b[31m✘ kết thúc với mã ${r.code}\x1b[0m\n`; t.set(text, false); return r; }
    await new Promise((res) => setTimeout(res, 900));
  }
}

// ---------- memory of Claude ----------
async function memoryView(main, name) {
  const base = `/api/p/${encodeURIComponent(name)}`;
  let files = [], cur = null, orig = "", mtime = "", dir = "";
  main.innerHTML = `<div class="page"><div class="page-head"><h1>Memory của Claude</h1><span class="badge">${esc(name)}</span><span class="grow"></span><span class="chip mono" id="mdir"></span></div>
    <div class="notice" style="margin-bottom:14px">Đây là các file memory Claude Code lưu <b>trên máy bạn</b> cho project này. Claude nạp <code>MEMORY.md</code> (mục lục) ở đầu mỗi phiên, nên sửa tay ở đây sẽ có hiệu lực từ phiên sau. Mỗi lần lưu hoặc xoá, bản cũ được giữ trong <code>dashboard/data/backups</code>.</div>
    <div class="mem"><div><div style="display:flex;gap:6px;margin-bottom:8px"><input type="text" id="newname" placeholder="ten-file-moi.md"><button class="btn" id="newbtn">＋ Tạo</button></div><div class="mem-list" id="ml"></div></div><div class="editor" id="ed"></div></div></div>`;
  const dirty = () => cur && $("#ta") && $("#ta").value !== orig;
  const drawList = () => {
    $("#mdir").textContent = dir;
    $("#ml").innerHTML = files.map((f) => `<div class="mfile ${f.name === cur ? "sel" : ""}" data-f="${esc(f.name)}"><b>${esc(f.name)}</b>${f.description ? `<small>${esc(f.description)}</small>` : ""}
      <small class="t">${f.type ? esc(f.type) + " · " : ""}${esc(f.mtime.slice(0, 16).replace("T", " "))} · ${f.size} B</small></div>`).join("") || `<div class="empty" style="padding:20px">Project này chưa có memory nào.</div>`;
    $$("[data-f]", $("#ml")).forEach((el) => el.addEventListener("click", () => open(el.dataset.f)));
  };
  const reload = async () => { const r = await api(`${base}/memory`); files = r.files; dir = r.dir; drawList(); };
  const open = async (n, force = false) => {
    if (!force && dirty() && !confirm("Bạn có thay đổi chưa lưu. Bỏ qua và mở file khác?")) return;
    const f = await api(`${base}/memory/file?name=${encodeURIComponent(n)}`); cur = n; orig = f.content; mtime = f.mtime; drawList();
    $("#ed").innerHTML = `<div class="bar"><b class="mono">${esc(n)}</b><span class="dirty" id="dm"></span><span style="flex:1"></span><button class="btn" id="rv">Hoàn tác</button><button class="btn danger" id="dl2">Xoá</button><button class="btn primary" id="sv">Lưu (⌘/Ctrl+S)</button></div><textarea id="ta" spellcheck="false"></textarea>`;
    $("#ta").value = f.content;
    const mark = () => { $("#dm").textContent = dirty() ? "● chưa lưu" : ""; };
    $("#ta").addEventListener("input", mark);
    const save = async () => { try { const r = await api(`${base}/memory/file?name=${encodeURIComponent(cur)}`, { method: "PUT", body: { content: $("#ta").value, mtime } }); mtime = r.mtime; orig = $("#ta").value; mark(); toast("Đã lưu " + cur); await reload(); } catch (e) { toast(e.message, true); } };
    $("#sv").addEventListener("click", save);
    $("#ta").addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); } });
    $("#rv").addEventListener("click", () => { $("#ta").value = orig; mark(); });
    $("#dl2").addEventListener("click", async () => { if (!confirm(`Xoá ${cur}? (bản cuối được giữ trong backups)`)) return; try { await api(`${base}/memory/file?name=${encodeURIComponent(cur)}`, { method: "DELETE" }); toast("Đã xoá " + cur + (cur !== "MEMORY.md" ? ". Nhớ bỏ dòng tương ứng trong MEMORY.md." : "")); cur = null; $("#ed").innerHTML = ""; await reload(); } catch (e) { toast(e.message, true); } });
  };
  $("#newbtn").addEventListener("click", async () => {
    let n = $("#newname").value.trim(); if (!n) return; if (!n.endsWith(".md")) n += ".md";
    const tpl = `---\nname: ${n.replace(/\.md$/, "")}\ndescription: <mô tả một dòng>\nmetadata:\n  type: project\n---\n\n`;
    try { await api(`${base}/memory/file?name=${encodeURIComponent(n)}`, { method: "POST", body: { content: tpl } }); $("#newname").value = ""; await reload(); await open(n); toast("Đã tạo " + n + ". Nhớ thêm một dòng vào MEMORY.md."); } catch (e) { toast(e.message, true); }
  });
  const warn = (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ""; } };
  window.addEventListener("beforeunload", warn); S.cleanup.push(() => window.removeEventListener("beforeunload", warn));
  livePage(name, async (t) => {   // Claude writes memory too: follow the folder
    if (!has(t, "memory") || t.includes("*")) return;
    try { await reload(); if (!cur) return; const f = files.find((x) => x.name === cur);
      if (!f) { toast(`${cur} đã bị xoá ở nơi khác`, true); return; }
      if (f.mtime !== mtime) { if (dirty()) toast(`${cur} vừa được sửa ở nơi khác. Lưu sẽ bị từ chối đến khi bạn tải lại (đóng rồi mở file).`, true); else { await open(cur, true); toast(`${cur} vừa được cập nhật`); } } } catch { /* offline */ }
  });
  try { await reload(); if (files.length) await open(files[0].name); else $("#ed").innerHTML = `<div class="empty">Chưa có file memory. Tạo file mới ở bên trái.<br><small>(thư mục: <code>${esc(dir)}</code>)</small></div>`; } catch (e) { main.innerHTML = `<div class="page"><div class="notice bad">${esc(e.message)}</div></div>`; }
}

// ---------- create project ----------
async function newProjectView(main) {
  const meta = await api("/api/meta"); S.meta = meta; renderSide();
  const ck = (ok, text, hint) => `<div class="check"><span class="ic">${ok ? "✅" : "⚠️"}</span><span>${text}${!ok && hint ? `<br><small style="color:var(--amber)">${hint}</small>` : ""}</span></div>`;
  main.innerHTML = `<div class="page"><div class="page-head"><h1>Tạo project mới</h1></div>
    <div class="card" style="max-width:700px;margin-bottom:16px"><b>Điều kiện</b>
      ${ck(meta.telegram_ready, "Bridge Telegram đã cấu hình (BOT_TOKEN, TELEGRAM_CHAT_ID)", "Điền <code>bridge-bot/.env</code> trước.")}
      ${ck(meta.bridge_running, "Bridge Telegram đang chạy", "Chạy <code>bridge-bot/bridge.sh start</code> để bot nhận lệnh trong Topic mới.")}
      ${ck(meta.gh, "GitHub CLI đã đăng nhập (để tạo repo)", "Chạy <code>gh auth login</code>, hoặc chọn không tạo repo GitHub.")}</div>
    <form class="form" id="nf">
      <label>Tên project <small>Cũng là tên repo GitHub và tên Topic Telegram: <code>project-&lt;tên&gt;</code>. Thư mục sẽ là <code>${esc(meta.projects_dir)}/&lt;tên&gt;</code></small><input type="text" id="nm" placeholder="vd: tea-party" pattern="[A-Za-z0-9][A-Za-z0-9._-]*" required></label>
      <label>Port dev server <small>Cổng app chạy khi Dev test và verify (1024–65535, không trùng project khác)</small><input type="number" id="pt" value="3001" min="1024" max="65535" required></label>
      <label>Repo GitHub<div class="radio"><label><input type="radio" name="gh" value="public" checked> Public</label><label><input type="radio" name="gh" value="private"> Private</label><label><input type="radio" name="gh" value="none"> Không tạo (chỉ local)</label></div></label>
      <label class="check" style="font-weight:400"><input type="checkbox" id="ag"> Nhờ Claude soạn nháp AGENTS.md từ repo <small>(tốn một lượt gọi Claude, vài phút; bạn nên đọc lại)</small></label>
      <div class="notice">Sau khi bấm Tạo: dashboard tạo Topic Telegram trong group của bridge, rồi chạy <code>kit new</code> (git init, commit đầu, repo GitHub, gắn phòng, bật phòng) và để 3 bot chào trong Topic.</div>
      <div><button class="btn primary" id="go" type="submit">＋ Tạo project</button></div></form>
    <div class="term" id="jt" style="display:none;height:340px;max-width:900px;margin-top:18px"></div><div id="after"></div></div>`;
  $("#nf").addEventListener("submit", async (e) => {
    e.preventDefault(); const btn = $("#go"); btn.disabled = true;
    const name = $("#nm").value.trim();
    try {
      const { job } = await api("/api/projects", { method: "POST", body: { name, port: Number($("#pt").value), github: $('input[name="gh"]:checked').value, agents: $("#ag").checked } });
      const r = await followJob(job, $("#jt"), `Tạo project ${name}`);
      if (r.code === 0) { await loadProjects(); renderSide(); toast(`Đã tạo ${name}`); $("#after").innerHTML = `<div class="notice ok" style="margin-top:14px">Xong. ${r.result && r.result.repo ? `Repo: <a href="${esc(r.result.repo)}" target="_blank" rel="noopener">${esc(r.result.repo)}</a> · ` : ""}<a href="#/p/${encodeURIComponent(name)}/tickets">Mở project →</a></div>`; }
      else { toast("Tạo project chưa xong, xem log bên dưới", true); btn.disabled = false; }
    } catch (x) { toast(x.message, true); btn.disabled = false; }
  });
}

// ---------- agents: which method (Claude Code / OpenCode) and which model each agent runs on ----------
const ENGINE_NAME = { claude: "Claude Code", opencode: "OpenCode" };
const PROV_NAME = { "claude-code": "Claude Code", anthropic: "Claude API (key)", openai: "OpenAI", "opencode-go": "OpenCode Go", deepseek: "DeepSeek" };
const provName = (p) => PROV_NAME[p] || p;
const AGENT_INFO = {
  manager: { icon: "🧭", name: "Manager", desc: "Trông phòng: nhận tin Telegram, duyệt plan, giao việc. Gần như toàn bộ là code thường, chỉ vài lượt nhỏ dùng AI." },
  planner: { icon: "📝", name: "Planner", desc: "Đọc code rồi lên plan, sửa plan theo góp ý, tách việc dài thành nhiều task và trả lời /plan." },
  dev: { icon: "⌨️", name: "Dev", desc: "Viết code từng bước của plan bằng OpenCode. Bước nào chưa xong sẽ leo thang dễ → vừa → khó, quá khó thì giao Tech Lead." },
  techlead: { icon: "🛠", name: "Tech Lead", desc: "Kiểm tra việc Dev vừa làm (typecheck, test, mở trình duyệt), review diff rồi squash merge vào staging." },
};
async function agentsView(main, name) {
  const base = `/api/p/${encodeURIComponent(name)}`;
  let A = null, models = [], lastSig = "", tests = {};
  main.innerHTML = `<div class="page" style="max-width:1180px"><div class="page-head"><h1>Agents</h1><span class="badge">${esc(name)}</span><span class="grow"></span><a class="btn small" href="#/p/${encodeURIComponent(name)}/cost">💰 Xem chi phí</a></div><div id="ag"></div></div>`;
  const root = $("#ag");
  const provs = () => {   // providers that OpenCode can reach, then Claude Code
    const set = [...new Set(models.map((m) => m.split("/")[0]))].sort((a, b) => (a === "anthropic" ? -1 : b === "anthropic" ? 1 : a === "openai" ? -1 : b === "openai" ? 1 : a.localeCompare(b)));
    return ["claude-code", ...set];
  };
  const provOptions = (cur) => provs().map((p) => `<option value="${esc(p)}" ${p === cur ? "selected" : ""}>${esc(provName(p))}</option>`).join("");
  const modelsOf = (p) => models.filter((m) => m.startsWith(p + "/"));
  const modelOptions = (prov, cur) => {   // only the chosen provider's models; a saved model that vanished is still shown
    const list = prov === "claude-code" ? A.claude_models : modelsOf(prov).map((m) => m.slice(prov.length + 1));
    const all = cur && !list.includes(cur) ? [...list, cur] : list;
    return all.map((m) => `<option value="${esc(m)}" ${m === (cur || "") ? "selected" : ""}>${m || "mặc định của Claude Code"}</option>`).join("");
  };
  const fullOptions = (cur) => {   // Dev: every model with its provider in the label
    const known = models.includes(cur);
    return (cur && !known ? `<option value="${esc(cur)}" selected>${esc(cur)} (không còn trong danh sách)</option>` : "") + models.map((m) => `<option value="${esc(m)}" ${m === cur ? "selected" : ""}>${esc(m)}</option>`).join("");
  };
  const save = async (changes, okMsg) => {
    try { const r = await api(`${base}/agents`, { method: "POST", body: { changes } }); if (!r.ok) throw new Error(r.error); toast(okMsg || "Đã lưu"); }
    catch (e) { toast(e.message, true); }
    await load(true);
  };
  const oldDaemon = () => (A.daemon_supports_all_roles ? "" : `<div class="notice bad"><b>Phòng này đang chạy bản kit cũ</b> (<code>${esc(A.kit_version || "?")}</code>): chỉ việc <b>lên plan</b> có công tắc OpenCode. Hãy chạy <code>kit upgrade</code> để các vai còn lại có hiệu lực.</div>`);
  const status = (k) => {
    const a = A.activity[k];
    if (a.status === "working") return `<span class="badge s-in_progress" title="Việc đang làm">● đang làm</span>`;
    return a.status === "idle" ? `<span class="badge ok">○ rảnh</span>` : `<span class="badge">⏸ tạm dừng (chế độ tự động tắt)</span>`;
  };
  const doing = (k) => {
    const a = A.activity[k];
    return a.items.length ? `<ul class="doing">${a.items.map((x) => `<li><a href="#/p/${encodeURIComponent(name)}/t/${esc(x.id)}"><b>${esc(x.id)}</b></a> ${esc(x.text)}</li>`).join("")}</ul>` : `<div class="dim" style="font-size:13px;margin:8px 0">${a.status === "paused" ? "Chưa làm gì: bật chế độ tự động để phòng nhận việc." : "Chưa có việc nào cho agent này."}</div>`;
  };
  // one AI job of an agent: provider, model, test
  const jobRow = (r, label) => {
    const oc = r.engine === "opencode" && r.opencode_model;
    const prov = oc ? r.opencode_model.split("/")[0] : "claude-code", cur = oc ? r.opencode_model.slice(prov.length + 1) : r.claude_model;
    const t = tests[r.key], u = r.usage_7d;
    return `<div class="jobrow"><div class="jobhead"><b>${esc(label)}</b>${r.readonly ? ' <span class="chip" title="Dù chạy bằng OpenCode vẫn bị khoá quyền ghi và chạy lệnh">chỉ đọc</span>' : ""}
        <span class="dim" style="font-size:12px;margin-left:auto">7 ngày: ${u.claude + u.opencode} lượt · ${fmtNum(u.tokens)} token${u.cost ? ` · ≈ $${u.cost}` : ""}</span></div>
      <div class="agrow"><label>Provider<select data-prov="${r.key}">${provOptions(prov)}</select></label>
        <label>Model<select data-model="${r.key}" data-p="${esc(prov)}">${modelOptions(prov, cur)}</select></label>
        ${prov !== "claude-code" ? `<button class="btn small" data-test="${r.key}" ${t === "..." ? "disabled" : ""} title="Gửi một câu hỏi một từ tới model này để biết đã kết nối chưa">${t === "..." ? "đang thử…" : "Thử model"}</button>` : ""}</div>
      ${prov === "claude-code" && !cur ? `<div class="dim" style="font-size:12px;margin-top:4px">Đang theo model mặc định (${esc(r.claude_default || "của Claude Code")}).</div>` : ""}
      ${t && t !== "..." ? `<div class="chip ${t.ok ? "gh" : "warn"}" style="margin-top:8px;white-space:normal">${t.ok ? `✔ phản hồi sau ${(t.ms / 1000).toFixed(1)}s: “${esc(t.reply)}” (${t.tokens} token)` : `✘ ${esc(t.error)}`}</div>` : ""}</div>`;
  };
  const role = (k) => A.roles.find((x) => x.key === k);
  const shell = (k, body) => `<div class="card agcard agent4" data-agent="${k}"><div class="aghead"><div><span class="agicon">${AGENT_INFO[k].icon}</span> <span class="agname">${AGENT_INFO[k].name}</span></div>${status(k)}</div>
      <p class="dim" style="margin:2px 0 6px;font-size:13px">${esc(AGENT_INFO[k].desc)}</p>${doing(k)}${body}</div>`;
  const devBody = () => {
    const d = A.dev;
    if (!d.exists) return `<p class="dim">Project chưa có <code>.agents/config.sh</code>.</p>`;
    return `<div class="jobrow"><div class="jobhead"><b>Model theo độ khó của bước</b><span class="dim" style="font-size:12px;margin-left:auto">luôn chạy bằng OpenCode</span></div>
      <div class="devgrid">${d.labels.map((l, i) => `<label>Bước [${esc(l)}]<select data-devmodel="${i}">${fullOptions(d.models[i] || "")}</select></label>`).join("")}</div>
      <h4 style="margin:12px 0 6px;font-size:12px;color:var(--dim)">Bước [vừa] theo thư mục của file đầu tiên trong bước</h4>
      <div id="rules">${d.rules.map((r, i) => `<div class="rulerow"><input type="text" data-rpre="${i}" value="${esc(r.prefix)}" placeholder="client/" spellcheck="false"><select data-rmod="${i}">${fullOptions(r.model)}</select><button class="btn small danger" data-rdel="${i}" title="Xoá quy tắc">✕</button></div>`).join("") || '<div class="dim" style="font-size:12px">Chưa có quy tắc: mọi bước [vừa] dùng model [vừa] ở trên.</div>'}</div>
      <div style="display:flex;gap:8px;margin-top:8px"><button class="btn small" id="raddbtn">＋ Thêm quy tắc</button><span style="flex:1"></span><button class="btn primary" id="devsave">Lưu model Dev</button></div></div>`;
  };
  const draw = () => {
    const y = main.scrollTop;
    root.innerHTML = oldDaemon() + `<div class="agrid4">${shell("manager", jobRow(role("MANAGER"), "Các lượt AI của Manager"))}${shell("planner", jobRow(role("PLAN"), "Lên plan, sửa plan, tách task") + jobRow(role("ASK"), "Hỏi đáp /plan"))}
      ${shell("dev", devBody())}${shell("techlead", jobRow(role("FINISH"), "Verify, review, merge"))}</div>
      <div class="notice" style="margin-top:14px"><b>Cách hoạt động.</b> Mỗi lượt gọi agent đọc thiết lập này lúc chạy, nên đổi xong có hiệu lực ở lượt kế tiếp, không cần restart. Key của provider được giữ trong OpenCode (<code>opencode auth login</code>), không nằm ở đây.</div>
      <div class="card" style="margin-top:14px;padding:12px 14px"><div class="agrow"><label>Khi OpenCode lỗi hoặc quá hạn<select data-fallback>
        <option value="claude" ${A.fallback === "claude" ? "selected" : ""}>Rơi về Claude Code (mặc định)</option><option value="none" ${A.fallback === "none" ? "selected" : ""}>Không rơi về Claude Code: báo lỗi, chỉ đi bằng OpenCode (API key)</option></select></label></div>
        <div class="dim" style="font-size:12px;margin-top:6px">${A.fallback === "none" ? "Lượt lỗi sẽ thất bại và không gọi lệnh <code>claude</code>, nên không phụ thuộc đăng nhập hay credit của Claude Code." : "Lượt OpenCode lỗi sẽ được chạy lại bằng lệnh <code>claude</code> (đăng nhập gói claude.ai hoặc <code>ANTHROPIC_API_KEY</code> nếu có)."}</div></div>`;
    main.scrollTop = y; wire();
  };
  const wire = () => {
    $$("[data-prov]", root).forEach((el) => el.addEventListener("change", () => {
      const k = el.dataset.prov, r = A.roles.find((x) => x.key === k), p = el.value;
      if (p === "claude-code") return save({ [`${k}_ENGINE`]: "claude" }, `${r.title}: chạy bằng Claude Code`);
      const list = modelsOf(p); if (!list.length) return toast(`Provider ${provName(p)} chưa có model nào trong OpenCode`, true);
      const want = (r.opencode_model || "").split("/")[1] || "", pick = list.find((m) => m.endsWith("/" + want)) || list.find((m) => /sonnet|sol/.test(m)) || list[0];
      save({ [`${k}_ENGINE`]: "opencode", [`${k}_MODEL`]: pick }, `${r.title}: ${provName(p)} · ${pick.slice(p.length + 1)}`);
    }));
    const fb = $("[data-fallback]", root);
    if (fb) fb.addEventListener("change", () => save({ ENGINE_FALLBACK: fb.value }, fb.value === "none" ? "OpenCode lỗi thì báo lỗi, không rơi về Claude Code" : "OpenCode lỗi thì rơi về Claude Code"));
    $$("[data-model]", root).forEach((el) => el.addEventListener("change", () => {
      const k = el.dataset.model, r = A.roles.find((x) => x.key === k), p = el.dataset.p;
      save({ [p === "claude-code" ? `${k}_CLAUDE_MODEL` : `${k}_MODEL`]: p === "claude-code" ? el.value : `${p}/${el.value}` }, `${r.title}: model ${el.value || "mặc định"}`);
    }));
    $$("[data-test]", root).forEach((el) => el.addEventListener("click", async () => {
      const k = el.dataset.test, r = A.roles.find((x) => x.key === k); tests[k] = "..."; draw();
      try { tests[k] = await api(`${base}/agents/test`, { method: "POST", body: { model: r.opencode_model } }); } catch (e) { tests[k] = { ok: false, error: e.message }; }
      draw();
    }));
    const rules = () => $$(".rulerow", root).map((row) => ({ prefix: $("input", row).value.trim(), model: $("select", row).value }));
    $$("[data-rdel]", root).forEach((el) => el.addEventListener("click", () => { A.dev.rules = rules().filter((_, i) => i !== Number(el.dataset.rdel)); draw(); }));
    const add = $("#raddbtn", root); if (add) add.addEventListener("click", () => { A.dev.rules = [...rules(), { prefix: "", model: A.dev.models[1] || models[0] || "" }]; draw(); });
    const sv = $("#devsave", root);
    if (sv) sv.addEventListener("click", async () => {
      try { const r = await api(`${base}/agents/dev`, { method: "POST", body: { models: $$("[data-devmodel]", root).map((x) => x.value), rules: rules().filter((x) => x.prefix) } }); if (!r.ok) throw new Error(r.error); toast("Đã lưu model Dev. Áp dụng ở lần chạy OpenCode kế tiếp."); } catch (e) { toast(e.message, true); }
      load(true);
    });
  };
  const load = async (force = false) => {
    const a = await api(`${base}/agents`); const sig = JSON.stringify(a); if (!force && sig === lastSig) return; lastSig = sig; A = a; draw();
  };
  try { const m = await api("/api/opencode-models"); models = m.models; if (m.error) toast("Không lấy được danh sách model OpenCode: " + m.error, true); await load(true); }
  catch (e) { root.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
  livePage(name, (t) => { if (has(t, "config", "board") && !root.contains(document.activeElement)) quiet(load()); });
}
// ---------- analyze: criteria computed from the logs, as charts. The only page that long-polls (the server holds the request until the logs change). ----------
const KIND_NAME = { plan: "Lên plan", verify: "Verify, review, merge", ask: "Hỏi đáp /plan", split: "Tách task", other: "Việc khác" };
const prettyKey = (k) => k.replace(/^claude:/, "Claude · ").replace(/^opencode:/, "OpenCode · ").replace(/:\?$/, "");
async function analyzeView(main, name) {
  const base = `/api/p/${encodeURIComponent(name)}`;
  let range = sessionStorage.getItem("an:range") || "7d", hash = "", data = null, alive = true, ctl = null, gen = 0, tbl = new Set(JSON.parse(sessionStorage.getItem("an:tbl") || "[]"));
  S.cleanup.push(() => { alive = false; if (ctl) ctl.abort(); });
  main.innerHTML = `<div class="page" id="anp" style="max-width:1240px"><div class="page-head"><h1>Analyze</h1><span class="badge">${esc(name)}</span><span class="grow"></span>
      <span class="chip" id="anstat">đang tải…</span></div>
    <div class="filters" id="anfilters">${[["24h", "24 giờ"], ["7d", "7 ngày"], ["30d", "30 ngày"], ["all", "Tất cả"]].map(([k, v]) => `<button data-r="${k}">${v}</button>`).join("")}</div>
    <div id="anbody" class="anbody"></div></div>`;
  const root = $("#anp"); wireTips(root);
  const body = $("#anbody");
  const setFilters = () => $$("[data-r]", root).forEach((b) => b.classList.toggle("on", b.dataset.r === range));
  setFilters();
  const status = (txt, bad) => { const el = $("#anstat"); if (el) { el.textContent = txt; el.classList.toggle("warn", !!bad); } };
  const tile = (label, value, sub, cls = "") => `<div class="card tile ${cls}"><span class="tl">${label}</span><b>${value}</b>${sub ? `<span class="ts">${sub}</span>` : ""}</div>`;
  const card = (id, title, sub, wide) => `<section class="vcard ${wide ? "wide" : ""}"><header><div><h3>${title}</h3><p>${sub}</p></div><button class="btn small" data-tbl="${id}" title="Xem bảng số liệu">⊞ bảng</button></header>
    <div class="cbody" id="b-${id}" ${tbl.has(id) ? "hidden" : ""}></div><div class="ctable" id="t-${id}" ${tbl.has(id) ? "" : "hidden"}></div></section>`;
  const hh = (sec) => (sec / 3600).toFixed(1);
  const STAGE = { plan: SLOT[0], code: SLOT[1], verify: SLOT[2], lost: "var(--neutral)" };

  const draw = () => {
    const d = data, k = d.kpis; const y = main.scrollTop;
    const lastT = d.tickets.slice(-40), ganttT = d.tickets.slice(-16);
    body.innerHTML = `
      <div class="tiles">
        <div class="card hero"><span class="tl">Ticket đã merge</span><b>${k.merged}</b><span class="ts">${k.open ? `${k.open} đang mở` : "không có ticket đang mở"}</span></div>
        ${tile("Lead time trung vị", k.median_lead ? fmtDur(k.median_lead) : "–", "bắt đầu plan đến merge")}
        ${tile("Verify đạt lần đầu", k.first_pass_pct == null ? "–" : k.first_pass_pct + "%", `${k.fix_cycles} vòng sửa`)}
        ${tile("Token (input mới + output)", fmtNum(k.tokens), `chi phí Claude ≈ $${k.cost_usd} (giá API)`)}
        ${tile("Thời gian chết", k.dead_s ? fmtDur(k.dead_s) : "0", "OpenCode im lặng ≥ 10 phút + lượt nghi ngờ", k.dead_s > 3600 ? "bad" : "")}
        ${tile("Cảnh báo daemon", `${k.warnings + k.blocks}`, `${k.warnings} ⚠ · ${k.blocks} ⛔`, k.blocks ? "bad" : "")}
      </div>
      <section class="vcard wide insights"><header><div><h3>Nhận xét tự động</h3><p>rút ra từ số liệu bên dưới, chỉ khi có đủ dữ liệu</p></div></header>
        <ul class="ins">${d.insights.map((i) => `<li class="${i.level}"><span class="ii">${{ good: "✓", warn: "⚠", info: "ℹ" }[i.level] || "ℹ"}</span><span>${esc(i.text)}</span></li>`).join("")}</ul></section>
      <div class="vgrid">
        ${card("lead", "Lead time mỗi ticket", `${d.tickets.length > 40 ? "40 ticket gần nhất · " : ""}đơn vị: <span id="leadunit"></span>. Cột cao bất thường thường là thời gian chết, không phải việc khó`, true)}
        ${card("share", "Thời gian đi đâu", "tỷ lệ trên các ticket đã merge")}
        ${card("thr", "Ticket merge mỗi ngày", "số ticket")}
        ${card("gantt", "Ticket trên trục thời gian", `${ganttT.length} ticket gần nhất. Khung đỏ là OpenCode im lặng ≥ 10 phút`, true)}
        ${card("tok", "Token mỗi ngày theo engine và model", "input mới + output, không tính cache", true)}
        ${card("cost", "Chi phí Claude theo loại lượt", "giá API; gói thuê bao không bị tính theo token")}
        ${card("eng", "So sánh engine lên plan", "mỗi chỉ số một thang riêng, thanh ngắn hơn là tốt hơn", true)}
        ${card("dev", "Tốc độ Dev theo model", "phút đang làm trên mỗi bước plan, không tính đoạn đứng im")}
        ${card("exp", "Mức khám phá của Tech Lead", "tool call trung bình mỗi lượt")}
        ${card("warn", "Cảnh báo theo ngày", "⚠ lỗi một lượt, ⛔ dừng khẩn")}
        ${card("gaps", "Thời gian chết (chi tiết)", "đoạn im lặng ≥ 10 phút, và lượt gọi có thời gian mỗi lượt bất thường", true)}
        ${card("heavy", "Các lượt Tech Lead nặng nhất", "nhiều tool call nhất (đọc nhiều file thường do Ngữ cảnh mỏng)")}
      </div>
      <details class="vcard wide crit"><summary>Tiêu chí đo và nguồn dữ liệu (${d.criteria.length})</summary><div class="critlist">${d.criteria.map((c) => `<div><b>${esc(c.title)}</b><p>${esc(c.what)}</p><small>nguồn: ${esc(c.source)}</small></div>`).join("")}</div>
        <p class="dim" style="margin:10px 0 0">Dữ liệu: ${d.sources.manager_events} sự kiện daemon, ${d.sources.usage_rows} lượt gọi trong usage.log, ${d.sources.runs} lượt OpenCode, ${d.sources.tool_calls} lượt có tool log${d.since ? `, từ ${esc(d.since)}` : ""}. Log bị <code>/clearlog</code> thì phần cũ không còn để phân tích.</p></details>`;

    const tables = {};
    // lead time per ticket
    const big = Math.max(...lastT.map((t) => t.lead), 0), unit = big < 7200 ? 60 : 3600, uname = unit === 60 ? "phút" : "giờ";
    $("#leadunit").textContent = uname;
    columns($("#b-lead"), lastT.map((t) => ({ label: t.id, title: t.id })), [
      { key: "plan", label: "Plan", color: STAGE.plan, values: lastT.map((t) => t.plan / unit) }, { key: "code", label: "Code (đang làm)", color: STAGE.code, values: lastT.map((t) => t.code / unit) },
      { key: "verify", label: "Verify", color: STAGE.verify, values: lastT.map((t) => t.verify / unit) }, { key: "lost", label: "Đứng im / chờ", color: STAGE.lost, values: lastT.map((t) => t.lost / unit) }],
      { yFmt: (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1)), height: 250, aria: "lead time mỗi ticket, cột chồng",
        tipFor: (i) => { const t = lastT[i]; return { title: `${t.id} · ${fmtDur(t.lead)}`, note: t.title.slice(0, 100), rows: [{ label: "Plan", color: STAGE.plan, value: fmtDur(t.plan) }, { label: "Code (đang làm)", color: STAGE.code, value: fmtDur(t.code) }, { label: "Verify", color: STAGE.verify, value: fmtDur(t.verify) }, { label: "Đứng im / chờ", color: STAGE.lost, value: fmtDur(t.lost) }, ...(t.fix_cycles ? [{ label: "vòng sửa", value: String(t.fix_cycles) }] : [])] }; },
        onClick: (i) => go(`p/${encodeURIComponent(name)}/t/${lastT[i].id}`) });
    $("#b-lead").insertAdjacentHTML("afterbegin", legend([{ label: "Plan", color: STAGE.plan }, { label: "Code (đang làm)", color: STAGE.code }, { label: "Verify", color: STAGE.verify }, { label: "Đứng im / chờ", color: STAGE.lost }]));
    tables.lead = table(["Ticket", "Lead", "Plan", "Code", "Verify", "Đứng im/chờ", "Vòng sửa"], lastT.map((t) => [t.id, fmtDur(t.lead), fmtDur(t.plan), fmtDur(t.code), fmtDur(t.verify), fmtDur(t.lost), t.fix_cycles]));
    // time share
    const sh = d.share;
    segbar($("#b-share"), [{ label: "Plan", value: sh.plan, color: STAGE.plan }, { label: "Code", value: sh.code, color: STAGE.code }, { label: "Verify", value: sh.verify, color: STAGE.verify, ink: "#0b0b0b" }, { label: "Đứng im / chờ", value: sh.lost, color: STAGE.lost }], { aria: "tỷ lệ thời gian" });
    const tot = sh.plan + sh.code + sh.verify + sh.lost;
    tables.share = table(["Phần", "Thời gian", "Tỷ lệ"], [["Plan", sh.plan], ["Code", sh.code], ["Verify", sh.verify], ["Đứng im / chờ", sh.lost]].map(([l, v]) => [l, fmtDur(v), tot ? Math.round((100 * v) / tot) + "%" : "0%"]));
    // throughput
    columns($("#b-thr"), d.throughput.map((x) => ({ label: x.day.slice(5).replace("-", "/"), title: x.day })), [{ key: "m", label: "Ticket merge", color: SLOT[0], values: d.throughput.map((x) => x.merged) }],
      { yFmt: (v) => String(Math.round(v)), height: 200, aria: "ticket merge mỗi ngày" });
    tables.thr = table(["Ngày", "Ticket merge"], d.throughput.map((x) => [x.day, x.merged]));
    // gantt
    gantt($("#b-gantt"), ganttT.map((t) => ({ id: t.id, title: t.title, segs: t.segs, gaps: t.gaps })), STAGE);
    tables.gantt = table(["Ticket", "Bắt đầu", "Kết thúc", "Lead", "Im lặng"], ganttT.map((t) => [t.id, new Date(t.start * 1000).toLocaleString("vi-VN"), new Date(t.end * 1000).toLocaleString("vi-VN"), fmtDur(t.lead), fmtDur(t.idle)]));
    // tokens per day: up to 4 series by entity; the rest folds into "Khác"
    const ser = d.tokens.series.slice(0, 4).map((x, i) => ({ key: x.key, label: prettyKey(x.key), color: SLOT[i], values: x.values }));
    if (d.tokens.series.length > 4) ser.push({ key: "other", label: "Khác", color: "var(--neutral)", values: d.tokens.days.map((_, j) => d.tokens.series.slice(4).reduce((a, x) => a + x.values[j], 0)) });
    columns($("#b-tok"), d.tokens.days.map((x) => ({ label: x.slice(5).replace("-", "/"), title: x })), ser, { yFmt: fmtNum, height: 230, aria: "token mỗi ngày" });
    if (ser.length > 1) $("#b-tok").insertAdjacentHTML("afterbegin", legend(ser.map((x) => ({ label: x.label, color: x.color }))));
    tables.tok = table(["Ngày", ...ser.map((x) => x.label)], d.tokens.days.map((x, j) => [x, ...ser.map((q) => fmtNum(q.values[j]))]));
    // cost by kind
    const ck = Object.entries(d.cost.by_kind);
    hbars($("#b-cost"), ck.map(([kk, v]) => ({ label: KIND_NAME[kk] || kk, value: v, text: `$${v}`, color: SLOT[0] })), { aria: "chi phí Claude theo loại lượt" });
    tables.cost = table(["Loại lượt", "Chi phí (giá API)"], ck.map(([kk, v]) => [KIND_NAME[kk] || kk, `$${v}`]));
    // plan engines: three metrics, three scales (never one shared axis)
    const eng = d.plan_engines.filter((e) => e.n >= 2 && e.avg_ctx > 0).sort((a, b) => b.n - a.n).slice(0, 3), ec = (i) => SLOT[i];
    const engHost = $("#b-eng");
    if (!eng.length) engHost.innerHTML = `<div class="empty small">Cần ít nhất 2 lượt lên plan có dữ liệu usage để so sánh.</div>`;
    else {
      engHost.innerHTML = legend(eng.map((e, i) => ({ label: `${prettyKey(e.key)} (${e.n} lượt)`, color: ec(i) }))) + `<div class="mini"><div><h4>Thời gian (trung vị)</h4><div id="e1"></div></div><div><h4>Số lượt (trung bình)</h4><div id="e2"></div></div><div><h4>Ngữ cảnh đưa vào, cả cache (trung bình)</h4><div id="e3"></div></div></div>`;
      const mk = (id, f, fmtv, unit) => hbars($(id), eng.map((e, i) => ({ label: prettyKey(e.key).replace(/^.*· /, ""), value: f(e), text: fmtv(f(e)), color: ec(i), tip: { title: prettyKey(e.key), rows: [{ label: unit, value: fmtv(f(e)), color: ec(i) }, { label: "số lượt plan", value: String(e.n) }] } })), { labelW: 110 });
      mk("#e1", (e) => e.median_s, fmtDur, "thời gian"); mk("#e2", (e) => e.avg_turns, (v) => String(v), "lượt"); mk("#e3", (e) => e.avg_ctx, fmtNum, "token");
    }
    tables.eng = table(["Engine:model", "Lượt plan", "Trung vị", "Trung bình", "Lượt TB", "Token vào mới TB", "Ngữ cảnh TB", "Token ra TB"], d.plan_engines.map((e) => [prettyKey(e.key), e.n, fmtDur(e.median_s), fmtDur(e.avg_s), e.avg_turns, fmtNum(e.avg_in), fmtNum(e.avg_ctx), fmtNum(e.avg_out)]));
    // dev speed
    hbars($("#b-dev"), d.dev_models.map((m) => ({ label: m.model.replace(/^[^/]+\//, ""), value: m.min_per_step, text: `${m.min_per_step} phút/bước`, color: SLOT[0],
      tip: { title: m.model, rows: [{ label: "phút mỗi bước", value: String(m.min_per_step), color: SLOT[0] }, { label: "số bước", value: String(m.steps) }, { label: "số lượt chạy", value: String(m.runs) }, { label: "đang làm", value: fmtDur(m.active_s) }] } })), { labelW: 150, aria: "tốc độ Dev theo model" });
    tables.dev = table(["Model", "Phút/bước", "Bước", "Lượt chạy", "Đang làm", "Tổng (cả im lặng)"], d.dev_models.map((m) => [m.model, m.min_per_step, m.steps, m.runs, fmtDur(m.active_s), fmtDur(m.total_s)]));
    // exploration
    const G = [["Đọc", SLOT[0]], ["Tìm", SLOT[1]], ["Lệnh", SLOT[2]], ["Ghi", SLOT[3]], ["Khác", "var(--neutral)"]];
    const nm = { plan: "Lên plan", verify: "Verify", ask: "Hỏi đáp", split: "Tách task" };
    hstack($("#b-exp"), d.explore.map((e) => ({ label: nm[e.kind] || e.kind, total: e.avg_total, totalText: String(e.avg_total), parts: G.map(([g, c]) => ({ key: g, label: g, color: c, value: e.avg[g] || 0 })),
      tip: { title: `${nm[e.kind] || e.kind} · ${e.calls} lượt`, rows: G.map(([g, c]) => ({ label: g, color: c, value: String(e.avg[g] || 0) })), note: `trung bình ${e.avg_total} tool call mỗi lượt` } })), { aria: "mức khám phá" });
    if (d.explore.length) $("#b-exp").insertAdjacentHTML("afterbegin", legend(G.map(([g, c]) => ({ label: g, color: c }))));
    tables.exp = table(["Loại lượt", "Số lượt", "Tool call TB", ...G.map(([g]) => g)], d.explore.map((e) => [nm[e.kind] || e.kind, e.calls, e.avg_total, ...G.map(([g]) => e.avg[g] || 0)]));
    // warnings per day
    const wd = d.warnings;
    columns($("#b-warn"), wd.days.map((x) => ({ label: x.slice(5).replace("-", "/"), title: x })), [{ key: "w", label: "⚠ cảnh báo", color: "var(--warn)", values: wd.series[0].values }, { key: "b", label: "⛔ dừng khẩn", color: "var(--crit)", values: wd.series[1].values }],
      { yFmt: (v) => String(Math.round(v)), height: 190, aria: "cảnh báo theo ngày" });
    $("#b-warn").insertAdjacentHTML("afterbegin", legend([{ label: "cảnh báo", color: "var(--warn)", icon: "⚠" }, { label: "dừng khẩn", color: "var(--crit)", icon: "⛔" }]));
    tables.warn = table(["Lúc", "Mức", "Nội dung"], wd.recent.map((w) => [w.when, w.mark, w.text]));
    // dead time + heaviest calls: tables by nature
    $("#b-gaps").innerHTML = table(["Ticket", "Bắt đầu", "Im lặng", "Loại", "Ở đâu"], d.gaps.map((g) => [g.ticket || "–", new Date(g.start * 1000).toLocaleString("vi-VN"), fmtDur(g.dur), g.kind === "run" ? "OpenCode im lặng" : "lượt gọi nghi máy ngủ", g.where]));
    tables.gaps = $("#b-gaps").innerHTML;
    $("#b-heavy").innerHTML = table(["Lượt", "Lúc", "Tool call", "Nhiều nhất"], d.heaviest.map((h) => [h.label, h.when, h.total, h.top]));
    tables.heavy = $("#b-heavy").innerHTML;

    for (const id of Object.keys(tables)) if (id !== "gaps" && id !== "heavy") $(`#t-${id}`).innerHTML = tables[id];
    $("#t-gaps").innerHTML = tables.gaps; $("#t-heavy").innerHTML = tables.heavy;
    $$("[data-tbl]", body).forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.tbl, on = tbl.has(id) ? (tbl.delete(id), false) : (tbl.add(id), true);
      $(`#b-${id}`).hidden = on; $(`#t-${id}`).hidden = !on; b.classList.toggle("on", on); sessionStorage.setItem("an:tbl", JSON.stringify([...tbl]));
    }));
    $$("[data-tbl]", body).forEach((b) => b.classList.toggle("on", tbl.has(b.dataset.tbl)));
    main.scrollTop = y;
  };

  // long polling: the server holds the request until the logs change (or ~25 s), then answers; we ask again at once
  const loop = async () => {
    const my = ++gen;
    while (alive && my === gen) {
      try {
        ctl = new AbortController();
        const r = await fetch(`${base}/analyze?range=${range}${hash ? `&wait=${hash}` : ""}`, { headers: { "x-kit": "1" }, cache: "no-store", signal: ctl.signal });
        const d = await r.json(); if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
        if (my !== gen) return;
        status(`cập nhật ${d.now.slice(11)} · long polling`);
        if (d.unchanged) { hash = d.hash; continue; }
        data = d; hash = d.hash; body.classList.remove("reloading"); draw();
      } catch (e) { if (e.name === "AbortError" || !alive || my !== gen) return; status("mất kết nối, thử lại…", true); await new Promise((res) => setTimeout(res, 3000)); }
    }
  };
  $("#anfilters").addEventListener("click", (e) => {
    const b = e.target.closest("[data-r]"); if (!b || b.dataset.r === range) return;
    range = b.dataset.r; sessionStorage.setItem("an:range", range); hash = ""; setFilters(); body.classList.add("reloading"); if (ctl) ctl.abort(); loop();   // refetch keeps the frame: the old charts stay, dimmed
  });
  let rt; const onResize = () => { clearTimeout(rt); rt = setTimeout(() => data && draw(), 200); };
  window.addEventListener("resize", onResize); S.cleanup.push(() => window.removeEventListener("resize", onResize));
  loop();
}

// ---------- cost: every AI call of the room priced, by agent / channel / model / day / task. Polls every 20 s (cheap; the DB is read-only). ----------
const AGENT_COLOR = { planner: SLOT[0], dev: SLOT[1], techlead: SLOT[2], manager: SLOT[3], other: SLOT[3] };
const AGENT_NAME = { planner: "Planner", dev: "Dev", techlead: "Tech Lead", manager: "Manager", other: "Khác" };
const CH_NAME = { anthropic: "Claude API key", openai: "OpenAI (gói Plus, quy đổi)", "claude-code": "Claude Code (gói claude.ai)", other: "Khác (chưa có giá)" };
const usd = (n) => "$" + (Number(n) || 0).toFixed((Number(n) || 0) >= 100 ? 0 : 2);
async function costView(main, name) {
  const base = `/api/p/${encodeURIComponent(name)}`;
  let range = sessionStorage.getItem("co:range") || "7d", agent = sessionStorage.getItem("co:agent") || "all", data = null, alive = true, tbl = new Set(JSON.parse(sessionStorage.getItem("co:tbl") || "[]"));
  let timer = null; S.cleanup.push(() => { alive = false; clearTimeout(timer); });
  main.innerHTML = `<div class="page" id="cop" style="max-width:1240px"><div class="page-head"><h1>Chi phí</h1><span class="badge">${esc(name)}</span><span class="grow"></span><span class="chip" id="costat">đang tải…</span></div>
    <div class="filters" id="cofilters">${[["24h", "24 giờ"], ["7d", "7 ngày"], ["30d", "30 ngày"], ["all", "Tất cả"]].map(([k, v]) => `<button data-r="${k}">${v}</button>`).join("")}</div>
    <div class="filters" id="coagents"><span class="dim" style="align-self:center;font-size:12px;margin-right:4px">Agent</span>${[["all", "Tất cả"], ["planner", "📝 Planner"], ["dev", "⌨️ Dev"], ["techlead", "🛠 Tech Lead"], ["rest", "🧭 Manager, khác"]].map(([k, v]) => `<button data-a="${k}">${v}</button>`).join("")}</div>
    <div id="cobody" class="anbody"></div></div>`;
  const root = $("#cop"); wireTips(root); const body = $("#cobody");
  const setFilters = () => { $$("[data-r]", root).forEach((b) => b.classList.toggle("on", b.dataset.r === range)); $$("[data-a]", root).forEach((b) => b.classList.toggle("on", b.dataset.a === agent)); }; setFilters();
  const tile = (l, v, sub, cls = "") => `<div class="card tile ${cls}"><span class="tl">${l}</span><b>${v}</b>${sub ? `<span class="ts">${sub}</span>` : ""}</div>`;
  const card = (id, title, sub, wide) => `<section class="vcard ${wide ? "wide" : ""}"><header><div><h3>${title}</h3><p>${sub}</p></div><button class="btn small" data-tbl="${id}" title="Xem bảng số liệu">⊞ bảng</button></header>
    <div class="cbody" id="b-${id}" ${tbl.has(id) ? "hidden" : ""}></div><div class="ctable" id="t-${id}" ${tbl.has(id) ? "" : "hidden"}></div></section>`;
  const draw = () => {
    const d = data, t = d.totals, y = main.scrollTop, bg = d.budget, tables = {};
    const api = d.channels.find((c) => c.key === "anthropic"), apiEst = api ? api.est : 0;
    const pct = bg.month_usd > 0 ? Math.min(100, (100 * bg.month_spent) / bg.month_usd) : 0;
    const meter = bg.month_usd > 0
      ? `<div class="card" style="padding:12px 14px"><div style="display:flex;justify-content:space-between;font-size:13px"><span>Ngân sách tháng ${esc(bg.month_label)} (Claude API)</span><b>${usd(bg.month_spent)} / ${usd(bg.month_usd)} · ${pct.toFixed(0)}%</b></div>
         <div style="height:8px;background:var(--line);border-radius:4px;margin-top:8px;overflow:hidden"><div style="height:8px;width:${pct}%;background:${pct >= 90 ? "var(--crit)" : pct >= 70 ? "var(--warn, var(--series-4))" : "var(--series-1)"}"></div></div>
         <div class="ts" style="margin-top:6px;color:var(--dim)">${pct >= 90 ? "⚠️ Gần chạm ngân sách. Quay về OpenAI: model-profile use openai" : "Đặt ngân sách trong room.env: BUDGET_USD_MONTH"}. Hóa đơn thật: Claude Console.</div></div>`
      : `<div class="card" style="padding:10px 14px;color:var(--dim);font-size:13px">Chưa đặt ngân sách tháng. Thêm <code>BUDGET_USD_MONTH="30"</code> vào <code>.agents/room.env</code> để hiện thanh ngân sách cho Claude API (tháng này đã tiêu ${usd(bg.month_spent)}).</div>`;
    const cacheAll = t.cache_hit;
    body.innerHTML = `${meter}
      <div class="tiles">${tile(agent === "all" ? "Tổng ước tính" : "Ước tính · " + ({ planner: "Planner", dev: "Dev", techlead: "Tech Lead", rest: "Manager, khác" })[agent], usd(t.est), `${fmtNum(t.calls)} lượt gọi AI`)}${tile("Claude API", usd(apiEst), `hôm nay ${usd(bg.today_api)}`)}
        ${tile("TB mỗi task (API)", d.avg_task_api ? usd(d.avg_task_api) : "—", "ước tính theo giá niêm yết")}${tile("Cache hit", cacheAll + "%", "token đọc từ cache / tổng input")}
        ${tile("Token vào", fmtNum(t.input + t.cache_read + t.cache_write), `ra ${fmtNum(t.output)}`)}${tile("Chưa có giá", fmtNum(t.unpriced), "lượt gọi model ngoài bảng giá", t.unpriced ? "bad" : "")}</div>
      <div class="vgrid">
        ${card("agent", "Theo agent", "Tiền ước tính của từng vai trong khoảng đã chọn", false)}${card("chan", "Theo kênh thanh toán", "Claude API key tính tiền theo token; các kênh khác để so sánh", false)}
        ${card("day", "Theo ngày", "Cột chồng theo agent (Manager và khác gộp chung)", true)}
        ${card("model", "Theo model", "Xếp theo tiền, kèm cache hit và thời gian trung bình mỗi lượt", true)}
        ${card("task", "Theo task", "Gộp Planner, Dev, Tech Lead cho từng task: biết task nào đắt", true)}
        ${card("top", "12 lượt gọi đắt nhất", "Thường là lượt đọc lại nhiều file hoặc cache không ăn", true)}
      </div>
      <p class="muted" style="font-size:12px">${d.notes.map(esc).join(" · ")} Chưa gán task: ${usd(d.unattributed)}. Cập nhật ${esc(d.now.slice(11))}.</p>`;
    wireTips(root);
    const ag = d.agents;
    hbars($("#b-agent"), ag.map((a) => ({ label: a.label, value: a.est, text: `${usd(a.est)} · ${a.calls} lượt`, color: AGENT_COLOR[a.key] || SLOT[3],
      tip: { title: a.label, rows: [{ label: "ước tính", value: usd(a.est), color: AGENT_COLOR[a.key] }, { label: "lượt gọi", value: String(a.calls) }, { label: "cache hit", value: a.cache_hit + "%" }, { label: "TB mỗi lượt", value: a.avg_sec ? fmtDur(a.avg_sec) : "—" }] } })), { labelW: 130, aria: "chi phí theo agent" });
    tables.agent = table(["Agent", "Lượt", "Input", "Cache đọc", "Output", "Ước tính", "Cache hit"], ag.map((a) => [a.label, a.calls, fmtNum(a.input), fmtNum(a.cache_read), fmtNum(a.output), usd(a.est), a.cache_hit + "%"]));
    hbars($("#b-chan"), d.channels.map((c) => ({ label: CH_NAME[c.key] || c.key, value: c.est, text: `${usd(c.est)} · ${c.calls} lượt`, color: SLOT[0] })), { labelW: 170, aria: "chi phí theo kênh" });
    tables.chan = table(["Kênh", "Lượt", "Ước tính"], d.channels.map((c) => [CH_NAME[c.key] || c.key, c.calls, usd(c.est)]));
    const grp = ["planner", "dev", "techlead", "rest"], gname = { planner: "Planner", dev: "Dev", techlead: "Tech Lead", rest: "Manager, khác" };
    const val = (day, g) => g === "rest" ? ["manager", "other"].reduce((a, k) => a + ((d.per_day_agent[day] || {})[k] || 0), 0) : (d.per_day_agent[day] || {})[g] || 0;
    const ser = grp.map((g, i) => ({ key: g, label: gname[g], color: SLOT[i], values: d.days.map((day) => val(day, g)) }));
    columns($("#b-day"), d.days.map((x) => ({ label: x.slice(5).replace("-", "/"), title: x })), ser, { yFmt: usd, height: 240, aria: "chi phí mỗi ngày theo agent",
      tipFor: (i) => ({ title: d.days[i], rows: ser.map((s) => ({ label: s.label, value: usd(s.values[i]), color: s.color })).concat([{ label: "tổng", value: usd(ser.reduce((a, s) => a + s.values[i], 0)) }]) }) });
    $("#b-day").insertAdjacentHTML("afterbegin", legend(ser.map((s) => ({ label: s.label, color: s.color }))));
    tables.day = table(["Ngày", ...ser.map((s) => s.label), "Tổng"], d.days.map((day, i) => [day, ...ser.map((s) => usd(s.values[i])), usd(ser.reduce((a, s) => a + s.values[i], 0))]));
    hbars($("#b-model"), d.models.filter((m) => m.est > 0).map((m) => ({ label: m.key, value: m.est, text: `${usd(m.est)} · ${m.calls} lượt`, color: SLOT[0],
      tip: { title: m.key, rows: [{ label: "ước tính", value: usd(m.est) }, { label: "cache hit", value: m.cache_hit + "%" }, { label: "TB mỗi lượt", value: m.avg_sec ? fmtDur(m.avg_sec) : "—" }] } })), { labelW: 210, aria: "chi phí theo model" });
    tables.model = table(["Model", "Kênh", "Lượt", "Input", "Cache đọc", "Cache ghi", "Output", "Ước tính", "Cache hit", "TB/lượt", "Ghi chú"],
      d.models.map((m) => [m.key, CH_NAME[m.channel] || m.channel, m.calls, fmtNum(m.input), fmtNum(m.cache_read), fmtNum(m.cache_write), fmtNum(m.output), usd(m.est), m.cache_hit + "%", m.avg_sec ? fmtDur(m.avg_sec) : "—", m.unpriced ? "chưa có giá" : ""]));
    const tk = d.tasks.slice(-14);
    hstack($("#b-task"), tk.map((x) => { const parts = grp.map((g, i) => ({ key: g, label: gname[g], color: SLOT[i], value: g === "rest" ? ["manager", "other"].reduce((a, k) => a + (x.by_agent[k] || 0), 0) : x.by_agent[g] || 0 }));
      return { label: x.id, parts, total: x.total, tip: { title: `${x.id} · ${x.calls} lượt`, rows: parts.filter((p) => p.value > 0).map((p) => ({ label: p.label, value: usd(p.value), color: p.color })).concat([{ label: "tổng", value: usd(x.total) }]) } }; }), { aria: "chi phí theo task" });
    $("#b-task").insertAdjacentHTML("afterbegin", legend(grp.map((g, i) => ({ label: gname[g], color: SLOT[i] }))));
    tables.task = table(["Task", "Bắt đầu", "Lượt", "Planner", "Dev", "Tech Lead", "Tổng"], d.tasks.map((x) => [x.id, x.first, x.calls, usd(x.by_agent.planner), usd(x.by_agent.dev), usd(x.by_agent.techlead), usd(x.total)]));
    tables.top = table(["Lúc", "Agent", "Task", "Model", "Input", "Cache đọc", "Output", "Thời gian", "Ước tính"], d.top_calls.map((x) => [x.when, AGENT_NAME[x.agent] || x.agent, x.task || "—", x.model, fmtNum(x.input), fmtNum(x.cache_read), fmtNum(x.output), x.sec ? fmtDur(x.sec) : "—", usd(x.est)]));
    $("#b-top").innerHTML = tables.top;
    for (const id of Object.keys(tables)) $(`#t-${id}`).innerHTML = tables[id];
    $$("[data-tbl]", body).forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.tbl, on = tbl.has(id) ? (tbl.delete(id), false) : (tbl.add(id), true);
      $(`#b-${id}`).hidden = on; $(`#t-${id}`).hidden = !on; b.classList.toggle("on", on); sessionStorage.setItem("co:tbl", JSON.stringify([...tbl]));
    }));
    $$("[data-tbl]", body).forEach((b) => b.classList.toggle("on", tbl.has(b.dataset.tbl)));
    main.scrollTop = y;
  };
  const load = async () => {
    if (!alive) return;
    try {
      const r = await fetch(`${base}/cost?range=${range}&agent=${agent}`, { headers: { "x-kit": "1" }, cache: "no-store" });
      const d = await r.json(); if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
      if (!alive) return;
      if (!data || data.hash !== d.hash || data.range !== d.range || data.agent !== d.agent) { data = d; draw(); } else data = d;
      $("#costat").textContent = `cập nhật ${d.now.slice(11)}`; $("#costat").classList.remove("warn");
    } catch (e) { const el = $("#costat"); if (el) { el.textContent = "lỗi: " + e.message; el.classList.add("warn"); } }
    if (alive) timer = setTimeout(load, 20000);
  };
  $("#coagents").addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); if (!b || b.dataset.a === agent) return; agent = b.dataset.a; sessionStorage.setItem("co:agent", agent); data = null; setFilters(); clearTimeout(timer); load(); });
  $("#cofilters").addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (!b || b.dataset.r === range) return; range = b.dataset.r; sessionStorage.setItem("co:range", range); data = null; setFilters(); clearTimeout(timer); load(); });
  let rt; const onResize = () => { clearTimeout(rt); rt = setTimeout(() => data && draw(), 200); };
  window.addEventListener("resize", onResize); S.cleanup.push(() => window.removeEventListener("resize", onResize));
  load();
}

// ---------- context: read-only folders the agents can look at (GET/POST /api/p/<p>/context). Edits stay local until "Lưu". ----------
async function contextView(main, name) {
  const base = `/api/p/${encodeURIComponent(name)}/context`;
  main.innerHTML = `<div class="page" id="ctxpage" style="max-width:1240px"><div class="page-head"><h1>Context</h1><span class="badge">${esc(name)}</span></div>
    <div class="notice">Các thư mục này chỉ để đọc: agent không sửa tệp ở đó.</div>
    <div class="ctx-tools"><button class="btn" id="ctx-add">＋ Thêm thư mục</button><button class="btn" id="ctx-addsub">＋ Thêm tất cả repo con</button></div>
    <div id="ctxpanel" hidden></div>
    <div id="ctxbody"><div class="empty">đang tải…</div></div>
    <div class="ctx-bar"><button class="btn primary" id="ctx-save">Lưu</button><span class="dim" style="font-size:12px">Áp dụng từ lần gọi agent kế tiếp</span></div></div>`;
  let items = [];
  const row = (it) => {
    const p = esc(it.path);
    const head = `<td><b>${esc(it.name)}</b><br><code>${p}</code></td>`;
    const tail = `<td><input type="text" class="ctx-desc" data-path="${p}" value="${esc(it.description || "")}" placeholder="Mô tả ngắn cho agent"></td><td><button class="btn small ctx-del" data-path="${p}">Gỡ</button></td>`;
    if (it.isNew) return `<tr class="ctx-newrow" data-path="${p}">${head}<td colspan="4"><span class="badge">mới, chưa lưu</span></td>${tail}</tr>`;
    if (it.missing) return `<tr class="ctx-missing" data-path="${p}">${head}<td colspan="4"><span class="badge bad">thư mục không còn tồn tại</span></td>${tail}</tr>`;
    const git = !it.git ? `<span class="dim">không phải git</span>` : it.dirty > 0 ? `<span class="chip warn">${esc(it.dirty)} file đang sửa dở</span>` : `<span class="badge ok">sạch</span>`;
    const docs = [...(it.docs || []).map((d) => `<span class="badge">${esc(d)}</span>`), ...(it.graph ? [`<span class="badge">graphify</span>`] : [])];
    return `<tr data-path="${p}">${head}<td>${it.branch ? esc(it.branch) : "—"}</td><td>${git}</td><td>${it.last ? esc(it.last) : "—"}</td><td>${docs.length ? docs.join(" ") : "—"}</td>${tail}</tr>`;
  };
  const draw = () => {
    const box = $("#ctxbody");
    if (!items.length) { box.innerHTML = `<div class="empty">Chưa có thư mục context nào</div>`; return; }
    box.innerHTML = `<div class="card" style="padding:0;overflow-x:auto"><table id="ctxtable"><thead><tr><th>Thư mục</th><th>Nhánh</th><th>Git</th><th>Commit cuối</th><th>Tài liệu</th><th>Mô tả</th><th></th></tr></thead><tbody>${items.map(row).join("")}</tbody></table></div>`;
    $$("input.ctx-desc", box).forEach((inp) => inp.addEventListener("input", () => { const it = items.find((x) => x.path === inp.dataset.path); if (it) it.description = inp.value; }));
    $$("button.ctx-del", box).forEach((b) => b.addEventListener("click", () => { items = items.filter((x) => x.path !== b.dataset.path); draw(); }));
  };
  const load = async () => { items = (await api(base)).items || []; draw(); };
  const norm = (p) => String(p || "").trim().replace(/\/+$/, "");
  const baseName = (p) => { const n = norm(p); return n.slice(n.lastIndexOf("/") + 1) || n; };
  const has = (p) => items.some((x) => norm(x.path) === norm(p));
  const panel = $("#ctxpanel");
  const closePanel = () => { panel.hidden = true; panel.innerHTML = ""; };
  const showErr = (msg) => { const el = $("#ctx-err"); if (el) { el.className = msg ? "notice bad" : ""; el.textContent = msg || ""; } };
  const openPanel = (mode) => {
    const sub = mode === "sub";
    panel.hidden = false;
    panel.innerHTML = `<div class="ctx-form"><input type="text" id="ctx-path" placeholder="${sub ? "Thư mục cha, vd ~/projects" : "Đường dẫn tuyệt đối hoặc bắt đầu bằng ~"}" autocomplete="off"><button class="btn primary" id="${sub ? "ctx-find" : "ctx-ok"}">${sub ? "Tìm repo con" : "Kiểm tra và thêm"}</button><button class="btn" id="ctx-cancel">Hủy</button></div><div id="ctx-err"></div><div id="ctx-result"></div>`;
    const inp = $("#ctx-path"); inp.focus();
    $("#ctx-cancel").addEventListener("click", closePanel);
    const go = $(sub ? "#ctx-find" : "#ctx-ok");
    const run = sub ? findSubs : addOne;
    go.addEventListener("click", () => run(go));
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(go); } });
  };
  const addOne = async (btn) => {
    const p = $("#ctx-path").value.trim(); showErr("");
    if (!p) { showErr("Hãy nhập đường dẫn thư mục"); return; }
    if (has(p)) { showErr("Thư mục này đã có trong danh sách"); return; }
    btn.disabled = true;
    try {
      const r = await api(`${base}/check?path=${encodeURIComponent(p)}`);
      const path = norm(r.path || p);
      if (has(path)) { showErr("Thư mục này đã có trong danh sách"); return; }
      items.push({ path, name: baseName(path), description: "", isNew: true });
      draw(); closePanel(); toast("Đã thêm vào bảng. Bấm Lưu để áp dụng");
    } catch (e) { showErr(e.message); } finally { btn.disabled = false; }
  };
  const findSubs = async (btn) => {
    const p = $("#ctx-path").value.trim(); showErr(""); $("#ctx-result").innerHTML = "";
    if (!p) { showErr("Hãy nhập thư mục cha"); return; }
    btn.disabled = true;
    try {
      const r = await api(`${base}/subrepos?path=${encodeURIComponent(p)}`);
      const dirs = r.dirs || [], box = $("#ctx-result");
      if (!dirs.length) { box.innerHTML = `<p class="dim" style="margin:8px 0 0">Không có repo con nào</p>`; return; }
      box.innerHTML = `<div class="ctx-subs">${dirs.map((d) => { const off = has(d.path); return `<label class="${off ? "off" : ""}"><input type="checkbox" class="ctx-sub" data-path="${esc(d.path)}" ${off ? "disabled" : ""}><span><b>${esc(d.name)}</b> <code>${esc(d.path)}</code>${off ? ` <span class="dim">đã có</span>` : ""}</span></label>`; }).join("")}</div>
        <div class="ctx-form" style="margin-top:10px"><button class="btn primary" id="ctx-ok" disabled>Thêm các mục đã chọn</button></div>`;
      const ok = $("#ctx-ok"), boxes = $$("input.ctx-sub", box);
      boxes.forEach((c) => c.addEventListener("change", () => { ok.disabled = !boxes.some((x) => x.checked); }));
      ok.addEventListener("click", () => {
        let n = 0;
        for (const c of boxes) if (c.checked && !c.disabled && !has(c.dataset.path)) { const path = norm(c.dataset.path); items.push({ path, name: baseName(path), description: "", isNew: true }); n++; }
        if (!n) return;
        draw(); closePanel(); toast(`Đã thêm ${n} thư mục vào bảng. Bấm Lưu để áp dụng`);
      });
    } catch (e) { showErr(e.message); } finally { btn.disabled = false; }
  };
  $("#ctx-add").addEventListener("click", () => openPanel("one"));
  $("#ctx-addsub").addEventListener("click", () => openPanel("sub"));
  $("#ctx-save").addEventListener("click", async () => {
    const btn = $("#ctx-save"); btn.disabled = true;
    try {
      await api(base, { method: "POST", body: { items: items.map((x) => ({ path: x.path, description: x.description || "" })) } });
      toast("Đã lưu. Áp dụng từ lần gọi agent kế tiếp"); await load();
    } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
  });
  try { await load(); } catch (e) { $("#ctxbody").innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; }
}

// ---------- all-projects cost page (#/cost): GET /api/cost merges the cost of every project; filters like the per-project Chi phí page plus a project filter. Polls every 20 s. ----------
async function allCostView(main) {
  const RANGES = ["24h", "7d", "30d", "all"], AGENTS = ["all", "planner", "dev", "techlead", "rest"];
  const saved = (k, ok, d) => { const v = sessionStorage.getItem(k); return ok.includes(v) ? v : d; };
  const readProj = () => { try { const a = JSON.parse(sessionStorage.getItem("coall:proj") || "[]"); return Array.isArray(a) ? a.filter((n) => S.projects.some((p) => p.name === n)) : []; } catch { return []; } };
  let range = saved("coall:range", RANGES, "7d"), agent = saved("coall:agent", AGENTS, "all"), proj = readProj(), data = null, alive = true, seq = 0, sig = "";
  let tbl = new Set(); try { tbl = new Set(JSON.parse(sessionStorage.getItem("coall:tbl") || "[]")); } catch { /* ignore */ }
  let timer = null; S.cleanup.push(() => { alive = false; clearTimeout(timer); });
  main.innerHTML = `<div class="page" id="acp" style="max-width:1240px"><div class="page-head"><h1>Chi phí tất cả project</h1><span class="grow"></span><span class="chip" id="acstat">đang tải…</span></div>
    <div class="filters" id="acranges">${[["24h", "24 giờ"], ["7d", "7 ngày"], ["30d", "30 ngày"], ["all", "Tất cả"]].map(([k, v]) => `<button data-r="${k}">${v}</button>`).join("")}</div>
    <div class="filters" id="acagents"><span class="dim" style="align-self:center;font-size:12px;margin-right:4px">Agent</span>${[["all", "Tất cả"], ["planner", "📝 Planner"], ["dev", "⌨️ Dev"], ["techlead", "🛠 Tech Lead"], ["rest", "🧭 Manager, khác"]].map(([k, v]) => `<button data-a="${k}">${v}</button>`).join("")}</div>
    <div class="filters" id="acprojs"></div>
    <div id="acbody" class="anbody"></div></div>`;
  const root = $("#acp"); wireTips(root); const body = $("#acbody"), projBox = $("#acprojs");
  const setFilters = () => {
    $$("[data-r]", root).forEach((b) => b.classList.toggle("on", b.dataset.r === range));
    $$("[data-a]", root).forEach((b) => b.classList.toggle("on", b.dataset.a === agent));
    projBox.innerHTML = `<span class="dim" style="align-self:center;font-size:12px;margin-right:4px">Project</span><button data-pall="1" class="${proj.length ? "" : "on"}">Tất cả</button>`
      + S.projects.map((p) => `<button data-p="${esc(p.name)}" class="${proj.includes(p.name) ? "on" : ""}">${esc(p.name)}</button>`).join("");
  }; setFilters();
  const gname = { planner: "Planner", dev: "Dev", techlead: "Tech Lead", rest: "Manager, khác" };
  const tile = (l, v, sub, cls = "") => `<div class="card tile ${cls}"><span class="tl">${esc(l)}</span><b>${esc(v)}</b>${sub ? `<span class="ts">${esc(sub)}</span>` : ""}</div>`;
  const card = (id, title, sub, wide) => `<section class="vcard ${wide ? "wide" : ""}"><header><div><h3>${esc(title)}</h3><p>${esc(sub)}</p></div><button class="btn small" data-tbl="${id}" title="Xem bảng số liệu">⊞ bảng</button></header>
    <div class="cbody" id="b-${id}" ${tbl.has(id) ? "hidden" : ""}></div><div class="ctable" id="t-${id}" ${tbl.has(id) ? "" : "hidden"}></div></section>`;
  const draw = () => {
    const d = data, t = d.totals, y = main.scrollTop, tables = {};
    const apiCh = d.channels.find((c) => c.key === "anthropic"), apiEst = apiCh ? apiCh.est : 0;
    const okProj = d.projects.filter((p) => !p.error), bad = d.projects.filter((p) => p.error);
    body.innerHTML = `<div class="tiles">${tile(agent === "all" ? "Tổng ước tính" : "Ước tính · " + gname[agent], usd(t.est), `${fmtNum(t.calls)} lượt gọi AI`)}${tile("Claude API", usd(apiEst), "tính theo Claude API key")}
        ${tile("Token vào", fmtNum(t.input + t.cache_read + t.cache_write), `ra ${fmtNum(t.output)}`)}${tile("Cache hit", t.cache_hit + "%", "token đọc từ cache / tổng input")}
        ${tile("Số project", String(okProj.length), bad.length ? `${bad.length} project lỗi` : `tổng ${d.projects.length}`)}${tile("Chưa có giá", fmtNum(t.unpriced), "lượt gọi model ngoài bảng giá", t.unpriced ? "bad" : "")}</div>
      <div class="vgrid">
        ${card("proj", "Theo project", "Tiền ước tính của từng project trong khoảng đã chọn", false)}${card("agent", "Theo agent", "Tổng của từng vai trên các project đã chọn", false)}
        ${card("chan", "Theo kênh thanh toán", "Claude API key tính tiền theo token; các kênh khác để so sánh", false)}${card("day", "Theo ngày", "Cột chồng theo agent (Manager và khác gộp chung)", true)}
        ${card("model", "Theo model", "Xếp theo tiền, kèm cache hit", true)}
      </div>
      <p class="muted" style="font-size:12px">${bad.length ? `Không đọc được: ${bad.map((p) => `${esc(p.name)} (${esc(p.error)})`).join("; ")}. ` : ""}${d.notes.map(esc).join(" · ")} Cập nhật ${esc(String(d.now).slice(11, 19))}.</p>`;
    wireTips(root);
    hbars($("#b-proj"), okProj.filter((p) => p.est > 0 || p.calls > 0).map((p) => ({ label: p.name, value: p.est, text: `${usd(p.est)} · ${p.calls} lượt`, color: SLOT[0],
      tip: { title: p.name, rows: [{ label: "ước tính", value: usd(p.est), color: SLOT[0] }, { label: "lượt gọi", value: String(p.calls) }] } })), { labelW: 130, aria: "chi phí theo project" });
    tables.proj = table(["Project", "Lượt", "Ước tính", "Ghi chú"], d.projects.map((p) => [p.name, p.calls, usd(p.est), p.error || ""]));
    hbars($("#b-agent"), d.agents.map((a) => ({ label: a.label, value: a.est, text: `${usd(a.est)} · ${a.calls} lượt`, color: AGENT_COLOR[a.key] || SLOT[3],
      tip: { title: a.label, rows: [{ label: "ước tính", value: usd(a.est), color: AGENT_COLOR[a.key] }, { label: "lượt gọi", value: String(a.calls) }, { label: "cache hit", value: a.cache_hit + "%" }] } })), { labelW: 110, aria: "chi phí theo agent" });
    tables.agent = table(["Agent", "Lượt", "Input", "Cache đọc", "Output", "Ước tính", "Cache hit"], d.agents.map((a) => [a.label, a.calls, fmtNum(a.input), fmtNum(a.cache_read), fmtNum(a.output), usd(a.est), a.cache_hit + "%"]));
    hbars($("#b-chan"), d.channels.map((c) => ({ label: CH_NAME[c.key] || c.key, value: c.est, text: `${usd(c.est)} · ${c.calls} lượt`, color: SLOT[0] })), { labelW: 170, aria: "chi phí theo kênh" });
    tables.chan = table(["Kênh", "Lượt", "Ước tính"], d.channels.map((c) => [CH_NAME[c.key] || c.key, c.calls, usd(c.est)]));
    const grp = ["planner", "dev", "techlead", "rest"];
    const val = (day, g) => g === "rest" ? ["manager", "other"].reduce((a, k) => a + ((d.per_day_agent[day] || {})[k] || 0), 0) : (d.per_day_agent[day] || {})[g] || 0;
    const ser = grp.map((g, i) => ({ key: g, label: gname[g], color: SLOT[i], values: d.days.map((day) => val(day, g)) }));
    columns($("#b-day"), d.days.map((x) => ({ label: x.slice(5).replace("-", "/"), title: x })), ser, { yFmt: usd, height: 240, aria: "chi phí mỗi ngày theo agent",
      tipFor: (i) => ({ title: d.days[i], rows: ser.map((s) => ({ label: s.label, value: usd(s.values[i]), color: s.color })).concat([{ label: "tổng", value: usd(ser.reduce((a, s) => a + s.values[i], 0)) }]) }) });
    if (d.days.length) $("#b-day").insertAdjacentHTML("afterbegin", legend(ser.map((s) => ({ label: s.label, color: s.color }))));
    tables.day = table(["Ngày", ...ser.map((s) => s.label), "Tổng"], d.days.map((day, i) => [day, ...ser.map((s) => usd(s.values[i])), usd(ser.reduce((a, s) => a + s.values[i], 0))]));
    hbars($("#b-model"), d.models.filter((m) => m.est > 0).map((m) => ({ label: m.key, value: m.est, text: `${usd(m.est)} · ${m.calls} lượt`, color: SLOT[0],
      tip: { title: m.key, rows: [{ label: "ước tính", value: usd(m.est) }, { label: "cache hit", value: m.cache_hit + "%" }] } })), { labelW: 210, aria: "chi phí theo model" });
    tables.model = table(["Model", "Kênh", "Lượt", "Input", "Cache đọc", "Cache ghi", "Output", "Ước tính", "Cache hit", "Ghi chú"],
      d.models.map((m) => [m.key, CH_NAME[m.channel] || m.channel, m.calls, fmtNum(m.input), fmtNum(m.cache_read), fmtNum(m.cache_write), fmtNum(m.output), usd(m.est), m.cache_hit + "%", m.unpriced ? "chưa có giá" : ""]));
    for (const id of Object.keys(tables)) $(`#t-${id}`).innerHTML = tables[id];
    $$("[data-tbl]", body).forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.tbl, on = tbl.has(id) ? (tbl.delete(id), false) : (tbl.add(id), true);
      $(`#b-${id}`).hidden = on; $(`#t-${id}`).hidden = !on; b.classList.toggle("on", on); sessionStorage.setItem("coall:tbl", JSON.stringify([...tbl]));
    }));
    $$("[data-tbl]", body).forEach((b) => b.classList.toggle("on", tbl.has(b.dataset.tbl)));
    main.scrollTop = y;
  };
  const load = async () => {
    if (!alive) return;
    const me = ++seq; clearTimeout(timer);
    try {
      const qs = `range=${range}&agent=${agent}` + proj.map((n) => `&project=${encodeURIComponent(n)}`).join("");
      const d = await api(`/api/cost?${qs}`);
      if (!alive || me !== seq) return;
      const s = JSON.stringify({ ...d, now: 0 });   // the 20 s refresh redraws only when the numbers changed
      if (!data || s !== sig) { data = d; sig = s; draw(); } else data = d;
      $("#acstat").textContent = `cập nhật ${String(d.now).slice(11, 19)}`; $("#acstat").classList.remove("warn");
    } catch (e) { if (!alive || me !== seq) return; const el = $("#acstat"); if (el) { el.textContent = "lỗi: " + e.message; el.classList.add("warn"); } }
    if (alive && me === seq) timer = setTimeout(load, 20000);
  };
  const reload = () => { data = null; sig = ""; setFilters(); load(); };
  $("#acagents").addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); if (!b || b.dataset.a === agent) return; agent = b.dataset.a; sessionStorage.setItem("coall:agent", agent); reload(); });
  $("#acranges").addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (!b || b.dataset.r === range) return; range = b.dataset.r; sessionStorage.setItem("coall:range", range); reload(); });
  projBox.addEventListener("click", (e) => {
    const b = e.target.closest("[data-p],[data-pall]"); if (!b) return;
    if (b.dataset.pall) { if (!proj.length) return; proj = []; }
    else proj = proj.includes(b.dataset.p) ? proj.filter((n) => n !== b.dataset.p) : [...proj, b.dataset.p];
    sessionStorage.setItem("coall:proj", JSON.stringify(proj)); reload();
  });
  let rt; const onResize = () => { clearTimeout(rt); rt = setTimeout(() => alive && data && draw(), 200); };
  window.addEventListener("resize", onResize); S.cleanup.push(() => { clearTimeout(rt); window.removeEventListener("resize", onResize); });
  load();
}

// ---------- boot ----------
(async () => {
  try { S.meta = await api("/api/meta"); } catch (e) { $("#main").innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  await render();
  const gs = new EventSource("/api/events");   // project list: who runs, who is working, pushed
  gs.onopen = () => setLive(true); gs.onerror = () => setLive(false);
  let busy = false; gs.addEventListener("projects", async () => { if (busy) return; busy = true; try { await loadProjects(); S.meta = await api("/api/meta"); renderSide(); } catch { /* offline */ } finally { busy = false; } });
})();
