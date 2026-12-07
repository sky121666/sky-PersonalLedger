
export type AIReportType = typeof AIReportType[keyof typeof AIReportType];


export const AIReportType = {
  weekly: 'weekly',
  monthly: 'monthly',
  family: 'family',
  budget: 'budget',
  anomaly: 'anomaly',
} as const;
