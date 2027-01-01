// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import ReviewMode from './ReviewMode';
import { AppProvider } from '../Layout/AppContext';
import type { AppContextValue } from '../Layout/AppContext';

describe('ReviewMode Component', () => {
  const mockAppContext: Partial<AppContextValue> = {
    lessons: [
      {
        id: 1,
        title: 'المسألة الأولى',
        mainText: 'نص المتن للمسألة الأولى',
        sheikhExplanation: 'شرح المسألة الأولى للشيخ',
        bookName: 'كتاب الطهارة',
        chapterName: 'الباب الأول',
      },
    ],
    readLessons: ['1'],
    highlights: [],
  };

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('يعرض حالة فارغة عندما لا توجد مسائل مقروءة أو فوائد', () => {
    const emptyContext = { ...mockAppContext, readLessons: [], highlights: [] };
    render(
      <AppProvider value={emptyContext as unknown as AppContextValue}>
        <ReviewMode />
      </AppProvider>
    );

    expect(screen.queryByText(/لا توجد مسائل أو فوائد للمراجعة بعد/)).not.toBeNull();
  });

  it('يعرض بطاقة المراجعة مع نص المتن وزر كشف الحكم', () => {
    render(
      <AppProvider value={mockAppContext as unknown as AppContextValue}>
        <ReviewMode />
      </AppProvider>
    );

    expect(screen.queryByText('المسألة الأولى')).not.toBeNull();
    expect(screen.queryByText(/نص المتن للمسألة الأولى/)).not.toBeNull();

    const revealBtn = screen.getByRole('button', { name: /كشف الحكم والتعليق/ });
    expect(revealBtn).toBeDefined();

    fireEvent.click(revealBtn);

    // بعد الكشف يظهر الشرح والتعليق وأزرار التقييم
    expect(screen.queryByText(/شرح المسألة الأولى للشيخ/)).not.toBeNull();
    expect(screen.queryByRole('button', { name: /أتقنت واستذكرت/ })).not.toBeNull();
    expect(screen.queryByRole('button', { name: /أحتاج مراجعة/ })).not.toBeNull();
  });

  it('الضغط على أتقنت يُنهي الجلسة ويعرض شاشة الاحتفال', () => {
    render(
      <AppProvider value={mockAppContext as unknown as AppContextValue}>
        <ReviewMode />
      </AppProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /كشف الحكم والتعليق/ }));
    fireEvent.click(screen.getByRole('button', { name: /أتقنت واستذكرت/ }));

    expect(screen.queryByText(/أحسنت! أتممت جلسة المراجعة/)).not.toBeNull();
  });

  describe('قلب البطاقة', () => {
    const twoLessons = {
      ...mockAppContext,
      lessons: [1, 2].map((id) => ({
        id, title: `المسألة ${id}`, mainText: `متن ${id}`, sheikhExplanation: `شرح ${id}`, bookName: 'كتاب الطهارة', chapterName: 'الباب',
      })),
      readLessons: ['1', '2'],
    };
    const renderCards = (reduced: boolean) => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: reduced && query.includes('prefers-reduced-motion'), media: query,
        addEventListener: () => undefined, removeEventListener: () => undefined,
        addListener: () => undefined, removeListener: () => undefined,
      }));
      render(
        <AppProvider value={twoLessons as unknown as AppContextValue}>
          <ReviewMode />
        </AppProvider>
      );
    };
    const isHidden = (text: string) => getComputedStyle(screen.getByText(text)).visibility === 'hidden';
    const reveal = () => fireEvent.click(screen.getByRole('button', { name: /كشف الحكم والتعليق/ }));

    afterEach(() => {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    });

    it('الوجهان في المكان نفسه: الجواب مخفي قبل الكشف، والسؤال مخفي بعده', () => {
      renderCards(true);
      expect(isHidden('شرح 1')).toBe(true);
      expect(isHidden('متن 1')).toBe(false);
      expect(screen.queryByRole('button', { name: /أتقنت واستذكرت/ })).toBeNull();

      reveal();
      expect(isHidden('شرح 1')).toBe(false);
      expect(isHidden('متن 1')).toBe(true);
      expect(screen.queryByRole('button', { name: /كشف الحكم والتعليق/ })).toBeNull();
    });

    it('مع تقليل الحركة: كشف فوري بلا أي حركة', () => {
      const animate = vi.fn();
      renderCards(true);
      Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
      reveal();
      expect(animate).not.toHaveBeenCalled();
      expect(isHidden('شرح 1')).toBe(false);
    });

    it('الحركة: يتبدل الوجه عند انتصاف الدوران، والنقر المكرر لا يعيد القلب', () => {
      const started: { onfinish: (() => void) | null; cancel: () => void }[] = [];
      renderCards(false);
      Object.defineProperty(HTMLElement.prototype, 'animate', {
        configurable: true,
        value: vi.fn(() => { const a = { onfinish: null, cancel: vi.fn() }; started.push(a); return a; }),
      });
      reveal();
      reveal();
      expect(started).toHaveLength(1);
      expect(isHidden('شرح 1')).toBe(true);

      act(() => started[0].onfinish?.());
      expect(isHidden('شرح 1')).toBe(false);
      expect(started).toHaveLength(2);
    });
  });
});
