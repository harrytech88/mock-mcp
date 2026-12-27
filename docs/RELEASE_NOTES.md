# Release Notes — Acme Enterprise Mock Suite

| | |
|---|---|
| **Phiên bản mới nhất** | **1.4.0** — Slack conversation tools + mock Telegram (Bot API, bots, chats, updates) (2026-12-27, đã publish PyPI) |
| **Phiên bản trước** | 1.3.0 — IT Devices (gộp trong 1.4.0) · 1.2.0 — Training/Rooms/Competency (đã publish PyPI) · 1.1.1 — SQLite mặc định · 1.1.0 — xác thực Bearer API key · 1.0.0 — bản đầu tiên |
| **Nền tảng** | Next.js 16.5 (App Router) · React 19 · TypeScript · Node.js ≥ 22.13 (SQLite mặc định) / ≥ 20 (PostgreSQL) |
| **Lưu trữ** | **SQLite mặc định** (`~/.mock-mcp/mock-mcp.db`, `node:sqlite`) · **PostgreSQL tùy chọn** (`DATABASE_URL=postgresql://…`) |
| **Cổng mặc định** | `3050` (UI + REST API + MCP endpoint) |
| **Phân phối** | Mã nguồn (git) + package PyPI **`mock-mcp`** (`pip install mock-mcp && mock-mcp serve`) — xem mục 8 bên dưới |
| **Tài liệu MCP** | [`docs/MCP_USAGE.md`](MCP_USAGE.md) |
| **Tổng quan dự án** | [`README.md`](../README.md) |

---

# v1.4.0 — Slack conversation integration tools & mock Telegram (Bot API + bots)

## 1. Tính năng mới

### 1.1. Slack — nâng cấp cho test tích hợp hội thoại agent ↔ người dùng

Bổ sung 7 MCP tools (tổng Slack **18 tools**) và các API/UI tương ứng:

- **`chat_get_updates`** *(read-only)* — công cụ chính cho vòng lặp hội thoại: poll tin nhắn mới theo cursor `afterId` (dùng `chat_messages.id`) trên mọi channel/DM mà `email` là thành viên hoặc trong một `channel` cụ thể; trả cả top-level message và thread reply (`parentId`); mặc định loại tin do chính listener viết (`includeOwn:true` để lấy cả); hỗ trợ **long-poll `waitSeconds` 0–30 giây** (trả ngay khi có tin mới, hết timeout trả mảng rỗng + cursor); không truyền `afterId` sẽ trả cursor hiện tại + không kèm lịch sử cũ.
- **`chat_edit_message`** — tác giả sửa nội dung tin nhắn (lưu `editedAt`, `editedBy`); người khác bị từ chối 403.
- **`chat_delete_message`** *(destructive)* — soft-delete: giữ tombstone `"This message was deleted."`, lưu `deletedAt/deletedBy`; chỉ tác giả được xoá; tin đã xoá không còn trong search.
- **`chat_add_reaction` / `chat_remove_reaction`** — thêm/bỏ reaction emoji (chấp nhận tên như `thumbsup`/`eyes` hoặc emoji unicode `👍`) theo user; trả `reactionDetails: [{emoji,count,users}]`.
- **`chat_mark_read` / `chat_list_unread`** — read-state theo channel/DM (`chat_reads.last_read_message_id`); `mark_read` yêu cầu là thành viên; `list_unread` trả `unreadCount` (tin của người khác sau last read, không tính tin đã xoá), `totalUnread` và preview tin cuối.
- **`clientMsgId`** idempotency cho `chat_post_message` và `chat_send_dm`: retry cùng key trả lại message gốc (`duplicate: true`), tránh gửi trùng khi agent retry.
- **`chat_list_messages`** hỗ trợ thêm `afterId` để lấy tin mới tăng dần.
- **REST:** `GET /api/chat/updates`, `GET /api/chat/unread`, `POST /api/chat/channels/:name/read`, `PATCH/DELETE /api/chat/messages/:id`, `POST /api/chat/messages/:id/reactions`, `DELETE /api/chat/messages/:id/reactions/:emoji`; `GET/POST /api/chat/channels/:name/messages` hỗ trợ `afterId`/`clientMsgId`.
- **UI Slack:** tự refresh mỗi **3 giây** (thay 8s); hiển thị `(edited)`, tombstone tin đã xoá, chip reaction (bấm để toggle) và nút thả nhanh 👍.
- **Schema:** `chat_messages` thêm `client_msg_id`, `edited_at`, `deleted_at`, `deleted_by`; bảng mới `chat_reads (channel_id, email, last_read_message_id, updated_at)`.

### 1.2. Mock Telegram & bot Telegram (`/telegram`, `/api/telegram/*`, Bot API, 14 MCP tools `telegram_*`)

- **Mô hình mock Telegram:**
  - `tg_bots`: bot_id Telegram-style (7001001…), username (bắt buộc kết thúc bằng `bot`), tên, **token** dạng `<bot_id>:<secret>`, mô tả, owner (directory user), trạng thái, `last_confirmed_update_id`.
  - `tg_chats`: chat_id kiểu Telegram (dương cho private, âm cho group/supergroup/channel), type `private/group/supergroup/channel`, title, topic; thành viên trong `tg_chat_members` (user từ directory dùng chung hoặc bot).
  - `tg_messages`: `message_id` tuần tự trong từng chat, from user/bot, text, `parse_mode`, `reply_to_message_id`, `edited_at`, `deleted_at`.
  - `tg_updates`: hàng đợi update theo từng bot (payload JSONB theo chuẩn Telegram `{message: {...}}`), có `update_id` tăng dần; khi human gửi tin trong chat có bot, một update được tạo cho **mọi bot active** là thành viên chat.
  - `tg_chat_actions`: trạng thái `typing`/`upload_photo`… của bot (UI hiển thị ~8 giây).
- **Bot API tương thích một phần** tại `/api/telegram/bot/<token>/<method>` — trả JSON `{ok:true,result}` / `{ok:false,error_code,description}`, **xác thực bằng bot token trong URL** (không cần API key của suite, giống api.telegram.org):
  - `getMe`, `getUpdates` (offset xác nhận update cũ, limit 1–100, **long-poll `timeout` 0–30s**, `allowed_updates`), `sendMessage` (`chat_id`, `text`, `parse_mode`, `reply_to_message_id` / `reply_parameters`), `editMessageText`, `deleteMessage` (soft-delete), `sendChatAction`, `getChat`.
  - Hỗ trợ body JSON, `application/x-www-form-urlencoded`, query string (GET) và multipart field đơn giản.
- **14 MCP tools `telegram_*`:** `telegram_summary`, `telegram_list_bots` (trả kèm token demo + `apiBasePath`), `telegram_get_me`, `telegram_register_bot`, `telegram_list_chats`, `telegram_get_chat`, `telegram_open_chat` (private với bot/user hoặc tạo group/supergroup/channel + members/bots), `telegram_list_messages`, `telegram_get_updates` (offset + long-poll, trả `nextOffset`/`confirmedOffset`), `telegram_send_message`, `telegram_edit_message`, `telegram_delete_message`, `telegram_send_chat_action`, `telegram_search_messages`.
- **REST (API key + scope `telegram`):** `GET /api/telegram/summary`, `GET/POST /api/telegram/bots`, `GET /api/telegram/bots/:ref`, `GET/POST /api/telegram/chats`, `GET /api/telegram/chats/:chatId`, `GET/POST /api/telegram/chats/:chatId/messages`, `GET /api/telegram/updates`, `GET /api/telegram/search`.
- **UI `/telegram`:** layout chat 2 cột kiểu Telegram — sidebar danh sách chats của user đang đăng nhập (private bot/human, group/supergroup), danh sách **mock bots kèm token** (bấm để mở chat), summary tiles (bots, chats, messages, pending updates); khung chat hiển thị tin nhắn có avatar/badge **bot**, reply preview, `(edited)`, trạng thái **typing** của bot; composer gửi tin dạng human (tự refresh 2.5s), nút Reply, modal **New chat** (chọn bot hoặc đồng nghiệp). Tin bot gửi qua MCP/Bot API xuất hiện ngay trên UI và ngược lại tin human trên UI tạo update cho bot.
- **Tích hợp:** thêm system scope `telegram` (`telegram:read/write/*`) → **18 system scopes**; key Read-only có **18 scope `*:read`** → **96 tool chỉ đọc**; key Full access thấy **204 tool / 18 nhóm**; key Sales assistant vẫn 65 tool. Dashboard thêm card **Telegram**, metric messages/bots/chats/pending updates, panel **Telegram chats**; sidebar **Telegram**, footer `15 simulated systems · v1.4.0`. `search_everything` tìm thêm tin nhắn Telegram.
- **Database:** thêm 6 bảng `tg_*` + `chat_reads` → tổng **59 bảng** (PostgreSQL `schema.sql` + SQLite `schema.sqlite.sql`); `JSON_FIELDS` thêm `payload`.
- **Seed:** 3 bots (`@acme_helpdesk_bot`, `@acme_hr_bot`, `@acme_training_bot` với token demo), 4 chats (3 private user↔bot cho Alex/Priya/Lucas + supergroup **Engineering On-call** với 6 users + helpdesk bot), 10 messages, **5 pending updates** (Alex hỏi laptop chậm, Priya hỏi PTO, Lucas hỏi FR-102, 2 tin trong group Engineering On-call).

## 2. Thay đổi hành vi & tương thích

- Không breaking change với hệ thống cũ; các tool Slack cũ giữ nguyên tham số/trả về (chỉ thêm field `editedAt`, `isDeleted`, `reactionDetails` và hỗ trợ thêm `afterId`/`clientMsgId`).
- API key cũ không có scope `telegram` sẽ không thấy tool `telegram_*` và nhận 403 khi gọi REST `/api/telegram/*`; Bot API `/api/telegram/bot/<token>/<method>` dùng bot token riêng.
- Schema thay đổi → chạy lại `npm run db:reset` / `mock-mcp seed --yes`.
- Phiên bản package/app/server nâng lên **1.4.0**.
- Sửa layout responsive trên toàn bộ UI (kiểm tra Chrome headless 320px–1920px): dashboard/overview, Room Booking, MCP Console, Competency, topbar và toolbar/stat tiles trên mobile không còn tràn ngang.

## 3. Kiểm thử & phát hành

| Hạng mục | Kết quả |
|---|---|
| `npm run typecheck` / `npm run build` | Pass (19 trang UI + 21 route API) |
| `npm run smoke` trên **SQLite mặc định** | **406/406 checks pass** (tăng từ 346; +60 checks Slack conversation & Telegram mock/Bot API) |
| `npm run smoke` trên **PostgreSQL** | **406/406 checks pass** (đã chuẩn hoá `chatId` BIGINT về number trong Bot API response) |
| Kiểm thử tương tác UI (Chrome headless) trên SQLite | **63/63 thao tác pass**, 0 lỗi console: Slack gửi tin + reaction + edit + delete tombstone tự refresh; Telegram human nhắn UI → Bot API reply → UI hiện tin bot, New chat modal |
| Seed | 23 users, 3 Telegram bots, 4 chats, 10 messages, 5 pending updates (cùng 63 device assets, 22 tickets, 8 courses...) |
| Đóng gói PyPI | Build cục bộ `mock_mcp-1.4.0-py3-none-any.whl` (~4.4 MB) + sdist, `twine check` PASSED; cài venv sạch: `mock-mcp version` 1.4.0, UI `/telegram` 200, 204 tool (Slack 18, Telegram 14), 96 tool read-only, Bot API `getMe` ok, `telegram_summary` 3 bots / 4 chats / 5 pending updates |
| Phát hành PyPI | **Đã publish 1.4.0** — tag `v1.4.0` → GitHub Actions run [`52065473172`](https://github.com/harrytech88/mock-mcp/actions/runs/52065473172) success (build + test SQLite & PostgreSQL + publish Trusted Publishing) |

```bash
# Nâng cấp từ 1.3.x
npm run db:reset        # hoặc: mock-mcp seed --yes
npm run build && npm start
```

---

# v1.3.0 — IT Devices: đăng ký & quản lý cấp phát thiết bị cho nhân viên

## 1. Tính năng mới

### 1.1. Kho thiết bị & hạn mức theo nhân viên (`/devices`, `/api/devices/*`, 17 MCP tools `devices_*`)

- **Kho thiết bị (assets):** mỗi thiết bị có mã tài sản (`assetCode`, tự sinh theo loại nếu bỏ trống: `ACME-PC-####` Case PC, `ACME-LT-####` Laptop, `ACME-MN-####` Monitor, `ACME-TC-####` ThinClient), loại thiết bị (`case_pc`, `laptop`, `monitor`, `thinclient`), hãng/model, serial number (duy nhất), vị trí, ngày mua, hạn bảo hành, ghi chú, trạng thái `in_stock / reserved / assigned / maintenance / retired`, người đang giữ (`holder_email`), thời điểm gán (`assigned_at`) / bàn giao (`provisioned_at`) / thanh lý (`retired_at`). Có lịch sử ticket cấp phát của từng thiết bị.
- **Hạn mức thiết bị mỗi nhân viên** (tính trên thiết bị `assigned` + `reserved` + các ticket đang mở chưa gán thiết bị `created/checked/approved`):
  - **Case PC:** tối đa **1** / người
  - **Laptop:** tối đa **1** / người
  - **Monitor:** tối đa **2** / người, **cộng thêm 1 Monitor khi nhân viên đang giữ ThinClient** → tối đa **3 Monitor**
  - **ThinClient:** tối đa **1** / người, mỗi ThinClient đi kèm **+1 Monitor allowance**
- **Kiểm kho:** khi check ticket, hệ thống trừ đi nhu cầu đang được giữ bởi các ticket `checked/approved` khác cùng loại thiết bị; thiếu kho → báo rõ số lượng yêu cầu, tồn kho, số đang bị giữ và số khả dụng.
- **Quản lý kho:** đăng ký thiết bị mới (mã tự động hoặc chỉ định), cập nhật thông tin, chuyển `in_stock ↔ maintenance`, thanh lý (`retired`), xoá thiết bị chưa từng có lịch sử ticket. Không cho đổi trạng thái/thanh lý/xoá thiết bị đang `reserved` hoặc `assigned` (phải xử lý qua ticket cấp phát); thiết bị đã có lịch sử ticket chỉ được `retire`, không xoá.

### 1.2. Quy trình cấp phát thiết bị (provisioning ticket)

Mỗi ticket có mã `PRV-YYYY-NNNN`, nhân viên nhận thiết bị (tài khoản trong directory dùng chung), người yêu cầu, lý do, danh sách thiết bị yêu cầu `{deviceType, quantity, note}` và đi qua đúng quy trình:

1. **Tạo ticket** (`created`): `devices_create_ticket` — nhân viên nhận email xác nhận ticket đã tạo (kèm danh sách thiết bị, lý do).
2. **Kiểm kho + check giới hạn** (`created → checked`): `devices_check_ticket` — kiểm tra đủ tồn kho (trừ demand của ticket checked/approved khác) và không vượt hạn mức (kể cả quy tắc ThinClient +1 Monitor). Nếu fail: ticket vẫn `created`, ghi event `check_failed` kèm chi tiết từng lỗi, không đổi trạng thái; nếu pass: lưu `check_result` (bảng stock/quota), chuyển `checked`, gửi email.
3. **Approve** (`checked → approved`): `devices_approve_ticket` — kiểm tra lại kho + hạn mức (nếu fail sẽ trả ticket về `created` và ghi event), ghi người duyệt/ghi chú, gửi email.
4. **Gán mã thiết bị vào tài khoản** (`approved → assigned`): `devices_assign_assets` — chọn thiết bị `in_stock` cụ thể (tự động hoặc truyền `assetCodes` đúng loại/số lượng), chuyển sang `reserved`, gán `holder_email` = nhân viên, ghi `assigned_at`, lưu vào `dev_ticket_assets`; gửi email liệt kê mã thiết bị.
5. **Cấp phát / bàn giao** (`assigned → provisioned`): `devices_provision_ticket` — chuyển `reserved → assigned`, ghi `provisioned_at`, gửi email xác nhận đã bàn giao.
6. **Đóng ticket** (`provisioned → closed`): `devices_close_ticket` — ghi `closed_at`, gửi email hoàn tất.
- **Cancel** (`devices_cancel_ticket` / `DELETE /api/devices/tickets/:ref` / nút Cancel ticket): được phép ở **mọi bước trước khi closed** (`created`, `checked`, `approved`, `assigned`, `provisioned`). Thiết bị `reserved/assigned` của ticket được trả về `in_stock`, gỡ `holder_email`/`assigned_at`/`provisioned_at`, đánh dấu `released_at` trong lịch sử; demand hạn mức/kho được giải phóng ngay; ghi lý do + gửi email thông báo cancel.
- **Thông báo qua email:** mọi bước (tạo, check pass, approve, gán mã, cấp phát, đóng, cancel) đều gửi email thật vào hệ thống Mail mock (from `david.okafor@acme.com` / IT Asset Desk → inbox nhân viên + bản sent trong mailbox IT Desk), đồng thời lưu event `email_sent` (subject, người nhận, email id, nội dung) trong ticket để xem lại trong drawer/`devices_get_ticket`.

### 1.3. REST API, MCP & UI

- **REST (`/api/devices/*`):** `GET /api/devices` hoặc `/api/devices/assets` (filter `deviceType`, `status`, `holder`, `q`, `limit`), `POST /api/devices/assets`, `GET/PATCH/DELETE /api/devices/assets/:ref`, `POST /api/devices/assets/:ref/retire`; `GET /api/devices/tickets`, `POST /api/devices/tickets`, `GET/DELETE /api/devices/tickets/:ref`, `POST /api/devices/tickets/:ref/check|approve|assign|provision|close|cancel`; `GET /api/devices/employees/:email/profile`; `GET /api/devices/summary`.
- **MCP (17 tools `devices_*`):** `devices_summary`, `devices_list_assets`, `devices_get_asset`, `devices_register_asset`, `devices_update_asset`, `devices_retire_asset`, `devices_delete_asset`, `devices_employee_profile`, `devices_list_tickets`, `devices_get_ticket`, `devices_create_ticket`, `devices_check_ticket`, `devices_approve_ticket`, `devices_assign_assets`, `devices_provision_ticket`, `devices_close_ticket`, `devices_cancel_ticket`.
- **UI (`/devices`):**
  - **Tickets:** summary tiles (assets, stock, reserved/assigned, open tickets, need action, employees with devices); bảng ticket + filter status/tìm kiếm; modal **New ticket** (chọn nhân viên, thêm dòng thiết bị loại + số lượng + ghi chú, lý do, hiển thị quy tắc hạn mức); **drawer ticket** hiển thị thanh tiến trình 6 bước, thông tin ticket/người duyệt/timestamps, kết quả check kho & hạn mức, thiết bị yêu cầu, mã thiết bị đã gán (kèm trạng thái/released), danh sách **Email notifications** (subject/to/email id/body) và **Workflow timeline**; nút hành động theo trạng thái (Check stock & quota → Approve ticket → Assign asset codes → Provision / hand over → Close ticket) và **Cancel ticket** (nhập lý do).
  - **Inventory:** bảng thiết bị + filter loại/trạng thái/tìm kiếm; nút **Register asset** (mã tự động nếu bỏ trống); **drawer asset** với thông tin chi tiết + lịch sử ticket; nút Edit / Retire / Delete.
  - **Employees:** chọn nhân viên từ directory dùng chung → **Device quota** 4 thẻ (Case PC, Laptop, Monitor, ThinClient) với thanh tiến độ, assigned/reserved/pending/remaining, badge bonus ThinClient, thiết bị đang giữ, danh sách ticket của nhân viên, chính sách hạn mức.
- **Dashboard & sidebar:** thêm card **IT Devices**, metric `open tickets / devices assigned / in stock`, panel **Device provisioning** (ticket gần đây), nav item **IT Devices**, icon `monitor`/`box`; footer `14 simulated systems · v1.3.0`.
- **Phân quyền:** thêm system scope `devices` (`devices:read`, `devices:write`, `devices:*`) → **17 system scopes**; key Read-only mẫu có **17 scope `*:read`** → **86 tool chỉ đọc**; key Full access thấy **183 tool**; key Sales assistant vẫn 65 tool.
- **Database:** thêm 5 bảng `dev_assets`, `dev_tickets`, `dev_ticket_items`, `dev_ticket_assets`, `dev_ticket_events` → tổng **52 bảng** (PostgreSQL `schema.sql` + SQLite `schema.sqlite.sql`); `JSON_FIELDS` thêm `checkResult`, `details`.
- **Seed:** thêm **63 thiết bị** (10 Case PC, 19 Laptop, 29 Monitor, 5 ThinClient: 44 assigned, 1 reserved, 14 in_stock, 3 maintenance, 1 retired) và **22 ticket** (16 closed lịch sử + 6 ticket mới ở các trạng thái created/checked/approved/assigned/provisioned/cancelled) + email thông báo trong mailbox; Priya có ThinClient + 3 Monitor (minh hoạ bonus), Lucas có 1 monitor `reserved` chờ bàn giao, Minh có ThinClient đã provision, Ethan chưa có thiết bị với 1 ticket `created`.

## 2. Thay đổi hành vi & tương thích

- Không breaking change với các hệ thống trước; `itsm_summary.slaBreachedCount` giữ nguyên.
- API key cũ không có scope `devices` sẽ không thấy tool `devices_*` và nhận `403 insufficient_scope` khi gọi REST/tool mới.
- Schema thay đổi → chạy lại `npm run db:reset` / `mock-mcp seed --yes`.
- Phiên bản package/app/server nâng lên **1.3.0**.

## 3. Kiểm thử & phát hành

| Hạng mục | Kết quả |
|---|---|
| `npm run typecheck` / `npm run build` | Pass (18 trang UI + 19 route API) |
| `npm run smoke` trên **SQLite mặc định** | **346/346 checks pass** (tăng từ 301; thêm 45 checks cho IT Devices: hạn mức, bonus ThinClient, kiểm kho, full workflow, cancel giải phóng thiết bị, email, inventory CRUD, REST/UI route) |
| `npm run smoke` trên **PostgreSQL** | **346/346 checks pass** |
| Kiểm thử tương tác UI (Chrome headless) trên SQLite | **51/51 thao tác pass**, 0 lỗi console: dashboard, IT Devices (tạo ticket, chạy trọn 6 bước + email, cancel sau khi gán, quota failure, register/retire/delete asset, hạn mức Priya 3/3 monitor), Training, Rooms, Competency |
| Seed | 63 device assets, 22 tickets, 45 ticket-asset links, 23 users |
| Đóng gói PyPI | Build cục bộ `mock_mcp-1.3.0-py3-none-any.whl` (~4.3 MB) + sdist, `twine check` PASSED; cài venv sạch: `mock-mcp version` 1.3.0, serve UI 200, MCP 401 khi thiếu key, 183 tool (17 Devices), 86 tool read-only, `devices_summary` 63 assets/22 tickets |
| Phát hành PyPI | **Không publish riêng** — nội dung v1.3.0 được phát hành chung trong `mock-mcp 1.4.0` |

```bash
# Nâng cấp từ 1.2.x
npm run db:reset        # hoặc: mock-mcp seed --yes
npm run build && npm start
```

---

# v1.2.0 — Training management, Meeting room booking & Employee competency assessment

## 1. Tính năng mới

### 1.1. Training management (`/training`, `/api/training/*`, 24 MCP tools `training_*`)

- **Khoá học cho 3 đối tượng:** `fresher` (nhân viên mới), `ojt` (on-the-job training) và `employee` (full-time), có category, thời lượng, trạng thái `active/draft/archived` và mô tả. Mỗi khoá học có **nhiều exam** (`quiz`, `midterm`, `practical`, `final`) với weight %, max score, pass score, thời lượng và instructions; **bắt buộc có ít nhất 1 exam và ít nhất 1 final exam**.
  - Tạo khoá học tự động tạo **Final Exam mặc định** (kind `final`, weight 100%, pass 70/100, 60 phút).
  - Không thể xoá exam cuối cùng của khoá; không thể xoá final exam duy nhất; không thể đổi kind của final exam duy nhất sang kind khác; `passScore <= maxScore`; tổng weight hiển thị trên UI.
- **Trainers:** Master Trainer (`master_trainer`) và Trainer Officer (`trainer_officer`) là nhân viên trong directory dùng chung, có specialization, years of experience, bio. Một lớp bắt buộc có **1 Master Trainer + 1 Trainer Officer là 2 người khác nhau**, đúng vai trò đã đăng ký; không thể đổi role khi người đó còn được phân công ở role cũ.
- **Lớp học (classes):** mã lớp, tên, khoá học, trạng thái `planned/ongoing/completed/cancelled`, thời gian bắt đầu/kết thúc, mode `onsite/online/hybrid`, địa điểm, `maxSeats`, Master Trainer, Trainer Officer.
- **Ghi danh học viên:** trainee phải là user trong directory; `traineeType` suy ra từ job title (`Fresher …` → `fresher`, `OJT …` → `ojt`, còn lại `employee`) hoặc truyền tường minh, và **phải khớp audience của khoá**; chặn ghi danh trùng hoặc vượt `maxSeats`.
- **Kết quả thi & chứng chỉ:** ghi điểm từng attempt (hoặc `absent`), pass/fail suy ra từ `passScore`; **retake** tự tăng `attemptNo`; khi học viên đã đậu **tất cả exam** của khoá → enrollment chuyển `completed`, lưu `completedAt` và cấp `certificateNo` dạng `ACME-<year>-<COURSECODE>-<enrollmentId 4 chữ số>`. Progress từng học viên hiển thị best score, số attempt, weighted score, trạng thái từng exam.
- **Transcript:** toàn bộ lịch sử đào tạo của một nhân viên — enrollments, exam attempts, kết quả, chứng chỉ, weighted score.
- **REST:** `GET /api/training/summary`, `GET/POST /api/training/courses`, `GET/PATCH/DELETE /api/training/courses/:code`, `GET/POST /api/training/courses/:code/exams`, `PATCH/DELETE /api/training/exams/:id`, `GET/POST /api/training/classes`, `GET/PATCH/DELETE /api/training/classes/:id`, `POST/DELETE /api/training/classes/:id/trainees`, `POST /api/training/results`, `GET /api/training/results`, `GET /api/training/classes/:id/progress`, `GET /api/training/transcripts/:email`, `GET/POST/PATCH/DELETE /api/training/trainers`.
- **UI:** trang `/training` với summary tiles, 4 tab **Courses** (filter audience/status/tìm kiếm, drawer khoá học với exams CRUD, classes), **Classes** (drawer lớp với Master Trainer/Trainer Officer, trainees, tiến độ từng exam, modal thêm trainee & ghi điểm, nút hoàn tất + chứng chỉ), **Trainers** (card + đăng ký/sửa/xoá), **Transcripts** (chọn nhân viên, xem lịch sử + bảng điểm). Modal tạo/sửa khoá học, exam, lớp.

### 1.2. Meeting room booking (`/rooms`, `/api/rooms/*`, 11 MCP tools `rooms_*`)

- **Phòng họp:** tên duy nhất, sức chứa tối đa (`capacity`), vị trí, amenities, mô tả, trạng thái `active/maintenance/inactive`; **giờ mở/đóng trên lưới 30 phút** (ví dụ `08:30`–`11:00` = 5 block/ngày). Giờ không tròn 30 phút hoặc `closeTime <= openTime` bị từ chối.
- **Booking:** thuộc về **một account** (organizer — user trong directory dùng chung, mặc định là acting user/owner của API key), có tiêu đề, mục đích, ngày (`YYYY-MM-DD`), `startTime`/`endTime` (exclusive) trên lưới 30 phút và **danh sách người tham dự** (`attendees` — các user trong directory).
  - Validate: không đặt ngày quá khứ; thời gian phải nằm trong giờ mở cửa của phòng; không chồng lấn booking `confirmed` khác cùng phòng/ngày (booking liền kề được phép); organizer + attendees **≤ capacity**; organizer/attendees phải tồn tại trong directory.
  - Huỷ booking giữ lại lịch sử (`cancelled`, `cancelReason`) và **mở lại slot**; không thể sửa booking đã huỷ.
  - Sửa phòng (giờ mở/đóng, capacity, status `maintenance`/`inactive`) bị từ chối nếu xung đột booking `confirmed` sắp tới; không thể xoá phòng đã có lịch sử booking (chuyển `inactive` thay thế).
- **Availability:** trả về từng slot 30 phút trong giờ mở cửa của từng phòng active (`available`, booking chặn slot), hỗ trợ lọc `minCapacity`, `amenities`, khoảng thời gian.
- **REST:** `GET /api/rooms` (hoặc `/api/rooms/rooms`), `POST /api/rooms/rooms`, `GET/PATCH/DELETE /api/rooms/rooms/:id`, `GET /api/rooms/availability?date=…`, `GET/POST /api/rooms/bookings`, `GET/PATCH/DELETE /api/rooms/bookings/:id` (DELETE = cancel, nhận `?reason=`), `GET /api/rooms/summary`.
- **UI:** trang `/rooms` với summary tiles, chuyển ngày, **schedule board** dạng lưới phòng × block 30 phút (block ngoài giờ mở cửa tô xám, booking là khối màu theo thời lượng, booking của mình khác màu), click slot trống để đặt phòng, modal chọn phòng/ngày/giờ (chỉ các mốc 30 phút)/organizer/participants (RecipientInput + đếm seats còn lại)/mục đích; danh sách booking trong ngày (sửa/huỷ/chi tiết); card danh sách phòng + modal tạo/sửa/xoá phòng.

### 1.3. Employee competency assessment (`/competency`, `/api/competency/*`, 12 MCP tools `competency_*`)

- **Khung năng lực:** competency code/name/category (`technical`, `behavioral`, `leadership`, `domain`), job family (`all`, `engineering`, `sales`, `people`, `finance`, `product`, `it`, `leadership`), target level 1–5, weight, mô tả và **recommended course codes** (trỏ tới `trn_courses` — hệ thống Training).
- **Assessment:** mỗi nhân viên (directory dùng chung) có tối đa 1 assessment / period (ví dụ `2026-H2`), reviewer mặc định là manager trong directory, review type `annual/mid_year/probation/ojt_review/quarterly`, due date. Items sinh tự động từ competency active thuộc job family suy ra từ phòng ban + `all`; **snapshot `targetLevel` và `weight`** tại thời điểm tạo; có thể truyền `competencyIds` để chọn tay.
- **Workflow:** `draft → self_submitted → manager_reviewed → finalized`.
  - **Self-assessment:** nhân viên chấm điểm 1–5 + comment cho **tất cả** item, có comment tổng.
  - **Manager review:** manager chấm điểm 1–5 + comment từng item, strengths/gaps/development plan, comment tổng.
  - **Finalize:** final rating = manager rating, có thể override bằng `calibration`; tính **điểm tổng có trọng số** (`Σ finalRating × weight / Σ weight`, làm tròn 2 chữ số) và level: `< 2` Needs Improvement · `< 3` Developing · `< 3.75` Proficient · `< 4.5` Strong · `≥ 4.5` Outstanding; tự điền strengths/gaps nếu để trống; lưu `finalizedBy`, `finalizedAt`.
  - Chỉ assessment `draft` mới xoá được; assessment `finalized` không sửa được nữa.
- **Gap analysis & đề xuất đào tạo:** item có `finalRating < targetLevel` được đánh dấu gap và gợi ý **khoá học từ hệ thống Training** theo `courseCodes`; trả về kèm lý do gợi ý.
- **Employee profile:** lịch sử assessment theo period, assessment finalized mới nhất (score, level, strengths, gaps, development plan), **skill profile** từng competency (self/manager/final vs target, gap) và danh sách khoá học gợi ý. Tự động đồng bộ khi assessment mới được finalize.
- **REST:** `GET /api/competency/summary`, `GET/POST /api/competency/competencies`, `PATCH /api/competency/competencies/:code`, `GET/POST /api/competency/assessments`, `GET/DELETE /api/competency/assessments/:id`, `POST /api/competency/assessments/:id/self`, `POST /api/competency/assessments/:id/manager-review`, `POST /api/competency/assessments/:id/finalize`, `GET /api/competency/employees/:email/profile`.
- **UI:** trang `/competency` với summary tiles + top gaps, 3 tab **Competencies** (bảng + filter + modal tạo/sửa, chọn khoá học gợi ý), **Assessments** (bảng + filter theo status/period/department; drawer chi tiết hiển thị thanh tiến trình workflow, form self-assessment / manager review / calibration & finalize theo trạng thái, bảng items self/manager/final + gap + khoá học gợi ý, nút xoá draft), **Employee profile** (chọn nhân viên, điểm mới nhất, skill profile dạng thanh với vạch target, khoá học gợi ý, nhận xét, lịch sử assessment).

### 1.4. Tích hợp hệ thống & dữ liệu dùng chung

- **Directory dùng chung:** thêm **8 nhân viên** vào bảng `users` (5 Fresher: Lucas Meyer, Aisha Khan, Minh Tran, Olivia Brown, Ethan Wright; 3 OJT trainee: Noah Williams, Yuki Tanaka, Grace Liu) → tổng **23 users**; cả 3 hệ thống mới đều resolve account/người tham dự/học viên/nhân viên từ `users`; thêm timezone `Asia/Tokyo`.
- **Dashboard:** `/api/dashboard` trả thêm `training`, `rooms`, `competency` summaries; `search_everything` tìm thêm khoá học, phòng và competency; dashboard UI thêm 3 card hệ thống + metric + panel **Learning & growth** (lớp sắp tới + assessment vừa finalize).
- **Sidebar & UI:** thêm mục **Room Booking**, **Training**, **Competency**; icon mới `award`, `door`, `target`; footer `13 simulated systems · v1.2.0`.
- **API-key scopes:** thêm system `training`, `rooms`, `competency` → **16 system** (`<system>:read|write|*`); key Read-only mẫu có **16 scope `*:read`** → thấy **80 tool chỉ đọc** (trước là 60); key Sales assistant vẫn **65 tool** (không có scope 3 hệ thống mới); key Full access thấy **166 tool**. Trang `/api-keys` tự hiển thị scope mới; SignIn hint cập nhật "16 read scopes".
- **MCP:** thêm 47 tool (24 Training, 11 Rooms, 12 Competency) → tổng **166 tools / 16 nhóm**; `serverInfo.version` = `1.2.0`; instructions cập nhật. `tools/list` lọc theo scope như trước.
- **Database schema:** thêm **11 bảng** (`trn_trainers`, `trn_courses`, `trn_exams`, `trn_classes`, `trn_enrollments`, `trn_exam_results`, `rm_rooms`, `rm_bookings`, `cp_competencies`, `cp_assessments`, `cp_assessment_items`) → tổng **47 bảng**, cập nhật `src/lib/schema.sql` (PostgreSQL) và sinh lại `src/lib/schema.sqlite.sql`; `JSON_FIELDS` bổ sung `amenities`, `attendees`, `courseCodes`.
- **Seed data:** 8 khoá học (19 exam), 9 trainer, 8 lớp, 19 enrollment, 41 kết quả thi (gồm retake & absent), 13 competency, 11 assessment (đủ 4 trạng thái + lịch sử 2026-H1), 9 phòng (Marina 08:30–11:00, Titan maintenance), 21 booking (−2…+7 ngày, 1 cancelled).

## 2. Thay đổi hành vi & tương thích

- Không có breaking change với 13 hệ thống cũ; `itsm_summary.slaBreachedCount` giữ nguyên.
- API key hiện có không có scope `training`/`rooms`/`competency` sẽ không thấy tool mới và nhận `403 insufficient_scope` khi gọi REST/tool mới (cần tạo key mới hoặc dùng key Full access/Read-only mẫu).
- Schema thay đổi → **bắt buộc chạy lại `npm run db:reset` / `mock-mcp seed --yes`** sau khi nâng cấp (dữ liệu cũ sẽ bị thay bằng seed mới).
- Phiên bản package/app/server (`package.json`, `pyproject.toml`, `__init__.py`, `SERVER_VERSION`, `AppShell` footer) nâng lên **1.2.0**.

## 3. Kiểm thử & phát hành

| Hạng mục | Kết quả |
|---|---|
| `npm run typecheck` / `npm run build` | Pass (17 trang UI + 18 route API) |
| `npm run smoke` trên **SQLite mặc định** (`~/.mock-mcp/mock-mcp.db`) | **301/301 checks pass** (tăng từ 215; thêm 86 checks cho Training, Rooms, Competency, scopes mới, REST/UI routes) |
| `npm run smoke` trên **PostgreSQL** (`DATABASE_URL=postgresql://…`) | **301/301 checks pass** (đã xử lý khác biệt kiểu `Date` của `finalizedAt` khi sort assessment mới nhất) |
| Kiểm thử tương tác UI (Chrome headless) trên SQLite | **33/33 thao tác pass**, 0 lỗi console: dashboard + sidebar, Training (exam CRUD, lớp, transcript, tạo/xoá khoá), Rooms (board, booking + participants, huỷ, tạo/xoá phòng), Competency (workflow self → manager → finalize, hồ sơ, gợi ý khoá học) |
| Seed | 23 users, 8 khoá học, 19 exam, 8 lớp, 19 enrollment, 41 kết quả, 13 competency, 11 assessment, 9 phòng, 21 booking |
| Đóng gói PyPI | `npm run package:py` tạo `mock_mcp-1.2.0-py3-none-any.whl` (~4.3 MB) + sdist, `twine check` PASSED; cài wheel trong venv sạch kiểm tra `mock-mcp doctor`, `serve` (SQLite mặc định + PostgreSQL), 166 tool / 80 tool read-only, `stdio-bridge`, `seed --yes` |
| Phát hành PyPI | **Đã publish `mock-mcp 1.2.0`** (https://pypi.org/project/mock-mcp/) ngày 2026-12-26 qua tag `v1.2.0` → GitHub Actions run [`51910776577`](https://github.com/harrytech88/mock-mcp/actions/runs/51910776577): *Build wheel + test (sqlite)* ✅, *Build wheel + test (postgres)* ✅, *Publish to PyPI* ✅ (Trusted Publishing OIDC). Đã xác minh lại bằng `pip install mock-mcp==1.2.0` từ PyPI trong venv sạch: `mock-mcp version` → 1.2.0, `mock-mcp serve` tự tạo SQLite + seed, UI 200, MCP 401 khi thiếu key, 166 tool với key Full access (24 Training / 11 Rooms / 12 Competency), 80 tool với key Read-only, seed mới trả đúng 8 khoá học/8 lớp, 13 competency/11 assessment, Marina 08:30–11:00 = 5 slot. |

```bash
# Nâng cấp từ 1.1.x
npm run db:reset        # hoặc: mock-mcp seed --yes
npm run build && npm start
```

---

# v1.1.1 — SQLite mặc định (PostgreSQL vẫn hỗ trợ)

## 1. Tính năng mới

- **SQLite trở thành database mặc định, zero-config:** không cần cài PostgreSQL/Docker — dữ liệu lưu trong một file duy nhất tại `~/.mock-mcp/mock-mcp.db` (đổi bằng `MOCK_MCP_DB_PATH` hoặc `DATABASE_URL=sqlite:///path/to/file.db`). Lần chạy đầu tự tạo thư mục, file, schema và seed dữ liệu mẫu; `mock-mcp serve` chạy được ngay sau `pip install mock-mcp`.
- **PostgreSQL vẫn được hỗ trợ đầy đủ:** đặt `DATABASE_URL=postgresql://user:pass@host:5432/enterprise_mock` (hoặc `--database-url postgresql://…` / `--database-url` trong CLI). Database được tạo tự động nếu chưa có (khi user có quyền `CREATEDB`). API, MCP tools, dữ liệu seed và hành vi giống hệt SQLite.
- **Lớp adapter đa dialect trong `src/lib/db.ts`:**
  - `resolveDbConfig()`: không có `DATABASE_URL` → SQLite mặc định; `postgres(ql)://…` → PostgreSQL; `sqlite:///…` / `sqlite:…` / đường dẫn `.db` → SQLite.
  - `node:sqlite` (`DatabaseSync`, SQLite 3.49) được **nạp lazy** — chế độ PostgreSQL vẫn chạy được trên Node.js 20 (không cần `node:sqlite`); chế độ SQLite cần Node.js ≥ 22.13 (hoặc ≥ 23.4).
  - Bộ dịch SQL PostgreSQL → SQLite: `$n` → `?` (bỏ qua chuỗi literal), bỏ cast `::jsonb/::int/::text/::bigint/::float8/::numeric/::boolean`, `ILIKE` → `LIKE`, `x = ANY($n)` → `x IN (SELECT value FROM json_each(?))`, `now() ± interval 'N days/hours'` → `strftime('%Y-%m-%dT%H:%M:%fZ', …)`, `GREATEST` → `MAX`, `now()` → ISO-8601 UTC; tận dụng `RETURNING`, `FILTER (WHERE …)`, `ON CONFLICT`, `WITH RECURSIVE`, `IS NOT DISTINCT FROM`, `json_each` có sẵn của SQLite.
  - Chuyển đổi kiểu: tham số `Date` → ISO string, boolean → 0/1, mảng → JSON; khi đọc tự parse lại các cột JSON (`toEmails`, `attachments`, `labels`, `tags`, `reactions`, `scopes`…) và boolean (`isRead`, `isStarred`, `isOnline`, `isMember`, `slaBreached`, `isWorkNote`…). Transaction (`tx`) và `exec` (DDL nhiều câu lệnh) hoạt động trên cả hai backend.
  - Các truy vấn đặc thù có nhánh riêng theo dialect: `tenureYears` (people), `avgResolutionHours` (itsm summary), excerpt/snippet (docs, sharepoint search), lọc `labels` bằng `json_each` (jira).
- **Schema SQLite tự sinh:** `src/lib/schema.sqlite.sql` (36 bảng, `INTEGER PRIMARY KEY AUTOINCREMENT`, timestamp TEXT, JSON TEXT, boolean INTEGER, `PRAGMA foreign_keys OFF/ON` khi drop/recreate) được sinh từ `src/lib/schema.sql` bằng `scripts/gen-sqlite-schema.mjs` (`npm run db:sqlite-schema`; packaging script tự chạy).
- **Seed & CLI đa dialect:** `scripts/seed.ts` dùng chung adapter (`--check` phát hiện SQLite chưa có file/bảng hoặc PostgreSQL chưa có DB/schema; tự tạo DB PostgreSQL hoặc thư mục/file SQLite; tự chọn `schema.sqlite.sql` hay `schema.sql`). CLI `mock-mcp`:
  - Mặc định `sqlite://~/.mock-mcp/mock-mcp.db`; `--database-url` nhận cả SQLite lẫn PostgreSQL; `MOCK_MCP_DB_PATH` hỗ trợ.
  - `mock-mcp doctor` kiểm tra Node.js theo dialect (SQLite cần ≥ 22.13; PostgreSQL cần ≥ 20), file/bảng SQLite hoặc kết nối PostgreSQL, cổng.
  - Kiểm tra phiên bản Node trước khi chạy: Node < 22.13 ở chế độ SQLite → thông báo rõ kèm gợi ý nâng cấp hoặc chuyển sang PostgreSQL.
  - Ẩn cảnh báo `ExperimentalWarning` của `node:sqlite` (`--disable-warning=ExperimentalWarning`) khi chạy server/seed.
- **PyPI package 1.1.1** đóng gói thêm `schema.sqlite.sql`; workflow CI test **matrix 2 database** (SQLite mặc định không đặt `DATABASE_URL` + PostgreSQL service container), kiểm tra file `~/.mock-mcp/mock-mcp.db` được tạo, `jira_create_issue`, `itsm_summary`, `seed --yes`… trước khi publish.

## 2. Thay đổi hành vi (breaking nhẹ)

- **Database mặc định đổi từ PostgreSQL sang SQLite.** Ai muốn tiếp tục dùng PostgreSQL chỉ cần đặt `DATABASE_URL=postgresql://…` (hoặc `--database-url`). Dữ liệu SQLite cũ: chạy `npm run db:reset` / `mock-mcp seed --yes` để tạo schema mới.
- **Yêu cầu Node.js:** SQLite mặc định cần **Node.js ≥ 22.13**; PostgreSQL vẫn chạy với Node.js ≥ 20.
- **`itsm_summary`:** trường đếm số ticket vi phạm SLA đổi tên `slaBreached` → **`slaBreachedCount`** (tránh nhầm với cờ boolean `slaBreached` trên từng ticket, vốn bị adapter chuyển thành boolean trên SQLite).
- Phiên bản package/app/server (`package.json`, `pyproject.toml`, `__init__.py`, `SERVER_VERSION`) nâng lên **1.1.1**.

## 3. Nâng cấp & kiểm thử

```bash
pip install --upgrade mock-mcp==1.1.1
mock-mcp serve                 # dùng SQLite mặc định ~/.mock-mcp/mock-mcp.db (Node.js >= 22.13)
# hoặc vẫn dùng PostgreSQL như trước:
DATABASE_URL=postgresql://user:pass@host:5432/enterprise_mock mock-mcp serve
```

| Hạng mục | Kết quả |
|---|---|
| `npm run typecheck` / `npm run build` | Pass (14 trang + 15 route API) |
| `npm run smoke` trên **SQLite mặc định** (`~/.mock-mcp/mock-mcp.db`) | **215/215 checks pass** |
| `npm run smoke` trên **PostgreSQL** (`DATABASE_URL=postgresql://…`) | **215/215 checks pass** (không hồi quy) |
| Kiểm thử tương tác UI (Chrome headless) trên SQLite | **51/51 thao tác pass**, 0 lỗi console (đăng nhập, mail, Jira, SharePoint, Calendar, Slack, Confluence, ServiceNow, Workday, Salesforce, Okta, API Keys, MCP playground) |
| `itsm_summary` / `tenureYears` / excerpt / snippet / lọc label (`json_each`) | Kiểm tra thủ công trên SQLite: kết quả khớp PostgreSQL |
| Đóng gói PyPI | `mock_mcp-1.1.1-py3-none-any.whl` (~4.1 MB) + sdist, `twine check` PASSED; cài venv Python 3.10 sạch: `mock-mcp serve` (không `DATABASE_URL`) tự tạo SQLite + seed + UI 200 + MCP 401/119 tool/60 tool + `jira_create_issue` (OPS-152) + lọc label + `stdio-bridge` + `seed --yes`; `mock-mcp serve --database-url postgresql://…` tự tạo DB + seed + UI 200 + `itsm_summary`; `mock-mcp doctor` báo đúng trạng thái; Node giả lập v20.11 bị chặn ở chế độ SQLite với gợi ý dùng PostgreSQL |
| Phát hành PyPI | **Đã publish `mock-mcp 1.1.1`** (https://pypi.org/project/mock-mcp/) ngày 2026-12-23 qua tag `v1.1.1` → GitHub Actions run [`51271303927`](https://github.com/harrytech88/mock-mcp/actions/runs/51271303927): job *Build wheel + test (sqlite)* ✅, *Build wheel + test (postgres)* ✅, *Publish to PyPI* ✅ (Trusted Publishing OIDC). Đã xác minh lại bằng `pip install mock-mcp==1.1.1` từ PyPI trong venv sạch: `mock-mcp serve` (không `DATABASE_URL`) tự tạo `~/.mock-mcp/mock-mcp.db` + seed, UI 200, MCP 401 khi thiếu key, 119 tool với key Full access, `itsm_summary` trả `slaBreachedCount: 4`. Wheel 4.01 MB + sdist 3.09 MB. |

---

# v1.1.0 — Xác thực bằng Bearer API key

## 1. Tính năng mới

- **Bearer API key cho toàn bộ REST API và MCP endpoint** (`POST /api/mcp`): mọi request phải gửi `Authorization: Bearer <api-key>` (hoặc `X-API-Key`). Thiếu/sai/thu hồi/hết hạn → `401` kèm `WWW-Authenticate: Bearer ...` và mã lỗi (`unauthorized`, `invalid_key`, `key_revoked`, `key_expired`).
- **Lưu key an toàn:** database chỉ lưu **SHA-256 hash** (`api_keys.key_hash`) và prefix 16 ký tự; raw key (`acme_live_<40 hex>`) chỉ trả về **một lần** khi tạo. Mỗi key có `owner_email`, `scopes`, `status` (active/revoked), `expires_at`, `last_used_at`, `request_count`, `revoked_at`.
- **Phân quyền theo scope:** `<system>:read` / `<system>:write` / `<system>:*` / `*` / `admin` cho 13 system (`workspace`, `directory`, `mail`, `jira`, `sharepoint`, `calendar`, `teams`, `chat`, `docs`, `itsm`, `people`, `crm`, `identity`). REST: `GET` cần `:read`, mutation cần `:write`; thiếu scope → `403 insufficient_scope` kèm `requiredScope`. MCP: `tools/list` **được lọc theo scope của key**; `tools/call` ngoài scope trả `result.isError = true` với thông báo `Forbidden ... lacks required scope`.
- **Acting user = owner của API key:** request xác thực bằng key nào thì mọi tool/REST mặc định thao tác dưới danh nghĩa owner của key đó (qua `AsyncLocalStorage`, không cần truyền tham số). Vẫn có thể truyền tường minh `actor`/`mailbox`/`email`/`organizer` để thay mặt người khác. `initialize` trả thêm phần "Current session" (tên key, prefix, owner, scopes).
- **Màn hình đăng nhập UI:** trang mới yêu cầu nhập API key (hoặc bấm 3 demo key để đăng nhập nhanh), topbar hiển thị prefix key + nút **Sign out**; key lưu trong `localStorage` và mirror sang cookie `acme_api_key` (SameSite=Lax) để link tải file hoạt động. `401` từ bất kỳ API nào sẽ tự động đưa về màn hình đăng nhập.
- **Trang quản lý API key `/api-keys`** (cần scope `admin`): xem phiên hiện tại (owner, scopes, transport, request count), danh sách toàn bộ key (prefix, owner, scopes, trạng thái active/revoked/expired, last used, expires), tạo key (preset Full access / Read-only / Sales assistant / Custom; chọn owner, thời hạn, từng scope read/write), hiển thị raw key một lần kèm nút copy, thu hồi key, bảng **Scope reference**.
- **REST quản lý key:** `GET /api/auth/me`, `GET/POST /api/keys`, `GET /api/keys/:id`, `DELETE /api/keys/:id` (hoặc `POST /api/keys/:id/revoke`). Validate scope hợp lệ, owner tồn tại, `expiresAt` phải ở tương lai.
- **MCP Console cập nhật:** hiển thị key đang xác thực (owner + scopes), snippet cấu hình cho HTTP/stdio/OpenCode/curl đều có `Authorization: Bearer <YOUR_API_KEY>` / `MCP_API_KEY`, catalog hiển thị scope yêu cầu của từng tool, playground gửi kèm key hiện tại.
- **stdio bridge:** đọc `MCP_API_KEY`, gửi `Authorization: Bearer`; chuyển HTTP `401` → JSON-RPC error `-32001`, HTTP `403` → `-32003` kèm thông báo rõ ràng.
- **5 API key mẫu** trong seed: full access (Alex Chen), read-only (Priya Sharma), sales assistant (James Wilson), revoked (David Okafor), expired (David Okafor).

## 2. Thay đổi hành vi (breaking)

- `POST /api/mcp` và **toàn bộ REST API** dưới `/api/*` (trừ `GET /api/mcp` trả `405`) **bắt buộc** có API key; request không có key trả `401`. Mọi MCP client/script cần bổ sung header `Authorization: Bearer <api-key>` (hoặc `MCP_API_KEY` cho stdio bridge).
- `tools/list` trả về **danh sách đã lọc theo scope** của key (key `*` vẫn thấy đủ 119 tool; key Read-only thấy 60 tool chỉ đọc; key Sales assistant thấy 65 tool).
- Default acting user khi không truyền tham số giờ là **owner của key** (trước đây luôn là `MCP_DEFAULT_ACTOR`). `MCP_DEFAULT_ACTOR` chỉ còn là fallback khi không có key owner.
- UI yêu cầu đăng nhập bằng API key trước khi sử dụng; key được lưu theo trình duyệt.
- Phiên bản server (`serverInfo.version`) và `package.json` nâng lên `1.1.0`.

## 3. Key mẫu & cách dùng nhanh

| Tên | Raw key | Owner | Scopes | Trạng thái |
|---|---|---|---|---|
| Full access — demo (Alex Chen) | `acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy` | alex.chen@acme.com | `*` | active |
| Read-only analyst — demo (Priya Sharma) | `acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu` | priya.sharma@acme.com | 13 scope `*:read` | active |
| Sales assistant — demo (James Wilson) | `acme_live_sa_9Kd4Wm1Pz7Xc3Vb8Nq2Lr6Tf5Hj0Gs` | james.wilson@acme.com | workspace/directory/mail/calendar/teams/chat/crm `:*`, sharepoint/docs `:read` | active |
| Legacy reporting bot (revoked) | `acme_live_rv_5Tz1Qp8Lm3Xc6Vb2Nq9Kr4Hd7Ws0Jy` | david.okafor@acme.com | workspace/directory/itsm/crm `:read` | revoked |
| CI pipeline (expired) | `acme_live_ex_2Mp6Tk9Wc3Zx7Vb1Nq5Lr8Hd4Gs0Jy` | david.okafor@acme.com | workspace/directory/jira `:read`, itsm `:*` | expired |

```bash
# Đăng nhập UI: mở http://localhost:3050 → bấm demo key "Full access — Alex Chen"

# REST
curl -s http://localhost:3050/api/jira/issues?project=OPS \
  -H 'Authorization: Bearer acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy'

# MCP
curl -s http://localhost:3050/api/mcp \
  -H 'Authorization: Bearer acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy' \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# stdio bridge
MCP_URL=http://localhost:3050/api/mcp MCP_API_KEY=acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy node mcp/stdio-bridge.mjs
```

Cấu hình MCP client (Streamable HTTP):

```json
{
  "mcpServers": {
    "acme-enterprise-mock": {
      "type": "http",
      "url": "http://localhost:3050/api/mcp",
      "headers": { "Authorization": "Bearer <YOUR_API_KEY>" }
    }
  }
}
```

## 4. Nâng cấp từ v1.0.0

```bash
npm install            # không thêm dependency mới
npm run db:reset       # tạo bảng api_keys + seed 5 key mẫu (xoá dữ liệu cũ)
npm run build && npm start
npm run smoke          # 215 checks (bao gồm auth/scopes + quản lý key)
```

Sau khi nâng cấp: cập nhật mọi MCP client/script thêm header `Authorization` (hoặc `MCP_API_KEY` cho stdio bridge); mở UI và đăng nhập bằng demo key Full access (hoặc key tự tạo).

## 5. Kiểm thử của v1.1.0

| Hạng mục | Kết quả |
|---|---|
| `npm run typecheck` | Pass |
| `npm run build` | Pass (14 trang + 15 route API, gồm `/api-keys`, `/api/auth/me`, `/api/keys`) |
| `npm run smoke` | **215/215 checks pass** — bổ sung 39 check cho auth/scopes/quản lý key: 401 không key/sai key/revoked/expired, `WWW-Authenticate`, `X-API-Key`, cookie, 403 `insufficient_scope` (REST), lọc `tools/list` theo scope (read-only 60, sales 65, jira-only 12), `Forbidden` khi gọi tool ngoài scope, default actor = key owner, tạo key → dùng → thu hồi → 401 ngay lập tức, validate scope/expiry, stdio bridge có/không có key |
| Kiểm thử tương tác UI (Chrome headless) | **51/51 thao tác pass**, 0 lỗi console — màn hình đăng nhập + demo key, topbar key prefix/sign out, dashboard & toàn bộ hệ thống, trang API Keys (list, tạo key read-only, hiện raw key một lần, thu hồi), đăng nhập bằng key read-only (bị chặn quản lý key nhưng đọc dữ liệu bình thường) |

## 6. Hạn chế đã biết của cơ chế xác thực

- Không có OAuth/OIDC, không có RBAC theo từng bản ghi, không mã hoá TLS (chạy HTTP nội bộ).
- Key hợp lệ vẫn có thể truyền tường minh `actor`/`mailbox`/`email` để thao tác thay mặt người khác (phục vụ kịch bản trợ lý điều hành); hệ thống thật thường giới hạn quyền này.
- Cookie `acme_api_key` (không HttpOnly) là tiện ích cho link tải file ở môi trường mock.
- Không có rate limit; raw key mẫu được công bố trong tài liệu vì đây là môi trường demo.

## 7. Đóng gói & phát hành PyPI (`pip install mock-mcp`)

Mục tiêu: dự án khác chỉ cần `pip install mock-mcp` và chạy service, **không clone code, không `npm install`, không build**.

- **`python/`** — package PyPI `mock-mcp` (build backend hatchling, CLI chỉ dùng stdlib, không dependency Python):
  - Bundle sẵn Next.js standalone server (UI + REST API + MCP endpoint), `seed.cjs` (self-contained, đã bundle `pg` + `dotenv`), `schema.sql`, `stdio-bridge.mjs` trong `mock_mcp_suite/_app/`.
  - Lệnh `mock-mcp` / `mock-mcp serve` (mặc định `127.0.0.1:3050`): tự tạo database nếu chưa có (khi user có quyền `CREATEDB`), tự tạo schema + seed dữ liệu mẫu ở lần chạy đầu, rồi khởi động server Node với `DATABASE_URL`, `NEXT_PUBLIC_APP_URL`, `MCP_DEFAULT_ACTOR`, `PORT`, `HOSTNAME`.
  - `mock-mcp seed --yes` (reset + seed), `mock-mcp doctor` (kiểm tra Node ≥ 20, bundle, PostgreSQL, schema, cổng), `mock-mcp stdio-bridge --api-key KEY` (cầu nối stdio cho Claude Desktop/Cursor), `mock-mcp version`.
  - Yêu cầu runtime: Python ≥ 3.9, **Node.js ≥ 20**, PostgreSQL ≥ 14. Wheel ~4.0 MB (bundle ~16 MB sau giải nén).
- **`packaging/build-python.sh`** (`npm run package:py`): build `NEXT_OUTPUT=standalone next build` (loại `sharp`/`@img` khỏi standalone nhờ `outputFileTracingExcludes` → bundle 66 MB còn ~20 MB), copy static assets/schema/stdio bridge, bundle `scripts/seed.ts` → `seed.cjs` bằng esbuild, gom vào `_app` (materialise symlink `.next/node_modules/<pkg>-<hash>` thành thư mục thật để wheel không bị mất `node_modules/pg`), rồi `python -m build` ra wheel + sdist trong `python/dist/`.
- **`scripts/seed.ts`**: thêm chế độ `--check` (exit 0 = schema sẵn sàng, 2 = database trống/chưa có, 1 = lỗi kết nối), biến `MOCK_SCHEMA_PATH`, và tự tạo database khi gặp lỗi `3D000` (kết nối vào database `postgres` với cùng credentials để `CREATE DATABASE`).
- **`next.config.ts`**: `output: 'standalone'` chỉ bật khi `NEXT_OUTPUT=standalone` (build thường vẫn dùng `next start`); `outputFileTracingExcludes` loại `sharp`/`@img`/`@emnapi`.
- **`.github/workflows/publish-pypi.yml`**: khi push tag `v*` (hoặc chạy tay để build/test) — CI cài Node 22 + Python 3.12, build wheel, `twine check`, cài wheel vào venv sạch, chạy `mock-mcp doctor`, `mock-mcp serve` với PostgreSQL service (kiểm tra auto-seed, UI 200, MCP 401 khi thiếu key, 119 tool với key Full access, `workspace_digest`, `stdio-bridge`, `seed --yes`), rồi publish lên PyPI qua **Trusted Publishing (OIDC)**; cần cấu hình trusted publisher một lần trên PyPI (hoặc dùng secret `PYPI_API_TOKEN`).
- **Kiểm thử đã thực hiện cục bộ:** `twine check` PASSED cho cả wheel và sdist; cài wheel trong venv Python 3.10 sạch → `mock-mcp doctor` OK; `mock-mcp serve --port 3061 --database-url …/pkgtest_auto` tự tạo database + seed + phục vụ (UI 200, MCP 401/119 tool/60 tool, REST 4 project, 401 khi thiếu key); `mock-mcp stdio-bridge` hoạt động có/không có key (`-32001`); `mock-mcp seed --yes` reset dữ liệu thành công.
- **Trạng thái phát hành:** **đã publish `mock-mcp 1.1.0` lên PyPI** (https://pypi.org/project/mock-mcp/) ngày 2026-12-23 qua tag `v1.1.0` → GitHub Actions run `51267888216` (build + test wheel với PostgreSQL service + Trusted Publishing OIDC, kết quả `success`). Đã xác minh lại bằng cách `pip install mock-mcp==1.1.0` từ PyPI trong venv sạch: `mock-mcp serve` tự tạo DB + seed, UI 200, MCP 401 khi thiếu key, 119 tool với key Full access, `stdio-bridge` trả `result`.

---

# v1.0.0 — Bản phát hành đầu tiên

## 1. Điểm nổi bật của bản phát hành

- **10 hệ thống enterprise được mock đầy đủ** trong một ứng dụng Next.js duy nhất: Mail (Outlook), Jira, SharePoint, Calendar + Microsoft Teams, Slack, Confluence, ServiceNow, Workday, Salesforce, Okta — mỗi hệ thống có **UI riêng**, **REST API** và **MCP tools**.
- **MCP server với 119 tools / 13 nhóm**, chạy trên endpoint `/api/mcp` theo chuẩn Streamable HTTP (JSON-RPC 2.0, stateless) — tương thích mọi MCP client hiện đại, kèm **stdio bridge** cho Claude Desktop / Cursor.
- **Một nguồn dữ liệu duy nhất (PostgreSQL):** thao tác của AI agent qua MCP và thao tác của người dùng trên UI/REST API dùng chung service layer → thay đổi hiển thị tức thì ở cả hai phía.
- **Giao diện theo phong cách AWS Console:** thanh điều hướng tối, sidebar dịch vụ, bảng dữ liệu gọn, badge trạng thái, modal/drawer, toast; CSS thuần không phụ thuộc UI framework.
- **MCP Console trên web (`/mcp`):** catalog 119 tool kèm JSON Schema, snippet cấu hình cho nhiều client, **playground** sinh form động từ schema để gọi thử tool và xem phản hồi JSON-RPC.
- **Dữ liệu seed phong phú, nhất quán theo cốt truyện** (Acme Corp: cloud migration, SOC 2, escalation khách hàng Globex, pipeline sales…) với ngày giờ tính tương đối theo thời điểm seed.
- **Kiểm thử tự động:** `npm run smoke` (176 checks end-to-end) + kiểm thử tương tác UI bằng Chrome headless (39 thao tác).

---

## 2. Hệ thống được mock

| Hệ thống | UI | REST API | MCP tools | Chức năng chính |
|---|---|---|---|---|
| **Mail** (Outlook) | `/mail` | `/api/mail/*` | 10 | 6 thư mục, thread, reply/reply-all, draft → gửi, star/read, move, delete (trash → vĩnh viễn), attachment metadata, tìm kiếm |
| **Jira** | `/jira` | `/api/jira/*` | 12 | Project, sprint, issue, workflow transition, board kéo-thả, comment, history, assign, labels, story points |
| **SharePoint** | `/sharepoint` | `/api/sharepoint/*` | 16 | Site/folder/file, upload tạo version mới, xem & khôi phục version, share/revoke, tìm kiếm nội dung, preview Markdown/ảnh, giới hạn 2 MB |
| **Calendar + Teams** | `/calendar`, `/teams/[code]` | `/api/calendar/*` | 10 | Lịch tháng, tạo event + meeting request, RSVP, Teams link/code/dial-in, chat trong meeting, lobby `/teams/<code>`, free/busy |
| **Slack** | `/slack` | `/api/chat/*` | 11 | Channel public/private, thread, DM, join/leave, search, auto-refresh |
| **Confluence** | `/confluence` | `/api/docs/*` | 11 | Space, cây page Markdown, editor, version history, comment |
| **ServiceNow** | `/servicenow` | `/api/itsm/*` | 8 | Incident/Request/Change, SLA P1–P4, assignment group, work note, resolve, dashboard summary |
| **Workday** | `/workday` | `/api/people/*` | 7 | Directory nhân viên, manager, sửa hồ sơ, đơn nghỉ phép + duyệt/từ chối, who-is-out |
| **Salesforce** | `/salesforce` | `/api/crm/*` | 15 | Account, Contact, Lead, Opportunity (stage + probability + weighted forecast), funnel, activity |
| **Okta Identity** | `/identity` | `/api/identity/*` | 14 | User lifecycle (active/suspended), group, SSO app, assignment trực tiếp & theo group, audit log |
| **Workspace** | `/` (Overview), `/mcp` | `/api/dashboard`, `/api/users` | 2 | Daily briefing (`workspace_digest`), tìm kiếm xuyên hệ thống (`search_everything`), dashboard tổng hợp |

---

## 3. MCP server

### 3.1. Thông số kỹ thuật

- Endpoint: `POST /api/mcp` (JSON-RPC 2.0, hỗ trợ batch; `GET` → `405` vì không mở SSE stream).
- Protocol versions: `2025-06-18` (mặc định), `2025-03-26`, `2024-11-05`.
- Methods: `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list` (rỗng), `prompts/list` (rỗng), `notifications/*` (HTTP 202).
- Stateless, không cần session, không xác thực (mock nội bộ).
- Kết quả tool: `content[0].text` + `structuredContent` (object) và `isError`; lỗi tham số/nghiệp vụ trả `isError: true` kèm thông báo; lỗi giao thức trả JSON-RPC error (`-32700`, `-32600`, `-32601`, `-32602`).
- `annotations`: `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint: false`.
- `initialize` trả về `instructions` hướng dẫn agent về acting user, định dạng ngày giờ, cách khám phá dữ liệu và xử lý lỗi.

### 3.2. Phân bố tools

| Nhóm | Tools | Nhóm | Tools |
|---|---|---|---|
| Workspace | 2 | Confluence | 11 |
| Directory | 3 | ServiceNow | 8 |
| Mail | 10 | Workday | 7 |
| Jira | 12 | Salesforce | 15 |
| SharePoint | 16 | Okta | 14 |
| Calendar | 8 | **Tổng** | **119** |
| Teams | 2 | | |
| Slack | 11 | | |

### 3.3. Cách kết nối (tóm tắt — chi tiết trong `docs/MCP_USAGE.md`)

- **Streamable HTTP:** trỏ client tới `http://localhost:3050/api/mcp`.
- **stdio (Claude Desktop / Cursor):** dùng `mcp/stdio-bridge.mjs` với biến `MCP_URL`.
- **OpenCode:** thêm vào `opencode.json` mục `mcp["acme-enterprise-mock"]` với `type: "remote"`, `url`.
- **curl:** `POST /api/mcp` với header `Content-Type: application/json`, `Accept: application/json, text/event-stream`.

### 3.4. Acting user

- Mặc định: `alex.chen@acme.com` (CTO) — cấu hình qua `MCP_DEFAULT_ACTOR` trong `.env`.
- Ghi đè theo từng lời gọi bằng `mailbox` / `email` / `actor` / `organizer` / `from` / `author` / `createdBy` tùy tool.
- UI có bộ chọn **Acting user** ở góc phải trên (lưu trong `localStorage`), áp dụng cho mọi trang.

---

## 4. Thay đổi & bổ sung trong v1.0.0

- Khởi tạo dự án Next.js 16 + React 19 + TypeScript strict; build production thành công (`npm run build`).
- Schema PostgreSQL gồm 30+ bảng cho 10 hệ thống + directory; script seed idempotent (`npm run db:reset`) với 15 user, ~100 email, 29 issue Jira, 18 item SharePoint, 14 event, 7 channel Slack, 11 page Confluence, 13 ticket ServiceNow, 10 đơn nghỉ phép, 10 opportunity CRM, 10 app Okta…
- Service layer đầy đủ với validation, thông báo lỗi thân thiện, ghi history/audit ở Jira, SharePoint, ServiceNow, Okta.
- REST API dạng catch-all route cho từng hệ thống (`/api/<system>/[...path]`) + endpoint tiện ích `/api/dashboard`, `/api/users`, `/api/mcp`.
- UI 13 trang: Overview dashboard, Mail, Jira (list/board/projects), SharePoint, Calendar & Teams (+ trang lobby `/teams/[code]`), Slack, Confluence, ServiceNow, Workday, Salesforce, Okta Identity, MCP Console.
- Component dùng chung: `AppShell`, `UserProvider`, `Avatar`, `Badge`, `Modal`, `Drawer`, toast, `Markdown` renderer (heading, list, checkbox, table, code block, trích dẫn), `RecipientInput`, bộ icon SVG nội bộ.
- MCP registry với 119 tool định nghĩa bằng zod → JSON Schema tự động; stdio bridge không phụ thuộc; smoke test `scripts/smoke.mjs`.
- Tài liệu: `README.md`, `docs/MCP_USAGE.md` (hướng dẫn sử dụng MCP chi tiết bằng tiếng Việt), `docs/RELEASE_NOTES.md` (tài liệu này), `.env.example`.

---

## 5. Hướng dẫn cài đặt & nâng cấp

```bash
# Cài đặt (lần đầu)
npm install
npm run db:reset        # tạo schema + seed dữ liệu vào database trong .env
npm run build && npm start   # hoặc: npm run dev
# Mở http://localhost:3050

# Kiểm tra sau khi chạy
npm run smoke           # 176 checks (MCP + REST + UI routes + stdio bridge)

# Làm sạch dữ liệu sau khi test
npm run db:reset
```

**Nâng cấp từ phiên bản cũ hơn:** chạy `npm run db:reset` để áp dụng schema mới (lưu ý: thao tác này **xoá toàn bộ dữ liệu** trong database `enterprise_mock`).

**Yêu cầu môi trường tối thiểu:** Node.js 20+, PostgreSQL 14+, database `enterprise_mock` tồn tại (hoặc dùng `CREATE DATABASE enterprise_mock;`).

**Biến môi trường:** `DATABASE_URL`, `NEXT_PUBLIC_APP_URL`, `MCP_DEFAULT_ACTOR` (xem `.env.example`).

---

## 6. Kết quả kiểm thử của bản phát hành

| Hạng mục | Công cụ | Kết quả |
|---|---|---|
| TypeScript strict | `npm run typecheck` | Pass |
| Build production | `npm run build` | Pass (13 trang + 13 route API) |
| Smoke test end-to-end | `npm run smoke` | **176/176 checks pass** — giao thức MCP, 13 nhóm tool (bao gồm luồng mutation đầy đủ), 23 REST endpoint, 13 UI route, stdio bridge |
| Kiểm thử tương tác UI | Chrome headless (CDP) | **39/39 thao tác pass**, 0 lỗi console/exception — mail reply & compose, Jira drawer/board/projects, SharePoint preview/versions/sharing, Calendar RSVP & tạo event, Slack gửi tin & thread, Confluence đọc trang & history, drawer ServiceNow/Workday/Salesforce/Okta, playground MCP |

---

## 7. Hạn chế đã biết

- Không có xác thực, phân quyền hay rate limit — chỉ dùng cho môi trường nội bộ / demo / phát triển agent.
- SharePoint mock giới hạn file 2 MB, lưu nội dung dạng UTF-8 text hoặc base64 (không có storage nhị phân thật).
- Email chỉ lưu trong database, không gửi ra ngoài; không có attachment nhị phân thực.
- MCP endpoint không hỗ trợ SSE stream (`GET` trả 405) và không có session; client chỉ hỗ trợ stdio cần dùng bridge đi kèm.
- Jira workflow và SLA ServiceNow là bộ quy tắc cố định, chưa cấu hình được từ UI.
- Dữ liệu seed dùng thời gian tương đối tại thời điểm chạy seed; sau nhiều ngày lịch/meeting sẽ trôi về quá khứ — chạy lại `npm run db:reset` để làm mới.
- Chưa có đồng bộ hai chiều với hệ thống thật (đúng bản chất mock).

---

## 8. Liên hệ & tài nguyên

- Hướng dẫn MCP đầy đủ (kết nối, danh sách 119 tool, tham số, kịch bản mẫu, xử lý sự cố): [`docs/MCP_USAGE.md`](MCP_USAGE.md)
- Tổng quan kiến trúc, cấu trúc thư mục, dữ liệu seed: [`README.md`](../README.md)
- MCP Console trực quan: `http://localhost:3050/mcp`
- Endpoint MCP: `http://localhost:3050/api/mcp`
