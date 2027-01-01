// @vitest-environment jsdom
// 27-I3: رابط مسألة يُفتح من داخل التطبيق قبل وصول المسائل.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

vi.mock('../utils/analytics', () => ({ trackPageView: vi.fn() }));
import { useHashRoute } from './useHashRoute';
import type { Lesson } from '../types';

const lesson = (id: number): Lesson => ({ id, bookName: 'كتاب الطهارة', chapterName: 'الباب الأول', title: `مسألة ${id}`, mainText: 'نص' });
const all = [lesson(1), lesson(2), lesson(3)];

const openFrom = (hash: string, lessons: Lesson[]) => {
  window.history.replaceState({ idx: 0 }, '', hash);
  return renderHook((props: { lessons: Lesson[] }) => {
    const route = useHashRoute(props.lessons);
    return { view: route.currentView, id: props.lessons[route.currentIndex]?.id };
  }, { initialProps: { lessons } });
};
const navigate = (hash: string) => act(async () => {
  window.history.replaceState({ idx: 1 }, '', hash);
  window.dispatchEvent(new Event('hashchange'));
});

describe('فتح رابط مسألة قبل تحميل المحتوى', () => {
  beforeEach(() => { window.history.replaceState(null, '', '/'); });

  it('من الصفحة الرئيسية بلا كاش: تُفتح المسألة فور وصول البيانات', async () => {
    const { result, rerender } = openFrom('#/hero', []);
    await navigate('#/lesson/2');
    expect(result.current.view).toBe('reading');
    rerender({ lessons: all });
    expect(result.current).toEqual({ view: 'reading', id: 2 });
    expect(window.location.hash).toBe('#/lesson/2');
  });

  it('كاش أقدم لا يحوي المسألة: تُفتح عند وصول نسخة السحابة', async () => {
    const { result, rerender } = openFrom('#/hero', [lesson(1)]);
    await navigate('#/lesson/3');
    expect(result.current).toEqual({ view: 'reading', id: undefined });
    rerender({ lessons: all });
    expect(result.current).toEqual({ view: 'reading', id: 3 });
  });

  it('رابط ثانٍ قبل التحميل يلغي الأول', async () => {
    const { result, rerender } = openFrom('#/lesson/1', []);
    await navigate('#/lesson/3');
    rerender({ lessons: all });
    expect(result.current).toEqual({ view: 'reading', id: 3 });
  });

  it('معرّف غير موجود فعلًا يبقى على شاشة «غير موجودة» ولا يعرض مسألة أخرى', async () => {
    const { result, rerender } = openFrom('#/hero', []);
    await navigate('#/lesson/999');
    rerender({ lessons: all });
    expect(result.current).toEqual({ view: 'reading', id: undefined });
  });
});
