import type { WaitUntil } from "./app";
import { sendConfirm } from "./app";
import {
  changePassword, clearCookie, createAdmin, currentAdmin, EMAIL_RE, listAdmins, login, logout, sessionCookie, setAdminDisabled,
  type AdminUser,
} from "./auth";
import { confirmKeys, queueConfirm } from "./checkin";
import type { Clock } from "./clock";
import { config } from "./config";
import type { Env } from "./index";
import { publishImport, stageImport } from "./importer";
import type { LineClient } from "./line";
import { allowedDomains, emailAllowed, googleConfigured } from "./google";
import { attemptsFor, buildToday, exportCsv } from "./report";
import { eraseMember } from "./erase";
import { buildStats, memberProfile } from "./stats";
import { emailClientFor } from "./email";
import { buildTestEmail } from "./messages";
import { saveSchedule, scheduleInfo } from "./settings";
import { addDays, bangkokDateOf, bangkokTimeOf } from "./time";
import { isStr, json, readJson } from "./util";

/**
 * Admin API. Errors are codes ({error: "code", ...params}); the pages translate them (EN/TH).
 */

/** Dev/perf only (/dev/*): the ADMIN_TOKEN bearer. Admin pages and /admin/api use the login session instead. */
export function devAuthorized(req: Request, env: Env): boolean {
  if (!env.ADMIN_TOKEN) return false;
  return req.headers.get("authorization") === `Bearer ${env.ADMIN_TOKEN}`;
}

/** State-changing requests must come from our own pages (on top of the SameSite=Strict cookie). */
function sameOrigin(req: Request): boolean {
  return req.method === "GET" || req.headers.get("origin") === new URL(req.url).origin;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Staff and location codes. Dots allowed (e.g. "first.la"). */
const CODE_RE = /^[A-Za-z0-9._-]{1,32}$/;
/** Longest range the duty sheet loads at once. */
const SHEET_MAX_DAYS = 31;
/** Longest range on the dashboard. */
const STATS_MAX_DAYS = 366;

export async function handleAdmin(
  req: Request, env: Env, clock: Clock, path: string, url: URL, ipHash: string | null, line?: LineClient, waitUntil?: WaitUntil,
): Promise<Response> {
  const db = env.DB;
  const now = clock.now();
  if (!sameOrigin(req)) return json({ error: "cross_origin" }, 403);

  if (req.method === "GET" && path === "/admin/api/login-options") {
    return json({ google: googleConfigured(env), password: env.ALLOW_PASSWORD_LOGIN === "1", domains: allowedDomains(env) });
  }
  if (req.method === "POST" && path === "/admin/api/login") {
    if (env.ALLOW_PASSWORD_LOGIN !== "1") return json({ error: "password_login_disabled" }, 404);
    if (env.IP_LIMIT && ipHash && !(await env.IP_LIMIT.limit({ key: `login:${ipHash}` })).success) return json({ error: "rate_limited" }, 429);
    const b = await readJson(req);
    const res = await login(db, clock, b?.username, b?.password, { ipHash, userAgent: req.headers.get("user-agent") });
    if (!res.ok) return json({ error: res.error, retryAt: res.retryAt }, res.error === "locked" ? 429 : 401);
    return json({ user: me(res.user) }, 200, { "set-cookie": sessionCookie(res.token) });
  }

  const admin = await currentAdmin(db, clock, req);
  if (!admin) return json({ error: "not_signed_in" }, 401, { "set-cookie": clearCookie() });
  if (req.method === "GET" && path === "/admin/api/me") return json({ user: me(admin) });
  if (req.method === "POST" && path === "/admin/api/logout") {
    await logout(db, clock, admin);
    return json({ ok: true }, 200, { "set-cookie": clearCookie() });
  }
  if (req.method === "POST" && path === "/admin/api/password") {
    const b = await readJson(req);
    const res = await changePassword(db, clock, admin, b?.current, b?.next);
    return res.ok ? json({ ok: true }) : json({ error: res.error, min: config.auth.minPasswordLength }, 422);
  }
  // A temporary password must be replaced before anything else.
  if (admin.must_change) return json({ error: "must_change_password" }, 403);

  const actor = `admin:${admin.username}`;
  const audit = (at: number, event: string, detail: unknown) =>
    db.prepare("INSERT INTO audit_log (at, actor, event, detail) VALUES (?, ?, ?, ?)").bind(at, actor, event, JSON.stringify(detail));
  const route = `${req.method} ${path.replace(/\/\d+(?=\/|$)/g, "/:id")}`;
  const id = Number(/\/(\d+)(?:\/|$)/.exec(path)?.[1]);

  switch (route) {
    /* ------------------------------------------------------------- members */
    case "GET /admin/api/members": {
      const { results } = await db.prepare(
        `SELECT id, staff_code, label, grp, email, active, line_user_id IS NOT NULL AS linked, linked_at, consent_at,
                (SELECT COUNT(*) FROM duties d WHERE d.member_id = members.id AND d.status = 'PENDING' AND d.end_at > ?) AS upcoming,
                (SELECT COUNT(*) FROM duties d WHERE d.member_id = members.id) AS duties
         FROM members ORDER BY staff_code`,
      ).bind(now).all();
      return json({ members: results });
    }
    case "POST /admin/api/members": {
      // [{staffCode, label, email?, group?, active?}]. The email is the member's Google account (used to link LINE).
      // mode "create": a used staff code is an error, never an overwrite. "update": exactly these values, blank clears.
      // No mode (file import): add new codes and update known ones, a blank keeps the stored value; `preview` only reports.
      const body = await readJson(req);
      const list = body?.members;
      if (!Array.isArray(list) || !list.length || list.length > 1000) return json({ error: "members_required" }, 400);
      const bad = list.findIndex((m) => !CODE_RE.test(m?.staffCode ?? "") || !isStr(m?.label, 100));
      if (bad >= 0) return json({ error: "invalid_member", index: bad + 1 }, 400);
      const domains = allowedDomains(env);
      const emails = list.map((m) => (typeof m.email === "string" && m.email.trim() ? m.email.trim().toLowerCase() : null));
      const badMail = emails.findIndex((e) => e !== null && (!EMAIL_RE.test(e) || !emailAllowed(env, e)));
      if (badMail >= 0) return json({ error: "invalid_member_email", index: badMail + 1, domains: domains.join(", ") }, 400);
      const dup = emails.findIndex((e, i) => e !== null && emails.indexOf(e) !== i);
      if (dup >= 0) return json({ error: "duplicate_member_email", index: dup + 1 }, 400);
      const groups = list.map((m) => (typeof m.group === "string" && m.group.trim() ? m.group.trim().slice(0, 50) : null));
      const { results: known } = await db.prepare("SELECT staff_code, label, active FROM members WHERE staff_code IN (SELECT value FROM json_each(?))")
        .bind(JSON.stringify(list.map((m) => m.staffCode))).all<{ staff_code: string; label: string; active: number }>();
      const knownBy = new Map(known.map((k) => [k.staff_code, k.label]));
      const mode = body?.mode;
      if (mode === "create" && known.length) return json({ error: "staff_code_taken", code: known[0].staff_code, name: known[0].label }, 409);
      if (mode === "update" && list.some((m) => !knownBy.has(m.staffCode))) return json({ error: "member_not_found" }, 404);
      if (body?.preview === true) {
        return json({
          added: list.filter((m) => !knownBy.has(m.staffCode)).length, updated: known.length, inactive: known.filter((k) => !k.active).length,
          renamed: list.filter((m) => knownBy.has(m.staffCode) && knownBy.get(m.staffCode) !== m.label)
            .map((m) => ({ staffCode: m.staffCode, from: knownBy.get(m.staffCode), to: m.label })),
        });
      }
      // A plain INSERT when creating: if another admin takes the code in between, it fails instead of overwriting.
      const upsert = mode === "create" ? "" : `ON CONFLICT (staff_code) DO UPDATE SET label = excluded.label, ${mode === "update"
        ? "grp = excluded.grp, email = excluded.email"
        : "grp = COALESCE(excluded.grp, members.grp), email = COALESCE(excluded.email, members.email)"}`;
      // A file never brings a deactivated member back by itself; only an explicit `active` does.
      const setActive = (m: { active?: unknown }) => (upsert && mode !== "update" && typeof m.active === "boolean" ? ", active = excluded.active" : "");
      try {
        await db.batch([
          ...list.map((m, i) => db.prepare(`INSERT INTO members (staff_code, label, grp, email, active, created_at) VALUES (?, ?, ?, ?, ?, ?) ${upsert}${setActive(m)}`)
            .bind(m.staffCode, m.label, groups[i], emails[i], m.active === false ? 0 : 1, now)),
          audit(now, "members_upserted", { count: list.length, mode: mode ?? "import", ...(list.length === 1 ? { staffCode: list[0].staffCode } : {}) }),
        ]);
      } catch (e) {
        if (String(e).includes("UNIQUE") && String(e).includes("staff_code")) return json({ error: "staff_code_taken", code: list[0].staffCode, name: "?" }, 409);
        if (String(e).includes("UNIQUE") && String(e).includes("email")) return json({ error: "email_used_by_other_member" }, 409);
        throw e;
      }
      return json({ ok: true, count: list.length });
    }
    case "POST /admin/api/members/:id/unlink": {
      await db.batch([
        db.prepare("UPDATE members SET line_user_id = NULL, linked_at = NULL WHERE id = ?").bind(id),
        // Messages waiting for a retry are pinned to the old LINE account; unpin them.
        db.prepare("UPDATE outbox SET target_user_id = NULL, payload = NULL, retry_key = NULL, updated_at = ? WHERE member_id = ? AND channel = 'line' AND status IN ('QUEUED', 'RETRY_WAIT')").bind(now, id),
        audit(now, "member_unlinked", { memberId: id }),
      ]);
      return json({ ok: true });
    }

    case "POST /admin/api/members/:id/deactivate": {
      // The person keeps their history but can no longer sign in, check in or be given duties. Upcoming duties are cancelled
      // here, because nobody could check in for them and they would all end as "missed".
      if (!(await db.prepare("SELECT 1 FROM members WHERE id = ?").bind(id).first())) return json({ error: "member_not_found" }, 404);
      const [, cancelled] = await db.batch([
        db.prepare("UPDATE members SET active = 0 WHERE id = ?").bind(id),
        db.prepare("UPDATE duties SET status = 'CANCELLED', updated_at = ?1 WHERE member_id = ?2 AND status = 'PENDING' AND end_at > ?1").bind(now, id),
        audit(now, "member_deactivated", { memberId: id }),
      ]);
      return json({ ok: true, cancelled: cancelled.meta.changes });
    }
    case "POST /admin/api/members/:id/activate": {
      const [upd] = await db.batch([
        db.prepare("UPDATE members SET active = 1 WHERE id = ?").bind(id),
        audit(now, "member_activated", { memberId: id }),
      ]);
      return upd.meta.changes ? json({ ok: true }) : json({ error: "member_not_found" }, 404);
    }

    case "POST /admin/api/members/:id/erase": {
      const res = await eraseMember(db, clock, id, (await readJson(req))?.staffCode, actor);
      return res.ok ? json(res) : json({ error: res.error }, res.error === "member_not_found" ? 404 : 422);
    }

    /* ----------------------------------------------------------- locations */
    case "GET /admin/api/locations": {
      const [locs, pts, upcoming] = await Promise.all([
        db.prepare("SELECT id, code, name, allowed_accuracy_m, active FROM locations ORDER BY code").all<{ id: number }>(),
        db.prepare("SELECT id, location_id, label, lat, lng, radius_m FROM geofence_points WHERE retired_at IS NULL ORDER BY id").all<{ location_id: number }>(),
        db.prepare("SELECT location_id, COUNT(*) AS n FROM duties WHERE status = 'PENDING' AND end_at > ? GROUP BY location_id").bind(now).all<{ location_id: number; n: number }>(),
      ]);
      return json({
        defaults: { radiusM: config.defaultRadiusM, allowedAccuracyM: config.defaultAllowedAccuracyM },
        locations: locs.results.map((l) => ({ ...l, points: pts.results.filter((p) => p.location_id === l.id),
          upcoming: upcoming.results.find((u) => u.location_id === l.id)?.n ?? 0 })),
      });
    }
    case "POST /admin/api/locations": {
      // Save one location by code; `points` replaces its geofence points (old ones are retired, not deleted).
      // `create: true` refuses a code that is already used, so "New location" can never move an existing place.
      const b = await readJson(req);
      const [rMin, rMax] = config.radiusRangeM, [aMin, aMax] = config.accuracyRangeM;
      const acc = b?.allowedAccuracyM ?? config.defaultAllowedAccuracyM;
      const points = b?.points;
      if (!b || !CODE_RE.test(String(b.code ?? "")) || !isStr(b.name, 100)) return json({ error: "code_name_required" }, 400);
      if (typeof acc !== "number" || acc < aMin || acc > aMax) return json({ error: "accuracy_out_of_range", min: aMin, max: aMax }, 400);
      if (!Array.isArray(points) || !points.length || points.length > 20) return json({ error: "points_required" }, 400);
      for (const p of points) {
        const r = p?.radiusM ?? config.defaultRadiusM;
        if (typeof p?.lat !== "number" || typeof p?.lng !== "number" || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) {
          return json({ error: "invalid_point" }, 400);
        }
        if (typeof r !== "number" || r < rMin || r > rMax) return json({ error: "radius_out_of_range", min: rMin, max: rMax }, 400);
      }
      const loc = await db.prepare(
        `INSERT INTO locations (code, name, allowed_accuracy_m, active) VALUES (?, ?, ?, ?)
         ON CONFLICT (code) DO ${b.create === true ? "NOTHING"
          : "UPDATE SET name = excluded.name, allowed_accuracy_m = excluded.allowed_accuracy_m, active = excluded.active"}
         RETURNING id`,
      ).bind(b.code, b.name, Math.round(acc), b.active === false ? 0 : 1).first<{ id: number }>();
      if (!loc) {
        const used = await db.prepare("SELECT name FROM locations WHERE code = ?").bind(b.code).first<{ name: string }>();
        return json({ error: "location_code_taken", code: b.code, name: used?.name ?? "?" }, 409);
      }
      await db.batch([
        db.prepare("UPDATE geofence_points SET retired_at = ? WHERE location_id = ? AND retired_at IS NULL").bind(now, loc.id),
        ...points.map((p: { lat: number; lng: number; radiusM?: number; label?: string }) =>
          db.prepare("INSERT INTO geofence_points (location_id, label, lat, lng, radius_m) VALUES (?, ?, ?, ?, ?)")
            .bind(loc.id, typeof p.label === "string" ? p.label.slice(0, 50) : null, p.lat, p.lng, Math.round(p.radiusM ?? config.defaultRadiusM))),
        audit(now, "location_saved", { code: b.code, points: points.length, allowedAccuracyM: acc }),
      ]);
      return json({ ok: true, id: loc.id });
    }

    /* ------------------------------------------------- roster (file + sheet) */
    case "POST /admin/api/imports": {
      const res = await stageImport(db, clock, await req.json().catch(() => null));
      return res.ok ? json(res.value, 201) : json({ errors: res.errors }, 422);
    }
    case "POST /admin/api/imports/:id/publish": {
      const res = await publishImport(db, clock, id, actor);
      return res.ok ? json(res.value) : json({ errors: res.errors }, res.status ?? 422);
    }
    case "GET /admin/api/duties": {
      // Everything the duty sheet needs for a date range. The sheet publishes through /imports like a file.
      const from = url.searchParams.get("from") ?? "", to = url.searchParams.get("to") ?? "";
      if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from) return json({ error: "invalid_range" }, 400);
      if (to > addDays(from, SHEET_MAX_DAYS - 1)) return json({ error: "range_too_long", max: SHEET_MAX_DAYS }, 400);
      const [members, locations, duties, known] = await Promise.all([
        db.prepare("SELECT id, staff_code AS staffCode, label FROM members WHERE active = 1 ORDER BY staff_code").all(),
        db.prepare(`SELECT code, name FROM locations l WHERE active = 1
                    AND EXISTS (SELECT 1 FROM geofence_points p WHERE p.location_id = l.id AND p.retired_at IS NULL) ORDER BY code`).all(),
        db.prepare(`SELECT d.id, m.staff_code, d.duty_date, d.shift, l.code AS location_code, d.start_at, d.end_at, d.status
                    FROM duties d JOIN members m ON m.id = d.member_id JOIN locations l ON l.id = d.location_id
                    WHERE d.duty_date BETWEEN ? AND ? AND d.status != 'CANCELLED' ORDER BY d.duty_date, d.start_at`).bind(from, to)
          .all<{ id: number; staff_code: string; duty_date: string; shift: string; location_code: string; start_at: number; end_at: number; status: string }>(),
        db.prepare("SELECT duty_date FROM roster_dates WHERE duty_date BETWEEN ? AND ?").bind(from, to).all<{ duty_date: string }>(),
      ]);
      return json({
        from, to, shifts: config.shiftList, quietHours: config.quietHours,
        members: members.results, locations: locations.results, knownDates: known.results.map((r) => r.duty_date),
        duties: duties.results.map((d) => ({
          id: d.id, staffCode: d.staff_code, date: d.duty_date, shift: d.shift, locationCode: d.location_code,
          start: bangkokTimeOf(d.start_at), end: bangkokTimeOf(d.end_at), status: d.status,
        })),
      });
    }

    /* ------------------------------------------------------- day-to-day duties */
    case "GET /admin/api/today": {
      const date = url.searchParams.get("date") ?? undefined;
      if (date && !DATE_RE.test(date)) return json({ error: "invalid_date" }, 400);
      return json(await buildToday(db, clock, date));
    }
    /* ---------------------------------------------------- dashboard */
    case "GET /admin/api/stats":
    case "GET /admin/api/members/:id/records": {
      const from = url.searchParams.get("from") ?? "", to = url.searchParams.get("to") ?? "";
      if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return json({ error: "invalid_range" }, 400);
      if (to > addDays(from, STATS_MAX_DAYS - 1)) return json({ error: "range_too_long", max: STATS_MAX_DAYS }, 400);
      if (path === "/admin/api/stats") return json(await buildStats(db, clock, from, to, url.searchParams.get("group") || null));
      const profile = await memberProfile(db, clock, id, from, to);
      return profile ? json(profile) : json({ error: "member_not_found" }, 404);
    }
    case "GET /admin/api/checkins": {
      const date = url.searchParams.get("date") ?? bangkokDateOf(now);
      if (!DATE_RE.test(date)) return json({ error: "invalid_date" }, 400);
      return json({ date, attempts: await attemptsFor(db, date) });
    }
    case "POST /admin/api/duties/:id/override": {
      // Manual check-in for a legitimate GPS failure. A note is required and audited.
      const b = await readJson(req);
      const note = typeof b?.note === "string" ? b.note.trim() : "";
      if (note.length < 3 || note.length > 500) return json({ error: "note_required" }, 400);
      const late = b?.late === true ? 1 : 0;
      const [upd] = await db.batch([
        db.prepare(
          `UPDATE duties SET status = 'CHECKED_IN', checked_in_at = ?1, late = ?2, source = 'override', override_note = ?3,
                  override_by = ?5, updated_at = ?1
           WHERE id = ?4 AND status IN ('PENDING', 'MISSED')`,
        ).bind(now, late, note, id, admin.username),
        db.prepare("INSERT INTO audit_log (at, actor, event, detail) SELECT ?, ?, 'duty_override', ? WHERE changes() = 1")
          .bind(now, actor, JSON.stringify({ dutyId: id, note, late })),
        ...queueConfirm(db, now, id),
      ]);
      if (upd.meta.changes !== 1) return json({ error: "override_conflict" }, 409);
      if (config.confirmOnCheckin) sendConfirm(env, clock, line, confirmKeys(id), waitUntil);
      return json({ ok: true });
    }
    case "GET /admin/api/export.csv": {
      const from = url.searchParams.get("from") ?? "", to = url.searchParams.get("to") ?? from;
      if (!DATE_RE.test(from) || !DATE_RE.test(to) || to < from) return json({ error: "invalid_range" }, 400);
      return new Response(await exportCsv(db, from, to), {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="checkins-${from}_${to}.csv"` },
      });
    }

    /* ------------------------------------------------- scheduling settings */
    case "GET /admin/api/settings":
      return json({ ...(await scheduleInfo(db)), emailConfigured: !!(emailClientFor(env) && env.PUBLIC_URL) });
    case "POST /admin/api/email/test": {
      // Sends one test message to the signed-in admin's Google email, to check the SMTP settings.
      const email = emailClientFor(env);
      if (!email || !env.PUBLIC_URL) return json({ error: "email_not_configured" }, 503);
      const row = await db.prepare("SELECT email FROM admin_users WHERE id = ?").bind(admin.id).first<{ email: string | null }>();
      if (!row?.email) return json({ error: "admin_has_no_email" }, 400);
      let r;
      try {
        r = await email.send({ to: row.email, ...buildTestEmail(env.PUBLIC_URL), messageId: `<test-${crypto.randomUUID()}@${new URL(env.PUBLIC_URL).hostname}>` });
      } catch (e) {
        r = { kind: "temporary" as const, message: String(e) };
      }
      await audit(now, "email_test", { to: row.email, result: r.kind }).run();
      return r.kind === "accepted" ? json({ ok: true, to: row.email }) : json({ error: "email_send_failed", detail: r.message.slice(0, 200) }, 502);
    }
    case "POST /admin/api/settings": {
      const res = await saveSchedule(db, clock, actor, await readJson(req));
      return res.ok ? json({ ok: true, schedule: res.value, replanned: res.replanned }) : json({ error: res.error, field: res.field }, 400);
    }

    /* ------------------------------------------------- management accounts */
    case "GET /admin/api/admins": {
      const rows = await listAdmins(db);
      return json({
        self: admin.id,
        admins: rows.map((r) => ({
          id: r.id, username: r.username, email: r.email, displayName: r.display_name, mustChange: r.must_change === 1, disabled: r.disabled === 1,
          locked: (r.locked_until ?? 0) > now, createdAt: r.created_at, lastLoginAt: r.last_login_at,
        })),
      });
    }
    case "POST /admin/api/admins": {
      const b = await readJson(req);
      const res = await createAdmin(db, clock, admin, b?.email, b?.displayName, (e) => emailAllowed(env, e), allowedDomains(env));
      return res.ok ? json(res, 201) : json({ error: res.error, domains: res.domains }, res.status);
    }
    case "POST /admin/api/admins/:id/disable":
    case "POST /admin/api/admins/:id/enable": {
      const res = await setAdminDisabled(db, clock, admin, id, route.endsWith("disable"));
      return res.ok ? json(res) : json({ error: res.error }, res.status);
    }
  }
  return json({ error: "not_found" }, 404);
}

const me = (u: AdminUser) => ({ username: u.username, displayName: u.display_name, mustChange: u.must_change === 1 });
