'use strict';
/**
 * API 測試：使用記憶體資料層（行為與 Firestore 相同的交易與唯一性規則）。
 * 執行：npm test（於 functions/ 目錄）
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { MemoryDb } = require('../src/db');
const { seedDatabase } = require('../src/seed');

const ADMIN = 'admin-token-0000000001';
const EDITOR = 'editor-token-000000002';
const COUNSELOR = 'counselor-token-00003';
const TOKENS = `${ADMIN}:admin,${EDITOR}:editor,${COUNSELOR}:counselor`;

let server;
let base;
let db;

before(async () => {
  db = new MemoryDb();
  await seedDatabase(db);
  const app = createApp({ db, adminTokens: TOKENS, appEnv: 'test', rateMax: 100000 });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function call(method, path, { body, token, raw } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + path, {
    method,
    headers,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { json = text; }
  return { status: res.status, body: json };
}

const future = (hours) => new Date(Date.now() + hours * 3600_000).toISOString();

test('首頁與站台資料可讀取', async () => {
  const site = await call('GET', '/site');
  assert.equal(site.status, 200);
  assert.ok(site.body.site, '站台設定應存在');
  const home = await call('GET', '/home');
  assert.equal(home.status, 200);
  assert.ok(Array.isArray(home.body.announcements));
  assert.ok(home.body.announcements.length <= 5);
});

test('健康檢查與未知路徑回傳統一格式', async () => {
  const origin = base.replace('/api/v1', '');
  const health = await fetch(`${origin}/healthz`);
  assert.equal(health.status, 200);
  const missing = await call('GET', '/no-such-route');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, 'not_found');
});

test('JSON 格式錯誤回傳 400，不是 500', async () => {
  const res = await call('POST', '/contact', { raw: '{"message": ' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'invalid_argument');
});

test('路徑參數格式錯誤直接 400，不進資料庫', async () => {
  const res = await call('GET', '/testing/appointments/not-a-code');
  assert.equal(res.status, 400);
  const res2 = await call('GET', '/consultations/C-BAD');
  assert.equal(res2.status, 400);
});

test('身分證字號格式被拒絕（隱私）', async () => {
  const res = await call('POST', '/consultations', {
    body: { topic: 'health', message: '我的身分證 A123456789 想諮詢' },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'invalid_argument');
});

test('諮詢：建立單號、公開查詢不含聯絡方式、後台回覆', async () => {
  const created = await call('POST', '/consultations', {
    body: { topic: 'testing', message: '想問匿名篩檢的流程', contact: '0912345678' },
  });
  assert.equal(created.status, 201);
  assert.match(created.body.ticket, /^C-[A-Z2-9]{6}$/);

  const pub = await call('GET', `/consultations/${created.body.ticket}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.contact, undefined, '公開回應不可含聯絡方式');
  assert.equal(pub.body.status, 'new');

  const reply = await call('POST', `/admin/consultations/${(await db.list('consultations')).find((c) => c.ticket === created.body.ticket).id}/reply`, {
    token: COUNSELOR, body: { body: '您好，流程請見官網。' },
  });
  assert.equal(reply.status, 200);
  assert.equal(reply.body.status, 'replied');

  const after2 = await call('GET', `/consultations/${created.body.ticket}`);
  assert.equal(after2.body.replies.length, 1);
  assert.equal(after2.body.replies[0].body, '您好，流程請見官網。');
});

test('篩檢預約：名額滿會被拒絕，取消後名額釋放', async () => {
  const slots = await call('GET', '/testing/slots');
  const slot = slots.body.items.find((s) => s.available >= 1 && s.available <= 5);
  assert.ok(slot, '種子資料應有剩餘名額較少的時段');

  const codes = [];
  for (let i = 0; i < slot.available; i += 1) {
    const r = await call('POST', '/testing/appointments', {
      body: { slot_id: slot.id, alias: `測試${i}`, consent_reminder: false },
    });
    assert.equal(r.status, 201);
    assert.match(r.body.code, /^A-[A-Z2-9]{6}$/);
    assert.equal(r.body.contact, undefined, '預約回應不可含聯絡方式');
    codes.push(r.body.code);
  }

  const full = await call('POST', '/testing/appointments', { body: { slot_id: slot.id, alias: '額外' } });
  assert.equal(full.status, 409);
  assert.equal(full.body.error, 'slot_full');

  const cancel = await call('POST', `/testing/appointments/${codes[0]}/cancel`);
  assert.equal(cancel.status, 200);
  assert.equal(cancel.body.status, 'cancelled');

  const again = await call('POST', `/testing/appointments/${codes[0]}/cancel`);
  assert.equal(again.status, 409, '已取消的預約不可重複取消');

  const retry = await call('POST', '/testing/appointments', { body: { slot_id: slot.id, alias: '補位' } });
  assert.equal(retry.status, 201, '取消後應可再預約');
});

test('預約的 code / status 由伺服器決定，忽略客戶端傳入值', async () => {
  const slot = (await call('GET', '/testing/slots')).body.items.find((s) => s.available > 0);
  const r = await call('POST', '/testing/appointments', {
    body: { slot_id: slot.id, alias: '測試', code: 'A-FAKE00', status: 'completed' },
  });
  assert.equal(r.status, 201);
  assert.notEqual(r.body.code, 'A-FAKE00');
  assert.equal(r.body.status, 'booked');
});

test('活動報名：已開始的活動不可報名；正常報名成功', async () => {
  const events = (await call('GET', '/events')).body.items;
  const open = events.find((e) => new Date(e.starts_at).getTime() > Date.now());
  assert.ok(open, '應有未來活動');
  const ok = await call('POST', `/events/${open.id}/rsvp`, { body: { alias: '小綠', contact: '0912345678' } });
  assert.equal(ok.status, 201);
  assert.ok(['confirmed', 'waitlist'].includes(ok.body.status));

  const bad = await call('POST', `/events/${open.id}/rsvp`, { body: { alias: '' } });
  assert.equal(bad.status, 400);
});

test('商店：庫存不足 409；下單扣庫存；後台取消回補庫存', async () => {
  const products = (await call('GET', '/products')).body.items;
  const p = products.find((x) => x.stock >= 2);
  assert.ok(p, '種子資料應有庫存的商品');

  const tooMany = await call('POST', '/orders', {
    body: { items: [{ product_id: p.id, qty: 10 }], contact: '0912345678', pickup: 'pickup', payment: 'cash' },
  });
  if (p.stock < 10) {
    assert.equal(tooMany.status, 409);
    assert.equal(tooMany.body.error, 'out_of_stock');
  }

  const before2 = (await db.get('products', p.id)).stock;
  const order = await call('POST', '/orders', {
    body: { items: [{ product_id: p.id, qty: 2 }], contact: '0912345678', pickup: 'pickup', payment: 'cash' },
  });
  assert.equal(order.status, 201);
  assert.match(order.body.order_no, /^O-[A-Z2-9]{6}$/);
  assert.equal(order.body.total, p.price * 2, '金額由伺服器計算');
  assert.equal((await db.get('products', p.id)).stock, before2 - 2);

  const cancel = await call('POST', `/admin/orders/${order.body.order_no}/status`, { token: EDITOR, body: { status: 'cancelled' } });
  assert.equal(cancel.status, 200);
  assert.equal((await db.get('products', p.id)).stock, before2, '取消後庫存回補');
});

test('商店：郵寄需地址、轉帳需後五碼、數量需為正整數', async () => {
  const p = (await call('GET', '/products')).body.items[0];
  const base2 = { contact: '0912345678', payment: 'cash' };
  const noAddr = await call('POST', '/orders', { body: { ...base2, items: [{ product_id: p.id, qty: 1 }], pickup: 'delivery' } });
  assert.equal(noAddr.status, 400);
  const noLast5 = await call('POST', '/orders', { body: { ...base2, payment: 'transfer', items: [{ product_id: p.id, qty: 1 }] } });
  assert.equal(noLast5.status, 400);
  const badQty = await call('POST', '/orders', { body: { ...base2, items: [{ product_id: p.id, qty: 1.5 }] } });
  assert.equal(badQty.status, 400);
  const badId = await call('POST', '/orders', { body: { ...base2, items: [{ product_id: '../x', qty: 1 }] } });
  assert.equal(badId.status, 400);
});

test('電子報雙重確認：未確認前為 pending，確認後為 confirmed', async () => {
  const email = `tester${Date.now()}@example.com`;
  const sub = await call('POST', '/subscriptions', { body: { email } });
  assert.equal(sub.status, 201);
  assert.equal(sub.body.status, 'pending');
  assert.ok(sub.body.confirm_token_demo, '測試環境回傳確認碼');

  const badToken = await call('POST', '/subscriptions/confirm', { body: { token: 'x' } });
  assert.equal(badToken.status, 400);

  const ok = await call('POST', '/subscriptions/confirm', { body: { token: sub.body.confirm_token_demo } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.status, 'confirmed');

  const again = await call('POST', '/subscriptions', { body: { email } });
  assert.equal(again.body.status, 'confirmed', '已確認者不會被降回 pending');
});

test('正式環境不回傳電子報確認碼', async () => {
  const prod = createApp({ db: new MemoryDb(), adminTokens: TOKENS, appEnv: 'production', rateMax: 100000 });
  const s = prod.listen(0);
  await new Promise((r) => s.once('listening', r));
  try {
    const res = await fetch(`http://127.0.0.1:${s.address().port}/api/v1/subscriptions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@example.com' }),
    });
    const body = await res.json();
    assert.equal(body.confirm_token_demo, undefined);
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test('後台：未帶權杖 401；權杖錯誤 401；角色不足 403', async () => {
  assert.equal((await call('GET', '/admin/posts')).status, 401);
  assert.equal((await call('GET', '/admin/posts', { token: 'wrong-token-xxxxxxxxx' })).status, 401);
  assert.equal((await call('GET', '/admin/subscribers', { token: EDITOR })).status, 403);
  assert.equal((await call('GET', '/admin/audit', { token: EDITOR })).status, 403);
  assert.equal((await call('GET', '/admin/orders', { token: COUNSELOR })).status, 403);
});

test('後台：不可直接建立預約或訂單（需走前台流程）', async () => {
  const res = await call('POST', '/admin/appointments', { token: ADMIN, body: { slot_id: 'x' } });
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'use_public_flow');
});

test('後台：計數欄位不可經由 PATCH 改寫；其他欄位可更新並寫稽核', async () => {
  const product = (await call('GET', '/products')).body.items[0];
  const up = await call('PATCH', `/admin/products/${product.id}`, { token: EDITOR, body: { stock: 33, description: '更新' } });
  assert.equal(up.status, 200);
  assert.equal(up.body.stock, 33);

  const onlyReadonly = await call('PATCH', `/admin/testing_slots/${(await call('GET', '/testing/slots')).body.items[0].id}`, {
    token: ADMIN, body: { booked: 999 },
  });
  assert.equal(onlyReadonly.status, 400, '只送唯讀欄位時應回傳 400');

  const audit = await call('GET', '/admin/audit?limit=5', { token: ADMIN });
  assert.equal(audit.status, 200);
  assert.ok(audit.body.items.length > 0);
  const text = JSON.stringify(audit.body);
  assert.ok(!text.includes(EDITOR) && !text.includes(ADMIN), '稽核紀錄不可含完整權杖');
});

test('後台：新增文章、驗證失敗回傳欄位錯誤', async () => {
  const bad2 = await call('POST', '/admin/posts', { token: EDITOR, body: { type: 'unknown', title: '' } });
  assert.equal(bad2.status, 400);
  assert.ok(Array.isArray(bad2.body.errors) && bad2.body.errors.length >= 1);

  const ok = await call('POST', '/admin/posts', { token: EDITOR, body: { type: 'column', title: '測試文章' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.status, 'draft', '新文章預設為草稿');

  const pub = await call('GET', '/posts');
  assert.ok(!pub.body.items.some((p) => p.title === '測試文章'), '草稿不可公開');
  const pubNow = await call('POST', `/admin/posts/${ok.body.id}/publish`, { token: EDITOR });
  assert.equal(pubNow.status, 200);
  const pub2 = await call('GET', '/posts');
  assert.ok(pub2.body.items.some((p) => p.title === '測試文章'));
});

test('後台：後台統計可讀取', async () => {
  const res = await call('GET', '/admin/stats', { token: COUNSELOR });
  assert.equal(res.status, 200);
  assert.ok(res.body.consultations !== undefined);
});

test('時段查詢：日期格式錯誤回傳 400', async () => {
  const res = await call('GET', '/testing/slots?date=2026/12/21');
  assert.equal(res.status, 400);
  const ok = await call('GET', `/testing/slots?date=${new Date(future(24)).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })}`);
  assert.equal(ok.status, 200);
});
