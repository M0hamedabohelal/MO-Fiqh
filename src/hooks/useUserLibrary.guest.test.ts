// @vitest-environment jsdom
// حارس الزائر: الحفظ (مفضلة/فوائد/ملاحظات/علامات وقف/ثيم) يتطلب حسابًا.
// القراءة تبقى حرة — لا يُحجب المحتوى عن الزائر (قرار SEO ومصلحة المستخدم).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const requireLogin = vi.fn();
let authUser: { uid: string } | null = null;

vi.mock('../Components/Auth/AuthContext', () => ({
  useAuth: () => ({ user: authUser, authLoading: false }),
}));
vi.mock('../utils/guestPrompt', () => ({
  requireLogin: (...a: unknown[]) => requireLogin(...(a as [])),
}));

import { useUserLibrary } from './useUserLibrary';

describe('حارس الزائر — useUserLibrary', () => {
  beforeEach(() => {
    localStorage.clear();
    requireLogin.mockClear();
    authUser = null;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('الزائر: محاولة إضافة مفضلة تُظهر التنبيه وتُحفظ محليًا', async () => {
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current).toBeTruthy());

    act(() => { result.current.toggleBookmark('12'); });

    expect(requireLogin).toHaveBeenCalledTimes(1);
    expect(result.current.bookmarks).toContain('12');
  });

  it('الزائر: الملاحظة تُحفظ محليًا ويُنبَّه', async () => {
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current).toBeTruthy());

    act(() => { result.current.saveNoteForLesson('7', 'ملاحظة'); });

    expect(requireLogin).toHaveBeenCalledTimes(1);
    expect(result.current.notes).toEqual({ '7': 'ملاحظة' });
  });

  it('الزائر: الفائدة تُحفظ محليًا ويُنبَّه', async () => {
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current).toBeTruthy());

    act(() => { result.current.addHighlight({ id: 'h1', lessonId: '1', text: 'x' } as never); });

    expect(requireLogin).toHaveBeenCalledTimes(1);
    expect(result.current.highlights).toHaveLength(1);
  });

  it('فشل الحفظ على الجهاز: لا يُقال للزائر إنه حُفظ', async () => {
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current).toBeTruthy());
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    try {
      act(() => { result.current.toggleBookmark('12'); });
      act(() => { result.current.addHighlight({ id: 'h1', lessonId: '1', text: 'x' } as never); });
      await act(async () => { await result.current.saveNoteForLesson('7', 'ملاحظة').catch(() => undefined); });
    } finally {
      full.mockRestore();
    }
    expect(requireLogin).not.toHaveBeenCalled();
  });

  it('المسجّل: الحفظ يعمل عاديًا بلا تحذير', async () => {
    authUser = { uid: 'u1' };
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current).toBeTruthy());

    act(() => { result.current.toggleBookmark('12'); });

    expect(requireLogin).not.toHaveBeenCalled();
    expect(result.current.bookmarks).toEqual(['12']);
  });

  it('إلغاء الحفظ مسموح للزائر أيضًا (لا يُحبَس في بيانات موجودة)', async () => {
    // الضيف له بيانات قديمة (من قبل هذا التغيير) — يجب أن يقدر يمسحها
    localStorage.setItem('guest_bookmarks', JSON.stringify(['12']));
    const { result } = renderHook(() => useUserLibrary());
    await waitFor(() => expect(result.current.bookmarks).toEqual(['12']));

    act(() => { result.current.toggleBookmark('12'); });

    expect(result.current.bookmarks).toHaveLength(0);
  });
});
