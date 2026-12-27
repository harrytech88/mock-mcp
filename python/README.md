# mock-mcp — Acme Enterprise Mock Suite

Chạy bộ **mock hệ thống enterprise** (Mail/Outlook, Jira, SharePoint, Calendar + Microsoft Teams, Slack, Telegram (mock Bot API + bots), Confluence, ServiceNow, Workday, IT Devices/Asset Registry, Training/LMS, Meeting Room Booking, Employee Competency, Salesforce, Okta) như **một service phụ trợ cục bộ** chỉ với một lệnh `pip install` — **không cần clone source code, không cần `npm install`, không cần build, không cần cài PostgreSQL**.

Package đã đóng gói sẵn:

- **Web UI** theo phong cách AWS Console (19 trang — gồm Telegram `/telegram`, IT Devices `/devices`, Training `/training`, Room Booking `/rooms`, Competency `/competency`) + **MCP Console** có playground gọi thử tool
- **REST API** cho từng hệ thống
- **MCP server** (Streamable HTTP, JSON-RPC 2.0) với **204 tools / 18 nhóm** cho AI agent
- **Xác thực Bearer API key** (hash SHA-256, owner, scopes, thu hồi, hết hạn) + 5 key mẫu
- **Script khởi tạo database + dữ liệu mẫu** (23 nhân viên, ~100 email, 29 issue, 18 file, 14 event, 13 ticket, 10 opportunity, 8 khoá học/19 exam/8 lớp, 9 phòng/21 booking, 13 competency/11 assessment, 63 thiết bị/22 ticket cấp phát, 3 Telegram bots/4 chats/10 messages…)
- **Lưu trữ:** **SQLite là mặc định** (zero-config, file tại `~/.mock-mcp/mock-mcp.db`, tự tạo + seed ở lần chạy đầu). **PostgreSQL vẫn được hỗ trợ đầy đủ** nếu bạn muốn dùng chung hạ tầng với dự án khác (`DATABASE_URL=postgresql://…`).

---

## Yêu cầu

| Thành phần | Yêu cầu |
|---|---|
| Python | ≥ 3.9 (chỉ để chạy CLI `mock-mcp`) |
| Node.js | **≥ 22.13** cho chế độ SQLite mặc định (dùng `node:sqlite` có sẵn của Node). Nếu dùng PostgreSQL: Node ≥ 20 là đủ. |
| Database | **Không cần cài gì** (SQLite mặc định). Tùy chọn: PostgreSQL ≥ 14 nếu đặt `DATABASE_URL=postgresql://…`. |

## Cài đặt & chạy (15 giây, không cần Docker)

```bash
pip install mock-mcp
mock-mcp serve
```

Lần chạy đầu tiên tự động:
1. Tạo file SQLite `~/.mock-mcp/mock-mcp.db` (cùng thư mục với `schema.sqlite.sql`)
2. Seed dữ liệu mẫu Acme Corp + 5 API key
3. Khởi động service tại **http://localhost:3050**

Mở **http://localhost:3050** → đăng nhập bằng một trong các demo API key bên dưới → khám phá 15 hệ thống enterprise và MCP Console (`/mcp`).

```bash
mock-mcp doctor   # kiểm tra Node.js, database (SQLite/PostgreSQL), cổng
```

### Tùy chọn database

```bash
# Mặc định — SQLite zero-config tại ~/.mock-mcp/mock-mcp.db
mock-mcp serve

# SQLite ở đường dẫn khác
mock-mcp serve --database-url sqlite:///var/lib/mock-mcp/data.db
# hoặc: MOCK_MCP_DB_PATH=/var/lib/mock-mcp/data.db mock-mcp serve

# PostgreSQL (tùy chọn) — cần PostgreSQL ≥ 14
docker run -d --name mock-mcp-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=enterprise_mock -p 5432:5432 postgres:16-alpine
mock-mcp serve --database-url postgresql://postgres:postgres@127.0.0.1:5432/enterprise_mock
# hoặc: export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/enterprise_mock
```

Với PostgreSQL, database sẽ được tự động tạo nếu chưa có (khi user có quyền `CREATEDB`) và tự seed ở lần chạy đầu. Dữ liệu seed và hành vi API/MCP giống nhau ở cả hai backend.

## Demo API key

| Tên | Key | Quyền |
|---|---|---|
| Full access — Alex Chen (CTO) | `acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy` | `*` — mọi hệ thống + quản lý key |
| Read-only analyst — Priya Sharma | `acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu` | 18 scope `*:read` (96 tool chỉ đọc) |
| Sales assistant — James Wilson | `acme_live_sa_9Kd4Wm1Pz7Xc3Vb8Nq2Lr6Tf5Hj0Gs` | mail, calendar, teams, chat, CRM… (65 tool) |
| Legacy reporting bot | `acme_live_rv_5Tz1Qp8Lm3Xc6Vb2Nq9Kr4Hd7Ws0Jy` | đã thu hồi → 401 |
| CI pipeline | `acme_live_ex_2Mp6Tk9Wc3Zx7Vb1Nq5Lr8Hd4Gs0Jy` | hết hạn → 401 |

Quản lý key tại **http://localhost:3050/api-keys** (cần key có scope `admin`, ví dụ key Full access) hoặc qua REST `POST /api/keys`.

## Kết nối AI agent qua MCP

Endpoint: `http://localhost:3050/api/mcp` — mọi request cần header `Authorization: Bearer <api-key>`.

Ngoài MCP, bản v1.4.0 có thêm **mock Telegram Bot API** tương thích một phần tại `http://localhost:3050/api/telegram/bot/<bot-token>/<method>` (getMe, getUpdates, sendMessage, editMessageText, deleteMessage, sendChatAction, getChat) — xác thực bằng bot token trong URL giống api.telegram.org; UI Telegram tại `/telegram` đóng vai trò client cho con người. Bot token demo: `7001001:ACME-HELPDESK-9f2c1a7b` (@acme_helpdesk_bot), `7001002:ACME-HR-4d8e2f6a` (@acme_hr_bot), `7001003:ACME-LMS-7b3c9d1e` (@acme_training_bot).

**Client hỗ trợ Streamable HTTP** (Cursor, Windsurf, Continue, OpenCode…):

```json
{
  "mcpServers": {
    "acme-enterprise-mock": {
      "type": "http",
      "url": "http://localhost:3050/api/mcp",
      "headers": { "Authorization": "Bearer acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy" }
    }
  }
}
```

**Client chỉ hỗ trợ stdio** (Claude Desktop, Cursor bản cũ…) — dùng bridge có sẵn trong package:

```json
{
  "mcpServers": {
    "acme-enterprise-mock": {
      "command": "mock-mcp",
      "args": ["stdio-bridge"],
      "env": {
        "MCP_API_KEY": "acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy"
      }
    }
  }
}
```

**Gọi thử bằng curl:**

```bash
KEY=acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy
curl -s http://localhost:3050/api/mcp \
  -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"workspace_digest","arguments":{}}}'
```

Tool tiêu biểu: `workspace_digest` (daily briefing), `search_everything` (tìm kiếm xuyên hệ thống), `mail_send_email`, `jira_create_issue`, `sharepoint_upload_file`, `calendar_create_event` (kèm Teams meeting), `teams_send_meeting_chat`, `chat_post_message`, `docs_create_page`, `itsm_create_ticket`, `people_submit_time_off`, `crm_update_opportunity`, `identity_assign_app`…

## Lệnh CLI

| Lệnh | Mô tả |
|---|---|
| `mock-mcp` / `mock-mcp serve` | Chạy service (mặc định `127.0.0.1:3050`). Database trống/chưa có → tự tạo schema + seed. |
| `mock-mcp serve --port 8080 --host 0.0.0.0` | Đổi cổng / lắng nghe mọi interface (Docker, WSL, LAN). |
| `mock-mcp serve --database-url sqlite:///path/to/file.db` | Dùng file SQLite khác (mặc định `~/.mock-mcp/mock-mcp.db`). |
| `mock-mcp serve --database-url postgresql://user:pass@host:5432/db` | Dùng PostgreSQL (hoặc đặt `DATABASE_URL`). |
| `mock-mcp serve --app-url http://mock.internal:3050` | Base URL dùng để sinh link join Teams. |
| `mock-mcp serve --no-auto-seed` | Không tự seed khi database trống. |
| `mock-mcp seed --yes` | **Xoá toàn bộ dữ liệu**, tạo lại schema và seed dữ liệu mẫu mới (ngày giờ tính theo thời điểm chạy). |
| `mock-mcp doctor` | Kiểm tra Node.js, bundle app, database (SQLite/PostgreSQL: tồn tại, schema, seed) và cổng. |
| `mock-mcp stdio-bridge --api-key <key>` | Cầu nối stdio ↔ HTTP cho MCP client chỉ hỗ trợ stdio. |
| `mock-mcp version` | In phiên bản package và app bundle. |

### Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DATABASE_URL` | *(không đặt → SQLite)* | `postgresql://user:pass@host:5432/db` hoặc `sqlite:///path/to/file.db`. Không đặt = SQLite tại `MOCK_MCP_DB_PATH` / `~/.mock-mcp/mock-mcp.db`. |
| `MOCK_MCP_DB_PATH` | `~/.mock-mcp/mock-mcp.db` | Đường dẫn file SQLite mặc định (khi không đặt `DATABASE_URL`). |
| `PORT` / `HOST` | `3050` / `127.0.0.1` | Cổng và địa chỉ lắng nghe. |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:<port>` | Base URL cho link Teams. |
| `MCP_DEFAULT_ACTOR` | `alex.chen@acme.com` | User fallback khi không có key owner. |
| `MCP_API_KEY` | — | Key cho `stdio-bridge` (gửi dạng Bearer). |
| `MOCK_MCP_NODE` | `node` | Đường dẫn tới binary Node.js nếu không có trên `PATH`. |

## Chạy như service nền (systemd)

```ini
# /etc/systemd/system/mock-mcp.service
[Unit]
Description=Acme Enterprise Mock Suite (mock-mcp)
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/mock-mcp serve --host 127.0.0.1 --port 3050
# Mặc định dùng SQLite tại ~/.mock-mcp/mock-mcp.db (của user chạy service).
# Tuỳ chọn SQLite khác: Environment=MOCK_MCP_DB_PATH=/var/lib/mock-mcp/mock-mcp.db
# Tuỳ chọn PostgreSQL:  Environment=DATABASE_URL=postgresql://mock:secret@127.0.0.1:5432/enterprise_mock
Environment=MCP_DEFAULT_ACTOR=alex.chen@acme.com
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now mock-mcp
```

Hoặc đơn giản: `nohup mock-mcp serve > mock-mcp.log 2>&1 &`, hay dùng `tmux`/`pm2`/`supervisord`. Nhiều dự án có thể dùng chung một instance: mỗi dự án trỏ MCP client tới `http://localhost:3050/api/mcp` với key riêng (tạo key theo scope từng hệ thống). Nếu muốn tách dữ liệu hoàn toàn, chạy thêm instance với `--port` khác và `--database-url sqlite:///path/riêng.db` (hoặc database Postgres riêng).

## Lưu ý & giới hạn

- **SQLite (mặc định):** một file duy nhất (`~/.mock-mcp/mock-mcp.db`, journal WAL), không cần cài đặt hay cấu hình gì; phù hợp cho service phụ trợ cục bộ. Xoá file = reset sạch (hoặc `mock-mcp seed --yes`). Không khuyến nghị cho nhiều process ghi đồng thời qua NFS/network share.
- **PostgreSQL (tùy chọn):** dùng khi cần nhiều instance/process chia sẻ dữ liệu hoặc hạ tầng sẵn có; hành vi API/MCP/tool giống hệt SQLite.
- Đây là **mock nội bộ**: không có TLS, không có OAuth/OIDC, không rate limit; không expose trực tiếp ra Internet. Dùng `--host 127.0.0.1` (mặc định) hoặc đặt sau reverse proxy có kiểm soát.
- **Raw API key mẫu** được công bố trong tài liệu để tiện demo; key tạo mới chỉ hiển thị raw **một lần** (server chỉ lưu SHA-256 hash).
- File SharePoint mock giới hạn 2 MB; email không gửi ra ngoài; dữ liệu seed dùng thời gian tương đối lúc seed — chạy `mock-mcp seed --yes` để làm mới.
- Cần **Node.js ≥ 22.13** cho chế độ SQLite mặc định (package Python không kèm Node runtime). Với Node.js 20–22.12, dùng PostgreSQL để chạy được.

## Tài liệu đầy đủ

- Hướng dẫn sử dụng MCP (204 tool, tham số, kịch bản mẫu, xử lý sự cố): <https://github.com/harrytech88/mock-mcp/blob/main/docs/MCP_USAGE.md>
- Release notes: <https://github.com/harrytech88/mock-mcp/blob/main/docs/RELEASE_NOTES.md>
- Mã nguồn: <https://github.com/harrytech88/mock-mcp>

---

### English summary

`mock-mcp` packages the Acme Enterprise Mock Suite (Next.js UI + REST API + MCP server with 204 tools, bearer API-key auth) as a pip-installable service. **Storage defaults to a zero-config SQLite file (`~/.mock-mcp/mock-mcp.db`); PostgreSQL remains fully supported via `DATABASE_URL=postgresql://…`.** Requirements: Python 3.9+, Node.js 22.13+ for the default SQLite mode (Node.js 20+ with PostgreSQL). Run `pip install mock-mcp && mock-mcp serve` — the first start creates and seeds the database automatically. Open <http://localhost:3050>, sign in with the full-access demo key and connect any MCP client to `http://localhost:3050/api/mcp` with `Authorization: Bearer <api-key>`.
