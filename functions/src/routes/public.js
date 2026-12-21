'use strict';
/**
 * 公開 API（前台使用）。基礎路徑：/api/v1
 * 所有寫入端點：速率限制 → 欄位驗證 → 業務規則（於交易內完成）。
 */
const express = require('express');
const crypto = require('crypto');
const { validate, RULES } = require('../schema');
const { HttpError, isAlreadyExists } = require('../db');
const { rateLimit, asyncRoute, isSafeId, sha256 } = require('../middleware');
const { createNotifier, validatePushSubscription, pushDocId } = require('../notify');

const SAFE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去除易混淆字元 0/O/1/I
const CODE_PATTERN = {
  A: /^A-[A-Z2-9]{6}$/,
  C: /^C-[A-Z2-9]{6}$/,
  O: /^O-[A-Z2-9]{6}$/,
};
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_PATTERN = /^\d{4}-\d{2}$/;

function humanCode(prefix, length = 6) {
  let s = '';
  const bytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i += 1) s += SAFE_ALPHABET[bytes[i] % SAFE_ALPHABET.length];
  return `${prefix}-${s}`;
}

/** 以新代碼重試建立，直到不衝突（最多 5 次） */
async function withUniqueCode(prefix, attempt) {
  for (let i = 0; i < 5; i += 1) {
    const code = humanCode(prefix);
    try {
      // eslint-disable-next-line no-await-in-loop
      return await attempt(code);
    } catch (err) {
      if (!isAlreadyExists(err)) throw err;
    }
  }
  throw new HttpError(503, 'busy', '系統忙碌，請稍後再試');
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

function publicAppointment(appt, slot, location) {
  return {
    code: appt.code || appt.id,
    status: appt.status,
    starts_at: slot ? slot.starts_at : null,
    location: location ? { id: location.id, name: location.name, address: location.address } : null,
    created_at: appt.created_at,
  };
}

function createPublicRouter({ db, env = {}, rateMax = 30, notifier = createNotifier({ db }) }) {
  const router = express.Router();
  const writeLimit = rateLimit({ db, windowMs: 60_000, max: rateMax });
  const isProduction = env.APP_ENV === 'production';

  /** 路徑參數檢查：格式不對直接 400，不進資料庫 */
  const idParam = (name, pattern) => (req, res, next) => {
    const value = req.params[name];
    const ok = pattern ? pattern.test(value) : isSafeId(value);
    if (!ok) return res.status(400).json({ error: 'invalid_argument', message: '代碼或編號格式不正確' });
    return next();
  };

  // ---- 站台與首頁 -------------------------------------------------------
  router.get('/site', asyncRoute(async (req, res) => {
    const site = await db.get('site_settings', 'site');
    res.json(site || {});
  }));

  router.get('/home', asyncRoute(async (req, res) => {
    const site = (await db.get('site_settings', 'site')) || {};
    const now = Date.now();
    const posts = await db.where('posts', 'status', 'published');
    const announcements = posts
      .filter((p) => p.type === 'announcement')
      .sort((a, b) => String(b.published_at || b.created_at).localeCompare(String(a.published_at || a.created_at)))
      .slice(0, 5);
    const events = (await db.where('events', 'status', 'published'))
      .filter((e) => new Date(e.starts_at).getTime() > now)
      .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))
      .slice(0, 3);
    res.json({ banners: site.banners || [], announcements, upcoming_events: events, hotlines: site.hotlines || [] });
  }));

  // ---- 文章 -----------------------------------------------------------
  router.get('/posts', asyncRoute(async (req, res) => {
    const { type, q } = req.query;
    let list = await db.where('posts', 'status', 'published');
    if (type) list = list.filter((p) => p.type === type);
    if (q) {
      const needle = String(q).toLowerCase();
      list = list.filter((p) => `${p.title} ${p.body || ''}`.toLowerCase().includes(needle));
    }
    list.sort((a, b) => String(b.published_at || b.created_at).localeCompare(String(a.published_at || a.created_at)));
    res.json(paginate(list, req.query));
  }));

  router.get('/posts/:id', idParam('id'), asyncRoute(async (req, res) => {
    const post = await db.get('posts', req.params.id);
    if (!post || post.status !== 'published') return res.status(404).json({ error: 'not_found', message: '找不到文章' });
    return res.json(post);
  }));

  // ---- 活動 -----------------------------------------------------------
  router.get('/events', asyncRoute(async (req, res) => {
    const { category, from, to } = req.query;
    if (from && Number.isNaN(new Date(from).getTime())) return bad(res, '日期格式不正確', [{ field: 'from', message: 'ISO 8601' }]);
    if (to && Number.isNaN(new Date(to).getTime())) return bad(res, '日期格式不正確', [{ field: 'to', message: 'ISO 8601' }]);
    let list = await db.where('events', 'status', 'published');
    if (category) list = list.filter((e) => e.category === category);
    if (from) list = list.filter((e) => new Date(e.starts_at) >= new Date(from));
    if (to) list = list.filter((e) => new Date(e.starts_at) <= new Date(to));
    list.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    res.json({ items: list, total: list.length });
  }));

  router.get('/events/:id', idParam('id'), asyncRoute(async (req, res) => {
    const event = await db.get('events', req.params.id);
    if (!event || event.status !== 'published') return res.status(404).json({ error: 'not_found', message: '找不到活動' });
    return res.json(event);
  }));

  router.post('/events/:id/rsvp', idParam('id'), writeLimit, asyncRoute(async (req, res) => {
    const eventId = req.params.id;
    const v = validate(RULES.rsvps, { ...req.body, event_id: eventId });
    if (!v.ok) return bad(res, '報名資料有誤', v.errors);

    const result = await db.runTx(async (tx) => {
      const event = await tx.get('events', eventId);
      if (!event || event.status !== 'published') throw new HttpError(404, 'not_found', '找不到活動');
      if (new Date(event.starts_at).getTime() <= Date.now()) throw new HttpError(409, 'event_started', '活動已開始或結束');
      const current = event.rsvp_count || 0;
      const full = event.capacity > 0 && current >= event.capacity;
      const status = full ? 'waitlist' : 'confirmed';
      const rsvp = tx.insert('rsvps', { ...v.value, status });
      if (!full) tx.update('events', eventId, { rsvp_count: current + 1 });
      return { rsvp_id: rsvp.id, status };
    });
    return res.status(201).json(result);
  }));

  // ---- 篩檢預約（匿名代碼） ---------------------------------------------
  router.get('/testing/locations', asyncRoute(async (req, res) => {
    const list = (await db.list('testing_locations')).filter((l) => l.active !== false);
    res.json({ items: list });
  }));

  router.get('/testing/slots', asyncRoute(async (req, res) => {
    const { location_id: locationId, date } = req.query;
    if (date && !DATE_PATTERN.test(String(date))) return bad(res, '日期格式應為 YYYY-MM-DD', [{ field: 'date', message: 'YYYY-MM-DD' }]);
    if (locationId && !isSafeId(String(locationId))) return bad(res, '地點編號格式不正確', [{ field: 'location_id', message: '格式' }]);
    const now = Date.now();
    let list = (await db.list('testing_slots')).filter((s) => new Date(s.starts_at).getTime() > now);
    if (locationId) list = list.filter((s) => s.location_id === locationId);
    if (date) {
      // date 以台灣時間 (UTC+8) 計算
      list = list.filter((s) => new Date(s.starts_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }) === date);
    }
    list.sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    res.json({ items: list.map((s) => ({ ...s, available: Math.max(s.capacity - (s.booked || 0), 0) })) });
  }));

  router.post('/testing/appointments', writeLimit, asyncRoute(async (req, res) => {
    const v = validate(RULES.appointments, req.body);
    if (!v.ok) return bad(res, '預約資料有誤', v.errors);
    if (!isSafeId(v.value.slot_id)) return bad(res, '時段編號格式不正確', [{ field: 'slot_id', message: '格式' }]);

    const out = await withUniqueCode('A', (code) => db.runTx(async (tx) => {
      const slot = await tx.get('testing_slots', v.value.slot_id);
      if (!slot) throw new HttpError(404, 'not_found', '找不到時段');
      if (new Date(slot.starts_at).getTime() <= Date.now()) throw new HttpError(409, 'slot_past', '此時段已過');
      if ((slot.booked || 0) >= slot.capacity) throw new HttpError(409, 'slot_full', '此時段已額滿');
      const location = await tx.get('testing_locations', slot.location_id);
      tx.update('testing_slots', slot.id, { booked: (slot.booked || 0) + 1 });
      const appt = tx.insert('appointments', { ...v.value, code, status: 'booked' }, code);
      return { appt, slot, location };
    }));
    return res.status(201).json(publicAppointment(out.appt, out.slot, out.location));
  }));

  router.get('/testing/appointments/:code', idParam('code', CODE_PATTERN.A), asyncRoute(async (req, res) => {
    const appt = await db.get('appointments', req.params.code);
    if (!appt) return res.status(404).json({ error: 'not_found', message: '找不到預約代碼' });
    const slot = await db.get('testing_slots', appt.slot_id);
    const location = slot ? await db.get('testing_locations', slot.location_id) : null;
    return res.json(publicAppointment(appt, slot, location));
  }));

  router.post('/testing/appointments/:code/cancel', idParam('code', CODE_PATTERN.A), writeLimit, asyncRoute(async (req, res) => {
    const out = await db.runTx(async (tx) => {
      const appt = await tx.get('appointments', req.params.code);
      if (!appt) throw new HttpError(404, 'not_found', '找不到預約代碼');
      if (appt.status !== 'booked') throw new HttpError(409, 'invalid_state', '此預約無法取消');
      const slot = await tx.get('testing_slots', appt.slot_id);
      const location = slot ? await tx.get('testing_locations', slot.location_id) : null;
      if (slot && (slot.booked || 0) > 0) tx.update('testing_slots', slot.id, { booked: slot.booked - 1 });
      tx.update('appointments', appt.id, { status: 'cancelled' });
      return { appt: { ...appt, status: 'cancelled' }, slot, location };
    });
    return res.json(publicAppointment(out.appt, out.slot, out.location));
  }));

  // ---- 外展 -----------------------------------------------------------
  router.get('/outreach', asyncRoute(async (req, res) => {
    const { month } = req.query;
    if (month && !MONTH_PATTERN.test(String(month))) return bad(res, '月份格式應為 YYYY-MM', [{ field: 'month', message: 'YYYY-MM' }]);
    let list = await db.list('outreach');
    if (month) list = list.filter((o) => o.month === month);
    res.json({ items: list });
  }));

  // ---- 諮詢（匿名單號追蹤） ---------------------------------------------
  router.post('/consultations', writeLimit, asyncRoute(async (req, res) => {
    const v = validate(RULES.consultations, req.body);
    if (!v.ok) return bad(res, '諮詢內容有誤', v.errors);
    const doc = await withUniqueCode('C', (ticket) => db.insert('consultations', { ...v.value, ticket, replies: [] }, ticket));
    return res.status(201).json({ ticket: doc.ticket, status: doc.status });
  }));

  router.get('/consultations/:ticket', idParam('ticket', CODE_PATTERN.C), asyncRoute(async (req, res) => {
    const c = await db.get('consultations', req.params.ticket);
    if (!c) return res.status(404).json({ error: 'not_found', message: '找不到單號' });
    // 公開端只回傳狀態與回覆內容，不回傳聯絡方式
    return res.json({
      ticket: c.ticket || c.id,
      topic: c.topic,
      status: c.status,
      message: c.message,
      created_at: c.created_at,
      replies: (c.replies || []).map((r) => ({ body: r.body, at: r.at })),
    });
  }));

  // ---- 義賣商店 -------------------------------------------------------
  router.get('/products', asyncRoute(async (req, res) => {
    res.json({ items: (await db.list('products')).filter((p) => p.active !== false) });
  }));

  router.post('/orders', writeLimit, asyncRoute(async (req, res) => {
    const v = validate(RULES.orders, req.body);
    if (!v.ok) return bad(res, '訂單資料有誤', v.errors);
    const { value } = v;

    if (value.pickup === 'delivery' && !String(value.address || '').trim()) {
      return bad(res, '郵寄或超商取貨請填寫寄送地址或門市', [{ field: 'address', message: '必填' }]);
    }
    if (value.payment === 'transfer' && !/^\d{5}$/.test(String(value.transfer_last5 || ''))) {
      return bad(res, '選擇轉帳請填寫帳號後五碼', [{ field: 'transfer_last5', message: '5 位數字' }]);
    }

    // 商品列：格式檢查，同一商品合併數量
    if (!Array.isArray(value.items) || value.items.length < 1 || value.items.length > 20) {
      return bad(res, '訂單商品數量不正確', [{ field: 'items', message: '1–20 項' }]);
    }
    const wanted = new Map();
    for (const it of value.items) {
      if (!it || typeof it !== 'object' || !isSafeId(it.product_id)) {
        return bad(res, '商品編號格式不正確', [{ field: 'items', message: 'product_id' }]);
      }
      const qty = Number(it.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 10) {
        return bad(res, '數量需為 1–10 的整數', [{ field: 'items', message: 'qty' }]);
      }
      wanted.set(it.product_id, (wanted.get(it.product_id) || 0) + qty);
    }
    if (wanted.size > 20) return bad(res, '訂單商品數量不正確', [{ field: 'items', message: '1–20 項' }]);

    const order = await withUniqueCode('O', (orderNo) => db.runTx(async (tx) => {
      // 先讀取全部商品（交易要求先讀後寫）
      const lines = [];
      let total = 0;
      for (const [productId, qty] of wanted) {
        // eslint-disable-next-line no-await-in-loop
        const product = await tx.get('products', productId);
        if (!product || product.active === false) throw new HttpError(404, 'not_found', `找不到商品 ${productId}`);
        if ((product.stock || 0) < qty) throw new HttpError(409, 'out_of_stock', `${product.name} 庫存不足`);
        total += product.price * qty;
        lines.push({ product, qty });
      }
      // 寫入：扣庫存並建立訂單
      lines.forEach(({ product, qty }) => tx.update('products', product.id, { stock: product.stock - qty }));
      const items = lines.map(({ product, qty }) => ({ product_id: product.id, name: product.name, price: product.price, qty }));
      const doc = tx.insert('orders', {
        ...value, items, total, status: 'pending', order_no: orderNo,
      }, orderNo);
      return { doc, total, items };
    }));
    return res.status(201).json({ order_no: order.doc.order_no, total: order.total, status: 'pending', items: order.items });
  }));

  // ---- 互助團體 -------------------------------------------------------
  router.get('/groups', asyncRoute(async (req, res) => {
    res.json({ items: await db.list('groups') });
  }));

  router.post('/groups/:id/signup', idParam('id'), writeLimit, asyncRoute(async (req, res) => {
    const groupId = req.params.id;
    const v = validate(RULES.group_signups, { ...req.body, group_id: groupId });
    if (!v.ok) return bad(res, '報名資料有誤', v.errors);
    const result = await db.runTx(async (tx) => {
      const group = await tx.get('groups', groupId);
      if (!group) throw new HttpError(404, 'not_found', '找不到團體');
      const current = group.signup_count || 0;
      const full = group.capacity > 0 && current >= group.capacity;
      const status = full ? 'waitlist' : 'pending';
      const signup = tx.insert('group_signups', { ...v.value, status });
      if (!full) tx.update('groups', groupId, { signup_count: current + 1 });
      return { signup_id: signup.id, status };
    });
    return res.status(201).json(result);
  }));

  // ---- 友善連結、衛教資源 ---------------------------------------------
  router.get('/links', asyncRoute(async (req, res) => {
    res.json({ items: await db.list('links') });
  }));

  router.get('/resources', asyncRoute(async (req, res) => {
    const { tag, q } = req.query;
    let list = await db.where('resources', 'status', 'published');
    if (tag) list = list.filter((r) => (r.tags || []).includes(String(tag)));
    if (q) {
      const needle = String(q).toLowerCase();
      list = list.filter((r) => `${r.title} ${r.summary || ''}`.toLowerCase().includes(needle));
    }
    res.json({ items: list });
  }));

  router.get('/resources/:id', idParam('id'), asyncRoute(async (req, res) => {
    const r = await db.get('resources', req.params.id);
    if (!r || r.status !== 'published') return res.status(404).json({ error: 'not_found', message: '找不到資源' });
    return res.json(r);
  }));

  // ---- 電子報（雙重確認）與聯絡我們 -------------------------------------
  router.post('/subscriptions', writeLimit, asyncRoute(async (req, res) => {
    const v = validate(RULES.subscribers, req.body);
    if (!v.ok) return bad(res, 'Email 格式有誤', v.errors);
    // 文件 ID 由 Email 雜湊而來，同一信箱不會產生重複訂閱
    const docId = sha256(`sub|${v.value.email.toLowerCase()}`).slice(0, 40);
    const existing = await db.get('subscribers', docId);
    if (existing && existing.status === 'confirmed') return res.json({ status: 'confirmed' });

    const token = crypto.randomBytes(24).toString('hex');
    if (existing) await db.update('subscribers', docId, { status: 'pending', token });
    else await db.set('subscribers', docId, { ...v.value, status: 'pending', token });

    // 確認連結只放在信件中（排入寄信佇列）；正式環境不回傳 token
    await notifier.enqueueMail(
      v.value.email,
      '請確認風城部屋電子報訂閱',
      `您好，請點擊以下連結完成電子報訂閱確認（連結有效期間內有效）：\n${notifier.siteUrl}/confirm.html?token=${token}\n\n若這不是您本人的操作，請忽略此信。`,
    );
    const demo = !isProduction ? { confirm_token_demo: token } : {};
    return res.status(201).json({ status: 'pending', message: '請至信箱點擊確認連結', ...demo });
  }));

  router.post('/subscriptions/confirm', writeLimit, asyncRoute(async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!/^[a-f0-9]{48}$/.test(token)) return bad(res, '確認連結格式不正確', [{ field: 'token', message: '格式' }]);
    const [sub] = await db.where('subscribers', 'token', token);
    if (!sub) return res.status(404).json({ error: 'not_found', message: '確認連結無效' });
    await db.update('subscribers', sub.id, { status: 'confirmed' });
    return res.json({ status: 'confirmed' });
  }));

  router.post('/contact', writeLimit, asyncRoute(async (req, res) => {
    const v = validate(RULES.contacts, req.body);
    if (!v.ok) return bad(res, '表單資料有誤', v.errors);
    await db.insert('contacts', v.value);
    // 管理者信箱只收到「有新表單」的通知，不含訊息內容（個資不外流到信箱）
    await notifier.notifyAdmins('風城部屋：有新的聯絡表單', '有一則新的聯絡表單，請至後台查看。');
    return res.status(201).json({ status: 'received', message: '已收到您的訊息' });
  }));

  // ---- 推播訂閱（前台，受眾 public） -----------------------------------
  router.post('/push/subscribe', writeLimit, asyncRoute(async (req, res) => {
    const sub = validatePushSubscription(req.body);
    await db.set('push_subscriptions', pushDocId('public', sub.endpoint), {
      audience: 'public', endpoint: sub.endpoint, keys: sub.keys,
    });
    return res.status(201).json({ status: 'subscribed' });
  }));

  router.post('/push/unsubscribe', writeLimit, asyncRoute(async (req, res) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
    if (!endpoint.startsWith('https://') || endpoint.length > 500) {
      return bad(res, '推播端點格式不正確', [{ field: 'endpoint', message: 'https 網址' }]);
    }
    await db.remove('push_subscriptions', pushDocId('public', endpoint));
    return res.json({ status: 'unsubscribed' });
  }));

  return router;
}

module.exports = { createPublicRouter, humanCode };
