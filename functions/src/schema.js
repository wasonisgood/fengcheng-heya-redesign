'use strict';
/**
 * 欄位驗證與集合定義。
 * 不引入外部 validator 套件，規則一目了然，方便審閱隱私與資料最小化。
 */

const TW_ID_PATTERN = /\b[A-Z][12]\d{8}\b/; // 台灣身分證字號格式：提醒使用者勿填寫
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[0-9+\-() ]{6,20}$/;

function fail(errors, field, msg) {
  errors.push({ field, message: msg });
}

/**
 * @param {object} rules  { field: { type, required, max, min, values, format } }
 * @param {object} body
 * @returns {{ ok: boolean, value: object, errors: Array }}
 */
function validate(rules, body, options = {}) {
  const partial = Boolean(options.partial); // PATCH：不檢查必填、不套用預設值
  const errors = [];
  const value = {};
  const input = body && typeof body === 'object' ? body : {};

  for (const [field, rule] of Object.entries(rules)) {
    let v = input[field];
    const empty = v === undefined || v === null || v === '';

    if (empty) {
      if (partial) continue;
      if (rule.required) { fail(errors, field, '必填'); continue; }
      if (rule.default !== undefined) value[field] = rule.default;
      continue;
    }

    switch (rule.type) {
      case 'string': {
        if (typeof v !== 'string') { fail(errors, field, '須為文字'); break; }
        v = v.trim();
        if (rule.max && v.length > rule.max) { fail(errors, field, `長度不可超過 ${rule.max} 字`); break; }
        if (rule.format === 'email' && !EMAIL_PATTERN.test(v)) { fail(errors, field, 'Email 格式不正確'); break; }
        if (rule.format === 'phone' && !PHONE_PATTERN.test(v)) { fail(errors, field, '電話格式不正確'); break; }
        if (rule.format === 'contact' && !(v.includes('@') ? (EMAIL_PATTERN.test(v) && v.length <= 120) : PHONE_PATTERN.test(v))) { fail(errors, field, '聯絡方式請填手機號碼或 Email'); break; }
        if (rule.noNationalId && TW_ID_PATTERN.test(v)) { fail(errors, field, '請勿填寫身分證字號等身分資訊'); break; }
        value[field] = v;
        break;
      }
      case 'number': {
        const n = typeof v === 'string' ? Number(v) : v;
        if (typeof n !== 'number' || Number.isNaN(n)) { fail(errors, field, '須為數字'); break; }
        if (rule.min !== undefined && n < rule.min) { fail(errors, field, `不可小於 ${rule.min}`); break; }
        if (rule.max !== undefined && n > rule.max) { fail(errors, field, `不可大於 ${rule.max}`); break; }
        value[field] = n;
        break;
      }
      case 'boolean':
        value[field] = v === true || v === 'true';
        break;
      case 'enum':
        if (!rule.values.includes(v)) { fail(errors, field, `須為 ${rule.values.join(' / ')} 其中之一`); break; }
        value[field] = v;
        break;
      case 'datetime': {
        const d = new Date(v);
        if (Number.isNaN(d.getTime())) { fail(errors, field, '時間格式不正確（請用 ISO 8601）'); break; }
        value[field] = d.toISOString();
        break;
      }
      case 'string[]':
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) { fail(errors, field, '須為文字陣列'); break; }
        value[field] = v.slice(0, 20).map((x) => x.trim()).filter(Boolean);
        break;
      case 'any':
        value[field] = v;
        break;
      default:
        fail(errors, field, '未知型別');
    }
  }
  return { ok: errors.length === 0, value, errors };
}

const CATEGORY_TESTING = ['testing', 'peer_group', 'talk', 'other'];

/** 各集合的寫入規則（後台 CRUD 與公開 API 皆使用） */
const RULES = {
  posts: {
    type: { type: 'enum', values: ['announcement', 'press', 'report', 'column'], required: true },
    title: { type: 'string', required: true, max: 200 },
    body: { type: 'string', max: 20000 },
    tags: { type: 'string[]' },
    status: { type: 'enum', values: ['draft', 'published', 'archived'], default: 'draft' },
    published_at: { type: 'datetime' },
    source_href: { type: 'string', max: 500 },
  },
  events: {
    title: { type: 'string', required: true, max: 200 },
    category: { type: 'enum', values: CATEGORY_TESTING, default: 'other' },
    starts_at: { type: 'datetime', required: true },
    ends_at: { type: 'datetime' },
    location: { type: 'string', max: 200 },
    capacity: { type: 'number', min: 0, max: 5000, default: 0 },
    summary: { type: 'string', max: 1000 },
    status: { type: 'enum', values: ['draft', 'published', 'cancelled'], default: 'published' },
  },
  rsvps: {
    event_id: { type: 'string', required: true, max: 64 },
    alias: { type: 'string', required: true, max: 30, noNationalId: true },
    contact: { type: 'string', max: 120, format: 'contact', noNationalId: true },
    status: { type: 'enum', values: ['confirmed', 'waitlist', 'cancelled'], default: 'confirmed' },
  },
  testing_locations: {
    name: { type: 'string', required: true, max: 100 },
    address: { type: 'string', max: 200 },
    accessible: { type: 'boolean', default: false },
    active: { type: 'boolean', default: true },
  },
  testing_slots: {
    location_id: { type: 'string', required: true, max: 64 },
    starts_at: { type: 'datetime', required: true },
    capacity: { type: 'number', min: 1, max: 50, required: true },
    booked: { type: 'number', min: 0, default: 0 },
  },
  appointments: {
    slot_id: { type: 'string', required: true, max: 64 },
    code: { type: 'string', max: 20 },
    alias: { type: 'string', max: 30, noNationalId: true },
    contact: { type: 'string', max: 120, format: 'contact', noNationalId: true },
    consent_reminder: { type: 'boolean', default: false },
    note: { type: 'string', max: 200, noNationalId: true },
    status: { type: 'enum', values: ['booked', 'cancelled', 'completed', 'no_show'], default: 'booked' },
  },
  consultations: {
    topic: { type: 'enum', values: ['health', 'testing', 'relationship', 'family', 'legal', 'other'], required: true },
    message: { type: 'string', required: true, max: 2000, noNationalId: true },
    contact: { type: 'string', max: 120, format: 'contact', noNationalId: true },
    status: { type: 'enum', values: ['new', 'in_progress', 'replied', 'closed'], default: 'new' },
  },
  products: {
    name: { type: 'string', required: true, max: 100 },
    price: { type: 'number', min: 0, max: 100000, required: true },
    stock: { type: 'number', min: 0, max: 100000, default: 0 },
    description: { type: 'string', max: 500 },
    active: { type: 'boolean', default: true },
  },
  orders: {
    items: { type: 'any', required: true },
    contact: { type: 'string', required: true, max: 120, format: 'contact', noNationalId: true },
    pickup: { type: 'enum', values: ['pickup', 'delivery'], default: 'pickup' },
    name: { type: 'string', max: 40, noNationalId: true },
    address: { type: 'string', max: 200, noNationalId: true },
    payment: { type: 'enum', values: ['cash', 'online', 'transfer'], default: 'cash' },
    transfer_last5: { type: 'string', max: 5 },
    note: { type: 'string', max: 300, noNationalId: true },
    status: { type: 'enum', values: ['pending', 'paid', 'shipped', 'cancelled'], default: 'pending' },
    total: { type: 'number', min: 0 },
  },
  groups: {
    name: { type: 'string', required: true, max: 100 },
    schedule: { type: 'string', max: 100 },
    format: { type: 'string', max: 50 },
    capacity: { type: 'number', min: 0, max: 1000, default: 0 },
    description: { type: 'string', max: 1000 },
    signup_count: { type: 'number', min: 0, default: 0 },
  },
  group_signups: {
    group_id: { type: 'string', required: true, max: 64 },
    alias: { type: 'string', required: true, max: 30, noNationalId: true },
    contact: { type: 'string', max: 120, format: 'contact', noNationalId: true },
    status: { type: 'enum', values: ['pending', 'accepted', 'waitlist', 'declined'], default: 'pending' },
  },
  resources: {
    title: { type: 'string', required: true, max: 200 },
    tags: { type: 'string[]' },
    reading_minutes: { type: 'number', min: 1, max: 120, default: 3 },
    summary: { type: 'string', max: 500 },
    body: { type: 'string', max: 20000 },
    status: { type: 'enum', values: ['draft', 'published'], default: 'draft' },
  },
  links: {
    name: { type: 'string', required: true, max: 100 },
    href: { type: 'string', max: 500 },
    category: { type: 'string', max: 50 },
  },
  outreach: {
    month: { type: 'string', required: true, max: 7 },
    region: { type: 'string', required: true, max: 20 },
    location: { type: 'string', required: true, max: 200 },
    dates: { type: 'string[]' },
    note: { type: 'string', max: 300 },
  },
  subscribers: {
    email: { type: 'string', required: true, max: 120, format: 'email' },
    status: { type: 'enum', values: ['pending', 'confirmed', 'unsubscribed'], default: 'pending' },
  },
  contacts: {
    name: { type: 'string', max: 50, noNationalId: true },
    email: { type: 'string', max: 120, format: 'email' },
    message: { type: 'string', required: true, max: 2000, noNationalId: true },
    status: { type: 'enum', values: ['new', 'handled'], default: 'new' },
  },
};

/** 後台可管理的集合與所屬權限角色 */
const ADMIN_COLLECTIONS = {
  posts: ['admin', 'editor'],
  events: ['admin', 'editor'],
  testing_locations: ['admin', 'editor'],
  testing_slots: ['admin', 'editor'],
  products: ['admin', 'editor'],
  groups: ['admin', 'editor'],
  resources: ['admin', 'editor'],
  links: ['admin', 'editor'],
  outreach: ['admin', 'editor'],
  appointments: ['admin', 'counselor'],
  consultations: ['admin', 'counselor'],
  group_signups: ['admin', 'counselor'],
  contacts: ['admin', 'counselor'],
  orders: ['admin', 'editor'],
  subscribers: ['admin'],
  rsvps: ['admin', 'editor'],
};

module.exports = { validate, RULES, ADMIN_COLLECTIONS, TW_ID_PATTERN };
