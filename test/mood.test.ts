import { afterEach, describe, expect, it } from "vitest";
import { config } from "../src/config";
import { buildEmail } from "../src/messages";
import { moodOf } from "../src/mood";
import { applySchedule, DEFAULTS, validateSchedule } from "../src/settings";

const MIN = 60_000, start = Date.UTC(2026, 2, 1, 23, 30);
const at = (min: number, x = {}) => ({ status: "CHECKED_IN", start_at: start, checked_in_at: start + min * MIN, late: min > 30 ? 1 : 0, source: "gps", ...x });
afterEach(() => applySchedule({}));

describe("check-in faces", () => {
  it("on time happy, late meh, very late or missed angry; nothing before a check-in", () => {
    expect([-10, 30, 31, 60, 61].map((m) => moodOf(at(m)))).toEqual(["happy", "happy", "meh", "meh", "angry"]);
    expect(moodOf(at(0, { status: "MISSED", checked_in_at: null }))).toBe("angry");
    expect(moodOf(at(0, { status: "PENDING", checked_in_at: null }))).toBeNull();
  });

  it("a late override is meh however late it was recorded", () => {
    expect(moodOf(at(200, { source: "override" }))).toBe("meh");
  });

  it("the limit is a setting: never before the late limit; older pages may leave it out", () => {
    expect(validateSchedule({ ...DEFAULTS, veryLateAfterMinutes: 20 })).toMatchObject({ ok: false, field: "veryLateAfterMinutes" });
    expect(validateSchedule({ ...DEFAULTS, lateAfterMinutes: 90, veryLateAfterMinutes: undefined })).toMatchObject({ ok: true, value: { veryLateAfterMinutes: 90 } });
    applySchedule({ veryLateAfterMinutes: 120 });
    expect(config.veryLateAfterMinutes).toBe(120);
    expect(moodOf(at(100))).toBe("meh");
  });

  it("the receipt email shows the same face and words", () => {
    const mail = (min: number) => buildEmail("CONFIRM", "2026-03-02", [{ ...at(min), shift: "AM", end_at: start + 330 * MIN, location: "Gate" }], "https://x.test");
    for (const [min, mood, word] of [[0, "happy", "ตรงเวลา"], [45, "meh", "สาย"], [90, "angry", "สายมาก"]] as const) {
      expect(mail(min).html).toContain(`src="https://x.test/faces/${mood}.png"`);
      expect(mail(min).text).toContain(`(${word})`);
    }
  });
});
