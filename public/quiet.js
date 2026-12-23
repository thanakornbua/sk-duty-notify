// Which shifts start in quiet hours, and what that does to their messages. Same rule as the scheduler (src/time.ts, planOutbox):
// a message due in quiet hours waits until they end, and is dropped if the shift is over by then. Pure, no DOM.
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const min = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const span = (from, to) => (min(to) - min(from) + 1440) % 1440;

/** shifts: [{code, name?, start, end}], quiet: {start, end}. Returns the affected ones as {shift, start, end, until}; until = null: never sent. */
export function quietShifts(shifts, quiet) {
  if (!HHMM.test(quiet?.start ?? "") || !HHMM.test(quiet?.end ?? "")) return [];
  const seen = new Set(), out = [];
  for (const s of shifts) {
    if (!HHMM.test(s.start ?? "") || !HHMM.test(s.end ?? "")) continue; // still being typed
    if (span(quiet.start, s.start) >= span(quiet.start, quiet.end)) continue;
    const key = `${s.code}|${s.start}|${s.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ shift: s.name || s.code, start: s.start, end: s.end, until: span(s.start, quiet.end) < span(s.start, s.end) ? quiet.end : null });
  }
  return out;
}
