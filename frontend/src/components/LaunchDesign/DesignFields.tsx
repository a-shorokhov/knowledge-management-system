import {
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

import calendarIcon from '../../assets/icon-calendar.svg';
import { classNames } from '../../utils/classNames';
import { parseDateOnly } from '../../utils/date';
import styles from './LaunchDesign.module.scss';

export interface DesignSelectOption {
  value: string;
  label: string;
}

interface FieldChromeProps {
  label: string;
  error?: string;
  hint?: string;
  className?: string;
}

function describedBy(
  error: string | undefined,
  hint: string | undefined,
  errorId: string,
  hintId: string,
): string | undefined {
  return [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
}

function FieldMessages({
  error,
  hint,
  errorId,
  hintId,
}: {
  error?: string;
  hint?: string;
  errorId: string;
  hintId: string;
}) {
  return (
    <>
      {hint ? (
        <p id={hintId} className={styles.fieldHint}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className={styles.fieldError} role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

export interface DesignTextFieldProps
  extends FieldChromeProps,
    Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'> {
  trailingIcon?: string;
}

export function DesignTextField({
  label,
  error,
  hint,
  className,
  trailingIcon,
  ...rest
}: DesignTextFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  return (
    <div className={classNames(styles.field, className)}>
      <label className={styles.fieldLabel} htmlFor={id}>
        {label}
      </label>
      <div className={classNames(styles.inputBox, rest.disabled ? styles.inputBoxDisabled : undefined)}>
        <input
          id={id}
          className={styles.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(error, hint, errorId, hintId)}
          {...rest}
        />
        {trailingIcon ? (
          <img src={trailingIcon} alt="" aria-hidden="true" className={styles.inputIcon} />
        ) : null}
      </div>
      <FieldMessages error={error} hint={hint} errorId={errorId} hintId={hintId} />
    </div>
  );
}

export interface DesignDateFieldProps extends FieldChromeProps {
  name?: string;
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
}

const MONTH_NAMES = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
] as const;

const WEEKDAY_LABELS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function todayParts(): { year: number; month: number } {
  const now = new Date();

  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

/** Converts the contract ISO value to the displayed DD-MM-YYYY format. */
function toDateDisplay(value: string): string {
  const parts = parseDateOnly(value);

  if (!parts) {
    return value;
  }

  return `${pad2(parts.day)}-${pad2(parts.month)}-${String(parts.year)}`;
}

/** Accepts DD-MM-YYYY (and legacy DD.MM.YYYY / YYYY-MM-DD) and returns ISO. */
function parseDateInput(raw: string): string | null {
  const value = raw.trim();
  const display = /^(\d{2})[-.](\d{2})[-.](\d{4})$/.exec(value);

  if (display) {
    const iso = `${display[3] ?? ''}-${display[2] ?? ''}-${display[1] ?? ''}`;

    return parseDateOnly(iso) ? iso : null;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && parseDateOnly(value)) {
    return value;
  }

  return null;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function calendarDays(year: number, month: number): Array<number | null> {
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const leadingBlanks = (firstWeekday + 6) % 7;
  const total = daysInMonth(year, month);
  const cells: Array<number | null> = Array.from({ length: leadingBlanks }, () => null);

  for (let day = 1; day <= total; day += 1) {
    cells.push(day);
  }

  while (cells.length % 7 !== 0) {
    cells.push(null);
  }

  return cells;
}

/**
 * Date field displaying DD-MM-YYYY and keeping the contract value in ISO
 * YYYY-MM-DD. Typing edits the text directly; the calendar popover opens only
 * from the explicit calendar button.
 */
export function DesignDateField({
  label,
  error,
  hint,
  className,
  name,
  value,
  onValueChange,
  disabled = false,
  required = false,
}: DesignDateFieldProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const pickerId = `${id}-picker`;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState(() => toDateDisplay(value));
  const [previousValue, setPreviousValue] = useState(value);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => parseDateOnly(value) ?? { year: 0, month: 0 });

  if (value !== previousValue) {
    setPreviousValue(value);

    const synchronized = value === ''
      ? ''
      : parseDateInput(text) === value
        ? text
        : toDateDisplay(value);

    if (synchronized !== text) {
      setText(synchronized);
    }
  }

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) {
        return;
      }

      setOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    }

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  function toggleCalendar() {
    if (open) {
      setOpen(false);
      return;
    }

    const parts = parseDateOnly(value) ?? parseDateOnly(parseDateInput(text) ?? '');
    setView(parts ? { year: parts.year, month: parts.month } : todayParts());
    setOpen(true);
  }

  function handleTextChange(raw: string) {
    if (raw.trim() === '') {
      setText(raw);
      onValueChange('');

      return;
    }

    const iso = parseDateInput(raw);

    if (iso !== null) {
      setText(toDateDisplay(iso));
      onValueChange(iso);

      return;
    }

    setText(raw);
    onValueChange(raw);
  }

  function handleBlur() {
    if (text.trim() === '') {
      setText('');
      onValueChange('');

      return;
    }

    const iso = parseDateInput(text);

    if (iso !== null) {
      setText(toDateDisplay(iso));
      onValueChange(iso);
    }
  }

  function stepMonth(delta: number) {
    setView((previous) => {
      let month = previous.month + delta;
      let year = previous.year;

      if (month < 1) {
        month = 12;
        year -= 1;
      } else if (month > 12) {
        month = 1;
        year += 1;
      }

      if (year < 1000 || year > 9999) {
        return previous;
      }

      return { year, month };
    });
  }

  function stepYear(delta: number) {
    setView((previous) => {
      const year = previous.year + delta;

      return year < 1000 || year > 9999 ? previous : { ...previous, year };
    });
  }

  function selectDay(day: number) {
    const iso = `${String(view.year)}-${pad2(view.month)}-${pad2(day)}`;

    setText(toDateDisplay(iso));
    onValueChange(iso);
    setOpen(false);
    buttonRef.current?.focus();
  }

  function clearDate() {
    setText('');
    onValueChange('');
    setOpen(false);
    buttonRef.current?.focus();
  }

  const selected = parseDateOnly(parseDateInput(text) ?? value);
  const calendarYear = view.year >= 1000 && view.year <= 9999 ? view.year : todayParts().year;
  const calendarMonth = view.month >= 1 && view.month <= 12 ? view.month : todayParts().month;
  const cells = calendarDays(calendarYear, calendarMonth);

  return (
    <div ref={rootRef} className={classNames(styles.field, className)}>
      <label id={labelId} className={styles.fieldLabel} htmlFor={id}>
        {label}
      </label>
      <div className={classNames(styles.inputBox, disabled ? styles.inputBoxDisabled : undefined)}>
        <input
          id={id}
          name={name}
          type="text"
          className={styles.input}
          value={text}
          onChange={(event) => handleTextChange(event.target.value)}
          onBlur={handleBlur}
          placeholder="ДД-ММ-ГГГГ"
          inputMode="numeric"
          maxLength={10}
          disabled={disabled}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(error, hint, errorId, hintId)}
        />
        <button
          ref={buttonRef}
          type="button"
          className={styles.inputIconButton}
          aria-label="Открыть календарь"
          aria-describedby={labelId}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? pickerId : undefined}
          disabled={disabled}
          onClick={toggleCalendar}
        >
          <img src={calendarIcon} alt="" aria-hidden="true" className={styles.inputIcon} />
        </button>
        {open ? (
          <div
            id={pickerId}
            className={styles.datePicker}
            role="dialog"
            aria-label={`Календарь: ${label}`}
          >
            <div className={styles.datePickerHeader}>
              <button
                type="button"
                className={styles.datePickerNav}
                aria-label="Предыдущий год"
                onClick={() => stepYear(-1)}
              >
                «
              </button>
              <button
                type="button"
                className={styles.datePickerNav}
                aria-label="Предыдущий месяц"
                onClick={() => stepMonth(-1)}
              >
                ‹
              </button>
              <div className={styles.datePickerTitle}>
                {MONTH_NAMES[calendarMonth - 1]} {String(calendarYear)}
              </div>
              <button
                type="button"
                className={styles.datePickerNav}
                aria-label="Следующий месяц"
                onClick={() => stepMonth(1)}
              >
                ›
              </button>
              <button
                type="button"
                className={styles.datePickerNav}
                aria-label="Следующий год"
                onClick={() => stepYear(1)}
              >
                »
              </button>
            </div>
            <div className={styles.datePickerWeekdays} aria-hidden="true">
              {WEEKDAY_LABELS.map((weekday) => (
                <span key={weekday}>{weekday}</span>
              ))}
            </div>
            <div className={styles.datePickerGrid}>
              {cells.map((day, index) =>
                day === null ? (
                  <span key={`blank-${String(index)}`} className={styles.datePickerBlank} />
                ) : (
                  <button
                    key={day}
                    type="button"
                    className={classNames(
                      styles.datePickerDay,
                      selected?.year === calendarYear &&
                        selected.month === calendarMonth &&
                        selected.day === day
                        ? styles.datePickerDaySelected
                        : undefined,
                    )}
                    aria-label={`${pad2(day)}-${pad2(calendarMonth)}-${String(calendarYear)}`}
                    onClick={() => selectDay(day)}
                  >
                    {day}
                  </button>
                ),
              )}
            </div>
            <div className={styles.datePickerFooter}>
              <button type="button" className={styles.datePickerClear} onClick={clearDate}>
                Очистить
              </button>
            </div>
          </div>
        ) : null}
      </div>
      <FieldMessages error={error} hint={hint} errorId={errorId} hintId={hintId} />
    </div>
  );
}

export interface DesignSelectFieldProps
  extends FieldChromeProps,
    Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'className' | 'children'> {
  options: readonly DesignSelectOption[];
  placeholder?: string;
  trailingIcon?: string;
}

export function DesignSelectField({
  label,
  error,
  hint,
  className,
  options,
  placeholder,
  trailingIcon,
  ...rest
}: DesignSelectFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  return (
    <div className={classNames(styles.field, className)}>
      <label className={styles.fieldLabel} htmlFor={id}>
        {label}
      </label>
      <div className={classNames(styles.inputBox, rest.disabled ? styles.inputBoxDisabled : undefined)}>
        <select
          id={id}
          className={styles.select}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(error, hint, errorId, hintId)}
          {...rest}
        >
          {placeholder ? <option value="">{placeholder}</option> : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {trailingIcon ? (
          <img src={trailingIcon} alt="" aria-hidden="true" className={styles.inputIcon} />
        ) : null}
      </div>
      <FieldMessages error={error} hint={hint} errorId={errorId} hintId={hintId} />
    </div>
  );
}

export interface DesignTextAreaFieldProps
  extends FieldChromeProps,
    Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'className'> {
  children?: ReactNode;
}

export function DesignTextAreaField({
  label,
  error,
  hint,
  className,
  rows = 3,
  ...rest
}: DesignTextAreaFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  return (
    <div className={classNames(styles.field, className)}>
      <label className={styles.fieldLabel} htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        className={styles.textarea}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(error, hint, errorId, hintId)}
        {...rest}
      />
      <FieldMessages error={error} hint={hint} errorId={errorId} hintId={hintId} />
    </div>
  );
}
