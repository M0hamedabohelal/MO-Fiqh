import { test, expect, devices, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { lessonsData } from '../src/data/lessons';

// حذف الحساب واستعادة كلمة المرور في متصفح حقيقي، بخادم وهمي كامل.
// كل طلب إلى Google يُعترض هنا، فلا يصل إلى المشروع الحقيقي حساب ولا بيانات.
const EMAIL = 'fake-reader@example.com';
const UID = 'fakeUidForE2eOnly000000000001';
const DONE = 'تم حذف حسابك';

interface Backend { calls: string[]; docs: string[]; marker: string | null; failDelete: boolean; resetStatus: number }

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
const fakeToken = (): string => {
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'none' })}.${b64({ sub: UID, user_id: UID, iat: now, exp: now + 3600, auth_time: now })}.x`;
};
const reply = (route: Route, body: unknown, status = 200) => route.fulfill({
  status, contentType: 'application/json', body: JSON.stringify(body),
  headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
});

async function openWithFakeBackend(browser: Browser): Promise<{ context: BrowserContext; page: Page; backend: Backend }> {
  const backend: Backend = { calls: [], docs: ['data/library', 'data/visits', 'stopMarksV2/book'], marker: null, failDelete: false, resetStatus: 200 };
  const context = await browser.newContext({ ...devices['Pixel 7'], locale: 'ar-EG', serviceWorkers: 'block' });
  // المحتوى من الكاش المحلي: قاعدة البيانات الحقيقية غير متصلة في هذه الاختبارات عمدًا
  await context.addInitScript((lessons) => {
    localStorage.setItem('content_lessons_cache_v1', JSON.stringify({ at: Date.now(), lessons }));
    localStorage.setItem('fqh_onboarding_done', 'true');
  }, lessonsData);
  await context.route(/googleapis\.com|googletagmanager\.com|google-analytics\.com/, async (route) => {
    const request = route.request();
    const url = request.url();
    if (request.method() === 'OPTIONS') return reply(route, {});
    const session = { idToken: fakeToken(), refreshToken: 'fake', localId: UID, email: EMAIL, expiresIn: '3600' };
    if (url.includes('accounts:signInWithPassword')) {
      if (request.postDataJSON().password !== 'right-password') return reply(route, { error: { code: 400, message: 'INVALID_LOGIN_CREDENTIALS' } }, 400);
      return reply(route, session);
    }
    if (url.includes('accounts:lookup')) return reply(route, { users: [{ localId: UID, email: EMAIL, providerUserInfo: [{ providerId: 'password', email: EMAIL, rawId: EMAIL }] }] });
    if (url.includes('securetoken')) return reply(route, { id_token: fakeToken(), refresh_token: 'fake', expires_in: '3600', user_id: UID });
    if (url.includes('accounts:sendOobCode')) {
      backend.calls.push('reset');
      return backend.resetStatus === 200 ? reply(route, { email: EMAIL }) : reply(route, { error: { code: 400, message: 'EMAIL_NOT_FOUND' } }, 400);
    }
    if (url.includes('accounts:delete')) { backend.calls.push('delete-user'); return reply(route, {}); }
    if (url.includes(`/accountDeletions/${UID}`)) {
      return backend.marker ? reply(route, { fields: { expireAt: { timestampValue: backend.marker } } }) : reply(route, {}, 404);
    }
    if (url.endsWith(`/users/${UID}:runQuery`)) return reply(route, backend.docs.map((name) => ({ document: { name } })));
    if (url.endsWith('/documents:commit')) {
      const write = request.postDataJSON().writes[0];
      if (write.update) {
        backend.calls.push('marker');
        backend.marker = write.update.fields.expireAt.timestampValue;
        return reply(route, {});
      }
      if (backend.failDelete) return route.abort('connectionreset');
      backend.calls.push('delete-data');
      backend.docs = [];
      return reply(route, {});
    }
    return route.abort();
  });
  return { context, page: await context.newPage(), backend };
}

async function openLogin(page: Page): Promise<void> {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: /ترقية الحساب/ }).click({ timeout: 30_000 });
  await expect(page.getByRole('dialog', { name: /تسجيل الدخول/ })).toBeVisible();
}

async function signInAndOpenDeletion(page: Page): Promise<void> {
  await openLogin(page);
  await page.getByLabel('البريد الإلكتروني').fill(EMAIL);
  await page.getByLabel('كلمة المرور', { exact: true }).fill('right-password');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /تسجيل الدخول/ })).toHaveCount(0);
  await page.goto('/#/settings');
  const header = page.locator('button[data-group-id="account"]');
  await expect(header).toBeVisible({ timeout: 30_000 });
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
  await page.getByRole('button', { name: 'حذف حسابي نهائيًا' }).click();
}

/** ضغطة فأرة عادية والحقل ما زال مركّزًا: تكشف أي حركة للزر بين الضغط والرفع */
async function confirmDeletion(page: Page, password: string): Promise<void> {
  await page.getByLabel('كلمة المرور لتأكيد الحذف').fill(password);
  await page.getByRole('button', { name: 'نعم، احذف حسابي نهائيًا' }).click();
}

const localKeys = (page: Page) => page.evaluate((uid) => Object.keys(localStorage).filter((key) => key.includes(uid)), UID);

test.describe('الحساب', () => {
  test('a1) حذف الحساب من الإعدادات: هوية خاطئة لا تحذف، والصحيحة تحذف بالترتيب وتنظف الجهاز', async ({ browser }) => {
    const { context, page, backend } = await openWithFakeBackend(browser);
    try {
      await signInAndOpenDeletion(page);
      await confirmDeletion(page, 'wrong-password');
      await expect(page.getByText('كلمة المرور غير صحيحة. لم يُحذف أي شيء.')).toBeVisible();
      expect(backend.calls).toEqual([]);
      expect((await localKeys(page)).length).toBeGreaterThan(0);

      await confirmDeletion(page, 'right-password');
      await expect(page).toHaveURL(/\/delete-account\/#done/, { timeout: 30_000 });
      await expect(page.getByRole('heading', { name: new RegExp(`^${DONE}`) })).toBeVisible();
      expect(backend.calls).toEqual(['marker', 'delete-data', 'delete-data', 'delete-user']);
      expect(await localKeys(page)).toEqual([]);

      await page.getByRole('link', { name: /افتح في الموقع التفاعلي/ }).click();
      await page.goto('/#/settings');
      await expect(page.getByText('حساب زائر')).toBeVisible({ timeout: 30_000 });
    } finally {
      await context.close();
    }
  });

  test('a2) فشل في منتصف الحذف: رسالة بالمهلة، ثم تنجح إعادة المحاولة', async ({ browser }) => {
    const { context, page, backend } = await openWithFakeBackend(browser);
    try {
      await signInAndOpenDeletion(page);
      backend.failDelete = true;
      await confirmDeletion(page, 'right-password');
      const message = page.getByText(/لم يكتمل حذف الحساب/);
      await expect(message).toContainText('الحفظ السحابي متوقف على كل أجهزتك حتى تنتهي مهلة الحذف');
      await expect(message).toContainText('إعادة محاولة الحذف في أي وقت');
      await expect(page.getByText('استئناف المزامنة السحابية')).toHaveCount(0);
      expect(backend.calls).toEqual(['marker']);

      backend.failDelete = false;
      await confirmDeletion(page, 'right-password');
      await expect(page).toHaveURL(/\/delete-account\/#done/, { timeout: 30_000 });
      expect(backend.calls).toEqual(['marker', 'delete-data', 'delete-data', 'delete-user']);
    } finally {
      await context.close();
    }
  });

  test('a3) نسيت كلمة المرور: بريد مسجل وغير مسجل يريان الرسالة نفسها', async ({ browser }) => {
    const { context, page, backend } = await openWithFakeBackend(browser);
    try {
      await openLogin(page);
      const reset = page.getByRole('button', { name: 'نسيت كلمة المرور؟' });
      const notice = page.getByRole('dialog').getByRole('status').filter({ hasText: 'إن كان هذا البريد' });
      await reset.click();
      expect(backend.calls).toEqual([]);
      const texts: string[] = [];
      for (const status of [200, 400]) {
        backend.resetStatus = status;
        await page.getByLabel('البريد الإلكتروني').fill(`reader-${status}@example.com`);
        await reset.click();
        await expect.poll(() => backend.calls.length).toBe(texts.length + 1);
        await expect(notice).toBeVisible();
        texts.push(await notice.innerText());
      }
      expect(texts[1]).toBe(texts[0]);
    } finally {
      await context.close();
    }
  });

  test('a4) صفحة طلب الحذف تُفتح من سياسة الخصوصية بلا تسجيل دخول، ورسالة النجاح لا تظهر إلا بعد الحذف', async ({ page }) => {
    await page.goto('/privacy/');
    await expect(page.locator('body')).toContainText('سجل الأخطاء التقنية');
    await expect(page.locator('body')).toContainText('علامة حذف');
    await expect(page.locator('body')).toContainText('نحو 90 يومًا');
    await page.getByRole('link', { name: 'صفحة حذف الحساب والبيانات' }).click();
    await expect(page).toHaveURL(/\/delete-account\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'حذف الحساب والبيانات' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'support@fqh.me' })).toHaveAttribute('href', /^mailto:support@fqh\.me\?subject=/);
    await expect(page.locator('#done')).toBeHidden();
    await expect(page.locator('#done-device')).toBeHidden();
  });
});
