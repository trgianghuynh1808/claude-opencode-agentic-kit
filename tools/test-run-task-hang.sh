#!/usr/bin/env bash
# Hồi quy: chó canh của run-task.sh. OpenCode im lặng quá IDLE_TIMEOUT thì lượt đó bị dừng và chạy lại CÙNG model
# (không leo thang), rồi task xong bình thường. Dùng `opencode` giả (lần đầu im lặng, lần hai làm việc). Chạy: tools/test-run-task-hang.sh
set -uo pipefail
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
cat > "$T/bin/opencode" <<'STUB'
#!/usr/bin/env bash
n=$(( $(cat "$KT/count" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$KT/count"
echo "$2" >> "$KT/models"          # đối số: run --model <model> ...
prompt="${@: -1}"
if (( n == 1 )); then sleep 120; exit 0; fi   # lần đầu: treo, không in gì
nums=$(sed -nE 's/.*các bước ([0-9, ]+), không làm.*/\1/p' <<<"$prompt" | tr -d ' ' | tr ',' ' ')
task=$(ls .agents/tasks/*.md | grep -v _TEMPLATE | head -1)
for k in $nums; do sed -i.bak -E "s/^- \[ \] $k\./- [x] $k./" "$task"; rm -f "$task.bak"; git add -A; git commit -qm "feat: bước $k" 2>/dev/null; done
exit 0
STUB
sed -i.bak 's#echo "\$2" >> "\$KT/models"#echo "$3" >> "$KT/models"#' "$T/bin/opencode"; rm -f "$T/bin/opencode.bak"
chmod +x "$T/bin/opencode"
export KT="$T" PATH="$T/bin:$PATH"

P="$T/proj"; mkdir -p "$P"; git -C "$P" init -q -b main; git -C "$P" config user.email t@t; git -C "$P" config user.name t
echo a > "$P/a"; git -C "$P" add -A; git -C "$P" commit -qm init
"$KIT/install.sh" "$P" >/dev/null 2>&1; git -C "$P" add -A; git -C "$P" commit -qm kit; git -C "$P" checkout -q -b task/x
cd "$P"; mkdir -p .agents/tasks
printf '# Task: x\nVerify mode: none\n## Plan\n- [ ] 1. [dễ] `a.ts`: thêm nút\n## Trạng thái hiện tại\n## Test status\n## Verify\n' > .agents/tasks/2026-01-01-task-01-x.md
git add -A; git commit -qm plan
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }

start=$SECONDS
IDLE_TIMEOUT=3 VERBOSE=0 ACTIONS=0 VERIFY_AGENT=claude VERIFY_MODE=none AUTOPILOT=1 scripts/run-task.sh .agents/tasks/2026-01-01-task-01-x.md > "$T/out.txt" 2>&1
rc=$?; took=$((SECONDS - start))
echo "chó canh:"
check "lượt treo bị dừng trong vài chục giây, không chờ 120s"  '(( took < 60 ))'
check "chạy lại: OpenCode được gọi đúng 2 lần"                  '[[ "$(cat "$KT/count")" == 2 ]]'
check "lần chạy lại dùng CÙNG model (không leo thang)"          '[[ "$(sort -u "$KT/models" | wc -l | tr -d " ")" == 1 ]]'
check "task xong (bước 1 đã tick) và run-task thoát 0"          'grep -q "^- \[x\] 1\." .agents/tasks/2026-01-01-task-01-x.md && (( rc == 0 ))'
check "log ghi lý do dừng"                                      'grep -q "dừng: không có output" .agents/run.log'
check "không có tiến trình sleep mồ côi"                        '! pgrep -f "sleep 120" >/dev/null'
[[ $fail == 0 ]] && echo "OK" || { echo "FAILED"; tail -15 "$T/out.txt"; exit 1; }
