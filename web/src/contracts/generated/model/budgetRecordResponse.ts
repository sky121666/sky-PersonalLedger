import type { BudgetRecord } from './budgetRecord.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type BudgetRecordResponse = SuccessEnvelope & {
  data: BudgetRecord;
};
