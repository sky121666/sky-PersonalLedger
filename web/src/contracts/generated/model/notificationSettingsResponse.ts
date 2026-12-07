import type { NotificationSetting } from './notificationSetting.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type NotificationSettingsResponse = SuccessEnvelope & {
  data: NotificationSetting;
};
