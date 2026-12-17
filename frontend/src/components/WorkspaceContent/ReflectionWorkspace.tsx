import { useState, type FormEvent } from 'react';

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
import { Button, TextAreaField } from '../ui';
import styles from './WorkspaceContent.module.scss';

interface ReflectionDraft {
  whatWentWell: string;
  recurringProblems: string;
  materialsToUpdate: string;
  decisionsToKeep: string;
}

function draftFromReflection(reflection: LaunchReflectionResponse): ReflectionDraft {
  return {
    whatWentWell: reflection.what_went_well ?? '',
    recurringProblems: reflection.recurring_problems ?? '',
    materialsToUpdate: reflection.materials_to_update ?? '',
    decisionsToKeep: reflection.decisions_to_keep ?? '',
  };
}

function reflectionHasValues(reflection: LaunchReflectionResponse): boolean {
  return [reflection.what_went_well, reflection.recurring_problems, reflection.materials_to_update, reflection.decisions_to_keep].some(
    (value) => value !== null && value.trim() !== '',
  );
}

function nullableValue(value: string): string | null {
  return value.trim() === '' ? null : value;
}

/** Screens 26–27: launch reflection read, empty state and full-document replace. */
export function ReflectionWorkspace() {
  const { launch } = useLaunchWorkspace();
  const launchId = launch.id;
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
      <div className={styles.pageHeader}>
        <h2 className={styles.pageTitle}>Рефлексия</h2>
        {reflection && !editing ? (
          <Button onClick={startEditing}>Редактировать</Button>
        ) : null}
      </div>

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
          <div className={styles.reflectionView}>
            <div className={styles.reflectionGrid}>
              <article className={styles.reflectionCard}>
                <h3>Что прошло хорошо</h3>
                <p>{reflection.what_went_well ?? '—'}</p>
              </article>
              <article className={styles.reflectionCard}>
                <h3>Проблемы и сложности</h3>
                <p>{reflection.recurring_problems ?? '—'}</p>
              </article>
              <article className={styles.reflectionCard}>
                <h3>Материалы для обновления</h3>
                <p>{reflection.materials_to_update ?? '—'}</p>
              </article>
              <article className={styles.reflectionCard}>
                <h3>Решения для сохранения</h3>
                <p>{reflection.decisions_to_keep ?? '—'}</p>
              </article>
            </div>
          </div>
        ) : (
          <div className={styles.emptyState}>
            <p className={styles.emptyText}>
              Пока нет рефлексии — заполните её после завершения запуска.
            </p>
          </div>
        )
      ) : null}

      {reflection && editing ? (
        <form
          className={`${styles.reflectionView} ${styles.form}`}
          onSubmit={(event) => void handleSubmit(event)}
          noValidate
        >
          <TextAreaField
            label="Что прошло хорошо"
            name="whatWentWell"
            rows={4}
            value={draft.whatWentWell}
            onChange={(event) =>
              setDraft((previous) => ({ ...previous, whatWentWell: event.target.value }))
            }
          />
          <TextAreaField
            label="Проблемы и сложности"
            name="recurringProblems"
            rows={4}
            value={draft.recurringProblems}
            onChange={(event) =>
              setDraft((previous) => ({ ...previous, recurringProblems: event.target.value }))
            }
          />
          <TextAreaField
            label="Материалы для обновления"
            name="materialsToUpdate"
            rows={4}
            value={draft.materialsToUpdate}
            onChange={(event) =>
              setDraft((previous) => ({ ...previous, materialsToUpdate: event.target.value }))
            }
          />
          <TextAreaField
            label="Решения для сохранения"
            name="decisionsToKeep"
            rows={4}
            value={draft.decisionsToKeep}
            onChange={(event) =>
              setDraft((previous) => ({ ...previous, decisionsToKeep: event.target.value }))
            }
          />

          {formError ? (
            <StatusNotice tone="error" title="Не удалось сохранить рефлексию">
              {formError}
            </StatusNotice>
          ) : null}

          <div className={styles.actions}>
            <Button variant="ghost" onClick={cancelEditing} disabled={pending}>
              Отмена
            </Button>
            <Button type="submit" disabled={pending}>
              Сохранить
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
