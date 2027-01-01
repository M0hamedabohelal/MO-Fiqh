import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Encrypter, generateIdentity, identityToRecipient } from 'age-encryption';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertAgeFile, decryptBackup, encryptBackup, parseIdentities, parseRecipients, sha256Hex } from './backup-crypto.mjs';
import { describeError, readServiceAccount, requireLocalEmulator } from './backup-runtime.mjs';
import { BackupError } from './firestore-backup-core.mjs';

// كل المفاتيح هنا تُولَّد لحظة الاختبار ثم تُهمل، وكل البيانات وهمية.
const backup = { format: 'fqh-firestore-backup', collections: { lessons: [{ id: '1', data: { title: 'درس وهمي' } }] } };
let primary;
let recovery;
let stranger;
let recipients;
let encrypted;
let directory;

beforeAll(async () => {
  [primary, recovery, stranger] = await Promise.all([generateIdentity(), generateIdentity(), generateIdentity()]);
  recipients = [await identityToRecipient(primary), await identityToRecipient(recovery)];
  encrypted = await encryptBackup(backup, recipients);
  directory = mkdtempSync(join(tmpdir(), 'backup-crypto-'));
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe('age encryption', () => {
  it('round-trips with the primary key and, independently, with the recovery key', async () => {
    expect(await decryptBackup(encrypted, [primary])).toEqual(backup);
    expect(await decryptBackup(encrypted, [recovery])).toEqual(backup);
  });

  it('leaves no readable content in the file', () => {
    const text = Buffer.from(encrypted).toString('latin1');
    expect(text.startsWith('age-encryption.org/v1\n')).toBe(true);
    for (const secret of ['fqh-firestore-backup', 'collections', 'lessons', primary, recovery]) expect(text).not.toContain(secret);
    expect(Buffer.from(encrypted).includes('درس وهمي')).toBe(false);
  });

  it('rejects any other private key', async () => {
    await expect(decryptBackup(encrypted, [stranger])).rejects.toThrow(/wrong private key/);
  });

  it.each([
    ['first payload byte', (bytes) => bytes.length - 60],
    ['last byte', (bytes) => bytes.length - 1],
    ['header', (bytes) => Buffer.from(bytes).indexOf('X25519') + 10],
  ])('rejects a file modified in its %s', async (_name, position) => {
    const tampered = Uint8Array.from(encrypted);
    tampered[position(tampered)] ^= 1;
    await expect(decryptBackup(tampered, [primary])).rejects.toBeInstanceOf(BackupError);
  });

  it('rejects a truncated file', async () => {
    await expect(decryptBackup(encrypted.slice(0, -20), [primary])).rejects.toBeInstanceOf(BackupError);
  });
});

describe('recipients and identities', () => {
  it('accepts exactly two different public keys with any separator', () => {
    expect(parseRecipients(`${recipients[0]}\n ${recipients[1]} `)).toEqual(recipients);
    expect(parseRecipients(recipients.join(','))).toEqual(recipients);
  });

  it.each([
    ['nothing', () => undefined, /found 0/],
    ['one key', () => recipients[0], /found 1/],
    ['the same key twice', () => `${recipients[0]} ${recipients[0]}`, /found 1/],
    ['a mistyped key', () => `${recipients[0]} ${recipients[1].slice(0, -1)}`, /malformed/],
  ])('refuses %s', (_name, value, message) => {
    expect(() => parseRecipients(value())).toThrow(message);
  });

  it('refuses a private key given by mistake, without repeating it', () => {
    let message;
    try { parseRecipients(`${recipients[0]} ${primary}`); } catch (error) { message = error.message; }
    expect(message).toMatch(/PRIVATE age key/);
    expect(message).not.toContain(primary);
  });

  it('reads an age-keygen file and hides the content of a wrong one', () => {
    expect(parseIdentities(`# created: 2027-01-01\r\n# public key: ${recipients[0]}\r\n${primary}\r\n`)).toEqual([primary]);
    expect(() => parseIdentities('my private text')).toThrow(/^The identity file does not look like an age-keygen private key file\.$/);
  });
});

describe('upload guard', () => {
  const verify = (folder) => spawnSync(process.execPath, ['scripts/verify-encrypted-backup.mjs', folder], {
    encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_OUTPUT: join(directory, 'output.txt') },
  });
  const folderWith = (files) => {
    const folder = mkdtempSync(join(directory, 'case-'));
    for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content);
    return folder;
  };

  it('accepts one real age file and outputs its checksum', () => {
    const folder = folderWith({ 'backup.json.gz.age': encrypted });
    const result = verify(folder);
    expect(result.status).toBe(0);
    expect(readFileSync(join(directory, 'output.txt'), 'utf8')).toContain(`sha256=${sha256Hex(encrypted)}`);
    expect(existsSync(join(folder, 'backup.json.gz.age'))).toBe(true);
  });

  it('refuses and deletes plaintext, whatever its name', () => {
    const plaintext = JSON.stringify(backup);
    for (const files of [
      { 'backup.json': plaintext },
      { 'backup.json.gz.age': plaintext },
      { 'backup.json.gz.age': `age-encryption.org/v1\n${plaintext}` },
      { 'backup.json.gz.age': encrypted, 'leftover.json.partial': plaintext },
    ]) {
      const folder = folderWith(files);
      const result = verify(folder);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Upload refused');
      expect(readdirSync(folder).filter((name) => readFileSync(join(folder, name)).includes('"collections"'))).toEqual([]);
    }
  });

  it('refuses an empty folder and two backups', () => {
    expect(verify(folderWith({})).status).toBe(1);
    expect(verify(folderWith({ 'a.age': encrypted, 'b.age': encrypted })).status).toBe(1);
  });

  it('refuses an age file made for a different number of keys', async () => {
    const encrypter = new Encrypter();
    encrypter.addRecipient(recipients[0]);
    const single = await encrypter.encrypt('x'.repeat(100));
    expect(() => assertAgeFile(single)).toThrow(/expected 2 recipients, found 1/);
  });

  it('refuses a header with no encrypted content behind it', () => {
    const bytes = Buffer.from(encrypted);
    const headerEnd = bytes.indexOf('\n', bytes.indexOf('\n---') + 1) + 1;
    expect(() => assertAgeFile(bytes.subarray(0, headerEnd))).toThrow(/empty payload/);
  });
});

describe('secrets and addresses', () => {
  it('a malformed service account error never quotes the value', () => {
    for (const value of ['{"private_key":"TOP-SECRET-VALUE', 'TOP-SECRET-VALUE', '{"project_id":"TOP-SECRET-VALUE"}']) {
      let message;
      try { readServiceAccount({ FIREBASE_SERVICE_ACCOUNT: value }); } catch (error) { message = error.message; }
      expect(message).toMatch(/FIREBASE_SERVICE_ACCOUNT is/);
      expect(message).not.toContain('TOP-SECRET');
    }
  });

  it('prints only the name and code of unexpected errors', () => {
    const text = describeError(Object.assign(new Error('denied for projects/p/documents/users/real-uid by robot@example.com'), { code: 7 }));
    expect(text).toContain('PERMISSION_DENIED');
    expect(text).not.toMatch(/real-uid|robot@/);
  });

  it.each(['localhost:8080', '127.0.0.1:8080', '[::1]:8080'])('emulator mode accepts %s', (host) => {
    expect(requireLocalEmulator({ FIRESTORE_EMULATOR_HOST: host })).toBe(host);
  });

  it.each([
    undefined, '', 'firestore.googleapis.com:443', '10.0.0.5:8080', '0.0.0.0:8080', 'localhost.evil.com:8080',
    '127.0.0.1.evil.com:8080', 'localhost:8080@evil.com', 'http://localhost:8080', 'localhost',
  ])('emulator mode refuses %s', (host) => {
    expect(() => requireLocalEmulator({ FIRESTORE_EMULATOR_HOST: host })).toThrow(BackupError);
  });
});

describe('restore command safety', () => {
  const run = (args, env = {}) => spawnSync(process.execPath, ['scripts/restore-firestore.mjs', ...args], {
    encoding: 'utf8', env: { PATH: process.env.PATH, ...env },
  });
  const paths = () => {
    const file = join(directory, 'restore.age');
    const identity = join(directory, 'identity.txt');
    writeFileSync(file, encrypted);
    writeFileSync(identity, primary);
    return [file, `--identity=${identity}`];
  };

  it('requires choosing between --dry-run and --confirm=<code>', () => {
    for (const extra of [[], ['--dry-run', '--confirm=abc'], ['--confirm']]) {
      expect(run([...paths(), ...extra]).status).toBe(1);
    }
  });

  it('refuses a non-local emulator address before reading the backup', () => {
    const result = run([...paths(), '--confirm=abc', '--emulator'], { FIRESTORE_EMULATOR_HOST: '203.0.113.5:8080' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('refuses any address other than localhost');
    expect(result.stdout).toBe('');
  });

  it('refuses an incomplete backup even when it decrypts correctly', () => {
    const result = run([...paths(), '--dry-run']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('schema version');
  });
});
