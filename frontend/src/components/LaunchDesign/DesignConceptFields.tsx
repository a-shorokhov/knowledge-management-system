import { useId } from 'react';

import type { EducationalConcept } from '../../redux/api/kmsApi.generated';
import { classNames } from '../../utils/classNames';
import { DesignTextAreaField, DesignTextField } from './DesignFields';
import plusIcon from '../../assets/design-plus-dark.svg';
import trashIcon from '../../assets/design-trash-dark.svg';
import type { DesignFieldErrors } from './designData';
import styles from './LaunchDesign.module.scss';

interface DesignConceptFieldsProps {
  value: EducationalConcept;
  onChange: (next: EducationalConcept) => void;
  errors?: DesignFieldErrors;
  variant?: 'create' | 'form';
}

function stringChange(current: EducationalConcept, key: 'relevance' | 'goal' | 'prerequisites' | 'success_criteria', raw: string): EducationalConcept {
  const next = { ...current };

  if (raw === '') {
    delete next[key];
  } else {
    next[key] = raw;
  }

  return next;
}

export function DesignConceptFields({
  value,
  onChange,
  errors,
  variant = 'form',
}: DesignConceptFieldsProps) {
  const outcomesLabelId = useId();
  const outcomes =
    value.learning_outcomes && value.learning_outcomes.length > 0
      ? value.learning_outcomes
      : [''];

  function setOutcome(index: number, nextValue: string) {
    const next = [...outcomes];
    next[index] = nextValue;
    onChange({ ...value, learning_outcomes: next });
  }

  function addOutcome() {
    onChange({ ...value, learning_outcomes: [...outcomes, ''] });
  }

  function removeOutcome(index: number) {
    const next = outcomes.filter((_, candidate) => candidate !== index);
    const copy = { ...value };

    if (next.length > 0) {
      copy.learning_outcomes = next;
    } else {
      delete copy.learning_outcomes;
    }

    onChange(copy);
  }

  if (variant === 'create') {
    return (
      <div className={styles.editFormStack}>
        <div className={styles.twoColRow}>
          <DesignTextAreaField
            label="Актуальность"
            name="relevance"
            rows={3}
            value={value.relevance ?? ''}
            onChange={(event) =>
              onChange(stringChange(value, 'relevance', event.target.value))
            }
          />
          <DesignTextAreaField
            label="Образовательная цель"
            name="goal"
            rows={3}
            value={value.goal ?? ''}
            onChange={(event) => onChange(stringChange(value, 'goal', event.target.value))}
          />
        </div>
        <div className={styles.twoColRow}>
          <DesignTextField
            label="Пререквизиты"
            name="prerequisites"
            value={value.prerequisites ?? ''}
            onChange={(event) =>
              onChange(stringChange(value, 'prerequisites', event.target.value))
            }
          />
          <DesignTextField
            label="Критерии освоения"
            name="success_criteria"
            value={value.success_criteria ?? ''}
            onChange={(event) =>
              onChange(stringChange(value, 'success_criteria', event.target.value))
            }
          />
        </div>
      </div>
    );
  }

  return (
    <>
      <section className={classNames(styles.panelCard, styles.panelCardEditing)}>
        <div className={styles.editFormStack}>
          <DesignTextAreaField
            label="Актуальность модуля"
            name="relevance"
            rows={3}
            value={value.relevance ?? ''}
            onChange={(event) =>
              onChange(stringChange(value, 'relevance', event.target.value))
            }
          />
          <DesignTextAreaField
            label="Образовательная цель"
            name="goal"
            rows={3}
            value={value.goal ?? ''}
            onChange={(event) => onChange(stringChange(value, 'goal', event.target.value))}
          />
          <DesignTextField
            label="Требования к подготовке"
            name="prerequisites"
            value={value.prerequisites ?? ''}
            onChange={(event) =>
              onChange(stringChange(value, 'prerequisites', event.target.value))
            }
          />
        </div>
      </section>

      <section className={classNames(styles.panelCard, styles.panelCardEditing)}>
        <div className={styles.editFormStack}>
          <div className={styles.field}>
            <span id={outcomesLabelId} className={styles.fieldLabel}>
              Результаты обучения
            </span>
            <div className={styles.outcomeList}>
              {outcomes.map((outcome, index) => (
                <div key={index} className={styles.outcomeRow}>
                  <div className={classNames(styles.inputBox, styles.outcomeInputBox)}>
                    <input
                      className={styles.input}
                      type="text"
                      aria-label={`Результат обучения ${String(index + 1)}`}
                      aria-invalid={
                        errors?.learning_outcomes && index === 0 ? true : undefined
                      }
                      name={`learning_outcome_${String(index)}`}
                      value={outcome}
                      onChange={(event) => setOutcome(index, event.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className={styles.iconBtnBordered}
                    aria-label="Удалить пункт"
                    onClick={() => removeOutcome(index)}
                  >
                    <img src={trashIcon} alt="" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className={classNames(
                styles.btn,
                styles.btnSecondary,
                styles.btnSm,
                styles.addOutcomeButton,
              )}
              onClick={addOutcome}
            >
              <img src={plusIcon} alt="" aria-hidden="true" className={styles.btnIcon} />
              <span>Добавить результат</span>
            </button>
            {errors?.learning_outcomes ? (
              <p className={styles.fieldError} role="alert">
                {errors.learning_outcomes}
              </p>
            ) : null}
          </div>
          <div className={classNames(styles.panelDivider, styles.panelDividerCompact)} />
          <DesignTextAreaField
            label="Критерии успешного освоения"
            name="success_criteria"
            rows={3}
            value={value.success_criteria ?? ''}
            onChange={(event) =>
              onChange(stringChange(value, 'success_criteria', event.target.value))
            }
          />
        </div>
      </section>
    </>
  );
}
