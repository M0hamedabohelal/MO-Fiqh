// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import NotesCard from '../../Components/Content/NotesCard';
import { LocalNoteSaveError } from './saveResult';
import { clearLocalAccount } from '../account/deleteAccount';

vi.mock('../../firebase/config', () => ({
  getAuthModule: vi.fn(),
  getFirestore: vi.fn().mockRejectedValue(new Error('offline')),
}));

// ع٨: مسودة الملاحظة لا تضيع بالانتقال بين المسائل
const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: /حفظ الملاحظات/ })); });
const card = (props: Partial<Parameters<typeof NotesCard>[0]> = {}) => (
  <NotesCard lessonId={5} note="" draftOwner={null} onSave={vi.fn().mockResolvedValue('local')} {...props} />
);
const draftKeys = () => Object.keys(localStorage).filter((key) => key.startsWith('note_draft_'));

describe('مسودة الملاحظة', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('تعود بعد إغلاق المسألة وفتحها، ولا تظهر في مسألة أخرى', () => {
    const first = render(card());
    type('نص لم يُحفظ');
    first.unmount();
    const other = render(card({ lessonId: 6 }));
    expect(box().value).toBe('');
    other.unmount();
    render(card());
    expect(box().value).toBe('نص لم يُحفظ');
    expect(screen.getByText('مسودة لم تُحفظ بعد')).toBeTruthy();
  });

  it('تُمسح بعد الحفظ الناجح وتبقى بعد الفاشل', async () => {
    const failing = render(card({ onSave: vi.fn().mockRejectedValue(new LocalNoteSaveError()) }));
    type('نص');
    await save();
    expect(draftKeys()).toHaveLength(1);
    failing.unmount();
    render(card());
    await save();
    expect(draftKeys()).toEqual([]);
  });

  it('ما كُتب أثناء الحفظ يبقى مسودة', async () => {
    let finish!: () => void;
    render(card({ onSave: () => new Promise<void>((resolve) => { finish = resolve; }) }));
    type('أول');
    await save();
    type('أول وثانٍ');
    await act(async () => finish());
    expect(JSON.stringify(localStorage)).toContain('أول وثانٍ');
  });

  it('مسح ملاحظة محفوظة دون حفظ مسودة أيضًا، والرجوع إلى النص المحفوظ يلغيها', () => {
    const first = render(card({ note: 'محفوظ' }));
    type('');
    first.unmount();
    render(card({ note: 'محفوظ' }));
    expect(box().value).toBe('');
    type('محفوظ');
    expect(draftKeys()).toEqual([]);
  });

  it('مسودة الزائر تنتقل إلى حسابه، ومسودة الحساب لا تظهر لغيره ويمسحها حذف الحساب', async () => {
    const guest = render(card());
    type('كتبتها زائرًا');
    guest.unmount();
    const owner = render(card({ draftOwner: 'uid-A' }));
    expect(box().value).toBe('كتبتها زائرًا');
    owner.unmount();
    const stranger = render(card({ draftOwner: 'uid-B' }));
    expect(box().value).toBe('');
    stranger.unmount();
    render(card());
    expect(box().value).toBe('');
    expect(draftKeys()).toHaveLength(1);
    await clearLocalAccount('uid-A');
    expect(draftKeys()).toEqual([]);
  });
});
