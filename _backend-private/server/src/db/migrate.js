import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationsDir = fileURLToPath(new URL('./migrations/', import.meta.url));

export function migrateDatabase(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`);

  const applied = new Set(db.prepare('SELECT id FROM schema_migrations').all().map((row) => row.id));
  const files = fs.readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    // 少数需要重建被外键引用的表（SQLite 无法直接修改 CHECK 约束）的迁移，按文件首行标记在事务外临时关闭外键，
    // 同时用 legacy_alter_table 防止 RENAME 改写子表 REFERENCES；完成后恢复并校验。普通迁移不受影响。
    const foreignKeysOff = /^--\s*migrate:\s*foreign_keys_off\s*$/m.test(sql);
    if (foreignKeysOff) db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      if (foreignKeysOff) db.exec('PRAGMA legacy_alter_table = ON');
      db.exec(sql);
      if (foreignKeysOff) db.exec('PRAGMA legacy_alter_table = OFF');
      db.prepare('INSERT INTO schema_migrations (id) VALUES (?)').run(file);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    } finally {
      if (foreignKeysOff) {
        try { db.exec('PRAGMA legacy_alter_table = OFF; PRAGMA foreign_keys = ON;'); } catch {}
      }
    }
  }
}
