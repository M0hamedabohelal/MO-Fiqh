// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import AdminLessonsTab from './AdminLessonsTab';

const { fetchLessonRevisions } = vi.hoisted(() => ({ fetchLessonRevisions: vi.fn() }));

vi.mock('../../firebase/services', () => ({
  createLesson: vi.fn(),
  updateLesson: vi.fn(),
  deleteLessonById: vi.fn(),
  fetchLessonRevisions,
  fetchDeletedLessons: vi.fn(),
  restoreDeletedLesson: vi.fn(),
}));
vi.mock('../../errors/useConfirm', () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock('../Layout/AppContext', () => ({ useApp: () => ({}) }));
vi.mock('./Lessons/BulkImportSection', () => ({ BulkImportSection: () => null }));
vi.mock('./Lessons/LessonEditForm', () => ({ LessonEditForm: () => null }));
vi.mock('./Lessons/DeletedLessonsSection', () => ({ DeletedLessonsSection: () => null }));

describe('AdminLessonsTab revision history requests', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('ignores a delayed response after the user switches to another lesson', async () => {
    let resolveFirst!: (value: { id: string; lesson: { title: string }; savedAt: number }[]) => void;
    fetchLessonRevisions
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce([{ id: 'revision-2', lesson: { title: 'Second lesson revision' }, savedAt: 2 }]);

    render(
      <AdminLessonsTab
        lessons={[
          { id: 1, _docId: 'lesson-1', title: 'First lesson', bookName: 'Book' } as never,
          { id: 2, _docId: 'lesson-2', title: 'Second lesson', bookName: 'Book' } as never,
        ]}
        cloudBackupReady
        onDataChanged={async () => true}
        flash={vi.fn()}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'سجل التعديلات' })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'سجل التعديلات' })[1]);
    expect(await screen.findByText('Second lesson revision')).toBeTruthy();

    await act(async () => {
      resolveFirst([{ id: 'revision-1', lesson: { title: 'Stale first lesson revision' }, savedAt: 1 }]);
    });

    expect(screen.getByText('سجل تعديل المسألة: Second lesson')).toBeTruthy();
    expect(screen.getByText('Second lesson revision')).toBeTruthy();
    expect(screen.queryByText('Stale first lesson revision')).toBeNull();
  });
});
