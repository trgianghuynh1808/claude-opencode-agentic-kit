#!/usr/bin/env bash
# Hồi quy cho scripts/context-perm.py (CONTEXT_DIRS): quyền đọc repo anh em, chặn sửa, context.md. Chạy: bash tools/test-context-perm.sh
set -uo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }
mkdir -p "$T/ws/proj/.agents" "$T/ws/svc-a" "$T/ws/svc-b"
git -C "$T/ws/svc-a" init -q -b develop; echo '{"description":"Dịch vụ A"}' > "$T/ws/svc-a/package.json"
git -C "$T/ws/svc-a" add -A; git -C "$T/ws/svc-a" -c user.email=t@t -c user.name=t commit -qm first; echo dirty > "$T/ws/svc-a/x"
P="$SRC/scripts/context-perm.py"
cd "$T/ws/proj"
q() { python3 "$P" "$@"; }
j() { python3 -I -c "import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1"; }

echo 'AUTO_MODE="true"' > .agents/room.env
check "không có CONTEXT_DIRS: dev giữ quyền cũ (room.env, tmp), không có edit"  '[[ "$(q perm dev | j "\",\".join(sorted(d))")" == "external_directory,read" ]]'
check "không có CONTEXT_DIRS: gen không tạo context.md, rules rỗng"            'q gen; [[ ! -e .agents/context.md && -z "$(q rules)" ]]'
check "không có CONTEXT_DIRS: merge giữ khóa BASE và chỉ thêm quy tắc đọc .env" '[[ "$(BASE="{\"a\":1,\"read\":{\"*room.env\":\"allow\"}}" q merge dev | j "str(d[\"a\"])+d[\"read\"][\"*.env\"]+d[\"read\"][\"*.env.example\"]+list(d[\"read\"])[-1]")" == "1denyallow*room.env" ]]'
check "đọc .env: bí mật bị deny (không phải ask), file mẫu allow, room.env là quy tắc cuối" '[[ "$(q perm ro | j "d[\"read\"][\"*.env.*\"]+d[\"read\"][\"*.example\"]+list(d[\"read\"]).__getitem__(-1)")" == "denyallow*room.env" ]]'

printf 'CONTEXT_DIRS="%s|Mô tả tay\n%s\n%s\n"\n' "$T/ws/svc-a" "$T/ws/svc-b" "$T/ws/khong-co" >> .agents/room.env
check "dev: cho đọc cả hai thư mục, bỏ thư mục không tồn tại"                  '[[ "$(q perm dev | j "len([k for k in d[\"external_directory\"] if \"/ws/\" in k])")" == "2" ]]'
check "dev: chặn công cụ sửa file ở thư mục context (đường dẫn tuyệt đối và tương đối)" '[[ "$(q perm dev | j "d[\"edit\"][\"../svc-a/*\"]+d[\"edit\"][\"$T/ws/svc-a/*\"]+d[\"edit\"][\"*\"]")" == "denydenyallow" ]]'
check "dev: chặn đọc .secrets"                                                 '[[ "$(q perm dev | j "d[\"read\"][\"*.secrets/*\"]")" == "deny" ]]'
check "ro: vẫn deny edit và bash, có quyền đọc thư mục context"               '[[ "$(q perm ro | j "d[\"edit\"]+d[\"bash\"]+str(len(d[\"external_directory\"]))")" == "denydeny2" ]]'
check "merge: giữ khóa của BASE (kit-dir) và thêm khóa context"                'out="$(BASE="{\"external_directory\":{\"/kit/*\":\"allow\"},\"edit\":\"deny\"}" q merge ro)"; [[ "$(j "sorted(d[\"external_directory\"])" <<<"$out")" == *"/kit/*"* && "$(j "sorted(d[\"external_directory\"])" <<<"$out")" == *"svc-a"* ]]'
q gen
check "context.md: có đường dẫn, nhánh develop, 1 file đang sửa dở, mô tả tay" 'grep -q "svc-a" .agents/context.md && grep -q develop .agents/context.md && grep -q "1 file đang sửa dở" .agents/context.md && grep -q "Mô tả tay" .agents/context.md'
check "context.md: thư mục không phải git được ghi rõ"                         'grep -q "không phải git" .agents/context.md'
check "rules nhắc chỉ đọc và context.md"                                       'q rules | grep -q "CHỈ ĐỌC" && q rules | grep -q "context.md"'
sed -i '/^CONTEXT_DIRS=/,$d' .agents/room.env; q gen
check "bỏ CONTEXT_DIRS: gen xoá context.md do chính nó sinh"                   '[[ ! -e .agents/context.md ]]'

[[ $fail == 0 ]] && echo "OK" || { echo "FAILED"; exit 1; }
