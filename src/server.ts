import { createApp } from './app.ts';
import { createBackofficeRouter } from './backoffice.ts';
import { getConfig } from './config.ts';
import { migrate, openDatabase } from './db.ts';
import { createPromotionRouter } from './promotions.ts';
import { expireReservations } from './stock.ts';
import { createWholesaleRouter } from './wholesale.ts';

const config = getConfig();
const db = openDatabase(config.databasePath);
migrate(db);
expireReservations(db);
const app = createApp(db, config, [createBackofficeRouter(db), createPromotionRouter(db), createWholesaleRouter(db, config)]);
const server = app.listen(config.port, config.host, () => {
  console.log(`Comfort Skin API listening on http://${config.host}:${config.port}`);
});

const timer = setInterval(() => {
  try { expireReservations(db); } catch (error) { console.error('Could not release expired reservations', error); }
}, 60_000);
timer.unref();

function close() {
  clearInterval(timer);
  server.close((error) => {
    db.close();
    if (error) process.exitCode = 1;
  });
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
