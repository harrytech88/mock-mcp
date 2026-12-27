# Hướng dẫn sử dụng MCP — Acme Enterprise Mock Suite v1.4.0

> **Đối tượng:** kỹ sư tích hợp AI agent, người viết prompt, QA và quản trị viên hệ thống mock.
> **Phạm vi:** xác thực bằng Bearer API key, cách kết nối, khám phá và gọi 204 MCP tools của bộ mock enterprise (Mail, Jira, SharePoint, Calendar + Teams, Slack, Telegram (mock Bot API), Confluence, ServiceNow, Workday, IT Devices, Training, Room Booking, Competency, Salesforce, Okta) trên endpoint `/api/mcp`.
> **Phiên bản:** 1.4.0 · Next.js 16 · SQLite mặc định (`node:sqlite`) hoặc PostgreSQL 16 · MCP protocol `2025-06-18` (tương thích `2025-03-26`, `2024-11-05`).
> **Bắt buộc từ v1.1.0:** mọi request tới `/api/mcp` và REST API phải gửi kèm `Authorization: Bearer <api-key>` (xem mục 2).

---

## 1. Tổng quan

| Thông số | Giá trị |
|---|---|
| Tên server | `acme-enterprise-mock` (title: `Acme Enterprise Mock Suite`) |
| Endpoint | `http://localhost:3050/api/mcp` |
| Transport | Streamable HTTP — **stateless** (không cần `Mcp-Session-Id`, không có SSE stream) |
| Định dạng | JSON-RPC 2.0 (`POST`), hỗ trợ batch; `GET` trả `405` |
| Xác thực | **Bearer API key bắt buộc** (`Authorization: Bearer <api-key>`, hoặc `X-API-Key`) — key có owner, scopes, trạng thái active/revoked, expires_at; xem mục 2 |
| Số tool | **204** tools / 18 nhóm |
| Kiểu trả về | `content[0].text` (JSON pretty-printed) + `structuredContent` (khi kết quả là object) |
| Dữ liệu | **SQLite mặc định** (`~/.mock-mcp/mock-mcp.db`, zero-config) hoặc **PostgreSQL** (`DATABASE_URL=postgresql://…`) — dùng chung với UI và REST API, hành vi giống hệt nhau |
| UI console | `http://localhost:3050/mcp` (catalog, cấu hình mẫu, playground) |
| stdio bridge | `mcp/stdio-bridge.mjs` (không cần dependency) |

**Điểm cốt lõi:** mỗi tool là một wrapper mỏng gọi service layer trong `src/lib/services`. Vì vậy mọi thay đổi agent thực hiện qua MCP (gửi mail, tạo issue, upload file, tạo Teams meeting, duyệt nghỉ phép…) **xuất hiện ngay lập tức trên UI** và có thể được người dùng kiểm tra lại; ngược lại thao tác trên UI cũng được agent nhìn thấy.

**Phân quyền:** mỗi API key có danh sách scopes (ví dụ `jira:read`, `mail:write`, `crm:*`, `*`). `tools/list` chỉ trả về các tool mà key được phép gọi; `tools/call` với tool ngoài scope trả `isError: true` kèm thông báo `Forbidden ... lacks required scope`.

---

## 2. Xác thực bằng API key (bắt buộc)

### 2.1. Header xác thực

Mọi request tới `POST /api/mcp` (và mọi REST API dưới `/api/*`, trừ tài liệu này) phải gửi một API key:

```http
Authorization: Bearer acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy
```

- Header thay thế: `X-API-Key: <api-key>` (tiện cho công cụ chỉ cấu hình được custom header).
- Trong trình duyệt, UI lưu key vào `localStorage` và mirror sang cookie `acme_api_key` (SameSite=Lax) để các link tải file trực tiếp hoạt động; client API nên dùng `Authorization: Bearer`.
- Key có dạng `acme_live_<40 ký tự hex>`; server **chỉ lưu SHA-256 hash** và prefix 16 ký tự đầu để hiển thị. Raw key chỉ trả về một lần khi tạo.
- Mỗi request hợp lệ cập nhật `last_used_at` và tăng `request_count` của key.

### 2.2. Key mẫu (seed sẵn)

| Tên | Raw key | Owner (acting user mặc định) | Scopes | Trạng thái |
|---|---|---|---|---|
| Full access — demo | `acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy` | alex.chen@acme.com (CTO) | `*` (tất cả + quản lý key) | active |
| Read-only analyst — demo | `acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu` | priya.sharma@acme.com (VP Engineering) | `workspace:read`, `directory:read`, `mail:read`, `jira:read`, `sharepoint:read`, `calendar:read`, `teams:read`, `chat:read`, `docs:read`, `itsm:read`, `people:read`, `crm:read`, `identity:read`, `training:read`, `rooms:read`, `competency:read`, `devices:read`, `telegram:read` | active |
| Sales assistant — demo | `acme_live_sa_9Kd4Wm1Pz7Xc3Vb8Nq2Lr6Tf5Hj0Gs` | james.wilson@acme.com (Director of Sales) | `workspace:*`, `directory:*`, `mail:*`, `calendar:*`, `teams:*`, `chat:*`, `crm:*`, `sharepoint:read`, `docs:read` | active |
| Legacy reporting bot | `acme_live_rv_5Tz1Qp8Lm3Xc6Vb2Nq9Kr4Hd7Ws0Jy` | david.okafor@acme.com | `workspace:read`, `directory:read`, `itsm:read`, `crm:read` | revoked → **401** |
| CI pipeline | `acme_live_ex_2Mp6Tk9Wc3Zx7Vb1Nq5Lr8Hd4Gs0Jy` | david.okafor@acme.com | `workspace:read`, `directory:read`, `jira:read`, `itsm:*` | expired → **401** |

> Đây là môi trường mock nên raw key mẫu được công bố để tiện demo và test. Khi tạo key mới qua UI (`/api-keys`) hoặc `POST /api/keys`, raw key chỉ hiển thị đúng một lần.

### 2.3. Scopes & quy tắc ánh xạ

| Scope | Cho phép |
|---|---|
| `<system>:read` | REST `GET` + MCP tool có `readOnlyHint: true` thuộc hệ thống đó |
| `<system>:write` | REST `POST/PATCH/PUT/DELETE` + MCP tool ghi (tạo/cập nhật/xoá) thuộc hệ thống đó |
| `<system>:*` | Cả `read` và `write` của hệ thống |
| `*` | Toàn bộ quyền, bao gồm quản lý API key |
| `admin` | Chỉ quản lý API key (`/api/keys`) |

`<system>`: `workspace`, `directory`, `mail`, `jira`, `sharepoint`, `calendar`, `teams`, `chat`, `docs`, `itsm`, `people`, `crm`, `identity`, `training`, `rooms`, `competency`, `devices`, `telegram`. (18 system — key Read-only có 18 scope `*:read` và thấy **96 tool** chỉ đọc.)

Ánh xạ nhóm MCP tool → system: Workspace→`workspace`, Directory→`directory`, Mail→`mail`, Jira→`jira`, SharePoint→`sharepoint`, Calendar→`calendar`, Teams→`teams`, Rooms→`rooms`, Slack→`chat`, Telegram→`telegram`, Confluence→`docs`, ServiceNow→`itsm`, Workday→`people`, Devices→`devices`, Training→`training`, Competency→`competency`, Salesforce→`crm`, Okta→`identity`.

Ví dụ: `mail_send_email` cần `mail:write`; `mail_list_messages` cần `mail:read`; key chỉ có `jira:read, jira:write` sẽ thấy đúng **12 tool** Jira trong `tools/list`; key Sales assistant thấy **65 tool** (không có Jira/Okta/Training/Rooms/Competency, SharePoint/Confluence chỉ đọc); key Read-only thấy **96 tool** chỉ đọc.

### 2.4. Hành vi khi xác thực thất bại

| Tình huống | HTTP status | Body / kết quả |
|---|---|---|
| Không gửi key | `401` + `WWW-Authenticate: Bearer ...` | `{"error":"Unauthorized: missing API key...","code":"unauthorized"}` |
| Key sai | `401` | `code: "invalid_key"` |
| Key đã thu hồi | `401` | `code: "key_revoked"` |
| Key hết hạn | `401` | `code: "key_expired"` |
| Thiếu scope (REST) | `403` | `code: "insufficient_scope"`, `requiredScope: "jira:write"`, `keyScopes: [...]` |
| Thiếu scope (MCP `tools/call`) | `200` (JSON-RPC thành công) | `result.isError: true`, text: `Forbidden: API key "..." (prefix…) lacks required scope "<scope>" for tool <name>.` |
| Tool bị ẩn khỏi `tools/list` | — | Agent chỉ thấy các tool trong scope của key; gọi tool ngoài scope vẫn bị chặn như trên |
| `GET /api/mcp` | `405` | Endpoint không mở SSE stream (không cần key để nhận thông báo này) |

### 2.5. Acting user & quyền thay mặt người khác

- Request xác thực bằng key nào thì **owner của key** là acting user mặc định cho mọi tool (mailbox, organizer, reporter, approver…). Ví dụ key Read-only của Priya gọi `workspace_digest` sẽ nhận digest của Priya; gọi `mail_list_folders` sẽ mở hộp thư Priya.
- Có thể truyền tường minh `mailbox` / `email` / `actor` / `organizer` / `from` / `author` để thao tác thay mặt người khác (mô phỏng trợ lý điều hành). Cơ chế này không bị giới hạn bởi owner trong bản mock.
- `MCP_DEFAULT_ACTOR` (mặc định `alex.chen@acme.com`) chỉ là fallback khi service được gọi không qua request đã xác thực.

### 2.6. Quản lý key

- **UI:** đăng nhập tại `/` bằng demo key → mở **API Keys** (`/api-keys`, cần scope `admin`): xem key hiện tại, danh sách key (prefix, owner, scopes, trạng thái active/revoked/expired, request count, last used), tạo key (preset Full access / Read-only / Sales assistant / Custom, chọn owner, thời hạn, từng scope read/write), xem raw key một lần, thu hồi key.
- **REST (cần scope `admin`):**

| Method & path | Mô tả |
|---|---|
| `GET /api/auth/me` | Thông tin key + owner + scopes (mọi key hợp lệ) |
| `GET /api/keys` | Danh sách key (không có hash) + scope catalog |
| `GET /api/keys/:id` | Chi tiết một key |
| `POST /api/keys` | Tạo key `{name, description?, ownerEmail?, scopes?, expiresAt?}` → `201 {key, rawKey}` |
| `DELETE /api/keys/:id` (hoặc `POST /api/keys/:id/revoke`) | Thu hồi key — có hiệu lực ngay với request kế tiếp |

```bash
# Tạo key chỉ được đọc/ghi Jira, thuộc về Diego
curl -s -X POST http://localhost:3050/api/keys \
  -H 'Authorization: Bearer acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy' \
  -H 'Content-Type: application/json' \
  -d '{"name":"Jira bot","ownerEmail":"diego.morales@acme.com","scopes":["jira:read","jira:write"]}'
```

## 3. Kết nối AI agent

> **Chạy service không cần clone code:** `pip install mock-mcp` → `mock-mcp serve` — mặc định dùng **SQLite** tại `~/.mock-mcp/mock-mcp.db` (không cần cài PostgreSQL; yêu cầu Node.js ≥ 22.13). Lần đầu tự tạo schema + seed dữ liệu, phục vụ tại `http://127.0.0.1:3050`. Muốn dùng PostgreSQL: `mock-mcp serve --database-url postgresql://user:pass@host:5432/enterprise_mock` (Node.js ≥ 20 là đủ). Khi dùng package PyPI, client chỉ hỗ trợ stdio có thể dùng lệnh `mock-mcp stdio-bridge` với biến `MCP_API_KEY` thay cho đường dẫn `mcp/stdio-bridge.mjs`. Chi tiết: mục 6 của [`README.md`](../README.md).

### 3.1. Client hỗ trợ Streamable HTTP (khuyến nghị)

Trỏ trực tiếp tới `http://localhost:3050/api/mcp`.

**Cấu hình dạng `mcpServers` (nhiều client như Cursor, Windsurf, Continue…):**

```json
{
  "mcpServers": {
    "acme-enterprise-mock": {
      "type": "http",
      "url": "http://localhost:3050/api/mcp",
      "headers": {
        "Authorization": "Bearer acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy"
      }
    }
  }
}
```

> Thay key bằng key của bạn (demo key Full access ở mục 2.2, hoặc key tự tạo ở `/api-keys`). Nếu client không hỗ trợ `headers` cho HTTP server, hãy dùng stdio bridge (mục 3.2) với biến `MCP_API_KEY`.

**OpenCode** (`opencode.json` ở thư mục dự án hoặc `~/.config/opencode/opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "acme-enterprise-mock": {
      "type": "remote",
      "url": "http://localhost:3050/api/mcp",
      "headers": {
        "Authorization": "Bearer acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy"
      },
      "enabled": true
    }
  }
}
```

### 3.2. Client chỉ hỗ trợ stdio (Claude Desktop, Cursor bản cũ…)

Dùng cầu nối `mcp/stdio-bridge.mjs` (Node >= 20, không cần cài thêm gì). Bridge đọc JSON-RPC theo dòng từ `stdin`, chuyển tới `MCP_URL` kèm header `Authorization: Bearer <MCP_API_KEY>` và ghi phản hồi ra `stdout`.

```json
{
  "mcpServers": {
    "acme-enterprise-mock": {
      "command": "node",
      "args": ["/home/c-labs/Desktop/DW-mock-mcp/mcp/stdio-bridge.mjs"],
      "env": {
        "MCP_URL": "http://localhost:3050/api/mcp",
        "MCP_API_KEY": "acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy"
      }
    }
  }
}
```

> Thay đường dẫn tuyệt đối ở `args[0]` cho đúng với máy của bạn và thay `MCP_API_KEY` bằng key của bạn. Nếu thiếu/sai key, bridge chuyển HTTP 401 thành JSON-RPC error `-32001` (và HTTP 403 thành `-32003`) để client hiển thị thông báo thay vì treo.

Kiểm tra bridge thủ công:

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"cli","version":"1"}}}' '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | \
  MCP_URL=http://localhost:3050/api/mcp MCP_API_KEY=acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy node mcp/stdio-bridge.mjs | head -c 300
```

### 3.3. Gọi bằng curl

```bash
# Key demo (Full access — Alex Chen). Thay bằng key của bạn khi dùng thật.
KEY='acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy'

# Liệt kê tool (chỉ trả các tool trong scope của key)
curl -s http://localhost:3050/api/mcp \
  -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Gọi tool
curl -s http://localhost:3050/api/mcp \
  -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"workspace_digest","arguments":{}}}'

# Không có key → HTTP 401
curl -i -s -X POST http://localhost:3050/api/mcp -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"ping"}'
```

---

## 4. Quy ước quan trọng

### 4.1. Acting user (ai đang thao tác?)

Mỗi tool cần biết "ai" đang gửi mail / tạo issue / tổ chức họp. Thứ tự ưu tiên:

1. Tham số trong tool: `actor`, `mailbox`, `email`, `organizer`, `from`, `author`, `createdBy`, `requesterEmail`… (tùy tool).
2. Nếu không truyền → dùng **owner của API key** đã xác thực request đó (ví dụ key Full access mặc định là Alex Chen; key Read-only là Priya Sharma; key Sales assistant là James Wilson).
3. `MCP_DEFAULT_ACTOR` (mặc định `alex.chen@acme.com`) chỉ là fallback khi không có key owner.
4. Nếu truyền một email **không tồn tại trong directory** → tool trả lỗi `isError: true` kèm gợi ý dùng `directory_list_users`.

**Danh sách user seed:**

| Email | Họ tên | Chức danh | Phòng ban |
|---|---|---|---|
| `meera.nair@acme.com` | Meera Nair | Chief Executive Officer | Executive |
| `alex.chen@acme.com` | Alex Chen | Chief Technology Officer *(owner của key Full access demo)* | Technology |
| `robert.liu@acme.com` | Robert Liu | Chief Financial Officer | Finance |
| `priya.sharma@acme.com` | Priya Sharma | VP of Engineering | Engineering |
| `marcus.johnson@acme.com` | Marcus Johnson | Engineering Manager, Platform | Engineering |
| `emily.zhang@acme.com` | Emily Zhang | Senior Backend Engineer | Engineering |
| `diego.morales@acme.com` | Diego Morales | Site Reliability Engineer | Engineering |
| `sarah.kim@acme.com` | Sarah Kim | Product Manager | Product |
| `david.okafor@acme.com` | David Okafor | IT Support Manager | IT |
| `lena.petrov@acme.com` | Lena Petrov | Security Engineer | Security |
| `james.wilson@acme.com` | James Wilson | Director of Sales | Sales |
| `sofia.rossi@acme.com` | Sofia Rossi | Account Executive | Sales |
| `nina.patel@acme.com` | Nina Patel | Customer Success Manager | Customer Success |
| `hannah.lee@acme.com` | Hannah Lee | HR Business Partner | People |
| `tom.becker@acme.com` | Tom Becker | Finance Analyst | Finance |

**Cách agent nên làm việc với nhiều người:**
- Muốn thao tác *thay mặt* người khác: truyền `mailbox` / `actor` / `email` / `organizer` tương ứng.
- Ví dụ: đọc hộp thư của Priya → `mail_list_messages({ "mailbox": "priya.sharma@acme.com", "folder": "inbox" })`.
- Ví dụ: duyệt đơn nghỉ phép của Emily → `people_decide_time_off({ "id": 4, "decision": "approve", "actor": "marcus.johnson@acme.com" })` (người duyệt phải là approver hoặc HR).

### 4.2. Định dạng ngày giờ

- Trường ngày-giờ (`startAt`, `endAt`, `start`, `end`): **ISO 8601**, nên kèm offset, ví dụ `2026-12-24T14:00:00+07:00` hoặc `2026-12-24T07:00:00Z`.
- Trường chỉ ngày (`dueDate`, `closeDate`, `startDate`, `endDate`, `from`, `to` của who-is-out): `YYYY-MM-DD`.
- `calendar_create_event` / `calendar_update_event` yêu cầu `endAt > startAt`.
- `people_submit_time_off` tự tính số ngày làm việc (Mon–Fri); có thể truyền `days` để ghi đè.

### 4.3. Kết quả trả về & lỗi

**Thành công (object):**

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": {
    "content": [{ "type": "text", "text": "{ ...JSON pretty... }" }],
    "structuredContent": { "...": "cùng dữ liệu với text" },
    "isError": false
  }
}
```

**Thành công (mảng):** ví dụ `mail_list_folders` trả mảng → chỉ có `content[0].text` (JSON mảng), không có `structuredContent`.

**Lỗi nghiệp vụ / tham số (tool chạy nhưng thất bại):** JSON-RPC vẫn thành công, `result.isError = true`, `content[0].text` là thông báo lỗi rõ ràng (tiếng Anh), ví dụ:

```json
{ "jsonrpc": "2.0", "id": 5, "result": { "content": [{ "type": "text", "text": "Cannot move OPS-143 from \"Done\" to \"In Review\". Allowed: In Progress, To Do" }], "isError": true } }
```

**Lỗi xác thực / phân quyền (HTTP-level, trước khi vào JSON-RPC):**

| HTTP | `code` | Khi nào | Cách xử lý |
|---|---|---|---|
| `401` | `unauthorized` | Không gửi key (thiếu header `Authorization: Bearer ...`) | Thêm header Authorization cho mọi request |
| `401` | `invalid_key` | Key sai/không tồn tại | Kiểm tra lại key (chỉ prefix hiển thị trong UI; raw key lấy khi tạo) |
| `401` | `key_revoked` | Key đã bị thu hồi | Tạo key mới ở `/api-keys` (cần scope `admin`) |
| `401` | `key_expired` | Key quá `expires_at` | Gia hạn bằng cách tạo key mới |
| `403` | `insufficient_scope` | Key thiếu scope (REST) | Dùng key có scope phù hợp; body có `requiredScope` |
| `200` + `isError: true` | — | MCP `tools/call` gọi tool ngoài scope của key | Gọi tool trong scope hoặc dùng key rộng quyền hơn |

**Lỗi giao thức (JSON-RPC error):**

| Code | Khi nào | Cách xử lý |
|---|---|---|
| `-32700` | Body không phải JSON (HTTP 400) | Kiểm tra JSON |
| `-32600` | Thiếu `jsonrpc: "2.0"` hoặc `method` | Sửa envelope |
| `-32601` | Method không hỗ trợ | Dùng `initialize`, `ping`, `tools/list`, `tools/call` |
| `-32602` | Tool không tồn tại / `arguments` không phải object | Kiểm tra `tools/list` (danh sách đã lọc theo scope của key) |
| `-32001` (chỉ ở stdio bridge) | Server trả HTTP 401 (thiếu/sai/thu hồi/hết hạn key) | Đặt `MCP_API_KEY` hợp lệ cho bridge |
| `-32003` (chỉ ở stdio bridge) | Server trả HTTP 403 | Key thiếu scope |
| `-32000` (chỉ ở stdio bridge) | Không kết nối được server HTTP | Bật server / kiểm tra `MCP_URL` |

**Notification** (không có `id`, ví dụ `notifications/initialized`): server trả **HTTP 202**, body rỗng.
**Batch:** gửi mảng JSON-RPC → nhận mảng phản hồi (bỏ qua notification).

---

## 5. Luồng gọi chuẩn

```text
0. Mọi request gửi kèm header:  Authorization: Bearer <api-key>
1. POST initialize              → nhận protocolVersion, capabilities, instructions (kèm thông tin key + scopes)
2. POST notifications/initialized (notification, 202)
3. POST tools/list              → danh sách tool + inputSchema, ĐÃ LỌC theo scopes của key (tối đa 204 với key "*")
4. POST tools/call {name, arguments}
```

Ví dụ `initialize`:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-06-18",
    "capabilities": {},
    "clientInfo": { "name": "my-agent", "version": "1.0.0" }
  }
}
```

Response (rút gọn):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "protocolVersion": "2025-06-18",
    "capabilities": { "tools": { "listChanged": false } },
    "serverInfo": { "name": "acme-enterprise-mock", "title": "Acme Enterprise Mock Suite", "version": "1.0.0" },
    "instructions": "Acme Enterprise Mock Suite — a simulated enterprise workspace...\n\nAuthentication & permissions:\n- Every request must carry an API key: \"Authorization: Bearer <api-key>\"...\n\nConventions:\n- Identity: tools act as the owner of the API key making the request unless you pass mailbox / email / actor / organizer / from / author...\n\nCurrent session:\n- Authenticated with API key \"Full access — demo (Alex Chen)\" (acme_live_fa_7H…, owner alex.chen@acme.com).\n- Granted scopes: *. tools/list is filtered to tools permitted by these scopes."
  }
}
```

> **Lưu ý:** server không bắt buộc gọi `initialize` trước `tools/list` / `tools/call` (stateless), nhưng client chuẩn nên thực hiện đủ 2 bước đầu để nhận `instructions` (rất hữu ích cho LLM, đặc biệt phần "Current session" cho biết key nào đang dùng, owner là ai và scopes nào được cấp) và tương thích với mọi MCP client. Header `Authorization` là bắt buộc trên **tất cả** request, kể cả `initialize`.

### Tool annotations

Mỗi tool trong `tools/list` có `annotations`:
- `readOnlyHint: true` — chỉ đọc, an toàn để gọi tự do.
- `destructiveHint: true` — thao tác xoá/huỷ/nguy hiểm (`mail_delete_message`, `jira_delete_issue`, `sharepoint_delete_item`, `calendar_cancel_event`, `docs_delete_page`, `identity_delete_group`, `identity_set_user_status`…).
- `idempotentHint: true` cho tool read-only, `openWorldHint: false`.

### Tool playground trên web

Đăng nhập UI bằng API key (xem mục 2.6), mở `http://localhost:3050/mcp` → chọn tool trong **Tool playground** (form được sinh tự động từ JSON Schema) → **Run** → xem `Success`/`isError`, JSON phản hồi và envelope request. Có thể bấm **Try it** ở bất kỳ tool nào trong catalog để nạp sẵn vào playground. Đây là cách nhanh nhất để kiểm chứng tool trước khi đưa vào agent. Catalog hiển thị đầy đủ 204 tool kèm scope yêu cầu (`jira:read`, `mail:write`, …); playground gọi MCP bằng chính key đang đăng nhập, nên nếu key thiếu scope, tool sẽ trả `isError` với thông báo `Forbidden ... lacks required scope`.

---

## 6. Danh sách 204 MCP tools

Ký hiệu: *(read-only)* = chỉ đọc; *(destructive)* = thao tác xoá/huỷ. Các tool còn lại là ghi (tạo/cập nhật).

| Nhóm | Số tool | Hệ thống tương ứng (UI) |
|---|---|---|
| Workspace | 2 | `/` Overview |
| Directory | 3 | Directory dùng chung |
| Mail | 10 | `/mail` |
| Jira | 12 | `/jira` |
| SharePoint | 16 | `/sharepoint` |
| Calendar | 8 | `/calendar` |
| Teams | 2 | `/calendar`, `/teams/<code>` |
| Rooms | 11 | `/rooms` |
| Slack | 18 | `/slack` |
| Telegram | 14 | `/telegram` · `/api/telegram/bot/<token>/<method>` |
| Confluence | 11 | `/confluence` |
| ServiceNow | 8 | `/servicenow` |
| Workday | 7 | `/workday` |
| Devices | 17 | `/devices` |
| Training | 24 | `/training` |
| Competency | 12 | `/competency` |
| Salesforce | 15 | `/salesforce` |
| Okta | 14 | `/identity` |
| **Tổng** | **204** | |

### Workspace (2)
- `workspace_digest` *(read-only)* — Daily briefing for a user
- `search_everything` *(read-only)* — Search across all systems

### Directory (3)
- `directory_list_users` *(read-only)* — List directory users
- `directory_find_user` *(read-only)* — Find a user by email or name
- `directory_get_current_user` *(read-only)* — Get the default acting user

### Mail (10)
- `mail_list_folders` *(read-only)* — List mail folders with counts
- `mail_list_messages` *(read-only)* — List or search emails in a folder
- `mail_get_message` *(read-only)* — Read a full email and its thread
- `mail_send_email` — Send an email
- `mail_reply_email` — Reply to an email
- `mail_save_draft` — Create or update a draft
- `mail_send_draft` — Send an existing draft
- `mail_move_message` — Move an email to another folder
- `mail_set_message_flags` — Mark read/unread or star/unstar
- `mail_delete_message` *(destructive)* — Delete an email

### Jira (12)
- `jira_list_projects` *(read-only)* — List Jira projects
- `jira_get_project` *(read-only)* — Get project details
- `jira_create_project` — Create a Jira project
- `jira_list_sprints` *(read-only)* — List sprints
- `jira_search_issues` *(read-only)* — Search Jira issues
- `jira_get_issue` *(read-only)* — Get a Jira issue with comments and history
- `jira_create_issue` — Create a Jira issue
- `jira_update_issue` — Update a Jira issue
- `jira_transition_issue` — Move an issue to a new status
- `jira_assign_issue` — Assign or unassign an issue
- `jira_add_comment` — Comment on an issue
- `jira_delete_issue` *(destructive)* — Delete an issue

### SharePoint (16)
- `sharepoint_list_sites` *(read-only)* — List SharePoint sites
- `sharepoint_create_site` — Create a SharePoint site
- `sharepoint_list_items` *(read-only)* — List files and folders in a site
- `sharepoint_get_item` *(read-only)* — Get item metadata
- `sharepoint_read_file` *(read-only)* — Read a file's content
- `sharepoint_search_files` *(read-only)* — Search files by name or content
- `sharepoint_create_folder` — Create a folder
- `sharepoint_upload_file` — Upload a file (or a new version)
- `sharepoint_update_file` — Update file content (new version)
- `sharepoint_delete_item` *(destructive)* — Delete a file or folder
- `sharepoint_list_versions` *(read-only)* — List version history of a file
- `sharepoint_get_version` *(read-only)* — Read a specific file version
- `sharepoint_restore_version` — Restore a previous version
- `sharepoint_list_shares` *(read-only)* — List item sharing permissions
- `sharepoint_share_item` — Share an item with a user
- `sharepoint_remove_share` *(destructive)* — Remove a sharing permission

### Calendar (8)
- `calendar_list_events` *(read-only)* — List calendar events
- `calendar_get_event` *(read-only)* — Get event details
- `calendar_create_event` — Create a meeting request (optionally a Teams meeting)
- `calendar_update_event` — Update or reschedule an event
- `calendar_cancel_event` *(destructive)* — Cancel an event
- `calendar_respond_invite` — Respond to a meeting invitation (RSVP)
- `calendar_list_invitations` *(read-only)* — List meeting invitations
- `calendar_check_availability` *(read-only)* — Check free/busy for several people

### Teams (2)
- `teams_list_meeting_chat` *(read-only)* — Read Teams meeting chat
- `teams_send_meeting_chat` — Post a message in a Teams meeting chat

### Rooms (11)
- `rooms_summary` *(read-only)* — Room booking dashboard summary
- `rooms_list` *(read-only)* — List meeting rooms
- `rooms_get` *(read-only)* — Get a room with upcoming bookings
- `rooms_create` — Create a meeting room
- `rooms_update` — Update a meeting room
- `rooms_delete` *(destructive)* — Delete a meeting room
- `rooms_availability` *(read-only)* — Room availability on a date (30-minute slots)
- `rooms_list_bookings` *(read-only)* — List room bookings
- `rooms_create_booking` — Book a meeting room
- `rooms_update_booking` — Reschedule or edit a booking
- `rooms_cancel_booking` *(destructive)* — Cancel a booking

### Slack (18)
- `chat_list_channels` *(read-only)* — List Slack-style channels
- `chat_list_members` *(read-only)* — List channel members
- `chat_list_messages` *(read-only)* — Read channel messages
- `chat_get_thread` *(read-only)* — Read a message thread
- `chat_post_message` — Post a message to a channel
- `chat_create_channel` — Create a channel
- `chat_join_channel` — Join a channel
- `chat_leave_channel` — Leave a channel
- `chat_send_dm` — Send a direct message
- `chat_list_dms` *(read-only)* — List direct message conversations
- `chat_search_messages` *(read-only)* — Search chat messages
- `chat_get_updates` *(read-only)* — Poll new Slack messages (conversation updates / long-poll)
- `chat_edit_message` — Edit a Slack message
- `chat_delete_message` *(destructive)* — Delete a Slack message
- `chat_add_reaction` — Add an emoji reaction to a Slack message
- `chat_remove_reaction` — Remove an emoji reaction from a Slack message
- `chat_mark_read` — Mark a Slack channel or DM as read
- `chat_list_unread` *(read-only)* — List unread Slack conversations

### Telegram (14)
- `telegram_summary` *(read-only)* — Telegram mock dashboard summary
- `telegram_list_bots` *(read-only)* — List mock Telegram bots (with Bot API tokens)
- `telegram_get_me` *(read-only)* — Get the selected Telegram bot identity (getMe)
- `telegram_register_bot` — Register a new mock Telegram bot
- `telegram_list_chats` *(read-only)* — List Telegram mock chats
- `telegram_get_chat` *(read-only)* — Get Telegram chat details, members and typing state
- `telegram_open_chat` — Open or create a Telegram chat (private with a bot/user or a group)
- `telegram_list_messages` *(read-only)* — List Telegram chat messages
- `telegram_get_updates` *(read-only)* — Poll Telegram bot updates (getUpdates with offset + long-poll)
- `telegram_send_message` — Send a Telegram message as a bot (sendMessage)
- `telegram_edit_message` — Edit a Telegram bot message (editMessageText)
- `telegram_delete_message` *(destructive)* — Delete a Telegram bot message (deleteMessage)
- `telegram_send_chat_action` — Send a Telegram chat action (typing indicator)
- `telegram_search_messages` *(read-only)* — Search Telegram messages

### Confluence (11)
- `docs_list_spaces` *(read-only)* — List Confluence-style spaces
- `docs_create_space` — Create a space
- `docs_list_pages` *(read-only)* — List or search pages
- `docs_get_page` *(read-only)* — Get a page with comments and versions
- `docs_create_page` — Create a page
- `docs_update_page` — Update a page (new version)
- `docs_delete_page` *(destructive)* — Delete a page
- `docs_add_comment` — Comment on a page
- `docs_list_versions` *(read-only)* — List page versions
- `docs_get_version` *(read-only)* — Get a specific page version
- `docs_search_pages` *(read-only)* — Search documentation pages

### ServiceNow (8)
- `itsm_list_groups` *(read-only)* — List assignment groups
- `itsm_list_tickets` *(read-only)* — List or search ITSM tickets
- `itsm_get_ticket` *(read-only)* — Get a ticket with comments
- `itsm_create_ticket` — Create an incident, request or change
- `itsm_update_ticket` — Update a ticket
- `itsm_add_comment` — Add a comment or work note to a ticket
- `itsm_resolve_ticket` — Resolve a ticket
- `itsm_summary` *(read-only)* — ITSM dashboard summary

### Workday (7)
- `people_list_employees` *(read-only)* — List employees (Workday worker directory)
- `people_get_employee` *(read-only)* — Get an employee profile
- `people_update_employee` — Update an employee record
- `people_submit_time_off` — Submit a time-off request
- `people_list_time_off` *(read-only)* — List time-off requests
- `people_decide_time_off` — Approve or reject a time-off request
- `people_who_is_out` *(read-only)* — Who is out of office

### Devices (17)
- `devices_summary` *(read-only)* — Device registry & provisioning dashboard summary
- `devices_list_assets` *(read-only)* — List device assets in inventory
- `devices_get_asset` *(read-only)* — Get a device asset with ticket history
- `devices_register_asset` — Register a new device asset in inventory
- `devices_update_asset` — Update a device asset
- `devices_retire_asset` *(destructive)* — Retire a device asset
- `devices_delete_asset` *(destructive)* — Delete a device asset
- `devices_employee_profile` *(read-only)* — Employee device profile, quota and tickets
- `devices_list_tickets` *(read-only)* — List device provisioning tickets
- `devices_get_ticket` *(read-only)* — Get a device provisioning ticket in detail
- `devices_create_ticket` — Create a device provisioning ticket
- `devices_check_ticket` — Check stock availability and employee quota for a ticket
- `devices_approve_ticket` — Approve a checked device provisioning ticket
- `devices_assign_assets` — Assign device asset codes to the employee account
- `devices_provision_ticket` — Provision / hand over the assigned devices
- `devices_close_ticket` — Close a provisioned device provisioning ticket
- `devices_cancel_ticket` *(destructive)* — Cancel a device provisioning ticket

### Training (24)
- `training_summary` *(read-only)* — Training dashboard summary
- `training_list_courses` *(read-only)* — List training courses
- `training_get_course` *(read-only)* — Get a course with its exams and classes
- `training_create_course` — Create a training course
- `training_update_course` — Update a course
- `training_delete_course` *(destructive)* — Delete a course
- `training_list_exams` *(read-only)* — List the exams of a course
- `training_create_exam` — Add an exam to a course
- `training_update_exam` — Update an exam
- `training_delete_exam` *(destructive)* — Delete an exam
- `training_list_classes` *(read-only)* — List training classes
- `training_get_class` *(read-only)* — Get a class with trainers, trainees and results
- `training_create_class` — Create a class (with Master Trainer + Trainer Officer)
- `training_update_class` — Update a class
- `training_delete_class` *(destructive)* — Delete a class
- `training_add_trainee` — Enroll a trainee in a class
- `training_remove_trainee` *(destructive)* — Remove a trainee from a class
- `training_record_exam_result` — Record an exam result for a trainee
- `training_list_exam_results` *(read-only)* — List exam results
- `training_get_class_progress` *(read-only)* — Class progress matrix
- `training_get_transcript` *(read-only)* — Training transcript for an employee
- `training_list_trainers` *(read-only)* — List trainers (Master Trainers & Trainer Officers)
- `training_upsert_trainer` — Register or update a trainer
- `training_delete_trainer` *(destructive)* — Remove a trainer profile

### Competency (12)
- `competency_summary` *(read-only)* — Competency assessment dashboard summary
- `competency_list_competencies` *(read-only)* — List the competency framework
- `competency_create_competency` — Create a competency
- `competency_update_competency` — Update a competency
- `competency_list_assessments` *(read-only)* — List competency assessments
- `competency_get_assessment` *(read-only)* — Get a competency assessment in detail
- `competency_create_assessment` — Start a competency assessment for an employee
- `competency_submit_self_assessment` — Submit the employee self-assessment
- `competency_submit_manager_review` — Submit the manager review
- `competency_finalize_assessment` — Finalize a competency assessment (optional calibration)
- `competency_delete_assessment` *(destructive)* — Delete a draft assessment
- `competency_employee_profile` *(read-only)* — Employee competency profile & history

### Salesforce (15)
- `crm_pipeline_summary` *(read-only)* — Sales pipeline summary
- `crm_list_accounts` *(read-only)* — List accounts
- `crm_get_account` *(read-only)* — Get account with contacts and opportunities
- `crm_create_account` — Create an account
- `crm_list_contacts` *(read-only)* — List contacts
- `crm_create_contact` — Create a contact
- `crm_list_leads` *(read-only)* — List leads
- `crm_create_lead` — Create a lead
- `crm_update_lead` — Update a lead
- `crm_list_opportunities` *(read-only)* — List opportunities
- `crm_create_opportunity` — Create an opportunity
- `crm_update_opportunity` — Update an opportunity (move stage, amount, close date…)
- `crm_list_activities` *(read-only)* — List CRM tasks and activities
- `crm_create_activity` — Create a CRM task or activity
- `crm_update_activity` — Update or complete a CRM activity

### Okta (14)
- `identity_list_users` *(read-only)* — List identity users
- `identity_get_user` *(read-only)* — Get an identity user with groups and apps
- `identity_set_user_status` *(destructive)* — Activate, suspend or deprovision a user
- `identity_list_groups` *(read-only)* — List groups
- `identity_get_group` *(read-only)* — Get group members and apps
- `identity_create_group` — Create a group
- `identity_delete_group` *(destructive)* — Delete a group
- `identity_add_group_member` — Add a user to a group
- `identity_remove_group_member` *(destructive)* — Remove a user from a group
- `identity_list_apps` *(read-only)* — List applications
- `identity_list_app_assignments` *(read-only)* — List app assignments
- `identity_assign_app` — Assign an app to a user or group
- `identity_unassign_app` *(destructive)* — Remove an app assignment
- `identity_list_events` *(read-only)* — List identity audit events

### 6.1. Tham số chi tiết của các tool trọng tâm

#### `workspace_digest` — daily briefing
Không bắt buộc tham số. `email?` — user cần tổng hợp (mặc định default actor).
Trả về: `summary` (unreadEmails, meetingsNext7Days, pendingInvitations, openIssuesAssigned, overdueIssues, openItsmTicketsAssigned, pendingTimeOffApprovals, colleaguesOutToday), `unreadEmails[]`, `upcomingMeetings[]` (kèm `joinUrl`, `myResponse`), `pendingInvitations[]`, `issues[]` (kèm `overdue`), `tickets[]` (kèm `slaBreached`), `pendingTimeOffApprovals[]`, `colleaguesOutToday[]`.

#### `search_everything` — tìm kiếm xuyên hệ thống
| Tham số | Kiểu | Ghi chú |
|---|---|---|
| `query` *(bắt buộc)* | string | Từ khoá |
| `email?` | string | Hộp thư dùng để tìm mail (mặc định default actor) |
| `limit?` | int 1–25 | Số kết quả tối đa **mỗi hệ thống** (mặc định 5) |

Trả về `results`: `mail[]`, `jira[]`, `sharepoint[]`, `docs[]`, `chat[]`, `itsm[]`, `crm.{accounts,leads}`.

#### `mail_send_email`
| Tham số | Kiểu | Ghi chú |
|---|---|---|
| `to` *(bắt buộc)* | string[] | Người nhận chính |
| `subject`, `body` *(bắt buộc)* | string | Tiêu đề, nội dung text |
| `from?` | string | Người gửi (mặc định default actor) |
| `cc?`, `bcc?` | string[] | |
| `importance?` | `low` \| `normal` \| `high` | |
| `attachments?` | `{name, size?, contentType?, fileId?}[]` | `fileId` có thể là id item SharePoint |

Trả về `{ sent, deliveredTo[], threadId }`. Mỗi người nhận có bản copy `inbox` chưa đọc; người gửi có bản copy `sent`.

#### `mail_list_messages`
`mailbox?`, `folder?` (`inbox|sent|drafts|archive|trash|spam`, mặc định `inbox`), `q?` (tìm trong subject/body/người gửi/người nhận), `unread?`, `starred?`, `limit?` (1–100, mặc định 25), `offset?`. Trả về `{ mailbox, folder, total, limit, offset, messages[] }`.

#### `jira_create_issue`
| Tham số | Kiểu | Ghi chú |
|---|---|---|
| `project` *(bắt buộc)* | string | Key dự án: `OPS`, `ENG`, `SEC`, `IT` |
| `summary` *(bắt buộc)* | string | |
| `issueType?` | `Task` \| `Bug` \| `Story` \| `Epic` \| `Incident` \| `Sub-task` | Mặc định `Task` |
| `priority?` | `Highest` \| `High` \| `Medium` \| `Low` \| `Lowest` | Mặc định `Medium` |
| `assigneeEmail?` | string \| null | Phải là user trong directory |
| `reporterEmail?` | string | Mặc định default actor |
| `labels?` | string[] | |
| `sprintId?` | int \| null | Lấy từ `jira_list_sprints` |
| `storyPoints?` | int ≥ 0 | |
| `dueDate?` | `YYYY-MM-DD` | |
| `parentKey?` | string | Cho sub-task |

Issue mới luôn bắt đầu ở `To Do`; key được sinh tự động (`OPS-152`, `ENG-127`…). Trả về issue đầy đủ (kèm `comments`, `history`).

#### `jira_transition_issue`
`key`, `status`, `resolution?`, `actor?`. Workflow:

| Từ | Có thể chuyển sang |
|---|---|
| `To Do` | `In Progress`, `Blocked`, `Done` |
| `In Progress` | `In Review`, `Blocked`, `To Do`, `Done` |
| `In Review` | `Done`, `In Progress`, `Blocked` |
| `Blocked` | `In Progress`, `To Do` |
| `Done` | `In Progress`, `To Do` |

Chuyển sai workflow → `isError: true` kèm danh sách trạng thái hợp lệ. `jira_update_issue` cũng nhận `status` nhưng áp dụng cùng quy tắc; `assigneeEmail: null` để bỏ assign; `sprintId: null`, `dueDate: null` để xoá.

#### `sharepoint_upload_file`
| Tham số | Kiểu | Ghi chú |
|---|---|---|
| `site` *(bắt buộc)* | string | Slug hoặc tên site: `engineering`, `policies`, `sales`, `finance` (hoặc tên đầy đủ) |
| `path?` | string | Thư mục đích, ví dụ `"/Runbooks"`; bỏ trống = root |
| `parentId?` | int | Thay thế cho `path` |
| `name` *(bắt buộc)* | string | Có phần mở rộng, ví dụ `postmortem.md` |
| `content` *(bắt buộc)* | string | UTF-8 text, hoặc base64 khi `encoding: "base64"` |
| `encoding?` | `utf8` \| `base64` | Mặc định `utf8` |
| `mimeType?`, `description?`, `tags?`, `comment?`, `actor?` | | |

- Nếu **đã có file cùng tên** trong thư mục → tự động tạo **version mới** (`created: false`, `version` tăng 1), giữ version cũ trong lịch sử.
- Giới hạn **2 MB**/file (vượt → `isError: true`).
- `sharepoint_read_file({ itemId })` hoặc `({ site, path: "/Runbooks/cutover-runbook.md" })`.
- `sharepoint_get_version`, `sharepoint_restore_version({ itemId, version })` (tạo version mới mang nội dung cũ).

#### `calendar_create_event` — tạo meeting request + Teams
| Tham số | Kiểu | Ghi chú |
|---|---|---|
| `title` *(bắt buộc)* | string | |
| `startAt`, `endAt` *(bắt buộc)* | ISO 8601 | `endAt > startAt` |
| `attendees?` | `(string \| {email, role?})[]` | `role`: `required` (mặc định) \| `optional` |
| `onlineMeeting?` | boolean | `true` → sinh `meetingCode` (dạng `m-xxxx-xxxx`), `joinUrl` (`<APP_URL>/teams/<code>`), `dialIn` |
| `organizer?` | string | Mặc định default actor |
| `description?`, `location?`, `allDay?`, `timezone?` | | |

- Organizer được thêm với `role: "organizer"`, `response: "accepted"`.
- Attendee bắt đầu với `response: "needsAction"`; họ phản hồi bằng `calendar_respond_invite({ eventId, email, response: "accepted" | "tentative" | "declined" })`.
- Chỉ organizer được `calendar_update_event` / `calendar_cancel_event` (truyền `actor` nếu không phải default actor).
- `calendar_check_availability({ emails, start, end })` trả `allFree` + `busy[]` cho từng người (bỏ qua lời mời đã decline và event đã cancel).
- `teams_list_meeting_chat({ eventId })`, `teams_send_meeting_chat({ eventId, body, author? })` — chỉ participant mới gửi được chat.

#### `itsm_create_ticket`
`type?` (`incident` mặc định \| `request` \| `change`), `shortDescription` *(bắt buộc)*, `description?`, `category?`, `priority?` (`P1`–`P4`, mặc định `P3`), `impact?`, `urgency?`, `requesterEmail?`, `assigneeEmail?`, `assignmentGroup?` (phải tồn tại trong `itsm_list_groups`: `Service Desk`, `Network Operations`, `Application Support`, `Security Operations`, `HR Services`).
Số ticket sinh tự động: `INC#######`, `REQ#######`, `CHG#######`. SLA: P1 4h, P2 8h, P3 24h, P4 72h. `itsm_resolve_ticket({ number, resolutionNotes })` bắt buộc có ghi chú giải quyết.

#### `people_submit_time_off` & `people_decide_time_off`
- `people_submit_time_off({ employeeEmail?, type?, startDate, endDate, days?, reason?, approverEmail? })`: `type` ∈ `PTO | Sick | Parental | Unpaid | Training`; approver mặc định là manager của nhân viên; tự tính ngày làm việc; từ chối nếu trùng đơn `pending`/`approved` khác.
- `people_decide_time_off({ id, decision: "approve" | "reject", actor?, note? })`: chỉ approver được chỉ định **hoặc** nhân sự phòng `People` (Hannah Lee) được quyết định; đơn đã xử lý không thể xử lý lại.
- `people_who_is_out({ start?, end? })` — mặc định hôm nay → +14 ngày.

#### `crm_update_opportunity`
`opportunityId` + một phần các trường `name`, `accountId`, `stage`, `amount`, `closeDate`, `probability`, `ownerEmail`, `leadSource`, `nextStep`.
Stages: `Prospecting` (10%) → `Qualification` (20%) → `Needs Analysis` (30%) → `Value Proposition` (40%) → `Id. Decision Makers` (50%) → `Perception Analysis` (60%) → `Proposal/Price Quote` (70%) → `Negotiation/Review` (80%) → `Closed Won` (100%) / `Closed Lost` (0%).
Khi đổi `stage`, `probability` tự cập nhật theo bảng trên (trừ khi truyền `probability` tường minh); kết quả có `weightedAmount = amount × probability / 100`.

#### `identity_assign_app` / `identity_add_group_member`
- `identity_assign_app({ app, targetType: "user" | "group", targetId, actor? })`: `app` là tên/label/id (`Salesforce`, `Zoom`, `Jira Cloud`…); `targetId` là email (với user) hoặc tên group (với group). Quyền hiệu lực của user = app gán trực tiếp **hợp** app gán qua các group mà user là thành viên (xem `identity_get_user`).
- `identity_add_group_member({ group, email, actor? })`, `identity_remove_group_member`, `identity_create_group`, `identity_delete_group`.
- `identity_set_user_status({ email, status: "active" | "suspended" | "deprovisioned", actor? })` — ghi audit event.
- Mọi thao tác đều ghi vào `identity_list_events` (event type, actor, target, outcome, IP).

---

## 7. Kịch bản mẫu (agent workflows)

> Tất cả ví dụ dưới đây là phần JSON-RPC envelope gửi tới `POST /api/mcp`; request thực tế luôn kèm header `Authorization: Bearer <api-key>`. Các ví dụ dùng key Full access (owner Alex Chen) trừ khi có ghi chú khác.

### 7.1. Daily briefing

```json
{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"workspace_digest","arguments":{"email":"alex.chen@acme.com"}}}
```

Agent đọc `summary`, sau đó có thể:
- Tóm tắt mail chưa đọc (`unreadEmails`).
- Nhắc lịch họp + link Teams (`upcomingMeetings[].joinUrl`).
- Đề xuất phản hồi lời mời (`pendingInvitations[]` → `calendar_respond_invite`).
- Liệt kê issue quá hạn (`issues[].overdue === true`) và ticket vi phạm SLA (`tickets[].slaBreached === true`).

### 7.2. Tạo Teams meeting, mời người, RSVP và chat

```json
// 1) Tạo meeting
{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"calendar_create_event","arguments":{
  "organizer":"alex.chen@acme.com","title":"Migration cutover dry run","description":"Walk through runbook v2.",
  "startAt":"2026-12-27T14:00:00+07:00","endAt":"2026-12-27T14:45:00+07:00",
  "attendees":["priya.sharma@acme.com",{"email":"marcus.johnson@acme.com","role":"required"},{"email":"diego.morales@acme.com"}],
  "onlineMeeting":true
}}}
```

Kết quả (trích): `id`, `meetingCode: "m-ab12-cd34"`, `joinUrl: "http://localhost:3050/teams/m-ab12-cd34"`, `dialIn`, `attendees[]` với `response: "needsAction"`.

```json
// 2) Kiểm tra lịch trước khi mời (tuỳ chọn)
{"name":"calendar_check_availability","arguments":{"emails":["priya.sharma@acme.com","marcus.johnson@acme.com"],"start":"2026-12-27T07:00:00Z","end":"2026-12-27T08:00:00Z"}}

// 3) Attendee chấp nhận (thay mặt Priya)
{"name":"calendar_respond_invite","arguments":{"eventId":15,"email":"priya.sharma@acme.com","response":"accepted"}}

// 4) Nhắn trong meeting chat
{"name":"teams_send_meeting_chat","arguments":{"eventId":15,"author":"alex.chen@acme.com","body":"Agenda: review runbook sections 2 and 4."}}

// 5) Dời lịch hoặc huỷ (chỉ organizer)
{"name":"calendar_update_event","arguments":{"eventId":15,"actor":"alex.chen@acme.com","startAt":"2026-12-27T15:00:00+07:00","endAt":"2026-12-27T15:45:00+07:00","addAttendees":["sarah.kim@acme.com"]}}
{"name":"calendar_cancel_event","arguments":{"eventId":15,"actor":"alex.chen@acme.com"}}
```

### 7.3. Triage ticket ServiceNow → tạo Jira issue → thông báo Slack

```json
// 1) Xem ticket vi phạm SLA
{"name":"itsm_list_tickets","arguments":{"openOnly":true,"priority":"P2"}}
// 2) Ghi work note + chuyển trạng thái
{"name":"itsm_update_ticket","arguments":{"number":"INC0000002","state":"In Progress","actor":"david.okafor@acme.com"}}
{"name":"itsm_add_comment","arguments":{"number":"INC0000002","body":"Root cause identified: expired intermediate certificate.","author":"david.okafor@acme.com","isWorkNote":true}}
// 3) Tạo issue theo dõi lâu dài
{"name":"jira_create_issue","arguments":{"project":"OPS","summary":"Automate VPN certificate expiry monitoring","issueType":"Task","priority":"Medium","assigneeEmail":"diego.morales@acme.com","labels":["network","observability"],"storyPoints":3,"dueDate":"2027-01-10"}}
// 4) Thông báo cho team
{"name":"chat_post_message","arguments":{"channel":"incidents","author":"david.okafor@acme.com","body":"INC0000002 đã có root cause; issue theo dõi: OPS-152."}}
// 5) Resolve ticket
{"name":"itsm_resolve_ticket","arguments":{"number":"INC0000002","resolutionNotes":"Pushed new intermediate certificate to VPN gateway; monitoring 24h.","actor":"david.okafor@acme.com"}}
```

### 7.4. Cập nhật tài liệu SharePoint có version

```json
// 1) Đọc bản hiện tại
{"name":"sharepoint_read_file","arguments":{"site":"policies","path":"/Security/access-control-policy.md"}}
// 2) Ghi nội dung mới (tự tạo version mới)
{"name":"sharepoint_upload_file","arguments":{"site":"policies","path":"/Security","name":"access-control-policy.md","content":"# Access Control Policy (v4.0)\n...","comment":"Add JIT access section","actor":"lena.petrov@acme.com"}}
// 3) Xem lịch sử / khôi phục
{"name":"sharepoint_list_versions","arguments":{"itemId":12}}
{"name":"sharepoint_restore_version","arguments":{"itemId":12,"version":3,"actor":"lena.petrov@acme.com"}}
// 4) Chia sẻ cho người khác
{"name":"sharepoint_share_item","arguments":{"itemId":12,"email":"alex.chen@acme.com","role":"edit","actor":"lena.petrov@acme.com"}}
```

### 7.5. Duyệt nghỉ phép

```json
{"name":"people_list_time_off","arguments":{"approver":"alex.chen@acme.com","status":"pending"}}
{"name":"people_decide_time_off","arguments":{"id":1,"decision":"approve","actor":"alex.chen@acme.com","note":"Approved — please hand over Globex before you go."}}
{"name":"people_who_is_out","arguments":{"start":"2027-01-05","end":"2027-01-12"}}
```

### 7.6. Pipeline review & cập nhật deal

```json
{"name":"crm_pipeline_summary","arguments":{}}
{"name":"crm_list_opportunities","arguments":{"stage":"Negotiation/Review"}}
{"name":"crm_update_opportunity","arguments":{"opportunityId":1,"stage":"Closed Won","nextStep":"Kickoff scheduled"}}
{"name":"crm_create_activity","arguments":{"subject":"Kickoff call with Globex","type":"Meeting","dueDate":"2027-01-08","relatedToType":"Opportunity","relatedToId":1,"ownerEmail":"sofia.rossi@acme.com"}}
```

### 7.7. Onboarding / offboarding qua Okta

```json
// Onboarding: thêm vào group, gán app qua group, kiểm tra quyền hiệu lực
{"name":"identity_add_group_member","arguments":{"group":"Sales","email":"sofia.rossi@acme.com","actor":"david.okafor@acme.com"}}
{"name":"identity_assign_app","arguments":{"app":"Salesforce","targetType":"group","targetId":"Sales","actor":"david.okafor@acme.com"}}
{"name":"identity_get_user","arguments":{"email":"sofia.rossi@acme.com"}}
// Offboarding: suspend + gỡ khỏi group
{"name":"identity_set_user_status","arguments":{"email":"sofia.rossi@acme.com","status":"suspended","actor":"david.okafor@acme.com"}}
{"name":"identity_remove_group_member","arguments":{"group":"Sales","email":"sofia.rossi@acme.com","actor":"david.okafor@acme.com"}}
// Kiểm tra audit
{"name":"identity_list_events","arguments":{"limit":20}}
```

### 7.8. Tìm kiếm xuyên hệ thống

```json
{"name":"search_everything","arguments":{"query":"Globex","limit":5}}
```

Trả về kết quả từ mail (hộp thư default actor), Jira, SharePoint, Confluence, Slack, ServiceNow và CRM — phù hợp cho câu hỏi kiểu *"Globex đang được xử lý tới đâu?"*.

---

### 7.9. Nghiệp vụ đào tạo (Training)

```json
// 1) Tạo khoá học cho fresher — tự động có Final Exam mặc định (weight 100, pass 70)
{"jsonrpc":"2.0","id":70,"method":"tools/call","params":{"name":"training_create_course","arguments":{
  "code":"FR-104","title":"Fresher Bootcamp — Cloud Fundamentals","audience":"fresher","category":"Engineering","durationHours":40
}}}

// 2) Thêm quiz vào khoá (tổng weight nên = 100)
{"jsonrpc":"2.0","id":71,"method":"tools/call","params":{"name":"training_create_exam","arguments":{
  "course":"FR-104","title":"Cloud Basics Quiz","kind":"quiz","weight":20,"passScore":60,"durationMinutes":30
}}}

// 3) Mở lớp: bắt buộc 1 Master Trainer + 1 Trainer Officer (2 người khác nhau)
{"jsonrpc":"2.0","id":72,"method":"tools/call","params":{"name":"training_create_class","arguments":{
  "course":"FR-104","code":"FR-104-2027-02","name":"Fresher Cloud — Cohort 2027-02",
  "startDate":"2027-02-01","endDate":"2027-03-01","mode":"hybrid","location":"Singapore HQ — L12",
  "masterTrainer":"priya.sharma@acme.com","trainerOfficer":"emily.zhang@acme.com","maxSeats":20
}}}

// 4) Ghi danh học viên (traineeType suy ra từ job title và phải khớp audience của khoá)
{"jsonrpc":"2.0","id":73,"method":"tools/call","params":{"name":"training_add_trainee","arguments":{
  "classId":9,"email":"ethan.wright@acme.com"
}}}

// 5) Ghi điểm thi — trượt thì ghi lại (attempt_no tự tăng); đậu tất cả exam → completed + certificate ACME-YYYY-<COURSE>-<id>
{"jsonrpc":"2.0","id":74,"method":"tools/call","params":{"name":"training_record_exam_result","arguments":{
  "examId":30,"classId":9,"traineeEmail":"ethan.wright@acme.com","score":85,"gradedBy":"emily.zhang@acme.com"
}}}
```

Quy tắc nghiệp vụ: mỗi khoá học có ≥ 1 exam và ≥ 1 final exam (không xoá exam cuối cùng / không đổi kind của final exam duy nhất); lớp có Master Trainer + Trainer Officer; sức chứa `maxSeats`; kết quả pass/fail suy ra từ `passScore`; học viên đậu mọi exam → trạng thái `completed`, `completedAt` và `certificateNo`. Xem `training_get_transcript` để lấy toàn bộ lịch sử học tập của nhân viên.

### 7.10. Đặt phòng họp (Room Booking)

```json
// 1) Xem phòng trống theo block 30 phút trong ngày
{"jsonrpc":"2.0","id":80,"method":"tools/call","params":{"name":"rooms_availability","arguments":{
  "date":"2026-12-28","minCapacity":6,"amenities":["tv"]
}}}

// 2) Tạo phòng mới — giờ mở/đóng phải tròn 30 phút (ví dụ 08:30–11:00 = 5 block/ngày)
{"jsonrpc":"2.0","id":81,"method":"tools/call","params":{"name":"rooms_create","arguments":{
  "name":"Garden","location":"Singapore HQ — L12","capacity":8,"openTime":"08:30","closeTime":"11:00",
  "amenities":["tv","whiteboard"]
}}}

// 3) Đặt phòng cho một account, kèm danh sách người tham dự (tổng ≤ capacity)
{"jsonrpc":"2.0","id":82,"method":"tools/call","params":{"name":"rooms_create_booking","arguments":{
  "room":"Garden","title":"Sprint planning","date":"2026-12-28","startTime":"08:30","endTime":"10:00",
  "organizer":"alex.chen@acme.com","attendees":["priya.sharma@acme.com","marcus.johnson@acme.com"],
  "purpose":"Chốt scope sprint 14"
}}}
```

Quy tắc: giờ mở/đóng và giờ đặt phòng phải nằm trên lưới 30 phút; booking phải nằm trong giờ mở cửa của phòng; không chồng lấn booking `confirmed` khác cùng phòng/ngày; không đặt ngày quá khứ; organizer (account) và attendees phải là user trong directory dùng chung; số người tham dự (organizer + attendees) ≤ `capacity`; huỷ booking mở lại slot; đổi giờ/capacity/status phòng bị từ chối nếu xung đột booking sắp tới; phòng đã có lịch sử booking thì chuyển `inactive` thay vì xoá.

### 7.11. Đánh giá năng lực nhân viên (Competency)

```json
// 1) Tạo assessment (reviewer mặc định = manager của nhân viên; item lấy theo job family + "all")
{"jsonrpc":"2.0","id":90,"method":"tools/call","params":{"name":"competency_create_assessment","arguments":{
  "employeeEmail":"olivia.brown@acme.com","period":"2027-H1","reviewType":"probation","dueDate":"2027-01-31"
}}}

// 2) Nhân viên tự đánh giá tất cả competency (1–5)
{"jsonrpc":"2.0","id":91,"method":"tools/call","params":{"name":"competency_submit_self_assessment","arguments":{
  "assessmentId":12,"ratings":[{"competencyCode":"CORE-COMM","rating":4},{"competencyCode":"TECH-DATA","rating":2}]
}}}

// 3) Manager review — chấm điểm, ghi strengths/gaps/developmentPlan
{"jsonrpc":"2.0","id":92,"method":"tools/call","params":{"name":"competency_submit_manager_review","arguments":{
  "assessmentId":12,"ratings":[...],"strengths":"Giao tiếp tốt","gaps":"Thiếu SQL","developmentPlan":"Học FR-103"
}}}

// 4) Finalize (có thể truyền calibration để điều chỉnh) → tính điểm có trọng số, level, đề xuất khoá học
{"jsonrpc":"2.0","id":93,"method":"tools/call","params":{"name":"competency_finalize_assessment","arguments":{
  "assessmentId":12,"calibration":[{"competencyCode":"TECH-DATA","rating":2}]
}}}
```

Quy trình: `draft → self_submitted → manager_reviewed → finalized`; thang điểm 1–5 với nhãn mức: < 2 Needs Improvement, < 3 Developing, < 3.75 Proficient, < 4.5 Strong, ≥ 4.5 Outstanding. Điểm tổng là trung bình có trọng số của `finalRating * weight`. Item có `finalRating < targetLevel` được gợi ý khoá học đào tạo từ `trn_courses` theo `courseCodes` của competency. Xem lịch sử & hồ sơ kỹ năng qua `competency_employee_profile`.

### 7.12. Đăng ký & cấp phát thiết bị cho nhân viên (IT Devices)

Hạn mức mỗi nhân viên: **Case PC 1**, **Laptop 1**, **Monitor 2** + **+1 Monitor khi đang giữ ThinClient** (tối đa 3), **ThinClient 1**.

```json
// 1) Xem kho và hạn mức của nhân viên
{"jsonrpc":"2.0","id":100,"method":"tools/call","params":{"name":"devices_employee_profile","arguments":{"email":"priya.sharma@acme.com"}}}

// 2) Tạo ticket cấp phát (bước 1)
{"jsonrpc":"2.0","id":101,"method":"tools/call","params":{"name":"devices_create_ticket","arguments":{
  "employeeEmail":"james.wilson@acme.com","reason":"Sales workstation",
  "items":[{"deviceType":"laptop","quantity":1},{"deviceType":"monitor","quantity":1}],"actor":"james.wilson@acme.com"
}}}

// 3) Kiểm kho + check giới hạn (bước 2) — fail sẽ trả isError kèm lý do, ticket giữ nguyên created
{"jsonrpc":"2.0","id":102,"method":"tools/call","params":{"name":"devices_check_ticket","arguments":{"ticket":"PRV-2026-0023"}}}

// 4) Approve (bước 3)
{"jsonrpc":"2.0","id":103,"method":"tools/call","params":{"name":"devices_approve_ticket","arguments":{"ticket":"PRV-2026-0023","note":"Approved for sales"}}}

// 5) Gán mã thiết bị vào tài khoản (bước 4) — tự chọn thiết bị in_stock hoặc truyền assetCodes
{"jsonrpc":"2.0","id":104,"method":"tools/call","params":{"name":"devices_assign_assets","arguments":{"ticket":"PRV-2026-0023"}}}

// 6) Cấp phát / bàn giao (bước 5)
{"jsonrpc":"2.0","id":105,"method":"tools/call","params":{"name":"devices_provision_ticket","arguments":{"ticket":"PRV-2026-0023"}}}

// 7) Đóng ticket (bước 6)
{"jsonrpc":"2.0","id":106,"method":"tools/call","params":{"name":"devices_close_ticket","arguments":{"ticket":"PRV-2026-0023"}}}

// Huỷ ticket ở bất kỳ bước nào trước khi closed — giải phóng thiết bị về kho + gửi email
{"jsonrpc":"2.0","id":107,"method":"tools/call","params":{"name":"devices_cancel_ticket","arguments":{"ticket":"PRV-2026-0024","reason":"Changed desk layout"}}}
```

Mọi bước đều ghi event vào ticket và **gửi email** vào hệ thống Mail mock cho nhân viên (xem `devices_get_ticket.notifications` hoặc mailbox của nhân viên). Thiết bị đã có lịch sử ticket chỉ được `devices_retire_asset`, không xoá; thiết bị đang `reserved/assigned` không đổi trạng thái tay được.

### 7.13. Slack — hội thoại hai chiều giữa agent và người dùng

Cấu hình agent: xác định user mà agent đóng vai (ví dụ `alex.chen@acme.com` hoặc một API key có owner là nhân viên), sau đó lặp vòng **poll → xử lý → trả lời**:

```json
// 1) Lấy cursor hiện tại (không truyền afterId ⇒ không trả lịch sử cũ)
{"jsonrpc":"2.0","id":120,"method":"tools/call","params":{"name":"chat_get_updates","arguments":{
  "channel":"general","email":"alex.chen@acme.com"
}}}
// → { "cursor": 123, "messages": [] }

// 2) Long-poll chờ tin mới (0–30 giây), loại tin của chính listener
{"jsonrpc":"2.0","id":121,"method":"tools/call","params":{"name":"chat_get_updates","arguments":{
  "channel":"general","email":"alex.chen@acme.com","afterId":123,"waitSeconds":25
}}}
// → { "cursor": 124, "messages":[{ "id":124, "authorEmail":"priya.sharma@acme.com", "body":"..." }] }

// 3) Trả lời trong thread / channel (clientMsgId giúp retry không bị trùng tin)
{"jsonrpc":"2.0","id":122,"method":"tools/call","params":{"name":"chat_post_message","arguments":{
  "channel":"general","author":"alex.chen@acme.com","body":"Đã kiểm tra, mình xử lý ngay.",
  "parentId":124,"clientMsgId":"reply-124"
}}}

// 4) Reaction / sửa / xoá / đánh dấu đã đọc / xem unread
{"jsonrpc":"2.0","id":123,"method":"tools/call","params":{"name":"chat_add_reaction","arguments":{"messageId":124,"emoji":"eyes","email":"alex.chen@acme.com"}}}
{"jsonrpc":"2.0","id":124,"method":"tools/call","params":{"name":"chat_edit_message","arguments":{"messageId":124,"body":"Đã kiểm tra và xử lý xong.","actor":"alex.chen@acme.com"}}}
{"jsonrpc":"2.0","id":125,"method":"tools/call","params":{"name":"chat_mark_read","arguments":{"channel":"general","email":"alex.chen@acme.com"}}}
{"jsonrpc":"2.0","id":126,"method":"tools/call","params":{"name":"chat_list_unread","arguments":{"email":"alex.chen@acme.com"}}}
```

Ghi chú: `chat_get_updates` trả về tin ở mọi channel/DM mà `email` là thành viên (hoặc chỉ `channel` nếu truyền vào), bao gồm cả thread reply (`parentId`). Tin của chính listener bị loại mặc định (`includeOwn:true` để lấy cả). `chat_delete_message` là soft-delete (tombstone). UI Slack tự refresh mỗi 3 giây và hiển thị reaction/edited/tombstone.

### 7.14. Telegram — agent trò chuyện với con người qua mock Telegram Bot

Có 2 cách tương đương để agent làm việc với bot:

**A. Qua MCP tools `telegram_*`:**

```json
// 1) Xem bot + token + chat đang có (ví dụ bot @acme_helpdesk_bot, chat private với Alex là 700000101)
{"jsonrpc":"2.0","id":130,"method":"tools/call","params":{"name":"telegram_list_bots","arguments":{}}}
{"jsonrpc":"2.0","id":131,"method":"tools/call","params":{"name":"telegram_list_chats","arguments":{"email":"alex.chen@acme.com"}}}

// 2) Poll update của bot (giống getUpdates; offset = nextOffset từ lần trước để xác nhận update cũ)
{"jsonrpc":"2.0","id":132,"method":"tools/call","params":{"name":"telegram_get_updates","arguments":{
  "bot":"acme_helpdesk_bot","timeoutSeconds":25
}}}
// → { "updates":[{ "updateId":6, "message":{ "chatId":700000101, "messageId":4, "fromType":"user", "fromName":"Alex Chen", "text":"..." } }], "nextOffset":7 }

// 3) Gửi "typing" rồi trả lời trong chat (reply vào message 4)
{"jsonrpc":"2.0","id":133,"method":"tools/call","params":{"name":"telegram_send_chat_action","arguments":{"bot":"acme_helpdesk_bot","chatId":700000101,"action":"typing"}}}
{"jsonrpc":"2.0","id":134,"method":"tools/call","params":{"name":"telegram_send_message","arguments":{
  "bot":"acme_helpdesk_bot","chatId":700000101,"text":"Mình đã tạo ticket cấp phát monitor nhé.","replyToMessageId":4
}}}

// 4) Sửa / xoá tin của bot, tìm kiếm
{"jsonrpc":"2.0","id":135,"method":"tools/call","params":{"name":"telegram_edit_message","arguments":{"bot":"acme_helpdesk_bot","chatId":700000101,"messageId":5,"text":"Đã tạo ticket PRV-2026-0025."}}}
{"jsonrpc":"2.0","id":136,"method":"tools/call","params":{"name":"telegram_delete_message","arguments":{"bot":"acme_helpdesk_bot","chatId":700000101,"messageId":5}}}
```

**B. Qua mock Telegram Bot API (dùng thư viện/bot framework thật):**

```bash
BASE=http://localhost:3050/api/telegram/bot/7001001:ACME-HELPDESK-9f2c1a7b

curl "$BASE/getMe"
curl "$BASE/getUpdates?timeout=0&limit=10"
curl "$BASE/getUpdates?offset=7"     # xác nhận các update < 7
curl -X POST "$BASE/sendMessage" -H 'Content-Type: application/json' \
  -d '{"chat_id":700000101,"text":"Hello Alex","reply_to_message_id":4}'
curl -X POST "$BASE/editMessageText" -H 'Content-Type: application/json' \
  -d '{"chat_id":700000101,"message_id":5,"text":"Updated"}'
curl -X POST "$BASE/deleteMessage" -H 'Content-Type: application/json' \
  -d '{"chat_id":700000101,"message_id":5}'
curl -X POST "$BASE/sendChatAction" -H 'Content-Type: application/json' \
  -d '{"chat_id":700000101,"action":"typing"}'
curl "$BASE/getChat?chat_id=700000101"
```

- Endpoint `/api/telegram/bot/<token>/<method>` trả JSON chuẩn Telegram `{ "ok": true, "result": ... }` / `{ "ok": false, "error_code": 401, "description": "Unauthorized" }`; **xác thực bằng bot token trong URL** (không cần Bearer API key của suite, giống api.telegram.org). Các REST khác `/api/telegram/*` vẫn cần Bearer key + scope `telegram`.
- Người dùng trên UI `/telegram` nhắn tin với bot → hệ thống tạo update trong hàng đợi của mọi bot active là thành viên chat (`getUpdates` nhận được); bot trả lời bằng `sendMessage`/`telegram_send_message` → tin xuất hiện ngay trong UI (poll 2.5 giây) kèm badge **bot**. `sendChatAction(typing)` hiển thị trạng thái đang nhập ~8 giây.
- Token demo: `7001001:ACME-HELPDESK-9f2c1a7b` (@acme_helpdesk_bot), `7001002:ACME-HR-4d8e2f6a` (@acme_hr_bot), `7001003:ACME-LMS-7b3c9d1e` (@acme_training_bot). Chat private demo: 700000101 (Alex ↔ helpdesk), 700000102 (Priya ↔ HR), 700000103 (Lucas ↔ training); supergroup `-700000201` (Engineering On-call, gồm helpdesk bot).

## 8. Gợi ý prompt cho agent

- *"Cho tôi daily briefing của Alex Chen hôm nay, sau đó soạn nháp trả lời 2 email quan trọng nhất (chỉ lưu draft, chưa gửi)."*
- *"Kiểm tra lịch của Priya và Marcus trong khung 14:00–15:00 ngày mai (giờ Việt Nam). Nếu cả hai rảnh, tạo Teams meeting 'Cutover Go/No-Go' và mời họ, Diego, Sarah."*
- *"Tìm tất cả ticket ServiceNow đang mở và vi phạm SLA. Với mỗi ticket, ghi work note tóm tắt và đề xuất assignee phù hợp."*
- *"Đọc runbook cutover trong SharePoint (bản mới nhất), tóm tắt 5 bước chính và tạo Jira task cho những mục còn thiếu trong OPS-142."*
- *"Tổng hợp pipeline Salesforce: deal nào sắp close trong 30 ngày tới, giá trị bao nhiêu, ai phụ trách? Tạo activity follow-up cho các deal trên $100K."*
- *"Rà soát Okta: user nào đang active nhưng không thuộc group nào? Đề xuất group phù hợp dựa trên phòng ban."*

---

## 9. Xử lý sự cố thường gặp

| Triệu chứng | Nguyên nhân / cách xử lý |
|---|---|
| `fetch failed` / `ECONNREFUSED` khi gọi `http://localhost:3050/api/mcp` | Server chưa chạy: `npm start` (hoặc `npm run dev`). Kiểm tra `curl http://localhost:3050/api/mcp` (phải trả 405 JSON). |
| `401 Unauthorized: missing API key` | Client chưa gửi header `Authorization: Bearer <key>`. Thêm header vào cấu hình MCP client, hoặc `MCP_API_KEY` cho stdio bridge. |
| `401 invalid_key` / `key_revoked` / `key_expired` | Key sai, đã bị thu hồi hoặc hết hạn. Dùng demo key ở mục 2.2 hoặc tạo key mới ở `/api-keys` (cần key có scope `admin`). |
| `403 insufficient_scope` / MCP `Forbidden: ... lacks required scope` | Key thiếu scope (ví dụ key Read-only gọi `mail_send_email` cần `mail:write`). Dùng key rộng hơn hoặc tạo key có scope cần thiết. |
| `tools/list` chỉ trả về một phần tool | Đúng thiết kế: danh sách được lọc theo scope của key. Key `*` thấy đủ 204 tool; key Read-only thấy 96 tool chỉ đọc; key Sales assistant thấy 65 tool. |
| UI hiện màn hình “Sign in with an API key” | UI yêu cầu key. Bấm 1 trong 3 demo key hoặc dán key đã tạo. Key lưu trong `localStorage` + cookie `acme_api_key`; bấm **Sign out** để xoá. |
| Trang API Keys báo “Key management requires the admin scope” | Key đang đăng nhập không có `*` hoặc `admin` (ví dụ key Read-only). Đăng xuất và đăng nhập bằng key Full access. |
| Link tải file SharePoint trả 401 | Link tải trực tiếp dựa vào cookie `acme_api_key` do UI thiết lập sau khi đăng nhập; nếu gọi bằng curl hãy gửi `Authorization: Bearer <key>`. |
| `GET /api/mcp` trả 405 | Đúng thiết kế: endpoint chỉ nhận `POST` (không hỗ trợ SSE stream). Client phải dùng Streamable HTTP hoặc stdio bridge. |
| Client báo không đọc được SSE | Một số client gửi `Accept: text/event-stream` và chờ stream; server trả `application/json` trực tiếp. Nếu client không chấp nhận, dùng stdio bridge. |
| `Unknown tool "..."` (-32602) | Sai tên tool; gọi `tools/list` để lấy danh sách mới nhất (204 tool). |
| `Unknown user "..."` (isError) | Email không có trong directory; dùng `directory_list_users` / `directory_find_user`. |
| `isError: true` khi chuyển trạng thái Jira | Sai workflow — xem bảng transition ở mục 6.1. |
| `403` / `Only the organizer can ...` | Truyền đúng `actor` là organizer của event (hoặc default actor nếu organizer là Alex). |
| `File too large ... Maximum is 2097152 bytes` | Giới hạn 2 MB cho file SharePoint mock. |
| Dữ liệu bị "bẩn" sau khi test | `npm run db:reset` (từ source) hoặc `mock-mcp seed --yes` (từ package PyPI) — tạo lại schema + seed sạch cho dialect đang dùng (xoá toàn bộ dữ liệu hiện có). Với SQLite, xoá file `~/.mock-mcp/mock-mcp.db` cũng tương đương reset. |
| `SQLite storage ... requires Node.js >= 22.13 (node:sqlite)` | Chế độ SQLite mặc định cần Node.js ≥ 22.13. Nâng Node.js lên 22 LTS mới nhất, **hoặc** giữ Node.js ≥ 20 và dùng PostgreSQL: `export DATABASE_URL=postgresql://user:pass@host:5432/enterprise_mock`. |
| Dữ liệu SQLite được lưu ở đâu? | Mặc định `~/.mock-mcp/mock-mcp.db` (WAL mode). Đổi bằng `MOCK_MCP_DB_PATH=/path/file.db` hoặc `DATABASE_URL=sqlite:///path/file.db` / `--database-url sqlite:///path/file.db`. |
| `Cannot open the SQLite database ...` | Kiểm tra thư mục chứa file SQLite có quyền ghi với user chạy service; hoặc chọn file khác bằng `--database-url sqlite:///duong/dan/mock-mcp.db`. |
| Muốn chuyển từ SQLite sang PostgreSQL (hoặc ngược lại) | Chỉ cần đổi `DATABASE_URL` (hoặc `--database-url`) rồi chạy `mock-mcp seed --yes` / `npm run db:reset` để tạo schema + dữ liệu seed trên backend mới. API/MCP tools/dữ liệu seed giống nhau. |
| Khác biệt nhỏ giữa SQLite và PostgreSQL | `itsm_summary` trả `slaBreachedCount` (số ticket vi phạm SLA); trên từng ticket vẫn là cờ boolean `slaBreached`. Excerpt/snippet tìm kiếm trên SQLite không lược bỏ ký hiệu Markdown; `tenureYears`/`avgResolutionHours` tính xấp xỉ tương đương. |
| Ngày tháng trong dữ liệu seed bị cũ | Seed dùng thời gian tương đối lúc chạy; chạy lại `npm run db:reset` để làm mới lịch/tuần. |
| `npm run smoke` fail vài check | Kiểm tra server đang chạy bản build mới nhất (`npm run build && npm start`), DB đã seed (`npm run db:reset`). |

---

## 10. Giới hạn, bảo mật & vận hành

- **Xác thực mô phỏng bằng Bearer API key:** có hash SHA-256, owner, scopes, thu hồi, hết hạn, đếm request — nhưng không có OAuth/OIDC, không có RBAC theo từng bản ghi, không mã hoá TLS và vẫn cho phép truyền tường minh `actor` để thao tác thay mặt người khác. Không đặt sau reverse proxy công khai.
- **Cookie `acme_api_key`** (không HttpOnly) được UI dùng cho link tải file; chỉ phù hợp môi trường mock nội bộ.
- **Không có rate limit**, không giới hạn tần suất gọi tool.
- **Stateless:** server không lưu lịch sử hội thoại; agent tự quản lý ngữ cảnh. Mỗi request độc lập, có thể gọi song song.
- **Dữ liệu dùng chung:** nhiều agent cùng thao tác trên một database; các thao tác như gửi mail/tạo issue là tức thời và không có rollback (trừ khi `db:reset`).
- **Tool phá huỷ:** nên yêu cầu agent xác nhận trước khi gọi các tool có `destructiveHint: true`. Nên cấp key theo nguyên tắc tối thiểu quyền (ví dụ key chỉ đọc, hoặc chỉ `jira:*`) thay vì dùng key `*` cho mọi agent.
- **Raw key chỉ hiển thị một lần:** khi tạo key mới, hãy lưu ngay; nếu mất phải thu hồi và tạo key khác.
- **Giới hạn dữ liệu:** file ≤ 2 MB; email body là text thuần; không có đính kèm nhị phân thực; không gửi mail/notification ra ngoài.
- **Lưu trữ:** mặc định SQLite một file (`node:sqlite`, WAL) — phù hợp service phụ trợ cục bộ một process, không chia sẻ file qua NFS. PostgreSQL (tùy chọn) cho nhiều process/instance dùng chung dữ liệu. Hành vi API/MCP/dữ liệu seed giống nhau ở cả hai backend.
- **Reset:** `npm run db:reset` (hoặc `mock-mcp seed --yes`) đưa toàn bộ hệ thống về trạng thái seed ban đầu (mất mọi thay đổi); với SQLite có thể xoá trực tiếp file `~/.mock-mcp/mock-mcp.db`.

---

## 11. Phụ lục — REST API & UI

Mỗi hệ thống có REST API cùng chức năng với MCP (dùng bởi UI). Có thể dùng REST khi cần tích hợp không qua MCP:

| Hệ thống | API prefix | Ví dụ |
|---|---|---|
| Directory | `/api/users`, `/api/users/:email` | `GET /api/users?q=priya` |
| Dashboard | `/api/dashboard?email=` | `GET /api/dashboard?email=alex.chen@acme.com` |
| Mail | `/api/mail/*` | `GET /api/mail/messages?mailbox=...&folder=inbox` · `POST /api/mail/messages` · `POST /api/mail/messages/:id/reply` · `POST /api/mail/drafts` · `POST /api/mail/drafts/:id/send` · `PATCH/DELETE /api/mail/messages/:id` |
| Jira | `/api/jira/*` | `GET /api/jira/issues?project=OPS` · `POST /api/jira/issues` · `PATCH /api/jira/issues/:key` · `POST /api/jira/issues/:key/transitions` · `POST /api/jira/issues/:key/comments` |
| SharePoint | `/api/sharepoint/*` | `GET /api/sharepoint/items?site=engineering&path=/Runbooks` · `POST /api/sharepoint/files` · `PUT /api/sharepoint/items/:id/content` · `GET /api/sharepoint/items/:id/content` (raw download) · `GET /api/sharepoint/items/:id/versions` · `POST /api/sharepoint/items/:id/shares` |
| Calendar | `/api/calendar/*` | `GET /api/calendar/events?email=&start=&end=` · `POST /api/calendar/events` · `POST /api/calendar/events/:id/respond` · `GET /api/calendar/invitations?email=&pending=1` · `GET /api/calendar/availability?emails=a,b&start=&end=` · `GET /api/calendar/meetings/:code` |
| Slack | `/api/chat/*` | `GET /api/chat/channels?email=` · `GET/POST /api/chat/channels/:name/messages` · `GET /api/chat/messages/:id/thread` · `POST /api/chat/dms` · `GET /api/chat/updates?channel=&email=&afterId=&waitSeconds=` · `GET /api/chat/unread?email=` · `POST /api/chat/channels/:name/read` · `PATCH/DELETE /api/chat/messages/:id` · `POST /api/chat/messages/:id/reactions` · `DELETE /api/chat/messages/:id/reactions/:emoji` |
| Telegram | `/api/telegram/*` + Bot API `/api/telegram/bot/:token/:method` | API key: `GET /api/telegram/summary` · `GET/POST /api/telegram/bots` · `GET /api/telegram/chats?email=` · `POST /api/telegram/chats` · `GET/POST /api/telegram/chats/:chatId/messages` · `GET /api/telegram/updates?bot=&offset=&timeoutSeconds=` · `GET /api/telegram/search?q=` · Bot API (bot token URL): `getMe` · `getUpdates` · `sendMessage` · `editMessageText` · `deleteMessage` · `sendChatAction` · `getChat` |
| Confluence | `/api/docs/*` | `GET /api/docs/pages?space=ENG` · `POST /api/docs/pages` · `PATCH /api/docs/pages/:id` · `POST /api/docs/pages/:id/comments` |
| ServiceNow | `/api/itsm/*` | `GET /api/itsm/tickets?openOnly=1` · `POST /api/itsm/tickets` · `POST /api/itsm/tickets/:number/resolve` · `GET /api/itsm/summary` |
| Workday | `/api/people/*` | `GET /api/people/employees` · `POST /api/people/time-off` · `POST /api/people/time-off/:id/decision` · `GET /api/people/who-is-out` |
| Salesforce | `/api/crm/*` | `GET /api/crm/summary` · `GET /api/crm/opportunities?openOnly=1` · `PATCH /api/crm/opportunities/:id` · `POST /api/crm/leads` |
| Okta | `/api/identity/*` | `GET /api/identity/users` · `POST /api/identity/groups/:name/members` · `POST /api/identity/apps/:app/assignments` · `GET /api/identity/events` |
| Training | `/api/training/*` | `GET /api/training/summary` · `GET /api/training/courses?audience=fresher` · `POST /api/training/courses` · `POST /api/training/courses/:code/exams` · `POST /api/training/classes` · `POST /api/training/classes/:id/trainees` · `POST /api/training/results` · `GET /api/training/transcripts/:email` |
| Room Booking | `/api/rooms/*` | `GET /api/rooms` · `POST /api/rooms/rooms` · `GET /api/rooms/availability?date=YYYY-MM-DD` · `GET /api/rooms/bookings?date=YYYY-MM-DD` · `POST /api/rooms/bookings` · `PATCH/DELETE /api/rooms/bookings/:id` |
| Competency | `/api/competency/*` | `GET /api/competency/summary` · `GET /api/competency/competencies` · `GET /api/competency/assessments` · `POST /api/competency/assessments` · `POST /api/competency/assessments/:id/self` · `POST /api/competency/assessments/:id/manager-review` · `POST /api/competency/assessments/:id/finalize` · `GET /api/competency/employees/:email/profile` |
| IT Devices | `/api/devices/*` | `GET /api/devices/assets?deviceType=monitor&status=in_stock` · `POST /api/devices/assets` · `PATCH/DELETE /api/devices/assets/:ref` · `POST /api/devices/assets/:ref/retire` · `GET /api/devices/tickets` · `POST /api/devices/tickets` · `POST /api/devices/tickets/:ref/check\|approve\|assign\|provision\|close\|cancel` · `GET /api/devices/employees/:email/profile` · `GET /api/devices/summary` |

**UI routes:** `/` (Overview), `/mail`, `/jira`, `/sharepoint`, `/calendar`, `/rooms`, `/teams/<meetingCode>`, `/slack`, `/telegram`, `/confluence`, `/servicenow`, `/workday`, `/devices`, `/training`, `/competency`, `/salesforce`, `/identity`, `/mcp` (MCP Console), `/api-keys` (API Keys).

**Xác thực REST:** mọi endpoint dưới `/api/*` (trừ thông báo `GET /api/mcp` và mock Telegram Bot API `/api/telegram/bot/<token>/<method>` xác thực bằng bot token trong URL) yêu cầu `Authorization: Bearer <api-key>` (hoặc `X-API-Key`). Quyền theo phương thức: `GET` cần `<system>:read`, `POST/PATCH/PUT/DELETE` cần `<system>:write`; `/api/keys` và `/api/auth/me` cần scope `admin` (riêng `/api/auth/me` chỉ cần key hợp lệ). `/api/users` thuộc system `directory`, `/api/dashboard` thuộc `workspace`.

**Actor trong REST:** mặc định là owner của API key; có thể truyền `?actor=email` (query) hoặc header `X-User-Email`, hoặc field `actor` / `mailbox` trong body để thao tác thay mặt người khác.
