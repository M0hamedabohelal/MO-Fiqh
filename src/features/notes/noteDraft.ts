// مسودة الملاحظة: ما كُتب ولم يُحفظ بعد. على الجهاز فقط، بلا أي كتابة سحابية.
import { safeGet, safeRemove, safeSet } from '../../utils/safeStorage';

/** معرّف الحساب، أو null للزائر. غياب القيمة يعني أن المسودات غير مفعّلة */
type DraftOwner = string | null | undefined;

// مفتاح الحساب يحمل معرّفه: لا يراه حساب آخر، ويمسحه حذف الحساب (clearLocalAccount)
const draftKey = (owner: string | null, lessonId: number | string): string => `note_draft_v1_${owner ?? 'guest'}_${lessonId}`;

/** المسودة المحفوظة أو null. ما كتبه الزائر ينتقل إلى حسابه بعد الدخول، كبقية مكتبته */
export function loadNoteDraft(owner: DraftOwner, lessonId: number | string): string | null {
  if (owner === undefined) return null;
  const own = safeGet(draftKey(owner, lessonId));
  if (own !== null || owner === null) return own;
  const guest = safeGet(draftKey(null, lessonId));
  if (guest !== null && safeSet(draftKey(owner, lessonId), guest)) safeRemove(draftKey(null, lessonId));
  return guest;
}

export function saveNoteDraft(owner: DraftOwner, lessonId: number | string, text: string): void {
  if (owner !== undefined) safeSet(draftKey(owner, lessonId), text);
}

/** يمسح المسودة. مع savedText لا يمسحها إلا إن كانت هي النص الذي حُفظ. يرجع false إن بقيت */
export function clearNoteDraft(owner: DraftOwner, lessonId: number | string, savedText?: string): boolean {
  if (owner === undefined) return true;
  const key = draftKey(owner, lessonId);
  const current = safeGet(key);
  if (savedText !== undefined && current !== null && current !== savedText) return false;
  safeRemove(key);
  return true;
}
