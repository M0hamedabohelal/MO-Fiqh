import { useEffect, useState } from 'react';
import type { CSSProperties, Dispatch, ReactNode, SetStateAction } from 'react';
import { FiArrowRight, FiBookmark, FiList } from 'react-icons/fi';
import { triggerHaptic } from '../../../utils/haptics';
import { toArabicNumerals } from '../../../utils/numerals';
import { safeGet, safeSet } from '../../../utils/safeStorage';

const FONT_HINT_KEY = 'fqh_reading_font_hint_seen';
const FONT_HINT_MS = 10_000;

const buttonStyle: CSSProperties = {
  backgroundColor: 'var(--badge-bg)',
  color: 'var(--primary-color)',
  border: '1px solid var(--border-color)',
  borderRadius: '10px',
  fontWeight: 600,
};

interface ReadingHeaderBarProps {
  onBackToIndex: () => void;
  fontSize: number;
  setFontSize: Dispatch<SetStateAction<number>>;
  isBookmarked: boolean;
  onToggleBookmark: () => void;
  onOpenTOC?: () => void;
  lessonTitle?: string;
  isScrolled?: boolean;
  /** نقاط مسائل الباب: في الصف الثاني، ويحل محلها عنوان المسألة بعد التمرير */
  children?: ReactNode;
}

export const ReadingHeaderBar = ({
  onBackToIndex,
  fontSize,
  setFontSize,
  isBookmarked,
  onToggleBookmark,
  onOpenTOC,
  lessonTitle,
  isScrolled,
  children,
}: ReadingHeaderBarProps) => {
  const [showFontHint, setShowFontHint] = useState(() => safeGet(FONT_HINT_KEY) !== 'true');
  useEffect(() => {
    if (!showFontHint) return undefined;
    safeSet(FONT_HINT_KEY, 'true');
    const timer = setTimeout(() => setShowFontHint(false), FONT_HINT_MS);
    return () => clearTimeout(timer);
  }, [showFontHint]);

  const handleBack = () => {
    triggerHaptic('light');
    onBackToIndex();
  };

  const handleToggleBookmark = () => {
    triggerHaptic(isBookmarked ? 'light' : 'success');
    onToggleBookmark();
  };

  const handleOpenTOC = () => {
    triggerHaptic('light');
    onOpenTOC?.();
  };

  const handleDecreaseFont = () => {
    triggerHaptic('selection');
    setFontSize((p) => Math.max(p - 2, 14));
  };

  const handleIncreaseFont = () => {
    triggerHaptic('selection');
    setFontSize((p) => Math.min(p + 2, 24));
  };

  return (
    <div
      className={`reading-header-toolbar ${isScrolled ? 'is-scrolled' : ''}`}
      role="region"
      aria-label="شريط أدوات القراءة"
    >
      <div className="d-flex justify-content-between align-items-center gap-1 gap-md-2 w-100">
        <button
          type="button"
          className="btn btn-sm d-flex align-items-center reading-back-btn px-2 px-lg-3"
          aria-label="العودة لفهرس المسائل"
          title="العودة لفهرس المسائل"
          onClick={handleBack}
          style={buttonStyle}
        >
          <FiArrowRight size={18} className="ms-md-2 flex-shrink-0" />
          <span className="d-none d-md-inline">العودة للمسائل</span>
        </button>

        <div className="reading-actions d-flex align-items-center gap-1 gap-md-2">
          {onOpenTOC && (
            <button
              type="button"
              className="btn btn-sm d-flex align-items-center px-2 px-lg-3 reading-toolbar-btn"
              style={buttonStyle}
              onClick={handleOpenTOC}
              title="شجرة الفقه — مسائل الكتاب"
              aria-label="شجرة الفقه"
            >
              <FiList size={17} className="flex-shrink-0" />
              <span className="ms-1 d-none d-lg-inline">شجرة الفقه</span>
            </button>
          )}

          <div
            className="d-flex align-items-center font-size-ctrl-box"
            role="group"
            aria-label="حجم خط القراءة"
            aria-describedby={showFontHint ? 'reading-font-hint' : undefined}
            style={buttonStyle}
          >
            <button
              type="button"
              className="btn btn-sm fw-bold px-1"
              style={{ color: 'var(--text-main)' }}
              onClick={handleDecreaseFont}
              disabled={fontSize <= 14}
              title="تصغير الخط"
              aria-label="تصغير الخط"
            >
              A−
            </button>
            <span
              className="small fw-bold text-center"
              style={{ minWidth: '20px' }}
              aria-hidden="true"
            >
              {toArabicNumerals(fontSize)}
            </span>
            <button
              type="button"
              className="btn btn-sm fw-bold px-1"
              style={{ color: 'var(--text-main)' }}
              onClick={handleIncreaseFont}
              disabled={fontSize >= 24}
              title="تكبير الخط"
              aria-label="تكبير الخط"
            >
              A+
            </button>
          </div>

          <button
            type="button"
            className={`bookmark-btn d-inline-flex align-items-center ${isBookmarked ? 'active' : ''}`}
            onClick={handleToggleBookmark}
            title="حفظ في المفضلة"
            aria-label={isBookmarked ? 'إزالة من المفضلة' : 'حفظ في المفضلة'}
            style={isBookmarked
              ? { ...buttonStyle, borderColor: 'rgba(212, 175, 55, 0.5)', backgroundColor: 'rgba(212, 175, 55, 0.12)', color: '#d4af37' }
              : { ...buttonStyle, color: 'var(--text-muted)' }}
          >
            <FiBookmark size={19} fill={isBookmarked ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>

      {showFontHint && (
        <div className="reading-font-hint" role="status">
          <p id="reading-font-hint">لتكبير الخط اضغط <bdi>A+</bdi> في أدوات القراءة أعلاه، ولتصغيره اضغط <bdi>A−</bdi>.</p>
          <button type="button" onClick={() => setShowFontHint(false)} aria-label="إخفاء تلميح حجم الخط">فهمت</button>
        </div>
      )}

      {/* الصف الثاني خلية واحدة: النقاط في أول المسألة، ثم عنوانها بعد التمرير. الارتفاع ثابت فلا يقفز النص */}
      <div className="reading-toolbar-row">
        <div style={{ visibility: isScrolled ? 'hidden' : 'visible' }}>{children}</div>
        {lessonTitle && (
          <div
            className={`reading-sticky-title-band d-flex align-items-center justify-content-center gap-2 ${isScrolled ? 'opacity-100' : 'opacity-0'}`}
            style={{ pointerEvents: isScrolled ? 'auto' : 'none' }}
            onClick={() => {
              if (isScrolled) window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            title={isScrolled ? `${lessonTitle} (اضغط للصعود للأعلى)` : undefined}
            aria-hidden={!isScrolled}
          >
            <span className="reading-sticky-title text-truncate text-center">{lessonTitle}</span>
          </div>
        )}
      </div>
    </div>
  );
};
