import { memo } from 'react';
import { FiBook, FiCheckCircle, FiFlag } from 'react-icons/fi';
import { motion } from 'framer-motion';
import { useApp } from '../Layout/AppContext';
import GuestAccountCard from '../UI/GuestAccountCard';
import { getStopMarkForBook } from '../../features/stopMarks/model';
import { triggerHaptic } from '../../utils/haptics';

/**
 * حافة أوراق الكتاب: ورق يكتسي ذهبًا من أسفل إلى أعلى بقدر ما قُرئ.
 * زينة ثابتة بلا حركة؛ النسبة نفسها مكتوبة على الغلاف لقارئ الشاشة.
 */
const GildedEdge = ({ percent }: { percent: number }) => {
  // أول مسألة في كتاب كبير تترك أثرًا مرئيًا
  const gilded = percent > 0 ? Math.max(percent, 4) : 0;
  return (
    <span
      aria-hidden="true"
      data-gilded={gilded}
      style={{
        position: 'absolute',
        insetBlock: 0,
        left: 0,
        width: '7px',
        background: `repeating-linear-gradient(to right, rgba(0,0,0,0.28) 0 1px, transparent 1px 2px), linear-gradient(to top, #e6c875 ${gilded}%, #8f8a7a ${gilded}%)`,
      }}
    />
  );
};

// شاشة فهرس الكتب — كل كتاب بغلاف بصري + إحصاءات التقدم
const BooksView = memo(() => {
  const { booksWithStats, lessons, stopMarks, openBookChapters: onOpenBook, openLessonById, contentReady } = useApp();
  // كتاب بلا مسائل = قادم، لكن لا نحكم بذلك قبل اكتمال وصول المحتوى
  const upcoming = contentReady ? booksWithStats.filter((b) => b.issuesCount === 0) : [];
  const books = booksWithStats.filter((b) => !upcoming.includes(b));
  const firstLesson = lessons[0];
  const isNewLearner = Object.keys(stopMarks).length === 0 && booksWithStats.every((b) => b.readCount === 0);
  return (
  <div className="mt-4">
    {isNewLearner && firstLesson && (
      <button
        type="button"
        className="btn custom-card w-100 p-3 mb-4 d-flex align-items-center gap-3 text-start"
        onClick={() => {
          triggerHaptic('light');
          openLessonById(firstLesson.id);
        }}
      >
        <FiFlag size={24} className="flex-shrink-0" style={{ color: 'var(--accent-color)' }} />
        <span>
          <span className="d-block fw-bold" style={{ color: 'var(--primary-color)' }}>جديد هنا؟ ابدأ من هنا</span>
          <small className="text-muted">{firstLesson.title}</small>
        </span>
      </button>
    )}
    <GuestAccountCard />
    <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-4">
      <h3 className="mb-0 fw-bold" style={{ color: 'var(--primary-color)' }}><FiBook className="ms-2" /> فهرس الكتب</h3>
    </div>
    <div className="row px-1">
      {books.map(({ bookName, issuesCount, readCount, progressPercent }) => {
        const stopMark = getStopMarkForBook(stopMarks, bookName, lessons);
        const stopLesson = stopMark?.lessonId
          ? lessons.find((lesson) => String(lesson.id) === stopMark.lessonId)
          : undefined;
        return (
        <div className="col-6 col-md-4 mb-4 px-2" key={bookName}>
          <button
            className="btn w-100 p-0 book-item-btn shadow-sm"
            onClick={() => {
              triggerHaptic('light');
              onOpenBook(bookName);
            }}
          >            <div className="book-cover-graphic">
              {issuesCount > 0 && <GildedEdge percent={progressPercent} />}
              {/* Ribbon at top right */}
              <div className="book-ribbon">
                <FiBook size={14} />
              </div>

              {/* مؤشر الإنجاز الدائري في الزاوية العلوية اليسرى */}
              {issuesCount > 0 && (
                <div
                  className="book-progress-badge"
                  title={`أتممت ${readCount} من ${issuesCount} مسألة (${progressPercent}%)`}
                >
                  {readCount === issuesCount ? (
                    <span className="book-seal-gold" title="كتاب مُتمم">
                      <FiCheckCircle size={14} />
                      <span>مُتمَم</span>
                    </span>
                  ) : (
                    <div className="book-circular-progress">
                      <svg width="40" height="40" viewBox="0 0 40 40">
                        <circle cx="20" cy="20" r="15" className="circle-bg" />
                        <motion.circle
                          cx="20"
                          cy="20"
                          r="15"
                          className="circle-fill"
                          strokeDasharray={94.25}
                          initial={{ strokeDashoffset: 94.25 }}
                          animate={{ strokeDashoffset: 94.25 - (94.25 * progressPercent) / 100 }}
                          transition={{ duration: 0.9, ease: 'easeOut' }}
                          transform="rotate(-90 20 20)"
                        />
                      </svg>
                      <span className="progress-text">{progressPercent}%</span>
                    </div>
                  )}
                </div>
              )}

              {/* Inner Arch Frame */}
              <div className="book-arch-frame">
                <div className="book-arch-inner">
                  <h4 className="book-top-title">الفقه الميسر</h4>
                  <div className="book-main-title">{bookName}</div>
                </div>
              </div>

              {/* معلومات الكتاب كطبقة فوق الغلاف — الغلاف يملأ البطاقة كاملة */}
              <div className="book-cover-overlay">
                <div className="book-meta-text" title={bookName}>
                  <span className="book-meta-text-title">{bookName}</span>
                  <span className="book-cover-count">
                    {issuesCount > 0 ? `${issuesCount} مسألة` : 'جارٍ التحميل…'}
                  </span>
                </div>
                {issuesCount > 0 && (
                  <div className="bk-progress mt-2">
                    <span className="progress-track book-cover-track">
                      <motion.span
                        className="progress-fill"
                        initial={{ width: 0 }}
                        animate={{ width: `${progressPercent}%` }}
                        transition={{ duration: 0.8, ease: 'easeOut' }}
                      />
                    </span>
                  </div>
                )}
              </div>
            </div>
          </button>
          {stopMark && stopLesson && (
            <button
              type="button"
              className="btn btn-sm w-100 mt-2 d-flex align-items-center justify-content-center gap-1 shadow-sm"
              style={{ backgroundColor: 'var(--badge-bg)', color: 'var(--primary-color)', border: '1px solid var(--border-color)', borderRadius: '10px', fontWeight: 'bold', fontSize: '0.8rem' }}
              onClick={() => {
                triggerHaptic('light');
                openLessonById(stopMark.lessonId!);
              }}
              title={stopLesson.title}
            >
              <FiFlag size={14} /> أكمل: {stopLesson.title.slice(0, 28)}
            </button>
          )}
        </div>
        );
      })}
    </div>

    {upcoming.length > 0 && (
      <section aria-labelledby="upcoming-books" className="custom-card p-3 mb-4">
        <h4 id="upcoming-books" className="h6 fw-bold mb-3" style={{ color: 'var(--primary-color)' }}>كتب قادمة قريبًا</h4>
        <ul className="list-unstyled d-flex flex-wrap gap-2 mb-0">
          {upcoming.map(({ bookName }) => (
            <li key={bookName} className="small text-muted px-3 py-1 rounded-3" style={{ border: '1px solid var(--border-color)' }}>{bookName}</li>
          ))}
        </ul>
      </section>
    )}
  </div>
  );
});

export default BooksView;
