# Task: T13 — chi phí việc plan tính vào Planner + popup tổng chi phí mọi project

APPROVED_BY_MANAGER

Verify mode: light

## Mục tiêu
- Trang Chi phí của project: mọi lượt AI phục vụ việc plan (lên/sửa plan, hỏi đáp `/plan`, Manager "tổng hợp" câu trả lời `/plan`) tính vào nhóm **Planner**, không còn rơi vào Manager/Khác.
- Thêm nút ở thanh bên mở popup xem **tổng chi phí của các agent trên tất cả project**, có bộ lọc khoảng thời gian và agent như trang Chi phí từng project.

## Ý tưởng
- `dashboard/cost.py`: đổi cách phân loại (nhãn usage.log và câu mở đầu của session OpenCode) để việc plan thuộc `planner`; bỏ agent `ask`.
- Server thêm `GET /api/cost`: chạy `cost` của từng project song song, gộp bằng hàm thuần `mergeCosts` (file riêng để test được).
- Frontend: nút "💰 Chi phí tất cả project" ở sidebar mở modal: tiles, chi phí theo project / agent / ngày / kênh, bảng theo model.

## Quyết định đã chốt
-

## Ngữ cảnh
- Nguyên nhân sai: `dashboard/cost.py` `_usage_kind(row)` kiểm tra `role == "manager"` trước nên row `{"role":"manager","label":"plan: tổng hợp"}` thành `manager`; nhãn `"plan: tìm hiểu"` thành `ask`. Với session trong OpenCode DB, `_classify_session(text)` chỉ biết `"luật lên plan"` (planner) và `"LẦN LƯỢT"` (dev), còn lại là `other`. Câu mở đầu thật của session hỏi đáp: `"Bạn là Planner (Claude Code) ở CHẾ ĐỘ PLAN: ..."`; của Manager tổng hợp: `"Bạn là Manager (PM) của dự án. Người dùng đang hỏi bạn ở CHẾ ĐỘ PLAN. ..."`. Cả hai chứa `CHẾ ĐỘ PLAN`.
- Nhãn trong `.agents/logs/usage.log` (do `scripts/manager-loop.sh` ghi): `"plan: tìm hiểu"` (role planner), `"plan: tổng hợp"` (role manager), `"T01 lên plan"`, `"sửa plan"`, `"tách task"` (planner), `"T01 verify, review, merge"` (techlead).
- `cost.py` hiện có: `AGENTS = [("planner",..),("dev",..),("techlead",..),("manager",..),("ask","Hỏi đáp /plan"),("other","Khác")]`, `GROUPS = {"planner":("planner",),"dev":("dev",),"techlead":("techlead",),"rest":("manager","ask","other")}`. `_task_of(kind, text)` cho kind khác dev lấy `\bT(\d+)\b` trong text: với session `CHẾ ĐỘ PLAN` (không phải việc của một task) phải trả `""`, tránh gán nhầm task.
- `compute(dd, rng, agent)` trả dict: `totals` {calls,input,output,cache_read,cache_write,est,billed,unpriced,cache_hit,avg_sec,key}, `channels[]`, `agents[]` {key,label,calls,input,output,cache_read,cache_write,est,cache_hit}, `models[]` {key,channel,...cùng trường}, `days[]`, `per_day_agent{day:{agent:usd}}`, `per_day_channel`, `notes[]`, `now`, `range`, `agent`. Chạy với cwd = thư mục project (DB lọc theo `os.getcwd()`).
- `dashboard/server.mjs`: `py(project, ["cost", range, agent])` chạy `dash_data.py` với `cwd: project.path`; `rooms()` trả `[{name, path, ...}]`; route project nằm ở `/api/p/<name>/cost` (dòng ~451, range hợp lệ `24h|7d|30d|all`, agent hợp lệ `planner|dev|techlead|rest`). Route mới `/api/cost` phải đặt cạnh `/api/projects` (trước khối `/api/p/`), cùng quy tắc xác thực sẵn có của file. Bỏ qua project có thư mục không tồn tại hoặc `py` lỗi: đưa vào `projects[]` với `error`, đừng làm hỏng cả popup.
- Frontend `dashboard/public/app.js`: `costView` (~dòng 767) là mẫu để bắt chước (filters `[data-r]`, `[data-a]`, helper `usd`, `tile`, `card`, `hbars`, `columns`, `table`, `legend`, `AGENT_COLOR`, `AGENT_NAME`, `CH_NAME`); `renderSide()` (~dòng 96) dựng sidebar, handler click chung `document.addEventListener("click", ...)` dùng `[data-go]`. Có chỗ liệt kê `ask`: `AGENT_COLOR`, `AGENT_NAME`, các mảng `["manager","ask","other"]` và chữ "Manager, hỏi đáp, khác" (ở bộ lọc, tile, `gname`): đổi thành `["manager","other"]` / "Manager, khác". CSS ở `dashboard/public/style.css` (biến `--bg2`, `--line`, `.btn`, `.filters`, `.tiles`, `.vcard`, `.vgrid`; tooltip `#vt` z-index 60, `#toasts` z-index 50).
- `mergeCosts(parts)` (file mới `dashboard/costmerge.mjs`, ESM, không import gì): `parts = [{name, data}]`, `data` là kết quả `compute` hoặc `{error}`. Trả `{now, range, agent, totals:{calls,input,output,cache_read,cache_write,est,unpriced,cache_hit}, projects:[{name,est,calls,error?}] sắp xếp est giảm dần, agents:[{key,label,calls,est,...}], channels:[{key,calls,est}], models:[{key,channel,calls,est,input,output,cache_read,cache_write,unpriced}] sắp xếp est giảm dần, days (hợp, sắp xếp), per_day_agent:{day:{agent:usd}}, notes}`. Cộng các số, gộp theo `key`; `cache_hit = round(100*cache_read/(input+cache_read+cache_write),1)` tính lại từ tổng (0 nếu mẫu bằng 0). Không đặt `avg_sec`.
- Không có Playwright hay test hook trong repo này: test bằng script thuần (python và `node --test`). Verify mở dashboard bằng `playwright-cli` trên cổng riêng (`DASH_PORT=4799 dashboard/dashboard.sh`... không dùng; chạy trực tiếp `DASH_PORT=4799 node dashboard/server.mjs` rồi lấy token ở `dashboard/.token`), không đụng dashboard của người dùng trên cổng 4777.
- Trang Agents (`dash_data.py` `role_of_usage`) vẫn gom "plan: tổng hợp" vào thẻ vai MANAGER: đó là thẻ cấu hình theo vai/model, KHÔNG sửa trong task này.

## Plan
- [x] 1. [vừa] `dashboard/cost.py` → `_classify_session`, `_task_of`, `_usage_kind`, `AGENTS`, `GROUPS`, docstring: chuỗi `CHẾ ĐỘ PLAN` (và `luật lên plan`) → `planner` (task `""` cho loại `CHẾ ĐỘ PLAN`); `_usage_kind` kiểm tra nhãn `plan: tổng hợp` / `plan: tìm hiểu` / lên-sửa plan / tách task TRƯỚC khi xét `role == "manager"`, tất cả trả `planner`; bỏ `ask` khỏi `AGENTS` và `GROUPS["rest"]` (còn `("manager","other")`). Cập nhật `dashboard/public/app.js` chỗ nhắc `ask` / "hỏi đáp" như mục Ngữ cảnh. Chạy: `python3 -c "import ast,sys;ast.parse(open('dashboard/cost.py').read())"` và `node --check dashboard/public/app.js`.
- [x] 2. [vừa] `dashboard/costmerge.mjs` (mới) → `export function mergeCosts(parts)` theo mục Ngữ cảnh; `dashboard/server.mjs` → thêm `import { mergeCosts } from "./costmerge.mjs"` và route `GET /api/cost?range=&agent=` (validate như route project, chạy `py` song song cho mọi project có thư mục, lỗi từng project vào `projects[].error`). Chạy: `node --check dashboard/server.mjs`.
- [x] 3. [khó] `dashboard/public/app.js` → thêm nút `#allcost-btn` "💰 Chi phí tất cả project" trong `renderSide()` (dưới danh sách Projects, hiện ở mọi trang) và hàm `allCostModal()` mở modal `#allcost-modal` (overlay + hộp cuộn, đóng bằng nút ✕, phím Esc hoặc bấm nền): bộ lọc range (`24h/7d/30d/all`) và agent (`all/planner/dev/techlead/rest`) giống `costView`, nhớ lựa chọn trong `sessionStorage` với khoá `coall:*`, gọi `GET /api/cost`; hiển thị tiles (tổng ước tính, Claude API, số lượt, số project), `hbars` theo project (project lỗi ghi chú nhỏ), `hbars` theo agent, `columns` theo ngày (4 nhóm Planner/Dev/Tech Lead/Manager+khác), bảng theo model. Mọi chuỗi từ dữ liệu đi qua `esc()`; dọn listener Esc khi đóng. `dashboard/public/style.css` → thêm style modal (z-index 40, dưới `#toasts` 50 và `#vt` 60). Cuối bước ghi dòng `Selectors:` vào "Trạng thái hiện tại". Chạy: `node --check dashboard/public/app.js`.
- [x] 4. [vừa] `dashboard/tests/test_cost.py` (mới) và `dashboard/tests/costmerge.test.mjs` (mới) → viết T1 và T2 trong "Test cases"; `test_cost.py` nạp `dashboard/cost.py` bằng `importlib.util.spec_from_file_location` (cost.py chỉ import thư viện chuẩn). Chạy: `python3 dashboard/tests/test_cost.py` rồi `node --test dashboard/tests/costmerge.test.mjs`.
- [x] 5. [dễ] `docs/dashboard.md` → thêm vài dòng mô tả trang Chi phí (việc plan gồm hỏi đáp và tổng hợp tính vào Planner) và popup tổng chi phí mọi project (nút ở sidebar, bộ lọc, nguồn dữ liệu), cạnh đoạn nói về Analyze. Đối chiếu `README.md` dòng 165 (bảng tính năng Dashboard) và thêm "chi phí" nếu chưa có.

## Test cases
- [x] T1. Phân loại việc plan vào Planner — kiểm tra `_usage_kind`, `_classify_session`, `GROUPS`, `AGENTS` — dashboard/tests/test_cost.py
  - Setup: nạp `dashboard/cost.py` bằng importlib, không cần DB hay room.
  - Steps: 1. gọi `_usage_kind` với `{"role":"manager","label":"plan: tổng hợp"}`, `{"role":"planner","label":"plan: tìm hiểu"}`, `{"role":"planner","label":"T01 lên plan"}`, `{"role":"manager","label":"việc khác"}`, `{"role":"techlead","label":"T01 verify, review, merge"}` · 2. gọi `_classify_session` với chuỗi bắt đầu `"Bạn là Manager (PM) của dự án. Người dùng đang hỏi bạn ở CHẾ ĐỘ PLAN."`, chuỗi chứa `"luật lên plan"`, chuỗi chứa `"LẦN LƯỢT"`, chuỗi `"Dùng công cụ Read đọc file"` · 3. đọc `GROUPS`, `AGENTS`.
  - Assert: bước 1 lần lượt `planner, planner, planner, manager, techlead`; bước 2 lần lượt `planner, planner, dev, other`; `GROUPS["rest"] == ("manager","other")`; không còn khoá `ask` trong `AGENTS`; `_task_of` của session `CHẾ ĐỘ PLAN` chứa "T05" trong text trả `""`.
- [x] T2. Gộp chi phí nhiều project — kiểm tra `mergeCosts` cộng đúng và chịu được project lỗi — dashboard/tests/costmerge.test.mjs
  - Setup: hai object `data` giả (đủ trường theo mục Ngữ cảnh): project `a` (planner est 1.0 / 2 lượt, dev est 2.0 / 3 lượt, ngày `2026-12-04`, input 100, cache_read 300, cache_write 0), project `b` (planner est 0.5 / 1 lượt, ngày `2026-12-05`, input 100, cache_read 100, cache_write 0), và một phần `{name:"c", data:{error:"x"}}`.
  - Steps: 1. `mergeCosts([a, b, c])`.
  - Assert: `totals.est == 3.5`, `totals.calls == 6`; `agents` planner est 1.5 / calls 3, dev est 2.0; `projects` có 3 phần tử, thứ tự `a, b, c`, phần `c` có `error`; `days` là `["2026-12-04","2026-12-05"]`; `per_day_agent["2026-12-04"].planner == 1.0`; `totals.cache_hit == 66.7` (400/600).

## Trạng thái hiện tại
<!-- Tiến độ từng bước. Bước tạo/đổi giao diện ghi thêm MỘT dòng: Selectors: ... -->
Bước 1 xong: `dashboard/cost.py` phân loại việc plan vào planner, bỏ `ask`; `dashboard/public/app.js` bỏ `ask` ở phần Chi phí. Repo không có `npm run typecheck` (không có package.json), chỉ chạy `ast.parse` và `node --check` như plan. Các chỗ `ask` ở trang Agents/Plan (KIT_NAME, `nm`) giữ nguyên vì không thuộc trang Chi phí.
Bước 2 xong: `dashboard/costmerge.mjs` (mới, `mergeCosts`) và route `GET /api/cost?range=&agent=` trong `dashboard/server.mjs` (đặt trước `/api/default`, sau `/api/projects` GET; dùng xác thực chung của server; project lỗi hoặc thiếu thư mục vào `projects[].error`). `node --check dashboard/server.mjs` và `dashboard/costmerge.mjs` đều OK. Chưa có file test (T1, T2 ở bước 4); chỉ chạy thử tay `mergeCosts` với dữ liệu của T2 cho ra đúng est 3.5, calls 6, cache_hit 66.7.
Bước 3 xong: nút `#allcost-btn` trong `renderSide()` (dưới nút Tạo project, hiện ở mọi trang) mở `allCostModal()` (`dashboard/public/app.js`) với modal `#allcost-modal`: bộ lọc range/agent nhớ trong `sessionStorage` (`coall:range`, `coall:agent`), gọi `GET /api/cost`, hiển thị tiles, hbars theo project / agent / kênh, cột theo ngày, bảng theo model; đóng bằng ✕, Esc hoặc bấm nền, listener Esc và resize được gỡ khi đóng. Style modal ở cuối `dashboard/public/style.css` (z-index 40). `node --check dashboard/public/app.js` OK. Chưa mở trên trình duyệt (để Verify).
Selectors: #allcost-btn (sidebar), #allcost-modal, .modal-box, #allcost-close, #allcost-ranges [data-r], #allcost-agents [data-a], #allcost-stat, #allcost-body, #ac-proj, #ac-agent, #ac-day, #ac-chan, #ac-model, .allcost-tiles (dashboard/public/app.js, dashboard/public/style.css)
Bước 4 xong: viết `dashboard/tests/test_cost.py` (T1, nạp `cost.py` bằng importlib) và `dashboard/tests/costmerge.test.mjs` (T2); cả hai chạy PASS ngay lần đầu, không sửa code app.
Bước 5 xong: `docs/dashboard.md` có đoạn **Chi phí** (ngay sau đoạn Analyze): trang Chi phí theo project, việc plan tính vào Planner, nút sidebar và popup tất cả project (`GET /api/cost`, bộ lọc nhớ trong phiên). `README.md` dòng 165 (dòng Dashboard): thêm "cost (Chi phí) per project and for all projects". Docs checked: `docs/operations.md`, `docs/single-project.md` không mô tả trang Chi phí nên không đổi. Lưu ý: dòng 165 README là bảng mục lục hướng dẫn, không phải bảng tính năng như plan ghi; đã sửa đúng dòng Dashboard trong bảng đó.
Lưu ý: Board còn T14 và T15 mô tả gần như cùng việc (T14 = gom chi phí plan vào Planner, T15 = trang tổng chi phí mọi project). Task này đã làm cả hai ý, nên T14/T15 có thể trùng và dễ xung đột ở `dashboard/cost.py` và `dashboard/public/app.js` nếu chạy song song: nên huỷ hoặc làm sau khi T13 vào staging.

## Test status
- Lần chạy cuối: bước 4: `python3 dashboard/tests/test_cost.py` (OK, 4 test) và `node --test dashboard/tests/costmerge.test.mjs` (pass 1, fail 0). Repo không có `npm run typecheck` và Playwright.
- Kết quả từng test:
  - T1: PASS (dashboard/tests/test_cost.py, 4 test)
  - T2: PASS (dashboard/tests/costmerge.test.mjs, 1 test)
- Fail chi tiết:

## Verify
Mode light. Đọc diff `staging...HEAD`: không có lỗi chặn; docs (README, docs/dashboard.md) đã cập nhật.
- T1 `python3 dashboard/tests/test_cost.py`: PASS (4 test). T2 `node --test dashboard/tests/costmerge.test.mjs`: PASS. `node --check` server.mjs và app.js: OK.
- Dashboard chạy riêng cổng 4799 (token và data dir tạm ở /tmp/opencode), không đụng cổng 4777. `GET /api/cost?range=all` trả tổng 2 project, est $64.60.
- Popup: bấm `#allcost-btn` mở modal, tiles/hbars theo project/agent/ngày hiển thị đúng, console không lỗi: PASS. Ảnh: `.agents/screenshots/task-13-allcost-popup.png`.
- Lọc agent Planner đổi tổng thành $18.92 (khớp thanh Planner); Esc đóng popup: PASS.
- Đã đóng trình duyệt và tắt server cổng 4799 do mình khởi động.

VERIFY: PASS

## Lưu ý

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
