'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { createApp } = require('../src/app');

const ADMIN = 'admin-token-123';
const EDITOR = 'editor-token-123';
const COUNSELOR = 'counselor-token-123';
const tokens = `${ADMIN}:admin,${EDITOR}:editor,${COUNSELOR}:counselor`;

let server;
let base;
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fch-test-')), 'db.json');

before(async () => {
  const app = createApp({ dbFile, adminTokens: tokens, corsOrigin: 'https://example.github.io' });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function call(method, url, { body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = res.status === 204 ? '' : await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}

const future = (days) => new Date(Date.now() + days * 86400000).toISOString();

test('首頁與站台設定來自首頁快照（demo 資料）', async () => {
  const site = await call('GET', '/site');
  assert.equal(site.status, 200);
  assert.equal(site.body.demo_source, 'https://www.gisneyland.org/');
  assert.ok(site.body.navigation.length >= 10);

  const home = await call('GET', '/home');
  assert.equal(home.status, 200);
  assert.equal(home.body.banners.length, 5);
  assert.ok(home.body.announcements.length === 5);
  assert.ok(home.body.hotlines.some((h) => h.number === '1922'));
});

test('文章列表只回傳已發佈內容，且支援關鍵字與分頁', async () => {
  const all = await call('GET', '/posts?type=press&limit=3');
  assert.equal(all.status, 200);
  assert.equal(all.body.items.length, 3);
  assert.equal(all.body.total, 10);

  const search = await call('GET', '/posts?q=627');
  assert.ok(search.body.items.every((p) => p.title.includes('627')));

  // 草稿不應公開
  const draft = await call('POST', '/admin/posts', { token: EDITOR, body: { type: 'announcement', title: '草稿測試' } });
  assert.equal(draft.status, 201);
  const pub = await call('GET', `/posts/${draft.body.id}`);
  assert.equal(pub.status, 404);
  const published = await call('POST', `/admin/posts/${draft.body.id}/publish`, { token: EDITOR });
  assert.equal(published.body.status, 'published');
  assert.equal((await call('GET', `/posts/${draft.body.id}`)).status, 200);
});

test('篩檢預約：取得代碼、名額扣減、取消後釋放，且公開端不回傳聯絡方式', async () => {
  const loc = await call('POST', '/admin/testing_locations', { token: EDITOR, body: { name: '測試站', address: '示範地址' } });
  const slot = await call('POST', '/admin/testing_slots', {
    token: EDITOR,
    body: { location_id: loc.body.id, starts_at: future(3), capacity: 1 },
  });
  assert.equal(slot.status, 201);

  const available = await call('GET', `/testing/slots?location_id=${loc.body.id}`);
  assert.equal(available.body.items[0].available, 1);

  const booked = await call('POST', '/testing/appointments', {
    body: { slot_id: slot.body.id, alias: '小明', contact: '0912-345-678', consent_reminder: true },
  });
  assert.equal(booked.status, 201);
  assert.match(booked.body.code, /^A-[A-Z2-9]{6}$/);
  assert.equal(booked.body.contact, undefined, '不應回傳聯絡方式');
  assert.equal(booked.body.alias, undefined, '不應回傳暱稱');

  // 名額已滿
  const full = await call('POST', '/testing/appointments', { body: { slot_id: slot.body.id } });
  assert.equal(full.status, 409);
  assert.equal(full.body.error, 'slot_full');

  // 查詢與取消
  const lookup = await call('GET', `/testing/appointments/${booked.body.code}`);
  assert.equal(lookup.body.status, 'booked');
  const cancelled = await call('POST', `/testing/appointments/${booked.body.code}/cancel`);
  assert.equal(cancelled.body.status, 'cancelled');
  const again = await call('GET', `/testing/slots?location_id=${loc.body.id}`);
  assert.equal(again.body.items[0].available, 1, '取消後名額應釋放');
});

test('諮詢：拒絕含身分證字號的內容；回覆後可用單號查詢，且不含聯絡方式', async () => {
  const bad = await call('POST', '/consultations', { body: { topic: 'health', message: '我的身分證 A123456789' } });
  assert.equal(bad.status, 400);

  const ok = await call('POST', '/consultations', {
    body: { topic: 'testing', message: '想問匿名篩檢流程', contact: 'test@example.com' },
  });
  assert.equal(ok.status, 201);
  assert.match(ok.body.ticket, /^C-/);

  const reply = await call('POST', `/admin/consultations/${(await call('GET', '/admin/consultations', { token: COUNSELOR })).body.items.find((c) => c.ticket === ok.body.ticket).id}/reply`, {
    token: COUNSELOR,
    body: { body: '您好，流程請參考篩檢頁面。' },
  });
  assert.equal(reply.body.status, 'replied');

  const pub = await call('GET', `/consultations/${ok.body.ticket}`);
  assert.equal(pub.body.replies.length, 1);
  assert.equal(pub.body.contact, undefined);
});

test('商店：下單扣庫存，後台取消訂單會把庫存加回', async () => {
  const before = (await call('GET', '/products')).body.items.find((p) => p.id === 'prd-1');
  const order = await call('POST', '/orders', {
    body: { items: [{ product_id: 'prd-1', qty: 2 }], contact: '測試聯絡' },
  });
  assert.equal(order.status, 201);
  assert.equal(order.body.total, before.price * 2);

  const after1 = (await call('GET', '/products')).body.items.find((p) => p.id === 'prd-1');
  assert.equal(after1.stock, before.stock - 2);

  const orderId = (await call('GET', '/admin/orders', { token: EDITOR })).body.items.find((o) => o.order_no === order.body.order_no).id;
  await call('POST', `/admin/orders/${orderId}/status`, { token: EDITOR, body: { status: 'cancelled' } });
  const after2 = (await call('GET', '/products')).body.items.find((p) => p.id === 'prd-1');
  assert.equal(after2.stock, before.stock);

  const soldOut = await call('POST', '/orders', { body: { items: [{ product_id: 'prd-3', qty: 1 }], contact: 'x' } });
  assert.equal(soldOut.status, 409);
});

test('活動報名：額滿後進入候補', async () => {
  const ev = await call('POST', '/admin/events', {
    token: EDITOR,
    body: { title: '測試活動', starts_at: future(5), capacity: 1 },
  });
  const first = await call('POST', `/events/${ev.body.id}/rsvp`, { body: { alias: 'A' } });
  assert.equal(first.body.status, 'confirmed');
  const second = await call('POST', `/events/${ev.body.id}/rsvp`, { body: { alias: 'B' } });
  assert.equal(second.body.status, 'waitlist');
});

test('電子報採雙重確認', async () => {
  const sub = await call('POST', '/subscriptions', { body: { email: 'reader@example.com' } });
  assert.equal(sub.body.status, 'pending');
  const confirm = await call('POST', '/subscriptions/confirm', { body: { token: sub.body.confirm_token_demo } });
  assert.equal(confirm.body.status, 'confirmed');
});

test('後台權限：未授權 401、角色不足 403、不可繞過狀態機', async () => {
  assert.equal((await call('GET', '/admin/stats')).status, 401);
  assert.equal((await call('GET', '/admin/stats', { token: 'wrong' })).status, 401);

  // editor 不能讀預約（個資）
  assert.equal((await call('GET', '/admin/appointments', { token: EDITOR })).status, 403);
  // counselor 不能管理文章
  assert.equal((await call('POST', '/admin/posts', { token: COUNSELOR, body: { type: 'press', title: 'x' } })).status, 403);
  // 只有 admin 能看稽核
  assert.equal((await call('GET', '/admin/audit', { token: COUNSELOR })).status, 403);
  assert.equal((await call('GET', '/admin/audit', { token: ADMIN })).status, 200);

  // 不能用通用 PATCH 直接把預約改為已取消（需走專用端點以釋放名額）
  const appts = await call('GET', '/admin/appointments', { token: COUNSELOR });
  if (appts.body.items.length) {
    const id = appts.body.items[0].id;
    const patched = await call('PATCH', `/admin/appointments/${id}`, { token: COUNSELOR, body: { status: 'cancelled' } });
    assert.equal(patched.body.status, appts.body.items[0].status);
  }

  // 前台不可建立預約以外的後台集合
  assert.equal((await call('POST', '/admin/appointments', { token: ADMIN, body: { slot_id: 'x' } })).status, 409);
});

test('統計與稽核紀錄可讀', async () => {
  const stats = await call('GET', '/admin/stats', { token: ADMIN });
  assert.equal(stats.status, 200);
  assert.ok(stats.body.consultations);
  const audit = await call('GET', '/admin/audit?limit=5', { token: ADMIN });
  assert.ok(audit.body.items.length > 0);
  assert.ok(!JSON.stringify(audit.body).includes(ADMIN), '稽核紀錄不應含完整權杖');
});

test('CORS 標頭允許 GitHub Pages 來源', async () => {
  const res = await fetch(base + '/home');
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://example.github.io');
});

test('義賣訂單：郵寄需地址、轉帳需後五碼，且可保存付款與取貨資訊', async () => {
  const base = { items: [{ product_id: 'prd-4', qty: 1 }], contact: '0912000000', name: '小綠' };
  const noAddr = await call('POST', '/orders', { body: { ...base, pickup: 'delivery' } });
  assert.equal(noAddr.status, 400);
  const badLast5 = await call('POST', '/orders', { body: { ...base, payment: 'transfer', transfer_last5: '12a' } });
  assert.equal(badLast5.status, 400);
  const ok = await call('POST', '/orders', { body: { ...base, pickup: 'delivery', address: '示範地址 1 號', payment: 'transfer', transfer_last5: '12345' } });
  assert.equal(ok.status, 201);
  const saved = (await call('GET', '/admin/orders', { token: EDITOR })).body.items.find((o) => o.order_no === ok.body.order_no);
  assert.equal(saved.payment, 'transfer');
  assert.equal(saved.transfer_last5, '12345');
  assert.equal(saved.pickup, 'delivery');
});
