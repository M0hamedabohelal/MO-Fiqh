// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import ReadingProgressBar from './ReadingProgressBar';

const fill = (container: HTMLElement) => container.firstElementChild!.firstElementChild as HTMLElement;

describe('ReadingProgressBar', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  });

  it('مع دعم المتصفح: يربط الشريط بالتمرير بلا أي مستمع تمرير، ويفك الربط عند الإزالة', () => {
    const timelines: unknown[] = [];
    vi.stubGlobal('ScrollTimeline', class { constructor(options: unknown) { timelines.push(options); } });
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    const listen = vi.spyOn(window, 'addEventListener');

    const { unmount } = render(<ReadingProgressBar />);

    expect(animate).toHaveBeenCalledTimes(1);
    expect(timelines).toHaveLength(1);
    expect(listen.mock.calls.map(([type]) => type)).not.toContain('scroll');
    unmount();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('بلا دعم: يبقى الحساب الحالي من موضع التمرير', async () => {
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(1000);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(500);
    vi.stubGlobal('scrollY', 125);
    const { container } = render(<ReadingProgressBar />);
    expect(fill(container).style.width).toBe('25%');

    vi.stubGlobal('scrollY', 250);
    await act(async () => {
      window.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => { requestAnimationFrame(resolve); });
    });
    expect(fill(container).style.width).toBe('50%');
  });
});
