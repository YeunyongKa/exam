"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CircleAlert,
  Clock,
  Eye,
  Loader2,
  Minus,
  Moon,
  Plus,
  RotateCcw,
  Save,
  Sun,
} from "lucide-react";
import { saveAnswer } from "@/lib/actions/exam-session";
import {
  formatMemoryLimit,
  formatRemaining,
  formatTimeLimit,
  initialDrafts,
  initialLanguage,
  remainingMs,
  starterFor,
  timerTone,
  type LanguageOption,
} from "@/lib/exam/workspace";
import { t, type Dictionary, type Locale } from "@/lib/i18n/dictionaries";
import { APP_TIME_ZONE } from "@/lib/datetime";
import { Markdown } from "@/components/markdown";
import { CodeEditor, type CodeEditorHandle, type EditorTheme } from "./code-editor";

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
};

export type SavedAnswer = { languageKey: string; sourceCode: string; revision: number; savedAt: string };

export type WorkspaceProps = {
  /** exam: running session · readonly: session over · preview: teacher, nothing saved. */
  mode: "exam" | "readonly" | "preview";
  student: { name: string; code: string | null };
  exam: { title: string; courseCode: string; courseName: string };
  session: { id: string; status: string; closesAt: string } | null;
  /** Database clock when the page was rendered (ISO). */
  serverNow: string;
  languages: LanguageOption[];
  questions: WorkspaceQuestion[];
  answers: Record<string, SavedAnswer>;
  exitHref: string;
  locale: Locale;
  labels: Dictionary["examWorkspace"];
  errors: Record<string, string>;
};

type SaveStatus = { state: "idle" | "saving" | "error"; error?: string; savedAt?: string };
type Baseline = { lang: string; code: string };

const FONT_SIZES = [12, 13, 14, 15, 16, 18, 20, 22, 24];
const PREFS_KEY = "exam-editor-prefs";

export function ExamWorkspace(props: WorkspaceProps) {
  const { mode, languages, questions, labels: L, errors, session, locale } = props;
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
      d[q.id] = initialDrafts(
        languages,
        q.starterCode,
        saved ? { language_key: saved.languageKey, source_code: saved.sourceCode } : null,
      );
      l[q.id] = initialLanguage(languages, saved?.languageKey);
      b[q.id] = { lang: l[q.id], code: d[q.id][l[q.id]] ?? "" };
    }
    return { drafts: d, baselines: b, langs: l };
  });
  const drafts = useRef<Record<string, Record<string, string>>>(
    Object.fromEntries(Object.entries(initial.drafts).map(([k, v]) => [k, { ...v }])),
  );
  const baselines = useRef<Record<string, Baseline>>({ ...initial.baselines });
  const [langByQ, setLangByQ] = useState<Record<string, string>>(initial.langs);
  const langRef = useRef(langByQ);
  useEffect(() => {
    langRef.current = langByQ;
  }, [langByQ]);

  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<Record<string, SaveStatus>>(() =>
    Object.fromEntries(
      Object.entries(props.answers).map(([qid, a]) => [qid, { state: "idle", savedAt: a.savedAt } as SaveStatus]),
    ),
  );
  const [languageNote, setLanguageNote] = useState(false);
  const [askReset, setAskReset] = useState(false);
  const editorHandle = useRef<CodeEditorHandle | null>(null);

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
  useEffect(() => {
    // Server time - browser time, measured once when the page opens.
    const offset = serverNowMs - Date.now();
    const tick = () => setClock({ now: Date.now(), offset });
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [serverNowMs]);
  const remaining =
    session && mode === "exam"
      ? clock === null
        ? remainingMs(session.closesAt, serverNowMs, 0)
        : remainingMs(session.closesAt, clock.now, clock.offset)
      : null;
  const expired = mode === "exam" && remaining !== null && remaining <= 0;
  const editable = mode === "preview" || (mode === "exam" && !expired);
  const canSave = mode === "exam" && !expired;
  const canSaveRef = useRef(canSave);
  useEffect(() => {
    canSaveRef.current = canSave;
  }, [canSave]);

  // --- Saving ---
  const inFlight = useRef<Record<string, boolean>>({});
  const again = useRef<Record<string, boolean>>({});

  const isDirty = useCallback((qid: string) => {
    const lang = langRef.current[qid];
    const base = baselines.current[qid];
    const code = drafts.current[qid]?.[lang] ?? "";
    return !base || base.lang !== lang || base.code !== code;
  }, []);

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
            result = await saveAnswer({ sessionId: session.id, questionId: qid, languageKey: lang, sourceCode: code });
          } catch {
            result = { ok: false, error: "network" };
          }
          if (!result.ok) {
            const error = result.error;
            setStatus((s) => ({ ...s, [qid]: { ...s[qid], state: "error", error } }));
            break;
          }
          baselines.current[qid] = { lang, code };
          const savedAt = result.savedAt;
          setStatus((s) => ({ ...s, [qid]: { state: "idle", savedAt } }));
          setDirty((d) => ({ ...d, [qid]: isDirty(qid) }));
          if (!again.current[qid]) break;
        }
      } finally {
        inFlight.current[qid] = false;
      }
    },
    [session, isDirty],
  );

  const saveAllDirty = useCallback(() => {
    for (const q of questions) if (isDirty(q.id)) void save(q.id);
  }, [questions, isDirty, save]);

  const currentId = question?.id;
  const saveCurrent = useCallback(() => {
    if (currentId) void save(currentId);
  }, [currentId, save]);

  // Save when the student leaves the tab or window.
  useEffect(() => {
    if (mode !== "exam") return;
    const onHide = () => {
      if (document.visibilityState === "hidden") saveAllDirty();
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (canSaveRef.current && questions.some((q) => isDirty(q.id))) {
        saveAllDirty();
        e.preventDefault();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [mode, questions, isDirty, saveAllDirty]);

  // Last save a few seconds before time is up.
  const finalSaveDone = useRef(false);
  useEffect(() => {
    if (mode === "exam" && remaining !== null && remaining <= 5000 && remaining > 0 && !finalSaveDone.current) {
      finalSaveDone.current = true;
      saveAllDirty();
    }
  }, [mode, remaining, saveAllDirty]);

  if (!question) return null;
  const lang = langByQ[question.id];
  const langOption = languages.find((l) => l.key === lang) ?? languages[0];
  const st = status[question.id];

  const goTo = (i: number) => {
    if (i === index) return;
    void save(question.id);
    setAskReset(false);
    setLanguageNote(false);
    setIndex(i);
  };

  const onChange = (value: string) => {
    drafts.current[question.id][lang] = value;
    const d = isDirty(question.id);
    if (d !== Boolean(dirty[question.id])) setDirty((s) => ({ ...s, [question.id]: d }));
  };

  const changeLanguage = (key: string) => {
    setLangByQ((s) => ({ ...s, [question.id]: key }));
    langRef.current = { ...langRef.current, [question.id]: key };
    setDirty((s) => ({ ...s, [question.id]: isDirty(question.id) }));
    setLanguageNote(true);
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
        ? "bg-amber-100 text-amber-900 ring-1 ring-amber-300"
        : "bg-slate-100 text-slate-900";

  return (
    <div className="flex h-dvh flex-col bg-slate-100">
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
      </header>

      {mode === "preview" ? (
        <p className="border-b border-violet-200 bg-violet-50 px-4 py-1.5 text-sm text-violet-900">{L.previewNote}</p>
      ) : mode === "readonly" ? (
        <p className="border-b border-slate-200 bg-slate-50 px-4 py-1.5 text-sm text-slate-700" data-testid="readonly-note">
          {L.readOnlyNote}
        </p>
      ) : expired ? (
        <p role="alert" className="border-b border-red-200 bg-red-50 px-4 py-1.5 text-sm font-medium text-red-800" data-testid="time-up">
          {L.timeUpNote}
        </p>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Question navigation */}
        <nav
          aria-label={L.questions}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-200 bg-white p-2 lg:w-16 lg:flex-col lg:overflow-y-auto lg:border-r lg:border-b-0"
        >
          {questions.map((q, i) => {
            const saved = Boolean(status[q.id]?.savedAt);
            const active = i === index;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => goTo(i)}
                aria-current={active ? "step" : undefined}
                title={`${t(L.question, { n: i + 1 })} · ${saved ? L.answered : L.notAnswered}`}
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
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
              {L.timeLimit} {formatTimeLimit(question.timeLimitMs)}
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
              {L.memoryLimit} {formatMemoryLimit(question.memoryLimitKb)}
            </span>
          </div>
          {question.description ? (
            <Markdown className="mt-4 text-slate-800">{question.description}</Markdown>
          ) : null}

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
        </section>

        {/* Editor */}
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

            <div className="ml-auto flex items-center gap-2">
              {mode === "exam" ? (
                <>
                  <SaveIndicator status={st} dirty={Boolean(dirty[question.id])} labels={L} errors={errors} timeFmt={timeFmt} />
                  <button
                    type="button"
                    onClick={saveCurrent}
                    disabled={!canSave || st?.state === "saving"}
                    className="inline-flex items-center gap-1.5 rounded-md bg-brand-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-800 disabled:bg-brand-700/50"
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
                readOnly={!editable}
                theme={theme}
                fontSize={fontSize}
                loadingLabel={L.loadingEditor}
                ariaLabel={`${t(L.question, { n: index + 1 })}: ${question.title}`}
                handleRef={editorHandle}
              />
            ) : null}
          </div>

          <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-500">
            <span>{L.shortcuts}</span>
            {mode !== "preview" ? <span className="text-slate-400">{L.nextPhaseNote}</span> : null}
          </footer>
        </section>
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
  } else if (status?.state === "error") {
    content = (
      <span className="inline-flex items-center gap-1 text-red-700" title={errors[status.error ?? "server"] ?? errors.server}>
        <CircleAlert className="size-4" aria-hidden />
        {L.saveFailed}: {errors[status.error ?? "server"] ?? errors.server}
      </span>
    );
  } else if (dirty) {
    content = (
      <span className="inline-flex items-center gap-1 text-amber-700">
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
