/* 小幫手的問答資料。前台（js/app.js）與後台工作台（js/admin.js）共用。
 * 後台在「小幫手」頁面修改後，存在這台裝置的 localStorage（fch-chat-v1）；
 * 正式上線時應改存在後端，前台再從 API 讀取。
 * 每一則：t 問題、k 關鍵字、a 回答、link／label 帶去的頁面。 */
(function (global) {
  'use strict';
  const KEY = 'fch-chat-v1';
  const DEFAULT = {
    faq: [
    { t: '我剛發生風險行為，怎麼辦？', k: ['PEP', 'pep', '風險', '破掉', '破了', '72', '沒戴', '沒有戴'], a: '如果還在 72 小時內，請盡快到醫院急診或感染科詢問 PEP（暴露後預防性投藥），越早越好。不確定去哪裡，可以撥 1922。', link: '#/pep', label: '看 PEP 怎麼做' },
    { t: '什麼時候驗才準？', k: ['空窗', '準', '多久', '幾週', '什麼時候驗'], a: '依試劑不同，空窗期約 3 到 12 週。輸入日期就能算出建議的複驗日。', link: '#/testing/timing', label: '算空窗期' },
    { t: '怎麼預約篩檢？', k: ['篩檢', '預約', '快篩', '怎麼驗'], a: '到「預約篩檢」選地點、日期與時段，只要一個暱稱，完成後會拿到匿名代碼。外展場次不用預約。', link: '#/testing/book', label: '預約篩檢' },
    { t: '可以取消或改期嗎？', k: ['取消', '改期', '退掉'], a: '用預約代碼就能取消，名額會釋放給其他人。要改期的話，先取消再重新預約。', link: '#/testing/lookup', label: '查詢或取消預約' },
    { t: '需要實名或身分證嗎？', k: ['匿名', '實名', '身分證', '個資', '隱私', '名字'], a: '不需要。預約代碼與諮詢單號都是隨機產生，聯絡方式是選填。', link: '#/about', label: '隱私承諾' },
    { t: '諮詢送出後怎麼看回覆？', k: ['諮詢', '回覆', '追蹤', '單號'], a: '送出後會拿到單號，在「查諮詢進度」輸入即可。也可以存到「我的」。', link: '#/consult/track', label: '查諮詢進度' },
    { t: '我想認識朋友或參加團體', k: ['朋友', '團體', '活動', '報名', '講座', '藥愛'], a: '互助團體與活動都在「社群」與「行事曆」，報名只要暱稱。', link: '#/community', label: '看社群' },
    { t: '家人跟我出櫃了，我可以怎麼做？', k: ['家人', '爸', '媽', '出櫃', '孩子', '小孩'], a: '先聽、少急著給答案，問「我可以怎麼支持你」。你也可以為自己匿名諮詢。', link: '#/family', label: '給家人與朋友' },
    { t: '義賣小物怎麼買？', k: ['義賣', '購買', '取貨', '運費', '小物', '布章'], a: '在「義賣小物」加入購物車後結帳，可現場取貨或郵寄。示範版本不會收款。', link: '#/store', label: '義賣小物' },
  ],
    crisisWords: /自殺|不想活|輕生|傷害自己|想死|自傷|活不下去/.source,
    crisisText: '如果你現在有立即的危險，請立刻撥打 119。想找人談談，可以撥 1925（安心專線，24 小時）或 1980（張老師）。你不需要一個人撐著。',
    fallback: '我找不到相符的答案。可以換個說法，或用匿名諮詢問工作人員。這個小幫手不是真人，也不做醫療判斷。',
  };
  function getChatConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved && Array.isArray(saved.faq)) return { ...DEFAULT, ...saved };
    } catch (e) { /* 資料壞掉就用預設 */ }
    return JSON.parse(JSON.stringify(DEFAULT));
  }
  function saveChatConfig(cfg) { localStorage.setItem(KEY, JSON.stringify(cfg)); }
  function resetChatConfig() { localStorage.removeItem(KEY); }
  function answer(text, cfg = getChatConfig()) {
    const t = String(text || '').trim();
    if (!t) return { a: '請輸入你想問的問題。' };
    let crisis = null;
    try { crisis = new RegExp(cfg.crisisWords); } catch (e) { crisis = new RegExp(DEFAULT.crisisWords); }
    if (crisis.test(t)) return { a: cfg.crisisText, crisis: true };
    let best = null;
    let bestScore = 0;
    for (const item of cfg.faq) {
      const score = (item.k || []).filter((k) => k && t.toLowerCase().includes(String(k).toLowerCase())).length;
      if (score > bestScore) { best = item; bestScore = score; }
    }
    if (best) return { a: best.a, link: best.link, label: best.label, matched: best.t };
    return { a: cfg.fallback, link: '#/consult', label: '匿名諮詢' };
  }
  global.FCH_CHAT = { getChatConfig, saveChatConfig, resetChatConfig, answer, DEFAULT };
})(window);
