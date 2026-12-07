
export type ListUploadedFilesParams = {
  /**
   * The service trims and validates a safe path segment; listing is not restricted to multipart upload categories.
   * @minLength 1
   */
  category: string;
  /** @minLength 1 */
  ref_id: string;
};
