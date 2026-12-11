import { useEffect } from 'react';
import type { Lesson } from '../../../types';
import { normalizeWithIndex } from '../../../utils/glossaryUtil';

function preheatLesson(target?: Lesson): void {
  if (!target) return;
  if (target.mainText) {
    normalizeWithIndex(target.mainText);
  }
  if (target.sheikhExplanation) {
    normalizeWithIndex(target.sheikhExplanation);
  }
  if (target.mediaUrl && typeof Image !== 'undefined') {
    const img = new Image();
    img.src = target.mediaUrl;
  }
}

/**
 * تسخين استباقي في خلفية المتصفح (Zero-Latency Background Pre-heat)
 * للمسألة السابقة والتالية أثناء وقت الخمول.
 */
export function useLessonPreheat(prevLesson?: Lesson, nextLesson?: Lesson): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const idleCb = window.requestIdleCallback || ((cb: () => void) => window.setTimeout(cb, 200));
    const cancelCb = window.cancelIdleCallback || ((id: number) => window.clearTimeout(id));

    const handle = idleCb(() => {
      preheatLesson(nextLesson);
      preheatLesson(prevLesson);
    });

    return () => cancelCb(handle as number);
  }, [nextLesson, prevLesson]);
}
