import type { MaterialMap, MaterialResponse } from '../../redux/api/kmsApi.generated';

/** `feedback` rows stay visible on screen 08 but are never copied or counted. */
export function isSelectableMaterial(material: MaterialResponse): boolean {
  return material.kind !== 'feedback';
}

/** Read order is `position` then `id`; a map's key order carries no meaning. */
export function orderedMaterials(materials: MaterialMap): MaterialResponse[] {
  return Object.values(materials).sort((left, right) => left.position - right.position || left.id - right.id);
}

/** Selectable material IDs in read order, used for default selection and select all/none. */
export function selectableMaterialIds(materials: MaterialMap): number[] {
  return orderedMaterials(materials).filter(isSelectableMaterial).map((material) => material.id);
}
