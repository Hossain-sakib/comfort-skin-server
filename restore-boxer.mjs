import console from "node:console";
import process from "node:process";
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const [filename, mode = '--preview'] = process.argv.slice(2);
if (!filename || !['--preview', '--apply'].includes(mode) || !existsSync(filename)) {
  console.error('Usage: node restore-boxer.mjs /path/to/comfort-skin.sqlite [--preview|--apply]');
  process.exit(1);
}

process.umask(0o077);
const file = resolve(filename);
const db = new DatabaseSync(file, { readOnly: mode !== '--apply' });
db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000');

function catalog() {
  const product = db.prepare(`
    SELECT p.id, p.active, p.demo, c.active AS category_active
    FROM products p JOIN categories c ON c.id = p.category_id WHERE p.slug = 'boxer'
  `).get();
  if (!product || product.demo || !product.category_active) {
    throw new Error('No existing production Boxer was found in an active category. Check the database path or recover the existing catalog from backup.');
  }
  const hasRemoval = db.prepare('PRAGMA table_info(variants)').all().some(column => column.name === 'removed');
  const variants = db.prepare(`
    SELECT v.id, v.sku, v.size, v.active, ${hasRemoval ? 'v.removed' : '0'} AS removed,
      COALESCE(SUM(CASE WHEN l.active = 1 THEN s.on_hand - s.reserved ELSE 0 END), 0) AS available
    FROM variants v LEFT JOIN stock s ON s.variant_id = v.id LEFT JOIN locations l ON l.id = s.location_id
    WHERE v.product_id = ? AND v.pack_size = 3 AND UPPER(TRIM(v.size)) IN ('M','L','XL','XXL')
    GROUP BY v.id ORDER BY v.id
  `).all(product.id);
  return { product, hasRemoval, variants };
}

try {
  const snapshot = catalog();
  const active = snapshot.variants.filter(variant => variant.active && !variant.removed);
  const ready = snapshot.variants.filter(variant => variant.available > 0);
  console.log(`Boxer is ${snapshot.product.active ? 'published' : 'unpublished'}. ${active.length} M–XXL SKUs are active and ${ready.length} have available stock.`);
  if (snapshot.product.active && active.some(variant => variant.available > 0)) {
    console.log('Boxer already has an active, in-stock M–XXL variant. No recovery changes are needed.');
  } else if (!ready.length) {
    throw new Error('There are no in-stock M, L, XL, or XXL variants in this database. Recover the existing stock records before selling.');
  } else if (mode === '--preview') {
    console.table(ready.map(({ sku, size, available, active, removed }) => ({ sku, size, available, active, removed })));
    console.log('Preview only. --apply will publish the existing Boxer and enable the listed in-stock SKUs.');
  } else {
    const backupFile = `${file}.before-boxer-restore-${Date.now()}.bak`;
    await backup(db, backupFile);
    db.exec('BEGIN IMMEDIATE');
    try {
      if (JSON.stringify(catalog()) !== JSON.stringify(snapshot)) throw new Error('The catalog changed during backup. Run the preview again.');
      const enable = db.prepare(`UPDATE variants SET active = 1${snapshot.hasRemoval ? ', removed = 0' : ''} WHERE id = ?`);
      for (const variant of ready) enable.run(variant.id);
      db.prepare('UPDATE products SET active = 1 WHERE id = ?').run(snapshot.product.id);
      db.prepare("INSERT INTO audit_log (action, entity, entity_id, details) VALUES ('restore_boxer', 'product', ?, ?)")
        .run(String(snapshot.product.id), JSON.stringify({ variantIds: ready.map(variant => variant.id) }));
      db.exec('COMMIT');
      console.log(`Restored Boxer with ${ready.length} in-stock M–XXL SKUs. Backup: ${backupFile}`);
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
