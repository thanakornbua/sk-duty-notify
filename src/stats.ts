import type { Clock } from "./clock";
import { config } from "./config";
import { memberRecords } from "./portal";
import { shiftLabel } from "./settings";
import { addDays, bangkokDateOf } from "./time";

/**
 * Figures for the dashboard. Counts only: pages work out the rates, always over finished duties
 * (checked in + missed), so a duty that has not ended never counts against anyone.
 */
export interface Counts { total: number; checkedIn: number; late: number; missed: number; pending: number; override: number }

const COUNTS = `COUNT(d.id) AS total, COALESCE(SUM(d.status = 'CHECKED_IN'), 0) AS checkedIn,
  COALESCE(SUM(d.status = 'CHECKED_IN' AND d.late = 1), 0) AS late, COALESCE(SUM(d.status = 'MISSED'), 0) AS missed,
  COALESCE(SUM(d.status = 'PENDING'), 0) AS pending, COALESCE(SUM(d.status = 'CHECKED_IN' AND d.source = 'override'), 0) AS override`;
const LIVE = "d.status != 'CANCELLED' AND d.duty_date BETWEEN ?1 AND ?2 AND (?3 IS NULL OR m.grp = ?3)";
const FROM = "FROM duties d JOIN members m ON m.id = d.member_id";

/** Everyone's figures for an inclusive Bangkok date range, optionally one group, with the same-length period before it. */
export async function buildStats(db: D1Database, clock: Clock, from: string, to: string, group: string | null) {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const prevFrom = addDays(from, -days), prevTo = addDays(from, -1);
  const q = (sql: string, a = from, b = to) => db.prepare(sql).bind(a, b, group);
  const [totals, previous, byDate, byShift, byLocation, byGroup, members, groups] = await db.batch<any>([
    q(`SELECT ${COUNTS} ${FROM} WHERE ${LIVE}`),
    q(`SELECT ${COUNTS} ${FROM} WHERE ${LIVE}`, prevFrom, prevTo),
    q(`SELECT d.duty_date AS date, ${COUNTS} ${FROM} WHERE ${LIVE} GROUP BY d.duty_date ORDER BY d.duty_date`),
    q(`SELECT d.shift AS shift, ${COUNTS} ${FROM} WHERE ${LIVE} GROUP BY d.shift ORDER BY MIN(d.start_at - unixepoch(d.duty_date) * 1000), d.shift`),
    q(`SELECT l.name AS name, ${COUNTS} ${FROM} JOIN locations l ON l.id = d.location_id WHERE ${LIVE} GROUP BY l.id ORDER BY l.name`),
    q(`SELECT m.grp AS name, ${COUNTS} ${FROM} WHERE ${LIVE} GROUP BY m.grp ORDER BY m.grp IS NULL, m.grp`),
    // Active members even without duties; deactivated ones only when they had duties in the period.
    q(`SELECT m.id, m.staff_code AS staffCode, m.label, m.grp, m.active, ${COUNTS}
       FROM members m LEFT JOIN duties d ON d.member_id = m.id AND d.status != 'CANCELLED' AND d.duty_date BETWEEN ?1 AND ?2
       WHERE (?3 IS NULL OR m.grp = ?3) GROUP BY m.id HAVING m.active = 1 OR COUNT(d.id) > 0 ORDER BY m.staff_code`),
    db.prepare("SELECT DISTINCT grp FROM members WHERE grp IS NOT NULL ORDER BY grp"),
  ]);
  return {
    today: bangkokDateOf(clock.now()), from, to, group, totals: totals.results[0] as Counts,
    previous: { from: prevFrom, to: prevTo, ...(previous.results[0] as Counts) },
    byDate: byDate.results, byShift: byShift.results.map((r) => ({ ...r, name: shiftLabel(r.shift) })),
    byLocation: byLocation.results, byGroup: byGroup.results, members: members.results, groups: groups.results.map((r) => r.grp as string),
  };
}

/** One member: profile, duties with attempts (no coordinates), totals, and what is coming up. Null when there is no such member. */
export async function memberProfile(db: D1Database, clock: Clock, id: number, from: string, to: string) {
  const now = clock.now();
  const member = await db.prepare(
    `SELECT id, staff_code AS staffCode, label, grp, email, active, line_user_id IS NOT NULL AS linked, consent_at IS NOT NULL AS consent
     FROM members WHERE id = ?`,
  ).bind(id).first();
  if (!member) return null;
  const [records, next] = await Promise.all([
    memberRecords(db, id, from, to),
    db.prepare(`SELECT d.id, d.duty_date AS date, d.shift, d.start_at AS startAt, d.end_at AS endAt, l.name AS location
                FROM duties d JOIN locations l ON l.id = d.location_id
                WHERE d.member_id = ? AND d.status = 'PENDING' AND d.end_at > ? ORDER BY d.start_at LIMIT 5`).bind(id, now).all<{ shift: string }>(),
  ]);
  return {
    today: bangkokDateOf(now), member, ...records, lateAfterMinutes: config.lateAfterMinutes,
    next: next.results.map((d) => ({ ...d, shiftName: shiftLabel(d.shift) })),
  };
}
