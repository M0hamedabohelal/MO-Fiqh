import { useEffect, useRef } from 'react';

// غير معرّفة في أنواع TypeScript بعد
interface CloseWatcher { onclose: (() => void) | null; destroy(): void }

/**
 * زر الرجوع في أندرويد يغلق النافذة المفتوحة بدل مغادرة الصفحة خلفها، بلا لمس سجل التنقل.
 * متصفح بلا دعم (سامسونج وسفاري) يبقى على سلوكه السابق.
 */
export function useCloseWatcher(isOpen: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    const { CloseWatcher } = window as unknown as { CloseWatcher?: new () => CloseWatcher };
    if (!isOpen || !CloseWatcher) return undefined;
    const watcher = new CloseWatcher();
    watcher.onclose = () => onCloseRef.current();
    return () => watcher.destroy();
  }, [isOpen]);
}
