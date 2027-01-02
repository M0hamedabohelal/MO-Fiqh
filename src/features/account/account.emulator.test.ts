// @vitest-environment node
// حذف الحساب واستعادة كلمة المرور على محاكيي Auth وFirestore بقواعد firestore.rules الحقيقية.
// كل الحسابات والبيانات وهمية. التشغيل: npm run test:rules:emulator
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import * as authMod from 'firebase/auth';
import * as fs from 'firebase/firestore';
import { deleteCloudAccount, type AccountDeletionError } from './deleteAccount';
import { requestPasswordReset } from './passwordReset';
import { isSyncDisabled, setSyncDisabled } from '../../utils/librarySync';

const FIRESTORE = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
// مشروع المحاكي نفسه: محاكي Auth يصدر رموزه باسمه، فلا بد أن يطابقه محاكي Firestore
const PROJECT_ID = process.env.GCLOUD_PROJECT ?? 'fqh-rules-test';
const ORIGIN = `http://${FIRESTORE}`;
const DOCS = `projects/${PROJECT_ID}/databases/(default)/documents`;
const PASSWORD = 'fake-password-1';
const DAY = 24 * 60 * 60 * 1000;
let counter = 0;

const LIBRARY = { bookmarks: ['1'], readLessons: ['2'], highlights: [], notes: { 1: 'نص' }, updatedAt: { 'bm:1': 1 } };
// كل ما كتبه أي إصدار سابق، مع مجموعة لا يعرفها الكود ومستند تحت أب غير موجود
const RECORD: Record<string, Record<string, unknown>> = {
  'data/library': LIBRARY,
  'data/announcementReads': { items: ['a'], updatedAt: 1 },
  'data/preferences': { theme: 'dark' },
  'data/visits': { items: ['2026-10-20'] },
  'notes/1': { lessonId: 1, text: 'ملاحظة', updatedAt: 1 },
  'stopMarksV2/book': { lessonId: '3' },
  'neverHeardOf/a/missingParent/b': { deep: true },
};

describe.runIf(Boolean(FIRESTORE && AUTH))('حذف الحساب — محاكيا Auth وFirestore', () => {
  let testEnv: RulesTestEnvironment;
  const apps: FirebaseApp[] = [];
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    const { initializeTestEnvironment } = await import('@firebase/rules-unit-testing');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8') },
    });
  }, 30_000);
  beforeEach(async () => {
    await testEnv.clearFirestore();
    await realFetch(`http://${AUTH}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await Promise.all(apps.splice(0).map((app) => deleteApp(app)));
  });
  afterAll(async () => { await testEnv.cleanup(); });

  /** جهاز مستقل: تطبيق وجلسة وعميل Firestore خاص به */
  const newDevice = () => {
    counter += 1;
    const app = initializeApp({ projectId: PROJECT_ID, apiKey: 'fake-key' }, `account-${counter}`);
    apps.push(app);
    const auth = authMod.initializeAuth(app);
    authMod.connectAuthEmulator(auth, `http://${AUTH}`, { disableWarnings: true });
    const db = fs.getFirestore(app);
    const [host, port] = FIRESTORE!.split(':');
    fs.connectFirestoreEmulator(db, host, Number(port));
    return { auth, db };
  };
  const signUp = async (email: string) => {
    const device = newDevice();
    const { user } = await authMod.createUserWithEmailAndPassword(device.auth, email, PASSWORD);
    return { ...device, uid: user.uid };
  };
  const signIn = async (email: string) => {
    const device = newDevice();
    const { user } = await authMod.signInWithEmailAndPassword(device.auth, email, PASSWORD);
    return { ...device, uid: user.uid };
  };
  const googleCredential = (sub: string) => authMod.GoogleAuthProvider.credential(
    JSON.stringify({ sub, email: `${sub}@example.com`, email_verified: true }),
  );
  const seedRecord = (uid: string, docs = RECORD) => testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.doc(`users/${uid}`).set({ legacyRoot: true });
    for (const [path, data] of Object.entries(docs)) await db.doc(`users/${uid}/${path}`).set(data);
  });
  /** كل ما بقي تحت السجل بصلاحية المالك الإدارية، مستقلًا عن كود الحذف وعن القواعد */
  const remaining = async (uid: string): Promise<string[]> => {
    const response = await realFetch(`${ORIGIN}/v1/${DOCS}/users/${uid}:runQuery`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner' },
      body: JSON.stringify({ structuredQuery: { from: [{ allDescendants: true }] } }),
    });
    const rows = await response.json() as Array<{ document?: { name: string } }>;
    const names = rows.flatMap((row) => (row.document ? [row.document.name.split(`/users/${uid}/`)[1]] : []));
    const root = await realFetch(`${ORIGIN}/v1/${DOCS}/users/${uid}`, { headers: { Authorization: 'Bearer owner' } });
    return [...names, ...(root.ok ? ['(root)'] : [])].sort();
  };
  const ALL = [...Object.keys(RECORD), '(root)'].sort();
  const readMarker = async (uid: string): Promise<Record<string, unknown> | undefined> => {
    let data: Record<string, unknown> | undefined;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      data = (await context.firestore().doc(`accountDeletions/${uid}`).get()).data();
    });
    return data;
  };
  const remove = (device: { auth: authMod.Auth }, over: Partial<Parameters<typeof deleteCloudAccount>[0]> = {}) =>
    deleteCloudAccount({ auth: device.auth, authMod, password: PASSWORD, origin: ORIGIN, ...over });
  const failure = (run: Promise<void>): Promise<AccountDeletionError> =>
    run.then(() => { throw new Error('توقعنا فشل الحذف'); }, (error: AccountDeletionError) => error);
  /** يُسقط طلبات Firestore التي يختارها الاختبار، قبل وصولها أو بعد تنفيذها */
  const breakRequests = (choose: (body: string, url: string) => boolean, { afterServer = false } = {}) => {
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const broken = url.startsWith(ORIGIN) && choose(String(init?.body ?? ''), url);
      if (broken && !afterServer) throw new TypeError('Failed to fetch');
      const response = await realFetch(url, init);
      if (broken) throw new TypeError('Failed to fetch');
      return response;
    });
  };

  it('يحذف كل مستند ومجموعة تحت السجل ثم الحساب، ولا يمس مستخدمًا آخر', async () => {
    const leaver = await signUp('leaver@example.com');
    const other = await signUp('other@example.com');
    await seedRecord(leaver.uid);
    await seedRecord(other.uid);
    expect(await remaining(leaver.uid)).toEqual(ALL);

    await remove(leaver);

    expect(await remaining(leaver.uid)).toEqual([]);
    expect(await remaining(other.uid)).toEqual(ALL);
    await expect(signIn('leaver@example.com')).rejects.toMatchObject({ code: expect.stringMatching(/user-not-found|invalid-credential/) });
    await expect(signIn('other@example.com')).resolves.toMatchObject({ uid: other.uid });

    const marker = await readMarker(leaver.uid);
    expect(Object.keys(marker ?? {})).toEqual(['expireAt']);
    const left = (marker!.expireAt as { toMillis: () => number }).toMillis() - Date.now();
    expect(left).toBeGreaterThan(DAY);
    expect(left).toBeLessThan(3 * DAY);
    expect(await readMarker(other.uid)).toBeUndefined();
  });

  it('سجل أكبر من صفحة واحدة يُحذف كاملًا', async () => {
    const leaver = await signUp('big@example.com');
    await seedRecord(leaver.uid);
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      for (let start = 0; start < 700; start += 350) {
        const batch = db.batch();
        for (let i = start; i < start + 350; i += 1) batch.set(db.doc(`users/${leaver.uid}/notes/n${i}`), { text: 'x' });
        await batch.commit();
      }
    });
    await remove(leaver);
    expect(await remaining(leaver.uid)).toEqual([]);
  });

  it('كلمة مرور خاطئة لا تحذف شيئًا ولا توقف الحفظ', async () => {
    const leaver = await signUp('wrong@example.com');
    await seedRecord(leaver.uid);
    const error = await failure(remove(leaver, { password: 'not-the-password' }));
    expect(error.stage).toBe('reauth');
    expect(error.blockedUntil).toBeNull();
    expect(await remaining(leaver.uid)).toEqual(ALL);
    expect(await readMarker(leaver.uid)).toBeUndefined();
    expect(isSyncDisabled(leaver.uid)).toBe(false);
    await expect(fs.setDoc(fs.doc(leaver.db, `users/${leaver.uid}/data/library`), LIBRARY)).resolves.toBeUndefined();
    await expect(signIn('wrong@example.com')).resolves.toBeTruthy();
  });

  it('حساب Google: حساب مختلف لا يحذف شيئًا، والحساب نفسه يكمل الحذف', async () => {
    const device = newDevice();
    const { user } = await authMod.signInWithCredential(device.auth, googleCredential('google-owner'));
    await seedRecord(user.uid);
    // النافذة المنبثقة وحدها مستبدلة: التحقق من الهوية يجريه خادم المحاكي
    const withPopup = (sub: string) => ({
      ...authMod,
      reauthenticateWithPopup: ((target: authMod.User) => authMod.reauthenticateWithCredential(target, googleCredential(sub))) as typeof authMod.reauthenticateWithPopup,
    });
    const error = await failure(remove(device, { authMod: withPopup('someone-else'), password: '' }));
    expect(error).toMatchObject({ stage: 'reauth', code: 'auth/user-mismatch' });
    expect(await remaining(user.uid)).toEqual(ALL);
    expect(await readMarker(user.uid)).toBeUndefined();

    await remove(device, { authMod: withPopup('google-owner'), password: '' });
    expect(await remaining(user.uid)).toEqual([]);
  });

  it('فشل في منتصف المسح: الحساب باقٍ، والكتابة موقوفة، وإعادة المحاولة تكمل الحذف', async () => {
    const leaver = await signUp('midway@example.com');
    await seedRecord(leaver.uid, {
      ...RECORD, ...Object.fromEntries(Array.from({ length: 320 }, (_, i) => [`notes/extra${i}`, { text: 'x' }])),
    });
    let deletes = 0;
    breakRequests((body) => body.includes('"delete"') && (deletes += 1) === 2);
    const error = await failure(remove(leaver));
    expect(error.stage).toBe('data');
    expect(error.blockedUntil).toBeGreaterThan(Date.now() + DAY);
    const left = await remaining(leaver.uid);
    expect(left.length).toBeGreaterThan(0);
    expect(left.length).toBeLessThan(ALL.length + 320);

    vi.unstubAllGlobals();
    const again = await signIn('midway@example.com');
    await expect(fs.setDoc(fs.doc(again.db, `users/${leaver.uid}/data/library`), LIBRARY)).rejects.toMatchObject({ code: 'permission-denied' });
    await remove(again);
    expect(await remaining(leaver.uid)).toEqual([]);
    await expect(signIn('midway@example.com')).rejects.toBeTruthy();
  });

  it('فشل حذف الحساب بعد المسح: لا شيء يعود، والمحاولة التالية تنجح بالعلامة نفسها', async () => {
    const leaver = await signUp('auth-fails@example.com');
    await seedRecord(leaver.uid);
    const broken = { ...authMod, deleteUser: () => Promise.reject(Object.assign(new Error('offline'), { code: 'auth/network-request-failed' })) };
    const error = await failure(remove(leaver, { authMod: broken }));
    expect(error.stage).toBe('auth');
    expect(await remaining(leaver.uid)).toEqual([]);
    const marker = await readMarker(leaver.uid);

    const again = await signIn('auth-fails@example.com');
    await expect(fs.setDoc(fs.doc(again.db, `users/${leaver.uid}/data/library`), LIBRARY)).rejects.toMatchObject({ code: 'permission-denied' });
    await remove(again);
    expect(await readMarker(leaver.uid)).toEqual(marker);
    await expect(signIn('auth-fails@example.com')).rejects.toBeTruthy();
  });

  it('انقطاع قبل البداية لا يوقف الحفظ، وضياع الرد بعد إنشاء العلامة يُبلَّغ كما هو', async () => {
    const leaver = await signUp('lost-reply@example.com');
    await seedRecord(leaver.uid);
    breakRequests(() => true);
    expect(await failure(remove(leaver))).toMatchObject({ stage: 'start', blockedUntil: null });
    expect(await readMarker(leaver.uid)).toBeUndefined();
    expect(isSyncDisabled(leaver.uid)).toBe(false);

    breakRequests((body) => body.includes('"expireAt"'), { afterServer: true });
    const error = await failure(remove(leaver));
    expect(error.stage).toBe('data');
    expect(error.blockedUntil).toBeGreaterThan(Date.now() + DAY);
    expect(await readMarker(leaver.uid)).toBeDefined();
    expect(await remaining(leaver.uid)).toEqual(ALL);
    expect(isSyncDisabled(leaver.uid)).toBe(true);
    setSyncDisabled(leaver.uid, false);
  });

  it('جهاز ثان برمز صالح: لا يحذف العلامة، ولا يكتب بعدها، وكتابته المؤجلة بلا اتصال تُرفض', async () => {
    const first = await signUp('two-devices@example.com');
    const second = await signIn('two-devices@example.com');
    const { uid } = first;
    await seedRecord(uid);
    const path = (name: string) => fs.doc(second.db, `users/${uid}/${name}`);

    // تعديل بلا اتصال محفوظ في الجهاز الثاني قبل الحذف
    await fs.disableNetwork(second.db);
    const queued = [
      fs.setDoc(path('data/library'), LIBRARY),
      fs.setDoc(path('notes/9'), { lessonId: 9, text: 'كُتبت بلا اتصال', updatedAt: 1 }),
      fs.setDoc(path('data/announcementReads'), { items: ['b'], updatedAt: 2 }, { merge: true }),
    ].map((write) => write.then(() => 'saved', (error: { code: string }) => error.code));

    await remove(first);
    await fs.enableNetwork(second.db);
    expect(await Promise.all(queued)).toEqual(['permission-denied', 'permission-denied', 'permission-denied']);

    // الرمز نفسه ما زال مقبولًا بعد حذف الحساب: العلامة هي ما يمنع الكتابة لا انتهاء الرمز
    const marker = fs.doc(second.db, `accountDeletions/${uid}`);
    expect((await fs.getDocFromServer(marker)).exists()).toBe(true);
    await expect(fs.deleteDoc(marker)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(fs.setDoc(marker, { expireAt: new Date(Date.now() + 2 * DAY) })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(fs.setDoc(path('data/library'), LIBRARY)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(fs.setDoc(path('data/preferences'), { theme: 'dark' })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(await remaining(uid)).toEqual([]);
  });

  it('مستخدم آخر لا يستطيع سرد أو حذف شيء من السجل بالاستعلام العام نفسه', async () => {
    const owner = await signUp('owner@example.com');
    const stranger = await signUp('stranger@example.com');
    await seedRecord(owner.uid);
    const token = await stranger.auth.currentUser!.getIdToken();
    const post = (path: string, body: unknown) => realFetch(`${ORIGIN}/v1/${DOCS}${path}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    });
    const query = { structuredQuery: { from: [{ allDescendants: true }] } };
    expect((await post(`/users/${owner.uid}:runQuery`, query)).status).toBe(403);
    expect((await post(':runQuery', query)).status).toBe(403);
    for (const path of Object.keys(RECORD)) {
      expect((await post(':commit', { writes: [{ delete: `${DOCS}/users/${owner.uid}/${path}` }] })).status).toBe(403);
    }
    expect(await remaining(owner.uid)).toEqual(ALL);
  });
});

describe.runIf(Boolean(AUTH))('استعادة كلمة المرور — محاكي Auth', () => {
  const config = `http://${AUTH}/identitytoolkit.googleapis.com/v2/projects/${PROJECT_ID}/config`;
  const setProtection = (enabled: boolean) => fetch(`${config}?updateMask=emailPrivacyConfig.enableImprovedEmailPrivacy`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ emailPrivacyConfig: { enableImprovedEmailPrivacy: enabled } }),
  });
  afterAll(async () => { await setProtection(false); });

  it.each([false, true])('بريد مسجل وغير مسجل: الرسالة نفسها حرفيًا (حماية التعداد في المشروع: %s)', async (enabled) => {
    expect((await setProtection(enabled)).ok).toBe(true);
    counter += 1;
    const app = initializeApp({ projectId: PROJECT_ID, apiKey: 'fake-key' }, `reset-${counter}`);
    const auth = authMod.initializeAuth(app);
    authMod.connectAuthEmulator(auth, `http://${AUTH}`, { disableWarnings: true });
    const known = `known-${enabled}@example.com`;
    const unknown = `unknown-${enabled}@example.com`;
    await authMod.createUserWithEmailAndPassword(auth, known, PASSWORD);

    const source = async () => ({ auth, authMod });
    const first = await requestPasswordReset(known, source);
    const second = await requestPasswordReset(unknown, source);
    expect(second).toEqual(first);
    expect(first.sent).toBe(true);

    const codes = await (await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT_ID}/oobCodes`)).json() as { oobCodes: Array<{ email: string; requestType: string }> };
    expect(codes.oobCodes.filter((code) => code.email === known).map((code) => code.requestType)).toEqual(['PASSWORD_RESET']);
    expect(codes.oobCodes.filter((code) => code.email === unknown)).toEqual([]);
    await deleteApp(app);
  });
});

