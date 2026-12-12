import { describe, expect, it } from "vitest";
import { activityFlags, batches, formatAway, leavesLeft, parseCounts, MAX_BATCH } from "@/lib/exam/proctoring";
import { activityBatchSchema } from "@/lib/validation/proctoring";

const rules = {
  requireFullscreen: true,
  maxTabSwitchWarnings: 3,
  maxFullscreenExits: 2,
  allowCopyPaste: false,
  allowRightClick: false,
  allowLeavePage: false,
};
const zero = { leaves: 0, fullscreenExits: 0, clipboard: 0, contextMenu: 0 };

describe("activityFlags", () => {
  it("allows up to the limit and flags one more", () => {
    expect(activityFlags({ ...zero, leaves: 3 }, rules).leaves).toBe(false);
    expect(activityFlags({ ...zero, leaves: 4 }, rules)).toMatchObject({ leaves: true, review: true });
    expect(activityFlags({ ...zero, fullscreenExits: 2 }, rules).fullscreen).toBe(false);
    expect(activityFlags({ ...zero, fullscreenExits: 3 }, rules)).toMatchObject({ fullscreen: true, review: true });
  });

  it("a limit of 0 flags the first one", () => {
    expect(activityFlags({ ...zero, leaves: 1 }, { ...rules, maxTabSwitchWarnings: 0 }).leaves).toBe(true);
  });

  it("does not flag what the examination allows", () => {
    const f = activityFlags(
      { leaves: 50, fullscreenExits: 50, clipboard: 5, contextMenu: 5 },
      { ...rules, allowLeavePage: true, requireFullscreen: false, allowCopyPaste: true, allowRightClick: true },
    );
    expect(f).toEqual({ leaves: false, fullscreen: false, blockedActions: false, review: false });
  });

  it("blocked copy/paste is shown but does not require review by itself", () => {
    expect(activityFlags({ ...zero, clipboard: 1 }, rules)).toMatchObject({ blockedActions: true, review: false });
  });
});

describe("parseCounts", () => {
  it("reads the database JSON", () => {
    expect(
      parseCounts({ leaves: 2, fullscreen_exits: "1", clipboard: 3, context_menu: 0, away_ms: 1500, total: 9, last_event_at: "2026-12-12T10:00:00Z" }),
    ).toEqual({ leaves: 2, fullscreenExits: 1, clipboard: 3, contextMenu: 0, awayMs: 1500, total: 9, lastEventAt: "2026-12-12T10:00:00Z" });
  });
  it("is safe with missing or broken input", () => {
    expect(parseCounts(null).leaves).toBe(0);
    expect(parseCounts([1, 2]).total).toBe(0);
    expect(parseCounts({ leaves: -3, total: "x" })).toMatchObject({ leaves: 0, total: 0, lastEventAt: null });
  });
});

describe("helpers", () => {
  it("formatAway", () => {
    expect(formatAway(0)).toBe("0:00");
    expect(formatAway(65_000)).toBe("1:05");
    expect(formatAway(3_725_000)).toBe("1:02:05");
  });
  it("leavesLeft never goes negative", () => {
    expect(leavesLeft(1, 3)).toBe(2);
    expect(leavesLeft(5, 3)).toBe(0);
  });
  it("batches by the database limit", () => {
    const b = batches(Array.from({ length: MAX_BATCH * 2 + 1 }, (_, i) => i));
    expect(b.map((x) => x.length)).toEqual([MAX_BATCH, MAX_BATCH, 1]);
  });
});

describe("activityBatchSchema", () => {
  const sessionId = "3f2b8c1e-1d2a-4c3b-9e8f-0a1b2c3d4e5f";
  const at = "2026-12-12T10:00:00.000Z";
  it("accepts a normal batch", () => {
    const r = activityBatchSchema.safeParse({
      sessionId,
      events: [
        { type: "tab_hidden", at },
        { type: "tab_visible", at, details: { away_ms: 1200 } },
        { type: "paste", at, question_id: sessionId, details: { blocked: true, chars: 40, in_editor: true } },
      ],
    });
    expect(r.success).toBe(true);
  });
  it("refuses server-only events, unknown details and oversized batches", () => {
    expect(activityBatchSchema.safeParse({ sessionId, events: [{ type: "session_submit", at }] }).success).toBe(false);
    expect(
      activityBatchSchema.safeParse({ sessionId, events: [{ type: "copy", at, details: { note: "x" } }] }).success,
    ).toBe(false);
    expect(
      activityBatchSchema.safeParse({ sessionId, events: Array.from({ length: MAX_BATCH + 1 }, () => ({ type: "copy", at })) })
        .success,
    ).toBe(false);
    expect(activityBatchSchema.safeParse({ sessionId: "nope", events: [{ type: "copy", at }] }).success).toBe(false);
  });
});
