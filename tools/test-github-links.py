#!/usr/bin/env python3
"""GitHub links of a ticket. merge-task puts a `Task: Tnn slug` trailer on the squash commit; PUSH_STAGING=true pushes staging after the
merge (the remote here is a local bare repo reached through pushInsteadOf, so nothing touches the network); the dashboard finds the commit
(by trailer, or by the task file for old commits), says whether it is on GitHub / shipped, and links the branch and the plan file.
Run: python3 -I tools/test-github-links.py  (exit 0 = pass)"""
import importlib.util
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


def sh(*a, cwd=None):
    return subprocess.run(["git", *a], check=True, capture_output=True, text=True, cwd=cwd).stdout.strip()


def gh_info(tid):
    r = subprocess.run([sys.executable, "-I", DD, "task", tid], capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(r.stderr)
    return json.loads(r.stdout)["github"]


def board_gh():
    r = subprocess.run([sys.executable, "-I", DD, "board"], capture_output=True, text=True)
    return {t["id"]: t for t in json.loads(r.stdout)["tasks"]}


def setenv(**kv):
    env = {}
    for l in open(".agents/room.env", encoding="utf8").read().splitlines():
        if "=" in l:
            k, v = l.split("=", 1)
            env[k] = v
    env.update({k: f'"{v}"' for k, v in kv.items()})
    open(".agents/room.env", "w", encoding="utf8").write("\n".join(f"{k}={v}" for k, v in env.items()) + "\n")


def new_task(mod, n, slug, files):
    """A task on the board with its branch: a plan commit, then the given files committed."""
    board = open(".agents/board.md", encoding="utf8").read()
    board = board.replace("\n## Activity Log", f"- [ ] `T{n:02d}` [in_progress] Việc {n} (slug: `{slug}`)\n\n## Activity Log", 1) if "## Activity Log" in board else board
    open(".agents/board.md", "w", encoding="utf8").write(board)
    sh("checkout", "-q", "-b", f"task/{slug}", "staging")
    os.makedirs(".agents/tasks", exist_ok=True)
    open(f".agents/tasks/2026-11-30-{slug}.md", "w").write(f"# Task {n}\n\n## Plan\n- [x] 1. [dễ] a\n")
    sh("add", f".agents/tasks/2026-11-30-{slug}.md")
    sh("commit", "-q", "-m", f"plan: {slug}")
    for f in files:
        open(f, "w").write(f"{slug}\n")
        sh("add", f)
        sh("commit", "-q", "-m", f"feat: {f}")


def main():
    spec = importlib.util.spec_from_file_location("room_ops_gh", os.path.join(ROOT, "scripts", "room-ops.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with tempfile.TemporaryDirectory() as d:
        bare = os.path.join(d, "remote.git")
        proj = os.path.join(d, "proj")
        os.makedirs(proj)
        sh("init", "-q", "--bare", "-b", "main", bare)
        os.chdir(proj)
        sh("init", "-q", "-b", "staging")
        sh("config", "user.email", "t@t"); sh("config", "user.name", "t")
        open("a.txt", "w").write("x\n"); sh("add", "a.txt"); sh("commit", "-q", "-m", "init")
        sh("remote", "add", "origin", "https://github.com/acme/demo.git")
        sh("config", f"url.{bare}.pushInsteadOf", "https://github.com/acme/demo.git")   # pushes go to the local bare repo
        open(".agents-placeholder", "w").write("")
        os.makedirs(".agents", exist_ok=True)
        open(".git/info/exclude", "a").write(".agents/board.md\n.agents/room.env\n.agents-placeholder\n.agents/logs/\n.agents/progress/\n.agents/notices/\n")
        open(".agents/room.env", "w").write('STAGING_BRANCH="staging"\nMAIN_BRANCH="main"\nCOMMIT_LINKS="false"\n')
        open(".agents/board.md", "w").write("# Project Board: demo\n\n- **Current Phase:** RUNNING\n\n## Checklist & Tasks\n\n## Activity Log\n")

        print("trailer và push staging:")
        new_task(mod, 1, "task-01-mot", ["f1.txt"])
        r = mod.cmd_merge_task("T01", "feat: một", "- f1.txt")
        msg = sh("log", "-1", "--format=%B", "staging")
        check("the squash commit carries a `Task: Tnn slug` trailer", r.startswith("✅") and "Task: T01 task-01-mot" in msg and msg.startswith("feat: một"))
        check("by default nothing is pushed", sh("ls-remote", "--heads", bare) == "" and "Đã push" not in r)
        g = gh_info("T01")
        c = g["commit"]
        check("the dashboard finds the commit from the trailer, with its GitHub URL", c and c["full"] == sh("rev-parse", "staging") and c["url"] == f"https://github.com/acme/demo/commit/{c['full']}")
        check("not pushed: marked as not on GitHub, with the way to fix it", c["on_github"] is False and c["shipped"] is False and "push_staging" in g["hint"])
        check("the plan file at that commit is linked", any(l["kind"] == "plan" and l["url"].startswith(f"https://github.com/acme/demo/blob/{c['full']}/.agents/tasks/") for l in g["links"]))
        check("the board card gets a short GitHub chip", board_gh()["T01"]["gh"]["hash"] == c["hash"] and board_gh()["T01"]["gh"]["on_github"] is False)

        setenv(PUSH_STAGING="true")
        new_task(mod, 2, "task-02-hai", ["f2.txt"])
        r = mod.cmd_merge_task("T02", "feat: hai", "")
        check("PUSH_STAGING=true pushes staging right after the merge and says so", "Đã push staging lên GitHub" in r and "staging" in sh("ls-remote", "--heads", bare))
        c2 = gh_info("T02")["commit"]
        check("then the commit is on GitHub (origin/staging) but not shipped yet", c2["on_github"] is True and c2["shipped"] is False and "origin/staging" in c2["refs"] and gh_info("T02")["hint"] == "")
        check("T01 came along with that push (it is an ancestor of staging)", gh_info("T01")["commit"]["on_github"] is True)
        sh("push", "-q", "origin", "staging:main")
        check("after /ship (main pushed) the commit is shipped", gh_info("T02")["commit"]["shipped"] is True and gh_info("T01")["commit"]["shipped"] is True)

        print("commits sans trailer, nhánh:")
        os.chdir(proj)
        sh("checkout", "-q", "staging")
        slug = "task-03-cu"
        os.makedirs(".agents/tasks", exist_ok=True)
        open(f".agents/tasks/2026-11-01-{slug}.md", "w").write("# cũ\n")
        open("old.txt", "w").write("old\n")
        sh("add", "-A", ".agents/tasks", "old.txt")
        sh("commit", "-q", "-m", "feat: việc cũ squash không có trailer")
        old_hash = sh("rev-parse", "staging")
        open(".agents/board.md", "a").write("")
        b = open(".agents/board.md", encoding="utf8").read().replace("\n## Activity Log", f"- [x] `T03` [shipped] Cũ (slug: `{slug}`)\n\n## Activity Log", 1)
        open(".agents/board.md", "w", encoding="utf8").write(b)
        check("an old commit without a trailer is found as the one that brought the task file", gh_info("T03")["commit"]["full"] == old_hash)
        check("a clone that has not pushed it shows it as not on GitHub", gh_info("T03")["commit"]["on_github"] is False)

        sh("update-ref", "refs/remotes/origin/task/task-04-dang", "staging")
        b = open(".agents/board.md", encoding="utf8").read().replace("\n## Activity Log", "- [ ] `T04` [in_progress] Đang làm (slug: `task-04-dang`)\n\n## Activity Log", 1)
        open(".agents/board.md", "w", encoding="utf8").write(b)
        l4 = {l["kind"]: l["url"] for l in gh_info("T04")["links"]}
        check("a task branch that is on GitHub is linked, with a compare view against staging", l4["branch"] == "https://github.com/acme/demo/tree/task/task-04-dang" and l4["compare"] == "https://github.com/acme/demo/compare/staging...task/task-04-dang")
        check("an unmerged ticket has no commit link", gh_info("T04")["commit"] is None)

        print("remote không phải GitHub:")
        sh("remote", "set-url", "origin", "https://gitlab.com/acme/demo.git")
        g = gh_info("T01")
        check("no links, and a clear reason", g["repo"] == "" and g["commit"] is None and "GitHub" in g["hint"])

    print()
    print("OK" if not bad else "FAILED: " + ", ".join(bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
