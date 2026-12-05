#!/usr/bin/env bash
# Regression: when OpenCode finishes, the last step/test report goes out BEFORE the "Code xong hết rồi nè, chuyển cho Tech Lead" hand-off message.
#   tools/test-watcher-handoff-order.sh
set -uo pipefail
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/scripts" "$T/.agents/queue" "$T/.agents/status" "$T/.agents/tasks" "$T/.agents/bin"
cp "$KIT/scripts/watch-tasks.sh" "$T/scripts/"
printf '#!/usr/bin/env bash\nexit "${RUN_RC:-0}"\n' > "$T/scripts/run-task.sh"
# fake room-ops: records every call in order; task-id answers T07
cat > "$T/.agents/bin/room-ops.py" <<'P'
#!/usr/bin/env python3
import sys
a = sys.argv[1:]
if a and a[0] == "task-id": print("T07")
open(".agents/calls.txt", "a").write(" ".join(x.replace("\n", " ")[:60] for x in a) + "\n")
P
chmod +x "$T"/scripts/*.sh; echo 'PROJECT_NAME="x"' > "$T/.agents/room.env"; touch "$T/.agents/tasks/2026-12-05-task-07-x.md"
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }
run() { # rc
  rm -f "$T/.agents/calls.txt"; echo ".agents/tasks/2026-12-05-task-07-x.md" > "$T/.agents/queue/1.job"
  ( cd "$T"; RUN_RC=$1 bash scripts/watch-tasks.sh > out.txt 2>&1 & pid=$!
    for _ in $(seq 1 15); do grep -qE "Code xong|kẹt rồi" .agents/calls.txt 2>/dev/null && break; sleep 1; done; kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null )
}
run 0
n_prog=$(grep -n "^progress task-07-x --flush" "$T/.agents/calls.txt" | head -1 | cut -d: -f1); n_say=$(grep -n "Code xong" "$T/.agents/calls.txt" | head -1 | cut -d: -f1)
check "success: progress --flush is sent for the task slug" '[[ -n "$n_prog" ]]'
check "success: the final report comes BEFORE the hand-off message" '[[ -n "$n_prog" && -n "$n_say" && "$n_prog" -lt "$n_say" ]]'
check "success: status is done" 'grep -q "^done" "$T/.agents/status/2026-12-05-task-07-x.status"'
run 1
n_prog=$(grep -n "^progress task-07-x --flush" "$T/.agents/calls.txt" | head -1 | cut -d: -f1); n_say=$(grep -n "kẹt rồi" "$T/.agents/calls.txt" | head -1 | cut -d: -f1)
check "stuck: the report also comes before the 'bị kẹt' message" '[[ -n "$n_prog" && -n "$n_say" && "$n_prog" -lt "$n_say" ]]'
exit $fail
