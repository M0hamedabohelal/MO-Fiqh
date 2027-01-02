// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import QuoteCard from './QuoteCard';
import * as clipboard from '../../utils/clipboard';

describe('QuoteCard Component', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('يعرض نص المسألة بشكل سليم مع زر النسخ', () => {
    render(
      <QuoteCard
        text="الماء طهور لا ينجسه شيء إلا ما غلب على ريحه أو طعمه أو لونه"
        searchQuery=""
      />
    );

    expect(screen.getByText('طهور')).toBeTruthy();
    expect(screen.getByText(/لا ينجسه شيء/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /نسخ نص المسألة/i })).toBeTruthy();
  });

  it('الضغط على زر النسخ يستدعي copyText ويُظهر أيقونة النجاح', async () => {
    vi.useFakeTimers();
    const copySpy = vi.spyOn(clipboard, 'copyText').mockResolvedValue(true);

    render(
      <QuoteCard
        text="نص تجريبي للنسخ"
        searchQuery=""
      />
    );

    const copyBtn = screen.getByRole('button', { name: /نسخ نص المسألة/i });
    await act(async () => {
      fireEvent.click(copyBtn);
    });

    expect(copySpy).toHaveBeenCalledWith('نص تجريبي للنسخ');
    const checkIcon = copyBtn.querySelector('svg');
    expect(checkIcon).toBeTruthy();
    expect(checkIcon?.getAttribute('stroke')).toBe('currentColor');

    act(() => {
      vi.advanceTimersByTime(2100);
    });

    vi.useRealTimers();
  });

  it('يُحلل الروابط التشعبية للمسائل الأخرى [نص](lesson:ID) ويحوّلها لرابط تنقل', () => {
    render(
      <QuoteCard
        text="حكم المسألة: كما تقدّم بيانه في [شروط الصلاة](lesson:15) بالتفصيل."
        searchQuery=""
        glossary={{}}
      />
    );

    const link = screen.getByRole('link', { name: /شروط الصلاة/i }) as HTMLAnchorElement;
    expect(link).toBeTruthy();
    expect(link.getAttribute('href')).toBe('#/lesson/15');
  });

  it('يُبرز مصطلحات القاموس كأزرار قابلة للضغط', () => {
    const customGlossary = {
      'الطهور': 'الماء الباقي على خلقته الأصلية المطلقة',
    };

    render(
      <QuoteCard
        text="الماء الطهور طاهر في نفسه مطهر لغيره"
        searchQuery=""
        glossary={customGlossary}
      />
    );

    const term = screen.getByRole('button', { name: /تعريف مصطلح: الطهور/i });
    expect(term).toBeTruthy();
  });

  it('يربط المصطلح بنافذة تعريف تفاعلية تبقى مفتوحة عند الانتقال إليها', () => {
    vi.useFakeTimers();
    render(
      <QuoteCard
        text="الماء الطهور طاهر في نفسه مطهر لغيره"
        searchQuery=""
        glossary={{ 'الطهور': 'الماء الباقي على خلقته الأصلية المطلقة' }}
      />,
    );

    const term = screen.getByRole('button', { name: /تعريف مصطلح: الطهور/i });
    fireEvent.mouseEnter(term, { clientX: 10, clientY: 10 });
    const tooltip = screen.getByRole('dialog', { name: /الطهور/ });
    expect(term.getAttribute('aria-describedby')).toBe(`${tooltip.id}-definition`);

    fireEvent.mouseLeave(term);
    fireEvent.mouseEnter(tooltip);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('dialog', { name: /الطهور/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'إغلاق تعريف المصطلح' }));
    expect(screen.queryByRole('dialog', { name: /الطهور/ })).toBeNull();
    vi.useRealTimers();
  });

  it('يفتح المصطلح بالتركيز ويغلق بـ Escape مع إبقاء الوصول البرمجي للتعريف', () => {
    render(
      <QuoteCard
        text="الماء الطهور طاهر في نفسه مطهر لغيره"
        searchQuery=""
        glossary={{ 'الطهور': 'الماء الباقي على خلقته الأصلية المطلقة' }}
      />,
    );

    const term = screen.getByRole('button', { name: /تعريف مصطلح: الطهور/i });
    fireEvent.focus(term);
    const tooltip = screen.getByRole('dialog', { name: /الطهور/ });
    expect(term.getAttribute('aria-expanded')).toBe('true');
    expect(term.getAttribute('aria-controls')).toBe(tooltip.id);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /الطهور/ })).toBeNull();
  });

  // ع١١: كان المتن الطويل مطويًا فقد يفوت القارئ قيد أو استثناء من الحكم
  it('المتن الطويل مفتوح كاملًا وبلا زر طي', () => {
    const longText = 'هذا متن طويل يتناول شروط الصلاة وأركانها وسننها بالتفصيل. '.repeat(20);
    const { container } = render(<QuoteCard text={`${longText}\nإلا إذا كان مسافرًا.`} searchQuery="" />);

    expect(container.textContent).toContain('إلا إذا كان مسافرًا.');
    expect(container.querySelector('[aria-expanded="false"]:not([role="button"])')).toBeNull();
    expect(screen.queryByRole('button', { name: /المتن/ })).toBeNull();
  });
});
