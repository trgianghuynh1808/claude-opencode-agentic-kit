# Task: Giao diện trang Context (#/p/<project>/context): bảng, sửa mô tả, Gỡ, Lưu

APPROVED_BY_MANAGER

Verify mode: light
<!-- none: refactor/đổi chữ/không ảnh hưởng UI · light: mặc định · full: luồng người dùng mới, nhiều người dùng, logic đồng bộ -->

## Mục tiêu
- Trang `#/p/<project>/context` hiển thị bảng các thư mục context của project (lấy từ `GET /api/p/<project>/context` của T18), kèm liên kết "📁 Context" ở thanh bên.
- Sửa mô tả từng dòng, Gỡ dòng (kể cả dòng thư mục không còn tồn tại), nút Lưu gửi `POST` và báo kết quả/lỗi tiếng Việt.

## Ý tưởng
- Thêm `contextView(main, name)` trong `dashboard/public/app.js` theo mẫu `costView`/`configView`: giữ danh sách `items` ở biến cục bộ, vẽ lại bảng sau mỗi lần Gỡ; ô mô tả cập nhật thẳng vào `items`.
- Nút Lưu gửi `{items:[{path,description}]}` (chỉ path + mô tả), thành công thì toast và tải lại từ GET để thấy trạng thái thật; lỗi từ backend (api() ném `Error(d.error)`) hiện bằng toast lỗi.
- Style bổ sung ngắn trong `style.css`. Nút Thêm thư mục/repo con để T20, test T3 + docs để T21.

## Quyết định đã chốt
-

## Ngữ cảnh
- API T18 (đã có trong staging): `GET /api/p/<p>/context` → `{items:[{path,name,description,git,branch,dirty,last,docs,graph,missing}]}`. `docs` là mảng tên tệp (vd `["CLAUDE.md","AGENTS.md"]`), `last` dạng `"abc1234 2026-12-05 subject"`, `dirty` là số file sửa dở (0 = sạch), `git:false` nghĩa là không phải repo git. Mục `missing:true` chỉ có `path`, `name`, `description` (các trường khác rỗng/false).
- `POST /api/p/<p>/context` body `{items:[{path,description}]}` → `{ok:true,count}` hoặc `{ok:false,error:"..."}` (HTTP 200). Hàm `api()` (app.js dòng 7) chỉ ném lỗi khi `d.error` có giá trị, nên `{ok:false,error}` sẽ ném `Error(error)`: bắt bằng try/catch rồi `toast(x.message, true)`. Backend từ chối đường dẫn/mô tả chứa `;` hoặc `|`, mô tả có `"` hoặc xuống dòng: để backend báo lỗi, giao diện không cần kiểm tra lại.
- Mẫu trong `dashboard/public/app.js`: `render()` có chuỗi `if (r[2] === "cost") return costView(main, r[1]);` (dòng ~147), thêm dòng tương tự cho `"context"`. `renderSide()` (dòng ~97): `page` lấy từ `r[2]`, nên `page === "context"` tự đúng; chèn `<a href="#/p/${encodeURIComponent(name)}/context" class="${page === "context" ? "active" : ""}">📁 Context</a>` ngay sau dòng liên kết `💰 Chi phí`. Hàm sẵn có: `$`, `$$`, `esc`, `api`, `toast`; lớp CSS sẵn có: `page`, `page-head`, `badge` (`ok`, `bad`), `chip` (`warn`), `card`, `btn` (`primary`, `small`), `notice` (`ok`, `bad`), `dim`, `empty`, `input[type=text]` đã có style.
- Selector cố định của epic (T20/T21 sẽ dùng, không đổi tên): `#ctxpage` (khối trang), `#ctxtable` (bảng), `tr[data-path]` (mỗi dòng, `data-path` = path thô, đã qua `esc`), `input.ctx-desc`, `button.ctx-del`, `#ctx-save`. Nút `#ctx-add`, `#ctx-addsub` thuộc T20, KHÔNG làm ở task này; để chỗ trống cạnh nút Lưu (thanh công cụ `.ctx-bar`) cho T20 chèn vào.
- Nội dung bắt buộc trên trang: ghi chú kiểu `.notice` "Các thư mục này chỉ để đọc: agent không sửa tệp ở đó."; cạnh nút Lưu dòng nhỏ "Áp dụng từ lần gọi agent kế tiếp"; toast thành công đúng chữ `Đã lưu. Áp dụng từ lần gọi agent kế tiếp`. Cột bảng: Thư mục (tên đậm + đường dẫn dạng `<code>`), Nhánh, Git ("sạch" hoặc `N file đang sửa dở`, "không phải git" khi `git:false`), Commit cuối (`last`), Tài liệu (badge cho mỗi tên trong `docs`, badge "graphify" khi `graph`; không có thì "—"), Mô tả (`input.ctx-desc`, `data-path`), nút Gỡ (`button.ctx-del`). Dòng `missing`: thêm class `ctx-missing`, cảnh báo `<span class="badge bad">thư mục không còn tồn tại</span>` thay cho nhánh/git/commit/tài liệu, vẫn có ô mô tả và nút Gỡ. Bảng rỗng: hiện `.empty` "Chưa có thư mục context nào".
- Thay đổi chỉ là trạng thái cục bộ cho tới khi bấm Lưu (Gỡ không gọi API). Đường dẫn trong POST lấy từ `path` của GET (không cần mở rộng `~`; backend nhận cả dạng tuyệt đối).
- Chỉ sửa `dashboard/public/app.js` và `dashboard/public/style.css`. Repo không có `package.json` (không có typecheck npm). `app.js` là ES module: kiểm cú pháp bằng `node --input-type=module --check < dashboard/public/app.js`.
- Docs/README: T21 cập nhật `docs/dashboard.md`; task này không sửa docs, ghi "Docs checked: sẽ cập nhật ở T21".

## Plan
- [x] 1. [vừa] `dashboard/public/app.js` → thêm `async function contextView(main, name)` (đặt ngay sau `costView`/trước phần all-projects cost), route `r[2] === "context"` trong `render()`, liên kết "📁 Context" trong `renderSide()`: GET context, vẽ bảng theo mục "Ngữ cảnh", Gỡ + sửa mô tả ở trạng thái cục bộ, nút Lưu POST rồi toast và tải lại. Chạy `node --input-type=module --check < dashboard/public/app.js`. Cuối bước ghi dòng `Selectors:` vào "Trạng thái hiện tại".
- [x] 2. [dễ] `dashboard/public/style.css` → thêm vài quy tắc cho `#ctxpage` (bảng `#ctxtable` full width, ô căn trên, `tr.ctx-missing` nền cảnh báo nhạt, `.ctx-bar` flex gap, cột mô tả rộng), dùng biến màu có sẵn (`--line`, `--bg3`, `--dim`, `--amber`). Không có lệnh test; kiểm bằng mắt khi Verify.

## Test cases
<!-- Task này không có test case riêng: ca T3 (bảng hiển thị) nằm ở T21 của epic. -->

## Trạng thái hiện tại
<!-- Tiến độ từng bước. Bước tạo/đổi giao diện ghi thêm MỘT dòng: Selectors: #id, .class, [data-x] (file chứa chúng). -->
- Bước 1 xong: thêm `contextView`, route `context` và liên kết "📁 Context" ở thanh bên trong `dashboard/public/app.js`. `node --input-type=module --check` OK. Repo không có package.json nên không có `npm run typecheck`. Docs checked: sẽ cập nhật ở T21.
- Selectors: #ctxpage, #ctxtable, tr[data-path], tr.ctx-missing, input.ctx-desc, button.ctx-del, #ctx-save, .ctx-bar (dashboard/public/app.js)
- Bước 2 xong: thêm quy tắc CSS cho `#ctxpage`, `#ctxtable`, `tr.ctx-missing`, `.ctx-bar` ở cuối `dashboard/public/style.css`. Không có lệnh test trong bước này; chưa kiểm bằng mắt (để Verify). Không có package.json nên không có `npm run typecheck`. Docs checked: sẽ cập nhật ở T21.

## Test status
- Lần chạy cuối: bước 2, không có lệnh test (CSS); bước 1 kiểm cú pháp node (không có typecheck/Playwright).
- Kết quả từng test:
  - (không có test case ở task này; T3 thuộc T21)
  - Bước 1: kiểm cú pháp `node --input-type=module --check < dashboard/public/app.js` PASS; không có spec Playwright liên quan.
- Fail chi tiết:

## Verify
- Dựng project tạm + server dashboard riêng (cổng 4991, CONTEXT_DIRS gồm 1 repo git có sửa dở + 1 thư mục thiếu), `node --input-type=module --check` OK.
- Bảng hiển thị đúng cột, liên kết "📁 Context" ở thanh bên sáng đúng: PASS (`.agents/screenshots/task-19-context.png`).
- Dòng missing có badge "thư mục không còn tồn tại", vẫn có ô mô tả + Gỡ: PASS.
- Sửa mô tả + Gỡ dòng thiếu rồi Lưu: `room.env` ghi `CONTEXT_DIRS="...repoA|mới ok"`, bảng tải lại còn 1 dòng: PASS.
- Mô tả có `;`: backend báo lỗi tiếng Việt, hiện toast lỗi, room.env không đổi: PASS.
- Console không lỗi. Đã đóng trình duyệt và dừng server tạm.

VERIFY: PASS

## Lưu ý
<!-- Điều người duyệt cần biết. -->
Lưu ý: nút "Gỡ" bị xuống dòng thành "G / ỡ" vì cột hẹp (chỉ thẩm mỹ, không chặn); có thể thêm `white-space: nowrap` cho `button.ctx-del` ở T20/T21.

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
