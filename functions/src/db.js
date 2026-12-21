'use strict';
/**
 * 資料層。提供兩個實作，介面完全相同：
 *   - FirestoreDb：正式環境，使用 Cloud Firestore。
 *   - MemoryDb：  測試用，行為與 Firestore 一致（含交易與唯一性檢查）。
 *
 * 規則：
 *   - 需要「唯一代碼」的資料（預約 A-、諮詢 C-、訂單 O-）直接用代碼當文件 ID，
 *     以 create() 保證唯一，衝突時由呼叫端重試。
 *   - 名額、庫存等計數的讀寫一律放在 runTx() 交易中，避免併發超賣。
 *   - 交易內必須先讀取、後寫入（Firestore 的限制）。tx.insert / tx.update 為同步排入寫入佇列。
 */
const crypto = require('crypto');

class HttpError extends Error {
  constructor(status, code, message, errors) {
    super(message);
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

const nowIso = () => new Date().toISOString();
const clone = (x) => JSON.parse(JSON.stringify(x));
const strip = (data) => {
  const { id, ...rest } = data || {};
  return rest;
};

function isAlreadyExists(e) {
  return Boolean(e && (e.code === 6 || e.code === 'already-exists' || e.alreadyExists));
}

function docToRecord(snap) {
  return { id: snap.id, ...snap.data() };
}

// ---------------------------------------------------------------------------
// Firestore
// ---------------------------------------------------------------------------
class FirestoreDb {
  constructor(firestore) {
    this.fs = firestore;
  }

  ref(col, id) {
    return this.fs.collection(col).doc(String(id));
  }

  async get(col, id) {
    if (id === undefined || id === null || id === '') return null;
    const snap = await this.ref(col, id).get();
    return snap.exists ? docToRecord(snap) : null;
  }

  async list(col) {
    const snap = await this.fs.collection(col).get();
    return snap.docs.map(docToRecord);
  }

  async where(col, field, value) {
    const snap = await this.fs.collection(col).where(field, '==', value).get();
    return snap.docs.map(docToRecord);
  }

  async recent(col, limit) {
    const snap = await this.fs.collection(col).orderBy('created_at', 'desc').limit(limit).get();
    return snap.docs.map(docToRecord);
  }

  async isEmpty(col) {
    const snap = await this.fs.collection(col).limit(1).get();
    return snap.empty;
  }

  async insert(col, data, id) {
    const now = nowIso();
    const docId = id ? String(id) : crypto.randomUUID();
    const rec = { ...strip(data), created_at: now, updated_at: now };
    await this.ref(col, docId).create(rec);
    return { id: docId, ...rec };
  }

  /** 寫入固定 ID（用於種子資料，會覆蓋既有文件）。 */
  async set(col, id, data) {
    const now = nowIso();
    const rec = { ...strip(data), created_at: data.created_at || now, updated_at: now };
    await this.ref(col, id).set(rec);
    return { id: String(id), ...rec };
  }

  async update(col, id, patch) {
    const ref = this.ref(col, id);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const rec = { ...strip(patch), updated_at: nowIso() };
    await ref.update(rec);
    return { ...docToRecord(snap), ...rec };
  }

  async remove(col, id) {
    const ref = this.ref(col, id);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  runTx(fn) {
    return this.fs.runTransaction((t) => fn(new FirestoreTx(this, t)));
  }
}

class FirestoreTx {
  constructor(db, t) {
    this.db = db;
    this.t = t;
  }

  async get(col, id) {
    if (id === undefined || id === null || id === '') return null;
    const snap = await this.t.get(this.db.ref(col, id));
    return snap.exists ? docToRecord(snap) : null;
  }

  async where(col, field, value) {
    const snap = await this.t.get(this.db.fs.collection(col).where(field, '==', value));
    return snap.docs.map(docToRecord);
  }

  insert(col, data, id) {
    const now = nowIso();
    const docId = id ? String(id) : crypto.randomUUID();
    const rec = { ...strip(data), created_at: now, updated_at: now };
    this.t.create(this.db.ref(col, docId), rec);
    return { id: docId, ...rec };
  }

  update(col, id, patch) {
    const rec = { ...strip(patch), updated_at: nowIso() };
    this.t.update(this.db.ref(col, id), rec);
    return { id: String(id), ...rec };
  }
}

// ---------------------------------------------------------------------------
// Memory（測試用）
// ---------------------------------------------------------------------------
class MemoryDb {
  constructor() {
    this.cols = new Map();
  }

  col(name) {
    if (!this.cols.has(name)) this.cols.set(name, new Map());
    return this.cols.get(name);
  }

  async get(col, id) {
    if (id === undefined || id === null || id === '') return null;
    const d = this.col(col).get(String(id));
    return d ? clone(d) : null;
  }

  async list(col) {
    return [...this.col(col).values()].map(clone);
  }

  async where(col, field, value) {
    return (await this.list(col)).filter((d) => d[field] === value);
  }

  async recent(col, limit) {
    return (await this.list(col))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, limit);
  }

  async isEmpty(col) {
    return this.col(col).size === 0;
  }

  async insert(col, data, id) {
    return memInsert(this, col, data, id);
  }

  async set(col, id, data) {
    const now = nowIso();
    const rec = { id: String(id), ...strip(data), created_at: data.created_at || now, updated_at: now };
    this.col(col).set(String(id), clone(rec));
    return clone(rec);
  }

  async update(col, id, patch) {
    return memUpdate(this, col, id, patch);
  }

  async remove(col, id) {
    return this.col(col).delete(String(id));
  }

  async runTx(fn) {
    return fn(new MemoryTx(this));
  }
}

function memInsert(db, col, data, id) {
  const now = nowIso();
  const docId = id ? String(id) : crypto.randomUUID();
  if (db.col(col).has(docId)) {
    throw Object.assign(new Error(`${col}/${docId} already exists`), { code: 'already-exists' });
  }
  const rec = { id: docId, ...strip(data), created_at: now, updated_at: now };
  db.col(col).set(docId, clone(rec));
  return clone(rec);
}

function memUpdate(db, col, id, patch) {
  const d = db.col(col).get(String(id));
  if (!d) return null;
  const rec = { ...d, ...strip(patch), updated_at: nowIso() };
  db.col(col).set(String(id), clone(rec));
  return clone(rec);
}

class MemoryTx {
  constructor(db) {
    this.db = db;
  }

  get(col, id) {
    return this.db.get(col, id);
  }

  where(col, field, value) {
    return this.db.where(col, field, value);
  }

  insert(col, data, id) {
    return memInsert(this.db, col, data, id);
  }

  update(col, id, patch) {
    return memUpdate(this.db, col, id, patch);
  }
}

module.exports = { FirestoreDb, MemoryDb, HttpError, isAlreadyExists };
