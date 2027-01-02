// حذف الحساب: تأكيد الهوية ← علامة الحذف ← مسح كل البيانات ← حذف الحساب ← تنظيف الجهاز.
// أي فشل يوقف الخطوات التالية ويُبقي الحساب قابلًا لإعادة المحاولة.
//
// لماذا REST لا SDK؟
//   1) SDK المتصفح لا يسرد المجموعات الفرعية، فيفرض قائمة أسماء مكتوبة يدويًا. استعلام بلا اسم
//      مجموعة مع allDescendants يرجع كل مستند تحت السجل أيًا كان اسمه وعمقه.
//   2) كتابات SDK بلا اتصال تُحفظ وتُرسل لاحقًا: علامة حذف تصل بعد أن تراجع المستخدم.
import type { Auth, User } from 'firebase/auth';
import type * as AuthModNs from 'firebase/auth';
import { getAuthModule, getFirestore } from '../../firebase/config';
import { isSyncDisabled, setSyncDisabled } from '../../utils/librarySync';

type AuthMod = typeof AuthModNs;

/** reauth وstart: لم يُمسّ شيء. data وauth: العلامة موجودة، فالكتابة موقوفة حتى انتهائها */
export type DeletionStage = 'reauth' | 'start' | 'data' | 'auth';

export class AccountDeletionError extends Error {
  readonly stage: DeletionStage;
  readonly code: string;
  /** وقت انتهاء علامة الحذف حين تكون الكتابة السحابية موقوفة */
  readonly blockedUntil: number | null;

  constructor(stage: DeletionStage, cause: unknown, blockedUntil: number | null = null) {
    super(`account deletion stopped at ${stage}`);
    this.stage = stage;
    this.code = String((cause as { code?: unknown } | null)?.code ?? '');
    this.blockedUntil = blockedUntil;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
// منتصف النافذة التي تقبلها القواعد (يوم إلى ثلاثة)، فلا يرفضها انحراف ساعة الجهاز
const MARKER_LIFETIME_MS = 2 * DAY_MS;
const PAGE_SIZE = 300;
const REQUEST_TIMEOUT_MS = 20_000;
const LOCAL_CLEAR_TIMEOUT_MS = 5_000;
export const FIRESTORE_ORIGIN = 'https://firestore.googleapis.com';

function userStore(user: User, projectId: string, origin: string) {
  const root = `projects/${projectId}/databases/(default)/documents`;
  const record = `${root}/users/${user.uid}`;
  const marker = `${root}/accountDeletions/${user.uid}`;

  const request = async (path: string, body?: unknown): Promise<unknown> => {
    const token = await user.getIdToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${origin}/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        signal: controller.signal,
      });
      if (response.status === 404 && !body) return null;
      if (!response.ok) throw Object.assign(new Error(`firestore ${response.status}`), { code: `http/${response.status}` });
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    readMarker: async (): Promise<number | null> => {
      const found = await request(marker) as { fields?: { expireAt?: { timestampValue?: string } } } | null;
      return found ? Date.parse(found.fields?.expireAt?.timestampValue ?? '') || Date.now() : null;
    },
    createMarker: async (expireAt: number): Promise<void> => {
      const fields = { expireAt: { timestampValue: new Date(expireAt).toISOString() } };
      await request(`${root}:commit`, {
        writes: [{ update: { name: marker, fields }, currentDocument: { exists: false } }],
      });
    },
    listDescendants: async (): Promise<string[]> => {
      const rows = await request(`${record}:runQuery`, {
        structuredQuery: {
          select: { fields: [{ fieldPath: '__name__' }] },
          from: [{ allDescendants: true }],
          limit: PAGE_SIZE,
        },
      }) as Array<{ document?: { name: string } }>;
      return rows.flatMap((row) => (row.document ? [row.document.name] : []));
    },
    remove: (names: string[]) => request(`${root}:commit`, { writes: names.map((name) => ({ delete: name })) }),
    record,
  };
}

export const usesPassword = (user: { providerData?: Array<{ providerId: string }> }): boolean =>
  Boolean(user.providerData?.some((provider) => provider.providerId === 'password'));

async function reauthenticate(user: User, authMod: AuthMod, password: string): Promise<void> {
  if (usesPassword(user)) {
    await authMod.reauthenticateWithCredential(user, authMod.EmailAuthProvider.credential(user.email ?? '', password));
  } else {
    await authMod.reauthenticateWithPopup(user, new authMod.GoogleAuthProvider());
  }
}

const GONE = ['auth/user-not-found', 'auth/user-token-expired'];
const isGone = (error: unknown): boolean => GONE.includes((error as { code?: string } | null)?.code ?? '');

/** انقطاع الشبكة بعد وصول الطلب يبدو فشلًا مع أن الحساب حُذف: نسأل الخادم قبل الحكم */
async function removeAuthAccount(user: User, authMod: AuthMod): Promise<void> {
  try {
    await authMod.deleteUser(user);
  } catch (error) {
    if (isGone(error)) return;
    const gone = await user.reload().then(() => false, isGone);
    if (!gone) throw error;
  }
}

interface DeleteAccountArgs { auth: Auth; authMod: AuthMod; password?: string; origin?: string }

/** الحذف في السحابة وحدها. يرمي AccountDeletionError عند أول خطوة تفشل */
export async function deleteCloudAccount({
  auth, authMod, password = '', origin = FIRESTORE_ORIGIN,
}: DeleteAccountArgs): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new AccountDeletionError('reauth', { code: 'auth/no-current-user' });
  try {
    await reauthenticate(user, authMod, password);
  } catch (error) {
    throw new AccountDeletionError('reauth', error);
  }

  const store = userStore(user, auth.app.options.projectId ?? '', origin);
  const wasPaused = isSyncDisabled(user.uid);
  setSyncDisabled(user.uid, true);

  let blockedUntil: number | null = null;
  let markerAttempted = false;
  try {
    blockedUntil = await store.readMarker();
    // قراءة تجريبية قبل أول تغيير: اتصال مقطوع أو صلاحية مرفوضة لا يجوز أن يوقفا كتابة الحساب أيامًا
    await store.listDescendants();
    if (blockedUntil === null) {
      const expireAt = Date.now() + MARKER_LIFETIME_MS;
      markerAttempted = true;
      await store.createMarker(expireAt);
      blockedUntil = expireAt;
    }
  } catch (error) {
    // ردّ ضائع بعد إنشاء العلامة: نتحقق، وإن تعذّر التحقق نفترض الأسوأ حتى لا نعد بحفظ متوقف
    if (blockedUntil === null && markerAttempted) {
      blockedUntil = await store.readMarker().catch(() => Date.now() + MARKER_LIFETIME_MS);
    }
    if (blockedUntil !== null) throw new AccountDeletionError('data', error, blockedUntil);
    if (!wasPaused) setSyncDisabled(user.uid, false);
    throw new AccountDeletionError('start', error);
  }

  try {
    // لا كتابة جديدة بعد العلامة، فالقائمة الفارغة تعني أن السجل فارغ فعلًا
    for (let names = await store.listDescendants(); names.length > 0; names = await store.listDescendants()) {
      await store.remove(names);
    }
    await store.remove([store.record]);
  } catch (error) {
    throw new AccountDeletionError('data', error, blockedUntil);
  }

  try {
    await removeAuthAccount(user, authMod);
  } catch (error) {
    throw new AccountDeletionError('auth', error, blockedUntil);
  }
}

/** يمسح كل مفتاح محلي يحمل معرّف الحساب، ونسخة Firestore المخزنة. يرجع false إن بقي شيء */
export async function clearLocalAccount(uid: string): Promise<boolean> {
  let cleared = true;
  for (const area of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = window[area];
      Object.keys(storage).filter((key) => key.includes(uid)).forEach((key) => storage.removeItem(key));
    } catch {
      cleared = false;
    }
  }
  const clearDatabase = (async () => {
    const { db, fsMod } = await getFirestore();
    await fsMod.terminate(db);
    await fsMod.clearIndexedDbPersistence(db);
    return true;
  })().catch(() => false);
  const timeout = new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), LOCAL_CLEAR_TIMEOUT_MS); });
  return (await Promise.race([clearDatabase, timeout])) && cleared;
}

/** المسار الكامل من الإعدادات. لا يرجع بعد النجاح إلا وقد انتقل إلى صفحة التأكيد */
export async function deleteAccountOnThisDevice(password: string): Promise<void> {
  const { auth, authMod } = await getAuthModule();
  const uid = auth.currentUser?.uid ?? '';
  await deleteCloudAccount({ auth, authMod, password });
  const cleared = await clearLocalAccount(uid);
  // تحميل كامل لأن عميل Firestore أُغلق. الصفحة ثابتة وتعمل بلا حساب
  window.location.replace(cleared ? '/delete-account/#done' : '/delete-account/#done-device');
}

/** وقت انتهاء علامة حذف لم يكتمل، أو null إن لم توجد */
export async function getDeletionDeadline(): Promise<number | null> {
  const { auth } = await getAuthModule();
  if (!auth.currentUser) return null;
  return userStore(auth.currentUser, auth.app.options.projectId ?? '', FIRESTORE_ORIGIN).readMarker();
}
