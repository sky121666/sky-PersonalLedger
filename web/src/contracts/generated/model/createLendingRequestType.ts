
export type CreateLendingRequestType = typeof CreateLendingRequestType[keyof typeof CreateLendingRequestType];


export const CreateLendingRequestType = {
  lend_out: 'lend_out',
  borrow_in: 'borrow_in',
} as const;
