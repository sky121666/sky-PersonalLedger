
export type LendingType = typeof LendingType[keyof typeof LendingType];


export const LendingType = {
  lend_out: 'lend_out',
  borrow_in: 'borrow_in',
} as const;
