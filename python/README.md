# mock-mcp — Acme Enterprise Mock Suite

Chạy bộ **mock hệ thống enterprise** (Mail/Outlook, Jira, SharePoint, Calendar + Microsoft Teams, Slack, Confluence, ServiceNow, Workday, Salesforce, Okta) như **một service phụ trợ cục bộ** chỉ với một lệnh `pip install` — **không cần clone source code, không cần `npm install`, không cần build**.

Package đã đóng gói sẵn:

- **Web UI** theo phong cách AWS Console (14 trang) + **MCP Console** có playground gọi thử tool
- **REST API** cho từng hệ thống
- **MCP server** (Streamable HTTP, JSON-RPC 2.0) với **119 tools / 13 nhóm** cho AI agent
- **Xác thực Bearer API key** (hash SHA-256, owner, scopes, thu hồi, hết hạn) + 5 key mẫu
- **Script khởi tạo database + dữ liệu mẫu** (15 nhân viên, ~100 email, 29 issue, 18 file, 14 event, 13 ticket, 10 opportunity…)

Dữ liệu lưu trong **PostgreSQL** (bạn có thể dùng chung một Postgres cho nhiều dự án; mỗi dự án có thể trỏ tới database riêng).

---

## Yêu cầu

| Thành phần | Yêu cầu |
|---|---|
| Python | ≥ 3.9 (chỉ để chạy CLI `mock-mcp`) |
| Node.js | **≥ 20** tại thời điểm chạy (service chạy trên Node runtime; package đã kèm sẵn app đã build) |
| PostgreSQL | ≥ 14 (Docker hoặc cài sẵn). Database sẽ được **tự động tạo** nếu chưa có (khi user có quyền `CREATEDB`). |

## Cài đặt

```bash
pip install mock-mcp
```

## Bắt đầu nhanh (30 giây)

```bash
# 1. PostgreSQL (bỏ qua nếu bạn đã có sẵn Postgres)
docker run -d --name mock-mcp-pg \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=enterprise_mock \
  -p 5432:5432 postgres:16-alpine

# 2. Trỏ tới database (hoặc dùng --database-url, hoặc mặc định postgresql://postgres:postgres@127.0.0.1:5432/enterprise_mock)
export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/enterprise_mock

# 3. Chạy service — lần đầu tự tạo schema + seed dữ liệu mẫu
mock-mcp serve
```

Mở **http://localhost:3050** → đăng nhập bằng một trong các demo API key bên dưới → khám phá 10 hệ thống và MCP Console (`/mcp`).

```bash
mock-mcp doctor   # kiểm tra Node.js, database, cổng trước khi chạy
```

## Demo API key

| Tên | Key | Quyền |
|---|---|---|
| Full access — Alex Chen (CTO) | `acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy` | `*` — mọi hệ thống + quản lý key |
| Read-only analyst — Priya Sharma | `acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu` | 13 scope `*:read` (60 tool chỉ đọc) |
| Sales assistant — James Wilson | `acme_live_sa_9Kd4Wm1Pz7Xc3Vb8Nq2Lr6Tf5Hj0Gs` | mail, calendar, teams, chat, CRM… (65 tool) |
| Legacy reporting bot | `acme_live_rv_5Tz1Qp8Lm3Xc6Vb2Nq9Kr4Hd7Ws0Jy` | đã thu hồi → 401 |
| CI pipeline | `acme_live_ex_2Mp6Tk9Wc3Zx7Vb1Nq5Lr8Hd4Gs0Jy` | hết hạn → 401 |

Quản lý key tại **http://localhost:3050/api-keys** (cần key có scope `admin`, ví dụ key Full access) hoặc qua REST `POST /api/keys`.

## Kết nối AI agent qua MCP

Endpoint: `http://localhost:3050/api/mcp` — mọi request cần header `Authorization: Bearer <api-key>`.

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
| `mock-mcp` / `mock-mcp serve` | Chạy service (mặc định `127.0.0.1:3050`). Lần đầu tự tạo database/schema và seed dữ liệu. |
| `mock-mcp serve --port 8080 --host 0.0.0.0` | Đổi cổng / lắng nghe mọi interface (cho Docker, WSL, máy khác trong LAN). |
| `mock-mcp serve --database-url postgresql://user:pass@host:5432/db` | Trỏ tới PostgreSQL khác (hoặc dùng biến môi trường `DATABASE_URL`). |
| `mock-mcp serve --app-url http://mock.internal:3050` | Base URL dùng để sinh link join Teams. |
| `mock-mcp serve --no-auto-seed` | Không tự seed khi database trống. |
| `mock-mcp seed --yes` | **Xoá toàn bộ dữ liệu**, tạo lại schema và seed dữ liệu mẫu mới (ngày giờ tính theo thời điểm chạy). |
| `mock-mcp doctor` | Kiểm tra Node.js, bundle app, kết nối PostgreSQL, schema và cổng. |
| `mock-mcp stdio-bridge --api-key <key>` | Cầu nối stdio ↔ HTTP cho MCP client chỉ hỗ trợ stdio (đọc/ghi JSON-RPC trên stdin/stdout). |
| `mock-mcp version` | In phiên bản package và app bundle. |

### Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres:postgres@127.0.0.1:5432/enterprise_mock` | Kết nối PostgreSQL |
| `PORT` / `HOST` | `3050` / `127.0.0.1` | Cổng và địa chỉ lắng nghe |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:<port>` | Base URL cho link Teams |
| `MCP_DEFAULT_ACTOR` | `alex.chen@acme.com` | User fallback khi không có key owner |
| `MCP_API_KEY` | — | Key cho `stdio-bridge` (gửi dạng Bearer) |
| `MOCK_MCP_NODE` | `node` | Đường dẫn tới binary Node.js nếu không có trên `PATH` |

## Chạy như service nền (systemd)

```ini
# /etc/systemd/system/mock-mcp.service
[Unit]
Description=Acme Enterprise Mock Suite (mock-mcp)
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/mock-mcp serve --host 127.0.0.1 --port 3050
Environment=DATABASE_URL=postgresql://mock:secret@127.0.0.1:5432/enterprise_mock
Environment=MCP_DEFAULT_ACTOR=alex.chen@acme.com
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now mock-mcp
```

Hoặc đơn giản: `nohup mock-mcp serve > mock-mcp.log 2>&1 &`, hay dùng `tmux`/`pm2`/`supervisord`. Nhiều dự án có thể dùng chung một instance: mỗi dự án trỏ MCP client tới `http://localhost:3050/api/mcp` với key riêng (tạo key theo scope từng hệ thống).

## Lưu ý & giới hạn

- Đây là **mock nội bộ**: không có TLS, không có OAuth/OIDC, không rate limit; không expose trực tiếp ra Internet. Dùng `--host 127.0.0.1` (mặc định) hoặc đặt sau reverse proxy có kiểm soát.
- **Raw API key mẫu** được công bố trong tài liệu để tiện demo; key tạo mới chỉ hiển thị raw **một lần** (server chỉ lưu SHA-256 hash).
- File SharePoint mock giới hạn 2 MB; email không gửi ra ngoài; dữ liệu seed dùng thời gian tương đối lúc seed — chạy `mock-mcp seed --yes` để làm mới.
- Cần **Node.js ≥ 20** trên máy chạy service (package Python không kèm Node runtime).
- Database mặc định `enterprise_mock` — nếu dùng chung Postgres với dự án khác, có thể tạo database riêng: `--database-url postgresql://user:pass@host:5432/mock_mcp_other`.

## Tài liệu đầy đủ

- Hướng dẫn sử dụng MCP (119 tool, tham số, kịch bản mẫu, xử lý sự cố): <https://github.com/harrytech88/mock-mcp/blob/main/docs/MCP_USAGE.md>
- Release notes: <https://github.com/harrytech88/mock-mcp/blob/main/docs/RELEASE_NOTES.md>
- Mã nguồn: <https://github.com/harrytech88/mock-mcp>

---

### English summary

`mock-mcp` packages the Acme Enterprise Mock Suite (Next.js UI + REST API + MCP server with 119 tools, bearer API-key auth, PostgreSQL storage) as a pip-installable service. Requirements: Python 3.9+, Node.js 20+ at runtime, PostgreSQL 14+. Run `pip install mock-mcp`, start Postgres, then `mock-mcp serve` — the first start creates and seeds the database automatically. Open <http://localhost:3050>, sign in with the full-access demo key and connect any MCP client to `http://localhost:3050/api/mcp` with `Authorization: Bearer <api-key>`.
