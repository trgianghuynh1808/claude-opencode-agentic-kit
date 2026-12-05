#!/usr/bin/env python3
"""Trang Chi phí: cost.py phân loại agent/kênh/task từ usage.log và DB OpenCode rỗng, không lỗi khi thiếu dữ liệu."""
import importlib.util, json, os, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); KIT = os.path.dirname(HERE)
def load(name, path):
    s = importlib.util.spec_from_file_location(name, path); m = importlib.util.module_from_spec(s); s.loader.exec_module(m); return m
dd = load("dd", os.path.join(KIT, "dashboard", "dash_data.py")); cost = load("cost", os.path.join(KIT, "dashboard", "cost.py"))
ok = True
def check(name, cond):
    global ok; print(("  ✓ " if cond else "  ✗ ") + name); ok &= bool(cond)
tmp = tempfile.mkdtemp(); os.makedirs(f"{tmp}/.agents/logs"); os.chdir(tmp)
cost.DB = os.path.join(tmp, "none.db")   # no OpenCode DB
import datetime as D
now = D.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
rows = [{"ts": now, "role": "techlead", "label": "T07 verify, review, merge", "model": "sonnet", "cost_usd": 0.5, "input": 10, "output": 100, "cache_read": 900, "cache_create": 0},
        {"ts": now, "role": "planner", "label": "T07 lên plan", "model": "sonnet", "cost_usd": 0.25, "input": 10, "output": 100},
        {"ts": now, "role": "manager", "label": "manager", "cost_usd": 0.01},
        {"ts": now, "role": "techlead", "label": "T07 lên plan", "model": "x/y", "engine": "opencode", "cost_usd": 0, "input": 5}]
open(".agents/logs/usage.log", "w").write("\n".join(json.dumps(r) for r in rows) + "\n")
d = cost.compute(dd, "7d")
check("claude rows counted, opencode rows left to the DB", d["totals"]["calls"] == 3)
check("total = sum of cost_usd", abs(d["totals"]["est"] - 0.76) < 1e-6)
a = {x["key"]: x for x in d["agents"]}
check("verify -> techlead, lên plan -> planner, manager apart", a["techlead"]["calls"] == 1 and a["planner"]["calls"] == 1 and a["manager"]["calls"] == 1)
check("all on channel claude-code", [c["key"] for c in d["channels"]] == ["claude-code"])
check("task T07 gets verify + plan", d["tasks"][0]["id"] == "T07" and abs(d["tasks"][0]["total"] - 0.75) < 1e-6 and d["unattributed"] == 0.01)
check("budget off by default", d["budget"]["month_usd"] == 0)
open(".agents/room.env", "w").write('BUDGET_USD_MONTH="30"\n')
check("BUDGET_USD_MONTH read from room.env", cost.compute(dd, "24h")["budget"]["month_usd"] == 30)
f = cost.compute(dd, "24h", "planner")
check("agent filter keeps only the planner", f["totals"]["calls"] == 1 and abs(f["totals"]["est"] - 0.25) < 1e-6 and f["agent"] == "planner")
check("group 'rest' = manager", cost.compute(dd, "24h", "rest")["totals"]["calls"] == 1)
check("unknown agent falls back to all", cost.compute(dd, "24h", "zzz")["totals"]["calls"] == 3)
print("PASSED" if ok else "FAILED"); sys.exit(0 if ok else 1)
