require('dotenv').config();
const fs = require('fs');
const path = require('path');
const app = require('./app');
const { pool } = require('./config/db');
const { runSqlFile } = require('./utils/sql');

const PORT = Number(process.env.PORT || 3000);

(async () => {
  try {
    if (process.argv.includes('--reset-db')) {
      await runSqlFile(pool, path.join(__dirname, 'db', 'schema.sql'));
      await runSqlFile(pool, path.join(__dirname, 'db', 'seed.sql'));
      console.log('[DB] schema & seed applied');
    }

    app.listen(PORT, () => {
      console.log(`Server is running on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Fatal startup error:', err);
    process.exit(1);
  }

})();
