// أدوات مشتركة بين سكربتات النسخ والاسترجاع: قراءة المفتاح، حارس المحاكي، وطباعة آمنة للأخطاء.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BackupError } from './firestore-backup-core.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
// مشروع يبدأ بـ demo- لا يمكن أن يشير إلى مشروع Firebase حقيقي.
export const EMULATOR_PROJECT_ID = 'demo-yassir-restore';

// رسالة JSON.parse تقتبس جزءًا من النص نفسه، أي من المفتاح السري؛ لذلك لا نمررها أبدًا.
function parseAccount(text, source) {
  let account;
  try {
    const raw = text.trim();
    account = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
  } catch {
    throw new BackupError(`${source} is not valid service account JSON (or its base64 form).`);
  }
  const missing = ['project_id', 'client_email', 'private_key'].filter((key) => typeof account?.[key] !== 'string' || !account[key].trim());
  if (missing.length) throw new BackupError(`${source} is missing required fields: ${missing.join(', ')}.`);
  return account;
}

export function readServiceAccount(env = process.env) {
  if (env.FIREBASE_SERVICE_ACCOUNT?.trim()) return parseAccount(env.FIREBASE_SERVICE_ACCOUNT, 'FIREBASE_SERVICE_ACCOUNT');
  const keyPath = env.GOOGLE_APPLICATION_CREDENTIALS || join(scriptsDir, 'service-account.json');
  if (!existsSync(keyPath)) {
    throw new BackupError('No service account found. Set FIREBASE_SERVICE_ACCOUNT, or GOOGLE_APPLICATION_CREDENTIALS to a key file path.');
  }
  return parseAccount(readFileSync(keyPath, 'utf8'), 'The service account file');
}

/** وضع المحاكي يرفض أي عنوان غير هذا الجهاز نفسه. */
export function requireLocalEmulator(env = process.env) {
  const host = env.FIRESTORE_EMULATOR_HOST?.trim();
  if (!host) throw new BackupError('--emulator requires FIRESTORE_EMULATOR_HOST. Run it through "npm run backup:drill" or "firebase emulators:exec".');
  if (!/^(localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/i.test(host)) {
    throw new BackupError('--emulator refuses any address other than localhost, 127.0.0.1 or [::1].');
  }
  return host;
}

/** يفتح المحاكي المحلي بلا أي مفتاح، أو المشروع الحقيقي بمفتاح؛ ولا يخلط بينهما. */
export async function openFirestore({ emulator, emulatorProjectId = EMULATOR_PROJECT_ID, env = process.env }) {
  const { initializeApp, cert } = await import('firebase-admin/app');
  const firestore = await import('firebase-admin/firestore');
  if (emulator) {
    requireLocalEmulator(env);
    const app = initializeApp({ projectId: emulatorProjectId }, `emulator-${emulatorProjectId}`);
    return { ...firestore, db: firestore.getFirestore(app), projectId: emulatorProjectId };
  }
  if (env.FIRESTORE_EMULATOR_HOST) {
    throw new BackupError('FIRESTORE_EMULATOR_HOST is set but --emulator was not given. Unset it, or add --emulator.');
  }
  const account = readServiceAccount(env);
  const app = initializeApp({ credential: cert(account), projectId: account.project_id });
  return { ...firestore, db: firestore.getFirestore(app), projectId: account.project_id };
}

const GRPC_HINTS = {
  4: 'DEADLINE_EXCEEDED',
  7: 'PERMISSION_DENIED — check that the account has roles/datastore.viewer',
  8: 'RESOURCE_EXHAUSTED — the daily Firestore quota may be used up',
  14: 'UNAVAILABLE',
  16: 'UNAUTHENTICATED — the key may be deleted or disabled',
};

/** رسائل SDK قد تحمل مسارات فيها uid أو بريد الحساب، فلا نطبع منها إلا الاسم والرمز. */
export function describeError(error) {
  if (error instanceof BackupError) return error.message;
  const code = error?.code ?? 'unknown';
  return `${error?.name ?? 'Error'} (code ${code}${GRPC_HINTS[code] ? `: ${GRPC_HINTS[code]}` : ''}). Details are hidden because they may contain user identifiers.`;
}
