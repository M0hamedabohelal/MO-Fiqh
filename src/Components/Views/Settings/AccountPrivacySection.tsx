import { useState, useCallback, useEffect } from 'react';
import {
  FiShield,
  FiCheck,
  FiAward,
  FiChevronLeft,
  FiRefreshCw,
  FiTrash2,
  FiFileText,
  FiExternalLink,
} from 'react-icons/fi';
import styles from '../SettingsView.module.css';
import { SettingsSection, FeedbackAlert } from './SettingsSection';
import type { FeedbackMessage } from './types';
import { safeRemove } from '../../../utils/safeStorage';
import { setSyncDisabled, requestLibraryResync } from '../../../utils/librarySync';
import { deleteAllNotesFromSubcollection } from '../../../features/notes';
import type { LibrarySyncStatus } from '../../../hooks/useLibrarySync';
import { getDeletionDeadline } from '../../../features/account/deleteAccount';
import { DeleteAccountCard } from './DeleteAccountCard';

interface AccountPrivacySectionProps {
  isOpen: boolean;
  onToggle: () => void;
  user: {
    uid: string; email?: string | null; displayName?: string | null;
    providerData?: Array<{ providerId: string }>;
  } | null;
  isSyncPausedState: boolean;
  syncStatus?: LibrarySyncStatus;
  onOpenAchievements: () => void;
}

export const AccountPrivacySection = ({
  isOpen,
  onToggle,
  user,
  isSyncPausedState,
  syncStatus,
  onOpenAchievements,
}: AccountPrivacySectionProps) => {
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [clearingCloud, setClearingCloud] = useState(false);
  const [cloudFeedback, setCloudFeedback] = useState<FeedbackMessage | null>(null);
  const state = isSyncPausedState ? 'paused' : syncStatus?.state ?? 'waiting';
  const statusLabel = {
    local: 'حفظ محلي', paused: 'المزامنة متوقفة', waiting: 'بانتظار تأكيد المزامنة',
    syncing: 'جارٍ حفظ التغييرات سحابيًا', synced: 'متزامن سحابيًا',
    offline: 'بلا اتصال — لم تُؤكّد المزامنة', error: 'تعذّرت المزامنة — لم يُؤكّد الحفظ',
  }[state];

  // حذف حساب لم يكتمل يوقف الكتابة على كل الأجهزة، فنشرح السبب بدل زر استئناف لن يعمل.
  // لا نسأل الخادم إلا حين تكون المزامنة متوقفة أو متعطلة فعلًا.
  const uid = user?.uid ?? null;
  const [deletion, setDeletion] = useState<{ uid: string; until: number } | null>(null);
  const blockedUntil = deletion && deletion.uid === uid ? deletion.until : null;
  const mayBeBlocked = isOpen && (state === 'paused' || state === 'error');
  useEffect(() => {
    if (!uid || !mayBeBlocked) return undefined;
    let live = true;
    getDeletionDeadline()
      .then((until) => { if (live) setDeletion(until === null ? null : { uid, until }); })
      .catch(() => { /* بلا اتصال: تبقى الرسالة المعتادة */ });
    return () => { live = false; };
  }, [uid, mayBeBlocked]);

  const handleClearCloudData = async (): Promise<void> => {
    if (!user || clearingCloud) return;
    setClearingCloud(true);
    setCloudFeedback(null);
    try {
      setSyncDisabled(user.uid, true);
      const [{ getFirestore }, fs] = await Promise.all([
        import('../../../firebase/config'),
        import('firebase/firestore'),
      ]);
      const { db } = await getFirestore();
      // لا نبتلع فشل الحذف: إعلان النجاح مع بقاء البيانات خطر خصوصية مباشر.
      await Promise.all([
        deleteAllNotesFromSubcollection(user.uid),
        fs.deleteDoc(fs.doc(db, `users/${user.uid}/data/library`)),
        fs.deleteDoc(fs.doc(db, `users/${user.uid}/data/announcementReads`)),
      ]);
      safeRemove(`library_stamps_v1_${user.uid}`);
      setShowClearConfirm(false);
      setCloudFeedback({
        type: 'success',
        text: 'تم مسح بياناتك السحابية بنجاح وإيقاف المزامنة لحسابك. بياناتك على هذا الجهاز لا تزال محفوظة.',
      });
    } catch {
      // نُبقي المزامنة متوقفة بعد الفشل حتى لا يعيد الرفع إنشاء ما حُذف جزئيًا.
      setCloudFeedback({
        type: 'error',
        text: 'تعذّر مسح البيانات من السحابة؛ أبقت المزامنة متوقفة لحماية بياناتك. تحقّق من الاتصال ثم أعد المحاولة، أو استأنف المزامنة يدويًا.',
      });
    } finally {
      setClearingCloud(false);
    }
  };

  const handleResumeSync = useCallback((): void => {
    if (!user) return;
    // علامة صريحة تسمح بإعادة إنشاء المستند المحذوف؛ بدونها يفسّر المراقب
    // المستند الغائب كحذف مقصود ويعيد تعطيل المزامنة فورًا.
    requestLibraryResync(user.uid);
    setSyncDisabled(user.uid, false);
    setCloudFeedback({
      type: 'success',
      text: 'تمت إعادة تفعيل المزامنة السحابية بنجاح؛ سيتم رفع بياناتك وحفظها تلقائيًا.',
    });
  }, [user]);

  return (
    <SettingsSection
      id="account"
      icon={<FiShield />}
      title="حسابي والخصوصية"
      subtitle="سجل القراءة، الإنجازات، والنسخ الاحتياطي السحابي"
      badge={
        user ? (
          isSyncPausedState ? (
            <span className={`${styles.statusChip} ${styles.statusWarning}`}>
              المزامنة متوقفة
            </span>
          ) : (
            <span className={`${styles.statusChip} ${state === 'synced' ? styles.statusSuccess : styles.statusWarning}`} role="status">
              {state === 'synced' && <FiCheck size={14} />} {statusLabel}
            </span>
          )
        ) : (
          <span className={`${styles.statusChip} ${styles.statusInfo}`}>وضع الزائر</span>
        )
      }
      isOpen={isOpen}
      onToggle={onToggle}
    >
      {/* البطاقة الفرعية 1: مسيرتي الفقهية وإنجازاتي */}
      <div className={styles.subCard}>
        <button
          type="button"
          className={styles.achievementsBtn}
          onClick={onOpenAchievements}
          aria-label="الانتقال إلى صفحة إنجازاتي ومواظبتي"
        >
          <div className={styles.achievementsInner}>
            <div className={styles.achievementsInfo}>
              <div
                className={styles.cardIcon}
                style={{
                  background:
                    'linear-gradient(135deg, color-mix(in srgb, var(--brand-gold) 20%, transparent), color-mix(in srgb, var(--brand-gold) 5%, transparent))',
                  color: 'var(--accent-color)',
                }}
              >
                <FiAward size={22} />
              </div>
              <div>
                <h4 id="achievements-heading" className={styles.cardTitle}>
                  إنجازاتي ومواظبتي
                </h4>
                <span className={styles.cardDesc} style={{ marginBottom: 0, display: 'block' }}>
                  متابعة سلسلة القراءة اليومية، الأوسمة المكتسبة، وشهادات الإتمام
                </span>
              </div>
            </div>
            <div className={styles.achievementsArrow}>
              <FiChevronLeft size={20} />
            </div>
          </div>
        </button>
      </div>

      {/* البطاقة الفرعية 2: الخصوصية والمزامنة السحابية للمستخدم المسجل */}
      {user ? (
        <div className={styles.subCard}>
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <div className={styles.cardIcon}>
                <FiShield />
              </div>
              <h4 id="privacy-heading" className={styles.cardTitle}>
                الخصوصية والمزامنة السحابية
              </h4>
            </div>
            {isSyncPausedState ? (
              <span className={`${styles.statusChip} ${styles.statusWarning}`}>
                المزامنة متوقفة مؤقتًا
              </span>
            ) : (
              <span className={`${styles.statusChip} ${state === 'synced' ? styles.statusSuccess : styles.statusWarning}`} role="status">
                {state === 'synced' && <FiCheck size={14} />} {statusLabel}
              </span>
            )}
          </div>

          <p className={styles.cardDesc}>
            حسابك المرتبط بالسحابة:{' '}
            <strong style={{ color: 'var(--text-main)' }}>
              {user.email || user.displayName || 'مستخدم مسجل'}
            </strong>
            <br />
            {blockedUntil !== null
              ? 'الحفظ السحابي متوقف لأن حذف هذا الحساب بدأ ولم يكتمل. بيانات هذا الجهاز محفوظة، والتفاصيل في بطاقة «حذف الحساب» أدناه.'
              : isSyncPausedState
              ? 'الرفع التلقائي متوقف لأن بياناتك السحابية مُسحت أو لم نجدها. بيانات هذا الجهاز محفوظة، وزر «استئناف المزامنة السحابية» يرفعها إلى حسابك.'
              : 'المفضلة والملاحظات والفوائد يتم حفظها محليًا على هذا الجهاز ومزامنتها سحابيًا تلقائيًا.'}
          </p>

          {syncStatus?.lastSuccessAt && (
            <p className={styles.cardDesc}>آخر تأكيد للمزامنة: {new Date(syncStatus.lastSuccessAt).toLocaleString('ar')}</p>
          )}
          <div className={styles.actionRow}>
            {blockedUntil !== null ? null : isSyncPausedState ? (
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={handleResumeSync}
              >
                <FiRefreshCw />
                <span>استئناف المزامنة السحابية</span>
              </button>
            ) : (
              !showClearConfirm && (
                <button
                  type="button"
                  className={styles.btnDangerOutline}
                  onClick={() => setShowClearConfirm(true)}
                >
                  <FiTrash2 />
                  <span>مسح بياناتي السحابية</span>
                </button>
              )
            )}
          </div>

          {/* صندوق تأكيد مسح البيانات السحابية */}
          {showClearConfirm && (
            <div className={styles.confirmBox} role="alert">
              <div className={styles.confirmTitle}>
                هل ترغب فعلاً في حذف بياناتك من خوادم السحابة؟
              </div>
              <div className={styles.confirmDesc}>
                سيتم مسح المفضلة والملاحظات والفوائد وقراءات الإعلانات من السحابة نهائيًا وإيقاف
                المزامنة لحسابك. لن يتم حذف أي بيانات من هذا الجهاز وستظل متاحة محليًا.
              </div>
              <div className={styles.confirmActions}>
                <button
                  type="button"
                  className={styles.btnDangerSolid}
                  onClick={handleClearCloudData}
                  disabled={clearingCloud}
                >
                  {clearingCloud ? (
                    <span className={styles.spinner} role="status" aria-hidden="true" />
                  ) : (
                    <FiTrash2 />
                  )}
                  <span>{clearingCloud ? 'جارٍ المسح...' : 'نعم، احذف من السحابة'}</span>
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => setShowClearConfirm(false)}
                  disabled={clearingCloud}
                >
                  <span>إلغاء</span>
                </button>
              </div>
            </div>
          )}

          <FeedbackAlert feedback={cloudFeedback} />
        </div>
      ) : (
        <div className={styles.subCard}>
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <div className={styles.cardIcon}>
                <FiShield />
              </div>
              <h4 className={styles.cardTitle}>المزامنة السحابية للبيانات</h4>
            </div>
            <span className={`${styles.statusChip} ${styles.statusInfo}`}>حفظ محلي</span>
          </div>
          <p className={styles.cardDesc} style={{ marginBottom: 0 }}>
            أنت تتصفح الموقع بوضع الزائر؛ جميع علامات الوقف، المفضلة، والملاحظات تُحفظ بأمان على هذا
            الجهاز فقط. يمكنك تسجيل الدخول في أي وقت لحفظ بياناتك سحابيًا والوصول إليها من أي جهاز آخر.
          </p>
        </div>
      )}

      {user && (
        <DeleteAccountCard
          key={user.uid}
          user={user}
          blockedUntil={blockedUntil}
          onBlocked={(until) => setDeletion({ uid: user.uid, until })}
        />
      )}

      {/* البطاقة الفرعية 3: وثائق وروابط المنصة القانونية */}
      <div className={styles.subCard}>
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <div className={styles.cardIcon}>
              <FiFileText />
            </div>
            <h4 id="legal-heading" className={styles.cardTitle}>
              وثائق المنصة والصفحات القانونية
            </h4>
          </div>
          <span className={`${styles.statusChip} ${styles.statusSuccess}`}>رسمية وموثّقة</span>
        </div>

        <p className={styles.cardDesc}>
          منهجية المنصة، الشروط وحقوق النشر، وسياسة الخصوصية وحماية بيانات الزوار.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.6rem', marginTop: '0.5rem' }}>
          <a
            href="/about/"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.btnSecondary}
            style={{ justifyContent: 'space-between', padding: '0.65rem 0.85rem', textDecoration: 'none' }}
          >
            <span>عن المنصة والمنهجية</span>
            <FiExternalLink size={16} />
          </a>
          <a
            href="/privacy/"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.btnSecondary}
            style={{ justifyContent: 'space-between', padding: '0.65rem 0.85rem', textDecoration: 'none' }}
          >
            <span>سياسة الخصوصية</span>
            <FiExternalLink size={16} />
          </a>
          <a
            href="/terms/"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.btnSecondary}
            style={{ justifyContent: 'space-between', padding: '0.65rem 0.85rem', textDecoration: 'none' }}
          >
            <span>شروط الاستخدام</span>
            <FiExternalLink size={16} />
          </a>
          <a
            href="/disclaimer/"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.btnSecondary}
            style={{ justifyContent: 'space-between', padding: '0.65rem 0.85rem', textDecoration: 'none' }}
          >
            <span>إخلاء المسؤولية الفقهية</span>
            <FiExternalLink size={16} />
          </a>
          <a
            href="/copyright/"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.btnSecondary}
            style={{ justifyContent: 'space-between', padding: '0.65rem 0.85rem', textDecoration: 'none' }}
          >
            <span>حقوق النشر والملكية</span>
            <FiExternalLink size={16} />
          </a>
        </div>
      </div>
    </SettingsSection>
  );
};
