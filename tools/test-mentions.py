#!/usr/bin/env python3
"""@mentions in /task and /revise (and /ls): a file or folder on this machine is copied into attachments/<id>/.
Covers the allowed roots, name search and ranking, quoted paths, trailing punctuation, ambiguity, the size cap, what is never copied
(hidden files, secrets, symlinks, zip-slip), .zip unpacking, /ls, the ATTACH_ROOTS validation and the end to end /task and /revise.

Loads scripts/room-ops.py by path and runs in a temp git repo with a fake HOME.
Run: python3 -I tools/test-mentions.py  (exit 0 = pass)
"""
import glob
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
bad = []


def check(name, ok):
    print(("  ✓ " if ok else "  ✗ ") + name)
    if not ok:
        bad.append(name)


def sh(*a):
    return subprocess.run(["git", *a], check=True, capture_output=True, text=True).stdout.strip()


def outbox_text():
    out = ""
    for f in sorted(glob.glob(".agents/outbox/*.json")):
        out += json.load(open(f, encoding="utf8")).get("text", "") + "\n"
    return out


def write(path, data=b"x"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "wb").write(data if isinstance(data, bytes) else data.encode())


def main():
    with tempfile.TemporaryDirectory() as tmp:
        home = os.path.realpath(os.path.join(tmp, "home"))
        os.environ["HOME"] = home
        pack = f"{home}/Downloads/Succulents & Cacti (Free!)"
        write(f"{pack}/GLB/Aloe_Cream.glb", b"g" * 1000)
        write(f"{pack}/README.txt", "pack readme")
        write(f"{pack}/.DS_Store")
        write(f"{pack}/id_rsa", "secret")
        write(f"{pack}/Textures/a.png")
        os.symlink(f"{home}/.ssh-secret", f"{pack}/link-out")   # dangling or not, a symlink is never copied
        write(f"{home}/.ssh-secret", "top secret")
        with zipfile.ZipFile(f"{home}/Downloads/Succulents & Cacti (Free!).zip", "w") as z:
            z.writestr("Aloe/README.txt", "z")
            z.writestr("../evil.txt", "evil")
            z.writestr("Aloe/.hidden", "h")
        write(f"{home}/Downloads/mockup.png")
        write(f"{home}/Downloads/notes/old.txt", "old")
        write(f"{home}/Downloads/Brief.pdf")
        write(f"{home}/Desktop/Mock Two.png")
        write(f"{home}/.ssh/id_rsa", "key")
        write(f"{home}/Documents/private.txt", "p")
        write(f"{home}/Downloads/big.bin", b"b" * (2 * 1024 * 1024))

        spec = importlib.util.spec_from_file_location("room_ops_mentions_mod", os.path.join(ROOT, "scripts", "room-ops.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)

        work = os.path.join(tmp, "room")
        os.makedirs(work)
        os.chdir(work)
        sh("init", "-q", "-b", "staging")
        sh("config", "user.email", "t@t")
        sh("config", "user.name", "t")
        os.makedirs(".agents/tasks")
        os.makedirs(".agents/outbox")
        open("a.txt", "w").write("one\n")
        sh("add", "a.txt")
        sh("commit", "-q", "-m", "init")
        open(".git/info/exclude", "a").write(".agents/\n")
        open(".agents/room.env", "w").write('STAGING_BRANCH="staging"\nMAIN_BRANCH="staging"\nAUTO_SPLIT="lines"\n')
        open(".agents/board.md", "w").write("# Project Board: demo\n\n- **Staging Branch:** staging\n- **Current Phase:** IDLE\n\n## Checklist & Tasks\n\n## Activity Log\n")
        e = {}
        roots = mod.attach_roots(e)

        print("roots:")
        check("default roots are ~/Downloads and ~/Desktop", roots == [f"{home}/Downloads", f"{home}/Desktop"])
        check("home and / are never roots", mod.attach_roots({"ATTACH_ROOTS": "~:/:~/Downloads"}) == [f"{home}/Downloads"])
        check("valid_roots accepts a list", mod.valid_roots("~/Downloads:~/Desktop") == "~/Downloads:~/Desktop")
        check("valid_roots refuses ~, /, .. and relative paths", all(mod.valid_roots(x) is None for x in ("~", "/", "~/../x", "Downloads", "", "~/a;rm -rf")))

        print("find by name:")
        pick = lambda n: mod.pick_best(mod.find_by_name(n, roots))
        check("a folder beats the .zip with the same name", pick("Succulents") == [pack])
        check("matching ignores case and punctuation", pick("succulents cacti free") == [pack])
        check("a file is found by name with extension", pick("mockup.png") == [f"{home}/Downloads/mockup.png"])
        check("a file inside a sub-folder is found", pick("old.txt") == [f"{home}/Downloads/notes/old.txt"])
        check("a name in the other root is found", pick("Mock Two") == [f"{home}/Desktop/Mock Two.png"])
        check("hidden files are not found", pick(".ssh-secret") == [] and pick("id_rsa") == [])
        check("a one-letter query finds nothing", mod.find_by_name("a", roots) == [])

        print("apply_mentions:")
        t, src, prob = mod.apply_mentions("áp dụng @Succulents vào vườn")
        check("a bare name resolves to the folder and is replaced by its name", prob is None and src[0]["path"] == pack and t == "áp dụng `Succulents & Cacti (Free!)` vào vườn")
        check("size and file count are reported (no hidden or secret files)", src[0]["files"] == 3)
        t, src, prob = mod.apply_mentions('dùng @"~/Downloads/Succulents & Cacti (Free!)" nhé')
        check("a quoted path with spaces and ~ works", prob is None and src[0]["path"] == pack)
        t, src, prob = mod.apply_mentions("dùng @“~/Downloads/Succulents & Cacti (Free!)” nhé")
        check("curly quotes (what Telegram clients type) work", prob is None and src[0]["path"] == pack)
        t, src, prob = mod.apply_mentions("xem @mockup.png, rồi làm")
        check("trailing punctuation is not part of the name", prob is None and src[0]["path"].endswith("mockup.png") and t == "xem `mockup.png`, rồi làm")
        t, src, prob = mod.apply_mentions("gửi mail a@b.com và @Brief.pdf")
        check("an email address is not a mention, a second mention is", prob is None and [os.path.basename(x["path"]) for x in src] == ["Brief.pdf"] and "a@b.com" in t)
        t, src, prob = mod.apply_mentions("một việc thường không có gì")
        check("no mention = no change", (t, src, prob) == ("một việc thường không có gì", [], None))
        for bad_path in ("@~/.ssh/id_rsa", "@/etc/hosts", "@~/Downloads/../.ssh/id_rsa", "@~/Documents/private.txt", "@~/Downloads/../Documents/private.txt"):
            t, src, prob = mod.apply_mentions("đọc " + bad_path)
            check(f"{bad_path} is refused", prob is not None and not src and ("ngoài" in prob or "không tìm thấy" in prob))
        t, src, prob = mod.apply_mentions("đọc @khongcoai")
        check("an unknown name says so and points to /ls", prob is not None and "không tìm thấy" in prob and "/ls" in prob)
        t, src, prob = mod.apply_mentions("xem @mock")
        check("an ambiguous name asks which one", prob is not None and "mockup.png" in prob and "Mock Two.png" in prob)
        mod.set_env("ATTACH_MAX_MB", "1")
        t, src, prob = mod.apply_mentions("đọc @big.bin")
        check("over the size cap is refused with the config hint", prob is not None and "attach_max_mb" in prob)
        mod.set_env("ATTACH_MAX_MB", "200")
        os.symlink(f"{home}/Documents", f"{home}/Downloads/docs-link")
        t, src, prob = mod.apply_mentions("đọc @~/Downloads/docs-link/private.txt")
        check("a symlink inside a root cannot lead outside it", prob is not None and not src)

        print("copy:")
        n = mod.copy_attachment(pack, "T07")
        base = ".agents/attachments/T07/Succulents & Cacti (Free!)"
        check("a folder is copied whole under its own name", n.endswith("Succulents & Cacti (Free!)") and os.path.isfile(f"{base}/GLB/Aloe_Cream.glb") and os.path.isfile(f"{base}/README.txt"))
        check("hidden files, secrets and symlinks are not copied", not os.path.exists(f"{base}/.DS_Store") and not os.path.exists(f"{base}/id_rsa") and not os.path.lexists(f"{base}/link-out"))
        check("copying again is a no-op", mod.copy_attachment(pack, "T07") == "")
        mod.copy_attachment(f"{home}/Downloads/mockup.png", "T07")
        check("a file is copied as is", os.path.isfile(".agents/attachments/T07/mockup.png"))
        mod.copy_attachment(f"{home}/Downloads/Succulents & Cacti (Free!).zip", "T08")
        z = ".agents/attachments/T08/Succulents & Cacti (Free!)"
        check("a .zip is unpacked", os.path.isfile(f"{z}/Aloe/README.txt"))
        check("zip-slip and hidden entries are skipped", not os.path.exists(".agents/attachments/evil.txt") and not os.path.exists(".agents/attachments/T08/evil.txt") and not os.path.exists(f"{z}/Aloe/.hidden"))

        print("/ls:")
        r = mod.cmd_ls("")
        check("/ls lists the allowed roots", "~/Downloads" in r and "~/Desktop" in r)
        r = mod.cmd_ls("~/Downloads")
        check("/ls <folder> lists its content, folders first", "Succulents & Cacti (Free!)/" in r and "mockup.png" in r and r.index("📁") < r.index("mockup.png"))
        check("/ls hides hidden files", ".ssh" not in mod.cmd_ls("~/Downloads") and ".DS_Store" not in mod.cmd_ls(f"~/Downloads/Succulents & Cacti (Free!)"))
        check("/ls refuses a folder outside the roots", "ngoài" in mod.cmd_ls("~/.ssh") and "id_rsa" not in mod.cmd_ls("~/.ssh") and "ngoài" in mod.cmd_ls("/etc"))
        check("/ls <name> searches", "Succulents" in mod.cmd_ls("succul") and "Không có gì khớp" in mod.cmd_ls("zzzzzz"))

        print("/task end to end:")
        reply = mod.cmd_auto("làm đẹp vườn bằng @Succulents\nxem thêm @mockup.png")
        b = open(".agents/board.md", encoding="utf8").read()
        check("two tasks are on the board with plain names (no @)", "`T01` [pending] làm đẹp vườn bằng `Succulents & Cacti (Free!)`" in b and "@" not in b.split("## Activity Log")[0])
        check("every task of the message gets its own copy", all(os.path.isfile(f"{p}/Succulents & Cacti (Free!)/README.txt") and os.path.isfile(f"{p}/mockup.png") for p in (".agents/attachments/T01", ".agents/attachments/T02")))
        check("the reply says what was attached and where", "Đính kèm" in reply and "105" not in reply and ".agents/attachments/T01" in reply and "mockup.png" in reply)
        before = open(".agents/board.md", encoding="utf8").read()
        reply = mod.cmd_auto("việc @khongcoai gì đó")
        check("a bad mention creates NO task and the board is unchanged", "không tìm thấy" in reply and open(".agents/board.md", encoding="utf8").read() == before)

        print("/revise end to end:")
        lines = open(".agents/board.md", encoding="utf8").read().split("\n")
        mod.set_state(lines, "T02", "awaiting_plan")
        open(".agents/board.md", "w", encoding="utf8").write("\n".join(lines))
        reply = mod.cmd_plan_revise("T02 dùng thêm @Brief.pdf")
        fb = glob.glob(".agents/plan-feedback/*.md")
        check("a mention in /revise is copied and written into the feedback", os.path.isfile(".agents/attachments/T02/Brief.pdf") and fb and "`Brief.pdf`" in open(fb[0], encoding="utf8").read() and "@" not in open(fb[0], encoding="utf8").read())
        check("the revise reply mentions the attachment", "Đính kèm" in reply)
        lines = open(".agents/board.md", encoding="utf8").read().split("\n")
        mod.set_state(lines, "T02", "awaiting_plan")
        open(".agents/board.md", "w", encoding="utf8").write("\n".join(lines))
        reply = mod.cmd_plan_revise("T02 xem @khongcoai")
        check("a bad mention in /revise leaves the plan waiting", "không tìm thấy" in reply and "[awaiting_plan]" in open(".agents/board.md", encoding="utf8").read())

        print("/config:")
        reply = mod.cmd_config("attach_roots ~/Downloads")
        check("attach_roots can be changed from chat", "Đã đổi" in reply and mod.read_env().get("ATTACH_ROOTS") == "~/Downloads")
        check("a roots value that is ~ or / is refused", "không hợp lệ" in mod.cmd_config("attach_roots ~") and "không hợp lệ" in mod.cmd_config("attach_roots /"))
        check("attach_max_mb takes a number in range", "Đã đổi" in mod.cmd_config("attach_max_mb 50") and "không hợp lệ" in mod.cmd_config("attach_max_mb 99999"))
        t, src, prob = mod.apply_mentions('xem @"Mock Two"')
        check("the new roots apply at once (Desktop is no longer reachable)", prob is not None or not src)


main()
print()
print("FAIL: " + ", ".join(bad) if bad else "OK")
sys.exit(1 if bad else 0)
