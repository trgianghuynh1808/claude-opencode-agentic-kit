#!/usr/bin/env python3
"""tools.log while a call RUNS: the daemon calls `tools-live` every few seconds on the call's event stream, so the ticket terminal shows what the
Tech Lead is doing now. Also: the call's block carries its START time (so a long verify still matches its techlead.log block on the dashboard),
the result parsers do not write the same lines a second time, and the dashboard matches old blocks (end time) as well as new ones.

Run: python3 -I tools/test-tools-live.py  (exit 0 = pass)"""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
bad = []


def check(name, ok):
    print(("  ✓ " if ok else "  ✗ ") + name)
    if not ok:
        bad.append(name)


def ev_claude(name, inp):
    return json.dumps({"type": "assistant", "message": {"content": [{"type": "tool_use", "name": name, "input": inp}]}}, ensure_ascii=False)


def ev_oc(tool, inp):
    return json.dumps({"type": "tool_use", "part": {"tool": tool, "state": {"input": inp}}}, ensure_ascii=False)


RESULT = json.dumps({"type": "result", "subtype": "success", "result": "Xong T64.", "num_turns": 3, "total_cost_usd": 0.1, "usage": {}})


def run(ops, cwd, *a, env=None, stdin=None):
    return subprocess.run(["python3", "-I", ops, *a], cwd=cwd, capture_output=True, text=True, input=stdin, env={**os.environ, **(env or {})})


with tempfile.TemporaryDirectory() as d:
    os.makedirs(f"{d}/.agents/logs")
    ops = os.path.join(ROOT, "scripts", "room-ops.py")
    stream, state = f"{d}/.agents/logs/.stream-techlead.jsonl", f"{d}/.agents/logs/.stream-techlead.state"
    tools_log = f"{d}/.agents/logs/tools.log"
    T0 = "2026-11-30 15:22:44"
    live = lambda *extra: run(ops, d, "tools-live", "techlead", "T64 verify, review, merge", stream, state, *extra, env={"CALL_T0": T0})
    read = lambda: open(tools_log, encoding="utf8").read() if os.path.exists(tools_log) else ""

    print("live:")
    open(stream, "w").write("")
    live()
    check("nothing is written before the first tool call", read() == "" )
    open(stream, "a").write(ev_claude("Bash", {"command": "npm run typecheck"}) + "\n" + ev_claude("Read", {"file_path": "/p/a.ts"}) + "\n")
    live()
    t = read()
    check("the first poll writes the header with the START time and the calls so far", t.startswith(f"━━ {T0} techlead · T64 verify, review, merge\n") and "  1. Bash   npm run typecheck" in t and "  2. Read   /p/a.ts" in t)
    live()
    check("a poll with nothing new adds nothing", read() == t)
    open(stream, "a").write(ev_claude("Bash", {"command": "npx playwright test"})[:40])   # a half-written line is not parsed yet
    live()
    check("a half-written event line waits for its newline", read() == t)
    open(stream, "a").write(ev_claude("Bash", {"command": "npx playwright test"})[40:] + "\n")
    live()
    check("later calls are appended and numbered on, under the same header", read().count("━━") == 1 and "  3. Bash   npx playwright test" in read())
    open(stream, "a").write(RESULT)   # the last line has no newline: only the flush reads it
    live("flush")
    check("flush reads the unterminated tail and writes no tool for a result event", read().count("\n") == 4)

    r = run(ops, d, "call-status", state)
    check("call-status gives the count and the latest tool call for manager.log", r.stdout.strip() == "3 tool call, gần nhất: Bash npx playwright test" and run(ops, d, "call-status", state + ".none").stdout == "")

    print("the result parser does not write it twice:")
    before = read()
    r = run(ops, d, "claude-result", "techlead", "T64 verify, review, merge", "sonnet", env={"CALL_T0": T0, "TOOLS_STATE": state},
            stdin=open(stream).read())
    check("claude-result still prints the answer and logs usage", r.stdout.strip() == "Xong T64." and os.path.exists(f"{d}/.agents/logs/usage.log"))
    check("tools.log is unchanged (the live writer owns it)", read() == before)
    os.remove(state)
    r = run(ops, d, "claude-result", "techlead", "T64 plan", "sonnet", env={"CALL_T0": "2026-11-30 10:00:00", "TOOLS_STATE": state}, stdin=open(stream).read())
    check("without a live state the parser writes the block itself, with the start time", "━━ 2026-11-30 10:00:00 techlead · T64 plan\n" in read())

    print("opencode events:")
    os.remove(tools_log)
    if os.path.exists(state):
        os.remove(state)
    open(stream, "w").write(ev_oc("read", {"filePath": "/p/CLAUDE.md"}) + "\n" + ev_oc("glob", {"pattern": "**/*.ts"}) + "\n")
    live()
    check("opencode tool events are recognised and the header says (opencode)", read().startswith(f"━━ {T0} techlead · T64 verify, review, merge (opencode)\n") and "  1. Read   /p/CLAUDE.md" in read() and "  2. Glob   **/*.ts" in read())

    print("dashboard matching:")
    sys.path.insert(0, os.path.join(ROOT, "dashboard"))
    spec = importlib.util.spec_from_file_location("dd", os.path.join(ROOT, "dashboard", "dash_data.py"))
    dd = importlib.util.module_from_spec(spec)
    os.chdir(d)
    spec.loader.exec_module(dd)
    dd.AG = f"{d}/.agents"
    open(f"{d}/.agents/logs/techlead.log", "w", encoding="utf8").write(
        "\n━━ 2026-11-30 09:00:00 ━━ T60 lên plan\nXong plan T60.\n"
        "\n━━ 2026-11-30 09:12:13 ━━ T60 verify, review, merge\nXong T60: PASS.\n"
        "\n━━ 2026-11-30 09:40:00 ━━ T61 verify, review, merge\nXong T61.\n")
    open(f"{d}/.agents/logs/tools.log", "w", encoding="utf8").write(
        "━━ 2026-11-30 09:01:00 techlead · T60 lên plan\n  1. Read   plan-a\n"
        "━━ 2026-11-30 09:32:44 techlead · T60 verify, review, merge\n  1. Bash   OLD-STYLE (end time of a 20 minute call)\n"
        "━━ 2026-11-30 09:40:00 techlead · T61 verify, review, merge\n  1. Bash   NEW-STYLE (start time)\n")
    t60, t61 = dd.log_techlead("T60"), dd.log_techlead("T61")
    p60 = dd.log_planner("T60")
    check("an old block (end time, 20 min after the start) is still shown under its call", "OLD-STYLE" in t60 and "plan-a" in p60 and "plan-a" not in t60)
    check("a new block (start time) is shown under its call", "NEW-STYLE" in t61)
    check("a block never shows under another ticket", "NEW-STYLE" not in t60 and "OLD-STYLE" not in t61)

sys.exit(1 if bad else 0)
