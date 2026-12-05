// Merge the per-project cost reports (dashboard/cost.py `compute` output) into one report for all projects. Pure: no imports, no I/O.
// parts = [{ name, data }], data = a `compute` result or { error }.
const SUM = ["calls", "input", "output", "cache_read", "cache_write", "est"];
const ORDER = ["planner", "dev", "techlead", "manager", "other"];
const num = (v) => Number(v) || 0;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const hit = (x) => { const t = x.input + x.cache_read + x.cache_write; return t ? Math.round((1000 * x.cache_read) / t) / 10 : 0; };

function add(map, key, row, extra = {}) {
  let x = map.get(key);
  if (!x) { x = { key, ...extra, ...Object.fromEntries(SUM.map((k) => [k, 0])), unpriced: 0 }; map.set(key, x); }
  for (const k of SUM) x[k] += num(row[k]);
  x.unpriced += num(row.unpriced);
  return x;
}
const finish = (x) => ({ ...x, est: r4(x.est), cache_hit: hit(x) });

// Keep only the items whose `name` is in `wanted`, in the order of `list`. Empty/missing `wanted` = all; unknown names are ignored.
export function selectProjects(list, wanted) {
  const names = new Set((wanted || []).map(String));
  if (!names.size) return list;
  return list.filter((p) => names.has(p.name));
}

export function mergeCosts(parts) {
  const ok = (parts || []).filter((p) => p && p.data && !p.data.error);
  const first = ok[0] ? ok[0].data : {};
  const totals = { calls: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, est: 0, unpriced: 0 };
  const agents = new Map(), channels = new Map(), models = new Map();
  const days = new Set(), perDayAgent = {}, notes = [];
  const projects = [];
  for (const p of parts || []) {
    if (!p) continue;
    const d = p.data || {};
    if (!p.data || d.error) { projects.push({ name: p.name, est: 0, calls: 0, error: String((d && d.error) || "không có dữ liệu") }); continue; }
    const t = d.totals || {};
    for (const k of SUM) totals[k] += num(t[k]);
    totals.unpriced += num(t.unpriced);
    projects.push({ name: p.name, est: r4(num(t.est)), calls: num(t.calls) });
    for (const a of d.agents || []) add(agents, a.key, a, { label: a.label || a.key });
    for (const c of d.channels || []) add(channels, c.key, c);
    for (const m of d.models || []) add(models, m.key, m, { channel: m.channel });
    for (const day of d.days || []) days.add(day);
    for (const [day, byAgent] of Object.entries(d.per_day_agent || {})) {
      const o = (perDayAgent[day] ||= {});
      for (const [a, v] of Object.entries(byAgent || {})) o[a] = r4((o[a] || 0) + num(v));
    }
    for (const n of d.notes || []) if (!notes.includes(n)) notes.push(n);
  }
  const rank = (k) => { const i = ORDER.indexOf(k); return i < 0 ? 99 : i; };
  return {
    now: first.now || new Date().toISOString(),
    range: first.range,
    agent: first.agent,
    totals: { ...totals, est: r4(totals.est), cache_hit: hit(totals) },
    // best spenders first; failed projects keep their place after the ones that answered
    projects: projects.map((p, i) => ({ p, i })).sort((a, b) => (a.p.error ? 1 : 0) - (b.p.error ? 1 : 0) || (a.p.error ? a.i - b.i : b.p.est - a.p.est || a.i - b.i)).map((x) => x.p),
    agents: [...agents.values()].map(finish).sort((a, b) => rank(a.key) - rank(b.key)),
    channels: [...channels.values()].map((c) => ({ key: c.key, calls: c.calls, est: r4(c.est) })),
    models: [...models.values()].map(finish).sort((a, b) => b.est - a.est),
    days: [...days].sort(),
    per_day_agent: perDayAgent,
    notes,
  };
}
