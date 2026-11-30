# Dashboard

A web page on your own machine to look after every room: tickets with progress, the agents working on a ticket and a terminal for each of them, settings and `kit upgrade`, the memory files Claude keeps for a project, and creating a new project.

```
kit dashboard            # starts it (tmux session agent-dashboard) and opens the browser
kit dashboard url        # the address with the token
kit dashboard stop|status|logs
```

No dependency to install: `dashboard/server.mjs` (Node ≥ 18) serves a plain HTML/JS page and shells out to the kit's own scripts. Port `4777` (`DASH_PORT`).

## Safety

The page edits settings, runs `kit upgrade`, creates repos and edits files, so it is closed by default:

- it listens on **127.0.0.1 only** and answers only to the Host `127.0.0.1:<port>` / `localhost:<port>` (defeats DNS rebinding);
- every request needs the **token** in `dashboard/.token` (git-ignored, mode 600). `kit dashboard open` opens `/?token=…` once; the server sets an HttpOnly, SameSite=Strict cookie and redirects, so the token does not stay in the address bar;
- anything that changes something needs the header `x-kit: 1` and a same-origin `Origin` (a form on another site cannot send them);
- memory file names are `[A-Za-z0-9._-]+.md` in one folder (no `/`, no `..`); `config.sh` is checked with `bash -n` before it is saved.

Do not expose the port (no tunnel, no `0.0.0.0`): whoever has the token can run commands as you.

## Pages

**Projects (left sidebar).** Every room in the bridge registry (`bridge-bot/rooms.json`). A dot shows whether the room runs and whether it is working; **★** makes a project the default (opened at start; the first one when none is starred). `＋ Tạo project` is below the list.

**Tickets.** One card per ticket on the board: state, four stages (Plan → Code → Verify & review → Merge) with ✓ / ● / ○ / ✕, a progress bar and %, `steps done/total`, `epic` and `after Tnn` chips (🔒 when it waits for a task that is not merged), duration. Filters: open / done / all. Refreshes every 4 s.

Percent: plan 0-15 by state, **code 15-75 by ticked steps** (a crossed-out step replaced by others does not count), verify 80-90, merged/shipped 100. Amber = waiting for you, red = blocked.

**Ticket detail.** Header with the stages (who did each, how long) and the bar. Left: **the agents** (Manager, Tech Lead, Dev, Activity) with state, engine and model (e.g. `opencode openai/gpt-6.2-sol (plan) · claude sonnet (verify)`), the step-by-step list with difficulty labels, test cases with PASS/FAIL, notes and Verify lines, the hand-offs between agents, commits. Right: a **terminal per agent**, one at a time (click an agent). Live (2 s), ANSI colours, follow / wrap / copy.

Where each terminal comes from (nothing new is written by the rooms):

| Agent | Source |
|---|---|
| Tech Lead | its calls in `logs/techlead.log` with the tool lines from `logs/tools.log` |
| Dev | the OpenCode runs in `run.log` that fall inside the ticket's code window |
| Manager | lines of `logs/manager.log` that mention the ticket |
| Activity | lines of `logs/activity.log` that mention the ticket |

The windows (plan, code, verify) are rebuilt from `manager.log` (`▶`/`✔` lines have full timestamps and survive `/ship`); code time is from the end of the plan to the start of verify. `/clearlog` removes what a terminal could show.

**Plan tab (in the ticket detail).** Next to the terminal: the whole task file rendered (Mục tiêu, Ý tưởng, Quyết định đã chốt, Ngữ cảnh, Plan with ticked steps, Test cases, Test status, Verify), and the **epic** file above it when the ticket was split out of a long request (original request, shared decisions, every task's part).

**Plan & hỏi đáp.** The `/plan` questions asked in Telegram (`.agents/plan/*.question.md`, newest first): the question, the answer the Manager wrote, and, folded, what the Tech Lead read and found before. Read only; it does not create tasks.

**Logs.** Every log file of the room that exists, in one place, with size and age (a dot when it changed in the last 90 s):

| Log | What it is |
|---|---|
| `activity.log` | the merged room log (what the tmux dashboard pane shows) |
| `manager.log` | the daemon: `▶ ✔ ⚠ ⛔ ⚙`, with full dates |
| `techlead.log` · `tools.log` | the last message of each Tech Lead call · every tool call it made (what it read and ran) |
| `run.log` | OpenCode (Dev): all output of the coding runs |
| `usage.log` | tokens, cost and turns per call (JSON); **dạng gọn** shows one readable line per call |
| `plan.log` · `ops.log` | `/plan` mode · errors of the kit's own code (e.g. a failed `git push`) |
| `manager.err` · `techlead.err` | stderr |

The terminal shows the end of the file (100 KB to 4 MB, cut on a line boundary), live (2 s), with a **filter** (text or regex, case-insensitive; a broken regex is treated as plain text), **chỉ lỗi / cảnh báo** (lines with ⚠ ⛔ ✘ lỗi fail error Traceback …), follow / wrap / copy, and **⬇ tải** for the whole file. These are the room's logs; the per-ticket slices are in the ticket detail.

**Config & Upgrade.** Every setting you can change, grouped (run, models, limits, machine), saved on change: switch for booleans, list for enums, number with range, text for models. Values are validated like `/config` and logged on the board. Read-only facts (topic id, port, branches) below. **Upgrade**: shows the room's kit version against the kit's, whether the room is idle (and the reasons when it is not, as `kit upgrade` would refuse), and a button that runs `kit upgrade <name>` with the output streamed into a terminal (the tick box sets `KIT_UPGRADE_FORCE=1`, which only skips tasks waiting for you). **Advanced** edits `.agents/config.sh` (Dev model per difficulty, verify URL, check command): syntax-checked, the old file kept as `config.sh.bak-<time>`.

**Memory của Claude.** The folder Claude Code uses for the project, `~/.claude/projects/<path with every non-alphanumeric as ->/memory`. List with each file's description and type, an editor (⌘/Ctrl+S), new file, delete. Claude loads `MEMORY.md` (the index) at the start of a session, so a hand edit takes effect from the next session. Every save and delete keeps the previous version in `dashboard/data/backups/` (last 20 per file). A save is refused if the file changed since you opened it (Claude may have written meanwhile): reload, then edit. After adding or deleting a file, update the line in `MEMORY.md` yourself.

**Tạo project.** Name (also the GitHub repo and the Telegram Topic `project-<name>`), dev server port, repo public / private / none, and optionally a Claude-drafted `AGENTS.md`. The dashboard creates the **Topic in the bridge's group** (one group for all projects, from `bridge-bot/.env`), then runs `kit new … --topic <id> --yes` (git init, first commit, GitHub repo, install, start the room) and has the three bots say hello in the Topic. Refused before anything is created: bad name or port, an existing project, a port another room uses, a folder with files, GitHub not logged in (`gh auth login`). If `kit new` fails after the Topic was made, the output says so and the Topic stays in Telegram.

## Files

```
dashboard/
├── server.mjs      # HTTP server: auth, API, jobs (upgrade, create project), memory files, Telegram topic
├── dash_data.py    # reads a room (board, task file, logs, room.env) and prints JSON; run with the project root as cwd
├── dashboard.sh    # start | stop | status | url | open | logs (tmux)
├── public/         # index.html, app.js, style.css (no build step)
├── .token          # git-ignored
└── data/           # git-ignored: default project, memory backups
```

Tests: `tools/test-dashboard-data.py` (data layer, logs and filters, /plan questions, config writes, `bash -n` check, readiness) and `node tools/test-dashboard-server.mjs` (token, Host, CSRF, logs and download, plan routes, memory CRUD and conflicts, config over HTTP, create-project validation). They use a temp server and temp rooms: no real room, token or `~/.claude`.
