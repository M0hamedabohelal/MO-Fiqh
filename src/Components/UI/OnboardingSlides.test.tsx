// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import OnboardingSlides from './OnboardingSlides';

function OnboardingLauncher() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>فتح الجولة</button>
      {open && <OnboardingSlides onDone={() => setOpen(false)} />}
    </>
  );
}

describe('OnboardingSlides', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('يعرض حوارًا مسمى ويحصر التركيز', () => {
    render(<OnboardingLauncher />);
    const launcher = screen.getByRole('button', { name: 'فتح الجولة' });
    launcher.focus();
    fireEvent.click(launcher);

    const dialog = screen.getByRole('dialog', { name: 'أهلاً بك في يَسِّر' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-describedby')).toBe('onboarding-description');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'تخطي الجولة التعريفية' }));

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /ابدأ الآن|التالي/ }));
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'تخطي الجولة التعريفية' }));
  });

  it('يغلق بـ Escape ويعيد التركيز إلى الزر الذي فتح الجولة', () => {
    render(<OnboardingLauncher />);
    const launcher = screen.getByRole('button', { name: 'فتح الجولة' });
    launcher.focus();
    fireEvent.click(launcher);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(launcher);
    expect(localStorage.getItem('fqh_onboarding_done')).toBe('true');
  });
});
