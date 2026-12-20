import type {
  DesignPassport,
  DesignProject,
  EducationalConcept,
} from '../../redux/api/kmsApi.generated';
import { normalizeStages } from './designData';
import styles from './LaunchDesign.module.scss';

const FALLBACK = '—';

function text(value: string | number | null | undefined): string {
  if (value === undefined || value === null || String(value).trim() === '') {
    return FALLBACK;
  }

  return String(value);
}

const MODULE_TYPE_LABELS: Record<NonNullable<DesignPassport['module_type']>, string> = {
  project: 'Проектный',
  non_project: 'Непроектный',
  mixed: 'Смешанный',
};

const DELIVERY_FORMAT_LABELS: Record<NonNullable<DesignPassport['delivery_format']>, string> = {
  offline: 'Очный',
  online: 'Онлайн',
  mixed: 'Смешанный',
};

const WORK_FORMAT_LABELS: Record<NonNullable<DesignProject['work_format']>, string> = {
  team: 'Командная',
  individual: 'Индивидуальная',
  mixed: 'Смешанная',
};

function InfoBlock({ label, children }: { label: string; children: string }) {
  return (
    <div>
      <div className={styles.infoFieldLabel}>{label}</div>
      <p className={styles.infoFieldValue}>{children}</p>
    </div>
  );
}

export function DesignPassportRead({ value }: { value: DesignPassport }) {
  const moduleType = value.module_type ? MODULE_TYPE_LABELS[value.module_type] : FALLBACK;
  const deliveryFormat = value.delivery_format
    ? DELIVERY_FORMAT_LABELS[value.delivery_format]
    : FALLBACK;
  const weeks =
    value.duration_weeks === undefined ? FALLBACK : `${String(value.duration_weeks)} недель`;
  const hours =
    value.duration_academic_hours === undefined
      ? FALLBACK
      : `${String(value.duration_academic_hours)} ак. часов`;
  const capacity =
    value.planned_capacity === undefined
      ? FALLBACK
      : `${String(value.planned_capacity)} студентов`;

  return (
    <section className={styles.panelCard}>
      <div className={styles.passportGrid}>
        <InfoBlock label="Категория">{text(value.category)}</InfoBlock>
        <InfoBlock label="Тип модуля">{moduleType}</InfoBlock>
        <InfoBlock label="Формат проведения">{deliveryFormat}</InfoBlock>
        <InfoBlock label="Продолжительность">{weeks}</InfoBlock>
        <InfoBlock label="Объём">{hours}</InfoBlock>
        <InfoBlock label="Плановая вместимость">{capacity}</InfoBlock>
        <InfoBlock label="Язык обучения">{text(value.language)}</InfoBlock>
        <div className={styles.passportSpan2}>
          <div className={styles.infoFieldLabel}>Целевая аудитория</div>
          <p className={styles.infoFieldValue}>{text(value.target_audience)}</p>
        </div>
      </div>
    </section>
  );
}

export function DesignConceptRead({ value }: { value: EducationalConcept }) {
  const outcomes = value.learning_outcomes ?? [];

  return (
    <div className={styles.twoPanelGrid}>
      <section className={styles.panelCard}>
        <div className={styles.infoStack}>
          <InfoBlock label="Актуальность модуля">{text(value.relevance)}</InfoBlock>
          <InfoBlock label="Образовательная цель">{text(value.goal)}</InfoBlock>
          <InfoBlock label="Требования к подготовке">{text(value.prerequisites)}</InfoBlock>
        </div>
      </section>
      <section className={styles.panelCard}>
        <div>
          <div className={styles.infoFieldLabel}>Результаты обучения</div>
          <ol className={styles.numberedList}>
            {outcomes.length > 0 ? (
              outcomes.map((outcome, index) => (
                <li key={index}>
                  {index + 1}. {outcome}
                </li>
              ))
            ) : (
              <li>{FALLBACK}</li>
            )}
          </ol>
        </div>
        <div className={styles.panelDivider} />
        <div>
          <div className={styles.infoFieldLabel}>Критерии успешного освоения</div>
          <p className={styles.infoFieldValue}>{text(value.success_criteria)}</p>
        </div>
      </section>
    </div>
  );
}

export function DesignProjectRead({ value }: { value: DesignProject }) {
  const stages = normalizeStages(value.stages);
  const workFormat = value.work_format ? WORK_FORMAT_LABELS[value.work_format] : FALLBACK;

  return (
    <div className={styles.projectGrid}>
      <section className={styles.panelCard}>
        <div className={styles.infoStack}>
          <InfoBlock label="Проектная задача">{text(value.task)}</InfoBlock>
          <InfoBlock label="Контекст выполнения">{text(value.context)}</InfoBlock>
          <div className={styles.twoColRow}>
            <InfoBlock label="Партнёр">{text(value.partner)}</InfoBlock>
            <InfoBlock label="Формат работы">{workFormat}</InfoBlock>
          </div>
          <InfoBlock label="Ожидаемый продукт">{text(value.expected_output)}</InfoBlock>
        </div>
      </section>
      <section className={styles.panelCard}>
        <div className={styles.panelHeader}>
          <h2 className={styles.panelTitle}>Этапы проекта</h2>
        </div>
        <div className={styles.stageList}>
          {stages.map((stage, index) => (
            <article key={index} className={styles.stageCard}>
              <div className={styles.stageCardTop}>
                <span className={styles.stageBadge}>Этап {index + 1}</span>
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
      </section>
    </div>
  );
}
