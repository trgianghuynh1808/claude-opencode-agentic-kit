#!/usr/bin/env python3
"""cmd_ship: what "shipped" means per project (room.env SHIP_PUSH and SHIP_COMMAND).

Loads scripts/room-ops.py by path, mocks the board, and runs the real cmd_ship in a temp git repo with a bare remote:
- default: merge staging into main and push main (unchanged behaviour of every existing room)
- SHIP_PUSH=false: merge only, the remote's main does not move
- SHIP_COMMAND: runs once from the project root after a good merge + push, no shell; a failing command is reported and the ship stays done
- SHIP_COMMAND does not run when the push failed

Run: python3 -I tools/test-ship-command.py  (exit 0 = pass)
"""
import importlib.util
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def sh(*a, cwd=None):
    return subprocess.run(["git", *a], check=True, capture_output=True, text=True, cwd=cwd).stdout.strip()


def load():
    spec = importlib.util.spec_from_file_location("room_ops_ship_cmd", os.path.join(ROOT, "scripts", "room-ops.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def scenario(env, break_remote=False):
    """Returns (message, remote_main_sha_before, remote_main_sha_after, project_dir_files)."""
    mod = load()
    with tempfile.TemporaryDirectory() as d:
        remote, proj = os.path.join(d, "remote.git"), os.path.join(d, "proj")
        sh("init", "-q", "--bare", "-b", "main", remote)
        os.makedirs(proj)
        sh("init", "-q", "-b", "main", cwd=proj)
        for k, v in (("user.email", "t@t"), ("user.name", "t")):
            sh("config", k, v, cwd=proj)
        sh("remote", "add", "origin", remote, cwd=proj)
        open(os.path.join(proj, "a.txt"), "w").write("1")
        sh("add", "-A", cwd=proj)
        sh("commit", "-q", "-m", "init", cwd=proj)
        sh("push", "-q", "-u", "origin", "main", cwd=proj)
        sh("checkout", "-q", "-b", "staging", cwd=proj)
        open(os.path.join(proj, "b.txt"), "w").write("2")
        sh("add", "-A", cwd=proj)
        sh("commit", "-q", "-m", "feature", cwd=proj)
        before = sh("rev-parse", "main", cwd=remote)
        if break_remote:
            sh("remote", "set-url", "--push", "origin", os.path.join(d, "missing.git"), cwd=proj)
        os.chdir(proj)
        task = {"id": "T1", "title": "feature", "state": "done", "slug": "task-1-feature"}
        mod.read_board = lambda: []
        mod.write_board = lambda lines: None
        mod.get_phase = lambda lines: "AWAITING_SHIP_APPROVAL"
        mod.read_env = lambda: dict(env)
        mod.adopt_plan_files = lambda lines, stg: []
        mod.tasks = lambda lines: [task]
        mod.timeline_block = lambda shipping: ""
        mod.set_state = lambda *a, **k: None
        mod.set_header = lambda *a, **k: None
        mod.log_line = lambda *a, **k: None
        mod.cleanup_after_ship = lambda lines, keep: ""
        msg = mod.cmd_ship()
        after = sh("rev-parse", "main", cwd=remote)
        files = set(os.listdir(proj))
        merged = "b.txt" in sh("ls-tree", "--name-only", "main", cwd=proj)
        os.chdir(ROOT)
    return msg, before, after, files, merged


def main():
    msg, before, after, files, merged = scenario({})
    assert merged and after != before, f"default must merge and push main: {msg}"
    assert "ship-marker" not in files, "no SHIP_COMMAND, nothing extra runs"

    msg, before, after, files, merged = scenario({"SHIP_PUSH": "false"})
    assert merged, "SHIP_PUSH=false still merges locally"
    assert after == before, "SHIP_PUSH=false must not move the remote main"
    assert "SHIP_PUSH=false" in msg, msg

    msg, before, after, files, merged = scenario({"SHIP_COMMAND": "touch ship-marker"})
    assert after != before and "ship-marker" in files, f"SHIP_COMMAND runs from the project root after the push: {msg}"
    assert "✅ Đã chạy lệnh sau ship" in msg, msg

    msg, before, after, files, merged = scenario({"SHIP_COMMAND": "touch ship-marker", "SHIP_PUSH": "false"})
    assert "ship-marker" in files and after == before, "SHIP_COMMAND also runs when SHIP_PUSH=false (nothing to wait for)"

    msg, before, after, files, merged = scenario({"SHIP_COMMAND": "false"})
    assert merged and after != before and "⚠️ Lệnh sau ship lỗi" in msg, f"a failing command is reported, the ship stays: {msg}"

    msg, before, after, files, merged = scenario({"SHIP_COMMAND": "no-such-command-xyz"})
    assert merged and "⚠️ SHIP_COMMAND không chạy được" in msg, msg

    msg, before, after, files, merged = scenario({"SHIP_COMMAND": "touch ship-marker"}, break_remote=True)
    assert merged and "push bị lỗi" in msg and "ship-marker" not in files, f"no SHIP_COMMAND after a failed push: {msg}"

    msg, before, after, files, merged = scenario({"SHIP_COMMAND": "touch 'unterminated"})
    assert merged and "không đọc được" in msg, msg
    print("ok")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as e:
        print(f"FAIL: {e}")
        sys.exit(1)
