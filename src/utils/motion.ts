/** تفضيل النظام «تقليل الحركة». يُقرأ وقت الحاجة لأن المستخدم قد يغيّره والتطبيق مفتوح. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
