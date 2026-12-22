'use strict';
/** 聯絡方式欄位：手機與 Email 都可以，格式錯誤才擋下。 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validate, RULES } = require('../src/schema');

const appt = (contact) => validate(RULES.appointments, { slot_id: 's1', alias: '小綠', contact, consent_reminder: false, note: '' }, { partial: true });

test('聯絡方式可以是手機', () => {
  const r = appt('0912-345-678');
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test('聯絡方式可以是 Email（不再強迫手機）', () => {
  const r = appt('Ann@Example.test');
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test('聯絡方式格式錯誤會被擋下', () => {
  assert.equal(appt('abc@').ok, false);
  assert.equal(appt('12').ok, false);
});
