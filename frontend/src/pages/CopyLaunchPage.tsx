import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';

import { CopyFields } from '../components/CopyFields';
import { CopyMaterials, selectableMaterialIds } from '../components/CopyMaterials';
import { CopyRecovery } from '../components/CopyRecovery';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { StatusNotice } from '../components/StatusNotice';
import { Button, Icon } from '../components/ui';
import {
  semesterOptions,
  validateLaunchForm,
  type LaunchFormErrors,
  type LaunchFormValues,
} from '../components/LaunchForm';
import { useAppDispatch, useCopyAttempt, useCopyDraft } from '../hooks';
import { useGetLaunchQuery, useListMaterialsQuery, useListStoredFilesQuery } from '../redux/api';
import { toastShown } from '../redux/slices/uiSlice';
import { DEFAULT_LAUNCH_VIEW, parseRouteId, paths, type LaunchView } from '../routes/routes';
import { classNames } from '../utils/classNames';
import { normalizeApiError } from '../utils/errors';
import styles from './pages.module.scss';

type WizardStep = 'fields' | 'materials';

interface CopyLaunchPageProps {
  step: WizardStep;
}

const DISABLED_TABS = ['Паспорт', 'Образовательный замысел', 'Проект'];

/** Only the list view the wizard was opened from may be offered as a return target. */
function readOriginView(state: unknown): LaunchView | null {
  if (typeof state !== 'object' || state === null) {
    return null;
  }

  const origin = (state as { originView?: unknown }).originView;

  return origin === 'cards' || origin === 'table' ? origin : null;
}

/** Neutral state for an invalid, missing or foreign source: no ownership disclosure. */
function CopyNotFound() {
  return (
    <StatusNotice title="Не найдено" action={<Link to={paths.modules()}>Все модули</Link>}>
      Запуск не найден.
    </StatusNotice>
  );
}

/**
 * Entering step 08 from step 07 creates the draft's default material selection;
 * a direct materials view only reviews or edits the saved selection.
 */
function readArrivedFromFields(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { fromFields?: unknown }).fromFields === true;
}

interface CopyWizardProps {
  moduleId: number;
  sourceLaunchId: number;
  step: WizardStep;
}

function CopyWizard({ moduleId, sourceLaunchId, step }: CopyWizardProps) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const sourceQuery = useGetLaunchQuery({ launchId: sourceLaunchId });
  const materialsQuery = useListMaterialsQuery(
    { launchId: sourceLaunchId },
    { skip: step !== 'materials' },
  );
  const storedFilesQuery = useListStoredFilesQuery(undefined, { skip: step !== 'materials' });
  const copyDraft = useCopyDraft({
    moduleId,
    sourceLaunchId,
    originView: readOriginView(location.state) ?? DEFAULT_LAUNCH_VIEW,
  });
  const [errors, setErrors] = useState<LaunchFormErrors>({});
  const [retryOpen, setRetryOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const pendingFocus = useRef<keyof LaunchFormValues | null>(null);
  /**
   * Step 08 always offers a focusable recovery area; once this wizard session
   * dispatches an attempt, that area is owned by the attempt itself (its recovery
   * view or a definite submit error), so the idle placeholder stops rendering.
   */
  const [attemptStarted, setAttemptStarted] = useState(false);

  const seasons = useMemo(() => semesterOptions(), []);
  const source = sourceQuery.data;
  const sourceError = sourceQuery.error ? normalizeApiError(sourceQuery.error) : null;
  const materials = materialsQuery.data;
  const materialsError = materialsQuery.error ? normalizeApiError(materialsQuery.error) : null;
  const draft = copyDraft.draft;
  const { reconcileMaterials } = copyDraft;
  const attempt = useCopyAttempt({
    moduleId,
    sourceLaunchId,
    draft,
    onSucceeded: (title) => {
      dispatch(toastShown({ message: `«${title}» успешно создан!`, tone: 'success' }));
      copyDraft.discard();
      navigate(paths.launches(moduleId, 'table'));
    },
  });
  const arrivedFromFields = readArrivedFromFields(location.state);

  const originalFilenames = useMemo(() => {
    const filenames = new Map<number, string>();
    const files = storedFilesQuery.data;

    if (!files || !materials) {
      return filenames;
    }

    for (const material of Object.values(materials)) {
      const file = files[String(material.stored_file_id)];

      if (file) {
        filenames.set(material.id, file.original_filename);
      }
    }

    return filenames;
  }, [materials, storedFilesQuery.data]);

  useEffect(() => {
    const name = pendingFocus.current;

    if (!name) {
      return;
    }

    pendingFocus.current = null;
    formRef.current?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
  }, [errors]);

  useEffect(() => {
    if (step !== 'materials' || !materials) {
      return;
    }

    reconcileMaterials(selectableMaterialIds(materials), arrivedFromFields);
  }, [step, materials, arrivedFromFields, reconcileMaterials]);

  function handleSubmit() {
    if (!draft) {
      return;
    }

    const problems = validateLaunchForm(draft.fields);

    if (problems) {
      pendingFocus.current = Object.keys(problems)[0] as keyof LaunchFormValues;
      setErrors(problems);

      if (step === 'materials') {
        navigate(paths.copyFields(moduleId, sourceLaunchId));
      }

      return;
    }

    setErrors({});

    if (step === 'fields') {
      // Step 07 only validates and moves on; nothing is sent from this screen.
      navigate(paths.copyMaterials(moduleId, sourceLaunchId), { state: { fromFields: true } });

      return;
    }

    // Step 08 owns the journaled, single-flight copy POST and its recovery.
    setAttemptStarted(true);
    attempt.submit();
  }

  if (source === undefined && !sourceError) {
    return (
      <div className={styles.page} data-testid="copy-launch-page" data-step={step}>
        <StatusNotice title="Загрузка запуска…">Проверяем источник копирования.</StatusNotice>
      </div>
    );
  }

  if (source === undefined) {
    return (
      <div className={styles.page} data-testid="copy-launch-page" data-step={step}>
        {sourceError?.httpStatus === 404 ? (
          <CopyNotFound />
        ) : (
          <StatusNotice
            tone="error"
            title="Не удалось загрузить запуск"
            onRetry={() => {
              void sourceQuery.refetch();
            }}
            action={<Link to={paths.modules()}>К списку модулей</Link>}
          >
            Проверьте подключение и повторите попытку.
          </StatusNotice>
        )}
      </div>
    );
  }

  if (source.module_id !== moduleId) {
    return (
      <div className={styles.page} data-testid="copy-launch-page" data-step={step}>
        <CopyNotFound />
      </div>
    );
  }

  if (!draft) {
    return (
      <div className={styles.page} data-testid="copy-launch-page" data-step={step}>
        <StatusNotice title="Загрузка черновика…" />
      </div>
    );
  }

  const materialsReadFailed = materialsError !== null && materials === undefined;

  return (
    <div className={styles.page} data-testid="copy-launch-page" data-step={step}>
      <div className={styles.pageHeader}>
        <Link className={styles.backLink} to={paths.launches(moduleId, draft.originView)}>
          <Icon name="arrowLeft" className={styles.backIcon} />
          <span>Запуски модуля</span>
        </Link>
        <div className={styles.pageHeaderRow}>
          <div className={styles.titleStack}>
            <h1 className={styles.title}>Скопировать запуск</h1>
            <p className={styles.subtitle}>
              Перед созданием копии проверьте перенос данных и исключите устаревшие материалы
            </p>
          </div>
        </div>
      </div>

      <nav className={styles.tabs} aria-label="Разделы формы">
        <Link
          to={paths.copyFields(moduleId, sourceLaunchId)}
          className={classNames(styles.tab, step === 'fields' ? styles.tabActive : undefined)}
          aria-current={step === 'fields' ? 'step' : undefined}
        >
          Основные сведения
        </Link>
        {DISABLED_TABS.map((label) => (
          <button
            key={label}
            type="button"
            className={classNames(styles.tab, styles.tabDisabled)}
            aria-disabled="true"
          >
            {label}
          </button>
        ))}
        <Link
          to={paths.copyMaterials(moduleId, sourceLaunchId)}
          state={step === 'fields' ? { fromFields: true } : undefined}
          className={classNames(styles.tab, step === 'materials' ? styles.tabActive : undefined)}
          aria-current={step === 'materials' ? 'step' : undefined}
        >
          Материалы
        </Link>
      </nav>

      <form
        ref={formRef}
        className={styles.formSection}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          handleSubmit();
        }}
      >
        {step === 'fields' ? (
          <CopyFields
            values={draft.fields}
            onChange={copyDraft.changeFields}
            semesterOptions={seasons}
            errors={errors}
            sourceTitle={source.title}
          />
        ) : materialsReadFailed ? (
          <CopyMaterials
            materials={{}}
            selectedMaterialIds={draft.selectedMaterialIds}
            originalFilenames={originalFilenames}
            onToggle={copyDraft.toggleMaterial}
            countedMaterialIds={draft.eligibleMaterialIds}
            error="Не удалось загрузить материалы источника"
            onRetry={() => {
              void materialsQuery.refetch();
            }}
          />
        ) : materials === undefined ? (
          <StatusNotice title="Загрузка материалов…" />
        ) : (
          <>
            {materialsError ? (
              <StatusNotice
                tone="error"
                title="Не удалось обновить список материалов. Показаны ранее загруженные данные."
                onRetry={() => {
                  void materialsQuery.refetch();
                }}
              />
            ) : null}
            <CopyMaterials
              materials={materials}
              selectedMaterialIds={draft.selectedMaterialIds}
              originalFilenames={originalFilenames}
              onToggle={copyDraft.toggleMaterial}
              countedMaterialIds={draft.eligibleMaterialIds}
              onSelectAll={() => copyDraft.selectMaterials(selectableMaterialIds(materials))}
              onSelectNone={copyDraft.selectNone}
            />
          </>
        )}

        <div className={styles.formActions}>
          <Link
            className={styles.cancelLink}
            to={paths.launches(moduleId, draft.originView)}
            onClick={copyDraft.discard}
          >
            Отмена
          </Link>
          {step === 'fields' ? (
            <p className={styles.hint}>На следующем шаге можно проверить перенос материалов.</p>
          ) : null}
          <Button
            type="submit"
            data-testid="submit-copy"
            disabled={attempt.pending || attempt.recovery !== null}
          >
            Создать копию
          </Button>
        </div>
      </form>

      {step === 'materials' && attempt.recovery === null && !attemptStarted ? (
        <section
          className={styles.recoveryRegion}
          data-testid="copy-recovery"
          tabIndex={0}
          aria-labelledby="copy-recovery-idle-title"
        >
          <h2 id="copy-recovery-idle-title" className={styles.recoveryTitle}>
            Восстановление копирования
          </h2>
          <p className={styles.recoveryStatus} role="status">
            Незавершённых попыток копирования нет.
          </p>
        </section>
      ) : null}

      {step === 'materials' && attempt.recovery ? (
        <CopyRecovery
          view={attempt.recovery}
          pending={attempt.pending}
          onCheckAgain={attempt.checkAgain}
          onConfirmCandidate={attempt.confirmCandidate}
          onRetryFileCleanup={attempt.retryFileCleanup}
          onRetryCreation={() => setRetryOpen(true)}
        />
      ) : null}

      {step === 'materials' && attempt.submitError ? (
        <StatusNotice tone="error" title="Не удалось создать копию">
          {attempt.submitError}
        </StatusNotice>
      ) : null}

      <ConfirmDialog
        open={retryOpen}
        title="Создать копию повторно?"
        description={
          <>
            <p>
              Предыдущая попытка не подтверждена. Повторное создание может привести к дубликату.
            </p>
            <p>Проверьте список запусков модуля и создавайте копию только при необходимости.</p>
          </>
        }
        confirmLabel="Создать копию"
        pending={attempt.pending}
        onConfirm={() => {
          setRetryOpen(false);
          attempt.retryCreation();
        }}
        onCancel={() => setRetryOpen(false)}
      />
    </div>
  );
}

/** Screens 07/08: one two-step draft of the launch copy wizard. */
export function CopyLaunchPage({ step }: CopyLaunchPageProps) {
  const { moduleId: moduleIdParam, launchId: launchIdParam } = useParams();
  const moduleId = parseRouteId(moduleIdParam);
  const sourceLaunchId = parseRouteId(launchIdParam);

  if (moduleId === null || sourceLaunchId === null) {
    return (
      <div className={styles.page} data-testid="copy-launch-page" data-step={step}>
        <CopyNotFound />
      </div>
    );
  }

  return (
    <CopyWizard
      key={`${String(moduleId)}:${String(sourceLaunchId)}`}
      moduleId={moduleId}
      sourceLaunchId={sourceLaunchId}
      step={step}
    />
  );
}
