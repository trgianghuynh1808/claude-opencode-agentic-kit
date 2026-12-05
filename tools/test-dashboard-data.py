#!/usr/bin/env python3
"""Dashboard data layer (dashboard/dash_data.py): ticket stage and percent, steps, pipeline and agents, the per-agent terminal text,
config validation and writes, config.sh syntax check with backup, and the upgrade readiness reasons. Runs in a temp git repo.
Run: python3 -I tools/test-dashboard-data.py  (exit 0 = pass)"""
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DD = os.path.join(ROOT, "dashboard", "dash_data.py")
bad = []


def check(name, ok):
    print(("  ✓ " if ok else "  ✗ ") + name)
    if not ok:
        bad.append(name)


def dd(*args, stdin=None):
    r = subprocess.run([sys.executable, "-I", DD, *args], capture_output=True, text=True, input=stdin)
    if r.returncode != 0:
        raise SystemExit(f"dash_data {args} failed: {r.stderr}")
    return json.loads(r.stdout)


def w(path, text):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    open(path, "w", encoding="utf8").write(text)


PLAN = """# Task: ghế

## Mục tiêu
- Ngồi được trên ghế sân

## Ý tưởng
- Dùng seatSpots

## Plan
- [x] 1. [khó] `shared/a.ts` → làm A
- [x] 2. [vừa] `server/b.ts` → làm B
- [ ] 3. [dễ] `tests/c.spec.ts` → viết test
- [ ] 4. [dễ] ~~`d.ts` bước cũ~~ (thay bằng bước 3)

## Test cases
- [ ] T1. Ngồi được — ngồi rồi đứng dậy — tests/c.spec.ts

## Test status
- Kết quả từng test:
  - T1: PASS

## Trạng thái hiện tại
Lưu ý: cổng ở x=4200

## Verify
- ok

VERIFY: PASS
"""


def main():
    with tempfile.TemporaryDirectory() as d:
        os.chdir(d)
        for c in (["init", "-q", "-b", "staging"], ["config", "user.email", "t@t"], ["config", "user.name", "t"]):
            subprocess.run(["git", *c], check=True, capture_output=True)
        w("a.txt", "x\n")
        subprocess.run(["git", "add", "a.txt"], check=True)
        subprocess.run(["git", "commit", "-q", "-m", "init"], check=True, capture_output=True)
        w(".agents/room.env", 'PROJECT_NAME="demo"\nSTAGING_BRANCH="staging"\nAUTO_MODE="true"\nPLAN_ENGINE="opencode"\nPLAN_MODEL="openai/x"\n')
        w(".agents/board.md", "# Project Board: demo\n\n- **Current Phase:** RUNNING\n\n## Checklist & Tasks\n"
          "- [ ] `T01` [in_progress] Ghế ngồi (slug: `task-01-ghe`)\n"
          "- [ ] `T02` [pending] Giao diện (slug: `task-02-ui`) (after: T01) (epic: T01)\n"
          "- [x] `T03` [shipped] Cũ (slug: `task-03-cu`)\n- [ ] `T04` [needs_info] Hỏi (slug: `task-04-hoi`)\n\n## Activity Log\n"
          "- [2026-11-30 09:00] T01: bạn duyệt plan.\n")
        w(".agents/tasks/2026-11-30-task-01-ghe.md", PLAN)
        w(".agents/logs/manager.log",
          "[2026-11-30 08:00:00] ▶ techlead: T01 lên plan [sonnet] [opencode openai/x]\n[2026-11-30 08:02:00] ✔ techlead: T01 lên plan\n"
          "[2026-11-30 08:02:01] ⚙ T01 kiểm tra plan: OK\n[2026-11-30 08:30:00] ▶ techlead: T02 lên plan [sonnet]\n")
        w(".agents/logs/techlead.log", "\n━━ 2026-11-30 08:00:00 ━━ T01 lên plan\nXong plan T01.\n\n━━ 2026-11-30 08:30:00 ━━ T02 lên plan\nXong T02.\n")
        w(".agents/logs/tools.log", "━━ 2026-11-30 08:00:03 techlead · T01 lên plan (opencode)\n  1. Read   /p/CLAUDE.md\n  2. Grep   seat\n")
        w(".agents/logs/activity.log", "\x1b[90m08:00:00\x1b[0m ▶ techlead: T01 lên plan\n08:30:00 ▶ techlead: T02 lên plan\n")
        w(".agents/logs/usage.log", json.dumps({"ts": "2026-11-30 08:02:00", "role": "techlead", "label": "T01 lên plan", "model": "openai/x", "engine": "opencode",
                                                 "turns": 5, "cost_usd": 0, "input": 100, "output": 10}) + "\n")
        w(".agents/run.log", "=== 2026-11-30 08:05:00 · bước 1–2 · opencode-go/glm\n".replace(" · opencode-go/glm\n", " · opencode-go/glm ===\n")
          + "08:05:01 +1s │ làm bước 1\n=== 2026-11-30 07:00:00 · bước 1 · cũ ===\n07:00:01 +1s │ của task khác\n")
        w(".agents/status/2026-11-30-task-01-ghe.status", "running 1\n")
        w(".agents/epics/T01.md", "# Epic T01\n\n## Bối cảnh chung và quyết định\nVườn có 6 ô\n")
        w(".agents/plan/20261130-100348.question.md", "phân tích log\n")
        w(".agents/plan/20261130-100348.answer.md", "**Tóm lại:** ổn\n")
        w(".agents/plan/20261130-100348.findings.md", "đã đọc 3 file\n")
        w(".agents/plan/20261129-090000.question.md", "câu hỏi cũ\n")
        w(".agents/logs/ops.log", "ok 1\nlỗi: git push failed\nok 2\n")
        with open(".agents/logs/manager.log", "a", encoding="utf8") as fh:
            fh.write("[2026-11-30 09:10:00] ▶ planner: T04 sửa plan theo góp ý [sonnet]\n[2026-11-30 09:12:00] ✔ planner: T04 sửa plan theo góp ý\n")
        with open(".agents/logs/planner.log", "w", encoding="utf8") as fh:
            fh.write("\n━━ 2026-11-30 09:10:00 ━━ T04 sửa plan theo góp ý\nĐã sửa plan T04.\n")
        with open(".agents/logs/usage.log", "a", encoding="utf8") as fh:
            fh.write(json.dumps({"ts": "2026-11-30 09:12:00", "role": "planner", "label": "T04 sửa plan theo góp ý", "model": "sonnet", "turns": 4, "cost_usd": 0.2, "input": 50, "output": 5}) + "\n")

        print("board:")
        b = dd("board")
        t = {x["id"]: x for x in b["tasks"]}
        check("project name, phase and auto mode", b["project"] == "demo" and b["phase"] == "RUNNING" and b["auto_mode"] is True)
        check("in_progress with 2 of 3 real steps (the crossed-out step does not count) is in the code stage at 15+40%",
              t["T01"]["stage"] == "code" and t["T01"]["steps_done"] == 2 and t["T01"]["steps_total"] == 3 and t["T01"]["percent"] == 55)
        check("a task that waits for T01 is held and shows its epic", t["T02"]["held"] is True and t["T02"]["after"] == ["T01"] and t["T02"]["epic"] == "T01")
        check("shipped is 100%", t["T03"]["stage"] == "shipped" and t["T03"]["percent"] == 100 and t["T03"]["done"])
        check("needs_info waits for the user", t["T04"]["waiting_user"] is True and t["T04"]["stage"] == "plan")

        print("ticket:")
        k = dd("task", "T01")
        check("goal, steps with levels, replaced step marked", "Ngồi được" in k["goal"] and [s["level"] for s in k["steps"]] == ["khó", "vừa", "dễ", "dễ"] and k["steps"][3]["replaced"])
        check("test case with its status", k["tests"][0]["id"] == "T1" and k["tests"][0]["status"] == "PASS" and k["tests"][0]["file"] == "tests/c.spec.ts")
        check("notes picked from the task file", k["notes"] == ["Lưu ý: cổng ở x=4200"])
        pl = {p["key"]: p for p in k["pipeline"]}
        check("pipeline: plan done (2m), code active", pl["plan"]["status"] == "done" and pl["plan"]["duration"] == "2m00s" and pl["code"]["status"] == "active")
        ag = {a["key"]: a for a in k["agents"]}
        check("agents: dev is working, the Planner (not the Tech Lead) shows who planned, from a legacy techlead-role row", ag["dev"]["status"] == "working" and "opencode openai/x" in ag["planner"]["detail"] and ag["planner"]["calls"] == 1 and ag["techlead"]["calls"] == 0)
        check("usage summed for the ticket", k["usage"]["calls"] == 1 and k["usage"]["input"] == 100)
        check("hand-offs include the daemon events and the board log line", any("kiểm tra plan" in h["text"] for h in k["handoffs"]) and any(h.get("board") for h in k["handoffs"]))
        check("unknown ticket is an error", "error" in dd("task", "T99"))
        check("the whole plan file and the epic file come with the ticket", "## Mục tiêu" in k["plan_md"] and dd("task", "T02")["epic_md"].startswith("# Epic T01"))

        k2 = dd("task", "T04")
        ev = [h["text"] for h in k2["handoffs"]]
        check("new-format planner events are parsed (hand-offs name the Planner)", any(x.startswith("Planner bắt đầu: sửa plan") for x in ev))
        check("planner log of the new format is shown, Tech Lead log empty for T04", "Đã sửa plan T04." in dd("log", "planner", "T04")["text"])
        check("planner has its call and the Tech Lead none", {a["key"]: a for a in k2["agents"]}["planner"]["calls"] == 1 and {a["key"]: a for a in k2["agents"]}["techlead"]["calls"] == 0)

        print("terminal của từng agent:")
        tl = dd("log", "techlead", "T01")["text"]
        pn = dd("log", "planner", "T01")["text"]
        check("planner: the plan call (legacy techlead.log) with its tool lines, not T02's", "T01 lên plan (opencode)" in pn and "Read   /p/CLAUDE.md" in pn and "Xong plan T01." in pn and "T02" not in pn)
        check("tech lead: a plan call no longer shows up under the Tech Lead", "chưa có log" in tl)
        dv = dd("log", "dev", "T01")["text"]
        check("dev: only the OpenCode run inside T01's code window", "làm bước 1" in dv and "của task khác" not in dv)
        mg = dd("log", "manager", "T01")["text"]
        check("manager: only lines of the ticket", "T01 lên plan" in mg and "T02" not in mg)
        ac = dd("log", "activity", "T01")["text"]
        check("activity: filtered and keeps the colours", "T01 lên plan" in ac and "T02" not in ac and "\x1b[90m" in ac)
        r1 = dd("log", "manager", "T01")
        check("the etag lets the client skip unchanged logs", dd("log", "manager", "T01", r1["etag"]).get("unchanged") is True)
        check("a ticket without log says so", "chưa có log" in dd("log", "techlead", "T04")["text"])
        check("a bad agent is an error", "error" in dd("log", "nope", "T01"))

        print("các loại log:")
        lg = {x["key"]: x for x in dd("logs")["logs"]}
        check("only the logs that exist are listed, with size and age", {"activity", "manager", "techlead", "tools", "run", "usage", "ops"} <= set(lg) and "plan" not in lg and lg["ops"]["size"] > 0 and lg["ops"]["age"] >= 0)
        f = dd("logfile", "ops", "100000", "", "", "0", "0")
        check("a log is returned whole when it is small", f["text"] == "ok 1\nlỗi: git push failed\nok 2" and f["lines"] == 3 and f["from_start"] is True)
        check("filter by text (case-insensitive) and by regex", dd("logfile", "ops", "100000", "", "OK 2", "0", "0")["text"] == "ok 2" and dd("logfile", "ops", "100000", "", "ok [12]", "0", "0")["shown"] == 2)
        check("an invalid regex falls back to plain text instead of failing", "text" in dd("logfile", "ops", "100000", "", "([", "0", "0"))
        check("'only errors' keeps the lines with ⚠ ✘ lỗi fail ...", dd("logfile", "ops", "100000", "", "", "1", "0")["text"] == "lỗi: git push failed")
        big = "".join(f"dòng số {i}\n" for i in range(40000))
        w(".agents/logs/plan.log", big)
        t = dd("logfile", "plan", "20000", "", "", "0", "0")
        check("a big log is cut to its end, on a line boundary", t["from_start"] is False and t["text"].splitlines()[-1] == "dòng số 39999" and t["text"].splitlines()[0].startswith("dòng số "))
        pu = dd("logfile", "usage", "100000", "", "", "0", "1")["text"]
        check("usage.log can be shown as one readable line per call", "techlead" in pu and "T01 lên plan" in pu and "opencode" in pu and not pu.startswith("{"))
        e1 = dd("logfile", "ops", "100000", "", "", "0", "0")["etag"]
        check("the etag changes with the options and lets the client skip unchanged logs", dd("logfile", "ops", "100000", e1, "", "0", "0").get("unchanged") is True and dd("logfile", "ops", "100000", e1, "x", "0", "0").get("unchanged") is None)
        check("an unknown log key is an error", "error" in dd("logfile", "../etc/passwd", "1000", "", "", "0", "0"))
        check("a log that does not exist is reported as missing", dd("logfile", "manager.err", "1000", "", "", "0", "0").get("missing") is True)

        print("/plan hỏi đáp:")
        pl = dd("plans")["plans"]
        check("questions listed newest first, with the answered flag", [x["id"] for x in pl] == ["20261130-100348", "20261129-090000"] and pl[0]["answered"] and not pl[1]["answered"] and pl[0]["when"] == "2026-11-30 10:03:48")
        it = dd("plan-item", "20261130-100348")
        check("one question with its answer and findings", it["question"] == "phân tích log" and "Tóm lại" in it["answer"] and it["findings"] == "đã đọc 3 file")
        check("a bad id (path traversal) or an unknown id is an error", "error" in dd("plan-item", "../../etc/passwd") and "error" in dd("plan-item", "20200101-000000"))

        print("config:")
        c = dd("config")
        items = {i["key"]: i for i in c["items"]}
        check("every editable setting is listed with value and default", items["PLAN_ENGINE"]["value"] == "opencode" and items["MAX_FIX_CYCLES"]["value"] == "2" and not items["MAX_FIX_CYCLES"]["set"])
        check("read-only info is separate", {"key": "PROJECT_NAME", "value": "demo"} in c["readonly"])
        check("a bool, an enum, an int and a model are accepted", all(dd("config-set", *kv)["ok"] for kv in
              [("KEEP_AWAKE", "false"), ("PLAN_APPROVAL", "ask"), ("MAX_FIX_CYCLES", "4"), ("PLAN_MODEL", "openai/gpt-6.2-sol")]))
        env = open(".agents/room.env", encoding="utf8").read()
        check("they are written to room.env", 'KEEP_AWAKE="false"' in env and 'PLAN_APPROVAL="ask"' in env and 'MAX_FIX_CYCLES="4"' in env and "gpt-6.2-sol" in env)
        check("and logged on the board", "dashboard: MAX_FIX_CYCLES" in open(".agents/board.md", encoding="utf8").read())
        check("out of range, wrong enum, bad model, unknown key are refused", not any(dd("config-set", *kv)["ok"] for kv in
              [("MAX_FIX_CYCLES", "99"), ("PLAN_APPROVAL", "maybe"), ("PLAN_MODEL", "a b;rm -rf"), ("TELEGRAM_TOPIC_ID", "9"), ("KEEP_AWAKE", "yes please")]))
        check("room.env was not touched by the refused ones", 'TELEGRAM_TOPIC_ID="9"' not in open(".agents/room.env", encoding="utf8").read())

        print("config.sh:")
        w(".agents/config.sh", "MODELS=(a b c)\n")
        r = dd("config-sh-write", stdin="MODELS=(x y z)\nVERIFY_URL=\"http://x\"\n")
        check("a valid script is saved and the old one kept as a backup", r["ok"] and "MODELS=(x y z)" in open(".agents/config.sh").read() and open(r["backup"]).read() == "MODELS=(a b c)\n")
        r = dd("config-sh-write", stdin="MODELS=(x y z\nif then\n")
        check("a syntax error is refused and the file stays as it was", not r["ok"] and "MODELS=(x y z)" in open(".agents/config.sh").read())

        print("upgrade readiness:")
        rd = dd("readiness")
        check("busy: auto mode on, OpenCode running, a task in progress", not rd["ready"] and any("AUTO_MODE" in x for x in rd["reasons"]) and any("OpenCode đang chạy" in x for x in rd["reasons"]) and any("T01" in x for x in rd["reasons"]))
        check("a dirty tree is reported", any("chưa commit" in x for x in rd["reasons"]))
        check("tasks waiting for the user are listed apart", rd["waiting_for_you"] == ["T04"])

    print()
    print("OK" if not bad else "FAILED: " + ", ".join(bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
