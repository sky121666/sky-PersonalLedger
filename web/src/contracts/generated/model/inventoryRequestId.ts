
/**
 * Stable request identity. Reuse only for an identical retry; never generate a new identity merely because the HTTP result is ambiguous.
 * @minLength 1
 * @maxLength 128
 */
export type InventoryRequestId = string;
