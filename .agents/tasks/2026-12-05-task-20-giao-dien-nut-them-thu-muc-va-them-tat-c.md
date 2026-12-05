# Task: T20 · Giao diện: nút Thêm thư mục và Thêm tất cả repo con của thư mục cha

APPROVED_BY_MANAGER

Verify mode: light

## Mục tiêu
- Trang Context có nút `#ctx-add`: nhập đường dẫn, kiểm tra ngay bằng `GET /context/check`, báo lỗi tiếng Việt, từ chối trùng dòng đang có, thêm dòng mới vào bảng.
- Trang Context có nút `#ctx-addsub`: nhập thư mục cha, gọi `GET /context/subrepos`, chọn nhiều repo con bằng checkbox (bỏ qua mục đã có), xác nhận thì thêm vào bảng.
- Thay đổi chỉ thành thật khi bấm Lưu (dùng lại nút `#ctx-save` của T19).

## Ý tưởng
- Sửa `contextView` trong `dashboard/public/app.js`: thêm thanh nút "＋ Thêm thư mục" / "＋ Thêm repo con" phía trên bảng; mỗi nút mở một khối nhập inline (không dùng `prompt()`) nằm trong `#ctxpanel`.
- Thêm mục mới vào mảng `items` cục bộ (trường `isNew:true`, chưa có nhánh/git) rồi `draw()`; Lưu gửi POST như cũ, sau đó `load()` lấy lại dữ liệu đầy đủ.
- Thêm style khối nhập vào `dashboard/public/style.css`.

## Quyết định đã chốt
-

## Ngữ cảnh
- Backend (T18, đã có): `GET /api/p/<project>/context/check?path=` trả `{ok,path,error}` (`path` đã cắt khoảng trắng, `error` là chuỗi tiếng Việt, rỗng nếu ok); `GET .../context/subrepos?path=` trả `{ok,dirs:[{path,name}],error?}`, `path` mỗi thư mục con = `<đường dẫn cha người dùng nhập>/<tên>` (giữ dạng `~` nếu có).
- `api()` (app.js dòng 7) NÉM `Error(d.error)` khi JSON có `error` khác rỗng, nên lỗi check/subrepos tới qua `catch (e) { e.message }`; dùng `toast(msg, true)` hoặc hiện lỗi ngay trong khối nhập (`.notice.bad`). Kết quả OK có `error:""` nên không ném.
- `contextView(main, name)` ở `dashboard/public/app.js` (~dòng 859): `items` (mảng cục bộ, mỗi phần tử `{path,name,description,git,branch,dirty,last,docs,graph,missing}`), `row(it)`, `draw()` (vẽ `#ctxbody`, gỡ dòng bằng `items.filter`), `load()`, handler `#ctx-save`. `draw()` trả sớm khi `items` rỗng, nên chèn khối nút và `#ctxpanel` ra NGOÀI `#ctxbody` (trong template `main.innerHTML`, giữa `.notice` và `#ctxbody`) để vẫn dùng được khi chưa có dòng nào.
- Dòng mới chưa có dữ liệu git: đặt `name` = phần cuối đường dẫn (bỏ `/` cuối), `isNew:true`. `row()` cần hiện dòng này với badge "mới, chưa lưu" ở các cột nhánh/git/commit/tài liệu (hoặc "—") thay vì "không phải git". Các ô khác dùng `esc()`.
- Trùng: so sánh đường dẫn đã chuẩn hóa (cắt khoảng trắng, bỏ `/` cuối) với `items[].path` đã chuẩn hóa; báo "Thư mục này đã có trong danh sách". Trùng realpath (vd `~` so với đường dẫn tuyệt đối) client không biết, backend sẽ từ chối khi Lưu và hiện lỗi qua toast sẵn có.
- Quy ước giữ nguyên của epic: đường dẫn bắt buộc tuyệt đối hoặc bắt đầu bằng `~`; backend từ chối `;` và `|` trong đường dẫn. Không cần lặp lại kiểm tra đó ở client, chỉ hiện lỗi backend.
- Style có sẵn: `.btn`, `.btn.small`, `.btn.primary`, `.notice`, `.notice.bad`, `input[type=text]` (width 100%), `.chip`, `.badge`, `.dim`, `.card`, biến `--line --bg --bg3 --brand --dim`. Khối CSS Context nằm cuối `dashboard/public/style.css` (bắt đầu `/* Trang Context`), thêm tiếp ở cuối khối đó, selector đều tiền tố `#ctxpage`.
- Selector cố định cho T21: `#ctx-add`, `#ctx-addsub`, `#ctx-save`. Đề xuất thêm: `#ctxpanel` (khối nhập), `#ctx-path` (input), `#ctx-ok` (nút xác nhận), `#ctx-cancel`, `#ctx-err`, `.ctx-subs` (danh sách checkbox), `input.ctx-sub[data-path]`.
- Repo không có package.json: không có `npm run typecheck`; kiểm tra cú pháp bằng lệnh bên dưới.

## Plan
- [x] 1. [vừa] `dashboard/public/app.js` → `contextView`: thêm thanh nút `#ctx-add` ("＋ Thêm thư mục") và `#ctx-addsub` ("＋ Thêm tất cả repo con") cùng khối `#ctxpanel` nằm ngoài `#ctxbody`. Nút 1 mở form: input `#ctx-path`, `#ctx-ok` (Kiểm tra và thêm), `#ctx-cancel`; bấm xác nhận gọi `api(base + "/check?path=" + encodeURIComponent(p))`, lỗi hiện trong `#ctx-err`, trùng dòng đang có thì báo lỗi, ngược lại push `{path, name, description:"", isNew:true}` vào `items`, `draw()`, đóng form, toast "Đã thêm vào bảng. Bấm Lưu để áp dụng". Nút 2 mở form tương tự gọi `api(base + "/subrepos?path=...")`, hiện danh sách `input.ctx-sub` (checkbox) cho các `dirs` chưa có trong `items` (mục đã có hiện mờ, disabled, ghi "đã có"), thông báo "không có repo con nào" nếu rỗng; nút xác nhận thêm các mục đã chọn (có chọn thì mới bật). Cập nhật `row()` cho `isNew`. Enter trong `#ctx-path` = xác nhận. Không đổi logic `#ctx-save` (POST gửi `{path,description}` nên `isNew` không lọt vào). Chạy `node --input-type=module --check < dashboard/public/app.js`.
- [x] 2. [dễ] `dashboard/public/style.css` → cuối khối `/* Trang Context`: thêm `#ctxpage .ctx-tools` (flex, gap 8px, margin-bottom 12px), `#ctxpage #ctxpanel` (card nhỏ: nền `var(--bg3)`, viền `var(--line)`, bo 10px, padding 12px 14px, margin-bottom 14px; ẩn khi `[hidden]`), `#ctxpage .ctx-form` (flex, gap 8px, align-items center), `#ctxpage .ctx-subs` (danh sách cột, max-height 260px, overflow auto, label flex gap 8px), `#ctxpage .ctx-subs label.off` (opacity .5), `#ctxpage #ctx-err` (margin-top 8px). Chạy `node --input-type=module --check < dashboard/public/app.js` để chắc không hỏng gì, không cần test khác.

## Test cases
- Task này không viết spec mới: ca giao diện T3 của epic nằm ở T21 (đọc dòng `Selectors:` bên dưới). Chỉ kiểm tra cú pháp bằng `node --input-type=module --check < dashboard/public/app.js`.

## Trạng thái hiện tại
<!-- Bước giao diện ghi một dòng "Selectors:" ở đây khi xong. -->
- Bước 1 xong: `contextView` có thanh nút, khối `#ctxpanel`, form thêm một thư mục (check) và thêm repo con (subrepos, checkbox), `row()` hỗ trợ `isNew`. Chưa có style (bước 2). Repo không có package.json nên không có `npm run typecheck`; đã chạy `node --input-type=module --check < dashboard/public/app.js` (OK).
- Bước 2 xong: thêm CSS cuối khối Context trong style.css (.ctx-tools, #ctxpanel kèm `[hidden]{display:none}`, .ctx-form, .ctx-subs, label.off, #ctx-err). Không có package.json nên không có `npm run typecheck`; `node --input-type=module --check < dashboard/public/app.js` OK; không có spec.
- Selectors: #ctx-add, #ctx-addsub, #ctx-save, #ctxpanel, #ctx-path, #ctx-ok, #ctx-find (nút "Tìm repo con"), #ctx-cancel, #ctx-err, #ctx-result, .ctx-subs, input.ctx-sub[data-path], tr.ctx-newrow, .ctx-tools (dashboard/public/app.js)
- Lưu ý: ở chế độ "thêm repo con", #ctx-find là nút tìm; #ctx-ok chỉ xuất hiện sau khi có danh sách và bị disabled tới khi tick ít nhất một mục. Ở chế độ "thêm một thư mục", #ctx-ok là nút "Kiểm tra và thêm".

## Test status
- Lần chạy cuối: bước 2, kiểm tra cú pháp app.js: OK (không có package.json, không có spec)
- Kết quả từng test:
  - Không có test case riêng (T3 ở T21); kiểm tra tay bằng trình duyệt: PASS
- Fail chi tiết:

## Verify
- Cú pháp `node --input-type=module --check < dashboard/public/app.js`: PASS.
- Chạy dashboard riêng cổng 3003 (đã tắt sau khi xong), trang Context của kit-dev bằng playwright-cli, không bấm Lưu nên không đổi dữ liệu thật:
  - `#ctx-addsub` + `~/Documents/projects`: PASS, hiện danh sách checkbox, `#ctx-ok` tick xong mới bật, bấm thì thêm dòng "mới, chưa lưu".
  - `#ctx-add` với `/nonexistent/xyz`: PASS, lỗi "thư mục không tồn tại" trong `#ctx-err`.
  - `#ctx-add` với dòng đã có (thêm `/` cuối): PASS, báo "Thư mục này đã có trong danh sách".
- Ảnh: `.agents/screenshots/task-20-context-them-thu-muc.png`
- Docs checked: README không mô tả trang Context chi tiết, không cần đổi.

VERIFY: PASS

## Lưu ý

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
