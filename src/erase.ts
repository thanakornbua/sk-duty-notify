import type { Clock } from "./clock";

/** What an audit entry about an erased person says instead of its detail. When, who acted and what kind of event stay. */
const REMOVED = JSON.stringify({ removed: "member data erased" });
/** Entries about an admin account are not member data; that account is managed on the Accounts page. */
const ADMIN_EVENTS = "('admin_created', 'admin_disabled', 'admin_enabled', 'email_test')";

type Erased = { ok: true; duties: number } | { ok: false; error: "member_not_found" | "code_mismatch" };

/**
 * Permanently remove one member and everything recorded about them, in one transaction. There is no undo.
 * `staffCode` must be the member's own code, so a wrong id can never erase someone else.
 */
export async function eraseMember(db: D1Database, clock: Clock, id: number, staffCode: unknown, actor: string): Promise<Erased> {
  const m = await db.prepare("SELECT staff_code, email FROM members WHERE id = ?").bind(id).first<{ staff_code: string; email: string | null }>();
  if (!m) return { ok: false, error: "member_not_found" };
  if (staffCode !== m.staff_code) return { ok: false, error: "code_mismatch" };
  const q = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args);
  const mine = "duty_id IN (SELECT id FROM duties WHERE member_id = ?1)";
  const has = "EXISTS (SELECT 1 FROM json_each(rows_json) WHERE json_extract(value, '$.staffCode') = ?1)";
  const res = await db.batch([
    // Audit first: it is matched through the duties. Row ids can be used again, so old entries must not point at a new person.
    q(`UPDATE audit_log SET detail = ?1 WHERE event NOT IN ${ADMIN_EVENTS} AND json_valid(detail) AND (
         json_extract(detail, '$.memberId') = ?2 OR json_extract(detail, '$.member_id') = ?2
         OR json_extract(detail, '$.dutyId') IN (SELECT id FROM duties WHERE member_id = ?2)
         OR instr(detail, json_quote(?3)) > 0 OR instr(detail, '"' || ?3 || ' ') > 0 OR (?4 IS NOT NULL AND instr(detail, json_quote(?4)) > 0))`, REMOVED, id, m.staff_code, m.email),
    q(`DELETE FROM outbox WHERE member_id = ?1 OR ${mine}`, id),
    q(`DELETE FROM checkins WHERE member_id = ?1 OR ${mine}`, id),
    q(`DELETE FROM nonces WHERE member_id = ?1 OR ${mine}`, id),
    q("DELETE FROM link_codes WHERE member_id = ?", id),
    q("DELETE FROM link_confirmations WHERE member_id = ?", id),
    q("DELETE FROM member_sessions WHERE member_id = ?", id),
    q("DELETE FROM duties WHERE member_id = ?", id),
    // Uploaded rosters keep their rows. One still waiting to be published was checked with this person in it: drop it.
    q(`UPDATE import_batches SET status = 'DISCARDED' WHERE status = 'STAGED' AND ${has}`, m.staff_code),
    q(`UPDATE import_batches SET rows_json = (SELECT json_group_array(json(value)) FROM json_each(import_batches.rows_json)
         WHERE json_extract(value, '$.staffCode') <> ?1) WHERE ${has}`, m.staff_code),
    q("DELETE FROM members WHERE id = ?", id),
    q("INSERT INTO audit_log (at, actor, event, detail) VALUES (?, ?, 'member_erased', '{}')", clock.now(), actor),
  ]);
  return { ok: true, duties: res[7].meta.changes };
}
