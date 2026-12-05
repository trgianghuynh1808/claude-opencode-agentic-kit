# Task: T18 Backend GET /context và POST ghi CONTEXT_DIRS

APPROVED_BY_MANAGER

Verify mode: none
<!-- Backend + test unittest, chưa có giao diện (T19 làm giao diện) -->

## Mục tiêu
- `GET /api/p/<project>/context` trả danh sách mục context (kèm mục thư mục không còn tồn tại, `missing:true`); `POST` ghi lại khóa `CONTEXT_DIRS` trong `.agents/room.env` sau khi kiểm tra.
- Thêm hai route phụ cho giao diện: `GET .../context/check?path=` và `GET .../context/subrepos?path=`.
- Test unittest `dashboard/tests/test_context.py` cho T1 (danh sách + missing) và T2 (ghi đúng, giữ khóa khác, từ chối đường dẫn sai).

## Ý tưởng
- `dash_data.py`: một hàm `validate_context_item(raw_path, desc, project, seen)` dùng chung cho `context-set` và `context-check`; `cmd_context` gọi `python3 scripts/context-perm.py list` bằng subprocess rồi ghép với CONTEXT_DIRS thô để thêm mục missing theo đúng thứ tự.
- Ghi bằng `ro.set_env("CONTEXT_DIRS", "p1|d1;p2|d2")` (một dòng, ngăn cách `;`), kèm `ro.log_line` như `cmd_config_set`.
- `server.mjs`: thêm route cạnh `sub === "cost"`, POST theo mẫu `agents` (bodyOf, status 200 cho lỗi kiểm tra).

## Quyết định đã chốt
-

## Ngữ cảnh
- Chỉ sửa `dashboard/dash_data.py`, `dashboard/server.mjs`, tạo `dashboard/tests/test_context.py`. KHÔNG sửa `scripts/` (kể cả `scripts/context-perm.py`, `scripts/room-ops.py`).
- `dash_data.py`: chạy với cwd = thư mục project; `ro` = module `scripts/room-ops.py` đã load sẵn. `ro.ENVF = ".agents/room.env"` và `ro.BOARD` là đường dẫn TƯƠNG ĐỐI, nên test phải `os.chdir(tmp_project)`. `main(argv)` ở cuối file là chuỗi `elif c == "..."`; lệnh đọc stdin: `json.loads(sys.stdin.read() or "{}")` (xem `agents-set`). Mẫu ghi: `cmd_config_set` (dòng ~684): `ro.set_env(key, value)`, rồi `lines = ro.read_board(); ro.log_line(lines, "dashboard: ..."); ro.write_board(lines)`.
- `ro.set_env(key, value)` chỉ thay dòng đầu bắt đầu bằng `KEY=` và ghi `KEY="value"` một dòng. Nếu giá trị cũ của CONTEXT_DIRS trải nhiều dòng (`CONTEXT_DIRS="a\nb"`), các dòng nối tiếp sẽ bị bỏ lại. Vì vậy trước `set_env`, nếu thấy giá trị cũ nhiều dòng thì viết lại room.env bỏ phần nối tiếp (chỉ trong dash_data.py, giữ nguyên mọi khóa khác), hoặc đơn giản là đọc file, thay cả khối `^CONTEXT_DIRS="[^"]*"` bằng một dòng mới bằng regex `re.S` rồi ghi; khóa không có thì gọi `ro.set_env`.
- Đọc CONTEXT_DIRS thô: dùng cùng regex với `scripts/context-perm.py` `read_var`: `^\s*(?:export\s+)?CONTEXT_DIRS=(?:"([^"]*)"|'([^']*)'|(\S*))` (flag `re.M`) trên `.agents/room.env`; tách mục bằng `re.split(r"[\n;]+", v)`, bỏ dòng trống và dòng bắt đầu `#`, `path, _, desc = raw.partition("|")`, strip cả hai.
- `context-perm.py list` in JSON mảng `{path (đã realpath), name, description, git, branch, dirty, last, docs, graph}`; nó bỏ mục không tồn tại, trùng, hoặc là chính project. Gọi: `subprocess.run(["python3", os.path.join(KIT, "scripts", "context-perm.py"), "list"], capture_output=True, text=True, timeout=30)` (cwd là project vì dash_data chạy ở đó; script đọc `.agents/room.env` tương đối; biến môi trường `ROOM_ENV_FILE` cho phép đổi). Dùng `KIT` có sẵn trong dash_data (thư mục kit gốc).
- Ghép: với mỗi mục thô theo thứ tự, `real = realpath(expanduser(path))`; nếu `real` có trong kết quả `list` thì lấy mục đó (thêm `missing:False`, nhưng `description` giữ như `list` trả: nếu mô tả tay trống `list` tự suy từ package.json/README, chấp nhận); nếu `os.path.isdir(real)` là False thì thêm `{path: path thô, name: basename, description: mô tả thô, git:False, branch:"", dirty:0, last:"", docs:[], graph:False, missing:True}`; mục trùng hoặc là chính project (tồn tại nhưng `list` bỏ) thì bỏ qua. Kết quả `{"items": [...]}`.
- Luật `validate_context_item` (trả chuỗi lỗi tiếng Việt hoặc `None`), cwd project: path sau strip không rỗng; không chứa `;`, `|`, `"`, xuống dòng; phải bắt đầu `/` hoặc `~` (`~` đứng trước `/` hoặc đứng một mình); `real = os.path.realpath(os.path.expanduser(path))` phải `os.path.isdir`; `real != realpath(cwd)`; `real` chưa có trong tập `seen` (thêm vào khi hợp lệ); mô tả (đã strip) không chứa `"`, `;`, `|`, `\n`, `\r`. Đường dẫn lưu giữ nguyên dạng người dùng nhập (đã strip), không mở rộng `~`.
- `cmd_context_set(payload)`: `items = payload.get("items")` phải là list (không thì `{"ok":False,"error":"..."}`); kiểm tra từng mục (mục không phải dict -> lỗi); lỗi đầu tiên trả `{"ok":False,"error":f"Mục {i}: {lỗi}"}` (đánh số từ 1) và KHÔNG ghi gì; ghi chuỗi `";".join(path if not desc else f"{path}|{desc}")`; danh sách rỗng được phép (ghi `CONTEXT_DIRS=""`). Trả `{"ok":True,"count":n}`. Dòng board: `dashboard: CONTEXT_DIRS cập nhật (n thư mục).`
- `cmd_context_check(path)` -> `{"ok":bool,"path":path đã strip,"error":str}` (chỉ kiểm tra từng đường dẫn với `seen` rỗng; việc từ chối trùng với dòng đang có trong bảng do giao diện làm). Lệnh CLI: `context-check <path>`.
- `cmd_context_subrepos(path)`: `path` phải qua cùng kiểm tra đường dẫn/tồn tại (bỏ qua kiểm tra "chính project" cho thư mục cha, vì thư mục cha thường chứa project); lỗi -> `{"ok":False,"error":...,"dirs":[]}`; ngược lại liệt kê thư mục con TRỰC TIẾP (`os.scandir`, sắp theo tên, bỏ tên bắt đầu `.`) có `.git` (thư mục hoặc file) trừ chính project (so realpath): `{"ok":True,"dirs":[{"path": abs path (join(đường dẫn người dùng đã strip, tên con)), "name": tên}]}`. Lệnh CLI: `context-subrepos <path>`. Cách đơn giản: tách hàm con `check_path(raw, project, allow_project)` dùng chung.
- `server.mjs` (Node ESM; `py(project, args, input)` chạy `python3 -I dash_data.py ...args` với cwd project; `json(res, code, obj)`, `fail(res, code, msg)`, `bodyOf(req)`; `url.searchParams` có sẵn trong khối `/api/p/...`). Thêm ngay sau dòng `sub === "cost"` (~461):
  ```js
  if (sub === "context" && method === "GET") return json(res, 200, await py(project, ["context"]));
  if (sub === "context" && method === "POST") { const b = await bodyOf(req); if (!Array.isArray(b.items)) return fail(res, 400, "thiếu danh sách items"); return json(res, 200, await py(project, ["context-set"], JSON.stringify({ items: b.items }))); }
  if (sub === "context/check" && method === "GET") return json(res, 200, await py(project, ["context-check", String(url.searchParams.get("path") || "")]));
  if (sub === "context/subrepos" && method === "GET") return json(res, 200, await py(project, ["context-subrepos", String(url.searchParams.get("path") || "")]));
  ```
  Chú ý: đường dẫn `path` truyền thành đối số riêng của execFile (không qua shell) nên an toàn; nếu `path` rỗng thì `py` vẫn nhận đối số rỗng, `main` dùng `a[0] if a else ""`.
- Cập nhật docstring đầu `dash_data.py`: thêm 4 dòng cho `context`, `context-set`, `context-check`, `context-subrepos`, và sửa câu cuối "the only writes are ..." thêm `context-set`.
- Sự thật để test: `dash_data.py` import được bằng `importlib.util` (như `test_cost.py` làm với `cost.py`); import nó chạy `load_room_ops()` nên cần chạy từ repo thật là được. Mỗi test `os.chdir(tmp)` rồi trả lại cwd trong `tearDown`. Tạo project tạm bằng `tempfile.mkdtemp()`: `proj/.agents/room.env`, `proj/.agents/board.md` (nội dung tối thiểu `# Board\n\n## Activity Log\n\n`), repo mẫu: `git init` trong một thư mục tạm khác với một commit (hoặc chỉ thư mục thường: `list` vẫn trả git:False, đủ cho T1; ít nhất một mục là repo git thật để kiểm tra `git:True` và `branch`). `cmd_context()` gọi `context-perm.py` bằng subprocess nên cwd phải là project. Dùng tên thư mục tạm duy nhất mỗi lần chạy, dọn bằng `shutil.rmtree`. Không đụng `.agents/room.env` thật của repo.
- Chỗ dễ nhầm: `scripts/context-perm.py` mô tả dùng `realpath` cho `path` nên trên macOS `/tmp` có thể ra `/private/tmp`; trong test so sánh bằng `os.path.realpath`. Mục missing giữ nguyên path thô (chưa realpath).

## Plan
- [x] 1. [vừa] `dashboard/dash_data.py` → thêm `read_context_raw()`, `check_path()`, `validate_context_item()`, `cmd_context()`, `cmd_context_set(payload)`, `cmd_context_check(path)`, `cmd_context_subrepos(path)` (đặt gần `cmd_config_set`), đăng ký `context`, `context-set`, `context-check`, `context-subrepos` trong `main()`, cập nhật docstring đầu file. Chạy `python3 -m py_compile dashboard/dash_data.py`.
- [x] 2. [dễ] `dashboard/server.mjs` → thêm 4 route `context`, `context-set` (POST), `context/check`, `context/subrepos` ngay sau dòng `sub === "cost"`. Chạy `node --check dashboard/server.mjs`.
- [x] 3. [vừa] `dashboard/tests/test_context.py` → viết unittest cho T1 và T2 theo mục Test cases, rồi chạy `python3 dashboard/tests/test_context.py`.

## Test cases
- [x] T1. Danh sách + missing — `cmd_context()` trả đúng mục theo thứ tự CONTEXT_DIRS, thư mục thiếu có `missing:true` — dashboard/tests/test_context.py
  - Setup: project tạm có `.agents/room.env` với `CONTEXT_DIRS="<repoA>|Repo A;<dirThiếu>|đã xóa;<dirB>"`; `repoA` là git repo tạm (có 1 commit), `dirB` là thư mục thường, `dirThiếu` không tồn tại; cwd = project.
  - Steps: 1. `os.chdir(project)` · 2. gọi `cmd_context()`.
  - Assert: 3 mục theo đúng thứ tự A, thiếu, B; mục A: `missing False`, `git True`, `description "Repo A"`, `branch` khác rỗng, `path == realpath(repoA)`; mục thiếu: `missing True`, `path` bằng chuỗi thô, `description "đã xóa"`; mục B: `missing False`, `git False`. Khi room.env không có CONTEXT_DIRS: `items == []`.
- [x] T2. Ghi đúng, giữ khóa khác, từ chối sai — `cmd_context_set` — dashboard/tests/test_context.py
  - Setup: project tạm, room.env có `APP_PORT="3003"` và `CONTEXT_DIRS="cũ"` (một dòng, có thể thêm một giá trị cũ nhiều dòng ở ca phụ), hai thư mục tạm `d1`, `d2`.
  - Steps: 1. `cmd_context_set({"items":[{"path":d1,"description":" mô tả 1 "},{"path":d2,"description":""}]})` · 2. đọc room.env · 3. lần lượt gọi với đầu vào xấu: đường dẫn tương đối `"rel/dir"`, đường dẫn không tồn tại, trùng (`d1` hai lần, và `d1` với `d1 + "/"`), chính project (`os.getcwd()`), mô tả có `"`, mô tả có `\n`, đường dẫn hoặc mô tả có `;` hoặc `|`, `items` không phải list · 4. đọc lại room.env · 5. gọi `cmd_context_check(d1)` và `cmd_context_check("rel")`; gọi `cmd_context_subrepos(parent)` với `parent` chứa một repo con có `.git`, một thư mục thường và một thư mục ẩn.
  - Assert: bước 1 trả `ok True`; room.env có đúng dòng `CONTEXT_DIRS="<d1>|mô tả 1;<d2>"` (một lần, mô tả đã strip) và vẫn có `APP_PORT="3003"`; mỗi đầu vào xấu trả `ok False`, `error` không rỗng; sau các lần lỗi room.env không đổi so với sau bước 1; board.md có dòng chứa `CONTEXT_DIRS`; check d1 `ok True`, check "rel" `ok False`; subrepos `ok True` và `dirs` chỉ gồm repo con có `.git` (name đúng); với giá trị cũ nhiều dòng thì sau ghi room.env chỉ còn một khối `CONTEXT_DIRS=` và không còn dòng mồ côi.

## Trạng thái hiện tại
<!-- Không có giao diện trong task này nên không cần dòng Selectors. -->
- Bước 1 xong: `dashboard/dash_data.py` có `read_context_raw`, `check_path`, `validate_context_item`, `cmd_context`, `cmd_context_set`, `cmd_context_check`, `cmd_context_subrepos`, đã đăng ký 4 lệnh trong `main()` và cập nhật docstring. `python3 -m py_compile dashboard/dash_data.py` OK; chạy thử tay trên project tạm (context-set giữ khóa khác, gộp giá trị cũ nhiều dòng, context, context-check, context-subrepos) đúng.
- Lưu ý: repo không có package.json nên `npm run typecheck` không tồn tại; bước này chỉ chạy `py_compile` theo plan. Chưa có spec (bước 3).
- Bước 2 xong: `dashboard/server.mjs` đã thêm 4 route `context` (GET), `context` (POST), `context/check`, `context/subrepos` ngay sau `sub === "cost"`/trước `plans`. `node --check dashboard/server.mjs` OK.
- Selectors: không có (route API, không có giao diện).
- Lưu ý: `npm run typecheck` không chạy được vì repo không có `package.json` (lỗi ENOENT); bước này không có spec Playwright nên chỉ dùng `node --check`. Cần Tech Lead quyết định có thêm script typecheck không.
- Docs checked: no change needed (route backend, chưa có giao diện; docs/dashboard.md không liệt kê từng route REST; sẽ xem lại ở T19).
- Bước 3 xong: `dashboard/tests/test_context.py` (5 test unittest, T1 và T2) PASS. Selectors: không có (không có giao diện).

## Test status
- Lần chạy cuối: bước 3, `python3 dashboard/tests/test_context.py` -> 5 test OK; `npm run typecheck` lỗi ENOENT (không có package.json)
- Kết quả từng test:
  - T1: PASS (test_order_and_missing, test_no_key)
  - T2: PASS (test_set, test_set_multiline_old_value, test_check_and_subrepos)
- Fail chi tiết:

## Verify
<!-- Verify mode none: bỏ qua. -->

## Lưu ý
-

## Đã thử mà không được
-

## Số liệu
- Quota Claude:
- Quota Go:
- Số lần tự sửa:
- Model dùng:
