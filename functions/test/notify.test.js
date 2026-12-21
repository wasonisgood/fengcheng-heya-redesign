'use strict';
/**
 * 通知測試：寄信佇列、推播訂閱、受眾權限、失效端點清理、推播內容不含個資。
 * 傳輸層以假物件替代，不會真的寄信或推播。
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { MemoryDb, HttpError } = require('../src/db');
const { seedDatabase } = require('../src/seed');
const { createNotifier, deliverMail, staffPayloadFor, pushDocId } = require('../src/notify');

const ADMIN = 'admin-token-0000000001';
const EDITOR = 'editor-token-000000002';
const COUNSELOR = 'counselor-token-00003';
const TOKENS = `${ADMIN}:admin,${EDITOR}:editor,${COUNSELOR}:counselor`;
const ADMIN_EMAIL = 'office@example.test';

const sentMail = [];
const pushed = [];
const failEndpoints = new Map(); // endpoint -> statusCode

const fakeMail = { send: async (m) => { sentMail.push(m); } };
const fakePush = {
  send: async (sub, payload) => {
    if (failEndpoints.has(sub.endpoint)) {
      throw Object.assign(new Error('gone'), { statusCode: failEndpoints.get(sub.endpoint) });
    }
    pushed.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
  },
};

let db;
let server;
let base;

before(async () => {
  db = new MemoryDb();
  await seedDatabase(db);
  const notifier = createNotifier({
    db, mail: fakeMail, push: fakePush, adminEmail: ADMIN_EMAIL, siteUrl: 'https://site.test',
  });
  const app = createApp({ db, adminTokens: TOKENS, appEnv: 'test', rateMax: 100000, notifier });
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

const endpoint = (n) => `https://push.example.test/send/${n}`;
const keys = () => ({
  p256dh: 'BAWe1lCaGgTR8V65mu9U0RJQH70Ji6K_DIG_tL36jXJmfTl8_PYktO13Z8CHhsMqRo_-9dEasxQDd2IfbQ9FE1c',
  auth: 'abcdefghijklmnop1234',
});

test('電子報：訂閱後排入確認信，信中連結帶有與確認碼相同的 token', async () => {
  const email = `reader${Date.now()}@example.test`;
  const before2 = sentMail.length;
  const res = await call('POST', '/subscriptions', { body: { email } });
  assert.equal(res.status, 201);
  const queued = (await db.list('mail_outbox')).filter((m) => m.to === email);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].status, 'queued');
  assert.ok(queued[0].text.includes(`https://site.test/confirm.html?token=${res.body.confirm_token_demo}`));
  assert.equal(sentMail.length, before2, 'API 只排入佇列，不直接寄出');
});

test('聯絡表單：通知管理者，但信件內容不含訊息本文', async () => {
  const res = await call('POST', '/contact', { body: { name: '小綠', message: '這是只給工作人員看的私密內容' } });
  assert.equal(res.status, 201);
  const notice = (await db.list('mail_outbox')).find((m) => m.to === ADMIN_EMAIL);
  assert.ok(notice, '管理者應收到通知排程');
  assert.ok(!notice.text.includes('私密內容') && !notice.subject.includes('私密'), '信件不含個資與內容');
});

test('deliverMail：寄送成功標記 sent；未設定 SMTP 標記 skipped；失敗只記錄錯誤代碼', async () => {
  for (const id of ['x1', 'x2', 'x3']) await db.set('mail_outbox', id, { to: 'a@x.test', subject: 's', text: 't', status: 'queued' });
  const ok = await deliverMail(db, 'x1', { to: 'a@x.test', subject: 's', text: 't' }, fakeMail);
  assert.equal(ok.status, 'sent');
  const skipped = await deliverMail(db, 'x2', { to: 'a@x.test', subject: 's', text: 't' }, null);
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.reason, 'smtp_not_configured');
  const bad = { send: async () => { throw Object.assign(new Error('auth failed for user secret@x'), { code: 'EAUTH' }); } };
  const failed = await deliverMail(db, 'x3', { to: 'a@x.test', subject: 's', text: 't' }, bad);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'EAUTH', '錯誤訊息不得含帳號或內容');
});

test('推播訂閱：驗證端點與金鑰格式；同一裝置重複訂閱只會有一筆', async () => {
  const badHttp = await call('POST', '/push/subscribe', { body: { subscription: { endpoint: 'http://x.test', keys: keys() } } });
  assert.equal(badHttp.status, 400);
  const badKeys = await call('POST', '/push/subscribe', { body: { subscription: { endpoint: endpoint('k'), keys: { p256dh: '!!', auth: 'x' } } } });
  assert.equal(badKeys.status, 400);

  const ok1 = await call('POST', '/push/subscribe', { body: { subscription: { endpoint: endpoint('dup'), keys: keys() } } });
  assert.equal(ok1.status, 201);
  const ok2 = await call('POST', '/push/subscribe', { body: { subscription: { endpoint: endpoint('dup'), keys: keys() } } });
  assert.equal(ok2.status, 201);
  const rows = (await db.list('push_subscriptions')).filter((s) => s.endpoint === endpoint('dup'));
  assert.equal(rows.length, 1);
});

test('推播發送：管理者發給公開訂閱者；取消訂閱後不再收到', async () => {
  await call('POST', '/push/subscribe', { body: { subscription: { endpoint: endpoint('pub1'), keys: keys() } } });
  await call('POST', '/push/subscribe', { body: { subscription: { endpoint: endpoint('pub2'), keys: keys() } } });
  await call('POST', '/push/unsubscribe', { body: { endpoint: endpoint('pub2') } });

  pushed.length = 0;
  const res = await call('POST', '/admin/push/send', {
    token: EDITOR, body: { title: '新活動', body: '週六有篩檢場', url: '/index.html#/events' },
  });
  assert.equal(res.status, 200);
  const got = pushed.map((p) => p.endpoint);
  assert.ok(got.includes(endpoint('pub1')));
  assert.ok(!got.includes(endpoint('pub2')), '已取消訂閱者不應收到');
  assert.deepEqual(pushed[0].payload, { title: '新活動', body: '週六有篩檢場', url: '/index.html#/events' });
});

test('推播發送：連結只能是本站相對路徑；標題與內容有長度限制', async () => {
  const external = await call('POST', '/admin/push/send', { token: ADMIN, body: { title: 't', body: 'b', url: 'https://evil.test' } });
  assert.equal(external.status, 400);
  const proto = await call('POST', '/admin/push/send', { token: ADMIN, body: { title: 't', body: 'b', url: '//evil.test' } });
  assert.equal(proto.status, 400);
  const longTitle = await call('POST', '/admin/push/send', { token: ADMIN, body: { title: 'x'.repeat(81), body: 'b' } });
  assert.equal(longTitle.status, 400);
});

test('推播權限：counselor 不可發送；editor 不可發給後台人員', async () => {
  assert.equal((await call('POST', '/admin/push/send', { token: COUNSELOR, body: { title: 't', body: 'b' } })).status, 403);
  assert.equal((await call('POST', '/admin/push/send', { token: EDITOR, body: { title: 't', body: 'b', audience: 'staff' } })).status, 403);
  assert.equal((await call('POST', '/admin/push/send', { body: { title: 't', body: 'b' } })).status, 401);
});

test('後台員工訂閱：以 staff 受眾保存；管理者發給後台人員', async () => {
  const sub = await call('POST', '/admin/push/subscribe', { token: COUNSELOR, body: { subscription: { endpoint: endpoint('staff1'), keys: keys() } } });
  assert.equal(sub.status, 201);
  const row = await db.get('push_subscriptions', pushDocId('staff', endpoint('staff1')));
  assert.equal(row.audience, 'staff');
  assert.equal(row.role, 'counselor');

  pushed.length = 0;
  const res = await call('POST', '/admin/push/send', { token: ADMIN, body: { title: '內部', body: '排班更新', audience: 'staff' } });
  assert.equal(res.status, 200);
  assert.ok(pushed.some((p) => p.endpoint === endpoint('staff1')));
  assert.ok(!pushed.some((p) => p.endpoint === endpoint('pub1')), '員工受眾不應發給公開訂閱者');
});

test('失效端點（410）自動移除，不影響其他人', async () => {
  await call('POST', '/push/subscribe', { body: { subscription: { endpoint: endpoint('gone'), keys: keys() } } });
  failEndpoints.set(endpoint('gone'), 410);
  const res = await call('POST', '/admin/push/send', { token: ADMIN, body: { title: 't', body: 'b' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.removed >= 1, true);
  assert.equal(await db.get('push_subscriptions', pushDocId('public', endpoint('gone'))), null);
  failEndpoints.delete(endpoint('gone'));
});

test('後台事件提醒：只發給 staff，內容不含個資', async () => {
  pushed.length = 0;
  const notifier = createNotifier({ db, push: fakePush, siteUrl: 'https://site.test' });
  await notifier.notifyStaffEvent('consultations', { id: 'C-ABCDEF', ticket: 'C-ABCDEF', topic: 'health', message: '我的私密問題' });
  assert.ok(pushed.length >= 1);
  for (const p of pushed) {
    assert.ok(!JSON.stringify(p.payload).includes('私密問題'));
    assert.ok(!p.endpoint.includes('pub1'));
  }
  const payload = staffPayloadFor('appointments', { code: 'A-XXXXXX' });
  assert.ok(payload.body.includes('A-XXXXXX'));
  assert.equal(staffPayloadFor('unknown', {}), null);
});

test('推播未設定時回傳 skipped，不影響 API', async () => {
  const notifier = createNotifier({ db, push: null });
  const r = await notifier.pushTo('public', { title: 't', body: 'b', url: '/' });
  assert.equal(r.skipped, true);
  assert.ok(new HttpError(400, 'x', 'y') instanceof Error);
});
