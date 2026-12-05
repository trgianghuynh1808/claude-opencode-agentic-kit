# Task: Đổi chữ "AWAITING_SHIP_APPROVAL" thành "chờ duyệt" trên dashboard

APPROVED_BY_MANAGER

Verify mode: none

## Mục tiêu
- Dashboard không còn hiện nguyên chữ `AWAITING_SHIP_APPROVAL` cho người dùng; thay bằng "chờ duyệt".

## Ý tưởng
- Chữ này là giá trị `Current Phase` trong `board.md`, dashboard hiện thẳng qua `esc(b.phase)` / `esc(p.phase)`.
- Thêm bảng `PHASE_VI` nhỏ trong `app.js` (chỉ map `AWAITING_SHIP_APPROVAL` -> "chờ duyệt"), dùng ở 2 chỗ hiển thị; phase khác giữ nguyên. Không đổi backend hay giá trị trong board.md (room-ops.py còn so sánh với chuỗi này).

## Quyết định đã chốt
-

## Ngữ cảnh
- Đã grep `dashboard/`: không có chuỗi này trong code dashboard, chỉ hiện gián tiếp qua phase ở `dashboard/public/app.js`:
  - dòng 101 (sidebar): `... : esc(p.phase || "rảnh")`
  - dòng 192 (page head): `<span class="badge">${esc(b.phase)}</span>`
- `dashboard/dash_data.py:330` trả `"phase": ro.get_phase(lines)` thô; KHÔNG sửa (giữ giá trị gốc cho logic khác).
- Thêm hằng cạnh `STATE_VI` (dòng ~20): `const PHASE_VI = { AWAITING_SHIP_APPROVAL: "chờ duyệt" }; const phaseVi = (p) => PHASE_VI[p] || p;`
- Không sửa `docs/*.md`, `scripts/`, `.agents/bin/room-ops.py` (là tên phase nội bộ).

## Plan
- [x] 1. [dễ] `dashboard/public/app.js` → thêm `PHASE_VI`/`phaseVi` cạnh `STATE_VI`, dùng `phaseVi(...)` ở dòng 101 (`esc(phaseVi(p.phase) || "rảnh")`) và 192 (`esc(phaseVi(b.phase))`); kiểm tra `node --check dashboard/public/app.js`.

## Test cases
Không có test e2e (chỉ đổi chuỗi hiển thị); kiểm tra bằng `node --check` ở bước 1.

## Trạng thái hiện tại
- Bước 1 xong: thêm `PHASE_VI`/`phaseVi` (dashboard/public/app.js:22), áp dụng ở sidebar (dòng ~101) và page head (dòng ~192). `node --check dashboard/public/app.js` OK.
- Selectors: không đổi id/class; hiển thị nằm trong `.proj .nm small` (sidebar) và `.page-head .badge` (dashboard/public/app.js).
- Docs checked: no change needed (chuỗi AWAITING_SHIP_APPROVAL còn trong docs/ và UPGRADE_PLAN.md chỉ là tên phase nội bộ, plan yêu cầu không sửa).
- Lưu ý: `npm run typecheck` không chạy được ở gốc repo: không có package.json ở gốc (npm báo ENOENT), nên bước này dùng `node --check` thay thế. Repo cần thêm script typecheck nếu muốn kiểm tra theo AGENTS.md.

## Test status
- Lần chạy cuối: bước 1 — `node --check dashboard/public/app.js` PASS; `npm run typecheck` không khả dụng (xem Lưu ý).
- Kết quả từng test: không có test case

## Verify

Verify mode: none. `node --check dashboard/public/app.js` PASS; đã đọc diff: chỉ app.js, đúng plan, backend và board.md không đổi. Không chụp ảnh.

VERIFY: PASS

## Lưu ý

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
