/**
 * Browser-only backup of answers that have not reached the server yet.
 *
 * While the student types, each unsaved answer is copied to localStorage.
 * If the internet drops and the page is refreshed or closed, the copy is put
 * back into the editor when the workspace opens again, then saved to the
 * server as usual. The server still decides everything: a save after the
 * deadline or after hand-in is refused there, so a backup can never extend
 * the time.
 *
 * A backup is only restored when it is newer than the answer the server
 * holds, so an old copy in this browser never overwrites an answer saved
 * later (for example from another computer).
 */

/** The minimal part of the Web Storage API used here (testable without a browser). */
export type BackupStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export type BackupEntry = {
  /** Language key; "" for code-logic answers. */
  lang: string;
  /** Source code, or the JSON text of a code-logic answer. */
  code: string;
  /** Revision of the server answer this edit was based on (0 = none). */
  baseRevision: number;
  /** When the edit was made, in server time (ms since epoch). */
  editedAt: number;
};

export type AnswerBackup = {
  v: 1;
  sessionId: string;
  /** Last write (browser time, ms), used to drop old backups. */
  updatedAt: number;
  answers: Record<string, BackupEntry>;
};

/** What the server returned for one question when the page was rendered. */
export type ServerAnswerInfo = {
  lang: string;
  code: string;
  revision: number;
  /** saved_at in ms since epoch. */
  savedAtMs: number;
};

const PREFIX = "exam-answer-backup:";
/** Backups untouched for this long are deleted. */
export const BACKUP_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export function backupKey(sessionId: string): string {
  return PREFIX + sessionId;
}

function isEntry(v: unknown): v is BackupEntry {
  if (!v || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.lang === "string" &&
    typeof e.code === "string" &&
    typeof e.baseRevision === "number" &&
    Number.isFinite(e.baseRevision) &&
    typeof e.editedAt === "number" &&
    Number.isFinite(e.editedAt)
  );
}

function parseBackup(raw: string | null, sessionId?: string): AnswerBackup | null {
  if (!raw) return null;
  try {
    const b = JSON.parse(raw) as Record<string, unknown>;
    if (b?.v !== 1 || typeof b.sessionId !== "string" || typeof b.updatedAt !== "number") return null;
    if (sessionId !== undefined && b.sessionId !== sessionId) return null;
    if (!b.answers || typeof b.answers !== "object" || Array.isArray(b.answers)) return null;
    const answers: Record<string, BackupEntry> = {};
    for (const [qid, e] of Object.entries(b.answers as Record<string, unknown>)) {
      if (isEntry(e)) answers[qid] = e;
    }
    return { v: 1, sessionId: b.sessionId, updatedAt: b.updatedAt, answers };
  } catch {
    return null;
  }
}

export function readBackup(storage: BackupStorage, sessionId: string): AnswerBackup | null {
  try {
    return parseBackup(storage.getItem(backupKey(sessionId)), sessionId);
  } catch {
    return null;
  }
}

function write(storage: BackupStorage, backup: AnswerBackup): boolean {
  try {
    if (Object.keys(backup.answers).length === 0) storage.removeItem(backupKey(backup.sessionId));
    else storage.setItem(backupKey(backup.sessionId), JSON.stringify(backup));
    return true;
  } catch {
    // Storage full or disabled (private mode): the server save still runs.
    return false;
  }
}

/**
 * Applies changes to one session's backup in a single read/write.
 * `set` entries are stored, `remove` question ids are deleted.
 * Returns false if the browser refused to store it.
 */
export function updateBackup(
  storage: BackupStorage,
  sessionId: string,
  changes: { set?: Record<string, BackupEntry>; remove?: string[] },
  now: number = Date.now(),
): boolean {
  const current = readBackup(storage, sessionId) ?? { v: 1 as const, sessionId, updatedAt: now, answers: {} };
  const answers = { ...current.answers, ...changes.set };
  for (const qid of changes.remove ?? []) delete answers[qid];
  return write(storage, { v: 1, sessionId, updatedAt: now, answers });
}

export function clearBackup(storage: BackupStorage, sessionId: string): void {
  try {
    storage.removeItem(backupKey(sessionId));
  } catch {
    // ignore
  }
}

/** Deletes backups of any session that were not touched for BACKUP_MAX_AGE_MS. */
export function pruneBackups(storage: BackupStorage, now: number = Date.now()): void {
  try {
    const stale: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      const b = parseBackup(storage.getItem(key));
      if (!b || now - b.updatedAt > BACKUP_MAX_AGE_MS) stale.push(key);
    }
    for (const key of stale) storage.removeItem(key);
  } catch {
    // ignore
  }
}

/**
 * Picks the backed-up answers that should be put back into the editor.
 *
 * An entry is skipped when
 * - its question is not in this examination (`accept` returns false),
 * - the server already holds exactly that answer, or
 * - the server holds a later save than the one the edit was based on AND
 *   that save is at least as recent as the edit (the server is newer).
 *
 * An edit made after a save whose reply was lost (server revision moved on,
 * but the edit is later) is kept, so the student's latest typing wins.
 */
export function backupsToRestore(
  backup: AnswerBackup | null,
  server: Record<string, ServerAnswerInfo | undefined>,
  accept: (questionId: string, entry: BackupEntry) => boolean,
): Record<string, BackupEntry> {
  const out: Record<string, BackupEntry> = {};
  if (!backup) return out;
  for (const [qid, entry] of Object.entries(backup.answers)) {
    if (!accept(qid, entry)) continue;
    const s = server[qid];
    if (s) {
      if (s.lang === entry.lang && s.code === entry.code) continue;
      if (s.revision > entry.baseRevision && entry.editedAt <= s.savedAtMs) continue;
    }
    out[qid] = entry;
  }
  return out;
}

/** Save errors after which retrying the same answer cannot succeed. */
const FINAL_ERRORS = new Set(["save_closed", "code_too_long", "invalid_value", "session", "forbidden"]);

/** Whether a failed save is worth retrying automatically (network, server busy, rate limit). */
export function isRetryableSaveError(error: string | undefined): boolean {
  return !FINAL_ERRORS.has(error ?? "server");
}
