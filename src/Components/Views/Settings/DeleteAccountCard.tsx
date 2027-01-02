import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { FiTrash2 } from 'react-icons/fi';
import styles from '../SettingsView.module.css';
import { FeedbackAlert } from './SettingsSection';
import { deleteAccountOnThisDevice, usesPassword } from '../../../features/account/deleteAccount';
import { deletionErrorText, syncReturnText } from '../../../features/account/messages';
import type { AccountDeletionError } from '../../../features/account/deleteAccount';

interface DeleteAccountCardProps {
  user: { uid: string; email?: string | null; providerData?: Array<{ providerId: string }> };
  /** انتهاء مهلة حذف سابق لم يكتمل، أو null */
  blockedUntil: number | null;
  onBlocked: (until: number) => void;
}

const LIST_STYLE = { margin: '0.5rem 0', paddingInlineStart: '1.2rem' } as const;

export const DeleteAccountCard = ({ user, blockedUntil, onBlocked }: DeleteAccountCardProps) => {
  const [confirming, setConfirming] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const byPassword = usesPassword(user);

  const handleDelete = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await deleteAccountOnThisDevice(password);
    } catch (failure) {
      const until = (failure as Partial<AccountDeletionError>).blockedUntil;
      if (until) onBlocked(until);
      setError(deletionErrorText(failure));
      running.current = false;
      setBusy(false);
      setPassword('');
    }
  };

  return (
    <div className={styles.subCard}>
      <div className={styles.cardHeader}>
        <div className={styles.cardTitleGroup}>
          <div className={styles.cardIcon}><FiTrash2 /></div>
          <h4 id="delete-account-heading" className={styles.cardTitle}>حذف الحساب</h4>
        </div>
      </div>

      {blockedUntil !== null && !error && (
        <FeedbackAlert feedback={{ type: 'warning', text: `بدأ حذف هذا الحساب ولم يكتمل. ${syncReturnText(blockedUntil)}. يمكنك إكمال الحذف الآن.` }} />
      )}

      {!confirming ? (
        <div className={styles.actionRow}>
          <button type="button" className={styles.btnDangerOutline} onClick={() => setConfirming(true)}>
            <FiTrash2 />
            <span>حذف حسابي نهائيًا</span>
          </button>
        </div>
      ) : (
        <form className={styles.confirmBox} onSubmit={handleDelete} aria-labelledby="delete-account-title">
          <div id="delete-account-title" className={styles.confirmTitle}>سيُحذف حسابك نهائيًا ولا يمكن استرجاعه</div>
          <div className={styles.confirmDesc}>
            ما سيُحذف:
            <ul style={LIST_STYLE}>
              <li>حساب الدخول وبريدك الإلكتروني واسمك</li>
              <li>كل بياناتك السحابية: المفضلة والملاحظات والفوائد والمسائل المقروءة وعلامات الوقف وقراءات الإعلانات، وأي بيانات من إصدارات سابقة</li>
              <li>بيانات هذا الحساب المحفوظة على هذا الجهاز</li>
            </ul>
            ما يبقى:
            <ul style={LIST_STYLE}>
              <li>النسخ المحفوظة على أجهزتك الأخرى حتى تمسحها من متصفحاتها</li>
              <li>نسخ احتياطية مشفّرة تُحذف خلال نحو 90 يومًا، وسجلات مؤقتة موضحة في <a href="/privacy/" target="_blank" rel="noopener noreferrer">سياسة الخصوصية</a></li>
            </ul>
            {byPassword
              ? 'اكتب كلمة مرور حسابك لتأكيد هويتك.'
              : 'سيُطلب منك اختيار حساب Google نفسه لتأكيد هويتك.'}
          </div>
          {byPassword && (
            <input
              type="password"
              className="login-input w-100 mb-3"
              autoComplete="current-password"
              placeholder="كلمة المرور"
              aria-label="كلمة المرور لتأكيد الحذف"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              disabled={busy}
              dir="ltr"
              style={{ padding: '11px 14px' }}
            />
          )}
          {/* الشريط السفلي يختفي أثناء الكتابة. لو فقد الحقل تركيزه لحظة الضغط لعاد الشريط وتحرك الزر فضاعت الضغطة */}
          <div className={styles.confirmActions} onMouseDown={(event) => event.preventDefault()}>
            <button type="submit" className={styles.btnDangerSolid} disabled={busy}>
              {busy ? <span className={styles.spinner} role="status" aria-hidden="true" /> : <FiTrash2 />}
              <span>{busy ? 'جارٍ حذف الحساب...' : 'نعم، احذف حسابي نهائيًا'}</span>
            </button>
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => { setConfirming(false); setPassword(''); setError(''); }}
              disabled={busy}
            >
              <span>إلغاء</span>
            </button>
          </div>
        </form>
      )}
      <FeedbackAlert feedback={error ? { type: 'error', text: error } : null} />
    </div>
  );
};
