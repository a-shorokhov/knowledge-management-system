import addIcon from '../../assets/icon-add.svg';
import arrowLeftIcon from '../../assets/icon-arrow-left.svg';
import arrowRightIcon from '../../assets/icon-arrow-right.svg';
import assistantIcon from '../../assets/icon-assistant.svg';
import calendarIcon from '../../assets/icon-calendar.svg';
import cardsIcon from '../../assets/icon-cards.svg';
import checkIcon from '../../assets/icon-check.svg';
import chevronDownIcon from '../../assets/icon-chevron-down.svg';
import closeIcon from '../../assets/icon-close.svg';
import copyIcon from '../../assets/icon-copy.svg';
import deleteIcon from '../../assets/icon-delete.svg';
import editIcon from '../../assets/icon-edit.svg';
import eyeIcon from '../../assets/icon-eye.svg';
import folderIcon from '../../assets/icon-folder.svg';
import libraryIcon from '../../assets/icon-library.svg';
import modulesIcon from '../../assets/icon-modules.svg';
import moreIcon from '../../assets/icon-more.svg';
import searchIcon from '../../assets/icon-search.svg';
import tableIcon from '../../assets/icon-table.svg';

/** Source SVGs from the reference archive. Icons are decorative and never named. */
const ICONS = {
  add: addIcon,
  arrowLeft: arrowLeftIcon,
  arrowRight: arrowRightIcon,
  assistant: assistantIcon,
  calendar: calendarIcon,
  cards: cardsIcon,
  check: checkIcon,
  chevronDown: chevronDownIcon,
  close: closeIcon,
  copy: copyIcon,
  delete: deleteIcon,
  edit: editIcon,
  eye: eyeIcon,
  folder: folderIcon,
  library: libraryIcon,
  modules: modulesIcon,
  more: moreIcon,
  search: searchIcon,
  table: tableIcon,
} as const;

export type IconName = keyof typeof ICONS;

interface IconProps {
  name: IconName;
  className?: string;
}

export function Icon({ name, className }: IconProps) {
  return <img src={ICONS[name]} alt="" aria-hidden="true" className={className} />;
}
