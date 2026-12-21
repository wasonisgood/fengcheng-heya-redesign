'use strict';
/**
 * 首次啟動時，把 data/demo/*.json 匯入資料庫（僅在集合為空時）。
 * 之後後台的修改都保存在資料庫中，不會被再次覆蓋。
 */
const path = require('path');
const fs = require('fs');

const DEMO_DIR = path.join(__dirname, '..', 'data', 'demo');

function readDemo(name) {
  return JSON.parse(fs.readFileSync(path.join(DEMO_DIR, name), 'utf8'));
}

async function seedIfEmpty(db, col, items) {
  if (!items.length) return false;
  if (!(await db.isEmpty(col))) return false;
  for (const item of items) {
    // eslint-disable-next-line no-await-in-loop
    await db.set(col, item.id || require('crypto').randomUUID(), item);
  }
  return true;
}

async function seedDatabase(db) {
  const home = readDemo('homepage.json');
  const feat = readDemo('features.json');

  const toPost = (type, arr, prefix) => arr.map((a) => ({
    id: `${prefix}-${a.id}`, type, title: a.title, body: '',
    tags: [], status: 'published', published_at: null, source_href: a.href,
  }));

  const posts = [
    ...toPost('announcement', home.announcements, 'ann'),
    ...toPost('press', home.press_releases, 'press'),
    ...toPost('report', home.reports, 'report'),
  ];
  const links = home.partner_links.map((l, i) => ({
    id: `link-${i + 1}`, name: l.name, href: l.href || '', category: '友善連結',
  }));

  await seedIfEmpty(db, 'posts', posts);
  await seedIfEmpty(db, 'links', links);
  await seedIfEmpty(db, 'events', feat.events.map((e) => ({ ...e, status: 'published' })));
  await seedIfEmpty(db, 'testing_locations', feat.testing_locations.map((l) => ({ ...l, active: true })));
  await seedIfEmpty(db, 'testing_slots', feat.testing_slots);
  await seedIfEmpty(db, 'outreach', feat.outreach);
  await seedIfEmpty(db, 'products', feat.products.map((p) => ({ ...p, active: true })));
  await seedIfEmpty(db, 'groups', feat.groups);
  await seedIfEmpty(db, 'resources', feat.resources.map((r) => ({ ...r, status: 'published', body: '' })));
  await seedIfEmpty(db, 'site_settings', [{
    id: 'site',
    site: home.site,
    navigation: home.navigation,
    banners: home.banners,
    hotlines: home.hotlines,
    footer: home.footer,
    demo_source: home._meta.source_url,
    demo_captured_at: home._meta.captured_at,
  }]);
}

module.exports = { seedDatabase, readDemo };
