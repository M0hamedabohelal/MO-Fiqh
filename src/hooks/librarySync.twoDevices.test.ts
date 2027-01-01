// @vitest-environment jsdom
// جهازان حقيقيان على مكتبة واحدة: كل جهاز يشغّل useUserLibrary وuseLibrarySync الفعليين
// بتخزين محلي وعميل Firestore مستقلين.
//   - مع FIRESTORE_EMULATOR_HOST (في CI): SDK الحقيقي والمحاكي وقواعد firestore.rules.
//   - بدونه (npm test): خادم وهمي بالسلوك نفسه، انظر src/test/fakeFirestore.ts.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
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
const pause = (ms: number): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

let testEnv: RulesTestEnvironment | null = null;
let fakeServer = new FakeServer();
const cleanups: Array<() => Promise<void> | void> = [];
let counter = 0;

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
  const fs = await import('firebase/firestore');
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

/** جهاز واحد: تخزينه وعميله يبقيان بعد «إغلاق التطبيق» وإعادة فتحه. */
async function createDevice(uid: string, storage = new Map<string, string>()) {
  const connection = await connect(uid);
  const user = { uid };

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
      getFirestore: async () => ({
        db: connection.db,
        fsMod: EMULATOR ? await import('firebase/firestore') : fakeFirestoreModule,
      }),
    }));
    if (!EMULATOR) vi.doMock('firebase/firestore', () => fakeFirestoreModule);
    const { useUserLibrary } = await import('./useUserLibrary');
    const { useLibrarySync } = await import('./useLibrarySync');
    // تحميل الوحدات المؤجلة الآن حتى تبقى مرتبطة بهذا الجهاز لا بالجهاز الذي يُفتح بعده
    await import('../firebase/config');
    await import('firebase/firestore');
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
    return { close, isPaused: () => isSyncDisabled(uid), get: () => view.result.current };
  };

  let app = await open();
  const library = () => app.get().library;
  return {
    storage,
    library,
    isPaused: () => app.isPaused(),
    close: () => app.close(),
    reopen: async () => { app.close(); app = await open(); await waitFor(() => expect(library().isDataLoaded).toBe(true), SETTLE); },
    goOffline: () => act(async () => { await connection.goOffline(); }),
    goOnline: () => act(async () => {
      await connection.goOnline();
      window.dispatchEvent(new Event('online'));
    }),
    /** رجوع المستخدم إلى التطبيق: السحب الفوري عند focus */
    resume: async () => { await act(async () => { window.dispatchEvent(new Event('focus')); }); await pause(700); },
    /** حفظ ملاحظة بلا انتظار الشبكة (وعد الكتابة لا يكتمل بلا اتصال) */
    note: (id: string, text: string) => act(async () => { void library().saveNoteForLesson(id, text).catch(() => {}); }),
    run: (action: (lib: ReturnType<typeof library>) => void) => act(async () => { action(library()); }),
  };
}
type Device = Awaited<ReturnType<typeof createDevice>>;

const freshUid = (): string => { counter += 1; return `reader_${Date.now()}_${counter}`; };
const stored = (device: Device, uid: string) => JSON.parse(device.storage.get(`library_local_v1_${uid}`) ?? '{}') as LibraryDoc;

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

describe.runIf(EMULATOR)(`مزامنة جهازين (${EMULATOR ? 'محاكي Firestore' : 'خادم وهمي'})`, () => {
  it('1) ملاحظة قديمة عُدّلت بلا اتصال تبقى بعد عودته وتصل للجهاز الآخر', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    a.close();
    await a.goOffline();
    await a.reopen();
    await a.note('1', 'النص الجديد');
    await a.goOnline();
    await a.resume();
    expect(a.library().notes['1']).toBe('النص الجديد');

    await waitFor(async () => expect((await readCloud(uid))?.notes['1']).toBe('النص الجديد'), SETTLE);
    expect(a.library().notes['1']).toBe('النص الجديد');
    expect(stored(a, uid).notes['1']).toBe('النص الجديد');
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().notes['1']).toBe('النص الجديد'), SETTLE);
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
    expect(stored(a, uid).notes['1']).toBe('النص الجديد');
  }, 60_000);

  it('3) مفضلة حُذفت بلا اتصال لا تعود، لا هنا ولا على الجهاز الآخر', async () => {
    const uid = freshUid();
    const a = await syncedDevice(uid);
    const b = await createDevice(uid);
    await waitFor(() => expect(b.library().bookmarks).toEqual(['5']), SETTLE);
    a.close();
    await a.goOffline();
    await a.reopen();
    await a.run((lib) => lib.toggleBookmark('5'));
    await a.goOnline();
    await a.resume();
    expect(a.library().bookmarks).toEqual([]);

    await waitFor(async () => expect((await readCloud(uid))?.bookmarks).toEqual([]), SETTLE);
    await waitFor(() => expect(b.library().bookmarks).toEqual([]), SETTLE);
    expect(a.library().bookmarks).toEqual([]);
    expect(stored(a, uid).bookmarks).toEqual([]);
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
});
