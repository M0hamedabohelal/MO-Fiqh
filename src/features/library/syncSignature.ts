import type { HighlightItem } from '../../types';
import type { StopMarkMap } from '../stopMarks';
import { KEYS, byId, highlightSignature } from '../../utils/librarySync';
import type { SyncableLibrary } from './index';

// ─── ثوابت المزامنة ───
// تأخير سريع للإجراءات المنفردة (المفضلة، القراءة، علامات الوقف، الفوائد، الثيم)
// 300ms يضمن سرعة فائقة تبدو لحظية بين الأجهزة مع دمج النقرات السريعة المتتالية
export const FAST_SYNC_DEBOUNCE_MS = 300;
// تأخير كتابة الملاحظات أثناء الكتابة اليدوية لمنع الإجهاد مع كل حرف
export const NOTE_SYNC_DEBOUNCE_MS = 1000;
// نافذة تطبيق الدمج المحلي (250ms تمنح React متسعًا للاستقرار وتمنع الدورات الزائدة)
export const APPLYING_WINDOW_MS = 250;

/** مُدخل المزامنة كما يصل من حالة التطبيق المحلية */
export interface LibrarySyncInput {
  bookmarks: string[];
  highlights: HighlightItem[];
  notes: Record<string, string>;
  readLessons: string[];
  stopMarks: StopMarkMap;
  theme: string;
}

/**
 * يحوّل حالة التطبيق المحلية إلى شكل قابل للمزامنة السحابية:
 * - المفضلة والمسائل المقروءة تُطبَّع إلى نصوص (لتفادي اختلاف أنواع المعرّفات).
 * - الثيم الافتراضي 'dark' عند غيابه.
 * - الأختام الزمنية كما هي.
 */
export function toSyncable(src: LibrarySyncInput, stamps: Record<string, number>): SyncableLibrary {
  return {
    bookmarks: src.bookmarks.map(String),
    highlights: src.highlights,
    notes: src.notes,
    readLessons: src.readLessons.map(String),
    updatedAt: stamps,
    theme: src.theme ?? 'dark',
    stopMarks: src.stopMarks,
  };
}

/**
 * يحسب أختام `updatedAt` للدفعة الجارية قبل رفعها:
 * - كل عنصر جديد أو تغيّر عن آخر حالة معروفة (`prev`) يُختم بالآن.
 * - كل عنصر كان موجودًا في `prev` وغاب عن الحمولة (حُذف) يُختم بالآن — شاهد حذف قابل للنشر.
 * - عنصر موجود مسبقًا بلا طابع يُختم أيضًا (ترحيل بيانات قديمة).
 * بقية الأختام السابقة تبقى كما هي.
 */
export function computePushStamps(
  payload: SyncableLibrary,
  prev: SyncableLibrary,
  stamps: Record<string, number>,
  now = Date.now(),
): Record<string, number> {
  const next: Record<string, number> = { ...stamps };

  // أختام الملاحظات الحالية (المعدلة/الجديدة) والمحذوفة حديثًا
  Object.entries(payload.notes).forEach(([id, text]) => {
    const key = KEYS.note(id);
    if (prev.notes[id] !== text || !(key in next)) {
      next[key] = now;
    }
  });
  Object.keys(prev.notes ?? {}).forEach((id) => {
    if (!(id in payload.notes)) next[KEYS.note(id)] = now;
  });

  // أختام الفوائد الحالية والمحذوفة حديثًا
  payload.highlights.forEach((h: HighlightItem) => {
    const hid = byId(h);
    const key = KEYS.highlight(hid);
    const previous = prev.highlights.find((curr) => byId(curr) === hid);
    if (!previous || highlightSignature(previous) !== highlightSignature(h) || !(key in next)) {
      next[key] = Math.max(now, (next[key] ?? 0) + 1);
    }
  });
  (prev.highlights ?? []).forEach((h: HighlightItem) => {
    const hid = byId(h);
    if (!payload.highlights.some((curr) => byId(curr) === hid)) {
      next[KEYS.highlight(hid)] = now;
    }
  });

  // أختام المفضلة الحالية (الجديدة) والمحذوفة حديثًا (حذف المفضلة يصبح قابلاً للنشر)
  payload.bookmarks.forEach((id: string) => {
    const key = KEYS.bookmark(id);
    if (!prev.bookmarks.includes(id) || !(key in next)) {
      next[key] = now;
    }
  });
  (prev.bookmarks ?? []).forEach((id: string | number) => {
    const bid = String(id);
    if (!payload.bookmarks.includes(bid)) {
      next[KEYS.bookmark(bid)] = now;
    }
  });

  // أختام المسائل المقروءة الحالية (الجديدة) والمحذوفة حديثًا
  payload.readLessons.forEach((id: string) => {
    const key = KEYS.read(id);
    if (!prev.readLessons.includes(id) || !(key in next)) {
      next[key] = now;
    }
  });
  (prev.readLessons ?? []).forEach((id: string | number) => {
    const rid = String(id);
    if (!payload.readLessons.includes(rid)) {
      next[KEYS.read(rid)] = now;
    }
  });

  if (payload.theme !== prev.theme || !(KEYS.theme in next)) {
    next[KEYS.theme] = now;
  }

  return next;
}
