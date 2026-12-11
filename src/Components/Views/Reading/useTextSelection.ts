import { useCallback, useEffect, useState } from 'react';
import { computeBubblePosition } from './selectionPosition';
import type { SelectionPopupState } from './TextSelectionBubble';

// البوب-أب (حفظ كفائدة) لا يظهر إلا داخل نص المتن أو تعليق الشيخ
const BODY_TEXT_SELECTOR = '[data-selectable="body-text"]';

function isInsideBodyText(range: Range): boolean {
  const toElement = (node: Node): Element | null =>
    node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  const ancestor = toElement(range.commonAncestorContainer);
  if (ancestor?.closest(BODY_TEXT_SELECTOR)) return true;
  const start = toElement(range.startContainer);
  const end = toElement(range.endContainer);
  return Boolean(start?.closest(BODY_TEXT_SELECTOR) || end?.closest(BODY_TEXT_SELECTOR));
}

const INITIAL_POPUP: SelectionPopupState = {
  show: false,
  text: '',
  x: 0,
  y: 0,
  below: false,
};

/**
 * يتابع تحديد النص في شاشة القراءة (mouseup/touchend/selectionchange/scroll/resize)
 * ويحسب موضع بوب-أب الحفظ. يعيد حالة البوب-أب وطريقة إغلاقه.
 */
export function useTextSelection() {
  const [selectionPopup, setSelectionPopup] = useState<SelectionPopupState>(INITIAL_POPUP);

  const closePopup = useCallback((): void => {
    setSelectionPopup((prev) => (prev.show ? { ...prev, show: false } : prev));
  }, []);

  const handleSelection = useCallback((): void => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectionPopup((prev) => (prev.show ? { ...prev, show: false } : prev));
      return;
    }
    const text = sel.toString().trim();
    if (text.length < 2) {
      setSelectionPopup((prev) => (prev.show ? { ...prev, show: false } : prev));
      return;
    }

    try {
      if (sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!isInsideBodyText(range)) {
        setSelectionPopup((prev) => (prev.show ? { ...prev, show: false } : prev));
        return;
      }

      let rect = range.getBoundingClientRect();
      if ((!rect || (rect.width === 0 && rect.height === 0)) && range.getClientRects().length > 0) {
        rect = range.getClientRects()[0];
      }
      if (!rect || (rect.width === 0 && rect.height === 0)) return;

      const isMobile = window.innerWidth <= 768;
      const screenW = typeof document !== 'undefined' && document.documentElement ? document.documentElement.clientWidth : window.innerWidth;
      const screenH = window.innerHeight;

      const pos = computeBubblePosition({
        rect: { top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width },
        screenW,
        screenH,
        isMobile,
      });

      setSelectionPopup({
        show: true,
        text,
        x: pos.x,
        y: pos.y,
        below: pos.below,
      });
    } catch {
      setSelectionPopup((prev) => (prev.show ? { ...prev, show: false } : prev));
    }
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = (): void => {
      handleSelection();
    };

    const onMouseUp = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, 20);
    };

    const onTouchEnd = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, 60);
    };

    const onSelectionChange = (): void => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        if (timer) clearTimeout(timer);
        setSelectionPopup((prev) => (prev.show ? { ...prev, show: false } : prev));
      } else {
        if (timer) clearTimeout(timer);
        timer = setTimeout(run, 140);
      }
    };

    const onScrollOrResize = (): void => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length >= 2) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(run, 60);
      }
    };

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('selectionchange', onSelectionChange);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('selectionchange', onSelectionChange);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize);
    };
  }, [handleSelection]);

  return { selectionPopup, setSelectionPopup, closePopup, handleSelection };
}
