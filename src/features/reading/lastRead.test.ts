// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { loadLastRead, requestResume, resumesInExplanation, saveLastRead } from './lastRead';
import { useLastRead } from './useLastRead';
import { clearLocalAccount } from '../account/deleteAccount';

vi.mock('../../firebase/config', () => ({
  getAuthModule: vi.fn(),
  getFirestore: vi.fn().mockRejectedValue(new Error('offline')),
}));

const at = (lessonId: string, paragraph: number, time = 1) => ({ lessonId, title: `مسألة ${lessonId}`, paragraph, at: time });

describe('آخر موضع قراءة', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('قيمة تالفة أو غائبة تُعامل كأنها غير موجودة', () => {
    expect(loadLastRead(null)).toBeNull();
    for (const bad of ['{', 'null', '[]', '{"lessonId":"x y","paragraph":1}', '{"lessonId":"5","paragraph":-1}']) {
      localStorage.setItem('last_read_v1_guest', bad);
      expect(loadLastRead(null)).toBeNull();
    }
  });

  it('موضع الزائر يرافقه إلى حسابه إن كان الأحدث، ثم لا يبقى لغيره', () => {
    saveLastRead('uid-A', at('3', 0, 10));
    saveLastRead(null, at('5', 2, 20));
    expect(loadLastRead('uid-A')?.lessonId).toBe('5');
    saveLastRead('uid-A', at('5', 3, 30));
    expect(loadLastRead(null)).toBeNull();
    expect(loadLastRead('uid-B')).toBeNull();
  });

  it('حذف الحساب يمسح موضعه', async () => {
    saveLastRead('uid-A', at('3', 0));
    await clearLocalAccount('uid-A');
    expect(loadLastRead('uid-A')).toBeNull();
  });

  /** jsdom بلا تخطيط: مواضع الفقرات بالنسبة إلى الشاشة تُعطى يدويًا */
  function page(bottoms: number[]) {
    document.body.innerHTML = `<div class="reading-header-toolbar"></div><div data-reading-text>${bottoms.map(() => '<p></p>').join('')}</div>`;
    const children = [...document.querySelector('[data-reading-text]')!.children];
    children.forEach((el, i) => { el.getBoundingClientRect = () => ({ bottom: bottoms[i] }) as DOMRect; });
    return children as HTMLElement[];
  }

  it('يحفظ المسألة عند فتحها، ثم أول فقرة ظاهرة بعد التمرير أو عند إخفاء الصفحة', () => {
    vi.useFakeTimers();
    page([-300, -20, 400, 900]);
    renderHook(() => useLastRead({ owner: null, lessonId: '5', title: 'الخامسة', isActive: true }));
    expect(loadLastRead(null)).toMatchObject({ lessonId: '5', paragraph: 0, title: 'الخامسة' });
    act(() => { window.dispatchEvent(new Event('scroll')); vi.advanceTimersByTime(1000); });
    expect(loadLastRead(null)?.paragraph).toBe(2);

    page([-300, -20, -10, 900]);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    expect(loadLastRead(null)?.paragraph).toBe(3);
  });

  it('فتح المسألة نفسها من الفهرس لا يمحو فقرتها، ومغادرة القراءة لا تسجل موضعًا جديدًا', () => {
    vi.useFakeTimers();
    saveLastRead(null, at('5', 3));
    page([100, 200, 300, 400]);
    const { rerender } = renderHook(({ isActive }) => useLastRead({ owner: null, lessonId: '5', title: 'م', isActive }), { initialProps: { isActive: true } });
    expect(loadLastRead(null)?.paragraph).toBe(3);
    act(() => { window.dispatchEvent(new Event('scroll')); });
    rerender({ isActive: false });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(loadLastRead(null)?.paragraph).toBe(3);
  });

  it('المتابعة تمرّر إلى الفقرة، وإلى آخر فقرة إن قصر النص، مرة واحدة فقط', () => {
    vi.useFakeTimers();
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const paragraphs = page([100, 200]);
    requestResume('5', 7);
    const { unmount } = renderHook(() => useLastRead({ owner: null, lessonId: '5', title: 'م', isActive: true }));
    act(() => { vi.advanceTimersByTime(100); });
    expect(scrollTo).toHaveBeenCalledTimes(1);
    // تقليل الحركة: علامة جانبية ثابتة بدل الوميض
    expect(paragraphs[1].style.boxShadow).not.toBe('');
    unmount();
    renderHook(() => useLastRead({ owner: null, lessonId: '5', title: 'م', isActive: true }));
    act(() => { vi.advanceTimersByTime(100); });
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  describe('داخل الشرح (explanation)', () => {
    /** المتن انتهى فوق الشريط إلا إن أُعطي غير ذلك. clip أسفل إطار الشرح: المطوي يقص ما بعده */
    function explained(boxes: Array<[number, number]>, { clip = 5000, text = -50 } = {}) {
      page([-300, text]);
      const frame = document.createElement('div');
      frame.innerHTML = `<div data-reading-explanation>${boxes.map(() => '<p></p>').join('')}</div>`;
      frame.getBoundingClientRect = () => ({ bottom: clip }) as DOMRect;
      document.body.append(frame);
      const children = [...frame.firstElementChild!.children] as HTMLElement[];
      children.forEach((el, i) => { el.getBoundingClientRect = () => ({ top: boxes[i][0], bottom: boxes[i][1] }) as DOMRect; });
      return children;
    }
    const savedAfterScroll = (owner: string | null = null) => {
      vi.useFakeTimers();
      const { unmount } = renderHook(() => useLastRead({ owner, lessonId: '5', title: 'م', isActive: true }));
      act(() => { window.dispatchEvent(new Event('scroll')); vi.advanceTimersByTime(1000); });
      unmount();
      return loadLastRead(owner);
    };

    it('يحفظ فقرة الشرح بعد تجاوز المتن، ولا يحفظها ما دام في المتن سطر يُقرأ', () => {
      explained([[-200, -20], [0, 300], [310, 500]]);
      expect(savedAfterScroll()).toMatchObject({ paragraph: 1, explanation: 1 });
      explained([[200, 300], [310, 500]], { text: 150 });
      expect(savedAfterScroll()?.explanation).toBeUndefined();
    });

    it('الشرح المطوي يُحسب عند آخر ما ظهر منه، والذي تحت الشاشة لا يُحسب', () => {
      explained([[-400, -300], [-290, -100], [-90, 400], [410, 600]], { clip: -80 });
      expect(savedAfterScroll()?.explanation).toBe(2);
      explained([[window.innerHeight + 10, window.innerHeight + 90]]);
      expect(savedAfterScroll()?.explanation).toBeUndefined();
    });

    it('المفتاح يحمل معرّف الحساب، والقيمة المحفوظة قبل هذه الميزة أو التالفة تبقى صالحة للمتن', () => {
      explained([[0, 300]]);
      expect(savedAfterScroll('uid-A')?.explanation).toBe(0);
      expect(localStorage.getItem('last_read_v1_uid-A')).toContain('"explanation":0');
      expect(loadLastRead('uid-B')).toBeNull();
      for (const extra of ['', ',"explanation":-1', ',"explanation":"2"']) {
        localStorage.setItem('last_read_v1_guest', `{"lessonId":"5","title":"م","paragraph":3,"at":1${extra}}`);
        expect(loadLastRead(null)).toEqual({ lessonId: '5', title: 'م', paragraph: 3, at: 1 });
      }
    });

    it('المتابعة تذهب إلى أقرب فقرة في الشرح، وإلى المتن إن حُذف الشرح', () => {
      vi.useFakeTimers();
      vi.stubGlobal('scrollTo', vi.fn());
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      const open = () => {
        const { unmount } = renderHook(() => useLastRead({ owner: null, lessonId: '5', title: 'م', isActive: true }));
        act(() => { vi.advanceTimersByTime(100); });
        unmount();
      };
      const inExplanation = explained([[0, 100], [110, 200]]);
      requestResume('5', 1, 9);
      expect([resumesInExplanation('5'), resumesInExplanation('6')]).toEqual([true, false]);
      open();
      expect(inExplanation.map((el) => el.style.boxShadow !== '')).toEqual([false, true]);
      expect(resumesInExplanation('5')).toBe(false);

      const inText = page([100, 200]);
      requestResume('5', 1, 0);
      open();
      expect(inText.map((el) => el.style.boxShadow !== '')).toEqual([false, true]);
    });
  });
});
