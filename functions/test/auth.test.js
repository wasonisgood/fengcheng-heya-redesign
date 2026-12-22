'use strict';
/**
 * 後台帳號登入測試：Email 與手機必須同時驗證並與名單一致；名單管理權限；稽核隱私。
 * ID Token 以假驗證器代替（真實環境由 Admin SDK 驗證簽章）。
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { MemoryDb } = require('../src/db');
const { seedDatabase } = require('../src/seed');
const { normalizeEmail, normalizePhone, staffDocId } = require('../src/auth');

const LEGACY_ADMIN = 'legacy-admin-token-000000000001';
const TOKENS = `${LEGACY_ADMIN}:admin`;

const BOSS_PHONE = '+886912345678';
const EDITOR_PHONE = '+886911222333';

// 假的 Firebase ID Token → claims（email_verified、phone_number 對應 Firebase 的欄位）
const CLAIMS = {
  'tok-admin-both': { email: 'Boss@Example.test', email_verified: true, phone_number: BOSS_PHONE },
  'tok-editor-both': { email: 'editor@example.test', email_verified: true, phone_number: EDITOR_PHONE },
  'tok-editor-email-only': { email: 'editor@example.test', email_verified: true },
  'tok-phone-only': { phone_number: EDITOR_PHONE },
  'tok-email-unverified': { email: 'editor@example.test', email_verified: false, phone_number: EDITOR_PHONE },
  'tok-phone-mismatch': { email: 'editor@example.test', email_verified: true, phone_number: '+886900000000' },
  'tok-stranger': { email: 'stranger@example.test', email_verified: true, phone_number: '+886922000111' },
  'tok-inactive': { email: 'gone@example.test', email_verified: true, phone_number: '+886933000111' },
};
const verifyIdToken = async (token) => {
  if (!(token in CLAIMS)) throw new Error('invalid token');
  return CLAIMS[token];
};

let db;
let server;
let base;

before(async () => {
  db = new MemoryDb();
  await seedDatabase(db);
  const staff = [
    { email: 'boss@example.test', phone: BOSS_PHONE, role: 'admin', active: true },
    { email: 'editor@example.test', phone: EDITOR_PHONE, role: 'editor', active: true },
    { email: 'gone@example.test', phone: '+886933000111', role: 'editor', active: false },
  ];
  for (const s of staff) {
    // eslint-disable-next-line no-await-in-loop
    await db.set('staff', staffDocId(`email:${s.email}`), { ...s, name: '' });
  }
  const app = createApp({ db, adminTokens: TOKENS, appEnv: 'test', rateMax: 100000, verifyIdToken });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function call(method, path, { body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test('沒有登入資訊回 401；偽造的權杖回 401', async () => {
  assert.equal((await call('GET', '/admin/me')).status, 401);
  assert.equal((await call('GET', '/admin/me', { token: 'tok-forged' })).status, 401);
});

test('舊的靜態權杖仍可作為緊急備用', async () => {
  const res = await call('GET', '/admin/me', { token: LEGACY_ADMIN });
  assert.equal(res.status, 200);
  assert.equal(res.body.role, 'admin');
});

test('Email 與手機都已驗證，且與名單一致 → 取得名單角色', async () => {
  const admin = await call('GET', '/admin/me', { token: 'tok-admin-both' });
  assert.equal(admin.body.role, 'admin');
  const editor = await call('GET', '/admin/me', { token: 'tok-editor-both' });
  assert.equal(editor.body.role, 'editor');
});

test('只用手機登入（沒有 Email）→ 403 incomplete_verification，要求綁定 Email', async () => {
  const res = await call('GET', '/admin/me', { token: 'tok-phone-only' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'incomplete_verification');
  assert.deepEqual(res.body.missing, ['email']);
});

test('只用 Email 登入（沒有手機）→ 403 incomplete_verification，要求綁定手機', async () => {
  const res = await call('GET', '/admin/me', { token: 'tok-editor-email-only' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'incomplete_verification');
  assert.deepEqual(res.body.missing, ['phone']);
});

test('Email 未驗證視同沒有 Email', async () => {
  const res = await call('GET', '/admin/me', { token: 'tok-email-unverified' });
  assert.equal(res.body.error, 'incomplete_verification');
  assert.deepEqual(res.body.missing, ['email']);
});

test('Email 與手機都有，但手機與名單不一致 → 403 forbidden（不給角色）', async () => {
  const res = await call('GET', '/admin/me', { token: 'tok-phone-mismatch' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'forbidden');
});

test('兩種都驗證但不在名單內 → 403，不取得權限', async () => {
  const res = await call('GET', '/admin/me', { token: 'tok-stranger' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'forbidden');
});

test('停用的人員即使兩種都驗證也無法登入', async () => {
  assert.equal((await call('GET', '/admin/me', { token: 'tok-inactive' })).status, 403);
});

test('名單管理只有管理員可以操作', async () => {
  assert.equal((await call('GET', '/admin/staff', { token: 'tok-editor-both' })).status, 403);
  const body = { email: 'x@y.test', phone: '0922333444', role: 'editor' };
  assert.equal((await call('POST', '/admin/staff', { token: 'tok-editor-both', body })).status, 403);
});

test('新增人員必須同時提供 Email 與手機', async () => {
  const noPhone = await call('POST', '/admin/staff', { token: 'tok-admin-both', body: { email: 'new@example.test', role: 'counselor' } });
  assert.equal(noPhone.status, 400);
  const noEmail = await call('POST', '/admin/staff', { token: 'tok-admin-both', body: { phone: '0922333444', role: 'counselor' } });
  assert.equal(noEmail.status, 400);
});

test('新增人員：手機自動轉為 +886；Email 大小寫統一；重複的 Email 或手機會被擋下', async () => {
  const ok = await call('POST', '/admin/staff', {
    token: 'tok-admin-both', body: { email: 'Counselor@Example.test', phone: '0922-333-444', role: 'counselor', name: '王諮商' },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.email, 'counselor@example.test');
  assert.equal(ok.body.phone, '+886922333444');

  const dupEmail = await call('POST', '/admin/staff', { token: 'tok-admin-both', body: { email: 'counselor@example.test', phone: '0955666777', role: 'editor' } });
  assert.equal(dupEmail.status, 409);
  const dupPhone = await call('POST', '/admin/staff', { token: 'tok-admin-both', body: { email: 'other@example.test', phone: '+886922333444', role: 'editor' } });
  assert.equal(dupPhone.status, 409);

  const badRole = await call('POST', '/admin/staff', { token: 'tok-admin-both', body: { email: 'z@y.test', phone: '0955666777', role: 'root' } });
  assert.equal(badRole.status, 400);
});

test('新增的人員：Email 與手機都驗證後即可登入', async () => {
  CLAIMS['tok-counselor-both'] = { email: 'counselor@example.test', email_verified: true, phone_number: '+886922333444' };
  const res = await call('GET', '/admin/me', { token: 'tok-counselor-both' });
  assert.equal(res.status, 200);
  assert.equal(res.body.role, 'counselor');
});

test('不能移除或降級自己；不能讓系統沒有管理員', async () => {
  const self = await db.get('staff', staffDocId('email:boss@example.test'));
  assert.equal((await call('PATCH', `/admin/staff/${self.id}`, { token: 'tok-admin-both', body: { role: 'editor' } })).status, 409);
  assert.equal((await call('DELETE', `/admin/staff/${self.id}`, { token: 'tok-admin-both' })).status, 409);
});

test('管理員可以改角色與停用；停用後該帳號立即失效', async () => {
  const editor = await db.get('staff', staffDocId('email:editor@example.test'));
  const patched = await call('PATCH', `/admin/staff/${editor.id}`, { token: 'tok-admin-both', body: { role: 'counselor' } });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.role, 'counselor');
  const off = await call('PATCH', `/admin/staff/${editor.id}`, { token: 'tok-admin-both', body: { active: false } });
  assert.equal(off.status, 200);
  assert.equal((await call('GET', '/admin/me', { token: 'tok-editor-both' })).status, 403);
});

test('稽核紀錄不含 Email 或手機', async () => {
  const audit = await call('GET', '/admin/audit?limit=200', { token: 'tok-admin-both' });
  assert.equal(audit.status, 200);
  const text = JSON.stringify(audit.body.items);
  assert.ok(!text.includes('@example.test'), '稽核不含 Email');
  assert.ok(!text.includes('+886'), '稽核不含手機');
  assert.ok(text.includes('staff_invite'));
});

test('normalizeEmail / normalizePhone', () => {
  assert.equal(normalizeEmail(' Ann@Example.TEST '), 'ann@example.test');
  assert.equal(normalizeEmail('a@b'), null);
  assert.equal(normalizePhone('0912-345-678'), '+886912345678');
  assert.equal(normalizePhone('0812345678'), null);
  assert.equal(normalizePhone('+886912345678'), '+886912345678');
});
