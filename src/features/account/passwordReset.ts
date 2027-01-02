import type { Auth } from 'firebase/auth';
import type * as AuthModNs from 'firebase/auth';
import { getAuthModule } from '../../firebase/config';

export const RESET_SENT_MESSAGE =
  'إن كان هذا البريد مسجلًا لدينا فستصلك رسالة لتعيين كلمة مرور جديدة خلال دقائق. لم تجدها؟ راجع البريد غير المرغوب فيه أو أعد المحاولة لاحقًا.';
const OFFLINE_MESSAGE = 'مشكلة في الاتصال بالإنترنت — تحقق من شبكتك.';

type AuthSource = () => Promise<{ auth: Auth; authMod: typeof AuthModNs }>;

/**
 * رد واحد محايد سواء كان البريد مسجلًا أم لا، حتى لا تكشف الشاشة من له حساب.
 * وحده انقطاع الشبكة يظهر كخطأ: لا يتعلق بالبريد، وبدونه ينتظر المستخدم رسالة لم تُطلب.
 */
export async function requestPasswordReset(
  email: string,
  source: AuthSource = getAuthModule,
): Promise<{ sent: boolean; message: string }> {
  try {
    const { auth, authMod } = await source();
    auth.languageCode = 'ar';
    await authMod.sendPasswordResetEmail(auth, email.trim());
  } catch (error) {
    if ((error as { code?: string })?.code === 'auth/network-request-failed') {
      return { sent: false, message: OFFLINE_MESSAGE };
    }
  }
  return { sent: true, message: RESET_SENT_MESSAGE };
}
