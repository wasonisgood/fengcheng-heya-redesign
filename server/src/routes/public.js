'use strict';
/**
 * 公開 API（前台使用）。所有寫入端點都會經過欄位驗證與隱私檢查。
 * 基礎路徑：/api/v1
 */
const express = require('express');
const crypto = require('crypto');
const { validate, RULES } = require('../schema');
const { rateLimit } = require('../middleware');

const SAFE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去除易混淆字元 0/O/1/I

function humanCode(prefix, length = 6) {
  let s = '';
  const bytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i += 1) s += SAFE_ALPHABET[bytes[i] % SAFE_ALPHABET.length];
  return `${prefix}-${s}`;
}

function bad(res, message, errors) {
  return res.status(400).json({ error: 'invalid_argument', message, errors });
}

function paginate(list, query) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), 100);
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const start = (page - 1) * limit;
  return { items: list.slice(start, start + limit), page, limit, total: list.length };
}

function publicAppointment(a, store) {
  const slot = store.get('testing_slots', a.slot_id);
  const location = slot ? store.get('testing_locations', slot.location_id) : null;
  return {
    code: a.code,
    status: a.status,
    starts_at: slot ? slot.starts_at : null,
    location: location ? { id: location.id, name: location.name, address: location.address } : null,
    created_at: a.created_at,
  };
}

function createPublicRouter({ store }) {
  const router = express.Router();
  const writeLimit = rateLimit({ windowMs: 60_000, max: 30 });

  // ---- 站台與首頁 -------------------------------------------------------
  router.get('/site', (req, res) => {
    const site = store.get('site_settings', 'site');
    res.json(site || {});
  });

  router.get('/home', (req, res) => {
    const site = store.get('site_settings', 'site') || {};
    const now = Date.now();
    const announcements = store.find('posts', (p) => p.type === 'announcement' && p.status === 'published').slice(0, 5);
    const events = store.find('events', (e) => e.status === 'published' && new Date(e.starts_at).getTime() > now)
      .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))
      .slice(0, 3);
    res.json({ banners: site.banners || [], announcements, upcoming_events: events, hotlines: site.hotlines || [] });
  });

  // ---- 文章（最新消息 / 新聞稿 / 活動報導 / 健康專欄） ---------------
  router.get('/posts', (req, res) => {
    const { type, q } = req.query;
    let list = store.find('posts', (p) => p.status === 'published');
    if (type) list = list.filter((p) => p.type === type);
    if (q) {
      const needle = String(q).toLowerCase();
      list = list.filter((p) => `${p.title} ${p.body || ''}`.toLowerCase().includes(needle));
    }
    res.json(paginate(list, req.query));
  });

  router.get('/posts/:id', (req, res) => {
    const post = store.get('posts', req.params.id);
    if (!post || post.status !== 'published') return res.status(404).json({ error: 'not_found', message: '找不到文章' });
    return res.json(post);
  });

  // ---- 活動行事曆 -----------------------------------------------------
  router.get('/events', (req, res) => {
    const { category, from, to } = req.query;
    let list = store.find('events', (e) => e.status === 'published');
    if (category) list = list.filter((e) => e.category === category);
    if (from) list = list.filter((e) => new Date(e.starts_at) >= new Date(from));
    if (to) list = list.filter((e) => new Date(e.starts_at) <= new Date(to));
    list.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    res.json({ items: list, total: list.length });
  });

  router.get('/events/:id', (req, res) => {
    const event = store.get('events', req.params.id);
    if (!event || event.status !== 'published') return res.status(404).json({ error: 'not_found', message: '找不到活動' });
    return res.json(event);
  });

  router.post('/events/:id/rsvp', writeLimit, (req, res) => {
    const event = store.get('events', req.params.id);
    if (!event || event.status !== 'published') return res.status(404).json({ error: 'not_found', message: '找不到活動' });
    if (new Date(event.starts_at).getTime() <= Date.now()) return res.status(409).json({ error: 'event_started', message: '活動已開始或結束' });

    const v = validate(RULES.rsvps, { ...req.body, event_id: event.id });
    if (!v.ok) return bad(res, '報名資料有誤', v.errors);

    const current = event.rsvp_count || 0;
    const full = event.capacity > 0 && current >= event.capacity;
    const status = full ? 'waitlist' : 'confirmed';
    const rsvp = store.insert('rsvps', { ...v.value, status });
    if (status === 'confirmed') store.update('events', event.id, { rsvp_count: current + 1 });
    return res.status(201).json({ rsvp_id: rsvp.id, status });
  });

  // ---- 篩檢預約（匿名代碼） ---------------------------------------------
  router.get('/testing/locations', (req, res) => {
    res.json({ items: store.find('testing_locations', (l) => l.active !== false) });
  });

  router.get('/testing/slots', (req, res) => {
    const { location_id: locationId, date } = req.query;
    const now = Date.now();
    let list = store.find('testing_slots', (s) => new Date(s.starts_at).getTime() > now);
    if (locationId) list = list.filter((s) => s.location_id === locationId);
    if (date) {
      // date 以台灣時間 (UTC+8) 計算，格式 YYYY-MM-DD
      list = list.filter((s) => new Date(s.starts_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }) === date);
    }
    list.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    res.json({
      items: list.map((s) => ({ ...s, available: Math.max(s.capacity - s.booked, 0) })),
    });
  });

  router.post('/testing/appointments', writeLimit, (req, res) => {
    const v = validate(RULES.appointments, req.body);
    if (!v.ok) return bad(res, '預約資料有誤', v.errors);
    const slot = store.get('testing_slots', v.value.slot_id);
    if (!slot) return res.status(404).json({ error: 'not_found', message: '找不到時段' });
    if (new Date(slot.starts_at).getTime() <= Date.now()) return res.status(409).json({ error: 'slot_past', message: '此時段已過' });
    if ((slot.booked || 0) >= slot.capacity) return res.status(409).json({ error: 'slot_full', message: '此時段已額滿' });

    store.update('testing_slots', slot.id, { booked: (slot.booked || 0) + 1 });
    let code = humanCode('A');
    while (store.find('appointments', (a) => a.code === code).length) code = humanCode('A');
    const appt = store.insert('appointments', { ...v.value, code, status: 'booked' });
    return res.status(201).json(publicAppointment(appt, store));
  });

  router.get('/testing/appointments/:code', (req, res) => {
    const appt = store.find('appointments', (a) => a.code === req.params.code)[0];
    if (!appt) return res.status(404).json({ error: 'not_found', message: '找不到預約代碼' });
    return res.json(publicAppointment(appt, store));
  });

  router.post('/testing/appointments/:code/cancel', writeLimit, (req, res) => {
    const appt = store.find('appointments', (a) => a.code === req.params.code)[0];
    if (!appt) return res.status(404).json({ error: 'not_found', message: '找不到預約代碼' });
    if (appt.status !== 'booked') return res.status(409).json({ error: 'invalid_state', message: '此預約無法取消' });
    const slot = store.get('testing_slots', appt.slot_id);
    if (slot && slot.booked > 0) store.update('testing_slots', slot.id, { booked: slot.booked - 1 });
    store.update('appointments', appt.id, { status: 'cancelled' });
    return res.json(publicAppointment(store.get('appointments', appt.id), store));
  });

  // ---- 外展與地點 -------------------------------------------------------
  router.get('/outreach', (req, res) => {
    const { month } = req.query;
    let list = store.list('outreach');
    if (month) list = list.filter((o) => o.month === month);
    res.json({ items: list });
  });

  // ---- 諮詢（匿名單號追蹤） ---------------------------------------------
  router.post('/consultations', writeLimit, (req, res) => {
    const v = validate(RULES.consultations, req.body);
    if (!v.ok) return bad(res, '諮詢內容有誤', v.errors);
    let ticket = humanCode('C');
    while (store.find('consultations', (c) => c.ticket === ticket).length) ticket = humanCode('C');
    const doc = store.insert('consultations', { ...v.value, ticket, replies: [] });
    return res.status(201).json({ ticket: doc.ticket, status: doc.status });
  });

  router.get('/consultations/:ticket', (req, res) => {
    const c = store.find('consultations', (x) => x.ticket === req.params.ticket)[0];
    if (!c) return res.status(404).json({ error: 'not_found', message: '找不到單號' });
    // 公開端只回傳狀態與「回覆內容」，不回傳聯絡方式
    return res.json({
      ticket: c.ticket,
      topic: c.topic,
      status: c.status,
      message: c.message,
      created_at: c.created_at,
      replies: (c.replies || []).map((r) => ({ body: r.body, at: r.at })),
    });
  });

  // ---- 義賣商店 -------------------------------------------------------
  router.get('/products', (req, res) => {
    res.json({ items: store.find('products', (p) => p.active !== false) });
  });

  router.post('/orders', writeLimit, (req, res) => {
    const v = validate(RULES.orders, req.body);
    if (!v.ok) return bad(res, '訂單資料有誤', v.errors);
    if (v.value.pickup === 'delivery' && !String(v.value.address || '').trim()) return bad(res, '郵寄或超商取貨請填寫寄送地址或門市', [{ field: 'address', message: '必填' }]);
    if (v.value.payment === 'transfer' && !/^\d{5}$/.test(String(v.value.transfer_last5 || ''))) return bad(res, '選擇轉帳請填寫帳號後五碼', [{ field: 'transfer_last5', message: '5 位數字' }]);
    const rawItems = Array.isArray(v.value.items) ? v.value.items : [];
    if (!rawItems.length || rawItems.length > 20) return bad(res, '訂單商品數量不正確', [{ field: 'items', message: '1–20 項' }]);

    let total = 0;
    const lines = [];
    for (const it of rawItems) {
      const qty = Number(it.qty);
      const product = store.get('products', it.product_id);
      if (!product || product.active === false) return res.status(404).json({ error: 'not_found', message: `找不到商品 ${it.product_id}` });
      if (!Number.isInteger(qty) || qty < 1 || qty > 10) return bad(res, '數量需為 1–10 的整數', [{ field: 'items', message: qty }]);
      if (product.stock < qty) return res.status(409).json({ error: 'out_of_stock', message: `${product.name} 庫存不足` });
      total += product.price * qty;
      lines.push({ product_id: product.id, name: product.name, price: product.price, qty });
    }
    lines.forEach((l) => {
      const p = store.get('products', l.product_id);
      store.update('products', p.id, { stock: p.stock - l.qty });
    });
    const order = store.insert('orders', { ...v.value, items: lines, total, status: 'pending', order_no: humanCode('O') });
    return res.status(201).json({ order_no: order.order_no, total, status: order.status, items: lines });
  });

  // ---- 互助團體 -------------------------------------------------------
  router.get('/groups', (req, res) => {
    res.json({ items: store.list('groups') });
  });

  router.post('/groups/:id/signup', writeLimit, (req, res) => {
    const group = store.get('groups', req.params.id);
    if (!group) return res.status(404).json({ error: 'not_found', message: '找不到團體' });
    const v = validate(RULES.group_signups, { ...req.body, group_id: group.id });
    if (!v.ok) return bad(res, '報名資料有誤', v.errors);
    const current = group.signup_count || 0;
    const full = group.capacity > 0 && current >= group.capacity;
    const status = full ? 'waitlist' : 'pending';
    const signup = store.insert('group_signups', { ...v.value, status });
    if (!full) store.update('groups', group.id, { signup_count: current + 1 });
    return res.status(201).json({ signup_id: signup.id, status });
  });

  // ---- 友善連結、衛教資源 ---------------------------------------------
  router.get('/links', (req, res) => {
    res.json({ items: store.list('links') });
  });

  router.get('/resources', (req, res) => {
    const { tag, q } = req.query;
    let list = store.find('resources', (r) => r.status === 'published');
    if (tag) list = list.filter((r) => (r.tags || []).includes(tag));
    if (q) {
      const needle = String(q).toLowerCase();
      list = list.filter((r) => `${r.title} ${r.summary || ''}`.toLowerCase().includes(needle));
    }
    res.json({ items: list });
  });

  router.get('/resources/:id', (req, res) => {
    const r = store.get('resources', req.params.id);
    if (!r || r.status !== 'published') return res.status(404).json({ error: 'not_found', message: '找不到資源' });
    return res.json(r);
  });

  // ---- 電子報（雙重確認）與聯絡我們 -------------------------------------
  router.post('/subscriptions', writeLimit, (req, res) => {
    const v = validate(RULES.subscribers, req.body);
    if (!v.ok) return bad(res, 'Email 格式有誤', v.errors);
    const existing = store.find('subscribers', (s) => s.email === v.value.email)[0];
    if (existing && existing.status === 'confirmed') return res.json({ status: 'confirmed' });
    const token = crypto.randomBytes(16).toString('hex');
    if (existing) store.update('subscribers', existing.id, { status: 'pending', token });
    else store.insert('subscribers', { ...v.value, status: 'pending', token });
    // 正式環境應寄出確認信，這裡不回傳 token；非正式環境回傳方便測試
    const demo = process.env.NODE_ENV !== 'production' ? { confirm_token_demo: token } : {};
    return res.status(201).json({ status: 'pending', message: '請至信箱點擊確認連結', ...demo });
  });

  router.post('/subscriptions/confirm', writeLimit, (req, res) => {
    const token = req.body && req.body.token;
    const sub = token && store.find('subscribers', (s) => s.token === token)[0];
    if (!sub) return res.status(404).json({ error: 'not_found', message: '確認連結無效' });
    store.update('subscribers', sub.id, { status: 'confirmed' });
    return res.json({ status: 'confirmed' });
  });

  router.post('/contact', writeLimit, (req, res) => {
    const v = validate(RULES.contacts, req.body);
    if (!v.ok) return bad(res, '表單資料有誤', v.errors);
    store.insert('contacts', v.value);
    return res.status(201).json({ status: 'received', message: '已收到您的訊息' });
  });

  return router;
}

module.exports = { createPublicRouter, humanCode };
