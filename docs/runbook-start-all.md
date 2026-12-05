# Runbook: bật lại toàn bộ (tea party + dashboard + bridge)

Dùng khi nói "start lại room tea và agent dashboard". Làm **đủ 3 thành phần**, đừng bỏ bridge:
không có bridge thì Telegram không có phản hồi.

| Thành phần | Chạy bằng | Tên | Cổng |
|---|---|---|---|
| Agent dashboard | tmux | `agent-dashboard` | 4777 (127.0.0.1) |
| Tea party (room) | tmux | `tea-party` | 5173 (client), 2567 (server) |
| Bridge bot | pm2 | `agent-bridge` | không có (Telegram long-poll) |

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
pm2 list                    # mong đợi: agent-bridge online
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
- Sau khi reboot máy, cả 3 đều tắt (tmux/pm2 không tự khởi động lại): làm lại từ bước 2.
