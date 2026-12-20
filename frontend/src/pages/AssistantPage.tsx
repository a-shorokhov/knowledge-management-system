import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';

import assistantCaretDown from '../assets/assistant-caret-down.svg';
import assistantCaretUp from '../assets/assistant-caret-up.svg';
import assistantCheckDark from '../assets/assistant-check-dark.svg';
import assistantFolderDark from '../assets/assistant-folder-dark.svg';
import assistantFolderMuted from '../assets/assistant-folder-muted.svg';
import assistantLayers from '../assets/assistant-layers.svg';
import assistantLogoLarge from '../assets/assistant-logo-large.svg';
import assistantPromptSparkle from '../assets/assistant-prompt-sparkle.svg';
import assistantSendArrow from '../assets/assistant-send-arrow.svg';
import iconDownload from '../assets/icon-download.svg';
import logoUrl from '../assets/logo.svg';
import { StatusNotice } from '../components/StatusNotice';
import { Button } from '../components/ui';
import { useAppDispatch, useAppSelector } from '../hooks';
import {
  kmsApi,
  useAskAiMutation,
  useListLaunchesQuery,
  useListModulesQuery,
  type AskRequest,
  type AskResponse,
  type LaunchResponse,
  type ModuleResponse,
  type SourceResponse,
} from '../redux/api';
import { selectCurrentUser } from '../redux/selectors';
import {
  ALL_LAUNCHES_LABEL,
  MAX_QUESTION_LENGTH,
  PROMPT_SUGGESTIONS,
  noSourcesMessage,
  parseAnswerSegments,
  sourceAnchorId,
  sourcePageLabel,
  type AssistantScopeSnapshot,
} from '../utils/assistant';
import { classNames } from '../utils/classNames';
import { normalizeApiError } from '../utils/errors';
import styles from './AssistantPage.module.scss';

type TurnState = 'searching' | 'answer' | 'noSources' | 'error';

interface AssistantTurn {
  id: number;
  question: string;
  scope: AssistantScopeSnapshot;
  state: TurnState;
  response: AskResponse | null;
  errorMessage: string | null;
}

type OpenScope = 'module' | 'launch' | null;

function sortModules(modules: Record<string, ModuleResponse> | undefined): ModuleResponse[] {
  return Object.values(modules ?? {}).sort((left, right) => left.id - right.id);
}

function sortLaunches(launches: Record<string, LaunchResponse> | undefined): LaunchResponse[] {
  return Object.values(launches ?? {}).sort((left, right) => right.id - left.id);
}

function buildAskRequest(question: string, scope: AssistantScopeSnapshot): AskRequest {
  const request: AskRequest = { module_id: scope.moduleId, question };

  if (scope.launchId !== null) {
    request.launch_id = scope.launchId;
  }

  return request;
}

/** Screen 32–34b: Assistant RAG workspace with module/launch scope and citations. */
export function AssistantPage() {
  const dispatch = useAppDispatch();
  const currentUser = useAppSelector(selectCurrentUser);
  const modulesQuery = useListModulesQuery();
  const modules = useMemo(() => sortModules(modulesQuery.data), [modulesQuery.data]);

  const [selectedModuleId, setSelectedModuleId] = useState<number | null>(null);
  const [selectedLaunchId, setSelectedLaunchId] = useState<number | null>(null);

  const activeModule = useMemo(() => {
    const requested = modules.find((module) => module.id === selectedModuleId);

    return requested ?? modules[0] ?? null;
  }, [modules, selectedModuleId]);

  const launchesQuery = useListLaunchesQuery(
    { moduleId: activeModule?.id ?? 0 },
    { skip: activeModule === null },
  );
  const launches = useMemo(() => sortLaunches(launchesQuery.data), [launchesQuery.data]);

  const activeLaunch = useMemo(
    () =>
      selectedLaunchId === null
        ? null
        : launches.find((launch) => launch.id === selectedLaunchId) ?? null,
    [launches, selectedLaunchId],
  );

  const [openScope, setOpenScope] = useState<OpenScope>(null);
  const [composer, setComposer] = useState('');
  const [lengthError, setLengthError] = useState<string | null>(null);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [pending, setPending] = useState(false);
  const [downloadError, setDownloadError] = useState<{ sourceId: string; message: string } | null>(
    null,
  );
  const [downloadingSourceId, setDownloadingSourceId] = useState<string | null>(null);

  const pendingRef = useRef(false);
  const requestIdRef = useRef(0);
  const nextTurnIdRef = useRef(1);
  const composerWrapRef = useRef<HTMLDivElement>(null);
  const moduleTriggerRef = useRef<HTMLButtonElement>(null);
  const launchTriggerRef = useRef<HTMLButtonElement>(null);
  const modulePopoverRef = useRef<HTMLDivElement>(null);
  const launchPopoverRef = useRef<HTMLDivElement>(null);

  const [askAi] = useAskAiMutation();

  useEffect(
    () => () => {
      requestIdRef.current += 1;
      pendingRef.current = false;
    },
    [],
  );

  useEffect(() => {
    if (openScope === null) {
      return;
    }

    const container =
      openScope === 'module' ? modulePopoverRef.current : launchPopoverRef.current;

    if (container === null) {
      return;
    }

    const selected = container.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    const first = container.querySelector<HTMLElement>('[role="option"]:not(:disabled)');
    const target = selected ?? first;

    target?.focus();
  }, [openScope, modules.length, launches.length]);

  useEffect(() => {
    if (openScope === null) {
      return;
    }

    function handleDocumentKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') {
        return;
      }

      event.preventDefault();
      const trigger = openScope === 'module' ? moduleTriggerRef.current : launchTriggerRef.current;

      setOpenScope(null);
      trigger?.focus();
    }

    function handleDocumentPointerDown(event: MouseEvent) {
      const wrap = composerWrapRef.current;

      if (wrap !== null && event.target instanceof Node && !wrap.contains(event.target)) {
        setOpenScope(null);
      }
    }

    document.addEventListener('keydown', handleDocumentKeyDown);
    document.addEventListener('mousedown', handleDocumentPointerDown);

    return () => {
      document.removeEventListener('keydown', handleDocumentKeyDown);
      document.removeEventListener('mousedown', handleDocumentPointerDown);
    };
  }, [openScope]);

  const currentScope: AssistantScopeSnapshot | null =
    activeModule === null
      ? null
      : {
          moduleId: activeModule.id,
          moduleTitle: activeModule.title,
          launchId: activeLaunch?.id ?? null,
          launchTitle: activeLaunch?.title ?? null,
        };

  const lastTurn = turns[turns.length - 1];
  const placeholder =
    lastTurn?.state === 'answer'
      ? 'Задайте уточняющий вопрос...'
      : lastTurn?.state === 'noSources'
        ? 'Задайте другой вопрос...'
        : 'Спросите что-нибудь по содержимому модулей...';
  const hasConversation = turns.length > 0;
  const modulesError = modulesQuery.error ? normalizeApiError(modulesQuery.error) : null;
  const launchesError = launchesQuery.error ? normalizeApiError(launchesQuery.error) : null;
  const trimmedComposer = composer.trim();
  const canSend =
    trimmedComposer.length > 0 &&
    trimmedComposer.length <= MAX_QUESTION_LENGTH &&
    lengthError === null &&
    activeModule !== null &&
    !pending;
  const moduleTriggerLabel =
    modulesQuery.isLoading && modules.length === 0
      ? 'Загрузка…'
      : activeModule?.title ?? 'Модуль не выбран';
  const launchTriggerLabel = activeLaunch?.title ?? ALL_LAUNCHES_LABEL;

  async function sendQuestion(
    rawQuestion: string,
    options: { turnId?: number; scope?: AssistantScopeSnapshot } = {},
  ) {
    const question = rawQuestion.trim();

    if (question.length === 0) {
      return;
    }

    if (question.length > MAX_QUESTION_LENGTH) {
      setLengthError('Вопрос не должен превышать 2000 символов');

      return;
    }

    if (pendingRef.current) {
      return;
    }

    const scope = options.scope ?? currentScope;

    if (scope === null) {
      return;
    }

    const requestId = ++requestIdRef.current;

    pendingRef.current = true;
    setPending(true);
    setLengthError(null);

    let turnId: number;

    if (options.turnId !== undefined) {
      turnId = options.turnId;

      if (composer === question) {
        setComposer('');
      }

      setTurns((previous) =>
        previous.map((turn) =>
          turn.id === turnId
            ? { ...turn, state: 'searching', response: null, errorMessage: null }
            : turn,
        ),
      );
    } else {
      turnId = nextTurnIdRef.current;
      nextTurnIdRef.current += 1;

      setTurns((previous) => [
        ...previous,
        {
          id: turnId,
          question,
          scope,
          state: 'searching',
          response: null,
          errorMessage: null,
        },
      ]);
      setComposer('');
    }

    try {
      const response = await askAi({
        askRequest: buildAskRequest(question, scope),
      }).unwrap();

      if (requestIdRef.current !== requestId) {
        return;
      }

      const state: TurnState = response.status === 'no_sources' ? 'noSources' : 'answer';

      setTurns((previous) =>
        previous.map((turn) =>
          turn.id === turnId ? { ...turn, state, response, errorMessage: null } : turn,
        ),
      );
    } catch (raw) {
      if (requestIdRef.current !== requestId) {
        return;
      }

      const message = normalizeApiError(raw).message;

      setTurns((previous) =>
        previous.map((turn) =>
          turn.id === turnId
            ? { ...turn, state: 'error', response: null, errorMessage: message }
            : turn,
        ),
      );
      setComposer((previous) => (previous.trim() === '' ? question : previous));
    } finally {
      if (requestIdRef.current === requestId) {
        pendingRef.current = false;
        setPending(false);
      }
    }
  }

  function startNewDialog() {
    requestIdRef.current += 1;
    pendingRef.current = false;
    setPending(false);
    setTurns([]);
    setComposer('');
    setLengthError(null);
    setOpenScope(null);
    setDownloadError(null);
    setDownloadingSourceId(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendQuestion(composer);
  }

  function handleComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendQuestion(composer);
    }
  }

  function handleComposerChange(value: string) {
    if (value.length > MAX_QUESTION_LENGTH) {
      setComposer(value.slice(0, MAX_QUESTION_LENGTH));
      setLengthError('Вопрос не должен превышать 2000 символов');

      return;
    }

    setComposer(value);

    if (lengthError !== null) {
      setLengthError(null);
    }
  }

  function selectModule(moduleId: number) {
    setSelectedModuleId(moduleId);
    setSelectedLaunchId(null);
    setOpenScope(null);
    moduleTriggerRef.current?.focus();
  }

  function selectLaunch(launchId: number | null) {
    setSelectedLaunchId(launchId);
    setOpenScope(null);
    launchTriggerRef.current?.focus();
  }

  function toggleScope(nextScope: Exclude<OpenScope, null>) {
    setOpenScope((previous) => (previous === nextScope ? null : nextScope));
  }

  function handlePopoverKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') {
      return;
    }

    const options = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]:not(:disabled)'),
    );

    if (options.length === 0) {
      return;
    }

    event.preventDefault();

    const activeElement = document.activeElement;
    const currentIndex = options.findIndex((option) => option === activeElement);
    let nextIndex = 0;

    if (event.key === 'ArrowDown') {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % options.length;
    } else if (event.key === 'ArrowUp') {
      nextIndex = currentIndex <= 0 ? options.length - 1 : currentIndex - 1;
    } else if (event.key === 'End') {
      nextIndex = options.length - 1;
    }

    options[nextIndex]?.focus();
  }

  async function handleDownload(source: SourceResponse) {
    setDownloadError(null);
    setDownloadingSourceId(source.source_id);

    try {
      const result = await dispatch(
        kmsApi.endpoints.downloadMaterial.initiate(
          { materialId: source.material_id },
          { subscribe: false, forceRefetch: true },
        ),
      ).unwrap();

      if (!result || typeof result.url !== 'string' || result.url.trim() === '') {
        setDownloadError({
          sourceId: source.source_id,
          message: 'Не удалось получить ссылку на скачивание',
        });

        return;
      }

      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (raw) {
      setDownloadError({
        sourceId: source.source_id,
        message: normalizeApiError(raw).message,
      });
    } finally {
      setDownloadingSourceId(null);
    }
  }

  function focusSource(sourceId: string) {
    const card = document.getElementById(sourceAnchorId(sourceId));

    if (card === null) {
      return;
    }

    if (typeof card.scrollIntoView === 'function') {
      card.scrollIntoView({ block: 'center' });
    }

    card.focus({ preventScroll: true });
  }

  function handleCitationClick(event: ReactMouseEvent<HTMLAnchorElement>, sourceId: string) {
    event.preventDefault();
    focusSource(sourceId);
  }

  function renderAnswerText(answer: string, sources: SourceResponse[]) {
    const knownSourceIds = new Set(sources.map((source) => source.source_id));

    return parseAnswerSegments(answer, knownSourceIds).map((segment, index) => {
      if (segment.type === 'text') {
        return <Fragment key={`text-${String(index)}`}>{segment.text}</Fragment>;
      }

      return (
        <a
          key={`citation-${String(index)}-${segment.sourceId}`}
          className={styles.sourceRefLink}
          href={`#${sourceAnchorId(segment.sourceId)}`}
          onClick={(event) => handleCitationClick(event, segment.sourceId)}
        >
          {`[${segment.sourceId}]`}
        </a>
      );
    });
  }

  function renderSourceCard(source: SourceResponse) {
    const anchorId = sourceAnchorId(source.source_id);

    return (
      <article
        key={source.source_id}
        id={anchorId}
        tabIndex={-1}
        className={styles.sourceCard}
        data-testid={`source-card-${source.source_id}`}
      >
        <div className={styles.sourceCardTop}>
          <span className={styles.badgeSource}>{source.source_id}</span>
          <button
            type="button"
            className={styles.iconBtnBordered}
            aria-label={`Скачать источник ${source.source_id}`}
            disabled={downloadingSourceId === source.source_id}
            onClick={() => {
              void handleDownload(source);
            }}
          >
            <img src={iconDownload} alt="" aria-hidden="true" />
          </button>
        </div>
        <div>
          <h3 className={styles.sourceCardTitle}>{source.title}</h3>
          <div className={styles.sourceCardPage}>{sourcePageLabel(source)}</div>
          {downloadError?.sourceId === source.source_id ? (
            <p className={styles.sourceError} role="alert">
              {downloadError.message}
            </p>
          ) : null}
        </div>
      </article>
    );
  }

  return (
    <div className={styles.assistantShell} data-testid="assistant-page">
      {hasConversation ? (
        <div className={styles.assistantTopBar} data-testid="assistant-top-bar">
          <Button
            variant="primary"
            icon="add"
            data-testid="assistant-new-dialog"
            onClick={startNewDialog}
          >
            Новый диалог
          </Button>
        </div>
      ) : null}

      <div className={styles.assistantCenter}>
        {modulesError ? (
          <StatusNotice
            tone="error"
            title="Не удалось загрузить модули"
            onRetry={() => {
              void modulesQuery.refetch();
            }}
          >
            {modulesError.message}
          </StatusNotice>
        ) : null}

        {!hasConversation ? (
          <div className={styles.assistantWelcomeBox} data-testid="assistant-welcome">
            <img
              className={styles.assistantWelcomeLogo}
              src={assistantLogoLarge}
              alt="Модуль"
            />
            <h1 className={styles.assistantWelcomeTitle}>
              Чем могу помочь, {currentUser?.username ?? 'Гость'}?
            </h1>
            <div className={styles.assistantPrompts}>
              {PROMPT_SUGGESTIONS.map((prompt, index) => (
                <a
                  key={prompt}
                  className={styles.assistantPromptLink}
                  href={`#assistant-prompt-${String(index + 1)}`}
                  data-testid={`assistant-prompt-${String(index + 1)}`}
                  onClick={(event) => {
                    event.preventDefault();
                    void sendQuestion(prompt);
                  }}
                >
                  <img src={assistantPromptSparkle} alt="" aria-hidden="true" />
                  <span>{prompt}</span>
                </a>
              ))}
            </div>
          </div>
        ) : (
          <div className={styles.assistantMessages} data-testid="assistant-messages">
            {turns.map((turn) => (
              <Fragment key={turn.id}>
                <div className={styles.userBubbleRow}>
                  <div
                    className={styles.userBubble}
                    data-testid={`assistant-user-bubble-${String(turn.id)}`}
                  >
                    {turn.question}
                  </div>
                </div>
                <div
                  className={styles.assistantReply}
                  data-testid={`assistant-reply-${String(turn.id)}`}
                >
                  <div className={styles.assistantReplyHeader}>
                    <img src={logoUrl} alt="" aria-hidden="true" />
                    <span>Ассистент</span>
                  </div>
                  {turn.state === 'searching' ? (
                    <p className={styles.assistantSearchingText} role="status">
                      Ищу по материалам...
                    </p>
                  ) : null}
                  {turn.state === 'answer' && turn.response !== null ? (
                    <>
                      <p className={styles.assistantAnswerText}>
                        {renderAnswerText(turn.response.answer, turn.response.sources)}
                      </p>
                      {turn.response.sources.length > 0 ? (
                        <div className={styles.sourceCardsGrid} data-testid="assistant-source-grid">
                          {turn.response.sources.map(renderSourceCard)}
                        </div>
                      ) : null}
                    </>
                  ) : null}
                  {turn.state === 'noSources' ? (
                    <p className={styles.assistantAnswerText}>
                      {noSourcesMessage(turn.scope.moduleTitle, turn.scope.launchTitle)}
                    </p>
                  ) : null}
                  {turn.state === 'error' ? (
                    <StatusNotice
                      tone="error"
                      title="Не удалось получить ответ"
                      onRetry={() => {
                        void sendQuestion(turn.question, {
                          turnId: turn.id,
                          scope: turn.scope,
                        });
                      }}
                    >
                      {turn.errorMessage ?? 'Попробуйте повторить запрос.'}
                    </StatusNotice>
                  ) : null}
                </div>
              </Fragment>
            ))}
          </div>
        )}
      </div>

      <div className={styles.assistantComposerWrap} ref={composerWrapRef}>
        {openScope === 'module' ? (
          <div
            id="assistant-module-popover"
            ref={modulePopoverRef}
            className={classNames(styles.scopePopover, styles.scopePopoverModule)}
            role="listbox"
            aria-label="Модуль"
            data-testid="assistant-module-popover"
            onKeyDown={handlePopoverKeyDown}
          >
            <div className={styles.scopePopoverTitle}>Модуль</div>
            {modulesQuery.isLoading && modules.length === 0 ? (
              <div className={styles.popoverMessage} role="status">
                Загрузка модулей…
              </div>
            ) : null}
            {modulesError ? (
              <div className={styles.popoverError} role="alert">
                <span>{modulesError.message}</span>
                <button
                  type="button"
                  className={styles.popoverRetry}
                  onClick={() => {
                    void modulesQuery.refetch();
                  }}
                >
                  Повторить
                </button>
              </div>
            ) : null}
            {!modulesQuery.isLoading && !modulesError && modules.length === 0 ? (
              <div className={styles.popoverMessage}>Модулей пока нет</div>
            ) : null}
            {modules.map((module) => {
              const selected = module.id === activeModule?.id;

              return (
                <button
                  key={module.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-testid={`assistant-module-option-${String(module.id)}`}
                  className={classNames(
                    styles.scopeOption,
                    selected ? styles.scopeOptionSelected : undefined,
                  )}
                  onClick={() => selectModule(module.id)}
                >
                  <span>{module.title}</span>
                  {selected ? <img src={assistantCheckDark} alt="" aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        ) : null}

        {openScope === 'launch' ? (
          <div
            id="assistant-launch-popover"
            ref={launchPopoverRef}
            className={styles.scopePopover}
            role="listbox"
            aria-label="Область поиска"
            data-testid="assistant-launch-popover"
            onKeyDown={handlePopoverKeyDown}
          >
            <div className={styles.scopePopoverTitle}>Область поиска</div>
            <button
              type="button"
              role="option"
              aria-selected={activeLaunch === null}
              data-testid="assistant-launch-option-all"
              className={classNames(
                styles.scopeOption,
                activeLaunch === null ? styles.scopeOptionSelected : undefined,
              )}
              onClick={() => selectLaunch(null)}
            >
              <span>{ALL_LAUNCHES_LABEL}</span>
              {activeLaunch === null ? (
                <img src={assistantCheckDark} alt="" aria-hidden="true" />
              ) : null}
            </button>
            <div className={styles.dropdownMenuDivider} role="separator" />
            {launchesQuery.isLoading ? (
              <div className={styles.popoverMessage} role="status">
                Загрузка запусков…
              </div>
            ) : null}
            {launchesError ? (
              <div className={styles.popoverError} role="alert">
                <span>{launchesError.message}</span>
                <button
                  type="button"
                  className={styles.popoverRetry}
                  onClick={() => {
                    void launchesQuery.refetch();
                  }}
                >
                  Повторить
                </button>
              </div>
            ) : null}
            {!launchesQuery.isLoading && !launchesError && launches.length === 0 ? (
              <div className={styles.popoverMessage}>У модуля пока нет запусков</div>
            ) : null}
            {launches.map((launch) => {
              const selected = activeLaunch?.id === launch.id;

              return (
                <button
                  key={launch.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-testid={`assistant-launch-option-${String(launch.id)}`}
                  className={classNames(
                    styles.scopeOption,
                    selected ? styles.scopeOptionSelected : undefined,
                  )}
                  onClick={() => selectLaunch(launch.id)}
                >
                  <span>{launch.title}</span>
                  {selected ? <img src={assistantCheckDark} alt="" aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        ) : null}

        <form className={styles.assistantComposer} data-testid="assistant-composer" onSubmit={handleSubmit}>
          <div className={styles.composerScopeRow}>
            <button
              type="button"
              ref={moduleTriggerRef}
              data-testid="assistant-module-trigger"
              className={classNames(
                styles.scopeTrigger,
                openScope === 'module' ? styles.scopeTriggerOpen : undefined,
              )}
              aria-haspopup="listbox"
              aria-expanded={openScope === 'module'}
              aria-controls="assistant-module-popover"
              onClick={() => toggleScope('module')}
            >
              <img
                src={openScope === 'module' ? assistantFolderDark : assistantFolderMuted}
                alt=""
                aria-hidden="true"
              />
              <span className={styles.scopeTriggerLabel}>{moduleTriggerLabel}</span>
              <img
                src={openScope === 'module' ? assistantCaretDown : assistantCaretUp}
                alt=""
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              ref={launchTriggerRef}
              data-testid="assistant-launch-trigger"
              className={classNames(
                styles.scopeTrigger,
                openScope === 'launch' ? styles.scopeTriggerOpen : undefined,
              )}
              aria-haspopup="listbox"
              aria-expanded={openScope === 'launch'}
              aria-controls="assistant-launch-popover"
              disabled={activeModule === null}
              onClick={() => toggleScope('launch')}
            >
              <img src={assistantLayers} alt="" aria-hidden="true" />
              <span className={styles.scopeTriggerLabel}>{launchTriggerLabel}</span>
              <img
                src={openScope === 'launch' ? assistantCaretDown : assistantCaretUp}
                alt=""
                aria-hidden="true"
              />
            </button>
          </div>
          <div className={styles.composerInputCard}>
            <textarea
              rows={2}
              aria-label="Вопрос ассистенту"
              data-testid="assistant-question"
              placeholder={placeholder}
              maxLength={MAX_QUESTION_LENGTH}
              value={composer}
              aria-invalid={lengthError !== null}
              aria-describedby={lengthError !== null ? 'assistant-question-error' : undefined}
              onChange={(event) => handleComposerChange(event.target.value)}
              onKeyDown={handleComposerKeyDown}
            />
            {lengthError !== null ? (
              <p id="assistant-question-error" className={styles.composerError} role="alert">
                {lengthError}
              </p>
            ) : null}
            <div className={styles.composerSendRow}>
              <button
                type="submit"
                className={styles.composerSendBtn}
                aria-label="Отправить"
                data-testid="assistant-send"
                disabled={!canSend}
              >
                <img src={assistantSendArrow} alt="" aria-hidden="true" />
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
