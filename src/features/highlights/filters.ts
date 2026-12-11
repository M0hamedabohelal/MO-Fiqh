import type { HighlightItem, Lesson } from '../../types';
import { HIGHLIGHT_COLORS } from './colors';

/** كتاب متاح للتصفية مع عدد فوائده */
export interface HighlightBookOption {
  name: string;
  count: number;
}

/**
 * الكتب المتاحة للتصفية — يجمع أسماء كتب الفوائد من حقل الفائدة أو من مسألتها المصدر.
 * يحافظ على ترتيب أول ظهور كما كان في الأصل.
 */
export function computeAvailableBooks(
  highlights: HighlightItem[],
  lessons: Lesson[],
): HighlightBookOption[] {
  const map = new Map<string, number>();
  highlights.forEach((h) => {
    const source = lessons.find((l) => String(l.id) === String(h.lessonId));
    const b = h.bookName || source?.bookName;
    if (b) {
      map.set(b, (map.get(b) || 0) + 1);
    }
  });
  return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
}

/**
 * إحصائيات الألوان: `all` إجمالي الفوائد، `uncolored` بلا لون، وكل مفتاح لون معروف
 * يُهيّأ إلى صفر ثم يُحصى. أي لون غير معروف يُحتسب `uncolored` (سلوك الأصل حرفيًا).
 */
export function computeColorCounts(highlights: HighlightItem[]): Record<string, number> {
  const counts: Record<string, number> = { all: highlights.length, uncolored: 0 };
  HIGHLIGHT_COLORS.forEach((c) => {
    counts[c.key] = 0;
  });
  highlights.forEach((h) => {
    if (h.color && counts[h.color] !== undefined) {
      counts[h.color] = (counts[h.color] || 0) + 1;
    } else {
      counts.uncolored = (counts.uncolored || 0) + 1;
    }
  });
  return counts;
}

/**
 * تصفية الفوائد حسب البحث والكتاب واللون.
 * `uncolored` تعني الفوائد بلا لون (أي قيمة color فارغة)، وأي قيمة لون أخرى تطابق الحقل.
 */
export function filterHighlights(
  highlights: HighlightItem[],
  lessons: Lesson[],
  selectedBook: string,
  selectedColor: string,
  query: string,
): HighlightItem[] {
  if (!query && selectedBook === 'all' && selectedColor === 'all') return highlights;
  return highlights.filter((h) => {
    const lesson = lessons.find((l) => String(l.id) === String(h.lessonId));
    const book = h.bookName || lesson?.bookName || '';

    // تصفية بالكتاب
    if (selectedBook !== 'all' && book !== selectedBook) {
      return false;
    }

    // تصفية باللون
    if (selectedColor !== 'all') {
      if (selectedColor === 'uncolored' && h.color) return false;
      if (selectedColor !== 'uncolored' && h.color !== selectedColor) return false;
    }

    // تصفية بالبحث
    if (query) {
      const hay = `${h.text} ${h.title || ''} ${lesson?.title || ''} ${book} ${h.chapterName || lesson?.chapterName || ''}`;
      if (!hay.includes(query)) return false;
    }

    return true;
  });
}

/** ملاحظة غير فارغة معرّفة بالمسألة: [معرّف المسألة، نص الملاحظة] */
export type NoteEntry = [string, string];

/**
 * ملاحظات غير فارغة، مفتّشة بنفس منطق شاشة الفوائد (نص الملاحظة + عنوان المسألة + الكتاب).
 */
export function filterNotes(
  notes: Record<string, string>,
  lessons: Lesson[],
  query: string,
): NoteEntry[] {
  const entries = Object.entries(notes).filter(([, t]) => t && String(t).trim());
  if (!query) return entries;
  return entries.filter(([id, t]) => {
    const lesson = lessons.find((l) => String(l.id) === String(id));
    return `${t} ${lesson?.title || ''} ${lesson?.bookName || ''}`.includes(query);
  });
}
