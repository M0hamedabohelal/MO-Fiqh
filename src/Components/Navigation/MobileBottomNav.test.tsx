// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import MobileBottomNav from './MobileBottomNav';

afterEach(cleanup);

describe('bottom navigation labels', () => {
  it('renders five visible labels under the icons', () => {
    render(<MobileBottomNav currentView="books" isAdminUser={false} onNavigate={vi.fn()} onOpenSearch={vi.fn()} />);
    for (const text of ['الرئيسة', 'الفهرس', 'بحث', 'الفوائد', 'المزيد']) {
      const label = screen.getByText(text);
      expect(label.className).toBe('mobile-nav-label');
      expect(label.closest('button')).toBeTruthy();
      expect(label.hasAttribute('hidden')).toBe(false);
    }
    expect(screen.getAllByRole('button')).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'فهرس الكتب والمسائل' }).getAttribute('aria-current')).toBe('page');
  });
  it('keeps label actions and search working', () => {
    const navigate = vi.fn();
    const search = vi.fn();
    render(<MobileBottomNav currentView="books" isAdminUser={false} onNavigate={navigate} onOpenSearch={search} />);
    for (const [text, view] of [['الرئيسة', 'hero'], ['الفهرس', 'books'], ['الفوائد', 'highlights'], ['المزيد', 'settings']]) {
      fireEvent.click(screen.getByText(text));
      expect(navigate).toHaveBeenLastCalledWith(view);
    }
    fireEvent.click(screen.getByText('بحث'));
    expect(search).toHaveBeenCalledTimes(1);
  });
});
