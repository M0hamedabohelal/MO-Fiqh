import { lazy, Suspense, useState } from 'react';
import { FiUser } from 'react-icons/fi';
import ErrorState, { RetryButton } from '../UI/ErrorState';
import { OfflineBanner } from '../UI/OfflineBanner';
import { SyncNotice } from '../UI/SyncNotice';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';

import Topbar from '../Header/Topbar';
import Slider from '../Sidebar/Slider';
import { useApp } from './AppContext';
import { ErrorBoundary, ViewErrorFallback } from '../../errors/ErrorBoundary';

// شاشات التطبيق — lazy loaded
const BooksView      = lazy(() => import('../Views/BooksView'));
const ChaptersView   = lazy(() => import('../Views/ChaptersView'));
const LessonsView    = lazy(() => import('../Views/LessonsView'));
const BookmarksView  = lazy(() => import('../Views/BookmarksView'));
const HighlightsView = lazy(() => import('../Views/HighlightsView'));
const ReadingView    = lazy(() => import('../Views/ReadingView'));
const SettingsView   = lazy(() => import('../Views/SettingsView'));
const AchievementsView = lazy(() => import('../Views/AchievementsView'));
const ReviewMode     = lazy(() => import('../Views/ReviewMode'));
const AdminPanel     = lazy(() => import('../Admin/AdminPanel'));

interface ViewSpinnerProps {
  label?: string;
}

const ViewSpinner = ({ label = 'جارٍ التحميل...' }: ViewSpinnerProps) => (
  <div className="text-center p-5">
    <div className="spinner-border" style={{ color: 'var(--primary-color)' }} role="status" />
    <p className="text-muted mt-3">{label}</p>
  </div>
);

/**
 * AppLayout — هيكل التطبيق الداخلي (بعد Hero)
 * يحتوي على: Sidebar + Topbar + حاوية الشاشات المتحركة
 * الشاشات تسحب حاجتها مباشرة من useApp() بدل تمرير عشرات الخصائص
 */
const AppLayout = () => {
  const {
    currentView, currentLesson, lessons,
    user, isAdminUser,
    theme, setTheme,
    selectedBookName,
    setCurrentView,
    onOpenSearch, onOpenLogin,
    contentReady, isOffline, reloadFromCloud, cloudStatus, cloudLessonsLoaded,
  } = useApp();

  const [retrying, setRetrying] = useState(false);
  const retryContent = async () => {
    setRetrying(true);
    try {
      await reloadFromCloud(true);
    } catch {
      // Keep the actionable error visible if the content request rejects.
    } finally {
      setRetrying(false);
    }
  };

  // الشاشات التي تعتمد على المسائل فعليًا — تُستبدل بحالة "تعذّر تحميل المسائل" عند غياب المحتوى
  const contentViews = ['books', 'chapters', 'lessons', 'reading', 'bookmarks', 'highlights', 'achievements', 'review'];

  // عنوان الصفحة الدلالي (h1) — لكل شاشة عنوان واحد واضح للزحّاف وقارئ الشاشة
  const viewTitle = currentView === 'reading'
    ? (currentLesson?.title ?? 'قراءة مسألة')
    : ({
        books: 'فهرس الكتب',
        chapters: selectedBookName ? `${selectedBookName} — الفصول` : 'الفصول',
        lessons: 'المسائل',
        bookmarks: 'المفضلة',
        highlights: 'الفوائد المقتبسة',
        achievements: 'إنجازاتي ومواظبتي',
        settings: 'الإعدادات',
        admin: 'لوحة الإدارة',
        review: 'وضع المراجعة والاختبار',
      } as Record<string, string>)[currentView] ?? 'يَسِّر';

  return (
    <MotionConfig reducedMotion="user">
      <div className="row g-0">
        <a className="skip-to-content" href="#main" onClick={(event) => {
          event.preventDefault();
          const main = document.getElementById('main');
          main?.focus();
          main?.scrollIntoView?.({ block: 'start' });
        }}>تخطَّ إلى المحتوى</a>

    {/* الشريط الجانبي */}
    <div
      className="col-lg-2 col-md-3 d-none d-md-block sidebar-container"
      style={{ paddingTop: 'calc(1.25rem + env(safe-area-inset-top, 0px))' }}
    >
      <Slider
        activeView={currentView}
        setActiveView={setCurrentView}
        onOpenSearch={onOpenSearch}
        onOpenLogin={onOpenLogin}
        user={user}
        isAdminUser={isAdminUser}
      />
    </div>

    {/* المنطقة الرئيسية */}
    <div
      className="col-12 col-md-9 col-lg-10 px-2 px-sm-3 px-md-4 pb-5 pb-md-3"
      style={{
        paddingTop: 'calc(1.25rem + env(safe-area-inset-top, 0px))',
        maxWidth: '100%',
      }}
    >
      <OfflineBanner onReconnected={() => { void reloadFromCloud(false); }} />
      <SyncNotice />
      <header role="banner">
        <Topbar
          theme={theme}
          toggleTheme={(nextTheme) => {
            if (nextTheme === 'dark' || nextTheme === 'sepia' || nextTheme === 'light') {
              setTheme(nextTheme);
            } else {
              setTheme(theme === 'dark' ? 'sepia' : theme === 'sepia' ? 'light' : 'dark');
            }
          }}
        />
      </header>

      <main id="main" tabIndex={-1} className={`container ${currentView === 'reading' ? 'mt-md-4' : 'mt-4'}`} style={{ maxWidth: '850px' }}>
        {/* عنوان الصفحة الدلالي: الشاشات تستخدم h3/h4 للتنسيق، فبدون h1 يفقد
            الزحّاف وقارئ الشاشة عنوان الصفحة الرئيسي. مخفي بصريًا بلا أي أثر على التصميم. */}
        <h1 className="visually-hidden">{viewTitle}</h1>
        {/* لا يوجد محتوى إطلاقًا (لا سحابة ولا كاش): حالة صريحة مع إعادة محاولة.
            قبل ذلك كانت اللقطة المضمّنة القديمة (16 مسألة) تُعرض صامتة كأنها الكتاب كله. */}
        {lessons.length === 0 && contentViews.includes(currentView) ? (
          !contentReady ? <ViewSpinner label="جارٍ تحميل المحتوى..." /> :
          <ErrorState
            kind={isOffline ? 'offline' : 'network'}
            title="تعذّر تحميل المسائل"
            message={isOffline
              ? 'لا يوجد اتصال بالإنترنت، ولا توجد نسخة محفوظة على هذا الجهاز بعد. أول قراءة تحتاج الاتصال، وبعدها تعمل أوفلاين.'
              : 'لم يصل المحتوى من السحابة. تحقّق من الاتصال ثم أعد المحاولة.'}
            primaryAction={(
              <RetryButton
                onRetry={() => { void retryContent(); }}
                disabled={isOffline}
                busy={retrying}
              />
            )}
          />
        ) : (
        <AnimatePresence initial={false}>
          <motion.div
            key={currentView}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12, ease: 'easeOut' }}
          >
            <Suspense fallback={<ViewSpinner />}>

              {currentView === 'books' && (
                <ErrorBoundary fallback={<ViewErrorFallback />}>
                  <BooksView />
                </ErrorBoundary>
              )}

              {currentView === 'chapters' && (
                <ErrorBoundary fallback={<ViewErrorFallback />}>
                  {selectedBookName ? (
                    <ChaptersView />
                  ) : (
                    <BooksView />
                  )}
                </ErrorBoundary>
              )}

              {currentView === 'lessons' && (
                <ErrorBoundary fallback={<ViewErrorFallback />}>
                  {selectedBookName ? (
                    <LessonsView />
                  ) : (
                    <BooksView />
                  )}
                </ErrorBoundary>
              )}

              {currentView === 'bookmarks' && (
                <ErrorBoundary fallback={<ViewErrorFallback />}>
                  <BookmarksView />
                </ErrorBoundary>
              )}

              {currentView === 'highlights' && (
                <ErrorBoundary fallback={<ViewErrorFallback />}>
                  <HighlightsView />
                </ErrorBoundary>
              )}

              {/* قد تكون المسألة أحدث من النسخة المحلية: لا نقول «غير موجودة» قبل جواب السحابة */}
              {currentView === 'reading' && !currentLesson && !cloudLessonsLoaded && cloudStatus === 'syncing' && !isOffline && (
                <ViewSpinner label="جارٍ تحميل المسألة..." />
              )}

              {currentView === 'reading' && !currentLesson && (cloudLessonsLoaded || cloudStatus !== 'syncing' || isOffline) && (
                  <ErrorState
                    kind="notfound"
                    title="المسألة غير موجودة"
                    message="ربما حُذفت هذه المسألة أو أن رابط المشاركة قديم. يمكنك البدء من فهرس الكتب أو البحث في المسائل."
                    primaryAction={(
                      <button type="button" className="btn btn-sm btn-primary error-retry-btn" onClick={() => setCurrentView('books')}>
                        العودة إلى الكتب
                      </button>
                    )}
                    secondaryActions={(
                      <button type="button" className="btn btn-sm btn-outline-secondary error-screen-btn" onClick={onOpenSearch}>
                        بحث في المسائل
                      </button>
                    )}
                  />
              )}

              {currentView === 'reading' && currentLesson && (
                <ErrorBoundary fallback={<ViewErrorFallback />}>
                  <ReadingView />
                </ErrorBoundary>
              )}

              {currentView === 'admin' && (
                isAdminUser ? (
                  <ErrorBoundary fallback={<ViewErrorFallback />}>
                    <AdminPanel />
                  </ErrorBoundary>
                ) : (
                  <div className="mt-4 mb-5">
                    <div className="custom-card p-5 text-center shadow-sm">
                      <FiUser size={48} className="mb-3 text-muted" style={{ opacity: 0.35 }} />
                      <h5 className="fw-bold mb-2" style={{ color: 'var(--text-main)' }}>هذه الصفحة للمشرفين فقط</h5>
                      <p className="text-muted mb-0">سجّل الدخول بحساب مشرف للوصول إلى لوحة الإدارة.</p>
                    </div>
                  </div>
                )
              )}

              {currentView === 'settings' && (
                <ErrorBoundary fallback={<ViewErrorFallback />}>
                  <SettingsView />
                </ErrorBoundary>
              )}

              {currentView === 'achievements' && (
                <ErrorBoundary fallback={<ViewErrorFallback />}>
                  <AchievementsView />
                </ErrorBoundary>
              )}

              {currentView === 'review' && (
                <ErrorBoundary fallback={<ViewErrorFallback />}>
                  <ReviewMode onClose={() => setCurrentView('highlights')} />
                </ErrorBoundary>
              )}

            </Suspense>
          </motion.div>
        </AnimatePresence>
        )}
      </main>
    </div>
  </div>
  </MotionConfig>
  );
};

export default AppLayout;
