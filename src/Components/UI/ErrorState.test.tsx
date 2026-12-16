// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ErrorState, { RetryButton } from './ErrorState';

afterEach(cleanup);

describe('ErrorState', () => {
  it('announces an Arabic offline message and exposes retry', () => {
    const retry = vi.fn();
    render(<ErrorState kind="offline" title="لا يوجد اتصال" message="اتصل بالإنترنت ثم أعد المحاولة." primaryAction={<RetryButton onRetry={retry} />} />);
    expect(screen.getByRole('alert').getAttribute('data-kind')).toBe('offline');
    expect(screen.getByRole('heading', { name: 'لا يوجد اتصال' })).toBeTruthy();
    expect(screen.getByText('اتصل بالإنترنت ثم أعد المحاولة.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
  it('prevents duplicate attempts while busy and can retry again', () => {
    const retry = vi.fn();
    const { rerender } = render(<RetryButton onRetry={retry} busy />);
    const button = screen.getByRole('button') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(retry).not.toHaveBeenCalled();
    rerender(<RetryButton onRetry={retry} />);
    fireEvent.click(screen.getByRole('button'));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
