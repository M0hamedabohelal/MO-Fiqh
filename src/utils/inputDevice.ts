// هل جهاز الإدخال الأساسي فأرة/لوحة لمس (أي أن معه لوحة مفاتيح غالبًا)؟
// شاشات اللمس ترجع false، فلا نرشد صاحبها إلى اختصارات لا يملك مفاتيحها.
export function hasFinePointer(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}
