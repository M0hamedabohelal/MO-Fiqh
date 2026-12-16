import { describe, it, expect } from 'vitest';
import { toArabicNumerals, formatCount } from './numerals';

describe('toArabicNumerals', () => {
  it('يحوّل الأرقام اللاتينية إلى عربية-هندية', () => {
    expect(toArabicNumerals(18)).toBe('١٨');
    expect(toArabicNumerals(0)).toBe('٠');
    expect(toArabicNumerals(9)).toBe('٩');
  });

  it('يحوّل عدة أرقام داخل النص مع إبقاء غير الرقمي كما هو', () => {
    expect(toArabicNumerals('24 من 53')).toBe('٢٤ من ٥٣');
  });

  it('يرجّع نصًّا فارغًا للقيم الفارغة', () => {
    expect(toArabicNumerals('')).toBe('');
  });

  it('يحافظ على الإشارة العشرية والأرقام السالبة', () => {
    expect(toArabicNumerals(-3.5)).toBe('-٣.٥');
  });
});

describe('formatCount', () => {
  it('ينسّق الأعداد الصحيحة بأرقام عربية-هندية', () => {
    expect(formatCount(53)).toBe('٥٣');
    expect(formatCount(18)).toBe('١٨');
  });

  it('يضيف فاصل الآلاف العربي للأعداد الكبيرة', () => {
    expect(formatCount(1234)).toBe('١٬٢٣٤');
  });

  it('يرجّع فراغًا للقيم غير الصالحة', () => {
    expect(formatCount(NaN)).toBe('');
  });
});
