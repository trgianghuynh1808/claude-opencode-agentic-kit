#!/usr/bin/env bash
# Hồi quy: luật làm việc của kit nằm ở .agents/WORKFLOW.md, nên project có CLAUDE.md riêng vẫn có đủ luật. Chạy: bash tools/test-workflow-file.sh
set -uo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail=0
check() { if eval "$2"; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }
mk() { git init -q -b main "$T/$1"; git -C "$T/$1" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init; }

mk own; printf '# CLAUDE.md — workspace riêng\n\nBản đồ của project.\n' > "$T/own/CLAUDE.md"; cp "$T/own/CLAUDE.md" "$T/own.claude.orig"
bash "$SRC/install.sh" "$T/own" >/dev/null 2>&1
check "project có CLAUDE.md riêng: giữ nguyên, không ghi đè"        'cmp -s "$T/own/CLAUDE.md" "$T/own.claude.orig"'
check "có .agents/WORKFLOW.md với đủ luật Autopilot và AUTO_MODE"    'grep -q "^### Autopilot" "$T/own/.agents/WORKFLOW.md" && grep -q "^## AUTO_MODE" "$T/own/.agents/WORKFLOW.md"'
check "WORKFLOW.md không còn dòng import @AGENTS.md"                 '! grep -q "^@AGENTS.md" "$T/own/.agents/WORKFLOW.md"'
check "AGENTS.md mới trỏ sang CLAUDE.md có sẵn và WORKFLOW.md"       'grep -q "ĐỌC NÓ TRƯỚC" "$T/own/AGENTS.md" && grep -q ".agents/WORKFLOW.md" "$T/own/AGENTS.md" && [[ "$(head -1 "$T/own/AGENTS.md")" == "# AGENTS.md" ]]'
check "patch-claude: CLAUDE.md riêng của project được bỏ qua, không bị nối thêm mục AUTO_MODE" '[[ "$(python3 "$SRC/tools/kit-lib.py" patch-claude "$T/own")" == skipped ]] && cmp -s "$T/own/CLAUDE.md" "$T/own.claude.orig"'
bash "$SRC/install.sh" "$T/own" >/dev/null 2>&1
check "cài lại: không nhân đôi ghi chú trong AGENTS.md"              '[[ "$(grep -c "ĐỌC NÓ TRƯỚC" "$T/own/AGENTS.md")" == 1 ]]'

mk excl; printf '.agents/\nAGENTS.md\nscripts/\n' > "$T/excl/.git/info/exclude"; bash "$SRC/install.sh" "$T/excl" >/dev/null 2>&1
check "mục đã bị ignore qua .git/info/exclude: install không thêm gì vào .gitignore" '[[ ! -s "$T/excl/.gitignore" ]] || ! grep -q "^.agents/board.md" "$T/excl/.gitignore"'

mk fresh; bash "$SRC/install.sh" "$T/fresh" >/dev/null 2>&1
check "patch-claude: CLAUDE.md dẫn xuất từ template vẫn được cập nhật bình thường" '[[ "$(python3 "$SRC/tools/kit-lib.py" patch-claude "$T/fresh")" != skipped ]]'
check "project mới: CLAUDE.md là bản mẫu, AGENTS.md không có ghi chú trỏ" 'cmp -s "$T/fresh/CLAUDE.md" "$SRC/template/CLAUDE.md" && ! grep -q "ĐỌC NÓ TRƯỚC" "$T/fresh/AGENTS.md"'
check "project mới vẫn có WORKFLOW.md"                               '[[ -s "$T/fresh/.agents/WORKFLOW.md" ]]'

check "daemon: Planner/Tech Lead đọc WORKFLOW.md nếu có, không thì CLAUDE.md" 'grep -q "^wf_file() { \[\[ -f \"\$AG/WORKFLOW.md\" \]\]" "$SRC/scripts/manager-loop.sh" && [[ "$(grep -c "\$(wf_file)" "$SRC/scripts/manager-loop.sh")" -ge 3 ]]'

[[ $fail == 0 ]] && echo "OK" || { echo "FAILED"; exit 1; }
