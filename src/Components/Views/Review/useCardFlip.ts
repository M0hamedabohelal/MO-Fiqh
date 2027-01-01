import { useCallback, useRef } from 'react';
import type { RefObject } from 'react';
import { flushSync } from 'react-dom';
import { prefersReducedMotion } from '../../../utils/motion';

const HALF_TURN_MS = 140;

/**
 * يقلب البطاقة حول محورها الرأسي، ويبدّل الوجه (commit) لحظة انتصاف الدوران حين تكون
 * على حدّها فلا يُرى التبديل. مع تقليل الحركة أو غياب الدعم: تبديل فوري.
 */
export function useCardFlip(cardRef: RefObject<HTMLElement | null>, commit: () => void): () => void {
  const turning = useRef(false);

  return useCallback(() => {
    if (turning.current) return;
    const card = cardRef.current;
    if (!card?.animate || prefersReducedMotion()) {
      commit();
      return;
    }

    // مركز الدوران في وسط الجزء الظاهر: البطاقة قد تكون أطول من الشاشة بكثير
    const { top, height } = card.getBoundingClientRect();
    const transformOrigin = `50% ${Math.min(Math.max(window.innerHeight / 2 - top, 0), height)}px`;
    const turn = (from: number, to: number, easing: string) => card.animate(
      [from, to].map((deg) => ({ transformOrigin, transform: `perspective(1200px) rotateY(${deg}deg)` })),
      { duration: HALF_TURN_MS, easing, fill: 'forwards' },
    );

    turning.current = true;
    const out = turn(0, 90, 'ease-in');
    out.onfinish = () => {
      flushSync(commit);
      turning.current = false;
      const back = turn(-90, 0, 'ease-out');
      out.cancel();
      back.onfinish = () => back.cancel();
    };
  }, [cardRef, commit]);
}
