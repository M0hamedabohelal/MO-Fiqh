import { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  FiVideo,
  FiClock,
  FiFlag,
  FiBook,
  FiInfo,
  FiCheck,
} from 'react-icons/fi';

import Breadcrumb from '../Header/Breadcrumb';
import QuoteCard from '../Content/QuoteCard';
import ExplanationCard from '../Content/ExplanationCard';
import VideoCard from '../Content/VideoCard';
import { computeEffectiveEndTime } from '../../utils/videoUtils';
import { toArabicNumerals } from '../../utils/numerals';
import { prefersReducedMotion } from '../../utils/motion';
import AudioCard from '../Content/AudioCard';
import NotesCard from '../Content/NotesCard';
import MediaCard from '../Content/MediaCard';
import ShareButton from '../UI/ShareButton';
import BismillahHeader from '../UI/BismillahHeader';
import ArabesqueDivider from '../UI/ArabesqueDivider';
import ReadingProgressBar from '../UI/ReadingProgressBar';
import { useApp, useUIPreferences } from '../Layout/AppContext';
import type { Lesson } from '../../types';
import { getStopMarkForBook } from '../../features/stopMarks';
import { TextSelectionBubble } from './Reading/TextSelectionBubble';
import { ReadingHeaderBar } from './Reading/ReadingHeaderBar';
import { ReadingTopNav } from './Reading/ReadingTopNav';
import { ReadingBottomNav } from './Reading/ReadingBottomNav';
import { StopRibbon } from './Reading/StopRibbon';
import { useTextSelection } from './Reading/useTextSelection';
import { useLessonPreheat } from './Reading/useLessonPreheat';
import { useReadingSwipe } from '../../features/reading';

// تقسيم المكوّنات الإضافية والتحميل المؤجل لتخفيف حزمة شاشة القراءة الأساسية
const AsrShadow = lazy(() => import('../Content/AsrShadow'));
const FloatingTOC = lazy(() => import('../UI/FloatingTOC'));

// شاشة القراءة: نص المسألة + شرح الشيخ + الفيديو + الملاحظات والأدوات التفاعلية
const ReadingView = () => {
  const {
    currentLesson,
    lessons: allLessons,
    glossary,
    currentSearchQuery: searchQuery,
    notes,
    saveNoteForLesson: onSaveNote,
    readLessons,
    toggleReadLesson,
    bookmarks,
    toggleBookmark,
    stopMarks,
    toggleStopMark,
    currentIndex,
    lessons,
    goToPrevLesson: onPrev,
    goToNextLesson: onNext,
    goBackToList: onBackToIndex,
    openLessonById,
    createHighlightFromSelection: onCreateHighlight,
  } = useApp();
  const { fontSize, setFontSize } = useUIPreferences();
  const lesson = currentLesson;
  const lessonId = lesson ? String(lesson.id) : '';
  const noteValue = lesson ? (notes[lessonId] || '') : '';
  const isRead = lesson ? readLessons.includes(lessonId) : false;
  const isBookmarked = lesson ? bookmarks.includes(lessonId) : false;
  const currentStopMark = lesson ? getStopMarkForBook(stopMarks, lesson.bookName, allLessons) : null;
  const isStopMarked = currentStopMark?.lessonId === lessonId;
  const canGoPrev = currentIndex > 0;
  const canGoNext = currentIndex < lessons.length - 1;
  const prevLesson = canGoPrev ? lessons[currentIndex - 1] : undefined;
  const nextLesson = canGoNext ? lessons[currentIndex + 1] : undefined;
  const onToggleRead = (): void => { if (lesson) toggleReadLesson(lesson.id); };
  const onToggleBookmark = (): void => { if (lesson) toggleBookmark(lessonId); };
  const stopMarkTappedRef = useRef(false);
  const onToggleStopMark = (): void => {
    stopMarkTappedRef.current = !isStopMarked;
    if (lesson) toggleStopMark(lesson);
  };
  const onSelectLesson = (selected: Lesson): void => {
    openLessonById(selected.id);
  };

  // مسائل الباب الحالي لمؤشر نقاط التصفح السريع
  const currentChapterName = lesson?.chapterName;
  const currentChapterLessons = useMemo(() => {
    if (!currentChapterName) return [];
    return lessons.filter((l) => (l.chapterName || '') === currentChapterName);
  }, [lessons, currentChapterName]);

  // تسخين استباقي في خلفية المتصفح (Zero-Latency Background Pre-heat) للمسألة السابقة والتالية
  useLessonPreheat(prevLesson, nextLesson);

  const handlePrintChapter = async (): Promise<void> => {
    if (!lesson) return;
    const chapterName = lesson.chapterName || 'بدون باب';
    const bookName = lesson.bookName || 'بدون كتاب';
    const chapterLessons = allLessons.filter(
      (l) => (l.chapterName || 'بدون باب') === chapterName && (l.bookName || 'بدون كتاب') === bookName,
    );
    const { exportChapterPrint } = await import('../../utils/printExport');
    exportChapterPrint({ chapterName, bookName, lessons: chapterLessons });
  };

  const [still] = useState(prefersReducedMotion);
  const { selectionPopup, setSelectionPopup } = useTextSelection();

  const [highlightNotice, setHighlightNotice] = useState<string | null>(null);
  const [isTOCOpen, setIsTOCOpen] = useState(false);

  const [isSmallScreen, setIsSmallScreen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(max-width: 768px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 768px)');
    const handler = (e: MediaQueryListEvent): void => setIsSmallScreen(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const saveSelectionAsHighlight = (): void => {
    if (!selectionPopup.text || !lesson) return;
    const textToSave = selectionPopup.text;
    onCreateHighlight(textToSave);
    setSelectionPopup((prev) => ({ ...prev, show: false }));
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();

    // إشعار تأكيدي فوري ومرئي للمستخدم بنجاح الحفظ
    setHighlightNotice('تم حفظ الفائدة في قائمة فوائدك بنجاح ✨');
    setTimeout(() => setHighlightNotice(null), 3000);
  };

  // إيماءات السحب اللمسي للتنقل بين المسائل
  const {
    dragOffset,
    isDragging,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
  } = useReadingSwipe({
    canGoPrev,
    canGoNext,
    onPrev,
    onNext,
  });

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [lessonId]);

  // تتبع تمرير الصفحة لتثبيت اسم المسألة في الشريط العلوي عند التمرير
  const [isTitleScrolled, setIsTitleScrolled] = useState(false);
  const titleRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    const el = titleRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      const handleScroll = (): void => {
        setIsTitleScrolled(window.scrollY > 120);
      };
      window.addEventListener('scroll', handleScroll, { passive: true });
      return () => window.removeEventListener('scroll', handleScroll);
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsTitleScrolled(!entry.isIntersecting && entry.boundingClientRect.top < 120);
      },
      {
        root: null,
        threshold: 0,
        rootMargin: '-70px 0px 0px 0px',
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [lessonId]);

  if (!lesson) {
    return (
      <div className="container py-5 text-center">
        <p className="text-muted">لم يتم اختيار مسألة لعرضها.</p>
        <button type="button" className="btn btn-secondary mt-2" onClick={onBackToIndex}>
          العودة لفهرس المسائل
        </button>
      </div>
    );
  }

  // ضبط العنوان وتفادي نزول النقطتين أو علامات الترقيم في سطر بمفردها
  const cleanedTitle = (lesson.title || '').replace(/\s+([:،؛.؟!])/g, '$1');

  return (
    <div
      className="container-fluid reading-container reading-view py-2 py-md-4 px-1 px-sm-2 px-md-3 position-relative"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      style={{ minHeight: '80vh', maxWidth: '900px' }}
    >
      <ReadingProgressBar />

      {/* بوب-أب حفظ كفائدة عند تحديد أي نص */}
      <TextSelectionBubble
        selectionPopup={selectionPopup}
        isSmallScreen={isSmallScreen}
        onSaveHighlight={saveSelectionAsHighlight}
      />

      {/* شريط التحكم العلوي المدمج — مثبت أعلى شاشة القراءة */}
      <ReadingHeaderBar
        onBackToIndex={onBackToIndex}
        isRead={isRead}
        onToggleRead={onToggleRead}
        onPrintChapter={handlePrintChapter}
        fontSize={fontSize}
        setFontSize={setFontSize}
        isBookmarked={isBookmarked}
        onToggleBookmark={onToggleBookmark}
        onOpenTOC={() => setIsTOCOpen((prev) => !prev)}
        lessonTitle={cleanedTitle}
        isScrolled={isTitleScrolled}
      />

      {/* حاوية محتوى الدرس مع استجابة فورية لإيماءة السحب اللمسية */}
      <div
        style={{
          transform: dragOffset !== 0 ? `translateX(${dragOffset}px)` : undefined,
          transition: isDragging ? 'none' : 'transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1)',
          willChange: isDragging ? 'transform' : 'auto',
        }}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={lesson.id}
            initial={isSmallScreen ? { opacity: 0, scale: 0.985 } : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={isSmallScreen ? { opacity: 0, scale: 0.985 } : { opacity: 0, y: -12 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
          {/* شريط التنقل العلوي بين المسائل ونقاط الباب */}
          <ReadingTopNav
            currentIndex={currentIndex}
            totalLessons={lessons.length}
            canGoPrev={canGoPrev}
            canGoNext={canGoNext}
            onPrev={onPrev}
            onNext={onNext}
            prevLessonTitle={prevLesson?.title}
            nextLessonTitle={nextLesson?.title}
            chapterLessons={currentChapterLessons}
            currentLessonId={lesson.id}
            readLessonIds={readLessons}
            onSelectChapterLesson={onSelectLesson}
          />

          {/* مسار التصفح الفقهي */}
          <Breadcrumb book={lesson.bookName} chapter={lesson.chapterName} />

          {/* اسم المسألة الرئيسي */}
          <h2
            ref={titleRef}
            className="h4 h3-md mb-2 mb-md-3 fw-bold mt-2 mt-md-4 text-center reading-lesson-title"
            style={{
              color: 'var(--primary-color)',
              wordBreak: 'normal',
              overflowWrap: 'break-word',
            }}
          >
            {cleanedTitle}
          </h2>

          {/* شارات وبيانات المسألة */}
          <div className="reading-meta position-relative d-flex justify-content-center align-items-center flex-wrap gap-2 mb-3 mb-md-4">
            {isStopMarked && <StopRibbon tappedRef={stopMarkTappedRef} />}
            {String(lesson.pageNumber ?? '').trim() && (
              <span className="badge badge-custom d-inline-flex align-items-center py-1 px-2 px-md-3 shadow-sm">
                <FiBook className="ms-1 ms-md-2" style={{ color: 'var(--accent-color)' }} /> ص {toArabicNumerals(String(lesson.pageNumber))}
              </span>
            )}
            {String(lesson.videoNumber ?? '').trim() && (
              <span className="badge badge-custom d-inline-flex align-items-center py-1 px-2 px-md-3 shadow-sm">
                <FiVideo className="ms-1 ms-md-2" style={{ color: 'var(--accent-color)' }} /> {lesson.videoNumber}
              </span>
            )}
            {String(lesson.videoTimestamp ?? '').trim() && (
              <span className="badge badge-custom d-inline-flex align-items-center py-1 px-2 px-md-3 shadow-sm">
                <FiClock className="ms-1 ms-md-2" style={{ color: 'var(--accent-color)' }} /> يبدأ: {lesson.videoTimestamp}
              </span>
            )}
            <button
              type="button"
              className="badge badge-custom d-inline-flex align-items-center py-1 px-2 px-md-3 shadow-sm"
              style={{
                cursor: 'pointer',
                transition: 'all 0.25s ease',
                backgroundColor: isStopMarked ? 'var(--primary-color)' : 'var(--badge-bg)',
                color: isStopMarked ? 'var(--text-on-primary)' : 'var(--text-main)',
                borderColor: isStopMarked ? 'var(--primary-color)' : 'var(--border-color)',
              }}
              onClick={onToggleStopMark}
              aria-pressed={isStopMarked}
              title="حفظ أو إزالة علامة الوقوف لهذا الكتاب"
            >
              <FiFlag className="ms-1 ms-md-2" style={{ color: isStopMarked ? 'var(--text-on-primary)' : 'var(--accent-color)' }} />
              {/* العبارتان في الخلية نفسها: عرض الزر ثابت فلا يلتف السطر وينزل المتن عند الضغط */}
              <span className="d-grid">
                <span style={{ gridArea: '1 / 1', visibility: isStopMarked ? 'hidden' : 'visible' }}>علامة وقوف</span>
                <span style={{ gridArea: '1 / 1', visibility: isStopMarked ? 'visible' : 'hidden' }}>علامة الوقوف محفوظة</span>
              </span>
            </button>
          </div>

          <BismillahHeader />
          {(lesson.adminNote || '').trim() && (
            <div className="custom-card p-3 p-md-4 mb-3 mb-md-4 d-flex gap-3 align-items-start shadow-sm" style={{ borderRight: '4px solid var(--accent-color)' }}>
              <FiInfo className="mt-1 flex-shrink-0" size={24} style={{ color: 'var(--accent-color)' }} />
              <div>
                <h4 className="h6 fw-bold mb-2" style={{ color: 'var(--primary-color)', fontFamily: 'var(--font-heading)' }}>ملحوظة هامة:</h4>
                <div className="mb-0" style={{ lineHeight: '1.9', color: 'var(--text-main)', whiteSpace: 'pre-wrap', fontSize: 'var(--base-font-size, 16px)' }}>{lesson.adminNote}</div>
              </div>
            </div>
          )}
          
          {(lesson.mainText || '').trim() && (
            <QuoteCard text={lesson.mainText} searchQuery={searchQuery} glossary={glossary} />
          )}
          
          {/* نموذج «ظل الشاخص» في مسألتي الظهر والعصر؛ الارتفاع محجوز فلا يتحرك ما بعده عند وصوله */}
          {(lessonId === '62' || lessonId === '63') && (
            <div className="d-grid" style={{ minHeight: still ? 'max(656px, 1766px - 298vw)' : 'max(556px, 831px - 70vw)' }}>
              <Suspense fallback={null}><AsrShadow still={still} /></Suspense>
            </div>
          )}

          <ShareButton
            title={lesson.title}
            text={lesson.mainText}
            sheikhComment={lesson.sheikhExplanation}
            lessonId={lesson.id}
          />

          <ArabesqueDivider />

          {(lesson.sheikhExplanation || '').trim() && (
            <ExplanationCard explanation={lesson.sheikhExplanation || ''} searchQuery={searchQuery} glossary={glossary} />
          )}
          
          {(() => {
            const nextLesson = lessons[currentIndex + 1];
            const effectiveEndTime = computeEffectiveEndTime(lesson, nextLesson);

            return (
              <div className="perf-contain-media">
                <MediaCard key={`media-${lessonId}`} mediaUrl={lesson.mediaUrl} mediaType={lesson.mediaType} title={lesson.title} />
                <AudioCard
                  key={`audio-${lessonId}`}
                  audioUrl={lesson.audioUrl}
                  title={lesson.title}
                  startTime={lesson.startTime}
                  endTime={effectiveEndTime}
                  lessonId={lesson.id}
                  bookName={lesson.bookName}
                  chapterName={lesson.chapterName}
                />
                <VideoCard
                  key={`video-${lessonId}`}
                  videoUrl={lesson.videoUrl}
                  startTime={lesson.startTime}
                  endTime={effectiveEndTime}
                  videoTimestamp={lesson.videoTimestamp}
                  title={lesson.title}
                />
              </div>
            );
          })()}

          {/* الميزات التفاعلية */}
          <div className="perf-contain-card">
            <NotesCard
              key={`notes-${lessonId}`}
              lessonId={lesson.id} 
              lessonTitle={lesson.title} 
              bookName={lesson.bookName}
              chapterName={lesson.chapterName}
              note={noteValue} 
              onSave={onSaveNote} 
            />
          </div>

          {/* شريط التنقل السفلي */}
          <ReadingBottomNav
            currentIndex={currentIndex}
            totalLessons={lessons.length}
            pageNumber={lesson.pageNumber}
            canGoPrev={canGoPrev}
            canGoNext={canGoNext}
            onPrev={onPrev}
            onNext={onNext}
            prevLessonTitle={prevLesson?.title}
            nextLessonTitle={nextLesson?.title}
          />
        </motion.div>
      </AnimatePresence>
      </div>

      {/* مؤشر إيماءة السحب التفاعلي للهاتف (Reading Swipe HUD) */}
      {isDragging && Math.abs(dragOffset) > 12 && (
        <div
          className={`reading-swipe-hud ${Math.abs(dragOffset) >= 24 ? 'reached-threshold' : ''}`}
          role="status"
          aria-live="polite"
        >
          {dragOffset < 0 ? (
            canGoNext ? (
              <>
                <span className="text-truncate" style={{ maxWidth: '65vw' }}>
                  المسألة التالية: {nextLesson?.title || 'التالي'}
                </span>
                <span className="swipe-arrow">←</span>
              </>
            ) : (
              <span>وصلت لنهاية مسائل الكتاب</span>
            )
          ) : (
            canGoPrev ? (
              <>
                <span className="swipe-arrow">→</span>
                <span className="text-truncate" style={{ maxWidth: '65vw' }}>
                  المسألة السابقة: {prevLesson?.title || 'السابق'}
                </span>
              </>
            ) : (
              <span>أنت في بداية الكتاب</span>
            )
          )}
        </div>
      )}

      <Suspense fallback={null}>
        <FloatingTOC 
          currentLesson={lesson} 
          allLessons={allLessons} 
          onSelectLesson={onSelectLesson}
          isOpen={isTOCOpen}
          onToggle={setIsTOCOpen}
        />
      </Suspense>

      {/* إشعار تأكيدي عند حفظ فائدة بنجاح */}
      <AnimatePresence>
        {highlightNotice && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className="position-fixed start-50 translate-middle-x shadow-lg"
            style={{
              bottom: '80px',
              zIndex: 9999,
              backgroundColor: 'var(--primary-color)',
              color: 'var(--text-on-primary)',
              padding: '10px 22px',
              borderRadius: '30px',
              fontWeight: 700,
              fontSize: '0.92rem',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              pointerEvents: 'none',
              boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
            }}
          >
            <FiCheck size={18} />
            <span>{highlightNotice}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ReadingView;
