import type { AccountDeletionError } from './deleteAccount';

const NOTHING_DELETED = 'لم يُحذف أي شيء.';

const REAUTH_MESSAGES: Record<string, string> = {
  'auth/wrong-password': 'كلمة المرور غير صحيحة.',
  'auth/invalid-credential': 'كلمة المرور غير صحيحة.',
  'auth/missing-password': 'اكتب كلمة المرور أولًا.',
  'auth/user-mismatch': 'اخترت حساب Google مختلفًا عن حسابك الحالي.',
  'auth/popup-closed-by-user': 'أُغلقت نافذة Google قبل التأكيد.',
  'auth/cancelled-popup-request': 'أُغلقت نافذة Google قبل التأكيد.',
  'auth/popup-blocked': 'حجب المتصفح نافذة Google. اسمح بالنوافذ المنبثقة ثم أعد المحاولة.',
  'auth/too-many-requests': 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.',
};

/** متى يعود الحفظ السحابي. القاعدة تزيل العلامة خلال يوم من انتهائها، لا لحظة انتهائها */
export function syncReturnText(blockedUntil: number, now = Date.now()): string {
  if (blockedUntil <= now) return 'انتهت مهلة الحذف، ويعود الحفظ السحابي خلال يوم تقريبًا';
  const date = new Date(blockedUntil).toLocaleString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric' });
  return `الحفظ السحابي متوقف على كل أجهزتك حتى تنتهي مهلة الحذف (${date})، وقد يتأخر رجوعه يومًا بعدها`;
}

export function deletionErrorText(error: unknown): string {
  const { stage, code, blockedUntil } = (error ?? {}) as Partial<AccountDeletionError>;
  if (stage === 'reauth') {
    return `${REAUTH_MESSAGES[code ?? ''] ?? 'تعذّر تأكيد هويتك. تحقّق من الاتصال ثم أعد المحاولة.'} ${NOTHING_DELETED}`;
  }
  if ((stage === 'data' || stage === 'auth') && blockedUntil) {
    const what = stage === 'auth'
      ? 'حُذفت بياناتك السحابية، لكن تعذّر حذف الحساب نفسه.'
      : 'لم يكتمل حذف الحساب، وربما حُذف بعض بياناتك السحابية.';
    return `${what} ${syncReturnText(blockedUntil)}. حسابك ما زال يعمل، ويمكنك إعادة محاولة الحذف في أي وقت.`;
  }
  return `تعذّر بدء الحذف. ${NOTHING_DELETED} حسابك يعمل كالمعتاد. تحقّق من الاتصال ثم أعد المحاولة.`;
}
