// @vitest-environment jsdom
// 27-I2: وعد كتابة Firestore لا يكتمل بلا اتصال. البطاقة هنا مربوطة بالخطاف الحقيقي
// وبطبقة الملاحظات الحقيقية، والمحاكى هو Firestore وحده.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const setDoc = vi.hoisted(() => vi.fn<(ref: unknown, data: { text: string }) => Promise<void>>());
vi.mock('../../firebase/config', () => ({
  isFirebaseConfigured: true,
  getFirestore: async () => ({
    db: {},
    fsMod: { doc: (_db: unknown, path: string) => ({ path }), setDoc, deleteDoc: vi.fn(async () => {}) },
  }),
}));
const user = { uid: 'reader' };
vi.mock('../Auth/AuthContext', () => ({ useAuth: () => ({ user, authLoading: false }) }));
const logError = vi.hoisted(() => vi.fn());
vi.mock('../../utils/logError', () => ({ logError }));

import NotesCard from './NotesCard';
import { useUserLibrary } from '../../hooks/useUserLibrary';

const Lesson = () => {
  const { notes, saveNoteForLesson } = useUserLibrary();
  return <NotesCard lessonId={1} note={notes['1']} onSave={saveNoteForLesson} />;
};
const button = () => screen.getByRole('button', { name: /حفظ|الحفظ|حُفظ/ }) as HTMLButtonElement;
const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });
const save = () => act(async () => { fireEvent.click(button()); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const storedNote = () => JSON.parse(localStorage.getItem('library_local_v1_reader') ?? '{}').notes?.['1'];

describe('حفظ الملاحظة عند انقطاع الاتصال', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    setDoc.mockReset();
    logError.mockClear();
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('لا يعلق الزر والكتابة السحابية معلّقة، ويُحفظ التعديل التالي أيضًا', async () => {
    setDoc.mockReturnValue(new Promise<void>(() => {}));
    render(<Lesson />);

    type('الحفظ الأول');
    await save();
    await wait(3_000);
    expect(button().disabled).toBe(false);
    expect(storedNote()).toBe('الحفظ الأول');
    expect(screen.queryByText('جارٍ الحفظ...')).toBeNull();

    type('الحفظ الثاني');
    await save();
    await wait(3_000);
    expect(button().disabled).toBe(false);
    expect(storedNote()).toBe('الحفظ الثاني');
    expect(setDoc.mock.calls.map(([, data]) => data.text)).toEqual(['الحفظ الأول', 'الحفظ الثاني']);
  });

  it('يقول صراحة إن النص على الجهاز وينتظر الرفع، لا «تم الحفظ بنجاح»', async () => {
    setDoc.mockReturnValue(new Promise<void>(() => {}));
    render(<Lesson />);
    type('نص');
    await save();
    await wait(2_050);
    expect(button().textContent).toContain('وسيُرفع عند عودة الاتصال');
    expect(screen.queryByText('تم الحفظ بنجاح ✓')).toBeNull();
  });

  it('متصفح يعلن الانقطاع: لا انتظار أصلًا', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    setDoc.mockReturnValue(new Promise<void>(() => {}));
    render(<Lesson />);
    type('نص');
    await save();
    await wait(1);
    expect(button().disabled).toBe(false);
    expect(storedNote()).toBe('نص');
    online.mockRestore();
  });

  it('متصل: نجاح السحابة ورفضها يظهران كما كانا', async () => {
    setDoc.mockResolvedValueOnce();
    render(<Lesson />);
    type('نص');
    await save();
    await wait(1);
    expect(screen.getByText('تم الحفظ بنجاح ✓')).toBeTruthy();

    setDoc.mockRejectedValueOnce(new Error('permission-denied'));
    type('نص آخر');
    await save();
    await wait(1);
    expect(screen.getByRole('alert').textContent).toContain('تعذّر حفظ الملاحظة سحابيًا');
  });

  it('رفض يصل بعد انتهاء الانتظار يُسجَّل ولا يصبح خطأً غير معالج', async () => {
    let reject!: (error: Error) => void;
    setDoc.mockReturnValue(new Promise<void>((_resolve, fail) => { reject = fail; }));
    render(<Lesson />);
    type('نص');
    await save();
    await wait(2_050);
    await act(async () => { reject(new Error('resource-exhausted')); });
    expect(logError).toHaveBeenCalledWith('notes.save.late', expect.any(Error));
    expect(storedNote()).toBe('نص');
  });
});
