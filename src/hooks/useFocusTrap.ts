// حبس التركيز داخل الموودال + إغلاق بـ Escape — تحسين إتاحة وصول خفيف بدون اعتماديات
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  onEscape: () => void,
  initialFocusSelector?: string,
): void {
  const onEscapeRef = useRef(onEscape);
  useEffect(() => { onEscapeRef.current = onEscape; }, [onEscape]);

  useLayoutEffect(() => {
    if (!active) return;
    const el = containerRef.current;
    if (!el) return;

    const prevFocused = document.activeElement as HTMLElement | null;
    // تركيز أول عنصر قابل للتركيز
    const focusables = () =>
      Array.from(
        el.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((n) => !n.hasAttribute('disabled'));

    const first = (initialFocusSelector ? el.querySelector<HTMLElement>(initialFocusSelector) : null) ?? focusables()[0];
    (first ?? el).focus?.();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onEscapeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (!el.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? lastItem : firstItem).focus();
      } else if (e.shiftKey && document.activeElement === firstItem) {
        e.preventDefault();
        lastItem.focus();
      } else if (!e.shiftKey && document.activeElement === lastItem) {
        e.preventDefault();
        firstItem.focus();
      }
    };

    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (prevFocused?.isConnected) prevFocused.focus();
    };
  }, [containerRef, active, initialFocusSelector]);
}
