/* 從 GisneyLand 正式站（gisneyland/gisneyland.github.io）的 _data/i18n.json
 * 抽出「篩檢前自我檢視」用到的字串，產生 js/prep-i18n.js。
 * 用法：node tools/build-prep-i18n.cjs <path-to>/_data/i18n.json */
const fs = require('fs');
const path = require('path');
const src = process.argv[2];
if (!src) { console.error('usage: node tools/build-prep-i18n.cjs <i18n.json>'); process.exit(1); }
const j = JSON.parse(fs.readFileSync(src, 'utf8'));
const KEYS = ['title', 'notice_title', 'notice_paragraph', 'risk_title', 'risk_relationship_title', 'risk_substance_title', 'risk_condition_title',
  'frequency_sex', 'frequency_condom', 'frequency_closed_relationship', 'no_fixed_partner', 'relationship_aids_question',
  'frequency_online_dating', 'frequency_public_dating', 'frequency_sex_work', 'frequency_sex_consumption',
  'frequency_alcohol', 'frequency_drug', 'usage_drug', 'frequency_drug_now', 'frequency_std',
  'frequency_screening', 'frequency_screening_never', 'frequency_screening_oftenly', 'frequency_screening_regularly', 'last_screening',
  'frequency_pep', 'frequency_pep_willingness', 'frequency_prep', 'frequency_prep_willingness',
  'true', 'false', 'unknown', 'question_next', 'handoff_screening', 'screening_answer_title', 'consent_screening', 'consent_needle', 'language'];
const rows = {};
for (const k of KEYS) {
  if (!j.rows[k]) throw new Error(`missing key ${k}`);
  rows[k] = j.rows[k];
}
const out = `/* 由 tools/build-prep-i18n.cjs 從 GisneyLand 正式站的 _data/i18n.json 產生，請勿手動修改。 */
window.PREP_I18N = ${JSON.stringify({ locales: j.locales, rows }, null, 0)};
`;
fs.writeFileSync(path.join(__dirname, '..', 'js', 'prep-i18n.js'), out);
console.log('wrote js/prep-i18n.js', KEYS.length, 'keys x', j.locales.length, 'locales');
