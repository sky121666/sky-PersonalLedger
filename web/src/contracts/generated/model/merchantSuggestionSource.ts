
export type MerchantSuggestionSource = typeof MerchantSuggestionSource[keyof typeof MerchantSuggestionSource];


export const MerchantSuggestionSource = {
  remembered: 'remembered',
  history: 'history',
} as const;
