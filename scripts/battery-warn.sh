#!/usr/bin/env bash
# Báo Telegram (vai Manager) khi máy đang chạy bằng PIN và pin thấp, vì laptop ngủ/cạn pin sẽ đóng băng cả phòng
# (từng có một bước "lâu 10 tiếng" chỉ vì máy ngủ qua đêm lúc dùng pin).
# Gọi từ run-task.sh và manager-loop.sh (mỗi ~60 giây), tự giới hạn: một tin mỗi 30 phút.
# room.env:  BATTERY_WARN="40"  (ngưỡng %, 0 = tắt)
# Chạy ở thư mục gốc project. Không có pmset (Linux) hoặc không phải phòng thì thoát im lặng.
AG=".agents"
[[ -f "$AG/room.env" ]] || exit 0
command -v pmset >/dev/null 2>&1 || exit 0
[[ "$(grep -E '^AUTO_MODE=' "$AG/room.env" | tail -1 | cut -d'"' -f2)" == true ]] || exit 0
limit="$(grep -E '^BATTERY_WARN=' "$AG/room.env" | tail -1 | cut -d'"' -f2)"; limit="${limit:-40}"
[[ "$limit" =~ ^[0-9]+$ ]] && (( limit > 0 )) || exit 0

batt="$(pmset -g batt 2>/dev/null)"
grep -q "Battery Power" <<<"$batt" || exit 0          # đang cắm sạc (AC Power) thì không báo
pct="$(grep -oE '[0-9]+%' <<<"$batt" | head -1 | tr -d '%')"
[[ -n "$pct" ]] && (( pct <= limit )) || exit 0

stamp="$AG/battery.warned"
now="$(date +%s)"
last="$(stat -c %Y "$stamp" 2>/dev/null || stat -f %m "$stamp" 2>/dev/null || echo 0)"
(( now - last >= 1800 )) || exit 0
touch "$stamp"

ops="$AG/bin/room-ops.py"; [[ -f "$ops" ]] || ops="scripts/room-ops.py"
[[ -f "$ops" ]] || exit 0
python3 "$ops" say manager "🔋 Máy đang chạy bằng **pin ${pct}%** (không cắm sạc). Bạn cắm sạc giúp mình nhé: pin cạn hoặc máy ngủ thì cả phòng đứng giữa chừng, có khi hàng giờ." >/dev/null 2>&1 || true
exit 0
