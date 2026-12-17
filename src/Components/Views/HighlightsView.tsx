import { useRef, useState } from 'react';
import {
  FiEdit3,
  FiBook,
  FiChevronLeft,
  FiPrinter,
  FiSearch,
  FiDownload,
  FiUpload,
  FiCopy,
  FiRefreshCw,
  FiBookmark,
  FiFilter,
} from 'react-icons/fi';
import EmptyState from '../UI/EmptyState';
import { exportNotesPrint } from '../../utils/printExport';
import { useApp } from '../Layout/AppContext';
import { triggerHaptic } from '../../utils/haptics';
import { HIGHLIGHT_COLORS } from '../../features/highlights';
import { useHighlightFilters } from './Highlights/useHighlightFilters';
import { useLibraryActions } from './Highlights/useLibraryActions';
import { HighlightCard } from './Highlights/HighlightCard';

// شاشة الفوائد المقتبسة بنمط بطاقات الاقتباس الأندلسية الملهمة (Masonry) وتصنيف الألوان
const HighlightsView = () => {
  const {
    bookmarks,
    readLessons,
    highlights,
    notes,
    stopMarks,
    lessons,
    deleteHighlight: onDeleteHighlight,
    updateHighlightColor: onUpdateHighlightColor,
    openLessonById: onOpenLessonById,
    restoreLibrary,
    setCurrentView,
  } = useApp();

  const [query, setQuery] = useState('');
  const [selectedBook, setSelectedBook] = useState('all');
  const [selectedColor, setSelectedColor] = useState('all');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const { q, availableBooks, colorCounts, filteredHighlights, filteredNotes, hasAnySavedContent } =
    useHighlightFilters({ highlights, notes, lessons, query, selectedBook, selectedColor });

  const {
    notice,
    copiedId,
    handleBackup,
    handleCopyAll,
    handleCopySingle,
    handleRestoreFile,
  } = useLibraryActions({
    bookmarks,
    highlights,
    notes,
    readLessons,
    stopMarks,
    lessons,
    restoreLibrary,
    fileRef,
  });

  return (
    <div className="mt-3 mt-md-4 mb-5">
      {/* تبويبات التبديل السلس بين الفوائد والمفضلة */}
      <div className="d-flex gap-2 mb-3 p-1 rounded-3" style={{ background: 'var(--badge-bg)', width: 'fit-content' }}>
        <button
          type="button"
          className="btn btn-sm px-3 py-1 rounded-2 shadow-sm fw-bold border-0"
          style={{ backgroundColor: 'var(--primary-color)', color: 'var(--text-on-primary)' }}
        >
          <FiEdit3 className="ms-1" /> الفوائد والزوائد ({highlights.length})
        </button>
        <button
          type="button"
          className="btn btn-sm px-3 py-1 rounded-2 text-muted fw-bold border-0"
          onClick={() => {
            triggerHaptic('selection');
            setCurrentView('bookmarks');
          }}
        >
          <FiBookmark className="ms-1" /> المسائل المفضلة ({bookmarks.length})
        </button>
      </div>

      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-4">
        <h3 className="mb-0 fw-bold" style={{ color: 'var(--primary-color)' }}>
          <FiEdit3 className="ms-2" /> الفوائد المقتبسة
        </h3>
        <div className="d-flex gap-2 flex-wrap">
          <button
            type="button"
            className="btn btn-sm d-flex align-items-center shadow-sm"
            style={{
              backgroundColor: 'var(--primary-color)',
              color: 'var(--text-on-primary)',
              border: 'none',
              borderRadius: '10px',
              fontWeight: 'bold',
            }}
            onClick={() => setCurrentView('review')}
            title="مراجعة الفوائد والمسائل بأسلوب البطاقات"
          >
            <FiRefreshCw className="ms-1" size={14} /> وضع المراجعة
          </button>
          {hasAnySavedContent && (
            <button
              className="btn btn-sm d-flex align-items-center shadow-sm"
              style={{
                backgroundColor: 'var(--badge-bg)',
                color: 'var(--text-main)',
                border: '1px solid var(--border-color)',
                borderRadius: '10px',
                fontWeight: 'bold',
              }}
              onClick={() => exportNotesPrint({ highlights, notes, lessons })}
              title="طباعة أو حفظ PDF"
            >
              <FiPrinter className="ms-2" size={18} /> تصدير PDF
            </button>
          )}
          {hasAnySavedContent && (
            <button
              className="btn btn-sm d-flex align-items-center shadow-sm"
              style={{ backgroundColor: 'var(--badge-bg)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: '10px', fontWeight: 'bold' }}
              onClick={handleBackup}
              title="تنزيل نسخة احتياطية JSON"
            >
              <FiDownload className="ms-1" size={16} /> نسخة احتياطية
            </button>
          )}
          {hasAnySavedContent && (
            <button
              className="btn btn-sm d-flex align-items-center shadow-sm"
              style={{ backgroundColor: 'var(--badge-bg)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: '10px', fontWeight: 'bold' }}
              onClick={handleCopyAll}
              title="نسخ المكتبة كنص"
            >
              <FiCopy className="ms-1" size={16} /> نسخ الكل
            </button>
          )}
          <button
            className="btn btn-sm d-flex align-items-center shadow-sm"
            style={{ backgroundColor: 'var(--badge-bg)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: '10px', fontWeight: 'bold' }}
            onClick={() => fileRef.current?.click()}
            title="استعادة نسخة احتياطية"
          >
            <FiUpload className="ms-1" size={16} /> استعادة
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="d-none" onChange={(e) => handleRestoreFile(e.target.files?.[0])} />
        </div>
      </div>

      {notice && (
        <div className="alert alert-info py-2 small" role="status">{notice}</div>
      )}

      {/* بحث وتصنيف داخل الفوائد */}
      {hasAnySavedContent && (
        <div className="mb-4">
          <div className="position-relative mb-3">
            <FiSearch className="position-absolute top-50 translate-middle-y" size={16} style={{ right: '12px', color: 'var(--text-muted)' }} />
            <input
              type="text"
              className="form-control"
              placeholder="ابحث في فوائدك وملاحظاتك..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ paddingRight: '36px', borderRadius: '10px' }}
              aria-label="البحث في الفوائد والملاحظات"
            />
          </div>

          {/* فلاتر التصنيف: بالكتب وبالألوان */}
          {highlights.length > 0 && (
            <div className="d-flex flex-column gap-2 p-2 rounded-3" style={{ background: 'var(--badge-bg)', border: '1px solid var(--border-color)' }}>
              {/* تصنيف الكتب */}
              {availableBooks.length > 1 && (
                <div className="d-flex align-items-center gap-1 overflow-x-auto pb-1" role="group" aria-label="تصفية حسب الكتاب">
                  <span className="small text-muted fw-bold ms-2 d-flex align-items-center" style={{ whiteSpace: 'nowrap' }}>
                    <FiBook className="ms-1" size={13} /> الكتاب:
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm py-0 px-2"
                    style={{
                      borderRadius: '20px',
                      fontSize: '0.8rem',
                      fontWeight: selectedBook === 'all' ? 700 : 500,
                      backgroundColor: selectedBook === 'all' ? 'var(--primary-color)' : 'transparent',
                      color: selectedBook === 'all' ? 'var(--text-on-primary)' : 'var(--text-main)',
                      whiteSpace: 'nowrap',
                    }}
                    onClick={() => setSelectedBook('all')}
                  >
                    الكل ({highlights.length})
                  </button>
                  {availableBooks.map((b) => (
                    <button
                      key={b.name}
                      type="button"
                      className="btn btn-sm py-0 px-2"
                      style={{
                        borderRadius: '20px',
                        fontSize: '0.8rem',
                        fontWeight: selectedBook === b.name ? 700 : 500,
                        backgroundColor: selectedBook === b.name ? 'var(--primary-color)' : 'transparent',
                        color: selectedBook === b.name ? 'var(--text-on-primary)' : 'var(--text-main)',
                        whiteSpace: 'nowrap',
                      }}
                      onClick={() => setSelectedBook(b.name)}
                    >
                      {b.name} ({b.count})
                    </button>
                  ))}
                </div>
              )}

              {/* تصنيف الألوان */}
              <div className="d-flex align-items-center gap-1 overflow-x-auto pb-1" role="group" aria-label="تصفية حسب اللون">
                <span className="small text-muted fw-bold ms-2 d-flex align-items-center" style={{ whiteSpace: 'nowrap' }}>
                  <FiFilter className="ms-1" size={13} /> التصنيف:
                </span>
                <button
                  type="button"
                  className="btn btn-sm py-0 px-2"
                  style={{
                    borderRadius: '20px',
                    fontSize: '0.8rem',
                    fontWeight: selectedColor === 'all' ? 700 : 500,
                    backgroundColor: selectedColor === 'all' ? 'var(--primary-color)' : 'transparent',
                    color: selectedColor === 'all' ? 'var(--text-on-primary)' : 'var(--text-main)',
                    whiteSpace: 'nowrap',
                  }}
                  onClick={() => setSelectedColor('all')}
                >
                  كل الألوان ({highlights.length})
                </button>
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    className="btn btn-sm py-0 px-2 d-inline-flex align-items-center gap-1"
                    style={{
                      borderRadius: '20px',
                      fontSize: '0.8rem',
                      fontWeight: selectedColor === c.key ? 700 : 500,
                      backgroundColor: selectedColor === c.key ? 'var(--primary-color)' : 'transparent',
                      color: selectedColor === c.key ? 'var(--text-on-primary)' : 'var(--text-main)',
                      whiteSpace: 'nowrap',
                    }}
                    onClick={() => setSelectedColor(c.key)}
                  >
                    <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: c.dot }} />
                    {c.label.split(' ')[0]} ({colorCounts[c.key] || 0})
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {highlights.length === 0 ? (
        <EmptyState
          icon={FiEdit3}
          title="لا توجد فوائد مقتبسة بعد"
          message="حدد أي نص في المسائل واضغط على زر الحفظ لإضافته هنا."
          hint="✨ جمّع أهم الفوائد العلمية في مكان واحد"
        />
      ) : filteredHighlights.length === 0 && filteredNotes.length === 0 ? (
        <EmptyState
          icon={FiSearch}
          title="لا نتائج مطابقة"
          message={`لا توجد فوائد أو ملاحظات تطابق معايير التصفية الحالية.`}
          hint="جرّب تعديل خيارات التصفية أو امسح البحث"
        >
          <button
            className="btn btn-outline-secondary btn-sm mt-1"
            onClick={() => {
              setQuery('');
              setSelectedBook('all');
              setSelectedColor('all');
            }}
          >
            إعادة تعيين الفلاتر
          </button>
        </EmptyState>
      ) : (
        <>
          {/* عرض الفوائد المقتبسة بنمط البطاقات العريضة (أفقي) */}
          <div className="highlights-list d-flex flex-column gap-3">
            {filteredHighlights.slice().reverse().map((highlight) => {
              const sourceLesson = lessons.find((l) => String(l.id) === String(highlight.lessonId));
              return (
                <HighlightCard
                  key={highlight.id}
                  highlight={highlight}
                  sourceLesson={sourceLesson}
                  copiedId={copiedId}
                  onCopy={handleCopySingle}
                  onDelete={onDeleteHighlight}
                  onUpdateColor={onUpdateHighlightColor}
                  onOpenLessonById={onOpenLessonById}
                />
              );
            })}
          </div>

          {/* نتائج الملاحظات المطابقة للبحث */}
          {q && filteredNotes.map(([lessonId, text]) => {
            const lesson = lessons.find((l) => String(l.id) === String(lessonId));
            return (
              <div key={`note-${lessonId}`} className="custom-card p-3 p-md-4 shadow-sm mb-3" style={{ borderRight: '4px solid var(--accent-color)', borderRadius: '12px' }}>
                <p className="mb-2" style={{ lineHeight: '1.9' }}>{text}</p>
                <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
                  <small className="text-muted">📝 {lesson ? `${lesson.bookName} — ${lesson.title}` : `مسألة ${lessonId}`}</small>
                  <button
                    className="btn btn-sm btn-light text-primary d-flex align-items-center"
                    style={{ fontWeight: 'bold', flexShrink: 0 }}
                    onClick={() => onOpenLessonById(lessonId)}
                  >
                    الذهاب للمسألة <FiChevronLeft className="me-1" />
                  </button>
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
};

export default HighlightsView;
