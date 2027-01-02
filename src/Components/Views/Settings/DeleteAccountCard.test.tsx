// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const deleteAccountOnThisDevice = vi.fn<(password: string) => Promise<void>>();
const getDeletionDeadline = vi.fn<() => Promise<number | null>>();
vi.mock('../../../features/account/deleteAccount', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../features/account/deleteAccount')>()),
  deleteAccountOnThisDevice: (password: string) => deleteAccountOnThisDevice(password),
  getDeletionDeadline: () => getDeletionDeadline(),
}));
vi.mock('../../../firebase/config', () => ({ isFirebaseConfigured: true, getFirestore: vi.fn(), getAuthModule: vi.fn() }));

import { AccountPrivacySection } from './AccountPrivacySection';
import { AccountDeletionError } from '../../../features/account/deleteAccount';
import type { LibrarySyncStatus } from '../../../hooks/useLibrarySync';

const account = (providerId: string) => ({ uid: 'u1', email: 'me@example.com', providerData: [{ providerId }] });
const show = (providerId = 'password', { paused = false, state = 'synced' as LibrarySyncStatus['state'] } = {}) => render(
  <AccountPrivacySection
    isOpen onToggle={() => {}} user={account(providerId)} isSyncPausedState={paused}
    syncStatus={{ state, lastSuccessAt: null }} onOpenAchievements={() => {}}
  />,
);
const openConfirm = () => fireEvent.click(screen.getByRole('button', { name: 'حذف حسابي نهائيًا' }));
const confirm = () => screen.getByRole('button', { name: 'نعم، احذف حسابي نهائيًا' });

describe('بطاقة حذف الحساب', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deleteAccountOnThisDevice.mockResolvedValue(undefined);
    getDeletionDeadline.mockResolvedValue(null);
  });
  afterEach(cleanup);

  it('تشرح ما يُحذف وما يبقى قبل أي خطوة، والإلغاء لا يحذف', () => {
    show();
    openConfirm();
    const form = screen.getByRole('form', { name: /سيُحذف حسابك نهائيًا/ });
    for (const text of ['المفضلة والملاحظات والفوائد', 'إصدارات سابقة', 'على هذا الجهاز', 'أجهزتك الأخرى', '90 يومًا']) {
      expect(form.textContent).toContain(text);
    }
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    expect(screen.queryByRole('form')).toBeNull();
    expect(deleteAccountOnThisDevice).not.toHaveBeenCalled();
  });

  it('حساب البريد يطلب كلمة المرور ويمررها، والضغط المتكرر لا يكرر الحذف', async () => {
    deleteAccountOnThisDevice.mockReturnValue(new Promise(() => {}));
    show();
    openConfirm();
    const input = screen.getByLabelText<HTMLInputElement>('كلمة المرور لتأكيد الحذف');
    expect(input.required).toBe(true);
    fireEvent.change(input, { target: { value: 'secret' } });
    fireEvent.submit(screen.getByRole('form'));
    fireEvent.submit(screen.getByRole('form'));
    await screen.findByText('جارٍ حذف الحساب...');
    expect(deleteAccountOnThisDevice.mock.calls).toEqual([['secret']]);
  });

  it('حساب Google لا يرى حقل كلمة مرور', () => {
    show('google.com');
    openConfirm();
    expect(screen.queryByLabelText('كلمة المرور لتأكيد الحذف')).toBeNull();
    expect(screen.getByRole('form').textContent).toContain('حساب Google نفسه');
  });

  it('كلمة مرور خاطئة: رسالة واضحة، والحقل يُفرَّغ، والمحاولة متاحة', async () => {
    deleteAccountOnThisDevice.mockRejectedValue(new AccountDeletionError('reauth', { code: 'auth/wrong-password' }));
    show();
    openConfirm();
    const input = screen.getByLabelText<HTMLInputElement>('كلمة المرور لتأكيد الحذف');
    fireEvent.change(input, { target: { value: 'bad' } });
    fireEvent.submit(screen.getByRole('form'));
    await screen.findByText('كلمة المرور غير صحيحة. لم يُحذف أي شيء.');
    expect(input.value).toBe('');
    expect((confirm() as HTMLButtonElement).disabled).toBe(false);
  });

  it('فشل في المنتصف: الرسالة كاملة، وزر الاستئناف يختفي لأنه لن يعمل، والإعادة متاحة', async () => {
    const until = Date.now() + 2 * 86_400_000;
    deleteAccountOnThisDevice.mockRejectedValue(new AccountDeletionError('data', {}, until));
    show('password', { paused: true });
    expect(screen.getByText('استئناف المزامنة السحابية')).toBeTruthy();
    openConfirm();
    fireEvent.submit(screen.getByRole('form'));
    const message = await screen.findByText(/لم يكتمل حذف الحساب/);
    expect(message.textContent).toMatch(/متوقف على كل أجهزتك حتى تنتهي مهلة الحذف .*إعادة محاولة الحذف في أي وقت/);
    expect(screen.queryByText('استئناف المزامنة السحابية')).toBeNull();
    expect((confirm() as HTMLButtonElement).disabled).toBe(false);
  });

  it('جهاز آخر أو فتح لاحق: يشرح الحذف الناقص بدل خطأ مزامنة غامض', async () => {
    getDeletionDeadline.mockResolvedValue(Date.now() + 86_400_000);
    show('password', { state: 'error' });
    await screen.findByText(/بدأ حذف هذا الحساب ولم يكتمل/);
    expect(screen.queryByText('مسح بياناتي السحابية')).toBeNull();
    expect(screen.getByRole('button', { name: 'حذف حسابي نهائيًا' })).toBeTruthy();
  });

  it('مزامنة سليمة: لا سؤال للخادم عن العلامة', async () => {
    show();
    await waitFor(() => expect(screen.getByText('حذف الحساب')).toBeTruthy());
    expect(getDeletionDeadline).not.toHaveBeenCalled();
  });
});
