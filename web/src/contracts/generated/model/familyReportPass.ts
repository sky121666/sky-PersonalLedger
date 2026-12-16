
export interface FamilyReportPass {
  /** @pattern ^[0-9A-Za-z_-]{43}$ */
  pass: string;
  expires_at: string;
}
