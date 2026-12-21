/* 前端設定。
 *
 * apiMode:
 *   "mock"   → 使用 Maeve 示範資料層（js/maeve-mock.js），讀取 data/demo/*.json，
 *              寫入的內容只保存在瀏覽器 localStorage。適合純展示、不需要後端。
 *   "remote" → 呼叫 apiBase 指定的後端（Firebase Functions，同網域 /api/v1）。
 *
 * GitHub Pages（*.github.io）沒有後端，會自動使用 "mock" 模式。
 * vapidPublicKey 是 Web Push 的公開金鑰（非機密，可公開）。
 */
const onGithubPages = /\.github\.io$/i.test(location.hostname);

window.APP_CONFIG = {
  apiMode: onGithubPages ? "mock" : "remote",
  apiBase: "/api/v1",
  vapidPublicKey: "BAWe1lCaGgTR8V65mu9U0RJQH70Ji6K_DIG_tL36jXJmfTl8_PYktO13Z8CHhsMqRo_-9dEasxQDd2IfbQ9FE1c",
  siteName: "風城部屋",
  // 快速離開：點擊後導向的中性網站（使用者可能在不安全的環境中使用本站）
  quickExitUrl: "https://www.google.com/"
};
