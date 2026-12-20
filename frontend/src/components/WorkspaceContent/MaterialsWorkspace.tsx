import { useId, useRef, useState, type FormEvent } from 'react';

import checkDarkIcon from '../../assets/design-check-dark.svg';
import libraryActiveIcon from '../../assets/design-library-active.svg';
import closeIcon from '../../assets/icon-close-w4.svg';
import chevronIcon from '../../assets/icon-chevron-down.svg';
import downloadIcon from '../../assets/icon-download-w4.svg';
import fileIcon from '../../assets/icon-file-w4.svg';
import libraryIcon from '../../assets/icon-library.svg';
import searchMutedIcon from '../../assets/icon-search-muted-w4.svg';
import uploadDarkIcon from '../../assets/icon-upload-dark-w4.svg';
import uploadWhiteIcon from '../../assets/icon-upload-white-w4.svg';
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
  useListStoredFilesQuery,
  useUpdateMaterialMutation,
  useUpdateSectionMutation,
  type MaterialResponse,
  type StoredFileResponse,
  type MaterialUpdateRequest,
  type SectionResponse,
} from '../../redux/api';
import { classNames } from '../../utils/classNames';
import { normalizeApiError } from '../../utils/errors';
import { formatStoredFileSize, suggestedMaterialTitle } from '../../utils/library';
import { ConfirmDialog } from '../ConfirmDialog';
import { useLaunchWorkspace } from '../LaunchWorkspace';
import { ResourceActions } from '../ResourceActions';
import { StatusNotice } from '../StatusNotice';
import { Icon, SelectField, TextAreaField, TextField } from '../ui';
import {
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
  | { mode: 'create'; sectionId?: number }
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
        <div className={styles.modalFooter}>
          <button
            type="button"
            className={classNames(styles.button, styles.ghost)}
            onClick={handleClose}
            disabled={submitting}
          >
            Отмена
          </button>
          <button
            type="submit"
            className={classNames(styles.button, styles.primary)}
            disabled={submitting}
          >
            {editing ? 'Сохранить' : 'Создать'}
          </button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}

interface DeleteSectionDialogProps {
  section: SectionResponse;
  launchId: number;
  materialCount: number;
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
}

function DeleteSectionDialog({
  section,
  launchId,
  materialCount,
  onClose,
  fallbackFocus,
}: DeleteSectionDialogProps) {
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

  function handleClose() {
    if (pending) {
      return;
    }

    setError(null);
    onClose();
  }

  return (
    <WorkspaceDialog
      title="Удалить раздел?"
      pending={pending}
      onClose={handleClose}
      fallbackFocus={fallbackFocus}
    >
      <p className={styles.modalDescription}>
        {`Раздел «${section.title}» и все привязанные к нему материалы (${String(materialCount)}) будут удалены из этого запуска. Заметки сохранятся — ссылки на раздел и материалы будут очищены. Файлы останутся в библиотеке и не удалятся.`}
      </p>
      {error ? (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      ) : null}
      <div className={styles.modalFooter}>
        <button
          type="button"
          className={classNames(styles.button, styles.ghost)}
          onClick={handleClose}
          disabled={pending}
        >
          Отмена
        </button>
        <button
          type="button"
          className={classNames(styles.button, styles.dangerOutline)}
          onClick={() => void confirm()}
          disabled={pending}
        >
          <Icon name="delete" className={styles.buttonIcon} />
          <span>Удалить раздел</span>
        </button>
      </div>
    </WorkspaceDialog>
  );
}

interface MaterialFormDialogProps {
  state: MaterialFormState;
  launchId: number;
  sections: readonly SectionResponse[];
  materials: readonly MaterialResponse[];
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
}

function MaterialFormDialog({
  state,
  launchId,
  sections,
  materials,
  onClose,
  fallbackFocus,
}: MaterialFormDialogProps) {
  const dispatch = useAppDispatch();
  const editing = state.mode === 'edit' ? state.material : null;
  const initialSectionValue =
    state.mode === 'edit'
      ? state.material.section_id !== null &&
        sections.some((section) => section.id === state.material.section_id)
        ? String(state.material.section_id)
        : ''
      : state.sectionId !== undefined && sections.some((section) => section.id === state.sectionId)
        ? String(state.sectionId)
        : '';
  const [title, setTitle] = useState(editing?.title ?? '');
  const [kind, setKind] = useState<MaterialResponse['kind']>(editing?.kind ?? 'plan');
  const [sectionId, setSectionId] = useState(initialSectionValue);
  const [description, setDescription] = useState(editing?.description ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [stagedUploadId, setStagedUploadId] = useState<number | null>(null);
  const [sourceTab, setSourceTab] = useState<'computer' | 'library'>('computer');
  const [selectedLibraryFileId, setSelectedLibraryFileId] = useState('');
  const [titleError, setTitleError] = useState<string | undefined>(undefined);
  const [fileError, setFileError] = useState<string | undefined>(undefined);
  const [libraryFileError, setLibraryFileError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [invalidAttempt, setInvalidAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const pendingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleTouchedRef = useRef(false);
  const sectionTouchedRef = useRef(false);
  const autoTitleRef = useRef('');
  const autoSectionRef = useRef('');
  const fileId = useId();
  const fileErrorId = `${fileId}-error`;
  const fileHintId = `${fileId}-hint`;
  const libraryLabelId = `${fileId}-library-label`;
  const libraryErrorId = `${fileId}-library-error`;
  const librarySectionId = `${fileId}-library-section`;
  const [createStoredFile] = useCreateStoredFileMutation();
  const [createMaterial] = useCreateMaterialMutation();
  const [updateMaterial] = useUpdateMaterialMutation();
  const libraryQuery = useListStoredFilesQuery(undefined, {
    skip: editing !== null || sourceTab !== 'library',
  });
  const libraryFiles = Object.values(libraryQuery.data ?? {}).sort(
    (left, right) => left.id - right.id,
  );
  const selectedLibraryFile: StoredFileResponse | null =
    selectedLibraryFileId === ''
      ? null
      : libraryFiles.find((item) => String(item.id) === selectedLibraryFileId) ?? null;
  const libraryReadError = libraryQuery.error ? normalizeApiError(libraryQuery.error) : null;

  function handleTitleChange(value: string) {
    titleTouchedRef.current = true;
    setTitle(value);
    setTitleError(undefined);
  }

  function handleSectionChange(value: string) {
    sectionTouchedRef.current = true;
    setSectionId(value);
  }

  function selectLibraryFile(libraryFile: StoredFileResponse) {
    setSelectedLibraryFileId(String(libraryFile.id));
    setLibraryFileError(undefined);
    const existing = materials.find((material) => material.stored_file_id === libraryFile.id);
    const suggestedTitle = existing?.title ?? suggestedMaterialTitle(libraryFile.original_filename);

    if (
      !titleTouchedRef.current ||
      title.trim() === '' ||
      title === autoTitleRef.current
    ) {
      autoTitleRef.current = suggestedTitle;
      setTitle(suggestedTitle);
      setTitleError(undefined);
    }

    const existingSectionValue =
      existing?.section_id !== null &&
      existing?.section_id !== undefined &&
      sections.some((section) => section.id === existing.section_id)
        ? String(existing.section_id)
        : '';

    if (
      !sectionTouchedRef.current ||
      sectionId === '' ||
      sectionId === autoSectionRef.current
    ) {
      autoSectionRef.current = existingSectionValue;
      setSectionId(existingSectionValue);
    }
  }

  function validate(): boolean {
    let valid = true;

    if (title.trim() === '') {
      setTitleError('Введите название материала');
      valid = false;
    } else {
      setTitleError(undefined);
    }

    if (editing) {
      if (file && file.size > MAX_UPLOAD_BYTES) {
        setFileError('Файл больше 25 МБ');
        valid = false;
      } else {
        setFileError(undefined);
      }
      setLibraryFileError(undefined);
    } else if (sourceTab === 'library') {
      setFileError(undefined);

      if (selectedLibraryFile === null) {
        setLibraryFileError('Выберите файл из библиотеки');
        valid = false;
      } else {
        setLibraryFileError(undefined);
      }
    } else if (file === null) {
      setFileError('Выберите файл');
      setLibraryFileError(undefined);
      valid = false;
    } else if (file.size > MAX_UPLOAD_BYTES) {
      setFileError('Файл больше 25 МБ');
      setLibraryFileError(undefined);
      valid = false;
    } else {
      setFileError(undefined);
      setLibraryFileError(undefined);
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
      } else if (sourceTab === 'library') {
        if (selectedLibraryFile === null) {
          throw new Error('Файл не выбран');
        }

        await createMaterial({
          launchId,
          materialCreateRequest: {
            stored_file_id: selectedLibraryFile.id,
            title: title.trim(),
            section_id: sectionId === '' ? null : Number(sectionId),
          },
        }).unwrap();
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
  const describedBy = [fileError ? fileErrorId : null, fileHintId].filter(Boolean).join(' ');

  function handleFileChange(selected: File | null) {
    setFile(selected);
    setStagedUploadId(null);
    setFileError(undefined);
  }

  return (
    <WorkspaceDialog
      title={editing ? 'Редактировать материал' : 'Загрузить материал'}
      pending={submitting}
      onClose={handleClose}
      fallbackFocus={fallbackFocus}
      focusInvalidToken={invalidAttempt > 0 ? invalidAttempt : formError}
      wide
    >
      <form className={styles.form} onSubmit={(event) => void handleSubmit(event)} noValidate>
        {editing ? null : (
          <div className={styles.segmentedTabs} role="tablist" aria-label="Способ загрузки">
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'computer'}
              className={classNames(
                styles.segmentedTab,
                sourceTab === 'computer' ? styles.segmentedTabActive : undefined,
              )}
              onClick={() => {
                if (!submitting) {
                  setSourceTab('computer');
                  setFormError(null);
                }
              }}
            >
              <img className={styles.segmentedTabIcon} src={uploadDarkIcon} alt="" aria-hidden="true" />
              <span>С компьютера</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'library'}
              className={classNames(
                styles.segmentedTab,
                sourceTab === 'library' ? styles.segmentedTabActive : undefined,
              )}
              onClick={() => {
                if (!submitting) {
                  setSourceTab('library');
                  setFormError(null);
                }
              }}
            >
              <img
                className={styles.segmentedTabIcon}
                src={sourceTab === 'library' ? libraryActiveIcon : libraryIcon}
                alt=""
                aria-hidden="true"
              />
              <span>Из библиотеки</span>
            </button>
          </div>
        )}

        {editing ? (
          <div className={styles.fileField}>
            <span className={styles.fieldLabel}>Текущий файл</span>
            <div className={styles.uploadedFilePill}>
              <div className={styles.uploadedFileLeft}>
                <img className={styles.uploadedFileIcon} src={fileIcon} alt="" aria-hidden="true" />
                <span className={styles.uploadedFileName}>{editing.file.original_filename}</span>
                <span className={styles.uploadedFileSize}>
                  {formatFileSize(editing.file.size_bytes)}
                </span>
              </div>
              <button
                type="button"
                className={classNames(styles.button, styles.secondary, styles.small)}
                onClick={() => fileInputRef.current?.click()}
              >
                Заменить файл
              </button>
            </div>
            <label className="visually-hidden" htmlFor={fileId}>
              Файл
            </label>
            <input
              ref={fileInputRef}
              id={fileId}
              className="visually-hidden"
              type="file"
              aria-invalid={fileError ? true : undefined}
              aria-describedby={describedBy}
              onChange={(event) => handleFileChange(event.target.files?.[0] ?? null)}
            />
            {file ? <p className={styles.currentFile}>Выбран файл: {file.name}</p> : null}
            <p id={fileHintId} className="visually-hidden">
              PDF, DOCX, PPTX, XLSX, TXT, CSV, PNG, JPG • до 25 МБ
            </p>
            {fileError ? (
              <p id={fileErrorId} className={styles.fieldError} role="alert">
                {fileError}
              </p>
            ) : null}
          </div>
        ) : sourceTab === 'library' ? (
          <div
            className={styles.fileField}
            tabIndex={-1}
            aria-invalid={libraryFileError ? true : undefined}
            aria-describedby={libraryFileError ? libraryErrorId : undefined}
          >
            <span className={styles.fieldLabel} id={libraryLabelId}>
              Выберите файл из библиотеки
            </span>
            {libraryQuery.isLoading ? (
              <p className={styles.libraryPickState} role="status">
                Загрузка файлов библиотеки…
              </p>
            ) : libraryReadError ? (
              <div className={styles.libraryPickError} role="alert">
                <p className={styles.libraryPickState}>{libraryReadError.message}</p>
                <button
                  type="button"
                  className={classNames(styles.button, styles.secondary, styles.small)}
                  onClick={() => {
                    void libraryQuery.refetch();
                  }}
                >
                  Повторить
                </button>
              </div>
            ) : libraryFiles.length === 0 ? (
              <p className={styles.libraryPickState}>В библиотеке пока нет файлов</p>
            ) : (
              <div
                className={styles.libraryPickList}
                role="group"
                aria-labelledby={libraryLabelId}
              >
                {libraryFiles.map((libraryFile) => {
                  const selected = selectedLibraryFileId === String(libraryFile.id);

                  return (
                    <button
                      key={libraryFile.id}
                      type="button"
                      className={classNames(
                        styles.libraryPickItem,
                        selected ? styles.libraryPickItemSelected : undefined,
                      )}
                      aria-pressed={selected}
                      onClick={() => selectLibraryFile(libraryFile)}
                    >
                      <div className={styles.uploadedFileLeft}>
                        <img
                          className={styles.uploadedFileIcon}
                          src={fileIcon}
                          alt=""
                          aria-hidden="true"
                        />
                        <span className={styles.uploadedFileName}>{libraryFile.original_filename}</span>
                        <span className={styles.uploadedFileSize}>
                          {formatStoredFileSize(libraryFile.size_bytes)}
                        </span>
                      </div>
                      {selected ? (
                        <img
                          className={styles.libraryPickCheck}
                          src={checkDarkIcon}
                          alt=""
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
            {libraryFileError ? (
              <p id={libraryErrorId} className={styles.fieldError} role="alert">
                {libraryFileError}
              </p>
            ) : null}
          </div>
        ) : (
          <div className={styles.fileField}>
            <label className={styles.fieldLabel} htmlFor={fileId}>
              Файл
            </label>
            <input
              ref={fileInputRef}
              id={fileId}
              className={styles.fileInput}
              type="file"
              aria-invalid={fileError ? true : undefined}
              aria-describedby={describedBy}
              onChange={(event) => handleFileChange(event.target.files?.[0] ?? null)}
            />
            {file ? (
              <p className={styles.currentFile}>
                Выбран файл: {file.name} ({formatFileSize(file.size)})
              </p>
            ) : null}
            <p id={fileHintId} className={styles.hint}>
              PDF, DOCX, PPTX, XLSX, TXT, CSV, PNG, JPG • до 25 МБ
            </p>
            {fileError ? (
              <p id={fileErrorId} className={styles.fieldError} role="alert">
                {fileError}
              </p>
            ) : null}
          </div>
        )}

        <TextField
          label="Название материала"
          name="materialTitle"
          value={title}
          onChange={(event) => handleTitleChange(event.target.value)}
          error={titleError}
          required
        />
        {editing || sourceTab === 'computer' ? (
          <SelectField
            label="Раздел"
            name="sectionId"
            options={sectionOptions}
            placeholder="Без раздела"
            value={sectionId}
            onChange={(event) => handleSectionChange(event.target.value)}
          />
        ) : (
          <div className={styles.fileField}>
            <label className={styles.fieldLabel} htmlFor={librarySectionId}>
              Раздел
            </label>
            <div className={styles.inputBox}>
              <select
                id={librarySectionId}
                name="sectionId"
                className={styles.inputBoxSelect}
                value={sectionId}
                onChange={(event) => handleSectionChange(event.target.value)}
              >
                <option value="">Без раздела</option>
                {sections.map((section) => (
                  <option key={section.id} value={String(section.id)}>
                    {section.title}
                  </option>
                ))}
              </select>
              <img className={styles.inputBoxIcon} src={chevronIcon} alt="" aria-hidden="true" />
            </div>
          </div>
        )}
        {editing || sourceTab === 'computer' ? (
          <>
            <SelectField
              label="Вид материала"
              name="kind"
              options={MATERIAL_KIND_OPTIONS}
              value={kind}
              onChange={(event) => setKind(event.target.value as MaterialResponse['kind'])}
            />
            <TextAreaField
              label="Описание"
              name="description"
              value={description}
              placeholder="Краткая заметка о материале..."
              onChange={(event) => setDescription(event.target.value)}
            />
          </>
        ) : null}
        {errorAlert(formError)}
        <div className={styles.modalFooter}>
          <button
            type="button"
            className={classNames(styles.button, styles.ghost)}
            onClick={handleClose}
            disabled={submitting}
          >
            Отмена
          </button>
          <button
            type="submit"
            className={classNames(styles.button, styles.primary)}
            disabled={submitting}
          >
            {editing ? 'Сохранить' : sourceTab === 'library' ? 'Добавить' : 'Загрузить'}
          </button>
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
      <div className={styles.materialRowInfo}>
        <img className={styles.materialRowIcon} src={fileIcon} alt="" aria-hidden="true" />
        <span className={styles.materialRowName}>{material.title}</span>
        <span className={styles.materialRowMeta}>
          <span>{material.file.original_filename}</span>
          {' • '}
          {formatFileSize(material.file.size_bytes)}
        </span>
      </div>
      {downloadError ? (
        <p className={styles.formError} role="alert">
          {downloadError}
        </p>
      ) : null}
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
          <img className={styles.menuIcon} src={downloadIcon} alt="" aria-hidden="true" />
          <span>Скачать</span>
        </button>
        <button
          type="button"
          role="menuitem"
          className={styles.menuItem}
          onClick={() => onEdit(material)}
        >
          <Icon name="edit" className={styles.menuIcon} />
          <span>Редактировать</span>
        </button>
        <div className={styles.menuDivider} role="separator" />
        <button
          type="button"
          role="menuitem"
          className={styles.menuItemDanger}
          onClick={() => onDelete(material)}
        >
          <Icon name="delete" className={styles.menuIcon} />
          <span>Удалить материал</span>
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
  const sectionsLoaded = sectionsQuery.data !== undefined;
  const materialsLoaded = materialsQuery.data !== undefined;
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
  const launchEmpty = sections.length === 0 && allMaterials.length === 0;
  const deleteSectionMaterialCount = deleteSectionTarget
    ? allMaterials.filter((material) => material.section_id === deleteSectionTarget.id).length
    : 0;
  const showEmptyState =
    !loading &&
    !sectionsError &&
    !materialsError &&
    sectionsLoaded &&
    materialsLoaded &&
    launchEmpty &&
    !hasSearch;
  const showNoResults =
    !loading &&
    !sectionsError &&
    !materialsError &&
    sectionsLoaded &&
    materialsLoaded &&
    noResults;
  const showSections = sectionsLoaded && !noResults && !launchEmpty;

  function resetSearch() {
    setSearch('');
    searchRef.current?.focus();
  }

  return (
    <div className={styles.page} data-testid="launch-materials-page">
      <h2 className="visually-hidden">Разделы и материалы</h2>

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

      {loading ? null : (
        <div className={styles.toolbar}>
          <div
            className={classNames(
              styles.searchWrap,
              hasSearch && styles.searchWrapFilled,
              launchEmpty && !hasSearch && styles.searchWrapMuted,
            )}
          >
            <img className={styles.searchIcon} src={searchMutedIcon} alt="" aria-hidden="true" />
            <input
              ref={searchRef}
              className={styles.searchInput}
              type="search"
              aria-label="Поиск материалов"
              placeholder="Поиск..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {hasSearch ? (
              <button
                type="button"
                className={styles.searchClear}
                aria-label="Очистить"
                onClick={resetSearch}
              >
                <img className={styles.searchClearIcon} src={closeIcon} alt="" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <div className={styles.toolbarActions}>
            <button
              type="button"
              className={classNames(styles.button, styles.secondary)}
              data-testid="add-section"
              onClick={() => setSectionDialog({ mode: 'create' })}
            >
              <Icon name="plusDark" className={styles.buttonIcon} />
              <span>Добавить раздел</span>
            </button>
            <button
              type="button"
              className={classNames(styles.button, styles.primary)}
              data-testid="upload-material"
              onClick={() => setMaterialDialog({ mode: 'create' })}
            >
              <img className={styles.buttonIcon} src={uploadWhiteIcon} alt="" aria-hidden="true" />
              <span>Загрузить материал</span>
            </button>
          </div>
        </div>
      )}

      {showEmptyState ? (
        <section
          className={styles.emptyStateBox}
          data-testid="materials-empty-state"
        >
          <div className={styles.emptyStateIcon}>
            <Icon name="folder" className={styles.emptyStateIconAsset} />
          </div>
          <h2 className={styles.emptyStateTitle}>Разделов и материалов пока нет</h2>
          <p className={styles.emptyStateDesc}>
            Добавьте разделы по неделям или сразу загрузите файлы для запуска.
          </p>
          <div className={styles.emptyStateActions}>
            <a
              href="#new-section"
              className={classNames(styles.button, styles.secondary)}
              onClick={(event) => {
                event.preventDefault();
                setSectionDialog({ mode: 'create' });
              }}
            >
              <Icon name="plusDark" className={styles.buttonIcon} />
              <span>Добавить раздел</span>
            </a>
            <a
              href="#upload-material"
              className={classNames(styles.button, styles.primary)}
              onClick={(event) => {
                event.preventDefault();
                setMaterialDialog({ mode: 'create' });
              }}
            >
              <img className={styles.buttonIcon} src={uploadWhiteIcon} alt="" aria-hidden="true" />
              <span>Загрузить материал</span>
            </a>
          </div>
        </section>
      ) : null}

      {showNoResults ? (
        <section
          className={styles.emptyStateBox}
          data-testid="materials-empty-state"
        >
          <div className={styles.emptyStateIcon}>
            <Icon name="search" className={styles.emptyStateIconAsset} />
          </div>
          <h2 className={styles.emptyStateTitle}>Ничего не найдено</h2>
          <p className={styles.emptyStateDesc}>
            По запросу «{search.trim()}» материалы не найдены.
            <br />
            Попробуйте изменить запрос или сбросить поиск.
          </p>
          <button
            type="button"
            className={classNames(styles.button, styles.secondary)}
            onClick={resetSearch}
          >
            Сбросить поиск
          </button>
        </section>
      ) : null}

      {showSections ? (
        <div className={styles.sectionsStack}>
          {sections.map((section) => {
            const sectionMaterials = materialsBySection.get(section.id) ?? [];

            return (
              <section
                key={section.id}
                className={styles.sectionCard}
                data-testid={`section-card-${String(section.id)}`}
              >
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionGroupTitle}>
                    <Icon name="folder" className={styles.sectionGroupIcon} />
                    <h3 className={styles.sectionTitle}>{section.title}</h3>
                    <span className={styles.sectionGroupCount}>{sectionMaterials.length}</span>
                  </div>
                  <div className={styles.sectionGroupActions}>
                    <button
                      type="button"
                      className={classNames(styles.button, styles.secondary, styles.small)}
                      onClick={() => setMaterialDialog({ mode: 'create', sectionId: section.id })}
                    >
                      <Icon name="plusDark" className={styles.buttonIcon} />
                      <span>Материал</span>
                    </button>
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
                        <Icon name="edit" className={styles.menuIcon} />
                        <span>Переименовать раздел</span>
                      </button>
                      <div className={styles.menuDivider} role="separator" />
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.menuItemDanger}
                        onClick={() => setDeleteSectionTarget(section)}
                      >
                        <Icon name="delete" className={styles.menuIcon} />
                        <span>Удалить раздел</span>
                      </button>
                    </ResourceActions>
                  </div>
                </div>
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
                ) : !loading && materialsLoaded ? (
                  <p className={styles.muted}>Материалов пока нет</p>
                ) : null}
              </section>
            );
          })}

          {unsectioned.length > 0 ? (
            <section className={styles.sectionCard} data-testid="unsectioned-materials">
              <div className={styles.sectionHeader}>
                <div className={styles.sectionGroupTitle}>
                  <Icon name="folder" className={styles.sectionGroupIcon} />
                  <h3 className={styles.sectionTitle}>Без раздела</h3>
                  <span className={styles.sectionGroupCount}>{unsectioned.length}</span>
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
          materials={allMaterials}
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
          materialCount={deleteSectionMaterialCount}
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
