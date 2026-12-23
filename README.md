# Acme Enterprise Mock Suite

Bộ mock các hệ thống enterprise phổ biến (Mail/Outlook, Jira, SharePoint, Calendar + Microsoft Teams, Slack, Confluence, ServiceNow, Workday, Salesforce, Okta) trong **một dự án Next.js duy nhất**, giao diện theo phong cách **AWS Console**, kèm **REST API** và **MCP server** (Streamable HTTP) để AI agent thao tác trực tiếp trên cùng một nguồn dữ liệu với UI.

**Lưu trữ:** **SQLite là mặc định** (zero-config, file `~/.mock-mcp/mock-mcp.db` — không cần cài database server) và **PostgreSQL vẫn được hỗ trợ đầy đủ** qua `DATABASE_URL=postgresql://…`. Toàn bộ REST API và MCP endpoint được bảo vệ bằng **Bearer API key** (lưu dạng hash SHA-256, có owner, scopes, thời hạn, thu hồi và audit usage) — mô phỏng cách hệ thống enterprise thực tế xác thực tích hợp.

> Tài liệu liên quan:
> - **Hướng dẫn sử dụng MCP (chi tiết, tiếng Việt):** [`docs/MCP_USAGE.md`](docs/MCP_USAGE.md)
> - **Release notes (v1.1.1, v1.1.0, v1.0.0):** [`docs/RELEASE_NOTES.md`](docs/RELEASE_NOTES.md)

---

## Trạng thái dự án

| Hạng mục | Trạng thái |
|---|---|
| Phiên bản | **v1.1.1** (2026-12-23) — ổn định, sẵn sàng demo |
| Build | `npm run build` pass — 14 trang UI + 15 route API (Next.js 16.5) |
| TypeScript | `npm run typecheck` pass (strict) |
| Smoke test HTTP end-to-end | `npm run smoke` — **215/215 checks pass** trên **cả SQLite (mặc định) và PostgreSQL** |
| Kiểm thử tương tác UI | **51/51 thao tác pass**, 0 lỗi console (Chrome headless) — chạy trên SQLite mặc định |
| MCP server | 119 tools / 13 nhóm · protocol `2025-06-18` (tương thích `2025-03-26`, `2024-11-05`) · stdio bridge kèm theo |
| Xác thực | Bearer API key bắt buộc cho REST + MCP · 5 key mẫu trong seed · quản lý tại `/api-keys` |
| Cơ sở dữ liệu | **SQLite mặc định** (`~/.mock-mcp/mock-mcp.db`, zero-config) · **PostgreSQL tùy chọn** (`DATABASE_URL`) — 36 bảng, cùng schema logic · seed sạch bằng `npm run db:reset` |
| UI đang chạy | http://localhost:3050 (bản production build) |
| Phân phối | **Đã publish lên PyPI: [`mock-mcp` 1.1.1](https://pypi.org/project/mock-mcp/)** (wheel ~4 MB, đóng gói sẵn Next.js standalone + CLI Python) — `pip install mock-mcp && mock-mcp serve`; tự động hoá bởi `.github/workflows/publish-pypi.yml` (CI test matrix SQLite + PostgreSQL trước khi publish) |

**Thay đổi gần nhất**

- **v1.1.1** — **SQLite trở thành database mặc định** (zero-config, không cần cài PostgreSQL server): thêm lớp adapter đa dialect (`src/lib/db.ts` — dịch SQL PostgreSQL sang SQLite, `node:sqlite`), schema SQLite sinh tự động (`src/lib/schema.sqlite.sql`), seed/CLI/PyPI package dùng SQLite mặc định; **PostgreSQL vẫn hỗ trợ đầy đủ** qua `DATABASE_URL=postgresql://…`. `itsm_summary` đổi tên trường đếm `slaBreached` → `slaBreachedCount` (tránh nhầm với cờ boolean `slaBreached` trên từng ticket).
- **v1.1.0** — Xác thực Bearer API key: lưu hash SHA-256, owner, scopes `<system>:read|write|*` / `*` / `admin`, thu hồi & hết hạn, lọc MCP tools theo scope, acting user = owner của key, màn hình đăng nhập, trang `/api-keys`, REST `/api/auth/me` + `/api/keys`, stdio bridge dùng `MCP_API_KEY`. Chi tiết: [`docs/RELEASE_NOTES.md`](docs/RELEASE_NOTES.md).
- **v1.0.0** — Bản phát hành đầu tiên: 10 hệ thống enterprise + workspace, 119 MCP tools, MCP Console, UI phong cách AWS Console, seed dữ liệu Acme Corp.

> **Lưu ý nâng cấp:** từ v1.1.1 database mặc định là SQLite (`~/.mock-mcp/mock-mcp.db`). Nếu muốn tiếp tục dùng PostgreSQL, đặt `DATABASE_URL=postgresql://…` (hoặc `--database-url postgresql://…`). Với dữ liệu SQLite cũ, chạy `npm run db:reset` / `mock-mcp seed --yes` để tạo schema mới. Từ v1.1.0 mọi request tới `/api/*` và `/api/mcp` phải gửi `Authorization: Bearer <api-key>`; UI yêu cầu đăng nhập bằng API key (dùng demo key ở mục 3.3).

## 1. Tính năng chính

| Hệ thống | UI | REST API | MCP tools | Điểm nổi bật |
|---|---|---|---|---|
| **Mail** (Outlook-style) | `/mail` | `/api/mail/*` | 10 | Inbox/Sent/Drafts/Archive/Deleted/Junk, thread hội thoại, reply/reply-all, draft → gửi, star/read, move, delete, attachment metadata |
| **Jira** | `/jira` | `/api/jira/*` | 12 | 4 project, sprint, issue, workflow transition có kiểm soát, board kéo-thả, comment, history, assign |
| **SharePoint** | `/sharepoint` | `/api/sharepoint/*` | 16 | Site → folder → file, upload/ghi đè tạo version mới, xem/khôi phục version, share/revoke, tìm kiếm theo tên + nội dung |
| **Calendar + Teams** | `/calendar`, `/teams/[code]` | `/api/calendar/*` | 10 | Lịch tháng, meeting request + RSVP, Teams link/meeting code/dial-in, chat trong meeting, kiểm tra free/busy |
| **Slack** | `/slack` | `/api/chat/*` | 11 | Channel public/private, thread, DM, join/leave, tìm kiếm tin nhắn |
| **Confluence** | `/confluence` | `/api/docs/*` | 11 | Space, page Markdown dạng cây, version history, comment |
| **ServiceNow** | `/servicenow` | `/api/itsm/*` | 8 | Incident / Request / Change, SLA theo priority (P1–P4), assignment group, work note, resolve |
| **Workday** | `/workday` | `/api/people/*` | 7 | Hồ sơ nhân viên, sơ đồ quản lý, đơn nghỉ phép + duyệt/từ chối, ai đang vắng mặt |
| **Salesforce** | `/salesforce` | `/api/crm/*` | 15 | Account, Contact, Lead, Opportunity với stage + probability + weighted forecast, activity |
| **Okta Identity** | `/identity` | `/api/identity/*` | 14 | User lifecycle, group, SSO app, gán app trực tiếp hoặc qua group, audit event log |
| **Workspace** | `/` (Overview), `/mcp` (MCP Console) | `/api/dashboard` | 2 | `workspace_digest` (daily briefing), `search_everything` (tìm kiếm xuyên hệ thống), playground gọi MCP tool trực tiếp trên web |
| **API Keys** | `/api-keys` | `/api/keys/*`, `/api/auth/me` | — | Tạo / xem / thu hồi bearer API key, scopes chi tiết, thống kê request, audit |

**Tổng cộng: 119 MCP tools** trong 13 nhóm, cùng REST API tương ứng cho từng hệ thống.

## 2. Kiến trúc

```
Người dùng ──► Next.js UI (App Router, React 19, CSS thuần theo phong cách AWS Console)
                    │  fetch + Authorization: Bearer <api key>  (cookie dự phòng cho download)
AI agent   ──► MCP /api/mcp (JSON-RPC 2.0, Streamable HTTP, stateless)
                    │                         │
                    ▼                         ▼
              REST API /api/<system>/*   MCP tool registry (zod → JSON Schema)
                    └────────────┬────────────┘
                                 ▼
                  Auth guard: Bearer API key → hash SHA-256 → owner + scopes
                                 ▼
                  Service layer (src/lib/services/*.ts) — actor = key owner
                                 ▼
             Database adapter (src/lib/db.ts — same query API)
                    │                                 │
                    ▼                                 ▼
     SQLite via node:sqlite (DEFAULT)        PostgreSQL via pg (OPTIONAL)
     ~/.mock-mcp/mock-mcp.db                 DATABASE_URL=postgresql://…
```

- **Một nguồn sự thật duy nhất:** UI, REST API và MCP tools đều gọi chung service layer → dữ liệu agent tạo ra hiển thị ngay trên UI và ngược lại.
- **Hai backend, một bộ code:** service layer viết SQL theo phong cách PostgreSQL; khi dùng SQLite, `src/lib/db.ts` dịch tự động (`$n` → `?`, bỏ cast `::jsonb/::int/…`, `ILIKE` → `LIKE`, `= ANY($n)` → `json_each`, `now()` → ISO-8601 UTC, `RETURNING`/`FILTER`/`ON CONFLICT`/`WITH RECURSIVE` đều được SQLite hỗ trợ sẵn). Chỉ một vài biểu thức đặc thù (tenure, excerpt, avg resolution, lọc label JSON) có nhánh riêng theo dialect. Schema SQLite được sinh tự động từ `schema.sql` bằng `scripts/gen-sqlite-schema.mjs`.
- **Không cần session:** mỗi request MCP là một JSON-RPC độc lập; server không lưu state phiên. Auth nằm ở header `Authorization: Bearer <api-key>` của từng request.
- **Acting user = chủ sở hữu API key:** request xác thực bằng key nào thì mặc định thao tác dưới danh nghĩa `owner_email` của key đó (UI có bộ chọn user để đổi người thao tác; MCP có thể truyền `actor`/`email`/`mailbox`/`organizer` để thay mặt người khác). `MCP_DEFAULT_ACTOR` chỉ là fallback khi không có key owner (ví dụ gọi service nội bộ).
- **Dữ liệu mẫu theo thời điểm seed:** ngày giờ được tính tương đối so với lúc chạy `npm run db:reset` để lịch, mail, SLA luôn "mới".

## 3. Xác thực bằng Bearer API key

### 3.1. Cách hoạt động

- Key có dạng `acme_live_<40 ký tự hex>`; server **chỉ lưu SHA-256 hash** (`api_keys.key_hash`) cùng `prefix` (16 ký tự đầu) để hiển thị. Raw key chỉ trả về **một lần** khi tạo.
- Mỗi key gắn với: **owner** (user đóng vai trò mặc định), **scopes**, **trạng thái** (`active` / `revoked`), **expires_at** (tùy chọn), `last_used_at`, `request_count`.
- Header chấp nhận: `Authorization: Bearer <key>` (chuẩn) hoặc `X-API-Key: <key>`. Với trình duyệt, UI lưu key vào `localStorage` và mirror sang cookie `acme_api_key` (SameSite=Lax) để các link tải file trực tiếp (`/api/sharepoint/items/:id/content?download=1`) hoạt động.
- Thiếu / sai / bị thu hồi / hết hạn → **HTTP 401** kèm `WWW-Authenticate: Bearer ...` và `code` (`unauthorized`, `invalid_key`, `key_revoked`, `key_expired`).
- Thiếu scope → **HTTP 403** `code: "insufficient_scope"` kèm `requiredScope` (với MCP `tools/call`: `result.isError = true`; `tools/list` chỉ trả các tool mà key được phép).
- Mọi request hợp lệ đều tăng `request_count` và cập nhật `last_used_at` của key.

### 3.2. Scopes

| Nhóm scope | Ý nghĩa |
|---|---|
| `<system>:read` | GET trên REST + các MCP tool `readOnlyHint` của hệ thống đó |
| `<system>:write` | POST/PATCH/PUT/DELETE trên REST + các MCP tool còn lại (tạo/cập nhật/xoá) |
| `<system>:*` | Cả read + write của hệ thống đó |
| `*` | Toàn bộ quyền, bao gồm quản lý API key |
| `admin` | Chỉ quản lý API key (`/api/keys`) |

`<system>` ∈ `workspace`, `directory`, `mail`, `jira`, `sharepoint`, `calendar`, `teams`, `chat`, `docs`, `itsm`, `people`, `crm`, `identity`.

### 3.3. Key mẫu (seed sẵn — dùng để đăng nhập UI hoặc gọi API/MCP)

| Tên | Raw key | Owner | Quyền | Trạng thái |
|---|---|---|---|---|
| Full access — demo (Alex Chen) | `acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy` | alex.chen@acme.com (CTO) | `*` | active |
| Read-only analyst — demo (Priya Sharma) | `acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu` | priya.sharma@acme.com (VP Eng) | 13 scope `*:read` | active |
| Sales assistant — demo (James Wilson) | `acme_live_sa_9Kd4Wm1Pz7Xc3Vb8Nq2Lr6Tf5Hj0Gs` | james.wilson@acme.com (Dir. Sales) | workspace/directory/mail/calendar/teams/chat/crm `:*`, sharepoint/docs `:read` | active |
| Legacy reporting bot | `acme_live_rv_5Tz1Qp8Lm3Xc6Vb2Nq9Kr4Hd7Ws0Jy` | david.okafor@acme.com | workspace/directory/itsm/crm `:read` | revoked |
| CI pipeline | `acme_live_ex_2Mp6Tk9Wc3Zx7Vb1Nq5Lr8Hd4Gs0Jy` | david.okafor@acme.com | workspace/directory/jira `:read`, itsm `:*` | expired |

> Đây là môi trường mock nên raw key mẫu được công bố trong tài liệu để tiện demo. Khi tạo key mới qua UI/API, raw key chỉ hiển thị một lần.

### 3.4. Đăng nhập UI & quản lý key

1. Mở `http://localhost:3050` → màn hình **Sign in with an API key**. Nhập key hoặc bấm 1 trong 3 demo key để đăng nhập nhanh.
2. Topbar hiển thị prefix key đang dùng (bấm vào để mở **API Keys**) và nút **Sign out** (xoá key khỏi trình duyệt).
3. Trang **API Keys** (`/api-keys`, cần scope `admin`): xem key hiện tại (owner, scopes, transport, số request), danh sách toàn bộ key (prefix, owner, scopes, trạng thái active/revoked/expired, lượt dùng), tạo key mới (preset Full access / Read-only / Sales assistant / Custom, chọn owner, thời hạn, từng scope read/write), xem raw key một lần, thu hồi key. Bảng **Scope reference** liệt kê đầy đủ scope.
4. Với key không có `admin` (ví dụ Read-only), trang API Keys hiển thị thông báo thiếu quyền; các thao tác ghi trên UI sẽ báo lỗi `403 ... lacks required scope`.

### 3.5. Ví dụ gọi API/MCP với key

```bash
# REST
curl -s http://localhost:3050/api/jira/issues?project=OPS \
  -H 'Authorization: Bearer acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy'

# MCP
curl -s http://localhost:3050/api/mcp \
  -H 'Authorization: Bearer acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy' \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"workspace_digest","arguments":{}}}'

# Không có key → 401
curl -i -s -X POST http://localhost:3050/api/mcp -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"ping"}' | head -5

# Xem thông tin key hiện tại
curl -s http://localhost:3050/api/auth/me -H 'Authorization: Bearer acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu'
```

### 3.6. REST API quản lý key (cần scope `admin`)

| Method & path | Mô tả |
|---|---|
| `GET /api/auth/me` | Thông tin key + owner + scopes (mọi key hợp lệ) |
| `GET /api/keys` | Danh sách key (không có hash), scope catalog |
| `GET /api/keys/:id` | Chi tiết 1 key |
| `POST /api/keys` | Tạo key: `{name, description?, ownerEmail?, scopes?, expiresAt?}` → trả `{key, rawKey}` (raw chỉ trả một lần) |
| `POST /api/keys/:id/revoke` hoặc `DELETE /api/keys/:id` | Thu hồi key (có hiệu lực ngay) |

## 4. Yêu cầu môi trường

- Node.js **>= 22.13** cho chế độ SQLite mặc định (`node:sqlite`; đã kiểm thử với Node 23.10). Nếu dùng PostgreSQL: Node.js **>= 20** là đủ (nhánh `node:sqlite` được nạp lazy, không ảnh hưởng chế độ Postgres).
- **Database:** không cần cài gì — **SQLite mặc định** tại `~/.mock-mcp/mock-mcp.db` (hoặc `./data` tùy `DATABASE_URL`/`MOCK_MCP_DB_PATH`). Tùy chọn: **PostgreSQL >= 14** (đã kiểm thử với container `chamhoc-postgres` — Postgres 16, `127.0.0.1:55432`, database `enterprise_mock`).
- npm (để phát triển từ source)

## 5. Cài đặt & chạy nhanh

```bash
cd /home/c-labs/Desktop/DW-mock-mcp

# 1. Cài dependencies
npm install

# 2. (Tùy chọn) chọn database trong .env — mặc định không cần cấu hình gì:
#    Không đặt DATABASE_URL  → SQLite tại ~/.mock-mcp/mock-mcp.db (hoặc MOCK_MCP_DB_PATH)
#    DATABASE_URL=sqlite:///duong/dan/mock-mcp.db
#    DATABASE_URL=postgresql://chamhoc:chamhoc@127.0.0.1:55432/enterprise_mock   # dùng PostgreSQL
#    NEXT_PUBLIC_APP_URL=http://localhost:3050
#    MCP_DEFAULT_ACTOR=alex.chen@acme.com

# 3. Tạo schema + seed dữ liệu mẫu cho dialect đang chọn (SQLite hoặc PostgreSQL)
#    — xoá và tạo lại toàn bộ 36 bảng, gồm 5 API key mẫu
npm run db:reset

# 4a. Chế độ phát triển
npm run dev            # http://localhost:3050

# 4b. Hoặc build production rồi chạy
npm run build
npm start              # http://localhost:3050
```

Mở `http://localhost:3050` → đăng nhập bằng demo key **Full access — Alex Chen** (hoặc nhập raw key ở mục 3.3).

Kiểm tra nhanh sau khi server chạy:

```bash
npm run smoke          # 215 kiểm tra end-to-end: auth/scopes, MCP (13 nhóm), REST API, quản lý key, UI routes, stdio bridge
```

> `npm run smoke` có tạo một vài bản ghi thử nghiệm (kênh Slack, ticket đã resolve, đơn nghỉ phép, API key đã thu hồi…). Chạy `npm run db:reset` sau khi test nếu muốn dữ liệu seed sạch.

### Dùng PostgreSQL (tùy chọn)

```bash
# PostgreSQL >= 14 (ví dụ container có sẵn chamhoc-postgres tại 127.0.0.1:55432)
docker exec chamhoc-postgres psql -U chamhoc -d chamhoc -c "CREATE DATABASE enterprise_mock;"   # nếu chưa có DB
export DATABASE_URL=postgresql://chamhoc:chamhoc@127.0.0.1:55432/enterprise_mock
npm run db:reset     # áp schema.sql (PostgreSQL) + seed
npm run build && npm start
```

> Chuyển qua lại giữa SQLite và PostgreSQL chỉ cần đổi `DATABASE_URL` — API, MCP tools và dữ liệu seed giống hệt nhau. File SQLite mặc định nằm ở `~/.mock-mcp/mock-mcp.db` (đổi bằng `MOCK_MCP_DB_PATH` hoặc `DATABASE_URL=sqlite:///…`).

## 6. Cài đặt như service từ PyPI (`pip install mock-mcp`)

Mục tiêu: dự án khác chỉ cần **cài và chạy service**, không clone source, không `npm install`, không build.

```bash
pip install mock-mcp
mock-mcp serve          # mặc định: SQLite tại ~/.mock-mcp/mock-mcp.db — tự tạo schema + seed ở lần chạy đầu
                        # → http://127.0.0.1:3050  (KHÔNG cần cài PostgreSQL hay Docker)
```

Tùy chọn dùng PostgreSQL hoặc file SQLite khác:

```bash
mock-mcp serve --database-url sqlite:///var/lib/mock-mcp/data.db
mock-mcp serve --database-url postgresql://postgres:postgres@127.0.0.1:5432/enterprise_mock
# hoặc export DATABASE_URL=postgresql://… ; với PostgreSQL, database được tự tạo nếu user có quyền CREATEDB
```

**Yêu cầu runtime:** Python ≥ 3.9 (chỉ cho CLI), **Node.js ≥ 22.13** cho chế độ SQLite mặc định (service chạy trên Node runtime — wheel đã kèm app đã build, không kèm Node). Với **PostgreSQL** (tùy chọn): Node.js ≥ 20 và PostgreSQL ≥ 14.

**Package gồm:** Next.js standalone server (14 trang UI + 15 route API + MCP endpoint), script seed database (`seed.cjs`, đã bundle `pg`), `schema.sql` + `schema.sqlite.sql`, MCP stdio bridge và CLI Python (không có dependency Python ngoài stdlib).

| Lệnh | Mô tả |
|---|---|
| `mock-mcp` / `mock-mcp serve` | Chạy service (mặc định `127.0.0.1:3050`); mặc định dùng SQLite `~/.mock-mcp/mock-mcp.db`, tự tạo schema + seed nếu database trống |
| `mock-mcp serve --port 8080 --host 0.0.0.0` | Đổi cổng / lắng nghe mọi interface |
| `mock-mcp serve --database-url sqlite:///path/to/file.db` | Dùng file SQLite khác (hoặc `MOCK_MCP_DB_PATH`) |
| `mock-mcp serve --database-url postgresql://...` | Dùng PostgreSQL (hoặc `DATABASE_URL`) |
| `mock-mcp seed --yes` | Reset toàn bộ dữ liệu + seed mới cho dialect đang dùng (bắt buộc `--yes` khi không tương tác) |
| `mock-mcp doctor` | Kiểm tra Node.js, bundle app, database (SQLite/PostgreSQL: file/tồn tại, schema, seed) và cổng |
| `mock-mcp stdio-bridge --api-key <key>` | Cầu nối stdio ↔ HTTP cho MCP client chỉ hỗ trợ stdio (Claude Desktop, Cursor bản cũ…) |
| `mock-mcp version` | In phiên bản package + app bundle |

Cấu hình MCP client với package (không cần clone code):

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

```json
{
  "mcpServers": {
    "acme-enterprise-mock": {
      "command": "mock-mcp",
      "args": ["stdio-bridge"],
      "env": { "MCP_API_KEY": "acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy" }
    }
  }
}
```

Chạy nền bằng systemd (ví dụ `ExecStart=/usr/local/bin/mock-mcp serve --host 127.0.0.1 --port 3050` + `Environment=DATABASE_URL=...`), `nohup`, `tmux`/`pm2`/`supervisord`… Nhiều dự án có thể dùng chung một instance; mỗi dự án nên tạo API key riêng theo scope cần thiết tại `/api-keys`.

### 6.1. Build & phát hành package lên PyPI

```bash
# Cần: pip install build twine (hoặc dùng venv riêng và truyền PYTHON=...)
npm run package:py                  # = bash packaging/build-python.sh
# → build Next standalone, bundle seed, gom vào python/src/mock_mcp_suite/_app, tạo python/dist/*.whl + *.tar.gz

twine check python/dist/*           # kiểm tra metadata
twine upload python/dist/*          # cần tài khoản/token PyPI (hoặc ~/.pypirc)
```

Quy trình build gồm 5 bước trong `packaging/build-python.sh`: (1) `NEXT_OUTPUT=standalone next build` (loại `sharp`/`@img` khỏi bundle để wheel gọn ~4 MB); (2) copy `.next/static`, `schema.sql`, `stdio-bridge.mjs`; (3) bundle `scripts/seed.ts` → `seed.cjs` (esbuild, self-contained); (4) gom vào `_app` (materialise symlink `.next/node_modules/<pkg>-<hash>` → thư mục thật để wheel không bị mất `node_modules/pg`); (5) `python -m build` với backend hatchling.

**Tự động hoá:** workflow [`.github/workflows/publish-pypi.yml`](.github/workflows/publish-pypi.yml) — khi push tag `v*` (ví dụ `v1.1.1`), CI build wheel, cài thử vào venv sạch và chạy **matrix 2 database**: (1) **SQLite mặc định** — không đặt `DATABASE_URL`, kiểm tra file `~/.mock-mcp/mock-mcp.db` được tạo + seed; (2) **PostgreSQL** — dùng service container + `DATABASE_URL`. Cả hai leg đều kiểm tra `mock-mcp doctor`, auto-seed, UI 200, MCP 401 khi thiếu key, 119 tool với key Full access, `workspace_digest`, `jira_create_issue`, `stdio-bridge`, `seed --yes`; sau đó publish lên PyPI qua **Trusted Publishing (OIDC)**. Cần cấu hình một lần trên PyPI: trusted publisher `harrytech88 / mock-mcp / publish-pypi.yml / environment pypi` (hoặc thay bằng secret `PYPI_API_TOKEN`).

> Trạng thái: **đã phát hành `mock-mcp 1.1.1` (SQLite mặc định)** lên PyPI qua tag `v1.1.1` → GitHub Actions run [`51271303927`](https://github.com/harrytech88/mock-mcp/actions/runs/51271303927) (`success`: build + test wheel trên cả SQLite lẫn PostgreSQL + Trusted Publishing OIDC). Đã cài thử `pip install mock-mcp==1.1.1` từ PyPI trong venv sạch: `mock-mcp serve` (không cần `DATABASE_URL`) tự tạo SQLite `~/.mock-mcp/mock-mcp.db` + seed + phục vụ UI 200 / MCP 401 khi thiếu key / 119 tool với key Full access / `itsm_summary.slaBreachedCount`.

## 7. Cấu trúc thư mục

```
├── mcp/
│   └── stdio-bridge.mjs          # Cầu nối stdio ↔ HTTP (gửi MCP_API_KEY dạng Bearer)
├── scripts/
│   ├── seed.ts                   # Tạo schema + seed dữ liệu & API key mẫu cho SQLite hoặc PostgreSQL (npm run db:reset)
│   ├── gen-sqlite-schema.mjs     # Sinh src/lib/schema.sqlite.sql từ src/lib/schema.sql (npm run db:sqlite-schema)
│   └── smoke.mjs                 # Smoke test end-to-end (npm run smoke)
├── docs/
│   ├── MCP_USAGE.md              # Hướng dẫn sử dụng MCP (tiếng Việt)
│   └── RELEASE_NOTES.md          # Release notes (v1.1.1, v1.1.0, v1.0.0)
├── packaging/
│   └── build-python.sh           # Build Next standalone + đóng gói wheel/sdist PyPI
├── python/                       # Package PyPI `mock-mcp` (CLI Python + app bundle _app/ sinh lúc build)
│   ├── pyproject.toml            # hatchling backend, console script `mock-mcp`
│   ├── README.md                 # Nội dung trang PyPI
│   └── src/mock_mcp_suite/       # cli.py (serve/seed/doctor/stdio-bridge/version), _app/ (generated)
├── .github/workflows/
│   └── publish-pypi.yml          # CI: build + test wheel với SQLite (default) & PostgreSQL + publish khi push tag v*
├── src/
│   ├── app/
│   │   ├── page.tsx              # Overview dashboard
│   │   ├── mail|jira|sharepoint|calendar|slack|confluence|servicenow|workday|salesforce|identity/page.tsx
│   │   ├── teams/[code]/page.tsx # Phòng họp Teams (mock lobby + chat)
│   │   ├── mcp/                  # MCP Console: catalog, config, playground
│   │   ├── api-keys/page.tsx     # Quản lý bearer API key
│   │   └── api/
│   │       ├── mcp/route.ts      # MCP endpoint (Bearer auth; POST JSON-RPC, GET → 405)
│   │       ├── auth/me/route.ts  # Thông tin key đang xác thực
│   │       ├── keys/[[...path]]/route.ts  # CRUD key (scope admin)
│   │       ├── dashboard/route.ts, users/[[...path]]/route.ts
│   │       └── mail|jira|sharepoint|calendar|chat|docs|itsm|people|crm|identity/[...path]/route.ts
│   ├── components/               # AppShell, AuthProvider, SignIn, UserProvider, ui.tsx, icons, RecipientInput
│   └── lib/
│       ├── schema.sql            # DDL PostgreSQL (nguồn chuẩn, gồm api_keys)
│       ├── schema.sqlite.sql     # DDL SQLite (tự sinh từ schema.sql — 36 bảng)
│       ├── db.ts                 # Adapter đa dialect: pg Pool (PostgreSQL) + node:sqlite + dịch SQL PG → SQLite
│       ├── errors.ts, http.ts, format.ts, client.ts
│       ├── auth/                 # context.ts (AsyncLocalStorage actor), crypto.ts, server.ts (authenticate/guard)
│       ├── services/             # mail, jira, sharepoint, calendar, chat, docs, itsm, people, crm, identity, dashboard, directory, apiKeys
│       └── mcp/
│           ├── define.ts, registry.ts, server.ts
│           └── tools/            # Định nghĩa tool theo từng hệ thống (zod schema + handler + scope)
└── .env / .env.example
```

## 8. NPM scripts

| Lệnh | Mô tả |
|---|---|
| `npm run dev` | Chạy Next.js dev server ở cổng 3050 |
| `npm run build` / `npm start` | Build và chạy bản production ở cổng 3050 |
| `npm run db:seed` | Áp dụng lại schema và seed dữ liệu mẫu (kể cả API key) cho dialect đang cấu hình (mặc định SQLite) |
| `npm run db:reset` | Alias của `db:seed` (xoá & tạo lại dữ liệu sạch) |
| `npm run db:sqlite-schema` | Sinh lại `src/lib/schema.sqlite.sql` từ `src/lib/schema.sql` |
| `npm run smoke` | Smoke test HTTP: auth/scopes + MCP + REST + quản lý key + UI + stdio bridge |
| `npm run typecheck` | Kiểm tra TypeScript |
| `npm run mcp:stdio` | Chạy stdio bridge (cần `MCP_API_KEY` khi kết nối server) |
| `npm run package:py` | Build wheel + sdist PyPI vào `python/dist/` (cần `pip install build`; có thể truyền `PYTHON=/path/to/venv/bin/python`) |

## 9. Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `DATABASE_URL` | *(không đặt → SQLite)* | `postgresql://user:pass@host:5432/enterprise_mock` (PostgreSQL) hoặc `sqlite:///path/to/file.db` (SQLite). Không đặt = SQLite tại `MOCK_MCP_DB_PATH` / `~/.mock-mcp/mock-mcp.db`. |
| `MOCK_MCP_DB_PATH` | `~/.mock-mcp/mock-mcp.db` | File SQLite mặc định khi không đặt `DATABASE_URL` |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3050` | Base URL dùng để tạo link join Teams (`/teams/<code>`) |
| `MCP_DEFAULT_ACTOR` | `alex.chen@acme.com` | User fallback khi không có key owner (mọi request API/MCP đã có key owner nên biến này chủ yếu dùng cho gọi nội bộ) |
| `MCP_API_KEY` | *(chỉ dùng cho stdio bridge)* | Key để bridge gửi kèm `Authorization: Bearer` tới `/api/mcp` |
| `MCP_URL` | `http://localhost:3050/api/mcp` | Endpoint cho stdio bridge |

## 10. Dữ liệu seed

Dữ liệu seed giống nhau ở cả SQLite và PostgreSQL; file SQLite mặc định nằm tại `~/.mock-mcp/mock-mcp.db` (đổi bằng `DATABASE_URL=sqlite:///…` hoặc `MOCK_MCP_DB_PATH`).

- **15 nhân viên** Acme Corp (CEO, CTO, CFO, VP Engineering, Engineering Managers, SRE, PM, IT, Security, Sales, CSM, HR, Finance) với manager, phòng ban, địa điểm, mã nhân viên.
- **5 API key mẫu**: full access (Alex), read-only (Priya), sales assistant (James), revoked (David), expired (David).
- **~100 email** trong nhiều thread (cutover cloud migration, SOC 2, escalation Globex, weekly sync, hoá đơn, benefits, IT maintenance…) trải trên hộp thư nhiều user; có draft, archive, junk, deleted.
- **4 Jira project** (`OPS`, `ENG`, `SEC`, `IT`), 5 sprint, **29 issue** với comment/history, vài issue quá hạn/blocked để agent có việc để xử lý.
- **4 SharePoint site**, 18 item (folder + file Markdown/CSV) với nhiều version và share.
- **14 calendar event** trong tuần hiện tại (một số có Teams link, chat, RSVP), 4 lời mời đang chờ Alex phản hồi.
- **7 Slack channel** + 3 DM, 37+ tin nhắn có thread.
- **4 Confluence space**, 11 page (có draft, version cũ, comment).
- **13 ServiceNow ticket** (incident/request/change), 5 assignment group, có ticket vi phạm SLA.
- **10 đơn nghỉ phép** (4 đơn đang chờ Alex duyệt), **6 CRM account**, 8 contact, 7 lead, 10 opportunity, 7 activity.
- **9 Okta group**, 10 SSO app, assignment trực tiếp + theo group, 10 audit event.

## 11. Ghi chú & giới hạn (mock)

- **Xác thực mô phỏng:** có bearer API key + scopes + thu hồi + hết hạn + đếm request, nhưng không có RBAC theo từng bản ghi, không có OAuth/OIDC, không mã hoá TLS (chạy HTTP nội bộ). Không expose ra Internet công khai.
- **Cookie dự phòng cho trình duyệt:** UI mirror key vào cookie `acme_api_key` (không HttpOnly) để link tải file hoạt động; đây là tiện ích cho mock, không phải cơ chế bảo mật.
- **Thay mặt người khác (impersonation):** mọi key hợp lệ có thể truyền tường minh `actor`/`email`/`mailbox`/`organizer` để thao tác thay mặt user khác (UI dùng bộ chọn Acting user). Trong hệ thống thật cơ chế này thường bị giới hạn theo quyền.
- **File SharePoint** lưu nội dung dạng text (UTF-8) hoặc base64 cho file nhị phân, giới hạn **2 MB**/file.
- **Email** không thực sự gửi ra ngoài; mọi địa chỉ hợp lệ đều nhận bản copy trong bảng `emails` (mailbox là chuỗi email).
- **Database:** mặc định là **SQLite** qua `node:sqlite` (file `~/.mock-mcp/mock-mcp.db`, journal WAL, timestamp lưu dạng chuỗi ISO-8601 UTC, JSON lưu dạng TEXT, boolean 0/1 — adapter tự chuyển đổi). Phù hợp service phụ trợ cục bộ một process; không dùng chung file qua NFS/network share. **PostgreSQL** (tùy chọn) dùng `pg` Pool, `TIMESTAMPTZ`/`JSONB` native. Một vài khác biệt nhỏ không ảnh hưởng API: excerpt/tìm kiếm trên SQLite không strip ký hiệu Markdown, `tenureYears` và `avgResolutionHours` tính theo julianday (xấp xỉ như PostgreSQL).
- **Calendar** lưu thời gian dạng timestamp có múi giờ (ISO-8601 UTC trên SQLite, `TIMESTAMPTZ` trên PostgreSQL); UI hiển thị theo múi giờ trình duyệt; seed dùng giờ địa phương của server.
- **Jira workflow** cố định: `To Do → In Progress/Blocked/Done`; `In Progress → In Review/Blocked/To Do/Done`; `In Review → Done/In Progress/Blocked`; `Blocked → In Progress/To Do`; `Done → In Progress/To Do`.
- **ServiceNow SLA** tính theo giờ: P1 = 4h, P2 = 8h, P3 = 24h, P4 = 72h kể từ lúc tạo (tính lại khi đổi priority).
- **MCP** là stateless Streamable HTTP: chỉ hỗ trợ `POST /api/mcp` (JSON hoặc batch JSON-RPC 2.0, bắt buộc Bearer key); `GET /api/mcp` trả `405` (không mở SSE stream). Hỗ trợ protocol version `2025-06-18`, `2025-03-26`, `2024-11-05`.

## 12. Kiểm thử

- `npm run typecheck` — TypeScript strict pass.
- `npm run smoke` — **215 checks**, chạy pass trên **cả hai backend**: **SQLite (mặc định, không cần cấu hình)** và **PostgreSQL** (`DATABASE_URL=postgresql://…`). Bộ kiểm tra bao gồm: xác thực & phân quyền (401/403, cookie, X-API-Key, key revoked/expired, lọc tools theo scope, default actor = key owner), giao thức MCP (initialize, ping, tools/list, tools/call, batch, lỗi JSON-RPC), toàn bộ luồng mutation của 13 nhóm tool, quản lý API key (tạo → dùng → thu hồi), 23 REST endpoint, 13 UI route, stdio bridge (có và không có key).
- **SQLite mặc định:** seed + `npm run smoke` 215/215 + kiểm thử UI Chrome headless 51/51 (không lỗi console) trên file `~/.mock-mcp/mock-mcp.db`; các truy vấn đặc thù dialect (lọc label `json_each`, `tenureYears`, excerpt/snippet, `itsm_summary.avgResolutionHours`) đã kiểm tra thủ công.
- **PostgreSQL (regression):** `DATABASE_URL=postgresql://… npm run db:reset && npm run smoke` — 215/215 pass, xác nhận không hồi quy.
- **Đóng gói PyPI:** `npm run package:py` tạo `mock_mcp-1.1.1-py3-none-any.whl` + sdist, `twine check` PASSED; cài wheel trong venv Python 3.10 sạch và kiểm thử end-to-end: `mock-mcp doctor`; `mock-mcp serve` (không đặt `DATABASE_URL`) tự tạo SQLite `~/.mock-mcp/mock-mcp.db` + seed + phục vụ UI/MCP (401 khi thiếu key, 119 tool với key Full access, 60 tool với key Read-only); `mock-mcp serve --database-url postgresql://…` tự tạo database + seed + phục vụ; `mock-mcp stdio-bridge` (có key → initialize + tools/list; không key → JSON-RPC `-32001`); `mock-mcp seed --yes` reset dữ liệu cho cả hai dialect.
- Kiểm tra UI bằng Chrome headless (51 tương tác thực): màn hình đăng nhập + demo key, dashboard, mail reply/compose, Jira drawer/board, SharePoint preview/versions/sharing, Calendar RSVP, Slack, Confluence, các drawer ServiceNow/Workday/Salesforce/Okta, MCP playground, trang API Keys (tạo key, hiện raw key một lần, thu hồi), sign out, đăng nhập bằng key read-only và bị chặn quản lý key — không có lỗi console.

## 13. Git & repository

- **Remote:** `git@github.com:harrytech88/mock-mcp.git` (nhánh chính `main`)
- **Clone & chạy:**

```bash
git clone git@github.com:harrytech88/mock-mcp.git
cd mock-mcp
cp .env.example .env    # tùy chọn: bỏ trống DATABASE_URL = SQLite mặc định (~/.mock-mcp/mock-mcp.db)
npm install
npm run db:reset
npm run build && npm start   # http://localhost:3050
```

- **Không commit:** `.env` (chỉ commit `.env.example`), `node_modules/`, `.next/`, `*.tsbuildinfo`, `next-env.d.ts`, `python/dist/`, bundle `python/src/mock_mcp_suite/_app/` (sinh lúc build).
- **Quy trình gợi ý:** tạo nhánh `feat/<ten-tinh-nang>` → commit → mở pull request vào `main`; trước khi merge chạy `npm run typecheck && npm run build && npm run smoke`.
- **Phát hành PyPI:** cập nhật version đồng bộ ở 4 nơi (`package.json`, `python/pyproject.toml`, `python/src/mock_mcp_suite/__init__.py` & `cli.py` → `__version__`, `SERVER_VERSION` trong `src/lib/mcp/registry.ts`) → commit → `git tag vX.Y.Z && git push origin vX.Y.Z` → workflow `Publish to PyPI` tự build, test và publish.
