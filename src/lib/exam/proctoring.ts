/**
 * Exam proctoring: shared types and pure helpers used by the student's
 * workspace (warnings, fullscreen) and the teacher's monitor (flags).
 * The database (public.log_exam_activity) is the authority for what is
 * stored; these helpers only decide what to show.
 */

/** Examination rules that the browser enforces. */
export type ProctorRules = {
  requireFullscreen: boolean;
  maxTabSwitchWarnings: number;
  maxFullscreenExits: number;
  allowCopyPaste: boolean;
  allowRightClick: boolean;
  allowLeavePage: boolean;
  showWarnings: boolean;
};

/** Events the browser may send (public.log_exam_activity accepts these only). */
export const CLIENT_EVENT_TYPES = [
  "tab_hidden",
  "tab_visible",
  "window_blur",
  "window_focus",
  "fullscreen_enter",
  "fullscreen_exit",
  "copy",
  "cut",
  "paste",
  "context_menu",
  "before_unload",
  "offline",
  "online",
] as const;
export type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];

export type ActivityDetails = {
  blocked?: boolean;
  away_ms?: number;
  with_tab_switch?: boolean;
  chars?: number;
  unsupported?: boolean;
  in_editor?: boolean;
};

export type ActivityEvent = {
  type: ClientEventType;
  /** Browser time (ISO). The database keeps its own time as well. */
  at: string;
  question_id?: string | null;
  details?: ActivityDetails;
};

export type ActivityCounts = {
  leaves: number;
  fullscreenExits: number;
  clipboard: number;
  contextMenu: number;
  awayMs: number;
  total: number;
  lastEventAt: string | null;
};

export const EMPTY_COUNTS: ActivityCounts = {
  leaves: 0,
  fullscreenExits: 0,
  clipboard: 0,
  contextMenu: 0,
  awayMs: 0,
  total: 0,
  lastEventAt: null,
};

/** Most events per request; the database refuses more. */
export const MAX_BATCH = 50;

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

/** Reads the counters JSON returned by the database (snake_case). */
export function parseCounts(raw: unknown): ActivityCounts {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...EMPTY_COUNTS };
  const r = raw as Record<string, unknown>;
  return {
    leaves: num(r.leaves),
    fullscreenExits: num(r.fullscreen_exits),
    clipboard: num(r.clipboard),
    contextMenu: num(r.context_menu),
    awayMs: num(r.away_ms),
    total: num(r.total),
    lastEventAt: typeof r.last_event_at === "string" ? r.last_event_at : null,
  };
}

export type ActivityFlags = {
  /** Leaves over the limit (and leaving is not allowed). */
  leaves: boolean;
  /** Fullscreen exits over the limit (and fullscreen is required). */
  fullscreen: boolean;
  /** Clipboard or right-click attempts where they are not allowed. */
  blockedActions: boolean;
  /** Needs the teacher's review. */
  review: boolean;
};

/**
 * "Before review is required": the student may leave up to the limit;
 * one more is flagged. A limit of 0 flags the first one.
 */
export function activityFlags(
  counts: Pick<ActivityCounts, "leaves" | "fullscreenExits" | "clipboard" | "contextMenu">,
  rules: Pick<
    ProctorRules,
    "maxTabSwitchWarnings" | "maxFullscreenExits" | "allowLeavePage" | "requireFullscreen" | "allowCopyPaste" | "allowRightClick"
  >,
): ActivityFlags {
  const leaves = !rules.allowLeavePage && counts.leaves > rules.maxTabSwitchWarnings;
  const fullscreen = rules.requireFullscreen && counts.fullscreenExits > rules.maxFullscreenExits;
  const blockedActions =
    (!rules.allowCopyPaste && counts.clipboard > 0) || (!rules.allowRightClick && counts.contextMenu > 0);
  return { leaves, fullscreen, blockedActions, review: leaves || fullscreen };
}

/** Leaves the student still has before review is required (never negative). */
export function leavesLeft(leaves: number, max: number): number {
  return Math.max(0, max - leaves);
}

/** "1 นาที 05 วินาที" style durations for the monitor, as m:ss or h:mm:ss. */
export function formatAway(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Splits a queue into batches the database accepts. */
export function batches<T>(items: T[], size = MAX_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Fullscreen helpers that also cover older Safari (webkit prefix). */
type FsDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

export function fullscreenSupported(doc: Document): boolean {
  const d = doc as FsDocument;
  return Boolean(d.fullscreenEnabled || d.webkitFullscreenEnabled);
}

export function isFullscreen(doc: Document): boolean {
  const d = doc as FsDocument;
  return Boolean(d.fullscreenElement || d.webkitFullscreenElement);
}

export async function requestFullscreen(el: HTMLElement): Promise<boolean> {
  const e = el as FsElement;
  try {
    if (e.requestFullscreen) await e.requestFullscreen({ navigationUI: "hide" });
    else if (e.webkitRequestFullscreen) await e.webkitRequestFullscreen();
    else return false;
    return true;
  } catch {
    return false;
  }
}

export async function exitFullscreen(doc: Document): Promise<void> {
  const d = doc as FsDocument;
  try {
    if (!isFullscreen(doc)) return;
    if (d.exitFullscreen) await d.exitFullscreen();
    else await d.webkitExitFullscreen?.();
  } catch {
    // already left
  }
}
