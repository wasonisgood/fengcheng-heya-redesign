/* 風城部屋改版｜前台應用程式（純 JavaScript，無建置工具）
 * v4：以「使用者當下要做的事」組織網站，而不是以文章類別組織。
 * - 首頁：最快可預約時段、依狀況分流的入口、整合行事曆、部屋的故事。
 * - 新功能：PEP 72 小時計算、空窗期與複驗日計算、定期篩檢提醒（低調標題）、
 *   「我的」裝置內紀錄、整合行事曆（活動＋駐點時段＋外展）、家人朋友／單位合作／支持／英日文頁、低調模式。
 * - 路由採 hash（#/...），相容 GitHub Pages 靜態託管。
 * - 資料層沿用 js/api.js（遠端）與 js/maeve-mock.js（示範）的同一組方法名稱，後端不需變更。
 * - 所有動態內容先經 esc() 跳脫再寫入 HTML；表單一律以 readForm() 讀取。 */
(function () {
  'use strict';

  const cfg = window.APP_CONFIG || {};
  const TZ = 'Asia/Taipei';
  const app = document.getElementById('app');
  let api = null;
  let site = null;
  let renderSeq = 0;
  let lastPath = null;

  /* ---------- 工具 ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const fmtDate = (iso, opts) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: TZ, ...opts }) : '—');
  const fmtDay = (iso) => fmtDate(iso, { year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' });
  const fmtShort = (iso) => fmtDate(iso, { month: 'numeric', day: 'numeric', weekday: 'short' });
  const fmtTime = (iso) => fmtDate(iso, { hour: '2-digit', minute: '2-digit', hour12: false });
  const fmtRange = (e) => `${fmtTime(e.starts_at)}${e.ends_at ? ` – ${fmtTime(e.ends_at)}` : ''}`;
  const dayKey = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: TZ });
  const keyDate = (k) => new Date(`${k}T12:00:00+08:00`);
  const keyLabel = (k) => keyDate(k).toLocaleDateString('zh-TW', { timeZone: TZ, month: 'numeric', day: 'numeric', weekday: 'short' });
  const todayKey = () => dayKey(new Date());
  const addDays = (k, n) => dayKey(new Date(keyDate(k).getTime() + n * 864e5));
  const daysBetween = (a, b) => Math.round((keyDate(b) - keyDate(a)) / 864e5);
  const monthKey = (off = 0) => {
    const [y, m] = todayKey().split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 + off, 1));
    return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
  };
  const isFuture = (iso) => new Date(iso).getTime() > Date.now();
  const money = (n) => `NT$ ${Number(n || 0).toLocaleString('zh-TW')}`;
  const cleanTitle = (t) => String(t || '').replace(/\[([^\]]+)\]/g, '【$1】').trim();
  const byStart = (a, b) => new Date(a.starts_at) - new Date(b.starts_at);

  const STATUS_TEXT = {
    new: '已收到', in_progress: '處理中', replied: '已回覆', closed: '已結案',
    booked: '已預約', cancelled: '已取消', completed: '已完成', no_show: '未到',
    confirmed: '已報名', waitlist: '候補中', pending: '待處理', paid: '已付款', shipped: '已寄出',
  };
  const TOPIC_TEXT = { health: '健康', testing: '篩檢', relationship: '關係', family: '家庭', legal: '法律', other: '其他' };
  const TYPE_TEXT = { announcement: '公告', press: '新聞稿', report: '活動報導', column: '健康專欄' };

  /* 行事曆項目的種類：顏色與文字一起出現，不只靠顏色辨識 */
  const KIND = {
    slot: { t: '駐點篩檢', c: 'k-test' },
    outreach: { t: '外展篩檢', c: 'k-out' },
    testing: { t: '篩檢活動', c: 'k-test' },
    peer_group: { t: '互助團體', c: 'k-group' },
    talk: { t: '講座', c: 'k-talk' },
    other: { t: '活動', c: 'k-other' },
  };

  const ICONS = {
    home: '<path d="M3.5 10.5 12 3.5l8.5 7V20a.5.5 0 0 1-.5.5h-5v-6h-6v6H4a.5.5 0 0 1-.5-.5z"/>',
    calendar: '<rect x="3.5" y="4.5" width="17" height="16" rx="2.5"/><path d="M3.5 9.5h17M8 2.8v3.4M16 2.8v3.4"/>',
    drop: '<path d="M12 3.5c3.2 4 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.8-7 6-11z"/><path d="M9.2 15a3 3 0 0 0 2.8 2.6"/>',
    chat: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V16h-.5A1.5 1.5 0 0 1 4 14.5z"/>',
    bag: '<path d="M5 8.5h14l-1 11.5H6z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
    user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5c.9-4 3.8-6.3 7.5-6.3s6.6 2.3 7.5 6.3"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    phone: '<path d="M5 4h3.8l1.9 4.7-2.4 1.5a11 11 0 0 0 5.5 5.5l1.5-2.4 4.7 1.9V19a2 2 0 0 1-2.2 2A16 16 0 0 1 3 6.2 2 2 0 0 1 5 4z"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    pin: '<path d="M12 21s6.5-5.8 6.5-11a6.5 6.5 0 0 0-13 0c0 5.2 6.5 11 6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
  };
  const KEEP_ICONS = new Set(['x', 'check', 'external']);
  const icon = (name) => (!KEEP_ICONS.has(name) ? '' : `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`);

  const view = (html) => { app.innerHTML = html; };
  const pageHead = (title, lead = '', opts = {}) => `
    <header class="page-head${opts.tone ? ` tone-${opts.tone}` : ''}">
      <h1>${esc(title)}</h1>
      ${lead ? `<p class="lead">${esc(lead)}</p>` : ''}
      ${opts.extra || ''}
    </header>`;
  const crumb = (...parts) => `<nav class="crumb" aria-label="目前位置">${parts.map((p, i) => (i === parts.length - 1 ? `<span aria-current="page">${esc(p[0])}</span>` : `<a href="${esc(p[1])}">${esc(p[0])}</a><span aria-hidden="true">›</span>`)).join('')}</nav>`;
  const empty = (msg) => `<div class="empty">${esc(msg)}</div>`;
  const chipGroup = (label, options, current, action) => `
    <div class="chips" role="group" aria-label="${esc(label)}">
      ${options.map(([v, t]) => `<button class="chip" type="button" data-action="${action}" data-value="${esc(v)}" aria-pressed="${String(current === v)}">${esc(t)}</button>`).join('')}
    </div>`;
  const capBar = (count, cap) => {
    if (!cap) return '';
    const pct = Math.min(100, Math.round(((count || 0) / cap) * 100));
    const full = (count || 0) >= cap;
    return `<div class="capbar${full ? ' is-full' : ''}" role="img" aria-label="已報名 ${count || 0}，名額 ${cap}"><span style="width:${pct}%"></span></div>`;
  };
  const tel = (n) => `tel:${String(n).replace(/[^0-9+]/g, '')}`;
  const tldr = (title, items) => `<section class="tldr" aria-label="${esc(title)}"><h2>${esc(title)}</h2><ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul></section>`;

  function toast(msg, kind = 'ok') {
    const el = $('#toast');
    el.className = 'toast' + (kind === 'err' ? ' is-err' : '');
    el.textContent = msg;
    el.classList.add('is-show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('is-show'), 3200);
  }
  function errMsg(e) {
    const errs = e && e.data && Array.isArray(e.data.errors) ? e.data.errors : [];
    return errs.length ? `${e.message}：${errs.map((x) => x.message).join('、')}` : (e.message || '發生錯誤，請稍後再試');
  }
  function readForm(f) {
    const out = {};
    for (const el of f.elements) {
      if (!el.name) continue;
      if (el.type === 'checkbox') out[el.name] = el.checked;
      else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
      else out[el.name] = String(el.value || '').trim();
    }
    return out;
  }
  function openDialog(html, cls = '') {
    const dlg = document.createElement('dialog');
    dlg.className = `sheet ${cls}`.trim();
    dlg.innerHTML = html;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });
    dlg.showModal();
    return dlg;
  }
  function confirmDialog(message, { okText = '確定', danger = false } = {}) {
    return new Promise((resolve) => {
      const dlg = openDialog(`
        <form method="dialog" class="sheet-body stack">
          <h2>請再確認一次</h2>
          <p>${esc(message)}</p>
          <div class="row end">
            <button class="btn ghost" value="cancel" type="submit">先不要</button>
            <button class="btn${danger ? ' danger' : ''}" value="ok" type="submit">${esc(okText)}</button>
          </div>
        </form>`, 'is-small');
      dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    });
  }

  /* ---------- 行事曆檔案（.ics）：可選擇低調標題，避免在共用行事曆上曝光 ---------- */
  const icsStamp = (d) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function icsDoc(lines) {
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//fengcheng-demo//ZH', 'BEGIN:VEVENT', ...lines, `DTSTAMP:${icsStamp(new Date())}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }
  function toIcs(e) {
    return icsDoc([`UID:${e.id}@fengcheng-demo`, `DTSTART:${icsStamp(e.starts_at)}`, `DTEND:${icsStamp(e.ends_at || e.starts_at)}`,
      `SUMMARY:${icsText(e.title)}`, `LOCATION:${icsText(e.location)}`, `DESCRIPTION:${icsText(e.summary)}`]);
  }
  /* 全天提醒；repeatMonths > 0 時每隔 N 個月重複 */
  function reminderIcs(key, title, repeatMonths = 0) {
    const d = key.replace(/-/g, '');
    const next = addDays(key, 1).replace(/-/g, '');
    return icsDoc([`UID:rem-${d}-${Date.now()}@fengcheng-demo`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${icsText(title)}`, ...(repeatMonths ? [`RRULE:FREQ=MONTHLY;INTERVAL=${repeatMonths}`] : []),
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(title)}`, 'TRIGGER:PT9H', 'END:VALARM']);
  }
  function downloadIcs(text, name) {
    const a = document.createElement('a');
    a.href = `data:text/calendar;charset=utf-8,${encodeURIComponent(text)}`;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  const NEUTRAL_TITLES = ['個人行程', '日常提醒', '健康檢查'];

  /* ---------- 設定（字級／外觀／高對比／低調模式） ---------- */
  const SETTINGS_KEY = 'fch-settings';
  const DEFAULT_SETTINGS = { fontScale: 1, theme: 'system', contrast: false, discreet: false };
  function loadSettings() {
    try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch (e) { return { ...DEFAULT_SETTINGS }; }
  }
  let settings = loadSettings();
  const NEUTRAL_ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="2" y="1.5" width="12" height="13" rx="2" fill="#8a8a8a"/><path d="M5 5h6M5 8h6M5 11h4" stroke="#fff" stroke-width="1.2"/></svg>');
  function applyTitle() {
    document.title = settings.discreet ? '筆記' : (cfg.siteName || '風城部屋（改版示範）');
    const link = document.querySelector('link[rel="icon"]');
    if (link) link.href = settings.discreet ? NEUTRAL_ICON : 'icon.svg';
  }
  function applySettings() {
    const root = document.documentElement;
    root.style.setProperty('--font-scale', String(settings.fontScale));
    const dark = settings.theme === 'dark' || (settings.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    if (settings.contrast) root.dataset.contrast = 'high'; else delete root.dataset.contrast;
    applyTitle();
  }
  function saveSettings() { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); applySettings(); }
  applySettings();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applySettings);

  /* ---------- 購物車與「我的」紀錄（只存在這台裝置） ---------- */
  const store = (key) => ({
    get() { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { return []; } },
    set(v) { if (v.length) localStorage.setItem(key, JSON.stringify(v)); else localStorage.removeItem(key); },
  });
  const CART_KEY = 'fch-cart';
  const WALLET_KEY = 'fch-wallet';
  const cartStore = store(CART_KEY);
  const cart = { get: cartStore.get, set(items) { cartStore.set(items); renderCartBar(); } };
  const wallet = store(WALLET_KEY);
  const WALLET_TYPE = { appt: '篩檢預約', consult: '匿名諮詢', order: '義賣訂單' };
  const saveBtn = (type, code, label, when) => wallet.get().some((w) => w.code === code)
    ? '<span class="saved">已存到「我的」</span>'
    : `<button class="btn ghost small" type="button" data-action="walletSave" data-type="${esc(type)}" data-code="${esc(code)}" data-label="${esc(label)}" data-when="${esc(when || '')}">${icon('user')}存到「我的」</button>`;

  /* ---------- 事件委派 ---------- */
  const handlers = { click: {}, submit: {}, input: {}, change: {} };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (el && handlers.click[el.dataset.action]) handlers.click[el.dataset.action](el, e);
  });
  document.addEventListener('submit', (e) => {
    const f = e.target;
    if (f.dataset && f.dataset.form && handlers.submit[f.dataset.form]) {
      e.preventDefault();
      handlers.submit[f.dataset.form](f, e);
    }
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.change && handlers.change[el.dataset.change]) handlers.change[el.dataset.change](el, e);
  });
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.input && handlers.input[el.dataset.input]) handlers.input[el.dataset.input](el, e);
  });

  /* 快速離開：清除本機紀錄（我的、購物車、問卷），並以 replace 離開，讓「上一頁」回不到本站。
   * 鍵盤：連按兩下 Esc 也會觸發。 */
  handlers.click.quickExit = () => {
    try { localStorage.removeItem(WALLET_KEY); localStorage.removeItem(CART_KEY); sessionStorage.clear(); } catch (e) { /* 無法清除時仍離開 */ }
    window.location.replace(cfg.quickExitUrl || 'https://www.google.com/');
  };
  let lastEsc = 0;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    const now = Date.now();
    if (now - lastEsc < 600) handlers.click.quickExit();
    lastEsc = now;
  });

  handlers.click.walletSave = (el) => {
    const items = wallet.get();
    if (!items.some((w) => w.code === el.dataset.code)) {
      items.unshift({ type: el.dataset.type, code: el.dataset.code, label: el.dataset.label, when: el.dataset.when || null, saved_at: new Date().toISOString() });
      wallet.set(items.slice(0, 30));
    }
    el.outerHTML = '<span class="saved">已存到「我的」</span>';
    toast('已存在這台裝置。按「快速離開」會一併清除');
  };

  /* ---------- 導覽 ---------- */
  const NAV_DESKTOP = [
    ['testing', '#/testing', '篩檢'],
    ['pep', '#/pep', 'PEP'],
    ['events', '#/events', '行事曆'],
    ['community', '#/community', '社群'],
    ['consult', '#/consult', '諮詢'],
    ['me', '#/me', '我的'],
  ];
  const NAV_MOBILE = [
    ['home', '#/', '首頁', 'home'],
    ['testing', '#/testing', '篩檢', 'drop'],
    ['events', '#/events', '行事曆', 'calendar'],
    ['consult', '#/consult', '諮詢', 'chat'],
    ['me', '#/me', '我的', 'user'],
  ];
  const MENU = [
    ['健康服務', [['#/testing', '篩檢服務', '時段、流程、第一次來'], ['#/testing/book', '預約篩檢', '選時段，拿匿名代碼'], ['#/testing/lookup', '查詢或取消預約', '輸入代碼'],
      ['#/testing/prep', '篩檢前問卷', '先在手機填好，9 種語言'], ['#/testing/map', '篩檢地點', '部屋與桃竹苗外展點'],
      ['#/testing/timing', '什麼時候驗才準', '空窗期與複驗日'], ['#/pep', 'PEP：72 小時內', '剛發生風險行為'], ['#/consult', '匿名諮詢', '寫下問題，專人回覆'],
      ['#/consult/track', '查諮詢進度', '輸入單號'], ['#/resources', '健康資源', '衛教文章']]],
    ['社群', [['#/events', '行事曆', '篩檢、外展、團體、講座'], ['#/community', '互助團體與社群', '找一起走的人'], ['#/pride', '彩虹文化祭', '每年秋天在新竹街上'], ['#/store', '義賣小物', '買一件，支持部屋'], ['#/support', '支持部屋', '志工、義賣、分享']]],
    ['給特定的你', [['#/family', '家人與朋友', '他出櫃了，我能做什麼'], ['#/partners', '學校與單位', '講座、外展、參訪'], ['#/lang', 'Other languages', 'English, Bahasa, Tiếng Việt, ไทย…']]],
    ['關於', [['#/about', '關於部屋', '我們是誰、隱私承諾'], ['#/contact', '地址與聯絡', '怎麼走、開放時間'], ['#/news', '部屋公告', '公告、新聞稿、報導'], ['#/newsletter', '電子報', '訂閱，確認後才會寄'], ['#/help', '問與答', '常見問題'],
      ['#/settings', '閱讀與隱私設定', '字級、深色、低調模式'], ['#/links', '友善連結', '夥伴單位']]],
  ];
  function mountNav() {
    $('#site-nav').innerHTML = NAV_DESKTOP.map(([k, h, t]) => `<a href="${h}" data-nav="${k}"${k === 'pep' ? ' class="nav-pep"' : ''}>${t}</a>`).join('');
    $('#bottom-nav').innerHTML = NAV_MOBILE.map(([k, h, t, i]) => `<a href="${h}" data-nav="${k}"><span>${t}</span></a>`).join('');
    $('#footer-map').innerHTML = MENU.map(([g, items]) => `<div><h2>${esc(g)}</h2><ul>${items.map(([h, t]) => `<li><a href="${h}">${esc(t)}</a></li>`).join('')}</ul></div>`).join('');
  }
  function setActiveNav(tab) {
    document.querySelectorAll('[data-nav]').forEach((a) => {
      if (a.dataset.nav === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }
  const menuHtml = () => MENU.map(([g, items]) => `
    <section class="menu-group"><h2>${esc(g)}</h2>
      <ul>${items.map(([h, t, s]) => `<li><a href="${h}" data-close><strong>${esc(t)}</strong><span>${esc(s)}</span></a></li>`).join('')}</ul>
    </section>`).join('');
  handlers.click.openMenu = () => {
    if (document.querySelector('dialog[open]')) return;
    openDialog(`<div class="sheet-body">
      <div class="sheet-head"><h2>全部服務</h2><button class="icon-btn" type="button" data-close aria-label="關閉選單">${icon('x')}</button></div>
      <a class="urgent-line" href="#/pep" data-close><b>72 小時內</b>有可能接觸到 HIV？先看 PEP</a>
      <div class="menu-grid">${menuHtml()}</div>
    </div>`, 'is-menu');
  };

  /* ---------- 共用資料：時段、地點、整合行事曆 ---------- */
  async function loadSlots() {
    const [{ items: locs }, { items: slots }] = await Promise.all([api.locations(), api.slots({})]);
    const locById = Object.fromEntries(locs.map((l) => [l.id, l]));
    const open = slots.filter((s) => isFuture(s.starts_at) && (s.available || 0) > 0 && locById[s.location_id]).sort(byStart);
    return { locs, locById, slots: slots.filter((s) => isFuture(s.starts_at)).sort(byStart), open };
  }

  async function loadSchedule() {
    const months = [monthKey(0), monthKey(1)];
    const [{ items: events }, slotData, ...outs] = await Promise.all([api.events({}), loadSlots(), ...months.map((m) => api.outreach(m))]);
    const items = [];
    for (const e of events) {
      if (!isFuture(e.ends_at || e.starts_at)) continue;
      const kind = KIND[e.category] ? e.category : 'other';
      items.push({ date: dayKey(e.starts_at), start: e.starts_at, kind, title: e.title, where: e.location || '地點另行通知', time: fmtRange(e), href: `#/events/${e.id}` });
    }
    const days = {};
    for (const s of slotData.slots) {
      const k = `${s.location_id}|${dayKey(s.starts_at)}`;
      (days[k] = days[k] || []).push(s);
    }
    for (const [k, list] of Object.entries(days)) {
      const [locId, date] = k.split('|');
      const left = list.reduce((a, s) => a + Math.max(0, s.available || 0), 0);
      items.push({
        date, start: list[0].starts_at, kind: 'slot', title: `駐點篩檢・${slotData.locById[locId].name}`, where: slotData.locById[locId].address || '',
        time: `${fmtTime(list[0].starts_at)} 起・${left > 0 ? `剩 ${left} 位` : '已額滿'}`, href: '#/testing/book', pick: { loc: locId, date },
      });
    }
    const today = todayKey();
    outs.forEach(({ items: os }, i) => {
      const [y] = months[i].split('-');
      for (const o of os) {
        for (const d of o.dates || []) {
          const m = /^(\d{1,2})\/(\d{1,2})$/.exec(d);
          if (!m) continue;
          const date = `${y}-${pad(m[1])}-${pad(m[2])}`;
          if (date < today) continue;
          items.push({ date, start: `${date}T00:00:00+08:00`, kind: 'outreach', title: `外展匿名篩檢・${o.region}`, where: o.location, time: '時間依現場公告', href: '#/testing#places' });
        }
      }
    });
    items.sort((a, b) => (a.date === b.date ? new Date(a.start) - new Date(b.start) : a.date < b.date ? -1 : 1));
    return { items, slotData };
  }

  const agendaItem = (x) => {
    const d = keyDate(x.date);
    const day = d.toLocaleDateString('zh-TW', { timeZone: TZ, day: 'numeric' }).replace('日', '');
    const sub = `<small>${d.toLocaleDateString('zh-TW', { timeZone: TZ, month: 'numeric' })}</small><small>${d.toLocaleDateString('zh-TW', { timeZone: TZ, weekday: 'short' })}</small>`;
    const pick = x.pick ? ` data-action="pickSlot" data-loc="${esc(x.pick.loc)}" data-date="${esc(x.pick.date)}"` : '';
    return `<li class="ag ${KIND[x.kind].c}"><a href="${esc(x.href)}"${pick}>
      <span class="ag-date" aria-hidden="true"><b class="num">${esc(day)}</b>${sub}</span>
      <span class="ag-body"><span class="ag-kind">${esc(KIND[x.kind].t)}</span><strong>${esc(x.title)}</strong>
        <span class="meta"><span class="sr-only">${esc(keyLabel(x.date))}，</span><span>${esc(x.time)}</span>${x.where ? `<span>${esc(x.where)}</span>` : ''}</span></span>
     </a></li>`;
  };

  /* 從任何地方選定時段後進入預約頁 */
  const BOOK = { locationId: null, date: null, slotId: null };
  handlers.click.pickSlot = (el) => {
    BOOK.locationId = el.dataset.loc || null;
    BOOK.date = el.dataset.date || null;
    BOOK.slotId = el.dataset.slot || null;
    if (currentPath() === '/testing/book') render();
    else if (el.tagName !== 'A') location.hash = '#/testing/book';
  };
  const slotButton = (s, loc, cls = 'qs') => `<button class="${cls}" type="button" data-action="pickSlot" data-loc="${esc(s.location_id)}" data-date="${esc(dayKey(s.starts_at))}" data-slot="${esc(s.id)}">
    <span class="qs-day">${esc(fmtShort(s.starts_at))}</span><strong>${esc(fmtTime(s.starts_at))}</strong>
    <span class="meta">${esc(loc ? loc.name : '')}・剩 ${Math.max(0, s.available || 0)} 位</span></button>`;

  /* ---------- 營業時間（取自 GisneyLand 正式站：週二至週六 14:00–22:00） ---------- */
  const HOURS = { 0: null, 1: null, 2: [14, 22], 3: [14, 22], 4: [14, 22], 5: [14, 22], 6: [14, 22] };
  const WEEKDAY = '日一二三四五六';
  const PLACE = {
    address: '新竹市東區民族路 25 號 6 樓',
    phone: '03-5237969',
    line: 'gisneyland',
    lat: 24.8035879, lng: 120.9718535,
  };
  function doorStatus(d = new Date()) {
    const tp = new Date(d.toLocaleString('en-US', { timeZone: TZ }));
    const dow = tp.getDay();
    const h = tp.getHours() + tp.getMinutes() / 60;
    const today = HOURS[dow];
    if (today && h >= today[0] && h < today[1]) return { open: true, text: `營業中，今天開到 ${today[1]}:00`, sign: '營業中', when: ['開到', `${today[1]}:00`] };
    for (let i = 0; i < 8; i++) {
      const day = (dow + i) % 7;
      const hrs = HOURS[day];
      if (hrs && (i > 0 || h < hrs[0])) {
        const label = i === 0 ? '今天' : i === 1 ? '明天' : `週${WEEKDAY[day]}`;
        return { open: false, text: `休息中，${label} ${hrs[0]}:00 開門`, sign: '休息中', when: [`${label}開門`, `${hrs[0]}:00`] };
      }
    }
    return { open: false, text: '休息中', sign: '休息中', when: ['', ''] };
  }
  function applyDoor() { document.documentElement.dataset.door = doorStatus().open ? 'open' : 'closed'; }
  const hoursTable = () => `<table class="hours"><caption class="sr-only">開放時間</caption><tbody>
    ${[1, 2, 3, 4, 5, 6, 0].map((d) => `<tr${new Date(new Date().toLocaleString('en-US', { timeZone: TZ })).getDay() === d ? ' class="is-today"' : ''}><th scope="row">週${WEEKDAY[d]}</th><td class="num">${HOURS[d] ? `${HOURS[d][0]}:00–${HOURS[d][1]}:00` : '休息'}</td></tr>`).join('')}
  </tbody></table>`;
  const mapsHref = () => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${PLACE.lat},${PLACE.lng}`)}`;

  /* ---------- 玄關：用幾個問題問出狀況，直接給下一步 ---------- */
  const TREE = {
    start: { q: '你今天來，是因為…', opts: [['risk', '我可能接觸到 HIV，很擔心'], ['test', '我想做篩檢'], ['talk', '我想找人說說話'], ['friends', '想認識人、找個地方待著'], ['family', '我是家人或朋友'], ['org', '我代表學校或單位']] },
    risk: { q: '大概是多久以前？', opts: [['r72', '72 小時內'], ['rmid', '3 天到 3 個月'], ['rlong', '超過 3 個月，或不記得']] },
    test: { q: '第一次來嗎？', opts: [['tfirst', '第一次'], ['tagain', '來過了']] },
  };
  const TRI = [];
  let homeCtx = null;

  const triSlots = (n) => {
    const { open, locById } = homeCtx.slotData;
    if (!open.length) return '<p class="meta">目前沒有開放的駐點時段，可以看布告欄上的外展場次。</p>';
    return `<div class="quick-slots">${open.slice(0, n).map((s) => slotButton(s, locById[s.location_id])).join('')}</div>`;
  };
  function triResult(key) {
    const door = homeCtx.door;
    const call = (n, label, cls = 'ghost') => `<a class="btn ${cls}" href="${tel(n)}">${icon('phone')}${label}</a>`;
    switch (key) {
      case 'r72': return `<div class="answer tone-urgent">
        <h2>先去拿 PEP，現在就出發。</h2>
        <p>PEP 要在 72 小時內開始，越早越好，最好在 24 小時內。醫院急診 24 小時都開，到了直接說「我需要 PEP」。</p>
        ${door.open ? '' : '<p><b>部屋現在熄燈了，但急診不會。</b></p>'}
        <div class="row"><a class="btn urgent" href="#/pep">${icon('clock')}算還剩幾小時</a>${call('1922', '撥 1922 問哪家醫院')}${door.open ? call('0800010569', '撥 0800，現在有人接') : ''}</div></div>`;
      case 'rmid': return `<div class="answer">
        <h2>可以先驗一次，滿 12 週再確認一次。</h2>
        <p>依試劑不同，空窗期約 3 到 12 週。現在驗可以先讓自己安心，最後以滿 12 週的結果為準。</p>
        ${triSlots(3)}
        <div class="row"><a class="btn ghost" href="#/testing/timing">${icon('calendar')}算我的複驗日</a></div></div>`;
      case 'rlong': return `<div class="answer">
        <h2>現在驗的結果，就能代表那一次。</h2>
        <p>挑一個時間來，只要一個暱稱。</p>${triSlots(3)}</div>`;
      case 'tfirst': return `<div class="answer">
        <h2>第一次來，大概是這樣：</h2>
        <ol class="mini-flow"><li>報一個暱稱，不用名字、不用證件</li><li>聊幾句近況，指尖採一點血</li><li>約 15 分鐘看結果，只有你知道</li></ol>
        ${triSlots(3)}
        <div class="row"><a class="btn ghost" href="#/testing">完整流程與常見問題</a></div></div>`;
      case 'tagain': return `<div class="answer">
        <h2>歡迎回來。最近的空檔：</h2>${triSlots(4)}
        <div class="row"><a class="btn ghost" href="#/testing/lookup">查詢或取消預約</a><a class="btn ghost" href="#/testing#reminder">${icon('bell')}每 3 個月提醒我</a></div></div>`;
      case 'talk': return door.open
        ? `<div class="answer"><h2>部屋現在開著，有人在。</h2><p>想用說的就打電話；不想出聲，就寫下來。</p>
            <div class="row">${call('0800010569', '撥 0800-010-569', 'primary')}<a class="btn ghost" href="#/consult">匿名寫下來</a></div>
            <p class="fine">如果有立即的危險，請撥 119。</p></div>`
        : `<div class="answer tone-night"><h2>部屋熄燈了，但你不是一個人。</h2><p>1925 安心專線 24 小時都有人接。也可以把想說的寫下來，部屋開門後回覆你。</p>
            <div class="row">${call('1925', '撥 1925（24 小時）', 'lamp')}<a class="btn ghost-light" href="#/consult">匿名寫下來</a></div>
            <p class="fine">如果有立即的危險，請撥 119。</p></div>`;
      case 'friends': {
        const items = homeCtx.items.filter((x) => ['peer_group', 'talk', 'other'].includes(x.kind)).slice(0, 3);
        return `<div class="answer"><h2>客廳隨時歡迎你。最近有這些：</h2>
          ${items.length ? `<ol class="agenda">${items.map(agendaItem).join('')}</ol>` : '<p class="meta">近期還沒有排定的活動。</p>'}
          <div class="row"><a class="btn ghost" href="#/community">去客廳看看</a></div></div>`;
      }
      case 'family': return `<div class="answer"><h2>你願意來，已經很好了。</h2>
        <p>出櫃是對方對你的信任。你不需要馬上全部懂，也可以為自己找人聊。</p>
        <div class="row"><a class="btn primary" href="#/family">到窗邊看看：給家人與朋友</a><a class="btn ghost" href="#/consult">匿名聊聊</a></div></div>`;
      case 'org': return `<div class="answer"><h2>歡迎。講座、外展篩檢、培訓都可以談。</h2>
        <div class="row"><a class="btn primary" href="#/partners">到會客室送出邀約</a></div></div>`;
      default: return '';
    }
  }
  function genkanHtml() {
    const door = homeCtx.door;
    let node = 'start';
    const parts = [];
    TRI.forEach((ans, i) => {
      const q = TREE[node];
      const label = (q.opts.find(([k]) => k === ans) || [])[1] || '';
      parts.push(`<div class="said"><span class="said-q">${esc(q.q)}</span><span class="said-a">${esc(label)}</span>
        <button class="linkish" type="button" data-action="triBack" data-i="${i}">改一下</button></div>`);
      node = ans;
    });
    let tail;
    if (TREE[node]) {
      const q = TREE[node];
      tail = `<h2 class="ask" id="ask-${node}" tabindex="-1">${esc(q.q)}</h2>
        <div class="choices">${q.opts.map(([k, t]) => `<button class="choice-btn${k === 'risk' ? ' is-urgent' : ''}" type="button" data-action="triPick" data-k="${k}">${esc(t)}</button>`).join('')}</div>`;
    } else {
      tail = `<div id="ask-result" tabindex="-1">${triResult(node)}</div>
        <p class="restart"><button class="linkish" type="button" data-action="triBack" data-i="0">從頭再選一次</button></p>`;
    }
    return `<div class="thread">${parts.join('')}${tail}</div>`;
  }
  function renderGenkan() {
    const box = $('#genkan');
    if (!box) return;
    box.innerHTML = genkanHtml();
    const target = box.querySelector('.ask, #ask-result');
    if (target && TRI.length) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  handlers.click.triPick = (el) => { TRI.push(el.dataset.k); renderGenkan(); };
  handlers.click.triBack = (el) => { TRI.length = Number(el.dataset.i); renderGenkan(); };

  /* ---------- 來過的人說（示範內容；投稿需經審核） ---------- */
  // 「來過的人說」的留言：示範用的測試留言已全部移除；正式留言需經工作人員審核後才放上來
  const NOTES = [];
  handlers.click.leaveNote = () => {
    openDialog(`<form class="sheet-body stack" data-form="note">
      <div class="sheet-head"><h2>留一句話給下一個人</h2><button class="icon-btn" type="button" data-close aria-label="關閉">${icon('x')}</button></div>
      <p class="meta">工作人員看過才會放上來。請不要寫名字，或任何認得出你的事。</p>
      <label class="field">想說的話<textarea name="note" required maxlength="80" rows="3" placeholder="80 字以內"></textarea></label>
      <button class="btn primary" type="submit">送出</button>
    </form>`, 'is-small');
  };
  handlers.submit.note = async (f) => {
    try {
      await api.contact({ name: null, email: null, message: `[留言投稿] ${readForm(f).note}` });
      f.closest('dialog').close();
      toast('收到了，看過之後會放上來');
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 首頁：先問你為什麼來，再告訴你部屋裡有什麼 ---------- */
  /* 彩虹旗六色，依 Gilbert Baker 最初賦予的意義對應服務：
   * 紅＝生命（PEP）、橘＝療癒（篩檢）、黃＝陽光（活動）、綠＝自然（社群）、藍＝寧靜（諮詢與陪伴）、紫＝靈魂（文化祭） */
  const DIRECTORY = [
    ['test', 'orange', '#/testing', '篩檢', '免費、匿名，約 15 分鐘知道結果'],
    ['pep', 'red', '#/pep', 'PEP', '72 小時內，先看這個'],
    ['talk', 'blue', '#/consult', '諮詢', '寫下來，或打電話，有人陪你想'],
    ['group', 'pink', '#/community', '社群', '互助團體、聚會、認識朋友'],
    ['board', 'yellow', '#/events', '行事曆', '篩檢、外展、團體、講座'],
    ['pride', 'violet', '#/pride', '文化祭', '台灣彩虹文化祭，每年秋天'],
    ['prep', 'orange', '#/testing/prep', '篩檢前問卷', '在手機上先填好，9 種語言'],
    ['map', 'orange', '#/testing/map', '篩檢地點', '部屋與桃竹苗外展點'],
    ['family', 'blue', '#/family', '家人與朋友', '他出櫃了，我能做什麼'],
    ['shop', 'pink', '#/store', '義賣小物', '帶一件部屋的東西回家'],
    ['org', 'violet', '#/partners', '學校與單位', '講座、外展、參訪'],
    ['lang', 'blue', '#/lang', 'Languages', 'English, Bahasa, Tiếng Việt, ไทย…'],
  ];
  const WAY = [
    ['到新竹火車站前', '站前 SOGO 百貨的對面，民族路上。'],
    ['找到志光公職那棟大樓', '一樓是志光公職，從旁邊的大樓入口進去。'],
    ['搭電梯到六樓', '出電梯認小熊標誌，按門鈴就好。'],
  ];
  const WORDMARK = 'GisneyLand';
  async function viewHome(seq) {
    if (lastPath !== '/') TRI.length = 0;
    const sched = await loadSchedule();
    if (seq !== renderSeq) return;
    homeCtx = { ...sched, door: doorStatus() };
    const { open } = sched.slotData;
    const g = sched.items.find((x) => ['peer_group', 'talk', 'other'].includes(x.kind));
    const live = {
      test: open[0] ? `下個空檔 ${fmtShort(open[0].starts_at)} ${fmtTime(open[0].starts_at)}` : '',
      talk: homeCtx.door.open ? '現在有人在' : '',
      group: g ? `下一場 ${keyLabel(g.date)}` : '',
      board: `三週內 ${sched.items.filter((x) => x.date <= addDays(todayKey(), 21)).length} 場`,
    };
    const agenda = sched.items.filter((x) => x.date <= addDays(todayKey(), 21)).slice(0, 4);
    const door = homeCtx.door;
    view(`
      <section class="hero" aria-labelledby="hero-h">
        <canvas class="wind" aria-hidden="true"></canvas>
        <div class="hero-inner">
          <p class="door ${door.open ? 'is-open' : 'is-closed'}"><span class="lamp" aria-hidden="true"></span>${esc(door.text)}</p>
          <h1 id="hero-h" class="wordmark"><span class="sr-only">GisneyLand 風城部屋</span>
            <span class="wm-latin" aria-hidden="true">${[...WORDMARK].map((c, i) => `<span style="--i:${i}">${c}</span>`).join('')}</span>
            <span class="wm-zh" aria-hidden="true">風城部屋</span></h1>
          <p class="hero-line">新竹站前六樓的同志社群中心。免費匿名篩檢、有人陪你說話、一起聚會，還有每年秋天的台灣彩虹文化祭。</p>
          <button class="hero-cue" type="button" data-action="toStart">從你今天的狀況開始</button>
        </div>
      </section>

      <section class="start" aria-label="從你的狀況開始"><div class="start-inner" id="genkan">${genkanHtml()}</div></section>

      <section class="index" aria-labelledby="ix-h">
        <h2 id="ix-h" class="index-h">部屋裡有什麼</h2>
        <ul>${DIRECTORY.map(([k, tone, h, t, d]) => `<li><a class="ix t-${tone}" href="${h}"${k === 'lang' ? ' lang="en"' : ''}>
          <span class="ix-name">${esc(t)}</span><span class="ix-desc">${esc(d)}</span>${live[k] ? `<span class="ix-live">${esc(live[k])}</span>` : ''}</a></li>`).join('')}</ul>
      </section>

      <section class="band t-yellow home-agenda" aria-labelledby="ag-h">
        <div class="band-inner">
          <div class="section-head"><h2 id="ag-h">接下來三週</h2><a href="#/events">看整個行事曆</a></div>
          <p class="band-lead">部屋不只在新竹站前那層樓，也會到桃園、苗栗外展。</p>
          ${agenda.length ? `<ol class="agenda">${agenda.map(agendaItem).join('')}</ol>` : empty('接下來三週還沒有排定的場次。')}
        </div>
      </section>

      <section class="band t-violet fest" aria-labelledby="fest-h">
        <div class="marquee" aria-hidden="true"><div class="marquee-track">${'<span>台灣彩虹文化祭</span><span lang="en">GisneyLand Festival</span>'.repeat(4)}</div></div>
        <div class="band-inner fest-body">
          <h2 id="fest-h">每年秋天，<br>我們把彩虹帶上新竹街頭。</h2>
          <p>攤位、舞台、遊行，從 2016 年辦到現在。不是只給同志的節日，是讓每個人都能站出來的那一天。</p>
          <div class="row"><a class="btn on-band" href="#/pride">看文化祭</a><a class="btn ghost-light" href="#/support">報名當志工</a></div>
        </div>
      </section>

      <section class="way" aria-labelledby="way-h">
        <div class="way-text">
          <h2 id="way-h" class="way-big">新竹站前，<br>六樓。</h2>
          <p class="way-addr">${esc(PLACE.address)}</p>
          <ol class="way-steps">${WAY.map(([t, d]) => `<li><strong>${esc(t)}</strong><span>${esc(d)}</span></li>`).join('')}</ol>
          <div class="row"><a class="btn ghost" href="${mapsHref()}" target="_blank" rel="noopener noreferrer">${icon('pin')}在地圖上開啟</a><a class="btn ghost" href="${tel(PLACE.phone)}">${icon('phone')}${esc(PLACE.phone)}</a></div>
        </div>
        <div class="way-hours"><h3>開放時間</h3>${hoursTable()}<p class="fine">國定假日與活動日以粉專公告為準。</p></div>
      </section>

      <section class="band t-pink voices" aria-labelledby="vo-h">
        <div class="band-inner">
          <div class="section-head"><h2 id="vo-h">來過的人說</h2><button class="linkish" type="button" data-action="leaveNote">留一句話</button></div>
          ${NOTES.length ? `<ul>${NOTES.map((n) => `<li><p>${esc(n)}</p></li>`).join('')}</ul>` : '<p class="voices-empty">還沒有放上來的留言。</p>'}
          <p class="fine">投稿經工作人員看過才會放上來。</p>
        </div>
      </section>
      <section class="section home-letter" aria-labelledby="hl-h">
        <div class="section-head"><h2 id="hl-h">電子報</h2><a href="#/newsletter">看詳細說明</a></div>
        <div class="form-narrow">${newsletterForm(null)}</div>
      </section>`);
    const c = app.querySelector('canvas.wind');
    if (c) (window.mountSilk || window.mountWind)?.(c);
  }
  handlers.click.toStart = () => {
    const el = document.querySelector('.start');
    if (!el) return;
    el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.querySelector('.ask')?.focus({ preventScroll: true });
  };

  /* ---------- 篩檢服務（總覽） ---------- */
  const FIRST_STEPS = [
    ['預約或直接到外展現場', '線上選時段只要一個暱稱；外展場次可以直接去。'],
    ['到場說出暱稱或代碼', '不需要給姓名、電話或證件號碼。'],
    ['簡短聊聊與採檢', '工作人員會問近期狀況，用指尖採一點血。不想回答的可以不答。'],
    ['約 15 分鐘看結果', '結果只告訴你本人，不會寄送或留存在公開地方。'],
    ['結果之後', '陰性：一起討論下次什麼時候再驗、要不要了解 PrEP。需要確認時：陪你安排確認檢驗與醫療轉介。'],
  ];
  const TESTING_FAQ = [
    ['真的不用給名字嗎？', '不用。預約只需要暱稱，系統給你一組隨機代碼。聯絡方式是選填，只在你勾選提醒時使用。'],
    ['要錢嗎？', '駐點與外展的匿名篩檢都是免費的。'],
    ['我未成年可以來嗎？', '可以先用匿名諮詢或 0800 專線問我們，工作人員會說明適合你的方式。'],
    ['剛發生風險行為，現在驗有用嗎？', '可能還在空窗期。如果還在 72 小時內，請先看 PEP；超過的話，用「什麼時候驗才準」算出複驗日。'],
  ];

  async function viewTestingHub(seq) {
    const months = [monthKey(0), monthKey(1)];
    const [data, ...outs] = await Promise.all([loadSlots(), ...months.map((m) => api.outreach(m))]);
    if (seq !== renderSeq) return;
    const quick = data.open.slice(0, 4);
    const outreach = outs.flatMap((o, i) => o.items.map((x) => ({ ...x, month: months[i] })));
    view(`
      ${pageHead('篩檢服務', '免費、匿名，大約 15 分鐘知道結果。駐點可以線上預約，外展場次可以直接去。', {
        eyebrow: 'HIV 匿名篩檢',
        extra: `<dl class="keyfacts"><div><dt>費用</dt><dd>免費</dd></div><div><dt>需要給的資料</dt><dd>一個暱稱</dd></div><div><dt>等結果</dt><dd><span class="num">15</span> 分鐘左右</dd></div><div><dt>地點</dt><dd>部屋與桃竹苗外展</dd></div></dl>`,
      })}

      <section class="section" aria-labelledby="q-h">
        <div class="section-head"><h2 id="q-h">最近可以預約的時段</h2><a href="#/testing/book">全部時段</a></div>
        ${quick.length ? `<div class="quick-slots">${quick.map((s) => slotButton(s, data.locById[s.location_id])).join('')}</div>` : empty('目前沒有開放的駐點時段，請看下方外展場次。')}
        <p class="row" style="margin-top:14px"><a href="#/testing/lookup">已經預約了？查詢或取消</a></p>
      </section>

      <section class="section" id="places" aria-labelledby="pl-h">
        <div class="section-head"><h2 id="pl-h">外展場次</h2></div>
        <p class="meta">外展不用預約，在公告時間內直接到現場即可。以下為示範資料。</p>
        ${outreach.length ? `<ul class="outreach-list">${outreach.map((o) => `<li class="outreach">
          <span class="ag-kind k-out">${esc(o.region)}</span>
          <strong>${esc(o.location)}</strong>
          <span class="meta">${esc(o.month.replace('-', ' 年 '))} 月・${esc((o.dates || []).join('、'))}</span>
        </li>`).join('')}</ul>` : empty('這兩個月沒有外展場次。')}
        <h3 class="sub-h">駐點地點</h3>
        <ul class="loc-list">${data.locs.map((l) => `<li><strong>${esc(l.name)}</strong><span class="meta">${esc(l.address || '')}</span>${l.accessible ? '<span class="tag ok">無障礙入口</span>' : ''}</li>`).join('')}</ul>
      </section>

      <section class="section" aria-labelledby="fs-h">
        <div class="section-head"><h2 id="fs-h">第一次來？流程是這樣</h2></div>
        <ol class="steps">${FIRST_STEPS.map(([t, d]) => `<li><strong>${esc(t)}</strong><p>${esc(d)}</p></li>`).join('')}</ol>
        <p class="fine">以上為示範流程，實際以現場工作人員說明為準。</p>
      </section>

      <section class="section tools" aria-label="來之前可以先做的事">
        <a class="tool" href="#/testing/prep">${icon('check')}<strong>篩檢前問卷</strong><span>在手機上先填好，現場直接開始。有 9 種語言。</span></a>
        <a class="tool" href="#/testing/map">${icon('pin')}<strong>篩檢地點</strong><span>部屋和桃竹苗的外展點，可以依距離排序。</span></a>
        <a class="tool" href="#/testing/timing">${icon('calendar')}<strong>什麼時候驗才準？</strong><span>輸入風險行為的日期，算出空窗期與建議的複驗日。</span></a>
        <a class="tool urgent-tool" href="#/pep">${icon('clock')}<strong>72 小時內？</strong><span>PEP 要越早開始越好，先看這頁。</span></a>
      </section>

      <section class="section" id="reminder" aria-labelledby="rm-h">
        <div class="section-head"><h2 id="rm-h">定期篩檢提醒</h2></div>
        <p>有固定伴侶以外的性行為、或正在使用 PrEP 的人，通常建議每 3 個月篩檢一次。下載一個每 3 個月重複的行事曆提醒，標題可以選得低調一點，不會有人知道是什麼。</p>
        <form class="reminder" data-form="reminder">
          <label class="field">第一次提醒日<input type="date" name="date" required value="${esc(addDays(todayKey(), 90))}" min="${esc(todayKey())}"></label>
          <label class="field">行事曆上顯示的標題<select name="title">${NEUTRAL_TITLES.map((t) => `<option>${esc(t)}</option>`).join('')}<option>風城部屋篩檢</option></select></label>
          <button class="btn" type="submit">${icon('bell')}下載提醒（.ics）</button>
        </form>
        <p class="fine">提醒檔直接在你的裝置產生，不會傳給我們。</p>
      </section>

      <section class="section" aria-labelledby="tfaq-h">
        <div class="section-head"><h2 id="tfaq-h">常被問到的</h2></div>
        <div class="faq">${TESTING_FAQ.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>
      </section>`);
    const anchor = location.hash.split('#')[2];
    if (anchor) setTimeout(() => document.getElementById(anchor)?.scrollIntoView(), 0);
  }
  handlers.submit.reminder = (f) => {
    const v = readForm(f);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return toast('請選擇日期', 'err');
    downloadIcs(reminderIcs(v.date, v.title, 3), 'reminder.ics');
    toast('已產生提醒檔，用行事曆 App 開啟即可加入');
  };

  /* ---------- 什麼時候驗才準（空窗期計算） ---------- */
  function viewTiming() {
    view(`
      ${crumb(['篩檢服務', '#/testing'], ['什麼時候驗才準'])}
      ${pageHead('什麼時候驗才準？', '輸入風險行為發生的日期，幫你算出現在的篩檢結果能代表什麼，以及建議的複驗日。', { eyebrow: '空窗期計算' })}
      <div class="guide">
        <div class="guide-main">
          ${tldr('先說重點', [
            'HIV 感染後，身體需要一段時間才驗得出來，這段時間叫「空窗期」。',
            '依試劑不同，空窗期大約 3 週到 12 週。',
            '風險行為後滿 12 週的陰性結果，通常就能代表那一次的風險。',
            '如果還在 72 小時內，先處理 PEP，比等著篩檢更重要。',
          ])}
          <form class="tool-form" data-form="timing">
            <label class="field">風險行為發生在哪一天？<input type="date" name="date" required max="${esc(todayKey())}"></label>
            <button class="btn primary" type="submit">幫我算</button>
          </form>
          <div id="timing-out" aria-live="polite"></div>
          <p class="fine">計算只在你的瀏覽器裡進行，不會送出日期。結果是一般性建議，實際以篩檢人員與醫師判斷為準。</p>
        </div>
        <aside class="guide-side">
          <h2>下一步</h2>
          <a class="btn primary block" href="#/testing/book">預約篩檢</a>
          <a class="btn ghost block" href="#/pep">72 小時內：PEP</a>
          <a class="btn ghost block" href="#/consult">匿名問問題</a>
        </aside>
      </div>`);
  }
  handlers.submit.timing = (f) => {
    const { date } = readForm(f);
    const today = todayKey();
    if (!date) return;
    if (date > today) return toast('日期不能是未來', 'err');
    const days = daysBetween(date, today);
    const retest = addDays(date, 84);
    let tone = 'ok';
    let head;
    let body;
    if (days <= 3) {
      tone = 'urgent';
      head = `才過了 ${days} 天：先處理 PEP`;
      body = `PEP 必須在 72 小時內開始，越早越好。現在篩檢多半還驗不出這次的風險。請先到急診或感染科，之後在 ${keyLabel(retest)}（滿 12 週）再驗一次。`;
    } else if (days < 21) {
      tone = 'warn';
      head = `過了 ${days} 天：還在空窗期`;
      body = `現在驗可能還驗不出這次的風險。可以先驗一次讓自己安心，也可以等到 ${keyLabel(addDays(date, 21))} 之後再驗；最後請在 ${keyLabel(retest)}（滿 12 週）確認一次。`;
    } else if (days < 84) {
      head = `過了 ${days} 天：可以篩檢了`;
      body = `多數試劑已經能驗出。如果結果是陰性，建議在 ${keyLabel(retest)}（滿 12 週）再驗一次確認。`;
    } else {
      head = `過了 ${days} 天：已經過了空窗期`;
      body = '現在的篩檢結果，通常就能代表那一次的風險。';
    }
    $('#timing-out').innerHTML = `<div class="result tone-${tone}">
      <h2>${esc(head)}</h2><p>${esc(body)}</p>
      <div class="row">
        ${days <= 3 ? '<a class="btn urgent" href="#/pep">看 PEP 怎麼做</a>' : '<a class="btn primary" href="#/testing/book">預約篩檢</a>'}
        ${days < 84 ? `<button class="btn ghost" type="button" data-action="icsOnce" data-date="${esc(retest)}">${icon('bell')}把複驗日加入行事曆</button>` : ''}
      </div>
    </div>`;
  };
  handlers.click.icsOnce = (el) => {
    downloadIcs(reminderIcs(el.dataset.date, el.dataset.title || '健康檢查'), 'reminder.ics');
    toast('已產生提醒檔（標題為「健康檢查」）');
  };

  /* ---------- PEP：72 小時內 ---------- */
  function viewPep() {
    const now = new Date();
    const local = `${todayKey()}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
    view(`
      <header class="pep-band">
        <h1>72 小時內，<br>還來得及。</h1>
        <p class="lead">PEP 是暴露後預防性投藥。如果你可能接觸到 HIV（例如保險套破掉、沒有使用保險套、共用針具），PEP 可以大幅降低感染機會。越早開始越有效，最好在 24 小時內，最遲 72 小時。</p>
        <div class="row"><a class="btn lamp lg" href="${tel('1922')}">${icon('phone')}撥 1922 問哪裡可以拿藥</a><a class="btn ghost-light lg" href="${tel('0800010569')}">${icon('phone')}0800-010-569</a></div>
      </header>
      <div class="guide">
        <div class="guide-main">
          <section class="tool-form" aria-labelledby="clock-h">
            <h2 id="clock-h">算算還剩多少時間</h2>
            <form class="tool-row" data-form="pep">
              <label class="field">事情大約發生在<span class="hint">點一下選日期與時間</span><input type="datetime-local" name="at" required max="${esc(local)}"></label>
              <button class="btn urgent" type="submit">計算</button>
            </form>
            <div id="pep-out" aria-live="polite"></div>
          </section>

          <section class="section" aria-labelledby="pep-steps">
            <div class="section-head"><h2 id="pep-steps">現在可以怎麼做</h2></div>
            <ol class="steps">
              <li><strong>現在就出發，不要等到明天</strong><p>到有提供 PEP 的醫院急診或感染科。不確定哪裡有，撥 1922 詢問。</p></li>
              <li><strong>直接說「我需要 PEP」</strong><p>告訴醫師大約什麼時間、發生了什麼事。醫師會評估並開藥。</p></li>
              <li><strong>連續吃滿 28 天</strong><p>中途不要自行停藥。有副作用或忘記吃，問醫師或打 0800 專線。</p></li>
              <li><strong>之後記得篩檢</strong><p>依醫師建議回診與篩檢。可以用「什麼時候驗才準」把日期記下來。</p></li>
            </ol>
          </section>
          <p class="notice">風城部屋不是醫療院所，不能開立 PEP，但可以陪你想下一步。本頁為一般性資訊，費用、補助與用藥以醫師說明為準。</p>
        </div>
        <aside class="guide-side">
          <h2>需要有人陪你想</h2>
          <a class="btn primary block" href="${tel('0800010569')}">打 0800-010-569</a>
          <a class="btn ghost block" href="#/consult">匿名留言</a>
          <a class="btn ghost block" href="#/testing/timing">算複驗日</a>
          <p class="fine">如果你是遭受性侵害，請撥 113 保護專線或 110，也可以直接到醫院急診。</p>
        </aside>
      </div>`);
  }
  handlers.submit.pep = (f) => {
    const { at } = readForm(f);
    const t = new Date(at);
    if (Number.isNaN(t.getTime())) return toast('請選擇時間', 'err');
    const hours = (Date.now() - t.getTime()) / 3.6e6;
    if (hours < 0) return toast('時間不能是未來', 'err');
    const deadline = new Date(t.getTime() + 72 * 3.6e6);
    const left = 72 - hours;
    const dl = fmtDate(deadline.toISOString(), { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
    let html;
    if (left <= 0) {
      html = `<div class="result tone-warn"><h2>已經超過 72 小時</h2><p>一般不建議在這個時間點開始 PEP，但這不代表你一定被感染。請用「什麼時候驗才準」安排篩檢，也可以匿名找我們聊聊。</p>
        <div class="row"><a class="btn primary" href="#/testing/timing">算篩檢與複驗日</a><a class="btn ghost" href="#/consult">匿名諮詢</a></div></div>`;
    } else {
      const h = Math.floor(left);
      html = `<div class="result tone-urgent"><p class="countdown"><b>${h}</b> 小時</p><h2>距離 72 小時還有大約 ${h} 小時</h2>
        <p>最晚請在 <strong>${esc(dl)}</strong> 前開始服藥。${hours <= 24 ? '現在還在 24 小時內，效果最好的時候。' : '越早越好，請現在就出發。'}</p>
        <div class="row"><a class="btn lamp" href="${tel('1922')}">${icon('phone')}撥 1922 問醫院</a></div></div>`;
    }
    $('#pep-out').innerHTML = html;
  };

  /* ---------- 預約篩檢（四步驟） ---------- */
  const STEPS = ['地點', '日期', '時段', '確認'];
  async function viewBook(seq) {
    const { items: locs } = await api.locations();
    if (seq !== renderSeq) return;
    if (!locs.length) {
      view(`${pageHead('預約篩檢', '目前沒有開放預約的地點。')}${empty('請稍後再試，或看外展場次。')}`);
      return;
    }
    if (!locs.some((l) => l.id === BOOK.locationId)) BOOK.locationId = locs[0].id;
    const { items: allSlots } = await api.slots({ location_id: BOOK.locationId });
    if (seq !== renderSeq) return;
    const future = allSlots.filter((s) => isFuture(s.starts_at)).sort(byStart);
    const dateKeys = [...new Set(future.map((s) => dayKey(s.starts_at)))];
    if (!dateKeys.includes(BOOK.date)) BOOK.date = dateKeys[0] || null;
    const slots = future.filter((s) => dayKey(s.starts_at) === BOOK.date);
    if (BOOK.slotId && !slots.some((s) => s.id === BOOK.slotId && s.available > 0)) BOOK.slotId = null;
    const loc = locs.find((l) => l.id === BOOK.locationId) || {};
    const slot = slots.find((s) => s.id === BOOK.slotId);
    const current = slot ? 3 : (BOOK.date ? 2 : 1);

    view(`
      ${crumb(['篩檢服務', '#/testing'], ['預約篩檢'])}
      ${pageHead('預約篩檢', '只需要一個暱稱。完成後會拿到一組匿名代碼，用來查詢或取消。')}
      <ol class="stepper" aria-label="預約步驟">
        ${STEPS.map((t, i) => `<li class="${i < current ? 'is-done' : i === current ? 'is-current' : ''}"${i === current ? ' aria-current="step"' : ''}><span>${i < current ? icon('check') : i + 1}</span>${t}</li>`).join('')}
      </ol>
      <div class="book">
        <div class="book-main">
          <fieldset class="book-step">
            <legend><span class="step-no">1</span>地點</legend>
            <div class="choice-list">
              ${locs.map((l) => `<label class="choice">
                <input type="radio" name="loc" value="${esc(l.id)}" data-change="bookLoc" ${l.id === BOOK.locationId ? 'checked' : ''}>
                <span class="choice-body"><strong>${esc(l.name)}</strong><span class="meta">${esc(l.address || '')}</span>${l.accessible ? '<span class="tag ok">無障礙入口</span>' : ''}</span>
              </label>`).join('')}
            </div>
          </fieldset>
          <fieldset class="book-step">
            <legend><span class="step-no">2</span>日期</legend>
            ${dateKeys.length ? `<div class="pills">${dateKeys.map((k) => `<label class="pill"><input type="radio" name="date" value="${esc(k)}" data-change="bookDate" ${k === BOOK.date ? 'checked' : ''}><span>${esc(keyLabel(k))}</span></label>`).join('')}</div>`
              : empty('這個地點目前沒有可預約的日期，請換個地點，或看外展場次。')}
          </fieldset>
          <fieldset class="book-step">
            <legend><span class="step-no">3</span>時段</legend>
            ${slots.length ? `<div class="slot-grid">${slots.map((s) => {
              const left = Math.max(0, s.available || 0);
              return `<label class="slot"><input type="radio" name="slot" value="${esc(s.id)}" data-change="bookSlot" ${s.id === BOOK.slotId ? 'checked' : ''} ${left > 0 ? '' : 'disabled'}>
                <span class="slot-face"><strong>${esc(fmtTime(s.starts_at))}</strong><small>${left > 0 ? `剩 ${left} 位` : '已額滿'}</small></span></label>`;
            }).join('')}</div>` : empty('這一天沒有可預約的時段。')}
          </fieldset>
        </div>
        <aside class="book-side" aria-labelledby="form-h">
          <h2 id="form-h"><span class="step-no">4</span>確認</h2>
          <dl class="facts">
            <div><dt>地點</dt><dd>${esc(loc.name || '—')}</dd></div>
            <div><dt>日期</dt><dd>${BOOK.date ? esc(keyLabel(BOOK.date)) : '—'}</dd></div>
            <div><dt>時段</dt><dd>${slot ? esc(fmtTime(slot.starts_at)) : '請先選時段'}</dd></div>
          </dl>
          ${slot ? `<form class="stack" data-form="book">
            <label class="field">暱稱 <span class="hint">選填，可用假名</span><input name="alias" maxlength="30" autocomplete="off" placeholder="例如：小綠"></label>
            <label class="field">聯絡方式 <span class="hint">選填</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
            <label class="check"><input type="checkbox" name="consent_reminder"><span>用上面的聯絡方式在前一天提醒我</span></label>
            <label class="field">備註 <span class="hint">選填</span><textarea name="note" maxlength="200" rows="2" placeholder="例如：需要無障礙入口"></textarea></label>
            <p class="fine">請勿填寫身分證字號或證件資料。</p>
            <button class="btn primary lg block" type="submit">確認預約</button>
          </form>` : '<p class="meta">選好時段後，這裡會出現確認按鈕。</p>'}
        </aside>
      </div>`);
  }
  handlers.change.bookLoc = (el) => { BOOK.locationId = el.value; BOOK.date = null; BOOK.slotId = null; render(); };
  handlers.change.bookDate = (el) => { BOOK.date = el.value; BOOK.slotId = null; render(); };
  handlers.change.bookSlot = (el) => { BOOK.slotId = el.value; render(); };

  handlers.submit.book = async (f) => {
    const btn = f.querySelector('button[type="submit"]');
    const v = readForm(f);
    btn.disabled = true;
    try {
      const appt = await api.book({ slot_id: BOOK.slotId, alias: v.alias, contact: v.contact, consent_reminder: !!v.consent_reminder, note: v.note });
      BOOK.slotId = null;
      const locName = appt.location ? appt.location.name : '';
      const when = `${fmtDay(appt.starts_at)} ${fmtTime(appt.starts_at)}`;
      view(`
        <article class="done">
          <h1>到時候見。<br>這是你的匿名代碼：</h1>
          <div class="code-box" role="text" aria-label="預約代碼 ${esc(appt.code)}">${esc(appt.code)}</div>
          <div class="row">
            <button class="btn ghost small" type="button" data-action="copyText" data-value="${esc(appt.code)}">複製代碼</button>
            ${saveBtn('appt', appt.code, `篩檢預約・${locName}`, appt.starts_at)}
            <button class="btn ghost small" type="button" data-action="apptIcs" data-at="${esc(appt.starts_at)}" data-loc="${esc(locName)}">${icon('bell')}加入行事曆（標題：個人行程）</button>
          </div>
          <dl class="facts">
            <div><dt>地點</dt><dd>${esc(locName || '—')}</dd></div>
            <div><dt>時間</dt><dd>${esc(when)}</dd></div>
          </dl>
          <div class="notice"><p>代碼不含你的個人資料。遺失就無法查詢或取消，請截圖、抄下，或存到這台裝置的「我的」。</p></div>
          <div class="row"><a class="btn" href="#/testing/lookup">查詢或取消</a><a class="btn ghost" href="#/testing">回篩檢服務</a></div>
        </article>`);
      window.scrollTo(0, 0);
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };
  handlers.click.apptIcs = (el) => {
    const start = el.dataset.at;
    const end = new Date(new Date(start).getTime() + 30 * 6e4).toISOString();
    downloadIcs(icsDoc([`UID:appt-${Date.now()}@fengcheng-demo`, `DTSTART:${icsStamp(start)}`, `DTEND:${icsStamp(end)}`, 'SUMMARY:個人行程', `LOCATION:${icsText(el.dataset.loc)}`]), 'plan.ics');
    toast('已產生行事曆檔，標題為「個人行程」');
  };

  function renderAppt(a) {
    const booked = a.status === 'booked';
    return `<article class="card">
      <div class="row between"><span class="status ${booked ? 'ok' : 'warn'}">${esc(STATUS_TEXT[a.status] || a.status)}</span><span class="code-inline">${esc(a.code)}</span></div>
      <dl class="facts" style="margin-top:14px">
        <div><dt>地點</dt><dd>${esc(a.location ? a.location.name : '—')}</dd></div>
        <div><dt>時間</dt><dd>${esc(fmtDay(a.starts_at))}　${esc(fmtTime(a.starts_at))}</dd></div>
      </dl>
      ${booked ? `<button class="btn danger block" type="button" data-action="cancelAppt" data-code="${esc(a.code)}">取消這筆預約</button>` : '<p class="muted">這筆預約已不需要處理。</p>'}
    </article>`;
  }
  function viewLookup() {
    view(`
      ${crumb(['篩檢服務', '#/testing'], ['查詢或取消預約'])}
      ${pageHead('查詢或取消預約', '輸入預約時拿到的代碼。要改期的話，先取消再重新預約。')}
      <form class="card form-narrow stack" data-form="lookup">
        <label class="field">預約代碼<input name="code" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="例如 A-XXXXXX" style="text-transform:uppercase"></label>
        <button class="btn primary block" type="submit">查詢</button>
      </form>
      <p class="form-narrow meta" style="margin-top:12px">存過代碼的話，也可以直接到 <a href="#/me">我的</a> 查看。</p>
      <div id="lookup-out" class="form-narrow" style="margin-top:16px" aria-live="polite"></div>`);
  }
  handlers.submit.lookup = async (f) => {
    try {
      const a = await api.appointment(readForm(f).code.toUpperCase());
      $('#lookup-out').innerHTML = renderAppt(a);
    } catch (e) { toast(errMsg(e), 'err'); }
  };
  handlers.click.cancelAppt = async (el) => {
    const ok = await confirmDialog('取消後名額會釋放給其他人，且無法復原。確定要取消這筆預約嗎？', { okText: '取消預約', danger: true });
    if (!ok) return;
    try {
      const a = await api.cancelAppointment(el.dataset.code);
      const out = $('#lookup-out');
      if (out) out.innerHTML = renderAppt(a); else render();
      toast('已取消預約');
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 行事曆（活動＋駐點時段＋外展） ---------- */
  const CAL = { month: null, day: null, filter: '' };
  const CAL_FILTERS = [['', '全部'], ['test', '篩檢'], ['peer_group', '互助團體'], ['talk', '講座與活動']];
  const calMatch = (x) => !CAL.filter || (CAL.filter === 'test' ? ['slot', 'outreach', 'testing'].includes(x.kind) : CAL.filter === 'talk' ? ['talk', 'other'].includes(x.kind) : x.kind === CAL.filter);

  async function viewEvents(seq) {
    const { items: all } = await loadSchedule();
    if (seq !== renderSeq) return;
    const months = [monthKey(0), monthKey(1)];
    if (!months.includes(CAL.month)) CAL.month = months[0];
    const items = all.filter(calMatch);
    const [y, m] = CAL.month.split('-').map(Number);
    const firstDow = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const today = todayKey();
    const byDay = {};
    items.forEach((x) => { (byDay[x.date] = byDay[x.date] || []).push(x); });
    const cells = [];
    for (let i = 0; i < firstDow; i++) cells.push('<li class="cal-pad" aria-hidden="true"></li>');
    for (let d = 1; d <= daysIn; d++) {
      const k = `${CAL.month}-${pad(d)}`;
      const list = byDay[k] || [];
      const past = k < today;
      cells.push(`<li><button type="button" class="cal-day${k === today ? ' is-today' : ''}${k === CAL.day ? ' is-sel' : ''}${past ? ' is-past' : ''}" data-action="calDay" data-value="${k}" aria-pressed="${k === CAL.day}" aria-label="${esc(keyLabel(k))}${list.length ? `，${list.length} 個場次` : ''}"${list.length ? '' : ' disabled'}>
        <span class="cal-n">${d}</span>
        <span class="cal-dots">${list.slice(0, 3).map((x) => `<i class="${KIND[x.kind].c}"></i>`).join('')}</span>
        <span class="cal-tags">${list.slice(0, 2).map((x) => `<em class="${KIND[x.kind].c}">${esc(KIND[x.kind].t)}</em>`).join('')}</span>
      </button></li>`);
    }
    const listItems = CAL.day ? items.filter((x) => x.date === CAL.day) : items.filter((x) => x.date.startsWith(CAL.month));
    view(`
      ${pageHead('行事曆', '篩檢、外展、互助團體與講座，全部在同一張表。點一天看那天的場次。')}
      <div class="cal-bar">
        ${chipGroup('種類', CAL_FILTERS, CAL.filter, 'calFilter')}
        <div class="chips" role="group" aria-label="月份">${months.map((mk) => `<button class="chip" type="button" data-action="calMonth" data-value="${mk}" aria-pressed="${mk === CAL.month}">${Number(mk.slice(5))} 月</button>`).join('')}</div>
      </div>
      <div class="cal-wrap">
        <section class="cal" aria-label="${y} 年 ${m} 月">
          <h2 class="cal-title">${y} 年 ${m} 月</h2>
          <ol class="cal-head" aria-hidden="true">${['一', '二', '三', '四', '五', '六', '日'].map((d) => `<li>${d}</li>`).join('')}</ol>
          <ol class="cal-grid">${cells.join('')}</ol>
          <p class="legend">${['slot', 'outreach', 'peer_group', 'talk'].map((k) => `<span class="${KIND[k].c}">${KIND[k].t}</span>`).join('')}</p>
        </section>
        <section class="cal-list" aria-labelledby="cl-h">
          <div class="section-head"><h2 id="cl-h">${CAL.day ? esc(keyLabel(CAL.day)) : `${m} 月的場次`}</h2>${CAL.day ? '<button class="linkish" type="button" data-action="calDay" data-value="">看整個月</button>' : ''}</div>
          ${listItems.length ? `<ol class="agenda">${listItems.map(agendaItem).join('')}</ol>` : empty('沒有符合的場次。')}
        </section>
      </div>`);
  }
  handlers.click.calDay = (el) => { CAL.day = el.dataset.value === CAL.day ? null : (el.dataset.value || null); render(); };
  handlers.click.calMonth = (el) => { CAL.month = el.dataset.value; CAL.day = null; render(); };
  handlers.click.calFilter = (el) => { CAL.filter = el.dataset.value; CAL.day = null; render(); };

  async function viewEvent(seq, id) {
    const e = await api.event(id);
    if (seq !== renderSeq) return;
    const open = isFuture(e.starts_at);
    const count = e.rsvp_count || 0;
    const full = e.capacity > 0 && count >= e.capacity;
    const k = KIND[e.category] || KIND.other;
    view(`
      ${crumb(['行事曆', '#/events'], ['活動詳情'])}
      <div class="detail">
        <article class="detail-main">
          <span class="ag-kind ${k.c}">${esc(k.t)}</span>
          <h1>${esc(e.title)}</h1>
          <dl class="facts">
            <div><dt>時間</dt><dd>${esc(fmtDay(e.starts_at))}　${esc(fmtRange(e))}</dd></div>
            <div><dt>地點</dt><dd>${esc(e.location || '另行通知')}</dd></div>
            <div><dt>名額</dt><dd>${count} / ${e.capacity || '不限'}${full ? '（已額滿，可候補）' : ''}</dd></div>
          </dl>
          <h2>活動說明</h2>
          <p>${esc(e.summary || '')}</p>
        </article>
        <aside class="side-card" aria-labelledby="rsvp-h">
          <h2 id="rsvp-h">報名</h2>
          ${capBar(count, e.capacity)}
          ${!open ? '<div class="notice warn">活動已開始或結束，無法報名。</div>' : `
          <form class="stack" data-form="rsvp" data-id="${esc(e.id)}">
            <label class="field">暱稱<input name="alias" required maxlength="30" autocomplete="off" placeholder="可用假名，例如：小綠"></label>
            <label class="field">聯絡方式 <span class="hint">選填，只用於活動提醒</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
            <button class="btn primary block" type="submit">${full ? '加入候補' : '確認報名'}</button>
            ${full ? '<p class="fine">名額已滿，送出後會進入候補名單。</p>' : ''}
          </form>`}
          <button class="btn ghost block" type="button" data-action="eventIcs" data-id="${esc(e.id)}">${icon('calendar')}加入行事曆</button>
          ${dayKey(e.starts_at) === todayKey() ? `<a class="btn ghost block" href="#/events/${esc(e.id)}/checkin">活動現場簽到</a>` : '<p class="fine">活動當天，這裡會出現現場簽到。</p>'}
        </aside>
      </div>`);
  }
  handlers.click.eventIcs = async (el) => {
    try { downloadIcs(toIcs(await api.event(el.dataset.id)), 'event.ics'); } catch (e) { toast(errMsg(e), 'err'); }
  };
  handlers.submit.rsvp = async (f) => {
    const btn = f.querySelector('button[type="submit"]');
    const v = readForm(f);
    btn.disabled = true;
    try {
      const r = await api.rsvp(f.dataset.id, { alias: v.alias, contact: v.contact });
      toast(r.status === 'waitlist' ? '已加入候補名單' : '報名成功，到時候見');
      render();
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };

  /* ---------- 匿名諮詢 ---------- */
  function viewConsult() {
    view(`
      ${pageHead('匿名諮詢', '把想問的事寫下來，專人回覆。不需要名字，之後用單號看回覆。', { eyebrow: '不想打電話也沒關係' })}
      <div class="guide">
        <section class="guide-main" id="consult-box" aria-label="諮詢表單">
          <form class="stack" data-form="consult">
            <fieldset><legend class="small-legend">想問哪一類？</legend>
              <div class="pills">${Object.entries(TOPIC_TEXT).map(([v, t], i) => `<label class="pill"><input type="radio" name="topic" value="${v}" ${i === 0 ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
            </fieldset>
            <label class="field">想問的內容<textarea name="message" required maxlength="2000" rows="7" placeholder="不用整理得很好，想到什麼寫什麼。"></textarea></label>
            <label class="field">聯絡方式 <span class="hint">選填；不填也能用單號看回覆</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
            <p class="fine">請不要填身分證字號、病歷號碼等資料。本服務不提供醫療診斷。</p>
            <button class="btn primary lg block" type="submit">送出</button>
          </form>
        </section>
        <aside class="guide-side">
          <h2>想直接說話？</h2>
          <a class="phone-big" href="${tel('0800010569')}"><b>0800-010-569</b><span>同志健康免費諮詢專線</span></a>
          <h2 style="margin-top:22px">送出之後</h2>
          <ol class="mini-steps"><li>拿到一組單號（可以存到「我的」）</li><li>專人看過後回覆</li><li>用單號查回覆</li></ol>
          <a class="btn ghost block" href="#/consult/track">已經送出過？查進度</a>
          <p class="fine">危急時請撥 119，或 1925 安心專線。</p>
        </aside>
      </div>`);
  }
  handlers.submit.consult = async (f) => {
    const btn = f.querySelector('button[type="submit"]');
    const v = readForm(f);
    btn.disabled = true;
    try {
      const r = await api.consult({ topic: v.topic, message: v.message, contact: v.contact });
      $('#consult-box').innerHTML = `
        <div class="done">
          <h2>謝謝你說出來。</h2>
          <p class="meta">這是你的單號：</p>
          <div class="code-box">${esc(r.ticket)}</div>
          <div class="row"><button class="btn ghost small" type="button" data-action="copyText" data-value="${esc(r.ticket)}">複製單號</button>${saveBtn('consult', r.ticket, `匿名諮詢・${TOPIC_TEXT[v.topic] || ''}`, new Date().toISOString())}</div>
          <div class="row"><a class="btn" href="#/consult/track">查進度</a><button class="btn ghost" type="button" data-action="consultAgain">再寫一則</button></div>
        </div>`;
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };
  handlers.click.consultAgain = () => render();

  const CONSULT_ORDER = ['new', 'in_progress', 'replied', 'closed'];
  const consultCard = (c) => {
    const idx = Math.max(0, CONSULT_ORDER.indexOf(c.status));
    return `<article class="card">
      <div class="row between"><span class="status">${esc(STATUS_TEXT[c.status] || c.status)}</span><span class="meta">主題：${esc(TOPIC_TEXT[c.topic] || c.topic)}</span></div>
      <ol class="timeline">${CONSULT_ORDER.map((s, i) => `<li class="${i < idx ? 'is-done' : i === idx ? 'is-current' : ''}">${esc(STATUS_TEXT[s])}</li>`).join('')}</ol>
      <h3>回覆</h3>
      ${(c.replies || []).length ? c.replies.map((r) => `<div class="bubble"><p>${esc(r.body)}</p><time>${esc(fmtDate(r.at))}</time></div>`).join('') : '<p class="muted">還沒有回覆，我們會盡快處理。</p>'}
    </article>`;
  };
  function viewTrack() {
    view(`
      ${crumb(['匿名諮詢', '#/consult'], ['查進度'])}
      ${pageHead('用單號查進度', '輸入送出諮詢時拿到的單號。')}
      <form class="card form-narrow stack" data-form="track">
        <label class="field">諮詢單號<input name="ticket" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="例如 C-XXXXXX"></label>
        <button class="btn primary block" type="submit">查詢</button>
      </form>
      <div id="track-out" class="form-narrow" style="margin-top:16px" aria-live="polite"></div>`);
  }
  handlers.submit.track = async (f) => {
    try { $('#track-out').innerHTML = consultCard(await api.consultation(readForm(f).ticket.toUpperCase())); } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 我的（只存在這台裝置） ---------- */
  async function viewMe(seq) {
    const items = wallet.get();
    const rows = await Promise.all(items.map(async (w) => {
      let status = '';
      let extra = '';
      try {
        if (w.type === 'appt') {
          const a = await api.appointment(w.code);
          status = STATUS_TEXT[a.status] || a.status;
          extra = a.status === 'booked' && isFuture(a.starts_at) ? `<button class="btn danger small" type="button" data-action="cancelAppt" data-code="${esc(w.code)}">取消預約</button>` : '';
        } else if (w.type === 'consult') {
          const c = await api.consultation(w.code);
          status = STATUS_TEXT[c.status] || c.status;
          extra = `<a class="btn ghost small" href="#/consult/track" data-action="prefillTrack" data-code="${esc(w.code)}">看回覆</a>`;
        }
      } catch (e) { status = '查不到（可能已被清除）'; }
      return { w, status, extra };
    }));
    if (seq !== renderSeq) return;
    view(`
      ${pageHead('我的', '你存過的預約代碼與諮詢單號。這些資料只存在這台裝置，部屋看不到。')}
      ${rows.length ? `<ul class="wallet">${rows.map(({ w, status, extra }) => `<li class="wallet-item">
        <div><span class="ag-kind ${w.type === 'appt' ? 'k-test' : w.type === 'consult' ? 'k-group' : 'k-other'}">${esc(WALLET_TYPE[w.type] || '紀錄')}</span>
          <strong class="code-inline">${esc(w.code)}</strong>
          <span class="meta">${esc(w.label || '')}${w.when && w.type === 'appt' ? `・${esc(fmtDay(w.when))} ${esc(fmtTime(w.when))}` : ''}</span></div>
        <div class="wallet-act">${status ? `<span class="status">${esc(status)}</span>` : ''}${extra}
          <button class="btn ghost small" type="button" data-action="walletRemove" data-code="${esc(w.code)}">移除</button></div>
      </li>`).join('')}</ul>
      <p class="row" style="margin-top:18px"><button class="btn ghost" type="button" data-action="walletClear">清除全部</button></p>`
      : `<div class="empty-big"><h2>這裡還是空的</h2><p>預約篩檢或送出諮詢後，可以選擇把代碼存在這裡，就不怕忘記。</p><div class="row center"><a class="btn primary" href="#/testing/book">預約篩檢</a><a class="btn ghost" href="#/consult">匿名諮詢</a></div></div>`}
      <section class="section" aria-labelledby="me-tools">
        <div class="section-head"><h2 id="me-tools">也可以用</h2></div>
        <div class="tools">
          <a class="tool" href="#/testing">${icon('bell')}<strong>定期篩檢提醒</strong><span>每 3 個月提醒一次，標題可以很低調。</span></a>
          <a class="tool" href="#/settings">${icon('user')}<strong>低調模式</strong><span>分頁標題顯示「筆記」，圖示也換成一般的樣子。</span></a>
        </div>
      </section>`);
  }
  handlers.click.walletRemove = (el) => { wallet.set(wallet.get().filter((w) => w.code !== el.dataset.code)); render(); };
  handlers.click.walletClear = async () => {
    if (!(await confirmDialog('要清除這台裝置上存的所有代碼嗎？清除後無法復原。', { okText: '清除', danger: true }))) return;
    wallet.set([]);
    toast('已清除');
    render();
  };
  let pendingTicket = null;
  handlers.click.prefillTrack = (el) => { pendingTicket = el.dataset.code; };

  /* ---------- 社群：互助團體、活動、故事 ---------- */
  const groupCard = (g) => {
    const full = g.capacity > 0 && (g.signup_count || 0) >= g.capacity;
    return `<article class="group">
      <div class="row between"><h3>${esc(g.name)}</h3>${full ? '<span class="status warn">額滿，可候補</span>' : '<span class="status ok">報名中</span>'}</div>
      <p class="meta">${esc(g.schedule || '')}${g.format ? `・${esc(g.format)}` : ''}・已報名 ${g.signup_count || 0} / ${g.capacity || '不限'}</p>
      ${capBar(g.signup_count, g.capacity)}
      <p>${esc(g.description || '')}</p>
      <details class="disclosure"><summary>報名這個團體</summary>
        <form class="stack" data-form="signup" data-id="${esc(g.id)}">
          <label class="field">暱稱<input name="alias" required maxlength="30" autocomplete="off" placeholder="可用假名"></label>
          <label class="field">聯絡方式 <span class="hint">選填</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
          <div><button class="btn primary" type="submit">${full ? '加入候補' : '送出報名'}</button></div>
        </form>
      </details>
    </article>`;
  };
  async function viewCommunity(seq) {
    const [{ items: groups }, sched, { items: reports }] = await Promise.all([api.groups(), loadSchedule(), api.posts({ type: 'report' })]);
    if (seq !== renderSeq) return;
    const upcoming = sched.items.filter((x) => ['peer_group', 'talk', 'other'].includes(x.kind)).slice(0, 4);
    view(`
      ${pageHead('社群', '篩檢之外，部屋也是一個可以認識人、一起撐過難關的地方。', { eyebrow: '找到一起走的人' })}
      <section class="section" aria-labelledby="g-h">
        <div class="section-head"><h2 id="g-h">互助團體</h2></div>
        <p class="meta">由受過訓練的工作人員與志工帶領。報名只要暱稱，團體內的事留在團體內。</p>
        ${groups.length ? `<div class="group-list">${groups.map(groupCard).join('')}</div>` : empty('目前沒有開放的團體')}
      </section>
      <section class="section" aria-labelledby="up-h">
        <div class="section-head"><h2 id="up-h">接下來的活動</h2><a href="#/events">行事曆</a></div>
        ${upcoming.length ? `<ol class="agenda">${upcoming.map(agendaItem).join('')}</ol>` : empty('近期沒有活動，敬請期待。')}
      </section>
      <section class="section" aria-labelledby="st-h">
        <div class="section-head"><h2 id="st-h">我們一起做過的事</h2><a href="#/news">全部報導</a></div>
        <p class="meta">彩虹文化祭、風城跨界影展……這些年在新竹街頭留下的痕跡。</p>
        <ul class="news-list">${reports.slice(0, 6).map(newsItem).join('')}</ul>
      </section>
      <section class="section split-cta">
        <a href="#/store"><strong>義賣小物</strong><span>帶一件部屋的東西回家</span></a>
        <a href="#/support"><strong>成為志工</strong><span>外展、活動、陪伴</span></a>
      </section>`);
  }
  handlers.submit.signup = async (f) => {
    const v = readForm(f);
    try {
      const r = await api.signup(f.dataset.id, { alias: v.alias, contact: v.contact });
      toast(r.status === 'waitlist' ? '已加入候補' : '已送出報名，我們會與你聯絡');
      f.reset();
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 家人與朋友 ---------- */
  function viewFamily() {
    view(`
      ${pageHead('給家人與朋友', '有人跟你出櫃，或你擔心身邊的人。你願意來看這一頁，已經是很好的開始。', { eyebrow: '家人・朋友・伴侶' })}
      <div class="guide">
        <div class="guide-main">
          ${tldr('先說重點', [
            '出櫃是對方對你的信任，不是需要被「處理」的問題。',
            '你不需要馬上全部懂，也可以有自己的情緒。',
            '先聽，少急著給答案；問「我可以怎麼支持你？」',
            '不要替對方向其他人出櫃，那是他自己的決定。',
          ])}
          <section class="section" aria-labelledby="fm-1">
            <div class="section-head"><h2 id="fm-1">如果你心裡很亂</h2></div>
            <p>震驚、擔心、難過、困惑，都是很常見的反應。部屋過去的新聞稿〈同志勇敢「出櫃」 僅2%親友不接納〉提到，多數親友最後都選擇接納。給彼此一點時間。</p>
            <p>你也可以為自己找人聊：匿名諮詢選「家庭」，或打 0800 專線，工作人員會陪你整理想法。</p>
          </section>
          <section class="section" aria-labelledby="fm-2">
            <div class="section-head"><h2 id="fm-2">如果你擔心對方的健康</h2></div>
            <p>同志不等於愛滋，擔心可以用關心的方式說出來。你可以把這個網站分享給他：篩檢免費、匿名，他可以自己決定要不要來。</p>
          </section>
        </div>
        <aside class="guide-side">
          <h2>可以做的事</h2>
          <a class="btn primary block" href="#/consult">匿名諮詢（選「家庭」）</a>
          <a class="btn ghost block" href="${tel('0800010569')}">${icon('phone')}0800-010-569</a>
          <button class="btn ghost block" type="button" data-action="share">把網站分享給他</button>
        </aside>
      </div>`);
  }
  handlers.click.share = async () => {
    const url = location.origin + location.pathname;
    try {
      if (navigator.share) await navigator.share({ title: '風城部屋', url });
      else { await navigator.clipboard.writeText(url); toast('已複製網址'); }
    } catch (e) { /* 使用者取消分享 */ }
  };

  /* ---------- 學校與單位合作 ---------- */
  const PARTNER_TYPES = ['性別友善／性健康講座', '外展匿名篩檢合作', '參訪與空間使用', '員工或志工培訓', '媒體採訪', '其他'];
  function viewPartners() {
    view(`
      ${pageHead('學校與單位合作', '我們可以到校園、企業、社福單位與社區，帶講座、辦外展篩檢，或一起做性別友善的事。', { eyebrow: '給學校・企業・社福・媒體' })}
      <ul class="offer-list">
        <li><strong>講座與工作坊</strong><p>多元性別、性健康、HIV 與篩檢的基本知識，依對象調整內容與長度。</p></li>
        <li><strong>外展匿名篩檢</strong><p>在活動或校園設攤，提供匿名快篩與諮詢。</p></li>
        <li><strong>培訓</strong><p>給第一線工作者、輔導老師、志工的友善服務培訓。</p></li>
        <li><strong>參訪與空間使用</strong><p>帶班級或團體來六樓看看，或借用空間辦小型聚會。</p></li>
      </ul>
      <p class="fine">以上合作類型為改版示範的整理，實際項目以部屋回覆為準。</p>
      <section class="section" aria-labelledby="pf-h">
        <div class="section-head"><h2 id="pf-h">送出邀約</h2><a href="#/news">新聞稿與報導</a></div>
        <form class="card form-wide stack" data-form="partner">
          <div class="form-grid">
            <label class="field">單位名稱<input name="org" required maxlength="60" autocomplete="organization"></label>
            <label class="field">聯絡人<input name="person" required maxlength="30" autocomplete="name"></label>
            <label class="field">Email<input type="email" name="email" required maxlength="120" autocomplete="email"></label>
            <label class="field">希望的日期 <span class="hint">選填</span><input name="when" maxlength="40" placeholder="例如：3 月中旬平日下午"></label>
          </div>
          <fieldset><legend class="small-legend">想合作的類型</legend>
            <div class="pills">${PARTNER_TYPES.map((t, i) => `<label class="pill"><input type="radio" name="kind" value="${esc(t)}" ${i === 0 ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>
          </fieldset>
          <label class="field">說明<textarea name="msg" required maxlength="1500" rows="5" placeholder="對象、人數、場地、想討論的主題"></textarea></label>
          <button class="btn primary" type="submit">送出邀約</button>
        </form>
      </section>`);
  }
  handlers.submit.partner = async (f) => {
    const v = readForm(f);
    try {
      await api.contact({ name: `${v.org}／${v.person}`, email: v.email, message: `[合作邀約：${v.kind}]${v.when ? `（希望日期：${v.when}）` : ''}\n${v.msg}` });
      f.reset();
      toast('已收到邀約，我們會用 Email 回覆你');
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 支持部屋 ---------- */
  const VOLUNTEER_AREAS = ['外展篩檢現場', '活動與彩虹文化祭', '設計與文字', '陪伴與關懷'];
  function viewSupport() {
    view(`
      ${pageHead('支持部屋', '讓六樓的燈一直亮著，需要很多人。', { eyebrow: '一起來' })}
      <section class="section split-cta">
        <a href="#/store"><strong>義賣小物</strong><span>布章、周邊，所得用於社群服務</span></a>
        <a href="#/events"><strong>來參加活動</strong><span>人來了，社群就在</span></a>
        <button type="button" data-action="share"><strong>分享給需要的人</strong><span>一個連結，可能幫到一個人</span></button>
      </section>
      <section class="section" aria-labelledby="vf-h">
        <div class="section-head"><h2 id="vf-h">當志工</h2></div>
        <form class="card form-wide stack" data-form="volunteer">
          <div class="form-grid">
            <label class="field">怎麼稱呼你<input name="alias" required maxlength="30" autocomplete="off"></label>
            <label class="field">Email<input type="email" name="email" required maxlength="120" autocomplete="email"></label>
          </div>
          <fieldset><legend class="small-legend">想參與的事（可複選）</legend>
            <div class="pills">${VOLUNTEER_AREAS.map((t) => `<label class="pill"><input type="checkbox" name="area_${esc(t)}"><span>${esc(t)}</span></label>`).join('')}</div>
          </fieldset>
          <label class="field">方便的時間<input name="time" maxlength="60" placeholder="例如：週末下午、每月一次"></label>
          <label class="field">想說的話 <span class="hint">選填</span><textarea name="msg" maxlength="800" rows="3"></textarea></label>
          <button class="btn primary" type="submit">送出</button>
        </form>
      </section>`);
  }
  handlers.submit.volunteer = async (f) => {
    const v = readForm(f);
    const areas = VOLUNTEER_AREAS.filter((t) => v[`area_${t}`]);
    try {
      await api.contact({ name: v.alias, email: v.email, message: `[志工報名] 想參與：${areas.join('、') || '未選'}；方便時間：${v.time || '未填'}\n${v.msg || ''}` });
      f.reset();
      toast('謝謝你！我們會用 Email 跟你聯絡');
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 其他語言（篩檢說明沿用 GisneyLand 正式站的翻譯） ---------- */
  const LOCALE_NAMES = { 'zh-TW': '中文', en: 'English', id: 'Bahasa Indonesia', th: 'ไทย', vi: 'Tiếng Việt', my: 'မြန်မာ', tl: 'Tagalog', km: 'ខ្មែរ', bn: 'বাংলা' };
  const T = (key, loc) => {
    const I = window.PREP_I18N;
    if (!I || !I.rows[key]) return key;
    const i = Math.max(0, I.locales.indexOf(loc));
    return I.rows[key][i] || I.rows[key][0];
  };
  function viewLang() {
    const locs = (window.PREP_I18N ? window.PREP_I18N.locales : ['zh-TW', 'en']).filter((l) => l !== 'zh-TW');
    const facts = `<ul class="lang-facts">
      <li>${icon('pin')}<span class="num">${esc(PLACE.address)}</span></li>
      <li>${icon('clock')}<span class="num">Tue–Sat 14:00–22:00</span></li>
      <li>${icon('phone')}<a class="num" href="${tel(PLACE.phone)}">${esc(PLACE.phone)}</a></li>
      <li>${icon('phone')}<a class="num" href="${tel('0800010569')}">0800-010-569</a></li>
    </ul>`;
    view(`
      <header class="page-head"><h1 lang="en">Other languages</h1>
        <p class="lead" lang="en">Free, anonymous HIV testing at GisneyLand, 6th floor, across from SOGO at Hsinchu Station. The pre-test questionnaire is available in 8 languages: fill it in on your phone and show it to the screener.</p>
        ${facts}</header>
      <nav class="lang-index" aria-label="Languages">${locs.map((l) => `<a href="#lang-${l}" lang="${l}">${esc(LOCALE_NAMES[l] || l)}</a>`).join('')}<a href="#lang-ja" lang="ja">日本語</a></nav>
      <div class="lang-list">
        ${locs.map((l) => `<section class="lang-block" id="lang-${l}" lang="${l}" aria-labelledby="lh-${l}">
          <h2 id="lh-${l}"><span class="lang-name">${esc(LOCALE_NAMES[l] || l)}</span>${esc(T('notice_title', l))}</h2>
          <p>${esc(T('notice_paragraph', l))}</p>
          <div class="row"><a class="btn primary" href="#/testing/prep?lang=${l}">${esc(T('title', l))}</a>${l === 'en' ? '<a class="btn ghost" href="#/pep">PEP: within 72 hours</a>' : ''}</div>
        </section>`).join('')}
        <section class="lang-block" id="lang-ja" lang="ja" aria-labelledby="lh-ja">
          <h2 id="lh-ja"><span class="lang-name">日本語</span>ご案内</h2>
          <p>HIV 検査は無料・匿名です。名前や身分証は不要、約 15 分で結果が分かります。72 時間以内に感染の可能性がある場合は、病院の救急外来で PEP を相談してください。</p>
          <div class="row"><a class="btn primary" href="#/testing/book">検査を予約（中国語）</a></div>
        </section>
      </div>
      <p class="fine" lang="en">Questionnaire translations come from the GisneyLand website. Booking pages are in Chinese; staff can help on site.</p>`);
    const anchor = location.hash.split('#')[2];
    if (anchor) setTimeout(() => document.getElementById(anchor)?.scrollIntoView(), 0);
  }

  /* ---------- 篩檢前問卷：在手機上先填好，到現場交給篩檢員（只存在這個分頁） ---------- */
  const PREP_KEY = 'fch-prep';
  const PREP_STEPS = ['notice_title', 'risk_title', 'frequency_screening', 'screening_answer_title'];
  const YN = ['yes', 'no'];
  const PREP_Q = [
    { sec: 'risk_relationship_title', k: 'frequency_sex', o: YN },
    { k: 'frequency_condom', o: YN, if: (a) => a.frequency_sex === 'yes' },
    { k: 'frequency_closed_relationship', o: ['yes', 'no', 'none'], if: (a) => a.frequency_sex === 'yes' },
    { k: 'relationship_aids_question', o: ['yes', 'no', 'unknown'], if: (a) => a.frequency_sex === 'yes' && ['yes', 'no'].includes(a.frequency_closed_relationship) },
    { k: 'frequency_online_dating', o: YN, if: (a) => a.frequency_sex === 'yes' },
    { k: 'frequency_public_dating', o: YN, if: (a) => a.frequency_sex === 'yes' },
    { k: 'frequency_sex_work', o: YN, if: (a) => a.frequency_sex === 'yes' },
    { k: 'frequency_sex_consumption', o: YN, if: (a) => a.frequency_sex === 'yes' },
    { sec: 'risk_substance_title', k: 'frequency_alcohol', o: YN, if: (a) => a.frequency_sex === 'yes' },
    { k: 'frequency_drug', o: YN, if: (a) => a.frequency_sex === 'yes' },
    { k: 'usage_drug', o: YN },
    { k: 'frequency_drug_now', o: YN, if: (a) => a.usage_drug === 'yes' },
    { sec: 'risk_condition_title', k: 'frequency_std', o: YN },
  ];
  const PREP_Q2 = [
    { k: 'frequency_screening', o: ['never', 'oftenly', 'regularly'] },
    { k: 'last_screening', date: true, if: (a) => a.frequency_screening && a.frequency_screening !== 'never' },
    { k: 'frequency_pep', o: YN },
    { k: 'frequency_pep_willingness', o: YN },
    { k: 'frequency_prep', o: YN },
    { k: 'frequency_prep_willingness', o: YN },
  ];
  const optLabel = (k, v, loc) => (k === 'frequency_screening' ? T(`frequency_screening_${v}`, loc)
    : T({ yes: 'true', no: 'false', unknown: 'unknown', none: 'no_fixed_partner' }[v], loc));
  function prepState() {
    try { return { lang: 'zh-TW', step: 0, a: {}, ...JSON.parse(sessionStorage.getItem(PREP_KEY) || '{}') }; } catch (e) { return { lang: 'zh-TW', step: 0, a: {} }; }
  }
  const prepSave = (st) => sessionStorage.setItem(PREP_KEY, JSON.stringify(st));
  const visibleQs = (list, a) => list.filter((q) => !q.if || q.if(a));
  function prepQuestion(q, st) {
    const L = st.lang;
    const v = st.a[q.k];
    const head = q.sec ? `<h3 class="prep-sec">${esc(T(q.sec, L))}</h3>` : '';
    if (q.date) {
      return `${head}<label class="field prep-q">${esc(T(q.k, L))}<input type="date" name="${q.k}" value="${esc(v || '')}" max="${esc(todayKey())}" data-change="prepAns"></label>`;
    }
    return `${head}<fieldset class="prep-q${v ? ' is-answered' : ''}"><legend>${esc(T(q.k, L))}</legend>
      <div class="pills">${q.o.map((o) => `<label class="pill"><input type="radio" name="${q.k}" value="${o}" data-change="prepAns" ${v === o ? 'checked' : ''}><span>${esc(optLabel(q.k, o, L))}</span></label>`).join('')}</div>
    </fieldset>`;
  }
  function viewPrep() {
    const st = prepState();
    const qp = new URLSearchParams((location.hash.split('?')[1] || '').split('#')[0]);
    if (qp.get('lang') && LOCALE_NAMES[qp.get('lang')] && qp.get('lang') !== st.lang) { st.lang = qp.get('lang'); prepSave(st); }
    const L = st.lang;
    const dir = 'ltr';
    const stepper = `<ol class="stepper" aria-label="${esc(T('title', L))}">${PREP_STEPS.map((k, i) => `<li class="${i < st.step ? 'is-done' : i === st.step ? 'is-current' : ''}"${i === st.step ? ' aria-current="step"' : ''}><span class="num">${i + 1}</span>${esc(T(k, L))}</li>`).join('')}</ol>`;
    const langPick = `<label class="field lang-pick">${esc(T('language', L))}<select data-change="prepLang">${Object.entries(LOCALE_NAMES).map(([k, n]) => `<option value="${k}" ${k === L ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
    let body = '';
    const nav = (canNext, nextLabel = T('question_next', L)) => `<div class="row prep-nav">
      ${st.step > 0 ? `<button class="btn ghost" type="button" data-action="prepStep" data-d="-1" >上一步</button>` : ''}
      <button class="btn primary" type="button" data-action="prepStep" data-d="1" ${canNext ? '' : 'disabled'}>${esc(nextLabel)}</button></div>`;
    if (st.step === 0) {
      body = `<section class="prep-panel" lang="${L}" dir="${dir}">
        <h2>${esc(T('notice_title', L))}</h2>
        <p>${esc(T('notice_paragraph', L))}</p>
        <label class="check"><input type="checkbox" data-change="prepAns" name="consent_screening" ${st.a.consent_screening ? 'checked' : ''}><span>${esc(T('consent_screening', L))}</span></label>
        <label class="check"><input type="checkbox" data-change="prepAns" name="consent_needle" ${st.a.consent_needle ? 'checked' : ''}><span>${esc(T('consent_needle', L))}</span></label>
        ${nav(st.a.consent_screening && st.a.consent_needle)}
      </section>`;
    } else if (st.step === 1 || st.step === 2) {
      const qs = visibleQs(st.step === 1 ? PREP_Q : PREP_Q2, st.a);
      const done = qs.every((q) => q.date || st.a[q.k]);
      body = `<section class="prep-panel" lang="${L}" dir="${dir}">
        <h2>${esc(T(PREP_STEPS[st.step], L))}</h2>
        ${qs.map((q) => prepQuestion(q, st)).join('')}
        ${nav(done)}
      </section>`;
    } else {
      const all = [...visibleQs(PREP_Q, st.a), ...visibleQs(PREP_Q2, st.a)];
      const ans = (q, loc) => (q.date ? (st.a[q.k] || '—') : (st.a[q.k] ? optLabel(q.k, st.a[q.k], loc) : '—'));
      body = `<section class="prep-panel prep-summary" aria-labelledby="sum-h">
        <h2 id="sum-h" lang="${L}">${esc(T('screening_answer_title', L))}</h2>
        <p class="meta">到了現場，把這個畫面拿給篩檢員看。答案只存在這個分頁，關掉就清除。</p>
        <dl class="sum-list">${all.map((q) => `<div><dt>${esc(T(q.k, 'zh-TW'))}${L !== 'zh-TW' ? `<small lang="${L}">${esc(T(q.k, L))}</small>` : ''}</dt><dd>${esc(ans(q, 'zh-TW'))}${L !== 'zh-TW' && !q.date ? ` <small lang="${L}">${esc(ans(q, L))}</small>` : ''}</dd></div>`).join('')}</dl>
        <div class="row">
          <button class="btn primary" type="button" data-action="prepHandoff" lang="${L}">${esc(T('handoff_screening', L))}</button>
          <button class="btn ghost" type="button" data-action="prepStep" data-d="-1">上一步</button>
          <button class="btn ghost" type="button" data-action="prepClear">清除答案</button>
        </div>
      </section>`;
    }
    view(`
      ${crumb(['篩檢服務', '#/testing'], ['篩檢前問卷'])}
      ${pageHead('篩檢前問卷', '來之前先在手機上填好，現場就能直接開始。答案只存在這個分頁，不會送出。', { extra: langPick })}
      ${stepper}
      ${body}
      <p class="fine">題目與翻譯取自 GisneyLand 正式站的自我健康管理問卷。這裡只做示範，不會上傳任何答案。</p>`);
  }
  handlers.change.prepLang = (el) => { const st = prepState(); st.lang = el.value; prepSave(st); history.replaceState(null, '', '#/testing/prep'); render(); };
  handlers.change.prepAns = (el) => {
    const st = prepState();
    st.a[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    prepSave(st);
    const y = window.scrollY;
    render().then(() => window.scrollTo(0, y));
  };
  handlers.click.prepStep = (el) => {
    const st = prepState();
    st.step = Math.min(3, Math.max(0, st.step + Number(el.dataset.d)));
    prepSave(st);
    render().then(() => { window.scrollTo(0, 0); app.querySelector('.prep-panel h2')?.focus?.(); });
  };
  handlers.click.prepClear = async () => {
    if (!(await confirmDialog('要清除所有答案嗎？', { okText: '清除', danger: true }))) return;
    sessionStorage.removeItem(PREP_KEY);
    render();
  };
  handlers.click.prepHandoff = () => {
    const dlg = openDialog(`<div class="sheet-body handoff">
      <div class="sheet-head"><h2>給篩檢員</h2><button class="icon-btn" type="button" data-close aria-label="關閉">${icon('x')}</button></div>
      <p>受檢者已在手機上完成篩檢前問卷，請往下核對答案。</p>
      ${app.querySelector('.sum-list') ? app.querySelector('.sum-list').outerHTML : ''}
      <button class="btn primary block" type="button" data-close>核對完成</button>
    </div>`, 'is-handoff');
    dlg.querySelector('h2').focus();
  };

  /* ---------- 篩檢地點地圖（座標取自 GisneyLand 正式站的篩檢地點資料） ---------- */
  const PLACES = [
    { id: 'heya', name: '風城部屋', note: '開放時間內都可以來篩檢', kind: 'home', lng: 120.9718535, lat: 24.8035879, area: '新竹市東區' },
    { id: 'jiaren', name: '嘉仁體健公園', note: '外展點，場次看行事曆', kind: 'out', lng: 121.017968, lat: 24.82767, area: '新竹縣竹北市' },
    { id: 'jinshan', name: '金山亭（金山六街公園）', note: '外展點，場次看行事曆', kind: 'out', lng: 121.019375, lat: 24.777017, area: '新竹市東區' },
    { id: 'shizi', name: '獅子亭（竹南頭份運動公園）', note: '外展點，場次看行事曆', kind: 'out', lng: 120.8881885, lat: 24.6895851, area: '苗栗縣竹南鎮' },
  ];
  const RAIL = [['苗栗', 120.8223, 24.5703], ['竹南', 120.8806, 24.6866], ['新竹', 120.9716, 24.8016], ['竹北', 121.0093, 24.8392], ['湖口', 121.0449, 24.9031], ['中壢', 121.2257, 24.9536], ['桃園', 121.3136, 24.9891]];
  const geoKm = (a, b) => {
    const R = 6371;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLng = ((b.lng - a.lng) * Math.PI) / 180;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  };
  let mapMe = null;
  function mapSvg() {
    const lat0 = 24.78;
    const k = 860;
    const cos = Math.cos((lat0 * Math.PI) / 180);
    const P = (lng, lat) => [Math.round((lng - 120.78) * cos * k), Math.round((25.02 - lat) * k)];
    const rail = RAIL.map(([, lng, lat]) => P(lng, lat).join(',')).join(' ');
    const STN_LABEL = { 新竹: [-8, 22, 'end'], 竹北: [-10, -4, 'end'], 中壢: [0, -12, 'middle'], 桃園: [0, -12, 'middle'] };
    const labelPos = { heya: [-14, -10, 'end'], jiaren: [12, 4, 'start'], jinshan: [12, 12, 'start'], shizi: [12, 4, 'start'] };
    return `<svg class="place-map" viewBox="0 0 470 400" role="img" aria-labelledby="map-t">
      <title id="map-t">桃竹苗篩檢地點示意圖，沿著台鐵縱貫線由苗栗到桃園</title>
      <polyline class="pm-rail" points="${rail}"/>
      ${RAIL.map(([n, lng, lat]) => { const [x, y] = P(lng, lat); const [dx, dy, an] = STN_LABEL[n] || [-10, 4, 'end']; return `<g class="pm-stn"><circle cx="${x}" cy="${y}" r="3.5"/><text x="${x + dx}" y="${y + dy}" text-anchor="${an}">${n}</text></g>`; }).join('')}
      ${PLACES.map((p) => { const [x, y] = P(p.lng, p.lat); const [dx, dy, a] = labelPos[p.id]; return `<a href="#place-${p.id}" class="pm-pt pm-${p.kind}"><circle cx="${x}" cy="${y}" r="${p.kind === 'home' ? 9 : 6}"/><text x="${x + dx}" y="${y + dy}" text-anchor="${a}">${esc(p.kind === 'home' ? '風城部屋 6F' : p.name.replace(/（.*/, ''))}</text></a>`; }).join('')}
      ${mapMe ? (() => { const [x, y] = P(mapMe.lng, mapMe.lat); return x > -20 && x < 490 && y > -20 && y < 420 ? `<g class="pm-me"><circle cx="${x}" cy="${y}" r="6"/><text x="${x + 10}" y="${y - 8}">你在這附近</text></g>` : ''; })() : ''}
    </svg>`;
  }
  async function viewMap(seq) {
    const sched = await loadSchedule();
    if (seq !== renderSeq) return;
    const outs = sched.items.filter((x) => x.kind === 'outreach' || x.kind === 'slot').slice(0, 4);
    const list = PLACES.map((p) => ({ ...p, km: mapMe ? geoKm(mapMe, p) : null })).sort((a, b) => (a.km == null ? 0 : a.km - b.km));
    view(`
      ${crumb(['篩檢服務', '#/testing'], ['篩檢地點'])}
      ${pageHead('篩檢地點', '部屋開門的時候都能篩檢；公園的外展點只在公告的場次才有人。')}
      <div class="map-wrap">
        <figure class="map-fig">${mapSvg()}<figcaption class="fine">示意圖，不是實際比例的地圖。灰線是台鐵縱貫線。</figcaption></figure>
        <div class="map-side">
          <div class="row"><button class="btn ghost" type="button" data-action="locateMe">${icon('pin')}${mapMe ? '重新定位' : '依離我多遠排序'}</button></div>
          <p class="fine">位置只在你的瀏覽器裡計算距離，不會送出。</p>
          <ul class="place-list">${list.map((p) => `<li id="place-${p.id}" class="${p.kind === 'home' ? 'is-home' : ''}">
            <strong>${esc(p.name)}</strong>
            <span class="meta">${esc(p.area)}${p.km != null ? `　距離約 <span class="num">${p.km < 10 ? p.km.toFixed(1) : Math.round(p.km)}</span> 公里` : ''}</span>
            <span>${esc(p.note)}</span>
            <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.lat},${p.lng}`)}" target="_blank" rel="noopener noreferrer">在地圖上開啟</a>
          </li>`).join('')}</ul>
        </div>
      </div>
      <section class="section" aria-labelledby="mo-h">
        <div class="section-head"><h2 id="mo-h">最近的外展與駐點</h2><a href="#/events">行事曆</a></div>
        ${outs.length ? `<ol class="agenda">${outs.map(agendaItem).join('')}</ol>` : empty('最近沒有排定的外展場次。')}
      </section>`);
  }
  handlers.click.locateMe = () => {
    if (!navigator.geolocation) return toast('這個瀏覽器不能定位', 'err');
    navigator.geolocation.getCurrentPosition((pos) => {
      mapMe = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      render();
    }, () => toast('沒有拿到位置。可以在瀏覽器設定允許定位，或直接看清單', 'err'), { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 });
  };

  /* ---------- 彩虹文化祭 ---------- */
  function viewPride() {
    view(`
      <header class="page-head pride-head">
        <h1>彩虹文化祭</h1>
        <p class="lead">每年秋天，部屋和夥伴們把攤位、舞台與遊行帶到新竹街上。不是只給同志的節日，是讓每個人都能一起站出來的日子。</p>
      </header>
      <div class="pride-cols">
        <section aria-labelledby="pr-1"><h2 id="pr-1">為什麼要辦</h2>
          <p>記得每個人在生活裡承受過的偏見，也讓更多人看見多樣的生活方式。透過攤位、展演與座談，彩虹文化不再只屬於特定社群，而是一個大家都能參與的公共場合。</p></section>
        <section aria-labelledby="pr-2"><h2 id="pr-2">我們想要的樣子</h2>
          <dl class="pride-values"><div><dt>包容</dt><dd>不論身分背景，都能安全地參加。</dd></div><div><dt>參與</dt><dd>友善的支持者、夥伴與路過的人都歡迎。</dd></div><div><dt>連結</dt><dd>把社群、機構與在地居民串在一起，一年接著一年。</dd></div></dl></section>
        <section aria-labelledby="pr-3"><h2 id="pr-3">想一起做</h2>
          <p>擺攤、表演、當志工、贊助，都可以從這裡開始。最新消息以粉專公告為準。</p>
          <div class="row"><a class="btn primary" href="#/support">報名當志工</a><a class="btn ghost" href="https://www.facebook.com/gisneylandfestival" target="_blank" rel="noopener noreferrer">${icon('external')}文化祭粉專</a></div></section>
      </div>
      <section class="section" aria-labelledby="pr-news"><div class="section-head"><h2 id="pr-news">這些年的報導</h2><a href="#/news">全部公告</a></div>
        <div id="pride-news"></div></section>`);
    api.posts({ q: '彩虹' }).then(({ items }) => {
      const box = $('#pride-news');
      if (box) box.innerHTML = items.length ? `<ul class="news-list">${items.slice(0, 8).map(newsItem).join('')}</ul>` : empty('目前沒有相關報導。');
    }).catch(() => {});
  }

  /* ---------- 活動簽到（活動現場用手機簽到；可手寫簽名） ---------- */
  async function viewCheckin(seq, id) {
    const e = await api.event(id);
    if (seq !== renderSeq) return;
    view(`
      ${crumb(['行事曆', '#/events'], [cleanTitle(e.title), `#/events/${e.id}`], ['現場簽到'])}
      ${pageHead('現場簽到', `${cleanTitle(e.title)}，${fmtDay(e.starts_at)} ${fmtRange(e)}`)}
      <form class="card form-narrow stack" data-form="checkin" data-id="${esc(e.id)}">
        <label class="field">姓名或代稱<input name="name" required maxlength="80" autocomplete="off"></label>
        <label class="field">單位 <span class="hint">選填</span><input name="org" maxlength="120" autocomplete="off"></label>
        <div class="field">簽名 <span class="hint">選填，用手指在框內寫</span>
          <canvas class="sign-pad" width="600" height="200" aria-label="簽名區"></canvas>
          <div><button class="btn ghost small" type="button" data-action="clearSign">清除簽名</button></div>
        </div>
        <p class="fine">簽到資料和篩檢問卷分開保存，只有授權的工作人員看得到。示範版本不會上傳簽名圖檔。</p>
        <button class="btn primary block" type="submit">送出簽到</button>
      </form>`);
    const c = app.querySelector('.sign-pad');
    const ctx = c.getContext('2d');
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#000';
    let drawing = false;
    const pt = (ev) => { const r = c.getBoundingClientRect(); return [((ev.clientX - r.left) / r.width) * c.width, ((ev.clientY - r.top) / r.height) * c.height]; };
    c.addEventListener('pointerdown', (ev) => { drawing = true; c.setPointerCapture(ev.pointerId); ctx.beginPath(); ctx.moveTo(...pt(ev)); c.dataset.signed = '1'; });
    c.addEventListener('pointermove', (ev) => { if (!drawing) return; ctx.lineTo(...pt(ev)); ctx.stroke(); });
    c.addEventListener('pointerup', () => { drawing = false; });
  }
  handlers.click.clearSign = () => { const c = app.querySelector('.sign-pad'); if (c) { c.getContext('2d').clearRect(0, 0, c.width, c.height); delete c.dataset.signed; } };
  handlers.submit.checkin = async (f) => {
    const v = readForm(f);
    const signed = !!f.querySelector('.sign-pad')?.dataset.signed;
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await api.contact({ name: v.name, email: null, message: `[活動簽到] 活動：${f.dataset.id}；單位：${v.org || '未填'}；簽名：${signed ? '有' : '無'}` });
      f.outerHTML = `<div class="done form-narrow"><h2>簽到完成</h2><p>${esc(v.name)}，歡迎你來。</p><a class="btn ghost" href="#/events/${esc(f.dataset.id)}">回活動頁</a></div>`;
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };

  /* ---------- 公告、資源、連結 ---------- */
  const newsItem = (p) => `<li><a href="#/news/${esc(p.id)}">
    <span class="news-kind">${esc(TYPE_TEXT[p.type] || p.type)}</span>
    <span class="news-title">${esc(cleanTitle(p.title))}</span>
    ${p.published_at ? `<time datetime="${esc(p.published_at)}">${esc(fmtDay(p.published_at))}</time>` : ''}
  </a></li>`;
  let newsFilter = { type: '', q: '' };
  const NEWS_TYPES = [['', '全部'], ['announcement', '公告'], ['press', '新聞稿'], ['report', '活動報導']];
  async function viewNews(seq) {
    const { items } = await api.posts({ type: newsFilter.type, q: newsFilter.q });
    if (seq !== renderSeq) return;
    view(`
      ${pageHead('部屋公告', '公告、新聞稿與活動報導。要找篩檢時間，直接看 篩檢服務 或 行事曆 會更快。')}
      <form class="search-form" data-form="news-search" role="search">
        <label class="sr-only" for="news-q">搜尋公告</label>
        <input id="news-q" class="input" name="q" type="search" placeholder="搜尋標題" value="${esc(newsFilter.q)}">
        <button class="btn" type="submit">搜尋</button>
      </form>
      ${chipGroup('類別', NEWS_TYPES, newsFilter.type, 'newsType')}
      ${items.length ? `<ul class="news-list">${items.map(newsItem).join('')}</ul>` : empty('沒有符合條件的公告')}`);
  }
  handlers.click.newsType = (el) => { newsFilter.type = el.dataset.value; render(); };
  handlers.submit['news-search'] = (f) => { newsFilter.q = readForm(f).q; render(); };

  async function viewPost(seq, id) {
    const p = await api.post(id);
    if (seq !== renderSeq) return;
    const origin = (site && site.demo_source) || 'https://www.gisneyland.org/';
    let source = '';
    try { source = p.source_href ? new URL(p.source_href, origin).href : ''; } catch (e) { source = ''; }
    view(`
      ${crumb(['部屋公告', '#/news'], [TYPE_TEXT[p.type] || '文章'])}
      <article class="article">
        <span class="news-kind">${esc(TYPE_TEXT[p.type] || p.type)}</span>
        <h1>${esc(cleanTitle(p.title))}</h1>
        ${p.published_at ? `<p class="meta">${esc(fmtDay(p.published_at))}</p>` : ''}
        ${p.body ? `<div class="body">${esc(p.body)}</div>` : '<p class="muted">這篇的內文在原站。改版示範只收錄標題。</p>'}
        ${source ? `<p style="margin-top:18px"><a class="btn ghost small" href="${esc(source)}" target="_blank" rel="noopener noreferrer">到原站閱讀 ${icon('external')}</a></p>` : ''}
      </article>`);
  }

  let resQ = '';
  async function viewResources(seq) {
    const { items } = await api.resources({ q: resQ });
    if (seq !== renderSeq) return;
    const tags = [...new Set(items.flatMap((r) => r.tags || []))];
    view(`
      ${pageHead('健康資源', '用白話說清楚篩檢、PrEP、關係與身心健康。一般性資訊，不能取代醫師診療。')}
      <div class="tools" style="margin-bottom:24px">
        <a class="tool urgent-tool" href="#/pep">${icon('clock')}<strong>72 小時內：PEP</strong><span>剛發生風險行為先看這裡</span></a>
        <a class="tool" href="#/testing/timing">${icon('calendar')}<strong>空窗期計算</strong><span>現在驗準不準</span></a>
      </div>
      <form class="search-form" data-form="res-search" role="search">
        <label class="sr-only" for="res-q">搜尋資源</label>
        <input id="res-q" class="input" type="search" name="q" value="${esc(resQ)}" placeholder="搜尋主題，例如：篩檢、家庭">
        <button class="btn" type="submit">搜尋</button>
      </form>
      ${tags.length ? `<div class="chips" role="group" aria-label="主題標籤">${tags.map((t) => `<button class="chip" type="button" data-action="resTag" data-value="${esc(t)}" aria-pressed="${resQ === t}">${esc(t)}</button>`).join('')}</div>` : ''}
      ${items.length ? `<div class="res-grid">${items.map((r) => `
        <a class="res" href="#/resources/${esc(r.id)}">
          <span class="meta">約 ${esc(r.reading_minutes)} 分鐘</span>
          <h2>${esc(r.title)}</h2>
          <p>${esc(r.summary || '')}</p>
          <span>${(r.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</span>
        </a>`).join('')}</div>` : empty('找不到符合的資源，換個關鍵字試試')}`);
  }
  handlers.submit['res-search'] = (f) => { resQ = readForm(f).q; render(); };
  handlers.click.resTag = (el) => { resQ = resQ === el.dataset.value ? '' : el.dataset.value; render(); };

  async function viewResource(seq, id) {
    const r = await api.resource(id);
    if (seq !== renderSeq) return;
    view(`
      ${crumb(['健康資源', '#/resources'], ['閱讀'])}
      <article class="article">
        <p class="meta">約 ${esc(r.reading_minutes)} 分鐘閱讀</p>
        <h1>${esc(r.title)}</h1>
        <div class="body">${esc(r.body || r.summary || '')}</div>
        <p class="notice" style="margin-top:20px">本內容為一般性資訊，不能取代醫師診療。</p>
        <div class="row" style="margin-top:16px"><a class="btn primary" href="#/testing/book">預約篩檢</a><a class="btn ghost" href="#/consult">匿名問問題</a></div>
      </article>`);
  }

  async function viewLinks(seq) {
    const { items } = await api.links();
    if (seq !== renderSeq) return;
    view(`
      ${pageHead('友善連結', '一起合作的夥伴單位。')}
      <ul class="link-list">${items.map((l) => (l.href
        ? `<li><a href="${esc(l.href)}" target="_blank" rel="noopener noreferrer"><span>${esc(l.name)}</span>${icon('external')}</a></li>`
        : `<li><div class="plain">${esc(l.name)}</div></li>`)).join('')}</ul>`);
  }

  /* ---------- 全部服務（與選單相同） ---------- */
  function viewMore() {
    view(`${pageHead('全部服務', '依你需要的事情分類。')}<div class="menu-grid">${menuHtml().replace(/ data-close/g, '')}</div>`);
  }

  /* ---------- 地址與聯絡 ---------- */
  function viewContact() {
    view(`
      ${pageHead('地址與聯絡', '想來坐坐、問活動、談合作，都可以。想問健康或感情的事，用匿名諮詢會有專人回覆。')}
      <section class="way way-contact" aria-labelledby="ct-way">
        <div class="way-text">
          <h2 id="ct-way">怎麼找到部屋</h2>
          <p class="way-addr">${esc(PLACE.address)}</p>
          <ol class="way-steps">${WAY.map(([t, d]) => `<li><strong>${esc(t)}</strong><span>${esc(d)}</span></li>`).join('')}</ol>
          <div class="row"><a class="btn ghost" href="${mapsHref()}" target="_blank" rel="noopener noreferrer">${icon('pin')}在地圖上開啟</a></div>
        </div>
        <div class="way-hours"><h3>開放時間</h3>${hoursTable()}<p class="fine">國定假日與活動日以粉專公告為準。</p></div>
      </section>
      <div class="guide">
        <form class="guide-main card stack" data-form="contact" aria-labelledby="ct-form">
          <h2 id="ct-form">留言給部屋</h2>
          <label class="field">稱呼 <span class="hint">選填</span><input name="name" maxlength="50" autocomplete="off"></label>
          <label class="field">Email <span class="hint">選填，希望我們回覆的話</span><input type="email" name="email" maxlength="120" autocomplete="email"></label>
          <label class="field">訊息<textarea name="message" required maxlength="2000" rows="5"></textarea></label>
          <button class="btn primary" type="submit">送出留言</button>
        </form>
        <aside class="guide-side">
          <h2>直接聯絡</h2>
          <dl class="facts">
            <div><dt>電話</dt><dd><a class="num" href="${tel(PLACE.phone)}">${esc(PLACE.phone)}</a></dd></div>
            <div><dt>LINE</dt><dd>${esc(PLACE.line)}</dd></div>
            <div><dt>健康專線</dt><dd><a class="num" href="${tel('0800010569')}">0800-010-569</a></dd></div>
          </dl>
          <a class="btn ghost block" href="https://www.facebook.com/GisneyLandHSC/" target="_blank" rel="noopener noreferrer">${icon('external')}部屋粉專</a>
          <a class="btn ghost block" href="#/consult">匿名諮詢</a>
          <a class="btn ghost block" href="#/partners">合作與參訪</a>
        </aside>
      </div>`);
  }
  handlers.submit.contact = async (f) => {
    const v = readForm(f);
    try {
      await api.contact({ name: v.name, email: v.email, message: v.message });
      f.reset();
      toast('留言已送出');
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 電子報（雙重確認：先寄確認信，點了連結才開始寄） ---------- */
  const newsletterForm = (headingId) => `<form class="card form-narrow stack" data-form="newsletter"${headingId ? ` aria-labelledby="${headingId}"` : ' aria-label="訂閱電子報"'}>
      ${headingId ? `<h2 id="${headingId}">每月一封，寄到你的信箱</h2>` : ''}
      <p class="meta">內容以活動、篩檢時段與公告為主。送出後會先寄確認信，點了信中的連結才會開始收到。</p>
      <label class="field">Email<input type="email" name="email" required maxlength="120" autocomplete="email" placeholder="you@example.com"></label>
      <button class="btn primary" type="submit">送出，寄確認信給我</button>
    </form>`;
  function viewNewsletter() {
    view(`
      ${pageHead('電子報', '活動、篩檢時段與公告，整理後寄給你。', { eyebrow: '訂閱' })}
      <section class="section">
        <div class="form-narrow">${newsletterForm('nl-h')}</div>
        <p class="fine">改版示範：目前不會真的寄信。送出後會顯示一個示範用的確認連結，方便測試流程。</p>
      </section>`);
  }
  handlers.submit.newsletter = async (f) => {
    const v = readForm(f);
    try {
      const r = await api.subscribe(v.email);
      if (r.status === 'confirmed') {
        f.outerHTML = `<div class="done form-narrow"><h2>這個信箱已經訂閱了</h2><p>謝謝你，之後會收到電子報。</p></div>`;
        return;
      }
      const demo = r.confirm_token_demo
        ? `<p class="fine">示範環境：<a href="#/newsletter/confirm?token=${esc(r.confirm_token_demo)}">點這裡模擬點擊確認信</a></p>`
        : '';
      f.outerHTML = `<div class="done form-narrow"><h2>還差一步</h2><p>請到信箱點擊確認連結，確認後才會開始收到電子報。</p>${demo}</div>`;
    } catch (e) { toast(errMsg(e), 'err'); }
  };
  async function viewNewsletterConfirm(seq) {
    const token = new URLSearchParams(location.hash.split('?')[1] || '').get('token') || '';
    if (!token) {
      view(`${pageHead('確認訂閱', '')}<div class="notice err"><p>確認連結不完整，請從信件中的連結再點一次。</p></div><div class="row"><a class="btn ghost" href="#/newsletter">回到電子報</a></div>`);
      return;
    }
    try {
      await api.subscribeConfirm(token);
      if (seq !== renderSeq) return;
      view(`${pageHead('訂閱完成', '謝謝你，之後會收到電子報。')}<div class="row"><a class="btn primary" href="#/events">看近期活動</a><a class="btn ghost" href="#/">回首頁</a></div>`);
    } catch (e) {
      if (seq !== renderSeq) return;
      view(`${pageHead('這個連結無法使用', '確認連結可能已經用過，或網址打錯了。')}<div class="row"><a class="btn primary" href="#/newsletter">重新訂閱</a></div>`);
    }
  }

  /* ---------- 問與答（關鍵字小幫手，不送出、不保存） ---------- */
  /* 問答資料在 js/chat-faq.js，後台可以修改 */
  const FAQ_LIST = () => window.FCH_CHAT.getChatConfig().faq;
  const answerHelp = (text) => window.FCH_CHAT.answer(text);
  const answerCard = (r) => `<div class="result tone-${r.crisis ? 'urgent' : 'ok'}"><p>${esc(r.a)}</p>${r.link ? `<a class="btn ghost small" href="${esc(r.link)}">${esc(r.label)}</a>` : ''}</div>`;
  function viewHelp() {
    view(`
      ${pageHead('問與答', '用關鍵字找答案的小幫手，不是真人。你輸入的內容只在瀏覽器裡處理，不會送出。')}
      <form class="search-form" data-form="help" role="search">
        <label class="sr-only" for="help-q">你想問什麼</label>
        <input id="help-q" class="input" name="q" maxlength="200" autocomplete="off" placeholder="例如：保險套破了怎麼辦？">
        <button class="btn" type="submit">問</button>
      </form>
      <div id="help-answer" aria-live="polite"></div>
      <section class="section" aria-labelledby="faq-h">
        <div class="section-head"><h2 id="faq-h">常見問題</h2></div>
        <div class="faq">${FAQ_LIST().map((f) => `<details><summary>${esc(f.t)}</summary><p>${esc(f.a)}</p><a href="${esc(f.link)}">${esc(f.label)}</a></details>`).join('')}</div>
      </section>`);
  }
  handlers.submit.help = (f) => { $('#help-answer').innerHTML = answerCard(answerHelp(readForm(f).q)); };

  /* ---------- 閱讀與隱私設定 ---------- */
  function viewSettings() {
    const seg = (key, options) => `<div class="seg" role="group" aria-label="${esc(key)}">${options.map(([v, t]) =>
      `<button type="button" data-action="setting" data-key="${key}" data-value="${v}" aria-pressed="${String(settings[key]) === String(v)}">${t}</button>`).join('')}</div>`;
    view(`
      ${pageHead('閱讀與隱私設定', '設定只保存在這台裝置。')}
      <div class="card">
        <div class="setting-row"><div><strong>字級</strong><span class="meta">讓文字更容易閱讀</span></div>${seg('fontScale', [[0.9, '小'], [1, '標準'], [1.15, '大'], [1.3, '特大']])}</div>
        <div class="setting-row"><div><strong>外觀</strong><span class="meta">預設跟隨系統</span></div>${seg('theme', [['system', '系統'], ['light', '淺色'], ['dark', '深色']])}</div>
        <div class="setting-row"><div><strong>高對比</strong><span class="meta">加強文字與框線</span></div>${seg('contrast', [[false, '關'], [true, '開']])}</div>
        <div class="setting-row"><div><strong>低調模式</strong><span class="meta">分頁標題顯示「筆記」，網站圖示換成一般文件圖示</span></div>${seg('discreet', [[false, '關'], [true, '開']])}</div>
      </div>
      <div class="card" style="margin-top:14px">
        <h2>本機紀錄</h2>
        <p class="meta">「我的」裡存了 ${wallet.get().length} 筆代碼。按頁首「快速離開」會一併清除。</p>
        ${api.mode === 'mock' ? '<p class="meta">目前為示範資料層，寫入的內容只保存在這台裝置。</p><button class="btn ghost" type="button" data-action="resetDemo">重設示範資料</button>' : ''}
      </div>`);
  }
  handlers.click.setting = (el) => {
    const { key, value } = el.dataset;
    settings[key] = key === 'fontScale' ? Number(value) : (key === 'contrast' || key === 'discreet') ? value === 'true' : value;
    saveSettings();
    render();
  };
  handlers.click.resetDemo = async () => {
    if (!(await confirmDialog('確定要清除這台裝置上的示範寫入資料嗎？', { okText: '清除', danger: true }))) return;
    await api.reset();
    toast('已重設示範資料');
    render();
  };

  /* ---------- 關於部屋 ---------- */
  function viewAbout() {
    const footer = (site && site.footer) || {};
    const source = (site && site.demo_source) || 'https://www.gisneyland.org/';
    view(`
      ${pageHead('關於部屋', 'GisneyLand 風城部屋，台灣北區同志社群服務中心。')}
      <section class="story" aria-label="部屋的故事">
        <div class="story-copy">
          <h2>GisneyLand，<br>風城裡的樂園。</h2>
          <p>名字來自一個願望：讓同志在這裡像在樂園一樣自在。你可以只來篩檢就走，也可以留下來認識朋友，這裡不問你是誰。</p>
          <p>母機構是財團法人台灣紅絲帶基金會，部屋是北區的同志社群服務中心，陪桃園、新竹、苗栗的同志與多元性別朋友。</p>
        </div>
      </section>
      <div class="about-grid" style="margin-top:36px">
        <section>
          <h2>我們做的事</h2>
          <p>在桃園、新竹、苗栗提供免費匿名的 HIV 篩檢與諮詢、互助團體與社群活動，也長年舉辦台灣彩虹文化祭與風城跨界影展，與在地衛生單位一起推動性健康與性別友善。</p>
          <p>GisneyLand 這個名字來自一個願望：讓同志在這裡像在樂園一樣自在；「風城部屋」則是新竹的風裡，一間可以躲雨、也可以聊天的房間。</p>
        </section>
        <section>
          <h2>隱私承諾</h2>
          <ul class="bullets">
            <li>預約、諮詢、報名只需要暱稱或代碼，不需實名。</li>
            <li>聯絡方式為選填，只用於你同意的提醒或回覆。</li>
            <li>不載入追蹤碼、廣告或第三方字型。</li>
            <li>「我的」紀錄只在你的裝置；「快速離開」會一鍵清除並離開。</li>
            <li>可以開啟低調模式，讓分頁標題與圖示不顯眼。</li>
          </ul>
        </section>
        <section>
          <h2>關於這個網站</h2>
          <p>這是改版示範，不是官方網站。公告標題取自原站首頁快照（擷取日 ${esc((site && site.demo_captured_at) || '—')}）；場次、地點與商品皆為虛構示範資料。</p>
          <p>原站：<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">${esc(source)}</a></p>
          <p class="fine">${esc(footer.copyright_line || '')}</p>
        </section>
      </div>`);
  }

  /* ---------- 隱私權、資訊安全、著作權（正式條文待單位提供，這裡只說明本站目前的做法） ---------- */
  function legalPage(title, lead, sections) {
    view(`${pageHead(title, lead, { eyebrow: '法律與說明' })}
      <div class="notice"><p>正式條文待風城部屋提供確認。以下是改版示範目前的實際做法。</p></div>
      <div class="legal">${sections.map(([h, items]) => `<section class="section"><h2>${esc(h)}</h2><ul class="bullets">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>`).join('')}</div>`);
  }
  function viewPrivacy() {
    legalPage('隱私權保護', '我們盡量只收集必要的資料。', [
      ['我們不做什麼', ['不載入追蹤碼、廣告或第三方字型。', '不會把你的瀏覽行為提供給第三方。']],
      ['我們請你提供什麼', ['預約、諮詢、報名只需要暱稱或預約代碼，不需實名。', '聯絡方式（電話或 Email）一律選填。', '電子報只在你填寫 Email 並點了確認連結後才會寄送。']],
      ['資料存在哪裡', ['「我的」裡的代碼只存在你目前使用的裝置。', '按頁首「快速離開」會清除這台裝置上的紀錄並立刻離開。']],
    ]);
  }
  function viewSecurity() {
    legalPage('資訊安全', '怎麼保護你的資料，以及你可以怎麼做。', [
      ['請不要在網站上填寫', ['身分證字號或其他能認出你的證件號碼。送出前系統會偵測並攔下。', '完整姓名、工作單位或住址等可辨識的資訊。']],
      ['你可以這樣做', ['在共用裝置上使用後，按「快速離開」，或到「我的」刪除代碼。', '預約代碼與諮詢單號只給自己知道，不要轉傳給別人。']],
    ]);
  }
  function viewCopyright() {
    legalPage('著作權聲明', '這個網站的內容與來源說明。', [
      ['內容來源', ['首頁公告標題取自原站首頁快照，著作權屬原單位。', '場次、地點、商品與留言皆為改版示範的虛構內容，不代表真實服務。']],
      ['程式碼', ['示範程式碼的授權尚未指定。']],
    ]);
  }

  /* ---------- 義賣小物 ---------- */
  function productCards(items, c) {
    const groups = [];
    const byKey = {};
    for (const p of items) {
      const key = p.group || p.id;
      if (!byKey[key]) { byKey[key] = { name: p.group_name || p.name, description: p.description, price: p.price, variants: [] }; groups.push(byKey[key]); }
      byKey[key].variants.push(p);
    }
    const inCart = (id) => (c.find((x) => x.product_id === id) || {}).qty || 0;
    return groups.map((g, gi) => {
      const p = g.variants[0];
      const thumb = `<div class="product-thumb pt-${gi % 6}" aria-hidden="true">${icon('bag')}</div>`;
      if (g.variants.length === 1 && !p.size) {
        const n = inCart(p.id);
        return `<li class="product">${thumb}
          <div><h3>${esc(p.name)}</h3><p class="meta">${esc(p.description || '')}</p></div>
          <div class="product-buy"><span class="price">${money(p.price)}</span>
            ${p.stock > 0 ? `<button class="btn small" type="button" data-action="addCart" data-id="${esc(p.id)}" data-max="${p.stock}">加入購物車${n ? `（${n}）` : ''}</button>` : '<span class="status err">已售完</span>'}</div>
        </li>`;
      }
      return `<li class="product">${thumb}
        <div><h3>${esc(g.name)}</h3><p class="meta">${esc(g.description || '')}</p></div>
        <div class="product-buy"><span class="price">${money(g.price)}</span></div>
        <div class="sizes" role="group" aria-label="${esc(g.name)} 尺寸">
          ${g.variants.map((v) => {
            const n = inCart(v.id);
            return `<button class="size" type="button" data-action="addCart" data-id="${esc(v.id)}" data-max="${v.stock}" ${v.stock > 0 ? '' : 'disabled'}>${esc(v.size)}<small>${v.stock > 0 ? `剩 ${v.stock}` : '已售完'}${n ? `・已選 ${n}` : ''}</small></button>`;
          }).join('')}
        </div>
      </li>`;
    }).join('');
  }
  async function viewStore(seq) {
    const { items } = await api.products();
    if (seq !== renderSeq) return;
    view(`
      ${pageHead('義賣小物', '所得用於社群服務。示範版本不會收款或寄出商品。', { eyebrow: '支持部屋' })}
      <ul class="product-grid">${productCards(items, cart.get()) || ''}</ul>
      ${items.length ? '' : empty('目前沒有可選購的商品')}`);
    renderCartBar();
  }
  handlers.click.addCart = (el) => {
    const id = el.dataset.id;
    const max = Number(el.dataset.max);
    const items = cart.get();
    const line = items.find((x) => x.product_id === id);
    if (line) {
      if (line.qty >= Math.min(10, max)) return toast('已達可購買上限', 'err');
      line.qty += 1;
    } else items.push({ product_id: id, qty: 1 });
    cart.set(items);
    toast('已加入購物車');
    render();
  };
  function renderCartBar() {
    let bar = $('#cart-bar');
    const count = cart.get().reduce((a, b) => a + b.qty, 0);
    document.body.classList.toggle('has-cart', count > 0);
    if (!count) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'cart-bar';
      bar.className = 'cart-bar';
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', '購物車');
      document.body.appendChild(bar);
    }
    bar.innerHTML = `<span>${icon('bag')}購物車 <strong>${count}</strong> 件</span><button class="btn lamp" type="button" data-action="openCart">結帳</button>`;
  }
  function renderCartLines(dlg) {
    const ul = dlg.querySelector('#cart-lines');
    const byId = Object.fromEntries((dlg._products || []).map((p) => [p.id, p]));
    const items = cart.get().filter((l) => byId[l.product_id]);
    const submit = dlg.querySelector('button[type="submit"]');
    if (submit) submit.disabled = items.length === 0;
    if (!items.length) { ul.innerHTML = '<li class="meta">購物車是空的</li>'; return; }
    let total = 0;
    ul.innerHTML = items.map((l) => {
      const p = byId[l.product_id];
      total += p.price * l.qty;
      const max = Math.min(10, p.stock);
      return `<li class="cart-line">
        <div><strong>${esc(p.name)}</strong><div class="meta">${money(p.price)} / 件</div></div>
        <div class="qty" role="group" aria-label="${esc(p.name)} 數量">
          <button class="qty-btn" type="button" data-action="cartQty" data-id="${esc(p.id)}" data-delta="-1" aria-label="減少一件">−</button>
          <span aria-live="polite">${l.qty}</span>
          <button class="qty-btn" type="button" data-action="cartQty" data-id="${esc(p.id)}" data-delta="1" aria-label="增加一件" ${l.qty >= max ? 'disabled' : ''}>+</button>
        </div>
        <strong class="line-total">${money(p.price * l.qty)}</strong>
      </li>`;
    }).join('') + `<li class="cart-total"><span>合計</span><strong>${money(total)}</strong></li>`;
  }
  handlers.click.openCart = async () => {
    if (!cart.get().length) return toast('購物車是空的');
    const dlg = openDialog(`
      <div class="sheet-body">
        <div class="sheet-head"><h2>購物車與結帳</h2><button class="icon-btn" type="button" data-close aria-label="關閉">${icon('x')}</button></div>
        <ul class="cart-lines" id="cart-lines"><li class="meta">載入中…</li></ul>
        <form class="stack" data-form="order" style="margin-top:18px">
          <label class="field">稱謂<input name="name" required maxlength="40" autocomplete="name" placeholder="例如：小綠"></label>
          <label class="field">手機號碼<input name="contact" required maxlength="20" inputmode="tel" autocomplete="tel" placeholder="09xx-xxx-xxx"></label>
          <fieldset><legend class="small-legend">取貨方式</legend><div class="pills">
            <label class="pill"><input type="radio" name="pickup" value="pickup" checked><span>現場取貨</span></label>
            <label class="pill"><input type="radio" name="pickup" value="delivery"><span>郵寄或超商取貨</span></label></div></fieldset>
          <label class="field">寄送地址或超商門市 <span class="hint">郵寄或超商取貨必填</span><input name="address" maxlength="200" autocomplete="street-address"></label>
          <fieldset><legend class="small-legend">付款方式</legend><div class="pills">
            <label class="pill"><input type="radio" name="payment" value="cash" checked><span>現金</span></label>
            <label class="pill"><input type="radio" name="payment" value="online"><span>線上支付</span></label>
            <label class="pill"><input type="radio" name="payment" value="transfer"><span>轉帳</span></label></div></fieldset>
          <label class="field">轉帳後五碼 <span class="hint">選擇轉帳時必填</span><input name="transfer_last5" inputmode="numeric" pattern="[0-9]{5}" maxlength="5"></label>
          <label class="field">備註 <span class="hint">選填</span><textarea name="note" maxlength="300" rows="2"></textarea></label>
          <p class="fine">示範版本不會收款，也不會寄出商品。</p>
          <button class="btn primary lg block" type="submit">送出訂單</button>
        </form>
      </div>`);
    dlg.addEventListener('close', () => { if (currentPath() === '/store') render(); });
    try { dlg._products = (await api.products()).items; renderCartLines(dlg); } catch (e) { toast(errMsg(e), 'err'); }
  };
  handlers.click.cartQty = (el) => {
    const dlg = el.closest('dialog');
    const id = el.dataset.id;
    const p = (dlg._products || []).find((x) => x.id === id);
    let items = cart.get();
    const line = items.find((x) => x.product_id === id);
    if (!line || !p) return;
    const next = line.qty + Number(el.dataset.delta);
    if (next <= 0) items = items.filter((x) => x.product_id !== id);
    else if (next > Math.min(10, p.stock)) return toast('已達可購買上限', 'err');
    else line.qty = next;
    cart.set(items);
    if (!items.length) { dlg.close(); toast('購物車已清空'); return; }
    renderCartLines(dlg);
  };
  handlers.submit.order = async (f) => {
    const btn = f.querySelector('button[type="submit"]');
    const v = readForm(f);
    if (v.pickup === 'delivery' && !v.address) return toast('郵寄或超商取貨請填寫地址或門市', 'err');
    if (v.payment === 'transfer' && !/^\d{5}$/.test(v.transfer_last5 || '')) return toast('選擇轉帳時，請填寫帳號後五碼', 'err');
    const dlg = f.closest('dialog');
    btn.disabled = true;
    try {
      const r = await api.order({ items: cart.get(), name: v.name, contact: v.contact, pickup: v.pickup, address: v.address, payment: v.payment, transfer_last5: v.transfer_last5 || '', note: v.note });
      cart.set([]);
      dlg.close();
      openDialog(`<div class="sheet-body done"><h2>訂單已送出</h2>
        <div class="code-box">${esc(r.order_no)}</div>
        <div class="row">${saveBtn('order', r.order_no, '義賣訂單', new Date().toISOString())}<button class="btn" type="button" data-close>完成</button></div>
      </div>`, 'is-small');
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };

  /* ---------- 全站搜尋（瀏覽器內建索引，不送出查詢） ---------- */
  let searchIndex = null;
  async function buildSearchIndex() {
    if (searchIndex) return searchIndex;
    const [posts, events, products, resources] = await Promise.all([api.posts({}), api.events({}), api.products(), api.resources({})]);
    searchIndex = [
      ...MENU.flatMap(([g, items]) => items.map(([h, t, s]) => ({ t: `${t}　${s}`, h, k: g }))),
      { t: 'PEP 暴露後預防性投藥 保險套破了 72 小時', h: '#/pep', k: '健康服務' },
      { t: 'PrEP 定期篩檢提醒 每三個月', h: '#/testing', k: '健康服務' },
      ...(events.items || []).map((e) => ({ t: e.title, h: `#/events/${e.id}`, k: '活動' })),
      ...(resources.items || []).map((r) => ({ t: r.title || r.name, h: `#/resources/${r.id}`, k: '資源' })),
      ...(products.items || []).map((p) => ({ t: p.name, h: '#/store', k: '義賣' })),
      ...(posts.items || []).map((p) => ({ t: cleanTitle(p.title), h: `#/news/${p.id}`, k: '公告' })),
    ];
    return searchIndex;
  }
  handlers.click.openSearch = () => {
    if (document.querySelector('dialog[open]')) return;
    const dlg = openDialog(`
      <div class="sheet-body">
        <div class="sheet-head"><h2>搜尋</h2><button class="icon-btn" type="button" data-close aria-label="關閉搜尋">${icon('x')}</button></div>
        <label class="sr-only" for="search-q">搜尋關鍵字</label>
        <input id="search-q" class="input" type="search" data-input="search" placeholder="例如：PEP、篩檢、講座、布章" autocomplete="off">
        <ul class="search-results" id="search-results" aria-live="polite"></ul>
        <p class="fine" style="margin-top:14px">搜尋在你的瀏覽器裡完成，不會送出你輸入的文字。</p>
      </div>`, 'is-search');
    dlg.addEventListener('click', (e) => { if (e.target.closest('a[data-close-search]')) dlg.close(); });
    dlg.querySelector('#search-q').focus();
  };
  handlers.input.search = async (el) => {
    const out = el.closest('dialog').querySelector('#search-results');
    const q = el.value.trim().toLowerCase();
    if (!q) { out.innerHTML = ''; return; }
    const idx = await buildSearchIndex();
    const hits = idx.filter((x) => String(x.t || '').toLowerCase().includes(q)).slice(0, 20);
    out.innerHTML = hits.length
      ? hits.map((x) => `<li><a href="${esc(x.h)}" data-close-search><span class="news-kind">${esc(x.k)}</span>${esc(x.t)}</a></li>`).join('')
      : '<li class="meta" style="padding:12px 0">找不到相符的內容，換個關鍵字試試。</li>';
  };
  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement && document.activeElement.tagName) || '');
    if (e.key === '/' && !typing && !document.querySelector('dialog[open]')) { e.preventDefault(); handlers.click.openSearch(); }
  });

  handlers.click.copyText = async (el) => {
    try { await navigator.clipboard.writeText(el.dataset.value); toast('已複製，請妥善保存'); } catch (e) { toast('無法自動複製，請手動抄下', 'err'); }
  };

  /* ---------- 桌機右下角小幫手（同一套關鍵字回答） ---------- */
  function mountChat() {
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'chat-fab';
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', 'chat-panel');
    fab.innerHTML = `${icon('chat')}<span>有問題？</span>`;
    const panel = document.createElement('section');
    panel.id = 'chat-panel';
    panel.className = 'chat-panel';
    panel.hidden = true;
    panel.setAttribute('aria-label', '小幫手');
    panel.innerHTML = `
      <header class="chat-head"><strong>小幫手</strong><span class="meta">不是真人，不保存對話</span><button type="button" class="chat-close">關閉</button></header>
      <div class="chat-log" aria-live="polite"><p class="chat-msg">你好，可以問我篩檢、PEP、諮詢、活動的問題。</p></div>
      <form class="chat-form"><label class="sr-only" for="chat-input">輸入問題</label>
        <input id="chat-input" name="q" maxlength="200" autocomplete="off" placeholder="例如：保險套破了"><button class="btn" type="submit">送出</button></form>`;
    document.body.append(fab, panel);
    const log = panel.querySelector('.chat-log');
    const setOpen = (open) => { panel.hidden = !open; fab.setAttribute('aria-expanded', String(open)); if (open) panel.querySelector('input').focus(); };
    fab.addEventListener('click', () => setOpen(panel.hidden));
    panel.querySelector('.chat-close').addEventListener('click', () => { setOpen(false); fab.focus(); });
    panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setOpen(false); fab.focus(); } });
    panel.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = e.target.q;
      const text = input.value.trim();
      if (!text) return;
      const me = document.createElement('p');
      me.className = 'chat-msg me';
      me.textContent = text;
      const r = answerHelp(text);
      const bot = document.createElement('div');
      bot.className = 'chat-msg' + (r.crisis ? ' crisis' : '');
      bot.innerHTML = `${esc(r.a)}${r.link ? `<br><a href="${esc(r.link)}">${esc(r.label)}</a>` : ''}`;
      log.append(me, bot);
      log.scrollTop = log.scrollHeight;
      input.value = '';
    });
  }

  /* ---------- 路由 ---------- */
  const ROUTES = [
    [/^\/?$/, viewHome, 'home'],
    [/^\/testing$/, viewTestingHub, 'testing'],
    [/^\/testing\/book$/, viewBook, 'testing'],
    [/^\/testing\/lookup$/, viewLookup, 'testing'],
    [/^\/testing\/timing$/, viewTiming, 'testing'],
    [/^\/pep$/, viewPep, 'pep'],
    [/^\/events$/, viewEvents, 'events'],
    [/^\/events\/([^/]+)$/, viewEvent, 'events'],
    [/^\/consult$/, viewConsult, 'consult'],
    [/^\/consult\/track$/, viewTrack, 'consult'],
    [/^\/me$/, viewMe, 'me'],
    [/^\/community$/, viewCommunity, 'community'],
    [/^\/groups$/, viewCommunity, 'community'],
    [/^\/store$/, viewStore, 'community'],
    [/^\/support$/, viewSupport, 'community'],
    [/^\/family$/, viewFamily, ''],
    [/^\/partners$/, viewPartners, ''],
    [/^\/en$/, viewLang, ''],
    [/^\/lang$/, viewLang, ''],
    [/^\/pride$/, viewPride, 'community'],
    [/^\/testing\/prep$/, viewPrep, 'testing'],
    [/^\/testing\/map$/, viewMap, 'testing'],
    [/^\/events\/([^/]+)\/checkin$/, viewCheckin, 'events'],
    [/^\/outreach$/, viewTestingHub, 'testing'],
    [/^\/news$/, viewNews, ''],
    [/^\/news\/([^/]+)$/, viewPost, '', 'books'],
    [/^\/newsletter$/, viewNewsletter, ''],
    [/^\/newsletter\/confirm$/, viewNewsletterConfirm, ''],
    [/^\/resources$/, viewResources, ''],
    [/^\/resources\/([^/]+)$/, viewResource, '', 'books'],
    [/^\/links$/, viewLinks, ''],
    [/^\/more$/, viewMore, ''],
    [/^\/help$/, viewHelp, ''],
    [/^\/contact$/, viewContact, ''],
    [/^\/settings$/, viewSettings, ''],
    [/^\/about$/, viewAbout, ''],
    [/^\/privacy$/, viewPrivacy, ''],
    [/^\/security$/, viewSecurity, ''],
    [/^\/copyright$/, viewCopyright, ''],
  ];
  function currentPath() {
    const raw = (location.hash || '#/').replace(/^#/, '');
    return raw.split('?')[0].split('#')[0] || '/';
  }
  function notFound() {
    view(`<section class="nf">
      <h1 tabindex="-1">這扇門後面沒有東西。</h1>
      <p class="lead">網址可能打錯了，或這一頁已經搬走。</p>
      <div class="row"><a class="btn primary" href="#/">回首頁</a><button class="btn ghost" type="button" data-action="openMenu">看全部服務</button></div>
    </section>`);
  }
  const TONES = [
    [/^\/pep/, 'red'], [/^\/testing/, 'orange'], [/^\/outreach/, 'orange'], [/^\/events/, 'yellow'],
    [/^\/(community|groups|store|support)/, 'pink'], [/^\/(consult|family|help|me|settings)/, 'blue'],
    [/^\/(pride|partners|about|contact|lang|en)/, 'violet'], [/^\/(news|resources|links|more)/, 'blue'],
  ];
  const toneFor = (path) => (TONES.find(([re]) => re.test(path)) || [null, 'ink'])[1];
  function wipe(tone) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const w = document.createElement('div');
    w.className = `wipe t-${tone}`;
    w.setAttribute('aria-hidden', 'true');
    w.addEventListener('animationend', () => w.remove());
    document.body.appendChild(w);
  }
  async function render() {
    const seq = ++renderSeq;
    const path = currentPath();
    const tone = path === '/' ? 'home' : toneFor(path);
    if (lastPath !== null && path !== lastPath) wipe(tone === 'home' || tone === 'ink' ? 'violet' : tone);
    document.documentElement.dataset.tone = tone;
    const route = ROUTES.find(([re]) => re.test(path));
    setActiveNav(route ? route[2] : '');
    document.body.dataset.page = route ? (route[2] || 'other') : 'other';
    if (!route) { notFound(); lastPath = path; window.scrollTo(0, 0); return; }
    app.setAttribute('aria-busy', 'true');
    if (path !== lastPath) app.innerHTML = '<div class="loading" aria-hidden="true"><div class="skeleton"></div><div class="skeleton short"></div></div>';
    const params = path.match(route[0]).slice(1);
    try {
      await route[1](seq, ...params);
    } catch (e) {
      if (seq !== renderSeq) return;
      view(`<div class="notice err"><p>載入失敗：${esc(e.message || '請稍後再試')}</p></div>`);
    }
    if (seq !== renderSeq) return;
    app.setAttribute('aria-busy', 'false');
    if (path === '/consult/track' && pendingTicket) {
      const input = app.querySelector('input[name="ticket"]');
      if (input) { input.value = pendingTicket; input.form.requestSubmit(); }
      pendingTicket = null;
    }
    if (path !== lastPath) {
      lastPath = path;
      const h = app.querySelector('h1');
      if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
      if (!location.hash.split('#')[2]) window.scrollTo(0, 0);
    }
  }

  /* ---------- 啟動 ---------- */
  async function boot() {
    const mode = cfg.apiMode === 'remote' ? 'remote' : 'mock';
    api = mode === 'remote' ? createRemoteClient(cfg.apiBase) : await createMaeveMock();
    try { site = await api.site(); } catch (e) { site = {}; }
    $('#demo-badge').hidden = mode !== 'mock';
    applyTitle();
    applyDoor();
    setInterval(applyDoor, 5 * 60 * 1000);
    mountNav();
    mountChat();
    window.addEventListener('hashchange', () => render());
    renderCartBar();
    render();
  }
  boot().catch((e) => {
    view(`<div class="notice err"><h1 tabindex="-1">網站暫時沒有載入成功</h1><p>${esc(e.message)}</p>
      <p>通常重新整理就會好。如果一直出現，可以先撥 0800-010-569。</p>
      <p class="row"><button class="btn primary" type="button" onclick="location.reload()">重新整理</button><a class="btn ghost" href="tel:0800010569">撥 0800-010-569</a></p></div>`);
  });
})();
