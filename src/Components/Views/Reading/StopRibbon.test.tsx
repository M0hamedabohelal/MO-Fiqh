// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { StopRibbon } from './StopRibbon';

describe('StopRibbon', () => {
  const animate = vi.fn();
  const setup = (reduced: boolean) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('prefers-reduced-motion') }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  };

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    animate.mockClear();
    Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  });

  it('بعد ضغط المستخدم ينسدل مرة واحدة فقط', () => {
    setup(false);
    const tapped = { current: true };
    const first = render(<StopRibbon tappedRef={tapped} />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(tapped.current).toBe(false);

    // العودة إلى المسألة لاحقًا: الشريط في مكانه بلا حركة
    first.unmount();
    render(<StopRibbon tappedRef={tapped} />);
    expect(screen.getByTestId('stop-ribbon')).toBeTruthy();
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('مع تقليل الحركة يظهر في مكانه مباشرة', () => {
    setup(true);
    render(<StopRibbon tappedRef={{ current: true }} />);
    expect(screen.getByTestId('stop-ribbon')).toBeTruthy();
    expect(animate).not.toHaveBeenCalled();
  });

  it('خارج تدفق النص ولا يعترض اللمس', () => {
    setup(false);
    render(<StopRibbon tappedRef={{ current: false }} />);
    const { position, pointerEvents } = screen.getByTestId('stop-ribbon').style;
    expect([position, pointerEvents]).toEqual(['absolute', 'none']);
  });
});
