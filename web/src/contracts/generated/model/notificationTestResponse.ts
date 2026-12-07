import type { NotificationTestResult } from './notificationTestResult.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type NotificationTestResponse = SuccessEnvelope & {
  data: NotificationTestResult;
};
