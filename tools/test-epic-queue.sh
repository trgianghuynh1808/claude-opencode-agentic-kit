#!/usr/bin/env bash
# Hồi quy: board_line của manager-loop.sh chọn task kế tiếp đúng thứ tự, KHÔNG chọn task còn phụ thuộc chưa merge (after: ...),
# và coi [splitting] như việc mới. Lấy nguyên hàm thật từ scripts/manager-loop.sh. Chạy: tools/test-epic-queue.sh
set -uo pipefail
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
cd "$T"; mkdir -p .agents
OPS="$KIT/scripts/room-ops.py"; BOARD=".agents/board.md"
eval "$(sed -n '/^first_eligible()/,/^}/p;/^board_line()/,/^}/p' "$KIT/scripts/manager-loop.sh")"
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }
board() { printf '# Project Board: t\n\n## Checklist & Tasks\n%s\n\n## Activity Log\n' "$1" > "$BOARD"; }
pick() { board_line | sed -nE 's/^- \[ \] `(T[0-9]+)`.*/\1/p'; }
S() { printf '%s (slug: `task-%s-x`)%s\n' "$1" "$2" "${3:-}"; }

PLAN_APPROVAL=auto
board "$(S '- [ ] `T01` [pending] Một' 01)
$(S '- [ ] `T02` [pending] Hai' 02 ' (after: T01) (epic: T01)')"
check "không phụ thuộc: chọn việc đầu tiên"                         '[[ "$(pick)" == T01 ]]'
board "$(S '- [x] `T01` [done] Một' 01)
$(S '- [ ] `T02` [pending] Hai' 02 ' (after: T01) (epic: T01)')"
check "phụ thuộc đã merge (done): được chọn"                         '[[ "$(pick)" == T02 ]]'
board "$(S '- [ ] `T02` [pending] Hai' 02 ' (after: T03)')
$(S '- [ ] `T03` [pending] Ba' 03)"
check "phụ thuộc còn pending: bỏ qua, chọn task mà nó chờ"           '[[ "$(pick)" == T03 ]]'
board "$(S '- [ ] `T01` [needs_info] Một' 01)
$(S '- [ ] `T02` [pending] Hai' 02 ' (after: T01)')
$(S '- [ ] `T03` [pending] Việc khác' 03)"
check "auto: phụ thuộc đang chờ bạn (needs_info) thì task sau bị giữ, việc khác vẫn chạy" '[[ "$(pick)" == T03 ]]'
board "$(S '- [ ] `T01` [BLOCKED] Một' 01)
$(S '- [ ] `T02` [pending] Hai' 02 ' (after: T01)')"
check "phụ thuộc BLOCKED và không còn việc khác: không chọn gì"      '[[ -z "$(pick)" ]]'
board "$(S '- [ ] `T01` [needs_info] Một' 01)
$(S '- [ ] `T02` [pending] Hai' 02 ' (after: T01)')"
PLAN_APPROVAL=ask
check "ask: việc đang chờ bạn đứng đầu hàng như cũ"                  '[[ "$(pick)" == T01 ]]'
PLAN_APPROVAL=auto
board "$(S '- [ ] `T05` [splitting] Việc dài' 05)
$(S '- [ ] `T06` [pending] Việc nhỏ' 06)"
check "[splitting] được chọn như việc mới, theo thứ tự board"        '[[ "$(pick)" == T05 ]]'
board "$(S '- [ ] `T05` [in_progress] Đang code' 05)
$(S '- [ ] `T06` [pending] Việc nhỏ' 06)"
check "việc đang chạy dở vẫn đứng trước việc mới"                    '[[ "$(pick)" == T05 ]]'
board "$(S '- [ ] `T05` [approved] Đã duyệt' 05 ' (after: T04)')
$(S '- [ ] `T06` [pending] Việc nhỏ' 06)"
check "việc bạn đã duyệt không bị kiểm tra lại phụ thuộc"             '[[ "$(pick)" == T05 ]]'
[[ $fail == 0 ]] && echo "OK" || { echo "FAILED"; exit 1; }
