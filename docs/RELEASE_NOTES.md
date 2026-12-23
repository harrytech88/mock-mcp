# Release Notes — Acme Enterprise Mock Suite

| | |
|---|---|
| **Phiên bản mới nhất** | **1.1.1** — SQLite trở thành database mặc định (vẫn hỗ trợ PostgreSQL) (phát hành 2026-12-23) |
| **Phiên bản trước** | 1.1.0 — xác thực Bearer API key · 1.0.0 — bản phát hành đầu tiên |
| **Nền tảng** | Next.js 16.5 (App Router) · React 19 · TypeScript · Node.js ≥ 22.13 (SQLite mặc định) / ≥ 20 (PostgreSQL) |
| **Lưu trữ** | **SQLite mặc định** (`~/.mock-mcp/mock-mcp.db`, `node:sqlite`) · **PostgreSQL tùy chọn** (`DATABASE_URL=postgresql://…`) |
| **Cổng mặc định** | `3050` (UI + REST API + MCP endpoint) |
| **Phân phối** | Mã nguồn (git) + package PyPI **`mock-mcp`** (`pip install mock-mcp && mock-mcp serve`) — xem mục 8 bên dưới |
| **Tài liệu MCP** | [`docs/MCP_USAGE.md`](MCP_USAGE.md) |
| **Tổng quan dự án** | [`README.md`](../README.md) |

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
