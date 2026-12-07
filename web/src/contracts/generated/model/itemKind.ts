
export type ItemKind = typeof ItemKind[keyof typeof ItemKind];


export const ItemKind = {
  food: 'food',
  daily: 'daily',
  maternal: 'maternal',
  medicine: 'medicine',
  durable: 'durable',
  pet: 'pet',
  other: 'other',
} as const;
