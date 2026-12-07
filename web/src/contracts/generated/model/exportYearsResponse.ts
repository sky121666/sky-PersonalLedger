import type { ExportYearsResponseData } from './exportYearsResponseData.ts';
import type { SuccessEnvelope } from './successEnvelope.ts';

export type ExportYearsResponse = SuccessEnvelope & {
  data: ExportYearsResponseData;
};
