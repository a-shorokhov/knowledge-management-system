import type { MaterialMap, MaterialResponse } from '../../redux/api/kmsApi.generated';
import { StatusNotice } from '../StatusNotice';
import { Badge, Button, Icon } from '../ui';
import { isSelectableMaterial, orderedMaterials } from './materialSelection';
import styles from './CopyMaterials.module.scss';

interface CopyMaterialsProps {
  materials: MaterialMap;
  selectedMaterialIds: readonly number[];
  /** Per-material filename map; a material without an entry keeps its plain title. */
  /** Optional legacy filename map; nested `material.file` is authoritative. */
  originalFilenames?: ReadonlyMap<number, string>;
  onToggle: (materialId: number) => void;
  /**
   * Rows the draft counts as its scope. Defaults to the selectable rows of the
   * loaded map, so a standalone render needs no extra bookkeeping.
   */
  countedMaterialIds?: readonly number[];
  onSelectAll?: () => void;
  onSelectNone?: () => void;
  /** Source material read failure; keeps the section heading and offers a retry. */
  error?: string | null;
  onRetry?: () => void;
}

function materialLabel(
  material: MaterialResponse,
  originalFilenames: ReadonlyMap<number, string> | undefined,
): string {
  const filename = material.file?.original_filename || originalFilenames?.get(material.id);

  return filename ? `${material.title} (${filename})` : material.title;
}

/**
 * Screen 08 body: material transfer selection.
 * `feedback` rows stay visible but are never selectable or counted, and the
 * selection count describes the draft, so unseen rows are counted but not picked.
 */
export function CopyMaterials({
  materials,
  selectedMaterialIds,
  originalFilenames,
  onToggle,
  countedMaterialIds,
  onSelectAll,
  onSelectNone,
  error,
  onRetry,
}: CopyMaterialsProps) {
  const rows = orderedMaterials(materials);
  const selectable = rows.filter(isSelectableMaterial);
  const selected = new Set(selectedMaterialIds);
  const countedCount = countedMaterialIds?.length ?? selectable.length;
  const selectedCount = selectable.filter((material) => selected.has(material.id)).length;
  const showActions = selectable.length > 0 && (onSelectAll !== undefined || onSelectNone !== undefined);

  return (
    <section className={styles.card} aria-labelledby="copy-materials-title">
      <div className={styles.header}>
        <h2 id="copy-materials-title" className={styles.title}>
          Перенос материалов
        </h2>
        {error ? null : (
          <Badge tone="neutral" data-testid="copy-selection-count">
            Выбрано {selectedCount} из {countedCount}
          </Badge>
        )}
      </div>

      {error ? <StatusNotice tone="error" title={error} onRetry={onRetry} /> : null}

      {!error && showActions ? (
        <div className={styles.toolbar}>
          {onSelectAll ? (
            <Button variant="secondary" onClick={onSelectAll}>
              Выбрать все
            </Button>
          ) : null}
          {onSelectNone ? (
            <Button variant="ghost" onClick={onSelectNone}>
              Снять выбор
            </Button>
          ) : null}
        </div>
      ) : null}

      {!error && rows.length === 0 ? (
        <p className={styles.empty}>У исходного запуска нет материалов для переноса</p>
      ) : null}

      {!error && rows.length > 0 && selectable.length === 0 ? (
        <p className={styles.empty}>
          Нет доступных материалов: обратную связь скопировать нельзя.
        </p>
      ) : null}

      {!error && rows.length > 0 ? (
        <ul className={styles.list}>
          {rows.map((material) => {
            const isFeedback = !isSelectableMaterial(material);
            const isSelected = !isFeedback && selected.has(material.id);

            return (
              <li key={material.id}>
                <label
                  className={isSelected ? `${styles.row} ${styles.rowChecked}` : styles.row}
                  data-testid={`copy-material-${material.id}`}
                  data-selected={isSelected}
                >
                  <input
                    type="checkbox"
                    className={styles.checkbox}
                    checked={isSelected}
                    disabled={isFeedback}
                    onChange={() => onToggle(material.id)}
                  />
                  <span className={styles.checkboxVisual} aria-hidden="true">
                    <Icon name="check" className={styles.checkIcon} />
                  </span>
                  <span className={styles.label}>{materialLabel(material, originalFilenames)}</span>
                  {isFeedback ? <span className={styles.feedbackNote}>Не копируется</span> : null}
                </label>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
