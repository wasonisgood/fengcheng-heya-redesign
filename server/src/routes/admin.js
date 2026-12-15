'use strict';
/**
 * 後台 API（需 Bearer 權杖）。基礎路徑：/api/v1/admin
 * 角色：admin（全部）、editor（內容與商店）、counselor（諮詢與預約）
 * 每一次寫入都會寫入 audit 稽核紀錄（不含完整權杖與個資內容）。
 */
const express = require('express');
const { validate, RULES, ADMIN_COLLECTIONS } = require('../schema');
const { requireAdmin, requireRoleFor } = require('../middleware');

const PROTECTED_FROM_CREATE = ['appointments', 'orders']; // 需走前台流程，避免繞過容量與庫存檢查
const STATUS_FLOWS = {
  appointments: ['booked', 'cancelled', 'completed', 'no_show'],
  orders: ['pending', 'paid', 'shipped', 'cancelled'],
};

function audit(store, req, action, collection, recordId, note) {
  store.insert('audit', {
    actor: req.actor,
    role: req.role,
    action,
    collection,
    record_id: recordId,
    note: note || null,
    at: new Date().toISOString(),
  });
}

function createAdminRouter({ store, tokens }) {
  const router = express.Router();
  router.use(requireAdmin(tokens));

  // 權限與集合存在性共用一個 middleware：角色必須在 ADMIN_COLLECTIONS[name] 內
  function collectionAccess(req, res, next) {
    const name = req.params.collection;
    const allowed = ADMIN_COLLECTIONS[name];
    if (!allowed) return res.status(404).json({ error: 'not_found', message: '未知的資料集合' });
    if (!allowed.includes(req.role)) return res.status(403).json({ error: 'forbidden', message: '此角色無權操作該資料' });
    return next();
  }

  router.get('/me', (req, res) => res.json({ role: req.role }));

  router.get('/stats', (req, res) => {
    const now = Date.now();
    const byStatus = (name) => store.list(name).reduce((acc, d) => {
      acc[d.status] = (acc[d.status] || 0) + 1;
      return acc;
    }, {});
    const upcomingAppointments = store.list('appointments').filter((a) => {
      if (a.status !== 'booked') return false;
      const slot = store.get('testing_slots', a.slot_id);
      return slot && new Date(slot.starts_at).getTime() > now;
    }).length;
    res.json({
      consultations: byStatus('consultations'),
      appointments: { ...byStatus('appointments'), upcoming: upcomingAppointments },
      orders: byStatus('orders'),
      subscribers: byStatus('subscribers'),
      events_upcoming: store.list('events').filter((e) => e.status === 'published' && new Date(e.starts_at).getTime() > now).length,
      contacts_new: store.find('contacts', (c) => c.status === 'new').length,
    });
  });

  router.get('/audit', requireRoleFor(['admin']), (req, res) => {
    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
    res.json({ items: store.list('audit').slice().reverse().slice(0, limit) });
  });

  // ---- 特殊流程（有業務規則的端點） --------------------------------------
  router.post('/consultations/:id/reply', requireRoleFor(ADMIN_COLLECTIONS.consultations), (req, res) => {
    const c = store.get('consultations', req.params.id);
    if (!c) return res.status(404).json({ error: 'not_found', message: '找不到諮詢' });
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 2000) return res.status(400).json({ error: 'invalid_argument', message: '回覆內容為 1–2000 字' });
    const replies = [...(c.replies || []), { body, at: new Date().toISOString() }];
    store.update('consultations', c.id, { replies, status: 'replied' });
    audit(store, req, 'reply', 'consultations', c.id);
    return res.json(store.get('consultations', c.id));
  });

  router.post('/appointments/:id/status', requireRoleFor(ADMIN_COLLECTIONS.appointments), (req, res) => {
    const appt = store.get('appointments', req.params.id);
    if (!appt) return res.status(404).json({ error: 'not_found', message: '找不到預約' });
    const next = req.body?.status;
    if (!STATUS_FLOWS.appointments.includes(next)) return res.status(400).json({ error: 'invalid_argument', message: '狀態不正確' });
    // 由 booked 改為取消 / 未到時，釋放時段名額
    if (appt.status === 'booked' && (next === 'cancelled' || next === 'no_show')) {
      const slot = store.get('testing_slots', appt.slot_id);
      if (slot && slot.booked > 0 && next === 'cancelled') store.update('testing_slots', slot.id, { booked: slot.booked - 1 });
    }
    store.update('appointments', appt.id, { status: next });
    audit(store, req, `appointment_${next}`, 'appointments', appt.id);
    return res.json(store.get('appointments', appt.id));
  });

  router.post('/orders/:id/status', requireRoleFor(ADMIN_COLLECTIONS.orders), (req, res) => {
    const order = store.get('orders', req.params.id);
    if (!order) return res.status(404).json({ error: 'not_found', message: '找不到訂單' });
    const next = req.body?.status;
    if (!STATUS_FLOWS.orders.includes(next)) return res.status(400).json({ error: 'invalid_argument', message: '狀態不正確' });
    // 取消且原本未取消的訂單，把庫存加回
    if (order.status !== 'cancelled' && next === 'cancelled') {
      (order.items || []).forEach((line) => {
        const p = store.get('products', line.product_id);
        if (p) store.update('products', p.id, { stock: p.stock + line.qty });
      });
    }
    store.update('orders', order.id, { status: next });
    audit(store, req, `order_${next}`, 'orders', order.id);
    return res.json(store.get('orders', order.id));
  });

  router.post('/posts/:id/publish', requireRoleFor(ADMIN_COLLECTIONS.posts), (req, res) => {
    const post = store.get('posts', req.params.id);
    if (!post) return res.status(404).json({ error: 'not_found', message: '找不到文章' });
    store.update('posts', post.id, { status: 'published', published_at: new Date().toISOString() });
    audit(store, req, 'publish', 'posts', post.id);
    return res.json(store.get('posts', post.id));
  });

  // ---- 通用 CRUD ------------------------------------------------------
  router.get('/:collection', collectionAccess, (req, res) => {
    const name = req.params.collection;
    const { status, q, limit, page } = req.query;
    let list = store.list(name).slice();
    if (status) list = list.filter((d) => d.status === status);
    if (q) {
      const needle = String(q).toLowerCase();
      list = list.filter((d) => JSON.stringify(d).toLowerCase().includes(needle));
    }
    list.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    const size = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    const p = Math.max(parseInt(page, 10) || 1, 1);
    res.json({ items: list.slice((p - 1) * size, p * size), total: list.length, page: p, limit: size });
  });

  router.get('/:collection/:id', collectionAccess, (req, res) => {
    const doc = store.get(req.params.collection, req.params.id);
    if (!doc) return res.status(404).json({ error: 'not_found', message: '找不到資料' });
    return res.json(doc);
  });

  router.post('/:collection', collectionAccess, (req, res) => {
    const name = req.params.collection;
    if (PROTECTED_FROM_CREATE.includes(name)) {
      return res.status(409).json({ error: 'use_public_flow', message: '請使用前台流程建立，以確保容量與庫存檢查' });
    }
    const v = validate(RULES[name], req.body);
    if (!v.ok) return res.status(400).json({ error: 'invalid_argument', message: '資料有誤', errors: v.errors });
    const doc = store.insert(name, v.value);
    audit(store, req, 'create', name, doc.id);
    return res.status(201).json(doc);
  });

  router.patch('/:collection/:id', collectionAccess, (req, res) => {
    const name = req.params.collection;
    if (!store.get(name, req.params.id)) return res.status(404).json({ error: 'not_found', message: '找不到資料' });
    const v = validate(RULES[name], req.body, { partial: true });
    if (!v.ok) return res.status(400).json({ error: 'invalid_argument', message: '資料有誤', errors: v.errors });
    // 計數、庫存與狀態機欄位不允許經由通用 PATCH 改寫，需走專用端點（避免名額/庫存不一致）
    const READONLY = {
      testing_slots: ['booked'],
      events: ['rsvp_count'],
      groups: ['signup_count'],
      appointments: ['status', 'code', 'slot_id'],
      orders: ['status', 'items', 'total', 'order_no'],
      consultations: ['replies', 'ticket'],
    };
    (READONLY[name] || []).forEach((k) => { delete v.value[k]; });
    const doc = store.update(name, req.params.id, v.value);
    audit(store, req, 'update', name, req.params.id);
    return res.json(doc);
  });

  router.delete('/:collection/:id', collectionAccess, (req, res) => {
    const name = req.params.collection;
    if (name === 'appointments' || name === 'consultations') {
      // 個資與諮詢紀錄不可直接刪除，改為狀態變更以保留稽核
      return res.status(409).json({ error: 'soft_delete_only', message: '請改用狀態變更（取消或結案）' });
    }
    if (!store.remove(name, req.params.id)) return res.status(404).json({ error: 'not_found', message: '找不到資料' });
    audit(store, req, 'delete', name, req.params.id);
    return res.status(204).end();
  });

  return router;
}

module.exports = { createAdminRouter };
