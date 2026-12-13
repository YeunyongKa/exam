import { describe, expect, it } from "vitest";
import {
  BACKUP_MAX_AGE_MS,
  backupKey,
  backupsToRestore,
  clearBackup,
  isRetryableSaveError,
  pruneBackups,
  readBackup,
  updateBackup,
  type BackupEntry,
  type BackupStorage,
} from "@/lib/exam/local-backup";

function memoryStorage(): BackupStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
    key: (i) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
}

const S = "11111111-1111-1111-1111-111111111111";
const entry = (over: Partial<BackupEntry> = {}): BackupEntry => ({
  lang: "python3",
  code: "print(1)",
  baseRevision: 1,
  editedAt: 2_000,
  ...over,
});
const accept = () => true;

describe("local answer backup storage", () => {
  it("stores, updates and removes entries per session", () => {
    const st = memoryStorage();
    expect(updateBackup(st, S, { set: { q1: entry(), q2: entry({ code: "x" }) } }, 10)).toBe(true);
    expect(readBackup(st, S)?.answers.q2.code).toBe("x");
    updateBackup(st, S, { remove: ["q2"] }, 20);
    const b = readBackup(st, S);
    expect(Object.keys(b!.answers)).toEqual(["q1"]);
    expect(b!.updatedAt).toBe(20);
    // Removing the last entry deletes the key.
    updateBackup(st, S, { remove: ["q1"] });
    expect(st.data.has(backupKey(S))).toBe(false);
  });

  it("ignores broken or foreign data", () => {
    const st = memoryStorage();
    st.setItem(backupKey(S), "{not json");
    expect(readBackup(st, S)).toBeNull();
    st.setItem(backupKey(S), JSON.stringify({ v: 1, sessionId: "other", updatedAt: 1, answers: {} }));
    expect(readBackup(st, S)).toBeNull();
    st.setItem(
      backupKey(S),
      JSON.stringify({ v: 1, sessionId: S, updatedAt: 1, answers: { q1: entry(), q2: { code: 5 } } }),
    );
    expect(Object.keys(readBackup(st, S)!.answers)).toEqual(["q1"]);
  });

  it("reports storage that refuses writes", () => {
    const st = memoryStorage();
    st.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(updateBackup(st, S, { set: { q1: entry() } })).toBe(false);
  });

  it("clears one session and prunes old backups", () => {
    const st = memoryStorage();
    const now = 10 * BACKUP_MAX_AGE_MS;
    updateBackup(st, S, { set: { q1: entry() } }, now - BACKUP_MAX_AGE_MS - 1);
    updateBackup(st, "fresh", { set: { q1: entry() } }, now - 1000);
    st.setItem("exam-editor-prefs", "{}");
    pruneBackups(st, now);
    expect(st.data.has(backupKey(S))).toBe(false);
    expect(st.data.has(backupKey("fresh"))).toBe(true);
    expect(st.data.has("exam-editor-prefs")).toBe(true);
    clearBackup(st, "fresh");
    expect(st.data.has(backupKey("fresh"))).toBe(false);
  });
});

describe("backupsToRestore", () => {
  const backup = (answers: Record<string, BackupEntry>) => ({ v: 1 as const, sessionId: S, updatedAt: 0, answers });

  it("restores an edit the server never received", () => {
    const r = backupsToRestore(
      backup({ q1: entry() }),
      { q1: { lang: "python3", code: "old", revision: 1, savedAtMs: 1_000 } },
      accept,
    );
    expect(r.q1.code).toBe("print(1)");
  });

  it("restores an answer to a question with nothing saved yet", () => {
    expect(backupsToRestore(backup({ q1: entry({ baseRevision: 0 }) }), {}, accept).q1).toBeDefined();
  });

  it("skips an answer the server already holds", () => {
    const r = backupsToRestore(
      backup({ q1: entry() }),
      { q1: { lang: "python3", code: "print(1)", revision: 2, savedAtMs: 1_000 } },
      accept,
    );
    expect(r).toEqual({});
  });

  it("never lets an older local copy overwrite a newer server answer", () => {
    const r = backupsToRestore(
      backup({ q1: entry({ baseRevision: 1, editedAt: 2_000 }) }),
      { q1: { lang: "python3", code: "from another computer", revision: 3, savedAtMs: 5_000 } },
      accept,
    );
    expect(r).toEqual({});
  });

  it("keeps typing made after a save whose reply was lost", () => {
    const r = backupsToRestore(
      backup({ q1: entry({ baseRevision: 1, editedAt: 6_000, code: "later" }) }),
      { q1: { lang: "python3", code: "earlier", revision: 2, savedAtMs: 5_000 } },
      accept,
    );
    expect(r.q1.code).toBe("later");
  });

  it("skips questions that are not accepted", () => {
    expect(backupsToRestore(backup({ gone: entry() }), {}, () => false)).toEqual({});
    expect(backupsToRestore(null, {}, accept)).toEqual({});
  });
});

describe("isRetryableSaveError", () => {
  it("retries passing failures only", () => {
    expect(isRetryableSaveError("network")).toBe(true);
    expect(isRetryableSaveError("server")).toBe(true);
    expect(isRetryableSaveError("rate_limited")).toBe(true);
    expect(isRetryableSaveError("save_closed")).toBe(false);
    expect(isRetryableSaveError("code_too_long")).toBe(false);
  });
});
