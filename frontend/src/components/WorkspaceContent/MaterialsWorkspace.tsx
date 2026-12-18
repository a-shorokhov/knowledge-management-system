import { useId, useRef, useState, type FormEvent } from 'react';

import { useAppDispatch } from '../../hooks';
import {
  kmsApi,
  materialTags,
  noteTags,
  sectionTags,
  useCreateMaterialMutation,
  useCreateSectionMutation,
  useCreateStoredFileMutation,
  useDeleteMaterialMutation,
  useDeleteSectionMutation,
  useListMaterialsQuery,
  useListSectionsQuery,
  useUpdateMaterialMutation,
  useUpdateSectionMutation,
  type MaterialResponse,
  type MaterialUpdateRequest,
  type SectionResponse,
} from '../../redux/api';
import { normalizeApiError } from '../../utils/errors';
import { ConfirmDialog } from '../ConfirmDialog';
import { useLaunchWorkspace } from '../LaunchWorkspace';
import { ResourceActions } from '../ResourceActions';
import { StatusNotice } from '../StatusNotice';
import { Button, SelectField, TextAreaField, TextField } from '../ui';
import {
  MATERIAL_KIND_LABELS,
  MATERIAL_KIND_OPTIONS,
  MAX_UPLOAD_BYTES,
  formatFileSize,
  searchableText,
  sortByPosition,
} from './contentLabels';
import { WorkspaceDialog } from './WorkspaceDialog';
import styles from './WorkspaceContent.module.scss';

type SectionFormState = { mode: 'create' } | { mode: 'edit'; section: SectionResponse };
type MaterialFormState =
  | { mode: 'create' }
  | { mode: 'edit'; material: MaterialResponse };

function focusTriggerOrDefault(selector: string, fallbackSelector: string): () => HTMLElement | null {
  return () =>
    document.querySelector<HTMLElement>(selector) ??
    document.querySelector<HTMLElement>(fallbackSelector);
}

function sectionFallback(sectionId: number): () => HTMLElement | null {
  return focusTriggerOrDefault(`[data-testid="section-menu-${String(sectionId)}"]`, '[data-testid="add-section"]');
}

function materialFallback(materialId: number): () => HTMLElement | null {
  return focusTriggerOrDefault(
    `[data-testid="material-menu-${String(materialId)}"]`,
    '[data-testid="upload-material"]',
  );
}

function errorAlert(formError: string | null) {
  if (!formError) {
    return null;
  }

  return (
    <p className={styles.formError} role="alert">
      {formError}
    </p>
  );
}

interface SectionFormDialogProps {
  state: SectionFormState;
  launchId: number;
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
}

function SectionFormDialog({ state, launchId, onClose, fallbackFocus }: SectionFormDialogProps) {
  const dispatch = useAppDispatch();
  const editing = state.mode === 'edit' ? state.section : null;
  const [title, setTitle] = useState(editing?.title ?? '');
  const [titleError, setTitleError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [invalidAttempt, setInvalidAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const pendingRef = useRef(false);
  const [createSection] = useCreateSectionMutation();
  const [updateSection] = useUpdateSectionMutation();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pendingRef.current) {
      return;
    }

    const trimmed = title.trim();

    if (trimmed === '') {
      setFormError(null);
      setTitleError('Введите название раздела');
      setInvalidAttempt((value) => value + 1);

      return;
    }

    setTitleError(undefined);
    setFormError(null);
    pendingRef.current = true;
    setSubmitting(true);

    try {
      if (editing) {
        const request: { title?: string } = {};

        if (trimmed !== editing.title) {
          request.title = trimmed;
        }

        if (Object.keys(request).length > 0) {
          await updateSection({
            sectionId: editing.id,
            sectionUpdateRequest: request,
          }).unwrap();
          dispatch(kmsApi.util.invalidateTags([sectionTags.list(launchId)]));
        }
      } else {
        await createSection({
          launchId,
          sectionCreateRequest: { title: trimmed },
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
      title={editing ? 'Переименовать раздел' : 'Новый раздел'}
      pending={submitting}
      onClose={handleClose}
      fallbackFocus={fallbackFocus}
      focusInvalidToken={invalidAttempt > 0 ? invalidAttempt : formError}
    >
      <form className={styles.form} onSubmit={(event) => void handleSubmit(event)} noValidate>
        <TextField
          label="Название раздела"
          name="sectionTitle"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setTitleError(undefined);
          }}
          error={titleError}
          required
        />
        {errorAlert(formError)}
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

interface DeleteSectionDialogProps {
  section: SectionResponse;
  launchId: number;
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
}

function DeleteSectionDialog({ section, launchId, onClose, fallbackFocus }: DeleteSectionDialogProps) {
  const dispatch = useAppDispatch();
  const [deleteSection, deleteState] = useDeleteSectionMutation();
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
      await deleteSection({ sectionId: section.id }).unwrap();
      dispatch(
        kmsApi.util.invalidateTags([
          sectionTags.list(launchId),
          materialTags.list(launchId),
          noteTags.list(launchId),
        ]),
      );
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
      title={`Удалить раздел «${section.title}»?`}
      description={
        <>
          <p>
            Материалы этого раздела будут удалены. Заметки сохранятся — ссылки на раздел и
            материалы будут очищены. Файлы останутся в библиотеке и не удалятся.
          </p>
          {error ? <p role="alert">{error}</p> : null}
        </>
      }
      confirmLabel="Удалить раздел"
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

interface MaterialFormDialogProps {
  state: MaterialFormState;
  launchId: number;
  sections: readonly SectionResponse[];
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
}

function MaterialFormDialog({
  state,
  launchId,
  sections,
  onClose,
  fallbackFocus,
}: MaterialFormDialogProps) {
  const dispatch = useAppDispatch();
  const editing = state.mode === 'edit' ? state.material : null;
  const validInitialSection =
    editing && editing.section_id !== null && sections.some((section) => section.id === editing.section_id)
      ? String(editing.section_id)
      : '';
  const [title, setTitle] = useState(editing?.title ?? '');
  const [kind, setKind] = useState<MaterialResponse['kind']>(editing?.kind ?? 'plan');
  const [sectionId, setSectionId] = useState(validInitialSection);
  const [description, setDescription] = useState(editing?.description ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [stagedUploadId, setStagedUploadId] = useState<number | null>(null);
  const [titleError, setTitleError] = useState<string | undefined>(undefined);
  const [fileError, setFileError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [invalidAttempt, setInvalidAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const pendingRef = useRef(false);
  const fileId = useId();
  const fileErrorId = `${fileId}-error`;
  const fileHintId = `${fileId}-hint`;
  const [createStoredFile] = useCreateStoredFileMutation();
  const [createMaterial] = useCreateMaterialMutation();
  const [updateMaterial] = useUpdateMaterialMutation();

  function validate(): boolean {
    let valid = true;

    if (title.trim() === '') {
      setTitleError('Введите название материала');
      valid = false;
    } else {
      setTitleError(undefined);
    }

    if (!editing && file === null) {
      setFileError('Выберите файл');
      valid = false;
    } else if (file && file.size > MAX_UPLOAD_BYTES) {
      setFileError('Файл больше 25 МБ');
      valid = false;
    } else {
      setFileError(undefined);
    }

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
      if (editing) {
        const metadata: MaterialUpdateRequest = {};
        const trimmedTitle = title.trim();

        if (trimmedTitle !== editing.title) {
          metadata.title = trimmedTitle;
        }

        const descriptionValue = description.trim() === '' ? null : description;

        if (descriptionValue !== editing.description) {
          metadata.description = descriptionValue;
        }

        if (kind !== editing.kind) {
          metadata.kind = kind;
        }

        const originalSection =
          editing.section_id !== null && sections.some((section) => section.id === editing.section_id)
            ? String(editing.section_id)
            : '';

        if (sectionId !== originalSection) {
          metadata.section_id = sectionId === '' ? null : Number(sectionId);
        }

        const hasNewFile = file !== null;

        if (!hasNewFile && Object.keys(metadata).length === 0) {
          pendingRef.current = false;
          setSubmitting(false);
          onClose();

          return;
        }

        let fileIdToAttach = stagedUploadId;

        if (hasNewFile && fileIdToAttach === null && file) {
          const uploaded = await createStoredFile({
            storedFileUploadForm: { file },
          }).unwrap();
          fileIdToAttach = uploaded.id;
          setStagedUploadId(uploaded.id);
        }

        const request: MaterialUpdateRequest = { ...metadata };

        if (fileIdToAttach !== null) {
          request.stored_file_id = fileIdToAttach;
        }

        if (Object.keys(request).length === 0) {
          pendingRef.current = false;
          setSubmitting(false);
          onClose();

          return;
        }

        await updateMaterial({
          materialId: editing.id,
          materialUpdateRequest: request,
        }).unwrap();
        dispatch(kmsApi.util.invalidateTags([materialTags.list(launchId)]));
      } else {
        let fileIdToAttach = stagedUploadId;

        if (fileIdToAttach === null && file) {
          const uploaded = await createStoredFile({
            storedFileUploadForm: { file },
          }).unwrap();
          fileIdToAttach = uploaded.id;
          setStagedUploadId(uploaded.id);
        }

        if (fileIdToAttach === null) {
          throw new Error('Файл не выбран');
        }

        await createMaterial({
          launchId,
          materialCreateRequest: {
            stored_file_id: fileIdToAttach,
            title: title.trim(),
            description: description.trim() === '' ? null : description,
            section_id: sectionId === '' ? null : Number(sectionId),
            kind,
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

  const sectionOptions = sections.map((section) => ({
    value: String(section.id),
    label: section.title,
  }));

  return (
    <WorkspaceDialog
      title={editing ? 'Редактировать материал' : 'Загрузить материал'}
      pending={submitting}
      onClose={handleClose}
      fallbackFocus={fallbackFocus}
      focusInvalidToken={invalidAttempt > 0 ? invalidAttempt : formError}
    >
      <form className={styles.form} onSubmit={(event) => void handleSubmit(event)} noValidate>
        <TextField
          label="Название материала"
          name="materialTitle"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setTitleError(undefined);
          }}
          error={titleError}
          required
        />
        <div className={styles.formGrid}>
          <SelectField
            label="Вид материала"
            name="kind"
            options={MATERIAL_KIND_OPTIONS}
            value={kind}
            onChange={(event) => setKind(event.target.value as MaterialResponse['kind'])}
          />
          <SelectField
            label="Раздел"
            name="sectionId"
            options={sectionOptions}
            placeholder="Без раздела"
            value={sectionId}
            onChange={(event) => setSectionId(event.target.value)}
          />
        </div>
        <TextAreaField
          label="Описание материала"
          name="description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
        <div className={styles.fileField}>
          <label className={styles.label} htmlFor={fileId}>
            Файл
          </label>
          {editing ? (
            <p className={styles.currentFile}>
              Текущий файл: {editing.file.original_filename} ({formatFileSize(editing.file.size_bytes)})
            </p>
          ) : null}
          <input
            id={fileId}
            className={styles.fileInput}
            type="file"
            aria-invalid={fileError ? true : undefined}
            aria-describedby={[fileError ? fileErrorId : null, fileHintId].filter(Boolean).join(' ')}
            onChange={(event) => {
              const selected = event.target.files?.[0] ?? null;
              setFile(selected);
              setStagedUploadId(null);
              setFileError(undefined);
            }}
          />
          {file ? <p className={styles.currentFile}>Выбран файл: {file.name}</p> : null}
          <p id={fileHintId} className={styles.hint}>
            Максимум 25 МБ
          </p>
          {fileError ? (
            <p id={fileErrorId} className={styles.fieldError} role="alert">
              {fileError}
            </p>
          ) : null}
        </div>
        {errorAlert(formError)}
        <div className={styles.actions}>
          <Button variant="ghost" onClick={handleClose} disabled={submitting}>
            Отмена
          </Button>
          <Button type="submit" disabled={submitting}>
            {editing ? 'Сохранить' : 'Загрузить'}
          </Button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}

interface DeleteMaterialDialogProps {
  material: MaterialResponse;
  launchId: number;
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
}

function DeleteMaterialDialog({
  material,
  launchId,
  onClose,
  fallbackFocus,
}: DeleteMaterialDialogProps) {
  const dispatch = useAppDispatch();
  const [deleteMaterial, deleteState] = useDeleteMaterialMutation();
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
      await deleteMaterial({ materialId: material.id }).unwrap();
      dispatch(
        kmsApi.util.invalidateTags([materialTags.list(launchId), noteTags.list(launchId)]),
      );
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
      title={`Удалить материал «${material.title}»?`}
      description={
        <>
          <p>
            Материал будет удалён. Связанные заметки сохранятся — ссылка на материал будет
            очищена. Файл останется в библиотеке и не удалится.
          </p>
          {error ? <p role="alert">{error}</p> : null}
        </>
      }
      confirmLabel="Удалить материал"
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

function MaterialRow({
  material,
  onEdit,
  onDelete,
}: {
  material: MaterialResponse;
  onEdit: (material: MaterialResponse) => void;
  onDelete: (material: MaterialResponse) => void;
}) {
  const dispatch = useAppDispatch();
  const [downloadError, setDownloadError] = useState<string | null>(null);

  async function handleDownload() {
    setDownloadError(null);

    try {
      const result = await dispatch(
        kmsApi.endpoints.downloadMaterial.initiate(
          { materialId: material.id },
          { subscribe: false, forceRefetch: true },
        ),
      ).unwrap();

      if (!result || typeof result.url !== 'string' || result.url.trim() === '') {
        setDownloadError('Не удалось получить ссылку на скачивание');

        return;
      }

      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (raw) {
      setDownloadError(normalizeApiError(raw).message);
    }
  }

  return (
    <li className={styles.materialRow} data-testid={`material-row-${String(material.id)}`}>
      <div className={styles.rowBody}>
        <p className={styles.rowTitle}>{material.title}</p>
        <p className={styles.meta}>
          <span>{MATERIAL_KIND_LABELS[material.kind]}</span>
          <span>{material.file.original_filename}</span>
          <span>{formatFileSize(material.file.size_bytes)}</span>
        </p>
        {material.description ? <p className={styles.rowText}>{material.description}</p> : null}
        {downloadError ? (
          <p className={styles.formError} role="alert">
            {downloadError}
          </p>
        ) : null}
      </div>
      <ResourceActions
        triggerLabel={`Меню материала ${material.title}`}
        testId={`material-menu-${String(material.id)}`}
      >
        <button
          type="button"
          role="menuitem"
          className={styles.menuItem}
          onClick={() => void handleDownload()}
        >
          Скачать
        </button>
        <button
          type="button"
          role="menuitem"
          className={styles.menuItem}
          onClick={() => onEdit(material)}
        >
          Редактировать
        </button>
        <div className={styles.menuItem} role="separator" aria-hidden="true" />
        <button
          type="button"
          role="menuitem"
          className={styles.menuItemDanger}
          onClick={() => onDelete(material)}
        >
          Удалить материал
        </button>
      </ResourceActions>
    </li>
  );
}

/** Screens 13–19: sections, materials, local upload and content lifecycle. */
export function MaterialsWorkspace() {
  const { launch } = useLaunchWorkspace();
  const launchId = launch.id;
  const sectionsQuery = useListSectionsQuery({ launchId });
  const materialsQuery = useListMaterialsQuery({ launchId });
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [sectionDialog, setSectionDialog] = useState<SectionFormState | null>(null);
  const [materialDialog, setMaterialDialog] = useState<MaterialFormState | null>(null);
  const [deleteSectionTarget, setDeleteSectionTarget] = useState<SectionResponse | null>(null);
  const [deleteMaterialTarget, setDeleteMaterialTarget] = useState<MaterialResponse | null>(null);

  const loading = sectionsQuery.isLoading || materialsQuery.isLoading;
  const sectionsError = sectionsQuery.error ? normalizeApiError(sectionsQuery.error) : null;
  const materialsError = materialsQuery.error ? normalizeApiError(materialsQuery.error) : null;

  const sections = sortByPosition(Object.values(sectionsQuery.data ?? {}));
  const allMaterials = sortByPosition(Object.values(materialsQuery.data ?? {}));
  const normalizedSearch = searchableText(search).trim();
  const filteredMaterials =
    normalizedSearch === ''
      ? allMaterials
      : allMaterials.filter((material) => {
          const haystack = [
            material.title,
            material.description ?? '',
            material.file.original_filename,
          ]
            .join(' ')
            .toLowerCase();

          return haystack.includes(normalizedSearch);
        });
  const sectionIds = new Set(sections.map((section) => section.id));
  const materialsBySection = new Map<number, MaterialResponse[]>();
  const unsectioned: MaterialResponse[] = [];

  for (const material of filteredMaterials) {
    if (material.section_id !== null && sectionIds.has(material.section_id)) {
      const existing = materialsBySection.get(material.section_id) ?? [];
      existing.push(material);
      materialsBySection.set(material.section_id, existing);
    } else {
      unsectioned.push(material);
    }
  }

  const hasSearch = search.trim() !== '';
  const noResults = hasSearch && filteredMaterials.length === 0;
  const totalEmpty = allMaterials.length === 0;

  function resetSearch() {
    setSearch('');
    searchRef.current?.focus();
  }

  return (
    <div className={styles.page} data-testid="launch-materials-page">
      <div className={styles.pageHeader}>
        <h2 className={styles.pageTitle}>Разделы и материалы</h2>
        <div className={styles.toolbarGroup}>
          <Button
            variant="secondary"
            data-testid="add-section"
            onClick={() => setSectionDialog({ mode: 'create' })}
          >
            Добавить раздел
          </Button>
          <Button
            data-testid="upload-material"
            onClick={() => setMaterialDialog({ mode: 'create' })}
          >
            Загрузить материал
          </Button>
        </div>
      </div>

      {loading ? <StatusNotice title="Загрузка разделов и материалов…" /> : null}

      {sectionsError ? (
        <StatusNotice
          tone="error"
          title="Не удалось загрузить разделы"
          onRetry={() => {
            void sectionsQuery.refetch();
          }}
        >
          {sectionsError.message}
        </StatusNotice>
      ) : null}

      {materialsError ? (
        <StatusNotice
          tone="error"
          title="Не удалось загрузить материалы"
          onRetry={() => {
            void materialsQuery.refetch();
          }}
        >
          {materialsError.message}
        </StatusNotice>
      ) : null}

      <div className={styles.toolbar}>
        <div className={styles.searchWrap}>
          <input
            ref={searchRef}
            className={styles.searchInput}
            type="search"
            aria-label="Поиск материалов"
            placeholder="Поиск материалов..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {hasSearch ? (
          <Button variant="ghost" onClick={resetSearch}>
            Сбросить поиск
          </Button>
        ) : null}
      </div>

      {!loading && materialsQuery.data !== undefined && totalEmpty && !materialsError ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyText}>Пока нет материалов. Загрузите первый материал запуска.</p>
        </div>
      ) : null}

      {noResults ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyText}>Ничего не найдено по запросу «{search.trim()}».</p>
        </div>
      ) : null}

      {sectionsQuery.data !== undefined || materialsQuery.data !== undefined ? (
        <div className={styles.stack}>
          {sections.map((section) => {
            const sectionMaterials = materialsBySection.get(section.id) ?? [];

            return (
              <section
                key={section.id}
                className={styles.sectionCard}
                data-testid={`section-card-${String(section.id)}`}
              >
                <div className={styles.sectionHeader}>
                  <div className={styles.toolbarGroup}>
                    <h3 className={styles.sectionTitle}>{section.title}</h3>
                    <span className={styles.meta}>Материалов: {sectionMaterials.length}</span>
                  </div>
                  <ResourceActions
                    triggerLabel={`Меню раздела ${section.title}`}
                    testId={`section-menu-${String(section.id)}`}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={() => setSectionDialog({ mode: 'edit', section })}
                    >
                      Переименовать раздел
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItemDanger}
                      onClick={() => setDeleteSectionTarget(section)}
                    >
                      Удалить раздел
                    </button>
                  </ResourceActions>
                </div>
                {section.description ? (
                  <p className={styles.rowText}>{section.description}</p>
                ) : null}
                {sectionMaterials.length > 0 ? (
                  <ul className={styles.materialList}>
                    {sectionMaterials.map((material) => (
                      <MaterialRow
                        key={material.id}
                        material={material}
                        onEdit={(target) => setMaterialDialog({ mode: 'edit', material: target })}
                        onDelete={(target) => setDeleteMaterialTarget(target)}
                      />
                    ))}
                  </ul>
                ) : !totalEmpty && !noResults ? (
                  <p className={styles.muted}>Раздел пуст</p>
                ) : null}
              </section>
            );
          })}

          {unsectioned.length > 0 ? (
            <section className={styles.sectionCard} data-testid="unsectioned-materials">
              <div className={styles.sectionHeader}>
                <div className={styles.toolbarGroup}>
                  <h3 className={styles.sectionTitle}>Без раздела</h3>
                  <span className={styles.meta}>Материалов: {unsectioned.length}</span>
                </div>
              </div>
              <ul className={styles.materialList}>
                {unsectioned.map((material) => (
                  <MaterialRow
                    key={material.id}
                    material={material}
                    onEdit={(target) => setMaterialDialog({ mode: 'edit', material: target })}
                    onDelete={(target) => setDeleteMaterialTarget(target)}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}

      {sectionDialog ? (
        <SectionFormDialog
          state={sectionDialog}
          launchId={launchId}
          onClose={() => setSectionDialog(null)}
          fallbackFocus={
            sectionDialog.mode === 'edit'
              ? sectionFallback(sectionDialog.section.id)
              : () => document.querySelector<HTMLElement>('[data-testid="add-section"]')
          }
        />
      ) : null}

      {materialDialog ? (
        <MaterialFormDialog
          state={materialDialog}
          launchId={launchId}
          sections={sections}
          onClose={() => setMaterialDialog(null)}
          fallbackFocus={
            materialDialog.mode === 'edit'
              ? materialFallback(materialDialog.material.id)
              : () => document.querySelector<HTMLElement>('[data-testid="upload-material"]')
          }
        />
      ) : null}

      {deleteSectionTarget ? (
        <DeleteSectionDialog
          section={deleteSectionTarget}
          launchId={launchId}
          onClose={() => setDeleteSectionTarget(null)}
          fallbackFocus={sectionFallback(deleteSectionTarget.id)}
        />
      ) : null}

      {deleteMaterialTarget ? (
        <DeleteMaterialDialog
          material={deleteMaterialTarget}
          launchId={launchId}
          onClose={() => setDeleteMaterialTarget(null)}
          fallbackFocus={materialFallback(deleteMaterialTarget.id)}
        />
      ) : null}
    </div>
  );
}
