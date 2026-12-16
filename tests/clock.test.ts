import { afterEach, describe, expect, it, vi } from "vitest";
import { timeMeant } from "@/lib/clock";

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
