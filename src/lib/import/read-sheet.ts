import "server-only";
import { readSheet } from "read-excel-file/node";
import { MAX_IMPORT_BYTES, decodeText, parseCsv } from "./students";

export type ReadResult =
  | { ok: true; rows: unknown[][] }
  | { ok: false; error: "no_file" | "file_too_large" | "unsupported_file" | "unreadable_file" };

/**
 * Reads the first sheet of an uploaded .xlsx file, or a .csv file, into rows.
 * The upload is treated as untrusted: size-limited, and only ever passed to
 * the parser as bytes (never as a path).
 */
export async function readUploadedSheet(file: FormDataEntryValue | null): Promise<ReadResult> {
  if (!file || typeof file === "string" || file.size === 0) return { ok: false, error: "no_file" };
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, error: "file_too_large" };

  const name = file.name.toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK": .xlsx is a zip file

  try {
    if (name.endsWith(".xlsx") || (isZip && !name.endsWith(".csv"))) {
      if (!isZip) return { ok: false, error: "unreadable_file" };
      const rows = await readSheet(Buffer.from(bytes));
      return { ok: true, rows: rows as unknown[][] };
    }
    if (name.endsWith(".csv") || name.endsWith(".txt")) {
      return { ok: true, rows: parseCsv(decodeText(bytes)) };
    }
    return { ok: false, error: "unsupported_file" };
  } catch (e) {
    console.error("[import] could not read sheet", e instanceof Error ? e.message : e);
    return { ok: false, error: "unreadable_file" };
  }
}
