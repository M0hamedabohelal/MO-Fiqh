import { readFileSync, statSync } from 'node:fs';
import { validateFirestoreBackup } from './firestore-backup-core.mjs';

const filePath = process.argv[2];
if (!filePath) {
  console.error('Usage: node scripts/validate-firestore-backup.mjs <backup.json>');
  process.exit(1);
}

try {
  const stats = statSync(filePath);
  if (!stats.isFile() || stats.size === 0) throw new Error('Backup artifact is missing or empty.');
  const backup = JSON.parse(readFileSync(filePath, 'utf8'));
  const result = validateFirestoreBackup(backup);
  console.log(`✅ Validated ${stats.size} bytes: ${result.documentCount} documents across ${result.collectionCount} collections (${result.lessonCount} lessons).`);
} catch (error) {
  console.error(`❌ Backup artifact validation failed: ${error.stack || error.message}`);
  process.exitCode = 1;
}
