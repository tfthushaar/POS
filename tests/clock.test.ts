import { afterEach, describe, expect, it, vi } from "vitest";
import { dayOf, daysOn, timeIn, timeMeant } from "@/lib/clock";

const at = (h: number, m = 0, day = 5) => new Date(2026, 5, day, h, m).getTime();

describe("a time someone types", () => {
  afterEach(() => void vi.useRealTimers());
  const said = (now: number, hhmm: string) => {
    vi.useFakeTimers({ now });
    return timeMeant(hhmm);
  };

  it("is today's, also when it has just gone or is hours away", () => {
    expect(said(at(18), "19:30")).toBe(at(19, 30));
    expect(said(at(18), "17:45")).toBe(at(17, 45));
    expect(said(at(9), "22:00")).toBe(at(22));
  });

  it("is tomorrow's when today's is long gone", () => {
    expect(said(at(23, 50), "00:15")).toBe(at(0, 15, 6));
    expect(said(at(21), "08:00")).toBe(at(8, 0, 6));
  });

  it("is nothing when it is no time", () => {
    expect(said(at(18), "")).toBeNull();
    expect(said(at(18), "soon")).toBeNull();
  });
});

describe("the day a booking is listed under", () => {
  const friday = at(0);

  it("runs on past midnight", () => {
    expect(dayOf(at(19, 30))).toBe(friday);
    expect(dayOf(at(0, 30, 6))).toBe(friday);
    expect(dayOf(at(4, 59, 6))).toBe(friday);
    expect(dayOf(at(5, 0, 6))).toBe(at(0, 0, 6));
    expect(dayOf(friday + 12 * 3600_000)).toBe(friday);
  });

  it("takes a time after midnight as the end of the evening, and gives the same day back", () => {
    expect(timeIn(friday, "19:30")).toBe(at(19, 30));
    expect(timeIn(friday, "00:30")).toBe(at(0, 30, 6));
    for (const t of ["00:00", "04:45", "05:00", "12:00", "23:45"]) expect(dayOf(timeIn(friday, t)!)).toBe(friday);
    expect(timeIn(friday, "")).toBeNull();
    expect(timeIn(Number.NaN, "19:30")).toBeFalsy();
  });

  it("steps a day at a time, all year, whatever the clocks do", () => {
    let day = new Date(2026, 0, 1).getTime();
    for (let i = 0; i < 366; i++) {
      const next = daysOn(day, 1);
      expect(next).toBe(new Date(2026, 0, 2 + i).getTime());
      expect(daysOn(next, -1)).toBe(day);
      day = next;
    }
  });
});
