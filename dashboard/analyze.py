"""Analysis of a room from the logs it already writes (the dashboard's Analyze page). compute(dd, range_key) -> dict.

`dd` is the dash_data module (it brings the room-ops helpers and the log readers). Nothing here writes anything.

Criteria (also shipped to the page as CRITERIA so the numbers can be read against their definition):
  lead time per ticket    first plan start -> merge, split into plan / code / verify / idle-or-wait
  throughput              tickets merged per day
  first-pass verify rate  merged tickets whose verify ran once (more verify calls = fix cycles)
  where the time goes     plan, code (active), verify, and time lost (silent gaps in a coding run, waiting between stages)
  tokens and cost         per day and engine:model; cost is the API list price Claude reports (a subscription is not billed per token)
  plan engine comparison  duration, turns and tokens of a plan call per engine:model (the question behind PLAN_ENGINE)
  Dev speed               active minutes per plan step per model, from the OpenCode runs
  exploration             tool calls per Tech Lead call by kind (a plan that reads a lot has thin Ngữ cảnh)
  dead time               silent gaps >= 10 min inside a run (machine asleep, connection hung) and calls whose time per turn is implausible
  warnings                ⚠ and ⛔ lines of the daemon per day
"""
import collections
import hashlib
import json
import re
import statistics
from datetime import datetime

RANGES = {"24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400, "all": None}
GAP_MIN = 600            # a coding run silent this long (seconds) counts as dead time
SLOW_CALL_S = 900        # a call longer than this ...
SLOW_PER_TURN_S = 300    # ... with more than this per turn is suspicious (machine asleep?)

CRITERIA = [
    {"id": "lead", "title": "Lead time của ticket", "what": "Từ lúc bắt đầu lên plan đến lúc merge vào staging, tách thành Plan, Code, Verify và Đứng im/chờ.",
     "source": "manager.log (▶ ✔ có ngày giờ), run.log"},
    {"id": "throughput", "title": "Số ticket merge mỗi ngày", "what": "Đếm ticket đã merge (trạng thái done hoặc shipped) theo ngày merge.", "source": "manager.log, board.md"},
    {"id": "first_pass", "title": "Verify đạt ngay lần đầu", "what": "Ticket chỉ chạy verify một lần. Verify lặp lại nghĩa là có vòng sửa.", "source": "manager.log"},
    {"id": "time_share", "title": "Thời gian đi đâu", "what": "Tỷ lệ Plan, Code (đang làm), Verify và Đứng im/chờ trên tổng lead time.", "source": "manager.log, run.log"},
    {"id": "tokens", "title": "Token và chi phí", "what": "Input + output (không tính cache) theo ngày và theo engine:model. Chi phí là giá API do Claude báo, gói thuê bao không bị tính theo token.", "source": "usage.log"},
    {"id": "plan_engine", "title": "So sánh engine lên plan", "what": "Thời lượng, số lượt và token trung bình của một lượt lên plan theo engine:model.", "source": "usage.log, manager.log"},
    {"id": "dev_speed", "title": "Tốc độ Dev", "what": "Số phút đang làm trên mỗi bước plan, theo model (không tính các đoạn đứng im).", "source": "run.log"},
    {"id": "explore", "title": "Mức khám phá của Tech Lead", "what": "Số tool call trung bình mỗi lượt theo loại (đọc, tìm, lệnh, ghi). Plan đọc quá nhiều thường do Ngữ cảnh mỏng.", "source": "tools.log"},
    {"id": "dead", "title": "Thời gian chết", "what": f"Đoạn OpenCode im lặng từ {GAP_MIN // 60} phút trong một lượt chạy, và lượt gọi có thời gian mỗi lượt vô lý (nghi máy ngủ).", "source": "run.log, usage.log"},
    {"id": "warn", "title": "Cảnh báo", "what": "Số dòng ⚠ (lỗi một lượt) và ⛔ (dừng khẩn) của daemon theo ngày.", "source": "manager.log"},
]

DAY = "%Y-%m-%d"
TOOL_GROUP = {"Read": "Đọc", "Grep": "Tìm", "Glob": "Tìm", "Bash": "Lệnh", "Edit": "Ghi", "Write": "Ghi", "Apply_patch": "Ghi", "Notebookedit": "Ghi"}
TOOL_ORDER = ["Đọc", "Tìm", "Lệnh", "Ghi", "Khác"]


def fmt(sec):
    sec = int(sec)
    if sec < 60:
        return f"{sec}s"
    if sec < 3600:
        return f"{sec // 60}m{sec % 60:02d}s"
    return f"{sec // 3600}h{(sec % 3600) // 60:02d}m"


def day_of(ts):
    return datetime.fromtimestamp(ts).strftime(DAY)


def kind_of_label(label):
    if "tách task" in label:
        return "split"
    if "lên plan" in label or "sửa plan" in label:
        return "plan"
    if "verify" in label:
        return "verify"
    if "plan: tìm hiểu" in label or "plan: tổng hợp" in label:
        return "ask"
    return "other"


def steps_in(title):
    m = re.search(r"bước\s+([\d\s,–—-]+)", title)
    if not m:
        return 0
    n = set()
    for part in re.split(r"[,\s]+", m.group(1).strip()):
        r = re.match(r"^(\d+)[–—-](\d+)$", part)
        if r:
            n.update(range(int(r.group(1)), int(r.group(2)) + 1))
        elif part.isdigit():
            n.add(int(part))
    return len(n)


# ---------- readers ----------
def parse_calls(dd, now):
    """Every plan/verify/split call of every ticket from manager.log: pairs of ▶ and ✔|⚠ with engine and model.
    Also returns the per-ticket event lists (for the windows) and the warning lines."""
    events = collections.defaultdict(list)
    warns = []
    for line in dd.read(f"{dd.AG}/logs/manager.log").splitlines():
        m = re.match(r"^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\] ([⚠⛔]) (.*)$", line)
        if m:
            warns.append({"ts": dd.epoch(m.group(1)), "mark": m.group(2), "text": m.group(3)[:200]})
        e = dd.parse_event(line)
        if e:
            events[e["tid"]].append(e)
    calls = []
    for tid, evs in events.items():
        open_by_kind = {}
        for e in evs:
            k = e["kind"]
            if k not in ("plan", "verify", "split"):
                continue
            if e["mark"] == "▶":
                open_by_kind[k] = e
            elif e["mark"] in ("✔", "⚠") and k in open_by_kind:
                s = open_by_kind.pop(k)
                calls.append({"tid": tid, "kind": "plan" if k == "split" else k, "start": s["ts"], "end": e["ts"], "ok": e["mark"] == "✔",
                              "engine": s["engine"] or "claude", "model": s["model"], "label": f"{tid} {s['label']}"})
        for k, s in open_by_kind.items():
            calls.append({"tid": tid, "kind": "plan" if k == "split" else k, "start": s["ts"], "end": now, "ok": None,
                          "engine": s["engine"] or "claude", "model": s["model"], "label": f"{tid} {s['label']}", "running": True})
    return events, calls, warns


def parse_usage(dd):
    rows = []
    for line in dd.read(f"{dd.AG}/logs/usage.log").splitlines():
        if not line.startswith("{"):
            continue
        try:
            r = json.loads(line)
        except ValueError:
            continue
        label = str(r.get("label", ""))
        r["_ts"] = dd.epoch(r.get("ts", ""))
        r["_kind"] = kind_of_label(label)
        r["_tid"] = (re.match(r"^(T\d+)\b", label) or [None, ""])[1]
        r["_engine"] = r.get("engine") or "claude"
        rows.append(r)
    return rows


def parse_run_log(dd):
    """OpenCode runs: [{ts, title, model, steps, dur, gaps:[(start_epoch, secs)]}] from run.log (headers + the +Ns stamps)."""
    try:
        data = open(f"{dd.AG}/run.log", "rb").read()
    except OSError:
        return []
    hs = list(re.finditer(rb"^=== (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) \xc2\xb7 (.*?) \xc2\xb7 (.*?) ===$", data, re.M))
    stamp = re.compile(rb"^\d\d:\d\d:\d\d \+(\d+)s ", re.M)
    runs = []
    for i, h in enumerate(hs):
        end = hs[i + 1].start() if i + 1 < len(hs) else len(data)
        offs = [int(x) for x in stamp.findall(data[h.end():end])]
        ts = dd.epoch(h.group(1).decode())
        gaps = []
        prev = 0
        for o in offs:
            if o - prev >= GAP_MIN:
                gaps.append((ts + prev, o - prev))
            prev = max(prev, o)
        title = h.group(2).decode(errors="replace")
        runs.append({"ts": ts, "title": title, "model": h.group(3).decode(errors="replace"), "steps": steps_in(title),
                     "dur": max(offs) if offs else 0, "gaps": gaps})
    return runs


def parse_tools(dd):
    out = []
    cur = None
    for line in dd.read(f"{dd.AG}/logs/tools.log").splitlines():
        m = re.match(r"^━━ (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) (\S+) · (.*)$", line)
        if m:
            cur = {"ts": dd.epoch(m.group(1)), "role": m.group(2), "label": re.sub(r"\s*\(opencode\)$", "", m.group(3)), "tools": collections.Counter()}
            out.append(cur)
            continue
        t = re.match(r"^\s*\d+\.\s+(\S+)", line)
        if t and cur is not None:
            cur["tools"][TOOL_GROUP.get(t.group(1).capitalize(), "Khác")] += 1
    return out


# ---------- main ----------
def compute(dd, rng="7d"):
    now = dd.now_ts()
    rng = rng if rng in RANGES else "7d"
    span = RANGES[rng]
    since = now - span if span else 0
    ro = dd.ro
    board = {t["id"]: t for t in ro.tasks(ro.read_board())}

    events, calls, warns = parse_calls(dd, now)
    usage = parse_usage(dd)
    runs = parse_run_log(dd)
    tools = parse_tools(dd)

    # all silent gaps, attached to tickets by the code window they fall in
    all_gaps = [{"start": s, "dur": d, "model": r["model"], "title": r["title"]} for r in runs for (s, d) in r["gaps"]]

    tickets = []
    for tid, evs in events.items():
        t = board.get(tid)
        state = t["state"] if t else "gone"
        running = state == "in_progress"
        plan_w, code_w, verify_w = dd.windows([{k: e[k] for k in ("ts", "mark", "kind", "label")} for e in evs], now, running=running)
        allw = plan_w + code_w + verify_w
        if not allw:
            continue
        start = min(w[0] for w in allw)
        merged = state in ("done", "shipped")
        if state == "gone" and verify_w and verify_w[-1][2] is True:   # shipped long ago and tidied off the board: its last verify passed
            merged, state = True, "shipped"
        end = max([w[1] for w in verify_w if w[2] is not None] or [w[1] for w in allw]) if merged else now if running or state in ("pending", "planning", "plan_ready", "approved", "revise") else max(w[1] for w in allw)
        if end < since:
            continue
        gaps_here = [g for g in all_gaps if any(s <= g["start"] <= e for s, e, _ in code_w)]
        idle = sum(g["dur"] for g in gaps_here)
        plan_s, code_s, ver_s = (sum(e - s for s, e, _ in w) for w in (plan_w, code_w, verify_w))
        lead = max(0, end - start)
        code_active = max(0, code_s - idle)
        wait = max(0, lead - plan_s - code_s - ver_s) + idle
        n_verify = sum(1 for e in evs if e["kind"] == "verify" and e["mark"] == "▶")
        tickets.append({
            "id": tid, "title": (t["title"] if t else tid)[:140], "state": state, "start": int(start), "end": int(end), "merged": merged,
            "lead": int(lead), "plan": int(plan_s), "code": int(code_active), "verify": int(ver_s), "lost": int(wait),
            "idle": int(idle), "verify_calls": n_verify, "fix_cycles": max(0, n_verify - 1),
            "segs": [{"k": "plan", "s": int(s), "e": int(e)} for s, e, _ in plan_w] + [{"k": "code", "s": int(s), "e": int(e)} for s, e, _ in code_w]
                    + [{"k": "verify", "s": int(s), "e": int(e)} for s, e, _ in verify_w],
            "gaps": [{"s": int(g["start"]), "e": int(g["start"] + g["dur"])} for g in gaps_here],
        })
    tickets.sort(key=lambda x: int(x["id"][1:]))
    merged_t = [t for t in tickets if t["merged"] and t["end"] >= since]

    # ---- throughput per day
    per_day = collections.Counter(day_of(t["end"]) for t in merged_t)
    throughput = [{"day": d, "merged": n} for d, n in sorted(per_day.items())]

    # ---- usage rows in range, matched to calls (turns, tokens) by label and end time
    urows = [r for r in usage if r["_ts"] >= since]

    def tok(r):
        return int(r.get("input") or 0) + int(r.get("output") or 0)

    series_keys = sorted({f"{r['_engine']}:{r.get('model') or '?'}" for r in urows}, key=lambda k: (not k.startswith("claude"), k))
    days = sorted({day_of(r["_ts"]) for r in urows})
    tokens = {"days": days, "series": [{"key": k, "values": [sum(tok(r) for r in urows if day_of(r["_ts"]) == d and f"{r['_engine']}:{r.get('model') or '?'}" == k) for d in days]} for k in series_keys]}
    claude_rows = [r for r in urows if r["_engine"] == "claude"]
    cost_total = sum(float(r.get("cost_usd") or 0) for r in claude_rows)
    by_kind = collections.defaultdict(float)
    for r in claude_rows:
        by_kind[r["_kind"]] += float(r.get("cost_usd") or 0)
    cost = {"total": round(cost_total, 2), "by_kind": {k: round(v, 2) for k, v in sorted(by_kind.items(), key=lambda kv: -kv[1])},
            "tokens_total": sum(tok(r) for r in urows), "calls": len(urows)}

    def match_usage(c):
        best = None
        for r in urows:
            if r["_tid"] == c["tid"] and r["_kind"] == c["kind"] and abs(r["_ts"] - c["end"]) <= 6:
                if best is None or abs(r["_ts"] - c["end"]) < abs(best["_ts"] - c["end"]):
                    best = r
        return best

    # ---- plan engines + suspicious (slow) calls
    in_range_calls = [c for c in calls if c["end"] >= since and not c.get("running")]
    by_engine = collections.defaultdict(list)
    suspects = []
    for c in in_range_calls:
        r = match_usage(c)
        c["turns"] = int(r.get("turns") or 0) if r else 0
        c["tokens_in"] = int(r.get("input") or 0) if r else 0
        # Claude reports cached input apart from `input`, OpenCode counts differently: compare on everything the model was fed
        c["context"] = (int(r.get("input") or 0) + int(r.get("cache_read") or 0) + int(r.get("cache_create") or 0)) if r else 0
        c["tokens_out"] = int(r.get("output") or 0) if r else 0
        if not c["model"] and r:
            c["model"] = str(r.get("model") or "")
        dur = c["end"] - c["start"]
        if c["kind"] == "plan" and c["ok"]:
            by_engine[f"{c['engine']}:{c['model'] or '?'}"].append((dur, c))
        if dur >= SLOW_CALL_S and c["turns"] and dur / c["turns"] > SLOW_PER_TURN_S:
            suspects.append({"ticket": c["tid"], "start": int(c["start"]), "dur": int(dur), "kind": "call", "where": f"{c['label']} ({c['turns']} lượt)"})
    plan_engines = []
    for key, lst in sorted(by_engine.items()):
        durs = [d for d, _ in lst]
        plan_engines.append({"key": key, "n": len(lst), "avg_s": int(statistics.mean(durs)), "median_s": int(statistics.median(durs)),
                             "avg_turns": round(statistics.mean(c["turns"] for _, c in lst if c["turns"]) if any(c["turns"] for _, c in lst) else 0, 1),
                             "avg_in": int(statistics.mean(c["tokens_in"] for _, c in lst)), "avg_ctx": int(statistics.mean(c["context"] for _, c in lst)),
                             "avg_out": int(statistics.mean(c["tokens_out"] for _, c in lst))})

    # ---- Dev speed per model
    rr = [r for r in runs if r["ts"] >= since and r["steps"]]
    dev = collections.defaultdict(lambda: {"runs": 0, "steps": 0, "active": 0, "total": 0})
    for r in rr:
        d = dev[r["model"]]
        d["runs"] += 1
        d["steps"] += r["steps"]
        d["total"] += r["dur"]
        d["active"] += max(0, r["dur"] - sum(g for _, g in r["gaps"]))
    dev_models = sorted(({"model": m, "runs": v["runs"], "steps": v["steps"], "active_s": v["active"], "total_s": v["total"],
                          "min_per_step": round(v["active"] / 60 / v["steps"], 1)} for m, v in dev.items() if v["steps"]), key=lambda x: x["min_per_step"])

    # ---- exploration (tool calls per Tech Lead call)
    kinds = collections.defaultdict(list)
    for tcall in tools:
        if tcall["ts"] < since or tcall["role"] not in ("techlead", "planner"):
            continue
        kinds[kind_of_label(tcall["label"])].append(tcall)
    explore = []
    for k in ("plan", "verify", "ask", "split"):
        lst = kinds.get(k) or []
        if not lst:
            continue
        explore.append({"kind": k, "calls": len(lst), "avg": {g: round(sum(t["tools"][g] for t in lst) / len(lst), 1) for g in TOOL_ORDER},
                        "avg_total": round(sum(sum(t["tools"].values()) for t in lst) / len(lst), 1)})
    heavy = sorted((t for ls in kinds.values() for t in ls), key=lambda t: -sum(t["tools"].values()))[:8]
    heaviest = [{"label": t["label"], "when": dd.iso(t["ts"]), "total": sum(t["tools"].values()), "top": t["tools"].most_common(1)[0][0] if t["tools"] else ""} for t in heavy]

    # ---- gaps table
    gaps = [{"ticket": next((t["id"] for t in tickets if any(g["s"] == int(x["start"]) for g in t["gaps"])), ""), "start": int(x["start"]), "dur": int(x["dur"]),
             "kind": "run", "where": f"OpenCode {x['model']}: {x['title']}"} for x in all_gaps if x["start"] >= since] + suspects
    gaps.sort(key=lambda g: -g["dur"])

    # ---- warnings per day
    wr = [w for w in warns if w["ts"] >= since]
    wdays = sorted({day_of(w["ts"]) for w in wr})
    warnings = {"days": wdays, "series": [{"key": mk, "values": [sum(1 for w in wr if day_of(w["ts"]) == d and w["mark"] == mk) for d in wdays]} for mk in ("⚠", "⛔")],
                "recent": [{"when": dd.iso(w["ts"]), "mark": w["mark"], "text": w["text"]} for w in wr[-8:][::-1]]}

    # ---- KPIs
    leads = [t["lead"] for t in merged_t]
    first_pass = [t for t in merged_t if t["verify_calls"] <= 1]
    total_lost = sum(t["idle"] for t in tickets if t["end"] >= since)
    kpis = {
        "merged": len(merged_t), "open": sum(1 for t in tickets if not t["merged"] and t["state"] in ("in_progress", "pending", "planning", "plan_ready", "approved", "revise")),
        "median_lead": int(statistics.median(leads)) if leads else 0,
        "first_pass_pct": round(100 * len(first_pass) / len(merged_t)) if merged_t else None, "fix_cycles": sum(t["fix_cycles"] for t in merged_t),
        "tokens": cost["tokens_total"], "cost_usd": cost["total"], "dead_s": int(total_lost + sum(s["dur"] for s in suspects)),
        "warnings": len([w for w in wr if w["mark"] == "⚠"]), "blocks": len([w for w in wr if w["mark"] == "⛔"]),
    }

    # ---- where the time goes (sum over merged tickets of the range)
    share = {k: sum(t[k] for t in merged_t) for k in ("plan", "code", "verify", "lost")}

    insights = build_insights(tickets, merged_t, plan_engines, cost, dev_models, explore, kpis, gaps, wr, share)
    out = {"range": rng, "since": dd.iso(since) if since else "", "kpis": kpis, "tickets": tickets, "throughput": throughput, "share": share,
           "tokens": tokens, "cost": cost, "plan_engines": plan_engines, "dev_models": dev_models, "explore": explore, "heaviest": heaviest,
           "gaps": gaps[:40], "warnings": warnings, "insights": insights, "criteria": CRITERIA,
           "sources": {"manager_events": sum(len(v) for v in events.values()), "usage_rows": len(urows), "runs": len(rr), "tool_calls": sum(len(v) for v in kinds.values())}}
    out["hash"] = signature(dd, rng, now, kpis["open"])
    out["now"] = dd.iso(now)
    return out


def signature(dd, rng, now, open_tickets):
    """What the page should re-fetch on: the files the numbers come from, the range, and (only while a ticket is open, because its
    elapsed time keeps growing) the minute. Not the output itself: that changes every second for an open ticket and would turn the
    page's long poll into a busy loop."""
    import os
    parts = [rng]
    for rel in ("logs/manager.log", "logs/usage.log", "logs/tools.log", "run.log", "board.md"):
        try:
            st = os.stat(f"{dd.AG}/{rel}")
            parts.append(f"{st.st_mtime_ns}:{st.st_size}")
        except OSError:
            parts.append("-")
    if open_tickets:
        parts.append(str(int(now // 60)))
    return hashlib.sha1("|".join(parts).encode()).hexdigest()[:16]


def build_insights(tickets, merged_t, plan_engines, cost, dev_models, explore, kpis, gaps, wr, share):
    out = []

    def add(level, text):
        out.append({"level": level, "text": text})

    if merged_t:
        t = max(merged_t, key=lambda x: x["lead"])
        add("info", f"Ticket lâu nhất: {t['id']} mất {fmt(t['lead'])} (Plan {fmt(t['plan'])}, Code {fmt(t['code'])}, Verify {fmt(t['verify'])}, đứng im/chờ {fmt(t['lost'])}).")
    big = [t for t in tickets if t["idle"] >= 3600]
    for t in sorted(big, key=lambda x: -x["idle"])[:2]:
        add("warn", f"{t['id']} có {fmt(t['idle'])} OpenCode im lặng giữa chừng, nên lead time {fmt(t['lead'])} thực ra chỉ khoảng {fmt(max(0, t['lead'] - t['idle']))}. Nghi máy ngủ hoặc kết nối treo.")
    tot = sum(share.values())
    if tot:
        add("info", "Thời gian ticket đã merge: " + ", ".join(f"{n} {round(100 * share[k] / tot)}%" for k, n in (("plan", "Plan"), ("code", "Code"), ("verify", "Verify"), ("lost", "Đứng im/chờ")) if share[k]) + ".")
    if kpis["first_pass_pct"] is not None and kpis["merged"] >= 3:
        lvl = "good" if kpis["first_pass_pct"] >= 80 else "warn"
        add(lvl, f"{kpis['first_pass_pct']}% ticket qua verify ngay lần đầu; tổng {kpis['fix_cycles']} vòng sửa.")
    known = sorted((e for e in plan_engines if e["n"] >= 2 and e["avg_ctx"] > 0), key=lambda e: -e["n"])[:2]
    if len(known) == 2:
        a, b = sorted(known, key=lambda x: x["median_s"])
        add("info", f"Lên plan (trung vị): {a['key']} {fmt(a['median_s'])} ({a['n']} lượt) nhanh hơn {b['key']} {fmt(b['median_s'])} ({b['n']} lượt). "
                    f"Ngữ cảnh đưa vào model (cả cache) trung bình {a['avg_ctx']:,} so với {b['avg_ctx']:,} token; số lượt trung bình {a['avg_turns']} so với {b['avg_turns']}.")
    elif known:
        a = known[0]
        add("info", f"Lên plan chỉ có {a['key']} trong khoảng này: trung vị {fmt(a['median_s'])}, {a['avg_turns']} lượt, {a['avg_ctx']:,} token ngữ cảnh.")
    if cost["by_kind"] and cost["total"] > 0:
        top = next(iter(cost["by_kind"].items()))
        names = {"plan": "lên plan", "verify": "verify/review/merge", "ask": "hỏi đáp /plan", "split": "tách task", "other": "việc khác"}
        add("info", f"Chi phí Claude (giá API) ${cost['total']}: nhiều nhất là {names.get(top[0], top[0])} (${top[1]}, {round(100 * top[1] / cost['total'])}%).")
    if len(dev_models) >= 2:
        f, s = dev_models[0], dev_models[-1]
        add("info", f"Dev: {f['model']} nhanh nhất ({f['min_per_step']} phút/bước, {f['steps']} bước), {s['model']} chậm nhất ({s['min_per_step']} phút/bước, {s['steps']} bước).")
    for e in explore:
        if e["kind"] == "plan" and e["avg_total"] >= 25:
            add("warn", f"Mỗi lượt lên plan dùng trung bình {e['avg_total']} tool call (đọc {e['avg']['Đọc']}, tìm {e['avg']['Tìm']}). Nhiều như vậy thường là do Ngữ cảnh trong plan mỏng hoặc yêu cầu quá rộng.")
    sus = [g for g in gaps if g["kind"] == "call"]
    if sus:
        add("warn", f"{len(sus)} lượt gọi có thời gian mỗi lượt bất thường (chậm nhất {fmt(sus[0]['dur'])}), nhiều khả năng máy ngủ hoặc mạng chập chờn.")
    if kpis["blocks"]:
        add("warn", f"Có {kpis['blocks']} lần daemon dừng khẩn (⛔) trong khoảng này.")
    if not out:
        add("info", "Chưa đủ dữ liệu trong khoảng này để rút ra nhận xét.")
    return out
