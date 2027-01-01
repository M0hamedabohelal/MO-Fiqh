// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  combineNotes, emptyLibrary, hasSyncedBefore, readLocalStamps, reconcileGuestNotes,
  rememberGuestNotes, stampImportedItems, stampLocalEdit, takeGuestNotes,
} from './librarySync';

const MARK = '\n\n[ملاحظة سابقة]: ';
const lib = (notes: Record<string, string>, updatedAt: Record<string, number> = {}) => ({ ...emptyLibrary(), notes, updatedAt });

describe('بيانات الزائر عند دخول حساب', () => {
  beforeEach(() => localStorage.clear());

  it('أختام الاستيراد والتعديل لا تعني أن الحساب زامن سابقًا', () => {
    stampImportedItems('u', { bookmarks: ['1'], notes: { 2: 'نص' } });
    stampLocalEdit('u', 'bm:3');
    expect(Object.keys(readLocalStamps('u')).sort()).toEqual(['bm:1', 'bm:3', 'note:2']);
    expect(hasSyncedBefore(readLocalStamps('u'))).toBe(false);
    expect(hasSyncedBefore({ theme: 0 })).toBe(true);
  });

  it('جمع النصين بلا فقد ولا تكرار، مهما طالا', () => {
    expect(combineNotes('حساب', 'زائر')).toBe(`حساب${MARK}زائر`);
    expect(combineNotes('', ' زائر ')).toBe('زائر');
    expect(combineNotes('نص مشترك وزيادة', 'نص مشترك')).toBe('نص مشترك وزيادة');
    expect(combineNotes('نص مشترك', 'نص مشترك وزيادة')).toBe('نص مشترك وزيادة');
    const [a, g] = ['أ'.repeat(2_900), 'ب'.repeat(2_900)];
    expect(combineNotes(a, g)).toBe(`${a}${MARK}${g}`);
  });

  it('ملاحظات الزائر تُسلَّم مرة واحدة ولحسابها فقط', () => {
    rememberGuestNotes('u', { 1: 'أ' });
    rememberGuestNotes('u', { 2: 'ب' });
    expect(takeGuestNotes('other')).toEqual({});
    expect(takeGuestNotes('u')).toEqual({ 1: 'أ', 2: 'ب' });
    expect(takeGuestNotes('u')).toEqual({});
  });

  it('النص السحابي الأحدث يحل محل نسخة الحساب المحلية الأقدم، وما كتبه الزائر يبقى', () => {
    const out = reconcileGuestNotes(
      lib({ 1: `قديم${MARK}زائر`, 2: 'زائر فقط', 3: 'عُدّل بعد الدخول', 4: 'لا علاقة له' }, { 'note:1': 50 }),
      lib({ 1: 'أحدث', 3: 'سحابي', 4: 'سحابي أيضًا' }, { 'note:1': 9_000 }),
      { 1: 'زائر', 2: 'زائر فقط', 3: 'الأصل', 5: 'حذفه المستخدم' },
      100,
    );
    expect(out.notes).toEqual({
      1: `أحدث${MARK}زائر`, 2: 'زائر فقط', 3: `سحابي${MARK}عُدّل بعد الدخول`, 4: 'لا علاقة له',
    });
    expect(out.updatedAt).toEqual({ 'note:1': 9_001, 'note:3': 100 });
  });
});
