'use strict';
const crypto = require('crypto');
const { HttpError } = require('./db');
const { resolveStaff } = require('./auth');

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** 解析 ADMIN_TOKENS="token1:admin,token2:editor"。權杖只以雜湊形式保存在記憶體中。 */
function parseTokens(raw) {
  const map = new Map();
  (raw || '').split(',').map((s) => s.trim()).filter(Boolean).forEach((pair) => {
    const idx = pair.indexOf(':');
    if (idx < 1) return;
    const token = pair.slice(0, idx).trim();
    const role = pair.slice(idx + 1).trim();
    if (token && ['admin', 'editor', 'counselor'].includes(role)) map.set(sha256(token), role);
  });
  return map;
}

/**
 * 後台身分驗證：Authorization: Bearer <token>，角色寫入 req.role。
 * 1. 靜態權杖（ADMIN_TOKENS，緊急備用）。
 * 2. Firebase ID Token：驗證簽章後，依 staff 名單決定角色；登入成功但不在名單內回 403。
 */
function requireAdmin(hashedTokens, { db, verifyIdToken } = {}) {
  return async (req, res, next) => {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'unauthorized', message: '需要登入後台' });

    const staticRole = hashedTokens.get(sha256(token));
    if (staticRole) {
      req.role = staticRole;
      req.actor = `${staticRole}:${sha256(token).slice(0, 8)}`; // 稽核紀錄不保存權杖本身
      return next();
    }

    if (!verifyIdToken || !db) return res.status(401).json({ error: 'unauthorized', message: '需要有效的後台權杖' });
    let claims;
    try {
      claims = await verifyIdToken(token);
    } catch (err) {
      return res.status(401).json({ error: 'unauthorized', message: '登入已過期，請重新登入' });
    }
    try {
      const staff = await resolveStaff(db, claims);
      if (staff && staff.missing) {
        const label = staff.missing.map((m) => (m === 'email' ? 'Email' : '手機')).join('與');
        return res.status(403).json({
          error: 'incomplete_verification',
          message: `帳號尚未完成驗證，請再綁定${label}。後台人員需要同時驗證 Email 與手機。`,
          missing: staff.missing,
        });
      }
      if (!staff) return res.status(403).json({ error: 'forbidden', message: '此帳號尚未獲得後台權限，請聯絡管理員' });
      req.role = staff.role;
      req.staffId = staff.id;
      req.actor = `staff:${staff.id.slice(2, 10)}`; // 稽核紀錄不含 Email / 手機
      return next();
    } catch (err) {
      console.error('staff lookup failed', err);
      return res.status(500).json({ error: 'internal_error', message: '伺服器發生錯誤' });
    }
  };
}

/** 角色權限檢查 */
function requireRoleFor(allowedRoles) {
  return (req, res, next) => {
    if (allowedRoles.includes(req.role)) return next();
    return res.status(403).json({ error: 'forbidden', message: '此角色無權操作該資料' });
  };
}

function clientIp(req) {
  const fwd = String(req.get('x-forwarded-for') || '').split(',')[0].trim();
  return fwd || req.ip || 'unknown';
}

/**
 * 固定視窗限流，計數存在 Firestore（交易保證正確），多個 Functions 實例之間共用。
 * 文件 ID 為「雜湊(IP + 時間窗)」，過期文件可用 Firestore TTL 清除（欄位 expires_at）。
 */
function rateLimit({ db, windowMs = 60_000, max = 30 }) {
  return async (req, res, next) => {
    try {
      const bucket = Math.floor(Date.now() / windowMs);
      const id = sha256(`${clientIp(req)}|${bucket}`).slice(0, 40);
      const count = await db.runTx(async (tx) => {
        const doc = await tx.get('rate_limits', id);
        const next = (doc ? doc.count : 0) + 1;
        const expiresAt = new Date((bucket + 2) * windowMs).toISOString();
        if (doc) tx.update('rate_limits', id, { count: next, expires_at: expiresAt });
        else tx.insert('rate_limits', { count: next, expires_at: expiresAt }, id);
        return next;
      });
      if (count > max) {
        return res.status(429).json({ error: 'rate_limited', message: '操作太頻繁，請稍後再試' });
      }
      return next();
    } catch (err) {
      // 限流元件失效時不阻擋正常使用者，但要記錄
      console.error('rate limit check failed', err);
      return next();
    }
  };
}

/** 包裝 async 路由，錯誤統一交給 errorHandler */
const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** 路徑參數格式檢查（防止奇怪字元進入文件路徑） */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const isSafeId = (s) => typeof s === 'string' && SAFE_ID.test(s);

/** 統一錯誤格式：{ error, message, errors? } */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    const body = { error: err.code, message: err.message };
    if (err.errors) body.errors = err.errors;
    return res.status(err.status).json(body);
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'invalid_argument', message: 'JSON 格式不正確' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'payload_too_large', message: '內容過大' });
  }
  console.error(err);
  return res.status(500).json({ error: 'internal_error', message: '伺服器發生錯誤' });
}

function notFound(req, res) {
  res.status(404).json({ error: 'not_found', message: '找不到此資源' });
}

module.exports = {
  parseTokens, requireAdmin, requireRoleFor, rateLimit, asyncRoute,
  isSafeId, errorHandler, notFound, sha256,
};
