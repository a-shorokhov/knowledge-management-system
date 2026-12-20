import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import {
  DesignConceptFields,
  DesignPassportFields,
  DesignProjectFields,
  cloneDesignData,
  designHasContent,
  isEmptyErrors,
  normalizeDesignData,
  validateDesignData,
  type DesignFieldErrors,
} from '../components/LaunchDesign';
import { LaunchCreateTabs } from '../components/LaunchDesign/DesignTabs';
import designStyles from '../components/LaunchDesign/LaunchDesign.module.scss';
import { LaunchForm } from '../components/LaunchForm';
import {
  EMPTY_LAUNCH_FORM_VALUES,
  launchCreateRequest,
  launchFieldErrors,
  validateLaunchForm,
  type LaunchFormErrors,
  type LaunchFormValues,
} from '../components/LaunchForm';
import type { DesignTab } from '../components/LaunchDesign/DesignTabs';
import { StatusNotice } from '../components/StatusNotice';
import { WorkspaceNotFound } from '../components/LaunchWorkspace';
import {
  useCreateLaunchMutation,
  useGetModuleQuery,
  useReplaceLaunchDesignMutation,
  type DesignPassport,
  type EducationalConcept,
  type LaunchDesignData,
  type DesignProject,
} from '../redux/api';
import { parseRouteId, paths } from '../routes/routes';
import { normalizeApiError } from '../utils/errors';
import arrowLeftIcon from '../assets/icon-arrow-left.svg';
import styles from './pages.module.scss';

function focusFirstInvalid() {
  const main = document.getElementById('main-content');

  main?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

interface CreateWizardProps {
  moduleId: number;
}

function CreateWizard({ moduleId }: CreateWizardProps) {
  const navigate = useNavigate();
  const moduleQuery = useGetModuleQuery({ moduleId });
  const [activeTab, setActiveTab] = useState<DesignTab>('basic');
  const [values, setValues] = useState<LaunchFormValues>(EMPTY_LAUNCH_FORM_VALUES);
  const [designData, setDesignData] = useState<LaunchDesignData>(() => cloneDesignData({}));
  const [errors, setErrors] = useState<LaunchFormErrors>({});
  const [designErrors, setDesignErrors] = useState<DesignFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const createdLaunchIdRef = useRef<number | null>(null);
  const [createLaunch] = useCreateLaunchMutation();
  const [replaceLaunchDesign] = useReplaceLaunchDesignMutation();

  useEffect(() => {
    if (Object.keys(errors).length > 0 || !isEmptyErrors(designErrors) || formError !== null) {
      focusFirstInvalid();
    }
  }, [errors, designErrors, formError]);

  function changeValues(patch: Partial<LaunchFormValues>) {
    setValues((previous) => ({ ...previous, ...patch }));
    setErrors((previous) => {
      let changed = false;
      const next = { ...previous };

      for (const key of Object.keys(patch) as Array<keyof LaunchFormValues>) {
        if (next[key] !== undefined) {
          delete next[key];
          changed = true;
        }
      }

      return changed ? next : previous;
    });
  }

  function setPassport(next: DesignPassport) {
    setDesignData((previous) => ({ ...previous, passport: next }));
  }

  function setConcept(next: EducationalConcept) {
    setDesignData((previous) => ({ ...previous, educational_concept: next }));
  }

  function setProject(next: DesignProject) {
    setDesignData((previous) => ({ ...previous, project: next }));
  }

  async function handleSubmit() {
    if (submittingRef.current) {
      return;
    }

    const launchErrors = validateLaunchForm(values);
    const nextDesignErrors = validateDesignData(designData);

    if (launchErrors) {
      setFormError(null);
      setErrors(launchErrors);
      setDesignErrors(nextDesignErrors);

      return;
    }

    if (!isEmptyErrors(nextDesignErrors)) {
      setFormError(null);
      setErrors({});
      setDesignErrors(nextDesignErrors);

      return;
    }

    setErrors({});
    setDesignErrors({});
    setFormError(null);
    submittingRef.current = true;
    setSubmitting(true);

    try {
      let launchId = createdLaunchIdRef.current;

      if (launchId === null) {
        const created = await createLaunch({
          moduleId,
          launchCreateRequest: launchCreateRequest(values),
        }).unwrap();
        launchId = created.id;
        createdLaunchIdRef.current = created.id;
      }

      if (designHasContent(designData)) {
        await replaceLaunchDesign({
          launchId,
          launchDesignReplaceRequest: {
            template_version: 1,
            data: normalizeDesignData(designData),
          },
        }).unwrap();
      }

      navigate(paths.launchOverview(moduleId, launchId), { replace: true });
    } catch (raw) {
      const error = normalizeApiError(raw);
      const mapped = launchFieldErrors(error);

      if (mapped) {
        setErrors(mapped);
        setFormError(null);
      } else {
        setFormError(error.message);
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const moduleTitle = moduleQuery.data?.title ?? '';

  return (
    <div className={styles.page} data-testid="launch-create-page">
      <div className={styles.pageHeader}>
        <Link className={styles.backLink} to={paths.module(moduleId)}>
          <img src={arrowLeftIcon} alt="" aria-hidden="true" className={styles.backIcon} />
          <span>{moduleTitle}</span>
        </Link>
        <div className={styles.titleStack}>
          <h1 className={styles.title}>Новый запуск</h1>
        </div>
      </div>

      <LaunchCreateTabs active={activeTab} onChange={setActiveTab} />

      <form
        className={styles.formSection}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
      >
        {activeTab === 'basic' ? (
          <LaunchForm
            values={values}
            onChange={changeValues}
            errors={errors}
          />
        ) : null}
        {activeTab === 'passport' ? (
          <DesignPassportFields
            variant="create"
            value={designData.passport ?? {}}
            onChange={setPassport}
            errors={designErrors}
          />
        ) : null}
        {activeTab === 'concept' ? (
          <DesignConceptFields
            variant="create"
            value={designData.educational_concept ?? {}}
            onChange={setConcept}
            errors={designErrors}
          />
        ) : null}
        {activeTab === 'project' ? (
          <DesignProjectFields
            variant="create"
            value={designData.project ?? {}}
            onChange={setProject}
            errors={designErrors}
          />
        ) : null}

        {formError ? (
          <StatusNotice tone="error" title="Не удалось сохранить запуск">
            {formError}
          </StatusNotice>
        ) : null}

        <div className={styles.formActions}>
          <Link
            className={`${designStyles.btn} ${designStyles.btnGhost}`}
            to={paths.launches(moduleId, 'cards')}
          >
            Отмена
          </Link>
          <button
            type="submit"
            className={`${designStyles.btn} ${designStyles.btnPrimary}`}
            disabled={submitting}
          >
            Создать запуск
          </button>
        </div>
      </form>
    </div>
  );
}

export function LaunchCreatePage() {
  const params = useParams();
  const moduleId = parseRouteId(params.moduleId);

  if (moduleId === null) {
    return (
      <div className="workspace-page" data-testid="launch-create-page">
        <WorkspaceNotFound />
      </div>
    );
  }

  return <CreateWizard moduleId={moduleId} />;
}
