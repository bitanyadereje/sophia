// Matches the storage bucket limits in
// supabase/migrations/20270101090100_storage_upload_limits.sql.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const EXTENSION_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/**
 * Checks an image before upload so readers get a clear message instead of a
 * storage error. Returns the file extension to store it under.
 */
export const validateImageFile = (file: File): string => {
  const extension = EXTENSION_BY_TYPE[file.type];
  if (!extension) {
    throw new Error('Please choose a JPG, PNG, WebP or GIF image.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Images must be 5 MB or smaller.');
  }
  return extension;
};
