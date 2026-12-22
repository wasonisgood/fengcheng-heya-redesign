'use strict';
/**
 * 後台 API（需 Bearer 權杖）。基礎路徑：/api/v1/admin
 * 角色：admin（全部）、editor（內容與商店）、counselor（諮詢與預約）
 * 每一次寫入都會寫入 audit 稽核紀錄（不含權杖與個資內容）。
 */
const express = require('express');
const { validate, RULES, ADMIN_COLLECTIONS } = require('../schema');
const { HttpError } = require('../db');
const { requireAdmin, requireRoleFor, asyncRoute, isSafeId, rateLimit } = require('../middleware');
const { ROLES, normalizeEmail, normalizePhone, staffDocId } = require('../auth');
const { createNotifier, validatePushSubscription, pushDocId } = require('../notify');

const PROTECTED_FROM_CREATE = ['appointments', 'orders']; // 需走前台流程，避免繞過容量與庫存檢查
const APPOINTMENT_STATUSES = ['booked', 'cancelled', 'completed', 'no_show'];
const ORDER_STATUSES = ['pending', 'paid', 'shipped', 'cancelled'];
// 計數與狀態欄位不允許經由通用 PATCH 改寫（避免名額 / 庫存不一致）
const READONLY = {
  testing_slots: ['booked'],
  events: ['rsvp_count'],
  groups: ['signup_count'],
  appointments: ['status', 'code', 'slot_id'],
  orders: ['status', 'items', 'total', 'order_no'],
  consultations: ['replies', 'ticket'],
};

function audit(db, req, action, collection, recordId) {
  return db.insert('audit', {
    actor: req.actor,
    role: req.role,
    action,
    collection,
    record_id: recordId,
    at: new Date().toISOString(),
  });
}

function createAdminRouter({ db, tokens, notifier = createNotifier({ db }), verifyIdToken }) {
  const router = express.Router();
  const writeLimit = rateLimit({ db, windowMs: 60_000, max: 60 });
  router.use(requireAdmin(tokens, { db, verifyIdToken }));

  const idCheck = (req, res, next) => (isSafeId(req.params.id)
    ? next()
    : res.status(400).json({ error: 'invalid_argument', message: '編號格式不正確' }));

  /** 集合存在且角色有權限 */
  function collectionAccess(req, res, next) {
    const name = req.params.collection;
    const allowed = ADMIN_COLLECTIONS[name];
    if (!allowed) return res.status(404).json({ error: 'not_found', message: '未知的資料集合' });
    if (!allowed.includes(req.role)) return res.status(403).json({ error: 'forbidden', message: '此角色無權操作該資料' });
    return next();
  }

  router.get('/me', (req, res) => res.json({ role: req.role }));

  router.get('/stats', asyncRoute(async (req, res) => {
    const now = Date.now();
    const byStatus = (rows) => rows.reduce((acc, d) => {
      acc[d.status] = (acc[d.status] || 0) + 1;
      return acc;
    }, {});
    const appointments = await db.list('appointments');
    const slots = new Map((await db.list('testing_slots')).map((s) => [s.id, s]));
    const upcoming = appointments.filter((a) => {
      if (a.status !== 'booked') return false;
      const slot = slots.get(a.slot_id);
      return slot && new Date(slot.starts_at).getTime() > now;
    }).length;
    const events = await db.list('events');
    const contacts = await db.list('contacts');
    res.json({
      consultations: byStatus(await db.list('consultations')),
      appointments: { ...byStatus(appointments), upcoming },
      orders: byStatus(await db.list('orders')),
      subscribers: byStatus(await db.list('subscribers')),
      events_upcoming: events.filter((e) => e.status === 'published' && new Date(e.starts_at).getTime() > now).length,
      contacts_new: contacts.filter((c) => c.status === 'new').length,
    });
  }));

  // ---- 員工名單（帳號登入的授權來源）：只有管理員可以管理 ---------------
  const staffView = (d) => ({
    id: d.id, email: d.email, phone: d.phone, name: d.name || '', role: d.role, active: d.active !== false, created_at: d.created_at,
  });
  const adminCount = async () => (await db.list('staff')).filter((s) => s.role === 'admin' && s.active !== false).length;

  router.get('/staff', requireRoleFor(['admin']), asyncRoute(async (req, res) => {
    const items = (await db.list('staff')).map(staffView).sort((a, b) => a.email.localeCompare(b.email));
    res.json({ items });
  }));

  router.post('/staff', requireRoleFor(['admin']), writeLimit, asyncRoute(async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) return res.status(400).json({ error: 'invalid_argument', message: '請輸入正確的 Email' });
    const phone = normalizePhone(req.body?.phone);
    if (!phone) return res.status(400).json({ error: 'invalid_argument', message: '請輸入台灣手機（09 開頭 10 碼）' });
    const role = req.body?.role;
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'invalid_argument', message: '角色必須是 admin、editor 或 counselor' });
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length > 40) return res.status(400).json({ error: 'invalid_argument', message: '姓名最多 40 字' });
    const id = staffDocId(`email:${email}`);
    if (await db.get('staff', id)) return res.status(409).json({ error: 'conflict', message: '此 Email 已在名單中' });
    if ((await db.where('staff', 'phone', phone)).length) return res.status(409).json({ error: 'conflict', message: '此手機已在名單中' });
    const doc = { email, phone, name, role, active: true, created_at: new Date().toISOString() };
    await db.set('staff', id, doc);
    await audit(db, req, 'staff_invite', 'staff', id);
    return res.status(201).json(staffView({ id, ...doc }));
  }));

  router.patch('/staff/:id', requireRoleFor(['admin']), writeLimit, idCheck, asyncRoute(async (req, res) => {
    const current = await db.get('staff', req.params.id);
    if (!current) return res.status(404).json({ error: 'not_found', message: '找不到此人員' });
    const patch = {};
    if (req.body?.role !== undefined) {
      if (!ROLES.includes(req.body.role)) return res.status(400).json({ error: 'invalid_argument', message: '角色不正確' });
      patch.role = req.body.role;
    }
    if (req.body?.active !== undefined) {
      if (typeof req.body.active !== 'boolean') return res.status(400).json({ error: 'invalid_argument', message: 'active 必須是 true 或 false' });
      patch.active = req.body.active;
    }
    if (typeof req.body?.name === 'string') {
      if (req.body.name.trim().length > 40) return res.status(400).json({ error: 'invalid_argument', message: '姓名最多 40 字' });
      patch.name = req.body.name.trim();
    }
    if (Object.keys(patch).length === 0) return res.status(400).json({ error: 'invalid_argument', message: '沒有可更新的欄位' });
    // 防止把自己鎖在門外，以及讓系統沒有管理員
    const losesAdmin = current.role === 'admin' && current.active !== false
      && ((patch.role && patch.role !== 'admin') || patch.active === false);
    if (losesAdmin && req.staffId === current.id) {
      return res.status(409).json({ error: 'conflict', message: '不能移除或降級自己的管理員權限' });
    }
    if (losesAdmin && (await adminCount()) <= 1) {
      return res.status(409).json({ error: 'conflict', message: '至少需要保留一位管理員' });
    }
    const updated = await db.update('staff', current.id, patch);
    await audit(db, req, 'staff_update', 'staff', current.id);
    return res.json(staffView(updated));
  }));

  router.delete('/staff/:id', requireRoleFor(['admin']), writeLimit, idCheck, asyncRoute(async (req, res) => {
    const current = await db.get('staff', req.params.id);
    if (!current) return res.status(404).json({ error: 'not_found', message: '找不到此人員' });
    if (req.staffId === current.id) return res.status(409).json({ error: 'conflict', message: '不能刪除自己' });
    if (current.role === 'admin' && current.active !== false && (await adminCount()) <= 1) {
      return res.status(409).json({ error: 'conflict', message: '至少需要保留一位管理員' });
    }
    await db.remove('staff', current.id);
    await audit(db, req, 'staff_remove', 'staff', current.id);
    return res.status(204).end();
  }));

  router.get('/audit', requireRoleFor(['admin']), asyncRoute(async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
    res.json({ items: await db.recent('audit', limit) });
  }));

  // ---- 推播：後台（員工）訂閱與公告發送 ---------------------------------
  router.post('/push/subscribe', writeLimit, asyncRoute(async (req, res) => {
    const sub = validatePushSubscription(req.body);
    await db.set('push_subscriptions', pushDocId('staff', sub.endpoint), {
      audience: 'staff', endpoint: sub.endpoint, keys: sub.keys, role: req.role,
    });
    return res.status(201).json({ status: 'subscribed' });
  }));

  router.post('/push/unsubscribe', writeLimit, asyncRoute(async (req, res) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
    if (!endpoint.startsWith('https://') || endpoint.length > 500) {
      return res.status(400).json({ error: 'invalid_argument', message: '推播端點格式不正確' });
    }
    await db.remove('push_subscriptions', pushDocId('staff', endpoint));
    return res.json({ status: 'unsubscribed' });
  }));

  router.post('/push/send', requireRoleFor(['admin', 'editor']), writeLimit, asyncRoute(async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '/';
    const audience = req.body?.audience === 'staff' ? 'staff' : 'public';
    if (!title || title.length > 80) return res.status(400).json({ error: 'invalid_argument', message: '標題為 1–80 字' });
    if (!body || body.length > 200) return res.status(400).json({ error: 'invalid_argument', message: '內容為 1–200 字' });
    if (!/^\/[^\s]{0,199}$/.test(url) || url.startsWith('//')) {
      return res.status(400).json({ error: 'invalid_argument', message: '連結必須是本站相對路徑，例如 /index.html' });
    }
    // 員工受眾只允許管理員發送，避免編輯誤發內部提醒
    if (audience === 'staff' && req.role !== 'admin') {
      return res.status(403).json({ error: 'forbidden', message: '只有管理員可以發送給後台人員' });
    }
    const result = await notifier.pushTo(audience, { title, body, url });
    await audit(db, req, 'push_send', 'push_subscriptions', audience);
    return res.json(result);
  }));

  // ---- 特殊流程（有業務規則） -------------------------------------------
  router.post('/consultations/:id/reply', idCheck, requireRoleFor(ADMIN_COLLECTIONS.consultations), asyncRoute(async (req, res) => {
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 2000) return res.status(400).json({ error: 'invalid_argument', message: '回覆內容為 1–2000 字' });
    const updated = await db.runTx(async (tx) => {
      const c = await tx.get('consultations', req.params.id);
      if (!c) throw new HttpError(404, 'not_found', '找不到諮詢');
      const replies = [...(c.replies || []), { body, at: new Date().toISOString() }];
      tx.update('consultations', c.id, { replies, status: 'replied' });
      return { ...c, replies, status: 'replied' };
    });
    await audit(db, req, 'reply', 'consultations', req.params.id);
    return res.json(updated);
  }));

  router.post('/appointments/:id/status', idCheck, requireRoleFor(ADMIN_COLLECTIONS.appointments), asyncRoute(async (req, res) => {
    const next = req.body?.status;
    if (!APPOINTMENT_STATUSES.includes(next)) return res.status(400).json({ error: 'invalid_argument', message: '狀態不正確' });
    const updated = await db.runTx(async (tx) => {
      const appt = await tx.get('appointments', req.params.id);
      if (!appt) throw new HttpError(404, 'not_found', '找不到預約');
      // 由 booked 改為取消時釋放時段名額
      if (appt.status === 'booked' && next === 'cancelled') {
        const slot = await tx.get('testing_slots', appt.slot_id);
        if (slot && (slot.booked || 0) > 0) tx.update('testing_slots', slot.id, { booked: slot.booked - 1 });
      }
      tx.update('appointments', appt.id, { status: next });
      return { ...appt, status: next };
    });
    await audit(db, req, `appointment_${next}`, 'appointments', req.params.id);
    return res.json(updated);
  }));

  router.post('/orders/:id/status', idCheck, requireRoleFor(ADMIN_COLLECTIONS.orders), asyncRoute(async (req, res) => {
    const next = req.body?.status;
    if (!ORDER_STATUSES.includes(next)) return res.status(400).json({ error: 'invalid_argument', message: '狀態不正確' });
    const updated = await db.runTx(async (tx) => {
      const order = await tx.get('orders', req.params.id);
      if (!order) throw new HttpError(404, 'not_found', '找不到訂單');
      // 由非取消改為取消時，庫存加回
      if (order.status !== 'cancelled' && next === 'cancelled') {
        for (const line of order.items || []) {
          // eslint-disable-next-line no-await-in-loop
          const p = await tx.get('products', line.product_id);
          if (p) tx.update('products', p.id, { stock: (p.stock || 0) + line.qty });
        }
      }
      tx.update('orders', order.id, { status: next });
      return { ...order, status: next };
    });
    await audit(db, req, `order_${next}`, 'orders', req.params.id);
    return res.json(updated);
  }));

  router.post('/posts/:id/publish', idCheck, requireRoleFor(ADMIN_COLLECTIONS.posts), asyncRoute(async (req, res) => {
    const post = await db.update('posts', req.params.id, { status: 'published', published_at: new Date().toISOString() });
    if (!post) return res.status(404).json({ error: 'not_found', message: '找不到文章' });
    await audit(db, req, 'publish', 'posts', req.params.id);
    return res.json(post);
  }));

  // ---- 通用 CRUD ------------------------------------------------------
  router.get('/:collection', collectionAccess, asyncRoute(async (req, res) => {
    const name = req.params.collection;
    const { status, q, limit, page } = req.query;
    let list = status ? await db.where(name, 'status', String(status)) : await db.list(name);
    if (q) {
      const needle = String(q).toLowerCase();
      list = list.filter((d) => JSON.stringify(d).toLowerCase().includes(needle));
    }
    list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const size = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    const p = Math.max(parseInt(page, 10) || 1, 1);
    res.json({ items: list.slice((p - 1) * size, p * size), total: list.length, page: p, limit: size });
  }));

  router.get('/:collection/:id', collectionAccess, idCheck, asyncRoute(async (req, res) => {
    const doc = await db.get(req.params.collection, req.params.id);
    if (!doc) return res.status(404).json({ error: 'not_found', message: '找不到資料' });
    return res.json(doc);
  }));

  router.post('/:collection', collectionAccess, asyncRoute(async (req, res) => {
    const name = req.params.collection;
    if (PROTECTED_FROM_CREATE.includes(name)) {
      return res.status(409).json({ error: 'use_public_flow', message: '請使用前台流程建立，以確保容量與庫存檢查' });
    }
    const v = validate(RULES[name], req.body);
    if (!v.ok) return res.status(400).json({ error: 'invalid_argument', message: '資料有誤', errors: v.errors });
    const doc = await db.insert(name, v.value);
    await audit(db, req, 'create', name, doc.id);
    return res.status(201).json(doc);
  }));

  router.patch('/:collection/:id', collectionAccess, idCheck, asyncRoute(async (req, res) => {
    const name = req.params.collection;
    if (!(await db.get(name, req.params.id))) return res.status(404).json({ error: 'not_found', message: '找不到資料' });
    const v = validate(RULES[name], req.body, { partial: true });
    if (!v.ok) return res.status(400).json({ error: 'invalid_argument', message: '資料有誤', errors: v.errors });
    (READONLY[name] || []).forEach((k) => { delete v.value[k]; });
    if (Object.keys(v.value).length === 0) {
      return res.status(400).json({ error: 'invalid_argument', message: '沒有可更新的欄位' });
    }
    const doc = await db.update(name, req.params.id, v.value);
    await audit(db, req, 'update', name, req.params.id);
    return res.json(doc);
  }));

  router.delete('/:collection/:id', collectionAccess, idCheck, asyncRoute(async (req, res) => {
    const name = req.params.collection;
    if (name === 'appointments' || name === 'consultations') {
      // 個資與諮詢紀錄不可直接刪除，改用狀態變更以保留稽核
      return res.status(409).json({ error: 'soft_delete_only', message: '請改用狀態變更（取消或結案）' });
    }
    if (!(await db.remove(name, req.params.id))) return res.status(404).json({ error: 'not_found', message: '找不到資料' });
    await audit(db, req, 'delete', name, req.params.id);
    return res.status(204).end();
  }));

  return router;
}

module.exports = { createAdminRouter };
