// Full Admin SDK backup. Never fall back to client rules: partial backups must fail closed.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRetentionPolicy } from './backup-retention.mjs';
import { exportFirestoreBackup, validateFirestoreBackup } from './firestore-backup-core.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const root = join(scriptsDir, '..');
const backupsDir = process.env.BACKUP_OUTPUT_DIR || join(root, 'backups');

function readServiceAccount() {
  const envKey = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (envKey) {
    try {
      return envKey.startsWith('{') ? JSON.parse(envKey) : JSON.parse(Buffer.from(envKey, 'base64').toString('utf8'));
    } catch (error) {
      throw new Error(`FIREBASE_SERVICE_ACCOUNT is present but is not valid JSON or base64 encoded JSON: ${error.message}`, { cause: error });
    }
  }

  const keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || join(scriptsDir, 'service-account.json');
  if (!existsSync(keyPath)) {
    throw new Error('Missing FIREBASE_SERVICE_ACCOUNT. Create a Firebase service account key and save it as the repository Actions secret FIREBASE_SERVICE_ACCOUNT.');
  }
  try {
    return JSON.parse(readFileSync(keyPath, 'utf8'));
  } catch (error) {
    throw new Error(`Service account file ${keyPath} is not valid JSON: ${error.message}`, { cause: error });
  }
}

function validateServiceAccount(account) {
  const missing = ['project_id', 'client_email', 'private_key'].filter((key) => typeof account?.[key] !== 'string' || !account[key].trim());
  if (missing.length) throw new Error(`Service account is missing required fields: ${missing.join(', ')}.`);
  const configuredProject = process.env.VITE_FIREBASE_PROJECT_ID;
  if (configuredProject && configuredProject !== account.project_id) {
    throw new Error(`Service account project ${account.project_id} does not match VITE_FIREBASE_PROJECT_ID ${configuredProject}.`);
  }
}

function timestamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}_${pad(now.getUTCHours())}-${pad(now.getUTCMinutes())}-${pad(now.getUTCSeconds())}`;
}

try {
  const serviceAccount = readServiceAccount();
  validateServiceAccount(serviceAccount);
  const { initializeApp, cert, getApps } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  if (!getApps().some((app) => app.name === '[DEFAULT]')) {
    initializeApp({ credential: cert(serviceAccount), projectId: serviceAccount.project_id });
  }

  const backup = await exportFirestoreBackup(getFirestore(), {
    projectId: serviceAccount.project_id,
    exportedAt: new Date().toISOString(),
  });
  const validation = validateFirestoreBackup(backup);
  const outputPath = join(backupsDir, `firestore-full-backup-${timestamp()}.json`);
  const temporaryPath = `${outputPath}.partial`;
  const json = JSON.stringify(backup, null, 2);
  if (!json || Buffer.byteLength(json) === 0) throw new Error('Serialized backup is empty; refusing to write or prune backups.');

  mkdirSync(backupsDir, { recursive: true });
  writeFileSync(temporaryPath, json, { encoding: 'utf8', flag: 'wx' });
  const onDiskBackup = JSON.parse(readFileSync(temporaryPath, 'utf8'));
  validateFirestoreBackup(onDiskBackup);
  if (onDiskBackup.documentCount !== validation.documentCount) throw new Error('On-disk backup validation count differs from the exported document count.');
  renameSync(temporaryPath, outputPath);

  console.log(`BACKUP_FILE=${outputPath}`);
  console.log(`BACKUP_DOCUMENT_COUNT=${validation.documentCount}`);
  console.log(`BACKUP_COLLECTION_COUNT=${validation.collectionCount}`);
  console.log(`BACKUP_LESSON_COUNT=${validation.lessonCount}`);
  console.log(`✅ Complete Firestore backup written: ${outputPath}`);
  applyRetentionPolicy(backupsDir);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `backup_path=${outputPath}\n`);
} catch (error) {
  console.error(`❌ Firestore backup failed: ${error.stack || error.message}`);
  console.error('Retention pruning runs only after a complete export is written and validated.');
  process.exitCode = 1;
}
