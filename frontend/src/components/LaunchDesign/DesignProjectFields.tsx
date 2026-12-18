import { useState } from 'react';

import type { DesignProject, ProjectStage } from '../../redux/api/kmsApi.generated';
import { ResourceActions } from '../ResourceActions';
import { Button, SelectField, TextAreaField, TextField, type SelectOption } from '../ui';
import { WorkspaceDialog } from '../WorkspaceContent/WorkspaceDialog';
import { normalizeStages, type DesignFieldErrors } from './designData';
import styles from './LaunchDesign.module.scss';

const WORK_FORMATS: SelectOption[] = [
  { value: 'individual', label: 'Индивидуальная работа' },
  { value: 'team', label: 'Командная работа' },
  { value: 'mixed', label: 'Смешанный формат' },
];

interface DesignProjectFieldsProps {
  value: DesignProject;
  onChange: (next: DesignProject) => void;
  errors?: DesignFieldErrors;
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

function StageDialog({ editor, onChange, onConfirm, onCancel }: StageDialogProps) {
  const title = editor.mode === 'add' ? 'Добавить этап' : 'Редактировать этап';

  return (
    <WorkspaceDialog title={title} onClose={onCancel}>
      <TextField
        label="Студенческая активность"
        name="student_activity"
        value={editor.activity}
        onChange={(event) => onChange({ activity: event.target.value })}
        required
      />
      <TextField
        label="Промежуточный результат"
        name="intermediate_result"
        value={editor.result}
        onChange={(event) => onChange({ result: event.target.value })}
        required
      />
      <div className={styles.modalActions}>
        <Button variant="ghost" onClick={onCancel}>
          Отмена
        </Button>
        <Button onClick={onConfirm}>{editor.mode === 'add' ? 'Добавить' : 'Сохранить'}</Button>
      </div>
    </WorkspaceDialog>
  );
}

export function DesignProjectFields({ value, onChange, errors }: DesignProjectFieldsProps) {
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

  function setText(key: 'task' | 'context' | 'expected_output', text: string) {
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

  return (
    <div>
      <p className={styles.sectionHint}>Проектная задача</p>
      <TextAreaField
        label="Задача проекта"
        name="task"
        value={value.task ?? ''}
        onChange={(event) => setText('task', event.target.value)}
      />
      <TextAreaField
        label="Контекст"
        name="context"
        value={value.context ?? ''}
        onChange={(event) => setText('context', event.target.value)}
      />
      <TextField
        label="Партнёр"
        name="partner"
        value={value.partner ?? ''}
        onChange={(event) =>
          setProject({ partner: event.target.value === '' ? null : event.target.value })
        }
      />
      <TextField
        label="Ожидаемый продукт"
        name="expected_output"
        value={value.expected_output ?? ''}
        onChange={(event) => setText('expected_output', event.target.value)}
      />
      <SelectField
        label="Формат работы"
        name="work_format"
        options={WORK_FORMATS}
        placeholder="Выберите формат"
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

      <section aria-label="Этапы проекта" className={styles.stages}>
        <h3>Этапы проекта</h3>
        {errors?.stages ? <p role="alert">{errors.stages}</p> : null}
        {stages.length > 0 ? (
          <ol className={styles.stageList}>
            {stages.map((stage, index) => (
              <li key={index} className={styles.stageItem}>
                <div>
                  <p>{stage.student_activity}</p>
                  <p>{stage.intermediate_result}</p>
                </div>
                <div className={styles.stageActions}>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setEditor({
                        mode: 'edit',
                        index,
                        activity: stage.student_activity ?? '',
                        result: stage.intermediate_result ?? '',
                      })
                    }
                  >
                    Редактировать этап
                  </Button>
                  <ResourceActions triggerLabel={`Меню этапа ${String(index + 1)}`}>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={() =>
                        setEditor({
                          mode: 'edit',
                          index,
                          activity: stage.student_activity ?? '',
                          result: stage.intermediate_result ?? '',
                        })
                      }
                    >
                      Редактировать этап
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItemDanger}
                      onClick={() => deleteStage(index)}
                    >
                      Удалить этап
                    </button>
                  </ResourceActions>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p>Этапов пока нет.</p>
        )}
        <Button
          variant="secondary"
          onClick={() => setEditor({ mode: 'add', index: null, activity: '', result: '' })}
        >
          Добавить этап
        </Button>
      </section>

      {editor ? (
        <StageDialog
          editor={editor}
          onChange={(patch) => setEditor((current) => (current ? { ...current, ...patch } : current))}
          onConfirm={confirmStage}
          onCancel={() => setEditor(null)}
        />
      ) : null}
    </div>
  );
}

export type { ProjectStage };
