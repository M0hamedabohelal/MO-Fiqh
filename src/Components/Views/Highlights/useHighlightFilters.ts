import { useMemo } from 'react';
import type { HighlightItem, Lesson } from '../../../types';
import {
  computeAvailableBooks,
  computeColorCounts,
  filterHighlights,
  filterNotes,
  type HighlightBookOption,
  type NoteEntry,
} from '../../../features/highlights/filters';

interface UseHighlightFiltersArgs {
  highlights: HighlightItem[];
  notes: Record<string, string>;
  lessons: Lesson[];
  query: string;
  selectedBook: string;
  selectedColor: string;
}

interface UseHighlightFiltersReturn {
  q: string;
  availableBooks: HighlightBookOption[];
  colorCounts: Record<string, number>;
  filteredHighlights: HighlightItem[];
  filteredNotes: NoteEntry[];
  hasAnySavedContent: boolean;
}

/**
 * يغلّف منطق التصفية والإحصاء النقي في شاشة الفوائد، ويعيد نفس المخرجات السابقة تمامًا.
 */
export function useHighlightFilters({
  highlights,
  notes,
  lessons,
  query,
  selectedBook,
  selectedColor,
}: UseHighlightFiltersArgs): UseHighlightFiltersReturn {
  const hasAnySavedContent =
    highlights.length > 0 || Object.values(notes).some((t) => t && String(t).trim());

  const availableBooks = useMemo(
    () => computeAvailableBooks(highlights, lessons),
    [highlights, lessons],
  );

  const colorCounts = useMemo(() => computeColorCounts(highlights), [highlights]);

  const q = query.trim();

  const filteredHighlights = useMemo(
    () => filterHighlights(highlights, lessons, selectedBook, selectedColor, q),
    [highlights, lessons, selectedBook, selectedColor, q],
  );

  const filteredNotes = useMemo(
    () => filterNotes(notes, lessons, q),
    [notes, lessons, q],
  );

  return { q, availableBooks, colorCounts, filteredHighlights, filteredNotes, hasAnySavedContent };
}
