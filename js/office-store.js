/* 部屋工作台的示範資料層（只在瀏覽器裡，存在 localStorage：fch-office-v1）。
 * 正式上線時，這些都要搬到後端並做真正的登入與權限檢查；這裡只示範流程與畫面。
 *
 * 個資原則（要帶到正式版）：
 *  - 篩檢紀錄不存姓名、身分證、電話；只存匿名代碼與報表需要的統計欄位（年齡層、性別、國籍、是否初次）。
 *  - 陽性轉介只追蹤「狀態」，聯繫方式留在個案管理系統，不放進工作台。
 *  - 工作人員與志工的姓名、打卡、日誌屬於勞動與志工服務紀錄，只有本人與管理者看得到。
 */
(function (global) {
  'use strict';

  const KEY = 'fch-office-v1';
  const uid = () => (global.crypto && crypto.randomUUID ? crypto.randomUUID() : `id-${Math.random().toString(36).slice(2)}`);
  const nowIso = () => new Date().toISOString();
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const at = (d, h, m = 0) => { const x = new Date(d); x.setHours(h, m, 0, 0); return x.toISOString(); };
  const CODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const anonCode = () => `S-${Array.from({ length: 5 }, () => CODE[Math.floor(Math.random() * CODE.length)]).join('')}`;

  const ROLES = {
    manager: { label: '管理者', desc: '指派任務、看全部出勤、審核回饋、產生報表、管理試劑與小幫手' },
    staff: { label: '員工', desc: '打卡、寫日誌、篩檢登錄、處理被指派的任務、回覆諮詢與預約' },
    volunteer: { label: '外展志工', desc: '打卡、報名外展班表、回報外展成果、處理被指派的任務' },
  };

  const KITS = [
    { id: 'hiv-oral', name: 'HIV 唾液快篩', short: '唾液', unit: '劑', min: 40 },
    { id: 'hiv-finger', name: 'HIV 指尖血快篩', short: '指尖血', unit: '劑', min: 40 },
    { id: 'syph', name: '梅毒快篩', short: '梅毒', unit: '劑', min: 30 },
    { id: 'duo', name: 'HIV／梅毒二合一快篩', short: '二合一', unit: '劑', min: 30 },
    { id: 'self', name: 'HIV 自我篩檢試劑（發放用）', short: '自我篩檢', unit: '盒', min: 20 },
  ];
  const RESULTS = { neg: '陰性', reactive: '初篩陽性', invalid: '無效需重驗' };
  const REFERRAL = { pending: '待轉介', referred: '已轉介', confirmed_pos: '確診陽性', confirmed_neg: '確認陰性', lost: '失聯' };
  const AGE_BANDS = ['未滿 18', '18–24', '25–34', '35–44', '45–54', '55 以上'];
  const GENDERS = ['男', '女', '跨性別', '非二元', '不願透露'];
  const STAGES = [
    ['assigned', '待接收'],
    ['accepted', '進行中'],
    ['review', '待審核'],
    ['done', '完成'],
  ];
  const PLACES = ['風城部屋', '新竹市站（外展）', '桃園外展點', '苗栗外展點', '金山亭', '嘉仁體健公園'];

  function seed() {
    const today = new Date();
    const staff = [
      { id: 'u-mgr', name: '阿哲', role: 'manager', title: '中心主任' },
      { id: 'u-sw', name: '小魚', role: 'staff', title: '社工' },
      { id: 'u-tester', name: '阿凱', role: 'staff', title: '篩檢員' },
      { id: 'u-vol1', name: 'Mia', role: 'volunteer', title: '外展志工' },
      { id: 'u-vol2', name: '大熊', role: 'volunteer', title: '外展志工' },
    ];
    const db = { staff, attendance: [], logs: [], tasks: [], lots: [], moves: [], screenings: [], shifts: [], outreach: [], meta: { seeded_at: nowIso() } };

    // 出勤：過去 14 天，週二到週六
    for (let i = 14; i >= 1; i -= 1) {
      const d = addDays(today, -i);
      const wd = d.getDay();
      if (wd === 0 || wd === 1) continue;
      [['u-mgr', 13, 22], ['u-sw', 14, 22], ['u-tester', 17, 22]].forEach(([sid, h1, h2]) => {
        db.attendance.push({ id: uid(), staff_id: sid, in_at: at(d, h1, Math.floor(Math.random() * 15)), out_at: at(d, h2, Math.floor(Math.random() * 20)), place: '風城部屋', note: '' });
      });
    }
    db.logs.push(
      { id: uid(), staff_id: 'u-sw', date: dayKey(addDays(today, -1)), body: '下午兩則匿名諮詢已回覆；晚上互助團體 8 人參加，一位新朋友想了解 PrEP，已給衛教單張。', created_at: nowIso() },
      { id: uid(), staff_id: 'u-tester', date: dayKey(addDays(today, -1)), body: '駐點篩檢 6 人，全數陰性。唾液快篩剩下的那批 12 月底到期，先用。', created_at: nowIso() },
    );

    // 試劑批號與進出
    const lot = (kit, lotNo, expDays, qty, recvDays) => {
      const l = { id: uid(), kit, lot: lotNo, expiry: dayKey(addDays(today, expDays)), received_at: at(addDays(today, -recvDays), 15) };
      db.lots.push(l);
      db.moves.push({ id: uid(), kit, lot_id: l.id, qty, reason: '入庫', note: '疾管署配發', by: 'u-mgr', at: l.received_at });
      return l;
    };
    const L = {
      oralOld: lot('hiv-oral', 'OR-2406A', 12, 60, 150),
      oral: lot('hiv-oral', 'OR-2410C', 210, 100, 40),
      finger: lot('hiv-finger', 'FG-2409B', 160, 80, 70),
      syph: lot('syph', 'SY-2408K', 95, 60, 90),
      duo: lot('duo', 'DU-2411A', 300, 50, 20),
      self: lot('self', 'ST-2410Z', 240, 40, 45),
    };

    // 篩檢紀錄：過去 100 天
    const kitLot = { 'hiv-oral': [L.oralOld, L.oral], 'hiv-finger': [L.finger], syph: [L.syph], duo: [L.duo] };
    const pick = (arr, w) => { if (!w) return arr[Math.floor(Math.random() * arr.length)]; let r = Math.random() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < arr.length; i += 1) { r -= w[i]; if (r <= 0) return arr[i]; } return arr[arr.length - 1]; };
    for (let i = 100; i >= 1; i -= 1) {
      const d = addDays(today, -i);
      const wd = d.getDay();
      if (wd === 0 || wd === 1) continue;
      const n = Math.floor(Math.random() * 4);
      for (let k = 0; k < n; k += 1) {
        const kit = pick(['hiv-oral', 'hiv-finger', 'syph', 'duo'], [5, 3, 2, 2]);
        const lots = kitLot[kit];
        const l = lots[lots.length > 1 && i > 40 ? 0 : lots.length - 1];
        const result = pick(['neg', 'reactive', 'invalid'], [96, 3, 1]);
        const rec = {
          id: uid(), code: anonCode(), at: at(d, 15 + Math.floor(Math.random() * 6), Math.floor(Math.random() * 60)),
          place: pick(PLACES, [6, 2, 1, 1, 1, 1]), kit, lot_id: l.id, result,
          age_band: pick(AGE_BANDS, [1, 8, 12, 6, 3, 1]), gender: pick(GENDERS, [14, 2, 1, 1, 1]),
          msm: Math.random() < .8, nationality: Math.random() < .9 ? '本國' : '外籍', first_time: Math.random() < .35,
          referral: result === 'reactive' ? pick(['referred', 'confirmed_pos', 'confirmed_neg', 'pending'], [2, 1, 1, 1]) : null,
          by: pick(['u-tester', 'u-sw'], [3, 1]),
        };
        db.screenings.push(rec);
        db.moves.push({ id: uid(), kit, lot_id: l.id, qty: -1, reason: '篩檢使用', note: rec.code, by: rec.by, at: rec.at });
      }
    }
    // 示範用：確保最近有幾筆初篩陽性，轉介追蹤與報表才看得到
    const hivRecent = db.screenings.filter((x) => x.kit !== 'syph').slice(-40);
    [[5, 'confirmed_pos'], [17, 'referred'], [31, 'pending']].forEach(([i, ref]) => {
      const x = hivRecent[hivRecent.length - 1 - i];
      if (x) { x.result = 'reactive'; x.referral = ref; }
    });
    // 自我篩檢試劑發放、報廢
    for (let i = 0; i < 14; i += 1) db.moves.push({ id: uid(), kit: 'self', lot_id: L.self.id, qty: -1, reason: '發放', note: '外展發放', by: 'u-vol1', at: at(addDays(today, -Math.floor(Math.random() * 40)), 20) });
    db.moves.push({ id: uid(), kit: 'syph', lot_id: L.syph.id, qty: -2, reason: '報廢', note: '包裝破損', by: 'u-tester', at: at(addDays(today, -20), 18) });

    // 外展班表與回報
    const shift = (dOff, place, slots, vols, h1 = 19, h2 = 22) => {
      const s = { id: uid(), date: dayKey(addDays(today, dOff)), start: `${pad(h1)}:00`, end: `${pad(h2)}:00`, place, slots, volunteers: vols, lead: 'u-tester' };
      db.shifts.push(s);
      return s;
    };
    const past1 = shift(-12, '新竹市站（外展）', 3, ['u-vol1', 'u-vol2']);
    const past2 = shift(-5, '金山亭', 2, ['u-vol2']);
    shift(2, '桃園外展點', 3, ['u-vol1']);
    shift(4, '嘉仁體健公園', 2, []);
    shift(9, '新竹市站（外展）', 3, ['u-vol2']);
    shift(16, '苗栗外展點', 2, []);
    db.outreach.push(
      { id: uid(), shift_id: past1.id, by: 'u-vol1', educated: 34, condoms: 120, lube: 60, screened: 7, self_kits: 5, note: '下雨，人比平常少，但有兩位第一次來的朋友。', at: at(addDays(today, -12), 22, 30) },
      { id: uid(), shift_id: past2.id, by: 'u-vol2', educated: 21, condoms: 80, lube: 40, screened: 3, self_kits: 4, note: '', at: at(addDays(today, -5), 22, 15) },
    );

    // 任務
    const task = (title, detail, assignee, stage, dueOff, extra = {}) => db.tasks.push({
      id: uid(), title, detail, assignee_id: assignee, creator_id: 'u-mgr', due: dayKey(addDays(today, dueOff)), priority: extra.priority || 'normal',
      stage, feedback: extra.feedback || [], created_at: at(addDays(today, -3), 14),
    });
    task('整理第四季篩檢報表', '把 10–12 月的篩檢與外展數字整理好，送疾管署前我會再看一次。', 'u-sw', 'accepted', 10, { priority: 'urgent' });
    task('唾液快篩 OR-2406A 先用完', '這批 12 月底到期，駐點優先使用，剩下的月底回報數量。', 'u-tester', 'assigned', 6);
    task('桃園外展物資準備', '保險套 150、潤滑液 80、自我篩檢試劑 6 盒，週四下午前裝箱。', 'u-vol1', 'review', 1, {
      feedback: [{ id: uid(), by: 'u-vol1', kind: 'feedback', body: '已裝箱放在儲藏室第二層，潤滑液只剩 70，已補寫在箱子上。', at: at(addDays(today, -1), 21) }],
    });
    task('志工培訓簽到表歸檔', '十一月的兩場培訓簽到表掃描後放進共用資料夾。', 'u-vol2', 'done', -2, {
      feedback: [
        { id: uid(), by: 'u-vol2', kind: 'feedback', body: '已掃描歸檔。', at: at(addDays(today, -3), 20) },
        { id: uid(), by: 'u-mgr', kind: 'review', body: '收到，謝謝。', at: at(addDays(today, -2), 14) },
      ],
    });
    task('回覆學校講座邀約', '竹北某高中想在一月辦性別平等講座，請先回信確認日期與人數。', 'u-sw', 'assigned', 3);
    return db;
  }

  let db = null;
  function load() {
    if (db) return db;
    try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { db = null; }
    if (!db || !db.staff) { db = seed(); save(); }
    return db;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { /* 空間不足略過 */ } }
  const byId = (c, id) => load()[c].find((x) => x.id === id) || null;

  /* ---------- 出勤與日誌 ---------- */
  function openShift(staffId) { return load().attendance.find((a) => a.staff_id === staffId && !a.out_at) || null; }
  function clockIn(staffId, place, note) {
    if (openShift(staffId)) throw new Error('已經在上班中，請先下班打卡');
    const rec = { id: uid(), staff_id: staffId, in_at: nowIso(), out_at: null, place: place || '風城部屋', note: note || '' };
    load().attendance.push(rec); save(); return rec;
  }
  function clockOut(staffId, note) {
    const rec = openShift(staffId);
    if (!rec) throw new Error('目前沒有上班紀錄');
    rec.out_at = nowIso(); if (note) rec.note = note; save(); return rec;
  }
  const hours = (a) => (a.out_at ? (new Date(a.out_at) - new Date(a.in_at)) / 36e5 : 0);
  function addLog(staffId, body, date) {
    const rec = { id: uid(), staff_id: staffId, date: date || dayKey(new Date()), body, created_at: nowIso() };
    load().logs.push(rec); save(); return rec;
  }

  /* ---------- 任務 ---------- */
  function createTask(by, t) {
    const rec = { id: uid(), title: t.title, detail: t.detail || '', assignee_id: t.assignee_id, creator_id: by, due: t.due || null, priority: t.priority || 'normal', stage: 'assigned', feedback: [], created_at: nowIso() };
    load().tasks.push(rec); save(); return rec;
  }
  function moveTask(id, by, action, body) {
    const t = byId('tasks', id);
    if (!t) throw new Error('找不到任務');
    const note = (kind, text) => { if (text) t.feedback.push({ id: uid(), by, kind, body: text, at: nowIso() }); };
    if (action === 'accept') { t.stage = 'accepted'; note('feedback', body); }
    else if (action === 'submit') { if (!body) throw new Error('請寫下回饋再送出'); t.stage = 'review'; note('feedback', body); }
    else if (action === 'approve') { t.stage = 'done'; note('review', body || '審核通過'); }
    else if (action === 'return') { if (!body) throw new Error('退回時請寫下要補的地方'); t.stage = 'accepted'; note('return', body); }
    else if (action === 'comment') { note('comment', body); }
    save(); return t;
  }

  /* ---------- 試劑 ---------- */
  function stockByLot() {
    const d = load();
    return d.lots.map((l) => ({ ...l, qty: d.moves.filter((m) => m.lot_id === l.id).reduce((a, m) => a + m.qty, 0) }));
  }
  function stockByKit() {
    const lots = stockByLot();
    const soon = dayKey(addDays(new Date(), 30));
    return KITS.map((k) => {
      const mine = lots.filter((l) => l.kit === k.id && l.qty > 0).sort((a, b) => a.expiry.localeCompare(b.expiry));
      const qty = mine.reduce((a, l) => a + l.qty, 0);
      return { ...k, qty, lots: mine, low: qty < k.min, expiring: mine.filter((l) => l.expiry <= soon) };
    });
  }
  function receiveLot(by, kit, lotNo, expiry, qty, note) {
    if (!kit || !lotNo || !expiry || !(qty > 0)) throw new Error('請填完整的試劑、批號、效期與數量');
    const l = { id: uid(), kit, lot: lotNo, expiry, received_at: nowIso() };
    load().lots.push(l);
    load().moves.push({ id: uid(), kit, lot_id: l.id, qty: Number(qty), reason: '入庫', note: note || '', by, at: nowIso() });
    save(); return l;
  }
  function moveStock(by, lotId, qty, reason, note) {
    const l = byId('lots', lotId);
    if (!l) throw new Error('找不到批號');
    const have = stockByLot().find((x) => x.id === lotId).qty;
    if (qty < 0 && have + qty < 0) throw new Error(`這個批號只剩 ${have}`);
    const rec = { id: uid(), kit: l.kit, lot_id: lotId, qty: Number(qty), reason, note: note || '', by, at: nowIso() };
    load().moves.push(rec); save(); return rec;
  }
  /* 依先到期先用（FEFO）選批號 */
  function pickLot(kit) {
    const k = stockByKit().find((x) => x.id === kit);
    return k && k.lots[0] ? k.lots[0] : null;
  }

  /* ---------- 篩檢 ---------- */
  function addScreening(by, s) {
    const lot = s.lot_id ? stockByLot().find((l) => l.id === s.lot_id) : pickLot(s.kit);
    if (!lot || lot.qty < 1) throw new Error('這種試劑沒有庫存了，請先入庫');
    const rec = {
      id: uid(), code: anonCode(), at: s.at || nowIso(), place: s.place, kit: s.kit, lot_id: lot.id, result: s.result,
      age_band: s.age_band, gender: s.gender, msm: !!s.msm, nationality: s.nationality, first_time: !!s.first_time,
      referral: s.result === 'reactive' ? 'pending' : null, by,
    };
    load().screenings.push(rec);
    load().moves.push({ id: uid(), kit: s.kit, lot_id: lot.id, qty: -1, reason: '篩檢使用', note: rec.code, by, at: rec.at });
    save(); return rec;
  }
  function setReferral(id, status) { const s = byId('screenings', id); if (!s) throw new Error('找不到紀錄'); s.referral = status; save(); return s; }

  /* ---------- 外展 ---------- */
  function joinShift(staffId, shiftId, join) {
    const s = byId('shifts', shiftId);
    if (!s) throw new Error('找不到班表');
    if (join) {
      if (s.volunteers.includes(staffId)) return s;
      if (s.volunteers.length >= s.slots) throw new Error('這一班已經額滿');
      s.volunteers.push(staffId);
    } else s.volunteers = s.volunteers.filter((v) => v !== staffId);
    save(); return s;
  }
  function addShift(s) { const rec = { id: uid(), volunteers: [], lead: s.lead || null, ...s }; load().shifts.push(rec); save(); return rec; }
  function reportOutreach(by, r) {
    if (load().outreach.some((o) => o.shift_id === r.shift_id)) throw new Error('這一班已經回報過了');
    const rec = { id: uid(), by, at: nowIso(), ...r };
    load().outreach.push(rec);
    if (r.self_kits > 0) {
      const lot = pickLot('self');
      if (lot) load().moves.push({ id: uid(), kit: 'self', lot_id: lot.id, qty: -Math.min(r.self_kits, lot.qty), reason: '發放', note: '外展回報', by, at: rec.at });
    }
    save(); return rec;
  }

  /* ---------- 報表（給疾管署／衛福部的定期報表） ----------
   * 欄位依「同志健康社區服務中心」常見的季報項目整理；正式送出前，以當年度計畫核定的報表格式為準。 */
  function report(from, to) {
    const d = load();
    const inRange = (iso) => { const k = dayKey(iso); return k >= from && k <= to; };
    const sc = d.screenings.filter((s) => inRange(s.at));
    const hiv = sc.filter((s) => s.kit !== 'syph');
    const syph = sc.filter((s) => s.kit === 'syph' || s.kit === 'duo');
    const shifts = d.shifts.filter((s) => s.date >= from && s.date <= to);
    const out = d.outreach.filter((o) => shifts.some((s) => s.id === o.shift_id));
    const sum = (arr, k) => arr.reduce((a, x) => a + (Number(x[k]) || 0), 0);
    const count = (arr, f) => arr.filter(f).length;
    const groupBy = (arr, key, keys) => keys.map((k) => [k, count(arr, (x) => x[key] === k)]);
    const moves = d.moves.filter((m) => inRange(m.at));
    return {
      from, to,
      rows: [
        ['HIV 篩檢人次', hiv.length],
        ['　其中初次篩檢', count(hiv, (s) => s.first_time)],
        ['　其中 MSM', count(hiv, (s) => s.msm)],
        ['HIV 初篩陽性', count(hiv, (s) => s.result === 'reactive')],
        ['　已轉介確認檢驗', count(hiv, (s) => ['referred', 'confirmed_pos', 'confirmed_neg'].includes(s.referral))],
        ['　確診陽性', count(hiv, (s) => s.referral === 'confirmed_pos')],
        ['梅毒篩檢人次', syph.length],
        ['梅毒初篩陽性', count(syph, (s) => s.result === 'reactive')],
        ['無效需重驗', count(sc, (s) => s.result === 'invalid')],
        ['外展場次', shifts.filter((s) => out.some((o) => o.shift_id === s.id)).length],
        ['外展衛教人次', sum(out, 'educated')],
        ['外展篩檢人次', sum(out, 'screened')],
        ['保險套發放（個）', sum(out, 'condoms')],
        ['潤滑液發放（個）', sum(out, 'lube')],
        ['自我篩檢試劑發放（盒）', -moves.filter((m) => m.kit === 'self' && m.reason === '發放').reduce((a, m) => a + m.qty, 0)],
      ],
      byAge: groupBy(hiv, 'age_band', AGE_BANDS),
      byGender: groupBy(hiv, 'gender', GENDERS),
      byNationality: groupBy(hiv, 'nationality', ['本國', '外籍']),
      byPlace: PLACES.map((p) => [p, count(sc, (s) => s.place === p)]),
      kits: KITS.map((k) => {
        const m = moves.filter((x) => x.kit === k.id);
        const qIn = m.filter((x) => x.qty > 0).reduce((a, x) => a + x.qty, 0);
        const used = -m.filter((x) => x.reason === '篩檢使用' || x.reason === '發放').reduce((a, x) => a + x.qty, 0);
        const scrap = -m.filter((x) => x.reason === '報廢').reduce((a, x) => a + x.qty, 0);
        const now = stockByKit().find((x) => x.id === k.id).qty;
        return [k.name, qIn, used, scrap, now];
      }),
    };
  }
  function reportCsv(r) {
    const lines = [[`風城部屋 服務統計 ${r.from} 至 ${r.to}`], [], ['項目', '數量'], ...r.rows.map(([a, b]) => [a.trim(), b]), [],
      ['HIV 篩檢年齡層', '人次'], ...r.byAge, [], ['HIV 篩檢性別', '人次'], ...r.byGender, [], ['國籍', '人次'], ...r.byNationality, [],
      ['篩檢地點', '人次'], ...r.byPlace, [], ['試劑', '本期入庫', '本期使用／發放', '本期報廢', '目前庫存'], ...r.kits];
    return '\ufeff' + lines.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  }

  function reset() { localStorage.removeItem(KEY); db = null; load(); }

  global.FCH_OFFICE = {
    ROLES, KITS, RESULTS, REFERRAL, AGE_BANDS, GENDERS, STAGES, PLACES,
    load, save, byId, dayKey, addDays, reset,
    openShift, clockIn, clockOut, hours, addLog,
    createTask, moveTask,
    stockByLot, stockByKit, receiveLot, moveStock, pickLot,
    addScreening, setReferral,
    joinShift, addShift, reportOutreach,
    report, reportCsv,
  };
})(window);
