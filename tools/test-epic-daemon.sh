#!/usr/bin/env bash
# Hồi quy end-to-end của daemon cho việc dài: `/task` dài (AUTO_SPLIT=smart) → [splitting] → Tech Lead (claude giả) trả JSON →
# board có các task nối nhau (after/epic) + file epic; trả lời hỏng → giữ lại MỘT task. Không bật phòng thật.
#   tools/test-epic-daemon.sh
set -uo pipefail
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"; [[ -n "${DPID:-}" ]] && kill "$DPID" 2>/dev/null' EXIT
mkdir -p "$T/bin"
cat > "$T/bin/claude" <<'STUB'
#!/usr/bin/env bash
n=$(( $(cat "$KT/count" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$KT/count"
printf '%s' "$2" > "$KT/prompt-$n.txt"
if [[ "$2" == *"TÁCH nó thành"* || "$2" == *"TÁCH nó"* || "$2" == *"Việc của bạn: TÁCH"* ]]; then
  if [[ -f "$KT/fail-split" ]]; then result="xin lỗi, mình không tách được"
  else result='Đã đọc repo.
```json
{"shared": "Vườn 6 ô. Ô: trống, đã gieo, chín.", "tasks": [
 {"title": "Mô hình dữ liệu vườn và luật gieo trồng", "detail": "shared/src/farm.ts", "after": []},
 {"title": "Giao diện vườn ở client", "detail": "FarmView dùng FarmSave", "after": [1]},
 {"title": "Test e2e cho vườn", "detail": "đọc Selectors", "after": [1, 2]}]}
```'
  fi
else result="ok"; fi
python3 -c 'import json,sys; print(json.dumps({"type":"result","subtype":"success","is_error":False,"result":sys.argv[1],"num_turns":2,"total_cost_usd":0.01,"usage":{}}))' "$result"
STUB
chmod +x "$T/bin/claude"
export KT="$T" PATH="$T/bin:$PATH" AGENT_ROOMS_FILE="$T/rooms.json"

P="$T/proj"; mkdir -p "$P"; git -C "$P" init -q -b main; git -C "$P" config user.email t@t; git -C "$P" config user.name t
echo a > "$P/a"; git -C "$P" add -A; git -C "$P" commit -qm init
"$KIT/install.sh" "$P" >/dev/null 2>&1; (cd "$P" && scripts/agent-room.sh init --topic 5 --port 4000 >/dev/null); git -C "$P" add -A; git -C "$P" commit -qm kit
cd "$P"
printf 'AUTO_SPLIT="smart"\nSPLIT_MIN_CHARS="100"\n' >> .agents/room.env

fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }
texts() { find .agents/outbox -maxdepth 1 -name '*.json' | sort | while read -r f; do python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print("["+d["from"]+"] "+d["text"])' "$f"; done; }
wait_for() { local i; for i in $(seq 1 "${2:-60}"); do eval "$1" && return 0; sleep 0.5; done; return 1; }
LONG="Tôi muốn làm game nông trại, kế bên hồ câu cá có vườn rau, người chơi mua hạt giống, gieo, tưới, thu hoạch và bán lại ở cửa hàng"
POLL=1 scripts/manager-loop.sh >/dev/null 2>&1 & DPID=$!

echo "trả lời hỏng:"
touch "$KT/fail-split"
printf '{"command":"/task","args":"%s"}' "$LONG" > .agents/inbox/a1.json
wait_for 'grep -q "T01. \[pending\]" .agents/board.md' 80
check "việc dài vào [splitting] rồi bị giữ lại thành MỘT task [pending]" 'grep -q "T01. \[pending\] Tôi muốn làm game nông trại" .agents/board.md'
check "Tech Lead được hỏi bằng prompt tách, có yêu cầu gốc"            'grep -q "Tôi muốn làm game nông trại" "$KT/prompt-1.txt" && grep -q "TÁCH" "$KT/prompt-1.txt"'
OUT="$(texts)"
check "người dùng được báo là chưa tách được"                         'grep -q "chưa tách được \*\*T01\*\*" <<<"$OUT"'
check "không có file epic"                                           '[[ ! -f .agents/epics/T01.md ]]'

sed -i.bak 's/^- \[ \] `T01` \[pending\]/- [x] `T01` [cancelled]/' .agents/board.md; rm -f .agents/board.md.bak
rm -f "$KT/fail-split"; find .agents/outbox -maxdepth 1 -name '*.json' -delete

echo "tách thành công:"
printf '{"command":"/task","args":"%s"}' "$LONG" > .agents/inbox/a2.json
wait_for 'grep -q "(epic: T02)" .agents/board.md' 80
B="$(cat .agents/board.md)"
check "T02 thành 3 task nối nhau, cùng epic T02"                      '[[ "$(grep -c "(epic: T02)" <<<"$B")" == 3 ]]'
check "task 2 sau task 1, task 3 sau cả hai"                          'grep -qE "T03. \[pending\] Giao diện vườn.*\(after: T02\) \(epic: T02\)" <<<"$B" && grep -qE "T04. \[pending\] Test e2e.*\(after: T02, T03\) \(epic: T02\)" <<<"$B"'
check "task đầu giữ mã T02, không phụ thuộc"                          'grep -qE "T02. \[pending\] Mô hình dữ liệu vườn.*\(slug: .task-02-.*\) \(epic: T02\)$" <<<"$B" && ! grep -q "T02.*(after:" <<<"$B"'
check "file epic có yêu cầu gốc, phần chung và từng task"             'grep -q "Tôi muốn làm game nông trại" .agents/epics/T02.md && grep -q "Vườn 6 ô" .agents/epics/T02.md && grep -q "### T04 ·" .agents/epics/T02.md'
OUT="$(texts)"
check "người dùng nhận thẻ tách việc"                                'grep -q "tách \*\*T02\*\* thành \*\*3 việc\*\*" <<<"$OUT"'
check "usage.log ghi lượt \"T02 tách task\""                           'grep -q "T02 tách task" .agents/logs/usage.log'
check "board không còn trạng thái splitting"                          '! grep -q "\[splitting\]" .agents/board.md'
kill "$DPID" 2>/dev/null; DPID=""
[[ $fail == 0 ]] && echo "OK" || { echo "FAILED"; tail -5 .agents/logs/activity.log 2>/dev/null; exit 1; }
