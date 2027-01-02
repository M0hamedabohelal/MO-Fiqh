// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import HeroSection from './HeroSection';

const handlers = () => ({
  onStartBrowsing: vi.fn(),
  onStartHere: vi.fn(),
  onResumeReading: vi.fn(),
  onContinueStopMark: vi.fn(),
  onOpenLogin: vi.fn(),
});

describe('HeroSection — مدخل المبتدئ', () => {
  afterEach(cleanup);

  it('«ابدأ من هنا» ظاهر للزائر بلا تسجيل دخول ويفتح البداية مباشرة', () => {
    const h = handlers();
    render(<HeroSection {...h} isNewLearner user={null} />);

    fireEvent.click(screen.getByRole('button', { name: /ابدأ من هنا/ }));
    expect(h.onStartHere).toHaveBeenCalledTimes(1);
    expect(h.onOpenLogin).not.toHaveBeenCalled();
    expect(h.onStartBrowsing).not.toHaveBeenCalled();
  });

  it('من بدأ القراءة فعلًا يرى «متابعة» لا «ابدأ من هنا»', () => {
    render(<HeroSection {...handlers()} isNewLearner={false} user={null} stopLessonTitle="المسألة الثانية" />);
    expect(screen.queryByRole('button', { name: /ابدأ من هنا/ })).toBeNull();
    expect(screen.getByRole('button', { name: /متابعة من آخر وقفة/ })).toBeTruthy();
  });

  it('«أكمل القراءة» تظهر بآخر مسألة حتى مع علامة وقوف، وكل بطاقة تفتح موضعها', () => {
    const h = handlers();
    render(<HeroSection {...h} isNewLearner={false} user={null} lastReadTitle="المسألة الخامسة" stopLessonTitle="المسألة الثانية" />);
    fireEvent.click(screen.getByRole('button', { name: /أكمل القراءة.*المسألة الخامسة/ }));
    expect(h.onResumeReading).toHaveBeenCalledTimes(1);
    expect(h.onContinueStopMark).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /متابعة من آخر وقفة/ }));
    expect(h.onContinueStopMark).toHaveBeenCalledTimes(1);
  });
});
