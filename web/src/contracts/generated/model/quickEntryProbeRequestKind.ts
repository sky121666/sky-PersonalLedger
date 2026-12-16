
export type QuickEntryProbeRequestKind = typeof QuickEntryProbeRequestKind[keyof typeof QuickEntryProbeRequestKind];


export const QuickEntryProbeRequestKind = {
  text: 'text',
  image: 'image',
} as const;
