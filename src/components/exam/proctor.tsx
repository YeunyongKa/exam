"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Ban, Maximize, ShieldAlert } from "lucide-react";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import {
  EMPTY_COUNTS,
  MAX_BATCH,
  activityFlags,
  fullscreenSupported,
  isFullscreen,
  parseCounts,
  requestFullscreen,
  type ActivityCounts,
  type ActivityDetails,
  type ActivityEvent,
  type ClientEventType,
  type ProctorRules,
} from "@/lib/exam/proctoring";

const ENDPOINT = "/api/exam/activity";
/** A blur that is not followed by "hidden" within this time is another app taking focus. */
const BLUR_GRACE_MS = 600;
/** Repeated blocked actions (a key held down) are logged once per this time. */
const THROTTLE_MS = 1500;
const queueKey = (sessionId: string) => `exam-activity-queue:${sessionId}`;

type Notice = { kind: "leave"; n: number } | null;

/**
 * Behaviour log and exam rules for a running examination:
 *  - records tab switches, focus loss, fullscreen exits, clipboard and
 *    right-click attempts, unload and network changes (sent in batches to
 *    /api/exam/activity, kept in localStorage until the server has them);
 *  - shows a warning with the counter when the student comes back;
 *  - blocks the page with an overlay until fullscreen is entered again when
 *    the examination requires fullscreen;
 *  - blocks copy, cut, paste, dropping text and right-click when not allowed.
 * Nothing here ends the examination or changes a score.
 */
export function useProctor({
  enabled,
  sessionId,
  rules,
  initialCounts,
  questionId,
  labels: L,
}: {
  /** Only while the examination is running. */
  enabled: boolean;
  sessionId: string | null;
  rules: ProctorRules;
  initialCounts: ActivityCounts;
  questionId: string | undefined;
  labels: Dictionary["proctor"];
}) {
  const [serverCounts, setServerCounts] = useState<ActivityCounts>(initialCounts ?? EMPTY_COUNTS);
  const [pendingCounts, setPendingCounts] = useState({ leaves: 0, fullscreenExits: 0 });
  const [fullscreen, setFullscreen] = useState(true);
  const [supported, setSupported] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [toast, setToast] = useState<string | null>(null);

  const queue = useRef<ActivityEvent[]>([]);
  const sending = useRef(false);
  const stopped = useRef(false);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const questionRef = useRef(questionId);
  const rulesRef = useRef(rules);
  useEffect(() => {
    questionRef.current = questionId;
    rulesRef.current = rules;
  }, [questionId, rules]);

  const active = enabled && Boolean(sessionId);

  const persist = useCallback(() => {
    if (!sessionId) return;
    try {
      if (queue.current.length === 0) localStorage.removeItem(queueKey(sessionId));
      else localStorage.setItem(queueKey(sessionId), JSON.stringify(queue.current.slice(-500)));
    } catch {
      // storage may be full or disabled
    }
  }, [sessionId]);

  const recountPending = useCallback(() => {
    let leaves = 0;
    let fs = 0;
    for (const e of queue.current) {
      if (e.type === "tab_hidden" || e.type === "window_blur") leaves++;
      if (e.type === "fullscreen_exit" && !e.details?.with_tab_switch) fs++;
    }
    setPendingCounts({ leaves, fullscreenExits: fs });
  }, []);

  const flush = useCallback(async () => {
    clearTimeout(flushTimer.current);
    if (!sessionId || sending.current || stopped.current || queue.current.length === 0) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    sending.current = true;
    const batch = queue.current.slice(0, MAX_BATCH);
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, events: batch }),
        keepalive: true,
        credentials: "same-origin",
      });
      if (res.ok) {
        const body = (await res.json()) as { counts?: unknown };
        queue.current = queue.current.slice(batch.length);
        setServerCounts(parseCounts(body.counts));
      } else if (res.status === 409 || res.status === 403 || res.status === 401) {
        // Session over or not ours any more: nothing will ever be accepted.
        stopped.current = true;
        queue.current = [];
      } else if (res.status === 400) {
        queue.current = queue.current.slice(batch.length);
      }
      // 429 / 5xx: keep the events and try again later.
    } catch {
      // Network error: keep the events.
    } finally {
      sending.current = false;
      persist();
      recountPending();
      if (queue.current.length > 0 && !stopped.current) {
        flushTimer.current = setTimeout(() => void flush(), 5000);
      }
    }
  }, [sessionId, persist, recountPending]);

  const lastLogged = useRef<Record<string, number>>({});
  const log = useCallback(
    (type: ClientEventType, details?: ActivityDetails, opts?: { now?: boolean; throttle?: boolean }) => {
      if (!sessionId || stopped.current) return;
      const nowMs = Date.now();
      if (opts?.throttle) {
        if (nowMs - (lastLogged.current[type] ?? 0) < THROTTLE_MS) return;
        lastLogged.current[type] = nowMs;
      }
      queue.current.push({
        type,
        at: new Date(nowMs).toISOString(),
        question_id: questionRef.current ?? null,
        ...(details && Object.keys(details).length > 0 ? { details } : {}),
      });
      persist();
      recountPending();
      clearTimeout(flushTimer.current);
      if (opts?.now) void flush();
      else flushTimer.current = setTimeout(() => void flush(), 1500);
    },
    [sessionId, persist, recountPending, flush],
  );

  // Events left from before a reload or a lost connection.
  useEffect(() => {
    if (!active || !sessionId) return;
    try {
      const saved = JSON.parse(localStorage.getItem(queueKey(sessionId)) ?? "[]");
      if (Array.isArray(saved) && saved.length > 0) {
        queue.current = [...saved, ...queue.current];
        // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring the browser-only queue after hydration
        recountPending();
        void flush();
      }
    } catch {
      // ignore a broken queue
    }
  }, [active, sessionId, flush, recountPending]);

  const showToast = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast((cur) => (cur === text ? null : cur)), 2500);
  }, []);

  // --- Leaving the page: tab switch, other app, other window ---
  const counted = useRef(0);
  const lastHiddenAt = useRef(0);
  useEffect(() => {
    if (!active) return;
    let hiddenAt: number | null = null;
    let blurAt: number | null = null;
    let blurTimer: ReturnType<typeof setTimeout> | undefined;

    const warnBack = () => {
      const r = rulesRef.current;
      counted.current += 1;
      if (!r.allowLeavePage && r.showWarnings) setNotice({ kind: "leave", n: counted.current });
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        clearTimeout(blurTimer);
        blurAt = null;
        hiddenAt = Date.now();
        lastHiddenAt.current = hiddenAt;
        log("tab_hidden", undefined, { now: true });
      } else if (hiddenAt !== null) {
        log("tab_visible", { away_ms: Date.now() - hiddenAt }, { now: true });
        hiddenAt = null;
        warnBack();
      }
    };
    const onBlur = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (document.visibilityState === "visible" && !document.hasFocus()) {
          blurAt = Date.now();
          log("window_blur", undefined, { now: true });
        }
      }, BLUR_GRACE_MS);
    };
    const onFocus = () => {
      clearTimeout(blurTimer);
      if (blurAt !== null) {
        log("window_focus", { away_ms: Date.now() - blurAt });
        blurAt = null;
        warnBack();
      }
    };
    const onOffline = () => log("offline");
    const onOnline = () => {
      log("online");
      void flush();
    };
    const onBeforeUnload = () => log("before_unload");
    // Last chance: hand the queue to the browser, which sends it even after
    // the page is gone.
    const onPageHide = () => {
      if (!sessionId || queue.current.length === 0 || stopped.current) return;
      const batch = queue.current.slice(0, MAX_BATCH);
      const blob = new Blob([JSON.stringify({ sessionId, events: batch })], { type: "application/json" });
      if (navigator.sendBeacon?.(ENDPOINT, blob)) {
        queue.current = queue.current.slice(batch.length);
        persist();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearTimeout(blurTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [active, sessionId, log, flush, persist]);

  // --- Fullscreen ---
  useEffect(() => {
    if (!active) return;
    /* eslint-disable react-hooks/set-state-in-effect -- reading browser state after hydration */
    setSupported(fullscreenSupported(document));
    setFullscreen(isFullscreen(document));
    /* eslint-enable react-hooks/set-state-in-effect */
    let was = isFullscreen(document);
    const onChange = () => {
      const now = isFullscreen(document);
      setFullscreen(now);
      if (now === was) return;
      was = now;
      if (now) {
        log("fullscreen_enter");
        return;
      }
      // Browsers leave fullscreen when the tab is switched; that is already
      // counted as a leave, so it is marked and not counted twice.
      setTimeout(() => {
        const withTabSwitch =
          document.visibilityState === "hidden" || Date.now() - lastHiddenAt.current < 1500;
        log("fullscreen_exit", withTabSwitch ? { with_tab_switch: true } : undefined, { now: true });
      }, 300);
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, [active, log]);

  // --- Copy, cut, paste, drop, right-click ---
  useEffect(() => {
    if (!active) return;
    let internalDrag = false;
    const inEditor = (e: Event) =>
      e.target instanceof Element && Boolean(e.target.closest(".monaco-editor, textarea, input"));

    const onClipboard = (e: ClipboardEvent) => {
      const type = e.type as "copy" | "cut" | "paste";
      const chars = type === "paste" ? (e.clipboardData?.getData("text")?.length ?? 0) : undefined;
      if (!rulesRef.current.allowCopyPaste) {
        e.preventDefault();
        e.stopImmediatePropagation();
        log(type, { blocked: true, in_editor: inEditor(e), ...(chars !== undefined ? { chars } : {}) }, { throttle: true });
        if (rulesRef.current.showWarnings) showToast(L.copyPasteBlocked);
      } else {
        log(type, { blocked: false, in_editor: inEditor(e), ...(chars !== undefined ? { chars } : {}) }, { throttle: true });
      }
    };
    const onDragStart = () => {
      internalDrag = true;
    };
    const onDragEnd = () => {
      internalDrag = false;
    };
    const onDrop = (e: DragEvent) => {
      if (internalDrag || rulesRef.current.allowCopyPaste) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      log("paste", { blocked: true, in_editor: inEditor(e) }, { throttle: true });
      if (rulesRef.current.showWarnings) showToast(L.copyPasteBlocked);
    };
    const onContextMenu = (e: MouseEvent) => {
      if (rulesRef.current.allowRightClick) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      log("context_menu", { blocked: true }, { throttle: true });
      if (rulesRef.current.showWarnings) showToast(L.rightClickBlocked);
    };

    // Capture phase on window: runs before the editor's own handlers.
    window.addEventListener("copy", onClipboard, true);
    window.addEventListener("cut", onClipboard, true);
    window.addEventListener("paste", onClipboard, true);
    window.addEventListener("dragstart", onDragStart, true);
    window.addEventListener("dragend", onDragEnd, true);
    window.addEventListener("drop", onDrop, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    return () => {
      window.removeEventListener("copy", onClipboard, true);
      window.removeEventListener("cut", onClipboard, true);
      window.removeEventListener("paste", onClipboard, true);
      window.removeEventListener("dragstart", onDragStart, true);
      window.removeEventListener("dragend", onDragEnd, true);
      window.removeEventListener("drop", onDrop, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, [active, log, showToast, L.copyPasteBlocked, L.rightClickBlocked]);

  const counts: ActivityCounts = {
    ...serverCounts,
    leaves: serverCounts.leaves + pendingCounts.leaves,
    fullscreenExits: serverCounts.fullscreenExits + pendingCounts.fullscreenExits,
  };
  const flags = activityFlags(counts, rules);
  const needFullscreen = active && rules.requireFullscreen && supported && !fullscreen;

  const enterFullscreen = async () => {
    const ok = await requestFullscreen(document.documentElement);
    if (ok) setNotice(null);
    else showToast(L.fullscreenFailed);
  };

  const leaveLine =
    rules.allowLeavePage ? null : flags.leaves ? (
      t(L.leaveOverLimit, { n: counts.leaves, max: rules.maxTabSwitchWarnings })
    ) : (
      t(L.leaveCount, { n: counts.leaves, max: rules.maxTabSwitchWarnings })
    );

  let overlay: ReactNode = null;
  if (needFullscreen) {
    const exits = counts.fullscreenExits;
    overlay = (
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="proctor-fs-title"
        data-testid="fullscreen-overlay"
      >
        <div className="w-full max-w-lg rounded-xl bg-white p-6 text-center shadow-xl">
          <Maximize className="mx-auto size-10 text-brand-700" aria-hidden />
          <h2 id="proctor-fs-title" className="mt-3 text-lg font-semibold">
            {exits > 0 ? L.fullscreenLeftTitle : L.fullscreenTitle}
          </h2>
          <p className="mt-2 text-sm text-slate-700">{L.fullscreenBody}</p>
          {exits > 0 && rules.showWarnings ? (
            <p
              className={`mt-3 rounded-md px-3 py-2 text-sm ${flags.fullscreen ? "bg-red-600 font-semibold text-white" : "border border-red-300 bg-red-50 font-medium text-red-800"}`}
              data-testid="fullscreen-count"
            >
              {flags.fullscreen
                ? t(L.fullscreenOverLimit, { n: exits, max: rules.maxFullscreenExits })
                : t(L.fullscreenCount, { n: exits, max: rules.maxFullscreenExits })}
            </p>
          ) : null}
          {notice && leaveLine && rules.showWarnings ? (
            <p className={`mt-2 rounded-md px-3 py-2 text-sm ${flags.leaves ? "bg-red-600 font-semibold text-white" : "border border-red-300 bg-red-50 font-medium text-red-800"}`}>
              {leaveLine}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => void enterFullscreen()}
            className="mt-5 inline-flex items-center gap-2 rounded-md bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-800"
            data-testid="enter-fullscreen"
            autoFocus
          >
            <Maximize className="size-4" aria-hidden />
            {L.enterFullscreen}
          </button>
          <p className="mt-3 text-xs text-slate-500">{L.recordedNote}</p>
        </div>
      </div>
    );
  } else if (active && notice && leaveLine) {
    overlay = (
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/70 p-4"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="proctor-leave-title"
        data-testid="leave-warning"
      >
        <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
          <div className="flex items-start gap-3">
            <ShieldAlert className={`size-8 shrink-0 text-red-600`} aria-hidden />
            <div>
              <h2 id="proctor-leave-title" className="text-lg font-semibold">
                {L.leaveTitle}
              </h2>
              <p className="mt-1 text-sm text-slate-700">{L.leaveBody}</p>
              <p
                className={`mt-3 rounded-md px-3 py-2 text-sm font-medium ${flags.leaves ? "bg-red-600 font-semibold text-white" : "border border-red-300 bg-red-50 font-medium text-red-800"}`}
                data-testid="leave-count"
              >
                {leaveLine}
              </p>
            </div>
          </div>
          <div className="mt-5 text-right">
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="rounded-md bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800"
              data-testid="leave-warning-ok"
              autoFocus
            >
              {L.backToExam}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const toastEl =
    active && toast ? (
      <div
        className="fixed bottom-4 left-1/2 z-[110] -translate-x-1/2 rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg"
        role="status"
        data-testid="proctor-toast"
      >
        <Ban className="mr-1.5 inline size-4" aria-hidden />
        {toast}
      </div>
    ) : null;

  const chip =
    active && rules.showWarnings && !rules.allowLeavePage ? (
      <span
        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium tabular-nums ${
          flags.review
            ? "bg-red-600 text-white"
            : counts.leaves > 0 || counts.fullscreenExits > 0
              ? "bg-red-100 text-red-800 ring-1 ring-red-300"
              : "bg-slate-100 text-slate-600"
        }`}
        title={L.chipTitle}
        data-testid="proctor-chip"
      >
        <AlertTriangle className="size-3.5" aria-hidden />
        {t(L.chip, { n: counts.leaves, max: rules.maxTabSwitchWarnings })}
        {rules.requireFullscreen ? ` · ${t(L.chipFullscreen, { n: counts.fullscreenExits, max: rules.maxFullscreenExits })}` : ""}
      </span>
    ) : null;

  const unsupportedNote =
    active && rules.requireFullscreen && !supported ? (
      <p className="border-b border-red-200 bg-red-50 px-4 py-1.5 text-sm font-medium text-red-800">{L.fullscreenUnsupported}</p>
    ) : null;

  return {
    counts,
    flags,
    flush,
    overlay: (
      <>
        {overlay}
        {toastEl}
      </>
    ),
    chip,
    unsupportedNote,
  };
}
