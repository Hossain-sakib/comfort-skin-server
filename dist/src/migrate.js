import { getConfig } from "./config.js";
import { migrate, openDatabase } from "./db.js";
const db = openDatabase(getConfig().databasePath);
try {
    migrate(db);
    console.log('Database migrations applied.');
}
finally {
    db.close();
}
