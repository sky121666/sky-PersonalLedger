import type { FamilyMember } from './familyMember.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type FamilyMemberListResponse = SuccessEnvelope & {
  data: FamilyMember[];
};
