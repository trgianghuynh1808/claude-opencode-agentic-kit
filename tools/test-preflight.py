#!/usr/bin/env python3
"""preflight: a pending task that the Tech Lead could only answer with "need more information" is asked about at once.

Cases: empty opening line ending with ":", picture mentioned without attachment (with and without accents), picture attached,
image path in the title, user already answered (plan-feedback), normal task, task not pending.

Run: python3 -I tools/test-preflight.py  (exit 0 = pass)
"""
import glob
import importlib.util
import json
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    spec = importlib.util.spec_from_file_location("room_ops_pre_mod", os.path.join(ROOT, "scripts", "room-ops.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    with tempfile.TemporaryDirectory() as d:
        os.chdir(d)
        os.makedirs(".agents/outbox")
        open(".agents/room.env", "w").write('AUTO_MODE="true"\n')

        def setup(title, state="pending", tid="T01"):
            slug = f"task-01-{mod.slugify(title)}"
            open(".agents/board.md", "w").write(
                "# Project Board: demo\n\n- **Current Phase:** RUNNING\n\n## Checklist & Tasks\n"
                f"- [ ] `{tid}` [{state}] {title} (slug: `{slug}`)\n\n## Activity Log\n")
            for f in glob.glob(".agents/outbox/*"):
                os.remove(f)
            return slug

        def state():
            return mod.tasks(mod.read_board())[0]["state"]

        slug = setup("Làm lại phần quota theo thứ tự:")
        assert mod.cmd_preflight("T01") == "ASK" and state() == "needs_info"
        assert os.path.exists(f".agents/plan-feedback/{slug}.question.md")
        out = [json.load(open(f))["text"] for f in glob.glob(".agents/outbox/*.json")]
        assert len(out) == 1 and "T01" in out[0] and "/revise T01" in out[0], out
        assert os.path.exists(".agents/notices/skip-T01-needs_info"), "the queue must not send a second notice"
        assert mod.cmd_skipped_notice() == 0 and len(glob.glob(".agents/outbox/*.json")) == 1

        slug = setup("dựa theo hình trên, hình nào có 4 mặt thì thêm vào")
        assert mod.cmd_preflight("T01") == "ASK", "picture mentioned, none attached"
        slug = setup("dung hinh nay lam can cau")
        assert mod.cmd_preflight("T01") == "ASK", "works without accents"

        slug = setup("dùng hình này làm cần câu")
        os.makedirs(".agents/attachments/T01")
        open(".agents/attachments/T01/req-1.jpg", "w").write("x")
        assert mod.cmd_preflight("T01") == "OK" and state() == "pending", "attachment present"
        os.remove(".agents/attachments/T01/req-1.jpg")

        slug = setup("dùng hình này client/assets/rod.png làm cần câu")
        assert mod.cmd_preflight("T01") == "OK", "image path in the title"

        slug = setup("dựa theo hình trên làm cần câu")
        os.makedirs(".agents/plan-feedback", exist_ok=True)
        open(f".agents/plan-feedback/{slug}.md", "w").write("## Góp ý\nđã gửi rồi\n")
        assert mod.cmd_preflight("T01") == "OK", "user already answered: never ask twice"

        setup("thêm nút xóa user vào trang admin")
        assert mod.cmd_preflight("T01") == "OK" and state() == "pending"
        setup("việc tiếp theo:", state="in_progress")
        assert mod.cmd_preflight("T01") == "OK", "only pending tasks"
    print("ok")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as e:
        print(f"FAIL: {e}")
        sys.exit(1)
