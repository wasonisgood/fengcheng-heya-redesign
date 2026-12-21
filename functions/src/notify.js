'use strict';
/**
 * 通知核心：兩類通知。
 *   1. 寄信（mail_outbox 佇列）：電子報確認、聯絡表單通知管理者。
 *   2. 推播（Web Push，push_subscriptions）：前台公告給訂閱者；
 *      後台（staff）在新諮詢、新預約、新訂單、新聯絡時收到提醒。
 *
 * 設計重點：
 *   - API 只「排入佇列」，實際寄送與推播由 Firestore 觸發的 Functions 處理，失敗不影響使用者的請求。
 *   - 推播與信件內容不含個資（姓名、訊息內容、聯絡方式），只帶代碼與類別，點進後台再看詳情。
 *   - 傳輸層（SMTP / VAPID）以注入方式提供，測試可替換成假的實作。
 */
const { HttpError } = require('./db');
const { sha256 } = require('./middleware');

const B64URL = /^[A-Za-z0-9_-]+$/;

/** 驗證瀏覽器送來的 PushSubscription：endpoint 必須是 https，金鑰必須是 base64url。 */
function validatePushSubscription(body) {
  const sub = body && typeof body === 'object' ? body.subscription : null;
  const endpoint = sub && typeof sub.endpoint === 'string' ? sub.endpoint.trim() : '';
  const keys = (sub && sub.keys) || {};
  if (!endpoint || endpoint.length > 500 || !endpoint.startsWith('https://')) {
    throw new HttpError(400, 'invalid_argument', '推播訂閱資料格式不正確', [{ field: 'endpoint', message: 'https 網址' }]);
  }
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh : '';
  const auth = typeof keys.auth === 'string' ? keys.auth : '';
  if (p256dh.length < 60 || p256dh.length > 120 || !B64URL.test(p256dh)
    || auth.length < 16 || auth.length > 60 || !B64URL.test(auth)) {
    throw new HttpError(400, 'invalid_argument', '推播訂閱金鑰格式不正確', [{ field: 'keys', message: 'base64url' }]);
  }
  return { endpoint, keys: { p256dh, auth } };
}

/** 推播文件 ID = 「受眾 + 端點」的雜湊，同一裝置同一受眾只會有一筆。 */
const pushDocId = (audience, endpoint) => sha256(`${audience}|${endpoint}`).slice(0, 40);

/** 後台事件 → 推播內容（不含個資） */
function staffPayloadFor(kind, data) {
  switch (kind) {
    case 'consultations':
      return { title: '新諮詢', body: `單號 ${data.ticket || data.id}，主題：${data.topic || '—'}`, url: '/admin.html' };
    case 'appointments':
      return { title: '新篩檢預約', body: `代碼 ${data.code || data.id}`, url: '/admin.html' };
    case 'orders':
      return { title: '新訂單', body: `訂單 ${data.order_no || data.id}，金額 NT$ ${data.total ?? 0}`, url: '/admin.html' };
    case 'contacts':
      return { title: '新聯絡表單', body: '有一則新的聯絡訊息，請至後台查看', url: '/admin.html' };
    default:
      return null;
  }
}

function createNotifier({ db, mail = null, push = null, adminEmail = '', siteUrl = '' }) {
  const notifier = {
    siteUrl,

    /** 排入寄信佇列（立即回傳，不等待寄送） */
    async enqueueMail(to, subject, text) {
      if (!to) return null;
      return db.insert('mail_outbox', { to, subject, text, status: 'queued', attempts: 0 });
    },

    /** 通知管理者信箱（未設定則略過） */
    async notifyAdmins(subject, text) {
      if (!adminEmail) return null;
      return notifier.enqueueMail(adminEmail, subject, text);
    },

    /** 對某受眾發送推播；失效端點（404/410）會自動移除 */
    async pushTo(audience, payload) {
      const subs = await db.where('push_subscriptions', 'audience', audience);
      const result = { total: subs.length, sent: 0, removed: 0, failed: 0, skipped: false };
      if (!push) {
        result.skipped = true;
        return result;
      }
      const body = JSON.stringify(payload);
      for (const s of subs) {
        try {
          // eslint-disable-next-line no-await-in-loop
          await push.send({ endpoint: s.endpoint, keys: s.keys }, body);
          result.sent += 1;
        } catch (err) {
          const status = err && err.statusCode;
          if (status === 404 || status === 410) {
            // eslint-disable-next-line no-await-in-loop
            await db.remove('push_subscriptions', s.id);
            result.removed += 1;
          } else {
            result.failed += 1;
          }
        }
      }
      return result;
    },

    /** 後台事件提醒（由 Firestore 觸發器呼叫） */
    async notifyStaffEvent(kind, data) {
      const payload = staffPayloadFor(kind, data);
      if (!payload) return null;
      return notifier.pushTo('staff', payload);
    },
  };
  return notifier;
}

/**
 * 寄送佇列中的一封信（由 Firestore 觸發器呼叫）。
 * 寄送失敗只記錄錯誤代碼（不記錄信件內容或收件人）。
 */
async function deliverMail(db, id, data, mail) {
  if (!mail) {
    return db.update('mail_outbox', id, { status: 'skipped', reason: 'smtp_not_configured' });
  }
  try {
    await mail.send({ to: data.to, subject: data.subject, text: data.text });
    return db.update('mail_outbox', id, { status: 'sent', sent_at: new Date().toISOString(), attempts: (data.attempts || 0) + 1 });
  } catch (err) {
    return db.update('mail_outbox', id, {
      status: 'failed',
      attempts: (data.attempts || 0) + 1,
      error: String((err && (err.code || err.responseCode)) || 'send_error').slice(0, 40),
    });
  }
}

module.exports = { createNotifier, deliverMail, validatePushSubscription, pushDocId, staffPayloadFor };
