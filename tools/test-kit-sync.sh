#!/usr/bin/env bash
# Hồi quy cho tools/kit-sync.sh (SHIP_COMMAND của room kit-dev): pull về thư mục kit, restart dashboard chỉ khi code phía server đổi.
# Dùng repo git tạm và dashboard.sh giả. Chạy: bash tools/test-kit-sync.sh
set -uo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }
g() { git -c user.email=t@t -c user.name=t "$@"; }

git init -q --bare -b main "$T/remote.git"
g clone -q "$T/remote.git" "$T/kit" 2>/dev/null
mkdir -p "$T/kit/tools" "$T/kit/dashboard/public" "$T/kit/bridge-bot/src"
cp "$SRC/tools/kit-sync.sh" "$T/kit/tools/kit-sync.sh"
cat > "$T/kit/dashboard/dashboard.sh" <<'STUB'
#!/usr/bin/env bash
case "${1:-}" in
  status) if [[ -f "$KT/off" ]]; then echo "Dashboard không chạy."; else echo "✅ Dashboard đang chạy: http://127.0.0.1:4777/"; fi ;;
  stop|start) echo "$1" >> "$KT/calls" ;;
esac
STUB
chmod +x "$T/kit/dashboard/dashboard.sh" "$T/kit/tools/kit-sync.sh"
echo a > "$T/kit/dashboard/server.mjs"; echo a > "$T/kit/dashboard/public/app.js"; echo a > "$T/kit/bridge-bot/src/x.ts"
g -C "$T/kit" add -A; g -C "$T/kit" commit -qm init; g -C "$T/kit" push -q origin HEAD:main 2>/dev/null
g -C "$T/kit" branch -q -u origin/main 2>/dev/null || g -C "$T/kit" branch --set-upstream-to=origin/main main >/dev/null 2>&1
g clone -q "$T/remote.git" "$T/dev" 2>/dev/null
export KT="$T"; : > "$T/calls"
run() { OUT="$(bash "$T/kit/tools/kit-sync.sh" 2>&1)"; RC=$?; }
push_dev() { echo "$2" >> "$T/dev/$1"; g -C "$T/dev" add -A; g -C "$T/dev" commit -qm "change $1"; g -C "$T/dev" push -q origin HEAD:main 2>/dev/null; }

run
check "không có commit mới: báo đã mới nhất, không đụng dashboard" '[[ $RC == 0 ]] && grep -q "đã ở bản mới nhất" <<<"$OUT" && [[ ! -s "$T/calls" ]]'

push_dev dashboard/public/app.js x; run
check "chỉ app.js đổi: pull xong, KHÔNG restart dashboard"        '[[ $RC == 0 ]] && grep -q "→" <<<"$OUT" && ! grep -q "restart dashboard" <<<"$OUT" && [[ ! -s "$T/calls" ]] && grep -q x "$T/kit/dashboard/public/app.js"'

push_dev dashboard/server.mjs x; run
check "server.mjs đổi và dashboard đang chạy: stop rồi start"      '[[ $RC == 0 ]] && grep -q "đã restart dashboard" <<<"$OUT" && [[ "$(paste -sd, "$T/calls")" == "stop,start" ]]'

: > "$T/calls"; touch "$T/off"; push_dev dashboard/server.mjs y; run
check "server.mjs đổi nhưng dashboard đang tắt: chỉ báo, không bật" '[[ $RC == 0 ]] && grep -q "đang tắt" <<<"$OUT" && [[ ! -s "$T/calls" ]]'
rm -f "$T/off"

push_dev bridge-bot/src/x.ts x; run
check "bridge-bot/src đổi: nhắc build lại bridge, không tự restart" '[[ $RC == 0 ]] && grep -q "build và restart bridge" <<<"$OUT"'

echo local > "$T/kit/local.txt"; g -C "$T/kit" add -A; g -C "$T/kit" commit -qm "local only"
push_dev dashboard/public/app.js z; run
check "kit có commit cục bộ chưa push: pull --ff-only lỗi, thoát mã 1, không ép" '[[ $RC == 1 ]] && grep -q "pull --ff-only lỗi" <<<"$OUT" && [[ -f "$T/kit/local.txt" ]]'

[[ $fail == 0 ]] && echo "OK" || { echo "FAILED"; exit 1; }
