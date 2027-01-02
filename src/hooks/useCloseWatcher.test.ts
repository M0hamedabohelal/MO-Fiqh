// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useCloseWatcher } from './useCloseWatcher';

/** محاكاة CloseWatcher: requestClose() هو ما يطلقه زر الرجوع في أندرويد */
class FakeCloseWatcher {
  static active: FakeCloseWatcher[] = [];
  onclose: (() => void) | null = null;
  constructor() { FakeCloseWatcher.active.push(this); }
  destroy(): void { FakeCloseWatcher.active = FakeCloseWatcher.active.filter((watcher) => watcher !== this); }
  requestClose(): void { this.destroy(); this.onclose?.(); }
}

describe('useCloseWatcher', () => {
  beforeEach(() => {
    FakeCloseWatcher.active = [];
    vi.stubGlobal('CloseWatcher', FakeCloseWatcher);
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('زر الرجوع يغلق النافذة المفتوحة بآخر نسخة من onClose', () => {
    const stale = vi.fn();
    const onClose = vi.fn();
    const { rerender } = renderHook(({ close }) => useCloseWatcher(true, close), { initialProps: { close: stale } });
    rerender({ close: onClose });
    expect(FakeCloseWatcher.active).toHaveLength(1);
    FakeCloseWatcher.active[0].requestClose();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(stale).not.toHaveBeenCalled();
  });

  it('لا يلتقط زر الرجوع والنافذة مغلقة، ويتركه فور إغلاقها أو إزالتها', () => {
    const { rerender, unmount } = renderHook(({ open }) => useCloseWatcher(open, vi.fn()), { initialProps: { open: false } });
    expect(FakeCloseWatcher.active).toHaveLength(0);
    rerender({ open: true });
    expect(FakeCloseWatcher.active).toHaveLength(1);
    rerender({ open: false });
    expect(FakeCloseWatcher.active).toHaveLength(0);
    rerender({ open: true });
    unmount();
    expect(FakeCloseWatcher.active).toHaveLength(0);
  });

  it('متصفح بلا دعم (سامسونج): لا خطأ ولا تغيير', () => {
    vi.unstubAllGlobals();
    expect(() => renderHook(() => useCloseWatcher(true, vi.fn()))).not.toThrow();
  });
});
