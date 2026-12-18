import type { EducationalConcept } from '../../redux/api/kmsApi.generated';
import { Button, TextAreaField, TextField } from '../ui';
import type { DesignFieldErrors } from './designData';

interface DesignConceptFieldsProps {
  value: EducationalConcept;
  onChange: (next: EducationalConcept) => void;
  errors?: DesignFieldErrors;
}

export function DesignConceptFields({ value, onChange, errors }: DesignConceptFieldsProps) {
  const outcomes = value.learning_outcomes && value.learning_outcomes.length > 0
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

  return (
    <div>
      <TextAreaField
        label="Актуальность"
        name="relevance"
        value={value.relevance ?? ''}
        onChange={(event) => {
          const next = { ...value };

          if (event.target.value === '') delete next.relevance;
          else next.relevance = event.target.value;
          onChange(next);
        }}
      />
      <TextAreaField
        label="Цель обучения"
        name="goal"
        value={value.goal ?? ''}
        onChange={(event) => {
          const next = { ...value };

          if (event.target.value === '') delete next.goal;
          else next.goal = event.target.value;
          onChange(next);
        }}
      />
      <div>
        <p>Результаты обучения</p>
        {outcomes.map((outcome, index) => (
          <div key={index}>
            <TextField
              label={`Результат обучения ${String(index + 1)}`}
              name={`learning_outcome_${String(index)}`}
              value={outcome}
              onChange={(event) => setOutcome(index, event.target.value)}
              error={errors?.learning_outcomes && index === 0 ? errors.learning_outcomes : undefined}
            />
            {outcomes.length > 1 ? (
              <Button variant="ghost" onClick={() => removeOutcome(index)}>
                Удалить результат
              </Button>
            ) : null}
          </div>
        ))}
        <Button variant="secondary" onClick={addOutcome}>
          Добавить результат обучения
        </Button>
      </div>
      <TextAreaField
        label="Пререквизиты"
        name="prerequisites"
        value={value.prerequisites ?? ''}
        onChange={(event) => {
          const next = { ...value };

          if (event.target.value === '') delete next.prerequisites;
          else next.prerequisites = event.target.value;
          onChange(next);
        }}
      />
      <TextAreaField
        label="Критерии освоения"
        name="success_criteria"
        value={value.success_criteria ?? ''}
        onChange={(event) => {
          const next = { ...value };

          if (event.target.value === '') delete next.success_criteria;
          else next.success_criteria = event.target.value;
          onChange(next);
        }}
      />
    </div>
  );
}
