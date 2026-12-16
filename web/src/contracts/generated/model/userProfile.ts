import type { HomePreset } from './homePreset.ts';

export interface UserProfile {
  home_preset?: HomePreset;
  id: number;
  username: string;
  nickname: string;
  email: string;
  avatar: string;
  bio: string;
  /** YYYY-MM-DD. */
  created_at: string;
  /** YYYY-MM-DD HH:mm:ss; omitted before first login. */
  last_login_at?: string;
}
