import { useEffect, useState } from 'react';

import { useLaunchWorkspace } from '../components/LaunchWorkspace';
import {
  DesignConceptFields,
  DesignPassportFields,
  DesignProjectFields,
  cloneDesignData,
  isEmptyErrors,
  normalizeDesignData,
  validateDesignData,
  type DesignFieldErrors,
} from '../components/LaunchDesign';
import { LaunchDesignSubTabs, type DesignTab } from '../components/LaunchDesign/DesignTabs';
import { StatusNotice } from '../components/StatusNotice';
import { Button } from '../components/ui';
import {
  useGetLaunchDesignQuery,
  useReplaceLaunchDesignMutation,
  type DesignPassport,
  type EducationalConcept,
  type LaunchDesignData,
  type DesignProject,
} from '../redux/api';
import { normalizeApiError } from '../utils/errors';
import styles from './pages.module.scss';

interface DesignEditorProps {
  launchId: number;
  initialData: LaunchDesignData;
  activeTab: DesignTab;
}

function DesignEditor({ launchId, initialData, activeTab }: DesignEditorProps) {
  const [draft, setDraft] = useState<LaunchDesignData>(() => cloneDesignData(initialData));
  const [errors, setErrors] = useState<DesignFieldErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [replaceDesign] = useReplaceLaunchDesignMutation();

  useEffect(() => {
    if (isEmptyErrors(errors)) {
      return;
    }

    const main = document.getElementById('main-content');

    main?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  function setPassport(next: DesignPassport) {
    setDraft((previous) => ({ ...previous, passport: next }));
  }

  function setConcept(next: EducationalConcept) {
    setDraft((previous) => ({ ...previous, educational_concept: next }));
  }

  function setProject(next: DesignProject) {
    setDraft((previous) => ({ ...previous, project: next }));
  }

  async function handleSave() {
    const validation = validateDesignData(draft);

    if (!isEmptyErrors(validation)) {
      setSaveError(null);
      setErrors(validation);

      return;
    }

    setErrors({});
    setSaveError(null);
    setSaving(true);

    try {
      await replaceDesign({
        launchId,
        launchDesignReplaceRequest: {
          template_version: 1,
          data: normalizeDesignData(draft),
        },
      }).unwrap();
    } catch (raw) {
      setSaveError(normalizeApiError(raw).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div hidden={activeTab !== 'basic'}>
        <p className={styles.subtitle}>Основные сведения запуска изменяются на экране редактирования.</p>
      </div>
      <div hidden={activeTab !== 'passport'}>
        <DesignPassportFields
          value={draft.passport ?? {}}
          onChange={setPassport}
          errors={errors}
        />
      </div>
      <div hidden={activeTab !== 'concept'}>
        <DesignConceptFields
          value={draft.educational_concept ?? {}}
          onChange={setConcept}
          errors={errors}
        />
      </div>
      <div hidden={activeTab !== 'project'}>
        <DesignProjectFields
          value={draft.project ?? {}}
          onChange={setProject}
          errors={errors}
        />
      </div>

      {saveError ? (
        <StatusNotice tone="error" title="Не удалось сохранить форму">
          {saveError}
        </StatusNotice>
      ) : null}

      <div className={styles.formActions}>
        <Button onClick={() => void handleSave()} disabled={saving}>
          Сохранить
        </Button>
      </div>
    </>
  );
}

export function LaunchFormPage() {
  const { launch } = useLaunchWorkspace();
  const query = useGetLaunchDesignQuery({ launchId: launch.id });
  const [activeTab, setActiveTab] = useState<DesignTab>('passport');
  const designError = query.error ? normalizeApiError(query.error) : null;

  return (
    <div className={styles.page} data-testid="launch-form-page">
      <LaunchDesignSubTabs active={activeTab} onChange={setActiveTab} includeBasic />

      {designError ? (
        designError.httpStatus === 404 ? (
          <StatusNotice title="Не найдено">Форма запуска не найдена.</StatusNotice>
        ) : (
          <StatusNotice
            tone="error"
            title="Не удалось загрузить форму"
            onRetry={() => {
              void query.refetch();
            }}
          >
            {designError.message}
          </StatusNotice>
        )
      ) : query.data === undefined ? (
        <StatusNotice title="Загрузка формы…" />
      ) : (
        <DesignEditor
          launchId={launch.id}
          initialData={query.data.data}
          activeTab={activeTab}
        />
      )}
    </div>
  );
}
