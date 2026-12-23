import { afterEach, describe, expect, it } from "vitest";
import { quietShifts } from "../public/quiet.js";
import { config } from "../src/config";
import { afterQuietHours, bangkokInstant, bangkokTimeOf } from "../src/time";

const saved = { ...config.quietHours };
afterEach(() => { config.quietHours = { ...saved }; });

describe("quiet-hours warning", () => {
  const night = { start: "21:00", end: "06:00" };
  it("tells never sent from sent late, and leaves day shifts alone", () => {
    expect(quietShifts([
      { code: "AM", name: "", start: "06:30", end: "12:00" },
      { code: "E2E", name: "", start: "00:10", end: "00:15" },
      { code: "GATE", name: "Gate", start: "05:30", end: "08:00" },
    ], night)).toEqual([
      { shift: "E2E", start: "00:10", end: "00:15", until: null },
      { shift: "Gate", start: "05:30", end: "08:00", until: "06:00" },
    ]);
  });
  it("skips half-typed times and repeats", () => {
    const s = { code: "N", start: "22:00", end: "23:00" };
    expect(quietShifts([{ ...s, start: "2" }], night)).toEqual([]);
    expect(quietShifts([s], { start: "21:00", end: "" })).toEqual([]);
    expect(quietShifts([s, s], night)).toHaveLength(1);
  });
  it("agrees with the scheduler for every half hour", () => {
    const at = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    for (const quiet of [night, { start: "12:00", end: "13:30" }, { start: "00:00", end: "06:00" }]) {
      config.quietHours = quiet;
      for (let s = 0; s < 1410; s += 30) for (const e of [s + 5, s + 30, 1439]) {
        const start = bangkokInstant("2026-01-15", at(s)), end = bangkokInstant("2026-01-15", at(e)), sent = afterQuietHours(start);
        const [w] = quietShifts([{ code: "X", start: at(s), end: at(e) }], quiet);
        expect(w && { until: w.until }, `${at(s)}-${at(e)}`).toEqual(sent === start ? undefined : { until: sent < end ? bangkokTimeOf(sent) : null });
      }
    }
  });
});
