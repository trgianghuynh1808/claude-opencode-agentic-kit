// Small SVG chart kit for the Analyze page. No dependency. Follows the dataviz rules:
//   one axis per chart; categorical colour from fixed slots (--series-1..4) by ENTITY, never by rank; thin marks (bars <= 24px, 4px rounded
//   data-end, square at the baseline); a 2px surface gap between touching fills; hairline solid recessive grid; text in text tokens, never
//   in the series colour; a legend for >= 2 series; a per-mark tooltip (values lead, labels follow; textContent only); every chart has a
//   table twin. Labels and titles may come from logs, so they are escaped and tooltips are built with textContent.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const fmtDur = (s) => { s = Math.round(s); if (s < 60) return `${s}s`; if (s < 3600) return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`; return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`; };
export const fmtNum = (n) => { n = Number(n) || 0; return n >= 1e9 ? (n / 1e9).toFixed(1) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e4 ? Math.round(n / 1e3) + "K" : n.toLocaleString("en-US"); };
export const SLOT = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];

function niceTicks(max, n = 4) {
  if (!(max > 0)) return { max: 1, ticks: [0, 1] };
  const raw = max / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag, top = Math.ceil(max / step) * step, ticks = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(+v.toFixed(10));
  return { max: top, ticks };
}
const roundedTop = (x, y, w, h, r) => { r = Math.min(r, w / 2, h); return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`; };
const roundedRight = (x, y, w, h, r) => { r = Math.min(r, h / 2, w); return `M${x},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x} Z`; };

// ---------- the one tooltip ----------
let tipEl = null;
function tip() {
  if (tipEl) return tipEl;
  tipEl = document.createElement("div"); tipEl.id = "vt"; tipEl.setAttribute("role", "tooltip"); document.body.append(tipEl); return tipEl;
}
function showTip(data, x, y) {
  const t = tip(); t.replaceChildren();
  if (data.title) { const h = document.createElement("div"); h.className = "vt-title"; h.textContent = data.title; t.append(h); }
  for (const r of data.rows || []) {
    const row = document.createElement("div"); row.className = "vt-row";
    if (r.color) { const k = document.createElement("i"); k.style.background = r.color; row.append(k); }
    const v = document.createElement("b"); v.textContent = r.value; const l = document.createElement("span"); l.textContent = r.label;
    row.append(v, l); t.append(row);
  }
  if (data.note) { const n = document.createElement("div"); n.className = "vt-note"; n.textContent = data.note; t.append(n); }
  t.style.display = "block";
  const w = t.offsetWidth, h = t.offsetHeight;
  t.style.left = Math.max(8, Math.min(x + 14, innerWidth - w - 8)) + "px"; t.style.top = Math.max(8, Math.min(y + 14, innerHeight - h - 8)) + "px";
}
const hideTip = () => { if (tipEl) tipEl.style.display = "none"; };
export function wireTips(root) {   // delegated: any element with data-tip (JSON) shows the tooltip on pointer or keyboard focus
  const at = (el) => { try { return JSON.parse(el.dataset.tip); } catch { return null; } };
  root.addEventListener("pointermove", (e) => { const el = e.target.closest("[data-tip]"); if (!el) return hideTip(); const d = at(el); if (d) showTip(d, e.clientX, e.clientY); });
  root.addEventListener("pointerleave", hideTip);
  root.addEventListener("focusin", (e) => { const el = e.target.closest("[data-tip]"); if (!el) return; const d = at(el); const r = el.getBoundingClientRect(); if (d) showTip(d, r.left + r.width / 2, r.top); });
  root.addEventListener("focusout", hideTip);
  addEventListener("scroll", hideTip, true);   // scrolling does not fire pointerleave: do not leave the tooltip behind
}
const tipAttr = (d) => esc(JSON.stringify(d));

// ---------- legend ----------
export function legend(items) {   // [{label, color, kind: 'rect'|'line'|'icon', icon}]
  return `<div class="legend">${items.map((i) => `<span class="lg">${i.icon ? `<span class="lgi" style="color:${i.color}">${esc(i.icon)}</span>` : `<i style="background:${i.color}"></i>`}${esc(i.label)}</span>`).join("")}</div>`;
}

// ---------- table twin ----------
const NUMLIKE = /^[\s$≈~+-]*\d[\d.,]*\s*(?:[%KMBsmh]|\d+[smh]*)*\s*$/;
export function table(head, rows) {   // a column is right-aligned (tabular figures) only when every cell in it is a number or a duration
  const num = head.map((_, i) => rows.length > 0 && rows.every((r) => NUMLIKE.test(String(r[i] ?? ""))));
  return `<div class="tablewrap"><table class="dt"><thead><tr>${head.map((h, i) => `<th${num[i] ? ' class="num"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${num[i] ? ' class="num"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${head.length}" class="dim">không có dữ liệu</td></tr>`}</tbody></table></div>`;
}

// ---------- columns: single series or stacked ----------
// cats: [{label, title}] ; series: [{key,label,color,values}] ; opts: {height, yFmt, tipFor(i)->{title,rows,note}, onClick(i)}
export function columns(host, cats, series, opts = {}) {
  const W = Math.max(320, host.clientWidth || 640), H = opts.height || 230, m = { l: 46, r: 10, t: 10, b: 30 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = cats.length;
  if (!n) { host.innerHTML = `<div class="empty small">Chưa có dữ liệu trong khoảng này.</div>`; return; }
  const totals = cats.map((_, i) => series.reduce((a, s) => a + (s.values[i] || 0), 0));
  const { max, ticks } = niceTicks(Math.max(...totals), 4), yFmt = opts.yFmt || fmtNum;
  const Y = (v) => m.t + ih - (v / max) * ih, band = iw / n, bw = Math.min(24, band * 0.7);
  let g = ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}" class="grid"/><text x="${m.l - 8}" y="${Y(t) + 4}" class="ax" text-anchor="end">${esc(yFmt(t))}</text>`).join("");
  const every = Math.max(1, Math.ceil(n / Math.floor(iw / 44)));
  cats.forEach((c, i) => { if (i % every === 0) g += `<text x="${m.l + band * i + band / 2}" y="${H - 9}" class="ax" text-anchor="middle">${esc(c.label)}</text>`; });
  let marks = "";
  cats.forEach((c, i) => {
    const x = m.l + band * i + (band - bw) / 2; let acc = 0; const vis = series.filter((s) => (s.values[i] || 0) > 0);
    vis.forEach((s, k) => {
      const v = s.values[i], y1 = Y(acc + v), y0 = Y(acc), h = Math.max(1, y0 - y1 - (k > 0 ? 2 : 0));   // 2px surface gap between stacked fills
      const top = k === vis.length - 1;
      marks += top ? `<path d="${roundedTop(x, y1, bw, h, 4)}" fill="${s.color}"/>` : `<rect x="${x}" y="${y1 + (k > 0 ? 0 : 0)}" width="${bw}" height="${h}" fill="${s.color}"/>`;
      acc += v;
    });
    const d = opts.tipFor ? opts.tipFor(i) : { title: c.title || c.label, rows: series.map((s) => ({ label: s.label, color: s.color, value: yFmt(s.values[i] || 0) })) };
    marks += `<rect x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ih + 12}" fill="transparent" class="hit" tabindex="0" data-tip="${tipAttr(d)}" ${opts.onClick ? `data-i="${i}"` : ""}/>`;
  });
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opts.aria || "biểu đồ cột")}">${g}<line x1="${m.l}" x2="${W - m.r}" y1="${Y(0)}" y2="${Y(0)}" class="axis"/>${marks}</svg>`;
  if (opts.onClick) host.querySelectorAll("[data-i]").forEach((el) => el.addEventListener("click", () => opts.onClick(Number(el.dataset.i))));
}

// ---------- horizontal bars: ranked, one row per item ----------
// rows: [{label, value, text, color, tip}] ; opts: {max, labelW}
export function hbars(host, rows, opts = {}) {
  if (!rows.length) { host.innerHTML = `<div class="empty small">Chưa có dữ liệu trong khoảng này.</div>`; return; }
  const W = Math.max(300, host.clientWidth || 520), labelW = opts.labelW || Math.min(190, W * 0.38), rowH = 28;
  const m = { r: Math.min(160, Math.max(60, Math.max(...rows.map((r) => String(r.text).length)) * 6.8 + 16)) };   // room for the longest value label
  const max = opts.max || Math.max(...rows.map((r) => r.value), 1), iw = W - labelW - m.r;
  const body = rows.map((r, i) => {
    const w = Math.max(2, (r.value / max) * iw), y = i * rowH + 5;
    return `<g class="hit" tabindex="0" data-tip="${tipAttr(r.tip || { title: r.label, rows: [{ label: opts.unit || "", value: r.text, color: r.color }] })}">
      <rect x="0" y="${i * rowH}" width="${W}" height="${rowH}" fill="transparent"/>
      <text x="${labelW - 10}" y="${y + 12}" class="ax" text-anchor="end">${esc(r.label.length > 30 ? r.label.slice(0, 29) + "…" : r.label)}</text>
      <path d="${roundedRight(labelW, y, w, 16, 4)}" fill="${r.color || SLOT[0]}"/><text x="${labelW + w + 8}" y="${y + 12}" class="val">${esc(r.text)}</text></g>`;
  }).join("");
  host.innerHTML = `<svg viewBox="0 0 ${W} ${rows.length * rowH + 4}" width="${W}" height="${rows.length * rowH + 4}" role="img" aria-label="${esc(opts.aria || "biểu đồ thanh ngang")}">${body}</svg>`;
}

// ---------- stacked horizontal bars (each row split into parts) ----------
// rows: [{label, parts:[{key,label,color,value}], total, tip}]
export function hstack(host, rows, opts = {}) {
  if (!rows.length) { host.innerHTML = `<div class="empty small">Chưa có dữ liệu trong khoảng này.</div>`; return; }
  const W = Math.max(300, host.clientWidth || 520), labelW = 96, rowH = 34, m = { r: 56 };
  const max = Math.max(...rows.map((r) => r.total), 1), iw = W - labelW - m.r;
  const body = rows.map((r, i) => {
    let x = labelW; const y = i * rowH + 6; const vis = r.parts.filter((p) => p.value > 0);
    const segs = vis.map((p, k) => { const w = Math.max(1, (p.value / max) * iw - (k < vis.length - 1 ? 2 : 0)); const el = k === vis.length - 1 ? `<path d="${roundedRight(x, y, w, 18, 4)}" fill="${p.color}"/>` : `<rect x="${x}" y="${y}" width="${w}" height="18" fill="${p.color}"/>`; x += w + 2; return el; }).join("");
    return `<g class="hit" tabindex="0" data-tip="${tipAttr(r.tip)}"><rect x="0" y="${i * rowH}" width="${W}" height="${rowH}" fill="transparent"/><text x="${labelW - 10}" y="${y + 13}" class="ax" text-anchor="end">${esc(r.label)}</text>${segs}<text x="${x + 6}" y="${y + 13}" class="val">${esc(r.totalText)}</text></g>`;
  }).join("");
  host.innerHTML = `<svg viewBox="0 0 ${W} ${rows.length * rowH + 4}" width="${W}" height="${rows.length * rowH + 4}" role="img" aria-label="${esc(opts.aria || "thanh chồng")}">${body}</svg>`;
}

// ---------- tall segmented bar: one whole split into <= 6 parts ----------
export function segbar(host, parts, opts = {}) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (!total) { host.innerHTML = `<div class="empty small">Chưa có dữ liệu trong khoảng này.</div>`; return; }
  const W = Math.max(280, host.clientWidth || 520), H = 28;
  let x = 0; const vis = parts.filter((p) => p.value > 0);
  const segs = vis.map((p, k) => {
    const w = (p.value / total) * W - (k < vis.length - 1 ? 2 : 0), pct = Math.round((100 * p.value) / total), label = `${pct}%`;
    const d = { title: p.label, rows: [{ label: "thời gian", value: fmtDur(p.value), color: p.color }, { label: "tỷ lệ", value: `${pct}%` }] };
    const r = `<g class="hit" tabindex="0" data-tip="${tipAttr(d)}"><rect x="${x}" y="0" width="${Math.max(1, w)}" height="${H}" rx="4" fill="${p.color}"/>${w > label.length * 7 + 16 ? `<text x="${x + 8}" y="18" class="inbar" style="fill:${p.ink || "#fff"}">${label}</text>` : ""}</g>`;
    x += w + 2; return r;
  }).join("");
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opts.aria || "tỷ lệ")}">${segs}</svg>` + legend(vis.map((p) => ({ label: `${p.label} · ${fmtDur(p.value)}`, color: p.color })));
}

// ---------- gantt: tickets on a time axis ----------
// rows: [{id,title,segs:[{k,s,e}],gaps:[{s,e}]}] ; colors: {plan,code,verify}
export function gantt(host, rows, colors) {
  if (!rows.length) { host.innerHTML = `<div class="empty small">Chưa có ticket trong khoảng này.</div>`; return; }
  const W = Math.max(420, host.clientWidth || 760), labelW = 52, m = { r: 12, t: 22 }, rowH = 20, H = m.t + rows.length * rowH + 6;
  const t0 = Math.min(...rows.flatMap((r) => r.segs.map((s) => s.s))), t1 = Math.max(...rows.flatMap((r) => r.segs.map((s) => s.e)), t0 + 60), span = t1 - t0, iw = W - labelW - m.r;
  const X = (t) => labelW + ((t - t0) / span) * iw;
  const stepCands = [600, 1800, 3600, 7200, 14400, 21600, 43200, 86400, 172800, 604800], step = stepCands.find((s) => span / s <= 8) || 604800;
  let g = ""; for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) { const d = new Date(t * 1000); const lab = step >= 86400 ? `${d.getDate()}/${d.getMonth() + 1}` : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; g += `<line x1="${X(t)}" x2="${X(t)}" y1="${m.t - 4}" y2="${H - 4}" class="grid"/><text x="${X(t)}" y="12" class="ax" text-anchor="middle">${lab}</text>`; }
  const label = { plan: "Plan", code: "Code", verify: "Verify" };
  const body = rows.map((r, i) => {
    const y = m.t + i * rowH + 3;
    const segs = r.segs.map((s) => `<rect x="${X(s.s)}" y="${y}" width="${Math.max(2, X(s.e) - X(s.s) - 1)}" height="11" rx="2" fill="${colors[s.k]}" class="hit" tabindex="0" data-tip="${tipAttr({ title: `${r.id} · ${label[s.k]}`, rows: [{ label: "thời lượng", value: fmtDur(s.e - s.s), color: colors[s.k] }], note: r.title.slice(0, 90) })}"/>`).join("");
    const gaps = r.gaps.map((q) => `<rect x="${X(q.s)}" y="${y - 2}" width="${Math.max(3, X(q.e) - X(q.s))}" height="15" rx="2" fill="var(--crit)" fill-opacity=".35" stroke="var(--crit)" stroke-width="1" class="hit" tabindex="0" data-tip="${tipAttr({ title: `${r.id} · đứng im`, rows: [{ label: "OpenCode không in gì", value: fmtDur(q.e - q.s), color: "var(--crit)" }], note: "nghi máy ngủ hoặc kết nối treo" })}"/>`).join("");
    return `<text x="${labelW - 8}" y="${y + 9}" class="ax" text-anchor="end">${esc(r.id)}</text>${segs}${gaps}`;
  }).join("");
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="các ticket trên trục thời gian">${g}${body}</svg>` + legend([{ label: "Plan", color: colors.plan }, { label: "Code", color: colors.code }, { label: "Verify", color: colors.verify }, { label: "Đứng im ≥ 10 phút", color: "var(--crit)", icon: "▲" }]);
}
