// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AppContextValue } from '../Layout/AppContext';

const app = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../Layout/AppContext', () => ({ useApp: () => app.value as unknown as AppContextValue }));
import { SyncNotice } from './SyncNotice';

const show = (over: Record<string, unknown>) => { Object.assign(app.value, over); };
const sync = (state: string) => ({ librarySyncStatus: { state, lastSuccessAt: null } });

describe('SyncNotice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    app.value = { user: { uid: 'u' }, isOffline: false, currentView: 'books', setCurrentView: vi.fn(), ...sync('synced') };
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('لا يظهر والمزامنة سليمة، ولا للزائر', () => {
    const { rerender } = render(<SyncNotice />);
    expect(screen.queryByRole('status')).toBeNull();
    show({ user: null, ...sync('local') });
    rerender(<SyncNotice />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('المتوقفة: يقول إن البيانات على الجهاز فقط ويقود إلى الإعدادات', () => {
    show(sync('paused'));
    render(<SyncNotice />);
    expect(screen.getByRole('status').textContent).toContain('مزامنة حسابك متوقفة');
    fireEvent.click(screen.getByRole('button', { name: 'الإعدادات' }));
    expect(app.value.setCurrentView).toHaveBeenCalledWith('settings');
  });

  it('الخطأ يظهر بعد إخفاء تنبيه سابق مختلف', () => {
    show(sync('paused'));
    const { rerender } = render(<SyncNotice />);
    fireEvent.click(screen.getByRole('button', { name: 'إخفاء تنبيه المزامنة' }));
    expect(screen.queryByRole('status')).toBeNull();
    show(sync('error'));
    rerender(<SyncNotice />);
    expect(screen.getByRole('status').textContent).toContain('تعذّرت مزامنة مكتبتك');
  });

  it('مزامنة عالقة بلا خطأ صريح تُعلن بعد 30 ثانية، وتختفي عند اكتمالها', async () => {
    show(sync('waiting'));
    const { rerender } = render(<SyncNotice />);
    await act(async () => { vi.advanceTimersByTime(29_000); });
    expect(screen.queryByRole('status')).toBeNull();
    show(sync('syncing'));
    rerender(<SyncNotice />);
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(screen.getByRole('status').textContent).toContain('تأخرت');
    show(sync('synced'));
    rerender(<SyncNotice />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('بلا اتصال يكفي شريط «غير متصل»', async () => {
    show({ isOffline: true, ...sync('offline') });
    render(<SyncNotice />);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
