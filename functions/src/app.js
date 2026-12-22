'use strict';
const express = require('express');
const { createPublicRouter } = require('./routes/public');
const { createAdminRouter } = require('./routes/admin');
const { parseTokens, errorHandler, notFound } = require('./middleware');

/**
 * 建立 Express 應用程式（與 Firebase Functions 或測試共用）。
 * @param {object} opts
 * @param {object} opts.db            FirestoreDb 或 MemoryDb
 * @param {string} opts.adminTokens   "token:role,..." 字串（來自 Secret ADMIN_TOKENS）
 * @param {string} [opts.corsOrigin]  允許的前端來源，預設 *
 * @param {string} [opts.appEnv]      "production" 時不回傳測試用確認碼
 */
function createApp({ db, adminTokens = '', corsOrigin = '*', appEnv = 'production', rateMax = 30, notifier, verifyIdToken }) {
  const tokens = parseTokens(adminTokens);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '64kb', strict: true }));

  app.use((req, res, next) => {
    res.set('Access-Control-Allow-Origin', corsOrigin);
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(204).end();
    return next();
  });

  app.get('/healthz', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));
  app.use('/api/v1', createPublicRouter({ db, env: { APP_ENV: appEnv }, rateMax, notifier }));
  app.use('/api/v1/admin', createAdminRouter({ db, tokens, notifier, verifyIdToken }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
