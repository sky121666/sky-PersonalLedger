
export interface UpdateFamilyMemberRequest {
  /** @minLength 1 */
  name: string;
  relationship?: string;
  /**
     * Absent/null preserves the saved avatar; an empty string clears its reference.
     * @nullable
     */
  avatar?: string | null;
  color?: string;
  /** @nullable */
  sort_order?: number | null;
  /** @nullable */
  is_default?: boolean | null;
  /** @nullable */
  is_enabled?: boolean | null;
}
