'use strict';
/**
 * 簡易 JSON 檔案儲存層（示範用）。
 * 正式上線建議替換為 PostgreSQL / Supabase，介面保持相同即可。
 * 每次寫入都會同步落地到檔案（先寫暫存檔再 rename，避免寫一半損毀）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Store {
  constructor(file) {
    this.file = file;
    this.state = { collections: {} };
    if (file && fs.existsSync(file)) {
      this.state = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.state.collections = this.state.collections || {};
    }
  }

  persist() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  list(name) {
    if (!this.state.collections[name]) this.state.collections[name] = [];
    return this.state.collections[name];
  }

  count(name) {
    return this.list(name).length;
  }

  get(name, id) {
    return this.list(name).find((d) => d.id === id) || null;
  }

  find(name, predicate) {
    return this.list(name).filter(predicate);
  }

  insert(name, doc) {
    const now = new Date().toISOString();
    const record = {
      id: doc.id || crypto.randomUUID(),
      created_at: now,
      updated_at: now,
      ...doc,
    };
    this.list(name).push(record);
    this.persist();
    return record;
  }

  update(name, id, patch) {
    const doc = this.get(name, id);
    if (!doc) return null;
    Object.assign(doc, patch, { updated_at: new Date().toISOString() });
    this.persist();
    return doc;
  }

  remove(name, id) {
    const list = this.list(name);
    const idx = list.findIndex((d) => d.id === id);
    if (idx === -1) return false;
    list.splice(idx, 1);
    this.persist();
    return true;
  }

  /** 只有在集合為空時才匯入（seed），避免覆蓋後台已編修的資料。 */
  seedIfEmpty(name, items) {
    if (this.count(name) === 0 && items.length) {
      items.forEach((item) => this.list(name).push({
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...item,
      }));
      this.persist();
      return true;
    }
    return false;
  }
}

module.exports = { Store };
