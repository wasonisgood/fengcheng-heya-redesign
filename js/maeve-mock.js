/* Maeve 示範資料層（純展示模式）
 * 與 server/ 的 API 介面相同，但完全在瀏覽器內運作：
 *  - 讀取 data/demo/homepage.json（首頁快照）與 data/demo/features.json（虛構示範）
 *  - 寫入（預約、報名、諮詢、下單、後台修改）保存在 localStorage，可隨時重設
 *  - 會模擬少量網路延遲，讓載入狀態看起來與真實 API 一致
 * 這裡的商業規則（名額、庫存、候補）是縮小版，正式行為以 server/ 為準。
 */
(function (global) {
  'use strict';

  const STORE_KEY = 'fch-maeve-v3';
  const DEMO_FILES = { home: 'data/demo/homepage.json', feat: 'data/demo/features.json' };
  const COLLECTIONS = [
    'posts', 'events', 'rsvps', 'testing_locations', 'testing_slots', 'appointments',
    'consultations', 'products', 'orders', 'groups', 'group_signups', 'resources',
    'links', 'outreach', 'subscribers', 'contacts', 'site_settings', 'audit',
  ];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nowIso = () => new Date().toISOString();
  const uid = () => (global.crypto && crypto.randomUUID ? crypto.randomUUID() : `id-${Math.random().toString(36).slice(2)}`);
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const humanCode = (prefix) => {
    let s = '';
    for (let i = 0; i < 6; i += 1) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    return `${prefix}-${s}`;
  };
  const TW_ID = /\b[A-Z][12]\d{8}\b/;

  function apiError(status, error, message, extra) {
    const err = new Error(message);
    err.status = status;
    err.data = { error, message, ...(extra || {}) };
    return err;
  }

  async function fetchJson(url) {
    let lastErr;
    for (let i = 0; i < 3; i += 1) {
      try {
        const res = await fetch(i === 0 ? url : `${url}?t=${Date.now()}`);
        if (!res.ok) throw new Error(`無法讀取示範資料（${res.status}）：${url}`);
        return await res.json();
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 400 * (i + 1)));
      }
    }
    throw new Error(`示範資料讀取失敗（${lastErr && lastErr.message}），請重新整理頁面`);
  }

  function buildSeed(home, feat) {
    const c = Object.fromEntries(COLLECTIONS.map((k) => [k, []]));
    const at = nowIso();
    const base = (o) => ({ id: o.id, created_at: at, updated_at: at, ...o });

    home.announcements.forEach((a) => c.posts.push(base({ id: `ann-${a.id}`, type: 'announcement', title: a.title, body: '', tags: [], status: 'published', published_at: null, source_href: a.href })));
    home.press_releases.forEach((p) => c.posts.push(base({ id: `press-${p.id}`, type: 'press', title: p.title, body: '', tags: [], status: 'published', published_at: null, source_href: p.href })));
    home.reports.forEach((r) => c.posts.push(base({ id: `report-${r.id}`, type: 'report', title: r.title, body: '', tags: [], status: 'published', published_at: null, source_href: r.href })));
    home.partner_links.forEach((l, i) => c.links.push(base({ id: `link-${i + 1}`, name: l.name, href: l.href || '', category: '友善連結' })));
    feat.events.forEach((e) => c.events.push(base({ ...e, status: 'published' })));
    feat.testing_locations.forEach((l) => c.testing_locations.push(base({ ...l, active: true })));
    feat.testing_slots.forEach((s) => c.testing_slots.push(base(s)));
    feat.outreach.forEach((o) => c.outreach.push(base(o)));
    feat.products.forEach((p) => c.products.push(base({ ...p, active: true })));
    feat.groups.forEach((g) => c.groups.push(base(g)));
    feat.resources.forEach((r) => c.resources.push(base({ ...r, status: 'published', body: '' })));
    c.site_settings.push(base({
      id: 'site', site: home.site, navigation: home.navigation, banners: home.banners,
      hotlines: home.hotlines, footer: home.footer,
      demo_source: home._meta.source_url, demo_captured_at: home._meta.captured_at,
    }));
    return c;
  }

  async function createMaeveMock(options = {}) {
    const latency = options.latency === undefined ? 120 : options.latency;
    let db = null;

    async function ensureDb() {
      if (db) return db;
      const saved = localStorage.getItem(STORE_KEY);
      if (saved) {
        try { db = JSON.parse(saved); return db; } catch (e) { localStorage.removeItem(STORE_KEY); }
      }
      const [home, feat] = await Promise.all([fetchJson(DEMO_FILES.home), fetchJson(DEMO_FILES.feat)]);
      db = buildSeed(home, feat);
      persist();
      return db;
    }

    function persist() {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); } catch (e) { /* 配額不足時略過 */ }
    }

    const list = (c) => db[c];
    const get = (c, id) => db[c].find((d) => d.id === id) || null;
    const insert = (c, doc) => {
      const at = nowIso();
      const rec = { id: uid(), created_at: at, updated_at: at, ...doc };
      db[c].push(rec);
      persist();
      return rec;
    };
    const update = (c, id, patch) => {
      const d = get(c, id);
      if (!d) return null;
      Object.assign(d, patch, { updated_at: nowIso() });
      persist();
      return d;
    };
    const remove = (c, id) => {
      const i = db[c].findIndex((d) => d.id === id);
      if (i === -1) return false;
      db[c].splice(i, 1);
      persist();
      return true;
    };
    const audit = (action, collection, recordId) => insert('audit', { actor: 'maeve-demo', role: 'demo', action, collection, record_id: recordId, note: null, at: nowIso() });

    const future = (iso) => new Date(iso).getTime() > Date.now();
    const sortBy = (arr, key) => arr.slice().sort((a, b) => new Date(a[key]) - new Date(b[key]));

    async function call(fn) {
      await sleep(latency);
      await ensureDb();
      return fn();
    }

    // ---------------- 公開 API ----------------
    const api = {
      mode: 'mock',

      site: () => call(() => get('site_settings', 'site') || {}),

      home: () => call(() => {
        const site = get('site_settings', 'site') || {};
        const announcements = list('posts').filter((p) => p.type === 'announcement' && p.status === 'published').slice(0, 5);
        const upcoming = sortBy(list('events').filter((e) => e.status === 'published' && future(e.starts_at)), 'starts_at').slice(0, 3);
        return { banners: site.banners || [], announcements, upcoming_events: upcoming, hotlines: site.hotlines || [] };
      }),

      posts: (p = {}) => call(() => {
        let items = list('posts').filter((x) => x.status === 'published');
        if (p.type) items = items.filter((x) => x.type === p.type);
        if (p.q) items = items.filter((x) => `${x.title} ${x.body || ''}`.toLowerCase().includes(String(p.q).toLowerCase()));
        return { items, total: items.length };
      }),

      post: (id) => call(() => {
        const post = get('posts', id);
        if (!post || post.status !== 'published') throw apiError(404, 'not_found', '找不到文章');
        return post;
      }),

      events: (p = {}) => call(() => {
        let items = list('events').filter((e) => e.status === 'published');
        if (p.category) items = items.filter((e) => e.category === p.category);
        return { items: sortBy(items, 'starts_at'), total: items.length };
      }),

      event: (id) => call(() => {
        const ev = get('events', id);
        if (!ev || ev.status !== 'published') throw apiError(404, 'not_found', '找不到活動');
        return ev;
      }),

      rsvp: (id, body) => call(() => {
        const ev = get('events', id);
        if (!ev || ev.status !== 'published') throw apiError(404, 'not_found', '找不到活動');
        if (!future(ev.starts_at)) throw apiError(409, 'event_started', '活動已開始或結束');
        const alias = String((body && body.alias) || '').trim();
        if (!alias) throw apiError(400, 'invalid_argument', '報名資料有誤', { errors: [{ field: 'alias', message: '必填' }] });
        const current = ev.rsvp_count || 0;
        const full = ev.capacity > 0 && current >= ev.capacity;
        const status = full ? 'waitlist' : 'confirmed';
        const rec = insert('rsvps', { event_id: id, alias, contact: (body.contact || '').trim() || null, status });
        if (!full) update('events', id, { rsvp_count: current + 1 });
        return { rsvp_id: rec.id, status };
      }),

      locations: () => call(() => ({ items: list('testing_locations').filter((l) => l.active !== false) })),

      slots: (p = {}) => call(() => {
        let items = list('testing_slots').filter((s) => future(s.starts_at));
        if (p.location_id) items = items.filter((s) => s.location_id === p.location_id);
        if (p.date) {
          items = items.filter((s) => new Date(s.starts_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' }) === p.date);
        }
        return { items: sortBy(items, 'starts_at').map((s) => ({ ...s, available: Math.max(s.capacity - (s.booked || 0), 0) })) };
      }),

      book: (body) => call(() => {
        const slot = get('testing_slots', body && body.slot_id);
        if (!slot) throw apiError(404, 'not_found', '找不到時段');
        if (!future(slot.starts_at)) throw apiError(409, 'slot_past', '此時段已過');
        if ((slot.booked || 0) >= slot.capacity) throw apiError(409, 'slot_full', '此時段已額滿');
        if (body.contact && TW_ID.test(body.contact)) throw apiError(400, 'invalid_argument', '請勿填寫身分證字號等身分資訊');
        update('testing_slots', slot.id, { booked: (slot.booked || 0) + 1 });
        let code = humanCode('A');
        while (list('appointments').some((a) => a.code === code)) code = humanCode('A');
        const appt = insert('appointments', {
          slot_id: slot.id, code, alias: body.alias || null, contact: body.contact || null,
          consent_reminder: !!body.consent_reminder, note: body.note || null, status: 'booked',
        });
        return publicAppointment(appt);
      }),

      appointment: (code) => call(() => {
        const appt = list('appointments').find((a) => a.code === code);
        if (!appt) throw apiError(404, 'not_found', '找不到預約代碼');
        return publicAppointment(appt);
      }),

      cancelAppointment: (code) => call(() => {
        const appt = list('appointments').find((a) => a.code === code);
        if (!appt) throw apiError(404, 'not_found', '找不到預約代碼');
        if (appt.status !== 'booked') throw apiError(409, 'invalid_state', '此預約無法取消');
        const slot = get('testing_slots', appt.slot_id);
        if (slot && slot.booked > 0) update('testing_slots', slot.id, { booked: slot.booked - 1 });
        update('appointments', appt.id, { status: 'cancelled' });
        return publicAppointment(get('appointments', appt.id));
      }),

      outreach: (month) => call(() => ({ items: list('outreach').filter((o) => !month || o.month === month) })),

      consult: (body) => call(() => {
        const msg = String((body && body.message) || '').trim();
        if (!msg) throw apiError(400, 'invalid_argument', '諮詢內容有誤', { errors: [{ field: 'message', message: '必填' }] });
        if (TW_ID.test(msg)) throw apiError(400, 'invalid_argument', '請勿填寫身分證字號等身分資訊');
        let ticket = humanCode('C');
        while (list('consultations').some((c) => c.ticket === ticket)) ticket = humanCode('C');
        insert('consultations', { ticket, topic: body.topic || 'other', message: msg, contact: body.contact || null, status: 'new', replies: [] });
        return { ticket, status: 'new' };
      }),

      consultation: (ticket) => call(() => {
        const c = list('consultations').find((x) => x.ticket === ticket);
        if (!c) throw apiError(404, 'not_found', '找不到單號');
        return {
          ticket: c.ticket, topic: c.topic, status: c.status, message: c.message,
          created_at: c.created_at, replies: (c.replies || []).map((r) => ({ body: r.body, at: r.at })),
        };
      }),

      products: () => call(() => ({ items: list('products').filter((p) => p.active !== false) })),

      order: (body) => call(() => {
        const rawItems = Array.isArray(body && body.items) ? body.items : [];
        if (!rawItems.length) throw apiError(400, 'invalid_argument', '訂單商品數量不正確');
        if (!String((body && body.contact) || '').trim()) throw apiError(400, 'invalid_argument', '請填寫聯絡方式');
        let total = 0;
        const lines = rawItems.map((it) => {
          const p = get('products', it.product_id);
          if (!p || p.active === false) throw apiError(404, 'not_found', `找不到商品 ${it.product_id}`);
          const qty = Number(it.qty);
          if (!Number.isInteger(qty) || qty < 1 || qty > 10) throw apiError(400, 'invalid_argument', '數量需為 1–10 的整數');
          if (p.stock < qty) throw apiError(409, 'out_of_stock', `${p.name} 庫存不足`);
          total += p.price * qty;
          return { product_id: p.id, name: p.name, price: p.price, qty };
        });
        lines.forEach((l) => { const p = get('products', l.product_id); update('products', p.id, { stock: p.stock - l.qty }); });
        const pickup = body.pickup === 'delivery' ? 'delivery' : 'pickup';
        const payment = ['cash', 'online', 'transfer'].includes(body.payment) ? body.payment : 'cash';
        const address = String(body.address || '').trim();
        const last5 = String(body.transfer_last5 || '').trim();
        if (pickup === 'delivery' && !address) throw apiError(400, 'invalid_argument', '郵寄或超商取貨請填寫寄送地址或門市');
        if (payment === 'transfer' && !/^\d{5}$/.test(last5)) throw apiError(400, 'invalid_argument', '選擇轉帳請填寫帳號後五碼');
        let order_no = humanCode('O');
        const rec = insert('orders', { items: lines, name: String(body.name || '').trim() || null, contact: body.contact.trim(), pickup, address: address || null, payment, transfer_last5: payment === 'transfer' ? last5 : null, note: body.note || null, total, status: 'pending', order_no });
        return { order_no: rec.order_no, total, status: rec.status, items: lines };
      }),

      groups: () => call(() => ({ items: list('groups') })),

      signup: (id, body) => call(() => {
        const g = get('groups', id);
        if (!g) throw apiError(404, 'not_found', '找不到團體');
        const alias = String((body && body.alias) || '').trim();
        if (!alias) throw apiError(400, 'invalid_argument', '報名資料有誤', { errors: [{ field: 'alias', message: '必填' }] });
        const current = g.signup_count || 0;
        const full = g.capacity > 0 && current >= g.capacity;
        const status = full ? 'waitlist' : 'pending';
        const rec = insert('group_signups', { group_id: id, alias, contact: body.contact || null, status });
        if (!full) update('groups', id, { signup_count: current + 1 });
        return { signup_id: rec.id, status };
      }),

      links: () => call(() => ({ items: list('links') })),

      resources: (p = {}) => call(() => {
        let items = list('resources').filter((r) => r.status === 'published');
        if (p.tag) items = items.filter((r) => (r.tags || []).includes(p.tag));
        if (p.q) items = items.filter((r) => `${r.title} ${r.summary || ''}`.toLowerCase().includes(String(p.q).toLowerCase()));
        return { items };
      }),

      resource: (id) => call(() => {
        const r = get('resources', id);
        if (!r || r.status !== 'published') throw apiError(404, 'not_found', '找不到資源');
        return r;
      }),

      subscribe: (email) => call(() => {
        const e = String(email || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw apiError(400, 'invalid_argument', 'Email 格式不正確');
        const existing = list('subscribers').find((s) => s.email === e);
        if (existing && existing.status === 'confirmed') return { status: 'confirmed' };
        const token = uid();
        if (existing) update('subscribers', existing.id, { status: 'pending', token });
        else insert('subscribers', { email: e, status: 'pending', token });
        // 示範：真實環境會寄出確認信，不回傳 token；這裡回傳讓前台可以模擬點擊確認連結
        return { status: 'pending', message: '請至信箱點擊確認連結', confirm_token_demo: token };
      }),

      subscribeConfirm: (token) => call(() => {
        const sub = token && list('subscribers').find((s) => s.token === token);
        if (!sub) throw apiError(404, 'not_found', '確認連結無效');
        update('subscribers', sub.id, { status: 'confirmed' });
        return { status: 'confirmed' };
      }),

      contact: (body) => call(() => {
        if (!String((body && body.message) || '').trim()) throw apiError(400, 'invalid_argument', '請填寫訊息');
        insert('contacts', { name: body.name || null, email: body.email || null, message: body.message.trim(), status: 'new' });
        return { status: 'received', message: '已收到您的訊息' };
      }),

      // ---------------- 後台（示範：不驗證權杖） ----------------
      admin: {
        me: () => call(() => ({ role: 'admin' })),
        stats: () => call(() => {
          const count = (c) => list(c).reduce((a, d) => { a[d.status] = (a[d.status] || 0) + 1; return a; }, {});
          const upcomingAppts = list('appointments').filter((a) => {
            const s = get('testing_slots', a.slot_id);
            return a.status === 'booked' && s && future(s.starts_at);
          }).length;
          return {
            consultations: count('consultations'),
            appointments: { ...count('appointments'), upcoming: upcomingAppts },
            orders: count('orders'),
            subscribers: count('subscribers'),
            events_upcoming: list('events').filter((e) => e.status === 'published' && future(e.starts_at)).length,
            contacts_new: list('contacts').filter((c) => c.status === 'new').length,
          };
        }),
        audit: () => call(() => ({ items: list('audit').slice().reverse().slice(0, 100) })),
        list: (_t, collection, p = {}) => call(() => {
          if (!COLLECTIONS.includes(collection)) throw apiError(404, 'not_found', '未知的資料集合');
          let items = list(collection).slice();
          if (p.status) items = items.filter((d) => d.status === p.status);
          if (p.q) items = items.filter((d) => JSON.stringify(d).toLowerCase().includes(String(p.q).toLowerCase()));
          items.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
          return { items, total: items.length, page: 1, limit: items.length };
        }),
        create: (_t, collection, body) => call(() => {
          const rec = insert(collection, { ...body });
          audit('create', collection, rec.id);
          return rec;
        }),
        update: (_t, collection, id, body) => call(() => {
          const rec = update(collection, id, { ...body });
          if (!rec) throw apiError(404, 'not_found', '找不到資料');
          audit('update', collection, id);
          return rec;
        }),
        remove: (_t, collection, id) => call(() => {
          if (collection === 'appointments' || collection === 'consultations') throw apiError(409, 'soft_delete_only', '請改用狀態變更');
          remove(collection, id);
          audit('delete', collection, id);
          return null;
        }),
        // path 例："consultations/<id>/reply"、"appointments/<id>/status"、"orders/<id>/status"、"posts/<id>/publish"
        action: (_t, path, body = {}) => call(() => {
          const [collection, id, verb] = path.split('/');
          if (collection === 'consultations' && verb === 'reply') {
            const c = get('consultations', id);
            if (!c) throw apiError(404, 'not_found', '找不到諮詢');
            const replies = [...(c.replies || []), { body: body.body, at: nowIso() }];
            audit('reply', collection, id);
            return update('consultations', id, { replies, status: 'replied' });
          }
          if (collection === 'appointments' && verb === 'status') {
            const a = get('appointments', id);
            if (!a) throw apiError(404, 'not_found', '找不到預約');
            if (a.status === 'booked' && body.status === 'cancelled') {
              const s = get('testing_slots', a.slot_id);
              if (s && s.booked > 0) update('testing_slots', s.id, { booked: s.booked - 1 });
            }
            audit(`appointment_${body.status}`, collection, id);
            return update('appointments', id, { status: body.status });
          }
          if (collection === 'orders' && verb === 'status') {
            const o = get('orders', id);
            if (!o) throw apiError(404, 'not_found', '找不到訂單');
            if (o.status !== 'cancelled' && body.status === 'cancelled') {
              (o.items || []).forEach((line) => { const p = get('products', line.product_id); if (p) update('products', p.id, { stock: p.stock + line.qty }); });
            }
            audit(`order_${body.status}`, collection, id);
            return update('orders', id, { status: body.status });
          }
          if (collection === 'posts' && verb === 'publish') {
            audit('publish', collection, id);
            return update('posts', id, { status: 'published', published_at: nowIso() });
          }
          throw apiError(404, 'not_found', '未知的後台動作');
        }),
      },

      // 示範工具：重設為初始示範資料
      reset: () => { localStorage.removeItem(STORE_KEY); db = null; return ensureDb().then(() => true); },
    };

    function publicAppointment(a) {
      const slot = get('testing_slots', a.slot_id);
      const loc = slot ? get('testing_locations', slot.location_id) : null;
      return {
        code: a.code,
        status: a.status,
        starts_at: slot ? slot.starts_at : null,
        location: loc ? { id: loc.id, name: loc.name, address: loc.address } : null,
        created_at: a.created_at,
      };
    }

    await ensureDb();
    return api;
  }

  global.createMaeveMock = createMaeveMock;
})(window);
