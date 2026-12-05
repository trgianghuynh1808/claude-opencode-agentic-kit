# Task: Tài liệu quy trình cập nhật kit từ room kit-dev rồi dùng cho các room khác

APPROVED_BY_MANAGER

Verify mode: none

## Mục tiêu
- Có một mục trong `docs/development.md` trả lời: sửa kit trong room kit-dev xong thì cập nhật kit thế nào để các room khác (và chính kit-dev) dùng bản mới.

## Ý tưởng
- Chỉ viết tài liệu, không đổi code: cơ chế đã có sẵn (`SHIP_COMMAND` trong `room.env` của kit-dev, `kit upgrade`, `kit upgrade` bỏ qua bản clone của kit).
- Mục mới mô tả vòng lặp theo thứ tự: task ship vào staging, `/ship` merge main + push, `SHIP_COMMAND` kéo về thư mục kit, `kit upgrade` cho từng room khác, khởi động lại room kit-dev và bridge.

## Quyết định đã chốt
-

## Ngữ cảnh
- Chỉ sửa `docs/development.md` (hiện chỉ có mục `## Repository layout`; thêm mục `## Updating the kit and using it in your rooms` ở cuối file, tiếng Anh như phần còn lại).
- Sự thật phải đúng với code, đừng bịa:
  - Room kit-dev nằm ở một clone của kit (`/home/administrator/Documents/projects/kit-dev`); thư mục kit đang dùng cho lệnh `kit` là `/home/administrator/Documents/projects/me/claude-opencode-agentic-kit` (ghi ở `.agents/kit-dir`). Cả hai có `origin` là cùng repo GitHub.
  - `.agents/room.env` của kit-dev đặt `SHIP_COMMAND="git -C <thư mục kit> pull --ff-only"`; `SHIP_PUSH` mặc định `true` nên `/ship` push `main` lên origin rồi chạy lệnh đó (xem `docs/operations.md` dòng "What ship means per project"). Thư mục kit phải sạch và đang ở `main` thì `pull --ff-only` mới chạy; lệnh lỗi chỉ báo trong tin `/ship`, không hoàn tác ship.
  - `kit upgrade [name]` (`kit`: hàm `upgrade_one`, `cmd_upgrade`): copy `scripts/` mới từ thư mục kit vào room, chỉ khi room rảnh (AUTO_MODE tắt, không task `in_progress`) và cây git sạch; tự dừng/bật lại room và restart bridge một lần ở cuối (`--no-bridge` để bỏ). Dashboard có nút Upgrade tương đương.
  - `kit upgrade` BỎ QUA room kit-dev (`is_kit_source`): clone của kit tự giữ nguồn của nó. Code mới tới kit-dev qua `/ship`, và `scripts/` đang chạy của daemon chỉ nạp lại khi room khởi động lại: `scripts/agent-room.sh stop` rồi `start` lúc room rảnh (chạy trong thư mục kit-dev). Thay đổi trong `bridge-bot/` chỉ có hiệu lực sau khi restart bridge (`bridge-bot/bridge.sh stop` rồi `start`, hoặc một lần `kit upgrade` thành công).
  - Dòng tham chiếu: `docs/operations.md` dòng về `kit upgrade never touches a clone of the kit itself`, `docs/multi-room.md` mục "The `kit` command". Có thể link tới chúng, đừng chép lại.

## Plan
- [x] 1. [dễ] `docs/development.md` → thêm mục `## Updating the kit and using it in your rooms` ở cuối file: danh sách đánh số 5 bước (task ship vào `staging` · `/ship` merge `main` và push · `SHIP_COMMAND` kéo về thư mục kit · `kit upgrade <room>` hoặc nút Upgrade cho room khác, kèm điều kiện room rảnh và cây git sạch · khởi động lại room kit-dev và restart bridge để nạp code mới), thêm một đoạn ngắn "Vì sao kit-dev không dùng `kit upgrade`" và link tới `operations.md` và `multi-room.md`. Sau đó kiểm tra `README.md` có chỗ nào mô tả sai quy trình này không (không cần sửa nếu không có) và commit.

## Test cases
- Không có: thay đổi chỉ là tài liệu, không có test cần viết hay chạy.

## Trạng thái hiện tại
- Bước 1 xong: thêm mục `## Updating the kit and using it in your rooms` cuối `docs/development.md` (5 bước đánh số, đoạn "Why kit-dev does not use `kit upgrade`", link `operations.md` và `multi-room.md`, không chép lại nội dung).
- Docs checked: `README.md` không mô tả quy trình ship/upgrade đa phòng (chỉ nói `install.sh` cập nhật `scripts/`), nên không sửa. `AGENTS.md` là template TODO, không liên quan bước này.
- Typecheck: không chạy được `npm run typecheck` ở gốc vì repo không có `package.json` gốc (script chỉ có trong `bridge-bot/`, bước này không đổi code bridge). Test: không có test case, không chạy spec nào.
- Lưu ý: `npm run typecheck` không tồn tại ở gốc kit-dev. Nếu các bước sau đổi `bridge-bot/`, cần chạy `(cd bridge-bot && npm run typecheck)`; AGENTS.md "Commands" vẫn là TODO.

## Test status
- Lần chạy cuối: không áp dụng (task chỉ sửa tài liệu; không có spec)
- Kết quả từng test:
  - Không có test case
- Fail chi tiết:

## Verify

## Lưu ý

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
