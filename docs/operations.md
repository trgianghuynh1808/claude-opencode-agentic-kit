# Operating a room

> Watching a room (tmux, logs), `room.env`, Claude quota, troubleshooting.

## Watching a room

With tmux, `agent-room.sh start` opens session `room-<name>`:

```
window dashboard                      window manager
┌─────────────────┬─────────────────┐ (the daemon itself)
│ board.md        │ OpenCode        │
│ (updates on     │ watcher         │
│  change)        │                 │
├─────────────────┤                 │
│ merged log      │                 │
└─────────────────┴─────────────────┘
```

`tmux ls` lists sessions (`agent-bridge`, `room-<name>`); `tmux attach -t room-<name>`; `Ctrl+B` then `0`/`1` switches window,
`Ctrl+B` then `D` detaches without stopping anything. Mouse is on.

Logs in `.agents/logs/` (progress messages are not logged, they go straight to Telegram): `activity.log` (merged, timestamped, coloured by role), `manager.log` / `techlead.log` (full output of each call), `plan.log` (/plan jobs), `usage.log` (tokens, cost and tool counts per call), `tools.log` (every tool call of each Claude call, one line each: `Read /path/file`, `Grep pattern dir`, `Bash command`; use it to see what the Tech Lead opened and where turns go), `ops.log` (code errors).
`claude -p` prints only when a call finishes, so the log can stay quiet for minutes while Claude works. While OpenCode codes, the daemon is waiting and the log is quiet by design.

## `.agents/room.env`

`PROJECT_NAME`, `TELEGRAM_TOPIC_ID`, `APP_PORT`, `PLAYWRIGHT_BASE_URL`, `AUTO_MODE`, `STAGING_BRANCH`, `MAIN_BRANCH`, `MAX_FIX_CYCLES`,
`MODEL_MANAGER`, `MODEL_TECHLEAD`, `MAX_TURNS_MANAGER`, `MAX_TURNS_TECHLEAD`, `MAX_TURNS_PLAN` (40), `PLAN_ENGINE` (`claude`|`opencode`), `PLAN_MODEL`, `PUSH_STAGING`, `PLAN_APPROVAL` (`auto`|`ask`, default `auto`), `COMMIT_LINKS` (`true`), `AUTO_SPLIT` (`lines`|`claude`), `CHAT_WITH_CLAUDE` (`false`|`true`), `KEEP_SHIPPED` (5).
Rooms created before these keys existed use the defaults above (`kit upgrade` adds the missing keys). Most of them can be changed from chat with `/config` and are mirrored in the board header, see `/status`. Runtime folders: `.agents/plan-feedback/` (your `/revise` notes and the Tech Lead's questions), `.agents/progress/`, `.agents/notices/`.
**What "ship" means per project** (`/ship`, only editable in `room.env`, not from Telegram): `SHIP_PUSH` (`true` default, `false` = merge `staging` into `main` locally and do not push) and `SHIP_COMMAND` (empty default): one command run from the project root after a good merge and push (or after the merge when `SHIP_PUSH=false`), without a shell, `SHIP_COMMAND_TIMEOUT` seconds (300). A failing command is reported in the `/ship` reply and never undoes the ship. Example for a clone of the kit that must feed the working copy other rooms are upgraded from: `SHIP_COMMAND="bash /path/to/claude-opencode-agentic-kit/tools/kit-sync.sh"`. `tools/kit-sync.sh` runs `git pull --ff-only` in that kit folder and restarts the dashboard only when its server-side files (`dashboard/*.mjs`, `dashboard/*.py`) changed (`app.js` and `style.css` are re-read from disk), and only reminds you to rebuild the bridge when `bridge-bot/src` changed. A pull that cannot fast-forward stops with a message and never forces. Test: `tools/test-kit-sync.sh`. Rooms that set neither key behave exactly as before. Needs the room's own `scripts/room-ops.py` to be upgraded (`kit upgrade`). Test: `tools/test-ship-command.py`.

**`kit upgrade` never touches a clone of the kit itself.** A room whose project has the kit's own layout (`install.sh`, `kit`, `bridge-bot/`, `template/` at its root, or the same folder as the kit) is skipped with a warning, because upgrading would overwrite its `scripts/` with the copy in the kit folder and lose what it has not shipped. Update such a room with `git pull --ff-only` (a plain `kit upgrade` over every room skips it too). Test: `tools/test-kit.sh`.

`run-task.sh` reads it via `scripts/room-env.sh`: Verify takes `DEFAULT_VERIFY_URL` and replaces its port with `APP_PORT`, and task branches are cut from the
staging branch. Without a `room.env` everything behaves as in the single-project mode.

## Projects that already have their own `CLAUDE.md`

`install.sh` and `kit upgrade` never overwrite an existing `CLAUDE.md` or `AGENTS.md`, but the kit's working rules (planning format, Autopilot, `AUTO_MODE`, ship) live in the template `CLAUDE.md`. So they are also written to `.agents/WORKFLOW.md` on every install and upgrade (generated, do not edit; project rules stay in `CLAUDE.md` and `AGENTS.md`). The manager daemon tells the Planner and Tech Lead to read `.agents/WORKFLOW.md`, and falls back to `CLAUDE.md` for rooms installed before this file existed. When `AGENTS.md` is created next to an existing `CLAUDE.md`, it starts with a note that points to both files, because OpenCode reads `AGENTS.md` first. `kit add` and `kit upgrade` also leave such a `CLAUDE.md` untouched (they only keep the `## AUTO_MODE` section current in a `CLAUDE.md` made from the kit template), so nothing of the kit has to be committed to that project's tracked files. Test: `tools/test-workflow-file.sh`. Rooms need `kit upgrade` to get `WORKFLOW.md` and the new prompt.

## Context from sibling repos (`CONTEXT_DIRS`)

A big project often needs the code of other repos next to it (for example a folder holding many services). A headless OpenCode run auto-rejects every read outside the project, so list those folders in `.agents/room.env`, one per line (or separated by `;`), optionally `path|short description`:

```
CONTEXT_DIRS="/home/me/work/lgc/lgc-core-service|backend core
/home/me/work/lgc/l2.tms-operation"
```

What the daemons do with it (`scripts/context-perm.py`, copied to `.agents/bin/` for the manager): Planner, Manager and Dev may **read** those folders; the edit tool is denied there (absolute and relative path rules); `.secrets/` is never readable. `bash` cannot be restricted by OpenCode, so the prompt also says those folders are read-only. Before each call it writes `.agents/context.md` (path, branch, clean or dirty, description, last commit, docs, knowledge graph if `graphify-out/` exists) and tells the agent to read it first. Without `CONTEXT_DIRS` the context folders and `context.md` go away. **Env files:** OpenCode asks before reading `*.env` and `*.env.*`; a headless run auto-rejects the ask and the answer ends empty (e.g. the Planner opening `.env.intake.example`). So the daemons now set `*.env` and `*.env.*` to deny (the model gets an error and carries on) and allow `*.env.example`, `*.example`, `*.sample`, `*.template` and `room.env`; this applies to every room that has `scripts/context-perm.py` (`kit upgrade`). Only the OpenCode engine applies this; Claude Code rooms are not affected. Test: `tools/test-context-perm.sh`.

## Claude quota

A task costs about two Claude calls (Tech Lead plan, Tech Lead verify/review/merge), plus one more per fix cycle; OpenCode does the heavy coding.
Verify stays with Claude (`DEFAULT_VERIFY_AGENT="claude"`), so keep `Verify mode: light` unless a task needs `full`. What keeps the cost down:

- **Mechanical work is code, not AI:** `/status`, `/stop`, `/resume`, `/ship`, `/usage`, plain-text replies, `/task` splitting, plan checks, the ship report. A room with nothing to do costs nothing.
- **The daemon waits for OpenCode**, not Claude: Tech Lead is called again only when OpenCode is `done` or `stuck`, with a fresh context.
- **Fewer tools per call:** Claude's built-in tool schemas weigh ~12k tokens and are re-read on every turn. The daemon starts Claude with `--tools Bash,Read,Write,Edit` (base context 28.7k → 16.2k tokens, measured). `CLAUDE_TOOLS` in `room.env` overrides the list; `CLAUDE_TOOLS=default` restores every tool.
- **Model per role** in `.agents/room.env`: `MODEL_MANAGER`, `MODEL_TECHLEAD` (`haiku`, `sonnet`, `opus` or a full id; empty = the CLI default).
- **Plan on another engine (save Claude quota):** the planning turns (`lên plan`, `sửa plan`) are ~60% of Claude usage. `PLAN_ENGINE=opencode` + `PLAN_MODEL=<provider>/<model>` (see `opencode models`; connect the provider first with `/connect` in OpenCode, e.g. ChatGPT Plus/Pro) makes OpenCode write the plan instead. Verify/review/merge and `/plan` questions stay on Claude. If the OpenCode call fails (not connected, quota out) that turn falls back to Claude (also after `PLAN_TIMEOUT` seconds, default 600). Switch from Telegram, no restart: `/config plan_model openai/<model>`, `/config plan_engine opencode`; back with `/config plan_engine claude`. `usage.log` rows from OpenCode carry `"engine": "opencode"`.
- **Method per role (Claude Code or OpenCode):** four roles can run on either: `PLAN` (plan, revisions, splitting), `FINISH` (verify, review, merge), `ASK` (`/plan` questions, read-only), `MANAGER` (the Manager's AI calls, read-only). Each has `<ROLE>_ENGINE` (`claude`|`opencode`), `<ROLE>_MODEL` (an OpenCode model, `provider/model`) and `<ROLE>_CLAUDE_MODEL` (overrides `MODEL_TECHLEAD` / `MODEL_MANAGER`). `ENGINES_UNTIL="YYYY-MM-DD"` sends every role back to Claude Code after that date (a limited OpenAI plan) and says so once on Telegram. An OpenCode call that fails or exceeds its timeout (`PLAN_TIMEOUT` 600, `FINISH_TIMEOUT` 3600, `MANAGER_TIMEOUT` 300 seconds; the whole process group is stopped, so `npm`/`playwright` children cannot hold the daemon) falls back to Claude for that call. The read-only roles run OpenCode with `OPENCODE_PERMISSION={"edit":"deny","bash":"deny"}`. The dashboard's Agents page edits all of this; by hand: `room.env`. `PLAN_ENGINE`/`PLAN_MODEL` are unchanged, so rooms already using them keep working.
- **Push staging after each merge:** `PUSH_STAGING="true"` makes `merge-task` push the staging branch to `origin` right after the squash commit (off by default). The squash commit also gets a `Task: Tnn slug` trailer. Without the push, a ticket's GitHub commit link opens only after `/ship` (see the dashboard's GitHub links). The push never blocks the merge: if it fails the merge still succeeds and says so.
- **Keep the Mac awake:** `scripts/agent-room.sh start` wraps the manager and the watcher in `caffeinate -i -s` (tmux runner), because a sleeping Mac freezes both and a task looks stuck for hours (seen as a plan or verify taking 1-3 hours in `activity.log`). `-s` only works on AC power. `KEEP_AWAKE="false"` in `room.env` turns it off; no `caffeinate` (Linux) = skipped. The pm2 runner is not wrapped.
- **Hung Dev run watchdog:** `run-task.sh` stops an OpenCode run that prints nothing for `IDLE_TIMEOUT` seconds (default 1800, `0` = off; set in `.agents/config.sh` or the environment) and runs the step again with the **same** model, not a stronger one, because a hang is not a hard step. At most `MAX_HANG_RETRIES` (2) times per task file, then the normal failure path applies. A tell-tale line `dừng: không có output` goes to `.agents/run.log` and the Dev role says so on Telegram. If the machine slept (the check loop itself stalled for over a minute) the idle clock restarts instead of killing the run. Not active with `VERBOSE=1`. Case that led to it: one OpenCode call sat 8.5 hours while a laptop on battery slept overnight.
- **Low battery warning:** `scripts/battery-warn.sh` (called about once a minute from the daemon and from `run-task.sh`) sends one Telegram message per 30 minutes when the Mac runs on **battery** at or below `BATTERY_WARN` percent (default 40, `0` = off, in `room.env`) while `AUTO_MODE` is on. A sleeping or empty laptop freezes the whole room, and `caffeinate` cannot stop that on battery or with the lid closed. macOS only (`pmset`).
- **Turn cap per call:** `MAX_TURNS_MANAGER` (20), `MAX_TURNS_TECHLEAD` (150); a call that hits it fails instead of running on.
- **Measure:** every Claude call is appended to `.agents/logs/usage.log` (JSON lines: role, label, model, turns, tokens, cost). `/usage` summarizes it and adds OpenCode's numbers from `opencode stats` (per project and per model; it also counts runs you start by hand and cannot split them per task). Dollar figures are API list prices, useful to compare steps, not your subscription quota.
- `CHAT_WITH_CLAUDE="true"` lets Claude answer plain text (costs quota); the default replies with a canned help text.

## Keeping Claude calls cheap

- `tools.log` shows what each call read. Many `Read`/`Grep` lines on files the plan could have named means the plan's "Ngữ cảnh" is too thin.
- A task whose plan says `Verify mode: none` takes a short path: project checks, the plan's own test cases, one diff read, merge (no browser, no whole e2e suite). Small tasks (1-2 files, no new logic) are planned in 1-2 steps.
- OpenCode runs with `OPENCODE_PERMISSION` allowing `/tmp`, `/private/tmp` and `/var/folders` (a headless run cannot answer a permission prompt, so a step writing there used to stall). Set the variable yourself to override it.
- The daemon checks the watcher before a plan is handed off, not only before a task starts.

## Troubleshooting (multi-room)

| Symptom | Cause / fix |
|---|---|
| Bot is silent | The bridge prints `Ignored message: from.id=… chat.id=…` when ids differ from `.env`; fix `.env` (group ids start with `-100`) |
| Bot starts in discovery mode | `ADMIN_USER_ID` or `TELEGRAM_CHAT_ID` is empty or malformed (quotes, spaces, comments) |
| `Topic N chưa đăng ký` | No room uses this Topic yet: run `agent-room.sh init --topic N --port <PORT>` in the project |
| Message stays on 👀, no report | The bridge wrote it but the room is not handling it: `agent-room.sh status`, is `claude` installed? |
| No 👀 at all | The bridge ignored the message (see `Ignored message` above) or the bot cannot react: check `reaction failed:` in `bridge-bot/bridge.sh logs` |
| Two bridges, Telegram error 409 | Another bridge process is running (an old terminal); stop it, keep only `bridge.sh` |
| `Working tree chưa sạch` on hand-off | Something in the project is uncommitted; commit it, then `/resume`. `.agents/board.md` and `.agents/room.env` are runtime state and must be git-ignored (`install.sh` does this and untracks them if an older install committed them) |
| `/resume` answers "đang chạy" but nothing runs | A room was stopped while OpenCode worked (upgrade, tmux exit), leaving the status `running` and a `.agents/queue/*.job.running` file. The watcher now queues such a job again when it starts (restart the room: `scripts/agent-room.sh stop` then `start`); on an older kit rename the file to `.job` and set the task's `.agents/status/*.status` to `queued` |
| Room stops itself | A task was stuck or BLOCKED; read `.agents/logs/` and the board, then `/resume` or `/stop` |
| `command not found: agent-room.sh` | Run it from the project root as `scripts/agent-room.sh` |
