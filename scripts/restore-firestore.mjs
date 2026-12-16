// Restore only versioned, complete Admin SDK backups. --dry-run never connects or writes.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { restoreFirestoreBackup, validateFirestoreBackup } from './firestore-backup-core.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const fileArg = args.find((arg) => !arg.startsWith('--'));
const isDryRun = args.includes('--dry-run');
const isConfirmed = args.includes('--confirm');

function fail(message) {
  console.error(`❌ Restore stopped: ${message}`);
  process.exit(1);
}

if (!fileArg) fail('Provide a versioned Firestore backup path.');
if (isDryRun === isConfirmed) fail('Choose exactly one of --dry-run (validate only) or --confirm (write to Firestore).');

const backupPath = resolve(process.cwd(), fileArg);
if (!existsSync(backupPath)) fail(`Backup file does not exist: ${backupPath}`);

let backup;
try {
  backup = JSON.parse(readFileSync(backupPath, 'utf8'));
} catch (error) {
  fail(`Backup is not valid JSON: ${error.message}`);
}

let validation;
try {
  validation = validateFirestoreBackup(backup);
} catch (error) {
  fail(error.message);
}

console.log(`Backup: ${backupPath}`);
console.log(`Project: ${backup.projectId}`);
console.log(`Collections: ${validation.collectionCount}; documents: ${validation.documentCount}; lessons: ${validation.lessonCount}`);
console.log('Coverage: complete versioned manifest verified.');

if (isDryRun) {
  console.log('✅ Dry run passed. Schema and collection coverage are valid; no credentials were loaded and no Firestore writes were made.');
  process.exit(0);
}

function readServiceAccount() {
  const envKey = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (envKey) {
    try {
      return envKey.startsWith('{') ? JSON.parse(envKey) : JSON.parse(Buffer.from(envKey, 'base64').toString('utf8'));
    } catch (error) {
      throw new Error(`FIREBASE_SERVICE_ACCOUNT is invalid: ${error.message}`, { cause: error });
    }
  }

  const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || join(scriptsDir, 'service-account.json');
  if (!existsSync(keyPath)) throw new Error('Confirmed restore requires FIREBASE_SERVICE_ACCOUNT or GOOGLE_APPLICATION_CREDENTIALS.');
  try {
    return JSON.parse(readFileSync(keyPath, 'utf8'));
  } catch (error) {
    throw new Error(`Service account file ${keyPath} is invalid: ${error.message}`, { cause: error });
  }
}

try {
  const serviceAccount = readServiceAccount();
  if (serviceAccount.project_id !== backup.projectId) {
    throw new Error(`Backup belongs to project ${backup.projectId}, but credentials target ${serviceAccount.project_id || 'an unknown project'}.`);
  }
  for (const key of ['project_id', 'client_email', 'private_key']) {
    if (typeof serviceAccount[key] !== 'string' || !serviceAccount[key].trim()) throw new Error(`Service account is missing ${key}.`);
  }

  const { initializeApp, cert, getApps } = await import('firebase-admin/app');
  const { getFirestore, Timestamp, GeoPoint } = await import('firebase-admin/firestore');
  if (!getApps().some((app) => app.name === '[DEFAULT]')) {
    initializeApp({ credential: cert(serviceAccount), projectId: serviceAccount.project_id });
  }
  const result = await restoreFirestoreBackup(getFirestore(), backup, { Timestamp, GeoPoint });
  console.log(`✅ Restore completed: wrote ${result.writes} documents across ${result.collectionCount} collections.`);
} catch (error) {
  fail(`${error.stack || error.message}\nSome earlier batches may already have been written; inspect the target project before retrying.`);
}
