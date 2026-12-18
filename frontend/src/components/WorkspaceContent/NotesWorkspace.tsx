import { useEffect, useRef, useState, type FormEvent } from 'react';

import { useAppDispatch } from '../../hooks';
import {
  kmsApi,
  noteTags,
  useCreateNoteMutation,
  useDeleteNoteMutation,
  useListMaterialsQuery,
  useListNotesQuery,
  useListSectionsQuery,
  useUpdateNoteMutation,
  type MaterialResponse,
  type NoteResponse,
  type NoteUpdateRequest,
  type SectionResponse,
} from '../../redux/api';
import { normalizeApiError } from '../../utils/errors';
import { ConfirmDialog } from '../ConfirmDialog';
import { useLaunchWorkspace } from '../LaunchWorkspace';
import { ResourceActions } from '../ResourceActions';
import { StatusNotice } from '../StatusNotice';
import { Button, SelectField, TextAreaField, TextField } from '../ui';
import {
  NOTE_PRIORITY_LABELS,
  NOTE_PRIORITY_OPTIONS,
  NOTE_STATUS_LABELS,
  NOTE_STATUS_OPTIONS,
  sortByPosition,
} from './contentLabels';
import { WorkspaceDialog } from './WorkspaceDialog';
import styles from './WorkspaceContent.module.scss';

type NoteFormState = { mode: 'create' } | { mode: 'edit'; note: NoteResponse };

function createNoteFallback(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="create-note"]');
}

interface NoteFormDialogProps {
  state: NoteFormState;
  launchId: number;
  materials: readonly MaterialResponse[];
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
}

function NoteFormDialog({ state, launchId, materials, onClose, fallbackFocus }: NoteFormDialogProps) {
  const dispatch = useAppDispatch();
  const editing = state.mode === 'edit' ? state.note : null;
  const initialMaterialValue =
    editing && editing.material_id !== null && materials.some((material) => material.id === editing.material_id)
      ? String(editing.material_id)
      : '';
  const [title, setTitle] = useState(editing?.title ?? '');
  const [content, setContent] = useState(editing?.content ?? '');
  const [problem, setProblem] = useState(editing?.problem_or_practice ?? '');
  const [solution, setSolution] = useState(editing?.proposed_solution ?? '');
  const [priority, setPriority] = useState<NoteResponse['priority']>(editing?.priority ?? 'medium');
  const [status, setStatus] = useState<NoteResponse['status']>(editing?.status ?? 'open');
  const [materialId, setMaterialId] = useState(initialMaterialValue);
  const [errors, setErrors] = useState<{ title?: string; content?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [invalidAttempt, setInvalidAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const pendingRef = useRef(false);
  const [createNote] = useCreateNoteMutation();
  const [updateNote] = useUpdateNoteMutation();

  function validate(): boolean {
    const next: { title?: string; content?: string } = {};

    if (title.trim() === '') {
      next.title = 'Введите заголовок заметки';
    }

    if (content.trim() === '') {
      next.content = 'Введите содержание заметки';
    }

    setErrors(next);

    const valid = Object.keys(next).length === 0;

    if (!valid) {
      setInvalidAttempt((value) => value + 1);
    }

    return valid;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pendingRef.current) {
      return;
    }

    if (!validate()) {
      setFormError(null);

      return;
    }

    setFormError(null);
    pendingRef.current = true;
    setSubmitting(true);

    try {
      const problemValue = problem.trim() === '' ? null : problem;
      const solutionValue = solution.trim() === '' ? null : solution;
      const materialValue = materialId === '' ? null : Number(materialId);

      if (editing) {
        const request: NoteUpdateRequest = {};

        if (title.trim() !== editing.title) {
          request.title = title.trim();
        }

        if (content !== editing.content) {
          request.content = content;
        }

        if (problemValue !== editing.problem_or_practice) {
          request.problem_or_practice = problemValue;
        }

        if (solutionValue !== editing.proposed_solution) {
          request.proposed_solution = solutionValue;
        }

        if (priority !== editing.priority) {
          request.priority = priority;
        }

        if (status !== editing.status) {
          request.status = status;
        }

        const originalMaterialValue =
          editing.material_id !== null && materials.some((material) => material.id === editing.material_id)
            ? String(editing.material_id)
            : '';

        if (materialId !== originalMaterialValue) {
          request.material_id = materialValue;
        }

        if (Object.keys(request).length > 0) {
          await updateNote({
            noteId: editing.id,
            noteUpdateRequest: request,
          }).unwrap();
          dispatch(kmsApi.util.invalidateTags([noteTags.list(launchId)]));
        }
      } else {
        await createNote({
          launchId,
          noteCreateRequest: {
            title: title.trim(),
            content,
            problem_or_practice: problemValue,
            proposed_solution: solutionValue,
            priority,
            status,
            material_id: materialValue,
          },
        }).unwrap();
      }

      pendingRef.current = false;
      setSubmitting(false);
      onClose();
    } catch (raw) {
      pendingRef.current = false;
      setSubmitting(false);
      setFormError(normalizeApiError(raw).message);
    }
  }

  function handleClose() {
    if (submitting) {
      return;
    }

    onClose();
  }

  const materialOptions = materials.map((material) => ({
    value: String(material.id),
    label: material.title,
  }));

  return (
    <WorkspaceDialog
      title={editing ? 'Редактировать заметку' : 'Создать заметку'}
      pending={submitting}
      onClose={handleClose}
      fallbackFocus={fallbackFocus}
      focusInvalidToken={invalidAttempt > 0 ? invalidAttempt : formError}
    >
      <form className={styles.form} onSubmit={(event) => void handleSubmit(event)} noValidate>
        <TextField
          label="Заголовок"
          name="noteTitle"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setErrors((previous) => ({ ...previous, title: undefined }));
          }}
          error={errors.title}
          required
        />
        <div className={styles.formGrid}>
          <SelectField
            label="Приоритет"
            name="priority"
            options={NOTE_PRIORITY_OPTIONS}
            value={priority}
            onChange={(event) => setPriority(event.target.value as NoteResponse['priority'])}
          />
          <SelectField
            label="Статус"
            name="status"
            options={NOTE_STATUS_OPTIONS}
            value={status}
            onChange={(event) => setStatus(event.target.value as NoteResponse['status'])}
          />
        </div>
        <SelectField
          label="Материал"
          name="materialId"
          options={materialOptions}
          placeholder="Без материала"
          value={materialId}
          onChange={(event) => setMaterialId(event.target.value)}
        />
        <TextAreaField
          label="Содержание"
          name="content"
          rows={3}
          value={content}
          onChange={(event) => {
            setContent(event.target.value);
            setErrors((previous) => ({ ...previous, content: undefined }));
          }}
          error={errors.content}
          required
        />
        <TextAreaField
          label="Проблема"
          name="problem"
          rows={2}
          value={problem}
          onChange={(event) => setProblem(event.target.value)}
        />
        <TextAreaField
          label="Предлагаемое решение"
          name="solution"
          rows={2}
          value={solution}
          onChange={(event) => setSolution(event.target.value)}
        />
        {formError ? (
          <p className={styles.formError} role="alert">
            {formError}
          </p>
        ) : null}
        <div className={styles.actions}>
          <Button variant="ghost" onClick={handleClose} disabled={submitting}>
            Отмена
          </Button>
          <Button type="submit" disabled={submitting}>
            {editing ? 'Сохранить' : 'Создать'}
          </Button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}

interface DeleteNoteDialogProps {
  note: NoteResponse;
  launchId: number;
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
}

function DeleteNoteDialog({ note, launchId, onClose, fallbackFocus }: DeleteNoteDialogProps) {
  const dispatch = useAppDispatch();
  const [deleteNote, deleteState] = useDeleteNoteMutation();
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const pending = deleteState.isLoading;

  async function confirm() {
    if (pendingRef.current) {
      return;
    }

    pendingRef.current = true;
    setError(null);

    try {
      await deleteNote({ noteId: note.id }).unwrap();
      dispatch(kmsApi.util.invalidateTags([noteTags.list(launchId)]));
      onClose();
    } catch (raw) {
      setError(normalizeApiError(raw).message);
    } finally {
      pendingRef.current = false;
    }
  }

  return (
    <ConfirmDialog
      open
      title={`Удалить заметку «${note.title}»?`}
      description={
        <>
          <p>
            Заметка будет удалена без возможности восстановления. Материалы, разделы и файлы не
            удаляются.
          </p>
          {error ? <p role="alert">{error}</p> : null}
        </>
      }
      confirmLabel="Удалить заметку"
      pending={pending}
      onConfirm={() => void confirm()}
      onCancel={() => {
        if (!pending) {
          setError(null);
          onClose();
        }
      }}
      fallbackFocus={fallbackFocus}
    />
  );
}

function linkedMaterial(
  note: NoteResponse,
  materials: readonly MaterialResponse[],
): MaterialResponse | null {
  if (note.material_id === null) {
    return null;
  }

  return materials.find((material) => material.id === note.material_id) ?? null;
}

function linkedSection(
  note: NoteResponse,
  sections: readonly SectionResponse[],
): SectionResponse | null {
  if (note.section_id === null) {
    return null;
  }

  return sections.find((section) => section.id === note.section_id) ?? null;
}

/** Screens 20–25: notes list/detail, editor dialog, filters and safe link handling. */
export function NotesWorkspace() {
  const { launch } = useLaunchWorkspace();
  const launchId = launch.id;
  const notesQuery = useListNotesQuery({ launchId });
  const materialsQuery = useListMaterialsQuery({ launchId });
  const sectionsQuery = useListSectionsQuery({ launchId });
  const [selectedNoteId, setSelectedNoteId] = useState<number | null>(null);
  const [noteDialog, setNoteDialog] = useState<NoteFormState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<NoteResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<'' | NoteResponse['status']>('');
  const [priorityFilter, setPriorityFilter] = useState<'' | NoteResponse['priority']>('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const notes = Object.values(notesQuery.data ?? {}).sort((left, right) => left.id - right.id);
  const materials = sortByPosition(Object.values(materialsQuery.data ?? {}));
  const sections = sortByPosition(Object.values(sectionsQuery.data ?? {}));
  const notesError = notesQuery.error ? normalizeApiError(notesQuery.error) : null;
  const hasFilters = statusFilter !== '' || priorityFilter !== '';
  const visibleNotes = notes.filter(
    (note) =>
      (statusFilter === '' || note.status === statusFilter) &&
      (priorityFilter === '' || note.priority === priorityFilter),
  );

  const selectedNote =
    selectedNoteId === null
      ? null
      : notes.find((note) => note.id === selectedNoteId) ?? null;

  useEffect(() => {
    if (!filtersOpen) {
      return;
    }

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') {
        return;
      }

      event.preventDefault();
      setFiltersOpen(false);
      document.querySelector<HTMLElement>('[data-testid="notes-filters-toggle"]')?.focus();
    }

    window.addEventListener('keydown', handleEscape);

    return () => window.removeEventListener('keydown', handleEscape);
  }, [filtersOpen]);

  function resetFilters() {
    setStatusFilter('');
    setPriorityFilter('');
  }

  return (
    <div className={styles.page} data-testid="launch-notes-page">
      <div className={styles.pageHeader}>
        <h2 className={styles.pageTitle}>Заметки</h2>
        <Button data-testid="create-note" onClick={() => setNoteDialog({ mode: 'create' })}>
          Новая заметка<span className="visually-hidden"> — Создать заметку</span>
        </Button>
      </div>

      {notesQuery.isLoading ? <StatusNotice title="Загрузка заметок…" /> : null}

      {notesError ? (
        <StatusNotice
          tone="error"
          title="Не удалось загрузить заметки"
          onRetry={() => {
            void notesQuery.refetch();
          }}
        >
          {notesError.message}
        </StatusNotice>
      ) : null}

      {notesQuery.data !== undefined ? (
        <>
          <div className={styles.filterBar}>
            <div className={styles.toolbarGroup}>
              <span className={styles.meta}>Всего: {notes.length}</span>
              {hasFilters ? <span className={styles.meta}>Показано: {visibleNotes.length}</span> : null}
            </div>
            <div className={styles.filterSelect}>
              <SelectField
                label="Статус"
                name="statusFilter"
                options={NOTE_STATUS_OPTIONS}
                placeholder="Все статусы"
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as '' | NoteResponse['status'])
                }
              />
            </div>
            <div className={styles.filterSelect}>
              <SelectField
                label="Приоритет"
                name="priorityFilter"
                options={NOTE_PRIORITY_OPTIONS}
                placeholder="Все приоритеты"
                value={priorityFilter}
                onChange={(event) =>
                  setPriorityFilter(event.target.value as '' | NoteResponse['priority'])
                }
              />
            </div>
            <div className={styles.toolbarGroup}>
              <Button
                variant="secondary"
                data-testid="notes-filters-toggle"
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((open) => !open)}
              >
                Фильтры
              </Button>
              {hasFilters ? (
                <Button variant="ghost" onClick={resetFilters}>
                  Сбросить фильтры
                </Button>
              ) : null}
            </div>
          </div>

          {filtersOpen ? (
            <div className={styles.filterPanel} role="group" aria-label="Фильтры заметок">
              <div className={styles.filterGroup}>
                <p className={styles.filterGroupLabel}>Статус</p>
                {(Object.entries(NOTE_STATUS_LABELS) as Array<[NoteResponse['status'], string]>).map(
                  ([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={styles.filterChip}
                      aria-pressed={statusFilter === value}
                      onClick={() => setStatusFilter(value)}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
              <div className={styles.filterGroup}>
                <p className={styles.filterGroupLabel}>Приоритет</p>
                {(Object.entries(NOTE_PRIORITY_LABELS) as Array<[NoteResponse['priority'], string]>).map(
                  ([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={styles.filterChip}
                      aria-pressed={priorityFilter === value}
                      onClick={() => setPriorityFilter(value)}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
              <div className={styles.actions}>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setFiltersOpen(false);
                    document
                      .querySelector<HTMLElement>('[data-testid="notes-filters-toggle"]')
                      ?.focus();
                  }}
                >
                  Применить
                </Button>
              </div>
            </div>
          ) : null}

          {notes.length === 0 ? (
            <div className={styles.emptyState}>
              <p className={styles.emptyText}>Пока нет заметок. Создайте первую заметку запуска.</p>
            </div>
          ) : visibleNotes.length === 0 ? (
            <div className={styles.emptyState}>
              <p className={styles.emptyText}>Ничего не найдено по выбранным фильтрам.</p>
            </div>
          ) : (
            <ul className={styles.noteList}>
              {visibleNotes.map((note) => {
                const material = linkedMaterial(note, materials);
                const section = linkedSection(note, sections);

                return (
                  <li key={note.id} className={styles.noteItem} data-testid={`note-row-${String(note.id)}`}>
                    <div className={styles.rowBody}>
                      <button
                        type="button"
                        className={styles.titleButton}
                        onClick={() => setSelectedNoteId(note.id)}
                      >
                        {note.title}
                      </button>
                      {note.problem_or_practice ? (
                        <div>
                          <span className={styles.meta}>Проблема</span>
                          <p className={styles.rowText}>{note.problem_or_practice}</p>
                        </div>
                      ) : null}
                      {note.proposed_solution ? (
                        <div>
                          <span className={styles.meta}>Предлагаемое решение</span>
                          <p className={styles.rowText}>{note.proposed_solution}</p>
                        </div>
                      ) : null}
                      <p className={styles.meta}>
                        <span>{NOTE_PRIORITY_LABELS[note.priority]}</span>
                        <span>{NOTE_STATUS_LABELS[note.status]}</span>
                        {material ? <span>{material.title}</span> : null}
                        {section ? <span>{section.title}</span> : null}
                      </p>
                    </div>
                    <ResourceActions
                      triggerLabel={`Меню заметки ${note.title}`}
                      testId={`note-menu-${String(note.id)}`}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.menuItem}
                        onClick={() => setNoteDialog({ mode: 'edit', note })}
                      >
                        Редактировать
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.menuItemDanger}
                        onClick={() => setDeleteTarget(note)}
                      >
                        Удалить заметку
                      </button>
                    </ResourceActions>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : null}

      {selectedNote ? (
        <section className={styles.detailPanel} aria-label="Просмотр заметки">
          <div className={styles.detailHeader}>
            <h3 className={styles.detailTitle}>Заметка: {selectedNote.title}</h3>
            <div className={styles.detailActions}>
              <Button
                variant="secondary"
                onClick={() => setNoteDialog({ mode: 'edit', note: selectedNote })}
              >
                Редактировать
              </Button>
              <Button variant="ghost" onClick={() => setDeleteTarget(selectedNote)}>
                Удалить заметку
              </Button>
            </div>
          </div>
          <dl className={styles.detailFields}>
            <dt>Содержание</dt>
            <dd>{selectedNote.content}</dd>
            <dt>Проблема</dt>
            <dd>{selectedNote.problem_or_practice ?? '—'}</dd>
            <dt>Предлагаемое решение</dt>
            <dd>{selectedNote.proposed_solution ?? '—'}</dd>
            <dt>Приоритет</dt>
            <dd>{NOTE_PRIORITY_LABELS[selectedNote.priority]}</dd>
            <dt>Статус</dt>
            <dd>{NOTE_STATUS_LABELS[selectedNote.status]}</dd>
            {linkedMaterial(selectedNote, materials) ? (
              <>
                <dt>Материал</dt>
                <dd>{linkedMaterial(selectedNote, materials)?.title}</dd>
              </>
            ) : null}
            {linkedSection(selectedNote, sections) ? (
              <>
                <dt>Раздел</dt>
                <dd>{linkedSection(selectedNote, sections)?.title}</dd>
              </>
            ) : null}
          </dl>
        </section>
      ) : null}

      {noteDialog ? (
        <NoteFormDialog
          state={noteDialog}
          launchId={launchId}
          materials={materials}
          onClose={() => setNoteDialog(null)}
          fallbackFocus={
            noteDialog.mode === 'edit'
              ? () =>
                  document.querySelector<HTMLElement>(
                    `[data-testid="note-menu-${String(noteDialog.note.id)}"]`,
                  ) ?? createNoteFallback()
              : createNoteFallback
          }
        />
      ) : null}

      {deleteTarget ? (
        <DeleteNoteDialog
          note={deleteTarget}
          launchId={launchId}
          onClose={() => setDeleteTarget(null)}
          fallbackFocus={
            () =>
              document.querySelector<HTMLElement>(
                `[data-testid="note-menu-${String(deleteTarget.id)}"]`,
              ) ?? createNoteFallback()
          }
        />
      ) : null}
    </div>
  );
}
