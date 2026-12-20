import { useId, useState, type FormEvent } from 'react';

import addIcon from '../../assets/icon-add.svg';
import checkIcon from '../../assets/icon-check.svg';
import editIcon from '../../assets/icon-edit.svg';
import { useAppDispatch } from '../../hooks';
import {
  kmsApi,
  useGetLaunchReflectionQuery,
  useReplaceLaunchReflectionMutation,
  type LaunchReflectionReplaceRequest,
  type LaunchReflectionResponse,
} from '../../redux/api';
import { normalizeApiError } from '../../utils/errors';
import { useLaunchWorkspace } from '../LaunchWorkspace';
import { StatusNotice } from '../StatusNotice';
import styles from './ReflectionWorkspace.module.scss';

interface ReflectionDraft {
  whatWentWell: string;
  recurringProblems: string;
  materialsToUpdate: string;
  decisionsToKeep: string;
}

const REFLECTION_FIELDS: ReadonlyArray<{
  key: keyof ReflectionDraft;
  responseKey: keyof LaunchReflectionResponse;
  label: string;
}> = [
  { key: 'whatWentWell', responseKey: 'what_went_well', label: 'Что прошло хорошо' },
  { key: 'recurringProblems', responseKey: 'recurring_problems', label: 'Проблемы и сложности' },
  { key: 'materialsToUpdate', responseKey: 'materials_to_update', label: 'Материалы для обновления' },
  { key: 'decisionsToKeep', responseKey: 'decisions_to_keep', label: 'Решения для сохранения' },
];

const EMPTY_REFLECTION_DESCRIPTION =
  'Подведите итоги проведения запуска: что прошло хорошо, какие сложности возникли и что стоит изменить в следующий раз.';

function draftFromReflection(reflection: LaunchReflectionResponse): ReflectionDraft {
  return {
    whatWentWell: reflection.what_went_well ?? '',
    recurringProblems: reflection.recurring_problems ?? '',
    materialsToUpdate: reflection.materials_to_update ?? '',
    decisionsToKeep: reflection.decisions_to_keep ?? '',
  };
}

function reflectionHasValues(reflection: LaunchReflectionResponse): boolean {
  return [
    reflection.what_went_well,
    reflection.recurring_problems,
    reflection.materials_to_update,
    reflection.decisions_to_keep,
  ].some((value) => value !== null && value.trim() !== '');
}

function nullableValue(value: string): string | null {
  return value.trim() === '' ? null : value;
}

/** Screens 26–27: launch reflection read, empty state and full-document replace. */
export function ReflectionWorkspace() {
  const { launch } = useLaunchWorkspace();
  const launchId = launch.id;
  const idBase = useId();
  const dispatch = useAppDispatch();
  const query = useGetLaunchReflectionQuery({ launchId });
  const [replaceReflection, replaceState] = useReplaceLaunchReflectionMutation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ReflectionDraft>({
    whatWentWell: '',
    recurringProblems: '',
    materialsToUpdate: '',
    decisionsToKeep: '',
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reflection = query.data;
  const error = query.error ? normalizeApiError(query.error) : null;
  const pending = submitting || replaceState.isLoading;

  function startEditing() {
    if (!reflection) {
      return;
    }

    setDraft(draftFromReflection(reflection));
    setFormError(null);
    setEditing(true);
  }

  function cancelEditing() {
    if (pending) {
      return;
    }

    setFormError(null);
    setEditing(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) {
      return;
    }

    setSubmitting(true);
    setFormError(null);

    const request: LaunchReflectionReplaceRequest = {
      what_went_well: nullableValue(draft.whatWentWell),
      recurring_problems: nullableValue(draft.recurringProblems),
      materials_to_update: nullableValue(draft.materialsToUpdate),
      decisions_to_keep: nullableValue(draft.decisionsToKeep),
    };

    try {
      const updated = await replaceReflection({
        launchId,
        launchReflectionReplaceRequest: request,
      }).unwrap();
      dispatch(
        kmsApi.util.updateQueryData('getLaunchReflection', { launchId }, () => updated),
      );
      setSubmitting(false);
      setEditing(false);
    } catch (raw) {
      setSubmitting(false);
      setFormError(normalizeApiError(raw).message);
    }
  }

  return (
    <div className={styles.page} data-testid="launch-reflection-page">
      {query.isLoading ? <StatusNotice title="Загрузка рефлексии…" /> : null}

      {error ? (
        <StatusNotice
          tone="error"
          title="Не удалось загрузить рефлексию"
          onRetry={() => {
            void query.refetch();
          }}
        >
          {error.message}
        </StatusNotice>
      ) : null}

      {reflection && !editing ? (
        reflectionHasValues(reflection) ? (
          <section className={styles.panelCard}>
            <div className={styles.panelHeader}>
              <h2 className={styles.panelTitle}>Итоговая рефлексия</h2>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSecondary} ${styles.btnSm}`}
                onClick={startEditing}
              >
                <img src={editIcon} alt="" />
                <span>Редактировать</span>
              </button>
            </div>
            <div className={styles.reflectionGrid}>
              {REFLECTION_FIELDS.map((field) => {
                const rawValue = reflection[field.responseKey];

                return (
                  <div key={field.key}>
                    <div className={styles.infoFieldLabel}>{field.label}</div>
                    <p className={styles.infoFieldValue}>
                      {typeof rawValue === 'string' && rawValue.trim() !== '' ? rawValue : '—'}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        ) : (
          <section className={styles.emptyStateBox}>
            <div className={styles.emptyStateIcon}>
              <img src={editIcon} alt="" />
            </div>
            <h2 className={styles.emptyStateTitle}>Рефлексия ещё не заполнена</h2>
            <p className={styles.emptyStateDesc}>{EMPTY_REFLECTION_DESCRIPTION}</p>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              onClick={startEditing}
            >
              <img src={addIcon} alt="" />
              <span>Заполнить рефлексию</span>
            </button>
          </section>
        )
      ) : null}

      {reflection && editing ? (
        <form
          className={`${styles.panelCard} ${styles.panelCardEditing}`}
          onSubmit={(event) => void handleSubmit(event)}
          noValidate
        >
          <div className={styles.panelHeader}>
            <h2 className={styles.panelTitle}>Итоговая рефлексия</h2>
            <div className={styles.panelActions}>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnGhost} ${styles.btnSm}`}
                onClick={cancelEditing}
                disabled={pending}
              >
                Отмена
              </button>
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnPrimary} ${styles.btnSm}`}
                disabled={pending}
              >
                <img src={checkIcon} alt="" />
                <span>Сохранить</span>
              </button>
            </div>
          </div>

          <div className={styles.reflectionGrid}>
            {REFLECTION_FIELDS.map((field) => {
              const id = `${idBase}-${field.key}`;

              return (
                <div key={field.key} className={styles.field}>
                  <label className={styles.fieldLabel} htmlFor={id}>
                    {field.label}
                  </label>
                  <textarea
                    id={id}
                    name={field.key}
                    rows={3}
                    className={styles.textarea}
                    value={draft[field.key]}
                    onChange={(event) =>
                      setDraft((previous) => ({ ...previous, [field.key]: event.target.value }))
                    }
                  />
                </div>
              );
            })}
          </div>

          {formError ? (
            <StatusNotice tone="error" title="Не удалось сохранить рефлексию">
              {formError}
            </StatusNotice>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
