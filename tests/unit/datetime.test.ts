import { describe, expect, it } from "vitest";
import { examPhase, isoToZonedInput, tomorrowDateInput, zonedInputToIso } from "@/lib/datetime";

describe("zonedInputToIso / isoToZonedInput", () => {
  it("treats datetime-local values as Bangkok time (UTC+7)", () => {
    expect(zonedInputToIso("2026-12-20T09:00", "Asia/Bangkok")).toBe("2026-12-20T02:00:00.000Z");
    expect(isoToZonedInput("2026-12-20T02:00:00.000Z", "Asia/Bangkok")).toBe("2026-12-20T09:00");
  });

  it("crosses midnight correctly", () => {
    expect(zonedInputToIso("2026-01-01T03:30", "Asia/Bangkok")).toBe("2025-12-31T20:30:00.000Z");
  });

  it("handles a zone with daylight saving time", () => {
    expect(zonedInputToIso("2026-07-01T12:00", "Europe/London")).toBe("2026-07-01T11:00:00.000Z");
    expect(zonedInputToIso("2026-01-15T12:00", "Europe/London")).toBe("2026-01-15T12:00:00.000Z");
    expect(isoToZonedInput("2026-07-01T11:00:00.000Z", "Europe/London")).toBe("2026-07-01T12:00");
  });

  it("rejects invalid input", () => {
    expect(zonedInputToIso("2026-02-30T10:00")).toBeNull();
    expect(zonedInputToIso("2026-12-20 09:00")).toBeNull();
    expect(zonedInputToIso("")).toBeNull();
    expect(isoToZonedInput("nonsense")).toBe("");
    expect(isoToZonedInput(null)).toBe("");
  });

  it("round-trips", () => {
    const iso = "2027-03-05T13:45:00.000Z";
    expect(zonedInputToIso(isoToZonedInput(iso))).toBe(iso);
  });
});

describe("tomorrowDateInput / examPhase", () => {
  it("gives the next calendar day in Bangkok", () => {
    // 2026-12-20 20:00 Bangkok = 13:00 UTC
    expect(tomorrowDateInput(Date.parse("2026-12-20T13:00:00Z"), "Asia/Bangkok")).toBe("2026-12-21");
  });

  it("classifies exam timing", () => {
    const exam = { start_at: "2026-12-20T02:00:00Z", end_at: "2026-12-20T05:00:00Z", status: "published" };
    expect(examPhase(exam, Date.parse("2026-12-20T01:59:00Z"))).toBe("notStarted");
    expect(examPhase(exam, Date.parse("2026-12-20T03:00:00Z"))).toBe("open");
    expect(examPhase(exam, Date.parse("2026-12-20T05:00:00Z"))).toBe("ended");
    expect(examPhase({ ...exam, status: "closed" }, Date.parse("2026-12-20T03:00:00Z"))).toBe("ended");
  });
});
