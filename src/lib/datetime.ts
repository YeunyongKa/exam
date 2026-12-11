/**
 * Exam times are stored in UTC (timestamptz) and entered / shown in the
 * university's time zone, never the viewer's machine time zone.
 * Pure functions, unit-tested.
 */
export const APP_TIME_ZONE = process.env.NEXT_PUBLIC_APP_TIME_ZONE || "Asia/Bangkok";

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** Offset of the time zone from UTC at the given instant, in milliseconds. */
function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * "2026-12-20T09:00" (wall-clock time in `timeZone`, as sent by
 * <input type="datetime-local">) to an ISO UTC string. Null if invalid.
 */
export function zonedInputToIso(value: string, timeZone = APP_TIME_ZONE): string | null {
  const m = LOCAL_INPUT.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0));
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(wall);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59) return null;
  let instant = wall - zoneOffsetMs(wall, timeZone);
  // Second pass handles instants close to a daylight-saving change.
  const corrected = wall - zoneOffsetMs(instant, timeZone);
  if (corrected !== instant) instant = corrected;
  return new Date(instant).toISOString();
}

/** ISO timestamp to the "YYYY-MM-DDTHH:mm" value of a datetime-local input. */
export function isoToZonedInput(iso: string | null | undefined, timeZone = APP_TIME_ZONE): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const local = new Date(t + zoneOffsetMs(t, timeZone));
  return local.toISOString().slice(0, 16);
}

/** "YYYY-MM-DD" of the day after `from`, in the app time zone. */
export function tomorrowDateInput(from: number = Date.now(), timeZone = APP_TIME_ZONE): string {
  return isoToZonedInput(new Date(from + 24 * 3600_000).toISOString(), timeZone).slice(0, 10);
}

/** Where an examination is in time, for display (server clock). */
export function examPhase(
  exam: { start_at: string; end_at: string; status: string },
  now: number = Date.now(),
): "notStarted" | "open" | "ended" {
  if (now < new Date(exam.start_at).getTime()) return "notStarted";
  if (now < new Date(exam.end_at).getTime() && exam.status === "published") return "open";
  return "ended";
}
