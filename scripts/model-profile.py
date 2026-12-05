#!/usr/bin/env python3
"""model-profile: chuyển nhanh bộ model của Dev + Plan giữa các "profile" (vd openai <-> claude-api).

  model-profile list                 liệt kê profile và cái đang dùng
  model-profile show [tên]           in model của từng bậc
  model-profile check <tên>          kiểm tra provider đã đăng nhập và model có trong `opencode models`
  model-profile use <tên>            chuyển (sao lưu trước, áp dụng từ bước kế tiếp của phòng)
  model-profile init                 tạo .agents/profiles.json từ cấu hình hiện tại + profile claude-api mẫu

Chạy trong thư mục project của phòng, hoặc thêm --project <đường dẫn>. Thêm --dry-run để chỉ xem thay đổi.
Chỉ sửa MODEL của Dev ([dễ]/[vừa]/[khó] + luật theo thư mục) trong .agents/config.sh và PLAN_MODEL trong .agents/room.env,
đúng các dòng mà trang Agents của dashboard cũng ghi (giữ nguyên chú thích). KHÔNG đụng tới key; key do `opencode auth login` giữ.
"""
import argparse, json, os, re, shutil, subprocess, sys, time

TIERS = ("dễ", "vừa", "khó")
DEFAULT_CLAUDE = {
    "dev": {"dễ": "anthropic/claude-haiku-5-5", "vừa": "anthropic/claude-sonnet-5-5", "khó": "anthropic/claude-sonnet-5-5",
            "rules": {"client/": "anthropic/claude-sonnet-5-5", "server/": "anthropic/claude-sonnet-5-5", "tests/": "anthropic/claude-haiku-5-5"}},
    "plan_model": "anthropic/claude-sonnet-5-5",
}


def die(msg, code=1):
    print(f"⛔ {msg}", file=sys.stderr); sys.exit(code)


def paths(project):
    ag = os.path.join(project, ".agents")
    return dict(ag=ag, cfg=os.path.join(ag, "config.sh"), env=os.path.join(ag, "room.env"),
                prof=os.path.join(ag, "profiles.json"), active=os.path.join(ag, "profile"))


def read_cfg(path):
    """-> {'dev': {dễ, vừa, khó, rules}} đọc từ config.sh (MODELS theo chú thích [dễ]/[vừa]/[khó], MEDIUM_RULES theo thư mục)."""
    dev, rules, block = {}, {}, None
    for line in open(path, encoding="utf-8"):
        if re.match(r"^\s*MODELS=\(", line): block = "m"; continue
        if re.match(r"^\s*MEDIUM_RULES=\(", line): block = "r"; continue
        if block and re.match(r"^\s*\)", line): block = None; continue
        if block == "m":
            m = re.match(r'^\s*"([^"]+)"\s*#.*\[(dễ|vừa|khó)\]', line)
            if m: dev[m.group(2)] = m.group(1)
        elif block == "r":
            m = re.match(r'^\s*"([\w./-]+)=([^"]+)"', line)
            if m: rules[m.group(1)] = m.group(2)
    dev["rules"] = rules
    return {"dev": dev}


def read_env_key(path, key):
    for line in open(path, encoding="utf-8"):
        m = re.match(rf'^{key}="?([^"\n]*)"?\s*$', line)
        if m: return m.group(1)
    return ""


def apply_cfg(text, dev):
    out, block, changed = [], None, []
    for line in text.split("\n"):
        if re.match(r"^\s*MODELS=\(", line): block = "m"
        elif re.match(r"^\s*MEDIUM_RULES=\(", line): block = "r"
        elif block and re.match(r"^\s*\)", line): block = None
        elif block == "m":
            m = re.match(r'^(\s*")([^"]+)("\s*#.*\[(dễ|vừa|khó)\].*)$', line)
            if m and dev.get(m.group(4)) and dev[m.group(4)] != m.group(2):
                changed.append(f"[{m.group(4)}] {m.group(2)} -> {dev[m.group(4)]}")
                line = m.group(1) + dev[m.group(4)] + m.group(3)
        elif block == "r":
            m = re.match(r'^(\s*")([\w./-]+)=([^"]+)(".*)$', line)
            new = dev.get("rules", {}).get(m.group(2)) if m else None
            if m and new and new != m.group(3):
                changed.append(f"{m.group(2)} {m.group(3)} -> {new}")
                line = f"{m.group(1)}{m.group(2)}={new}{m.group(4)}"
        out.append(line)
    return "\n".join(out), changed


def apply_env(text, key, value):
    pat = re.compile(rf'^{key}=.*$', re.M)
    new = f'{key}="{value}"'
    return (pat.sub(new, text, count=1) if pat.search(text) else text.rstrip("\n") + "\n" + new + "\n")


def models_of(profile):
    d = profile["dev"]
    ms = [d[t] for t in TIERS if d.get(t)] + list(d.get("rules", {}).values()) + [profile.get("plan_model", "")]
    return sorted({m for m in ms if m})


def opencode_list(provider):
    try:
        r = subprocess.run(["opencode", "models", provider], capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return set(r.stdout.split()) if r.returncode == 0 else None


def check(profile):
    """-> danh sách lỗi (rỗng = dùng được)."""
    errs, cache = [], {}
    for m in models_of(profile):
        prov = m.split("/")[0]
        if prov not in cache: cache[prov] = opencode_list(prov)
        if cache[prov] is None:
            errs.append(f"provider '{prov}' chưa đăng nhập trong OpenCode (chạy: opencode auth login)")
        elif m not in cache[prov]:
            errs.append(f"model '{m}' không có trong `opencode models {prov}`")
    return sorted(set(errs))


def load_profiles(p):
    if not os.path.exists(p["prof"]): die("Chưa có .agents/profiles.json. Chạy: model-profile init")
    return json.load(open(p["prof"], encoding="utf-8"))


def current_name(p):
    return open(p["active"]).read().strip() if os.path.exists(p["active"]) else "(chưa ghi nhận)"


def show(name, prof):
    d = prof["dev"]
    print(f"  {name}")
    for t in TIERS: print(f"    [{t}] {d.get(t, '-')}")
    for k, v in d.get("rules", {}).items(): print(f"    {k:<8} {v}")
    print(f"    plan   {prof.get('plan_model', '-')}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["list", "show", "check", "use", "init"])
    ap.add_argument("name", nargs="?")
    ap.add_argument("--project", default=os.getcwd())
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--force", action="store_true", help="bỏ qua kiểm tra provider/model (không khuyên)")
    a = ap.parse_args()
    p = paths(os.path.abspath(a.project))
    if not os.path.exists(p["cfg"]): die(f"Không thấy {p['cfg']}. Chạy trong thư mục project của phòng hoặc dùng --project.")

    if a.cmd == "init":
        if os.path.exists(p["prof"]): die("profiles.json đã có, không ghi đè. Sửa tay file này nếu muốn đổi profile.")
        cur = read_cfg(p["cfg"])
        cur["plan_model"] = read_env_key(p["env"], "PLAN_MODEL")
        json.dump({"openai": cur, "claude-api": DEFAULT_CLAUDE}, open(p["prof"], "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        open(p["active"], "w").write("openai\n")
        print(f"✅ Đã tạo {p['prof']} (openai = cấu hình hiện tại, claude-api = mẫu Haiku/Sonnet). Profile đang dùng: openai.")
        return

    profs = load_profiles(p)
    if a.cmd == "list":
        print(f"Profile đang dùng: {current_name(p)}")
        for n in profs: print(f"  - {n}")
        return
    if a.cmd == "show":
        for n, pr in profs.items():
            if not a.name or a.name == n: show(n, pr)
        return
    if not a.name or a.name not in profs: die(f"Cần tên profile: {', '.join(profs)}")
    prof = profs[a.name]
    errs = check(prof)
    if a.cmd == "check":
        print("✅ Dùng được." if not errs else "⛔ Chưa dùng được:\n  - " + "\n  - ".join(errs)); sys.exit(1 if errs else 0)

    # use
    if errs and not a.force: die("Profile chưa dùng được, giữ nguyên cấu hình cũ:\n  - " + "\n  - ".join(errs))
    if os.environ.get("ANTHROPIC_API_KEY"):
        print("⚠️  Biến ANTHROPIC_API_KEY đang đặt trong shell này: Claude Code (Tech Lead) có thể tính tiền vào key đó. Nên bỏ (unset), key chỉ để trong `opencode auth login`.")
    cfg_text = open(p["cfg"], encoding="utf-8").read()
    new_cfg, changed = apply_cfg(cfg_text, prof["dev"])
    env_text = open(p["env"], encoding="utf-8").read() if os.path.exists(p["env"]) else ""
    new_env = apply_env(env_text, "PLAN_MODEL", prof["plan_model"]) if prof.get("plan_model") and os.path.exists(p["env"]) else env_text
    if new_env != env_text: changed.append(f"PLAN_MODEL {read_env_key(p['env'], 'PLAN_MODEL')} -> {prof['plan_model']}")
    print(f"Chuyển {current_name(p)} -> {a.name}" + (" (dry-run)" if a.dry_run else ""))
    print("\n".join("  " + c for c in changed) or "  (không có gì đổi)")
    if a.dry_run: return
    if changed:
        bak = os.path.join(p["ag"], "profiles.bak", time.strftime("%Y%m%d-%H%M%S"))
        os.makedirs(bak, exist_ok=True)
        for f in (p["cfg"], p["env"]):
            if os.path.exists(f): shutil.copy2(f, bak)
        open(p["cfg"], "w", encoding="utf-8").write(new_cfg)
        if new_env != env_text: open(p["env"], "w", encoding="utf-8").write(new_env)
        print(f"  (đã sao lưu bản cũ ở {bak})")
    open(p["active"], "w").write(a.name + "\n")
    print("✅ Xong. Có hiệu lực từ bước kế tiếp của phòng; task đang chạy dở dùng model mới ở bước sau.")


if __name__ == "__main__":
    main()
