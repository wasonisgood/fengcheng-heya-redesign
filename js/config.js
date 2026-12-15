/* 前端設定。部署到 GitHub Pages 後，只要改這裡就能切換資料來源。
 *
 * apiMode:
 *   "mock"   → 使用 Maeve 示範資料層（js/maeve-mock.js），讀取 data/demo/*.json，
 *              寫入的內容只保存在瀏覽器 localStorage。適合純展示、不需要後端。
 *   "remote" → 呼叫 apiBase 指定的後端（server/ 專案）。
 */
window.APP_CONFIG = {
  apiMode: "mock",
  apiBase: "http://localhost:8787/api/v1",
  siteName: "風城部屋（改版示範）",
  // 快速離開：點擊後導向的中性網站（使用者可能在不安全的環境中使用本站）
  quickExitUrl: "https://www.google.com/"
};
