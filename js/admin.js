/* 部屋工作台（後台）。
 * 三種身分看到不同的頁面：管理者、員工、外展志工。
 *  - 出勤、日誌、任務、篩檢、試劑、外展、報表、小幫手：js/office-store.js（示範，存在這台裝置）
 *  - 諮詢、預約、訂單、文章、商品、稽核：與前台共用 api.js／maeve-mock.js
 * 示範模式沒有真正的登入，用「目前身分」切換；正式版必須由後端驗證身分與權限（server/src/middleware.js）。 */
(function () {
  'use strict';

  const cfg = window.APP_CONFIG || {};
  const mode = cfg.apiMode === 'remote' ? 'remote' : 'mock';
  const O = window.FCH_OFFICE;
  const CHAT = window.FCH_CHAT;
  const ME_KEY = 'fch-office-me';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tz = { timeZone: 'Asia/Taipei' };
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { ...tz, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
  const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString('zh-TW', { ...tz, hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
  const fmtDate = (key) => { if (!key) return '—'; const d = new Date(`${key}T00:00:00`); return `${d.getMonth() + 1}/${d.getDate()}（${'日一二三四五六'[d.getDay()]}）`; };
  const today = () => O.dayKey(new Date());
  const TEXT = {
    new: '新進', in_progress: '處理中', replied: '已回覆', closed: '已結案',
    booked: '已預約', cancelled: '已取消', completed: '已完成', no_show: '未到',
    pending: '待處理', paid: '已付款', shipped: '已寄出', published: '已發布', draft: '草稿', archived: '封存',
  };

  let api = null;
  // 權杖只放在記憶體中（Firebase 會自己保存登入狀態），不寫入 sessionStorage
  let token = '';
  let serverRole = ''; // 連線模式：伺服器回傳的角色 admin / editor / counselor
  let account = ''; // 目前登入的 Email 或手機（只顯示在畫面上）
  let meId = sessionStorage.getItem(ME_KEY) || 'u-mgr';
  const me = () => O.byId('staff', meId) || O.load().staff[0];
  const role = () => me().role;
  const nameOf = (id) => (O.byId('staff', id) || {}).name || '—';

  /* ---------- 頁面與權限 ---------- */
  const M = ['manager'], MS = ['manager', 'staff'], ALL = ['manager', 'staff', 'volunteer'];
  const PAGES = [
    ['我的工作', [
      ['today', '今天', ALL],
      ['clock', '打卡與日誌', ALL],
      ['mine', '我的任務', ALL],
    ]],
    ['服務', [
      ['screen', '篩檢登錄', MS],
      ['kits', '試劑庫存', MS],
      ['outreach', '外展與班表', ALL],
      ['consultations', '匿名諮詢', MS],
      ['appointments', '篩檢預約', MS],
    ]],
    ['管理', [
      ['tasks', '任務指派與審核', M],
      ['attendance', '全員出勤', M],
      ['reports', '衛福部報表', M],
      ['chatbot', '小幫手', M],
    ]],
    ['網站內容', [
      ['posts', '文章', M],
      ['orders', '義賣訂單', M],
      ['products', '商品庫存', M],
      ['audit', '稽核紀錄', M],
    ]],
    ['系統', [
      ['people', '人員與權限', M],
    ]],
  ];
  // 連線模式：依伺服器角色決定可以看的頁面（與後端的 ADMIN_COLLECTIONS 一致）
  const REMOTE_PAGES = {
    admin: ['consultations', 'appointments', 'posts', 'orders', 'products', 'audit', 'people'],
    editor: ['posts', 'orders', 'products'],
    counselor: ['consultations', 'appointments'],
  };
  const REMOTE_HOME = { admin: 'consultations', editor: 'posts', counselor: 'consultations' };
  const pageList = () => PAGES.flatMap(([, ps]) => ps);
  const allowedPage = (k) => (mode === 'remote' ? (REMOTE_PAGES[serverRole] || []).includes(k) : Boolean(pageList().find(([key]) => key === k)?.[2].includes(role())));
  const canSee = (k) => allowedPage(k);
  const pageTitle = (k) => (pageList().find(([key]) => key === k) || [, ''])[1];
  const homePage = () => (mode === 'remote' ? REMOTE_HOME[serverRole] || 'consultations' : 'today');
  const currentPage = () => {
    const k = (location.hash.match(/^#\/([a-z]+)/) || [])[1] || homePage();
    return canSee(k) ? k : homePage();
  };

  function toast(msg, err) {
    document.querySelectorAll('.office-toast').forEach((x) => x.remove());
    const t = document.createElement('div');
    t.className = `office-toast${err ? ' is-err' : ''}`;
    t.setAttribute('role', err ? 'alert' : 'status');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }
  const errMsg = (e) => (e && e.message) || '操作失敗';

  /* ---------- 外框 ---------- */
  const SERVER_ROLE_LABEL = { admin: '管理員', editor: '內容編輯', counselor: '諮詢人員' };
  function renderShell() {
    if (mode === 'remote') {
      $('#office-who').innerHTML = `
        <p class="who-remote"><strong>${esc(account || '已登入')}</strong><span class="hint">權限：${esc(SERVER_ROLE_LABEL[serverRole] || '—')}</span></p>
        <button class="btn ghost small" type="button" data-act="logout">登出</button>`;
    } else {
      const people = O.load().staff;
      $('#office-who').innerHTML = `
      <label for="who-select">目前身分<span class="hint">示範用，正式版由登入決定</span></label>
      <select id="who-select" data-change="who">${people.map((p) => `<option value="${esc(p.id)}"${p.id === meId ? ' selected' : ''}>${esc(p.name)}，${esc(p.title)}${p.title === O.ROLES[p.role].label ? '' : `（${esc(O.ROLES[p.role].label)}）`}</option>`).join('')}</select>`;
    }
    const page = currentPage();
    const badge = badges();
    $('#office-nav').innerHTML = PAGES.map(([group, ps]) => {
      const mine = ps.filter(([k]) => allowedPage(k));
      if (!mine.length) return '';
      return `<p class="office-nav-h">${esc(group)}</p><ul>${mine.map(([k, t]) => `<li><a href="#/${k}"${k === page ? ' aria-current="page"' : ''}>${esc(t)}${badge[k] ? `<span class="office-count">${badge[k]}</span>` : ''}</a></li>`).join('')}</ul>`;
    }).join('');
    $('#office-crumb').textContent = `${pageTitle(page)}`;
    $('#mode-badge').textContent = mode === 'mock' ? '示範模式' : '連線模式';
    tickClock();
  }
  function badges() {
    const d = O.load();
    const b = {};
    const mineOpen = d.tasks.filter((t) => t.assignee_id === meId && t.stage === 'assigned').length;
    if (mineOpen) b.mine = mineOpen;
    if (role() === 'manager') {
      const rev = d.tasks.filter((t) => t.stage === 'review').length;
      if (rev) b.tasks = rev;
    }
    if (role() !== 'volunteer') {
      const ref = d.screenings.filter((s) => s.referral === 'pending').length;
      if (ref) b.screen = ref;
      const alerts = O.stockByKit().filter((k) => k.low || k.expiring.length).length;
      if (alerts) b.kits = alerts;
    }
    const unreported = pastShiftsToReport().length;
    if (unreported) b.outreach = unreported;
    return b;
  }
  function tickClock() {
    const open = O.openShift(meId);
    $('#office-clock').innerHTML = open
      ? `<span class="dot is-on" aria-hidden="true"></span>${esc(me().name)} 上班中，${fmtTime(open.in_at)} 起`
      : `<span class="dot" aria-hidden="true"></span>${esc(me().name)} 尚未上班`;
  }

  async function render() {
    const page = currentPage();
    renderShell();
    const main = $('#office-main');
    main.innerHTML = '<div class="skeleton"></div>';
    try {
      main.innerHTML = await pages[page]();
    } catch (e) {
      if (e.status === 401) return logout(true);
      main.innerHTML = `<div class="notice err">${esc(errMsg(e))}</div>`;
    }
    document.title = `${pageTitle(page)}｜部屋工作台`;
    document.body.classList.remove('nav-open');
    $('.office-menu').setAttribute('aria-expanded', 'false');
  }

  const head = (title, lead, extra = '') => `<header class="o-head"><div><h1>${esc(title)}</h1>${lead ? `<p class="lead">${esc(lead)}</p>` : ''}</div>${extra}</header>`;
  const empty = (msg) => `<p class="o-empty">${esc(msg)}</p>`;
  const opt = (v, label, sel) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(label)}</option>`;
  const pages = {};

  /* ---------- 今天 ---------- */
  pages.today = async () => {
    const d = O.load();
    const p = me();
    const hour = Number(new Date().toLocaleString('en-US', { ...tz, hour: 'numeric', hour12: false })) % 24;
    const hello = hour < 12 ? '早安' : hour < 18 ? '午安' : '晚安';
    const open = O.openShift(meId);
    const myTasks = d.tasks.filter((t) => t.assignee_id === meId && t.stage !== 'done').sort((a, b) => (a.due || '').localeCompare(b.due || ''));
    const blocks = [];

    blocks.push(`<section class="o-block o-punch ${open ? 'is-on' : ''}">
      <h2>${open ? '上班中' : '還沒上班'}</h2>
      <p class="o-big num">${open ? `${fmtTime(open.in_at)} 起` : esc(fmtDate(today()))}</p>
      <p class="muted">${open ? `地點：${esc(open.place)}` : '到了就先打卡，外展的話選外展地點。'}</p>
      <a class="btn ${open ? 'ghost' : 'primary'}" href="#/clock">${open ? '去下班打卡' : '去上班打卡'}</a>
    </section>`);

    blocks.push(`<section class="o-block o-wide"><div class="o-block-h"><h2>我的任務</h2><a href="#/mine">全部</a></div>
      ${myTasks.length ? `<ul class="o-list">${myTasks.slice(0, 5).map((t) => `<li><a href="#/mine"><strong>${esc(t.title)}</strong>
        <span class="stage s-${t.stage}">${esc(stageName(t.stage))}</span>${t.priority === 'urgent' ? '<span class="tag urgent">急</span>' : ''}
        <span class="muted">期限 ${esc(fmtDate(t.due))}</span></a></li>`).join('')}</ul>` : empty('目前沒有待辦的任務。')}</section>`);

    if (role() === 'manager') {
      const rev = d.tasks.filter((t) => t.stage === 'review');
      const onDuty = d.attendance.filter((a) => !a.out_at);
      blocks.push(`<section class="o-block"><div class="o-block-h"><h2>等你審核</h2><a href="#/tasks">去審核</a></div>
        ${rev.length ? `<ul class="o-list">${rev.map((t) => `<li><strong>${esc(t.title)}</strong><span class="muted">${esc(nameOf(t.assignee_id))} 已回饋</span></li>`).join('')}</ul>` : empty('沒有待審核的回饋。')}</section>`);
      blocks.push(`<section class="o-block"><div class="o-block-h"><h2>現在在班</h2><a href="#/attendance">出勤</a></div>
        ${onDuty.length ? `<ul class="o-list">${onDuty.map((a) => `<li><strong>${esc(nameOf(a.staff_id))}</strong><span class="muted">${esc(a.place)}，${fmtTime(a.in_at)} 起</span></li>`).join('')}</ul>` : empty('目前沒有人在班。')}</section>`);
    }
    if (role() !== 'volunteer') {
      const kits = O.stockByKit().filter((k) => k.low || k.expiring.length);
      const ref = d.screenings.filter((s) => s.referral === 'pending');
      const todayCount = d.screenings.filter((s) => O.dayKey(s.at) === today()).length;
      blocks.push(`<section class="o-block"><div class="o-block-h"><h2>試劑提醒</h2><a href="#/kits">庫存</a></div>
        ${kits.length ? `<ul class="o-list">${kits.map((k) => `<li><strong>${esc(k.name)}</strong><span class="muted">${k.low ? `剩 ${k.qty} ${esc(k.unit)}，低於安全量 ${k.min}` : ''}${k.low && k.expiring.length ? '；' : ''}${k.expiring.length ? `${k.expiring.map((l) => `${esc(l.lot)} ${esc(fmtDate(l.expiry))}到期`).join('、')}` : ''}</span></li>`).join('')}</ul>` : empty('庫存與效期都正常。')}</section>`);
      blocks.push(`<section class="o-block"><div class="o-block-h"><h2>篩檢</h2><a href="#/screen">登錄</a></div>
        <p class="o-big num">${todayCount}<small> 人次今天</small></p>
        ${ref.length ? `<p class="o-alert">有 ${ref.length} 位初篩陽性還沒轉介，請確認。</p>` : '<p class="muted">沒有待轉介的個案。</p>'}</section>`);
    }
    const myShifts = d.shifts.filter((s) => s.volunteers.includes(meId) && s.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
    if (role() === 'volunteer' || myShifts.length) {
      blocks.push(`<section class="o-block"><div class="o-block-h"><h2>我的外展班</h2><a href="#/outreach">班表</a></div>
        ${myShifts.length ? `<ul class="o-list">${myShifts.map((s) => `<li><strong>${esc(fmtDate(s.date))} ${esc(s.start)}–${esc(s.end)}</strong><span class="muted">${esc(s.place)}</span></li>`).join('')}</ul>` : empty('還沒有報名的班，去班表看看哪裡缺人。')}</section>`);
    }
    const toReport = pastShiftsToReport();
    if (toReport.length) blocks.push(`<section class="o-block"><div class="o-block-h"><h2>待回報的外展</h2><a href="#/outreach">回報</a></div>
      <ul class="o-list">${toReport.map((s) => `<li><strong>${esc(fmtDate(s.date))}</strong><span class="muted">${esc(s.place)}</span></li>`).join('')}</ul></section>`);

    return `${head(`${p.name}，${hello}`, `${p.title}。${O.ROLES[p.role].desc}。`)}<div class="o-grid">${blocks.join('')}</div>`;
  };

  /* ---------- 打卡與日誌 ---------- */
  pages.clock = async () => {
    const d = O.load();
    const open = O.openShift(meId);
    const month = today().slice(0, 7);
    const mine = d.attendance.filter((a) => a.staff_id === meId).sort((a, b) => b.in_at.localeCompare(a.in_at));
    const monthRecs = mine.filter((a) => O.dayKey(a.in_at).startsWith(month));
    const total = monthRecs.reduce((s, a) => s + O.hours(a), 0);
    const logs = d.logs.filter((l) => l.staff_id === meId).sort((a, b) => b.created_at.localeCompare(a.created_at));
    return `${head('打卡與日誌', '上班、下班各打一次卡；下班前寫幾句今天做了什麼，交接給下一班的人。')}
      <div class="o-split">
        <section class="o-block o-punch ${open ? 'is-on' : ''}">
          <h2>${open ? '上班中' : '打卡'}</h2>
          <p class="o-big num" id="punch-now">${fmtTime(new Date().toISOString())}</p>
          ${open ? `<p class="muted">${fmtTime(open.in_at)} 上班，地點 ${esc(open.place)}</p>
            <form class="stack" data-form="clockOut">
              <label class="field">下班備註（選填）<input name="note" maxlength="200" placeholder="例如：外展提早結束"></label>
              <button class="btn primary lg" type="submit">下班打卡</button>
            </form>` : `<form class="stack" data-form="clockIn">
              <label class="field">地點<select name="place">${O.PLACES.map((p) => opt(p, p)).join('')}</select></label>
              <label class="field">備註（選填）<input name="note" maxlength="200"></label>
              <button class="btn primary lg" type="submit">上班打卡</button>
            </form>`}
        </section>
        <section class="o-block">
          <h2>工作日誌</h2>
          <form class="stack" data-form="log">
            <label class="field">今天做了什麼、要交接什麼<textarea name="body" required maxlength="2000" rows="5" placeholder="不要寫服務對象的姓名或可辨識的細節。"></textarea></label>
            <button class="btn" type="submit">存日誌</button>
          </form>
          <ul class="o-log">${logs.slice(0, 6).map((l) => `<li><span class="muted">${esc(fmtDate(l.date))}</span><p>${esc(l.body)}</p></li>`).join('') || '<li class="muted">還沒有日誌。</li>'}</ul>
        </section>
      </div>
      <section class="o-section">
        <div class="o-block-h"><h2>本月出勤</h2><p class="muted">${monthRecs.length} 次，共 <b class="num">${total.toFixed(1)}</b> 小時</p></div>
        <div class="table-wrap"><table><thead><tr><th>日期</th><th>上班</th><th>下班</th><th>時數</th><th>地點</th><th>備註</th></tr></thead><tbody>
        ${mine.slice(0, 20).map((a) => `<tr><td>${esc(fmtDate(O.dayKey(a.in_at)))}</td><td class="num">${fmtTime(a.in_at)}</td><td class="num">${a.out_at ? fmtTime(a.out_at) : '<span class="stage s-accepted">上班中</span>'}</td><td class="num">${a.out_at ? O.hours(a).toFixed(1) : '—'}</td><td>${esc(a.place)}</td><td>${esc(a.note)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">還沒有出勤紀錄</td></tr>'}
        </tbody></table></div>
      </section>`;
  };

  /* ---------- 任務 ---------- */
  const stageName = (k) => (O.STAGES.find(([s]) => s === k) || [, k])[1];
  const KIND = { feedback: '回饋', review: '審核', return: '退回', comment: '留言' };
  function taskCard(t, viewer) {
    const mineTask = t.assignee_id === viewer;
    const isMgr = role() === 'manager';
    const overdue = t.due && t.due < today() && t.stage !== 'done';
    let actions = '';
    if (mineTask && t.stage === 'assigned') {
      actions = `<form class="o-inline" data-form="task" data-id="${esc(t.id)}" data-action="accept">
        <input name="body" maxlength="500" placeholder="接收時想說的話（選填）"><button class="btn primary small" type="submit">接收任務</button></form>`;
    } else if (mineTask && t.stage === 'accepted') {
      actions = `<form class="stack" data-form="task" data-id="${esc(t.id)}" data-action="submit">
        <label class="field">回饋：做了什麼、結果如何、還有什麼要注意<textarea name="body" required maxlength="2000" rows="3"></textarea></label>
        <button class="btn primary small" type="submit">送出回饋，請管理者審核</button></form>`;
    } else if (isMgr && t.stage === 'review') {
      actions = `<form class="stack" data-form="task" data-id="${esc(t.id)}">
        <label class="field">審核意見（退回時必填）<textarea name="body" maxlength="1000" rows="2"></textarea></label>
        <div class="row"><button class="btn primary small" type="submit" name="action" value="approve">通過</button><button class="btn ghost small" type="submit" name="action" value="return">退回補件</button></div></form>`;
    } else if (mineTask && t.stage === 'review') {
      actions = '<p class="muted">已送出回饋，等管理者審核。</p>';
    }
    return `<article class="task s-${t.stage}${overdue ? ' is-overdue' : ''}">
      <header><h3>${esc(t.title)}</h3><span class="stage s-${t.stage}">${esc(stageName(t.stage))}</span>${t.priority === 'urgent' ? '<span class="tag urgent">急</span>' : ''}</header>
      <p class="task-meta">${isMgr ? `交給 <b>${esc(nameOf(t.assignee_id))}</b>，` : `${esc(nameOf(t.creator_id))} 指派，`}期限 <b class="${overdue ? 'is-late' : ''}">${esc(fmtDate(t.due))}${overdue ? '，已逾期' : ''}</b></p>
      ${t.detail ? `<p>${esc(t.detail)}</p>` : ''}
      ${t.feedback.length ? `<ol class="task-thread">${t.feedback.map((f) => `<li class="k-${f.kind}"><span><b>${esc(nameOf(f.by))}</b>${esc(KIND[f.kind] || '')}，${fmt(f.at)}</span><p>${esc(f.body)}</p></li>`).join('')}</ol>` : ''}
      ${actions}
    </article>`;
  }
  pages.mine = async () => {
    const list = O.load().tasks.filter((t) => t.assignee_id === meId);
    const groups = O.STAGES.map(([k, label]) => [k, label, list.filter((t) => t.stage === k)]);
    return `${head('我的任務', '流程：接收任務，做完後寫回饋送出，管理者審核通過就完成；被退回會回到「進行中」。')}
      ${groups.map(([k, label, ts]) => `<section class="o-section"><h2 class="o-stage-h s-${k}">${esc(label)} <span class="num">${ts.length}</span></h2>
        ${ts.length ? ts.map((t) => taskCard(t, meId)).join('') : empty(k === 'assigned' ? '沒有新任務。' : '沒有。')}</section>`).join('')}`;
  };
  pages.tasks = async () => {
    const d = O.load();
    const people = d.staff.filter((p) => p.id !== meId);
    const cols = O.STAGES.map(([k, label]) => [k, label, d.tasks.filter((t) => t.stage === k).sort((a, b) => (a.due || '').localeCompare(b.due || ''))]);
    return `${head('任務指派與審核', '指派給員工或志工；他們接收、回饋後會出現在「待審核」。')}
      <details class="o-block o-new" ${d.tasks.length ? '' : 'open'}><summary>指派新任務</summary>
        <form class="o-form" data-form="newTask">
          <label class="field o-span">任務<input name="title" required maxlength="120" placeholder="例如：整理十二月外展物資"></label>
          <label class="field o-span">說明<textarea name="detail" maxlength="2000" rows="3"></textarea></label>
          <label class="field">交給<select name="assignee_id" required>${people.map((p) => opt(p.id, `${p.name}（${p.title}）`)).join('')}</select></label>
          <label class="field">期限<input type="date" name="due" value="${esc(O.dayKey(O.addDays(new Date(), 7)))}"></label>
          <label class="check"><input type="checkbox" name="urgent"> 急件</label>
          <button class="btn primary" type="submit">指派</button>
        </form></details>
      <div class="board">${cols.map(([k, label, ts]) => `<section class="board-col s-${k}" aria-label="${esc(label)}"><h2>${esc(label)} <span class="num">${ts.length}</span></h2>
        ${ts.map((t) => taskCard(t, meId)).join('') || empty('沒有')}</section>`).join('')}</div>`;
  };

  /* ---------- 篩檢登錄 ---------- */
  pages.screen = async () => {
    const d = O.load();
    const stock = O.stockByKit();
    const recent = d.screenings.slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 15);
    const refs = d.screenings.filter((s) => s.result === 'reactive' && !['confirmed_pos', 'confirmed_neg'].includes(s.referral)).sort((a, b) => b.at.localeCompare(a.at));
    const lotName = (id) => (O.byId('lots', id) || {}).lot || '';
    return `${head('篩檢登錄', '一次篩檢登錄一筆。不寫姓名、電話、身分證，系統只給一組匿名代碼；試劑會自動從最早到期的批號扣一劑。')}
      <div class="o-split">
        <form class="o-block o-form" data-form="screen">
          <h2 class="o-span">新增一筆</h2>
          <label class="field">地點<select name="place">${O.PLACES.map((p) => opt(p, p)).join('')}</select></label>
          <label class="field">試劑<select name="kit" data-change="kitHint">${stock.filter((k) => k.id !== 'self').map((k) => opt(k.id, `${k.name}（剩 ${k.qty}）`)).join('')}</select></label>
          <p class="o-span muted" id="kit-hint">${kitHint(stock.find((k) => k.id !== 'self'))}</p>
          <fieldset class="o-span"><legend class="small-legend">結果</legend><div class="pills">
            ${Object.entries(O.RESULTS).map(([k, v], i) => `<label class="pill"><input type="radio" name="result" value="${k}"${i === 0 ? ' checked' : ''}><span>${esc(v)}</span></label>`).join('')}</div></fieldset>
          <label class="field">年齡層<select name="age_band">${O.AGE_BANDS.map((a, i) => opt(a, a, O.AGE_BANDS[2])).join('')}</select></label>
          <label class="field">性別<select name="gender">${O.GENDERS.map((g) => opt(g, g)).join('')}</select></label>
          <label class="field">國籍<select name="nationality">${opt('本國', '本國')}${opt('外籍', '外籍')}</select></label>
          <div class="field"><span>其他</span><label class="check"><input type="checkbox" name="msm" checked> MSM</label><label class="check"><input type="checkbox" name="first_time"> 第一次篩檢</label></div>
          <button class="btn primary lg o-span" type="submit">登錄並扣試劑</button>
        </form>
        <section class="o-block">
          <h2>待轉介追蹤 <span class="num">${refs.length}</span></h2>
          <p class="muted">初篩陽性要轉介確認檢驗。這裡只記狀態，聯絡方式留在個案管理系統。</p>
          ${refs.length ? `<ul class="o-list">${refs.map((s) => `<li class="ref-row"><span><b class="num">${esc(s.code)}</b><small class="muted">${fmt(s.at)}，${esc(s.place)}</small></span>
            <select data-change="referral" data-id="${esc(s.id)}" aria-label="${esc(s.code)} 的轉介狀態">${Object.entries(O.REFERRAL).map(([k, v]) => opt(k, v, s.referral)).join('')}</select></li>`).join('')}</ul>` : empty('目前沒有待轉介的個案。')}
        </section>
      </div>
      <section class="o-section"><h2>最近登錄</h2>
        <div class="table-wrap"><table><thead><tr><th>代碼</th><th>時間</th><th>地點</th><th>試劑（批號）</th><th>結果</th><th>年齡層</th><th>登錄</th></tr></thead><tbody>
        ${recent.map((s) => `<tr><td class="num">${esc(s.code)}</td><td>${fmt(s.at)}</td><td>${esc(s.place)}</td><td>${esc((O.KITS.find((k) => k.id === s.kit) || {}).short)}<small class="muted"> ${esc(lotName(s.lot_id))}</small></td>
          <td><span class="result r-${s.result}">${esc(O.RESULTS[s.result])}</span>${s.referral ? `<small class="muted"> ${esc(O.REFERRAL[s.referral])}</small>` : ''}</td><td>${esc(s.age_band)}</td><td>${esc(nameOf(s.by))}</td></tr>`).join('')}
        </tbody></table></div></section>`;
  };
  function kitHint(k) {
    if (!k) return '';
    const l = k.lots[0];
    if (!l) return `<span class="is-late">${esc(k.name)} 沒有庫存，請先入庫。</span>`;
    return `會使用批號 <b class="num">${esc(l.lot)}</b>，${esc(fmtDate(l.expiry))}到期，這批還有 ${l.qty} ${esc(k.unit)}。`;
  }

  /* ---------- 試劑庫存 ---------- */
  pages.kits = async () => {
    const d = O.load();
    const stock = O.stockByKit();
    const lots = O.stockByLot().filter((l) => l.qty > 0);
    const moves = d.moves.slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 25);
    const soon = O.dayKey(O.addDays(new Date(), 30));
    return `${head('試劑庫存', '依批號管理，先到期的先用。篩檢登錄、外展發放會自動扣庫存；入庫、報廢、盤點在這裡記。')}
      <div class="kit-grid">${stock.map((k) => `<section class="kit ${k.low ? 'is-low' : ''}">
        <h2>${esc(k.name)}</h2>
        <p class="kit-qty"><b class="num">${k.qty}</b> ${esc(k.unit)}<small>安全量 ${k.min}</small></p>
        <div class="kit-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.round(k.qty / (k.min * 3) * 100))}%"></i></div>
        ${k.low ? '<p class="o-alert">低於安全量，請向疾管署申請配發。</p>' : ''}
        <ul class="kit-lots">${k.lots.map((l) => `<li class="${l.expiry <= soon ? 'is-soon' : ''}"><span class="num">${esc(l.lot)}</span><span>${esc(fmtDate(l.expiry))}${l.expiry <= soon ? ' 快到期' : ' 到期'}</span><b class="num">${l.qty}</b></li>`).join('') || '<li class="muted">沒有庫存</li>'}</ul>
      </section>`).join('')}</div>
      <div class="o-split">
        ${role() === 'manager' ? `<form class="o-block o-form" data-form="receive">
          <h2 class="o-span">入庫</h2>
          <label class="field">試劑<select name="kit">${O.KITS.map((k) => opt(k.id, k.name)).join('')}</select></label>
          <label class="field">批號<input name="lot" required maxlength="40" placeholder="例如：OR-2412A"></label>
          <label class="field">效期<input type="date" name="expiry" required></label>
          <label class="field">數量<input type="number" name="qty" min="1" required></label>
          <label class="field o-span">來源<input name="note" maxlength="100" value="疾管署配發"></label>
          <button class="btn primary o-span" type="submit">入庫</button>
        </form>` : ''}
        <form class="o-block o-form" data-form="adjust">
          <h2 class="o-span">報廢、發放、盤點調整</h2>
          <label class="field o-span">批號<select name="lot_id">${lots.map((l) => opt(l.id, `${(O.KITS.find((k) => k.id === l.kit) || {}).name}｜${l.lot}（剩 ${l.qty}）`)).join('')}</select></label>
          <label class="field">原因<select name="reason">${['報廢', '發放', '盤點調整'].map((r) => opt(r, r)).join('')}</select></label>
          <label class="field">數量（減少填正數）<input type="number" name="qty" min="1" required></label>
          <label class="field o-span">說明<input name="note" maxlength="100" placeholder="例如：包裝破損、過期"></label>
          <button class="btn o-span" type="submit">記錄</button>
        </form>
      </div>
      <section class="o-section"><h2>進出紀錄</h2>
        <div class="table-wrap"><table><thead><tr><th>時間</th><th>試劑</th><th>批號</th><th>數量</th><th>原因</th><th>說明</th><th>經手</th></tr></thead><tbody>
        ${moves.map((m) => `<tr><td>${fmt(m.at)}</td><td>${esc((O.KITS.find((k) => k.id === m.kit) || {}).short)}</td><td class="num">${esc((O.byId('lots', m.lot_id) || {}).lot)}</td><td class="num ${m.qty > 0 ? 'is-in' : 'is-out'}">${m.qty > 0 ? '+' : ''}${m.qty}</td><td>${esc(m.reason)}</td><td>${esc(m.note)}</td><td>${esc(nameOf(m.by))}</td></tr>`).join('')}
        </tbody></table></div></section>`;
  };

  /* ---------- 外展與班表 ---------- */
  function pastShiftsToReport() {
    const d = O.load();
    return d.shifts.filter((s) => s.date < today() && (s.volunteers.includes(meId) || s.lead === meId || role() === 'manager') && !d.outreach.some((o) => o.shift_id === s.id));
  }
  pages.outreach = async () => {
    const d = O.load();
    const upcoming = d.shifts.filter((s) => s.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
    const past = d.shifts.filter((s) => s.date < today()).sort((a, b) => b.date.localeCompare(a.date));
    const toReport = pastShiftsToReport();
    const vols = d.staff.filter((p) => p.role === 'volunteer');
    const volHours = vols.map((v) => {
      const done = past.filter((s) => s.volunteers.includes(v.id));
      const h = done.reduce((a, s) => a + (parseInt(s.end, 10) - parseInt(s.start, 10)), 0);
      return [v, done.length, h];
    });
    return `${head('外展與班表', '志工自己報名班表；外展結束後，由當班的人回報衛教人次與發放數量，會直接進報表。')}
      <section class="o-section"><h2>接下來的班</h2>
        <div class="shift-list">${upcoming.map((s) => {
          const joined = s.volunteers.includes(meId);
          const full = s.volunteers.length >= s.slots;
          return `<article class="shift ${joined ? 'is-joined' : ''}">
            <p class="shift-date"><b class="num">${esc(s.date.slice(5).replace('-', '/'))}</b><span>週${'日一二三四五六'[new Date(`${s.date}T00:00:00`).getDay()]}</span></p>
            <div><h3>${esc(s.place)}</h3><p class="muted"><span class="num">${esc(s.start)}–${esc(s.end)}</span>，帶班 ${esc(nameOf(s.lead))}</p>
              <p>志工 ${s.volunteers.length}/${s.slots}：${s.volunteers.map((v) => esc(nameOf(v))).join('、') || '<span class="is-late">還沒有人</span>'}</p></div>
            ${role() !== 'manager' ? `<button class="btn ${joined ? 'ghost' : 'primary'} small" data-act="shift" data-id="${esc(s.id)}" data-join="${joined ? '0' : '1'}" ${!joined && full ? 'disabled' : ''}>${joined ? '取消報名' : full ? '額滿' : '我要報名'}</button>` : ''}
          </article>`;
        }).join('') || empty('還沒有排班。')}</div>
      </section>
      ${toReport.length ? `<section class="o-section"><h2>外展回報</h2>${toReport.map((s) => `<form class="o-block o-form" data-form="outreach" data-shift="${esc(s.id)}">
        <h3 class="o-span">${esc(fmtDate(s.date))} ${esc(s.place)}</h3>
        <label class="field">衛教人次<input type="number" name="educated" min="0" required></label>
        <label class="field">現場篩檢人次<input type="number" name="screened" min="0" value="0"></label>
        <label class="field">保險套（個）<input type="number" name="condoms" min="0" value="0"></label>
        <label class="field">潤滑液（個）<input type="number" name="lube" min="0" value="0"></label>
        <label class="field">自我篩檢試劑（盒）<input type="number" name="self_kits" min="0" value="0"></label>
        <label class="field o-span">現場狀況（選填，不寫可辨識的個人細節）<textarea name="note" maxlength="1000" rows="2"></textarea></label>
        <button class="btn primary o-span" type="submit">送出回報</button></form>`).join('')}</section>` : ''}
      ${role() === 'manager' ? `<div class="o-split">
        <form class="o-block o-form" data-form="newShift">
          <h2 class="o-span">新增外展班</h2>
          <label class="field">日期<input type="date" name="date" required></label>
          <label class="field">地點<select name="place">${O.PLACES.slice(1).map((p) => opt(p, p)).join('')}</select></label>
          <label class="field">開始<input type="time" name="start" value="19:00" required></label>
          <label class="field">結束<input type="time" name="end" value="22:00" required></label>
          <label class="field">志工名額<input type="number" name="slots" min="1" max="10" value="2"></label>
          <label class="field">帶班<select name="lead">${d.staff.filter((p) => p.role !== 'volunteer').map((p) => opt(p.id, p.name, 'u-tester')).join('')}</select></label>
          <button class="btn primary o-span" type="submit">新增</button>
        </form>
        <section class="o-block"><h2>志工服務時數</h2>
          <table><thead><tr><th>志工</th><th>外展次數</th><th>時數</th></tr></thead><tbody>
          ${volHours.map(([v, n, h]) => `<tr><td>${esc(v.name)}</td><td class="num">${n}</td><td class="num">${h}</td></tr>`).join('')}</tbody></table>
          <p class="fine">依已結束且有報名的班表計算，可匯出給志工服務紀錄冊。</p></section>
      </div>` : ''}
      <section class="o-section"><h2>已回報的外展</h2>
        <div class="table-wrap"><table><thead><tr><th>日期</th><th>地點</th><th>衛教</th><th>篩檢</th><th>保險套</th><th>潤滑液</th><th>自我篩檢</th><th>回報</th><th>狀況</th></tr></thead><tbody>
        ${d.outreach.slice().sort((a, b) => b.at.localeCompare(a.at)).map((o) => { const s = O.byId('shifts', o.shift_id) || {}; return `<tr><td>${esc(fmtDate(s.date))}</td><td>${esc(s.place)}</td><td class="num">${o.educated}</td><td class="num">${o.screened}</td><td class="num">${o.condoms}</td><td class="num">${o.lube}</td><td class="num">${o.self_kits}</td><td>${esc(nameOf(o.by))}</td><td>${esc(o.note)}</td></tr>`; }).join('') || '<tr><td colspan="9" class="muted">還沒有回報</td></tr>'}
        </tbody></table></div></section>`;
  };

  /* ---------- 全員出勤（管理者） ---------- */
  pages.attendance = async () => {
    const d = O.load();
    const month = today().slice(0, 7);
    const rows = d.staff.map((p) => {
      const recs = d.attendance.filter((a) => a.staff_id === p.id && O.dayKey(a.in_at).startsWith(month));
      return [p, recs.length, recs.reduce((s, a) => s + O.hours(a), 0), d.attendance.find((a) => a.staff_id === p.id && !a.out_at)];
    });
    const recent = d.attendance.slice().sort((a, b) => b.in_at.localeCompare(a.in_at)).slice(0, 30);
    const logs = d.logs.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 12);
    return `${head('全員出勤', `${month.replace('-', ' 年 ')} 月。時數依打卡計算；忘記打卡請本人在日誌說明，由管理者補登。`, `<button class="btn ghost" data-act="csvAttendance">下載本月出勤（CSV）</button>`)}
      <div class="table-wrap"><table><thead><tr><th>人員</th><th>身分</th><th>本月次數</th><th>本月時數</th><th>現在</th></tr></thead><tbody>
      ${rows.map(([p, n, h, open]) => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.title)}</td><td class="num">${n}</td><td class="num">${h.toFixed(1)}</td><td>${open ? `<span class="stage s-accepted">上班中</span> ${esc(open.place)}` : '<span class="muted">—</span>'}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="o-split">
        <section class="o-section"><h2>最近打卡</h2>
          <div class="table-wrap"><table><thead><tr><th>人員</th><th>日期</th><th>上班</th><th>下班</th><th>地點</th></tr></thead><tbody>
          ${recent.map((a) => `<tr><td>${esc(nameOf(a.staff_id))}</td><td>${esc(fmtDate(O.dayKey(a.in_at)))}</td><td class="num">${fmtTime(a.in_at)}</td><td class="num">${a.out_at ? fmtTime(a.out_at) : '—'}</td><td>${esc(a.place)}</td></tr>`).join('')}
          </tbody></table></div></section>
        <section class="o-section"><h2>大家的日誌</h2>
          <ul class="o-log">${logs.map((l) => `<li><span class="muted"><b>${esc(nameOf(l.staff_id))}</b>，${esc(fmtDate(l.date))}</span><p>${esc(l.body)}</p></li>`).join('') || '<li class="muted">還沒有日誌。</li>'}</ul></section>
      </div>`;
  };

  /* ---------- 衛福部報表（管理者） ---------- */
  let reportRange = null;
  function quarterRange(offset) {
    const n = new Date();
    let q = Math.floor(n.getMonth() / 3) + offset;
    let y = n.getFullYear();
    while (q < 0) { q += 4; y -= 1; }
    const from = new Date(y, q * 3, 1);
    const to = new Date(y, q * 3 + 3, 0);
    return [O.dayKey(from), O.dayKey(to), `${y} 年第 ${q + 1} 季`];
  }
  function monthRange(offset) {
    const n = new Date();
    const from = new Date(n.getFullYear(), n.getMonth() + offset, 1);
    const to = new Date(n.getFullYear(), n.getMonth() + offset + 1, 0);
    return [O.dayKey(from), O.dayKey(to), `${from.getFullYear()} 年 ${from.getMonth() + 1} 月`];
  }
  const PRESETS = { thisQ: () => quarterRange(0), lastQ: () => quarterRange(-1), thisM: () => monthRange(0), lastM: () => monthRange(-1) };
  pages.reports = async () => {
    if (!reportRange) reportRange = PRESETS.thisQ();
    const [from, to, label] = reportRange;
    const r = O.report(from, to);
    const t2 = (title, rows, cols = ['項目', '人次']) => `<section class="o-block"><h3>${esc(title)}</h3><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
      ${rows.map((row) => `<tr>${row.map((c, i) => `<td class="${i ? 'num' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></section>`;
    return `${head('衛福部報表', '給疾管署的定期服務統計。資料來自篩檢登錄、外展回報與試劑進出，不含任何個人資料。')}
      <form class="o-block o-report-bar" data-form="reportRange">
        <div class="seg" role="group" aria-label="期間">${[['thisQ', '本季'], ['lastQ', '上一季'], ['thisM', '本月'], ['lastM', '上個月']].map(([k, t]) => `<button type="button" data-act="preset" data-k="${k}" aria-pressed="${PRESETS[k]()[0] === from && PRESETS[k]()[1] === to}">${t}</button>`).join('')}</div>
        <label class="field">從<input type="date" name="from" value="${esc(from)}"></label>
        <label class="field">到<input type="date" name="to" value="${esc(to)}"></label>
        <button class="btn" type="submit">套用</button>
      </form>
      <article class="report" id="report">
        <header class="report-head"><div><p class="muted">風城部屋（台灣北區同志社群服務中心）</p><h2>${esc(label || `${from} 至 ${to}`)} 服務統計</h2><p class="muted num">${esc(from)} 至 ${esc(to)}</p></div>
          <div class="row no-print"><button class="btn primary" type="button" data-act="csvReport">下載 Excel（CSV）</button><button class="btn ghost" type="button" data-act="print">列印或存成 PDF</button></div></header>
        <div class="report-main">
          <table class="report-table"><thead><tr><th>項目</th><th>數量</th></tr></thead><tbody>
          ${r.rows.map(([k, v]) => `<tr class="${k.startsWith('　') ? 'is-sub' : ''}"><td>${esc(k.trim())}</td><td class="num">${esc(v)}</td></tr>`).join('')}</tbody></table>
          <div class="report-side">
            ${t2('HIV 篩檢年齡層', r.byAge)}
            ${t2('HIV 篩檢性別', r.byGender)}
            ${t2('國籍', r.byNationality)}
            ${t2('篩檢地點', r.byPlace)}
          </div>
        </div>
        ${t2('試劑使用與庫存', r.kits, ['試劑', '本期入庫', '使用／發放', '報廢', '目前庫存'])}
        <p class="fine">欄位依同志健康社區服務中心常見的季報項目整理。正式送出前，請對照當年度計畫核定的報表格式；本頁為示範資料。</p>
      </article>`;
  };

  /* ---------- 小幫手（管理者） ---------- */
  let chatDraft = null;
  pages.chatbot = async () => {
    if (!chatDraft) chatDraft = CHAT.getChatConfig();
    const c = chatDraft;
    return `${head('小幫手', '前台右下角「有問題？」用的問答。用關鍵字比對，比對到最多關鍵字的那一則會被回答。前台不保存任何人的提問。',
      `<div class="row"><button class="btn primary" data-act="chatSave">儲存並套用到前台</button><button class="btn ghost" data-act="chatReset">回復預設</button></div>`)}
      <div class="o-split chat-admin">
        <section>
          <div class="o-block-h"><h2>問答 <span class="num">${c.faq.length}</span></h2><button class="btn small" data-act="chatAdd">新增一則</button></div>
          ${c.faq.map((f, i) => `<fieldset class="o-block o-form faq-edit" data-faq="${i}">
            <legend class="sr-only">第 ${i + 1} 則</legend>
            <label class="field o-span">問題<input data-chat="t" value="${esc(f.t)}" maxlength="80"></label>
            <label class="field o-span">關鍵字（用逗號分開）<input data-chat="k" value="${esc((f.k || []).join(', '))}" maxlength="300"></label>
            <label class="field o-span">回答<textarea data-chat="a" rows="3" maxlength="600">${esc(f.a)}</textarea></label>
            <label class="field">帶去的頁面<input data-chat="link" value="${esc(f.link || '')}" maxlength="80" placeholder="#/testing"></label>
            <label class="field">連結文字<input data-chat="label" value="${esc(f.label || '')}" maxlength="30"></label>
            <button class="btn danger mini o-span" type="button" data-act="chatDel" data-i="${i}">刪除這則</button>
          </fieldset>`).join('')}
          <fieldset class="o-block o-form">
            <legend class="o-span small-legend">危機回應（優先於所有問答）</legend>
            <label class="field o-span">觸發字（正規表示式，用 | 分開）<input data-chatcfg="crisisWords" value="${esc(c.crisisWords)}"></label>
            <label class="field o-span">回應<textarea data-chatcfg="crisisText" rows="3">${esc(c.crisisText)}</textarea></label>
            <label class="field o-span">找不到答案時<textarea data-chatcfg="fallback" rows="2">${esc(c.fallback)}</textarea></label>
          </fieldset>
        </section>
        <aside class="o-block chat-test">
          <h2>試問看看</h2>
          <p class="muted">用目前編輯中的內容回答，還沒儲存也可以試。</p>
          <form class="stack" data-form="chatTest"><label class="field">問題<input name="q" maxlength="200" placeholder="例如：保險套破了"></label><button class="btn" type="submit">問</button></form>
          <div id="chat-test-out" aria-live="polite"></div>
        </aside>
      </div>`;
  };
  function readChatForm() {
    const c = chatDraft;
    document.querySelectorAll('[data-faq]').forEach((fs) => {
      const f = c.faq[Number(fs.dataset.faq)];
      fs.querySelectorAll('[data-chat]').forEach((el) => {
        const k = el.dataset.chat;
        f[k] = k === 'k' ? el.value.split(/[,，、]/).map((x) => x.trim()).filter(Boolean) : el.value.trim();
      });
    });
    document.querySelectorAll('[data-chatcfg]').forEach((el) => { c[el.dataset.chatcfg] = el.value.trim(); });
    return c;
  }

  /* ---------- 原有的網站內容面板 ---------- */
  const tableOf = (cols, rows, n) => `<div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="${n || cols.length}" class="muted">沒有資料</td></tr>`}</tbody></table></div>`;
  pages.consultations = async () => {
    const { items } = await api.admin.list(token, 'consultations', {});
    const rows = items.map((c) => `
      <tr><td><strong class="num">${esc(c.ticket)}</strong><div class="muted">${fmt(c.created_at)}</div></td><td>${esc(c.topic)}</td>
        <td><span class="status">${esc(TEXT[c.status] || c.status)}</span></td>
        <td style="max-width:360px">${esc(c.message)}
          ${(c.replies || []).map((r) => `<div class="notice" style="margin-top:6px">${esc(r.body)}<div class="meta">${fmt(r.at)}</div></div>`).join('')}
          ${c.contact ? `<div class="muted">聯絡：${esc(c.contact)}</div>` : ''}</td>
        <td><details><summary>回覆</summary><form class="stack" data-form="reply" data-id="${esc(c.id)}" style="margin-top:6px"><textarea name="body" maxlength="2000" required></textarea><button class="btn mini" type="submit">送出回覆</button></form></details>
          <button class="btn ghost mini" data-act="consultStatus" data-id="${esc(c.id)}" data-value="closed" style="margin-top:6px">結案</button></td></tr>`).join('');
    return `${head('匿名諮詢', '單號查詢不會顯示聯絡方式；這裡看得到聯絡方式，只能用來回覆。')}${tableOf(['單號', '主題', '狀態', '內容', '操作'], rows)}`;
  };
  pages.appointments = async () => {
    const { items } = await api.admin.list(token, 'appointments', {});
    const rows = items.map((a) => `
      <tr><td><strong class="num">${esc(a.code)}</strong><div class="muted">${fmt(a.created_at)}</div></td><td>${esc(a.alias || '—')}</td>
        <td>${esc(a.contact || '—')}${a.consent_reminder ? ' <span class="tag">同意提醒</span>' : ''}</td><td><span class="status">${esc(TEXT[a.status] || a.status)}</span></td>
        <td>${['completed', 'no_show', 'cancelled'].map((v) => `<button class="btn ghost mini" data-act="apptStatus" data-id="${esc(a.id)}" data-value="${v}" ${a.status === v ? 'disabled' : ''}>${TEXT[v]}</button>`).join(' ')}</td></tr>`).join('');
    return `${head('篩檢預約', '取消會自動釋放時段名額。預約不能刪除，用狀態管理；篩檢做完請到「篩檢登錄」登錄結果。')}${tableOf(['代碼', '暱稱', '聯絡', '狀態', '操作'], rows)}`;
  };
  pages.orders = async () => {
    const { items } = await api.admin.list(token, 'orders', {});
    const rows = items.map((o) => `
      <tr><td><strong class="num">${esc(o.order_no)}</strong><div class="muted">${fmt(o.created_at)}</div></td><td>${(o.items || []).map((l) => `${esc(l.name)} × ${l.qty}`).join('<br>')}</td>
        <td class="num">NT$ ${esc(o.total)}</td><td>${esc(o.contact)}<div class="muted">${esc(o.pickup === 'delivery' ? '郵寄' : '自取')}</div></td><td><span class="status">${esc(TEXT[o.status] || o.status)}</span></td>
        <td>${['paid', 'shipped', 'cancelled'].map((v) => `<button class="btn ghost mini" data-act="orderStatus" data-id="${esc(o.id)}" data-value="${v}" ${o.status === v ? 'disabled' : ''}>${TEXT[v]}</button>`).join(' ')}</td></tr>`).join('');
    return `${head('義賣訂單', '取消訂單會把庫存加回。')}${tableOf(['訂單', '商品', '金額', '聯絡', '狀態', '操作'], rows)}`;
  };
  /* ---------- 文章（新增、檢視、編輯、刪除） ---------- */
  const POST_TYPES = [['announcement', '公告'], ['press', '新聞稿'], ['report', '活動報導'], ['column', '健康專欄']];
  const POST_TYPE_TEXT = Object.fromEntries(POST_TYPES);
  const POST_PAGE = 30;
  let postFilter = { q: '', status: '', type: '', shown: POST_PAGE };
  const postSub = () => (location.hash.match(/^#\/posts\/([^/?#]+)/) || [])[1] || '';
  const dateKey = (iso) => (iso ? O.dayKey(iso) : '');
  const postStatusBtns = (p) => [
    p.status !== 'published' ? `<button class="btn mini" data-act="postStatus" data-id="${esc(p.id)}" data-value="published">發布</button>` : '',
    p.status === 'published' ? `<button class="btn ghost mini" data-act="postStatus" data-id="${esc(p.id)}" data-value="draft">改回草稿</button>` : '',
    p.status !== 'archived' ? `<button class="btn ghost mini" data-act="postStatus" data-id="${esc(p.id)}" data-value="archived">封存</button>` : '',
  ].join(' ');

  pages.posts = async () => {
    const sub = postSub();
    if (sub) return postEditor(sub === 'new' ? null : decodeURIComponent(sub));
    const { items: all } = await api.admin.list(token, 'posts', {});
    const count = (s) => all.filter((p) => !s || p.status === s).length;
    const q = postFilter.q.toLowerCase();
    const items = all.filter((p) => (!postFilter.status || p.status === postFilter.status)
      && (!postFilter.type || p.type === postFilter.type)
      && (!q || `${p.title} ${p.body || ''} ${(p.tags || []).join(' ')}`.toLowerCase().includes(q)));
    const shown = items.slice(0, postFilter.shown);
    const rows = shown.map((p) => `<tr>
      <td><a class="o-post-title" href="#/posts/${encodeURIComponent(p.id)}">${esc(p.title) || '<span class="muted">（未命名）</span>'}</a>${(p.tags || []).length ? `<br><small class="muted">${esc(p.tags.join('、'))}</small>` : ''}</td>
      <td>${esc(POST_TYPE_TEXT[p.type] || p.type)}</td>
      <td><span class="status s-${esc(p.status)}">${esc(TEXT[p.status] || p.status)}</span></td>
      <td class="num">${p.published_at ? esc(fmtDate(dateKey(p.published_at))) : '—'}</td>
      <td class="o-actions"><a class="btn ghost mini" href="#/posts/${encodeURIComponent(p.id)}">編輯</a> ${postStatusBtns(p)}
        <button class="btn danger mini" data-act="postDel" data-id="${esc(p.id)}">刪除</button></td></tr>`).join('');
    const seg = [['', '全部'], ['draft', '草稿'], ['published', '已發布'], ['archived', '封存']]
      .map(([k, t]) => `<button type="button" data-act="postSeg" data-value="${k}" aria-pressed="${postFilter.status === k}">${t} <span class="num">${count(k)}</span></button>`).join('');
    return `${head('文章', '草稿和封存的文章不會出現在前台。發布後會出現在「部屋公告」。', '<a class="btn primary" href="#/posts/new">新增文章</a>')}
      <section class="o-block o-filter">
        <div class="seg" role="group" aria-label="狀態">${seg}</div>
        <form class="o-inline" data-form="postFilter" role="search">
          <input name="q" type="search" value="${esc(postFilter.q)}" placeholder="搜尋標題、內文、標籤" aria-label="搜尋文章">
          <select name="type" aria-label="類型">${opt('', '所有類型', postFilter.type)}${POST_TYPES.map(([k, t]) => opt(k, t, postFilter.type)).join('')}</select>
          <button class="btn mini" type="submit">搜尋</button>
          ${postFilter.q || postFilter.type ? '<button class="btn ghost mini" type="button" data-act="postClear">清除</button>' : ''}
        </form>
        <p class="muted o-count">共 ${items.length} 篇${items.length > shown.length ? `，顯示前 ${shown.length} 篇` : ''}</p>
      </section>
      ${items.length ? tableOf(['標題', '類型', '狀態', '發布日', '操作'], rows) : empty(postFilter.q || postFilter.type || postFilter.status ? '沒有符合條件的文章。換個關鍵字或清除篩選。' : '還沒有文章。按「新增文章」寫第一篇。')}
      ${items.length > shown.length ? `<p><button class="btn ghost" data-act="postMore">再顯示 ${Math.min(POST_PAGE, items.length - shown.length)} 篇</button></p>` : ''}`;
  };

  async function postEditor(id) {
    let p = { title: '', type: 'announcement', status: 'draft', body: '', tags: [], source_href: '', published_at: null };
    if (id) {
      const { items } = await api.admin.list(token, 'posts', {});
      p = items.find((x) => x.id === id);
      if (!p) return `${head('找不到這篇文章', '它可能已經被刪除了。')}<p><a class="btn ghost" href="#/posts">回文章列表</a></p>`;
    }
    const preview = p.status === 'published' ? `<a class="btn ghost" href="index.html#/news/${encodeURIComponent(p.id)}" target="_blank" rel="noopener">在前台查看</a>` : '';
    return `${head(id ? '編輯文章' : '新增文章', id ? `最後更新 ${fmt(p.updated_at)}` : '可以先存成草稿，之後再發布。發布日沒填會用今天。', '<a class="btn ghost" href="#/posts">回文章列表</a>')}
      <div class="o-split o-post-edit">
        <form class="o-block o-form" data-form="post" data-id="${esc(id || '')}">
          <label class="field o-span">標題<input name="title" required maxlength="200" value="${esc(p.title)}"></label>
          <label class="field">類型<select name="type">${POST_TYPES.map(([k, t]) => opt(k, t, p.type)).join('')}</select></label>
          <label class="field">狀態<select name="status">${opt('draft', '草稿', p.status)}${opt('published', '已發布', p.status)}${opt('archived', '封存', p.status)}</select></label>
          <label class="field">發布日<input name="published_at" type="date" value="${esc(dateKey(p.published_at))}" title="發布時沒填會用今天"></label>
          <label class="field">標籤<input name="tags" value="${esc((p.tags || []).join('、'))}" placeholder="用頓號或逗號分隔"></label>
          <label class="field o-span">原文連結<input name="source_href" type="url" value="${esc(p.source_href || '')}" placeholder="https://"></label>
          <label class="field o-span">內文<textarea name="body" maxlength="20000" rows="14">${esc(p.body || '')}</textarea></label>
          <div class="row o-span"><button class="btn primary" type="submit">${id ? '儲存變更' : '建立文章'}</button>${preview}
            ${id ? `<button class="btn danger" type="button" data-act="postDel" data-id="${esc(id)}">刪除這篇</button>` : ''}</div>
        </form>
        <aside class="o-block o-preview" aria-label="預覽"><h2>預覽</h2>
          <article class="article"><span class="news-kind" id="pv-kind">${esc(POST_TYPE_TEXT[p.type] || '')}</span>
            <h3 id="pv-title">${esc(p.title) || '（標題）'}</h3><div class="body" id="pv-body">${esc(p.body || '')}</div></article></aside>
      </div>`;
  }
  const postPreview = (f) => {
    const t = $('#pv-title'); if (!t) return;
    t.textContent = f.elements.title.value || '（標題）';
    $('#pv-body').textContent = f.elements.body.value;
    $('#pv-kind').textContent = POST_TYPE_TEXT[f.elements.type.value] || '';
  };
  function readPost(f) {
    const v = (n) => f.elements[n].value.trim();
    const status = v('status');
    const day = v('published_at');
    let published_at = day ? new Date(`${day}T09:00:00+08:00`).toISOString() : null;
    if (status === 'published' && !published_at) published_at = new Date().toISOString();
    const href = v('source_href');
    if (href && !/^https?:\/\//i.test(href)) throw new Error('原文連結要以 http:// 或 https:// 開頭');
    return { title: v('title'), type: v('type'), status, published_at, body: f.elements.body.value, source_href: href || null,
      tags: v('tags').split(/[、,，]/).map((s) => s.trim()).filter(Boolean) };
  }
  pages.products = async () => {
    const { items } = await api.admin.list(token, 'products', {});
    const rows = items.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">NT$ ${esc(p.price)}</td>
      <td><form class="o-inline" data-form="stock" data-id="${esc(p.id)}"><input type="number" name="stock" min="0" value="${esc(p.stock)}" aria-label="${esc(p.name)} 庫存"><button class="btn mini" type="submit">更新</button></form></td></tr>`).join('');
    return `${head('商品庫存', '義賣小物的庫存。')}${tableOf(['商品', '售價', '庫存'], rows)}`;
  };
  pages.audit = async () => {
    const { items } = await api.admin.audit(token);
    const rows = items.map((a) => `<tr><td>${fmt(a.at)}</td><td>${esc(a.role)}</td><td>${esc(a.action)}</td><td>${esc(a.collection)}</td><td class="muted">${esc(a.record_id)}</td></tr>`).join('');
    return `${head('稽核紀錄', '只記錄操作，不記錄權杖與個資內容。')}${tableOf(['時間', '角色', '動作', '集合', '紀錄 ID'], rows)}`;
  };
  const STAFF_ROLES = [['admin', '管理員'], ['editor', '內容編輯'], ['counselor', '諮詢人員']];
  const roleOptions = (sel) => STAFF_ROLES.map(([v, l]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${l}</option>`).join('');
  pages.people = async () => {
    const { items } = await api.admin.staff(token);
    const rows = items.map((s) => `<tr>
      <td>${esc(s.name || '—')}</td>
      <td>${esc(s.email)}</td>
      <td class="num">${esc(s.phone)}</td>
      <td><select data-change="staffRole" data-id="${esc(s.id)}" aria-label="${esc(s.email)} 的角色">${roleOptions(s.role)}</select></td>
      <td>${s.active ? '啟用中' : '已停用'}</td>
      <td><button class="btn mini" type="button" data-act="staffActive" data-id="${esc(s.id)}" data-value="${s.active ? '0' : '1'}">${s.active ? '停用' : '啟用'}</button>
        <button class="btn mini" type="button" data-act="staffDel" data-id="${esc(s.id)}" data-value="${esc(s.email)}">刪除</button></td>
    </tr>`).join('');
    const invite = `<section class="o-block"><h2>新增人員</h2>
      <form class="o-inline" data-form="staffInvite">
        <label class="field">Email<input name="email" type="email" required placeholder="name@example.com"></label>
        <label class="field">手機<input name="phone" type="tel" required placeholder="0912345678"></label>
        <label class="field">姓名<input name="name" maxlength="40"></label>
        <label class="field">角色<select name="role">${roleOptions('counselor')}</select></label>
        <button class="btn primary" type="submit">加入名單</button>
      </form>
      <p class="muted">Email 與手機都要填。對方登入時兩者都必須驗證，且與這裡填的完全一致，才會得到此角色。</p>
    </section>`;
    return `${head('人員與權限', '決定誰能登入後台，以及能做什麼。')}${invite}${tableOf(['姓名', 'Email', '手機', '角色', '狀態', ''], rows)}`;
  };

  /* ---------- 下載 ---------- */
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ---------- 事件 ---------- */
  const after = (msg) => { if (msg) toast(msg); render(); };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const { act, id, value } = b.dataset;
    try {
      if (act === 'toggleNav') { const open = document.body.classList.toggle('nav-open'); b.setAttribute('aria-expanded', String(open)); return; }
      if (act === 'shift') { O.joinShift(meId, id, b.dataset.join === '1'); return after(b.dataset.join === '1' ? '已報名這一班' : '已取消報名'); }
      if (act === 'preset') { reportRange = PRESETS[b.dataset.k](); return render(); }
      if (act === 'csvReport') { const r = O.report(reportRange[0], reportRange[1]); return download(`fengcheng-report_${r.from}_${r.to}.csv`, O.reportCsv(r)); }
      if (act === 'print') { window.print(); return; }
      if (act === 'csvAttendance') {
        const d = O.load();
        const month = today().slice(0, 7);
        const lines = [['人員', '身分', '日期', '上班', '下班', '時數', '地點', '備註'], ...d.attendance.filter((a) => O.dayKey(a.in_at).startsWith(month)).sort((a, x) => a.in_at.localeCompare(x.in_at))
          .map((a) => [nameOf(a.staff_id), (O.byId('staff', a.staff_id) || {}).title, O.dayKey(a.in_at), fmtTime(a.in_at), a.out_at ? fmtTime(a.out_at) : '', O.hours(a).toFixed(2), a.place, a.note])];
        return download(`attendance_${month}.csv`, '\ufeff' + lines.map((r) => r.map((c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n'));
      }
      if (act === 'chatAdd') { readChatForm(); chatDraft.faq.push({ t: '新的問題', k: [], a: '', link: '', label: '' }); return render(); }
      if (act === 'chatDel') { readChatForm(); chatDraft.faq.splice(Number(b.dataset.i), 1); return render(); }
      if (act === 'chatSave') {
        const c = readChatForm();
        try { new RegExp(c.crisisWords); } catch (err) { throw new Error('危機觸發字的格式有誤'); }
        if (c.faq.some((f) => !f.t || !f.a)) throw new Error('每一則都要有問題和回答');
        CHAT.saveChatConfig(c);
        return toast('已儲存，前台小幫手會用新的問答');
      }
      if (act === 'chatReset') { if (!window.confirm('要回復成預設的問答嗎？你改過的內容會消失。')) return; CHAT.resetChatConfig(); chatDraft = null; return after('已回復預設'); }
      if (act === 'logout') return logout(false);
      if (act === 'staffActive') { await api.admin.staffUpdate(token, id, { active: value === '1' }); return after(value === '1' ? '已啟用' : '已停用'); }
      if (act === 'staffDel') {
        if (!window.confirm(`要把 ${b.dataset.value} 從名單移除嗎？移除後此帳號無法再進入後台。`)) return;
        await api.admin.staffRemove(token, id);
        return after('已從名單移除');
      }
      if (act === 'consultStatus') await api.admin.update(token, 'consultations', id, { status: value });
      if (act === 'apptStatus') await api.admin.action(token, `appointments/${id}/status`, { status: value });
      if (act === 'orderStatus') await api.admin.action(token, `orders/${id}/status`, { status: value });
      if (act === 'postSeg') { postFilter = { ...postFilter, status: value, shown: POST_PAGE }; return render(); }
      if (act === 'postClear') { postFilter = { ...postFilter, q: '', type: '', shown: POST_PAGE }; return render(); }
      if (act === 'postMore') { postFilter.shown += POST_PAGE; return render(); }
      if (act === 'postStatus') {
        const { items } = await api.admin.list(token, 'posts', {});
        const p = items.find((x) => x.id === id) || {};
        await api.admin.update(token, 'posts', id, value === 'published' ? { status: value, published_at: p.published_at || new Date().toISOString() } : { status: value });
        return after({ published: '已發布', draft: '已改回草稿', archived: '已封存' }[value]);
      }
      if (act === 'postDel') {
        const { items } = await api.admin.list(token, 'posts', {});
        const p = items.find((x) => x.id === id);
        if (!window.confirm(`要刪除「${p ? p.title : '這篇文章'}」嗎？刪除後無法復原。`)) return;
        await api.admin.remove(token, 'posts', id);
        if (postSub()) { location.hash = '#/posts'; toast('已刪除'); return; }
        return after('已刪除');
      }
      after('已更新');
    } catch (err) { toast(errMsg(err), true); }
  });

  document.addEventListener('input', (e) => {
    const f = e.target.form;
    if (f && f.dataset.form === 'post') postPreview(f);
  });

  document.addEventListener('change', async (e) => {
    const el = e.target.closest('[data-change]');
    if (!el) return;
    try {
      if (el.dataset.change === 'who') { meId = el.value; sessionStorage.setItem(ME_KEY, meId); if (!canSee(currentPage())) location.hash = '#/today'; return after(`現在以 ${nameOf(meId)} 的身分檢視`); }
      if (el.dataset.change === 'staffRole') { await api.admin.staffUpdate(token, el.dataset.id, { role: el.value }); return after('已更新角色'); }
      if (el.dataset.change === 'kitHint') { $('#kit-hint').innerHTML = kitHint(O.stockByKit().find((k) => k.id === el.value)); return; }
      if (el.dataset.change === 'referral') { O.setReferral(el.dataset.id, el.value); return after('已更新轉介狀態'); }
    } catch (err) { toast(errMsg(err), true); }
  });

  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (!f.dataset.form) return;
    e.preventDefault();
    const v = (n) => (f.elements[n] ? f.elements[n].value.trim() : '');
    const num = (n) => Math.max(0, Number(v(n)) || 0);
    try {
      switch (f.dataset.form) {
        case 'login': {
          // 緊急權杖登入：只保存在記憶體，重新整理後需要重新輸入
          token = v('token');
          serverRole = (await api.admin.me(token)).role;
          account = '權杖登入';
          $('#login').hidden = true;
          return render();
        }
        case 'staffInvite':
          await api.admin.staffInvite(token, { email: v('email'), phone: v('phone'), role: v('role'), name: v('name') });
          return after('已加入名單。對方用這個帳號登入，就會得到設定的權限');
        case 'clockIn': O.clockIn(meId, v('place'), v('note')); return after(`上班打卡 ${fmtTime(new Date().toISOString())}`);
        case 'clockOut': O.clockOut(meId, v('note')); return after(`下班打卡 ${fmtTime(new Date().toISOString())}，辛苦了`);
        case 'log': O.addLog(meId, v('body')); return after('日誌已儲存');
        case 'task': {
          const action = f.dataset.action || (e.submitter && e.submitter.value) || 'comment';
          O.moveTask(f.dataset.id, meId, action, v('body'));
          return after({ accept: '已接收任務', submit: '已送出回饋', approve: '已通過', return: '已退回' }[action] || '已更新');
        }
        case 'newTask': O.createTask(meId, { title: v('title'), detail: v('detail'), assignee_id: v('assignee_id'), due: v('due'), priority: f.elements.urgent.checked ? 'urgent' : 'normal' }); return after(`已指派給 ${nameOf(v('assignee_id'))}`);
        case 'screen': {
          const rec = O.addScreening(meId, { place: v('place'), kit: v('kit'), result: f.elements.result.value, age_band: v('age_band'), gender: v('gender'), nationality: v('nationality'), msm: f.elements.msm.checked, first_time: f.elements.first_time.checked });
          return after(`已登錄，匿名代碼 ${rec.code}${rec.result === 'reactive' ? '。初篩陽性，請記得轉介' : ''}`);
        }
        case 'receive': O.receiveLot(meId, v('kit'), v('lot'), v('expiry'), num('qty'), v('note')); return after('已入庫');
        case 'adjust': O.moveStock(meId, v('lot_id'), -num('qty'), v('reason'), v('note')); return after('已記錄');
        case 'outreach': O.reportOutreach(meId, { shift_id: f.dataset.shift, educated: num('educated'), screened: num('screened'), condoms: num('condoms'), lube: num('lube'), self_kits: num('self_kits'), note: v('note') }); return after('已回報，謝謝你');
        case 'newShift': O.addShift({ date: v('date'), place: v('place'), start: v('start'), end: v('end'), slots: num('slots') || 1, lead: v('lead') }); return after('已新增外展班');
        case 'reportRange': if (!v('from') || !v('to') || v('from') > v('to')) throw new Error('請選正確的起訖日期'); reportRange = [v('from'), v('to'), '']; return render();
        case 'chatTest': { const r = CHAT.answer(v('q'), readChatForm()); $('#chat-test-out').innerHTML = `<div class="chat-msg${r.crisis ? ' crisis' : ''}">${esc(r.a)}${r.label ? `<br><span class="muted">連到：${esc(r.label)}</span>` : ''}${r.matched ? `<br><small class="muted">比對到：${esc(r.matched)}</small>` : ''}</div>`; return; }
        case 'reply': await api.admin.action(token, `consultations/${f.dataset.id}/reply`, { body: v('body') }); return after('已送出回覆');
        case 'postFilter': postFilter = { ...postFilter, q: v('q'), type: v('type'), shown: POST_PAGE }; return render();
        case 'post': {
          const body = readPost(f);
          if (!body.title) throw new Error('請填標題');
          if (f.dataset.id) { await api.admin.update(token, 'posts', f.dataset.id, body); return after('已儲存變更'); }
          const rec = await api.admin.create(token, 'posts', body);
          toast(body.status === 'published' ? '已建立並發布' : '已建立草稿');
          location.hash = `#/posts/${encodeURIComponent(rec.id)}`;
          return;
        }
        case 'stock': await api.admin.update(token, 'products', f.dataset.id, { stock: num('stock') }); return after('庫存已更新');
        default: return undefined;
      }
    } catch (err) { toast(errMsg(err), true); }
  });

  function logout(expired) {
    token = '';
    serverRole = '';
    account = '';
    if (window.FCHAdminAuth) window.FCHAdminAuth.signOut().catch(() => {});
    showLogin(expired ? '登入已過期，請重新登入' : '');
  }

  function showLogin(text) {
    $('#login').hidden = false;
    const m = $('#auth-msg');
    if (m) { m.textContent = text || ''; m.classList.toggle('is-err', Boolean(text)); }
  }

  /** 登入狀態變更（Firebase 登入、登出、Token 更新）。先向後端確認角色，名單外的帳號直接登出。 */
  async function onAuthChange(e) {
    const d = e.detail || {};
    if (d.mode === 'mock') return;
    // 登出時不清除畫面上的提示訊息（例如「登入已過期」）
    if (!d.signedIn) { if (!token) $('#login').hidden = false; return; }
    token = d.token;
    account = d.email || d.phone || account;
    if (serverRole) return; // Token 只是刷新，角色沒有變
    try {
      serverRole = (await api.admin.me(token)).role;
    } catch (err) {
      // 還沒完成 Email 或手機的驗證：保持登入，讓使用者在畫面上綁定缺少的那一項
      if (err.status === 403 && err.data && err.data.error === 'incomplete_verification') {
        return showLogin(err.message);
      }
      if (err.status === 403) {
        await window.FCHAdminAuth.signOut().catch(() => {});
        return showLogin(err.message || '此帳號尚未獲得後台權限，請聯絡管理員');
      }
      if (err.status === 401) return logout(true);
      return showLogin(errMsg(err));
    }
    $('#login').hidden = true;
    render();
  }

  document.addEventListener('fch-auth', onAuthChange);
  window.addEventListener('hashchange', render);
  setInterval(() => { tickClock(); const n = $('#punch-now'); if (n) n.textContent = fmtTime(new Date().toISOString()); }, 30000);

  async function boot() {
    api = mode === 'remote' ? createRemoteClient(cfg.apiBase) : await createMaeveMock();
    if (mode === 'remote') { showLogin(''); return; } // 等 Firebase 回報登入狀態
    render();
  }
  boot();
})();
