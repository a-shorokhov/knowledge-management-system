import type { LaunchFormValues } from './LaunchForm';

/** Empty draft used when a dialog or the copy wizard opens. */
export const EMPTY_LAUNCH_FORM_VALUES: LaunchFormValues = {
  title: '',
  semester: '',
  year: '',
  status: 'draft',
  startsOn: '',
  endsOn: '',
  participantCount: '',
  description: '',
  changesSummary: '',
  changesReason: '',
};
