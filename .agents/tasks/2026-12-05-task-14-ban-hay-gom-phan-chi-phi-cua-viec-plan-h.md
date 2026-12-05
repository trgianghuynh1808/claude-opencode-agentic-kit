# Task: T14 — gom chi phí/lượt gọi của việc plan về Planner (trang Agents và /usage)

APPROVED_BY_MANAGER

Verify mode: light

## Mục tiêu
- Lượt "plan: tổng hợp" (Manager tổng hợp câu trả lời `/plan`, ghi `role: manager` trong `usage.log`) tính vào Planner ở mọi nơi còn đang tính vào Manager: số liệu 7 ngày trên trang Agents và các dòng theo vai của lệnh `/usage`.

## Ý tưởng
- T13 đã sửa trang Chi phí (`dashboard/cost.py`); T14 chỉ còn hai chỗ đọc `usage.log` theo `role`. Không đổi `role` ghi vào log (vì `role` quyết định model/engine của lượt gọi), chỉ phân loại lại khi đọc theo nhãn (`label`).
- `scripts/room-ops.py`: thêm hàm `usage_group(row)` (nhãn việc plan → `planner`, còn lại giữ `role`), `cmd_usage` dùng nó để chia dòng theo vai.
- `dashboard/dash_data.py` `role_of_usage`: kiểm tra nhãn việc plan trước khi xét `role == "manager"`.

## Quyết định đã chốt
-

## Ngữ cảnh
- Nhãn trong `.agents/logs/usage.log` (do `scripts/manager-loop.sh` ghi): `"plan: tìm hiểu"` (role planner), `"plan: tổng hợp"` (role **manager**), `"T01 lên plan"`, `"sửa plan"`, `"tách task"` (planner), `"T01 verify, review, merge"` (techlead). Chỉ `"plan: tổng hợp"` đang bị tính nhầm vào Manager.
- `dashboard/dash_data.py` ~dòng 728: `role_of_usage(row)` trả khoá `AGENT_ROLES` (`PLAN|ASK|FINISH|MANAGER`). Hiện kiểm tra `role == "manager"` trước nên "plan: tổng hợp" → `MANAGER`. Sửa: nhãn chứa `plan: tổng hợp` hoặc `plan: tìm hiểu` → `ASK` (thẻ Planner "Hỏi đáp /plan"), kiểm tra TRƯỚC `role == "manager"`; các nhánh còn lại giữ nguyên. File này tải `scripts/room-ops.py` thành `ro`.
- `scripts/room-ops.py` ~dòng 2402 `cmd_usage(days)`: vòng `for role in ("manager", "planner", "techlead")` lọc `r.get("role") == role`. Thêm hàm cạnh `usage_rows()`:
```python
PLAN_LABELS = ("plan: tổng hợp", "plan: tìm hiểu", "lên plan", "sửa plan", "tách task")
def usage_group(r):
    return "planner" if any(k in str(r.get("label", "")) for k in PLAN_LABELS) else r.get("role")
```
  rồi lọc `usage_group(r) == role`. Dòng "5 lần gọi gần nhất" giữ nguyên (vẫn in `role` thật).
- KHÔNG sửa: `scripts/manager-loop.sh` (`role_key` vẫn dùng `MANAGER_*` cho lượt tổng hợp: đó là cấu hình engine/model), `AGENT_ROLES` (thẻ cấu hình MANAGER giữ nguyên), `dashboard/cost.py` (đã đúng từ T13).
- Test: repo không có Playwright hay test hook; dùng `python3 -m unittest` như `dashboard/tests/test_cost.py` (nạp module bằng `importlib.util.spec_from_file_location`). `dash_data.py` và `room-ops.py` nạp được trực tiếp, chạy từ thư mục gốc repo (`room-ops.py` cần cwd là project để đọc `.agents`, nhưng các hàm thuần này không đọc file).

## Plan
- [x] 1. [vừa] `scripts/room-ops.py` → thêm `PLAN_LABELS`, `usage_group(r)` và sửa `cmd_usage` lọc theo `usage_group`; `dashboard/dash_data.py` → `role_of_usage`: nhãn `plan: tổng hợp` / `plan: tìm hiểu` → `ASK` trước nhánh `role == "manager"`. Chạy: `python3 -c "import ast;[ast.parse(open(f).read()) for f in ('scripts/room-ops.py','dashboard/dash_data.py')]"`.
- [x] 2. [vừa] `dashboard/tests/test_usage_roles.py` (mới) → viết T1 trong "Test cases". Chạy: `python3 dashboard/tests/test_usage_roles.py`.
- [x] 3. [dễ] `docs/telegram-commands.md` → dòng `/usage` (dòng ~29) và đoạn `/plan` (dòng ~118): ghi các lượt `plan: tổng hợp` được tính vào dòng `planner`. Nếu `docs/dashboard.md` nói về thẻ Agents và số liệu 7 ngày theo vai thì sửa theo; nếu không thì không đổi. Ghi "Docs checked" vào "Trạng thái hiện tại".

## Test cases
- [x] T1. Lượt "plan: tổng hợp" tính vào Planner — kiểm tra `role_of_usage` (trang Agents) và `usage_group` (/usage) — dashboard/tests/test_usage_roles.py
  - Setup: nạp `dashboard/dash_data.py` và `scripts/room-ops.py` bằng importlib (đường dẫn tính từ `__file__`), không cần DB hay room.
  - Steps: 1. `role_of_usage` với `{"role":"manager","label":"plan: tổng hợp"}`, `{"role":"planner","label":"plan: tìm hiểu"}`, `{"role":"planner","label":"T01 lên plan"}`, `{"role":"manager","label":"việc khác"}`, `{"role":"techlead","label":"T01 verify, review, merge"}` · 2. `usage_group` với cùng 5 dòng.
  - Assert: bước 1 lần lượt `ASK, ASK, PLAN, MANAGER, FINISH`; bước 2 lần lượt `planner, planner, planner, manager, techlead`.

## Trạng thái hiện tại
<!-- Tiến độ từng bước. -->
- Bước 3 xong: `docs/telegram-commands.md` (dòng `/usage` và đoạn `/plan`) ghi `plan: tổng hợp` tính vào `planner`; `docs/dashboard.md` (bảng thẻ Agents, dòng Manager) sửa theo vì thẻ Agents có số 7 ngày theo vai.
- Docs checked: telegram-commands.md và dashboard.md đã sửa; các docs khác không nói về việc này. Không có UI mới nên không có dòng Selectors.
- Bước 1 xong: thêm `PLAN_LABELS`, `usage_group` và sửa `cmd_usage` (scripts/room-ops.py); `role_of_usage` kiểm tra nhãn plan trước `role == "manager"` (dashboard/dash_data.py). Kiểm tra cú pháp bằng `ast.parse`: OK. Repo không có package.json nên không có `npm run typecheck`.
- Bước 2 xong: thêm `dashboard/tests/test_usage_roles.py` (T1), chạy `python3 dashboard/tests/test_usage_roles.py`: 2 test OK.
- Lưu ý: repo không có package.json/Playwright nên `npm run typecheck` không chạy được; thay bằng `ast.parse` ở bước 1 và unittest ở bước 2.

## Test status
- Lần chạy cuối: `python3 dashboard/tests/test_usage_roles.py` (2 test OK)
- Kết quả từng test:
  - T1: PASS
- Fail chi tiết:

## Verify

Verify mode: light, không có UI nên không mở trình duyệt, không chụp ảnh. Đã chạy: `ast.parse` hai file đã sửa OK; `python3 dashboard/tests/test_usage_roles.py` (2 test OK, T1 PASS); `python3 dashboard/tests/test_cost.py` (4 test OK, không hỏng). Đọc diff một lần: `usage_group` và `role_of_usage` đúng plan, `role` trong log không đổi, docs đã cập nhật.

VERIFY: PASS

## Lưu ý
Lưu ý: Thẻ Manager trên trang Agents vẫn là chỗ chọn engine/model cho lượt "plan: tổng hợp" (cấu hình theo `MANAGER_*`), nhưng số lượt/chi phí 7 ngày của lượt đó giờ hiện ở thẻ Planner (Hỏi đáp /plan). Trang Chi phí đã đúng từ T13.

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
