
export type RecurringActionRequestAction = typeof RecurringActionRequestAction[keyof typeof RecurringActionRequestAction];


export const RecurringActionRequestAction = {
  confirm: 'confirm',
  skip: 'skip',
  pause: 'pause',
  resume: 'resume',
} as const;
