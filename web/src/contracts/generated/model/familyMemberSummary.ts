import type { Money } from './money.ts';

export interface FamilyMemberSummary {
  member_id: string;
  name: string;
  relationship: string;
  color: string;
  expense_total: Money;
  count: number;
}
