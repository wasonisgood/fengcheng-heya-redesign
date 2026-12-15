/* 後台管理介面。與前台共用 api.js / maeve-mock.js 的方法。
 * 權限在前端只做顯示控制；真正的權限檢查在後端（server/src/middleware.js）。
 */
(function () {
  'use strict';

  const cfg = window.APP_CONFIG || {};
  const mode = cfg.apiMode === 'remote' ? 'remote' : 'mock';
  const TOKEN_KEY = 'fch-admin-token';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) : '—');
  const TEXT = {
    new: '新進', in_progress: '處理中', replied: '已回覆', closed: '已結案',
    booked: '已預約', cancelled: '已取消', completed: '已完成', no_show: '未到',
    pending: '待處理', paid: '已付款', shipped: '已寄出', published: '已發布', draft: '草稿', archived: '封存',
  };

  let api = null;
  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let role = null;
  let currentTab = 'stats';

  const ROLE_TABS = {
    stats: ['admin', 'editor', 'counselor'],
    consultations: ['admin', 'counselor'],
    appointments: ['admin', 'counselor'],
    orders: ['admin', 'editor'],
    posts: ['admin', 'editor'],
    products: ['admin', 'editor'],
    audit: ['admin'],
  };

  function toast(msg, err) {
    const t = document.createElement('div');
    t.className = `notice ${err ? 'err' : 'ok'}`;
    t.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:50;max-width:360px';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2800);
  }
  const errMsg = (e) => (e && e.message) || '操作失敗';

  function showLogin(show) {
    $('#login').hidden = !show;
    $('#console').hidden = show;
    $('#logout').hidden = show || mode === 'mock';
  }

  function visibleTabs() {
    document.querySelectorAll('[data-tab]').forEach((b) => {
      b.hidden = !(ROLE_TABS[b.dataset.tab] || []).includes(role);
    });
  }

  function setTab(name) {
    currentTab = name;
    document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === name)));
    loadPanel();
  }

  /* ---------- 各面板 ---------- */
  const panels = {};

  panels.stats = async () => {
    const s = await api.admin.stats(token);
    const tile = (label, v) => `<div class="stat"><span class="muted">${esc(label)}</span><strong>${esc(v)}</strong></div>`;
    const sumOf = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
    return `<h2>概覽</h2><div class="stat-grid">
      ${tile('新進諮詢', (s.consultations && s.consultations.new) || 0)}
      ${tile('未來預約', (s.appointments && s.appointments.upcoming) || 0)}
      ${tile('待處理訂單', (s.orders && s.orders.pending) || 0)}
      ${tile('電子報（已確認）', (s.subscribers && s.subscribers.confirmed) || 0)}
      ${tile('近期活動', s.events_upcoming || 0)}
      ${tile('新進聯絡', s.contacts_new || 0)}
      ${tile('諮詢總數', sumOf(s.consultations))}
      ${tile('預約總數', sumOf(Object.fromEntries(Object.entries(s.appointments || {}).filter(([k]) => k !== 'upcoming'))))}
    </div>
    <p class="muted" style="margin-top:12px">數字來自後端統計端點 /admin/stats。</p>`;
  };

  panels.consultations = async () => {
    const { items } = await api.admin.list(token, 'consultations', {});
    const rows = items.map((c) => `
      <tr>
        <td><strong>${esc(c.ticket)}</strong><div class="muted">${fmt(c.created_at)}</div></td>
        <td>${esc(c.topic)}</td>
        <td><span class="status">${esc(TEXT[c.status] || c.status)}</span></td>
        <td style="max-width:360px">${esc(c.message)}
          ${(c.replies || []).map((r) => `<div class="notice" style="margin-top:6px">${esc(r.body)}<div class="meta">${fmt(r.at)}</div></div>`).join('')}
          ${c.contact ? `<div class="muted">聯絡：${esc(c.contact)}</div>` : ''}</td>
        <td>
          <details><summary>回覆</summary>
            <form class="stack" data-form="reply" data-id="${esc(c.id)}" style="margin-top:6px">
              <textarea name="body" maxlength="2000" required></textarea>
              <button class="btn mini" type="submit">送出回覆</button>
            </form>
          </details>
          <button class="btn ghost mini" data-act="consultStatus" data-id="${esc(c.id)}" data-value="closed" style="margin-top:6px">結案</button>
        </td>
      </tr>`).join('');
    return `<h2>匿名諮詢</h2><p class="muted">單號查詢不會顯示聯絡方式；後台可見聯絡方式，請僅用於回覆。</p>
      <div class="table-wrap"><table><thead><tr><th>單號</th><th>主題</th><th>狀態</th><th>內容</th><th>操作</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5" class="muted">沒有資料</td></tr>'}</tbody></table></div>`;
  };

  panels.appointments = async () => {
    const { items } = await api.admin.list(token, 'appointments', {});
    const rows = items.map((a) => `
      <tr>
        <td><strong>${esc(a.code)}</strong><div class="muted">${fmt(a.created_at)}</div></td>
        <td>${esc(a.alias || '—')}</td>
        <td>${esc(a.contact || '—')}${a.consent_reminder ? ' <span class="tag">同意提醒</span>' : ''}</td>
        <td><span class="status">${esc(TEXT[a.status] || a.status)}</span></td>
        <td>
          ${['completed', 'no_show', 'cancelled'].map((v) => `<button class="btn ghost mini" data-act="apptStatus" data-id="${esc(a.id)}" data-value="${v}" ${a.status === v ? 'disabled' : ''}>${TEXT[v]}</button>`).join(' ')}
        </td>
      </tr>`).join('');
    return `<h2>篩檢預約</h2><p class="muted">取消會自動釋放時段名額。預約資料不可直接刪除，請以狀態管理。</p>
      <div class="table-wrap"><table><thead><tr><th>代碼</th><th>暱稱</th><th>聯絡</th><th>狀態</th><th>操作</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5" class="muted">沒有資料</td></tr>'}</tbody></table></div>`;
  };

  panels.orders = async () => {
    const { items } = await api.admin.list(token, 'orders', {});
    const rows = items.map((o) => `
      <tr>
        <td><strong>${esc(o.order_no)}</strong><div class="muted">${fmt(o.created_at)}</div></td>
        <td>${(o.items || []).map((l) => `${esc(l.name)} × ${l.qty}`).join('<br>')}</td>
        <td>NT$ ${esc(o.total)}</td>
        <td>${esc(o.contact)}<div class="muted">${esc(o.pickup === 'delivery' ? '郵寄' : '自取')}</div></td>
        <td><span class="status">${esc(TEXT[o.status] || o.status)}</span></td>
        <td>
          ${['paid', 'shipped', 'cancelled'].map((v) => `<button class="btn ghost mini" data-act="orderStatus" data-id="${esc(o.id)}" data-value="${v}" ${o.status === v ? 'disabled' : ''}>${TEXT[v]}</button>`).join(' ')}
        </td>
      </tr>`).join('');
    return `<h2>訂單</h2><p class="muted">取消訂單會把庫存加回。</p>
      <div class="table-wrap"><table><thead><tr><th>訂單</th><th>商品</th><th>金額</th><th>聯絡</th><th>狀態</th><th>操作</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" class="muted">沒有資料</td></tr>'}</tbody></table></div>`;
  };

  panels.posts = async () => {
    const { items } = await api.admin.list(token, 'posts', {});
    const rows = items.slice(0, 60).map((p) => `
      <tr>
        <td>${esc(p.title)}</td>
        <td>${esc(p.type)}</td>
        <td><span class="status">${esc(TEXT[p.status] || p.status)}</span></td>
        <td>${p.status !== 'published' ? `<button class="btn mini" data-act="publish" data-id="${esc(p.id)}">發布</button>` : '<span class="muted">已發布</span>'}</td>
      </tr>`).join('');
    return `<h2>文章</h2>
      <form class="card stack" data-form="newpost" style="margin-bottom:12px">
        <h3>新增文章（草稿）</h3>
        <label>標題<input name="title" required maxlength="200"></label>
        <label>類型<select name="type"><option value="announcement">最新消息</option><option value="press">新聞稿</option><option value="report">活動報導</option><option value="column">健康專欄</option></select></label>
        <label>內文<textarea name="body" maxlength="20000"></textarea></label>
        <button class="btn mini" type="submit">儲存草稿</button>
      </form>
      <div class="table-wrap"><table><thead><tr><th>標題</th><th>類型</th><th>狀態</th><th>操作</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  };

  panels.products = async () => {
    const { items } = await api.admin.list(token, 'products', {});
    const rows = items.map((p) => `
      <tr>
        <td>${esc(p.name)}</td>
        <td>NT$ ${esc(p.price)}</td>
        <td><form class="row" data-form="stock" data-id="${esc(p.id)}">
          <input type="number" name="stock" min="0" value="${esc(p.stock)}" style="width:110px;min-height:40px">
          <button class="btn mini" type="submit">更新庫存</button></form></td>
      </tr>`).join('');
    return `<h2>商品與庫存</h2><div class="table-wrap"><table><thead><tr><th>商品</th><th>售價</th><th>庫存</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  };

  panels.audit = async () => {
    const { items } = await api.admin.audit(token);
    const rows = items.map((a) => `<tr><td>${fmt(a.at)}</td><td>${esc(a.role)}</td><td>${esc(a.action)}</td><td>${esc(a.collection)}</td><td class="muted">${esc(a.record_id)}</td></tr>`).join('');
    return `<h2>稽核紀錄</h2><p class="muted">只記錄操作，不記錄權杖與個資內容。</p>
      <div class="table-wrap"><table><thead><tr><th>時間</th><th>角色</th><th>動作</th><th>集合</th><th>紀錄 ID</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  };

  async function loadPanel() {
    const panel = $('#panel');
    panel.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
    try {
      panel.innerHTML = await panels[currentTab]();
    } catch (e) {
      if (e.status === 401) return logout(true);
      panel.innerHTML = `<div class="notice err">${esc(errMsg(e))}</div>`;
    }
  }

  /* ---------- 事件委派 ---------- */
  document.addEventListener('click', async (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { setTab(tab.dataset.tab); return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const { act, id, value } = b.dataset;
    try {
      if (act === 'consultStatus') await api.admin.update(token, 'consultations', id, { status: value });
      if (act === 'apptStatus') await api.admin.action(token, `appointments/${id}/status`, { status: value });
      if (act === 'orderStatus') await api.admin.action(token, `orders/${id}/status`, { status: value });
      if (act === 'publish') await api.admin.action(token, `posts/${id}/publish`, {});
      toast('已更新');
      loadPanel();
    } catch (err) { toast(errMsg(err), true); }
  });

  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (!f.dataset.form) return;
    e.preventDefault();
    try {
      if (f.dataset.form === 'login') {
        token = f.token.value.trim();
        const me = await api.admin.me(token);
        role = me.role;
        sessionStorage.setItem(TOKEN_KEY, token);
        return start();
      }
      if (f.dataset.form === 'reply') {
        await api.admin.action(token, `consultations/${f.dataset.id}/reply`, { body: f.body.value.trim() });
        toast('已送出回覆');
      }
      if (f.dataset.form === 'newpost') {
        await api.admin.create(token, 'posts', { title: f.title.value.trim(), type: f.type.value, body: f.body.value.trim(), status: 'draft', tags: [] });
        toast('已儲存草稿');
      }
      if (f.dataset.form === 'stock') {
        await api.admin.update(token, 'products', f.dataset.id, { stock: Number(f.stock.value) });
        toast('庫存已更新');
      }
      loadPanel();
    } catch (err) { toast(errMsg(err), true); }
  });

  $('#logout').addEventListener('click', () => logout(false));

  function logout(expired) {
    sessionStorage.removeItem(TOKEN_KEY);
    token = '';
    role = null;
    showLogin(true);
    if (expired) toast('登入已過期，請重新登入', true);
  }

  async function start() {
    showLogin(false);
    if (mode === 'mock') { role = 'admin'; }
    visibleTabs();
    setTab(currentTab);
  }

  async function boot() {
    api = mode === 'remote' ? createRemoteClient(cfg.apiBase) : await createMaeveMock();
    $('#mode-badge').textContent = mode === 'mock' ? '示範模式（Maeve）' : '連線模式';
    if (mode === 'mock') return start();
    if (!token) return showLogin(true);
    try {
      role = (await api.admin.me(token)).role;
      return start();
    } catch (e) {
      return logout(true);
    }
  }

  boot();
})();
