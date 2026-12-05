# Task: T15 — trang xem tổng chi phí của các agent trên mọi project

APPROVED_BY_MANAGER

Verify mode: light

## Mục tiêu
- Có một **trang riêng** (`#/cost`) xem tổng chi phí của các agent trên tất cả project, với bộ lọc như trang Chi phí từng project: khoảng thời gian, agent, và thêm lọc theo project.
- Trang có đủ thẻ số liệu và biểu đồ của trang từng project (tile token/cache/chưa có giá, nút `⊞ bảng`, tự cập nhật), thay cho popup T13 (popup bị bỏ).

## Ý tưởng
- Biến `allCostModal()` thành `allCostView(main)` render vào `#main`, mở bằng mục "💰 Chi phí tất cả project" trong sidebar (route `#/cost`), bắt chước cấu trúc `costView`.
- `GET /api/cost` nhận thêm `project=` (lặp lại được) để lọc; hàm thuần `selectProjects` trong `costmerge.mjs` để test.
- Bỏ modal và CSS modal.

## Quyết định đã chốt
-

## Ngữ cảnh
- T13 đã có: route `GET /api/cost?range=&agent=` ở `dashboard/server.mjs` (~dòng 400, chạy `py(x, ["cost", range, agent])` cho từng `rooms()`, rồi `mergeCosts(parts)`), `dashboard/costmerge.mjs` (`mergeCosts(parts)` trả `{now, range, agent, totals{calls,input,output,cache_read,cache_write,est,unpriced,cache_hit}, projects[{name,est,calls,error?}], agents[], channels[], models[], days[], per_day_agent, notes}`), và popup `allCostModal()` ở cuối phần cost của `dashboard/public/app.js` (~dòng 855-921), nút `#allcost-btn` trong `renderSide()` (~dòng 121) và handler `#allcost-btn` trong listener click (~dòng 129), style modal cuối `dashboard/public/style.css` (`.modal-overlay`, `.modal-box`, `.allcost-tiles`).
- Mẫu để bắt chước: `costView(main, name)` (~dòng 769 `dashboard/public/app.js`): bộ lọc `[data-r]`, `[data-a]`, helper `tile`, `card` (có nút `data-tbl` `⊞ bảng`, trạng thái nhớ trong `sessionStorage`), `hbars`, `columns`, `legend`, `table`, `wireTips`, `usd`, `fmtNum`, `AGENT_COLOR`, `CH_NAME`, `SLOT`; vòng `load()` tự gọi lại sau 20 s, dọn bằng `S.cleanup.push(...)`.
- Router: `render()` (~dòng 134) rẽ theo `route()`; `renderSide()` tính `page` từ `route()`: `r[0] === "p" ? ... : r[0] === "new" ? "new" : ""`, cần thêm `r[0] === "cost" ? "cost"`. Nút tạo project dùng `data-go="new"` và class `primary` khi active: làm mục mới tương tự (`data-go="cost"`, active khi `page === "cost"`). `cur()` trả null cho route không phải `p/...` nên sidebar không hiện menu project trên trang này: đúng ý.
- Không có dữ liệu theo task/budget cho nhiều project: KHÔNG làm thẻ "Theo task", "12 lượt đắt nhất", thanh ngân sách. Tile gợi ý: Tổng ước tính (đổi nhãn theo agent như `costView`), Claude API, Token vào/ra (`t.input+t.cache_read+t.cache_write`, `t.output`), Cache hit (`t.cache_hit`), Số project, Chưa có giá (`t.unpriced`).
- Lọc project: `S.projects` (đã nạp bởi `loadProjects()`) là `[{name,...}]`. Chip lọc project: "Tất cả" + mỗi project (`data-p="<name>"`), chọn nhiều được (bật/tắt), lưu `sessionStorage` khoá `coall:proj` dạng JSON mảng; rỗng = tất cả. Tên project phải đi qua `esc()` / `encodeURIComponent` khi nhét vào HTML hay URL. Nếu tên lưu không còn trong `S.projects` thì bỏ ra khi đọc.
- Repo không có Playwright, package.json hay test hook: test bằng `node --test`. Test runner import được `dashboard/costmerge.mjs` (ESM thuần, không import gì), KHÔNG import được `server.mjs` (khởi động server) nên logic lọc phải nằm ở `costmerge.mjs`.
- Verify mở dashboard trên cổng riêng: `DASH_PORT=4799 node dashboard/server.mjs` (token ở `dashboard/.token`), không đụng dashboard của người dùng trên cổng 4777.

## Plan
- [x] 1. [dễ] `dashboard/costmerge.mjs` + `dashboard/server.mjs` → thêm `export function selectProjects(list, wanted)` (trả `list` nếu `wanted` rỗng/không có; ngược lại chỉ phần tử có `name` nằm trong `wanted`, giữ thứ tự `list`, tên lạ bị bỏ qua); trong route `GET /api/cost` import nó và áp lên `rooms()` với `url.searchParams.getAll("project")` trước khi chạy `py`. Chạy: `node --check dashboard/server.mjs` và `node --check dashboard/costmerge.mjs`.
- [x] 2. [vừa] `dashboard/public/app.js` → thay `allCostModal()` bằng `allCostView(main)` (route `#/cost` trong `render()`, `page = "cost"` trong `renderSide()`); thay nút `#allcost-btn` bằng mục `data-go="cost"` `id="allcost-link"` "💰 Chi phí tất cả project"; xoá handler `#allcost-btn` và mọi mã modal. Trang theo mẫu `costView`: header `Chi phí tất cả project` + chip trạng thái, ba hàng lọc (range `[data-r]`, agent `[data-a]`, project `[data-p]` gọi `GET /api/cost?range=&agent=&project=...`), tiles, thẻ Theo project / Theo agent / Theo kênh / Theo ngày (wide) / Theo model (wide), mỗi thẻ có nút `⊞ bảng` (nhớ trong `sessionStorage` `coall:tbl`), tự gọi lại mỗi 20 s, dọn timer và resize qua `S.cleanup`. Mọi chuỗi từ dữ liệu đi qua `esc()`. `dashboard/public/style.css` → xoá style modal (`.modal-overlay`, `.modal-box`, `.allcost-tiles` nếu không còn dùng; tiles 6 ô dùng class `tiles` sẵn có). Cuối bước ghi dòng `Selectors:` vào "Trạng thái hiện tại". Chạy: `node --check dashboard/public/app.js`.
- [x] 3. [vừa] `dashboard/tests/costmerge.test.mjs` → thêm test T1 (cùng file, dùng lại helper sẵn có). Chạy: `node --test dashboard/tests/costmerge.test.mjs`.
- [x] 4. [dễ] `docs/dashboard.md` → sửa đoạn **Chi phí** (dòng ~121): bỏ câu về nút mở popup, thay bằng trang `#/cost` mở từ mục sidebar "💰 Chi phí tất cả project", nêu 3 bộ lọc (khoảng thời gian, agent, project), `GET /api/cost?range=&agent=&project=` và project lỗi hiện thành ghi chú. Đối chiếu `README.md` dòng 165 (đã nói "for all projects", chỉ sửa nếu sai).

## Test cases
- [x] T1. Lọc project cho tổng chi phí — `selectProjects` — dashboard/tests/costmerge.test.mjs
  - Setup: `list = [{name:"a"},{name:"b"},{name:"c"}]`, không cần server hay DB.
  - Steps: 1. `selectProjects(list, [])` · 2. `selectProjects(list, undefined)` · 3. `selectProjects(list, ["c","a"])` · 4. `selectProjects(list, ["zzz","b"])`.
  - Assert: bước 1 và 2 trả đủ `a,b,c`; bước 3 trả `a,c` (giữ thứ tự của `list`); bước 4 trả `b` (tên lạ bỏ qua).

## Trạng thái hiện tại
<!-- Tiến độ từng bước. Bước tạo/đổi giao diện ghi thêm MỘT dòng: Selectors: ... -->
- Bước 1 xong: thêm `selectProjects(list, wanted)` vào `dashboard/costmerge.mjs`; `GET /api/cost` (`dashboard/server.mjs`) đọc `project=` (lặp lại được) và lọc `rooms()` trước khi chạy `py`. Chỉ kiểm tra cú pháp: `node --check dashboard/server.mjs` và `node --check dashboard/costmerge.mjs` đều OK. Chưa có test (bước 3).
- Bước 2 xong: `allCostModal()` thay bằng `allCostView(main)` (route `#/cost` trong `render()`, `page = "cost"` trong `renderSide()`) trong `dashboard/public/app.js`; nút `#allcost-btn` thành `#allcost-link` (`data-go="cost"`, `primary` khi active); đã xoá handler `#allcost-btn` và mã modal; `dashboard/public/style.css` bỏ `.modal-overlay`, `.modal-box`, `.allcost-tiles`. Trang có 3 hàng lọc (range, agent, project chọn nhiều, nhớ `coall:proj`), 6 tile, 5 thẻ có nút `⊞ bảng` (`coall:tbl`), tự gọi lại 20 s (chỉ vẽ lại khi số liệu đổi), dọn timer/resize qua `S.cleanup`. Kiểm tra: `node --check dashboard/public/app.js` OK; chưa mở trình duyệt (Verify phase).
Selectors: #allcost-link (sidebar, data-go="cost"), #acp, #acstat, #acranges [data-r], #acagents [data-a], #acprojs [data-p] / [data-pall], #acbody, [data-tbl], #b-proj/#t-proj, #b-agent/#t-agent, #b-chan/#t-chan, #b-day/#t-day, #b-model/#t-model (dashboard/public/app.js)
- Bước 3 xong: thêm test T1 vào `dashboard/tests/costmerge.test.mjs` (import `selectProjects`, 4 bước đúng như task); `node --test dashboard/tests/costmerge.test.mjs`: 2 pass, 0 fail.
- Bước 4 xong: `docs/dashboard.md` (đoạn Chi phí) đã mô tả trang `#/cost`, 3 bộ lọc, `GET /api/cost?range=&agent=&project=`, project lỗi hiện thành ghi chú. README dòng 165 vẫn đúng, không sửa. Docs checked: no other change needed. Không có lệnh test cho bước này (chỉ sửa tài liệu).
- Lưu ý: repo không có `package.json`, nên `npm run typecheck` và `npx playwright test` không chạy được; kiểm tra bằng `node --check` theo plan. Không có Playwright trong repo.

## Test status
- Lần chạy cuối: bước 3 — `node --test dashboard/tests/costmerge.test.mjs`: 2 pass / 0 fail (bước 4 không có test)
- Kết quả từng test:
  - T1: PASS
- Fail chi tiết:

## Verify
- node --check server.mjs/costmerge.mjs/app.js: PASS; `node --test dashboard/tests/costmerge.test.mjs`: 2 pass (T1 PASS).
- `GET /api/cost` trên cổng 4799 (server riêng): tổng 2 project; `project=zzz` cho kết quả rỗng, không lỗi: PASS.
- Trang `#/cost` (light, trình duyệt): đủ 3 hàng lọc, 6 tile, 5 thẻ có `⊞ bảng`, không lỗi console: PASS. Chọn chip project `kit-dev` lọc đúng (thẻ Theo project chỉ còn kit-dev, `coall:proj` lưu), nút `⊞ bảng` đổi sang bảng: PASS.
- Ảnh: .agents/screenshots/task-15-cost-all.png
- Đã đóng trình duyệt và dừng server cổng 4799 do mình khởi động.

VERIFY: PASS
## Lưu ý
Lưu ý: popup "Chi phí tất cả project" của T13 bị thay bằng trang riêng `#/cost` (T15 yêu cầu "một nơi" có đủ bộ lọc); nút ở sidebar giữ tên cũ nhưng giờ chuyển trang thay vì mở popup.

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
