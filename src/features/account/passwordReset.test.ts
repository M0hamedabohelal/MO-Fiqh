import { describe, expect, it, vi } from 'vitest';
import type { Auth } from 'firebase/auth';
import type * as AuthModNs from 'firebase/auth';

vi.mock('../../firebase/config', () => ({ getAuthModule: vi.fn() }));
import { requestPasswordReset, RESET_SENT_MESSAGE } from './passwordReset';

const run = (send: () => Promise<void>, email = 'a@example.com') => {
  const auth = {} as Auth;
  const sendPasswordResetEmail = vi.fn<(...args: unknown[]) => Promise<void>>(send);
  const source = async () => ({ auth, authMod: { sendPasswordResetEmail } as unknown as typeof AuthModNs });
  return { result: requestPasswordReset(email, source), auth, sendPasswordResetEmail };
};
const rejectWith = (code: string) => () => Promise.reject(Object.assign(new Error(code), { code }));

describe('استعادة كلمة المرور', () => {
  it('يطلب رسالة عربية للبريد بعد حذف الفراغات', async () => {
    const { result, auth, sendPasswordResetEmail } = run(async () => {}, '  a@example.com ');
    expect(await result).toEqual({ sent: true, message: RESET_SENT_MESSAGE });
    expect(auth.languageCode).toBe('ar');
    expect(sendPasswordResetEmail).toHaveBeenCalledWith(auth, 'a@example.com');
  });

  it.each(['auth/user-not-found', 'auth/user-disabled', 'auth/too-many-requests', 'auth/invalid-email'])(
    '%s لا يغيّر الرسالة، فلا تكشف الشاشة وجود الحساب', async (code) => {
      expect(await run(rejectWith(code)).result).toEqual({ sent: true, message: RESET_SENT_MESSAGE });
    });

  it('انقطاع الشبكة يظهر كخطأ لأنه لا يتعلق بالبريد', async () => {
    const reply = await run(rejectWith('auth/network-request-failed')).result;
    expect(reply.sent).toBe(false);
    expect(reply.message).toContain('الاتصال');
  });
});
