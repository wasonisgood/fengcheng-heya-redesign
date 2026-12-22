'use strict';
/**
 * 後台帳號登入：Firebase Authentication（Email 密碼、Google、手機簡訊驗證碼）。
 *
 * 流程：前端登入後取得 Firebase ID Token，以 Authorization: Bearer 送出。
 * 後端用 Admin SDK 驗證簽章，再檢查帳號是否「同時」完成 Email 與手機驗證，
 * 並與 staff 名單中的 Email、手機完全一致，才取得名單角色。
 *
 * 為什麼要兩種都驗證：人員的聯絡方式包含手機與 Email，只驗證其中一種，
 * 等於只靠一個通道就能進入後台。
 *
 * staff 文件 ID 為 s_ + sha256("email:<Email>")，欄位含 email、phone、role、name、active。
 * 名單與稽核紀錄不存密碼；稽核只記錄 staff 雜湊 ID，不記錄 Email 或手機。
 */
const crypto = require('crypto');

const ROLES = ['admin', 'editor', 'counselor'];
const EMAIL_RE = /^[^\s@/]{1,64}@[^\s@/]{1,253}\.[^\s@/]{2,63}$/;
const E164_RE = /^\+[1-9]\d{7,14}$/;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** 由 identifier（例如 "email:a@b.c"）算出 staff 文件 ID（固定長度、只含安全字元） */
const staffDocId = (identifier) => `s_${sha256(identifier).slice(0, 40)}`;

/** Email 正規化為小寫；格式不對回傳 null */
function normalizeEmail(input) {
  const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (!email || email.length > 320 || !EMAIL_RE.test(email)) return null;
  return email;
}

/** 台灣手機正規化為 E.164：0912-345-678 → +886912345678；格式不對回傳 null */
function normalizePhone(input) {
  const raw = typeof input === 'string' ? input.trim().replace(/[\s\-()]/g, '') : '';
  if (!raw) return null;
  const phone = /^09\d{8}$/.test(raw) ? `+886${raw.slice(1)}` : raw;
  return E164_RE.test(phone) ? phone : null;
}

/**
 * 依已驗證的 ID Token 查找員工。
 * 回傳：
 *   { id, role }            通過：Email 與手機都已驗證，且與名單一致
 *   { missing: ['email'] }  尚未完成某一種驗證（例如只用手機登入）
 *   null                    不在名單內、已停用，或 Email / 手機與名單不一致
 */
async function resolveStaff(db, claims) {
  const email = claims && claims.email_verified === true && typeof claims.email === 'string'
    ? claims.email.toLowerCase()
    : '';
  const phone = claims && typeof claims.phone_number === 'string' ? claims.phone_number : '';
  const missing = [];
  if (!email) missing.push('email');
  if (!phone) missing.push('phone');
  if (missing.length) return { missing };

  const doc = await db.get('staff', staffDocId(`email:${email}`));
  if (!doc || doc.active === false || !ROLES.includes(doc.role)) return null;
  if (doc.phone !== phone) return null; // 名單上的手機必須與帳號綁定的手機相同
  return { id: doc.id, role: doc.role };
}

module.exports = {
  ROLES, normalizeEmail, normalizePhone, resolveStaff, staffDocId, sha256,
};
