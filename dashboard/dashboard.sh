#!/usr/bin/env bash
# Quản lý dashboard chạy ngầm trong tmux (session agent-dashboard). Chạy ở đâu cũng được.
#
#   dashboard/dashboard.sh start     bật dashboard nếu chưa chạy
#   dashboard/dashboard.sh stop      tắt
#   dashboard/dashboard.sh status    đang chạy hay không
#   dashboard/dashboard.sh url       in địa chỉ kèm token
#   dashboard/dashboard.sh open      mở trình duyệt (đúng địa chỉ kèm token)
#   dashboard/dashboard.sh logs      xem log (tmux attach, Ctrl+B rồi D để thoát)
#
# Biến: DASH_PORT (mặc định 4777). Chỉ nghe ở 127.0.0.1.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NAME="agent-dashboard"
PORT="${DASH_PORT:-4777}"
die() { echo "⛔ $*" >&2; exit 1; }
command -v node >/dev/null 2>&1 || die "Cần node (>= 18)."
command -v tmux >/dev/null 2>&1 || die "Cần tmux."
running() { tmux has-session -t "$NAME" 2>/dev/null && [[ "$(tmux list-panes -t "$NAME" -F '#{pane_dead}' 2>/dev/null | head -1)" == "0" ]]; }
token() { [[ -f "$DIR/.token" ]] || { node -e 'require("fs").writeFileSync(process.argv[1], require("crypto").randomBytes(24).toString("hex")+"\n",{mode:0o600})' "$DIR/.token"; }; tr -d '\n' < "$DIR/.token"; }
url() { echo "http://127.0.0.1:$PORT/?token=$(token)"; }

case "${1:-status}" in
  start)
    if running; then echo "✅ Dashboard đã chạy."; echo "   $(url)"; exit 0; fi
    tmux kill-session -t "$NAME" 2>/dev/null || true
    tmux new-session -d -s "$NAME" -c "$DIR" "DASH_PORT=$PORT node server.mjs" \; set-option -t "$NAME" remain-on-exit on
    for _ in $(seq 1 20); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.25; done
    running && echo "✅ Dashboard đã chạy (tmux: $NAME)." || die "Dashboard không lên được. Xem: $0 logs"
    echo "   $(url)" ;;
  stop)
    if running; then tmux kill-session -t "$NAME"; echo "🛑 Đã tắt dashboard."; else tmux kill-session -t "$NAME" 2>/dev/null || true; echo "Dashboard không chạy."; fi ;;
  status)
    if running; then echo "✅ Dashboard đang chạy: http://127.0.0.1:$PORT/ (mở bằng: $0 open)"; else echo "Dashboard không chạy. Bật: $0 start"; fi ;;
  url)  url ;;
  open)
    running || "$0" start >/dev/null
    u="$(url)"; if command -v open >/dev/null 2>&1; then open "$u"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$u"; else echo "$u"; fi ;;
  logs) tmux attach -t "$NAME" ;;
  *) die "Dùng: $0 start|stop|status|url|open|logs" ;;
esac
