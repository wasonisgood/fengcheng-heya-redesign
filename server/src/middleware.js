'use strict';

/** 解析 ADMIN_TOKENS="token1:admin,token2:editor,token3:counselor" */
function parseTokens(raw) {
  const map = new Map();
  (raw || '').split(',').map((s) => s.trim()).filter(Boolean).forEach((pair) => {
    const [token, role] = pair.split(':');
    if (token && role) map.set(token, role);
  });
  return map;
}

/** 後台身分驗證：Authorization: Bearer <token>，角色寫入 req.role */
function requireAdmin(tokens) {
  return (req, res, next) => {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const role = token && tokens.get(token);
    if (!role) return res.status(401).json({ error: 'unauthorized', message: '需要有效的後台權杖' });
    req.role = role;
    req.actor = `${role}:${token.slice(0, 4)}***`; // 稽核紀錄不保存完整權杖
    return next();
  };
}

/** 角色權限檢查：某集合僅允許特定角色 */
function requireRoleFor(allowedRoles) {
  return (req, res, next) => {
    if (allowedRoles.includes(req.role)) return next();
    return res.status(403).json({ error: 'forbidden', message: '此角色無權操作該資料' });
  };
}

/** 極簡固定視窗限流（記憶體內，示範用）。正式環境請改用 Redis 或邊緣防護。 */
function rateLimit({ windowMs = 60_000, max = 30 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    const entry = hits.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > entry.resetAt) {
      entry.count = 0;
      entry.resetAt = now + windowMs;
    }
    entry.count += 1;
    hits.set(key, entry);
    if (entry.count > max) {
      return res.status(429).json({ error: 'rate_limited', message: '操作太頻繁，請稍後再試' });
    }
    return next();
  };
}

/** 統一錯誤格式 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: err.code || (status >= 500 ? 'internal_error' : 'bad_request'),
    message: status >= 500 ? '伺服器發生錯誤' : err.message,
  });
}

function notFound(req, res) {
  res.status(404).json({ error: 'not_found', message: '找不到此資源' });
}

module.exports = { parseTokens, requireAdmin, requireRoleFor, rateLimit, errorHandler, notFound };
