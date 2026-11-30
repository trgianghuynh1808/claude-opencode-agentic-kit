#!/usr/bin/env bash
# Hồi quy: battery-warn.sh chỉ báo khi AUTO_MODE bật, máy dùng pin, pin <= ngưỡng; và chỉ một tin mỗi 30 phút.
# Dùng pmset giả và room-ops.py giả ghi lại tin. Chạy: tools/test-battery-warn.sh
set -uo pipefail
KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/proj/.agents/bin"
cat > "$T/bin/pmset" <<'STUB'
#!/usr/bin/env bash
printf "Now drawing from '%s'\n -InternalBattery-0 (id=1)\t%s%%; discharging; 3:00 remaining present: true\n" "$(cat "$KT/src")" "$(cat "$KT/pct")"
STUB
chmod +x "$T/bin/pmset"
cat > "$T/proj/.agents/bin/room-ops.py" <<'STUB'
import os, sys
open(os.environ["KT"] + "/said.txt", "a").write(" ".join(sys.argv[1:]) + "\n")
STUB
export KT="$T" PATH="$T/bin:$PATH"
cd "$T/proj"
setenv() { printf 'AUTO_MODE="%s"\n%s' "$1" "${2:-}" > .agents/room.env; }
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }
n() { [[ -f "$KT/said.txt" ]] && wc -l < "$KT/said.txt" | tr -d ' ' || echo 0; }

echo "Battery Power" > "$T/src"; echo 20 > "$T/pct"
setenv true
bash "$KIT/scripts/battery-warn.sh"
check "pin 20% dùng pin: báo một tin (vai manager, có số %)"   '[[ "$(n)" == 1 ]] && grep -q "^say manager.*20%" "$KT/said.txt"'
bash "$KIT/scripts/battery-warn.sh"
check "gọi lại ngay: không báo thêm (giới hạn 30 phút)"        '[[ "$(n)" == 1 ]]'
rm -f .agents/battery.warned
echo "AC Power" > "$T/src"; bash "$KIT/scripts/battery-warn.sh"
check "đang cắm sạc: không báo"                                 '[[ "$(n)" == 1 ]]'
echo "Battery Power" > "$T/src"; echo 80 > "$T/pct"; bash "$KIT/scripts/battery-warn.sh"
check "pin 80% (trên ngưỡng 40): không báo"                     '[[ "$(n)" == 1 ]]'
echo 20 > "$T/pct"; setenv false; bash "$KIT/scripts/battery-warn.sh"
check "AUTO_MODE tắt: không báo"                                '[[ "$(n)" == 1 ]]'
setenv true 'BATTERY_WARN="0"
'; bash "$KIT/scripts/battery-warn.sh"
check "BATTERY_WARN=0: tắt hẳn"                                 '[[ "$(n)" == 1 ]]'
setenv true 'BATTERY_WARN="10"
'; bash "$KIT/scripts/battery-warn.sh"
check "ngưỡng 10% và pin 20%: không báo"                        '[[ "$(n)" == 1 ]]'
[[ $fail == 0 ]] && echo "OK" || { echo "FAILED"; exit 1; }
