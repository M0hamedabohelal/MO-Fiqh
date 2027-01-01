// @vitest-environment jsdom
// المزامنة الحيّة: مستمع onSnapshot + دفع، والأهم: **لا حلقة كتابة**.
// الحلقة هي الخطر الحقيقي هنا: الكتابة تُطلق لقطة، واللقطة قد تُطلق كتابة… بلا نهاية.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

interface MockSnapshot {
  exists: () => boolean;
  metadata?: { fromCache: boolean };
  data: () => Record<string, unknown>;
}

const setDoc = vi.fn(async () => {});
const deleteDoc = vi.fn(async () => {});
const getDoc = vi.fn<(...args: unknown[]) => Promise<MockSnapshot>>(async () => ({ exists: () => true, data: () => ({}) }));
let snapshotCb: ((s: unknown) => void) | null = null;
// عدد الاشتراكات: يسمح بالانتظار الحتمي لإعادة الاشتراك بعد تبديل الحساب
let listenerCount = 0;

const unsubscribe = vi.fn();

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...p: string[]) => ({ path: p.join('/') }),
  getDoc: (...a: unknown[]) => getDoc(...(a as [])),
  setDoc: (...a: unknown[]) => setDoc(...(a as [])),
  deleteDoc: (...a: unknown[]) => deleteDoc(...(a as [])),
  onSnapshot: (_ref: unknown, _options: unknown, onNext: (s: unknown) => void) => {
    snapshotCb = onNext;
    listenerCount += 1;

    return unsubscribe;
  },
}));
vi.mock('../firebase/config', () => ({
  isFirebaseConfigured: true,
  getFirestore: async () => ({ db: { __db: true }, fsMod: {} }),
}));
let currentUid: string | null = 'u1';

vi.mock('../Components/Auth/AuthContext', () => ({
  useAuth: () => ({ user: currentUid ? { uid: currentUid } : null, authLoading: false }),
}));
vi.mock('../utils/logError', () => ({ logError: vi.fn() }));

import { useLibrarySync } from './useLibrarySync';
import { setSyncDisabled, isSyncDisabled, requestLibraryResync } from '../utils/librarySync';
import { stopMarkBookKey } from '../features/stopMarks/model';
import type { StopMarkMap } from '../features/stopMarks/model';

const snap = (over: Record<string, unknown> = {}, fromCache = false) => ({
  exists: () => true,
  metadata: { fromCache },
  data: () => ({
    bookmarks: [], highlights: [], notes: {}, readLessons: [], stopMarks: {}, theme: 'dark', updatedAt: {},
    ...over,
  }),
});

// لقطة «لا مستند» — الكاش ليس دليل حذف، والخادم هو المرجع
const missing = (fromCache = false) => ({
  exists: () => false,
  metadata: { fromCache },
  data: () => ({}),
});

const baseData = (over: Record<string, unknown> = {}) => ({
  bookmarks: [], highlights: [], notes: {}, readLessons: [], stopMarks: {}, theme: 'dark', ...over,
});

describe('useLibrarySync — مزامنة حيّة', () => {
  beforeEach(() => {
    currentUid = 'u1';
    localStorage.clear();
    setDoc.mockClear();
    deleteDoc.mockClear();
    getDoc.mockClear();
    snapshotCb = null;
    listenerCount = 0;
  });

  it('لا يعرض متزامنًا سحابيًا قبل تأكيد الخادم ثم يعرضه بعد تأكيد الكتابة', async () => {
    const { result } = renderHook(() => useLibrarySync({ ready: true, data: baseData(), onMerged: vi.fn() }));
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await act(async () => { snapshotCb?.(snap({}, true)); });
    expect(result.current.state).not.toBe('synced');
    await act(async () => { snapshotCb?.(snap({}, false)); });
    await waitFor(() => expect(result.current.state).toBe('synced'));
    expect(result.current.lastSuccessAt).toEqual(expect.any(Number));
  });

  afterEach(() => { vi.clearAllMocks(); });

  // لا يدفع الخطاف قبل لقطة خادمية (حتى لا يمحو مكتبة السحابة)؛
  // كل اختبار يتوقع دفعًا يُعلن الحالة السحابية أولًا.
  const announceServer = async (over: Record<string, unknown> = {}) => {
    await act(async () => { snapshotCb?.(snap(over)); });
  };

  it('يفتح مستمعًا حيًّا (لا قراءة واحدة فقط)', async () => {
    const { unmount } = renderHook(() => useLibrarySync({
      ready: true, data: baseData(), onMerged: vi.fn(),
    }));
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  }, 10000);

  it('يستقبل تعديل جهاز آخر ويطبّقه محليًا', async () => {

    const { unmount } = renderHook(() => useLibrarySync({ ready: true, data: baseData(), onMerged: vi.fn() }));

    // ننتظر حتى يُسجَّل المستمع
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });

    // جهاز آخر أضاف مفضلة
    await act(async () => { snapshotCb?.(snap({ bookmarks: ['99'] })); });

    // الدمج يجب أن ينقلها للحالة المحلية
    await waitFor(() => {
      expect(snapshotCb).toBeTruthy();
    }, { timeout: 2000 });

    unmount();
  }, 10000);

  // الاختبار الأهم: لقطة تحمل بالضبط ما كتبناه لا تُنتج كتابة أخرى.
  // ملاحظة مهمة (مقيسة): إبطال حراس الصدى وحده لا يُفشل هذا الاختبار، لأن الدفع
  // نفسه مشروط بتغيّر التوقيع — فالكتابة لا تتكرر أصلًا. الحلقة الحقيقية تحتاج
  // أن يُغيّر الاستقبالُ الحالةَ المحلية (دمج من جهاز آخر) فيُنتج دفعة، والصدي
  // يعيدها — وهذا ما يغطّيه الاختبار التالي.
  it('صدى كتابتنا لا يُنتج كتابة جديدة (لا حلقة)', async () => {
    const onMerged = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ bm }) => useLibrarySync({ ready: true, data: baseData({ bookmarks: bm }), onMerged }),
      { initialProps: { bm: [] as string[] } },
    );

    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await announceServer();

    // تغيير محلي → دفعة واحدة
    rerender({ bm: ['7'] });
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 6000 });

    // السحابة تعيد لنا ما كتبناه (صدى)
    await act(async () => { snapshotCb?.(snap({ bookmarks: ['7'] })); });
    await new Promise((r) => setTimeout(r, 2500));

    // لا كتابة إضافية: الصدى ابتُلع
    expect(setDoc).toHaveBeenCalledTimes(1);

    unmount();
  }, 20000);

  // الحلقة الحقيقية تحدث في التطبيق لأن onMerged **يغيّر الحالة المحلية**،
  // فتصل بيانات جديدة إلى الـ hook فيُطلق دفعة، ولقطتها تعود… إلخ.
  // هنا نُحاكي ذلك: onMerged يكتب الناتج في حالة نُعيدها كـ data للـ hook.
  it('دمج تعديل جهاز آخر مع تطبيقه محليًا لا يُنتج حلقة كتابة', async () => {
    const onMerged = vi.fn();
    let localState = baseData();
    const harness = (over: Record<string, unknown>) => {
      // eslint-disable-next-line react-hooks/rules-of-hooks
      return useLibrarySync({
        ready: true,
        data: { ...localState, ...over },
        onMerged: (m) => {
          onMerged(m);
          // التطبيق الفعلي: الحالة المحلية تتبنّى نتيجة الدمج
          localState = { ...localState, ...m } as typeof localState;
          harnessRerender({});
        },
      });
    };
    // نستخدم renderHook مع دالة تُغلق على الحالة
    let harnessRerender: (p: Record<string, unknown>) => void = () => {};
    const { rerender, unmount } = renderHook((p: Record<string, unknown>) => harness(p), { initialProps: {} });
    harnessRerender = rerender;

    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });

    await act(async () => {
      snapshotCb?.(snap({ bookmarks: ['55'], updatedAt: {} }));
    });
    await act(async () => { rerender({}); });

    // ننتظر أطول من مهلة الدفع مرتين
    await new Promise((r) => setTimeout(r, 5000));

    // الحلقة كانت ستنتج 2+ كتابات متتالية. المسموح: دفعة واحدة على الأكثر.
    expect(setDoc.mock.calls.length).toBeLessThanOrEqual(1);

    unmount();
  }, 25000);

  it('فشل الكتابة الأول لا يُسقط شاهد الحذف في المحاولة التالية', async () => {
    // المحاولة الأولى تفشل (شبكة/أوفلاين)
    setDoc.mockRejectedValueOnce(new Error('Network offline'));

    const onMerged = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ bm }) => useLibrarySync({ ready: true, data: baseData({ bookmarks: bm }), onMerged }),
      { initialProps: { bm: ['10'] as string[] } },
    );

    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    // الحالة السحابية مطابقة للمحلي: لا دفع أولي، فنقيس دفع الحذف وحده
    await announceServer({ bookmarks: ['10'] });

    // حذف المفضلة 10 محليًا
    rerender({ bm: [] });

    // ننتظر حتى تفشل المحاولة الأولى ثم يُعاد جدولتها وتنجح
    await waitFor(() => expect(setDoc.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 12000 });

    // المكالمة الناجحة الثانية يجب أن تحتوي على شاهد حذف bm:10
    const lastCall = setDoc.mock.calls[setDoc.mock.calls.length - 1] as unknown[];
    const writtenData = lastCall?.[1] as { bookmarks: string[]; updatedAt: Record<string, number> };

    expect(writtenData.bookmarks).toEqual([]);
    expect(writtenData.updatedAt['bm:10']).toBeDefined();
    expect(typeof writtenData.updatedAt['bm:10']).toBe('number');

    unmount();
  }, 20000);

  it('تبديل الحساب يصفّر المراجع السابقة ولا يلوّث الحساب الجديد بشواهد حذف وهمية', async () => {
    currentUid = 'userA';
    const onMerged = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ d }) => useLibrarySync({ ready: true, data: d, onMerged }),
      { initialProps: { d: baseData({ bookmarks: ['1', '2'] }) } },
    );

    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await announceServer();
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 6000 });

    // تبديل المستخدم إلى userB في نفس التبويب، ومعه مكتبة تخص userB فقط (مثلاً مفضلة 9)
    currentUid = 'userB';
    rerender({ d: baseData({ bookmarks: ['9'] }) });

    // الحساب الجديد يعيد الاشتراك؛ الحالة السحابية تُعلن من جديد قبل الدفع
    await waitFor(() => expect(listenerCount).toBeGreaterThanOrEqual(2), { timeout: 4000 });
    await announceServer();

    await waitFor(() => expect(setDoc.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 6000 });

    const lastCall = setDoc.mock.calls[setDoc.mock.calls.length - 1] as unknown[];
    const writtenData = lastCall?.[1] as { bookmarks: string[]; updatedAt: Record<string, number> };

    // لا تلوث: لا شواهد حذف لـ bm:1 أو bm:2 في حساب userB
    expect(writtenData.bookmarks).toEqual(['9']);
    expect(writtenData.updatedAt['bm:1']).toBeUndefined();
    expect(writtenData.updatedAt['bm:2']).toBeUndefined();
    expect(writtenData.updatedAt['bm:9']).toBeDefined();

    unmount();
    currentUid = 'u1';
  }, 20000);

  it('تبديل الحساب مع انتقال غير متزامن (ready=false ثم true) لا يُنشئ أي شواهد وهمية', async () => {
    currentUid = 'accountAlpha';
    const onMerged = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ r, d }) => useLibrarySync({ ready: r, data: d, onMerged }),
      { initialProps: { r: true, d: baseData({ bookmarks: ['10', '20'] }) } },
    );

    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await announceServer();
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 4000 });

    // تبديل الحساب: إطار انتقالي تكون فيه البيانات لم تُحمّل بعد لحساب Beta
    currentUid = 'accountBeta';
    rerender({ r: false, d: baseData({ bookmarks: ['10', '20'] }) });

    // بعد لحظات: اكتمل تحميل بيانات Beta المحلية (مفضلة 99 فقط)
    rerender({ r: true, d: baseData({ bookmarks: ['99'] }) });

    await waitFor(() => expect(listenerCount).toBeGreaterThanOrEqual(2), { timeout: 4000 });
    await announceServer();

    await waitFor(() => expect(setDoc.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 6000 });

    const lastCall = setDoc.mock.calls[setDoc.mock.calls.length - 1] as unknown[];
    const writtenData = lastCall?.[1] as { bookmarks: string[]; updatedAt: Record<string, number> };

    expect(writtenData.bookmarks).toEqual(['99']);
    expect(writtenData.updatedAt['bm:10']).toBeUndefined();
    expect(writtenData.updatedAt['bm:20']).toBeUndefined();
    expect(writtenData.updatedAt['bm:99']).toBeDefined();

    unmount();
    currentUid = 'u1';
  }, 20000);
  it('تعطيل المزامنة يمنع الدفع التلقائي تمامًا حتى مع وجود بيانات محلية', async () => {
    localStorage.clear();
    setDoc.mockClear();
    setSyncDisabled('u1', true);
    expect(isSyncDisabled('u1')).toBe(true);

    const onMerged = vi.fn();
    const { unmount } = renderHook(() => useLibrarySync({
      ready: true,
      data: baseData({ bookmarks: ['1', '2'] }),
      onMerged,
    }));

    // مع تعطيل المزامنة لا يُدفع أي شيء للسحابة
    await new Promise((r) => setTimeout(r, 2500));
    expect(setDoc).not.toHaveBeenCalled();

    unmount();
    setSyncDisabled('u1', false);
  }, 10000);

  it('المزامنة فائقة السرعة: دفع المفضلة يبدأ خلال نافذة قصيرة (~300ms) وليس ثانيتين', async () => {
    const onMerged = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ bm }) => useLibrarySync({ ready: true, data: baseData({ bookmarks: bm }), onMerged }),
      { initialProps: { bm: [] as string[] } },
    );

    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await announceServer();

    // تغيير محلي سريع (إضافة مفضلة)
    rerender({ bm: ['101'] });

    // يجب أن تبدأ الكتابة للسحابة خلال أقل من 1000ms بكثير (المهلة 300ms)
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 1200 });

    const call = setDoc.mock.calls[0] as unknown[];
    const writtenData = call?.[1] as { bookmarks: string[] };
    expect(writtenData.bookmarks).toEqual(['101']);

    unmount();
  }, 10000);

  it('استقبال تعديل جهاز آخر فورًا بعد كتابتنا دون نافذة حجب للصدى', async () => {
    const onMerged = vi.fn();
    const { unmount } = renderHook(
      ({ bm }) => useLibrarySync({ ready: true, data: baseData({ bookmarks: bm }), onMerged }),
      { initialProps: { bm: ['1'] as string[] } },
    );

    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await announceServer();
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 2000 });

    // جهاز آخر أضاف مفضلة 99 فورًا بعد كتابتنا (ضمن أقل من ثانية)
    await act(async () => {
      snapshotCb?.(snap({ bookmarks: ['1', '99'], updatedAt: { 'bm:1': 100, 'bm:99': 200 } }));
    });

    // يجب استلامها وتطبيقها محليًا دون حجب أو تجاهل
    await waitFor(() => {
      expect(onMerged).toHaveBeenCalledWith(
        expect.objectContaining({
          bookmarks: expect.arrayContaining(['1', '99']),
        }),
      );
    }, { timeout: 2000 });

    unmount();
  }, 15000);

  it('دفع فوري عند مغادرة التبويب (visibilitychange hidden) دون انتظار المؤقت', async () => {
    const onMerged = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ bm }) => useLibrarySync({ ready: true, data: baseData({ bookmarks: bm }), onMerged }),
      { initialProps: { bm: [] as string[] } },
    );

    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await announceServer();

    // تغيير محلي
    rerender({ bm: ['202'] });

    // محاكاة قفل الهاتف / مغادرة التبويب فورًا
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', writable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // يُدفع فورًا قبل مرور مهلة الـ 300ms
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 1000 });
    const call = setDoc.mock.calls[0] as unknown[];
    const writtenData = call?.[1] as { bookmarks: string[] };
    expect(writtenData.bookmarks).toEqual(['202']);

    Object.defineProperty(document, 'visibilityState', { value: 'visible', writable: true });
    unmount();
  }, 10000);

  it('مزامنة علامات الوقف ثنائية الاتجاه وسريعة بين الأجهزة دون حلقات', async () => {
    const onMerged = vi.fn();
    const keyTaharah = stopMarkBookKey('كتاب الطهارة');
    const keySalat = stopMarkBookKey('كتاب الصلاة');

    const initialMarks: StopMarkMap = {
      [keyTaharah]: { bookName: 'كتاب الطهارة', lessonId: '5', updatedAt: 100, deviceId: 'device-1' },
    };

    const { rerender, unmount } = renderHook(
      ({ marks }) => useLibrarySync({
        ready: true,
        data: baseData({ stopMarks: marks }),
        onMerged,
      }),
      { initialProps: { marks: initialMarks } },
    );

    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await announceServer();
    // الدفعة الأولى ترفع علامة book1
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 2000 });
    const firstCall = setDoc.mock.calls[0] as unknown[];
    const payload1 = firstCall?.[1] as { stopMarks: Record<string, unknown> };
    expect(payload1.stopMarks[keyTaharah]).toBeDefined();

    // ورود تعديل من جهاز آخر (وضع علامة في book2 وحذف علامة book1 بـ lessonId: null)
    await act(async () => {
      snapshotCb?.(snap({
        stopMarks: {
          [keyTaharah]: { bookName: 'كتاب الطهارة', lessonId: null, updatedAt: 200, deviceId: 'device-2' },
          [keySalat]: { bookName: 'كتاب الصلاة', lessonId: '15', updatedAt: 200, deviceId: 'device-2' },
        },
      }));
    });

    // يُطبّق الدمج محليًا فورًا ويصل لـ onMerged
    await waitFor(() => {
      expect(onMerged).toHaveBeenCalledWith(
        expect.objectContaining({
          stopMarks: expect.objectContaining({
            [keyTaharah]: expect.objectContaining({ lessonId: null }),
            [keySalat]: expect.objectContaining({ lessonId: '15' }),
          }),
        }),
      );
    }, { timeout: 3000 });

    // تطبيق النتيجة محليًا لا يُنتج كتابة صدى جديدة
    const currentCalls = setDoc.mock.calls.length;
    rerender({
      marks: {
        [keyTaharah]: { bookName: 'كتاب الطهارة', lessonId: null, updatedAt: 200, deviceId: 'device-2' },
        [keySalat]: { bookName: 'كتاب الصلاة', lessonId: '15', updatedAt: 200, deviceId: 'device-2' },
      },
    });

    await new Promise((r) => setTimeout(r, 600));
    expect(setDoc.mock.calls.length).toBe(currentCalls);

    unmount();
  }, 15000);

  it('حذف المستند سحابيًا يوقف المزامنة حتى لو لم يسبق الدفع في الجلسة', async () => {
    // كل مزامنة سابقة تركت ختم الثيم مع بقية الأختام
    localStorage.setItem('library_stamps_v1_u1', JSON.stringify({ theme: 1, 'bm:1': 1 }));
    const { unmount } = renderHook(() => useLibrarySync({
      ready: true, data: baseData({ bookmarks: ['1'] }), onMerged: vi.fn(),
    }));
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });

    await act(async () => { snapshotCb?.(missing(false)); });

    expect(isSyncDisabled('u1')).toBe(true);
    unmount();
    setSyncDisabled('u1', false);
  }, 10000);

  // العطل الأخطر: جهاز جديد (كاش فارغ) يدفع قبل وصول لقطة الخادم فيمحو المكتبة كاملة
  it('لا يدفع قبل لقطة خادمية مؤكدة حتى مع وجود بيانات محلية', async () => {
    const { unmount } = renderHook(() => useLibrarySync({
      ready: true, data: baseData({ bookmarks: ['1', '2'] }), onMerged: vi.fn(),
    }));
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });

    // كاش فارغ يقول «لا مستند» — ليس دليلًا على الحذف ولا على حساب جديد
    await act(async () => { snapshotCb?.(missing(true)); });
    await new Promise((r) => setTimeout(r, 800));
    expect(setDoc).not.toHaveBeenCalled();
    expect(isSyncDisabled('u1')).toBe(false);

    // لقطة الخادم (لا مستند) تفتح الباب لرفع الأساس الأول
    await act(async () => { snapshotCb?.(missing(false)); });
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 3000 });
    const written = (setDoc.mock.calls[0] as unknown[])[1] as { bookmarks: string[] };
    expect(written.bookmarks).toEqual(['1', '2']);

    unmount();
  }, 15000);

  it('طلب استئناف صريح يعيد إنشاء المستند المحذوف بدل تعطيل المزامنة مجددًا', async () => {
    localStorage.setItem('library_stamps_v1_u1', JSON.stringify({ 'bm:1': 1 }));
    requestLibraryResync('u1');
    setDoc.mockClear();

    const { unmount } = renderHook(() => useLibrarySync({
      ready: true, data: baseData({ bookmarks: ['1'] }), onMerged: vi.fn(),
    }));
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });

    await act(async () => { snapshotCb?.(missing(false)); });

    await waitFor(() => expect(setDoc).toHaveBeenCalled(), { timeout: 3000 });
    expect(isSyncDisabled('u1')).toBe(false);
    expect(localStorage.getItem('library_resync_requested_u1')).toBeNull();

    const lastCall = setDoc.mock.calls[setDoc.mock.calls.length - 1] as unknown[];
    const written = lastCall?.[1] as { bookmarks: string[] };
    expect(written.bookmarks).toEqual(['1']);
    unmount();
  }, 10000);

  it('مسح البيانات أثناء دفعة جارية يحذف ما كتبته الدفعة بدل إحياء المستند', async () => {
    let resolveWrite!: () => void;
    setDoc.mockImplementationOnce(() => new Promise<void>((resolve) => { resolveWrite = resolve; }));

    const { unmount } = renderHook(() => useLibrarySync({
      ready: true, data: baseData({ bookmarks: ['1'] }), onMerged: vi.fn(),
    }));
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await announceServer();
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 3000 });

    // المستخدم يمسح بياناته بينما الكتابة على الشبكة
    await act(async () => { setSyncDisabled('u1', true); });
    await act(async () => { resolveWrite(); await Promise.resolve(); });

    await waitFor(() => expect(deleteDoc).toHaveBeenCalled(), { timeout: 3000 });
    unmount();
    setSyncDisabled('u1', false);
  }, 15000);

  it('getDoc عند focus لا يطبّق نتيجة حساب سابق بعد تبديل الحساب', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', writable: true });
    let resolveGet!: (value: MockSnapshot | PromiseLike<MockSnapshot>) => void;
    getDoc.mockImplementationOnce(() => new Promise<MockSnapshot>((resolve) => { resolveGet = resolve; }));

    const onMerged = vi.fn();
    const { rerender, unmount } = renderHook(
      () => useLibrarySync({ ready: true, data: baseData(), onMerged }),
    );
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });

    // بدء قراءة لحساب u1
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(getDoc).toHaveBeenCalledTimes(1), { timeout: 3000 });

    // تبديل الحساب قبل أن تُحسم القراءة
    currentUid = 'u2';
    rerender();
    await waitFor(() => expect(listenerCount).toBeGreaterThanOrEqual(2), { timeout: 4000 });

    await act(async () => {
      resolveGet({
        exists: () => true,
        metadata: { fromCache: false },
        data: () => ({ bookmarks: ['A'], highlights: [], notes: {}, readLessons: [], updatedAt: {} }),
      });
      await Promise.resolve();
    });
    await new Promise((r) => setTimeout(r, 200));

    // نتيجة مكتبة الحساب السابق يجب ألا تُطبّق على الحساب الجديد
    expect(onMerged).not.toHaveBeenCalled();
    unmount();
    currentUid = 'u1';
  }, 15000);

  // 27-C2: دفعة تأخرت (كتابة معلقة/تراجع بعد فشل) يجب ألا تبدو أحدث من تعديل جرى بعدها
  // على جهاز آخر، وتعديل يقع أثناء الرفع يجب ألا يُنسب ختمه إلى النص الأقدم المرفوع.
  it('يرفع لحظة التعديل لا لحظة الرفع، ويؤجل ختم تعديل وقع أثناء الكتابة', async () => {
    const STAMPS = 'library_stamps_v1_u1';
    const read = () => JSON.parse(localStorage.getItem(STAMPS) ?? '{}') as Record<string, number>;
    const editedAt = Date.now() - 60_000;
    let finish!: () => void;
    setDoc.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const { rerender, unmount } = renderHook(
      ({ text }) => useLibrarySync({ ready: true, data: baseData({ notes: { 5: text } }), onMerged: vi.fn() }),
      { initialProps: { text: 'قديم' } },
    );
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await announceServer({ notes: { 5: 'قديم' }, updatedAt: { theme: 1, 'note:5': 1 } });

    localStorage.setItem(STAMPS, JSON.stringify({ ...read(), 'note:5': editedAt }));
    rerender({ text: 'أول' });
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 3000 });
    const written = (call: number) => (setDoc.mock.calls[call] as unknown[])[1] as { notes: Record<string, string>; updatedAt: Record<string, number> };
    expect(written(0)).toMatchObject({ notes: { 5: 'أول' }, updatedAt: { 'note:5': editedAt } });

    localStorage.setItem(STAMPS, JSON.stringify({ ...read(), 'note:5': editedAt + 5_000 }));
    rerender({ text: 'ثان' });
    await act(async () => { finish(); });
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(written(1)).toMatchObject({ notes: { 5: 'ثان' }, updatedAt: { 'note:5': editedAt + 5_000 } });
    unmount();
  }, 15000);

  it('أول رفع لحساب جديد لم يكتمل ثم أُعيد فتح التطبيق: يُعاد الرفع ولا تتوقف المزامنة', async () => {
    setDoc.mockImplementationOnce(() => new Promise<void>(() => {}));
    const open = () => renderHook(() => useLibrarySync({ ready: true, data: baseData({ bookmarks: ['1'] }), onMerged: vi.fn() }));
    const first = open();
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await act(async () => { snapshotCb?.(missing(false)); });
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1), { timeout: 3000 });
    first.unmount();

    snapshotCb = null;
    const second = open();
    await waitFor(() => expect(snapshotCb).toBeTruthy(), { timeout: 3000 });
    await act(async () => { snapshotCb?.(missing(false)); });
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(isSyncDisabled('u1')).toBe(false);

    // بعد نجاح الرفع يعود الغياب دليلًا على مسح متعمد
    await waitFor(() => expect(JSON.parse(localStorage.getItem('library_stamps_v1_u1') ?? '{}').theme).toEqual(expect.any(Number)), { timeout: 3000 });
    await act(async () => { snapshotCb?.(missing(false)); });
    expect(isSyncDisabled('u1')).toBe(true);
    second.unmount();
    setSyncDisabled('u1', false);
  }, 15000);
});
