import type { SuccessEnvelope } from './successEnvelope.ts';
import type { UserProfile } from './userProfile.ts';

export type ProfileResponse = SuccessEnvelope & {
  data: UserProfile;
};
