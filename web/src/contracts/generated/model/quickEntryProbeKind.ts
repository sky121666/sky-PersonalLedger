
export type QuickEntryProbeKind = typeof QuickEntryProbeKind[keyof typeof QuickEntryProbeKind];


export const QuickEntryProbeKind = {
  text: 'text',
  image: 'image',
} as const;
