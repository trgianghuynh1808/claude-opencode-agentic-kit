// Agent Rooms dashboard: vanilla JS, no build. Every string that comes from a room (titles, logs, files) goes through esc().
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

// ---------- state ----------
const S = { projects: [], def: null, meta: null, timers: [], cleanup: [] };
const repeat = (fn, ms) => { const id = setInterval(() => { if (!document.hidden) fn().catch(() => {}); }, ms); S.timers.push(id); return id; };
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
  const name = cur(); const r = route(); const page = r[0] === "p" ? (r[2] === "t" ? "tickets" : r[2] || "tickets") : r[0] === "new" ? "new" : "";
  const projs = S.projects.map((p) => `
    <div class="proj ${p.name === name ? "active" : ""}" data-go="p/${encodeURIComponent(p.name)}/tickets" title="${esc(p.path)}">
      <span class="dot ${p.running ? (p.auto_mode ? "work" : "run") : "stop"}" title="${p.running ? (p.auto_mode ? "đang chạy, tự động" : "phòng chạy, tạm dừng") : "phòng đang dừng"}"></span>
      <div class="nm"><b>${esc(p.name)}</b><small>${p.current ? esc(p.current.id + " · " + (STATE_VI[p.current.state] || p.current.state)) : esc(p.phase || "rảnh")}</small></div>
      <button class="star ${p.default ? "on" : ""}" data-star="${esc(p.name)}" title="${p.default ? "Project mặc định" : "Đặt làm mặc định"}">${p.default ? "★" : "☆"}</button>
    </div>`).join("") || `<div class="empty" style="padding:20px">Chưa có project nào</div>`;
  const nav = name ? `
    <div class="sec-title">${esc(name)}</div>
    <div class="nav">
      <a href="#/p/${encodeURIComponent(name)}/tickets" class="${page === "tickets" ? "active" : ""}">🎫 Tickets</a>
      <a href="#/p/${encodeURIComponent(name)}/config" class="${page === "config" ? "active" : ""}">⚙️ Config &amp; Upgrade</a>
      <a href="#/p/${encodeURIComponent(name)}/memory" class="${page === "memory" ? "active" : ""}">🧠 Memory của Claude</a>
    </div>` : "";
  const m = S.meta;
  $("#side").innerHTML = `
    <div class="brand"><div class="logo">&gt;_</div><div>Agent Rooms<br><small style="color:var(--dim);font-weight:400">dashboard</small></div></div>
    <div class="sec-title">Projects</div>${projs}
    <button class="btn block ${page === "new" ? "primary" : ""}" data-go="new">＋ Tạo project</button>
    ${nav}
    <div class="side-foot">${m ? `kit <code>${esc(m.kit_version)}</code><br>bridge Telegram: ${m.bridge_running ? "🟢 chạy" : "⚪ tắt"}` : ""}</div>`;
}
document.addEventListener("click", async (e) => {
  const cl = e.target.closest(".clamp"); if (cl) cl.classList.toggle("open");
  const star = e.target.closest("[data-star]");
  if (star) { e.stopPropagation(); try { await api("/api/default", { method: "POST", body: { name: star.dataset.star } }); await loadProjects(); renderSide(); toast(`★ ${star.dataset.star} là project mặc định`); } catch (x) { toast(x.message, true); } return; }
  const g = e.target.closest("[data-go]"); if (g) go(g.dataset.go);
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
  if (r[0] === "p" && r[1]) {
    if (r[2] === "t" && r[3]) return ticketView(main, r[1], r[3]);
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

function ticketCard(t, name) {
  const st = stageStatuses(t);
  const stepTxt = t.steps_total ? `${t.steps_done}/${t.steps_total} bước` : "";
  return `<div class="card ticket" data-go="p/${encodeURIComponent(name)}/t/${t.id}">
    <div class="top"><span class="id">${t.id}</span><div class="title">${esc(t.title)}</div>${badge(t.state)}</div>
    <div class="stages">${["plan", "code", "verify", "merge"].map((k, i) => `<div class="stage ${st[i]}"><div class="n">${stIcon[st[i]]} ${STAGE_LABEL[k]}</div><div class="d">${k === "code" && stepTxt ? esc(stepTxt) : k === "verify" && t.verify ? esc("VERIFY " + t.verify) : ""}</div></div>`).join("")}</div>
    <div class="prow"><div class="progress ${pClass(t)}"><i style="width:${t.percent}%"></i></div><span class="pct">${t.percent}%</span></div>
    <div class="chips">${t.epic ? `<span class="chip">epic ${esc(t.epic)}</span>` : ""}${t.after.length ? `<span class="chip ${t.held ? "warn" : ""}">${t.held ? "🔒 chờ " : "sau "}${esc(t.after.join(", "))}</span>` : ""}${t.duration ? `<span class="chip">⏱ ${esc(t.duration)}</span>` : ""}${t.started ? `<span class="chip">bắt đầu ${esc(hhmm(t.started))}</span>` : ""}</div>
  </div>`;
}

async function ticketsView(main, name) {
  let filter = sessionStorage.getItem("tfilter") || "active"; let last = "";
  const draw = async () => {
    const b = await api(`/api/p/${encodeURIComponent(name)}/board`);
    const sig = JSON.stringify(b) + filter; if (sig === last) return; last = sig;
    const ts = [...b.tasks].reverse();
    const open = ts.filter((t) => !t.done), waiting = open.filter((t) => t.waiting_user || t.held), finished = ts.filter((t) => t.done);
    const shown = filter === "all" ? ts : filter === "done" ? finished : open;
    const y = main.scrollTop;
    main.innerHTML = `<div class="page">
      <div class="page-head"><h1>${esc(b.project)}</h1>
        <span class="badge ${b.running ? "ok" : ""}">${b.running ? "● phòng đang chạy" : "○ phòng đang dừng"}</span>
        <span class="badge ${b.auto_mode ? "ok" : ""}">${b.auto_mode ? "tự động BẬT" : "tự động tắt"}</span>
        <span class="badge">${esc(b.phase)}</span>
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
  repeat(draw, 4000);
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
  return { title: (t) => { $(".ttl", host).textContent = t; }, set(text, reset) { raw = text; const keep = pre.scrollTop; pre.innerHTML = ansi(text); if (reset || follow) pre.scrollTop = pre.scrollHeight; else pre.scrollTop = keep; }, follow(v) { follow = v; $("[data-t=follow]", host).classList.toggle("on", v); } };
}

async function ticketView(main, name, tid) {
  const base = `/api/p/${encodeURIComponent(name)}`;
  let sel = sessionStorage.getItem(`agent:${tid}`) || null, etag = "", lastSig = "", d = null;
  main.innerHTML = `<div class="detail"><div class="crumb"><a href="#/p/${encodeURIComponent(name)}/tickets">← ${esc(name)}</a> / ${esc(tid)}</div><div id="dh"></div>
    <div class="dgrid"><div class="dleft" id="dl"></div><div class="term" id="tm"></div></div></div>`;
  const term = terminal($("#tm"));
  const drawHead = () => {
    const t = d.ticket;
    $("#dh").innerHTML = `<div class="card"><div class="top" style="display:flex;gap:10px;align-items:flex-start"><span class="id mono" style="color:var(--brand);font-weight:700;font-size:16px">${t.id}</span>
      <div style="flex:1;min-width:0"><b class="clamp" title="bấm để xem hết">${esc(t.title)}</b>${t.epic ? `<div class="chips"><span class="chip">epic ${esc(t.epic)}</span>${t.after.length ? `<span class="chip ${t.held ? "warn" : ""}">${t.held ? "🔒 chờ " : "sau "}${esc(t.after.join(", "))}</span>` : ""}</div>` : ""}</div>${badge(t.state)}</div>
      <div class="stages">${d.pipeline.map((p) => `<div class="stage ${p.status}"><div class="n">${stIcon[p.status]} ${esc(p.label)}</div><div class="d">${esc([p.who, p.duration, p.detail].filter(Boolean).join(" · "))}</div></div>`).join("")}</div>
      <div class="prow"><div class="progress ${pClass(t)}"><i style="width:${t.percent}%"></i></div><span class="pct">${t.percent}%</span></div>
      <div class="chips"><span class="chip">${t.steps_done}/${t.steps_total} bước</span>${d.usage.calls ? `<span class="chip">${d.usage.calls} lượt Tech Lead · ${d.usage.input.toLocaleString()} in / ${d.usage.output.toLocaleString()} out</span>` : ""}${t.duration ? `<span class="chip">⏱ ${esc(t.duration)}</span>` : ""}${d.commits.length ? `<span class="chip">${d.commits.length} commit</span>` : ""}</div></div>`;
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
    const first = !d; d = nd; const y = $("#dl") ? $("#dl").scrollTop : 0; drawHead(); drawLeft(); if ($("#dl")) $("#dl").scrollTop = y; if (first) await pullLog(true);
  };
  const pullLog = async (reset = false) => {
    if (!sel || !d) return;
    const a = d.agents.find((x) => x.key === sel); term.title(`${a ? a.name : sel} · ${tid}${a && a.model ? " · " + a.model : ""}`);
    const r = await api(`${base}/log/${sel}/${encodeURIComponent(tid)}?etag=${encodeURIComponent(reset ? "" : etag)}`);
    if (r.unchanged) return; etag = r.etag; term.set(r.text + (r.truncated ? "\n(… đã cắt, chỉ hiện phần cuối)" : ""), reset);
    if (reset) term.follow(true);
  };
  try { await pullInfo(); } catch (e) { $("#dh").innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
  repeat(pullInfo, 3000); repeat(() => pullLog(false), 2000);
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
    const groups = [...new Set(c.items.map((i) => i.group))];
    $("#cf").innerHTML = groups.map((g) => `<div class="group"><h2>${esc(g)}</h2><div class="card" style="padding:0">${c.items.filter((i) => i.group === g).map((i) => `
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
  repeat(drawUp, 15000);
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
  const open = async (n) => {
    if (dirty() && !confirm("Bạn có thay đổi chưa lưu. Bỏ qua và mở file khác?")) return;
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

// ---------- boot ----------
(async () => {
  try { S.meta = await api("/api/meta"); } catch (e) { $("#main").innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  await render();
  setInterval(async () => { if (document.hidden) return; try { await loadProjects(); S.meta = await api("/api/meta"); renderSide(); } catch { /* offline */ } }, 8000);
})();
