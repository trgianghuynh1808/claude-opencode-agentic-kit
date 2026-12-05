#!/usr/bin/env python3
"""Thư mục context ngoài project (CONTEXT_DIRS trong .agents/room.env).

Một project lớn cần đọc code của các repo anh em (vd thư mục cha chứa nhiều repo). Chạy không người thì OpenCode tự từ chối
mọi lần đọc ra ngoài project, nên daemon dùng file này để (1) cấp quyền ĐỌC đúng các thư mục đó, chặn công cụ sửa file ở đó,
(2) sinh .agents/context.md (bản đồ: đường dẫn, nhánh, trạng thái git, mô tả) để agent đọc trước khi mở từng repo.

  context-perm.py perm ro|dev   in JSON cho OPENCODE_PERMISSION (ro = vai chỉ đọc: Planner, Manager; dev = Dev/Verify)
  context-perm.py merge ro|dev  như perm, nhưng gộp vào JSON nền trong biến môi trường BASE (không có CONTEXT_DIRS thì trả nguyên BASE)
  context-perm.py gen           ghi .agents/context.md
  context-perm.py list          in JSON danh sách thư mục đã giải (cho dashboard)
  context-perm.py rules         in đoạn luật chèn vào prompt (rỗng nếu không có CONTEXT_DIRS)

CONTEXT_DIRS: mỗi dòng (hoặc cách nhau dấu ;) là `đường-dẫn` hoặc `đường-dẫn|mô tả ngắn`; `~` được mở rộng. Thư mục không tồn tại bị bỏ qua.
Không có CONTEXT_DIRS thì `perm` in quyền mặc định như cũ và `gen` xoá context.md do chính nó sinh.
"""
import json, os, re, subprocess, sys

ROOM_ENV = os.environ.get("ROOM_ENV_FILE", ".agents/room.env")
OUT = ".agents/context.md"
MARK = "<!-- sinh bởi scripts/context-perm.py: đừng sửa tay -->"
TMP_ALLOW = {"/tmp/*": "allow", "/private/tmp/*": "allow", "/var/folders/*": "allow"}


def read_var(name):
    try:
        s = open(ROOM_ENV, encoding="utf8").read()
    except OSError:
        return ""
    m = re.search(r'^\s*(?:export\s+)?%s=(?:"([^"]*)"|\'([^\']*)\'|(\S*))' % re.escape(name), s, re.M)
    return next((g for g in (m.groups() if m else ()) if g is not None), "")


def entries():
    """[(đường-dẫn tuyệt đối, mô tả tay)] của các thư mục tồn tại, bỏ trùng và bỏ chính project."""
    here = os.path.realpath(os.getcwd())
    seen, out = set(), []
    for raw in re.split(r"[\n;]+", read_var("CONTEXT_DIRS")):
        raw = raw.strip()
        if not raw or raw.startswith("#"):
            continue
        path, _, desc = raw.partition("|")
        p = os.path.realpath(os.path.expanduser(path.strip()))
        if p in seen or p == here or not os.path.isdir(p):
            continue
        seen.add(p)
        out.append((p, desc.strip()))
    return out


# Mặc định OpenCode HỎI khi đọc *.env và *.env.*; chạy không người thì lời hỏi bị tự từ chối và lượt trả lời kết thúc RỖNG
# (vd Planner mở .env.intake.example). Chuyển thành: bí mật bị từ chối thẳng (model nhận lỗi và làm tiếp), file mẫu và room.env được đọc.
# Quy tắc nằm sau thắng quy tắc nằm trước.
READ_RULES = {"*.env": "deny", "*.env.*": "deny", "*.env.example": "allow", "*.example": "allow", "*.sample": "allow",
              "*.template": "allow", "*room.env": "allow"}


def perm(mode):
    ents = entries()
    read = dict(READ_RULES)
    ext = {}
    if mode == "dev":
        ext.update(TMP_ALLOW)
    if not ents:
        d = {"external_directory": ext, "read": read} if mode == "dev" else {"edit": "deny", "bash": "deny", "read": read}
        return d
    read["*.secrets/*"] = "deny"   # khóa đọc thư mục bí mật (không nằm trong quy tắc mặc định của OpenCode)
    here = os.path.realpath(os.getcwd())
    edit_deny = {}
    for p, _ in ents:
        ext[p + "/*"] = "allow"
        edit_deny[p + "/*"] = "deny"
        edit_deny[os.path.relpath(p, here) + "/*"] = "deny"   # công cụ sửa file so khớp theo đường dẫn tương đối
    if mode == "dev":
        return {"external_directory": ext, "read": read, "edit": {"*": "allow", **edit_deny}}
    return {"edit": "deny", "bash": "deny", "read": read, "external_directory": ext}


def merge(base_json, mode):
    base = json.loads(base_json)
    ctx = perm(mode)
    if not entries():   # không có CONTEXT_DIRS: chỉ áp quy tắc đọc .env
        base["read"] = {**ctx["read"], **(base.get("read") or {})}
        return base
    for k, v in ctx.items():
        if k == "read":
            base[k] = {**v, **(base.get(k) or {})}   # thứ tự của v (deny trước, allow sau); khóa riêng của BASE thêm vào cuối
        elif isinstance(v, dict) and isinstance(base.get(k), dict):
            base[k] = {**base[k], **v}
        elif isinstance(v, dict) or k not in base:
            base[k] = v
    return base


def git(p, *a):
    try:
        return subprocess.run(["git", "-C", p, *a], capture_output=True, text=True, timeout=10).stdout.strip()
    except Exception:
        return ""


def describe(p, manual):
    if manual:
        return manual
    try:
        d = json.load(open(os.path.join(p, "package.json"), encoding="utf8")).get("description", "")
        if d:
            return d.strip()
    except Exception:
        pass
    try:
        for line in open(os.path.join(p, "README.md"), encoding="utf8"):
            line = line.strip()
            if line and not line.startswith(("#", "!", "[", "<", "```")):
                return line[:160]
    except OSError:
        pass
    return ""


def info(p, manual):
    inside = git(p, "rev-parse", "--is-inside-work-tree") == "true"
    names = [n for n in ("CLAUDE.md", "AGENTS.md", "README.md") if os.path.isfile(os.path.join(p, n))]
    return {
        "path": p, "name": os.path.basename(p), "description": describe(p, manual), "git": inside,
        "branch": git(p, "branch", "--show-current") if inside else "",
        "dirty": len(git(p, "status", "--short").splitlines()) if inside else 0,
        "last": git(p, "log", "-1", "--format=%h %cs %s") if inside else "",
        "docs": names, "graph": os.path.isfile(os.path.join(p, "graphify-out", "GRAPH_REPORT.md")),
    }


def gen():
    ents = entries()
    if not ents:
        if os.path.isfile(OUT) and MARK in open(OUT, encoding="utf8").read():
            os.remove(OUT)
        return
    rows = [info(p, m) for p, m in ents]
    L = [MARK, "# Context ngoài project (chỉ đọc)", "",
         "Các thư mục dưới đây là repo anh em, cấp để bạn hiểu hệ thống. **Chỉ đọc**: không sửa, không tạo file, không chạy lệnh sửa ở đó.",
         "Đọc bản đồ này và `graphify-out/GRAPH_REPORT.md` (nếu có) trước, rồi chỉ mở đúng file cần. Không đọc `.env*` và `.secrets/`.", ""]
    graphs = [r for r in rows if r["graph"]]
    if os.path.isfile("graphify-out/GRAPH_REPORT.md"):
        L += ["Đồ thị kiến thức: `graphify-out/GRAPH_REPORT.md` (trong project này).", ""]
    for r in graphs:
        L += ["Đồ thị kiến thức: `%s/graphify-out/GRAPH_REPORT.md`." % r["path"], ""]
    L += ["| Thư mục | Nhánh | Git | Mô tả |", "|---|---|---|---|"]
    for r in rows:
        git_s = ("%d file đang sửa dở" % r["dirty"] if r["dirty"] else "sạch") if r["git"] else "không phải git"
        L.append("| `%s` | %s | %s | %s |" % (r["path"], r["branch"] or "-", git_s, (r["description"] or "-").replace("|", "/")))
    L += ["", "## Chi tiết", ""]
    for r in rows:
        L.append("- **%s**: commit cuối `%s`; tài liệu: %s" % (r["name"], r["last"] or "-", ", ".join("`%s`" % d for d in r["docs"]) or "không có"))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    tmp = OUT + ".tmp"
    open(tmp, "w", encoding="utf8").write("\n".join(L) + "\n")
    os.replace(tmp, OUT)


def rules():
    if not entries():
        return ""
    return ("NGỮ CẢNH NGOÀI PROJECT: đọc .agents/context.md (bản đồ các repo anh em được cấp quyền ĐỌC). Các thư mục đó CHỈ ĐỌC: "
            "không sửa file, không tạo file, không chạy lệnh ghi hay git thay đổi ở đó. Không đọc .env* và .secrets/. "
            "Cần biết chỗ nào thì xem graphify-out/GRAPH_REPORT.md và context.md trước, đừng quét cả thư mục.")


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "perm":
        print(json.dumps(perm(sys.argv[2] if len(sys.argv) > 2 else "dev")))
    elif cmd == "merge":
        print(json.dumps(merge(os.environ.get("BASE") or "{}", sys.argv[2] if len(sys.argv) > 2 else "dev")))
    elif cmd == "gen":
        gen()
    elif cmd == "list":
        print(json.dumps([info(p, m) for p, m in entries()], ensure_ascii=False))
    elif cmd == "rules":
        print(rules())
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
