"""Cost report of a room for the dashboard's Chi phí page. compute(dd, range_key) -> dict. Read-only.

Sources:
  - OpenCode DB (~/.local/share/opencode/opencode.db, sessions of THIS project's directory): every assistant message with its tokens.
    A session is classified by its first text part: "luật lên plan" or "CHẾ ĐỘ PLAN" (/plan Q&A, Manager's summary) -> Planner,
    "LẦN LƯỢT" -> Dev, anything else -> other. All plan work (plan, revise, split, /plan Q&A) counts as Planner.
  - .agents/logs/usage.log, rows of Claude Code (Tech Lead verify/review/merge, Manager, and Planner when it runs on Claude): cost_usd as Claude Code reports.
Two money columns, never mixed up:
  - est_usd   = tokens x list price (PRICES of scripts/cost-report.py). This is what a pay-per-token key would be billed.
  - for Claude Code rows est_usd = cost_usd (Claude Code's own API-equivalent number; on a claude.ai plan it is not billed per token).
Channels: "anthropic" (Claude API key via OpenCode, the company key), "openai" (ChatGPT plan via OpenCode, an API-equivalent figure),
"claude-code" (claude.ai plan), "other".
Room setting BUDGET_USD_MONTH (room.env, optional) draws the budget meter against the month-to-date Claude API spend.
"""
import collections, datetime as D, importlib.util, json, os, re, sqlite3

DB = os.path.expanduser("~/.local/share/opencode/opencode.db")
AGENTS = [("planner", "Planner"), ("dev", "Dev"), ("techlead", "Tech Lead"), ("manager", "Manager"), ("other", "Khác")]
RANGES = {"24h": 1, "7d": 7, "30d": 30, "all": 100000}


def _prices(dd):
    p = os.path.join(os.path.dirname(dd.HERE), "scripts", "cost-report.py")
    spec = importlib.util.spec_from_file_location("kit_cost_report", p)
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return m


def _channel(prov, engine=""):
    if prov == "anthropic": return "anthropic"
    if prov == "claude-code": return "claude-code"
    if prov in ("opencode-go", "deepseek"): return "other"
    if prov in ("openai", "opencode"): return "openai"
    if engine == "claude": return "claude-code"
    return "other"


def _classify_session(text):
    t = text or ""
    if "luật lên plan" in t or "CHẾ ĐỘ PLAN" in t: return "planner"
    if "LẦN LƯỢT" in t: return "dev"
    return "other"


def _task_of(kind, text):
    if "CHẾ ĐỘ PLAN" in (text or ""): return ""   # /plan Q&A is not the work of one task
    if kind == "dev":
        m = re.search(r"task-(\d+)-", text or "")
    else:
        m = re.search(r"\bT(\d+)\b", text or "")
    return f"T{int(m.group(1)):02d}" if m else ""


def _usage_kind(row):
    label = str(row.get("label", ""))
    if any(k in label for k in ("plan: tổng hợp", "plan: tìm hiểu", "lên plan", "sửa plan", "tách task")): return "planner"
    if row.get("role") == "manager": return "manager"
    if "verify" in label: return "techlead"
    return "other"


def _env_float(dd, key):
    for line in dd.read(f"{dd.AG}/room.env").splitlines():
        m = re.match(rf'^{key}="?([0-9.]+)"?\s*$', line)
        if m: return float(m.group(1))
    return 0.0


GROUPS = {"planner": ("planner",), "dev": ("dev",), "techlead": ("techlead",), "rest": ("manager", "other")}


def compute(dd, rng="7d", agent="all"):
    pm = _prices(dd)
    now = D.datetime.now()
    since = now - D.timedelta(days=RANGES.get(rng, 7))
    month0 = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    rows = []   # one dict per AI call/message
    project = os.path.abspath(os.getcwd())
    if os.path.exists(DB):
        c = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
        sess = {}
        for sid, in c.execute("select id from session where directory=?", (project,)):
            first = ""
            for (d,) in c.execute("select data from part where session_id=? order by time_created limit 6", (sid,)):
                try: j = json.loads(d)
                except ValueError: continue
                if j.get("type") == "text" and j.get("text"): first = j["text"]; break
            k = _classify_session(first)
            sess[sid] = (k, _task_of(k, first))
        lo_ms = int(min(since, month0).timestamp() * 1000)
        for sid, t, d in c.execute("select session_id,time_created,data from message where time_created>=? order by time_created", (lo_ms,)):
            if sid not in sess: continue
            try: j = json.loads(d)
            except ValueError: continue
            if j.get("role") != "assistant": continue
            prov, model = j.get("providerID") or "?", j.get("modelID") or "?"
            tk = j.get("tokens") or {}; ca = tk.get("cache") or {}
            i, o = tk.get("input", 0) or 0, (tk.get("output", 0) or 0) + (tk.get("reasoning", 0) or 0)
            cr, cw = ca.get("read", 0) or 0, ca.get("write", 0) or 0
            pr = pm.price_of(model, i + cr + cw)
            est = (i * pr[0] + o * pr[1] + cr * pr[2] + cw * pr[3]) / 1e6 if pr else 0.0
            tm = j.get("time") or {}
            dur = ((tm.get("completed") or 0) - (tm.get("created") or 0)) / 1000 if tm.get("completed") else 0
            kind, task = sess[sid]
            rows.append(dict(when=D.datetime.fromtimestamp(t / 1000), agent=kind, task=task, prov=prov, model=model, ch=_channel(prov),
                             i=i, o=o, cr=cr, cw=cw, est=est, billed=float(j.get("cost") or 0), dur=dur, priced=bool(pr)))
    for line in dd.read(f"{dd.AG}/logs/usage.log").splitlines():
        if not line.startswith("{"): continue
        try: r = json.loads(line)
        except ValueError: continue
        if r.get("engine") == "opencode": continue   # already counted from the OpenCode DB
        try: w = D.datetime.strptime(r.get("ts", ""), "%Y-%m-%d %H:%M:%S")
        except ValueError: continue
        if w < min(since, month0): continue
        m = re.match(r"^(T\d+)\b", str(r.get("label", "")))
        rows.append(dict(when=w, agent=_usage_kind(r), task=m.group(1) if m else "", prov="claude-code", model=str(r.get("model") or "mặc định"), ch="claude-code",
                         i=int(r.get("input") or 0), o=int(r.get("output") or 0), cr=int(r.get("cache_read") or 0), cw=int(r.get("cache_create") or 0),
                         est=float(r.get("cost_usd") or 0), billed=float(r.get("cost_usd") or 0), dur=0, priced=True, turns=int(r.get("turns") or 0), ok=r.get("ok", True)))
    keep = GROUPS.get(agent)
    view = [r for r in rows if r["when"] >= since and (keep is None or r["agent"] in keep)]

    def agg(keyf):
        out = collections.OrderedDict()
        for r in view:
            x = out.setdefault(keyf(r), dict(n=0, i=0, o=0, cr=0, cw=0, est=0.0, billed=0.0, dur=0.0, unpriced=0))
            x["n"] += 1; x["i"] += r["i"]; x["o"] += r["o"]; x["cr"] += r["cr"]; x["cw"] += r["cw"]; x["est"] += r["est"]; x["billed"] += r["billed"]; x["dur"] += r["dur"]
            if not r["priced"]: x["unpriced"] += 1
        return out

    def cache_hit(x):
        tot = x["i"] + x["cr"] + x["cw"]
        return round(100 * x["cr"] / tot, 1) if tot else 0.0

    def pack(k, x, **kw):
        return dict(kw, key=k, calls=x["n"], input=x["i"], output=x["o"], cache_read=x["cr"], cache_write=x["cw"], est=round(x["est"], 4),
                    billed=round(x["billed"], 4), avg_sec=round(x["dur"] / x["n"], 1) if x["dur"] and x["n"] else 0, cache_hit=cache_hit(x), unpriced=x["unpriced"])

    tot = agg(lambda r: "all").get("all", dict(n=0, i=0, o=0, cr=0, cw=0, est=0.0, billed=0.0, dur=0.0, unpriced=0))
    by_channel = [pack(k[0], x) for k, x in agg(lambda r: (r["ch"],)).items()]
    by_agent = []
    names = dict(AGENTS)
    for (k,), x in agg(lambda r: (r["agent"],)).items():
        by_agent.append(pack(k, x, label=names.get(k, k)))
    by_agent.sort(key=lambda a: [n for n, _ in AGENTS].index(a["key"]) if a["key"] in names else 99)
    by_model = sorted((pack(f"{k[0]}/{k[1]}", x, channel=_channel(k[0]), agent_mix={}) for k, x in agg(lambda r: (r["prov"], r["model"])).items()), key=lambda m: -m["est"])
    am = collections.defaultdict(lambda: collections.Counter())
    for r in view: am[f"{r['prov']}/{r['model']}"][r["agent"]] += r["est"]
    for m in by_model: m["agent_mix"] = {k: round(v, 4) for k, v in am[m["key"]].items()}
    days = sorted({r["when"].strftime("%Y-%m-%d") for r in view})
    per_day = collections.defaultdict(lambda: collections.defaultdict(float))
    per_day_ch = collections.defaultdict(lambda: collections.defaultdict(float))
    for r in view:
        d = r["when"].strftime("%Y-%m-%d")
        per_day[d][r["agent"]] += r["est"]; per_day_ch[d][r["ch"]] += r["est"]
    tasks = collections.OrderedDict()
    for r in view:
        if not r["task"]: continue
        t = tasks.setdefault(r["task"], dict(id=r["task"], total=0.0, calls=0, first=r["when"], by_agent=collections.defaultdict(float), by_ch=collections.defaultdict(float)))
        t["total"] += r["est"]; t["calls"] += 1; t["by_agent"][r["agent"]] += r["est"]; t["by_ch"][r["ch"]] += r["est"]
        t["first"] = min(t["first"], r["when"])
    task_rows = sorted(({"id": t["id"], "total": round(t["total"], 4), "calls": t["calls"], "first": t["first"].strftime("%m-%d %H:%M"),
                         "by_agent": {k: round(v, 4) for k, v in t["by_agent"].items()}, "by_channel": {k: round(v, 4) for k, v in t["by_ch"].items()}}
                        for t in tasks.values()), key=lambda t: t["first"])
    unattributed = round(sum(r["est"] for r in view if not r["task"]), 4)
    biggest = sorted(view, key=lambda r: -r["est"])[:12]
    top = [dict(when=r["when"].strftime("%m-%d %H:%M"), agent=r["agent"], task=r["task"], model=f"{r['prov']}/{r['model']}", input=r["i"], cache_read=r["cr"],
                output=r["o"], est=round(r["est"], 4), sec=round(r["dur"], 1)) for r in biggest]
    mtd = sum(r["est"] for r in rows if r["ch"] == "anthropic" and r["when"] >= month0)
    budget = _env_float(dd, "BUDGET_USD_MONTH")
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_api = sum(r["est"] for r in rows if r["ch"] == "anthropic" and r["when"] >= today)
    merged = len([t for t in task_rows if t["total"] > 0])
    api_total = sum(r["est"] for r in view if r["ch"] == "anthropic")
    return dict(
        now=now.strftime("%Y-%m-%d %H:%M:%S"), range=rng, agent=agent if keep else "all", since=since.strftime("%Y-%m-%d %H:%M"),
        totals=pack("all", tot), channels=by_channel, agents=by_agent, models=by_model,
        days=days, per_day_agent={d: {k: round(v, 4) for k, v in per_day[d].items()} for d in days},
        per_day_channel={d: {k: round(v, 4) for k, v in per_day_ch[d].items()} for d in days},
        tasks=task_rows, unattributed=unattributed, top_calls=top,
        budget=dict(month_usd=budget, month_spent=round(mtd, 4), today_api=round(today_api, 4), month_label=month0.strftime("%Y-%m")),
        avg_task_api=round(api_total / merged, 3) if merged and api_total else 0,
        hash=f"{len(rows)}:{round(sum(r['est'] for r in rows), 4)}",
        notes=["est = số token × giá niêm yết. Hóa đơn thật: Claude Console (Usage / Cost) của workspace.",
               "Kênh claude-code là số API-equivalent Claude Code báo, không phải tiền bị trừ khi dùng gói claude.ai.",
               "Kênh openai là quy đổi theo giá API của gói ChatGPT, không bị tính tiền."],
    )
