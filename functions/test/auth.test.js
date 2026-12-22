'use strict';
/**
 * 後台帳號登入測試：Firebase ID Token（以假驗證器代替）、員工名單角色、名單管理權限。
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { MemoryDb } = require('../src/db');
const { seedDatabase } = require('../src/seed');
const { normalizeIdentifier, staffDocId } = require('../src/auth');

const LEGACY_ADMIN = 'legacy-admin-token-000000000001';
const TOKENS = `${LEGACY_ADMIN}:admin`;

// 假的 Firebase ID Token → claims 對照表（真實環境由 Admin SDK 驗證簽章）
const CLAIMS = {
  'tok-admin-email': { email: 'Boss@Example.test', email_verified: true },
  'tok-editor-email': { email: 'editor@example.test', email_verified: true },
  'tok-unverified': { email: 'editor@example.test', email_verified: false },
  'tok-phone-counselor': { phone_number: '+886912345678' },
  'tok-stranger': { email: 'stranger@example.test', email_verified: true },
  'tok-inactive': { email: 'gone@example.test', email_verified: true },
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
    { identifier: 'email:boss@example.test', role: 'admin', active: true },
    { identifier: 'email:editor@example.test', role: 'editor', active: true },
    { identifier: 'phone:+886912345678', role: 'counselor', active: true },
    { identifier: 'email:gone@example.test', role: 'editor', active: false },
  ];
  for (const s of staff) {
    const [type, value] = [s.identifier.split(':')[0], s.identifier.slice(s.identifier.indexOf(':') + 1)];
    // eslint-disable-next-line no-await-in-loop
    await db.set('staff', staffDocId(s.identifier), { type, value, name: '', role: s.role, active: s.active });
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

test('沒有登入資訊回 401', async () => {
  assert.equal((await call('GET', '/admin/me')).status, 401);
});

test('舊的靜態權杖仍可作為緊急備用', async () => {
  const res = await call('GET', '/admin/me', { token: LEGACY_ADMIN });
  assert.equal(res.status, 200);
  assert.equal(res.body.role, 'admin');
});

test('名單內已驗證 Email 登入，取得名單角色', async () => {
  const res = await call('GET', '/admin/me', { token: 'tok-editor-email' });
  assert.equal(res.status, 200);
  assert.equal(res.body.role, 'editor');
});

test('Email 未驗證時不採用，視同不在名單（403）', async () => {
  assert.equal((await call('GET', '/admin/me', { token: 'tok-unverified' })).status, 403);
});

test('登入成功但不在名單內回 403，不取得權限', async () => {
  const res = await call('GET', '/admin/me', { token: 'tok-stranger' });
  assert.equal(res.status, 403);
  assert.match(res.body.message, /尚未獲得後台權限/);
});

test('停用的員工無法登入', async () => {
  assert.equal((await call('GET', '/admin/me', { token: 'tok-inactive' })).status, 403);
});

test('無效或過期的 ID Token 回 401', async () => {
  assert.equal((await call('GET', '/admin/me', { token: 'tok-forged' })).status, 401);
});

test('手機簡訊登入：名單內手機取得角色，權限依角色限制', async () => {
  const me = await call('GET', '/admin/me', { token: 'tok-phone-counselor' });
  assert.equal(me.body.role, 'counselor');
  const products = await call('POST', '/admin/products', { token: 'tok-phone-counselor', body: {} });
  assert.equal(products.status, 403);
});

test('名單管理只有管理員可以操作', async () => {
  assert.equal((await call('GET', '/admin/staff', { token: 'tok-editor-email' })).status, 403);
  assert.equal((await call('POST', '/admin/staff', { token: 'tok-editor-email', body: { identifier: 'a@b.test', role: 'editor' } })).status, 403);
});

test('管理員新增人員：手機自動轉為 +886，重複與格式錯誤會被擋下', async () => {
  const ok = await call('POST', '/admin/staff', {
    token: 'tok-admin-email', body: { identifier: '0988-111-222', role: 'counselor', name: '王諮商' },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.value, '+886988111222');
  assert.equal(ok.body.role, 'counselor');

  const dup = await call('POST', '/admin/staff', { token: 'tok-admin-email', body: { identifier: '+886988111222', role: 'editor' } });
  assert.equal(dup.status, 409);

  const badId = await call('POST', '/admin/staff', { token: 'tok-admin-email', body: { identifier: 'not-an-email', role: 'editor' } });
  assert.equal(badId.status, 400);

  const badRole = await call('POST', '/admin/staff', { token: 'tok-admin-email', body: { identifier: 'x@y.test', role: 'root' } });
  assert.equal(badRole.status, 400);
});

test('新增的人員用同一組 ID Token 規則即可登入', async () => {
  // 手機 +886988111222 在前一個測試已加入名單，使用同一電話的 claims
  CLAIMS['tok-new-phone'] = { phone_number: '+886988111222' };
  const res = await call('GET', '/admin/me', { token: 'tok-new-phone' });
  assert.equal(res.status, 200);
  assert.equal(res.body.role, 'counselor');
});

test('不能移除或降級自己；不能讓系統沒有管理員', async () => {
  const self = await db.get('staff', staffDocId('email:boss@example.test'));
  const demote = await call('PATCH', `/admin/staff/${self.id}`, { token: 'tok-admin-email', body: { role: 'editor' } });
  assert.equal(demote.status, 409);
  const remove = await call('DELETE', `/admin/staff/${self.id}`, { token: 'tok-admin-email' });
  assert.equal(remove.status, 409);
});

test('管理員可以停用、改角色，停用後該帳號立即失效', async () => {
  const editor = await db.get('staff', staffDocId('email:editor@example.test'));
  const patched = await call('PATCH', `/admin/staff/${editor.id}`, { token: 'tok-admin-email', body: { role: 'counselor' } });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.role, 'counselor');
  const off = await call('PATCH', `/admin/staff/${editor.id}`, { token: 'tok-admin-email', body: { active: false } });
  assert.equal(off.status, 200);
  assert.equal((await call('GET', '/admin/me', { token: 'tok-editor-email' })).status, 403);
});

test('稽核紀錄不含 Email 或手機', async () => {
  const audit = await call('GET', '/admin/audit?limit=200', { token: 'tok-admin-email' });
  assert.equal(audit.status, 200);
  const text = JSON.stringify(audit.body.items);
  assert.ok(!text.includes('@example.test'), '稽核不含 Email');
  assert.ok(!text.includes('+886'), '稽核不含手機');
  assert.ok(text.includes('staff_invite'));
});

test('名單的 staff 集合不開放通用 CRUD', async () => {
  assert.equal((await call('GET', '/admin/staff_none', { token: 'tok-admin-email' })).status, 404);
});

test('normalizeIdentifier：台灣手機與 Email 格式', () => {
  assert.deepEqual(normalizeIdentifier('0912-345-678').identifier, 'phone:+886912345678');
  assert.deepEqual(normalizeIdentifier(' Ann@Example.TEST ').identifier, 'email:ann@example.test');
  assert.equal(normalizeIdentifier('0812345678'), null);
  assert.equal(normalizeIdentifier('a@b'), null);
});
