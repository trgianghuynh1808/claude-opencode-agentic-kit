# Task: Đổi chữ "key công ty, tiền thật" thành "Claude API key" trên dashboard

APPROVED_BY_USER

Verify mode: none

## Mục tiêu
- Mọi chỗ trong dashboard (giao diện agent) ghi "key công ty" / "tiền thật" đều đổi sang cách gọi "Claude API key".

## Ý tưởng
- Chỉ sửa chuỗi hiển thị trong `dashboard/public/app.js` (4 dòng), không đổi logic hay khoá `anthropic`.

## Quyết định đã chốt
-

## Ngữ cảnh
- Đã grep toàn repo: chỉ có 4 chỗ trong `dashboard/public/app.js` (không có ở html/css/server/cost.py):
  - dòng 767, `CH_NAME.anthropic`: `"Claude API (key công ty)"` -> `"Claude API key"`.
  - dòng 797 và 888, subtitle của card "Theo kênh thanh toán": `"Claude API là tiền thật; các kênh khác để so sánh"` -> `"Claude API key tính tiền theo token; các kênh khác để so sánh"`.
  - dòng 883, tile `tile("Claude API", usd(apiEst), "key công ty, tiền thật")` -> subtitle `"tính theo Claude API key"`.
- Giữ nguyên "Hóa đơn thật" (dòng 789) và `dashboard/cost.py:183`: đó là hóa đơn Claude Console, không phải cụm cần đổi.
- `docs/model-profiles.md` cũng có "key công ty" nhưng là tài liệu, không phải dashboard: không sửa trong task này.

## Plan
- [x] 1. [dễ] `dashboard/public/app.js` → sửa 4 chuỗi ở dòng 767, 797, 883, 888 như mục Ngữ cảnh; kiểm tra `node --check dashboard/public/app.js` và `rg -n "key công ty|tiền thật" dashboard` không còn kết quả.

## Test cases
Không có test e2e (chỉ đổi chuỗi hiển thị); kiểm tra bằng `node --check` ở bước 1.

## Trạng thái hiện tại
- Bước 1 xong: đã sửa 4 chuỗi trong `dashboard/public/app.js` (CH_NAME.anthropic, subtitle card "Theo kênh thanh toán" x2, tile "Claude API"). `node --check` OK; `rg "key công ty|tiền thật" dashboard` không còn kết quả.
- Lưu ý: `npm run typecheck` không chạy được ở gốc project (không có package.json ở gốc); trong `bridge-bot` lệnh báo `tsc: not found` (chưa cài node_modules). Thay đổi chỉ là chuỗi hiển thị trong JS nên đã dùng `node --check` theo plan.
- Lưu ý: `docs/model-profiles.md` vẫn còn "key công ty" (tài liệu, ngoài phạm vi task theo plan).
- Docs checked: no change needed cho dashboard (không đổi hành vi, API, env hay script).

## Test status
- Lần chạy cuối: `node --check dashboard/public/app.js` PASS; `rg -n "key công ty|tiền thật" dashboard` không có kết quả.
- Kết quả từng test: không có test case

## Verify

## Lưu ý

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
