import { FiChevronLeft, FiChevronRight, FiBookOpen, FiCheckCircle, FiPrinter } from 'react-icons/fi';
import { triggerHaptic } from '../../../utils/haptics';
import { toArabicNumerals } from '../../../utils/numerals';

interface ReadingBottomNavProps {
  currentIndex: number;
  totalLessons: number;
  pageNumber?: string | number | null;
  canGoPrev: boolean;
  canGoNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  prevLessonTitle?: string;
  nextLessonTitle?: string;
  isRead: boolean;
  onToggleRead: () => void;
  onPrintChapter: () => void;
}

export const ReadingBottomNav = ({
  currentIndex,
  totalLessons,
  pageNumber,
  canGoPrev,
  canGoNext,
  onPrev,
  onNext,
  prevLessonTitle,
  nextLessonTitle,
  isRead,
  onToggleRead,
  onPrintChapter,
}: ReadingBottomNavProps) => {
  const hasPage = Boolean(String(pageNumber ?? '').trim());

  const handlePrev = () => {
    triggerHaptic('light');
    onPrev();
  };

  const handleNext = () => {
    triggerHaptic('light');
    onNext();
  };

  // يُعلّم المسألة ويكمل: القارئ عند نهايتها فلا يعود إلى أعلى الشاشة
  const handleDone = () => {
    triggerHaptic('success');
    onToggleRead();
    if (canGoNext) onNext();
  };

  const handleUndo = () => {
    triggerHaptic('light');
    onToggleRead();
  };

  return (
    <nav className="reading-bottom-nav" aria-label="التنقل للدرس السابق أو التالي">
      <div className="reading-bottom-nav-meta">
        <span className="reading-meta-pill">
          المسألة {toArabicNumerals(currentIndex + 1)} من {toArabicNumerals(totalLessons)}
        </span>
        {hasPage && (
          <span className="reading-meta-pill">
            <FiBookOpen size={14} aria-hidden="true" />
            <span>صفحة {toArabicNumerals(String(pageNumber ?? ''))}</span>
          </span>
        )}
      </div>
      <div className="d-flex gap-2 mb-2">
        {isRead ? (
          <button
            type="button"
            className="btn reading-done-btn is-read"
            onClick={handleUndo}
            aria-label="إلغاء التعليم كمقروءة"
            title="أتممت قراءة هذه المسألة (اضغط للإلغاء)"
          >
            <FiCheckCircle size={18} aria-hidden="true" /> أتممتها
          </button>
        ) : (
          <button type="button" className="btn reading-done-btn" onClick={handleDone}>
            <FiCheckCircle size={18} aria-hidden="true" /> {canGoNext ? 'أتممت، والتالية' : 'أتممت المسألة'}
          </button>
        )}
        <button
          type="button"
          className="btn nav-lesson-btn flex-shrink-0"
          onClick={onPrintChapter}
          aria-label="طباعة الباب كاملاً"
          title="طباعة الباب كاملاً"
        >
          <FiPrinter size={18} aria-hidden="true" /> طباعة
        </button>
      </div>
      <div className="reading-bottom-nav-buttons">
        <button
          type="button"
          className="btn nav-lesson-btn d-flex align-items-center gap-1 gap-sm-2"
          onClick={handlePrev}
          disabled={!canGoPrev}
          aria-label={prevLessonTitle ? `الانتقال إلى المسألة السابقة: ${prevLessonTitle}` : 'الانتقال إلى المسألة السابقة'}
          title={prevLessonTitle || 'المسألة السابقة'}
        >
          <FiChevronRight aria-hidden="true" size={18} className="flex-shrink-0" />
          <div className="d-flex flex-column text-end flex-grow-1 overflow-hidden" style={{ minWidth: 0 }}>
            <span className="nav-btn-label text-truncate">
              <span className="d-none d-sm-inline">المسألة </span>السابقة
            </span>
            {prevLessonTitle && (
              <span className="nav-lesson-preview text-truncate d-block w-100">
                {prevLessonTitle}
              </span>
            )}
          </div>
        </button>
        <button
          type="button"
          className="btn nav-lesson-btn d-flex align-items-center gap-1 gap-sm-2"
          onClick={handleNext}
          disabled={!canGoNext}
          aria-label={nextLessonTitle ? `الانتقال إلى المسألة التالية: ${nextLessonTitle}` : 'الانتقال إلى المسألة التالية'}
          title={nextLessonTitle || 'المسألة التالية'}
        >
          <div className="d-flex flex-column text-start flex-grow-1 overflow-hidden" style={{ minWidth: 0 }}>
            <span className="nav-btn-label text-truncate">
              <span className="d-none d-sm-inline">المسألة </span>التالية
            </span>
            {nextLessonTitle && (
              <span className="nav-lesson-preview text-truncate d-block w-100">
                {nextLessonTitle}
              </span>
            )}
          </div>
          <FiChevronLeft aria-hidden="true" size={18} className="flex-shrink-0" />
        </button>
      </div>
    </nav>
  );
};

