// منطق بحث المسائل (بلا واجهة): التطبيع العربي، والأرقام، وترتيب الأسئلة الطبيعية.
import Fuse from 'fuse.js/basic';
import type { Lesson } from '../types';

const ARABIC_INDIC_ZERO = 0x0660; // ٠
const PERSIAN_ZERO = 0x06f0; // ۰

// ٠-٩ و ۰-۹ → 0-9: لوحات المفاتيح العربية تكتب «٢٠» والبيانات تخزن "20"
function toLatinDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, (d) => {
    const code = d.charCodeAt(0);
    return String(code - (code >= PERSIAN_ZERO ? PERSIAN_ZERO : ARABIC_INDIC_ZERO));
  });
}

// تطبيع الحروف العربية لتحسين المطابقة: توحيد الألفات والهاء/التاء والياء والأرقام
// وإزالة التشكيل والتطويل والترقيم حتى يتسامح البحث مع الاختلافات الإملائية
export function normalizeArabic(s: string | undefined): string {
  return toLatinDigits(String(s || ''))
    .replace(/ﷲ/g, ' الله ') // رابطة "اللّٰه" → حروف
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // تشكيل + تطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[،؛؟?!.,()\-:]/g, ' ') // ترقيم → مسافة
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// كلمات السؤال لا تميّز مسألة عن أخرى (بعد التطبيع)
const QUESTION_WORDS = new Set(
  'متي ما ماذا لماذا هل كيف كم اين اي من هو هي هم في علي عن الي ان او ثم هذا هذه'.split(' '),
);

// تجريد خفيف: «العصر» و«والعصر» و«للعصر» → «عصر»
function stem(word: string): string {
  const bare = word.replace(/^(?:[وف]?(?:ال|بال|كال|لل))(?=.{2})/, '');
  return bare.length >= 2 ? bare : word;
}

const toStems = (normalized: string): string[] => normalized.split(' ').filter(Boolean).map(stem);

function queryTerms(normalized: string): string[] {
  return [...new Set(normalized.split(' ').filter((w) => w.length > 1 && !QUESTION_WORDS.has(w)).map(stem))];
}

// تطابق تام، أو بداية الكلمة حتى تُلتقط اللواحق: «أركان» ← «أركانها»، و«مدة» ← «مدته»
function hasTerm(stems: string[], term: string): boolean {
  const beforeSuffix = term.replace(/ه$/, 'ت');
  return stems.some((s) => s === term || (term.length >= 3 && (s.startsWith(term) || s.startsWith(beforeSuffix))));
}

interface SearchDoc extends Lesson {
  nTitle: string;
  nBook: string;
  nChapter: string;
  nText: string;
  nExpl: string;
  nId: string;
  nPage: string;
  nVideo: string;
}

const FUSE_OPTIONS = {
  keys: [
    { name: 'nTitle', weight: 0.46 }, // العنوان المطبَّع هو الأقوى
    { name: 'title', weight: 0.22 }, // مع الحفاظ على النص الأصلي
    { name: 'nText', weight: 0.12 }, // متن الكتاب مطبَّع
    { name: 'nExpl', weight: 0.06 },
    { name: 'nId', weight: 0.06 },
    { name: 'nPage', weight: 0.04 },
    { name: 'nVideo', weight: 0.02 },
    { name: 'nBook', weight: 0.01 },
    { name: 'nChapter', weight: 0.01 },
  ],
  ignoreLocation: true, // المطابقة في أي موضع وليس بالبداية فقط
  ignoreFieldNorm: true,
  minMatchCharLength: 2, // تجاهل النتائج العشوائية بحرف واحد
};

// وزن موضع الكلمة عند ترتيب الأسئلة: عنوان المسألة ثم بابها ثم كتابها ثم نصها ثم شرحها.
// الباب قريب من العنوان لأن عناوين كثيرة تحيل إليه بالضمير: «مدته» في باب المسح على الخفين
const FIELD_WEIGHTS = [8, 5, 2, 1, 0.5];
// أقل نسبة من كلمات السؤال حتى تُقدَّم المسألة على ترتيب Fuse
const MIN_COVERAGE = 0.6;

export interface LessonSearchResult {
  results: Lesson[];
  isFuzzy: boolean;
}

export function createLessonSearch(lessons: Lesson[]): (query: string) => LessonSearchResult {
  // نسخة للبحث تحمل حقولاً مُطبعَة عربيًا (تُستخدم للمطابقة فقط، والعرض من الحقول الأصلية)
  const docs: SearchDoc[] = lessons.map((item) => ({
    ...item,
    nTitle: normalizeArabic(item.title),
    nBook: normalizeArabic(item.bookName),
    nChapter: normalizeArabic(item.chapterName),
    nText: normalizeArabic(item.mainText),
    nExpl: normalizeArabic(item.sheikhExplanation),
    nId: normalizeArabic(String(item.id)),
    nPage: normalizeArabic(item.pageNumber),
    nVideo: normalizeArabic(item.videoNumber),
  }));
  const fuse = new Fuse(docs, { ...FUSE_OPTIONS, threshold: 0.35 });
  // فهرس متسامح للأخطاء الإملائية الشديدة يُستدعى كبديل عند غياب نتائج البحث الدقيق
  let fuzzyFuse: Fuse<SearchDoc> | null = null;
  let stemmed: string[][][] | null = null;

  // ترتيب المسائل بكلمات السؤال المميّزة: مجموع (ندرة الكلمة × أعلى موضع وردت فيه)
  const rankByTerms = (terms: string[]): SearchDoc[] => {
    stemmed ??= docs.map((d) => [d.nTitle, d.nChapter, d.nBook, d.nText, d.nExpl].map(toStems));
    const weights = stemmed.map((fields) =>
      terms.map((term) => FIELD_WEIGHTS[fields.findIndex((stems) => hasTerm(stems, term))] ?? 0),
    );
    const rarity = terms.map((_, t) => Math.log(1 + docs.length / (1 + weights.filter((w) => w[t] > 0).length)));
    return weights
      .map((w, i) => ({
        doc: docs[i],
        score: w.reduce((sum, value, t) => sum + value * rarity[t], 0),
        coverage: w.filter((value) => value > 0).length / terms.length,
      }))
      .filter((r) => r.coverage >= MIN_COVERAGE)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.doc);
  };

  const withFirst = (first: SearchDoc[], rest: SearchDoc[]): SearchDoc[] => [...new Set([...first, ...rest])];
  const runFuse = (q: string): SearchDoc[] => fuse.search(q).map((r) => r.item);

  return (query) => {
    const q = normalizeArabic(query);
    if (q === '') return { results: [], isFuzzy: false };

    // رقم وحده أو مع وصف: «20» و«ص 62» و«صفحة ٢٠» و«مسألة 5»
    const numeric = q.match(/^(?:(ص|صفحه|الصفحه)|(?:رقم|مساله|المساله|مساله رقم|المساله رقم))? ?(\d+)$/);
    let found: SearchDoc[];
    if (numeric) {
      const [, page, digits] = numeric;
      const byId = docs.filter((d) => d.nId === digits);
      const byPage = docs.filter((d) => d.nPage === digits);
      found = withFirst(page ? [...byPage, ...byId] : [...byId, ...byPage], runFuse(digits));
    } else {
      found = runFuse(q);
      const terms = queryTerms(q);
      if (terms.length > 1) found = withFirst(rankByTerms(terms), found);
      // وصف غير معروف حول رقم: يبحث بالرقم نفسه كما كان
      const embedded = q.match(/\d+/)?.[0];
      if (found.length === 0 && embedded) found = runFuse(embedded);
    }

    // ارتقاء التسامح عند عدم وجود نتائج حتى يستوعب الأخطاء الإملائية في العربية
    let isFuzzy = false;
    if (found.length === 0) {
      fuzzyFuse ??= new Fuse(docs, { ...FUSE_OPTIONS, threshold: 0.58 });
      found = fuzzyFuse.search(q).map((r) => r.item);
      isFuzzy = found.length > 0;
    }
    return { results: found.slice(0, 100), isFuzzy };
  };
}
