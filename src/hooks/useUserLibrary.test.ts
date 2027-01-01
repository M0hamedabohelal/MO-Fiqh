// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

// سياق المصادقة يُتحكَّم به من الاختبار بدل تسجيل دخول حقيقي
const authState: { user: { uid: string } | null; authLoading: boolean } = { user: null, authLoading: false };
vi.mock('../Components/Auth/AuthContext', () => ({ useAuth: () => authState }));

import { useUserLibrary } from './useUserLibrary';
import { hasSyncedBefore, setSyncDisabled } from '../utils/librarySync';
import { LocalNoteSaveError } from '../features/notes/saveResult';
const saveCloudNote = vi.hoisted(() => vi.fn(async () => 'cloud' as const));
vi.mock('../features/notes', () => ({ saveNoteToSubcollection: saveCloudNote }));

const GUEST_KEYS = ['guest_bookmarks', 'guest_highlights', 'guest_notes', 'guest_readLessons'];

beforeEach(() => {
  vi.restoreAllMocks();
  saveCloudNote.mockClear();
  localStorage.clear();
  authState.user = null;
  authState.authLoading = false;
});

describe('useUserLibrary — ضيف', () => {
  it('يقرأ المكتبة المحفوظة للضيف عند الإقلاع', async () => {
    localStorage.setItem('guest_bookmarks', JSON.stringify(['3', '7']));
    localStorage.setItem('guest_notes', JSON.stringify({ '3': 'ملاحظة' }));
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.bookmarks).toEqual(['3', '7']));
    expect(result.current.notes).toEqual({ '3': 'ملاحظة' });
    expect(result.current.isDataLoaded).toBe(true);
  });

  // سياسة 2026: الحفظ المحلي يعمل للضيف وتُدمج بياناته عند أول تسجيل دخول.
  it('الزائر يستطيع إضافة مفضلة محليًا ويُحفظ في التخزين', async () => {
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.isDataLoaded).toBe(true));

    act(() => result.current.toggleBookmark(5));
    await waitFor(() => expect(result.current.bookmarks).toEqual(['5']));
    expect(JSON.parse(localStorage.getItem('guest_bookmarks') || '[]')).toEqual(['5']);
  });

  it('الزائر يستطيع إزالة مفضلة قديمة (لا يُحبَس في بيانات سابقة)', async () => {
    localStorage.setItem('guest_bookmarks', JSON.stringify(['5']));
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.bookmarks).toEqual(['5']));

    act(() => result.current.toggleBookmark(5));
    await waitFor(() => expect(result.current.bookmarks).toEqual([]));
    expect(JSON.parse(localStorage.getItem('guest_bookmarks') || '[]')).toEqual([]);
  });

  it('الزائر: حفظ الملاحظة وتعديلها ومسحها يعمل محليًا', async () => {
    localStorage.setItem('guest_notes', JSON.stringify({ '9': 'قديمة' }));
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.notes).toEqual({ '9': 'قديمة' }));

    // إضافة/تعديل: مسموح محليًا
    await act(async () => { await result.current.saveNoteForLesson(9, 'نص'); });
    await waitFor(() => expect(result.current.notes).toEqual({ '9': 'نص' }));

    // مسح: مسموح
    await act(async () => { await result.current.saveNoteForLesson(9, '   '); });
    await waitFor(() => expect(result.current.notes).toEqual({}));
    expect(JSON.parse(localStorage.getItem('guest_notes') || '{}')).toEqual({});
  });
});

describe('useUserLibrary — حساب', () => {
  it('يحفظ الملاحظة محليًا فقط بعد إيقاف المزامنة', async () => {
    authState.user = { uid: 'paused-user' };
    setSyncDisabled('paused-user', true);
    const { result } = renderHook(() => useUserLibrary());
    await act(async () => {
      expect(await result.current.saveNoteForLesson(1, 'محلية')).toBe('local');
    });
    expect(saveCloudNote).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('library_local_v1_paused-user')!).notes['1']).toBe('محلية');
    setSyncDisabled('paused-user', false);
  });

  it.each([null, 'storage-user'])('يكشف فشل التخزين ويحتفظ بالمسودة دون ادعاء حفظ: %s', async (uid) => {
    authState.user = uid ? { uid } : null;
    const { result, unmount } = renderHook(() => useUserLibrary());
    await act(async () => { await result.current.saveNoteForLesson(1, 'قديم'); });
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    await act(async () => {
      await expect(result.current.saveNoteForLesson(1, 'مسودة غير محفوظة')).rejects.toBeInstanceOf(LocalNoteSaveError);
    });
    expect(result.current.storageFailed).toBe(true);
    expect(result.current.notes['1']).toBe('مسودة غير محفوظة');
    spy.mockRestore();
    unmount();
    const reloaded = renderHook(() => useUserLibrary());
    expect(reloaded.result.current.notes['1']).toBe('قديم');
    await act(async () => { await reloaded.result.current.saveNoteForLesson(1, 'أعيد الحفظ'); });
    expect(reloaded.result.current.storageFailed).toBe(false);
    reloaded.unmount();
    const verified = renderHook(() => useUserLibrary());
    expect(verified.result.current.notes['1']).toBe('أعيد الحفظ');
    verified.unmount();
  });

  it('يضع ختمًا جديدًا عند تغيير لون الفائدة', async () => {
    authState.user = { uid: 'color-user' };
    localStorage.setItem('library_local_v1_color-user', JSON.stringify({
      bookmarks: [],
      highlights: [{ id: 'h1', lessonId: 1, text: 'فائدة', color: 'yellow' }],
      notes: {},
      readLessons: [],
    }));
    const { result, unmount } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.highlights[0]?.color).toBe('yellow'));

    const before = Date.now();
    act(() => result.current.updateHighlightColor('h1', 'green'));

    expect(result.current.highlights[0]?.color).toBe('green');
    const stamps = JSON.parse(localStorage.getItem('library_stamps_v1_color-user')!);
    expect(stamps['hl:h1']).toBeGreaterThanOrEqual(before);
    unmount();
  });
  it('يدمج بيانات الضيف مرة واحدة ثم يمسح مفاتيح الضيف', async () => {
    authState.user = { uid: 'user-A' };
    localStorage.setItem('guest_bookmarks', JSON.stringify(['1']));
    localStorage.setItem('guest_readLessons', JSON.stringify(['2']));
    localStorage.setItem('library_local_v1_user-A', JSON.stringify({ bookmarks: ['9'], highlights: [], notes: {}, readLessons: [] }));

    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.bookmarks.length).toBeGreaterThan(0));

    // اتحاد لا استبدال
    expect([...result.current.bookmarks].sort()).toEqual(['1', '9']);
    expect(result.current.readLessons).toEqual(['2']);
    // مفاتيح الضيف مُسحت بعد الدمج
    GUEST_KEYS.forEach((key) => expect(localStorage.getItem(key)).toBeNull());
  });

  it('يعزل بيانات كل حساب عن الآخر', async () => {
    authState.user = { uid: 'user-A' };
    localStorage.setItem('library_local_v1_user-A', JSON.stringify({ bookmarks: ['A1'], highlights: [], notes: {}, readLessons: [] }));
    localStorage.setItem('library_local_v1_user-B', JSON.stringify({ bookmarks: ['B1'], highlights: [], notes: {}, readLessons: [] }));

    const first = renderHook(() => useUserLibrary());
    await waitFor(() => expect(first.result.current.bookmarks).toEqual(['A1']));
    first.unmount();

    authState.user = { uid: 'user-B' };
    const second = renderHook(() => useUserLibrary());
    await waitFor(() => expect(second.result.current.bookmarks).toEqual(['B1']));
    expect(second.result.current.bookmarks).not.toContain('A1');
  });

  it('لا يكتب في مفاتيح الضيف بعد تسجيل الدخول', async () => {
    authState.user = { uid: 'user-C' };
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.isDataLoaded).toBe(true));

    act(() => result.current.toggleBookmark(11));
    await waitFor(() => expect(result.current.bookmarks).toEqual(['11']));

    expect(localStorage.getItem('guest_bookmarks')).toBeNull();
    expect(JSON.parse(localStorage.getItem('library_local_v1_user-C') || '{}').bookmarks).toEqual(['11']);
  });

  it('يدمج الملاحظات بأمان عند تعارض نصوص الملاحظات بين الحساب والضيف لنفس المسألة', async () => {
    authState.user = { uid: 'user-D' };
    localStorage.setItem('guest_notes', JSON.stringify({ '5': 'ملاحظة الضيف الجديدة' }));
    localStorage.setItem(
      'library_local_v1_user-D',
      JSON.stringify({ bookmarks: [], highlights: [], notes: { '5': 'ملاحظة الحساب الأصلية' }, readLessons: [] }),
    );

    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.isDataLoaded).toBe(true));

    expect(result.current.notes['5']).toContain('ملاحظة الحساب الأصلية');
    expect(result.current.notes['5']).toContain('ملاحظة الضيف الجديدة');

    const saved = JSON.parse(localStorage.getItem('library_local_v1_user-D') || '{}');
    expect(saved.notes['5']).toContain('ملاحظة الحساب الأصلية');
    expect(saved.notes['5']).toContain('ملاحظة الضيف الجديدة');
  });

  it('يستجيب لتحديث التخزين من تبويب آخر عبر حدث storage', async () => {
    authState.user = { uid: 'user-E' };
    localStorage.setItem(
      'library_local_v1_user-E',
      JSON.stringify({ bookmarks: ['1'], highlights: [], notes: {}, readLessons: [] }),
    );

    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.bookmarks).toEqual(['1']));

    localStorage.setItem(
      'library_local_v1_user-E',
      JSON.stringify({ bookmarks: ['1', '2'], highlights: [], notes: { '2': 'ملاحظة من تبويب 2' }, readLessons: [] }),
    );

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'library_local_v1_user-E',
          newValue: localStorage.getItem('library_local_v1_user-E'),
        }),
      );
    });

    await waitFor(() => expect(result.current.bookmarks).toEqual(['1', '2']));
    expect(result.current.notes['2']).toBe('ملاحظة من تبويب 2');
  });

  // 27-C2: الختم لحظة التعديل لا لحظة الدفع
  describe('ختم التعديلات', () => {
    const KEY = 'library_stamps_v1_stamp-user';
    const stampsNow = () => JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, number>;
    const open = async (stamps: Record<string, number>) => {
      authState.user = { uid: 'stamp-user' };
      localStorage.setItem(KEY, JSON.stringify(stamps));
      localStorage.setItem('library_local_v1_stamp-user', JSON.stringify({
        bookmarks: ['5'], readLessons: ['1'], notes: { '1': 'قديم' }, highlights: [{ id: 'h1', lessonId: 1, text: 'فائدة' }],
      }));
      const view = renderHook(() => useUserLibrary());
      await waitFor(() => expect(view.result.current.bookmarks).toEqual(['5']));
      return view.result;
    };

    it('كل إضافة وتعديل وحذف يُختم فورًا دون لمس بقية الأختام', async () => {
      const before = Date.now();
      const result = await open({ theme: 1, 'bm:5': 1, 'note:1': 1, 'read:1': 1, 'hl:h1': 1, 'bm:8': 1 });
      act(() => result.current.toggleBookmark('5'));
      act(() => result.current.toggleReadLesson('1'));
      act(() => result.current.deleteHighlight('h1'));
      act(() => result.current.addHighlight({ id: 'h2', lessonId: 1, text: 'جديدة' }));
      await act(async () => { await result.current.saveNoteForLesson('1', 'جديد'); });
      const stamps = stampsNow();
      for (const key of ['bm:5', 'read:1', 'hl:h1', 'hl:h2', 'note:1']) expect(stamps[key]).toBeGreaterThanOrEqual(before);
      expect(stamps).toMatchObject({ theme: 1, 'bm:8': 1 });
    });

    it('إعادة حفظ النص نفسه لا تُختم', async () => {
      const result = await open({ 'note:1': 1 });
      await act(async () => { await result.current.saveNoteForLesson('1', 'قديم'); });
      expect(stampsNow()['note:1']).toBe(1);
    });

    it('ساعة جهاز متأخرة: التعديل يبقى أحدث من النسخة التي بُني عليها', async () => {
      const ahead = Date.now() + 3_600_000;
      const result = await open({ 'note:1': ahead });
      await act(async () => { await result.current.saveNoteForLesson('1', 'جديد'); });
      expect(stampsNow()['note:1']).toBe(ahead + 1);
    });

    it('قبل أول مزامنة يُحفظ ختم التعديل دون أن يبدو الحساب متزامنًا سابقًا', async () => {
      const result = await open({});
      act(() => result.current.toggleBookmark('7'));
      expect(Object.keys(stampsNow())).toEqual(['bm:7']);
      expect(hasSyncedBefore(stampsNow())).toBe(false);
    });
  });
});
