# Telegram commands and approvals

> Every command, the plan approval card, auto approval, notes, the ship card, plan mode.

## Daily use

```bash
cd /path/to/project
scripts/agent-room.sh start     # starts the bridge if needed, then the room (tmux or pm2)
npm run dev                     # only when a task verifies in the browser; must listen on APP_PORT
```

Then chat in the project's Topic. `scripts/agent-room.sh stop` stops the room; `bridge-bot/bridge.sh stop` stops the shared bridge
(`agent-room.sh stop` does not touch it). `status` on either script shows what is running.

## Telegram commands

The bot reacts on your message instead of replying: 👀 = written to the room's inbox, 👍 = the Manager handled it, 👎 = the Manager failed (the file is in `.agents/inbox/failed/`).
The reaction state is kept in memory, so after a bridge restart a message that was still pending keeps its 👀.

| Command | Effect |
|---|---|
| `/task <checklist>` (+ pictures) | One item per line; adds the tasks **and starts working** (it also resumes after a `/stop`). `/auto` is the old name. Plain text without a command gets a canned reply (no Claude call) |
| `/epic <long request>` (+ pictures) | The **whole message is ONE long request** (several ideas, several lines are fine). The Tech Lead reads the code and splits it into 2-8 ordered tasks; a task that uses the results of an earlier one waits for it and gets that task's context when its plan is written. You get a card with the breakdown; `/reject <id>` drops a task you do not want. `/task` does the same on its own for a line of `SPLIT_MIN_CHARS` (300) characters or more when `split` is `smart` (see `/config`). Details: [multi-room](multi-room.md#long-requests-epics) |
| `@name` in `/task`, `/epic` or `/revise` · `/ls [folder or name]` | Point a request at a **file or folder on your Mac**, like `@` in an IDE agent panel (below). `/ls` lists what can be named, and answers even while the Tech Lead is working |
| `/status` | Board summary |
| `/stop` | AUTO_MODE off, phase IDLE |
| `/resume [T03] [note]` | Continue after a stop, a stuck task or a BLOCKED task. With a task id it retries **only that blocked task**, even while the room is running (a blocked task is skipped and the rest carry on, so a plain `/resume` used to answer "already running"); the task waits behind the one in progress; an optional note is passed to the Tech Lead like a `/revise` note. Without an id it also retries every blocked task when the room is already running |
| `/usage [days]` | Claude: tokens, turns and list-price cost per role plus the last 5 calls (from `.agents/logs/usage.log`). The Manager's `plan: tổng hợp` summary is counted under `planner` (the role it serves), not `manager`; the last-5 list still shows the role actually logged. OpenCode: sessions, tokens and cost per model from `opencode stats` for this project. Default today / last 24 h, `/usage 7` for a week |
| `/automode on\|off` | **Who approves plans.** `on` (default): a plan that passes the automatic check goes straight to OpenCode; you are asked only for risky plans. `off`: every plan comes to you as a card first. **It never stops the work**: planning, coding, Verify and merging into `staging` carry on, and **shipping always needs you**. With no argument it reports the mode and whether the room is running or paused. Same switch as `/config approval auto\|ask` |
| `/config` · `/config <key> <value>` | Show or change the settings that decide how the room behaves, from chat. Keys: `approval` (`ask`\|`auto`), `links` (`on`\|`off`), `split` (`lines`\|`claude`\|`smart`), `split_min` (100 to 5000), `push_staging` (`on`|`off`), `chat` (`on`\|`off`), `model_manager`, `model_techlead` (`haiku`, `sonnet`, `opus`, an id, or `default`), `fix_cycles` (1 to 5), `keep_shipped` (0 to 50), `attach_roots` (folders for `@`, `:`-separated), `attach_max_mb` (1 to 2000). Values are validated; ports, topic ids and branches **cannot** be changed from chat. Effective from the next step, logged in the board's Activity Log |
| `/approve [Tn]` · `/revise <feedback>` · `/reject [Tn]` | Answer the **plan card** (below) without the buttons: approve the plan waiting for you, ask the Tech Lead to change it, or cancel the task. If the room was paused (after the batch was closed for `/ship`, or `/stop`), answering turns it back on so the task is picked up `Tn` is optional when only one plan is waiting |
| `/plan <question>` | **Plan mode**: ask about the project, analyse an idea, get a plan; Tech Lead reads the code and the Manager sends you one summary. Read-only: no task, no branch, no commit, nothing is changed (see [Plan mode](#plan-mode-plan-ask-without-creating-tasks)) |
| `/clear` | Housekeeping (asks you to confirm with two buttons, idle rooms only): archives the board to `.agents/board-archive/` (newest 10 kept) and resets it, and deletes per-task state (`status`, `progress`, `queue`), old `inbox`/`outbox` messages, `/plan` Q&A files and `manager.sig`. Task numbers keep going (the next number is computed from the board, the plan files and the `task/*` branches, so branch and plan names are never reused). **Never touched:** `room.env`, plan files in git, screenshots, logs, `usage.log` |
| `/clearlog [n]` | Truncates `.agents/run.log` and `.agents/logs/*` to their last `n` lines (default 200, `0` empties them); `usage.log` is kept. Idle rooms only. The logs grow forever otherwise (`run.log` of one project reached 3.6 MB) |
| `/health` | Liveness check of the room, answered by the bridge itself (no Claude call, works even if the Manager is dead): bridge, role bots (`getMe`), the three agents each named with what runs it (Manager = the daemon, Tech Lead = Claude Code `claude -p` called by the Manager, with its model and last call, Senior Dev = the OpenCode watcher),  `claude` and `opencode` CLIs, git branch and clean tree, dev server port. Ends with *Sẵn sàng* or the list of what is missing |
| `/ship` | Merge `staging` → `main` (commit message names the shipped tasks) and push (only in `AWAITING_SHIP_APPROVAL`; per project `SHIP_PUSH=false` skips the push and `SHIP_COMMAND` runs one command after it, see [operations](operations.md#agentsroomenv)), then tidy up (below); also the **Ship** button. It refuses while the working tree has uncommitted files, except a leftover plan file (`.agents/tasks/*.md`) of a board task: that one is committed on `staging` automatically; a plan of an unknown task is reported as an orphan |

**Typing a command without its text.** `/task`, `/plan` and `/revise` sent with nothing after them (for example tapped from the command menu) no longer answer "empty": the bot asks what you want (a ❌ button cancels), and **your next message in the Topic becomes the command's text** (`/task` → one task per line). Replying to the prompt with Telegram's reply works too, but is not needed (some clients do not show the reply box). It works once and lasts 10 minutes (30 when you reply to the prompt); typing another command cancels it. The *Sửa plan* button on a plan card does the same for `/revise T03`.

**Pictures to clarify a task.** Attach screenshots or mockups (photo or image file, png/jpg/webp/gif, up to 10 MB, 5 per message; an album counts as one message) in any of these ways:
- as the **caption** of the picture: `/task làm nút giống ảnh này`, or `/revise đổi màu như ảnh`;
- after the prompt above: send the pictures **before or together with** the text (the bot confirms `📎 Mình nhận N ảnh rồi`, then the next text sends everything);
- a picture with no command gets a hint instead of being dropped.

`/task` gives the pictures to **every task** it creates; `/revise` gives them to that plan only. They are saved in `.agents/attachments/T03/` (git-ignored; removed when the task ships or on `/clear`). The Tech Lead opens each one with `Read` while planning and writes what matters into the plan's "Ngữ cảnh", because OpenCode may not see images. Other commands ignore pictures (the bot says so).

**Files and folders with `@`.** Telegram bots can only download files up to 20 MB, and OpenCode refuses to read folders outside the project, so an asset pack in `~/Downloads` used to block a task. Name it with `@` instead:

```
/task apply the pots and plants of @Succulents in the farm
/task use @"~/Downloads/Succulents & Cacti (Free!)" as the source of the sprites
/revise T64 also look at @mockup.png
/ls                      # the allowed folders
/ls ~/Downloads          # what is inside (folders first, newest first)
/ls succulent            # search by name
```

- **Naming:** a bare name (`@Succulents`) is searched in the allowed folders and one level below them (case, spaces and punctuation ignored; exact, then prefix, then contains). A folder wins over a `.zip` with the same name. When several things match, the bot lists them and creates **nothing**: send it again with the full path. Use quotes for names with spaces (straight or curly quotes both work), or a path starting with `~` or `/`. An email address (`a@b.com`) is not a mention.
- **What happens:** the target is **copied** into `.agents/attachments/<Tnn>/` (every task of a `/task` message gets a copy; `/revise` copies into that task), a `.zip` is unpacked, and the `@name` in the request becomes `` `name` `` on the board. The reply says what was attached (files, size). The Tech Lead is told to read it there and to write the exact paths into the plan's Ngữ cảnh; the Dev copies what the game needs into the repo, because the folder is removed when the task ships (like pictures).
- **Where it may read:** only the folders in `ATTACH_ROOTS` (`/config attach_roots`, default `~/Downloads:~/Desktop`; your home folder and `/` are refused). A path that leaves them (`..`, a symlink) is refused. Hidden files and anything that looks like a secret (`.env`, `*.pem`, `*.key`, `id_rsa*`) are never listed or copied, nor are symlinks and `.git`/`node_modules`. Nothing is ever sent back to Telegram: `/ls` shows names and sizes only.
- **Size:** at most `ATTACH_MAX_MB` (default 200) per message (`/config attach_max_mb`); over that, nothing is created and the bot says so.
- Needs `AUTO_SPLIT` other than `claude` (with `claude` the Manager model handles `/task` and does not see mentions). A room needs `kit upgrade` once to get this.

**While the Tech Lead is working.** A Claude call (plan, verify, merge) takes minutes and the daemon waits for it, so commands would otherwise sit in the inbox until it ends. A background loop therefore answers the **read-only** commands `/status` and `/usage` every 3 seconds during the call without touching the board. Every other command (`/task`, `/stop`, `/resume`, `/approve`…) is handled right after the call finishes (it keeps its place in the inbox, the 👀 reaction stays until then).

**Task ids in messages.** Every task-specific message starts with the task id in bold (`**T03 · …**`): Dev step and leftover reports, Verify failures, fix-cycle notices, hand-over messages and the Tech Lead's own messages, so you can tell tasks apart when several are in flight. For the Tech Lead this is a prompt rule, not code, so a rare message may miss it.

**Timing in the ship reply.** The reply ends with a `⏱ Thời gian` block: for each shipped task its total, start → end, and the phases: **Plan** (Tech Lead planning calls; `+ chờ bạn` is the time before the hand-off spent waiting for you, shown from 30 s), **Code** (OpenCode running, fix cycles included), **Test/Verify** (Tech Lead verify, review and merge calls), and the number of fix cycles; several tasks add the whole batch's range. The data comes from `.agents/timeline/<slug>.log` (one `<epoch> <event>` line per event: `plan_*`, `code_*`, `finish_*`), written by the daemon and the watcher, git-ignored and removed at clean-up. A task from before this existed has no timeline and is left out. `tools/test-ship-timeline.py` covers it.
| `/newroom <name> <port> [private] [local] [agents]` | Create a Topic `project-<name>` and a whole room (see [Create a room from Telegram](multi-room.md#create-a-room-from-telegram-newroom)); usable in any Topic, even General |

**Pre-flight.** Before it starts a task, the daemon checks that the OpenCode watcher is alive (`.agents/watcher.pid`). If not, it turns AUTO_MODE off and tells you, instead of leaving the hand-off stuck in `queued`. Run `/health` before `/task` to see everything at once.

**Clean-up after `/ship`** (code, no AI; a failure here never undoes the ship, and the result is appended to the ship reply as `🧹 Đã dọn: …`):
- `.agents/status/*` and `.agents/progress/*` of every shipped task are deleted.
- Verification screenshots move to `.agents/screenshots/archive/<date-time>/`; only the 3 newest batches are kept (archived images are never attached to reports).
- The board keeps the newest `KEEP_SHIPPED` (default 5) shipped tasks; older ones are removed and noted in the Activity Log. Numbering keeps going because the newest task always stays.
- Files in `inbox/processed`, `inbox/failed`, `outbox/sent`, `outbox/failed` older than 7 days are deleted.
- Task plan files in `.agents/tasks/` are kept: they are part of the repository history.

Fresh context is automatic: every Tech Lead call is a new `claude -p` process (no `/clear` needed), and OpenCode only continues a session between step groups of the same task.

**Auto approval (default, `PLAN_APPROVAL="auto"`).** A plan that passes the automatic check goes straight to OpenCode, with no question asked. The queue **never stops for one task**: three situations pass that task over, tell you once, and carry on with the next one in the list:
- **Serious risk** (secrets or keys, migrations, CI/deploy files, `rm -rf`): the plan is **held** and you get the plan card with the buttons. Approve it any time; if another task is running it is queued as `approved` and starts right after.
- **Missing context**: the task is set to `needs_info` and the question is asked in chat, by the Tech Lead, or at once by the daemon without a Claude call when the task is empty (only an opening line ending with `:`) or mentions a picture ("hình trên", "ảnh này") that was never attached. Answer with `/revise Tn <information>` and the plan is made again, or `/reject Tn`.
- **Blocked** (touches `.env`, deletes data, stuck after the fix cycles): the task is `BLOCKED`, the room stays on; `/resume` tries it again.
Softer doubts (more than 8 steps, a lockfile, no test command) are approved with a note for you. With `PLAN_APPROVAL="ask"` every plan waits for you (card below) and the queue waits too. The daemon always finishes the running task first, then approved plans, then new tasks.

**Two separate switches.** *Automatic mode* (`/automode`) only decides who approves plans. *Running or paused* is `/stop` and `/resume` (or an automatic pause when something is stuck). Turning automatic mode off therefore never makes the room stop: it just asks you at the plan and at the ship. `/task` (formerly `/auto`, the old name still works) adds tasks and starts the work.

**Plan approval card.** When the Tech Lead has written a plan, you get **one card with the whole plan**: goals and decisions made, every step with its difficulty (and how many of each), the test cases (names only), the files it will touch, the Verify mode and what the automatic check found. Three buttons: **✅ Duyệt** (the plan is committed as `APPROVED_BY_USER` and handed to OpenCode), **✏️ Sửa plan** (type `/revise <góp ý>`: the Tech Lead edits the plan on its branch according to your feedback, committed as `plan(rev-N)`, and you get a new card) and **❌ Hủy** (the task is cancelled; its branch is kept). While it waits, the task is in state `awaiting_plan` and **nothing costs anything** (no Claude call, no OpenCode). A plan the automatic check **blocks** (for example it touches `.env`) gets the same card without buttons and is blocked as before. Set `PLAN_APPROVAL="auto"` in `.agents/room.env` for the previous hands-off behaviour (same card, no buttons, the daemon checks and approves by itself). `tools/test-plan-approval.sh` covers it.

**Every task message names its task.** Several tasks can be in flight, so each message about one carries its id (`T12`): plan card, step reports (`✅ **T12 · Bước 2/5**`), the leftover report, Verify FAIL, fix cycle, the Dev hand-over messages (`**T12** · Nhận việc rồi!`, `Code xong…`, `Mình bị kẹt`), the end-of-task report, blocks and approvals. The Tech Lead is told to start any outbox message with the id too. Replies to commands, `/plan` answers and room-wide notices are not about one task and carry none.

**Notes for the approver (`Lưu ý`).** The agents are told to write a line starting with `Lưu ý:` (or `Cảnh báo:`) in "Trạng thái hiện tại" (or in an optional `## Lưu ý` section of the task file) whenever the approver should know something: a deviation from the plan, something left untested or tested less than the goal, a known bug (even a test marked `test.fail`), a follow-up, a non-blocking review finding (never reminders to agents or maintainers). The daemon relays only explicit markers, plus the "Đã thử mà không được" section; nothing is guessed. They appear as a **Lưu ý** section in the Dev step report (new notes only, riding along with the next finished step; notes alone never make a message, they wait for the end-of-task report; the leftover report shows only the sections that have content), in the Tech Lead's end-of-task report (all notes of the task) and in the ship approval card ("Lưu ý cần xem trước khi duyệt", and `⚠️ N lưu ý` on the task line).

**What the ship approval card also tells you.** A dry-run merge (`git merge-tree`, needs git 2.38+) says whether `/ship` will conflict and on which files, and mentions commits that exist on `main` but not on `staging`; each task shows its fix cycles and model escalations; and the Claude cost of the batch (calls labelled with the task ids, API list price, OpenCode not included).

**Problems are not silent.** Things that used to be only logged are now told to you, once per interval so they never spam: the daemon turning AUTO_MODE off because of an unknown task state, a message the bridge gave up on (moved to `outbox/failed/`), a failing progress report, a failed `git push` for commit links (so you know why links are missing), and a failing 👀 reaction. When the Manager (Claude) approves a plan that the automatic check doubted, you get a line saying why it looked closer.

**One Tech Lead report per task.** A passing Verify is not announced on its own: it waits for the merge and goes out in the single `🎉` report together with the merge commit and the pictures (a Verify that fails is told immediately). The pictures are sent only once: the ship approval then does not send them again, it just says "📸 N ảnh trong báo cáo T05 ở trên" next to the task. There is no separate "verify + review" start message either, because the Dev's "Code xong hết rồi nè" already is the hand-off signal. For the merge link to open, the daemon also pushes `staging` once per finished task (same `COMMIT_LINKS` switch). `tools/test-techlead-report.sh` covers it.

## Plan mode (`/plan`): ask without creating tasks

`/task` turns your text into tasks and starts the coding. When you only want information, an opinion or a plan, use:

```
/plan Project này đang có những màn hình nào, và thêm chức năng upload ảnh thì động tới file nào?
```

Only two agents work, together, and you get **one summary message**:

1. The Manager acknowledges the question and hands it to the Tech Lead.
2. The Tech Lead (Claude) reads the repo (`AGENTS.md`, `CLAUDE.md`, the board and whatever code it needs) and writes a technical analysis with file paths, risks and what it is unsure about.
3. The Manager (Claude, no tools) merges that with the board into a friendly message: short answer, **Góc nhìn Tech Lead**, and, when there is a concrete way to do it, ready-to-copy `/task …` lines (only suggestions, nothing is started).

**It cannot change anything.** The Tech Lead runs with `--tools "Read,Grep,Glob"`: it has no tool that can write a file or run a command (a test asked Claude to create and delete files on purpose and it could not), and `--dangerously-skip-permissions` is not used. The Manager step has no tools at all. No OpenCode, no task, no branch, no commit.
It runs in the background, so the room keeps answering `/status` and keeps working on tasks meanwhile; one question at a time (a second `/plan` gets a polite "wait"). A question costs two Claude calls (turn caps: `MAX_TURNS_PLAN` for the reading, `MAX_TURNS_MANAGER` for the summary; models from `MODEL_TECHLEAD` / `MODEL_MANAGER`) and shows up in `/usage` as `plan: tìm hiểu` and `plan: tổng hợp`; both count under the `planner` line (the Manager's summary is not counted as `manager`).
If the Tech Lead fails you are told; if only the Manager fails you get the Tech Lead's analysis as it is. Every question, analysis and answer is kept in `.agents/plan/` (git-ignored), and the run log is `.agents/logs/plan.log`.
`tools/test-plan-mode.sh` is the regression test (fake `claude`, checks the tool restriction, the background behaviour and the failure paths).
