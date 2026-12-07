
export type RestoreBackupHeaders = {
  /**
   * Canonical lowercase UUID. Omission remains accepted for legacy clients; new callers should always supply and retain it.
   * @pattern ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$
   */
  'X-Restore-Operation-ID'?: string;
};
