#!/usr/bin/env python3
"""start-task and merge-task: branch creation, one squash commit on staging, board [done] + Activity Log, and the error paths
(empty branch, conflict, unknown task) leave the board and staging untouched.

Loads scripts/room-ops.py by path and runs in a temp git repo.
Run: python3 -I tools/test-task-ops.py  (exit 0 = pass)
"""
import importlib.util
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SLUG = "task-01-demo"


def sh(*a):
    return subprocess.run(["git", *a], check=True, capture_output=True, text=True).stdout.strip()


def board_text():
    return open(".agents/board.md", encoding="utf8").read()


def main():
    spec = importlib.util.spec_from_file_location("room_ops_task_mod", os.path.join(ROOT, "scripts", "room-ops.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with tempfile.TemporaryDirectory() as d:
        os.chdir(d)
        sh("init", "-q", "-b", "staging")
        sh("config", "user.email", "t@t")
        sh("config", "user.name", "t")
        os.makedirs(".agents/tasks")
        open("a.txt", "w").write("one\n")
        sh("add", "a.txt")
        sh("commit", "-q", "-m", "init")
        open(".agents/room.env", "w").write('STAGING_BRANCH="staging"\n')
        open(".agents/board.md", "w").write(
            "# Project Board: demo\n\n- **Current Phase:** RUNNING\n\n## Checklist & Tasks\n"
            f"- [ ] `T01` [in_progress] add a line (slug: `{SLUG}`)\n\n## Activity Log\n")
        open(".git/info/exclude", "a").write(".agents/\n")   # board and room.env are not part of the repo, like in a real room

        # start-task: branch cut from staging, path of the plan file printed
        r = mod.cmd_start_task(SLUG)
        assert r.startswith(f"OK: task/{SLUG} .agents/tasks/") and r.endswith(f"-{SLUG}.md"), r
        assert sh("branch", "--show-current") == f"task/{SLUG}"
        assert mod.cmd_start_task(SLUG).startswith("OK:"), "running it again (revise) must reuse the branch"

        # merge-task on a branch with no change: error, task stays in_progress
        r = mod.cmd_merge_task("T01", "feat: nothing")
        assert r.startswith("ERROR") and "[in_progress]" in board_text(), r
        assert sh("branch", "--show-current") == "staging"

        # real change on the task branch (two commits, must end up as ONE commit on staging)
        sh("checkout", "-q", f"task/{SLUG}")
        open("a.txt", "a").write("two\n")
        sh("commit", "-qam", "step 1")
        open("b.txt", "w").write("b\n")
        sh("add", "b.txt")
        sh("commit", "-q", "-m", "step 2")
        before = sh("rev-list", "--count", "staging")
        assert mod.cmd_merge_task("T09", "x").startswith("ERROR"), "unknown task"
        r = mod.cmd_merge_task("T01", "feat(demo): add a line", "- a.txt, b.txt", "Verify none PASS (typecheck)")
        assert r.startswith("✅"), r
        assert sh("rev-list", "--count", "staging") == str(int(before) + 1), "exactly one new commit"
        assert sh("log", "-1", "--format=%s", "staging") == "feat(demo): add a line"
        assert "- a.txt, b.txt" in sh("log", "-1", "--format=%b", "staging")
        assert sh("branch", "--list", f"task/{SLUG}") == "", "task branch deleted"
        assert os.path.exists("b.txt") and sh("status", "--porcelain") == "", "files merged, tree clean"
        b = board_text()
        assert "- [x] `T01` [done]" in b and "T01: Verify none PASS (typecheck), đã squash vào staging" in b, b

        # conflict: staging changed the same line after the branch was cut
        open(".agents/board.md", "w").write(b.replace("[done]", "[in_progress]").replace("[x]", "[ ]"))
        sh("checkout", "-q", "-b", f"task/{SLUG}")
        open("a.txt", "w").write("branch side\n")
        sh("commit", "-qam", "branch edit")
        sh("checkout", "-q", "staging")
        open("a.txt", "w").write("staging side\n")
        sh("commit", "-qam", "staging edit")
        head = sh("rev-parse", "HEAD")
        r = mod.cmd_merge_task("T01", "feat: conflict")
        assert r.startswith("ERROR"), r
        assert sh("rev-parse", "HEAD") == head and sh("status", "--porcelain") == "", "staging left untouched after a conflict"
        assert "[in_progress]" in board_text() and sh("branch", "--list", f"task/{SLUG}"), "task not marked done, branch kept"
    print("ok")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as e:
        print(f"FAIL: {e}")
        sys.exit(1)
