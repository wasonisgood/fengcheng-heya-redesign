'use strict';
/**
 * Firebase Functions 入口。
 *   - api：HTTP 函式，承載全部 /api/v1 路由，由 Hosting 的 rewrite（/api/**）轉發。
 *   - onMailQueued：寄信佇列的觸發器（mail_outbox 新增時寄送）。
 *   - onStaffConsultation / onStaffAppointment / onStaffOrder / onStaffContact：
 *     後台事件的推播提醒。
 * 區域：asia-east1（台灣彰化）。
 */
const { onRequest } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { defineSecret, defineString } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { createApp } = require('./src/app');
const { FirestoreDb } = require('./src/db');
const { seedDatabase } = require('./src/seed');
const { createNotifier, deliverMail } = require('./src/notify');
const { createMailTransport, createPushTransport } = require('./src/transports');

initializeApp();

const REGION = 'asia-east1';
const ADMIN_TOKENS = defineSecret('ADMIN_TOKENS');
const VAPID_PRIVATE_KEY = defineSecret('VAPID_PRIVATE_KEY');
const SMTP_USER = defineSecret('SMTP_USER');
const SMTP_PASS = defineSecret('SMTP_PASS');
const MAIL_FROM = defineSecret('MAIL_FROM');
const NOTIFY_EMAIL_TO = defineSecret('NOTIFY_EMAIL_TO');
const APP_ENV = defineString('APP_ENV', { default: 'production' });
const CORS_ORIGIN = defineString('CORS_ORIGIN', { default: 'https://fengcheng-heya-2026.web.app' });
const SITE_URL = defineString('SITE_URL', { default: 'https://fengcheng-heya-2026.web.app' });
const SMTP_HOST = defineString('SMTP_HOST', { default: '' });
const SMTP_PORT = defineString('SMTP_PORT', { default: '587' });
const VAPID_PUBLIC_KEY = defineString('VAPID_PUBLIC_KEY', { default: '' });

const secretValue = (s) => {
  try { return s.value(); } catch (e) { return ''; }
};

function buildNotifier(db) {
  const mail = createMailTransport({
    host: SMTP_HOST.value(),
    port: SMTP_PORT.value(),
    user: secretValue(SMTP_USER),
    pass: secretValue(SMTP_PASS),
    from: secretValue(MAIL_FROM),
  });
  const push = createPushTransport({
    publicKey: VAPID_PUBLIC_KEY.value(),
    privateKey: secretValue(VAPID_PRIVATE_KEY),
    subject: 'mailto:noreply@fengcheng-heya-2026.web.app',
  });
  const adminEmail = secretValue(NOTIFY_EMAIL_TO);
  return {
    notifier: createNotifier({ db, mail, push, adminEmail: adminEmail === 'disabled' ? '' : adminEmail, siteUrl: SITE_URL.value() }),
    mail,
  };
}

let appPromise = null;

/** 每個實例只初始化一次：設定 Firestore、匯入種子資料、建立 Express。 */
function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const fs = getFirestore();
      fs.settings({ ignoreUndefinedProperties: true });
      const db = new FirestoreDb(fs);
      await seedDatabase(db);
      const { notifier } = buildNotifier(db);
      return createApp({
        db,
        adminTokens: ADMIN_TOKENS.value(),
        corsOrigin: CORS_ORIGIN.value(),
        appEnv: APP_ENV.value(),
        notifier,
        // 後台帳號登入：驗證 Firebase ID Token 的簽章與有效期（含撤銷檢查）
        verifyIdToken: (token) => getAuth().verifyIdToken(token, true),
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
    region: REGION,
    secrets: [ADMIN_TOKENS, VAPID_PRIVATE_KEY, SMTP_USER, SMTP_PASS, MAIL_FROM, NOTIFY_EMAIL_TO],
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

/** 寄信佇列：新增一筆即寄送（失敗會記錄狀態，不自動重試以免重複寄送）。 */
exports.onMailQueued = onDocumentCreated(
  {
    document: 'mail_outbox/{id}',
    region: REGION,
    secrets: [SMTP_USER, SMTP_PASS, MAIL_FROM],
    retry: false,
  },
  async (event) => {
    const db = new FirestoreDb(getFirestore());
    const { mail } = buildNotifier(db);
    await deliverMail(db, event.params.id, event.data.data(), mail);
  },
);

/** 後台提醒：四種事件共用同一個推播邏輯。 */
function staffTrigger(kind, document) {
  return onDocumentCreated(
    { document, region: REGION, secrets: [VAPID_PRIVATE_KEY], retry: false },
    async (event) => {
      const db = new FirestoreDb(getFirestore());
      const { notifier } = buildNotifier(db);
      await notifier.notifyStaffEvent(kind, { id: event.params.id, ...event.data.data() });
    },
  );
}

exports.onStaffConsultation = staffTrigger('consultations', 'consultations/{id}');
exports.onStaffAppointment = staffTrigger('appointments', 'appointments/{id}');
exports.onStaffOrder = staffTrigger('orders', 'orders/{id}');
exports.onStaffContact = staffTrigger('contacts', 'contacts/{id}');
