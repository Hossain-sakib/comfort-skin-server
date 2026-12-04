import { createApp } from "./app.js";
import { createBackofficeRouter } from "./backoffice.js";
import { getConfig } from "./config.js";
import { migrate, openDatabase } from "./db.js";
import { createPromotionRouter } from "./promotions.js";
import { expireReservations } from "./stock.js";
import { createWholesaleRouter } from "./wholesale.js";
const config = getConfig();
const db = openDatabase(config.databasePath);
migrate(db);
expireReservations(db);
const app = createApp(db, config, [createBackofficeRouter(db), createPromotionRouter(db), createWholesaleRouter(db, config)]);
const server = app.listen(config.port, config.host, () => {
    console.log(`Comfort Skin API listening on http://${config.host}:${config.port}`);
});
const timer = setInterval(() => {
    try {
        expireReservations(db);
    }
    catch (error) {
        console.error('Could not release expired reservations', error);
    }
}, 60_000);
timer.unref();
function close() {
    clearInterval(timer);
    server.close((error) => {
        db.close();
        if (error)
            process.exitCode = 1;
    });
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
