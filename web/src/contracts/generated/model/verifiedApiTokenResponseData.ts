import type { UserProfile } from './userProfile.ts';

export type VerifiedApiTokenResponseData = {
  valid: true;
  user_id: number;
  profile: UserProfile;
};
