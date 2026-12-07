
export interface ChangePasswordRequest {
  /** @minLength 1 */
  old_password: string;
  /** @minLength 8 */
  new_password: string;
}
