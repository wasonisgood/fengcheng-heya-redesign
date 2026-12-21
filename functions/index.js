'use strict';
/**
 * Firebase Functions 入口。單一 HTTP 函式 `api` 承載全部 /api/v1 路由，
 * 由 Hosting 的 rewrite（/api/**）轉發。區域：asia-east1（台灣彰化）。
 */
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret, defineString } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { createApp } = require('./src/app');
const { FirestoreDb } = require('./src/db');
const { seedDatabase } = require('./src/seed');

initializeApp();

const ADMIN_TOKENS = defineSecret('ADMIN_TOKENS');
const APP_ENV = defineString('APP_ENV', { default: 'production' });
const CORS_ORIGIN = defineString('CORS_ORIGIN', { default: 'https://fengcheng-heya-2026.web.app' });

let appPromise = null;

/** 每個實例只初始化一次：設定 Firestore、匯入種子資料、建立 Express。 */
function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const fs = getFirestore();
      fs.settings({ ignoreUndefinedProperties: true });
      const db = new FirestoreDb(fs);
      await seedDatabase(db);
      return createApp({
        db,
        adminTokens: ADMIN_TOKENS.value(),
        corsOrigin: CORS_ORIGIN.value(),
        appEnv: APP_ENV.value(),
      });
    })().catch((err) => {
      appPromise = null; // 失敗時下次請求重新初始化
      throw err;
    });
  }
  return appPromise;
}

exports.api = onRequest(
  {
    region: 'asia-east1',
    secrets: [ADMIN_TOKENS],
    memory: '256MiB',
    timeoutSeconds: 30,
    maxInstances: 10,
    invoker: 'public',
  },
  async (req, res) => {
    try {
      const app = await getApp();
      return app(req, res);
    } catch (err) {
      console.error('api init failed', err);
      return res.status(500).json({ error: 'internal_error', message: '伺服器發生錯誤' });
    }
  },
);
