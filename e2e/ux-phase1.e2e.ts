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

/**
 * ينقل الصفحة فورًا وينتظر ثباتها. الموقع يمرّر بنعومة، فلمسة أثناء الحركة تقع على إحداثي قديم،
 * وتمرير سابق لم ينته قد يزيح الموضع بعد ضبطه.
 */
async function settleScroll(page: Page, place: () => Promise<void>): Promise<void> {
  const settled = async (): Promise<boolean> => {
    await place();
    const before = await page.evaluate(() => window.scrollY);
    await page.waitForTimeout(150);
    return Math.abs(await page.evaluate(() => window.scrollY) - before) < 1;
  };
  await expect.poll(settled).toBe(true);
}
const scrollToY = (page: Page, top: number): Promise<void> => settleScroll(page, () => page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), top));

/** سحب أفقي حقيقي بالإصبع يبدأ من منتصف العنصر */
async function swipeFrom(page: Page, target: Locator, dx: number): Promise<void> {
  await settleScroll(page, () => target.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' })));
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

test.describe('ع١٠ وع١١ وع١٣: أول شاشة للقراءة', () => {
  test.use({ viewport: { width: 360, height: 740 } });
  test.beforeEach(({ context }) => seed(context));

  const toolbar = (page: Page): Locator => page.getByRole('region', { name: 'شريط أدوات القراءة' });
  const bodyText = (page: Page): Locator => page.locator('[data-reading-text]');
  /** موضع أول سطر من المتن بعد استقرار حركة الدخول */
  const firstLineTop = async (page: Page): Promise<number> => {
    await page.waitForTimeout(700);
    return bodyText(page).evaluate((el) => el.firstElementChild!.getBoundingClientRect().top);
  };

  // 7 و11 أطول العناوين، و67 باب من 13 مسألة. المسائل ذات الملحوظة (62 و70 و72 و75 و87) مستثناة عمدًا
  for (const id of [1, 5, 7, 11, 67]) {
    test(`المسألة ${id}: أول سطر في أعلى 400 بكسل والمتن مفتوح كاملًا`, async ({ page }) => {
      await openLesson(page, id);
      expect(await firstLineTop(page)).toBeLessThanOrEqual(400);
      const clipped = await bodyText(page).evaluate((el) => {
        const last = el.lastElementChild!.getBoundingClientRect().bottom;
        for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
          if (getComputedStyle(box).overflowY !== 'visible' && box.getBoundingClientRect().bottom < last - 1) return true;
        }
        return false;
      });
      expect(clipped).toBe(false);
    });
  }

  test('تلميح حجم الخط في أول زيارة أسفل الشاشة ولا يدفع النص', async ({ page }) => {
    await openLesson(page, 5);
    const without = await firstLineTop(page);
    await page.evaluate(() => localStorage.removeItem('fqh_reading_font_hint_seen'));
    await page.reload();
    const hint = page.getByText('لتكبير الخط', { exact: false });
    await expect(hint).toBeVisible({ timeout: 30_000 });
    expect(Math.abs(await firstLineTop(page) - without)).toBeLessThanOrEqual(1);
    expect((await hint.boundingBox())!.y).toBeGreaterThan(370);
  });

  test('الجرس والمظهر يختفيان أثناء القراءة ويعودان بعدها', async ({ page }) => {
    await openLesson(page, 5);
    const bell = page.getByRole('button', { name: 'فتح الإشعارات' });
    await expect(bell).toBeHidden();
    await page.getByRole('button', { name: 'العودة لفهرس المسائل' }).click();
    await expect(bell).toBeVisible();
  });

  test('أهداف اللمس: 40 بكسل للأزرار و32 لنقاط الباب', async ({ page }) => {
    const sizes = (target: Locator) => target.evaluateAll((list) => list.filter((el) => el.getClientRects().length > 0).map((el) => {
      const { width, height } = el.getBoundingClientRect();
      return { name: el.getAttribute('aria-label') ?? el.textContent!.trim(), smallest: Math.min(width, height) };
    }));
    await openLesson(page, 1);
    const buttons = [
      ...await sizes(toolbar(page).locator('button:not([role="tab"])')),
      ...await sizes(page.getByRole('button', { name: /الشرح \(الترويسة\)|عرض الشرح كاملًا|أتممت، والتالية|طباعة الباب كاملاً/ })),
    ];
    expect(buttons.map((button) => button.name)).toEqual([
      'العودة لفهرس المسائل', 'شجرة الفقه', 'تصغير الخط', 'تكبير الخط', 'حفظ في المفضلة',
      'توسيع الشرح (الترويسة)', 'أتممت، والتالية', 'طباعة الباب كاملاً',
    ]);
    expect(buttons.filter((button) => button.smallest < 40)).toEqual([]);

    await openLesson(page, 67);
    const dots = await sizes(toolbar(page).getByRole('tab'));
    expect(dots).toHaveLength(13);
    expect(dots.filter((dot) => dot.smallest < 32)).toEqual([]);
  });

  test('باب طويل: المسألة الحالية ظاهرة بين النقاط، وتمرير النقاط لا يقلّب المسألة، والضغط ينقل', async ({ page }) => {
    await openLesson(page, 79);
    const dots = toolbar(page).getByRole('tab');
    await expect(dots.and(page.locator('[aria-selected="true"]'))).toBeInViewport({ ratio: 0.9 });
    const url = page.url();
    await swipeFrom(page, toolbar(page).getByRole('tablist'), 120);
    await page.waitForTimeout(500);
    expect(page.url()).toBe(url);
    const target = dots.and(page.locator('[aria-selected="false"]')).last();
    await target.click();
    await expect(page).not.toHaveURL(url);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('«أتممت، والتالية» تعلّم المسألة وتنقل إلى التالية من أولها', async ({ page }) => {
    await openLesson(page, 5);
    await page.getByRole('button', { name: 'أتممت، والتالية' }).click();
    await expect(page).toHaveURL(/#\/lesson\/6$/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('guest_readLessons'))).toContain('5');
    await page.goBack();
    await expect(page.getByRole('button', { name: 'إلغاء التعليم كمقروءة' })).toBeVisible();
  });

  test('شريط العنوان المثبت لا يبقى ظاهرًا في أول المسألة التالية', async ({ page }) => {
    await openLesson(page, 5);
    await page.getByRole('button', { name: /الانتقال إلى المسألة التالية/ }).click();
    await expect(page).toHaveURL(/#\/lesson\/6$/);
    await page.waitForTimeout(900);
    await expect(toolbar(page)).not.toHaveClass(/is-scrolled/);
    await scrollToY(page, 600);
    await expect(toolbar(page)).toHaveClass(/is-scrolled/);
    await scrollToY(page, 0);
    await expect(toolbar(page)).not.toHaveClass(/is-scrolled/);
  });
});

test.describe('ع١ وح٣: أكمل القراءة', () => {
  test.beforeEach(({ context }) => seed(context));

  const paragraph = (page: Page, index: number): Locator => page.locator('[data-reading-text] > *').nth(index);
  const readUntilThird = async (page: Page): Promise<void> => {
    await openLesson(page, 5);
    await page.waitForTimeout(600);
    await paragraph(page, 2).evaluate((el) => window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 120, behavior: 'instant' }));
    await page.waitForTimeout(800);
  };
  const glow = (page: Page): Promise<number> => paragraph(page, 2).evaluate((el) => el.getAnimations()
    .filter((animation) => (animation.effect as KeyframeEffect).getKeyframes().some((frame) => 'backgroundColor' in frame)).length);
  const resumeCard = (page: Page): Locator => page.getByRole('button', { name: /أكمل القراءة/ });

  test('من قرأ حتى الفقرة الثالثة يعود إليها بضغطة واحدة بلا علامة وقوف', async ({ page }) => {
    await readUntilThird(page);
    await page.goto('/#/hero');
    await page.reload();
    await expect(resumeCard(page)).toContainText('المسألة الخامسة', { timeout: 30_000 });
    await expect(page.getByText('جديد هنا؟')).toHaveCount(0);

    await resumeCard(page).click();
    await expect(page).toHaveURL(/#\/lesson\/5$/);
    await expect(paragraph(page, 2)).toBeInViewport();
    // أول فقرة ظاهرة تحت الشريط المثبت، وتُضاء مرة واحدة
    const top = () => paragraph(page, 2).evaluate((el) => el.getBoundingClientRect().top - document.querySelector('.reading-header-toolbar')!.getBoundingClientRect().bottom);
    await expect.poll(top).toBeGreaterThanOrEqual(0);
    expect(await top()).toBeLessThan(60);
    expect(await glow(page)).toBe(1);
    await expect.poll(() => glow(page)).toBe(0);

    // فتحها مجددًا لا يزحزح الموضع المحفوظ
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('last_read_v1_guest')!).paragraph)).toBe(2);
  });

  test('تقليل الحركة: علامة جانبية ثابتة بلا وميض', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await readUntilThird(page);
    await page.goto('/#/hero');
    await resumeCard(page).click();
    await expect.poll(() => paragraph(page, 2).evaluate((el) => (el as HTMLElement).style.boxShadow)).not.toBe('');
    expect(await glow(page)).toBe(0);
  });

  test('علامة الوقوف تبقى باسمها بجانب «أكمل القراءة»', async ({ page }) => {
    await openLesson(page, 9);
    await page.getByTitle('حفظ أو إزالة علامة الوقوف لهذا الكتاب').click();
    await readUntilThird(page);
    await page.goto('/#/hero');
    await expect(resumeCard(page)).toContainText('المسألة الخامسة');
    await expect(page.getByRole('button', { name: /متابعة من آخر وقفة/ })).toContainText('آنية الكفار');
  });
});

test.describe('أكمل القراءة من داخل الشرح (explanation)', () => {
  test.beforeEach(({ context }) => seed(context));

  const explained = (page: Page, index: number): Locator => page.locator('.explanation-card p').nth(index);
  const underToolbar = (target: Locator): Promise<number> => target.evaluate((el) =>
    el.getBoundingClientRect().top - document.querySelector('.reading-header-toolbar')!.getBoundingClientRect().bottom);
  const glowing = (target: Locator): Promise<number> => target.evaluate((el) => el.getAnimations()
    .filter((animation) => (animation.effect as KeyframeEffect).getKeyframes().some((frame) => 'backgroundColor' in frame)).length);
  const resumeCard = (page: Page): Locator => page.getByRole('button', { name: /أكمل القراءة/ });

  /** يفتح الشرح المطوي ويتوقف عند فقرته السادسة */
  async function stopInsideExplanation(page: Page): Promise<void> {
    await openLesson(page, 3);
    await page.getByRole('button', { name: /عرض الشرح كاملاً/ }).click();
    await settleScroll(page, () => explained(page, 5).evaluate((el) => window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 120, behavior: 'instant' })));
    await page.waitForTimeout(800);
  }

  test('explanation: من توقف داخل شرح الشيخ يعود إلى فقرته لا إلى آخر المتن', async ({ page }) => {
    await stopInsideExplanation(page);
    await page.goto('/#/hero');
    await page.reload();
    await resumeCard(page).click({ timeout: 30_000 });
    await expect(page).toHaveURL(/#\/lesson\/3$/);

    await expect.poll(() => glowing(explained(page, 5))).toBe(1);
    await expect(explained(page, 5)).toBeInViewport();
    expect(await underToolbar(explained(page, 5))).toBeGreaterThanOrEqual(0);
    expect(await underToolbar(explained(page, 5))).toBeLessThan(60);
    await expect.poll(() => glowing(explained(page, 5))).toBe(0);

    // الاستئناف لا يزحزح الموضع: البطاقة تفتح الفقرة نفسها مرة ثانية
    await page.waitForTimeout(800);
    await page.goto('/#/hero');
    await resumeCard(page).click();
    await expect.poll(() => glowing(explained(page, 5))).toBe(1);
  });

  test('explanation: تقليل الحركة يعطي علامة جانبية ثابتة ظاهرة بلا وميض', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await stopInsideExplanation(page);
    await page.goto('/#/hero');
    await resumeCard(page).click();
    await expect.poll(() => explained(page, 5).evaluate((el) => (el as HTMLElement).style.boxShadow)).not.toBe('');
    expect(await glowing(explained(page, 5))).toBe(0);
    // العلامة خارج حافة الفقرة: أي إطار يقص ما حوله كان سيخفيها
    expect(await explained(page, 5).evaluate((el) => {
      const edge = el.getBoundingClientRect().right + 9;
      for (let box = el.parentElement; box && !box.classList.contains('explanation-card'); box = box.parentElement) {
        if (getComputedStyle(box).overflowX !== 'visible' && box.getBoundingClientRect().right < edge) return false;
      }
      return true;
    })).toBe(true);
  });

  test('explanation: العودة إلى المتن تحفظ موضع المتن، والرابط المباشر يفتح من الأول والشرح مطوي', async ({ page }) => {
    await stopInsideExplanation(page);
    await page.goto('/#/books');
    await expect(noteBox(page)).toHaveCount(0);
    await openLesson(page, 3);
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole('button', { name: /عرض الشرح كاملاً/ })).toBeAttached();

    const text = page.locator('[data-reading-text] > *').nth(1);
    await settleScroll(page, () => text.evaluate((el) => window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 120, behavior: 'instant' })));
    await page.waitForTimeout(800);
    await page.goto('/#/hero');
    await resumeCard(page).click();
    await expect.poll(() => glowing(text)).toBe(1);
  });
});

test.describe('ع١٥ وع١٦: رسائل الزائر ومكانه بعد الدخول', () => {
  test.beforeEach(({ context }) => seed(context));

  test('تغيير المظهر لا يطلب تسجيل الدخول، ويبقى بعد إعادة التحميل', async ({ page }) => {
    await page.goto('/#/books');
    const themeButton = page.getByRole('button', { name: /تبديل المظهر/ });
    await expect(themeButton).toBeVisible({ timeout: 30_000 });
    const before = await page.evaluate(() => document.documentElement.dataset.theme);
    await themeButton.click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(before);
    await page.waitForTimeout(300);
    expect(await page.locator('.guest-pop').count()).toBe(0); // فورًا: التنبيه يختفي وحده بعد ثوانٍ فيخدع الانتظار
    const after = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.reload();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(after);
  });

  test('حفظ الزائر يقول إنه تم على جهازه', async ({ page }) => {
    await openLesson(page, 5);
    await page.getByRole('button', { name: 'حفظ في المفضلة' }).click();
    await expect(page.locator('.guest-pop')).toContainText('حُفظ على جهازك، وسجّل للمزامنة');
    await expect(page.locator('.guest-pop')).not.toContainText('يلزم');
  });

  // خادم دخول وهمي: لا يصل أي طلب إلى مشروع Firebase الحقيقي
  const UID = 'fakeUidForUxPhase1';
  async function fakeAuth(context: BrowserContext): Promise<void> {
    const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const idToken = `${part({ alg: 'none' })}.${part({ sub: UID, user_id: UID, iat: now, exp: now + 3600, auth_time: now })}.x`;
    const user = { localId: UID, email: 'fake-reader@example.com', providerUserInfo: [{ providerId: 'password', email: 'fake-reader@example.com', rawId: 'fake-reader@example.com' }] };
    await context.route(/identitytoolkit\.googleapis\.com/, (route) => route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      body: JSON.stringify(route.request().url().includes('accounts:lookup') ? { users: [user] } : { ...user, idToken, refreshToken: 'fake', expiresIn: '3600' }),
    }));
  }

  for (const kind of ['إنشاء حساب جديد', 'الدخول بحساب موجود']) {
    test(`${kind} من داخل مسألة: يبقى القارئ في مكانه بمسودته، والشرائح تنتظر الرئيسية`, async ({ page, context }) => {
      await fakeAuth(context);
      await openLesson(page, 5);
      await noteBox(page).fill('كتبتها قبل التسجيل');
      await scrollToY(page, 600);
      await page.getByRole('button', { name: 'حفظ في المفضلة' }).click();

      await page.locator('.guest-pop-btn').click();
      const dialog = page.getByRole('dialog', { name: /تسجيل الدخول|إنشاء حساب/ });
      if (kind === 'إنشاء حساب جديد') await dialog.getByRole('button', { name: /أنشئ|إنشاء حساب|سجّل الآن|حساب جديد/ }).click();
      await dialog.getByLabel('البريد الإلكتروني').fill('fake-reader@example.com');
      await dialog.getByLabel('كلمة المرور', { exact: true }).fill('fake-password');
      await dialog.locator('button[type="submit"]').click();
      await expect(dialog).toHaveCount(0);

      await page.waitForTimeout(1500);
      expect(page.url()).toMatch(/#\/lesson\/5$/);
      await expect(noteBox(page)).toHaveValue('كتبتها قبل التسجيل');
      expect(Math.abs(await page.evaluate(() => window.scrollY) - 600)).toBeLessThan(80);
      const slides = page.getByRole('dialog', { name: 'أهلاً بك في يَسِّر' });
      expect(await slides.count()).toBe(0);

      await page.getByRole('button', { name: 'الرئيسة' }).click();
      await expect(slides).toBeVisible();
    });
  }
});
