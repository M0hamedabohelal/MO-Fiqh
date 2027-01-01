// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import BooksView from './BooksView';
import type { BookStats, Lesson } from '../../types';
import { stopMarkBookKey } from '../../features/stopMarks/model';

const mockOpenBookChapters = vi.fn();
const mockOpenLessonById = vi.fn();

const sampleBooks: BookStats[] = [
  {
    bookName: 'كتاب الطهارة',
    chaptersCount: 10,
    issuesCount: 53,
    readCount: 53,
    progressPercent: 100,
  },
  {
    bookName: 'كتاب الصلاة',
    chaptersCount: 5,
    issuesCount: 32,
    readCount: 10,
    progressPercent: 31,
  },
];

const sampleLessons: Lesson[] = [
  {
    id: 1,
    title: 'المسألة الأولى: أحكام المياه',
    bookName: 'كتاب الطهارة',
    chapterName: 'باب المياه',
    mainText: 'نص المسألة',
  },
  {
    id: 101,
    title: 'المسألة الأولى: شروط وجوب الصلاة',
    bookName: 'كتاب الصلاة',
    chapterName: 'باب الصلاة',
    mainText: 'نص الصلاة',
  },
];

let mockStopMarks: Record<string, { bookName: string; lessonId: string | null; updatedAt: number; deviceId: string }> = {};

const upcomingBook: BookStats = { bookName: 'كتاب الزكاة', chaptersCount: 0, issuesCount: 0, readCount: 0, progressPercent: 0 };
let mockBooks: BookStats[] = sampleBooks;
let mockContentReady = true;

vi.mock('../Layout/AppContext', () => ({
  useApp: () => ({
    booksWithStats: mockBooks,
    lessons: sampleLessons,
    stopMarks: mockStopMarks,
    openBookChapters: mockOpenBookChapters,
    openLessonById: mockOpenLessonById,
    contentReady: mockContentReady,
  }),
}));

vi.mock('../UI/GuestAccountCard', () => ({
  default: () => <div data-testid="guest-account-card">Guest Card</div>,
}));

describe('BooksView Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStopMarks = {};
    mockBooks = sampleBooks;
    mockContentReady = true;
  });

  afterEach(() => {
    cleanup();
  });

  it('يعرض بطاقات الكتب وإحصائياتها بنجاح', () => {
    render(<BooksView />);

    expect(screen.getByText(/فهرس الكتب/)).toBeTruthy();
    expect(screen.getAllByText('كتاب الطهارة').length).toBeGreaterThan(0);
    expect(screen.getAllByText('كتاب الصلاة').length).toBeGreaterThan(0);
    expect(screen.getByText('53 مسألة')).toBeTruthy();
    expect(screen.getByText('32 مسألة')).toBeTruthy();
  });

  it('النقر على بطاقة الكتاب يستدعي openBookChapters', () => {
    render(<BooksView />);

    const buttons = screen.getAllByRole('button');
    const taharahBtn = buttons.find((btn) => btn.textContent?.includes('كتاب الطهارة'));
    expect(taharahBtn).toBeDefined();

    if (taharahBtn) {
      fireEvent.click(taharahBtn);
      expect(mockOpenBookChapters).toHaveBeenCalledWith('كتاب الطهارة');
    }
  });

  it('يعرض شارة الإتمام إذا كان الكتاب مكتملاً بالكامل', () => {
    render(<BooksView />);

    expect(screen.getByTitle('كتاب مُتمم')).toBeTruthy();
  });

  it('يعرض زر متابعة القراءة عند وجود علامة وقف ويستدعي openLessonById', () => {
    const key = stopMarkBookKey('كتاب الصلاة');
    mockStopMarks = {
      [key]: {
        bookName: 'كتاب الصلاة',
        lessonId: '101',
        updatedAt: Date.now(),
        deviceId: 'device-test',
      },
    };

    render(<BooksView />);

    const continueBtn = screen.getByTitle('المسألة الأولى: شروط وجوب الصلاة');
    expect(continueBtn).toBeTruthy();

    fireEvent.click(continueBtn);
    expect(mockOpenLessonById).toHaveBeenCalledWith('101');
  });

  describe('الكتب القادمة', () => {
    it('الكتاب بلا مسائل يظهر في قسم «قريبًا» منفصلًا لا بين الكتب المتاحة', () => {
      mockBooks = [upcomingBook, ...sampleBooks];
      render(<BooksView />);

      const upcoming = screen.getByRole('region', { name: /كتب قادمة/ });
      expect(within(upcoming).getByText('كتاب الزكاة')).toBeTruthy();
      expect(within(upcoming).queryByText('كتاب الطهارة')).toBeNull();
      // خارج القسم لا أثر للكتاب القادم
      expect(screen.getAllByText('كتاب الزكاة')).toHaveLength(1);
      expect(document.querySelectorAll('.book-item-btn')).toHaveLength(2);
    });

    it('لا قسم «قريبًا» إذا كانت كل الكتب متاحة', () => {
      render(<BooksView />);
      expect(screen.queryByRole('region', { name: /كتب قادمة/ })).toBeNull();
    });

    it('قبل اكتمال المحتوى لا يُحكم على كتاب بأنه قادم', () => {
      mockBooks = [...sampleBooks, upcomingBook];
      mockContentReady = false;
      render(<BooksView />);
      expect(screen.queryByRole('region', { name: /كتب قادمة/ })).toBeNull();
      expect(document.querySelectorAll('.book-item-btn')).toHaveLength(3);
      expect(screen.getByText('جارٍ التحميل…')).toBeTruthy();
    });
  });

  describe('ابدأ من هنا', () => {
    const untouched = sampleBooks.map((b) => ({ ...b, readCount: 0, progressPercent: 0 }));

    it('يظهر لمن لم يقرأ شيئًا ويفتح أول مسألة', () => {
      mockBooks = untouched;
      render(<BooksView />);
      fireEvent.click(screen.getByRole('button', { name: /ابدأ من هنا/ }));
      expect(mockOpenLessonById).toHaveBeenCalledWith(1);
    });

    it('يختفي بعد قراءة أي مسألة', () => {
      render(<BooksView />);
      expect(screen.queryByRole('button', { name: /ابدأ من هنا/ })).toBeNull();
    });

    it('يختفي عند وجود علامة وقف', () => {
      mockBooks = untouched;
      mockStopMarks = {
        [stopMarkBookKey('كتاب الصلاة')]: { bookName: 'كتاب الصلاة', lessonId: '101', updatedAt: 1, deviceId: 'd' },
      };
      render(<BooksView />);
      expect(screen.queryByRole('button', { name: /ابدأ من هنا/ })).toBeNull();
    });
  });

  describe('الحافة المذهّبة', () => {
    const edges = () => [...document.querySelectorAll<HTMLElement>('[data-gilded]')].map((el) => el.dataset.gilded);

    it('يتبع الذهب نسبة القراءة، ولا يضيف نصًا أو عنصرًا لقارئ الشاشة', () => {
      mockBooks = [...sampleBooks, { ...sampleBooks[1], bookName: 'كتاب الصيام', readCount: 0, progressPercent: 0 }];
      render(<BooksView />);
      expect(edges()).toEqual(['100', '31', '0']);
      for (const el of document.querySelectorAll('[data-gilded]')) {
        expect(el.getAttribute('aria-hidden')).toBe('true');
        expect(el.textContent).toBe('');
      }
    });

    it('مسألة واحدة من كتاب كبير تترك أثرًا مرئيًا', () => {
      mockBooks = [{ ...sampleBooks[0], readCount: 1, progressPercent: 1 }];
      render(<BooksView />);
      expect(edges()).toEqual(['4']);
    });
  });
});
