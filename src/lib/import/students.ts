/**
 * Student list import (Excel / CSV): header detection, row normalisation and
 * validation. Pure functions, unit-tested. File reading lives in
 * read-sheet.ts (server only); database work in lib/actions/student-import.ts.
 */
import { passwordSchema } from "@/lib/validation/auth";

export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export type ImportField = "studentId" | "fullName" | "prefix" | "firstName" | "lastName" | "email" | "password";

/** Header aliases, compared after normalizeHeader(). Thai and English. */
const HEADER_ALIASES: Record<ImportField, string[]> = {
  studentId: [
    "studentid", "studentno", "studentnumber", "studentcode", "sid", "id", "code",
    "รหัสนักศึกษา", "รหัสนิสิต", "รหัสประจำตัว", "รหัส", "เลขประจำตัว",
  ],
  fullName: ["fullname", "name", "studentname", "ชื่อนามสกุล", "ชื่อสกุล", "ชื่อนักศึกษา"],
  prefix: ["prefix", "title", "คำนำหน้า", "คำนำหน้าชื่อ"],
  firstName: ["firstname", "givenname", "ชื่อ", "ชื่อจริง"],
  lastName: ["lastname", "surname", "familyname", "นามสกุล"],
  email: ["email", "emailaddress", "mail", "อีเมล", "อีเมล์"],
  password: ["password", "initialpassword", "รหัสผ่าน"],
};

export function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s_\-.()/:*]+/g, "");
}

export type ColumnMap = Partial<Record<ImportField, number>>;

export function mapHeaderRow(row: unknown[]): ColumnMap {
  const map: ColumnMap = {};
  row.forEach((cell, index) => {
    const h = normalizeHeader(cell);
    if (!h) return;
    for (const [field, aliases] of Object.entries(HEADER_ALIASES) as [ImportField, string[]][]) {
      if (map[field] === undefined && aliases.includes(h)) {
        map[field] = index;
        return;
      }
    }
  });
  // A lone "ชื่อ" / "name" style first-name column without a last-name column
  // is treated as the full name.
  if (map.firstName !== undefined && map.lastName === undefined && map.fullName === undefined) {
    map.fullName = map.firstName;
    delete map.firstName;
  }
  return map;
}

/** Finds the header row within the first rows (exports often start with a title). */
export function findHeader(rows: unknown[][]): { index: number; map: ColumnMap } | null {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const map = mapHeaderRow(rows[i] ?? []);
    if (map.studentId !== undefined && (map.fullName !== undefined || map.firstName !== undefined)) {
      return { index: i, map };
    }
  }
  return null;
}

/** Cell to trimmed text. Numbers (student IDs typed as numbers) keep all digits. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    if (Number.isInteger(value)) return BigInt(value).toString();
    return String(value);
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  return String(value).normalize("NFC").replace(/\s+/g, " ").trim();
}

export type ImportRowError =
  | "invalid_id"
  | "required_name"
  | "name_too_long"
  | "invalid_email"
  | "duplicate_in_file"
  | "password_too_short"
  | "password_too_long"
  | "password_needs_letter"
  | "password_needs_digit";

export type ParsedStudentRow = {
  /** Row number as shown in Excel (1-based). */
  row: number;
  studentId: string;
  fullName: string;
  email: string | null;
  password: string | null;
  errors: ImportRowError[];
};

export type ParseResult =
  | { ok: true; rows: ParsedStudentRow[] }
  | { ok: false; error: "no_header" | "no_rows" | "too_many_rows" };

const STUDENT_ID = /^[A-Z0-9_-]{3,32}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseStudentRows(rows: unknown[][]): ParseResult {
  const header = findHeader(rows);
  if (!header) return { ok: false, error: "no_header" };
  const { map } = header;
  const get = (row: unknown[], field: ImportField) =>
    map[field] === undefined ? "" : cellText(row[map[field]!]);

  const out: ParsedStudentRow[] = [];
  const seen = new Map<string, ParsedStudentRow>();
  for (let i = header.index + 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    if (row.every((c) => cellText(c) === "")) continue;

    const studentId = get(row, "studentId").toUpperCase();
    let fullName = get(row, "fullName");
    if (!fullName) {
      const prefix = get(row, "prefix");
      const first = get(row, "firstName");
      const last = get(row, "lastName");
      // Thai prefixes are written without a space: "นายสมชาย ใจดี".
      fullName = [`${prefix}${first}`, last].filter(Boolean).join(" ").trim();
    } else if (map.prefix !== undefined) {
      fullName = `${get(row, "prefix")}${fullName}`;
    }
    const email = get(row, "email").toLowerCase() || null;
    const password = map.password === undefined ? null : get(row, "password") || null;

    const errors: ImportRowError[] = [];
    if (!STUDENT_ID.test(studentId)) errors.push("invalid_id");
    if (!fullName) errors.push("required_name");
    else if (fullName.length > 200) errors.push("name_too_long");
    if (email && (email.length > 254 || !EMAIL.test(email))) errors.push("invalid_email");
    if (password) {
      const r = passwordSchema.safeParse(password);
      if (!r.success) errors.push(r.error.issues[0].message as ImportRowError);
    }

    const parsed: ParsedStudentRow = { row: i + 1, studentId, fullName, email, password, errors };
    if (studentId && seen.has(studentId)) {
      parsed.errors.push("duplicate_in_file");
    } else if (studentId) {
      seen.set(studentId, parsed);
    }
    out.push(parsed);
    if (out.length > MAX_IMPORT_ROWS) return { ok: false, error: "too_many_rows" };
  }
  if (out.length === 0) return { ok: false, error: "no_rows" };
  return { ok: true, rows: out };
}

// -----------------------------------------------------------------------------
// CSV (UTF-8, or Windows-874 / TIS-620 as saved by Thai Excel)
// -----------------------------------------------------------------------------
export function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-874").decode(bytes);
  }
}

export function parseCsv(text: string): string[][] {
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function detectDelimiter(text: string): string {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const counts = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 1 ? counts[0][0] : ",";
}

// -----------------------------------------------------------------------------
// Initial passwords
// -----------------------------------------------------------------------------
// No look-alike characters (0/O, 1/l/I), so a password read off paper works.
const LETTERS = "abcdefghjkmnpqrstuvwxyz";
const DIGITS = "23456789";

/** Random initial password, e.g. "kp7m-x3fa". Meets passwordSchema. */
export function generatePassword(): string {
  const pick = (set: string, n: number) => {
    const bytes = new Uint8Array(n);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => set[b % set.length]);
  };
  const chars = [...pick(LETTERS, 5), ...pick(DIGITS, 3)];
  // Shuffle so the digits are not always at the end.
  const order = new Uint8Array(chars.length);
  crypto.getRandomValues(order);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = order[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  if (!/[0-9]/.test(chars.join(""))) chars[0] = DIGITS[0];
  if (!/[a-z]/.test(chars.join(""))) chars[1] = LETTERS[0];
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

// Template ---------------------------------------------------------------------
export const TEMPLATE_HEADERS = ["รหัสนักศึกษา", "ชื่อ-นามสกุล", "อีเมล", "รหัสผ่าน"] as const;
export const TEMPLATE_EXAMPLE = ["65012345", "นายสมชาย ใจดี", "", ""] as const;
