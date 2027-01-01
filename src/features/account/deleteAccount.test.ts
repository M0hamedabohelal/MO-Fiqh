// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { Auth } from 'firebase/auth';
import type * as AuthModNs from 'firebase/auth';

const fsMod = { terminate: vi.fn(async () => {}), clearIndexedDbPersistence: vi.fn(async () => {}) };
vi.mock('../../firebase/config', () => ({
  getFirestore: async () => ({ db: {}, fsMod }),
  getAuthModule: vi.fn(),
}));

import { clearLocalAccount, deleteCloudAccount, FIRESTORE_ORIGIN, type AccountDeletionError } from './deleteAccount';
import { deletionErrorText, syncReturnText } from './messages';
import { isSyncDisabled, setSyncDisabled } from '../../utils/librarySync';

const UID = 'uid-1234567890';
const codeError = (code: string) => Object.assign(new Error(code), { code });

/** خادم صغير يسجل ترتيب الخطوات، ويفشل عند الخطوة المطلوبة */
function setup({ failAt = '', providers = ['password'], docs = ['a', 'b'], marker = null as string | null } = {}) {
  const steps: string[] = [];
  const state = { docs: [...docs], marker };
  const step = (name: string): void => {
    steps.push(name);
    if (name === failAt) throw new TypeError('Failed to fetch');
  };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token');
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (!body) {
      step('read-marker');
      return state.marker ? reply({ fields: { expireAt: { timestampValue: state.marker } } }) : reply({}, 404);
    }
    if (url.endsWith(':runQuery')) {
      step('list');
      return reply(state.docs.length ? state.docs.map((name) => ({ document: { name } })) : [{ readTime: 'now' }]);
    }
    if (body.writes[0].update) {
      step('create-marker');
      state.marker = body.writes[0].update.fields.expireAt.timestampValue;
      return reply({});
    }
    step('delete-data');
    const removed = body.writes.map((write: { delete: string }) => write.delete);
    state.docs = state.docs.filter((name) => !removed.includes(name));
    return reply({});
  }));

  const user = {
    uid: UID, email: 'me@example.com', providerData: providers.map((providerId) => ({ providerId })),
    getIdToken: async () => 'token', reload: vi.fn(async () => {}),
  };
  const reauth = (name: string) => vi.fn(async () => { steps.push(name); if (failAt === name) throw codeError('auth/invalid-credential'); });
  const authMod = {
    EmailAuthProvider: { credential: (email: string, password: string) => ({ email, password }) },
    GoogleAuthProvider: class {},
    reauthenticateWithCredential: reauth('password'),
    reauthenticateWithPopup: reauth('google'),
    deleteUser: vi.fn(async () => { steps.push('delete-user'); if (failAt === 'delete-user') throw codeError('auth/network-request-failed'); }),
  };
  const auth = { currentUser: user, app: { options: { projectId: 'p' } } } as unknown as Auth;
  const run = () => deleteCloudAccount({ auth, authMod: authMod as unknown as typeof AuthModNs, password: 'secret' });
  const fail = () => run().then(() => { throw new Error('توقعنا فشلًا'); }, (error: AccountDeletionError) => error);
  return { steps, state, user, authMod, run, fail };
}

describe('حذف الحساب — ترتيب الخطوات', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); setSyncDisabled(UID, false); vi.clearAllMocks(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('الهوية ثم العلامة ثم البيانات ثم الحساب، ولا يُحذف الحساب قبل تأكيد خلو السجل', async () => {
    const { steps, run, authMod } = setup();
    await run();
    expect(steps).toEqual(['password', 'read-marker', 'list', 'create-marker', 'list', 'delete-data', 'list', 'delete-data', 'delete-user']);
    expect(authMod.reauthenticateWithCredential).toHaveBeenCalledWith(expect.anything(), { email: 'me@example.com', password: 'secret' });
    expect(isSyncDisabled(UID)).toBe(true);
  });

  it('حساب أُنشئ بـGoogle يؤكد بـGoogle لا بكلمة مرور', async () => {
    const { steps, run } = setup({ providers: ['google.com'] });
    await run();
    expect(steps[0]).toBe('google');
    expect(steps).not.toContain('password');
  });

  it('فشل تأكيد الهوية: لا طلب واحد إلى قاعدة البيانات، والمزامنة كما هي', async () => {
    const { steps, fail } = setup({ failAt: 'password' });
    const error = await fail();
    expect(error).toMatchObject({ stage: 'reauth', code: 'auth/invalid-credential', blockedUntil: null });
    expect(steps).toEqual(['password']);
    expect(isSyncDisabled(UID)).toBe(false);
    expect(deletionErrorText(error)).toBe('كلمة المرور غير صحيحة. لم يُحذف أي شيء.');
  });

  it.each(['read-marker', 'list'])('فشل %s قبل العلامة: لم يتغير شيء والمزامنة تعود', async (failAt) => {
    const { state, fail } = setup({ failAt });
    const error = await fail();
    expect(error).toMatchObject({ stage: 'start', blockedUntil: null });
    expect(state.marker).toBeNull();
    expect(state.docs).toEqual(['a', 'b']);
    expect(isSyncDisabled(UID)).toBe(false);
    expect(deletionErrorText(error)).toContain('لم يُحذف أي شيء');
  });

  it('من أوقف المزامنة بنفسه لا نعيد تشغيلها له بعد فشل البداية', async () => {
    setSyncDisabled(UID, true);
    await setup({ failAt: 'list' }).fail();
    expect(isSyncDisabled(UID)).toBe(true);
  });

  it('رفض إنشاء العلامة: لم يبدأ الحذف', async () => {
    const { fail } = setup({ failAt: 'create-marker' });
    expect(await fail()).toMatchObject({ stage: 'start', blockedUntil: null });
    expect(isSyncDisabled(UID)).toBe(false);
  });

  it('فشل أثناء المسح: الحساب باقٍ، والرسالة تذكر التوقف ومدته وإمكانية الإعادة', async () => {
    const { steps, fail } = setup({ failAt: 'delete-data' });
    const error = await fail();
    expect(error.stage).toBe('data');
    expect(steps).not.toContain('delete-user');
    expect(isSyncDisabled(UID)).toBe(true);
    const text = deletionErrorText(error);
    expect(text).toContain('لم يكتمل حذف الحساب');
    expect(text).toContain('الحفظ السحابي متوقف على كل أجهزتك حتى تنتهي مهلة الحذف');
    expect(text).toContain('يمكنك إعادة محاولة الحذف في أي وقت');
  });

  it('إعادة المحاولة تستخدم العلامة الموجودة ولا تحاول تعديلها', async () => {
    const { steps, run } = setup({ marker: new Date(Date.now() + 86_400_000).toISOString() });
    await run();
    expect(steps).not.toContain('create-marker');
    expect(steps[steps.length - 1]).toBe('delete-user');
  });

  it('فشل حذف الحساب: يُبلَّغ بأن البيانات حُذفت والحساب باقٍ', async () => {
    const { fail } = setup({ failAt: 'delete-user' });
    const error = await fail();
    expect(error.stage).toBe('auth');
    expect(deletionErrorText(error)).toContain('حُذفت بياناتك السحابية، لكن تعذّر حذف الحساب نفسه');
  });

  it('انقطاع بعد وصول طلب الحذف: إن قال الخادم إن الحساب غير موجود فقد نجح', async () => {
    const { user, run } = setup({ failAt: 'delete-user' });
    user.reload.mockRejectedValueOnce(codeError('auth/user-token-expired'));
    await expect(run()).resolves.toBeUndefined();
  });

  it('سياسة أمان المحتوى الحالية تسمح بعنوان الطلبات دون تعديل', () => {
    const csp = /connect-src([^;]+);/.exec(readFileSync('firebase.json', 'utf8'))?.[1] ?? '';
    expect(csp.split(' ')).toContain(FIRESTORE_ORIGIN);
  });
});

describe('حذف الحساب — تنظيف الجهاز', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks(); });

  it('يمسح كل مفتاح يحمل معرّف الحساب، ويترك بيانات الحسابات الأخرى وإعدادات الجهاز', async () => {
    const mine = ['library_local_v1_', 'library_stamps_v1_', 'library_sync_disabled_', 'library_guest_notes_v1_', 'stopMarks_v2_', 'fiqh_visit_days_', 'readAnnouncements_'];
    mine.forEach((prefix) => { localStorage.setItem(prefix + UID, '1'); localStorage.setItem(`${prefix}other-user`, '1'); });
    localStorage.setItem('theme', 'dark');
    sessionStorage.setItem(`x_${UID}`, '1');
    expect(await clearLocalAccount(UID)).toBe(true);
    expect(Object.keys(localStorage).filter((key) => key.includes(UID))).toEqual([]);
    expect(Object.keys(localStorage)).toHaveLength(mine.length + 1);
    expect(sessionStorage.length).toBe(0);
    expect(fsMod.terminate.mock.invocationCallOrder[0]).toBeLessThan(fsMod.clearIndexedDbPersistence.mock.invocationCallOrder[0]);
  });

  it('يعترف بأن شيئًا بقي إن تعذّر مسح نسخة Firestore (تبويب آخر مفتوح)', async () => {
    fsMod.clearIndexedDbPersistence.mockRejectedValueOnce(codeError('failed-precondition'));
    expect(await clearLocalAccount(UID)).toBe(false);
  });
});

describe('موعد رجوع الحفظ', () => {
  it('يذكر التاريخ قبل انتهائه، ولا يعد بموعد مضى', () => {
    const now = Date.parse('2027-01-02T10:00:00Z');
    expect(syncReturnText(now + 86_400_000, now)).toContain('يناير');
    expect(syncReturnText(now - 1, now)).toBe('انتهت مهلة الحذف، ويعود الحفظ السحابي خلال يوم تقريبًا');
  });
});
