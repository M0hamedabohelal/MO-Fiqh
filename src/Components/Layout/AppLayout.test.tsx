// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AppContextValue } from './AppContext';

const state = vi.hoisted(() => ({ value: {} as Partial<AppContextValue> }));
vi.mock('./AppContext', () => ({ useApp: () => state.value }));
vi.mock('../Header/Topbar', () => ({ default: () => null }));
vi.mock('../Sidebar/Slider', () => ({ default: () => null }));
vi.mock('../UI/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('../Views/BooksView', () => ({ default: () => <p>المحتوى المحفوظ</p> }));
import AppLayout from './AppLayout';

beforeEach(() => {
  state.value = {
    currentView: 'books', lessons: [], contentReady: true, contentSource: 'empty',
    isOffline: false, reloadFromCloud: vi.fn(async () => false),
    setCurrentView: vi.fn(), onOpenSearch: vi.fn(),
  };
});
afterEach(cleanup);

describe('main content access and loading', () => {
  it('places the skip link first and focuses main without changing the route hash', () => {
    const { container } = render(<AppLayout />);
    const link = screen.getByRole('link', { name: 'تخطَّ إلى المحتوى' });
    expect(container.firstElementChild?.firstElementChild).toBe(link);
    const hash = window.location.hash;
    fireEvent.click(link);
    expect(document.activeElement).toBe(screen.getByRole('main'));
    expect(document.activeElement?.id).toBe('main');
    expect(window.location.hash).toBe(hash);
  });
  it('shows a spinner only until loading settles, then an actionable failure', () => {
    state.value.contentReady = false;
    const { rerender } = render(<AppLayout />);
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    state.value.contentReady = true;
    rerender(<AppLayout />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
  });
  it('handles an empty successful server response without an endless reading spinner', () => {
    state.value.currentView = 'reading';
    state.value.contentSource = 'cloud';
    render(<AppLayout />);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('shows the offline message and re-enables retry when connectivity returns', () => {
    state.value.isOffline = true;
    const { rerender } = render(<AppLayout />);
    expect(screen.getByRole('alert').getAttribute('data-kind')).toBe('offline');
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
    state.value.isOffline = false;
    rerender(<AppLayout />);
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
  });
  it('shows pending state, then allows retry after rejection', async () => {
    let reject!: (reason: Error) => void;
    const reload = vi.fn(() => new Promise<boolean>((_resolve, rejectPromise) => { reject = rejectPromise; }));
    state.value.reloadFromCloud = reload;
    render(<AppLayout />);
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(screen.getByRole('button').getAttribute('aria-busy')).toBe('true');
    fireEvent.click(screen.getByRole('button'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith(true);
    await act(async () => reject(new Error('network')));
    await waitFor(() => expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole('alert')).toBeTruthy();
  });
  it('keeps cached content readable while offline', async () => {
    state.value.lessons = [{ id: 1 } as AppContextValue['lessons'][number]];
    state.value.contentSource = 'cache';
    state.value.isOffline = true;
    render(<AppLayout />);
    expect(await screen.findByText('المحتوى المحفوظ')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('shows recovered content after a successful retry', async () => {
    state.value.reloadFromCloud = vi.fn(async () => true);
    const { rerender } = render(<AppLayout />);
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await waitFor(() => expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false));
    state.value.lessons = [{ id: 1 } as AppContextValue['lessons'][number]];
    rerender(<AppLayout />);
    expect(await screen.findByText('المحتوى المحفوظ')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('waits for the cloud before saying a lesson does not exist (27-I3)', async () => {
    Object.assign(state.value, {
      currentView: 'reading', currentLesson: undefined, contentSource: 'cache',
      lessons: [{ id: 1 } as AppContextValue['lessons'][number]], cloudStatus: 'syncing', cloudLessonsLoaded: false,
    });
    const { rerender } = render(<AppLayout />);
    expect(screen.getByText('جارٍ تحميل المسألة...')).toBeTruthy();
    expect(screen.queryByText('المسألة غير موجودة')).toBeNull();
    for (const settled of [{ cloudLessonsLoaded: true }, { cloudLessonsLoaded: false, cloudStatus: 'offline' }]) {
      Object.assign(state.value, settled);
      rerender(<AppLayout />);
      expect(screen.getByText('المسألة غير موجودة')).toBeTruthy();
      expect(screen.queryByText('جارٍ تحميل المسألة...')).toBeNull();
    }
  });
});
