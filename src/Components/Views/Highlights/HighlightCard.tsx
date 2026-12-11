import { FiBook, FiChevronLeft, FiCopy, FiCheck, FiTrash2 } from 'react-icons/fi';
import ShareButton from '../../UI/ShareButton';
import type { HighlightItem, Lesson } from '../../../types';
import { HIGHLIGHT_COLORS } from '../../../features/highlights';

interface HighlightCardProps {
  highlight: HighlightItem;
  sourceLesson: Lesson | undefined;
  copiedId: string | number | null;
  onCopy: (id: string | number, text: string) => void;
  onDelete: (id: string | number) => void;
  onUpdateColor?: (id: string | number, color: string) => void;
  onOpenLessonById: (lessonId: string | number) => void;
}

/** بطاقة فائدة مقتبسة — استُخرجت من شاشة الفوائد مع الحفاظ على كل الخصائص والسمات كما هي. */
export const HighlightCard = ({
  highlight,
  sourceLesson,
  copiedId,
  onCopy,
  onDelete,
  onUpdateColor,
  onOpenLessonById,
}: HighlightCardProps) => {
  const highlightBookName = highlight.bookName || sourceLesson?.bookName || 'كتاب غير محدد';
  const highlightChapterName = highlight.chapterName || sourceLesson?.chapterName || 'باب غير محدد';
  const highlightTitle = highlight.title || sourceLesson?.title || 'مسألة غير محددة';
  const colorClass = highlight.color ? `highlight-card-${highlight.color}` : '';

  return (
    <div
      className={`custom-card p-3 p-md-4 shadow-sm highlight-card highlight-masonry-card cv-auto-card ${colorClass}`}
    >
      {/* علامة اقتباس أندلسية خلفية */}
      <span className="highlight-quote-mark" aria-hidden="true">❝</span>

      {/* شريط التحكم العلوي: تصنيف اللون + زر الحذف */}
      <div className="d-flex align-items-center justify-content-between gap-2 mb-3 position-relative" style={{ zIndex: 2 }}>
        <div className="highlight-color-picker" title="اختر تصنيف ولون الفائدة">
          {HIGHLIGHT_COLORS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`highlight-color-dot ${highlight.color === opt.key ? 'active' : ''}`}
              style={{ backgroundColor: opt.dot }}
              onClick={() => {
                if (onUpdateColor) {
                  onUpdateColor(highlight.id, highlight.color === opt.key ? '' : opt.key);
                }
              }}
              title={opt.label}
              aria-label={opt.label}
            />
          ))}
        </div>

        <button
          className="btn btn-outline-danger btn-sm rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
          style={{ width: '32px', height: '32px', minWidth: '32px' }}
          onClick={() => onDelete(highlight.id)}
          title="حذف الفائدة"
          aria-label="حذف الفائدة المقتبسة"
        >
          <FiTrash2 size={14} />
        </button>
      </div>

      {/* نص الفائدة المقتبسة */}
      <p className="highlight-text-content mb-3">
        "{highlight.text}"
      </p>

      {/* صف المشاركة السريعة والنسخ المباشر */}
      <div className="d-flex align-items-center gap-2 mb-3 position-relative flex-wrap" style={{ zIndex: 2 }}>
        <button
          type="button"
          className="btn btn-sm d-inline-flex align-items-center gap-1 shadow-xs"
          style={{
            backgroundColor: 'var(--badge-bg)',
            color: copiedId === highlight.id ? 'var(--primary-color)' : 'var(--text-main)',
            border: '1px solid var(--border-color)',
            borderRadius: '20px',
            fontWeight: 600,
            fontSize: '0.8rem',
            padding: '4px 12px',
            minHeight: '30px',
          }}
          onClick={() => onCopy(highlight.id, highlight.text)}
          title="نسخ نص الفائدة"
        >
          {copiedId === highlight.id ? <FiCheck size={14} /> : <FiCopy size={13} />}
          <span>{copiedId === highlight.id ? 'تم النسخ' : 'نسخ'}</span>
        </button>

        <ShareButton
          title="فائدة مقتبسة"
          text={highlight.text}
          sheikhComment=""
          isSmall
          lessonId={highlight.lessonId}
        />
      </div>

      <hr style={{ opacity: 0.1, margin: '10px 0' }} />

      {/* معلومات المسألة وزر الانتقال */}
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 position-relative" style={{ zIndex: 2 }}>
        <span className="badge badge-custom text-muted d-flex flex-column align-items-start py-2 px-3" style={{ maxWidth: '75%' }}>
          <span className="text-truncate w-100 fw-bold"><FiBook className="ms-1" /> {highlightTitle}</span>
          <small className="mt-1 text-truncate w-100" style={{ opacity: 0.85 }}>
            {highlightBookName} &gt; {highlightChapterName}
          </small>
        </span>
        <button
          className="btn btn-sm btn-light text-primary d-flex align-items-center"
          style={{ fontWeight: 'bold', flexShrink: 0, borderRadius: '8px' }}
          onClick={() => onOpenLessonById(highlight.lessonId)}
        >
          الذهاب للمسألة <FiChevronLeft className="me-1" />
        </button>
      </div>
    </div>
  );
};
