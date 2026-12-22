/* 遠端 API 客戶端（apiMode = "remote" 時使用）。
 * 方法名稱與 js/maeve-mock.js 完全相同，前端頁面不需要知道資料來源。
 */
(function (global) {
  'use strict';

  function qs(params) {
    if (!params) return '';
    const s = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
    ).toString();
    return s ? `?${s}` : '';
  }

  const V = global.FCHValidate;

  function createRemoteClient(base) {
    const root = String(base || '').replace(/\/$/, '');

    async function request(method, path, { body, token, params } = {}) {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${root}${path}${qs(params)}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = res.status === 204 ? '' : await res.text();
      const data = text ? JSON.parse(text) : null;
      if (!res.ok) {
        const err = new Error((data && data.message) || `請求失敗（${res.status}）`);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    }

    const get = (path, params) => request('GET', path, { params });
    const post = (path, body) => request('POST', path, { body });

    return {
      mode: 'remote',

      // 公開
      site: () => get('/site'),
      home: () => get('/home'),
      posts: (p) => get('/posts', p),
      post: (id) => get(`/posts/${encodeURIComponent(id)}`),
      events: (p) => get('/events', p),
      event: (id) => get(`/events/${encodeURIComponent(id)}`),
      rsvp: (id, body) => post(`/events/${encodeURIComponent(V.safeId(id, '活動編號'))}/rsvp`, V.rsvp(body || {})),
      locations: () => get('/testing/locations'),
      slots: (p) => get('/testing/slots', p),
      book: (body) => post('/testing/appointments', V.appointment(body || {})),
      appointment: (code) => get(`/testing/appointments/${encodeURIComponent(V.code(code, 'appointment', '預約代碼'))}`),
      cancelAppointment: (code) => post(`/testing/appointments/${encodeURIComponent(V.code(code, 'appointment', '預約代碼'))}/cancel`),
      outreach: (month) => get('/outreach', { month }),
      consult: (body) => post('/consultations', V.consult(body || {})),
      consultation: (ticket) => get(`/consultations/${encodeURIComponent(V.code(ticket, 'consultation', '諮詢單號'))}`),
      products: () => get('/products'),
      order: (body) => post('/orders', V.order(body || {})),
      groups: () => get('/groups'),
      signup: (id, body) => post(`/groups/${encodeURIComponent(V.safeId(id, '團體編號'))}/signup`, V.signup(body || {})),
      resources: (p) => get('/resources', p),
      resource: (id) => get(`/resources/${encodeURIComponent(id)}`),
      links: () => get('/links'),
      subscribe: (email) => post('/subscriptions', V.subscribe({ email })),
      subscribeConfirm: (token) => post('/subscriptions/confirm', { token: String(token || '') }),
      // 示範資料重設只在 mock 模式有效；遠端模式不做任何事
      reset: () => Promise.resolve(false),
      contact: (body) => post('/contact', V.contact(body || {})),

      // 後台（需要權杖）
      admin: {
        me: (token) => request('GET', '/admin/me', { token }),
        stats: (token) => request('GET', '/admin/stats', { token }),
        audit: (token) => request('GET', '/admin/audit', { token }),
        list: (token, collection, params) => request('GET', `/admin/${collection}`, { token, params }),
        create: (token, collection, body) => request('POST', `/admin/${collection}`, { token, body }),
        update: (token, collection, id, body) => request('PATCH', `/admin/${collection}/${id}`, { token, body }),
        remove: (token, collection, id) => request('DELETE', `/admin/${collection}/${id}`, { token }),
        action: (token, path, body) => request('POST', `/admin/${path}`, { token, body }),
        // 人員與權限（只有管理員）
        staff: (token) => request('GET', '/admin/staff', { token }),
        staffInvite: (token, body) => request('POST', '/admin/staff', { token, body }),
        staffUpdate: (token, id, body) => request('PATCH', `/admin/staff/${id}`, { token, body }),
        staffRemove: (token, id) => request('DELETE', `/admin/staff/${id}`, { token }),
      },
    };
  }

  global.createRemoteClient = createRemoteClient;
})(window);
