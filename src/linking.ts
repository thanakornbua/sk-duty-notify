import type { Clock } from "./clock";
import { config } from "./config";
import { MIN } from "./time";
import { randomToken, sha256Hex } from "./util";

/**
 * LINE account <-> member linking, in two halves that must be done by the same person:
 *  1. Google sign-in (src/google.ts) proves which roster member is at the browser -> prepareLink() gives that browser a
 *     one-time token. Nothing is linked yet.
 *  2. The browser opens LINE with the token -> finishLink() accepts it only from the LINE account that started the sign-in.
 * So a sign-in link forwarded to somebody else cannot attach their member record to the sender's LINE account.
 */

export type LinkError = "not_on_roster" | "line_account_linked_elsewhere" | "bad_state" | "other_line_account";
export type LinkOutcome = { ok: true; staffCode: string; label: string } | { ok: false; reason: LinkError };

interface Row { id: number; staff_code: string; label: string }

/** After Google sign-in: remember who may be linked to what, and return the one-time token. */
export async function prepareLink(
  db: D1Database, clock: Clock, userId: string, email: string,
): Promise<{ ok: true; token: string; label: string } | { ok: false; reason: LinkError }> {
  const m = await db.prepare("SELECT id, staff_code, label FROM members WHERE email = ? AND active = 1").bind(email.toLowerCase()).first<Row>();
  if (!m) return { ok: false, reason: "not_on_roster" };
  if (await db.prepare("SELECT 1 FROM members WHERE line_user_id = ? AND id != ?").bind(userId, m.id).first()) {
    return { ok: false, reason: "line_account_linked_elsewhere" };
  }
  const now = clock.now();
  const token = randomToken();
  await db.batch([
    db.prepare("DELETE FROM link_confirmations WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO link_confirmations (token_hash, member_id, line_user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(await sha256Hex(token), m.id, userId, now, now + config.google.stateTtlMinutes * MIN),
  ]);
  return { ok: true, token, label: m.label };
}

/**
 * Bind the LINE user (verified ID token) to the member the token was made for. Re-linking a member to a new LINE account
 * replaces the old one. A LINE account already linked to ANOTHER member is refused.
 */
export async function finishLink(db: D1Database, clock: Clock, userId: string, token: unknown): Promise<LinkOutcome> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return { ok: false, reason: "bad_state" };
  const now = clock.now();
  const hash = await sha256Hex(token);
  // Consumed atomically, and only by the LINE account that started the sign-in.
  const used = await db.prepare("DELETE FROM link_confirmations WHERE token_hash = ? AND line_user_id = ? AND expires_at > ? RETURNING member_id")
    .bind(hash, userId, now).first<{ member_id: number }>();
  if (!used) {
    const other = await db.prepare("SELECT 1 FROM link_confirmations WHERE token_hash = ? AND expires_at > ?").bind(hash, now).first();
    return { ok: false, reason: other ? "other_line_account" : "bad_state" };
  }
  const m = await db.prepare("SELECT id, staff_code, label FROM members WHERE id = ? AND active = 1").bind(used.member_id).first<Row>();
  if (!m) return { ok: false, reason: "not_on_roster" };
  try {
    await db.batch([
      db.prepare("UPDATE members SET line_user_id = ?, linked_at = ? WHERE id = ?").bind(userId, now, m.id),
      db.prepare("INSERT INTO audit_log (at, actor, event, detail) VALUES (?, 'member', 'line_linked', ?)")
        .bind(now, JSON.stringify({ member_id: m.id, via: "google" })),
    ]);
  } catch (e) {
    if (String(e).includes("UNIQUE") && String(e).includes("line_user_id")) return { ok: false, reason: "line_account_linked_elsewhere" };
    throw e;
  }
  return { ok: true, staffCode: m.staff_code, label: m.label };
}
