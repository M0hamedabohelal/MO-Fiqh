// ألوان تصنيف الفوائد المقتبسة — مصدر وحيد مشترك بين شاشة الفوائد وبقية المستهلكين
export const HIGHLIGHT_COLORS = [
  { key: 'gold', label: 'ذهبي (مسألة هامة)', dot: '#d4af37', classSuffix: 'gold' },
  { key: 'green', label: 'أخضر (قاعدة فقهية)', dot: '#27ae60', classSuffix: 'green' },
  { key: 'blue', label: 'أزرق (لطيفة لغوية)', dot: '#2980b9', classSuffix: 'blue' },
  { key: 'purple', label: 'بنفسجي (تنبيه)', dot: '#8e44ad', classSuffix: 'purple' },
] as const;
