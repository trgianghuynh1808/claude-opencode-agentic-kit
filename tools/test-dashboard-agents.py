#!/usr/bin/env python3
"""Dashboard agents (dashboard/dash_data.py): the four roles with engine + model per engine, what really runs (expiry, missing model),
usage of the last 7 days per role, batch changes that are validated before anything is written, the presets (back to Claude Code in one go,
OpenAI for the plan / the Tech Lead / everything, with an expiry date) and the Dev models edited in .agents/config.sh without losing comments.
Run: python3 -I tools/test-dashboard-agents.py  (exit 0 = pass)"""
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta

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


def env():
    out = {}
    for l in open(".agents/room.env", encoding="utf8").read().splitlines():
        if "=" in l:
            k, v = l.split("=", 1)
            out[k] = v.strip('"')
    return out


def eng(k):
    return env().get(f"{k}_ENGINE", "claude")   # a value equal to the default is not written to room.env


def agents():
    return {r["key"]: r for r in dd("agents")["roles"]}


CONFIG_SH = '''# Cấu hình demo

# Model theo nhãn: [dễ] [vừa] [khó]
MODELS=(
  "opencode-go/deepseek-v4.1-flash"   # [dễ]
  "opencode-go/glm-5.3"               # [vừa] mặc định (bước không thuộc client/ hay server/)
  "opencode-go/glm-5.3"               # [khó] (shared/ hoặc cả 2 phía); kẹt nữa thì chuyển Claude
)

# [vừa] chọn model theo thư mục (có dấu ngoặc ) trong chú thích)
MEDIUM_RULES=(
  "client/=opencode-go/glm-5.3"               # UI/Phaser: dùng model mạnh hơn
  "server/=opencode-go/deepseek-v4.1-flash"   # server: thử DeepSeek
)

FRESH_RULES=("tests/")
DEFAULT_VERIFY_AGENT="claude"
DEFAULT_VERIFY_MODEL="opencode-go/gemini-4-argon"   # chỉ dùng khi VERIFY_AGENT=opencode
BATCH_MAX="${BATCH_MAX:-4}"
'''


def main():
    now = datetime.now()
    with tempfile.TemporaryDirectory() as d:
        os.chdir(d)
        for c in (["init", "-q", "-b", "staging"], ["config", "user.email", "t@t"], ["config", "user.name", "t"]):
            subprocess.run(["git", *c], check=True, capture_output=True)
        w("a.txt", "x\n")
        subprocess.run(["git", "add", "a.txt"], check=True)
        subprocess.run(["git", "commit", "-q", "-m", "init"], check=True, capture_output=True)
        w(".agents/room.env", 'PROJECT_NAME="demo"\nSTAGING_BRANCH="staging"\nAUTO_MODE="false"\nMODEL_TECHLEAD="sonnet"\nMODEL_MANAGER="haiku"\n'
          'PLAN_ENGINE="opencode"\nPLAN_MODEL="openai/gpt-6.2-sol"\n')
        w(".agents/board.md", "# Project Board: demo\n\n- **Current Phase:** IDLE\n\n## Checklist & Tasks\n\n## Activity Log\n")
        w(".agents/config.sh", CONFIG_SH)
        ts = lambda mins: (now - timedelta(minutes=mins)).strftime("%Y-%m-%d %H:%M:%S")
        rows = [
            {"ts": ts(30), "role": "techlead", "label": "T01 lên plan", "model": "openai/gpt-6.2-sol", "engine": "opencode", "input": 1000, "output": 100},
            {"ts": ts(25), "role": "techlead", "label": "T01 verify, review, merge", "model": "sonnet", "input": 10, "output": 200, "cost_usd": 0.4},
            {"ts": ts(20), "role": "techlead", "label": "T02 verify, review, merge", "model": "sonnet", "input": 10, "output": 300, "cost_usd": 0.6},
            {"ts": ts(15), "role": "techlead", "label": "plan: tìm hiểu", "model": "sonnet", "input": 5, "output": 50, "cost_usd": 0.1},
            {"ts": ts(14), "role": "manager", "label": "plan: tổng hợp", "model": "haiku", "input": 1, "output": 10, "cost_usd": 0.01},
            {"ts": (now - timedelta(days=9)).strftime("%Y-%m-%d %H:%M:%S"), "role": "techlead", "label": "T00 verify, review, merge", "model": "sonnet", "input": 99999, "output": 1, "cost_usd": 9},
        ]
        w(".agents/logs/usage.log", "".join(json.dumps(r) + "\n" for r in rows))

        print("các vai:")
        check("a room whose daemon has no per-role switch is reported (the settings would not take effect)", dd("agents")["daemon_supports_all_roles"] is False)
        w("scripts/manager-loop.sh", "role_key() { :; }\n")
        check("...and one with the current daemon is not", dd("agents")["daemon_supports_all_roles"] is True)
        a = dd("agents")
        R = {r["key"]: r for r in a["roles"]}
        check("four roles in order: plan, verify/review/merge, ask, manager", [r["key"] for r in a["roles"]] == ["PLAN", "FINISH", "ASK", "MANAGER"])
        check("plan runs on OpenCode with its model; the others on Claude with the default model", R["PLAN"]["runs_on"] == "opencode" and R["PLAN"]["runs_model"] == "openai/gpt-6.2-sol"
              and R["FINISH"]["runs_on"] == "claude" and R["FINISH"]["runs_model"] == "sonnet" and R["MANAGER"]["runs_model"] == "haiku")
        check("ask and manager are marked read-only", R["ASK"]["readonly"] and R["MANAGER"]["readonly"] and not R["PLAN"]["readonly"] and not R["FINISH"]["readonly"])
        check("usage of the last 7 days per role, split by engine, older rows left out", R["PLAN"]["usage_7d"]["opencode"] == 1 and R["FINISH"]["usage_7d"]["claude"] == 2
              and R["FINISH"]["usage_7d"]["cost"] == 1.0 and R["ASK"]["usage_7d"]["claude"] == 1 and R["MANAGER"]["usage_7d"]["claude"] == 1)
        check("engine opencode with no model still runs on Claude (the daemon would too)", dd("agents-set", stdin="{}")["ok"] and
              (open(".agents/room.env", "a").write('ASK_ENGINE="opencode"\n') or True) and agents()["ASK"]["runs_on"] == "claude")
        w(".agents/room.env", open(".agents/room.env").read().replace('ASK_ENGINE="opencode"\n', ""))

        print("đổi thiết lập:")
        r = dd("agents-set", stdin=json.dumps({"FINISH_ENGINE": "opencode", "FINISH_MODEL": "openai/gpt-6.2-sol", "FINISH_CLAUDE_MODEL": "opus"}))
        e = env()
        check("a batch is applied together", r["ok"] and e["FINISH_ENGINE"] == "opencode" and e["FINISH_MODEL"] == "openai/gpt-6.2-sol" and e["FINISH_CLAUDE_MODEL"] == "opus")
        check("the model of the other engine is kept: switching back to Claude uses the Claude model", dd("agents-set", stdin=json.dumps({"FINISH_ENGINE": "claude"}))["ok"]
              and agents()["FINISH"]["runs_model"] == "opus" and env()["FINISH_MODEL"] == "openai/gpt-6.2-sol")
        before = open(".agents/room.env").read()
        r = dd("agents-set", stdin=json.dumps({"PLAN_CLAUDE_MODEL": "opus", "FINISH_ENGINE": "sai", "ASK_MODEL": "x y"}))
        check("one bad value stops the whole batch and nothing is written", not r["ok"] and set(r["bad"]) == {"FINISH_ENGINE", "ASK_MODEL"} and open(".agents/room.env").read() == before)
        check("keys that are not agent settings are refused (ports, topics, branches)", not dd("agents-set", stdin=json.dumps({"APP_PORT": "1", "AUTO_MODE": "true", "STAGING_BRANCH": "x"}))["ok"] and open(".agents/room.env").read() == before)
        r = dd("agents-set", stdin=json.dumps({"ASK_ENGINE": "opencode"}))
        check("OpenCode without a model is refused, with a clear reason", not r["ok"] and "model OpenCode" in r["error"] and "ASK_ENGINE" not in env())
        check("an invalid or past date is refused, a valid one accepted", not dd("agents-set", stdin=json.dumps({"ENGINES_UNTIL": "30/12/2026"}))["ok"] and dd("agents-set", stdin=json.dumps({"ENGINES_UNTIL": "2099-01-01"}))["ok"])
        check("changes are logged once on the board (unchanged values are not)", open(".agents/board.md").read().count("dashboard: agents:") >= 2 and dd("agents-set", stdin=json.dumps({"ENGINES_UNTIL": "2099-01-01"}))["changed"] == {})

        print("hết hạn:")
        in3 = (now + timedelta(days=3)).strftime("%Y-%m-%d")
        dd("agents-set", stdin=json.dumps({"ENGINES_UNTIL": in3}))
        x = dd("agents")
        check("before the date: days left shown, OpenCode still in use", x["until"] == in3 and x["days_left"] == 3 and not x["expired"] and agents()["PLAN"]["runs_on"] == "opencode")
        dd("agents-set", stdin=json.dumps({"ENGINES_UNTIL": "2020-01-01"}))
        x = dd("agents")
        check("after the date: expired, every role runs on Claude although the settings still say OpenCode", x["expired"] and all(r["runs_on"] == "claude" for r in x["roles"]) and eng("PLAN") == "opencode")

        print("preset:")
        r = dd("agents-preset", "openai-techlead")
        e = env()
        check("a preset that needs a model uses the one already chosen for the role", r["ok"] and eng("PLAN") == eng("FINISH") == eng("ASK") == "opencode" and eng("MANAGER") == "claude" and e["FINISH_MODEL"] == "openai/gpt-6.2-sol")
        w(".agents/room.env", "\n".join(l for l in open(".agents/room.env").read().splitlines() if not l.startswith(("PLAN_MODEL", "FINISH_MODEL", "ASK_MODEL", "MANAGER_MODEL"))) + "\n")
        check("with no model anywhere it asks for one instead of guessing", not dd("agents-preset", "openai-techlead")["ok"])
        in30 = (now + timedelta(days=30)).strftime("%Y-%m-%d")
        r = dd("agents-preset", "openai-techlead", "openai/gpt-6.2-sol", in30)
        e = env()
        check("openai-techlead: plan, verify and ask on OpenAI with the model and the expiry date", r["ok"] and in30 in r["summary"] and e["ENGINES_UNTIL"] == in30
              and e["PLAN_MODEL"] == e["FINISH_MODEL"] == e["ASK_MODEL"] == "openai/gpt-6.2-sol" and eng("MANAGER") == "claude" and "MANAGER_MODEL" not in e)
        check("a past expiry date is refused", not dd("agents-preset", "openai-all", "openai/x", "2020-01-01")["ok"])
        dd("agents-preset", "openai-all", "openai/gpt-6.2-sol", in30)
        check("openai-all moves the Manager too", eng("MANAGER") == "opencode" and env()["MANAGER_MODEL"] == "openai/gpt-6.2-sol")
        dd("agents-preset", "openai-plan", "openai/gpt-6.2-sol", "")
        e = env()
        check("openai-plan: only the plan; no date means no expiry", eng("PLAN") == "opencode" and eng("FINISH") == eng("ASK") == eng("MANAGER") == "claude" and e["ENGINES_UNTIL"] == "")
        dd("agents-preset", "openai-techlead", "openai/gpt-6.2-sol", in30)
        r = dd("agents-preset", "claude")
        e = env()
        check("back to Claude Code in one go: every engine claude, the expiry cleared", r["ok"] and all(eng(k) == "claude" for k in ("PLAN", "FINISH", "ASK", "MANAGER")) and e["ENGINES_UNTIL"] == "")
        check("...and the OpenCode models are kept for next month", e["PLAN_MODEL"] == "openai/gpt-6.2-sol" and e["FINISH_MODEL"] == "openai/gpt-6.2-sol")
        check("an unknown preset is refused", not dd("agents-preset", "nope")["ok"])

        print("model Dev (config.sh):")
        dv = dd("agents")["dev"]
        check("models and rules are read from config.sh (a comment with a ')' does not confuse it)", dv["models"] == ["opencode-go/deepseek-v4.1-flash", "opencode-go/glm-5.3", "opencode-go/glm-5.3"]
              and dv["rules"] == [{"prefix": "client/", "model": "opencode-go/glm-5.3"}, {"prefix": "server/", "model": "opencode-go/deepseek-v4.1-flash"}] and dv["verify_agent"] == "claude")
        r = dd("dev-set", stdin=json.dumps({"models": ["openai/gpt-6.2-sol", "openai/gpt-6.2-sol", "openai/gpt-6.2-astra"]}))
        txt = open(".agents/config.sh", encoding="utf8").read()
        check("the three models are replaced in place; comments and everything else are untouched", r["ok"] and '"openai/gpt-6.2-sol"   # [dễ]' in txt and "# [khó] (shared/ hoặc cả 2 phía); kẹt nữa" in txt
              and 'BATCH_MAX="${BATCH_MAX:-4}"' in txt and 'FRESH_RULES=("tests/")' in txt and dd("agents")["dev"]["models"][2] == "openai/gpt-6.2-astra")
        check("a backup of the previous file is kept", r["backup"] and "deepseek" in open(r["backup"], encoding="utf8").read())
        r = dd("dev-set", stdin=json.dumps({"rules": [{"prefix": "client/", "model": "openai/gpt-6.2-sol"}, {"prefix": "tests/", "model": "opencode-go/glm-5.3"}]}))
        txt = open(".agents/config.sh", encoding="utf8").read()
        check("rules are rewritten: a kept prefix keeps its comment, a removed one is gone, a new one is added", r["ok"] and "# UI/Phaser: dùng model mạnh hơn" in txt and "server/=" not in txt and '"tests/=opencode-go/glm-5.3"' in txt)
        check("rules read back as sent", dd("agents")["dev"]["rules"] == [{"prefix": "client/", "model": "openai/gpt-6.2-sol"}, {"prefix": "tests/", "model": "opencode-go/glm-5.3"}])
        before = open(".agents/config.sh", encoding="utf8").read()
        check("a wrong number of models or a bad value is refused and the file is unchanged", not dd("dev-set", stdin=json.dumps({"models": ["a/b"]}))["ok"]
              and not dd("dev-set", stdin=json.dumps({"models": ["a/b", "c d", "e/f"]}))["ok"] and not dd("dev-set", stdin=json.dumps({"rules": [{"prefix": "x=y", "model": "a/b"}]}))["ok"]
              and open(".agents/config.sh", encoding="utf8").read() == before)
        check("no rules at all is allowed", dd("dev-set", stdin=json.dumps({"rules": []}))["ok"] and dd("agents")["dev"]["rules"] == [] and "MEDIUM_RULES=()" in open(".agents/config.sh", encoding="utf8").read())
        os.remove(".agents/config.sh")
        check("a project without config.sh is reported, not an error", dd("agents")["dev"]["exists"] is False and not dd("dev-set", stdin="{}")["ok"])

        print("trang Config:")
        items = {i["key"]: i for i in dd("config")["items"]}
        check("the agent settings are in their own group (the Config page hides them)", all(items[k]["group"] == "Agents" for k in ("PLAN_ENGINE", "PLAN_MODEL", "FINISH_ENGINE", "ASK_ENGINE", "MANAGER_ENGINE", "ENGINES_UNTIL", "MODEL_TECHLEAD", "MODEL_MANAGER", "FINISH_CLAUDE_MODEL")))

    print()
    print("OK" if not bad else "FAILED: " + ", ".join(bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
