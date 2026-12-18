import Database from 'better-sqlite3';
import { createRequire } from 'node:module';

export function openDatabase(path: string): Database.Database {
  if (path !== ':memory:' || !process.env.MEDOL_PROJECT_ROOT || process.env.MEDOL_PROJECT_SQLITE !== 'node') {
    return new Database(path);
  }
  // Project images only need transient tables for ancillary editor repositories.
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(path);
  let sequence = 0;
  return Object.assign(db, {
    memory: true,
    pragma: (sql: string) => db.prepare('PRAGMA ' + sql).all(),
    transaction(fn: (...args: unknown[]) => unknown) {
      const run = (...args: unknown[]) => {
        const name = 'medol_' + sequence++;
        db.exec('SAVEPOINT ' + name);
        try {
          const value = fn(...args);
          db.exec('RELEASE ' + name);
          return value;
        } catch (error) {
          db.exec('ROLLBACK TO ' + name + '; RELEASE ' + name);
          throw error;
        }
      };
      return Object.assign(run, {immediate: run});
    }
  });
}
