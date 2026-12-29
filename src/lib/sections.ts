/** Class sections (หมู่เรียน) within a course: pure helpers, unit-tested. */

/** Filter value for students whose section is not known. No real section starts with "-". */
export const NO_SECTION = "-";

const SECTION = /^[A-Z0-9][A-Z0-9._-]{0,15}$/;

/** "01" -> "1", " a " -> "A", like private.normalize_section. "" = none; null = not a valid section. */
export function normalizeSection(raw: string): string | null {
  const s = raw.trim().toUpperCase().replace(/^0+(?=.)/, "");
  return s === "" || SECTION.test(s) ? s : null;
}

/** 1, 2, 10, A: numbers in numeric order, then letters. */
export function compareSections(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

/** Reads ?section= from a page or route. null = every section. */
export function parseSectionParam(value: string | string[] | null | undefined): string | null {
  const v = Array.isArray(value) ? value[0] : value;
  if (!v) return null;
  return v === NO_SECTION ? NO_SECTION : normalizeSection(v) || null;
}

export function inSection(studentSection: string | null | undefined, filter: string | null): boolean {
  if (filter === null) return true;
  return filter === NO_SECTION ? !studentSection : studentSection === filter;
}

/** Whether an examination is meant for a section. sections null = open to all. */
export function examCoversSection(sections: string[] | null | undefined, section: string | null | undefined): boolean {
  return !sections || (Boolean(section) && sections.includes(section!));
}

export type SectionCount = { section: string | null; active: number; total: number };

/** Real sections in order, then the students without one. */
export function sortSectionCounts<T extends { section: string | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) =>
    a.section === null || b.section === null
      ? Number(a.section === null) - Number(b.section === null)
      : compareSections(a.section, b.section),
  );
}
