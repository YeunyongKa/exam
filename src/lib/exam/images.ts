/**
 * Images in questions (pure helpers, shared by the browser and the server).
 * Files live in the private Storage bucket below as
 * "<examination id>/<random uuid>.<ext>" and are shown through
 * /api/exam-image/<examination id>/<file> (see private.can_read_question_image).
 */
export const QUESTION_IMAGE_BUCKET = "question-images";
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

const FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|gif|webp)$/;

/** Content type of a stored image file name, or null if the name is not one we make. */
export function imageContentType(file: string): string | null {
  const m = FILE.exec(file);
  return m ? TYPES[m[1]] : null;
}

/** File extension for an uploaded file's MIME type, or null when not allowed (SVG is not). */
export function imageExtension(mime: string): string | null {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    default:
      return null;
  }
}

export function newImagePath(examId: string, mime: string, uuid: string): string | null {
  const ext = imageExtension(mime);
  return ext ? `${examId}/${uuid}.${ext}` : null;
}
