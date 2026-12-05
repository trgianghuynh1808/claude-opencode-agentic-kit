#!/usr/bin/env bash
# Phương thức từng vai (Claude Code hay OpenCode) của daemon: chạy hàm run_claude THẬT với `claude` và `opencode` giả.
# Phủ: vai nào đi đường nào, model theo vai, prompt dẫn nhập, quyền chỉ đọc, ngày hết hạn, rơi về Claude khi lỗi/quá hạn.
#   tools/test-agent-engines.sh
set -uo pipefail
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$KIT/scripts/manager-loop.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/proj/.agents/logs"
cat > "$T/bin/claude" <<'STUB'
#!/usr/bin/env bash
# claude giả: ghi đối số, trả một JSON kết quả
echo "claude|$*" | cut -c1-400 >> "$KT/calls"
python3 -c 'import json; print(json.dumps({"type":"result","subtype":"success","is_error":False,"result":"CLAUDE_OK","num_turns":2,"total_cost_usd":0.01,"usage":{}}))'
STUB
cat > "$T/bin/opencode" <<'STUB'
#!/usr/bin/env bash
# opencode giả: ghi đối số và biến quyền; STUB_FAIL=1 thì lỗi, STUB_SLEEP=n thì im lặng n giây
echo "opencode|$*|perm=${OPENCODE_PERMISSION:-}" | cut -c1-600 >> "$KT/calls"
[[ -n "${STUB_SLEEP:-}" ]] && sleep "$STUB_SLEEP"
[[ -n "${STUB_FAIL:-}" ]] && { echo '{"type":"error","error":{"name":"ProviderAuthError"}}'; exit 1; }
echo '{"type":"step_start","part":{"type":"step-start"}}'
echo '{"type":"text","part":{"type":"text","text":"OPENCODE_OK"}}'
echo '{"type":"step_finish","part":{"tokens":{"input":10,"output":5,"cache":{"read":0,"write":0}},"cost":0}}'
STUB
chmod +x "$T/bin/claude" "$T/bin/opencode"
export KT="$T" PATH="$T/bin:$PATH"
cd "$T/proj"
AG=.agents; LOGDIR="$AG/logs"; ACTIVITY="$LOGDIR/activity.log"; OPS="$KIT/scripts/room-ops.py"
CLAUDE_FLAGS="--dangerously-skip-permissions"; MODEL_TECHLEAD=sonnet; MODEL_MANAGER=haiku; MAX_TURNS_TECHLEAD=20; MAX_TURNS_MANAGER=5; PROGRESS_PID=""; CUR_SLUG=""
# Trích nguyên hàm thật từ manager-loop.sh (có hàm một dòng như c_role, có hàm nhiều dòng)
extract() { awk -v fn="$1" '$0 ~ ("^" fn "[(][)] [{]") { print; if ($0 ~ /[}][[:space:]]*$/) exit; inside=1; next } inside { print; if ($0 ~ /^[}]/) exit }' "$SRC"; }
for fn in c_role log role_key with_timeout engines_expired run_claude wf_file; do eval "$(extract "$fn")"; done
say_user() { printf '%s\n' "$1" >> "$KT/said"; }
report_progress() { :; }
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }
reset() { : > "$KT/calls"; : > "$KT/said"; rm -rf "$AG/notices"; unset PLAN_ENGINE PLAN_MODEL FINISH_ENGINE FINISH_MODEL ASK_ENGINE ASK_MODEL MANAGER_ENGINE MANAGER_MODEL \
  PLAN_CLAUDE_MODEL FINISH_CLAUDE_MODEL ASK_CLAUDE_MODEL MANAGER_CLAUDE_MODEL ENGINES_UNTIL ENGINE_FALLBACK FINISH_TIMEOUT PLAN_TIMEOUT STUB_FAIL STUB_SLEEP RC_TOOLS; }
calls() { cat "$KT/calls"; }
n_calls() { grep -c "^$1|" "$KT/calls" 2>/dev/null || true; }
run() { LAST=""; run_claude "$@" >/dev/null 2>&1; LAST="$LAST_TEXT"; }

echo "mặc định: mọi vai là Claude Code"
reset
run_claude techlead "lập plan" "T01 lên plan" >/dev/null 2>&1; run_claude techlead "xong" "T01 verify, review, merge" >/dev/null 2>&1
check "không đặt gì: lên plan và verify đều gọi claude, model theo MODEL_TECHLEAD"   '[[ "$(n_calls claude)" == 2 && "$(n_calls opencode)" == 0 ]] && grep -q "claude|.*--model sonnet" "$KT/calls"'

echo "từng vai sang OpenCode"
reset; PLAN_ENGINE=opencode; PLAN_MODEL=openai/gpt-plan
run_claude techlead "lập plan" "T01 lên plan" >/dev/null 2>&1
check "PLAN: chưa có .agents/WORKFLOW.md (room cũ) thì prompt trỏ tới CLAUDE.md" 'calls | grep -q "đọc CLAUDE.md (mục"'
mkdir -p "$AG"; : > "$AG/WORKFLOW.md"; reset; PLAN_ENGINE=opencode; PLAN_MODEL=openai/gpt-plan
run_claude techlead "lập plan" "T01 lên plan" >/dev/null 2>&1
check "PLAN: có .agents/WORKFLOW.md thì prompt trỏ tới file đó, không phải CLAUDE.md" 'calls | grep -q "đọc .agents/WORKFLOW.md (mục" && ! calls | grep -q "đọc CLAUDE.md (mục"'
rm -f "$AG/WORKFLOW.md"; reset; PLAN_ENGINE=opencode; PLAN_MODEL=openai/gpt-plan; run_claude techlead "lập plan" "T01 lên plan" >/dev/null 2>&1
check "PLAN: lên plan chạy opencode với đúng model, không gọi claude"             '[[ "$(n_calls opencode)" == 1 && "$(n_calls claude)" == 0 ]] && grep -q "opencode|run --model openai/gpt-plan --format json Trước tiên đọc CLAUDE.md.*luật lên plan" "$KT/calls"'
check "kết quả được ghi vào usage.log với engine opencode và đúng model"         'grep -q "\"engine\": \"opencode\"" "$LOGDIR/usage.log" && grep -q "openai/gpt-plan" "$LOGDIR/usage.log"'
run_claude techlead "xong" "T01 verify, review, merge" >/dev/null 2>&1
check "PLAN không kéo verify theo: verify vẫn là Claude"                          '[[ "$(n_calls claude)" == 1 ]]'
run_claude techlead "tách" "T02 tách task" >/dev/null 2>&1
check "tách việc đi cùng công tắc PLAN"                                           '[[ "$(n_calls opencode)" == 2 ]]'

reset; FINISH_ENGINE=opencode; FINISH_MODEL=openai/gpt-fin
run_claude techlead "verify đi" "T01 verify, review, merge" >/dev/null 2>&1
check "FINISH: verify, review, merge chạy opencode, prompt dẫn nhập nhắc luật verify/merge" '[[ "$(n_calls opencode)" == 1 ]] && grep -q "opencode|run --model openai/gpt-fin .*luật verify, review và merge" "$KT/calls"'
check "FINISH không bị chặn quyền ghi/chạy lệnh (cần merge, test), chỉ thêm quyền đọc room.env"                '! grep -q "\"edit\":\"deny\"" "$KT/calls" && grep -q "perm={\"read\":{\"\*room.env\":\"allow\"}}" "$KT/calls"'
run_claude techlead "lập plan" "T01 lên plan" >/dev/null 2>&1
check "FINISH không kéo plan theo: plan vẫn là Claude"                            '[[ "$(n_calls claude)" == 1 ]]'

reset; ASK_ENGINE=opencode; ASK_MODEL=openai/gpt-ask; RC_TOOLS="Read,Grep,Glob"
run_claude techlead "câu hỏi" "plan: tìm hiểu" >/dev/null 2>&1
check "ASK: hỏi đáp /plan chạy opencode"                                           '[[ "$(n_calls opencode)" == 1 && "$(n_calls claude)" == 0 ]]'
check "ASK vẫn CHỈ ĐỌC: quyền edit và bash bị tắt, không có prompt luật lên plan"    'grep -q "perm={\"edit\":\"deny\",\"bash\":\"deny\",\"read\":{\"\*room.env\":\"allow\"}}" "$KT/calls" && ! grep -q "luật lên plan" "$KT/calls"'
echo "$T" > "$AG/kit-dir"   # .agents/kit-dir exists: the read-only roles may also read the kit folder, nothing else outside the project
reset; ASK_ENGINE=opencode; ASK_MODEL=openai/gpt-ask; RC_TOOLS="Read,Grep,Glob"
run_claude techlead "câu hỏi" "plan: tìm hiểu" >/dev/null 2>&1
check "ASK có kit-dir: đọc được thư mục kit, vẫn không sửa/chạy lệnh"               'grep -q "\"edit\": \"deny\", \"bash\": \"deny\"" "$KT/calls" && grep -q "external_directory.*$T/\*" "$KT/calls"'
rm -f "$AG/kit-dir"

reset; MANAGER_ENGINE=opencode; MANAGER_MODEL=openai/gpt-mgr; RC_TOOLS=""
run_claude manager "tổng hợp" "plan: tổng hợp" >/dev/null 2>&1
check "MANAGER: lượt AI của Manager chạy opencode, chỉ đọc, không prompt dẫn nhập"  '[[ "$(n_calls opencode)" == 1 ]] && grep -q "perm={\"edit\":\"deny\"" "$KT/calls" && ! grep -q "CLAUDE.md" "$KT/calls"'

echo "model Claude theo vai"
reset; PLAN_CLAUDE_MODEL=opus
run_claude techlead "lập plan" "T01 lên plan" >/dev/null 2>&1; run_claude techlead "verify" "T01 verify, review, merge" >/dev/null 2>&1
check "PLAN_CLAUDE_MODEL ghi đè model của riêng vai plan, verify vẫn theo MODEL_TECHLEAD" 'grep -q "T01 lên plan\|--model opus" "$KT/calls" && grep -c -- "--model opus" "$KT/calls" | grep -q "^1$" && grep -q -- "--model sonnet" "$KT/calls"'
reset; MANAGER_CLAUDE_MODEL=sonnet
run_claude manager "hỏi" "chat" >/dev/null 2>&1
check "MANAGER_CLAUDE_MODEL ghi đè MODEL_MANAGER"                                  'grep -q -- "--model sonnet" "$KT/calls" && ! grep -q -- "--model haiku" "$KT/calls"'

echo "cấu hình chưa đủ"
reset; PLAN_ENGINE=opencode; PLAN_MODEL=""
run_claude techlead "lập plan" "T01 lên plan" >/dev/null 2>&1
check "engine opencode mà chưa chọn model: dùng Claude, không gọi opencode"        '[[ "$(n_calls claude)" == 1 && "$(n_calls opencode)" == 0 ]]'

echo "ngày hết hạn (gói OpenAI một tháng)"
reset; PLAN_ENGINE=opencode; PLAN_MODEL=openai/x; FINISH_ENGINE=opencode; FINISH_MODEL=openai/y; ENGINES_UNTIL="$(date -v+3d +%F 2>/dev/null || date -d '+3 days' +%F)"
run_claude techlead "p" "T01 lên plan" >/dev/null 2>&1
check "chưa tới ngày hết hạn: vẫn dùng OpenCode, không có thông báo hết hạn"        '[[ "$(n_calls opencode)" == 1 ]] && ! grep -q "hết hạn" "$KT/said"'
reset; PLAN_ENGINE=opencode; PLAN_MODEL=openai/x; FINISH_ENGINE=opencode; FINISH_MODEL=openai/y; ENGINES_UNTIL="2020-01-01"
run_claude techlead "p" "T01 lên plan" >/dev/null 2>&1; run_claude techlead "v" "T01 verify, review, merge" >/dev/null 2>&1
check "qua ngày hết hạn: cả plan lẫn verify quay về Claude Code"                   '[[ "$(n_calls claude)" == 2 && "$(n_calls opencode)" == 0 ]]'
check "người dùng được báo đúng một lần, kèm ngày"                                 '[[ "$(grep -c "2020-01-01" "$KT/said")" == 1 ]] && grep -q "Claude Code" "$KT/said"'
check "ngày hết hạn trống: không giới hạn"                                         'ENGINES_UNTIL=""; ! engines_expired'

echo "OpenCode lỗi hoặc quá hạn"
reset; PLAN_ENGINE=opencode; PLAN_MODEL=openai/x; export STUB_FAIL=1
run_claude techlead "p" "T01 lên plan" >/dev/null 2>&1
check "OpenCode lỗi: thử opencode một lần rồi rơi về Claude, có ghi log"            '[[ "$(n_calls opencode)" == 1 && "$(n_calls claude)" == 1 ]] && grep -q "Rơi về Claude" "$LOGDIR/activity.log"'
reset; PLAN_ENGINE=opencode; PLAN_MODEL=openai/x; ENGINE_FALLBACK=none; export STUB_FAIL=1
run_claude techlead "p" "T01 lên plan" >/dev/null 2>&1
check "ENGINE_FALLBACK=none: OpenCode lỗi thì không gọi claude, có ghi log"          '[[ "$(n_calls opencode)" == 1 && "$(n_calls claude)" == 0 ]] && grep -q "ENGINE_FALLBACK=none" "$LOGDIR/activity.log"'
reset; FINISH_ENGINE=opencode; FINISH_MODEL=openai/y; FINISH_TIMEOUT=1; export STUB_SLEEP=4
s0=$SECONDS; run_claude techlead "v" "T01 verify, review, merge" >/dev/null 2>&1
check "quá FINISH_TIMEOUT: dừng sớm (stub giữ ống mở 4 giây qua tiến trình con `sleep`) rồi rơi về Claude" '(( SECONDS - s0 < 4 )) && [[ "$(n_calls claude)" == 1 ]]'
reset; PLAN_ENGINE=opencode; PLAN_MODEL=openai/x; export STUB_SLEEP=2
run_claude techlead "p" "T01 lên plan" >/dev/null 2>&1
check "verify có timeout dài riêng (3600) còn plan 600: plan 2 giây không bị dừng"     '[[ "$(n_calls claude)" == 0 && "$(n_calls opencode)" == 1 ]]'
[[ $fail == 0 ]] && echo "OK" || { echo "FAILED"; echo "--- calls:"; cat "$KT/calls"; exit 1; }
