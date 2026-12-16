
export type InventoryRecognizeCandidateKind = typeof InventoryRecognizeCandidateKind[keyof typeof InventoryRecognizeCandidateKind];


export const InventoryRecognizeCandidateKind = {
  food: 'food',
  daily: 'daily',
  maternal: 'maternal',
  medicine: 'medicine',
  durable: 'durable',
  pet: 'pet',
  other: 'other',
} as const;
