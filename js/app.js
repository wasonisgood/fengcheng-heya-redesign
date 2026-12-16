/* 風城部屋改版示範 — 前台應用程式（純 JS，無建置工具）
 * 路由採 hash（#/...），相容 GitHub Pages 靜態託管。
 */
(function () {
  'use strict';

  const cfg = window.APP_CONFIG || {};
  const $ = (sel, root = document) => root.querySelector(sel);
  const app = $('#app');
  let api = null;
  let renderSeq = 0;
  let site = null;

  /* ---------- 小工具 ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TZ = 'Asia/Taipei';
  const fmtDate = (iso, opts) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: TZ, ...opts }) : '—');
  const fmtDay = (iso) => fmtDate(iso, { year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' });
  const fmtTime = (iso) => fmtDate(iso, { hour: '2-digit', minute: '2-digit' });
  const dayKey = (d) => d.toLocaleDateString('sv-SE', { timeZone: TZ });
  const isFuture = (iso) => new Date(iso).getTime() > Date.now();
  const money = (n) => `NT$ ${Number(n || 0).toLocaleString('zh-TW')}`;
  const STATUS_TEXT = {
    new: '已收到', in_progress: '處理中', replied: '已回覆', closed: '已結案',
    booked: '已預約', cancelled: '已取消', completed: '已完成', no_show: '未到',
    confirmed: '已報名', waitlist: '候補中', pending: '待處理', paid: '已付款', shipped: '已寄出',
  };
  const TOPIC_TEXT = { health: '健康', testing: '篩檢', relationship: '關係', family: '家庭', legal: '法律', other: '其他' };
  const CATEGORY_TEXT = { testing: '篩檢', peer_group: '互助團體', talk: '講座', other: '其他' };
  const TYPE_TEXT = { announcement: '最新消息', press: '新聞稿', report: '活動報導', column: '健康專欄' };

  function toast(msg, kind = 'ok') {
    let el = $('#toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.setAttribute('role', 'status');
      el.style.cssText = 'z-index:60;max-width:90vw;transition:opacity .3s';
      document.body.appendChild(el);
    }
    el.className = kind === 'err' ? 'toast err' : 'toast';
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = '0'; }, 2600);
  }

  function errMsg(e) {
    const errs = e && e.data && Array.isArray(e.data.errors) ? e.data.errors : [];
    return errs.length ? `${e.message}：${errs.map((x) => x.message).join('、')}` : (e.message || '發生錯誤，請稍後再試');
  }

  function skeleton(n = 3) { return Array.from({ length: n }, () => '<div class="skeleton" aria-hidden="true"></div>').join(''); }
  function empty(msg) { return `<div class="empty">${esc(msg)}</div>`; }

  /* ---------- 設定（字級／主題／對比） ---------- */
  const SETTINGS_KEY = 'fch-settings';
  const defaults = { fontScale: 1, theme: 'system', contrast: false };
  let settings = { ...defaults, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')) };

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

  /* ---------- 購物車 ---------- */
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

  /* ---------- 頁面：首頁 ---------- */
  // 日期拆成「日」與「月」，用於日程排版
  function dayParts(iso) {
    const d = new Date(iso);
    const day = d.toLocaleDateString('en-US', { timeZone: TZ, day: 'numeric' });
    const mon = d.toLocaleDateString('en-US', { timeZone: TZ, month: 'short' }).toUpperCase();
    return { day, mon };
  }

  function scheduleRow(e) {
    const p = dayParts(e.starts_at);
    return `<li>
      <div class="day" aria-hidden="true">${esc(p.day)}<small>${esc(p.mon)}</small></div>
      <div>
        <a href="#/events/${esc(e.id)}">
          <span class="tag">${esc(CATEGORY_TEXT[e.category] || '活動')}</span>
          <div class="ttl">${esc(e.title)}</div>
          <div class="meta">${esc(fmtTime(e.starts_at))}　${esc(e.location || '')}　名額 ${e.rsvp_count || 0} / ${e.capacity || '不限'}</div>
        </a>
      </div>
    </li>`;
  }

  let homeTab = 'notice';
  handlers.click.homeTab = (el) => { homeTab = el.dataset.value; render(); };

  async function viewHome(seq) {
    const home = await api.home();
    if (seq !== renderSeq) return;
    const notices = home.announcements || [];
    const lead = notices[0];
    const clean = (t) => String(t || '').replace(/\[([^\]]+)\]\s*/g, '$1 · ').trim();
    const dateline = new Date().toLocaleDateString('zh-TW', { timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
    const rows = homeTab === 'events'
      ? (home.upcoming_events || []).map((e) => `<li><time>${esc(fmtDay(e.starts_at))}</time><a href="#/events/${esc(e.id)}">${esc(e.title)}</a></li>`).join('')
      : notices.slice(1, 12).map((a) => `<li><a href="#/news/${esc(a.id)}">${esc(clean(a.title))}</a></li>`).join('');
    app.innerHTML = `
      <div class="front">
        <div class="front-main">
          <p class="dateline">${esc(dateline)}</p>
          ${lead ? `<article class="lead"><a href="#/news/${esc(lead.id)}"><h1>${esc(clean(lead.title))}</h1></a><p class="deck">需要篩檢、諮詢或陪伴？從這裡開始。</p></article>` : ''}
          <div class="tabs" role="tablist" aria-label="首頁列表">
            <button class="tab" role="tab" type="button" data-action="homeTab" data-value="notice" aria-selected="${homeTab !== 'events'}">部屋公告</button>
            <button class="tab" role="tab" type="button" data-action="homeTab" data-value="events" aria-selected="${homeTab === 'events'}">近期活動</button>
          </div>
          <ul class="rows">${rows || '<li><span class="muted">目前沒有內容</span></li>'}</ul>
          <p class="more"><a href="${homeTab === 'events' ? '#/events' : '#/news'}">看全部 →</a></p>
          <nav class="services" aria-label="主要服務">
            <a href="#/testing">篩檢預約</a><a href="#/consult">匿名諮詢</a><a href="#/events">活動與團體</a><a href="#/store">義賣小物</a>
          </nav>
        </div>
        <aside class="front-side" aria-label="側欄">
          <section>
            <h2>需要立即協助</h2>
            ${(home.hotlines || []).map((h) => `<div class="line"><div><strong>${esc(h.name)}</strong>${h.note ? `<span class="meta">${esc(h.note)}</span>` : ''}</div><a href="tel:${esc(h.number.replace(/[^0-9+]/g, ''))}">${esc(h.number)}</a></div>`).join('')}
          </section>
          <section>
            <h2>電子報</h2>
            <form class="inline-form" data-form="subscribe">
              <label class="sr-only" for="sub-email">Email</label>
              <input id="sub-email" type="email" name="email" required autocomplete="email" placeholder="輸入 Email">
              <button class="btn" type="submit">訂閱</button>
            </form>
            <p class="fine">每月一封，訂閱後需至信箱確認。</p>
          </section>
        </aside>
      </div>`;
  }

  /* ---------- 頁面：最新消息 ---------- */
  let newsFilter = { type: '', q: '' };
  async function viewNews(seq) {
    const types = [['', '全部'], ['announcement', '最新消息'], ['press', '新聞稿'], ['report', '活動報導']];
    const { items } = await api.posts({ type: newsFilter.type, q: newsFilter.q });
    if (seq !== renderSeq) return;
    app.innerHTML = `
      <div class="view-title"><h1>最新消息</h1></div>
      <form class="stack" data-form="news-search" role="search" style="margin-bottom:8px">
        <label class="sr-only" for="news-q">搜尋</label>
        <input id="news-q" name="q" type="search" placeholder="搜尋標題或內容" value="${esc(newsFilter.q)}">
      </form>
      <div class="chips" role="group" aria-label="分類">
        ${types.map(([v, t]) => `<button class="chip" data-action="newsType" data-value="${v}" aria-pressed="${newsFilter.type === v}">${t}</button>`).join('')}
      </div>
      <div class="card">
        ${items.length ? `<ul class="list">${items.map((p) => `
          <li><a href="#/news/${esc(p.id)}"><span class="tag">${esc(TYPE_TEXT[p.type] || p.type)}</span>
          <div>${esc(p.title)}</div></a></li>`).join('')}</ul>` : empty('沒有符合條件的消息')}
      </div>`;
  }
  handlers.click.newsType = (el) => { newsFilter.type = el.dataset.value; location.hash = '#/news'; render(); };
  handlers.submit['news-search'] = (f) => { newsFilter.q = f.q.value.trim(); render(); };

  async function viewPost(seq, id) {
    const p = await api.post(id);
    if (seq !== renderSeq) return;
    app.innerHTML = `
      <p><a href="#/news">← 回到最新消息</a></p>
      <article class="card">
        <span class="tag">${esc(TYPE_TEXT[p.type] || p.type)}</span>
        <h1>${esc(p.title)}</h1>
        ${p.body ? `<p>${esc(p.body)}</p>` : '<p class="muted">內文尚未提供（示範資料只含標題與原站連結）。</p>'}
        ${p.source_href ? `<p class="muted">原站連結：${esc(p.source_href)}</p>` : ''}
      </article>`;
  }

  /* ---------- 頁面：活動 ---------- */
  let eventCat = '';
  async function viewEvents(seq) {
    const { items } = await api.events({ category: eventCat });
    if (seq !== renderSeq) return;
    const cats = [['', '全部'], ['testing', '篩檢'], ['peer_group', '互助團體'], ['talk', '講座']];
    app.innerHTML = `
      <div class="view-title"><h1>活動行事</h1></div>
      <div class="chips" role="group" aria-label="活動分類">
        ${cats.map(([v, t]) => `<button class="chip" data-action="eventCat" data-value="${v}" aria-pressed="${eventCat === v}">${t}</button>`).join('')}
      </div>
      ${items.length ? `<ol class="schedule" style="margin-top:20px">${items.map(scheduleRow).join('')}</ol>` : empty('這個分類目前沒有活動')}`;
  }
  handlers.click.eventCat = (el) => { eventCat = el.dataset.value; render(); };

  async function viewEvent(seq, id) {
    const e = await api.event(id);
    if (seq !== renderSeq) return;
    const open = isFuture(e.starts_at);
    const full = e.capacity > 0 && (e.rsvp_count || 0) >= e.capacity;
    const ics = `data:text/calendar;charset=utf-8,${encodeURIComponent(toIcs(e))}`;
    app.innerHTML = `
      <p><a href="#/events">← 回到活動行事</a></p>
      <article>
        <p class="kicker">${esc(CATEGORY_TEXT[e.category] || '活動')}</p>
        <h1>${esc(e.title)}</h1>
        <dl class="facts">
          <dt class="muted">時間</dt><dd>${esc(fmtDay(e.starts_at))} ${esc(fmtTime(e.starts_at))}${e.ends_at ? ` – ${esc(fmtTime(e.ends_at))}` : ''}</dd>
          <dt class="muted">地點</dt><dd>${esc(e.location || '另行通知')}</dd>
          <dt class="muted">名額</dt><dd>${e.rsvp_count || 0} / ${e.capacity || '不限'}${full ? '（已額滿，報名將進入候補）' : ''}</dd>
        </dl>
        <p>${esc(e.summary || '')}</p>
        <div class="row" style="margin-top:14px"><a class="btn ghost" href="${ics}" download="event.ics">加入行事曆</a></div>
      </article>
      <section class="section" aria-labelledby="rsvp-h">
        <div class="section-head"><h2 id="rsvp-h">報名</h2></div>
        ${!open ? '<div class="notice warn">活動已開始或結束，無法報名。</div>' : `
        <form class="stack" data-form="rsvp" data-id="${esc(e.id)}">
          <label>暱稱（可用假名）<input name="alias" required maxlength="30" autocomplete="off" placeholder="例如：小綠"></label>
          <label>聯絡方式 <span class="hint">選填，僅用於活動提醒</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
          <div><button class="btn" type="submit">${full ? '加入候補' : '確認報名'}</button></div>
        </form>`}
      </section>`;
  }
  handlers.submit.rsvp = async (f) => {
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const r = await api.rsvp(f.dataset.id, { alias: f.alias.value.trim(), contact: f.contact.value.trim() });
      toast(r.status === 'waitlist' ? '已加入候補名單' : '報名成功');
      render();
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };

  function toIcs(e) {
    const f = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//fengcheng-demo//ZH', 'BEGIN:VEVENT',
      `UID:${e.id}@fengcheng-demo`, `DTSTAMP:${f(new Date().toISOString())}`,
      `DTSTART:${f(e.starts_at)}`, `DTEND:${f(e.ends_at || e.starts_at)}`,
      `SUMMARY:${e.title}`, `LOCATION:${e.location || ''}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }

  /* ---------- 頁面：篩檢預約 ---------- */
  const booking = { locationId: null, date: null, slotId: null };

  async function viewTesting(seq) {
    const { items: locs } = await api.locations();
    if (seq !== renderSeq) return;
    if (!booking.locationId && locs.length) booking.locationId = locs[0].id;
    // 只列出該地點「有可預約時段」的日期，避免使用者點到空白日期
    const { items: allSlots } = await api.slots({ location_id: booking.locationId });
    if (seq !== renderSeq) return;
    const dateKeys = [...new Set(allSlots.map((s) => dayKey(new Date(s.starts_at))))].sort();
    if (!dateKeys.includes(booking.date)) booking.date = dateKeys[0] || null;
    const days = dateKeys.map((k) => new Date(`${k}T12:00:00+08:00`));
    const { items: slots } = booking.date
      ? await api.slots({ location_id: booking.locationId, date: booking.date })
      : { items: [] };
    if (seq !== renderSeq) return;
    const step = booking.slotId ? 3 : (booking.date ? 2 : 1);
    app.innerHTML = `
      <div class="view-title"><h1>篩檢預約</h1><a href="#/testing/lookup">查詢或取消</a></div>
      <p class="progress" aria-label="預約進度">第 ${step} 步，共 3 步</p>
      <div class="notice">預約<strong>不需實名</strong>，完成後會給你一組匿名代碼。請自行保存代碼，它是查詢與取消的唯一憑證。</div>

      <section class="section" aria-labelledby="loc-h">
        <h2 id="loc-h"><span class="no">壹</span>選擇地點</h2>
        <div class="chips" role="group" aria-label="地點">
          ${locs.map((l) => `<button class="chip" data-action="bookLoc" data-id="${esc(l.id)}" aria-pressed="${booking.locationId === l.id}">${esc(l.name)}</button>`).join('')}
        </div>
        <p class="muted">${esc((locs.find((l) => l.id === booking.locationId) || {}).address || '')}</p>
      </section>

      <section class="section" aria-labelledby="date-h">
        <h2 id="date-h"><span class="no">貳</span>選擇日期</h2>
        <div class="chips" role="group" aria-label="日期">
          ${days.map((d) => {
            const k = dayKey(d);
            return `<button class="chip" data-action="bookDate" data-id="${k}" aria-pressed="${booking.date === k}">${esc(d.toLocaleDateString('zh-TW', { timeZone: TZ, month: 'numeric', day: 'numeric', weekday: 'short' }))}</button>`;
          }).join('')}
        </div>
      </section>

      <section class="section" aria-labelledby="slot-h">
        <h2 id="slot-h"><span class="no">參</span>選擇時段</h2>
        ${slots.length ? `<div class="slot-grid">${slots.map((s) => `
          <button class="slot" data-action="bookSlot" data-id="${esc(s.id)}" aria-pressed="${booking.slotId === s.id}" ${s.available <= 0 ? 'disabled' : ''}>
            ${esc(fmtTime(s.starts_at))}<small>${s.available > 0 ? `剩 ${s.available} 位` : '已額滿'}</small></button>`).join('')}</div>`
          : empty('這一天沒有可預約的時段，請換日期或地點')}
      </section>

      ${booking.slotId ? `
      <section class="section" aria-labelledby="form-h">
        <h2 id="form-h"><span class="no">肆</span>確認資料</h2>
        <form class="stack" data-form="book">
          <label>暱稱（選填）<input name="alias" maxlength="30" autocomplete="off" placeholder="可不填"></label>
          <label>聯絡方式 <span class="hint">選填；只有勾選提醒才會使用</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
          <label class="checkbox"><input type="checkbox" name="consent_reminder"><span>我同意在預約前透過上述聯絡方式提醒我（可隨時取消）</span></label>
          <label>備註（選填）<textarea name="note" maxlength="200" placeholder="例如：需要無障礙入口"></textarea></label>
          <div class="notice warn">請勿填寫身分證字號或其他證件資料。</div>
          <button class="btn block" type="submit">確認預約</button>
        </form>
      </section>` : ''}`;
  }
  handlers.click.bookLoc = (el) => { booking.locationId = el.dataset.id; booking.slotId = null; render(); };
  handlers.click.bookDate = (el) => { booking.date = el.dataset.id; booking.slotId = null; render(); };
  handlers.click.bookSlot = (el) => { booking.slotId = el.dataset.id; render(); };
  handlers.submit.book = async (f) => {
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const appt = await api.book({
        slot_id: booking.slotId,
        alias: f.alias.value.trim(),
        contact: f.contact.value.trim(),
        consent_reminder: f.consent_reminder.checked,
        note: f.note.value.trim(),
      });
      booking.slotId = null;
      app.innerHTML = `
        <div class="view-title"><h1>預約完成</h1></div>
        <div>
          <p>請保存以下匿名代碼：</p>
          <div class="code-box" aria-label="預約代碼">${esc(appt.code)}</div>
          <p class="row" style="margin-top:8px"><button class="mini" type="button" data-action="copyText" data-value="${esc(appt.code)}">複製代碼</button></p>
          <p class="muted" style="margin-top:12px">${esc(appt.location ? appt.location.name : '')}　${esc(fmtDay(appt.starts_at))} ${esc(fmtTime(appt.starts_at))}</p>
          <div class="notice ok">代碼不會顯示你的個人資料。可隨時到「查詢或取消」頁面查詢。</div>
          <div class="row" style="margin-top:14px"><a class="btn" href="#/testing/lookup">查詢或取消預約</a><a class="btn ghost" href="#/">回首頁</a></div>
        </div>`;
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };

  let lookupResult = null;
  async function viewLookup(seq) {
    app.innerHTML = `
      <p><a href="#/testing">← 回到篩檢預約</a></p>
      <div class="view-title"><h1>查詢或取消預約</h1></div>
      <form class="card stack" data-form="lookup">
        <label>預約代碼<input name="code" required maxlength="20" autocomplete="off" placeholder="例如 A-XXXXXX" style="text-transform:uppercase"></label>
        <button class="btn block" type="submit">查詢</button>
      </form>
      <div id="lookup-out" style="margin-top:12px">${lookupResult ? renderAppt(lookupResult) : ''}</div>`;
    if (seq !== renderSeq) return;
  }
  function renderAppt(a) {
    return `<div class="card">
      <p><strong>代碼</strong>　<span class="code-box" style="display:inline-block;font-size:1.1rem;padding:4px 10px">${esc(a.code)}</span></p>
      <p><strong>狀態</strong>　<span class="status ${a.status === 'booked' ? 'ok' : 'warn'}">${esc(STATUS_TEXT[a.status] || a.status)}</span></p>
      <p><strong>地點</strong>　${esc(a.location ? a.location.name : '—')}</p>
      <p><strong>時間</strong>　${esc(fmtDay(a.starts_at))} ${esc(fmtTime(a.starts_at))}</p>
      ${a.status === 'booked' ? `<button class="btn danger block" data-action="cancelAppt" data-code="${esc(a.code)}">取消這筆預約</button>` : ''}
    </div>`;
  }
  handlers.submit.lookup = async (f) => {
    try {
      lookupResult = await api.appointment(f.code.value.trim().toUpperCase());
      $('#lookup-out').innerHTML = renderAppt(lookupResult);
    } catch (e) { toast(errMsg(e), 'err'); }
  };
  handlers.click.cancelAppt = async (el) => {
    if (!confirm('確定要取消這筆預約嗎？取消後名額會釋放給其他人。')) return;
    try {
      lookupResult = await api.cancelAppointment(el.dataset.code);
      $('#lookup-out').innerHTML = renderAppt(lookupResult);
      toast('已取消預約');
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 頁面：匿名諮詢 ---------- */
  async function viewConsult(seq) {
    app.innerHTML = `
      <div class="view-title"><h1>匿名諮詢</h1><a href="#/consult/track">用單號查進度</a></div>
      <div class="notice">諮詢不需實名。請不要填寫身分證字號、病歷編號等身分資訊。緊急情況請直接撥打 <strong>1922</strong> 或 <strong>119</strong>。</div>
      <form class="card stack" data-form="consult" style="margin-top:12px">
        <label>主題
          <select name="topic">${Object.entries(TOPIC_TEXT).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        </label>
        <label>想問的內容<textarea name="message" required maxlength="2000" placeholder="盡量描述你的情況與想知道的事"></textarea></label>
        <label>聯絡方式 <span class="hint">選填；不填也可以用單號查詢回覆</span><input name="contact" maxlength="120" placeholder="手機或 Email"></label>
        <button class="btn block" type="submit">送出諮詢</button>
      </form>
      <div id="consult-out"></div>`;
    if (seq !== renderSeq) return;
  }
  handlers.submit.consult = async (f) => {
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const r = await api.consult({ topic: f.topic.value, message: f.message.value.trim(), contact: f.contact.value.trim() });
      f.hidden = true;
      $('#consult-out').innerHTML = `<div class="card" style="margin-top:12px">
        <h2>已收到你的諮詢</h2>
        <p>請保存單號：</p>
        <div class="code-box">${esc(r.ticket)}</div>
        <p class="row" style="margin-top:8px"><button class="mini" type="button" data-action="copyText" data-value="${esc(r.ticket)}">複製單號</button></p>
        <p class="muted" style="margin-top:10px">之後可在「用單號查進度」頁面查看回覆。</p>
        <a class="btn ghost" href="#/consult/track">前往查進度</a></div>`;
    } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
  };

  async function viewTrack(seq) {
    app.innerHTML = `
      <p><a href="#/consult">← 回到匿名諮詢</a></p>
      <div class="view-title"><h1>用單號查進度</h1></div>
      <form class="card stack" data-form="track">
        <label>諮詢單號<input name="ticket" required maxlength="20" autocomplete="off" placeholder="例如 C-XXXXXX"></label>
        <button class="btn block" type="submit">查詢</button>
      </form>
      <div id="track-out" style="margin-top:12px"></div>`;
    if (seq !== renderSeq) return;
  }
  handlers.submit.track = async (f) => {
    try {
      const c = await api.consultation(f.ticket.value.trim().toUpperCase());
      $('#track-out').innerHTML = `<div class="card">
        <p><strong>狀態</strong>　<span class="status">${esc(STATUS_TEXT[c.status] || c.status)}</span></p>
        <p><strong>主題</strong>　${esc(TOPIC_TEXT[c.topic] || c.topic)}</p>
        <h3>回覆</h3>
        ${c.replies.length ? c.replies.map((r) => `<div class="notice" style="margin-bottom:8px">${esc(r.body)}<div class="meta">${esc(fmtDate(r.at))}</div></div>`).join('') : '<p class="muted">尚未回覆，我們會盡快處理。</p>'}
      </div>`;
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  handlers.submit.subscribe = async (f) => {
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const r = await api.subscribe(f.email.value.trim());
      toast(r.status === 'confirmed' ? '已訂閱，謝謝你' : '請至信箱點擊確認連結');
      f.reset();
    } catch (e) { toast(errMsg(e), 'err'); }
    btn.disabled = false;
  };

  /* 同一款商品（group）的各尺寸合併成一列；沒有尺寸的商品維持原本的加入按鈕 */
  function renderProductRows(items, c) {
    const groups = [];
    const byKey = {};
    for (const p of items) {
      const key = p.group || p.id;
      if (!byKey[key]) { byKey[key] = { name: p.group_name || p.name, description: p.description, price: p.price, variants: [] }; groups.push(byKey[key]); }
      byKey[key].variants.push(p);
    }
    return groups.map((g) => {
      const inCartOf = (id) => (c.find((x) => x.product_id === id) || {}).qty || 0;
      if (g.variants.length === 1 && !g.variants[0].size) {
        const p = g.variants[0];
        const inCart = inCartOf(p.id);
        return `<li class="prod">
          <div>
            <h3>${esc(p.name)}</h3>
            <p class="muted">${esc(p.description || '')}</p>
          </div>
          <div class="prod-buy">
            <span class="price">${money(p.price)}</span>
            ${p.stock > 0
              ? `<button class="btn small" data-action="addCart" data-id="${esc(p.id)}" data-max="${p.stock}">加入購物車${inCart ? `（${inCart}）` : ''}</button>`
              : '<span class="status warn">已售完</span>'}
          </div>
        </li>`;
      }
      return `<li class="prod prod-sized">
        <div>
          <h3>${esc(g.name)}</h3>
          <p class="muted">${esc(g.description || '')}</p>
        </div>
        <div class="prod-buy"><span class="price">${money(g.price)}</span></div>
        <div class="sizes" role="group" aria-label="${esc(g.name)} 尺寸">
          ${g.variants.map((v) => {
            const inCart = inCartOf(v.id);
            return `<button class="slot" type="button" data-action="addCart" data-id="${esc(v.id)}" data-max="${v.stock}" ${v.stock > 0 ? '' : 'disabled'}>
              ${esc(v.size)}<small>${v.stock > 0 ? `剩 ${v.stock}` : '已售完'}${inCart ? ` · 已選 ${inCart}` : ''}</small></button>`;
          }).join('')}
        </div>
      </li>`;
    }).join('');
  }

  /* ---------- 頁面：義賣商店 ---------- */
  async function viewStore(seq) {
    const { items } = await api.products();
    if (seq !== renderSeq) return;
    const c = cart.get();
    app.innerHTML = `
      <div class="view-title"><h1>義賣小物</h1></div>
      <p class="muted">義賣所得將用於社群服務，感謝你的支持。以下為示範商品，品項與價格取自單位表單；示範版本不會收款或寄出商品。</p>
      <ul class="prod-list">
        ${renderProductRows(items, c)}
      </ul>`;
    renderCartBar();
  }
  handlers.click.addCart = (el) => {
    const id = el.dataset.id;
    const max = Number(el.dataset.max);
    const items = cart.get();
    const line = items.find((x) => x.product_id === id);
    if (line) { if (line.qty >= Math.min(10, max)) return toast('已達可購買上限', 'err'); line.qty += 1; }
    else items.push({ product_id: id, qty: 1 });
    cart.set(items);
    toast('已加入購物車');
    render();
  };

  function renderCartBar() {
    let bar = $('#cart-bar');
    const items = cart.get();
    const count = items.reduce((a, b) => a + b.qty, 0);
    document.body.classList.toggle('has-cart', count > 0);
    if (!count) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'cart-bar'; bar.className = 'cart-bar'; document.body.appendChild(bar); }
    bar.innerHTML = `<span>購物車 ${count} 件</span><button class="btn" data-action="openCart">結帳</button>`;
  }

  handlers.click.openCart = () => {
    const items = cart.get();
    if (!items.length) return;
    const dialog = document.createElement('div');
    dialog.className = 'dialog-backdrop';
    dialog.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="cart-h">
      <div class="row" style="justify-content:space-between"><h2 id="cart-h">購物車</h2><button class="btn ghost" data-close>關閉</button></div>
      <ul class="list" id="cart-lines"></ul>
<form class="stack" data-form="order" style="margin-top:12px">
        <label>稱謂<input name="name" required maxlength="40" autocomplete="name" placeholder="例如：小綠"></label>
        <label>手機號碼<input name="contact" required maxlength="20" inputmode="tel" autocomplete="tel" placeholder="09xx-xxx-xxx"></label>
        <fieldset class="field">
          <legend>取貨方式</legend>
          <label class="radio"><input type="radio" name="pickup" value="pickup" checked> 現場取貨</label>
          <label class="radio"><input type="radio" name="pickup" value="delivery"> 郵寄或超商店到店</label>
        </fieldset>
        <label>寄送地址或超商門市 <span class="hint">郵寄或超商取貨必填</span><input name="address" maxlength="200" autocomplete="street-address" placeholder="地址或門市名稱"></label>
        <fieldset class="field">
          <legend>付款方式</legend>
          <label class="radio"><input type="radio" name="payment" value="cash" checked> 現金</label>
          <label class="radio"><input type="radio" name="payment" value="online"> 線上支付 <span class="hint">（示範版不會扣款）</span></label>
          <label class="radio"><input type="radio" name="payment" value="transfer"> 轉帳 <span class="hint">（示範版不顯示帳號）</span></label>
        </fieldset>
        <label>轉帳後五碼 <span class="hint">選擇轉帳時請填寫帳號後五碼</span><input name="transfer_last5" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" placeholder="12345"></label>
        <label>備註 <span class="hint">例如希望取貨時間、其他需求</span><textarea name="note" maxlength="300"></textarea></label>
        <p class="notice warn">示範版本不會收款，也不會寄出商品。正式上線時，付款與取貨資訊由單位公告提供。</p>
        <button class="btn block" type="submit">送出訂單</button>
      </form></div>`;
    document.body.appendChild(dialog);
    const ul = dialog.querySelector('#cart-lines');
    api.products().then(({ items: products }) => {
      const byId = Object.fromEntries(products.map((p) => [p.id, p]));
      let total = 0;
      ul.innerHTML = items.map((l) => {
        const p = byId[l.product_id] || { name: l.product_id, price: 0 };
        total += p.price * l.qty;
        return `<li><div class="row" style="justify-content:space-between;padding:8px 0"><span>${esc(p.name)} × ${l.qty}</span><strong>${money(p.price * l.qty)}</strong></div></li>`;
      }).join('') + `<li><div class="row" style="justify-content:flex-end;padding:8px 0"><strong>合計 ${money(total)}</strong></div></li>`;
    });
    dialog.addEventListener('click', (e) => { if (e.target === dialog || e.target.dataset.close !== undefined) dialog.remove(); });
    dialog._submit = async (f) => {
      const btn = f.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const r = await api.order({ items: cart.get(), name: f.name.value.trim(), contact: f.contact.value.trim(), pickup: f.pickup.value, address: f.address.value.trim(), payment: f.payment.value, transfer_last5: f.transfer_last5.value.trim(), note: f.note.value.trim() });
        cart.set([]);
        dialog.remove();
        toast(`訂單已送出：${r.order_no}`);
        render();
      } catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
    };
    dialog.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); dialog._submit(e.target); });
  };

  /* ---------- 頁面：互助團體 ---------- */
  async function viewGroups(seq) {
    const { items } = await api.groups();
    if (seq !== renderSeq) return;
    app.innerHTML = `
      <div class="view-title"><h1>互助團體</h1></div>
      <p class="muted">團體由經過培訓的志工帶領。報名後我們會透過你留下的方式與你聯絡。</p>
      ${items.map((g) => `
        <article class="group">
          <h2>${esc(g.name)}</h2>
          <p class="meta">${esc(g.schedule || '')}　${esc(g.format || '')}　已報名 ${g.signup_count || 0} / ${g.capacity || '不限'}</p>
          <p>${esc(g.description || '')}</p>
          <details class="signup-toggle">
            <summary>報名這個團體</summary>
            <form class="stack" data-form="signup" data-id="${esc(g.id)}">
              <label>暱稱<input name="alias" required maxlength="30" autocomplete="off"></label>
              <label>聯絡方式 <span class="hint">選填</span><input name="contact" maxlength="120"></label>
              <div><button class="btn" type="submit">送出報名</button></div>
            </form>
          </details>
        </article>`).join('') || empty('目前沒有團體')}
`;
  }
  handlers.submit.signup = async (f) => {
    try {
      const r = await api.signup(f.dataset.id, { alias: f.alias.value.trim(), contact: f.contact.value.trim() });
      toast(r.status === 'waitlist' ? '已加入候補' : '已送出報名，我們會與你聯絡');
      f.reset();
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  /* ---------- 頁面：外展地點 ---------- */
  async function viewOutreach(seq) {
    const months = ['2026-12', '2026-11', '2026-09'];
    const month = (location.hash.split('?')[1] || '').replace('m=', '') || months[0];
    const { items } = await api.outreach(month);
    if (seq !== renderSeq) return;
    app.innerHTML = `
      <div class="view-title"><h1>外展與篩檢地點</h1></div>
      <div class="notice warn">以下為<strong>示範資料</strong>，並非真實場次。實際時程請以官方公告為準。</div>
      <div class="chips" role="group" aria-label="月份" style="margin-top:12px">
        ${months.map((m) => `<button class="chip" data-action="outreachMonth" data-value="${m}" aria-pressed="${m === month}">${m.replace('-', ' 年 ')} 月</button>`).join('')}
      </div>
      <div>${items.length ? `<ul class="list">${items.map((o) => `
        <li><div><span class="tag">${esc(o.region)}</span><strong>${esc(o.location)}</strong></div>
        <div class="meta">${esc((o.dates || []).join('、'))} ${o.note ? `· ${esc(o.note)}` : ''}</div></li>`).join('')}</ul>` : empty('這個月份沒有示範場次')}</div>`;
  }
  handlers.click.outreachMonth = (el) => { location.hash = `#/outreach?m=${el.dataset.value}`; };

  /* ---------- 頁面：衛教資源 ---------- */
  let resQ = '';
  async function viewResources(seq) {
    const { items } = await api.resources({ q: resQ });
    if (seq !== renderSeq) return;
    const tags = [...new Set(items.flatMap((r) => r.tags || []))];
    app.innerHTML = `
      <div class="view-title"><h1>健康資源</h1></div>
      <form class="stack" data-form="res-search" role="search">
        <label class="sr-only" for="res-q">搜尋資源</label>
        <input id="res-q" type="search" name="q" value="${esc(resQ)}" placeholder="搜尋主題，例如：篩檢、家庭">
      </form>
      <p class="muted" style="margin:10px 0 0">${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</p>
      <div style="margin-top:12px">${items.length ? items.map((r) => `
        <a class="card-link res-row" href="#/resources/${esc(r.id)}">
          <h2>${esc(r.title)}</h2>
          <p class="muted">${esc(r.summary || '')}</p>
          <div class="meta">約 ${r.reading_minutes} 分鐘閱讀</div>
        </a>`).join('') : empty('找不到符合的資源')}</div>`;
  }
  handlers.submit['res-search'] = (f) => { resQ = f.q.value.trim(); render(); };

  async function viewResource(seq, id) {
    const r = await api.resource(id);
    if (seq !== renderSeq) return;
    app.innerHTML = `<p><a href="#/resources">← 回到健康資源</a></p>
      <article><h1>${esc(r.title)}</h1>
      <p class="muted">約 ${r.reading_minutes} 分鐘閱讀</p>
      <p>${esc(r.body || r.summary || '')}</p>
      <div class="notice">本內容為一般性資訊，不能取代醫師診療。</div></article>`;
  }

  /* ---------- 頁面：友善連結 ---------- */
  async function viewLinks(seq) {
    const { items } = await api.links();
    if (seq !== renderSeq) return;
    app.innerHTML = `
      <div class="view-title"><h1>友善連結</h1></div>
      <div>
        <ul class="list">${items.map((l) => `<li>${l.href
          ? `<a href="${esc(l.href)}" target="_blank" rel="noopener noreferrer">${esc(l.name)}</a>`
          : `<div class="plain-row">${esc(l.name)}</div>`}</li>`).join('')}</ul>
      </div>`;
  }

  /* ---------- 頁面：更多 ---------- */
  function viewMore() {
    const items = [
      ['#/news', '最新消息', '公告、新聞稿與活動報導'],
      ['#/resources', '健康資源', '衛教卡片與專欄，可搜尋'],
      ['#/groups', '互助團體', '團體介紹與報名'],
      ['#/outreach', '外展地點', '依月份查看外展時程'],
      ['#/store', '義賣小物', '線上選購，現場或郵寄取貨'],
      ['#/links', '友善連結', '夥伴單位'],
      ['#/help', '問與答', '依關鍵字回答，不是真人'],
      ['#/contact', '聯絡我們', '留下訊息，我們會回覆'],
      ['#/settings', '閱讀設定', '字級、外觀與高對比'],
      ['#/about', '關於本站', '隱私承諾、來源與版權'],
    ];
    app.innerHTML = `
      <div class="view-title"><h1>更多</h1></div>
      <ul class="action-list">
        ${items.map(([href, t, s]) => `<li><a href="${href}"><span class="t">${t}</span><span class="s">${s}</span></a></li>`).join('')}
      </ul>`;
  }

  /* ---------- 頁面：聯絡 ---------- */
  async function viewContact(seq) {
    app.innerHTML = `
      <p><a href="#/more">← 回到更多</a></p>
      <div class="view-title"><h1>聯絡我們</h1></div>
      <form class="card stack" data-form="contact">
        <label>稱呼 <span class="hint">選填</span><input name="name" maxlength="50"></label>
        <label>Email <span class="hint">選填，若希望我們回覆</span><input type="email" name="email" maxlength="120"></label>
        <label>訊息<textarea name="message" required maxlength="2000"></textarea></label>
        <button class="btn block" type="submit">送出</button>
      </form>`;
    if (seq !== renderSeq) return;
  }
  handlers.submit.contact = async (f) => {
    try {
      await api.contact({ name: f.name.value.trim(), email: f.email.value.trim(), message: f.message.value.trim() });
      f.reset();
      toast('已收到您的訊息，謝謝你');
    } catch (e) { toast(errMsg(e), 'err'); }
  };

  function viewSettings() {
    const seg = (key, options) => `<div class="seg" role="group" aria-label="${esc(key)}">${options.map(([v, t]) =>
      `<button data-action="setting" data-key="${key}" data-value="${v}" aria-pressed="${String(settings[key]) === String(v)}">${t}</button>`).join('')}</div>`;
    app.innerHTML = `
      <div class="view-title"><h1>閱讀設定</h1></div>
      <div class="card">
        <div class="settings-row"><div><strong>字級</strong><div class="muted">讓文字更容易閱讀</div></div>
          ${seg('fontScale', [[0.9, '小'], [1, '標準'], [1.15, '大'], [1.3, '特大']])}</div>
        <div class="settings-row"><div><strong>外觀</strong><div class="muted">預設跟隨系統</div></div>
          ${seg('theme', [['system', '系統'], ['light', '淺色'], ['dark', '深色']])}</div>
        <div class="settings-row"><div><strong>高對比</strong><div class="muted">加強文字與框線</div></div>
          ${seg('contrast', [[false, '關'], [true, '開']])}</div>
      </div>
      <div class="card" style="margin-top:12px">
        <h2>資料來源</h2>
        <p class="muted">${api.mode === 'mock' ? 'Maeve 示範資料層（純展示，寫入內容只保存在這台裝置）。' : '已連線到後端 API。'}</p>
        ${api.mode === 'mock' ? '<button class="btn ghost" data-action="resetDemo">重設示範資料</button>' : ''}
      </div>`;
  }
  handlers.click.setting = (el) => {
    const { key, value } = el.dataset;
    settings[key] = key === 'fontScale' ? Number(value) : key === 'contrast' ? value === 'true' : value;
    saveSettings();
    render();
  };
  handlers.click.resetDemo = async () => {
    if (!confirm('確定要清除這台裝置上的示範寫入資料嗎？')) return;
    await api.reset();
    toast('已重設示範資料');
    render();
  };

  function viewAbout() {
    const footer = (site && site.footer) || {};
    app.innerHTML = `
      <div class="view-title"><h1>關於本站</h1></div>
      <div class="card">
        <p><strong>這是一個改版示範</strong>，不是官方網站。</p>
        <p>內容來源為原站首頁快照（擷取日期 ${esc((site && site.demo_captured_at) || '—')}）。新功能與活動、地點、商品等資料皆為虛構示範，不代表真實服務。</p>
        <p>原站：<a href="${esc((site && site.demo_source) || 'https://www.gisneyland.org/')}" target="_blank" rel="noopener noreferrer">${esc((site && site.demo_source) || 'https://www.gisneyland.org/')}</a></p>
        <p class="muted">${esc(footer.copyright_line || '')}</p>
      </div>
      <div class="card" style="margin-top:12px">
        <h2>隱私承諾（示範設計）</h2>
        <ul>
          <li>預約、諮詢、報名皆可使用暱稱或代碼，不需實名。</li>
          <li>聯絡方式為選填，只用於你同意的提醒或回覆。</li>
          <li>不會在公開頁面顯示你的聯絡方式或預約內容。</li>
          <li>提供「快速離開」按鈕，一鍵離開本站。</li>
        </ul>
      </div>`;
  }

  /* ---------- 路由 ---------- */
  /* ---------- 全站搜尋（瀏覽器內建索引，不送出查詢） ---------- */
  let searchIndex = null;
  async function buildSearchIndex() {
    if (searchIndex) return searchIndex;
    const [posts, events, products, resources] = await Promise.all([
      api.posts({}), api.events({}), api.products(), api.resources({}),
    ]);
    searchIndex = [
      ...(posts.items || []).map((p) => ({ t: p.title, h: `#/news/${p.id}`, k: '快訊' })),
      ...(events.items || []).map((e) => ({ t: e.title, h: `#/events/${e.id}`, k: '活動' })),
      ...(products.items || []).map((p) => ({ t: p.name, h: '#/store', k: '義賣' })),
      ...(resources.items || []).map((r) => ({ t: r.title || r.name, h: `#/resources/${r.id}`, k: '專欄' })),
    ];
    return searchIndex;
  }

  handlers.click.openSearch = () => {
    const wrap = document.createElement('div');
    wrap.className = 'dialog-backdrop';
    wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="search-h">
      <div class="row" style="justify-content:space-between"><h2 id="search-h">搜尋</h2><button class="btn ghost small" data-close type="button">關閉</button></div>
      <label class="sr-only" for="search-q">搜尋關鍵字</label>
      <input id="search-q" type="search" data-input="search" placeholder="輸入關鍵字，例如：篩檢、講座、義賣" autocomplete="off">
      <ul class="list" id="search-results" style="margin-top:12px"></ul>
      <p class="fine muted">搜尋在你的瀏覽器內完成，不會送出你輸入的文字。按 Esc 關閉。</p>
    </div>`;
    document.body.appendChild(wrap);
    wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.dataset.close !== undefined) wrap.remove(); });
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') wrap.remove(); });
    wrap.querySelector('#search-q').focus();
  };

  handlers.input.search = async (el) => {
    const out = el.closest('.sheet').querySelector('#search-results');
    const q = el.value.trim().toLowerCase();
    if (!q) { out.innerHTML = ''; return; }
    const idx = await buildSearchIndex();
    const hits = idx.filter((x) => String(x.t || '').toLowerCase().includes(q)).slice(0, 20);
    out.innerHTML = hits.length
      ? hits.map((x) => `<li><a href="${esc(x.h)}" data-close-search><span class="tag">${esc(x.k)}</span> ${esc(x.t)}</a></li>`).join('')
      : '<li><span class="muted">找不到相符的內容，可以換個關鍵字試試。</span></li>';
  };

  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '');
    if (e.key === '/' && !typing && !document.querySelector('.dialog-backdrop')) {
      e.preventDefault();
      handlers.click.openSearch();
    }
  });
  document.addEventListener('click', (e) => {
    if (e.target.dataset && e.target.dataset.closeSearch !== undefined) {
      const bd = e.target.closest('.dialog-backdrop');
      if (bd) bd.remove();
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

  /* ---------- 問與答小幫手（關鍵字比對，非語言模型，不保存對話） ---------- */
  const FAQ = [
    { q: ['篩檢', '預約', '怎麼'], a: '到「篩檢」頁選擇地點與日期，選好時段後會取得一組匿名預約代碼。請抄下代碼，之後可在「查詢預約」輸入。', link: '#/testing', label: '前往篩檢預約' },
    { q: ['取消', '改期'], a: '在「查詢預約」輸入預約代碼即可取消。若需要改期，請先取消，再重新預約。', link: '#/testing/lookup', label: '查詢預約' },
    { q: ['匿名', '實名', '身分證', '個資', '隱私'], a: '本站不要求身分證字號，公開頁面也不顯示你的聯絡方式。預約代碼與諮詢單號都是系統隨機產生。', link: '#/about', label: '隱私權保護' },
    { q: ['諮詢', '回覆', '追蹤', '單號'], a: '到「匿名諮詢」送出問題後會取得單號，之後可在「追蹤諮詢」輸入單號查看回覆。', link: '#/consult', label: '匿名諮詢' },
    { q: ['活動', '報名', '候補', '講座'], a: '活動頁可直接報名。名額已滿時會進入候補名單，有空位時會通知你。', link: '#/events', label: '活動行事' },
    { q: ['義賣', '購買', '取貨', '運費', '小物'], a: '義賣小物可線上選購，選擇現場自取或郵寄。郵寄運費另計。', link: '#/store', label: '友善店家' },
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
      const score = item.q.filter((k) => t.includes(k)).length;
      if (score > bestScore) { best = item; bestScore = score; }
    }
    if (best) return { a: best.a, link: best.link, label: best.label };
    return { a: '我找不到相符的答案。你可以換個說法，或到「聯絡我們」留下問題，由工作人員回覆。這個小幫手不是真人，也不提供醫療判斷。' };
  }

  let helpResult = null;
  function viewHelp() {
    const r = helpResult;
    app.innerHTML = `
      <div class="view-title"><h1>問與答</h1></div>
      <p class="muted">這是依關鍵字回答的小幫手，不是真人，也不是語言模型。問題與回答都只在你的瀏覽器內處理，不會傳送或保存。</p>
      <form class="stack" data-form="help" style="margin:18px 0">
        <label>你想問什麼？<input name="q" maxlength="200" placeholder="例如：怎麼取消預約？" autocomplete="off"></label>
        <div><button class="btn" type="submit">詢問</button></div>
      </form>
      <div id="help-answer" aria-live="polite">${r ? `
        <div class="notice ${r.crisis ? 'err' : ''}">${esc(r.a)}</div>
        ${r.link ? `<p><a class="btn ghost" href="${esc(r.link)}">${esc(r.label)}</a></p>` : ''}` : ''}
      </div>
      <section class="section" style="margin-top:24px">
        <div class="section-head"><h2>常見問題</h2></div>
        <ul class="list">${FAQ.map((f) => `<li><a href="${esc(f.link)}">${esc(f.q[0])}：${esc(f.a)}</a></li>`).join('')}</ul>
      </section>`;
  }
  handlers.submit.help = (f) => {
    helpResult = answerHelp(f.q.value);
    viewHelp();
  };

  /* ---------- 聊天小幫手（每頁右下角；依關鍵字回答，不送出、不保存） ---------- */
  function mountChat() {
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'chat-fab';
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', 'chat-panel');
    fab.textContent = '問答';
    const panel = document.createElement('section');
    panel.id = 'chat-panel';
    panel.className = 'chat-panel';
    panel.hidden = true;
    panel.setAttribute('aria-label', '聊天小幫手');
    panel.innerHTML = `
      <header class="chat-head"><strong>小幫手</strong><span class="meta">不是真人，不保存對話</span><button type="button" class="chat-close" aria-label="關閉">關閉</button></header>
      <div class="chat-log" aria-live="polite"><p class="chat-msg bot">你好，我可以回答篩檢、諮詢、活動與義賣的常見問題。問題只在你的瀏覽器內處理。</p></div>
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
      bot.className = 'chat-msg bot' + (r.crisis ? ' crisis' : '');
      bot.innerHTML = `${esc(r.a)}${r.link ? `<br><a href="${esc(r.link)}">${esc(r.label)}</a>` : ''}`;
      log.append(me, bot);
      log.scrollTop = log.scrollHeight;
      input.value = '';
    });
  }
  mountChat();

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
    [/^\/more$/, (seq) => viewMore(seq), 'more'],
    [/^\/help$/, () => viewHelp(), 'more'],
    [/^\/contact$/, viewContact, 'more'],
    [/^\/settings$/, (seq) => viewSettings(seq), 'more'],
    [/^\/about$/, (seq) => viewAbout(seq), 'more'],
  ];

  function currentPath() {
    const raw = (location.hash || '#/').replace(/^#/, '');
    return raw.split('?')[0] || '/';
  }

  function setActiveTab(section) {
    document.querySelectorAll('.tabbar a').forEach((a) => {
      if (a.dataset.section === section) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  async function render() {
    const seq = ++renderSeq;
    const path = currentPath();
    const route = ROUTES.find(([re]) => re.test(path));
    if (!route) {
      app.innerHTML = `<div class="empty">找不到這個頁面。<br><a href="#/">回首頁</a></div>`;
      setActiveTab('home');
      return;
    }
    setActiveTab(route[2]);
    app.innerHTML = skeleton(4);
    const params = path.match(route[0]).slice(1);
    try {
      await route[1](seq, ...params);
    } catch (e) {
      if (seq !== renderSeq) return;
      app.innerHTML = `<div class="notice err">載入失敗：${esc(e.message || '請稍後再試')}</div>`;
    }
    if (seq === renderSeq) window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }

  /* ---------- 啟動 ---------- */
  async function boot() {
    const mode = cfg.apiMode === 'remote' ? 'remote' : 'mock';
    api = mode === 'remote' ? createRemoteClient(cfg.apiBase) : await createMaeveMock();
    try { site = await api.site(); } catch (e) { site = {}; }
    // 頁首使用中性的示範名稱，不直接沿用原單位的官方名稱與標誌
    const name = cfg.siteName || '風城部屋（改版示範）';
    $('#brand-name').textContent = name;
    $('#demo-badge').hidden = mode !== 'mock';
    document.title = name;
    window.addEventListener('hashchange', render);
    renderCartBar();
    render();
  }

  boot().catch((e) => {
    app.innerHTML = `<div class="notice err">無法啟動：${esc(e.message)}<br>請確認 data/demo 與 js/config.js 設定。</div>`;
  });
})();
