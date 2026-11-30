#!/usr/bin/env python3
"""Epics: a long request is split into ordered tasks that use each other's results.
Covers the board tail "(after: ...) (epic: ...)", AUTO_SPLIT=smart and /epic, the split answer check, the expansion on the board
(numbering, order, epic file, attachments), dependency gating (OK/WAIT/DEAD), the context handed to the planner of a later task,
the one-time "held" notice and the fallbacks (one task after all, a failed split).

Loads scripts/room-ops.py by path and runs in a temp git repo.
Run: python3 -I tools/test-epic.py  (exit 0 = pass)
"""
import glob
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


def sh(*a):
    return subprocess.run(["git", *a], check=True, capture_output=True, text=True).stdout.strip()


def board():
    return open(".agents/board.md", encoding="utf8").read()


def outbox_text():
    out = ""
    for f in sorted(glob.glob(".agents/outbox/*.json")):
        out += json.load(open(f, encoding="utf8")).get("text", "") + "\n"
    return out


def set_env(**kv):
    lines = {}
    for l in open(".agents/room.env", encoding="utf8").read().splitlines():
        if "=" in l:
            k, v = l.split("=", 1)
            lines[k] = v
    for k, v in kv.items():
        lines[k] = f'"{v}"'
    open(".agents/room.env", "w", encoding="utf8").write("\n".join(f"{k}={v}" for k, v in lines.items()) + "\n")


ANSWER = """Mình đã đọc repo. Kết quả:
```json
{"shared": "Vườn có 6 ô. Một ô: trống, đã gieo, chín.", "tasks": [
  {"title": "Mô hình dữ liệu vườn và luật gieo trồng ở shared/server", "detail": "Tạo shared/src/farm.ts: FarmSave, FarmAction.", "after": []},
  {"title": "Giao diện vườn ở client và cổng vào", "detail": "FarmView dùng FarmSave của task trước.", "after": [1]},
  {"title": "Test e2e cho vườn", "detail": "Đọc Selectors của giao diện.", "after": [1, 2]}
]}
```"""


def main():
    spec = importlib.util.spec_from_file_location("room_ops_epic_mod", os.path.join(ROOT, "scripts", "room-ops.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with tempfile.TemporaryDirectory() as d:
        os.chdir(d)
        sh("init", "-q", "-b", "staging")
        sh("config", "user.email", "t@t")
        sh("config", "user.name", "t")
        os.makedirs(".agents/tasks")
        os.makedirs(".agents/outbox")
        open("a.txt", "w").write("one\n")
        sh("add", "a.txt")
        sh("commit", "-q", "-m", "init")
        open(".git/info/exclude", "a").write(".agents/\n")
        open(".agents/room.env", "w").write('STAGING_BRANCH="staging"\nMAIN_BRANCH="staging"\nAUTO_SPLIT="smart"\nSPLIT_MIN_CHARS="120"\n')
        open(".agents/board.md", "w").write("# Project Board: demo\n\n- **Staging Branch:** staging\n- **Current Phase:** IDLE\n\n## Checklist & Tasks\n\n## Activity Log\n")

        print("board line tail:")
        line = "- [ ] `T58` [pending] Giao diện (slug: `task-58-giao-dien`) (after: T57, T56) (epic: T57)"
        t = mod.tasks([line])[0]
        check("(after: ...) and (epic: ...) are parsed", t["after"] == ["T57", "T56"] and t["epic"] == "T57" and t["slug"] == "task-58-giao-dien")
        check("a plain line still parses with no tail", mod.tasks(["- [ ] `T01` [pending] x (slug: `task-01-x`)"])[0]["after"] == [])
        ls = [line]
        mod.set_state(ls, "T58", "planning")
        check("changing the state keeps the tail", ls[0].endswith("(slug: `task-58-giao-dien`) (after: T57, T56) (epic: T57)") and "[planning]" in ls[0])

        print("giao việc (AUTO_SPLIT=smart):")
        short_item = "Đổi màu nút bán hàng"
        long_item = "Tôi muốn làm game nông trại, ý tưởng là kế bên hồ câu cá sẽ có vườn rau, người chơi tự mua hạt giống, gieo, tưới, thu hoạch và bán lại ở cửa hàng, có sâu bệnh và nhân viên"
        mod.cmd_auto(short_item + "\n" + long_item + "\nXóa nút thừa")
        b = board()
        check("a short line is a normal pending task", "`T01` [pending] " + short_item in b and "`T03` [pending] Xóa nút thừa" in b)
        check("a long line becomes a [splitting] request", "`T02` [splitting] Tôi muốn làm game nông trại" in b)
        check("the verbatim request is kept for the splitter", mod.epic_request_text("T02").startswith("Tôi muốn làm game nông trại"))
        set_env(AUTO_SPLIT="lines")
        mod.cmd_auto(long_item)
        check("AUTO_SPLIT=lines never splits", "`T04` [pending] Tôi muốn" in board())
        r = mod.cmd_epic("Làm hệ thống mua bán\nvà kho đồ\nrồi báo cáo doanh thu")
        check("/epic splits whatever the length (and keeps the whole message)", "`T05` [splitting]" in board() and "kho đồ" in mod.epic_request_text("T05"))
        check("/epic with no text explains itself", "Cách dùng" in mod.cmd_epic("  "))

        print("kiểm tra câu trả lời của Tech Lead:")
        shared, items = mod.parse_split_json(ANSWER)
        check("a fenced JSON answer is read", len(items) == 3 and items[2]["after"] == [1, 2] and "6 ô" in shared)

        def bad_answer(txt):
            try:
                mod.parse_split_json(txt)
                return False
            except ValueError:
                return True

        check("no JSON is refused", bad_answer("xin lỗi, mình không tách được"))
        check("a forward dependency is refused", bad_answer(json.dumps({"tasks": [{"title": "Task một dài đủ", "after": [2]}, {"title": "Task hai dài đủ", "after": []}]})))
        check("more than 8 tasks is refused", bad_answer(json.dumps({"tasks": [{"title": f"Task số {i} dài đủ", "after": []} for i in range(9)]})))
        check("a too short title is refused", bad_answer(json.dumps({"tasks": [{"title": "x", "after": []}]})))

        print("tách T02 trên board:")
        os.makedirs(".agents/attachments/T02")
        open(".agents/attachments/T02/mock.png", "w").write("png")
        r = mod.cmd_expand_epic("T02", ANSWER)
        b = board()
        check("OK 3", r == "OK 3")
        ts = {t["id"]: t for t in mod.tasks(mod.read_board())}
        order = [t["id"] for t in mod.tasks(mod.read_board())]
        check("the request keeps its id as subtask 1 (pending, no deps, epic T02)", ts["T02"]["state"] == "pending" and ts["T02"]["after"] == [] and ts["T02"]["epic"] == "T02")
        new_ids = [i for i in order if i not in ("T01", "T02", "T03", "T04", "T05")]
        check("two new tasks get fresh numbers", len(new_ids) == 2 and all(int(i[1:]) > 5 for i in new_ids))
        check("order on the board: subtasks right after T02, before T03", order.index("T02") + 1 == order.index(new_ids[0]) and order.index(new_ids[1]) + 1 == order.index("T03"))
        check("dependencies point at the right tasks", ts[new_ids[0]]["after"] == ["T02"] and ts[new_ids[1]]["after"] == ["T02", new_ids[0]])
        check("the slug number matches the id", ts["T02"]["slug"].startswith("task-02-") and ts[new_ids[0]]["slug"].startswith(f"task-{int(new_ids[0][1:]):02d}-"))
        check("the other epic /epic request T05 is untouched", ts["T05"]["state"] == "splitting")
        epic = open(".agents/epics/T02.md", encoding="utf8").read()
        check("epic file has the request, the shared decisions and each task", "## Yêu cầu gốc" in epic and "Tôi muốn làm game nông trại" in epic
              and "Vườn có 6 ô" in epic and f"### {new_ids[1]} ·" in epic and "Phụ thuộc: T02, " + new_ids[0] in epic)
        check("pictures are copied to every subtask", all(os.path.exists(f".agents/attachments/{i}/mock.png") for i in new_ids))
        check("the user gets a card with the breakdown", "tách **T02** thành **3 việc**" in outbox_text() and f"(sau T02, {new_ids[0]})" in outbox_text())
        check("expanding twice is refused (state is no longer splitting)", mod.cmd_expand_epic("T02", ANSWER).startswith("FAIL"))
        check("/status shows what a task waits for", "· sau T02" in mod.status_text())

        print("thứ tự và phụ thuộc:")
        a, c = new_ids
        check("task whose dependency is pending waits", mod.cmd_deps_ok(a) == "WAIT" and mod.cmd_deps_ok(c) == "WAIT")
        check("a task without dependencies is always OK", mod.cmd_deps_ok("T02") == "OK" and mod.cmd_deps_ok("T01") == "OK")
        lines = mod.read_board()
        mod.set_state(lines, "T02", "done")
        mod.write_board(lines)
        check("dependency done: the next one is OK, the one after still waits", mod.cmd_deps_ok(a) == "OK" and mod.cmd_deps_ok(c) == "WAIT")
        lines = mod.read_board()
        mod.set_state(lines, a, "needs_info")
        mod.write_board(lines)
        check("dependency waiting for the user: DEAD (held, not run)", mod.cmd_deps_ok(c) == "DEAD")
        mod.cmd_held_notice()
        mod.cmd_held_notice()
        check("the user is told once which task is held and why", outbox_text().count(f"**{c}** cần kết quả của **{a}**") == 1)
        lines = mod.read_board()
        mod.set_state(lines, a, "BLOCKED")
        mod.write_board(lines)
        check("dependency BLOCKED: DEAD too", mod.cmd_deps_ok(c) == "DEAD")
        lines = mod.read_board()
        mod.set_state(lines, a, "cancelled")
        mod.write_board(lines)
        check("dependency cancelled: DEAD too", mod.cmd_deps_ok(c) == "DEAD")
        lines = mod.read_board()
        mod.set_state(lines, a, "done")
        mod.write_board(lines)
        check("both done: everything OK", mod.cmd_deps_ok(c) == "OK")

        print("bối cảnh cho task sau:")
        slug_a = ts[a]["slug"]
        open(f".agents/tasks/2026-01-01-{slug_a}.md", "w", encoding="utf8").write(
            "# Task: giao diện\n\n## Mục tiêu\n- Vẽ vườn rau cạnh hồ\n\n## Quyết định đã chốt\n- FarmView nhận FarmSave\n\n## Plan\n- [x] 1. [vừa] a\n\n"
            "## Trạng thái hiện tại\nBước 1 xong.\nSelectors: #farm-panel, [data-plot]\nLưu ý: cổng ở x=4200\n")
        ctx = mod.cmd_epic_context(c)
        check("context names the epic and its shared decisions", "epic T02" in ctx and "Vườn có 6 ô" in ctx)
        check("context carries this task's part of the epic", "Đọc Selectors" in ctx)
        check("context carries what the previous task left (goal, decision, selectors, notes)",
              "Vẽ vườn rau cạnh hồ" in ctx and "FarmView nhận FarmSave" in ctx and "#farm-panel" in ctx and "cổng ở x=4200" in ctx)
        check("context says the code is already on the staging branch", "đã merge vào 'staging'" in ctx)
        check("a plain task has no context", mod.cmd_epic_context("T01") == "" and mod.cmd_epic_context("T99") == "")
        check("context is bounded", len(ctx) <= 7000)

        print("không tách được:")
        r = mod.cmd_expand_epic("T05", "không có json")
        check("a bad answer is FAIL and the board is untouched", r.startswith("FAIL") and ts["T05"]["state"] == "splitting" and "`T05` [splitting]" in board())
        mod.cmd_split_fail("T05", r)
        check("split-fail keeps it as ONE pending task and says so", "`T05` [pending]" in board() and "chưa tách được **T05**" in outbox_text())
        set_env(AUTO_SPLIT="smart")
        mod.cmd_auto(long_item)
        t7 = [t for t in mod.tasks(mod.read_board()) if t["state"] == "splitting"][0]["id"]
        r = mod.cmd_expand_epic(t7, json.dumps({"shared": "", "tasks": [{"title": "Một việc duy nhất thôi", "detail": "", "after": []}]}))
        check("a single task answer: no epic, original wording kept", r == "OK 1" and f"`{t7}` [pending] Tôi muốn làm game nông trại" in board()
              and not os.path.exists(f".agents/epics/{t7}.md"))

    print()
    print("OK" if not bad else "FAILED: " + ", ".join(bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
