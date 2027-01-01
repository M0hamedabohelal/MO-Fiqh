// @vitest-environment jsdom
// جهازان حقيقيان على مكتبة واحدة: كل جهاز يشغّل useUserLibrary وuseLibrarySync الفعليين
// بتخزين محلي وعميل Firestore مستقلين.
//   - مع FIRESTORE_EMULATOR_HOST (في CI): SDK الحقيقي والمحاكي وقواعد firestore.rules.
//   - بدونه (npm test): خادم وهمي بالسلوك نفسه، انظر src/test/fakeFirestore.ts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { FakeClient, FakeServer, fakeFirestoreModule } from '../test/fakeFirestore';
import type { LibrarySyncInput } from '../features/library';

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT_ID = 'fqh-two-devices-test';
const SETTLE = { timeout: 15_000, interval: 50 };

type LibraryDoc = Record<string, unknown> & {
  bookmarks: string[]; readLessons: string[]; notes: Record<string, string>;
  highlights: Array<{ id: string; color?: string }>; updatedAt: Record<string, number>;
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

/** جهاز واحد: تخزينه وعميله يبقيان بعد «إغلاق التطبيق» وإعادة فتحه. */
async function createDevice(uid: string, { offline = false, localLibrary = '' } = {}) {
  const connection = await connect(uid);
  if (offline) await connection.goOffline();
  counter += 1;
  const tag = `~device${counter}`;
  const localUid = `${uid}${tag}`;
  const user = { uid: localUid };
  clients.set(tag, connection.db);
  const storage = new Map<string, string>();
  if (localLibrary) storage.set(`library_local_v1_${localUid}`, localLibrary);

  const open = async () => {
    vi.resetModules();
    vi.doMock('../utils/safeStorage', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../utils/safeStorage')>()),
      safeGet: (key: string) => storage.get(key) ?? null,
      safeSet: (key: string, value: string) => { storage.set(key, value); return true; },
      safeRemove: (key: string) => { storage.delete(key); },
    }));
    vi.doMock('../Components/Auth/AuthContext', () => ({ useAuth: () => ({ user, authLoading: false }) }));
    vi.doMock('../utils/logError', () => ({ logError: vi.fn() }));
    vi.doMock('../firebase/config', () => ({
      isFirebaseConfigured: true,
      getFirestore: async () => ({ db: null, fsMod: await firestoreModule() }),
    }));
    vi.doMock('firebase/firestore', firestoreModule);
    const { useUserLibrary } = await import('./useUserLibrary');
    const { useLibrarySync } = await import('./useLibrarySync');
    const { isSyncDisabled } = await import('../utils/librarySync');

    // الربط نفسه الموجود في App.tsx
    const view = renderHook(() => {
      const library = useUserLibrary();
      const data: LibrarySyncInput = {
        bookmarks: library.bookmarks, highlights: library.highlights, notes: library.notes,
        readLessons: library.readLessons, stopMarks: {}, theme: 'dark',
      };
      const sync = useLibrarySync({
        ready: library.isDataLoaded,
        data,
        onMerged: (merged) => library.applyMergedLibrary(merged),
      });
      return { library, sync };
    });
    let mounted = true;
    const close = (): void => { if (mounted) { mounted = false; view.unmount(); } };
    cleanups.push(close);
    return { close, isPaused: () => isSyncDisabled(localUid), get: () => view.result.current };
  };

  let app = await open();
  const library = () => app.get().library;
  return {
    stored: () => JSON.parse(storage.get(`library_local_v1_${localUid}`) ?? '{}') as LibraryDoc,
    library,
    isPaused: () => app.isPaused(),
    close: () => app.close(),
    reopen: async () => { app.close(); app = await open(); await waitFor(() => expect(library().isDataLoaded).toBe(true), SETTLE); },
    goOffline: () => connection.goOffline(),
    goOnline: async () => { await connection.goOnline(); window.dispatchEvent(new Event('online')); },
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
});
