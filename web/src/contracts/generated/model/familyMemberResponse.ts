import type { FamilyMember } from './familyMember.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type FamilyMemberResponse = SuccessEnvelope & {
  data: FamilyMember;
};
