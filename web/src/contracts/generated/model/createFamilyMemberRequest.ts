
export interface CreateFamilyMemberRequest {
  /** @minLength 1 */
  name: string;
  relationship?: string;
  avatar?: string;
  color?: string;
}
