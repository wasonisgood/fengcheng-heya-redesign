'use strict';
const express = require('express');
const { Store } = require('./store');
const { seedDatabase } = require('./seed');
const { createPublicRouter } = require('./routes/public');
const { createAdminRouter } = require('./routes/admin');
const { parseTokens, errorHandler, notFound } = require('./middleware');

/**
 * 建立 Express 應用程式。
 * @param {object} opts
 * @param {string} [opts.dbFile]      JSON 資料檔路徑；未提供則為純記憶體（測試用）
 * @param {string} [opts.adminTokens] "token:role,..." 字串，預設讀取環境變數 ADMIN_TOKENS
 * @param {string} [opts.corsOrigin]  允許的前端來源，預設讀取 CORS_ORIGIN（未設定則 *）
 */
function createApp(opts = {}) {
  const store = new Store(opts.dbFile || null);
  seedDatabase(store);

  const tokens = parseTokens(opts.adminTokens !== undefined ? opts.adminTokens : process.env.ADMIN_TOKENS);
  const corsOrigin = opts.corsOrigin || process.env.CORS_ORIGIN || '*';

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // CORS：前端 (GitHub Pages) 與 API 網域不同，需允許跨來源
  app.use((req, res, next) => {
    res.set('Access-Control-Allow-Origin', corsOrigin);
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    if (req.method === 'OPTIONS') return res.status(204).end();
    return next();
  });

  app.get('/healthz', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));
  app.use('/api/v1', createPublicRouter({ store }));
  app.use('/api/v1/admin', createAdminRouter({ store, tokens }));

  // 注意：刻意不提供靜態檔案服務。前端由 GitHub Pages 獨立提供，
  // 若把專案根目錄設為靜態根，會連同 server/data/db.json（個資）一起公開。
  app.use(notFound);
  app.use(errorHandler);
  app.locals.store = store;
  return app;
}

module.exports = { createApp };
