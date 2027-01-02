// الدورة الكاملة على محاكي Firestore الحقيقي وبالأوامر نفسها التي يشغّلها المشرف:
// تصدير → تشفير → فك → مسح المحاكي → استرجاع → مقارنة الأعداد والبصمات.
// كل البيانات وهمية، والمفاتيح تُولَّد هنا وتُهمل. يعمل ضمن: npm run test:rules
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateIdentity, identityToRecipient } from 'age-encryption';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decryptBackup } from './backup-crypto.mjs';
import { EMULATOR_PROJECT_ID, openFirestore } from './backup-runtime.mjs';
import { buildContentManifest, exportFirestoreBackup, validateFirestoreBackup } from './firestore-backup-core.mjs';

const host = process.env.FIRESTORE_EMULATOR_HOST;

describe.runIf(Boolean(host))('encrypted backup and restore — real emulator', { timeout: 90_000 }, () => {
  let firestore;
  let primary;
  let recovery;
  let recipients;
  let directory;
  let identityFile;

  const run = (script, args, env = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [`scripts/${script}`, ...args], {
      env: { PATH: process.env.PATH, FIRESTORE_EMULATOR_HOST: host, BACKUP_RECIPIENTS: recipients, BACKUP_OUTPUT_DIR: directory, ...env },
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('close', (status) => resolve({ status, output }));
  });
  const wipe = async () => {
    const response = await fetch(`http://${host}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' });
    expect(response.ok).toBe(true);
  };
  const encryptedFiles = () => readdirSync(directory).filter((name) => name.endsWith('.age'));

  async function seed() {
    const { db, Timestamp, GeoPoint } = firestore;
    const writer = db.bulkWriter();
    let written = 0;
    const set = (path, data) => { writer.set(db.doc(path), data); written += 1; };
    for (let index = 1; index <= 30; index += 1) set(`lessons/${index}`, { id: index, title: `درس وهمي ${index}`, tags: ['أ', 'ب'] });
    set('glossary/term', { meaning: 'معنى', nested: { list: [1, null, { deep: true }] } });
    set('announcements/a1', { at: new Timestamp(1_700_000_000, 123_456_000), ref: db.doc('lessons/1') });
    set('counters/lessons', { nextId: 31 });
    set('admins/fake-admin', { active: true });
    set('client_errors/e1', { message: 'خطأ وهمي', place: new GeoPoint(30.5, 31.25), bytes: Buffer.from([0, 1, 255]) });
    set('lessonRevisions/1/versions/v1', { savedAt: 1, lesson: { id: 1 } });
    set('stats/views', { lesson_1: 4 });
    set('stats/views/counters/lesson_2', { count: 7 });
    // users/{uid} لا يُكتب أبدًا كمستند، وهذا ما كان يجعل مجموعاته الفرعية سهلة الفقد.
    for (const uid of ['fake-user-a', 'fake-user-b']) {
      set(`users/${uid}/data/library`, { notes: { 1: 'ملاحظة وهمية' }, updatedAt: { n: 5.25, odd: NaN }, hostile: { __firestoreType: 'timestamp', seconds: 'x' } });
      set(`users/${uid}/notes/1`, { lessonId: 1, text: 'نص وهمي', updatedAt: 1 });
    }
    set('accountDeletions/fake-user-d', { expireAt: new Timestamp(1_900_000_000, 0) });
    set('users/fake-user-c/stopMarksV2/old', { legacy: true });
    set('users/fake-user-c/unknownFuture/x', { future: true });
    await writer.close();
    return written;
  }

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'backup-emulator-'));
    [primary, recovery] = await Promise.all([generateIdentity(), generateIdentity()]);
    recipients = `${await identityToRecipient(primary)} ${await identityToRecipient(recovery)}`;
    identityFile = join(directory, 'recovery.txt');
    writeFileSync(identityFile, `# fake key for this test only\n${recovery}\n`);
    firestore = await openFirestore({ emulator: true });
  });
  afterAll(async () => {
    await wipe();
    await firestore.db.terminate();
    rmSync(directory, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await wipe();
    for (const name of encryptedFiles()) rmSync(join(directory, name));
  });

  it('export → encrypt → decrypt → wipe → restore → identical counts and checksums', async () => {
    const seeded = await seed();

    const backupRun = await run('backup-firestore.mjs', ['--emulator']);
    expect(backupRun.output).toContain(`Documents: ${seeded};`);
    expect(backupRun.output).toContain('matched on attempt 1');
    expect(backupRun.status).toBe(0);
    for (const value of ['fake-user-a', 'fake-user-c', 'ملاحظة', 'AGE-SECRET-KEY']) expect(backupRun.output).not.toContain(value);

    // ملف واحد مشفّر، ولا أثر لأي ملف مقروء.
    expect(readdirSync(directory).sort()).toEqual([...encryptedFiles(), 'recovery.txt'].sort());
    expect(encryptedFiles()).toHaveLength(1);
    const file = join(directory, encryptedFiles()[0]);
    const uploadFolder = mkdtempSync(join(directory, 'upload-'));
    copyFileSync(file, join(uploadFolder, 'backup.age'));
    expect((await run('verify-encrypted-backup.mjs', [uploadFolder])).status).toBe(0);
    rmSync(uploadFolder, { recursive: true });

    const original = await decryptBackup(readFileSync(file), [primary]);
    expect(validateFirestoreBackup(original).documentCount).toBe(seeded);
    expect(original.coverage.collectionPaths).toEqual(expect.arrayContaining(['users/fake-user-c/stopMarksV2', 'users/fake-user-c/unknownFuture']));

    await wipe();
    expect(await firestore.db.listCollections()).toHaveLength(0);

    const dryRun = await run('restore-firestore.mjs', [file, `--identity=${identityFile}`, '--dry-run']);
    expect(dryRun.status).toBe(0);
    expect(dryRun.output).toContain('does NOT delete extra documents');
    expect(await firestore.db.listCollections()).toHaveLength(0);
    const code = /--confirm=([0-9a-f]{12})/.exec(dryRun.output)[1];

    const wrongCode = await run('restore-firestore.mjs', [file, `--identity=${identityFile}`, '--confirm=000000000000', '--emulator']);
    expect(wrongCode.status).toBe(1);
    expect(await firestore.db.listCollections()).toHaveLength(0);

    const restoreRun = await run('restore-firestore.mjs', [file, `--identity=${identityFile}`, `--confirm=${code}`, '--emulator']);
    expect(restoreRun.output).toContain(`Restored ${seeded} documents`);
    expect(restoreRun.output).toContain('every count and checksum matches');
    expect(restoreRun.status).toBe(0);

    // مقارنة مستقلة عن الأمر نفسه.
    const restored = await exportFirestoreBackup(firestore.db, { projectId: EMULATOR_PROJECT_ID });
    expect(restored.documentCount).toBe(seeded);
    expect(buildContentManifest(restored.collections)).toEqual(buildContentManifest(original.collections));
    expect((await firestore.db.doc('announcements/a1').get()).data().at.nanoseconds).toBe(123_456_000);
  });

  it('the drill command runs the same cycle from one step', async () => {
    await seed();
    expect((await run('backup-firestore.mjs', ['--emulator'])).status).toBe(0);
    await wipe();
    const drill = await run('backup-drill.mjs', [], {
      DRILL_INSIDE: '1', DRILL_FILE: join(directory, encryptedFiles()[0]), DRILL_IDENTITY: identityFile,
    });
    expect(drill.output).toContain('Drill complete');
    expect(drill.status).toBe(0);
  });

  it('refuses to restore over existing emulator data', async () => {
    await seed();
    await run('backup-firestore.mjs', ['--emulator']);
    const file = join(directory, encryptedFiles()[0]);
    const code = /--confirm=([0-9a-f]{12})/.exec((await run('restore-firestore.mjs', [file, `--identity=${identityFile}`, '--dry-run'])).output)[1];
    const result = await run('restore-firestore.mjs', [file, `--identity=${identityFile}`, `--confirm=${code}`, '--emulator']);
    expect(result.status).toBe(1);
    expect(result.output).toContain('already contains data');
  });

  it('writes no file when the public keys are missing, and never mixes emulator with production mode', async () => {
    await seed();
    const noKeys = await run('backup-firestore.mjs', ['--emulator'], { BACKUP_RECIPIENTS: '' });
    expect(noKeys.status).toBe(1);
    expect(noKeys.output).toContain('Exactly 2 different age public keys');

    const mixed = await run('backup-firestore.mjs', []);
    expect(mixed.status).toBe(1);
    expect(mixed.output).toContain('--emulator was not given');
    expect(encryptedFiles()).toHaveLength(0);
  });
});
