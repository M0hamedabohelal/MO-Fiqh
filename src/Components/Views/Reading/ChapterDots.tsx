import { useLayoutEffect, useRef } from 'react';
import { triggerHaptic } from '../../../utils/haptics';
import { toArabicNumerals } from '../../../utils/numerals';
import type { Lesson } from '../../../types';

interface ChapterDotsProps {
  lessons: Lesson[];
  currentLessonId: number | string;
  readLessonIds: string[];
  onSelect: (lesson: Lesson) => void;
}

/** نقاط مسائل الباب: موضع القارئ فيه، وقفزة مباشرة إلى أي مسألة منه. */
export const ChapterDots = ({ lessons, currentLessonId, readLessonIds, onSelect }: ChapterDotsProps) => {
  const stripRef = useRef<HTMLDivElement | null>(null);

  // الباب الطويل أعرض من الشاشة: المسألة الحالية في الوسط. الفرق بالمواضع يصح في RTL وLTR
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const active = strip?.querySelector('[aria-selected="true"]');
    if (!strip || !active) return;
    const a = active.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    strip.scrollLeft += (a.left + a.width / 2) - (s.left + s.width / 2);
  }, [currentLessonId, lessons]);

  return (
    <div ref={stripRef} className="chapter-pager-dots" role="tablist" aria-label="مسائل هذا الباب" data-swipe-ignore>
      {lessons.map((lesson, index) => {
        const isCurrent = String(lesson.id) === String(currentLessonId);
        const label = `المسألة ${toArabicNumerals(index + 1)}: ${lesson.title}`;
        return (
          <button
            key={lesson.id}
            type="button"
            role="tab"
            aria-selected={isCurrent}
            aria-label={label}
            title={label}
            onClick={() => {
              triggerHaptic('selection');
              onSelect(lesson);
            }}
            className={`chapter-dot ${isCurrent ? 'active' : ''} ${readLessonIds.includes(String(lesson.id)) ? 'is-read' : ''}`}
          />
        );
      })}
    </div>
  );
};
