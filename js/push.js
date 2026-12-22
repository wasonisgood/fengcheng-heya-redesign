/* Web Push 前端：訂閱 / 取消訂閱、後台員工提醒、後台發送公告。
 * 前台：頁尾會出現「接收活動通知」按鈕（只有支援的瀏覽器才顯示）。
 * 後台：已登入時右下角出現「推播」按鈕，可訂閱員工提醒並發送公告。
 * 所有顯示的文字都用 textContent 寫入，避免注入。 */
(function (global) {
  'use strict';

  const cfg = global.APP_CONFIG || {};
  const base = cfg.apiBase || '/api/v1';
  const ADMIN_TOKEN_KEY = 'fch-admin-token';

  const supported = () => 'serviceWorker' in navigator && 'PushManager' in global && 'Notification' in global;

  function b64ToBytes(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }

  async function request(path, body, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error((data && data.message) || `請求失敗（${res.status}）`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /** 取得目前裝置的推播訂閱（必要時先請求通知權限） */
  async function ensureSubscription() {
    if (!supported()) throw new Error('這個瀏覽器不支援推播通知');
    if (!cfg.vapidPublicKey) throw new Error('尚未設定推播金鑰');
    if (Notification.permission !== 'granted') {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('沒有取得通知權限，可以到瀏覽器設定重新開啟');
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64ToBytes(cfg.vapidPublicKey),
      });
    }
    return sub;
  }

  async function currentSubscription() {
    if (!supported()) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }

  const Push = {
    supported,

    /** 前台：訂閱公告 */
    async subscribePublic() {
      const sub = await ensureSubscription();
      await request('/push/subscribe', { subscription: sub.toJSON() });
      return true;
    },

    /** 前台：取消訂閱 */
    async unsubscribePublic() {
      const sub = await currentSubscription();
      if (!sub) return false;
      await request('/push/unsubscribe', { endpoint: sub.endpoint });
      await sub.unsubscribe();
      return true;
    },

    /** 後台：訂閱員工提醒（需要後台權杖） */
    async subscribeStaff(token) {
      const sub = await ensureSubscription();
      await request('/admin/push/subscribe', { subscription: sub.toJSON() }, token);
      return true;
    },

    /** 後台：發送公告（需要後台權杖） */
    async send(token, payload) {
      const res = await fetch(base + '/admin/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data && data.message) || `發送失敗（${res.status}）`);
      return data;
    },

    isSubscribed: async () => Boolean(await currentSubscription()),
  };

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /* ---- 前台：頁尾的訂閱按鈕 ---- */
  function mountPublicToggle() {
    const host = document.querySelector('.footer-base');
    if (!host) return;
    // 頁尾是深色底，按鈕要用 ghost-light（白字白框），否則文字會看不見
    const btn = el('button', { type: 'button', class: 'btn ghost-light small', id: 'push-toggle' }, '接收活動通知');
    if (!supported()) {
      // 不支援時也要讓訪客知道原因，而不是整個按鈕消失
      btn.textContent = '此瀏覽器不支援活動通知';
      btn.disabled = true;
      host.appendChild(btn);
      return;
    }
    host.appendChild(btn);
    const refresh = async () => {
      const on = await Push.isSubscribed().catch(() => false);
      btn.textContent = on ? '已開啟活動通知（點擊關閉）' : '接收活動通知';
    };
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const on = await Push.isSubscribed();
        if (on) await Push.unsubscribePublic(); else await Push.subscribePublic();
        global.toast?.(on ? '已關閉活動通知' : '已開啟活動通知');
      } catch (err) {
        global.toast?.(err.message || '無法開啟通知', 'err');
      } finally {
        btn.disabled = false;
        refresh();
      }
    });
    refresh();
  }

  /* ---- 後台：推播按鈕與發送對話框 ---- */
  function mountStaffPanel() {
    if (!document.getElementById('panel')) return;
    const token = sessionStorage.getItem(ADMIN_TOKEN_KEY) || '';
    if (!token || !supported()) return;

    const fab = el('button', { type: 'button', class: 'btn primary small', id: 'staff-push-fab', 'aria-haspopup': 'dialog' }, '推播');
    Object.assign(fab.style, { position: 'fixed', right: '16px', bottom: '16px', zIndex: '50' });

    const dlg = el('dialog', { id: 'staff-push-dialog', 'aria-labelledby': 'staff-push-title' });
    dlg.appendChild(el('h2', { id: 'staff-push-title' }, '推播通知'));

    const status = el('p', { class: 'muted', role: 'status' }, '');
    const subBtn = el('button', { type: 'button', class: 'btn ghost small' }, '開啟我的後台提醒');
    subBtn.addEventListener('click', async () => {
      try {
        await Push.subscribeStaff(token);
        status.textContent = '已開啟後台提醒（新諮詢、新預約、新訂單會通知這台裝置）';
      } catch (err) {
        status.textContent = err.message || '無法開啟提醒';
      }
    });

    const form = el('form', { id: 'staff-push-form' });
    const audience = el('select', { name: 'audience', 'aria-label': '發送對象' });
    audience.appendChild(el('option', { value: 'public' }, '前台訂閱者（公告）'));
    audience.appendChild(el('option', { value: 'staff' }, '後台人員（僅管理員）'));
    const title = el('input', { name: 'title', maxlength: '80', required: '', placeholder: '標題（最多 80 字）' });
    const body = el('textarea', { name: 'body', maxlength: '200', required: '', rows: '3', placeholder: '內容（最多 200 字）' });
    const url = el('input', { name: 'url', maxlength: '200', value: '/index.html', placeholder: '點擊後開啟的本站路徑' });
    const send = el('button', { type: 'submit', class: 'btn primary' }, '發送');
    const cancel = el('button', { type: 'button', class: 'btn ghost' }, '關閉');
    cancel.addEventListener('click', () => dlg.close());

    [audience, title, body, url].forEach((f) => form.appendChild(f));
    const actions = el('div', { class: 'row' });
    actions.append(send, cancel);
    form.appendChild(actions);
    const subRow = el('div', { class: 'row' });
    subRow.appendChild(subBtn);
    dlg.append(form, subRow, status);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      send.disabled = true;
      status.textContent = '發送中…';
      try {
        const res = await Push.send(token, {
          audience: audience.value,
          title: title.value.trim(),
          body: body.value.trim(),
          url: url.value.trim() || '/index.html',
        });
        status.textContent = `已送出：成功 ${res.sent}，移除失效裝置 ${res.removed}，失敗 ${res.failed}（共 ${res.total}）`;
        form.reset();
        url.value = '/index.html';
      } catch (err) {
        status.textContent = err.message;
      } finally {
        send.disabled = false;
      }
    });

    fab.addEventListener('click', () => dlg.showModal());
    document.body.append(fab, dlg);
  }

  function init() {
    mountPublicToggle();
    mountStaffPanel();
  }

  global.FCHPush = Push;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
