import { useEffect, useId, useRef, useState, type FormEvent } from 'react';

import addIcon from '../../assets/icon-add.svg';
import editIcon from '../../assets/icon-edit.svg';
import fileIcon from '../../assets/icon-file.svg';
import filterIcon from '../../assets/icon-filter.svg';
import trashIcon from '../../assets/icon-trash-dark.svg';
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
import { StatusNotice } from '../StatusNotice';
import {
  NOTE_PRIORITY_LABELS,
  NOTE_STATUS_LABELS,
  sortByPosition,
} from './contentLabels';
import { WorkspaceDialog } from './WorkspaceDialog';
import styles from './NotesWorkspace.module.scss';

type NoteFormState = { mode: 'create' } | { mode: 'edit'; note: NoteResponse };

const PRIORITY_ORDER: ReadonlyArray<NoteResponse['priority']> = ['high', 'medium', 'low'];
const STATUS_ORDER: ReadonlyArray<NoteResponse['status']> = ['open', 'in_progress', 'done'];

const PRIORITY_BADGE_CLASS: Record<NoteResponse['priority'], string | undefined> = {
  high: styles.badgePriorityHigh,
  medium: styles.badgePriorityMedium,
  low: styles.badgePriorityLow,
};

const STATUS_BADGE_CLASS: Record<NoteResponse['status'], string | undefined> = {
  open: styles.badgeStatusOpen,
  in_progress: styles.badgeStatusProgress,
  done: styles.badgeStatusDone,
};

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
  const idBase = useId();
  const titleId = `${idBase}-title`;
  const titleErrorId = `${idBase}-title-error`;
  const contentId = `${idBase}-content`;
  const contentErrorId = `${idBase}-content-error`;
  const problemId = `${idBase}-problem`;
  const solutionId = `${idBase}-solution`;
  const priorityId = `${idBase}-priority`;
  const statusId = `${idBase}-status`;
  const materialIdField = `${idBase}-material`;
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

  return (
    <WorkspaceDialog
      title={editing ? 'Редактировать заметку' : 'Создать заметку'}
      pending={submitting}
      onClose={handleClose}
      fallbackFocus={fallbackFocus}
      focusInvalidToken={invalidAttempt > 0 ? invalidAttempt : formError}
      wide
    >
      <form className={styles.form} onSubmit={(event) => void handleSubmit(event)} noValidate>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor={titleId}>
            Заголовок
          </label>
          <div
            className={
              errors.title ? `${styles.inputBox} ${styles.invalidControl}` : styles.inputBox
            }
          >
            <input
              id={titleId}
              name="noteTitle"
              type="text"
              className={styles.input}
              value={title}
              placeholder="Введите заголовок..."
              required
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={errors.title ? titleErrorId : undefined}
              onChange={(event) => {
                setTitle(event.target.value);
                setErrors((previous) => ({ ...previous, title: undefined }));
              }}
            />
          </div>
          {errors.title ? (
            <p id={titleErrorId} className={styles.fieldError} role="alert">
              {errors.title}
            </p>
          ) : null}
        </div>

        <div className={styles.twoColRow}>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor={priorityId}>
              Приоритет
            </label>
            <select
              id={priorityId}
              name="priority"
              className={styles.selectBox}
              value={priority}
              onChange={(event) =>
                setPriority(event.target.value as NoteResponse['priority'])
              }
            >
              {PRIORITY_ORDER.map((value) => (
                <option key={value} value={value}>
                  {NOTE_PRIORITY_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor={statusId}>
              Статус
            </label>
            <select
              id={statusId}
              name="status"
              className={styles.selectBox}
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as NoteResponse['status'])
              }
            >
              {STATUS_ORDER.map((value) => (
                <option key={value} value={value}>
                  {NOTE_STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor={materialIdField}>
            Материал
          </label>
          <select
            id={materialIdField}
            name="materialId"
            className={styles.selectBox}
            value={materialId}
            onChange={(event) => setMaterialId(event.target.value)}
          >
            <option value="">Без материала</option>
            {materials.map((material) => (
              <option key={material.id} value={String(material.id)}>
                {material.title}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor={contentId}>
            Что произошло
          </label>
          <textarea
            id={contentId}
            name="content"
            rows={2}
            className={
              errors.content ? `${styles.textarea} ${styles.invalidControl}` : styles.textarea
            }
            value={content}
            required
            aria-invalid={errors.content ? true : undefined}
            aria-describedby={errors.content ? contentErrorId : undefined}
            onChange={(event) => {
              setContent(event.target.value);
              setErrors((previous) => ({ ...previous, content: undefined }));
            }}
          />
          {errors.content ? (
            <p id={contentErrorId} className={styles.fieldError} role="alert">
              {errors.content}
            </p>
          ) : null}
        </div>

        <div className={styles.twoColRow}>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor={problemId}>
              Проблема
            </label>
            <textarea
              id={problemId}
              name="problem"
              rows={3}
              className={styles.textarea}
              value={problem}
              onChange={(event) => setProblem(event.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor={solutionId}>
              Предлагаемое решение
            </label>
            <textarea
              id={solutionId}
              name="solution"
              rows={3}
              className={styles.textarea}
              value={solution}
              onChange={(event) => setSolution(event.target.value)}
            />
          </div>
        </div>

        {formError ? (
          <p className={styles.formError} role="alert">
            {formError}
          </p>
        ) : null}

        <div className={styles.modalFooter}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnGhost}`}
            onClick={handleClose}
            disabled={submitting}
          >
            Отмена
          </button>
          <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={submitting}>
            Сохранить
          </button>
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

/** Screens 21–25: notes list/detail, editor dialog, filters and safe link handling. */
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

  function closeFilters() {
    setFiltersOpen(false);
    document.querySelector<HTMLElement>('[data-testid="notes-filters-toggle"]')?.focus();
  }

  function resetAndCloseFilters() {
    resetFilters();
    closeFilters();
  }

  const hasVisibleNotes = visibleNotes.length > 0;
  const selectedMaterial = selectedNote ? linkedMaterial(selectedNote, materials) : null;
  const selectedSection = selectedNote ? linkedSection(selectedNote, sections) : null;

  return (
    <div className={styles.page} data-testid="launch-notes-page">
      <h2 className="visually-hidden">Заметки</h2>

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
          <div className={styles.toolbarRow}>
            {(() => {
              const filterButton = (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSecondary}`}
                  data-testid="notes-filters-toggle"
                  aria-expanded={notes.length === 0 ? undefined : filtersOpen}
                  onClick={() => {
                    if (notes.length > 0) {
                      setFiltersOpen((open) => !open);
                    }
                  }}
                >
                  <img src={filterIcon} alt="" />
                  <span>Фильтры</span>
                </button>
              );

              if (notes.length === 0) {
                return filterButton;
              }

              return (
                <div className={styles.filterAnchor}>
                  {filterButton}
                  {filtersOpen ? (
                    <div className={styles.filterPopover}>
                  <div>
                    <div className={styles.filterGroupLabel}>Статус</div>
                    <div className={styles.filterChips}>
                      <button
                        type="button"
                        className={
                          statusFilter === ''
                            ? `${styles.filterChip} ${styles.filterChipActive}`
                            : styles.filterChip
                        }
                        aria-pressed={statusFilter === ''}
                        onClick={() => setStatusFilter('')}
                      >
                        Все
                      </button>
                      {STATUS_ORDER.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={
                            statusFilter === value
                              ? `${styles.filterChip} ${styles.filterChipActive}`
                              : styles.filterChip
                          }
                          aria-pressed={statusFilter === value}
                          onClick={() => setStatusFilter(value)}
                        >
                          {NOTE_STATUS_LABELS[value]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className={styles.filterGroupLabel}>Приоритет</div>
                    <div className={styles.filterChips}>
                      <button
                        type="button"
                        className={
                          priorityFilter === ''
                            ? `${styles.filterChip} ${styles.filterChipActive}`
                            : styles.filterChip
                        }
                        aria-pressed={priorityFilter === ''}
                        onClick={() => setPriorityFilter('')}
                      >
                        Все
                      </button>
                      {PRIORITY_ORDER.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={
                            priorityFilter === value
                              ? `${styles.filterChip} ${styles.filterChipActive}`
                              : styles.filterChip
                          }
                          aria-pressed={priorityFilter === value}
                          onClick={() => setPriorityFilter(value)}
                        >
                          {NOTE_PRIORITY_LABELS[value]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className={styles.filterPopoverFooter}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
                      onClick={resetAndCloseFilters}
                    >
                      Сбросить
                    </button>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnPrimary} ${styles.btnSm}`}
                      onClick={closeFilters}
                    >
                      Применить
                    </button>
                  </div>
                </div>
                  ) : null}
                </div>
              );
            })()}

            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              data-testid="create-note"
              onClick={() => setNoteDialog({ mode: 'create' })}
            >
              <img src={addIcon} alt="" />
              <span>Новая заметка</span>
            </button>
          </div>

          {notes.length === 0 ? (
            <section className={styles.emptyStateBox}>
              <div className={styles.emptyStateIcon}>
                <img src={editIcon} alt="" />
              </div>
              <h2 className={styles.emptyStateTitle}>Заметок пока нет</h2>
              <p className={styles.emptyStateDesc}>
                Фиксируйте наблюдения по ходу запуска, сложности студентов и идеи для доработки
                материалов.
              </p>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => setNoteDialog({ mode: 'create' })}
              >
                <img src={addIcon} alt="" />
                <span>Новая заметка</span>
              </button>
            </section>
          ) : !hasVisibleNotes ? (
            <section className={styles.emptyStateBox}>
              <div className={styles.emptyStateIcon}>
                <img src={filterIcon} alt="" />
              </div>
              <h2 className={styles.emptyStateTitle}>По фильтрам ничего не найдено</h2>
              <p className={styles.emptyStateDesc}>
                Нет заметок, подходящих под выбранные статус и приоритет. Попробуйте изменить
                условия или сбросить фильтры.
              </p>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSecondary}`}
                onClick={resetFilters}
              >
                Сбросить фильтры
              </button>
            </section>
          ) : (
            <div className={styles.notesSplit}>
              <div className={styles.notesList}>
                {visibleNotes.map((note) => {
                  const material = linkedMaterial(note, materials);
                  const selected = selectedNoteId === note.id;

                  return (
                    <article
                      key={note.id}
                      className={
                        selected
                          ? `${styles.noteListCard} ${styles.noteListCardSelected}`
                          : styles.noteListCard
                      }
                      data-testid={`note-row-${String(note.id)}`}
                      onClick={() => setSelectedNoteId(note.id)}
                    >
                      <div className={styles.noteListTop}>
                        <h3
                          className={styles.noteListTitle}
                          role="button"
                          tabIndex={0}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedNoteId(note.id);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              setSelectedNoteId(note.id);
                            }
                          }}
                        >
                          {note.title}
                        </h3>
                        <span className={`${styles.badge} ${PRIORITY_BADGE_CLASS[note.priority] ?? ''}`}>
                          {NOTE_PRIORITY_LABELS[note.priority]}
                        </span>
                      </div>
                      <div className={styles.noteListBottom}>
                        <span className={`${styles.badge} ${STATUS_BADGE_CLASS[note.status] ?? ''}`}>
                          {NOTE_STATUS_LABELS[note.status]}
                        </span>
                        {material ? (
                          <span className={styles.noteListRef}>{material.title}</span>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>

              {selectedNote ? (
                <section className={styles.panelCard}>
                  <div className={styles.panelHeader}>
                    <h2 className={styles.panelTitle}>{selectedNote.title}</h2>
                    <div className={styles.panelActions}>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnSecondary} ${styles.btnSm}`}
                        onClick={() => setNoteDialog({ mode: 'edit', note: selectedNote })}
                      >
                        <img src={editIcon} alt="" />
                        <span>Редактировать</span>
                      </button>
                      <button
                        type="button"
                        className={styles.iconBtnBordered}
                        aria-label="Удалить заметку"
                        onClick={() => setDeleteTarget(selectedNote)}
                      >
                        <img src={trashIcon} alt="" />
                      </button>
                    </div>
                  </div>
                  {selectedMaterial ? (
                    <div className={styles.noteDetailRef}>
                      <img src={fileIcon} alt="" />
                      <span>
                        {selectedMaterial.title} ({selectedMaterial.file.original_filename})
                      </span>
                    </div>
                  ) : selectedSection ? (
                    <div className={styles.noteDetailRef}>
                      <img src={fileIcon} alt="" />
                      <span>{selectedSection.title}</span>
                    </div>
                  ) : null}
                  <div className={styles.panelDivider} />
                  <div className={styles.infoStack}>
                    <div>
                      <div className={styles.infoFieldLabel}>Что произошло</div>
                      <p className={styles.infoFieldValue}>{selectedNote.content}</p>
                    </div>
                    <div>
                      <div className={styles.infoFieldLabel}>Проблема</div>
                      <p className={styles.infoFieldValue}>
                        {selectedNote.problem_or_practice ?? '—'}
                      </p>
                    </div>
                    <div>
                      <div className={styles.infoFieldLabel}>Предлагаемое решение</div>
                      <p className={styles.infoFieldValue}>
                        {selectedNote.proposed_solution ?? '—'}
                      </p>
                    </div>
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </>
      ) : null}

      {noteDialog ? (
        <NoteFormDialog
          state={noteDialog}
          launchId={launchId}
          materials={materials}
          onClose={() => setNoteDialog(null)}
          fallbackFocus={createNoteFallback}
        />
      ) : null}

      {deleteTarget ? (
        <DeleteNoteDialog
          note={deleteTarget}
          launchId={launchId}
          onClose={() => setDeleteTarget(null)}
          fallbackFocus={createNoteFallback}
        />
      ) : null}
    </div>
  );
}
