#!/usr/bin/env python3
"""Dashboard analysis (dashboard/analyze.py) on synthetic logs with known answers: lead time split, silent gaps, merged count, first-pass rate,
plan engine comparison, Dev minutes per step, tool-call profile, warnings per day, suspicious slow calls, ranges and the hash used by the
long poll. Timestamps are relative to now so the ranges can be tested. Run: python3 -I tools/test-dashboard-analyze.py  (exit 0 = pass)"""
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DD = os.path.join(ROOT, "dashboard", "dash_data.py")
bad = []


def check(name, ok):
    print(("  ✓ " if ok else "  ✗ ") + name)
    if not ok:
        bad.append(name)


def an(rng="all"):
    r = subprocess.run([sys.executable, "-I", DD, "analyze", rng], capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(r.stderr)
    return json.loads(r.stdout)


def w(path, text):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    open(path, "w", encoding="utf8").write(text)


def at(base, minutes):
    return (base + timedelta(minutes=minutes)).strftime("%Y-%m-%d %H:%M:%S")


def main():
    now = datetime.now().replace(microsecond=0)
    b = now - timedelta(hours=6)       # T01 starts 6 h ago
    old = now - timedelta(days=10)     # T09 is old
    with tempfile.TemporaryDirectory() as d:
        os.chdir(d)
        for c in (["init", "-q", "-b", "staging"], ["config", "user.email", "t@t"], ["config", "user.name", "t"]):
            subprocess.run(["git", *c], check=True, capture_output=True)
        w("a.txt", "x\n")
        subprocess.run(["git", "add", "a.txt"], check=True)
        subprocess.run(["git", "commit", "-q", "-m", "init"], check=True, capture_output=True)
        w(".agents/room.env", 'PROJECT_NAME="demo"\nSTAGING_BRANCH="staging"\nAUTO_MODE="false"\n')
        w(".agents/board.md", "# Project Board: demo\n\n- **Current Phase:** SHIPPED\n\n## Checklist & Tasks\n"
          "- [x] `T01` [shipped] Ghế (slug: `task-01-ghe`)\n- [x] `T02` [done] Nút (slug: `task-02-nut`)\n- [x] `T03` [done] Chậm (slug: `task-03-cham`)\n\n## Activity Log\n")
        # T01: plan 2 min (opencode gpt), code 58 min with a 33 min silent gap, verify 5 min, merged. T02: plan 1 min (claude), verify twice (a fix cycle).
        # T03: a verify that took 2 h for 3 turns (machine asleep?). T09 is 10 days old (outside 7d). A warning and a block.
        ev = [
            (b, 0, "▶ techlead: T01 lên plan [sonnet] [opencode openai/gpt-x]"), (b, 2, "✔ techlead: T01 lên plan"), (b, 2, "⚙ T01 kiểm tra plan: OK"),
            (b, 60, "▶ techlead: T01 verify, review, merge [sonnet]"), (b, 65, "✔ techlead: T01 verify, review, merge"),
            (b, 70, "▶ techlead: T02 lên plan [sonnet]"), (b, 71, "✔ techlead: T02 lên plan"),
            (b, 80, "▶ techlead: T02 verify, review, merge [sonnet]"), (b, 83, "⚠ techlead: T02 verify, review, merge thoát với mã 1"),
            (b, 84, "▶ techlead: T02 verify, review, merge [sonnet]"), (b, 88, "✔ techlead: T02 verify, review, merge"),
            (b, 90, "▶ techlead: T03 lên plan [sonnet]"), (b, 91, "✔ techlead: T03 lên plan"),
            (b, 100, "▶ techlead: T03 verify, review, merge [sonnet]"), (b, 220, "✔ techlead: T03 verify, review, merge"),
            (b, 221, "⛔ preflight: watcher không chạy — tắt AUTO_MODE"),
            (old, 0, "▶ techlead: T09 lên plan [sonnet]"), (old, 3, "✔ techlead: T09 lên plan"), (old, 20, "▶ techlead: T09 verify, review, merge [sonnet]"), (old, 25, "✔ techlead: T09 verify, review, merge"),
        ]
        ev.sort(key=lambda e: e[0] + timedelta(minutes=e[1]))
        w(".agents/logs/manager.log", "".join(f"[{at(base, m)}] {text}\n" for base, m, text in ev))

        def urow(base, m, role, label, engine, model, turns, inp, out, cache=0, cost=0.0):
            r = {"ts": at(base, m), "role": role, "label": label, "model": model, "turns": turns, "cost_usd": cost, "input": inp, "output": out,
                 "cache_read": cache, "cache_create": 0, "ok": True}
            if engine:
                r["engine"] = engine
            return json.dumps(r) + "\n"
        w(".agents/logs/usage.log",
          urow(b, 2, "techlead", "T01 lên plan", "opencode", "openai/gpt-x", 12, 100000, 2000, 50000)
          + urow(b, 65, "techlead", "T01 verify, review, merge", None, "sonnet", 8, 16, 2000, 200000, 0.2)
          + urow(b, 71, "techlead", "T02 lên plan", None, "sonnet", 6, 14, 5000, 150000, 0.3)
          + urow(b, 88, "techlead", "T02 verify, review, merge", None, "sonnet", 5, 12, 1500, 100000, 0.1)
          + urow(b, 91, "techlead", "T03 lên plan", None, "sonnet", 7, 15, 6000, 160000, 0.35)
          + urow(b, 220, "techlead", "T03 verify, review, merge", None, "sonnet", 3, 10, 900, 60000, 0.05))
        # OpenCode runs: T01 code window is 08:02..09:00 (b+2..b+60): a 5-min-per-step run, and a run with a 33-minute silent gap
        run = (f"=== {at(b, 5)} · bước 1–2 · opencode-go/glm-5.3 ===\n" + "".join(f"10:00:{i:02d} +{i * 30}s │ làm\n" for i in range(0, 21))   # 600 s, no gap, 2 steps -> 5 min/step
               + f"\n=== {at(b, 20)} · bước 3 · opencode-go/deepseek ===\n10:20:00 +10s │ a\n10:20:30 +2000s │ b sau khi im lặng 33 phút\n10:21:00 +2030s │ c\n")
        w(".agents/run.log", run)
        w(".agents/logs/tools.log",
          f"━━ {at(b, 2)} techlead · T01 lên plan (opencode)\n  1. Read   a\n  2. Read   b\n  3. Grep   x\n  4. Bash   ls\n  5. Apply_patch \n  6. Todowrite\n"
          f"━━ {at(b, 65)} techlead · T01 verify, review, merge\n  1. Bash   npm test\n  2. Read   c\n")

        print("tổng quan:")
        a = an("all")
        k = a["kpis"]
        t = {x["id"]: x for x in a["tickets"]}
        check("three recent tickets and the old one are found, shipped and tidied tickets count as merged", {"T01", "T02", "T03", "T09"} <= set(t) and t["T09"]["merged"])
        check("T01 lead time = plan start to verify end (65 min)", t["T01"]["lead"] == 65 * 60)
        check("T01 split: plan 2 min, verify 5 min, the 33-min silent gap is idle time (not Code)", t["T01"]["plan"] == 120 and t["T01"]["verify"] == 300 and t["T01"]["idle"] == 1990)
        check("T01 code = code window minus the silent gap; lost = idle", t["T01"]["code"] == 58 * 60 - 1990 and t["T01"]["lost"] == 1990)
        check("the gap is on the ticket's Gantt row", len(t["T01"]["gaps"]) == 1 and t["T01"]["gaps"][0]["e"] - t["T01"]["gaps"][0]["s"] == 1990)
        check("a second verify call is a fix cycle", t["T02"]["verify_calls"] == 2 and t["T02"]["fix_cycles"] == 1 and t["T01"]["fix_cycles"] == 0)
        check("KPIs: merged, first-pass rate and fix cycles", k["merged"] == 4 and k["first_pass_pct"] == 75 and k["fix_cycles"] == 1)
        check("warnings and blocks are counted from manager.log", k["warnings"] == 1 and k["blocks"] == 1 and sum(a["warnings"]["series"][0]["values"]) == 1)
        check("throughput counts merged tickets per day", sum(x["merged"] for x in a["throughput"]) == 4)

        print("engines, Dev, tools:")
        pe = {e["key"]: e for e in a["plan_engines"]}
        check("plan engines are told apart (opencode:model vs claude:sonnet) with median time and turns", pe["opencode:openai/gpt-x"]["median_s"] == 120 and pe["opencode:openai/gpt-x"]["avg_turns"] == 12 and pe["claude:sonnet"]["n"] == 3)
        check("context fed to the model counts the cache too", pe["opencode:openai/gpt-x"]["avg_ctx"] == 150000 and pe["opencode:openai/gpt-x"]["avg_in"] == 100000)
        dm = {m["model"]: m for m in a["dev_models"]}
        check("Dev minutes per step, from the run headers (2 steps in 10 min = 5)", dm["opencode-go/glm-5.3"]["min_per_step"] == 5.0 and dm["opencode-go/glm-5.3"]["steps"] == 2)
        check("silent gaps are left out of the Dev speed", dm["opencode-go/deepseek"]["active_s"] == 2030 - 1990 and dm["opencode-go/deepseek"]["steps"] == 1)
        ex = {e["kind"]: e for e in a["explore"]}
        check("tool calls per Tech Lead call, grouped (Read, Grep→Tìm, Bash→Lệnh, Apply_patch→Ghi, Todowrite→Khác)",
              ex["plan"]["avg"] == {"Đọc": 2.0, "Tìm": 1.0, "Lệnh": 1.0, "Ghi": 1.0, "Khác": 1.0} and ex["plan"]["avg_total"] == 6.0 and ex["verify"]["avg_total"] == 2.0)
        check("the heaviest call is listed first", a["heaviest"][0]["total"] == 6)

        print("thời gian chết:")
        kinds = {g["kind"] for g in a["gaps"]}
        check("the silent OpenCode run and the slow call (2 h for 3 turns) are both listed, longest first", kinds == {"run", "call"} and a["gaps"][0]["dur"] >= a["gaps"][-1]["dur"])
        check("a normal call is not flagged (T01 verify: 5 min for 8 turns)", all("T01 verify" not in g["where"] for g in a["gaps"]))

        print("khoảng thời gian, insight, hash:")
        w7 = an("7d")
        check("a range drops what is older (T09 is 10 days old)", "T09" not in {x["id"] for x in w7["tickets"]} and w7["kpis"]["merged"] == 3)
        check("24h keeps today's work", {"T01", "T02", "T03"} <= {x["id"] for x in an("24h")["tickets"]})
        check("insights mention the longest ticket and the silent gap", any("T03" in i["text"] or "T01" in i["text"] for i in a["insights"]) and any(i["level"] == "warn" for i in a["insights"]))
        check("the criteria list ships with the data", len(a["criteria"]) >= 8 and all(c["source"] for c in a["criteria"]))
        check("an invalid range falls back to 7d", an("../x")["range"] == "7d")
        check("the hash is stable while no file changes (no open ticket)", an("all")["hash"] == a["hash"])
        with open(".agents/logs/manager.log", "a", encoding="utf8") as f:
            f.write(f"[{at(now, -1)}] ▶ techlead: T04 lên plan [sonnet]\n")
        check("the hash changes when a log changes", an("all")["hash"] != a["hash"])

    print()
    print("OK" if not bad else "FAILED: " + ", ".join(bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
