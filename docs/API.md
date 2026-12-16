# API 規格

基礎路徑：`/api/v1`（前台公開）與 `/api/v1/admin`（後台，需權杖）。資料格式皆為 JSON，時間為 ISO 8601（台灣時間 +08:00）。

## 共通規則

| 項目 | 規則 |
|---|---|
| 錯誤格式 | `{ "error": "<代碼>", "message": "<中文說明>", "errors"?: [{ "field", "message" }] }` |
| 驗證失敗 | `400 invalid_argument` |
| 找不到 | `404 not_found` |
| 名額或庫存不足、狀態不允許 | `409`（`slot_full`、`out_of_stock`、`event_started`、`invalid_state`、`use_public_flow`、`soft_delete_only`） |
| 未授權 | `401 unauthorized`（後台） |
| 角色不足 | `403 forbidden`（後台） |
| 限流 | `429 rate_limited`（寫入端點每 IP 每分鐘 30 次） |
| 後台權杖 | `Authorization: Bearer <token>`；由環境變數 `ADMIN_TOKENS="token:role,..."` 設定 |
| CORS | 由環境變數 `CORS_ORIGIN` 設定，預設 `*`；正式環境請設為前端網域 |
| 隱私 | 公開回應不含聯絡方式與暱稱；拒絕含身分證字號格式的輸入 |

---

## 公開 API（前台）

### 站台與首頁

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/site` | 站台名稱、導覽、頁尾、專線、示範來源 |
| GET | `/home` | 焦點、最新消息（最多 5 則）、近期活動（最多 3 則）、專線 |

### 文章

| 方法 | 路徑 | 查詢參數 | 說明 |
|---|---|---|---|
| GET | `/posts` | `type`（announcement / press / report / column）、`q`、`page`、`limit`（≤100） | 只回傳已發布文章 |
| GET | `/posts/:id` | — | 單篇文章 |

```json
{ "items": [{ "id": "ann-477", "type": "announcement", "title": "[部屋篩檢時間資訊](12/1更新)", "status": "published", "source_href": "/info/announcement/detail/?id=477" }], "total": 10, "page": 1, "limit": 20 }
```

### 活動

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/events?category=&from=&to=` | 已發布活動，依開始時間排序 |
| GET | `/events/:id` | 活動詳情 |
| POST | `/events/:id/rsvp` | 報名。名額已滿時 `status` 為 `waitlist`，不增加 `rsvp_count` |

```http
POST /api/v1/events/evt-1201/rsvp
{ "alias": "小綠", "contact": "0912345678" }
→ 201 { "rsvp_id": "…", "status": "confirmed" }
```

### 篩檢預約（匿名代碼）

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/testing/locations` | 啟用中的地點 |
| GET | `/testing/slots?location_id=&date=YYYY-MM-DD` | 未來時段，附 `available` |
| POST | `/testing/appointments` | 建立預約，回傳代碼 |
| GET | `/testing/appointments/:code` | 查詢（不含聯絡方式與暱稱） |
| POST | `/testing/appointments/:code/cancel` | 取消並釋放名額 |

```http
POST /api/v1/testing/appointments
{ "slot_id": "slot-2", "alias": "小綠", "contact": "", "consent_reminder": false, "note": "" }
→ 201 { "code": "A-HK4Y26", "status": "booked", "starts_at": "2026-12-21T14:00:00+08:00",
        "location": { "id": "loc-hc", "name": "新竹市站（示範）", "address": "…" } }
```

> 已知限制：代碼放在 URL 路徑中，可能出現在伺服器存取紀錄。建議正式版改為 `POST /testing/appointments/lookup`，代碼放在請求內文。

### 外展、諮詢、商店、團體、資源

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/outreach?month=YYYY-MM` | 外展地點與日期 |
| POST | `/consultations` | 匿名諮詢，回傳單號（`C-XXXXXX`） |
| GET | `/consultations/:ticket` | 查進度與公開回覆（不含聯絡方式） |
| GET | `/products` | 上架中商品 |
| POST | `/orders` | 下單，扣庫存，回傳訂單編號與金額 |
| GET | `/groups` | 互助團體 |
| POST | `/groups/:id/signup` | 報名團體；額滿進入候補 |
| GET | `/resources?tag=&q=` | 已發布衛教資源 |
| GET | `/resources/:id` | 資源詳情 |
| GET | `/links` | 友善連結 |

```http
POST /api/v1/consultations
{ "topic": "testing", "message": "想問匿名篩檢的流程", "contact": "" }
→ 201 { "ticket": "C-7KQ2MX", "status": "new" }
```

```http
POST /api/v1/orders
{ "items": [{ "product_id": "prd-1", "qty": 2 }], "contact": "0912345678", "pickup": "pickup", "note": "" }
→ 201 { "order_no": "O-…", "total": 300, "status": "pending", "items": [...] }

訂單欄位：`items`（必填）、`contact`（手機，必填）、`name`（稱謂）、`pickup`（`pickup` 現場取貨／`delivery` 郵寄或超商店到店）、`address`（郵寄時必填）、`payment`（`cash` 現金／`online` 線上支付／`transfer` 轉帳）、`transfer_last5`（轉帳時必填，5 位數字）、`note`。示範版本不會收款。
```

### 電子報與聯絡

| 方法 | 路徑 | 說明 |
|---|---|---|
| POST | `/subscriptions` | 雙重確認：先建立 `pending`。非正式環境回應附 `confirm_token_demo`；正式環境必須寄信 |
| POST | `/subscriptions/confirm` | 請求內文 `{ "token": "…" }`，確認後為 `confirmed` |
| POST | `/contact` | 聯絡表單（稱呼與 Email 選填） |

---

## 後台 API（`/api/v1/admin`）

所有端點需要 `Authorization: Bearer <token>`。角色權限：

| 集合 | admin | editor | counselor |
|---|:---:|:---:|:---:|
| posts、events、testing_locations、testing_slots、products、groups、resources、links、outreach、rsvps | ✔ | ✔ | — |
| orders | ✔ | ✔ | — |
| appointments、consultations、group_signups、contacts | ✔ | — | ✔ |
| subscribers | ✔ | — | — |
| audit、`/stats`（所有角色可讀） | ✔ | — | — |

### 通用端點

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/admin/me` | 回傳目前角色 |
| GET | `/admin/stats` | 統計（諮詢、預約、訂單、電子報、近期活動、新進聯絡） |
| GET | `/admin/audit?limit=` | 稽核紀錄（僅 admin） |
| GET | `/admin/:collection?status=&q=&page=&limit=` | 列表（依建立時間新到舊） |
| GET | `/admin/:collection/:id` | 單筆 |
| POST | `/admin/:collection` | 建立（`appointments`、`orders` 不可由後台直接建立，需走前台流程） |
| PATCH | `/admin/:collection/:id` | 部分更新。計數與狀態欄位不可直接改寫（見下） |
| DELETE | `/admin/:collection/:id` | 刪除（`appointments`、`consultations` 不可刪除） |

**PATCH 不可改寫的欄位**：`testing_slots.booked`、`events.rsvp_count`、`groups.signup_count`、`appointments.status / code / slot_id`、`orders.status / items / total / order_no`、`consultations.replies / ticket`。這些欄位只能透過專用端點變更，以維持名額與庫存一致。

### 專用端點（有業務規則）

| 方法 | 路徑 | 請求內文 | 規則 |
|---|---|---|---|
| POST | `/admin/consultations/:id/reply` | `{ "body": "…" }` | 新增公開回覆，狀態改為 `replied` |
| POST | `/admin/appointments/:id/status` | `{ "status": "completed" \| "no_show" \| "cancelled" \| "booked" }` | 由 `booked` 改為 `cancelled` 時釋放名額 |
| POST | `/admin/orders/:id/status` | `{ "status": "pending" \| "paid" \| "shipped" \| "cancelled" }` | 改為 `cancelled` 時回補庫存 |
| POST | `/admin/posts/:id/publish` | — | 狀態改為 `published` 並記錄發布時間 |

### 範例

```http
PATCH /api/v1/admin/products/prd-1
Authorization: Bearer <editor-token>
{ "stock": 40 }
→ 200 { "id": "prd-1", "stock": 40, … }

PATCH /api/v1/admin/appointments/<id>
Authorization: Bearer <counselor-token>
{ "status": "cancelled" }
→ 200（status 不變；請改用 /admin/appointments/<id>/status）
```

---

## 資料集合（欄位摘要）

完整驗證規則見 `server/src/schema.js` 的 `RULES`。

| 集合 | 必填欄位 | 系統欄位 |
|---|---|---|
| posts | type、title | published_at |
| events | title、starts_at | rsvp_count |
| rsvps | event_id、alias | status |
| testing_locations | name | — |
| testing_slots | location_id、starts_at、capacity | booked |
| appointments | slot_id | code、status |
| consultations | topic、message | ticket、replies、status |
| products | name、price | stock |
| orders | items、contact | order_no、total、status |
| groups | name | signup_count |
| group_signups | group_id、alias | status |
| resources | title | reading_minutes（預設 3） |
| links | name | — |
| outreach | month、region、location | — |
| subscribers | email | status、token |
| contacts | message | status |
| audit | — | actor、role、action、collection、record_id、at（系統寫入） |

## 測試

```powershell
cd server
npm install
node --test test/api.test.js
```

涵蓋：首頁資料、草稿不公開、預約名額與取消釋放、身分證字號拒絕、諮詢單號與回覆、商店庫存與回補、活動候補、雙重確認、角色權限（401／403）、不可繞過狀態機、稽核紀錄不含權杖、CORS。
