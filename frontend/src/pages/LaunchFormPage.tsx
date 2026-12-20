import { useEffect, useState } from 'react';

import {
  DesignConceptFields,
  DesignConceptRead,
  DesignPassportFields,
  DesignPassportRead,
  DesignProjectFields,
  DesignProjectRead,
  cloneDesignData,
  isEmptyErrors,
  normalizeDesignData,
  validateDesignData,
} from '../components/LaunchDesign';
import { LaunchFormSubTabs, type DesignTab } from '../components/LaunchDesign/DesignTabs';
import designStyles from '../components/LaunchDesign/LaunchDesign.module.scss';
import { useLaunchWorkspace } from '../components/LaunchWorkspace';
import { StatusNotice } from '../components/StatusNotice';
import {
  useGetLaunchDesignQuery,
  useReplaceLaunchDesignMutation,
  type DesignPassport,
  type DesignProject,
  type EducationalConcept,
  type LaunchDesignData,
} from '../redux/api';
import { normalizeApiError } from '../utils/errors';
import editIcon from '../assets/design-edit.svg';
import saveIcon from '../assets/design-save.svg';
import styles from './pages.module.scss';
import type { DesignFieldErrors } from '../components/LaunchDesign';

type FormTab = Exclude<DesignTab, 'basic'>;

interface DesignEditorProps {
  launchId: number;
  initialData: LaunchDesignData;
  activeTab: DesignTab;
  onChangeTab: (tab: DesignTab) => void;
}

function DesignEditor({ launchId, initialData, activeTab, onChangeTab }: DesignEditorProps) {
  const [saved, setSaved] = useState<LaunchDesignData>(() => cloneDesignData(initialData));
  const [draft, setDraft] = useState<LaunchDesignData>(() => cloneDesignData(initialData));
  const [editing, setEditing] = useState(false);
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

  function startEditing() {
    setDraft(cloneDesignData(saved));
    setErrors({});
    setSaveError(null);
    setEditing(true);
  }

  function cancelEditing() {
    setDraft(cloneDesignData(saved));
    setErrors({});
    setSaveError(null);
    setEditing(false);
  }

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
      const response = await replaceDesign({
        launchId,
        launchDesignReplaceRequest: {
          template_version: 1,
          data: normalizeDesignData(draft),
        },
      }).unwrap();
      const next = cloneDesignData(response.data ?? normalizeDesignData(draft));

      setSaved(next);
      setDraft(cloneDesignData(next));
      setEditing(false);
    } catch (raw) {
      setSaveError(normalizeApiError(raw).message);
    } finally {
      setSaving(false);
    }
  }

  const activeFormTab: FormTab = activeTab === 'basic' ? 'passport' : activeTab;

  let content;
  if (editing) {
    if (activeFormTab === 'passport') {
      content = (
        <form
          className={`${designStyles.panelCard} ${designStyles.panelCardEditing}`}
          noValidate
          onSubmit={(event) => event.preventDefault()}
        >
          <DesignPassportFields
            variant="form"
            value={draft.passport ?? {}}
            onChange={setPassport}
            errors={errors}
          />
        </form>
      );
    } else if (activeFormTab === 'concept') {
      content = (
        <form
          className={designStyles.twoPanelGrid}
          noValidate
          onSubmit={(event) => event.preventDefault()}
        >
          <DesignConceptFields
            variant="form"
            value={draft.educational_concept ?? {}}
            onChange={setConcept}
            errors={errors}
          />
        </form>
      );
    } else {
      content = (
        <DesignProjectFields
          variant="form"
          value={draft.project ?? {}}
          onChange={setProject}
          errors={errors}
        />
      );
    }
  } else if (activeFormTab === 'passport') {
    content = <DesignPassportRead value={saved.passport ?? {}} />;
  } else if (activeFormTab === 'concept') {
    content = <DesignConceptRead value={saved.educational_concept ?? {}} />;
  } else {
    content = <DesignProjectRead value={saved.project ?? {}} />;
  }

  return (
    <>
      <div className={designStyles.subTabsToolbar}>
        <LaunchFormSubTabs active={activeFormTab} onChange={onChangeTab} />
        {editing ? (
          <div className={designStyles.panelActions}>
            <button
              type="button"
              className={`${designStyles.btn} ${designStyles.btnGhost} ${designStyles.btnSm}`}
              onClick={cancelEditing}
            >
              Отмена
            </button>
            <button
              type="button"
              className={`${designStyles.btn} ${designStyles.btnPrimary} ${designStyles.btnSm}`}
              disabled={saving}
              onClick={() => {
                void handleSave();
              }}
            >
              <img src={saveIcon} alt="" aria-hidden="true" className={designStyles.btnIcon} />
              <span>Сохранить</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={`${designStyles.btn} ${designStyles.btnSecondary} ${designStyles.btnSm}`}
            onClick={startEditing}
          >
            <img src={editIcon} alt="" aria-hidden="true" className={designStyles.btnIcon} />
            <span>Редактировать</span>
          </button>
        )}
      </div>

      {content}

      {saveError ? (
        <StatusNotice tone="error" title="Не удалось сохранить форму">
          {saveError}
        </StatusNotice>
      ) : null}
    </>
  );
}

export function LaunchFormPage() {
  const { launch } = useLaunchWorkspace();
  const query = useGetLaunchDesignQuery({ launchId: launch.id });
  const [activeTab, setActiveTab] = useState<DesignTab>('passport');
  const designError = query.error ? normalizeApiError(query.error) : null;
  const formTab: FormTab = activeTab === 'basic' ? 'passport' : activeTab;
  const idleToolbar = (
    <div className={designStyles.subTabsToolbar}>
      <LaunchFormSubTabs active={formTab} onChange={setActiveTab} />
    </div>
  );

  return (
    <div className={styles.page} data-testid="launch-form-page">
      {designError ? (
        <>
          {idleToolbar}
          {designError.httpStatus === 404 ? (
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
          )}
        </>
      ) : query.data === undefined ? (
        <>
          {idleToolbar}
          <StatusNotice title="Загрузка формы…" />
        </>
      ) : (
        <DesignEditor
          launchId={launch.id}
          initialData={query.data.data}
          activeTab={activeTab}
          onChangeTab={setActiveTab}
        />
      )}
    </div>
  );
}
