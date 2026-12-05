#!/usr/bin/env bash
# Chạy sau mỗi lần /ship của room kit-dev (đặt trong room.env: SHIP_COMMAND="bash <thư-mục-kit>/tools/kit-sync.sh").
# Việc làm: kéo commit vừa ship về thư mục kit này (git pull --ff-only), rồi restart dashboard NẾU phần phía server đổi
# (dashboard/*.mjs, dashboard/*.py; app.js và style.css được đọc lại từ đĩa nên không cần). Phần bridge-bot đổi thì chỉ nhắc, không tự restart.
# Lỗi pull thì dừng ngay và in lý do; không bao giờ ép (không reset, không stash).
set -euo pipefail

main() {   # bọc trong hàm: git pull có thể thay chính file này, bash không được đọc tiếp từ file đã đổi
  local KIT; KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  [[ -d "$KIT/.git" ]] || { echo "kit-sync: $KIT không phải repo git"; return 1; }
  local before after changed
  before="$(git -C "$KIT" rev-parse HEAD)"
  git -C "$KIT" pull --ff-only -q || { echo "kit-sync: git pull --ff-only lỗi ở $KIT (có commit cục bộ chưa push hoặc file đang sửa?)"; return 1; }
  after="$(git -C "$KIT" rev-parse HEAD)"
  if [[ "$before" == "$after" ]]; then echo "kit-sync: thư mục kit đã ở bản mới nhất ($(git -C "$KIT" rev-parse --short HEAD))"; return 0; fi
  echo "kit-sync: kit $(git -C "$KIT" rev-parse --short "$before") → $(git -C "$KIT" rev-parse --short "$after")"
  changed="$(git -C "$KIT" diff --name-only "$before" "$after")"

  if grep -qE '^dashboard/[^/]+\.(mjs|py)$' <<<"$changed"; then
    local nodebin="${KIT_NODE_BIN:-$HOME/.nvm/versions/node/v20.19.5/bin}"
    [[ -d "$nodebin" ]] && export PATH="$nodebin:$PATH"
    if "$KIT/dashboard/dashboard.sh" status 2>/dev/null | grep -q "đang chạy"; then
      env -u ANTHROPIC_API_KEY "$KIT/dashboard/dashboard.sh" stop >/dev/null 2>&1 || true
      env -u ANTHROPIC_API_KEY "$KIT/dashboard/dashboard.sh" start >/dev/null 2>&1 \
        && echo "kit-sync: đã restart dashboard (code phía server đổi)" || echo "kit-sync: restart dashboard lỗi, chạy tay: dashboard/dashboard.sh start"
    else
      echo "kit-sync: code dashboard phía server đổi nhưng dashboard đang tắt, lần bật sau sẽ nạp bản mới"
    fi
  fi
  if grep -q '^bridge-bot/src/' <<<"$changed"; then
    echo "kit-sync: bridge-bot/src đổi, cần build và restart bridge: bridge-bot/bridge.sh stop && bridge-bot/bridge.sh start"
  fi
  return 0
}

main "$@"
exit $?
