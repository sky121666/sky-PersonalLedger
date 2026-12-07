
export interface BackupAttachment {
  /** Portable path relative to the user's directory; excludes source user ID. */
  relative_path: string;
  /** @minimum 0 */
  size: number;
  /** @pattern ^[a-f0-9]{64}$ */
  sha256: string;
  content_base64: string;
}
