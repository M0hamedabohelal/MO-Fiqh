import { describe, it, expect } from 'vitest';
import {
  computeAvailableBooks,
  computeColorCounts,
  filterHighlights,
  filterNotes,
} from './filters';
import type { HighlightItem, Lesson } from '../../types';

const lessons: Lesson[] = [
  { id: 1, title: 'المسألة الأولى', bookName: 'كتاب الطهارة', chapterName: 'باب المياه', mainText: 'نص' },
  { id: 2, title: 'المسألة الثانية', bookName: 'كتاب الطهارة', chapterName: 'باب النجاسات', mainText: 'نص' },
  { id: 3, title: 'مسألة الصلاة', bookName: 'كتاب الصلاة', chapterName: 'باب الأذان', mainText: 'نص' },
];

const hl = (over: Partial<HighlightItem>): HighlightItem => ({
  id: 'h', lessonId: 1, text: 'نص الفائدة', ...over,
});

describe('computeAvailableBooks', () => {
  it('يجمع الكتب من حقل الفائدة أو من مسألتها ويرتب بحسب أول ظهور', () => {
    const books = computeAvailableBooks(
      [hl({ id: 'a', lessonId: 3 }), hl({ id: 'b', lessonId: 1 }), hl({ id: 'c', bookName: 'كتاب الطهارة' })],
      lessons,
    );
    expect(books).toEqual([
      { name: 'كتاب الصلاة', count: 1 },
      { name: 'كتاب الطهارة', count: 2 },
    ]);
  });

  it('يتجاهل الفوائد بلا كتاب معروف', () => {
    const books = computeAvailableBooks([hl({ id: 'x', lessonId: 999 })], lessons);
    expect(books).toEqual([]);
  });
});

describe('computeColorCounts', () => {
  it('يعدّ كل الألوان المعروفة وما بلا لون', () => {
    const counts = computeColorCounts([
      hl({ id: '1', color: 'gold' }),
      hl({ id: '2', color: 'gold' }),
      hl({ id: '3', color: 'green' }),
      hl({ id: '4' }),
    ]);
    expect(counts.all).toBe(4);
    expect(counts.gold).toBe(2);
    expect(counts.green).toBe(1);
    expect(counts.blue).toBe(0);
    expect(counts.purple).toBe(0);
    expect(counts.uncolored).toBe(1);
  });

  it('يعامل اللون غير المعروف كبلا لون', () => {
    const counts = computeColorCounts([hl({ id: '1', color: 'rainbow' })]);
    expect(counts.uncolored).toBe(1);
    expect(counts.all).toBe(1);
  });
});

describe('filterHighlights', () => {
  const items = [
    hl({ id: '1', lessonId: 1, text: 'الماء الطهور', color: 'gold' }),
    hl({ id: '2', lessonId: 2, text: 'النجاسة', color: 'green' }),
    hl({ id: '3', lessonId: 3, text: 'الصلاة', }),
  ];

  it('يعيد الكل بلا فلاتر', () => {
    expect(filterHighlights(items, lessons, 'all', 'all', '')).toHaveLength(3);
  });

  it('يصفّي حسب الكتاب (من مسألتها عند غياب bookName)', () => {
    const out = filterHighlights(items, lessons, 'كتاب الطهارة', 'all', '');
    expect(out.map((h) => h.id)).toEqual(['1', '2']);
  });

  it('يصفّي حسب اللون المحدد', () => {
    const out = filterHighlights(items, lessons, 'all', 'gold', '');
    expect(out.map((h) => h.id)).toEqual(['1']);
  });

  it('uncolored تعني الفوائد بلا لون فقط', () => {
    const out = filterHighlights(items, lessons, 'all', 'uncolored', '');
    expect(out.map((h) => h.id)).toEqual(['3']);
  });

  it('يصفّي بالبحث في النص والعنوان والكتاب والباب', () => {
    expect(filterHighlights(items, lessons, 'all', 'all', 'الماء').map((h) => h.id)).toEqual(['1']);
    expect(filterHighlights(items, lessons, 'all', 'all', 'الأذان').map((h) => h.id)).toEqual(['3']);
  });
});

describe('filterNotes', () => {
  const notes = { '1': 'ملاحظة مهمة', '2': '  ', '3': 'تلاحظة أخرى' };

  it('يستبعد الملاحظات الفارغة', () => {
    expect(filterNotes(notes, lessons, '').map(([id]) => id)).toEqual(['1', '3']);
  });

  it('يبحث في نص الملاحظة وعنوان المسألة وكتابها', () => {
    expect(filterNotes(notes, lessons, 'مهمة').map(([id]) => id)).toEqual(['1']);
    expect(filterNotes(notes, lessons, 'الصلاة').map(([id]) => id)).toEqual(['3']);
  });
});
