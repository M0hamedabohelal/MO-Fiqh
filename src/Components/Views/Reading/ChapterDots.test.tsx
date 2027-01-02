// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ChapterDots } from './ChapterDots';
import type { Lesson } from '../../../types';

describe('ChapterDots', () => {
  afterEach(cleanup);

  it('يعرض نقطة لكل مسألة في الباب، ويميّز الحالية والمقروءة، وينقل عند الضغط', () => {
    const lessons = ['الأولى', 'الثانية', 'الثالثة'].map((title, i) => ({ id: i + 1, title }) as unknown as Lesson);
    const onSelect = vi.fn();
    render(<ChapterDots lessons={lessons} currentLessonId="2" readLessonIds={['1']} onSelect={onSelect} />);

    const dots = screen.getAllByRole('tab');
    expect(dots.map((dot) => dot.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
    expect(dots[0].classList.contains('is-read')).toBe(true);
    expect(dots[2].getAttribute('aria-label')).toBe('المسألة ٣: الثالثة');
    fireEvent.click(dots[2]);
    expect(onSelect).toHaveBeenCalledWith(lessons[2]);
  });
});
