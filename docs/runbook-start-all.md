# Runbook: bật lại toàn bộ (tea party + dashboard + bridge + daemon phòng)

Dùng khi nói "start lại room tea và agent dashboard". Làm **đủ 4 thành phần**. Thiếu bridge thì Telegram không nhận tin;
thiếu **daemon phòng** (manager + watcher) thì bridge nhận tin nhưng không agent nào làm việc.

| Thành phần | Chạy bằng | Tên | Cổng |
|---|---|---|---|
| Agent dashboard | tmux | `agent-dashboard` | 4777 (127.0.0.1) |
| Tea party (room) | tmux | `tea-party` | 5173 (client), 2567 (server) |
| Bridge bot | pm2 | `agent-bridge` | không có (Telegram long-poll) |
| Daemon phòng (agent) | pm2 | `room-tea-party-two-player-manager`, `...-watcher` | không có |

Đường dẫn gốc: `/home/administrator/Documents/projects/me`

## 0. Node: phải dùng v20.19.5

Node mặc định là 20.9.0, **client của tea party sẽ crash** (`styleText` not exported từ `node:util`,
Vite/rolldown cần ≥ 20.12). Luôn đặt PATH trước khi chạy tea party và bridge:

```bash
export PATH=$HOME/.nvm/versions/node/v20.19.5/bin:$PATH
```

## 1. Kiểm tra cái gì đang chạy

```bash
tmux ls                     # mong đợi: agent-dashboard, tea-party
pm2 list                    # mong đợi: agent-bridge + 2 process room-* online
kit status                  # phòng phải "chạy"
ss -ltn | grep -E "4777|5173|2567"
```

## 2. Bật từng thành phần

```bash
# Dashboard (tự tạo token lần đầu, in URL kèm token)
claude-opencode-agentic-kit/dashboard/dashboard.sh start

# Tea party: nếu session cũ còn thì kill trước để restart sạch
tmux kill-session -t tea-party 2>/dev/null
cd tea-party-two-player
tmux new-session -d -s tea-party "export PATH=\$HOME/.nvm/versions/node/v20.19.5/bin:\$PATH; npm run dev"

# Bridge (pm2 nếu có; tự build lần đầu)
claude-opencode-agentic-kit/bridge-bot/bridge.sh start

# Daemon phòng: BẮT BUỘC để agent phản hồi (chạy trong thư mục project của phòng)
cd tea-party-two-player
claude-opencode-agentic-kit/scripts/agent-room.sh start
kit status    # cột CHẠY phải là "chạy", TỰ ĐỘNG là "BẬT"
```

Muốn restart (không chỉ start) dashboard/bridge: chạy `... stop` rồi `... start`.
`start` khi đã chạy chỉ in "đã chạy" và không làm gì.

## 3. Xác minh (bắt buộc, không báo xong khi chưa kiểm)

```bash
sleep 10
ss -ltn | grep -E "4777|5173|2567"          # phải thấy đủ 3 cổng
tmux capture-pane -p -t tea-party | tail    # server Colyseus lên, không có lỗi client
claude-opencode-agentic-kit/bridge-bot/bridge.sh status
pm2 logs agent-bridge --lines 15 --nostream # phải có "Bridge bot up"
```

Nếu session tmux biến mất ngay sau khi tạo = process crash. Chạy thẳng `timeout 15 npm run dev`
để xem lỗi (thường là sai phiên bản Node, xem bước 0).

## 4. Báo lại cho người dùng

- URL dashboard: `dashboard.sh url` (có token, đừng dán token ra nơi công khai).
- Tea party: `http://localhost:5173`. Admin portal: `http://localhost:2567/portal` (cần `ADMIN_TOKEN`).
- Bridge: room trong `bridge-bot/rooms.json` (hiện: topic 6 → `tea-party-two-player`).
  Bảo người dùng nhắn thử vào topic đó để kiểm tra phản hồi.

## Lệnh hữu ích

| Việc | Lệnh |
|---|---|
| Xem log tea party | `tmux attach -t tea-party` (thoát: Ctrl+B rồi D) |
| Xem log dashboard | `dashboard/dashboard.sh logs` |
| Xem log bridge | `pm2 logs agent-bridge` |
| Tắt hết | `dashboard.sh stop; bridge.sh stop; tmux kill-session -t tea-party` |

## Lưu ý đã gặp

- `saveImage failed: fetch failed` trong error log của bridge chỉ liên quan việc lưu ảnh, không chặn nhắn tin.
- Bridge online mà phòng "dừng" = tin nhắn vào hộp thư nhưng không ai xử lý (đã gặp).
- Sau khi reboot máy, cả 3 đều tắt (tmux/pm2 không tự khởi động lại): làm lại từ bước 2.
- `kit upgrade` chỉ chạy khi phòng rảnh: không task `in_progress`, AUTO_MODE tắt, **cây git sạch** (commit `.agents/config.sh` và `CLAUDE.md`/`AGENTS.md` trước). Nó tự dừng phòng, nâng cấp, restart bridge và bật lại phòng. Task `in_progress` luôn chặn, kể cả `KIT_UPGRADE_FORCE=1`.
- Dừng tạm giữa chừng: `python3 .agents/bin/room-ops.py stop` rồi `resume` (chạy trong thư mục project). Dừng bằng `agent-room.sh stop` mà không `room-ops.py stop` có thể làm preflight tắt AUTO_MODE ("watcher không chạy"). Sau khi chạy lại, kiểm tra `kit status` cột TỰ ĐỘNG là "BẬT".
- Tea party: verify chỉ chạy các spec liên quan chức năng, không chạy cả bộ `npx playwright test` (khoảng 130 test, 10-25 phút, làm máy quá tải). Quy tắc nằm ở `CLAUDE.md` dòng Verify và `AGENTS.md` mục Testing Rules của project.
- Kết quả đã xác nhận (tea party, 05/12/2026): sau khi Tech Lead chỉ chạy spec liên quan, máy không còn quạt gào (theo người dùng) và tải trung bình 15 phút giảm từ 8,25 xuống 3,4 trên 12 lõi (đo lúc phòng rảnh, chưa đo ngay giữa lúc verify). Quy tắc này nay nằm cả trong `template/CLAUDE.md` và `template/AGENTS.md` của kit, nên phòng mới tạo bằng `kit new/add` sẽ có sẵn; phòng cũ phải tự sửa `CLAUDE.md` mục Autopilot (`kit upgrade` chỉ cập nhật mục AUTO_MODE).
- Chọn model theo bậc trong `.agents/config.sh`: model phải **dùng được với tài khoản ChatGPT** (`gpt-5.4-mini` hiện báo "not supported"), nên thử nhanh bằng `opencode run --model <id> "<việc đọc file nhỏ>"` trước khi ghi vào config. Nếu bậc thấp fail, kit leo lên bậc kế (luna → terra → sol), nên bậc quá yếu có thể làm tốn hơn.

