import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { prefersReducedMotion } from '../../../utils/motion';

interface StopRibbonProps {
  /** true بعد ضغط المستخدم مباشرة؛ يُستهلك هنا حتى لا تتكرر الحركة عند العودة للمسألة */
  tappedRef: RefObject<boolean>;
}

/**
 * شريط قماشي كشريط المصحف عند علامة الوقوف. يتدلى في هامش الصفحة خارج تدفق النص،
 * فلا يزيح سطرًا ولا يغطي كلمة. ينسدل بعد الضغط فقط، ويظهر ساكنًا فيما عداه.
 */
export const StopRibbon = ({ tappedRef }: StopRibbonProps) => {
  const ref = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    if (!tappedRef.current) return;
    tappedRef.current = false;
    if (prefersReducedMotion()) return;
    ref.current?.animate?.(
      [
        { transform: 'perspective(300px) rotateX(-85deg) scaleY(0.4)' },
        { transform: 'perspective(300px) rotateX(14deg) scaleY(1.06)', offset: 0.7 },
        { transform: 'none' },
      ],
      { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
  }, [tappedRef]);

  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-testid="stop-ribbon"
      style={{
        position: 'absolute',
        top: 0,
        right: '-18px',
        width: '11px',
        height: '76px',
        transformOrigin: 'top',
        pointerEvents: 'none',
        background: 'linear-gradient(to left, rgba(0,0,0,0.28), transparent 45%), var(--accent-color)',
        clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% calc(100% - 7px), 0 100%)',
      }}
    />
  );
};
