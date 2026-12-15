'use strict';
/**
 * 首次啟動時，把 data/demo/*.json 匯入資料庫。
 * 之後後台的修改會保存在資料庫中，不會被再次覆蓋（seedIfEmpty）。
 */
const path = require('path');
const fs = require('fs');

const DEMO_DIR = path.join(__dirname, '..', '..', 'data', 'demo');

function readDemo(name) {
  return JSON.parse(fs.readFileSync(path.join(DEMO_DIR, name), 'utf8'));
}

function seedDatabase(store) {
  const home = readDemo('homepage.json');
  const feat = readDemo('features.json');

  const posts = [
    ...home.announcements.map((a) => ({
      id: `ann-${a.id}`, type: 'announcement', title: a.title, body: '',
      tags: [], status: 'published', published_at: null, source_href: a.href,
    })),
    ...home.press_releases.map((p) => ({
      id: `press-${p.id}`, type: 'press', title: p.title, body: '',
      tags: [], status: 'published', published_at: null, source_href: p.href,
    })),
    ...home.reports.map((r) => ({
      id: `report-${r.id}`, type: 'report', title: r.title, body: '',
      tags: [], status: 'published', published_at: null, source_href: r.href,
    })),
  ];

  const links = home.partner_links.map((l, i) => ({
    id: `link-${i + 1}`, name: l.name, href: l.href || '', category: '友善連結',
  }));

  store.seedIfEmpty('posts', posts);
  store.seedIfEmpty('links', links);
  store.seedIfEmpty('events', feat.events.map((e) => ({ ...e, status: 'published' })));
  store.seedIfEmpty('testing_locations', feat.testing_locations.map((l) => ({ ...l, active: true })));
  store.seedIfEmpty('testing_slots', feat.testing_slots);
  store.seedIfEmpty('outreach', feat.outreach);
  store.seedIfEmpty('products', feat.products.map((p) => ({ ...p, active: true })));
  store.seedIfEmpty('groups', feat.groups);
  store.seedIfEmpty('resources', feat.resources.map((r) => ({ ...r, status: 'published', body: '' })));

  // 單一站台設定（導覽、專線、頁尾），只讀
  store.seedIfEmpty('site_settings', [{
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
