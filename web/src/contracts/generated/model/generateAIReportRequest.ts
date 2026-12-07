import type { AIReportType } from './aIReportType.ts';

export interface GenerateAIReportRequest {
  report_type: AIReportType;
  provider_id?: string;
  /** @minLength 1 */
  period_start: string;
  /** @minLength 1 */
  period_end: string;
  /**
     * Omitted/null uses service default; false must not be dropped by the caller.
     * @nullable
     */
  mask_names?: boolean | null;
}
