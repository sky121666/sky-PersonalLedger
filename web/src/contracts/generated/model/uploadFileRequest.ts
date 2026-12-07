import type { UploadFileRequestCategory } from './uploadFileRequestCategory.ts';

export interface UploadFileRequest {
  file: Blob | File;
  category: UploadFileRequestCategory;
  /** @minLength 1 */
  ref_id: string;
}
