import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';

import { CopyFields } from '../components/CopyFields';
import { CopyMaterials, selectableMaterialIds } from '../components/CopyMaterials';
import { CopyRecovery } from '../components/CopyRecovery';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { StatusNotice } from '../components/StatusNotice';
import { Button, Icon } from '../components/ui';
import {
  EMPTY_LAUNCH_FORM_VALUES,
  semesterOptions,
  validateLaunchForm,
  type LaunchFormErrors,
  type LaunchFormValues,
} from '../components/LaunchForm';
import { useAppDispatch, useCopyAttempt, useCopyDraft, type CopySourceReadiness } from '../hooks';
import { useGetLaunchQuery, useListMaterialsQuery, useListStoredFilesQuery } from '../redux/api';
import type { CopyWizardDraft, CopyWizardFields } from '../redux/slices/copyWizardSlice';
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

const DRAFT_FIELD_KEYS = Object.keys(EMPTY_LAUNCH_FORM_VALUES) as (keyof CopyWizardFields)[];

/**
 * «Отмена» throws the draft away, so only entered values are worth confirming:
 * a newly opened draft is empty, and a restored one that carries text is still
 * unsaved work rather than a silent discard.
 */
function draftHasUnsavedWork(draft: CopyWizardDraft): boolean {
  return DRAFT_FIELD_KEYS.some((key) => draft.fields[key] !== EMPTY_LAUNCH_FORM_VALUES[key]);
}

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
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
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
  /**
   * A source read that failed is not an empty source: only the rows of the
   * current successful read, reconciled into the draft, may reach a copy POST.
   */
  const sourceReadiness = useMemo<CopySourceReadiness>(
    () => ({
      read: materials !== undefined && materialsError === null,
      materialIds: materials === undefined ? [] : selectableMaterialIds(materials),
      selectionInitialized: draft?.selectionInitialized === true,
    }),
    [materials, materialsError, draft?.selectionInitialized],
  );
  const attempt = useCopyAttempt({
    moduleId,
    sourceLaunchId,
    draft,
    sourceReadiness,
    onResumeSelection: copyDraft.selectMaterials,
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
  // Step 08 submits only a reviewed source read; while it is pending or failed the
  // control stays unavailable and the notice above the list owns the retry.
  const copyReady =
    step !== 'materials' || (sourceReadiness.read && sourceReadiness.selectionInitialized);
  const returnRoute = paths.launches(moduleId, draft.originView);

  /**
   * Leaving a journaled attempt is not a discard: its own selection and journal
   * must stay intact for the same scope to resume. Leaving a dirty pre-submit
   * draft asks first instead of quietly throwing the entered values away.
   */
  function handleCancel(event: MouseEvent<HTMLAnchorElement>): void {
    if (attempt.hasAttempt) {
      return;
    }

    if (!draft || !draftHasUnsavedWork(draft)) {
      copyDraft.discard();

      return;
    }

    event.preventDefault();
    setCancelConfirmOpen(true);
  }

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
          <Link className={styles.cancelLink} to={returnRoute} onClick={handleCancel}>
            Отмена
          </Link>
          {step === 'fields' ? (
            <p className={styles.hint}>На следующем шаге можно проверить перенос материалов.</p>
          ) : null}
          <Button
            type="submit"
            data-testid="submit-copy"
            disabled={attempt.pending || attempt.recovery !== null || !copyReady}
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

      <ConfirmDialog
        open={cancelConfirmOpen}
        title="Отменить создание копии?"
        description={
          <p>Введённые данные будут потеряны, а выбранные материалы не сохранятся.</p>
        }
        confirmLabel="Выйти без сохранения"
        onConfirm={() => {
          setCancelConfirmOpen(false);
          copyDraft.discard();
          navigate(returnRoute);
        }}
        onCancel={() => setCancelConfirmOpen(false)}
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
