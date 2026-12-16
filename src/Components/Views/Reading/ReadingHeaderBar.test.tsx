// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ReadingHeaderBar } from './ReadingHeaderBar';

describe('ReadingHeaderBar Component', () => {
  const defaultProps = {
    onBackToIndex: vi.fn(),
    isRead: false,
    onToggleRead: vi.fn(),
    onPrintChapter: vi.fn(),
    fontSize: 18,
    setFontSize: vi.fn(),
    isBookmarked: false,
    onToggleBookmark: vi.fn(),
    lessonTitle: 'المسألة الأولى: الماء الطهور',
    isScrolled: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.scrollTo = vi.fn();
  });

  afterEach(() => {
    cleanup();
  });

  it('يعرض شريط الأدوات دون إبراز عنوان المسألة المثبت قبل التمرير', () => {
    render(<ReadingHeaderBar {...defaultProps} isScrolled={false} />);

    expect(screen.getByLabelText('العودة لفهرس المسائل')).toBeTruthy();
    const title = screen.getByText('المسألة الأولى: الماء الطهور');
    const band = title.closest('.reading-sticky-title-band');
    expect(band?.className).toContain('opacity-0');
    expect(band?.getAttribute('aria-hidden')).toBe('true');
  });

  it('يُبرز عنوان المسألة المثبت في شريط مخصص عند التمرير (isScrolled = true)', () => {
    render(<ReadingHeaderBar {...defaultProps} isScrolled={true} />);

    const title = screen.getByText('المسألة الأولى: الماء الطهور');
    expect(title).toBeTruthy();
    expect(title.classList.contains('reading-sticky-title')).toBe(true);

    const band = title.closest('.reading-sticky-title-band');
    expect(band?.className).toContain('opacity-100');
    expect(band?.getAttribute('aria-hidden')).toBe('false');
  });

  it('الضغط على عنوان المسألة المثبت يصعد بالصفحة لأعلى بنعومة', () => {
    render(<ReadingHeaderBar {...defaultProps} isScrolled={true} />);

    const title = screen.getByText('المسألة الأولى: الماء الطهور');
    expect(title).toBeTruthy();

    fireEvent.click(title);
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('أزرار التفاعل (الرجوع، التكبير/التصغير، المفضلة، الإتمام) تعمل كما هو متوقع', () => {
    const onBack = vi.fn();
    const onToggleBookmark = vi.fn();
    const onToggleRead = vi.fn();

    render(
      <ReadingHeaderBar
        {...defaultProps}
        onBackToIndex={onBack}
        onToggleBookmark={onToggleBookmark}
        onToggleRead={onToggleRead}
      />
    );

    fireEvent.click(screen.getByLabelText('العودة لفهرس المسائل'));
    expect(onBack).toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('حفظ في المفضلة'));
    expect(onToggleBookmark).toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('تعليم المسألة كمقروءة'));
    expect(onToggleRead).toHaveBeenCalled();
  });

  it('يُظهر حالة إتمام المسألة بوضوح عند تفعيل isRead = true', () => {
    const onToggleRead = vi.fn();
    render(<ReadingHeaderBar {...defaultProps} isRead={true} onToggleRead={onToggleRead} />);

    const readBtn = screen.getByLabelText('إلغاء التعليم كمقروءة');
    expect(readBtn).toBeTruthy();
    expect(readBtn.classList.contains('is-read')).toBe(true);
    expect(readBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('أتممتها')).toBeTruthy();

    fireEvent.click(readBtn);
    expect(onToggleRead).toHaveBeenCalled();
  });

  it('shows the font hint once and persists dismissal across mounts', () => {
    const { unmount } = render(<ReadingHeaderBar {...defaultProps} />);
    expect(screen.getByRole('group', { name: 'حجم خط القراءة' }).getAttribute('aria-describedby')).toBe('reading-font-hint');
    expect(localStorage.getItem('fqh_reading_font_hint_seen')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'إخفاء تلميح حجم الخط' }));
    expect(screen.queryByText('فهمت')).toBeNull();
    unmount();
    render(<ReadingHeaderBar {...defaultProps} />);
    expect(screen.queryByText('فهمت')).toBeNull();
  });

  it('does not repeat the hint after navigating away without dismissing', () => {
    const { unmount } = render(<ReadingHeaderBar {...defaultProps} />);
    expect(screen.getByText('فهمت')).toBeTruthy();
    unmount();
    render(<ReadingHeaderBar {...defaultProps} />);
    expect(screen.queryByText('فهمت')).toBeNull();
    expect(screen.getByText('١٨')).toBeTruthy();
  });

  it('التحكم في حجم الخط (A+ و A-) يستدعي setFontSize مع احترام الحدود', () => {
    const setFontSize = vi.fn();
    const { rerender } = render(<ReadingHeaderBar {...defaultProps} fontSize={16} setFontSize={setFontSize} />);

    fireEvent.click(screen.getByLabelText('تكبير الخط'));
    expect(setFontSize).toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('تصغير الخط'));
    expect(setFontSize).toHaveBeenCalled();

    // فحص التعطيل عند الحد الأدنى
    rerender(<ReadingHeaderBar {...defaultProps} fontSize={14} setFontSize={setFontSize} />);
    expect((screen.getByLabelText('تصغير الخط') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('تكبير الخط') as HTMLButtonElement).disabled).toBe(false);

    // فحص التعطيل عند الحد الأقصى
    rerender(<ReadingHeaderBar {...defaultProps} fontSize={24} setFontSize={setFontSize} />);
    expect((screen.getByLabelText('تكبير الخط') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('تصغير الخط') as HTMLButtonElement).disabled).toBe(false);
  });
});
