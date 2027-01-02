import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { lessonsData } from '../src/data/lessons';

// المرحلة الأولى من تحسين التجربة: «لا يضيع مكانك ولا كلامك».
// المحتوى من كاش مزروع وكل طلب إلى Google مقطوع، فلا تُستهلك قراءة واحدة من حصة Firestore.

async function seed(context: BrowserContext, storage: Record<string, string> = {}): Promise<void> {
  await context.route(/googleapis\.com|googletagmanager\.com|google-analytics\.com|img\.youtube\.com/, (route) => route.abort());
  await context.addInitScript(({ lessons, items }) => {
    if (sessionStorage.getItem('e2e_seeded')) return;
    sessionStorage.setItem('e2e_seeded', '1');
    localStorage.setItem('content_lessons_cache_v1', JSON.stringify({ at: Date.now(), lessons }));
    localStorage.setItem('fqh_reading_font_hint_seen', 'true');
    for (const [key, value] of Object.entries(items)) localStorage.setItem(key, value);
  }, { lessons: lessonsData, items: storage });
}

const noteBox = (page: Page): Locator => page.getByRole('textbox', { name: 'ملاحظاتك حول هذه المسألة' });

async function openLesson(page: Page, id: number): Promise<void> {
  await page.goto(`/#/lesson/${id}`);
  await expect(noteBox(page)).toBeAttached({ timeout: 30_000 });
  await expect(page.getByText('دراسة وتدبر').filter({ visible: true })).toHaveCount(0);
}

/** سحب أفقي حقيقي بالإصبع يبدأ من منتصف العنصر */
async function swipeFrom(page: Page, target: Locator, dx: number): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2 - dx / 2;
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 8, y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test.describe('ع٨: السحب والمسودة', () => {
  test.beforeEach(({ context }) => seed(context));

  test('سحب شريط الصوت لا يغيّر المسألة', async ({ page }) => {
    await openLesson(page, 1);
    await swipeFrom(page, page.getByRole('slider', { name: 'شريط تقدم المسألة' }), -120);
    await page.waitForTimeout(500);
    expect(page.url()).toMatch(/#\/lesson\/1$/);
  });

  test('السحب داخل خانة الملاحظة لا يغيّر المسألة', async ({ page }) => {
    await openLesson(page, 5);
    await swipeFrom(page, noteBox(page), -120);
    await page.waitForTimeout(500);
    expect(page.url()).toMatch(/#\/lesson\/5$/);
  });

  test('السحب على نص المسألة ما زال يقلّبها في الاتجاه نفسه', async ({ page }) => {
    await openLesson(page, 5);
    await swipeFrom(page, page.locator('.reading-lesson-title'), -120);
    await expect(page).toHaveURL(/#\/lesson\/6$/);
  });

  test('مسودة الملاحظة تبقى بعد الانتقال وإعادة التحميل، وتُمسح بعد الحفظ', async ({ page }) => {
    await openLesson(page, 5);
    await noteBox(page).fill('مسودة لم أحفظها');
    await openLesson(page, 6);
    await expect(noteBox(page)).toHaveValue('');
    await openLesson(page, 5);
    await expect(noteBox(page)).toHaveValue('مسودة لم أحفظها');
    await page.reload();
    await expect(noteBox(page)).toHaveValue('مسودة لم أحفظها', { timeout: 30_000 });

    await page.getByRole('button', { name: 'حفظ الملاحظات' }).click();
    await expect(page.getByText(/تم الحفظ/)).toBeVisible();
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('note_draft_')))).toEqual([]);
    await page.reload();
    await expect(noteBox(page)).toHaveValue('مسودة لم أحفظها', { timeout: 30_000 });
  });
});

test.describe('ع٩: زر الرجوع يغلق النافذة المفتوحة', () => {
  test.beforeEach(async ({ context }) => {
    await seed(context);
    // مراقب المتصفح الأصلي مع الاحتفاظ بمثيلاته: requestClose() هو ما يطلقه زر الرجوع في أندرويد
    await context.addInitScript(() => {
      const scope = window as unknown as { CloseWatcher: new () => { requestClose(): void }; watchers: Array<{ requestClose(): void }> };
      const Native = scope.CloseWatcher;
      scope.watchers = [];
      scope.CloseWatcher = class extends Native { constructor() { super(); scope.watchers.push(this); } };
    });
  });

  const overlays: Array<[string, (page: Page) => Promise<void>, string | RegExp]> = [
    ['البحث', (page) => page.getByRole('button', { name: 'بحث شامل' }).last().click(), 'البحث في المسائل'],
    ['شجرة الفقه', (page) => page.getByRole('button', { name: 'شجرة الفقه', exact: true }).click(), /شجرة الفقه/],
    ['المشاركة', (page) => page.getByRole('button', { name: 'مشاركة المسألة' }).click(), /المسألة الخامسة/],
    ['الدخول', async (page) => {
      await page.getByRole('button', { name: 'حفظ في المفضلة' }).click();
      await page.locator('.guest-pop-btn').click();
    }, /تسجيل الدخول/],
  ];

  for (const [name, open, dialogName] of overlays) {
    test(`${name}: يُغلق ويبقى القارئ في مسألته`, async ({ page }) => {
      await openLesson(page, 5);
      await open(page);
      const dialog = page.getByRole('dialog', { name: dialogName });
      await expect(dialog).toBeVisible();
      await page.evaluate(() => (window as unknown as { watchers: Array<{ requestClose(): void }> }).watchers.pop()?.requestClose());
      await expect(dialog).toHaveCount(0, { timeout: 5_000 });
      expect(page.url()).toMatch(/#\/lesson\/5$/);
    });
  }
});
