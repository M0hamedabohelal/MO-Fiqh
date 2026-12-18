// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import NotesCard from './NotesCard';
import { LocalNoteSaveError } from '../../features/notes/saveResult';

describe('NotesCard Component', () => {
  it('فشل التخزين المحلي يبقي الخطأ والمسودة والتصدير متاحين حتى مع تحديث خارجي', async () => {
    const onSave = vi.fn().mockRejectedValue(new LocalNoteSaveError());
    const { rerender } = render(<NotesCard lessonId={1} note="قديم" onSave={onSave} />);
    const input = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'مسودة مهمة' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /حفظ الملاحظات/ })); });
    expect(screen.getByRole('alert').textContent).toContain('الذاكرة فقط');
    expect(screen.queryByText('تم الحفظ بنجاح ✓')).toBeNull();
    rerender(<NotesCard lessonId={1} note="تعديل خارجي" onSave={onSave} />);
    expect(input.value).toBe('مسودة مهمة');
    expect((screen.getByTitle('تصدير كـ PDF') as HTMLButtonElement).disabled).toBe(false);
  });

  it('يسمي الحفظ المحلي صراحة عند إيقاف المزامنة أو العمل كضيف', async () => {
    render(<NotesCard lessonId={1} onSave={vi.fn().mockResolvedValue('local')} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /حفظ الملاحظات/ })); });
    expect(screen.getByText('تم الحفظ على الجهاز ✓')).toBeTruthy();
  });
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('يعرض الملاحظة الابتدائية وحقل الكتابة وزر الحفظ', () => {
    const onSave = vi.fn();
    render(
      <NotesCard
        lessonId={1}
        lessonTitle="مسألة المياه"
        bookName="كتاب الطهارة"
        note="ملاحظة أولية للتجربة"
        onSave={onSave}
      />
    );

    const textarea = screen.getByRole('textbox', { name: /ملاحظاتك حول هذه المسألة/i }) as HTMLTextAreaElement;
    expect(textarea.value).toBe('ملاحظة أولية للتجربة');
    expect(screen.getByRole('button', { name: /حفظ الملاحظات/i })).toBeTruthy();
  });

  it('لا يعرض النجاح إلا بعد اكتمال onSave', async () => {
    vi.useFakeTimers();
    let resolveSave!: () => void;
    const onSave = vi.fn(() => new Promise<void>((resolve) => { resolveSave = resolve; }));
    render(
      <NotesCard
        lessonId={42}
        lessonTitle="أحكام الوضوء"
        note="نص قديم"
        onSave={onSave}
      />
    );

    const textarea = screen.getByRole('textbox', { name: /ملاحظاتك حول هذه المسألة/i });
    fireEvent.change(textarea, { target: { value: 'فائدة فقهية جديدة ومهمة' } });

    const saveButton = screen.getByRole('button', { name: /حفظ الملاحظات/i });
    await act(async () => { fireEvent.click(saveButton); });

    expect(onSave).toHaveBeenCalledWith(42, 'فائدة فقهية جديدة ومهمة');
    expect(screen.getByRole('button', { name: /جارٍ الحفظ/ })).toBeTruthy();
    expect(screen.queryByText('تم الحفظ بنجاح ✓')).toBeNull();

    await act(async () => { resolveSave(); });
    expect(screen.getByText('تم الحفظ بنجاح ✓')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(2100);
    });

    expect(screen.queryByText('تم الحفظ بنجاح ✓')).toBeNull();
    vi.useRealTimers();
  });

  it('يعرض فشل التخزين السحابي ويحتفظ بالنص لإعادة المحاولة', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('permission-denied'));
    render(<NotesCard lessonId={8} onSave={onSave} />);

    const textarea = screen.getByRole('textbox', { name: /ملاحظاتك حول هذه المسألة/i }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'مسودة تبقى بعد الفشل' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /حفظ الملاحظات/i })); });

    expect(screen.getByRole('alert').textContent).toContain('تعذّر حفظ الملاحظة سحابيًا');
    expect(textarea.value).toBe('مسودة تبقى بعد الفشل');
  });

  it('تصدير PDF وملاحظة فارغة يُظهر تنبيه تحذيري داخلي', () => {
    const onSave = vi.fn();
    render(
      <NotesCard
        lessonId={1}
        note=""
        onSave={onSave}
      />
    );

    const exportBtn = screen.getByTitle('تصدير كـ PDF');
    fireEvent.click(exportBtn);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('الملاحظة فارغة! لا يوجد شيء لتصديره.');
  });

  it('زر حفظ الملاحظات يستخدم متغيرات التباين العالي var(--text-on-accent)', () => {
    render(
      <NotesCard
        lessonId={1}
        lessonTitle="مسألة المياه"
        onSave={vi.fn()}
      />
    );

    const saveButton = screen.getByRole('button', { name: /حفظ الملاحظات/i });
    expect(saveButton.style.backgroundColor).toBe('var(--accent-color)');
    expect(saveButton.style.color).toBe('var(--text-on-accent)');
  });
});
