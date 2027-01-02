import { test, expect, type Page } from '@playwright/test';
import { lessonsData } from '../src/data/lessons';

// نموذج «ظل الشاخص» (مسألتا الظهر والعصر). الملف مستقل: يُحذف مع النموذج إن لم يُعتمد.
const CHUNK = /\/assets\/AsrShadow-.*\.js$/;

test.beforeEach(async ({ context }) => {
  await context.addInitScript((lessons) => {
    localStorage.setItem('content_lessons_cache_v1', JSON.stringify({ at: Date.now(), lessons }));
    localStorage.setItem('fqh_reading_font_hint_seen', '1');
  }, lessonsData);
});

const scene = (page: Page) => page.getByRole('region', { name: /ظل الشاخص/ });
const slider = (page: Page) => page.getByRole('slider', { name: 'موضع الشمس' });

/** سحب بإصبع حقيقي (أحداث لمس من المتصفح) على عرض الشريط كله: من اليمين إلى اليسار */
async function dragAcross(page: Page): Promise<void> {
  const box = (await slider(page).boundingBox())!;
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
  await touch('touchStart', box.x + box.width - 8);
  for (let i = 1; i <= 40; i += 1) await touch('touchMove', box.x + box.width - 8 - ((box.width - 16) * i) / 40);
  await touch('touchEnd');
}

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`لا يتحرك ما حوله عند وصوله متأخرًا (${reducedMotion})`, async ({ browser }) => {
    for (const width of [320, 360, 412]) {
      const context = await browser.newContext({ viewport: { width, height: 2400 }, reducedMotion, serviceWorkers: 'block' });
      const page = await context.newPage();
      try {
        await page.addInitScript((lessons) => {
          localStorage.setItem('content_lessons_cache_v1', JSON.stringify({ at: Date.now(), lessons }));
        }, lessonsData);
        // نؤخر ملف المشهد حتى تستقر الصفحة بدونه
        let release = (): void => undefined;
        const held = new Promise<void>((resolve) => { release = resolve; });
        await page.route(CHUNK, async (route) => { await held; await route.continue(); });
        await page.goto('/#/lesson/63');
        const after = page.locator('.explanation-card');
        await expect(after).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(1200);
        const before = await after.boundingBox();
        await page.evaluate(() => {
          const w = window as unknown as { cls: number };
          w.cls = 0;
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) w.cls += (entry as unknown as { value: number }).value;
          }).observe({ type: 'layout-shift' });
        });
        release();
        await expect(scene(page)).toBeVisible();
        await page.waitForTimeout(400);
        expect((await after.boundingBox())!.y, `عرض ${width}`).toBe(before!.y);
        expect(await page.evaluate(() => (window as unknown as { cls: number }).cls), `عرض ${width}`).toBe(0);
      } finally {
        await context.close();
      }
    }
  });
}

test('سحب الشمس بالإصبع يصل إلى الغروب، والمسألة لا تتقلب', async ({ page }) => {
  await page.goto('/#/lesson/63');
  await expect(slider(page)).toBeVisible({ timeout: 30_000 });
  // شاشة البداية تغطي الصفحة حتى يكتمل التحقق من الحساب، فتبتلع السحب إن سبقها
  await expect(page.locator('[style*="--z-splash"]')).toHaveCount(0, { timeout: 30_000 });
  await page.waitForTimeout(600);
  // في وسط الشاشة: شريط التنقل السفلي الثابت يغطي أسفلها
  await slider(page).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(page.getByRole('status').filter({ hasText: 'الزوال' })).toBeVisible();
  await dragAcross(page);
  await expect(slider(page)).toHaveValue('96');
  await expect(scene(page).getByRole('status')).toContainText('ينتهي وقت العصر بغروب الشمس');
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/#\/lesson\/63$/);
});

test('يظهر في مسألتي الظهر والعصر فقط', async ({ page }) => {
  for (const [id, count] of [[62, 1], [63, 1], [61, 0], [64, 0]] as const) {
    await page.goto(`/#/lesson/${id}`);
    await expect(page.getByRole('textbox', { name: 'ملاحظاتك حول هذه المسألة' })).toBeVisible({ timeout: 30_000 });
    await expect(scene(page)).toHaveCount(count);
  }
});

test('تقليل الحركة: أربعة مشاهد ثابتة بشرحها وبلا شريط سحب', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#/lesson/62');
  await expect(scene(page).locator('svg[role="img"]')).toHaveCount(4, { timeout: 30_000 });
  await expect(slider(page)).toHaveCount(0);
  await expect(scene(page).getByRole('listitem').last()).toContainText('بغروب الشمس');
});

test('يعمل بلا اتصال بعد زيارة سابقة لم تفتح المسألتين', async ({ page, context }) => {
  await page.goto('/#/books');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => { navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }); setTimeout(resolve, 5000); });
    }
  });
  await context.setOffline(true);
  try {
    await page.goto('/#/lesson/63');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(slider(page)).toBeVisible({ timeout: 30_000 });
  } finally {
    await context.setOffline(false);
  }
});
