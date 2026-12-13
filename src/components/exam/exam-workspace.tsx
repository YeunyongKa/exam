"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CircleAlert,
  Clock,
  Eye,
  FileCheck2,
  Flag,
  Loader2,
  Play,
  Minus,
  Moon,
  Plus,
  ListChecks,
  RotateCcw,
  Save,
  Send,
  Sun,
  WifiOff,
  X,
} from "lucide-react";
import {
  finishExam,
  getSessionTiming,
  previewLogicAnswer,
  saveAnswer,
  saveLogicAnswer,
  type PreviewLogicResult,
} from "@/lib/actions/exam-session";
import { runCode, submitAnswer } from "@/lib/actions/judge";
import type { RunResult, SubmissionView } from "@/lib/exam/judge-types";
import { RunResults, Spinner, SubmissionSummary } from "./judge-panel";
import {
  formatMemoryLimit,
  formatRemaining,
  formatTimeLimit,
  initialDrafts,
  initialLanguage,
  finishChecklist,
  remainingMs,
  starterFor,
  timerTone,
  type LanguageOption,
} from "@/lib/exam/workspace";
import { t, type Dictionary, type Locale } from "@/lib/i18n/dictionaries";
import { APP_TIME_ZONE } from "@/lib/datetime";
import { Markdown } from "@/components/markdown";
import { CodeEditor, type CodeEditorHandle, type EditorTheme } from "./code-editor";
import { LogicAnswerArea } from "./logic-pane";
import { useProctor } from "./proctor";
import { EMPTY_COUNTS, exitFullscreen, type ActivityCounts, type ProctorRules } from "@/lib/exam/proctoring";
import {
  coerceAnswer,
  emptyAnswer,
  type LogicAnswer,
  type LogicContent,
  type QuestionType,
} from "@/lib/exam/logic";
import {
  backupsToRestore,
  clearBackup,
  isRetryableSaveError,
  pruneBackups,
  readBackup,
  updateBackup,
  type BackupEntry,
} from "@/lib/exam/local-backup";

export type WorkspaceQuestion = {
  id: string;
  position: number;
  title: string;
  description: string;
  maxScore: number;
  timeLimitMs: number;
  memoryLimitKb: number;
  starterCode: unknown;
  examples: { input: string; output: string }[];
  type: QuestionType;
  /** Student-visible material of a code-logic question; null for programming questions. */
  content: LogicContent | null;
};

export type SavedAnswer = {
  languageKey: string | null;
  sourceCode: string;
  /** Answer of a code-logic question. */
  answer?: unknown;
  revision: number;
  savedAt: string;
};

/** Code-logic answers are kept as JSON text under this "language" key. */
const LOGIC_KEY = "";

export type WorkspaceProps = {
  /** exam: running session · readonly: session over · preview: teacher, nothing saved. */
  mode: "exam" | "readonly" | "preview";
  student: { name: string; code: string | null };
  exam: { title: string; courseCode: string; courseName: string };
  session: { id: string; status: string; closesAt: string; submittedAt?: string | null } | null;
  /** Database clock when the page was rendered (ISO). */
  serverNow: string;
  languages: LanguageOption[];
  questions: WorkspaceQuestion[];
  answers: Record<string, SavedAnswer>;
  exitHref: string;
  locale: Locale;
  labels: Dictionary["examWorkspace"];
  judgeLabels: Dictionary["judge"];
  logicLabels: Dictionary["logic"];
  errors: Record<string, string>;
  /** Final submission of each question, as the student may see it. */
  submissions?: Record<string, SubmissionView>;
  /** Examination rules and the counters so far (exam mode only). */
  proctor?: { rules: ProctorRules; counts: ActivityCounts };
  proctorLabels: Dictionary["proctor"];
};

type InnerProps = WorkspaceProps & {
  /** Unsaved answers found in this browser's backup, to put back into the editor. */
  restored?: Record<string, BackupEntry>;
};

const NO_RULES: ProctorRules = {
  requireFullscreen: false,
  maxTabSwitchWarnings: 0,
  maxFullscreenExits: 0,
  allowCopyPaste: true,
  allowRightClick: true,
  allowLeavePage: true,
  showWarnings: false,
};

type JudgeBusy = "run" | "all" | "submit" | null;
type PanelTab = "output" | "submission";

type SaveStatus = { state: "idle" | "saving" | "error"; error?: string; savedAt?: string };
type Baseline = { lang: string; code: string };

const FONT_SIZES = [12, 13, 14, 15, 16, 18, 20, 22, 24];
const PREFS_KEY = "exam-editor-prefs";
/** Code answers save themselves this long after the student stops typing. */
const CODE_AUTOSAVE_MS = 3000;
/** Unsaved answers are copied to this browser this long after a change. */
const BACKUP_DELAY_MS = 400;
/** Failed saves (no internet, server busy) are tried again this often. */
const RETRY_MS = 10_000;

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The examination workspace. During a running examination it first reads
 * this browser's backup of unsaved answers (only possible after the page has
 * loaded in the browser), then opens the workspace with them restored.
 */
export function ExamWorkspace(props: WorkspaceProps) {
  const { mode, session, questions, languages } = props;
  const sessionId = session?.id ?? null;
  const needsBackup = mode === "exam" && sessionId !== null;
  const [restored, setRestored] = useState<Record<string, BackupEntry> | undefined>(undefined);
  useEffect(() => {
    if (!needsBackup || !sessionId) return;
    const storage = browserStorage();
    if (storage) pruneBackups(storage);
    const backup = storage ? readBackup(storage, sessionId) : null;
    const server = Object.fromEntries(
      questions.map((q) => {
        const a = props.answers[q.id];
        if (!a) return [q.id, undefined];
        const code = q.content ? JSON.stringify(coerceAnswer(q.content, a.answer)) : a.sourceCode;
        return [
          q.id,
          { lang: q.content ? LOGIC_KEY : (a.languageKey ?? ""), code, revision: a.revision, savedAtMs: Date.parse(a.savedAt) || 0 },
        ];
      }),
    );
    const found = backupsToRestore(backup, server, (qid, e) => {
      const q = questions.find((x) => x.id === qid);
      if (!q) return false;
      if (q.content) {
        if (e.lang !== LOGIC_KEY) return false;
        try {
          JSON.parse(e.code);
          return true;
        } catch {
          return false;
        }
      }
      return languages.some((l) => l.key === e.lang);
    });
    // Entries that are not restored (already saved, or older than the server) are dropped.
    if (storage && backup) {
      const drop = Object.keys(backup.answers).filter((qid) => !found[qid]);
      if (drop.length) updateBackup(storage, sessionId, { remove: drop });
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only backup is read after hydration
    setRestored(found);
    // Read once when the workspace opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsBackup, sessionId]);

  if (needsBackup && restored === undefined) {
    return (
      <div className="flex h-dvh items-center justify-center bg-slate-100 text-slate-600" data-testid="workspace-loading">
        <Loader2 className="size-6 animate-spin" aria-hidden />
      </div>
    );
  }
  return <Workspace {...props} restored={restored} />;
}

function Workspace(props: InnerProps) {
  const { mode, languages, questions, labels: L, judgeLabels: JL, errors, session, locale } = props;
  const [index, setIndex] = useState(0);
  const question = questions[index];

  // --- Code per question and language ---
  // `initial` is computed once and only used to create each editor model;
  // after that Monaco owns the live text and `drafts` (a ref) mirrors it.
  const [initial] = useState(() => {
    const d: Record<string, Record<string, string>> = {};
    const b: Record<string, Baseline> = {};
    const l: Record<string, string> = {};
    for (const q of questions) {
      const saved = props.answers[q.id];
      const back = props.restored?.[q.id];
      if (q.content) {
        // Code-logic question: the answer is JSON, compared as text for "unsaved".
        const json = JSON.stringify(coerceAnswer(q.content, saved?.answer));
        let draft = json;
        if (back) {
          try {
            draft = JSON.stringify(coerceAnswer(q.content, JSON.parse(back.code)));
          } catch {
            // unreadable backup: keep the server answer
          }
        }
        d[q.id] = { [LOGIC_KEY]: draft };
        l[q.id] = LOGIC_KEY;
        b[q.id] = { lang: LOGIC_KEY, code: saved ? json : JSON.stringify(emptyAnswer(q.content)) };
        continue;
      }
      d[q.id] = initialDrafts(
        languages,
        q.starterCode,
        saved?.languageKey ? { language_key: saved.languageKey, source_code: saved.sourceCode } : null,
      );
      l[q.id] = initialLanguage(languages, saved?.languageKey ?? null);
      b[q.id] = { lang: l[q.id], code: d[q.id][l[q.id]] ?? "" };
      if (back && languages.some((x) => x.key === back.lang)) {
        // Unsaved code from this browser's backup; the baseline stays the server's.
        d[q.id][back.lang] = back.code;
        l[q.id] = back.lang;
      }
    }
    return { drafts: d, baselines: b, langs: l };
  });
  const drafts = useRef<Record<string, Record<string, string>>>(
    Object.fromEntries(Object.entries(initial.drafts).map(([k, v]) => [k, { ...v }])),
  );
  const baselines = useRef<Record<string, Baseline>>({ ...initial.baselines });
  const [logicAnswers, setLogicAnswers] = useState<Record<string, LogicAnswer>>(() =>
    Object.fromEntries(
      questions.filter((q) => q.content).map((q) => [q.id, JSON.parse(initial.drafts[q.id][LOGIC_KEY]) as LogicAnswer]),
    ),
  );
  const [previewResult, setPreviewResult] = useState<Record<string, PreviewLogicResult | "busy" | undefined>>({});
  const logicTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const isLogic = useCallback((qid: string) => questions.some((q) => q.id === qid && q.content), [questions]);
  const [langByQ, setLangByQ] = useState<Record<string, string>>(initial.langs);
  const langRef = useRef(langByQ);
  useEffect(() => {
    langRef.current = langByQ;
  }, [langByQ]);

  const [dirty, setDirty] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(Object.keys(props.restored ?? {}).map((qid) => [qid, true])),
  );
  const [restoredCount, setRestoredCount] = useState(() => Object.keys(props.restored ?? {}).length);
  // Server revision of each answer, so a backup knows what it was based on.
  const serverRev = useRef<Record<string, number>>(
    Object.fromEntries(Object.entries(props.answers).map(([qid, a]) => [qid, a.revision])),
  );
  const [offline, setOffline] = useState(false);
  const [status, setStatus] = useState<Record<string, SaveStatus>>(() =>
    Object.fromEntries(
      Object.entries(props.answers).map(([qid, a]) => [qid, { state: "idle", savedAt: a.savedAt } as SaveStatus]),
    ),
  );
  const [languageNote, setLanguageNote] = useState(false);

  // --- Run Code / Submit Answer ---
  const [busy, setBusy] = useState<JudgeBusy>(null);
  const [runResults, setRunResults] = useState<Record<string, RunResult>>({});
  const [submissions, setSubmissions] = useState<Record<string, SubmissionView>>(props.submissions ?? {});
  const [submitError, setSubmitError] = useState<Record<string, string | undefined>>({});
  const [useCustom, setUseCustom] = useState(false);
  const [customInput, setCustomInput] = useState<Record<string, string>>({});
  const [askSubmit, setAskSubmit] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [tab, setTab] = useState<PanelTab>(mode === "readonly" ? "submission" : "output");
  const [askReset, setAskReset] = useState(false);
  const editorHandle = useRef<CodeEditorHandle | null>(null);

  // --- Hand in the whole examination before time is up ---
  const router = useRouter();
  const [finishOpen, setFinishOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | undefined>();

  // --- Editor preferences, kept in this browser only ---
  const [theme, setTheme] = useState<EditorTheme>("light");
  const [fontSize, setFontSize] = useState(15);
  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
      /* eslint-disable react-hooks/set-state-in-effect -- restoring browser-only preferences after hydration */
      if (p.theme === "dark" || p.theme === "light") setTheme(p.theme);
      if (FONT_SIZES.includes(p.fontSize)) setFontSize(p.fontSize);
      /* eslint-enable react-hooks/set-state-in-effect */
    } catch {
      // ignore broken preferences
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ theme, fontSize }));
    } catch {
      // storage may be disabled
    }
  }, [theme, fontSize]);

  // --- Server-authoritative countdown ---
  const serverNowMs = useMemo(() => new Date(props.serverNow).getTime(), [props.serverNow]);
  const [clock, setClock] = useState<{ now: number; offset: number } | null>(null);
  // Server time - browser time, measured when the page opens and again on
  // every timing check.
  const offsetRef = useRef<number | null>(null);
  useEffect(() => {
    offsetRef.current = serverNowMs - Date.now();
    const tick = () => setClock({ now: Date.now(), offset: offsetRef.current ?? 0 });
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [serverNowMs]);

  // The teacher can give this student extra time (or reopen the session)
  // while the page is open: ask the server now and then, and right after the
  // time runs out, so the countdown follows without a reload.
  const [closesAt, setClosesAt] = useState(session?.closesAt ?? "");
  const [extendedTo, setExtendedTo] = useState<string | null>(null);
  const timingSessionId = mode === "preview" ? null : (session?.id ?? null);
  const checkTiming = useCallback(async () => {
    if (!timingSessionId) return;
    let r: Awaited<ReturnType<typeof getSessionTiming>>;
    try {
      r = await getSessionTiming({ sessionId: timingSessionId });
    } catch {
      return; // offline: try again at the next check
    }
    if (!r.ok) return;
    offsetRef.current = new Date(r.serverNow).getTime() - Date.now();
    if (mode === "readonly") {
      // Reopened by the teacher: load the page again as a running examination.
      if (r.running) router.refresh();
      return;
    }
    if (r.status !== "in_progress") return;
    setClosesAt((prev) => {
      if (new Date(r.closesAt).getTime() > new Date(prev).getTime()) {
        setExtendedTo(r.closesAt);
        return r.closesAt;
      }
      return prev;
    });
  }, [timingSessionId, mode, router]);
  useEffect(() => {
    if (!timingSessionId) return;
    const id = setInterval(() => void checkTiming(), 30_000);
    return () => clearInterval(id);
  }, [timingSessionId, checkTiming]);

  const remaining =
    session && mode === "exam"
      ? clock === null
        ? remainingMs(closesAt, serverNowMs, 0)
        : remainingMs(closesAt, clock.now, clock.offset)
      : null;
  const expired = mode === "exam" && remaining !== null && remaining <= 0;
  const editable = mode === "preview" || (mode === "exam" && !expired && !finishing);
  // While handing in, saves already running finish; nothing new starts after.
  const canSave = mode === "exam" && !expired;
  const canSaveRef = useRef(canSave);
  useEffect(() => {
    canSaveRef.current = canSave;
  }, [canSave]);

  // --- Behaviour log, tab-switch warnings, fullscreen, copy/paste rules ---
  const proctor = useProctor({
    enabled: mode === "exam" && !expired && !finishing && Boolean(props.proctor),
    sessionId: session?.id ?? null,
    rules: props.proctor?.rules ?? NO_RULES,
    initialCounts: props.proctor?.counts ?? EMPTY_COUNTS,
    questionId: question?.id,
    labels: props.proctorLabels,
  });
  // Time is up: the rules no longer apply, so give the screen back. Ask once
  // more whether the teacher has just added time.
  useEffect(() => {
    if (!expired) return;
    void exitFullscreen(document);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state changes only after the server answers
    void checkTiming();
  }, [expired, checkTiming]);

  // --- Saving ---
  const inFlight = useRef<Record<string, boolean>>({});
  const again = useRef<Record<string, boolean>>({});

  const isDirty = useCallback((qid: string) => {
    const lang = langRef.current[qid];
    const base = baselines.current[qid];
    const code = drafts.current[qid]?.[lang] ?? "";
    return !base || base.lang !== lang || base.code !== code;
  }, []);

  // --- Backup of unsaved answers in this browser (see lib/exam/local-backup) ---
  const backupPending = useRef<Set<string>>(new Set());
  const backupTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastError = useRef<Record<string, string | undefined>>({});
  const flushBackup = useCallback(() => {
    clearTimeout(backupTimer.current);
    backupTimer.current = undefined;
    const qids = [...backupPending.current];
    backupPending.current.clear();
    if (mode !== "exam" || !session || qids.length === 0) return;
    const storage = browserStorage();
    if (!storage) return;
    const set: Record<string, BackupEntry> = {};
    const remove: string[] = [];
    for (const qid of qids) {
      if (isDirty(qid)) {
        const lang = langRef.current[qid];
        set[qid] = {
          lang,
          code: drafts.current[qid]?.[lang] ?? "",
          baseRevision: serverRev.current[qid] ?? 0,
          editedAt: Date.now() + (offsetRef.current ?? 0),
        };
      } else {
        remove.push(qid);
      }
    }
    updateBackup(storage, session.id, { set, remove });
  }, [mode, session, isDirty]);
  const scheduleBackup = useCallback(
    (qid: string) => {
      if (mode !== "exam") return;
      backupPending.current.add(qid);
      if (backupTimer.current === undefined) backupTimer.current = setTimeout(flushBackup, BACKUP_DELAY_MS);
    },
    [mode, flushBackup],
  );
  useEffect(() => () => clearTimeout(backupTimer.current), []);

  const save = useCallback(
    async (qid: string): Promise<void> => {
      if (!session || !canSaveRef.current) return;
      if (inFlight.current[qid]) {
        // Saved again as soon as the running save finishes.
        again.current[qid] = true;
        return;
      }
      inFlight.current[qid] = true;
      try {
        for (;;) {
          again.current[qid] = false;
          if (!isDirty(qid) || !canSaveRef.current) break;
          const lang = langRef.current[qid];
          const code = drafts.current[qid][lang] ?? "";
          setStatus((s) => ({ ...s, [qid]: { ...s[qid], state: "saving", error: undefined } }));
          let result: Awaited<ReturnType<typeof saveAnswer>>;
          try {
            result = isLogic(qid)
              ? await saveLogicAnswer({ sessionId: session.id, questionId: qid, answer: JSON.parse(code) })
              : await saveAnswer({ sessionId: session.id, questionId: qid, languageKey: lang, sourceCode: code });
          } catch {
            result = { ok: false, error: "network" };
          }
          if (!result.ok) {
            const error = result.error;
            lastError.current[qid] = error;
            setStatus((s) => ({ ...s, [qid]: { ...s[qid], state: "error", error } }));
            break;
          }
          lastError.current[qid] = undefined;
          baselines.current[qid] = { lang, code };
          serverRev.current[qid] = result.revision;
          // Saved: the browser copy is removed (or rewritten if typing went on).
          backupPending.current.add(qid);
          flushBackup();
          const savedAt = result.savedAt;
          setStatus((s) => ({ ...s, [qid]: { state: "idle", savedAt } }));
          setDirty((d) => ({ ...d, [qid]: isDirty(qid) }));
          if (!again.current[qid]) break;
        }
      } finally {
        inFlight.current[qid] = false;
      }
    },
    [session, isDirty, isLogic, flushBackup],
  );

  const saveAllDirty = useCallback(() => {
    for (const q of questions) if (isDirty(q.id)) void save(q.id);
  }, [questions, isDirty, save]);

  const currentId = question?.id;
  const saveCurrent = useCallback(() => {
    if (currentId) void save(currentId);
  }, [currentId, save]);

  // Code-logic answers save themselves a moment after each change.
  const onLogicChange = useCallback(
    (qid: string, answer: LogicAnswer) => {
      setLogicAnswers((s) => ({ ...s, [qid]: answer }));
      setPreviewResult((r) => ({ ...r, [qid]: undefined }));
      drafts.current[qid] = { [LOGIC_KEY]: JSON.stringify(answer) };
      setDirty((d) => ({ ...d, [qid]: isDirty(qid) }));
      if (mode !== "exam") return;
      scheduleBackup(qid);
      clearTimeout(logicTimers.current[qid]);
      logicTimers.current[qid] = setTimeout(() => void save(qid), 1200);
    },
    [mode, isDirty, save, scheduleBackup],
  );
  useEffect(() => {
    const timers = logicTimers.current;
    return () => Object.values(timers).forEach(clearTimeout);
  }, []);

  // Code answers too save themselves a few seconds after the student stops typing.
  const autosaveSoon = useCallback(
    (qid: string) => {
      if (mode !== "exam") return;
      scheduleBackup(qid);
      clearTimeout(logicTimers.current[qid]);
      logicTimers.current[qid] = setTimeout(() => void save(qid), CODE_AUTOSAVE_MS);
    },
    [mode, save, scheduleBackup],
  );

  // Answers restored from this browser are sent to the server right away.
  const restoredOnOpen = useRef(Object.keys(props.restored ?? {}).length > 0);
  useEffect(() => {
    if (restoredOnOpen.current) {
      restoredOnOpen.current = false;
      saveAllDirty();
    }
  }, [saveAllDirty]);

  // Internet lost / back: show it, and resend unsaved answers when it returns.
  useEffect(() => {
    if (mode !== "exam") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only state after hydration
    setOffline(navigator.onLine === false);
    const onOnline = () => {
      setOffline(false);
      saveAllDirty();
    };
    const onOffline = () => setOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [mode, saveAllDirty]);

  // A save that failed for a passing reason (no internet, server busy) is tried again.
  useEffect(() => {
    if (mode !== "exam") return;
    const id = setInterval(() => {
      if (!canSaveRef.current || navigator.onLine === false) return;
      for (const q of questions) {
        const err = lastError.current[q.id];
        if (err !== undefined && isRetryableSaveError(err) && isDirty(q.id)) void save(q.id);
      }
    }, RETRY_MS);
    return () => clearInterval(id);
  }, [mode, questions, isDirty, save]);

  // Save when the student leaves the tab or window.
  useEffect(() => {
    if (mode !== "exam") return;
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        flushBackup();
        saveAllDirty();
      }
    };
    const onPageHide = () => flushBackup();
    const onUnload = (e: BeforeUnloadEvent) => {
      flushBackup();
      if (canSaveRef.current && questions.some((q) => isDirty(q.id))) {
        saveAllDirty();
        e.preventDefault();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [mode, questions, isDirty, saveAllDirty, flushBackup]);

  // Last save a few seconds before time is up.
  const finalSaveDone = useRef(false);
  useEffect(() => {
    // Extra time: the last save happens again before the new end.
    finalSaveDone.current = false;
  }, [closesAt]);
  useEffect(() => {
    if (mode === "exam" && remaining !== null && remaining <= 5000 && remaining > 0 && !finalSaveDone.current) {
      finalSaveDone.current = true;
      saveAllDirty();
    }
  }, [mode, remaining, saveAllDirty]);

  /**
   * Saves every unsaved answer, waits for saves that are still running, then
   * asks the database to close the session. Nothing is handed in if a save
   * fails, so no answer is lost silently.
   */
  const doFinish = async () => {
    if (!session || finishing || busy !== null) return;
    setFinishing(true);
    setFinishError(undefined);
    Object.values(logicTimers.current).forEach(clearTimeout);
    await Promise.all(questions.map((q) => save(q.id)));
    for (let i = 0; i < 50 && questions.some((q) => inFlight.current[q.id]); i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (questions.some((q) => inFlight.current[q.id] || isDirty(q.id))) {
      setFinishError("finish_save_failed");
      setFinishing(false);
      return;
    }
    // The behaviour log is only accepted while the session is running.
    await proctor.flush();
    let result: Awaited<ReturnType<typeof finishExam>>;
    try {
      result = await finishExam({ sessionId: session.id });
    } catch {
      result = { ok: false, error: "network" };
    }
    if (!result.ok) {
      setFinishError(result.error);
      setFinishing(false);
      return;
    }
    canSaveRef.current = false;
    // Handed in: nothing is left to restore on this computer.
    clearTimeout(backupTimer.current);
    backupPending.current.clear();
    const storage = browserStorage();
    if (storage) clearBackup(storage, session.id);
    void exitFullscreen(document);
    router.replace(`${props.exitHref}?submitted=1`);
    router.refresh();
  };

  if (!question) return null;
  const lang = langByQ[question.id];
  const langOption = languages.find((l) => l.key === lang) ?? languages[0];
  const st = status[question.id];
  const networkTrouble = questions.some(
    (q) => dirty[q.id] && status[q.id]?.state === "error" && status[q.id]?.error === "network",
  );

  const goTo = (i: number) => {
    if (i === index) return;
    void save(question.id);
    setAskReset(false);
    setAskSubmit(false);
    setLanguageNote(false);
    setIndex(i);
  };

  const onChange = (value: string) => {
    drafts.current[question.id][lang] = value;
    const d = isDirty(question.id);
    if (d !== Boolean(dirty[question.id])) setDirty((s) => ({ ...s, [question.id]: d }));
    autosaveSoon(question.id);
  };

  const changeLanguage = (key: string) => {
    setLangByQ((s) => ({ ...s, [question.id]: key }));
    langRef.current = { ...langRef.current, [question.id]: key };
    setDirty((s) => ({ ...s, [question.id]: isDirty(question.id) }));
    setLanguageNote(true);
    autosaveSoon(question.id);
  };

  const canRun = mode === "preview" || (mode === "exam" && !expired);
  const canSubmit = mode === "exam" && !expired && Boolean(session);

  const doRun = async (all = false) => {
    if (busy || !canRun || !langOption) return;
    const qid = question.id;
    const code = drafts.current[qid]?.[lang] ?? "";
    setBusy(all ? "all" : "run");
    setPanelOpen(true);
    setTab("output");
    let result: RunResult;
    try {
      result = await runCode({
        sessionId: mode === "exam" ? (session?.id ?? null) : null,
        questionId: qid,
        languageKey: lang,
        sourceCode: code,
        customInput: useCustom && !all ? (customInput[qid] ?? "") : null,
        allCases: all,
      });
    } catch {
      result = { ok: false, error: "network" };
    }
    setRunResults((r) => ({ ...r, [qid]: result }));
    setBusy(null);
  };

  const doSubmit = async () => {
    setAskSubmit(false);
    if (busy || !canSubmit || !session) return;
    const qid = question.id;
    const code = drafts.current[qid]?.[lang] ?? "";
    setBusy("submit");
    setPanelOpen(true);
    setTab("submission");
    setSubmitError((e) => ({ ...e, [qid]: undefined }));
    let result: Awaited<ReturnType<typeof submitAnswer>>;
    try {
      result = await submitAnswer({ sessionId: session.id, questionId: qid, languageKey: lang, sourceCode: code });
    } catch {
      result = { ok: false, error: "network" };
    }
    if (result.ok) {
      const sub = result.submission;
      setSubmissions((s) => ({ ...s, [qid]: sub }));
      // The submitted code is also stored as the latest saved answer.
      baselines.current[qid] = { lang, code };
      lastError.current[qid] = undefined;
      backupPending.current.add(qid);
      flushBackup();
      setStatus((s) => ({ ...s, [qid]: { state: "idle", savedAt: sub.submittedAt } }));
      setDirty((d) => ({ ...d, [qid]: isDirty(qid) }));
    } else {
      const error = result.error;
      setSubmitError((e) => ({ ...e, [qid]: error }));
    }
    setBusy(null);
  };

  const resetCode = () => {
    setAskReset(false);
    editorHandle.current?.setValue(starterFor(langOption, question.starterCode));
    editorHandle.current?.focus();
  };

  const timeFmt = new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: APP_TIME_ZONE,
  });

  const tone = remaining === null ? "normal" : timerTone(remaining);
  const timerClass =
    expired || tone === "danger"
      ? "bg-red-600 text-white"
      : tone === "warning"
        ? "bg-red-100 text-red-800 ring-1 ring-red-300"
        : "bg-slate-100 text-slate-900";

  return (
    <div className="flex h-dvh flex-col bg-slate-100">
      {proctor.overlay}
      {/* Header: exam, student, timer, save status */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200 bg-white px-4 py-2">
        <Link
          href={props.exitHref}
          onClick={() => saveAllDirty()}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm text-slate-600 hover:bg-slate-100"
          title={mode === "preview" ? L.backToExam : L.exit}
        >
          <ArrowLeft className="size-4" aria-hidden />
          <span className="sr-only">{mode === "preview" ? L.backToExam : L.exit}</span>
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold" data-testid="exam-title">
            {props.exam.title}
          </h1>
          <p className="truncate text-xs text-slate-500">
            {props.exam.courseCode} {props.exam.courseName}
          </p>
        </div>
        <div className="text-right leading-tight" data-testid="student-info">
          <p className="text-sm font-medium">{props.student.name}</p>
          {props.student.code ? <p className="text-xs text-slate-500">{props.student.code}</p> : null}
        </div>
        {proctor.chip}
        {mode === "exam" && session ? (
          <div
            className={`flex items-center gap-2 rounded-md px-3 py-1.5 font-mono text-lg font-semibold tabular-nums ${timerClass}`}
            role="timer"
            aria-live="off"
            aria-label={L.timeLeft}
            data-testid="timer"
          >
            <Clock className="size-4" aria-hidden />
            {expired ? L.timeUp : formatRemaining(remaining ?? 0)}
          </div>
        ) : mode === "preview" ? (
          <span className="inline-flex items-center gap-1 rounded-md bg-violet-100 px-3 py-1.5 text-sm font-medium text-violet-800">
            <Eye className="size-4" aria-hidden />
            {L.preview}
          </span>
        ) : null}
        {mode === "exam" && session && !expired ? (
          <button
            type="button"
            onClick={() => {
              setFinishError(undefined);
              setFinishOpen(true);
            }}
            disabled={finishing || busy !== null}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            data-testid="finish-button"
          >
            <Flag className="size-4" aria-hidden />
            {L.finishExam}
          </button>
        ) : null}
      </header>

      {finishOpen && mode === "exam" && session && !expired ? (
        <FinishDialog
          labels={L}
          errors={errors}
          checklist={finishChecklist(
            questions.map((q, i) => ({
              n: i + 1,
              isCode: !q.content,
              saved: Boolean(status[q.id]?.savedAt),
              dirty: Boolean(dirty[q.id]),
              savedAt: status[q.id]?.savedAt ?? null,
              submittedAt: submissions[q.id]?.submittedAt ?? null,
            })),
          )}
          remaining={remaining === null ? null : formatRemaining(remaining)}
          finishing={finishing}
          error={finishError}
          onCancel={() => setFinishOpen(false)}
          onConfirm={() => void doFinish()}
        />
      ) : null}

      {mode === "preview" ? (
        <p className="border-b border-violet-200 bg-violet-50 px-4 py-1.5 text-sm text-violet-900">{L.previewNote}</p>
      ) : mode === "readonly" ? (
        <p className="border-b border-slate-200 bg-slate-50 px-4 py-1.5 text-sm text-slate-700" data-testid="readonly-note">
          {session?.status === "submitted" && session.submittedAt
            ? t(L.submittedNote, { time: timeFmt.format(new Date(session.submittedAt)) })
            : L.readOnlyNote}
        </p>
      ) : expired ? (
        <p role="alert" className="border-b border-red-700 bg-red-600 px-4 py-1.5 text-sm font-semibold text-white" data-testid="time-up">
          {L.timeUpNote}
        </p>
      ) : extendedTo ? (
        <p role="status" className="flex items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-1.5 text-sm font-medium text-emerald-900" data-testid="time-extended">
          <span>{t(L.timeExtended, { time: timeFmt.format(new Date(extendedTo)) })}</span>
          <button type="button" className="text-xs text-emerald-800 underline" onClick={() => setExtendedTo(null)}>
            {L.dismiss}
          </button>
        </p>
      ) : null}

      {proctor.unsupportedNote}

      {mode === "exam" && !expired && (offline || networkTrouble) ? (
        <p
          role="alert"
          className="flex items-center gap-2 border-b border-red-300 bg-red-600 px-4 py-2 text-sm font-medium text-white"
          data-testid="offline-banner"
        >
          <WifiOff className="size-4 shrink-0" aria-hidden />
          {L.offlineBanner}
        </p>
      ) : null}
      {mode === "exam" && restoredCount > 0 ? (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-blue-200 bg-blue-50 px-4 py-1.5 text-sm text-blue-900"
          data-testid="restored-note"
        >
          <RotateCcw className="size-4 shrink-0" aria-hidden />
          <span className="flex-1">{t(L.restoredNote, { n: restoredCount })}</span>
          <button
            type="button"
            onClick={() => setRestoredCount(0)}
            className="rounded p-1 hover:bg-blue-100"
            aria-label={L.dismiss}
            title={L.dismiss}
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Question navigation */}
        <nav
          aria-label={L.questions}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-200 bg-white p-2 lg:w-16 lg:flex-col lg:overflow-y-auto lg:border-r lg:border-b-0"
        >
          {questions.map((q, i) => {
            const saved = Boolean(status[q.id]?.savedAt);
            const submitted = Boolean(submissions[q.id]);
            const active = i === index;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => goTo(i)}
                aria-current={active ? "step" : undefined}
                title={`${t(L.question, { n: i + 1 })} · ${submitted ? JL.submittedBadge : saved ? L.answered : L.notAnswered}`}
                className={`relative flex size-11 shrink-0 items-center justify-center rounded-md text-sm font-semibold ${
                  active ? "bg-brand-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
                data-testid={`nav-q${i + 1}`}
              >
                {i + 1}
                {saved ? (
                  <span
                    className={`absolute top-1 right-1 size-2 rounded-full ${dirty[q.id] ? "bg-amber-400" : "bg-emerald-500"}`}
                    aria-hidden
                  />
                ) : null}
                {submitted ? (
                  <FileCheck2
                    className={`absolute bottom-0.5 left-0.5 size-3.5 ${active ? "text-white" : "text-brand-700"}`}
                    aria-hidden
                    data-testid={`nav-submitted-q${i + 1}`}
                  />
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* Question */}
        <section
          className="min-h-0 shrink-0 overflow-y-auto border-b border-slate-200 bg-white p-5 lg:w-[38%] lg:border-r lg:border-b-0"
          aria-labelledby="question-title"
        >
          <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{t(L.question, { n: index + 1 })}</p>
          <h2 id="question-title" className="mt-1 text-lg font-semibold" data-testid="question-title">
            {question.title}
          </h2>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-brand-50 px-2 py-0.5 font-medium text-brand-800" data-testid="question-points">
              {t(L.points, { n: question.maxScore })}
            </span>
            {question.content ? (
              <span className="rounded-full bg-violet-100 px-2 py-0.5 text-violet-800" data-testid="question-type">
                {props.logicLabels.typeShort[question.type]}
              </span>
            ) : (
              <>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
                  {L.timeLimit} {formatTimeLimit(question.timeLimitMs)}
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
                  {L.memoryLimit} {formatMemoryLimit(question.memoryLimitKb)}
                </span>
              </>
            )}
          </div>
          {question.description ? (
            <Markdown className="mt-4 text-slate-800">{question.description}</Markdown>
          ) : null}

          {question.content ? null : (
          <>
          <h3 className="mt-6 text-sm font-semibold">{L.examples}</h3>
          {question.examples.length === 0 ? (
            <p className="mt-1 text-sm text-slate-500">{L.noExamples}</p>
          ) : (
            <div className="mt-2 space-y-3" data-testid="examples">
              {question.examples.map((ex, i) => (
                <div key={i} className="rounded-md border border-slate-200">
                  <p className="border-b border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600">
                    {t(L.example, { n: i + 1 })}
                  </p>
                  <div className="grid gap-px bg-slate-200 sm:grid-cols-2">
                    <div className="bg-white p-2">
                      <p className="text-xs text-slate-500">{L.input}</p>
                      <pre className="mt-1 overflow-x-auto font-mono text-xs whitespace-pre">{ex.input || " "}</pre>
                    </div>
                    <div className="bg-white p-2">
                      <p className="text-xs text-slate-500">{L.output}</p>
                      <pre className="mt-1 overflow-x-auto font-mono text-xs whitespace-pre">{ex.output}</pre>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          </>
          )}
        </section>

        {question.content ? (
          <LogicSection
            key={question.id}
            question={question}
            content={question.content}
            answer={logicAnswers[question.id]}
            onChange={(a) => onLogicChange(question.id, a)}
            mode={mode}
            editable={editable}
            fontSize={fontSize}
            labels={props.logicLabels}
            submission={submissions[question.id]}
            seed={session?.id ?? "preview"}
            preview={previewResult[question.id]}
            onCheck={async () => {
              const qid = question.id;
              setPreviewResult((r) => ({ ...r, [qid]: "busy" }));
              let res: PreviewLogicResult;
              try {
                res = await previewLogicAnswer({ questionId: qid, answer: logicAnswers[qid] });
              } catch {
                res = { ok: false, error: "network" };
              }
              setPreviewResult((r) => ({ ...r, [qid]: res }));
            }}
            errors={errors}
            toolbar={
              mode === "exam" ? (
                <>
                  <SaveIndicator status={st} dirty={Boolean(dirty[question.id])} labels={L} errors={errors} timeFmt={timeFmt} />
                  <button
                    type="button"
                    onClick={saveCurrent}
                    disabled={!canSave || st?.state === "saving"}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                    data-testid="save-button"
                  >
                    <Save className="size-4" aria-hidden />
                    {L.save}
                  </button>
                </>
              ) : null
            }
            fontControls={
              <div className="flex items-center rounded-md border border-slate-300" role="group" aria-label={L.fontSize}>
                <button
                  type="button"
                  className="px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:text-slate-300"
                  onClick={() => setFontSize((f) => FONT_SIZES[Math.max(0, FONT_SIZES.indexOf(f) - 1)])}
                  disabled={fontSize === FONT_SIZES[0]}
                  title={L.fontSize}
                >
                  <Minus className="size-3.5" aria-hidden />
                  <span className="sr-only">−</span>
                </button>
                <span className="w-7 text-center text-xs tabular-nums">{fontSize}</span>
                <button
                  type="button"
                  className="px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:text-slate-300"
                  onClick={() =>
                    setFontSize((f) => FONT_SIZES[Math.min(FONT_SIZES.length - 1, FONT_SIZES.indexOf(f) + 1)])
                  }
                  disabled={fontSize === FONT_SIZES[FONT_SIZES.length - 1]}
                  title={L.fontSize}
                >
                  <Plus className="size-3.5" aria-hidden />
                  <span className="sr-only">+</span>
                </button>
              </div>
            }
          />
        ) : (
        /* Editor */
        <section className="flex min-h-[420px] min-w-0 flex-1 flex-col" aria-label="Code editor">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
            <label className="flex items-center gap-1.5 text-sm">
              <span className="text-slate-600">{L.language}</span>
              <select
                value={lang}
                onChange={(e) => changeLanguage(e.target.value)}
                disabled={!editable || languages.length < 2}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
                data-testid="language-select"
              >
                {languages.map((l) => (
                  <option key={l.key} value={l.key}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center rounded-md border border-slate-300" role="group" aria-label={L.fontSize}>
              <button
                type="button"
                className="px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:text-slate-300"
                onClick={() => setFontSize((f) => FONT_SIZES[Math.max(0, FONT_SIZES.indexOf(f) - 1)])}
                disabled={fontSize === FONT_SIZES[0]}
                title={L.fontSize}
              >
                <Minus className="size-3.5" aria-hidden />
                <span className="sr-only">−</span>
              </button>
              <span className="w-7 text-center text-xs tabular-nums">{fontSize}</span>
              <button
                type="button"
                className="px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:text-slate-300"
                onClick={() =>
                  setFontSize((f) => FONT_SIZES[Math.min(FONT_SIZES.length - 1, FONT_SIZES.indexOf(f) + 1)])
                }
                disabled={fontSize === FONT_SIZES[FONT_SIZES.length - 1]}
                title={L.fontSize}
              >
                <Plus className="size-3.5" aria-hidden />
                <span className="sr-only">+</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setTheme((th) => (th === "dark" ? "light" : "dark"))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-sm text-slate-700 hover:bg-slate-100"
              title={L.theme}
              data-testid="theme-toggle"
            >
              {theme === "dark" ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
              {theme === "dark" ? L.themeLight : L.themeDark}
            </button>

            {editable ? (
              askReset ? (
                <span className="inline-flex items-center gap-1 text-sm">
                  <span className="text-slate-700">{L.resetConfirm}</span>
                  <button type="button" onClick={resetCode} className="rounded-md bg-red-700 px-2 py-1 text-white">
                    {L.resetCode}
                  </button>
                  <button type="button" onClick={() => setAskReset(false)} className="rounded-md px-2 py-1 text-slate-700 hover:bg-slate-100">
                    ✕
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setAskReset(true)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm text-slate-700 hover:bg-slate-100"
                >
                  <RotateCcw className="size-4" aria-hidden />
                  {L.resetCode}
                </button>
              )
            ) : null}

            <div className="ml-auto flex flex-wrap items-center gap-2">
              {canRun ? (
                <button
                  type="button"
                  onClick={() => void doRun(false)}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700 px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                  data-testid="run-button"
                  title="Ctrl/⌘+Enter"
                >
                  {busy === "run" ? <Spinner /> : <Play className="size-4" aria-hidden />}
                  {busy === "run" ? JL.running : JL.run}
                </button>
              ) : null}
              {mode === "preview" ? (
                <button
                  type="button"
                  onClick={() => void doRun(true)}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-md bg-violet-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-800 disabled:opacity-50"
                  data-testid="run-all-button"
                  title={JL.runAllNote}
                >
                  {busy === "all" ? <Spinner /> : <ListChecks className="size-4" aria-hidden />}
                  {JL.runAll}
                </button>
              ) : null}
              {canSubmit ? (
                askSubmit ? (
                  <span className="inline-flex flex-wrap items-center gap-1 text-sm" data-testid="submit-confirm">
                    <span className="text-slate-700">{JL.submitConfirm}</span>
                    <button
                      type="button"
                      onClick={() => void doSubmit()}
                      className="rounded-md bg-brand-700 px-2 py-1 font-medium text-white"
                      data-testid="submit-yes"
                    >
                      {JL.submitYes}
                    </button>
                    <button type="button" onClick={() => setAskSubmit(false)} className="rounded-md px-2 py-1 text-slate-700 hover:bg-slate-100">
                      {JL.cancel}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAskSubmit(true)}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1.5 rounded-md bg-brand-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-50"
                    data-testid="submit-button"
                  >
                    {busy === "submit" ? <Spinner /> : <Send className="size-4" aria-hidden />}
                    {busy === "submit" ? JL.submitting : JL.submit}
                  </button>
                )
              ) : null}
              {mode === "exam" ? (
                <>
                  <SaveIndicator status={st} dirty={Boolean(dirty[question.id])} labels={L} errors={errors} timeFmt={timeFmt} />
                  <button
                    type="button"
                    onClick={saveCurrent}
                    disabled={!canSave || st?.state === "saving"}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                    data-testid="save-button"
                  >
                    <Save className="size-4" aria-hidden />
                    {L.save}
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {languageNote ? (
            <p className="border-b border-blue-200 bg-blue-50 px-3 py-1 text-xs text-blue-900">{L.switchLanguageNote}</p>
          ) : null}

          <div className="min-h-0 flex-1" data-testid="editor">
            {langOption ? (
              <CodeEditor
                path={`file:///${question.id}/main.${langOption.key}`}
                language={langOption.monaco}
                defaultValue={initial.drafts[question.id][langOption.key] ?? ""}
                onChange={onChange}
                onSave={saveCurrent}
                onBlur={saveCurrent}
                onRun={canRun ? () => void doRun(false) : undefined}
                readOnly={!editable}
                theme={theme}
                fontSize={fontSize}
                loadingLabel={L.loadingEditor}
                ariaLabel={`${t(L.question, { n: index + 1 })}: ${question.title}`}
                handleRef={editorHandle}
              />
            ) : null}
          </div>

          <section
            className={`flex shrink-0 flex-col border-t border-slate-200 bg-slate-50 ${panelOpen ? "h-[38%] min-h-48" : ""}`}
            aria-label={JL.output}
            data-testid="judge-panel"
          >
            <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-white px-2 py-1">
              <div role="tablist" className="flex gap-1">
                {mode !== "readonly" ? (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "output"}
                    onClick={() => {
                      setTab("output");
                      setPanelOpen(true);
                    }}
                    className={`rounded px-2 py-1 text-sm ${tab === "output" ? "bg-slate-100 font-medium text-slate-900" : "text-slate-600 hover:bg-slate-50"}`}
                    data-testid="tab-output"
                  >
                    {JL.output}
                  </button>
                ) : null}
                {mode !== "preview" ? (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "submission"}
                    onClick={() => {
                      setTab("submission");
                      setPanelOpen(true);
                    }}
                    className={`rounded px-2 py-1 text-sm ${tab === "submission" ? "bg-slate-100 font-medium text-slate-900" : "text-slate-600 hover:bg-slate-50"}`}
                    data-testid="tab-submission"
                  >
                    {JL.submission}
                    {submissions[question.id] ? <FileCheck2 className="ml-1 inline size-3.5 text-brand-700" aria-hidden /> : null}
                  </button>
                ) : null}
              </div>
              {tab === "output" && canRun ? (
                <label className="ml-2 inline-flex items-center gap-1.5 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={useCustom}
                    onChange={(e) => {
                      setUseCustom(e.target.checked);
                      setPanelOpen(true);
                    }}
                    data-testid="custom-input-toggle"
                  />
                  {JL.customInput}
                </label>
              ) : null}
              <button
                type="button"
                onClick={() => setPanelOpen((o) => !o)}
                className="ml-auto rounded px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
              >
                {panelOpen ? JL.hidePanel : JL.showPanel}
              </button>
            </div>
            {panelOpen ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {tab === "output" ? (
                  <div className="space-y-3">
                    {useCustom && canRun ? (
                      <textarea
                        value={customInput[question.id] ?? ""}
                        onChange={(e) => setCustomInput((c) => ({ ...c, [question.id]: e.target.value }))}
                        placeholder={JL.customInputPlaceholder}
                        rows={3}
                        spellCheck={false}
                        className="block w-full rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                        data-testid="custom-input"
                      />
                    ) : null}
                    {busy === "run" || busy === "all" ? (
                      <p className="inline-flex items-center gap-1.5 text-sm text-slate-600">
                        <Spinner />
                        {JL.running}
                      </p>
                    ) : runResults[question.id] ? (
                      <RunResults result={runResults[question.id]} L={JL} errors={errors} />
                    ) : (
                      <p className="text-sm text-slate-500">{JL.noRunYet}</p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {busy === "submit" ? (
                      <p className="inline-flex items-center gap-1.5 text-sm text-slate-600">
                        <Spinner />
                        {JL.submitting}
                      </p>
                    ) : null}
                    {submitError[question.id] ? (
                      <p role="alert" className="text-sm text-red-700" data-testid="submit-error">
                        {errors[submitError[question.id]!] ?? errors.server}
                      </p>
                    ) : null}
                    <SubmissionSummary submission={submissions[question.id]} L={JL} timeFmt={timeFmt} />
                  </div>
                )}
              </div>
            ) : null}
          </section>

          <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-500">
            <span>{L.shortcuts}</span>
            {mode !== "preview" ? <span className="text-slate-400">{L.nextPhaseNote}</span> : null}
          </footer>
        </section>
        )}
      </div>
    </div>
  );
}

function SaveIndicator({
  status,
  dirty,
  labels: L,
  errors,
  timeFmt,
}: {
  status: SaveStatus | undefined;
  dirty: boolean;
  labels: Dictionary["examWorkspace"];
  errors: Record<string, string>;
  timeFmt: Intl.DateTimeFormat;
}) {
  let content;
  if (status?.state === "saving") {
    content = (
      <span className="inline-flex items-center gap-1 text-slate-600">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {L.saving}
      </span>
    );
  } else if (status?.state === "error" && status.error === "network" && dirty) {
    content = (
      <span className="inline-flex items-center gap-1 font-medium text-red-700" title={L.savedLocallyHint}>
        <WifiOff className="size-4" aria-hidden />
        {L.savedLocally}
      </span>
    );
  } else if (status?.state === "error") {
    content = (
      <span className="inline-flex items-center gap-1 text-red-700" title={errors[status.error ?? "server"] ?? errors.server}>
        <CircleAlert className="size-4" aria-hidden />
        {L.saveFailed}: {errors[status.error ?? "server"] ?? errors.server}
      </span>
    );
  } else if (dirty) {
    content = (
      <span className="inline-flex items-center gap-1 font-medium text-red-700">
        <AlertTriangle className="size-4" aria-hidden />
        {L.unsaved}
      </span>
    );
  } else if (status?.savedAt) {
    content = (
      <span className="inline-flex items-center gap-1 text-emerald-700">
        <Check className="size-4" aria-hidden />
        {t(L.saved, { time: timeFmt.format(new Date(status.savedAt)) })}
      </span>
    );
  } else {
    content = <span className="text-slate-500">{L.neverSaved}</span>;
  }
  return (
    <span className="text-xs" role="status" aria-live="polite" data-testid="save-status">
      {content}
    </span>
  );
}

function LogicSection({
  question,
  content,
  answer,
  onChange,
  mode,
  editable,
  fontSize,
  labels: LL,
  submission,
  preview,
  onCheck,
  errors,
  toolbar,
  fontControls,
  seed,
}: {
  question: WorkspaceQuestion;
  content: LogicContent;
  answer: LogicAnswer;
  onChange: (a: LogicAnswer) => void;
  mode: WorkspaceProps["mode"];
  editable: boolean;
  fontSize: number;
  labels: Dictionary["logic"];
  submission: SubmissionView | undefined;
  preview: PreviewLogicResult | "busy" | undefined;
  onCheck: () => void;
  errors: Record<string, string>;
  toolbar: React.ReactNode;
  fontControls: React.ReactNode;
  seed: string;
}) {
  const manual = content.type === "essay";
  return (
    <section
      className="flex min-h-[420px] min-w-0 flex-1 flex-col"
      aria-label={LL.typeShort[question.type]}
      data-testid="logic-pane"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
        {content.language ? (
          <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">{content.language}</span>
        ) : null}
        {fontControls}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {mode === "preview" && !manual ? (
            <button
              type="button"
              onClick={onCheck}
              disabled={preview === "busy"}
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-800 disabled:opacity-50"
              data-testid="logic-check"
            >
              {preview === "busy" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ListChecks className="size-4" aria-hidden />}
              {preview === "busy" ? LL.checking : LL.check}
            </button>
          ) : null}
          {toolbar}
        </div>
      </div>
      {mode === "exam" ? (
        <p className="border-b border-blue-200 bg-blue-50 px-3 py-1 text-xs text-blue-900">
          {manual ? LL.essaySaveNote : `${LL.autoSaveNote} ${LL.scoreAfterNote}`}
        </p>
      ) : null}
      {preview && preview !== "busy" ? (
        <p
          role="status"
          className={`border-b px-3 py-1.5 text-sm ${preview.ok ? "border-violet-200 bg-violet-50 text-violet-900" : "border-red-200 bg-red-50 text-red-800"}`}
          data-testid="logic-check-result"
        >
          {preview.ok
            ? t(LL.checkResult, { score: preview.score, max: preview.maxScore, correct: preview.correct, total: preview.total })
            : (errors[preview.error] ?? errors.server)}
        </p>
      ) : null}
      {mode === "readonly" ? (
        <p className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-sm text-slate-800" data-testid="logic-result">
          {!submission
            ? LL.notAnswered
            : submission.scoresVisible && submission.score !== null
              ? t(LL.result, { score: submission.score, max: submission.maxScore })
              : submission.scoresVisible && manual
                ? LL.waitingForTeacher
                : LL.resultHidden}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-4">
        {answer ? (
          <LogicAnswerArea
            content={content}
            answer={answer}
            onChange={onChange}
            editable={editable}
            fontSize={fontSize}
            labels={LL}
            seed={`${seed}:${question.id}`}
          />
        ) : null}
      </div>
    </section>
  );
}

function FinishDialog(props: {
  labels: Dictionary["examWorkspace"];
  errors: Record<string, string>;
  checklist: ReturnType<typeof finishChecklist>;
  remaining: string | null;
  finishing: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { labels: L, checklist, finishing } = props;
  const list = (ns: number[]) => ns.map((n) => t(L.question, { n })).join(", ");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !finishing) props.onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finishing, props]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="finish-title"
        className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl"
        data-testid="finish-dialog"
      >
        <h2 id="finish-title" className="flex items-center gap-2 text-lg font-semibold">
          <Flag className="size-5 text-emerald-700" aria-hidden />
          {L.finishTitle}
        </h2>
        {props.remaining ? (
          <p className="mt-1 text-sm text-slate-600">{t(L.finishTimeLeft, { time: props.remaining })}</p>
        ) : null}
        <div className="mt-4 space-y-2 text-sm">
          {checklist.unanswered.length > 0 ? (
            <p className="flex gap-2 rounded-md border border-red-300 bg-red-50 p-2 font-medium text-red-800" data-testid="finish-unanswered">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{t(L.finishUnanswered, { n: checklist.unanswered.length, list: list(checklist.unanswered) })}</span>
            </p>
          ) : null}
          {checklist.notSubmitted.length > 0 ? (
            <p className="flex gap-2 rounded-md border border-red-300 bg-red-50 p-2 font-medium text-red-800" data-testid="finish-not-submitted">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{t(L.finishNotSubmitted, { n: checklist.notSubmitted.length, list: list(checklist.notSubmitted) })}</span>
            </p>
          ) : null}
          {checklist.unanswered.length === 0 && checklist.notSubmitted.length === 0 ? (
            <p className="flex gap-2 rounded-md bg-emerald-50 p-2 text-emerald-900" data-testid="finish-all-done">
              <Check className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{L.finishAllDone}</span>
            </p>
          ) : null}
          <p className="text-slate-700">{L.finishWarning}</p>
          {props.error ? (
            <p role="alert" className="flex gap-2 rounded-md border border-red-300 bg-red-50 p-2 font-medium text-red-800" data-testid="finish-error">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>{props.errors[props.error] ?? props.errors.server}</span>
            </p>
          ) : null}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={props.onCancel}
            disabled={finishing}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
            data-testid="finish-cancel"
          >
            {L.finishCancel}
          </button>
          <button
            type="button"
            onClick={props.onConfirm}
            disabled={finishing}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            data-testid="finish-confirm"
          >
            {finishing ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Flag className="size-4" aria-hidden />}
            {finishing ? L.finishing : L.finishConfirm}
          </button>
        </div>
      </div>
    </div>
  );
}
