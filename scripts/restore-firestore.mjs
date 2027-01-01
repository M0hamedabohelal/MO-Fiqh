// استرجاع نسخة كاملة موثّقة. الترتيب مفروض: --dry-run أولًا يطبع رمز التأكيد، ثم --confirm=<الرمز>.
//
//   npm run restore -- <file.age> --identity=<primary.txt> --dry-run
//   npm run restore -- <file.age> --identity=<primary.txt> --confirm=<code> --emulator
//   npm run restore -- <file.age> --identity=<primary.txt> --confirm=<code>
//
// سلوكان يجب معرفتهما قبل الاسترجاع إلى الإنتاج:
//   1) لا يحذف المستندات الزائدة الموجودة في القاعدة وليست في النسخة.
//   2) قد يعيد بيانات حذفها أصحابها بعد تاريخ النسخة.
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { decryptBackup, parseIdentities } from './backup-crypto.mjs';
import { describeError, openFirestore, requireLocalEmulator } from './backup-runtime.mjs';
import { BackupError, buildContentManifest, exportFirestoreBackup, restoreFirestoreBackup, validateFirestoreBackup } from './firestore-backup-core.mjs';

const CONFIRM_CODE_LENGTH = 12;

function readOptions() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        identity: { type: 'string' },
        confirm: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        emulator: { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    throw new BackupError(error.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) throw new BackupError('Provide exactly one encrypted backup file path.');
  if (!values.identity) throw new BackupError('Provide --identity=<path to your age private key file>.');
  if (values['dry-run'] === (values.confirm !== undefined)) {
    throw new BackupError('Choose exactly one of --dry-run, or --confirm=<code printed by --dry-run>.');
  }
  return { ...values, dryRun: values['dry-run'], file: resolve(positionals[0]), identity: resolve(values.identity) };
}

function readRequired(path, label) {
  if (!existsSync(path)) throw new BackupError(`${label} does not exist: ${path}`);
  return readFileSync(path);
}

/** يعيد قراءة المحاكي ويقارن كل الأعداد والبصمات بالنسخة. */
async function verifyRestored(db, projectId, backup) {
  const restored = await exportFirestoreBackup(db, { projectId, maxReads: Number.POSITIVE_INFINITY });
  const expected = buildContentManifest(backup.collections);
  const actual = buildContentManifest(restored.collections);
  const nonEmpty = (manifest) => JSON.stringify(Object.entries(manifest.collections).filter(([, entry]) => entry.documents > 0));
  if (restored.documentCount !== backup.documentCount || nonEmpty(actual) !== nonEmpty(expected)) {
    throw new BackupError('The restored emulator data does not match the backup counts and checksums.');
  }
}

let wroteAnything = false;
try {
  const options = readOptions();
  // قبل فك أي شيء: عنوان غير محلي يوقف العملية فورًا.
  if (options.emulator) requireLocalEmulator();

  const identities = parseIdentities(readRequired(options.identity, 'Identity file').toString('utf8'));
  const backup = await decryptBackup(readRequired(options.file, 'Backup file'), identities);
  const validation = validateFirestoreBackup(backup);
  const confirmCode = validation.contentSha256.slice(0, CONFIRM_CODE_LENGTH);

  console.log(`Backup: ${basename(options.file)}`);
  console.log(`Project: ${backup.projectId}; taken at: ${backup.exportedAt}`);
  console.log(`Collections: ${validation.collectionCount}; documents: ${validation.documentCount}; lessons: ${validation.lessonCount}`);
  console.log('Checksums and independent counts: verified.');

  if (options.dryRun) {
    console.log('✅ Dry run passed. Nothing was written and no credentials were loaded.');
    console.log('⚠️ A restore does NOT delete extra documents, and it may bring back data that users deleted after this backup.');
    console.log(`To continue, replace --dry-run with --confirm=${confirmCode}`);
  } else {
    if (options.confirm !== confirmCode) throw new BackupError('The confirmation code does not match this backup. Run --dry-run first and copy the code it prints.');
    const { db, projectId, Timestamp, GeoPoint } = await openFirestore({ emulator: options.emulator });
    if (!options.emulator && projectId !== backup.projectId) {
      throw new BackupError('This backup belongs to a different Firebase project than the supplied credentials.');
    }
    if (options.emulator && (await db.listCollections()).length) {
      throw new BackupError('The emulator already contains data. Start it empty so the comparison is meaningful.');
    }
    wroteAnything = true;
    const result = await restoreFirestoreBackup(db, backup, { Timestamp, GeoPoint });
    console.log(`✅ Restored ${result.writes} documents across ${result.collectionCount} collections${options.emulator ? ' into the local emulator' : ''}.`);
    if (options.emulator) {
      await verifyRestored(db, projectId, backup);
      console.log('✅ Read back from the emulator: every count and checksum matches the backup.');
    }
  }
} catch (error) {
  console.error(`❌ Restore stopped: ${describeError(error)}`);
  if (wroteAnything) console.error('Some batches may already have been written; inspect the target before retrying.');
  process.exitCode = 1;
}
