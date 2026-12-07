
export type BrowserTokenModeParameter = typeof BrowserTokenModeParameter[keyof typeof BrowserTokenModeParameter];


export const BrowserTokenModeParameter = {
  cookie: 'cookie',
} as const;
