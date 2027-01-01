// @vitest-environment jsdom
// جهازان حقيقيان على مكتبة واحدة: كل جهاز يشغّل useUserLibrary وuseLibrarySync الفعليين
// بتخزين محلي وعميل Firestore مستقلين.
//   - مع FIRESTORE_EMULATOR_HOST (في CI): SDK الحقيقي والمحاكي وقواعد firestore.rules.
//   - بدونه (npm test): خادم وهمي بالسلوك نفسه، انظر src/test/fakeFirestore.ts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useSyncExternalStore } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { FakeClient, FakeServer, fakeFirestoreModule } from '../test/fakeFirestore';
import type { LibrarySyncInput } from '../features/library';
import type { Lesson } from '../types';

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT_ID = 'fqh-two-devices-test';
const SETTLE = { timeout: 15_000, interval: 50 };

type LibraryDoc = Record<string, unknown> & {
  bookmarks: string[]; readLessons: string[]; notes: Record<string, string>;
  highlights: Array<{ id: string; color?: string }>; updatedAt: Record<string, number>;
  stopMarks: Record<string, { lessonId: string | null }>;
};
interface Connection { db: unknown; goOffline: () => Promise<void>; goOnline: () => Promise<void> }

const libraryPath = (uid: string): string => `users/${uid}/data/library`;
const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

let testEnv: RulesTestEnvironment | null = null;
let fakeServer = new FakeServer();
// المزامنة تستورد طبقة Firebase استيرادًا مؤجلًا، فيأخذ كل جهاز آخر نسخة محاكاة لا نسخته.
// لذلك يحمل معرّف المستخدم وسم الجهاز، وdoc وحدها تختار عميله وتحذف الوسم من المسار.
const clients = new Map<string, unknown>();
const firestoreModule = async () => {
  const base = EMULATOR
    ? await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
    : fakeFirestoreModule;
  const makeRef = base.doc as (db: unknown, path: string) => unknown;
  return {
    ...base,
    doc: (_db: unknown, path: string) => {
      const tag = /~\w+/.exec(path)?.[0] ?? '';
      return makeRef(clients.get(tag), path.replace(tag, ''));
    },
  };
};
const cleanups: Array<() => Promise<void> | void> = [];
let counter = 0;

// بلا act عمدًا: act يؤجل رسم React لكل الأجهزة حتى ينتهي، والمزامنة تعتمد على التوقيت الفعلي
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });

beforeAll(async () => {
  if (!EMULATOR) return;
  const { initializeTestEnvironment } = await import('@firebase/rules-unit-testing');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8') },
  });
}, 30_000);

afterAll(async () => { await testEnv?.cleanup(); });

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  fakeServer = new FakeServer();
  vi.doUnmock('firebase/firestore');
});

async function connect(uid: string): Promise<Connection> {
  if (!EMULATOR) {
    const client = new FakeClient(fakeServer);
    return { db: client, goOffline: () => client.goOffline(), goOnline: () => client.goOnline() };
  }
  const { initializeApp, deleteApp } = await import('firebase/app');
  const fs = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
  counter += 1;
  const app = initializeApp({ projectId: PROJECT_ID, apiKey: 'test' }, `device-${counter}`);
  // كاش LRU يبقى بعد إغلاق المستمع، فيحاكي كاش IndexedDB عند إعادة فتح التطبيق
  const db = fs.initializeFirestore(app, {
    localCache: fs.memoryLocalCache({ garbageCollector: fs.memoryLruGarbageCollector() }),
  });
  const [host, port] = EMULATOR.split(':');
  fs.connectFirestoreEmulator(db, host, Number(port), { mockUserToken: { sub: uid, user_id: uid } });
  cleanups.push(async () => { await fs.terminate(db); await deleteApp(app); });
  return { db, goOffline: () => fs.disableNetwork(db), goOnline: () => fs.enableNetwork(db) };
}

async function readCloud(uid: string): Promise<LibraryDoc | undefined> {
  if (!testEnv) return fakeServer.docs.get(libraryPath(uid)) as LibraryDoc | undefined;
  let data: LibraryDoc | undefined;
  await testEnv.withSecurityRulesDisabled(async (context) => {
    data = (await context.firestore().doc(libraryPath(uid)).get()).data() as LibraryDoc | undefined;
  });
  return data;
}

async function seedCloud(uid: string, over: Partial<LibraryDoc>): Promise<void> {
  const data: LibraryDoc = {
    bookmarks: [], readLessons: [], notes: {}, highlights: [], stopMarks: {}, theme: 'dark', updatedAt: {}, ...over,
  };
  if (!testEnv) { fakeServer.write(libraryPath(uid), data); return; }
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await context.firestore().doc(libraryPath(uid)).set(data);
  });
}

async function clearCloud(uid: string): Promise<void> {
  if (!testEnv) { fakeServer.write(libraryPath(uid), null); return; }
  await testEnv.withSecurityRulesDisabled(async (context) => { await context.firestore().doc(libraryPath(uid)).delete(); });
}

/**
 * جهاز واحد: تخزينه وعميله يبقيان بعد «إغلاق التطبيق» وإعادة فتحه.
 * uid = null يعني زائرًا. لكل حساب على الجهاز عميل بهويته، فترفض القواعد أي كتابة في حساب آخر.
 */
async function createDevice(initialUid: string | null, { offline = false, localLibrary = '' } = {}) {
  counter += 1;
  const deviceId = counter;
  const storage = new Map<string, string>();
  const accounts = new Map<string, { user: { uid: string }; connection: Connection }>();
  const account = async (uid: string) => {
    const known = accounts.get(uid);
    if (known) return known;
    const tag = `~device${deviceId}_${accounts.size}`;
    const created = { user: { uid: `${uid}${tag}` }, connection: await connect(uid) };
    clients.set(tag, created.connection.db);
    accounts.set(uid, created);
    return created;
  };

  let current: string | null = null;
  const listeners = new Set<() => void>();
  const setUser = (uid: string | null): void => { current = uid; listeners.forEach((notify) => notify()); };
  const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  const getUser = () => (current === null ? null : accounts.get(current)!.user);
  const connection = (): Connection => accounts.get(current!)!.connection;

  if (initialUid !== null) {
    const { user } = await account(initialUid);
    current = initialUid;
    if (offline) await connection().goOffline();
    if (localLibrary) storage.set(`library_local_v1_${user.uid}`, localLibrary);
  }

  const open = async () => {
    vi.resetModules();
    vi.doMock('../utils/safeStorage', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../utils/safeStorage')>()),
      safeGet: (key: string) => storage.get(key) ?? null,
      safeSet: (key: string, value: string) => { storage.set(key, value); return true; },
      safeRemove: (key: string) => { storage.delete(key); },
    }));
    vi.doMock('../Components/Auth/AuthContext', () => ({
      useAuth: () => ({ user: useSyncExternalStore(subscribe, getUser), authLoading: false }),
    }));
    vi.doMock('../utils/logError', () => ({ logError: vi.fn() }));
    vi.doMock('../firebase/config', () => ({
      isFirebaseConfigured: true,
      getFirestore: async () => ({ db: null, fsMod: await firestoreModule() }),
    }));
    vi.doMock('firebase/firestore', firestoreModule);
    const { useUserLibrary } = await import('./useUserLibrary');
    const { useStopMarks } = await import('./useStopMarks');
    const { useLibrarySync } = await import('./useLibrarySync');
    const sync = await import('../utils/librarySync');

    // الربط نفسه الموجود في App.tsx
    const view = renderHook(() => {
      const library = useUserLibrary();
      const marks = useStopMarks();
      const data: LibrarySyncInput = {
        bookmarks: library.bookmarks, highlights: library.highlights, notes: library.notes,
        readLessons: library.readLessons, stopMarks: marks.stopMarks, theme: 'dark',
      };
      const status = useLibrarySync({
        ready: library.isDataLoaded && marks.stopMarksReady,
        data,
        onMerged: (merged) => {
          library.applyMergedLibrary(merged);
          if (merged.stopMarks) marks.applyMergedStopMarks(merged.stopMarks);
        },
      });
      return { library, marks, status };
    });
    let mounted = true;
    const close = (): void => { if (mounted) { mounted = false; view.unmount(); } };
    cleanups.push(close);
    return { close, sync, get: () => view.result.current };
  };

  let app = await open();
  const library = () => app.get().library;
  const loaded = async () => {
    // يمنح React دورة يرسم فيها تبديل الحساب، وإلا قرأنا حالة الحساب السابق
    await pause(20);
    await waitFor(() => expect(library().isDataLoaded).toBe(true), SETTLE);
  };
  return {
    stored: () => JSON.parse(storage.get(`library_local_v1_${getUser()!.uid}`) ?? '{}') as LibraryDoc,
    library,
    marks: () => app.get().marks,
    status: () => app.get().status.state,
    isPaused: () => app.sync.isSyncDisabled(getUser()?.uid),
    /** الحالة التي تركها الخلل عند من أصابه قبل الإصلاح */
    pauseSync: () => app.sync.setSyncDisabled(getUser()!.uid, true),
    /** زر «استئناف المزامنة السحابية» في الإعدادات */
    resumeSync: () => {
      app.sync.requestLibraryResync(getUser()!.uid);
      app.sync.setSyncDisabled(getUser()!.uid, false);
    },
    signIn: async (uid: string, { withoutNetwork = false } = {}) => {
      await account(uid);
      if (withoutNetwork) await accounts.get(uid)!.connection.goOffline();
      setUser(uid);
      await loaded();
    },
    signOut: async () => { setUser(null); await loaded(); },
    close: () => app.close(),
    reopen: async () => { app.close(); app = await open(); await loaded(); },
    goOffline: () => connection().goOffline(),
    goOnline: async () => { await connection().goOnline(); window.dispatchEvent(new Event('online')); },
    /** رجوع المستخدم إلى التطبيق: السحب الفوري عند focus */
    resume: async () => { window.dispatchEvent(new Event('focus')); await pause(700); },
    /** حفظ ملاحظة بلا انتظار الشبكة (وعد الكتابة لا يكتمل بلا اتصال) */
    note: async (id: string, text: string) => { void library().saveNoteForLesson(id, text).catch(() => {}); await pause(20); },
    run: async (action: (lib: ReturnType<typeof library>) => void) => { action(library()); await pause(20); },
  };
}
type Device = Awaited<ReturnType<typeof createDevice>>;

const freshUid = (): string => { counter += 1; return `reader_${Date.now()}_${counter}`; };

/** جهاز A متزامن سابقًا ومعه ملاحظة ومفضلة قديمتان، مثل مستخدم حالي فعلي */
async function syncedDevice(uid: string): Promise<Device> {
  const old = Date.now() - 86_400_000;
  await seedCloud(uid, {
    bookmarks: ['5'], readLessons: ['1'], notes: { 1: 'النص القديم' },
    highlights: [{ id: 'h1', lessonId: 1, text: 'فائدة', color: 'yellow' } as LibraryDoc['highlights'][number]],
    updatedAt: { 'bm:5': old, 'read:1': old, 'note:1': old, 'hl:h1': old, theme: old },
  });
  const device = await createDevice(uid);
  await waitFor(() => expect(device.library().notes['1']).toBe('النص القديم'), SETTLE);
  await pause(400);
  return device;
}

describe(`مزامنة جهازين (${EMULATOR ? 'محاكي Firestore' : 'خادم وهمي'})`, () => {
  it('1) ملاحظة قديمة عُدّلت بلا اتصال تبقى بعد عودته وتصل للجهاز الآخر', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().bookmarks).toEqual(['5']), SETTLE);
    a.close();
    await a.goOffline();
    await a.reopen();
    await pause(300);
    await a.note('1', 'النص الجديد');
    // في أثناء الانقطاع تغيّر شيء آخر في السحابة من الجهاز الثاني
    await b.run((lib) => lib.toggleBookmark('9'));
    await waitFor(async () => expect((await readCloud(uid))?.bookmarks).toContain('9'), SETTLE);
    await a.goOnline();
    await a.resume();
    expect(a.library().notes['1']).toBe('النص الجديد');

    await waitFor(async () => expect((await readCloud(uid))?.notes['1']).toBe('النص الجديد'), SETTLE);
    await waitFor(() => expect(b.library().notes['1']).toBe('النص الجديد'), SETTLE);
    expect(a.stored().notes['1']).toBe('النص الجديد');
    for (const device of [a, b]) expect([...device.library().bookmarks].sort()).toEqual(['5', '9']);
  }, 60_000);

  it('2) التعديل نفسه يصمد أمام إعادة فتح التطبيق قبل عودة الاتصال', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    a.close();
    await a.goOffline();
    await a.reopen();
    await a.note('1', 'النص الجديد');
    await a.reopen();
    await pause(600);
    expect(a.library().notes['1']).toBe('النص الجديد');
    await a.goOnline();
    await waitFor(async () => expect((await readCloud(uid))?.notes['1']).toBe('النص الجديد'), SETTLE);
    expect(a.stored().notes['1']).toBe('النص الجديد');
  }, 60_000);

  it('3) مفضلة حُذفت بلا اتصال لا تعود، لا هنا ولا على الجهاز الآخر', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().bookmarks).toEqual(['5']), SETTLE);
    a.close();
    await a.goOffline();
    await a.reopen();
    await pause(300);
    await a.run((lib) => lib.toggleBookmark('5'));
    await b.run((lib) => lib.toggleReadLesson('7'));
    await waitFor(async () => expect((await readCloud(uid))?.readLessons).toContain('7'), SETTLE);
    await a.goOnline();
    await a.resume();
    expect(a.library().bookmarks).toEqual([]);

    await waitFor(async () => expect((await readCloud(uid))?.bookmarks).toEqual([]), SETTLE);
    await waitFor(() => expect(b.library().bookmarks).toEqual([]), SETTLE);
    expect(a.library().bookmarks).toEqual([]);
    expect(a.stored().bookmarks).toEqual([]);
  }, 60_000);

  it('4) متصل: تغيير من جهاز آخر خلال ثانية من حفظ الملاحظة لا يمحوها', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().bookmarks).toEqual(['5']), SETTLE);
    await pause(600);

    await b.run((lib) => lib.toggleBookmark('9'));
    await pause(250);
    await a.note('1', 'النص الجديد');

    await waitFor(async () => {
      const cloud = await readCloud(uid);
      expect(cloud?.notes['1']).toBe('النص الجديد');
      expect([...(cloud?.bookmarks ?? [])].sort()).toEqual(['5', '9']);
    }, SETTLE);
    await waitFor(() => expect(b.library().notes['1']).toBe('النص الجديد'), SETTLE);
    expect(a.library().notes['1']).toBe('النص الجديد');
    expect([...a.library().bookmarks].sort()).toEqual(['5', '9']);
  }, 60_000);

  it('5) ملاحظة جديدة تمامًا بلا اتصال تبقى وتُرفع دون انتظار رجوع المستخدم للتبويب', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    a.close();
    await a.goOffline();
    await a.reopen();
    await a.note('2', 'ملاحظة جديدة');
    await a.goOnline();
    await waitFor(async () => expect((await readCloud(uid))?.notes).toEqual({ 1: 'النص القديم', 2: 'ملاحظة جديدة' }), SETTLE);
    expect(a.library().notes['2']).toBe('ملاحظة جديدة');
  }, 60_000);

  it('6) الملاحظة نفسها عُدّلت على الجهازين: الأحدث تعديلًا يفوز لا الأحدث رفعًا', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().notes['1']).toBe('النص القديم'), SETTLE);
    await a.goOffline();
    // الكتابة الأولى تبقى معلقة، فالتعديل الثاني لا يُرفع إلا بعد العودة، أي بعد تعديل B
    await a.note('1', 'مسودة A');
    await pause(1_300);
    await a.note('1', 'تعديل A الأقدم');
    await pause(100);
    await b.note('1', 'تعديل B الأحدث');
    await waitFor(async () => expect((await readCloud(uid))?.notes['1']).toBe('تعديل B الأحدث'), SETTLE);
    await a.goOnline();
    await pause(1_500);
    await waitFor(async () => expect((await readCloud(uid))?.notes['1']).toBe('تعديل B الأحدث'), SETTLE);
    await waitFor(() => expect(a.library().notes['1']).toBe('تعديل B الأحدث'), SETTLE);
    expect(b.library().notes['1']).toBe('تعديل B الأحدث');
  }, 60_000);

  it('7) انقطاع وسط الجلسة: آخر نص يبقى رغم تعديلات متتالية وكتابة معلقة', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().notes['1']).toBe('النص القديم'), SETTLE);
    await a.goOffline();
    await a.note('1', 'مسودة أولى');
    await pause(1_300);
    await a.note('1', 'النص النهائي');
    await b.run((lib) => lib.toggleBookmark('9'));
    await waitFor(async () => expect((await readCloud(uid))?.bookmarks).toContain('9'), SETTLE);
    await a.goOnline();

    await waitFor(async () => {
      const cloud = await readCloud(uid);
      expect(cloud?.notes['1']).toBe('النص النهائي');
      expect([...(cloud?.bookmarks ?? [])].sort()).toEqual(['5', '9']);
    }, SETTLE);
    for (const device of [a, b]) {
      await waitFor(() => {
        expect(device.library().notes['1']).toBe('النص النهائي');
        expect([...device.library().bookmarks].sort()).toEqual(['5', '9']);
      }, SETTLE);
    }
  }, 60_000);

  it('8) الجهاز الآخر مغلق لحظة العودة: تعديله الأحدث يرجع عند فتحه', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().notes['1']).toBe('النص القديم'), SETTLE);
    await a.goOffline();
    await a.run((lib) => lib.toggleBookmark('5'));
    await pause(600);
    await b.note('1', 'تعديل B');
    await waitFor(async () => expect((await readCloud(uid))?.notes['1']).toBe('تعديل B'), SETTLE);
    b.close();
    await a.goOnline();
    await waitFor(async () => expect((await readCloud(uid))?.bookmarks).toEqual([]), SETTLE);
    await b.reopen();
    await waitFor(async () => {
      const cloud = await readCloud(uid);
      expect(cloud?.notes['1']).toBe('تعديل B');
      expect(cloud?.bookmarks).toEqual([]);
    }, SETTLE);
    await waitFor(() => expect(a.library().notes['1']).toBe('تعديل B'), SETTLE);
    expect(b.library().bookmarks).toEqual([]);
  }, 60_000);

  it('9) الفوائد والمقروء وحذف الملاحظة بلا اتصال تنتقل كلها', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().highlights).toHaveLength(1), SETTLE);
    a.close();
    await a.goOffline();
    await a.reopen();
    await a.run((lib) => lib.deleteHighlight('h1'));
    await a.run((lib) => lib.addHighlight({ id: 'h2', lessonId: 2, text: 'فائدة جديدة' }));
    await a.run((lib) => lib.toggleReadLesson('1'));
    await a.note('1', '');
    await b.run((lib) => lib.toggleBookmark('9'));
    await waitFor(async () => expect((await readCloud(uid))?.bookmarks).toContain('9'), SETTLE);
    await a.goOnline();
    for (const device of [a, b]) {
      await waitFor(() => {
        const { highlights, readLessons, notes, bookmarks } = device.library();
        expect(highlights.map((h) => h.id)).toEqual(['h2']);
        expect(readLessons).toEqual([]);
        expect(notes).toEqual({});
        expect([...bookmarks].sort()).toEqual(['5', '9']);
      }, SETTLE);
    }
  }, 60_000);

  it('10) حساب جديد كتب قبل أول مزامنة: تُرفع بياناته ولا تتوقف مزامنته', async () => {
    const uid = freshUid();
    const a = await createDevice(uid, { offline: true });
    await waitFor(() => expect(a.library().isDataLoaded).toBe(true), SETTLE);
    await a.run((lib) => lib.toggleBookmark('3'));
    await a.note('3', 'أول ملاحظة');
    await a.goOnline();
    await waitFor(async () => {
      const cloud = await readCloud(uid);
      expect(cloud?.bookmarks).toEqual(['3']);
      expect(cloud?.notes).toEqual({ 3: 'أول ملاحظة' });
    }, SETTLE);
    expect(a.isPaused()).toBe(false);
  }, 60_000);

  it('11) جهاز جديد كتب قبل وصول أول لقطة: تعديله يفوز وبقية المكتبة تنزل', async () => {
    const uid = freshUid();
    await syncedDevice(uid);
    const b = await createDevice(uid, { offline: true });
    await waitFor(() => expect(b.library().isDataLoaded).toBe(true), SETTLE);
    await b.note('1', 'كُتب على الجهاز الجديد');
    await b.goOnline();
    await waitFor(async () => expect((await readCloud(uid))?.notes['1']).toBe('كُتب على الجهاز الجديد'), SETTLE);
    expect(b.library().notes['1']).toBe('كُتب على الجهاز الجديد');
    expect(b.library().bookmarks).toEqual(['5']);
  }, 60_000);

  it('12) بيانات قديمة بلا أختام، سحابةً ومحليًا: لا يضيع شيء بعد الترقية', async () => {
    const uid = freshUid();
    await seedCloud(uid, { bookmarks: ['1'], notes: { 1: 'سحابية' } });
    const a = await createDevice(uid, {
      localLibrary: JSON.stringify({ bookmarks: ['2'], readLessons: ['4'], notes: { 2: 'محلية' }, highlights: [] }),
    });
    await waitFor(async () => {
      const cloud = await readCloud(uid);
      expect([...(cloud?.bookmarks ?? [])].sort()).toEqual(['1', '2']);
      expect(cloud?.notes).toEqual({ 1: 'سحابية', 2: 'محلية' });
      expect(cloud?.readLessons).toEqual(['4']);
    }, SETTLE);
    expect(a.library().notes).toEqual({ 1: 'سحابية', 2: 'محلية' });
  }, 60_000);

  it('13) مسح البيانات من جهاز آخر لا يُلغيه تعديل بلا اتصال: المستند لا يُعاد إنشاؤه', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    a.close();
    await a.goOffline();
    await a.reopen();
    await a.note('1', 'تعديل أثناء الانقطاع');
    await clearCloud(uid);
    await a.goOnline();
    await waitFor(() => expect(a.isPaused()).toBe(true), SETTLE);
    await pause(1_500);
    expect(await readCloud(uid)).toBeUndefined();
    expect(a.library().notes['1']).toBe('تعديل أثناء الانقطاع');
  }, 60_000);

  // الخادم الوهمي بلا قواعد، والعلامة قاعدة: يعمل على المحاكي وحده
  it.runIf(EMULATOR)('14) حساب حُذف من جهاز آخر: لا التعديل بلا اتصال ولا الاستئناف الصريح يعيدان بياناته', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    await a.goOffline();
    await a.note('1', 'تعديل أثناء الانقطاع');
    await testEnv!.withSecurityRulesDisabled(async (context) => {
      await context.firestore().doc(`accountDeletions/${uid}`).set({ expireAt: new Date(Date.now() + 2 * 86_400_000) });
    });
    await clearCloud(uid);
    await a.goOnline();
    await waitFor(() => expect(a.isPaused()).toBe(true), SETTLE);
    a.resumeSync();
    await pause(2_500);
    // القاعدة ترفض الرفع، فتعود المزامنة متوقفة أو متعطلة، ولا تدّعي الحفظ أبدًا
    expect(['paused', 'error']).toContain(a.status());
    expect(await readCloud(uid)).toBeUndefined();
    expect(a.library().notes['1']).toBe('تعديل أثناء الانقطاع');
  }, 60_000);
});

const prayerBook: Lesson = { id: 60, bookName: 'كتاب الصلاة', chapterName: 'الباب الثاني', title: 'صفة الأذان', mainText: 'نص' };
const sorted = (ids: string[] | undefined): string[] => [...(ids ?? [])].sort();

/** زائر جمع من كل نوع يحفظه التطبيق */
async function guestWithData(): Promise<Device> {
  const device = await createDevice(null);
  await waitFor(() => expect(device.library().isDataLoaded).toBe(true), SETTLE);
  await device.run((lib) => lib.toggleBookmark('9'));
  await device.run((lib) => lib.toggleReadLesson('4'));
  await device.run((lib) => lib.addHighlight({ id: 'guest-h', lessonId: 2, text: 'فائدة الزائر' }));
  await device.note('1', 'ملاحظة الزائر');
  await device.note('2', 'ملاحظة ثانية للزائر');
  device.marks().toggleStopMark(prayerBook);
  await pause(50);
  return device;
}

describe(`الزائر وتبديل الحسابات (${EMULATOR ? 'محاكي Firestore' : 'خادم وهمي'})`, () => {
  const expectGuestData = (lib: Pick<LibraryDoc, 'bookmarks' | 'readLessons' | 'notes' | 'highlights'> | undefined) => {
    expect(lib?.bookmarks).toEqual(['9']);
    expect(lib?.readLessons).toEqual(['4']);
    expect(lib?.notes).toEqual({ 1: 'ملاحظة الزائر', 2: 'ملاحظة ثانية للزائر' });
    expect(lib?.highlights.map((h) => h.id)).toEqual(['guest-h']);
  };

  it('a1) زائر أنشأ حسابًا جديدًا: كل ما جمعه يُرفع ويظهر على جهاز ثان', async () => {
    const uid = freshUid();
    const a = await guestWithData();
    await a.signIn(uid);
    await waitFor(async () => expectGuestData(await readCloud(uid)), SETTLE);
    expect(Object.values((await readCloud(uid))!.stopMarks)).toMatchObject([{ lessonId: '60' }]);
    expect(a.isPaused()).toBe(false);
    await waitFor(() => expect(a.status()).toBe('synced'), SETTLE);

    const b = await createDevice(uid);
    await waitFor(() => expectGuestData(b.library() as unknown as LibraryDoc), SETTLE);
    expect(Object.values(b.marks().stopMarks)).toMatchObject([{ lessonId: '60' }]);

    // المزامنة العادية تستمر بعدها في الاتجاهين
    await b.run((lib) => lib.toggleBookmark('9'));
    await waitFor(() => expect(a.library().bookmarks).toEqual([]), SETTLE);
  }, 60_000);

  it('a2) انقطاع الاتصال وإغلاق التطبيق قبل أول مزامنة لا يوقفانها', async () => {
    const uid = freshUid();
    const a = await guestWithData();
    await a.signIn(uid, { withoutNetwork: true });
    await a.run((lib) => lib.toggleBookmark('10'));
    await a.reopen();
    await a.goOnline();
    await waitFor(async () => expect(sorted((await readCloud(uid))?.bookmarks)).toEqual(['10', '9']), SETTLE);
    expect((await readCloud(uid))?.notes['1']).toBe('ملاحظة الزائر');
    expect(a.isPaused()).toBe(false);
  }, 60_000);

  it('a3) من توقفت مزامنته بسبب الخلل سابقًا: يرى أنها متوقفة، والاستئناف يرفع كل شيء', async () => {
    const uid = freshUid();
    const a = await guestWithData();
    await a.signIn(uid, { withoutNetwork: true });
    a.pauseSync();
    await a.reopen();
    await a.goOnline();
    await waitFor(() => expect(a.status()).toBe('paused'), SETTLE);
    a.resumeSync();
    await waitFor(async () => expectGuestData(await readCloud(uid)), SETTLE);
    expect(a.isPaused()).toBe(false);
  }, 60_000);

  const existing = async (uid: string) => {
    const old = Date.now() - 86_400_000;
    await seedCloud(uid, {
      bookmarks: ['5'], readLessons: ['1'], notes: { 1: 'ملاحظة السحابة', 3: 'سحابية فقط' },
      highlights: [{ id: 'cloud-h', lessonId: 1, text: 'فائدة السحابة' } as LibraryDoc['highlights'][number]],
      // المفضلة 9 حُذفت قديمًا من جهاز آخر، ثم أضافها الزائر حديثًا
      updatedAt: { 'bm:5': old, 'read:1': old, 'note:1': old, 'note:3': old, 'hl:cloud-h': old, 'bm:9': old, theme: old },
    });
  };
  const expectBoth = (lib: Pick<LibraryDoc, 'bookmarks' | 'readLessons' | 'notes' | 'highlights'> | undefined) => {
    expect(sorted(lib?.bookmarks)).toEqual(['5', '9']);
    expect(sorted(lib?.readLessons)).toEqual(['1', '4']);
    expect(sorted(lib?.highlights.map((h) => h.id))).toEqual(['cloud-h', 'guest-h']);
    expect(lib?.notes).toEqual({
      1: 'ملاحظة السحابة\n\n[ملاحظة سابقة]: ملاحظة الزائر', 2: 'ملاحظة ثانية للزائر', 3: 'سحابية فقط',
    });
  };

  it('b1) زائر دخل حسابًا له بيانات سحابية: اتحاد بلا فقد، والملاحظة المشتركة تجمع النصين', async () => {
    const uid = freshUid();
    await existing(uid);
    const a = await guestWithData();
    await a.signIn(uid);
    await waitFor(async () => expectBoth(await readCloud(uid)), SETTLE);
    await waitFor(() => expectBoth(a.library() as unknown as LibraryDoc), SETTLE);
    const b = await createDevice(uid);
    await waitFor(() => expectBoth(b.library() as unknown as LibraryDoc), SETTLE);
  }, 60_000);

  it('b2) إغلاق التطبيق بلا اتصال بين الدخول وأول مزامنة لا يُفقد أيًا من النصين', async () => {
    const uid = freshUid();
    await existing(uid);
    const a = await guestWithData();
    await a.signIn(uid, { withoutNetwork: true });
    await a.reopen();
    await a.goOnline();
    await waitFor(async () => expectBoth(await readCloud(uid)), SETTLE);
    await a.reopen();
    await pause(800);
    expectBoth(a.library() as unknown as LibraryDoc);
  }, 60_000);

  it('b3) الحساب تغيّر من جهاز آخر أثناء وضع الزائر: يبقى النص السحابي الأحدث مع نص الزائر', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    await a.signOut();
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().notes['1']).toBe('النص القديم'), SETTLE);
    await b.note('1', 'النص الأحدث من B');
    await waitFor(async () => expect((await readCloud(uid))?.notes['1']).toBe('النص الأحدث من B'), SETTLE);
    await a.note('1', 'كتبها الزائر');
    await a.signIn(uid);
    const both = 'النص الأحدث من B\n\n[ملاحظة سابقة]: كتبها الزائر';
    await waitFor(async () => expect((await readCloud(uid))?.notes['1']).toBe(both), SETTLE);
    await waitFor(() => expect(b.library().notes['1']).toBe(both), SETTLE);
    expect(a.library().notes['1']).toBe(both);
  }, 60_000);

  it('c) الخروج والدخول بحساب آخر على الجهاز نفسه: لا تسرّب، وكل حساب يرفع بياناته وحدها', async () => {
    const [first, second, brandNew] = [freshUid(), freshUid(), freshUid()];
    await seedCloud(second, { bookmarks: ['200'], notes: { 7: 'تخص الثاني' }, updatedAt: { 'bm:200': 1, 'note:7': 1, theme: 1 } });
    const a = await syncedDevice(first);
    // تعديل لم يُرفع بعد لحظة الخروج
    await a.goOffline();
    await a.note('1', 'خاص بالأول');
    await a.signOut();
    expect(a.library()).toMatchObject({ bookmarks: [], readLessons: [], notes: {}, highlights: [] });

    await a.signIn(second);
    await waitFor(() => expect(a.library().bookmarks).toEqual(['200']), SETTLE);
    await a.run((lib) => lib.toggleBookmark('201'));
    await waitFor(async () => expect(sorted((await readCloud(second))?.bookmarks)).toEqual(['200', '201']), SETTLE);
    expect((await readCloud(second))?.notes).toEqual({ 7: 'تخص الثاني' });

    // انتقال مباشر من حساب إلى حساب جديد تمامًا
    await a.signIn(brandNew);
    await a.run((lib) => lib.toggleBookmark('300'));
    await waitFor(async () => expect((await readCloud(brandNew))?.bookmarks).toEqual(['300']), SETTLE);
    expect(await readCloud(brandNew)).toMatchObject({ notes: {}, highlights: [], readLessons: [] });
    expect(a.isPaused()).toBe(false);

    await a.signOut();
    await a.signIn(first);
    await a.goOnline();
    await waitFor(async () => expect((await readCloud(first))?.notes).toEqual({ 1: 'خاص بالأول' }), SETTLE);
    expect((await readCloud(first))?.bookmarks).toEqual(['5']);
    expect(sorted((await readCloud(second))?.bookmarks)).toEqual(['200', '201']);
    expect((await readCloud(brandNew))?.bookmarks).toEqual(['300']);
  }, 60_000);

  it('d) بيانات مُسحت من جهاز آخر لا يعيدها هذا الجهاز ولو جاء ببيانات زائر، إلا باستئناف صريح', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    await a.signOut();
    await a.run((lib) => lib.toggleBookmark('9'));
    await clearCloud(uid);
    await a.signIn(uid);
    await waitFor(() => expect(a.isPaused()).toBe(true), SETTLE);
    expect(a.status()).toBe('paused');
    await a.run((lib) => lib.toggleBookmark('11'));
    await a.reopen();
    await a.resume();
    await pause(800);
    expect(await readCloud(uid)).toBeUndefined();
    expect(sorted(a.library().bookmarks)).toEqual(['11', '5', '9']);

    a.resumeSync();
    await waitFor(async () => expect(sorted((await readCloud(uid))?.bookmarks)).toEqual(['11', '5', '9']), SETTLE);
    expect(a.isPaused()).toBe(false);
  }, 60_000);
});
