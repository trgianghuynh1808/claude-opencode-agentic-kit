# Profile model: chuyển nhanh giữa OpenAI Plus và Claude API

Dùng khi muốn đổi nhà cung cấp cho **Dev** (OpenCode viết code) và **Plan** (khi `PLAN_ENGINE=opencode`) chỉ bằng một lệnh, rồi theo dõi chi phí sát sao. Tech Lead (verify/review/merge) vẫn chạy bằng Claude Code với gói claude.ai của bạn; **không** dùng API key này.

| Việc | Lệnh |
|---|---|
| Xem profile và cái đang dùng | `model-profile list` · `model-profile show` |
| Kiểm tra đã đăng nhập chưa | `model-profile check claude-api` |
| Xem trước thay đổi | `model-profile use claude-api --dry-run` |
| **Chuyển sang Claude API** | `model-profile use claude-api` |
| **Quay về OpenAI (khẩn cấp)** | `model-profile use openai` |
| Chi phí hôm nay | `cost-report --provider anthropic` |
| Chi phí một khoảng (vd một task) | `cost-report --from "2026-12-05 10:30" --to "2026-12-05 11:15"` |
| Cảnh báo theo ngưỡng | `cost-report --provider anthropic --limit 5` (thoát mã 2 nếu tới 5 USD) |

Chạy trong thư mục project của phòng, hoặc thêm `--project <đường dẫn>`. Hai lệnh được liên kết vào `~/.local/bin` từ `scripts/model-profile.py` và `scripts/cost-report.py` của kit. Máy khác: `ln -s <kit>/scripts/model-profile.py ~/.local/bin/model-profile` (và `cost-report`).

## 1. Chuẩn bị key an toàn (key công ty)

1. **Tạo workspace riêng** trong Claude Console cho việc này (vd `kit-dev`) và tạo key **trong workspace đó**, không dùng key của workspace mặc định. Đặt **Monthly spend limit** cho workspace ở https://platform.claude.com/spending/spend-limits và bật **email notifications** (nếu tổ chức tính tiền trực tiếp với Anthropic). Đây là chốt chặn thật; công cụ trong tài liệu này chỉ cảnh báo, không tự chặn Anthropic.
2. **Nhập key bằng OpenCode, không dán vào chat, không để trong file hay repo:**
   `opencode auth login` → chọn **Anthropic** → dán key. Key nằm ở `~/.local/share/opencode/auth.json` (quyền `-rw-------`). Watcher của phòng (pm2) đọc từ đó, nên không cần cấu hình thêm.
3. **Đừng `export ANTHROPIC_API_KEY=...`** trong shell hay pm2. Claude Code (Tech Lead) cũng đọc biến này và sẽ **tính tiền vào key công ty** thay vì gói claude.ai của bạn.
4. Kiểm tra: `opencode auth list` phải có dòng `Anthropic api`, và `model-profile check claude-api` báo "Dùng được".
5. Hết thử thì thu hồi: xóa key ở Console, rồi `opencode auth logout` (chọn Anthropic).

## 2. Profile là gì

`.agents/profiles.json` trong project (không chứa key). Mỗi profile có model cho `[dễ] [vừa] [khó]`, luật theo thư mục (`client/`, `server/`, `tests/`) và `plan_model`. `model-profile use` chỉ sửa **các dòng model** trong `.agents/config.sh` và `PLAN_MODEL` trong `.agents/room.env`, đúng chỗ trang Agents của dashboard cũng ghi, và giữ nguyên chú thích. Trước khi sửa nó sao lưu bản cũ vào `.agents/profiles.bak/<giờ>/`, rồi ghi tên profile vào `.agents/profile`.

| Profile | [dễ] | [vừa] | [khó] | `client/` `server/` | `tests/` | Plan |
|---|---|---|---|---|---|---|
| `openai` | gpt-5.6-luna | gpt-5.6-terra | gpt-6.2-sol | sol / terra | luna | gpt-6.2-sol |
| `claude-api` | claude-haiku-5-5 | claude-sonnet-5-5 | claude-sonnet-5-5 | sonnet | haiku | claude-sonnet-5-5 |

Mẫu `claude-api` **không dùng Opus** để giữ chi phí; muốn đổi thì sửa `profiles.json` rồi `model-profile check claude-api`.

Hiệu lực: từ bước kế tiếp của phòng, không cần restart. Task đang chạy dở sẽ dùng model mới ở bước sau. Nếu bậc đầu fail, kit leo lên bậc kế **trong cùng danh sách** (luôn là model của profile đang dùng).

An toàn tích hợp: `use` **từ chối** nếu provider chưa đăng nhập hoặc model không có trong `opencode models <provider>` (giữ nguyên cấu hình cũ). `--force` bỏ kiểm tra, không khuyên dùng.

## 3. Theo dõi chi phí

`cost-report` đọc DB của OpenCode (chỉ đọc) và in theo model: số lượt, input, cache đọc, cache ghi, output, và hai cột tiền:
- **OpenCode ghi**: số OpenCode tự tính (gói thuê bao như ChatGPT thường ghi 0).
- **Ước tính**: tính lại theo bảng giá niêm yết (USD / 1 triệu token, từ trang giá Claude ngày 05/12/2026):

| Model | Input | Output | Cache đọc | Cache ghi (5 phút) |
|---|---|---|---|---|
| claude-haiku-5-5 (prompt ≤ 100k) | 0,10 | 0,50 | 0,01 | 0,125 |
| claude-haiku-5-5 (prompt > 100k) | 0,50 | 2,50 | 0,05 | 0,625 |
| claude-sonnet-5-5 | 2 | 10 | 0,10 | 2,50 |
| claude-opus-5-5 | 4 | 20 | 0,20 | 5 |

Giá đổi thì sửa bảng `PRICES` đầu file `cost-report.py`. **Số để đối chiếu hóa đơn là Claude Console (Usage / Cost) của workspace**, không phải báo cáo này. Muốn gom theo task: dùng `--from/--to` quanh thời gian task (xem `Hoạt động` trên board hoặc `usage.log`).

### Mốc ước tính trước khi chạy thật

Với một task cỡ T92–T94 (khoảng 0,6–0,9 triệu token input mới, 1–2,5 triệu token cache, ~15 nghìn token output), nếu **toàn bộ chạy Sonnet 5.5**: khoảng **$2,5** nếu cache hoạt động tốt (input mới tính theo giá ghi cache), khoảng **$4,3** nếu cache không hiệu quả. Đó là cỡ **bằng hoặc gần bằng** giá API của GPT cho cùng task, **không rẻ hơn gói thuê bao Plus**. Làm 8 task mỗi ngày nghĩa là hàng chục đô mỗi ngày. Vì vậy:
1. Đặt spend limit Console **trước** khi chuyển (mục 1).
2. Thử **một task nhỏ**, chạy `cost-report --provider anthropic` ngay sau đó, so với ước tính.
3. Dùng `--limit` làm báo động trong vòng lặp của bạn, và nhớ lệnh quay về: `model-profile use openai`.

## 4. Quy trình thử đề xuất

```bash
opencode auth login                      # nhập key (tự gõ, đừng dán vào chat)
model-profile check claude-api           # phải "Dùng được"
model-profile use claude-api --dry-run   # xem sẽ đổi gì
model-profile use claude-api             # chuyển
# giao MỘT task nhỏ qua Telegram, đợi xong
cost-report --provider anthropic --since 1h
model-profile use openai                 # quay về nếu chưa muốn tiếp
```

## 5. Lưu ý

- Sau khi chuyển, `.agents/config.sh` hiện là "đã sửa" trong git (dashboard sửa cũng vậy). Muốn `kit upgrade` thì commit hoặc quay về `openai` trước, vì upgrade đòi cây git sạch.
- Chú thích bên cạnh dòng model giữ nguyên, nên có thể không khớp với model mới. Tin vào giá trị trong dấu ngoặc kép.
- `ENGINES_UNTIL` và các khóa `*_ENGINE` của dashboard độc lập với profile này; xem `docs/dashboard.md`.
- Dữ liệu code của project được gửi tới nhà cung cấp của profile đang dùng. Với key công ty, hãy chắc chính sách của công ty cho phép dùng key cho project này.

## 6. Planner tách khỏi Tech Lead, và trang Chi phí

- **Planner** là một vai riêng: lên plan, sửa plan, tách task (`/epic`) và hỏi đáp `/plan`. **Tech Lead** chỉ còn verify, review, merge. Log riêng `.agents/logs/planner.log`, tin Telegram ghi "📝 Planner" (bot riêng nếu đặt `BOT_TOKEN_PLANNER`, không thì dùng bot chính). Model Claude của Planner: `MODEL_PLANNER` (trống = như Tech Lead); engine/model OpenCode vẫn chỉnh ở trang Agents (`PLAN_*`, `ASK_*`).
- Tách vai **không tốn thêm quota**: trước đây Tech Lead gọi `claude -p` mới cho mỗi việc (plan và verify không chung phiên), nay Planner cũng gọi mới như vậy. Số lượt gọi và token giữ nguyên, chỉ đổi nhãn và nơi ghi log. Tiền chỉ đổi khi bạn tự chọn model khác cho Planner.
- Dashboard → **💰 Chi phí**: tổng và theo agent, kênh thanh toán (Claude API / OpenAI quy đổi / Claude Code), ngày, model, task, 12 lượt đắt nhất, cache hit, thời gian TB mỗi lượt. Mỗi biểu đồ có nút "⊞ bảng". Thanh ngân sách hiện khi đặt `BUDGET_USD_MONTH="30"` trong `.agents/room.env`. Đây là ước tính theo giá niêm yết; hóa đơn thật là Claude Console.
- Phòng đang chạy cần `kit upgrade` (hoặc restart bridge + daemon) để nhận Planner; dashboard đọc code kit trực tiếp.
