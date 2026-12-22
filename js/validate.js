/* 前端表單防呆（第一層）。
 * 伺服器端會再驗證一次（第二層），兩邊規則一致；這裡的目的是讓使用者在送出前就看到錯誤，
 * 並避免誤把身分證字號、過長內容或不合法的代碼送到後端。
 * 錯誤物件的形狀與伺服器相同：{ status: 400, data: { error, message, errors } }。
 */
(function (global) {
  'use strict';

  const NATIONAL_ID = /\b[A-Z][12]\d{8}\b/;
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const PHONE = /^[0-9+\-() ]{6,20}$/;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
  const CODES = {
    appointment: /^A-[A-Z2-9]{6}$/,
    consultation: /^C-[A-Z2-9]{6}$/,
  };

  function fail(message, field) {
    const err = new Error(message);
    err.status = 400;
    err.data = {
      error: 'invalid_argument',
      message,
      errors: field ? [{ field, message }] : [],
    };
    return err;
  }

  function text(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  /** 必填、長度上限、不可含身分證字號 */
  function checkText(value, label, { required = false, max = 200, noNationalId = false } = {}) {
    const v = text(value);
    if (!v) {
      if (required) throw fail(`${label}為必填`, label);
      return '';
    }
    if (v.length > max) throw fail(`${label}不可超過 ${max} 字`, label);
    if (noNationalId && NATIONAL_ID.test(v)) {
      throw fail('請勿填寫身分證字號等身分資訊，我們不需要這些資料', label);
    }
    return v;
  }

  function checkPhone(value, label = '聯絡電話') {
    const v = text(value);
    if (!v) return '';
    if (!PHONE.test(v)) throw fail(`${label}格式不正確（請填寫數字，可含 + - ( ) 與空格）`, 'contact');
    return v;
  }

  /** 聯絡方式可以是手機或 Email：有 @ 就當 Email 檢查，否則當手機檢查（不再強迫手機） */
  function checkContact(value, label = '聯絡方式') {
    const v = text(value);
    if (!v) return '';
    if (v.includes('@')) {
      if (!EMAIL.test(v) || v.length > 120) throw fail(`${label}的 Email 格式不正確`, 'contact');
      return v.toLowerCase();
    }
    if (!PHONE.test(v)) throw fail(`${label}格式不正確（請填手機號碼或 Email）`, 'contact');
    return v;
  }

  function checkEmail(value, { required = false, label = 'Email' } = {}) {
    const v = text(value);
    if (!v) {
      if (required) throw fail(`${label}為必填`, 'email');
      return '';
    }
    if (!EMAIL.test(v) || v.length > 120) throw fail(`${label}格式不正確`, 'email');
    return v;
  }

  function checkCode(value, kind, label) {
    const v = text(value).toUpperCase();
    if (!CODES[kind].test(v)) throw fail(`${label}格式不正確，請確認後再輸入`, label);
    return v;
  }

  function checkSafeId(value, label) {
    if (typeof value !== 'string' || !SAFE_ID.test(value)) throw fail(`${label}格式不正確`, label);
    return value;
  }

  function checkDate(value, label = '日期') {
    if (!DATE.test(String(value || ''))) throw fail(`${label}格式應為 YYYY-MM-DD`, label);
    return value;
  }

  const V = {
    /** 篩檢預約 */
    appointment(body) {
      checkSafeId(body.slot_id, '時段');
      return {
        slot_id: body.slot_id,
        alias: checkText(body.alias, '暱稱', { max: 30, noNationalId: true }),
        contact: checkContact(body.contact),
        consent_reminder: Boolean(body.consent_reminder),
        note: checkText(body.note, '備註', { max: 200, noNationalId: true }),
      };
    },

    /** 活動報名 */
    rsvp(body) {
      return {
        alias: checkText(body.alias, '暱稱', { required: true, max: 30, noNationalId: true }),
        contact: checkContact(body.contact),
      };
    },

    /** 團體報名 */
    signup(body) {
      return {
        alias: checkText(body.alias, '暱稱', { required: true, max: 30, noNationalId: true }),
        contact: checkContact(body.contact),
      };
    },

    /** 諮詢 */
    consult(body) {
      const topics = ['health', 'testing', 'relationship', 'family', 'legal', 'other'];
      if (!topics.includes(body.topic)) throw fail('請選擇諮詢主題', 'topic');
      return {
        topic: body.topic,
        message: checkText(body.message, '諮詢內容', { required: true, max: 2000, noNationalId: true }),
        contact: checkContact(body.contact),
      };
    },

    /** 商店訂單 */
    order(body) {
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length < 1) throw fail('購物車是空的', 'items');
      if (items.length > 20) throw fail('單筆訂單最多 20 項商品', 'items');
      const merged = new Map();
      for (const it of items) {
        if (!it || !SAFE_ID.test(String(it.product_id || ''))) throw fail('商品資料有誤，請重新加入購物車', 'items');
        const qty = Number(it.qty);
        if (!Number.isInteger(qty) || qty < 1 || qty > 10) throw fail('每項數量需為 1–10', 'items');
        merged.set(it.product_id, (merged.get(it.product_id) || 0) + qty);
      }
      const contact = checkContact(body.contact);
      if (!contact) throw fail('請填寫聯絡手機或 Email', 'contact');
      const pickup = body.pickup === 'delivery' ? 'delivery' : 'pickup';
      const payment = ['cash', 'online', 'transfer'].includes(body.payment) ? body.payment : 'cash';
      const address = checkText(body.address, '寄送地址', { max: 200, noNationalId: true });
      if (pickup === 'delivery' && !address) throw fail('郵寄或超商取貨請填寫寄送地址或門市', 'address');
      const last5 = text(body.transfer_last5);
      if (payment === 'transfer' && !/^\d{5}$/.test(last5)) throw fail('選擇轉帳請填寫帳號後五碼', 'transfer_last5');
      return {
        items: [...merged].map(([product_id, qty]) => ({ product_id, qty })),
        contact,
        name: checkText(body.name, '稱謂', { max: 40, noNationalId: true }),
        pickup,
        address,
        payment,
        transfer_last5: payment === 'transfer' ? last5 : '',
        note: checkText(body.note, '備註', { max: 300, noNationalId: true }),
      };
    },

    /** 電子報 */
    subscribe(body) {
      return { email: checkEmail(body.email, { required: true }) };
    },

    /** 聯絡表單（稱呼與 Email 選填，但至少要有訊息） */
    contact(body) {
      return {
        name: checkText(body.name, '稱呼', { max: 50, noNationalId: true }),
        email: checkEmail(body.email),
        message: checkText(body.message, '訊息', { required: true, max: 2000, noNationalId: true }),
      };
    },

    code: checkCode,
    safeId: checkSafeId,
    date: checkDate,
    email: checkEmail,
    phone: checkPhone,
    text: checkText,
  };

  global.FCHValidate = V;
})(window);
