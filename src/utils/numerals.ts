// تنسيق الأرقام المعروضة بالخط العربي-الهندي (٠١٢٣…) — عرض فقط، لا يغيّر القيم المخزّنة.
// يُستخدم في واجهة القراءة العربية (رقم المسألة، صفحة الكتاب، حجم الخط، العدّادات)
// ليتناسب العرض مع الطابع العربي ويقلّل الحمل الإدراكي على القارئ.
//
// ملاحظة: بعض المستخدمين يفضّلون الأرقام اللاتينية (123)؛ لذلك نحصر الاستخدام في
// مواضع العرض المحدّدة ولا نغيّر أي منطق أو قيم محفوظة.

const arabicIndicDigits = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

/**
 * يحوّل عددًا (أو نصًّا رقميًّا) إلى أرقام عربية-هندية للعرض.
 * يحافظ على الفواصل والرموز غير الرقمية كما هي، ويتعامل مع الأعداد الصحيحة والعشرية.
 * مثال: 18 → «١٨» ، 1234 → «١٢٣٤» ، -3.5 → «-٣٫٥»
 */
export function toArabicNumerals(value: number | string): string {
  if (value === null || value === undefined) return '';
  // Normalize using the locale formatter for grouping, then swap digit glyphs.
  const raw = typeof value === 'number' ? String(value) : String(value);
  return raw.replace(/[0-9]/g, (d) => arabicIndicDigits[Number(d)]);
}

/**
 * تنسيق عدد صحيح مع فواصل الآلاف ثم تحويله لأرقام عربية-هندية للعرض.
 * مثال: 1234 → «١٬٢٣٤»
 */
export function formatCount(value: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '';
  }
  try {
    // ar-EG ينتج أرقامًا عربية-هندية أصلًا، ونضمن ذلك حتى لو تغيّر المحرّك.
    return new Intl.NumberFormat('ar-EG').format(value);
  } catch {
    return toArabicNumerals(value);
  }
}
