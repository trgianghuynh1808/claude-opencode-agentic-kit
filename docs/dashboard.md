# Dashboard

A web page on your own machine to look after every room: tickets with progress, the agents working on a ticket and a terminal for each of them, settings and `kit upgrade`, the memory files Claude keeps for a project, and creating a new project.

```
kit dashboard            # starts it (tmux session agent-dashboard) and opens the browser
kit dashboard url        # the address with the token
kit dashboard stop|status|logs
```

**Video walkthrough** (5 min, replayed from a real task): [watch on YouTube](https://youtu.be/xI1Gs0PJAgo).

[![From a Telegram message to a merged commit](img/workflow-video.jpg)](https://youtu.be/xI1Gs0PJAgo)

What it shows, in order: send `/task` on Telegram → the ticket appears → the Tech Lead's plan (read in the Plan tab) → the plan card and auto-approval on Telegram → the Dev's steps (progress bar, terminal, branch link) and its reports → verify, review and merge → the report with the verify screenshot → `/ship` → then a tour of Tickets, Analyze, Logs, Plan & hỏi đáp, Agents, Config & Upgrade and Memory. It is a replay of the real logs and messages, sped up; the Telegram window is a replica.

No dependency to install: `dashboard/server.mjs` (Node ≥ 18) serves a plain HTML/JS page and shells out to the kit's own scripts. Port `4777` (`DASH_PORT`).

## Real time

The pages are **pushed**, not polled. The server watches each room's `.agents/` folder (`fs.watch`) and tells the open pages what changed over Server-Sent Events; the page then re-fetches only that.

| Page | How it stays current |
|---|---|
| Sidebar (projects, running dot) | `/api/events`: pushed when a board or `room.env` changes, and when tmux starts or stops a room (tmux has no events: checked every 3 s on the server) |
| Tickets, ticket detail, plans, config, memory | `/api/p/<name>/events`: topics `board`, `task`, `plans`, `config`, `memory`, `log:<name>`; a burst of writes becomes one event (120 ms) |
| Logs | `/api/p/<name>/logstream/<log>`: the end of the file, then **each new line as it is written** (filter and "only errors" applied on the server; an unfinished line is held until its newline) |
| Analyze | **long polling**: `/api/p/<name>/analyze?wait=<hash>` is held until a log or the board changes (or ~25 s), then answered; the page asks again at once |

A dropped connection reconnects by itself and re-syncs (the sidebar shows **trực tiếp** or **mất kết nối, đang nối lại…**). Claude's memory folder is watched too, so a file Claude writes appears at once; if you have unsaved edits in it the page warns you instead of overwriting.

## Safety

The page edits settings, runs `kit upgrade`, creates repos and edits files, so it is closed by default:

- it listens on **127.0.0.1 only** and answers only to the Host `127.0.0.1:<port>` / `localhost:<port>` (defeats DNS rebinding);
- every request needs the **token** in `dashboard/.token` (git-ignored, mode 600). `kit dashboard open` opens `/?token=…` once; the server sets an HttpOnly, SameSite=Strict cookie and redirects, so the token does not stay in the address bar;
- anything that changes something needs the header `x-kit: 1` and a same-origin `Origin` (a form on another site cannot send them);
- memory file names are `[A-Za-z0-9._-]+.md` in one folder (no `/`, no `..`); `config.sh` is checked with `bash -n` before it is saved.

Do not expose the port (no tunnel, no `0.0.0.0`): whoever has the token can run commands as you.

## Pages

**Projects (left sidebar).** Every room in the bridge registry (`bridge-bot/rooms.json`). A dot shows whether the room runs and whether it is working; **★** makes a project the default (opened at start; the first one when none is starred). `＋ Tạo project` is below the list.

**Tickets.** One card per ticket on the board, in **the order the room works in** (oldest first; the tasks of a split request sit where they will run, so the top card is the next one done or in progress). **Done** lists the newest first; **All** shows the open ones in that order, then the done ones newest first): state, four stages (Plan → Code → Verify & review → Merge) with ✓ / ● / ○ / ✕, a progress bar and %, `steps done/total`, `epic` and `after Tnn` chips (🔒 when it waits for a task that is not merged), duration. Filters: open / done / all. Updated the moment the board or a task file changes.

Percent: plan 0-15 by state, **code 15-75 by ticked steps** (a crossed-out step replaced by others does not count), verify 80-90, merged/shipped 100. Amber = waiting for you, red = blocked.

**GitHub links.** Every merged ticket has exactly **one squash commit** on staging, and that commit is its permanent trace (the task branch is deleted after the merge). The cards of the latest merged tickets show `⎇ <hash> · <state> ↗`, and the ticket detail has a GitHub row: the repo, the **commit** (the whole diff of the ticket), the **plan file** at that commit, and, while the task branch is still on GitHub, the **branch** and a **compare** view against staging (the step-by-step commits).

States: *đã ship · main* (the commit is on `origin/main`), *trên GitHub* (pushed, e.g. `origin/staging`), or *chưa lên GitHub* (it only exists in the local staging branch; the link works after `/ship`, when `main` is pushed). The state comes from this clone's remote-tracking refs (the last push or fetch); the dashboard never contacts GitHub. To make the link work right after each merge, turn on **Đẩy staging lên GitHub** (`/config push_staging on`, or the Config page): the daemon then pushes staging after every merge.

How a ticket is matched to its commit: new squash commits carry a `Task: T60 task-60-slug` trailer (`git log --grep "^Task: T60 "` finds it from the id alone); older commits are found as the first commit that brought the task file onto staging. Only GitHub remotes get links (other hosts show a note).

**Ticket detail.** Header with the stages (who did each, how long) and the bar. Left: **the agents** (Manager, Tech Lead, Dev, Activity) with state, engine and model (e.g. `opencode openai/gpt-6.2-sol (plan) · claude sonnet (verify)`), the step-by-step list with difficulty labels, test cases with PASS/FAIL, notes and Verify lines, the hand-offs between agents, commits. Right: a **terminal per agent**, one at a time (click an agent). Updated as soon as a log changes (pushed), ANSI colours, follow / wrap / copy.

Where each terminal comes from (nothing new is written by the rooms):

| Agent | Source |
|---|---|
| Tech Lead | its calls in `logs/techlead.log` with the tool lines from `logs/tools.log`. The daemon appends a tool line **as the call runs** (it follows the call's event stream every ~3 s), so a 20-minute verify shows each command it runs, not one block at the end; every ~3 minutes `manager.log` gets a `⏳` line (minutes so far, tool calls so far, the latest one) so a long call is never silent; a call's block carries its start time, and the dashboard also matches older logs, where the time was the end of the call |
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

The terminal shows the end of the file (100 KB to 4 MB, cut on a line boundary), then streams new lines as they are written, with a **filter** (text or regex, case-insensitive; a broken regex is treated as plain text), **chỉ lỗi / cảnh báo** (lines with ⚠ ⛔ ✘ lỗi fail error Traceback …), follow / wrap / copy, and **⬇ tải** for the whole file. These are the room's logs; the per-ticket slices are in the ticket detail.

**Agents.** Which method and which model each agent runs on, as dropdowns, saved the moment you change them (no restart: the daemon reads them on every call).

| Role | What it covers | Read-only |
|---|---|---|
| Tech Lead · Lên plan | plan, plan revisions, splitting a long request | no |
| Tech Lead · Verify, review, merge | typecheck, tests, browser check, review, squash merge | no |
| Tech Lead · Hỏi đáp /plan | answering `/plan` questions | yes |
| Manager · lượt AI | a few small calls (the rest of the Manager is plain code). The summary of a `/plan` answer is set here too, but its calls and cost are counted in the **Planner** card's 7 days | yes |
| Dev | OpenCode writing the code: model per difficulty `[dễ] [vừa] [khó]` and per folder rules for `[vừa]` (saved into `.agents/config.sh`, comments kept) | n/a |

Per role: **Phương thức** (Claude Code or OpenCode) and **Model**, whose list depends on the method: Claude → `mặc định | haiku | sonnet | opus`; OpenCode → every model `opencode models` lists, grouped by provider with `openai` first. The other method's model is kept, so switching back needs no re-selection. Each card shows what the role *really* runs on, and the last 7 days (calls per engine, tokens, Claude cost). **Thử model** sends a one-word question to the chosen OpenCode model (is it connected, how fast).

**Fallback switch** (`ENGINE_FALLBACK` in `room.env`, a select at the bottom of the Agents page): `claude` (default) re-runs a failed or timed-out OpenCode call with the `claude` CLI; `none` makes that call fail and log `ENGINE_FALLBACK=none`, so a room that wants to run only on an API key through OpenCode never invokes Claude Code. `ENGINES_UNTIL` expiry still sends roles back to Claude Code by design.

**One-click presets** for the case of a limited OpenAI plan: *Quay lại Claude Code* (everything on Claude, expiry cleared, OpenCode models kept for next time), *OpenAI: chỉ lên plan*, *OpenAI: cả Tech Lead* (plan + verify/review/merge + `/plan`; the biggest drop in Claude quota), *OpenAI: tất cả*. The OpenAI presets ask for the model and an **expiry date** (default: 30 days). After that date every role **goes back to Claude Code by itself**, the Manager tells you once on Telegram, and the page says so. Safety: a role set to OpenCode with no model is refused; an OpenCode model that `opencode models` does not list is refused (a typo would only make the daemon fall back to Claude); if OpenCode fails or stays silent (plan 10 min, verify 60 min, Manager 5 min) that call runs on Claude. Read-only roles stay read-only on OpenCode (edit and bash are denied). A room that has not been upgraded only knows the plan switch: the page warns, because the other settings would be saved but not used. Settings are stored in `.agents/room.env` (`PLAN_|FINISH_|ASK_|MANAGER_` + `ENGINE`, `MODEL`, `CLAUDE_MODEL`; `ENGINES_UNTIL`), see `docs/operations.md`.

**Analyze.** The criteria below, computed from the logs the rooms already write, as charts, with a range filter above everything (24 h, 7 d, 30 d, all). Each chart has a table twin (**⊞ bảng**), a tooltip on every mark, and no chart mixes two scales. At the top: the merged-tickets hero, KPI tiles, and plain-language **insights** built from the numbers (the longest ticket, silent gaps, the plan-engine comparison, where the Claude cost goes, the slowest Dev model, tool-heavy plans).

| Criterion | What it measures | From |
|---|---|---|
| Lead time per ticket | first plan start → merge, split into Plan, Code (actively working), Verify, and *đứng im / chờ* (silent gaps + waiting between stages) | `manager.log`, `run.log` |
| Throughput | tickets merged per day | `manager.log`, board |
| First-pass verify | merged tickets whose verify ran once; more calls = fix cycles | `manager.log` |
| Where the time goes | share of Plan / Code / Verify / idle over merged tickets (one segmented bar) | `manager.log`, `run.log` |
| Tokens and cost | input (new) + output per day by engine:model (cache excluded); Claude cost by call kind at API list price | `usage.log` |
| Plan engine comparison | median duration, turns and context fed (cache included) per engine:model, three small charts, each its own scale | `usage.log`, `manager.log` |
| Dev speed | active minutes per plan step per model, silent gaps removed | `run.log` |
| Exploration | tool calls per Tech Lead call by kind (read, search, command, write); a plan that reads a lot has thin *Ngữ cảnh* | `tools.log` |
| Dead time | OpenCode silent ≥ 10 min inside a run, and calls over 15 min whose time per turn is implausible (> 5 min): machine asleep or connection hung | `run.log`, `usage.log` |
| Warnings | `⚠` (one call failed) and `⛔` (daemon stopped itself) per day | `manager.log` |

The Gantt marks silent gaps in red; clicking a column of the lead-time chart opens the ticket. Limits: tickets tidied off the board after `/ship` count as merged when their last verify passed; `/clearlog` removes what older analysis could use; durations of Plan and Verify include any time the machine slept (they are flagged only when time per turn is implausible).

**Chi phí.** Per project, every AI call of the room priced at list price (`est`), by agent, channel, model, day and task, with a range filter (24 h, 7 d, 30 d, all) and an agent filter. Sources: the OpenCode database (sessions of this project's folder) and `.agents/logs/usage.log`. Everything done for planning counts as **Planner**: plan, revise, split, `/plan` questions and the Manager's summary of a `/plan` answer. Claude API is the only real money; the other channels are shown as equivalents. The sidebar link **💰 Chi phí tất cả project** (visible on every page) opens the page `#/cost` with the numbers for all projects together. It has three filters: range, agent, and project (pick one or more; none picked = all), remembered for the session. `GET /api/cost?range=&agent=&project=` (the `project` parameter can repeat) runs the cost of each selected project and merges them; a project that fails shows as an error note on the page without hiding the others.

**Context.** The folders the agents may **read** but not change, from `CONTEXT_DIRS` in `.agents/room.env` (`path|mô tả`, separated by `;`). One row per folder: name and path, branch, git state (`sạch`, or N file sửa dở; `không phải git` for a plain folder), last commit, docs found (`AGENTS.md`, `README.md`, … and `graphify` when a graph exists), and an editable description (the agent sees it). A folder that no longer exists stays in the list, marked **thư mục không còn tồn tại**, so you can remove it. `Gỡ` drops a row. `＋ Thêm thư mục` takes an absolute path or one starting with `~`, checks it at once and adds it; `＋ Thêm tất cả repo con` lists the git repos directly inside a parent folder and adds the ones you pick. Nothing is written until **Lưu**, and then the change applies from the next agent call (not to a call already running). The rules, checked on add and on save: the folder must exist; no duplicate (compared by realpath); not the project folder itself; no `;`, `|` or `"` in the path, and no `"`, `;`, `|` or line break in the description. Saving rewrites only the `CONTEXT_DIRS` line and logs one line on the board. Routes (all under `/api/p/<project>/`): `GET context` → `{items}`; `POST context` with `{items:[{path,description}]}` → `{ok:true,count}` or `{ok:false,error}`; `GET context/check?path=` → `{ok,path,error}`; `GET context/subrepos?path=` → `{ok,dirs:[{path,name}]}`.

**Config & Upgrade.** Every setting you can change, grouped (run, models, limits, machine), saved on change: switch for booleans, list for enums, number with range, text for models. Values are validated like `/config` and logged on the board. Read-only facts (topic id, port, branches) below. **Upgrade**: shows the room's kit version against the kit's, whether the room is idle (and the reasons when it is not, as `kit upgrade` would refuse), and a button that runs `kit upgrade <name>` with the output streamed into a terminal (the tick box sets `KIT_UPGRADE_FORCE=1`, which only skips tasks waiting for you). **Advanced** edits `.agents/config.sh` (Dev model per difficulty, verify URL, check command): syntax-checked, the old file kept as `config.sh.bak-<time>`.

**Memory của Claude.** The folder Claude Code uses for the project, `~/.claude/projects/<path with every non-alphanumeric as ->/memory`. List with each file's description and type, an editor (⌘/Ctrl+S), new file, delete. Claude loads `MEMORY.md` (the index) at the start of a session, so a hand edit takes effect from the next session. Every save and delete keeps the previous version in `dashboard/data/backups/` (last 20 per file). A save is refused if the file changed since you opened it (Claude may have written meanwhile): reload, then edit. After adding or deleting a file, update the line in `MEMORY.md` yourself.

**Tạo project.** Name (also the GitHub repo and the Telegram Topic `project-<name>`), dev server port, repo public / private / none, and optionally a Claude-drafted `AGENTS.md`. The dashboard creates the **Topic in the bridge's group** (one group for all projects, from `bridge-bot/.env`), then runs `kit new … --topic <id> --yes` (git init, first commit, GitHub repo, install, start the room) and has the three bots say hello in the Topic. Refused before anything is created: bad name or port, an existing project, a port another room uses, a folder with files, GitHub not logged in (`gh auth login`). If `kit new` fails after the Topic was made, the output says so and the Topic stays in Telegram.

## Files

```
dashboard/
├── server.mjs      # HTTP server: auth, API, jobs (upgrade, create project), memory files, Telegram topic
├── dash_data.py    # reads a room (board, task file, logs, room.env) and prints JSON; run with the project root as cwd
├── analyze.py      # the Analyze criteria computed from the logs (loaded by dash_data.py analyze)
├── dashboard.sh    # start | stop | status | url | open | logs (tmux)
├── public/         # index.html, app.js, charts.js (SVG chart kit), style.css (no build step)
├── .token          # git-ignored
└── data/           # git-ignored: default project, memory backups
```

`DASH_NOW_FILE` (a file holding epoch seconds) overrides the clock of the data layer, so a recorded task can be replayed in a demo room with elapsed times that follow the replayed clock. Unset in normal use.

Tests: `dashboard/tests/test_context.py` (Context: list, missing folder, write and re-read), `node --test dashboard/tests/context-ui.test.mjs` (the Context table in a real browser through `playwright-cli`, needs the Playwright chromium), `tools/test-agent-engines.sh` (the daemon's per-role engine choice, expiry and fallback), `tools/test-dashboard-agents.py`, `tools/test-dashboard-analyze.py` (every criterion on synthetic logs with known answers), `tools/test-dashboard-data.py` (data layer, logs and filters, /plan questions, config writes, `bash -n` check, readiness) and `node tools/test-dashboard-server.mjs` (token, Host, CSRF, the push events, log streaming, long polling, logs and download, plan routes, memory CRUD and conflicts, config over HTTP, create-project validation). They use a temp server and temp rooms: no real room, token or `~/.claude`.
