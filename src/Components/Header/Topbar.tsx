import { useState } from 'react';
import { FiMoon, FiSun, FiBell, FiWifiOff, FiEdit2 } from 'react-icons/fi';
import { BsBook } from 'react-icons/bs';
import { useAnnouncements } from '../../hooks/useAnnouncements';
import AnnouncementsModal from '../UI/AnnouncementsModal';
import { useApp } from '../Layout/AppContext';
import { triggerHaptic } from '../../utils/haptics';

interface TopbarProps {
  theme: string;
  toggleTheme: (theme: string) => void;
}

const Topbar = ({ theme, toggleTheme }: TopbarProps) => {
  const { announcements, unreadCount, markAsRead, refresh } = useAnnouncements();
  const { isOffline, isAdminUser, currentView, currentLesson, openAdminEditLesson } = useApp();
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleOpenAnnouncements = () => {
    triggerHaptic('light');
    refresh();
    setIsModalOpen(true);
    markAsRead();
  };

  // التبديل بين الأوضاع الثلاثة: داكن -> تراثي -> فاتح -> داكن
  const cycleTheme = () => {
    triggerHaptic('selection');
    if (theme === 'dark') toggleTheme('sepia');
    else if (theme === 'sepia') toggleTheme('light');
    else toggleTheme('dark');
  };

  const getThemeIcon = () => {
    if (theme === 'sepia') return <BsBook size={20} />;
    if (theme === 'light') return <FiSun size={20} />;
    return <FiMoon size={20} />;
  };

  const getThemeLabel = () => {
    if (theme === 'sepia') return 'تراثي';
    if (theme === 'light') return 'فاتح';
    return 'داكن';
  };

  // أثناء القراءة على الهاتف يُترك أعلى الشاشة للنص. حالة الاتصال وتعديل المشرف يبقيان
  const isReading = currentView === 'reading';
  const hideOnPhone = isReading ? 'd-none d-md-flex' : 'd-flex';

  return (
    <>
    <div className={`topbar-row d-flex justify-content-start align-items-center gap-1 flex-wrap ${isReading ? 'mb-md-3' : 'mb-3'}`}>
      <button
        className={`btn btn-link ${hideOnPhone} align-items-center gap-1 position-relative`}
        style={{ color: 'var(--text-main)', textDecoration: 'none' }}
        onClick={handleOpenAnnouncements}
        title="الإشعارات"
        aria-label="فتح الإشعارات"
      >
        <FiBell size={20} />
        {unreadCount > 0 && (
          <span className="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger" style={{ fontSize: '0.6rem' }}>
            {unreadCount}
          </span>
        )}
      </button>

      <button
        className={`btn btn-link ${hideOnPhone} align-items-center gap-1 ms-2`}
        style={{ color: 'var(--text-main)', textDecoration: 'none', fontSize: '0.85rem' }}
        onClick={cycleTheme}
        title={`الوضع الحالي: ${getThemeLabel()}`}
        aria-label={`تبديل المظهر — الحالي: ${getThemeLabel()}`}
      >
        {getThemeIcon()}
        <span className="d-none d-md-inline">{getThemeLabel()}</span>
      </button>

      {/* حالة الاتصال: إشارة صريحة عند الانقطاع بأن المحفوظ على الجهاز متاح */}
      {isOffline && (
        <span
          className="d-inline-flex align-items-center gap-1 ms-2 offline-indicator"
          style={{ color: '#e74c3c', fontSize: '0.78rem', fontWeight: 600 }}
          role="status"
          title="لا يوجد اتصال — المحتوى المحفوظ على الجهاز متاح، وأي تعديل يُحفظ محليًا"
        >
          <FiWifiOff size={16} /> غير متصل
        </span>
      )}

      {/* زر تعديل المسألة — يظهر للأدمن فقط عند تصفح مسألة وفي الجانب المقابل للثيم والإشعارات */}
      {isAdminUser && isReading && currentLesson && (
        <button
          type="button"
          onClick={() => openAdminEditLesson?.(currentLesson.id)}
          className="btn btn-sm d-inline-flex align-items-center gap-1 ms-auto admin-lesson-quick-edit-btn shadow-sm"
          style={{
            backgroundColor: 'var(--badge-bg)',
            borderColor: 'var(--border-color)',
            color: 'var(--primary-color)',
            border: '1px solid',
            borderRadius: '10px',
            padding: '4px 10px',
            fontSize: '0.82rem',
            fontWeight: 700,
            transition: 'all 0.2s ease',
          }}
          title={`تعديل المسألة #${currentLesson.id} في لوحة الإدارة`}
          aria-label={`تعديل المسألة رقم ${currentLesson.id} في لوحة الإدارة`}
        >
          <FiEdit2 size={14} className="flex-shrink-0" />
          <span>مسألة #{currentLesson.id}</span>
        </button>
      )}

    </div>
    {isModalOpen && (
      <AnnouncementsModal
        announcements={announcements}
        onClose={() => setIsModalOpen(false)}
      />
    )}
    </>
  );
};

export default Topbar;
