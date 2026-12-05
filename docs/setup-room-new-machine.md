# Setting up a project room with the kit on another machine

Generic walkthrough for putting an **existing company repo** ("the project" below) under the kit on a machine that has nothing yet, with these choices:

- The kit is applied **directly** to the project repo, but **nothing of the kit is ever committed or pushed** to it. Kit files are hidden with `.git/info/exclude` (local only), not with `.gitignore`.
- Agents run on the **Anthropic API key through OpenCode** (profile `claude-api`), never on the Claude Code CLI (`ENGINE_FALLBACK="none"`).
- Agents may **read** sibling repos of the same workspace (`CONTEXT_DIRS`) but never edit them.

This file is public: it holds no company data. Repo URLs, the sibling repo list and their descriptions live in a private file outside this repo. The person who owns the setup keeps it (a notes file kept outside this repo). Placeholders below look like `<this>`.

How to use: tell Claude "read docs/setup-room-new-machine.md (and the private notes) and walk me through it". Claude goes step by step, runs the checks and stops at every **[you]** step.

## 0. Decide first

| Question | Recommendation |
|---|---|
| Same Telegram bot as the other machine? | **No.** A bot token can be polled by only one process: two bridges on one token fight (Telegram error 409) and messages get lost. Create a second bot in BotFather for this machine, with its own group or topic. If you must share, stop the other bridge first (`bridge-bot/bridge.sh stop`). |
| Telegram Topic | A new Topic in the group of *this* machine's bot. Its id is `TELEGRAM_TOPIC_ID`. |
| Where do the repos live? | The project and its sibling repos in one parent folder `<P>`. `CONTEXT_DIRS` uses absolute paths of *this* machine. |
| Port | Any free port. A project without a web server only registers it. |

## 1. Tools

Needed on `PATH`: `git`, `python3`, `node` (20.19.5 works for the kit), `tmux` or `pm2`, `gh`, `claude` (`kit add` preflight checks for it), `opencode`. Optional: `playwright-cli` (`npm install -g @playwright/cli@latest`).

```bash
for c in git python3 node tmux pm2 gh claude opencode; do command -v $c >/dev/null && echo "ok $c" || echo "MISSING $c"; done
gh auth status          # needed to clone private repos
```

## 2. Get the code

```bash
mkdir -p ~/Documents/projects/me <P>
git clone <kit-repo-url> ~/Documents/projects/me/claude-opencode-agentic-kit
git clone <project-repo-url> <P>/<project>
cd <P>/<project> && git checkout <working-branch>      # the branch the room tasks start from (here: staging)
ln -s ~/Documents/projects/me/claude-opencode-agentic-kit/kit ~/.local/bin/kit    # check ~/.local/bin is on PATH
```

Clone the sibling repos you want as context into `<P>` too.

## 3. The project's own secrets **[you]**

Not in git: copy or recreate them from the project's README (env files, credentials, OAuth tokens). Never copy `node_modules` between machines.

## 4. OpenCode API key **[you]**

OpenCode keeps its login outside the repo (`~/.local/share/opencode/auth.json`), so it does not travel.

```bash
opencode auth login      # choose Anthropic, paste the API key
opencode models | grep anthropic/claude-sonnet-5-5
```

Do **not** export `ANTHROPIC_API_KEY` in your shell: Claude Code would bill against it. If it is set: `unset ANTHROPIC_API_KEY`, and start daemons with `env -u ANTHROPIC_API_KEY ...`.

## 5. Bridge bot

```bash
cd ~/Documents/projects/me/claude-opencode-agentic-kit/bridge-bot
npm ci && npm run build
cp .env.example .env
```

Edit `.env` (one `KEY=value` per line, no quotes, no spaces). Fill `BOT_TOKEN` (this machine's bot). Leave `ADMIN_USER_ID` and `TELEGRAM_CHAT_ID` empty, run `./bridge.sh start`, write to the bot in the group: it answers with both ids. Put them in `.env`, then `./bridge.sh stop && ./bridge.sh start`. Optional role bots `BOT_TOKEN_PLANNER`, `BOT_TOKEN_TECHLEAD`, `BOT_TOKEN_DEV`: see `docs/multi-room.md`.

Create the Topic in the group and type `/status` in it: the bot says "Topic N has no room yet". `N` is the topic id.

## 6. Hide the kit from the project repo

Do this **before** `kit add`, so nothing of the kit shows up in `git status`:

```bash
cd <P>/<project>
cat >> .git/info/exclude <<'EOT'
.agents/
AGENTS.md
scripts/run-task.sh
scripts/watch-tasks.sh
scripts/log-gaps.sh
scripts/handoff.sh
scripts/wait-task.sh
scripts/notify.sh
scripts/room-env.sh
scripts/manager-loop.sh
scripts/agent-room.sh
scripts/board-view.sh
scripts/room-ops.py
scripts/context-perm.py
scripts/battery-warn.sh
test-results/
playwright-report/
EOT
git status --short        # must print nothing
```

`.git/info/exclude` is local to this clone and never pushed. (If the project already has its own `scripts/` files with these names, do not add those lines.)

## 7. Add the room

The tree must be clean and `HEAD` on a branch with commits.

```bash
kit add <P>/<project> --port <port> --topic <N> --yes
```

`/newroom <project> <port>` in Telegram also works, but it only finds projects directly under `~/Documents/projects/<name>`; `kit add` with the real path avoids that.

Expected: kit files installed, the project's `CLAUDE.md` left untouched, "Không có gì để commit". Check:

```bash
git status -sb            # clean, same as origin
git log --oneline -1      # no "chore: add agent room" commit
ls .agents/WORKFLOW.md AGENTS.md   # kit rules, and an AGENTS.md pointing to the project's CLAUDE.md
```

If a `chore: ...` commit did appear (older kit), it was not pushed: `git reset --hard origin/<branch>`, pull the latest kit and run `kit upgrade <project>`.

## 8. Configure the room (API key, no fallback, context)

```bash
P=<P>/<project>
K=~/Documents/projects/me/claude-opencode-agentic-kit
python3 $K/scripts/model-profile.py --project $P init
python3 $K/scripts/model-profile.py --project $P use claude-api
```

Then edit `$P/.agents/room.env` (shell-style `KEY="value"`; set or add):

```bash
PLAN_ENGINE="opencode";    PLAN_MODEL="anthropic/claude-sonnet-5-5"
FINISH_ENGINE="opencode";  FINISH_MODEL="anthropic/claude-sonnet-5-5"
ASK_ENGINE="opencode";     ASK_MODEL="anthropic/claude-sonnet-5-5"
MANAGER_ENGINE="opencode"; MANAGER_MODEL="anthropic/claude-haiku-5-5"
ENGINE_FALLBACK="none"
CONTEXT_DIRS="<P>/<sibling-1>|one-line description
<P>/<sibling-2>|one-line description"
```

Also set `DEFAULT_VERIFY_MODEL="anthropic/claude-sonnet-5-5"` in `$P/.agents/config.sh`. Take the real `CONTEXT_DIRS` lines from the private notes (replace `<P>`). Shortcut: copy `.agents/room.env` from the other machine and change only `TELEGRAM_TOPIC_ID`, the `CONTEXT_DIRS` paths and the port. Instead of editing by hand you can use the dashboard page **Context** (`kit dashboard open`: list, add, remove folders, add every sub-repo of a parent folder).

`CONTEXT_DIRS` is read before each agent call: the folders become read-only for agents (edit tool denied, `.secrets/` unreadable) and `.agents/context.md` is regenerated. See `docs/operations.md`.

Restart the room daemons, without the API key in their environment:

```bash
cd $P && env -u ANTHROPIC_API_KEY scripts/agent-room.sh stop
env -u ANTHROPIC_API_KEY scripts/agent-room.sh start
```

## 9. Check

```bash
kit status                                   # project: running, kit version current
python3 scripts/context-perm.py list | head -c 300      # run in $P: the folders are resolved
for p in $(pm2 jlist | python3 -c "import sys,json;[print(x['pid']) for x in json.load(sys.stdin) if '<project>' in x['name']]"); do tr '\0' '\n' < /proc/$p/environ | grep -c ANTHROPIC_API_KEY; done   # 0 and 0
```

In Telegram, in the Topic: `/health`, then `/plan <a small question>` and check an answer arrives. Turn automation on with `/auto` only when you want tasks to run; the room starts with `AUTO_MODE="false"`.

## Things that behave differently from a normal project

- **Base branch.** `STAGING_BRANCH`/`MAIN_BRANCH` in `room.env`; tasks branch from staging. With `PUSH_STAGING="false"` the room does not push. Decide whether `/ship` may push to the company remote before using it (`SHIP_PUSH` in `room.env`, see `docs/operations.md`; the default pushes).
- **Nothing of the kit in the project repo.** If `git status` ever shows kit files, fix `.git/info/exclude` instead of committing them. `kit upgrade` does not touch `.gitignore` entries already ignored, nor a project's own `CLAUDE.md`.
- **Upgrades.** `git pull` in the kit folder, then `kit upgrade <project>` (per machine; machines are independent).
- **Dashboard.** `kit dashboard start`; after pulling a kit change to `dashboard/*.mjs` or `*.py`, restart it.
- **Costs.** Billed to the Anthropic API key in OpenCode. Dashboard page **Cost** and Telegram `/usage` show it.
- **Public kit repo.** Never commit company names, URLs, internal service descriptions or tokens to the kit.

## If something fails

| Symptom | Cause / fix |
|---|---|
| Bot silent, or Telegram 409 in the bridge log | Another process polls the same `BOT_TOKEN`. Stop one or use a second bot. |
| "Chưa có bridge-bot/.env" in `kit add` | Step 5 not done; or add `--no-start` and start later. |
| An answer comes back empty | A permission prompt was auto-rejected: read `.agents/logs/*.err` and the manager log; usually a read outside the project that is not in `CONTEXT_DIRS`. |
| "low credit" / billing errors | The key in `opencode auth login` has no credit, or a daemon inherited `ANTHROPIC_API_KEY` (restart it with `env -u`). |
| `kit add` refuses: working tree dirty | Commit or stash; the exclude list in step 6 should already hide kit files. |
| Task branches cannot be created | The staging branch is missing: `git branch staging origin/staging` (or from main). |
