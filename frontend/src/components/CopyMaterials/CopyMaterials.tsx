import type { MaterialMap, MaterialResponse } from '../../redux/api/kmsApi.generated';
import { Badge, Icon } from '../ui';
import styles from './CopyMaterials.module.scss';

interface CopyMaterialsProps {
  materials: MaterialMap;
  selectedMaterialIds: readonly number[];
  originalFilenames: ReadonlyMap<number, string>;
  onToggle: (materialId: number) => void;
}

function materialLabel(material: MaterialResponse, originalFilenames: ReadonlyMap<number, string>): string {
  const filename = originalFilenames.get(material.id);

  return filename ? `${material.title} (${filename})` : material.title;
}

/**
 * Screen 08 body: material transfer selection.
 * `feedback` rows stay visible but are never selectable or counted.
 */
export function CopyMaterials({ materials, selectedMaterialIds, originalFilenames, onToggle }: CopyMaterialsProps) {
  const rows = Object.values(materials)
    .slice()
    .sort((left, right) => left.position - right.position || left.id - right.id);
  const selectable = rows.filter((material) => material.kind !== 'feedback');
  const selected = new Set(selectedMaterialIds);

  return (
    <section className={styles.card}>
      <div className={styles.header}>
        <h2 className={styles.title}>Перенос материалов</h2>
        <Badge tone="neutral" data-testid="copy-selection-count">
          Выбрано {selectable.filter((material) => selected.has(material.id)).length} из {selectable.length}
        </Badge>
      </div>

      {rows.length === 0 ? (
        <p className={styles.empty}>У исходного запуска нет материалов для переноса</p>
      ) : (
        <ul className={styles.list}>
          {rows.map((material) => {
            const isFeedback = material.kind === 'feedback';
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
      )}
    </section>
  );
}
