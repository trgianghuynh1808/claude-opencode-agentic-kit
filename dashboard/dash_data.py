#!/usr/bin/env python3
"""Data layer of the dashboard. Reads a project's room (board, task files, logs, room.env) and prints JSON on stdout.

Run with the PROJECT ROOT as the working directory (the server does that):
  dash_data.py board                       tickets with stage, percent, steps and dependencies
  dash_data.py task <id>                   one ticket: steps, tests, verify, pipeline, agents, hand-offs, commits, usage
  dash_data.py log <agent> <id> [etag]     the terminal text of one agent for one ticket (manager|planner|techlead|dev|activity)
  dash_data.py config                      every editable setting with its current value
  dash_data.py config-set <key> <value>    change one setting (validated)
  dash_data.py config-sh                   .agents/config.sh as text
  dash_data.py config-sh-write             new .agents/config.sh on stdin (bash -n checked, old one saved)
  dash_data.py agents                      the agent roles (engine, model per engine), expiry date, Dev models, usage of the last 7 days
  dash_data.py agents-set                  JSON {KEY: value} on stdin: change several agent settings at once (validated first)
  dash_data.py agents-preset <name> [model] [until]   claude | openai-plan | openai-techlead | openai-all
  dash_data.py dev-set                     JSON {models:[3], rules:[{prefix,model}]} on stdin: Dev models in .agents/config.sh
  dash_data.py readiness                   can `kit upgrade` run now, and why not
  dash_data.py logs                        the log files of the room (size, age) that exist
  dash_data.py logfile <key> <tail_bytes> <etag> <query> <only_errors 0|1> <pretty 0|1>   the end of one log, filtered
  dash_data.py analyze <24h|7d|30d|all>     criteria computed from the logs (dashboard/analyze.py): lead time, throughput, tokens, plan engines, ...
  dash_data.py plans                       the /plan questions asked in Telegram (newest first)
  dash_data.py plan-item <id>              one /plan question with its answer and the findings of the Tech Lead
  dash_data.py context                     the CONTEXT_DIRS entries (read-only repos for the agents), missing folders flagged
  dash_data.py context-set                 JSON {items:[{path,description}]} on stdin: rewrite CONTEXT_DIRS in .agents/room.env (validated first)
  dash_data.py context-check <path>        is this path a valid context folder
  dash_data.py context-subrepos <path>     the direct sub-folders of <path> that are git repos

Everything is read from files that already exist (no change to a running room); the only writes are config-set, config-sh-write and context-set.
"""
import collections
import glob
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
KIT = os.path.dirname(HERE)
AG = ".agents"


def load_room_ops():
    spec = importlib.util.spec_from_file_location("room_ops_dash", os.path.join(KIT, "scripts", "room-ops.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ro = load_room_ops()


# ---------- small helpers ----------
def read(path, default=""):
    try:
        with open(path, encoding="utf8", errors="replace") as f:
            return f.read()
    except OSError:
        return default


def now_ts():
    """The current time. DASH_NOW_FILE (a file holding epoch seconds) overrides it: it lets a recorded task be replayed in a demo room
    so elapsed times follow the replayed clock. Unset in normal use."""
    f = os.environ.get("DASH_NOW_FILE")
    if f:
        try:
            return float(open(f).read().strip())
        except (OSError, ValueError):
            pass
    return datetime.now().timestamp()


def epoch(s):
    try:
        return datetime.strptime(s, "%Y-%m-%d %H:%M:%S").timestamp()
    except ValueError:
        return 0.0


def iso(ts):
    return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S") if ts else ""


def fmt_dur(sec):
    sec = int(sec)
    if sec < 60:
        return f"{sec}s"
    if sec < 3600:
        return f"{sec // 60}m{sec % 60:02d}s"
    return f"{sec // 3600}h{(sec % 3600) // 60:02d}m"


def strip_ansi(s):
    return re.sub(r"\x1b\[[0-9;]*m", "", s)


# ---------- events of a ticket, from manager.log (full timestamps, never cleaned after /ship) ----------
EV_RE = re.compile(r"^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\] ([▶✔⚠⛔⚙]) (?:(techlead|planner|manager): )?(T\d+)\b ?(.*)$")


def kind_of(label):
    if "tách task" in label:
        return "split"
    if "lên plan" in label or "sửa plan" in label:
        return "plan"
    if "verify" in label:
        return "verify"
    if "kiểm tra plan" in label:
        return "check"
    return "other"


def parse_event(line):
    """One manager.log line -> event dict, or None when it is not about a ticket."""
    m = EV_RE.match(line)
    if not m:
        return None
    rest = m.group(5)
    eng = re.search(r"\[opencode ([^\]]+)\]", rest)
    model = re.search(r"\[([a-z0-9.-]+)\]", rest)
    label = re.sub(r"\s*\[.*$", "", rest).strip()
    return {"tid": m.group(4), "ts": epoch(m.group(1)), "when": m.group(1), "mark": m.group(2), "who": m.group(3) or "daemon",
            "label": label, "kind": kind_of(label), "engine": ("opencode" if eng else ("claude" if m.group(3) in ("techlead", "planner") else "")),
            "model": (eng.group(1) if eng else (model.group(1) if model and m.group(3) in ("techlead", "planner") else ""))}


def ticket_events(tid):
    out = []
    for line in read(f"{AG}/logs/manager.log").splitlines():
        e = parse_event(line)
        if e and e["tid"] == tid:
            out.append(e)
    return out


def windows(events, now, running=True):
    """(plan windows, code windows, verify windows) as [(start, end, ok)] derived from ▶/✔ pairs.
    Code time = from the end of the plan (or of the last verify) to the next verify start, the daemon being quiet while OpenCode codes."""
    plan, verify, code = [], [], []
    open_ev = {}
    last_end = None
    for e in events:
        k = e["kind"]
        if k not in ("plan", "verify", "split"):
            continue
        if e["mark"] == "▶":
            open_ev[k] = e
            if k == "verify" and last_end is not None:
                code.append((last_end, e["ts"], True))
                last_end = None
        elif e["mark"] in ("✔", "⚠") and k in open_ev:
            s = open_ev.pop(k)
            (plan if k in ("plan", "split") else verify).append((s["ts"], e["ts"], e["mark"] == "✔"))
            if e["mark"] == "✔":
                last_end = e["ts"]
    for k, s in open_ev.items():   # still running
        (plan if k in ("plan", "split") else verify).append((s["ts"], now, None))
    if last_end is not None and running:   # OpenCode is (presumably) coding right now
        code.append((last_end, now, None))
    return plan, code, verify


# ---------- ticket view ----------
STAGE_ORDER = ["plan", "code", "verify", "merge"]
PLAN_PCT = {"splitting": 2, "pending": 0, "planning": 5, "plan_ready": 10, "awaiting_plan": 10, "needs_info": 5, "approved": 14, "revise": 8}
WAIT_STATES = ("awaiting_plan", "needs_info", "BLOCKED")


def dev_status(slug):
    for f in glob.glob(f"{AG}/status/*{slug}*.status"):
        parts = read(f).split()
        if parts:
            return parts[0]
    return ""


def steps_of(slug):
    text = ro.plan_text(slug)
    steps = [{"n": int(m.group(2)), "done": m.group(1) == "x", "level": m.group(3) or "", "text": m.group(4)}
             for m in ro.STEP_RE.finditer(text)]
    # a step crossed out (~~...~~) was replaced by others: it must not count
    for s in steps:
        s["replaced"] = s["text"].startswith("~~")
    return text, steps


def tests_of(text):
    names = {}
    for m in re.finditer(r"^- \[[ x]\] (T\d+)\. (.*?)(?: — (.*?))?(?: — (\S+\.spec\.\w+))?\s*$", text, re.M):
        names[m.group(1)] = {"id": m.group(1), "name": m.group(2).strip(), "what": (m.group(3) or "").strip(), "file": m.group(4) or ""}
    status = dict(re.findall(r"^\s*- (T\d+): (PASS|FAIL|chưa viết)", "\n".join(ro.section_lines(text, "Test status")), re.M))
    out = []
    for tid in sorted(set(names) | set(status), key=lambda x: int(x[1:])):
        d = names.get(tid, {"id": tid, "name": "", "what": "", "file": ""})
        d["status"] = status.get(tid, "")
        out.append(d)
    return out


def view_of(t, lines, now):
    """Everything the board needs about one ticket, without reading logs."""
    slug = t["slug"]
    text, steps = steps_of(slug)
    real = [s for s in steps if not s["replaced"]]
    done_n = sum(1 for s in real if s["done"])
    total = len(real)
    ev = ticket_events(t["id"])
    plan_w, code_w, verify_w = windows(ev, now, running=t["state"] == "in_progress")
    ds = dev_status(slug)
    verify_res = (re.findall(r"^VERIFY:\s*(PASS|FAIL)", text, re.M) or [""])[-1]
    st = t["state"]
    if st == "shipped":
        stage, pct = "shipped", 100
    elif st == "done":
        stage, pct = "merged", 100
    elif st == "cancelled":
        stage, pct = "cancelled", 0
    elif st == "in_progress":
        verifying = bool(verify_w and verify_w[-1][2] is None) or ds == "done"
        if verifying:
            stage, pct = "verify", 80 + (10 if verify_res == "PASS" else 0)
        else:
            stage, pct = "code", 15 + (int(60 * done_n / total) if total else 0)
    elif st == "BLOCKED":
        stage, pct = ("code" if steps else "plan"), (15 + (int(60 * done_n / total) if total else 0) if steps else 0)
    else:
        stage, pct = "plan", PLAN_PCT.get(st, 0)
    verdict, dep = ro.deps_status(lines, t) if t["after"] else ("OK", None)
    started = min([w[0] for w in plan_w + code_w + verify_w] or [0])
    ended = max([w[1] for w in plan_w + code_w + verify_w if w[2] is not None] or [0]) if st in ("done", "shipped") else 0
    return {
        "id": t["id"], "state": st, "title": t["title"], "slug": slug, "after": t["after"], "epic": t["epic"], "done": t["done"],
        "stage": stage, "percent": pct, "steps_done": done_n, "steps_total": total, "verify": verify_res,
        "held": verdict != "OK", "held_by": dep, "dev_status": ds,
        "started": iso(started), "ended": iso(ended), "duration": fmt_dur((ended or now) - started) if started else "",
        "waiting_user": st in WAIT_STATES,
        "_text": text, "_steps": steps, "_events": ev, "_windows": (plan_w, code_w, verify_w),
    }


def public(v):
    return {k: val for k, val in v.items() if not k.startswith("_")}


# ---------- GitHub links of a ticket ----------
def task_file_path(slug):
    hits = glob.glob(f"{AG}/tasks/*{slug}*.md")
    if hits:
        return hits[0]
    stg = ro.read_env().get("STAGING_BRANCH", "staging")
    rc, out = ro.git("ls-tree", "-r", "--name-only", stg, f"{AG}/tasks/")
    return next((p for p in out.splitlines() if slug in p), "") if rc == 0 else ""


def commit_of(t, stg):
    """The squash commit a merged ticket left on staging. Newer commits carry a `Task: Tnn slug` trailer (found from the id alone);
    older ones are found as the first commit that brought the task file onto staging (it only enters through the squash)."""
    rc, out = ro.git("log", "-1", "--format=%H", f"--grep=^Task: {t['id']} ", stg)
    if rc == 0 and out.strip():
        return out.strip()
    path = task_file_path(t["slug"])
    if path:
        rc, out = ro.git("log", "--reverse", "--format=%H", stg, "--", path)
        if rc == 0 and out.strip():
            return out.split()[0]
    return ""


def remote_refs(h):
    rc, out = ro.git("for-each-ref", "--contains", h, "refs/remotes/origin", "--format=%(refname:short)")
    return [x for x in out.split() if rc == 0 and not x.endswith("/HEAD")]


def github_commit(t, env, base):
    """{hash, full, url, on_github, shipped, refs} or None. `on_github` is as of the last push/fetch of this clone."""
    stg, main = env.get("STAGING_BRANCH", "staging"), env.get("MAIN_BRANCH", "main")
    h = commit_of(t, stg)
    if not h:
        return None
    refs = remote_refs(h)
    return {"hash": h[:7], "full": h, "url": f"{base}/commit/{h}", "on_github": bool(refs), "refs": refs, "shipped": f"origin/{main}" in refs}


def github_info(t, env):
    """Everything the ticket page links to on GitHub: the squash commit (the ticket's permanent trace), the task branch while it is
    still on GitHub, the plan file at that commit. Nothing here talks to GitHub: it reads this clone's remote-tracking refs."""
    base = ro.repo_web_url()
    out = {"repo": base, "commit": None, "links": [], "hint": ""}
    if not base:
        out["hint"] = "Project này chưa có remote GitHub (origin) nên không có link."
        return out
    stg = env.get("STAGING_BRANCH", "staging")
    if t["state"] in ("done", "shipped") or t["done"]:
        c = github_commit(t, env, base)
        out["commit"] = c
        if c:
            subj = ro.git("log", "-1", "--format=%s", c["full"])[1].strip()
            c["subject"] = subj
            path = task_file_path(t["slug"])
            if path and ro.git("cat-file", "-e", f"{c['full']}:{path}")[0] == 0:
                out["links"].append({"label": "Plan của ticket", "url": f"{base}/blob/{c['full']}/{path}", "kind": "plan"})
            if not c["on_github"]:
                out["hint"] = ("Commit này mới chỉ nằm ở nhánh " + stg + " trên máy bạn, chưa có trên GitHub: link sẽ mở được sau /ship "
                               "(lúc main được push). Muốn mở được ngay sau mỗi lần merge, bật /config push_staging on.")
        else:
            out["hint"] = "Chưa tìm thấy commit của ticket này trên " + stg + "."
    br = f"task/{t['slug']}"
    if ro.git("show-ref", "--verify", "--quiet", f"refs/remotes/origin/{br}")[0] == 0:
        out["links"].insert(0, {"label": "Nhánh task (từng bước)", "url": f"{base}/tree/{br}", "kind": "branch"})
        out["links"].insert(1, {"label": f"So sánh với {stg}", "url": f"{base}/compare/{stg}...{br}", "kind": "compare"})
    elif not out["commit"] and t["state"] in ("in_progress", "done"):
        out["hint"] = "Nhánh task chưa được push lên GitHub (cần COMMIT_LINKS bật)."
    return out


def cmd_board():
    lines = ro.read_board()
    now = now_ts()
    env = ro.read_env()
    ts = ro.tasks(lines)
    out = [public(view_of(t, lines, now)) for t in ts]
    base = ro.repo_web_url()
    if base:   # a GitHub chip on the cards of the latest merged tickets (two git calls each, so not for the whole history)
        by_id = {t["id"]: t for t in ts}
        for v in sorted((x for x in out if x["state"] in ("done", "shipped")), key=lambda x: -int(x["id"][1:]))[:10]:
            c = github_commit(by_id[v["id"]], env, base)
            if c:
                v["gh"] = {"hash": c["hash"], "url": c["url"], "on_github": c["on_github"], "shipped": c["shipped"]}
    return {
        "project": env.get("PROJECT_NAME") or os.path.basename(os.getcwd()),
        "auto_mode": env.get("AUTO_MODE") == "true", "phase": ro.get_phase(lines),
        "plan_approval": env.get("PLAN_APPROVAL", "auto"), "staging": env.get("STAGING_BRANCH", "staging"),
        "topic": env.get("TELEGRAM_TOPIC_ID", ""), "port": env.get("APP_PORT", ""),
        "plan_engine": env.get("PLAN_ENGINE", "claude"), "plan_model": env.get("PLAN_MODEL", ""),
        "tasks": out,
    }


# ---------- one ticket ----------
def usage_rows(tid):
    rows = []
    for line in read(f"{AG}/logs/usage.log").splitlines():
        if not line.startswith("{"):
            continue
        try:
            r = json.loads(line)
        except ValueError:
            continue
        if str(r.get("label", "")).startswith(tid + " "):
            rows.append(r)
    return rows


def dev_runs(since=None, until=None):
    """Runs of OpenCode (headers of run.log) as [{ts, title, model, start, end}] byte ranges, optionally inside a time window."""
    try:
        data = open(f"{AG}/run.log", "rb").read()
    except OSError:
        return [], b""
    hs = list(re.finditer(rb"^=== (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) \xc2\xb7 (.*?) \xc2\xb7 (.*?) ===$", data, re.M))
    runs = []
    for i, m in enumerate(hs):
        ts = epoch(m.group(1).decode())
        if (since is not None and ts < since - 5) or (until is not None and ts > until + 5):
            continue
        end = hs[i + 1].start() if i + 1 < len(hs) else len(data)
        runs.append({"ts": ts, "title": m.group(2).decode(errors="replace"), "model": m.group(3).decode(errors="replace"),
                     "start": m.start(), "end": end})
    return runs, data


def cmd_task(tid):
    lines = ro.read_board()
    t = next((x for x in ro.tasks(lines) if x["id"] == tid), None)
    if not t:
        return {"error": f"không thấy {tid}"}
    now = now_ts()
    v = view_of(t, lines, now)
    text = v["_text"]
    plan_w, code_w, verify_w = v["_windows"]
    env = ro.read_env()
    usage = usage_rows(tid)
    cost = sum(float(r.get("cost_usd") or 0) for r in usage)
    ai_rows = [r for r in usage if r.get("role") in ("techlead", "planner")]   # older logs filed plan calls under techlead: split by what the call did
    pl_rows = [r for r in ai_rows if kind_of(str(r.get("label", "")).split(" ", 1)[-1]) in ("plan", "split")]
    tl_rows = [r for r in ai_rows if r not in pl_rows]
    last_tl = tl_rows[-1] if tl_rows else {}
    last_pl = pl_rows[-1] if pl_rows else {}
    def combo(rows):
        out = []
        for r in rows:
            txt = f"{r.get('engine') or 'claude'} {r.get('model') or ''}".strip()
            if txt not in out:
                out.append(txt)
        return out
    # Dev model(s) from the OpenCode runs inside the code windows
    models = []
    n_runs = 0
    for s, e, _ in code_w:
        rs, _ = dev_runs(s, e)
        n_runs += len(rs)
        for r in rs:
            if r["model"] not in models:
                models.append(r["model"])
    stage = v["stage"]

    def sdur(ws):
        return fmt_dur(sum(e - s for s, e, _ in ws)) if ws else ""

    def pstate(key):
        order = {"plan": 0, "code": 1, "verify": 2, "merge": 3}
        cur = {"plan": 0, "code": 1, "verify": 2, "merged": 3, "shipped": 4}.get(stage, 0)
        if v["state"] in ("BLOCKED",) and key == stage:
            return "blocked"
        if v["state"] == "cancelled":
            return "todo"
        if order[key] < cur:
            return "done"
        if order[key] == cur:
            return "active" if stage not in ("merged", "shipped") else "done"
        return "todo"

    pipeline = [
        {"key": "plan", "label": "Plan", "status": pstate("plan"), "duration": sdur(plan_w), "who": "Planner"},
        {"key": "code", "label": "Code", "status": pstate("code"), "duration": sdur(code_w), "who": "Dev (OpenCode)",
         "detail": f"{v['steps_done']}/{v['steps_total']} bước"},
        {"key": "verify", "label": "Verify & review", "status": pstate("verify"), "duration": sdur(verify_w), "who": "Tech Lead",
         "detail": v["verify"]},
        {"key": "merge", "label": "Merge", "status": "done" if stage in ("merged", "shipped") else "todo", "duration": "", "who": "Tech Lead",
         "detail": "đã ship" if stage == "shipped" else ("đã vào staging" if stage == "merged" else "")},
    ]
    working = {"plan": "planner", "split": "planner", "verify": "techlead", "code": "dev"}.get(stage, "")
    if v["waiting_user"] or v["state"] in ("done", "shipped", "cancelled"):
        working = ""
    watcher_alive = os.path.exists(f"{AG}/watcher.pid")
    agents = [
        {"key": "manager", "name": "Manager", "role": "Điều phối: nhận việc, xếp hàng, báo Telegram (code, không AI)",
         "engine": "daemon", "model": "", "status": "watching" if env.get("AUTO_MODE") == "true" else "paused"},
        {"key": "planner", "name": "Planner", "role": "Lên plan, sửa plan, tách việc dài",
         "engine": last_pl.get("engine", env.get("PLAN_ENGINE", "claude")),
         "model": last_pl.get("model") or (env.get("PLAN_MODEL", "") if env.get("PLAN_ENGINE") == "opencode" else (env.get("MODEL_PLANNER") or env.get("MODEL_TECHLEAD", ""))),
         "detail": " · ".join(combo(pl_rows)),
         "status": "working" if working == "planner" else ("idle" if pl_rows else "waiting"),
         "calls": len(pl_rows), "turns": sum(int(r.get("turns") or 0) for r in pl_rows)},
        {"key": "techlead", "name": "Tech Lead", "role": "Verify, review, merge",
         "engine": last_tl.get("engine", "claude"),
         "model": last_tl.get("model") or env.get("MODEL_TECHLEAD", ""), "detail": " · ".join(combo(tl_rows)),
         "status": "working" if working == "techlead" else ("idle" if tl_rows else "waiting"),
         "calls": len(tl_rows), "turns": sum(int(r.get("turns") or 0) for r in tl_rows)},
        {"key": "dev", "name": "Dev", "role": "Viết code từng bước, chạy test, commit",
         "engine": "opencode", "model": ", ".join(models), "status": "working" if working == "dev" else ("idle" if n_runs else "waiting"),
         "calls": n_runs, "watcher": watcher_alive},
        {"key": "activity", "name": "Activity", "role": "Log gộp của phòng cho ticket này", "engine": "log", "model": "", "status": "log"},
    ]
    handoffs = []
    for e in v["_events"]:
        if e["kind"] == "check":
            handoffs.append({"when": e["when"], "text": e["label"]})
        elif e["mark"] == "▶":
            handoffs.append({"when": e["when"], "text": f"{ {'techlead': 'Tech Lead', 'planner': 'Planner'}.get(e['who'], e['who']) } bắt đầu: {e['label']}"
                             + (f" ({e['engine']} {e['model']})" if e["model"] else "")})
        elif e["mark"] == "✔":
            handoffs.append({"when": e["when"], "text": f"xong: {e['label']}"})
        else:
            handoffs.append({"when": e["when"], "text": f"{e['mark']} {e['label']}"})
    for line in ro.read_board():
        m = re.match(rf"^- \[(\d{{4}}-\d\d-\d\d \d\d:\d\d)\] (.*)$", line)
        if m and re.search(rf"\b{tid}\b", m.group(2)):
            handoffs.append({"when": m.group(1) + ":00", "text": m.group(2), "board": True})
    handoffs.sort(key=lambda h: h["when"])
    stg = env.get("STAGING_BRANCH", "staging")
    commits = [{"hash": h, "subject": s} for h, s in ro.task_commits(t["slug"], stg)]
    if not commits:   # the task branch is deleted after the squash merge: the commits that touched the task file are what is left
        files = glob.glob(f"{AG}/tasks/*{t['slug']}*.md")
        if files:
            rc, out = ro.git("log", "--format=%h\t%s", "-8", stg, "--", files[0])
            commits = [{"hash": a.split("\t")[0], "subject": a.split("\t")[1]} for a in out.splitlines() if "\t" in a] if rc == 0 else []
    epic_md = ""
    if t["epic"]:
        epic_md = read(f"{AG}/epics/{t['epic']}.md")[:60000]
    return {
        "ticket": public(v),
        "plan_md": text[:80000], "epic_md": epic_md, "github": github_info(t, env),
        "goal": "\n".join(ro.section_lines(text, "Mục tiêu")),
        "idea": "\n".join(ro.section_lines(text, "Ý tưởng")),
        "steps": [{k: s[k] for k in ("n", "done", "level", "text", "replaced")} for s in v["_steps"]],
        "tests": tests_of(text),
        "verify_notes": [l for l in ro.section_lines(text, "Verify") if not l.startswith("VERIFY:")][:8],
        "notes": [l.strip() for l in text.splitlines() if l.strip().startswith(("Lưu ý:", "Cảnh báo:"))][:8],
        "pipeline": pipeline, "agents": agents, "handoffs": handoffs[-40:], "commits": commits[:30],
        "usage": {"calls": len(usage), "cost_usd": round(cost, 4),
                  "input": sum(int(r.get("input") or 0) for r in usage), "output": sum(int(r.get("output") or 0) for r in usage)},
        "plan_engine": env.get("PLAN_ENGINE", "claude"), "plan_model": env.get("PLAN_MODEL", ""),
    }


# ---------- terminal text of one agent for one ticket ----------
HDR_TL = re.compile(r"^━━ (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) ━━ (.*)$")
HDR_TOOLS = re.compile(r"^━━ (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) (\S+) · (.*)$")
C = {"bold": "\x1b[1m", "dim": "\x1b[90m", "yel": "\x1b[1;33m", "cyan": "\x1b[1;36m", "grn": "\x1b[32m", "red": "\x1b[31m", "off": "\x1b[0m"}
LOG_CAP = 400_000


def blocks(text, rx):
    out, cur = [], None
    for line in text.splitlines():
        m = rx.match(line)
        if m:
            cur = {"m": m, "lines": []}
            out.append(cur)
        elif cur is not None:
            cur["lines"].append(line)
    return out


def log_ai(tid, want):
    """Terminal text of the Claude/OpenCode calls of one ticket. `want` = "planner" (plan, revise, split) or "techlead" (the rest).
    Older logs filed plan calls under techlead.log, newer ones use planner.log: both files are read and split by what the call did."""
    tl = sorted(blocks(read(f"{AG}/logs/techlead.log"), HDR_TL) + blocks(read(f"{AG}/logs/planner.log"), HDR_TL), key=lambda b: b["m"].group(1))
    tools = [b for b in blocks(read(f"{AG}/logs/tools.log"), HDR_TOOLS) if b["m"].group(2) in ("techlead", "planner")]
    out = []
    starts = [epoch(b["m"].group(1)) for b in tl]
    for k, b in enumerate(tl):
        label = b["m"].group(2)
        if not label.startswith(tid + " "):
            continue
        is_plan = kind_of(label.split(" ", 1)[-1]) in ("plan", "split")
        if is_plan != (want == "planner"):
            continue
        ts = epoch(b["m"].group(1))
        # Calls run one after another, so a call's tools block carries its start time (new logs) or its end time (older ones):
        # either way it falls between this call's start and the next call's start. A long verify no longer loses its tool lines.
        hi = starts[k + 1] + 5 if k + 1 < len(starts) else float("inf")
        tb = next((x for x in reversed(tools) if ts - 5 <= epoch(x["m"].group(1)) <= hi and re.sub(r"\s*\(opencode\)$", "", x["m"].group(3)) == label), None)
        eng = " (opencode)" if tb and "(opencode)" in tb["m"].group(3) else ""
        out.append(f"{C['yel']}━━ {b['m'].group(1)} ━━ {label}{eng}{C['off']}")
        if tb:
            out += [f"{C['dim']}{l}{C['off']}" for l in tb["lines"] if l.strip()]
            out.append("")
        out += b["lines"]
        out.append("")
    return "\n".join(out)


def log_techlead(tid):
    return log_ai(tid, "techlead")


def log_planner(tid):
    return log_ai(tid, "planner")


def log_manager(tid):
    rx = re.compile(rf"\b{tid}\b")
    return "\n".join(l for l in read(f"{AG}/logs/manager.log").splitlines() if rx.search(l))


def log_activity(tid):
    rx = re.compile(rf"\b{tid}\b")
    return "\n".join(l for l in read(f"{AG}/logs/activity.log").splitlines() if rx.search(strip_ansi(l)))


def log_dev(tid):
    lines = ro.read_board()
    t = next((x for x in ro.tasks(lines) if x["id"] == tid), None)
    if not t:
        return ""
    now = now_ts()
    _, code_w, _ = windows(ticket_events(tid), now, running=t["state"] == "in_progress")
    if not code_w:
        return f"{C['dim']}(Dev chưa nhận việc cho {tid}){C['off']}"
    out, data = [], b""
    for s, e, _ in code_w:
        runs, data = dev_runs(s, e)
        for r in runs:
            chunk = data[r["start"]:r["end"]].decode("utf8", errors="replace").rstrip()
            out.append(chunk)
    if not out:
        return f"{C['dim']}(Không còn log Dev trong run.log cho {tid}: đã bị dọn bằng /clearlog){C['off']}"
    return "\n\n".join(out)


def cmd_log(agent, tid, since_etag=""):
    fn = {"manager": log_manager, "planner": log_planner, "techlead": log_techlead, "dev": log_dev, "activity": log_activity}.get(agent)
    if not fn:
        return {"error": "agent không hợp lệ"}
    files = {"manager": ["logs/manager.log"], "planner": ["logs/planner.log", "logs/techlead.log", "logs/tools.log"], "techlead": ["logs/techlead.log", "logs/planner.log", "logs/tools.log"], "dev": ["run.log", "logs/manager.log"],
             "activity": ["logs/activity.log"]}[agent]
    etag = "-".join(f"{int(os.path.getmtime(f'{AG}/{f}') * 1000)}:{os.path.getsize(f'{AG}/{f}')}" for f in files if os.path.exists(f"{AG}/{f}"))
    if since_etag and since_etag == etag:
        return {"unchanged": True, "etag": etag}
    text = fn(tid)
    truncated = False
    if len(text) > LOG_CAP:
        text, truncated = text[-LOG_CAP:], True
    if not text.strip():
        text = f"{C['dim']}(chưa có log của {agent} cho {tid}){C['off']}"
    return {"etag": etag, "text": text, "truncated": truncated}


# ---------- config ----------
# (key, label, group, kind, options/range, default, help). Kinds: bool, enum, int, text, model, paths. Stored in .agents/room.env.
CONFIG_SCHEMA = [
    ("PLAN_APPROVAL", "Duyệt plan", "Chạy việc", "enum", ["auto", "ask"], "auto", "auto = tự duyệt, chỉ dừng khi rủi ro hoặc thiếu ngữ cảnh · ask = luôn chờ bạn duyệt bằng thẻ"),
    ("AUTO_SPLIT", "Tách việc", "Chạy việc", "enum", ["lines", "claude", "smart"], "lines", "lines = mỗi dòng một task · smart = việc dài được Planner tách thành các task có thứ tự · claude = Manager tách"),
    ("SPLIT_MIN_CHARS", "Ngưỡng việc dài (ký tự)", "Chạy việc", "int", [100, 5000], "300", "Dòng /task từ ngần này ký tự được coi là việc dài khi AUTO_SPLIT=smart"),
    ("MAX_FIX_CYCLES", "Số vòng sửa tối đa", "Chạy việc", "int", [1, 5], "2", "Verify fail thì sửa tối đa ngần này vòng trước khi báo kẹt"),
    ("KEEP_SHIPPED", "Giữ task đã ship", "Chạy việc", "int", [0, 50], "5", "Số task đã ship giữ lại trên board sau /ship"),
    ("COMMIT_LINKS", "Link commit trên Telegram", "Chạy việc", "bool", None, "true", "Daemon push nhánh task lên GitHub để báo cáo có link commit"),
    ("CHAT_WITH_CLAUDE", "Claude trả lời tin thường", "Chạy việc", "bool", None, "false", "Bật thì tin không có lệnh được Claude trả lời (tốn quota)"),
    ("MAX_TURNS_TECHLEAD", "Số lượt tối đa của Tech Lead", "Giới hạn", "int", [10, 400], "150", "Chặn một lần chạy lạc đốt quota"),
    ("MAX_TURNS_MANAGER", "Số lượt tối đa của Manager", "Giới hạn", "int", [1, 200], "20", ""),
    ("MAX_TURNS_PLAN", "Số lượt tối đa của /plan", "Giới hạn", "int", [5, 200], "40", "Câu hỏi /plan chỉ đọc repo"),
    ("ATTACH_ROOTS", "Thư mục cho @đính kèm", "Chạy việc", "paths", None, "~/Downloads:~/Desktop", "Trong /task và /revise, @tên chỉ lấy được file hoặc thư mục nằm trong các thư mục này (cách nhau bằng dấu :). Không nhận thư mục nhà hay /"),
    ("ATTACH_MAX_MB", "Dung lượng đính kèm tối đa (MB)", "Chạy việc", "int", [1, 2000], "200", "Tổng dung lượng các thứ đính kèm bằng @ trong một lệnh"),
    ("PUSH_STAGING", "Đẩy staging lên GitHub sau mỗi lần merge", "Chạy việc", "bool", None, "false", "Bật thì link commit của ticket mở được ngay trên GitHub; tắt thì chỉ mở được sau /ship"),
    ("KEEP_AWAKE", "Giữ máy thức", "Máy", "bool", None, "true", "Bọc manager và watcher bằng caffeinate (macOS). Áp dụng khi khởi động lại phòng"),
    ("BATTERY_WARN", "Cảnh báo pin dưới (%)", "Máy", "int", [0, 100], "40", "Báo Telegram khi máy chạy bằng pin dưới ngưỡng này. 0 = tắt"),
]
# The agent roles that can run on Claude Code or on OpenCode. Per role: <KEY>_ENGINE, <KEY>_MODEL (an OpenCode model, provider/model),
# <KEY>_CLAUDE_MODEL (a Claude model, overrides MODEL_TECHLEAD / MODEL_MANAGER). The daemon reads them on every call (manager-loop.sh role_key).
AGENT_ROLES = [
    {"key": "PLAN", "agent": "Planner", "title": "Lên plan", "claude_default": "MODEL_PLANNER", "readonly": False,
     "desc": "Lên plan cho từng ticket, sửa plan theo góp ý của bạn, tách việc dài thành nhiều ticket"},
    {"key": "FINISH", "agent": "Tech Lead", "title": "Verify, review, merge", "claude_default": "MODEL_TECHLEAD", "readonly": False,
     "desc": "Kiểm tra việc Dev vừa làm (typecheck, test, mở trình duyệt), review diff, rồi squash merge vào staging"},
    {"key": "ASK", "agent": "Planner", "title": "Hỏi đáp /plan", "claude_default": "MODEL_PLANNER", "readonly": True,
     "desc": "Đọc code để trả lời câu hỏi /plan của bạn. Chỉ đọc: không sửa file, không chạy lệnh"},
    {"key": "MANAGER", "agent": "Manager", "title": "Các lượt AI của Manager", "claude_default": "MODEL_MANAGER", "readonly": True,
     "desc": "Tổng hợp câu trả lời /plan và vài việc nhỏ khác. Phần còn lại của Manager là code thường, không tốn AI"},
]
for _r in AGENT_ROLES:
    CONFIG_SCHEMA.append((f"{_r['key']}_ENGINE", f"{_r['title']}: phương thức", "Agents", "enum", ["claude", "opencode"], "claude", "claude = Claude Code · opencode = OpenCode với model bên dưới"))
    CONFIG_SCHEMA.append((f"{_r['key']}_MODEL", f"{_r['title']}: model OpenCode", "Agents", "model", None, "", "provider/model, xem `opencode models`"))
    CONFIG_SCHEMA.append((f"{_r['key']}_CLAUDE_MODEL", f"{_r['title']}: model Claude", "Agents", "model", None, "", "haiku, sonnet, opus hoặc id đầy đủ; trống = theo model mặc định của Tech Lead/Manager"))
CONFIG_SCHEMA += [
    ("MODEL_TECHLEAD", "Model Claude mặc định của Tech Lead", "Agents", "model", None, "", "Dùng cho các vai Tech Lead chưa chọn model Claude riêng; trống = mặc định của claude"),
    ("MODEL_PLANNER", "Model Claude mặc định của Planner", "Agents", "model", None, "", "Dùng cho Planner (lên/sửa plan, tách task, /plan); trống = như Tech Lead"),
    ("MODEL_MANAGER", "Model Claude mặc định của Manager", "Agents", "model", None, "", "Dùng cho các lượt AI của Manager"),
    ("ENGINE_FALLBACK", "Khi OpenCode lỗi", "Agents", "enum", ["claude", "none"], "claude", "claude = lượt đó rơi về Claude Code CLI · none = báo lỗi, không gọi claude (dùng khi chỉ muốn đi bằng API key qua OpenCode)"),
    ("ENGINES_UNTIL", "Dùng OpenAI đến ngày", "Agents", "date", None, "", "YYYY-MM-DD. Sau ngày này mọi vai tự quay về Claude Code (gói OpenAI có hạn). Trống = không giới hạn"),
]
AGENT_KEYS = {c[0] for c in CONFIG_SCHEMA if c[2] == "Agents"}
CLAUDE_MODELS = ["", "haiku", "sonnet", "opus"]
READONLY_KEYS = ["PROJECT_NAME", "TELEGRAM_TOPIC_ID", "APP_PORT", "PLAYWRIGHT_BASE_URL", "STAGING_BRANCH", "MAIN_BRANCH", "AUTO_MODE"]
MODEL_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,80}$")


def cmd_config():
    env = ro.read_env()
    items = []
    for key, label, group, kind, opt, default, why in CONFIG_SCHEMA:
        items.append({"key": key, "label": label, "group": group, "kind": kind, "options": opt, "default": default, "help": why,
                      "value": env.get(key, default), "set": key in env})
    return {"items": items, "readonly": [{"key": k, "value": env.get(k, "")} for k in READONLY_KEYS if k in env],
            "kit_version": read(f"{AG}/kit-version").strip()}


def normalize(spec, value):
    """(ok, value): the value as it is stored in room.env, or not ok when it is not valid for the setting."""
    _, label, _, kind, opt, default, _ = spec
    value = str(value).strip()
    if kind == "bool":
        v = {"true": "true", "on": "true", "false": "false", "off": "false"}.get(value.lower())
        return (v is not None), v
    if kind == "enum":
        return (value.lower() in opt), value.lower()
    if kind == "int":
        return (bool(re.fullmatch(r"\d+", value)) and opt[0] <= int(value) <= opt[1]), value
    if kind == "model":
        return (value == "" or bool(MODEL_RE.fullmatch(value))), value
    if kind == "paths":
        v = ro.valid_roots(value)
        return (v is not None), v
    if kind == "date":
        try:
            if value:
                datetime.strptime(value, "%Y-%m-%d")
            return True, value
        except ValueError:
            return False, value
    return True, value


def cmd_config_set(key, value):
    spec = next((c for c in CONFIG_SCHEMA if c[0] == key), None)
    if not spec:
        return {"ok": False, "error": f"{key} không sửa được từ dashboard"}
    ok, value = normalize(spec, value)
    if not ok:
        return {"ok": False, "error": f"giá trị không hợp lệ cho {spec[1]}"}
    before = ro.read_env().get(key, spec[5])
    ro.set_env(key, value)
    lines = ro.read_board()
    ro.log_line(lines, f"dashboard: {key} {before or '(trống)'} → {value or '(trống)'}.")
    ro.write_board(lines)
    return {"ok": True, "key": key, "before": before, "value": value}


# ---------- context (CONTEXT_DIRS) ----------
CONTEXT_VAR_RE = r'^\s*(?:export\s+)?CONTEXT_DIRS=(?:"([^"]*)"|\'([^\']*)\'|(\S*))'


def read_context_raw():
    """[(path thô, mô tả thô)] theo thứ tự trong CONTEXT_DIRS của .agents/room.env."""
    m = re.search(CONTEXT_VAR_RE, read(f"{AG}/room.env"), re.M)
    v = next((g for g in (m.groups() if m else ()) if g is not None), "")
    out = []
    for raw in re.split(r"[\n;]+", v):
        raw = raw.strip()
        if not raw or raw.startswith("#"):
            continue
        p, _, d = raw.partition("|")
        out.append((p.strip(), d.strip()))
    return out


def check_path(raw, project, allow_project=False, seen=None):
    """Lỗi tiếng Việt (str) hoặc None. `seen` là tập realpath đã dùng (được thêm vào khi hợp lệ)."""
    path = (raw or "").strip() if isinstance(raw, str) else ""
    if not path:
        return "đường dẫn trống"
    if any(ch in path for ch in (";", "|", '"', "\n", "\r")):
        return 'đường dẫn không được chứa ; | " hoặc xuống dòng'
    if not (path.startswith("/") or path == "~" or path.startswith("~/")):
        return "đường dẫn phải bắt đầu bằng / hoặc ~"
    real = os.path.realpath(os.path.expanduser(path))
    if not os.path.isdir(real):
        return "thư mục không tồn tại"
    if not allow_project and real == os.path.realpath(project):
        return "đây là chính thư mục project"
    if seen is not None:
        if real in seen:
            return "đường dẫn bị trùng"
        seen.add(real)
    return None


def validate_context_item(raw_path, desc, project, seen):
    err = check_path(raw_path, project, False, seen)
    if err:
        return err
    desc = (desc or "").strip() if isinstance(desc, str) else ""
    if any(ch in desc for ch in ('"', ";", "|", "\n", "\r")):
        return 'mô tả không được chứa " ; | hoặc xuống dòng'
    return None


def cmd_context():
    project = os.path.realpath(os.getcwd())
    listed = []
    try:
        r = subprocess.run(["python3", os.path.join(KIT, "scripts", "context-perm.py"), "list"],
                           capture_output=True, text=True, timeout=30)
        listed = json.loads(r.stdout or "[]")
    except (OSError, subprocess.SubprocessError, ValueError):
        listed = []
    by_path = {e.get("path"): e for e in listed if isinstance(e, dict)}
    items, used = [], set()
    for path, desc in read_context_raw():
        real = os.path.realpath(os.path.expanduser(path))
        if real in used:
            continue
        if real in by_path:
            used.add(real)
            items.append(dict(by_path[real], missing=False))
        elif not os.path.isdir(real):
            used.add(real)
            items.append({"path": path, "name": os.path.basename(path.rstrip("/")) or path, "description": desc,
                          "git": False, "branch": "", "dirty": 0, "last": "", "docs": [], "graph": False,
                          "missing": True})
        # còn lại: tồn tại nhưng `list` bỏ (chính project) -> bỏ qua
    return {"items": items}


def cmd_context_set(payload):
    items = payload.get("items") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        return {"ok": False, "error": "thiếu danh sách items"}
    project, seen, parts = os.getcwd(), set(), []
    for i, it in enumerate(items, 1):
        if not isinstance(it, dict):
            return {"ok": False, "error": f"Mục {i}: dữ liệu không hợp lệ"}
        path, desc = it.get("path"), it.get("description", "")
        err = validate_context_item(path, desc, project, seen)
        if err:
            return {"ok": False, "error": f"Mục {i}: {err}"}
        path, desc = path.strip(), (desc or "").strip()
        parts.append(path if not desc else f"{path}|{desc}")
    value = ";".join(parts)
    envf = ro.ENVF
    text = read(envf)
    new, n = re.subn(r'^CONTEXT_DIRS="[^"]*"', lambda _m: f'CONTEXT_DIRS="{value}"', text, count=1, flags=re.M)
    if n:
        with open(envf, "w", encoding="utf8") as f:
            f.write(new)
    else:
        ro.set_env("CONTEXT_DIRS", value)
    lines = ro.read_board()
    ro.log_line(lines, f"dashboard: CONTEXT_DIRS cập nhật ({len(parts)} thư mục).")
    ro.write_board(lines)
    return {"ok": True, "count": len(parts)}


def cmd_context_check(path):
    path = (path or "").strip()
    err = check_path(path, os.getcwd(), False)
    return {"ok": err is None, "path": path, "error": err or ""}


def cmd_context_subrepos(path):
    path = (path or "").strip()
    err = check_path(path, os.getcwd(), True)
    if err:
        return {"ok": False, "error": err, "dirs": []}
    me = os.path.realpath(os.getcwd())
    base = os.path.realpath(os.path.expanduser(path))
    dirs = []
    try:
        entries = sorted(os.scandir(base), key=lambda e: e.name)
    except OSError as e:
        return {"ok": False, "error": f"không đọc được thư mục: {e.strerror or e}", "dirs": []}
    for e in entries:
        if e.name.startswith(".") or not e.is_dir():
            continue
        if not os.path.exists(os.path.join(e.path, ".git")) or os.path.realpath(e.path) == me:
            continue
        dirs.append({"path": os.path.join(path, e.name), "name": e.name})
    return {"ok": True, "dirs": dirs}


def cmd_config_sh():
    return {"text": read(f"{AG}/config.sh"), "exists": os.path.exists(f"{AG}/config.sh")}


def cmd_config_sh_write(new_text):
    with tempfile.NamedTemporaryFile("w", suffix=".sh", delete=False, encoding="utf8") as f:
        f.write(new_text)
        tmp = f.name
    try:
        r = subprocess.run(["bash", "-n", tmp], capture_output=True, text=True)
    finally:
        os.unlink(tmp)
    if r.returncode != 0 or r.stderr.strip():   # macOS bash 3.2 can print "unexpected EOF" and still exit 0
        return {"ok": False, "error": "bash -n báo lỗi cú pháp: " + r.stderr.strip().replace(tmp, "config.sh")[:400]}
    path = f"{AG}/config.sh"
    backup = ""
    if os.path.exists(path):
        backup = f"{path}.bak-{datetime.now():%Y%m%d-%H%M%S}"
        with open(backup, "w", encoding="utf8") as f:
            f.write(read(path))
    tmp2 = path + ".tmp"
    with open(tmp2, "w", encoding="utf8") as f:
        f.write(new_text)
    os.replace(tmp2, path)
    return {"ok": True, "backup": backup}


# ---------- can the room be upgraded now ----------
# ---------- agents: which method (Claude Code / OpenCode) and which model each role runs on ----------
def role_of_usage(row):
    label = str(row.get("label", ""))
    if "plan: tổng hợp" in label or "plan: tìm hiểu" in label:
        return "ASK"
    if row.get("role") == "manager":
        return "MANAGER"
    if "lên plan" in label or "sửa plan" in label or "tách task" in label:
        return "PLAN"
    if "verify" in label:
        return "FINISH"
    return ""


def usage_by_role(days=7):
    since = now_ts() - days * 86400
    out = {r["key"]: {"claude": 0, "opencode": 0, "tokens": 0, "cost": 0.0} for r in AGENT_ROLES}
    for line in read(f"{AG}/logs/usage.log").splitlines():
        if not line.startswith("{"):
            continue
        try:
            r = json.loads(line)
        except ValueError:
            continue
        k = role_of_usage(r)
        if k not in out or epoch(r.get("ts", "")) < since:
            continue
        out[k]["opencode" if r.get("engine") == "opencode" else "claude"] += 1
        out[k]["tokens"] += int(r.get("input") or 0) + int(r.get("output") or 0)
        out[k]["cost"] += float(r.get("cost_usd") or 0)
    for v in out.values():
        v["cost"] = round(v["cost"], 2)
    return out


def array_span(text, name):
    """(start, end) of `NAME=( ... )` in a bash file, `end` just after the closing paren; comments and quotes are skipped."""
    m = re.search(rf"^{name}=\(", text, re.M)
    if not m:
        return None
    i, depth, inq = m.end(), 1, False
    while i < len(text) and depth:
        c = text[i]
        if c == '"' and text[i - 1] != "\\":
            inq = not inq
        elif not inq:
            if c == "#":
                nl = text.find("\n", i)
                i = len(text) if nl < 0 else nl
                continue
            depth += (c == "(") - (c == ")")
        i += 1
    return (m.start(), i) if not depth else None


def parse_dev():
    text = read(f"{AG}/config.sh")
    out = {"exists": bool(text), "models": [], "rules": [], "labels": ["dễ", "vừa", "khó"],
           "verify_agent": (re.search(r'^DEFAULT_VERIFY_AGENT="([^"]*)"', text, re.M) or [None, ""])[1],
           "verify_model": (re.search(r'^DEFAULT_VERIFY_MODEL="([^"]*)"', text, re.M) or [None, ""])[1]}
    sp = array_span(text, "MODELS")
    if sp:
        out["models"] = re.findall(r'"([^"]*)"', re.sub(r"#[^\n]*", "", text[sp[0]:sp[1]]))
    sp = array_span(text, "MEDIUM_RULES")
    if sp:
        for e in re.findall(r'"([^"]*)"', re.sub(r"#[^\n]*", "", text[sp[0]:sp[1]])):
            if "=" in e:
                pre, mod = e.split("=", 1)
                out["rules"].append({"prefix": pre, "model": mod})
    return out


def cmd_dev_set(payload):
    text = read(f"{AG}/config.sh")
    if not text:
        return {"ok": False, "error": "project chưa có .agents/config.sh"}
    models = payload.get("models")
    rules = payload.get("rules")
    if models is not None:
        if len(models) != 3 or any(not MODEL_RE.fullmatch(str(m)) for m in models):
            return {"ok": False, "error": "cần đúng 3 model (dễ, vừa, khó), mỗi cái dạng provider/model"}
        sp = array_span(text, "MODELS")
        if not sp:
            return {"ok": False, "error": "không thấy khối MODELS trong config.sh"}
        idx, lines = 0, []
        for line in text[sp[0]:sp[1]].split("\n"):
            m = re.match(r'^(\s*)"[^"]*"(.*)$', line)
            if m and idx < 3:
                line = f'{m.group(1)}"{models[idx]}"{m.group(2)}'
                idx += 1
            lines.append(line)
        if idx != 3:
            return {"ok": False, "error": "khối MODELS không có đủ 3 dòng model để sửa"}
        text = text[:sp[0]] + "\n".join(lines) + text[sp[1]:]
    if rules is not None:
        clean = []
        for r in rules:
            pre, mod = str(r.get("prefix", "")).strip(), str(r.get("model", "")).strip()
            if not re.fullmatch(r"[A-Za-z0-9._/-]{1,60}", pre) or not MODEL_RE.fullmatch(mod):
                return {"ok": False, "error": f"quy tắc không hợp lệ: {pre!r} → {mod!r}"}
            clean.append((pre, mod))
        sp = array_span(text, "MEDIUM_RULES")
        comments = {}
        if sp:
            for line in text[sp[0]:sp[1]].split("\n"):
                m = re.match(r'^\s*"([^"=]*)=[^"]*"\s*(#.*)$', line)
                if m:
                    comments[m.group(1)] = m.group(2)
        body = "".join(('  ' + f'"{p_}={m_}"').ljust(48) + (comments.get(p_, "") and "  " + comments[p_]) + "\n" for p_, m_ in clean)
        block = "MEDIUM_RULES=(\n" + body + ")" if clean else "MEDIUM_RULES=()"
        if sp:
            text = text[:sp[0]] + block + text[sp[1]:]
        else:
            sm = array_span(text, "MODELS")
            at = sm[1] if sm else len(text)
            text = text[:at] + "\n\n" + block + text[at:]
    return cmd_config_sh_write(text)


def agent_activity():
    """What each of the four agents is doing right now, from the board: {manager|planner|dev|techlead: {status, items:[{id, text}]}}."""
    lines = ro.read_board()
    now = now_ts()
    env = ro.read_env()
    auto = env.get("AUTO_MODE") == "true"
    work = {"manager": [], "planner": [], "dev": [], "techlead": []}
    for t in ro.tasks(lines):
        if t["done"] or t["state"] in ("cancelled", "shipped", "done"):
            continue
        v = view_of(t, lines, now)
        st, tid, title = t["state"], t["id"], short_title(t["title"])
        if st == "splitting":
            work["planner"].append({"id": tid, "text": "tách yêu cầu dài thành task"})
        elif st in ("planning", "revise"):
            work["planner"].append({"id": tid, "text": "sửa plan theo góp ý" if st == "revise" else "đang lên plan"})
        elif st == "plan_ready":
            work["manager"].append({"id": tid, "text": "duyệt plan"})
        elif st == "approved":
            work["manager"].append({"id": tid, "text": "giao việc cho Dev"})
        elif st == "in_progress":
            if v["stage"] == "verify":
                work["techlead"].append({"id": tid, "text": "verify, review, merge"})
            else:
                n = f" · bước {v['steps_done']}/{v['steps_total']}" if v["steps_total"] else ""
                work["dev"].append({"id": tid, "text": "đang viết code" + n})
    waiting = [{"id": t["id"], "text": "chờ bạn" + (" duyệt plan" if t["state"] == "awaiting_plan" else " trả lời" if t["state"] == "needs_info" else "")}
               for t in ro.tasks(lines) if not t["done"] and t["state"] in ("awaiting_plan", "needs_info")]
    out = {}
    for k, items in work.items():
        if k == "manager":
            items = items + waiting
        out[k] = {"status": "working" if items else ("idle" if auto else "paused"), "items": items}
    out["auto_mode"] = auto
    return out


def short_title(t):
    return (t or "")[:60]


def cmd_agents():
    env = ro.read_env()
    until = env.get("ENGINES_UNTIL", "")
    today = datetime.fromtimestamp(now_ts()).date()
    expired = False
    days_left = None
    try:
        if until:
            d = datetime.strptime(until, "%Y-%m-%d").date()
            expired, days_left = today > d, (d - today).days
    except ValueError:
        pass
    usage = usage_by_role()
    roles = []
    for r in AGENT_ROLES:
        k = r["key"]
        eng, oc, cm = env.get(f"{k}_ENGINE", "claude"), env.get(f"{k}_MODEL", ""), env.get(f"{k}_CLAUDE_MODEL", "")
        cdef = env.get(r["claude_default"], "")
        runs = "opencode" if (eng == "opencode" and oc and not expired) else "claude"
        roles.append({**{x: r[x] for x in ("key", "agent", "title", "desc", "readonly")}, "engine": eng, "opencode_model": oc, "claude_model": cm,
                      "claude_default": cdef, "runs_on": runs, "runs_model": oc if runs == "opencode" else (cm or cdef or "mặc định của claude"),
                      "usage_7d": usage[k]})
    # the daemon of a room that has not been upgraded only knows the plan switch: the other roles would be set but never used
    loop = read("scripts/manager-loop.sh")
    supports_all = "role_key()" in loop
    return {"roles": roles, "activity": agent_activity(), "until": until, "expired": expired, "days_left": days_left, "today": today.isoformat(), "claude_models": CLAUDE_MODELS,
            "fallback": env.get("ENGINE_FALLBACK", "claude") if env.get("ENGINE_FALLBACK", "claude") in ("claude", "none") else "claude",
            "daemon_supports_all_roles": supports_all, "kit_version": read(f"{AG}/kit-version").strip(),
            "dev": parse_dev(), "plan_approval": env.get("PLAN_APPROVAL", "auto")}


def cmd_agents_set(changes):
    spec = {c[0]: c for c in CONFIG_SCHEMA if c[0] in AGENT_KEYS}
    env = ro.read_env()
    clean, bad = {}, []
    for k, v in changes.items():
        if k not in spec:
            bad.append(k)
            continue
        ok, nv = normalize(spec[k], v)
        if not ok:
            bad.append(k)
        else:
            clean[k] = nv
    if bad:
        return {"ok": False, "error": "không hợp lệ: " + ", ".join(bad), "bad": bad}
    merged = {**env, **clean}
    for r in AGENT_ROLES:   # a role on OpenCode needs an OpenCode model, or the daemon would quietly stay on Claude
        k = r["key"]
        if merged.get(f"{k}_ENGINE") == "opencode" and not merged.get(f"{k}_MODEL"):
            return {"ok": False, "error": f"{r['title']}: chọn model OpenCode trước khi chuyển sang OpenCode", "bad": [f"{k}_MODEL"]}
    done = {}
    for k, v in clean.items():
        before = env.get(k, spec[k][5])
        if before != v:
            ro.set_env(k, v)
            done[k] = [before, v]
    if done:
        lines = ro.read_board()
        ro.log_line(lines, "dashboard: agents: " + "; ".join(f"{k} {b or '(trống)'} → {a or '(trống)'}" for k, (b, a) in done.items()) + ".")
        ro.write_board(lines)
    return {"ok": True, "changed": done}


PRESETS = {
    "claude": ("Tất cả agent chạy bằng Claude Code", []),
    "openai-plan": ("Chỉ việc lên plan chạy bằng OpenAI (OpenCode)", ["PLAN"]),
    "openai-techlead": ("Tech Lead chạy bằng OpenAI: lên plan, verify/review/merge và hỏi đáp /plan", ["PLAN", "FINISH", "ASK"]),
    "openai-all": ("Mọi agent chạy bằng OpenAI, kể cả các lượt AI của Manager", ["PLAN", "FINISH", "ASK", "MANAGER"]),
}


def cmd_agents_preset(name, model="", until=""):
    if name not in PRESETS:
        return {"ok": False, "error": "preset không có"}
    text, on = PRESETS[name]
    env = ro.read_env()
    ch = {}
    for r in AGENT_ROLES:
        k = r["key"]
        ch[f"{k}_ENGINE"] = "opencode" if k in on else "claude"
        if k in on:
            m = model or env.get(f"{k}_MODEL") or env.get("PLAN_MODEL", "")
            if not m:
                return {"ok": False, "error": "chọn một model OpenAI cho preset này"}
            ch[f"{k}_MODEL"] = m
    if on:
        if until:
            try:
                if datetime.strptime(until, "%Y-%m-%d").date() < datetime.fromtimestamp(now_ts()).date():
                    return {"ok": False, "error": "ngày hết hạn đã qua"}
            except ValueError:
                return {"ok": False, "error": "ngày hết hạn phải dạng YYYY-MM-DD"}
        ch["ENGINES_UNTIL"] = until
    else:
        ch["ENGINES_UNTIL"] = ""   # back on Claude: there is nothing left to expire
    r = cmd_agents_set(ch)
    if r.get("ok"):
        r["summary"] = text + (f", đến hết ngày {until}" if on and until else "")
    return r


def cmd_readiness():
    env = ro.read_env()
    lines = ro.read_board()
    reasons = []
    if env.get("AUTO_MODE") == "true":
        reasons.append("AUTO_MODE đang bật (gõ /stop trong Telegram, hoặc đợi phòng chốt batch)")
    for f in glob.glob(f"{AG}/status/*.status"):
        if read(f).split()[:1] in (["queued"], ["running"]):
            reasons.append("OpenCode đang chạy " + os.path.basename(f).replace(".status", "")[:40])
    for t in ro.tasks(lines):
        if not t["done"] and t["state"] in ("planning", "plan_ready", "in_progress", "revise", "approved"):
            reasons.append(f"{t['id']} đang ở trạng thái {t['state']}")
    pid = read(f"{AG}/plan.pid").strip()
    if pid.isdigit():
        try:
            os.kill(int(pid), 0)
            reasons.append("đang trả lời một câu hỏi /plan")
        except OSError:
            pass
    rc, out = ro.git("status", "--porcelain")
    dirty = [l for l in out.splitlines() if l.strip()] if rc == 0 else []
    if dirty:
        reasons.append(f"cây git đang có {len(dirty)} thay đổi chưa commit")
    waiting = [t["id"] for t in ro.tasks(lines) if not t["done"] and t["state"] in ("awaiting_plan", "needs_info")]
    return {"ready": not reasons, "reasons": reasons, "waiting_for_you": waiting, "dirty": dirty[:6],
            "kit_version": read(f"{AG}/kit-version").strip()}


# ---------- the log files of a room ----------
LOG_FILES = [
    ("activity", "logs/activity.log", "Log gộp của phòng, theo giờ, màu theo vai (cái bạn thấy ở pane dashboard của tmux)"),
    ("manager", "logs/manager.log", "Daemon Manager: ▶ bắt đầu, ✔ xong, ⚠ lỗi, ⚙ việc tự động, có cả ngày giờ"),
    ("planner", "logs/planner.log", "Tin nhắn cuối của mỗi lượt Planner (lên plan, sửa plan, tách task, /plan)"),
    ("techlead", "logs/techlead.log", "Tin nhắn cuối của mỗi lượt Tech Lead (verify, review, merge; log cũ còn cả lên plan)"),
    ("tools", "logs/tools.log", "Từng tool call của Planner và Tech Lead: file đã đọc, lệnh đã chạy (xem lượt nào đọc nhiều)"),
    ("run", "run.log", "OpenCode (Dev): toàn bộ output của các lượt code, kèm giờ và số giây"),
    ("usage", "logs/usage.log", "Token, chi phí và số lượt của mỗi lần gọi Claude/OpenCode (JSON, có thể xem dạng gọn)"),
    ("plan", "logs/plan.log", "Chế độ /plan (hỏi đáp chỉ đọc)"),
    ("ops", "logs/ops.log", "Lỗi của code kit (room-ops) và cảnh báo như git push thất bại"),
    ("manager.err", "logs/manager.err", "stderr của Manager"),
    ("planner.err", "logs/planner.err", "stderr của Planner"),
    ("techlead.err", "logs/techlead.err", "stderr của Tech Lead"),
]
ERR_RE = re.compile(r"⚠|⛔|✘|❌|\bERROR\b|\berror\b|[Ll]ỗi|\bfail(ed|ure)?\b|\bFAIL\b|Traceback|[Ee]xception|stuck|kẹt", re.I)
OUT_CAP = 600_000


def cmd_logs():
    out = []
    now = now_ts()
    for key, rel, desc in LOG_FILES:
        f = f"{AG}/{rel}"
        if not os.path.exists(f):
            continue
        st = os.stat(f)
        out.append({"key": key, "name": os.path.basename(rel), "desc": desc, "size": st.st_size, "mtime": iso(st.st_mtime),
                    "age": int(now - st.st_mtime)})
    return {"logs": out}


def pretty_usage(line):
    try:
        r = json.loads(line)
    except ValueError:
        return line
    eng = r.get("engine") or "claude"
    cost = f" ${r['cost_usd']:.3f}" if r.get("cost_usd") else ""
    return (f"{r.get('ts', '')}  {r.get('role', ''):8} {str(r.get('label', ''))[:34]:34} {eng:8} {str(r.get('model', ''))[:26]:26} "
            f"{r.get('turns', 0):>3}t  in {r.get('input', 0):>7,} out {r.get('output', 0):>6,} cache {r.get('cache_read', 0):>8,}{cost}"
            + ("" if r.get("ok", True) else "  ✘ FAILED"))


def cmd_logfile(key, tail_bytes, etag="", query="", only_err="0", pretty="0"):
    spec = next((x for x in LOG_FILES if x[0] == key), None)
    if not spec:
        return {"error": "log không hợp lệ"}
    f = f"{AG}/{spec[1]}"
    if not os.path.exists(f):
        return {"etag": "none", "text": "", "size": 0, "missing": True}
    tail = max(20_000, min(int(tail_bytes or 400_000), 4_000_000))
    st = os.stat(f)
    tag = f"{int(st.st_mtime * 1000)}:{st.st_size}:{tail}:{query}:{only_err}:{pretty}"
    if etag and etag == tag:
        return {"unchanged": True, "etag": tag}
    with open(f, "rb") as fh:
        start = max(0, st.st_size - tail)
        fh.seek(start)
        data = fh.read()
    text = data.decode("utf8", errors="replace")
    cut = start > 0
    if cut and "\n" in text:
        text = text.split("\n", 1)[1]   # drop the line the cut went through
    lines = text.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    total = len(lines)
    if pretty == "1" and key == "usage":
        lines = [pretty_usage(l) for l in lines]
    if only_err == "1":
        lines = [l for l in lines if ERR_RE.search(strip_ansi(l))]
    if query:
        try:
            rx = re.compile(query, re.I)
        except re.error:
            rx = re.compile(re.escape(query), re.I)
        lines = [l for l in lines if rx.search(strip_ansi(l))]
    shown = len(lines)
    out = "\n".join(lines)
    clipped = False
    if len(out) > OUT_CAP:
        out, clipped = out[-OUT_CAP:], True
    return {"etag": tag, "text": out, "size": st.st_size, "from_start": not cut, "lines": total, "shown": shown, "clipped": clipped,
            "mtime": iso(st.st_mtime)}


# ---------- /plan questions asked in Telegram ----------
PLAN_ID_RE = re.compile(r"^\d{8}-\d{6}$")


def plan_when(pid):
    return f"{pid[:4]}-{pid[4:6]}-{pid[6:8]} {pid[9:11]}:{pid[11:13]}:{pid[13:15]}"


def cmd_plans():
    out = []
    running = False
    pidf = read(f"{AG}/plan.pid").strip()
    if pidf.isdigit():
        try:
            os.kill(int(pidf), 0)
            running = True
        except OSError:
            pass
    qs = sorted(glob.glob(f"{AG}/plan/*.question.md"), reverse=True)[:200]
    for i, q in enumerate(qs):
        pid = os.path.basename(q)[: -len(".question.md")]
        if not PLAN_ID_RE.match(pid):
            continue
        answer = read(f"{AG}/plan/{pid}.answer.md").strip()
        out.append({"id": pid, "when": plan_when(pid), "question": read(q).strip()[:400], "answered": bool(answer),
                    "running": running and i == 0 and not answer})
    return {"plans": out}


def cmd_plan_item(pid):
    if not PLAN_ID_RE.match(pid):
        return {"error": "mã không hợp lệ"}
    q = read(f"{AG}/plan/{pid}.question.md").strip()
    if not q and not os.path.exists(f"{AG}/plan/{pid}.question.md"):
        return {"error": "không thấy câu hỏi"}
    return {"id": pid, "when": plan_when(pid), "question": q, "answer": read(f"{AG}/plan/{pid}.answer.md").strip()[:80000],
            "findings": read(f"{AG}/plan/{pid}.findings.md").strip()[:80000]}


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    c, a = argv[1], argv[2:]
    if c == "board":
        out = cmd_board()
    elif c == "task":
        out = cmd_task(a[0])
    elif c == "log":
        out = cmd_log(a[0], a[1], a[2] if len(a) > 2 else "")
    elif c == "config":
        out = cmd_config()
    elif c == "config-set":
        out = cmd_config_set(a[0], a[1] if len(a) > 1 else "")
    elif c == "config-sh":
        out = cmd_config_sh()
    elif c == "config-sh-write":
        out = cmd_config_sh_write(sys.stdin.read())
    elif c == "agents":
        out = cmd_agents()
    elif c == "agents-set":
        out = cmd_agents_set(json.loads(sys.stdin.read() or "{}"))
    elif c == "agents-preset":
        out = cmd_agents_preset(a[0], a[1] if len(a) > 1 else "", a[2] if len(a) > 2 else "")
    elif c == "dev-set":
        out = cmd_dev_set(json.loads(sys.stdin.read() or "{}"))
    elif c == "readiness":
        out = cmd_readiness()
    elif c == "logs":
        out = cmd_logs()
    elif c == "logfile":
        out = cmd_logfile(a[0], a[1] if len(a) > 1 else "", a[2] if len(a) > 2 else "", a[3] if len(a) > 3 else "",
                          a[4] if len(a) > 4 else "0", a[5] if len(a) > 5 else "0")
    elif c == "analyze":
        spec = importlib.util.spec_from_file_location("dash_analyze", os.path.join(HERE, "analyze.py"))
        an = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(an)
        out = an.compute(sys.modules[__name__], a[0] if a else "7d")
    elif c == "cost":
        spec = importlib.util.spec_from_file_location("dash_cost", os.path.join(HERE, "cost.py"))
        cm = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cm)
        out = cm.compute(sys.modules[__name__], a[0] if a else "7d", a[1] if len(a) > 1 else "all")
    elif c == "context":
        out = cmd_context()
    elif c == "context-set":
        out = cmd_context_set(json.loads(sys.stdin.read() or "{}"))
    elif c == "context-check":
        out = cmd_context_check(a[0] if a else "")
    elif c == "context-subrepos":
        out = cmd_context_subrepos(a[0] if a else "")
    elif c == "plans":
        out = cmd_plans()
    elif c == "plan-item":
        out = cmd_plan_item(a[0])
    else:
        out = {"error": f"lệnh lạ: {c}"}
    json.dump(out, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
