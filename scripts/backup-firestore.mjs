// نسخة كاملة عبر Admin SDK، مشفّرة دائمًا بمفتاحين عامين (age).
// المحتوى المقروء يبقى في الذاكرة فقط: لا يُكتب إلى القرص في أي خطوة، فلا يوجد ملف مكشوف يُنسى أو يُرفع.
//
//   BACKUP_RECIPIENTS="age1... age1..." npm run backup
//   npm run backup -- --emulator        (محاكي محلي فقط، بلا مفتاح)
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertAgeFile, encryptBackup, parseRecipients, sha256Hex } from './backup-crypto.mjs';
import { applyRetentionPolicy } from './backup-retention.mjs';
import { describeError, openFirestore } from './backup-runtime.mjs';
import { BackupError, MAX_BACKUP_READS, exportFirestoreBackup, validateFirestoreBackup } from './firestore-backup-core.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const backupsDir = process.env.BACKUP_OUTPUT_DIR || join(root, 'backups');
const emulator = process.argv.includes('--emulator');

function writeEncrypted(encrypted) {
  const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-');
  const outputPath = join(backupsDir, `firestore-full-backup-${stamp}.json.gz.age`);
  const temporaryPath = `${outputPath}.partial`;
  mkdirSync(backupsDir, { recursive: true });
  try {
    writeFileSync(temporaryPath, encrypted, { flag: 'wx', mode: 0o600 });
    const onDisk = readFileSync(temporaryPath);
    assertAgeFile(onDisk);
    if (sha256Hex(onDisk) !== sha256Hex(encrypted)) throw new BackupError('The file on disk differs from the encrypted data.');
    renameSync(temporaryPath, outputPath);
  } catch (error) {
    rmSync(temporaryPath, { force: true });
    throw error;
  }
  return outputPath;
}

try {
  // المفتاحان العامان أولًا: لا نقرأ بيانات أي مستخدم قبل أن نتأكد أننا نستطيع تشفيرها.
  const recipients = parseRecipients(process.env.BACKUP_RECIPIENTS);
  const { db, projectId } = await openFirestore({ emulator });
  const backup = await exportFirestoreBackup(db, {
    projectId,
    sourceCommit: process.env.BACKUP_SOURCE_COMMIT || null,
    onRetry: ({ attempt, maxAttempts, reason }) => console.warn(`⚠️ Attempt ${attempt}/${maxAttempts} discarded: ${reason}`),
  });
  const validation = validateFirestoreBackup(backup);
  const encrypted = await encryptBackup(backup, recipients);
  const outputPath = writeEncrypted(encrypted);

  const { attempts, reads, unexpectedIds } = backup.manifest.verification;
  console.log(`✅ Encrypted backup written: ${basename(outputPath)} (${encrypted.length} bytes)`);
  console.log(`   Documents: ${validation.documentCount}; collections: ${validation.collectionCount}; lessons: ${validation.lessonCount}`);
  console.log(`   Independent count(): matched on attempt ${attempts}; Firestore reads: ${reads} of ${MAX_BACKUP_READS}`);
  if (unexpectedIds.length) console.warn(`⚠️ New collection names were included but are not in the known schema: ${unexpectedIds.join(', ')}`);
  applyRetentionPolicy(backupsDir);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `backup_path=${outputPath}\n`);
} catch (error) {
  console.error(`❌ Firestore backup failed: ${describeError(error)}`);
  console.error('Nothing was written and no older backup was removed.');
  process.exitCode = 1;
}
