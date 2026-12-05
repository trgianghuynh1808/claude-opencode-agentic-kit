# Task: T21 · Test giao diện T3, ảnh chụp playwright-cli và cập nhật docs/dashboard.md

APPROVED_BY_MANAGER

Verify mode: light

## Mục tiêu
- Ca T3: trang Context hiển thị bảng đúng các dòng của một project tạm (một repo thật, một thư mục thiếu), kiểm tra bằng trình duyệt thật qua `playwright-cli`, kèm ảnh chụp.
- `docs/dashboard.md` mô tả trang Context, các route mới và tệp test; README.md/AGENTS.md khớp với code.

## Ý tưởng
- Một script `node:test` mới `dashboard/tests/context-ui.test.mjs`: dựng project tạm + server dashboard trên cổng trống (kiểu `tools/test-dashboard-server.mjs`), điều khiển trình duyệt bằng `playwright-cli` (phiên riêng, config trỏ chromium đã cài), `eval` đọc DOM, chụp ảnh, rồi đóng trình duyệt và tắt server trong `finally`.
- Docs: thêm đoạn **Context** vào `## Pages`, thêm tệp test vào dòng "Tests".

## Quyết định đã chốt
-

## Ngữ cảnh
- Repo không có package.json, không có `@playwright/test`: dùng `node:test` (chạy `node --test <file>`) như `dashboard/tests/costmerge.test.mjs`, và gọi CLI `playwright-cli` bằng `execFileSync`. Nếu không có `playwright-cli` trong PATH thì `t.skip(...)`.
- Mẫu dựng server tạm: `tools/test-dashboard-server.mjs` dòng 1-60 (đọc, đừng import). Cần: thư mục tạm `fs.mkdtempSync(os.tmpdir()/ctx-ui-)`; một project có `.agents/board.md` (`# Project Board: x\n\n## Checklist & Tasks\n\n## Activity Log\n`) và `.agents/room.env`; `rooms.json` = `{"rooms":[{"topicId":1,"name":"ctxproj","path":<project>}]}`; token file 48 ký tự; cổng trống bằng `net.createServer().listen(0)`; spawn `node dashboard/server.mjs` với env `DASH_PORT, AGENT_ROOMS_FILE, DASH_DATA_DIR, DASH_TOKEN_FILE, HOME=<tmp>/home, KIT_PROJECTS_DIR=<tmp>/projects`, `stdio:"ignore"`; chờ tới khi `http.get` cổng trả lời. Tuyệt đối không dùng cổng 4777/3003 hay `.agents/room.env` thật.
- Dữ liệu: repo git thật trong thư mục tạm (`git init -q`, `-c user.name=t -c user.email=t@t commit` một tệp, có thêm `AGENTS.md` để cột Tài liệu có badge), một đường dẫn `<tmp>/gone` KHÔNG tạo. `room.env`: `CONTEXT_DIRS="<repo>|Repo thật;<tmp>/gone|đã xóa"` (dấu `;` ngăn cách, `|` trước mô tả), cộng `PROJECT_NAME="ctxproj"`, `AUTO_MODE="false"`.
- Trang: `http://127.0.0.1:<port>/?token=<TOKEN>` đặt cookie rồi redirect `/`; sau đó vào `http://127.0.0.1:<port>/#/p/ctxproj/context`. Selector (đã có trong `dashboard/public/app.js`, hàm `contextView`): `#ctxpage`, `#ctxtable`, `tr[data-path]` (cả dòng thiếu: `tr.ctx-missing`), `input.ctx-desc`, `button.ctx-del`, `#ctx-add`, `#ctx-addsub`, `#ctx-save`. Dòng repo thật: ô nhánh, badge `sạch`, badge `AGENTS.md`; dòng thiếu: badge `thư mục không còn tồn tại`. `tr[data-path]` có `data-path` là đường dẫn thực (realpath) với repo còn tồn tại; với dòng thiếu là đường dẫn thô. Vì `/tmp` có thể là symlink, so bằng `fs.realpathSync(repo)` hoặc chỉ dùng `endsWith("/repo")`.
- Cách chạy `playwright-cli` (đã thử, chạy được): `chrome` mặc định KHÔNG có trên máy này, phải đưa config: tạo `<tmp>/pw.json` = `{"browser":{"browserName":"chromium","launchOptions":{"executablePath":"/home/administrator/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome","headless":true,"args":["--no-sandbox"]}}}` (đường dẫn lấy bằng `process.env.PW_CHROMIUM` nếu có, mặc định là đường dẫn trên; nếu tệp không tồn tại thì `t.skip`). Lệnh: `playwright-cli -s=<phiên duy nhất, vd ctx-${Date.now()}> open --config=<tmp>/pw.json <url>`, `... goto <url>`, `... eval "<biểu thức JS>"`, `... screenshot --filename=<đường dẫn>`, `... close`. Chạy với `cwd` = thư mục tạm (CLI ghi `.playwright-cli/` vào cwd, không để nó rơi vào repo). Đầu ra `eval` có dạng `### Result\n"<chuỗi JSON đã escape>"`: để dễ parse, cho biểu thức trả `JSON.stringify(...)` và lấy dòng sau `### Result`, `JSON.parse` hai lần (chuỗi ngoài rồi trong). Sau `goto` hash, đợi bảng: lặp `eval "!!document.querySelector('#ctxtable')"` tối đa ~20 lần cách 300 ms.
- Ảnh: nếu có biến môi trường `CTX_SHOT` thì chụp vào đường dẫn đó (Verify dùng `.agents/screenshots/task-21-context-table.png`); nếu không thì chụp vào thư mục tạm.
- Docs: `docs/dashboard.md`, `## Pages` có đoạn **Chi phí.** ngay trước **Config & Upgrade.**: thêm đoạn **Context.** vào sau **Chi phí.**. Dòng "Tests:" cuối tệp: thêm `dashboard/tests/test_context.py` (T1, T2: danh sách + missing, ghi + kiểm tra) và `node --test dashboard/tests/context-ui.test.mjs` (T3, bảng trên trình duyệt thật bằng `playwright-cli`, cần chromium của Playwright). Route cần liệt kê (từ `dashboard/server.mjs` dòng 462-465, tất cả dưới `/api/p/<project>/`): `GET context`, `POST context` (body `{items:[{path,description}]}` → `{ok:true}` hoặc `{ok:false,error}`), `GET context/check?path=` (→ `{ok,path,error}`), `GET context/subrepos?path=` (→ `{ok,dirs:[{path,name}]}`). Luật ghi: đường dẫn tuyệt đối hoặc bắt đầu bằng `~`, thư mục phải tồn tại, không trùng (realpath), không phải chính project, không chứa `;` `|`; mô tả không chứa `"`, `;`, `|` hay xuống dòng; ghi vào khóa `CONTEXT_DIRS` của `.agents/room.env` (các khóa khác giữ nguyên). Các mục `CONTEXT_DIRS` là thư mục chỉ-đọc cho agent; thay đổi áp dụng từ lần gọi agent kế tiếp.
- README.md dòng 165 là mô tả ngắn của docs/dashboard.md (liệt kê trang theo từ khóa, không liệt kê route): thêm `Context (read-only folders per project)` vào dòng đó. AGENTS.md chưa có nội dung thật về trang/route (còn TODO) nên không sửa; ghi "Docs checked" vào Trạng thái hiện tại.
- Repo không có package.json nên không có `npm run typecheck`; kiểm tra cú pháp bằng `node --check dashboard/tests/context-ui.test.mjs`.

## Plan
- [x] 1. [vừa] `dashboard/tests/context-ui.test.mjs` → viết ca T3 (một `test(...)` duy nhất, theo mục Ngữ cảnh): dựng project/server tạm, mở trình duyệt bằng `playwright-cli`, kiểm tra bảng, chụp ảnh, dọn trong `finally` (đóng phiên playwright-cli, `server.kill()`, xóa thư mục tạm). Chạy `node --check dashboard/tests/context-ui.test.mjs` rồi `CTX_SHOT=.agents/screenshots/task-21-context-table.png node --test dashboard/tests/context-ui.test.mjs`. Tick T3 ở "Test cases" khi spec đã có.
- [x] 2. [dễ] `docs/dashboard.md` → thêm đoạn **Context.** vào `## Pages` (bảng gồm cột tên/đường dẫn, nhánh, git sạch hay N file sửa dở, commit cuối, tài liệu, mô tả sửa được; nút Gỡ, `＋ Thêm thư mục` kiểm tra ngay, `＋ Thêm tất cả repo con`; ghi chú chỉ đọc; Lưu → áp dụng từ lần gọi agent kế tiếp; các route và luật kiểm tra), thêm test vào dòng "Tests:"; `README.md` dòng 165 thêm từ khóa Context. Ghi "Docs checked" vào Trạng thái hiện tại. Không cần chạy lệnh.

## Test cases
- [x] T3. Bảng Context hiển thị đúng — trang `#/p/ctxproj/context` có hai dòng (repo thật, thư mục thiếu) và ảnh chụp — dashboard/tests/context-ui.test.mjs
  - Setup: thư mục tạm duy nhất mỗi lần chạy; repo git thật có `AGENTS.md`; `<tmp>/gone` không tồn tại; `CONTEXT_DIRS="<repo>|Repo thật;<tmp>/gone|đã xóa"`; server riêng trên cổng trống.
  - Steps: 1. `open` trình duyệt tới `/?token=...` 2. `goto` `/#/p/ctxproj/context` 3. chờ `#ctxtable` 4. `eval` đọc: số `tr[data-path]`, văn bản từng dòng, giá trị `input.ctx-desc`, có `#ctx-add`, `#ctx-addsub`, `#ctx-save` 5. `screenshot` 6. `close`.
  - Assert: có `#ctxpage`; đúng 2 `tr[data-path]` theo thứ tự repo rồi thiếu; dòng 1 chứa `repo`, `sạch`, `AGENTS.md`, `input.ctx-desc` = `Repo thật`; dòng 2 là `tr.ctx-missing`, chứa `thư mục không còn tồn tại`, `input.ctx-desc` = `đã xóa`; mỗi dòng có `button.ctx-del`; ba nút `#ctx-add`, `#ctx-addsub`, `#ctx-save` tồn tại; tệp ảnh tồn tại và > 1 KB.

## Trạng thái hiện tại
Bước 1 xong: đã viết `dashboard/tests/context-ui.test.mjs` (T3), `node --check` OK, `node --test` pass, ảnh ở `.agents/screenshots/task-21-context-table.png`. Không có package.json nên không có `npm run typecheck`.
Lưu ý: ở test, sau `open` phải đợi `location.hash` khác rỗng (app tự chuyển `/` sang `#/p/<project>/tickets` sau khi tải danh sách project) rồi mới `goto` trang Context, nếu không redirect đó ghi đè hash.
Bước 2 (docs): đã thêm đoạn **Context.** vào `docs/dashboard.md` ## Pages, thêm 2 tệp test vào dòng "Tests:", và thêm từ khóa Context vào `README.md` dòng 165. Docs checked: AGENTS.md không sửa (còn TODO). Không có lệnh test nào của bước này nên không chạy test; repo không có package.json nên không có `npm run typecheck`.
Selectors: không đổi giao diện ở bước này (test dùng sẵn #ctxpage, #ctxtable, tr[data-path], tr.ctx-missing, input.ctx-desc, button.ctx-del, #ctx-add, #ctx-addsub, #ctx-save trong dashboard/public/app.js).

## Test status
- Lần chạy cuối: `CTX_SHOT=.agents/screenshots/task-21-context-table.png node --test dashboard/tests/context-ui.test.mjs` → 1 pass, 0 fail
- Kết quả từng test:
  - T3: PASS
- Fail chi tiết:

## Verify
- T3 (`node --test dashboard/tests/context-ui.test.mjs`, chạy lại): PASS. Trình duyệt thật qua `playwright-cli`, 2 dòng đúng (repo: nhánh main, badge sạch, AGENTS.md, mô tả "Repo thật"; gone: thư mục không còn tồn tại, mô tả "đã xóa").
- Ảnh: `.agents/screenshots/task-21-context-table.png` (nhìn bằng mắt: bảng đúng).
- Docs: `docs/dashboard.md` (đoạn Context, dòng Tests) và `README.md` dòng 165 khớp code.
VERIFY: PASS
## Lưu ý
Lưu ý: nút Gỡ trong bảng Context bị xuống dòng thành "G / ỡ" ở độ rộng 1280px (cột hẹp), lỗi thẩm mỹ nhỏ, chưa sửa vì ngoài phạm vi task test/docs.

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
