import { DatabaseSync } from 'node:sqlite';
import { HardenedSqliteStore } from '@open-design/desktop-adapters';
const [path, kind] = process.argv.slice(2);
if (kind === 'power' || kind === 'wal-loss') {
  const store = HardenedSqliteStore.open(path);
  store.saveDraft({ draftId: 'pending', revision: 2, payloadJson: '"saved"', updatedAtMs: 200 });
  process.exit(73);
}
const original = DatabaseSync.prototype.exec;
let hit = false;
DatabaseSync.prototype.exec = function (sql) {
  const result = original.call(this, sql);
  if (sql.includes('ALTER TABLE canvas_drafts')) {
    if (kind === 'kill') process.exit(73);
    hit = true;
    throw Object.assign(Error('disk full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 });
  }
  return result;
};
try {
  HardenedSqliteStore.open(path, { writerVersion: 2 });
} catch (error) {
  if (hit && error.errcode === 13) process.exit(73);
  throw error;
}
