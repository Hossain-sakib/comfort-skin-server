import { getConfig } from './config.ts';
import { migrate, openDatabase } from './db.ts';

const db = openDatabase(getConfig().databasePath);
try {
  migrate(db);
  console.log('Database migrations applied.');
} finally {
  db.close();
}
