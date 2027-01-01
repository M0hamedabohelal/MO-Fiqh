import { useEffect, useState } from 'react';
import { FiAlertTriangle, FiX } from 'react-icons/fi';
import { useApp } from '../Layout/AppContext';
import './offline-banner.css';

// ─── تنبيه توقف مزامنة الحساب ───
// المزامنة قد تتوقف والتطبيق يعمل كأن شيئًا لم يكن، فيظن المستخدم أن بياناته مرفوعة.
// شريط بلغة شريط «غير متصل» نفسها، وهو وحده يكفي عند الانقطاع فلا يظهر الاثنان معًا.

// مزامنة عادية تكتمل في ثوانٍ؛ ما زاد على هذا يستحق أن يُقال
const SLOW_SYNC_MS = 30_000;

const MESSAGES = {
  paused: 'مزامنة حسابك متوقفة: بياناتك محفوظة على هذا الجهاز فقط ولا تُرفع إلى السحابة.',
  error: 'تعذّرت مزامنة مكتبتك مع السحابة. بياناتك محفوظة على هذا الجهاز؛ تحقّق من الاتصال أو أعد فتح التطبيق.',
  slow: 'مزامنة مكتبتك تأخرت أكثر من المعتاد. بياناتك محفوظة على هذا الجهاز وما زلنا نحاول.',
} as const;
type Problem = keyof typeof MESSAGES;

export const SyncNotice = () => {
  const { user, isOffline, librarySyncStatus, currentView, setCurrentView } = useApp();
  const state = user ? librarySyncStatus?.state : undefined;
  const inProgress = !isOffline && (state === 'waiting' || state === 'syncing');

  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!inProgress) return undefined;
    const timer = setTimeout(() => setSlow(true), SLOW_SYNC_MS);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [inProgress]);

  const problem: Problem | null = state === 'paused' ? 'paused'
    : state === 'error' && !isOffline ? 'error'
    : inProgress && slow ? 'slow' : null;
  const [dismissed, setDismissed] = useState<Problem | null>(null);
  if (!problem || problem === dismissed) return null;

  return (
    <div className="offline-banner" role="status" aria-live="polite">
      <FiAlertTriangle size={15} aria-hidden="true" />
      <span>{MESSAGES[problem]}</span>
      {problem === 'paused' && currentView !== 'settings' && (
        <button
          type="button"
          className="btn btn-sm flex-shrink-0 fw-bold"
          style={{ color: 'var(--primary-color)', borderColor: 'currentColor' }}
          onClick={() => setCurrentView('settings')}
        >
          الإعدادات
        </button>
      )}
      <button type="button" className="btn btn-sm flex-shrink-0" aria-label="إخفاء تنبيه المزامنة" onClick={() => setDismissed(problem)}>
        <FiX size={16} aria-hidden="true" />
      </button>
    </div>
  );
};
