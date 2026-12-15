'use strict';
const path = require('path');
const { createApp } = require('./app');

const port = Number(process.env.PORT) || 8787;
const dbFile = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'db.json');

const app = createApp({ dbFile });
app.listen(port, () => {
  console.log(`[fengcheng-heya-api] listening on http://localhost:${port}/api/v1`);
  console.log(`[fengcheng-heya-api] data file: ${dbFile}`);
  if (!process.env.ADMIN_TOKENS) console.log('[fengcheng-heya-api] 警告：未設定 ADMIN_TOKENS，後台將全部拒絕存取');
});
