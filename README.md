# 風城部屋改版示範（手機優先）

[![GitHub Pages](https://img.shields.io/badge/demo-GitHub%20Pages-3d2c8d)](https://wasonisgood.github.io/fengcheng-heya-redesign/)

這是一個**改版示範專案**，以原站首頁為 demo 資料來源，展示手機優先的設計、新功能與對應的前後台 API。

- 展示網址：<https://wasonisgood.github.io/fengcheng-heya-redesign/>（純展示，使用 Maeve 示範資料層，寫入內容只保存在瀏覽器）
- 原站：<https://www.gisneyland.org/>（首頁快照擷取日 2026-12-15）
- **本專案與原單位沒有隸屬或官方關係**，所有新功能的活動、地點、商品與時段皆為虛構示範。

## 文件

| 文件 | 內容 |
|---|---|
| [docs/DESIGN.md](docs/DESIGN.md) | 現況盤點、問題診斷、設計原則、資訊架構、手機線框、視覺系統、新功能、舊功能遷移、後台設計、隱私與安全、路線圖 |
| [docs/API.md](docs/API.md) | 前台與後台 API 規格、錯誤格式、角色權限、範例 |

## 專案結構

```
.
├─ index.html              前台入口（手機優先的 SPA，hash 路由）
├─ admin.html              部屋工作台（後台）：依身分顯示不同頁面
├─ css/styles.css          視覺語言 v6「六樓的招牌」：token 與元件樣式（深色、高對比、字級可調）
├─ js/
│  ├─ config.js            資料來源切換：apiMode = "mock" | "remote"
│  ├─ maeve-mock.js        Maeve 示範資料層（與後端相同的介面，純前端運作）
│  ├─ api.js               遠端 API 客戶端（同一組方法名稱）
│  ├─ app.js               前台頁面、路由、表單、購物車
│  ├─ prep-i18n.js         篩檢前問卷的 9 種語言字串（由 tools/ 產生，勿手改）
│  ├─ admin.js             工作台頁面
│  ├─ office-store.js      工作台示範資料：出勤、日誌、任務、篩檢、試劑、外展、報表
│  └─ chat-faq.js          小幫手問答（前台與工作台共用）
├─ data/demo/
│  ├─ homepage.json        原站首頁快照（導覽、焦點、公告、新聞稿、活動報導、專線、頁尾）
│  └─ features.json        新功能的虛構示範資料（活動、時段、外展、商品、團體、衛教）
├─ server/                 後端 API（Express，JSON 檔儲存，示範用）
│  ├─ src/app.js           應用程式組裝與 CORS 設定
│  ├─ src/routes/public.js 前台 API
│  ├─ src/routes/admin.js  後台 API（角色權限、狀態機、稽核）
│  ├─ src/schema.js        欄位驗證與集合定義（含身分證字號偵測）
│  ├─ src/seed.js          首次啟動時匯入 data/demo
│  └─ test/api.test.js     API 測試（node:test）
├─ docs/                   設計與 API 文件
├─ tools/build-prep-i18n.cjs  從 GisneyLand 正式站的 _data/i18n.json 產生 js/prep-i18n.js
├─ .claude/skills/frontend-design/  前端設計 skill（Claude Code 會自動載入）
├─ manifest.webmanifest    PWA 設定
└─ sw.js                   應用殼層離線快取（不快取 API）
```

## 前端設計 skill

`.claude/skills/frontend-design/` 是 Anthropic 官方的 frontend-design skill。在這個專案裡用 Claude Code 做介面設計或改版時，它會自動被載入，引導 AI 先訂設計計畫、避開樣板化的視覺，再動手寫程式。

## 更新問卷翻譯

問卷題目與翻譯沿用 GisneyLand 正式站（`gisneyland/gisneyland.github.io`）。正式站更新翻譯後：

```bash
node tools/build-prep-i18n.cjs ../gisneyland.github.io/_data/i18n.json
```

## 本機執行

### 1. 純展示（不需後端）

前端是純靜態檔案，任何靜態伺服器都可以。`js/config.js` 預設 `apiMode: "mock"`。

```powershell
# 在專案根目錄執行（任一即可）
python -m http.server 5173
# 或
npx --yes serve -l 5173
```

開啟 <http://localhost:5173/>。直接以 `file://` 開啟時，示範資料的 `fetch` 會失敗，請使用靜態伺服器。

### 2. 連接後端 API

```powershell
cd server
npm install
$env:ADMIN_TOKENS = "dev-admin-token:admin,dev-editor-token:editor,dev-counselor-token:counselor"
$env:CORS_ORIGIN = "http://localhost:5173"
npm start
```

後端預設在 <http://localhost:8787/api/v1>，資料檔為 `server/data/db.json`（已列入 `.gitignore`）。

然後把 `js/config.js` 的 `apiMode` 改為 `"remote"`，並確認 `apiBase`。

後台入口：`admin.html`（部屋工作台）。mock 模式不需權杖，用側欄的「目前身分」切換管理者、員工、外展志工；remote 模式請輸入 `ADMIN_TOKENS` 中的權杖。

工作台的出勤、日誌、任務、篩檢登錄、試劑、外展、報表與小幫手目前只在瀏覽器裡運作（`js/office-store.js`，存在 localStorage），`server/` 還沒有對應的 API。正式上線前要把這些搬到後端，並由後端決定登入身分與權限。

### 3. 測試

```powershell
cd server
npm test
```

## 部署

### 前端（GitHub Pages）

Pages 直接由 `main` 分支根目錄提供，不需要建置步驟。前端完全是靜態檔案，不含任何後端秘密。

### 後端

後端需要一個能執行 Node.js 的主機（例如 Render、Railway、Fly.io 或單位自有主機）。

- 設定環境變數：`ADMIN_TOKENS`（請使用長亂數，不要使用示範值）、`CORS_ORIGIN`（前端網域）、`NODE_ENV=production`（會隱藏電子報確認 token）、`PORT`、`DB_FILE`（需要持久化磁碟）。
- 正式上線前請閱讀 [docs/DESIGN.md](docs/DESIGN.md) 第 11 節的「已知限制」。

## 內容與授權注意事項

- 首頁內容為標題、連結與公開專線的摘要，**未抄錄文章內文**；焦點圖片未熱連原站。
- 頁首未使用原站標誌與官方名稱，標示為「改版示範」。
- 導覽名稱為依網址推論（`inferred: true`），請以原站實際選單為準。
- 本專案的新功能內容（篩檢時段、外展地點、商品、團體、衛教）全部為虛構，不代表真實服務。
- 上線前需取得原單位同意，並由其提供正式的隱私權、資訊安全與著作權條文。

## 授權

示範程式碼的授權尚未指定。原站內容的著作權屬於原單位。
