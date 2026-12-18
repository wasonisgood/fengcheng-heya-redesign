/* 風城部屋改版｜前台應用程式（純 JavaScript，無建置工具）
 * - 路由採 hash（#/...），相容 GitHub Pages 靜態託管。
 * - 資料層沿用 js/api.js（遠端）與 js/maeve-mock.js（示範）的同一組方法名稱。
 * - 所有動態內容先經 esc() 跳脫再寫入 HTML。
 * - 表單一律以 readForm() 逐一讀取欄位，避免 form.name 等屬性與欄位名稱衝突。 */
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
  const fmtDate = (iso, opts) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: TZ, ...opts }) : '—');
  const fmtDay = (iso) => fmtDate(iso, { year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' });
  const fmtTime = (iso) => fmtDate(iso, { hour: '2-digit', minute: '2-digit' });
  const fmtRange = (e) => `${fmtTime(e.starts_at)}${e.ends_at ? ` – ${fmtTime(e.ends_at)}` : ''}`;
  const dayKey = (d) => d.toLocaleDateString('sv-SE', { timeZone: TZ });
  const isFuture = (iso) => new Date(iso).getTime() > Date.now();
  const money = (n) => `NT$ ${Number(n || 0).toLocaleString('zh-TW')}`;
  const cleanTitle = (t) => String(t || '').replace(/\[([^\]]+)\]/g, '【$1】').trim();
  const dayParts = (iso) => {
    const d = new Date(iso);
    return {
      day: d.toLocaleDateString('en-US', { timeZone: TZ, day: 'numeric' }),
      mon: d.toLocaleDateString('en-US', { timeZone: TZ, month: 'short' }).toUpperCase(),
    };
  };

  const STATUS_TEXT = {
    new: '已收到', in_progress: '處理中', replied: '已回覆', closed: '已結案',
    booked: '已預約', cancelled: '已取消', completed: '已完成', no_show: '未到',
    confirmed: '已報名', waitlist: '候補中', pending: '待處理', paid: '已付款', shipped: '已寄出',
  };
  const TOPIC_TEXT = { health: '健康', testing: '篩檢', relationship: '關係', family: '家庭', legal: '法律', other: '其他' };
  const CATEGORY_TEXT = { testing: '篩檢', peer_group: '互助團體', talk: '講座', other: '其他' };
  const TYPE_TEXT = { announcement: '最新消息', press: '新聞稿', report: '活動報導', column: '健康專欄' };

  const ICONS = {
    home: '<path d="M3.5 10.5 12 3.5l8.5 7V20a.5.5 0 0 1-.5.5h-5v-6h-6v6H4a.5.5 0 0 1-.5-.5z"/>',
    calendar: '<rect x="3.5" y="4.5" width="17" height="16" rx="2.5"/><path d="M3.5 9.5h17M8 2.8v3.4M16 2.8v3.4"/>',
    drop: '<path d="M12 3.5c3.2 4 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.8-7 6-11z"/><path d="M9.2 15a3 3 0 0 0 2.8 2.6"/>',
    chat: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V16h-.5A1.5 1.5 0 0 1 4 14.5z"/>',
    bag: '<path d="M5 8.5h14l-1 11.5H6z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>',
    book: '<path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v15H7a2.5 2.5 0 0 0-2.5 2.5z"/><path d="M4.5 5.5v15"/>',
    more: '<circle cx="5.5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    users: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19.5c.6-3.1 2.8-5 5.5-5s4.9 1.9 5.5 5"/><circle cx="16.5" cy="9" r="2.4"/><path d="M16 14.6c2.7.1 4.5 1.8 5 4.6"/>',
    pin: '<path d="M12 21s6.5-5.8 6.5-11a6.5 6.5 0 0 0-13 0c0 5.2 6.5 11 6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
    news: '<path d="M4 10v4h3.2L15 18.5V5.5L7.2 10z"/><path d="M18.5 9a4 4 0 0 1 0 6"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.4 2.4 0 1 1 3.4 2.2c-.7.3-1 .9-1 1.6v.4"/><path d="M12 17h.01"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.8 6.6 8.2 6.2 8.2-6.2"/>',
    sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8h.01"/>',
    phone: '<path d="M5 4h3.8l1.9 4.7-2.4 1.5a11 11 0 0 0 5.5 5.5l1.5-2.4 4.7 1.9V19a2 2 0 0 1-2.2 2A16 16 0 0 1 3 6.2 2 2 0 0 1 5 4z"/>',
    shield: '<path d="M12 3.5 19 6v5.5c0 4.4-3 7.8-7 9-4-1.2-7-4.6-7-9V6z"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  };
  const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;

  const view = (html) => { app.innerHTML = html; };
  const pageHead = (title, lead = '', eyebrow = '') => `
    <header class="page-head">
      ${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}
      <h1>${esc(title)}</h1>
      ${lead ? `<p class="lead">${esc(lead)}</p>` : ''}
    </header>`;
  const crumb = (...parts) => `<nav class="crumb" aria-label="目前位置">${parts.map((p, i) => (i === parts.length - 1 ? `<span aria-current="page">${esc(p[0])}</span>` : `<a href="${esc(p[1])}">${esc(p[0])}</a><span aria-hidden="true">/</span>`)).join('')}</nav>`;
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

  /* 逐一讀取表單欄位：文字去除前後空白、單選取已選值、核取方塊為布林值 */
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

  /* 原生 dialog：自帶焦點陷阱與 Esc 關閉；點擊遮罩或 [data-close] 亦可關閉 */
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

  /* ---------- 設定（字級／外觀／高對比） ---------- */
  const SETTINGS_KEY = 'fch-settings';
  const DEFAULT_SETTINGS = { fontScale: 1, theme: 'system', contrast: false };
  function loadSettings() {
    try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch (e) { return { ...DEFAULT_SETTINGS }; }
  }
  let settings = loadSettings();

  function applySettings() {
    const root = document.documentElement;
    root.style.setProperty('--font-scale', String(settings.fontScale));
    const dark = settings.theme === 'dark' || (settings.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    if (settings.contrast) root.dataset.contrast = 'high'; else delete root.dataset.contrast;
  }
  function saveSettings() { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); applySettings(); }
  applySettings();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applySettings);

  /* ---------- 購物車（localStorage） ---------- */
  const CART_KEY = 'fch-cart';
  const cart = {
    get() { try { return JSON.parse(localStorage.getItem(CART_KEY) || '[]'); } catch (e) { return []; } },
    set(items) { localStorage.setItem(CART_KEY, JSON.stringify(items)); renderCartBar(); },
  };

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

  /* ---------- 快速離開 ---------- */
  handlers.click.quickExit = () => { window.location.replace(cfg.quickExitUrl || 'https://www.google.com/'); };

  /* ---------- 導覽列（桌機頂部、手機底部） ---------- */
  const NAV_DESKTOP = [
    ['home', '#/', '首頁'],
    ['events', '#/events', '活動行事'],
    ['testing', '#/testing', '篩檢預約'],
    ['consult', '#/consult', '匿名諮詢'],
    ['store', '#/store', '義賣小物'],
    ['more', '#/more', '更多'],
  ];
  const NAV_MOBILE = [
    ['home', '#/', '首頁', 'home'],
    ['events', '#/events', '活動', 'calendar'],
    ['testing', '#/testing', '篩檢', 'drop'],
    ['consult', '#/consult', '諮詢', 'chat'],
    ['more', '#/more', '更多', 'more'],
  ];
  function mountNav() {
    $('#site-nav').innerHTML = NAV_DESKTOP.map(([k, h, t]) => `<a href="${h}" data-nav="${k}">${t}</a>`).join('');
    $('#bottom-nav').innerHTML = NAV_MOBILE.map(([k, h, t, i]) => `<a href="${h}" data-nav="${k}">${icon(i)}<span>${t}</span></a>`).join('');
  }
  function setActiveNav(tab) {
    const desk = NAV_DESKTOP.some(([k]) => k === tab) ? tab : 'more';
    const mobile = NAV_MOBILE.some(([k]) => k === tab) ? tab : 'more';
    const mark = (scope, key) => document.querySelectorAll(`${scope} [data-nav]`).forEach((a) => {
      if (a.dataset.nav === key) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    mark('#site-nav', desk);
    mark('#bottom-nav', mobile);
  }

  /* ---------- 首頁 ---------- */
  const SERVICES = [
    { href: '#/testing', icon: 'drop', title: '篩檢預約', desc: '選地點與時段，取得匿名代碼' },
    { href: '#/consult', icon: 'chat', title: '匿名諮詢', desc: '寫下問題，用單號追蹤回覆' },
    { href: '#/events', icon: 'calendar', title: '活動與團體', desc: '講座、互助團體與社群活動' },
    { href: '#/store', icon: 'bag', title: '義賣小物', desc: '線上選購，現場或郵寄取貨' },
  ];
  const eventItem = (e) => {
    const p = dayParts(e.starts_at);
    return `<li class="event-item">
      <a href="#/events/${esc(e.id)}">
        <span class="date-block" aria-hidden="true"><b>${esc(p.day)}</b><small>${esc(p.mon)}</small></span>
        <span class="event-body">
          <span><span class="tag">${esc(CATEGORY_TEXT[e.category] || '活動')}</span></span>
          <strong>${esc(e.title)}</strong>
          <span class="meta">${esc(fmtTime(e.starts_at))} · ${esc(e.location || '地點另行通知')}</span>
        </span>
      </a>
    </li>`;
  };
  const newsItem = (p) => `<li>
    <a href="#/news/${esc(p.id)}">
      <span><span class="tag">${esc(TYPE_TEXT[p.type] || p.type)}</span></span>
      <span class="news-title">${esc(cleanTitle(p.title))}</span>
      ${p.published_at ? `<time datetime="${esc(p.published_at)}">${esc(fmtDay(p.published_at))}</time>` : ''}
    </a>
  </li>`;
  const hotlineCard = (h) => `<a class="hotline" href="tel:${esc(String(h.number).replace(/[^0-9+]/g, ''))}">
    <strong>${esc(h.number)}</strong><span>${esc(h.name)}${h.note ? `（${esc(h.note)}）` : ''}</span></a>`;

  async function viewHome(seq) {
    const home = await api.home();
    if (seq !== renderSeq) return;
    const notices = (home.announcements || []).slice(0, 6);
    const events = (home.upcoming_events || []).slice(0, 3);
    view(`
      <section class="hero" aria-labelledby="hero-h">
        <p class="eyebrow">匿名・免費・友善的社群服務</p>
        <h1 id="hero-h">不必實名，<br>也能好好照顧自己。</h1>
        <p class="lead">篩檢預約、匿名諮詢、活動與互助團體，都能從這裡開始。</p>
        <div class="cta">
          <a class="btn on-dark" href="#/testing">預約篩檢</a>
          <a class="btn ghost-on-dark" href="#/consult">匿名諮詢</a>
        </div>
        <svg class="hero-art" viewBox="0 0 420 300" aria-hidden="true" focusable="false">
          <g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M0 120C80 60 160 60 230 110S340 170 420 110"/>
            <path d="M0 175C80 115 170 125 240 175S350 225 420 180" opacity=".7"/>
            <path d="M40 240C110 190 200 200 270 250S360 290 420 255" opacity=".5"/>
            <path d="M318 0V300M334 0V300" stroke-width="3"/>
            <path d="M310 70h32M310 150h32M310 222h32" stroke-width="2.5"/>
          </g>
          <path d="M334 96c34-16 56-6 70 10-34 12-56 6-70-10z" fill="currentColor" opacity=".55"/>
          <path d="M334 170c-34-14-56-4-68 12 34 10 56 4 68-12z" fill="currentColor" opacity=".45"/>
        </svg>
      </section>

      <section class="hotline-band" aria-labelledby="hot-h">
        <h2 id="hot-h">需要立即協助？</h2>
        <div class="hotlines">${(home.hotlines || []).map(hotlineCard).join('')}</div>
      </section>

      <section class="section" aria-labelledby="svc-h">
        <div class="section-head"><h2 id="svc-h">服務</h2></div>
        <div class="service-grid">
          ${SERVICES.map((s) => `<a class="service" href="${s.href}">
            <span class="service-ico">${icon(s.icon)}</span>
            <span class="service-title">${esc(s.title)}</span>
            <span class="service-desc">${esc(s.desc)}</span>
            <span class="service-go">${icon('arrow')}</span>
          </a>`).join('')}
        </div>
      </section>

      <div class="two-col">
        <section class="panel" aria-labelledby="ev-h">
          <div class="section-head"><h2 id="ev-h">近期活動</h2><a href="#/events">全部活動</a></div>
          ${events.length ? `<ol class="event-list">${events.map(eventItem).join('')}</ol>` : empty('近期沒有活動，敬請期待。')}
        </section>
        <section class="panel" aria-labelledby="news-h">
          <div class="section-head"><h2 id="news-h">最新消息</h2><a href="#/news">全部消息</a></div>
          ${notices.length ? `<ul class="news-list">${notices.map(newsItem).join('')}</ul>` : empty('目前沒有最新消息。')}
        </section>
      </div>

      <section class="subscribe" aria-labelledby="sub-h">
        <div>
          <h2 id="sub-h">訂閱電子報</h2>
          <p>每月一封，包含篩檢日程與活動資訊。訂閱後需至信箱點擊確認。</p>
        </div>
        <form class="search-form" data-form="subscribe">
          <label class="sr-only" for="sub-email">Email</label>
          <input id="sub-email" class="input" type="email" name="email" required autocomplete="email" placeholder="輸入 Email">
          <button class="btn" type="submit">訂閱</button>
        </form>
      </section>
    `);
  }

  handlers.submit.subscribe = async (f) => {
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const r = await api.subscribe(readForm(f).email);
      toast(r.status === 'confirmed' ? '已訂閱，謝謝你' : '請至信箱點擊確認連結');
      f.reset();
    } catch (e) { toast(errMsg(e), 'err'); }
    btn.disabled = false;
  };

  /* ---------- 最新消息 ---------- */
  let newsFilter = { type: '', q: '' };
  const NEWS_TYPES = [['', '全部'], ['announcement', '最新消息'], ['press', '新聞稿'], ['report', '活動報導']];
  async function viewNews(seq) {
    const { items } = await api.posts({ type: newsFilter.type, q: newsFilter.q });
    if (seq !== renderSeq) return;
    view(`
      ${pageHead('最新消息', '公告、新聞稿與活動報導，依類別瀏覽或搜尋。')}
      <form class="search-form" data-form="news-search" role="search">
        <label class="sr-only" for="news-q">搜尋消息</label>
        <input id="news-q" class="input" name="q" type="search" placeholder="搜尋標題或內容" value="${esc(newsFilter.q)}">
        <button class="btn" type="submit">搜尋</button>
      </form>
      ${chipGroup('消息類別', NEWS_TYPES, newsFilter.type, 'newsType')}
      <div class="card">
        ${items.length ? `<ul class="news-list">${items.map(newsItem).join('')}</ul>` : empty('沒有符合條件的消息')}
      </div>`);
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
      ${crumb(['最新消息', '#/news'], ['文章'])}
      <article class="card article">
        <span class="tag">${esc(TYPE_TEXT[p.type] || p.type)}</span>
        <h1>${esc(cleanTitle(p.title))}</h1>
        ${p.published_at ? `<p class="meta">發布日期　${esc(fmtDay(p.published_at))}</p>` : ''}
        ${p.body ? `<div class="body">${esc(p.body)}</div>` : '<p class="muted">內文尚未提供。</p>'}
        ${source ? `<p class="row" style="margin-top:18px"><a class="btn ghost small" href="${esc(source)}" target="_blank" rel="noopener noreferrer">前往原站閱讀 ${icon('external')}</a></p>` : ''}
      </article>`);
  }

  /* ---------- 活動行事 ---------- */
  let eventCat = '';
  const EVENT_CATS = [['', '全部'], ['testing', '篩檢'], ['peer_group', '互助團體'], ['talk', '講座']];
  async function viewEvents(seq) {
    const { items } = await api.events({ category: eventCat });
    if (seq !== renderSeq) return;
    view(`
      ${pageHead('活動行事', '篩檢日、互助團體與講座。報名不需實名，名額滿了會自動進入候補。', '行事曆')}
      ${chipGroup('活動分類', EVENT_CATS, eventCat, 'eventCat')}
      ${items.length ? `<ol class="event-list">${items.map(eventItem).join('')}</ol>` : empty('這個分類目前沒有活動')}`);
  }
  handlers.click.eventCat = (el) => { eventCat = el.dataset.value; render(); };

  async function viewEvent(seq, id) {
    const e = await api.event(id);
    if (seq !== renderSeq) return;
    const open = isFuture(e.starts_at);
    const count = e.rsvp_count || 0;
    const full = e.capacity > 0 && count >= e.capacity;
    const ics = `data:text/calendar;charset=utf-8,${encodeURIComponent(toIcs(e))}`;
    view(`
      ${crumb(['活動行事', '#/events'], ['活動詳情'])}
      <div class="detail">
        <article class="card detail-main">
          <span class="tag rose">${esc(CATEGORY_TEXT[e.category] || '活動')}</span>
          <h1>${esc(e.title)}</h1>
          <dl class="facts">
            <div><dt>時間</dt><dd>${esc(fmtDay(e.starts_at))}　${esc(fmtRange(e))}</dd></div>
            <div><dt>地點</dt><dd>${esc(e.location || '另行通知')}</dd></div>
            <div><dt>名額</dt><dd>${count} / ${e.capacity || '不限'}${full ? '（已額滿）' : ''}</dd></div>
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
            <label class="field">聯絡方式 <span class="hint">選填，僅用於活動提醒</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
            <button class="btn block" type="submit">${full ? '加入候補' : '確認報名'}</button>
            ${full ? '<p class="fine">名額已滿，送出後會進入候補名單，有空位會優先通知。</p>' : ''}
          </form>`}
          <a class="btn ghost block" href="${ics}" download="event.ics">加入行事曆</a>
        </aside>
      </div>`);
  }
  handlers.submit.rsvp = async (f) => {
    const btn = f.querySelector('button[type="submit"]');
    const v = readForm(f);
    btn.disabled = true;
    try {
      const r = await api.rsvp(f.dataset.id, { alias: v.alias, contact: v.contact });
      toast(r.status === 'waitlist' ? '已加入候補名單' : '報名成功');
      render();
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };

  function toIcs(e) {
    const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const text = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//fengcheng-demo//ZH', 'BEGIN:VEVENT',
      `UID:${e.id}@fengcheng-demo`, `DTSTAMP:${stamp(new Date().toISOString())}`,
      `DTSTART:${stamp(e.starts_at)}`, `DTEND:${stamp(e.ends_at || e.starts_at)}`,
      `SUMMARY:${text(e.title)}`, `LOCATION:${text(e.location)}`, `DESCRIPTION:${text(e.summary)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }

  /* ---------- 篩檢預約（四步驟） ---------- */
  const BOOK = { locationId: null, date: null, slotId: null };
  const STEPS = ['地點', '日期', '時段', '確認'];
  const byStart = (a, b) => new Date(a.starts_at) - new Date(b.starts_at);

  async function viewTesting(seq) {
    const { items: locs } = await api.locations();
    if (seq !== renderSeq) return;
    if (!locs.length) {
      view(`${pageHead('篩檢預約', '目前沒有開放預約的地點。')}${empty('請稍後再試，或到「聯絡我們」詢問。')}`);
      return;
    }
    if (!locs.some((l) => l.id === BOOK.locationId)) BOOK.locationId = locs[0].id;
    const { items: allSlots } = await api.slots({ location_id: BOOK.locationId });
    if (seq !== renderSeq) return;

    // 只列出「尚未過期且有時段」的日期，避免使用者點到空白或已過去的日子
    const future = allSlots.filter((s) => isFuture(s.starts_at)).sort(byStart);
    const dateKeys = [...new Set(future.map((s) => dayKey(new Date(s.starts_at))))];
    if (!dateKeys.includes(BOOK.date)) BOOK.date = dateKeys[0] || null;
    const slots = future.filter((s) => dayKey(new Date(s.starts_at)) === BOOK.date);
    if (BOOK.slotId && !slots.some((s) => s.id === BOOK.slotId)) BOOK.slotId = null;

    const loc = locs.find((l) => l.id === BOOK.locationId) || {};
    const slot = slots.find((s) => s.id === BOOK.slotId);
    const current = slot ? 3 : (BOOK.date ? 2 : 1);

    const stepper = `<ol class="stepper" aria-label="預約步驟">
      ${STEPS.map((t, i) => `<li class="${i < current ? 'is-done' : i === current ? 'is-current' : ''}"${i === current ? ' aria-current="step"' : ''}>
        <span>${i < current ? icon('check') : i + 1}</span>${t}</li>`).join('')}
    </ol>`;

    view(`
      ${pageHead('篩檢預約', '選地點、日期與時段即可預約。不需實名，完成後會取得一組匿名代碼。')}
      <p class="row" style="margin:-8px 0 18px"><a href="#/testing/lookup">已有代碼？查詢或取消預約 →</a></p>
      ${stepper}
      <div class="notice">請自行保存代碼，它是查詢與取消預約的唯一憑證，遺失就無法找回。</div>

      <fieldset class="section" style="margin-top:28px">
        <legend><span class="step-no">1</span>選擇地點</legend>
        <div class="choice-list">
          ${locs.map((l) => `<label class="choice">
            <input type="radio" name="loc" value="${esc(l.id)}" data-change="bookLoc" ${l.id === BOOK.locationId ? 'checked' : ''}>
            <span class="choice-body">
              <strong>${esc(l.name)}</strong>
              <span class="meta">${esc(l.address || '')}</span>
              ${l.accessible ? '<span class="tag ok">無障礙入口</span>' : ''}
            </span>
          </label>`).join('')}
        </div>
      </fieldset>

      <fieldset class="section">
        <legend><span class="step-no">2</span>選擇日期</legend>
        ${dateKeys.length ? `<div class="pills">${dateKeys.map((k) => {
          const label = new Date(`${k}T12:00:00+08:00`).toLocaleDateString('zh-TW', { timeZone: TZ, month: 'numeric', day: 'numeric', weekday: 'short' });
          return `<label class="pill"><input type="radio" name="date" value="${esc(k)}" data-change="bookDate" ${k === BOOK.date ? 'checked' : ''}><span>${esc(label)}</span></label>`;
        }).join('')}</div>` : empty('目前沒有可預約的日期，請換個地點或稍後再來。')}
      </fieldset>

      <fieldset class="section">
        <legend><span class="step-no">3</span>選擇時段<span class="hint" style="margin-left:0">${esc(loc.name || '')}</span></legend>
        ${slots.length ? `<div class="slot-grid">${slots.map((s) => {
          const left = Math.max(0, s.available || 0);
          return `<label class="slot">
            <input type="radio" name="slot" value="${esc(s.id)}" data-change="bookSlot" ${s.id === BOOK.slotId ? 'checked' : ''} ${left > 0 ? '' : 'disabled'}>
            <span class="slot-face"><strong>${esc(fmtTime(s.starts_at))}</strong><small>${left > 0 ? `剩 ${left} 位` : '已額滿'}</small></span>
          </label>`;
        }).join('')}</div>` : empty('這一天沒有可預約的時段，請換一個日期。')}
      </fieldset>

      ${slot ? `
      <section class="section" aria-labelledby="form-h">
        <h2 id="form-h" style="display:flex;align-items:center;gap:10px"><span class="step-no" aria-hidden="true">4</span>確認資料</h2>
        <div class="summary">
          <span>${esc(loc.name || '')}</span>
          <span>${esc(fmtDay(slot.starts_at))}　${esc(fmtTime(slot.starts_at))}</span>
        </div>
        <form class="card stack" data-form="book">
          <div class="form-grid">
            <label class="field">暱稱 <span class="hint">選填，可用假名</span><input name="alias" maxlength="30" autocomplete="off" placeholder="可不填"></label>
            <label class="field">聯絡方式 <span class="hint">選填，僅在你勾選提醒時使用</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
          </div>
          <label class="check"><input type="checkbox" name="consent_reminder"><span>我同意在預約前透過上述聯絡方式提醒我（可隨時取消）</span></label>
          <label class="field">備註 <span class="hint">選填</span><textarea name="note" maxlength="200" placeholder="例如：需要無障礙入口"></textarea></label>
          <p class="notice warn">請勿填寫身分證字號或其他證件資料。</p>
          <button class="btn lg block" type="submit">確認預約</button>
        </form>
      </section>` : ''}
    `);
  }
  handlers.change.bookLoc = (el) => { BOOK.locationId = el.value; BOOK.date = null; BOOK.slotId = null; render(); };
  handlers.change.bookDate = (el) => { BOOK.date = el.value; BOOK.slotId = null; render(); };
  handlers.change.bookSlot = (el) => { BOOK.slotId = el.value; render(); };

  handlers.submit.book = async (f) => {
    const btn = f.querySelector('button[type="submit"]');
    const v = readForm(f);
    btn.disabled = true;
    try {
      const appt = await api.book({
        slot_id: BOOK.slotId,
        alias: v.alias,
        contact: v.contact,
        consent_reminder: !!v.consent_reminder,
        note: v.note,
      });
      BOOK.slotId = null;
      view(`
        <article class="card success">
          <p class="eyebrow">預約完成</p>
          <h1>請保存這組匿名代碼</h1>
          <div class="code-box" role="text" aria-label="預約代碼 ${esc(appt.code)}">${esc(appt.code)}</div>
          <p class="row center" style="margin-top:12px"><button class="btn ghost small" type="button" data-action="copyText" data-value="${esc(appt.code)}">複製代碼</button></p>
          <dl class="facts">
            <div><dt>地點</dt><dd>${esc(appt.location ? appt.location.name : '—')}</dd></div>
            <div><dt>時間</dt><dd>${esc(fmtDay(appt.starts_at))}　${esc(fmtTime(appt.starts_at))}</dd></div>
          </dl>
          <div class="notice ok">代碼不含你的個人資料。遺失代碼就無法查詢或取消，請截圖或抄下保存。</div>
          <div class="row center"><a class="btn" href="#/testing/lookup">查詢或取消預約</a><a class="btn ghost" href="#/">回首頁</a></div>
        </article>`);
    } catch (e) {
      toast(errMsg(e), 'err');
      btn.disabled = false;
    }
  };

  function renderAppt(a) {
    const booked = a.status === 'booked';
    return `<article class="card">
      <div class="row between"><span class="status ${booked ? 'ok' : 'warn'}">${esc(STATUS_TEXT[a.status] || a.status)}</span><span class="code-inline">${esc(a.code)}</span></div>
      <dl class="facts" style="margin-top:16px">
        <div><dt>地點</dt><dd>${esc(a.location ? a.location.name : '—')}</dd></div>
        <div><dt>時間</dt><dd>${esc(fmtDay(a.starts_at))}　${esc(fmtTime(a.starts_at))}</dd></div>
      </dl>
      ${booked ? `<button class="btn danger block" type="button" data-action="cancelAppt" data-code="${esc(a.code)}">取消這筆預約</button>` : '<p class="muted">這筆預約已不需要處理。</p>'}
    </article>`;
  }

  async function viewLookup() {
    // 查詢結果不跨頁保存：每次進入都從空白開始
    view(`
      ${crumb(['篩檢預約', '#/testing'], ['查詢或取消'])}
      ${pageHead('查詢或取消預約', '輸入預約時取得的代碼。代碼是查詢與取消的唯一憑證。')}
      <form class="card form-narrow stack" data-form="lookup">
        <label class="field">預約代碼<input name="code" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="例如 A-XXXXXX" style="text-transform:uppercase"></label>
        <button class="btn block" type="submit">查詢</button>
      </form>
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
      $('#lookup-out').innerHTML = renderAppt(a);
      toast('已取消預約');
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 匿名諮詢 ---------- */
  async function viewConsult() {
    view(`
      ${pageHead('匿名諮詢', '把你的問題寫下來，由專人回覆。不需實名，之後用單號查看回覆。')}
      <div class="two-col wide-left" style="margin-top:0">
        <section class="card" id="consult-box" aria-label="諮詢表單">
          <form class="stack" data-form="consult">
            <label class="field">主題
              <select name="topic">${Object.entries(TOPIC_TEXT).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
            </label>
            <label class="field">想問的內容<textarea name="message" required maxlength="2000" rows="6" placeholder="盡量描述你的情況與想知道的事"></textarea></label>
            <label class="field">聯絡方式 <span class="hint">選填；不填也可以用單號查詢回覆</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
            <p class="notice warn">請不要填寫身分證字號、病歷編號等身分資訊。</p>
            <button class="btn block" type="submit">送出諮詢</button>
          </form>
        </section>
        <aside class="stack">
          <section class="panel">
            <h2>需要立即協助？</h2>
            <p class="meta">危急時請先撥打下列電話。</p>
            <div class="hotlines" style="margin-top:10px">
              <a class="hotline" href="tel:119"><strong>119</strong><span>緊急救護</span></a>
              <a class="hotline" href="tel:1925"><strong>1925</strong><span>安心專線</span></a>
            </div>
          </section>
          <section class="panel">
            <h2>送出後會發生什麼？</h2>
            <ol class="meta" style="padding-left:1.2em;margin:0;line-height:1.9">
              <li>取得一組單號，請自行保存。</li>
              <li>專人會查看並回覆。</li>
              <li>回覆可用單號在「查進度」頁面查看。</li>
            </ol>
            <p class="fine" style="margin-top:12px">本服務不提供醫療診斷。</p>
          </section>
          <p><a href="#/consult/track">已經送出過？用單號查進度 →</a></p>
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
        <div class="success">
          <p class="eyebrow">已收到</p>
          <h2>你的諮詢已送出</h2>
          <p class="meta">請保存單號：</p>
          <div class="code-box">${esc(r.ticket)}</div>
          <p class="row center" style="margin-top:12px"><button class="btn ghost small" type="button" data-action="copyText" data-value="${esc(r.ticket)}">複製單號</button></p>
          <p class="muted" style="margin-top:14px">之後可在「用單號查進度」頁面查看回覆。</p>
          <div class="row center"><a class="btn" href="#/consult/track">前往查進度</a><button class="btn ghost" type="button" data-action="consultAgain">再送出一則</button></div>
        </div>`;
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };
  handlers.click.consultAgain = () => render();

  const CONSULT_ORDER = ['new', 'in_progress', 'replied', 'closed'];
  async function viewTrack() {
    view(`
      ${crumb(['匿名諮詢', '#/consult'], ['查進度'])}
      ${pageHead('用單號查進度', '輸入送出諮詢時取得的單號，即可查看處理狀態與回覆。')}
      <form class="card form-narrow stack" data-form="track">
        <label class="field">諮詢單號<input name="ticket" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="例如 C-XXXXXX"></label>
        <button class="btn block" type="submit">查詢</button>
      </form>
      <div id="track-out" class="form-narrow" style="margin-top:16px" aria-live="polite"></div>`);
  }
  handlers.submit.track = async (f) => {
    try {
      const c = await api.consultation(readForm(f).ticket.toUpperCase());
      const idx = Math.max(0, CONSULT_ORDER.indexOf(c.status));
      $('#track-out').innerHTML = `<article class="card">
        <div class="row between"><span class="status">${esc(STATUS_TEXT[c.status] || c.status)}</span><span class="meta">主題：${esc(TOPIC_TEXT[c.topic] || c.topic)}</span></div>
        <ol class="timeline">${CONSULT_ORDER.map((s, i) => `<li class="${i < idx ? 'is-done' : i === idx ? 'is-current' : ''}">${esc(STATUS_TEXT[s])}</li>`).join('')}</ol>
        <h3>回覆</h3>
        ${(c.replies || []).length ? c.replies.map((r) => `<div class="bubble"><p>${esc(r.body)}</p><time>${esc(fmtDate(r.at))}</time></div>`).join('') : '<p class="muted">尚未回覆，我們會盡快處理。</p>'}
      </article>`;
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 義賣小物 ---------- */
  function productCards(items, c) {
    const groups = [];
    const byKey = {};
    for (const p of items) {
      const key = p.group || p.id;
      if (!byKey[key]) {
        byKey[key] = { name: p.group_name || p.name, description: p.description, price: p.price, variants: [] };
        groups.push(byKey[key]);
      }
      byKey[key].variants.push(p);
    }
    const inCart = (id) => (c.find((x) => x.product_id === id) || {}).qty || 0;
    return groups.map((g) => {
      const p = g.variants[0];
      const thumb = `<div class="product-thumb" aria-hidden="true">${icon('bag')}</div>`;
      if (g.variants.length === 1 && !p.size) {
        const n = inCart(p.id);
        return `<li class="product">${thumb}
          <div><h3>${esc(p.name)}</h3><p class="meta">${esc(p.description || '')}</p></div>
          <div class="product-buy">
            <span class="price">${money(p.price)}</span>
            ${p.stock > 0
              ? `<button class="btn small" type="button" data-action="addCart" data-id="${esc(p.id)}" data-max="${p.stock}">加入購物車${n ? `（${n}）` : ''}</button>`
              : '<span class="status err">已售完</span>'}
          </div>
        </li>`;
      }
      return `<li class="product">${thumb}
        <div><h3>${esc(g.name)}</h3><p class="meta">${esc(g.description || '')}</p></div>
        <div class="product-buy"><span class="price">${money(g.price)}</span></div>
        <div class="sizes" role="group" aria-label="${esc(g.name)} 尺寸">
          ${g.variants.map((v) => {
            const n = inCart(v.id);
            return `<button class="size" type="button" data-action="addCart" data-id="${esc(v.id)}" data-max="${v.stock}" ${v.stock > 0 ? '' : 'disabled'}>
              ${esc(v.size)}<small>${v.stock > 0 ? `剩 ${v.stock}` : '已售完'}${n ? ` · 已選 ${n}` : ''}</small></button>`;
          }).join('')}
        </div>
      </li>`;
    }).join('');
  }

  async function viewStore(seq) {
    const { items } = await api.products();
    if (seq !== renderSeq) return;
    view(`
      ${pageHead('義賣小物', '義賣所得用於社群服務，感謝你的支持。下列為示範商品，示範版本不會收款或寄出商品。')}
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
    } else {
      items.push({ product_id: id, qty: 1 });
    }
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
    bar.innerHTML = `<span>${icon('bag')}購物車　<strong>${count}</strong> 件</span><button class="btn sun" type="button" data-action="openCart">結帳</button>`;
  }

  function renderCartLines(dlg) {
    const ul = dlg.querySelector('#cart-lines');
    const products = dlg._products || [];
    const byId = Object.fromEntries(products.map((p) => [p.id, p]));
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
        <div class="sheet-head"><h2>購物車與結帳</h2><button class="icon-btn dark" type="button" data-close aria-label="關閉">${icon('x')}</button></div>
        <ul class="cart-lines" id="cart-lines"><li class="meta">載入中…</li></ul>
        <form class="stack" data-form="order" style="margin-top:18px">
          <label class="field">稱謂<input name="name" required maxlength="40" autocomplete="name" placeholder="例如：小綠"></label>
          <label class="field">手機號碼<input name="contact" required maxlength="20" inputmode="tel" autocomplete="tel" placeholder="09xx-xxx-xxx"></label>
          <fieldset>
            <legend>取貨方式</legend>
            <div class="pills">
              <label class="pill"><input type="radio" name="pickup" value="pickup" checked><span>現場取貨</span></label>
              <label class="pill"><input type="radio" name="pickup" value="delivery"><span>郵寄或超商取貨</span></label>
            </div>
          </fieldset>
          <label class="field">寄送地址或超商門市 <span class="hint">郵寄或超商取貨必填</span><input name="address" maxlength="200" autocomplete="street-address" placeholder="地址或門市名稱"></label>
          <fieldset>
            <legend>付款方式</legend>
            <div class="pills">
              <label class="pill"><input type="radio" name="payment" value="cash" checked><span>現金</span></label>
              <label class="pill"><input type="radio" name="payment" value="online"><span>線上支付</span></label>
              <label class="pill"><input type="radio" name="payment" value="transfer"><span>轉帳</span></label>
            </div>
          </fieldset>
          <label class="field">轉帳後五碼 <span class="hint">選擇轉帳時必填</span><input name="transfer_last5" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" placeholder="12345"></label>
          <label class="field">備註 <span class="hint">選填，例如希望的取貨時間</span><textarea name="note" maxlength="300" rows="3"></textarea></label>
          <p class="notice warn">示範版本不會收款，也不會寄出商品。正式上線時，付款與取貨資訊由單位公告提供。</p>
          <button class="btn lg block" type="submit">送出訂單</button>
        </form>
      </div>`);
    dlg.addEventListener('close', () => { if (currentPath() === '/store') render(); });
    try {
      dlg._products = (await api.products()).items;
      renderCartLines(dlg);
    } catch (e) { toast(errMsg(e), 'err'); }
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
      const r = await api.order({
        items: cart.get(), name: v.name, contact: v.contact, pickup: v.pickup,
        address: v.address, payment: v.payment, transfer_last5: v.transfer_last5 || '', note: v.note,
      });
      cart.set([]);
      dlg.close();
      toast(`訂單已送出：${r.order_no}`);
      render();
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };

  /* ---------- 互助團體 ---------- */
  async function viewGroups(seq) {
    const { items } = await api.groups();
    if (seq !== renderSeq) return;
    view(`
      ${crumb(['更多', '#/more'], ['互助團體'])}
      ${pageHead('互助團體', '團體由經過培訓的志工帶領。報名後，我們會透過你留下的方式與你聯絡（也可以不留）。')}
      ${items.length ? `<div class="group-list">${items.map((g) => {
        const full = g.capacity > 0 && (g.signup_count || 0) >= g.capacity;
        return `<article class="card group">
          <div class="row between"><h2>${esc(g.name)}</h2>${full ? '<span class="status warn">名額已滿，可候補</span>' : '<span class="status ok">報名中</span>'}</div>
          <p class="meta">${esc(g.schedule || '')}${g.format ? ` · ${esc(g.format)}` : ''} · 已報名 ${g.signup_count || 0} / ${g.capacity || '不限'}</p>
          ${capBar(g.signup_count, g.capacity)}
          <p>${esc(g.description || '')}</p>
          <details class="disclosure">
            <summary>報名這個團體</summary>
            <form class="stack" data-form="signup" data-id="${esc(g.id)}">
              <label class="field">暱稱<input name="alias" required maxlength="30" autocomplete="off" placeholder="可用假名"></label>
              <label class="field">聯絡方式 <span class="hint">選填</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
              <div><button class="btn" type="submit">${full ? '加入候補' : '送出報名'}</button></div>
            </form>
          </details>
        </article>`;
      }).join('')}</div>` : empty('目前沒有團體')}`);
  }
  handlers.submit.signup = async (f) => {
    const v = readForm(f);
    try {
      const r = await api.signup(f.dataset.id, { alias: v.alias, contact: v.contact });
      toast(r.status === 'waitlist' ? '已加入候補' : '已送出報名，我們會與你聯絡');
      f.reset();
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 外展地點 ---------- */
  const OUTREACH_MONTHS = ['2026-12', '2026-11', '2026-09'];
  async function viewOutreach(seq) {
    const param = new URLSearchParams(location.hash.split('?')[1] || '').get('m');
    const month = OUTREACH_MONTHS.includes(param) ? param : OUTREACH_MONTHS[0];
    const { items } = await api.outreach(month);
    if (seq !== renderSeq) return;
    view(`
      ${crumb(['更多', '#/more'], ['外展地點'])}
      ${pageHead('外展與篩檢地點', '依月份查看外展匿名篩檢的地點與日期。')}
      <div class="notice warn">以下為示範資料，並非真實場次。實際時程請以官方公告為準。</div>
      ${chipGroup('月份', OUTREACH_MONTHS.map((m) => [m, m.replace('-', ' 年 ') + ' 月']), month, 'outreachMonth')}
      ${items.length ? `<ul class="outreach-list">${items.map((o) => `
        <li class="outreach">
          <span class="tag">${esc(o.region)}</span>
          <strong>${esc(o.location)}</strong>
          <p class="meta">${esc((o.dates || []).join('、'))}${o.note ? ` · ${esc(o.note)}` : ''}</p>
        </li>`).join('')}</ul>` : empty('這個月份沒有示範場次')}`);
  }
  handlers.click.outreachMonth = (el) => { location.hash = `#/outreach?m=${el.dataset.value}`; };

  /* ---------- 健康資源 ---------- */
  let resQ = '';
  async function viewResources(seq) {
    const { items } = await api.resources({ q: resQ });
    if (seq !== renderSeq) return;
    const tags = [...new Set(items.flatMap((r) => r.tags || []))];
    view(`
      ${pageHead('健康資源', '衛教卡片與專欄，用淺白的語言說明篩檢、關係與身心健康。內容為一般性資訊，不能取代醫師診療。')}
      <form class="search-form" data-form="res-search" role="search">
        <label class="sr-only" for="res-q">搜尋資源</label>
        <input id="res-q" class="input" type="search" name="q" value="${esc(resQ)}" placeholder="搜尋主題，例如：篩檢、家庭">
        <button class="btn" type="submit">搜尋</button>
      </form>
      ${tags.length ? `<div class="chips" role="group" aria-label="主題標籤">${tags.map((t) => `<button class="chip" type="button" data-action="resTag" data-value="${esc(t)}" aria-pressed="${resQ === t}">${esc(t)}</button>`).join('')}</div>` : ''}
      ${items.length ? `<div class="res-grid">${items.map((r) => `
        <a class="card res" href="#/resources/${esc(r.id)}">
          <span class="meta">約 ${esc(r.reading_minutes)} 分鐘閱讀</span>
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
      <article class="card article">
        <p class="meta">約 ${esc(r.reading_minutes)} 分鐘閱讀</p>
        <h1>${esc(r.title)}</h1>
        <div class="body">${esc(r.body || r.summary || '')}</div>
        <p class="notice" style="margin-top:20px">本內容為一般性資訊，不能取代醫師診療。</p>
      </article>`);
  }

  /* ---------- 友善連結 ---------- */
  async function viewLinks(seq) {
    const { items } = await api.links();
    if (seq !== renderSeq) return;
    view(`
      ${crumb(['更多', '#/more'], ['友善連結'])}
      ${pageHead('友善連結', '與我們一起合作的夥伴單位。')}
      <ul class="link-list">${items.map((l) => (l.href
        ? `<li><a href="${esc(l.href)}" target="_blank" rel="noopener noreferrer"><span>${esc(l.name)}</span>${icon('external')}</a></li>`
        : `<li><div class="plain">${esc(l.name)}</div></li>`)).join('')}</ul>`);
  }

  /* ---------- 更多 ---------- */
  const MORE_ITEMS = [
    ['#/news', 'news', '最新消息', '公告、新聞稿與活動報導'],
    ['#/resources', 'book', '健康資源', '衛教卡片與專欄，可搜尋'],
    ['#/groups', 'users', '互助團體', '團體介紹與報名'],
    ['#/outreach', 'pin', '外展地點', '依月份查看外展時程'],
    ['#/store', 'bag', '義賣小物', '線上選購，現場或郵寄取貨'],
    ['#/links', 'link', '友善連結', '夥伴單位'],
    ['#/help', 'help', '問與答', '依關鍵字回答（不是真人）'],
    ['#/contact', 'mail', '聯絡我們', '留下訊息，我們會回覆'],
    ['#/settings', 'sliders', '閱讀設定', '字級、外觀與高對比'],
    ['#/about', 'info', '關於本站', '隱私承諾、來源與版權'],
  ];
  function viewMore() {
    view(`
      ${pageHead('更多', '其他服務與資訊都在這裡。')}
      <nav class="tile-grid" aria-label="更多服務">
        ${MORE_ITEMS.map(([href, ic, t, s]) => `<a class="tile" href="${href}">
          <span class="tile-ico">${icon(ic)}</span>
          <span><strong>${esc(t)}</strong><span class="s">${esc(s)}</span></span>
        </a>`).join('')}
      </nav>`);
  }

  /* ---------- 聯絡我們 ---------- */
  async function viewContact() {
    view(`
      ${crumb(['更多', '#/more'], ['聯絡我們'])}
      ${pageHead('聯絡我們', '留下訊息，我們會盡快回覆。稱呼與 Email 皆為選填。')}
      <form class="card form-narrow stack" data-form="contact">
        <label class="field">稱呼 <span class="hint">選填</span><input name="name" maxlength="50" autocomplete="off"></label>
        <label class="field">Email <span class="hint">選填，若希望我們回覆</span><input type="email" name="email" maxlength="120" autocomplete="email"></label>
        <label class="field">訊息<textarea name="message" required maxlength="2000" rows="5"></textarea></label>
        <p class="notice warn">請不要填寫身分證字號或醫療紀錄。緊急狀況請撥打 119。</p>
        <button class="btn block" type="submit">送出</button>
      </form>`);
  }
  handlers.submit.contact = async (f) => {
    const v = readForm(f);
    try {
      await api.contact({ name: v.name, email: v.email, message: v.message });
      f.reset();
      toast('已收到您的訊息，謝謝你');
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 問與答（關鍵字小幫手，不是語言模型，不送出、不保存） ---------- */
  const FAQ = [
    { t: '怎麼預約篩檢？', k: ['篩檢', '怎麼'], a: '到「篩檢預約」選擇地點、日期與時段，完成後會取得一組匿名代碼。請抄下代碼，之後可在「查詢或取消」輸入。', link: '#/testing', label: '前往篩檢預約' },
    { t: '可以取消或改期嗎？', k: ['取消', '改期', '退掉'], a: '在「查詢或取消」輸入預約代碼即可取消，名額會釋放給其他人。若要改期，請先取消，再重新預約。', link: '#/testing/lookup', label: '查詢或取消預約' },
    { t: '需要實名或留下身分證字號嗎？', k: ['匿名', '實名', '身分證', '個資', '隱私'], a: '不需要。本站不要求身分證字號，公開頁面也不顯示你的聯絡方式。預約代碼與諮詢單號都是系統隨機產生。', link: '#/about', label: '隱私承諾' },
    { t: '諮詢送出後怎麼看回覆？', k: ['諮詢', '回覆', '追蹤', '單號'], a: '送出諮詢後會取得單號，之後在「用單號查進度」輸入即可查看回覆。', link: '#/consult/track', label: '用單號查進度' },
    { t: '活動額滿怎麼辦？', k: ['活動', '報名', '候補', '講座'], a: '報名時若名額已滿，會自動進入候補名單。', link: '#/events', label: '看活動行事' },
    { t: '義賣小物怎麼買？', k: ['義賣', '購買', '取貨', '運費', '小物'], a: '在「義賣小物」加入購物車後結帳，可選擇現場取貨或郵寄（郵寄運費另計）。示範版本不會收款。', link: '#/store', label: '前往義賣小物' },
  ];
  const CRISIS_WORDS = /自殺|不想活|輕生|傷害自己|想死|自傷|活不下去/;
  const CRISIS_TEXT = '如果你現在有立即的危險，請立刻撥打 119。想找人談談，可以撥打 1925（安心專線）或 1980（張老師）。你不需要一個人撐著。';

  function answerHelp(text) {
    const t = String(text || '').trim();
    if (!t) return { a: '請輸入你想問的問題。' };
    if (CRISIS_WORDS.test(t)) return { a: CRISIS_TEXT, crisis: true };
    let best = null;
    let bestScore = 0;
    for (const item of FAQ) {
      const score = item.k.filter((k) => t.includes(k)).length;
      if (score > bestScore) { best = item; bestScore = score; }
    }
    if (best) return { a: best.a, link: best.link, label: best.label };
    return { a: '我找不到相符的答案。你可以換個說法，或到「聯絡我們」留下問題，由工作人員回覆。這個小幫手不是真人，也不提供醫療判斷。' };
  }
  const answerCard = (r) => `<div class="notice${r.crisis ? ' err' : ''}"><p>${esc(r.a)}</p></div>${r.link ? `<p><a class="btn ghost small" href="${esc(r.link)}">${esc(r.label)} →</a></p>` : ''}`;

  function viewHelp() {
    view(`
      ${pageHead('問與答', '依關鍵字回答的小幫手，不是真人。問題與回答只在你的瀏覽器內處理，不會傳送或保存。')}
      <form class="search-form" data-form="help" role="search">
        <label class="sr-only" for="help-q">你想問什麼</label>
        <input id="help-q" class="input" name="q" maxlength="200" autocomplete="off" placeholder="例如：怎麼取消預約？">
        <button class="btn" type="submit">詢問</button>
      </form>
      <div id="help-answer" aria-live="polite"></div>
      <section class="section" aria-labelledby="faq-h">
        <div class="section-head"><h2 id="faq-h">常見問題</h2></div>
        <div class="card faq">
          ${FAQ.map((f) => `<details><summary>${esc(f.t)}</summary><p>${esc(f.a)}</p><a href="${esc(f.link)}">${esc(f.label)} →</a></details>`).join('')}
        </div>
      </section>`);
  }
  handlers.submit.help = (f) => {
    $('#help-answer').innerHTML = answerCard(answerHelp(readForm(f).q));
  };

  /* ---------- 閱讀設定 ---------- */
  function viewSettings() {
    const seg = (key, options) => `<div class="seg" role="group" aria-label="${esc(key)}">${options.map(([v, t]) =>
      `<button type="button" data-action="setting" data-key="${key}" data-value="${v}" aria-pressed="${String(settings[key]) === String(v)}">${t}</button>`).join('')}</div>`;
    view(`
      ${crumb(['更多', '#/more'], ['閱讀設定'])}
      ${pageHead('閱讀設定', '調整字級、外觀與對比，設定只保存在這台裝置。')}
      <div class="card">
        <div class="setting-row"><div><strong>字級</strong><span class="meta">讓文字更容易閱讀</span></div>
          ${seg('fontScale', [[0.9, '小'], [1, '標準'], [1.15, '大'], [1.3, '特大']])}</div>
        <div class="setting-row"><div><strong>外觀</strong><span class="meta">預設跟隨系統</span></div>
          ${seg('theme', [['system', '系統'], ['light', '淺色'], ['dark', '深色']])}</div>
        <div class="setting-row"><div><strong>高對比</strong><span class="meta">加強文字與框線</span></div>
          ${seg('contrast', [[false, '關'], [true, '開']])}</div>
      </div>
      <div class="card" style="margin-top:14px">
        <h2>資料來源</h2>
        <p class="meta">${api.mode === 'mock' ? '目前為示範資料層（純展示）。寫入的內容只保存在這台裝置。' : '已連線到後端 API。'}</p>
        ${api.mode === 'mock' ? '<button class="btn ghost" type="button" data-action="resetDemo">重設示範資料</button>' : ''}
      </div>`);
  }
  handlers.click.setting = (el) => {
    const { key, value } = el.dataset;
    settings[key] = key === 'fontScale' ? Number(value) : key === 'contrast' ? value === 'true' : value;
    saveSettings();
    render();
  };
  handlers.click.resetDemo = async () => {
    const ok = await confirmDialog('確定要清除這台裝置上的示範寫入資料嗎？', { okText: '清除', danger: true });
    if (!ok) return;
    await api.reset();
    toast('已重設示範資料');
    render();
  };

  /* ---------- 關於本站 ---------- */
  function viewAbout() {
    const footer = (site && site.footer) || {};
    const source = (site && site.demo_source) || 'https://www.gisneyland.org/';
    view(`
      ${crumb(['更多', '#/more'], ['關於本站'])}
      ${pageHead('關於本站', '這是一個改版示範，不是官方網站。')}
      <div class="about-grid">
        <section class="card">
          <p>內容來源為原站首頁快照（擷取日期 ${esc((site && site.demo_captured_at) || '—')}）。新功能與活動、地點、商品等資料皆為虛構示範，不代表真實服務。</p>
          <p>原站：<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">${esc(source)}</a></p>
          <p class="fine">${esc(footer.copyright_line || '')}</p>
        </section>
        <section class="card">
          <h2>隱私承諾（示範設計）</h2>
          <ul>
            <li>預約、諮詢、報名皆可使用暱稱或代碼，不需實名。</li>
            <li>聯絡方式為選填，只用於你同意的提醒或回覆。</li>
            <li>不會在公開頁面顯示你的聯絡方式或預約內容。</li>
            <li>頁首提供「快速離開」按鈕，一鍵離開本站。</li>
          </ul>
        </section>
      </div>`);
  }

  /* ---------- 全站搜尋（瀏覽器內建索引，不送出查詢） ---------- */
  let searchIndex = null;
  async function buildSearchIndex() {
    if (searchIndex) return searchIndex;
    const [posts, events, products, resources] = await Promise.all([
      api.posts({}), api.events({}), api.products(), api.resources({}),
    ]);
    searchIndex = [
      ...(posts.items || []).map((p) => ({ t: cleanTitle(p.title), h: `#/news/${p.id}`, k: '消息' })),
      ...(events.items || []).map((e) => ({ t: e.title, h: `#/events/${e.id}`, k: '活動' })),
      ...(products.items || []).map((p) => ({ t: p.name, h: '#/store', k: '義賣' })),
      ...(resources.items || []).map((r) => ({ t: r.title || r.name, h: `#/resources/${r.id}`, k: '資源' })),
    ];
    return searchIndex;
  }

  handlers.click.openSearch = () => {
    if (document.querySelector('dialog[open]')) return;
    const dlg = openDialog(`
      <div class="sheet-body">
        <div class="sheet-head"><h2>搜尋</h2><button class="icon-btn dark" type="button" data-close aria-label="關閉搜尋">${icon('x')}</button></div>
        <label class="sr-only" for="search-q">搜尋關鍵字</label>
        <input id="search-q" class="input" type="search" data-input="search" placeholder="輸入關鍵字，例如：篩檢、講座、義賣" autocomplete="off">
        <ul class="search-results" id="search-results" aria-live="polite"></ul>
        <p class="fine" style="margin-top:14px">搜尋在你的瀏覽器內完成，不會送出你輸入的文字。按 Esc 關閉。</p>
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
      ? hits.map((x) => `<li><a href="${esc(x.h)}" data-close-search><span class="tag">${esc(x.k)}</span>${esc(x.t)}</a></li>`).join('')
      : '<li class="meta" style="padding:12px">找不到相符的內容，可以換個關鍵字試試。</li>';
  };

  document.addEventListener('keydown', (e) => {
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    const typing = /INPUT|TEXTAREA|SELECT/.test(tag);
    if (e.key === '/' && !typing && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      handlers.click.openSearch();
    }
  });

  /* ---------- 複製代碼 ---------- */
  handlers.click.copyText = async (el) => {
    try {
      await navigator.clipboard.writeText(el.dataset.value);
      toast('已複製，請妥善保存');
    } catch (e) {
      toast('無法自動複製，請手動抄下代碼', 'err');
    }
  };

  /* ---------- 聊天小幫手（每頁右下角；同一套關鍵字回答） ---------- */
  function mountChat() {
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'chat-fab';
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', 'chat-panel');
    fab.textContent = '小幫手';
    const panel = document.createElement('section');
    panel.id = 'chat-panel';
    panel.className = 'chat-panel';
    panel.hidden = true;
    panel.setAttribute('aria-label', '小幫手');
    panel.innerHTML = `
      <header class="chat-head"><strong>小幫手</strong><span class="meta">不是真人，不保存對話</span><button type="button" class="chat-close">關閉</button></header>
      <div class="chat-log" aria-live="polite"><p class="chat-msg">你好，我可以回答篩檢、諮詢、活動與義賣的常見問題。問題只在你的瀏覽器內處理。</p></div>
      <form class="chat-form">
        <label class="sr-only" for="chat-input">輸入問題</label>
        <input id="chat-input" name="q" maxlength="200" autocomplete="off" placeholder="例如：怎麼取消預約？">
        <button class="btn" type="submit">送出</button>
      </form>`;
    document.body.append(fab, panel);
    const log = panel.querySelector('.chat-log');
    const setOpen = (open) => {
      panel.hidden = !open;
      fab.setAttribute('aria-expanded', String(open));
      if (open) panel.querySelector('input').focus();
    };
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
    [/^\/news$/, viewNews, 'news'],
    [/^\/news\/([^/]+)$/, viewPost, 'news'],
    [/^\/events$/, viewEvents, 'events'],
    [/^\/events\/([^/]+)$/, viewEvent, 'events'],
    [/^\/testing$/, viewTesting, 'testing'],
    [/^\/testing\/lookup$/, viewLookup, 'testing'],
    [/^\/consult$/, viewConsult, 'consult'],
    [/^\/consult\/track$/, viewTrack, 'consult'],
    [/^\/store$/, viewStore, 'store'],
    [/^\/groups$/, viewGroups, 'more'],
    [/^\/outreach$/, viewOutreach, 'more'],
    [/^\/resources$/, viewResources, 'resources'],
    [/^\/resources\/([^/]+)$/, viewResource, 'resources'],
    [/^\/links$/, viewLinks, 'more'],
    [/^\/more$/, viewMore, 'more'],
    [/^\/help$/, viewHelp, 'more'],
    [/^\/contact$/, viewContact, 'more'],
    [/^\/settings$/, viewSettings, 'more'],
    [/^\/about$/, viewAbout, 'more'],
  ];

  function currentPath() {
    const raw = (location.hash || '#/').replace(/^#/, '');
    return raw.split('?')[0] || '/';
  }

  function notFound() {
    view(`<div class="empty" style="margin-top:12px">找不到這個頁面。<br><a href="#/">回首頁</a></div>`);
  }

  async function render() {
    const seq = ++renderSeq;
    const path = currentPath();
    const route = ROUTES.find(([re]) => re.test(path));
    setActiveNav(route ? route[2] : 'home');
    if (!route) { notFound(); return; }
    app.setAttribute('aria-busy', 'true');
    app.innerHTML = `<div class="loading" aria-hidden="true"><div class="skeleton"></div><div class="skeleton short"></div></div>`;
    const params = path.match(route[0]).slice(1);
    try {
      await route[1](seq, ...params);
    } catch (e) {
      if (seq !== renderSeq) return;
      view(`<div class="notice err"><p>載入失敗：${esc(e.message || '請稍後再試')}</p></div>`);
    }
    if (seq !== renderSeq) return;
    app.setAttribute('aria-busy', 'false');
    // 只有換頁時才移動焦點到標題與捲回頂部；同頁內的篩選不打擾使用者
    if (path !== lastPath) {
      lastPath = path;
      const h = app.querySelector('h1');
      if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
      window.scrollTo(0, 0);
    }
  }

  /* ---------- 啟動 ---------- */
  async function boot() {
    const mode = cfg.apiMode === 'remote' ? 'remote' : 'mock';
    api = mode === 'remote' ? createRemoteClient(cfg.apiBase) : await createMaeveMock();
    try { site = await api.site(); } catch (e) { site = {}; }
    // 頁首品牌名固定為短名稱（手機寬度下才不會被截斷）；完整名稱只放在分頁標題
    $('#brand-name').textContent = '風城部屋';
    $('#demo-badge').hidden = mode !== 'mock';
    document.title = cfg.siteName || '風城部屋（改版示範）';
    mountNav();
    mountChat();
    window.addEventListener('hashchange', () => render());
    renderCartBar();
    render();
  }

  boot().catch((e) => {
    view(`<div class="notice err"><p>無法啟動：${esc(e.message)}</p><p>請確認 data/demo 與 js/config.js 設定。</p></div>`);
  });
})();
