import { storeCatalogMedia } from './catalog/media-storage.ts';
import { createApp } from './app.ts';
import { createBackofficeRouter } from './backoffice/backoffice.ts';
import { getConfig } from './config.ts';
import { migrate, openDatabase } from './db.ts';
import { createPromotionRouter } from './backoffice/promotions.ts';
import { createSalesAnalyticsRouter } from './backoffice/sales-analytics.ts';
import { expireReservations } from './commerce/stock.ts';
import { createWholesaleRouter } from './commerce/wholesale.ts';

const config = getConfig();
const db = openDatabase(config.databasePath);
migrate(db);
storeCatalogMedia(db, config.uploadDir, config.storefrontDir);
expireReservations(db);
const app = createApp(db, config, [
  createBackofficeRouter(db),
  createPromotionRouter(db, config.uploadDir),
  createWholesaleRouter(db, config),
  createSalesAnalyticsRouter(db),
]);
const server = typeof config.port === 'string' ? app.listen(config.port) : app.listen(config.port, config.host);
server.once('listening', () => {
  const address = server.address();
  console.log(typeof config.port === 'string'
    ? 'Comfort Skin API listening on a Unix socket'
    : `Comfort Skin API listening on http://${config.host}:${typeof address === 'object' && address ? address.port : config.port}`);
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
