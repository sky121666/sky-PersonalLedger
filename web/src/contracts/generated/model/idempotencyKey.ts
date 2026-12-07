
/**
 * Caller-owned original request key. The generated layer never creates or rotates this value.
 * @minLength 1
 * @maxLength 128
 */
export type IdempotencyKey = string;
