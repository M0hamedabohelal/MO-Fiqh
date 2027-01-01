// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import SplashScreen from './SplashScreen';

const setReducedMotion = (reduced: boolean) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  }));
};

const settle = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 350); }));

// لقطات للـDOM: بعد زمن حركة حقيقي، ثم بعد موعد تبديل الحكمة (كل 3.4 ثانية)
async function domOverTime(): Promise<string[]> {
  render(<SplashScreen visible progress={40} statusText="جارٍ التحميل..." />);
  const frames = [document.body.innerHTML];
  await settle();
  frames.push(document.body.innerHTML);
  act(() => { vi.advanceTimersByTime(3500); });
  await settle();
  frames.push(document.body.innerHTML);
  return frames;
}

describe('SplashScreen وتفضيل تقليل الحركة', () => {
  beforeEach(() => {
    // المؤقت الدوري وحده مزيّف؛ الحركة تعمل على إطارات حقيقية
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('مع تقليل الحركة: الشاشة ساكنة تمامًا ومحتواها ظاهر', async () => {
    setReducedMotion(true);
    const frames = await domOverTime();
    expect(frames[1]).toBe(frames[0]);
    expect(frames[2]).toBe(frames[0]);

    // السكون لا يعني الإخفاء: الشعار والاسم والحالة والنسبة ظاهرة من أول لحظة
    expect(screen.getByAltText('يَسِّر')).toBeTruthy();
    expect(screen.getByText('جارٍ التحميل...')).toBeTruthy();
    expect(screen.getByText('40%')).toBeTruthy();
    expect(document.body.innerHTML).not.toMatch(/opacity: 0[;"]/);
  });

  it('بلا التفضيل: الحركة الحالية باقية كما هي', async () => {
    setReducedMotion(false);
    const frames = await domOverTime();
    expect(frames[1]).not.toBe(frames[0]);
  });
});
