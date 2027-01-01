// تشفير النسخ الاحتياطية بمفتاح عام (age). الـ runner لا يملك إلا المفتاحين العامين:
// لا يستطيع GitHub ولا أي كود يعمل فيه فك نسخة بعد تشفيرها.
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Decrypter, Encrypter } from 'age-encryption';
import { BACKUP_FORMAT, BackupError } from './firestore-backup-core.mjs';

const AGE_VERSION_LINE = 'age-encryption.org/v1';
// أساسي + احتياطي: فقدان أحدهما لا يضيّع النسخ.
const REQUIRED_RECIPIENTS = 2;

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** المفتاحان العامان من متغير البيئة، مفصولان بمسافة أو سطر أو فاصلة. */
export function parseRecipients(text) {
  const source = String(text ?? '');
  if (/AGE-SECRET-KEY/i.test(source)) {
    throw new BackupError('A PRIVATE age key was supplied where public keys are expected. Remove it now, treat that key as leaked and generate a new pair.');
  }
  const recipients = [...new Set(source.split(/[\s,]+/).filter(Boolean))];
  if (recipients.length !== REQUIRED_RECIPIENTS) {
    throw new BackupError(`Exactly ${REQUIRED_RECIPIENTS} different age public keys are required, found ${recipients.length}.`);
  }
  for (const recipient of recipients) {
    try {
      new Encrypter().addRecipient(recipient);
    } catch {
      throw new BackupError('One of the age public keys is malformed. Each must start with age1 and be copied in full.');
    }
  }
  return recipients;
}

/** محتوى ملف age-keygen: تُهمل سطور التعليق، ولا يُطبع شيء من الملف عند الخطأ. */
export function parseIdentities(text) {
  const identities = String(text ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  if (!identities.length || identities.some((line) => !line.startsWith('AGE-SECRET-KEY-'))) {
    throw new BackupError('The identity file does not look like an age-keygen private key file.');
  }
  return identities;
}

/**
 * يتحقق من بنية الملف نفسها لا من اسمه: سطر الإصدار، ومستلمان حقيقيان، وسطر MAC، ثم محتوى ثنائي.
 * يعمل بلا أي مفتاح، فيصلح كحارس أخير قبل الرفع.
 */
export function assertAgeFile(bytes) {
  const buffer = Buffer.from(bytes);
  const refuse = (reason) => { throw new BackupError(`Refusing this file: it is not a valid encrypted backup (${reason}).`); };

  const headerText = buffer.subarray(0, 64 * 1024).toString('latin1');
  const lines = headerText.split('\n');
  if (lines[0] !== AGE_VERSION_LINE) refuse('missing age version line');
  const macIndex = lines.findIndex((line) => line.startsWith('---'));
  if (macIndex < 0 || !/^--- [A-Za-z0-9+/]{43}$/.test(lines[macIndex])) refuse('missing header MAC');
  const header = lines.slice(1, macIndex);
  if (!header.every((line) => /^-> [\x21-\x7e]+( [\x21-\x7e]+)*$/.test(line) || /^[A-Za-z0-9+/]{0,64}$/.test(line))) refuse('malformed header');
  const recipients = header.filter((line) => /^-> (X25519|mlkem768x25519) /.test(line)).length;
  if (recipients !== REQUIRED_RECIPIENTS) refuse(`expected ${REQUIRED_RECIPIENTS} recipients, found ${recipients}`);

  const payload = buffer.subarray(Buffer.byteLength(lines.slice(0, macIndex + 1).join('\n'), 'latin1') + 1);
  // nonce بطول 16 بايت + وسم مصادقة بطول 16 بايت على الأقل، وإلا فلا محتوى أصلًا.
  if (payload.length <= 32) refuse('empty payload');
  if (payload.includes(BACKUP_FORMAT) || payload.includes('"collections"')) refuse('readable backup content found');
  return { recipients, bytes: buffer.length };
}

export async function encryptBackup(backup, recipients) {
  const encrypter = new Encrypter();
  for (const recipient of recipients) encrypter.addRecipient(recipient);
  const encrypted = await encrypter.encrypt(gzipSync(Buffer.from(JSON.stringify(backup), 'utf8')));
  assertAgeFile(encrypted);
  return encrypted;
}

export async function decryptBackup(bytes, identities) {
  assertAgeFile(bytes);
  const decrypter = new Decrypter();
  for (const identity of identities) decrypter.addIdentity(identity);
  let compressed;
  try {
    compressed = await decrypter.decrypt(bytes);
  } catch {
    throw new BackupError('Decryption failed: wrong private key, or the file was modified or truncated.');
  }
  try {
    return JSON.parse(gunzipSync(compressed).toString('utf8'));
  } catch {
    throw new BackupError('The file was decrypted but does not contain a readable backup.');
  }
}
