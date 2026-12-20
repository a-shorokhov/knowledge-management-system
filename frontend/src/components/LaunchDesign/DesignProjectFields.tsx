import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';

import type { DesignProject, ProjectStage } from '../../redux/api/kmsApi.generated';
import { classNames } from '../../utils/classNames';
import { ResourceActions } from '../ResourceActions';
import { DesignSelectField, DesignTextAreaField, DesignTextField, type DesignSelectOption } from './DesignFields';
import { normalizeStages, type DesignFieldErrors } from './designData';
import closeIcon from '../../assets/design-close.svg';
import editIcon from '../../assets/design-edit.svg';
import plusIcon from '../../assets/design-plus-dark.svg';
import trashIcon from '../../assets/design-trash-dark.svg';
import styles from './LaunchDesign.module.scss';

const WORK_FORMATS: DesignSelectOption[] = [
  { value: 'team', label: 'Командная' },
  { value: 'individual', label: 'Индивидуальная' },
  { value: 'mixed', label: 'Смешанная' },
];

interface DesignProjectFieldsProps {
  value: DesignProject;
  onChange: (next: DesignProject) => void;
  errors?: DesignFieldErrors;
  variant?: 'create' | 'form';
}

interface StageEditorState {
  mode: 'add' | 'edit';
  index: number | null;
  activity: string;
  result: string;
}

interface StageDialogProps {
  editor: StageEditorState;
  onChange: (patch: Partial<StageEditorState>) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function focusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) {
    return [];
  }

  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

function StageDialog({ editor, onChange, onConfirm, onCancel }: StageDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
  const isAdd = editor.mode === 'add';
  const title = isAdd ? 'Новый этап' : 'Редактировать этап';

  useLayoutEffect(() => {
    const active = document.activeElement;

    if (active instanceof HTMLElement && active !== document.body) {
      invokerRef.current = active;
    }

    const target =
      dialogRef.current?.querySelector<HTMLElement>('textarea, input, select') ??
      dialogRef.current;

    target?.focus();

    return () => {
      const invoker = invokerRef.current;

      if (invoker?.isConnected) {
        invoker.focus();
      }
    };
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      onCancel();

      return;
    }

    if (event.key !== 'Tab') {
      return;
    }

    const focusables = focusableElements(dialogRef.current);
    const active = document.activeElement;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    if (!first || !last) {
      event.preventDefault();
      dialogRef.current?.focus();

      return;
    }

    const inside =
      active instanceof Node ? dialogRef.current?.contains(active) === true : false;

    if (event.shiftKey && (!inside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className={styles.modalBackdrop}>
      <div
        ref={dialogRef}
        className={styles.modalDialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <div className={styles.modalHeader}>
          <h2 id={titleId} className={styles.modalTitle}>
            {title}
          </h2>
          <button
            type="button"
            className={styles.modalClose}
            aria-label="Закрыть"
            onClick={onCancel}
          >
            <img src={closeIcon} alt="" aria-hidden="true" />
          </button>
        </div>

        <DesignTextAreaField
          label="Деятельность"
          name="student_activity"
          rows={3}
          value={editor.activity}
          onChange={(event) => onChange({ activity: event.target.value })}
        />

        <DesignTextField
          label="Ожидаемый результат"
          name="intermediate_result"
          value={editor.result}
          onChange={(event) => onChange({ result: event.target.value })}
        />

        <div className={styles.modalFooter}>
          <button
            type="button"
            className={classNames(styles.btn, styles.btnGhost)}
            onClick={onCancel}
          >
            Отмена
          </button>
          <button
            type="button"
            className={classNames(styles.btn, styles.btnPrimary)}
            onClick={onConfirm}
          >
            {isAdd ? 'Добавить' : 'Сохранить'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function DesignProjectFields({
  value,
  onChange,
  errors,
  variant = 'form',
}: DesignProjectFieldsProps) {
  const [editor, setEditor] = useState<StageEditorState | null>(null);
  const stages = normalizeStages(value.stages);

  function setProject(patch: Partial<DesignProject>) {
    const next: DesignProject = { ...value, ...patch };

    for (const key of Object.keys(patch) as (keyof DesignProject)[]) {
      if (patch[key] === undefined) {
        delete next[key];
      }
    }

    onChange(next);
  }

  function setOptionalText(key: 'task' | 'context' | 'expected_output', text: string) {
    setProject({ [key]: text === '' ? undefined : text });
  }

  function confirmStage() {
    if (!editor) {
      return;
    }

    const nextStages = stages.map((stage) => ({ ...stage }));

    if (editor.mode === 'add') {
      nextStages.push({
        position: nextStages.length,
        student_activity: editor.activity,
        intermediate_result: editor.result,
      });
    } else if (editor.index !== null) {
      nextStages[editor.index] = {
        position: editor.index,
        student_activity: editor.activity,
        intermediate_result: editor.result,
      };
    }

    setProject({ stages: normalizeStages(nextStages) });
    setEditor(null);
  }

  function deleteStage(index: number) {
    const nextStages = stages.filter((_, candidate) => candidate !== index);
    setProject({ stages: nextStages.length > 0 ? normalizeStages(nextStages) : undefined });
  }

  function openEditStage(stage: ProjectStage, index: number) {
    setEditor({
      mode: 'edit',
      index,
      activity: stage.student_activity ?? '',
      result: stage.intermediate_result ?? '',
    });
  }

  if (variant === 'create') {
    return (
      <div className={styles.editFormStack}>
        <div className={styles.twoColRow}>
          <DesignTextAreaField
            label="Проектная задача"
            name="task"
            rows={3}
            value={value.task ?? ''}
            onChange={(event) => setOptionalText('task', event.target.value)}
          />
          <DesignTextAreaField
            label="Ожидаемый продукт"
            name="expected_output"
            rows={3}
            value={value.expected_output ?? ''}
            onChange={(event) => setOptionalText('expected_output', event.target.value)}
          />
        </div>
        <div className={styles.twoColRow}>
          <DesignTextField
            label="Партнёр"
            name="partner"
            value={value.partner ?? ''}
            onChange={(event) =>
              setProject({ partner: event.target.value === '' ? null : event.target.value })
            }
          />
          <DesignSelectField
            label="Формат работы"
            name="work_format"
            options={WORK_FORMATS}
            value={value.work_format ?? ''}
            onChange={(event) =>
              setProject({
                work_format:
                  event.target.value === ''
                    ? undefined
                    : (event.target.value as DesignProject['work_format']),
              })
            }
          />
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={styles.projectGrid}>
        <form
          className={classNames(styles.panelCard, styles.panelCardEditing)}
          onSubmit={(event) => event.preventDefault()}
        >
          <div className={styles.editFormStack}>
            <DesignTextAreaField
              label="Проектная задача"
              name="task"
              rows={3}
              value={value.task ?? ''}
              onChange={(event) => setOptionalText('task', event.target.value)}
            />
            <DesignTextField
              label="Контекст выполнения"
              name="context"
              value={value.context ?? ''}
              onChange={(event) => setOptionalText('context', event.target.value)}
            />
            <div className={styles.twoColRow}>
              <DesignTextField
                label="Партнёр"
                name="partner"
                value={value.partner ?? ''}
                onChange={(event) =>
                  setProject({
                    partner: event.target.value === '' ? null : event.target.value,
                  })
                }
              />
              <DesignSelectField
                label="Формат работы"
                name="work_format"
                options={WORK_FORMATS}
                value={value.work_format ?? ''}
                onChange={(event) =>
                  setProject({
                    work_format:
                      event.target.value === ''
                        ? undefined
                        : (event.target.value as DesignProject['work_format']),
                  })
                }
              />
            </div>
            <DesignTextField
              label="Ожидаемый продукт"
              name="expected_output"
              value={value.expected_output ?? ''}
              onChange={(event) => setOptionalText('expected_output', event.target.value)}
            />
          </div>
        </form>

        <section className={classNames(styles.panelCard, styles.panelCardEditing)}>
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>Этапы проекта</h2>
            <button
              type="button"
              className={classNames(styles.btn, styles.btnSecondary, styles.btnSm)}
              onClick={() =>
                setEditor({ mode: 'add', index: null, activity: '', result: '' })
              }
            >
              <img src={plusIcon} alt="" aria-hidden="true" className={styles.btnIcon} />
              <span>Этап</span>
            </button>
          </div>

          {errors?.stages ? (
            <p className={styles.fieldError} role="alert">
              {errors.stages}
            </p>
          ) : null}

          {stages.length > 0 ? (
            <div className={styles.stageList}>
              {stages.map((stage, index) => (
                <article key={index} className={styles.stageCard}>
                  <div className={styles.stageCardTop}>
                    <span className={styles.stageBadge}>Этап {index + 1}</span>
                    <ResourceActions triggerLabel={`Меню этапа ${String(index + 1)}`}>
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.dropdownItem}
                        onClick={() => openEditStage(stage, index)}
                      >
                        <img src={editIcon} alt="" aria-hidden="true" />
                        <span>Редактировать этап</span>
                      </button>
                      <div className={styles.dropdownMenuDivider} role="separator" />
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.dropdownItemDanger}
                        onClick={() => deleteStage(index)}
                      >
                        <img src={trashIcon} alt="" aria-hidden="true" />
                        <span>Удалить этап</span>
                      </button>
                    </ResourceActions>
                  </div>
                  <p className={styles.stageActivity}>
                    Деятельность: {stage.student_activity ?? ''}
                  </p>
                  <p className={styles.stageResult}>
                    Результат: {stage.intermediate_result ?? ''}
                  </p>
                </article>
              ))}
            </div>
          ) : (
            <p>Этапов пока нет.</p>
          )}
        </section>
      </div>

      {editor ? (
        <StageDialog
          editor={editor}
          onChange={(patch) =>
            setEditor((current) => (current ? { ...current, ...patch } : current))
          }
          onConfirm={confirmStage}
          onCancel={() => setEditor(null)}
        />
      ) : null}
    </>
  );
}

export type { ProjectStage };
