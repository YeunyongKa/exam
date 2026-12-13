export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 50;
export const MAX_CATEGORY_NAME = 300;

/** "กลางภาค, ง่าย,ง่าย" → ["กลางภาค", "ง่าย"] */
export function parseTags(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,\n]/)
        .map((s) => s.trim().replace(/\s+/g, " ").slice(0, MAX_TAG_LENGTH))
        .filter(Boolean),
    ),
  ].slice(0, MAX_TAGS);
}
