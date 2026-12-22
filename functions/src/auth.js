'use strict';
/**
 * 後台帳號登入：Firebase Authentication（Email 密碼、Google、手機簡訊驗證碼）。
 *
 * 流程：前端登入後取得 Firebase ID Token，以 Authorization: Bearer 送出。
 * 後端用 Admin SDK 驗證簽章，再依「已驗證的 Email / 手機」去 staff 名單查角色。
 * 名單內沒有的帳號即使登入成功也只會得到 403，因此註冊帳號本身不會取得權限。
 *
 * staff 文件 ID 為 s_ + sha256(identifier)，identifier 形如 "email:a@b.c" 或 "phone:+886912345678"。
 * 名單只存 Email / 手機與角色，不存密碼；稽核紀錄只記錄 staff 雜湊 ID，不記錄 Email / 手機。
 */
const crypto = require('crypto');

const ROLES = ['admin', 'editor', 'counselor'];
const EMAIL_RE = /^[^\s@/]{1,64}@[^\s@/]{1,253}\.[^\s@/]{2,63}$/;
const E164_RE = /^\+[1-9]\d{7,14}$/;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** 由 identifier 算出 staff 文件 ID（固定長度、只含安全字元） */
const staffDocId = (identifier) => `s_${sha256(identifier).slice(0, 40)}`;

/**
 * 將使用者輸入正規化為 { identifier, type, value }。
 * 台灣手機 0912345678 / 0912-345-678 會轉為 +886912345678。
 * 無法辨識時回傳 null。
 */
function normalizeIdentifier(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw || raw.length > 320) return null;
  if (raw.includes('@')) {
    const email = raw.toLowerCase();
    if (!EMAIL_RE.test(email)) return null;
    return { identifier: `email:${email}`, type: 'email', value: email };
  }
  let phone = raw.replace(/[\s\-()]/g, '');
  if (/^09\d{8}$/.test(phone)) phone = `+886${phone.slice(1)}`;
  if (!E164_RE.test(phone)) return null;
  return { identifier: `phone:${phone}`, type: 'phone', value: phone };
}

/** 從已驗證的 ID Token 取出可比對的識別值（未驗證的 Email 不採用） */
function identifiersFromClaims(claims) {
  const out = [];
  if (claims && typeof claims.email === 'string' && claims.email_verified === true) {
    out.push(`email:${claims.email.toLowerCase()}`);
  }
  if (claims && typeof claims.phone_number === 'string') {
    out.push(`phone:${claims.phone_number}`);
  }
  return out;
}

/** 依 ID Token 的識別值查找啟用中的員工，回傳 { id, role, identifier } 或 null */
async function resolveStaff(db, claims) {
  for (const identifier of identifiersFromClaims(claims)) {
    // eslint-disable-next-line no-await-in-loop
    const doc = await db.get('staff', staffDocId(identifier));
    if (doc && doc.active !== false && ROLES.includes(doc.role)) {
      return { id: doc.id, role: doc.role, identifier };
    }
  }
  return null;
}

module.exports = {
  ROLES, normalizeIdentifier, identifiersFromClaims, resolveStaff, staffDocId, sha256,
};
